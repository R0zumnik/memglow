"use strict";
// The 0.8 shell (docs/DESIGN-DIRECTION.md): the tokens, the bus, the files each area owns, and the
// few pure helpers of public/core.js and public/live.js.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const core = require("../public/core.js");
const live = require("../public/live.js");
const note = require("../public/note.js");
const phone = require("../public/phone.js");
const app = require("../public/app.js");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
/** The tokens of one theme block of tokens.css: { "--mg-ink": "#1C1B18", … } (hex values only). */
function tokensOf(block) {
  const out = {};
  for (const m of block.matchAll(/(--mg-[a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})\b/g)) out[m[1]] = m[2];
  return out;
}

test("shell: tokens.css declares values only, for paper and for ink, and the two dark blocks are the same", () => {
  const css = read("public/tokens.css");
  const light = tokensOf(css.split("@media (prefers-color-scheme: dark)")[0]);
  const darkMedia = css.split("@media (prefers-color-scheme: dark)")[1].split(':root[data-theme="dark"]')[0];
  const darkAttr = css.split(':root[data-theme="dark"] {')[1].split("}")[0];
  assert.deepStrictEqual(tokensOf(darkMedia), tokensOf(darkAttr), "the system-dark block and the chosen-dark block must not drift");
  assert.match(css, /:root:not\(\[data-theme="light"\]\)/);
  // No element is styled here: every selector is :root, the theme-class hook or @font-face.
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/(^|\})\s*([^{}@]+)\{/g).map((s) => s.replace(/^\}/, "").replace(/\{$/, "").trim());
  for (const s of selectors) assert.ok(/^:root/.test(s) || s === '[class*="th--"]', "tokens.css styles an element: " + s);
  assert.ok(!/https?:\/\//.test(css), "no outside URL");
  for (const k of ["--mg-bg", "--mg-surface", "--mg-ink", "--mg-accent", "--mg-line", "--mg-focus"]) assert.ok(light[k] && tokensOf(darkAttr)[k], k);
});

test("shell: every ink of the tokens reads at 4.5:1 on every surface it is put on, in both themes", () => {
  const css = read("public/tokens.css");
  const themes = { light: tokensOf(css.split("@media (prefers-color-scheme: dark)")[0]), dark: tokensOf(css.split(':root[data-theme="dark"] {')[1].split("}")[0]) };
  for (const [name, t] of Object.entries(themes)) {
    for (const bg of ["--mg-bg", "--mg-bg-2", "--mg-surface", "--mg-surface-2", "--mg-surface-3"]) {
      for (const ink of ["--mg-ink", "--mg-ink-2", "--mg-ink-3", "--mg-accent-ink", "--mg-ok", "--mg-warn", "--mg-crit", "--mg-act-read", "--mg-act-search", "--mg-act-write"]) {
        const r = ratio(t[ink], t[bg]);
        assert.ok(r >= 4.5, `${name}: ${ink} ${t[ink]} on ${bg} ${t[bg]} = ${r.toFixed(2)}`);
      }
    }
    assert.ok(ratio(t["--mg-on-accent"], t["--mg-accent"]) >= 4.5, name + ": text on the accent");
    assert.ok(ratio(t["--mg-accent"], t["--mg-surface"]) >= 4.5, name + ": the accent as a link");
  }
});

