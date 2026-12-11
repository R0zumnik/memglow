"use strict";
/**
 * memglow memory server — lexical search over the store, optionally fused with semantic
 * (embedding) search (lib/store/semantic.js). Without a configured provider, "vector", "semantic"
 * and "hybrid" search types run this exact same lexical engine, unchanged (see
 * test/semantic-search.test.js "OFF by default" for the byte-identity check) — memglow ships no
 * embeddings model and adds no dependency; semantic search is opt-in, local-first, off by default.
 *
 * Ranking: BM25-style over weighted fields (title ≫ permalink/slug, tags > description > headings
 * > other frontmatter values > body), accent folding, English + French stop-words, a light plural
 * stemmer, prefix matching (any term of 3+ characters also matches longer index terms, at a
 * discount; `term*` asks for it explicitly at full weight), a bonus for covering more of the
 * query, for an exact title/slug match and for the words appearing as a phrase. Ties are broken by
 * permalink, so the order is deterministic.
 *
 * Query syntax: words (implicitly OR, ranked), "quoted phrases" (required), `a AND b` (both
 * required), `a OR b`, `NOT a` / `-a` (excluded), `term*`, `tag:name` (tag filter), parentheses
 * ignored.
 *
 * Semantic fusion (only when `semantic.configured()` is true, see createSearch's 2nd argument):
 * "vector"/"semantic" rank purely by cosine similarity of the query embedding against the note's
 * chunk embeddings (max-pooled to one score per note); "hybrid" fuses that ranking with the
 * lexical one by Reciprocal Rank Fusion. The query embedding call has a short timeout — on a
 * timeout or a down provider, `search()` falls back to the plain lexical ranking for that one
 * query (never throws, never blocks other searches). `search()` stays SYNCHRONOUS (returns the
 * plain `{results,...}` object, not a Promise) in every case except exactly this one: configured
 * semantic engine + a "vector"/"semantic"/"hybrid" type + a non-empty query — there, and only
 * there, it returns a Promise (same convention the write tools already use elsewhere in this
 * codebase: callers check `typeof result.then === "function"`).
 */
const crypto = require("crypto");
const fs = require("fs");
const { fold, words, terms, stem, STOP_WORDS, globToRegExp, TOKEN_RE, ASCII_TOKEN_RE, tokeniserId } = require("./text");
const NON_ASCII = /[^\x00-\x7f]/;
const { parseTimeframe } = require("./timeframe");
const { significantWords } = require("../learned-aliases");

// 0.4.11.1: a dedicated "hub" field — the hub's own title + description, folded into a PART's
// (frontmatter `part_of`/`parent`) own index entry, see buildHubResolver()/docOf() below — so a
// search for the hub's words still surfaces the part even when the part's own text never repeats
// them (the owner's hub-and-spoke convention keeps a part's body about its own slice only). Kept
// DELIBERATELY LOW (lower than "meta"): measured against a 31-query real-usage duel (CHANGELOG
// 0.4.11.1), a weight of 2.5 (between "desc" and "head", as a first guess) made siblings of a
// multi-part hub score MORE alike — the hub's words now dominating every one of its own parts'
// entries — which hurt exactly the case of picking ONE part out of several, worsening this
// duel's MRR (0.280 → 0.276). 0.5 was the highest weight that never regressed a single pair
// (0.281, a touch better than off) while still turning a "found nowhere" into a real, if modest,
// hit on the synthetic fixture (test/store-search-recall.test.js) — a quiet tie-breaker, not a
// dominant signal.
const FIELD_WEIGHTS = { title: 8, path: 4, tags: 4, desc: 3, head: 2, meta: 1.5, hub: 0.5, body: 1 };
const K1 = 1.2, B = 0.75;
const PREFIX_DISCOUNT = 0.6;
// 0.4.11.1: fuzzy (edit-distance-1) matches are riskier than a prefix match (a typo could just as
// well be a different, shorter real word), so they are discounted harder.
const FUZZY_DISCOUNT = 0.45;
// 0.4.11.1: an OR-fallback hit (search()) is a query that FAILED its own AND/phrase requirement —
// discounted hard so it only ever fills out a short page, never outranks a real strict match.
const OR_FALLBACK_DISCOUNT = 0.3;
const MAX_EXPANSIONS = 60;
// 0.4.11.1 (better recall): a query/index term shorter than this is never treated as a prefix or
// fuzzy stand-in for a longer word — too many unrelated words share a short prefix or are one
// edit away from each other, which would cost precision (rank-1/MRR) for little recall gained.
const PREFIX_MIN_LEN = 5;
const FUZZY_MIN_LEN = 6;
const SKIP_META = new Set(["title", "permalink", "description", "tags", "type"]);
// 0.5.9: an archive-like note never outranks a LIVE note with a comparable text match — it still
// surfaces when it is the only/best match, just discounted. Same folder-name convention as
// lib/auto-split.js's own DEFAULT_EXCLUDE_FOLDERS (kept as a plain constant here, not imported,
// to keep this module free of lib/auto-split.js's own, heavier requires).
const ARCHIVE_FOLDER_NAMES = ["archive"];
const ARCHIVE_PENALTY_DEFAULT = 0.6;

/** A note whose slug ends with "-archive", or that lives under an `archive`-named folder (any
 * depth, any segment — not just a root-level one), or that declares `status: archived` — see the
 * module's own 0.5.9 note above. Pure. */
function isArchiveNote(n) {
  if (!n) return false;
  if (typeof n.status === "string" && n.status.trim().toLowerCase() === "archived") return true;
  const slug = String((n && (n.slug || n.base)) || "").toLowerCase();
  if (slug.endsWith("-archive")) return true;
  if (typeof n.rel === "string") {
    const segs = n.rel.split("/").slice(0, -1);
    if (segs.some((s) => ARCHIVE_FOLDER_NAMES.includes(String(s).toLowerCase()))) return true;
  }
  return false;
}

/** `search.archivePenalty` top-level config key (+ env MEMGLOW_SEARCH_ARCHIVE_PENALTY) — the
 * multiplicative discount applied to an archive-like note's (isArchiveNote() above) text-search
 * score. Clamped to [0,1]; 1 = off. Same *Settings() shape as every other config resolver in this
 * codebase (e.g. lib/learned-aliases.js's usageBoostSettings) — `raw` is the "search" object
 * itself (`cfg.search`), not a further-nested one (this is a single scalar, not a sub-table). */
