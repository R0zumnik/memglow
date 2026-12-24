"use strict";
/**
 * memglow — the write path of automatic maintenance (0.7.1): compare-and-swap and a write-ahead
 * journal, shared by auto-split (lib/split-engine.js splitNote), auto-archive and the structure
 * guardian's fixes (lib/star-audit.js). The golden rule is zero loss.
 *
 * A maintenance change is a list of STEPS, each one whole file: `{ rel, before, after }` —
 * `before` is the exact text the new text was built from (null = the file must not exist yet).
 * commit() then:
 *
 *  1. runs alone in the writer's queue (memory-server/writer.js run()), so an MCP write_note /
 *     edit_note / move_note can never interleave with it;
 *  2. checks EVERY step before writing anything (compare-and-swap): a file to replace must hold
 *     exactly `before` on disk right now (sha-256 of its text — not the store's cached copy, not
 *     an mtime), a file to create must not exist, and each name must be writable (no control
 *     character, each segment ≤ 255 bytes). One stale or impossible step refuses the whole
 *     change (StaleWriteError / WriteError): nothing was written, the caller retries on a later
 *     scan from the note's new text;
 *  3. with two steps or more, writes an INTENT file first — `<dir>/write-journal/<id>.json`,
 *     listing each target with the checksum expected before and after, and the texts — durable
 *     before the first note write, whatever the writer's fsync mode is, except "none" (no fsync);
 *  4. writes the steps in the order given (each one atomic: writer.writeAtomic, with the stat
 *     taken in 2. — a save landing between the check and the rename is refused there), each one
 *     durable before the next (0.7.13, "deferred" included: a change is rare, and a power cut must
 *     never keep the file that lost lines without the one that received them);
 *  5. renames the intent file to `<id>.committed` — the durable mark that the change is complete —
 *     then removes it. When neither works, even after a few tries, maintenance leaves the files of
 *     that change alone until it does (BLOCKED).
 *
 * A step failing in 4. undoes what is on disk (0.7.13: read from the disk, the failing step
 * included — an error can come after its rename), the last file first. When undoing is not possible
 * (the disk is gone, the process dies), the intent file stays, and recover() — called at server
 * start — settles it: completed (rolled forward) when every remaining target is still as the
 * change expected it, rolled back when one of them changed in between.
 *
 * Undoing (0.7.13) never costs a line and never deletes:
 *   - a step is taken back only when every line of the ORIGINAL notes it holds is also in the other
 *     files of the change, as they are on disk at that moment. Otherwise it stays, the event says so
 *     ("kept"), and some lines may be in two notes;
 *   - a file edited since is left as it is;
 *   - what is taken back (a created file, the text of a replaced one) goes to the trash;
 *   - the intent file is kept, renamed `<id>.resolved`: it holds every text, before and after.
 * An event is recorded in every case (write-journal-log.json).
 *
 * Callers order their steps so that a stop after any of them duplicates, never drops: the new
 * home of a line is written BEFORE the file it leaves (parts, then the hub; the archive note,
 * then its source).
 *
 * The intent file holds note text (mode 600, folder 700, removed as soon as the change is done;
 * a `.resolved` one stays until the owner removes it).
 * Without a data folder it lives in `<notes root>/.memglow-journal/` (a dot-folder: never indexed).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { createEventLog } = require("./event-log");
const { splitNote: splitFM } = require("./store/note-edit");

const NAME_MAX_BYTES = 255;
const PATH_MAX_BYTES = 4000;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const BOM = "﻿";
const FINISH_TRIES = 3; // removing the intent file of a complete change: 50 ms, then 100 ms between tries
const FINISH_WAIT_MS = 50;
const RETRY_AGE_MS = 2 * 60000;

/** A step refused before anything was written: the note is no longer what the change was built from. */
class StaleWriteError extends Error {
  constructor(message, code, rel) { super(message); this.name = "StaleWriteError"; this.code = code; this.rel = rel; this.stale = true; }
}
class JournalError extends Error {
  constructor(message, code, rel) { super(message); this.name = "JournalError"; this.code = code; this.rel = rel; }
}

