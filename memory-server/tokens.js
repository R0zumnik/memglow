"use strict";
/**
 * Named access tokens of the memory server (HTTP).
 *
 * The general token (`--token` / MEMGLOW_MEMORY_TOKEN) keeps every right. A tokens file
 * (`--tokens-file` / MEMGLOW_MEMORY_TOKENS_FILE) adds others, stored as SHA-256 fingerprints only:
 *
 *   { "tokens": [
 *     { "name": "general-2027", "sha256": "…", "full": true },
 *     { "name": "sales", "sha256": "…", "read": ["memory/work/acme/"], "exclude": ["memory/work/acme/audit-"],
 *       "tools": ["search_notes", "read_note"] } ] }
 *
 * - `full: true`: the same rights as the general token (to rotate it: old and new both accepted).
 * - otherwise the token is LIMITED: read only, `tools` within LIMITED_TOOLS (default: DEFAULT_TOOLS),
 *   notes under a `read` folder and not under an `exclude` prefix. Every folder is asked for by
 *   leaving `read` out, never by an empty entry (a template whose variable is empty).
 * - `read` is written exactly as the folders are on the disk, case included ("Work" is not "work"),
 *   and stops at a folder boundary ("a/b" is a/b/…, never a/bc).
 * - `exclude` ignores case and is the start of a file or folder name (or of several: "b/audit-"),
 *   wherever it is in the path: it covers the parts a later split creates (audit-2.md), and a note
 *   stays hidden when it is archived or moved. Both choices can only hide more.
 * - Anything unknown, misspelt or contradictory refuses the WHOLE file: a typo never widens access.
 *
 * The file must be private (no right for group or others). It is looked at again when it changes
 * (one stat every RECHECK_MS at most): a token is added or revoked without a restart. Two cases
 * that must not be confused:
 * - the file is there but REFUSED (a typo, wrong rights, unreadable, empty): limited tokens stop
 *   working (closed), the full ones already accepted keep working, so that a mistake during a
 *   rotation does not cut every client off;
 * - the file is GONE: every token it held is revoked, full ones included. That is a decision, not
 *   a typo. They come back with the file.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const LIMITED_TOOLS = ["search_notes", "read_note", "build_context", "recent_activity", "list_directory"];
const DEFAULT_TOOLS = ["search_notes", "read_note", "build_context", "recent_activity"];
const FIELDS = new Set(["name", "sha256", "full", "read", "exclude", "tools", "write"]);
const RECHECK_MS = 2000;
const MIN_TOKEN = 32;

const digest = (t) => crypto.createHash("sha256").update(String(t), "utf8").digest();
const isObject = (x) => !!x && typeof x === "object" && !Array.isArray(x);

/** A folder or path prefix as written in the file → the form note paths have, or null (blank included). */
function cleanPrefix(p) {
  if (typeof p !== "string" || p.length > 500 || /[\\\u0000-\u001f]/.test(p)) return null;
  const s = p.trim().replace(/^\/+/, "");
  if (s.split("/").some((seg) => seg === ".." || seg === ".")) return null;
  return s || null;
}
const folded = (s) => String(s).normalize("NFC").toLowerCase();

/** The first key written twice in one object of a valid JSON text (JSON.parse keeps the last, silently), or null. */
function duplicateKey(text) {
  const open = [];
  let last = null;
  for (const [t] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:]/g)) {
    if (t === "{") open.push(new Set());
    else if (t === "[") open.push(null);
    else if (t === "}" || t === "]") open.pop();
    else if (t === ":") {
      const keys = open[open.length - 1], k = JSON.parse(last);
      if (keys.has(k)) return k;
      keys.add(k);
    }
    last = t;
  }
  return null;
}

