"use strict";
// Display settings in two levels (public/hub.js, 0.7.11): moods first, the physics folded under "Advanced".
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const PUBLIC = path.join(__dirname, "..", "public");
const html = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
const hub = require("../public/hub.js");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];

test("settings: three moods, each setting several controls that exist on the stage", () => {
  assert.deepStrictEqual(Object.keys(hub.HUB_PRESETS), ["calm", "balanced", "detailed"]);
  Object.values(hub.HUB_PRESETS).forEach((p) => {
    assert.ok(Object.keys(p).length >= 5, "several values at once");
    Object.keys(p).forEach((k) => assert.ok(html.includes(`id="mem-${k}"`), "mem-" + k));
  });
});

test("settings: a mood is recognised from the values, else it is custom", () => {
  const bal = Object.assign({}, hub.HUB_PRESETS.balanced);
  assert.strictEqual(hub.hubPresetMatch(bal), "balanced");
  assert.strictEqual(hub.hubPresetMatch(Object.assign({}, hub.HUB_PRESETS.calm, { lueur: 0.62 })), "calm", "slider rounding tolerated");
  assert.strictEqual(hub.hubPresetMatch(Object.assign({}, hub.HUB_PRESETS.detailed)), "detailed");
  assert.strictEqual(hub.hubPresetMatch(Object.assign({}, bal, { lueur: 1.6 })), null);
  assert.strictEqual(hub.hubPresetMatch(Object.assign({}, bal, { noms: "tous" })), null);
  assert.strictEqual(hub.hubPresetMatch({}), null);
});

test("settings: the fresh install shows the Balanced mood (its values are the defaults)", () => {
  const val = (id) => { const m = html.match(new RegExp(`id="mem-${id}"[^>]*value="([^"]+)"`)); return m ? parseFloat(m[1]) : null; };
  assert.strictEqual(val("lueur"), hub.HUB_PRESETS.balanced.lueur);
  assert.strictEqual(val("opacite-liens"), hub.HUB_PRESETS.balanced["opacite-liens"]);
  assert.strictEqual(val("vitesse"), hub.HUB_PRESETS.balanced.vitesse);
});

test("settings: the Display tab has moods, theme, essentials, a folded Advanced, tools; no 'Open' hop", () => {
  const pane = html.slice(html.indexOf('id="mg-hub-display"'));
  ["data-preset=\"calm\"", "data-preset=\"balanced\"", "data-preset=\"detailed\"", "data-theme-pick=\"light\"", "data-theme-pick=\"dark\"",
    "mg-set-slot-essentials", "mg-set-slot-advanced", "mg-set-slot-tools"].forEach((k) => assert.ok(pane.includes(k), k));
  assert.match(pane, /<details class="mg-set__adv" id="mg-set-adv">/, "Advanced is folded by default");
  assert.ok(!html.includes("mg-hub-display-open"), "the 'Open' hop is gone");
  assert.ok(html.includes('id="mem-display"'), "the gear's sheet opens the tab");
});

test("settings: hub.js applies through the controls' own events and calls no API", () => {
  const js = fs.readFileSync(path.join(PUBLIC, "hub.js"), "utf8");
  assert.match(js, /fire\(e, "input"\)/);
  assert.match(js, /fire\(e, "change"\)/);
  const keys = Array.from(js.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/"(memglow\.[\w.]+)"/g)).map((m) => m[1]);
  assert.deepStrictEqual(keys, ["memglow.hub.section"], "the settings' persistence stays with the stage; the drawer only remembers its last section");
});

test("settings: new texts exist in the eight languages, French in the tu voice", () => {
  const keys = ["mood", "presetCalm", "presetBalanced", "presetDetailed", "presetNote.calm", "presetNote.balanced", "presetNote.detailed", "presetNote.custom",
    "essentials", "theme", "themePaper", "themeInk", "advanced", "advancedHint", "tools"].map((k) => "settings." + k);
  LANGS.forEach((l) => {
    const d = JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", l + ".json"), "utf8"));
    keys.forEach((k) => assert.ok(typeof d[k] === "string" && d[k].trim(), l + " " + k));
  });
  const fr = JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", "fr.json"), "utf8"));
  assert.ok(!/\b(vous|votre|vos)\b/i.test(keys.map((k) => fr[k]).join(" ")));
  assert.strictEqual(fr["settings.presetCalm"], "Calme");
  assert.strictEqual(fr["settings.presetBalanced"], "Équilibré");
  assert.strictEqual(fr["settings.presetDetailed"], "Détaillé");
});

