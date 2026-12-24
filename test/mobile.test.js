"use strict";
// Phone layout (public/app.css COMPACT and DENSITY blocks, public/app.js setupSheet /
// setupSearchFold): the open/close logic in a small simulated DOM, the query
// shared by the CSS and the script, the markup of public/index.html, and "nothing changes above
// 640 px" (every phone-only part hidden outside the media queries).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const app = require("../public/app.js");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

// ---- a tiny DOM: events, attributes, classes, focus ----
let focused = null;
function el(tag, extra) {
  const listeners = {};
  const classes = new Set();
  const e = {
    tag, attrs: {}, children: [],
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    fire(t, ev) { (listeners[t] || []).forEach((f) => f(Object.assign({ stopPropagation() { this.stopped = true; } }, ev || {}))); },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    focus() { focused = this; },
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    querySelector(sel) { return this.children.find((c) => c.tag === sel) || null; },
  };
  return Object.assign(e, extra || {});
}
// <details>: setting .open fires "toggle" (asynchronous in browsers; synchronous here is enough).
function details() {
  const summary = el("summary");
  let open = false;
  const d = el("details", { children: [summary] });
  Object.defineProperty(d, "open", { get: () => open, set: (v) => { const was = open; open = !!v; if (was !== open) d.fire("toggle"); } });
  return { d, summary };
}

test("mobile: the CSS and the script share one phone query", () => {
  assert.strictEqual(app.COMPACT_QUERY, "(max-width: 640px), (max-height: 500px) and (orientation: landscape)");
  const css = read("public/app.css");
  assert.ok(css.includes("@media " + app.COMPACT_QUERY + " {"), "app.css COMPACT block uses COMPACT_QUERY");
  assert.ok(read("public/app.js").includes("window.matchMedia(COMPACT_QUERY)"));
  assert.ok(!read("public/app.js").includes('matchMedia("(max-width: 640px)")'), "no second, diverging query");
});

