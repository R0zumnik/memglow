"use strict";
// "Tidy into hub and spoke" (lib/hub-spoke.js detection, lib/assistant/tidy.js fixes), end to end
// through the same job machinery as split/regroup/archive: propose → diff → confirm → apply →
// Undo. The AI is ALWAYS the fake `claude` of test/fixtures/fake-claude.js (mode "tidy"), never
// the real CLI — and the deterministic fixes need no AI call at all.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { createServer } = require("../server");
const { createMemory } = require("../lib/memory");
const { loadConfig } = require("../lib/config");

function tmp(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

function makeFake(mode = "tidy") {
  const dir = tmp("memglow-fakeclaude-tidy-");
  const src = fs.readFileSync(path.join(__dirname, "fixtures", "fake-claude.js"), "utf8").replace(/^#!.*\n/, `#!${process.execPath}\n`);
  fs.writeFileSync(path.join(dir, "claude"), src, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "mode"), mode);
  return dir;
}

// Same shape validated note by note in test/hub-spoke.test.js: one real hub ("project-x") with
// four sub-notes EXPLICITLY marked `part_of: project-x` (lib/hub-spoke.js's conservative design:
// a hub/spoke relationship is only ever confirmed through such a marker, or a narrow structural
// fallback that would NOT apply here on its own — standalone-note's ordinary cross-link to
// project-x-infra, on its own, is exactly the kind of citation that must never turn a note into a
// "sub-note"). One of the four is already redundant in the index, one carries a pure "Siblings:"
// line, one an ambiguous cross-link inside prose, one a missing uplink and one a missing hub line
// — plus a stand-alone note that must stay exactly as it is.
function hubSpokeMemory() {
  const dir = tmp("memglow-tidy-mem-");
  const write = (name, body) => fs.writeFileSync(path.join(dir, name + ".md"), body);
  write("index", [
    "# Memory index",
    "- [[project-x]]: summary of the project.",
    "- [[project-x-api]]: the API part (redundant with project-x).",
    "- [[standalone-note]]: a note on its own.",
  ].join("\n") + "\n");
  write("project-x", [
    "Summary of project X.",
    "- [[project-x-api]]: the API design.",
    "- [[project-x-infra]]: infrastructure notes.",
    "- [[project-x-orphan]]: never links back (missing uplink).",
  ].join("\n") + "\n");
  write("project-x-api", "---\npart_of: project-x\n---\n" + [
    "The API design.",
    "Back to [[project-x]].",
    "Siblings: [[project-x-orphan]], [[project-x-unlisted]]",
  ].join("\n") + "\n");
  write("project-x-infra", "---\npart_of: project-x\n---\n" + [
    "Infrastructure notes.",
    "Back to [[project-x]].",
    "As discussed in [[project-x-orphan]] and [[project-x-unlisted]], the deploy pipeline reuses the same cluster.",
  ].join("\n") + "\n");
  write("project-x-orphan", "---\npart_of: project-x\n---\nSome content with no backlink at all.\n");
  write("project-x-unlisted", "---\npart_of: project-x\n---\n" + ["This note is about project X.", "See [[project-x]] for the summary."].join("\n") + "\n");
  write("standalone-note", ["Just a note on its own, no hub.", "Mentions [[project-x-infra]] once, in passing."].join("\n") + "\n");
  return dir;
}

function start({ fake = false, mode = "tidy", env = {} } = {}) {
  const dir = hubSpokeMemory();
  const dataDir = tmp("memglow-tidy-data-");
  const fakeDir = fake ? makeFake(mode) : tmp("memglow-tidy-nofake-");
  const config = loadConfig({ MEMORY_DIR: dir, MEMGLOW_DATA_DIR: dataDir, MEMGLOW_ASSISTANT: "1", ...env }, os.tmpdir());
  const memory = createMemory({ dir, config, pollMs: 500 });
  const server = createServer(config, memory, { assistantEnv: { PATH: fakeDir, HOME: os.tmpdir() } });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, dir, dataDir, port: server.address().port })));
}

