"use strict";
// Changes kept by the engine improvement loop (docs/LOOP-JOURNAL-ENGINE.md): one test per round.
const test = require("node:test");
const assert = require("node:assert");
const { createStore } = require("../lib/store/store");
const { createSearch } = require("../lib/store/search");
const { makeKb } = require("./fixtures/memory-kb");

function setup(extra = {}) {
  const kb = makeKb();
  for (const [rel, text] of Object.entries(extra)) kb.write(rel, text);
  const store = createStore({ root: kb.root, watch: false, pollMs: 0, maxFileBytes: 200 * 1024 }).start();
  const engine = createSearch(store);
  const ids = (args) => engine.search(args).results.map((h) => h.note.permalink);
  return { kb, store, engine, ids, done: () => { store.stop(); kb.cleanup(); } };
}

test("round 1 — a title search with no full match lists the titles holding some of its words, never an empty page", () => {
  const s = setup({
    "memory/MEMORY.md": "---\ntitle: MEMORY\n---\n# Memory index\n\n- one line per note\n",
    "memory/notes/memory-live-view.md": "---\ntitle: Memory live view\n---\na page\n",
  });
  try {
    const got = s.ids({ query: "MEMORY index", search_type: "title" });
    assert.strictEqual(got[0], "main/memory/memory", "the one-word title named in full comes first");
    assert.ok(got.includes("main/memory/notes/memory-live-view"), "a longer title holding the word follows");
    // A real title match is never mixed with partial ones.
    assert.deepStrictEqual(s.ids({ query: "Memory live", search_type: "title" }), ["main/memory/notes/memory-live-view"]);
    assert.deepStrictEqual(s.ids({ query: "zzzunknown qqqword", search_type: "title" }), [], "no shared word: still empty");
    assert.deepStrictEqual(s.ids({ query: "zzzunknown", search_type: "title" }), [], "a single word is never relaxed");
  } finally { s.done(); }
});

test("round 2 — the usage boost is scaled by the share of the query's words learned for the note; default cap 4", () => {
  const { computeUsageBoosts, usageBoostSettings } = require("../lib/learned-aliases");
  const now = Date.UTC(2026, 11, 1);
  const entries = [
    { word: "firmware", note: "zigbee-firmware", count: 9, last: now },
    { word: "zigbee", note: "zigbee-firmware", count: 9, last: now },
    { word: "firmware", note: "router-firmware", count: 9, last: now },
  ];
  assert.strictEqual(usageBoostSettings({}, {}).cap, 4);
  const cap = usageBoostSettings({}, {}).cap;
  const two = computeUsageBoosts(entries, { words: ["zigbee", "firmware"], now, cap });
  assert.strictEqual(two.get("zigbee-firmware"), 4, "every word of the query was learned for it: the whole cap");
  assert.strictEqual(two.get("router-firmware"), 2, "one word of two: half of it");
  const four = computeUsageBoosts(entries, { words: ["zigbee", "firmware", "thread", "border"], now, cap });
  assert.strictEqual(four.get("router-firmware"), 1, "one common word in a four-word query: a quarter");
  assert.strictEqual(computeUsageBoosts(entries, { words: ["firmware"], now, cap: 1 }).get("router-firmware"), 1, "a one-word query is unchanged");
});