const stripBom = (t) => (typeof t === "string" && t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);
const sha = (text) => crypto.createHash("sha256").update(stripBom(String(text)), "utf8").digest("hex");

/** The non-blank body lines of some notes, each with its number of copies. The frontmatter is left
 * out: a new part copies keys of its hub's, which are not lines that moved. */
function countBodyLines(texts) {
  const m = new Map();
  for (const t of texts) {
    if (t == null) continue;
    for (const l of String(splitFM(stripBom(t)).body || "").split("\n")) { const k = l.trimEnd(); if (k) m.set(k, (m.get(k) || 0) + 1); }
  }
  return m;
}

/** Why `rel` cannot be written as a file name, or null. Pure. */
function nameProblem(rel, absLength = 0) {
  const parts = String(rel).split("/");
  for (const seg of parts) {
    if (CONTROL_RE.test(seg)) return { code: "INVALID_NAME", message: `"${rel.replace(CONTROL_RE, "?")}" has a control character in its name` };
    const bytes = Buffer.byteLength(seg, "utf8");
    if (bytes > NAME_MAX_BYTES) return { code: "NAME_TOO_LONG", message: `the file name "${seg.slice(0, 40)}…" is ${bytes} bytes long (the limit is ${NAME_MAX_BYTES})` };
  }
  if (absLength > PATH_MAX_BYTES) return { code: "PATH_TOO_LONG", message: `the path of "${parts[parts.length - 1].slice(0, 40)}…" is ${absLength} bytes long (the limit is ${PATH_MAX_BYTES})` };
  return null;
}

/**
 * createWriteJournal({ store, writer, dir, log, now, fsp }) → { commit, recover, retry, pending, kept,
 * recentEvents, flush, dir }. `dir`: memglow's data folder (the journal is its "write-journal"
 * sub-folder), or null → `<root>/.memglow-journal`. `fsp` (tests): the fs.promises used for the
 * journal's own files and for removing a created file when undoing — fault injection.
 */
