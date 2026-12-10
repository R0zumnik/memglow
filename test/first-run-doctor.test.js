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