test("round 8 (applied as a bug fix in 0.7.2) — quoted phrases joined by OR are alternatives, not all required", () => {
  const s = setup({
    "memory/or/heat-pump.md": "---\ntitle: or-heat-pump\n---\nThe heat pump was serviced in March.\n",
    "memory/or/solar-panel.md": "---\ntitle: or-solar-panel\n---\nThe solar panel inverter was replaced.\n",
    "memory/or/both.md": "---\ntitle: or-both\n---\nA heat pump next to a solar panel.\n",
    "memory/or/scattered.md": "---\ntitle: or-scattered\n---\nThe pump is cold, no heat. A panel without anything solar.\n",
    "memory/or/boiler.md": "---\ntitle: or-boiler\n---\nThe boiler is old.\n",
  });
  const P = (x) => "main/memory/or/" + x;
  const set = (args) => s.ids({ page_size: 50, ...args }).filter((p) => p.startsWith("main/memory/or/")).sort();
  try {
    // Each phrase alone, then both joined: the union (it used to be the intersection — one note, or none).
    assert.deepStrictEqual(set({ query: '"heat pump"' }), [P("both"), P("heat-pump")]);
    assert.deepStrictEqual(set({ query: '"solar panel"' }), [P("both"), P("solar-panel")]);
    assert.deepStrictEqual(set({ query: '"heat pump" OR "solar panel"' }), [P("both"), P("heat-pump"), P("solar-panel")]);
    assert.deepStrictEqual(set({ query: '"heat pump" || "solar panel" OR "no such phrase anywhere"' }), [P("both"), P("heat-pump"), P("solar-panel")]);
    // A phrase still means the words as written: the note holding them scattered matches neither alternative.
    assert.ok(!set({ query: '"heat pump" OR "solar panel"' }).includes(P("scattered")));
    // The note holding both alternatives ranks first.
    assert.strictEqual(s.ids({ query: '"heat pump" OR "solar panel"' })[0], P("both"));
    // A phrase or a plain word.
    assert.deepStrictEqual(set({ query: '"heat pump" OR boiler' }), [P("boiler"), P("both"), P("heat-pump")]);
    assert.deepStrictEqual(set({ query: 'boiler OR "solar panel"' }), [P("boiler"), P("both"), P("solar-panel")]);
    // Unchanged: phrases without OR are all required; AND still requires; NOT still excludes.
    assert.deepStrictEqual(set({ query: '"heat pump" "solar panel"' }), [P("both")]);
    assert.deepStrictEqual(set({ query: '"heat pump" AND "solar panel"' }), [P("both")]);
    assert.deepStrictEqual(set({ query: '"heat pump" OR "solar panel" NOT inverter' }), [P("both"), P("heat-pump")]);
    assert.deepStrictEqual(set({ query: '"no such phrase anywhere" OR "nor this one"' }), []);
    // Plain words joined by OR behave as before (any of them).
    assert.deepStrictEqual(set({ query: "boiler OR inverter" }), [P("boiler"), P("solar-panel")]);
  } finally { s.done(); }
});

test("round 2.1 (2026-12-08) — the excerpt of a part is not its 'Up: [[hub]]' breadcrumb, and shows the word the title lacks", () => {
  const part = (slug, body) => `---\ntitle: ${slug}\npart_of: heating-project\n---\nUp: [[heating-project]] — split on 2026-11-30: one slice of the heating project.\n\n${body}\n`;
  const s = setup({
    "memory/heating-project.md": "---\ntitle: heating-project\n---\n## Parts\n\n- [[heating-project-valves]]\n- [[heating-project-boiler]]\n",
    "memory/heating-project-valves.md": part("heating-project-valves", "## Notes\n\nThe heating project started in spring.\nThe thermostat valves were recalibrated in the bedroom."),
    "memory/heating-project-boiler.md": part("heating-project-boiler", "## Notes\n\nNothing else here."),
  });
  try {
    const match = (query, id) => s.engine.search({ query }).results.find((h) => h.note.permalink.endsWith(id)).match;
    // "heating" and "project" are in the title and in the breadcrumb (the first line of the body);
    // "recalibrated" is what this part has and its sibling has not.
    assert.match(match("heating project recalibrated", "heating-project-valves"), /recalibrated in the bedroom/);
    // Title words alone: a line of the part's own text, not the breadcrumb.
    assert.match(match("heating project", "heating-project-valves"), /started in spring/);
    // Nothing but the breadcrumb holds a query word: it is still better than no excerpt.
    assert.match(match("heating project", "heating-project-boiler"), /^Up: \[\[heating-project\]\]/);
  } finally { s.done(); }
});

