"use strict";
/**
 * The text of a note a limited token may see, without the names of the notes it may not see
 * (memory-server/scoped.js). What designates a hidden note becomes MASK:
 *
 *  - `[[link]]`, `![[embed]]` (heading, `^block` and alias included), `[text](target)`,
 *    `[ref]: target`, `href=` / `src=`, and memory:// addresses;
 *  - its file name anywhere, when it has several words ("garden-diary", also written garden_diary
 *    or garden%2Ddiary) or is followed by `.md`; its path, its declared permalink, and any path in
 *    a folder where every note is hidden;
 *  - a file name with spaces: in the frontmatter, before `.md`, and in the text when it is written
 *    exactly like the file and reads as a name ("Blue Heron Plan", not "project plan");
 *  - in the frontmatter (`part_of: …`), its title when it has several words.
 *
 * Not covered, on purpose: a one-word name on its own ("index", "ledger") is an ordinary word, and
 * so is a title quoted in the text. Every pass is linear in the length of the text.
 */
const path = require("path");
const { slugify } = require("../lib/store/text");
const { splitFrontmatter } = require("../lib/store/frontmatter");

const MASK = "[…]";
const NAME = /[\p{L}\p{N}_][\p{L}\p{M}\p{N}_.\/%-]*[\p{L}\p{M}\p{N}_]/gu;
const MD_LINK = /\]\((?:<([^<>\n]*)>|([^()\s]*))([^()\n]*\))?/g;
const REF_DEF = /^([ \t]{0,3}\[[^\]\n]+\]:[ \t]*)<?([^\s<>]+)>?/gm;
const ATTR = /\b((?:href|src)[ \t]*=[ \t]*)("[^"\n]*"|'[^'\n]*'|[^\s"'<>]+)/gi;
const MEMORY_URL = /memory:\/\/[^\s<>"'`()[\]|]+/gi;
const TEXT_MAX = 300; // characters of a link's [text] masked with its target

const lower = (s) => s.normalize("NFC").toLowerCase();
const noMd = (s) => s.replace(/\.md$/i, "");
const slug = (s) => (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) ? s : slugify(s, { keepSlashes: false }));
const decode = (s) => { try { return s.includes("%") ? decodeURIComponent(s) : s; } catch { return s; } };
const parents = (rel) => { const out = []; for (let i = rel.lastIndexOf("/"); i > 0; i = rel.lastIndexOf("/", i - 1)) out.push(rel.slice(0, i)); return out; };
const noProject = (p, project) => (p.startsWith(project + "/") ? p.slice(project.length + 1) : p);
/** Leading "./", "../", "/" and trailing "/" off (loops: a pattern would be quadratic on a run of slashes). */
function trimPath(s) {
  let a = 0, b = s.length;
  while (a < b && (s[a] === "." || s[a] === "/")) a++;
  while (b > a && s[b - 1] === "/") b--;
  return s.slice(a, b);
}
const newNames = (project) => ({ project, names: new Set(), single: new Set(), paths: new Set(), shownPaths: new Set(), pairs: new Set(), dirs: new Set(), shownDirs: new Set(), phrases: new Map(), known: new Map() });

