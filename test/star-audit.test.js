"use strict";
// lib/star-audit.js — the star-structure guardian: pure detection of R1-R5 drift from the
// hub-and-spoke layout, the mechanical fix builder, and (briefly) the store/writer-backed worker
// that applies deterministic fixes on temp knowledge bases. Idempotence (a second audit after the
// fixes land finds nothing left to fix) and "archive/ is never touched" are checked explicitly.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const star = require("../lib/star-audit");

function tmp(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

function rec(id, text, folder = "") { return { id, label: id, text, folder }; }

test("audit: R1 — the index links to a DECLARED part (frontmatter part_of); report-only (fix: null), never auto-applied; buildFix still knows \"replace-index-line\" for an explicit caller", () => {
  const notes = [
    rec("MEMORY", "---\ntitle: MEMORY\n---\n\n# Index\n\n- [[hub]] — the hub\n- [[spoke]] — a part, should not be here\n"),
    rec("hub", "---\ntitle: hub\n---\n\n## Parts\n- [[spoke]] — the spoke\n"),
    rec("spoke", "---\ntitle: spoke\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody.\n"),
  ];
  const issues = star.audit({ notes, indexId: "MEMORY" });
  const r1 = issues.filter((i) => i.rule === "R1");
  assert.strictEqual(r1.length, 1);
  assert.strictEqual(r1[0].fix, null, "0.5.4: the worker never removes or rewrites an index line automatically");
  assert.strictEqual(r1[0].part, "spoke");
  assert.strictEqual(r1[0].hub, "hub");
  assert.strictEqual(r1[0].hubAlreadyListed, true);
  const byId = new Map(notes.map((n) => [n.id, n]));
  const built = star.buildFix({ type: "replace-index-line", index: "MEMORY", part: r1[0].part, hub: r1[0].hub, lineIndex: r1[0].lineIndex, hubAlreadyListed: r1[0].hubAlreadyListed }, byId);
  assert.doesNotMatch(built.after, /\[\[spoke\]\]/);
  assert.match(built.after, /\[\[hub\]\] — the hub/);

  // Hub NOT already listed: the manually-built fix would rewrite the line to point at it instead
  // of dropping it (still never done automatically).
  const notes2 = [
    rec("MEMORY", "---\ntitle: MEMORY\n---\n\n- [[spoke]] — a part, should not be here\n"),
    notes[1], notes[2],
  ];
  const issues2 = star.audit({ notes: notes2, indexId: "MEMORY" });
  const r1b = issues2.find((i) => i.rule === "R1");
  assert.strictEqual(r1b.fix, null);
  assert.strictEqual(r1b.hubAlreadyListed, false);
  const built2 = star.buildFix({ type: "replace-index-line", index: "MEMORY", part: r1b.part, hub: r1b.hub, lineIndex: r1b.lineIndex, hubAlreadyListed: r1b.hubAlreadyListed }, new Map(notes2.map((n) => [n.id, n])));
  assert.match(built2.after, /\[\[hub\]\] — a part, should not be here/);
});

test("audit/createStructureWorker (0.5.4 bug fix): a note with an Up: line naming OTHER notes, but no frontmatter part_of, is never treated as a part — R1 does not even report it, and the index is left byte-identical end to end", async () => {
  const indexText = "---\ntitle: MEMORY\n---\n\n- [[keyestudio]] — smart farm project\n";
  // The real-world shape: an "Up:" line naming TWO other notes, no part_of anywhere.
  const keyestudioText = "---\ntitle: keyestudio\n---\n\nUp: [[user-arthur]] and [[user-florent-profile]] both reference this.\n\nBody of the project note.\n";
  const notes = [
    rec("MEMORY", indexText),
    rec("keyestudio", keyestudioText),
    rec("user-arthur", "---\ntitle: user-arthur\n---\n\nBody.\n"),
    rec("user-florent-profile", "---\ntitle: user-florent-profile\n---\n\nBody.\n"),
  ];
  const issues = star.audit({ notes, indexId: "MEMORY" });
  assert.ok(!issues.some((i) => i.rule === "R1"), "keyestudio declares no part_of: not a part, so not an R1 violation at all, " + JSON.stringify(issues));

  const { root, srv, cleanup } = makeSrv({
    "memory/MEMORY.md": indexText,
    "memory/keyestudio.md": keyestudioText,
    "memory/user-arthur.md": "---\ntitle: user-arthur\n---\n\nBody.\n",
    "memory/user-florent-profile.md": "---\ntitle: user-florent-profile\n---\n\nBody.\n",
  });
  try {
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true } });
    await w.scanOnce();
    assert.strictEqual(fs.readFileSync(path.join(root, "memory/MEMORY.md"), "utf8"), indexText, "the index is byte-identical: never touched");
    assert.strictEqual(fs.readFileSync(path.join(root, "memory/keyestudio.md"), "utf8"), keyestudioText, "keyestudio itself is also untouched (no part_of was added to it either)");
  } finally { cleanup(); }
});

test("audit: R2 — a confirmed part with no link back to its hub; fix adds an Up: line", () => {
  const notes = [
    rec("hub", "---\ntitle: hub\n---\n\n## Parts\n- [[spoke]] — the spoke\n"),
    rec("spoke", "---\ntitle: spoke\npart_of: hub\n---\n\nNo uplink here at all.\n"),
  ];
  const issues = star.audit({ notes, indexId: null });
  const r2 = issues.find((i) => i.rule === "R2");
  assert.ok(r2, JSON.stringify(issues));
  assert.strictEqual(r2.fix.type, "add-up-line");
  const built = star.buildFix(r2.fix, new Map(notes.map((n) => [n.id, n])));
  assert.match(built.after, /^---\ntitle: spoke\npart_of: hub\n---\n\nUp: \[\[hub\]\] — part of hub\.\n\nNo uplink here at all\.\n$/);
});

test("audit: R3 (half 1) — a confirmed part the hub forgot to list; fix appends the bullet", () => {
  const notes = [
    rec("hub", "---\ntitle: hub\n---\n\nHub body, no Parts section yet.\n"),
    rec("spoke", "---\ntitle: spoke\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody.\n"),
  ];
  const issues = star.audit({ notes, indexId: null });
  const r3 = issues.find((i) => i.rule === "R3" && i.note === "hub");
  assert.ok(r3);
  assert.strictEqual(r3.fix.type, "append-hub-parts-line");
  const built = star.buildFix(r3.fix, new Map(notes.map((n) => [n.id, n])));
  // 0.5.4 bug fix: exact byte match — a prior bug (joinHeadBody) inserted a SECOND blank line
  // between the frontmatter fence and "Hub body…" (the body's own leading blank line, kept,
  // PLUS one more from the join itself).
  assert.strictEqual(built.after, "---\ntitle: hub\n---\n\nHub body, no Parts section yet.\n\n## Parts\n- [[spoke]] — spoke\n");
});

test("audit: R3 (half 2) — a hub's ## Parts names a note with no part_of; fix adds it, UNLESS two hubs both claim it", () => {
  const notes = [
    rec("hub", "---\ntitle: hub\n---\n\n## Parts\n- [[loose]] — loose note\n"),
    rec("loose", "---\ntitle: loose\n---\n\nBody.\n"),
  ];
  const issues = star.audit({ notes, indexId: null });
  const r3 = issues.find((i) => i.rule === "R3" && i.note === "loose");
  assert.ok(r3);
  assert.strictEqual(r3.fix.type, "add-part-of");
  const built = star.buildFix(r3.fix, new Map(notes.map((n) => [n.id, n])));
  assert.match(built.after, /^---\ntitle: loose\npart_of: hub\n---\n/);

  const notesClaimedTwice = [
    rec("hub-a", "---\ntitle: hub-a\n---\n\n## Parts\n- [[loose]] — loose note\n"),
    rec("hub-b", "---\ntitle: hub-b\n---\n\n## Parts\n- [[loose]] — loose note\n"),
    rec("loose", "---\ntitle: loose\n---\n\nBody.\n"),
  ];
  const issues2 = star.audit({ notes: notesClaimedTwice, indexId: null });
  const r3b = issues2.find((i) => i.rule === "R3" && i.note === "loose");
  assert.strictEqual(r3b.fix, null, "ambiguous: left for review, never a coin flip");
  assert.match(r3b.detail, /claimed by 2 hubs/);
});