test("round 3.2 (2026-12-09) — an observation search skips the lines holding none of its terms, and finds the same observations", () => {
  const s = setup({
    "memory/gate.md": "---\ntitle: gate\n---\n## Facts\n\n- [decision] The entrance gate closes after ninety seconds #gate\n- [fact] The photocells were replaced in March (garage side)\n- [todo] Order a second remote\n",
    "memory/boiler.md": "---\ntitle: boiler\n---\n- [fact] The boiler pressure is 1.5 bar\n- [decision] Gate valve left open\n",
    "memory/cooking.md": "---\ntitle: cooking\n---\n- [fact] Coriander is never welcome\n",
  });
  try {
    const obs = (args) => s.engine.search({ entity_types: ["observation"], page_size: 50, ...args }).results.map((h) => `${h.note.title}: ${h.observation.content}`).sort();
    assert.deepStrictEqual(obs({ query: "gate" }), ["boiler: Gate valve left open", "gate: The entrance gate closes after ninety seconds"]);
    // A prefix of four letters or more still matches ("photocell" for "photocells"), a NOT still excludes.
    assert.deepStrictEqual(obs({ query: "photo" }), ["gate: The photocells were replaced in March"]);
    assert.deepStrictEqual(obs({ query: "gate NOT valve" }), ["gate: The entrance gate closes after ninety seconds"]);
    // A word of the title alone gives no observation; an unknown word gives none.
    assert.deepStrictEqual(obs({ query: "cooking" }), []);
    assert.deepStrictEqual(obs({ query: "zzzunknown" }), []);
    // Without a positive word, every observation is still listed (a category, a filter, a NOT alone).
    const facts = obs({ categories: ["fact"] });
    for (const f of ["boiler: The boiler pressure is 1.5 bar", "cooking: Coriander is never welcome", "gate: The photocells were replaced in March"]) assert.ok(facts.includes(f), f);
    assert.deepStrictEqual(obs({ categories: ["fact"], query: "pressure" }), ["boiler: The boiler pressure is 1.5 bar"]);
    assert.strictEqual(obs({ query: "NOT gate" }).length, obs({}).length - 2);
    assert.ok(obs({}).length >= 6);
    // Mixed with notes, in one page: the note and its observations.
    const mixed = s.engine.search({ query: "coriander", entity_types: ["entity", "observation"] }).results.map((h) => h.kind).sort();
    assert.deepStrictEqual(mixed, ["entity", "observation"]);
  } finally { s.done(); }
});

