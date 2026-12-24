"use strict";
/**
 * memglow eval — step 3: automatic maintenance, DRY-RUN, on a copy of the notes.
 *
 * Nothing is written and no AI is called. The AI's part (which sections go where) is played by a
 * deterministic stand-in, or by RECORDED verdicts (`verdicts`: { split: { <note>: plan },
 * archive: { <note>: [section index, …] } }, the shapes lib/split-engine.js and
 * lib/auto-archive.js take). The engines' own pure functions do the rest, exactly as in
 * production, and every plan is checked a second time here, independently of the engine's own
 * zero-loss check:
 *
 *   split      every note over `thresholdTokens`: plan → computeSplit. Zero loss (every non-blank
 *              line of the note is in the hub or a part, as many times as before), no runaway
 *              slug (length, repeated runs of words, file name bytes), part sizes (p50 / p95 /
 *              max, parts still over the threshold, plans where one part keeps > 80%).
 *              The stand-in names parts the way a careless AI does — the note's own id plus the
 *              section heading — because that is what made slugs grow in production.
 *              `splitStress`: the same at half the threshold, for a larger sample.
 *   archive    every note with dated sections older than `keepDays`: buildArchiveTexts. Zero
 *              loss across source + archive note, share moved.
 *   structure  star-audit's rules over all notes; every mechanical fix is built and checked: it
 *              may add lines, never drop one.
 *   state      what the copy looks like today: notes over the threshold, slug lengths, part-of-
 *              part chains.
 *   log        (optional, `dataDir`) the production event logs, as rates: how many maintenance
 *              attempts failed, and how many of those failures were the SAME note failing the
 *              same way again (work, and AI calls, spent for nothing).
 */
const fs = require("fs");
const path = require("path");
const engine = require("../split-engine");
const autoSplit = require("../auto-split");
const archive = require("../auto-archive");
const audit = require("../star-audit");
const { createMemoryServer } = require("../../memory-server/memglow-memory-server");
const { pct, mean, round } = require("./search-eval");

const RUNAWAY_SLUG_LEN = engine.MAX_SLUG_LEN;
const MAX_NAME_BYTES = 255;

/** Non-blank lines (trimEnd) of a text, counted. */
function lineCounts(text) {
  const m = new Map();
  for (const l of String(text || "").split("\n")) { const t = l.replace(/\s+$/, ""); if (!t.trim()) continue; m.set(t, (m.get(t) || 0) + 1); }
  return m;
}
/** Lines of `before` missing from `afterTexts` (as many times as before). */
function lostLines(before, afterTexts) {
  const a = lineCounts(afterTexts.join("\n"));
  let lost = 0;
  for (const [l, c] of lineCounts(before)) lost += Math.max(0, c - (a.get(l) || 0));
  return lost;
}

/** A slug that grew by repetition: too long for the engine's own cap or for a file name, or the
 * same run of 2+ words twice ("…-parts-details-parts-details-…"). */
function runawaySlug(slug) {
  const s = String(slug || "");
  if (s.length > RUNAWAY_SLUG_LEN || Buffer.byteLength(s + ".md") > MAX_NAME_BYTES) return true;
  const w = s.split("-");
  for (let n = 2; n <= 4; n++) for (let i = 0; i + 2 * n <= w.length; i++) {
    const a = w.slice(i, i + n).join("-");
    for (let j = i + n; j + n <= w.length; j++) if (w.slice(j, j + n).join("-") === a && !/^\d+(-\d+)*$/.test(a)) return true;
  }
  return false;
}

const idOf = (n) => n.slug || n.base;
const tokensOf = (n) => engine.estimateTokens(n.raw || "");
const isArchiveRel = (rel, folders) => autoSplit.underExcluded ? autoSplit.underExcluded(rel, folders) : String(rel).split("/").includes("archive");

/** The deterministic stand-in for the split AI: consecutive top-level sections packed to ~60% of
 * the threshold, each part named "<note id>-<its first heading>". null: nothing to split by. */
