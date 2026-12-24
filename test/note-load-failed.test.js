"use strict";
// With the server away, a tap on a note did nothing and the "connection lost" banner sat under the
// phone's sheet and thumb bar. The note's sheet now opens and says why there is no text; the
// banner is above the sheet on the phone layout.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const M = require("../public/app.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];

test("a note that could not be fetched: what the graph knows, and why there is no text", () => {
  const node = { id: "notes/a", label: "A note", theme: "home", subtheme: "home/heating", x: 1, y: 2, z: 3, __mesh: {} };
  const lost = M.noteEchouee(node, new TypeError("Failed to fetch"));
  assert.deepStrictEqual(lost, { id: "notes/a", label: "A note", theme: "home", subtheme: "home/heating", description: "", outgoing: [], incoming: [], failed: "load" });
  const e500 = new Error("500"); e500.mgStatus = 500;
  assert.strictEqual(M.noteEchouee(node, e500).failed, "load");
  const e404 = new Error("404"); e404.mgStatus = 404;
  assert.strictEqual(M.noteEchouee(node, e404).failed, "gone", "removed or archived since: said as such, nothing to retry");
  assert.strictEqual(M.noteEchouee({ id: "x" }, null).label, "x", "no name known: its id");
  assert.strictEqual(M.noteEchouee(null, null).failed, "load");
});

test("the stage opens the sheet on that note, and the reader says it in place of the text", () => {
  const app = read("public/app.js"), note = read("public/note.js");
  assert.ok(app.includes("if (n && panneau && !(noteOuverte === id && !panneau.hidden)) { try { remplir(noteEchouee(n, e)); noteOuverte = null; nappeSale = true; } catch (err) {"), "the failed fetch opens the sheet, never throws, and never replaces the text of the same note already open");
  assert.ok(app.includes('showBody: !!avecCorps && !f.failed, failed: f.failed || ""'), "the reader is told");
  assert.ok(app.includes('f.failed ? T(f.failed === "gone" ? "note.gone" : "note.loadFailed")'), "no made-up date or link counts");
  const i = note.indexOf("if (d.failed) {"), j = note.indexOf("if (!d.showBody", i);
  assert.ok(i > 0 && j > i, "before the 'texts are not shown' line");
  const branch = note.slice(i, j);
  assert.ok(branch.includes('T(d.failed === "gone" ? "note.gone" : "note.loadFailed")'));
  assert.ok(branch.includes('setAttribute("role", "alert")'), "read out by a screen reader");
  assert.ok(branch.includes('if (d.failed !== "gone")') && branch.includes('T("common.retry")') && branch.includes("mg.stage.open(n.id, true)"), "a way to try again, unless the note is gone");
  // A sheet that could not load never passes for the note's text (no diff, no reading time).
  assert.ok(!/seen\[/.test(branch));
});

test("the words exist in the eight languages, and in the pages' own English", () => {
  const en = JSON.parse(read("public/i18n/en.json"));
  for (const k of ["note.loadFailed", "note.gone"]) {
    const seen = new Set();
    for (const l of LANGS) {
      const v = JSON.parse(read("public/i18n/" + l + ".json"))[k];
      assert.ok(typeof v === "string" && v.trim().length > 8, l + " " + k);
      seen.add(v);
    }
    assert.strictEqual(seen.size, LANGS.length, k + ": translated everywhere");
    assert.strictEqual(M.EN_APP[k], en[k]);
    assert.ok(read("public/note.js").includes(JSON.stringify(k) + ": " + JSON.stringify(en[k])));
  }
});

test("phone: the error banner sits above the day's sheet and the thumb bar, over everything", () => {
  const css = read("public/phone.css");
  const m = css.match(/\.mg-phone \.mg-banner \{([^}]*)\}/);
  assert.ok(m, "a rule for the phone layout");
  assert.ok(m[1].includes("bottom: calc(var(--ph-tab) + var(--ph-safe-b) + var(--ph-peek) + 10px)"), "above the strip of the sheet at rest");
  assert.ok(m[1].includes("z-index: calc(var(--ph-z-search) + 2)"), "over the sheet, the bar, a note, Settings and the search");
  assert.ok(css.includes(".mg-phone.ph-sheet-open .mg-banner, .mg-phone.ph-below .mg-banner, .mg-phone.ph-search .mg-banner { bottom: calc(var(--ph-tab) + var(--ph-safe-b) + 10px); }"), "a sheet open: just above the bar");
  assert.ok(css.includes(".mg-phone:has(#mem-panneau:not([hidden])) .mg-banner"), "a note open: at the bottom of its sheet");
  // The computer's rule is unchanged: bottom of the window.
  assert.match(read("public/app.css"), /\.mg-banner \{\s+position: fixed;\s+left: 50%;\s+bottom: var\(--bn-space-4\);/);
});
