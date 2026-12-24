"use strict";
// The Night Shift panel of the "Souffle" redesign (docs/DESIGN-DIRECTION.md § 9, panel): the night
// in one sentence, the sky of the last 24 hours, the timeline whose every line opens its note,
// decisions as cards, the week as a ledger, the rest folded. Pure renderers of public/control.js,
// the page's shell and its stylesheet. The older pins of the same file live in test/i18n.test.js.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const C = require("../public/control.js");

const PUBLIC = path.join(__dirname, "..", "public");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];
const dict = (code) => JSON.parse(fs.readFileSync(path.join(PUBLIC, "i18n", code + ".json"), "utf8"));
const tOf = (code) => { const d = dict(code); return (k, p) => C.resolveTextControl(d, k, p); };
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), "utf8");

// A morning: 08:40. The workers ran in the night; one older day; lines as the memory server logs them.
const NOW = new Date(2026, 11, 19, 8, 40).getTime();
const at = (h) => new Date(NOW - h * 3600000).toISOString();
function data(over) {
  const o = Object.assign({ split: true, issues: [], events: {} }, over || {});
  return {
    setup: {
      control: {
        proxy: { levers: [{ key: "dedupe", value: true, source: "page", envLocked: false, day1: true }], caps: [] },
        memoryServer: { configured: true, ok: true, readOnly: false, tokenRequired: true, version: "0.7.0", notes: 12 },
        memoryMaintenance: {
          configured: true, ok: true,
          autoSplit: { enabled: o.split, provider: "claude-code", model: "sonnet", keySet: true, pendingCount: 0, lastError: null },
          structure: { enabled: true, issues: o.issues.length, issueList: o.issues, lastError: null },
          archive: { enabled: true, provider: "claude-code", model: "sonnet", keySet: true, keepDays: 60, lastScanAt: at(6), nextScanAt: at(-18), lastError: null, recent: [] },
          duplicates: { enabled: false },
          weekly: { notesSplit: 2, structureFixes: 3, structureFixesByKind: { R2: 1, R3: 2 }, sectionsArchived: 3, duplicatesFound: 0, aiCalls: 9, cachedVerdicts: 4, errors: 1 },
        },
      },
      tuning: {}, assistant: null,
    },
    maintenance: { items: [] },
    cost: { clientTokens: null, savingsByDay: [] },
    events: Object.assign({
      configured: true, ok: true, days: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ day: new Date(NOW - (6 - i) * 86400000).toISOString().slice(0, 10), notesSplit: i === 6 ? 1 : 0, structureFixes: 0, sectionsArchived: 0, aiCalls: 1, cachedVerdicts: 0, errors: 0 })),
      autoSplit: [
        { t: at(30), kind: "split", note: "trip-japan", detail: "3 part(s): trip-japan-flights, trip-japan-hotels, trip-japan-food" },
        { t: at(7), kind: "split-failed", note: "big<note>", detail: "You've hit your session limit · resets 4:40pm (UTC)" },
        { t: at(6.5), kind: "split", note: "project-memglow", detail: "2 part(s): project-memglow-engine, project-memglow-viewer" },
      ],
      structure: [
        { t: at(6.4), kind: "fix", note: "project-memglow", detail: "R3 — append-hub-parts-line on memory/project/project-memglow.md" },
        { t: at(6.4), kind: "fix", note: "orphan-note", detail: "AI — append-index-section-line on memory/MEMORY.md" },
        { t: at(6.3), kind: "ai-call", note: "x", detail: "R4: keep" },
        { t: at(6.3), kind: "cache-reused", note: "", detail: "4 cached verdicts reused" },
      ],
      archive: [
        { t: at(6.2), kind: "archived", note: "ha-journal", detail: "3 section(s) → ha-journal-archive: These three dated entries are past the keep window." },
        { t: at(6.1), kind: "left", note: "other", detail: "nothing clearly obsolete" },
      ],
      schedule: { autoSplit: { lastScanAt: at(6), nextScanAt: at(-18) }, structure: { lastScanAt: at(6), nextScanAt: at(-18), ai: { enabled: true, provider: "claude-code", model: "sonnet" }, fixable: 0, needsReview: 0 }, archive: { lastScanAt: at(6), nextScanAt: at(-18) } },
    }, o.events),
    notes: o.notes, themes: o.themes,
  };
}

