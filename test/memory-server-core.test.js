"use strict";
// memglow memory server — memory_core / memory_index_level, wired through createMemoryServer():
// index-note discovery, lib/hub-spoke.js-confirmed hub filtering (via store.resolve(), since an
// index entry's bare wikilink text does not always equal a note's `rel`), coreMap / dataDir
// plumbing, and the "no index note" fallback. Pure-logic matching/rendering is already covered
// by test/index-tree.test.js and test/memory-core.test.js.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");

function tmp(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

/** A small memory in its own temp folder, nested one level (so rel !== the bare wikilink id). */
function makeHubKb() {
  const root = tmp("memglow-core-kb-");
  const write = (rel, text) => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); };
  write("MEMORY.md", [
    "---", "title: MEMORY", "---", "", "# Memory index", "",
    "## Work", "",
    "- [[hub-acme]] — Acme project hub, a very long descriptive hook sentence here",
    "- [[standalone]] — just a plain note, never a hub",
    "",
  ].join("\n"));
  write("projects/hub-acme.md", "---\ntitle: hub-acme\n---\n\n# Acme\n\nThe project hub itself, with enough body text that a small token budget actually has to cut something: " + "padding word ".repeat(60) + "\n");
  write("projects/spoke-of-acme.md", "---\ntitle: spoke-of-acme\npart_of: hub-acme\n---\n\nA part of the Acme project.\n");
  write("notes/standalone.md", "---\ntitle: standalone\n---\n\nJust a note, no parts.\n");
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("memory_index_level level 0/1: only hub-acme (a confirmed hub via part_of) is listed, never the plain standalone note", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
    const l0 = srv.tools.call("memory_index_level", { level: 0 }).content[0].text;
    assert.strictEqual(l0, "Work: hub-acme");
    const l1 = srv.tools.call("memory_index_level", { level: 1 }).content[0].text;
    assert.strictEqual(l1, "## Work\n- hub-acme");
    const l2 = srv.tools.call("memory_index_level", { level: 2 }).content[0].text;
    assert.match(l2, /standalone/); // level 2 is the raw index: everything, hooks included
    srv.close();
  } finally { kb.cleanup(); }
});

test("memory_index_level: group filter restricts to one group's own raw block at level 2", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
    const out = srv.tools.call("memory_index_level", { level: 2, group: "Work" }).content[0].text;
    assert.match(out, /^## Work/);
    assert.match(out, /hub-acme/);
    srv.close();
  } finally { kb.cleanup(); }
});

test("memory_core: a cwd/project matching hub-acme returns its full note text, plus the compact index and an expand hint", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
    const out = srv.tools.call("memory_core", { cwd: "/home/x/projects/hub-acme", project: ["acme"] }).content[0].text;
    assert.match(out, /The project hub itself/);
    assert.match(out, /Work: hub-acme/);
    assert.match(out, /memory_index_level/);
    srv.close();
  } finally { kb.cleanup(); }
});

test("memory_core: coreMap (createMemoryServer option) wins outright over the word match", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0, coreMap: { "/home/x/projects/acme-storefront": "standalone" } });
    const r = JSON.parse(srv.tools.call("memory_core", { cwd: "/home/x/projects/acme-storefront", output_format: "json" }).content[0].text);
    assert.strictEqual(r.matchedBy, "coreMap");
    assert.deepStrictEqual(r.hubIds, ["standalone"]);
    srv.close();
  } finally { kb.cleanup(); }
});

test("memory_core: no match, and a dataDir with accounting data → top-read fallback, wired end to end", () => {
  const kb = makeHubKb();
  const dataDir = tmp("memglow-core-data-");
  try {
    fs.writeFileSync(path.join(dataDir, "activity-counts.json"), JSON.stringify({
      version: 1, since: "2026-01-01", started: "2026-01-01",
      days: { "2026-01-01": { notes: { "hub-acme": { read: 4, search: 0, write: 0 } } } }, last: {},
    }));
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0, dataDir });
    const r = JSON.parse(srv.tools.call("memory_core", { cwd: "/completely/unrelated/zzz", output_format: "json" }).content[0].text);
    assert.strictEqual(r.matchedBy, "none");
    assert.strictEqual(r.usedTopRead, true);
    assert.deepStrictEqual(r.hubIds, ["hub-acme"]);
    srv.close();
  } finally { kb.cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("memory_core budget_tokens: truncates to whole lines and says what was cut", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
    const r = JSON.parse(srv.tools.call("memory_core", { cwd: "/home/x/projects/hub-acme", budget_tokens: 100, output_format: "json" }).content[0].text);
    assert.strictEqual(r.truncated, true);
    assert.match(r.text, /cut \d+ line\(s\)/);
    srv.close();
  } finally { kb.cleanup(); }
});

