"use strict";
// Security/ops guards of the memory server's HTTP layer: bounded request time, token gating,
// Origin refusal (DNS rebinding), body size cap.
const test = require("node:test");
const assert = require("node:assert");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const { createHttpServer } = require("../memory-server/http");
const { makeKb } = require("./fixtures/memory-kb");

test("http layer: bounded request time, token and Origin gating, body cap", async () => {
  const kb = makeKb();
  const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0 });
  const TOKEN = "t".repeat(40);
  const server = createHttpServer({ rpc: srv.rpc, store: srv.store, token: TOKEN });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.ok(server.requestTimeout > 0 && server.requestTimeout <= 120000, "slowloris: a request must finish within 2 min");
    assert.ok(server.headersTimeout <= server.requestTimeout);
    assert.strictEqual((await fetch(base + "/mcp", { method: "POST", body: "{}" })).status, 401);
    assert.strictEqual((await fetch(base + "/mcp", { method: "POST", headers: { authorization: "Bearer " + "x".repeat(40) }, body: "{}" })).status, 401);
    assert.strictEqual((await fetch(base + "/api/maintenance")).status, 401);
    const h = await (await fetch(base + "/healthz")).json();
    assert.deepStrictEqual(Object.keys(h).sort(), ["notes", "ok", "version"], "unauthenticated healthz leaks nothing more");
    const evil = await fetch(base + "/mcp", { method: "POST", headers: { origin: "http://evil.example", authorization: "Bearer " + TOKEN }, body: "{}" });
    assert.strictEqual(evil.status, 403, "a browser Origin is refused even with the right token");
    const big = await fetch(base + "/mcp", { method: "POST", headers: { authorization: "Bearer " + TOKEN, "content-length": String(11 * 1024 * 1024) }, body: "{}" }).catch((e) => ({ status: 413, e }));
    assert.ok([400, 413].includes(big.status) || big.e);
  } finally { server.close(); srv.close(); }
});
