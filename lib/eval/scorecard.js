"use strict";
/**
 * memglow eval — the scorecard: one JSON object per run, a baseline to compare it with, and the
 * verdict of the comparison.
 *
 * A change is KEPT only if no gated score is worse than the baseline by more than its tolerance.
 * GATES below is the whole policy, in one table: which scores count, which way is better, and
 * how much noise each one is allowed (`abs` on rates in [0,1] — 0.02 is 3 or 4 episodes out of
 * 170 —, `rel` on sizes and counts, `min` = an absolute slack under which a size never fails;
 * 0 = may never get worse at all). Latency is reported, not gated, by default: it measures the
 * machine as much as the code (pass { latency: true } to gate it, at a wide margin).
 */
const GATES = [
  { key: "search.hit1", better: "higher", abs: 0.02 },
  { key: "search.hit3", better: "higher", abs: 0.02 },
  { key: "search.hit10", better: "higher", abs: 0.02 },
  { key: "search.mrr", better: "higher", abs: 0.02 },
  { key: "search.miss", better: "lower", abs: 0.02 },
  { key: "search.family.hit3", better: "higher", abs: 0.02 },
  { key: "search.family.mrr", better: "higher", abs: 0.02 },
  { key: "search.multi.hit1", better: "higher", abs: 0.03 },
  { key: "search.multi.hit3", better: "higher", abs: 0.03 },
  { key: "search.multi.hit10", better: "higher", abs: 0.03 },
  { key: "search.multi.mrr", better: "higher", abs: 0.03 },
  { key: "search.usageReplay.on.mrr", better: "higher", abs: 0.02 },
  { key: "search.usageReplay.novelOn.mrr", better: "higher", abs: 0.02 },
  { key: "search.usageReplay.familyOn.mrr", better: "higher", abs: 0.02 },
  // Excerpts of the first page (search-eval.js snippetInfo): what lets the assistant pick a hit.
  { key: "search.snippets.newWords", better: "higher", abs: 0.02 },
  { key: "search.snippets.beyondTitle", better: "higher", abs: 0.02 },
  { key: "search.snippets.breadcrumb", better: "lower", abs: 0.02 },
  { key: "tokens.perResolvedLookup.mean", better: "lower", rel: 0.05, min: 20 },
  { key: "tokens.searchAnswer.mean", better: "lower", rel: 0.05, min: 10 },
  // As served through the levers (lib/eval/lookup-eval.js): an extra call counted as a turn, and
  // the answer still in what was served (0.05 on ~70 scored episodes is 3 or 4 of them).
  { key: "tokens.lookup.effective", better: "lower", rel: 0.05, min: 20 },
  { key: "tokens.lookup.reach.direct", better: "higher", abs: 0.05 },
  { key: "tokens.lookup.reach.lost", better: "lower", abs: 0 },
  // Every read of the transcripts, replayed as it was asked (a few hundred: a finer grain).
  { key: "tokens.reads.effective", better: "lower", rel: 0.05, min: 20 },
  { key: "tokens.reads.reach.direct", better: "higher", abs: 0.03 },
  { key: "tokens.reads.reach.lost", better: "lower", abs: 0 },
  { key: "tokens.sessionStart.total", better: "lower", rel: 0.03, min: 10 },
  { key: "tokens.sessionStart.toolsListServed", better: "lower", rel: 0.03, min: 10 },
  { key: "maintenance.linesLost", better: "lower", abs: 0 },
  { key: "maintenance.split.runawaySlugs", better: "lower", abs: 0 },
  { key: "maintenance.split.refused", better: "lower", abs: 0 },
  { key: "maintenance.split.partsOverThreshold", better: "lower", abs: 0 },
  { key: "maintenance.split.lopsided", better: "lower", abs: 0 },
  { key: "maintenance.split.partTokens.p95", better: "lower", rel: 0.1, min: 50 },
  { key: "maintenance.splitStress.runawaySlugs", better: "lower", abs: 0 },
  { key: "maintenance.splitStress.refused", better: "lower", abs: 0 },
  { key: "maintenance.archive.refused", better: "lower", abs: 0 },
  { key: "latency.searchMs.p50", better: "lower", rel: 2, min: 20, optional: "latency" },
  { key: "latency.searchMs.p95", better: "lower", rel: 2, min: 50, optional: "latency" },
];