test("shell: the viewer loads its sheets and scripts in the order the cascade needs, each one served", () => {
  const html = read("public/index.html"), server = read("server.js");
  const css = [...html.matchAll(/<link rel="stylesheet" href="\/([a-z]+\.css)\?v=\{\{v:\1\}\}">/g)].map((m) => m[1]);
  assert.deepStrictEqual(css, ["tokens.css", "app.css", "shell.css", "note.css", "live.css", "hub.css", "phone.css"]);
  const js = [...html.matchAll(/<script src="\/([a-z0-9/-]+\.js)\?v=/g)].map((m) => m[1]);
  assert.deepStrictEqual(js, ["boot.js", "i18n.js", "core.js", "vendor/memglow-graph.js", "app.js", "cost.js", "zones.js", "setup.js", "note.js", "live.js", "phone.js", "hub.js"]);
  for (const f of css.concat(js)) assert.ok(server.includes(`"/${f}": ["${f}"`), f + " is not in server.js STATIC");
  assert.ok(html.indexOf("/boot.js") < html.indexOf("<body"), "the theme is resolved before the first paint");
  assert.match(read("public/panel.html"), /<link rel="stylesheet" href="\/tokens\.css\?v=\{\{v:tokens\.css\}\}">\n<link rel="stylesheet" href="\/panel\.css/);
  // One query for the phone, in three files.
  assert.strictEqual(phone.PHONE_QUERY, app.COMPACT_QUERY);
  assert.ok(read("public/phone.css").includes("@media " + app.COMPACT_QUERY + " {"));
});

test("shell: the shell's parts are in the page — bar, sheets, stage, dock, what lies under", () => {
  const html = read("public/index.html");
  for (const id of ["mg-pulse", "mg-theme-toggle", "mg-sheets", "mg-dock", "mg-today", "mg-today-sum", "mg-today-list", "mg-below", "mg-live", "mg-phone"]) {
    assert.strictEqual(html.split('id="' + id + '"').length - 1, 1, id);
  }
  const order = ['id="mg-sheets"', 'class="bn-tile bn-tile--deep mem-stage"', 'id="mg-dock"', 'id="mem-journal"', 'id="mg-below"', 'id="mg-cost"'].map((s) => html.indexOf(s));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), "order: " + order);
  assert.ok(html.indexOf('id="mg-setup"') > order[0] && html.indexOf('id="mg-setup"') < order[1], "the first-run set-up is the sheet");
  // Since 0.7.9 the groups and the AI settings are sections of the Settings drawer (test/hub.test.js), after the page.
  assert.ok(html.indexOf('id="mg-hub"') > order[5] && html.indexOf('id="mg-zones"') > html.indexOf('id="mg-hub"') && html.indexOf('id="mg-llmset"') > html.indexOf('id="mg-hub"'), "the two forms are in the drawer");
  assert.match(html, /id="mg-theme-toggle" data-i18n-attr="aria-label:shell\.themeToggle" aria-label="Light or dark"/);
});

test("shell: the bus — listeners are isolated, a late listener can replay, off() removes", () => {
  const bus = core.mgCreateBus(); const seen = [];
  const warn = console.warn; console.warn = () => {};
  try {
    bus.on("x", () => { throw new Error("boom"); });
    const off = bus.on("x", (d) => seen.push(d));
    bus.emit("x", 1);
    off(); bus.emit("x", 2);
    bus.on("x", (d) => seen.push("late" + d), true);
  } finally { console.warn = warn; }
  assert.deepStrictEqual(seen, [1, "late2"]);
  assert.strictEqual(bus.last("x"), 2);
});

test("shell: app.js speaks on the bus and never needs it (the page smoke test runs without it)", () => {
  const js = read("public/app.js");
  for (const e of ["graph:ready", "note:open", "note:close", "activity", "change", "stream", "stage:background"]) assert.ok(js.includes('emettre("' + e + '"'), e);
  assert.match(js, /if \(!BUS\) return;/);
  assert.match(js, /if \(themePage === "light"\) modeFond = "clair";\s*else if \(themePage === "dark" && modeFond === "clair"\) modeFond = "profond";/);
});

test("shell: helpers — ago, count-up, the other theme, the theme class", () => {
  const now = 1e12;
  assert.deepStrictEqual(core.mgAgo(now - 20e3, now), { key: "shell.justNow" });
  assert.deepStrictEqual(core.mgAgo(now - 61e3, now), { key: "common.minutesAgo", n: 1 });
  assert.deepStrictEqual(core.mgAgo(now - 3 * 3600e3, now), { key: "common.hoursAgo", n: 3 });
  assert.deepStrictEqual(core.mgAgo(now - 49 * 3600e3, now), { key: "common.daysAgo", n: 2 });
  assert.strictEqual(core.mgCountStep(0, 543, 0), 0);
  assert.strictEqual(core.mgCountStep(0, 543, 1), 543);
  assert.ok(core.mgCountStep(0, 543, 0.5) > 271, "eased out");
  assert.strictEqual(core.mgOtherTheme("light"), "dark");
  assert.strictEqual(core.mgOtherTheme("dark"), "light");
  assert.strictEqual(note.noteThemeClass("family"), "th--family");
  assert.strictEqual(note.noteThemeClass('x" onload="y'), "th--xonloady");
});

test("live: what changed in the last 24 hours — newest first, no index, nothing from the future; the pulse sentence", () => {
  const now = 1e12, h = 3600e3;
  const nodes = [{ id: "a", mtime: now - 2 * h, theme: "tech" }, { id: "b", mtime: now - 30 * h, theme: "tech" }, { id: "c", mtime: now - h, theme: "family" },
    { id: "MEMORY", mtime: now - 60e3, theme: "index" }, { id: "d", mtime: now + h, theme: "home" }, { id: "e", theme: "home" }];
  assert.deepStrictEqual(live.liveChanged(nodes, now, 24 * h).map((n) => n.id), ["c", "a"]);
  assert.strictEqual(live.liveLatest(nodes).id, "d");
  assert.deepStrictEqual(live.livePulseOf({ type: "write", who: "Claude Code", label: "Trip" }, "An assistant"), { key: "shell.pulseWrite", params: { who: "Claude Code", note: "Trip" } });
  assert.strictEqual(live.livePulseOf({ type: "search" }, "An assistant").params.who, "An assistant");
  assert.strictEqual(live.livePulseOf({ type: "read" }, "x").key, "shell.pulseRead");
});

test("live: the English fallback is en.json's, and the eight languages carry the shell's words", () => {
  const en = JSON.parse(read("public/i18n/en.json"));
  for (const k of Object.keys(live.EN_LIVE)) assert.deepStrictEqual(live.EN_LIVE[k], en[k], k);
  for (const l of LANGS) {
    const d = JSON.parse(read("public/i18n/" + l + ".json"));
    for (const k of ["shell.today", "shell.todayCount", "shell.todayNone", "shell.themeToggle", "shell.pulseCalm", "shell.pulseLast", "shell.pulseRead", "shell.pulseSearch", "shell.pulseWrite", "shell.someone", "shell.justNow"]) assert.ok(d[k], l + " " + k);
    if (l !== "en") assert.notStrictEqual(d["shell.todayNone"], en["shell.todayNone"], l + ": translated");
  }
});

test("shell: motion — every animation class has its reduced-motion rule, and the tokens collapse", () => {
  const css = read("public/shell.css"), tokens = read("public/tokens.css");
  const reduce = css.split("@media (prefers-reduced-motion: reduce)")[1];
  for (const k of [...css.matchAll(/^\.(mg-[a-z-]+) \{ animation: mg-/gm)].map((m) => m[1])) assert.ok(reduce.includes("." + k), k + " keeps moving under reduced motion");
  assert.match(reduce, /\.mg-brand__dot/);
  assert.match(tokens, /@media \(prefers-reduced-motion: reduce\) \{\s*:root \{ --mg-d-1: 0\.01ms;/);
  // No stars, anywhere (the owner's rule).
  for (const f of ["tokens.css", "shell.css", "live.css", "note.css", "phone.css", "core.js", "live.js", "note.js", "phone.js", "boot.js"]) assert.ok(!/\bstar(s|field|ry)?\b|étoile/i.test(read("public/" + f)), f);
});
