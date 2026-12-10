"use strict";
// 0.7.5 review — what the engine loop's two caches (hub titles per store version, lookup maps
// carried over an edit) must never do: answer from before a change. Every way a note can change
// is played here through the server's own tools, then from outside (a file changed on disk and
// seen by the watcher), and after each one the hub list, the lookup and the link graph are
// compared with what a server started from scratch on the same folder answers.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const { makeKb } = require("./fixtures/memory-kb");

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(fn, ms = 4000) { const t0 = Date.now(); for (;;) { if (await fn()) return true; if (Date.now() - t0 > ms) return false; await sleep(20); } }
const OPTS = { readOnly: false, pollMs: 0, maxFileBytes: 200 * 1024, fsync: false };
const INDEX = "---\ntitle: MEMORY\npermalink: main/memory/memory\n---\n# Memory index\n\n## Work\n\n- [[Alpha Hub]] — a hub\n- [[Beta Note]] — a plain note\n";
const HUB_ALONE = "## Work\n- Alpha Hub", NO_HUB = "## Work\n- Alpha Hub\n- Beta Note";

function world(watch) {
  const kb = makeKb();
  kb.write("memory/MEMORY.md", INDEX);
  kb.write("memory/work/alpha-hub.md", "---\ntitle: Alpha Hub\n---\n# Alpha Hub\n\ntext\n");
  kb.write("memory/work/beta-note.md", "---\ntitle: Beta Note\n---\n# Beta Note\n\ntext\n");
  const srv = createMemoryServer({ root: kb.root, watch, ...OPTS });
  const text = async (s, name, args) => (await s.tools.call(name, args)).content[0].text;
  const level1 = (s = srv) => text(s, "memory_index_level", { level: 1 });
  // The same questions asked of a server that has never seen an earlier version.
  const picture = async (s) => {
    const d = s.store.graph();
    const map = (m) => [...m].map(([k, a]) => [k, a.map((n) => n.rel)]).sort((x, y) => (x[0] < y[0] ? -1 : 1));
    return {
      level1: await level1(s), level0: await text(s, "memory_index_level", { level: 0 }),
      list: d.list.map((n) => [n.rel, n.raw]), byPermalink: map(d.byPermalink), byPath: map(d.byPath), byTitle: map(d.byTitle), bySlug: map(d.bySlug),
      incoming: [...d.incoming].map(([k, e]) => [k, e.map((x) => x.from.rel + ">" + x.target).sort()]).sort((x, y) => (x[0] < y[0] ? -1 : 1)),
      links: d.list.map((n) => [n.rel, n.relations.map((r) => { const to = d.resolveLink(r.target); return to ? to.rel : null; })]),
    };
  };
  const same = async (what) => {
    const fresh = createMemoryServer({ root: kb.root, watch: false, ...OPTS, readOnly: true });
    try {
      const a = await picture(srv), b = await picture(fresh);
      assert.deepStrictEqual(a, b, what + ": the running server answers what a fresh one answers");
      const cur = new Set(srv.store.notes());
      const d = srv.store.lookup();
      for (const m of [d.byPermalink, d.byPath, d.byTitle, d.bySlug]) for (const a2 of m.values()) for (const n of a2) assert.ok(cur.has(n), `${what}: a note of an earlier version is still in a map (${n.rel})`);
    } finally { fresh.close(); }
  };
  return { kb, srv, text: (name, args) => text(srv, name, args), level1, same, done: () => { srv.close(); kb.cleanup(); } };
}

