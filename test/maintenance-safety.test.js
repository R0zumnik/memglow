"use strict";
// 0.7.13 — what automatic maintenance must never do to a note, one test per defect an independent
// review found (all the notes are invented). The matrix of crashes is in maintenance-crash.test.js.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const auto = require("../lib/auto-split");
const archive = require("../lib/auto-archive");
const engine = require("../lib/split-engine");
const { journalFor } = require("../lib/write-journal");

const NOW = Date.parse("2026-12-23T12:00:00Z");
const FM = (x = "") => "---\ntitle: t\ntheme: home\n" + x + "---\n\n";
const pad = (n = 25) => "green leaves ".repeat(n).trim();
const day = (i) => "2026-10-" + String(i).padStart(2, "0");
const entry = (i, n = 20) => `## ${day(i)} entry ${i}\nUNIQUE-${i} ${pad(n)}\n\n`;
const missing = (text, ids) => ids.filter((i) => !new RegExp(`UNIQUE-${i}\\b`).test(text));

function setup(hub, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-safe-"));
  const notes = { "memory/MEMORY.md": FM() + "## Home\n- [[garden]] — g\n", "memory/garden.md": FM() + hub, "memory/garden-tools.md": FM("part_of: garden\n") + "Up: [[garden]] — tools.\n\nSpade.\n", ...extra };
  for (const [r, t] of Object.entries(notes)) { fs.mkdirSync(path.dirname(path.join(root, r)), { recursive: true }); fs.writeFileSync(path.join(root, r), t); }
  const k = { root, abs: (s) => path.join(root, "memory", s + ".md"), jdir: path.join(root, ".memglow-journal") };
  const open = () => { k.srv = createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false }); };
  open();
  k.read = (s) => fs.readFileSync(k.abs(s), "utf8");
  k.has = (s) => fs.existsSync(k.abs(s));
  k.edit = (s, fn) => { fs.writeFileSync(k.abs(s), fn(k.read(s))); k.srv.store.refreshNote("memory/" + s + ".md"); };
  k.live = () => fs.readdirSync(path.join(root, "memory")).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(root, "memory", f), "utf8")).join("\n");
  k.trash = () => { const walk = (p) => (fs.existsSync(p) ? fs.readdirSync(p, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(p, x.name)) : [fs.readFileSync(path.join(p, x.name), "utf8")])) : []); return walk(path.join(root, ".trash")).join("\n"); };
  k.intents = () => (fs.existsSync(k.jdir) ? fs.readdirSync(k.jdir) : []);
  k.worker = (cfg = {}, more = {}) => auto.createAutoSplitWorker({ store: k.srv.store, writer: k.srv.writer, config: { enabled: true, journal: true, thresholdTokens: 400, idleMinutes: 0, ...cfg }, env: {}, now: () => NOW, aiRun: async () => ({ ok: false, error: "no AI" }), ...more });
  k.drain = async (w) => { await w.runScan(); for (let i = 0; i < 20 && w.pendingCount(); i++) await w.tick(); };
  k.restart = async () => { k.srv.close(); open(); await k.srv.ready; return k.srv.recovery(); };
  k.done = () => { k.srv.close(); fs.rmSync(root, { recursive: true, force: true }); };
  return k;
}
/** Runs `fn` while one function of fs.promises is replaced (the write journal calls it by name). */
async function withFs(name, make, fn) {
  const real = fs.promises[name];
  fs.promises[name] = make(real);
  try { return await fn(); } finally { fs.promises[name] = real; }
}
const eio = () => Object.assign(new Error("EIO"), { code: "EIO" });
const P = (...s) => ({ parts: s.map((x, i) => ({ slug: "p" + i, description: "d" + i, sections: [x] })) });
const split = (k, plan) => engine.splitNote({ store: k.srv.store, writer: k.srv.writer, project: "main", identifier: "garden", plan, now: NOW });

// ---- D1: recovery ----

for (const existing of [false, true]) {
  test(`D1: stopped after the hub was cut, the hub edited, restarted: no entry is lost (${existing ? "a log that existed" : "a new log"})`, async () => {
    const k = setup("Garden.\n\n" + [1, 2, 3, 4, 5, 6].map((i) => entry(i)).join(""));
    try {
      const ids = existing ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4, 5, 6];
      if (existing) { await k.drain(k.worker()); k.edit("garden", (t) => t.replace("## Parts", [7, 8, 9].map((i) => entry(i)).join("") + "## Parts")); }
      // What a process killed just before the intent file goes leaves on disk.
      const snap = {};
      await withFs("unlink", (real) => async (p) => { if (String(p).startsWith(k.jdir)) for (const f of k.intents()) snap[f.replace(/\.committed$/, ".json")] = fs.readFileSync(path.join(k.jdir, f), "utf8"); return real(p); }, async () => { const w = k.worker(); await w.runScan(); await w.tick(); });
      assert.strictEqual(Object.keys(snap).length, 1);
      fs.writeFileSync(path.join(k.jdir, Object.keys(snap)[0]), Object.values(snap)[0]);
      fs.appendFileSync(k.abs("garden"), "\nThe owner adds a line.\n");
      const out = await k.restart();
      assert.deepStrictEqual(missing(k.live(), ids), []);
      assert.ok(k.read("garden").includes("The owner adds a line."));
      assert.deepStrictEqual(out.map((o) => o.outcome), ["kept"]);
      assert.match(out[0].detail, /garden\.md changed since.*kept, because some lines are nowhere else/);
      assert.ok(k.intents().some((f) => f.endsWith(".resolved")) && !k.intents().some((f) => f.endsWith(".json")), "the record is kept, and settled once");
    } finally { k.done(); }
  });
}

test("D1: an intent file that cannot be removed is marked complete, tried again, and blocks its notes until then", async () => {
  const k = setup("Garden.\n\n" + [1, 2, 3, 4, 5, 6].map((i) => entry(i)).join(""));
  try {
    const j = journalFor({ store: k.srv.store, writer: k.srv.writer });
    let tries = 0;
    const step = (t) => ({ op: "test", steps: [{ rel: "memory/garden.md", before: k.read("garden"), after: k.read("garden") + t }] });
    await withFs("unlink", (real) => async (p) => { if (String(p).startsWith(k.jdir)) { tries++; throw eio(); } return real(p); }, async () => {
      const w = k.worker(); await w.runScan(); await w.tick();
      assert.ok(tries >= 3, "tried again");
      assert.deepStrictEqual(k.intents().map((f) => path.extname(f)), [".committed"]);
      assert.strictEqual(j.blocked(["memory/garden.md"]), "memory/garden.md");
      assert.strictEqual(j.blocked(["memory/garden-tools.md"]), null);
      await assert.rejects(j.commit(step("no\n")), (e) => e.stale && e.code === "BLOCKED");
      fs.appendFileSync(k.abs("garden"), "\nThe owner adds a line.\n");
      k.srv.store.refreshNote("memory/garden.md");
    });
    const cut = k.read("garden");
    const out = await k.restart();
    assert.deepStrictEqual(out.map((o) => o.outcome), ["completed"], "the mark is enough: nothing is undone");
    assert.strictEqual(k.read("garden"), cut);
    assert.deepStrictEqual(missing(k.live(), [1, 2, 3, 4, 5, 6]), []);
    assert.deepStrictEqual(k.intents(), []);
    await journalFor({ store: k.srv.store, writer: k.srv.writer }).commit(step("yes\n"));
  } finally { k.done(); }
});

