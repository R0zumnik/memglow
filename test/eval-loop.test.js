"use strict";
// `memglow eval` (lib/eval/*, docs/EVAL.md): the eval set built from transcripts, the scorecard,
// and — the point of the whole thing — the REGRESSION GATE: the eval run on the repository's
// synthetic fixture must not score worse than test/fixtures/eval/baseline.json.
//
// A failure of "regression gate" below means a change made search, token cost or maintenance
// safety measurably worse on the fixture. Fix the change; or, if the drop is the accepted price
// of a gain measured elsewhere (docs/EVAL.md, "keep or revert"), re-save the baseline on purpose:
//   node test/fixtures/eval-kb.js --save-baseline
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { episodesOfCalls, extract, hitsOf, slugOf, readEvalSet, writeEvalSet } = require("../lib/eval/extract");
const { compare, summary, GATES } = require("../lib/eval/scorecard");
const { runawaySlug, lostLines, standInSplitPlan } = require("../lib/eval/maintenance-eval");
const { rankMetrics, labelConfirmed, overlapOf } = require("../lib/eval/search-eval");
const evalCli = require("../lib/eval");
const { makeEvalKb, runFixtureEval, EPISODES, BASELINE, NOW, THRESHOLD } = require("./fixtures/eval-kb");

const answer = (...slugs) => "# Search Results: q\n*project: main*\n\n" + slugs.map((s) => `### ${s}\n- permalink: main/memory/x/${s}\n- score: 1.0000\n- match: …`).join("\n\n") + "\n\n---\n*n results*";
let clock = Date.parse("2026-05-01T10:00:00Z");
const call = (tool, input, text, extra = {}) => ({ tool, input, t: (clock += 20000), msg: extra.msg || "m" + clock, text: text === undefined ? "ok" : text, isError: !!extra.isError });

test("eval set: a search followed by a read of a listed note is a 'clicked' episode, with the rank it had", () => {
  const eps = episodesOfCalls([
    call("search_notes", { query: "boiler error", page_size: 5, memglow_queries: ["burner reset"] }, answer("heating-hub", "heating-boiler")),
    call("read_note", { identifier: "main/memory/x/heating-boiler" }, "x".repeat(400)),
  ], { session: "s" });
  assert.strictEqual(eps.length, 1);
  const e = eps[0];
  assert.strictEqual(e.label, "clicked");
  assert.deepStrictEqual(e.positives, ["heating-boiler"]);
  assert.strictEqual(e.prod.rank, 2);
  assert.strictEqual(e.prod.readTokens, 100);
  assert.deepStrictEqual(e.args, { page_size: 5 });
  assert.deepStrictEqual(e.phrasings, ["burner reset"]);
  assert.ok(!("text" in e) && !JSON.stringify(e).includes("Search Results"), "no tool answer is kept");
});

test("eval set: negative signals — a read of a note the search had not shown ('blind'), a reformulated search, and nothing usable ('none')", () => {
  const eps = episodesOfCalls([
    call("search_notes", { query: "apple pie" }, answer("garden", "router")),
    call("read_note", { identifier: "recettes-cuisine" }),
    call("search_notes", { query: "kitchen works" }, answer("router")),
    call("search_notes", { query: "renovation journal kitchen" }, answer("renovation-journal")),
    call("read_note", { identifier: "memory://renovation-journal" }),
    call("search_notes", { query: "old shed" }, answer("garden")),
    call("write_note", { title: "new", content: "x", directory: "memory" }),
    call("search_notes", { query: "broken" }, 'MCP server "memglow" returned a malformed result', { isError: true }),
  ], { session: "s" });
  assert.deepStrictEqual(eps.map((e) => e.label), ["blind", "reformulated", "clicked", "none", "none"]);
  assert.deepStrictEqual(eps[0].positives, ["recettes-cuisine"]);
  assert.deepStrictEqual(eps[1].positives, ["renovation-journal"], "the first phrasing inherits the note finally read");
  assert.strictEqual(eps[1].prod.rank, 0);
  assert.strictEqual(eps[4].prod.error, true);
});

test("eval set: parallel searches of one turn are not each other's reformulation, and a read explained by a sibling search is not held against the other", () => {
  const eps = episodesOfCalls([
    call("search_notes", { query: "boiler" }, answer("heating-boiler"), { msg: "turn1" }),
    call("search_notes", { query: "router" }, answer("network-router"), { msg: "turn1" }),
    call("read_note", { identifier: "heating-boiler" }),
    call("read_note", { identifier: "network-router" }),
  ], { session: "s" });
  assert.deepStrictEqual(eps.map((e) => [e.label, e.positives[0]]), [["clicked", "heating-boiler"], ["clicked", "network-router"]]);
});