function archivePenaltySettings(raw = {}, env = {}) {
  const a = raw && typeof raw === "object" ? raw : {};
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const n = num(env.MEMGLOW_SEARCH_ARCHIVE_PENALTY) ?? num(a.archivePenalty) ?? ARCHIVE_PENALTY_DEFAULT;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

function metaText(fm) {
  const out = [];
  const visit = (v, depth) => {
    if (depth > 3 || v == null) return;
    if (typeof v === "string") out.push(v);
    else if (typeof v === "number" || typeof v === "boolean") out.push(String(v));
    else if (Array.isArray(v)) v.forEach((x) => visit(x, depth + 1));
    else if (typeof v === "object") Object.values(v).forEach((x) => visit(x, depth + 1));
  };
  for (const [k, v] of Object.entries(fm || {})) if (!SKIP_META.has(k)) visit(v, 0);
  return out.join(" ");
}

/** " w1 w2 w3 " — folded words joined by single spaces: how a query clause carries a phrase. */
const phraseText = (s) => " " + words(s).join(" ") + " ";

/**
 * core-perf (after 0.6.3) — a note's text for phrase checks and snippets, kept as NUMBERS: every folded word of the
 * memory gets one id (WORD_ID), a note keeps the ids of its words in order (`seq`: title, then
 * description, tags and body — the old "phrase" string, word for word) and where each body line
 * ends in it (`lineEnd`). It replaces, per note, a string holding every folded word again (the
 * phrase text) and one Set of term strings per body line (snippets), which together were more
 * than half of the server's heap (measured on a 478-note memory: 59 of 110 MB) and most of the
 * garbage made while indexing. Each distinct word is checked against the stop-words and stemmed
 * ONCE (WORD_TERM), and every index term is one shared string (internTerm) instead of one copy
 * per note. A word of a deleted or rewritten note keeps its id, so the tables are BOUNDED: once
 * they hold far more words than the notes do now (WORD_TABLE below — months of notes full of
 * one-off tokens), they are emptied and the index is rebuilt once (resetWordTable).
 */
let WORD_ID = new Map(); // folded word → id
let WORD_TERM = []; // id → its index term (stemmed), null for a stop-word
let TERM_INTERN = new Map();
// Every structure holding word ids belongs to one EPOCH of the tables: a per-note entry of an
// older epoch is never found (the caches are replaced), an index of an older epoch is rebuilt.
let WORD_EPOCH = 0;
const WORD_TABLE = { min: 200000, ratio: 6 }; // emptied when over `min` words AND over `ratio` × the index vocabulary
function resetWordTable() {
  WORD_ID = new Map(); WORD_TERM = []; TERM_INTERN = new Map();
  TEXT_CACHE = new WeakMap(); DOC_CACHE = new WeakMap();
  if (SAVED.ids) SAVED.ids.fill(-1); // a words file being read: its words get their ids again
  SCR_STAMP = new Uint32Array(0); scrKey = null; // snippet()'s scratch is indexed by word id
  WORD_EPOCH++;
}
// A token cut out of a long string can keep that whole string alive (V8 sliced strings, 13+
// characters): what is kept for the life of the server is copied flat first.
const flat = (s) => (s.length < 13 ? s : Buffer.from(s, "utf8").toString("utf8"));
function internTerm(t) {
  let v = TERM_INTERN.get(t);
  if (v === undefined) { v = flat(t); TERM_INTERN.set(v, v); }
  return v;
}
function wordId(w) {
  let id = WORD_ID.get(w);
  if (id === undefined) {
    id = WORD_TERM.length;
    WORD_ID.set(flat(w), id);
    WORD_TERM.push(STOP_WORDS.has(w) ? null : internTerm(stem(w)));
  }
  return id;
}

// note → { seq: Int32Array, bodyAt, lineEnd: Int32Array } (see above), built once per note version.
let TEXT_CACHE = new WeakMap();
/**
 * 0.4.10.2: a note body is tokenised ONCE — line by line (tokens never span a line break, so the
 * concatenation is exactly what tokenising the whole body gives). `seq` = the word ids of
 * title + description + tags + body; `lineEnd[i]` = where body line i ends, counted from `bodyAt`.
 */
function textOf(note) {
  let x = TEXT_CACHE.get(note);
  if (x) return x;
  // 0.4.12.1: `note.lines`/`note.body` are derived (from `raw`) on each access — read once.
  const body = note.body;
  const tags = note.tags.join(" ");
  // Engine loop, round 6: while a start-up reads or writes the file of saved words, each note's
  // text is named by a hash of exactly what is tokenised below; a note whose hash is in the file
  // gets its words from it.
  const key = SAVED.on ? savedKey(note.title, note.description, tags, body) : null;
  if (key && SAVED.entries) {
    x = savedText(key);
    if (x) { SAVED.hits++; SAVED.used.add(key.toString("latin1")); TEXT_CACHE.set(note, x); return x; }
  }
  const ids = [];
  for (const w of words(note.title)) ids.push(wordId(w));
  for (const w of words(note.description)) ids.push(wordId(w));
  for (const w of words(tags)) ids.push(wordId(w));
  const bodyAt = ids.length;
  const lines = body.split(/\r?\n/);
  const lineEnd = new Int32Array(lines.length);
  // The body is folded in ONE call; fold() never creates or removes a line break, so its lines
  // line up with `lines`.
  const flines = fold(body).split(/\r?\n/);
  const aligned = flines.length === lines.length;
  for (let li = 0; li < lines.length; li++) {
    const fl = aligned ? flines[li] : fold(lines[li]);
    const ws = fl.match(NON_ASCII.test(fl) ? TOKEN_RE : ASCII_TOKEN_RE);
    if (ws) for (let k = 0; k < ws.length; k++) ids.push(wordId(ws[k]));
    lineEnd[li] = ids.length - bodyAt;
  }
  x = { seq: Int32Array.from(ids), bodyAt, lineEnd, key };
  if (key) SAVED.misses++;
  TEXT_CACHE.set(note, x);
  return x;
}

/**
 * Engine loop, round 6 — the words of the notes kept on disk between two starts. Giving each word
 * of each body its id was 1.6 of the 2.6 s of CPU of a start (round 5.5); the words of a note
 * that has not changed are the same as last time, so they are read instead of worked out.
 *
 * The file (`wordsFile`, in the data folder) holds one list of the distinct words and, per note,
 * the hash of its title, description, tags and body, then its word sequence as numbers into that
 * list and its line ends. A word of the list gets its id here when the first note that holds it
 * is read, which is when a fresh pass would meet it: the ids, and everything built on them, are
 * the very ones a start without the file gives.
 *
 * It is never trusted further than it can be checked, and never needed:
 *  - the whole file is refused unless its last 20 bytes are the SHA-1 of the rest (a half-written
 *    or damaged file), its header says this format, and it was written under the same tokeniser
 *    (text.js tokeniserId(): the code of fold() and the Unicode tables of this node);
 *  - an entry is used only for a note whose hash it carries: an edited note has another hash and
 *    is tokenised as before; an entry whose numbers do not add up is dropped the same way;
 *  - the file is written to a temporary name and renamed, after the index is ready, only when
 *    this start had to tokenise something; a failed write is a warning, nothing else.
 * Removing the file, or MEMGLOW_SEARCH_WORDS_FILE=0, gives the start-up of before.
 */
const WORDS_MAGIC = Buffer.from("MGLWORD2", "latin1");
const WORDS_HEAD = WORDS_MAGIC.length + 20 + 16; // magic, tokeniser id, then four numbers: words, bytes of the word list, entries, wide (0: 16-bit numbers, 1: 32-bit)
const SAVED = { on: false, entries: null, buf: null, list: null, ids: null, wide: 0, hits: 0, misses: 0, used: new Set() };
/** The tokeniser this code runs: text.js's, and textOf() above, which cuts the body itself. */
let WORDS_ID = null;
function wordsId() {
  if (!WORDS_ID) WORDS_ID = crypto.createHash("sha1").update(tokeniserId()).update(textOf.toString()).update(NON_ASCII.toString()).digest();
  return WORDS_ID;
}
function savedKey(title0, description, tags, body) {
  const title = String(title0 == null ? "" : title0), d = String(description == null ? "" : description);
  const h = crypto.createHash("sha1");
  h.update(`${title.length}:${d.length}:${tags.length}:`);
  h.update(title, "utf8"); h.update(d, "utf8"); h.update(tags, "utf8"); h.update(body, "utf8");
  return h.digest();
}
/** Reads a words file into SAVED (hash → offset of its entry). → the number of entries, 0 when the file is refused. */
function openSavedWords(buf) {
  SAVED.entries = null; SAVED.buf = null; SAVED.list = null; SAVED.ids = null;
  if (!Buffer.isBuffer(buf) || buf.length < WORDS_HEAD + 20) return 0;
  const end = buf.length - 20, M = WORDS_MAGIC.length;
  if (!buf.subarray(0, M).equals(WORDS_MAGIC)) return 0;
  if (!buf.subarray(M, M + 20).equals(wordsId())) return 0;
  if (!crypto.createHash("sha1").update(buf.subarray(0, end)).digest().equals(buf.subarray(end))) return 0;
  const nWords = buf.readUInt32LE(M + 20), wordBytes = buf.readUInt32LE(M + 24), n = buf.readUInt32LE(M + 28), wide = buf.readUInt32LE(M + 32);
  if (wide > 1 || (!wide && nWords > 65536) || WORDS_HEAD + wordBytes > end) return 0;
  const list = nWords ? buf.toString("utf8", WORDS_HEAD, WORDS_HEAD + wordBytes).split("\n") : [];
  if (list.length !== nWords) return 0;
  for (let i = 0; i < nWords; i++) if (!list[i]) return 0;
  const entries = new Map();
  let off = WORDS_HEAD + wordBytes;
  for (let i = 0; i < n; i++) {
    if (off + 32 > end) return 0;
    const size = 32 + buf.readUInt32LE(off + 20) * (wide ? 4 : 2) + buf.readUInt32LE(off + 28) * 4;
    if (off + size > end) return 0;
    entries.set(buf.toString("latin1", off, off + 20), off);
    off += size;
  }
  if (off !== end) return 0;
  SAVED.entries = entries; SAVED.buf = buf; SAVED.list = list; SAVED.wide = wide;
  SAVED.ids = new Int32Array(nWords).fill(-1); // the file's word number → its id here, given when a note first needs it
  return entries.size;
}
/** The saved entry of this hash as a textOf() value, or null (absent, or its numbers do not add up). */
function savedText(key) {
  const off = SAVED.entries.get(key.toString("latin1"));
  if (off === undefined) return null;
  const buf = SAVED.buf, list = SAVED.list, ids = SAVED.ids, wide = SAVED.wide, nWords = list.length;
  const seqLen = buf.readUInt32LE(off + 20), bodyAt = buf.readUInt32LE(off + 24), nLines = buf.readUInt32LE(off + 28);
  if (bodyAt > seqLen) return null;
  // Copies, so that the numbers are aligned whatever the offset and the file's buffer can be let go.
  const at = buf.byteOffset + off + 32, seqBytes = seqLen * (wide ? 4 : 2);
  const local = wide ? new Uint32Array(buf.buffer.slice(at, at + seqBytes)) : new Uint16Array(buf.buffer.slice(at, at + seqBytes));
  const lineEnd = new Int32Array(buf.buffer.slice(at + seqBytes, at + seqBytes + nLines * 4));
  if (nLines ? lineEnd[nLines - 1] !== seqLen - bodyAt : seqLen !== bodyAt) return null;
  // Everything is checked before any word gets an id: a refused entry leaves the word table as it was.
  for (let i = 0; i < seqLen; i++) if (local[i] >= nWords) return null;
  for (let i = 0, prev = 0; i < nLines; i++) { const e = lineEnd[i]; if (e < prev) return null; prev = e; }
  // A word gets its id when the first note that holds it is read, in the order of that note's
  // text: the same moment, so the same id, as when the note is tokenised.
  const seq = new Int32Array(seqLen);
  for (let i = 0; i < seqLen; i++) {
    const l = local[i];
    let id = ids[l];
    if (id === -1) id = ids[l] = wordId(list[l]);
    seq[i] = id;
  }
  return { seq, bodyAt, lineEnd, key };
}
/** The words file for these notes (those already through textOf()), built a few notes per turn of
 * the event loop. → Buffer, or null when the word table was emptied meanwhile. */
async function packSavedWords(notes, { chunk = 16 } = {}) {
  const epoch = WORD_EPOCH;
  const byId = new Array(WORD_TERM.length);
  for (const [w, id] of WORD_ID) byId[id] = w;
  const toFile = new Int32Array(WORD_TERM.length).fill(-1);
  // The file cannot hold more words than the table does: the width of its numbers is known now,
  // and each note's sequence is made once, in the form it is written in.
  const wide = WORD_TERM.length > 65536 ? 1 : 0;
  const list = [], todo = [], seen = new Set();
  for (let i = 0; i < notes.length; i++) {
    if (i && i % chunk === 0) { await new Promise((ok) => setImmediate(ok)); if (WORD_EPOCH !== epoch) return null; }
    const n = notes[i], x = TEXT_CACHE.get(n);
    if (!x) continue;
    const key = x.key || savedKey(n.title, n.description, n.tags.join(" "), n.body);
    const k = key.toString("latin1");
    if (seen.has(k)) continue; // two notes with the same text: one entry serves both
    seen.add(k);
    const seq = x.seq, local = wide ? new Uint32Array(seq.length) : new Uint16Array(seq.length);
    for (let j = 0; j < seq.length; j++) {
      const id = seq[j];
      let l = toFile[id];
      if (l === -1) { l = list.length; toFile[id] = l; list.push(byId[id]); }
      local[j] = l;
    }
    todo.push({ key, local, bodyAt: x.bodyAt, lineEnd: x.lineEnd });
  }
  const wordsBuf = Buffer.from(list.join("\n"), "utf8");
  const head = Buffer.alloc(WORDS_HEAD), M = WORDS_MAGIC.length;
  WORDS_MAGIC.copy(head, 0); wordsId().copy(head, M);
  head.writeUInt32LE(list.length, M + 20); head.writeUInt32LE(wordsBuf.length, M + 24); head.writeUInt32LE(todo.length, M + 28); head.writeUInt32LE(wide, M + 32);
  const parts = [head, wordsBuf];
  for (const e of todo) {
    const h = Buffer.alloc(32);
    e.key.copy(h, 0);
    h.writeUInt32LE(e.local.length, 20); h.writeUInt32LE(e.bodyAt, 24); h.writeUInt32LE(e.lineEnd.length, 28);
    // Views, not copies: the arrays are not touched again before the one copy below.
    parts.push(h, Buffer.from(e.local.buffer, e.local.byteOffset, e.local.byteLength), Buffer.from(e.lineEnd.buffer, e.lineEnd.byteOffset, e.lineEnd.byteLength));
  }
  const sum = crypto.createHash("sha1");
  for (const part of parts) sum.update(part);
  parts.push(sum.digest());
  return Buffer.concat(parts);
}

/**
 * A start-up with the words file: beginSavedWords() before the notes are tokenised,
 * endSavedWords() once they all are. Only one start-up at a time uses it (the second one of a
 * process, if any, tokenises as before).
 */
async function beginSavedWords(file) {
  if (SAVED.on || !file) return false;
  SAVED.on = true; SAVED.hits = 0; SAVED.misses = 0; SAVED.used = new Set();
  let buf = null;
  try { buf = await fs.promises.readFile(file); } catch { buf = null; }
  let n = 0;
  try { n = buf ? openSavedWords(buf) : 0; } catch { n = 0; SAVED.entries = null; SAVED.buf = null; SAVED.list = null; SAVED.ids = null; }
  SAVED.read = n; SAVED.refused = !!buf && n === 0;
  return true;
}
/** → { read, hits, misses, refused, written: Promise<bytes written, 0 when nothing had to be> }. Never throws. */
function endSavedWords(file, notes, log = () => {}) {
  const st = { read: SAVED.read || 0, hits: SAVED.hits, misses: SAVED.misses, refused: !!SAVED.refused };
  SAVED.on = false; SAVED.entries = null; SAVED.buf = null; SAVED.list = null; SAVED.ids = null;
  // Written again when a note had to be tokenised, or when the file holds entries no note uses
  // any more (deleted or edited since): it never grows past the notes of the last start.
  const stale = st.read > SAVED.used.size;
  SAVED.used = new Set();
  // The hashes are only needed to write the file: let go of them afterwards (0.2 MB for 573 notes).
  const forget = () => { for (const n of notes) { const x = TEXT_CACHE.get(n); if (x) x.key = null; } };
  if (!(st.misses > 0 || stale)) { forget(); st.written = Promise.resolve(0); return st; }
  st.written = (async () => {
    try {
      const buf = await packSavedWords(notes);
      if (!buf) return 0;
      const tmp = file + ".tmp"; // one name: a start that was stopped while writing leaves one file, replaced by the next
      try { await fs.promises.writeFile(tmp, buf, { mode: 0o600 }); await fs.promises.rename(tmp, file); }
      catch (e) { try { await fs.promises.unlink(tmp); } catch { /* nothing to remove */ } throw e; }
      return buf.length;
    } catch (e) { log(`memglow search: the words file could not be written (${e.message}); the next start tokenises the notes as before`); return 0; }
    finally { forget(); }
  })();
  return st;
}

/** The word ids of a clause's phrase (" w1 w2 "), or null when no note holds one of its words. */
function phraseIds(c) {
  if (c.phraseIds !== undefined) return c.phraseIds;
  const out = [];
  for (const w of c.phrase.trim().split(" ")) {
    const id = WORD_ID.get(w);
    if (id === undefined) { out.length = 0; break; }
    out.push(id);
  }
  c.phraseIds = out.length ? out : null;
  // Its index terms: a doc that lacks one of them cannot hold the phrase (every word of `seq` is
  // indexed in the title, description, tags or body field) — checked first, it spares the scan.
  c.phraseTerms = out.length ? [...new Set(out.map((id) => WORD_TERM[id]).filter((t) => t !== null))] : [];
  return c.phraseIds;
}

/** Does the doc's text hold the clause's phrase, as consecutive whole words? (= the old
 * `phraseString.includes(" w1 w2 ")`). */
function hasPhrase(d, c) {
  const ids = phraseIds(c);
  if (!ids) return false;
  for (const t of c.phraseTerms) if (!d.wtf.has(t)) return false;
  const seq = d.text.seq, n = ids.length, first = ids[0], last = seq.length - n;
  for (let i = seq.indexOf(first); i !== -1 && i <= last; i = seq.indexOf(first, i + 1)) {
    let k = 1;
    while (k < n && seq[i + k] === ids[k]) k++;
    if (k === n) return true;
  }
  return false;
}

/**
 * 0.4.11.1 — the hub note of `n`, when its frontmatter declares `part_of:`/`parent:` (the same
 * marker lib/hub-spoke.js trusts outright, see its own top comment; a bare slug or a `[[link]]`,
 * quoted or not), resolved against `byKey` (built once per index build/update by
 * buildHubResolver() below, over base/slug/title/permalink — case/accent-folded). null when there
 * is no marker, or it names no known note (or itself).
 */
function declaredHubRaw(fm) {
  if (!fm) return null;
  const raw = fm.part_of != null ? fm.part_of : fm.parent;
  if (raw == null) return null;
  const s = String(Array.isArray(raw) ? raw[0] : raw).trim();
  const link = /^\[\[([^\]|#]+)/.exec(s);
  return (link ? link[1] : s).replace(/^["']|["']$/g, "").trim();
}

/** byKey: folded base/slug/title/permalink → note, built once per index build/update (buildIndex/
 * updateIndex below) — resolving a PART to its HUB note never needs a second pass over the notes. */
const HUB_KEYS = new WeakMap(); // note → its four folded keys (core-perf: folded once per note version, not at every index update)
function buildHubResolver(notes) {
  const byKey = new Map();
  for (const n of notes) {
    let keys = HUB_KEYS.get(n);
    if (!keys) { keys = [n.base, n.slug, n.title, n.permalink].map((k) => (k ? fold(String(k)).trim() : "")); HUB_KEYS.set(n, keys); }
    for (const key of keys) if (key && !byKey.has(key)) byKey.set(key, n);
  }
  return (n) => {
    const key = declaredHubRaw(n.frontmatter);
    if (!key) return null;
    const hub = byKey.get(fold(key).trim());
    return hub && hub !== n ? hub : null;
  };
}

// Per-note index entries, cached on the (immutable) note object: a rescan that changed one file
// rebuilds one entry, not the whole index. `hubOf` (buildHubResolver()'s return) is only consulted
// on a cache MISS — a part's cached entry only refreshes its hub words when the part's own file
// changes (a deliberately light propagation, not a live join); see FIELD_WEIGHTS' own comment.
let DOC_CACHE = new WeakMap();
let BODY_COUNT = new Int32Array(0); // docOf's scratch: occurrences per word id, all zero between two calls
function docOf(n, hubOf) {
  let d = DOC_CACHE.get(n);
  if (d) return d;
  const text = textOf(n);
  const hub = typeof hubOf === "function" ? hubOf(n) : null;
  // 0.4.10.5: each term's field-weighted frequency (weights × counts are multiples of 0.5, so the
  // sum is exact whatever the order). core-perf: summed straight from the fields' terms — the
  // per-field count Maps and the Set of all terms (= this Map's keys) are no longer kept.
  const wtf = new Map();
  const add = (list, w) => { for (const t0 of list) { const t = internTerm(t0); wtf.set(t, (wtf.get(t) || 0) + w); } };
  const titleTerms = [...terms(n.title), ...(fold(n.base) !== fold(n.title) ? terms(n.base) : [])];
  add(titleTerms, FIELD_WEIGHTS.title);
  add(terms(n.permalink.replace(/[\/_.-]+/g, " ")), FIELD_WEIGHTS.path);
  add(terms(n.tags.join(" ")), FIELD_WEIGHTS.tags);
  add(terms(n.description), FIELD_WEIGHTS.desc);
  if (hub) add(terms(hub.title + " " + (hub.description || "")), FIELD_WEIGHTS.hub);
  add(terms(n.sections.map((s) => s.heading).join(" \n ")), FIELD_WEIGHTS.head);
  add(terms(metaText(n.frontmatter)), FIELD_WEIGHTS.meta);
  // The body: occurrences counted per word id first (a typed scratch array), so the Map is
  // touched once per distinct word instead of once per word of the body.
  let len = 0;
  const seq = text.seq;
  if (BODY_COUNT.length < WORD_TERM.length) BODY_COUNT = new Int32Array(WORD_TERM.length + (WORD_TERM.length >> 2) + 1024);
  const counts = BODY_COUNT, seen = [];
  for (let i = text.bodyAt; i < seq.length; i++) { const id = seq[i]; if (counts[id]++ === 0) seen.push(id); }
  for (const id of seen) {
    const t = WORD_TERM[id], c = counts[id];
    counts[id] = 0;
    if (t !== null) { wtf.set(t, (wtf.get(t) || 0) + FIELD_WEIGHTS.body * c); len += c; }
  }
  d = {
    note: n, title: new Set(titleTerms), len, wtf, normAvg: NaN, norm: 0, text,
    titleFold: fold(n.title).trim(), baseFold: fold(n.base).trim(),
    titleSlug: fold(n.title).replace(/[^\p{L}\p{N}]+/gu, "-"),
    titleWords: " " + words(n.title).join(" ") + " ",
    // Engine loop, round 4: asked of every scored note at every search (7% of its CPU time); it
    // depends on the note alone, so it is worked out with the rest of its entry.
    archive: isArchiveNote(n),
  };
  DOC_CACHE.set(n, d);
  return d;
}

/**
 * 0.4.10.3: the index for a new store version, updated from the previous one when only a few
 * notes changed (a write): df counts adjusted for the docs that left and arrived, the sorted
 * vocabulary merged instead of re-sorted, the total length adjusted. Exactly what buildIndex()
 * gives (same docs order, same df, same vocab, same avgLen); falls back to it for big changes.
 */
function updateIndex(prev, notes) {
  const hubOf = buildHubResolver(notes);
  const docs = notes.map((n) => docOf(n, hubOf));
  const before = new Set(prev.docs), now = new Set(docs);
  const added = docs.filter((d) => !before.has(d)), removed = prev.docs.filter((d) => !now.has(d));
  if (added.length + removed.length > Math.max(32, docs.length >> 2)) return buildIndex(notes);
  const df = prev.df, postings = prev.postings;
  let totalLen = prev.totalLen;
  const gone = new Set(), fresh = new Set();
  for (const d of removed) {
    totalLen -= d.len;
    for (const t of d.wtf.keys()) {
      const n = df.get(t) - 1;
      if (n > 0) { df.set(t, n); postingSet(postings, t).delete(d); } else { df.delete(t); postings.delete(t); gone.add(t); }
    }
  }
  for (const d of added) {
    totalLen += d.len;
    for (const t of d.wtf.keys()) {
      const n = df.get(t) || 0;
      df.set(t, n + 1);
      if (postings.has(t)) postingSet(postings, t).add(d); else postings.set(t, new Set([d]));
      if (!n) { if (gone.has(t)) gone.delete(t); else fresh.add(t); }
    }
  }
  let vocab = prev.vocab;
  if (gone.size || fresh.size) {
    const add = [...fresh].sort();
    const out = [];
    let i = 0, j = 0;
    while (i < vocab.length || j < add.length) {
      if (j >= add.length || (i < vocab.length && vocab[i] < add[j])) { const t = vocab[i++]; if (!gone.has(t)) out.push(t); }
      else out.push(add[j++]);
    }
    vocab = out;
  }
  return { docs, df, vocab, postings, pos: positions(docs), idf: new Map(), N: docs.length, totalLen, avgLen: docs.length ? totalLen / docs.length || 1 : 1, epoch: WORD_EPOCH };
}

/** A term's posting list as a Set (buildIndex makes plain arrays, in doc order: cheaper to build
 * and to keep; the first incremental change of a term turns its list into a Set, same order). */
function postingSet(postings, t) {
  let p = postings.get(t);
  if (Array.isArray(p)) { p = new Set(p); postings.set(t, p); }
  return p;
}

const positions = (docs) => { const m = new Map(); docs.forEach((d, i) => m.set(d, i)); return m; };

/** The per-version inverted index. */
function buildIndex(notes) {
  const hubOf = buildHubResolver(notes);
  const docs = notes.map((n) => docOf(n, hubOf));
  const df = new Map();
  // 0.4.10.5: posting lists — every index term → the docs that have it (in any field), so a
  // text search only scores the docs that can match instead of every doc.
  const postings = new Map();
  let totalLen = 0;
  for (const d of docs) {
    totalLen += d.len;
    for (const t of d.wtf.keys()) {
      const p = postings.get(t);
      if (p) p.push(d); else postings.set(t, [d]);
    }
  }
  // A term's document frequency is the length of its list: counted once here, not once per note.
  for (const [t, p] of postings) df.set(t, p.length);
  const vocab = [...df.keys()].sort();
  return { docs, df, vocab, postings, pos: positions(docs), idf: new Map(), N: docs.length, totalLen, avgLen: docs.length ? totalLen / docs.length || 1 : 1, epoch: WORD_EPOCH };
}

/** Index terms starting with `p` (binary search in the sorted vocabulary). */
function expand(index, p) {
  const v = index.vocab;
  let lo = 0, hi = v.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (v[mid] < p) lo = mid + 1; else hi = mid; }
  const out = [];
  for (let i = lo; i < v.length && v[i].startsWith(p) && out.length < MAX_EXPANSIONS; i++) out.push(v[i]);
  return out;
}

/** True when `a` and `b` are the same string, or exactly one insertion/deletion/substitution
 * apart — O(length), no backtracking. Lengths more than 1 apart can never qualify. */
function editDistanceLE1(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (la === lb) { i++; j++; } // substitution
    else if (la > lb) { i++; } // a has one extra character
    else { j++; } // b has one extra character
  }
  return edits + (la - i) + (lb - j) <= 1;
}

/**
 * 0.4.11.1 — index terms within edit distance 1 of `qt` (a query term with NO exact hit anywhere
 * in the index — see FUZZY_MIN_LEN's own comment), for typo tolerance: a plain linear scan of the
 * vocabulary, but cheap in practice (only ever run for a term `I.df` does not have at all, and
 * length-filtered before the real comparison), capped like expand()'s own prefix expansion.
 */
function fuzzyExpand(index, qt) {
  const out = [];
  for (const t of index.vocab) {
    if (t === qt || Math.abs(t.length - qt.length) > 1) continue;
    if (editDistanceLE1(qt, t)) { out.push(t); if (out.length >= MAX_EXPANSIONS) break; }
  }
  return out;
}

// ---- query parsing ----

/**
 * parseQuery("memglow \"memory server\" -draft AND x tag:infra") →
 * { clauses: [{ mode: "should"|"must"|"not", terms: [...], prefix: bool, phrase: string|null }], tags: [] }
 */
function parseQuery(q) {
  const raw = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  const s = String(q || "").replace(/[()]/g, " ");
  while ((m = re.exec(s))) raw.push(m[1] != null ? { phrase: m[1] } : { word: m[2] });
  const clauses = [];
  const tags = [];
  let negateNext = false, andNext = false, groups = 0, orGroup = null;
  for (const tok of raw) {
    const group = orGroup;
    orGroup = null;
    if (tok.word === "AND" || tok.word === "&&") { andNext = true; if (clauses.length) { const last = clauses[clauses.length - 1]; if (last.mode === "should") last.mode = "must"; } continue; }
    if (tok.word === "OR" || tok.word === "||") {
      // engine-loop round 8: `"a b" OR "c d"` asks for EITHER phrase. Both used to be required
      // (a quoted phrase is always a "must"), so the query matched nothing unless one note held
      // every alternative. The clauses joined by OR form a group: one of them is enough.
      const last = clauses[clauses.length - 1];
      if (last && last.mode !== "not") { if (last.group == null) last.group = ++groups; if (last.strictPhrase) last.mode = "should"; orGroup = last.group; }
      continue;
    }
    if (tok.word === "NOT") { negateNext = true; continue; }
    let neg = negateNext;
    negateNext = false;
    let w = tok.word;
    if (w != null) {
      if (w.length > 1 && w.startsWith("-")) { neg = true; w = w.slice(1); }
      else if (w.length > 1 && w.startsWith("+")) { andNext = true; w = w.slice(1); }
      const tg = /^(?:tag|tags):(.+)$/i.exec(w);
      if (tg) { tags.push(...tg[1].split(",").map((x) => x.trim()).filter(Boolean)); andNext = false; continue; }
      const prefix = /\*$/.test(w);
      const ws = words(w.replace(/\*+$/, ""));
      let ts = ws.filter((x) => !STOP_WORDS.has(x)).map(stem);
      if (!ts.length) { andNext = false; continue; }
      const clause = { mode: neg ? "not" : andNext ? "must" : "should", terms: ts, prefix, phrase: ws.length > 1 ? phraseText(ws.join(" ")) : null, strictPhrase: false, raw: w };
      if (group != null && !neg) clause.group = group;
      clauses.push(clause);
    } else {
      const ws = words(tok.phrase);
      if (!ws.length) { andNext = false; continue; }
      let ts = ws.filter((x) => !STOP_WORDS.has(x)).map(stem);
      if (!ts.length) ts = ws.map(stem);
      const clause = { mode: neg ? "not" : group != null ? "should" : "must", terms: ts, prefix: false, phrase: phraseText(ws.join(" ")), strictPhrase: true, raw: tok.phrase };
      if (group != null && !neg) clause.group = group;
      clauses.push(clause);
    }
    andNext = false;
  }
  // A query made only of stop-words ("the", "les") still searches for them.
  if (!clauses.length && !tags.length) {
    const ws = words(s);
    if (ws.length) clauses.push({ mode: "should", terms: ws.map(stem), prefix: false, phrase: ws.length > 1 ? phraseText(ws.join(" ")) : null, strictPhrase: false, raw: s });
  }
  return { clauses, tags };
}

// ---- filters ----

function lc(v) { return fold(String(v)).trim(); }

function getPath(obj, key) {
  if (obj == null) return undefined;
  if (key in obj) return obj[key];
  let cur = obj;
  for (const part of String(key).split(".")) { if (cur == null || typeof cur !== "object") return undefined; cur = cur[part]; }
  return cur;
}

function cmp(a, b) {
  const na = Number(a), nb = Number(b);
  if (a !== "" && b !== "" && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  const sa = lc(a), sb = lc(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** One metadata filter value against a note's frontmatter value. */
function matchValue(actual, want) {
  if (want && typeof want === "object" && !Array.isArray(want)) {
    return Object.entries(want).every(([op, v]) => {
      const vals = Array.isArray(actual) ? actual : [actual];
      switch (op) {
        case "$in": return (Array.isArray(v) ? v : [v]).some((x) => vals.some((a) => a != null && lc(a) === lc(x)));
        case "$nin": return !(Array.isArray(v) ? v : [v]).some((x) => vals.some((a) => a != null && lc(a) === lc(x)));
        case "$eq": return vals.some((a) => a != null && lc(a) === lc(v));
        case "$ne": return !vals.some((a) => a != null && lc(a) === lc(v));
        case "$contains": return vals.some((a) => a != null && lc(a).includes(lc(v)));
        case "$gt": return actual != null && cmp(actual, v) > 0;
        case "$gte": return actual != null && cmp(actual, v) >= 0;
        case "$lt": return actual != null && cmp(actual, v) < 0;
        case "$lte": return actual != null && cmp(actual, v) <= 0;
        case "$between": return Array.isArray(v) && v.length === 2 && actual != null && cmp(actual, v[0]) >= 0 && cmp(actual, v[1]) <= 0;
        case "$exists": return (actual !== undefined && actual !== null) === !!v;
        default: return false;
      }
    });
  }
  if (actual == null) return false;
  if (Array.isArray(want)) return want.some((w) => matchValue(actual, w));
  if (Array.isArray(actual)) return actual.some((a) => a != null && typeof a !== "object" && lc(a) === lc(want));
  if (typeof actual === "object") return false;
  return lc(actual) === lc(want);
}

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim()).filter(Boolean);

/** A predicate over notes from the search arguments, or null when there is no filter. */
function noteFilter(args, now = Date.now()) {
  const preds = [];
  const types = asArray(args.note_types).map(lc);
  if (types.length) preds.push((n) => types.includes(lc(n.type)));
  const tags = asArray(args.tags).concat(args._queryTags || []).map(lc);
  if (tags.length) preds.push((n) => { const have = new Set(n.tags.map(lc)); return tags.every((t) => have.has(t)); });
  if (args.status != null && String(args.status).trim()) { const st = lc(args.status); preds.push((n) => n.status != null && lc(n.status) === st); }
  const mf = args.metadata_filters && typeof args.metadata_filters === "object" && !Array.isArray(args.metadata_filters) ? args.metadata_filters : null;
  if (mf) {
    for (const [k0, v] of Object.entries(mf)) {
      const k = k0 === "note_type" ? "type" : k0;
      if (k === "tags") { const want = asArray(Array.isArray(v) || typeof v === "string" ? v : []).map(lc); if (want.length) preds.push((n) => { const have = new Set(n.tags.map(lc)); return want.every((t) => have.has(t)); }); else preds.push((n) => matchValue(n.tags, v)); continue; }
      preds.push((n) => matchValue(k === "type" ? n.type : getPath(n.frontmatter, k), v));
    }
  }
  if (args.after_date != null && String(args.after_date).trim()) {
    const since = parseTimeframe(args.after_date, now);
    if (since != null) preds.push((n) => n.mtimeMs >= since);
  }
  return preds.length ? (n) => preds.every((p) => p(n)) : null;
}

// ---- snippets ----

/**
 * The body line that best matches the query terms, trimmed to ~200 characters, one line.
 * A line scores +1 per query term it has, else +0.6 when it has a longer word starting with that
 * term (3+ characters), added in the terms' order; the best line wins, the first one on a tie.
 * engine2-loop round 1: a query word the note's title already shows counts for a quarter
 * (SNIPPET_TITLE_WORD): the excerpt is there to say what the title does not, and that is what
 * tells two parts of one hub apart. And a generated breadcrumb ("Up: [[hub]] — split on …") is
 * only the excerpt when no other line holds a query word: it is the first line of every part
 * and holds the hub's name, so it used to win 1 excerpt in 10 while saying nothing of the part.
 * core-perf: read from the note's word ids (textOf) — one pass over the body per query term, nothing
 * kept afterwards (it used to build, and keep for every note ever returned, a Map of every term
 * of the note to its lines).
 */
function snippet(note, qterms) {
  if (!qterms.length) return "";
  const want = [...new Set(qterms)];
  const { seq, bodyAt, lineEnd } = textOf(note);
  const nLines = lineEnd.length;
  const hits = new Float64Array(nLines);
  const inTitle = new Set(terms(note.title + " " + String(note.base || "").replace(/[-_.]+/g, " ")));
  // Up to 30 terms per pass (one bit each); more terms: more passes, added in the same order.
  for (let from = 0; from < want.length; from += 30) {
    const qs = want.slice(from, from + 30), m = qs.length;
    const gen = scratchFor(qs);
    const stamp = SCR_STAMP, exactOf = SCR_EXACT, longerOf = SCR_LONGER;
    let p = bodyAt;
    for (let li = 0; li < nLines; li++) {
      const end = bodyAt + lineEnd[li];
      let exact = 0, longer = 0;
      for (; p < end; p++) {
        const id = seq[p];
        if (stamp[id] !== gen) {
          // This word against each term: bit k of `e` = it is term k, of `l` = a longer word starting with it.
          const t = WORD_TERM[id];
          let e = 0, l = 0;
          if (t !== null) for (let k = 0; k < m; k++) { const q = qs[k]; if (t === q) e |= 1 << k; else if (q.length >= 3 && t.startsWith(q)) l |= 1 << k; }
          stamp[id] = gen; exactOf[id] = e; longerOf[id] = l;
        }
        exact |= exactOf[id]; longer |= longerOf[id];
      }
      if (exact | longer) {
        let h = hits[li];
        for (let k = 0; k < m; k++) { const w = inTitle.has(qs[k]) ? SNIPPET_TITLE_WORD : 1; if (exact & (1 << k)) h += w; else if (longer & (1 << k)) h += 0.6 * w; }
        hits[li] = h;
      }
    }
  }
  let bestHits = 0, bestLine = -1;
  let crumb = -1;
  // `note.lines` splits the whole body at each access (lib/store/note.js): read once, and only
  // when a line matched (engine loop, round 4: it was 8% of the CPU time of a search).
  let lines = null;
  for (let li = 0; li < nLines; li++) if (hits[li] > bestHits) {
    if (!lines) lines = note.lines;
    if (BREADCRUMB_LINE.test(lines[li])) { if (crumb < 0) crumb = li; continue; }
    bestHits = hits[li]; bestLine = li;
  }
  if (bestLine < 0) bestLine = crumb;
  const best = bestLine >= 0 ? lines[bestLine].trim() : "";
  if (!best) return "";
  return clip(best.replace(/\s+/g, " "), want, 200);
}

// Measured on 1228 real first-page hits (docs/LOOP-JOURNAL-ENGINE.md, round 2 of 2026-12-08):
// 0.75 / 0.5 / 0.25 show a word the title lacks in 91.5% / 92.0% / 92.7% of excerpts (87.9% at 1).
const SNIPPET_TITLE_WORD = 0.25;
const BREADCRUMB_LINE = /^\s*Up:\s*\[\[/;

// snippet()'s scratch: per word id, how it compares with the query terms of the current pass
// (valid where SCR_STAMP[id] === the pass's generation). The same terms asked again right away —
// the hits of one search — reuse the generation, so each word is compared once per search.
let SCR_STAMP = new Uint32Array(0), SCR_EXACT = new Int32Array(0), SCR_LONGER = new Int32Array(0);
let scrGen = 0, scrKey = null;
function scratchFor(qs) {
  const key = qs.join("\u0000");
  if (SCR_STAMP.length < WORD_TERM.length || scrGen >= 0xfffffff0) {
    const n = WORD_TERM.length + (WORD_TERM.length >> 2) + 1024;
    SCR_STAMP = new Uint32Array(n); SCR_EXACT = new Int32Array(n); SCR_LONGER = new Int32Array(n);
    scrGen = 0; scrKey = null;
  }
  if (key !== scrKey) { scrGen++; scrKey = key; }
  return scrGen;
}

/**
 * A one-line excerpt cut to about `max` characters around the first query term it holds
 * (`want`: folded query terms), on word boundaries, "…" marking a cut. With max = 200 this is
 * exactly the snippet's own cut; search_notes' text output uses 120 since 0.4.10.6.
 */
function clip(s, want, max) {
  if (s.length <= max) return s;
  const f = fold(s);
  let at = -1;
  for (const q of want || []) { const i = f.indexOf(q); if (i >= 0 && (at < 0 || i < at)) at = i; }
  let start = Math.max(0, Math.min(at - Math.round(max * 0.3), s.length - max));
  if (start > 0) { const sp = s.indexOf(" ", start); if (sp > 0 && sp < start + 30 && (at < 0 || sp < at)) start = sp + 1; }
  let end = Math.min(s.length, start + max - 2);
  if (end < s.length) { const sp = s.lastIndexOf(" ", end); if (sp > start + Math.round(max * 0.75)) end = sp; }
  return (start > 0 ? "…" : "") + s.slice(start, end).trim() + (end < s.length ? "…" : "");
}

// ---- the engine ----

/**
 * 0.5.5 (E — usage-aware search): `usage`, when given, is `{ boostsFor(words, now) => Map(note ->
 * boost) }` — lib/learned-aliases.js's createAliasStore().usageBoosts, read-only, bound to
 * memglow's own data folder (memory-server/tools.js wires it up). `null`/omitted (every existing
 * caller: bench/*, test/*) behaves byte-identical to before — this parameter is additive only.
 *
 * 0.5.9: `archivePenalty` (default ARCHIVE_PENALTY_DEFAULT, i.e. this is NOT additive-only like
 * `usage` above — see the ranking penalty's own module note) — the multiplicative discount
 * applied to an archive-like note's (isArchiveNote()) text-search score, normally resolved by
 * memory-server/tools.js via archivePenaltySettings() from `search.archivePenalty` /
 * MEMGLOW_SEARCH_ARCHIVE_PENALTY.
 */
function createSearch(store, semantic = null, usage = null, archivePenalty = ARCHIVE_PENALTY_DEFAULT) {
  let index = null, indexVersion = -1;
  function idx() {
    const v = store.version();
    if (!index || indexVersion !== v || index.epoch !== WORD_EPOCH) {
      index = index && index.epoch === WORD_EPOCH ? updateIndex(index, store.notes()) : buildIndex(store.notes());
      indexVersion = v;
      // The word tables hold far more words than these notes do: start them again (see WORD_TABLE).
      if (WORD_TERM.length > WORD_TABLE.min && WORD_TERM.length > WORD_TABLE.ratio * index.vocab.length) { resetWordTable(); index = buildIndex(store.notes()); }
    }
    return index;
  }

  const idfOf = (I, t) => {
    let v = I.idf.get(t);
    if (v === undefined) { const n = I.df.get(t) || 0; v = Math.log(1 + (I.N - n + 0.5) / (n + 0.5)); I.idf.set(t, v); }
    return v;
  };

  /** Per-doc BM25 contribution of one index term (`idfCap`: never rarer than the query term). */
  function termScore(I, d, t, idfCap = Infinity) {
    const wtf = d.wtf.get(t);
    if (!wtf) return 0;
    const idf = Math.min(idfOf(I, t), idfCap);
    // The length normalisation, computed once per doc and index (same expression, same value).
    if (d.normAvg !== I.avgLen) { d.norm = K1 * (1 - B + B * (d.len / I.avgLen)); d.normAvg = I.avgLen; }
    return idf * (wtf * (K1 + 1)) / (wtf + d.norm);
  }

  /** Best score of one query term in a doc (exact, else the best prefix expansion, else — 0.4.11.1
   * — the best fuzzy (edit-distance-1) expansion when the term has no exact hit anywhere in the
   * index), 0 when absent. */
  function queryTermScore(I, d, qt, explicitPrefix, cache) {
    let s = d.wtf.has(qt) ? termScore(I, d, qt) : 0;
    if (qt.length >= PREFIX_MIN_LEN || explicitPrefix) {
      let exp = cache.get(qt);
      if (!exp) { exp = expand(I, qt).filter((t) => t !== qt); cache.set(qt, exp); }
      const factor = explicitPrefix ? 1 : PREFIX_DISCOUNT;
      // A longer word found by prefix never scores as a rarer (more specific) word than the one typed.
      const cap = I.df.has(qt) ? idfOf(I, qt) : Infinity;
      for (const t of exp) if (d.wtf.has(t)) { const v = termScore(I, d, t, cap) * factor; if (v > s) s = v; }
    }
    // 0.4.11.1 — fuzzy fallback: only when this query term is not in the vocabulary AT ALL (a
    // real word that happens to be rare would already have an exact hit) and still scoreless in
    // THIS doc after the prefix check above.
    if (s === 0 && qt.length >= FUZZY_MIN_LEN && !I.df.has(qt)) {
      const key = "~" + qt;
      let fz = cache.get(key);
      if (!fz) { fz = fuzzyExpand(I, qt); cache.set(key, fz); }
      for (const t of fz) if (d.wtf.has(t)) { const v = termScore(I, d, t) * FUZZY_DISCOUNT; if (v > s) s = v; }
    }
    return s;
  }

  const SEMANTIC_TYPES = new Set(["vector", "semantic", "hybrid"]);

  /**
   * search(args) → { results: [{ note, score, match, kind }], total, page, page_size, has_more }
   * SYNCHRONOUSLY in every case but one (see this module's header comment and
   * finishEntityHits/semantic.mergeAsync below) — a Promise of the same when a configured
   * semantic engine reorders/merges the entity hits for "vector"/"semantic"/"hybrid".
   * args: query, search_type, page, page_size, note_types, entity_types, categories, tags, status,
   * metadata_filters, after_date.
   */
  function search(args = {}, now = Date.now()) {
    const I = idx();
    const page = Math.max(1, parseInt(args.page, 10) || 1);
    const pageSize = Math.max(1, Math.min(1000, parseInt(args.page_size, 10) || 10));
    let query = typeof args.query === "string" ? args.query.trim() : "";
    let type = String(args.search_type || "text").toLowerCase();
    if (/^memory:\/\//i.test(query)) { type = "permalink"; query = query.replace(/^memory:\/\//i, ""); }
    const entityTypes = asArray(args.entity_types).map(lc);
    const categories = asArray(args.categories).map(lc);
    const parsed = type === "permalink" || type === "title" ? { clauses: [], tags: [] } : parseQuery(query);
    const filter = noteFilter({ ...args, _queryTags: parsed.tags }, now);
    const docs = filter ? I.docs.filter((d) => filter(d.note)) : I.docs;

    const wantObs = entityTypes.includes("observation") || (categories.length && !entityTypes.length);
    const wantRel = entityTypes.includes("relation");
    const wantEnt = !entityTypes.length ? !categories.length : entityTypes.includes("entity");

    /** Entity hits by the lexical engine alone — exactly the code this function always ran,
     * untouched (this is what makes the semantic-OFF path byte-identical to before). */
    function lexicalEntityHits() {
      if (type === "permalink") return permalinkHits(docs, query);
      if (type === "title") return titleHits(docs, query);
      const cand = candidates(I, parsed);
      const hits = textHits(I, cand ? (filter ? cand.filter((d) => filter(d.note)) : cand) : docs, parsed, query);
      // 0.4.11.1 — OR fallback: an explicit `AND` (or `+word`) clause that comes up short of a
      // full PAGE is retried as a plain OR over the very same terms — new notes only, folded in
      // at a hard discount (OR_FALLBACK_DISCOUNT) so a real AND match still outranks a partial
      // one. Deliberately NEVER for a "quoted phrase" clause (strictPhrase): word order inside
      // quotes is a precision promise a caller relies on ("word order matters inside quotes" —
      // see test/memory-server-search.test.js) — relaxing it into an OR would silently break
      // that promise for no measured recall gain (neutral on the 31-query real-usage duel this
      // was tuned against, see CHANGELOG 0.4.11.1). Never fires for an already-OR query (it has
      // nothing to fall back to), and never drops or reorders the strict hits themselves.
      // Capped to exactly fill the page (never more): an unrelated-but-common word in an AND
      // query must never turn a precise, narrow `total` into a flood of barely-related hits —
      // only the page the caller actually asked for grows, `total` with it, nothing beyond that.
      const short = pageSize - hits.length;
      if (short > 0 && parsed.clauses.some((c) => c.mode === "must" && !c.strictPhrase)) {
        const orParsed = { clauses: parsed.clauses.map((c) => (c.mode === "must" && !c.strictPhrase ? { ...c, mode: "should" } : c)), tags: parsed.tags };
        const orCand = candidates(I, orParsed);
        const orDocs = orCand ? (filter ? orCand.filter((d) => filter(d.note)) : orCand) : docs;
        const have = new Set(hits.map((h) => h.key));
        const extra = textHits(I, orDocs, orParsed, query).filter((h) => !have.has(h.key));
        extra.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        for (const h of extra.slice(0, short)) hits.push({ ...h, score: h.score * OR_FALLBACK_DISCOUNT });
      }
      return hits;
    }

    /** entityHits (already computed, lexical or semantic-merged) → the final page, exactly the
     * tail this function always ran: concat obs/rel, sort, paginate, snippet. */
    function finishEntityHits(entityHits) {
      let hits = entityHits;
      if (wantObs) hits = hits.concat(observationHits(docs, parsed, categories, type === "title" || type === "permalink" ? query : null, I));
      if (wantRel) hits = hits.concat(relationHits(docs, parsed));
      // 0.5.5 (E): a small, capped nudge for notes the owner actually opened after a similar past
      // search (lib/learned-aliases.js) — added to the score BEFORE the final sort, so it only
      // ever reorders among notes the lexical engine ALREADY matched (it never fabricates a hit
      // for a note with zero text match at all — `hits` simply has no entry for one). Its cap
      // (usage.boostsFor's own, usageBoostSettings' `cap`, default 4 since the engine loop's round
      // 2, scaled by the share of the query's words learned for the note) stays under a single
      // title-term match, so it settles close calls, never a clear text-match ranking. Only for a real text query (type/permalink/title lookups, and
      // an empty query, have nothing to decay words from).
      if (usage && type !== "permalink" && type !== "title" && query) {
        const qWords = significantWords(query);
        const boosts = qWords.length ? usage.boostsFor(qWords, now) : null;
        if (boosts && boosts.size) {
          for (const h of hits) {
            const n = h.note;
            if (!n) continue;
            const b = boosts.get(n.slug) ?? boosts.get(n.base) ?? boosts.get(n.permalink) ?? boosts.get(n.title);
            if (b) h.score += b;
          }
        }
      }
      hits.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const total = hits.length;
      const start = (page - 1) * pageSize;
      const results = hits.slice(start, start + pageSize);
      // Snippets only for the page actually returned.
      for (const h of results) if (h.qterms) h.match = snippet(h.note, h.qterms) || h.note.title;
      return { results, total, page, page_size: pageSize, has_more: start + pageSize < total };
    }

    if (!wantEnt) return finishEntityHits([]);

    const entityHits = lexicalEntityHits();
    // Semantic fusion: only a configured engine, only the three semantic-aware types, only a
    // real query (an empty query has nothing to embed). Everything else — including every call
    // when `semantic` is null/unconfigured — returns synchronously below, unchanged.
    if (semantic && semantic.configured() && SEMANTIC_TYPES.has(type) && query) {
      return semantic.mergeAsync({ type, query, lexicalHits: entityHits, docs }).then(finishEntityHits);
    }
    return finishEntityHits(entityHits);
  }

  /**
   * 0.4.10.5: the docs a text query can match, in index order — the union of the posting lists of
   * its positive terms and of their prefix expansions (exactly the terms queryTermScore looks at),
   * or null to scan every doc: no positive clause (filter-only / NOT-only queries), or a quoted
   * phrase made of words the index does not keep (stop-words: a doc can hold the phrase without
   * any indexed term). Scoring and order are unchanged: a doc outside this set scores nothing.
   */
  function candidates(I, parsed) {
    const positive = parsed.clauses.filter((c) => c.mode !== "not");
    if (!positive.length) return null;
    if (positive.some((c) => c.strictPhrase && c.terms.some((t) => !I.df.has(t)))) {
      // A required phrase with an unindexed word: still safe when another of its words is indexed?
      // Not guaranteed (a stop-word-only phrase) — scan everything, as before.
      if (positive.some((c) => c.strictPhrase && c.terms.every((t) => !I.df.has(t)))) return null;
    }
    const set = new Set();
    const addAll = (t) => { const p = I.postings.get(t); if (p) for (const d of p) set.add(d); };
    for (const c of positive) {
      for (const t of c.terms) {
        addAll(t);
        if (t.length >= PREFIX_MIN_LEN || c.prefix) for (const e of expand(I, t)) addAll(e);
        // 0.4.11.1: the same fuzzy fallback as queryTermScore() — only for a term absent from the
        // vocabulary entirely — so a doc that only matches by typo tolerance is not excluded here
        // before scoring ever gets a chance to find it.
        if (t.length >= FUZZY_MIN_LEN && !I.df.has(t)) for (const e of fuzzyExpand(I, t)) addAll(e);
      }
    }
    if (set.size === I.docs.length) return I.docs;
    return [...set].sort((a, b) => I.pos.get(a) - I.pos.get(b));
  }

  function textHits(I, docs, parsed, query) {
    const { clauses } = parsed;
    const out = [];
    if (!clauses.length) {
      // Filter-only search: most recently updated first.
      for (const d of docs) out.push({ kind: "entity", note: d.note, score: d.note.mtimeMs / 1e13, key: d.note.permalink, match: "" });
      return out;
    }
    const cache = new Map();
    const should = clauses.filter((c) => c.mode === "should");
    const must = clauses.filter((c) => c.mode === "must");
    const not = clauses.filter((c) => c.mode === "not");
    const allPositive = should.concat(must);
    const allTerms = [...new Set(allPositive.flatMap((c) => c.terms))];
    // Quoted phrases offered as alternatives (`"a b" OR "c d"`, parseQuery): each counts only in
    // a doc that holds it as written, and a doc must hold one alternative of every such group.
    const orPhrases = should.filter((c) => c.strictPhrase);
    const orGroups = [...new Set(orPhrases.map((c) => c.group))].map((g) => should.filter((c) => c.group === g));
    const qFold = fold(query).replace(/["*]/g, "").trim();
    const qSlug = qFold.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
    for (const d of docs) {
      let excluded = false;
      for (const c of not) {
        const present = c.phrase ? hasPhrase(d, c) : c.terms.every((t) => d.wtf.has(t) || (c.prefix && queryTermScore(I, d, t, true, cache) > 0));
        if (present) { excluded = true; break; }
      }
      if (excluded) continue;
      const termScores = new Map();
      const scoreOf = (t, prefix) => {
        const k = t + (prefix ? "*" : "");
        if (!termScores.has(k)) termScores.set(k, queryTermScore(I, d, t, prefix, cache));
        return termScores.get(k);
      };
      let ok = true;
      for (const c of must) {
        if (c.strictPhrase) { if (!hasPhrase(d, c)) { ok = false; break; } }
        else if (!c.terms.every((t) => scoreOf(t, c.prefix) > 0)) { ok = false; break; }
      }
      if (!ok) continue;
      let positive = allPositive, shouldHere = should;
      if (orPhrases.length) {
        const absent = new Set(orPhrases.filter((c) => !hasPhrase(d, c)));
        if (orGroups.some((g) => !g.some((c) => (c.strictPhrase ? !absent.has(c) : c.terms.some((t) => scoreOf(t, c.prefix) > 0))))) continue;
        positive = allPositive.filter((c) => !absent.has(c));
        shouldHere = should.filter((c) => !absent.has(c));
      }
      if (!must.length && !shouldHere.some((c) => c.terms.some((t) => scoreOf(t, c.prefix) > 0))) continue;
      let score = 0, matched = 0;
      for (const c of positive) for (const t of c.terms) { const s = scoreOf(t, c.prefix); if (s > 0) { score += s; } }
      for (const t of allTerms) if (positive.some((c) => c.terms.includes(t) && scoreOf(t, c.prefix) > 0)) matched++;
      const coverage = allTerms.length ? matched / allTerms.length : 1;
      score *= 0.35 + 0.65 * coverage * coverage;
      // Exact title / slug match: the note the query names.
      if (qFold && (d.titleFold === qFold || d.baseFold === qFold || d.baseFold === qSlug || d.titleSlug === qSlug)) score = score * 1.5 + 5;
      else {
        // Query words in the title (the strongest sign of what a note is about).
        const inTitle = allTerms.filter((t) => d.title.has(t)).length;
        if (inTitle && inTitle === allTerms.length) score *= 1.5;
        else if (inTitle) score *= 1 + 0.2 * (inTitle / allTerms.length);
      }
      // The words together, as written.
      for (const c of positive) if (c.phrase && !c.strictPhrase && hasPhrase(d, c)) score *= 1.3;
      // 0.5.9: archive-like notes ranked below a comparable live match (module note above) —
      // never excluded outright, just discounted, so one still surfaces when it is the best match.
      if (d.archive) score *= archivePenalty;
      out.push({ kind: "entity", note: d.note, score, key: d.note.permalink, match: "", qterms: allTerms });
    }
    return out;
  }

  function titleHits(docs, query) {
    const q = fold(query).trim();
    const qw = words(query);
    if (!q) return [];
    const out = [];
    for (const d of docs) {
      const t = d.titleFold, b = d.baseFold;
      let score = 0;
      if (t === q || b === q) score = 3;
      else if (t.startsWith(q) || b.startsWith(q)) score = 2 + q.length / Math.max(t.length, 1);
      else if (t.includes(q) || b.includes(q)) score = 1.5 + q.length / Math.max(t.length, 1);
      else if (qw.length && qw.every((w, i) => (i === qw.length - 1 ? new RegExp("(^|[^\\p{L}\\p{N}])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "u").test(t + " " + b) : d.titleWords.includes(" " + w + " ") || (" " + words(b).join(" ") + " ").includes(" " + w + " ")))) score = 1;
      if (score > 0) out.push({ kind: "entity", note: d.note, score, key: d.note.permalink, match: "" });
    }
    // engine-loop round 1: a title search whose words are in no single title used to come back
    // EMPTY ("MEMORY index" for the note titled "MEMORY": 6 empty answers in 239 real searches,
    // each followed by a blind read). Only then, the titles holding SOME of the words are listed,
    // always under any real title match (score < 1): more of the query's words first, then the
    // title the query covers best (a one-word title named in full beats a long title that merely
    // contains the word).
    if (!out.length && qw.length > 1) {
      const want = [...new Set(qw.filter((w) => !STOP_WORDS.has(w)).map(stem))];
      if (want.length) for (const d of docs) {
        const hit = want.filter((t) => d.title.has(t)).length;
        if (hit) out.push({ kind: "entity", note: d.note, score: 0.6 * (hit / want.length) + 0.3 * (hit / d.title.size), key: d.note.permalink, match: "" });
      }
    }
    return out;
  }

  function permalinkHits(docs, query) {
    const q = String(query || "").trim().replace(/^\/+|\/+$/g, "").toLowerCase();
    if (!q) return [];
    const prefix = store.project + "/";
    const variants = (n) => {
      const p = n.permalink.toLowerCase();
      return [p, p.startsWith(prefix) ? p.slice(prefix.length) : prefix + p, n.rel.toLowerCase().replace(/\.md$/, "")];
    };
    const out = [];
    if (q.includes("*")) {
      const re = globToRegExp(q);
      for (const d of docs) if (variants(d.note).some((v) => re.test(v))) out.push({ kind: "entity", note: d.note, score: 1, key: d.note.permalink, match: "" });
      return out;
    }
    for (const d of docs) {
      const vs = variants(d.note);
      if (vs.includes(q)) out.push({ kind: "entity", note: d.note, score: 1, key: d.note.permalink, match: "" });
      else if (vs.some((v) => v.startsWith(q + "/") || v.startsWith(q))) out.push({ kind: "entity", note: d.note, score: 0.5, key: d.note.permalink, match: "" });
    }
    return out;
  }

  function observationHits(docs, parsed, categories, rawQuery, I) {
    const qterms = [...new Set(parsed.clauses.filter((c) => c.mode !== "not").flatMap((c) => c.terms))];
    const nots = parsed.clauses.filter((c) => c.mode === "not").flatMap((c) => c.terms);
    const rq = rawQuery ? fold(rawQuery) : null;
    // Engine loop, round 3: the index terms that can count for this query (each term, and for a
    // term of PREFIX_MIN_LEN letters or more, EVERY term starting with it: no cap here, unlike
    // expand()). An observation is one line of the body, whose words the note already keeps as
    // numbers (textOf): a line holding none of these terms cannot match, and is not tokenised
    // again. Every observation of every note used to be, on each search.
    let may = null;
    if (I && rq == null && qterms.length) {
      may = new Set(qterms);
      const v = I.vocab;
      for (const t of qterms) {
        if (t.length < PREFIX_MIN_LEN) continue;
        let lo = 0, hi = v.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (v[mid] < t) lo = mid + 1; else hi = mid; }
        for (let k = lo; k < v.length && v[k].startsWith(t); k++) may.add(v[k]);
      }
    }
    const out = [];
    for (const d of docs) {
      const tx = may ? d.text : null;
      d.note.observations.forEach((o, i) => {
        if (categories.length && !categories.includes(lc(o.category))) return;
        if (tx && o.line < tx.lineEnd.length) {
          let p = tx.bodyAt + (o.line > 0 ? tx.lineEnd[o.line - 1] : 0), any = false;
          for (const end = tx.bodyAt + tx.lineEnd[o.line]; p < end && !any; p++) { const t = WORD_TERM[tx.seq[p]]; any = t !== null && may.has(t); }
          if (!any) return;
        }
        const ts = new Set(terms(o.category + " " + o.content));
        if (nots.some((t) => ts.has(t))) return;
        let score;
        if (rq != null) { if (!fold(o.content).includes(rq) && !fold(o.category).includes(rq)) return; score = 1; }
        else if (qterms.length) {
          let hit = 0;
          for (const t of qterms) { if (ts.has(t)) hit++; else if (t.length >= PREFIX_MIN_LEN && [...ts].some((x) => x.startsWith(t))) hit += PREFIX_DISCOUNT; }
          if (!hit) return;
          score = hit / qterms.length + (d.title.size && qterms.some((t) => d.title.has(t)) ? 0.1 : 0);
        } else score = d.note.mtimeMs / 1e13;
        out.push({ kind: "observation", note: d.note, observation: o, score, key: d.note.permalink + "#" + String(i).padStart(5, "0"), match: o.content });
      });
    }
    return out;
  }

  function relationHits(docs, parsed) {
    const qterms = [...new Set(parsed.clauses.filter((c) => c.mode !== "not").flatMap((c) => c.terms))];
    const out = [];
    for (const d of docs) {
      d.note.relations.forEach((r, i) => {
        const ts = new Set(terms(r.type.replace(/_/g, " ") + " " + r.target));
        let score;
        if (qterms.length) { const hit = qterms.filter((t) => ts.has(t)).length; if (!hit) return; score = hit / qterms.length; }
        else score = d.note.mtimeMs / 1e13;
        out.push({ kind: "relation", note: d.note, relation: r, score, key: d.note.permalink + "@" + String(i).padStart(5, "0"), match: `${r.type} [[${r.target}]]` });
      });
    }
    return out;
  }

  /**
   * warmAsync(): the same, in setImmediate chunks (0.4.10.2: startup never blocks the event loop
   * for the whole build) — each chunk builds the index entries of a few notes (cached on the
   * notes, so a search arriving meanwhile reuses them), the last step assembles the index.
   * Resolves when the index for the store's current version is built. Never rejects.
   * `wordsFile` (engine loop, round 6): the words of unchanged notes are read from this file
   * instead of worked out, and the file is brought up to date afterwards, in the background.
   */
  async function warmAsync({ chunk = 16, wordsFile = null, log = () => {}, onWords = null } = {}) {
    const saved = wordsFile ? await beginSavedWords(wordsFile).catch(() => false) : false;
    try {
      return await warmChunks(chunk);
    } finally {
      if (saved) {
        const st = endSavedWords(wordsFile, store.notes(), log);
        if (st.refused) log("memglow search: the words file was not usable (damaged, or written by another version); the notes are tokenised again");
        if (typeof onWords === "function") { try { onWords(st); } catch { /* a report only */ } }
      }
    }
  }
  async function warmChunks(chunk) {
    try {
      for (let pass = 0; pass < 3; pass++) {
        const v = store.version();
        const notes = store.notes();
        const hubOf = buildHubResolver(notes); // same resolver buildIndex/updateIndex would use
        for (let i = 0; i < notes.length; i += chunk) {
          for (let j = i; j < Math.min(notes.length, i + chunk); j++) docOf(notes[j], hubOf);
          await new Promise((ok) => setImmediate(ok));
        }
        if (store.version() !== v) continue; // changed meanwhile: the new entries next pass
        idx();
        return;
      }
      idx();
    } catch { /* the next search builds it */ }
  }

  // warm(): build the index and the snippet caches now (startup, after a rescan), off the request path.
  return {
    search, index: idx, warm: () => { idx(); }, warmAsync,
    semantic,
    // The search_type a caller should use when none was given: "hybrid" ONLY once a semantic
    // engine is actually configured (memory-server/tools.js's search_notes reads this) — with no
    // provider, callers that omit search_type keep getting plain "text", exactly as before.
    get defaultSearchType() { return semantic && semantic.configured() ? "hybrid" : "text"; },
  };
}

module.exports = { savedWords: { textOf, open: openSavedWords, pack: packSavedWords, begin: beginSavedWords, end: endSavedWords, state: SAVED, key: savedKey }, wordTable: { limits: WORD_TABLE, size: () => WORD_TERM.length, reset: resetWordTable }, createSearch, parseQuery, noteFilter, buildIndex, updateIndex, snippet, clip, isArchiveNote, archivePenaltySettings, ARCHIVE_PENALTY_DEFAULT };
