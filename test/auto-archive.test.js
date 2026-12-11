"use strict";
// lib/auto-archive.js — PRUNE STALE → ARCHIVE (0.5.5, Part A): moveSections' pure partition is
// covered in test/split-engine.test.js; this file covers the worker (settings, scope reuse,
// idle, outline/[S#] resolution, create-vs-append, "left" verdicts, re-ask suppression).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const archive = require("../lib/auto-archive");

function tmp(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

function makeSrv(notes, cfg) {
  const root = tmp("memglow-auto-archive-kb-");
  for (const [rel, text] of Object.entries(notes)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  const srv = createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false, archive: { enabled: false, ...cfg } });
  return { root, srv, cleanup: () => { srv.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

const NOTE = ["---", "title: ops", "theme: knowledge", "---", "",
  "## Current status", "Still going.", "",
  "## 2020-01-01 Old incident", "This is old.", "Resolved long ago.", "",
].join("\n");

test("archiveSettings: off by default, env MEMGLOW_AUTO_ARCHIVE=1 turns it on", () => {
  const off = archive.archiveSettings({}, {});
  assert.strictEqual(off.enabled, false);
  assert.strictEqual(off.keepDays, archive.DEFAULTS.keepDays);
  const on = archive.archiveSettings({}, { MEMGLOW_AUTO_ARCHIVE: "1" });
  assert.strictEqual(on.enabled, true);
  const explicitOff = archive.archiveSettings({ enabled: true }, { MEMGLOW_AUTO_ARCHIVE: "0" });
  assert.strictEqual(explicitOff.enabled, false);
});

test("outline: [S#] ids, levels and the MOST RECENT date found IN THE HEADING LINE ONLY (never the body)", () => {
  const out = archive.outline("## 2020-01-01 Old incident\nResolved.\n\n## Current\nStill going.\n");
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].date, "2020-01-01");
  assert.strictEqual(out[1].date, null);
  const multi = archive.outline("## Revised 2020-01-01, then 2024-06-15, then 2026-09-01\nBody.\n");
  assert.strictEqual(multi[0].date, "2026-09-01", "several dates IN THE HEADING: the latest wins, not the first");
  // 0.5.5 bug fix (fourth real-KB run): a date cited in the BODY is content, not the section's
  // own age — a heading with no date of its own stays date-less, however old the body reads.
  const bodyDates = archive.outline("## Firmware staged (sha256 verified on both sides)\nReleased 2025-04-03, then 2026-03-28; staged today.\n");
  assert.strictEqual(bodyDates[0].date, null, "the heading itself has no date — body dates never count");
});

test("resolveIndices: \"S<n>\" ids resolve to 0-based INDICES (never heading text), in outline order; unknown/duplicate ids dropped", () => {
  const heads = archive.outline("## Alpha\nx\n\n## Beta\ny\n");
  assert.deepStrictEqual(archive.resolveIndices(["S2", "S9", "Alpha", "S2"], heads), [1, 0]);
});

test("resolveIndices: a heading that appears TWICE can still be picked by index (0.5.5 bug fix — text-based lookup used to be ambiguous)", () => {
  const heads = archive.outline("## Status\nFirst.\n\n## Status\nSecond.\n");
  assert.strictEqual(heads.length, 2, "two identically-worded headings");
  assert.deepStrictEqual(archive.resolveIndices(["S2"], heads), [1]);
  // An exact-text fallback (no "S#" prefix) is only accepted when it names exactly ONE heading —
  // ambiguous here, so it resolves to nothing rather than guessing.
  assert.deepStrictEqual(archive.resolveIndices(["Status"], heads), []);
});

test("worker: disabled is inert", () => {
  const w = archive.createArchiveWorker({ store: {}, writer: {}, config: { enabled: false } });
  assert.strictEqual(w.inert, true);
  w.start(); w.stop();
});

test("worker: create-vs-append, zero-loss, and idempotent re-ask suppression — full round trip", async () => {
  const root = tmp("memglow-auto-archive-kb2-");
  const abs = path.join(root, "memory/ops.md");
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, NOTE);
  const srv = createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false, archive: { enabled: false } });
  try {
    let calls = 0;
    // minTokens: 0 — this test is about create-vs-append/zero-loss, not the size floor (its own
    // dedicated test below uses the tiny default-size fixture on purpose).
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: ["S2"], reason: "closed incident" }) }; },
    });
    await w.scanOnce();
    assert.strictEqual(calls, 1);
    const srcText = fs.readFileSync(abs, "utf8");
    assert.match(srcText, /Archived sections: see \[\[ops-archive\]\]\./);
    assert.doesNotMatch(srcText, /Old incident/);
    const archiveText = fs.readFileSync(path.join(root, "memory/ops-archive.md"), "utf8");
    assert.match(archiveText, /Old incident/);
    assert.match(archiveText, /Resolved long ago\./);
    assert.match(archiveText, /part_of: ops/);

    // A further archivable note, appended to the SAME existing archive note (never overwritten).
    fs.appendFileSync(abs, "\n## 2020-02-02 Another old thing\nAlso old.\n");
    srv.store.refreshNote && srv.store.refreshNote("memory/ops.md");
    const w2 = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2"], reason: "also closed" }) }),
    });
    await w2.scanOnce();
    const archiveText2 = fs.readFileSync(path.join(root, "memory/ops-archive.md"), "utf8");
    assert.match(archiveText2, /Old incident/, "the first archived section is still there (append, never overwrite)");
    assert.match(archiveText2, /Another old thing/);
  } finally { srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("worker (0.5.5 bug fix): TWO IDENTICAL headings, BOTH with a heading date — archiving works by index, never refused as ambiguous", async () => {
  // Both headings are byte-identical ("## 2020-01-01 Status") — moveSections() (text-based)
  // would refuse this outright as ambiguous; moveSectionsByIndex() picks the SECOND one (S2)
  // by position alone. Each heading carries its own date (the new heading-only rule), so both
  // are independently eligible — this test is about the index resolution, not keepDays.
  const dupHeadingNote = ["---", "title: dup", "theme: knowledge", "---", "",
    "## 2020-01-01 Status", "Still relevant today, " + "word ".repeat(100), "",
    "## 2020-01-01 Status", "An old, closed incident. " + "word ".repeat(100), "",
  ].join("\n");
  const { srv, cleanup } = makeSrv({ "memory/dup.md": dupHeadingNote }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2"], reason: "closed, second Status section" }) }),
    });
    const applied = await w.scanOnce();
    assert.deepStrictEqual(applied, ["memory/dup.md"]);
    const srcText = fs.readFileSync(path.join(srv.store.root, "memory/dup.md"), "utf8");
    assert.match(srcText, /Still relevant today/, "the FIRST \"## 2020-01-01 Status\" (index 0 / S1) stays");
    assert.doesNotMatch(srcText, /old, closed incident/, "the SECOND \"## 2020-01-01 Status\" (index 1 / S2) moved, by index, not by text");
    const archiveText = fs.readFileSync(path.join(srv.store.root, "memory/dup-archive.md"), "utf8");
    assert.match(archiveText, /old, closed incident/);
  } finally { cleanup(); }
});