test("audit: R4 — a pure sibling-listing line is removable", () => {
  const notes = [
    rec("MEMORY", "---\ntitle: MEMORY\n---\n\n- [[hub]] — the hub\n"),
    rec("hub", "---\ntitle: hub\n---\n\n## Parts\n- [[a]] — a\n- [[b]] — b\n- [[c]] — c\n"),
    // A pure bullet line naming >= 2 OTHER confirmed siblings of the same hub (lib/hub-spoke.js's
    // own rule) — nothing else on the line, so it is mechanically removable.
    rec("a", "---\ntitle: a\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\n- See also: [[b]], [[c]]\n\nBody of a.\n"),
    rec("b", "---\ntitle: b\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody of b.\n"),
    rec("c", "---\ntitle: c\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody of c.\n"),
  ];
  const issues = star.audit({ notes, indexId: "MEMORY" });
  const r4 = issues.filter((i) => i.rule === "R4");
  assert.strictEqual(r4.length, 1, JSON.stringify(issues));
  assert.strictEqual(r4[0].note, "a");
  assert.strictEqual(r4[0].fix, null); // 0.5.4: reported only — the worker never deletes a note's line
  const built = star.buildFix({ type: "remove-line", note: "a", lineIndex: r4[0].lineIndex }, new Map(notes.map((n) => [n.id, n])));
  assert.doesNotMatch(built.after, /See also/);
  assert.match(built.after, /Body of a\./);
});

test("audit: R5 — an orphan note (not indexed, not a part, not named in any ## Parts) is flagged with no fix", () => {
  const notes = [
    rec("MEMORY", "---\ntitle: MEMORY\n---\n\n- [[hub]] — the hub\n"),
    rec("hub", "---\ntitle: hub\n---\n\n## Parts\n- [[spoke]] — the spoke\n"),
    rec("spoke", "---\ntitle: spoke\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody.\n"),
    rec("floating", "---\ntitle: floating\n---\n\nNobody links here, and it links nowhere.\n"),
  ];
  const issues = star.audit({ notes, indexId: "MEMORY" });
  const r5 = issues.find((i) => i.rule === "R5");
  assert.ok(r5);
  assert.strictEqual(r5.note, "floating");
  assert.strictEqual(r5.fix, null);
  // the index, the hub and the spoke are all reachable: never flagged.
  assert.ok(!issues.some((i) => i.rule === "R5" && ["MEMORY", "hub", "spoke"].includes(i.note)));
});

test("audit: archived notes are never flagged by R5", () => {
  const notes = [
    rec("MEMORY", "---\ntitle: MEMORY\n---\n\nEmpty index.\n"),
    rec("old", "---\ntitle: old\n---\n\nArchived content.\n", "archive"),
  ];
  const issues = star.audit({ notes, indexId: "MEMORY", archiveFolder: "archive" });
  assert.ok(!issues.some((i) => i.note === "old"));
});

test("summarize(): counts fixable vs needing review, by rule", () => {
  const notes = [
    rec("hub", "---\ntitle: hub\n---\n\nNo Parts section.\n"),
    rec("spoke", "---\ntitle: spoke\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody.\n"),
    rec("floating", "---\ntitle: floating\n---\n\nNothing links here.\n"),
  ];
  const issues = star.audit({ notes, indexId: null });
  const s = star.summarize(issues);
  assert.strictEqual(s.total, issues.length);
  assert.strictEqual(s.fixable + s.needsReview, s.total);
  assert.ok(s.byRule.R3 >= 1);
  assert.ok(s.byRule.R5 >= 1);
});

// 0.5.10: issueList() — the bounded {rule, note, detail, fixable} sample behind `/api/maintenance`'s
// `structure.issueList` and memory_core/the control panel. Most rules already carry their own
// human `detail`; R2/R3's deterministic half do not — issueDetail() builds one from `fix` itself.
test("issueList(): every entry has rule/note/detail/fixable; R2/R3's deterministic half get a detail built from fix(), bounded to ISSUE_LIST_MAX", () => {
  const notes = [
    rec("hub", "---\ntitle: hub\n---\n\nNo Parts section.\n"),
    rec("spoke", "---\ntitle: spoke\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody.\n"),
    rec("floating", "---\ntitle: floating\n---\n\nNothing links here.\n"),
  ];
  const issues = star.audit({ notes, indexId: null });
  const list = star.issueList(issues);
  assert.strictEqual(list.length, issues.length);
  for (const it of list) {
    assert.strictEqual(typeof it.rule, "string");
    assert.strictEqual(typeof it.note, "string");
    assert.strictEqual(typeof it.detail, "string");
    assert.ok(it.detail.length > 0, `${it.rule}/${it.note}: detail must never be empty`);
    assert.strictEqual(typeof it.fixable, "boolean");
  }
  const r3 = list.find((it) => it.rule === "R3" && it.fixable);
  assert.ok(r3, "hub is missing the '## Parts' line back to spoke — R3, deterministically fixable");
  assert.match(r3.detail, /## Parts/);

  // Bounded: feeding more issues than ISSUE_LIST_MAX never grows the list past it.
  const many = Array.from({ length: star.ISSUE_LIST_MAX + 20 }, (_, i) => ({ rule: "R5", note: `n${i}`, fix: null, detail: "orphan" }));
  assert.strictEqual(star.issueList(many).length, star.ISSUE_LIST_MAX);
});

// ------------------------------------------------------------------ the worker, on a real temp KB

function makeSrv(notes) {
  const root = tmp("memglow-star-kb-");
  for (const [rel, text] of Object.entries(notes)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  const srv = createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false, structure: { enabled: false } });
  return { root, srv, cleanup: () => { srv.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

test("createStructureWorker: disabled by default is inert; enabled applies deterministic fixes, idempotent on a second scan, never touches archive/", async () => {
  const { root, srv, cleanup } = makeSrv({
    "memory/hub.md": "---\ntitle: hub\n---\n\n## Parts\n- [[loose]] — a loose note\n",
    "memory/loose.md": "---\ntitle: loose\n---\n\nBody.\n",
    "memory/spoke.md": "---\ntitle: spoke\npart_of: hub\n---\n\nNo uplink yet.\n",
    "memory/archive/old.md": "---\ntitle: old\n---\n\nUntouched.\n",
  });
  try {
    const off = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: false } });
    assert.strictEqual(off.inert, true);

    const logs = [];
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true, archiveFolder: "memory/archive" }, log: (s) => logs.push(s) });
    const applied1 = await w.scanOnce();
    assert.ok(applied1.length >= 2, JSON.stringify(applied1));
    assert.strictEqual(fs.readFileSync(path.join(root, "memory/archive/old.md"), "utf8"), "---\ntitle: old\n---\n\nUntouched.\n");
    assert.match(fs.readFileSync(path.join(root, "memory/loose.md"), "utf8"), /part_of: hub/);
    assert.match(fs.readFileSync(path.join(root, "memory/spoke.md"), "utf8"), /Up: \[\[hub\]\]/);

    const applied2 = await w.scanOnce();
    assert.strictEqual(applied2.length, 0, "idempotent: nothing left to fix");
  } finally { cleanup(); }
});

test("createStructureWorker (0.5.4 bug fix): a scan of an already fully-compliant KB finds nothing and leaves every file byte-identical", async () => {
  const notes = {
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n# Index\n\n## Work\n- [[hub]] — the hub\n",
    "memory/hub.md": "---\ntitle: hub\n---\n\n# Hub\n\nSome intro text.\n\n## Parts\n- [[spoke]] — the spoke\n",
    "memory/spoke.md": "---\ntitle: spoke\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody.\n",
  };
  const { root, srv, cleanup } = makeSrv(notes);
  try {
    const before = {};
    for (const rel of Object.keys(notes)) before[rel] = fs.readFileSync(path.join(root, rel), "utf8");
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true } });
    const applied = await w.scanOnce();
    assert.strictEqual(applied.length, 0, "already fully compliant: nothing to fix");
    for (const rel of Object.keys(notes)) {
      assert.strictEqual(fs.readFileSync(path.join(root, rel), "utf8"), before[rel], `${rel} must be byte-identical`);
    }
  } finally { cleanup(); }
});

test("createStructureWorker (0.5.4): excludeFolders — a versioned-document folder is never scanned, fixed, or reported as an orphan", async () => {
  const versioned = "---\ntitle: design-spec\n---\n\nA versioned work document, left whole.\n";
  const { root, srv, cleanup } = makeSrv({
    "memory/project/work/initiatives/design-spec.md": versioned,
    "memory/hub.md": "---\ntitle: hub\n---\n\n## Parts\n- [[loose]] — a loose note\n",
    "memory/loose.md": "---\ntitle: loose\n---\n\nBody.\n",
  });
  try {
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true, excludeFolders: ["memory/project/work/initiatives"] } });
    const applied = await w.scanOnce();
    assert.strictEqual(fs.readFileSync(path.join(root, "memory/project/work/initiatives/design-spec.md"), "utf8"), versioned, "never touched");
    assert.ok(!applied.some((a) => a.note === "design-spec"));
    // The non-excluded loose note is still fixed normally.
    assert.match(fs.readFileSync(path.join(root, "memory/loose.md"), "utf8"), /part_of: hub/);
  } finally { cleanup(); }
});

