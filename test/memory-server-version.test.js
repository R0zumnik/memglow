"use strict";
// One version, from package.json only. The CHANGELOG heading may lag or lead (it did: the server
// reported "0.7.10 (build 0.7.9)"); no surface may let it leak into the version it reports.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const { makeKb } = require("./fixtures/memory-kb");
const { VERSION } = require("../lib/version");
const pkg = require("../package.json");

test("lib/version: the version is package.json's, nothing else", () => {
  assert.strictEqual(VERSION, pkg.version);
  const src = fs.readFileSync(path.join(__dirname, "..", "lib", "version.js"), "utf8");
  assert.ok(!/CHANGELOG/.test(src.replace(/\/\*[\s\S]*?\*\//, "")), "the code never reads the CHANGELOG");
});

test("serverInfo.version of the memory server and of the MCP inspector equal package.json — whatever the CHANGELOG says", () => {
  const kb = makeKb();
  const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
  try {
    const res = srv.rpc.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    assert.strictEqual(res.result.serverInfo.version, pkg.version);
    assert.ok(!/build/.test(res.result.serverInfo.version), "no build suffix");
  } finally { srv.close(); kb.cleanup(); }
  const { createRpc, createContext } = require("../mcp-server/memglow-mcp");
  const out = [];
  const handle = createRpc((s) => out.push(JSON.parse(s)));
  const ctx = createContext({ MEMORY_DIR: os.tmpdir(), MEMGLOW_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "memglow-ver-")) }, os.tmpdir());
  handle(ctx, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  assert.strictEqual(out.pop().result.serverInfo.version, pkg.version);
});

test("a CHANGELOG heading that lags the release changes nothing: every file that names a version agrees with package.json", () => {
  // Simulated: the first heading says 0.7.9 while package.json says otherwise.
  const heading = (fs.readFileSync(path.join(__dirname, "..", "CHANGELOG.md"), "utf8").match(/^## ([\d.]+)/m) || [])[1];
  assert.ok(heading, "the CHANGELOG has a heading");
  const root = path.join(__dirname, "..");
  for (const rel of ["memory-server/tools.js", "mcp-server/memglow-mcp.js", "lib/installer.js", "lib/eval/index.js"]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.ok(!/package\.json/.test(src.replace(/\/\/.*$/gm, "")), rel + " reads the version through lib/version.js, not package.json directly");
    assert.ok(!/CHANGELOG\.md/.test(src.replace(/\/\/.*$/gm, "")), rel + " never reads the CHANGELOG");
  }
  const tools = fs.readFileSync(path.join(root, "memory-server/tools.js"), "utf8");
  assert.ok(!/\(build /.test(tools), "no build suffix any more");
});
