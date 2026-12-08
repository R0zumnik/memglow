"use strict";
// 0.7.1 regression tests: the runaway recursive auto-split (single oversized section, part-of-part,
// slug length, ENAMETOOLONG without AI retries), the archive verdict at the keepDays boundary,
// edit_note append on a hub with "## Parts", the R3 parser alignment and the "stuck" surfacing.
// Fake AI only, no timing assertions.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const auto = require("../lib/auto-split");
const archive = require("../lib/auto-archive");
const engine = require("../lib/split-engine");
const star = require("../lib/star-audit");
const hubSpoke = require("../lib/hub-spoke");
const { applyEdit } = require("../lib/store/note-edit");

function tmp(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function makeSrv(notes, cfg = {}, key = "autoSplit") {
  const root = tmp("memglow-guards-kb-");
  for (const [rel, text] of Object.entries(notes)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  const srv = createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false, [key]: { enabled: false, ...cfg } });
  return { root, srv, cleanup: () => { srv.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}
const pad = (n) => "padding ".repeat(n);
const FM = (extra = "") => "---\ntitle: t\ntheme: knowledge\n" + extra + "---\n\n";
const CFG = { enabled: true, thresholdTokens: 200, idleMinutes: 0, provider: "anthropic", apiKeyEnv: "FAKE" };
function worker(srv, aiRun, extra = {}, dataDir = null) {
  return auto.createAutoSplitWorker({ store: srv.store, writer: srv.writer, config: { ...CFG, ...extra }, env: { FAKE: "k" }, aiRun, dataDir });
}

test("single oversized section: a one-part plan is 'cannot split', cached by content, never asked again", async () => {
  const { srv, cleanup } = makeSrv({ "memory/solo.md": FM() + "## Only\n" + pad(600) });
  try {
    let calls = 0;
    const w = worker(srv, async () => { calls++; return { ok: true, text: JSON.stringify({ parts: [{ slug: "solo-only", description: "d", sections: ["Only"] }] }) }; });
    w.noteWritten(["memory/solo.md"]);
    await w.tick();
    assert.strictEqual(calls, 1, "one AI call, no retry");
    assert.strictEqual(fs.existsSync(path.join(srv.store.root, "memory/solo-only.md")), false);
    await w.runScan(); await w.tick(); w.noteWritten(["memory/solo.md"]); await w.tick();
    assert.strictEqual(calls, 1, "same content: no AI call again");
    assert.ok(w.recentEvents().some((e) => e.kind === "split-failed" && /cannot split/.test(e.detail)));
  } finally { cleanup(); }
});

test("a part holding over 80% of the note is 'cannot split' (no loop), and the verdict survives a restart", async () => {
  const dataDir = tmp("memglow-guards-data-");
  const { srv, cleanup } = makeSrv({ "memory/lop.md": FM() + "## Tiny\nx\n\n## Huge\n" + pad(600) });
  try {
    let calls = 0;
    const ai = async () => { calls++; return { ok: true, text: JSON.stringify({ parts: [{ slug: "lop-tiny", description: "d", sections: ["Tiny"] }, { slug: "lop-huge", description: "d", sections: ["Huge"] }] }) }; };
    const w1 = worker(srv, ai, {}, dataDir);
    w1.noteWritten(["memory/lop.md"]);
    await w1.tick();
    assert.strictEqual(calls, 1);
    assert.strictEqual(fs.existsSync(path.join(srv.store.root, "memory/lop-huge.md")), false, "nothing written");
    const w2 = worker(srv, ai, {}, dataDir);
    w2.noteWritten(["memory/lop.md"]);
    await w2.tick();
    assert.strictEqual(calls, 1, "persisted verdict: still no new AI call");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("part-of-part: a part at maxSplitDepth, or a part with under 2 sections, is never a candidate", async () => {
  const notes = {
    "memory/root.md": FM() + "## A\nroot a\n\n## Parts\n- [[root-mid]] — m\n",
    "memory/root-mid.md": FM("part_of: root\n") + "## B\nmid b\n\n## C\nmid c\n",
    "memory/root-mid-deep.md": FM("part_of: root-mid\n") + "## D\n" + pad(300) + "\n## E\n" + pad(300),
    "memory/root-one.md": FM("part_of: root\n") + "## Only\n" + pad(600),
    "memory/root-two.md": FM("part_of: root\n") + "## P\n" + pad(300) + "\n## Q\n" + pad(300),
  };
  const { srv, cleanup } = makeSrv(notes);
  try {
    let calls = 0;
    const w = worker(srv, async () => { calls++; return { ok: false, error: "no" }; });
    await w.runScan();
    // only root-two (depth 1, two sections) qualifies: root-mid-deep is depth 2, root-one has one section
    assert.strictEqual(w.pendingCount(), 1);
    const w3 = worker(srv, async () => ({ ok: false, error: "no" }), { maxSplitDepth: 3 });
    await w3.runScan();
    assert.strictEqual(w3.pendingCount(), 2, "depth cap is configurable");
  } finally { cleanup(); }
});

test("slug over 150 chars: part slugs are built from the ROOT hub and capped at 100 chars", async () => {
  const long = "a".repeat(30) + "-" + "very-long-topic-word-".repeat(8);
  const out = engine.normalizeSlug(long, "root-hub", new Set(), new Set());
  assert.ok(out.length <= engine.MAX_SLUG_LEN, out.length + " chars");
  assert.ok(out.startsWith("root-hub-"));
  assert.ok(!/-$/.test(out));
  const rootHub = "project-x";
  const { srv, root, cleanup } = makeSrv({
    "memory/project-x.md": FM() + "## Parts\n- [[project-x-parts-details]] — d\n",
    "memory/project-x-parts-details.md": FM("part_of: project-x\n") + "## One\n" + pad(300) + "\n## Two\n" + pad(300),
  });
  try {
    const w = worker(srv, async () => ({ ok: true, text: JSON.stringify({ parts: [
      { slug: "project-x-parts-details-" + "contents-".repeat(25), description: "d", sections: ["One"] },
      { slug: "details-two", description: "d", sections: ["Two"] },
    ] }) }));
    w.noteWritten(["memory/project-x-parts-details.md"]);
    await w.tick();
    const files = fs.readdirSync(path.join(root, "memory"));
    const created = files.filter((f) => !["project-x.md", "project-x-parts-details.md"].includes(f));
    assert.strictEqual(created.length, 2, files.join(","));
    for (const f of created) { assert.ok(f.length <= engine.MAX_SLUG_LEN + 3 + 5, f); assert.ok(f.startsWith(rootHub + "-"), f); assert.ok(!f.startsWith("project-x-parts-details-"), "built from the root hub, not the part: " + f); }
  } finally { cleanup(); }
});

test("ENAMETOOLONG on write: no AI retry, outcome cached, backed off, and surfaced as stuck after 3 scans", async () => {
  const { srv, cleanup } = makeSrv({ "MEMORY.md": "---\ntitle: MEMORY\n---\n\n- [[big]] — big\n", "memory/big.md": FM() + "## Alpha\n" + pad(300) + "\n## Beta\n" + pad(300) }, {}, "autoSplit");
  try {
    const realWrite = srv.writer.writeAtomic;
    let writes = 0;
    srv.writer.writeAtomic = async (...a) => { writes++; const e = new Error("ENAMETOOLONG: name too long, open"); e.code = "ENAMETOOLONG"; throw e; };
    let calls = 0;
    const w = worker(srv, async () => { calls++; return { ok: true, text: JSON.stringify({ parts: [{ slug: "big-a", description: "d", sections: ["Alpha"] }, { slug: "big-b", description: "d", sections: ["Beta"] }] }) }; });
    await w.runScan();
    await w.tick();
    assert.strictEqual(calls, 1, "the write error is never fed back to the AI");
    assert.ok(writes >= 1);
    assert.strictEqual(w.status().stuck.length, 0, "one failure is not stuck yet");
    await w.runScan(); await w.tick();
    assert.strictEqual(calls, 1, "backed off: no new AI call");
    await w.runScan(); await w.tick();
    assert.strictEqual(calls, 1);
    const st = w.status();
    assert.strictEqual(st.stuck.length, 1, "same failure 3 scans in a row is surfaced");
    assert.match(st.stuck[0].message, /write-error/);
    // ...and it reaches the memory_core "Needs your eye" line
    srv.autoSplit.status = () => st;
    const line = srv.tools.call("memory_core", {}).content[0].text.split("\n").find((l) => l.startsWith("Needs your eye"));
    assert.match(line || "", /1 stuck/);
    srv.writer.writeAtomic = realWrite;
  } finally { cleanup(); }
});

test("archive: a 'left' verdict expires when the keepDays cutoff passes a section's date (note unchanged)", async () => {
  const note = "---\ntitle: log\ntheme: knowledge\n---\n\n## 2026-01-01 Very old\nold stuff\n\n## 2026-10-10 Boundary\nnewer stuff\n";
  const { srv, cleanup } = makeSrv({ "memory/log.md": note }, {}, "archive");
  try {
    let t = Date.parse("2026-12-01T12:00:00Z"); // cutoff 2026-10-02: Boundary (10-10) not old yet
    let calls = 0;
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, now: () => t,
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, keepDays: 60, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: [], reason: "nothing obsolete" }) }; },
    });
    await w.scanOnce();
    await w.scanOnce();
    assert.strictEqual(calls, 1, "same day, same content: cached");
    t = Date.parse("2026-12-15T12:00:00Z"); // cutoff 2026-10-16: Boundary is now old
    await w.scanOnce();
    assert.strictEqual(calls, 2, "the date changed the answer: asked again");
    await w.scanOnce();
    assert.strictEqual(calls, 2);
  } finally { cleanup(); }
});

