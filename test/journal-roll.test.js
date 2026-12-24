"use strict";
// 0.7.13: the journal step (lib/journal-roll.js) — a hub's old dated entries move to its log, without AI.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const auto = require("../lib/auto-split");
const engine = require("../lib/split-engine");
const roll = require("../lib/journal-roll");
const star = require("../lib/star-audit");
const { journalFor } = require("../lib/write-journal");

const TODAY = "2026-12-23", NOW = Date.parse("2026-12-23T12:00:00Z");
const FM = (extra = "") => "---\ntitle: t\ntheme: home\n" + extra + "---\n\n";
const go = (body, more = {}) => roll.planRoll(body, { today: TODAY, ...more });
const dates = (p) => p && p.entries.map((e) => e.date);
const bag = (...t) => { const m = new Map(); for (const l of t.join("\n").split("\n")) if (l.trim()) m.set(l.trimEnd(), (m.get(l.trimEnd()) || 0) + 1); return m; };
const lost = (a, b) => [...a].filter(([l, c]) => (b.get(l) || 0) < c).map(([l]) => l);
const day = (i) => new Date(Date.parse("2026-10-01") + i * 864e5).toISOString().slice(0, 10);

test("which text starts with a date", () => {
  for (const t of ["2026-12-01", "2026-12-01: pump", "**2026-12-01** pump", "**2026-12-01 — pump**", "_2026-12-01_", "(2026-12-01) x", "[2026-12-01] x", "2026-12-01T10:00 x"]) assert.strictEqual(roll.leadingDate(t), "2026-12-01", t);
  for (const t of ["Pump 2026-12-01", "2026-13-01", "2026-12-32", "2026-12", "12026-12-01", "2026-12-011", "[[2026-12-01]]", "[ ] 2026-12-01 do it", "01/12/2026"]) assert.strictEqual(roll.leadingDate(t), null, t);
});

