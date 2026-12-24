"use strict";
/**
 * 0.5.4: the zero-loss note-splitting engine — an INTERNAL module, not an MCP tool. An AI (the
 * memglow `split_plan` tool's own caller, deciding by hand, or memglow's own auto-split worker,
 * lib/auto-split.js, deciding on its own) picks HOW to split a note; this module applies that
 * decision safely and deterministically, and reproduces the hub-and-spoke convention exactly:
 *
 *   - The ORIGINAL note becomes the hub: same file, same slug, frontmatter kept BYTE-FOR-BYTE.
 *     Body = kept lines (its intro and any lines the plan keeps), then an optional AI-written
 *     summary, then a `## Parts` section, one line per part: `- [[part-slug]] — hook`. If the hub
 *     already has `## Parts`, new lines are appended to it.
 *   - Each part is a new note in the SAME directory: title, type: note, permalink (same scheme as
 *     write_note), name, theme/subtheme (or sous_theme — whichever key the hub itself uses)
 *     copied from the hub, description (from the plan), part_of: <hub>, tags copied from the hub.
 *     Body: `Up: [[<hub>]] — split on <date>: <description>.` then the moved content.
 *   - If the hub is ITSELF already a part (`part_of: X` in its own frontmatter), new parts get
 *     `part_of: X`, `Up: [[X]]`, and their bullet lines go to X's own `## Parts` instead — the hub
 *     being split does not grow a `## Parts` of its own (lib/hub-spoke.js's convention: a spoke
 *     never lists siblings). 0.7.13: it says where its text went in one line instead,
 *     `Split into: [[a]], [[b]].` (withSplitPointer), which rule R4 does not count.
 *
 * A plan: { parts: [{ slug, description, hook?, sections: [heading, …], lines?: [line, …] }],
 *           hub_summary?, dry_run? }
 *   - sections: exact heading TEXT (any level, "##".."######"); the WHOLE section (its heading
 *     plus everything up to the next heading of the same or a higher level — so its own
 *     subsections move with it) is moved. Must be found exactly once in the note, and never
 *     claimed by two parts (including by nesting: a part cannot take "## Foo" while another takes
 *     its own "### Bar" subsection).
 *   - lines: exact lines (after trimEnd) NOT already covered by a moved section — content that
 *     sits loose (the intro, or any paragraph not under a heading). Must be found exactly once
 *     among the lines no section already claims.
 *
 * Validated BEFORE anything is written: every reference resolved and unambiguous, no section or
 * line assigned twice, slugs kebab and free, resulting parts non-empty — and, as a hard final
 * check, zero loss: every non-empty line (trimEnd) of the original body must appear at least as
 * many times in hub+parts as it did before. Refused otherwise, with the missing lines named.
 * 0.7.13: also refused (lib/cut-guard.js) when a cut would fall inside a comment, a code block,
 * <pre> or <details>, or would separate a link definition or a footnote from its use. The lines
 * kept keep their own blank lines; what the AI writes (descriptions, hooks, summary) is one line.
 */
const { headingsOf, splitNote: splitFM, buildNote } = require("./store/note-edit");
const { generatePermalink } = require("./store/permalink");
const { estimateTokens } = require("./cost");
const { SPLIT_INTO_RE } = require("./hub-spoke");
const { openAt, cutProblem, fencesAgree, references, trimBlankEnd, keepLines, oneLine } = require("./cut-guard");
const { anchorsTo, pinnedLines } = require("./anchors");

const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_PARTS = 20;
const MAX_SLUG_LEN = 100;

/** Lines of a frontmatter block that decide a note's group — copied verbatim, same cut as
 * lib/assistant/proposal.js's groupLines() (theme / subtheme / its French alias sous_theme). */
function groupLines(fm) {
  return String(fm || "").split(/\r?\n/).filter((l) => /^\s*(theme|subtheme|sous_theme):/.test(l));
}

/** "my-note-api" → "My Note Api". 0.5.4: no longer used for a part's own `title:` (that is now
 * always the slug itself, byte for byte — memglow's own convention, see buildPartText()) — kept,
 * exported, for any caller that still wants a human-readable guess from a bare slug. */
function titleFromSlug(slug) {
  return slug.split("-").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") || slug;
}

/** Lowercase kebab-case, accents stripped, anything else collapsed to "-"; never empty. */
function kebabify(s) {
  const base = String(s == null ? "" : s).trim().toLowerCase()
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base || "part";
}

/**
 * 0.5.4: the AI-given slug, forced into memglow's own naming convention — a plan's slug MUST
 * start with "<hub id>-" (an AI asked for a bare "programmes-lumen" under hub
 * "programmes-0-synthese-programmes-design-spec" in production, unprefixed; the PROMPT already
 * asked for the prefix — this is the engine's own guarantee, never relying on the AI alone) — and
 * must not collide with any existing note or another part already placed earlier in this same
 * plan. `hubId` empty/falsy (a pure computeSplit() call with no hub context) skips the prefixing
 * step outright. `used` (a Set of lowercased slugs, MUTATED): every slug this function hands out
 * is added to it before returning, so a second part asking for the same name in the same plan
 * gets its own, deduped suffix instead of silently colliding.
 */
