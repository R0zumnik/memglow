"use strict";
// lib/repair-split-chains.js — runaway auto-split chains: detection, zero-loss proof, repair, skip.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const rc = require("../lib/repair-split-chains");

const D = "memory/project/housing";
function note(slug, { hub = "hub-x", desc = "d", body = "", up = true } = {}) {
  return `---\ntitle: ${slug}\ntype: note\npermalink: main/${D}/${slug}\nname: ${slug}\ndescription: ${desc}\npart_of: ${hub}\n---\n\n${up ? `Up: [[${hub}]] — split on 2026-11-27: ${desc}.\n\n` : ""}${body}\n`;
}
function kb(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mg-repair-"));
  for (const [slug, text] of Object.entries(files)) { const abs = path.join(root, D, slug + ".md"); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); }
  return root;
}
const rd = (root, slug) => fs.readFileSync(path.join(root, D, slug + ".md"), "utf8");
const ex = (root, slug) => fs.existsSync(path.join(root, D, slug + ".md"));
const chainSlugs = ["base-parts", "base-parts-details", "base-parts-details-parts", "base-parts-details-parts-details"];

function fixture(over = {}) {
  const f = {
    "hub-x": note("hub-x", { up: false, body: `Hub text.\n\n## Parts\n- [[base-observations]] — obs\n${chainSlugs.map((s) => `- [[${s}]] — level`).join("\n")}\n- [[base-relations]] — rel\n` }),
    "base": note("base", { hub: "hub-x", body: "Base summary." }),
    "base-observations": note("base-observations", { hub: "hub-x", body: "- [fact] obs line" }),
    "base-relations": note("base-relations", { hub: "hub-x", body: "- rel line" }),
    "other": note("other", { hub: "hub-x", body: `See [[${chainSlugs[1]}]] and [[${chainSlugs[3]}|the log]].` }),
  };
  chainSlugs.slice(0, 3).forEach((s, i) => { f[s] = note(s, { body: `Stub summary number ${i}.` }); });
  f[chainSlugs[3]] = note(chainSlugs[3], { desc: "The whole log", body: "## Parts\n- [fact] line one\n- [fact] line two\n  - nested" });
  return Object.assign(f, over);
}

test("dry run changes nothing and reports the plan", () => {
  const root = kb(fixture());
  const before = chainSlugs.map((s) => rd(root, s));
  const p = rc.plan(root);
  assert.strictEqual(p.chains.length, 1);
  assert.strictEqual(p.chains[0].newSlug, "base-log");
  assert.strictEqual(p.chains[0].trashed.length, 3);
  const text = rc.report(p, false);
  assert.match(text, /DRY RUN/);
  assert.match(text, /-4 chain bullet/);
  const out = []; rc.main(["--root", root], { out: (s) => out.push(s) });
  assert.deepStrictEqual(chainSlugs.map((s) => rd(root, s)), before);
  assert.ok(!fs.existsSync(path.join(root, ".trash")));
});

