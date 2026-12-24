"use strict";
// 0.7.13: the maintenance fixes of docs/NIGHT-1223-SEARCH.md (findings 1 to 6). Fake AI only, invented notes.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const { createTools } = require("../memory-server/tools");
const auto = require("../lib/auto-split");
const engine = require("../lib/split-engine");
const hubSpoke = require("../lib/hub-spoke");
const star = require("../lib/star-audit");

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const FM = (extra = "") => "---\ntitle: t\ntheme: home\n" + extra + "---\n\n";
const pad = (n, w = "padding") => (w + " ").repeat(n).trim();
function makeSrv(notes) {
  const root = tmp("memglow-0713-kb-");
  for (const [rel, text] of Object.entries(notes)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  const srv = createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false });
  return { root, srv, read: (rel) => fs.readFileSync(path.join(root, rel), "utf8"), cleanup: () => { srv.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}
const CFG = { enabled: true, thresholdTokens: 200, idleMinutes: 0, provider: "anthropic", apiKeyEnv: "FAKE" };
const worker = (srv, aiRun, extra = {}, more = {}) => auto.createAutoSplitWorker({ store: srv.store, writer: srv.writer, config: { ...CFG, ...extra }, env: { FAKE: "k" }, aiRun, ...more });
const plan = (...parts) => ({ ok: true, text: JSON.stringify({ parts: parts.map(([slug, ...sections]) => ({ slug, description: slug + " text", sections })) }) });
/** Non-blank body lines of every note, counted. */
function lineBag(root) {
  const m = new Map();
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name.startsWith(".")) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else for (const l of engine.splitFM(fs.readFileSync(p, "utf8")).body.split("\n")) { const t = l.trimEnd(); if (t) m.set(t, (m.get(t) || 0) + 1); } } };
  walk(root);
  return m;
}
const lost = (before, after) => { const out = []; for (const [l, c] of before) if ((after.get(l) || 0) < c) out.push(l); return out; };

// ---- 1. a split part names its new parts ----

const PUMPS = {
  "memory/garden.md": FM() + "Garden.\n\n## Parts\n- [[garden-water]] — water\n",
  "memory/garden-water.md": FM("part_of: garden\n") + "Up: [[garden]] — water.\n\n## Pump\n" + pad(150) + "\n\n## Valves\n" + pad(150) + "\n",
};

test("finding 1: splitting a part leaves a line that leads to every new part, and R4 does not count it", async () => {
  const { srv, read, cleanup } = makeSrv(PUMPS);
  try {
    const w = worker(srv, async () => plan(["garden-pump", "Pump"], ["garden-valves", "Valves"]));
    w.noteWritten(["memory/garden-water.md"]);
    await w.tick();
    const text = read("memory/garden-water.md");
    assert.match(text, /^Split into: \[\[garden-pump\]\], \[\[garden-valves\]\]\.$/m);
    for (const t of hubSpoke.linkTargetsOf(text.split("\n").find((l) => l.startsWith("Split into:")))) assert.ok(srv.store.resolve(t), t + " exists");
    const issues = star.audit({ notes: star.recordsFrom(srv.store.notes()), indexId: null });
    assert.deepStrictEqual(issues.filter((i) => i.rule === "R4"), []);
  } finally { cleanup(); }
});

test("finding 1: only that exact prefix is exempt from R4", () => {
  const rec = (id, text) => ({ id, label: id, folder: "", text });
  const notes = (line) => [rec("h", "## Parts\n- [[a]] — a\n- [[b]] — b\n- [[c]] — c\n"), rec("a", `---\npart_of: h\n---\n\nUp: [[h]]\n\n${line}\n`), rec("b", "---\npart_of: h\n---\n\nUp: [[h]]\n"), rec("c", "---\npart_of: h\n---\n\nUp: [[h]]\n")];
  const n = (line) => hubSpoke.detect({ notes: notes(line) }).counts.siblingLines;
  assert.strictEqual(n("Split into: [[b]], [[c]]."), 0);
  for (const l of ["See also: [[b]], [[c]].", "- Split into: [[b]], [[c]].", "It was Split into: [[b]], [[c]]."]) assert.strictEqual(n(l), 1, l);
});

