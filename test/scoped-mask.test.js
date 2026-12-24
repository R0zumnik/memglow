"use strict";
// What a limited token reads of a visible note (memory-server/mask.js, scoped.js): no hidden name, no stall, no extra work.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createStore } = require("../lib/store/store");
const { createView } = require("../memory-server/scoped");
const { maskText, hiddenNames } = require("../memory-server/mask");
const { parseTokens } = require("../memory-server/tokens");
const { parseNote } = require("../lib/store/note");

const none = hiddenNames([], []);
const entryOf = (scope) => parseTokens({ tokens: [{ name: "a", sha256: "a".repeat(64), ...scope }] }).entries[0];

/** A folder of notes, its store, and the view of a token limited to memory/work/acme. */
function setup(t, files, scope = { read: ["memory/work/acme"] }) {
  const kb = fs.mkdtempSync(path.join(os.tmpdir(), "mg-mask-"));
  t.after(() => fs.rmSync(kb, { recursive: true, force: true }));
  const put = (rel, body, fm = "") => { fs.mkdirSync(path.dirname(path.join(kb, rel)), { recursive: true }); fs.writeFileSync(path.join(kb, rel), `---\ntitle: ${path.basename(rel, ".md")}\n${fm}---\n${body}\n`); };
  for (const [rel, body, fm] of files) put(rel, body, fm);
  const store = createStore({ root: kb, watch: false, pollMs: 0 }).start();
  const masked = [];
  const view = createView(store, entryOf(scope), (raw, ...a) => { masked.push(/title: (.*)/.exec(raw)[1]); return maskText(raw, ...a); });
  const read = (title) => { const n = view.notes().find((x) => x.title === title); return n && n.raw; };
  return { kb, put, store, view, read, masked };
}

test("masking is linear: a 200 KB line of brackets, slashes or half links takes no time", () => {
  for (const s of ["[[", "[[a|", "[[a]", "](", "](<", "[a](", "/", "a/", "href=\"", "href='x \"", "memory://", "[x]: ", "a-", "-", " \"", "](x \"", "_", "%2F", "<"]) {
    for (const line of [s.repeat(Math.ceil(200000 / s.length)), "a" + s.repeat(Math.ceil(200000 / s.length)) + "b"]) {
      const t0 = process.cpuUsage().user;
      assert.strictEqual(maskText(line, none, () => null), line);
      const ms = (process.cpuUsage().user - t0) / 1000;
      assert.ok(ms < 1500, `${JSON.stringify(s)}: ${Math.round(ms)} ms`);
    }
  }
});

test("reading a note is linear too: a 200 KB line of half links", () => {
  for (const s of ["[[", "[[a|", "[[a#", "- x [[a|"]) {
    const t0 = process.cpuUsage().user;
    parseNote({ rel: "a.md", text: s.repeat(200000 / s.length) });
    assert.ok((process.cpuUsage().user - t0) / 1000 < 3000, s);
  }
});

const HIDDEN = [
  ["memory/home/garden-diary.md", "x"], ["memory/home/ledger.md", "x"], ["memory/home/Blue Heron Plan.md", "x"], ["memory/home/Été Caché.md", "x"],
  ["memory/home/project plan.md", "x"], ["memory/home/keys.md", "x", "permalink: vault/xyzzy-perma\n"], ["memory/home/p.md", "x", "title: Winter Quokka\n"],
];

test("every way to name a hidden note in a visible one is masked", (t) => {
  const forms = [
    "[[garden-diary]]", "[[ ledger ]]", "[[Ledger.md]]", "[[ledger|the book]]", "![[ledger]]", "[[ledger#June]]", "[[ledger^block]]", "[[ledger\\|x]]", "[[a|[[ledger]]", "[[[[ledger]]", "[[memory/home/ledger]]",
    "[[main/memory/home/ledger]]", "[[Blue Heron Plan]]", "[[blue-heron-plan]]", "[[Été Caché]]", "[[vault/xyzzy-perma]]", "[[garden%2Ddiary]]",
    "[x](../../home/garden-diary.md)", "[x](garden%2Ddiary.md)", "[ledger](memory/home/ledger.md)", "[ledger](../../home/ledger.md#top)", "[x](<../../home/Blue Heron Plan.md>)", "[x](../home/Blue%20Heron%20Plan.md)",
    "[x](../../home/Blue Heron Plan.md)", "[x](../../home/project plan.md \"project plan\")", "[x](ledger)", "[x](%6Cedger.md)", "[1]: ../../home/ledger.md", "[1]: <ledger.md>",
    "<a href=\"garden-diary.md\">x</a>", "<a href='ledger.md'>x</a>", "<img src=ledger.md>",
    "memory://memory/home/ledger", "memory://main/memory/home/ledger", "memory://vault/xyzzy-perma", "memory://ledger", "memory://memory/home/*",
    "garden-diary", "GARDEN-DIARY", "garden_diary", "_garden-diary_", "garden-diary's", "garden-diary/x", "ledger.md", "home/ledger", "see memory/home/ledger.", "memory/home/never-written", "vault/xyzzy-perma", "xyzzy-perma",
    "Blue Heron Plan", "Blue Heron Plan.md", "blue heron plan.md", "../home/Blue Heron Plan.md", "project plan.md", "Été Caché", "E\u0301te\u0301 Cache\u0301.md", "ete-cache", "https://notes.example/garden-diary",
  ];
  const body = forms.map((f, i) => `F${i}: ${f} ;`).join("\n");
  const s = setup(t, [...HIDDEN, ["memory/work/acme/main.md", body, "part_of: Blue Heron Plan\nsee: memory/home/ledger.md\nup: project plan\nchild_of: Winter Quokka\nrelated: [garden-diary, \"[[ledger]]\"]\n"]]);
  const text = s.read("main");
  const lines = text.split("\n");
  forms.forEach((f, i) => {
    const l = lines.find((x) => x.startsWith(`F${i}: `));
    assert.doesNotMatch(l, /garden|diary|ledger|heron|project|cache|caché|xyzzy|memory\/home|never|e\u0301/i, `${f} → ${l}`);
    assert.match(l, /\[…\]/, f);
  });
  assert.doesNotMatch(text.slice(0, text.indexOf("F0:")), /garden|ledger|heron|project|quokka/i, "the frontmatter");
});