function req(port, pathname, { method = "GET", headers = {}, body } = {}) {
  return new Promise((ok, ko) => {
    const h = { Host: `127.0.0.1:${port}`, ...headers };
    const r = http.request({ host: "127.0.0.1", port, path: pathname, method, headers: h, setHost: false }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => { let j = null; try { j = JSON.parse(b); } catch { /* text */ } ok({ status: res.statusCode, body: b, json: j }); });
    });
    r.on("error", ko);
    r.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
}
const write = (port, extra = {}) => ({ "Content-Type": "application/json", "X-Memglow": "1", Origin: `http://127.0.0.1:${port}`, ...extra });
const post = (s, action, body) => req(s.port, "/api/assistant/" + action, { method: "POST", headers: write(s.port), body: body || {} });
const read = (dir, name) => fs.readFileSync(path.join(dir, name + ".md"), "utf8");

async function settle(s, ms = 15000) {
  const t0 = Date.now();
  for (;;) {
    const st = (await req(s.port, "/api/assistant")).json;
    if (st.job && st.job.state !== "running" && st.job.state !== "applying") return st;
    if (Date.now() - t0 > ms) throw new Error("job still running");
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("tidy: deterministic fixes alone (ai: false) need no provider call", async () => {
  const s = await start({ fake: false });
  try {
    const p = await post(s, "propose", { kind: "tidy", ai: false });
    assert.strictEqual(p.status, 200, p.body);
    assert.strictEqual(p.json.job.state, "proposed", JSON.stringify(p.json));
    const rels = p.json.job.files.map((f) => f.rel).sort();
    // index.md (redundant line gone), project-x-api.md (pure Siblings: line gone), project-x.md
    // (missing hub line added) and project-x-orphan.md (missing uplink added) — but NOT
    // project-x-infra.md, whose only finding is the ambiguous cross-link, untouched without AI.
    assert.deepStrictEqual(rels, ["index.md", "project-x-api.md", "project-x-orphan.md", "project-x.md"].sort());
    assert.match(p.json.job.notes, /ambiguous cross-link/);

    const c = await post(s, "confirm", { job: p.json.job.id });
    assert.strictEqual(c.status, 200);
    const a = await post(s, "apply", { job: p.json.job.id, token: c.json.token });
    assert.strictEqual(a.status, 200, a.body);
    assert.strictEqual(a.json.job.state, "applied");

    const index = read(s.dir, "index");
    assert.ok(!index.includes("[[project-x-api]]"), "redundant index line removed");
    assert.ok(index.includes("[[project-x]]") && index.includes("[[standalone-note]]"), "stand-alone and hub entries stay");

    const api = read(s.dir, "project-x-api");
    assert.ok(!api.includes("Siblings:"), "pure sibling line removed outright");

    const orphan = read(s.dir, "project-x-orphan");
    assert.match(orphan, /\[\[project-x\]\]/, "missing uplink added");
    assert.ok(orphan.includes("Some content with no backlink at all."), "original content kept");

    const px = read(s.dir, "project-x");
    assert.match(px, /-\s*\[\[project-x-unlisted\]\]/, "missing hub line added");

    // The ambiguous prose line is untouched when there was no AI review.
    const infra = read(s.dir, "project-x-infra");
    assert.ok(infra.includes("[[project-x-orphan]]") && infra.includes("[[project-x-unlisted]]"));

    // Undo restores everything, byte for byte.
    const u = await post(s, "undo", { job: p.json.job.id });
    assert.strictEqual(u.status, 200, u.body);
    assert.ok(read(s.dir, "index").includes("[[project-x-api]]"), "redundant index line restored");
    assert.match(read(s.dir, "project-x-api"), /Siblings:/);
    assert.ok(!read(s.dir, "project-x-orphan").includes("[[project-x]]"));
  } finally { s.server.close(); }
});

test("tidy: a link inside a sentence is never stripped, even when the AI review says to (fake claude, mode 'tidy')", async () => {
  const s = await start({ fake: true, mode: "tidy" });
  try {
    const p = await post(s, "propose", { kind: "tidy", ai: true, provider: "claude-code" });
    assert.strictEqual(p.status, 200, p.body);
    const st = await settle(s);
    assert.strictEqual(st.job.state, "proposed", JSON.stringify(st));
    const rels = st.job.files.map((f) => f.rel);
    // fake-claude (mode "tidy") asks to remove the FIRST candidate link of every ambiguous line:
    // the line is prose, so memglow leaves it exactly as it is and says so.
    assert.ok(!rels.includes("project-x-infra.md"), "a prose line is never part of the proposal");
    assert.ok(st.job.warnings.some((w) => /inside a sentence/.test(w)), JSON.stringify(st.job.warnings));

    const before = read(s.dir, "project-x-infra");
    const c = await post(s, "confirm", { job: st.job.id });
    const a = await post(s, "apply", { job: st.job.id, token: c.json.token });
    assert.strictEqual(a.status, 200, a.body);
    assert.strictEqual(read(s.dir, "project-x-infra"), before, "the note with the prose line is byte-identical");
  } finally { s.server.close(); }
});

test("tidy: a bad AI answer (unknown id) is refused, nothing written", async () => {
  const s = await start({ fake: true, mode: "tidy-bad" });
  try {
    const p = await post(s, "propose", { kind: "tidy", ai: true, provider: "claude-code" });
    const st = await settle(s);
    assert.strictEqual(st.job.state, "invalid", JSON.stringify(st));
    assert.ok(st.job.errors.some((e) => /unknown id/.test(e)));
    assert.ok(read(s.dir, "project-x-infra").includes("[[project-x-orphan]]"), "nothing was written");
  } finally { s.server.close(); }
});

test("tidy: a memory that already follows hub and spoke has nothing to tidy", async () => {
  const dir = tmp("memglow-tidy-clean-");
  fs.writeFileSync(path.join(dir, "alpha.md"), "Just a note.\n");
  fs.writeFileSync(path.join(dir, "beta.md"), "Another note, unrelated.\n");
  const dataDir = tmp("memglow-tidy-clean-data-");
  const config = loadConfig({ MEMORY_DIR: dir, MEMGLOW_DATA_DIR: dataDir, MEMGLOW_ASSISTANT: "1" }, os.tmpdir());
  const memory = createMemory({ dir, config, pollMs: 500 });
  const server = createServer(config, memory, { assistantEnv: { PATH: tmp("memglow-tidy-clean-nofake-"), HOME: os.tmpdir() } });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  try {
    const p = await post({ port }, "propose", { kind: "tidy", ai: false });
    assert.strictEqual(p.status, 200, p.body);
    assert.strictEqual(p.json.job.state, "invalid");
    assert.ok(p.json.job.errors.some((e) => /nothing to tidy/i.test(e)));
  } finally { server.close(); }
});

test("tidy: the MCP read-only tool and /api/cost agree on the same structure counts", async () => {
  const s = await start({ fake: false });
  try {
    const r = await req(s.port, "/api/cost");
    assert.strictEqual(r.status, 200, r.body);
    assert.deepStrictEqual(r.json.structure.counts, {
      hubs: 1, indexRedundant: 1, siblingLines: 2, pureSiblingLines: 1, missingUplinks: 1, missingHubLines: 1,
    });

    const { spawn } = require("child_process");
    const child = spawn(process.execPath, [path.join(__dirname, "..", "mcp-server", "memglow-mcp.js")], {
      env: { ...process.env, MEMORY_DIR: s.dir, MEMGLOW_DATA_DIR: s.dataDir },
    });
    try {
      const wire = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "memory_health", arguments: {} } },
      ].map((m) => JSON.stringify(m) + "\n").join("");
      child.stdin.write(wire);
      const [, healthRes] = await new Promise((resolve, reject) => {
        let out = "";
        const t = setTimeout(() => reject(new Error("timed out: " + out)), 5000);
        child.stdout.on("data", (d) => {
          out += d.toString("utf8");
          const lines = out.split("\n").filter(Boolean);
          if (lines.length >= 2) { clearTimeout(t); resolve(lines.slice(0, 2).map((l) => JSON.parse(l))); }
        });
      });
      const data = JSON.parse(healthRes.result.content[0].text.match(/```json\n([\s\S]*)\n```/)[1]);
      assert.deepStrictEqual(data.structure, r.json.structure.counts);
    } finally { child.kill(); }
  } finally { s.server.close(); }
});