test("the story: what the workers changed, newest first, the last 24 hours counted, \"last night\" only when it was", () => {
  const m = C.controlModel(data(), NOW);
  const s = C.controlStory(m);
  assert.deepStrictEqual(s.week.map((x) => x.w + "/" + x.e.kind), ["archive/archived", "structure/fix", "structure/fix", "split/split", "split/split-failed", "split/split"], "a pass that changed nothing is not told");
  assert.strictEqual(s.recent.length, 5, "the split of 30 hours ago belongs to the week, not to the night");
  assert.deepStrictEqual(s.counts, { split: 1, fixes: 2, sections: 3, journal: 0, errors: 1, ai: 5 }, "sections, not archive events; AI calls as the weekly report counts them");
  assert.strictEqual(s.night, true);
  // Read in the afternoon, or with a change made at noon: no longer "last night".
  assert.strictEqual(C.controlStory(C.controlModel(data(), NOW + 9 * 3600000)).night, false);
  const noon = data(); noon.events.structure.push({ t: new Date(NOW - 20 * 3600000).toISOString(), kind: "fix", note: "n", detail: "R2" });
  assert.strictEqual(C.controlStory(C.controlModel(noon, NOW)).night, false);
  // A worker that is off tells nothing; nothing at all never throws.
  assert.ok(!C.controlStory(C.controlModel(data({ split: false }), NOW)).week.some((x) => x.w === "split"));
  assert.deepStrictEqual(C.controlStory({}).week, []);
});

test("the sentence: only what happened, each deed in its worker's colour, a quiet night said calmly — in eight languages", () => {
  const m = C.controlModel(data(), NOW);
  assert.strictEqual(C.controlStorySentence(m, C.defaultControlT, "en"),
    'Last night memglow <span class="say say--split">split 1 note</span>, <span class="say say--structure">fixed 2 links</span>, and <span class="say say--archive">archived 3 sections</span>.');
  assert.strictEqual(C.controlStorySentence(m, tOf("fr"), "fr").replace(/<[^>]+>/g, ""), "Cette nuit, memglow a scindé 1 note, réparé 2 liens et archivé 3 sections.");
  const quiet = C.controlModel(data({ events: { autoSplit: [], structure: [], archive: [] } }), NOW);
  assert.strictEqual(C.controlStorySentence(quiet, C.defaultControlT, "en"), "A quiet night. Nothing needed tidying.");
  assert.match(C.controlStorySentence(C.controlModel(data(), NOW + 9 * 3600000), C.defaultControlT, "en"), /^In the last 24 hours memglow /);
  for (const code of LANGS) {
    const T = tOf(code), text = C.controlStorySentence(m, T, code).replace(/<[^>]+>/g, "");
    assert.ok(!/panel\.|\{|\}|\u0001/.test(text), code + ": " + text);
    assert.ok(/1/.test(text) && /2/.test(text) && /3/.test(text), code + " says the three figures: " + text);
    if (code !== "en") assert.ok(!/Last night|split|fixed|archived/.test(text), code + " has no English: " + text);
    assert.ok(!/panel\./.test(C.controlStorySentence(quiet, T, code)), code);
  }
});