test("eval set: an edit counts only when the note was in the answer; a later call outside the time window does not count", () => {
  const eps = episodesOfCalls([
    call("search_notes", { query: "boiler" }, answer("heating-boiler")),
    call("edit_note", { identifier: "session-journal", operation: "append", content: "x" }),
    call("search_notes", { query: "router" }, answer("network-router")),
    call("edit_note", { identifier: "network-router", operation: "append", content: "x" }),
    call("search_notes", { query: "solar" }, answer("solar-panels")),
    { ...call("read_note", { identifier: "solar-panels" }), t: clock + 3600000 },
  ], { session: "s" });
  assert.deepStrictEqual(eps.map((e) => e.label), ["none", "clicked", "none"]);
  assert.strictEqual(eps[1].via, "edit");
});

test("eval set: extract() reads transcript files, masks nothing it should keep, writes a private file, and round-trips", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-eval-tr-"));
  try {
    const line = (content, ts) => JSON.stringify({ timestamp: ts, message: { id: "m" + ts, content } });
    fs.mkdirSync(path.join(dir, "proj", "sub"), { recursive: true });
    fs.writeFileSync(path.join(dir, "proj", "sub", "a.jsonl"), [
      line([{ type: "tool_use", id: "t1", name: "mcp__memglow__search_notes", input: { query: "rain sensor" } }], "2026-05-02T08:00:00Z"),
      line([{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: JSON.stringify({ result: answer("garden-irrigation") }) }] }], "2026-05-02T08:00:01Z"),
      line([{ type: "tool_use", id: "t2", name: "mcp__memglow__read_note", input: { identifier: "garden-irrigation" } }], "2026-05-02T08:00:05Z"),
      line([{ type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "note body that must never be stored" }] }], "2026-05-02T08:00:06Z"),
      "not json",
    ].join("\n"));
    const r = extract({ dirs: [dir] });
    assert.strictEqual(r.stats.episodes, 1);
    assert.strictEqual(r.episodes[0].label, "clicked");
    const out = path.join(dir, "set", "episodes.jsonl");
    writeEvalSet(out, r);
    const raw = fs.readFileSync(out, "utf8");
    assert.ok(!raw.includes("never be stored"), "note bodies stay out of the eval set");
    assert.strictEqual(fs.statSync(out).mode & 0o077, 0, "private file");
    assert.deepStrictEqual(readEvalSet(out).episodes, r.episodes);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.strictEqual(slugOf("memory://a/b/My-Note.md#Section"), "My-Note");
  assert.deepStrictEqual(hitsOf(answer("a", "b", "a")), ["a", "b"]);
});

test("scorecard maths: rank metrics, the zero-loss counter, the runaway-slug detector, the stand-in split plan", () => {
  assert.deepStrictEqual(rankMetrics([1, 2, 0, 11]), { n: 4, hit1: 0.25, hit3: 0.5, hit10: 0.5, mrr: 0.375, miss: 0.5 });
  assert.strictEqual(lostLines("a\nb\nb\n\n", ["a\nb", "b"]), 0);
  assert.strictEqual(lostLines("a\nb\nb", ["a\nb"]), 1, "a line that was there twice must still be there twice");
  assert.ok(runawaySlug("loan-2026-parts-details-parts-details-contents"));
  assert.ok(runawaySlug("x".repeat(101)));
  assert.ok(!runawaySlug("project-heating-boiler-early-tuning-2026-10-09"));
  const body = "# Title\n\nintro\n\n## A\n" + "a line\n".repeat(60) + "\n## B\n" + "b line\n".repeat(60);
  const plan = standInSplitPlan({ slug: "note" }, body, 150);
  assert.deepStrictEqual(plan.parts.map((p) => p.sections), [["A"], ["B"]], "a note wrapped in one # title is split by its ## sections");
  assert.strictEqual(standInSplitPlan({ slug: "note" }, "no heading at all", 150), null);
});

