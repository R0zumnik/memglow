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
 * A label is trusted for these scores only when it is CONFIRMED (labelConfirmed below): a guessed
 * label, or a click that may be owed to another phrasing, on a note that holds half of the
 * query's words or fewer says nothing about how that query was ranked. Those episodes are
 * `unconfirmed`: scored apart, never in the headline.
 * Tokens (lib/cost.js's estimate, the same one memglow accounts with everywhere):
 *   perResolvedLookup       search answer + read_note of the note used, when the search found it;
 *   sessionStart            memory_core + tools/list.
 * Latency: wall time of each search_notes call (p50 / p95, milliseconds) and of the index build;
 * and the same in CPU time of this process (`searchCpuMs`, `loadCpuMs`), which a busy machine
 * does not stretch: the number to compare between two runs on a shared host.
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
const { termHash } = require("./extract");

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
  const { familyRank } = familyOf(store);
  const run = (boost) => {
    let entries = [];
    const usage = boost ? { boostsFor: (w, now, opts) => computeUsageBoosts(entries, { ...(opts || {}), words: w, now, halfLifeDays: settings.halfLifeDays, cap: settings.cap }) } : null;
    const eng = createSearch(store, null, usage, archivePenalty);
    const seen = new Set();
    const rows = [];
    for (const e of eps) {
      const ids = [...new Set(eng.search({ ...(e.args || {}), query: e.query, page: 1, page_size: 50 }, e.t).results.map((h) => idOf(h.note)))];
      const positives = e.positives.map((p) => String(p).toLowerCase());
      let rank = 0;
      for (const p of positives) { const r = ids.indexOf(p) + 1; if (r > 0 && (!rank || r < rank)) rank = r; }
      rows.push({ id: e.id, rank, familyRank: familyRank(ids, positives), novel: !e.positives.some((p) => seen.has(p)) });
      for (const p of e.positives) { seen.add(p); entries = learnEntries(entries, { note: p, words: significantWords(e.query), now: e.t }); }
    }
    return rows;
  };
  const off = run(false), on = run(true);
  const m = (rows, f, k = "rank") => rankMetrics(rows.filter(f).map((r) => r[k]));
  return { cap: settings.cap, halfLifeDays: settings.halfLifeDays, off: m(off, () => true), on: m(on, () => true),
    novelOff: m(off, (r) => r.novel), novelOn: m(on, (r) => r.novel), seenOff: m(off, (r) => !r.novel), seenOn: m(on, (r) => !r.novel),
    // The note used or one of its parts: a hub split since has handed its text to them.
    familyOff: m(off, () => true, "familyRank"), familyOn: m(on, () => true, "familyRank"),
    rows: off.map((r, i) => ({ id: r.id, novel: r.novel, off: r.rank, on: on[i].rank, familyOff: r.familyRank, familyOn: on[i].familyRank })) };
}

/**
 * The "family" of a note: itself plus every part under it (frontmatter part_of, any depth). A hub
 * split since an episode was recorded has moved its text into parts; landing on one of them
 * resolves the lookup as well. familyRank(ids, positives) = the first rank holding a positive or
 * one of its parts (0: none).
 */
function familyOf(store) {
  const parentOf = new Map();
  for (const n of store.notes()) { const id = idOf(n); const p = n.frontmatter && typeof n.frontmatter.part_of === "string" ? n.frontmatter.part_of.trim().toLowerCase().split("/").pop() : ""; if (p && p !== id && !parentOf.has(id)) parentOf.set(id, p); }
  const under = (id, root) => { for (let k = 0, c = id; k < 6 && c; k++, c = parentOf.get(c)) if (c === root) return true; return false; };
  const familyRank = (ids, positives) => { for (let i = 0; i < ids.length; i++) if (positives.some((p) => under(ids[i], p))) return i + 1; return 0; };
  return { parentOf, under, familyRank };
}

/** Whether a note carries a non-empty `aliases` frontmatter key (a list or one string). */
function hasAliases(n) {
  const a = n && n.frontmatter ? n.frontmatter.aliases : null;
  return Array.isArray(a) ? a.some((x) => String(x == null ? "" : x).trim()) : typeof a === "string" && !!a.trim();
}