// ---- rendering: the "Structure" dashboard block and the assistant panel's "tidy" job ----

test("costStructure: counts, pure-removal note, 'Tidy' buttons only when the assistant is on", () => {
  const cost = require("../public/cost.js");
  cost.setAssistant(false);
  const counts = { hubs: 1, indexRedundant: 1, siblingLines: 2, pureSiblingLines: 1, missingUplinks: 1, missingHubLines: 1 };
  let html = cost.costStructure({ counts }, undefined);
  assert.ok(html.includes("1 hub") && html.includes("1 index line already covered by its hub"));
  assert.ok(html.includes("2 notes link to several") && html.includes("1 removable outright, no AI needed"));
  assert.ok(html.includes("1 note missing its link back to the hub") && html.includes("1 hub missing a line for one of its notes"));
  assert.ok(!html.includes("data-tidy"), "no action buttons without the assistant");
  cost.setAssistant(true, "Claude Code");
  html = cost.costStructure({ counts }, undefined);
  assert.ok(html.includes('data-tidy="1"') && html.includes('data-tidy-ai="1"') && html.includes("Do it with Claude Code"));
  cost.setAssistant(false);
  // Nothing to tidy: the empty message, no list, no buttons.
  const clean = { hubs: 2, indexRedundant: 0, siblingLines: 0, pureSiblingLines: 0, missingUplinks: 0, missingHubLines: 0 };
  assert.match(cost.costStructure({ counts: clean }, undefined), /Nothing to tidy/);
  assert.strictEqual(cost.costStructure(null, undefined), '<p class="mg-cost__empty">Memory cost is not available.</p>');
});