function normalizeSlug(raw, hubId, existingLower, used, ownId = "") {
  let base = kebabify(raw);
  const hubLower = String(hubId || "").toLowerCase();
  // 0.7.1: splitting a PART (hubId = the root hub): an AI slug that starts with the part's own id
  // ("<root>-parts-details-…") is re-rooted on the root hub, so slugs stop growing one topic per level.
  const ownLower = String(ownId || "").toLowerCase();
  if (hubLower && ownLower && ownLower !== hubLower && base.startsWith(ownLower + "-")) base = hubLower + "-" + base.slice(ownLower.length + 1);
  if (hubLower && base !== hubLower && !base.startsWith(hubLower + "-")) {
    // 0.5.4: the AI often repeats the hub's own tail ("garden-log-2026-jan-may" for hub
    // "project-garden-log-2026") — drop the longest leading run that equals the hub's trailing
    // words, so the prefix is not doubled ("project-garden-log-2026-jan-may").
    const hw = hubLower.split("-"), bw = base.split("-");
    // 0.6.1: ...or it starts with a leading run (>= 2 words) of the hub's own words
    // ("reference-family-papers-and-records-photo-lot-4" for hub "reference-family-papers-and-
    // records-filing-map") — strip that run so it is not repeated after the hub prefix.
    let lead = 0, trimmed = false;
    while (lead < hw.length && lead < bw.length - 1 && hw[lead] === bw[lead]) lead++;
    for (let k = Math.min(hw.length, bw.length - 1); k > 0; k--) {
      if (hw.slice(-k).join("-") === bw.slice(0, k).join("-")) { base = bw.slice(k).join("-"); trimmed = true; break; }
    }
    if (!trimmed && lead >= 2) base = bw.slice(lead).join("-");
    base = kebabify(hubLower + "-" + base);
  }
  if (!base) base = hubLower || "part";
  // 0.7.1: a part slug never exceeds MAX_SLUG_LEN (production hit ENAMETOOLONG on slugs that grew
  // by one topic per recursive split). Cut on a word boundary when one is near the end.
  if (base.length > MAX_SLUG_LEN) {
    const cut = base.slice(0, MAX_SLUG_LEN);
    const lastDash = cut.lastIndexOf("-");
    base = (lastDash >= MAX_SLUG_LEN - 20 ? cut.slice(0, lastDash) : cut).replace(/-+$/, "") || cut;
  }
  const taken = (s) => (existingLower && existingLower.has(s)) || (used && used.has(s));
  let slug = base, i = 1;
  while (taken(slug)) { i++; slug = base + "-" + i; }
  if (used) used.add(slug);
  return slug;
}

