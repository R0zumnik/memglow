"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const guard = require("../scripts/check-private.js");

test("check-private: an invented word list, private addresses and job paths", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mg-private-"));
  try {
    const list = path.join(root, "words.txt"); // not tracked
    fs.writeFileSync(list, "# invented\nZorblax\nquai des brumes\n");
    // Built here so that this file does not trip the guard itself.
    const ip = ["192", "168", "7", "23"].join("."), jobs = "/home/someone/" + ".claude/jobs/ab12";
    fs.writeFileSync(path.join(root, "a.md"), "Zörblax wrote it.\nzorblaxes are fine.\n" + ip + "\n" + jobs + "\n192.0.2.10 and 10.0.0.2\n");
    execFileSync("git", ["-C", root, "init", "-q"]);
    execFileSync("git", ["-C", root, "add", "a.md"]);
    const generic = ["a.md:3: private network address", "a.md:4: path into a .claude/jobs folder"];
    assert.deepStrictEqual(guard.run(root, {}), generic, "without the variable: no word is looked for");
    assert.deepStrictEqual(guard.run(root, { MEMGLOW_PRIVATE_WORDS: list }),
      ["a.md:1: entry at line 2 of the private word list", ...generic]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
