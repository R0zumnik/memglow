"use strict";
// The "alive" layer of the viewer (area: live — docs/DESIGN-DIRECTION.md § 9): the visit marker, the
// period the dock tells, the ribbon, who signed a change, the order of the story, what a burst of
// events may say — and the rules of its stylesheet (nothing loops, everything is still under
// reduced motion, no innerHTML, the eight languages).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const live = require("../public/live.js");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];
const H = 3600e3, DAY = 24 * H, NOW = 1e12;

test("live: the visit marker — a reload keeps it, a real absence moves it to when one left", () => {
  // First visit ever: nothing is "new".
  assert.deepStrictEqual(live.liveVisit(null, NOW, live.LIVE_SITTING_MS), { seen: NOW, since: null });
  // Seen 3 hours ago: what changed since then is new.
  assert.deepStrictEqual(live.liveVisit({ seen: NOW - 3 * H, since: NOW - 30 * H }, NOW, live.LIVE_SITTING_MS), { seen: NOW, since: NOW - 3 * H });
  // A reload one minute later is the same sitting: the marker stays where it was.
  assert.deepStrictEqual(live.liveVisit({ seen: NOW - 60e3, since: NOW - 3 * H }, NOW, live.LIVE_SITTING_MS), { seen: NOW, since: NOW - 3 * H });
  // Garbage, or a clock that went back: no marker rather than a wrong one.
  assert.deepStrictEqual(live.liveVisit({ seen: "x", since: NOW + 5 }, NOW, live.LIVE_SITTING_MS), { seen: NOW, since: null });
  assert.deepStrictEqual(live.liveVisit("nope", NOW, live.LIVE_SITTING_MS), { seen: NOW, since: null });
});

test("live: the period — 24 hours with the visit marked inside, or everything since an older visit (14 days at most)", () => {
  assert.deepStrictEqual(live.livePeriod(null, NOW), { windowMs: DAY, sinceMode: false, marker: null });
  assert.deepStrictEqual(live.livePeriod(NOW - 3 * H, NOW), { windowMs: DAY, sinceMode: false, marker: NOW - 3 * H });
  assert.deepStrictEqual(live.livePeriod(NOW - 3 * DAY, NOW), { windowMs: 3 * DAY, sinceMode: true, marker: null });
  assert.strictEqual(live.livePeriod(NOW - 90 * DAY, NOW).windowMs, 14 * DAY);
});

test("live: the ribbon — one mark per change, left is old, right is now, a full column keeps its newest", () => {
  const changed = [
    { id: "a", theme: "tech", mtime: NOW - 1000 },
    { id: "b", theme: "home", mtime: NOW - 2000 },
    { id: "c", theme: "work", mtime: NOW - 12 * H },
    { id: "d", theme: "family", mtime: NOW - DAY + 1000 },
  ];
  const marks = live.liveRibbon(changed, NOW, DAY, 96, 4);
  assert.deepStrictEqual(marks.map((m) => [m.id, m.slot, m.level]), [["a", 95, 0], ["b", 95, 1], ["c", 48, 0], ["d", 0, 0]]);
  assert.strictEqual(marks[0].theme, "tech");
  // Forty changes in the same quarter of an hour: the column is full with its newest.
  const burst = Array.from({ length: 40 }, (_, i) => ({ id: "n" + i, theme: "tech", mtime: NOW - 1000 - i }));
  const piled = live.liveRibbon(burst, NOW, DAY, 96, 5);
  assert.deepStrictEqual(piled.map((m) => m.id), ["n0", "n1", "n2", "n3", "n4"]);
  assert.deepStrictEqual(live.liveRibbon([], NOW, DAY, 96, 5), []);
  // A date exactly now never falls outside the last column.
  assert.strictEqual(live.liveRibbon([{ id: "x", mtime: NOW }], NOW, DAY, 96, 5)[0].slot, 95);
});

test("live: a change is signed by the assistant whose write was reported close to it — not by an old one", () => {
  const writes = { a: { who: "Claude Code", t: NOW - 2000 }, b: { who: "Codex", t: NOW - 5 * H }, c: { who: "", t: NOW } };
  assert.strictEqual(live.liveAuthor(writes, { id: "a", mtime: NOW }, 600e3), "Claude Code");
  assert.strictEqual(live.liveAuthor(writes, { id: "b", mtime: NOW }, 600e3), "", "edited by hand hours after the assistant's write");
  assert.strictEqual(live.liveAuthor(writes, { id: "c", mtime: NOW }, 600e3), "");
  assert.strictEqual(live.liveAuthor(writes, { id: "zzz", mtime: NOW }, 600e3), "");
  assert.strictEqual(live.liveAuthor(null, null, 600e3), "");
});

