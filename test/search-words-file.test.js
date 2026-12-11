"use strict";
// Engine loop, round 6: the words of the notes kept in a file between two starts
// (lib/store/search.js, warmAsync({ wordsFile })). The file may only ever save time: these tests
// pin that an index built from it is the index built without it, and that a file that is stale,
// damaged, half-written or from another tokeniser is ignored, never believed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { createStore } = require("../lib/store/store");
const { createSearch, savedWords } = require("../lib/store/search");
const { makeSyntheticKb } = require("../bench/core-perf");
const { createMemoryServer } = require("../memory-server/memglow-memory-server");

function kb(count = 40) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-words-file-"));
  const root = path.join(dir, "kb");
  fs.mkdirSync(root);
  makeSyntheticKb(root, count);
  // Words outside ASCII, an empty body, two notes with the same text.
  fs.writeFileSync(path.join(root, "accents.md"), "---\ntitle: Été à Zürich\ntags: [café, 東京]\ndescription: Œuvre — naïve\n---\n\nLa chaudière a été réglée à 1,5 bar.\nКотёл и давление — 東京 タワー.\n\n- [fix] déjà vu ✅\n");
  fs.writeFileSync(path.join(root, "empty.md"), "---\ntitle: Empty\n---\n");
  fs.writeFileSync(path.join(root, "twin-a.md"), "---\ntitle: Twin\n---\nsame words in both twins\n");
  fs.writeFileSync(path.join(root, "twin-b.md"), "---\ntitle: Twin\n---\nsame words in both twins\n");
  return { dir, root, file: path.join(dir, "search-words.bin"), close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
/** A fresh store over the folder (new note objects: nothing cached from a previous engine) and its warmed engine. */
async function start(k, wordsFile) {
  const store = createStore({ root: k.root, watch: false, pollMs: 0 });
  await store.startAsync();
  const eng = createSearch(store, null, null);
  let st = null;
  const logs = [];
  await eng.warmAsync(wordsFile ? { wordsFile, onWords: (s) => { st = s; }, log: (m) => logs.push(m) } : {});
  const written = st ? await st.written : 0;
  return { store, eng, st, written, logs };
}
/** Everything the index holds that comes from the notes' words, plus a few rankings and excerpts. */
function picture(eng) {
  const I = eng.index();
  const docs = I.docs.map((d) => ({ rel: d.note.rel, seq: [...d.text.seq], bodyAt: d.text.bodyAt, lineEnd: [...d.text.lineEnd], len: d.len, wtf: [...d.wtf] }));
  const searches = ["alpha", "\"same words\"", "chaudiere bar", "давление", "東京", "deploy* NOT alpha", "été"].map((query) =>
    eng.search({ query, page: 1, page_size: 20 }).results.map((r) => [r.permalink, r.score, r.matched_chunk || r.content || ""]));
  return { docs, vocab: I.vocab, df: [...I.df], avgLen: I.avgLen, searches };
}
const digest = (p) => crypto.createHash("sha1").update(JSON.stringify(p)).digest("hex");

test("words file: the index read from it is the index built without it", async () => {
  const k = kb();
  try {
    const plain = await start(k, null);
    const want = picture(plain.eng);
    const cold = await start(k, k.file);
    assert.deepStrictEqual({ read: cold.st.read, hits: cold.st.hits, refused: cold.st.refused }, { read: 0, hits: 0, refused: false });
    assert.strictEqual(cold.st.misses, cold.store.notes().length);
    assert.ok(cold.written > 0 && fs.statSync(k.file).size === cold.written);
    assert.strictEqual(digest(picture(cold.eng)), digest(want));
    assert.deepStrictEqual(fs.readdirSync(k.dir).sort(), ["kb", "search-words.bin"], "no temporary file is left");
    assert.strictEqual(fs.statSync(k.file).mode & 0o777, 0o600, "the words of the notes are for their owner only");
    const warm = await start(k, k.file);
    assert.deepStrictEqual({ hits: warm.st.hits, misses: warm.st.misses, refused: warm.st.refused }, { hits: warm.store.notes().length, misses: 0, refused: false });
    assert.strictEqual(warm.written, 0, "nothing changed: the file is not written again");
    assert.deepStrictEqual(picture(warm.eng), want);
    assert.deepStrictEqual(warm.logs, []);
    for (const s of [plain, cold, warm]) s.store.stop();
  } finally { k.close(); }
});

test("words file: an edited, a new and a deleted note — only what changed is tokenised, and the file follows", async () => {
  const k = kb();
  try {
    (await start(k, k.file)).store.stop();
    const before = fs.readFileSync(k.file);
    fs.writeFileSync(path.join(k.root, "accents.md"), "---\ntitle: Été à Zürich\n---\n\nUn mot nouveau: zygomatique.\n");
    fs.writeFileSync(path.join(k.root, "brand-new.md"), "quetzalcoatl was never written before\n");
    fs.rmSync(path.join(k.root, "empty.md"));
    const s = await start(k, k.file);
    assert.strictEqual(s.st.misses, 2);
    assert.strictEqual(s.st.hits, s.store.notes().length - 2);
    assert.ok(s.written > 0 && !fs.readFileSync(k.file).equals(before));
    const plain = await start(k, null);
    assert.deepStrictEqual(picture(s.eng), picture(plain.eng));
    assert.strictEqual(s.eng.search({ query: "zygomatique" }).results.length, 1);
    assert.strictEqual(s.eng.search({ query: "quetzalcoatl" }).results.length, 1);
    assert.strictEqual(s.eng.search({ query: "chaudiere" }).results.length, 0, "the words of the old text are gone");
    // The file now holds exactly the notes of this start: the next one reads them all and writes nothing.
    const again = await start(k, k.file);
    assert.deepStrictEqual({ read: again.st.read, hits: again.st.hits, misses: again.st.misses, written: again.written },
      { read: again.store.notes().length - 1 /* the twins share one entry */, hits: again.store.notes().length, misses: 0, written: 0 });
    for (const x of [s, plain, again]) x.store.stop();
  } finally { k.close(); }
});

test("words file: only a deletion — the entries no note uses are dropped at the next start", async () => {
  const k = kb(12);
  try {
    (await start(k, k.file)).store.stop();
    const size = fs.statSync(k.file).size;
    fs.rmSync(path.join(k.root, "accents.md"));
    const s = await start(k, k.file);
    assert.strictEqual(s.st.misses, 0);
    assert.ok(s.written > 0 && s.written < size);
    s.store.stop();
  } finally { k.close(); }
});

test("words file: damaged, cut short, from another tokeniser or not a words file at all — refused whole, same index", async () => {
  const k = kb(20);
  try {
    const plain = await start(k, null);
    const want = digest(picture(plain.eng));
    (await start(k, k.file)).store.stop();
    const good = fs.readFileSync(k.file);
    const flip = (at) => { const b = Buffer.from(good); b[at] ^= 0x40; return b; };
    const resign = (b) => { crypto.createHash("sha1").update(b.subarray(0, b.length - 20)).digest().copy(b, b.length - 20); return b; };
    const cases = {
      "one byte changed in the numbers": flip(good.length - 200),
      "one byte changed in the word list": flip(60),
      "cut short": good.subarray(0, good.length - 37),
      "cut to nothing": Buffer.alloc(0),
      "another tokeniser, checksum right": resign(flip(12)),
      "not a words file": Buffer.from("{\"version\":1,\"events\":[]}"),
    };
    for (const [name, buf] of Object.entries(cases)) {
      assert.strictEqual(savedWords.open(buf), 0, name);
      fs.writeFileSync(k.file, buf);
      const s = await start(k, k.file);
      assert.strictEqual(s.st.hits, 0, name);
      assert.strictEqual(s.st.refused, true, name);
      assert.strictEqual(digest(picture(s.eng)), want, name);
      assert.ok(fs.readFileSync(k.file).equals(good), `${name}: a good file is written in its place`);
      s.store.stop();
    }
    plain.store.stop();
  } finally { k.close(); savedWords.open(null); }
});

test("words file: an entry whose numbers do not add up is dropped alone, whatever the checksum says", async () => {
  const k = kb(20);
  try {
    const plain = await start(k, null);
    const want = digest(picture(plain.eng));
    (await start(k, k.file)).store.stop();
    const good = fs.readFileSync(k.file);
    const resign = (b) => { crypto.createHash("sha1").update(b.subarray(0, b.length - 20)).digest().copy(b, b.length - 20); return b; };
    // The last entry's last line end, and a word number past the list in its sequence.
    for (const at of [good.length - 20 - 4, good.length - 20 - 4 * 3]) {
      const b = Buffer.from(good);
      b.writeUInt32LE(0x7fffffff, at);
      fs.writeFileSync(k.file, resign(b));
      const s = await start(k, k.file);
      assert.strictEqual(s.st.refused, false);
      assert.ok(s.st.misses >= 1 && s.st.hits >= 1, `hits ${s.st.hits}, misses ${s.st.misses}`);
      assert.strictEqual(digest(picture(s.eng)), want);
      s.store.stop();
    }
    plain.store.stop();
  } finally { k.close(); }
});

test("words file: a file that cannot be written is a line in the log, and the server starts", async () => {
  const k = kb(8);
  try {
    const nowhere = path.join(k.dir, "no-such-folder", "search-words.bin");
    const s = await start(k, nowhere);
    assert.strictEqual(s.written, 0);
    assert.strictEqual(s.logs.length, 1);
    assert.match(s.logs[0], /words file could not be written/);
    assert.ok(s.eng.search({ query: "twins" }).results.length >= 2);
    s.store.stop();
  } finally { k.close(); }
});

test("words file: the memory server keeps it in its data folder, and only there", async () => {
  const k = kb(10);
  const data = path.join(k.dir, "data");
  fs.mkdirSync(data);
  const ask = (srv, query) => srv.rpc.handleAny({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_notes", arguments: { query, output_format: "json" } } }, {});
  const run = async (opts) => {
    const srv = createMemoryServer({ root: k.root, watch: false, pollMs: 0, deferStart: true, ...opts });
    try {
      await srv.ready;
      const st = srv.searchWords();
      if (st) await st.written;
      return { st, answer: JSON.stringify((await ask(srv, "twins")).result) };
    } finally { srv.close(); }
  };
  const listing = () => fs.readdirSync(k.root, { recursive: true }).filter((f) => !String(f).startsWith(".git")).sort();
  const notesBefore = listing();
  try {
    const none = await run({});
    assert.strictEqual(none.st, null, "no data folder: no words file");
    const off = await run({ dataDir: data, searchWordsFile: false });
    assert.strictEqual(off.st, null);
    assert.deepStrictEqual(fs.readdirSync(data), []);
    const cold = await run({ dataDir: data });
    assert.ok(cold.st.misses > 0 && cold.st.hits === 0);
    assert.ok(fs.readdirSync(data).includes("search-words.bin"));
    const warm = await run({ dataDir: data });
    assert.ok(warm.st.hits > 0 && warm.st.misses === 0);
    assert.strictEqual(warm.answer, none.answer);
    assert.strictEqual(cold.answer, none.answer);
    assert.deepStrictEqual(listing(), notesBefore, "nothing is written in the notes folder");
  } finally { k.close(); }
});

test("words file: a server stopped right after its first answer still leaves the file (the stop waits for the write)", async () => {
  const { spawn } = require("child_process");
  const k = kb(30);
  const data = path.join(k.dir, "data");
  fs.mkdirSync(data);
  const once = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, "..", "memory-server", "memglow-memory-server.js"), "--root", k.root],
      { env: { ...process.env, MEMGLOW_DATA_DIR: data, MEMGLOW_CONFIG: path.join(k.dir, "none.json") }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, out, err }));
    child.stdin.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_notes", arguments: { query: "twins", output_format: "json" } } }) + "\n");
  });
  try {
    const first = await once();
    assert.strictEqual(first.code, 0, first.err);
    assert.match(first.err, /the words of 0 note\(s\) read from the words file, \d+ tokenised/);
    assert.deepStrictEqual(fs.readdirSync(data).filter((f) => f.startsWith("search-words")), ["search-words.bin"], "written, and no temporary file left");
    const second = await once();
    assert.match(second.err, /the words of \d+ note\(s\) read from the words file, 0 tokenised/);
    assert.strictEqual(second.out, first.out, "the same answer, byte for byte");
  } finally { k.close(); }
});