// M1 of the 12-21 critique: the stage restores the saved view after hub.js's first paint and sets its
// controls WITHOUT firing events. The mood shown must follow: on the stage's "stage:settings" event,
// and each time the Display tab is shown.
function fakeHubPage() {
  const vm = require("vm");
  const els = {}, docL = {};
  const mk = (id, extra) => {
    const L = {}, attrs = {};
    const e = Object.assign({
      id, hidden: false, value: "", checked: false, type: "", textContent: "", tabIndex: 0, children: [], scrollTop: 0,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      getAttribute: (k) => (k in attrs ? attrs[k] : null), setAttribute: (k, v) => { attrs[k] = String(v); }, hasAttribute: (k) => k in attrs,
      addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); }, dispatchEvent: (ev) => { (L[ev.type] || []).forEach((f) => f(ev)); return true; },
      click() { (L.click || []).forEach((f) => f({ target: e })); },
      appendChild(c) { e.children.push(c); return c; }, querySelectorAll: () => [], querySelector: () => null, closest: () => null, contains: () => false,
      focus() {}, scrollIntoView() {}, getClientRects: () => [1],
    }, extra || {});
    els[id] = e;
    return e;
  };
  const presets = ["calm", "balanced", "detailed"].map((p) => { const b = mk("preset-" + p); b.setAttribute("data-preset", p); return b; });
  const themes = ["light", "dark"].map((t) => { const b = mk("theme-" + t); b.setAttribute("data-theme-pick", t); return b; });
  const hubEl = mk("mg-hub", { hidden: true, querySelectorAll: (sel) => (sel === "[data-preset]" ? presets : sel === "[data-theme-pick]" ? themes : []) });
  ["mg-hub-panel", "mg-hub-body", "mg-set-note", "mg-set-slot-essentials", "mg-set-slot-advanced", "mg-set-slot-tools", "mg-hub-open", "mg-hub-close", "mg-hub-scrim"].forEach((id) => mk(id));
  mk("mem-options-corps", { querySelectorAll: () => [], children: [] });
  hub.HUB_SECTIONS.forEach((s) => { mk("mg-hub-tab-" + s); mk("mg-hub-" + s, { hidden: true }); });
  ["lueur", "opacite-liens", "vitesse"].forEach((k) => mk("mem-" + k, { type: "range", value: String(hub.HUB_PRESETS.balanced[k]) }));
  mk("mem-noms", { value: "aucun" }); mk("mem-liens", { value: "masques" }); mk("mem-fond", { value: "profond" });
  mk("mem-rotation", { checked: true }); mk("mem-influx", { checked: false });
  const busL = {}, last = {};
  const bus = {
    on(n, f, replay) { (busL[n] = busL[n] || []).push(f); if (replay && n in last) f(last[n]); },
    emit(n, d) { last[n] = d; (busL[n] || []).forEach((f) => f(d)); },
    t: (k) => k, theme: { get: () => "dark", set() {} },
  };
  const document = {
    getElementById: (id) => els[id] || null, body: { classList: { add() {}, remove() {} } }, activeElement: null, contains: () => true,
    documentElement: { getAttribute: () => "dark" }, addEventListener: (t, f) => { (docL[t] = docL[t] || []).push(f); },
  };
  const window = { memglow: bus, setTimeout, matchMedia: null };
  vm.runInNewContext(fs.readFileSync(path.join(PUBLIC, "hub.js"), "utf8"), { window, document, Event: function (type) { this.type = type; } });
  const shown = () => presets.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.getAttribute("data-preset")).join(",");
  const setCalm = () => { els["mem-lueur"].value = "0.6"; els["mem-opacite-liens"].value = "0.8"; els["mem-vitesse"].value = "0.6"; els["mem-liens"].value = "masques"; els["mem-rotation"].checked = false; };
  return { els, bus, shown, setCalm };
}

test("settings: the mood follows values the stage set without an event (saved view restored after the first paint)", () => {
  const p = fakeHubPage();
  assert.strictEqual(p.shown(), "balanced", "first paint: the defaults");
  p.setCalm(); // what the stage does once /api/view has answered: values, no input/change event
  assert.strictEqual(p.shown(), "balanced", "nothing told the drawer yet");
  p.bus.emit("stage:settings", {});
  assert.strictEqual(p.shown(), "calm", "repainted on the stage's event");
  assert.strictEqual(p.els["mg-set-note"].textContent, "settings.presetNote.calm");
});

