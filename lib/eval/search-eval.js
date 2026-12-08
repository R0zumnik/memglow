"use strict";
/**
 * memglow eval — step 2: the episodes (lib/eval/extract.js) replayed against a copy of the notes
 * with the CURRENT code, in process (the memory server's own tools, read-only, no network, no AI).
 *
 * Scores, over the labelled episodes whose note still exists in the copy:
 *   hit@1 / hit@3 / hit@10  the note used is in the first 1 / 3 / 10 results of the query;
 *   MRR                     mean of 1/rank (0 past the 10th);
 *   miss                    not in the first 10 (what the assistant sees by default);
 *   multi.*                 the same with the extra phrasings the assistant sent
 *                           (`memglow_queries`), merged the way the multiQuery lever merges them.
 * Tokens (lib/cost.js's estimate, the same one memglow accounts with everywhere):
 *   perResolvedLookup       search answer + read_note of the note used, when the search found it;
 *   sessionStart            memory_core + tools/list.
 * Latency: wall time of each search_notes call (p50 / p95, milliseconds) and of the index build.
 *
 * The usage boost (learned aliases) is OFF unless `usageDataDir` is given: the aliases were learnt
 * from these very episodes, so a run with them measures memory, not ranking. What the boost is
 * worth is measured honestly by `usageReplay` instead: the episodes in the order they happened,
 * each one scored with only what was learnt from the episodes BEFORE it (then learnt in turn) —
 * with the boost off and on, and separately for notes never read before ("novel": the cases a
 * popularity boost can only hurt).
 */
const { performance } = require("perf_hooks");
const { estimateTokens } = require("../cost");
const { terms } = require("../store/text");
const { mergeRankedIds } = require("../levers/multi-query");
const { createMemoryServer } = require("../../memory-server/memglow-memory-server");
const { usageBoostSettings, computeUsageBoosts, learnEntries, significantWords } = require("../learned-aliases");
const { createSearch, archivePenaltySettings } = require("../store/search");
const { MINIMAL_HIDDEN_TOOLS } = require("../levers/hidden-tools");
const { runLookupEval, runReadEval } = require("./lookup-eval");

const DEPTH = 10; // what a default search_notes page shows
const round = (x, d = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
function pct(a, p) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}
const textOfResult = (r) => (r && Array.isArray(r.content) && r.content[0] && typeof r.content[0].text === "string" ? r.content[0].text : "");
const idOf = (n) => String(n.slug || n.base || "").toLowerCase();

function rankMetrics(ranks) {
  const n = ranks.length;
  if (!n) return { n: 0, hit1: null, hit3: null, hit10: null, mrr: null, miss: null };
  const at = (k) => ranks.filter((r) => r > 0 && r <= k).length / n;
  return { n, hit1: round(at(1)), hit3: round(at(3)), hit10: round(at(DEPTH)), mrr: round(mean(ranks.map((r) => (r > 0 && r <= DEPTH ? 1 / r : 0)))), miss: round(1 - at(DEPTH)) };
}

/**
 * replayUsage({ store, episodes, settings }) → { off, on, novelOff, novelOn, seenOff, seenOn, cap }.
 * Prequential: nothing an episode is scored with comes from itself or from the future.
 */
function replayUsage({ store, episodes, settings, archivePenalty }) {
  const eps = episodes.filter((e) => e.label && e.label !== "none" && e.t > 0 && Array.isArray(e.positives) && e.positives.length).sort((a, b) => a.t - b.t);
  const run = (boost) => {
    let entries = [];
    const usage = boost ? { boostsFor: (w, now) => computeUsageBoosts(entries, { words: w, now, halfLifeDays: settings.halfLifeDays, cap: settings.cap }) } : null;
    const eng = createSearch(store, null, usage, archivePenalty);
    const seen = new Set();
    const rows = [];
    for (const e of eps) {
      const ids = [...new Set(eng.search({ ...(e.args || {}), query: e.query, page: 1, page_size: 50 }, e.t).results.map((h) => idOf(h.note)))];
      let rank = 0;
      for (const p of e.positives) { const r = ids.indexOf(String(p).toLowerCase()) + 1; if (r > 0 && (!rank || r < rank)) rank = r; }
      rows.push({ rank, novel: !e.positives.some((p) => seen.has(p)) });
      for (const p of e.positives) { seen.add(p); entries = learnEntries(entries, { note: p, words: significantWords(e.query), now: e.t }); }
    }
    return rows;
  };
  const off = run(false), on = run(true);
  const m = (rows, f) => rankMetrics(rows.filter(f).map((r) => r.rank));
  return { cap: settings.cap, halfLifeDays: settings.halfLifeDays, off: m(off, () => true), on: m(on, () => true),
    novelOff: m(off, (r) => r.novel), novelOn: m(on, (r) => r.novel), seenOff: m(off, (r) => !r.novel), seenOn: m(on, (r) => !r.novel) };
}

