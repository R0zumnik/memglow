"use strict";
// 0.7.1 token diet — what a session pays before its first question: tools/list (profile
// "minimal", the production lever switches) and the memory_core digest. Guards the budget, and
// that the diet removed words only: every argument that left the listing is still accepted.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const L = require("../lib/proxy-levers");
const { TOOLS, UNLISTED_ARGS, WRITE_TOOLS } = require("../memory-server/schemas");
const { leanToolList } = require("../memory-server/tools");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");
const { INSTRUCTIONS, INSTRUCTIONS_RW } = require("../memory-server/rpc");
const { estimateTokens } = require("../lib/cost");
const { makeKb } = require("./fixtures/memory-kb");

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const text = (r) => r.content.map((c) => c.text).join("\n");
// The production lever switches (bench/core-perf.js PROD_ENV).
const PROD = { MEMGLOW_PROXY_ORPHAN_HINT: "1", MEMGLOW_PROXY_DEDUPE: "1", MEMGLOW_PROXY_SLUG_HINT: "1", MEMGLOW_PROXY_HUB_HINT: "1", MEMGLOW_PROXY_NEGATIVE_CACHE: "1", MEMGLOW_PROXY_STATE_VIEW: "1", MEMGLOW_PROXY_DUPLICATE_HINT: "1" };

/** tools/list as a Claude Code session receives it from the all-in-one server. */
function listed(tools) {
  const home = tmp("memglow-071-");
  const cfg = L.proxyConfig({ MEMGLOW_HOME: home, MEMGLOW_DATA_DIR: path.join(home, "data"), MEMGLOW_PROXY_SAVINGS_FILE: "0", MEMGLOW_PROXY_LOG: "0", ...PROD });
  const engine = L.createLevers({ config: cfg, index: L.createNoteIndex(cfg), savings: L.createSavings({ ...cfg, savingsFile: false, log: false }), serverName: "memglow-memory" });
  engine.clientMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "claude-code" } } }, "s");
  engine.clientMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, "s");
  const out = engine.serverMessage({ jsonrpc: "2.0", id: 2, result: { tools } }, "s");
  fs.rmSync(home, { recursive: true, force: true });
  return out.msg.result;
}

test("tools/list budget: the minimal profile with the production levers stays under 2600 tokens (was ≈3741 in 0.7.0), under 2350 with lean answers", () => {
  const plain = listed(TOOLS), lean = listed(leanToolList(TOOLS));
  assert.deepStrictEqual(plain.tools.map((t) => t.name).sort(), ["build_context", "delete_note", "edit_note", "list_directory", "memory_core", "memory_index_level", "move_note", "read_note", "recent_activity", "search_notes", "write_note"],
    "the same 11 tools: a client such as Claude Code can only call what is listed, so nothing more was hidden");
  const tPlain = estimateTokens(JSON.stringify(plain)), tLean = estimateTokens(JSON.stringify(lean));
  assert.ok(tPlain <= 2600, `tools/list ≈${tPlain} tokens`);
  assert.ok(tLean <= 2350, `tools/list with lean answers ≈${tLean} tokens`);
  // No single tool grows back unnoticed (search_notes was ≈650 tokens on its own).
  for (const t of plain.tools) assert.ok(estimateTokens(JSON.stringify(t)) <= 480, `${t.name} ≈${estimateTokens(JSON.stringify(t))} tokens`);
});

test("the listing keeps what the model needs: required arguments, enums, annotations, the levers' own arguments", () => {
  const by = Object.fromEntries(listed(TOOLS).tools.map((t) => [t.name, t]));
  assert.deepStrictEqual(by.write_note.inputSchema.required, ["title", "content", "directory"]);
  assert.deepStrictEqual(by.edit_note.inputSchema.required, ["identifier", "operation", "content"]);
  assert.deepStrictEqual(by.edit_note.inputSchema.properties.operation.enum, ["append", "prepend", "find_replace", "replace_section", "insert_before_section", "insert_after_section"]);
  for (const k of ["section", "find_text", "expected_replacements", "replace_subsections", "metadata"]) assert.ok(by.edit_note.inputSchema.properties[k], "edit_note." + k);
  for (const k of ["tags", "note_type", "metadata", "overwrite"]) assert.ok(by.write_note.inputSchema.properties[k], "write_note." + k);
  for (const k of ["destination_path", "destination_folder", "is_directory"]) assert.ok(by.move_note.inputSchema.properties[k], "move_note." + k);
  for (const k of ["url", "depth", "timeframe", "max_related", "output_format"]) assert.ok(by.build_context.inputSchema.properties[k], "build_context." + k);
  assert.ok(by.read_note.inputSchema.properties.memglow_fresh && by.read_note.inputSchema.properties.memglow_section && by.search_notes.inputSchema.properties.memglow_queries);
  for (const t of Object.values(by)) {
    assert.strictEqual(t.annotations.readOnlyHint, !WRITE_TOOLS.has(t.name), t.name);
    assert.strictEqual(t.annotations.openWorldHint, false, t.name);
    // An unlisted argument must pass a client that checks arguments against the schema.
    assert.notStrictEqual(t.inputSchema.additionalProperties, false, t.name);
    for (const [k, p] of Object.entries(t.inputSchema.properties)) {
      assert.ok(!/^Ignored\.?$/.test(p.description || ""), `${t.name}.${k}: an ignored argument is not worth listing`);
      assert.ok(!("anyOf" in p), `${t.name}.${k}: one plain type`);
    }
  }
});

