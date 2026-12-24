"use strict";
// 0.7.13, lot B of docs/NIGHT-1223-UX.md: folders and AI easy to find in Settings, and the missing words.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const P = path.join(__dirname, "..", "public");
const setup = require("../public/setup.js"), zones = require("../public/zones.js"), control = require("../public/control.js"), app = require("../public/app.js");
const i18n = require("../public/i18n.js");
const lib = require("../lib/setup.js");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];
const dict = (l) => JSON.parse(fs.readFileSync(path.join(P, "i18n", l + ".json"), "utf8"));
const tr = (l) => { const d = dict(l); return (k, p) => i18n.resolveText(d, k, p, l); };
const html = fs.readFileSync(path.join(P, "index.html"), "utf8");
const NOW = Date.UTC(2026, 10, 4, 12);
const ago = (min) => new Date(NOW - min * 60000).toISOString();

function mm(over) {
  return { configured: true, ok: true,
    autoSplit: Object.assign({ enabled: true, provider: "claude-code", model: "sonnet", keySet: false, lastError: null, paused: null }, over && over.split),
    structure: Object.assign({ enabled: true, lastError: null }, over && over.structure),
    archive: Object.assign({ enabled: true, provider: "claude-code", model: "sonnet", keySet: false, lastError: null }, over && over.archive) };
}
const S = (m) => ({ control: { memoryMaintenance: m } });
const EV = (over) => Object.assign({ configured: true, ok: true, autoSplit: [], structure: [], archive: [], schedule: { autoSplit: { nextScanAt: ago(-60) }, structure: { ai: { enabled: false } }, archive: {} } }, over);
const card = (m, ev, l) => setup.setupRenderAuto(setup.setupAutoModel(S(m), ev, NOW), tr(l || "fr"), { now: NOW, lang: l || "fr", title: (id) => (id === "garden-plan" ? "Garden <plan>" : id) });

test("AI tab: says first that the automatic work runs, who does it and what it did last", () => {
  const h = card(mm(), EV({ autoSplit: [{ t: ago(300), kind: "split", note: "old", detail: "2 part(s): a, b" }, { t: ago(120), kind: "split", note: "garden-plan", detail: "3 part(s): a, b, c" }], structure: [{ t: ago(5), kind: "ai-call", note: "x", detail: "R5" }] }));
  assert.match(h, /Le travail automatique est en marche\./);
  assert.match(h, /<dt>Fait par<\/dt><dd>Abonnement Claude Code, modèle sonnet<\/dd>/);
  assert.match(h, /<b>Garden &lt;plan&gt;<\/b>\. Scindée en 3 parties, il y a 2 heures/);
  assert.ok(h.indexOf("en marche") < h.indexOf("Fait par") && h.indexOf("Fait par") < h.indexOf("Dernière action"));
  assert.match(h, /href="\/panel"/);
});

