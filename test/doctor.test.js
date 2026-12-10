"use strict";
// `memglow doctor` (lib/doctor.js): each check says what failed and what to change; the last
// step of `memglow init` runs the same checks.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const doctor = require("../lib/doctor");
const cli = require("../bin/memglow");

function fakeHome({ notes = 2, assistant = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-doctor-"));
  const home = path.join(root, ".memglow");
  const dir = path.join(root, "notes");
  fs.mkdirSync(home); fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
  for (let i = 0; i < notes; i++) fs.writeFileSync(path.join(dir, i ? "sub" : "", `n${i}.md`), "# n\n");
  fs.writeFileSync(path.join(home, "memglow.config.json"), JSON.stringify({ memoryDir: dir, port: 4999, ...(assistant ? { assistant } : {}) }));
  fs.writeFileSync(path.join(home, "token"), "a".repeat(48) + "\n");
  return { root, home, dir, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const by = (r, id) => r.checks.find((c) => c.id === id);
const noNet = async () => { throw new Error("fetch failed"); };
const cleanEnv = (extra = {}) => ({ PATH: process.env.PATH, ...extra });

test("doctor: a healthy set-up — every check named, the viewer not running is only a warning, nothing optional is a failure", async () => {
  const h = fakeHome();
  try {
    const r = await doctor.runChecks({ env: cleanEnv(), cwd: h.root, home: h.home, fetchImpl: noNet });
    assert.deepStrictEqual(r.checks.map((c) => c.id), ["node", "config", "notes", "data", "token", "viewer", "memory-server", "ai"]);
    assert.strictEqual(r.failed, 0);
    assert.match(by(r, "notes").detail, /2 Markdown notes/);
    assert.strictEqual(by(r, "viewer").status, "warn");
    assert.match(by(r, "viewer").fix, /Start it with `memglow`, then open http:\/\/127\.0\.0\.1:4999/);
    assert.strictEqual(by(r, "memory-server").status, "skip");
    assert.strictEqual(by(r, "ai").status, "skip");
    const text = doctor.format(r).join("\n");
    assert.match(text, /✓ Notes folder/);
    assert.match(text, /Nothing is broken\. 1 optional thing is off or not started/);
    // The viewer answers (200, or 401 behind a password): running.
    const up = await doctor.runChecks({ env: cleanEnv(), cwd: h.root, home: h.home, fetchImpl: async () => ({ status: 401 }) });
    assert.strictEqual(by(up, "viewer").status, "ok");
    assert.match(doctor.format(up).join("\n"), /Everything checked is in order/);
  } finally { h.done(); }
});

test("doctor: what is wrong is said with what to change — missing folder, no token, broken config", async () => {
  const h = fakeHome({ notes: 0 });
  try {
    let r = await doctor.runChecks({ env: cleanEnv(), cwd: h.root, home: h.home, fetchImpl: noNet, viewer: false });
    assert.strictEqual(by(r, "notes").status, "warn");
    assert.match(by(r, "notes").fix, /memglow init --dir/);
    fs.rmSync(h.dir, { recursive: true });
    fs.rmSync(path.join(h.home, "token"));
    r = await doctor.runChecks({ env: cleanEnv(), cwd: h.root, home: h.home, fetchImpl: noNet, viewer: false });
    assert.strictEqual(by(r, "notes").status, "fail");
    assert.match(by(r, "notes").detail, /does not exist/);
    assert.strictEqual(by(r, "token").status, "warn");
    assert.match(by(r, "token").fix, /memglow init/);
    assert.strictEqual(r.failed, 1);
    assert.match(doctor.format(r).join("\n"), /1 problem to fix \(✗\), 1 optional \(!\)\. Each arrow says what to do\./);
    fs.writeFileSync(path.join(h.home, "memglow.config.json"), "{ not json");
    r = await doctor.runChecks({ env: cleanEnv({ MEMGLOW_CONFIG: path.join(h.home, "memglow.config.json") }), cwd: h.root, home: h.home, fetchImpl: noNet });
    assert.strictEqual(by(r, "config").status, "fail");
    assert.strictEqual(r.checks.length, 2, "nothing else can be checked without a configuration");
  } finally { h.done(); }
});

test("doctor: memory server — unreachable, token refused, workers off, a worker stopped on a refused key", async () => {
  const h = fakeHome();
  const env = cleanEnv({ MEMGLOW_MEMORY_URL: "http://127.0.0.1:8000", MEMGLOW_MEMORY_TOKEN: "t" });
  const worker = (enabled, lastError = null) => ({ enabled, lastError, provider: "", model: "", keySet: false });
  const server = (maint) => async (url) => {
    const u = String(url);
    if (u.endsWith("/healthz")) return { ok: true, status: 200, json: async () => ({ readOnly: true, tokenRequired: true, version: "0.7.0", notes: 12 }) };
    if (u.endsWith("/api/maintenance")) return typeof maint === "number" ? { ok: false, status: maint } : { ok: true, status: 200, json: async () => maint };
    throw new Error("fetch failed");
  };
  const run = (fetchImpl) => doctor.runChecks({ env, cwd: h.root, home: h.home, fetchImpl, viewer: false });
  try {
    let r = await run(noNet);
    assert.strictEqual(by(r, "memory-server").status, "fail");
    assert.match(by(r, "memory-server").fix, /No answer at that address/);
    r = await run(server(401));
    assert.strictEqual(by(r, "memory-server").status, "ok");
    assert.match(by(r, "memory-server").detail, /v0\.7\.0 · 12 notes · read-only/);
    assert.match(by(r, "maintenance").fix, /refused the token\. Set MEMGLOW_MEMORY_TOKEN/);
    r = await run(server({ autoSplit: worker(false), structure: { ...worker(false), issues: {}, issueList: [] }, archive: worker(false) }));
    assert.strictEqual(by(r, "maintenance").status, "warn");
    assert.match(by(r, "maintenance").fix, /^Start the memory server with --read-write, then set MEMGLOW_AUTO_STRUCTURE=1/);
    r = await run(server({ autoSplit: worker(true, { t: "2026-11-04T02:14:00Z", message: "401 Invalid bearer token" }), structure: { ...worker(true), issues: {}, issueList: [] }, archive: worker(false) }));
    assert.strictEqual(by(r, "maintenance").status, "fail");
    assert.match(by(r, "maintenance").detail, /auto-split stopped: 401 Invalid bearer token/);
    r = await run(server({ autoSplit: worker(true), structure: { ...worker(true), issues: {}, issueList: [] }, archive: worker(false) }));
    assert.match(by(r, "maintenance").detail, /auto-split, structure guardian running/);
  } finally { h.done(); }
});

test("doctor: AI provider — tested only when the assistant is on, the error kept and turned into what to do", async () => {
  const h = fakeHome({ assistant: { enabled: true, provider: "anthropic", anthropic: { model: "claude-haiku-4-5" } } });
  try {
    const asked = [];
    const ok = await doctor.runChecks({ env: cleanEnv(), cwd: h.root, home: h.home, fetchImpl: noNet, viewer: false, testConnection: async (a) => { asked.push(a.id); return { ok: true, ms: 321 }; } });
    assert.deepStrictEqual(asked, ["anthropic"]);
    assert.match(by(ok, "ai").detail, /anthropic answered in 321 ms/);
    const bad = await doctor.runChecks({ env: cleanEnv(), cwd: h.root, home: h.home, fetchImpl: noNet, viewer: false, testConnection: async () => ({ ok: false, ms: 9, error: "401 invalid x-api-key" }) });
    assert.strictEqual(by(bad, "ai").status, "fail");
    assert.match(by(bad, "ai").detail, /anthropic: 401 invalid x-api-key/);
    assert.match(by(bad, "ai").fix, /key is missing or was refused/);
    const skipped = await doctor.runChecks({ env: cleanEnv(), cwd: h.root, home: h.home, fetchImpl: noNet, viewer: false, ai: false, testConnection: async () => { throw new Error("must not be called"); } });
    assert.strictEqual(by(skipped, "ai").status, "skip");
    assert.match(doctor.aiFix("ollama", "fetch failed"), /Start Ollama/);
    assert.match(doctor.aiFix("claude-code", "spawn claude ENOENT"), /`claude` command was not found/);
    assert.match(doctor.aiFix("claude-code", "Failed to authenticate. API Error: 401"), /not signed in/);
    assert.match(doctor.aiFix("openai-compatible", "404 model gpt-9 does not exist"), /does not know this model/);
    assert.match(doctor.aiFix("anthropic", "429 rate limit"), /quota or billing/);
    assert.match(doctor.memoryFix("bad-url"), /not a valid http or https address/);
  } finally { h.done(); }
});

test("cli: `memglow doctor` exits 1 only on a real problem; `memglow init --yes` ends with the checks and never calls the AI", async () => {
  const h = fakeHome({ assistant: { enabled: true, provider: "anthropic" } });
  const lines = [];
  const log = console.log, err = console.error;
  console.log = (...a) => lines.push(a.join(" ")); console.error = console.log;
  const env = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^MEMGLOW_|^MEMORY_DIR$/.test(k)) delete process.env[k];
  try {
    assert.strictEqual(await cli.cmdDoctor({ home: h.root, fetchImpl: noNet, testConnection: async () => ({ ok: true, ms: 1 }) }), 0);
    assert.strictEqual(await cli.cmdDoctor({ home: h.root, fetchImpl: noNet, testConnection: async () => ({ ok: false, error: "401" }) }), 1);
    assert.strictEqual(await cli.cmdDoctor({ home: h.root, noAi: true, fetchImpl: noNet, testConnection: async () => { throw new Error("no"); } }), 0);
    lines.length = 0;
    const code = await cli.cmdInit({ yes: true, home: h.root, dir: h.dir, agents: "none", fetchImpl: noNet, testConnection: async () => { throw new Error("no AI call with --yes"); } });
    assert.strictEqual(code, 0);
    const out = lines.join("\n");
    assert.match(out, /Checks:\n {2}✓ Node\.js/);
    assert.match(out, /✓ Notes folder: .*notes \(2 Markdown notes\)/);
    assert.match(out, /Next: start the viewer with `memglow` and open http:\/\/127\.0\.0\.1:4747/);
    assert.match(out, /Check again any time with `memglow doctor`/);
    lines.length = 0;
    // A folder that cannot be a notes folder (a file is in the way) is the error; one that only
    // does not exist yet is created (test/first-run.test.js).
    assert.strictEqual(await cli.cmdInit({ yes: true, home: h.root, dir: path.join(h.home, "token", "nowhere"), agents: "none" }), 1);
    assert.match(lines.join("\n"), /memglow init: cannot create the notes folder .*nowhere/);
  } finally { console.log = log; console.error = err; Object.assign(process.env, env); h.done(); }
});
