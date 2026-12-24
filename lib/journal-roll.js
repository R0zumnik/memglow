"use strict";
/**
 * 0.7.13: the journal step — auto-split without an AI, for the hub that is used as a journal.
 *
 * Assistants append dated entries to the note whose name they know, the hub, so it grows back over
 * the threshold however often it is split. This step moves the old ones, word for word, to a part of
 * the hub: "<hub>-log", then "<hub>-log-2", … each filled to LOG_SHARE of the threshold.
 *
 * It is OFF by default: an old entry can still be in force, and no code can tell. The owner asks for
 * it, for one note (`memglow_journal: true`) or for every hub (`autoSplit.journal`; reference,
 * feedback and user notes then stay out of it unless they ask themselves) — wantsRoll().
 *
 * What counts as a dated entry, and nothing else does:
 *   - a section whose heading STARTS with a date ("## 2026-12-01", "### **2026-12-01** pump");
 *   - an unindented bullet that starts with one ("- 2026-12-01: …", "* **2026-12-01** …"), with the
 *     indented lines under it.
 * Entries are only taken from one place at a time: the sections under one same heading, or one
 * uninterrupted list. The newest KEEP stay, and so does anything younger than MIN_AGE_DAYS.
 *
 * When in doubt, nothing moves:
 *   - the whole note: a code block never closed, a comment, <pre> or <details> over several lines,
 *     CRLF line ends;
 *   - a list: one that holds a date to come (a plan, not a journal), an undated item after a dated
 *     one (it may belong to it), a line of text just above it (it says what the list is about);
 *   - a place whose headings exist twice in the note;
 *   - an entry: an unticked task, a date to come, a word of decision or rule (HOLD_WORDS: a
 *     complement in several languages, not a guarantee), a link definition or footnote, or one that
 *     another note links to by its heading ("[[hub#2026-12-01]]"), so that the link still finds it.
 * The hub's own structure lines ("Split into:", "Archived sections:") stay in the hub.
 *
 * In the log an entry keeps the whole path of headings it had ("## Pump" › "### Log"). The hub's
 * line for the log lists the headings moved, or the number and dates of the bullets.
 *
 * planRoll(), insertEntry() and buildRoll() are pure text; rollHub() writes, through the write
 * journal (lib/write-journal.js): logs first, hub last, compare-and-swap on each.
 */
const engine = require("./split-engine");
const { journalFor } = require("./write-journal");
const { fences, headingsOf } = require("./store/note-edit");
const { generatePermalink } = require("./store/permalink");
const { anchorsTo, isPinned } = require("./anchors");
const { openAt, fencesAgree, references, cutProblem, trimBlankEnd, oneLine } = require("./cut-guard");

const LOG_SHARE = 0.9;
const MIN_ENTRIES = 3;
const MIN_AGE_DAYS = 60;
const KEEP = { section: 2, bullet: 5 };
const RESERVED_RE = /^(?:references?|feedbacks?|users?)$/i; // standing rules and facts, not journals