test("ordinary prose and links between visible notes are left alone", (t) => {
  const body = ["We need a project plan, a ledger and some keys; the garden, the diary.", "and/or, 24/7, client/ledger-free, src/index.js, https://example.org/docs/ledger.md, me@example.org", "[site](https://example.org/a_(b)?x=1#y) [mail](mailto:a@example.org) [top](#top) [[second]] [[second|two]] [x](second.md) [y](../acme/second.md) memory://second",
    "`a[0][1]` [[not closed", "x]] [ ] [x] todo", "memory/work/acme/second.md and acme/second", "[[nowhere]] 100% _done_"].join("\n");
  const s = setup(t, [...HIDDEN, ["memory/work/acme/main.md", body, "status: done\ntags: [home, keys]\n"], ["memory/work/acme/second.md", "x"]]);
  assert.strictEqual(s.read("main"), s.store.resolve("memory/work/acme/main").raw);
});

test("a hidden note with the same name changes nothing between two visible notes", (t) => {
  const body = "see [[main]] and [[Main Topic]], [x](main.md), [x](Main%20Topic.md), memory://main, main.md, Main Topic, [[memory/work/acme/main]], [[vault/shared-perma]] vault/shared-perma";
  const s = setup(t, [["memory/work/acme/main.md", "x"], ["memory/work/acme/topic.md", "x"], ["memory/work/acme/second.md", body]]);
  fs.writeFileSync(path.join(s.kb, "memory/work/acme/topic.md"), "---\ntitle: Main Topic\npermalink: vault/shared-perma\n---\nx\n");
  s.store.scan();
  const before = s.read("second");
  assert.ok(before.includes(body));
  s.put("memory/home/main.md", "x");
  s.put("a/Main Topic.md", "x", "permalink: vault/shared-perma\n");
  s.store.scan();
  assert.strictEqual(s.read("second"), before);
  s.put("memory/work/acme/second.md", "[[memory/home/main]] [x](../../home/main.md)");
  s.store.scan();
  assert.doesNotMatch(s.read("second"), /home/i, "the hidden one, named by its path, is still masked");
});

test("a note is masked again only when it, or the set of names, changed", (t) => {
  const s = setup(t, [["memory/home/garden-diary.md", "x"], ["memory/work/acme/main.md", "garden-diary walrus-log"], ["memory/work/acme/second.md", "x"]]);
  const after = (f) => { s.masked.length = 0; if (f) { f(); s.store.scan(); } s.view.notes(); return [...s.masked].sort(); };
  assert.deepStrictEqual(after(), ["main", "second"]);
  assert.deepStrictEqual(after(), []);
  assert.deepStrictEqual(after(() => s.put("memory/home/garden-diary.md", "a longer text")), [], "an edit of a hidden note");
  assert.deepStrictEqual(after(() => s.put("memory/work/acme/second.md", "a longer text")), ["second"]);
  assert.match(s.read("main"), /walrus-log/);
  assert.deepStrictEqual(after(() => s.put("memory/home/walrus-log.md", "x")), ["main", "second"], "a new hidden name");
  assert.doesNotMatch(s.read("main"), /walrus/);
  assert.deepStrictEqual(after(() => fs.renameSync(path.join(s.kb, "memory/home/walrus-log.md"), path.join(s.kb, "memory/work/acme/walrus-log.md"))), ["main", "second", "walrus-log"], "it changed side");
  assert.match(s.read("main"), /walrus-log/);
});

test("a symbolic link in a visible folder does not show a hidden note", { skip: process.platform === "win32" }, (t) => {
  const s = setup(t, [["memory/home/ledger.md", "wombat"], ["memory/work/acme/main.md", "x"]]);
  fs.symlinkSync("../../home/ledger.md", path.join(s.kb, "memory/work/acme/alias.md"));
  fs.symlinkSync("main.md", path.join(s.kb, "memory/work/acme/same.md"));
  s.store.scan();
  assert.ok(s.store.notes().some((n) => n.rel === "memory/work/acme/alias.md"));
  assert.deepStrictEqual(s.view.notes().map((n) => n.rel).sort(), ["memory/work/acme/main.md", "memory/work/acme/same.md"]);
});
