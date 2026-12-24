"use strict";
// The Settings drawer (public/hub.js, 0.7.9): every capability of 0.7.7 that the full-screen graph
// left without a visible door has one — groups and folders, AI settings, the assistant, the display.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const PUBLIC = path.join(__dirname, "..", "public");
const html = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
const hub = require("../public/hub.js");

test("hub: the section shown is the asked one, else the last one, else the first", () => {
  assert.deepStrictEqual(hub.HUB_SECTIONS, ["groups", "ai", "display"]);
  assert.strictEqual(hub.hubSection("ai", "groups"), "ai");
  assert.strictEqual(hub.hubSection(undefined, "display"), "display");
  // The Assistant tab is gone (0.7.13): its name in an old link, a saved tab or a caller opens AI.
  assert.strictEqual(hub.hubSection("assistant", "groups"), "ai");
  assert.strictEqual(hub.hubSection(undefined, "assistant"), "ai");
  assert.strictEqual(hub.hubSection("constructor", "toString"), "groups");
  assert.strictEqual(hub.hubSection("nope", null), "groups");
});

test("hub: arrow keys walk the tabs and wrap", () => {
  assert.strictEqual(hub.hubArrow("groups", "ArrowRight"), "ai");
  assert.strictEqual(hub.hubArrow("groups", "ArrowLeft"), "display");
  assert.strictEqual(hub.hubArrow("display", "ArrowRight"), "groups");
  assert.strictEqual(hub.hubArrow("ai", "Home"), "groups");
  assert.strictEqual(hub.hubArrow("ai", "End"), "display");
  assert.strictEqual(hub.hubArrow("ai", "a"), null);
});

test("hub: the page holds the drawer, its three sections and the two forms of 0.7.7 inside it", () => {
  const start = html.indexOf('<div class="mg-hub" id="mg-hub" hidden>');
  assert.ok(start > 0, "the drawer is in the page, closed");
  const inside = html.slice(start, html.indexOf('id="mg-phone"'));
  hub.HUB_SECTIONS.forEach((s) => {
    assert.ok(inside.includes(`id="mg-hub-tab-${s}"`), "tab " + s);
    assert.ok(inside.includes(`id="mg-hub-${s}" role="tabpanel"`), "pane " + s);
  });
  // Same forms, same ids, same API as 0.7.7 (public/zones.js, public/setup.js): only their place changed.
  assert.match(inside, /id="mg-zones" data-api="\/api\/zones"/);
  assert.match(inside, /id="mg-zones-form"/);
  assert.match(inside, /id="mg-llmset"/);
  assert.match(inside, /id="mg-llmset-form"/);
  // What the Assistant tab led to is at the foot of AI: Memory cost, the assistant's tile, the set-up.
  // Night Shift is the button of the card on top (public/setup.js) and stays under Display → Tools.
  assert.ok(!html.includes("mg-hub-tab-assistant") && !html.includes('id="mg-hub-assistant"'));
  assert.ok(inside.indexOf('id="mg-hub-ai"') < inside.indexOf('data-hub-goto="cost"') && inside.indexOf('data-hub-goto="cost"') < inside.indexOf('id="mg-hub-display"'));
  assert.ok(inside.indexOf('id="mg-llmset-auto"') < inside.indexOf('id="mg-llmset-form"'), "the state of the automatic work comes first");
  assert.match(inside, /data-hub-goto="cost"/);
  assert.match(inside, /data-hub-goto="assistant"/);
  assert.match(inside, /data-hub-click="mem-setup-again"/);
  assert.strictEqual((html.match(/id="mg-zones"/g) || []).length, 1);
  assert.strictEqual((html.match(/id="mg-llmset"/g) || []).length, 1);
});

test("hub: three doors — the bar's button, and the memory's rows first in the stage's Settings", () => {
  assert.match(html, /<button type="button" class="bn-btn mg-head__hub" id="mg-hub-open" aria-haspopup="dialog" aria-controls="mg-hub">/);
  const corps = html.slice(html.indexOf('id="mem-options-corps"'));
  const rows = corps.indexOf('class="mem-options__memoire"'), first = corps.indexOf('<fieldset class="mem-options__section">');
  assert.ok(rows > 0, "the memory's rows open the sheet");
  // The display fieldsets stay in the markup (public/app.js listens to them by id) after the rows:
  // public/hub.js moves them into the drawer's Display tab, folded under "Advanced".
  assert.ok(first > rows, "the memory's rows come before the display controls");
  ["mem-zones", "mem-llmset", "mem-assist", "mem-display"].forEach((id) => assert.ok(corps.slice(rows, first).includes(`id="${id}"`), id));
});

