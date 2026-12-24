"use strict";
/**
 * 0.7.13: where a note may be cut — shared by the split, the archive worker and the journal step.
 * No line is lost by any of them, but a line can lose its meaning: half a comment makes hidden text
 * visible, a link definition left behind breaks its link. Pure text, no I/O; in doubt, it refuses.
 */
const { fences } = require("./store/note-edit");

const PAIRED_TAGS = "pre|details|table|script|style|textarea";
const TAG_RE = new RegExp(`<!--|-->|%%|<(/?)(${PAIRED_TAGS})(?=[\\s>/]|$)[^>]*(>|$)`, "gi");
const FENCE_OPEN_RE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/; // CommonMark: "```x```" on one line opens nothing
const DEFINITION_RE = /^ {0,3}(?:[-*+>][ \t]+)*\[([^\]\n]{1,300})\]:/;

/**
 * open[i]: what is still open just before line i ("a code block", "a comment", "<pre>"…) or "" —
 * open[lines.length] is the end of the note. A cut is only allowed where it is "".
 */
function openAt(lines) {
  const open = [];
  let fence = null, comment = "";
  const tags = [];
  for (const l of lines) {
    open.push(fence ? "a code block" : comment ? "a comment" : tags.length ? `<${tags[tags.length - 1]}>` : "");
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(l);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      continue;
    }
    if (!comment) { const m = FENCE_OPEN_RE.exec(l); if (m) { fence = m[1]; continue; } }
    // Code between backticks is text, not markup (outside a comment, where it is nothing at all).
    const text = comment ? l : l.replace(/(`+)(?!`)[^`]*\1(?!`)/g, (x) => " ".repeat(x.length));
    for (const m of text.matchAll(TAG_RE)) {
      const t = m[0];
      if (comment === "<!--") { if (t === "-->") comment = ""; continue; }
      if (comment === "%%") { if (t === "%%") comment = ""; continue; }
      if (t === "<!--" || t === "%%") { comment = t; continue; }
      if (t === "-->" || /\/>$/.test(t)) continue;
      const name = m[2].toLowerCase();
      if (!m[1]) tags.push(name);
      else { const i = tags.lastIndexOf(name); if (i >= 0) tags.length = i; }
    }
  }
  open.push(fence ? "a code block" : comment ? "a comment" : tags.length ? `<${tags[tags.length - 1]}>` : "");
  return open;
}

/** Whether the headings of `lines` can be trusted: both readings of the code fences agree. */
function fencesAgree(lines) {
  const { inCode } = fences(lines);
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const was = !!fence;
    if (fence) { const c = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(lines[i]); if (c && c[1][0] === fence[0] && c[1].length >= fence.length) fence = null; }
    else { const m = FENCE_OPEN_RE.exec(lines[i]); if (m) fence = m[1]; }
    if ((was || !!fence) !== inCode[i]) return false;
  }
  return true;
}

const label = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** The link definitions and footnotes of some lines: { defs, uses } as Sets of labels ("man", "^1"). */
function references(lines, open = openAt(lines)) {
  const defs = new Set(), uses = new Set();
  lines.forEach((l, i) => {
    if (open[i] === "a code block") return;
    const d = DEFINITION_RE.exec(l);
    if (d) defs.add(label(d[1]));
    const rest = d ? l.slice(d[0].length) : l;
    for (const m of rest.matchAll(/\[([^[\]\n]{1,300})\]/g)) uses.add(label(m[1]));
  });
  return { defs, uses };
}

/**
 * Why `lines` cannot be shared out as `owner` says (owner[i]: any value naming where line i goes),
 * or null: a cut inside a block, an end of note inside one, a definition away from its use.
 */
function cutProblem(lines, owner) {
  if (!owner.some((o) => o !== owner[0])) return null; // nothing is cut
  if (!fencesAgree(lines)) return "a line with three backticks makes it unclear where a code block starts";
  const open = openAt(lines);
  if (open[lines.length]) return `${open[lines.length]} is never closed`;
  for (let i = 1; i < lines.length; i++) if (owner[i] !== owner[i - 1] && open[i]) return `a cut would fall inside ${open[i]}`;
  const groups = new Map();
  lines.forEach((l, i) => { if (!groups.has(owner[i])) groups.set(owner[i], []); groups.get(owner[i]).push(open[i] === "a code block" ? "" : l); });
  const all = [...groups.values()].map((ls) => references(ls));
  for (const a of all) for (const d of a.defs) if (all.some((b) => b !== a && b.uses.has(d) && !b.defs.has(d))) return `the link definition or footnote [${d.slice(0, 40)}] would be separated from its use`;
  return null;
}

/** Text without its trailing blank lines (the spaces that end its last line stay). */
function trimBlankEnd(text) {
  const lines = String(text).split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join("\n");
}

/** The lines `keep(i)` keeps, without doubling the blank line on each side of what was taken out. */
function keepLines(lines, keep) {
  const kept = [];
  let gap = false;
  lines.forEach((l, i) => {
    if (!keep(i)) { gap = true; return; }
    if (!l.trim()) { if (gap && (!kept.length || !kept[kept.length - 1].trim())) return; } else gap = false;
    kept.push(l);
  });
  return kept;
}

/** A text written by an AI, as one line that opens no block: no heading, comment or code fence. */
function oneLine(text) {
  return String(text == null ? "" : text).replace(/\s+/g, " ").replace(/<!--|-->/g, " ").replace(/%%+/g, "%").replace(/`{3,}|~{3,}/g, "")
    .replace(/<(\/?(?:pre|details|table|script|style|textarea)\b)/gi, "‹$1").trim().replace(/^(?:[#>]+|[-*+](?= )|\d+[.)](?= ))\s*/, "").replace(/ {2,}/g, " ");
}

module.exports = { openAt, fencesAgree, references, cutProblem, trimBlankEnd, keepLines, oneLine };