const DATE_RE = /^(?:\*\*|__|\*|_)?[[(]?(\d{4})-(\d{2})-(\d{2})(?!\d)/;
const BULLET_RE = /^[-*+][ \t]+(.*)$/;
const LIST_ITEM_RE = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const HELD_RE = /^(?:Up: \[\[|Split into: \[\[|Archived sections: see \[\[)/;
const blank = (l) => !l.trim();

/** The date a heading or bullet text starts with, or null. */
function leadingDate(text) {
  const m = DATE_RE.exec(String(text || ""));
  return m && m[2] >= "01" && m[2] <= "12" && m[3] >= "01" && m[3] <= "31" ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// ---- entries that stay ----

const fold = (s) => String(s).normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
// Stems ("decid" finds "decided", "décidé", "decidido"); compared without case or accents.
const HOLD_STEMS = ["decid", "decis", "entscheid", "entschied", "beslis", "beslot", "besluit", "regle", "regla", "regel", "regol", "regra", "polic", "mandator", "forbid", "prohib", "permanent", "standing", "agreed", "toujours", "jamais", "obligat", "interdi", "desormais", "dorenavant", "immer", "niemals", "verboten", "pflicht", "siempre", "nunca", "sempre", "obrigat", "proib", "obbligat", "vietat", "altijd", "nooit", "verplicht", "решен", "реши", "правил", "всегда", "никогда", "нельзя", "обязат", "запрещ", "todo", "pending", "pendiente", "pendente"];
const HOLD_WORDS = ["rules?", "always", "never", "must", "do not", "don['’]?t", "not yet", "no longer", "from now on", "still (?:open|valid|in force)", "next steps?", "ne (?:\\p{L}+ )?(?:pas|plus|jamais)", "n['’]\\p{L}+ (?:pas|plus)", "il faut", "doi(?:t|vent)", "a faire", "reste a", "en vigueur", "nie", "muss", "mussen", "darf", "nicht mehr", "ab sofort", "debe", "deben", "deve", "devono", "devem", "a partir de ahora", "d['’]ora in poi", "moet", "moeten", "должн\\p{L}*"];
const HOLD_LATIN_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${HOLD_STEMS.map(fold).join("|")})\\p{L}*|(?:${HOLD_WORDS.join("|")})(?![\\p{L}\\p{N}]))`, "u");
const HOLD_CJK_RE = /决定|決定|规则|規則|必须|必須|必ず|永远|禁止|总是|從不|从不|常に|決して|ルール|결정|규칙|항상|절대|반드시|금지|[⚠❗🔴]/u;

/** Whether the text names a day, month or year that is not over yet (`today`: YYYY-MM-DD). */
function hasDateToCome(text, today) {
  let ahead = false;
  const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const seen = (y, m, d) => { if (iso(y, m, d) > today) ahead = true; return " "; };
  const rest = String(text)
    .replace(/(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g, (_, y, m, d) => seen(y, m, d))
    .replace(/(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/g, (_, a, b, y) => { const yy = y.length === 2 ? "20" + y : y; if (Number(b) <= 12) seen(yy, b, a); if (Number(a) <= 12) seen(yy, a, b); return " "; })
    .replace(/(?<!\d)(\d{4})-(\d{2})(?!\d)/g, (_, y, m) => seen(y, m, 31));
  return ahead || [...rest.matchAll(/(?<!\d)(2[01]\d{2})(?!\d)/g)].some((m) => m[1] >= today.slice(0, 4));
}

/** Whether an entry may still be in force, or be part of something that is. */
function mustStay(text, today, defs) {
  const lines = text.split("\n");
  if (/(?:^|\s)(?:[-*+]|\d{1,9}[.)])[ \t]+\[ ?\](?:\s|$)/m.test(text) || hasDateToCome(text, today)) return true;
  if (HOLD_LATIN_RE.test(fold(text)) || HOLD_CJK_RE.test(text)) return true;
  const rule = lines.findIndex((l) => /^ {0,3}(?:-[ \t]*){3,}$|^ {0,3}(?:\*[ \t]*){3,}$|^ {0,3}(?:_[ \t]*){3,}$/.test(l));
  if (rule >= 0 && lines.slice(rule + 1).some((l) => !blank(l))) return true; // what follows a "---" may not be the entry's
  const r = references(lines);
  return r.defs.size > 0 || [...r.uses].some((u) => defs.has(u));
}

// ---- reading a note ----

const headLine = (h) => "#".repeat(h.level) + " " + h.text;
const pathKey = (path) => path.join("\n");

/**
 * The dated entries of a body, by place: { lines, heads, groups: [{ kind, path: ["## Pump", "### Log"],
 * level, blocked, entries: [{ date, idx: [line…], headings, stay }] }] } — or null when the text cannot be
 * read safely. `title`: a single "# Title" on top is the note's name, not part of the path.
 */
function readEntries(body, { title: withTitle = true } = {}) {
  if (body.includes("\r")) return null;
  const lines = body.split("\n");
  if (!fencesAgree(lines) || openAt(lines).some((o, i) => o && (o !== "a code block" || i === lines.length))) return null;
  const { inCode } = fences(lines);
  const at = new Map(); // char offset of a line → its index
  { let o = 0; lines.forEach((l, i) => { at.set(o, i); o += l.length + 1; }); }
  const heads = engine.sectionSpans(body).filter((s) => s.text).map((s) => ({ ...s, line: at.get(s.start), endLine: s.end >= body.length ? lines.length : at.get(s.end) }));
  if (heads.some((h) => h.line == null || h.endLine == null)) return null;
  const title = withTitle && heads.length && heads[0].level === 1 && heads.filter((h) => h.level === 1).length === 1 ? heads[0] : null;

  /** Inside a dated section: dates in there are part of that entry, not entries of their own. */
  const inEntry = (line) => heads.some((h) => h.line < line && line < h.endLine && leadingDate(h.text));
  heads.forEach((h, i) => {
    let p = i - 1;
    while (p >= 0 && heads[p].level >= h.level) p--;
    h.up = p;
    h.path = (p >= 0 ? heads[p].path : []).concat(h === title || engine.isPartsHeading(h.text) ? [] : [headLine(h)]);
    h.entry = !!leadingDate(h.text);
    h.nested = inEntry(h.line);
  });
  const copies = new Map();
  for (const h of heads) if (!h.entry && !h.nested) copies.set(pathKey(h.path), (copies.get(pathKey(h.path)) || 0) + 1);
  const twice = (h) => !!h && h !== title && !engine.isPartsHeading(h.text) && h.path.some((_, k) => copies.get(pathKey(h.path.slice(0, k + 1))) > 1);

  const groups = [];
  // Dated sections, grouped by the heading they are directly under.
  const byPlace = new Map();
  heads.forEach((h) => {
    if (!h.entry || h.nested) return;
    const key = h.up + ":" + h.level, up = heads[h.up];
    if (!byPlace.has(key)) { byPlace.set(key, { kind: "section", path: up ? up.path : [], level: h.level, blocked: twice(up), entries: [] }); groups.push(byPlace.get(key)); }
    const idx = [];
    for (let k = h.line; k < h.endLine; k++) if (inCode[k] || !HELD_RE.test(lines[k])) idx.push(k);
    const inside = heads.filter((x) => x.start >= h.start && x.end <= h.end);
    byPlace.get(key).entries.push({ date: leadingDate(h.text), idx, headings: inside.map((x) => x.text), stay: inside.some((x) => engine.isPartsHeading(x.text)) });
  });
  // Dated bullets, one uninterrupted list at a time.
  const headLines = new Set();
  for (const h of headingsOf(body)) { const end = at.get(h.lineEnd + 1) ?? lines.length; for (let k = at.get(h.start); k < end; k++) headLines.add(k); }
  /** A line of text just above a list says what it is about: it would stay behind. */
  const introduced = (i) => {
    let k = i - 1;
    while (k >= 0 && !headLines.has(k) && !inCode[k] && (blank(lines[k]) || HELD_RE.test(lines[k]))) k--;
    return k >= 0 && !headLines.has(k);
  };
  let run = null;
  for (let i = 0; i < lines.length; i++) {
    if (headLines.has(i)) { run = null; continue; }
    if (blank(lines[i]) && !inCode[i]) continue;
    if (inCode[i] || !LIST_ITEM_RE.test(lines[i])) { run = null; continue; }
    // One list item: its line, then everything indented under it (a fence opened there included).
    let last = i, doubt = false;
    for (let j = i + 1; j < lines.length && !headLines.has(j); j++) {
      if (inCode[j] ? (last === j - 1 && inCode[j - 1]) || /^\s{2,}|^\t/.test(lines[j]) : /^(?: {2,}|\t)\s*\S/.test(lines[j])) { last = j; continue; }
      if (!inCode[j] && blank(lines[j])) continue;
      if (last === j - 1 && (inCode[j] || !LIST_ITEM_RE.test(lines[j]))) doubt = true; // is that line the bullet's?
      break;
    }
    const m = BULLET_RE.exec(lines[i]);
    const date = m && leadingDate(m[1]);
    if (!run) {
      const h = heads.filter((x) => x.line <= i).pop();
      run = { kind: "bullet", path: h ? h.path : [], level: 0, blocked: introduced(i) || twice(h), entries: [] };
      groups.push(run);
    }
    const idx = [];
    for (let k = i; k <= last; k++) idx.push(k);
    if (date && !inEntry(i)) run.entries.push({ date, idx, headings: [], stay: doubt });
    else if (run.entries.length) run.blocked = true; // undated, after a dated one: it may belong to it
    if (doubt) run = null;
    i = last;
  }
  for (const g of groups) for (const e of g.entries) e.text = trimBlankEnd(e.idx.map((k) => lines[k]).join("\n"));
  return { lines, inCode, heads, title, groups };
}

/** The day `days` before `today`, both YYYY-MM-DD. */
const daysBefore = (today, days) => new Date(Date.parse(today + "T00:00:00Z") - days * 86400000).toISOString().slice(0, 10);

/**
 * planRoll(body, { today, pins, minAgeDays }) → null (nothing to move), or { kind: "section"|"bullet",
 * path, level, newestFirst, entries: [{ date, text, heading }] in the note's order, kept: the body
 * without them }. `pins`: a Set of anchorKey()s and "^block" ids that other notes link to.
 */
function planRoll(body, { today, pins = null, minAgeDays = MIN_AGE_DAYS }) {
  const read = readEntries(body);
  if (!read) return null;
  const { lines, groups } = read;
  const cutoff = daysBefore(today, minAgeDays);
  const defs = references(lines).defs;

  let best = null;
  for (const g of groups) {
    if (g.blocked || g.entries.length < MIN_ENTRIES || g.entries.some((e) => e.date > today)) continue;
    let step = 0;
    g.entries.forEach((e, i) => { if (i) step += Math.sign(e.date > g.entries[i - 1].date ? 1 : e.date < g.entries[i - 1].date ? -1 : 0); });
    const newestFirst = step < 0;
    const ranked = g.entries.map((e, i) => ({ e, i })).sort((a, b) => (a.e.date !== b.e.date ? (a.e.date < b.e.date ? 1 : -1) : newestFirst ? a.i - b.i : b.i - a.i));
    const recent = new Set(ranked.slice(0, KEEP[g.kind]).map((x) => x.e));
    const entries = g.entries.filter((e) => e.date <= cutoff && !recent.has(e) && !e.stay && !mustStay(e.text, today, defs) && !isPinned(e.text.split("\n"), e.headings, pins));
    const size = entries.reduce((s, e) => s + e.text.length, 0);
    if (entries.length && (!best || size > best.size)) best = { ...g, newestFirst, entries, size };
  }
  if (!best) return null;

  const gone = new Map();
  best.entries.forEach((e, i) => { for (const k of e.idx) gone.set(k, i + 1); });
  if (cutProblem(lines, lines.map((_, i) => gone.get(i) || 0))) return null;
  const kept = [];
  let gap = false; // just after moved lines: one blank line is enough there
  lines.forEach((l, i) => {
    if (gone.has(i)) { gap = true; return; }
    if (gap && blank(l) && (!kept.length || blank(kept[kept.length - 1]))) return;
    if (gap && HELD_RE.test(l) && kept.length && !blank(kept[kept.length - 1])) kept.push("");
    if (!blank(l)) gap = false;
    kept.push(l);
  });
  return { kind: best.kind, path: best.path, level: best.level, newestFirst: best.newestFirst, entries: best.entries.map(({ date, text, headings }) => ({ date, text, heading: headings[0] || "" })), kept: kept.join("\n") };
}

// ---- writing the log ----

/** The headings of a log that are its structure: those inside a dated entry are left out. */
function logHeads(b) {
  const out = [];
  let entry = 0; // level of the dated section we are in, 0 = none
  for (const h of headingsOf(b)) {
    if (!h.text || (entry && h.level > entry)) continue;
    entry = leadingDate(h.text) ? h.level : 0;
    out.push({ ...h, entry: !!entry });
  }
  return out;
}

/**
 * One entry into a log's body: under the path of headings it had in the hub (made when missing), in
 * the hub's own order (oldest first: after the others; newest first: before them). Never inside an
 * entry already there, nor under a heading that is not its own.
 */
function insertEntry(body, { kind, path = [], level = 0, newestFirst, text }) {
  let b = trimBlankEnd(body);
  const put = (pos, what, tight = () => false) => {
    const before = trimBlankEnd(b.slice(0, pos)), after = b.slice(pos).replace(/^(?:[ \t]*\n)+/, "");
    const lastLine = before.slice(before.lastIndexOf("\n") + 1);
    b = (before ? before + (tight(lastLine) ? "\n" : "\n\n") : "") + what + "\n" + (after.trim() ? (tight(after.split("\n")[0]) ? "" : "\n") + after : "");
    b = trimBlankEnd(b);
  };
  /** Where a heading of level `l` can go between `from` and `to` and still be a direct child there. */
  const room = (from, to, l) => { const h = logHeads(b).find((x) => x.start >= from && x.start < to && x.level < l); return h ? h.start : to; };
  let from = 0, to = b.length;
  for (const line of path) {
    const l = /^#+/.exec(line)[0].length;
    const find = () => logHeads(b).find((h) => h.start >= from && h.start < room(from, to, l) && !h.entry && headLine(h) === line);
    let h = find();
    if (!h) {
      put(room(from, to, l), line);
      const up = path.indexOf(line) ? logHeads(b).find((x) => x.lineEnd === from) : null; // the region grew
      const end = up ? logHeads(b).find((x) => x.start > up.start && x.level <= up.level) : null;
      to = end ? end.start : b.length;
      h = find();
    }
    if (!h) throw new Error("the entry's heading cannot be written in the log");
    from = h.lineEnd;
    const next = logHeads(b).find((x) => x.start > h.start && x.level <= h.level);
    to = next ? next.start : b.length;
  }
  if (kind === "section") {
    const end = room(from, to, level);
    const first = newestFirst ? logHeads(b).find((h) => h.start >= from && h.start < end && h.entry && h.level === level) : null;
    put(first ? first.start : end, text);
  } else {
    const h = logHeads(b).find((x) => x.start >= from && x.start < to);
    let pos = h ? h.start : to;
    if (newestFirst) { const m = /^[-*+][ \t]/m.exec(b.slice(from, pos)); if (m) pos = from + m.index; }
    put(pos, text, (l) => /^(?:[-*+][ \t]|[ \t]+\S)/.test(l));
  }
  return b + "\n";
}

function countLines(texts) {
  const m = new Map();
  for (const t of texts) for (const l of t.split("\n")) { const s = l.trimEnd(); if (s) m.set(s, (m.get(s) || 0) + 1); }
  return m;
}
/** Throws unless every line of `before` is in `after`, as many times. */
function assertNoLoss(before, after, what) {
  const a = countLines(after);
  for (const [l, c] of countLines(before)) if ((a.get(l) || 0) < c) throw new Error(`zero-loss check failed on ${what}: ${c - (a.get(l) || 0)} line(s) would be lost`);
}
/** Throws unless a log holds exactly the entries it held plus the new ones, each whole and under its
 * own headings. */
function assertEntries(before, added, after, slug) {
  const list = (b) => { const r = readEntries(b, { title: false }); if (!r) throw new Error(`${slug} cannot be read safely`); return r.groups.flatMap((g) => g.entries.map((e) => pathKey(g.path) + "\n\n" + e.text)); };
  const want = list(before).concat(added).sort(), have = list(after).sort();
  if (want.length !== have.length || want.some((x, i) => x !== have[i])) throw new Error(`an entry would not be whole, or not under its own heading, in ${slug}`);
}

const LINE_ITEMS = 40, LINE_CHARS = 1500;
/** What moved, for the hub's line: the headings, or how many bullets and from when to when. */
function movedWords(plan, entries) {
  const where = plan.path.length ? ` (${plan.path.map((p) => plain(p.replace(/^#+ /, ""))).join(" › ")})` : "";
  if (plan.kind === "bullet") {
    const ds = entries.map((e) => e.date).sort();
    return (ds.length === 1 ? `1 entry of ${ds[0]}` : `${ds.length} entries from ${ds[0]} to ${ds[ds.length - 1]}`) + where;
  }
  const shown = [];
  for (const e of entries) { const t = plain(e.heading); if (shown.length >= LINE_ITEMS || shown.join("; ").length + t.length > LINE_CHARS) break; shown.push(t); }
  return shown.join("; ") + (shown.length < entries.length ? `; and ${entries.length - shown.length} more, to ${entries.map((e) => e.date).sort().pop()}` : "") + where;
}
/** A heading as plain words: no link, no emphasis (the hub's Parts list links its parts only). */
function plain(text) {
  const t = oneLine(String(text).replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*[\]]|__/g, ""));
  return t.length > 80 ? t.slice(0, 79).trimEnd() + "…" : t;
}

/**
 * buildRoll({ hubBody, plan, current, maxTokens, newLog }) → { hubBody, logs: [touched logs, each with
 * its new `body`], relabelled: [[old line, new line]] }. `current`: the hub's current log or none;
 * `newLog(date)` opens the next one. Every moved entry is found again, whole and under its headings,
 * the entries already in the log are still whole, and no line is missing — or it throws.
 */
function buildRoll({ hubBody, plan, current = null, maxTokens, newLog }) {
  const touched = [];
  let log = current;
  if (log) log.before = log.body;
  // The oldest entry first, whatever the hub's order, so that logs fill up in time order.
  for (const e of plan.newestFirst ? plan.entries.slice().reverse() : plan.entries) {
    const put = (l) => insertEntry(l.body, { ...plan, text: e.text });
    if (!log || (log.body.trim() && engine.estimateTokens(put(log)) + (log.overhead || 0) > maxTokens)) { log = newLog(e.date); log.body = ""; }
    log.body = put(log);
    log.entries = (log.entries || []).concat(e);
    if (!touched.includes(log)) touched.push(log);
  }
  const hubLines = plan.kept.split("\n"), { inCode } = fences(hubLines);
  const bullets = [], relabelled = [];
  for (const l of touched) {
    const words = movedWords(plan, l.entries), link = "[[" + l.slug.toLowerCase() + "]]";
    const i = hubLines.findIndex((x, k) => !inCode[k] && /^[-*+] /.test(x) && x.slice(2).toLowerCase().startsWith(link));
    // The log's line is only ever continued: what it said, or what the owner made of it, stays.
    if (i >= 0) { const next = hubLines[i].trimEnd() + "; " + words; relabelled.push([hubLines[i], next]); hubLines[i] = next; }
    else if (!plan.kept.toLowerCase().includes(link)) bullets.push(engine.bulletFor(l.slug, { description: "older dated entries: " + words }));
  }
  const kept = hubLines.join("\n");
  const newHub = bullets.length ? engine.appendPartsBullets(kept, bullets) : kept;

  assertNoLoss([relabel(hubBody, relabelled), ...touched.map((l) => l.before || "")], [newHub, ...touched.map((l) => l.body)], "the hub and its log");
  for (const l of touched) {
    assertNoLoss([l.before || ""], [l.body], l.slug);
    assertEntries(l.before || "", l.entries.map((e) => pathKey(plan.path) + "\n\n" + e.text), l.body, l.slug);
    let pos = 0;
    for (const e of plan.newestFirst ? l.entries.slice().reverse() : l.entries) {
      const i = l.body.indexOf(e.text, pos);
      if (i < 0) throw new Error(`a moved entry is not whole, or not in order, in ${l.slug}`);
      pos = i + e.text.length;
    }
  }
  return { hubBody: newHub, logs: touched, relabelled };
}
/** `text` with the log lines that were continued already in their new form. */
function relabel(text, pairs) {
  const lines = text.split("\n");
  for (const [a, b] of pairs) { const i = lines.indexOf(a); if (i >= 0) lines[i] = b; }
  return lines.join("\n");
}

// ---- with a store ----

const idOf = (n) => n.slug || n.base;
const partOf = (n) => (n.frontmatter && typeof n.frontmatter.part_of === "string" ? n.frontmatter.part_of.trim() : "");

const optedIn = (n) => { const v = n && n.frontmatter && n.frontmatter.memglow_journal; return v === true || /^true$/i.test(typeof v === "string" ? v.trim() : ""); };
/** Whether the owner asked for this step on `n`: the note's own word first, then the setting. */
function wantsRoll(n, everywhere) {
  if (!n) return false;
  if (optedIn(n)) return true;
  const fm = n.frontmatter || {};
  if (!everywhere || fm.memglow_journal !== undefined) return false;
  const types = [n.type, fm.type, fm.metadata && fm.metadata.type, ...String(n.rel || "").split("/").slice(0, -1), /^[^-_]*/.exec(idOf(n) || "")[0]];
  return !types.some((t) => RESERVED_RE.test(String(t || "").trim()));
}

/** Whether another note declares itself a part of `hub`. */
function isHub(store, hub) {
  return store.notes().some((n) => { const up = n.rel !== hub.rel && partOf(n); const p = up && store.resolve(up); return !!p && p.rel === hub.rel; });
}

/** What the journal step would move out of `n` now: planRoll()'s answer, or null. The caller has
 * checked wantsRoll(). A note that asks for it itself may have no part yet, unless it is one. */
function rollPlanFor(store, n, { thresholdTokens, now }) {
  if (!n || engine.estimateTokens(n.size || 0) <= thresholdTokens) return null;
  const body = engine.splitFM(n.raw).body || "";
  const today = engine.dateOf(now);
  if (!planRoll(body, { today }) || !(isHub(store, n) || (optedIn(n) && !partOf(n)))) return null; // the cheap test first
  return planRoll(body, { today, pins: anchorsTo(store, n) });
}

const LOG_MARK = "Older dated entries of ";

/**
 * rollHub({ store, writer, project, rel, thresholdTokens, now, mayWrite }) → null (nothing to move) or
 * { entries, logs: [slug] }. `mayWrite(note)`: false for a log its owner protected (memglow_split:
 * false, an excluded folder): it is left as it is and the next one is opened. Throws the write
 * journal's own errors (`stale`: nothing written).
 */
async function rollHub({ store, writer, project, rel, thresholdTokens, now, mayWrite = () => true }) {
  if (store.refreshNote) store.refreshNote(rel);
  const hub = store.resolve(rel);
  const plan = rollPlanFor(store, hub, { thresholdTokens, now });
  if (!plan) return null;
  const id = idOf(hub);
  const self = store.resolve(id);
  if (!self || self.rel !== hub.rel || id.length > 200) return null; // "[[id]]" would lead to another note
  const { block, head, body } = engine.splitFM(hub.raw);

  // The hub's logs are the ones this step made (part of the hub, with its own Up line): a note the
  // owner happens to have called "<hub>-log" is never written to; the next number is taken instead.
  const numbered = store.notes().map((n) => { const s = idOf(n); return { n, i: s === id + "-log" ? 1 : s.startsWith(id + "-log-") && /^\d{1,4}$/.test(s.slice(id.length + 5)) ? Number(s.slice(id.length + 5)) : 0 }; }).filter((x) => x.i > 0).sort((a, b) => a.i - b.i);
  let next = numbered.length ? numbered[numbered.length - 1].i + 1 : 1;
  const isOurs = (n) => { const p = partOf(n) && store.resolve(partOf(n)); return !!p && p.rel === hub.rel && n.raw.includes(`: ${LOG_MARK}${id}, from `); };
  const ours = numbered.map((x) => x.n).filter(isOurs).pop();
  let current = null;
  if (ours) {
    if (store.refreshNote) store.refreshNote(ours.rel);
    const n = store.resolve(ours.rel);
    const fm = (n && n.frontmatter) || {};
    if (n && isOurs(n) && fm.memglow_split !== false && fm.memglow_journal !== false && mayWrite(n)) {
      const s = engine.splitFM(n.raw);
      if (readEntries(s.body, { title: false })) current = { slug: idOf(n), rel: n.rel, raw: n.raw, head: s.head, body: s.body, overhead: engine.estimateTokens(s.head) };
    }
  }
  const newLog = (date) => {
    const name = () => id + "-log" + (next > 1 ? "-" + next : "");
    while (store.resolve(name())) next++;
    const slug = name(); next++;
    return { slug, isNew: true, overhead: 100, description: `${LOG_MARK}${id}, from ${date}` };
  };
  const built = buildRoll({ hubBody: body, plan, current, maxTokens: Math.round(thresholdTokens * LOG_SHARE), newLog });

  const record = { id, fm: block || "", folder: hub.dir || "", tags: hub.tags };
  const steps = built.logs.map((l) => {
    if (!l.isNew) return { rel: l.rel, before: l.raw, after: l.head + (l.body.startsWith("\n") ? "" : "\n") + l.body };
    const t = engine.buildPartText({ hub: record, slug: l.slug, part: { description: l.description, content: trimBlankEnd(l.body) }, partOfId: id, upId: id, now, permalinkOf: (r) => engine.uniquePermalink(store, `${project}/${generatePermalink(r)}`, r) });
    return { rel: t.rel, before: null, after: t.text };
  });
  steps.push({ rel: hub.rel, before: hub.raw, after: head + built.hubBody }); // the hub loses its lines last
  assertNoLoss(steps.map((s) => relabel(engine.splitFM(s.before || "").body, s.rel === hub.rel ? built.relabelled : [])), steps.map((s) => engine.splitFM(s.after).body), id);
  await journalFor({ store, writer }).commit({ op: "journal", note: id, steps });
  return { entries: plan.entries.length, logs: built.logs.map((l) => l.slug) };
}

module.exports = { LOG_SHARE, MIN_ENTRIES, MIN_AGE_DAYS, KEEP, leadingDate, hasDateToCome, mustStay, wantsRoll, readEntries, planRoll, insertEntry, buildRoll, anchorsTo, isHub, rollPlanFor, rollHub };