test("AI tab: every other state of the automatic work is told as it is", () => {
  const st = (m, ev) => setup.setupAutoModel(S(m), ev || EV(), NOW).state;
  const err = { lastError: { t: ago(9), message: "401 Invalid token sk-secret-value" } }, off = { enabled: false };
  assert.strictEqual(st({ configured: false }), "none");
  assert.strictEqual(st({ configured: true, ok: false, error: "unreachable" }), "unseen");
  assert.strictEqual(st(mm({ split: off, structure: off, archive: off })), "off");
  assert.strictEqual(st(mm({ split: err })), "part");
  assert.strictEqual(st(mm({ split: err, structure: off, archive: off })), "stopped");
  const pause = { paused: { until: NOW + 3600000 } };
  assert.strictEqual(st(mm({ split: pause })), "on", "the others still run");
  assert.strictEqual(st(mm({ split: pause, structure: off, archive: off })), "wait");
  assert.strictEqual(st(mm({ split: { paused: { until: NOW - 1 } } })), "on", "a wait that is over is not a wait");
  assert.strictEqual(st(mm({ split: { provider: "anthropic", keySet: false } })), "part", "no key: that task cannot run");
  // The server's message may quote anything: it is never shown here.
  assert.ok(!/sk-secret|401/.test(card(mm({ split: err }), EV())));
  // No AI at all: the structure guardian alone, by rules.
  assert.match(card(mm({ split: off, archive: off }), EV()), /sans IA/);
  // Nothing done; an older memory server that does not send its events says nothing rather than "none".
  assert.match(card(mm(), EV()), /aucune ces 7 derniers jours/);
  assert.ok(!/Dernière action/.test(card(mm(), null)));
  // A try that failed after the last action is said; one before it is not.
  const split = (a, f) => EV({ autoSplit: [{ t: ago(a), kind: "split", note: "n", detail: "2 part(s): a, b" }, { t: ago(f), kind: "split-failed", note: "n", detail: "x" }] });
  assert.match(card(mm(), split(60, 10)), /Un essai plus récent a échoué/);
  assert.ok(!/essai plus récent/.test(card(mm(), split(10, 60))));
  for (const l of LANGS) for (const m of [{ configured: false }, { configured: true, ok: false }, mm({ split: err }), mm({ split: pause }), mm({ split: { provider: "anthropic" } })]) {
    assert.ok(!/(aiset|panel|control|common)\.[a-z]/i.test(card(m, EV(), l)), l + ": no key left untranslated");
  }
});

function server(over) {
  const prov = (id, x) => Object.assign({ id, label: id.toUpperCase(), local: false, detected: true, available: true, reason: "", destination: "x.example", key: "set", keySource: "page", secret: id === "ollama" ? "" : "apikey", keyEnv: "K", fields: lib.FIELDS[id], settings: {}, defaults: lib.DEFAULTS[id], models: [], presets: [], temperatureMax: 2, temperatureSupported: true, price: null, locked: {}, configured: false, source: "" }, x);
  return Object.assign({
    assistant: { enabled: false, provider: "anthropic", blocked: "", locked: {}, providers: [prov("anthropic", { configured: true, source: "page", settings: { model: "model-a" } }), prov("ollama", { local: true, key: "not needed", configured: true, source: "page", settings: { model: "model-o" } }), prov("claude-code", { secret: "oauth", key: "not needed" })] },
    tuning: { largeNoteTokens: 5000, splitChunkTokens: 2000, allowMissingLines: 0, backup: "auto", locked: {} },
    rules: { enabled: true, extra: [], override: "", preview: "x" }, secretEntry: { allowed: true }, usage: {},
  }, over);
}