test("mobile: nothing changes above 640 px — every phone-only part is hidden outside the media queries", () => {
  const css = read("public/app.css");
  // Top-level rules only (the text outside any @media block).
  let top = "", depth = 0, inMedia = false;
  for (let i = 0; i < css.length; i++) {
    if (css.startsWith("@media", i) && depth === 0) inMedia = true;
    const ch = css[i];
    if (!inMedia) top += ch;
    if (ch === "{") depth++;
    if (ch === "}") { depth--; if (depth === 0 && inMedia) inMedia = false; }
  }
  assert.match(top, /\.mem-legende-dd > summary \{ display: none;/, "Themes chip hidden");
  assert.match(top, /\.mem-icon-btn \{[^}]*display: none;/, "magnifier hidden");
  assert.match(top, /\.mem-options__ic \{ display: none;/, "gear hidden");
  assert.match(top, /\.mem-options__poignee, \.mem-options__fermer, \.mem-options-scrim \{ display: none; \}/, "sheet parts hidden");
  assert.ok(!/\.mem-cherche \{ display: none/.test(top), "search field visible");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^@]*\.mem-options-scrim \{ animation: none; \}/, "reduced motion: no sheet animation");
});

test("mobile: index.html — chip, magnifier, gear, sheet parts, all labelled and translated", () => {
  const html = read("public/index.html");
  assert.match(html, /<details class="mem-legende-dd" id="mem-legende-dd" open>/, "legend open without JS");
  assert.match(html, /data-i18n="legend.toggle">Groups</);
  assert.match(html, /id="mem-cherche-ouvrir" aria-expanded="false" aria-controls="mem-cherche" data-i18n-attr="aria-label:search.label" aria-label="Find a note"/);
  assert.match(html, /<span class="mem-options__texte" data-i18n="settings.summary">Settings<\/span>/, "Settings label kept for screen readers");
  assert.match(html, /id="mem-options-fermer" data-i18n="settings.close">Close settings</);
  assert.match(html, /id="mem-options-poignee" aria-hidden="true"/);
  assert.match(html, /id="mem-options-scrim" aria-hidden="true"/);
  for (const svg of html.match(/<svg[^>]*>/g)) assert.match(svg, /aria-hidden="true"/, "decorative icons hidden from screen readers");
});

test("mobile: Settings sheet — focus in, close by button, background, swipe, close(); focus back to the gear", () => {
  const { d, summary } = details();
  const closeButton = el("button"), scrim = el("div"), handle = el("div");
  let phone = true;
  const sheet = app.setupSheet({ details: d, closeButton, scrim, handle, compact: () => phone });
  d.open = true;
  assert.strictEqual(focused, closeButton, "opened on a phone: focus on Close settings");
  closeButton.fire("click");
  assert.strictEqual(d.open, false);
  assert.strictEqual(focused, summary, "focus back to the gear");
  d.open = true; scrim.fire("click");
  assert.strictEqual(d.open, false, "tap on the dimmed background closes");
  d.open = true;
  handle.fire("touchstart", { touches: [{ clientY: 100 }] });
  handle.fire("touchend", { changedTouches: [{ clientY: 130 }] });
  assert.strictEqual(d.open, true, "a 30 px swipe is not enough");
  handle.fire("touchstart", { touches: [{ clientY: 100 }] });
  handle.fire("touchend", { changedTouches: [{ clientY: 170 }] });
  assert.strictEqual(d.open, false, "a 70 px swipe down closes");
  d.open = true;
  assert.ok(sheet.isOpen());
  sheet.close();
  assert.ok(!sheet.isOpen(), "close() (Escape) closes");
  // Above 640 px: a plain menu, the focus is not moved on open.
  phone = false; focused = null;
  d.open = true;
  assert.strictEqual(focused, null);
  handle.fire("touchstart", { touches: [{ clientY: 100 }] });
  handle.fire("touchend", { changedTouches: [{ clientY: 300 }] });
  assert.strictEqual(d.open, true, "no swipe outside the phone layout");
  assert.strictEqual(app.setupSheet({ details: null }), null);
});

test("my groups: a tap shows one group alone, a second tap shows all; a computer hides or shows one", () => {
  const order = ["family", "work", "home"];
  assert.deepStrictEqual(app.masquesIsoles({}, order, "home"), { family: true, work: true, other: true }, "the notes in no group go with the others");
  assert.deepStrictEqual(app.masquesIsoles({ family: true, work: true, other: true }, order, "home"), {}, "again on the only one shown: everything");
  assert.deepStrictEqual(app.masquesIsoles({ family: true, work: true, other: true }, order, "work"), { family: true, home: true, other: true }, "another one: that one alone");
  assert.deepStrictEqual(app.masquesIsoles({ work: true }, order, "home"), { family: true, work: true, other: true });
  assert.deepStrictEqual(app.masquesIsoles({}, order, "nope"), {}, "an unknown group hides nothing");
  assert.deepStrictEqual(app.masquesBascule({}, order, "work"), { work: true });
  assert.deepStrictEqual(app.masquesBascule({ work: true }, order, "work"), {});
  assert.deepStrictEqual(app.masquesBascule({ family: true, work: true, other: true }, order, "family"), { work: true, other: true });
  assert.deepStrictEqual(app.masquesBascule({ work: true, other: true }, order, "work"), {}, "every group shown again: nothing stays hidden without a chip to bring it back");
  const NOW = 1e12, DAY = 864e5;
  const nodes = [
    { id: "a", theme: "family", subtheme: "household", mtime: NOW - 1000 }, { id: "b", theme: "family", subtheme: "household", mtime: NOW - 2 * DAY },
    { id: "c", theme: "family", subtheme: "", mtime: NOW - 5 }, { id: "d", theme: "home", subtheme: "heating" }, { id: "e", theme: "other" }, { id: "i", theme: "index" },
  ];
  assert.deepStrictEqual(app.compterGroupes(nodes, order, NOW, DAY), {
    family: { notes: 3, jour: 2, sous: { household: 2, general: 1 } }, work: { notes: 0, jour: 0, sous: {} }, home: { notes: 1, jour: 0, sous: { heating: 1 } },
  });
  assert.strictEqual(app.setupLegendFold, undefined, "the legend is no longer folded behind a chip");
});

test("mobile: search behind the magnifier — opens with focus, folds on second tap, Escape, or leaving the field", () => {
  const button = el("button"), form = el("form"), field = el("input");
  let timers = [];
  const fold = app.setupSearchFold({
    button, form, field, compact: () => true,
    later: (fn) => timers.push(fn), active: () => focused,
  });
  button.fire("click");
  assert.ok(form.classList.contains("mem-cherche--ouverte"));
  assert.strictEqual(button.getAttribute("aria-expanded"), "true");
  assert.strictEqual(focused, field, "focus in the field");
  button.fire("click");
  assert.ok(!fold.isOpen(), "second tap folds");
  assert.strictEqual(button.getAttribute("aria-expanded"), "false");
  assert.strictEqual(focused, button);
  fold.open();
  field.fire("keydown", { key: "Escape" });
  assert.ok(!fold.isOpen(), "Escape folds");
  assert.strictEqual(focused, button, "focus back to the magnifier");
  fold.open();
  field.fire("blur");
  focused = field; timers.forEach((f) => f()); timers = [];
  assert.ok(fold.isOpen(), "a datalist pick (focus back in the field) keeps it open");
  field.fire("blur");
  focused = null; timers.forEach((f) => f()); timers = [];
  assert.ok(!fold.isOpen(), "leaving the field folds");
});

test("mobile: first-run set-up and AI settings — one column, full-width fields, 16 px inputs under 640 px", () => {
  const css = read("public/app.css");
  const i = css.lastIndexOf("@media (max-width: 640px) {");
  const block = css.slice(i, css.indexOf("\n}", i));
  assert.ok(i > css.indexOf(".mg-setup__field {"), "after the base rules, so it wins");
  assert.match(block, /\.mg-setup__field \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(block, /\.mg-setup__input \{[^}]*font-size: 16px/);
  assert.match(block, /\.mg-setup__btns \.bn-btn[^{]*\{[^}]*flex: 1 1 auto/);
  assert.match(css, /\.mg-setup__code \{[^}]*overflow-wrap: anywhere/, "long commands wrap, no sideways scroll");
  const html = read("public/index.html");
  assert.match(html, /id="mem-llmset" data-i18n="settings.aiSettings"/);
  assert.match(read("public/setup.js"), /closeOptions\(\); openLlmset|closeOptions\(\); open/, "the settings sheet closes when a tile opens");
});

test("mobile: the back button closes the layer opened last instead of leaving the page", () => {
  let phone = true, pop = null;
  const calls = [];
  const history = { pushState(st) { calls.push("push:" + st.memglow); }, back() { calls.push("back"); if (pop) pop(); } };
  const back = app.setupBackClose({ history, onPop: (fn) => { pop = fn; }, compact: () => phone });
  const closed = [];
  // Note opened, then Settings over it: two entries; the system back closes Settings first.
  back.opened("note", () => closed.push("note"));
  back.opened("note", () => closed.push("note")); // another note in the same sheet: no second entry
  back.opened("settings", () => closed.push("settings"));
  assert.deepStrictEqual(calls, ["push:note", "push:settings"]);
  pop();
  assert.deepStrictEqual(closed, ["settings"]);
  pop();
  assert.deepStrictEqual(closed, ["settings", "note"]);
  assert.strictEqual(back.depth(), 0);
  pop(); // nothing open: the browser goes on as usual, nothing is closed twice
  assert.deepStrictEqual(closed, ["settings", "note"]);
  // Closed by its own button: its history entry is used up, and that "back" closes nothing else.
  back.opened("note", () => closed.push("note-again"));
  back.opened("settings", () => closed.push("settings-again"));
  back.closed("settings");
  assert.strictEqual(calls[calls.length - 1], "back");
  assert.strictEqual(back.depth(), 1);
  assert.deepStrictEqual(closed, ["settings", "note"], "the note stays open");
  back.closed("settings"); // already closed: no second back
  assert.strictEqual(calls.filter((c) => c === "back").length, 1);
  // On a computer nothing is pushed: the back button keeps its usual meaning.
  phone = false;
  const before = calls.length;
  back.opened("other", () => {});
  assert.strictEqual(calls.length, before);
  assert.strictEqual(app.setupBackClose({ history: null }), null);
});

test("mobile: Back after a link shows the note read before, then closes the sheet; Close takes every entry back", () => {
  let pop = null;
  const calls = [];
  const history = {
    pushState(st) { calls.push("push:" + st.memglow); },
    back() { calls.push("back"); if (pop) pop(); },
    go(n) { calls.push("go:" + n); if (pop) pop(); },
  };
  const back = app.setupBackClose({ history, onPop: (fn) => { pop = fn; }, compact: () => true });
  const seen = [];
  assert.strictEqual(back.step("note", () => {}), false, "no sheet open: nothing to step in");
  back.opened("note", () => seen.push("close"));
  assert.strictEqual(back.step("note", () => seen.push("to A")), "push"); // A -> link to B
  assert.strictEqual(back.step("note", () => seen.push("to B")), "push"); // B -> link to C
  assert.deepStrictEqual(calls, ["push:note", "push:note", "push:note"], "one entry per link, all the sheet's own");
  assert.strictEqual(back.depth(), 1, "still one layer");
  pop();
  assert.deepStrictEqual(seen, ["to B"], "Back: the note read before, the sheet stays open");
  pop();
  assert.deepStrictEqual(seen, ["to B", "to A"]);
  pop();
  assert.deepStrictEqual(seen, ["to B", "to A", "close"], "then Back closes the sheet");
  assert.strictEqual(back.depth(), 0);
  // Close (the button, Escape) with two links followed: the three entries go at once, nothing is called.
  back.opened("note", () => seen.push("close-2"));
  back.step("note", () => seen.push("x"));
  back.step("note", () => seen.push("y"));
  back.closed("note");
  assert.strictEqual(calls[calls.length - 1], "go:-3");
  assert.strictEqual(seen.length, 3, "that move closes and reopens nothing");
  assert.strictEqual(back.depth(), 0);
  // The sheet's own back arrow: the entry of that step is used up, the next Back closes.
  back.opened("note", () => seen.push("close-3"));
  back.step("note", () => seen.push("z"));
  assert.strictEqual(back.unstep("note"), true);
  assert.strictEqual(calls[calls.length - 1], "back");
  assert.strictEqual(back.unstep("note"), false, "no step left");
  pop();
  assert.strictEqual(seen[seen.length - 1], "close-3");
  // Settings over a note that has steps: Back closes Settings first, the steps are untouched.
  back.opened("note", () => seen.push("close-4"));
  back.step("note", () => seen.push("step-4"));
  back.opened("settings", () => seen.push("settings"));
  pop();
  assert.strictEqual(seen[seen.length - 1], "settings");
  pop();
  assert.strictEqual(seen[seen.length - 1], "step-4");
  // Never more than BACK_STEPS entries: after that the last one is reused.
  let pushes = calls.filter((c) => c === "push:note").length;
  for (let i = 0; i < app.BACK_STEPS + 5; i++) back.step("note", () => seen.push("s" + i));
  assert.strictEqual(calls.filter((c) => c === "push:note").length - pushes, app.BACK_STEPS);
  pop();
  assert.strictEqual(seen[seen.length - 1], "s" + (app.BACK_STEPS + 4), "the last link followed is the one undone");
  // The page uses it: one entry per link in the sheet, none for a note read again or reached by Back.
  const src = read("public/app.js");
  assert.match(src, /var pas = retour\.step\("note", reculerNote\);/);
  assert.match(src, /if \(filNotes\[filNotes\.length - 2\] === f\.id\) \{ filNotes\.pop\(\); retour\.unstep\("note"\); \}/);
  assert.match(src, /else if \(haut !== f\.id && !retourNote\) \{/);
});

test("mobile: a tap beside a bubble opens the note nearest to the finger", () => {
  const pts = [{ x: 100, y: 100, d: 50 }, null, { x: 130, y: 100, d: 20 }, { x: 300, y: 300, d: 10 }];
  assert.strictEqual(app.plusProche(pts, 104, 103, 24), 0, "5 px away: that one");
  assert.strictEqual(app.plusProche(pts, 122, 100, 24), 2, "nearer to the second");
  assert.strictEqual(app.plusProche(pts, 200, 200, 24), -1, "nothing within 24 px: the background");
  assert.strictEqual(app.plusProche(pts, 115, 100, 24), 2, "same distance: the one in front wins");
  assert.strictEqual(app.plusProche([], 0, 0, 24), -1);
  // Wired for touch only: a mouse click on the background stays a background click.
  // The note under the finger at the moment of the tap decides — whatever the library reports (a
  // bubble, a line, the background); a mouse click keeps the library's answer.
  const src = read("public/app.js");
  assert.match(src, /onNodeClick\(function\(n, ev\) \{\s*if \(ev && ev\.pointerType === "touch"\) toucher\(n, ev\);\s*else cliquerNoeud\(n\);/);
  assert.match(src, /onLinkClick\(function\(l, ev\) \{[^}]*if \(ev && ev\.pointerType === "touch"\) toucher\(null, ev\);/);
  assert.match(src, /onBackgroundClick\(function\(ev\) \{\s*if \(ev && ev\.pointerType === "touch"\) toucher\(null, ev\);\s*else cliquerFond\(\);/);
  assert.match(src, /function toucher\(n, ev\) \{\s*var sous = viseDoigt\(vise, ev\) \|\| noteSousLeDoigt\(ev\);\s*vise = null;\s*if \(sous\) \{ cliquerNoeud\(sous\); return; \}/);
});

test("mobile: a tap opens the note the finger came down on, even if the layout moved it before the tap is reported", () => {
  const note = { id: "a" };
  const down = { id: 7, x: 100, y: 200, note };
  assert.strictEqual(app.viseDoigt(down, { pointerId: 7, clientX: 103, clientY: 198 }), note, "same finger, lifted where it came down");
  assert.strictEqual(app.viseDoigt(down, { pointerId: 8, clientX: 100, clientY: 200 }), null, "another finger: look again");
  assert.strictEqual(app.viseDoigt(down, { pointerId: 7, clientX: 130, clientY: 200 }), null, "the finger travelled: look again");
  assert.strictEqual(app.viseDoigt({ id: 7, x: 100, y: 200, note: null }, { pointerId: 7, clientX: 100, clientY: 200 }), null, "nothing under it when it came down: look again");
  assert.strictEqual(app.viseDoigt(null, { pointerId: 7, clientX: 100, clientY: 200 }), null);
  const src = read("public/app.js");
  assert.match(src, /el\.addEventListener\("pointerdown", function\(ev\) \{\s*if \(!ev\.isTrusted\) return;\s*vise = ev\.pointerType === "touch"[^;]*noteSousLeDoigt\(ev\) \} : null;\s*\}, true\);/, "taken at pointerdown, touch only, before the library's own handlers");
});

test("mobile: the tap that follows a pinch is not lost — the library's drag flag is cleared when the last finger lifts", () => {
  const d = app.suiviDoigts();
  d.down(1);
  assert.strictEqual(d.up(1), false, "one finger, a tap or a drag: nothing to clear");
  d.down(1); d.down(2);
  assert.strictEqual(d.up(1), false, "first finger of a pinch lifts: one is still down");
  assert.strictEqual(d.up(2), true, "the last finger of a pinch lifts: clear");
  d.down(3);
  assert.strictEqual(d.up(3), false, "the next single tap: nothing again");
  d.down(4); d.down(4); d.down(5); d.up(9);
  assert.strictEqual(d.up(5), false);
  assert.strictEqual(d.up(4), true, "a finger counted once, an unknown one ignored");
  const src = read("public/app.js");
  assert.match(src, /\["pointerdown", "pointermove", "pointerup"\]\.forEach\(function\(type\) \{\s*c\.dispatchEvent\(new PointerEvent\(type, \{ pointerType: "mouse", button: 0, movementX: 4, movementY: 4, bubbles: false \}\)\);/, "a made-up drag on the library's container, heard by nobody else");
  assert.match(src, /if \(ev\.isTrusted && ev\.pointerType === "touch" && doigts\.up\(ev\.pointerId\)\) setTimeout\(finPincement, 0\);/, "real touches only, after the library has seen the real release");
  // The fix leans on the vendored library keeping one pressed flag and this container: say so if a new bundle changes them.
  const vendor = read("public/vendor/memglow-graph.js");
  ["isPointerPressed", "isPointerDragging", 'className="scene-container"', "clickAfterDrag"].forEach((k) => assert.ok(vendor.includes(k), "vendored library still has " + k));
});

test("mobile: a long list of the Memory cost tile folds to five rows and a '+ n more.' button", () => {
  const cost = require("../public/cost.js");
  const mk = (n, cls) => {
    const classes = new Set(cls || []);
    const parent = { inserted: [], insertBefore(b, ref) { this.inserted.push([b, ref]); } };
    return { children: Array.from({ length: n }, () => ({ tagName: "LI" })), nextSibling: "next", parentNode: parent,
      classList: { add: (c) => classes.add(c), contains: (c) => classes.has(c) }, classes };
  };
  const long = mk(12), short = mk(5), arch = mk(30, ["mg-arch__list"]), again = mk(9);
  const root = { querySelectorAll: (sel) => { assert.strictEqual(sel, ".mg-cost__list"); return [long, short, arch, again]; } };
  const doc = { createElement: (tag) => ({ tag, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }) };
  cost.costFold(root, (k, v) => k + ":" + v.n, { 3: true }, doc);
  assert.ok(long.classes.has("mg-cost__list--folded"));
  const [btn, ref] = long.parentNode.inserted[0];
  assert.strictEqual(btn.textContent, "cost.moreCount:7");
  assert.strictEqual(btn.attrs["data-unfold"], "0");
  assert.strictEqual(btn.className, "bn-btn mg-cost__more");
  assert.strictEqual(ref, "next", "the button comes right after its list");
  assert.ok(!short.classes.has("mg-cost__list--folded"), "five rows: nothing to fold");
  assert.ok(!arch.classes.has("mg-cost__list--folded"), "the archive list stays whole");
  assert.ok(!again.classes.has("mg-cost__list--folded"), "a list the reader unfolded stays unfolded after a redraw");
  // Phone only: outside the media queries the button is hidden and the class does nothing.
  const css = read("public/app.css");
  assert.match(css, /\n\.bn-btn\.mg-cost__more \{ display: none; \}/);
  assert.match(css, /@media [^{]*\{\s*\.mg-cost__list--folded > li:nth-child\(n\+6\) \{ display: none; \}/);
});

test("search across languages: a French query finds notes named in English, by name, folder, group and description", () => {
  const nodes = [
    { id: "user-the-family", label: "The family", description: "Who we are.", theme: "family", subtheme: "household" },
    { id: "fam-admin", label: "Family papers and records", description: "", theme: "family", subtheme: "admin-finance" },
    { id: "ha-boiler", label: "Nx climate boiler tuning", description: "Curves of the heat pump.", theme: "home", subtheme: "heating-climate" },
    { id: "career", label: "Career", description: "Job search.", theme: "work", subtheme: "career" },
    { id: "sec", label: "Safety and firewall", description: "Rules of the router; credentials are elsewhere.", theme: "tech", subtheme: "network" },
    { id: "bike", label: "Cargo bike", description: "", theme: "family", subtheme: "vehicles" },
    { id: "pw", label: "Vault", description: "Where each password lives.", theme: "tech", subtheme: "nas" },
  ];
  const names = { family: "Moi & famille", home: "Maison", work: "Pro", tech: "Tech & Claude" };
  const o = { theme: (n) => names[n.theme], sous: (n) => n.subtheme.replace(/-/g, " ") };
  const ids = (q) => app.chercherNotes(nodes, q, 9, o).map((n) => n.id);
  assert.deepStrictEqual(ids("famille"), ["user-the-family", "fam-admin", "bike"], "the table (famille = family) on the name, shortest name first; then the group's own name");
  assert.deepStrictEqual(ids("Famille"), ids("famille"));
  assert.deepStrictEqual(ids("chauffage"), ["ha-boiler"], "boiler stands for chauffage; heating is also its folder");
  assert.deepStrictEqual(ids("chauff"), ["ha-boiler"], "four letters that begin a word of the table already stand for it");
  assert.deepStrictEqual(ids("sécurité"), ["sec"], "accents are folded");
  assert.deepStrictEqual(ids("securite"), ["sec"]);
  assert.deepStrictEqual(ids("mot de passe"), ["pw", "sec"], "an expression is one idea, found in a description (the one that says it earliest first)");
  assert.deepStrictEqual(ids("maison"), ["ha-boiler"], "the group's name, as the reader wrote it");
  assert.deepStrictEqual(ids("voiture"), ["bike"], "the folder (vehicles); and car is not career");
  assert.deepStrictEqual(ids("pare-feu réseau"), ["sec"], "every idea of the query must be there");
  assert.deepStrictEqual(ids("famille pare-feu"), []);
  assert.deepStrictEqual(ids("le la les"), [], "little words alone find nothing");
  // What was typed keeps the first places: the name as before, whatever the table says.
  assert.deepStrictEqual(ids("fam")[0], "fam-admin");
  assert.deepStrictEqual(app.chercherNotes(nodes, "career", 9).map((n) => n.id), ["career"], "without the names of groups and folders it still works");
  assert.deepStrictEqual(app.ideesDe("mot de passe du nas").map((i) => i.mot), ["mot de passe", "nas"]);
  // The table: folded (no accent, lower case), and no word on two lines that would glue two ideas by accident.
  for (const line of app.MOTS_EQUIVALENTS) assert.strictEqual(line, app.plierTexte(line), line);
  // The eight languages say "nothing for …" with the words typed.
  for (const l of ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"]) assert.match(JSON.parse(read("public/i18n/" + l + ".json"))["search.none"], /\{q\}/, l);
});

// M2 of the 12-21 critique: the FR ↔ EN table put unrelated notes first. It is now a fallback with
// one idea per line; these are the queries that went wrong on the real memory.
test("search across languages: the table is a tight fallback, and the first rows are the right notes", () => {
  const N = (id, label, description, subtheme, theme) => ({ id, label, description: description || "", subtheme: subtheme || "general", theme: theme || "tech" });
  const nodes = [
    N("plan", "Nx audit cleanup plan", "Read-only cleanup plan for the automations."),
    N("map", "Household documents filing map", "Where each paper is filed.", "admin-finance", "family"),
    N("ha-admin", "Nx access and admin", "Admin accounts of Home Assistant."),
    N("works", "Orchard listing watch how it works", "How the watch works, step by step."),
    N("reno", "Renovation neighbour 12", "The neighbour's renovation."),
    N("banner", "Live graph split banner", "The auto-split banner and the auto mode."),
    N("bike", "Cargo bike", "", "vehicles", "family"),
    N("facts", "Set b outdated yaml", "Key facts and key points of the set."),
    N("clean", "Picture clean up set 4", "The clean-up list."),
    N("ssh", "Office network ssh", "SSH keys per machine.", "network"),
    N("job", "Job requests 2026", "Roles applied for.", "career", "work"),
    N("health", "Nx health review", "Whole-house health review of the system."),
    N("mac", "Mac", "Summary of the Mac's set-up."),
    N("gate", "Broken gate hinge", "The gate opened alone."),
    N("gate-parts", "Broken gate hinge followups", "What was done after."),
    N("hub", "Acme hub", "The family's web page.", "portal"),
    N("nas-layout", "Nas folder layout", "Folders of volume1."),
    N("flight", "Zed airways claim 2026", "A delayed flight, closed."),
  ];
  const names = { family: "Moi & famille", work: "Pro", tech: "Tech & Claude" };
  const o = { theme: (n) => names[n.theme], sous: (n) => n.subtheme.replace(/-/g, " "), liens: (n) => (n.id === "hub" ? 9 : 1) };
  const ids = (q) => app.chercherNotes(nodes, q, 9, o).map((n) => n.id);
  assert.deepStrictEqual(ids("carte"), ["map"], "a map, not a plan");
  assert.deepStrictEqual(ids("papiers"), ["map"], "documents, not Home Assistant's admin");
  assert.deepStrictEqual(ids("travaux"), ["reno"], "not 'how it works'");
  assert.deepStrictEqual(ids("voiture"), ["bike"], "not auto-split");
  assert.deepStrictEqual(ids("clé"), ["ssh"], "keys; neither 'key facts' nor 'clean up'");
  assert.deepStrictEqual(ids("travail"), ["job"], "the job, and the Pro group's folder; 'work' is not 'works'");
  assert.deepStrictEqual(ids("poste"), ["job"]);
  assert.deepStrictEqual(ids("santé"), [], "the system's health is not one's health: nothing is better than noise");
  assert.deepStrictEqual(ids("résumé"), [], "'summary' is in any description");
  assert.deepStrictEqual(ids("portail"), ["gate", "hub", "gate-parts"], "the gate and the portal; a part waits behind the whole notes");
  assert.deepStrictEqual(ids("vol"), ["flight"], "three letters are a whole word: not volume1");
  // One idea per line: none of the words that glued two ideas is back.
  const line = (w) => app.MOTS_EQUIVALENTS.filter((l) => (" " + l + " ").includes(" " + w + " "));
  for (const w of ["plan", "admin", "administratif", "auto", "works", "key", "health", "summary", "doctor"]) assert.deepStrictEqual(line(w), [], w);
  assert.strictEqual(line("portal").length, 1);
});

test("search across languages: what was typed first; the table only when fewer than three names hold it", () => {
  const nodes = [
    { id: "a", label: "Plan of the week" }, { id: "b", label: "Garden plan" }, { id: "c", label: "Planning 2026" },
    { id: "m", label: "World map" }, { id: "d", label: "Other", description: "A map of the attic." },
  ];
  const ids = (q, list) => app.chercherNotes(list || nodes, q, 9).map((n) => n.id);
  assert.deepStrictEqual(ids("map"), ["m", "d"], "typed: the name, then the description");
  assert.deepStrictEqual(ids("carte"), ["m", "d"], "nothing typed is found: the table (carte = map), the name before the description");
  const cartes = nodes.concat([{ id: "x", label: "Carte grise" }, { id: "y", label: "Carte bancaire" }, { id: "z", label: "Carte vitale" }]);
  assert.deepStrictEqual(ids("carte", cartes), ["y", "x", "z"], "three names hold the word: the table is not used");
  // A description reached only through the table never fills the list next to three better notes.
  const many = [{ id: "f1", label: "Family tree" }, { id: "f2", label: "Family rules" }, { id: "f3", label: "The family" }, { id: "f4", label: "Recipes", description: "What the family cooks." }];
  assert.deepStrictEqual(ids("famille", many), ["f3", "f1", "f2"]);
  assert.deepStrictEqual(ids("famille", many.slice(2)), ["f3", "f4"], "with fewer than three, it helps");
  // Descriptions: the one that says it earliest comes first, not the shortest name.
  const desc = [{ id: "late", label: "Zed", description: "Routers, switches and, last, each password." }, { id: "early", label: "A long name here", description: "Password vault." }];
  assert.deepStrictEqual(ids("mot de passe", desc), ["early", "late"]);
  // Folders: the most linked note first.
  const dossier = [{ id: "p1", label: "Alpha", subtheme: "vehicles" }, { id: "p2", label: "Beta long", subtheme: "vehicles" }];
  assert.deepStrictEqual(app.chercherNotes(dossier, "voiture", 9, { sous: (n) => n.subtheme, liens: (n) => (n.id === "p2" ? 5 : 1) }).map((n) => n.id), ["p2", "p1"]);
});

test("phone search: matching notes ranked for a list of rows; the list exists only in the phone layout", () => {
  const nodes = [
    { id: "a", label: "Garden plan" }, { id: "b", label: "Plan of the week" }, { id: "c", label: "Airplane tickets" },
    { id: "plan-b", label: "Fallback" }, { id: "e", label: "Planning 2026" }, { id: "f", label: "Other" },
  ];
  assert.deepStrictEqual(app.chercherNotes(nodes, " PLAN ", 6).map((n) => n.id), ["b", "e", "a", "c", "plan-b"],
    "starts with it, then a word starts with it, then contains (name or id)");
  assert.deepStrictEqual(app.chercherNotes(nodes, "plan", 2).map((n) => n.id), ["b", "e"], "capped");
  assert.deepStrictEqual(app.chercherNotes(nodes, "  ", 6), [], "nothing typed: no list");
  assert.deepStrictEqual(app.chercherNotes(nodes, "zzz", 6), []);
  assert.match(read("public/index.html"), /<ul class="mem-cherche__resultats" id="mem-cherche-resultats" role="listbox"[^>]* hidden>/);
  const css = read("public/app.css");
  assert.match(css, /\n\.mem-cherche__resultats \{ display: none; \}/, "hidden outside the phone layout");
  assert.match(css, /@media \(max-width: 640px\)[^{]*\{\s*\.mem-cherche\.mem-cherche--ouverte \.mem-cherche__resultats:not\(\[hidden\]\) \{\s*display: block;/);
});

test("Memory cost: the graph being ready or a new language redraws the report, without fetching it again", () => {
  const cost = require("../public/cost.js");
  assert.strictEqual(cost.costOnEvent(true, false), "draw");
  assert.strictEqual(cost.costOnEvent(true, true), "draw", "a refresh in flight will draw again when it lands");
  assert.strictEqual(cost.costOnEvent(false, true), "wait", "the first load is on its way: no second request");
  assert.strictEqual(cost.costOnEvent(false, false), "fetch", "nothing yet and nothing coming");
  const src = read("public/cost.js");
  assert.doesNotMatch(src, /addEventListener\("memglow:(pret|language)", load\)/);
});

test("phone: the glow follows the density of notes on the screen, and only in the phone layout", () => {
  assert.strictEqual(app.lueurDensite(1280 * 720, 543), 1, "a computer screen: the glow as set");
  const phone = app.lueurDensite(356 * 523, 543);
  assert.ok(phone > 0.45 && phone < 0.5, "543 notes on a phone: about half (" + phone + ")");
  assert.strictEqual(app.lueurDensite(356 * 523, 5000), 0.45, "never under 0.45");
  assert.strictEqual(app.lueurDensite(356 * 523, 40), 1, "a small memory keeps its glow");
  assert.strictEqual(app.lueurDensite(0, 543), 1);
  assert.strictEqual(app.lueurDensite(356 * 523, 0), 1);
  assert.match(read("public/app.js"), /var dense = compact\(\) && donnees \? lueurDensite\(/);
});

test("panel: coming back to the page reloads it quietly — not hidden, not while typing, not twice in a row", () => {
  const { controlRefreshOnReturn: due } = require("../public/control.js");
  const now = 1e6;
  assert.strictEqual(due({ hidden: false, busy: false, now, lastLoad: now - 30000 }), true, "back after 30 s: reload");
  assert.strictEqual(due({ hidden: true, busy: false, now, lastLoad: now - 30000 }), false, "the page going to the background: nothing");
  assert.strictEqual(due({ hidden: false, busy: true, now, lastLoad: now - 30000 }), false, "a field being typed in is never redrawn");
  assert.strictEqual(due({ hidden: false, busy: false, now, lastLoad: now - 1000 }), false, "visibilitychange then pageshow: once");
  assert.strictEqual(due({ hidden: false, busy: false, now, lastLoad: 0 }), true, "nothing loaded yet");
  const js = read("public/control.js");
  assert.ok(/addEventListener\("visibilitychange", onReturn\)/.test(js), "wired on visibilitychange");
  assert.ok(/addEventListener\("pageshow", function \(e\) \{ if \(e\.persisted\) onReturn\(\); \}\)/.test(js), "and on a page restored by the back button");
});

test("the layout stops when it has cooled, not after 15 s of wall clock (a slow phone no longer freezes it hot)", () => {
  assert.strictEqual(app.ALPHA_FIN, 0.001);
  const pas = app.pasLayout(0.0228);
  assert.ok(pas >= 295 && pas <= 305, "default decay: about 300 steps, on every device: " + pas);
  const restaure = app.pasLayout(0.1);
  assert.ok(restaure >= 64 && restaure <= 67, "a restored layout: about 65 steps: " + restaure);
  // What the wall clock gave: 900 steps at 60 frames a second (cold long before), 30 at two frames a second (hot).
  assert.ok(Math.pow(1 - 0.0228, 15 * 60) < 1e-8 && Math.pow(1 - 0.0228, 15 * 2) > 0.45);
  assert.ok(Math.pow(1 - 0.0228, pas) < app.ALPHA_FIN, "cooled at the last step");
  [[0], [1], [NaN], [-0.1], [0.0228, 0], [0.0228, 2]].forEach((a) => assert.strictEqual(app.pasLayout(...a), Infinity));
  const js = read("public/app.js");
  assert.match(js, /graphe\.cooldownTime\(Infinity\)\.d3AlphaMin\(ALPHA_FIN\);/, "the clock is off, the energy decides");
  assert.ok(!/cooldownTime\((?!Infinity)/.test(js), "no other wall-clock limit");
  assert.ok(js.includes("else if (cadrageAuto && performance.now() - (cadrageHorloge || debutLayout) > (cadrageHorloge ? CADRAGE_SUITE_MS : CADRAGE_MS)) {\n        cadrageHorloge = performance.now();\n        cadrer(900);"), "a slow device still gets its framing 15 s in, as when the layout stopped there — and again every few seconds until the layout rests");
  assert.match(js, /CADRAGE_MS = 15e3, CADRAGE_SUITE_MS = 8e3, cadrageHorloge = 0,/);
  // The vendored library must still end a layout on the energy floor (and by nothing else we did not set).
  const vendor = read("public/vendor/memglow-graph.js");
  assert.ok(/cooldownTime:\{default:15e3/.test(vendor), "library default: 15 s — the one this change switches off");
  assert.ok(/d3AlphaMin>0&&[\w$]+\.d3ForceLayout\.alpha\(\)<[\w$]+\.d3AlphaMin\?\([\w$]+\.engineRunning=!1,[\w$]+\.onEngineStop\(\)\)/.test(vendor), "library stops under d3AlphaMin");
});

test("a gesture takes the camera from a flight in progress (the first pinch of a first visit is not undone)", () => {
  const js = read("public/app.js");
  const start = js.split('controles.addEventListener("start", function() {')[1].split("});")[0];
  assert.match(start, /cadrageAuto = false;\s*prendreCamera\(\);/, "every gesture start: no more automatic framing, and the flight in progress is cut");
  const fn = js.split("function prendreCamera() {")[1].split("\n  }")[0];
  assert.match(fn, /graphe\.cameraPosition\(\{ x: p\.x, y: p\.y, z: p\.z \}, \{ x: c\.x, y: c\.y, z: c\.z \}, 0\);/, "the camera stays where it is, no duration");
  // It leans on the vendored library ending its flights when a new position is asked (and on a 0 duration being applied at once).
  const vendor = read("public/vendor/memglow-graph.js");
  assert.ok(/povPosTween\)===null\|\|[\w$]+===void 0\|\|[\w$]+\.end\(\),\([\w$]+=[\w$]+\.povTgtTween\)===null\|\|[\w$]+===void 0\|\|[\w$]+\.end\(\),![\w$]+\)[\w$]+\([\w$]+\),[\w$]+\([\w$]+\);else/.test(vendor), "library: cameraPosition ends the flights in progress, then sets the position when the duration is 0");
});

test("the control panel has a door in the page header (a named link; on a phone a 44 px icon that keeps its name)", () => {
  const html = read("public/index.html");
  const head = html.split('<header class="mg-head">')[1].split("</header>")[0];
  assert.match(head, /<a class="bn-btn mg-head__panneau" href="\/panel"><svg [^>]*aria-hidden="true"[^>]*>.*<\/svg><span data-i18n="panel\.nightShift">Night Shift<\/span><\/a>/);
  for (const l of ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"]) assert.ok(JSON.parse(read("public/i18n/" + l + ".json"))["panel.nightShift"], l);
  const css = read("public/app.css");
  const phone = css.split("DOOR — phone only")[1];
  assert.match(phone, /\.mg-head__panneau \{ position: relative; width: 44px; min-width: 44px; min-height: 44px; padding: 0; \}/);
  assert.match(phone, /\.mg-head__panneau span \{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect\(0 0 0 0\);/, "the name is clipped, not removed");
  assert.ok(!/\.mg-head__panneau span \{[^}]*display: none/.test(css));
});

test("the viewer page has its tab icon (the panel's dot) and paints the browser bar in the page's colour", () => {
  const html = read("public/index.html"), panel = read("public/panel.html");
  const icon = /<link rel="icon" href="data:image\/svg\+xml,[^"]+">/.exec(html);
  assert.ok(icon, "no icon: a grey globe in the tab and a 404 for /favicon.ico");
  assert.ok(panel.includes(icon[0]), "the same dot on both pages");
  assert.ok(!/["<>]/.test(icon[0].slice('<link rel="icon" href="'.length, -2)), "the data URL holds no double quote and no raw angle bracket");
  const bg = /body \{[^}]*background: (#[0-9A-Fa-f]{6});/.exec(read("public/app.css"))[1];
  assert.ok(html.includes('<meta name="theme-color" content="' + bg + '">'), "the phone's browser bar takes the page background");
  // The page's own policy allows it (img-src … data:), on both pages.
  const csp = read("server.js").match(/"Content-Security-Policy": "[^"]+"/g);
  assert.ok(csp.length >= 2 && csp.every((c) => /img-src 'self' data:/.test(c)));
});

// S8 of the 12-21 critique: 36 + 38 + 163 + 84 + 8 = 329 under "406 notes". The rest is said.
test("groups: the notes in no group are counted beside the total, so the groups add up", () => {
  assert.strictEqual(app.notesHorsGroupes(406, [{ notes: 36 }, { notes: 38 }, { notes: 163 }, { notes: 84 }, { notes: 8 }]), 77);
  assert.strictEqual(app.notesHorsGroupes(10, [{ notes: 4 }, { notes: 6 }]), 0, "nothing to say when they add up");
  assert.strictEqual(app.notesHorsGroupes(3, [{ notes: 5 }]), 0, "never negative");
  assert.strictEqual(app.notesHorsGroupes(7, null), 7);
  // The index is the table of contents, in no group by nature: it is not "a note in no group".
  assert.strictEqual(app.notesHorsGroupes(489, [{ notes: 50 }, { notes: 80 }, { notes: 207 }, { notes: 117 }, { notes: 34 }], 1), 0, "only the index outside: nothing is said");
  assert.strictEqual(app.notesHorsGroupes(491, [{ notes: 488 }], 1), 2, "two real notes of an unknown theme are still said");
  assert.strictEqual(app.notesHorsGroupes(10, [{ notes: 10 }], 1), 0, "never negative");
  assert.strictEqual(app.notesHorsGroupes(12, [{ notes: 10 }], undefined), 2);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8"), /notesHorsGroupes\(donnees\.nodes\.length, groupes\(\), donnees\.nodes\.filter\(function\(n\) \{ return themeDe\(n\) === "index"; \}\)\.length\)/);
  assert.match(read("public/index.html"), /<span class="mem-hud__hors" id="mem-hors" data-i18n-attr="title:stats\.outsideTitle"[^>]* hidden><\/span><\/p>/);
  assert.match(read("public/app.js"), /hors\.textContent = dehors \? " · " \+ appNum\(dehors\) \+ " " \+ T\("stats\.outside"\) : "";/);
  for (const l of ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"]) assert.ok(JSON.parse(read("public/i18n/" + l + ".json"))["stats.outside"], l);
});