function standInSplitPlan(note, body, thresholdTokens) {
  // The engine's own rule (a note wrapped in one single "# Title" is split by its "##" sections;
  // what no part claims stays in the hub).
  const top = engine.topSections(engine.sectionSpans(body));
  if (top.length < 2) return null;
  const target = Math.max(200, Math.round(thresholdTokens * 0.6));
  const groups = [];
  let cur = [], curTok = 0;
  for (const s of top) {
    const t = engine.estimateTokens(body.slice(s.start, s.end));
    if (cur.length && curTok + t > target) { groups.push(cur); cur = []; curTok = 0; }
    cur.push(s); curTok += t;
  }
  if (cur.length) groups.push(cur);
  if (groups.length < 2) return null;
  return {
    parts: groups.slice(0, engine.MAX_PARTS).map((g) => ({
      slug: `${idOf(note)}-${g[0].text}`, description: g.map((s) => s.text).join(", ").slice(0, 300), hook: g[0].text, sections: g.map((s) => s.text),
    })),
    // Past MAX_PARTS groups, the rest stays in the hub (the engine keeps what no part claims).
  };
}

function evalSplit({ notes, byId, thresholdTokens, excludeFolders, indexId, verdicts }) {
  const out = { threshold: thresholdTokens, candidates: 0, blocked: 0, planned: 0, noPlan: 0, refused: 0, refusedReasons: {}, linesLost: 0, runawaySlugs: 0, maxSlugLen: 0,
    parts: 0, partTokens: { p50: null, p95: null, max: null }, partsOverThreshold: 0, lopsided: 0, hubTokensAfter: { p50: null, max: null }, tokensCovered: 0 };
  const sizes = [], hubs = [];
  const existingLower = new Set(notes.map((n) => idOf(n).toLowerCase()));
  for (const n of notes) {
    if (tokensOf(n) <= thresholdTokens) continue;
    // The worker's own test: what production never asks about is not split here either.
    const up = n.frontmatter && typeof n.frontmatter.part_of === "string" ? byId.get(n.frontmatter.part_of.trim().toLowerCase()) : null;
    const block = autoSplit.splitBlock(n, { excludeFolders, isIndex: idOf(n) === indexId, parent: up || null, parentIsIndex: !!up && idOf(up) === indexId }) || autoSplit.cutBlock(n);
    if (block) { if (!["index", "scope", "opt-out"].includes(block)) out.blocked++; continue; }
    out.candidates++;
    const body = engine.splitFM(n.raw).body || "";
    const plan = (verdicts && verdicts.split && verdicts.split[idOf(n)]) || standInSplitPlan(n, body, thresholdTokens);
    if (!plan) { out.noPlan++; continue; }
    // Same slug root as the worker: the top of the note's own part_of chain.
    let root = n;
    for (let k = 0; k < 6; k++) { const p = root.frontmatter && typeof root.frontmatter.part_of === "string" ? byId.get(root.frontmatter.part_of.trim().toLowerCase()) : null; if (!p || p === root) break; root = p; }
    const r = engine.computeSplit(body, plan, { hubId: idOf(root), existingLower, ownId: idOf(n) });
    if (!r.ok) {
      out.refused++;
      const why = String(r.errors[0] || "").replace(/"[^"]*"/g, "…").replace(/\d+/g, "N").slice(0, 60);
      out.refusedReasons[why] = (out.refusedReasons[why] || 0) + 1;
      continue;
    }
    out.planned++;
    out.linesLost += lostLines(body, [r.hubKept, ...r.parts.map((p) => p.content)]);
    const src = engine.estimateTokens(body);
    let biggest = 0;
    for (const p of r.parts) {
      const t = engine.estimateTokens(p.content);
      sizes.push(t); biggest = Math.max(biggest, t);
      if (t > thresholdTokens) out.partsOverThreshold++;
      if (runawaySlug(p.slug)) out.runawaySlugs++;
      out.maxSlugLen = Math.max(out.maxSlugLen, p.slug.length);
    }
    if (biggest > 0.8 * src) out.lopsided++;
    out.parts += r.parts.length;
    hubs.push(engine.estimateTokens(r.hubKept));
    out.tokensCovered += src;
  }
  out.partTokens = { p50: pct(sizes, 50), p95: pct(sizes, 95), max: sizes.length ? Math.max(...sizes) : null };
  out.hubTokensAfter = { p50: pct(hubs, 50), max: hubs.length ? Math.max(...hubs) : null };
  return out;
}