/**
 * aliasReplay({ store, episodes, unconfirmed, since, archivePenalty }) → what the `aliases:`
 * frontmatter key is worth, measured by taking it away (docs/EVAL.md, "Aliases"). Every labelled
 * episode is ranked twice with the same engine: on the notes as they are, and on the same notes
 * without their `aliases` key. Nothing else differs, so the difference is the aliases', gains
 * and losses alike (a note that carries borrowed words can take a place on someone else's page).
 * `since` (ms) keeps only the episodes recorded from that day on: the day the aliases started
 * to be written, so that no alias was written after reading the question it is scored with.
 * `unconfirmed`: ids of the episodes whose label the words do not confirm (where a vocabulary
 * gain shows first). With no note carrying aliases the answer is `{ notes: 0 }`.
 */
function aliasReplay({ store, episodes = [], unconfirmed = new Set(), since = 0, archivePenalty } = {}) {
  const all = store.notes();
  const carriers = all.filter(hasAliases);
  const out = { notes: carriers.length, since: since ? new Date(since).toISOString().slice(0, 10) : null };
  if (!carriers.length) return out;
  const bare = all.map((n) => {
    if (!hasAliases(n)) return n;
    const fm = { ...n.frontmatter };
    delete fm.aliases;
    const c = Object.create(n); // the same note, its `aliases` key hidden; nothing is written
    Object.defineProperty(c, "frontmatter", { value: fm, enumerable: true });
    return c;
  });
  const engWith = createSearch(store, null, null, archivePenalty);
  const engWithout = createSearch({ project: store.project, version: () => store.version(), notes: () => bare }, null, null, archivePenalty);
  const { familyRank, under } = familyOf(store);
  const carrierIds = new Set(carriers.map(idOf));
  const known = new Set(all.map(idOf));
  const idsOf = (eng, e) => [...new Set(eng.search({ ...(e.args || {}), query: e.query, page: 1, page_size: 50 }, e.t || undefined).results.map((h) => idOf(h.note)))];
  const rankIn = (ids, positives) => { let best = 0; for (const p of positives) { const r = ids.indexOf(p) + 1; if (r > 0 && (!best || r < best)) best = r; } return best; };
  const rows = [];
  for (const e of episodes) {
    if (!e.label || e.label === "none" || !Array.isArray(e.positives)) continue;
    if (since && !(e.t >= since)) continue;
    const positives = e.positives.map((p) => String(p).toLowerCase()).filter((p) => known.has(p));
    if (!positives.length) continue;
    const a = idsOf(engWith, e), b = idsOf(engWithout, e);
    rows.push({ id: e.id, with: rankIn(a, positives), without: rankIn(b, positives), familyWith: familyRank(a, positives), familyWithout: familyRank(b, positives),
      onCarrier: positives.some((p) => [...carrierIds].some((c) => under(c, p))), unconfirmed: unconfirmed.has(e.id) });
  }
  const worth = (r) => (r > 0 && r <= DEPTH ? r : DEPTH + 1); // not on the page: all the same
  const block = (f) => {
    const sel = rows.filter(f);
    return { n: sel.length, with: rankMetrics(sel.map((r) => r.with)), without: rankMetrics(sel.map((r) => r.without)),
      familyWith: rankMetrics(sel.map((r) => r.familyWith)), familyWithout: rankMetrics(sel.map((r) => r.familyWithout)),
      better: sel.filter((r) => worth(r.with) < worth(r.without)).length, worse: sel.filter((r) => worth(r.with) > worth(r.without)).length };
  };
  return { ...out, all: block(() => true), onAliasNotes: block((r) => r.onCarrier), elsewhere: block((r) => !r.onCarrier), unconfirmed: block((r) => r.unconfirmed), rows };
}

// The label rule (docs/EVAL.md, "Which labels are scored"). A `clicked` episode whose query was
// sent alone is proof enough: that query's page showed the note and the assistant opened it. Any
// other label is an inference (`blind` and `reformulated` are guesses; a click on a page merged
// from several phrasings may be owed to another phrasing), so the words have to agree: the note
// used, or its family (it and its parts), must hold MORE than this share of the query's distinct
// index terms.
const LABEL_MIN_OVERLAP = 0.5;

/** The share of `query`'s distinct terms found in a set of terms (0 for a query with no term). */
function overlapOf(query, termSet) {
  const q = [...new Set(terms(query))];
  return q.length ? q.filter((t) => termSet.has(t)).length / q.length : 0;
}