function createWriteJournal({ store, writer, dir = null, log = () => {}, now = Date.now, fsp = fs.promises }) {
  const jdir = dir ? path.join(dir, "write-journal") : path.join(store.root, ".memglow-journal");
  const mode = writer.fsyncMode || "sync";
  const events = createEventLog({
    dir: dir || null, file: "write-journal-log.json", keepMs: 90 * 86400000, max: 500, now, label: "write-journal",
    clean: (e) => (e && typeof e.t === "number" && typeof e.kind === "string" ? { t: e.t, kind: e.kind, note: String(e.note || "").slice(0, 200), detail: String(e.detail || "").slice(0, 500) } : null),
  });
  function emit(kind, note, detail) {
    events.add({ t: now(), kind, note, detail });
    log(`memglow write-journal: ${kind}${note ? " " + note : ""}${detail ? " — " + String(detail).slice(0, 300) : ""}`);
  }

  // ---- the journal's own files ----

  async function syncPath(p) {
    let fh = null;
    try { fh = await fsp.open(p, "r"); await fh.sync(); } catch { /* not supported everywhere: best effort */ }
    finally { if (fh) await fh.close().catch(() => {}); }
  }
  async function writeIntent(record) {
    await fsp.mkdir(jdir, { recursive: true, mode: 0o700 });
    const file = path.join(jdir, record.id + ".json");
    const tmp = path.join(jdir, "." + record.id + ".tmp");
    let fh = null;
    try {
      fh = await fsp.open(tmp, "wx", 0o600);
      await fh.writeFile(JSON.stringify(record), "utf8");
      if (mode !== "none") await fh.sync();
      await fh.close(); fh = null;
      await fsp.rename(tmp, file);
    } catch (e) {
      if (fh) await fh.close().catch(() => {});
      await fsp.unlink(tmp).catch(() => {});
      throw e;
    }
    if (mode !== "none") await syncPath(jdir);
    return file;
  }
  const finished = new Set(); // intent files of complete changes that could be neither marked nor removed
  /** A complete change: its intent file is marked as such, then removed. → whether it is gone. */
  async function finishIntent(file) {
    let at = file;
    for (let i = 0; i < FINISH_TRIES; i++) {
      if (i) await new Promise((ok) => setTimeout(ok, FINISH_WAIT_MS * i));
      if (!at.endsWith(".committed")) {
        const mark = file.replace(/\.json$/, ".committed");
        try { await fsp.rename(file, mark); at = mark; if (mode !== "none") await syncPath(jdir); } catch { /* removing it is enough */ }
      }
      try { await fsp.unlink(at); } catch (e) { if (!e || e.code !== "ENOENT") continue; }
      if (mode !== "none") await syncPath(jdir);
      finished.delete(file);
      return true;
    }
    if (at === file) finished.add(file);
    return false;
  }
  /** A change taken back, in whole or in part: its intent file is kept, out of the way. */
  async function resolveIntent(file) {
    await fsp.rename(file, file.replace(/\.json$/, ".resolved"));
    if (mode !== "none") await syncPath(jdir);
  }
  /** The intent files waiting (a change that neither finished nor could be undone, or a finished one
   * whose file could not be removed). Synchronous. */
  function pending() { return filesOf(/^[0-9a-z-]+\.(?:json|committed)$/i).map((n) => path.join(jdir, n)); }
  function filesOf(re, folder = jdir) {
    try { return fs.readdirSync(folder, { withFileTypes: true }).filter((d) => !d.isDirectory() && re.test(d.name)).map((d) => d.name).sort(); } catch { return []; }
  }
  /** What is kept, and never removed by memglow: changes waiting, set aside, damaged; trash folders. */
  function kept() {
    let trash = 0;
    try { trash = fs.readdirSync(path.join(store.root, ".trash"), { withFileTypes: true }).filter((d) => d.isDirectory()).length; } catch { /* no trash yet */ }
    return { waiting: pending().length, resolved: filesOf(/\.resolved$/).length, unreadable: filesOf(/\.unreadable$/).length, trash, dir: jdir };
  }
  const realOf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  /** Whether an intent file is about another notes folder than this one (the same one by another path is not). */
  const elsewhere = (rec) => !!rec.root && path.resolve(rec.root) !== path.resolve(store.root) && realOf(rec.root) !== realOf(store.root);
  const keyOf = (rel) => String(rel).normalize("NFC").toLowerCase();
  /** The first of `rels` that a waiting intent file is about, or null: maintenance leaves it alone. */
  function blocked(rels) {
    const want = new Set(rels.filter(Boolean).map(keyOf));
    for (const file of pending()) {
      let rec = null, text;
      try { text = fs.readFileSync(file, "utf8"); }
      catch (e) { if (e && e.code === "ENOENT") continue; return path.basename(file); } // it could be about any note: in doubt, none is touched
      try { rec = JSON.parse(text); } catch { continue; } // damaged: nothing will ever act on it
      if (!rec || !Array.isArray(rec.steps) || elsewhere(rec)) continue;
      const hit = rec.steps.find((s) => s && want.has(keyOf(s.rel)));
      if (hit) return hit.rel;
    }
    return null;
  }

  // ---- compare-and-swap ----

  /** The file's state now: { t (writer target), text (BOM dropped) | null, bom, sha | null }. */
  async function stateOf(rel) {
    const t = await writer.target(rel);
    if (!t.stat) return { t, text: null, bom: false, sha: null };
    const disk = await writer.readText(t.abs);
    return { t, text: stripBom(disk), bom: disk.charCodeAt(0) === 0xfeff, sha: sha(disk) };
  }

  /** Step 2: every step checked against the disk; throws before anything is written. */
  async function prepare(steps) {
    const out = [];
    const seen = new Set();
    for (const s of steps) {
      if (!s || typeof s.after !== "string") throw new JournalError("a step needs its new text", "BAD_STEP", s && s.rel);
      const create = s.before == null;
      if (!create && stripBom(s.before) === stripBom(s.after)) continue; // changes nothing
      const rel = writer.cleanRel(s.rel);
      const key = rel.normalize("NFC").toLowerCase();
      if (seen.has(key)) throw new JournalError(`"${rel}" is written twice by one change`, "DUPLICATE_TARGET", rel);
      seen.add(key);
      const np = nameProblem(rel, Buffer.byteLength(path.join(store.root, rel), "utf8"));
      if (np) throw new JournalError(np.message, np.code, rel);
      const cur = await stateOf(rel);
      if (create) {
        if (cur.t.stat) throw new StaleWriteError(`"${rel}" already exists`, "EXISTS", rel);
      } else if (!cur.t.stat) {
        if (store.refreshNote) store.refreshNote(rel);
        throw new StaleWriteError(`"${rel}" is gone: it was moved or deleted since it was read`, "VANISHED", rel);
      } else if (cur.sha !== sha(s.before)) {
        if (store.refreshNote) store.refreshNote(rel);
        throw new StaleWriteError(`"${rel}" changed since it was read: nothing was written`, "CHANGED", rel);
      }
      // A byte-order mark the file starts with is kept (the store drops it from the text it holds).
      const after = cur.bom && s.after.charCodeAt(0) !== 0xfeff ? BOM + s.after : s.after;
      const before = create ? null : (cur.bom ? BOM : "") + stripBom(s.before);
      out.push({ rel: cur.t.rel, kind: create ? "create" : "replace", before, after, beforeSha: create ? null : cur.sha, afterSha: sha(after), t: cur.t });
    }
    return out;
  }

  async function applyStep(p) {
    const st = await writer.writeAtomic(p.t.abs, p.after, p.t.stat);
    if (mode === "deferred") { await syncPath(p.t.abs); await syncPath(path.dirname(p.t.abs)); }
    store.noteWritten(p.rel, p.after, st);
    writer.wrote([p.rel]);
  }

  /** How many lines of the original notes would be left in fewer copies than they had if `step`
   * were taken back now — counted over the files of the change, as they are on disk. */
  async function linesOnlyIn(step, steps) {
    const now = [], then = [];
    for (const s of steps) {
      const text = (await stateOf(s.rel)).text;
      now.push(text);
      then.push(s === step ? (s.kind === "create" ? null : s.before) : text);
    }
    const had = countBodyLines(steps.map((s) => s.before)), have = countBodyLines(now), left = countBodyLines(then);
    let lost = 0;
    for (const l of countBodyLines([step.after]).keys()) lost += Math.max(0, Math.min(had.get(l) || 0, have.get(l) || 0) - (left.get(l) || 0));
    return lost;
  }

  /** Takes one written step back; the caller has checked that the file holds exactly `step.after`. */
  async function undoStep(step, cur, trash) {
    const tell = (fn) => { try { fn(); } catch { try { if (store.refreshNote) store.refreshNote(cur.t.rel); } catch { /* the next poll */ } } };
    if (step.kind === "create") {
      await writer.toTrash(cur.t.isLink ? cur.t.linkAbs : cur.t.abs, cur.t.rel, await trash());
      tell(() => store.noteRemoved(cur.t.rel));
    } else {
      await writer.backupToTrash(cur.t.abs, cur.t.rel);
      const st = await writer.writeAtomic(cur.t.abs, step.before, cur.t.stat);
      if (mode === "deferred") { await syncPath(cur.t.abs); await syncPath(path.dirname(cur.t.abs)); }
      tell(() => store.noteWritten(cur.t.rel, step.before, st));
    }
    tell(() => writer.wrote([cur.t.rel]));
  }

  /**
   * Takes back what a change left on disk, the last file first (the one that lost lines gets them
   * back before the ones that received them go). → { undone, kept (they hold lines found nowhere
   * else), changed (edited since, left as they are), failed: [rel], trashRel }.
   */
  async function undoAll(steps) {
    const out = { undone: [], kept: [], changed: [], failed: [], trashRel: null };
    const trash = async () => out.trashRel || (out.trashRel = await writer.trashFolder());
    for (const s of steps.slice().reverse()) {
      try {
        const cur = await stateOf(s.rel);
        if (cur.sha !== s.afterSha) {
          if (s.kind === "create" ? cur.t.stat : cur.sha !== s.beforeSha) out.changed.push(s.rel);
          continue;
        }
        if (await linesOnlyIn(s, steps)) { out.kept.push(s.rel); continue; }
        await undoStep(s, cur, trash);
        out.undone.push(s.rel);
      } catch { out.failed.push(s.rel); }
    }
    return out;
  }
  const keptWords = (u) => (u.kept.length ? `; ${u.kept.join(", ")} kept, because some lines are nowhere else (others may now be in two notes)` : "");

  /**
   * commit({ op, note, steps }) → { written: [rel], journaled: boolean }. Throws StaleWriteError
   * (nothing written), or the write error of the failing step, with `e.outcome`: "rolled-back"
   * (as before), "kept" (some files had to stay, no line lost) or "pending" (the intent file is
   * left for recover()); `e.rolledBack` is true for the first one only.
   */
  function commit({ op, note = "", steps }) {
    return writer.run(async () => {
      const prepared = await prepare(Array.isArray(steps) ? steps : []);
      if (!prepared.length) return { written: [], journaled: false };
      for (const f of pending()) if (f.endsWith(".committed") || finished.has(f)) await finishIntent(f);
      const busy = blocked(prepared.map((p) => p.rel));
      if (busy) throw new StaleWriteError(`"${busy}" belongs to an earlier change that is not settled yet: maintenance leaves it alone until then`, "BLOCKED", busy);
      let file = null;
      if (prepared.length > 1) {
        const id = `${now()}-${crypto.randomBytes(4).toString("hex")}`;
        file = await writeIntent({
          version: 1, id, op: String(op || ""), note: String(note || ""), t: now(), root: store.root,
          steps: prepared.map((p) => ({ rel: p.rel, kind: p.kind, beforeSha: p.beforeSha, afterSha: p.afterSha, before: p.before, after: p.after })),
        });
      }
      try {
        for (const p of prepared) await applyStep(p);
      } catch (e) {
        const u = await undoAll(prepared);
        let outcome = u.failed.length ? "pending" : u.kept.length ? "kept" : "rolled-back";
        if (outcome !== "pending" && file) { try { await resolveIntent(file); } catch { outcome = "pending"; } }
        try { e.outcome = outcome; e.rolledBack = outcome === "rolled-back"; } catch { /* a frozen error */ }
        if (outcome === "pending" && file) unsettled.add(file);
        if (outcome === "pending") emit("journal-pending", note, `${op}: ${e.message} — could not be undone now${file ? ", tried again at the next scan or start" : ""}`);
        else if (outcome === "kept") emit("journal-kept", note, `${op}: ${e.message} — ${u.changed.join(", ") || "a note"} changed meanwhile, left as is${keptWords(u)}`);
        throw e;
      }
      if (file && !(await finishIntent(file))) {
        unsettled.add(file).add(file.replace(/\.json$/, ".committed"));
        emit("journal-pending", note, `${op}: done, but its intent file could not be removed; these notes are left alone until it can be`);
      }
      return { written: prepared.map((p) => p.rel), journaled: !!file };
    });
  }

  // ---- recovery ----

  async function recoverOne(file) {
    if (file.endsWith(".committed") || finished.has(file)) { // the change was complete: whatever the notes hold now is the owner's
      if (!(await finishIntent(file))) throw new Error("the intent file of a complete change cannot be removed");
      return { file, outcome: "completed", detail: "was already complete" };
    }
    let rec, text;
    try { text = await fsp.readFile(file, "utf8"); }
    catch (e) {
      if (e && e.code === "ENOENT") return { file, outcome: "gone" }; // settled meanwhile
      throw new Error(`the intent file cannot be read now (${(e && e.code) || (e && e.message)})`); // a disk or permission error says nothing about its content
    }
    try { rec = JSON.parse(text); } catch { rec = null; }
    const okStep = (s) => s && typeof s.rel === "string" && (s.kind === "create" || s.kind === "replace") && typeof s.after === "string" && typeof s.afterSha === "string" && (s.kind === "create" || (typeof s.before === "string" && typeof s.beforeSha === "string"));
    if (!rec || rec.version !== 1 || !Array.isArray(rec.steps) || !rec.steps.length || !rec.steps.every(okStep)) {
      // Never guessed at: kept aside for a human (an intent file is written whole or not at all).
      await fsp.rename(file, file.replace(/\.json$/, ".unreadable")).catch(() => {});
      emit("recovery-skipped", path.basename(file), "unreadable intent file, set aside — no note was changed");
      return { file, outcome: "unreadable" };
    }
    if (elsewhere(rec)) {
      once(file, "recovery-skipped", rec.note, `${rec.op}: this unfinished change is about another notes folder (${rec.root}): left for the server of that folder`);
      return { file, outcome: "other-root" };
    }
    // A text that does not match its own checksum is never written.
    for (const s of rec.steps) {
      if (sha(s.after) !== s.afterSha || (s.kind === "replace" && sha(s.before) !== s.beforeSha)) {
        await fsp.rename(file, file.replace(/\.json$/, ".unreadable")).catch(() => {});
        emit("recovery-skipped", rec.note, `${rec.op}: the intent file does not match its own checksums, set aside — no note was changed`);
        return { file, outcome: "unreadable" };
      }
    }
    const states = [];
    for (const s of rec.steps) {
      const cur = await stateOf(s.rel);
      let state;
      if (cur.sha === s.afterSha) state = "after";
      else if (s.kind === "create" ? !cur.t.stat : cur.sha === s.beforeSha) state = "before";
      else state = "conflict";
      states.push({ s, cur, state });
    }
    const label = `${rec.op || "change"} of ${rec.steps.length} file(s)`;
    let outcome, detail;
    const write = async (x) => {
      const st = await writer.writeAtomic(x.cur.t.abs, x.cur.bom && x.s.after.charCodeAt(0) !== 0xfeff ? BOM + x.s.after : x.s.after, x.cur.t.stat);
      if (mode === "deferred") { await syncPath(x.cur.t.abs); await syncPath(path.dirname(x.cur.t.abs)); }
      store.noteWritten(x.cur.t.rel, x.s.after, st);
      writer.wrote([x.cur.t.rel]);
    };
    if (states[states.length - 1].state === "after") {
      // Steps are written in order: the last one landed, so the change was complete — unless a file
      // that received lines is not there (a power cut without fsync, a deletion): written again
      // when some of its lines are in none of the others.
      const had = countBodyLines(rec.steps.map((s) => s.before));
      const again = [];
      for (const x of states.filter((y) => y.state === "before")) {
        const have = countBodyLines(states.map((y) => (again.includes(y) ? y.s.after : y.cur.text)));
        if ([...countBodyLines([x.s.after]).keys()].some((l) => (have.get(l) || 0) < (had.get(l) || 0))) { await write(x); again.push(x); }
      }
      outcome = again.length ? "rolled-forward" : "completed";
      detail = again.length ? `${label}: ${again.map((x) => x.s.rel).join(", ")} was missing, written again` : `${label}: was already complete`;
      if (!(await finishIntent(file))) detail += "; its intent file could not be removed";
    } else if (!states.some((x) => x.state === "conflict")) {
      const todo = states.filter((x) => x.state === "before");
      for (const x of todo) await write(x);
      outcome = "rolled-forward"; detail = `${label}: interrupted, completed now (${todo.map((x) => x.s.rel).join(", ")})`;
      if (!(await finishIntent(file))) detail += "; its intent file could not be removed";
    } else {
      // A target changed since the interruption: never overwritten. What this change wrote is
      // taken back instead, as far as no line is lost by it (undoAll).
      const u = await undoAll(rec.steps);
      if (u.failed.length) throw new Error(`${u.failed.join(", ")} could not be taken back`);
      outcome = u.kept.length ? "kept" : "rolled-back";
      detail = `${label}: interrupted, and ${u.changed.join(", ")} changed since — left as is; taken back: ${u.undone.length ? u.undone.join(", ") : "nothing"}${u.undone.length ? " (in the trash)" : ""}${keptWords(u)}`;
      await resolveIntent(file);
    }
    emit("recovered-" + outcome, rec.note, detail);
    return { file, outcome, op: rec.op, note: rec.note, detail };
  }

  const unsettled = new Set(); // intent files this process left waiting itself
  const told = new Set(); // what was said once is not said again at every scan
  function once(file, kind, note, detail) {
    const key = [path.basename(file), kind, detail].join("\n");
    if (told.has(key)) return;
    told.add(key);
    emit(kind, note, detail);
  }

  /**
   * Settles every intent file left by an interrupted change (server start). Runs in the writer's
   * queue; an error on one file leaves it for the next try. → [{ file, outcome, … }]. Also removes
   * the temp files of intents that were never completed: nothing was written for them.
   */
  function recover() {
    for (const n of filesOf(/^\.[0-9a-z-]+\.tmp$/i)) { try { fs.unlinkSync(path.join(jdir, n)); } catch { /* the next start */ } }
    return settle(() => true);
  }
  /**
   * The same between two starts, before each maintenance scan. A file that another process wrote
   * less than RETRY_AGE_MS ago may be a change that process is writing right now: left alone.
   */
  function retry() {
    return settle((file) => {
      if (unsettled.has(file)) return true;
      try { return Date.now() - fs.statSync(file).mtimeMs >= RETRY_AGE_MS; } catch { return false; }
    });
  }
  function settle(wanted) {
    if (!pending().length) return Promise.resolve([]);
    return writer.run(async () => {
      const out = [];
      for (const file of pending().filter(wanted)) { // listed in the queue: no change of ours is under way
        try { out.push(await recoverOne(file)); unsettled.delete(file); }
        catch (e) {
          once(file, "recovery-failed", path.basename(file), `${e.message} — kept, tried again at the next scan or start`);
          out.push({ file, outcome: "failed", error: e.message });
        }
      }
      events.flush();
      return out;
    });
  }

  return { commit, recover, retry, pending, blocked, kept, dir: jdir, recentEvents: (since) => events.events(since), flush: () => events.flush() };
}

// One journal per writer: the server makes it (with its data folder) before the workers start;
// a worker or splitNote() called on its own (tests, a script) gets the same one, or a default.
const byWriter = new WeakMap();
function journalFor({ store, writer, dataDir = null, log, now } = {}) {
  if (!writer || !store) return null;
  let j = byWriter.get(writer);
  if (!j) { j = createWriteJournal({ store, writer, dir: dataDir, ...(log ? { log } : {}), ...(now ? { now } : {}) }); byWriter.set(writer, j); }
  return j;
}

module.exports = { createWriteJournal, journalFor, StaleWriteError, JournalError, nameProblem, sha, NAME_MAX_BYTES };
