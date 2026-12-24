"use strict";
/**
 * 0.7.13: links to one heading (or one "^block") of a note: "[[hub#Heading]]", "[x](hub.md#heading)",
 * and "[[#Heading]]" from the note itself. What such a link points to stays where it is: moved to
 * another note, the link would open the old one at the top, without a word. Shared by the split,
 * the archive worker and the journal step. Read-only.
 */
const { headingsOf } = require("./store/note-edit");

/** An anchor and a heading compared without case, accents or punctuation ("#2026-12-01-pump"). */
const anchorKey = (s) => String(s || "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** The keys of a heading: as written, and with its own links reduced to what a reader sees. */
function headingKeys(text) {
  const shown = String(text || "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  return [...new Set([anchorKey(text), anchorKey(shown)])].filter(Boolean);
}

const linksOf = new WeakMap(); // note record → [[target, anchor]…]; a changed note is a new record
function anchorLinks(n) {
  let out = linksOf.get(n);
  if (out) return out;
  out = [];
  if (n.raw && n.raw.includes("#")) {
    for (const m of n.raw.matchAll(/\[\[([^\][|#\n]{0,500})#([^\][|\n]{1,500})/g)) out.push([m[1], m[2]]);
    for (const m of n.raw.matchAll(/\]\(<?([^()<>#\s]{0,500})#([^()<>\s]{1,500})/g)) out.push([m[1], m[2]]);
  }
  linksOf.set(n, out);
  return out;
}

const indexes = new WeakMap(); // store → { version, pins: Map(rel → Set) }
/** The anchors every note links to in `hub`: a Set of anchorKey()s and "^block" ids. */
function anchorsTo(store, hub) {
  const version = typeof store.version === "function" ? store.version() : null;
  let index = indexes.get(store);
  if (!index || version == null || index.version !== version) {
    index = { version, pins: new Map() };
    for (const from of store.notes()) for (const [target, anchor] of anchorLinks(from)) {
      let t = target.trim().replace(/^\.\//, "");
      try { t = decodeURIComponent(t); } catch { /* kept as written */ }
      const to = t ? store.resolve(t) || store.resolve(t.replace(/\.md$/i, "").split("/").pop()) : from;
      if (!to) continue;
      let a = anchor;
      try { a = decodeURIComponent(anchor); } catch { /* kept as written */ }
      for (const x of a.split("#")) {
        const k = x.trim().startsWith("^") ? x.trim() : anchorKey(x);
        if (!k) continue;
        if (!index.pins.has(to.rel)) index.pins.set(to.rel, new Set());
        index.pins.get(to.rel).add(k);
      }
    }
    indexes.set(store, index);
  }
  return index.pins.get(hub.rel) || new Set();
}

/** Whether a link of `pins` points to one of these headings, or to a "^block" of these lines. */
function isPinned(lines, headings, pins) {
  if (!pins || !pins.size) return false;
  const keys = headings.flatMap(headingKeys);
  for (const p of pins) {
    // "#alpha-1" is how the second "Alpha" of a note is linked to.
    if (p.startsWith("^") ? lines.some((l) => l.trimEnd().endsWith(" " + p) || l.trim() === p)
      : keys.some((k) => p === k || (p.startsWith(k) && /^\d{1,2}$/.test(p.slice(k.length))))) return true;
  }
  return false;
}

/** The lines of `body` a link of `pins` points to: [{ line, what }]. */
function pinnedLines(body, pins) {
  if (!pins || !pins.size) return [];
  const out = [], lines = body.split("\n");
  let line = 0, at = 0;
  for (const h of headingsOf(body)) {
    for (; at < h.start; at++) if (body[at] === "\n") line++;
    if (isPinned([], [h.text], pins)) out.push({ line, what: h.text });
  }
  if ([...pins].some((p) => p.startsWith("^"))) lines.forEach((l, i) => { if (isPinned([l], [], pins)) out.push({ line: i, what: l.trim().slice(-40) }); });
  return out;
}

module.exports = { anchorKey, anchorsTo, isPinned, pinnedLines };
