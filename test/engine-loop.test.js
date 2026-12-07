"use strict";
// Changes kept by the engine improvement loop (docs/LOOP-JOURNAL-ENGINE.md): one test per round.
const test = require("node:test");
const assert = require("node:assert");
const { createStore } = require("../lib/store/store");
const { createSearch } = require("../lib/store/search");
const { makeKb } = require("./fixtures/memory-kb");

function setup(extra = {}) {
  const kb = makeKb();
  for (const [rel, text] of Object.entries(extra)) kb.write(rel, text);
  const store = createStore({ root: kb.root, watch: false, pollMs: 0, maxFileBytes: 200 * 1024 }).start();
  const engine = createSearch(store);
  const ids = (args) => engine.search(args).results.map((h) => h.note.permalink);
  return { kb, store, engine, ids, done: () => { store.stop(); kb.cleanup(); } };
}

test("round 1 — a title search with no full match lists the titles holding some of its words, never an empty page", () => {
  const s = setup({
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n# Memory index\n\n- one line per note\n",
    "memory/notes/memory-live-view.md": "---\ntitle: Memory live view\n---\na page\n",
  });
  try {
    const got = s.ids({ query: "MEMORY index", search_type: "title" });
    assert.strictEqual(got[0], "main/memory/memory", "the one-word title named in full comes first");
    assert.ok(got.includes("main/memory/notes/memory-live-view"), "a longer title holding the word follows");
    // A real title match is never mixed with partial ones.
    assert.deepStrictEqual(s.ids({ query: "Memory live", search_type: "title" }), ["main/memory/notes/memory-live-view"]);
    assert.deepStrictEqual(s.ids({ query: "zzzunknown qqqword", search_type: "title" }), [], "no shared word: still empty");
    assert.deepStrictEqual(s.ids({ query: "zzzunknown", search_type: "title" }), [], "a single word is never relaxed");
  } finally { s.done(); }
});