test("every argument that left the listing is still accepted (0.7.0 calls keep working)", async () => {
  const k = makeKb();
  const s = createMemoryServer({ root: k.root, watch: false, pollMs: 0, readOnly: false });
  const compat = { project: "main", project_id: "x", workspace: "w" };
  const call = async (name, args) => {
    const r = await s.tools.call(name, args);
    assert.ok(r && !r.isError, `${name}: ${r && text(r).slice(0, 200)}`);
    return r;
  };
  try {
    for (const t of TOOLS) for (const a of UNLISTED_ARGS[t.name] || []) assert.ok(!(a in t.inputSchema.properties), `${t.name}.${a} is unlisted`);
    await call("search_notes", { query: "alice", ...compat, search_all_projects: false, min_similarity: 0.2, tags: null, status: null });
    await call("search_notes", { query: null, tags: "city,none" });
    // tags / status / note_types left the listing (0.7.2): still honoured, and `metadata_filters` says the same.
    const hits = async (args) => (text(await call("search_notes", args)).match(/^- permalink: .*$/gm) || []).join("\n");
    assert.ok((await hits({ tags: ["family"] })).length > 0, "the fixture has notes tagged family");
    assert.strictEqual(await hits({ tags: ["family"] }), await hits({ metadata_filters: { tags: ["family"] } }));
    assert.strictEqual(await hits({ query: "alice", note_types: ["note"] }), await hits({ query: "alice", metadata_filters: { type: "note" } }));
    assert.strictEqual(await hits({ query: "alice", status: "active" }), await hits({ query: "alice", metadata_filters: { status: "active" } }));
    const j = JSON.parse(text(await call("read_note", { identifier: "memory/people/alice", ...compat, page: 1, page_size: 5, output_format: "json", include_frontmatter: true })));
    assert.match(j.content, /^---/, "include_frontmatter still honoured");
    await call("build_context", { url: "memory://main/memory/people/alice", ...compat, depth: "2", timeframe: null });
    await call("recent_activity", { ...compat, depth: 1, type: ["entity", "observation"], timeframe: "3650d" });
    JSON.parse(text(await call("list_directory", { dir_name: "memory", ...compat, sort: null, file_name_glob: null, output_format: "json" })));
    JSON.parse(text(await call("memory_core", { output_format: "json" })));
    JSON.parse(text(await call("memory_index_level", { level: 1, group: null, output_format: "json" })));
    JSON.parse(text(await call("write_note", { title: "Diet probe", directory: "memory/tech", content: "# Diet probe\n\nbody\n", ...compat, tags: "a,b", overwrite: null, output_format: "json" })));
    JSON.parse(text(await call("edit_note", { identifier: "Diet probe", operation: "append", content: "\nmore", ...compat, section: null, find_text: null, expected_replacements: null, replace_subsections: null, output_format: "json" })));
    JSON.parse(text(await call("move_note", { identifier: "Diet probe", destination_folder: "memory/people", ...compat, output_format: "json" })));
    JSON.parse(text(await call("delete_note", { identifier: "Diet probe", ...compat, is_directory: false, output_format: "json" })));
  } finally { s.close(); k.cleanup(); }
});

test("server instructions: short, and still name every tool a session lists except the two session-start ones", () => {
  for (const n of ["search_notes", "read_note", "build_context", "recent_activity", "list_directory", "write_note", "edit_note", "move_note", "delete_note"]) assert.ok(INSTRUCTIONS_RW.includes(n), n);
  assert.match(INSTRUCTIONS, /read-only/);
  assert.ok(estimateTokens(INSTRUCTIONS_RW) <= 165, `instructions ≈${estimateTokens(INSTRUCTIONS_RW)} tokens`);
});

test("memory_core digest: no accounting sentence, and the structure-issue count is said once", () => {
  const k = makeKb();
  const data = tmp("memglow-071-data-");
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(data, "proxy-savings.json"), JSON.stringify({ version: 1, days: { [today]: { stateView: 450, stateViewCalls: 2 } } }));
  const s = createMemoryServer({ root: k.root, watch: false, pollMs: 0, dataDir: data });
  try {
    const out = text(s.tools.call("memory_core", { cwd: "/nowhere/zzz" }));
    assert.ok(!/proxy accounting|tokens relayed|Session start ≈/.test(out), out);
    assert.match(out, /memory_index_level\(level=1\)/, "the expand hint stays");
    const n = (out.match(/structure issue/g) || []).length;
    assert.ok(n <= 1, `"structure issue" said ${n} times`);
  } finally { s.close(); k.cleanup(); fs.rmSync(data, { recursive: true, force: true }); }
});