test("finding 1: the pointer line is placed above the first section, and a second split adds a second line", () => {
  assert.strictEqual(engine.withSplitPointer("Up: [[h]] — x.\n\n## One\ntext\n", ["a"]), "Up: [[h]] — x.\n\nSplit into: [[a]].\n\n## One\ntext\n");
  assert.strictEqual(engine.withSplitPointer("# Title\nintro\n\n## One\ntext\n", ["a"]), "# Title\nintro\n\nSplit into: [[a]].\n\n## One\ntext\n");
  assert.strictEqual(engine.withSplitPointer("Only text.\n", ["a", "b"]), "Only text.\n\nSplit into: [[a]], [[b]].\n");
  const twice = engine.withSplitPointer("x\n\nSplit into: [[a]].\n\n## One\n", ["a", "c"]);
  assert.strictEqual(twice, "x\n\nSplit into: [[a]].\nSplit into: [[c]].\n\n## One\n");
  assert.strictEqual(engine.withSplitPointer(twice, ["a", "c"]), twice);
});

test("finding 1: a dead end left by an older version is repaired once from the event log, one line added", async () => {
  const dataDir = tmp("memglow-0713-data-");
  const part = (s) => FM("part_of: garden\n") + `Up: [[garden]] — ${s}.\n\n## ${s}\ntext\n`;
  const { srv, root, read, cleanup } = makeSrv({
    "memory/garden.md": FM() + "Garden.\n\n## Parts\n- [[garden-water]] — w\n- [[garden-pump]] — p\n- [[garden-valves]] — v\n",
    "memory/garden-water.md": FM("part_of: garden\n") + "Up: [[garden]] — water.\n\nThis was split into two parts.\n",
    "memory/garden-pump.md": part("Pump"), "memory/garden-valves.md": part("Valves"),
    "memory/shed.md": FM() + "Not a part.\n",
  });
  try {
    const ev = (note, detail) => ({ t: Date.now() - 86400000, kind: "split", note, detail });
    fs.writeFileSync(path.join(dataDir, "auto-split-log.json"), JSON.stringify({ version: 1, events: [
      ev("garden-water", "3 part(s): garden-pump, garden-valves, garden-gone"), ev("shed", "2 part(s): garden-pump, garden-valves"),
    ] }));
    const before = lineBag(root), shed = read("memory/shed.md");
    const make = () => worker(srv, async () => { throw new Error("no AI call expected"); }, {}, { dataDir });
    await make().runScan();
    assert.match(read("memory/garden-water.md"), /^Split into: \[\[garden-pump\]\], \[\[garden-valves\]\]\.$/m, "only notes that exist are named");
    assert.deepStrictEqual(lost(before, lineBag(root)), []);
    assert.strictEqual(read("memory/shed.md"), shed, "a note that is not a part is left alone");
    // the owner removes the line: it stays removed, across a restart too
    const abs = path.join(root, "memory/garden-water.md");
    fs.writeFileSync(abs, read("memory/garden-water.md").replace(/^Split into:.*\n/m, ""));
    srv.store.refreshNote("memory/garden-water.md");
    await make().runScan();
    assert.doesNotMatch(read("memory/garden-water.md"), /Split into/);
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

// ---- 2. the right notes are considered, and the recursion ends ----

/** A fake AI that always wants to split again: every section list it is shown, cut in two. */
function eagerAi(store, calls) {
  return async (prompt) => {
    const id = /\(id: ([^)]+)\)/.exec(prompt)[1];
    calls.push(id);
    const ids = [...prompt.matchAll(/^\[(S\d+)\] (#+) /gm)].map((m) => ({ s: m[1], l: m[2].length }));
    const level = [1, 2, 3, 4].find((l) => ids.filter((x) => x.l === l).length >= 2);
    const top = ids.filter((x) => x.l === level).map((x) => x.s);
    if (top.length < 2) return plan([id + "-all", ...(top.length ? top : ["S1"])]);
    const half = Math.ceil(top.length / 2);
    return plan([id + "-details", ...top.slice(0, half)], [id + "-parts", ...top.slice(half)]);
  };
}
const sections = (n, words, level = "##") => Array.from({ length: n }, (_, i) => `${level} Topic ${i + 1}\n${pad(words, "word" + i)}\n`).join("\n");

test("finding 2: sections are counted below a single title, and Parts never counts", () => {
  const top = (b) => engine.topSections(engine.sectionSpans(b)).map((s) => s.text);
  assert.deepStrictEqual(top("# T\n\n## A\na\n\n### A1\nx\n\n## B\nb\n\n## Parts\n- [[x]]\n"), ["A", "B"]);
  assert.deepStrictEqual(top("## Only\nx\n\n## Parts\n- [[x]]\n"), ["Only"], "a section and the list are one section");
  assert.deepStrictEqual(top("## A\n\n### A1\n\n### A2\n\n## B\n"), ["A", "B"]);
  assert.deepStrictEqual(top("no heading"), []);
  const split = (n) => auto.splitBlock({ rel: "a.md", raw: FM("part_of: h\n") + n, frontmatter: { part_of: "h" } });
  assert.strictEqual(split("# T\n\n## A\n\n## B\n"), null);
  assert.strictEqual(split("# T\n\n## A\n\n## Parts\n"), "one-section");
});

test("finding 2: a note's Parts list never moves, by name, by id or inside a wider section", () => {
  const body = "# T\n\n## A\na\n\n## B\nb\n\n## Parts\n- [[x]] — x\n";
  const go = (...s) => engine.computeSplit(body, { parts: [{ slug: "p", description: "d", sections: s }] });
  assert.ok(go("A", "B").ok);
  for (const s of ["Parts", "T"]) { const r = go(s); assert.strictEqual(r.ok, false); assert.match(r.errors[0], /Parts/); }
  const g = engine.greedyEnginePlan("# T\n\n## A\n" + pad(60) + "\n\n## B\n" + pad(60) + "\n\n## Parts\n- [[x]] — x\n", { hubId: "t", chunkTokens: 50 });
  assert.deepStrictEqual(g.parts.map((p) => p.sections), [["A"], ["B"]]);
  const prompt = auto.buildPrompt({ title: "t", slug: "t", raw: FM() + body }, auto.autoSplitSettings({}));
  assert.match(prompt, /\[S3\] ## B/); assert.doesNotMatch(prompt, /## Parts/);
});

test("finding 2: a runaway plan reaches a stable state: nested, under one title, deep in a chain", async () => {
  const dataDir = tmp("memglow-0713-data-");
  const { srv, root, cleanup } = makeSrv({
    "memory/hub.md": FM() + "Hub.\n\n## Parts\n- [[hub-mid]] — m\n",
    "memory/hub-mid.md": FM("part_of: hub\n") + "Up: [[hub]] — m.\n\n# Middle\n\n" + sections(12, 40) + "\n## Parts\n- [[hub-deep]] — d\n",
    "memory/hub-deep.md": FM("part_of: hub-mid\n") + "Up: [[hub-mid]] — d.\n\n# Deep\n\n" + sections(9, 45).replace(/word/g, "deep") + "\n",
    "memory/hub-solo.md": FM("part_of: hub\n") + "Up: [[hub]] — s.\n\n## One block\n" + pad(400, "solo") + "\n",
    "memory/flat.md": FM() + pad(400, "flat") + "\n",
  });
  try {
    const before = lineBag(root), calls = [];
    const over = () => srv.store.notes().filter((n) => engine.estimateTokens(n.size) > 200).map((n) => n.slug).sort();
    const snap = () => JSON.stringify(srv.store.notes().map((n) => [n.rel, n.raw]).sort());
    const run = async () => { // each run is a restart: only the data folder is kept
      const w = worker(srv, eagerAi(srv.store, calls), { maxSplitsPerScan: 100 }, { dataDir });
      await w.runScan();
      for (let i = 0; i < 100 && w.pendingCount(); i++) await w.tick();
      assert.strictEqual(w.pendingCount(), 0);
      w.stop();
    };
    let states = [snap()];
    for (let i = 0; i < 12; i++) { await run(); states.push(snap()); if (states.at(-1) === states.at(-2)) break; }
    assert.ok(states.length < 10, "a stable state is reached: " + states.length);
    assert.deepStrictEqual(over(), ["flat", "hub-solo"], "all that can be divided is; the rest is left whole");
    assert.deepStrictEqual(lost(before, lineBag(root)), []);
    assert.ok(srv.store.notes().every((n) => (n.slug || "").length <= engine.MAX_SLUG_LEN));
    const n = calls.length;
    await run(); await run();
    assert.strictEqual(calls.length, n, "nothing is asked again");
    assert.ok(!calls.includes("flat"), "one paragraph: nothing to ask");
    assert.ok(!calls.includes("hub-solo"));
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("finding 2: refused plans stop after three scans, even when the server restarts between them", async () => {
  const dataDir = tmp("memglow-0713-data-");
  const { srv, cleanup } = makeSrv({ "memory/odd.md": FM() + sections(4, 80) });
  try {
    let calls = 0;
    for (let i = 0; i < 6; i++) {
      const w = worker(srv, async () => { calls++; return plan(["a", "No such heading"], ["b", "Nor this one"]); }, {}, { dataDir });
      await w.runScan(); await w.tick(); w.stop();
    }
    assert.strictEqual(calls, 6, "three scans of two attempts, then no more");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("finding 2: the index note is never split", async () => {
  const { srv, cleanup } = makeSrv({ "memory/MEMORY.md": FM() + sections(6, 60) });
  try { const w = worker(srv, async () => { throw new Error("asked"); }); await w.runScan(); assert.strictEqual(w.pendingCount(), 0); } finally { cleanup(); }
});

// ---- 3. the status line ----

test("finding 3: the status line counts the notes over the threshold and says why one stays whole", async () => {
  const { srv, cleanup } = makeSrv({
    "memory/MEMORY.md": FM() + "- [[hub]] — h\n",
    "memory/hub.md": FM() + "Hub.\n\n## Parts\n- [[hub-solo]] — s\n",
    "memory/hub-solo.md": FM("part_of: hub\n") + "Up: [[hub]] — s.\n\n## One block\n" + pad(400, "solo") + "\n",
    "docs/other.md": FM() + pad(900) + "\n",
  });
  let status = null; // a new tools object each time: memory_core keeps this line for a minute
  const line = () => createTools({ store: srv.store, readOnly: true, autoSplit: { status }, structure: srv.structure, archive: srv.archive }).call("memory_core", {}).content[0].text.split("\n").find((l) => l.startsWith("maintenance:"));
  try {
    let answer = { ok: true, text: '{"parts":[]}' };
    const w = worker(srv, async () => answer);
    status = w.status;
    await w.runScan();
    assert.strictEqual(w.pendingCount(), 0, "nothing queued, and yet:");
    assert.match(line(), /, 1 note over threshold \(auto-split on, archive off\)\. Not split: hub-solo \(a single section\)\.$/);
    fs.writeFileSync(path.join(srv.store.root, "memory/flat.md"), FM() + sections(2, 200));
    fs.writeFileSync(path.join(srv.store.root, "memory/keep.md"), FM("memglow_split: false\n") + pad(400, "keep"));
    srv.store.refreshNote("memory/flat.md"); srv.store.refreshNote("memory/keep.md");
    assert.strictEqual(w.status().over.count, 3);
    assert.ok(!w.status().over.blocked.some((b) => b.note === "flat"), "not asked yet: it may still be split");
    await w.runScan(); await w.tick();
    assert.deepStrictEqual(w.status().over.blocked.map((b) => [b.note, b.why]).sort(), [["flat", "the AI found no good split"], ["hub-solo", "a single section"], ["keep", "opted out"]]);
    assert.match(line(), /3 notes over threshold .*, \+1 more\.$/);
    // auto-split off: still counted, no reasons (the line already says "off")
    status = auto.createAutoSplitWorker({ store: srv.store, writer: srv.writer, config: { thresholdTokens: 200 }, env: {} }).status;
    assert.match(line(), /3 notes over threshold \(auto-split off, archive off\)\.$/);
  } finally { cleanup(); }
});

// ---- 5. the archive worker counts sections the same way ----

test("finding 5: dated sections under a single title are eligible for the archive worker", async () => {
  const archive = require("../lib/auto-archive");
  const s = (d) => `## ${d} Entry\n${pad(60, "w" + d)}\n\n`;
  const body = "# Garden log\n\n" + s("2026-01-01") + s("2026-01-02") + s("2026-12-20") + s("2026-12-21");
  assert.ok(archive.oldSectionsTotal(archive.outline(body), "2026-10-24") > 150);
  assert.strictEqual(archive.oldSectionsTotal(archive.outline("## A\n\n### 2026-01-01\nx\n\n## B\n"), "2026-10-24"), 0, "a sub-section is still not counted");
  const { srv, root, cleanup } = makeSrv({ "memory/garden-log.md": FM() + body });
  try {
    const before = lineBag(root);
    let calls = 0;
    const w = archive.createArchiveWorker({ store: srv.store, writer: srv.writer, env: { FAKE: "k" }, now: () => Date.parse("2026-12-23T12:00:00Z"),
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 50, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: ["S2", "S3"], reason: "old" }) }; } });
    // the mtime is today's real one, later than this fake clock: idleMinutes 0 makes it irrelevant
    assert.strictEqual((await w.scanOnce()).length, 1);
    await w.scanOnce();
    assert.strictEqual(calls, 1, "nothing old is left: not asked again");
    assert.deepStrictEqual(lost(before, lineBag(root)), []);
  } finally { cleanup(); }
});

// ---- 6. one subtheme, several spellings ----

test("finding 6: R8 reports subthemes that differ only by case, accents or separators, and changes nothing", () => {
  const n = (id, sub, key = "subtheme") => ({ id, label: id, folder: "", text: `---\ntheme: home\n${key}: ${sub}\n---\n\nx\n` });
  const notes = [n("a", "Garden"), n("b", "garden"), n("c", "garden", "sous_theme"), n("d", "Café bar"), n("e", "cafe-bar"), n("f", "v1-2"), n("g", "v12"), n("h", "gardening"), n("i", "shed")];
  const r8 = star.audit({ notes }).filter((i) => i.rule === "R8");
  assert.deepStrictEqual(r8.map((i) => [i.note, i.fix]), [["a", null], ["e", null]]);
  assert.match(r8[0].detail, /"Garden" \(1 note\) is also written "garden" \(2\)/);
  assert.strictEqual(star.summarize(r8).needsReview, 2);
  for (const [a, b] of [["Home-Assistant", "home assistant"], ["home_assistant", "HomeAssistant"], ["Été", "ete"]]) assert.strictEqual(star.foldSubtheme(a), star.foldSubtheme(b));
  assert.notStrictEqual(star.foldSubtheme("v1-2"), star.foldSubtheme("v12"));
});