test("worker (0.5.5 bug fix): minTokens — never archives a handful of lines into a brand-new note", async () => {
  const { srv, cleanup } = makeSrv({ "memory/ops.md": NOTE }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" }); // default minTokens: 400
  try {
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" }, // minTokens defaults to 400
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2"], reason: "closed incident" }) }),
    });
    const applied = await w.scanOnce();
    assert.deepStrictEqual(applied, [], "the ≈15-token section never clears the 400-token floor");
    assert.strictEqual(fs.existsSync(path.join(srv.store.root, "memory/ops-archive.md")), false, "no new note created for it");
    assert.strictEqual(fs.readFileSync(path.join(srv.store.root, "memory/ops.md"), "utf8"), NOTE, "source left untouched");
  } finally { cleanup(); }
});

test("worker (0.5.5 bug fix): keepDays is enforced IN CODE — a section dated more recently than the cutoff is never archived, whatever the AI answered", async () => {
  const recent = ["---", "title: ops2", "theme: knowledge", "---", "",
    "## Current status", "Still going. " + "word ".repeat(200), "",
    "## 2026-10-01 Recent incident", "28 days ago — not old enough for a 60-day keepDays. " + "word ".repeat(200), "",
  ].join("\n");
  const { srv, cleanup } = makeSrv({ "memory/ops2.md": recent }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], keepDays: 60, provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    // now() fixed at 2026-10-29 — the incident (2026-10-01) is 28 days old, well under keepDays.
    const now = () => Date.parse("2026-10-29T00:00:00Z");
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, now,
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], keepDays: 60, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2"], reason: "AI mistakenly thinks this is old" }) }),
    });
    const applied = await w.scanOnce();
    assert.deepStrictEqual(applied, [], "code-enforced keepDays overrides the AI's own (wrong) answer");
    assert.strictEqual(fs.readFileSync(path.join(srv.store.root, "memory/ops2.md"), "utf8"), recent);
  } finally { cleanup(); }
});