test("D1: neither marked nor removed: the next change to those notes waits, and goes through once the disk is back", async () => {
  const k = setup("x\n");
  try {
    const j = journalFor({ store: k.srv.store, writer: k.srv.writer });
    const change = (n) => j.commit({ op: "test", steps: [{ rel: `memory/new${n}.md`, before: null, after: n + "\n" }, { rel: "memory/garden.md", before: k.read("garden"), after: k.read("garden") + n + "\n" }] });
    const inJ = (real) => async (p, ...a) => { if (String(p).startsWith(k.jdir) && /\.(json|committed)$/.test(p)) throw eio(); return real(p, ...a); };
    await withFs("unlink", inJ, () => withFs("rename", inJ, async () => {
      await change(1);
      await assert.rejects(change(2), (e) => e.code === "BLOCKED");
      assert.ok(!k.has("new2"));
    }));
    await change(3);
    assert.deepStrictEqual(k.intents(), []);
    assert.ok(k.read("garden").endsWith("1\n3\n"));
    // Edited since: the next try knows the change was complete, and takes nothing back.
    await withFs("unlink", inJ, () => withFs("rename", inJ, () => change(4)));
    fs.writeFileSync(k.abs("garden"), "The owner's text.\n");
    assert.deepStrictEqual((await j.retry()).map((o) => o.outcome), ["completed"]);
    assert.strictEqual(k.read("garden"), "The owner's text.\n");
    assert.ok(k.has("new4"));
  } finally { k.done(); }
});

test("D1: a file that received lines and is gone while the other one was cut is written again", async () => {
  const k = setup("Garden.\n\n" + [1, 2, 3, 4, 5, 6].map((i) => entry(i)).join(""));
  try {
    let rec = null;
    await withFs("unlink", (real) => async (p) => { if (String(p).startsWith(k.jdir)) rec = fs.readFileSync(p, "utf8"); return real(p); }, async () => { const w = k.worker(); await w.runScan(); await w.tick(); });
    fs.writeFileSync(path.join(k.jdir, "1-aaaaaaaa.json"), rec);
    fs.unlinkSync(k.abs("garden-log")); // a power cut without fsync
    assert.deepStrictEqual((await k.restart()).map((o) => o.outcome), ["rolled-forward"]);
    assert.deepStrictEqual(missing(k.live(), [1, 2, 3, 4, 5, 6]), []);
  } finally { k.done(); }
});

// ---- D2: an error after the rename ----

test("D2: an error after the hub is on disk: the hub gets its text back before the logs go, and nothing is deleted", async () => {
  const k = setup("Garden.\n\n" + [1, 2, 3, 4, 5, 6].map((i) => entry(i)).join(""));
  try {
    const before = k.read("garden"), real = k.srv.store.noteWritten;
    k.srv.store.noteWritten = (rel, ...a) => { if (rel === "memory/garden.md") throw new Error("injected"); return real(rel, ...a); };
    const unlinked = [];
    const w = k.worker();
    await withFs("unlink", (u) => async (p) => { if (/memory\/garden[^/]*\.md$/.test(p)) unlinked.push(p); return u(p); }, async () => { await w.runScan(); await w.tick(); });
    assert.deepStrictEqual(missing(k.live(), [1, 2, 3, 4, 5, 6]), []);
    assert.strictEqual(k.read("garden"), before);
    assert.ok(!k.has("garden-log"));
    assert.deepStrictEqual(missing(k.trash(), [1, 2, 3, 4]), [], "the log is in the trash");
    assert.match(k.trash(), /\[\[garden-log\]\]/, "so is the text of the hub that was replaced");
    assert.ok(k.intents().every((f) => f.endsWith(".resolved")) && k.intents().length === 1);
    assert.ok(w.recentEvents().some((e) => e.kind === "journal-failed"));
  } finally { k.done(); }
});

test("D2: the hub cannot get its text back: the logs stay", async () => {
  const k = setup("Garden.\n\n" + [1, 2, 3, 4, 5, 6].map((i) => entry(i)).join(""));
  try {
    const real = k.srv.store.noteWritten, write = k.srv.writer.writeAtomic;
    let cut = false;
    k.srv.store.noteWritten = (rel, ...a) => { if (rel === "memory/garden.md") { cut = true; throw new Error("injected"); } return real(rel, ...a); };
    k.srv.writer.writeAtomic = (...a) => (cut ? Promise.reject(eio()) : write(...a));
    const w = k.worker(); await w.runScan(); await w.tick();
    assert.ok(cut);
    assert.deepStrictEqual(missing(k.live(), [1, 2, 3, 4, 5, 6]), []);
    assert.ok(k.intents().some((f) => f.endsWith(".json")), "left for the next start");
    await k.restart();
    assert.deepStrictEqual(missing(k.live(), [1, 2, 3, 4, 5, 6]), []);
  } finally { k.done(); }
});

// ---- D4: the subject of an entry ----