test("gate policy: a drop beyond the tolerance is a regression, a drop within it is not, a missing score never fails", () => {
  const base = { search: { hit1: 0.5, hit3: 0.7, hit10: 0.9, mrr: 0.6, miss: 0.1 }, tokens: { perResolvedLookup: { mean: 1000 }, sessionStart: { total: 2500 } }, maintenance: { linesLost: 0, split: { runawaySlugs: 0 } } };
  const clone = (f) => { const c = JSON.parse(JSON.stringify(base)); f(c); return c; };
  assert.ok(compare(base, base).ok);
  assert.ok(compare(base, clone((c) => { c.search.hit3 = 0.69; })).ok, "one point: noise");
  const worse = compare(base, clone((c) => { c.search.hit3 = 0.6; }));
  assert.ok(!worse.ok);
  assert.deepStrictEqual(worse.regressions.map((r) => r.key), ["search.hit3"]);
  assert.ok(!compare(base, clone((c) => { c.search.hit3 = 0.69; }), { tolerance: 0 }).ok, "tolerance 0: any drop fails");
  assert.ok(!compare(base, clone((c) => { c.tokens.perResolvedLookup.mean = 1100; })).ok, "+10% tokens per lookup");
  assert.ok(compare(base, clone((c) => { c.tokens.perResolvedLookup.mean = 1030; })).ok);
  assert.ok(!compare(base, clone((c) => { c.maintenance.linesLost = 1; })).ok, "one lost line is never tolerated");
  assert.ok(!compare(base, clone((c) => { c.maintenance.split.runawaySlugs = 1; })).ok);
  const better = compare(base, clone((c) => { c.search.mrr = 0.7; c.search.miss = 0.05; }));
  assert.ok(better.ok);
  assert.deepStrictEqual(better.improvements.map((r) => r.key), ["search.mrr", "search.miss"]);
  assert.ok(compare({}, base).ok, "nothing to compare with: nothing fails");
  assert.ok(GATES.every((g) => g.better === "higher" || g.better === "lower"));
});

test("label rule: a plain click is always scored; a guess, or a click through phrasings, needs more than half of the query's words in the note", () => {
  const note = new Set(["boiler", "flow", "temperature", "heating"]);
  assert.strictEqual(overlapOf("boiler flow temperature", note), 1);
  assert.strictEqual(overlapOf("boiler garden", note), 0.5);
  assert.strictEqual(overlapOf("", note), 0);
  assert.strictEqual(labelConfirmed({ label: "clicked", phrasings: [] }, 0), true, "that query's own page showed the note");
  assert.strictEqual(labelConfirmed({ label: "clicked", phrasings: ["other words"] }, 0.5), false, "the click may be owed to the other phrasing");
  assert.strictEqual(labelConfirmed({ label: "clicked", phrasings: ["other words"] }, 0.67), true);
  assert.strictEqual(labelConfirmed({ label: "blind" }, 0.5), false, "half is not most");
  assert.strictEqual(labelConfirmed({ label: "blind" }, 0.6), true);
  assert.strictEqual(labelConfirmed({ label: "reformulated", phrasings: [] }, 0.2), false);
});

// ---- the regression gate ----

let fixtureRun = null;
const fixture = () => fixtureRun || (fixtureRun = runFixtureEval());

test("REGRESSION GATE: the eval on the repository fixture does not score below the saved baseline", () => {
  const { card } = fixture();
  const baseline = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
  const cmp = compare(baseline, card);
  assert.ok(cmp.ok, "scores dropped below test/fixtures/eval/baseline.json:\n" + cmp.regressions.map((r) => `  ${r.key}: ${r.base} → ${r.now} (allowed ${r.allowed})`).join("\n") + "\n\n" + summary(card, cmp));
  // The gate must be looking at real numbers, not at a scorecard that lost its fields.
  const gated = cmp.rows.filter((r) => r.status !== "n/a").map((r) => r.key);
  for (const k of ["search.hit1", "search.hit3", "search.mrr", "search.miss", "search.family.mrr", "search.multi.hit3", "search.usageReplay.on.mrr", "tokens.perResolvedLookup.mean", "tokens.sessionStart.total", "maintenance.linesLost", "maintenance.split.runawaySlugs", "maintenance.split.partTokens.p95"]) assert.ok(gated.includes(k), k + " is gated");
});