/**
 * labelConfirmed({ label, phrasings }, overlap) → whether the episode's label is trusted for the
 * query it is scored with. `overlap`: overlapOf(that query, the terms of the note used and of
 * its family).
 */
function labelConfirmed(ep, overlap) {
  if (ep.label === "clicked" && !(Array.isArray(ep.phrasings) && ep.phrasings.length)) return true;
  return overlap > LABEL_MIN_OVERLAP;
}

/** The hits of a search_notes text answer, as served: [{ id (the note's slug), match }]. */
function servedHits(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || "").split("\n")) {
    if (line.startsWith("### ")) { cur = { id: "", match: "" }; out.push(cur); const m = /^### permalink: (\S+)/.exec(line); if (m) cur.id = m[1]; continue; }
    if (!cur) continue;
    let m = /^- permalink: (\S+)/.exec(line);
    if (m) { cur.id = m[1]; continue; }
    m = /^- match: (.*)$/.exec(line);
    if (m) cur.match = m[1];
  }
  return out.filter((h) => h.id && !h.id.includes("/observations/")).map((h) => ({ id: h.id.split("/").pop().toLowerCase(), match: h.match }));
}

// A generated breadcrumb ("Up: [[hub]] — split on 2026-11-30: …", lib/split-engine.js,
// lib/auto-archive.js, lib/star-audit.js), whole or cut by the excerpt.
const BREADCRUMB_RE = /(^|\s)Up:\s*\[\[|\]\]\s+—\s+(split on \d{4}-|archived from |part of )/;

/**
 * What a hit's excerpt (its "- match:" line) tells the assistant, against the query:
 *   breadcrumb  it is the generated "Up: [[hub]] — split on …" line (says which hub, not which part);
 *   queryWords  share of the query's terms it holds;
 *   beyond      it holds a query term that the title / file name does not already show;
 *   could       the note's body has such a term at all (the denominator of "beyond");
 *   newShown / newCould  how many of those terms the excerpt shows, of how many the body has.
 */
function snippetInfo(query, note, match, bodyTermsOf) {
  const q = [...new Set(terms(query))];
  const inMatch = new Set(terms(match || ""));
  const inTitle = new Set(terms(note.title + " " + idOf(note).replace(/-/g, " ")));
  const body = bodyTermsOf ? bodyTermsOf(note) : new Set(terms(note.body));
  const fresh = q.filter((t) => !inTitle.has(t) && body.has(t));
  return {
    newShown: fresh.filter((t) => inMatch.has(t)).length, newCould: fresh.length,
    has: !!match, breadcrumb: !!match && BREADCRUMB_RE.test(match),
    queryWords: q.length ? q.filter((t) => inMatch.has(t)).length / q.length : 0,
    beyond: q.some((t) => inMatch.has(t) && !inTitle.has(t)),
    could: q.some((t) => !inTitle.has(t) && body.has(t)),
  };
}

