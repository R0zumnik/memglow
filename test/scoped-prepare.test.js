"use strict";
// A limited token's view is built in pieces (memory-server/scoped.js): others are served meanwhile, the answer is the same.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createStore } = require("../lib/store/store");
const { createTools } = require("../memory-server/tools");
const { createView, createScopes } = require("../memory-server/scoped");
const { maskText } = require("../memory-server/mask");
const { parseTokens } = require("../memory-server/tokens");

const entry = parseTokens({ tokens: [{ name: "a", sha256: "a".repeat(64), read: ["memory/work/acme"] }] }).entries[0];

function setup(t, count, pad = "") {
  const kb = fs.mkdtempSync(path.join(os.tmpdir(), "mg-prep-"));
  t.after(() => fs.rmSync(kb, { recursive: true, force: true }));
  const store = createStore({ root: kb, watch: false, pollMs: 0 });
  const put = (rel, body) => {
    const file = path.join(kb, rel), text = `---\ntitle: ${path.basename(rel, ".md")}\n---\n${body}\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return text;
  };
  for (let i = 0; i < count; i++) put(`memory/work/acme/note-${i}.md`, `see [[garden-diary]] and late-ledger ${i}\n${pad}`);
  put("memory/home/garden-diary.md", "x");
  store.start();
  const write = (rel, body) => { const text = put(rel, body); store.noteWritten(rel, text, fs.statSync(path.join(kb, rel))); };
  return { store, write };
}
const texts = (view) => view.notes().map((n) => n.raw).sort();
const slow = (...a) => { const end = Date.now() + 20; while (Date.now() < end); return maskText(...a); };

test("prepare gives the event loop back, and makes the same view", async (t) => {
  const { store, write } = setup(t, 6);
  const view = createView(store, entry, slow);
  let turns = 0, on = true;
  (function turn() { if (on) { turns++; setImmediate(turn); } })();
  const p = view.prepare();
  assert.ok(p, "a long build is waited for");
  await p;
  on = false;
  assert.ok(turns >= 5, `others ran ${turns} times`);
  assert.strictEqual(view.prepare(), null);
  assert.deepStrictEqual(texts(view), texts(createView(store, entry)));
  write("memory/work/acme/note-1.md", "edited [[garden-diary]]");
  assert.strictEqual(view.prepare(), null, "an edit is not waited for");
  assert.deepStrictEqual(texts(view), texts(createView(store, entry)));
});

test("a hidden note written during the build, or a read during it: nothing stale or half made is served", async (t) => {
  const { store, write } = setup(t, 6);
  const view = createView(store, entry, slow);
  const p = view.prepare();
  write("memory/home/late-ledger.md", "x");
  await p;
  assert.ok(view.notes().every((n) => !n.raw.includes("late-ledger")));
  assert.deepStrictEqual(texts(view), texts(createView(store, entry)));
  write("memory/home/another-hidden.md", "x"); // a new name: everything is masked again
  const q = view.prepare();
  assert.strictEqual(view.notes().length, 6); // asked before the build is over: built at once
  await q;
  assert.deepStrictEqual(texts(view), texts(createView(store, entry)));
});

test("a limited tool call waits for its view, other messages do not", async (t) => {
  const { store } = setup(t, 300, "some words about nothing in particular, over and over. ".repeat(100));
  const scopes = createScopes({ store, tools: createTools({ store, readOnly: true }) });
  const ask = (method, params) => scopes.handleAny(entry, { jsonrpc: "2.0", id: 1, method, params }, {});
  assert.strictEqual(typeof ask("tools/list").then, "undefined");
  const call = { name: "search_notes", arguments: { query: "garden diary late-ledger" } };
  const first = ask("tools/call", call), second = ask("tools/call", call);
  assert.strictEqual(typeof first.then, "function");
  const [a, b] = await Promise.all([first, second]);
  const now = ask("tools/call", call);
  assert.strictEqual(typeof now.then, "undefined");
  assert.deepStrictEqual(a, now);
  assert.deepStrictEqual(b, now);
  assert.ok(!JSON.stringify(now).includes("garden-diary"));
});
