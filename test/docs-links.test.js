"use strict";
// The README and the pages of docs/ it points to (docs/LOOP-JOURNAL-PRODUCT.md, round 2): the
// quick start comes first and is the one `memglow init` prints, the README stays short, and no
// relative link or anchor points nowhere.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PAGES = ["README.md", "mcp-proxy/README.md", "docs/memory-server.md", "docs/assistant.md", "docs/memory-cost.md", "docs/viewer.md",
  "docs/integrations.md", "docs/configuration.md", "docs/api.md", "docs/hub-and-spoke.md", "docs/EVAL.md"];
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** The anchors a Markdown page offers: explicit <a id> / id="…", and GitHub's heading slugs. */
function anchorsOf(text) {
  const out = new Set();
  for (const m of text.matchAll(/\bid="([^"]+)"/g)) out.add(m[1]);
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^```/.test(line)) { fence = !fence; continue; }
    const h = fence ? null : /^#{1,6}\s+(.*?)\s*$/.exec(line);
    if (!h) continue;
    const slug = h[1].toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
    out.add(slug); out.add(slug.replace(/^-+/, ""));
  }
  return out;
}
/** Relative links of a page, outside code: [{ target, anchor }]. */
function linksOf(text) {
  const out = [];
  let fence = false;
  for (const raw of text.split("\n")) {
    if (/^```/.test(raw)) { fence = !fence; continue; }
    if (fence) continue;
    const line = raw.replace(/`[^`]*`/g, "``");
    for (const m of [...line.matchAll(/\]\(([^)\s]+)\)/g), ...line.matchAll(/\b(?:href|src)="([^"]+)"/g)]) {
      const u = m[1];
      if (/^(https?:|mailto:|data:)/.test(u)) continue;
      const [target, anchor = ""] = u.split("#");
      out.push({ target, anchor });
    }
  }
  return out;
}

test("docs: every relative link and anchor of the README and its pages resolves", () => {
  const broken = [];
  for (const page of PAGES) {
    const text = read(page);
    for (const { target, anchor } of linksOf(text)) {
      const file = target ? path.join(path.dirname(page), target) : page;
      const abs = path.join(ROOT, file);
      if (!fs.existsSync(abs)) { broken.push(`${page}: ${target} does not exist`); continue; }
      if (anchor && /\.md$/.test(file) && !anchorsOf(read(file)).has(anchor)) broken.push(`${page}: #${anchor} is not in ${file}`);
    }
  }
  assert.deepStrictEqual(broken, []);
});

test("README: short, the quick start first, then the features and the measured scores", () => {
  const lines = read("README.md").split("\n");
  assert.ok(lines.length <= 600, `README.md is ${lines.length} lines: move reference material to docs/`);
  const at = (re) => lines.findIndex((l) => re.test(l));
  const headings = lines.filter((l) => /^## /.test(l));
  assert.match(headings[0], /Quick start/);
  assert.match(headings[1], /Features/);
  assert.match(headings[2], /Measured/);
  assert.ok(at(/^## .*Quick start/) < 60, "the quick start is on the first screen after the banner");
  // The anchors other pages and sites link to are still there.
  const anchors = anchorsOf(lines.join("\n"));
  for (const a of ["quick-start", "five-minute-start", "features", "works-with", "install", "memory-server", "memory-rules", "archive", "languages",
    "memory-cost", "assistant", "activity-api", "mcp-proxy", "mcp-server", "configuration", "docker", "security", "faq", "pro-coming-soon", "demo"]) assert.ok(anchors.has(a), "#" + a);
});

test("README: the quick start is the set-up `memglow init` prints, flag for flag", () => {
  const readme = read("README.md");
  const printed = require("../bin/memglow").memoryServerLines("/home/you", "/home/you/notes", "npx memglow").join("\n");
  const server = /memory-server --root \S+ (--listen .*)$/m.exec(printed)[1];
  assert.ok(readme.includes("npx memglow memory-server --root ~/notes " + server), server);
  const entry = /claude mcp add-json memglow '.*'$/m.exec(printed)[0];
  assert.ok(readme.includes(entry), entry);
  // No placeholder path left for the reader to guess in the quick start.
  const quick = readme.slice(readme.indexOf("## 🚀 Quick start"), readme.indexOf("## ✨ Features"));
  assert.doesNotMatch(quick, /\/path\/to\//);
  assert.match(quick, /npx memglow init/);
  assert.match(quick, /npx memglow doctor/);
});

test("README: the scores quoted are the ones of the engine journal", () => {
  const readme = read("README.md"), journal = read("docs/LOOP-JOURNAL-ENGINE.md");
  // The journal's line of record (round 3, unchanged by round 4): confirmed labels, then all labels.
  assert.match(journal, /confirmed labels \(157\) \| 40\.1 \/ 64\.3 \/ 88\.5 \/ 0\.550/);
  assert.match(journal, /old labels \(173\) \| 36\.4 \/ 58\.4 \/ 80\.3 \/ 0\.499/);
  assert.match(journal, /family 63\.1 \/ 78\.3 \/ 94\.3 \/ 0\.725/);
  assert.match(journal, /effective tokens per lookup \/ answer reachable \| 3016 \/ 95\.7%/);
  const measured = readme.slice(readme.indexOf("## 📏 Measured"), readme.indexOf("## 📸 Screenshots"));
  for (const s of ["| 40% |", "| 64% |", "88% (94%", "0.55 (0.73", "96% of lookups", "≈ 3,000", "157 searches", "all 173", "36%, 58%, 80% and 0.50", "not a public benchmark"]) assert.ok(measured.includes(s), s);
});