/** A tally of snippetInfo → rates ("beyondTitle": among the hits whose body could show such a word). */
function snipSummary(a) {
  const r = (x, n) => (n ? round(x / n) : null);
  return { hits: a.hits, withSnippet: r(a.has, a.hits), breadcrumb: r(a.breadcrumb, a.hits), queryWords: r(a.queryWords, a.hits), beyondTitle: r(a.beyond, a.could), newWords: r(a.newShown, a.newCould) };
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
function runSearchEval({ root, episodes = [], reads = [], usageDataDir = null, repeat = 1, env = process.env, leverEnv = {}, lean = false, aliasesSince = 0 } = {}) {
  const t0 = performance.now();
  const cpuMs = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; };
  const c0 = cpuMs();
  const srv = createMemoryServer({
    root, readOnly: true, watch: false, pollMs: 0, log: () => {}, leanAnswers: !!lean,
    dataDir: usageDataDir || null, searchUsage: usageDataDir ? usageBoostSettings({}, env) : null,
  });
  try {
    const { tools, store } = srv;
    const tLoad = performance.now();
    tools.engine.warm();
    const tIndex = performance.now();
    const cIndex = cpuMs();
    const byId = new Map();
    for (const n of store.notes()) if (!byId.has(idOf(n))) byId.set(idOf(n), n);

    const labelled = episodes.filter((e) => e.label && e.label !== "none" && Array.isArray(e.positives) && e.positives.length);
    const scored = [], stale = [];
    const lat = [], latCpu = [];
    const details = [];
    const tok = { search: [], read: [], lookup: [], prodLookup: [] };
    const ranksBy = { all: [], clicked: [], hard: [], family: [], unconfirmed: [] };
    const multiRanks = [], multiBase = [], multiFamily = [];
    const lookups = []; // the resolved ones, replayed through the levers below (lookup-eval.js)
    let empty = 0;

    const rankOf = (ids, positives) => { let best = 0; for (const p of positives) { const r = ids.indexOf(p) + 1; if (r > 0 && (!best || r < best)) best = r; } return best; };
    // Notes in ranked order, each once (an observation or relation hit counts as its note).
    const searchIds = (query, args) => [...new Set(tools.engine.search({ ...args, query, page: 1, page_size: 50 }).results.map((h) => idOf(h.note)))];
    // A hub split since the episode has moved its text into parts: landing on one of them resolves
    // the lookup as well (familyOf); the strict score (the note itself) stays the headline.
    const { familyRank, under } = familyOf(store);
    // The terms of a note and of every part under it (text, title, file name): what a query is
    // compared with to confirm a label (labelConfirmed).
    const familyTerms = new Map();
    const familyTermsOf = (id) => {
      let t = familyTerms.get(id);
      if (!t) {
        t = new Set();
        for (const n of store.notes()) if (under(idOf(n), id)) for (const w of terms(n.raw + " " + n.title + " " + idOf(n).replace(/-/g, " "))) t.add(w);
        familyTerms.set(id, t);
      }
      return t;
    };
    const overlap = (query, positives) => Math.max(0, ...positives.map((p) => overlapOf(query, familyTermsOf(p))));
    // Excerpts of the first page, as served (snippetInfo): every hit, and the note used.
    const newTally = () => ({ hits: 0, has: 0, breadcrumb: 0, queryWords: 0, beyond: 0, could: 0, newShown: 0, newCould: 0 });
    const snip = newTally(), snipTarget = { ...newTally(), evN: 0, evHit: 0 };
    const bodyTerms = new Map();
    const bodyTermsOf = (n) => { let t = bodyTerms.get(n); if (!t) { t = new Set(terms(n.body)); bodyTerms.set(n, t); } return t; };
    const tally = (acc, i) => { acc.hits++; if (i.has) acc.has++; if (i.breadcrumb) acc.breadcrumb++; acc.queryWords += i.queryWords; if (i.could) { acc.could++; if (i.beyond) acc.beyond++; } acc.newShown += i.newShown; acc.newCould += i.newCould; };

    for (const ep of episodes) {
      const args = ep.args && typeof ep.args === "object" ? ep.args : {};
      // The answer exactly as the assistant gets it (its own page size), timed.
      let text = "";
      for (let k = 0; k < Math.max(1, repeat); k++) {
        const a = performance.now(), c = cpuMs();
        text = textOfResult(tools.call("search_notes", { ...args, query: ep.query }));
        lat.push(performance.now() - a);
        latCpu.push(cpuMs() - c);
      }
      const sTok = estimateTokens(text);
      tok.search.push(sTok);
      if (!labelled.includes(ep)) continue;
      const positives = ep.positives.map((p) => String(p).toLowerCase()).filter((p) => byId.has(p));
      if (!positives.length) { stale.push(ep.id); continue; }
      const ids = searchIds(ep.query, args);
      const rank = rankOf(ids, positives);
      const fRank = familyRank(ids, positives);
      const ov = overlap(ep.query, positives);
      const confirmed = labelConfirmed(ep, ov);
      if (confirmed) {
        if (!ids.length) empty++;
        scored.push(ep);
        ranksBy.all.push(rank);
        ranksBy[ep.label === "clicked" ? "clicked" : "hard"].push(rank);
        ranksBy.family.push(fRank);
      } else ranksBy.unconfirmed.push(rank);
      const row0 = {};
      // With phrasings, any of the phrasings sent can confirm the label, not the first alone.
      if (Array.isArray(ep.phrasings) && ep.phrasings.length && labelConfirmed(ep, Math.max(ov, ...ep.phrasings.map((q) => overlap(q, positives))))) {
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
      const row = { ...row0, id: ep.id, label: ep.label, ...(confirmed ? {} : { unconfirmed: true }), overlap: round(ov, 2), query: ep.query, positives, rank, familyRank: fRank, prodRank: (ep.prod && ep.prod.rank) || 0, top: ids.slice(0, 3) };
      if (!args.search_type || String(args.search_type).toLowerCase() === "text") {
        for (const h of servedHits(text).slice(0, DEPTH)) {
          const n = byId.get(h.id);
          if (!n) continue;
          const info = snippetInfo(ep.query, n, h.match, bodyTermsOf);
          tally(snip, info);
          if (!positives.includes(h.id) || row.snip) continue;
          tally(snipTarget, info);
          row.snip = { breadcrumb: info.breadcrumb, queryWords: round(info.queryWords, 2), beyond: info.beyond, could: info.could, newShown: info.newShown, newCould: info.newCould };
          const ev = ep.evidence && Array.isArray(ep.evidence.terms) && (!ep.evidence.note || String(ep.evidence.note).toLowerCase() === h.id) ? new Set(ep.evidence.terms) : null;
          if (ev && ev.size) { snipTarget.evN++; row.snip.evidence = terms(h.match).some((t) => ev.has(termHash(t))); if (row.snip.evidence) snipTarget.evHit++; }
        }
      }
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
    const usageReplay = replayUsage({ store, episodes, settings: usageBoostSettings({}, env), archivePenalty: archivePenaltySettings({}, env) });
    const usageRows = new Map(usageReplay.rows.map((r) => [r.id, r]));
    delete usageReplay.rows;
    for (const d of details) { const u = usageRows.get(d.id); if (u) d.usage = { novel: u.novel, off: u.off, on: u.on, familyOff: u.familyOff, familyOn: u.familyOn }; }
    // What the `aliases:` key is worth (aliasReplay): never in the gate, absent without aliases.
    const aliases = aliasReplay({ store, episodes, unconfirmed: new Set(details.filter((d) => d.unconfirmed).map((d) => d.id)), since: aliasesSince, archivePenalty: archivePenaltySettings({}, env) });
    if (aliases.rows) { const byEp = new Map(aliases.rows.map((r) => [r.id, r])); for (const d of details) { const a = byEp.get(d.id); if (a && (a.with !== a.without || a.onCarrier)) d.aliases = { with: a.with, without: a.without, onAliasNote: a.onCarrier }; } delete aliases.rows; }
    const causes = {};
    for (const d of details) if (d.why && d.familyRank !== 1 && !d.unconfirmed) causes[d.why.cause] = (causes[d.why.cause] || 0) + 1;

    return {
      search: {
        episodes: episodes.length, labelled: labelled.length, scored: scored.length, stale: stale.length,
        // Labels the words do not confirm (labelConfirmed): in none of the scores of this block.
        unconfirmed: { ...rankMetrics(ranksBy.unconfirmed), minOverlap: LABEL_MIN_OVERLAP },
        ...rankMetrics(ranksBy.all), empty: scored.length ? round(empty / scored.length) : null,
        family: rankMetrics(ranksBy.family), clicked: rankMetrics(ranksBy.clicked), hard: rankMetrics(ranksBy.hard),
        multi: { ...rankMetrics(multiRanks), family: rankMetrics(multiFamily), mainOnly: rankMetrics(multiBase) },
        usageReplay,
        notFirstCauses: causes,
        snippets: { ...snipSummary(snip), target: { ...snipSummary(snipTarget), evidence: { n: snipTarget.evN, hit: snipTarget.evN ? round(snipTarget.evHit / snipTarget.evN) : null } } },
        usageBoost: !!usageDataDir,
        aliases,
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
      latency: {
        searchMs: { n: lat.length, p50: round(pct(lat, 50), 2), p95: round(pct(lat, 95), 2) }, loadMs: round(tIndex - t0, 0),
        searchCpuMs: { n: latCpu.length, p50: round(pct(latCpu, 50), 2), p95: round(pct(latCpu, 95), 2), max: round(Math.max(0, ...latCpu), 2) }, loadCpuMs: round(cIndex - c0, 0),
        notes: store.notes().length,
      },
      details,
      lookups: lookup.rows,
      reads: read ? read.rows : [],
    };
  } finally { srv.close(); }
}

module.exports = { runSearchEval, aliasReplay, hasAliases, replayUsage, familyOf, labelConfirmed, overlapOf, LABEL_MIN_OVERLAP, servedHits, snippetInfo, rankMetrics, diagnose, pct, mean, round, DEPTH };
