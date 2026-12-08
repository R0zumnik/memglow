"use strict";
/**
 * Learned aliases (0.4.2.3 "query log" + 0.4.2.4 "learned aliases", MCP proxy lever `aliases`).
 *
 * The owner's own real usage log: the note finally read was the proxy's 1st search result only
 * 7 times out of 28, and not among the results AT ALL 13 times out of 28 (found instead via the
 * index or a link) — so the very next similar search fails again, the same way. This module lets
 * the proxy learn, PRIVATELY and LOCALLY, which of the assistant's own words actually lead to
 * which note, from its own past searches in THIS proxy's sessions — and use that the next time a
 * similar search would otherwise come up empty-handed for that note.
 *
 * Nothing here is ever sent anywhere: this file has no network code at all, and no note body is
 * ever read or stored — only lowercased WORDS from the assistant's own query text, and note ids.
 * The query text itself is masked with the existing secret masking (lib/memory.js maskSecrets)
 * BEFORE any word is extracted, so a pasted token or password-looking line never becomes a
 * "word", and is additionally capped to a short length for whatever short-lived, in-memory log a
 * caller keeps of it (maskedQuery below) — this module itself never stores the raw query text.
 *
 * On disk: one small, atomic, bounded, mode-600 file, `learned-aliases.json` in memglow's data
 * folder — `{ version: 1, entries: [{ word, note, count, last }, ...] }`, at most `max` entries
 * (default 2,000; a (word, note) pair, not a search), oldest (by `last`) dropped first.
 *
 * Split pure/impure, same house style as lib/proxy-levers.js:
 *   significantWords, maskedQuery, learnEntries, matchAlias, forgetMissing,
 *     computeUsageBoosts, usageBoostSettings                               — pure, no fs.
 *   createAliasStore                                                       — the only fs code.
 *
 * 0.5.5 (E — usage-aware search): the SAME learned entries (search→read pairs, lever `aliases`'s
 * own `learn()`) also feed a small RANKING boost (lib/store/search.js), not just the empty-
 * handed-search injection matchAlias() already does above. computeUsageBoosts() turns a query's
 * significant words into a small per-note score, decayed over `halfLifeDays` (default 30 — "a
 * note opened right after a similar search 60 days ago counts for much less than one opened
 * yesterday"), capped per note to `cap` so it can only ever settle a near-tie among notes the
 * lexical engine already matched, never outrank a much better text match (lib/store/search.js's
 * own FIELD_WEIGHTS run
 * 0.5-8 — a title match alone already outscores this boost's whole cap by design). Config
 * `search.usageBoost` (env MEMGLOW_SEARCH_USAGE_BOOST) — "default ON only if data exists": the
 * flag itself defaults to true (an empty/no-data store always scores 0 — a true no-op), but a
 * caller may still force it off.
 */
const fs = require("fs");
const path = require("path");
const { maskSecrets } = require("./memory");

const MAX_ENTRIES_DEFAULT = 2000;
const WORD_RE = /[\p{L}\p{N}]+/gu;

// Small, deliberately short stop-word lists (English + French) — just enough to drop words that
// cannot possibly identify ONE note ("the", "and", "avec", "dans"...). Not a linguistic resource.
const STOP_WORDS = new Set([
  // English
  "the", "and", "for", "are", "was", "were", "this", "that", "with", "from", "have", "has",
  "had", "not", "but", "you", "your", "all", "any", "can", "how", "what", "when", "where",
  "which", "who", "why", "will", "would", "could", "should", "about", "into", "over", "under",
  "than", "then", "them", "they", "their", "there", "here", "out", "off", "its", "our", "ours",
  "yours", "been", "being", "does", "did", "doing", "get", "got", "just", "like", "make",
  "made", "more", "most", "some", "such", "only", "own", "same", "too", "very", "again", "once",
  "also", "each", "few", "other", "now", "new", "old",
  // French
  "les", "des", "une", "dans", "pour", "avec", "sans", "sur", "sous", "plus", "mais", "donc",
  "car", "ont", "est", "sont", "été", "etre", "être", "avoir", "que", "qui", "quoi", "dont",
  "cette", "ces", "ses", "son", "leur", "leurs", "nos", "notre", "votre", "vos", "tout", "tous",
  "toute", "toutes", "comme", "aussi", "alors", "depuis", "entre", "vers", "chez", "deja",
  "déjà", "fait", "faire", "comment", "pourquoi", "quand", "meme", "même", "peu", "tres", "très",
]);