test("AI tab: provider and model in view, the rest folded with its value, nothing lost", () => {
  const s = server(), st = setup.setupStateFrom(s, false), T = tr("en");
  const h = setup.setupRenderProviders(s, st, true, T);
  const beforeFold = h.slice(0, h.indexOf("<details"));
  assert.match(beforeFold, /name="mg-ai-on"/);
  assert.match(beforeFold, /name="mg-ai-provider"/);
  assert.match(beforeFold, /data-p="anthropic" data-f="model" value="model-a"/, "shown even while the assistant is off");
  const all = h + setup.setupRenderTuning(s, null, T) + setup.setupRenderRules(s, null, T) + setup.setupRenderUsage(s, T);
  // Every setting of 0.7.12 still has its control.
  for (const f of ["model", "maxTokens", "temperature", "timeoutMinutes", "priceIn", "priceOut", "confirmRemote"]) if (lib.FIELDS.anthropic.includes(f)) assert.ok(all.includes(`data-p="anthropic" data-f="${f}"`), f);
  for (const f of lib.FIELDS.ollama) if (f !== "preset") assert.ok(all.includes(`data-p="ollama" data-f="${f}"`), "ollama " + f);
  for (const t of ["largeNoteTokens", "splitChunkTokens", "allowMissingLines", "backup"]) assert.ok(all.includes(`data-t="${t}"`), t);
  for (const r of ["enabled", "extra", "override"]) assert.ok(all.includes(`data-r="${r}"`), r);
  for (const a of ["save-key", "remove-key", "test", "drop", "add", "rules-reset"]) assert.ok(all.includes(`data-act="${a}"`), a);
  assert.deepStrictEqual([...all.matchAll(/data-fold="([^"]+)"/g)].map((m) => m[1]), ["p-anthropic", "others", "p-ollama", "tuning", "rules", "usage"]);
  assert.match(all, /<small>too large above 5000 tokens, parts of 2000<\/small>/);
  assert.match(all, /<small>0 requests in 7 days<\/small>/);
  // Every id and every field is there once: a value is never sent twice.
  const ctl = [...all.matchAll(/data-p="([^"]+)" data-f="([^"]+)"/g)].map((m) => m[1] + "/" + m[2]);
  assert.strictEqual(new Set(ctl).size, ctl.length);
});

test("AI tab: the fold with the key opens by itself while the key is missing; no key is ever in the page", () => {
  const s = server();
  s.assistant.providers[0].key = "not set";
  const h = setup.setupRenderProviders(s, setup.setupStateFrom(s, false), true, tr("en"));
  assert.match(h, /data-fold="p-anthropic" open>/);
  assert.match(h, /type="password" data-secret="anthropic" autocomplete="off"/);
  assert.ok(!/type="password"[^>]*value=/.test(h));
  s.assistant.providers[0].key = "set";
  assert.ok(!/data-fold="p-anthropic" open/.test(setup.setupRenderProviders(s, setup.setupStateFrom(s, false), true, tr("en"))));
});

test("AI tab: picking another provider keeps those that are set, forgets one only looked at", () => {
  const st = { enabled: true, provider: "anthropic", chosen: { anthropic: { model: "a" } } }, known = (id) => id === "anthropic";
  setup.setupPickProvider(st, "openai-compatible", known);
  st.chosen["openai-compatible"] = { confirmRemote: true, preset: "openai" }; // what its untouched form holds
  setup.setupPickProvider(st, "ollama", known);
  assert.deepStrictEqual(Object.keys(st.chosen), ["anthropic", "ollama"]);
  st.chosen.ollama = { model: "typed" };
  setup.setupPickProvider(st, "anthropic", known);
  assert.deepStrictEqual(Object.keys(st.chosen), ["anthropic", "ollama"], "something was typed: kept");
  assert.strictEqual(st.provider, "anthropic");
});

test("groups: each group's folders are in view, without opening anything", () => {
  const h = zones.zonesRender({ defined: true, protected: ["work"], themes: [{ id: "work", label: "Work", defaultLabel: "Work", notes: 3, folders: ["clients", "plans"] }, { id: "home", label: "Home", defaultLabel: "Home", notes: 2, folders: [] }] }, tr("fr"));
  assert.match(h, /<span>Dossiers<\/span><ul><li><svg[^>]*>.*?<\/svg>clients<\/li><li>/);
  assert.match(h, /Pas de dossier/);
  assert.ok(!/<details/.test(h));
  assert.match(h, /role="switch" name="protect" value="work" checked/);
});

test("words: 'folder' is the disk's, 'sub-theme' the scene's, 'group' the big sets, 'theme' paper or ink", () => {
  const fr = dict("fr");
  assert.strictEqual(fr["groups.folders"], "Sous-thèmes de {group}");
  assert.match(fr["groups.hint"], /sous-thèmes/);
  for (const l of LANGS) {
    const d = dict(l);
    // No text of the page's Settings calls a group a theme any more.
    ["legend.ariaLabel", "legend.toggle", "settings.groupByTheme", "setup.step3"].forEach((k) => {
      assert.ok(!d[k].toLowerCase().includes(d["settings.theme"].toLowerCase()), l + " " + k);
      assert.ok(!/\bthem(e|es|a|en|as)\b/i.test(d[k]), l + " " + k);
    });
    assert.ok(!d["groups.folders"].includes(d["zones.folders"]), l + ": sub-themes are not called folders");
    assert.strictEqual(d["aiset.enabled"], d["panel.assistantTitle"], l + ": one name for the on-demand assistant");
  }
});

test("page: every data-i18n key of index.html exists, in the eight languages", () => {
  const keys = new Set([...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]));
  for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) m[1].split(/[;,]\s*/).forEach((x) => keys.add(x.slice(x.indexOf(":") + 1)));
  for (const l of LANGS) { const d = dict(l); for (const k of keys) assert.ok(k in d, l + " " + k); }
});

