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
const cli = require("../bin/memglow");
const installer = require("../lib/installer");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "memglow-first-run-"));
const noNet = async () => { throw new Error("fetch failed"); };

/** Runs cmdInit with console captured and no MEMGLOW_* variable of the host. */
async function runInit(opts) {
  const lines = [];
  const log = console.log, err = console.error;
  console.log = (...a) => lines.push(a.join(" ")); console.error = console.log;
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^MEMGLOW_|^MEMORY_DIR$|^npm_command$/.test(k)) delete process.env[k];
  try { return { code: await cli.cmdInit({ yes: true, agents: "none", fetchImpl: noNet, ...opts }), out: lines.join("\n") }; }
  finally { console.log = log; console.error = err; Object.assign(process.env, saved); }
}

test("init: --dir of a folder that does not exist yet creates it and says so", async () => {
  const home = tmp();
  try {
    const dir = path.join(home, "my notes");
    const r = await runInit({ home, dir });
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(fs.statSync(dir).isDirectory());
    assert.match(r.out, /memglow is set up for .*my notes \(folder created, empty for now\)/);
    assert.match(r.out, /! Notes folder: .* has no \.md file yet\n\s+→ Normal for a new memory/);
    // A second run on the folder that now exists does not claim to create it.
    const again = await runInit({ home, dir });
    assert.strictEqual(again.code, 0);
    assert.doesNotMatch(again.out, /folder created/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("init: no notes anywhere and no --dir starts ~/notes instead of stopping on an error", async () => {
  const home = tmp();
  try {
    const r = await runInit({ home });
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /no basic-memory project or Obsidian vault found: starting a new notes folder, .*notes/);
    assert.ok(fs.statSync(path.join(home, "notes")).isDirectory());
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, ".memglow", "memglow.config.json"), "utf8")).memoryDir, path.join(home, "notes"));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("init: the last lines give the memory server and Claude Code commands with this computer's paths", async () => {
  const home = tmp();
  try {
    const dir = path.join(home, "notes");
    const r = await runInit({ home, dir });
    assert.match(r.out, /Next: start the viewer with `memglow` and open http:\/\/127\.0\.0\.1:4747/);
    assert.ok(r.out.includes(`memglow memory-server --root ${dir} --listen 127.0.0.1:8000 --read-write --levers --kebab-filenames`), r.out);
    const m = /claude mcp add-json memglow '(\{.*\})'/.exec(r.out);
    assert.ok(m, r.out);
    const entry = JSON.parse(m[1]);
    assert.deepStrictEqual(Object.keys(entry), ["type", "url", "headersHelper"]);
    assert.strictEqual(entry.url, "http://127.0.0.1:8000/mcp");
    // The helper named is a file init really installed: nothing to replace by hand.
    const helper = entry.headersHelper.replace(/^node /, "");
    assert.ok(fs.existsSync(helper), helper);
    assert.doesNotMatch(r.out, /\/path\/to\//);
    // No secret in what init prints: the token file's content never appears.
    const tok = fs.readFileSync(path.join(home, ".memglow", "token"), "utf8").trim();
    assert.ok(tok.length >= 32 && !r.out.includes(tok));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("init: paths with a space or a quote are quoted for the shell; npx users are told `npx memglow`", () => {
  const lines = cli.memoryServerLines("/home/a b", "/home/a b/it's notes", "npx memglow").join("\n");
  assert.ok(lines.includes(`npx memglow memory-server --root '/home/a b/it'\\''s notes' --listen`), lines);
  const m = /add-json memglow '(.*)'$/m.exec(lines);
  assert.strictEqual(JSON.parse(m[1]).headersHelper, 'node "/home/a b/.memglow/app/hooks/memglow-headers.js"');
});

test("installer.init: a missing folder is still refused unless the caller asked to create it; a file is never a notes folder", async () => {
  const home = tmp();
  try {
    await assert.rejects(installer.init({ home, dir: path.join(home, "nowhere"), agents: "none" }), /no notes folder found/);
    assert.ok(!fs.existsSync(path.join(home, "nowhere")));
    fs.writeFileSync(path.join(home, "a-file"), "x");
    await assert.rejects(installer.init({ home, dir: path.join(home, "a-file"), agents: "none", createDir: true }), /is a file, not a folder/);
    await assert.rejects(installer.init({ home, dir: path.join(home, "a-file", "sub"), agents: "none", createDir: true }), /cannot create the notes folder/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