/** Masks lines that look like a secret (lib/memory.js) BEFORE extraction, lowercases, keeps only
 * Unicode letters/digits runs of 3+ characters, drops stop-words, dedups (order preserved). */
function significantWords(text) {
  const masked = maskSecrets(String(text || ""));
  const seen = new Set();
  const out = [];
  for (const m of masked.toLowerCase().matchAll(WORD_RE)) {
    const w = m[0];
    if (w.length < 3 || STOP_WORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

/** Masked, whitespace-collapsed query text, capped to `max` characters — for whatever short-lived
 * in-memory per-session log a caller keeps (lib/proxy-levers.js `s.lastSearch`); never written to
 * disk by this module. */
function maskedQuery(text, max = 200) {
  const t = maskSecrets(String(text || "")).replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, Math.max(0, max - 1)) + "…" : t;
}

function isValidEntry(e) {
  return !!e && typeof e === "object" && typeof e.word === "string" && e.word
    && typeof e.note === "string" && e.note
    && Number.isFinite(e.count) && e.count > 0
    && Number.isFinite(e.last);
}

/**
 * Learns `words` as aliases of `note`: for each word, a matching (word, note) entry has its count
 * incremented and `last` refreshed, else a new entry (count 1) is appended. Bounded to `max`
 * entries overall (a (word, note) pair, not a search) — oldest by `last` dropped first. Pure:
 * returns a NEW array, or the SAME array reference when there was nothing to learn (no note, no
 * words), so a caller can cheaply tell "nothing changed" with `===`.
 */
function learnEntries(entries, { note, words, now = Date.now(), max = MAX_ENTRIES_DEFAULT } = {}) {
  if (!note || !Array.isArray(words) || !words.length) return entries || [];
  const out = (entries || []).slice();
  for (const w of words) {
    const i = out.findIndex((e) => e.word === w && e.note === note);
    if (i >= 0) out[i] = { ...out[i], count: out[i].count + 1, last: now };
    else out.push({ word: w, note, count: 1, last: now });
  }
  if (out.length > max) {
    out.sort((a, b) => a.last - b.last); // oldest first
    out.splice(0, out.length - max); // drop the oldest, keep the rest in (now oldest-first) order
  }
  return out;
}

/**
 * The single best-matching learned note for `words`, or null. A note QUALIFIES when the query's
 * words match at least 2 of its distinct learned aliases, OR exactly 1 alias that was itself
 * learned (seen) at least 2 times. Notes in `exclude` (already in this search's own results) or
 * that `noteExists` rejects (its note no longer exists — see forgetMissing) are never candidates.
 * Ties: more matched words first, then the highest single alias count, then the note id (so the
 * result is deterministic). Pure.
 */
function matchAlias(entries, { words, exclude, noteExists } = {}) {
  if (!Array.isArray(words) || !words.length || !Array.isArray(entries) || !entries.length) return null;
  const wordSet = new Set(words);
  const scores = new Map(); // note -> { matched: Set<word>, maxCount }
  for (const e of entries) {
    if (!wordSet.has(e.word)) continue;
    if (exclude && exclude.has(e.note)) continue;
    if (noteExists && !noteExists(e.note)) continue;
    let sc = scores.get(e.note);
    if (!sc) { sc = { matched: new Set(), maxCount: 0 }; scores.set(e.note, sc); }
    sc.matched.add(e.word);
    if (e.count > sc.maxCount) sc.maxCount = e.count;
  }
  const candidates = [];
  for (const [note, sc] of scores) {
    if (sc.matched.size >= 2 || sc.maxCount >= 2) candidates.push({ note, matched: sc.matched.size, maxCount: sc.maxCount });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.matched - a.matched || b.maxCount - a.maxCount || (a.note < b.note ? -1 : a.note > b.note ? 1 : 0));
  return candidates[0].note;
}

const USAGE_BOOST_HALF_LIFE_DAYS_DEFAULT = 30;
// engine-loop round 2: 1 → 4, together with the coverage weighting in computeUsageBoosts(). Replayed
// in time order on 162 real searches (each scored only with what earlier ones taught), cap 1
// unweighted gave MRR 0.521 → 0.528 on the deciding part and HURT notes never read before
// (0.548 → 0.536); weighted, cap 4 gives 0.538 with those notes untouched (0.548), and 0.506 →
// 0.520 on the held-out part (cap 1 unweighted: 0.513). 8 scores a little higher still; 4 is
// kept as the smaller step (a popularity signal feeds on itself).
const USAGE_BOOST_CAP_DEFAULT = 4;
const MS_PER_DAY = 86400000;

/**
 * 0.5.5 (E): `words` (a query's own significantWords) → Map(note -> boost in [0, cap]). Every
 * learned (word, note) entry whose word is in `words` contributes `count * 0.5^(daysSince/half
 * LifeDays)` (an exponential decay — a hit from today counts fully, one from a half-life ago
 * counts half, two half-lives a quarter, …), summed per note, then clamped to `cap`, then scaled
 * by the share of the query's words that were learned for that note (engine-loop round 2: one
 * common word shared with an old search — "automation", "firmware" — no longer earns the whole
 * boost in a five-word query about something else; that was every measured loss of the boost).
 * A note with no matching entry at all is simply absent from the returned Map (never a zero
 * entry). Pure.
 */
function computeUsageBoosts(entries, { words, now = Date.now(), halfLifeDays = USAGE_BOOST_HALF_LIFE_DAYS_DEFAULT, cap = USAGE_BOOST_CAP_DEFAULT } = {}) {
  const boosts = new Map(), matched = new Map();
  if (!Array.isArray(words) || !words.length || !Array.isArray(entries) || !entries.length) return boosts;
  const wordSet = new Set(words);
  const hl = halfLifeDays > 0 ? halfLifeDays : USAGE_BOOST_HALF_LIFE_DAYS_DEFAULT;
  for (const e of entries) {
    if (!wordSet.has(e.word)) continue;
    const daysSince = Math.max(0, (now - e.last) / MS_PER_DAY);
    const decayed = e.count * Math.pow(0.5, daysSince / hl);
    boosts.set(e.note, (boosts.get(e.note) || 0) + decayed);
    matched.set(e.note, (matched.get(e.note) || 0) + 1);
  }
  for (const [note, score] of boosts) boosts.set(note, Math.min(score, cap) * Math.min(1, matched.get(note) / wordSet.size));
  return boosts;
}

/** `search.usageBoost` top-level config key (+ env MEMGLOW_SEARCH_USAGE_BOOST) → settings. "ON
 * only if data exists" is enforced by the CALLER (computeUsageBoosts/createAliasStore's own
 * usageBoosts() return an empty Map with no entries either way) — this function only resolves
 * the flag + tuning itself, same shape as every other *Settings() in this codebase. */
function usageBoostSettings(raw = {}, env = {}) {
  const a = raw && typeof raw === "object" ? raw : {};
  const envOn = String(env.MEMGLOW_SEARCH_USAGE_BOOST || "").toLowerCase();
  const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : def; };
  return {
    enabled: envOn === "1" || envOn === "true" ? true : envOn === "0" || envOn === "false" ? false : a.enabled !== false,
    halfLifeDays: num(a.halfLifeDays, USAGE_BOOST_HALF_LIFE_DAYS_DEFAULT, 1, 3650),
    cap: num(a.cap, USAGE_BOOST_CAP_DEFAULT, 0, 100),
  };
}

/** Drops entries for notes `existsFn` says no longer exist ("forget an alias whose note no longer
 * exists"). Pure; returns the SAME array reference when nothing changed. */
function forgetMissing(entries, existsFn) {
  if (typeof existsFn !== "function" || !Array.isArray(entries) || !entries.length) return entries || [];
  const out = entries.filter((e) => existsFn(e.note));
  return out.length === entries.length ? entries : out;
}

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }

