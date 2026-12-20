"use strict";
// 0.7.8 "Souffle" — what the integration of the five areas added to the shared files
// (docs/DESIGN-DIRECTION.md, § 12): the stage's wider API, the view offset under a page fixed to
// the window, the tokens promoted from the areas, part_of and whole descriptions on /api/note,
// GET /api/titles behind the viewer's guard.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createServer } = require("../server");
const { createMemory, parseFrontmatter } = require("../lib/memory");
const { loadConfig } = require("../lib/config");
const app = require("../public/app.js");
const note = require("../public/note.js");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const PASSWORD = "correct horse battery";
const basic = (p) => "Basic " + Buffer.from("memglow:" + p).toString("base64");

function start(env, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-int-"));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-int-data-"));
  const config = loadConfig({ MEMORY_DIR: dir, MEMGLOW_DATA_DIR: dataDir, ...env }, os.tmpdir());
  const memory = createMemory({ dir, config, pollMs: 500 });
  const server = createServer(config, memory);
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

test("integration: the view offset counts only what the note's page covers of the stage", () => {
  // 1440 px: the stage ends at 1092, the page (592) is fixed on the window's right edge, over the 348 px dock.
  assert.strictEqual(app.pageSurScene({ left: 0, right: 1092 }, 592, 1440), 244);
  assert.strictEqual(app.pageSurScene({ left: 0, right: 932 }, 592, 1280), 244);
  // Not fixed (under 1100 px): the page sits on the stage's own right edge, whole.
  assert.strictEqual(app.pageSurScene({ left: 0, right: 900 }, 400, 0), 400);
  assert.strictEqual(app.pageSurScene({ left: 0, right: 500 }, 300, 1440), 0, "a page that does not reach the stage covers nothing");
  assert.strictEqual(app.pageSurScene({ left: 0, right: 1440 }, 592, 1440), 592, "never more than the page");
  assert.strictEqual(app.pageSurScene(null, 592, 1440), 0);
  assert.strictEqual(app.decalageVue(1092, app.pageSurScene({ left: 0, right: 1092 }, 592, 1440), false), 122, "half of what is covered");
  const js = read("public/app.js");
  assert.match(js, /pageSurScene\(el\.getBoundingClientRect\(\), panneau\.offsetWidth, getComputedStyle\(panneau\)\.position === "fixed" \? window\.innerWidth : 0\)/);
});

test("integration: memglow.stage offers search, settings, recenter, screen and locate — the phone clicks no stage control", () => {
  const js = read("public/app.js"), phone = read("public/phone.js");
  for (const m of ["search: function() {", "settings: function(open) {", "recenter: recentrer,", "screen: function(id) {", "locate: function(id) {"]) assert.ok(js.includes(m), m);
  assert.match(phone, /BUS\.stage\.search\(\)/);
  assert.match(phone, /BUS\.stage\.settings\(\)/);
  const doc = read("docs/DESIGN-DIRECTION.md");
  for (const m of [".search()", ".settings(open = true)", ".recenter()", ".screen(id)", ".locate(id)", "--stage-page-w"]) assert.ok(doc.includes(m), "documented: " + m);
});