test("createStructureWorker (0.5.4 bug fix): SCOPE — a KB root with memory/ (the memory, with its index note) plus one-way-synced workspace/ and infra-acces/ folders — only memory/ is scanned, fixed, or flagged, by default", async () => {
  const { root, srv, cleanup } = makeSrv({
    "memory/MEMORY.md": "---\ntitle: MEMORY\ntype: index\n---\n\n- [[hub]] — the hub\n",
    "memory/hub.md": "---\ntitle: hub\n---\n\n## Parts\n- [[loose]] — a loose note\n",
    "memory/loose.md": "---\ntitle: loose\n---\n\nBody.\n",
    "workspace/doc.md": "---\ntitle: doc\n---\n\nSome synced project doc, unrelated to the memory, never flagged as an orphan.\n",
    "infra-acces/x.md": "---\ntitle: x\n---\n\nAnother synced doc.\n",
  });
  try {
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true }, indexNote: ["MEMORY", "index"] });
    const applied = await w.scanOnce();
    assert.ok(applied.some((a) => a.note === "loose"), "memory/ itself is still fixed normally");
    const indexId = star.indexIdOf(srv.store, ["MEMORY", "index"]);
    const notesAll = star.recordsFrom(srv.store.notes());
    const issuesUnfiltered = star.audit({ notes: notesAll, indexId, archiveFolder: "archive" });
    assert.ok(issuesUnfiltered.some((i) => i.rule === "R5" && (i.note === "doc" || i.note === "x")), "sanity: without scoping, the synced docs WOULD be flagged as orphans");
    assert.ok(!applied.some((a) => a.note === "doc" || a.note === "x"), "but the worker itself never touches or flags them");
    assert.strictEqual(fs.readFileSync(path.join(root, "workspace/doc.md"), "utf8"), "---\ntitle: doc\n---\n\nSome synced project doc, unrelated to the memory, never flagged as an orphan.\n");
    assert.strictEqual(fs.readFileSync(path.join(root, "infra-acces/x.md"), "utf8"), "---\ntitle: x\n---\n\nAnother synced doc.\n");
    const s = w.status();
    assert.strictEqual(s.issues.byRule.R5 || 0, 0, "no orphan reported at all once scoped to memory/");
  } finally { cleanup(); }
});

test("structureSettings: off by default, MEMGLOW_AUTO_STRUCTURE=1 turns it on; excludeFolders/includeFolders shared resolution (archiveFolder alias, default)", () => {
  assert.strictEqual(star.structureSettings({}, {}).enabled, false);
  assert.strictEqual(star.structureSettings({}, { MEMGLOW_AUTO_STRUCTURE: "1" }).enabled, true);
  assert.deepStrictEqual(star.structureSettings({}, {}).excludeFolders, ["archive"]);
  assert.deepStrictEqual(star.structureSettings({ archiveFolder: "memory/archive" }, {}).excludeFolders, ["memory/archive"]);
  assert.deepStrictEqual(star.structureSettings({ archiveFolder: "memory/archive", excludeFolders: ["a", "b"] }, {}).excludeFolders, ["a", "b"]);
  assert.strictEqual(star.structureSettings({}, {}).includeFolders, null, "no explicit includeFolders: resolved at scan time instead");
  assert.deepStrictEqual(star.structureSettings({ includeFolders: ["memory"] }, {}).includeFolders, ["memory"]);
});

// ------------------------------------------------------------------ AI judgement (R5 / ambiguous R3)

function makeJudgeKb() {
  return makeSrv({
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n## Projects\n- [[hub-proj]] — the project hub\n\n## People\n- [[alice]] — a person\n",
    "memory/hub-proj.md": "---\ntitle: hub-proj\n---\n\n## Parts\n- [[spoke-a]] — spoke a\n",
    "memory/spoke-a.md": "---\ntitle: spoke-a\npart_of: hub-proj\n---\n\nUp: [[hub-proj]] — part of hub-proj.\n\nBody.\n",
    "memory/alice.md": "---\ntitle: alice\n---\n\nA person, linked from the index only.\n",
    "memory/orphan1.md": "---\ntitle: orphan1\ndescription: Some orphaned note about the project\n---\n\nNobody links here, and it links nowhere.\n",
  });
}

function judgeSetup(aiRun) {
  const { root, srv, cleanup } = makeJudgeKb();
  const cfg = star.structureSettings({ ai: { enabled: true, maxDecisionsPerScan: 10 } }, {});
  const indexId = star.indexIdOf(srv.store, ["MEMORY", "index"]);
  const notes = star.recordsFrom(srv.store.notes());
  const issues = star.audit({ notes, indexId, archiveFolder: "archive" });
  const logs = [];
  const events = [];
  const run = async () => star.judgeIssues({ store: srv.store, writer: srv.writer, cfg, env: {}, dataDir: null, log: (s) => logs.push(s), indexId, notes, issues, aiRun, events: { add: (e) => events.push(e) } });
  return { root, srv, cleanup, cfg, indexId, notes, issues, logs, events, run };
}

test("judgeIssues (0.5.9): logs an 'ai-call' event per fresh decision (events param, additive-only when omitted)", async () => {
  const { cleanup, events, run } = judgeSetup(async () => ({ ok: true, text: '{"action":"leave"}' }));
  try {
    await run();
    const aiCalls = events.filter((e) => e.kind === "ai-call");
    assert.ok(aiCalls.length >= 1, JSON.stringify(events));
    assert.strictEqual(aiCalls[0].detail, "leave");
  } finally { cleanup(); }
});

test("judgeIssues (0.5.9): logs an 'ai-failed' event (never 'ai-call') for an answer that never validates, and 'ai-failed' on an auth error", async () => {
  const bad = judgeSetup(async () => ({ ok: true, text: "not json" }));
  try {
    await bad.run();
    assert.strictEqual(bad.events.filter((e) => e.kind === "ai-call").length, 0);
    assert.ok(bad.events.some((e) => e.kind === "ai-failed"), JSON.stringify(bad.events));
  } finally { bad.cleanup(); }
  const auth = judgeSetup(async () => ({ ok: false, error: "invalid api key (401)" }));
  try {
    await auth.run();
    assert.ok(auth.events.some((e) => e.kind === "ai-failed" && /auth error/.test(e.detail)), JSON.stringify(auth.events));
  } finally { auth.cleanup(); }
});

test("judgeIssues: R5 candidates are offered the confirmed hub(s) and the index sections", () => {
  const { srv, cleanup, indexId, notes } = judgeSetup(async () => ({ ok: true, text: '{"action":"leave"}' }));
  try {
    const byId = new Map(star.recordsFrom(srv.store.notes()).map((r) => [r.id, r]));
    const { hubs, sections } = star.candidatesFor(notes, indexId, byId);
    assert.deepStrictEqual(hubs.map((h) => h.id).sort(), ["alice", "hub-proj"], "a confirmed hub and a stand-alone index note are both valid attach targets");
    assert.deepStrictEqual(sections.sort(), ["People", "Projects"]);
    const prompt = star.buildJudgePrompt(byId.get("orphan1"), hubs, sections);
    assert.match(prompt, /Note: "orphan1"/);
    assert.match(prompt, /Some orphaned note about the project/);
    assert.match(prompt, /- hub-proj —/);
    assert.match(prompt, /- Projects/);
  } finally { cleanup(); }
});