/**
 * The only fs-touching piece: `learned-aliases.json` in `cfg.dataDir`, loaded once, written back
 * atomically (temp file + rename, mode 600) at most once every 2 seconds while there is something
 * new to save (same debounce shape as createSavings in lib/proxy-levers.js). Never throws — a
 * write failure just means this session's learning is not persisted, the relay is never affected.
 *
 * `cfg.learnAliases` gates `learn()` (0.4.2.3: nothing is recorded when off); `cfg.aliases` gates
 * `match()` (0.4.2.4: nothing already learned is ever surfaced when off) — independent switches,
 * so learning can keep running quietly while injection is paused, or vice versa (using only what
 * was already learned before injection was turned on, while recording stays paused).
 */
function createAliasStore(cfg = {}) {
  const dataDir = cfg.dataDir;
  const max = Number.isFinite(cfg.aliasesMax) && cfg.aliasesMax > 0 ? Math.floor(cfg.aliasesMax) : MAX_ENTRIES_DEFAULT;
  // 0.5.5: `cfg.usageBoost` (read-only — the memory SERVER's own use, see lib/store/search.js)
  // also opens the file: a consumer that never learns or injects (learnAliases/aliases both
  // false there) still needs to READ what the proxy, in the SAME shared data folder, already
  // learned.
  const enabled = !!(dataDir && (cfg.learnAliases || cfg.aliases || cfg.usageBoost));
  const file = enabled ? path.join(dataDir, "learned-aliases.json") : null;
  let entries = [];
  if (file) {
    const raw = readJson(file);
    if (raw && Array.isArray(raw.entries)) entries = raw.entries.filter(isValidEntry);
  }
  let timer = null, dirty = false;
  function save() {
    timer = null;
    if (!file || !dirty) return;
    dirty = false;
    try {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const tmp = file + "." + process.pid + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries }), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* best effort: learning is never allowed to break the relay */ }
  }
  function schedule() {
    dirty = true;
    if (file && !timer) { timer = setTimeout(save, 2000); if (timer.unref) timer.unref(); }
  }
  return {
    available: () => !!file,
    /** Learns `words` as aliases of `note` (a no-op when `cfg.learnAliases` is off, or there is
     * no data folder at all). */
    learn(note, words, now = Date.now()) {
      if (!cfg.learnAliases || !file) return;
      const before = entries;
      entries = learnEntries(entries, { note, words, now, max });
      if (entries !== before) schedule();
    },
    /** The best learned candidate for `words`, or null (a no-op → null when `cfg.aliases` is
     * off, or there is no data folder at all). */
    match(words, exclude, noteExists) {
      if (!cfg.aliases || !file) return null;
      return matchAlias(entries, { words, exclude, noteExists });
    },
    /** Drops entries for notes `existsFn` no longer finds — cheap (≤ `max` entries), meant to be
     * called opportunistically (e.g. once per search) rather than on a schedule of its own. */
    forgetMissing(existsFn) {
      const before = entries;
      entries = forgetMissing(entries, existsFn);
      if (entries !== before) schedule();
    },
    /** 0.5.5 (E): `words` → Map(note -> boost), read-only — a no-op (empty Map) when
     * `cfg.usageBoost` is off, there is no data folder, or (the common, honest case for a fresh
     * install) nothing has been learned yet at all. Never writes. */
    usageBoosts(words, now = Date.now()) {
      if (!cfg.usageBoost || !file || !entries.length) return new Map();
      return computeUsageBoosts(entries, { words, now, halfLifeDays: cfg.usageBoostHalfLifeDays, cap: cfg.usageBoostCap });
    },
    flush() { if (timer) { clearTimeout(timer); save(); } },
    size: () => entries.length,
    file,
  };
}

module.exports = {
  MAX_ENTRIES_DEFAULT, STOP_WORDS,
  significantWords, maskedQuery, learnEntries, matchAlias, forgetMissing, createAliasStore,
  computeUsageBoosts, usageBoostSettings, USAGE_BOOST_HALF_LIFE_DAYS_DEFAULT, USAGE_BOOST_CAP_DEFAULT,
};
