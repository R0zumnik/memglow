"use strict";
// 0.7.13 — the crash matrix of automatic maintenance. Each change (journal, split of a hub, split of
// a part, archive, structure) runs once; after every step it takes on disk, the notes folder is
// copied: that copy is what a process killed there leaves. Each copy is then restarted as it is, and
// after an edit of each file of the change (a line added, lines taken out, the file deleted or
// renamed), and once more killed at every step of its own recovery.
// The one rule: every line of the original notes is in a live note, and so is the owner's edit;
// only what the owner took out may be gone.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const auto = require("../lib/auto-split");
const archive = require("../lib/auto-archive");
const star = require("../lib/star-audit");
const engine = require("../lib/split-engine");

const NOW = Date.parse("2026-12-23T12:00:00Z");
const FM = (x = "") => "---\ntitle: t\ntheme: home\n" + x + "---\n\n";
const day = (i) => "2026-10-" + String(i).padStart(2, "0");
const words = (i, n = 30) => Array.from({ length: n }, (_, k) => "leaf" + i + "x" + k).join(" ");
const entry = (i) => `## ${day(i)} entry ${i}\n${words(i)}\n\n`;
const EDIT = "The owner edits this note.";

const open = (root) => createMemoryServer({ root, readOnly: false, watch: false, pollMs: 0, fsync: false });
function write(root, notes) { for (const [r, t] of Object.entries(notes)) { fs.mkdirSync(path.dirname(path.join(root, r)), { recursive: true }); fs.writeFileSync(path.join(root, r), t); } }
const files = (root) => fs.readdirSync(path.join(root, "memory")).filter((f) => f.endsWith(".md")).sort();
const live = (root) => files(root).map((f) => fs.readFileSync(path.join(root, "memory", f), "utf8"));
/** The lines that must survive; a hub's line for its log may have been continued. */
function lost(originals, root, removed = new Set()) {
  const have = live(root).flatMap((t) => t.split("\n")).map((l) => l.trimEnd()), all = new Set(have);
  return originals.flatMap((t) => (engine.splitFM(t).body || "").split("\n")).map((l) => l.trimEnd()).filter((l) => l && !all.has(l) && !removed.has(l) && !(/^- \[\[[^\]]+-log(-\d+)?\]\]/.test(l) && [...have, ...removed].some((x) => x.startsWith(l))));
}
/** What an owner may do to a note between the crash and the restart. → the lines they removed. */
const OWNER = {
  append: (p) => fs.appendFileSync(p, "\n" + EDIT + "\n"),
  insert: (p) => fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/\n---\n/, "\n---\n\n" + EDIT + "\n")),
  cut: (p) => { const l = fs.readFileSync(p, "utf8").split("\n"), body = l.indexOf("---", 1) + 1, from = body + Math.ceil((l.length - body) / 2); fs.writeFileSync(p, l.slice(0, from).join("\n") + "\n"); return l.slice(from); },
  delete: (p) => { const l = fs.readFileSync(p, "utf8").split("\n"); fs.unlinkSync(p); return l; },
  rename: (p) => fs.renameSync(p, path.join(path.dirname(p), "renamed-by-owner.md")),
};
/** A copy of the folder as it is now, its intent files naming the copy as their root. */
function copyOf(root) {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-crash-"));
  fs.cpSync(root, to, { recursive: true });
  const j = path.join(to, ".memglow-journal");
  if (fs.existsSync(j)) for (const f of fs.readdirSync(j)) { const p = path.join(j, f); fs.writeFileSync(p, fs.readFileSync(p, "utf8").split(JSON.stringify(root)).join(JSON.stringify(to))); }
  return to;
}
/** Runs `fn`, and copies `root` after each step on disk (a rename, a link, a removal). → the copies. */
async function snapshots(root, fn) {
  const real = {}, out = [];
  for (const k of ["rename", "link", "unlink"]) {
    real[k] = fs.promises[k];
    fs.promises[k] = async (...a) => { const r = await real[k](...a); if (String(a[a.length - 1]).startsWith(root + path.sep) && !(k === "unlink" && /\.mg-/.test(a[0]))) out.push({ at: `${k} ${path.relative(root, String(a[a.length - 1]))}`, dir: copyOf(root) }); return r; };
  }
  try { await fn(); } finally { Object.assign(fs.promises, real); }
  return out;
}
async function restart(root) { const s = open(root); await s.ready; const r = await s.recovery(); s.close(); return r.map((x) => x.outcome); }