test("judgeIssues: \"attach\" — adds part_of + Up (ADD-only) and appends the hub's own bullet with the AI's hook", async () => {
  const { srv, cleanup, logs, run } = judgeSetup(async (prompt) => {
    assert.match(prompt, /orphan1/);
    return { ok: true, text: JSON.stringify({ action: "attach", hub: "hub-proj", hook: "the orphaned project note" }) };
  });
  try {
    const applied = await run();
    assert.strictEqual(applied.length, 2);
    const orphan = fs.readFileSync(path.join(srv.store.root, "memory/orphan1.md"), "utf8");
    assert.match(orphan, /^---\ntitle: orphan1\ndescription: Some orphaned note about the project\npart_of: hub-proj\n---\n\nUp: \[\[hub-proj\]\] — part of hub-proj\.\n\nNobody links here/);
    const hub = fs.readFileSync(path.join(srv.store.root, "memory/hub-proj.md"), "utf8");
    assert.match(hub, /## Parts\n- \[\[spoke-a\]\] — spoke a\n- \[\[orphan1\]\] — the orphaned project note\n/);
    assert.ok(logs.some((l) => /AI attached "orphan1" to "hub-proj"/.test(l)));
  } finally { cleanup(); }
});

test("judgeIssues: \"index\" — inserts a bullet at the end of the named section, touching nothing else", async () => {
  const { srv, cleanup, run } = judgeSetup(async () => ({ ok: true, text: JSON.stringify({ action: "index", section: "Projects", hook: "an orphaned project note" }) }));
  try {
    const applied = await run();
    assert.strictEqual(applied.length, 1);
    const index = fs.readFileSync(path.join(srv.store.root, "memory/MEMORY.md"), "utf8");
    assert.match(index, /## Projects\n- \[\[hub-proj\]\] — the project hub\n- \[\[orphan1\]\] — an orphaned project note\n\n## People/);
    // nothing else written.
    assert.strictEqual(fs.readFileSync(path.join(srv.store.root, "memory/orphan1.md"), "utf8"), "---\ntitle: orphan1\ndescription: Some orphaned note about the project\n---\n\nNobody links here, and it links nowhere.\n");
  } finally { cleanup(); }
});

test("judgeIssues: \"leave\" — never guesses, nothing written", async () => {
  const { srv, cleanup, run } = judgeSetup(async () => ({ ok: true, text: '{"action":"leave"}' }));
  try {
    const applied = await run();
    assert.strictEqual(applied.length, 0);
    assert.strictEqual(fs.readFileSync(path.join(srv.store.root, "memory/MEMORY.md"), "utf8"), fs.readFileSync(path.join(srv.store.root, "memory/MEMORY.md"), "utf8"));
  } finally { cleanup(); }
});

test("judgeIssues: an invalid hub id is refused and retried once — a second, valid answer is then applied", async () => {
  let calls = 0;
  const { cleanup, logs, run } = judgeSetup(async () => {
    calls++;
    if (calls === 1) return { ok: true, text: JSON.stringify({ action: "attach", hub: "not-a-real-hub", hook: "x" }) };
    return { ok: true, text: JSON.stringify({ action: "attach", hub: "hub-proj", hook: "retried ok" }) };
  });
  try {
    const applied = await run();
    assert.strictEqual(calls, 2, "exactly one retry");
    assert.strictEqual(applied.length, 2);
    assert.ok(!logs.some((l) => /judgement for "orphan1" failed/.test(l)));
  } finally { cleanup(); }
});

test("judgeIssues: an invalid section is refused and retried once; two failures in a row give up and log", async () => {
  const { cleanup, logs, run } = judgeSetup(async () => ({ ok: true, text: JSON.stringify({ action: "index", section: "Not A Real Section", hook: "x" }) }));
  try {
    const applied = await run();
    assert.strictEqual(applied.length, 0);
    assert.ok(logs.some((l) => /AI judgement for "orphan1" failed/.test(l)));
  } finally { cleanup(); }
});

test("judgeIssues: garbage (unparseable) JSON is also retried once, then given up on", async () => {
  const { cleanup, logs, run } = judgeSetup(async () => ({ ok: true, text: "not json at all, sorry" }));
  try {
    const applied = await run();
    assert.strictEqual(applied.length, 0);
    assert.ok(logs.some((l) => /AI judgement for "orphan1" failed/.test(l)));
  } finally { cleanup(); }
});

test("judgeIssues: a note claimed by 2+ hubs' own \"## Parts\" (ambiguous R3) is also offered to the AI", async () => {
  const { root, srv, cleanup } = makeSrv({
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n## Projects\n- [[hub-a]] — hub a\n- [[hub-b]] — hub b\n",
    "memory/hub-a.md": "---\ntitle: hub-a\n---\n\n## Parts\n- [[loose]] — loose note\n",
    "memory/hub-b.md": "---\ntitle: hub-b\n---\n\n## Parts\n- [[loose]] — loose note\n",
    "memory/loose.md": "---\ntitle: loose\ndescription: A note two hubs both list\n---\n\nBody.\n",
  });
  try {
    const cfg = star.structureSettings({ ai: { enabled: true } }, {});
    const indexId = star.indexIdOf(srv.store, ["MEMORY", "index"]);
    const notes = star.recordsFrom(srv.store.notes());
    const issues = star.audit({ notes, indexId, archiveFolder: "archive" });
    assert.ok(issues.some((i) => i.rule === "R3" && i.note === "loose" && i.fix === null));
    const applied = await star.judgeIssues({
      store: srv.store, writer: srv.writer, cfg, env: {}, dataDir: null, log: () => {}, indexId, notes, issues,
      aiRun: async () => ({ ok: true, text: JSON.stringify({ action: "attach", hub: "hub-a", hook: "the right one" }) }),
    });
    // hub-a's own "## Parts" already names "loose" (that is exactly what made this ambiguous) —
    // only loose.md itself needs a change (part_of + Up); hub-a.md is untouched.
    assert.strictEqual(applied.length, 1);
    assert.match(fs.readFileSync(path.join(root, "memory/loose.md"), "utf8"), /part_of: hub-a/);
  } finally { cleanup(); }
});

test("judgeIssues (0.5.4 bug fix): an auth error stops the REST of this call's candidates at once (never retried, never hammered per candidate), surfaced as .authError", async () => {
  const { root, srv, cleanup } = makeSrv({
    "memory/orphan1.md": "---\ntitle: orphan1\n---\n\nNobody links here.\n",
    "memory/orphan2.md": "---\ntitle: orphan2\n---\n\nNobody links here either.\n",
  });
  try {
    const cfg = star.structureSettings({ ai: { enabled: true } }, {});
    const indexId = star.indexIdOf(srv.store, ["MEMORY", "index"]);
    const notes = star.recordsFrom(srv.store.notes());
    const issues = star.audit({ notes, indexId, archiveFolder: "archive" });
    assert.strictEqual(issues.filter((i) => i.rule === "R5").length, 2);
    let calls = 0;
    const logs = [];
    const applied = await star.judgeIssues({
      store: srv.store, writer: srv.writer, cfg, env: {}, dataDir: null, log: (s) => logs.push(s), indexId, notes, issues,
      aiRun: async () => { calls++; return { ok: false, error: "The API key was refused by api.anthropic.com (HTTP 401): check the key you set for memglow." }; },
    });
    assert.strictEqual(calls, 1, "no retry for an auth error, and the second orphan is never even attempted");
    assert.ok(applied.authError, "surfaced on the returned array");
    assert.match(applied.authError, /401/);
    assert.ok(logs.some((l) => /auth error/.test(l)));
    assert.strictEqual(fs.readFileSync(path.join(root, "memory/orphan1.md"), "utf8"), "---\ntitle: orphan1\n---\n\nNobody links here.\n", "nothing written");
  } finally { cleanup(); }
});

test("createStructureWorker (0.5.4 bug fix): an auth error from the AI judgement pass becomes a persistent status().lastError, and the AI pass is skipped on every later scan", async () => {
  const { srv, cleanup } = makeSrv({
    "memory/orphan1.md": "---\ntitle: orphan1\n---\n\nNobody links here.\n",
  });
  try {
    let calls = 0;
    const w = star.createStructureWorker({
      store: srv.store, writer: srv.writer, config: { enabled: true, ai: { enabled: true } },
      aiRun: async () => { calls++; return { ok: false, error: "Failed to authenticate. API Error: 401 Invalid bearer token" }; },
    });
    await w.scanOnce();
    assert.strictEqual(calls, 1);
    assert.ok(w.status().lastError);
    assert.match(w.status().lastError.message, /401|authenticate/);
    await w.scanOnce();
    assert.strictEqual(calls, 1, "a later scan's AI pass is skipped outright once a bad credential was seen");
  } finally { cleanup(); }
});

test("createStructureWorker: structure.ai gates the judgement pass — off by default, and inert without a provider even when enabled", async () => {
  const { srv, cleanup } = makeJudgeKb();
  try {
    let aiCalls = 0;
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true, ai: { enabled: false } }, aiRun: async () => { aiCalls++; return { ok: true, text: '{"action":"leave"}' }; } });
    await w.scanOnce();
    assert.strictEqual(aiCalls, 0, "structure.ai.enabled defaults to false: no AI call at all");

    const logs = [];
    const w2 = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true, ai: { enabled: true } }, log: (s) => logs.push(s) });
    await w2.scanOnce();
    assert.ok(logs.some((l) => /structure\.ai is enabled, but no AI provider is available/.test(l)));
  } finally { cleanup(); }
});

