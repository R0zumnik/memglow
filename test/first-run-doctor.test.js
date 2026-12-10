"use strict";
// The first run of a new user who has no notes yet (docs/LOOP-JOURNAL-PRODUCT.md, round 1):
// `memglow init` starts a notes folder instead of stopping, prints the next commands with real
// paths, the memory server creates a missing --root when it may write, and `memglow doctor`
// says when notes have file names the viewer does not show.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const doctor = require("../lib/doctor");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "memglow-first-run-"));
const noNet = async () => { throw new Error("fetch failed"); };

test("doctor: notes whose file name the viewer does not show are counted, with what to do", async () => {
  const home = tmp();
  try {
    const mhome = path.join(home, ".memglow"), dir = path.join(home, "notes");
    fs.mkdirSync(mhome); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(mhome, "memglow.config.json"), JSON.stringify({ memoryDir: dir }));
    fs.writeFileSync(path.join(dir, "coffee-order.md"), "# a\n");
    const run = () => doctor.runChecks({ env: { PATH: process.env.PATH }, cwd: home, home: mhome, fetchImpl: noNet, ai: false });
    assert.strictEqual((await run()).checks.find((c) => c.id === "notes").status, "ok");
    fs.writeFileSync(path.join(dir, "Coffee order.md"), "# b\n");
    fs.writeFileSync(path.join(dir, "été.md"), "# c\n");
    const c = (await run()).checks.find((x) => x.id === "notes");
    assert.strictEqual(c.status, "warn");
    assert.match(c.detail, /3 Markdown notes\), 2 with a file name the viewer does not show/);
    assert.match(c.fix, /--kebab-filenames/);
    assert.deepStrictEqual(doctor.scanNotes(dir), { notes: 3, hidden: 2 });
    assert.strictEqual(doctor.countNotes(dir), 3);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("doctor: a memory server started as the quick start says is found, even though the viewer is not linked to it", async () => {
  const home = tmp();
  try {
    const mhome = path.join(home, ".memglow"), dir = path.join(home, "notes");
    fs.mkdirSync(mhome); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(mhome, "memglow.config.json"), JSON.stringify({ memoryDir: dir }));
    fs.writeFileSync(path.join(dir, "a.md"), "# a\n");
    const asked = [];
    const local = async (u) => {
      asked.push(String(u));
      if (String(u) === "http://127.0.0.1:8000/healthz") return { ok: true, status: 200, json: async () => ({ version: "0.7.5", notes: 1, readOnly: false }) };
      throw new Error("fetch failed");
    };
    const run = (fetchImpl, extra = {}) => doctor.runChecks({ env: { PATH: process.env.PATH }, cwd: home, home: mhome, fetchImpl, ai: false, ...extra });
    const found = (await run(local)).checks.find((c) => c.id === "memory-server");
    assert.strictEqual(found.status, "ok");
    assert.match(found.detail, /running at http:\/\/127\.0\.0\.1:8000 · v0\.7\.5 · 1 note · read-write \(not linked to the viewer\)/);
    assert.match(found.fix, /MEMGLOW_MEMORY_URL=http:\/\/127\.0\.0\.1:8000/);
    const r = await run(noNet);
    const none = r.checks.find((c) => c.id === "memory-server");
    assert.strictEqual(none.status, "skip");
    assert.match(none.detail, /none found at http:\/\/127\.0\.0\.1:8000/);
    assert.strictEqual(r.failed, 0, "still optional: never a failure");
    // Something else on that port (not a memglow memory server) is not mistaken for one.
    const other = async () => ({ ok: true, status: 200, json: async () => ({ hello: 1 }) });
    assert.strictEqual((await run(other)).checks.find((c) => c.id === "memory-server").status, "skip");
    // The checks at the end of `init` (viewer: false) make no network request at all.
    asked.length = 0;
    await run(local, { viewer: false });
    assert.deepStrictEqual(asked, []);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
