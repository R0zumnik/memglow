"use strict";
// The words the owner reads (docs/LOOP-JOURNAL-UX.md): a structure issue is explained in the
// panel's own language, in all 8 languages, never with the server's English sentence.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const i18n = require("../public/i18n.js");
const controlPage = require("../public/control.js");
const star = require("../lib/star-audit");

const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];
const dicts = {};
for (const code of LANGS) dicts[code] = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", "i18n", `${code}.json`), "utf8"));
const tOf = (code) => (key, params) => i18n.resolveText(dicts[code], key, params, code);

function rec(id, text, folder = "") { return { id, label: id, text, folder }; }
/** What /api/setup hands the panel, cut down to what the issue list reads. */
function dataWith(issueList) {
  return {
    setup: { control: { memoryServer: { configured: true, ok: true }, memoryMaintenance: {
      configured: true, ok: true,
      autoSplit: { enabled: true, provider: "anthropic", model: "m", keySet: true, pendingCount: 0, lastError: null },
      structure: { enabled: true, issues: issueList.length, issueList, lastError: null },
      archive: { enabled: false, lastError: null }, duplicates: { enabled: true, reported: [] },
    } } },
    maintenance: { items: [] }, cost: {}, events: null,
  };
}
/** One note set that trips R1, R3 (both fixable halves), R4, R5, R6, R7 and D1 at once. */
function messyNotes() {
  return [
    rec("MEMORY", "---\ntitle: MEMORY\n---\n\n## Work\n\n- [[hub]] — the hub\n- [[spoke]] — a part listed directly\n- [[old-thing]] — archived, wrong section\n\n## Archive\n\n- [[live-thing]] — active, wrong section\n"),
    rec("hub", "---\ntitle: hub\ntheme: work\n---\n\n## Parts\n- [[spoke]] — one\n- [[spoke-b]] — two\n- [[spoke-c]] — three\n- [[claimed]] — also claimed\n"),
    rec("hub2", "---\ntitle: hub2\ntheme: work\n---\n\n## Parts\n- [[claimed]] — also claimed\n- [[lonely]] — no part_of yet\n"),
    rec("spoke", "---\ntitle: spoke\npart_of: hub\n---\n\nUp: [[hub]]\n\n- [[spoke-b]] [[spoke-c]]\n"),
    rec("spoke-b", "---\ntitle: spoke-b\npart_of: hub\n---\n\nNo up line here.\n"),
    rec("spoke-c", "---\ntitle: spoke-c\npart_of: hub\n---\n\nUp: [[hub]]\n"),
    rec("claimed", "---\ntitle: claimed\n---\n\nbody\n"),
    rec("lonely", "---\ntitle: lonely\n---\n\nbody\n"),
    rec("orphan", "---\ntitle: orphan\ntheme: housing\n---\n\nnothing leads here\n"),
    rec("live-thing", "---\ntitle: live-thing\ntheme: work\n---\n\nbody\n"),
    rec("old-thing", "---\ntitle: old-thing\nstatus: archived\n---\n\nbody\n", "archive"),
    { id: "coffee-a", label: "Espresso Grind Timing Notes", description: "Grind size and timing notes for espresso brewing", text: "---\ntitle: Espresso Grind Timing Notes\n---\n\nbody\n", folder: "", rel: "coffee-a.md" },
    { id: "coffee-b", label: "Espresso Grind Timing Guide", description: "Grind size and timing guide for espresso brewing", text: "---\ntitle: Espresso Grind Timing Guide\n---\n\nbody\n", folder: "", rel: "coffee-b.md" },
  ];
}

test("structure issues: every explanation code has its own sentence in all 8 languages", () => {
  assert.ok(star.DETAIL_CODES.length >= 15);
  for (const code of star.DETAIL_CODES) {
    const key = "panel.detail." + code;
    for (const lang of LANGS) assert.ok(typeof dicts[lang][key] === "string" && dicts[lang][key].length, `${lang}.json is missing "${key}"`);
    for (const lang of LANGS) if (lang !== "en") assert.notStrictEqual(dicts[lang][key], dicts.en[key], `${lang}.json["${key}"] is still the English sentence`);
  }
  // …and no sentence is left without a code that produces it.
  const stray = Object.keys(dicts.en).filter((k) => k.startsWith("panel.detail.") && !star.DETAIL_CODES.includes(k.slice("panel.detail.".length)));
  assert.deepStrictEqual(stray, []);
});