test("settings: the mood is read again each time the Display tab is shown", () => {
  const p = fakeHubPage();
  p.setCalm();
  p.bus.hub.open("display");
  assert.strictEqual(p.shown(), "calm");
  p.els["mem-lueur"].value = "1.7";
  p.els["mg-hub-tab-groups"].click();
  p.els["mg-hub-tab-display"].click();
  assert.strictEqual(p.shown(), "", "a custom mix lights no mood");
});

test("settings: the stage announces its restored settings before graph:ready", () => {
  const app = fs.readFileSync(path.join(PUBLIC, "app.js"), "utf8");
  const a = app.indexOf('emettre("stage:settings"'), b = app.indexOf('emettre("graph:ready"');
  assert.ok(a > 0 && a < b);
});

// S4 of the 12-21 critique: the sentence under a mood says what the mood does, with the controls' own words.
test("settings: Calm turns rotation off and says so; Detailed names the ambient flow as its switch does", () => {
  assert.strictEqual(hub.HUB_PRESETS.calm.rotation, false);
  assert.strictEqual(hub.HUB_PRESETS.calm.liens, "masques");
  assert.strictEqual(hub.HUB_PRESETS.balanced.liens, "masques", "no link at rest in Balanced either: its caption must not promise any");
  assert.ok(hub.HUB_PRESETS.balanced.rotation === true && hub.HUB_PRESETS.balanced.lueur > hub.HUB_PRESETS.calm.lueur, "what differs: the glow and the turning");
  assert.strictEqual(hub.HUB_PRESETS.detailed.influx, true);
  const fr = JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", "fr.json"), "utf8"));
  const en = JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", "en.json"), "utf8"));
  assert.match(fr["settings.presetNote.calm"], /sans rotation/);
  assert.match(en["settings.presetNote.calm"], /no turning/);
  LANGS.forEach((l) => {
    const d = JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", l + ".json"), "utf8"));
    assert.ok(!/lente|slow|langsam|lento|ゆっくり|느린|缓慢/i.test(d["settings.presetNote.calm"]), l + ": no 'slow turning' for a rotation that is off");
    assert.ok(d["settings.presetNote.detailed"].toLowerCase().includes(d["settings.ambientFlow"].toLowerCase()), l + ": the flow is named as on its control");
    // Neither mood shows a link at rest: no caption promises one ("subtle links" did), both say when links appear, and the two differ.
    assert.ok(!/subtle|discrets|dezente|discretos|控えめ|은은한 링크|淡淡的连线/.test(d["settings.presetNote.balanced"]), l + ": no links promised at rest");
    assert.notStrictEqual(d["settings.presetNote.calm"], d["settings.presetNote.balanced"]);
    const tail = (t) => t.slice(t.search(/[.。](?=[^.。]+[.。]?$)/) + 1).trim();
    assert.ok(tail(d["settings.presetNote.calm"]).length > 10 && tail(d["settings.presetNote.calm"]) === tail(d["settings.presetNote.balanced"]), l + ": the same sentence about links under both moods");
  });
});

// S5 of the 12-21 critique: "Theme" is the one setting for paper or ink; the old Background list only picks which ink.
test("settings: under Advanced the background is the ink's, its 'Light' entry is not offered, and the section is not a second 'Display'", () => {
  assert.match(html, /<label class="mem-reglage" id="mg-set-fond"><span data-i18n="settings\.inkBackground">/);
  assert.ok(!html.includes('<legend data-i18n="settings.display">'), "no 'Display' section inside the Display tab");
  assert.match(html, /<legend data-i18n="settings\.appearance">/);
  const p = fakeHubPage();
  const fond = p.els["mem-fond"], clair = { value: "clair", hidden: false, disabled: false };
  fond.options = [{ value: "profond" }, { value: "uni" }, { value: "nuit" }, clair];
  p.bus.emit("stage:settings", {});
  assert.strictEqual(clair.hidden, true, "ink: Light is the Paper theme, not a background of the ink");
  assert.strictEqual(fond.disabled, false);
  fond.value = "clair";
  p.bus.emit("stage:settings", {});
  assert.strictEqual(fond.disabled, true, "paper: nothing to choose");
  assert.strictEqual(clair.hidden, false, "and the list still shows what is on");
  LANGS.forEach((l) => {
    const d = JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", l + ".json"), "utf8"));
    ["settings.inkBackground", "settings.appearance", "settings.helpTouch"].forEach((k) => assert.ok(d[k] && d[k].trim(), l + " " + k));
    assert.ok(!/double|doppel|doble|duas vezes|ダブル|더블|双击/i.test(d["settings.helpTouch"]), l + ": no double-click on a touch screen");
  });
});
