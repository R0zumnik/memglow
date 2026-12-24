"use strict";
// The reading experience (area: note — docs/DESIGN-DIRECTION.md): public/note.js reads a note's
// Markdown and builds the page with DOM nodes only. These tests hold the promise that matters
// most — a note's text never becomes markup or script — then the shapes of Markdown, who a note
// belongs to, the line diff, the words in eight languages and the stylesheet's floors.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const note = require("../public/note.js");
const LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];

/** A stand-in for `document`: the renderer may only create elements and text nodes. */
function fakeDoc() {
  const mk = (tag) => ({
    tag, attrs: {}, children: [], className: "",
    setAttribute(k, v) { this.attrs[k] = String(v); },
    appendChild(c) { this.children.push(c); return c; },
  });
  return { createElement: (t) => mk(String(t)), createTextNode: (s) => ({ text: String(s) }) };
}
function walk(n, f) { f(n); (n.children || []).forEach((c) => walk(c, f)); }
function textOf(n) { let s = ""; walk(n, (x) => { if (typeof x.text === "string") s += x.text; }); return s; }
function all(n, tag) { const out = []; walk(n, (x) => { if (x.tag === tag) out.push(x); }); return out; }
/** The tree as HTML would write it — text escaped, so a tag in a note shows as &lt;tag&gt;. */
function html(n) {
  if (typeof n.text === "string") return n.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const a = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v.replace(/"/g, "&quot;")}"`).join("");
  return `<${n.tag}${n.className ? ` class="${n.className}"` : ""}${a}>${n.children.map(html).join("")}</${n.tag}>`;
}
const KNOWN = { "user-the-family": { id: "user-the-family", label: "The family", theme: "family" }, "project-memglow": { id: "project-memglow", label: "Memglow", theme: "tech" } };
function render(md, opt) {
  const doc = fakeDoc(), root = doc.createElement("article");
  note.noteRender(note.noteBlocks(md), doc, root, Object.assign({ resolve: (t) => KNOWN[t] || KNOWN[note.noteSlug(t)] || null, t: (k) => k, headings: [] }, opt || {}));
  return root;
}

const HOSTILE = [
  '<img src=x onerror="window.__xss=1">',
  "<script>window.__xss=2</script>",
  "<b onmouseover=alert(1)>bold</b>",
  "<iframe srcdoc='<script>parent.__xss=3</script>'></iframe>",
  "<svg/onload=alert(1)>",
  "<a href=\"javascript:alert(1)\">x</a>",
  "[click](javascript:window.__xss=4)",
  "[click](JaVaScRiPt:alert(1))",
  "[click](java\tscript:alert(1))",
  "[click](&#106;avascript:alert(1))",
  "[click]( javascript:alert(1) )",
  "[data](data:text/html,<script>alert(1)</script>)",
  "[data](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
  "[vb](vbscript:msgbox(1))",
  "[file](file:///etc/passwd)",
  "[rel](//evil.example/x)",
  "[blob](blob:https://example.org/1)",
  "![evil](javascript:alert(1))",
  "![evil](x\" onerror=\"alert(1))",
  "<javascript:alert(1)>",
  "[[<img src=x onerror=window.__xss=5>]]",
  '[[x" onclick="window.__xss=6]]',
  '[[user-the-family|<script>alert(1)</script>]]',
  '[t](https://example.org "x\\" onmouseover=\\"alert(1)")',
  "[t](https://example.org/\"onmouseover=\"alert(1))",
  "```\"><script>alert(1)</script>\n</code></pre><script>alert(2)</script>\n```",
  "| a | b |\n|---|---|\n| <script>alert(1)</script> | <img src=x onerror=alert(1)> |",
  "- [ ] <input onfocus=alert(1) autofocus>\n- [x\" onclick=\"alert(1)] cat",
  "# <img src=x onerror=alert(1)>",
  "> <style>*{display:none}</style>",
];
const TAGS = new Set(["article", "p", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "div", "span", "table", "thead", "tbody", "tr", "th", "td", "a", "strong", "em", "del", "br", "hr", "button"]);
const ATTRS = new Set(["href", "target", "rel", "title", "data-note", "data-copy", "id", "tabindex", "role", "aria-label", "scope", "start", "type"]);

test("note: no text of a note becomes markup — hostile notes render as text, with no tag, attribute or link of their own", () => {
  for (const md of HOSTILE.concat([HOSTILE.join("\n\n"), HOSTILE.join("\n")])) {
    const root = render(md, { copy: true });
    walk(root, (n) => {
      if (!n.tag) return;
      assert.ok(TAGS.has(n.tag), `<${n.tag}> built from: ${md.slice(0, 60)}`);
      for (const [k, v] of Object.entries(n.attrs)) {
        assert.ok(ATTRS.has(k), `attribute ${k} built from: ${md.slice(0, 60)}`);
        assert.ok(!/^on/i.test(k), k);
        if (k === "href") assert.match(v, /^(https?:\/\/[^\s]|mailto:[^\s]|\?note=[A-Za-z0-9%._~-]+$|#note-[a-z]-?\d*$)/, `href ${v} built from: ${md.slice(0, 60)}`);
        if (k === "id") assert.match(v, /^note-h-\d+$/);
        if (k === "target") assert.strictEqual(v, "_blank");
        if (k === "rel") assert.strictEqual(v, "noopener noreferrer nofollow");
      }
      // a class never carries a word of the note
      assert.match(n.className, /^(|(note-[a-z0-9_-]+|th--[A-Za-z0-9_-]+)( (note-[a-z0-9_-]+|th--[A-Za-z0-9_-]+))*)$/, "class " + n.className);
      if (n.tag === "a" && /^https?:|^mailto:/.test(n.attrs.href || "")) { assert.strictEqual(n.attrs.target, "_blank"); assert.strictEqual(n.attrs.rel, "noopener noreferrer nofollow"); }
    });
    // never an element that can run or load something
    for (const bad of ["script", "img", "iframe", "svg", "style", "input", "object", "embed", "link", "form", "b"]) assert.strictEqual(all(root, bad).length, 0, bad);
    // and every javascript: / data: stayed text
    for (const a of all(root, "a")) assert.ok(!/javascript:|data:|vbscript:|file:|blob:/i.test(a.attrs.href), a.attrs.href);
  }
  const root = render(HOSTILE[0] + " and " + HOSTILE[1]);
  assert.ok(textOf(root).includes('<img src=x onerror="window.__xss=1">'), "the tag is shown as written");
  assert.ok(html(root).includes("&lt;script&gt;window.__xss=2&lt;/script&gt;"));
});

test("note: the page's script never parses a string as HTML", () => {
  const js = read("public/note.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const bad of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "DOMParser", "createContextualFragment", "eval(", "new Function", "setAttribute(\"style\"", "srcdoc", ".src ="]) {
    assert.ok(!js.includes(bad), "note.js uses " + bad);
  }
  // an image of a note is never loaded: no <img> is ever built
  assert.ok(!/createElement\(\s*["']img["']/.test(js) && !/el\(\s*["'](img|script|iframe|style|object|embed)["']/.test(js));
  // every tag the renderer builds is written in the source, never taken from the note
  for (const m of js.matchAll(/\bel\(\s*([^,)]+)/g)) assert.match(m[1].trim(), /^("[a-z0-9]+"|tag|"h" \+ level|b\.ordered \? "ol" : "ul"|n\.t|r\.op === "\+" \? "ins" : r\.op === "-" \? "del" : "span")$/, "el(" + m[1]);
  assert.match(js, /if \(n\.t === "strong" \|\| n\.t === "em" \|\| n\.t === "del"\) \{ var e = el\(n\.t\)/, "n.t is one of three known tags when it names one");
});

test("note: links — http, https and mailto only; spaces and control characters do not hide a scheme", () => {
  const ok = { "https://example.org/a?b=1#c": "https://example.org/a?b=1#c", "HTTP://EXAMPLE.org": "HTTP://EXAMPLE.org", "mailto:a@b.co": "mailto:a@b.co", " https://example.org ": "https://example.org" };
  for (const [k, v] of Object.entries(ok)) assert.strictEqual(note.noteSafeHref(k), v, k);
  for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "java\tscript:alert(1)", "java\nscript:alert(1)", " javascript:alert(1)", "\u0001javascript:alert(1)", "jav\u200Bascript:alert(1)",
    "data:text/html,x", "vbscript:x", "file:///etc/passwd", "blob:https://x/1", "//example.org", "/relative", "relative.md", "#anchor", "?note=x", "https:", "https://", "https:///x", "http:/x", "mailto:", "ftp://example.org", "", null, undefined, {}, "x-https://example.org", "about:blank", "ws://x.y"]) {
    assert.strictEqual(note.noteSafeHref(bad), null, String(bad));
  }
  const root = render("[site](https://example.org/a_b \"T\") <https://example.org/auto> <me@example.org> see https://example.org/path_(x). ![pic](https://example.org/p.png)");
  const as = all(root, "a");
  assert.deepStrictEqual(as.map((a) => a.attrs.href), ["https://example.org/a_b", "https://example.org/auto", "mailto:me@example.org", "https://example.org/path_(x)", "https://example.org/p.png"]);
  assert.strictEqual(as[0].attrs.title, "T");
  assert.strictEqual(textOf(as[4]), "note.image", "an image is a link in words, never loaded");
  assert.strictEqual(all(root, "img").length, 0);
});

test("note: [[wiki links]] open a note of the memory; an unknown name is text", () => {
  const root = render("See [[user-the-family]], [[The Family|the family]], [[memory/user/user-the-family]], [[nobody]] and [text](project-memglow.md).");
  const as = all(root, "a");
  assert.deepStrictEqual(as.map((a) => [a.attrs.href, a.attrs["data-note"], textOf(a), a.className]), [
    ["?note=user-the-family", "user-the-family", "The family", "note-wiki th--family"],
    ["?note=project-memglow", "project-memglow", "text", "note-wiki th--tech"],
  ], "the two that resolve");
  const missing = all(root, "span").filter((s) => /note-wiki--missing/.test(s.className));
  assert.deepStrictEqual(missing.map(textOf), ["the family", "memory/user/user-the-family", "nobody"]);
  // an id is encoded into the address, whatever it holds
  const odd = render("[[a b&c]]", { resolve: () => ({ id: 'a b&c"<', label: "L", theme: 'x" onload="y' }) });
  assert.strictEqual(all(odd, "a")[0].attrs.href, "?note=a%20b%26c%22%3C");
  assert.strictEqual(all(odd, "a")[0].className, "note-wiki th--xonloady");
  assert.strictEqual(note.noteSlug("The  Fämily!"), "the-family");
});

test("note: Markdown — titles, emphasis, lists, tasks, quotes, code, tables, rules", () => {
  const md = ["# Title", "", "Intro with **bold**, *italic*, ***both***, ~~gone~~, `co*de*`, snake_case_word, 2 * 3 * 4 and a\\*b.", "Second line of the same paragraph.  ", "After a break.", "",
    "## Chapter", "- one", "- two", "  - nested **x**", "    1. deep", "- [fact] seen #tag", "", "3. three", "4. four", "", "- [ ] to do", "- [x] done", "",
    "> quoted *words*", "> - in a quote", "", "```js", "let a = '<b>';", "  [[not-a-link]] **not bold**", "```", "", "| A | B | C |", "|:--|:-:|--:|", "| 1 | `x` \\| y | [[user-the-family]] |", "| only |", "", "---", "", "#### Small", "#notatitle and text"].join("\n");
  const blocks = note.noteBlocks(md);
  assert.deepStrictEqual(blocks.map((b) => b.t), ["h", "p", "h", "list", "list", "list", "quote", "code", "table", "hr", "h", "p"]);
  const root = render(md), h = html(root);
  assert.ok(h.includes('<h3 class="note-h note-h1" id="note-h-0" tabindex="-1">Title</h3>'), "a note's first level sits under the card's <h2>");
  assert.ok(h.includes('<h4 class="note-h note-h2" id="note-h-1" tabindex="-1">Chapter</h4>'));
  assert.ok(h.includes('<h6 class="note-h note-h4" id="note-h-2" tabindex="-1">Small</h6>'));
  assert.ok(h.includes("<p>Intro with <strong>bold</strong>, <em>italic</em>, <strong><em>both</em></strong>, <del>gone</del>, <code class=\"note-c\">co*de*</code>, snake_case_word, 2 * 3 * 4 and a*b. Second line of the same paragraph.<br></br>After a break.</p>"), h.slice(0, 600));
  assert.ok(h.includes('<ul class="note-list"><li>one</li><li>two<ul class="note-list"><li>nested <strong>x</strong><ol class="note-list"><li>deep</li></ol></li></ul></li><li><span class="note-cat">fact</span>seen #tag</li></ul>'), h);
  assert.ok(h.includes('<ol class="note-list" start="3"><li>three</li><li>four</li></ol>'));
  assert.ok(h.includes('<ul class="note-list note-list--tasks"><li class="note-task"><span class="note-task__box" role="img" aria-label="note.taskTodo"></span>to do</li><li class="note-task note-task--done"><span class="note-task__box" role="img" aria-label="note.taskDone"></span>done</li></ul>'));
  assert.ok(h.includes('<blockquote class="note-quote"><p>quoted <em>words</em></p><ul class="note-list"><li>in a quote</li></ul></blockquote>'));
  assert.ok(h.includes('<div class="note-code"><span class="note-code__lang">js</span><pre class="note-code__pre" tabindex="0"><code>let a = \'&lt;b&gt;\';\n  [[not-a-link]] **not bold**</code></pre></div>'), "code is kept as written");
  assert.ok(h.includes('<th scope="col">A</th><th class="note-al-c" scope="col">B</th><th class="note-al-r" scope="col">C</th>'));
  assert.ok(h.includes('<tr><td>1</td><td class="note-al-c"><code class="note-c">x</code> | y</td><td class="note-al-r"><a class="note-wiki th--family" href="?note=user-the-family" data-note="user-the-family">The family</a></td></tr><tr><td>only</td><td class="note-al-c"></td><td class="note-al-r"></td></tr>'));
  assert.ok(h.includes('<hr class="note-hr"></hr>'));
  assert.ok(h.includes("<p>#notatitle and text</p>"), "a tag is not a title");
  // a table needs its line of dashes; a lone bar is text
  assert.deepStrictEqual(note.noteBlocks("a | b\nc | d").map((b) => b.t), ["p"]);
  assert.deepStrictEqual(note.noteCells("| a | b \\| c |  |"), ["a", "b | c", ""]);
  // loose list: paragraphs; an unclosed fence runs to the end; Windows line ends
  assert.ok(html(render("- a\n\n- b\n\n  more")).includes("<li><p>a</p></li><li><p>b</p><p>more</p></li>"));
  assert.deepStrictEqual(note.noteBlocks("```\r\nx\r\n"), [{ t: "code", lang: "", s: "x\n" }]);
  assert.deepStrictEqual(note.noteBlocks(""), []);
  assert.deepStrictEqual(note.noteBlocks(null), []);
  assert.strictEqual(note.noteText(note.noteInline("**a** `b` [[c|d]] [e](https://x.y)")), "a b d e");
});

test("note: a huge or twisted note cannot freeze the page", () => {
  const t0 = Date.now();
  for (const s of ["*".repeat(60000), "[".repeat(60000), "`".repeat(60001), "_a".repeat(40000), "**a ".repeat(30000), "[[".repeat(40000), "> ".repeat(30000) + "x", "- ".repeat(20000) + "x",
    ("  ".repeat(40) + "- x\n").repeat(400), "|a".repeat(20000) + "\n" + "|-".repeat(20000), "https://".repeat(20000), "<".repeat(60000), "~~".repeat(40000), "![".repeat(40000)]) {
    const root = render(s);
    assert.ok(root.children.length >= 1);
  }
  assert.ok(Date.now() - t0 < 20000, "took " + (Date.now() - t0) + " ms");
  // beyond the cap the tail is plain text, never dropped
  const big = "# T\n\n" + "word ".repeat(120000);
  const blocks = note.noteBlocks(big);
  assert.strictEqual(blocks[blocks.length - 1].t, "code");
  // deep nesting ends as text
  assert.ok(textOf(render("> ".repeat(40) + "deep")).includes("deep"));
});

test("note: who a note belongs to — hub, parts, related, mentioned by", () => {
  const part = { id: "user-owner-profile-core", outgoing: ["user-owner-profile", "reference-pro-acme", "user-the-family"], incoming: ["user-owner-profile", "project-x"],
    body: "Up: [[user-owner-profile]] — part of the owner's profile hub.\n\nPart of [[user-owner-profile]] (split on 2026-10-02).\n\nText [[reference-pro-acme]]." };
  assert.deepStrictEqual(note.noteRelations(part), { hub: "user-owner-profile", parts: [], related: ["reference-pro-acme", "user-the-family"], mentionedBy: ["project-x"] });
  const hub = { id: "user-owner-profile", outgoing: ["user-owner-profile-core", "user-owner-profile-ios-no-vpn", "feedback-style"], incoming: ["user-owner-profile-core", "user-the-family", "MEMORY"],
    body: "Summary note since 2026-10-02.\n\n## Parts\n- [[user-owner-profile-core]] — identity\n- [[user-owner-profile-ios-no-vpn]] — no VPN\n\n## Else\n- [[feedback-style]]" };
  assert.deepStrictEqual(note.noteRelations(hub), { hub: null, parts: ["user-owner-profile-core", "user-owner-profile-ios-no-vpn"], related: ["feedback-style"], mentionedBy: ["user-the-family", "MEMORY"] });
  // without a line that says it: the name, and a link both ways
  assert.strictEqual(note.noteRelations({ id: "a-b-c", outgoing: ["a-b", "a"], incoming: ["a-b", "a"], body: "" }).hub, "a-b");
  assert.strictEqual(note.noteRelations({ id: "a-b-c", outgoing: ["a-b"], incoming: [], body: "" }).hub, null, "a link one way is not a hub");
  assert.strictEqual(note.noteRelations({ id: "x", outgoing: ["y"], incoming: [], body: "Split on 2026-10-02 from [[y]]." }).hub, "y");
  assert.strictEqual(note.noteRelations({ id: "x", outgoing: [], incoming: [], body: "Up: [[unknown]]" }).hub, null, "a hub that is not a linked note is not shown");
  assert.deepStrictEqual(note.noteRelations({}), { hub: null, parts: [], related: [], mentionedBy: [] });
  assert.strictEqual(note.noteShortLabel("Owner profile core", "Owner profile"), "Core");
  assert.strictEqual(note.noteShortLabel("Owner profiles", "Owner profile"), "Owner profiles");
  assert.strictEqual(note.noteShortLabel("Other", "Owner profile"), "Other");
  assert.strictEqual(note.noteReadMinutes("word ".repeat(460)), 2);
  assert.strictEqual(note.noteReadMinutes(""), 1);
});

test("note: what changed — a line diff, folded around the changes", () => {
  const a = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"].join("\n");
  const b = ["one", "two", "three", "four", "FIVE", "six", "seven", "eight", "nine", "ten", "eleven"].join("\n");
  const d = note.noteDiff(a, b);
  assert.deepStrictEqual([d.plus, d.minus], [2, 1]);
  assert.strictEqual(d.rows.filter((r) => r.op !== "-").map((r) => r.s).join("\n"), b, "the kept and added lines are the new text");
  assert.strictEqual(d.rows.filter((r) => r.op !== "+").map((r) => r.s).join("\n"), a, "the kept and removed lines are the old text");
  assert.deepStrictEqual(note.noteHunks(d.rows, 1).map((r) => r.gap ? "…" + r.gap : r.op + r.s), ["…3", " four", "-five", "+FIVE", " six", "…3", " ten", "+eleven"]);
  assert.deepStrictEqual(note.noteDiff("x", "x"), { rows: [{ op: " ", s: "x" }], plus: 0, minus: 0 });
  assert.deepStrictEqual(note.noteDiff("a\nb  \nc", "a\nb\nc").plus, 0, "a space at the end of a line is not a change");
  const moved = note.noteDiff("a\nb\nc\nd", "d\na\nb\nc");
  assert.deepStrictEqual([moved.plus, moved.minus], [1, 1]);
  // two long texts with nothing in common: no freeze, everything removed then added
  const t0 = Date.now(), big = note.noteDiff(Array.from({ length: 3000 }, (_, i) => "a" + i).join("\n"), Array.from({ length: 3000 }, (_, i) => "b" + i).join("\n"));
  assert.deepStrictEqual([big.plus, big.minus], [3000, 3000]);
  assert.ok(Date.now() - t0 < 5000);
  assert.deepStrictEqual(note.noteDiff("", "new").rows.map((r) => r.op), ["-", "+"]);
});

test("note: the words — English fallback is en.json's, eight languages, placed after their anchor", () => {
  const en = JSON.parse(read("public/i18n/en.json"));
  for (const k of Object.keys(note.EN_NOTE)) assert.deepStrictEqual(note.EN_NOTE[k], en[k], k);
  const mine = Object.keys(note.EN_NOTE).filter((k) => k.startsWith("note."));
  assert.ok(mine.length >= 20);
  const js = read("public/note.js");
  for (const k of mine) assert.ok(js.split('"' + k + '"').length > 2, k + " is declared and used");
  for (const m of js.matchAll(/\bT\("([a-zA-Z.]+)"/g)) assert.ok(note.EN_NOTE[m[1]], m[1] + " has no English fallback");
  for (const l of LANGS) {
    const raw = read("public/i18n/" + l + ".json"), d = JSON.parse(raw), keys = Object.keys(d);
    assert.deepStrictEqual(keys.filter((k) => k.startsWith("note.")), mine, l + ": the note's keys, in order");
    assert.strictEqual(keys[keys.indexOf("panel.incoming") + 1], "note.where", l + ": directly after the anchor key");
    if (l !== "en") for (const k of ["note.changedNow", "note.mentionedBy", "note.toc", "note.seeChanges"]) assert.notStrictEqual(JSON.stringify(d[k]), JSON.stringify(en[k]), l + " " + k + " is translated");
  }
  assert.ok(!/\b(vous|votre|vos)\b/i.test(mine.map((k) => JSON.stringify(JSON.parse(read("public/i18n/fr.json"))[k])).join(" ")), "French says tu");
});

test("note: the stylesheet — a reading face at 17 px / 1.68, 44 px controls on a phone, still under reduced motion, its own area only", () => {
  const css = read("public/note.css"), tokens = read("public/tokens.css");
  assert.match(tokens, /--mg-t-md: 1\.0625rem/); assert.match(tokens, /--mg-lh-read: 1\.68/);
  assert.match(css, /\.note-body \{[^}]*font: var\(--mg-t-md\)\/var\(--mg-lh-read\) var\(--mg-f-read\)/);
  assert.match(css, /\.note-body \{[^}]*overflow-wrap: anywhere/, "a long path breaks instead of widening the page");
  assert.match(css, /\.note-code__pre \{[^}]*overflow-x: auto/); assert.match(css, /\.note-table \{[^}]*overflow-x: auto/);
  assert.match(css, /--note-w: var\(--mg-note-w\)/, "the page's width is the shared token");
  assert.match(fs.readFileSync(path.join(__dirname, "..", "public", "tokens.css"), "utf8"), /--mg-note-w: 37rem/, "66 characters of the reading face and two 32 px margins");
  const phone = css.split("@media " + note.NOTE_PHONE_QUERY + " {")[1].split("@media (prefers-reduced-motion")[0];
  assert.ok(phone, "the phone block uses the page's one phone query");
  assert.strictEqual(note.NOTE_PHONE_QUERY, require("../public/app.js").COMPACT_QUERY);
  for (const c of [".note-back", ".note-crumb__hub", ".note-jump__a", ".note-tab", ".note-toc__sum", ".note-toc__a", ".note-more", ".note-changed__see", ".note-code__copy"]) {
    const rule = phone.split("\n").filter((l) => l.includes(c + " ") || l.includes(c + ",") || l.includes(c + " {"))[0];
    assert.ok(rule && /var\(--mg-tap\)/.test(rule), c + " is 44 px on a phone");
  }
  assert.match(css, /\.mg-shell \.note-row \{[^}]*min-height: 44px/);
  const reduce = css.split("@media (prefers-reduced-motion: reduce)")[1];
  for (const k of [...css.matchAll(/^\.(note-[a-z-]+) \{ animation:/gm)].map((m) => m[1])) assert.ok(reduce.includes("." + k + " { animation: none; }"), k);
  // nothing under 12 px; no colour of its own (tokens only)
  assert.ok(!/#[0-9A-Fa-f]{3,8}\b/.test(css.replace(/\/\*[\s\S]*?\*\//g, "")), "colours come from tokens.css");
  assert.ok(!/font(-size)?:[^;]*\b(\d|1[01])px/.test(css), "nothing under 12 px");
  // the area's own elements only: the card, what note.js builds, and nothing of the stage or the dock
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "").match(/(^|\}|\{)\s*([^{}@]+)\{/g).map((s) => s.replace(/^[{}]/, "").replace(/\{$/, "").trim()).filter(Boolean);
  for (const s of selectors) for (const one of s.split(",")) assert.match(one, /\.mem-panneau|\.note-|\.mem-lien|\.mem-corps__/, "note.css styles " + one.trim());
  for (const f of ["note.css", "note.js"]) assert.ok(!/\bstar(s|field|ry)?\b|étoile/i.test(read("public/" + f)), f);
});

// S6 of the 12-21 critique: on a phone the note's header was two lines of green capitals, the second
// ending on a dangling "·". One eyebrow in the bar (group · age), the rest after the description.
test("note header on a phone: one eyebrow line (group · short age); reading time and size after the description, quiet; no dangling dot", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "note.css"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "note.js"), "utf8");
  assert.deepStrictEqual(note.noteShortAge(13 * 60000), { key: "home.min", n: 13 });
  assert.deepStrictEqual(note.noteShortAge(3 * 3600000 + 5), { key: "home.hour", n: 3 });
  assert.deepStrictEqual(note.noteShortAge(50 * 3600000), { key: "home.day", n: 2 });
  assert.deepStrictEqual(note.noteShortAge(20000), { key: "shell.justNow" });
  const phone = css.slice(css.indexOf("/* ---- 4. The phone"));
  assert.match(phone, /\.note-meta, \.note-crumb__sub \{ display: none; \}/, "no caps lines above the title");
  assert.match(phone, /\.note-crumb__when \{ display: inline;/, "the age joins the group in the bar");
  assert.match(phone, /\.note-facts \{ display: flex;[^}]*color: var\(--mg-ink-3\);[^}]*font: 400 /, "quiet ink, no capitals");
  assert.ok(!/\.note-facts \{[^}]*text-transform/.test(phone));
  assert.match(css, /\.note-facts, \.note-crumb__when \{ display: none; \}/, "a computer keeps its one-line eyebrow");
  assert.match(js, /\[meta, title, desc, facts, jump,/, "after the description");
  // The separator is drawn before each fact and clipped at a line's start: no element holds a "·" any more.
  assert.match(css, /\.note-fact::before \{ content: "·";/);
  assert.match(css, /\.note-meta \{[^}]*overflow: hidden;/);
  assert.ok(!/note-meta__sep/.test(js + css));
});

/** A browser's history, small: entries, an index, and "popstate" delivered at once. */
function fakeBrowser(search) {
  const b = { entries: [{ state: null, url: "/" + (search || "") }], at: 0, pop: null, shown: [], closed: 0, current: null, phone: false };
  b.history = {
    get state() { return b.entries[b.at].state; },
    pushState(st, _t, url) { b.entries.length = b.at + 1; b.entries.push({ state: st, url }); b.at++; },
    replaceState(st, _t, url) { b.entries[b.at] = { state: st, url }; },
    go(n) { const to = b.at + n; if (to < 0 || to >= b.entries.length) return; b.at = to; if (b.pop) b.pop(b.entries[b.at].state); },
    back() { this.go(-1); },
    forward() { this.go(1); },
  };
  b.hist = note.noteHistory({
    history: b.history, phone: () => b.phone,
    search: () => { const u = b.entries[b.at].url; return u.indexOf("?") >= 0 ? u.slice(u.indexOf("?")) : ""; },
    path: () => "/",
    known: (id) => /^[a-z]$/.test(id),
    show: (id) => { if (id === b.current) return false; b.shown.push(id); b.open(id); return true; },
    close: () => { b.closed++; b.current = null; },
  });
  b.pop = (st) => b.hist.pop(st);
  /** The page shows a note (a click, a link, or the history). */
  b.open = (id) => { const same = b.current === id; b.current = id; b.hist.opened(id, same); };
  /** The person closes the page. */
  b.close = () => { b.current = null; b.hist.closed(); };
  b.urls = () => b.entries.map((e) => e.url);
  return b;
}

test("history: Back after a link shows the note read before, then closes the page", () => {
  const b = fakeBrowser();
  b.open("a");
  b.open("b"); // a link in A
  b.open("c"); // a link in B
  assert.deepStrictEqual(b.urls(), ["/", "?note=a", "?note=b", "?note=c"], "one entry per link followed");
  assert.strictEqual(b.hist.depth(), 3);
  b.history.back();
  assert.strictEqual(b.current, "b", "Back: the note read before");
  assert.strictEqual(b.closed, 0, "the page stays open");
  assert.deepStrictEqual(b.urls(), ["/", "?note=a", "?note=b", "?note=c"], "coming back writes no entry");
  b.history.back();
  assert.strictEqual(b.current, "a");
  b.history.forward();
  assert.strictEqual(b.current, "b", "Forward works too");
  b.history.back();
  b.history.back();
  assert.strictEqual(b.closed, 1, "Back from the first note closes the page");
  assert.strictEqual(b.at, 0);
  assert.strictEqual(b.hist.depth(), 0);
});

test("history: Close takes every entry back at once; a note read again writes nothing", () => {
  const b = fakeBrowser();
  b.open("a");
  b.open("a"); // rewritten on disk, read again in place
  assert.strictEqual(b.entries.length, 2);
  b.open("b");
  b.open("c");
  b.close();
  assert.strictEqual(b.at, 0, "the browser is back where it was before the first note");
  assert.strictEqual(b.closed, 0, "and that move closes nothing twice");
  assert.deepStrictEqual(b.shown, [], "nor reopens a note");
  // The next Back would leave the page: nothing of ours is under it.
  b.history.back();
  assert.strictEqual(b.at, 0);
  // Open again: a fresh walk.
  b.open("d");
  assert.deepStrictEqual(b.urls(), ["/", "?note=d"]);
  b.close();
  assert.strictEqual(b.at, 0);
});

test("history: the page's own back arrow is the same step as the browser's", () => {
  const b = fakeBrowser();
  b.open("a");
  assert.strictEqual(b.hist.back(), false, "one note: nothing to step back to, the caller opens what it wants");
  b.open("b");
  assert.strictEqual(b.hist.back(), true);
  assert.strictEqual(b.current, "a");
  assert.strictEqual(b.at, 1);
  b.history.back();
  assert.strictEqual(b.closed, 1, "no stale entry left behind by the arrow");
});

test("history: a reload on a note keeps the walk; a pasted link has the plain page under it; never more than 24 entries", () => {
  // Reload: the entry the browser is on already names the note (depth 2: reached by a link).
  const b = fakeBrowser();
  b.entries = [{ state: null, url: "/" }, { state: { memglowNote: "a", memglowDepth: 1 }, url: "?note=a" }, { state: { memglowNote: "b", memglowDepth: 2 }, url: "?note=b" }];
  b.at = 2;
  b.open("b");
  assert.strictEqual(b.entries.length, 3, "nothing pushed");
  b.history.back();
  assert.strictEqual(b.current, "a");
  b.history.back();
  assert.strictEqual(b.closed, 1);
  // A link pasted in the address bar: /?note=a with no state.
  const p = fakeBrowser("?note=a&x=1");
  p.open("a");
  assert.deepStrictEqual(p.urls(), ["/?x=1", "?note=a"]);
  p.history.back();
  assert.strictEqual(p.closed, 1, "Back closes the note and stays on the page");
  // The cap.
  const c = fakeBrowser();
  "abcdefghijklmnopqrstuvwxyz".split("").forEach((id) => c.open(id));
  assert.strictEqual(c.hist.depth(), note.NOTE_HISTORY);
  assert.strictEqual(c.entries.length, note.NOTE_HISTORY + 1);
  assert.strictEqual(c.entries[c.at].url, "?note=z", "the last entry is rewritten");
  c.close();
  assert.strictEqual(c.at, 0);
  // An entry that names a note which no longer exists: the page closes instead of showing nothing.
  const g = fakeBrowser();
  g.open("a");
  g.open("b");
  g.entries[1].state = { memglowNote: "GONE", memglowDepth: 1 };
  g.history.back();
  assert.strictEqual(g.closed, 1);
  // On the phone layout this history is app.js's: nothing is written here.
  const ph = fakeBrowser();
  ph.phone = true;
  ph.open("a");
  ph.open("b");
  assert.strictEqual(ph.entries.length, 1);
  assert.strictEqual(ph.hist.back(), false);
  assert.strictEqual(note.noteHistory({ history: null, phone: () => false }).back(), false, "no History API: Escape and Close still close");
});

test("history: the page is wired to it", () => {
  const js = read("public/note.js");
  assert.match(js, /window\.addEventListener\("popstate", function \(e\) \{ hist\.pop\(e\.state\); \}\);/);
  assert.match(js, /hist\.opened\(id, same\);/);
  assert.match(js, /hist\.closed\(\);/);
  assert.match(js, /if \(!hist\.back\(\)\) open\(prev\);/);
});