test("structure issues: a real audit gives every issue a known code, and keeps its English detail (older callers)", () => {
  const list = star.issueList(star.audit({ notes: messyNotes(), indexId: "MEMORY" }));
  const seen = new Set(list.map((i) => i.code));
  for (const it of list) {
    assert.ok(star.DETAIL_CODES.includes(it.code), `${it.rule}/${it.note}: code "${it.code}"`);
    assert.ok(it.detail.length > 0, `${it.rule}/${it.note}: the English detail stays`);
    assert.strictEqual(typeof it.target, "string");
    for (const v of Object.values(it.params)) assert.ok(typeof v === "string" || typeof v === "number");
  }
  for (const rule of ["R1", "R4", "R5", "R7", "D1"]) assert.ok([...seen].some((c) => c.startsWith(rule + ".")), `the fixture trips ${rule} (saw ${[...seen].join(", ")})`);
});

test("French panel: no English sentence from the server is rendered for any issue type", () => {
  const T = tOf("fr");
  // Every code, with a recognisable English detail the page must NOT fall back to.
  const P = { part: "ma-note", hub: "mon-hub", hubs: "a, b", n: 2, section: "Archive", to: "Travail", theme: "logement", valid: "famille, travail", suggest: "travail", other: "autre-note", score: 0.82 };
  const synthetic = star.DETAIL_CODES.map((code, i) => ({ rule: code.split(".")[0], note: "note-" + i, detail: "ENGLISH detail of " + code, fixable: i % 4 === 0, code, target: "", params: P }));
  const real = star.issueList(star.audit({ notes: messyNotes(), indexId: "MEMORY" }));
  for (const list of [synthetic, real]) {
    const m = controlPage.controlModel(dataWith(list), Date.now());
    assert.strictEqual(m.issues.length, list.length);
    const html = controlPage.controlRenderIssues(m, T, "fr");
    for (const it of list) {
      assert.ok(!html.includes(controlPage.cEsc(it.detail)), `English detail rendered in French: ${it.detail}`);
      assert.ok(html.includes(controlPage.cEsc(T("panel.detail." + it.code, it.params))), `French sentence for ${it.code}`);
    }
    assert.doesNotMatch(html, /\{\w+\}/, "no placeholder left unfilled");
    assert.doesNotMatch(html, /panel\.(detail|rule|ruleDo)\./, "no raw key shown");
    for (const w of ["not in the index", "possible duplicate", "misplaced", "invalid theme", "declares part_of", "claimed by", "sibling links", "missing "]) assert.ok(!html.includes(w), `English fragment "${w}"`);
  }
});

test("structure issues: an older server (no code) or a newer one (unknown code) still shows its English detail", () => {
  const T = tOf("fr");
  assert.strictEqual(controlPage.cIssueDetail({ rule: "R5", note: "x", detail: "not in the index" }, T), "not in the index");
  assert.strictEqual(controlPage.cIssueDetail({ rule: "R9", note: "x", detail: "new rule", code: "R9.future", params: {} }, T), "new rule");
  assert.strictEqual(controlPage.cIssueDetail({ rule: "R5", note: "x", detail: "not in the index", code: "R5.orphan", params: {} }, T), dicts.fr["panel.detail.R5.orphan"]);
});

test("structure issues: the viewer re-validates the structured half it reads from the memory server", () => {
  const { issueInfoOf } = require("../lib/setup");
  assert.deepStrictEqual(issueInfoOf({ rule: "R5", detail: "x" }), {}, "an older server: nothing added");
  assert.deepStrictEqual(issueInfoOf({ code: "<script>", params: { a: "b" } }), {}, "a code that is not a code: ignored");
  const got = issueInfoOf({ code: "R1.listed", target: "t".repeat(500), params: { part: "p".repeat(500), n: 2, bad: { x: 1 }, "<k>": "v", hub: "h" } });
  assert.strictEqual(got.code, "R1.listed");
  assert.strictEqual(got.target.length, 200);
  assert.deepStrictEqual(Object.keys(got.params).sort(), ["hub", "n", "part"]);
  assert.strictEqual(got.params.part.length, 300);
});

// ---- memory_core: the line the AI reads at every session start ----