test("aiRenderJob: a 'tidy' job gets its own title and checked-message, not the split ones", () => {
  const ai = require("../public/assistant.js");
  const proposed = ai.aiRenderJob({ id: "j", kind: "tidy", state: "proposed", note: { label: "memory structure" }, files: [{ rel: "index.md", kind: "modify", role: "tidy", added: 0, removed: 1, hunks: [] }], notes: "Tidied." }, "Claude Code");
  assert.ok(proposed.includes("Tidy <strong>memory structure") && !proposed.includes("Split <strong>"));
  assert.ok(proposed.includes("only the targeted lines changed"));
  const running = ai.aiRenderJob({ id: "j", kind: "tidy", state: "running", note: { label: "memory structure" }, chars: 0 }, "Claude Code");
  assert.ok(running.includes("Tidy <strong>memory structure"));
});

// ---- zero loss (2026-12-20 incident): a tidy approved in the viewer removed 12 index lines WITH
// their hook text, and stripped sibling links out of sentences, leaving "Related:,,". ----

const tidyLib = require("../lib/assistant/tidy");

/** A memory shaped like the incident: an index with hooks on parts, a hub with "## Parts". */
function incidentMemory(over = {}) {
  const dir = tmp("memglow-tidy-loss-");
  const files = {
    MEMORY: ["# Memory index", "- [[proj]] — the project hub", "- [[proj-part-1]] — wiring diagram of the garage heater", "- [[proj-part-2]] — second half",
      "- [[proj-part-3]] — quotes from the plumber, March", "- [[alone]] — a note on its own"].join("\n") + "\n",
    proj: ["Hub summary.", "", "## Parts", "- [[proj-part-1]] — first half", "- [[proj-part-2]] — second half", "- [[proj-part-3]]", "", "## Notes", "Free text."].join("\n") + "\n",
    "proj-part-1": "---\npart_of: proj\n---\nUp: [[proj]]\n\nRelated: [[proj-part-2]], [[proj-part-3]], [[proj-part-4]]\n\nBody one.\n",
    "proj-part-2": "---\npart_of: proj\n---\nUp: [[proj]]\n\nThe valve from [[proj-part-1]] feeds the pump in [[proj-part-3]], which matters here.\n",
    "proj-part-3": "---\npart_of: proj\n---\nUp: [[proj]]\n\nSee also: [[proj-part-1]], [[alone]], [[proj-part-2]] and [[proj-part-4]].\n",
    "proj-part-4": "---\npart_of: proj\n---\nUp: [[proj]]\n\nRelated: [[proj-part-1]], [[proj-part-2]] (both superseded by the 2026 rewrite)\n",
    alone: "A note on its own.\n",
    ...over,
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name + ".md"), text);
  const notes = Object.keys(files).map((id) => ({ id, label: id, rel: id + ".md" }));
  return { dir, notes };
}
function runPlan(mem, decide) {
  const built = tidyLib.plan({ memoryDir: mem.dir, notes: mem.notes, indexId: "MEMORY" });
  const warnings = decide ? tidyLib.applyDecisions(built.edits, built.ambiguous, decide(built.ambiguous)) : [];
  const files = tidyLib.filesFromEdits(built.edits);
  const after = (id) => { const f = files.find((x) => x.rel === id + ".md"); return f ? f.after : null; };
  return { built, files, after, warnings, lost: tidyLib.checkZeroLoss(files, built.edits) };
}
const NO_DANGLING = /,\s*,|:\s*,|,\s*$|:\s*$/m;