test("0.7.5 — through the tools: write, edit, move, rename and delete each refresh the hub list, the lookup maps and the link graph", async () => {
  const w = world(false);
  try {
    assert.strictEqual(await w.level1(), NO_HUB);
    await w.same("at start");

    await w.text("write_note", { title: "Alpha Part", directory: "memory/work", content: "# Alpha Part\n\nUp: [[Alpha Hub]]\n\ntext\n", metadata: { part_of: "Alpha Hub" } });
    assert.strictEqual(await w.level1(), HUB_ALONE, "a part written: a hub");
    await w.same("after a write");

    // An edit that keeps every lookup key (the carried-over path) and takes the hub away.
    const maps = w.srv.store.lookup().byTitle;
    await w.text("edit_note", { identifier: "Alpha Part", operation: "find_replace", find_text: "part_of: Alpha Hub", content: "was_part_of: nothing" });
    await w.text("edit_note", { identifier: "Alpha Part", operation: "find_replace", find_text: "Up: [[Alpha Hub]]", content: "See [[Beta Note]]." });
    assert.strictEqual(w.srv.store.lookup().byTitle, maps, "an edit carries the maps over (otherwise this test does not exercise that path)");
    assert.match(w.srv.store.resolve("Alpha Part").raw, /See \[\[Beta Note\]\]\./, "the lookup gives the edited note");
    assert.strictEqual(await w.level1(), NO_HUB, "the part no longer declares its hub: no hub, at the first call after the edit");
    assert.match(await w.text("build_context", { url: "memory://main/memory/work/beta-note" }), /Alpha Part/, "the link added by the edit is in the graph");
    await w.same("after an edit");

    await w.text("edit_note", { identifier: "Alpha Part", operation: "find_replace", find_text: "was_part_of: nothing", content: "part_of: Alpha Hub" });
    assert.strictEqual(await w.level1(), HUB_ALONE, "and back");
    await w.same("after the edit back");

    // A move to another folder (same file name), then a rename (another file name).
    await w.text("move_note", { identifier: "Alpha Part", destination_path: "memory/elsewhere/alpha-part.md" });
    assert.strictEqual(w.srv.store.lookup().byPath.has("memory/work/alpha-part.md"), false, "the old path is gone from the lookup (the declared permalink is kept by a move, by design)");
    assert.strictEqual(w.srv.store.resolve("Alpha Part").rel, "memory/elsewhere/alpha-part.md");
    assert.strictEqual(await w.level1(), HUB_ALONE, "a moved part is still a part");
    await w.same("after a move");
    await w.text("move_note", { identifier: "memory/work/alpha-hub.md", destination_path: "memory/work/alpha-centre.md" });
    assert.strictEqual(w.srv.store.lookup().bySlug.has("alpha-hub"), false, "the old file name is gone from the lookup");
    assert.strictEqual(w.srv.store.resolve("alpha-centre").title, "Alpha Hub");
    await w.same("after a rename");

    // The hub renamed by its title: the index entry no longer names a hub.
    await w.text("edit_note", { identifier: "alpha-centre", operation: "find_replace", find_text: "title: Alpha Hub", content: "title: Alpha Centre" });
    assert.strictEqual(w.srv.store.resolve("Alpha Hub"), null, "the old title is gone from the lookup");
    assert.strictEqual(await w.level1(), NO_HUB, "a hub under another title is not the index's entry any more");
    await w.same("after a title change");
    await w.text("edit_note", { identifier: "alpha-centre", operation: "find_replace", find_text: "title: Alpha Centre", content: "title: Alpha Hub" });
    assert.strictEqual(await w.level1(), HUB_ALONE);

    await w.text("delete_note", { identifier: "memory/elsewhere/alpha-part.md" });
    assert.strictEqual(w.srv.store.resolve("Alpha Part"), null, "a deleted note is gone from the lookup");
    assert.strictEqual(await w.level1(), NO_HUB, "the part deleted: no hub, at the first call after the delete");
    await w.same("after a delete");
  } finally { w.done(); }
});

test("0.7.5 — from outside: a file created, edited, renamed and removed on disk reaches the hub list and the lookup maps through the watcher", async () => {
  const w = world(true);
  const file = (rel) => path.join(w.kb.root, rel);
  try {
    assert.strictEqual(await w.level1(), NO_HUB);
    assert.strictEqual(w.srv.store.stats().watching, true, "the watcher is on: nothing below is found by a scan asked for by the test");
    const scans = w.srv.store.stats().fullScans;

    fs.writeFileSync(file("memory/work/alpha-part.md"), "---\ntitle: Alpha Part\npart_of: Alpha Hub\n---\n# Alpha Part\n\nUp: [[Alpha Hub]]\n");
    assert.ok(await until(async () => (await w.level1()) === HUB_ALONE), "a part created outside: a hub");
    await w.same("after an outside creation");

    // An outside edit that keeps every lookup key: the maps are carried over, the hub goes.
    const maps = w.srv.store.lookup().byTitle;
    fs.writeFileSync(file("memory/work/alpha-part.md"), "---\ntitle: Alpha Part\n---\n# Alpha Part\n\nOn its own now, see [[Beta Note]].\n");
    assert.ok(await until(async () => (await w.level1()) === NO_HUB), "the part edited outside: no hub");
    assert.strictEqual(w.srv.store.lookup().byTitle, maps, "carried over");
    assert.match(w.srv.store.resolve("Alpha Part").raw, /On its own now/);
    await w.same("after an outside edit");
    fs.writeFileSync(file("memory/work/alpha-part.md"), "---\ntitle: Alpha Part\npart_of: Alpha Hub\n---\n# Alpha Part\n\nUp: [[Alpha Hub]], and back.\n");
    assert.ok(await until(async () => (await w.level1()) === HUB_ALONE), "and back");
    await w.same("after the outside edit back");

    fs.renameSync(file("memory/work/alpha-part.md"), file("memory/work/alpha-piece.md"));
    assert.ok(await until(() => w.srv.store.resolve("alpha-piece") && !w.srv.store.lookup().byPath.has("memory/work/alpha-part.md")), "the rename is seen");
    assert.strictEqual(await w.level1(), HUB_ALONE, "a renamed part is still a part");
    await w.same("after an outside rename");

    fs.unlinkSync(file("memory/work/alpha-piece.md"));
    assert.ok(await until(async () => (await w.level1()) === NO_HUB), "the part removed outside: no hub");
    assert.strictEqual(w.srv.store.resolve("Alpha Part"), null);
    await w.same("after an outside removal");
    assert.strictEqual(w.srv.store.stats().fullScans, scans, "all of it through watcher events");
  } finally { w.done(); }
});