test("apply: leaf renamed, intermediates trashed, hub and links rewritten, legit parts untouched", () => {
  const root = kb(fixture());
  const keep = { obs: rd(root, "base-observations"), rel: rd(root, "base-relations"), base: rd(root, "base") };
  const p = rc.plan(root); const res = rc.apply(p);
  assert.ok(ex(root, "base-log"));
  for (const s of chainSlugs) assert.ok(!ex(root, s), s + " gone from the live tree");
  const leaf = rd(root, "base-log");
  assert.match(leaf, /^title: base-log$/m); assert.match(leaf, /^name: base-log$/m);
  assert.match(leaf, /^permalink: main\/memory\/project\/housing\/base-log$/m); assert.match(leaf, /^part_of: hub-x$/m);
  assert.match(leaf, /^Up: \[\[hub-x\]\]/m);
  assert.match(leaf, /^## Log$/m); assert.doesNotMatch(leaf, /^## Parts$/m);
  assert.match(leaf, /line two\n {2}- nested/);
  const hub = rd(root, "hub-x");
  assert.doesNotMatch(hub, /base-parts/);
  assert.match(hub, /- \[\[base-observations\]\] — obs\n- \[\[base-log\]\] — The whole log\n- \[\[base-relations\]\] — rel/);
  assert.match(rd(root, "other"), /\[\[base-log\]\] and \[\[base-log\|the log\]\]/);
  assert.strictEqual(rd(root, "base-observations"), keep.obs); assert.strictEqual(rd(root, "base-relations"), keep.rel); assert.strictEqual(rd(root, "base"), keep.base);
  // zero loss: the trash holds the originals (stubs, old leaf, old hub, old linking note)
  for (const s of chainSlugs) assert.ok(fs.existsSync(path.join(res.trash, D, s + ".md")), s + " in trash");
  assert.ok(fs.existsSync(path.join(res.trash, D, "hub-x.md"))); assert.ok(fs.existsSync(path.join(res.trash, D, "other.md")));
  // second run finds nothing
  assert.strictEqual(rc.plan(root).chains.length, 0);
});

test("a heading in the leaf gives the new name; a collision gets a suffix", () => {
  const f = fixture();
  f[chainSlugs[3]] = note(chainSlugs[3], { desc: "How", body: "## How it works\n- [fact] x" });
  f["base-how-it-works"] = note("base-how-it-works", { hub: "hub-x", up: false, body: "unrelated" });
  const root = kb(f);
  const p = rc.plan(root);
  assert.strictEqual(p.chains[0].newSlug, "base-how-it-works-2");
  assert.ok(p.chains[0].newSlug.length <= 60);
});

test("a chain whose intermediate has unique content is skipped and left untouched", () => {
  const f = fixture();
  f[chainSlugs[1]] = note(chainSlugs[1], { body: "Stub summary.\n- [decision] unique fact only here" });
  const root = kb(f);
  const snap = Object.fromEntries(Object.keys(f).map((s) => [s, rd(root, s)]));
  const p = rc.plan(root);
  assert.strictEqual(p.chains.length, 0); assert.strictEqual(p.skipped.length, 1);
  assert.match(p.skipped[0].reason, /unique content.*unique fact only here/);
  rc.apply(p);
  for (const s of Object.keys(f)) assert.strictEqual(rd(root, s), snap[s]);
  assert.ok(!fs.existsSync(path.join(root, ".trash")));
});

test("an unrelated note with a long summary-like paragraph (more than 3 lines) is not accepted as a stub", () => {
  const f = fixture();
  f[chainSlugs[0]] = note(chainSlugs[0], { body: "a one\n\na two\n\na three\n\na four" });
  assert.strictEqual(rc.plan(kb(f)).skipped.length, 1);
});

test("non-chain parts are never touched: shallow nesting, lone long names, branching trees", () => {
  const f = {
    "hub-y": note("hub-y", { up: false, body: "## Parts\n- [[p-parts]] — a\n- [[p-parts-main]] — b\n- [[p-parts-signing]] — c" }),
    "p": note("p", { hub: "hub-y" }), "p-parts": note("p-parts", { hub: "hub-y" }),
    "p-parts-main": note("p-parts-main", { hub: "hub-y" }), "p-parts-signing": note("p-parts-signing", { hub: "hub-y" }),
    "q": note("q", { hub: "hub-y" }), "q-batch-b-batch-c": note("q-batch-b-batch-c", { hub: "hub-y" }),
    "r": note("r", { hub: "hub-y" }), "r-a": note("r-a", { hub: "hub-y" }), "r-a-b": note("r-a-b", { hub: "hub-y" }),
    "r-a-b-c": note("r-a-b-c", { hub: "hub-y" }), "r-a-x": note("r-a-x", { hub: "hub-y" }),
  };
  const root = kb(f);
  const p = rc.plan(root);
  assert.strictEqual(p.chains.length, 0);
  assert.ok(p.skipped.every((s) => /linear/.test(s.reason)));
});

test("a part not generated by the split (no 'Up: … split on' line) makes the chain skipped", () => {
  const f = fixture(); f[chainSlugs[2]] = note(chainSlugs[2], { up: false, body: "Hand-made." });
  const p = rc.plan(kb(f));
  assert.strictEqual(p.chains.length, 0); assert.match(p.skipped[0].reason, /no generated "Up/);
});

test("CLI: usage errors and --report", () => {
  const root = kb(fixture()); const rep = path.join(root, "report.txt");
  assert.strictEqual(rc.main([], { out() {} }), 2);
  assert.strictEqual(rc.main(["--root", root, "--report", rep], { out() {} }), 0);
  assert.match(fs.readFileSync(rep, "utf8"), /summary: 1 chain to repair, .*\nNothing was written\. Run again with --apply to make these changes\.\n$/);
  assert.doesNotMatch(fs.readFileSync(rep, "utf8"), /repaired|\(s\) (to|skipped)/, "a dry run never says it repaired anything");
  let said = "";
  assert.strictEqual(rc.main(["--root", root, "--apply"], { out(t) { said += t; } }), 0);
  assert.match(said, /summary: 1 chain repaired, \d+ notes? moved to trash/);
  assert.doesNotMatch(said, /Run again with --apply/);
});