/** What to look for, from the hidden notes and the visible ones (a name both have is never masked). */
function hiddenNames(hidden, shown, project = "main") {
  const N = newNames(lower(project));
  if (!hidden.length) return N;
  const pathsOf = (n) => [noMd(n.rel), n.permalink, n.generatedPermalink].map((p) => noProject(lower(p), N.project));
  const slugsOf = (n, everyTitle) => {
    const out = [n.slug, slug(lower(n.base))];
    if (n.permalinkDeclared) out.push(slug(lower(n.permalink.slice(n.permalink.lastIndexOf("/") + 1))));
    if (everyTitle || !/\s/.test(n.title)) out.push(slug(lower(n.title)));
    return out;
  };
  const pairOf = (p) => p.split("/").slice(-2).join("/");
  N.shownPaths = new Set(shown.flatMap(pathsOf));
  const shownSlugs = new Set(shown.flatMap((n) => slugsOf(n, true))), shownPairs = new Set([...N.shownPaths].map(pairOf)), shownFolders = new Set();
  for (const n of shown) for (const d of parents(lower(n.rel))) { shownFolders.add(d); N.shownDirs.add(slug(d.slice(d.lastIndexOf("/") + 1))); }
  const shownText = shown.map((n) => lower(n.title) + "\n" + lower(n.base)).join("\n");
  const addPhrase = (raw, title) => {
    if (!/\s/.test(raw.trim())) return;
    for (const text of new Set([raw.normalize("NFC"), raw.normalize("NFD")])) {
      const m = text.match(NAME);
      if (!m) continue;
      const word = m[0].replace(/^_+/, ""), phrase = text.slice(text.indexOf(word)).trim();
      if (!word || !/\s/.test(phrase) || shownText.includes(lower(phrase))) continue;
      const k = lower(word), list = N.phrases.get(k) || [];
      list.push({ text: phrase, low: phrase.toLowerCase(), title });
      N.phrases.set(k, list);
    }
  };
  for (const n of hidden) {
    for (const s of slugsOf(n, false)) if (s && !shownSlugs.has(s)) { N.single.add(s); if (s.includes("-")) N.names.add(s); }
    for (const p of pathsOf(n)) if (p.includes("/") && !N.shownPaths.has(p)) { N.paths.add(p); if (!shownPairs.has(pairOf(p))) N.pairs.add(pairOf(p)); }
    for (const d of parents(lower(n.rel))) if (d.includes("/") && !shownFolders.has(d)) N.dirs.add(d);
    addPhrase(n.base, false);
    addPhrase(n.title, true);
  }
  for (const list of N.phrases.values()) list.sort((a, b) => b.text.length - a.text.length);
  return N;
}

/** Answers already given for these names (a memory repeats its links and paths a lot); short keys, bounded. */
function remember(N, key, ask) {
  if (key.length > 300) return ask();
  let v = N.known.get(key);
  if (v === undefined) { if (N.known.size >= 20000) N.known.clear(); N.known.set(key, v = ask()); }
  return v;
}

/** Does this path or name (percent-decoded, no anchor) lead to a hidden note? `web`: it is part of a web address. */
function leadsToHidden(N, written, web = false) {
  const full = noProject(lower(noMd(trimPath(written))), N.project);
  if (!full || N.shownPaths.has(full)) return false;
  if (N.paths.has(full)) return true;
  const segs = full.split("/"), end = slug(segs[segs.length - 1]);
  if (N.names.has(end) || (!web && /\.md$/i.test(written) && N.single.has(end))) return true;
  if (segs.length < 2 || web) return false;
  if (N.pairs.has(segs.slice(-2).join("/"))) return true;
  if (segs.slice(0, -1).some((s) => { const k = slug(s); return N.names.has(k) && !N.shownDirs.has(k); })) return true;
  for (let i = 2, dir = segs[0]; i <= Math.min(segs.length, 20); i++) if (N.dirs.has(dir += "/" + segs[i - 1])) return true;
  return false;
}

/**
 * maskText(raw, N, resolve, dir) → the text a limited token gets.
 * N = hiddenNames(…); resolve(target) = "shown" when this [[target]] is a visible note, else
 * "hidden" when it is a hidden one, else null; dir = the note's own folder (relative links).
 */