test("tidy zero loss: an index line's hook moves to the hub's '## Parts' bullet, never dropped", () => {
  const r = runPlan(incidentMemory());
  const index = r.after("MEMORY"), hub = r.after("proj");
  assert.ok(!/proj-part-[123]/.test(index), "the three redundant index lines are gone");
  assert.ok(index.includes("- [[proj]] — the project hub") && index.includes("- [[alone]] — a note on its own"));
  // a hook the bullet lacked is appended after the one it had
  assert.ok(hub.includes("- [[proj-part-1]] — first half — wiring diagram of the garage heater"), hub);
  // a hook the bullet already carries is not written twice
  assert.ok(hub.includes("- [[proj-part-2]] — second half\n"), hub);
  // a bare bullet receives the hook
  assert.ok(hub.includes("- [[proj-part-3]] — quotes from the plumber, March"), hub);
  assert.ok(hub.includes("## Notes\nFree text."), "the rest of the hub is untouched");
  assert.deepStrictEqual(r.lost, []);
});

test("tidy zero loss: with no hub line to receive the hook, the index line is kept", () => {
  const r = runPlan(incidentMemory({ proj: "Hub summary. It builds on [[proj-part-1]], [[proj-part-2]], [[proj-part-3]] and [[proj-part-4]].\n" }));
  assert.strictEqual(r.after("MEMORY"), null, "the index is not touched at all");
  assert.strictEqual(r.built.warnings.filter((w) => /was kept/.test(w)).length, 3);
  assert.deepStrictEqual(r.lost, []);
});

test("tidy zero loss: a hub line added by tidy itself carries the index hook", () => {
  const mem = incidentMemory({ proj: "Hub summary.\n\n## Parts\n- [[proj-part-2]] — second half\n- [[proj-part-3]]\n- [[proj-part-4]]\n" });
  const r = runPlan(mem);
  assert.ok(!r.after("MEMORY").includes("proj-part-1"));
  assert.ok(r.after("proj").includes("- [[proj-part-1]]: proj-part-1 — wiring diagram of the garage heater"), r.after("proj"));
  assert.deepStrictEqual(r.lost, []);
});

test("tidy zero loss: an index entry that is not a plain one-line bullet is left as is", () => {
  const MEMORY = ["# Memory index", "- [[proj]] — the project hub", "- [[proj-part-1]] — wiring", "  - a detail kept under it", "The heater story is told in [[proj-part-2]] at length."].join("\n") + "\n";
  const r = runPlan(incidentMemory({ MEMORY }));
  assert.strictEqual(r.after("MEMORY"), null);
});