test("live: the story — a heading over what is new since the visit, another before the rest; '+ n more' counts what is hidden", () => {
  const n = (id, ago) => ({ id, mtime: NOW - ago });
  const changed = [n("a", 1 * H), n("b", 2 * H), n("c", 5 * H), n("d", 9 * H)];
  // The visit was 3 hours ago: two new, two earlier.
  assert.deepStrictEqual(live.liveStory(changed, NOW - 3 * H, 8).map((i) => i.key), ["h:new", "n:a", "n:b", "h:earlier", "n:c", "n:d"]);
  assert.deepStrictEqual(live.liveStory(changed, NOW - 3 * H, 8).filter((i) => i.kind === "row").map((i) => i.fresh), [true, true, false, false]);
  // Everything is new: one heading. No marker, or nothing new: none.
  assert.deepStrictEqual(live.liveStory(changed, NOW - 20 * H, 8).map((i) => i.kind), ["head", "row", "row", "row", "row"]);
  assert.deepStrictEqual(live.liveStory(changed, null, 8).map((i) => i.key), ["n:a", "n:b", "n:c", "n:d"]);
  assert.deepStrictEqual(live.liveStory(changed, NOW - 60e3, 8).map((i) => i.kind), ["row", "row", "row", "row"]);
  // Folded.
  const folded = live.liveStory(changed, null, 3);
  assert.deepStrictEqual(folded.map((i) => i.key), ["n:a", "n:b", "n:c", "more"]);
  assert.strictEqual(folded[3].n, 1);
  assert.deepStrictEqual(live.liveStory([], NOW, 8), []);
});

test("live: who is here — the assistants heard in the last quarter of an hour, the latest first, four at most", () => {
  const heard = { "Claude Code": { who: "Claude Code", type: "write", t: NOW - 60e3 }, Codex: { who: "Codex", type: "read", t: NOW - 5e3 }, Cursor: { who: "Cursor", type: "search", t: NOW - 16 * 60e3 }, "": { who: "", type: "read", t: NOW - 120e3 } };
  assert.deepStrictEqual(live.livePresence(heard, NOW, live.LIVE_PRESENT_MS, 4).map((h) => h.who), ["Codex", "Claude Code", ""]);
  assert.deepStrictEqual(live.livePresence(heard, NOW, live.LIVE_PRESENT_MS, 1).map((h) => h.who), ["Codex"]);
  assert.deepStrictEqual(live.livePresence({}, NOW, live.LIVE_PRESENT_MS, 4), []);
  assert.deepStrictEqual(live.livePresence({ x: { who: "x", t: NOW + 5000 } }, NOW, live.LIVE_PRESENT_MS, 4), [], "nothing from the future");
});

test("live: a reported write and its file's own change flash the row once", () => {
  const last = {};
  assert.deepStrictEqual(live.liveFlash(last, ["a", "b"], NOW, 4000), { a: true, b: true });
  assert.strictEqual(live.liveFlash(last, ["a"], NOW + 800, 4000), null, "the file's change, 0.8 s after the hook's write");
  assert.deepStrictEqual(live.liveFlash(last, ["a", "c"], NOW + 900, 4000), { c: true });
  assert.deepStrictEqual(live.liveFlash(last, ["a"], NOW + 5000, 4000), { a: true }, "a later write is a new event");
  assert.strictEqual(live.liveFlash(last, [], NOW, 4000), null);
});

test("live: a burst says one thing at a time — a write on screen is not pushed out by a read", () => {
  const hold = live.LIVE_PULSE_MS;
  assert.strictEqual(live.liveMaySay(null, { type: "read" }, NOW, hold), true);
  assert.strictEqual(live.liveMaySay({ type: "write", at: NOW - 1000 }, { type: "read" }, NOW, hold), false);
  assert.strictEqual(live.liveMaySay({ type: "write", at: NOW - 1000 }, { type: "search" }, NOW, hold), false);
  assert.strictEqual(live.liveMaySay({ type: "write", at: NOW - 1000 }, { type: "write" }, NOW, hold), true);
  assert.strictEqual(live.liveMaySay({ type: "write", at: NOW - hold - 1 }, { type: "read" }, NOW, hold), true);
  assert.strictEqual(live.liveMaySay({ type: "read", at: NOW }, { type: "search" }, NOW, hold), true);
  assert.strictEqual(live.liveMaySay({ type: "read", at: NOW }, null, NOW, hold), false);
});