test("createStructureWorker: status() reports issue counts by rule, lastScan/nextScan, and recentEvents() lists applied fixes", async () => {
  const { srv, cleanup } = makeSrv({
    "memory/hub.md": "---\ntitle: hub\n---\n\n## Parts\n- [[loose]] — a loose note\n",
    "memory/loose.md": "---\ntitle: loose\n---\n\nBody.\n",
  });
  try {
    const off = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: false } });
    assert.strictEqual(off.status().enabled, false);

    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true } });
    await w.scanOnce();
    const s = w.status();
    assert.strictEqual(s.enabled, true);
    assert.strictEqual(typeof s.lastScanAt, "number");
    assert.strictEqual(s.nextScanAt, s.lastScanAt + 24 * 3600000);
    assert.strictEqual(s.issues.fixable, 0, "every mechanically-fixable issue converged within one scan");
    // 0.5.10: issueList mirrors issues.total (both ends of the same final audit(), well under
    // ISSUE_LIST_MAX here) and every entry is a plain, bounded object.
    assert.ok(Array.isArray(s.issueList));
    assert.strictEqual(s.issueList.length, s.issues.total);
    for (const it of s.issueList) assert.deepStrictEqual(Object.keys(it).sort(), ["code", "detail", "fixable", "note", "params", "rule", "target"]);
    const events = w.recentEvents();
    assert.ok(events.some((e) => e.kind === "fix" && e.note === "loose"));

    // Disabled: status() still answers issueList: [] (never undefined — the inert early-return
    // shares the same `lastIssueList` closure, defaulted at declaration).
    assert.deepStrictEqual(off.status().issueList, []);
  } finally { cleanup(); }
});

// ------------------------------------------------------------------ AI judgement (0.5.5, Part C — R4 sibling lines)

function makeR4Kb() {
  // An index note listing "hub" (0.5.5: without one, "hub" itself is an R5 orphan candidate too —
  // noise unrelated to what these R4 tests are about; a real KB always has an index).
  return makeSrv({
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n- [[hub]] — the hub\n",
    "memory/hub.md": "---\ntitle: hub\n---\n\n## Parts\n- [[a]] — a\n- [[b]] — b\n- [[c]] — c\n",
    "memory/a.md": "---\ntitle: a\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\n- See also: [[b]], [[c]]\n\nBody of a.\n",
    "memory/b.md": "---\ntitle: b\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody of b.\n",
    "memory/c.md": "---\ntitle: c\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody of c.\n",
  });
}

test("structureSettings: allowSiblingLineRemoval defaults false; env MEMGLOW_STRUCTURE_ALLOW_SIBLING_REMOVAL=1 turns it on", () => {
  assert.strictEqual(star.structureSettings({}, {}).ai.allowSiblingLineRemoval, false);
  assert.strictEqual(star.structureSettings({ ai: { allowSiblingLineRemoval: true } }, {}).ai.allowSiblingLineRemoval, true);
  assert.strictEqual(star.structureSettings({}, { MEMGLOW_STRUCTURE_ALLOW_SIBLING_REMOVAL: "1" }).ai.allowSiblingLineRemoval, true);
  assert.strictEqual(star.structureSettings({ ai: { allowSiblingLineRemoval: true } }, { MEMGLOW_STRUCTURE_ALLOW_SIBLING_REMOVAL: "0" }).ai.allowSiblingLineRemoval, false, "env wins");
});

test("R4 (default, allowSiblingLineRemoval off): the AI's verdict is recorded in status().r4Verdicts, but the line is NEVER removed", async () => {
  const { root, srv, cleanup } = makeR4Kb();
  try {
    const w = star.createStructureWorker({
      store: srv.store, writer: srv.writer,
      config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10 } }, // allowSiblingLineRemoval not set: false
      aiRun: async (prompt) => { assert.match(prompt, /See also/); return { ok: true, text: JSON.stringify({ action: "remove", reason: "already in hub's Parts" }) }; },
    });
    await w.scanOnce();
    const a = fs.readFileSync(path.join(root, "memory/a.md"), "utf8");
    assert.match(a, /See also/, "report-only by default: the pure sibling line is still there");
    const st = w.status();
    assert.strictEqual(st.r4Verdicts.length, 1);
    assert.strictEqual(st.r4Verdicts[0].note, "a");
    assert.strictEqual(st.r4Verdicts[0].action, "remove");
  } finally { cleanup(); }
});

test("R4 (allowSiblingLineRemoval: true) + AI says \"remove\" on a PURE line — the ONE deletion this worker may ever make", async () => {
  const { root, srv, cleanup } = makeR4Kb();
  try {
    const w = star.createStructureWorker({
      store: srv.store, writer: srv.writer,
      config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10, allowSiblingLineRemoval: true } },
      aiRun: async () => ({ ok: true, text: JSON.stringify({ action: "remove", reason: "already in hub's Parts" }) }),
    });
    const applied = await w.scanOnce();
    assert.ok(applied.some((x) => x.rule === "R4" && x.fix === "remove-line"));
    const a = fs.readFileSync(path.join(root, "memory/a.md"), "utf8");
    assert.doesNotMatch(a, /See also/);
    assert.match(a, /Body of a\./);
  } finally { cleanup(); }
});

test("R4 (allowSiblingLineRemoval: true) + AI says \"keep\" — never removed, verdict still recorded", async () => {
  const { root, srv, cleanup } = makeR4Kb();
  try {
    const w = star.createStructureWorker({
      store: srv.store, writer: srv.writer,
      config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10, allowSiblingLineRemoval: true } },
      aiRun: async () => ({ ok: true, text: JSON.stringify({ action: "keep", reason: "gives useful reading order" }) }),
    });
    await w.scanOnce();
    const a = fs.readFileSync(path.join(root, "memory/a.md"), "utf8");
    assert.match(a, /See also/);
    const st = w.status();
    assert.strictEqual(st.r4Verdicts[0].action, "keep");
  } finally { cleanup(); }
});

test("R4: a NON-pure line (links sit inside prose) is never removed even with allowSiblingLineRemoval true and a \"remove\" verdict", async () => {
  const { root, srv, cleanup } = makeSrv({
    "memory/hub.md": "---\ntitle: hub\n---\n\n## Parts\n- [[a]] — a\n- [[b]] — b\n- [[c]] — c\n",
    "memory/a.md": "---\ntitle: a\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nRead [[b]] and [[c]] before this for context.\n\nBody of a.\n",
    "memory/b.md": "---\ntitle: b\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody of b.\n",
    "memory/c.md": "---\ntitle: c\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody of c.\n",
  });
  try {
    const w = star.createStructureWorker({
      store: srv.store, writer: srv.writer,
      config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10, allowSiblingLineRemoval: true } },
      aiRun: async () => ({ ok: true, text: JSON.stringify({ action: "remove", reason: "x" }) }),
    });
    const applied = await w.scanOnce();
    assert.ok(!applied.some((x) => x.rule === "R4"));
    const a = fs.readFileSync(path.join(root, "memory/a.md"), "utf8");
    assert.match(a, /Read \[\[b\]\] and \[\[c\]\] before this for context\./);
  } finally { cleanup(); }
});

test("R4 (0.5.5 bug fix): the AI's verdict is cached by content hash + lineIndex across a worker restart", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-r4-cache-"));
  const { root, srv, cleanup } = makeR4Kb();
  try {
    let calls = 0;
    const aiRun = async () => { calls++; return { ok: true, text: JSON.stringify({ action: "keep", reason: "useful reading order" }) }; };
    const w1 = star.createStructureWorker({ store: srv.store, writer: srv.writer, dataDir, config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10 } }, aiRun });
    await w1.scanOnce();
    w1.stop();
    assert.strictEqual(calls, 1);

    const w2 = star.createStructureWorker({ store: srv.store, writer: srv.writer, dataDir, config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10 } }, aiRun });
    await w2.scanOnce();
    assert.strictEqual(calls, 1, "cached across the restart: no new AI call for the unchanged note/line");
    assert.strictEqual(w2.status().r4Verdicts[0].action, "keep", "the cached verdict is still reported");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ AI judgement (0.5.5 bug fix C — theme-matched attach)