test("memory_core / memory_index_level: no index note at all → a clear message, never an error, both formats", () => {
  const root = tmp("memglow-core-noindex-");
  try {
    fs.writeFileSync(path.join(root, "just-a-note.md"), "---\ntitle: just-a-note\n---\n\nnothing to do with an index\n");
    const srv = createMemoryServer({ root, watch: false, pollMs: 0 });
    const r1 = srv.tools.call("memory_core", {});
    assert.strictEqual(r1.isError, false);
    assert.match(r1.content[0].text, /no index note found/);
    const r2 = JSON.parse(srv.tools.call("memory_index_level", { level: 0, output_format: "json" }).content[0].text);
    assert.strictEqual(r2.available, false);
    srv.close();
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("memory_core / memory_index_level appear in tools/list as read-only, and are refused neither in read-only nor read-write mode", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0, readOnly: false });
    const names = srv.tools.tools.map((t) => t.name);
    assert.ok(names.includes("memory_core"));
    assert.ok(names.includes("memory_index_level"));
    const t1 = srv.tools.tools.find((t) => t.name === "memory_core");
    assert.strictEqual(t1.annotations.readOnlyHint, true);
    assert.strictEqual(srv.tools.call("memory_core", {}).isError, false);
    srv.close();
  } finally { kb.cleanup(); }
});

test("memory_core: a coreMap target that is NOT listed in the index is still resolved and served (0.5.1 prod fix)", () => {
  const kb = makeHubKb();
  try {
    // A project hub filed under another hub: present in the notes, absent from MEMORY.md.
    fs.writeFileSync(path.join(kb.root, "projects", "hub-hidden.md"), "---\ntitle: hub-hidden\n---\n\n# Hidden project\n\nCellar water system notes.\n");
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0, coreMap: { "*/cellar*": "hub-hidden" } });
    const out = srv.tools.call("memory_core", { cwd: "/home/x/cellar-work" }).content[0].text;
    assert.doesNotMatch(out, /note not found/);
    assert.match(out, /Cellar water system notes/);
    srv.close();
  } finally { kb.cleanup(); }
});

test("memory_core (0.5.4/0.5.6): a one-line \"maintenance: …\" summary from the auto-split/structure/archive workers, on by default (every worker always exists, inert unless configured)", () => {
  const kb = makeHubKb();
  try {
    const off = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
    const outOff = off.tools.call("memory_core", {}).content[0].text;
    assert.match(outOff, /maintenance: 0 structure issues, 0 notes over threshold \(auto-split off, archive off\)\.\n/);
    // 0.5.8: WEEKLY MAINTENANCE REPORT — a second, trailing line, same gate as maintenanceLine.
    // Engine loop round 4: zero counts are not said, and a week with nothing has no line.
    assert.doesNotMatch(outOff, /maintenance this week/);
    assert.match(outOff, /\(auto-split off, archive off\)\.\n$/);
    off.close();

    const on = createMemoryServer({ root: kb.root, watch: false, pollMs: 0, readOnly: false, autoSplit: { enabled: true, thresholdTokens: 50 }, structure: { enabled: true } });
    const outOn = on.tools.call("memory_core", {}).content[0].text;
    assert.match(outOn, /maintenance: \d+ structure issues?, \d+ notes? over threshold \(auto-split on, archive off\)\.\n/);
    assert.doesNotMatch(outOn, /maintenance this week: .*\b0 /, "never a zero count");
    const json = JSON.parse(on.tools.call("memory_core", { output_format: "json" }).content[0].text);
    assert.match(json.text, /maintenance: /);
    on.close();
  } finally { kb.cleanup(); }
});

test("memory_core (0.5.6): the maintenance line also names archive on/off when that worker is configured; the removed duplicates option is accepted and ignored", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({
      root: kb.root, watch: false, pollMs: 0, readOnly: false,
      archive: { enabled: true }, duplicates: { enabled: true, autoMerge: true },
    });
    const out = srv.tools.call("memory_core", {}).content[0].text;
    assert.match(out, /\(auto-split off, archive on\)\.\n/);
    assert.ok(!/duplicates (on|off)/.test(out));
    srv.close();
  } finally { kb.cleanup(); }
});

// 0.5.10: memory_core cache (memory-server/tools.js) — the full build (hub-spoke detect() over
// every note, index-tree parse, matchHub, truncateToBudget…) is now cached per (idx.title, cwd,
// projectHints, budgetTokens, coreMap), invalidated as a whole whenever store.version() changes.

test("memory_core cache: two back-to-back calls with the same args return byte-identical text (a cache hit)", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
    const args = { cwd: "/home/x/projects/hub-acme", project: ["acme"] };
    const first = srv.tools.call("memory_core", args).content[0].text;
    const second = srv.tools.call("memory_core", args).content[0].text;
    assert.strictEqual(second, first);
    assert.match(first, /The project hub itself/);
    srv.close();
  } finally { kb.cleanup(); }
});

test("memory_core cache: a note write invalidates it — the next call (same args) sees the new content", () => {
  const kb = makeHubKb();
  try {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
    const args = { cwd: "/home/x/projects/hub-acme", project: ["acme"] };
    const before = srv.tools.call("memory_core", args).content[0].text;
    assert.doesNotMatch(before, /brand-new marker text/);

    // Change the matched hub note on disk, then apply it the same way the real file watcher
    // would (watch is off in this test, so refreshNote() stands in for the watcher event).
    const hubPath = path.join(kb.root, "projects", "hub-acme.md");
    fs.appendFileSync(hubPath, "\nbrand-new marker text appended after the first read.\n");
    assert.strictEqual(srv.store.refreshNote("projects/hub-acme.md"), true);

    const after = srv.tools.call("memory_core", args).content[0].text;
    assert.notStrictEqual(after, before);
    assert.match(after, /brand-new marker text/);
    srv.close();
  } finally { kb.cleanup(); }
});