/** Why a note was not first: which of the query's words the note holds, and where. */
function diagnose(query, note, top) {
  const q = [...new Set(terms(query))];
  if (!note || !q.length) return { cause: "no-terms" };
  const fm = note.frontmatter || {};
  const has = (text) => { const s = new Set(terms(String(text || ""))); return q.filter((t) => s.has(t)); };
  const inTitle = has(note.title + " " + idOf(note).replace(/-/g, " "));
  const inDesc = has([fm.description, Array.isArray(fm.tags) ? fm.tags.join(" ") : fm.tags, fm.name].filter(Boolean).join(" "));
  const inBody = has(note.raw);
  const cov = (a) => round(a.length / q.length, 2);
  const family = (n) => (n && n.frontmatter && typeof n.frontmatter.part_of === "string" && n.frontmatter.part_of.trim().toLowerCase()) || (n ? idOf(n) : "");
  let cause;
  if (!inBody.length && !inTitle.length) cause = "vocabulary"; // none of the words is in the note at all
  else if (top && family(top) === family(note)) cause = "sibling"; // its own hub or a sister part came first
  else if (!inTitle.length && !inDesc.length) cause = "body-only"; // the words are only in the body
  else if (inBody.length < q.length) cause = "partial"; // some words are missing from the note
  else cause = "outranked";
  return { cause, terms: q.length, title: cov(inTitle), desc: cov(inDesc), body: cov(inBody) };
}

/**
 * runSearchEval({ root, episodes, usageDataDir?, repeat? }) → { search, tokens, latency, details }.
 * `details` (one row per scored episode: query, positives, rank, top 3, diagnosis) is PRIVATE —
 * the caller writes it next to the eval set, never into a scorecard that may be committed.
 */