test("worker (0.5.5): \"left\" verdicts are cached by CONTENT HASH across a worker restart — a daily scan of an unchanged note costs no AI call past the first", async () => {
  const dataDir = tmp("memglow-auto-archive-cache-");
  const { srv, cleanup } = makeSrv({ "memory/ops.md": NOTE }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    let calls = 0;
    const aiRun = async () => { calls++; return { ok: true, text: JSON.stringify({ sections: [], reason: "nothing obsolete" }) }; };
    // minTokens: 0 — this test is about the restart cache, not the size pre-filter (its own test
    // covers that); NOTE's ~15-token old section would otherwise never clear the pre-filter at all.
    const w1 = archive.createArchiveWorker({ store: srv.store, writer: srv.writer, env: { FAKE: "k" }, dataDir, config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" }, aiRun });
    await w1.scanOnce();
    w1.stop(); // flushes the cache to disk
    assert.strictEqual(calls, 1);

    // A BRAND NEW worker instance (simulating a process restart), same data dir, same content.
    const w2 = archive.createArchiveWorker({ store: srv.store, writer: srv.writer, env: { FAKE: "k" }, dataDir, config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" }, aiRun });
    await w2.scanOnce();
    assert.strictEqual(calls, 1, "cached across the restart: no new AI call for unchanged content");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("worker: the AI finds nothing obsolete — left alone, nothing written, and never re-asked again until the note itself changes", async () => {
  const { srv, cleanup } = makeSrv({ "memory/ops.md": NOTE }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    let calls = 0;
    // minTokens: 0 — about re-ask suppression, not the size pre-filter.
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: [], reason: "nothing obsolete" }) }; },
    });
    const applied = await w.scanOnce();
    assert.deepStrictEqual(applied, []);
    assert.strictEqual(calls, 1);
    await w.scanOnce();
    assert.strictEqual(calls, 1, "the note did not change since: never re-asked");
  } finally { cleanup(); }
});

test("worker: an auth error stops the scan and is surfaced in status().lastError, never retried", async () => {
  const { srv, cleanup } = makeSrv({ "memory/ops.md": NOTE }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => ({ ok: false, error: "401 unauthorized: invalid api key" }),
    });
    await w.scanOnce();
    const st = w.status();
    assert.ok(st.lastError && /unauthorized/i.test(st.lastError.message));
  } finally { cleanup(); }
});

test("oldSectionsTotal: sums only TOP-LEVEL sections (disjoint, never double-counted) whose latest date is older than the cutoff", () => {
  const heads = archive.outline("## 2020-01-01 Old\nword ".padEnd(0) + "\n\n### Sub (nested, same old date)\n2020-01-01 too.\n\n## 2026-10-01 Recent\nStill fresh.\n");
  // top-level only: level-2 headings "Old" (old) and "Recent" (not old); the level-3 "Sub" is
  // skipped by the top-level filter (its own old date would otherwise double-count with "Old"'s).
  const total = archive.oldSectionsTotal(heads, "2026-08-29");
  const oldTop = heads.find((h) => h.level === 2 && h.date === "2020-01-01");
  assert.strictEqual(total, oldTop.tokens, "only the top-level \"Old\" section counts, not its nested Sub too");
});

test("worker (0.5.5 bug fix): the AI-free pre-filter skips a note with nothing old+big enough — SILENTLY, zero AI calls", async () => {
  // Same tiny fixture every other test in this file uses: a ~15-token old section never clears
  // the default minTokens (400) — the second real-KB bug: the AI used to be asked anyway.
  const { srv, cleanup } = makeSrv({ "memory/ops.md": NOTE }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    let calls = 0;
    const logs = [];
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, log: (s) => logs.push(s),
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" }, // default minTokens: 400
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: ["S2"], reason: "x" }) }; },
    });
    const applied = await w.scanOnce();
    assert.deepStrictEqual(applied, []);
    assert.strictEqual(calls, 0, "pre-filtered out before any AI call");
    assert.deepStrictEqual(logs, [], "skipped silently — no log line at all");
  } finally { cleanup(); }
});

test("worker (0.5.5 bug fix): maxChecksPerScan caps the AI CALLS themselves (default 5), independent of maxActionsPerScan", async () => {
  const big = (label, date) => ["---", `title: ${label}`, "theme: knowledge", "---", "",
    "## Current status", "Still going. " + "word ".repeat(400), "", // round 5: the old section stays under maxShare, or the note is not asked about
    `## ${date} Old incident`, "Closed long ago. " + "word ".repeat(500), "",
  ].join("\n");
  const notesFiles = {};
  for (let i = 0; i < 7; i++) notesFiles[`memory/ops${i}.md`] = big(`ops${i}`, "2020-01-01");
  const { srv, cleanup } = makeSrv(notesFiles, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    let calls = 0;
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" }, // maxChecksPerScan defaults to 5
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: [], reason: "nothing obsolete after all" }) }; },
    });
    await w.scanOnce();
    assert.ok(calls <= 5, `expected at most 5 AI calls (maxChecksPerScan), got ${calls}`);
    assert.strictEqual(calls, 5, "7 eligible notes exist: the cap actually bites");
  } finally { cleanup(); }
});

