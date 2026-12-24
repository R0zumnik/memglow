"use strict";
// The viewer's assistant and the memory server write in the same folder: a note edited WHILE a
// proposal is being applied is neither overwritten nor "rolled back" over.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createServer } = require("../server");
const { createMemory } = require("../lib/memory");
const { loadConfig } = require("../lib/config");
const backup = require("../lib/assistant/backup");

const FILLER = Array.from({ length: 12 }, (_, i) => `Line ${i} of filler text that makes this note larger than the threshold.`).join("\n");
const LINKER = "---\ntheme: knowledge\n---\nDetails are in [[big]].\n";

async function proposed(t) {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const dir = tmp("mg-cw-mem-"), dataDir = tmp("mg-cw-data-"), fake = tmp("mg-cw-fake-");
  // The note of test/assistant.test.js, which the fake `claude` knows how to split.
  const src = fs.readFileSync(path.join(__dirname, "assistant.test.js"), "utf8");
  const BIG = new Function("FILLER", src.match(/^const BIG = (`[\s\S]*?`);$/m)[0] + "return BIG;")(FILLER);
  fs.writeFileSync(path.join(dir, "big.md"), BIG);
  fs.writeFileSync(path.join(dir, "linker.md"), LINKER);
  fs.writeFileSync(path.join(dir, "other.md"), "---\ntheme: knowledge\n---\nNothing here.\n");
  fs.writeFileSync(path.join(fake, "claude"), fs.readFileSync(path.join(__dirname, "fixtures", "fake-claude.js"), "utf8").replace(/^#!.*\n/, `#!${process.execPath}\n`), { mode: 0o755 });
  fs.writeFileSync(path.join(fake, "mode"), "split");
  const config = loadConfig({ MEMORY_DIR: dir, MEMGLOW_DATA_DIR: dataDir, MEMGLOW_ASSISTANT: "1", MEMGLOW_LARGE_NOTE_TOKENS: "200" }, os.tmpdir());
  const server = createServer(config, createMemory({ dir, config, pollMs: 500 }), { assistantEnv: { PATH: fake, HOME: os.tmpdir() } });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const real = { create: backup.create, writeAtomic: backup.writeAtomic };
  t.after(() => { Object.assign(backup, real); server.close(); server.closeAllConnections(); for (const d of [dir, dataDir, fake]) fs.rmSync(d, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (a, body) => { const r = await fetch(base + "/api/assistant/" + a, { method: "POST", headers: { "content-type": "application/json", "x-memglow": "1", origin: base }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
  await post("propose", { note: "big" });
  let job;
  for (let i = 0; i < 200; i++) { job = (await (await fetch(base + "/api/assistant")).json()).job; if (job && job.state === "proposed") break; await new Promise((r) => setTimeout(r, 50)); }
  assert.strictEqual(job.state, "proposed");
  const token = (await post("confirm", { job: job.id })).json.token;
  return { dir, BIG, real, apply: () => post("apply", { job: job.id, token }), text: (f) => fs.readFileSync(path.join(dir, f), "utf8"), has: (f) => fs.existsSync(path.join(dir, f)) };
}

test("a note edited during the backup is kept; what was written is rolled back", async (t) => {
  const s = await proposed(t);
  backup.create = (o) => { const b = s.real.create(o); fs.appendFileSync(path.join(s.dir, "big.md"), "edit_note landed here\n"); return b; };
  const r = await s.apply();
  assert.strictEqual(r.status, 409);
  assert.match(r.json.error, /big\.md changed while/);
  assert.strictEqual(s.text("big.md"), s.BIG + "edit_note landed here\n");
  assert.strictEqual(s.text("linker.md"), LINKER);
  assert.ok(!s.has("big-part-1.md") && !s.has("big-part-2.md"));
});

test("a rollback never overwrites or removes a file changed since it was written", async (t) => {
  const s = await proposed(t);
  let done = false;
  backup.writeAtomic = (file, content, o) => {
    s.real.writeAtomic(file, content, o);
    if (done || path.basename(file) !== "big.md") return;
    done = true; // big.md and the parts are written: others write too, then the next file fails its check
    fs.appendFileSync(file, "later edit\n");
    fs.appendFileSync(path.join(s.dir, "big-part-1.md"), "part edited\n");
    fs.appendFileSync(path.join(s.dir, "linker.md"), "linker edited\n");
  };
  const r = await s.apply();
  assert.strictEqual(r.status, 409);
  assert.match(r.json.error, /Not rolled back.*big/);
  assert.match(s.text("big.md"), /later edit\n$/);
  assert.match(s.text("big-part-1.md"), /part edited\n$/);
  assert.strictEqual(s.text("linker.md"), LINKER + "linker edited\n");
  assert.ok(!s.has("big-part-2.md"), "untouched since: rolled back");
});

test("a new file that appears meanwhile is not overwritten", async (t) => {
  const s = await proposed(t);
  backup.create = (o) => { const b = s.real.create(o); fs.writeFileSync(path.join(s.dir, "big-part-1.md"), "someone else's note\n"); return b; };
  assert.strictEqual((await s.apply()).status, 409);
  assert.strictEqual(s.text("big-part-1.md"), "someone else's note\n");
  assert.strictEqual(s.text("big.md"), s.BIG);
});