test("D4: two lists under the same sub-heading keep their own subject in the log", async () => {
  const list = (x) => [1, 2, 3, 4, 5, 6, 7].map((i) => `- ${day(i)} replaced the filter ${x}${i} ${pad(12)}`).join("\n");
  const k = setup(`Garden.\n\n## Pump\n### Log\n${list("P")}\n\n## Boiler\n### Log\n${list("B")}\n`);
  try {
    await k.drain(k.worker({ thresholdTokens: 450 }));
    const logs = ["garden-log", "garden-log-2"].filter(k.has).map((s) => k.read(s)).join("\n");
    let head = [];
    const seen = [];
    for (const l of logs.split("\n")) { const h = /^(#+) (.*)/.exec(l); if (h) head = head.slice(0, h[1].length - 2).concat(h[2]); const e = /filter ([PB])\d/.exec(l); if (e) { seen.push(e[1]); assert.strictEqual(head.join("/"), (e[1] === "P" ? "Pump" : "Boiler") + "/Log", l.slice(0, 40)); } }
    assert.ok(seen.includes("P") && seen.includes("B"));
    assert.match(k.read("garden"), /\[\[garden-log\]\] — older dated entries: 2 entries from 2026-10-01 to 2026-10-02 \((Pump|Boiler) › Log\)/);
  } finally { k.done(); }
});

// ---- D6, D10: where a note may be cut ----

test("D6, D10: a split that would break a comment, a block or a reference is refused, and nothing is written", async () => {
  const cases = {
    "a definition away from its use": ["## A\nsee [m][man]\n\n## B\ny\n\n## C\nz\n\n[man]: https://example.org\n", /\[man\] would be separated/],
    "a footnote away from its use": ["## A\nsee [^1]\n\n## B\ny\n\n## C\nz\n\n[^1]: never above 2 bar\n", /\[\^1\] would be separated/],
    "an HTML comment": ["<!-- hidden\n## A\nx\n\n## B\nb\n-->\n\n## C\nc\n", /inside a comment/],
    "an Obsidian comment": ["%%\n## A\nx\n\n## B\nb\n%%\n\n## C\nc\n", /inside a comment/],
    "<details> from one section to the next": ["## A\n<details>\nx\n\n## B\ny\n</details>\n\n## C\nz\n", /inside <details>/],
    "<pre>": ["<pre>\n## A\nx\n\n## B\ny\n</pre>\n\n## C\nz\n", /inside <pre>/],
    "a code block never closed": ["## A\nx\n\n## B\ny\n\n## C\n```\nz\n", /never closed/],
    "a line of three backticks that opens nothing": ["```x```\n\n```\n## A\nx\n## B\ny\n```\n\n```bash\nls\n```\n\n## C\nz\n", /where a code block starts|found 0 time/],
  };
  for (const [name, [body, why]] of Object.entries(cases)) {
    const k = setup(body);
    try {
      const before = k.read("garden"), r = await split(k, P("A", "B"));
      assert.strictEqual(r.ok, false, name);
      assert.match(r.errors.join("; "), why, name);
      assert.strictEqual(k.read("garden"), before); assert.ok(!k.has("garden-p0"));
      // The archive worker cuts with the same guard.
      const heads = archive.outline(body), i = heads.findIndex((h) => h.text === "A");
      if (i >= 0) assert.throws(() => archive.buildArchiveTexts({ note: { raw: before, slug: "garden" }, sectionIndices: [i], existingArchive: null, now: NOW }), why, name);
    } finally { k.done(); }
  }
  // A definition that goes with its use, and a whole comment inside one section, are fine.
  const k = setup("## A\nsee [m][man]\n\n[man]: https://example.org\n\n## B\n<!-- two\nlines -->\ny `<pre>`\n");
  try { const r = await split(k, P("A", "B")); assert.strictEqual(r.ok, true, JSON.stringify(r.errors)); } finally { k.done(); }
});

test("D6: an archived section does not take the definitions of the archive note", () => {
  const src = { raw: FM() + "## 2025-01-01 a\nsee [^1]\n\n[^1]: one\n\n## Now\nx\n", slug: "garden" }, arch = { raw: FM() + "Old [^1].\n\n[^1]: another\n", rel: "memory/garden-archive.md" };
  assert.throws(() => archive.buildArchiveTexts({ note: src, sectionIndices: [0], existingArchive: arch, now: NOW }), /already defines \[\^1\]/);
});

test("D6: an entry that uses or holds a definition stays in the hub", async () => {
  const k = setup("Garden.\n\n" + [6, 5, 4, 3, 2, 1].map((i) => entry(i).replace("UNIQUE", i === 3 ? "[the manual][man] UNIQUE" : "UNIQUE")).join("") + "[man]: https://example.org/manual\n");
  try {
    await k.drain(k.worker());
    assert.deepStrictEqual(missing(k.read("garden"), [1, 3, 5, 6]), []);
    assert.deepStrictEqual(missing(k.read("garden-log"), [2, 4]), []);
    assert.match(k.read("garden"), /\[man\]: https/);
  } finally { k.done(); }
});

test("D10: blank lines inside a code block of the hub are not touched; what the AI writes is one line", async () => {
  const code = "```\na\n\n\n\nb\n```", k = setup(`Intro\n${code}\n\n## A\nx\n\n## B\ny\n`);
  try {
    const r = await split(k, { hub_summary: "One.\n\n## Fake summary\n```\ntwo", parts: [{ slug: "a", description: "one\n## Fake\ntwo <!-- three", hook: "h\n\n# Fake", sections: ["A"] }, { slug: "b", description: "b", sections: ["B"] }] });
    assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
    assert.ok(k.read("garden").includes(code));
    assert.deepStrictEqual(k.read("garden").match(/^#+ .*$/gm), ["## Parts"]);
    assert.match(k.read("garden"), /^- \[\[garden-a\]\] — h # Fake$/m);
    assert.deepStrictEqual(k.read("garden-a").match(/^#+ .*$/gm), ["## A"]);
    assert.ok(!k.read("garden-a").includes("<!--"));
  } finally { k.done(); }
});

// ---- D7: the ids the AI answers with ----

test("D7: a heading or a code fence that looks like a secret does not shift the sections the AI names", async () => {
  const S = "token: ghp_" + "Z9".repeat(20); // no real token
  const old = `## 2025-01-05 closed incident\nincident ${pad(60)}\n\n`;
  const shapes = { "an indented heading": `  ## Access ${S}\nkeep\n\n`, "a fence, then another": `## Setup\n\`\`\`sh ${S}\necho\n\`\`\`\n\n## Between\nb\n\n\`\`\`bash\nls\n\`\`\`\n\n`, "a fence": `## Setup\n\`\`\`sh ${S}\necho\n\`\`\`\n\n`, "a setext heading": `Access ${S}\n---\nkeep\n\n` };
  for (const [name, shape] of Object.entries(shapes)) {
    const body = "Garden.\n\n" + shape + old + "## Rules\nNEVER open valve 3. " + pad(60) + "\n\n## Other\n" + pad(200) + "\n";
    const pick = (p, t) => { const m = new RegExp("\\[(S\\d+)\\] ## " + t).exec(p); assert.ok(m, name + ": " + t + " is listed"); return m[1]; };
    const seen = [];
    const k = setup(body);
    try {
      const w = archive.createArchiveWorker({ store: k.srv.store, writer: k.srv.writer, config: { enabled: true, provider: "anthropic", includeFolders: ["memory"], keepDays: 60, minTokens: 50, maxShare: 0.9, idleMinutes: 0 }, env: {}, now: () => NOW,
        aiRun: async (p) => { seen.push(p); return { ok: true, text: JSON.stringify({ sections: [pick(p, "2025-01-05")], reason: "closed" }) }; } });
      await w.scanOnce(); w.stop();
      assert.deepStrictEqual(k.read("garden-archive").match(/^ *#+ .*$/gm), ["## 2025-01-05 closed incident"], name);
    } finally { k.done(); }
    const k2 = setup(body);
    try {
      const w = k2.worker({ journal: false, provider: "openai-compatible", baseUrl: "http://127.0.0.1:9", model: "fake" }, { aiRun: async (p) => { seen.push(p); return { ok: true, text: JSON.stringify({ parts: [{ slug: "incident", description: "i", sections: [pick(p, "2025-01-05")] }, { slug: "other", description: "o", sections: [pick(p, "Other")] }] }) }; } });
      await k2.drain(w);
      assert.deepStrictEqual(k2.read("garden-incident").match(/^ *#+ .*$/gm), ["## 2025-01-05 closed incident"], name);
    } finally { k2.done(); }
    assert.ok(seen.length >= 2 && seen.every((p) => !p.includes("ghp_")), "the AI never sees it");
  }
});

test("D7: a list of sections that is not the note's own is refused", () => {
  const r = engine.moveSectionsByIndex("## A\nx\n\n## B\ny\n", [0], { expect: ["A"] });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(engine.moveSectionsByIndex("## A\nx\n\n## B\ny\n", [0], { expect: ["A", "B"] }).ok, true);
});

// ---- D8: protected notes ----

test("D8: a log its owner protected, or put in an excluded folder, is not written to", async () => {
  for (const mode of ["opt-out", "excluded"]) {
    const k = setup("Garden.\n\n## About\n" + pad(150) + "\n\n" + Array.from({ length: 8 }, (_, i) => entry(i + 1, 25)).join(""));
    try {
      const cfg = { thresholdTokens: 900, excludeFolders: ["memory/archive"] };
      await k.drain(k.worker(cfg));
      assert.ok(engine.estimateTokens(k.read("garden-log")) < 700, "there is room left in it");
      let file = k.abs("garden-log");
      if (mode === "opt-out") k.edit("garden-log", (t) => t.replace("theme: home", "theme: home\nmemglow_split: false"));
      else { fs.mkdirSync(path.join(k.root, "memory/archive")); const to = path.join(k.root, "memory/archive/garden-log.md"); fs.renameSync(file, to); file = to; for (const r of ["memory/garden-log.md", "memory/archive/garden-log.md"]) k.srv.store.refreshNote(r); }
      const before = fs.readFileSync(file, "utf8");
      k.edit("garden", (t) => t.replace("## Parts", Array.from({ length: 10 }, (_, i) => entry(i + 9, 25)).join("") + "## Parts"));
      await k.drain(k.worker(cfg));
      assert.strictEqual(fs.readFileSync(file, "utf8"), before, mode);
      assert.ok(k.has("garden-log-2"), mode + ": the next one is opened");
      assert.deepStrictEqual(missing(k.live() + before, Array.from({ length: 18 }, (_, i) => i + 1)), []);
    } finally { k.done(); }
  }
});

test("D8: so is an archive note; the AI is not even asked", async () => {
  const k = setup("## 2025-01-05 old\n" + pad(100) + "\n\n## Now\n" + pad(100) + "\n", { "memory/garden-archive.md": FM("memglow_split: false\n") + "Mine.\n" });
  try {
    const before = k.read("garden");
    let asked = 0;
    const w = archive.createArchiveWorker({ store: k.srv.store, writer: k.srv.writer, config: { enabled: true, provider: "anthropic", includeFolders: ["memory"], minTokens: 50, idleMinutes: 0 }, env: {}, now: () => NOW, aiRun: async () => { asked++; return { ok: true, text: '{"sections":["S1"]}' }; } });
    await w.scanOnce(); w.stop();
    assert.deepStrictEqual([asked, k.read("garden") === before, k.read("garden-archive").endsWith("Mine.\n")], [0, true, true]);
  } finally { k.done(); }
});

// ---- D9: entries already in the log ----

test("D9: nothing lands inside an entry moved earlier, nor under a heading that is not its own", () => {
  const roll = require("../lib/journal-roll");
  let b = "\nUp: [[h]] — x.\n";
  b = roll.insertEntry(b, { kind: "section", path: [], parent: null, level: 2, newestFirst: false, text: "## 2026-10-01 pump visit\n### Log\n- 09:00 arrived\n\n### Conclusion\npump is fine" });
  const whole = b.slice(b.indexOf("## 2026-10-01")).trim();
  b = roll.insertEntry(b, { kind: "bullet", path: ["### Log"], parent: "### Log", newestFirst: false, text: "- 2026-11-05 boiler replaced" });
  assert.ok(b.includes(whole), b);
  let c = roll.insertEntry("", { kind: "bullet", path: ["## Boiler"], parent: "## Boiler", newestFirst: false, text: "- 2026-10-01 serviced" });
  c = roll.insertEntry(c, { kind: "section", path: [], parent: null, level: 3, newestFirst: false, text: "### 2026-10-02 car sold\nx" });
  assert.ok(c.indexOf("### 2026-10-02 car sold") < c.indexOf("## Boiler"), c);
});

// ---- a second review ----

const BIG = [1, 2, 3].map((i) => `## ${["Alpha", "Beta", "Gamma"][i - 1]}\nUNIQUE-${i} ${pad(60)}\n\n`).join("");
/** A worker with a fake AI that puts the first two sections it is shown in two parts. `calls`: its prompts. */
function askingWorker(k, { cfg = {}, during = async () => {} } = {}) {
  const calls = [];
  const w = k.worker({ journal: false, provider: "openai-compatible", baseUrl: "http://127.0.0.1:9", model: "fake", ...cfg }, {
    aiRun: async (prompt) => {
      calls.push(prompt);
      await during();
      const ids = [...prompt.matchAll(/^\[(S\d+)\]/gm)].map((m) => m[1]);
      return { ok: true, text: JSON.stringify({ hub_summary: "Split.", parts: ids.slice(0, 2).map((s, i) => ({ slug: "new-" + i, description: "d" + i, sections: [s] })) }) };
    },
  });
  return { w, calls, why: () => w.status().over.blocked };
}
const snapshot = (k) => { const out = {}; const walk = (d) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) { if (x.name.startsWith(".")) continue; const p = path.join(d, x.name); if (x.isDirectory()) walk(p); else out[path.relative(k.root, p)] = fs.readFileSync(p, "utf8"); } }; walk(k.root); return out; };

const PARENTS = {
  "opted out": [{ "memory/hub.md": FM("memglow_split: false\n") + "Hub.\n\n## Parts\n- [[big]] — b\n" }, "hub", "its parent note is opted out"],
  "outside the worker's folders": [{ "docs/hub.md": FM() + "Hub.\n\n## Parts\n- [[big]] — b\n" }, "hub", "its parent note is outside the folders maintenance works in"],
  "in an excluded folder": [{ "memory/kept/hub.md": FM() + "Hub.\n\n## Parts\n- [[big]] — b\n" }, "hub", "its parent note is outside the folders maintenance works in", { excludeFolders: ["memory/kept"] }],
  "in an archive folder": [{ "memory/archive/hub.md": FM() + "Hub.\n\n## Parts\n- [[big]] — b\n" }, "hub", "its parent note is in an archive folder"],
  "the index": [{}, "MEMORY", "its parent note is the index"],
  "a comment never closed": [{ "memory/hub.md": FM() + "Hub.\n\n## Parts\n- [[big]] — b\n\n<!-- to do\n" }, "hub", "its parent note has a code block, comment or tag never closed"],
  "a code block never closed": [{ "memory/hub.md": FM() + "Hub.\n\n## Parts\n- [[big]] — b\n\n```sh\nls\n" }, "hub", "its parent note has a code block, comment or tag never closed"],
  "<details> never closed": [{ "memory/hub.md": FM() + "Hub.\n\n<details>\n\n## Parts\n- [[big]] — b\n" }, "hub", "its parent note has a code block, comment or tag never closed"],
};
for (const [name, [notes, up, why, cfg]] of Object.entries(PARENTS)) {
  test(`N1: a part is not split when its parent, which would be written to, is closed: ${name}`, async () => {
    const k = setup("Garden.\n", { ...notes, "memory/big.md": FM(`part_of: ${up}\n`) + `Up: [[${up}]] — b.\n\n` + BIG });
    try {
      const before = snapshot(k), a = askingWorker(k, { cfg });
      await k.drain(a.w);
      assert.strictEqual(a.calls.length, 0, "the AI is not asked");
      assert.deepStrictEqual(snapshot(k), before);
      assert.deepStrictEqual(a.why(), [{ note: "big", why }], "and the status line says why");
    } finally { k.done(); }
  });
}

test("N1: a part archived together with its parent is split as before", async () => {
  const k = setup("Garden.\n", { "memory/archive/hub.md": FM() + "Hub.\n\n## Parts\n- [[big]] — b\n", "memory/archive/big.md": FM("part_of: hub\n") + "Up: [[hub]] — b.\n\n" + BIG });
  try {
    const a = askingWorker(k);
    await k.drain(a.w);
    assert.strictEqual(a.calls.length, 1);
    assert.match(fs.readFileSync(path.join(k.root, "memory/archive/hub.md"), "utf8"), /\[\[big\]\] — b\n- \[\[hub-new-0\]\]/);
  } finally { k.done(); }
});

test("N1: the parent is closed while the AI is deciding: nothing is written", async () => {
  const k = setup("Garden.\n\n## Parts\n- [[big]] — b\n", { "memory/big.md": FM("part_of: garden\n") + "Up: [[garden]] — b.\n\n" + BIG });
  try {
    let before;
    const a = askingWorker(k, { during: async () => { fs.appendFileSync(k.abs("garden"), "\n<!-- half a comment\n"); before = snapshot(k); } });
    await k.drain(a.w);
    assert.strictEqual(a.calls.length, 1);
    assert.deepStrictEqual(snapshot(k), before);
    assert.match(a.w.recentEvents(0).map((e) => e.kind + " " + e.detail).join("\n"), /split-aborted .*"garden".*a comment is never closed/);
  } finally { k.done(); }
});

test("N1: a \"Parts\" heading inside a comment is not the parent's list: the new lines are where they can be seen", async () => {
  const k = setup("Garden.\n\n<!--\n## Parts\n- [[old]] — hidden\n-->\n\n## Notes\nn\n", { "memory/big.md": FM("part_of: garden\n") + "Up: [[garden]] — b.\n\n" + BIG });
  try {
    const r = await engine.splitNote({ store: k.srv.store, writer: k.srv.writer, project: "main", identifier: "big", plan: P("Alpha", "Beta"), now: NOW });
    assert.ok(r.ok, JSON.stringify(r.errors));
    assert.ok(/-->\n\n## Notes\nn\n\n## Parts\n- \[\[big-p0\]\] — d0\n- \[\[big-p1\]\] — d1\n$/.test(k.read("garden")), k.read("garden"));
  } finally { k.done(); }
});

for (const link of ["[[garden#Alpha]]", "[[garden#alpha|the first]]", "[it](garden.md#alpha)", "![[garden#^first]]"]) {
  test(`N2: a section another note links to by name stays in the note (${link})`, async () => {
    const k = setup(BIG.replace("UNIQUE-1 ", "UNIQUE-1 x ^first\n"), { "memory/shed.md": FM() + `See ${link}.\n` });
    try {
      const r = await split(k, P("Alpha", "Beta"));
      assert.ok(!r.ok);
      assert.match(r.errors.join(), /is linked to by name/);
      const a = askingWorker(k);
      await k.drain(a.w);
      assert.strictEqual(a.calls.length, 1);
      assert.ok(!/\] ## Alpha/.test(a.calls[0]) && /^\[S2\] ## Beta/m.test(a.calls[0]), "not offered; the others keep their number");
      assert.match(k.read("garden"), /^## Alpha$/m);
      assert.ok(!/^## (Beta|Gamma)$/m.test(k.read("garden")), "the others were moved");
      assert.deepStrictEqual(missing(k.live(), [1, 2, 3]), []);
    } finally { k.done(); }
  });
}

test("N2, N6: when every section is linked to, the AI is not asked, and the status line says why", async () => {
  const k = setup(BIG, { "memory/shed.md": FM() + "[[garden#Alpha]], [[garden#Beta]]\n" });
  try {
    const a = askingWorker(k);
    await k.drain(a.w);
    assert.strictEqual(a.calls.length, 0);
    assert.deepStrictEqual(a.why(), [{ note: "garden", why: "its sections are linked to by their heading" }]);
  } finally { k.done(); }
});

test("N2: nor is a linked section archived; without the link, it is", async () => {
  const old = `## 2025-01-05 closed\nUNIQUE-1 ${pad(40)}\n\n## Rules\n${pad(80)}\n`;
  for (const link of ["[[garden#2025-01-05 closed]]", "[x](garden.md#2025-01-05-closed)", ""]) {
    const k = setup(old, { "memory/shed.md": FM() + `See ${link}.\n` });
    try {
      let calls = 0;
      const w = archive.createArchiveWorker({ store: k.srv.store, writer: k.srv.writer, config: { enabled: true, provider: "anthropic", includeFolders: ["memory"], minTokens: 10, idleMinutes: 0 }, env: {}, now: () => NOW, aiRun: async () => { calls++; return { ok: true, text: '{"sections":["S1"],"reason":"closed"}' }; } });
      assert.strictEqual((await w.scanOnce()).length, link ? 0 : 1);
      assert.strictEqual(calls, link ? 0 : 1);
      const note = k.srv.store.resolve("garden");
      if (link) assert.throws(() => archive.buildArchiveTexts({ note, sectionIndices: [0], existingArchive: null, now: NOW, pins: new Set(["20250105closed"]) }), /is linked to by name/);
      w.stop();
    } finally { k.done(); }
  }
});

/** Two notes and an intent file for a change of both, stopped after `written` of its steps. */
function interrupted(k, { written = 1, change = {}, name = "1-a" } = {}) {
  const { sha } = require("../lib/write-journal");
  const before = k.read("garden"), after = FM() + "Cut.\n", part = FM() + before.split("---\n\n")[1];
  const rec = { version: 1, id: name, op: "test", note: "garden", t: NOW, root: k.root, steps: [
    { rel: "memory/part.md", kind: "create", beforeSha: null, afterSha: sha(part), before: null, after: part },
    { rel: "memory/garden.md", kind: "replace", beforeSha: sha(before), afterSha: sha(after), before, after }], ...change };
  if (written > 0) fs.writeFileSync(k.abs("part"), part);
  if (written > 1) fs.writeFileSync(k.abs("garden"), after);
  fs.mkdirSync(k.jdir, { recursive: true });
  const file = path.join(k.jdir, name + ".json");
  fs.writeFileSync(file, JSON.stringify(rec));
  const old = new Date(Date.now() - 3600000); fs.utimesSync(file, old, old);
  return { file, rec };
}
const kinds = (k) => journalFor({ store: k.srv.store, writer: k.srv.writer }).recentEvents(0).map((e) => e.kind);

test("N3: a disk error on an intent file is not a damaged file: it stays, blocks maintenance, and is tried again", async () => {
  const k = setup(BIG);
  try {
    const { file } = interrupted(k);
    const j = journalFor({ store: k.srv.store, writer: k.srv.writer });
    const sync = fs.readFileSync;
    fs.readFileSync = (p, ...a) => { if (p === file) throw eio(); return sync(p, ...a); };
    try {
      await withFs("readFile", (real) => async (p, ...a) => { if (p === file) throw eio(); return real(p, ...a); }, async () => {
        assert.deepStrictEqual((await j.recover()).map((o) => o.outcome), ["failed"]);
        assert.deepStrictEqual((await j.recover()).map((o) => o.outcome), ["failed"]);
        assert.deepStrictEqual(k.intents(), ["1-a.json"], "neither renamed nor removed");
        assert.ok(j.blocked(["memory/shed.md"]), "it could be about any note");
      });
    } finally { fs.readFileSync = sync; }
    assert.deepStrictEqual(kinds(k), ["recovery-failed"], "said once");
    assert.deepStrictEqual((await j.recover()).map((o) => o.outcome), ["rolled-forward"]);
    assert.deepStrictEqual(missing(k.live(), [1, 2, 3]), []);
  } finally { k.done(); }
});

test("N4: an unsettled change is tried again at the next scan of any worker, not only at the next start", async () => {
  const scans = {
    split: (k) => k.worker().runScan(),
    archive: (k) => archive.createArchiveWorker({ store: k.srv.store, writer: k.srv.writer, config: { enabled: true, provider: "anthropic", includeFolders: ["memory"] }, env: {}, now: () => NOW, aiRun: async () => ({ ok: false, error: "no AI" }) }).scanOnce(),
    structure: (k) => require("../lib/star-audit").createStructureWorker({ store: k.srv.store, writer: k.srv.writer, config: { enabled: true }, env: {}, now: () => NOW }).scanOnce(),
  };
  for (const [name, scan] of Object.entries(scans)) {
    const k = setup(BIG);
    try {
      const { file } = interrupted(k);
      fs.utimesSync(file, new Date(), new Date());
      await scan(k);
      assert.deepStrictEqual(k.intents(), ["1-a.json"], name + ": a file written just now may be another process's change under way");
      const old = new Date(Date.now() - 3600000); fs.utimesSync(file, old, old);
      await scan(k);
      assert.deepStrictEqual(k.intents(), [], name);
      assert.ok(k.read("garden").includes("Cut."), name);
      assert.deepStrictEqual(missing(k.live(), [1, 2, 3]), [], name);
    } finally { k.done(); }
  }
});

test("N4: a change this process could not undo itself does not wait: the next scan settles it", async () => {
  const k = setup(BIG);
  try {
    const before = k.read("garden");
    await withFs("rename", (real) => async (a, b) => { if (String(b) === k.abs("garden")) throw eio(); return real(a, b); }, () => withFs("mkdir", (real) => async (p, ...a) => { if (String(p).includes(".trash")) throw eio(); return real(p, ...a); }, async () => {
      const r = await split(k, P("Alpha", "Beta"));
      assert.ok(!r.ok);
    }));
    assert.deepStrictEqual(k.intents().map((f) => path.extname(f)), [".json"]);
    await k.worker().runScan();
    assert.deepStrictEqual(k.intents().filter((f) => f.endsWith(".json")), []);
    assert.notStrictEqual(k.read("garden"), before, "completed");
    assert.deepStrictEqual(missing(k.live(), [1, 2, 3]), []);
  } finally { k.done(); }
});

test("N4: the same notes folder by another path is the same; another folder's change is left, and said once", async () => {
  const k = setup(BIG);
  const link = k.root + "-link";
  try {
    fs.symlinkSync(k.root, link);
    interrupted(k, { change: { root: link } });
    const j = journalFor({ store: k.srv.store, writer: k.srv.writer });
    assert.strictEqual(j.blocked(["memory/garden.md"]), "memory/garden.md");
    assert.deepStrictEqual((await j.recover()).map((o) => o.outcome), ["rolled-forward"]);
    interrupted(k, { change: { root: path.join(os.tmpdir(), "memglow-elsewhere") }, name: "2-b", written: 0 });
    const before = k.live();
    assert.deepStrictEqual((await j.recover()).map((o) => o.outcome), ["other-root"]);
    await j.retry();
    assert.strictEqual(k.live(), before);
    assert.strictEqual(j.blocked(["memory/garden.md"]), null);
    assert.strictEqual(kinds(k).filter((x) => x === "recovery-skipped").length, 1);
  } finally { fs.rmSync(link, { force: true }); k.done(); }
});

test("N5: the \"Split into:\" line added to an old split part is the only thing that changes", async () => {
  const eol = (t) => t.replace(/\n/g, "\r\n");
  const CASES = {
    "blank lines after the head": "---\ntitle: old-part\npart_of: garden\n---\n\n\n\nUp: [[garden]] — t.\n\nThis was split.\n\n\n## Later\ntext  \n",
    "no blank line after the head": "---\ntitle: old-part\npart_of: garden\n---\nUp: [[garden]] — t.\n## Later\ntext\n",
    "CRLF": eol("---\ntitle: old-part\npart_of: garden\n---\n\nUp: [[garden]] — t.\n\n\n## Later\ntext\n"),
    "CRLF, no final line end": eol("---\ntitle: old-part\npart_of: garden\n---\n\nUp: [[garden]] — t."),
    "no final line end": "---\ntitle: old-part\npart_of: garden\n---\n\nUp: [[garden]] — t.",
    "a byte-order mark": "\ufeff---\ntitle: old-part\npart_of: garden\n---\n\nUp: [[garden]] — t.\n",
  };
  for (const [name, text] of Object.entries(CASES)) {
    const k = setup("Garden.\n", { "memory/old-part.md": text, "memory/old-part-a.md": FM("part_of: garden\n") + "a\n" });
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-safe-data-"));
    try {
      fs.writeFileSync(path.join(dataDir, "auto-split-log.json"), JSON.stringify({ events: [{ t: NOW - 86400000, kind: "split", note: "old-part", detail: "1 part(s): old-part-a" }], version: 1 }));
      const w = k.worker({}, { dataDir });
      assert.strictEqual(w.recentEvents(0).length, 1, "the log was read");
      await w.runScan();
      const now = k.read("old-part"), nl = name.startsWith("CRLF") ? "\r\n" : "\n";
      assert.ok(now.includes("Split into: [[old-part-a]]."), name);
      // Taken out again, with the blank line that sets it apart, the text is the original, byte for byte.
      assert.ok([nl, nl + nl].some((a) => ["", nl, nl + nl].some((b) => now.replace(a + "Split into: [[old-part-a]]." + b, "") === text)), name + ": " + JSON.stringify(now));
      if (nl === "\r\n") assert.ok(!/(^|[^\r])\n/.test(now), name);
      w.stop();
    } finally { k.done(); fs.rmSync(dataDir, { recursive: true, force: true }); }
  }
});

test("N6: a note that no answer could cut is not asked about; the status line says why", async () => {
  const big = pad(130);
  const CASES = {
    "one section holds almost everything": [`## Alpha\n${big}\n\n## Beta\nshort\n`, "no two sections can be separated"],
    "every section uses the same note": [`## Alpha\n${big} [^1]\n\n## Beta\n${big} [^1]\n\n[^1]: the note\n`, "no two sections can be separated"],
    "a tag never closed": [`## Alpha\n${big}\n\n<details>\n\n## Beta\n${big}\n`, "a code block, comment or tag is never closed"],
    "a block across the sections": [`## Alpha\n${big}\n<details>\n\n## Beta\n${big}\n</details>\n`, "no two sections can be separated"],
  };
  for (const [name, [text, why]] of Object.entries(CASES)) {
    const k = setup(text);
    try {
      const a = askingWorker(k);
      await k.drain(a.w);
      assert.strictEqual(a.calls.length, 0, name);
      assert.deepStrictEqual(a.why(), [{ note: "garden", why }], name);
    } finally { k.done(); }
  }
});

test("N6: \"cannot be cut\" is never said of a note the engine would cut (random notes, every pair of sections)", () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const PIECES = ["text", "a [^1]", "b [man]", "[^1]: note", "[man]: http://x", "<details>", "</details>", "<!--", "-->", "%%", "```", "- item", ""];
  let no = 0, yes = 0;
  for (let t = 0; t < 1500; t++) {
    let body = rnd(2) ? "" : "intro " + t + "\n\n";
    for (let s = 0, n = 2 + rnd(3); s < n; s++) { body += "#".repeat(1 + rnd(3)) + " " + (rnd(12) ? "H" + s : "Parts") + "\n"; for (let l = 0, m = 1 + rnd(3); l < m; l++) body += PIECES[rnd(3) ? 0 : rnd(PIECES.length)] + "\n"; body += "\n"; }
    const pins = rnd(4) ? null : new Set(["h" + rnd(4)]);
    const names = engine.sectionSpans(body).map((s) => s.text);
    const cut = names.some((a, i) => names.slice(i + 1).some((b) => engine.computeSplit(body, P(a, b), { pins }).ok));
    const { code } = engine.cutOptions(body, { pins });
    if (code) { no++; assert.ok(!cut, code + "\n" + body); } else yes++;
    if (code === null && !cut) assert.ok(/intro|<details>|<!--|%%|```|\[\^1\]|\[man\]/.test(body), "a pair of single sections is only not enough when something ties lines together\n" + body);
  }
  assert.ok(no > 100 && yes > 100, `${no} / ${yes}`);
});

test("N7: leftovers of an unfinished intent go at the start; what was set aside stays, and is counted", async () => {
  const k = setup(BIG);
  try {
    fs.mkdirSync(k.jdir, { recursive: true });
    for (const f of [".5-c.tmp", "1-a.resolved", "2-b.resolved", "3-c.unreadable"]) fs.writeFileSync(path.join(k.jdir, f), "x");
    fs.mkdirSync(path.join(k.root, ".trash", "2026-12-01T00-00-00-000Z"), { recursive: true });
    await k.restart();
    assert.deepStrictEqual(k.intents(), ["1-a.resolved", "2-b.resolved", "3-c.unreadable"]);
    const { waiting, resolved, unreadable, trash } = k.srv.journal.kept();
    assert.deepStrictEqual({ waiting, resolved, unreadable, trash }, { waiting: 0, resolved: 2, unreadable: 1, trash: 1 });
    const { createHttpServer } = require("../memory-server/http");
    const http = createHttpServer({ rpc: k.srv.rpc, store: k.srv.store, readOnly: false, autoSplit: k.srv.autoSplit, structure: k.srv.structure, archive: k.srv.archive, journal: k.srv.journal });
    await new Promise((ok) => http.listen(0, "127.0.0.1", ok));
    try { const r = await (await fetch(`http://127.0.0.1:${http.address().port}/api/maintenance`)).json(); assert.deepStrictEqual(r.journal, { waiting: 0, resolved: 2, unreadable: 1, trash: 1 }); }
    finally { http.closeAllConnections && http.closeAllConnections(); await new Promise((ok) => http.close(ok)); }
    const core = k.srv.tools.call("memory_core", {}).content[0].text;
    assert.match(core, /1 damaged change file kept in the data folder/);
  } finally { k.done(); }
});

// ---- mutations no test caught ----

test("recovery counts copies: a line the note had twice is not left once", async () => {
  const k = setup("same\n\nsame\n");
  try {
    const { sha } = require("../lib/write-journal");
    const before = k.read("garden"), after = FM() + "same\n", part = FM() + "same\n";
    interrupted(k, { written: 0, change: { steps: [{ rel: "memory/part.md", kind: "create", beforeSha: null, afterSha: sha(part), before: null, after: part }, { rel: "memory/garden.md", kind: "replace", beforeSha: sha(before), afterSha: sha(after), before, after }] } });
    fs.writeFileSync(k.abs("part"), part);
    fs.writeFileSync(k.abs("garden"), after + "The owner adds a line.\n");
    assert.deepStrictEqual((await k.restart()).map((o) => o.outcome), ["kept"]);
    assert.strictEqual(k.live().split("\n").filter((l) => l === "same").length, 2);
  } finally { k.done(); }
});

test("an intent file that does not match its own checksums is set aside; no note changes", async () => {
  for (const field of ["after", "before"]) {
    const k = setup(BIG);
    try {
      const { file, rec } = interrupted(k);
      rec.steps[1][field] = rec.steps[1][field].replace("garden", "g") + "damaged\n";
      fs.writeFileSync(file, JSON.stringify(rec));
      const before = snapshot(k);
      assert.deepStrictEqual((await k.restart()).map((o) => o.outcome), ["unreadable"], field);
      assert.deepStrictEqual(snapshot(k), before, field);
      assert.deepStrictEqual(k.intents(), ["1-a.unreadable"], field);
    } finally { k.done(); }
  }
});

test("deferred fsync: each file of a change is on disk before the next one is written", async () => {
  const k = setup(BIG);
  try {
    k.srv.close();
    k.srv = createMemoryServer({ root: k.root, readOnly: false, watch: false, pollMs: 0, fsyncMode: "deferred" });
    const seen = [];
    const spy = (kind, at) => (real) => async (...a) => { const r = await real(...a); if (String(a[at]).endsWith(".md") && (kind !== "sync" || a[1] === "r")) seen.push(kind + " " + path.basename(String(a[at]))); return r; };
    await withFs("open", spy("sync", 0), () => withFs("rename", spy("write", 1), () => withFs("link", spy("write", 1), async () => { const r = await split(k, P("Alpha", "Beta")); assert.ok(r.ok, JSON.stringify(r.errors)); })));
    const files = ["garden-p0.md", "garden-p1.md", "garden.md"];
    assert.deepStrictEqual(seen.filter((x) => x.startsWith("write")), files.map((f) => "write " + f));
    for (const [i, f] of files.slice(0, 2).entries()) {
      const s = seen.indexOf("sync " + f);
      assert.ok(s > seen.indexOf("write " + f) && s < seen.indexOf("write " + files[i + 1]), seen.join(", "));
    }
  } finally { k.done(); }
});

test("an archive note that ends inside an open block gets nothing; the AI is not asked", async () => {
  for (const tail of ["<!-- to do\n", "```sh\nls\n", "<details>\n"]) {
    const k = setup(`## 2025-01-05 closed\nUNIQUE-1 ${pad(40)}\n\n## Rules\n${pad(80)}\n`, { "memory/garden-archive.md": FM("part_of: garden\n") + "Up: [[garden]] — x.\n\n" + tail });
    try {
      const before = snapshot(k);
      const store = k.srv.store;
      assert.throws(() => archive.buildArchiveTexts({ note: store.resolve("garden"), sectionIndices: [0], existingArchive: store.resolve("garden-archive"), now: NOW }), /cannot take more text: .* is never closed/);
      let calls = 0;
      const w = archive.createArchiveWorker({ store, writer: k.srv.writer, config: { enabled: true, provider: "anthropic", includeFolders: ["memory"], minTokens: 10, idleMinutes: 0 }, env: {}, now: () => NOW, aiRun: async () => { calls++; return { ok: true, text: '{"sections":["S1"],"reason":"closed"}' }; } });
      assert.deepStrictEqual(await w.scanOnce(), []);
      assert.strictEqual(calls, 0);
      assert.deepStrictEqual(snapshot(k), before);
      w.stop();
    } finally { k.done(); }
  }
});

test("a note edited while the AI is deciding is left alone, even when its file date is the same", async () => {
  const same = (k, fn) => async () => { const st = fs.statSync(k.abs("garden")); fs.writeFileSync(k.abs("garden"), fn(k.read("garden"))); fs.utimesSync(k.abs("garden"), st.atime, st.mtime); };
  const old = `## 2025-01-05 closed\nUNIQUE-1 ${pad(40)}\n\n## Rules\n${pad(80)}\n`;
  for (const what of ["split", "archive"]) {
    const k = setup(what === "split" ? BIG : old);
    try {
      const t = new Date(NOW - 86400000); fs.utimesSync(k.abs("garden"), t, t); k.srv.store.refreshNote("memory/garden.md");
      const during = same(k, (x) => x + "\nThe owner adds a line.\n");
      let events;
      if (what === "split") { const a = askingWorker(k, { during }); await k.drain(a.w); assert.strictEqual(a.calls.length, 1); events = a.w.recentEvents(0); }
      else {
        const w = archive.createArchiveWorker({ store: k.srv.store, writer: k.srv.writer, config: { enabled: true, provider: "anthropic", includeFolders: ["memory"], minTokens: 10, idleMinutes: 0 }, env: {}, now: () => NOW, aiRun: async () => { await during(); return { ok: true, text: '{"sections":["S1"],"reason":"closed"}' }; } });
        assert.deepStrictEqual(await w.scanOnce(), []); events = w.recentEvents(0); w.stop();
      }
      assert.strictEqual(fs.statSync(k.abs("garden")).mtimeMs, t.getTime(), "same date: only the text tells");
      assert.ok(events.some((e) => e.kind === what + "-aborted"), JSON.stringify(events));
      assert.ok(k.read("garden").endsWith("The owner adds a line.\n"));
      assert.deepStrictEqual(fs.readdirSync(path.join(k.root, "memory")).sort(), ["MEMORY.md", "garden-tools.md", "garden.md"]);
    } finally { k.done(); }
  }
});

test("a note, or the parent of a part, held by an unsettled change is not sent to the AI", async () => {
  for (const held of ["memory/garden.md", "memory/big.md"]) {
    const k = setup("Garden.\n\n## Parts\n- [[big]] — b\n", { "memory/big.md": FM("part_of: garden\n") + "Up: [[garden]] — b.\n\n" + BIG });
    try {
      // A step outside the notes folder is refused at every try: this change never settles.
      interrupted(k, { written: 0, change: { steps: [{ rel: held, kind: "create", beforeSha: null, afterSha: require("../lib/write-journal").sha("x"), before: null, after: "x" }, { rel: "../out.md", kind: "create", beforeSha: null, afterSha: require("../lib/write-journal").sha("x"), before: null, after: "x" }] } });
      const before = snapshot(k), a = askingWorker(k);
      await k.drain(a.w);
      assert.deepStrictEqual(k.intents(), ["1-a.json"]);
      assert.strictEqual(a.calls.length, 0, held);
      assert.deepStrictEqual(snapshot(k), before);
    } finally { k.done(); }
  }
});