const rules = `## Rules\n${words(90, 60)}\n`;
const index = { "memory/MEMORY.md": FM() + "## Home\n- [[garden]] — g\n" };
const tools = { "memory/garden-tools.md": FM("part_of: garden\n") + "Up: [[garden]] — tools.\n\nSpade.\n" };
const parts = "## Parts\n- [[garden-tools]] — tools\n";
const plan = { hub_summary: "Split in two.", parts: [{ slug: "a", description: "a", sections: ["Alpha"] }, { slug: "b", description: "b", sections: ["Beta"] }] };
const body = `Intro of the garden.\n\n## Alpha\n${words(1)}\n\n## Beta\n${words(2)}\n\n## Gamma\n${words(3)}\n`;
const worker = (s) => auto.createAutoSplitWorker({ store: s.store, writer: s.writer, config: { enabled: true, journal: true, thresholdTokens: 400, idleMinutes: 0 }, env: {}, now: () => NOW, aiRun: async () => ({ ok: false, error: "no AI" }) });
const roll = async (s) => { const w = worker(s); await w.runScan(); await w.tick(); };
const split = (id) => async (s) => { const r = await engine.splitNote({ store: s.store, writer: s.writer, project: "main", identifier: id, plan, now: NOW }); assert.ok(r.ok, JSON.stringify(r.errors)); };

const CHANGES = {
  "journal, new logs": { notes: { ...index, ...tools, "memory/garden.md": FM() + "Garden.\n\n" + [1, 2, 3, 4, 5, 6].map(entry).join("") + parts }, run: roll, wrote: "garden-log" },
  "journal, a log that exists": {
    notes: { ...index, ...tools, "memory/garden.md": FM() + "Garden.\n\n" + [1, 2, 3, 4, 5, 6].map(entry).join("") + parts }, wrote: "garden-log",
    before: async (s, root) => { await roll(s); const f = path.join(root, "memory/garden.md"); fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("## Parts", [7, 8, 9, 10].map(entry).join("") + "## Parts")); s.store.refreshNote("memory/garden.md"); }, run: roll,
  },
  "split of a hub": { notes: { ...index, ...tools, "memory/garden.md": FM() + body + "\n" + parts }, run: split("garden"), wrote: "garden-a" },
  "split of a part": { notes: { ...index, "memory/garden.md": FM() + "Garden.\n\n" + parts, "memory/garden-tools.md": FM("part_of: garden\n") + "Up: [[garden]] — tools.\n\n" + body }, run: split("garden-tools"), wrote: "garden-tools-a" },
  "archive": {
    notes: { ...index, ...tools, "memory/garden.md": FM() + `## 2025-01-05 closed\n${words(1, 60)}\n\n${rules}`, "memory/garden-archive.md": FM("part_of: garden\n") + "Up: [[garden]] — x.\n\n## 2024-01-01 older\nolder text\n" }, wrote: "garden",
    run: async (s) => { const w = archive.createArchiveWorker({ store: s.store, writer: s.writer, config: { enabled: true, provider: "anthropic", includeFolders: ["memory"], minTokens: 10, idleMinutes: 0 }, env: {}, now: () => NOW, aiRun: async () => ({ ok: true, text: '{"sections":["S1"],"reason":"closed"}' }) }); assert.strictEqual((await w.scanOnce()).length, 1); w.stop(); },
  },
  "structure": {
    notes: { ...index, ...tools, "memory/garden.md": FM() + "Garden.\n\n" + parts, "memory/shed.md": FM() + "A lonely note.\n" }, wrote: "shed",
    run: async (s) => {
      const notes = star.recordsFrom(s.store.notes()), indexId = (notes.find((n) => /memory$/i.test(n.id)) || {}).id;
      await star.judgeIssues({ store: s.store, writer: s.writer, cfg: { ai: { enabled: true, provider: "anthropic", maxDecisionsPerScan: 10, timeoutMs: 1000 } }, env: {}, dataDir: null, log: () => {}, indexId, notes, issues: star.audit({ notes, indexId, archiveFolder: "archive" }), aiRun: async () => ({ ok: true, text: JSON.stringify({ action: "attach", hub: "garden", hook: "the shed" }) }) });
    },
  },
};