test("Night Shift: R8, a sub-theme spelled several ways, is told in the reader's language (from the audit's real sentence)", () => {
  const { audit } = require("../lib/star-audit.js");
  assert.strictEqual(typeof audit, "function");
  const it = { rule: "R8", note: "a", detail: 'subtheme "Garden" (1 note) is also written "garden" (2): two groups for one subject', fixable: false, code: "" };
  const src = fs.readFileSync(path.join(__dirname, "..", "lib", "star-audit.js"), "utf8");
  assert.ok(src.includes('detail: `subtheme "${w.sub}" (${w.ids.length} note${w.ids.length === 1 ? "" : "s"}) is also written "${ways[0].sub}" (${ways[0].ids.length}): two groups for one subject`'), "the sentence this page reads has not changed");
  assert.match(control.cIssueDetail(it, tr("fr")), /^le sous-thème «\sGarden\s» \(1 note\) est aussi écrit «\sgarden\s» \(2\)/);
  for (const l of LANGS) {
    const d = dict(l), t = control.cIssueDetail(it, tr(l));
    assert.ok(t.includes("Garden") && t.includes("garden") && !/\{|panel\./.test(t), l);
    assert.ok(d["panel.rule.R8"] && d["panel.ruleDo.R8"]);
    if (l !== "en") assert.notStrictEqual(d["panel.rule.R8"], dict("en")["panel.rule.R8"]);
  }
  assert.strictEqual(control.cIssueDetail({ rule: "R8", detail: "another sentence" }, tr("fr")), "another sentence", "never nothing");
});

test("a moved note, and a hub's journal entries moved to its log, have their own words", () => {
  for (const l of LANGS) {
    const f = app.formatJournalLine({ type: "moved", theme: "x", label: "N", channel: "file" }, { x: "X" }, tr(l));
    assert.strictEqual(f.action, dict(l)["journal.actionMoved"]);
    assert.notStrictEqual(f.action, dict(l)["journal.actionChanged"]);
  }
  assert.strictEqual(app.formatJournalLine({ type: "moved", theme: "x", label: "N" }, { x: "X" }).action, "Note moved");
  const src = fs.readFileSync(path.join(__dirname, "..", "lib", "auto-split.js"), "utf8");
  assert.ok(src.includes('logEvent("journal", name, `${r.entries} dated entr${r.entries === 1 ? "y" : "ies"} moved to ${r.logs.join(", ")}`)'), "the line this page reads has not changed");
  const m = control.controlModel({ setup: S(mm()), events: EV({ autoSplit: [{ t: ago(30), kind: "journal", note: "hub", detail: "4 dated entries moved to hub-log" }, { t: ago(20), kind: "journal-failed", note: "hub2", detail: "x" }] }) }, NOW);
  const story = control.controlStory(m), h = control.controlStorySentence(m, tr("fr"), "fr", story);
  assert.strictEqual(story.counts.journal, 4);
  assert.match(h, /déplacé 4 anciennes entrées de journal/);
  const row = control.controlRenderStory(m, tr("fr"), "fr", story);
  assert.match(row, /4 anciennes entrées datées déplacées dans sa note de journal/);
  assert.match(row, /hub-log/);
  assert.match(row, /Ses anciennes entrées datées n’ont pas pu être déplacées/);
  assert.match(card(mm(), EV({ autoSplit: [{ t: ago(30), kind: "journal", note: "hub", detail: "4 dated entries moved to hub-log" }] })), /<b>hub<\/b>\. 4 anciennes entrées datées/);
});