test("worker (0.5.5 bug fix): eligible candidates are ordered by old-tokens DESCENDING — the capped budget spends calls on the biggest gain first", async () => {
  const noteWith = (label, oldWords) => ["---", `title: ${label}`, "theme: knowledge", "---", "",
    "## Current status", "Still going. " + "word ".repeat(300), "", // round 5: the old section stays under maxShare, or the note is not asked about
    "## 2020-01-01 Old incident", "word ".repeat(oldWords), "",
  ].join("\n");
  const { srv, cleanup } = makeSrv({
    "memory/small-old.md": noteWith("small-old", 150), // clears minTokens, smaller old-tokens total
    "memory/big-old.md": noteWith("big-old", 400), // clears minTokens, bigger old-tokens total
  }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    const seen = [];
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], maxChecksPerScan: 1, provider: "anthropic", apiKeyEnv: "FAKE" }, // only ONE AI call allowed
      aiRun: async (prompt) => { seen.push(prompt); return { ok: true, text: JSON.stringify({ sections: [], reason: "x" }) }; },
    });
    await w.scanOnce();
    assert.strictEqual(seen.length, 1);
    assert.match(seen[0], /"big-old"/, "the bigger old-tokens candidate is asked first when the budget only allows one");
  } finally { cleanup(); }
});

test("archiveSettings (0.5.5 bug fix): includeFolders defaults to [\"memory/project\"] — never feedback/, user/, reference/ — configurable via maintenance.archive.includeFolders", () => {
  assert.deepStrictEqual(archive.archiveSettings({}, {}).includeFolders, archive.DEFAULT_INCLUDE_FOLDERS);
  assert.deepStrictEqual(archive.archiveSettings({}, {}).includeFolders, ["memory/project"]);
  assert.deepStrictEqual(archive.archiveSettings({ includeFolders: ["memory/custom"] }, {}).includeFolders, ["memory/custom"]);
  assert.deepStrictEqual(archive.archiveSettings({}, { MEMGLOW_INCLUDE_FOLDERS: "memory/other" }).includeFolders, ["memory/other"]);
});

test("worker (0.5.5 bug fix): default scope — a feedback/ note is never a candidate, even with an old+big section; a memory/project/ note still is", async () => {
  const feedbackNote = ["---", "title: feedback-x", "theme: feedback", "---", "",
    "## Current status", "Still going.", "",
    "## 2020-01-01 Old incident", "word ".repeat(500), "",
  ].join("\n");
  const root = tmp("memglow-auto-archive-scope-");
  const feedbackAbs = path.join(root, "memory/feedback/feedback-x.md");
  const projectAbs = path.join(root, "memory/project/ops.md");
  fs.mkdirSync(path.dirname(feedbackAbs), { recursive: true }); fs.writeFileSync(feedbackAbs, feedbackNote);
  fs.mkdirSync(path.dirname(projectAbs), { recursive: true }); fs.writeFileSync(projectAbs, NOTE);
  const srv = createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false, archive: { enabled: false } });
  try {
    let calls = 0;
    // No includeFolders given: the new default (["memory/project"]) applies.
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: ["S2"], reason: "closed" }) }; },
    });
    const applied = await w.scanOnce();
    assert.deepStrictEqual(applied, ["memory/project/ops.md"], "only the memory/project/ note is in scope by default");
    assert.strictEqual(fs.readFileSync(feedbackAbs, "utf8"), feedbackNote, "feedback/ untouched");
    assert.strictEqual(calls, 1, "only one AI call: the feedback/ note was never even a candidate");
  } finally { srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("worker (0.5.5 bug fix): maxShare (default 0.7) — never moves more than this share of the note's own body, even if minTokens/keepDays both clear", async () => {
  const mostlyOld = ["---", "title: journal", "theme: project", "---", "",
    "## Current status", "A little still active. " + "word ".repeat(20), "",
    "## 2020-01-01 Old log", "word ".repeat(500), "",
  ].join("\n");
  const { srv, cleanup } = makeSrv({ "memory/project/journal.md": mostlyOld }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" }, // maxShare defaults to 0.7
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2"], reason: "closed" }) }),
    });
    const applied = await w.scanOnce();
    assert.deepStrictEqual(applied, [], "the old section is ~96% of the body — over maxShare, never archived");
    assert.strictEqual(fs.readFileSync(path.join(srv.store.root, "memory/project/journal.md"), "utf8"), mostlyOld);
    assert.strictEqual(fs.existsSync(path.join(srv.store.root, "memory/project/journal-archive.md")), false);
  } finally { cleanup(); }
});

test("worker (0.5.5 bug fix): maxShare allows a section that is a smaller, genuine fraction of the body", async () => {
  const mostlyCurrent = ["---", "title: journal2", "theme: project", "---", "",
    "## Current status", "word ".repeat(500), "",
    "## 2020-01-01 Old log", "word ".repeat(100), "",
  ].join("\n");
  const { srv, cleanup } = makeSrv({ "memory/project/journal2.md": mostlyCurrent }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      config: { enabled: true, idleMinutes: 0, minTokens: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2"], reason: "closed" }) }),
    });
    const applied = await w.scanOnce();
    assert.deepStrictEqual(applied, ["memory/project/journal2.md"], "~17% of the body: well under maxShare");
  } finally { cleanup(); }
});