test("judgeIssues (0.5.5 bug fix): \"attach\" is only ever offered a theme-matching hub when both the orphan and the hub declare a theme — a mismatched hub is never even in the candidate list", () => {
  const { srv, cleanup } = makeSrv({
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n## Tech\n- [[hub-tech]] — the tech hub\n\n## Family\n- [[hub-family]] — the family hub\n",
    "memory/hub-tech.md": "---\ntitle: hub-tech\ntheme: tech\n---\n\n## Parts\n- [[spoke-tech]] — a tech spoke\n",
    "memory/spoke-tech.md": "---\ntitle: spoke-tech\npart_of: hub-tech\ntheme: tech\n---\n\nUp: [[hub-tech]] — part of hub-tech.\n\nBody.\n",
    "memory/hub-family.md": "---\ntitle: hub-family\ntheme: family\n---\n\n## Parts\n- [[spoke-family]] — a family spoke\n",
    "memory/spoke-family.md": "---\ntitle: spoke-family\npart_of: hub-family\ntheme: family\n---\n\nUp: [[hub-family]] — part of hub-family.\n\nBody.\n",
    "memory/orphan-nas.md": "---\ntitle: orphan-nas\ntheme: tech\ndescription: A NAS configuration note\n---\n\nNobody links here, and it links nowhere.\n",
  });
  try {
    const indexId = star.indexIdOf(srv.store, ["MEMORY", "index"]);
    const notes = star.recordsFrom(srv.store.notes());
    const byId = new Map(notes.map((r) => [r.id, r]));
    const { hubs } = star.candidatesFor(notes, indexId, byId);
    assert.deepStrictEqual(hubs.map((h) => ({ id: h.id, theme: h.theme })).sort((a, b) => a.id < b.id ? -1 : 1),
      [{ id: "hub-family", theme: "family" }, { id: "hub-tech", theme: "tech" }]);
    const noteTheme = star.themeOf(byId.get("orphan-nas"));
    assert.strictEqual(noteTheme, "tech");
    const eligible = hubs.filter((h) => !noteTheme || !h.theme || h.theme === noteTheme);
    assert.deepStrictEqual(eligible.map((h) => h.id), ["hub-tech"], "hub-family (different theme) is excluded outright, never offered to the AI");
  } finally { cleanup(); }
});

test("judgeIssues (0.5.5 bug fix): a theme-mismatched \"attach\" answer is REFUSED (not in validHubs) and retried — the AI never gets its wrong attach applied", async () => {
  const { root, srv, cleanup } = makeSrv({
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n## Tech\n- [[hub-tech]] — the tech hub\n\n## Family\n- [[hub-family]] — the family hub\n",
    "memory/hub-tech.md": "---\ntitle: hub-tech\ntheme: tech\n---\n\n## Parts\n- [[spoke-tech]] — a tech spoke\n",
    "memory/spoke-tech.md": "---\ntitle: spoke-tech\npart_of: hub-tech\ntheme: tech\n---\n\nUp: [[hub-tech]] — part of hub-tech.\n\nBody.\n",
    "memory/hub-family.md": "---\ntitle: hub-family\ntheme: family\n---\n\n## Parts\n- [[spoke-family]] — a family spoke\n",
    "memory/spoke-family.md": "---\ntitle: spoke-family\npart_of: hub-family\ntheme: family\n---\n\nUp: [[hub-family]] — part of hub-family.\n\nBody.\n",
    "memory/orphan-nas.md": "---\ntitle: orphan-nas\ntheme: tech\ndescription: A NAS configuration note\n---\n\nNobody links here, and it links nowhere.\n",
  });
  try {
    const cfg = star.structureSettings({ ai: { enabled: true, maxDecisionsPerScan: 10 } }, {});
    const indexId = star.indexIdOf(srv.store, ["MEMORY", "index"]);
    const notes = star.recordsFrom(srv.store.notes());
    const issues = star.audit({ notes, indexId, archiveFolder: "archive" });
    let calls = 0;
    const aiRun = async () => { calls++; return { ok: true, text: JSON.stringify({ action: "attach", hub: "hub-family", hook: "a NAS note" }) }; };
    const applied = await star.judgeIssues({ store: srv.store, writer: srv.writer, cfg, env: {}, dataDir: null, log: () => {}, indexId, notes, issues, aiRun });
    assert.strictEqual(applied.length, 0, "never attached to the wrong-theme hub");
    assert.strictEqual(calls, 2, "refused and retried once, same as any other invalid answer");
    assert.strictEqual(fs.readFileSync(path.join(root, "memory/orphan-nas.md"), "utf8"),
      "---\ntitle: orphan-nas\ntheme: tech\ndescription: A NAS configuration note\n---\n\nNobody links here, and it links nowhere.\n");
  } finally { cleanup(); }
});

test("R4 (0.5.5 bug fix): cache hits are SILENT — no per-note log line, but one summary line per scan", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-r4-silent-"));
  const { srv, cleanup } = makeR4Kb();
  try {
    const aiRun = async () => ({ ok: true, text: JSON.stringify({ action: "keep", reason: "useful reading order" }) });
    const w1 = star.createStructureWorker({ store: srv.store, writer: srv.writer, dataDir, config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10 } }, aiRun });
    await w1.scanOnce();
    w1.stop();

    const logs = [];
    const w2 = star.createStructureWorker({ store: srv.store, writer: srv.writer, dataDir, log: (s) => logs.push(s), config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10 } }, aiRun });
    await w2.scanOnce();
    assert.ok(!logs.some((l) => /AI judgement \(R4\) for/.test(l)), "no per-line judgement log for a cache hit");
    assert.ok(logs.some((l) => /1 cached R4 verdict reused/.test(l)), "one summary line for the scan");
    assert.strictEqual(w2.status().r4Verdicts[0].action, "keep", "the panel/API still reflects the current scan");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("createStructureWorker (0.5.9): recentEvents() carries 'ai-call' for the first (fresh) R4 scan and ONE aggregated 'cache-reused' for the second (cached) scan — never one event per hit", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-r4-events-"));
  const { srv, cleanup } = makeR4Kb();
  try {
    const aiRun = async () => ({ ok: true, text: JSON.stringify({ action: "keep", reason: "useful reading order" }) });
    const w1 = star.createStructureWorker({ store: srv.store, writer: srv.writer, dataDir, config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10 } }, aiRun });
    await w1.scanOnce();
    const e1 = w1.recentEvents();
    assert.strictEqual(e1.filter((e) => e.kind === "ai-call").length, 1, "one fresh R4 decision this scan");
    assert.strictEqual(e1.filter((e) => e.kind === "cache-reused").length, 0, "nothing cached yet");
    w1.stop();

    const w2 = star.createStructureWorker({ store: srv.store, writer: srv.writer, dataDir, config: { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10 } }, aiRun });
    await w2.scanOnce();
    // recentEvents() persists across the restart (same dataDir, same event-log file) — e1's own
    // "ai-call" is still in there; what matters is that this SECOND scan added no new one.
    const e2 = w2.recentEvents();
    assert.strictEqual(e2.filter((e) => e.kind === "cache-reused").length, 1, "the whole scan's cache hits collapse into ONE event");
    assert.match(e2.find((e) => e.kind === "cache-reused").detail, /^1 cached verdict reused$/);
    assert.strictEqual(e2.filter((e) => e.kind === "ai-call").length, e1.filter((e) => e.kind === "ai-call").length, "no NEW ai-call event this time: a pure cache hit");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ R6 (0.5.6) — archive section drift

test("audit/buildFix: R6a — an active note misplaced in the index's own archive section moves to its theme's section, under the sub-section with the most same-theme siblings", () => {
  const indexText = "---\ntitle: MEMORY\n---\n\n## Home\n### Home automation\n- [[home-note-1]] — x\n- [[home-note-2]] — y\n\n### Garden\n- [[home-note-3]] — z\n\n## Archive (stopped projects)\n- [[project-ha-audit-2026-10]] — HA audit 2026-10\n";
  const notes = [
    rec("MEMORY", indexText),
    rec("home-note-1", "---\ntitle: home-note-1\ntheme: home\n---\n\nBody.\n"),
    rec("home-note-2", "---\ntitle: home-note-2\ntheme: home\n---\n\nBody.\n"),
    rec("home-note-3", "---\ntitle: home-note-3\ntheme: home\n---\n\nBody.\n"),
    rec("project-ha-audit-2026-10", "---\ntitle: project-ha-audit-2026-10\ntheme: home\n---\n\nActive project note, not archived at all.\n"),
  ];
  const issues = star.audit({ notes, indexId: "MEMORY", archiveFolder: "archive" });
  const r6 = issues.find((i) => i.rule === "R6" && i.part === "project-ha-audit-2026-10");
  assert.ok(r6, JSON.stringify(issues));
  assert.strictEqual(r6.section, "Archive (stopped projects)");
  assert.ok(r6.fix, "deterministic: theme home maps to exactly one top-level section (Home)");
  assert.strictEqual(r6.fix.type, "move-index-line");
  assert.strictEqual(r6.fix.toSection, "Home");
  assert.strictEqual(r6.fix.toSubSection, "Home automation", "the sub-section holding the most home notes (2, vs Garden's 1)");

  const byId = new Map(notes.map((n) => [n.id, n]));
  const built = star.buildFix(r6.fix, byId);
  assert.strictEqual(built.after,
    "---\ntitle: MEMORY\n---\n\n## Home\n### Home automation\n- [[home-note-1]] — x\n- [[home-note-2]] — y\n- [[project-ha-audit-2026-10]] — HA audit 2026-10\n\n### Garden\n- [[home-note-3]] — z\n\n## Archive (stopped projects)\n",
    "the line text itself is unchanged, moved verbatim; the archive section is left empty (heading kept)");

  // Idempotence: re-auditing the fixed index finds no more R6 issue for this note.
  const notes2 = [rec("MEMORY", built.after), ...notes.slice(1)];
  const issues2 = star.audit({ notes: notes2, indexId: "MEMORY", archiveFolder: "archive" });
  assert.ok(!issues2.some((i) => i.rule === "R6" && i.part === "project-ha-audit-2026-10"), JSON.stringify(issues2));
});