for (const [name, c] of Object.entries(CHANGES)) {
  test(`crash matrix: ${name}`, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-crash-"));
    const made = [root];
    const count = { cases: 0 }, outcomes = {};
    try {
      write(root, c.notes);
      const s = open(root);
      if (c.before) await c.before(s, root);
      const originals = live(root), names = files(root), before = originals.join("\0");
      const snaps = await snapshots(root, () => c.run(s));
      s.close();
      assert.notStrictEqual(live(root).join("\0"), before, "the change did something");
      assert.ok(files(root).includes(c.wrote + ".md"));
      assert.deepStrictEqual(lost(originals, root), []);
      assert.ok(snaps.length >= 5, "intent, each file, the mark, its removal: " + snaps.map((x) => x.at).join(", "));
      const touched = files(root).filter((f, i) => !names.includes(f) || originals[names.indexOf(f)] !== live(root)[i]);
      made.push(...snaps.map((x) => x.dir));
      const check = async (dir, what, edited, removed) => {
        const out = await restart(dir);
        count.cases++; for (const o of out.length ? out : ["nothing to settle"]) outcomes[o] = (outcomes[o] || 0) + 1;
        assert.deepStrictEqual(lost(originals, dir, removed), [], `${what}: ${out}`);
        if (edited) assert.ok(fs.readFileSync(path.join(dir, "memory", edited), "utf8").includes(EDIT), what + ": the edit is there");
        const after = live(dir).join("\0");
        await restart(dir);
        assert.strictEqual(live(dir).join("\0"), after, what + ": a second start changes nothing");
      };
      for (const { at, dir } of snaps) {
        for (const f of [null, ...touched, "all"]) {
          const targets = f === "all" ? touched.filter((x) => fs.existsSync(path.join(dir, "memory", x))) : f ? [f] : [];
          if (targets.some((x) => !fs.existsSync(path.join(dir, "memory", x)))) continue;
          for (const how of f === "all" ? ["append", "insert"] : f ? Object.keys(OWNER) : ["none"]) {
            const d = copyOf(dir); made.push(d);
            const taken = new Set();
            for (const x of targets) for (const l of OWNER[how](path.join(d, "memory", x)) || []) taken.add(l.trimEnd());
            // What the owner took out of one note and is still in another one must not go with it.
            for (const l of live(d).flatMap((x) => x.split("\n"))) taken.delete(l.trimEnd());
            const moved = path.join(d, "memory", "renamed-by-owner.md"), text = how === "rename" ? fs.readFileSync(moved, "utf8") : null;
            await check(d, `stopped after "${at}", ${how} ${f || ""}`, how === "append" || how === "insert" ? targets[0] : null, taken);
            if (text != null) assert.strictEqual(fs.readFileSync(moved, "utf8"), text, "a renamed note is the owner's: not touched");
          }
        }
        // Killed again, at every step of the recovery itself (the hub edited, then not).
        for (const f of [null, touched.find((x) => names.includes(x))]) {
          const d = copyOf(dir); made.push(d);
          if (f) fs.appendFileSync(path.join(d, "memory", f), "\n" + EDIT + "\n");
          const again = await snapshots(d, () => restart(d));
          made.push(...again.map((x) => x.dir));
          for (const x of again) await check(x.dir, `stopped after "${at}", then during the recovery after "${x.at}"`, f);
        }
      }
      t.diagnostic(`${snaps.length} stops, ${count.cases} cases: ${JSON.stringify(outcomes)}`);
    } finally { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); }
  });
}
