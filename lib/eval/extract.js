"use strict";
/**
 * memglow eval — step 1: an eval set from REAL usage, with no manual labelling.
 *
 * Reads Claude Code transcripts (~/.claude/projects/<project>/<session>.jsonl, subagent files
 * included) and turns every memory search into an EPISODE: the query the assistant typed, and the
 * note it went on to use. Nothing is asked of the owner; the labels are what the assistant did
 * next.
 *
 *   label "clicked"       the note was read (read_note / build_context) or edited right after the
 *                         search AND was in the answer the search gave at the time. The classic
 *                         click-through positive.
 *   label "blind"         a note was read right after the search but was NOT in its answer: the
 *                         search failed to surface what was needed (a negative signal about the
 *                         engine of the day, kept as a hard positive for today's).
 *   label "reformulated"  the search was followed by another search (not a parallel one, same
 *                         session, within minutes) with no read in between, and THAT one led to a
 *                         read: the first phrasing failed. Its positive is the note finally read.
 *   label "none"          nothing usable followed (answered from the snippet, abandoned, wrote a
 *                         new note…). Kept for counts and token sizes, never scored.
 *
 * Known biases, stated rather than hidden: "clicked" positives can only be notes the engine of the
 * day showed (position bias, favours the status quo); "blind" and "reformulated" are noisier (the
 * assistant may have read a note for another reason). The scorecard reports the tiers separately.
 *
 * EVIDENCE (what the read was FOR): the words of the note read that the assistant went on to
 * write itself (its next messages, tool calls and edits) and that were nowhere in the session
 * before the search. It is the proxy for "the information the user needed": a cheaper answer that
 * no longer contains these words has probably lost the point of the lookup (lib/eval/lookup-eval.js
 * scores exactly that). Kept as short hashes of index terms, never as words.
 *
 * PRIVACY: an episode keeps the query text (secret-looking lines masked), note slugs, sizes and
 * hashed evidence terms — never a note body, never a tool answer. The output file belongs in a private folder
 * (default ~/.memglow/eval/, see lib/eval/index.js), never in the repository.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { estimateTokens } = require("../cost");
const { maskSecrets } = require("../memory");
const { terms } = require("../store/text");

const TOOL_RE = /^mcp__(?:[A-Za-z0-9_-]*?)(memglow|basic-memory|basic_memory)(?:[A-Za-z0-9_-]*?)__(.+)$/;
const READ_TOOLS = new Set(["read_note", "build_context", "view_note", "read_content"]);
const EDIT_TOOLS = new Set(["edit_note"]);
const STOP_TOOLS = new Set(["write_note", "move_note", "delete_note"]);
const SEARCH_TOOLS = new Set(["search_notes", "search"]);
const DEFAULTS = { windowCalls: 6, windowMs: 15 * 60000, reformulateMs: 10 * 60000 };
// Evidence: how far after a read the assistant's own words are looked at, and size caps.
const EVIDENCE = { afterEntries: 12, maxTerms: 200, maxChars: 60000 };

const sha = (s) => crypto.createHash("sha1").update(String(s)).digest("hex");
/** The hash an evidence term is stored and compared as (the eval set never holds note words). */
const termHash = (t) => sha("memglow-evidence:" + t).slice(0, 10);
/** A term specific enough to be evidence: not a short word, not a bare small number. */
const evidenceTerm = (t) => t.length >= 4 || (t.length === 3 && /\d/.test(t) && /[a-z]/.test(t));

/** "main/memory/project/foo-bar", "memory://foo-bar", "Foo Bar.md", "foo-bar#section" → "foo-bar". */
function slugOf(s) {
  return (String(s == null ? "" : s).trim().replace(/^memory:\/\//i, "").split("#")[0].replace(/\.md$/i, "")
    .split("/").filter(Boolean).pop() || "").trim();
}
const keyOf = (s) => slugOf(s).toLowerCase();

function walk(dir, out = []) {
  let es;
  try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of es) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(p);
  }
  return out;
}

