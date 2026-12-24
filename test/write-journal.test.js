"use strict";
// 0.7.1 — lib/write-journal.js: the write path of automatic maintenance (auto-split, auto-archive,
// structure fixes): compare-and-swap, the write-ahead intent file, undo on failure, recovery at
// the next start. The rule under test everywhere: no line of a note is ever lost.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const engine = require("../lib/split-engine");
const archive = require("../lib/auto-archive");
const star = require("../lib/star-audit");
const { createWriteJournal, StaleWriteError, nameProblem } = require("../lib/write-journal");

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const call = (srv, name, args, id = 1) => srv.rawRpc.handle({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, {});

/**
 * A notes folder + a data folder + a server whose disk can "die": once `fault.dead` is set, every
 * note write (the rename of writer.writeAtomic) and every unlink of the journal's own fs fail —
 * what a process sees in the instant before it is killed. `restart()` gives a fresh server on the
 * same two folders (its start runs the recovery).
 */
function makeEnv(notes, { fsyncMode = "none" } = {}) {
  const root = tmp("memglow-wj-kb-");
  const dataDir = tmp("memglow-wj-data-");
  for (const [rel, text] of Object.entries(notes)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  const fault = { dead: false, killAt: null, failOnce: null, renames: [], onRename: null };
  const writerHooks = {
    beforeRename: async (_tmp, abs) => {
      const rel = path.relative(root, abs).split(path.sep).join("/");
      if (fault.onRename) await fault.onRename(rel);
      if (fault.killAt && fault.killAt(rel)) fault.dead = true;
      if (fault.dead) throw Object.assign(new Error("EIO: the disk is gone"), { code: "EIO" });
      if (fault.failOnce && fault.failOnce(rel)) { fault.failOnce = null; throw Object.assign(new Error("EIO: one write failed"), { code: "EIO" }); }
      fault.renames.push(rel);
    },
  };
  const open = (hooks = {}) => createMemoryServer({ root, dataDir, readOnly: false, watch: false, pollMs: 0, fsyncMode, writerHooks: hooks });
  let srv = open(writerHooks);
  // The journal's own fs, dying with the disk.
  const fsp = new Proxy(fs.promises, { get: (t, k) => (k === "unlink" ? async (...a) => { if (fault.dead) throw Object.assign(new Error("EIO: the disk is gone"), { code: "EIO" }); return t.unlink(...a); } : t[k]) });
  // 0.7.13: undoing goes through the trash, never an unlink: a dead disk refuses that too.
  const writer = () => ({ ...srv.writer, trashFolder: async () => { if (fault.dead) throw Object.assign(new Error("EIO: the disk is gone"), { code: "EIO" }); return srv.writer.trashFolder(); } });
  const journal = () => createWriteJournal({ store: srv.store, writer: writer(), dir: dataDir, fsp });
  return {
    root, dataDir, fault, journal,
    get srv() { return srv; },
    async restart() { srv.close(); srv = open(); await srv.ready; return srv.recovery(); },
    read: (rel) => fs.readFileSync(path.join(root, rel), "utf8"),
    exists: (rel) => fs.existsSync(path.join(root, rel)),
    pending: () => { try { return fs.readdirSync(path.join(dataDir, "write-journal")).filter((n) => n.endsWith(".json")); } catch { return []; } },
    cleanup: () => { srv.close(); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

/** Every live note (never the trash, never a dot-folder), as one { rel: text } map. */
function liveNotes(root) {
  const out = {};
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) walk(r); else if (e.name.endsWith(".md")) out[r] = fs.readFileSync(path.join(root, r), "utf8");
    }
  };
  walk("");
  return out;
}
/** How many live notes hold `line` as a whole line. */
function copiesOf(root, line) {
  let n = 0;
  for (const text of Object.values(liveNotes(root))) if (text.split("\n").includes(line)) n++;
  return n;
}
const linesOf = (text) => text.split("\n").filter((l) => l.trim() && l !== "---");
function assertNoLineLost(root, original, msg) {
  for (const l of linesOf(original)) assert.ok(copiesOf(root, l) >= 1, `${msg}: line lost: ${JSON.stringify(l)}`);
}

const BIG = ["---", "title: big-note", "theme: tech", "---", "",
  "Intro line kept in the hub.", "",
  "## Alpha", "alpha line one", "alpha line two", "",
  "## Beta", "beta line one", "beta line two", "",
  "## Gamma", "gamma line one", "",
].join("\n");
const PLAN = { hub_summary: "Split in two.", parts: [
  { slug: "big-note-alpha", description: "Alpha", hook: "alpha", sections: ["Alpha"] },
  { slug: "big-note-beta", description: "Beta", hook: "beta", sections: ["Beta"] },
] };
const split = (env, extra = {}) => engine.splitNote({ store: env.srv.store, writer: env.srv.writer, project: "main", identifier: "big-note", plan: PLAN, now: Date.parse("2026-12-01"), ...extra });

test("split: the normal path leaves no intent file, and every line exactly where it belongs", async () => {
  const env = makeEnv({ "memory/big-note.md": BIG });
  try {
    const res = await split(env);
    assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
    assert.deepStrictEqual(env.fault.renames, ["memory/big-note-alpha.md", "memory/big-note-beta.md", "memory/big-note.md"], "parts first, the hub last");
    assert.deepStrictEqual(env.pending(), []);
    assertNoLineLost(env.root, BIG, "after a split");
    assert.strictEqual(copiesOf(env.root, "alpha line one"), 1);
    assert.strictEqual(copiesOf(env.root, "beta line two"), 1);
  } finally { env.cleanup(); }
});

test("split: a crash between the parts and the hub → the next start completes it (rolled forward), no line lost, none left twice", async () => {
  const env = makeEnv({ "memory/big-note.md": BIG });
  try {
    env.fault.killAt = (rel) => rel === "memory/big-note.md"; // dies as the hub is about to be replaced
    const res = await split(env, { journal: env.journal() });
    assert.strictEqual(res.ok, false);
    assert.match(res.errors.join(" "), /settled at the next scan or start/);
    // The state a crash leaves: both parts written, the hub untouched — duplicated, and recorded.
    assert.strictEqual(env.read("memory/big-note.md"), BIG);
    assert.ok(env.exists("memory/big-note-alpha.md") && env.exists("memory/big-note-beta.md"));
    assert.strictEqual(copiesOf(env.root, "alpha line one"), 2);
    assert.strictEqual(env.pending().length, 1, "the intent file is the record to resume from");
    const intent = JSON.parse(fs.readFileSync(path.join(env.dataDir, "write-journal", env.pending()[0]), "utf8"));
    assert.deepStrictEqual(intent.steps.map((s) => [s.rel, s.kind]), [["memory/big-note-alpha.md", "create"], ["memory/big-note-beta.md", "create"], ["memory/big-note.md", "replace"]]);
    assert.ok(intent.steps.every((s) => /^[0-9a-f]{64}$/.test(s.afterSha)), "each target with its expected checksum");

    const out = await env.restart();
    assert.deepStrictEqual(out.map((o) => o.outcome), ["rolled-forward"]);
    assert.deepStrictEqual(env.pending(), []);
    const hub = env.read("memory/big-note.md");
    assert.ok(hub.includes("## Parts") && hub.includes("[[big-note-alpha]]") && hub.includes("[[big-note-beta]]"));
    assert.ok(!hub.includes("alpha line one"), "the hub no longer holds what its parts hold");
    assert.ok(hub.includes("gamma line one") && hub.includes("Intro line kept in the hub."));
    assertNoLineLost(env.root, BIG, "after recovery");
    for (const l of ["alpha line one", "alpha line two", "beta line one", "beta line two", "gamma line one"]) assert.strictEqual(copiesOf(env.root, l), 1, l);
    // The store of the new server answers the recovered state, and an event says what happened.
    assert.ok(env.srv.store.resolve("big-note-alpha"));
    assert.ok(!env.srv.store.resolve("big-note").raw.includes("alpha line one"));
    const ev = env.srv.journal.recentEvents();
    assert.ok(ev.some((e) => e.kind === "recovered-rolled-forward" && e.note === "big-note"), JSON.stringify(ev));
  } finally { env.cleanup(); }
});

test("split: a crash, then the user edits the hub before the restart → rolled back, the edit is never overwritten, nothing lost", async () => {
  const env = makeEnv({ "memory/big-note.md": BIG });
  try {
    env.fault.killAt = (rel) => rel === "memory/big-note.md";
    assert.strictEqual((await split(env, { journal: env.journal() })).ok, false);
    const edited = BIG + "\n## Delta\nwritten by the user after the crash\n";
    fs.writeFileSync(path.join(env.root, "memory/big-note.md"), edited);

    const out = await env.restart();
    assert.deepStrictEqual(out.map((o) => o.outcome), ["rolled-back"]);
    assert.strictEqual(env.read("memory/big-note.md"), edited, "the user's version, byte for byte");
    assert.ok(!env.exists("memory/big-note-alpha.md") && !env.exists("memory/big-note-beta.md"), "the half-made parts are out of the live notes");
    // …and in the trash, not deleted.
    const trash = fs.readdirSync(path.join(env.root, ".trash"));
    assert.strictEqual(trash.length, 1);
    assert.ok(fs.existsSync(path.join(env.root, ".trash", trash[0], "memory/big-note-alpha.md")));
    assertNoLineLost(env.root, edited, "after a rollback");
    assert.strictEqual(copiesOf(env.root, "alpha line one"), 1);
    assert.deepStrictEqual(env.pending(), []);
    assert.ok(env.srv.journal.recentEvents().some((e) => e.kind === "recovered-rolled-back" && /big-note\.md changed since/.test(e.detail)));
  } finally { env.cleanup(); }
});

test("split of a part: a crash after the grandparent's line, before the hub → completed at the next start", async () => {
  const GP = ["---", "title: top", "---", "", "## Parts", "- [[big-note]] — the big one", ""].join("\n");
  const CHILD = BIG.replace("theme: tech", "theme: tech\npart_of: top");
  const env = makeEnv({ "memory/top.md": GP, "memory/big-note.md": CHILD });
  try {
    env.fault.killAt = (rel) => rel === "memory/big-note.md";
    assert.strictEqual((await split(env, { journal: env.journal() })).ok, false);
    assert.ok(env.read("memory/top.md").includes("[[big-note-alpha]]"), "the grandparent already has the new lines");
    assert.strictEqual(env.read("memory/big-note.md"), CHILD);
    const out = await env.restart();
    assert.deepStrictEqual(out.map((o) => o.outcome), ["rolled-forward"]);
    assertNoLineLost(env.root, CHILD.replace("part_of: top\n", ""), "after recovery");
    assertNoLineLost(env.root, GP, "the grandparent's own lines");
    assert.strictEqual(copiesOf(env.root, "alpha line one"), 1);
  } finally { env.cleanup(); }
});

test("split: one failing write (the process survives) → undone at once: no part kept, the hub untouched, no intent file", async () => {
  const env = makeEnv({ "memory/big-note.md": BIG });
  try {
    env.fault.failOnce = (rel) => rel === "memory/big-note.md";
    const res = await split(env);
    assert.strictEqual(res.ok, false);
    assert.match(res.errors.join(" "), /nothing was kept/);
    assert.deepStrictEqual(Object.keys(liveNotes(env.root)), ["memory/big-note.md"]);
    assert.strictEqual(env.read("memory/big-note.md"), BIG);
    assert.deepStrictEqual(env.pending(), []);
    assert.ok(!env.srv.store.resolve("big-note-alpha"), "the store forgot the part too");
    // And the same split works right after.
    assert.strictEqual((await split(env)).ok, true);
    assertNoLineLost(env.root, BIG, "after the retry");
  } finally { env.cleanup(); }
});

test("compare-and-swap: a stale write is rejected before anything is written", async () => {
  const env = makeEnv({ "memory/a.md": "one\n", "memory/b.md": "two\n" });
  try {
    const j = env.srv.journal;
    // The user saved a.md after it was read: the change built from the old text is refused whole.
    fs.writeFileSync(path.join(env.root, "memory/a.md"), "one, edited by the user\n");
    await assert.rejects(
      j.commit({ op: "test", steps: [{ rel: "memory/new.md", before: null, after: "new\n" }, { rel: "memory/b.md", before: "two\n", after: "two!\n" }, { rel: "memory/a.md", before: "one\n", after: "ONE\n" }] }),
      (e) => e instanceof StaleWriteError && e.code === "CHANGED" && e.rel === "memory/a.md");
    assert.strictEqual(env.read("memory/a.md"), "one, edited by the user\n");
    assert.strictEqual(env.read("memory/b.md"), "two\n", "the other files of the change were not written either");
    assert.ok(!env.exists("memory/new.md"));
    assert.deepStrictEqual(env.pending(), []);
    // A file to create that exists, a file to replace that is gone.
    await assert.rejects(j.commit({ op: "test", steps: [{ rel: "memory/b.md", before: null, after: "x\n" }] }), (e) => e.code === "EXISTS");
    await assert.rejects(j.commit({ op: "test", steps: [{ rel: "memory/gone.md", before: "x\n", after: "y\n" }] }), (e) => e.code === "VANISHED");
    // From the current text, it goes through.
    const ok = await j.commit({ op: "test", steps: [{ rel: "memory/a.md", before: "one, edited by the user\n", after: "ONE\n" }] });
    assert.deepStrictEqual(ok, { written: ["memory/a.md"], journaled: false });
    assert.strictEqual(env.read("memory/a.md"), "ONE\n");
  } finally { env.cleanup(); }
});

test("compare-and-swap: a save landing DURING the change (after the check, before the rename) stops it and what was written is undone", async () => {
  const env = makeEnv({ "memory/big-note.md": BIG });
  try {
    const edited = BIG + "\nsaved by an editor mid-split\n";
    env.fault.onRename = async (rel) => {
      if (rel !== "memory/big-note-beta.md") return;
      env.fault.onRename = null;
      fs.writeFileSync(path.join(env.root, "memory/big-note.md"), edited);
    };
    const res = await split(env);
    assert.strictEqual(res.ok, false, "the hub changed on disk: not replaced");
    assert.strictEqual(env.read("memory/big-note.md"), edited);
    assert.deepStrictEqual(Object.keys(liveNotes(env.root)), ["memory/big-note.md"]);
    assert.deepStrictEqual(env.pending(), []);
  } finally { env.cleanup(); }
});

test("an MCP edit_note racing a split: the edit is never lost (the split waits in the writer's queue, then sees a stale hub)", async () => {
  const env = makeEnv({ "memory/big-note.md": BIG });
  try {
    const edit = call(env.srv, "edit_note", { identifier: "big-note", operation: "append", content: "appended by the assistant" });
    const res = await split(env); // built from the text before the edit
    const er = await edit;
    assert.strictEqual(er.result.isError, false, JSON.stringify(er));
    assert.strictEqual(res.ok, false);
    assert.match(res.errors.join(" "), /nothing was written.*changed since it was read/);
    assert.ok(env.read("memory/big-note.md").includes("appended by the assistant"));
    assertNoLineLost(env.root, BIG, "after the race");
    assert.deepStrictEqual(Object.keys(liveNotes(env.root)), ["memory/big-note.md"]);
    // The other order: the split first, the edit lands on the new hub.
    const res2 = await split(env);
    assert.strictEqual(res2.ok, true, JSON.stringify(res2.errors));
    const er2 = await call(env.srv, "edit_note", { identifier: "big-note", operation: "append", content: "appended after the split" });
    assert.strictEqual(er2.result.isError, false);
    assert.ok(env.read("memory/big-note.md").includes("appended after the split") && env.read("memory/big-note.md").includes("appended by the assistant"));
    assertNoLineLost(env.root, BIG, "after both");
  } finally { env.cleanup(); }
});

// ---- auto-archive ----

const OPS = ["---", "title: ops", "theme: tech", "---", "",
  "## Current status", "Still going.", "",
  "## 2020-01-01 Old incident", "This is old.", "Resolved long ago.", "",
].join("\n");
const archiveWorker = (env, extra = {}) => archive.createArchiveWorker({
  store: env.srv.store, writer: env.srv.writer, env: { FAKE: "k" }, dataDir: env.dataDir,
  config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" },
  aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2"], reason: "old" }) }), ...extra,
});

test("auto-archive: the archive note is written BEFORE the source loses its sections; a crash in between is completed at the next start", async () => {
  const env = makeEnv({ "memory/ops.md": OPS });
  try {
    env.fault.killAt = (rel) => rel === "memory/ops.md";
    const w = archiveWorker(env, { journal: env.journal() });
    assert.deepStrictEqual(await w.scanOnce(), []);
    w.stop();
    // Crash state: the sections are in BOTH notes — never in neither.
    assert.strictEqual(env.read("memory/ops.md"), OPS);
    assert.ok(env.read("memory/ops-archive.md").includes("This is old."));
    assert.strictEqual(env.pending().length, 1);

    const out = await env.restart();
    assert.deepStrictEqual(out.map((o) => [o.op, o.outcome]), [["archive", "rolled-forward"]]);
    assert.ok(!env.read("memory/ops.md").includes("This is old."));
    assert.ok(env.read("memory/ops.md").includes("Archived sections: see [[ops-archive]]."));
    assertNoLineLost(env.root, OPS, "after recovery");
    assert.strictEqual(copiesOf(env.root, "Resolved long ago."), 1);
  } finally { env.cleanup(); }
});

test("auto-archive: the source's write failing leaves the source whole and no archive note; the order of the two writes", async () => {
  const env = makeEnv({ "memory/ops.md": OPS });
  try {
    env.fault.failOnce = (rel) => rel === "memory/ops.md";
    const w = archiveWorker(env);
    assert.deepStrictEqual(await w.scanOnce(), []);
    assert.strictEqual(env.read("memory/ops.md"), OPS);
    assert.ok(!env.exists("memory/ops-archive.md"));
    assert.ok(w.recentEvents().some((e) => e.kind === "archive-failed"));
    env.fault.renames.length = 0;
    assert.deepStrictEqual(await w.scanOnce(), ["memory/ops.md"]);
    assert.deepStrictEqual(env.fault.renames, ["memory/ops-archive.md", "memory/ops.md"]);
    assertNoLineLost(env.root, OPS, "after archiving");
    w.stop();
  } finally { env.cleanup(); }
});

test("auto-archive: an archive name the disk cannot hold is refused before anything is written (the source used to be emptied first)", async () => {
  const long = "n".repeat(249); // "<249>.md" fits in 255 bytes, "<249>-archive.md" does not
  const env = makeEnv({ [`memory/${long}.md`]: OPS });
  try {
    const w = archiveWorker(env);
    assert.deepStrictEqual(await w.scanOnce(), []);
    w.stop();
    assert.strictEqual(env.read(`memory/${long}.md`), OPS, "the source still holds every section");
    assert.ok(w.recentEvents().some((e) => e.kind === "archive-failed" && /bytes long/.test(e.detail)), JSON.stringify(w.recentEvents()));
    assert.deepStrictEqual(env.pending(), []);
    assert.strictEqual(nameProblem("memory/ok.md"), null);
    assert.strictEqual(nameProblem("memory/a\u0007b.md").code, "INVALID_NAME");
    assert.strictEqual(nameProblem("é".repeat(127) + ".md").code, "NAME_TOO_LONG", "bytes, not characters");
  } finally { env.cleanup(); }
});

test("auto-archive: an archive note edited outside since the store read it is appended to from its text on disk", async () => {
  const ARCH = ["---", "title: ops-archive", "---", "", "## 2019-01-01 Older", "older entry", ""].join("\n");
  const env = makeEnv({ "memory/ops.md": OPS, "memory/ops-archive.md": ARCH });
  try {
    // An outside save the store has not seen (no watcher in this test).
    fs.writeFileSync(path.join(env.root, "memory/ops-archive.md"), ARCH + "\nadded by the user\n");
    const w = archiveWorker(env);
    assert.deepStrictEqual(await w.scanOnce(), ["memory/ops.md"]);
    w.stop();
    const a = env.read("memory/ops-archive.md");
    assert.ok(a.includes("added by the user") && a.includes("older entry") && a.includes("This is old."));
  } finally { env.cleanup(); }
});

// ---- structure fixes ----

test("structure fix: a note changed on disk since the audit read it is not overwritten", async () => {
  const HUB = ["---", "title: hub", "---", "", "## Parts", "- [[hub-a]] — a", ""].join("\n");
  const PART = ["---", "title: hub-a", "part_of: hub", "---", "", "Body of the part.", ""].join("\n");
  const env = makeEnv({ "memory/hub.md": HUB, "memory/hub-a.md": PART });
  try {
    const notes = star.recordsFrom(env.srv.store.notes());
    const issues = star.audit({ notes, indexId: null }).filter((i) => i.fix);
    assert.ok(issues.length >= 1, "the part misses its Up: line");
    const rel = "memory/hub-a.md";
    const edited = PART + "a line the user just added\n";
    fs.writeFileSync(path.join(env.root, rel), edited); // the store's copy is now stale
    const r = await star.applyDeterministicFixes({ store: env.srv.store, writer: env.srv.writer, issues, max: 10 });
    assert.strictEqual(r.length, 0);
    assert.ok(r.failures.some((f) => f.rel === rel && f.reason === "note changed since the audit" && !f.hard), JSON.stringify(r.failures));
    assert.strictEqual(env.read(rel), edited);
    // The next audit reads the new text and the fix lands on it.
    const issues2 = star.audit({ notes: star.recordsFrom(env.srv.store.notes()), indexId: null }).filter((i) => i.fix);
    const r2 = await star.applyDeterministicFixes({ store: env.srv.store, writer: env.srv.writer, issues: issues2, max: 10 });
    assert.ok(r2.length >= 1);
    assert.ok(env.read(rel).includes("a line the user just added") && /Up: \[\[hub\]\]/.test(env.read(rel)));
  } finally { env.cleanup(); }
});

// ---- the journal itself ----

test("journal: fsync mode — sync makes the intent file durable before the first note write; none never syncs it", async () => {
  for (const [fsyncMode, expectSync] of [["sync", true], ["none", false]]) {
    const env = makeEnv({ "memory/a.md": "a\n" }, { fsyncMode });
    try {
      const order = [];
      env.fault.onRename = async (rel) => { order.push("note:" + rel); };
      const jdir = path.join(env.dataDir, "write-journal");
      const fsp = new Proxy(fs.promises, { get: (t, k) => (k !== "open" ? t[k] : async (p, ...rest) => {
        const fh = await t.open(p, ...rest);
        if (String(p).startsWith(jdir) && String(p).endsWith(".tmp")) { const sync = fh.sync.bind(fh); fh.sync = async () => { order.push("intent-sync"); return sync(); }; }
        return fh;
      }) });
      const j = createWriteJournal({ store: env.srv.store, writer: env.srv.writer, dir: env.dataDir, fsp });
      const r = await j.commit({ op: "test", steps: [{ rel: "memory/b.md", before: null, after: "b\n" }, { rel: "memory/a.md", before: "a\n", after: "A\n" }] });
      assert.strictEqual(r.journaled, true);
      assert.deepStrictEqual(order, expectSync ? ["intent-sync", "note:memory/b.md", "note:memory/a.md"] : ["note:memory/b.md", "note:memory/a.md"], fsyncMode);
      assert.deepStrictEqual(env.pending(), []);
    } finally { env.cleanup(); }
  }
});

test("journal: recovery never guesses — a complete change is only cleared, an unreadable intent file is set aside, a byte-order mark survives", async () => {
  const env = makeEnv({ "memory/a.md": "﻿a\n", "memory/b.md": "b\n" });
  try {
    const j = env.srv.journal;
    // A BOM the store drops from its text is written back.
    await j.commit({ op: "test", steps: [{ rel: "memory/a.md", before: "a\n", after: "A\n" }] });
    assert.strictEqual(env.read("memory/a.md"), "﻿A\n");
    // Died right after the last write, before the intent file was removed; the user then edited b.md.
    env.fault.killAt = () => false;
    const jd = path.join(env.dataDir, "write-journal");
    fs.mkdirSync(jd, { recursive: true });
    const { sha } = require("../lib/write-journal");
    fs.writeFileSync(path.join(jd, "1-aaaaaaaa.json"), JSON.stringify({ version: 1, id: "1-aaaaaaaa", op: "test", note: "x", root: env.root, steps: [
      { rel: "memory/b.md", kind: "replace", before: "b0\n", beforeSha: sha("b0\n"), after: "b1\n", afterSha: sha("b1\n") },
      { rel: "memory/a.md", kind: "replace", before: "a\n", beforeSha: sha("a\n"), after: "A\n", afterSha: sha("A\n") },
    ] }));
    fs.writeFileSync(path.join(jd, "2-bbbbbbbb.json"), "{ not json");
    const out = await env.restart();
    assert.deepStrictEqual(out.map((o) => o.outcome), ["completed", "unreadable"]);
    assert.strictEqual(env.read("memory/b.md"), "b\n", "edited since: left alone");
    assert.strictEqual(env.read("memory/a.md"), "﻿A\n");
    assert.deepStrictEqual(env.pending(), []);
    assert.ok(fs.existsSync(path.join(jd, "2-bbbbbbbb.unreadable")));
  } finally { env.cleanup(); }
});