test("round 3.3 (2026-12-09) — a write says which of its links resolve without resolving every link of the memory", async () => {
  const { createMemoryServer } = require("../memory-server/memglow-memory-server");
  const kb = makeKb();
  const srv = createMemoryServer({ root: kb.root, readOnly: false, watch: false, pollMs: 0, maxFileBytes: 200 * 1024, fsync: false });
  try {
    const text = async (name, args) => (await srv.tools.call(name, args)).content[0].text;
    const made = await text("write_note", { title: "Round three", directory: "memory/projects", content: "# Round three\n\n- relates_to [[Garden Project]]\n- see [[Nowhere Note]]\n" });
    assert.match(made, /\n## Relations\n- Resolved: 1\n- Unresolved: 1\n/);
    assert.strictEqual(srv.store.lookup().outgoing, null, "the link graph was not built for the acknowledgement");
    const edited = await text("edit_note", { identifier: "main/memory/projects/round-three", operation: "append", content: "- see [[Another Missing Note]]\n" });
    assert.match(edited, /- Resolved: 1\n- Unresolved: 2\n/);
    assert.strictEqual(srv.store.lookup().outgoing, null);
    // A second note with the same title still gets its own permalink (uniquePermalink reads the same maps).
    const twin = await text("write_note", { title: "Round three", directory: "memory/other", content: "x\n" });
    assert.match(twin, /permalink: main\/memory\/other\/round-three\n/);
    // build_context still gets the graph, built on demand.
    assert.match(await text("build_context", { url: "memory://memory/projects/round-three" }), /Garden Project/);
    assert.ok(srv.store.graph().outgoing instanceof Map);
  } finally { srv.close(); kb.cleanup(); }
});

test("round 4.1 (2026-12-10) — hub detection parses a note once per version of it, and a write still changes the hub list at once", async () => {
  const hubSpoke = require("../lib/hub-spoke");
  const mk = (id, text, ref) => ({ id, label: id, text, folder: "p", ...(ref ? { ref } : {}) });
  const texts = {
    hub: "# Hub\n\n- [[part-a]]\n- [[part-b]] and `[[not-a-link]]`\n",
    "part-a": "---\npart_of: hub\n---\nUp: [[hub]]\n\nsee [[part-b]]\n",
    "part-b": "Up: [[hub]]\n\ntext\n",
    loner: "nothing here, [[hub]] is only cited\n",
  };
  const plain = () => Object.entries(texts).map(([id, t]) => mk(id, t));
  const refs = Object.fromEntries(Object.keys(texts).map((id) => [id, {}]));
  const withRefs = () => Object.entries(texts).map(([id, t]) => mk(id, t, refs[id]));
  const strip = (r) => { const { _internal, ...rest } = r; return JSON.parse(JSON.stringify(rest)); };
  const lines = (r) => [...r._internal.linesById].map(([id, l]) => [id, l]);
  const first = hubSpoke.detect({ notes: withRefs() });
  assert.deepStrictEqual(strip(first), strip(hubSpoke.detect({ notes: plain() })), "same report with and without `ref`");
  assert.deepStrictEqual(first.hubs.map((h) => [h.id, h.subNotes]), [["hub", ["part-a", "part-b"]]]);
  const again = hubSpoke.detect({ notes: withRefs() });
  assert.deepStrictEqual(strip(again), strip(first));
  assert.deepStrictEqual(lines(again), lines(first), "the lines handed to the callers are the same the second time");
  assert.notStrictEqual(again._internal.linesById.get("hub"), first._internal.linesById.get("hub"), "and never the same arrays: a caller may change its own");
  // The same `ref` with another text is parsed again (the text decides, the ref is only a handle).
  texts["part-b"] = "No longer a part.\n";
  assert.deepStrictEqual(strip(hubSpoke.detect({ notes: withRefs() })), strip(hubSpoke.detect({ notes: plain() })));
  // A note that is not in this call no longer counts as a link target, whatever was parsed before.
  delete texts["part-a"];
  assert.deepStrictEqual(strip(hubSpoke.detect({ notes: withRefs() })), strip(hubSpoke.detect({ notes: plain() })));

  // Round 4.7: without `ref` a note is still parsed once per call, not once per question asked of it
  // (its text is read three times by one parse; the first version of this round read it six times).
  let reads = 0;
  const counted = Object.entries(texts).map(([id, t]) => ({ id, label: id, folder: "p", get text() { reads++; return t; } }));
  assert.deepStrictEqual(strip(hubSpoke.detect({ notes: counted })), strip(hubSpoke.detect({ notes: plain() })));
  assert.ok(reads <= 4 * counted.length, `${reads} reads of the text for ${counted.length} notes`);

  // Through the server: the hub list of memory_index_level follows a write and a delete.
  const { createMemoryServer } = require("../memory-server/memglow-memory-server");
  const kb = makeKb();
  kb.write("memory/MEMORY.md", "---\ntitle: MEMORY\npermalink: main/memory/memory\n---\n# Memory index\n\n## Work\n\n- [[Round Four Hub]] — a hub\n- [[Garden Project]] — a plain note\n");
  const srv = createMemoryServer({ root: kb.root, readOnly: false, watch: false, pollMs: 0, maxFileBytes: 200 * 1024, fsync: false });
  try {
    const text = async (name, args) => (await srv.tools.call(name, args)).content[0].text;
    await text("write_note", { title: "Round Four Hub", directory: "memory/projects", content: "# Round Four Hub\n\ntext\n" });
    const level1 = () => text("memory_index_level", { level: 1 });
    assert.strictEqual(await level1(), "## Work\n- Round Four Hub\n- Garden Project", "no hub yet: a group without one lists its entries");
    await text("write_note", { title: "Round Four Part", directory: "memory/projects", content: "# Part\n\ntext\n", metadata: { part_of: "Round Four Hub" } });
    assert.strictEqual(await level1(), "## Work\n- Round Four Hub", "the first call after the write sees the new part: one hub, shown alone");
    assert.strictEqual(await level1(), await level1());
    assert.match(await text("memory_core", { cwd: "/tmp/nowhere" }), /Work: Round Four Hub/);
    await text("delete_note", { identifier: "main/memory/projects/round-four-part" });
    assert.match(await level1(), /- Garden Project/, "and the first call after the delete forgets it");
  } finally { srv.close(); kb.cleanup(); }
});

test("round 4.2 (2026-12-10) — the weekly line of memory_core names only what happened; a week with nothing has no line", () => {
  const { createMemoryServer } = require("../memory-server/memglow-memory-server");
  const { estimateTokens } = require("../lib/cost");
  const kb = makeKb();
  const weekly = (events) => {
    const srv = createMemoryServer({ root: kb.root, watch: false, pollMs: 0, maxFileBytes: 200 * 1024 });
    srv.autoSplit.recentEvents = () => events.split || [];
    srv.structure.recentEvents = () => events.structure || [];
    srv.archive.recentEvents = () => events.archive || [];
    try {
      const text = srv.tools.call("memory_core", {}).content[0].text;
      return { text, line: text.split("\n").find((l) => l.startsWith("maintenance this week")) || null };
    } finally { srv.close(); }
  };
  try {
    const t = Date.now();
    const quiet = weekly({});
    assert.strictEqual(quiet.line, null, "nothing happened: no line");
    assert.match(quiet.text, /\nmaintenance: 0 structure issues, 0 notes over threshold \(auto-split off, archive off\)\.\n$/, "the state line is untouched");
    const one = weekly({ split: [{ t, kind: "split", note: "a", detail: "2 part(s): a-1, a-2" }] });
    assert.strictEqual(one.line, "maintenance this week: 1 split, 1 AI call.", "a split is one AI call; fixes, archives and duplicates were zero and are not named");
    const busy = weekly({
      split: [{ t, kind: "split", note: "a", detail: "2 part(s): a-1, a-2" }, { t, kind: "split", note: "b", detail: "2 part(s): b-1, b-2" }],
      structure: [{ t, kind: "fix", note: "c", detail: "R2 — moved on c.md" }],
    });
    assert.strictEqual(busy.line, "maintenance this week: 2 split, 1 structure fix, 2 AI calls.");
    const before = "maintenance this week: 0 split, 0 structure fixes, 0 archived, 0 possible duplicates, 0 AI calls.\n";
    assert.strictEqual(estimateTokens(quiet.text + before) - estimateTokens(quiet.text), 25, "what a quiet week used to cost at every session start");
  } finally { kb.cleanup(); }
});

test("round 4.3 (2026-12-10) — after an edit the lookup maps are carried over, and are what a rebuild gives; any other change rebuilds", () => {
  const fs = require("fs");
  const path = require("path");
  const s = setup({
    "memory/twins/one.md": "---\ntitle: Twin\n---\nfirst twin\n",
    "memory/twins/two.md": "---\ntitle: Twin\npermalink: main/memory/twins/second\n---\nsecond twin\n",
    "memory/clash/a.md": "---\ntitle: Clash A\npermalink: main/memory/clash\n---\na\n",
    "memory/clash/b.md": "---\ntitle: Clash B\npermalink: main/memory/clash\n---\nb\n",
  });
  // What a store started from scratch on the same folder holds: every map as key → paths, in order.
  const shape = (st) => {
    const d = st.lookup();
    const map = (m) => [...m].map(([k, a]) => [k, a.map((n) => n.rel)]).sort((x, y) => (x[0] < y[0] ? -1 : 1));
    return { list: d.list.map((n) => n.rel), byPermalink: map(d.byPermalink), byPath: map(d.byPath), byTitle: map(d.byTitle), bySlug: map(d.bySlug), collisions: d.collisions };
  };
  const check = (what) => {
    const fresh = createStore({ root: s.kb.root, watch: false, pollMs: 0, maxFileBytes: 200 * 1024 }).start();
    try { assert.deepStrictEqual(shape(s.store), shape(fresh), what); } finally { fresh.stop(); }
    // No note of an earlier version is left anywhere in the maps.
    const d = s.store.lookup(), current = new Set(d.list);
    for (const m of [d.byPermalink, d.byPath, d.byTitle, d.bySlug]) for (const a of m.values()) for (const n of a) assert.ok(current.has(n), `${what}: a stale note for ${n.rel}`);
    for (const n of d.list) assert.strictEqual(s.store.resolve(n.permalink).permalink, n.permalink);
  };
  let size = 0;
  const change = (rel, text) => { s.kb.write(rel, text + "\n" + "x".repeat(++size) + "\n"); s.store.scan(); }; // another size each time: the scan sees it
  try {
    check("at start");
    let maps = s.store.lookup().byTitle;
    const carried = (what, yes) => { const now = s.store.lookup().byTitle; assert.strictEqual(now === maps, yes, what); maps = now; check(what); };

    change("memory/people/bob.md", "Bob now plays tennis.\nHe is a friend of [[alice]].");
    carried("the text of a note without frontmatter", true);
    assert.match(s.store.resolve("bob").raw, /tennis/);
    assert.deepStrictEqual(s.ids({ query: "tennis" }), ["main/memory/people/bob"], "the search sees the new text");
    change("memory/twins/one.md", "---\ntitle: Twin\n---\nfirst twin, edited");
    carried("one of two notes with the same title", true);
    assert.match(s.store.resolve("Twin").raw, /first twin, edited/);
    change("memory/clash/b.md", "---\ntitle: Clash B\npermalink: main/memory/clash\n---\nb, edited");
    carried("one of two notes declaring the same permalink", true);
    assert.strictEqual(s.store.collisions().length, 1);
    change("memory/people/alice.md", fs.readFileSync(path.join(s.kb.root, "memory/people/alice.md"), "utf8").replace("status: active", "status: away"));
    carried("a frontmatter key that is not a lookup key", true);
    // Two notes edited before anyone asks: still carried over.
    s.kb.write("memory/people/bob.md", "Bob, twice.\n" + "y".repeat(++size));
    s.kb.write("memory/twins/two.md", "---\ntitle: Twin\npermalink: main/memory/twins/second\n---\nsecond twin, edited\n" + "y".repeat(++size));
    s.store.scan();
    carried("two notes edited in one scan", true);

    change("memory/twins/one.md", "---\ntitle: Twin no more\n---\nfirst twin");
    carried("a title changed", false);
    assert.strictEqual(s.store.resolve("Twin").rel, "memory/twins/two.md");
    change("memory/people/bob.md", "---\npermalink: main/memory/people/robert\n---\nBob.");
    carried("a permalink declared", false);
    change("memory/people/carol.md", "Carol is new.");
    carried("a note added", false);
    fs.rmSync(path.join(s.kb.root, "memory/people/carol.md"));
    s.store.scan();
    carried("a note removed", false);
    fs.renameSync(path.join(s.kb.root, "memory/twins/two.md"), path.join(s.kb.root, "memory/twins/deux.md"));
    s.store.scan();
    carried("a note renamed", false);
    change("memory/twins/deux.md", "---\ntitle: Twin\npermalink: main/memory/twins/second\n---\nsecond twin, edited again");
    carried("and the next edit is carried over again", true);
  } finally { s.done(); }
});

test("round 4.4 (2026-12-10) — an excerpt splits the note into lines once at most; the archive discount is read from the note's index entry", () => {
  const { snippet, isArchiveNote } = require("../lib/store/search");
  const body = "Up: [[Garden Project]] — split on tomatoes\n\n" + Array.from({ length: 40 }, (_, i) => `line ${i} about tomatoes${i % 7 === 0 ? " and watering" : ""}`).join("\n") + "\nthe watering of tomatoes in august\n";
  const s = setup({
    "memory/projects/tomatoes.md": "---\ntitle: Tomatoes\n---\n" + body,
    "memory/archive/tomatoes-2019.md": "---\ntitle: Tomatoes\n---\n" + body,
    "memory/projects/tomatoes-archive.md": "---\ntitle: Tomatoes\n---\n" + body,
    "memory/projects/tomatoes-old.md": "---\ntitle: Tomatoes\nstatus: archived\n---\n" + body,
  });
  try {
    const note = s.store.resolve("main/memory/projects/tomatoes");
    let reads = 0;
    const counted = Object.create(note, { lines: { get() { reads++; return note.lines; } } });
    assert.strictEqual(snippet(counted, ["tomatoes", "watering", "august"]), snippet(note, ["tomatoes", "watering", "august"]));
    assert.strictEqual(reads, 1, "many lines match, each better than the one before: still one split");
    assert.match(snippet(note, ["tomatoes", "watering", "august"]), /watering of tomatoes in august/);
    reads = 0;
    assert.strictEqual(snippet(counted, ["zzzabsent"]), "");
    assert.strictEqual(reads, 0, "no line matches: no split at all");
    assert.strictEqual(snippet(note, ["garden"]), snippet(counted, ["garden"]), "the breadcrumb as a last resort, as before");

    // Same text four times: against a search without the discount, the live note keeps its score
    // and the three archive-like ones (folder, slug, status) get 0.6 of theirs.
    const scores = (engine) => new Map(engine.search({ query: "tomatoes watering" }).results.map((h) => [h.note.permalink, h.score]));
    const on = scores(s.engine), off = scores(createSearch(s.store, null, null, 1));
    let archived = 0;
    for (const [permalink, score] of off) {
      const isArchive = isArchiveNote(s.store.resolve(permalink));
      if (isArchive) archived++;
      assert.ok(Math.abs(on.get(permalink) - score * (isArchive ? 0.6 : 1)) < 1e-9, permalink);
    }
    assert.strictEqual(archived, 3);
    assert.strictEqual(s.ids({ query: "tomatoes watering" })[0], "main/memory/projects/tomatoes");
  } finally { s.done(); }
});

test("round 5.1 (2026-12-10) — the structure worker's audit hands hub detection the store's note, so a note is parsed once per version of it", () => {
  const starAudit = require("../lib/star-audit");
  const mk = (slug, raw) => ({ slug, base: slug, title: slug, raw, dir: "memory/p", rel: `memory/p/${slug}.md`, frontmatter: {}, description: "" });
  const notes = [
    mk("MEMORY", "# MEMORY\n\n## P\n- [[hub]] — the hub\n"),
    mk("hub", "---\ntitle: hub\n---\n\n## Parts\n- [[hub-a]] — a\n"),
    mk("hub-a", "---\ntitle: hub-a\npart_of: hub\n---\n\nText of a, no line back up.\n"),
  ];
  const records = starAudit.recordsFrom(notes);
  records.forEach((r, i) => assert.strictEqual(r.ref, notes[i], "the record carries the store's own note"));
  const first = starAudit.audit({ notes: records, indexId: "MEMORY" });
  assert.ok(first.some((i) => i.rule === "R2" && i.note === "hub-a"), "the part with no line up is still reported");
  // The same notes again (the next pass of a scan): same issues, and no note's text is parsed again.
  const again = starAudit.audit({ notes: starAudit.recordsFrom(notes), indexId: "MEMORY" });
  assert.deepStrictEqual(again, first);
  // A note whose file changed is a new object in the store: it is read again, the others are not.
  const changed = notes.slice();
  changed[2] = mk("hub-a", "---\ntitle: hub-a\npart_of: hub\n---\n\nUp: [[hub]]\n\nText of a.\n");
  const after = starAudit.audit({ notes: starAudit.recordsFrom(changed), indexId: "MEMORY" });
  assert.ok(!after.some((i) => i.rule === "R2"), "the new text is what is judged");
  // Records without `ref` (the eval, older callers) give the same issues.
  const plain = starAudit.recordsFrom(notes).map(({ ref, ...r }) => { void ref; return r; });
  assert.deepStrictEqual(starAudit.audit({ notes: plain, indexId: "MEMORY" }), first);
});
