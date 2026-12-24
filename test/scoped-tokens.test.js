"use strict";
// Limited access tokens (memory-server/tokens.js, scoped.js): nothing out of scope gets out.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const { createHttpServer } = require("../memory-server/http");
const { allows, parseTokens, readTokensFile, createTokens, cli } = require("../memory-server/tokens");

const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
const GENERAL = "g".repeat(40), NEXT = "n".repeat(40), SALES = "c".repeat(40), ALL = "a".repeat(40);
const SECRET = /zanzibar|quokka|sales-audit|private-diary/i; // words that exist only in hidden notes, and their names

function setup(t, tokens) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mg-scope-")), file = path.join(root, "tokens.json"), kb = path.join(root, "kb");
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(kb, rel)), { recursive: true }); fs.writeFileSync(path.join(kb, rel), text); };
  put("memory/MEMORY.md", "---\ntitle: MEMORY\n---\n- [[private-diary]] — zanzibar\n- [[sales-main]] — sales\n");
  put("memory/work/acme/sales-main.md", "---\ntitle: sales-main\npart_of: private-diary\n---\n# SALES\npipeline budget\nSee [[sales-audit]] and [[Quokka Plan|the plan]], file sales-audit.md, [[sales-second]].\n- relates_to [[private-diary]]\n");
  put("memory/work/acme/sales-second.md", "---\ntitle: sales-second\n---\npipeline second, [[sales-main]]\n");
  put("memory/work/acme/sales-audit.md", "---\ntitle: sales-audit\n---\npipeline quokka flaw, [[sales-main]]\n");
  put("memory/work/acme/sales-audit-2.md", "---\ntitle: sales-audit-2\n---\npipeline quokka flaw two, [[sales-main]]\n");
  put("memory/work/acmes/other.md", "---\ntitle: other\n---\npipeline zanzibar\n");
  put("memory/home/private-diary.md", "---\ntitle: private-diary\n---\npipeline zanzibar [[sales-main]]\n");
  put("memory/home/plan.md", "---\ntitle: Quokka Plan\n---\npipeline\n");
  const write = (list) => { fs.writeFileSync(file, JSON.stringify({ tokens: list })); fs.chmodSync(file, 0o600); };
  write(tokens);
  const logs = [];
  const srv = createMemoryServer({ root: kb, watch: false, pollMs: 0, readOnly: false, fsync: false });
  const server = createHttpServer({ rpc: srv.rpc, store: srv.store, token: GENERAL, tokensFile: file, scopes: srv.scopes, log: (s) => logs.push(s) });
  t.after(() => { server.close(); server.closeAllConnections(); srv.close(); fs.rmSync(root, { recursive: true, force: true }); });
  let base;
  const up = new Promise((ok) => server.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${server.address().port}`; ok(); }));
  const get = async (p, tok) => { await up; return fetch(base + p, { headers: tok ? { authorization: "Bearer " + tok } : {} }); };
  const rpc = async (tok, method, params) => {
    await up;
    const r = await fetch(base + "/mcp", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    return { status: r.status, body: await r.text() };
  };
  const call = async (tok, name, args) => { const r = await rpc(tok, "tools/call", { name, arguments: args }); return r.body; };
  return { kb, file, put, write, logs, srv, get, rpc, call };
}
const sales = { name: "sales", sha256: sha(SALES), read: ["memory/work/acme"], exclude: ["memory/work/acme/sales-audit"] };

test("limited token: no answer names a hidden note or quotes its text", async (t) => {
  const s = setup(t, [sales]);
  const answers = [];
  for (const [n, a] of [["search_notes", { query: "pipeline" }], ["search_notes", { query: "pipeline", page_size: 50 }], ["search_notes", { query: "sales-main", search_type: "title" }],
    ["search_notes", { query: "sales*", search_type: "permalink" }], ["read_note", { identifier: "sales-main" }], ["read_note", { identifier: "sales-second" }],
    ["build_context", { url: "memory://sales-main", depth: 3 }], ["build_context", { url: "memory/*" }], ["recent_activity", { timeframe: "7d" }], ["recent_activity", { timeframe: "7d", depth: 3 }]]) {
    const out = await s.call(SALES, n, a);
    assert.doesNotMatch(out, SECRET, `${n} ${JSON.stringify(a)}`);
    assert.doesNotMatch(out, /acmes/, `${n}: a folder prefix stops at its boundary`);
    answers.push(out);
  }
  assert.match(answers[0], /sales-main/);
  assert.match(answers[4], /pipeline budget/);
  assert.match(answers[4], /sales-second/, "a link to a visible note is kept");
  const general = await s.call(GENERAL, "search_notes", { query: "zanzibar" });
  assert.match(general, /private-diary/, "the general token still sees everything");
  assert.match(await s.call(GENERAL, "read_note", { identifier: "sales-main" }), /sales-audit/, "…unmasked");
});

test("limited token: a hidden note answers exactly like one that does not exist", async (t) => {
  const s = setup(t, [sales]);
  const same = async (tool, key, hidden, ghost) => {
    const a = await s.call(SALES, tool, { [key]: hidden }), b = await s.call(SALES, tool, { [key]: ghost });
    const plain = (x, id) => x.split(id).join("X").split(id.replace("memory://", "")).join("X").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "T");
    assert.strictEqual(plain(a, hidden), plain(b, ghost), `${tool} ${hidden}`);
  };
  await same("read_note", "identifier", "private-diary", "private-dairy");
  await same("read_note", "identifier", "memory/home/private-diary", "memory/home/private-dairy");
  await same("read_note", "identifier", "memory/work/acme/sales-audit.md", "memory/work/acme/sales-audix.md");
  await same("read_note", "identifier", "../kb/memory/home/plan.md", "../kb/memory/home/plax.md");
  await same("build_context", "url", "memory://private-diary", "memory://private-dairy");
  await same("search_notes", "query", "zanzibar", "zanzibax");
});

test("limited token: other tools, writes and maintenance are refused", async (t) => {
  const s = setup(t, [sales]);
  const list = JSON.parse((await s.rpc(SALES, "tools/list")).body).result.tools.map((x) => x.name).sort();
  assert.deepStrictEqual(list, ["build_context", "read_note", "recent_activity", "search_notes"]);
  for (const n of ["write_note", "edit_note", "delete_note", "move_note", "read_content", "memory_core", "memory_index_level", "basic_memory_diagnostics", "list_directory", "fetch"]) {
    assert.match(await s.call(SALES, n, { identifier: "sales-main", path: "memory/MEMORY.md", title: "x", content: "x", directory: "memory" }), /Unknown tool/, n);
  }
  assert.ok(!fs.existsSync(path.join(s.kb, "memory/x.md")));
  assert.strictEqual((await s.get("/api/maintenance", GENERAL)).status, 200);
  assert.notStrictEqual((await s.get("/api/maintenance", SALES)).status, 200);
  assert.notStrictEqual((await s.get("/api/maintenance/events", SALES)).status, 200);
  assert.deepStrictEqual(Object.keys(await (await s.get("/healthz", SALES)).json()).sort(), ["ok", "version"], "no note count: it moves with the hidden notes");
});

test("limited token: the view follows the notes, and a note that becomes hidden disappears", async (t) => {
  const s = setup(t, [sales]);
  assert.match(await s.call(SALES, "read_note", { identifier: "sales-second" }), /pipeline second/);
  s.put("memory/work/acme/sales-second.md", "---\ntitle: sales-second\n---\nchanged body\n");
  s.srv.store.scan();
  assert.match(await s.call(SALES, "read_note", { identifier: "sales-second" }), /changed body/);
  fs.renameSync(path.join(s.kb, "memory/work/acme/sales-second.md"), path.join(s.kb, "memory/home/sales-second.md"));
  s.srv.store.scan();
  assert.doesNotMatch(await s.call(SALES, "read_note", { identifier: "sales-second" }), /changed body/);
  assert.doesNotMatch(await s.call(SALES, "read_note", { identifier: "sales-main" }), /sales-second/);
});

test("rotation: old and new general tokens both work, then one is revoked without a restart", async (t) => {
  const s = setup(t, [{ name: "general-next", sha256: sha(NEXT), full: true }, sales, { name: "everything", sha256: sha(ALL) }]);
  for (const k of [GENERAL, NEXT]) assert.match(await s.call(k, "read_note", { identifier: "private-diary" }), /zanzibar/);
  assert.strictEqual((await s.get("/api/maintenance", NEXT)).status, 200);
  assert.match(await s.call(ALL, "read_note", { identifier: "private-diary" }), /zanzibar/);
  assert.match(await s.call(ALL, "write_note", { title: "x", directory: "memory", content: "x" }), /Unknown tool/);
  s.write([sales]);
  await new Promise((ok) => setTimeout(ok, 2100));
  assert.strictEqual((await s.rpc(NEXT, "ping")).status, 401);
  assert.strictEqual((await s.rpc(SALES, "ping")).status, 200);
  assert.strictEqual((await s.rpc("x".repeat(40), "ping")).status, 401);
  const all = s.logs.join("\n");
  assert.match(all, /token "general-next" used by/);
  for (const k of [GENERAL, NEXT, SALES, ALL, sha(SALES)]) assert.ok(!all.includes(k), "no token nor fingerprint in the log");
});

test("an exclusion without a slash follows the note wherever it is moved", () => {
  const [e] = parseTokens({ tokens: [{ name: "a", sha256: sha("x"), exclude: ["Secret-Plan", "vault", "memory/work/x-"] }] }).entries;
  for (const rel of ["memory/home/secret-plan.md", "memory/archive/2026/secret-plan-part-2.md", "secret-plan.md", "memory/vault/a.md", "memory/work/x-1.md"]) assert.ok(!allows(e, rel), rel);
  for (const rel of ["memory/home/my-secret-plan.md", "memory/home/x-1.md", "memory/work/y.md"]) assert.ok(allows(e, rel), rel);
});

test("tokens file: any mistake refuses it whole; limited tokens close, full ones stay", (t) => {
  const h = sha("x"), ok = { name: "a", sha256: h };
  assert.ok(parseTokens({ tokens: [ok] }).entries);
  for (const bad of [{ ...ok, excludes: [] }, { ...ok, sha256: "zz" }, { ...ok, name: "general" }, { ...ok, write: true }, { ...ok, full: true, read: ["a"] }, { ...ok, read: [] }, { ...ok, read: ["../x"] },
    { ...ok, exclude: [""] }, { ...ok, tools: ["write_note"] }, { ...ok, tools: [] }, { ...ok, full: "yes" }]) assert.ok(parseTokens({ tokens: [bad] }).error, JSON.stringify(bad));
  assert.ok(parseTokens({ tokens: [ok, { name: "b", sha256: h }] }).error);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-tok-")), f = path.join(dir, "t.json");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(f, JSON.stringify({ tokens: [{ name: "n", sha256: sha(NEXT), full: true }, { name: "c", sha256: sha(SALES) }] }));
  fs.chmodSync(f, 0o644);
  assert.match(readTokensFile(f).error, /private/);
  fs.chmodSync(f, 0o600);
  let clock = 0;
  const k = createTokens({ token: GENERAL, file: f, now: () => clock });
  assert.strictEqual(k.match("Bearer " + SALES).name, "c");
  fs.writeFileSync(f, "{ broken");
  clock += 5000;
  assert.strictEqual(k.match("Bearer " + SALES), null);
  assert.strictEqual(k.match("Bearer " + NEXT).name, "n");
  assert.strictEqual(k.match("Bearer " + GENERAL).name, "general");
  assert.strictEqual(k.match(undefined), null);
  const swap = (full) => { fs.writeFileSync(f, JSON.stringify({ tokens: [{ name: "n", sha256: sha(NEXT), ...(full ? { full } : {}) }, { name: "c", sha256: sha(SALES) }] })); return createTokens({ token: NEXT, file: f }); };
  assert.strictEqual(swap(true).match("Bearer " + SALES).name, "c", "the new general token may still be listed as full");
  assert.strictEqual(swap(false).match("Bearer " + SALES), null, "a limited entry with the general token's fingerprint is a mistake");
  const out = [], made = path.join(dir, "new");
  assert.strictEqual(cli(["new", "z", made], (x) => out.push(x)), 0);
  assert.strictEqual(fs.statSync(made).mode & 0o777, 0o600);
  assert.strictEqual(JSON.parse(out[0]).sha256, sha(fs.readFileSync(made, "utf8").trim()));
  assert.throws(() => cli(["new", "z", made], () => {}), "never overwrites a token");
});

test("tokens file: a blank read, or a key written twice, never opens the memory", (t) => {
  const tok = (read) => parseTokens({ tokens: [{ name: "a", sha256: sha("x"), read }] });
  for (const read of [[""], [" "], ["/"], ["\u00a0"], ["memory/work", " "], ["memory/work", "//"]]) assert.match(tok(read).error || "", /empty/, JSON.stringify(read));
  assert.strictEqual(tok(["memory/work"]).entries[0].everywhere, false);
  assert.strictEqual(parseTokens({ tokens: [{ name: "a", sha256: sha("x") }] }).entries[0].everywhere, true, "every folder: read left out");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-tok-")), f = path.join(dir, "t.json");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(f, `{ "tokens": [ { "name": "a", "sha256": "${sha("x")}", "read": ["memory/work"], "exclude": ["a:\\"b"], "r\\u0065ad": ["memory"] } ] }`, { mode: 0o600 });
  assert.match(readTokensFile(f).error, /"read" is written twice/);
  fs.writeFileSync(f, JSON.stringify({ tokens: [{ name: "a", sha256: sha("x"), exclude: ["name", "name"] }, { name: "b", sha256: sha("y") }] }));
  assert.strictEqual(readTokensFile(f).entries.length, 2, "the same key in two entries is normal");
});

test("read follows the case of the disk, exclude ignores it and applies at any folder boundary", () => {
  const [e] = parseTokens({ tokens: [{ name: "a", sha256: sha("x"), read: ["memory/Work/acme/"], exclude: ["acme/Audit-", "memory/work/acme/old/"] }] }).entries;
  assert.ok(allows(e, "memory/Work/acme/x.md"));
  for (const rel of ["memory/work/acme/x.md", "Memory/Work/Acme/x.md", "memory/Work/ACME/x.md", "memory/Work/acmes/x.md"]) assert.ok(!allows(e, rel), rel);
  for (const rel of ["memory/Work/acme/audit-1.md", "memory/Work/acme/AUDIT-1.md", "memory/Work/acme/Old/x.md", "memory/Work/acme/sub/acme/audit-2.md"]) assert.ok(!allows(e, rel), rel);
  assert.ok(allows(e, "memory/Work/acme/my-audit-1.md"));
});

test("check warns about a prefix that matches no note", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-tok-")), f = path.join(dir, "t.json"), kb = path.join(dir, "kb");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(kb, "memory/work"), { recursive: true });
  fs.writeFileSync(path.join(kb, "memory/work/plan-a.md"), "x");
  fs.writeFileSync(f, JSON.stringify({ tokens: [{ name: "a", sha256: sha("x"), read: ["memory/work", "memory/Work"], exclude: ["plan-", "memroy/plan-"] }] }), { mode: 0o600 });
  const out = [];
  assert.strictEqual(cli(["check", f, kb], (x) => out.push(x)), 0);
  assert.deepStrictEqual(out.slice(1).map((x) => x.replace(/ matches.*/, "")), ['WARNING a: read "memory/Work/"', 'WARNING a: exclude "memroy/plan-"']);
});

test("a deleted tokens file revokes every token it held; a broken one keeps the full ones", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-tok-")), f = path.join(dir, "t.json"), logs = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const good = JSON.stringify({ tokens: [{ name: "n", sha256: sha(NEXT), full: true }, { name: "c", sha256: sha(SALES) }] });
  let clock = 0;
  fs.writeFileSync(f, good, { mode: 0o600 });
  const k = createTokens({ token: GENERAL, file: f, now: () => clock, log: (s) => logs.push(s) });
  const who = () => { clock += 5000; return [NEXT, SALES, GENERAL].map((x) => !!k.match("Bearer " + x)); };
  assert.deepStrictEqual(who(), [true, true, true]);
  fs.writeFileSync(f, "");
  assert.deepStrictEqual(who(), [true, false, true], "cut short while being written: a mistake, not a revocation");
  fs.unlinkSync(f);
  assert.deepStrictEqual(who(), [false, false, true]);
  assert.match(logs.at(-1), /MISSING/);
  fs.writeFileSync(f, good, { mode: 0o600 });
  assert.deepStrictEqual(who(), [true, true, true]);
  fs.unlinkSync(f);
  const only = createTokens({ file: f });
  assert.ok(only.required && !only.match("Bearer " + NEXT), "a configured file that is missing never opens the server");
});

test("a file refused at start: the log says that none of its tokens works", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-refused-")), file = path.join(dir, "tokens.json"), logs = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (read) => { fs.writeFileSync(file, JSON.stringify({ tokens: [{ name: "general-next", sha256: sha(NEXT), full: true }, { name: "sales", sha256: sha(SALES), read }] })); fs.chmodSync(file, 0o600); };
  put([""]);
  let at = 0;
  const tokens = createTokens({ token: GENERAL, file, log: (m) => logs.push(m), now: () => at });
  assert.match(logs.at(-1), /REFUSED.*none of its tokens works/);
  assert.strictEqual(tokens.match("Bearer " + NEXT), null);
  assert.ok(tokens.match("Bearer " + GENERAL));
  put(["memory/work/acme/"]); at += 1e6;
  assert.ok(tokens.match("Bearer " + NEXT), "fixed: accepted without a restart");
  put(["", "x"]); at += 1e6;
  assert.ok(tokens.match("Bearer " + NEXT), "a later mistake keeps it");
  assert.match(logs.at(-1), /REFUSED.*still accepted: general-next/);
});
