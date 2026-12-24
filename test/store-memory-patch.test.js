"use strict";
// The levers' note graph patched after an edit (memory-server/store-memory.js) is the graph a full rebuild gives.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createStore } = require("../lib/store/store");
const { createStoreMemory } = require("../memory-server/store-memory");

function setup(t) {
  const kb = fs.mkdtempSync(path.join(os.tmpdir(), "mg-patch-"));
  t.after(() => fs.rmSync(kb, { recursive: true, force: true }));
  const file = (rel) => path.join(kb, rel);
  const store = createStore({ root: kb, watch: false, pollMs: 0, maxFileBytes: 4000 });
  let clock = 1700000000;
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(file(rel)), { recursive: true });
    fs.writeFileSync(file(rel), text);
    fs.utimesSync(file(rel), ++clock, clock);
    store.scan();
  };
  return { kb, file, store, put };
}
const view = (m) => {
  const { generated, ...graph } = m.graph();
  return { graph, notes: m.ids().map((id) => [id, m.fileOf(id), m.statOf(id), m.rawBody(id), m.textOf(id)]) };
};

test("patched graph = rebuilt graph over edits, adds, renames, link changes and deletes", (t) => {
  const { kb, file, store, put } = setup(t);
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const NAMES = Array.from({ length: 12 }, (_, i) => `note-${i}`);
  const DIRS = ["memory", "memory/a", "memory/b"];
  const note = () => `---\ntitle: T${rnd(5)}\ndescription: d${rnd(3)}\n---\nbody ${rnd(1000)} [[${NAMES[rnd(12)]}]]\n`;
  for (let i = 0; i < 10; i++) put(`${DIRS[i % 3]}/${NAMES[i]}.md`, note());
  put("memory/b/note-1.md", note()); // the same id twice: the first in walk order wins
  put("elsewhere/outside.md", note());
  const config = { themes: [{ id: "x" }], themeByFolder: [["a", "x"]] };
  const patched = createStoreMemory({ store, memoryDir: path.join(kb, "memory"), config });
  const rebuilt = createStoreMemory({ store, memoryDir: path.join(kb, "memory"), config, incremental: false });
  assert.deepStrictEqual(view(patched), view(rebuilt));

  const rels = () => store.notes().map((n) => n.rel).filter((r) => !store.isSymlink(r)).sort();
  const text = (rel) => fs.readFileSync(file(rel), "utf8");
  const steps = {
    body: (r) => put(r, text(r) + `more ${rnd(1000)}\n`),
    space: (r) => put(r, text(r) + "  \n"), // same body once normalised: the date stays
    frontmatter: (r) => put(r, text(r).replace(/title: .*/, "title: T" + rnd(9))),
    theme: (r) => put(r, text(r).replace("---\n", "---\ntheme: x\nsubtheme: s" + rnd(3) + "\n")),
    link: (r) => put(r, text(r) + `[[${NAMES[rnd(12)]}]]\n`),
    unlink: (r) => put(r, text(r).replace(/\[\[[^\]]*\]\]/, "gone")),
    permalink: (r) => put(r, `---\npermalink: p/${rnd(1000)}\n---\nx [[${NAMES[rnd(12)]}]]\n`),
    add: () => put(`${DIRS[rnd(3)]}/${NAMES[rnd(12)]}.md`, note()),
    addOutside: () => put(`elsewhere/o-${rnd(4)}.md`, note()),
    remove: (r) => { fs.unlinkSync(file(r)); store.scan(); },
    rename: (r) => { fs.renameSync(file(r), file(path.posix.join(path.posix.dirname(r), NAMES[rnd(12)] + ".md"))); store.scan(); },
    tooLarge: (r) => put(r, "x".repeat(5000)), // not indexed by the store, still listed
    back: () => put("memory/a/note-4.md", note()),
    symlink: (r) => { const l = file(`memory/a/${NAMES[rnd(12)]}.md`); try { fs.lstatSync(l); return; } catch { /* free */ } fs.mkdirSync(path.dirname(l), { recursive: true }); fs.symlinkSync(file(r), l); store.scan(); },
  };
  const names = Object.keys(steps), done = new Set();
  let reused = 0;
  for (let i = 0; i < 400; i++) {
    const list = rels(), before = patched.graph().links;
    // Edits come back often, as in real use.
    const name = rnd(2) ? "body" : names[rnd(names.length)];
    if (!list.length) steps.add();
    else steps[name](list[rnd(list.length)]);
    done.add(name);
    if (rnd(4) === 0 && rels().length) steps.body(rels()[0]); // two changes between two looks
    // Both are asked at each step: the date rule compares with what was seen last.
    assert.deepStrictEqual(view(patched), view(rebuilt), `step ${i} ${name}`);
    if (patched.graph().links === before) reused++;
  }
  assert.strictEqual(done.size, names.length);
  assert.ok(reused > 0);
});

test("a body-only edit keeps the links; a new link does not", (t) => {
  const { kb, store, put } = setup(t);
  put("memory/a.md", "[[b]]\n");
  put("memory/b.md", "x\n");
  const memory = createStoreMemory({ store, memoryDir: path.join(kb, "memory") });
  const first = memory.graph();
  put("memory/a.md", "[[b]] more\n");
  const second = memory.graph();
  assert.notStrictEqual(second, first);
  assert.strictEqual(second.links, first.links, "not made again");
  assert.strictEqual(second.nodes[1], first.nodes[1]);
  put("memory/b.md", "[[a]]\n");
  assert.notStrictEqual(memory.graph().links, first.links);
});