function maskText(raw, N, resolve, dir = "") {
  /** The target of a link, whatever its form. */
  const target = (t) => remember(N, "link\n" + dir + "\n" + t, () => findTarget(t));
  const findTarget = (t) => {
    const s = decode(t.trim()).replace(/^memory:\/\//i, "");
    if (/^(https?|mailto):/i.test(s)) return false;
    for (const x of new Set([s, s.split(/[#?^|\\]/)[0].trim()])) {
      if (!x) continue;
      const bare = noMd(trimPath(x)), found = resolve(x) || (bare && resolve(bare));
      if (found) return found === "hidden";
      if (leadsToHidden(N, x) || (x.includes("/") && leadsToHidden(N, path.posix.join(dir, x)))) return true;
    }
    return false;
  };

  // 1. [[…]]: from each "[[" to the first "]" of the line; what lies between is looked at once.
  const at = (re, from) => { re.lastIndex = from; const m = re.exec(raw); return m ? m.index : raw.length; };
  const stopRe = /[\]\n]/g;
  let out = "", from = 0;
  for (let i = raw.indexOf("[["); i >= 0;) {
    const stop = at(stopRe, i + 2);
    if (raw[stop] === "]" && raw[stop + 1] === "]" && raw.slice(i + 2, stop).split("[[").some((x) => target(x.replace(/^\[+/, "").split("|")[0]))) {
      out += raw.slice(from, raw[i - 1] === "!" && i > from ? i - 1 : i) + MASK;
      from = stop + 2;
    }
    i = raw.indexOf("[[", stop);
  }
  let text = out + raw.slice(from);

  // 2. Markdown links, with their text; reference definitions; HTML attributes; memory:// addresses.
  out = ""; from = 0;
  for (const m of text.matchAll(MD_LINK)) {
    let whole = m[2] !== undefined && m[3] ? m[2] + m[3].slice(0, -1) : ""; // a target with spaces, not encoded
    const title = whole.search(/\s["']/);
    if (title >= 0) whole = whole.slice(0, title);
    if (!target(m[1] !== undefined ? m[1] : m[2]) && !(whole && target(whole))) continue;
    const open = Math.max(from, m.index - TEXT_MAX), before = text.slice(open, m.index), b = before.lastIndexOf("[");
    const start = b >= 0 && !before.slice(b).includes("\n") ? open + b : m.index;
    out += text.slice(from, start) + MASK;
    from = m.index + m[0].length;
  }
  text = out + text.slice(from);
  text = text
    .replace(REF_DEF, (all, head, t) => (target(t) ? head + MASK : all))
    .replace(ATTR, (all, head, t) => { const q = /^["']/.test(t) ? t[0] : ""; return target(q ? t.slice(1, -1) : t) ? head + q + MASK + q : all; })
    .replace(MEMORY_URL, (u) => (target(u) ? MASK : u));

  // 3. Names, paths and phrases in what is left.
  const fmEnd = splitFrontmatter(text).bodyOffset;
  out = ""; from = 0;
  NAME.lastIndex = 0;
  for (let m; (m = NAME.exec(text));) {
    const w = m[0], start = m.index;
    let end = -1;
    const plain = !/[-_.\/%]/.test(w); // one ordinary word (most of a text): at most the start of a phrase
    const web = !plain && text.startsWith("://", start - 3);
    if (!plain && remember(N, (web ? "web\n" : "name\n") + w, () => leadsToHidden(N, decode(w), web))) end = start + w.length;
    else if (N.phrases.size) {
      let first = start;
      if (!plain) { first += w.lastIndexOf("/") + 1; while (text[first] === "_") first++; }
      for (const p of N.phrases.get(lower(text.slice(first, start + w.length))) || []) {
        const stop = first + p.text.length, seen = text.slice(first, stop);
        if (seen.toLowerCase() !== p.low) continue;
        const md = /^\.md(?![\p{L}\p{N}])/iu.test(text.slice(stop, stop + 5));
        if (!md && /^[\p{L}\p{M}\p{N}]/u.test(text.slice(stop, stop + 2))) continue;
        if (!(md || start < fmEnd || (!p.title && seen === p.text && /\s\p{Lu}/u.test(p.text)))) continue;
        end = md ? stop + 3 : stop;
        break;
      }
    }
    if (end < 0) continue;
    out += text.slice(from, start) + MASK;
    from = NAME.lastIndex = end;
  }
  return out + text.slice(from);
}

module.exports = { maskText, hiddenNames, MASK };