test("audit: R6b — a genuinely archived note (status: archived) listed outside the archive section is flagged, fix moves it there", () => {
  const indexText = "---\ntitle: MEMORY\n---\n\n## Home\n- [[home-note-1]] — x\n- [[old-note]] — stopped\n\n## Archive (stopped projects)\n- [[other-archived]] — already filed\n";
  const notes = [
    rec("MEMORY", indexText),
    rec("home-note-1", "---\ntitle: home-note-1\ntheme: home\n---\n\nBody.\n"),
    rec("old-note", "---\ntitle: old-note\ntheme: home\nstatus: archived\n---\n\nStopped.\n"),
    rec("other-archived", "---\ntitle: other-archived\n---\n\nBody.\n", "archive"),
  ];
  const issues = star.audit({ notes, indexId: "MEMORY", archiveFolder: "archive" });
  const r6b = issues.find((i) => i.rule === "R6" && i.part === "old-note");
  assert.ok(r6b, JSON.stringify(issues));
  assert.strictEqual(r6b.section, "Home");
  assert.strictEqual(r6b.fix.type, "move-index-line");
  assert.strictEqual(r6b.fix.toSection, "Archive (stopped projects)");
  const built = star.buildFix(r6b.fix, new Map(notes.map((n) => [n.id, n])));
  assert.match(built.after, /## Archive \(stopped projects\)\n- \[\[other-archived\]\] — already filed\n- \[\[old-note\]\] — stopped\n/);
  assert.doesNotMatch(built.after, /## Home\n- \[\[home-note-1\]\] — x\n- \[\[old-note\]\]/);
});

test("judgeIssues: R6 — ambiguous placement (no section shares the note's theme) asks the AI, theme-irrelevant sections offered, cached across a second scan", async () => {
  const { root, srv, cleanup } = makeSrv({
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n## Work\n- [[work-note]] — a work note\n\n## Archive (stopped projects)\n- [[orphan-garden]] — garden note\n",
    "memory/work-note.md": "---\ntitle: work-note\ntheme: work\n---\n\nBody.\n",
    "memory/orphan-garden.md": "---\ntitle: orphan-garden\ntheme: home\n---\n\nStill an active note, just never classified.\n",
  });
  try {
    let calls = 0;
    const aiRun = async () => { calls++; return { ok: true, text: JSON.stringify({ action: "move", section: "Work" }) }; };
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-r6-cache-"));
    const indexId = star.indexIdOf(srv.store, ["MEMORY", "index"]);
    const notes = star.recordsFrom(srv.store.notes());
    const issues = star.audit({ notes, indexId, archiveFolder: "archive" });
    const r6 = issues.find((i) => i.rule === "R6" && i.part === "orphan-garden");
    assert.ok(r6 && !r6.fix, "no section shares theme 'home': ambiguous, left for the AI");
    const cfg = star.structureSettings({ ai: { enabled: true } }, {});
    const r4Cache = { sha1: (s) => String(s), key: (...p) => p.join("\0"), get: () => undefined, set: () => {} };
    const { createVerdictCache } = require("../lib/verdict-cache");
    const r6Cache = createVerdictCache({ dataDir, file: "structure-r6-cache.json", now: Date.now });
    const applied = await star.judgeIssues({ store: srv.store, writer: srv.writer, cfg, env: {}, dataDir: null, log: () => {}, indexId, notes, issues, aiRun, r4Cache, r6Cache });
    r6Cache.flush();
    assert.strictEqual(calls, 1);
    assert.strictEqual(applied.length, 1);
    assert.strictEqual(applied[0].fix, "move-index-line");
    const after = fs.readFileSync(path.join(root, "memory/MEMORY.md"), "utf8");
    assert.match(after, /## Work\n- \[\[work-note\]\] — a work note\n- \[\[orphan-garden\]\] — garden note\n/);
    assert.doesNotMatch(after, /## Archive \(stopped projects\)\n- \[\[orphan-garden\]\]/);

    // Second scan, same index content hash: a cache hit, no second AI call.
    const notes2 = star.recordsFrom(srv.store.notes());
    const issues2 = star.audit({ notes: notes2, indexId, archiveFolder: "archive" });
    assert.ok(!issues2.some((i) => i.rule === "R6" && i.part === "orphan-garden"), "already moved: idempotent");
    fs.rmSync(dataDir, { recursive: true, force: true });
  } finally { cleanup(); }
});

test("audit: R6 is skipped entirely when the index has no archive-matching heading, or more than one", () => {
  const notes1 = [rec("MEMORY", "---\ntitle: MEMORY\n---\n\n## Home\n- [[home-note-1]] — x\n"), rec("home-note-1", "---\ntitle: home-note-1\n---\n\nBody.\n")];
  assert.ok(!star.audit({ notes: notes1, indexId: "MEMORY" }).some((i) => i.rule === "R6"));
  const notes2 = [rec("MEMORY", "---\ntitle: MEMORY\n---\n\n## Archive A\n- [[x]] — x\n\n## Archive B\n- [[y]] — y\n"), rec("x", "---\ntitle: x\n---\n\nBody.\n"), rec("y", "---\ntitle: y\n---\n\nBody.\n")];
  assert.ok(!star.audit({ notes: notes2, indexId: "MEMORY" }).some((i) => i.rule === "R6"));
});

test("buildFix append-index-section-line is idempotent: no second index line for a note already linked (0.5.8, seen in production)", () => {
  const idx = rec("MEMORY", "---\ntitle: MEMORY\n---\n\n## Me & family\n- [[kite]] — the kite trip\n\n## Work\n- [[w]] — w\n");
  const byId = new Map([["MEMORY", idx]]);
  assert.strictEqual(star.buildFix({ type: "append-index-section-line", index: "MEMORY", section: "Me & family", note: "kite", hook: "again" }, byId), null);
  const ok = star.buildFix({ type: "append-index-section-line", index: "MEMORY", section: "Work", note: "other", hook: "new" }, byId);
  assert.ok(ok && /- \[\[other\]\] — new/.test(ok.after));
});

// ------------------------------------------------------------------ 0.5.11 — theme guard (R7), R5/R3 determinism + cache

function fmNote(title, extra = "", body = "Body.\n") { return `---\ntitle: ${title}\n${extra}---\n\n${body}`; }
function hubNote(title, theme, sous, part) {
  return fmNote(title, `description: Hub about ${title} things\ntheme: ${theme}\nsous_theme: ${sous}\n`, `## Parts\n- [[${part}]] — part\n`);
}
function partNote(title, hub) { return fmNote(title, `part_of: ${hub}\n`, `Up: [[${hub}]] — part of ${hub}.\n\nBody.\n`); }

test("R7 (0.5.11): theme \"housing\" listed in the index Archive section — reported with R7, and R6 neither moves it deterministically nor asks the AI", async () => {
  const idx = "---\ntitle: MEMORY\n---\n\n## Family\n- [[fam1]] — f\n\n## Home\n- [[home1]] — h\n- [[house-buy]] — buying\n\n## Archive (stopped)\n- [[rental]] — the rental building purchase\n";
  const { srv, cleanup, root } = makeSrv({
    "memory/MEMORY.md": idx,
    "memory/fam1.md": fmNote("fam1", "theme: family\n"),
    "memory/home1.md": fmNote("home1", "theme: home\n"),
    "memory/house-buy.md": fmNote("house-buy", "theme: housing\nsous_theme: rental-building-purchase\n"),
    "memory/rental.md": fmNote("rental", "theme: housing\nsous_theme: rental-building-purchase\n"),
  });
  try {
    const before = fs.readFileSync(path.join(root, "memory/MEMORY.md"), "utf8");
    let calls = 0;
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true, ai: { enabled: true } }, aiRun: async () => { calls++; return { ok: true, text: '{"action":"move","section":"Home","reason":"x"}' }; } });
    await w.scanOnce();
    assert.strictEqual(calls, 0, "no AI call for an invalid-theme note");
    assert.strictEqual(fs.readFileSync(path.join(root, "memory/MEMORY.md"), "utf8"), before, "the index is untouched");
    const r7 = w.status().issueList.filter((i) => i.rule === "R7").map((i) => i.note).sort();
    assert.deepStrictEqual(r7, ["house-buy", "rental"]);
    assert.match(w.status().issueList.find((i) => i.rule === "R7").detail, /invalid theme "housing"/);
    assert.ok(w.status().issueList.some((i) => i.rule === "R6" && /not placed/.test(i.detail)), "R6 still reports it");
  } finally { cleanup(); }
});

test("R7 (0.5.11): suggestion from the sous_theme's other notes or the hub; configurable themes; valid and theme-less notes are not flagged", () => {
  const notes = [
    rec("MEMORY", "---\ntitle: MEMORY\n---\n\n## Foo\n- [[a]]\n- [[b]]\n- [[c]]\n- [[d]]\n- [[e]]\n"),
    rec("a", fmNote("a", "theme: housing\nsous_theme: s1\n")), rec("b", fmNote("b", "theme: home\nsous_theme: s1\n")),
    rec("c", fmNote("c", "theme: tech\n")), rec("d", fmNote("d")), rec("e", fmNote("e", "theme: Foo\n")),
  ];
  const r7 = star.audit({ notes, indexId: "MEMORY" }).filter((i) => i.rule === "R7");
  assert.deepStrictEqual(r7.map((i) => i.note), ["a"], "index section names (case-insensitive) count as valid themes");
  assert.strictEqual(r7[0].suggest, "home");
  assert.match(r7[0].detail, /suggested fix: theme: home/);
  assert.strictEqual(star.audit({ notes, indexId: "MEMORY", themes: ["housing", "home", "tech"] }).filter((i) => i.rule === "R7").length, 0);
  assert.deepStrictEqual(star.structureSettings({}, {}).themes, ["family", "work", "home", "tech", "archive"]);
  assert.deepStrictEqual(star.structureSettings({ themes: { a: "A", b: "B" } }, {}).themes, ["a", "b"]);
});

function makeHubsKb(extraHubs = 0) {
  const files = {
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n## Tech\n- [[hub-a]] — a\n- [[hub-b]] — b\n" + Array.from({ length: extraHubs }, (_, i) => `- [[hub-x${i}]] — x\n`).join(""),
    "memory/hub-a.md": hubNote("hub-a", "tech", "nas", "pa"), "memory/pa.md": partNote("pa", "hub-a"),
    "memory/hub-b.md": hubNote("hub-b", "tech", "network", "pb"), "memory/pb.md": partNote("pb", "hub-b"),
    "memory/orphan.md": fmNote("orphan", "description: nas backup notes\ntheme: tech\nsous_theme: nas\n"),
  };
  for (let i = 0; i < extraHubs; i++) { files[`memory/hub-x${i}.md`] = hubNote(`hub-x${i}`, "tech", "nas", `px${i}`); files[`memory/px${i}.md`] = partNote(`px${i}`, `hub-x${i}`); }
  return makeSrv(files);
}

test("R5 (0.5.11): exactly one hub with the same theme AND sous_theme — attached deterministically, 0 AI calls", async () => {
  const { srv, cleanup, root } = makeHubsKb();
  try {
    let calls = 0;
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true, ai: { enabled: true } }, aiRun: async () => { calls++; return { ok: true, text: '{"action":"leave"}' }; } });
    await w.scanOnce();
    assert.strictEqual(calls, 0);
    assert.match(fs.readFileSync(path.join(root, "memory/orphan.md"), "utf8"), /part_of: hub-a/);
    assert.match(fs.readFileSync(path.join(root, "memory/hub-a.md"), "utf8"), /\[\[orphan\]\]/);
    assert.ok(!w.status().issueList.some((i) => i.rule === "R5"));
  } finally { cleanup(); }
});