function evalArchive({ notes, byId, keepDays, minTokens, maxShare, excludeFolders, indexId, now, verdicts }) {
  const out = { keepDays, candidates: 0, planned: 0, refused: 0, overMaxShare: 0, tooSmall: 0, linesLost: 0, tokensMoved: 0, shareMoved: { p50: null, max: null } };
  const cutoff = engine.dateOf(now - keepDays * 86400000);
  const shares = [];
  for (const n of notes) {
    if (idOf(n) === indexId || isArchiveRel(n.rel, excludeFolders) || /-archive$/.test(idOf(n))) continue;
    const body = engine.splitFM(n.raw).body || "";
    const heads = archive.outline(body);
    if (!heads.length || archive.oldSectionsTotal(heads, cutoff) < minTokens) continue;
    out.candidates++;
    const top = new Set(engine.topSections(heads));
    // Stand-in verdict: the top-level sections dated before the cutoff are obsolete, oldest
    // first, as many as fit under maxShare (a careful AI's choice; a recorded verdict is taken
    // as it is, and refused like the worker would if it asks for too much).
    const bodyTokens = Math.max(1, engine.estimateTokens(body));
    let indices = verdicts && verdicts.archive && verdicts.archive[idOf(n)];
    if (!indices) {
      indices = [];
      let sum = 0;
      const old = heads.map((h, i) => ({ h, i })).filter((x) => top.has(x.h) && x.h.date && x.h.date < cutoff).sort((a, b) => (a.h.date < b.h.date ? -1 : a.h.date > b.h.date ? 1 : a.i - b.i));
      for (const x of old) { if ((sum + x.h.tokens) / bodyTokens > maxShare) continue; sum += x.h.tokens; indices.push(x.i); }
      indices.sort((a, b) => a - b);
    }
    const moved = indices.reduce((s, i) => s + (heads[i] ? heads[i].tokens : 0), 0);
    if (moved < minTokens) { out.tooSmall++; continue; }
    const share = moved / bodyTokens;
    if (share > maxShare) { out.overMaxShare++; continue; } // the worker leaves such a note alone
    let built;
    try { built = archive.buildArchiveTexts({ note: n, sectionIndices: indices, existingArchive: byId.get(archive.archiveSlugFor(n).toLowerCase()) || null, now }); }
    catch { out.refused++; continue; }
    out.planned++;
    const existing = byId.get(archive.archiveSlugFor(n).toLowerCase());
    out.linesLost += lostLines(body, [built.sourceText, built.archiveText]) + (existing ? lostLines(engine.splitFM(existing.raw).body || "", [built.archiveText]) : 0);
    out.tokensMoved += moved;
    shares.push(round(share, 3));
  }
  out.shareMoved = { p50: pct(shares, 50), max: shares.length ? Math.max(...shares) : null };
  return out;
}

function evalStructure({ notes, indexId }) {
  const records = audit.recordsFrom(notes);
  const issues = audit.audit({ notes: records, indexId });
  const sum = audit.summarize(issues);
  const byId = new Map(records.map((r) => [r.id, r]));
  let built = 0, unbuildable = 0, linesLost = 0;
  for (const i of issues) {
    if (!i.fix) continue;
    let b = null;
    try { b = audit.buildFix(i.fix, byId); } catch { b = null; }
    if (!b || b.after === b.before) { unbuildable++; continue; }
    built++;
    linesLost += lostLines(b.before, [b.after]);
  }
  return { issues: sum.total, fixable: sum.fixable, needsReview: sum.needsReview, byRule: sum.byRule, fixesBuilt: built, fixesUnbuildable: unbuildable, linesLost };
}

function evalState({ notes, byId, thresholdTokens }) {
  const toks = notes.map(tokensOf);
  const slugLens = notes.map((n) => idOf(n).length);
  let maxDepth = 0, partOfPart = 0;
  for (const n of notes) {
    let d = 0, c = n;
    for (; d < 8; d++) { const p = c.frontmatter && typeof c.frontmatter.part_of === "string" ? byId.get(c.frontmatter.part_of.trim().toLowerCase()) : null; if (!p || p === c) break; c = p; }
    if (d >= 2) partOfPart++;
    maxDepth = Math.max(maxDepth, d);
  }
  return { notes: notes.length, tokens: toks.reduce((s, x) => s + x, 0), noteTokens: { p50: pct(toks, 50), p95: pct(toks, 95), max: Math.max(0, ...toks) },
    overThreshold: toks.filter((t) => t > thresholdTokens).length, slugLen: { p95: pct(slugLens, 95), max: Math.max(0, ...slugLens) },
    runawaySlugs: notes.filter((n) => runawaySlug(idOf(n))).length, partOfPart, maxPartDepth: maxDepth };
}