test("home: the day is a sentence, not a count; ages are short and said once", () => {
  const n = (id, ago) => ({ id, label: id, theme: "home", mtime: NOW - ago });
  assert.deepStrictEqual(live.liveDaySentence([], 400, ""), { head: { key: "shell.todayNone" }, tail: null, note: null, who: "" });
  const three = [n("The family", 1000), n("Heating", 5000), n("Career", 9000)];
  assert.deepStrictEqual(live.liveDaySentence(three, 400, "Claude Code"), { head: { key: "home.moved", n: 3 }, tail: { key: "home.wrote" }, note: three[0], who: "Claude Code" });
  assert.deepStrictEqual(live.liveDaySentence(three, 400, ""), { head: { key: "home.moved", n: 3 }, tail: { key: "home.latest" }, note: three[0], who: "" });
  assert.deepStrictEqual(live.liveDaySentence(three.slice(0, 1), 400, "").tail, { key: "" }, "one note alone is simply named");
  // Half of the memory at once (an import, a sync): said as such — "405 notes changed" meant nothing.
  const many = Array.from({ length: 405 }, (_, i) => n("n" + i, i));
  assert.deepStrictEqual(live.liveDaySentence(many, 406, "Claude Code"), { head: { key: "home.movedMost", n: 405 }, tail: null, note: null, who: "" });
  assert.strictEqual(live.liveDaySentence(many.slice(0, 40), 406, "").head.key, "home.moved", "many, but not most of the memory");
  assert.strictEqual(live.liveDaySentence(many.slice(0, 20), 30, "").head.key, "home.moved", "a small memory is not 'almost everything' at 20 notes");
  assert.deepStrictEqual(live.liveShortAge(20 * 1000), { key: "shell.justNow" });
  assert.deepStrictEqual(live.liveShortAge(23 * 60000 + 59000), { key: "home.min", n: 23 });
  assert.deepStrictEqual(live.liveShortAge(3 * 3600000 + 1), { key: "home.hour", n: 3 });
  assert.deepStrictEqual(live.liveShortAge(50 * 3600000), { key: "home.day", n: 2 });
  assert.deepStrictEqual(live.liveOnce(["13 min", "3 h", "3 h", null, "3 h", "5 h", "5 h"]), ["13 min", "3 h", "", null, "3 h", "5 h", ""], "a heading starts a new run");
  assert.strictEqual(live.LIVE_PHONE_QUERY, require("../public/phone.js").PHONE_QUERY, "one phone query");
  // The bar on a phone: a pill on one line, never cut.
  const css = read("public/phone.css");
  assert.match(css, /\.mg-pulse\.mg-pulse--rest \{[^}]*white-space: nowrap; overflow: visible/);
});

test("live: the pulse names the other notes of an event (never for a search)", () => {
  assert.strictEqual(live.livePulseOf({ type: "read", who: "Codex", label: "Trip" }, "An assistant", 2).more, 2);
  assert.strictEqual(live.livePulseOf({ type: "read", who: "Codex", label: "Trip" }, "An assistant", 0).more, undefined);
  assert.strictEqual(live.livePulseOf({ type: "search", who: "Codex" }, "An assistant", 4).more, undefined);
  assert.deepStrictEqual(live.livePulseOf({ type: "write", who: "Claude Code", label: "Trip" }, "An assistant"), { key: "shell.pulseWrite", params: { who: "Claude Code", note: "Trip" } });
});