const get = (o, key) => key.split(".").reduce((v, k) => (v && typeof v === "object" ? v[k] : undefined), o);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * compare(baseline, current, { tolerance?, latency? }) → { ok, rows, regressions, improvements }.
 * `tolerance` scales every allowance (1 = the table as written, 0 = any drop fails). A score
 * missing on either side is skipped (reported as "n/a"), never a failure: a baseline saved
 * before a new score existed stays usable.
 */
function compare(baseline, current, { tolerance = 1, latency = false } = {}) {
  const rows = [];
  for (const g of GATES) {
    if (g.optional === "latency" && !latency) continue;
    const b = num(get(baseline, g.key)), c = num(get(current, g.key));
    if (b == null || c == null) { rows.push({ key: g.key, base: b, now: c, delta: null, status: "n/a" }); continue; }
    const delta = c - b;
    const worse = g.better === "higher" ? -delta : delta;
    const allow = tolerance * Math.max(g.abs || 0, g.rel ? Math.max(g.rel * Math.abs(b), g.min || 0) : 0);
    const status = worse > allow + 1e-9 ? "regressed" : worse < -1e-9 ? "improved" : worse > 1e-9 ? "within tolerance" : "same";
    rows.push({ key: g.key, base: b, now: c, delta: Math.round(delta * 1e4) / 1e4, allowed: Math.round(allow * 1e4) / 1e4, status });
  }
  const regressions = rows.filter((r) => r.status === "regressed");
  return { ok: regressions.length === 0, rows, regressions, improvements: rows.filter((r) => r.status === "improved") };
}

const f = (v, d = 3) => (v == null ? "–" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(d)) : String(v));
const pc = (v) => (v == null ? "–" : (v * 100).toFixed(1) + "%");

