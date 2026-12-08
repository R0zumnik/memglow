"use strict";
// `memglow eval`, the lookup block (lib/eval/lookup-eval.js, docs/EVAL.md): lookups replayed
// through the levers, and "answer still reachable" — the evidence a transcript leaves of what a
// read was for (lib/eval/extract.js evidenceOf), looked for in what is served today.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { extract, termHash, writeEvalSet } = require("../lib/eval/extract");
const { summarize, TURN_TOKENS } = require("../lib/eval/lookup-eval");
const { runFixtureEval, makeEvalKb, EPISODES } = require("./fixtures/eval-kb");
const { runEval } = require("../lib/eval");
const { readEvalSet } = require("../lib/eval/extract");

const answer = (...slugs) => "# Search Results: q\n\n" + slugs.map((s) => `### ${s}\n- permalink: main/memory/x/${s}`).join("\n\n") + "\n\n---\n*n results*";

test("evidence: the words of the note read that the assistant wrote next and that were nowhere before the search, as hashes only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-eval-ev-"));
  try {
    let n = 0;
    const line = (role, content) => JSON.stringify({ timestamp: new Date(Date.parse("2026-05-02T08:00:00Z") + 1000 * n++).toISOString(), message: { id: "m" + n, role, content } });
    fs.writeFileSync(path.join(dir, "a.jsonl"), [
      line("user", "the boiler shows an error, what does the plumber say about it?"),
      line("assistant", [{ type: "tool_use", id: "t1", name: "mcp__memglow__search_notes", input: { query: "boiler error" } }]),
      line("user", [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: answer("heating-boiler") }] }]),
      line("assistant", [{ type: "tool_use", id: "t2", name: "mcp__memglow__read_note", input: { identifier: "heating-boiler" } }]),
      line("user", [{ type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "## Error codes\nF28 means the burner failed to ignite: reset once, then call the plumber.\n\n## Schedule\nThe weekly timetable starts at dawn." }] }]),
      line("assistant", [{ type: "text", text: "F28: the burner did not ignite. Reset it once." }]),
    ].join("\n"));
    const r = extract({ dirs: [dir] });
    const e = r.episodes[0];
    assert.strictEqual(e.label, "clicked");
    const has = (w) => e.evidence.terms.includes(termHash(w));
    assert.ok(has("burner") && has("ignite") && has("reset") && has("f28"), "what the assistant took from the note");
    assert.ok(!has("plumber") && !has("boiler"), "already in the question or the query: proves nothing");
    assert.ok(!has("timetable") && !has("dawn"), "in the note, never used");
    assert.strictEqual(e.evidence.note, "heating-boiler");
    const out = path.join(dir, "set.jsonl");
    writeEvalSet(out, r);
    const raw = fs.readFileSync(out, "utf8");
    assert.ok(!/burner|ignite|timetable/.test(raw), "no word of the note in the eval set");
    assert.strictEqual(extract({ dirs: [dir], evidence: false }).episodes[0].evidence, undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("lookup block: every resolved lookup is sized through the levers; an episode with evidence is scored reachable when the served text holds it", () => {
  const { card, lookups } = runFixtureEval();
  const k = card.tokens.lookup;
  assert.strictEqual(k.n, card.tokens.perResolvedLookup.n);
  assert.ok(k.served > 0 && k.served <= card.tokens.perResolvedLookup.mean + 60, "the levers never make a lookup dearer than a plain search + read (a size warning apart)");
  assert.strictEqual(k.reach.n, 0, "the committed fixture set carries no evidence: nothing is scored");
  assert.strictEqual(lookups.lookups.length, k.n);
  // With evidence taken from one section of the note read: served in full → reachable, no extra call.
  const kb = makeEvalKb();
  try {
    const eps = readEvalSet(EPISODES).episodes.map((e) => (e.id === "fx01" ? { ...e, evidence: { n: 4, note: "project-heating-boiler", terms: ["burner", "ignite", "plumber", "f28", "not-in-the-note"].map(termHash) } } : e));
    const r = runEval({ kb: kb.root, episodes: eps, maintenance: false, env: {} });
    const row = r.lookups.lookups.find((x) => x.id === "fx01");
    assert.strictEqual(row.evidence, 4, "a term the note no longer holds is not asked of any answer");
    assert.deepStrictEqual([row.coverage, row.direct, row.followUps, row.lost], [1, true, 0, false]);
    assert.strictEqual(r.card.tokens.lookup.reach.direct, 1);
  } finally { kb.cleanup(); }
});

test("lookup block: an extra call is priced as a turn; the summary averages what it is given", () => {
  const s = summarize([
    { search: 100, read: 300, full: 900, served: 400, toAnswer: 400, effective: 400, followUps: 0, evidence: 4, coverage: 1, direct: true, lost: false },
    { search: 100, read: 100, full: 900, served: 200, toAnswer: 500, effective: 500 + TURN_TOKENS, followUps: 1, evidence: 5, coverage: 0.2, direct: false, lost: false },
    { search: 100, read: 100, full: 100, served: 200, toAnswer: 200, effective: 200, followUps: 0 },
  ]);
  assert.strictEqual(s.n, 3);
  assert.strictEqual(s.reach.n, 2);
  assert.strictEqual(s.reach.direct, 0.5);
  assert.strictEqual(s.reach.lost, 0);
  assert.strictEqual(s.followUps, 0.333);
  assert.strictEqual(s.effective, Math.round((400 + 500 + TURN_TOKENS + 200) / 3));
});

test("reads: every read of a transcript is kept, with what it asked for and what it was for", () => {
  const { readsOfCalls } = require("../lib/eval/extract");
  const stream = [{ said: "", seen: "where is the valve?" }, { said: "{}", seen: "" }, { said: "", seen: "note" }, { said: "The floor circuit valve opens at 35 degrees.", seen: "" }];
  const calls = [
    { tool: "read_note", input: { identifier: "main/memory/home/heating-boiler", memglow_section: "Flow temperature" }, t: 1, text: "memglow: section 2/3 of \"heating-boiler\" (≈20 of ≈60 tokens).\n## Flow temperature\nThe mixing valve of the floor circuit opens at 35 degrees.", isError: false, at: 1, resultAt: 2 },
    { tool: "read_note", input: { identifier: "gone" }, t: 2, text: "Error", isError: true, at: 1, resultAt: 2 },
    { tool: "search_notes", input: { query: "x" }, t: 3, text: "", isError: false, at: 1, resultAt: 2 },
  ];
  const reads = readsOfCalls(calls, { session: "s", stream });
  assert.strictEqual(reads.length, 1, "failed calls and other tools are not reads");
  const r = reads[0];
  assert.deepStrictEqual([r.kind, r.note, r.section, r.prod.section], ["read", "heating-boiler", "Flow temperature", true]);
  assert.ok(r.evidence.terms.includes(termHash("circuit")) && r.evidence.terms.includes(termHash("degree")));
  assert.ok(!r.evidence.terms.includes(termHash("valve")), "asked about before the read");
  assert.ok(!r.evidence.terms.includes(termHash("temperature")), "the section asked for proves nothing");
});

test("reads block: a read is replayed as it was asked; evidence outside the section served costs a follow-up call, priced as a turn", () => {
  const kb = makeEvalKb();
  try {
    const ev = (...w) => ({ n: w.length, terms: w.map(termHash) });
    const reads = [
      { kind: "read", id: "r1", session: "s1", t: 1, note: "project-heating-boiler", evidence: ev("burner", "ignite", "plumber", "mixing") },
      { kind: "read", id: "r2", session: "s1", t: 2, note: "project-heating-boiler", section: "Error codes", evidence: ev("burner", "ignite", "plumber") },
      { kind: "read", id: "r3", session: "s2", t: 3, note: "project-heating-boiler", section: "Error codes", evidence: ev("mixing", "valve", "circuit", "capped") },
      { kind: "read", id: "r4", session: "s2", t: 4, note: "a-note-deleted-since" },
    ];
    const r = runEval({ kb: kb.root, episodes: [], reads, maintenance: false, env: {} });
    const k = r.card.tokens.reads;
    assert.strictEqual(k.n, 3);
    assert.strictEqual(k.stale, 1);
    const [r1, r2, r3] = r.lookups.reads;
    assert.deepStrictEqual([r1.direct, r1.followUps], [true, 0]);
    assert.ok(r2.shortened && r2.read < r1.read, "the section asked for, not the note");
    assert.deepStrictEqual([r2.direct, r2.followUps], [true, 0]);
    assert.deepStrictEqual([r3.direct, r3.followUps, r3.lost], [false, 1, false], "the whole note was asked for next, and it held the answer");
    assert.strictEqual(r3.effective, r3.toAnswer + TURN_TOKENS);
    assert.deepStrictEqual([k.sections.n, k.sections.shortened, k.sections.reach.direct], [2, 1, 0.5]);
    assert.strictEqual(k.reach.lost, 0);
    assert.ok(r.card.tokens.sessionStart.toolsListServed > r.card.tokens.sessionStart.toolsList, "the levers add their arguments to the schemas");
  } finally { kb.cleanup(); }
});

test("lean answers are measured as the model receives them: no JSON-encoded copy, so fewer tokens for the same lookups", () => {
  const kb = makeEvalKb();
  try {
    const episodes = readEvalSet(EPISODES).episodes;
    const a = runEval({ kb: kb.root, episodes, maintenance: false, env: {} }).card.tokens;
    const b = runEval({ kb: kb.root, episodes, maintenance: false, env: {}, lean: true }).card.tokens;
    assert.ok(b.lookup.served < a.lookup.served);
    assert.ok(b.sessionStart.toolsList < a.sessionStart.toolsList);
  } finally { kb.cleanup(); }
});