test("tidy zero loss: 'Related: [[a]], [[b]], [[c]]' with only siblings goes as a whole line", () => {
  const r = runPlan(incidentMemory());
  assert.strictEqual(r.after("proj-part-1"), "---\npart_of: proj\n---\nUp: [[proj]]\n\nBody one.\n");
});

test("tidy zero loss: a link list keeps its other links, cleanly re-joined", () => {
  const r = runPlan(incidentMemory());
  assert.ok(r.after("proj-part-3").includes("\nSee also: [[alone]].\n"), r.after("proj-part-3"));
  assert.deepStrictEqual(tidyLib.removeListLinks("Related: [[a]], [[b]], [[c]]", ["a", "b", "c"]), { action: "remove" });
  assert.deepStrictEqual(tidyLib.removeListLinks("Related: [[a]], [[b]], [[c]]", ["b"]), { action: "edit", text: "Related: [[a]], [[c]]" });
  assert.deepStrictEqual(tidyLib.removeListLinks("Related: [[a]], [[b]], [[c]]", ["a", "c"]), { action: "edit", text: "Related: [[b]]" });
  assert.deepStrictEqual(tidyLib.removeListLinks("- [[a]], [[b|B]] and [[c]].", ["c"]), { action: "edit", text: "- [[a]], [[b|B]]." });
  for (const drop of [["a"], ["b"], ["c"], ["a", "b"], ["b", "c"], ["a", "c"]]) {
    const out = tidyLib.removeListLinks("Related: [[a]], [[b]], [[c]]", drop);
    assert.ok(!NO_DANGLING.test(out.text), out.text);
  }
});

test("tidy zero loss: a line holding prose is never edited, with or without the AI's say", () => {
  const removeAll = (ambiguous) => new Map(ambiguous.map((c) => [c.id, new Set(c.links)]));
  for (const decide of [null, removeAll]) {
    const r = runPlan(incidentMemory(), decide);
    assert.strictEqual(r.after("proj-part-2"), null, "sibling links inside a sentence stay");
    assert.strictEqual(r.after("proj-part-4"), null, "mixed prose ('Related: … (both superseded …)') stays");
    for (const f of r.files) assert.ok(!NO_DANGLING.test(f.after.replace(/^---[\s\S]*?---\n/, "")), f.rel + ": " + f.after);
    assert.deepStrictEqual(r.lost, []);
    if (decide) assert.strictEqual(r.warnings.length, 2);
  }
  assert.deepStrictEqual(tidyLib.removeListLinks("The valve from [[a]] feeds [[b]].", ["a", "b"]), { action: "keep" });
  assert.deepStrictEqual(tidyLib.removeListLinks("Related: [[a]], [[b]] (both superseded)", ["a", "b"]), { action: "keep" });
});

test("tidy zero loss: the hard check refuses a result that drops words, and names them", () => {
  const before = "# Index\n- [[proj]] — hub\n- [[proj-part-1]] — wiring diagram of the garage heater\n";
  const lost = tidyLib.checkZeroLoss([{ rel: "MEMORY.md", before, after: "# Index\n- [[proj]] — hub\n" }], new Map());
  assert.strictEqual(lost.length, 1);
  assert.strictEqual(lost[0].code, "tidyZeroLoss");
  assert.strictEqual(lost[0].params.rel, "MEMORY.md");
  assert.strictEqual(lost[0].params.n, 6);
  assert.match(lost[0].params.words, /wiring, diagram/);
  assert.match(lost[0].text, /zero-loss check failed: 6 word\(s\) of "MEMORY\.md" would be lost/);
  // the same removal passes once the hook lives in another written file, or in a note left as is
  const hub = { rel: "proj.md", before: "- [[proj-part-1]]\n", after: "- [[proj-part-1]] — wiring diagram of the garage heater\n" };
  assert.deepStrictEqual(tidyLib.checkZeroLoss([{ rel: "MEMORY.md", before, after: "# Index\n- [[proj]] — hub\n" }, hub], new Map()), []);
  const untouched = new Map([["proj", { rel: "proj.md", full: hub.after }]]);
  assert.deepStrictEqual(tidyLib.checkZeroLoss([{ rel: "MEMORY.md", before, after: "# Index\n- [[proj]] — hub\n" }], untouched), []);
  // a sentence losing its links to "Related:,," style debris is caught too
  const prose = tidyLib.checkZeroLoss([{ rel: "n.md", before: "The valve feeds the pump in [[b]].\n", after: "The valve feeds.\n" }], new Map());
  assert.match(prose[0].params.words, /pump/);
});