test("hub: one door to Settings — the gear and stage.settings() open the drawer, which says so on the bus", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "hub.js"), "utf8");
  assert.match(js, /gear\.addEventListener\("click", function \(e\) \{ e\.preventDefault\(\); open\(\); \}\)/, "the gear's popover never opens");
  assert.match(js, /BUS\.emit\("hub", \{ open: true, section: current \}\)/);
  assert.match(js, /BUS\.emit\("hub", \{ open: false \}\)/);
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(app, /if \(tiroir && typeof tiroir\.open === "function"\) \{ if \(open !== false\) tiroir\.open\(\); else tiroir\.close\(\); return; \}/);
});

test("hub: no address is built in the script — the forms keep their owners' requests (relayed viewers)", () => {
  const js = fs.readFileSync(path.join(PUBLIC, "hub.js"), "utf8");
  assert.ok(!/fetch\(|XMLHttpRequest|EventSource|["'`]\/api\//.test(js.replace(/\/\*[\s\S]*?\*\//g, "")), "hub.js calls no API");
  const css = fs.readFileSync(path.join(PUBLIC, "hub.css"), "utf8");
  assert.ok(!/url\(/.test(css), "hub.css loads nothing");
});

test("hub: its texts exist in the eight languages", () => {
  const keys = ["hub.groups", "hub.ai", "hub.open"];
  ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"].forEach((l) => {
    const d = JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", l + ".json"), "utf8"));
    keys.forEach((k) => assert.ok(typeof d[k] === "string" && d[k].trim(), l + " " + k));
  });
});

test("hub: served by the viewer, and the legend lists the groups only (the index is the hub of the graph, not a group)", async () => {
  const os = require("os");
  const { createServer } = require("../server.js");
  const { createMemory } = require("../lib/memory");
  const { loadConfig } = require("../lib/config");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-hub-"));
  fs.mkdirSync(path.join(dir, "kb"));
  fs.writeFileSync(path.join(dir, "kb", "MEMORY.md"), "# Memory\n\n- [[a]]\n");
  fs.writeFileSync(path.join(dir, "kb", "a.md"), "---\ntheme: tech\n---\n# A\n");
  const env = { PATH: process.env.PATH, MEMORY_DIR: path.join(dir, "kb"), MEMGLOW_DATA_DIR: path.join(dir, "data"), MEMGLOW_HOME: path.join(dir, "home") };
  const config = loadConfig(env, dir);
  const server = createServer(config, createMemory({ dir: config.memoryDir, config }), { assistantEnv: env });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    for (const f of ["/hub.js", "/hub.css"]) assert.strictEqual((await fetch(base + f)).status, 200, f);
    const page = await (await fetch(base + "/")).text();
    assert.match(page, /<script src="\/hub\.js\?v=[0-9a-f]{10}"><\/script>/);
    assert.match(page, /<link rel="stylesheet" href="\/hub\.css\?v=[0-9a-f]{10}">/);
    const legend = page.slice(page.indexOf('<ul class="mem-legende"'), page.indexOf("</ul>", page.indexOf('<ul class="mem-legende"')));
    assert.ok((legend.match(/class="mem-filtre"/g) || []).length >= 1);
    assert.ok(!/data-theme="index"/.test(legend), "no Index entry in the legend");
  } finally {
    server.close();
    if (server.closeAllConnections) server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// S2 + S3 of the 12-21 critique, three tabs since 0.7.13: tabs that fit a phone, and one grammar for "chosen".
test("hub: three tabs in one row, the first says folders; the chosen tab and the chosen mood share one rule", () => {
  const css = fs.readFileSync(path.join(PUBLIC, "hub.css"), "utf8");
  assert.match(html, /id="mg-hub-tab-groups"[^>]*data-i18n="hub\.groups"/, "the owner looks for folders: the tab says the word");
  assert.match(css, /\.mg-hub__tab \{\s*flex: 1 1 auto; min-width: 0;/, "the row shares its width: nothing scrolls out of a 390 px screen");
  assert.ok(!/\.mg-hub__tabs \{[^}]*overflow-x: auto/.test(css), "the row does not scroll sideways any more");
  assert.match(css, /\.mg-hub__tab\[aria-selected="true"\], \.mg-seg__b\[aria-checked="true"\] \{ background: var\(--mg-accent-soft\)/, "one rule for both");
  assert.ok(!/\.mg-hub__tab\[aria-selected="true"\] \{ background: var\(--mg-ink\)/.test(css), "no cream tab next to green moods");
  for (const l of ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"]) {
    const d = JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", l + ".json"), "utf8"));
    const wide = (t) => Array.from(t).reduce((n, c) => n + (/[\u1100-\uFFDC]/.test(c) ? 2 : 1), 0);
    assert.ok(wide(d["hub.groups"]) + wide(d["hub.ai"]) + wide(d["settings.display"]) <= 38, l + ": three whole names at 390 px");
  }
});

// Found while revising S1: the drawer now opens on a section by itself, asks its owner for the form,
// and the owner answers after a fetch. A reader who had already tapped another tab was pulled back.
test("hub: a form that answers late does not pull the reader back to its tab", () => {
  const vm = require("vm");
  const els = {}, observers = [];
  const mk = (id, extra) => {
    const L = {}, attrs = {};
    const e = Object.assign({ id, hidden: false, tabIndex: 0, children: [], scrollTop: 0, textContent: "",
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      getAttribute: (k) => (k in attrs ? attrs[k] : null), setAttribute: (k, v) => { attrs[k] = String(v); }, hasAttribute: (k) => k in attrs,
      addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); }, click() { (L.click || []).forEach((f) => f({ target: e })); },
      appendChild(c) { e.children.push(c); return c; }, querySelectorAll: () => [], querySelector: () => null, closest: () => null, contains: () => false,
      focus() {}, scrollIntoView() {}, getClientRects: () => [1] }, extra || {});
    els[id] = e;
    return e;
  };
  mk("mg-hub", { hidden: true });
  ["mg-hub-panel", "mg-hub-body", "mg-hub-open", "mg-hub-close", "mg-hub-scrim", "mem-llmset"].forEach((id) => mk(id));
  hub.HUB_SECTIONS.forEach((s) => { mk("mg-hub-tab-" + s); mk("mg-hub-" + s, { hidden: true }); });
  const zones = mk("mg-zones", { hidden: true }), llm = mk("mg-llmset", { hidden: true });
  let asks = 0;
  mk("mem-zones").addEventListener("click", () => { asks++; }); // the owner (zones.js) starts its fetch; it shows the form later
  const fire = (tile) => observers.filter((o) => o.el === tile).forEach((o) => o.fn());
  const bus = { on() {}, emit() {}, t: (k) => k };
  const document = { getElementById: (id) => els[id] || null, body: { classList: { add() {}, remove() {} } }, activeElement: null, contains: () => true,
    documentElement: { getAttribute: () => "dark" }, addEventListener() {} };
  const MutationObserver = function (fn) { this.observe = (el) => observers.push({ el, fn }); };
  const window = { memglow: bus, setTimeout, MutationObserver };
  vm.runInNewContext(fs.readFileSync(path.join(PUBLIC, "hub.js"), "utf8"), { window, document, MutationObserver, Event: function (t) { this.type = t; } });
  bus.hub.open("groups");
  assert.strictEqual(asks, 1, "the drawer asked the owner for the form");
  els["mg-hub-tab-display"].click();
  assert.strictEqual(bus.hub.section(), "display");
  zones.hidden = false; fire(zones); // the fetch answers now
  assert.strictEqual(bus.hub.section(), "display", "the reader stays where they went");
  assert.strictEqual(zones.hidden, true, "the form waits for the next visit");
  // Shown by its owner on its own initiative (first run, a link of the panel): the drawer still follows.
  llm.hidden = false; fire(llm);
  assert.strictEqual(bus.hub.section(), "ai");
  // And an answer that comes while its section is still shown is simply shown.
  els["mg-hub-tab-groups"].click();
  zones.hidden = false; fire(zones);
  assert.strictEqual(bus.hub.section(), "groups");
  assert.strictEqual(zones.hidden, false);
});