test("a logged line is read, never shown: the fix that was made, the parts, the archive, the AI's reason; a failure keeps its own message", () => {
  const T = C.defaultControlT;
  const ev = (w, kind, detail) => C.cDid(w, { kind, cls: C.controlEventClass(kind), detail }, T);
  assert.strictEqual(ev("structure", "fix", "R3 — append-hub-parts-line on memory/project/x.md").what, "Its list of parts was completed");
  assert.strictEqual(ev("structure", "fix", "R3 — append-hub-parts-line on memory/project/x.md").tag, "R3");
  assert.deepStrictEqual([ev("structure", "fix", "AI — attach on memory/x.md").what, ev("structure", "fix", "AI — attach on memory/x.md").ai], ["Attached to a hub", true]);
  assert.strictEqual(ev("structure", "fix", "R2 — Up line added").what, "Got its link back up to its hub", "an older line: the rule's own fix");
  assert.strictEqual(ev("structure", "fix", "something new").what, "Structure fix");
  for (const a of ["add-up-line", "append-hub-parts-line", "add-part-of", "move-index-line", "append-index-section-line", "attach", "remove-line"]) {
    for (const code of LANGS) assert.ok(typeof dict(code)["panel.did." + a] === "string", code + " panel.did." + a);
    assert.ok(fs.readFileSync(path.join(__dirname, "..", "lib", "star-audit.js"), "utf8").includes('"' + a + '"'), "a fix the structure worker really logs: " + a);
  }
  const split = ev("split", "split", "8 part(s): " + Array.from({ length: 8 }, (_, i) => "hub-part-" + i).join(", "));
  assert.strictEqual(split.what, "Split into 8 parts");
  assert.deepStrictEqual([split.parts.length, split.more], [6, 2], "six by name, the rest counted");
  const cut = ev("split", "split", ("3 part(s): aaaa, bbbb, " + "c".repeat(400)).slice(0, 300));
  assert.deepStrictEqual(cut.parts, ["aaaa", "bbbb"], "a name cut by the 300-character limit is not shown");
  const arch = ev("archive", "archived", "3 section(s) → ha-journal-archive: These entries are past the keep window.");
  assert.deepStrictEqual([arch.what, arch.archive, arch.why], ["3 sections moved to the archive", "ha-journal-archive", "These entries are past the keep window."]);
  assert.deepStrictEqual([ev("archive", "archived", "2 section(s) → archive").what, ev("archive", "archived", "2 section(s) → archive").archive], ["2 sections moved to the archive", ""]);
  assert.deepStrictEqual([ev("split", "split-failed", "You've hit your session limit").what, ev("split", "split-failed", "You've hit your session limit").msg], ["Could not be split. Nothing was changed.", "You've hit your session limit."]);
  assert.strictEqual(ev("split", "split-failed", "success").msg, "", "an old log's empty word is not a message");
  assert.strictEqual(ev("archive", "auth-error", "401").what, "The AI key was refused. Nothing was changed.");
});