function runSearchEval({ root, episodes = [], reads = [], usageDataDir = null, repeat = 1, env = process.env, leverEnv = {}, lean = false } = {}) {
  const t0 = performance.now();
  const srv = createMemoryServer({
    root, readOnly: true, watch: false, pollMs: 0, log: () => {}, leanAnswers: !!lean,
    dataDir: usageDataDir || null, searchUsage: usageDataDir ? usageBoostSettings({}, env) : null,
  });
  try {
    const { tools, store } = srv;
    const tLoad = performance.now();
    tools.engine.warm();
    const tIndex = performance.now();
    const byId = new Map();
    for (const n of store.notes()) if (!byId.has(idOf(n))) byId.set(idOf(n), n);

    const labelled = episodes.filter((e) => e.label && e.label !== "none" && Array.isArray(e.positives) && e.positives.length);
    const scored = [], stale = [];
    const lat = [];
    const details = [];
    const tok = { search: [], read: [], lookup: [], prodLookup: [] };
    const ranksBy = { all: [], clicked: [], hard: [], family: [] };
    const multiRanks = [], multiBase = [], multiFamily = [];
    const lookups = []; // the resolved ones, replayed through the levers below (lookup-eval.js)
    let empty = 0;

    const rankOf = (ids, positives) => { let best = 0; for (const p of positives) { const r = ids.indexOf(p) + 1; if (r > 0 && (!best || r < best)) best = r; } return best; };
    // Notes in ranked order, each once (an observation or relation hit counts as its note).
    const searchIds = (query, args) => [...new Set(tools.engine.search({ ...args, query, page: 1, page_size: 50 }).results.map((h) => idOf(h.note)))];
    // A hub split since the episode has moved its text into parts: the "family" of the note used
    // is that note plus every part under it (frontmatter part_of, any depth). Landing on one of
    // them resolves the lookup as well; the strict score (the note itself) stays the headline.
    const parentOf = new Map();
    for (const [id, n] of byId) { const p = n.frontmatter && typeof n.frontmatter.part_of === "string" ? n.frontmatter.part_of.trim().toLowerCase().split("/").pop() : ""; if (p && p !== id) parentOf.set(id, p); }
    const under = (id, root) => { for (let k = 0, c = id; k < 6 && c; k++, c = parentOf.get(c)) if (c === root) return true; return false; };
    const familyRank = (ids, positives) => { for (let i = 0; i < ids.length; i++) if (positives.some((p) => under(ids[i], p))) return i + 1; return 0; };

    for (const ep of episodes) {
      const args = ep.args && typeof ep.args === "object" ? ep.args : {};
      // The answer exactly as the assistant gets it (its own page size), timed.
      let text = "";
      for (let k = 0; k < Math.max(1, repeat); k++) {
        const a = performance.now();
        text = textOfResult(tools.call("search_notes", { ...args, query: ep.query }));
        lat.push(performance.now() - a);
      }
      const sTok = estimateTokens(text);
      tok.search.push(sTok);
      if (!labelled.includes(ep)) continue;
      const positives = ep.positives.map((p) => String(p).toLowerCase()).filter((p) => byId.has(p));
      if (!positives.length) { stale.push(ep.id); continue; }
      const ids = searchIds(ep.query, args);
      if (!ids.length) empty++;
      const rank = rankOf(ids, positives);
      scored.push(ep);
      ranksBy.all.push(rank);
      ranksBy[ep.label === "clicked" ? "clicked" : "hard"].push(rank);
      const fRank = familyRank(ids, positives);
      ranksBy.family.push(fRank);
      const row0 = {};
      if (Array.isArray(ep.phrasings) && ep.phrasings.length) {
        const lists = [ids.slice(0, DEPTH), ...ep.phrasings.map((q) => searchIds(q, args).slice(0, DEPTH))];
        multiRanks.push(rankOf(mergeRankedIds(lists, DEPTH), positives)); // one page, as the lever caps it
        multiFamily.push(familyRank(mergeRankedIds(lists, DEPTH), positives));
        row0.multiRank = multiRanks[multiRanks.length - 1];
        multiBase.push(rank);
      }
      const target = byId.get(positives[0]);
      if (rank > 0 && rank <= DEPTH) {
        const rTok = estimateTokens(textOfResult(tools.call("read_note", { identifier: target.permalink })));
        tok.read.push(rTok);
        tok.lookup.push(sTok + rTok);
        lookups.push({ ep, target, args });
      }
      if (ep.prod && Number.isFinite(ep.prod.searchTokens) && Number.isFinite(ep.prod.readTokens)) tok.prodLookup.push(ep.prod.searchTokens + ep.prod.readTokens);
      const row = { ...row0, id: ep.id, label: ep.label, query: ep.query, positives, rank, familyRank: fRank, prodRank: (ep.prod && ep.prod.rank) || 0, top: ids.slice(0, 3) };
      if (rank !== 1) row.why = diagnose(ep.query, target, ids.length ? byId.get(ids[0]) : null);
      details.push(row);
    }

    // Session start: what every conversation pays before its first question.
    const coreTok = estimateTokens(textOfResult(tools.call("memory_core", {})));
    // tools/list as the default profile ("minimal") serves it: the rarely used tools are not listed.
    const hiddenTools = new Set(MINIMAL_HIDDEN_TOOLS);
    const listed = tools.tools.filter((t) => !hiddenTools.has(t.name));
    const listTok = estimateTokens(JSON.stringify({ tools: listed }));
    const listFullTok = estimateTokens(JSON.stringify({ tools: tools.tools }));
    // The same lookups as a session pays for them (levers on), and whether the answer survived.
    const lookup = runLookupEval({ tools, store, root, lookups, leverEnv });
    // Every read of the transcripts, search before it or not (most of the spend), replayed alike.
    const read = reads.length ? runReadEval({ tools, store, root, reads, byId, leverEnv }) : null;
    const causes = {};
    for (const d of details) if (d.why && d.familyRank !== 1) causes[d.why.cause] = (causes[d.why.cause] || 0) + 1;

    return {
      search: {
        episodes: episodes.length, labelled: labelled.length, scored: scored.length, stale: stale.length,
        ...rankMetrics(ranksBy.all), empty: scored.length ? round(empty / scored.length) : null,
        family: rankMetrics(ranksBy.family), clicked: rankMetrics(ranksBy.clicked), hard: rankMetrics(ranksBy.hard),
        multi: { ...rankMetrics(multiRanks), family: rankMetrics(multiFamily), mainOnly: rankMetrics(multiBase) },
        usageReplay: replayUsage({ store, episodes, settings: usageBoostSettings({}, env), archivePenalty: archivePenaltySettings({}, env) }),
        notFirstCauses: causes,
        usageBoost: !!usageDataDir,
      },
      tokens: {
        searchAnswer: { mean: round(mean(tok.search), 0), p95: pct(tok.search, 95) },
        readNote: { mean: round(mean(tok.read), 0), p95: pct(tok.read, 95) },
        perResolvedLookup: { n: tok.lookup.length, mean: round(mean(tok.lookup), 0), p50: pct(tok.lookup, 50), p95: pct(tok.lookup, 95) },
        observedInUsage: { n: tok.prodLookup.length, mean: round(mean(tok.prodLookup), 0), p50: pct(tok.prodLookup, 50), p95: pct(tok.prodLookup, 95) },
        lookup: lookup.summary,
        ...(read ? { reads: read.summary } : {}),
        sessionStart: { memoryCore: coreTok, toolsList: listTok, total: coreTok + listTok, toolsListServed: lookup.toolsListServed, tools: listed.length, toolsListFull: listFullTok, toolsFull: tools.tools.length },
      },
      latency: { searchMs: { n: lat.length, p50: round(pct(lat, 50), 2), p95: round(pct(lat, 95), 2) }, loadMs: round(tIndex - t0, 0), notes: store.notes().length },
      details,
      lookups: lookup.rows,
      reads: read ? read.rows : [],
    };
  } finally { srv.close(); }
}

module.exports = { runSearchEval, replayUsage, rankMetrics, diagnose, pct, mean, round, DEPTH };
