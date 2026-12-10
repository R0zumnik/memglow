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
const { spawn } = require("child_process");
const { ensureRoot } = require("../memory-server/memglow-memory-server");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "memglow-first-run-"));

test("memory server: a missing --root is created when writes are on (one folder, under the home folder), only warned about otherwise, refused when it is a file", () => {
  const home = tmp();
  try {
    const root = path.join(home, "knowledge");
    const ro = ensureRoot(root, true, home);
    assert.strictEqual(ro.created, false);
    assert.match(ro.message, /WARNING: the notes folder .*knowledge does not exist/);
    assert.ok(!fs.existsSync(root), "a read-only server creates nothing");
    const rw = ensureRoot(root, false, home);
    assert.strictEqual(rw.created, true);
    assert.match(rw.message, /created the notes folder/);
    assert.ok(fs.statSync(root).isDirectory());
    assert.deepStrictEqual(ensureRoot(root, false, home), { created: false });
    fs.writeFileSync(path.join(home, "file"), "x");
    assert.match(ensureRoot(path.join(home, "file"), false, home).error, /is a file, not a folder/);
    assert.match(ensureRoot(path.join(home, "file", "sub"), false, home).message, /WARNING: .* is not created/);
    // 0.7.6 review: a typo'd path is never built: not a tree of folders, not outside the home folder.
    const deep = ensureRoot(path.join(home, "a", "b"), false, home);
    assert.strictEqual(deep.created, false);
    assert.match(deep.message, /its parent folder does not exist/);
    assert.ok(!fs.existsSync(path.join(home, "a")));
    const other = tmp();
    try {
      const outside = ensureRoot(path.join(other, "knowlege"), false, home);
      assert.strictEqual(outside.created, false);
      assert.match(outside.message, /outside your home folder/);
      assert.ok(!fs.existsSync(path.join(other, "knowlege")));
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("memory server: started on a folder that does not exist, the first write and the first search work", async () => {
  const home = tmp();
  try {
    const root = path.join(home, "knowledge");
    const child = spawn(process.execPath, [path.join(__dirname, "..", "bin", "memglow.js"), "memory-server", "--root", root, "--stdio", "--read-write", "--kebab-filenames"],
      { env: { PATH: process.env.PATH, HOME: home }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", errText = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { errText += d; });
    const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    send(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    send(2, "tools/call", { name: "write_note", arguments: { title: "Coffee order", directory: "prefs", content: "I drink a flat white with oat milk." } });
    // The search is sent once the write has answered (a write is asynchronous).
    await new Promise((ok, ko) => {
      const t = setTimeout(() => ko(new Error("no answer to the write: " + out + errText)), 20000);
      child.stdout.on("data", () => { if (/"id":2/.test(out)) { clearTimeout(t); ok(); } });
    });
    send(3, "tools/call", { name: "search_notes", arguments: { query: "oat milk" } });
    child.stdin.end();
    await new Promise((ok) => child.on("close", ok));
    const answers = Object.fromEntries(out.trim().split("\n").map((l) => JSON.parse(l)).map((a) => [a.id, a.result]));
    assert.strictEqual(answers[2].isError, false, JSON.stringify(answers[2]));
    assert.match(answers[2].content[0].text, /prefs\/coffee-order\.md/);
    assert.match(answers[3].content[0].text, /Coffee order/);
    assert.match(errText, /created the notes folder .*knowledge \(it did not exist\)/);
    assert.ok(fs.existsSync(path.join(root, "prefs", "coffee-order.md")));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