test("worker (0.5.5 bug fix, fourth real-KB run): a heading with NO date, whose body cites old dates, is NEVER eligible — even if the AI picks it", async () => {
  const firmwareNote = ["---", "title: project-zigbee-coordinator-firmware", "theme: project", "---", "",
    "## Firmware staged (sha256 verified on both sides)",
    "Released 2025-04-03, then 2026-03-28; staged and verified today. " + "word ".repeat(200), "",
  ].join("\n");
  const { srv, cleanup } = makeSrv({ "memory/project/firmware.md": firmwareNote }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    let calls = 0;
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      // minTokens left at its 0.7-default-adjacent default (not 0): the point is that the
      // pre-filter finds NOTHING with a heading date at all (oldTokens stays 0), regardless of
      // minTokens's own value.
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: ["S1"], reason: "looks old from the cited dates" }) }; },
    });
    const applied = await w.scanOnce();
    assert.strictEqual(calls, 0, "the AI-free pre-filter already finds nothing with a heading date — never even asks");
    assert.deepStrictEqual(applied, []);
    assert.strictEqual(fs.readFileSync(path.join(srv.store.root, "memory/project/firmware.md"), "utf8"), firmwareNote, "untouched — body-cited dates never make a dateless heading eligible");
    assert.strictEqual(fs.existsSync(path.join(srv.store.root, "memory/project/firmware-archive.md")), false);
  } finally { cleanup(); }
});