test("fixture scorecard: absolute floors that hold whatever the baseline says", () => {
  const { card, details } = fixture();
  // 26 episodes: one unlabelled, one whose label the words do not confirm (a blind read of a
  // French note after an English query), 24 scored.
  assert.strictEqual(card.search.scored, 24);
  assert.strictEqual(card.search.unconfirmed.n, 1);
  assert.strictEqual(card.search.hard.n, 2, "the two other hard cases are confirmed by their words");
  assert.strictEqual(card.search.stale, 0);
  assert.ok(card.search.hit3 >= 0.8 && card.search.mrr >= 0.8, "search on the fixture");
  assert.ok(card.search.multi.n >= 8 && card.search.multi.hit10 >= card.search.multi.mainOnly.hit10, "extra phrasings never lose a note the main query found");
  assert.strictEqual(card.maintenance.zeroLoss, true);
  assert.strictEqual(card.maintenance.linesLost, 0);
  assert.strictEqual(card.maintenance.split.candidates, 1);
  assert.strictEqual(card.maintenance.split.planned, 1);
  assert.strictEqual(card.maintenance.split.runawaySlugs, 0);
  assert.strictEqual(card.maintenance.split.partsOverThreshold, 0);
  assert.ok(card.maintenance.split.partTokens.max <= THRESHOLD);
  assert.strictEqual(card.maintenance.archive.planned, 1);
  assert.ok(card.maintenance.archive.shareMoved.max <= 0.7);
  assert.strictEqual(card.maintenance.state.runawaySlugs, 0);
  assert.ok(card.tokens.sessionStart.toolsList < card.tokens.sessionStart.toolsListFull);
  assert.ok(card.latency.searchMs.p50 >= 0);
  assert.strictEqual(details.length, 25);
  const miss = details.find((d) => d.query === "apple pie recipe");
  assert.strictEqual(miss.rank, 0, "an English query over a French note: the fixture's own known miss");
  assert.strictEqual(miss.why.cause, "vocabulary");
  assert.ok(miss.unconfirmed === true && miss.overlap === 0, "…which no score counts: nothing ties that read to that query");
  assert.strictEqual(card.search.miss, 0);
  assert.ok(details.filter((d) => !d.unconfirmed).every((d) => d.label === "clicked" || d.overlap > 0.5));
  assert.ok(!JSON.stringify(card).includes("apple pie"), "the scorecard itself carries no query text");
});