test("live: the eight languages carry the live words, after the anchor key, translated", () => {
  const keys = Object.keys(live.EN_LIVE).filter((k) => k.startsWith("live."));
  assert.ok(keys.length >= 8);
  const en = JSON.parse(read("public/i18n/en.json"));
  for (const l of LANGS) {
    const raw = read("public/i18n/" + l + ".json"), d = JSON.parse(raw);
    for (const k of keys) {
      assert.strictEqual(typeof d[k], "string", l + " " + k);
      // The same placeholders as the English sentence.
      assert.deepStrictEqual((d[k].match(/\{\w+\}/g) || []).sort(), (en[k].match(/\{\w+\}/g) || []).sort(), l + " " + k);
      if (l !== "en") assert.notStrictEqual(d[k], en[k], l + " " + k + ": translated");
    }
    // The fixed place of the area's keys (DESIGN-DIRECTION § 9): directly after "shell.justNow".
    assert.match(raw, /"shell\.justNow": "[^"\n]*",\n {2}"live\./, l + ": live.* keys after their anchor");
    // Every live.* key of the file is one this area reads.
    for (const k of Object.keys(d).filter((x) => x.startsWith("live."))) assert.ok(keys.includes(k), l + " unused " + k);
  }
  // French says "tu".
  const fr = JSON.parse(read("public/i18n/fr.json"));
  assert.match(fr["live.sinceTitle"], /\bta\b/);
  assert.ok(!/\b(vous|votre|vos)\b/i.test(keys.map((k) => fr[k]).join(" ")));
});

test("live.css: nothing loops, every animation and transition has its still version, sizes hold", () => {
  const css = read("public/live.css");
  assert.ok(!/infinite/.test(css), "no looping animation in the live layer (the brand's dot is the only one)");
  const reduce = css.split("@media (prefers-reduced-motion: reduce)")[1];
  assert.ok(reduce, "a reduced-motion block");
  for (const m of css.split("@media (prefers-reduced-motion: reduce)")[0].matchAll(/^(\.[a-z0-9_-]+) \{ animation: /gm)) assert.ok(reduce.includes(m[1]), m[1] + " keeps moving under reduced motion");
  assert.match(reduce, /\.mg-toast, \.mg-today__row, \.mg-today__more \{ transition: none; \}/);
  // Durations come from the tokens (they collapse under reduced motion), never a literal.
  for (const m of css.matchAll(/(?:animation|transition): ([^;]+);/g)) if (m[1] !== "none") assert.ok(!/\d(ms|s)\b/.test(m[1].replace(/var\([^)]*\)/g, "")), "a literal duration: " + m[0]);
  // 44 px rows and toast (a phone's finger), nothing under 12 px.
  assert.match(css, /\.mg-today__row, \.mg-today__more \{[^}]*min-height: 44px/);
  assert.match(css, /\.mg-toast \{[^}]*min-height: 48px/);
  assert.ok(!/font(-size)?: [^;]*\b(9|10|11)px/.test(css));
  // Local custom properties carry the area's prefix.
  for (const m of css.matchAll(/[{;]\s*(--[a-z-]+):/g)) assert.match(m[1], /^--live-/, m[1]);
  // The dock never says "Waiting…": the empty journal steps aside.
  assert.match(css, /\.mg-dock \.mem-journal:has\(\.mem-journal__vide\) \{ display: none; \}/);
});

test("live.js: no innerHTML, no timer faster than a minute, a quiet live region, the stage only through the bus", () => {
  const js = read("public/live.js");
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(js), "note names reach the page as text only");
  assert.ok(!/requestAnimationFrame/.test(js), "no frame loop: the layer is still between events");
  const intervals = [...js.matchAll(/setInterval\([\s\S]*?\}, (\d+)\);/g)].map((m) => +m[1]);
  assert.deepStrictEqual(intervals, [60000]);
  // The minute's redraw is not an announcement; replayed history says nothing.
  assert.match(js, /function rest\(\) \{[\s\S]{0,600}setAttribute\("aria-live", "off"\)/);
  assert.match(js, /function say\(evt\) \{[\s\S]{0,900}setAttribute\("aria-live", "polite"\)/);
  assert.match(js, /if \(evt\.past\) return;/);
  // Opening a note (and aiming the camera at it) is the stage's own: asked through memglow.stage.
  assert.match(js, /mg\.stage\.open\(e\.ids\[0\], true, e\.diff \|\| undefined\)/);
  assert.ok(!/getElementById\("mem-|querySelector\("\.mem-/.test(js), "never reaches into the stage's or the note's DOM");
  // The marker stays on this device.
  assert.match(js, /"memglow\.live\.visit"/);
  assert.ok(!/fetch\(|XMLHttpRequest/.test(js));
});