test("integration: the tokens the areas asked for — an added line's ground, the note's width, the theme wash", () => {
  const css = read("public/tokens.css"), noteCss = read("public/note.css"), live = read("public/live.css");
  assert.strictEqual(css.split("--mg-ok-soft:").length - 1, 3, "paper, system dark, chosen dark");
  assert.match(css, /--mg-note-w: 37rem;/);
  assert.match(css, /--th-wash: color-mix\(in oklab, var\(--th, var\(--mg-accent\)\) var\(--mg-th-wash-mix\), var\(--mg-surface\)\);/);
  assert.match(noteCss, /--note-plus-soft: var\(--mg-ok-soft\);/);
  assert.ok(!/37rem/.test(noteCss) && !/--mg-read-w/.test(live), "no copy of the page's width left in an area");
  assert.match(live, /--live-note-w: var\(--stage-page-w, 0px\)/);
  // Under a page, the dock is not there for a keyboard either; the phone's sentence is not cut.
  assert.match(read("public/shell.css"), /\.mg-note-open \.mg-dock \{ opacity: 0; visibility: hidden;/);
  assert.match(read("public/phone.css"), /\.mg-pulse \{[^}]*-webkit-line-clamp: 2;/);
  assert.ok(!/mg-leaving/.test(read("public/shell.css") + read("public/core.js")), "the reload's fade is gone");
  // At rest the one loop of the chrome (the brand's breath) is transform and opacity only: no repaint per frame.
  const shell = read("public/shell.css");
  assert.match(shell, /@keyframes mg-breathe \{ 0%, 100% \{ transform: scale\(1\); \} 50% \{ transform: scale\(1\.12\); \} \}/);
  assert.match(shell, /@keyframes mg-halo \{ 0%, 100% \{ transform: scale\(1\); opacity: 1; \} 50% \{ transform: scale\(1\.16\); opacity: \.45; \} \}/);
  assert.match(shell, /\.mg-brand__dot, \.mg-brand__dot::after, \.mg-enter/, "both still under reduced motion");
});

test("integration: a description written over several lines is read whole; part_of and parent are read", () => {
  const fm = (s) => parseFrontmatter(s).fm;
  assert.strictEqual(fm("---\ndescription: one two\n  three four\n  five\ntheme: tech\n---\nx").description, "one two three four five");
  assert.strictEqual(fm("---\ndescription: >-\n  folded one\n  folded two\ntitle: T\n---\nx").description, "folded one folded two");
  assert.strictEqual(fm("---\ndescription: |\n  a\n  b\n---\nx").description, "a b");
  assert.strictEqual(fm("---\ndescription: \"quoted: start\n  and end\"\n---\nx").description, "quoted: start and end");
  const plain = fm("---\ndescription: plain\nmetadata:\n  node_type: memory\n  description: inner\ntitle: T\n---\nx");
  assert.strictEqual(plain.description, "plain"); assert.strictEqual(plain.title, "T");
  assert.strictEqual(fm("---\ndescription:\nmetadata:\n  node_type: memory\n---\nx").description, "");
  assert.strictEqual(fm("---\npart_of: \"[[Hub Note|the hub]]\"\n---\nx").part_of, "Hub Note");
  assert.strictEqual(fm("---\nparent: hub\n---\nx").part_of, "hub");
});

test("integration: /api/note sends part_of when the hub exists; /api/titles is a small list behind the viewer's guard", async () => {
  const { server, base } = await start({ MEMGLOW_PASSWORD: PASSWORD }, {
    "hub.md": "---\ntitle: The hub\ntheme: tech\n---\n[[hub-part]]\n",
    "hub-part.md": "---\npart_of: Hub\ndescription: first line\n  second line\n---\ntext, password: hunter2hunter2\n",
    "orphan.md": "---\npart_of: nowhere\n---\ntext\n",
    "self.md": "---\npart_of: self\n---\ntext\n",
  });
  try {
    const h = { Authorization: basic(PASSWORD) };
    assert.strictEqual((await fetch(base + "/api/titles")).status, 401, "no password, no titles");
    assert.strictEqual((await fetch(base + "/api/titles", { headers: { Authorization: basic("wrong password!") } })).status, 401);
    assert.strictEqual((await fetch(base + "/api/titles", { method: "POST", headers: h })).status, 404, "read only");
    const res = await fetch(base + "/api/titles", { headers: h });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get("cache-control"), "no-store");
    const text = await res.text(), t = JSON.parse(text);
    assert.deepStrictEqual(t.notes.map((n) => Object.keys(n).sort().join()), t.notes.map(() => "id,label,theme"), "ids, labels and themes — nothing else");
    assert.deepStrictEqual(t.notes.map((n) => n.id).sort(), ["hub", "hub-part", "orphan", "self"]);
    assert.strictEqual(t.notes.find((n) => n.id === "hub").label, "The hub");
    assert.ok(!/hunter2|second line|mtime|rel|folder/.test(text), "no content, no path");
    const part = await (await fetch(base + "/api/note/hub-part", { headers: h })).json();
    assert.strictEqual(part.part_of, "hub", "resolved to the note's id, case aside");
    assert.strictEqual(part.description, "first line second line");
    assert.ok(!("part_of" in await (await fetch(base + "/api/note/orphan", { headers: h })).json()), "a hub that does not exist is not sent");
    assert.ok(!("part_of" in await (await fetch(base + "/api/note/self", { headers: h })).json()));
    assert.ok(!("part_of" in await (await fetch(base + "/api/note/hub", { headers: h })).json()));
    const g = await (await fetch(base + "/api/graph", { headers: h })).json();
    assert.ok(g.nodes.every((n) => !("part_of" in n) && !("partOf" in n)), "the graph stays as small as it was");
  } finally { server.close(); }
});

test("integration: the note's page takes the declared hub first", () => {
  const r = note.noteRelations({ id: "x-core", part_of: "hub", outgoing: ["other"], incoming: [], body: "Up: [[other]]\n\ntext" });
  assert.strictEqual(r.hub, "hub");
  assert.strictEqual(note.noteRelations({ id: "x", part_of: "x", outgoing: [], incoming: [], body: "" }).hub, null);
});