/** "YYYY-MM-DD" of a timestamp, local calendar day (same cut as lib/maintenance.js's dated items). */
function dateOf(ts) {
  const d = new Date(ts);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

/**
 * Headings of `body` (lib/store/note-edit.js's headingsOf, code-fence-aware, ATX + setext),
 * widened with `end`: the next heading of the SAME OR A HIGHER level, so "## Foo" carries its own
 * "### Bar" subsections with it — the one nuance lib/cost.js's flat sectionsOf() does not give
 * (it cuts at every heading, parent or not); this is the nested cut the split plan's "sections"
 * rely on, the same one lib/store/note.js's own `note.sections` already computes for the search
 * index (independently re-derived here so this module stays usable on a bare string, no store
 * record required).
 */
function sectionSpans(body) {
  const heads = headingsOf(body);
  return heads.map((h, i) => {
    let end = body.length;
    for (let j = i + 1; j < heads.length; j++) if (heads[j].level <= h.level) { end = heads[j].start; break; }
    return { level: h.level, text: h.text, start: h.start, end };
  });
}

/** A hub's own list of parts: it stays in the hub, whoever plans the split. */
const isPartsHeading = (text) => /^parts$/i.test(String(text || "").trim());

/**
 * 0.7.13: the sections a note is really made of, for auto-split, auto-archive, split_plan and the
 * eval alike: those of the shallowest heading level that has two or more ("# Title" then twelve
 * "##" is twelve sections, not one), else of the shallowest level. `heads`: any [{ level, text }]
 * in document order; the same objects come back. "Parts" and empty headings never count.
 */
function topSections(heads) {
  const own = (heads || []).filter((h) => h.text && !isPartsHeading(h.text));
  const levels = [...new Set(own.map((h) => h.level))].sort((a, b) => a - b);
  const level = levels.find((l) => own.filter((h) => h.level === l).length >= 2) ?? levels[0];
  return own.filter((h) => h.level === level);
}

/**
 * The pure partition: given a note's BODY (frontmatter already removed, LF line endings) and a
 * plan, decides exactly which lines go to the hub and which to each part — or refuses with
 * `errors`. Never touches a file. → { ok, errors, hubKept, parts: [{ slug, description, hook,
 * content }] }. `hubId` (the note being split) and `existingLower` (a Set of every other known
 * note id/slug, lowercased) drive the slug normalisation above — both optional: without them, a
 * caller gets the slug kebab-ified but never hub-prefixed or deduped against the store (a bare
 * computeSplit() unit test, with no hub/store context at all).
 */
function computeSplit(body, plan, { hubId = "", existingLower = null, ownId = "", pins = null } = {}) {
  const errors = [];
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return { ok: false, errors: ["the plan must be an object"] };
  const partsIn = Array.isArray(plan.parts) ? plan.parts : null;
  if (!partsIn || !partsIn.length) return { ok: false, errors: ['"parts" must be a non-empty list'] };
  if (partsIn.length > MAX_PARTS) return { ok: false, errors: [`"parts" must have at most ${MAX_PARTS} items`] };
  if (plan.hub_summary != null && typeof plan.hub_summary !== "string") errors.push('"hub_summary" must be a string');

  const spans = sectionSpans(body);
  const usedSpans = []; // { start, end, slug }
  const usedLineOffsets = new Set();
  const seenSlug = new Set();
  const perSlug = new Map(); // slug -> { description, hook, spans: [{start,end}], lineOffsets: [n] }
  const order = [];

  const bodyLines = body.split("\n");
  const lineOffsets = [];
  { let o = 0; for (const l of bodyLines) { lineOffsets.push(o); o += l.length + 1; } }
  const lineIndexOfOffset = new Map(lineOffsets.map((o, idx) => [o, idx]));

  partsIn.forEach((p, i) => {
    const n = i + 1;
    if (!p || typeof p !== "object" || Array.isArray(p)) { errors.push(`part ${n} is not an object`); return; }
    if (typeof p.slug !== "string" || !p.slug.trim()) { errors.push(`part ${n}: "slug" is required`); return; }
    // 0.5.4: normalised (kebab, hub-prefixed, deduped) rather than rejected — see normalizeSlug().
    const slug = normalizeSlug(p.slug, hubId, existingLower, seenSlug, ownId);
    if (typeof p.description !== "string" || !p.description.trim()) { errors.push(`part ${n} ("${slug}"): "description" is required`); return; }
    const sections = Array.isArray(p.sections) ? p.sections : [];
    const linesWanted = Array.isArray(p.lines) ? p.lines : [];
    if (!sections.length && !linesWanted.length) { errors.push(`part ${n} ("${slug}"): no "sections" or "lines" given — it would be empty`); return; }
    order.push(slug);
    const mySpans = [];
    for (const want of sections) {
      const w = String(want == null ? "" : want);
      const hits = spans.filter((h) => h.text === w);
      if (hits.length !== 1) { errors.push(`part "${slug}": heading "${w}" found ${hits.length} time(s) in the note (must be exactly once)`); continue; }
      const h = hits[0];
      if (spans.some((s) => isPartsHeading(s.text) && s.start < h.end && h.start < s.end)) { errors.push(`part "${slug}": heading "${w}" holds the note's own "Parts" list, which stays in the note`); continue; }
      const overlap = usedSpans.find((s) => s.start < h.end && h.start < s.end);
      if (overlap) { errors.push(`part "${slug}": heading "${w}" overlaps a section already assigned to "${overlap.slug}"`); continue; }
      mySpans.push({ start: h.start, end: h.end });
      usedSpans.push({ start: h.start, end: h.end, slug });
    }
    const myLineOffsets = [];
    for (const want of linesWanted) {
      const w = String(want == null ? "" : want).replace(/\s+$/, "");
      const candidates = [];
      for (const off of lineOffsets) {
        const idx = lineIndexOfOffset.get(off);
        const raw = bodyLines[idx];
        const insideSpan = usedSpans.some((s) => off >= s.start && off < s.end) || mySpans.some((s) => off >= s.start && off < s.end);
        if (!insideSpan && !SPLIT_INTO_RE.test(raw) && !usedLineOffsets.has(off) && raw.replace(/\s+$/, "") === w) candidates.push(off);
      }
      if (candidates.length !== 1) { errors.push(`part "${slug}": line ${JSON.stringify(w.length > 60 ? w.slice(0, 60) + "…" : w)} found ${candidates.length} eligible time(s) outside any moved section (must be exactly once)`); continue; }
      myLineOffsets.push(candidates[0]);
      usedLineOffsets.add(candidates[0]);
    }
    perSlug.set(slug, { description: oneLine(p.description) || slug, hook: typeof p.hook === "string" ? oneLine(p.hook) : "", spans: mySpans, lineOffsets: myLineOffsets });
  });

  if (errors.length) return { ok: false, errors };

  /** [startLineIdx, endLineIdx) covering a char range that starts/ends on line boundaries
   * (true of every heading span, and of body.length). */
  function lineRangeOf(start, end) {
    let si = lineIndexOfOffset.get(start);
    if (si == null) { si = 0; for (let k = 0; k < lineOffsets.length; k++) if (lineOffsets[k] <= start) si = k; }
    const ei = end >= body.length ? bodyLines.length : (lineIndexOfOffset.get(end) ?? bodyLines.length);
    return [si, ei];
  }

  const removedLineIdx = new Set();
  const partLineIdx = new Map();
  for (const slug of order) {
    const info = perSlug.get(slug);
    const idxs = new Set();
    for (const s of info.spans) { const [a, b] = lineRangeOf(s.start, s.end); for (let k = a; k < b; k++) idxs.add(k); }
    for (const off of info.lineOffsets) { const idx = lineIndexOfOffset.get(off); if (idx != null) idxs.add(idx); }
    for (const idx of idxs) removedLineIdx.add(idx);
    partLineIdx.set(slug, [...idxs].sort((a, b) => a - b));
  }

  const owner = new Array(bodyLines.length).fill("");
  for (const [slug, idxs] of partLineIdx) for (const idx of idxs) owner[idx] = slug;
  const cut = cutProblem(bodyLines, owner);
  if (cut) return { ok: false, errors: [`the note cannot be cut this way: ${cut}`] };
  const linked = linkedAway(body, owner, pins);
  if (linked) return { ok: false, errors: [linked] };

  const hubKept = trimBlankEnd(keepLines(bodyLines, (idx) => !removedLineIdx.has(idx)).join("\n"));
  const parts = order.map((slug) => {
    const info = perSlug.get(slug);
    const idxs = partLineIdx.get(slug);
    const content = trimBlankEnd(idxs.map((i) => bodyLines[i]).join("\n").replace(/^\s*\n+/, ""));
    return { slug, description: info.description, hook: info.hook, content };
  });
  for (const p of parts) if (!p.content.trim()) errors.push(`part "${p.slug}": would be empty (its sections/lines hold nothing but blank lines)`);
  if (errors.length) return { ok: false, errors };

  // Hard zero-loss check: every non-empty (trimEnd) line of the original body must appear in
  // hub+parts at least as many times as before. Not merely trusted from the partition above (a
  // future change to it, or a bug, must still be caught here rather than silently lose text).
  const countLines = (text) => {
    const m = new Map();
    for (const l of text.split("\n")) { const t = l.replace(/\s+$/, ""); if (!t.trim()) continue; m.set(t, (m.get(t) || 0) + 1); }
    return m;
  };
  const before = countLines(body);
  const after = countLines([hubKept, ...parts.map((p) => p.content)].join("\n"));
  const missing = [];
  for (const [l, c] of before) {
    const have = after.get(l) || 0;
    for (let k = have; k < c; k++) missing.push(l);
  }
  if (missing.length) {
    errors.push(`zero-loss check failed: ${missing.length} line(s) of the original note would be lost, e.g.: ` +
      missing.slice(0, 5).map((l) => JSON.stringify(l.length > 80 ? l.slice(0, 80) + "…" : l)).join(", "));
    return { ok: false, errors };
  }

  return { ok: true, errors: [], hubKept, parts };
}

/** Why a line that a link points to (lib/anchors.js) cannot leave with `owner[i]` (falsy: it stays), or null. */
function linkedAway(body, owner, pins) {
  const hit = pinnedLines(body, pins).find((p) => owner[p.line]);
  return hit ? `${JSON.stringify(hit.what.slice(0, 80))} is linked to by name ("[[note#heading]]"): it stays in the note` : null;
}

/**
 * 0.7.13: whether ANY plan could cut this note, asked before the AI is: `{ code: null }`, or why not:
 * "unclosed" (a code block, comment or tag whose end is not clear), "linked" (every section that
 * could move is linked to by its heading) or "uncuttable" (there are not two pieces that can leave
 * independently of each other). `movable`: for each heading (of sectionSpans(body), those with a
 * text), whether some valid cut takes it away; this is all the archive worker needs.
 *
 * Exact, not a guess: lines a cut may not separate (an open block, a definition and its uses) are
 * tied together; the smallest set of whole sections that holds one section and all it is tied to is
 * the least that can leave with it. Two such sets without a line in common are two parts.
 * `maxTokens`: a part may not be bigger. `loose`: lines above the first heading may move one by one.
 */
function cutOptions(body, { pins = null, maxTokens = Infinity, parts = true, loose = parts } = {}) {
  const lines = body.split("\n");
  const all = sectionSpans(body), heads = all.filter((s) => s.text);
  const none = heads.map(() => false);
  const open = openAt(lines);
  if (open[lines.length] || !fencesAgree(lines)) return { code: "unclosed", movable: none };
  const at = new Map(); { let o = 0; lines.forEach((l, i) => { at.set(o, i); o += l.length + 1; }); }
  const range = (s) => [at.get(s.start), s.end >= body.length ? lines.length : at.get(s.end)];

  // ties: line → the lines that must go where it goes.
  const ties = lines.map(() => []);
  const tie = (a, b) => { if (a !== b) { ties[a].push(b); ties[b].push(a); } };
  for (let i = 1; i < lines.length; i++) if (open[i]) tie(i - 1, i);
  const defs = new Map(), uses = new Map();
  lines.forEach((l, i) => {
    if (open[i] === "a code block") return;
    const r = references([l], [""]);
    for (const d of r.defs) defs.set(d, (defs.get(d) || []).concat(i));
    for (const u of r.uses) uses.set(u, (uses.get(u) || []).concat(i));
  });
  for (const [d, where] of defs) if (where.length === 1) for (const u of uses.get(d) || []) tie(where[0], u); // defined twice: cutProblem() decides

  const pinned = new Set(pinnedLines(body, pins).map((p) => p.line));
  const texts = new Map(); for (const s of all) texts.set(s.text, (texts.get(s.text) || 0) + 1);
  const keep = parts ? all.filter((s) => isPartsHeading(s.text)).map(range) : [];
  const spans = heads.map((s) => {
    const [a, b] = range(s);
    let linked = false;
    for (let i = a; i < b; i++) if (pinned.has(i)) { linked = true; break; }
    return { a, b, linked, ok: !linked && !(parts && (texts.get(s.text) > 1 || keep.some(([x, y]) => a < y && x < b))) };
  });
  const units = spans.filter((s) => s.ok);
  if (loose) {
    const first = all.length ? at.get(all[0].start) : lines.length;
    const count = new Map(); for (const l of lines) { const k = l.trimEnd(); count.set(k, (count.get(k) || 0) + 1); }
    for (let i = 0; i < first; i++) if (lines[i].trim() && count.get(lines[i].trimEnd()) === 1 && !SPLIT_INTO_RE.test(lines[i]) && !pinned.has(i)) units.push({ a: i, b: i + 1 });
  }
  const smallest = new Array(lines.length).fill(null);
  for (const u of units.slice().sort((x, y) => (y.b - y.a) - (x.b - x.a))) for (let i = u.a; i < u.b; i++) smallest[i] = u;

  /** The lines that leave with unit `u`, or null when one of them cannot leave. */
  const closure = (u) => {
    const mine = new Set(), todo = [u];
    while (todo.length) {
      const x = todo.pop();
      for (let i = x.a; i < x.b; i++) {
        if (mine.has(i)) continue;
        mine.add(i);
        for (const j of ties[i]) if (!mine.has(j)) { if (!smallest[j]) return null; todo.push(smallest[j]); }
      }
    }
    return maxTokens < Infinity && estimateTokens([...mine].map((i) => lines[i]).join("\n")) > maxTokens ? null : mine;
  };
  const sets = new Map(units.map((u) => [u, closure(u)]));
  const movable = spans.map((s) => !!sets.get(s));
  const found = [...sets.values()].filter(Boolean).sort((x, y) => x.size - y.size);
  for (let i = 0; i < found.length; i++) for (let j = i + 1; j < found.length; j++) if (![...found[i]].some((l) => found[j].has(l))) return { code: null, movable };
  return { code: spans.some((s) => s.linked) ? "linked" : "uncuttable", movable };
}

/** Appends `bulletLines` to an existing "## Parts" section of `body` (level 2, exact text
 * "Parts" — the one this module itself always writes), or creates it at the end. */
function appendPartsBullets(body, bulletLines) {
  const additions = bulletLines.join("\n");
  const heads = visibleHeadings(body);
  const h = heads.find((x) => x.level === 2 && x.text === "Parts");
  if (!h) {
    const base = trimBlankEnd(body);
    return (base ? base + "\n\n" : "") + "## Parts\n" + additions + "\n";
  }
  let end = body.length;
  for (const x of heads) if (x.start > h.start && x.level <= 2) { end = x.start; break; }
  const before = trimBlankEnd(body.slice(0, end));
  const after = body.slice(end).replace(/^(?:[ \t]*\n)+/, "");
  return before + "\n" + additions + "\n" + (after.trim() ? "\n" + after : "");
}

/** headingsOf() without those inside a comment or a <pre>: a line added there would not be seen. */
function visibleHeadings(body) {
  const open = openAt(body.split("\n"));
  let line = 0, at = 0;
  return headingsOf(body).filter((h) => { for (; at < h.start; at++) if (body[at] === "\n") line++; return !open[line]; });
}

/**
 * 0.7.13: `body` with a line "Split into: [[a]], [[b]]." naming the `slugs` that no such line
 * names yet. ADD-only, to the letter: every line already there stays, blank ones included, and the
 * new one ends as the note's lines do (LF or CRLF). Next to an existing one, a second line goes
 * under it. The first one goes above the first section (below a "# Title"), not at the end: there
 * it would belong to the last section, and leave with it the day that section moves.
 */
function withSplitPointer(body, slugs) {
  const text = String(body || "");
  const lines = text.split("\n");
  const cr = lines.filter((l) => l.endsWith("\r")).length * 2 >= lines.length ? "\r" : "";
  const mine = lines.map((l, i) => (SPLIT_INTO_RE.test(l) ? i : -1)).filter((i) => i >= 0);
  const said = mine.map((i) => lines[i].toLowerCase()).join("\n");
  const add = slugs.filter((x) => !said.includes("[[" + x.toLowerCase() + "]]"));
  if (!add.length) return text;
  const line = `Split into: ${add.map((x) => `[[${x}]]`).join(", ")}.`;
  const heads = visibleHeadings(text);
  const next = mine.length ? null : heads[heads.length && heads[0].level === 1 ? 1 : 0];
  let at; // the line is added just before lines[at]
  if (mine.length) at = mine[mine.length - 1] + 1;
  else {
    at = next ? text.slice(0, next.start).split("\n").length - 1 : lines.length;
    while (at > 0 && !lines[at - 1].trim()) at--;
  }
  const added = [line];
  if (!mine.length && at > 0) added.unshift("");
  if (!mine.length && at < lines.length && lines[at].trim()) added.push("");
  if (at === lines.length && at > 0) { // after a last line without its line end
    lines[at - 1] += cr;
    return lines.concat(added.map((l, i) => (i < added.length - 1 ? l + cr : l))).join("\n");
  }
  lines.splice(at, 0, ...added.map((l) => l + cr));
  return lines.join("\n");
}

/** Why a line added to the end of a list of this note could be lost from sight, or null. */
function unclosedReason(body) {
  const lines = String(body || "").split("\n"), open = openAt(lines);
  if (open[lines.length]) return `${open[lines.length]} is never closed`;
  return fencesAgree(lines) ? null : "it is unclear where a code block starts";
}

/**
 * The hub's new body: kept lines, then the optional AI summary, then (unless `skipOwnParts` — the
 * hub is itself a part, see module doc) its `## Parts` bullets, appended to an existing section.
 */
function composeHubBody({ hubKept, hubSummary, bulletLines, skipOwnParts }) {
  let body = hubKept;
  const summary = oneLine(hubSummary);
  if (summary) body = (body ? trimBlankEnd(body) + "\n\n" : "") + summary + "\n";
  if (!skipOwnParts) body = appendPartsBullets(body, bulletLines);
  else body = withSplitPointer(body, bulletLines.map((l) => /\[\[([^\]]+)\]\]/.exec(l)[1]));
  return trimBlankEnd(body) + "\n";
}