test("memglow eval CLI: prints the summary, exits 0 against its own baseline and 1 against a better one, saves a baseline, never writes into the notes", () => {
  const kb = makeEvalKb();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-eval-cli-"));
  const before = fs.readdirSync(kb.root, { recursive: true }).sort().join("\n");
  try {
    const lines = [];
    const io = { out: (s) => lines.push(s), err: (s) => lines.push(s), env: { MEMGLOW_EVAL_DIR: tmp } };
    const common = ["--kb", kb.root, "--set", EPISODES, "--threshold-tokens", String(THRESHOLD), "--now", new Date(NOW).toISOString()];
    const saved = path.join(tmp, "base.json");
    assert.strictEqual(evalCli.main([...common, "--save-baseline", saved, "--out", path.join(tmp, "card.json"), "--details", path.join(tmp, "details.json")], io), 0);
    assert.match(lines.join("\n"), /search +24 scored episodes of 26 \(0 stale, 1 with a label the words do not confirm/);
    assert.match(lines.join("\n"), /zero loss: yes/);
    assert.ok(JSON.parse(fs.readFileSync(path.join(tmp, "card.json"), "utf8")).meta.memglow_scorecard);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(tmp, "details.json"), "utf8")).length, 25);
    lines.length = 0;
    assert.strictEqual(evalCli.main([...common, "--baseline", saved], io), 0);
    assert.match(lines.join("\n"), /against the baseline .*: no regression/);
    const doctored = JSON.parse(fs.readFileSync(saved, "utf8"));
    doctored.search.hit3 = 1; doctored.search.mrr = 1; doctored.tokens.perResolvedLookup.mean = 100;
    fs.writeFileSync(saved, JSON.stringify(doctored));
    lines.length = 0;
    assert.strictEqual(evalCli.main([...common, "--baseline", saved, "--json"], io), 1);
    const card = JSON.parse(lines.join("\n"));
    assert.deepStrictEqual(card.comparison.regressions.map((r) => r.key).sort(), ["search.hit3", "search.mrr", "tokens.perResolvedLookup.mean"]);
    assert.strictEqual(evalCli.main(["--set", EPISODES], io), 2, "--kb is required");
    assert.strictEqual(evalCli.main(["--kb", kb.root, "--set", path.join(tmp, "nope.jsonl")], io), 2);
    assert.strictEqual(fs.readdirSync(kb.root, { recursive: true }).sort().join("\n"), before, "the notes folder is untouched");
  } finally { kb.cleanup(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("excerpt measure: what a served '- match:' line tells, against the query and the title", () => {
  const { servedHits, snippetInfo } = require("../lib/eval/search-eval");
  const text = ["# Search Results", "", "### permalink: main/memory/heating-project-valves", "- match: Up: [[heating-project]] — split on 2026-11-30: valves.", "",
    "### Boiler", "- permalink: main/memory/heating-project-boiler", "- match: The burner was recalibrated in March.", "", "---", "*2 results*"].join("\n");
  const hits = servedHits(text);
  assert.deepStrictEqual(hits.map((h) => h.id), ["heating-project-valves", "heating-project-boiler"]);
  const note = (slug, body) => ({ title: slug, slug, body });
  const a = snippetInfo("heating project recalibrated", note("heating-project-valves", "valves recalibrated"), hits[0].match);
  assert.deepStrictEqual([a.breadcrumb, a.beyond, a.could, a.newShown, a.newCould], [true, false, true, 0, 1], "the breadcrumb shows the hub's name only");
  const b = snippetInfo("heating project recalibrated", note("heating-project-boiler", "The burner was recalibrated in March."), hits[1].match);
  assert.deepStrictEqual([b.breadcrumb, b.beyond, b.newShown, b.newCould], [false, true, 1, 1]);
  assert.ok(Math.abs(a.queryWords - 2 / 3) < 1e-9 && Math.abs(b.queryWords - 1 / 3) < 1e-9);
});

// Engine loop, round 5: what the `aliases:` frontmatter key is worth, measured by taking it away.
test("alias measure: the same engine with and without the notes' aliases — gains on the notes that carry them, losses elsewhere, nothing written", () => {
  const { aliasReplay } = require("../lib/eval/search-eval");
  const { createMemoryServer } = require("../memory-server/memglow-memory-server");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-eval-aliases-"));
  const note = (title, fm, body) => ["---", `title: ${title}`, ...fm, "---", "", body, ""].join("\n");
  const files = {
    "memory/car-gate.md": note("car-gate", ["aliases: [portail, barrier]"], "The motor of the gate in front of the house, and its remote."),
    "memory/garden-shed.md": note("garden-shed", ["aliases: [boiler]"], "Tools, the mower and the paint."),
    "memory/heating.md": note("heating", [], "The boiler and its burner: pressure, reset, yearly service."),
    "memory/router.md": note("router", [], "Ports, the firewall and the guest network."),
  };
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
  const before = Object.fromEntries(Object.keys(files).map((rel) => [rel, fs.readFileSync(path.join(root, rel), "utf8")]));
  const srv = createMemoryServer({ root, readOnly: true, watch: false, pollMs: 0, log: () => {} });
  try {
    const ep = (id, query, positive, t) => ({ id, query, label: "blind", positives: [positive], t });
    const episodes = [
      ep("old", "portail", "car-gate", Date.parse("2026-01-01")), // before the aliases were written
      ep("gain", "portail", "car-gate", Date.parse("2026-03-01")), // found only through the alias
      ep("loss", "boiler", "heating", Date.parse("2026-03-02")), // the shed's borrowed word takes a place
      ep("same", "firewall ports", "router", Date.parse("2026-03-03")),
      { id: "none", query: "anything", label: "none", positives: [], t: Date.parse("2026-03-04") },
    ];
    const r = aliasReplay({ store: srv.store, episodes, unconfirmed: new Set(["gain"]), since: Date.parse("2026-02-01") });
    assert.strictEqual(r.notes, 2);
    assert.strictEqual(r.since, "2026-02-01");
    assert.strictEqual(r.all.n, 3, "the episode before `since` and the unlabelled one are left out");
    const row = (id) => r.rows.find((x) => x.id === id);
    assert.deepStrictEqual([row("gain").without, row("gain").with], [0, 1], "found through the alias only");
    assert.strictEqual(row("loss").without, 1);
    assert.ok(row("loss").with >= 1, "still found: the note holds the word itself");
    assert.deepStrictEqual([row("same").without, row("same").with], [1, 1]);
    assert.deepStrictEqual([r.onAliasNotes.n, r.onAliasNotes.better, r.onAliasNotes.worse], [1, 1, 0]);
    assert.strictEqual(r.onAliasNotes.without.hit10, 0);
    assert.strictEqual(r.onAliasNotes.with.hit10, 1);
    assert.strictEqual(r.elsewhere.n, 2);
    assert.strictEqual(r.elsewhere.better, 0);
    assert.deepStrictEqual([r.unconfirmed.n, r.unconfirmed.without.hit10, r.unconfirmed.with.hit10], [1, 0, 1]);
    // The live engine still sees the aliases, and no file changed.
    assert.match(srv.tools.call("search_notes", { query: "portail" }).content[0].text, /car-gate/);
    for (const rel of Object.keys(files)) assert.strictEqual(fs.readFileSync(path.join(root, rel), "utf8"), before[rel]);
    // No note carries aliases: nothing to measure, and the block says so.
    assert.deepStrictEqual(aliasReplay({ store: { notes: () => srv.store.notes().filter((n) => !/gate|shed/.test(n.rel)), version: () => 1, project: "main" }, episodes }), { notes: 0, since: null });
  } finally { srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