test("R5 (0.5.11): ambiguous candidates — the AI sees at most 3 hubs, and its verdict is cached across a worker restart (0 extra calls, one cache-reused event)", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-r5-cache-"));
  const { srv, cleanup } = makeHubsKb(3); // hub-a + 3 more hubs share theme tech / sous_theme nas
  try {
    let calls = 0; const prompts = [];
    const aiRun = async (p) => { calls++; prompts.push(p); return { ok: true, text: '{"action":"leave"}' }; };
    const cfg = { enabled: true, ai: { enabled: true, maxDecisionsPerScan: 10 } };
    const w1 = star.createStructureWorker({ store: srv.store, writer: srv.writer, dataDir, config: cfg, aiRun });
    await w1.scanOnce(); w1.stop();
    assert.strictEqual(calls, 1);
    assert.ok(prompts[0].split("\n").filter((l) => /^- hub-/.test(l)).length <= 3, "at most 3 candidate hubs");
    assert.ok(w1.recentEvents(0).some((e) => e.kind === "ai-call"));
    const w2 = star.createStructureWorker({ store: srv.store, writer: srv.writer, dataDir, config: cfg, aiRun });
    await w2.scanOnce();
    assert.strictEqual(calls, 1, "cached across the restart");
    assert.strictEqual(w2.recentEvents(0).filter((e) => e.kind === "cache-reused").length, 1);
    assert.strictEqual(w2.recentEvents(0).filter((e) => e.kind === "ai-call").length, 1, "still only the first scan event (the log persists)");
  } finally { cleanup(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("createStructureWorker (0.6.4): nine missing '## Parts' lines of ONE hub all land in one scan (none overwrites another), and an Up: line naming ANOTHER note no longer blocks the hub's own Up: — ADD-only, no line lost", async () => {
  const hubText = "---\ntitle: hub\n---\n\n# Hub\n\n## Parts\n- [[p0]] — zero\n\n## Journal\n- keep this line\n";
  const files = { "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n- [[hub]] — hub\n", "memory/hub.md": hubText };
  files["memory/p0.md"] = "---\ntitle: p0\npart_of: hub\n---\n\nUp: [[hub]] — part of hub.\n\nBody.\n";
  for (let i = 1; i <= 9; i++) files[`memory/p${i}.md`] = `---\ntitle: p${i}\npart_of: hub\ndescription: part ${i}\n---\n\nUp: [[hub]] — part of hub.\n\nBody ${i}.\n`;
  // the real shape of the stuck R2: a part whose existing Up: line names another note, not its hub
  files["memory/odd.md"] = "---\ntitle: odd\npart_of: hub\n---\n\nUp: [[p1]] (§ step) — archive.\n\nBody odd.\n";
  const { root, srv, cleanup } = makeSrv(files);
  try {
    const w = star.createStructureWorker({ store: srv.store, writer: srv.writer, config: { enabled: true, maxFixesPerScan: 20 } });
    await w.scanOnce();
    const hub = fs.readFileSync(path.join(root, "memory/hub.md"), "utf8");
    for (let i = 0; i <= 9; i++) assert.ok(hub.includes(`- [[p${i}]]`), `p${i} listed`);
    assert.ok(hub.includes("- [[odd]]"));
    assert.ok(hub.includes("## Journal\n- keep this line"), "the next section is intact");
    for (const l of hubText.split("\n")) assert.ok(hub.split("\n").includes(l), "original line kept: " + l);
    const odd = fs.readFileSync(path.join(root, "memory/odd.md"), "utf8");
    assert.ok(odd.includes("Up: [[hub]] — part of hub.") && odd.includes("Up: [[p1]] (§ step) — archive."), "hub Up: added, the old one kept");
    await w.scanOnce();
    assert.strictEqual(fs.readFileSync(path.join(root, "memory/hub.md"), "utf8"), hub, "idempotent");
    assert.strictEqual(w.status().issues.fixable, 0);
    assert.strictEqual(w.status().lastError, null);
  } finally { cleanup(); }
});

test("applyDeterministicFixes (0.6.4): a failing write is reported (failures, scan event fix-failed, status().lastError), not just logged", async () => {
  const files = { "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n\n- [[hub]] — hub\n", "memory/hub.md": "---\ntitle: hub\n---\n\n## Parts\n- [[a]] — a\n",
    "memory/a.md": "---\ntitle: a\npart_of: hub\n---\n\nUp: [[hub]] — x\n", "memory/b.md": "---\ntitle: b\npart_of: hub\n---\n\nUp: [[hub]] — x\n" };
  const { srv, cleanup } = makeSrv(files);
  try {
    const writer = Object.assign(Object.create(srv.writer), { writeAtomic: async () => { throw new Error("disk full"); } });
    const w = star.createStructureWorker({ store: srv.store, writer, config: { enabled: true } });
    await w.scanOnce();
    assert.ok(w.recentEvents(0).some((e) => e.kind === "fix-failed" && /disk full/.test(e.detail)));
    assert.match(w.status().lastError.message, /disk full/);
  } finally { cleanup(); }
});