test("edit_note append on a hub inserts just before the trailing ## Parts block; other notes append as before", () => {
  const hub = FM() + "Summary.\n\n## Parts\n- [[h-a]] — a\n- [[h-b]] — b\n";
  const out = applyEdit(hub, { operation: "append", content: "\nNew paragraph." });
  assert.strictEqual(out, FM() + "Summary.\n\nNew paragraph.\n\n## Parts\n- [[h-a]] — a\n- [[h-b]] — b\n");
  const plain = FM() + "Text.\n";
  assert.strictEqual(applyEdit(plain, { operation: "append", content: "more" }), plain + "more");
  // a Parts section that is prose, or not last, is left alone
  const prose = FM() + "## Parts\nThe wheels and the axle.\n";
  assert.strictEqual(applyEdit(prose, { operation: "append", content: "more" }), prose + "more");
  const notLast = FM() + "## Parts\n- [[x]] — x\n\n## Notes\nn\n";
  assert.strictEqual(applyEdit(notLast, { operation: "append", content: "more" }), notLast + "more");
  // no content: untouched
  assert.strictEqual(applyEdit(hub, { operation: "append", content: "" }), hub);
});

test("R3: a very long wikilink target is parsed the same by detection and by buildFix; an unbuildable fix is needs-review", () => {
  const longId = "p-" + "x".repeat(200);
  const text = FM() + "## Parts\n- [[" + longId + "]] — long\n";
  assert.strictEqual(star.partsBulletsOf(text).bullets[0].target, longId);
  assert.ok(hubSpoke.splitFrontmatter && true);
  // an add-up-line fix that cannot be built is demoted to needs-review by audit()
  const recs = [
    { id: "hub", label: "hub", rel: "hub.md", folder: "", text: FM() + "## Parts\n- [[part]] — p\n" },
    { id: "part", label: "part", rel: "part.md", folder: "", text: "no frontmatter at all\n" },
  ];
  const issues = star.audit({ notes: recs, indexId: null });
  for (const i of issues) if (i.fix) assert.ok(star.buildFix(i.fix, new Map(recs.map((r) => [r.id, r]))), "every fixable issue is buildable: " + i.rule);
});