/** The short human summary: what `memglow eval` prints. */
function summary(card, cmp = null) {
  const L = [];
  const s = card.search, t = card.tokens, l = card.latency, m = card.maintenance;
  L.push(`memglow eval — ${card.meta.version}, ${card.meta.notes} notes, ${card.meta.set || "eval set"}${card.meta.lean ? ", lean answers" : ""}`);
  if (s) {
    const un = s.unconfirmed && s.unconfirmed.n ? `, ${s.unconfirmed.n} with a label the words do not confirm: scored apart, hit@10 ${pc(s.unconfirmed.hit10)}` : "";
    L.push(`search    ${s.scored} scored episodes of ${s.episodes} (${s.stale} stale${un})`);
    L.push(`  the note used   hit@1 ${pc(s.hit1)}  hit@3 ${pc(s.hit3)}  hit@10 ${pc(s.hit10)}  MRR ${f(s.mrr)}  miss ${pc(s.miss)}`);
    if (s.family && s.family.n) L.push(`  it or its parts hit@1 ${pc(s.family.hit1)}  hit@3 ${pc(s.family.hit3)}  hit@10 ${pc(s.family.hit10)}  MRR ${f(s.family.mrr)}`);
    if (s.multi && s.multi.n) L.push(`  with phrasings  hit@1 ${pc(s.multi.hit1)}  hit@3 ${pc(s.multi.hit3)}  hit@10 ${pc(s.multi.hit10)}  MRR ${f(s.multi.mrr)}  (n=${s.multi.n}; main query alone: hit@1 ${pc(s.multi.mainOnly.hit1)}, hit@10 ${pc(s.multi.mainOnly.hit10)})`);
    if (s.hard && s.hard.n) L.push(`  hard cases      hit@10 ${pc(s.hard.hit10)} (n=${s.hard.n}: reformulated searches and reads of a note the search had not shown)`);
    const u = s.usageReplay;
    if (u && u.on && u.on.n) L.push(`  usage boost     MRR ${f(u.off.mrr)} off → ${f(u.on.mrr)} on (cap ${u.cap}); notes never read before: ${f(u.novelOff.mrr)} → ${f(u.novelOn.mrr)}`);
    if (u && u.familyOn && u.familyOn.n) L.push(`                  it or its parts: MRR ${f(u.familyOff.mrr)} off → ${f(u.familyOn.mrr)} on`);
    const sn = s.snippets;
    if (sn && sn.hits) L.push(`  excerpts        ${pc(sn.queryWords)} of the query's words shown (${pc(sn.newWords)} of those the title lacks), ${pc(sn.beyondTitle)} show a word the title does not, ${pc(sn.breadcrumb)} are the "Up: [[hub]]" line (n=${sn.hits} hits); the note used: ${pc(sn.target.queryWords)} / ${pc(sn.target.beyondTitle)} / ${pc(sn.target.breadcrumb)}` + (sn.target.evidence && sn.target.evidence.n ? `, ${pc(sn.target.evidence.hit)} hold a word the assistant then used (n=${sn.target.evidence.n})` : ""));
    const al = s.aliases;
    if (al && al.notes && al.all) L.push(`  aliases         ${al.notes} notes carry "aliases:"${al.since ? ", episodes since " + al.since : ""}; without them → with them: on those notes hit@10 ${pc(al.onAliasNotes.without.hit10)} → ${pc(al.onAliasNotes.with.hit10)} (n=${al.onAliasNotes.n}, +${al.onAliasNotes.better} −${al.onAliasNotes.worse}); on the other notes +${al.elsewhere.better} −${al.elsewhere.worse} (n=${al.elsewhere.n}); unconfirmed labels hit@10 ${pc(al.unconfirmed.without.hit10)} → ${pc(al.unconfirmed.with.hit10)} (n=${al.unconfirmed.n})`);
    const causes = Object.entries(s.notFirstCauses || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ");
    if (causes) L.push(`  not first because: ${causes}`);
  }
  if (t) {
    L.push(`tokens    per resolved lookup ≈${f(t.perResolvedLookup.mean)} (p95 ${f(t.perResolvedLookup.p95)}) = search ≈${f(t.searchAnswer.mean)} + read ≈${f(t.readNote.mean)}` + (t.observedInUsage && t.observedInUsage.n ? `; observed in real usage ≈${f(t.observedInUsage.mean)}` : ""));
    const k = t.lookup;
    if (k && k.n) L.push(`          as served (levers on) ≈${f(k.served)} = search ≈${f(k.search)} + read ≈${f(k.read)} (the note: ≈${f(k.fullNote)}); with follow-up reads ≈${f(k.toAnswer)}, ${f(k.followUps, 2)} extra call(s) per lookup, effective ≈${f(k.effective)}`);
    if (k && k.reach && k.reach.n) L.push(`          answer reachable  ${pc(k.reach.direct)} in the first read (n=${k.reach.n} lookups with evidence, coverage ${pc(k.reach.coverage)}), ${k.reach.lost} lost`);
    const rd = t.reads;
    if (rd && rd.n) L.push(`          every read (n=${rd.n}) ≈${f(rd.served)} served (the note: ≈${f(rd.fullNote)}), effective ≈${f(rd.effective)}; answer reachable ${pc(rd.reach.direct)} (n=${rd.reach.n}), ${rd.reach.lost} lost` + (rd.sections && rd.sections.n ? `; asked for a section: n=${rd.sections.n}, ${pc(rd.sections.shortened)} got less than the note, ≈${f(rd.sections.served)} served, reachable ${pc(rd.sections.reach.direct)} (n=${rd.sections.reach.n})` : ""));
    L.push(`          session start ≈${f(t.sessionStart.total)} = memory_core ${f(t.sessionStart.memoryCore)} + tools/list ${f(t.sessionStart.toolsList)}` + (t.sessionStart.toolsListFull ? ` (all ${t.sessionStart.toolsFull} tools listed: ${f(t.sessionStart.toolsListFull)})` : "") + (t.sessionStart.toolsListServed ? `; tools/list as served, levers' arguments included: ${f(t.sessionStart.toolsListServed)}` : ""));
  }
  if (l) L.push(`latency   search p50 ${f(l.searchMs.p50, 1)} ms, p95 ${f(l.searchMs.p95, 1)} ms; start ${f(l.loadMs)} ms` + (l.searchCpuMs ? `; in CPU time: search p50 ${f(l.searchCpuMs.p50, 1)} ms, p95 ${f(l.searchCpuMs.p95, 1)} ms, max ${f(l.searchCpuMs.max, 1)} ms; start ${f(l.loadCpuMs)} ms` : ""));
  if (m) {
    L.push(`maintenance (dry-run, no AI)  zero loss: ${m.zeroLoss ? "yes" : "NO — " + m.linesLost + " line(s) lost"}`);
    L.push(`  split     ${m.split.candidates} notes over ${m.split.threshold} tokens: ${m.split.planned} planned, ${m.split.noPlan} without a usable plan, ${m.split.refused} refused; ${m.split.parts} parts, tokens p50 ${f(m.split.partTokens.p50)} p95 ${f(m.split.partTokens.p95)} max ${f(m.split.partTokens.max)}; ${m.split.partsOverThreshold} still too big, ${m.split.lopsided} lopsided, ${m.split.runawaySlugs} runaway slugs (longest ${m.split.maxSlugLen})`);
    if (m.splitStress) L.push(`  split ×2  at ${m.splitStress.threshold} tokens: ${m.splitStress.candidates} notes, ${m.splitStress.planned} planned, ${m.splitStress.refused} refused, ${m.splitStress.parts} parts (p95 ${f(m.splitStress.partTokens.p95)}), ${m.splitStress.runawaySlugs} runaway slugs`);
    L.push(`  archive   ${m.archive.candidates} notes with old dated sections: ${m.archive.planned} planned, ${m.archive.overMaxShare + (m.archive.tooSmall || 0)} left alone, ${m.archive.refused} refused; ≈${m.archive.tokensMoved} tokens would move`);
    L.push(`  structure ${m.structure.issues} issues (${m.structure.fixable} mechanical, ${m.structure.needsReview} to review); ${m.structure.fixesBuilt} fixes built, ${m.structure.fixesUnbuildable} unbuildable`);
    L.push(`  today     ${m.state.overThreshold} notes over the threshold, ${m.state.runawaySlugs} runaway slugs (longest ${m.state.slugLen.max}), ${m.state.partOfPart} parts of parts`);
    if (m.log) for (const [k, v] of Object.entries(m.log)) L.push(`  log ${k.padEnd(10)} ${v.events} events, ${v.failed} failed (${pc(v.failRate)} of attempts), ${v.repeatedFailures} of them the same note failing the same way again`);
  }
  if (cmp) {
    L.push("");
    L.push(`against the baseline${card.meta.baseline ? " (" + card.meta.baseline + ")" : ""}: ${cmp.ok ? "no regression" : cmp.regressions.length + " REGRESSION(S)"}, ${cmp.improvements.length} improved`);
    for (const r of cmp.rows) if (r.status === "regressed" || r.status === "improved" || r.status === "within tolerance") L.push(`  ${r.status === "regressed" ? "✗" : r.status === "improved" ? "✓" : "~"} ${r.key.padEnd(38)} ${f(r.base)} → ${f(r.now)}  (${r.delta > 0 ? "+" : ""}${f(r.delta)}; ${r.status})`);
  }
  return L.join("\n");
}

module.exports = { GATES, compare, summary, get };
