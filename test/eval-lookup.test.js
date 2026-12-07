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
  assert.strictEqual(lookups.length, k.n);
  // With evidence taken from one section of the note read: served in full → reachable, no extra call.
  const kb = makeEvalKb();
  try {
    const eps = readEvalSet(EPISODES).episodes.map((e) => (e.id === "fx01" ? { ...e, evidence: { n: 4, note: "project-heating-boiler", terms: ["burner", "ignite", "plumber", "f28", "not-in-the-note"].map(termHash) } } : e));
    const r = runEval({ kb: kb.root, episodes: eps, maintenance: false, env: {} });
    const row = r.lookups.find((x) => x.id === "fx01");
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
