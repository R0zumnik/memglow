"use strict";
// "Groups and folders": the chips under a group tell it from the others (the distinguishing path,
// not the same top folder under four groups), and the first-run list of AI tools is translated.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zones = require("../lib/zones.js");
const zonesPage = require("../public/zones.js");
const setup = require("../public/setup.js");

test("folders that tell the groups apart: the shortest path no other group has notes under", () => {
  const d = zones.distinctFolders({
    home: ["project/home/heating", "project/home/heating", "project/home", "reference/house"],
    work: ["project/work", "reference/office", "work"],
    tech: ["project/tools", "feedback", "reference/tools/a", "reference/tools/b"],
    empty: [],
  });
  assert.deepStrictEqual(d.home, { folders: ["project/home", "reference/house"], more: 0 });
  assert.deepStrictEqual(d.work, { folders: ["project/work", "reference/office", "work"], more: 0 });
  assert.deepStrictEqual(d.tech, { folders: ["feedback", "project/tools", "reference/tools"], more: 0 });
  assert.deepStrictEqual(d.empty, { folders: [], more: 0 });
  // Nothing shared: the top folder is enough, as before.
  assert.deepStrictEqual(zones.distinctFolders({ a: ["x/y/z", "x"], b: ["w/y"] }), { a: { folders: ["x"], more: 0 }, b: { folders: ["w"], more: 0 } });
  // The same folder to the end in two groups (groups set by a key in the notes): the whole folder.
  assert.deepStrictEqual(zones.distinctFolders({ a: ["x/y"], b: ["x/y"] }).a.folders, ["x/y"]);
  // A group whose notes sit above another's folder keeps its own level.
  assert.deepStrictEqual(zones.distinctFolders({ a: ["x"], b: ["x/y"] }), { a: { folders: ["x"], more: 0 }, b: { folders: ["x/y"], more: 0 } });
  // Many folders: the fullest are listed, the rest counted. Notes at the root have no folder.
  const many = [];
  for (let i = 0; i < 11; i++) for (let k = 0; k <= i; k++) many.push("p/f" + String(i).padStart(2, "0"));
  const m = zones.distinctFolders({ a: many.concat(["", null]), b: ["p/other"] });
  assert.strictEqual(m.a.folders.length, 8);
  assert.strictEqual(m.a.more, 3);
  assert.ok(m.a.folders.includes("p/f10") && !m.a.folders.includes("p/f00"), "the fullest folders are the ones listed");
  assert.deepStrictEqual(m.a.folders, m.a.folders.slice().sort());
  assert.deepStrictEqual(zones.distinctFolders(null), {});
});

test("the overview of the groups carries those folders and how many more there are", () => {
  const config = { themes: [{ id: "home", label: "Home", color: "#112233" }, { id: "work", label: "Work", color: "#445566" }] };
  const notes = [
    { theme: "home", folder: "project/home" }, { theme: "home", folder: "project/home/sub" },
    { theme: "work", folder: "project/work" }, { theme: "nowhere", folder: "x" },
  ];
  const o = zones.overview(config, notes, { work: "Office" });
  assert.deepStrictEqual(o[0], { id: "home", label: "Home", defaultLabel: "Home", color: "#112233", notes: 2, folders: ["project/home"], foldersMore: 0 });
  assert.deepStrictEqual(o[1], { id: "work", label: "Office", defaultLabel: "Work", color: "#445566", notes: 1, folders: ["project/work"], foldersMore: 0 });
  assert.deepStrictEqual(zones.overview({}, notes), []);
});

test("the page shows the paths, and \"+ n\" when folders are left out", () => {
  const T = zonesPage.defaultZonesT || ((k) => k);
  const html = zonesPage.zonesRender({ defined: false, themes: [{ id: "w", label: "W", defaultLabel: "W", notes: 9, folders: ["project/work", "a<b"], foldersMore: 3 }] }, T);
  assert.match(html, /project\/work<\/li>/);
  assert.match(html, /a&lt;b<\/li>/);
  assert.match(html, /<li class="mg-zones__more">\+ 3<\/li>/);
  const none = zonesPage.zonesRender({ defined: false, themes: [{ id: "w", label: "W", defaultLabel: "W", notes: 9, folders: ["f"] }] }, T);
  assert.ok(!/mg-zones__more/.test(none));
});

test("first run: \"Other MCP client\" is a sentence, translated in every language; product names are not", () => {
  const T = (k) => "<" + k + ">";
  assert.strictEqual(setup.setupClientName({ id: "other-mcp", label: "Other MCP client" }, T), "<setup.clientOther>");
  assert.strictEqual(setup.setupClientName({ id: "cursor", label: "Cursor" }, T), "Cursor");
  assert.strictEqual(setup.setupClientName({ id: "other-mcp", label: "x" }), "Other MCP client");
  const s = { clients: { list: [{ id: "cursor", label: "Cursor", kind: "mcp" }, { id: "other-mcp", label: "Other MCP client", kind: "mcp" }], chosen: [], locked: false } };
  const html = setup.setupRenderClients(s, [], "", T);
  assert.ok(html.includes("&lt;setup.clientOther&gt;") && html.includes("Cursor") && !html.includes("Other MCP client"));
  const dir = path.join(__dirname, "..", "public", "i18n");
  const seen = new Set();
  for (const l of ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"]) {
    const v = JSON.parse(fs.readFileSync(path.join(dir, l + ".json"), "utf8"))["setup.clientOther"];
    assert.ok(typeof v === "string" && /MCP/.test(v), l);
    seen.add(v);
  }
  assert.strictEqual(seen.size, 8, "eight languages, eight wordings");
  assert.strictEqual(setup.EN_SETUP["setup.clientOther"], "Other MCP client");
});