test("the timeline: every line names its note and opens it in the viewer; titles and theme colours when the viewer knows them; escaped", () => {
  const T = C.defaultControlT;
  const d = data({ notes: [{ id: "project-memglow", label: "Memglow", theme: "tech" }, { id: "project-memglow-engine", label: "Memglow engine", theme: "tech" }, { id: "HA-Journal", label: "Home <b>journal</b>", theme: "home" }],
    themes: [{ id: "tech", label: "Tech", color: "#4FD1E0" }, { id: "home", label: "Home", color: "red;background:url(x)" }] });
  const m = C.controlModel(d, NOW);
  const html = C.controlRenderStory(m, T, "en");
  const rows = html.match(/<li class="ev [^>]*data-ev=/g) || [];
  assert.strictEqual(rows.length, 6);
  assert.strictEqual((html.match(/<a class="ev__open" href="\/\?note=[^"]+"/g) || []).length, 6, "each line is a link to /?note=<id>");
  assert.match(html, /<a class="ev__open" href="\/\?note=project-memglow" title="Open “Memglow” in the memory graph"><span class="ev__note">Memglow<\/span>/);
  assert.match(html, /<span class="ev__theme" style="--th:#4FD1E0"><i aria-hidden="true"><\/i>Tech<\/span>/);
  assert.match(html, /href="\/\?note=project-memglow-engine"[^>]*>engine<\/a>/, "a part: its own words, without the hub's name in front");
  assert.match(html, /href="\/\?note=project-memglow-viewer"[^>]*>viewer<\/a>/, "unknown to the viewer: the slug, cut the same way");
  assert.match(html, /href="\/\?note=ha-journal-archive"/, "the archive note is one tap away");
  assert.match(html, /<details class="ev__why"><summary>Why<\/summary><p>These three dated entries are past the keep window\.<\/p><\/details>/);
  assert.match(html, /Home &lt;b&gt;journal&lt;\/b&gt;/, "a title is escaped (and found whatever its case)");
  assert.doesNotMatch(html, /url\(x\)/, "a colour that is not a colour is not written");
  assert.match(html, /href="\/\?note=big%3Cnote%3E"/);
  assert.match(html, /<p class="ev__msg">You&#39;ve hit your session limit · resets 4:40pm \(UTC\)\.<\/p>/);
  assert.doesNotMatch(html, /<note>|append-hub-parts-line|memory\/project|section\(s\)/, "never the raw log line");
  assert.match(html, /<span class="tag tag--ai" title="Decided with the AI">AI<\/span>/);
  // Day headings, newest first; two changes of the same minute show their time once.
  assert.match(html, /^<ol class="story"><li class="story__day"><span>Today<\/span><\/li><li class="ev ev--archive" id="ev-0"/);
  assert.match(html, /<li class="story__day"><span>Yesterday<\/span><\/li><li class="ev ev--split"/);
  assert.strictEqual((html.match(/ev__time ev__time--same/g) || []).length, 1);
  // More than seven: the rest is one tap away, and counted.
  const many = data(); many.events.structure = Array.from({ length: 12 }, (_, i) => ({ t: at(6 + i / 100), kind: "fix", note: "n" + i, detail: "R2 — add-up-line on x.md" }));
  const long = C.controlRenderStory(C.controlModel(many, NOW), T, "en");
  assert.match(long, /<details class="more story__more" data-keep="story-more"><summary>Show 9 earlier changes<\/summary><ol class="story story--rest">/);
  // The French panel reads French: no English sentence, no raw key (the AI's own reason and a failure's own message are quoted).
  const fr = C.controlRenderStory(m, tOf("fr"), "fr").replace(/<details class="ev__why">.*?<\/details>|<p class="ev__msg">.*?<\/p>/g, "").replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(fr, /panel\.|Split|parts\b|moved|Its |Could not|Today|Yesterday|Why/);
  assert.match(fr, /Aujourd’hui|Aujourd'hui/);
  // The same thing done to the same note several times in a row: one line, counted; the sky still leads to it.
  const rep = data(); rep.events.structure = Array.from({ length: 14 }, (_, i) => ({ t: at(6.4 - i / 1000), kind: "fix", note: "hub", detail: "R3 — append-hub-parts-line on memory/hub.md" }));
  const mr = C.controlModel(rep, NOW), sr = C.controlStory(mr), hr = C.controlRenderStory(mr, T, "en", sr);
  assert.strictEqual(sr.week.length, 18);
  assert.strictEqual(sr.rows.length, 5);
  assert.strictEqual((hr.match(/<li class="ev /g) || []).length, 5);
  assert.match(hr, /Its list of parts was completed <span class="ev__times num">× 14<\/span> <span class="tag"/);
  for (const j of C.controlRenderSky(mr, T, "en", sr).match(/data-jump="ev-\d+"/g)) assert.ok(hr.includes(' id="' + j.slice(11, -1) + '"'), j + " exists in the timeline");
  // Nothing in seven days: one calm line.
  assert.match(C.controlRenderStory(C.controlModel(data({ events: { autoSplit: [], structure: [], archive: [] } }), NOW), T, "en"), /^<p class="empty empty--soft">No worker has logged anything in the last 7 days\.<\/p>$/);
});

test("the sky: a ribbon of the last 24 hours in the page's own colours, a bar per half hour of work that leads to its line", () => {
  const T = C.defaultControlT;
  const g = C.controlSkyGradient(NOW - 86400000, NOW);
  assert.match(g, /^linear-gradient\(90deg, /);
  for (const c of ["night", "dawn", "day", "dusk"]) assert.ok(g.includes("var(--sky-" + c + ")"), c);
  assert.doesNotMatch(g, /#|rgb/, "no colour of its own: the stylesheet's, so the ribbon follows the theme");
  const html = C.controlRenderSky(C.controlModel(data(), NOW), T, "en");
  const bars = html.match(/<span class="sky__bar"[^>]*>/g) || [];
  assert.strictEqual(bars.length, 2, "01:40 (the failure) and 02:10–02:40 (the rest)");
  assert.match(html, /data-jump="ev-0" aria-label="[^"]*: 1 note split, 2 structure fixes, 3 sections archived"/);
  assert.match(html, /<i class="sky__err" style="flex:1"><\/i>/);
  assert.match(html, /<span class="sky__now">now<\/span>/);
  assert.doesNotMatch(html, /<a |<button/, "marks with a tooltip, not 7 px links");
  assert.strictEqual((C.controlRenderSky(C.controlModel(data({ events: { autoSplit: [], structure: [], archive: [] } }), NOW), T, "en").match(/sky__bar"/g) || []).length, 0);
});

test("the page: the sentence and the sky, the timeline and the week beside the decisions, then four folded sections that say their state", () => {
  const T = C.defaultControlT;
  const issues = [{ rule: "R5", note: "orphan", detail: "not in the index", fixable: false }];
  const html = C.controlRender(data({ issues }), T, {}, NOW, "en");
  const order = ['id="overview"', 'class="sky"', 'class="cols"', 'class="told"', 'id="maintenance"', 'id="issues"', 'id="workers"', 'id="savings"', 'id="provider"', 'id="settings"', 'class="foot"'].map((x) => html.indexOf(x));
  assert.ok(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), "in this order: " + order.join(" "));
  // S13: one attempt failed in the last 24 hours — the badge does not say "All good" over it.
  assert.match(html, /<span class="state state--warn">Worth a look<\/span><span class="lead__date">Saturday, December 19<\/span>/);
  const calm = C.controlRender(data({ events: { autoSplit: [] } }), T, {}, NOW, "en");
  assert.match(calm, /<span class="state state--ok">.*?All good<\/span>/, "said when it is true");
  assert.match(calm, /<li class="fig"><b>0<\/b><span>errors<\/span><\/li>/, "0 errors, plural");
  assert.match(html, /<p class="lead__lede">Nothing was deleted\. Next pass /);
  // The conclusion first: one main action, what stays true if it is ignored, three figures.
  assert.match(html, /<a class="cta" href="#issues">Review the 1 suggestion<\/a><p class="cta__keep">Or leave it all: nothing changes\.<\/p><ul class="figs"><li class="fig fig--warn"><b>1<\/b><span>to review<\/span><\/li><li class="fig fig--warn"><b>1<\/b><span>error<\/span><\/li>/);
  assert.match(html, /<p class="lead__meta"><span class="lead__fact">Last pass 02:40<\/span><span class="lead__fact">5 AI calls<\/span><span class="lead__fact">1 attempt did not go through; nothing was changed\.<\/span>/);
  // A decision is a card: whose it is, what, why, what to do, and three actions.
  assert.match(html, /<li class="issue issue--warn"><span class="issue__bar" aria-hidden="true"><\/span><div><p class="issue__eye">Yours to decide<\/p><h4>Orphan note, nothing leads to it <span class="tag">R5<\/span><\/h4>/);
  const card = html.slice(html.indexOf('<li class="issue issue--warn">'), html.indexOf("</li>", html.indexOf('<li class="issue issue--warn">')));
  assert.deepStrictEqual((card.match(/data-copy=|href="\/\?note=orphan"|data-issue-dismiss=/g) || []).map((x) => x.slice(0, 9)), ["data-copy", 'href="/?n', "data-issu"], "copy for the assistant, open the note, dismiss");
  // Folded, closed, each with its state in words.
  for (const [id, say] of [["workers", /3 of 3 running/], ["savings", /No saving measured yet/], ["provider", /Claude Code subscription<\/b><span>sonnet, no key needed/], ["settings", /1 lever changed here/]]) {
    const sum = new RegExp('<section class="block fold" id="' + id + '" aria-labelledby="\\w+"><details data-keep="fold-' + id + '"><summary>(.*?)</summary>').exec(html);
    assert.ok(sum, id + " is folded and closed");
    assert.match(sum[1], say, id);
    assert.match(sum[1], /^<h2 id="\w+">[^<]+<\/h2><span class="fold__say">/);
  }
  // A refused key: the page opens what matters by itself.
  const bad = data(); bad.setup.control.memoryMaintenance.autoSplit.lastError = { t: at(5), message: "401 Invalid bearer token" };
  const auth = C.controlRender(bad, T, {}, NOW, "en");
  assert.match(auth, /<span class="state state--crit">.*?Needs you<\/span>/);
  assert.match(auth, /<a class="pill pill--crit" href="#provider">Check the AI provider<\/a>/);
  assert.match(auth, /data-keep="fold-provider" open>/);
  assert.match(auth, /data-keep="fold-workers" open>/);
  assert.match(auth, /class="told"/, "the night is still told");
  // Not set up: the three steps take the timeline's place, no sky.
  const off = data({ split: false }); off.setup.control.memoryMaintenance.structure.enabled = false; off.setup.control.memoryMaintenance.archive.enabled = false;
  const setup = C.controlRender(off, T, {}, NOW, "en");
  assert.match(setup, /<div class="cols"><div class="cols__main"><div class="card steps" id="setup-steps">/);
  assert.doesNotMatch(setup, /class="sky"|class="told"|id="maintenance"/);
  assert.doesNotMatch(C.controlRender({}, T, {}, NOW, "en"), /id="issues"/);
  // Every language: the whole page without a raw key.
  for (const code of LANGS) assert.doesNotMatch(C.controlRender(data({ issues }), tOf(code), {}, NOW, code).replace(/data-[a-z-]+="[^"]*"/g, ""), /(?:panel|control)\.[a-z]+[A-Z.]/, code);
});

test("the shell and the stylesheet: the viewer's bar, the shared tokens, one breathing dot, a still version, 44 px on a phone — and no stars", () => {
  const html = read("panel.html"), css = read("panel.css"), js = read("control.js");
  assert.match(html, /<span class="brand__dot" aria-hidden="true"><\/span><span class="brand__name">\{\{title\}\}<\/span><\/a>\s*<span class="top__here"><span aria-hidden="true">\/<\/span><span data-i18n="panel\.nightShift">Night Shift<\/span>/);
  assert.match(html, /<button type="button" class="iconbtn" id="ns-theme" data-i18n-attr="aria-label:shell\.themeToggle"/);
  assert.match(html, /<a class="door" href="\/">/);
  assert.doesNotMatch(html, /class="nav"/, "no tabs: the page is short enough to be read from the top");
  for (const code of LANGS) assert.strictEqual(dict(code)["panel.nightShift"], "Night Shift", code + ": a product name is never translated");
  assert.match(js, /localStorage\.setItem\("memglow\.panel\.theme", v\)/, "the same saved choice as the memory page");
  // Tokens: the neutrals are the shared ones; the panel declares only its own colours per theme.
  assert.match(css, /--bg: var\(--mg-bg\);[^}]*--ink: var\(--mg-ink\);/);
  const own = css.match(/:root\[data-theme="dark"\] \{([^}]*)\}/)[1];
  assert.match(own, /--w-split:[^;]+; --w-structure:[^;]+; --w-archive:/);
  assert.match(own, /--sky-night:[^;]+; --sky-dawn:[^;]+; --sky-day:[^;]+; --sky-dusk:/);
  assert.doesNotMatch(own, /--(bg|surface|ink|line)\b/);
  // Motion: one loop (the brand's dot, on the shared breath), everything else arrives once; a still version.
  const loops = css.match(/animation:[^;}]*infinite/g) || [];
  // The dot and its halo are the one thing that breathes: two declarations on the same breath, and
  // only transforms in their keyframes (nothing repainted at every frame while the page is open).
  assert.strictEqual(loops.length, 2);
  assert.match(css, /\.brand__dot::after \{[^}]*animation: ns-halo var\(--mg-d-breath\) var\(--mg-e-inout\) infinite;/);
  assert.match(css, /@keyframes ns-breath \{ 0%, 100% \{ transform: scale\(1\); \} 50% \{ transform: scale\(1\.12\); \} \}/);
  assert.match(css, /@keyframes ns-halo \{ 0%, 100% \{ transform: scale\(1\); \} 50% \{ transform: scale\(1\.2\); \} \}/);
  assert.match(css, /\.brand__dot \{[^}]*animation: ns-breath var\(--mg-d-breath\) var\(--mg-e-inout\) infinite;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*html \{ scroll-behavior: auto; \}\s*\*, \*::before, \*::after \{ transition: none !important; animation: none !important; \}/);
  assert.match(js, /if \(!drawn\) \{ drawn = true; body\.classList\.add\("is-fresh"\)/, "only the first drawing moves");
  // Phone: every control of the new page is a 44 px target.
  const touch = css.slice(css.indexOf("/* TOUCH"));
  assert.match(touch, /\.brand, \.door, \.pill, \.btn, \.btn--small, \.select, \.skip, \.iconbtn \{ min-height: 44px; \}/);
  assert.match(css, /@media \(max-width: 640px\) \{[\s\S]*?\.ev__part \{ min-height: 44px;[\s\S]*?\.ev__why summary \{ min-height: 44px;/);
  assert.match(css, /\.fold > details > summary \{[^}]*min-height: 68px;/);
  // No text sits on a background image (the page's light is on a layer of its own).
  assert.match(css, /body::before \{[^}]*z-index: -1;[^}]*radial-gradient/);
  // The owner's rule.
  for (const [name, text] of [["panel.css", css], ["panel.html", html], ["control.js", js]]) assert.doesNotMatch(text, /\bstar(s|field|ry)?\b|étoile|✦|✧|★|☆|⭐/i, name + ": no stars");
});

// S10 of the 12-21 critique: a usage-limit pause of auto-split was invisible in Night Shift.
test("auto-split waits for its AI: said under the conclusion and on its card, with the cause and the hour; stuck notes say why and when next", () => {
  const T = C.defaultControlT;
  const d = data({ events: { autoSplit: [
    { t: at(30), kind: "split", note: "trip-japan", detail: "2 part(s): a, b" },
    { t: at(2), kind: "split-paused", note: "big-note", detail: "The AI has reached its usage limit; it can be used again at 4:40pm (UTC). Waiting until 2026-12-19 16:41 UTC." },
  ] } });
  const as = d.setup.control.memoryMaintenance.autoSplit;
  as.paused = { until: NOW + 2 * 3600000, cause: { code: "usage-limit", params: { time: "4:40pm (UTC)" }, plain: "The AI has reached its usage limit; it can be used again at 4:40pm (UTC)." } };
  as.stuck = [
    { note: "memory/project/big-note.md", scans: 3, message: "ai-error: timed out", cause: { code: "timeout", params: {}, plain: "The AI took too long to answer." }, nextTryAt: NOW + 86400000 },
    { note: "memory/x/flat.md", scans: 4, message: "cannot-split: fewer than 2 parts", cause: { code: "split-too-small", params: {}, plain: "The AI found nothing to divide: it proposed fewer than 2 parts." }, nextTryAt: null },
  ];
  const m = C.controlModel(d, NOW);
  assert.strictEqual(m.kind, "ok", "a wait is not a failure: nothing to fix");
  assert.strictEqual(m.aiWait.worker, "split");
  assert.strictEqual(m.aiWait.until, NOW + 2 * 3600000);
  assert.strictEqual(m.paused.length, 0, "not one of the workers stopped on a bad key");
  const story = C.controlStory(m);
  assert.strictEqual(story.counts.errors, 0, "a wait is not counted as an error");
  assert.ok(story.week.some((x) => x.e.kind === "split-paused"), "but the story tells it");
  const without = C.controlStory(C.controlModel(data({ events: { autoSplit: [{ t: at(30), kind: "split", note: "trip-japan", detail: "2 part(s): a, b" }] } }), NOW));
  assert.strictEqual(story.counts.ai, without.counts.ai + 1, "the call that met the limit was made");
  const html = C.controlRender(d, T, {}, NOW, "en");
  assert.match(html, /<span class="state state--warn">Worth a look<\/span>/, "not 'All good' while a worker waits");
  assert.match(html, /<p class="lead__wait" role="status"><b>Automatic splitting waits until [^<]+\.<\/b> The AI has reached its usage limit; it can be used again at 4:40pm \(UTC\)\. Nothing is lost: the notes stay in the queue\.<\/p>/);
  const card = html.slice(html.indexOf('data-worker="split"'), html.indexOf('data-worker="structure"'));
  assert.match(card, /chip--warn[^>]*>.*?Waiting/);
  assert.match(html, /<b>2 of 3 running · 1 waiting<\/b>/, "the folded section does not count it as running");
  assert.match(card, /<p class="wwait"><b>Automatic splitting waits until/);
  assert.match(card, /<div class="wstuck"><p><b>2 notes cannot be split for now<\/b><\/p><ul><li><b>big-note<\/b> The AI took too long to answer\. <span class="wstuck__next">Next try: [^<]+\.<\/span><\/li><li><b>flat<\/b> The AI found nothing to divide: it proposed fewer than 2 parts\. <span class="wstuck__next">Tried again when the note changes\.<\/span><\/li>/);
  assert.match(card, /class="events__wait"><time>[^<]*<\/time><span>big-note: Waiting for the AI\. Nothing was changed\./);
  // In French, the cause comes from the page's own `cause.*` words.
  const fr = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", "i18n", "fr.json"), "utf8"));
  const Tfr = (k, p) => C.resolveTextControl(fr, k, p);
  const htmlFr = C.controlRender(d, Tfr, {}, NOW, "fr");
  assert.match(htmlFr, /La division automatique attend jusqu’à [^<]+\.<\/b> L’IA a atteint sa limite d’utilisation ; elle sera de nouveau disponible à 4:40pm \(UTC\)\./);
  assert.match(htmlFr, /En attente de l’IA\. Rien n’a été modifié\. L’IA a atteint sa limite d’utilisation ; elle sera de nouveau disponible à 4:40pm \(UTC\)\./, "the log line too");
  assert.doesNotMatch(htmlFr, /The AI has reached/);
  // Once the time has come, nothing is said any more.
  assert.strictEqual(C.controlModel(d, NOW + 3 * 3600000).aiWait, null);
  // The viewer lets both fields through, validated (lib/setup.js), and the week counts the call.
  const src = fs.readFileSync(path.join(__dirname, "..", "lib", "setup.js"), "utf8");
  assert.match(src, /paused: isObject\(j\.autoSplit\.paused\) && Number\.isFinite\(j\.autoSplit\.paused\.until\)/);
  const weekly = require("../lib/weekly-report");
  const w = weekly.buildWeeklyReport ? weekly.buildWeeklyReport({ autoSplitEvents: [{ t: NOW - 1000, kind: "split-paused", note: "n", detail: "x" }], structureEvents: [], archiveEvents: [] }, NOW) : null;
  if (w) { assert.strictEqual(w.aiCalls, 1); assert.strictEqual(w.errors, 0); }
});