test("worker (0.5.5 bug fix): cache hits are SILENT — no per-note log line, but one summary line per scan", async () => {
  const dataDir = tmp("memglow-auto-archive-silent-");
  const { srv, cleanup } = makeSrv({ "memory/ops.md": NOTE }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    const aiRun = async () => ({ ok: true, text: JSON.stringify({ sections: [], reason: "nothing obsolete" }) });
    // minTokens: 0 — NOTE's own old section is tiny; this test needs the AI actually asked (and
    // its "left" verdict cached), not pre-filtered out before ever reaching it.
    const w1 = archive.createArchiveWorker({ store: srv.store, writer: srv.writer, env: { FAKE: "k" }, dataDir, config: { enabled: true, idleMinutes: 0, minTokens: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" }, aiRun });
    await w1.scanOnce();
    w1.stop();

    const logs = [];
    const w2 = archive.createArchiveWorker({ store: srv.store, writer: srv.writer, env: { FAKE: "k" }, dataDir, log: (s) => logs.push(s), config: { enabled: true, idleMinutes: 0, minTokens: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" }, aiRun });
    await w2.scanOnce();
    assert.ok(!logs.some((l) => /\bleft\b/.test(l)), "no per-note \"left\" log line for a cache hit");
    assert.ok(logs.some((l) => /1 cached verdict reused/.test(l)), "one summary line for the scan");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("worker (0.5.6 bug fix): idleMinutes 0 is 'always idle' even when the file's own mtime lands AFTER now() (fast runner/filesystem rounding) — age is never negative", async () => {
  const { srv, cleanup } = makeSrv({ "memory/ops.md": NOTE }, { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" });
  try {
    const mtimeMs = fs.statSync(path.join(srv.store.root, "memory/ops.md")).mtimeMs;
    let calls = 0;
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" },
      now: () => mtimeMs - 1, // 0.5.6: now() a fraction of a ms BEFORE the file's own mtime
      config: { enabled: true, idleMinutes: 0, includeFolders: ["memory"], minTokens: 0, provider: "anthropic", apiKeyEnv: "FAKE" },
      aiRun: async () => { calls++; return { ok: true, text: JSON.stringify({ sections: [], reason: "nothing obsolete" }) }; },
    });
    await w.scanOnce();
    assert.strictEqual(calls, 1, "idleMinutes 0: the note is eligible regardless of a negative age");
  } finally { cleanup(); }
});

// Engine loop, round 5: a note for which no answer of the AI can end in an archive is not asked about.
test("canArchiveSomething: true only when some set of the old sections lands between minTokens and maxShare", () => {
  const h = (tokens, date) => ({ level: 2, text: "x", tokens, date });
  const cut = "2026-10-01", cfg = { minTokens: 400, maxShare: 0.7 };
  assert.strictEqual(archive.canArchiveSomething([h(900, "2026-01-01"), h(100, null)], cut, 1000, cfg), false, "one old section, 90% of the body");
  assert.strictEqual(archive.canArchiveSomething([h(500, "2026-01-01"), h(500, null)], cut, 1000, cfg), true, "one old section, 50% of the body");
  assert.strictEqual(archive.canArchiveSomething([h(300, "2026-01-01"), h(350, "2026-02-01"), h(350, null)], cut, 1000, cfg), true, "300 + 350 = 650: both together fit, neither alone reaches minTokens");
  assert.strictEqual(archive.canArchiveSomething([h(300, "2026-01-01"), h(450, "2026-02-01"), h(250, null)], cut, 1000, cfg), true, "450 alone fits (750 together would not)");
  assert.strictEqual(archive.canArchiveSomething([h(390, "2026-01-01"), h(390, "2026-02-01"), h(220, null)], cut, 1000, cfg), false, "390 is under minTokens, 780 is over maxShare");
  assert.strictEqual(archive.canArchiveSomething([h(700, "2026-01-01")], cut, 1000, cfg), true, "exactly maxShare is allowed, as in the worker (only a share OVER it is refused)");
  assert.strictEqual(archive.canArchiveSomething([h(701, "2026-01-01")], cut, 1000, cfg), false);
  assert.strictEqual(archive.canArchiveSomething([h(500, "2026-10-02"), h(500, null)], cut, 1000, cfg), false, "nothing is older than the cutoff");
  assert.strictEqual(archive.canArchiveSomething([h(500, null)], cut, 1000, cfg), false, "no dated heading");
  // A subsection is counted again with its parent, as the worker counts: the pair is over the body.
  assert.strictEqual(archive.canArchiveSomething([{ level: 2, text: "p", tokens: 600, date: "2026-01-01" }, { level: 3, text: "c", tokens: 500, date: "2026-01-01" }], cut, 1000, cfg), true, "the parent alone, or the child alone, fits");
});

test("canArchiveSomething agrees with the worker's own checks on every subset (brute force, small outlines)", () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let round = 0; round < 400; round++) {
    const heads = Array.from({ length: 1 + rnd(6) }, () => ({ level: 2, text: "x", tokens: rnd(900), date: rnd(3) ? "2026-01-0" + (1 + rnd(9)) : null }));
    const body = 1 + rnd(2500), cut = "2026-01-05", cfg = { minTokens: rnd(2) ? 400 : rnd(600), maxShare: [0.7, 0.5, 1, 0.33][rnd(4)] };
    const old = heads.filter((x) => x.date && x.date < cut);
    let any = false;
    for (let m = 1; m < 1 << old.length; m++) {
      const sum = old.reduce((s, x, i) => s + ((m >> i) & 1 ? x.tokens : 0), 0);
      if (sum >= cfg.minTokens && !(sum / body > cfg.maxShare)) { any = true; break; }
    }
    assert.strictEqual(archive.canArchiveSomething(heads, cut, body, cfg), any, JSON.stringify({ heads, body, cfg }));
  }
});

test("worker (engine loop, round 5): a note whose only old section is nearly the whole note is not asked about, and takes no call of the scan's budget", async () => {
  const note = (label, currentWords) => ["---", `title: ${label}`, "theme: project", "---", "",
    "## Current status", "Still going. " + "word ".repeat(currentWords), "",
    "## 2020-01-01 Old log", "word ".repeat(500), "",
  ].join("\n");
  const cfg = { enabled: true, idleMinutes: 0, includeFolders: ["memory"], maxChecksPerScan: 1, provider: "anthropic", apiKeyEnv: "FAKE" };
  const { srv, cleanup } = makeSrv({ "memory/project/all-old.md": note("all-old", 20), "memory/project/part-old.md": note("part-old", 400) }, cfg);
  try {
    const seen = [], logs = [];
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, config: cfg, log: (s) => logs.push(s),
      aiRun: async (prompt) => { seen.push(prompt); return { ok: true, text: JSON.stringify({ sections: [], reason: "x" }) }; },
    });
    await w.scanOnce();
    assert.strictEqual(seen.length, 1, "one call, the only one allowed");
    assert.match(seen[0], /"part-old"/, "spent on the note that can be archived from, not on the one that cannot");
    assert.ok(!logs.some((l) => /all-old/.test(l)), "skipped silently, like the size pre-filter");
  } finally { cleanup(); }
});

// Engine loop, round 6: the cutoff day is not "older than the cutoff" — the prompt's words, and
// how the AI reads them (45 of 71 "left" in the production log said so).
const DAY = 86400000;
const dayOf = (ts) => { const d = new Date(ts); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

test("the cutoff day is not old: oldSectionsTotal and canArchiveSomething leave a section dated on it out", () => {
  const h = (tokens, date) => ({ level: 2, text: "x", tokens, date });
  const heads = [h(500, "2026-10-01"), h(450, "2026-09-30"), h(600, null)];
  assert.strictEqual(archive.oldSectionsTotal(heads, "2026-10-01"), 450);
  assert.strictEqual(archive.oldSectionsTotal(heads, "2026-10-02"), 950);
  const cfg = { minTokens: 400, maxShare: 0.7 };
  assert.strictEqual(archive.canArchiveSomething([h(500, "2026-10-01"), h(500, null)], "2026-10-01", 1000, cfg), false);
  assert.strictEqual(archive.canArchiveSomething([h(500, "2026-10-01"), h(500, null)], "2026-10-02", 1000, cfg), true);
});

test("worker (engine loop, round 6): a note is not asked about on the cutoff day of its only old section, and is the day after", async () => {
  const t0 = Date.parse("2026-12-08T12:00:00");
  const onCutoff = dayOf(t0 - 60 * DAY);
  const text = ["---", "title: journal", "theme: project", "---", "",
    "## Current status", "Still going. " + "word ".repeat(400), "",
    `## ${onCutoff} Closed incident`, "word ".repeat(500), "",
  ].join("\n");
  const cfg = { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" };
  const { srv, cleanup } = makeSrv({ "memory/project/journal.md": text }, cfg);
  try {
    let clock = t0;
    const seen = [], logs = [];
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, config: cfg, now: () => clock, log: (l) => logs.push(l),
      aiRun: async (prompt) => { seen.push(prompt); return { ok: true, text: JSON.stringify({ sections: ["S2"], reason: "closed" }) }; },
    });
    assert.deepStrictEqual(await w.scanOnce(), []);
    assert.strictEqual(seen.length, 0, "the cutoff day: no call");
    assert.deepStrictEqual(w.recentEvents(0).filter((e) => e.kind !== "inert"), [], "and nothing in the log: not a verdict, not cached");
    clock = t0 + DAY;
    const applied = await w.scanOnce();
    assert.strictEqual(seen.length, 1, "the day after, the section is older than the cutoff: asked");
    assert.match(seen[0], new RegExp("older than " + dayOf(clock - 60 * DAY)));
    assert.deepStrictEqual(applied, ["memory/project/journal.md"]);
    assert.ok(srv.store.resolve("journal-archive"), "and archived");
  } finally { cleanup(); }
});

test("worker (engine loop, round 6): a section of the cutoff day that the AI picks anyway is dropped from its choice", async () => {
  const t0 = Date.parse("2026-12-08T12:00:00");
  const text = ["---", "title: journal", "theme: project", "---", "",
    "## Current status", "Still going. " + "word ".repeat(700), "",
    `## ${dayOf(t0 - 60 * DAY)} On the cutoff`, "edge ".repeat(450), "",
    `## ${dayOf(t0 - 61 * DAY)} Older`, "past ".repeat(450), "",
  ].join("\n");
  const cfg = { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" };
  const { srv, cleanup } = makeSrv({ "memory/project/journal.md": text }, cfg);
  try {
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, config: cfg, now: () => t0,
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2", "S3"], reason: "both closed" }) }),
    });
    assert.deepStrictEqual(await w.scanOnce(), ["memory/project/journal.md"]);
    const kept = srv.store.resolve("journal").raw, moved = srv.store.resolve("journal-archive").raw;
    assert.match(kept, /On the cutoff/); assert.doesNotMatch(kept, /## .* Older/);
    assert.match(moved, /## .* Older/); assert.doesNotMatch(moved, /On the cutoff/);
  } finally { cleanup(); }
});

test("worker (engine loop, round 6): a \"left\" recorded on a section's cutoff day by the earlier code is asked again once, then believed", async () => {
  const t0 = Date.parse("2026-12-08T12:00:00");
  const text = ["---", "title: journal", "theme: project", "---", "",
    "## Current status", "Still going. " + "word ".repeat(400), "",
    `## ${dayOf(t0 - 60 * DAY)} Closed incident`, "word ".repeat(500), "",
  ].join("\n");
  const other = text.replace("title: journal", "title: steady").replace(dayOf(t0 - 60 * DAY), "2026-01-15");
  const cfg = { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" };
  const { srv, cleanup } = makeSrv({ "memory/project/journal.md": text, "memory/project/steady.md": other }, cfg);
  const dataDir = tmp("memglow-auto-archive-data-");
  try {
    // What the earlier code left in the data folder on the cutoff day: the key of the note with
    // that section counted as old — the key the note has from the next day on.
    const vc = require("../lib/verdict-cache").createVerdictCache({ dataDir, file: "auto-archive-cache.json", now: () => t0 });
    const sig = (raw) => archive.outline(raw.split("---\n").slice(2).join("---\n")).filter((h) => h.date).map((h) => h.date + ":" + h.tokens).join(",");
    vc.set(vc.key(vc.sha1(text), sig(text)), "left");
    vc.set(vc.key(vc.sha1(other), sig(other)), "left"); // an ordinary "left": its section was long past the cutoff
    let clock = t0 + DAY;
    const seen = [];
    const mk = () => archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, config: cfg, dataDir, now: () => clock,
      aiRun: async (prompt) => { seen.push(prompt); return { ok: true, text: JSON.stringify({ sections: [], reason: "still referenced" }) }; },
    });
    await mk().scanOnce();
    assert.strictEqual(seen.length, 1, "the verdict of the cutoff day is not believed; the ordinary one is");
    assert.match(seen[0], /"journal"/);
    clock += DAY;
    await mk().scanOnce(); // a restart: the new verdict is read from the file
    assert.strictEqual(seen.length, 1, "asked once: the answer given since is kept");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("worker (0.7.7 review): a \"left\" given by the present code is believed on a second scan of the same day, and with a sub-section dated on that cutoff", async () => {
  const t0 = Date.parse("2026-12-08T12:00:00");
  const text = ["---", "title: journal", "theme: project", "---", "",
    "## Current status", "Still going. " + "word ".repeat(400), "",
    `### ${dayOf(t0 - 60 * DAY)} A dated sub-entry`, "word ".repeat(50), "",
    "## 2026-01-15 Closed incident", "word ".repeat(500), "",
  ].join("\n");
  // A top-level section on the cutoff day itself, beside one long past it.
  const edge = text.replace("title: journal", "title: edge").replace("### " + dayOf(t0 - 60 * DAY), "## " + dayOf(t0 - 60 * DAY));
  const cfg = { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" };
  const { srv, cleanup } = makeSrv({ "memory/project/journal.md": text, "memory/project/edge.md": edge }, cfg);
  const dataDir = tmp("memglow-auto-archive-data-");
  try {
    let clock = t0;
    const seen = [];
    const mk = () => archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, config: cfg, dataDir, now: () => clock,
      aiRun: async (prompt) => { seen.push(prompt); return { ok: true, text: JSON.stringify({ sections: [], reason: "still referenced" }) }; },
    });
    const w = mk(); await w.scanOnce(); w.stop();
    assert.strictEqual(seen.length, 2, "both asked once");
    const w2 = mk(); await w2.scanOnce(); w2.stop();
    assert.strictEqual(seen.length, 2, "the same day again (a restart): both verdicts are kept");
    clock = t0 + DAY;
    const w3 = mk(); await w3.scanOnce(); w3.stop();
    assert.strictEqual(seen.length, 3, "the day after: only the note whose top-level section became old is asked again");
    assert.match(seen[2], /"edge"/);
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("worker (engine loop, round 6): the AI naming a section and one of its own sub-sections archives the section once, instead of failing at every scan", async () => {
  const text = ["---", "title: build", "theme: project", "---", "",
    "## Current status", "Still going. " + "word ".repeat(900), "",
    "## 2020-01-01 Old build", "intro ".repeat(200), "",
    "### State as of 2020-01-02", "state ".repeat(250), "",
    "### Undated detail", "detail ".repeat(50), "",
    "## 2020-02-01 Another old one", "other ".repeat(300), "",
  ].join("\n");
  const cfg = { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" };
  const { srv, cleanup } = makeSrv({ "memory/project/build.md": text }, cfg);
  try {
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, config: cfg,
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S3", "S2", "S5"], reason: "closed builds" }) }),
    });
    assert.deepStrictEqual(await w.scanOnce(), ["memory/project/build.md"]);
    const ev = w.recentEvents(0).map((e) => e.kind);
    assert.ok(ev.includes("archived") && !ev.includes("archive-failed"), ev.join(","));
    const kept = srv.store.resolve("build").raw, moved = srv.store.resolve("build-archive").raw;
    for (const h of ["## 2020-01-01 Old build", "### State as of 2020-01-02", "### Undated detail", "## 2020-02-01 Another old one"]) {
      assert.strictEqual(moved.split(h + "\n").length, 2, `${h}: in the archive, once`);
      assert.ok(!kept.includes(h), `${h}: gone from the note`);
    }
    assert.strictEqual((moved.match(/state /g) || []).length, 250, "the sub-section's lines are moved once, not twice");
    assert.match(kept, /## Current status/);
  } finally { cleanup(); }
});

test("worker (engine loop, round 6): a sub-section named with its parent is counted once against minTokens and maxShare", async () => {
  // Parent 620 tokens with its sub-section (300 of them): counted twice it was 920 of a body of
  // about 1300, over maxShare; counted once it is 620, under it.
  const text = ["---", "title: sizes", "theme: project", "---", "",
    "## Current status", "Still going. " + "word ".repeat(520), "",
    "## 2020-01-01 Old build", "intro ".repeat(210), "",
    "### State as of 2020-01-02", "state ".repeat(200), "",
  ].join("\n");
  const cfg = { enabled: true, idleMinutes: 0, includeFolders: ["memory"], provider: "anthropic", apiKeyEnv: "FAKE" };
  const { srv, cleanup } = makeSrv({ "memory/project/sizes.md": text }, cfg);
  try {
    const heads = archive.outline(text.split("---\n").slice(2).join("---\n"));
    const body = heads[0].tokens + heads[1].tokens;
    assert.ok((heads[1].tokens + heads[2].tokens) / body > 0.7 && heads[1].tokens / body <= 0.7, JSON.stringify(heads.map((h) => h.tokens)));
    const w = archive.createArchiveWorker({
      store: srv.store, writer: srv.writer, env: { FAKE: "k" }, config: cfg,
      aiRun: async () => ({ ok: true, text: JSON.stringify({ sections: ["S2", "S3"], reason: "closed" }) }),
    });
    assert.deepStrictEqual(await w.scanOnce(), ["memory/project/sizes.md"]);
  } finally { cleanup(); }
});