test("tidy zero loss: a hub too big to take the hooks makes the whole proposal refused (job 'invalid', coded reason)", async () => {
  // The hub sits a few bytes under the 512 KiB cap: with the hooks added it would pass it, so its
  // new text is not written — and the index lines, whose hooks it was to receive, must not go.
  const head = "Hub summary.\n\n## Parts\n- [[proj-part-1]]\n- [[proj-part-2]]\n- [[proj-part-3]]\n- [[proj-part-4]]\n\n";
  const filler = "pad ".repeat(Math.floor((512 * 1024 - 30 - head.length) / 4)) + "\n";
  const mem = incidentMemory({ proj: head + filler });
  assert.ok(fs.statSync(path.join(mem.dir, "proj.md")).size < 512 * 1024 && fs.statSync(path.join(mem.dir, "proj.md")).size > 512 * 1024 - 60);
  fs.writeFileSync(path.join(mem.dir, "MEMORY.md"), "---\ntheme: index\n---\n" + fs.readFileSync(path.join(mem.dir, "MEMORY.md"), "utf8"));
  const dataDir = tmp("memglow-tidy-loss-data-");
  const config = loadConfig({ MEMORY_DIR: mem.dir, MEMGLOW_DATA_DIR: dataDir, MEMGLOW_ASSISTANT: "1" }, os.tmpdir());
  const memory = createMemory({ dir: mem.dir, config, pollMs: 500 });
  const server = createServer(config, memory, { assistantEnv: { PATH: tmp("memglow-tidy-loss-nofake-"), HOME: os.tmpdir() } });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  try {
    const p = await post({ port }, "propose", { kind: "tidy", ai: false });
    assert.strictEqual(p.status, 200, p.body);
    assert.strictEqual(p.json.job.state, "invalid", JSON.stringify(p.json.job).slice(0, 600));
    assert.strictEqual(p.json.job.errorCodes[0].code, "tidyZeroLoss");
    assert.strictEqual(p.json.job.errorCodes[0].params.rel, "MEMORY.md");
    assert.match(p.json.job.errors[0], /zero-loss check failed/);
    assert.ok(fs.readFileSync(path.join(mem.dir, "MEMORY.md"), "utf8").includes("wiring diagram of the garage heater"), "nothing was written");
  } finally { server.close(); }
});

test("aiRenderJob: a coded refusal is shown in the page's language, the English text as fallback", () => {
  const ai = require("../public/assistant.js");
  const job = { id: "j", kind: "tidy", state: "invalid", note: { label: "memory structure" },
    errors: ["zero-loss check failed: 2 word(s) of \"MEMORY.md\" would be lost (wiring, diagram). Nothing was written.", "some other reason"],
    errorCodes: [{ code: "tidyZeroLoss", params: { rel: "MEMORY.md", n: 2, words: "wiring, diagram" } }] };
  const en = ai.aiRenderJob(job, "Claude Code");
  assert.ok(en.includes("2 words of MEMORY.md would be lost (wiring, diagram)"), en);
  assert.ok(en.includes("some other reason"));
  const fr = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", "i18n", "fr.json"), "utf8"));
  const T = (k, p) => ai.resolveTextAi(fr, k, p);
  assert.ok(ai.aiRenderJob(job, "Claude Code", T).includes("2 mots de MEMORY.md seraient perdus (wiring, diagram)"));
  // an unknown code falls back to the English text the server sent
  const unknown = ai.aiRenderJob({ ...job, errorCodes: [{ code: "somethingNew", params: {} }] }, "Claude Code");
  assert.ok(unknown.includes("zero-loss check failed: 2 word(s)"));
});
