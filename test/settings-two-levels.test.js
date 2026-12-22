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
  assert.ok(!/localStorage/.test(js.replace(/\/\*[\s\S]*?\*\//g, "")), "persistence stays with the stage (same keys as today)");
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