/** The production event logs as rates. Reads only the four *-log.json files (never a token or a
 * cache file). A "repeat" is a failure of a note that had already failed the same way before. */
function evalLogs(dataDir) {
  const out = {};
  for (const [key, file] of [["split", "auto-split-log.json"], ["archive", "auto-archive-log.json"], ["structure", "structure-log.json"], ["duplicates", "auto-duplicates-log.json"]]) {
    let events;
    try { events = JSON.parse(fs.readFileSync(path.join(dataDir, file), "utf8")).events; } catch { continue; }
    if (!Array.isArray(events)) continue;
    const kinds = {};
    let failed = 0, repeats = 0, done = 0;
    const seen = new Set();
    for (const e of events) {
      const kind = String(e.kind || "");
      kinds[kind] = (kinds[kind] || 0) + 1;
      if (/fail/.test(kind)) {
        failed++;
        const sig = e.note + "\0" + String(e.detail || "").replace(/\d+/g, "N").slice(0, 40);
        if (seen.has(sig)) repeats++; else seen.add(sig);
      } else if (kind !== "cache-reused" && kind !== "ai-call") done++;
    }
    const acted = failed + done;
    out[key] = { events: events.length, kinds, failed, failRate: acted ? round(failed / acted) : null, repeatedFailures: repeats, repeatShare: failed ? round(repeats / failed) : null };
  }
  return out;
}

/**
 * runMaintenanceEval({ root, thresholdTokens, keepDays, minTokens, maxShare, excludeFolders, includeFolders, now,
 * verdicts, dataDir }) → { split, archive, structure, state, log?, zeroLoss }.
 */
function runMaintenanceEval({ root, thresholdTokens = 5000, keepDays = archive.DEFAULTS.keepDays, minTokens = archive.DEFAULTS.minTokens, maxShare = archive.DEFAULTS.maxShare,
  excludeFolders = ["archive"], includeFolders = null, indexNote = ["MEMORY", "index"], now = Date.now(), verdicts = null, dataDir = null } = {}) {
  const srv = createMemoryServer({ root, readOnly: true, watch: false, pollMs: 0, log: () => {}, searchUsage: null });
  try {
    const indexId = audit.indexIdOf(srv.store, indexNote);
    // Same scope as the workers: the folder that holds the index note (lib/auto-split.js), minus
    // the excluded folders ("archive" at any depth, plus the caller's own list).
    const include = includeFolders || autoSplit.defaultIncludeFolders(srv.store, indexNote);
    const inScope = (n) => (!include || include.some((f) => n.rel === f || n.rel.startsWith(f + "/"))) && !n.rel.split("/").slice(0, -1).includes("archive");
    const notes = srv.store.notes().filter(inScope);
    const byId = new Map();
    for (const n of notes) if (!byId.has(idOf(n).toLowerCase())) byId.set(idOf(n).toLowerCase(), n);
    const split = evalSplit({ notes, byId, thresholdTokens, excludeFolders, indexId, verdicts });
    // The same at half the threshold: many more notes go through the engine (a memory already
    // split by production has few notes left over the real threshold), for the safety checks.
    const stress = evalSplit({ notes, byId, thresholdTokens: Math.max(100, Math.round(thresholdTokens / 2)), excludeFolders, indexId, verdicts: null });
    const arch = evalArchive({ notes, byId, keepDays, minTokens, maxShare, excludeFolders, indexId, now, verdicts });
    const structure = evalStructure({ notes, indexId });
    const state = evalState({ notes, byId, thresholdTokens });
    const linesLost = split.linesLost + stress.linesLost + arch.linesLost + structure.linesLost;
    const res = { split, splitStress: stress, archive: arch, structure, state, zeroLoss: linesLost === 0, linesLost };
    if (dataDir) res.log = evalLogs(dataDir);
    return res;
  } finally { srv.close(); }
}

module.exports = { runMaintenanceEval, evalLogs, standInSplitPlan, runawaySlug, lostLines, lineCounts };
