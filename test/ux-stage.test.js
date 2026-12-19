"use strict";
// The stage area of the 0.8 redesign (docs/DESIGN-DIRECTION.md, "stage — the graph and the home
// layout"): the ink and paper presets, the theme switch without a reload, the view offset that
// keeps the scene clear of a note's page, the command palette, the folded Settings, the breath.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const app = require("../public/app.js");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];
const js = read("public/app.js"), css = read("public/app.css");
// Everything the stage area added to app.css lives after this line.
const souffle = css.slice(css.indexOf('0.8 "Souffle" — the stage'));

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test("stage: the scene is cut from the page's two materials — ink (--mg-bg dark) and paper (--mg-bg light)", () => {
  const tokens = read("public/tokens.css");
  const paper = /--mg-bg: (#[0-9A-F]{6});/.exec(tokens.slice(0, tokens.indexOf("prefers-color-scheme: dark")))[1];
  const ink = /--mg-bg: (#[0-9A-F]{6});/.exec(tokens.slice(tokens.indexOf(':root[data-theme="dark"]')))[1];
  assert.strictEqual(app.FONDS.profond.uni, ink, "Deep: the page's ink");
  assert.strictEqual(app.FONDS.uni.uni, ink, "Plain: the page's ink");
  assert.strictEqual(app.FONDS.clair.uni, paper, "Light: the page's paper");
  // No green-black left in the default preset: red, green and blue stay within the ink's cool grey.
  ["uni", "centre", "milieu", "bord"].forEach((k) => {
    const h = app.FONDS.profond[k], g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
    assert.ok(b >= g, k + " " + h + ": blue at least as strong as green");
    assert.ok(lum(h) < 0.03, k + ": far under the glow threshold");
  });
  // Paper stays light enough for the darkened inks, and its gradient is quiet (no banding step).
  ["uni", "centre", "milieu", "bord"].forEach((k) => assert.ok(lum(app.FONDS.clair[k]) > 0.72, k + " is paper"));
  // The names' plate and ink on the scene: readable on each material.
  assert.ok(ratio(app.ENCRE_NOM.encre, app.FONDS.profond.centre) >= 7);
  assert.ok(ratio(app.ENCRE_NOM.papier, app.FONDS.clair.bord) >= 7);
  Object.values(app.FONDS).forEach((f) => assert.ok(!("etoiles" in f)), "no stars");
});

test("stage: the preset a page theme takes — paper is always Light, ink keeps the saved dark preset", () => {
  assert.strictEqual(app.fondPourTheme("light", "nuit"), "clair");
  assert.strictEqual(app.fondPourTheme("light", "clair"), "clair");
  assert.strictEqual(app.fondPourTheme("dark", "nuit"), "nuit");
  assert.strictEqual(app.fondPourTheme("dark", "uni"), "uni");
  assert.strictEqual(app.fondPourTheme("dark", "clair"), "profond", "Light saved, dark page: Deep");
  assert.strictEqual(app.fondPourTheme("dark", "__x__"), "profond");
  assert.strictEqual(app.fondPourTheme(null, "nuit"), "nuit");
});

test("stage: a theme switch does not reload the page — memglow.theme.set switches in place (core.js) and the stage re-derives its colours", () => {
  const core = fs.readFileSync(path.join(__dirname, "..", "public", "core.js"), "utf8");
  const prise = core.slice(core.indexOf("function applyTheme(t) {"), core.indexOf("function t(key, params, en) {"));
  assert.ok(prise.length > 200, "memglow.theme.set lives in core.js");
  assert.ok(!/location\.reload/.test(core), "no reload in core.js");
  assert.ok(!/BUS\.theme\.set\s*=/.test(js), "the stage no longer replaces the method");
  assert.match(prise, /localStorage\.setItem\(THEME_KEY, t\)/, "same key as the panel");
  assert.match(prise, /root\.setAttribute\("data-theme", t\);/);
  assert.match(prise, /bus\.emit\("theme", \{ theme: t, live: true \}\)/, "the bus says it, once the attribute is set");
  assert.match(prise, /if \(!reduced\(\) && typeof document\.startViewTransition === "function"\)/, "cross-fade only without reduced motion");
  // The stage answers the event in the same call.
  assert.match(js, /BUS\.on\("theme", function\(d\) \{\s*if \(!d \|\| !d\.live\) return;\s*modeFond = fondPourTheme\(d\.theme, lireReglage\("fond", "profond"\)\);\s*changerMatiere\(\);/);
  // The only reload left in app.js is the error banner's button.
  assert.strictEqual(js.split("location.reload()").length - 1, 1);
  // Every colour picked from `estClair` is re-derived: the map, the threads, the rings, the comets, the bubbles.
  const m = js.slice(js.indexOf("function changerMatiere() {"), js.indexOf("/* The theme switch without a reload."));
  ["poserMatiere();", "encreFond();", "dessinerFond();", "appliquerLueur();", "GRIS_LIEN.set(", "couleursCible[k].set(", "couleursComete = {};", "nappeSale = true;", "graphe.nodeThreeObject(objetNoeud);", "passeReduite();"]
    .forEach((s) => assert.ok(m.includes(s), "changerMatiere: " + s));
  assert.match(js, /COULEUR\[k\] = estClair \? teinteLisible\(COULEUR_BRUTE\[k\], true\) : COULEUR_BRUTE\[k\];/, "from the colours as configured, both ways");
  // The Background setting goes the same way.
  assert.match(js, /emettre\("stage:background", \{ mode: modeFond, light: !!FONDS\[modeFond\]\.clair \}\);\s*changerMatiere\(\);/);
});

test("stage: the view offset keeps the scene's centre in the part a note's page leaves free", () => {
  assert.strictEqual(app.decalageVue(932, 432, false), 216, "half the page");
  assert.strictEqual(app.decalageVue(1092, 544, false), 272);
  assert.strictEqual(app.decalageVue(932, 0, false), 0, "no page, no offset");
  assert.strictEqual(app.decalageVue(390, 390, true), 0, "never on a phone");
  assert.strictEqual(app.decalageVue(700, 680, false), 0, "a page that takes the stage is a sheet: no offset");
  assert.strictEqual(app.decalageVue(0, 400, false), 0);
  // With the offset, a note aimed at (the screen's centre) lands in the middle of the free part.
  const W = 932, page = 432, x = W / 2 - app.decalageVue(W, page, false);
  assert.ok(x < W - page, "left of the page");
  assert.strictEqual(x, (W - page) / 2);
  assert.match(js, /camera\.setViewOffset\(W, H, px, 0, W, H\)/);
  assert.match(js, /else if \(camera\.view\) camera\.clearViewOffset\(\);/);
  assert.match(js, /if \(!ms\) \{ decalage\.px = vers; poserDecalage\(vers\); passeReduite\(\); \}/, "reduced motion: set at once, and one still pass");
  assert.match(js, /screen: function\(id\) \{/, "memglow.stage.screen(id) for the other areas");
});

test("stage: the command palette — the keys that open it, the row a key moves to, what it offers first", () => {
  assert.strictEqual(app.touchePalette({ key: "/" }, false), true);
  assert.strictEqual(app.touchePalette({ key: "/" }, true), false, "a slash typed in a field is a slash");
  assert.strictEqual(app.touchePalette({ key: "k", metaKey: true }, true), true, "⌘K from anywhere");
  assert.strictEqual(app.touchePalette({ key: "K", ctrlKey: true }, false), true);
  assert.strictEqual(app.touchePalette({ key: "k" }, false), false);
  assert.strictEqual(app.touchePalette({ key: "/", ctrlKey: true }, false), false);
  assert.strictEqual(app.touchePalette(null, false), false);
  assert.strictEqual(app.rangPalette(-1, "ArrowDown", 3), 0);
  assert.strictEqual(app.rangPalette(2, "ArrowDown", 3), 0, "wraps");
  assert.strictEqual(app.rangPalette(0, "ArrowUp", 3), 2, "wraps");
  assert.strictEqual(app.rangPalette(-1, "ArrowUp", 3), 2);
  assert.strictEqual(app.rangPalette(1, "a", 3), 1);
  assert.strictEqual(app.rangPalette(0, "ArrowDown", 0), -1);
  const notes = [{ id: "a", mtime: 5 }, { id: "b", mtime: 9 }, { id: "c" }, { id: "d", mtime: 7 }];
  assert.deepStrictEqual(app.notesRecentes(notes, 2).map((n) => n.id), ["b", "d"]);
  assert.deepStrictEqual(app.notesRecentes(null, 2), []);
  assert.strictEqual(notes[0].id, "a", "the graph's own order is left alone");
  // One list on every width; the native datalist is unplugged everywhere.
  assert.ok(!/setAttribute\("list"/.test(js));
  assert.match(js, /champCherche\.setAttribute\("role", "combobox"\)/);
  assert.match(js, /if \(compact\(\) \|\| !touchePalette\(e, dans\)\) return;/, "the phone keeps its own search");
  // Escape in the palette closes the palette, not the note behind it.
  assert.match(js, /if \(estEchap\(e\)\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); fermerPalette\(true\); return; \}/);
});

test("stage: the palette, the HUD and the Settings card are computer-only rules, drawn with tokens", () => {
  const debut = souffle.indexOf("/* ---- 2. Computer layout"), fin = souffle.indexOf("/* ---- 3. Under the first screen");
  const bloc = souffle.slice(debut, fin);
  assert.match(bloc, /^[^\n]*\n@media \(min-width: 641px\) and \(min-height: 501px\), \(min-width: 641px\) and \(orientation: portrait\) \{/, "the COMPACT query's opposite");
  [".mem-cherche.mem-cherche--palette {", ".mem-filtre {", ".mem-hud__n {", ".mem-options__corps,"].forEach((s) => assert.ok(bloc.includes(".mg-shell " + s), s));
  // No colour written by hand in the stage's rules: tokens only (the one exception is the index chip's gold).
  const hexes = (souffle.replace(/url\("data:[^"]*"\)/g, "").match(/#[0-9A-Fa-f]{3,8}\b/g) || []);
  assert.deepStrictEqual(hexes, ["#D9A441"]);
  assert.ok(!/rgba?\(/.test(souffle.replace(/url\("data:[^"]*"\)/g, "")), "no rgb() either");
  // The legend never grows over the room the note's page leaves (500 px, public/note.css).
  assert.match(bloc, /\.mem-legende \{ width: auto; max-width: 468px;/);
  assert.match(read("public/note.css"), /calc\(100% - 500px\)/);
  // Reduced motion: the palette and the card do not move.
  assert.match(souffle, /@media \(prefers-reduced-motion: reduce\) \{\s*\.mem-palette-in, \.mg-shell \.mem-options\[open\] > \.mem-options__corps \{ animation: none; \}/);
  assert.ok(!/\bstars?\b|starfield|étoile|etoile/i.test(souffle), "no stars");
});

test("stage: Settings is folded by group, the HUD outweighs every name, the counters count", () => {
  assert.match(js, /corpsOptions\.querySelectorAll\("\.mem-options__section"\)/);
  assert.match(js, /ouvert = i === 0;/, "the first group opens, the others are one click away");
  assert.match(css, /\.mem-options__section--pliee > :not\(legend\) \{ display: none; \}/);
  assert.match(css, /@media \(max-width: 640px\), \(max-height: 500px\) and \(orientation: landscape\) \{\s*\.mem-options__pli \{ min-height: 44px; \}/, "44 px under a finger");
  assert.match(js, /var vus = desencombrer\(hud\.concat\(boites\), 3\);/);
  assert.match(js, /poids: Infinity/);
  // desencombrer itself: a name under a HUD box is dropped, one beside it is kept.
  const hud = [{ x: 150, y: 60, w: 300, h: 120, poids: Infinity }];
  const noms = [{ x: 200, y: 100, w: 80, h: 14, poids: 40 }, { x: 600, y: 300, w: 80, h: 14, poids: 3 }];
  assert.deepStrictEqual(app.desencombrer(hud.concat(noms), 3), [true, false, true]);
  assert.match(js, /mo\.countTo\(a, donnees\.nodes\.length, appNum\)/);
});

test("stage: the scene breathes on the brand dot's seven seconds, and stands still under reduced motion", () => {
  assert.strictEqual(app.souffleLueur(0, 7000, 0.1, false), 1);
  assert.ok(Math.abs(app.souffleLueur(1750, 7000, 0.1, false) - 1.1) < 1e-9, "a tenth more at the top");
  assert.ok(Math.abs(app.souffleLueur(5250, 7000, 0.1, false) - 0.9) < 1e-9);
  for (let t = 0; t < 14000; t += 137) assert.strictEqual(app.souffleLueur(t, 7000, 0.1, true), 1, "reduced motion: no breath");
  assert.match(js, /var PERIODE_SOUFFLE = 7000, AMPLEUR_SOUFFLE = 0\.1/);
  assert.match(read("public/tokens.css"), /--mg-d-breath: 7s/);
  assert.match(js, /if \(bloom && !reduit\) bloom\.strength = lueurBase \* souffleLueur\(t, PERIODE_SOUFFLE, AMPLEUR_SOUFFLE, false\);/, "one uniform per frame: no object, no particle");
});

test("stage: its words exist in the eight languages, right after their anchor key", () => {
  const keys = ["stage.paletteRecent", "stage.paletteMove", "stage.paletteOpen", "stage.paletteClose"];
  LANGS.forEach((code) => {
    const raw = read("public/i18n/" + code + ".json"), dict = JSON.parse(raw), order = Object.keys(dict);
    keys.forEach((k, i) => {
      assert.ok(typeof dict[k] === "string" && dict[k].trim(), code + " " + k);
      assert.strictEqual(order.indexOf(k), order.indexOf("stage.hint") + 1 + i, code + ": " + k + " sits after stage.hint");
    });
    if (code !== "en") assert.notStrictEqual(dict["stage.paletteRecent"], JSON.parse(read("public/i18n/en.json"))["stage.paletteRecent"], code + " is translated");
  });
  keys.forEach((k) => assert.strictEqual(app.EN_APP[k], JSON.parse(read("public/i18n/en.json"))[k]));
});