/** Text of a tool_result block; an MCP text wrap `{"result": "..."}` is unwrapped. */
function resultText(block) {
  const c = block && block.content;
  let t = Array.isArray(c) ? c.map((x) => (x && typeof x.text === "string" ? x.text : "")).join("\n") : typeof c === "string" ? c : "";
  if (t.startsWith('{"result"')) { try { const j = JSON.parse(t); if (j && typeof j.result === "string") t = j.result; } catch { /* as is */ } }
  return t;
}

/** Slugs of the hits a search answer listed, in order ("- permalink: …" lines — "### permalink: …"
 * in a lean answer —, or JSON results). */
function hitsOf(text) {
  const out = [];
  const seen = new Set();
  const add = (p) => { const k = keyOf(p); if (k && !seen.has(k)) { seen.add(k); out.push(k); } };
  for (const m of String(text).matchAll(/^(?:- |### )permalink: (\S+)/gm)) add(m[1].split("/observations/")[0]);
  if (!out.length) for (const m of String(text).matchAll(/"(?:entity|permalink)"\s*:\s*"([^"]+)"/g)) add(m[1]);
  return out;
}

const isErrorText = (t) => /^(MCP server "|Error|ECONNREFUSED|Permission for this action|The user doesn|Dynamic Client Registration|<persisted-output>)/.test(String(t).trim());

/**
 * One transcript file → its memory tool calls, in order: [{ tool, input, t, msg, text, isError }].
 * With `stream: true` the array also carries `.stream`, every entry of the session in order
 * ({ said: what the assistant wrote, seen: everything else }), and each call its position in it
 * (`at`: the entry of the call, `resultAt`: the entry of its answer) — what evidenceOf() reads.
 */
function callsOfFile(file, { stream = false } = {}) {
  let raw;
  try { raw = fs.readFileSync(file, "utf8"); } catch { return []; }
  const calls = [];
  const byId = new Map();
  const entries = [];
  const wanted = stream && /mcp__[A-Za-z0-9_-]*(memglow|basic-memory|basic_memory)[A-Za-z0-9_-]*__search/.test(raw);
  for (const line of raw.split("\n")) {
    if (!line || (!wanted && line.indexOf("mcp__") < 0 && line.indexOf("tool_result") < 0)) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const content = j && j.message && j.message.content;
    const entry = wanted ? { said: "", seen: "" } : null;
    if (entry) entries.push(entry);
    if (entry && typeof content === "string") entry.seen += content.slice(0, EVIDENCE.maxChars);
    if (!Array.isArray(content)) continue;
    const t = Date.parse(j.timestamp || "") || 0;
    const mine = j.message.role === "assistant";
    for (const b of content) {
      if (!b) continue;
      if (entry) {
        const txt = b.type === "text" ? b.text : b.type === "thinking" ? b.thinking : b.type === "tool_use" ? JSON.stringify(b.input || {}) : b.type === "tool_result" ? resultText(b) : "";
        if (typeof txt === "string" && txt) entry[mine && b.type !== "tool_result" ? "said" : "seen"] += "\n" + txt.slice(0, EVIDENCE.maxChars);
      }
      if (b.type === "tool_use" && typeof b.name === "string") {
        const m = TOOL_RE.exec(b.name);
        if (!m) continue;
        const c = { tool: m[2].replace(/^memory__/, ""), input: b.input && typeof b.input === "object" ? b.input : {}, t, msg: (j.message && j.message.id) || j.uuid || "", text: null, isError: false, at: entries.length - 1, resultAt: -1 };
        calls.push(c);
        byId.set(b.id, c);
      } else if (b.type === "tool_result" && byId.has(b.tool_use_id)) {
        const c = byId.get(b.tool_use_id);
        c.text = resultText(b);
        c.isError = b.is_error === true || isErrorText(c.text);
        c.resultAt = entries.length - 1;
      }
    }
  }
  if (wanted) calls.stream = entries;
  return calls;
}

/** The entry at which each term first appears in a session (computed once per stream). */
function firstSeenOf(stream) {
  if (stream._first) return stream._first;
  const first = new Map();
  for (let i = 0; i < stream.length; i++) for (const t of terms(stream[i].said + "\n" + stream[i].seen)) if (!first.has(t)) first.set(t, i);
  Object.defineProperty(stream, "_first", { value: first, enumerable: false });
  return first;
}

/**
 * evidenceOf(stream, from, read) → { n, terms: [hash] } or null. The index terms of the answer
 * read (`read.text`) that the assistant wrote in its next EVIDENCE.afterEntries entries, and that
 * no entry before `from` held (the question, earlier answers, earlier tool results): words the
 * session can only have taken from this read. `from` is the search that led to the read (its
 * query words prove nothing either), or the read itself when no search did. Pure.
 */
function evidenceOf(stream, from, read) {
  if (!Array.isArray(stream) || !from || !read || typeof read.text !== "string" || !(read.resultAt >= 0) || !(from.at >= 0)) return null;
  const first = firstSeenOf(stream);
  const asked = new Set(terms([from.input.query, from.input.identifier, from.input.memglow_section, read.input.identifier, read.input.memglow_section].filter((x) => typeof x === "string").join("\n")));
  const after = new Set();
  let n = 0;
  for (let i = read.resultAt + 1; i < stream.length && n < EVIDENCE.afterEntries; i++) {
    if (!stream[i].said) continue;
    n++;
    for (const t of terms(stream[i].said)) after.add(t);
  }
  const out = new Set();
  for (const t of terms(read.text)) if (evidenceTerm(t) && after.has(t) && !asked.has(t) && !(first.get(t) < from.at)) out.add(termHash(t));
  const all = [...out].sort();
  return { n: all.length, terms: all.slice(0, EVIDENCE.maxTerms) };
}

/**
 * readsOfCalls(calls, { session }) → every successful read of one note, search or no search
 * before it: { kind: "read", id, session, t, note, section?, fresh?, prod: { tokens, section },
 * evidence }. `section` is what the assistant asked `memglow_section` for (a heading, a number,
 * or — as real usage shows — a word), `prod.section` whether it was given one section. The reads
 * are what the "reads" block of the scorecard replays (lib/eval/lookup-eval.js): most of what a
 * memory costs is paid here, and most reads follow no search at all.
 */
function readsOfCalls(calls, { session = "", stream = calls && calls.stream } = {}) {
  const out = [];
  calls.forEach((c, i) => {
    if (c.tool !== "read_note" || c.isError || typeof c.text !== "string") return;
    const note = targetOf(c);
    if (!note) return;
    const r = { kind: "read", id: sha(session + "\0read\0" + i + "\0" + note).slice(0, 12), session, t: c.t, note };
    if (c.input.memglow_section != null && c.input.memglow_section !== "") r.section = maskSecrets(String(c.input.memglow_section)).slice(0, 200);
    if (c.input.memglow_fresh === true) r.fresh = true;
    r.prod = { tokens: estimateTokens(c.text), section: /^memglow: (section \d+\/\d+|\d+ of \d+ sections) of /.test(c.text) };
    const ev = stream ? evidenceOf(stream, c, c) : null;
    if (ev) r.evidence = ev;
    out.push(r);
  });
  return out;
}

function targetOf(call) {
  const i = call.input || {};
  return keyOf(i.identifier || i.url || i.permalink || i.title || "");
}

/**
 * calls (one session, in order) → episodes. Pure.
 * An episode: { id, session, t, query, args, hits (count), label, positives: [slug], via,
 *               prod: { rank, searchTokens, readTokens, empty, aliasHint } }.
 */
function episodesOfCalls(calls, { session = "", stream = calls && calls.stream, windowCalls = DEFAULTS.windowCalls, windowMs = DEFAULTS.windowMs, reformulateMs = DEFAULTS.reformulateMs } = {}) {
  const eps = [];
  const searchIdx = [];
  calls.forEach((c, i) => { if (SEARCH_TOOLS.has(c.tool) && typeof c.input.query === "string" && c.input.query.trim()) searchIdx.push(i); });
  const epAt = new Map();
  for (const i of searchIdx) {
    const c = calls[i];
    const text = c.text || "";
    const hits = c.isError ? [] : hitsOf(text);
    const args = {};
    for (const k of ["search_type", "page_size", "entity_types", "note_types", "tags", "after_date", "metadata_filters", "status", "categories"]) if (c.input[k] != null) args[k] = c.input[k];
    const phr = Array.isArray(c.input.memglow_queries) ? c.input.memglow_queries.filter((q) => typeof q === "string" && q.trim()).map((q) => maskSecrets(q.trim()).slice(0, 200)).slice(0, 4) : [];
    const ep = {
      id: "", session, t: c.t, query: maskSecrets(c.input.query.trim()).slice(0, 300), args, phrasings: phr,
      hits: hits.length, label: "none", positives: [], via: null,
      prod: { rank: 0, searchTokens: c.text == null ? null : estimateTokens(text), readTokens: null, empty: !c.isError && hits.length === 0, error: !!c.isError, aliasHint: /^- .+ `[^`]+`\n\n(# Search Results|No results)/.test(text) },
    };
    ep.id = sha(session + "\0" + i + "\0" + ep.query).slice(0, 12);
    ep._i = i; ep._hits = hits; ep._msg = c.msg;
    eps.push(ep);
    epAt.set(i, ep);
    if (c.isError) continue;
    // What did the assistant do next?
    let reads = [];
    for (let k = i + 1; k < calls.length && k <= i + windowCalls; k++) {
      const n = calls[k];
      if (n.t && c.t && n.t - c.t > windowMs) break;
      if (SEARCH_TOOLS.has(n.tool)) { if (n.msg && n.msg === c.msg) continue; break; } // a parallel search of the same turn is skipped over
      if (STOP_TOOLS.has(n.tool)) break;
      if (n.isError) continue;
      if (READ_TOOLS.has(n.tool) || EDIT_TOOLS.has(n.tool)) {
        const tgt = targetOf(n);
        if (!tgt) continue;
        reads.push({ slug: tgt, via: READ_TOOLS.has(n.tool) ? "read" : "edit", tokens: n.text == null ? null : estimateTokens(n.text), section: !!n.input.memglow_section, call: n });
      }
    }
    // An edit that follows a read of the same note adds nothing; an edit alone counts only when
    // the note was in the answer (else it is the session's own bookkeeping, not a lookup).
    const inHits = reads.filter((r) => hits.includes(r.slug));
    const blind = reads.filter((r) => r.via === "read" && !hits.includes(r.slug));
    ep._reads = reads;
    if (inHits.length) {
      ep.label = "clicked";
      ep.positives = [...new Set(inHits.map((r) => r.slug))];
      ep.via = inHits[0].via;
      ep.prod.rank = Math.min(...ep.positives.map((s) => hits.indexOf(s) + 1));
      ep.prod.readTokens = inHits[0].tokens;
      ep._read = inHits.find((r) => r.via === "read") || null;
    } else if (blind.length) {
      ep._blind = blind;
    }
  }
  // Second pass: blind reads and reformulations. A read that a PARALLEL search of the same turn
  // already explains (it was in that one's answer) is not held against this one.
  for (let s = 0; s < searchIdx.length; s++) {
    const ep = epAt.get(searchIdx[s]);
    if (ep.label !== "none" || ep.prod.error) continue;
    if (ep._blind) {
      const siblings = eps.filter((o) => o !== ep && o._msg && o._msg === ep._msg);
      const left = ep._blind.filter((r) => !siblings.some((o) => o._hits.includes(r.slug)));
      if (left.length && !siblings.some((o) => o.label === "clicked")) {
        ep.label = "blind"; ep.positives = [...new Set(left.map((r) => r.slug))].slice(0, 2); ep.via = "read"; ep.prod.readTokens = left[0].tokens; ep._read = left[0];
      }
      continue;
    }
    // No read at all: was the very next memory call another search (not parallel), soon after?
    const next = calls[ep._i + 1];
    if (!next || !SEARCH_TOOLS.has(next.tool) || (next.msg && next.msg === ep._msg)) continue;
    if (ep.t && next.t && next.t - ep.t > reformulateMs) continue;
    // Follow the chain of reformulations to the first search that got a positive.
    let k = s + 1, hops = 0, found = null;
    while (k < searchIdx.length && hops < 4) {
      const o = epAt.get(searchIdx[k]);
      if (o._msg === ep._msg) { k++; continue; }
      if (o.t && ep.t && o.t - ep.t > reformulateMs) break;
      if (o.label === "clicked" || o.label === "blind") { found = o; break; }
      if (o._reads && o._reads.length) break;
      k++; hops++;
    }
    if (found && !found.positives.some((p) => ep._hits.slice(0, 3).includes(p))) {
      ep.label = "reformulated"; ep.positives = found.positives.slice(); ep.via = "chain";
      ep.prod.rank = Math.min(Infinity, ...found.positives.map((p) => ep._hits.indexOf(p) + 1).filter((r) => r > 0));
      if (!Number.isFinite(ep.prod.rank)) ep.prod.rank = 0;
    }
  }
  // What the read was for (see evidenceOf): only when the session's entries were collected.
  if (stream) for (const ep of eps) {
    if (!ep._read || !ep.positives.includes(ep._read.slug)) continue;
    const ev = evidenceOf(stream, calls[ep._i], ep._read.call);
    if (ev) { ep.evidence = ev; ep.evidence.note = ep._read.slug; }
  }
  for (const ep of eps) { delete ep._read; delete ep._i; delete ep._hits; delete ep._msg; delete ep._reads; delete ep._blind; }
  return eps;
}

/**
 * extract({ dirs, since, until }) → { episodes, stats }. `dirs`: transcript folders (searched
 * recursively for *.jsonl). Episodes are sorted by time; an identical (query, positives) pair is
 * kept once per session only.
 */
function extract({ dirs = [], since = 0, until = Infinity, ...opts } = {}) {
  const files = dirs.flatMap((d) => walk(d)).sort();
  const episodes = [], reads = [];
  const stats = { files: files.length, sessions: 0, calls: {}, searches: 0, errors: 0 };
  for (const f of files) {
    const calls = callsOfFile(f, { stream: opts.evidence !== false });
    if (!calls.length) continue;
    stats.sessions++;
    for (const c of calls) stats.calls[c.tool] = (stats.calls[c.tool] || 0) + 1;
    const session = sha(f).slice(0, 10);
    for (const r of readsOfCalls(calls, { session })) if (!(r.t && (r.t < since || r.t > until))) reads.push(r);
    const seen = new Set();
    for (const ep of episodesOfCalls(calls, { session, ...opts })) {
      if (ep.t && (ep.t < since || ep.t > until)) continue;
      stats.searches++;
      if (ep.prod.error) { stats.errors++; continue; }
      const k = ep.query.toLowerCase() + "\0" + ep.positives.join(",");
      if (seen.has(k)) continue;
      seen.add(k);
      episodes.push(ep);
    }
  }
  episodes.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
  reads.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
  stats.episodes = episodes.length;
  stats.reads = reads.length;
  stats.byLabel = {};
  for (const e of episodes) stats.byLabel[e.label] = (stats.byLabel[e.label] || 0) + 1;
  const dated = episodes.filter((e) => e.t > 0);
  stats.from = dated.length ? new Date(dated[0].t).toISOString().slice(0, 10) : null;
  stats.to = episodes.length ? new Date(episodes[episodes.length - 1].t).toISOString().slice(0, 10) : null;
  return { episodes, reads, stats };
}

function writeEvalSet(file, { episodes, reads = [], stats }, meta = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const head = { memglow_eval_set: 1, created: new Date().toISOString(), stats, ...meta };
  fs.writeFileSync(file, [JSON.stringify(head), ...episodes.map((e) => JSON.stringify(e)), ...reads.map((e) => JSON.stringify(e))].join("\n") + "\n", { mode: 0o600 });
  // `mode` only counts when the file is created: a set written over an older, wider file is closed too.
  try { fs.chmodSync(file, 0o600); } catch { /* not ours to change */ }
}

function readEvalSet(file) {
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim());
  let head = {};
  const episodes = [], reads = [];
  for (const l of lines) {
    const j = JSON.parse(l);
    if (j && j.memglow_eval_set) head = j; else if (j && j.kind === "read") reads.push(j); else if (j && typeof j.query === "string") episodes.push(j);
  }
  return { head, episodes, reads };
}

module.exports = { extract, episodesOfCalls, readsOfCalls, callsOfFile, evidenceOf, termHash, evidenceTerm, hitsOf, slugOf, keyOf, writeEvalSet, readEvalSet, DEFAULTS };