test("sections: all but the newest two move, whole, whatever the order of the note", () => {
  const s = (d) => `## ${d} — entry\ntext ${d}\n\n### detail\nmore ${d}\n\n`;
  const oldest = "# Garden\nintro\n\n" + s("2026-10-01") + s("2026-10-02") + "## Rules\nstay\n\n" + s("2026-10-03") + s("2026-10-04") + "## Parts\n- [[garden-x]] — x\n";
  const p = go(oldest);
  assert.deepStrictEqual([p.kind, p.path, p.newestFirst, dates(p)], ["section", [], false, ["2026-10-01", "2026-10-02"]]);
  assert.strictEqual(p.kept, "# Garden\nintro\n\n## Rules\nstay\n\n" + s("2026-10-03") + s("2026-10-04") + "## Parts\n- [[garden-x]] — x\n");
  assert.match(p.entries[0].text, /^## 2026-10-01 — entry\ntext 2026-10-01\n\n### detail\nmore 2026-10-01$/);
  const newest = go(s("2026-10-04") + s("2026-10-03") + s("2026-10-02") + s("2026-10-01"));
  assert.deepStrictEqual([newest.newestFirst, dates(newest)], [true, ["2026-10-02", "2026-10-01"]]);
  assert.deepStrictEqual(dates(go(s("2026-10-03") + s("2026-10-01") + s("2026-10-04") + s("2026-10-02"))), ["2026-10-01", "2026-10-02"], "no order: the newest stay");
  assert.deepStrictEqual(dates(go(s("2026-10-01").repeat(4))), ["2026-10-01", "2026-10-01"], "same day: the last two stay");
  assert.strictEqual(go(s("2026-10-01") + s("2026-10-02")), null, "two entries are not a journal");
});

test("bullets: all but the newest five move, with what is indented under them", () => {
  const li = (i) => `- **${day(i)}** did ${i}\n  - under ${i}\n\n  still ${i}\n`;
  const body = "## Pump\n### Journal\n\n- no date\n" + li(0) + li(1) + "  ```\n  - 2026-01-01 in code\n  ```\n" + [2, 3, 4, 5, 6].map(li).join("") + "\nAfter.\n";
  const p = go(body);
  assert.deepStrictEqual([p.kind, p.path, dates(p)], ["bullet", ["## Pump", "### Journal"], [day(0), day(1)]]);
  assert.strictEqual(p.entries[1].text, li(1) + "  ```\n  - 2026-01-01 in code\n  ```");
  assert.strictEqual(p.kept, "## Pump\n### Journal\n\n- no date\n" + [2, 3, 4, 5, 6].map(li).join("") + "\nAfter.\n");
  assert.strictEqual(go([0, 1, 2, 3, 4].map(li).join("")), null, "five are kept");
  // entries appended under the hub's own list: the log gets no "## Parts" of its own
  const q = go("## Parts\n- [[garden-x]] — x\n" + [0, 1, 2, 3, 4, 5].map(li).join(""));
  assert.deepStrictEqual([q.path, dates(q)], [[], [day(0)]]);
  assert.ok(q.kept.startsWith("## Parts\n- [[garden-x]] — x\n"));
});

test("only entries at least 60 days old, and beyond the newest ones, move", () => {
  const s = (i) => `## ${day(i)}\nx${i}\n\n`; // 2026-12-23 less 60 days = 2026-10-24 = day(23)
  assert.deepStrictEqual(dates(go([21, 22, 23, 24, 25, 60].map(s).join(""))), [day(21), day(22), day(23)]);
  assert.strictEqual(go([24, 25, 26, 27, 28].map(s).join("")), null, "too young");
  assert.deepStrictEqual(dates(go([0, 1, 2].map(s).join(""))), [day(0)], "old, but the newest two stay");
});

test("an entry that may still be in force stays", () => {
  const s = (i, t = "swept the path") => `## ${day(i)} entry\n${t}\n\n`;
  const stays = ["- [ ] send the form", "Runs until 2028-02-01.", "Valid to 01/02/2028.", "Gilt bis März 2028", "We decided on the blue one", "NEVER open valve 3", "Règle : fermer la vanne", "Il ne faut pas ouvrir", "Décision prise", "Entscheidung gefallen", "nunca abrir", "sempre chiudere", "altijd dicht", "нельзя открывать", "必ず閉める", "禁止打开", "항상 닫기", "TODO call back", "🔴 valve", "ends\n\n---\n\nThe address of the plumber"];
  for (const t of stays) assert.deepStrictEqual(dates(go(s(0) + s(1, t) + s(2) + s(3) + s(4))), [day(0), day(2)], t);
  for (const t of ["- [x] sent", "Came on 2026-09-01", "mustard seeds, ruler, regular check", "ends\n\n---"]) assert.deepStrictEqual(dates(go(s(0) + s(1, t) + s(2) + s(3) + s(4))), [day(0), day(1), day(2)], t);
});

test("in doubt, nothing moves", () => {
  const li = (n, f = (i) => `- ${day(i)} x${i}\n`) => Array.from({ length: n }, (_, i) => f(i)).join("");
  assert.ok(go(li(8)));
  const no = {
    "a line of text says what the list is about": "Kitchen:\n\n" + li(8),
    "an undated item after a dated one": li(8) + "- pressure of the last day\n",
    "an undated numbered item after a dated one": li(4) + "1. pressure\n" + li(4),
    "the same headings twice": "## Pump\n" + li(8) + "\n## Pump\n" + li(1),
    "three backticks that open nothing": "```inline```\n\n```\n" + li(8) + "```\n",
    "an Obsidian comment": "%%\n\n" + li(8) + "%%\n",
    "<pre>": "<pre>\n" + li(8) + "</pre>\n",
    "<details>": "<details>\n<summary>Old</summary>\n\n" + li(8) + "\n</details>\n",
    "a date to come: a plan, not a journal": li(8) + "- 2027-01-15 pay the tax\n",
    "a code block never closed": li(8) + "\n```\ncode\n",
    "the list is inside a code block": "```\n" + li(8) + "```\n",
    "a comment over several lines": "<!--\n" + li(8) + "-->\n",
    "CRLF": li(8).replace(/\n/g, "\r\n"),
    "numbered items": li(8, (i) => `${i + 1}. ${day(i)} x\n`),
    "a date that is not first": li(8, (i) => `- done ${day(i)}\n`),
    "nested bullets": "- all\n" + li(8, (i) => `  - ${day(i)} x\n`),
  };
  for (const [why, b] of Object.entries(no)) assert.strictEqual(go(b), null, why);
  // a bullet followed by an unindented line may own it, and that line may introduce what follows
  assert.strictEqual(go("- 2026-01-01 a\nlazy line\n\n" + li(8)), null);
  assert.deepStrictEqual(dates(go(li(8) + "- 2026-10-20 a\nlazy line\n")), [day(0), day(1), day(2), day(3)]);
  // dates inside a dated section belong to that entry
  assert.strictEqual(go("## 2026-10-01\n" + li(9) + "\n" + Array.from({ length: 4 }, (_, i) => `### ${day(i)}\nx\n`).join("")), null);
  // two lists are two places: they are not added up
  assert.strictEqual(go(li(4) + "\nOther list:\n\n" + li(4)), null);
});

test("the hub's structure lines and linked entries stay in the hub", () => {
  const s = (d, t = "x") => `## ${d}\n${t}\n\n`;
  const p = go(s("2026-10-01", "a\n\nArchived sections: see [[garden-archive]].\nSplit into: [[garden-a]].") + s("2026-10-02") + s("2026-10-03") + s("2026-10-04"));
  assert.strictEqual(p.entries[0].text, "## 2026-10-01\na");
  assert.match(p.kept, /Archived sections: see \[\[garden-archive\]\]\.\nSplit into: \[\[garden-a\]\]\./);
  assert.deepStrictEqual(dates(go(s("2026-10-01") + s("2026-10-02 pump") + s("2026-10-03") + s("2026-10-04"), { pins: new Set(["20261002pump"]) })), ["2026-10-01"]);
  assert.deepStrictEqual(dates(go(Array.from({ length: 8 }, (_, i) => `- ${day(i)} x${i === 1 ? " ^keep" : ""}\n`).join(""), { pins: new Set(["^keep"]) })), [day(0), day(2)]);
});

test("a log keeps the hub's order, under the heading the entries had", () => {
  let b = "";
  for (const d of ["01", "02", "03"]) b = roll.insertEntry(b, { kind: "bullet", path: ["## Journal"], newestFirst: false, text: "- 2026-10-" + d });
  assert.strictEqual(b, "## Journal\n\n- 2026-10-01\n- 2026-10-02\n- 2026-10-03\n");
  b = "\nUp: [[h]] — x.\n";
  for (const d of ["01", "02", "03"]) b = roll.insertEntry(b, { kind: "section", path: [], level: 2, newestFirst: true, text: "## 2026-10-" + d + "\nt" });
  assert.strictEqual(b, "\nUp: [[h]] — x.\n\n## 2026-10-03\nt\n\n## 2026-10-02\nt\n\n## 2026-10-01\nt\n");
});

// ---- the worker ----

const entry = (i, words = 100) => `## ${day(i)} — entry ${i}\n${("w" + i + " ").repeat(words).trim()}\n`;
function setup(extra = {}, hubBody = "") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-journal-"));
  const notes = {
    "memory/MEMORY.md": FM() + "## Home\n- [[garden]] — g\n",
    "memory/garden.md": FM() + "Garden.\n\n" + (hubBody || [0, 1, 2, 3, 4, 5].map((i) => entry(i)).join("\n")) + "\n## Parts\n- [[garden-tools]] — tools\n",
    "memory/garden-tools.md": FM("part_of: garden\n") + "Up: [[garden]] — tools.\n\nSpade.\n",
    ...extra,
  };
  for (const [rel, text] of Object.entries(notes)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
  const srv = createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false });
  const all = () => srv.store.notes().map((n) => engine.splitFM(fs.readFileSync(path.join(root, n.rel), "utf8")).body);
  const read = (s) => fs.readFileSync(path.join(root, "memory", s + ".md"), "utf8");
  const make = (cfg = {}, more = {}) => auto.createAutoSplitWorker({ store: srv.store, writer: srv.writer, config: { enabled: true, journal: true, thresholdTokens: 400, idleMinutes: 0, ...cfg }, env: {}, now: () => NOW, aiRun: async () => { throw new Error("no AI call expected"); }, ...more });
  const drain = async (w) => { await w.runScan(); for (let i = 0; i < 20 && w.pendingCount(); i++) await w.tick(); };
  return { root, srv, all, read, make, drain, has: (s) => fs.existsSync(path.join(root, "memory", s + ".md")), cleanup: () => { srv.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

test("worker: old entries move to <hub>-log without any AI provider; nothing lost, the star stays whole, a second run changes nothing", async () => {
  const k = setup();
  try {
    const before = bag(...k.all()), w = k.make();
    await k.drain(w);
    const logs = ["garden-log", "garden-log-2"].filter(k.has);
    assert.ok(logs.length);
    assert.deepStrictEqual(lost(before, bag(...k.all())), []);
    const moved = logs.map(k.read).join("\n");
    let pos = 0;
    for (const i of [0, 1, 2, 3]) { const at = moved.indexOf(entry(i).trim(), pos); assert.ok(at >= pos, "entry " + i + " whole and in order"); pos = at + 1; }
    const hub = k.read("garden");
    for (const i of [4, 5]) assert.ok(hub.includes(entry(i).trim()), "the last two stay");
    assert.match(hub, /- \[\[garden-tools\]\] — tools\n- \[\[garden-log\]\] — older dated entries: 2026-10-01 — entry 0; 2026-10-02 — entry 1/, "the line names what moved");
    assert.match(k.read("garden-log"), /^part_of: garden$/m);
    assert.deepStrictEqual(star.audit({ notes: star.recordsFrom(k.srv.store.notes()), indexId: "memory" }).filter((i) => /^R/.test(i.rule)), []);
    assert.ok(w.recentEvents().some((e) => e.kind === "journal" && /4 dated entries moved to garden-log/.test(e.detail)));
    const snap = JSON.stringify(k.all());
    await k.drain(w); await k.drain(k.make());
    assert.strictEqual(JSON.stringify(k.all()), snap);
  } finally { k.cleanup(); }
});

test("worker: the log is filled, then a new one is opened; a note that only has the name is never written to", async () => {
  const mine = FM() + "My own note about logs (firewood).\n";
  const k = setup({ "memory/garden-log.md": mine });
  try {
    const w = k.make(), abs = path.join(k.root, "memory/garden.md");
    const before = bag(...k.all());
    await k.drain(w);
    for (let i = 6; i < 20; i++) {
      const t = fs.readFileSync(abs, "utf8").replace("\n## Parts", "\n" + entry(i) + "\n## Parts");
      fs.writeFileSync(abs, t); k.srv.store.refreshNote("memory/garden.md");
      for (const [l, c] of bag(entry(i))) before.set(l, (before.get(l) || 0) + c);
      await k.drain(w);
    }
    assert.strictEqual(k.read("garden-log"), mine);
    assert.deepStrictEqual(lost(before, bag(...k.all())), []);
    const logs = k.srv.store.notes().filter((n) => /-log-\d+$/.test(n.slug));
    assert.ok(logs.length >= 3);
    for (const n of logs) assert.ok(engine.estimateTokens(n.size) <= 400, n.slug + " stays under the threshold");
    const hub = k.read("garden");
    for (let i = 0; i < 20; i++) assert.strictEqual(hub.includes(entry(i).trim()), i >= 18, "entry " + i);
    for (const n of logs) assert.match(hub, new RegExp(`^- \\[\\[${n.slug}\\]\\] — older dated entries: 2026-10-`, "m"));
  } finally { k.cleanup(); }
});

test("worker: off switch, opt-out, not a hub, quiet period", async () => {
  assert.strictEqual(auto.autoSplitSettings({ enabled: true }).journal, false, "off by default, auto-split on or not");
  assert.strictEqual(auto.autoSplitSettings({ journal: true }).journal, true);
  assert.strictEqual(auto.autoSplitSettings({}, { MEMGLOW_AUTO_SPLIT_JOURNAL: "1" }).journal, true);
  assert.strictEqual(auto.autoSplitSettings({ journal: true }, { MEMGLOW_AUTO_SPLIT_JOURNAL: "0" }).journal, false);
  const cases = [
    [setup(), { journal: undefined }, {}],
    [setup(), { thresholdTokens: 900 }, {}], // over 60% of the threshold, not over it
    [setup({ "memory/garden-tools.md": FM() + "Not a part of anything.\n" }), {}, {}],
    [setup(), { idleMinutes: 30 }, { now: () => Date.now() }],
  ];
  cases[2][0].srv.store.refreshNote("memory/garden.md");
  for (const [k, cfg, more] of cases) {
    try { const snap = JSON.stringify(k.all()); await k.drain(k.make(cfg, more)); assert.strictEqual(JSON.stringify(k.all()), snap, JSON.stringify(cfg)); assert.ok(!k.has("garden-log")); } finally { k.cleanup(); }
  }
  const k = setup();
  try {
    fs.writeFileSync(path.join(k.root, "memory/garden.md"), k.read("garden").replace("theme: home", "theme: home\nmemglow_split: false")); k.srv.store.refreshNote("memory/garden.md");
    await k.drain(k.make()); assert.ok(!k.has("garden-log"));
  } finally { k.cleanup(); }
});

test("worker: a note asks for the step itself, or refuses it; reference, feedback and user notes must ask", async () => {
  const run = async (rel, fm, cfg) => {
    const k = setup();
    try {
      const text = k.read("garden").replace("theme: home", "theme: home" + fm), abs = path.join(k.root, rel);
      fs.rmSync(path.join(k.root, "memory/garden.md")); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text);
      const tools = path.join(k.root, "memory/garden-tools.md"), id = path.basename(rel, ".md");
      fs.writeFileSync(tools, fs.readFileSync(tools, "utf8").replace(/garden\b(?!-)/g, id));
      for (const r of ["memory/garden.md", rel, "memory/garden-tools.md"]) k.srv.store.refreshNote(r);
      await k.drain(k.make(cfg));
      return k.srv.store.notes().some((n) => n.slug === id + "-log");
    } finally { k.cleanup(); }
  };
  const off = { journal: false }, on = { journal: true };
  assert.strictEqual(await run("memory/garden.md", "", off), false);
  assert.strictEqual(await run("memory/garden.md", "\nmemglow_journal: true", off), true);
  assert.strictEqual(await run("memory/garden.md", "", on), true);
  assert.strictEqual(await run("memory/garden.md", "\nmemglow_journal: false", on), false);
  assert.strictEqual(await run("memory/reference/garden.md", "", on), false);
  assert.strictEqual(await run("memory/garden.md", "\ntype: feedback", on), false);
  assert.strictEqual(await run("memory/garden.md", "\nmetadata:\n  type: user", on), false);
  assert.strictEqual(await run("memory/user-garden.md", "", on), false);
  assert.strictEqual(await run("memory/reference/garden.md", "\nmemglow_journal: true", off), true);
  assert.strictEqual(await run("memory/garden.md", "\nmemglow_journal: true\nmemglow_split: false", on), false);
});

test("worker: a note without parts can ask for the step; a part cannot get a log of its own that way", async () => {
  for (const [fm, made] of [["memglow_journal: true\n", true], ["memglow_journal: true\npart_of: MEMORY\n", false]]) {
    const k = setup({ "memory/garden-tools.md": FM() + "Not a part of anything.\n", "memory/garden.md": FM(fm) + "Garden.\n\n" + [0, 1, 2, 3, 4, 5].map((i) => entry(i)).join("\n") });
    try {
      const before = bag(...k.all());
      await k.drain(k.make({ journal: false }));
      assert.strictEqual(k.has("garden-log"), made);
      assert.deepStrictEqual(lost(before, bag(...k.all())), []);
      if (made) assert.match(k.read("garden"), /## Parts\n- \[\[garden-log\]\]/);
    } finally { k.cleanup(); }
  }
});

test("worker: an entry another note links to by heading stays, and the link still finds it", async () => {
  const k = setup({ "memory/shed.md": FM() + "See [[garden#" + day(1) + " — entry 1]] and [entry two](garden.md#" + day(2) + "--entry-2).\n" });
  try {
    await k.drain(k.make());
    const hub = k.read("garden"), log = k.read("garden-log");
    for (const i of [1, 2]) { assert.ok(hub.includes(entry(i).trim())); assert.ok(!log.includes(entry(i).trim())); }
    for (const i of [0, 3]) assert.ok(log.includes(entry(i).trim()));
  } finally { k.cleanup(); }
});

test("worker: a note edited meanwhile is left alone, and a failed write leaves everything as it was", async () => {
  const k = setup();
  try {
    const j = journalFor({ store: k.srv.store, writer: k.srv.writer }), commit = j.commit;
    const abs = path.join(k.root, "memory/garden.md");
    j.commit = (c) => { fs.appendFileSync(abs, "\nA late line.\n"); return commit(c); };
    const w = k.make();
    await w.runScan(); await w.tick();
    j.commit = commit;
    assert.ok(k.read("garden").endsWith("\nA late line.\n")); assert.ok(k.read("garden").includes(entry(0).trim())); assert.ok(!k.has("garden-log"));
    assert.ok(w.recentEvents().some((e) => e.kind === "journal-skipped"));
    const write = k.srv.writer.writeAtomic; let n = 0;
    k.srv.writer.writeAtomic = (...a) => { if (++n === 2) return Promise.reject(new Error("disk full")); return write(...a); };
    const snap = JSON.stringify(k.all());
    await w.runScan(); await w.tick();
    k.srv.writer.writeAtomic = write;
    assert.ok(n >= 2, "the log was written, then the hub failed");
    assert.strictEqual(JSON.stringify(k.all()), snap); assert.ok(!k.has("garden-log"));
    await w.runScan(); await w.tick();
    assert.ok(!k.has("garden-log"), "backed off for a day");
  } finally { k.cleanup(); }
});

test("any mix of lines: kept and moved lines are the note's own, in order, none missing", () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const bits = ["# T", "## Journal", "## Parts", "- [[x]] — x", "- undated", "text", "", "", "  indented", "    deep", "```", "~~~", "> quote", "---", "| a | b |", "1. one", "Split into: [[y]].", "Archived sections: see [[z]].", "\tTab", " one space", "* **2026-10-02** b", "Title\n---", "### Log", "## Pump", "#### Log"];
  let rolled = 0;
  for (let n = 0; n < 6000; n++) {
    const lines = [];
    for (let i = 0; i < 6 + rnd(30); i++) lines.push(...(rnd(2) ? [bits[rnd(bits.length)]] : [`${["-", "-", "-", "##", "###", "+", "####"][rnd(7)]} ${day(rnd(60) - 40)} e${i}`]));
    const body = lines.join("\n");
    const p = go(body);
    if (!p) continue;
    rolled++;
    const src = body.split("\n").filter((l) => l.trim()), kept = p.kept.split("\n").filter((l) => l.trim());
    let i = 0;
    for (const l of src) if (i < kept.length && kept[i] === l) i++;
    assert.strictEqual(i, kept.length, "kept lines keep their order:\n" + body);
    const current = rnd(2) ? { slug: "h-log", body: "\nUp: [[h]] — x.\n\n## Journal\n\n- 2026-09-01 old\n\n### 2026-09-02 old\n#### Journal\nx\n" } : null;
    const r = roll.buildRoll({ hubBody: body, plan: p, current, maxTokens: 40 + rnd(200), newLog: () => ({ slug: "h-log-n", isNew: true }) }); // checks its own result, too
    assert.deepStrictEqual(lost(bag(body), bag(r.hubBody, ...r.logs.map((l) => l.body))), []);
    for (const e of p.entries) assert.ok(r.logs.some((l) => l.body.includes(e.text)));
  }
  assert.ok(rolled > 200, String(rolled));
});