/** Parsed JSON → { entries } | { error }. */
function parseTokens(json) {
  if (!isObject(json) || !Array.isArray(json.tokens)) return { error: "expected { \"tokens\": [ … ] }" };
  const entries = [], names = new Set(["general"]), hashes = new Set();
  for (const t of json.tokens) {
    if (!isObject(t) || typeof t.name !== "string" || !/^[a-z0-9][a-z0-9._-]{0,39}$/.test(t.name)) return { error: "a token has no valid name (a-z, 0-9, . _ -)" };
    const bad = (m) => ({ error: `token "${t.name}": ${m}` });
    if (names.has(t.name)) return bad("name already used");
    names.add(t.name);
    const extra = Object.keys(t).find((k) => !FIELDS.has(k));
    if (extra) return bad(`unknown field "${extra.slice(0, 40)}"`);
    if (typeof t.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(t.sha256)) return bad("sha256 must be 64 hexadecimal characters");
    const hash = t.sha256.toLowerCase();
    if (hashes.has(hash)) return bad("same fingerprint as another token");
    hashes.add(hash);
    if ("full" in t && typeof t.full !== "boolean") return bad("full must be true or false");
    if ("write" in t && typeof t.write !== "boolean") return bad("write must be true or false");
    if (t.full) {
      if ("read" in t || "exclude" in t || "tools" in t || t.write === false) return bad("full cannot be combined with read, exclude, tools or write: false");
      entries.push({ name: t.name, hash: Buffer.from(hash, "hex"), full: true });
      continue;
    }
    if (t.write) return bad("a limited token is read only (write: true needs full: true)");
    const lists = {};
    for (const k of ["read", "exclude"]) {
      const v = k in t ? t[k] : [];
      if (!Array.isArray(v) || (k in t && k === "read" && !v.length)) return bad(`${k} must be a list of prefixes`);
      const c = v.map(cleanPrefix);
      if (c.some((x) => x == null)) return bad(`${k} holds an empty or bad prefix${k === "read" ? " (for every folder, leave read out)" : ""}`);
      lists[k] = c;
    }
    const tools = "tools" in t ? t.tools : DEFAULT_TOOLS;
    if (!Array.isArray(tools) || !tools.length || tools.some((x) => !LIMITED_TOOLS.includes(x))) return bad(`tools must be among ${LIMITED_TOOLS.join(", ")}`);
    entries.push({ name: t.name, hash: Buffer.from(hash, "hex"), full: false, tools: [...new Set(tools)],
      read: lists.read.map((p) => p.replace(/\/*$/, "/")), everywhere: !("read" in t), exclude: lists.exclude.map(folded) });
  }
  return { entries };
}

const excluded = (rel, prefix) => ("/" + folded(rel)).includes("/" + prefix);
/** May this limited token see the note at `rel` (path from the root, as on the disk)? */
function allows(entry, rel) {
  return (entry.everywhere || entry.read.some((r) => String(rel).startsWith(r))) && !entry.exclude.some((x) => excluded(rel, x));
}
/** The prefixes of a limited token that match none of these paths (a typo, another case, a folder that is gone). */
function unmatched(entry, rels) {
  return { read: entry.read.filter((p) => !rels.some((r) => r.startsWith(p))), exclude: entry.exclude.filter((p) => !rels.some((r) => excluded(r, p))) };
}
const sameScope = (e) => (e.everywhere && !e.exclude.length ? null : JSON.stringify([e.everywhere ? "" : [...e.read].sort(), [...e.exclude].sort()]));

function readTokensFile(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, "r");
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > 256 * 1024) return { error: "not a small regular file" };
    if (process.platform !== "win32" && st.mode & 0o077) return { error: "the file must be private (chmod 600)" };
    const text = fs.readFileSync(fd, "utf8"), json = JSON.parse(text), twice = duplicateKey(text);
    return twice === null ? parseTokens(json) : { error: `"${twice.slice(0, 40)}" is written twice in the same entry` };
  } catch (e) {
    if (e && e.code === "ENOENT") return { error: "the file does not exist", missing: true };
    return { error: e instanceof SyntaxError ? "not valid JSON" : `unreadable (${(e && e.code) || "error"})` }; // never the content
  } finally { if (fd != null) try { fs.closeSync(fd); } catch { /* ignore */ } }
}

/**
 * createTokens({ token, file, log }) → { required, match(authorizationHeader) → entry | null, note(entry, client) }
 * Every known fingerprint is compared, in constant time, whatever matched first.
 */
function createTokens({ token = "", file = "", log = () => {}, now = Date.now, recheckMs = RECHECK_MS } = {}) {
  const general = token ? { name: "general", hash: digest(token), full: true } : null;
  let entries = [], stamp = null, checkedAt = -Infinity;
  const seen = new Map();

  function reload() {
    if (!file || now() - checkedAt < recheckMs) return;
    checkedAt = now();
    let s;
    try { const st = fs.statSync(file); s = [st.mtimeMs, st.ctimeMs, st.size, st.ino, st.mode].join(":"); } catch (e) { s = "no file: " + e.code; }
    if (s === stamp) return;
    stamp = s;
    const r = readTokensFile(file);
    // End of a rotation: the new general token may still have its `full` entry (harmless: same rights).
    if (!r.error && general && r.entries.some((e) => !e.full && crypto.timingSafeEqual(e.hash, general.hash))) r.error = "a limited token has the fingerprint of the general one";
    if (r.missing) {
      entries = [];
      log("memglow memory server: tokens file MISSING — every token it held is revoked until it is back");
      return;
    }
    if (r.error) {
      entries = entries.filter((e) => e.full);
      log(`memglow memory server: tokens file REFUSED: ${r.error} — ${entries.length ? `limited tokens are off until it is fixed; still accepted: ${entries.map((e) => e.name).join(", ")} (delete the file to revoke)` : "none of its tokens works until it is fixed, full ones included; only the general token does"}`);
      return;
    }
    entries = r.entries;
    log(`memglow memory server: tokens: ${entries.length ? entries.map((e) => `${e.name} (${e.full ? "full" : "limited"})`).join(", ") : "none"} read from the tokens file`);
  }

  function match(header) {
    reload();
    const m = /^Bearer\s+(.+)$/i.exec(String(header || ""));
    if (!m) return null;
    const d = digest(m[1].trim());
    let hit = null;
    for (const e of general ? [general, ...entries] : entries) if (crypto.timingSafeEqual(d, e.hash) && !hit) hit = e;
    return hit;
  }

  /** Once a day per token and client: who still uses which token (needed to retire an old one). */
  function note(entry, client) {
    const c = String(client || "unknown client").replace(/[^\x20-\x7e]/g, "?").slice(0, 120), k = entry.name + "\n" + c;
    if (now() - (seen.get(k) || -Infinity) < 86400000) return;
    if (seen.size > 1000) seen.clear();
    seen.set(k, now());
    log(`memglow memory server: token "${entry.name}" used by ${c}`);
  }

  reload();
  return { required: !!(token || file), match, note };
}

/** Every .md path under `root` (dot-folders apart, as for the server). */
function notePaths(root, rel = "", out = []) {
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const r = rel ? rel + "/" + e.name : e.name;
    if (e.isDirectory()) notePaths(root, r, out); else if (/\.md$/i.test(e.name)) out.push(r);
  }
  return out;
}

/** Command line: `new NAME OUTFILE` (writes a token, prints its fingerprint), `hash FILE`, `check TOKENS.json [NOTES_DIR]`. */
function cli(argv, out = console.log) {
  const [cmd, a, b] = argv;
  if (cmd === "new" && a && b) {
    const t = crypto.randomBytes(32).toString("base64url");
    fs.writeFileSync(path.resolve(b), t + "\n", { mode: 0o600, flag: "wx" });
    out(JSON.stringify({ name: a, sha256: digest(t).toString("hex") }));
    return 0;
  }
  if (cmd === "hash" && a) {
    const t = fs.readFileSync(a, "utf8").trim();
    if (t.length < MIN_TOKEN) { out(`refused: a token needs at least ${MIN_TOKEN} characters`); return 1; }
    out(digest(t).toString("hex"));
    return 0;
  }
  if (cmd === "check" && a) {
    const r = readTokensFile(a);
    out(r.error ? "REFUSED: " + r.error : r.entries.map((e) => `${e.name}: ${e.full ? "full access" : `read only; tools ${e.tools.join(", ")}; folders ${e.everywhere ? "all" : e.read.join(", ")}; except ${e.exclude.join(", ") || "none"}`}`).join("\n") || "no token");
    if (!r.error && b) {
      const rels = notePaths(path.resolve(b));
      for (const e of r.entries) if (!e.full) for (const [k, list] of Object.entries(unmatched(e, rels))) for (const p of list) out(`WARNING ${e.name}: ${k} "${p}" matches no note${k === "read" ? " (upper and lower case count)" : ""}`);
    }
    return r.error ? 1 : 0;
  }
  out("usage: node memory-server/tokens.js new NAME OUTFILE | hash FILE | check TOKENS.json [NOTES_DIR]");
  return 2;
}
if (require.main === module) { try { process.exitCode = cli(process.argv.slice(2)); } catch (e) { console.error("failed: " + (e.code || e.message)); process.exitCode = 1; } }

module.exports = { createTokens, parseTokens, readTokensFile, allows, unmatched, sameScope, cli, LIMITED_TOOLS, DEFAULT_TOOLS };