/** One part's bullet line for a hub's `## Parts` section. */
function bulletFor(slug, part) {
  const hook = part.hook || part.description;
  return `- [[${slug}]]` + (hook ? ` — ${hook}` : "");
}

/**
 * One part's full text (frontmatter + body). `hub` = { id, fm (raw frontmatter text, no fences),
 * folder }, `partOfId` = the frontmatter `part_of:` value to write (the hub itself, or its own
 * parent X when the hub is already a part), `upId` = the id the body's "Up:" line points to (same
 * as partOfId in every case this module builds), `project`, `permalinkOf(rel)`.
 */
function buildPartText({ hub, slug, part, partOfId, upId, now, permalinkOf }) {
  const rel = (hub.folder ? hub.folder + "/" : "") + slug + ".md";
  const permalink = permalinkOf(rel);
  const group = groupLines(hub.fm);
  const groupValues = {};
  for (const l of group) {
    const m = /^\s*(theme|subtheme|sous_theme)\s*:\s*(.*)$/.exec(l);
    if (m) groupValues[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  const fm = {
    // 0.5.4: title == slug, byte for byte — memglow's own convention (matches the file name, the
    // `name:` key below, and every `[[slug]]` link to it); never a Title-Cased guess.
    title: slug,
    type: "note",
    permalink,
    name: slug,
    ...groupValues,
    description: part.description,
    part_of: partOfId,
  };
  if (Array.isArray(hub.tags) && hub.tags.length) fm.tags = hub.tags;
  const upLine = `Up: [[${upId}]] — split on ${dateOf(now)}: ${part.description}.`;
  const body = `${upLine}\n\n${part.content}\n`;
  return { rel, text: buildNote(fm, body) };
}

// ---------------------------------------------------------------------------------------------
// Apply: wires the pure logic above to a memory-server store + writer (memory-server/store-
// memory.js / memory-server/writer.js), the same pair write_note/edit_note use — so indexing,
// kebab file names, permalinks, watchers and fsync mode all behave identically. Not exposed as an
// MCP tool (0.5.4 direction): called directly by lib/auto-split.js, and by split_plan's own
// preview when it wants to show exact file contents rather than just a token-count proposal.

const { journalFor } = require("./write-journal");

/** A permalink not already declared by another file (same rule as write-tools.js's own). */
function uniquePermalink(store, permalink, rel) {
  const g = store.graph();
  const taken = (p) => (g.byPermalink.get(p.toLowerCase()) || []).some((n) => n.rel !== rel && n.permalink.toLowerCase() === p.toLowerCase());
  if (!taken(permalink)) return permalink;
  for (let i = 1; i < 10000; i++) if (!taken(`${permalink}-${i}`)) return `${permalink}-${i}`;
  return permalink;
}

class SplitError extends Error {}

/**
 * splitNote({ store, writer, project, identifier, plan, threshold, now, dryRun }) →
 *   { ok: true, dryRun, hub: { rel, tokens }, parts: [{ slug, rel, tokens }], warnings: [string] }
 *   | { ok: false, errors: [string] }
 * Everything is validated before anything is written (computeSplit, above, plus slug-freedom and
 * resolution checks here); parts are written first, the hub last, as ONE journaled change
 * (lib/write-journal.js: compare-and-swap on the hub and the grandparent, an intent file, undo on
 * failure, recovery at the next start). `journal` (optional): the write journal to use (default:
 * the writer's own).
 */
async function splitNote({ store, writer, project, identifier, plan, threshold = 0, now = Date.now(), dryRun = false, slugRoot = "", journal = null, mayWrite = null }) {
  if (!writer) return { ok: false, errors: ["this memory server is read-only: split_apply (like write_note) needs --read-write"] };
  const hub = store.resolve(identifier);
  if (!hub) return { ok: false, errors: [`Note not found: ${JSON.stringify(identifier)}`] };
  if (store.refreshNote) store.refreshNote(hub.rel);
  const fresh = store.resolve(identifier) || hub;

  const { block: hubBlock, head: hubHead, body: hubBody } = splitFM(fresh.raw);
  // 0.5.4: hubId/existingLower drive computeSplit()'s own slug normalisation (kebab, "<hub>-"
  // prefixed, deduped against every other known note) — never trusting the AI's slug as given.
  // 0.7.1: `slugRoot` (the ROOT hub of a part-of-part chain) prefixes the new slugs, so they do not
  // grow by one topic per recursive split.
  const hubId = slugRoot || fresh.slug || fresh.base;
  const existingLower = new Set(store.notes().map((n) => String(n.slug || n.base || "").toLowerCase()).filter(Boolean));
  const r = computeSplit(hubBody == null ? "" : hubBody, plan, { hubId, existingLower, ownId: fresh.slug || fresh.base, pins: anchorsTo(store, fresh) });
  if (!r.ok) return { ok: false, errors: r.errors };
  if (typeof plan.hub_summary === "string" && plan.hub_summary.length > 20000) return { ok: false, errors: ['"hub_summary" is too large'] };

  const folder = fresh.dir || "";
  const permalinkOf = (rel) => uniquePermalink(store, `${project}/${generatePermalink(rel)}`, rel);

  // Slug freedom: a part's file must not already exist (as a note, or as an untracked file).
  const errors = [];
  const planned = r.parts.map((p) => ({ ...p, rel: writer ? writer.canonicalRel((folder ? folder + "/" : "") + p.slug + ".md") : (folder ? folder + "/" : "") + p.slug + ".md" }));
  for (const p of planned) {
    if (store.resolve(p.rel) || store.resolve(p.slug)) errors.push(`part "${p.slug}": "${p.rel}" already names an existing note`);
  }
  if (errors.length) return { ok: false, errors };

  // The hub's own hub-and-spoke chain: if it is ITSELF a part (frontmatter `part_of:`), new parts
  // point to its parent, and their bullet lines go to the PARENT's "## Parts", not the hub's own
  // (module doc). The parent is resolved the same way write_note resolves any identifier; when it
  // cannot be (a stale/typo'd part_of), the hub is treated as its own root — never a hard error,
  // since the split itself is still perfectly safe either way.
  let grandparent = null;
  const hubPartOf = fresh.frontmatter && typeof fresh.frontmatter.part_of === "string" ? fresh.frontmatter.part_of.trim() : "";
  if (hubPartOf) grandparent = store.resolve(hubPartOf);
  // 0.7.1: the grandparent is rewritten too — from its text as it is on disk NOW, not a cached copy.
  if (grandparent && store.refreshNote && store.refreshNote(grandparent.rel)) grandparent = store.resolve(hubPartOf);
  if (grandparent) { // 0.7.13: it gets the new parts' lines, so it must be open to maintenance, and they must be seen there
    const gfm = grandparent.frontmatter || {};
    const why = gfm.memglow_split === false ? "it is opted out (memglow_split: false)" : grandparent.type === "index" ? "it is an index note" : unclosedReason(splitFM(grandparent.raw).body) || (mayWrite && !mayWrite(grandparent) ? "maintenance does not write there" : null);
    if (why) return { ok: false, parentClosed: true, errors: [`the new parts cannot be listed in "${grandparent.slug || grandparent.base}", the note this one is a part of: ${why}`] };
  }
  const partOfId = grandparent ? grandparent.id || grandparent.permalink || hubPartOf : fresh.id || fresh.permalink;
  // `id` is not a store/note.js field (the store keys by `rel`/permalink); the frontmatter
  // `part_of:`/the body's `Up:` line are written as the note's OWN slug (its base name), the same
  // value a hub-spoke marker elsewhere in memglow (lib/hub-spoke.js) already expects and resolves.
  const idOf = (n) => n.slug || n.base;
  const upTarget = grandparent ? idOf(grandparent) : idOf(fresh);
  const partOfValue = grandparent ? idOf(grandparent) : idOf(fresh);

  const hubRecord = { id: idOf(fresh), fm: hubBlock || "", folder, tags: fresh.tags };
  const bulletLines = planned.map((p) => bulletFor(p.slug, p));
  const partTexts = planned.map((p) => buildPartText({ hub: hubRecord, slug: p.slug, part: p, partOfId: partOfValue, upId: upTarget, now, permalinkOf }));

  const hubNewBody = composeHubBody({ hubKept: r.hubKept, hubSummary: plan.hub_summary, bulletLines, skipOwnParts: !!grandparent });
  let hubHeadOut = hubHead;
  if (hubBlock == null) hubHeadOut = ""; // no frontmatter at all: nothing to preserve, body only
  else if (!hubHeadOut.endsWith("\n")) hubHeadOut += "\n";
  const hubNewText = hubBlock == null ? hubNewBody : hubHeadOut + "\n" + hubNewBody;

  const grandparentNewText = grandparent
    ? (() => {
        const { head: gHead, block: gBlock, body: gBody } = splitFM(grandparent.raw);
        const gNewBody = appendPartsBullets(gBody == null ? "" : gBody, bulletLines);
        let h = gHead;
        if (!h.endsWith("\n")) h += "\n";
        return gBlock == null ? gNewBody : h + "\n" + gNewBody;
      })()
    : null;

  const sizes = {
    hub: estimateTokens(hubNewText),
    parts: partTexts.map((p, i) => ({ slug: planned[i].slug, tokens: estimateTokens(p.text) })),
  };
  const warnings = [];
  if (threshold > 0) for (const p of sizes.parts) if (p.tokens > threshold) warnings.push(`part "${p.slug}" is still ≈${p.tokens} tokens, over the ${threshold}-token threshold`);

  if (dryRun) {
    return {
      ok: true, dryRun: true,
      hub: { rel: fresh.rel, tokens: sizes.hub, preview: hubNewText },
      parts: partTexts.map((p, i) => ({ slug: planned[i].slug, rel: p.rel, tokens: sizes.parts[i].tokens, preview: p.text })),
      grandparent: grandparent ? { rel: grandparent.rel, tokens: estimateTokens(grandparentNewText) } : null,
      warnings,
    };
  }

  // The write path (0.7.1, lib/write-journal.js): the parts (new files), then the grandparent's
  // "## Parts" (when the hub is itself a part), then the hub — the hub loses its sections LAST,
  // so a stop anywhere duplicates lines and never drops one. All of it is one journaled change:
  // it runs alone in the writer's queue, every target is compared with the text this plan was
  // built from before anything is written (a hub or grandparent edited meanwhile refuses the
  // split outright), an intent file records it, and a failure half-way undoes what was written —
  // or, when the process dies, the next start completes or undoes it (recover()).
  const steps = partTexts.map((p) => ({ rel: p.rel, before: null, after: p.text }));
  if (grandparent) steps.push({ rel: grandparent.rel, before: grandparent.raw, after: grandparentNewText });
  steps.push({ rel: fresh.rel, before: fresh.raw, after: hubNewText });
  const wj = journal || journalFor({ store, writer });
  try {
    await wj.commit({ op: "split", note: idOf(fresh), steps });
  } catch (e) {
    writer.fail();
    if (e && e.stale) return { ok: false, stale: true, errors: [`nothing was written: ${e.message}`] };
    return { ok: false, fsError: true, errors: [e && e.outcome === "kept"
      ? `the split was interrupted (${e.message}); some new notes stay, because the note changed meanwhile and they hold lines found nowhere else`
      : e && e.rolledBack === false
        ? `the split was interrupted and could not be undone now (${e.message}); it is recorded and settled at the next scan or start`
        : `writing the split failed, nothing was kept: ${e.message}`] };
  }

  return {
    ok: true, dryRun: false,
    hub: { rel: fresh.rel, tokens: sizes.hub },
    parts: partTexts.map((p, i) => ({ slug: planned[i].slug, rel: p.rel, tokens: sizes.parts[i].tokens })),
    grandparent: grandparent ? { rel: grandparent.rel } : null,
    warnings,
  };
}

/**
 * 0.5.5: moveSections(body, sectionHeadings) — the pure partition PRUNE STALE → ARCHIVE (A) needs:
 * given a note's BODY and a list of exact heading texts (found via outline() ids, same [S1]
 * convention as lib/auto-split.js's own prompt), returns the body with those whole sections
 * removed (`kept`) and their verbatim content (`moved`), or refuses with `errors` — same
 * exactly-once / no-overlap rules as computeSplit()'s own section matching above, and the SAME
 * hard zero-loss check (every non-empty line of the original body must appear, same count, in
 * kept+moved) — never trusted from the partition alone. Unlike computeSplit(), there is only ever
 * ONE destination (an archive note, new or existing) — no slugs, no hub bullets, no "lines"
 * support (archiving targets whole sections only). Never touches a file.
 */
/**
 * The shared partition behind moveSections()/moveSectionsByIndex() below: given `body` and an
 * already-resolved, already-overlap-checked list of `chosen` spans (lib/store/note-edit.js
 * headingsOf-shaped — `{level, text, start, end}`, any order), returns `{ok, kept, moved}` or a
 * zero-loss refusal. Pure, no selection logic of its own.
 */
function partitionChosenSpans(body, chosen, pins = null) {
  const ordered = chosen.slice().sort((a, b) => a.start - b.start);
  const bodyLines = body.split("\n");
  const lineOffsets = []; { let o = 0; for (const l of bodyLines) { lineOffsets.push(o); o += l.length + 1; } }
  const lineIndexOfOffset = new Map(lineOffsets.map((o, idx) => [o, idx]));
  function lineRangeOf(start, end) {
    let si = lineIndexOfOffset.get(start);
    if (si == null) { si = 0; for (let k = 0; k < lineOffsets.length; k++) if (lineOffsets[k] <= start) si = k; }
    const ei = end >= body.length ? bodyLines.length : (lineIndexOfOffset.get(end) ?? bodyLines.length);
    return [si, ei];
  }
  const removedIdx = new Set();
  for (const h of ordered) { const [a, b] = lineRangeOf(h.start, h.end); for (let k = a; k < b; k++) removedIdx.add(k); }
  const cut = cutProblem(bodyLines, bodyLines.map((_, i) => removedIdx.has(i)));
  if (cut) return { ok: false, errors: [`the note cannot be cut this way: ${cut}`] };
  const linked = linkedAway(body, bodyLines.map((_, i) => removedIdx.has(i)), pins);
  if (linked) return { ok: false, errors: [linked] };
  const kept = trimBlankEnd(keepLines(bodyLines, (idx) => !removedIdx.has(idx)).join("\n"));
  const movedIdx = [...removedIdx].sort((a, b) => a - b);
  const moved = trimBlankEnd(movedIdx.map((i) => bodyLines[i]).join("\n").replace(/^\s*\n+/, ""));
  if (!moved.trim()) return { ok: false, errors: ["the chosen sections hold nothing but blank lines"] };

  // Hard zero-loss check, same cut as computeSplit()'s own (never trusted from the partition
  // above alone — a future change to it, or a bug, must still be caught here).
  const countLines = (text) => {
    const m = new Map();
    for (const l of text.split("\n")) { const t = l.replace(/\s+$/, ""); if (!t.trim()) continue; m.set(t, (m.get(t) || 0) + 1); }
    return m;
  };
  const before = countLines(body);
  const after = countLines(kept + "\n" + moved);
  const missing = [];
  for (const [l, c] of before) { const have = after.get(l) || 0; for (let k = have; k < c; k++) missing.push(l); }
  if (missing.length) {
    return { ok: false, errors: [`zero-loss check failed: ${missing.length} line(s) of the original note would be lost, e.g.: ` +
      missing.slice(0, 5).map((l) => JSON.stringify(l.length > 80 ? l.slice(0, 80) + "…" : l)).join(", ")] };
  }
  return { ok: true, errors: [], kept, moved };
}

/** Picks non-overlapping spans by exact heading TEXT (each must be found exactly once) — the
 * original moveSections() selection rule. Refuses outright (ambiguous) when a note has the SAME
 * heading text more than once; see moveSectionsByIndex() for that case. */
function moveSections(body, sectionHeadings) {
  if (!Array.isArray(sectionHeadings) || !sectionHeadings.length) return { ok: false, errors: ["no sections given"] };
  const errors = [];
  const spans = sectionSpans(body);
  const chosen = [];
  for (const want of sectionHeadings) {
    const w = String(want == null ? "" : want);
    const hits = spans.filter((h) => h.text === w);
    if (hits.length !== 1) { errors.push(`heading ${JSON.stringify(w)} found ${hits.length} time(s) in the note (must be exactly once)`); continue; }
    const h = hits[0];
    const overlap = chosen.find((c) => c.start < h.end && h.start < c.end);
    if (overlap) { errors.push(`heading ${JSON.stringify(w)} overlaps a section already chosen`); continue; }
    chosen.push(h);
  }
  if (errors.length) return { ok: false, errors };
  return partitionChosenSpans(body, chosen);
}

/**
 * 0.5.5: picks non-overlapping spans by 0-based INDEX into `sectionSpans(body).filter(s =>
 * s.text)` — the exact ordering lib/auto-archive.js's outline() numbers as "[S1]", "[S2]", … —
 * rather than by heading TEXT, so a note with two identically-worded headings (moveSections()
 * above would refuse it as ambiguous: "found 2 time(s)") still works: the AI names an id, the id
 * always resolves to exactly one span, whatever its text. Same overlap check and the same hard
 * zero-loss partition as moveSections() (partitionChosenSpans, shared).
 */
function moveSectionsByIndex(body, indices, { expect = null, pins = null } = {}) {
  if (!Array.isArray(indices) || !indices.length) return { ok: false, errors: ["no sections given"] };
  const spans = sectionSpans(body).filter((s) => s.text);
  // 0.7.13: `expect`, the headings the indices were chosen from: a different list means other sections.
  if (expect && (expect.length !== spans.length || spans.some((s, i) => s.text !== expect[i]))) return { ok: false, errors: ["the note's sections are not the ones that were listed"] };
  const errors = [];
  const seen = new Set();
  const chosen = [];
  for (const raw of indices) {
    const i = Number(raw);
    if (!Number.isInteger(i) || i < 0 || i >= spans.length) { errors.push(`section index ${JSON.stringify(raw)} is out of range (0..${spans.length - 1})`); continue; }
    if (seen.has(i)) continue;
    seen.add(i);
    const h = spans[i];
    const overlap = chosen.find((c) => c.start < h.end && h.start < c.end);
    if (overlap) { errors.push(`section #${i + 1} overlaps a section already chosen`); continue; }
    chosen.push(h);
  }
  if (errors.length) return { ok: false, errors };
  return partitionChosenSpans(body, chosen, pins);
}

/**
 * 0.5.5: greedyEnginePlan(body, { hubId, existingLower, chunkTokens, maxParts }) — Part D's "one
 * heuristic": the SAME deterministic grouping `split_plan` (mcp-server/memglow-mcp.js) now uses,
 * built and VALIDATED through this engine (computeSplit above) rather than a second, independent
 * packer (lib/cost.js's flat packSections stays for split_plan's own back-compat "sections"/
 * "split" fields — see that tool's module doc). Groups CONSECUTIVE top-level sections (see
 * topSections() — a "## Foo" always carries its own "### Bar" subsections,
 * never splitting a section's own text apart) greedily until ~`chunkTokens`. Returns `null` when
 * there are no headings, or fewer than 2 groups would result (nothing useful to propose) — never
 * a hard error for a plain caller; computeSplit()'s own validation (zero-loss, slug freedom) still
 * runs, and a failure there is returned as `{ ok: false, errors }` instead of being swallowed.
 */
function greedyEnginePlan(body, { hubId = "", existingLower = null, chunkTokens = 1500, maxParts = MAX_PARTS } = {}) {
  const spans = sectionSpans(body).filter((s) => s.text);
  if (!spans.length) return null;
  const top = topSections(spans);
  if (!top.length) return null;
  const groups = [];
  let cur = [], curTokens = 0;
  for (const s of top) {
    const t = estimateTokens(body.slice(s.start, s.end));
    if (cur.length && curTokens + t > chunkTokens) { groups.push(cur); cur = []; curTokens = 0; }
    cur.push(s);
    curTokens += t;
  }
  if (cur.length) groups.push(cur);
  if (groups.length < 2) return null; // nothing to usefully split by this heuristic
  const used = new Set();
  const parts = groups.slice(0, maxParts).map((g, i) => {
    const titles = g.map((s) => s.text);
    const slug = normalizeSlug(`part-${i + 1}`, hubId, existingLower, used);
    return { slug, description: `Part ${i + 1}: ${titles.join(", ")}`.slice(0, 300), hook: titles[0], sections: titles.slice() };
  });
  const r = computeSplit(body, { parts }, { hubId, existingLower });
  if (!r.ok) return { ok: false, errors: r.errors };
  return { ok: true, errors: [], parts: parts.map((p) => ({ slug: p.slug, description: p.description, hook: p.hook, sections: p.sections })) };
}

/**
 * 0.7.13: the headings of a note as an AI may see them: the outline is the raw text's own (so that
 * the n-th one shown is the n-th one moved), and only what is displayed is masked, one heading at a
 * time. `mask`: lib/memory.js's maskSecrets. Masking the note first could change its shape: a secret in a
 * code fence's or an indented heading's line, and every number after it named another section.
 */
function shownHeadings(body, mask) {
  return headingsOf(body).filter((h) => h.text).map((h) => {
    const line = body.slice(h.start, h.lineEnd);
    return mask(line) === line && mask(h.text) === h.text ? h.text : "[line hidden: looks like a secret]";
  });
}

module.exports = {
  shownHeadings, cutOptions, unclosedReason, MAX_SLUG_LEN, normalizeSlug,
  KEBAB_RE, MAX_PARTS, SplitError, uniquePermalink,
  groupLines, titleFromSlug, dateOf, sectionSpans, isPartsHeading, topSections, computeSplit,
  appendPartsBullets, withSplitPointer, composeHubBody, bulletFor, buildPartText,
  estimateTokens, splitFM, splitNote, moveSections, moveSectionsByIndex, greedyEnginePlan,
};