test("memory_core \"Needs your eye\" line: plain English, each rule in a few words with its code, counts said once, within its token budget", async () => {
  const os = require("os");
  const { createMemoryServer } = require("../memory-server/memglow-memory-server");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-ux-core-"));
  const w = (n, t) => fs.writeFileSync(path.join(dir, n), t);
  // 4 parts the index lists directly (R1), 5 parts naming their siblings (R4), 2 look-alike pairs (D1).
  let idx = "---\ntitle: MEMORY\n---\n\n## Work\n\n- [[hub]] — the hub\n- [[dup-a]] — a\n- [[dup-b]] — b\n- [[dup-c]] — c\n- [[dup-d]] — d\n";
  let hub = "---\ntitle: hub\n---\n\n## Parts\n";
  for (let i = 1; i <= 5; i++) {
    hub += `- [[p${i}]] — part ${i}\n`;
    if (i <= 4) idx += `- [[p${i}]] — part ${i}\n`;
    const sib = [1, 2, 3, 4, 5].filter((j) => j !== i).slice(0, 2).map((j) => `[[p${j}]]`).join(" ");
    w(`p${i}.md`, `---\ntitle: p${i}\npart_of: hub\n---\n\nUp: [[hub]]\n\n- ${sib}\n`);
  }
  w("MEMORY.md", idx); w("hub.md", hub);
  w("dup-a.md", "---\ntitle: Espresso Grind Timing Notes\ndescription: Grind size and timing notes for espresso brewing\n---\n\nbody\n");
  w("dup-b.md", "---\ntitle: Espresso Grind Timing Guide\ndescription: Grind size and timing guide for espresso brewing\n---\n\nbody\n");
  w("dup-c.md", "---\ntitle: Garden Tomato Watering Schedule Notes\ndescription: Watering schedule notes for garden tomato beds\n---\n\nbody\n");
  w("dup-d.md", "---\ntitle: Garden Tomato Watering Schedule Guide\ndescription: Watering schedule guide for garden tomato beds\n---\n\nbody\n");
  const s = createMemoryServer({ root: dir, watch: false, pollMs: 0, readOnly: false, structure: { enabled: true } });
  try {
    await s.structure.scanOnce();
    const text = s.tools.call("memory_core", {}).content[0].text;
    const tail = text.split("\n").filter((l) => /^(maintenance|Needs your eye)/.test(l));
    const eye = tail.filter((l) => l.startsWith("Needs your eye: "));
    assert.strictEqual(eye.length, 1, text);
    assert.strictEqual(eye[0], "Needs your eye: 4 parts listed in the index (R1), 5 parts listing siblings (R4), 2 possible duplicates (D1).");
    assert.match(eye[0], /^[\x20-\x7e]+$/, "ASCII only: no French label, no × or · (each costs more bytes than it shows)");
    assert.ok(!/À regarder/.test(text));
    assert.strictEqual((text.match(/possible duplicate/g) || []).length, 1, "the duplicate count is said once, not on the weekly line too");
    assert.ok(!/structure issues?,/.test(tail.join("\n")), "the per-rule counts replace the bare total");
    // Budget, with the repository's estimator (ceil(UTF-8 bytes / 4)). The 0.7.1 wording of the
    // same three lines ("À regarder : 9 structure issues (R1 ×4, R4 ×5) · 2 possible duplicates
    // (D1).") measured 62 tokens on this fixture.
    const tok = (x) => Math.ceil(Buffer.byteLength(x) / 4);
    assert.ok(tok(tail.join("\n")) <= 64, `maintenance tail: ${tok(tail.join("\n"))} tokens`);
    assert.ok(tok(eye[0]) <= 28, `the line itself: ${tok(eye[0])} tokens`);
  } finally { s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- French: one voice ----

test("French says \"tu\" everywhere: no vous / votre / vos, no verb in -ez", () => {
  // The owner is addressed as "tu" in the panel; the memory page and the setup wizard used "vous".
  const formal = /(?<!\p{L})(vous|votre|vos|vôtre|faites|dites|êtes)(?!\p{L})|(?<!\p{L})\p{L}+ez(?!\p{L})/giu;
  const notVerbs = new Set(["assez", "chez", "nez", "rez"]);
  const found = [];
  for (const k of Object.keys(dicts.fr)) {
    if (k === "_meta") continue;
    const vals = typeof dicts.fr[k] === "object" ? Object.values(dicts.fr[k]) : [dicts.fr[k]];
    for (const v of vals) {
      const hits = (String(v).match(formal) || []).filter((x) => !notVerbs.has(x.toLowerCase()));
      if (hits.length) found.push(`${k}: ${hits.join(", ")}`);
    }
  }
  assert.deepStrictEqual(found, []);
});

// ---- CLI (English only: no command of the CLI is localized, so the check is the wording) ----

test("doctor: a worker's error is only blamed on the AI key when the key was refused", () => {
  const doctor = require("../lib/doctor");
  assert.match(doctor.workerFix("401 Invalid bearer token"), /AI key was refused/);
  assert.match(doctor.workerFix("Failed to authenticate"), /AI key was refused/);
  for (const [msg, want] of [["fetch failed: ETIMEDOUT", /could not reach the AI provider/], ["429 rate limit", /quota or billing/], ["unexpected end of JSON", /memory server's log/]]) {
    assert.match(doctor.workerFix(msg), want, msg);
    assert.doesNotMatch(doctor.workerFix(msg), /key was refused/, msg);
  }
});

test("CLI: the unknown-command message names every command the CLI runs", async () => {
  const cli = require("../bin/memglow");
  const src = fs.readFileSync(path.join(__dirname, "..", "bin", "memglow.js"), "utf8");
  const commands = [...new Set([...src.matchAll(/(?:argv\[0\]|cmd) === "([a-z-]+)"/g)].map((m) => m[1]))].filter((c) => c !== "help");
  assert.ok(commands.length >= 7, commands.join(","));
  const realWrite = process.stderr.write;
  let said = "";
  process.stderr.write = (t) => { said += t; return true; };
  let code;
  try { code = await cli.run(["frobnicate"]); } finally { process.stderr.write = realWrite; }
  assert.strictEqual(code, 2);
  for (const c of commands) assert.ok(new RegExp(`[ ,]${c}[,.]`).test(said), `"${c}" missing from: ${said}`);
});

// ---- "Needs your eye": open the note, dismiss, bring back ----

test("panel: each decision has a link to its note and a Dismiss button; a dismissed issue leaves the list and the counts, with a way back", () => {
  const T = tOf("fr");
  const list = [
    { rule: "R5", note: "orphan one", detail: "x", fixable: false, code: "R5.orphan", target: "", params: {} },
    { rule: "R1", note: "MEMORY", detail: "x", fixable: false, code: "R1.listed", target: "spoke", params: { part: "spoke", hub: "hub" } },
    { rule: "R1", note: "MEMORY", detail: "x", fixable: false, code: "R1.listed", target: "other-spoke", params: { part: "other-spoke", hub: "hub" } },
    { rule: "R2", note: "auto", detail: "x", fixable: true, code: "R2.noUp", target: "hub", params: { hub: "hub" } },
  ];
  const data = dataWith(list);
  let m = controlPage.controlModel(data, Date.now());
  assert.strictEqual(m.review, 3);
  let html = controlPage.controlRenderIssues(m, T, "fr");
  assert.strictEqual((html.match(/data-issue-dismiss=/g) || []).length, 3, "one per decision, none for what memglow fixes alone");
  assert.match(html, /<a class="btn btn--small" href="\/\?note=orphan%20one" title="Ouvrir « orphan one » dans le graphe de la mémoire">Ouvrir la note<\/a>/);
  assert.match(html, /href="\/\?note=spoke"/, "an index issue opens the part it names, not the index");
  assert.doesNotMatch(html, /data-keep="issues-dismissed"/);

  // Dismissed on the server: { rule, note, target } — one of the two R1 lines of the same index.
  data.setup.control.issuesDismissed = [{ rule: "R1", note: "MEMORY", target: "spoke" }, { rule: "R5", note: "long gone", target: "" }];
  m = controlPage.controlModel(data, Date.now());
  assert.strictEqual(m.review, 2);
  assert.strictEqual(m.waiting, 2, "the badge no longer counts it");
  assert.deepStrictEqual(m.dismissed.map((i) => i.target), ["spoke"], "only what is still reported is listed as dismissed");
  html = controlPage.controlRenderIssues(m, T, "fr");
  assert.strictEqual((html.match(/data-issue-dismiss=/g) || []).length, 2);
  assert.match(html, /<details class="more" data-keep="issues-dismissed"><summary>Ignorés par toi : 1<\/summary>/);
  const restore = html.match(/data-issue-restore="([^"]+)"/);
  assert.ok(restore, "a dismissed issue can be brought back");
  assert.deepStrictEqual(JSON.parse(restore[1].replace(/&quot;/g, '"')), { rule: "R1", note: "MEMORY", target: "spoke" });
  assert.match(html, />Rétablir<\/button>/);
  assert.ok(html.indexOf("issues-dismissed") > html.indexOf("other-spoke"), "dismissed issues come after the live ones");

  // Everything dismissed: the calm empty state, and the folded list still there.
  data.setup.control.issuesDismissed = list.map((i) => ({ rule: i.rule, note: i.note, target: i.target }));
  m = controlPage.controlModel(data, Date.now());
  assert.strictEqual(m.review, 0);
  html = controlPage.controlRenderIssues(m, T, "fr");
  assert.match(html, /class="empty"/);
  assert.match(html, /Ignorés par toi : 3/);
  assert.match(html, /issues-auto/, "what memglow fixes alone cannot be dismissed and stays listed");
});

test("dismissed structure issues: kept by the viewer on disk, validated, reversible (store and POST /api/maintenance/issue-dismiss)", async () => {
  const os = require("os");
  const M = require("../lib/maintenance");
  const { createServer } = require("../server");
  const { createMemory } = require("../lib/memory");
  const { loadConfig } = require("../lib/config");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-ux-dismiss-"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-ux-notes-"));
  fs.writeFileSync(path.join(dir, "a.md"), "# A\n");

  // The store alone.
  const store = M.createIssueDismissStore({ dir: dataDir });
  assert.deepStrictEqual(store.list(), []);
  assert.deepStrictEqual(store.set({ rule: "R5", note: "orphan" }, true), [{ rule: "R5", note: "orphan", target: "" }]);
  store.set({ rule: "R5", note: "orphan" }, true);
  assert.strictEqual(store.list().length, 1, "dismissing twice is one entry");
  for (const bad of [null, {}, { rule: "r5", note: "x" }, { rule: "R5", note: "" }, { rule: "R5", note: "x", target: 3 }, { rule: "R5", note: "a\nb" }, { rule: "R5", note: "x".repeat(201) }]) {
    assert.strictEqual(M.validIssue(bad), null, JSON.stringify(bad));
  }
  assert.deepStrictEqual(M.createIssueDismissStore({ dir: dataDir }).list(), [{ rule: "R5", note: "orphan", target: "" }], "read back from disk");
  assert.deepStrictEqual(store.set({ rule: "R5", note: "orphan", target: "" }, false), [], "reversible");
  assert.deepStrictEqual(M.createIssueDismissStore({ dir: dataDir }).list(), []);

  // Over HTTP, as the panel does it.
  const config = loadConfig({ MEMORY_DIR: dir, MEMGLOW_DATA_DIR: dataDir }, os.tmpdir());
  const server = createServer(config, createMemory({ dir, config, pollMs: 500 }));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body, headers = { "X-Memglow": "1", Origin: base }) => fetch(base + "/api/maintenance/issue-dismiss", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  try {
    assert.strictEqual((await post({ rule: "D1", note: "a", target: "b", dismissed: true }, {})).status, 403, "no CSRF header: refused");
    assert.strictEqual((await post({ rule: "D1", note: "a", target: "b" })).status, 400, "dismissed must be true or false");
    assert.strictEqual((await post({ rule: "<x>", note: "a", dismissed: true })).status, 400);
    const on = await post({ rule: "D1", note: "a", target: "b", dismissed: true });
    assert.strictEqual(on.status, 200);
    assert.deepStrictEqual(await on.json(), { dismissed: [{ rule: "D1", note: "a", target: "b" }] });
    const setup = await (await fetch(base + "/api/setup")).json();
    assert.deepStrictEqual(setup.control.issuesDismissed, [{ rule: "D1", note: "a", target: "b" }], "the panel reads it back from /api/setup");
    assert.ok(fs.existsSync(path.join(dataDir, M.ISSUES_DISMISSED_FILE)));
    const off = await post({ rule: "D1", note: "a", target: "b", dismissed: false });
    assert.deepStrictEqual(await off.json(), { dismissed: [] });
    assert.deepStrictEqual((await (await fetch(base + "/api/setup")).json()).control.issuesDismissed, []);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("Keep as is (0.7.11): an R4 issue kept by the owner is not listed again until its note changes", async () => {
  const os = require("os");
  const crypto = require("crypto");
  const M = require("../lib/maintenance");
  const { createServer } = require("../server");
  const { createMemory } = require("../lib/memory");
  const { loadConfig } = require("../lib/config");
  const control = require("../public/control.js");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-ux-keep-"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-ux-keep-notes-"));
  const f = path.join(dir, "spoke.md");
  fs.writeFileSync(f, "---\ntitle: Spoke\ntheme: knowledge\n---\nSee [[a]] and [[b]] for more.\n");
  const sha = () => crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex");

  // Store alone: the entry lives while hashOf(note) still gives the kept hash, then goes for good.
  let hash = "x";
  const hashOf = () => hash;
  const h1 = "a".repeat(40);
  hash = h1;
  const store = M.createIssueDismissStore({ dir: dataDir, hashOf });
  store.set({ rule: "R4", note: "spoke", target: "" }, true, Date.now(), h1);
  assert.strictEqual(store.list().length, 1);
  assert.strictEqual(M.createIssueDismissStore({ dir: dataDir, hashOf }).list().length, 1, "survives a restart");
  hash = "b".repeat(40);
  assert.deepStrictEqual(store.list(), [], "the note changed: reported again");
  hash = h1;
  assert.deepStrictEqual(store.list(), [], "and not revived if the text comes back");
  assert.deepStrictEqual(M.createIssueDismissStore({ dir: dataDir, hashOf }).list(), [], "forgotten on disk too");

  // Over HTTP, as the panel does it.
  fs.rmSync(path.join(dataDir, M.ISSUES_DISMISSED_FILE), { force: true });
  const config = loadConfig({ MEMORY_DIR: dir, MEMGLOW_DATA_DIR: dataDir }, os.tmpdir());
  const memory = createMemory({ dir, config, pollMs: 0 });
  const server = createServer(config, memory);
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) => fetch(base + "/api/maintenance/issue-dismiss", { method: "POST", headers: { "Content-Type": "application/json", "X-Memglow": "1", Origin: base }, body: JSON.stringify(body) });
  const kept = async () => (await (await fetch(base + "/api/setup")).json()).control.issuesDismissed;
  try {
    // S12: a note this viewer cannot read (the audit is the memory server's) is dismissed plainly, not refused.
    const far = await post({ rule: "R4", note: "no-such-note", target: "", dismissed: true, keep: true });
    assert.strictEqual(far.status, 200, "no 404");
    const farJson = await far.json();
    assert.strictEqual(farJson.kept, false, "said: not tied to the note's text");
    assert.ok(farJson.dismissed.some((d) => d.note === "no-such-note" && !d.hash), "a plain dismissal, as before 0.7.11");
    assert.strictEqual((await post({ rule: "R4", note: "no-such-note", target: "", dismissed: false })).status, 200, "and it can be brought back");
    const on = await post({ rule: "R4", note: "spoke", target: "", dismissed: true, keep: true });
    assert.strictEqual(on.status, 200);
    assert.deepStrictEqual(await kept(), [{ rule: "R4", note: "spoke", target: "" }]);
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, M.ISSUES_DISMISSED_FILE), "utf8"));
    assert.strictEqual(saved.items[0].hash, sha(), "remembered against the note's text");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8") + "A new line.\n");
    assert.deepStrictEqual(await kept(), [], "the note changed: no longer kept, so reported again");
    // Reversible, and a plain dismiss (no keep) is unchanged.
    await post({ rule: "R4", note: "spoke", target: "", dismissed: true, keep: true });
    assert.strictEqual((await kept()).length, 1);
    assert.deepStrictEqual(await (await post({ rule: "R4", note: "spoke", target: "", dismissed: false })).json(), { dismissed: [] });
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  // The panel: an R4 card offers "Keep as is" (same attribute, so the same one button per decision); other rules say Dismiss.
  const T = control.defaultControlT;
  const m = control.controlModel({ setup: { control: { memoryServer: { configured: true, ok: true }, memoryMaintenance: { configured: true, ok: true, structure: { enabled: true, issues: 2, issueList: [
    { rule: "R4", note: "spoke", detail: "the sibling links sit inside a sentence", code: "R4.prose", params: {}, fixable: false },
    { rule: "R5", note: "orphan", detail: "", fixable: false },
  ] }, autoSplit: { enabled: true }, archive: { enabled: true }, duplicates: {} } } } }, 0);
  const html = control.controlRenderIssues(m, T, "en");
  assert.match(html, /data-issue-dismiss="\{[^"]*keep[^"]*\}"[^>]*>Keep as is<\/button>/);
  assert.strictEqual((html.match(/>Dismiss<\/button>/g) || []).length, 1, "only the R5 card says Dismiss");
});
