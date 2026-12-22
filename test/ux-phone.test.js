"use strict";
// The phone (docs/DESIGN-DIRECTION.md, "phone — the phone"): the thumb bar, the dock as a bottom
// sheet with two stops, the reading sheet's swipe, the search above the keyboard, the back gesture —
// the pure pieces of public/phone.js, and what public/phone.css must keep (44 px, safe areas, no
// zoom on a field, a still version, no stars).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const phone = require("../public/phone.js");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];
const css = read("public/phone.css");
const js = read("public/phone.js");
/** The declarations of one rule, by its exact selector (first match). */
function rule(selector) {
  const i = css.indexOf("\n  " + selector + " {");
  assert.ok(i >= 0, "phone.css has no rule for: " + selector);
  return css.slice(i, css.indexOf("}", i));
}

test("phone: the thumb bar has four destinations whose names fit; Night Shift is a real link in Settings", () => {
  assert.deepStrictEqual(phone.PHONE_TABS.map((t) => t.id), ["memory", "today", "search", "settings"]);
  assert.strictEqual(phone.PHONE_TABS.filter((t) => t.href).length, 0);
  assert.deepStrictEqual(phone.PHONE_NIGHT, { key: "phone.night", href: "/panel" });
  for (const t of phone.PHONE_TABS) assert.ok(phone.PHONE_EN[t.key], "an English name for " + t.id);
  assert.match(css, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/, "four columns");
  assert.match(js, /foot\.appendChild\(nightLink\("mg-hub__row ph-night"\)\)/, "its row is at the foot of the Settings drawer");
  assert.match(read("public/index.html"), /<div class="mg-hub__foot" id="mg-hub-foot"><\/div>\s*<\/section>/, "the drawer has that foot, under its sections");
  assert.match(js, /if \(!nightInSettings\) more\.appendChild\(nightLink\(/, "or, without the drawer, at the foot of the open sheet");
  // One hop (S1 of the 12-21 critique): the tab opens the drawer itself, and follows it on the bus.
  assert.match(js, /function openSettings\(\) \{\s*if \(hub\(\)\) \{ hub\(\)\.open\(\); return; \}/, "the Settings tab opens the drawer, not a sheet of links to it");
  assert.match(js, /BUS\.on\("hub", function \(d\) \{/, "the bar's state follows the drawer");
  assert.match(js, /layerOpened\("settings", function \(\) \{ if \(hub\(\)\) hub\(\)\.close\(\); \}\)/, "the back gesture closes it");
  // The second tab says what its sheet tells: the last 24 hours.
  assert.strictEqual(phone.PHONE_TABS[1].key, "home.tab24");
});

test("my groups: what a row says under the group's name", () => {
  assert.deepStrictEqual(phone.phoneGroupLine({ notes: 58, day: 3, shown: true }, true, false), [{ key: "groups.notes", n: 58 }, { key: "groups.day", n: 3 }]);
  assert.deepStrictEqual(phone.phoneGroupLine({ notes: 71, day: 0, shown: true }, true, false), [{ key: "groups.notes", n: 71 }], "a quiet day is not said");
  assert.deepStrictEqual(phone.phoneGroupLine({ notes: 8, day: 0, shown: true }, false, true), [{ key: "groups.notes", n: 8 }, { key: "groups.alone" }]);
  assert.deepStrictEqual(phone.phoneGroupLine({ notes: 8, day: 1, shown: false }, false, false), [{ key: "groups.notes", n: 8 }, { key: "groups.day", n: 1 }, { key: "groups.hidden" }]);
  // The legend is one line of chips on a phone; the old chip and its typed arrow are gone.
  assert.match(css, /\.mg-phone \.mem-legende-dd > summary \{ display: none; \}/);
  assert.match(rule(".mg-phone .mem-legende-dd[open] > .mem-legende, .mg-phone .mem-stage--clair .mem-legende-dd[open] > .mem-legende"), /flex-wrap: nowrap;[\s\S]*overflow-x: auto/);
  assert.ok(!read("public/app.css").includes('content: "▸"'), "no glyph a phone's font may lack");
  // The sheet: a dialog with a name, closed by Escape, the scrim, its cross and the back gesture.
  assert.match(js, /setAttribute\("role", "dialog"\)/);
  assert.match(js, /layerOpened\("groups", function \(\) \{ setGroups\(false, true\); \}\)/);
  assert.match(rule(".ph-groups__row"), /min-height: 62px/);
  assert.match(rule(".ph-groups__more"), /width: 48px; height: 48px/);
});

test("phone: the words are in the eight languages, after the anchor key, and the fallback is en.json's", () => {
  const en = JSON.parse(read("public/i18n/en.json"));
  for (const k of Object.keys(phone.PHONE_EN)) assert.deepStrictEqual(phone.PHONE_EN[k], en[k], k);
  const mine = Object.keys(en).filter((k) => k.startsWith("phone."));
  assert.deepStrictEqual(mine, ["phone.nav", "phone.memory", "phone.today", "phone.search", "phone.night", "phone.below"]);
  const added = Object.keys(en).filter((k) => k.startsWith("home.") || k.startsWith("groups."));
  assert.ok(added.length >= 18);
  for (const l of LANGS) {
    const raw = read("public/i18n/" + l + ".json"), d = JSON.parse(raw);
    for (const k of mine) assert.ok(typeof d[k] === "string" && d[k].trim(), l + " " + k);
    assert.ok(raw.indexOf('"phone.nav"') > raw.indexOf('"settings.close"') && raw.indexOf('"phone.nav"') < raw.indexOf('"settings.close"') + 80, l + ": the phone's keys come directly after settings.close");
    assert.strictEqual(d["phone.night"], "Night Shift", l + ": a product name is never translated");
    // A tab's name fits under its icon: one short word (or the product's two).
    for (const k of ["phone.memory", "home.tab24", "phone.search", "settings.summary"]) assert.ok(Array.from(d[k]).length <= 13, l + " " + k + " is too long for a tab: " + d[k]);
    // The home's and the groups' words: every language, the same placeholders and plural shapes as English.
    for (const k of added) {
      assert.strictEqual(typeof d[k], typeof en[k], l + " " + k);
      const flat = (v) => (typeof v === "string" ? v : v.one + " " + v.other);
      assert.deepStrictEqual([...new Set(flat(d[k]).match(/\{\w+\}/g) || [])].sort(), [...new Set(flat(en[k]).match(/\{\w+\}/g) || [])].sort(), l + " " + k);
    }
  }
});

test("phone: where a dragged sheet comes to rest — a flick decides, a slow drag goes to the nearer stop", () => {
  const stop = phone.phoneSheetStop, T = 600;
  // A flick, whatever the place.
  assert.strictEqual(stop(550, -0.6, T, "peek"), "open");
  assert.strictEqual(stop(40, 0.6, T, "open"), "peek");
  // A slow drag: a third of the way is enough to change stop, less comes back.
  assert.strictEqual(stop(450, 0, T, "peek"), "peek");
  assert.strictEqual(stop(380, 0, T, "peek"), "open");
  assert.strictEqual(stop(150, 0, T, "open"), "open");
  assert.strictEqual(stop(220, 0, T, "open"), "peek");
  // Beyond the stops, and without a measure.
  assert.strictEqual(stop(-30, 0, T, "open"), "open");
  assert.strictEqual(stop(700, 0, T, "peek"), "peek");
  assert.strictEqual(stop(10, 0, 0, "open"), "open");
  assert.strictEqual(stop(10, 0, 0, "peek"), "peek");
});

test("phone: the sheet follows the finger between its stops and resists beyond them", () => {
  const r = phone.phoneRubber;
  assert.strictEqual(r(0, 600), 0);
  assert.strictEqual(r(300, 600), 300);
  assert.strictEqual(r(600, 600), 600);
  assert.strictEqual(r(-30, 600), -10);
  assert.strictEqual(r(660, 600), 620);
  assert.strictEqual(r(-900, 600), -48, "never more than 48 px past a stop");
  assert.strictEqual(r(2000, 600), 648);
});

test("phone: a finger's speed counts its last 120 ms only — a drag that stops, then lifts, is not a flick", () => {
  const v = phone.phoneVelocity;
  assert.strictEqual(v([]), 0);
  assert.strictEqual(v([{ t: 0, y: 0 }]), 0);
  assert.strictEqual(v([{ t: 0, y: 0 }, { t: 100, y: 80 }]), 0.8);
  assert.strictEqual(v([{ t: 0, y: 0 }, { t: 100, y: -50 }]), -0.5);
  assert.strictEqual(v([{ t: 0, y: 0 }, { t: 50, y: 300 }, { t: 400, y: 300 }, { t: 500, y: 300 }]), 0);
  assert.strictEqual(v([{ t: 0, y: 0 }, { t: 0, y: 40 }]), 0, "two samples of the same instant");
});

test("phone: a swipe down closes the reading sheet when it is long or quick, not when the page is only nudged", () => {
  const c = phone.phoneSwipeCloses;
  assert.strictEqual(c(60, 0), false);
  assert.strictEqual(c(60, 0.2), false);
  assert.strictEqual(c(111, 0), true);
  assert.strictEqual(c(40, 0.8), true);
  assert.strictEqual(c(10, 2), false, "a twitch is not a swipe");
});

test("phone: the keyboard's height comes from the two viewports; none when the browser resizes the page itself", () => {
  const k = phone.phoneKeyboardInset;
  assert.strictEqual(k(844, 508, 0, 1), 336, "iOS: the layout viewport keeps its height");
  assert.strictEqual(k(844, 508, 40, 1), 296, "the visual viewport was panned");
  assert.strictEqual(k(508, 508, 0, 1), 0, "Android: the layout viewport shrank");
  assert.strictEqual(k(844, 800, 0, 1), 0, "a browser bar that moved is not a keyboard");
  assert.strictEqual(k(844, 422, 0, 2), 0, "a pinch-zoomed page");
  assert.strictEqual(k(0, 0, 0, 1), 0);
});

test("phone: the lit tab is the layer on top; under the first screen, none", () => {
  const a = phone.phoneActiveTab;
  assert.strictEqual(a({}), "memory");
  assert.strictEqual(a({ sheet: true }), "today");
  assert.strictEqual(a({ sheet: true, search: true }), "search");
  assert.strictEqual(a({ sheet: true, settings: true }), "settings");
  assert.strictEqual(a({ below: true }), "");
  assert.strictEqual(a({ below: true, sheet: true }), "today");
});

test("phone: the back gesture closes our layer when its entry is gone — never when the stage's own entry was the one used", () => {
  const gone = phone.phoneLayerGone;
  assert.strictEqual(gone(null, "today"), true, "back to the page's first entry");
  assert.strictEqual(gone({ memglow: "ph-today" }, "today"), false, "a note above the sheet was closed: the sheet stays");
  assert.strictEqual(gone({ memglow: "note" }, "today"), false);
  assert.strictEqual(gone({ memglow: "settings" }, "today"), false);
  assert.strictEqual(gone({ memglow: "ph-search" }, "today"), true);
  assert.strictEqual(gone({ other: 1 }, "search"), true);
  assert.strictEqual(gone(null, null), false, "no layer of ours is open");
  // One entry of ours at a time, and never a "back" while another push is on its way.
  assert.match(js, /replaceState\(st, ""\)/, "the search takes over the sheet's entry instead of stacking one");
  assert.match(js, /layerClosed\("today", openSettings\)/, "Settings opens once the sheet's entry is used up");
});

test("phone: one media query for the three files, and the script-dependent rules wait for the script's class", () => {
  const app = require("../public/app.js");
  assert.strictEqual(phone.PHONE_QUERY, app.COMPACT_QUERY);
  assert.ok(css.includes("@media " + phone.PHONE_QUERY + " {"));
  // What replaces a control of the page (the door, the magnifier, the gear, the dock in the flow)
  // applies only once phone.js has put the bar there: without the script the page stays whole.
  for (const s of [".mg-phone .mg-head__panneau", ".mg-phone .mem-icon-btn", ".mg-phone .mem-options > summary", ".mg-phone .mg-dock"]) rule(s);
  for (const m of css.matchAll(/\n\s*([^{}\n]*(?:\.mg-head__panneau|\.mem-icon-btn|\.mem-options > summary)[^{}\n]*)\{[^}]*(?:display: none|visibility: hidden)/g)) {
    assert.ok(m[1].split(",").every((s) => s.includes(".mg-phone")), "hidden without the script: " + m[1].trim());
  }
  assert.match(js, /classList\.toggle\("mg-phone", on\)/);
  assert.match(js, /mount\.hidden = !on/, "the mount shows on a phone only");
});

test("phone: the sheet has two stops, follows the finger without a transition, and every move is under 300 ms", () => {
  const d = /--ph-d: (\d+)ms/.exec(css);
  assert.ok(d && +d[1] <= 300, "--ph-d");
  assert.match(css, /--ph-peek: 190px/, "the strip: the day's sentence and its two newest notes");
  assert.match(css, /\.mg-shell\.mg-day-quiet \{ --ph-peek: 104px; \}/, "a quiet day: the sentence alone");
  const dock = rule(".mg-phone .mg-dock");
  assert.match(dock, /position: fixed/);
  assert.match(dock, /transform: translate3d\(0, var\(--ph-y, calc\(100% - var\(--ph-peek\) - var\(--ph-tab\) - var\(--ph-safe-b\)\)\), 0\)/);
  assert.match(dock, /transition: transform var\(--ph-d\)/);
  assert.match(dock, /touch-action: none/, "at the strip, a vertical move is the sheet's");
  assert.match(rule(".mg-phone.ph-sheet-open .mg-dock"), /touch-action: pan-y/, "open, the list scrolls");
  assert.match(rule(".mg-phone.ph-dragging .mg-dock"), /transition: none/);
  for (const m of css.matchAll(/(?:transition|animation):[^;]*?(\d+)ms/g)) assert.ok(+m[1] <= 300, "a phone transition over 300 ms: " + m[0]);
  assert.ok(!/var\(--mg-d-[34]\)/.test(css), "the 420 ms and 900 ms tokens are not for the phone's own moves");
  // The drag is the finger's: touchmove is not passive (it stops the page), touchstart is.
  assert.match(js, /dock\.addEventListener\("touchmove", move, \{ passive: false \}\)/);
  assert.match(js, /dock\.addEventListener\("touchstart", start, \{ passive: true \}\)/);
});

test("phone: 44 px under the thumb, nothing under the home indicator, no zoom on a field, readable type", () => {
  assert.match(css, /--ph-tab: 60px/);
  assert.match(rule(".ph-tab"), /height: var\(--ph-tab\)/);
  assert.match(rule(".ph-more__btn"), /min-height: var\(--mg-tap\)/);
  assert.match(rule(".ph-bar"), /padding: 0 var\(--ph-safe-r\) var\(--ph-safe-b\) var\(--ph-safe-l\)/);
  assert.match(css, /--ph-safe-b: env\(safe-area-inset-bottom, 0px\)/);
  // S7 of the 12-21 critique: Close is in the note's bar, not a pill floating over the text.
  assert.match(rule(".mg-shell .mem-panneau .mem-panneau__fermer"), /position: static;[^}]*min-height: var\(--mg-tap\)/);
  assert.ok(!/bottom:/.test(rule(".mg-shell .mem-panneau .mem-panneau__fermer")), "nothing floats over the last lines");
  assert.match(rule(".mg-phone.ph-search .mem-cherche-dd"), /bottom: calc\(max\(var\(--ph-kb, 0px\), var\(--ph-safe-b\)\) \+ var\(--mg-s-3\)\)/, "the field sits on the keyboard");
  assert.match(css, /\.mg-shell :is\(input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="range"\]\), select, textarea\) \{ font-size: 16px; \}/);
  // Nothing under 12 px, and no size written in px under the scale's smallest.
  for (const m of css.matchAll(/font(?:-size)?:[^;]*?\b(\d+(?:\.\d+)?)px/g)) assert.ok(+m[1] >= 12, "type under 12 px: " + m[0]);
  assert.ok(!/user-scalable|maximum-scale/.test(js + css), "the page stays zoomable");
});

test("phone: a still version under reduced motion, and the phone's layers in one order", () => {
  const reduce = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduce, /--ph-d: 0\.01ms/);
  for (const s of [".mg-phone .mg-dock", ".ph-bar__ink", ".ph-scrim", ".ph-more"]) assert.ok(reduce.includes(s), s + " keeps a transition under reduced motion");
  assert.match(reduce, /\.mg-shell \.mem-panneau,[^{]*\{ animation: none; \}/);
  assert.match(js, /if \(reduced\(\)\) \{ close\(\); return; \}/, "the swipe closes at once");
  const z = /--ph-z-sheet: (\d+); --ph-z-bar: (\d+); --ph-z-note: (\d+); --ph-z-settings: (\d+); --ph-z-search: (\d+);/.exec(css);
  assert.ok(z, "the five levels");
  const n = z.slice(1).map(Number);
  assert.deepStrictEqual(n.slice().sort((a, b) => a - b), n, "sheet < bar < note < settings < search");
});

test("phone: only its own mount is built, nothing of a note reaches innerHTML, and no stars", () => {
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(js));
  // Every element made here goes into #mg-phone (the scrim, the bar, the row of what lies further down,
  // the "My groups" sheet and its rows) — but one: the Night Shift row, a link added to the
  // foot the Settings drawer keeps for it ("foot", #mg-hub-foot).
  const appended = Array.from(js.matchAll(/(\w+)\.appendChild\((\w+)\)/g)).map((m) => m[1]);
  const own = ["mount", "bar", "more", "b", "s", "a", "d", "head", "name", "txt", "row", "li", "fi", "sub", "list"];
  for (const parent of appended) assert.ok(own.includes(parent), "appends into " + parent);
  assert.strictEqual((js.match(/foot\.appendChild\(/g) || []).length, 1);
  assert.ok(!/getElementById\("mg-(?:today|pulse|live)/.test(js), "the live area's mounts are not touched");
  for (const f of [js, css]) assert.ok(!/\bstar(s|field|ry)?\b|étoile/i.test(f));
});

test("phone: a pinch that starts on a bubble — the drag is ended the library's own way, the bubble put back", () => {
  assert.match(js, /new PointerEvent\("pointerleave", \{ pointerType: "touch", bubbles: false \}\)/, "heard by the drag controls only");
  assert.match(js, /if \(n < 2\) return;/, "one finger still drags a bubble");
  assert.match(js, /e\.isTrusted/, "never answers its own made-up events");
  assert.match(js, /BUS\.stage\.nodes\(\)/, "the nodes come from the bus, not from the stage's file");
});
