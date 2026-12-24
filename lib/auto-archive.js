"use strict";
/**
 * 0.5.5: PRUNE STALE → ARCHIVE — an AI-driven companion to lib/archive.js's own dormancy-based
 * archive tier. lib/archive.js decides WHAT is dormant purely from usage counters (no reads/
 * searches in `afterDays`); this worker instead asks the AI (lib/ai-provider.js — the same
 * provider lib/auto-split.js and lib/star-audit.js already use) to pick, from an in-scope note's
 * own outline, sections that are CLEARLY obsolete regardless of recent reads: a closed incident, a
 * superseded version, a dated log entry older than `keepDays` (default 60). The AI gets the
 * outline with section ids ("[S1]", same convention as lib/auto-split.js's own buildPrompt()) and
 * any date found in each section, and answers which ids (if any) to move — never a rewrite.
 *
 * Chosen sections move, VERBATIM (lib/split-engine.js's moveSections — same hard zero-loss check
 * as every other automatic action in this codebase), into a sibling note "<slug>-archive": same
 * folder, appended to if it already exists, else created with `part_of` = the note's own hub (its
 * `part_of`, if it has one) or the note itself, and an "Up:" line. The source note keeps a single
 * new line, ADD only: "Archived sections: see [[<slug>-archive]]." (never added twice).
 *
 * OFF by default (`maintenance.archive.enabled` / env MEMGLOW_AUTO_ARCHIVE). Same scope/idle/
 * event-log/status/auth-stop conventions as lib/auto-split.js — its own pure scope helpers
 * (sanitizeExcludeFolders, sanitizeIncludeFolders, underExcluded, underIncluded,
 * effectiveIncludeFolders) are reused directly, never reimplemented. Candidates are only
 * considered by the periodic scan (no write-trigger: unlike a size threshold, "is anything
 * obsolete" is not something a single write can newly prove), at most `maxActionsPerScan`
 * archivings applied per scan.
 *
 * 0.5.5 bug fixes (first real-KB run):
 *   - Sections are now selected by INDEX into the outline (same [S#] numbering), not by heading
 *     TEXT — a note with two identically-worded headings used to make moveSections() refuse
 *     outright ("found 2 time(s)"); lib/split-engine.js's new moveSectionsByIndex() has no such
 *     ambiguity (see buildArchiveTexts()).
 *   - `keepDays` is enforced IN CODE, not just asked of the AI: a chosen section whose most
 *     recent date is NEWER than the keepDays cutoff is dropped before anything is built, however
 *     the AI answered.
 *   - `minTokens` (default 400): the chosen sections' own combined size must reach this floor —
 *     never archive a handful of lines into a brand-new note.
 *   - A "left" verdict (the AI found nothing eligible, or code filtering reduced it to nothing)
 *     is now cached by CONTENT HASH (lib/verdict-cache.js, persisted in the data folder) — a
 *     periodic scan of an unchanged note costs no AI call at all past the first one, across
 *     restarts too (the old in-memory, mtime-keyed `asked` map did not survive a restart).
 *
 * 0.5.5 bug fix (second real-KB run — a scan still asked the AI about ≈65 notes: the cache above
 * only helps on a SECOND scan of the SAME content; a KB with that many genuinely-first-seen
 * notes burned one AI call each, since `maxActionsPerScan` only ever counted ARCHIVES applied,
 * same bug class as lib/auto-duplicates.js's own fix):
 *   - A cheap, AI-free CODE pre-filter (`oldSectionsTotal` below) now runs before any AI call:
 *     a note only qualifies when at least one of its TOP-LEVEL sections (its own minimum heading
 *     level — disjoint spans, so summing them never double-counts a parent with its own
 *     subsection) has a `latestDate()` older than `keepDays` AND those old top-level sections'
 *     combined size reaches `minTokens`. A note that fails this is skipped SILENTLY: no AI call,
 *     no log line at all (this is an expected, common case — most notes have nothing to archive —
 *     not a worker problem worth logging).
 *   - `maxChecksPerScan` (default 5) caps the AI CALLS themselves, same fix shape as
 *     lib/auto-duplicates.js's own; `maxActionsPerScan` still separately caps archives actually
 *     applied.
 *   - Eligible candidates are ordered by their OLD-tokens total, biggest first, so a capped
 *     budget of AI calls spends them where the gain is largest.
 *
 * 0.5.5 bug fixes (third real-KB run):
 *   - SCOPE: `includeFolders` now defaults to `["memory/project"]` — never `feedback/`, `user/`,
 *     `reference/` (standing rules and reference material, not project journal entries to
 *     prune) — unless `maintenance.archive.includeFolders` is set explicitly. Every other
 *     worker's own default (the index note's own folder) stays as it was; this is archive's own,
 *     deliberately narrower default, because "clearly obsolete" only ever makes sense for a
 *     project's own working notes, not a standing rule or reference note (it had archived two
 *     `feedback-*` notes).
 *   - `maxShare` (default 0.7): the chosen sections' combined size must not exceed this SHARE of
 *     the note's own total body size — a note that is ALMOST ENTIRELY old content is already,
 *     functionally, an archive itself (it had emptied a whole journal note into a new
 *     `-archive` sibling, leaving nothing behind). Enforced the same way as keepDays/minTokens:
 *     in code, on the AI's own chosen indices, after the AI answers.
 */
const path = require("path");
const engine = require("./split-engine");
const { maskSecrets } = require("./memory");
const aiProvider = require("./ai-provider");
const { createEventLog } = require("./event-log");
const { createVerdictCache } = require("./verdict-cache");
const autoSplit = require("./auto-split"); // shared scope helpers only — never its worker
const { buildNote } = require("./store/note-edit");
const { generatePermalink } = require("./store/permalink");
const { journalFor } = require("./write-journal");
const { references, trimBlankEnd } = require("./cut-guard");
const { anchorsTo } = require("./anchors");

const DEFAULTS = { enabled: false, keepDays: 60, minTokens: 400, maxShare: 0.7, idleMinutes: 30, scanHours: 24, maxChecksPerScan: 5, maxActionsPerScan: 10, timeoutMs: 180000 };
// 0.5.5: archive's OWN scope default — never the generic "index note's own folder" default every
// other worker falls back to (lib/auto-split.js's effectiveIncludeFolders) — see module doc.
const DEFAULT_INCLUDE_FOLDERS = ["memory/project"];

function float01(v, def) { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 1 ? n : def; }

const SYSTEM = [
  "You find sections of one note of an AI assistant's Markdown memory that are CLEARLY obsolete and safe to archive: a closed incident, a superseded version, an old dated log entry past its keep window.",
  "The \"date\" shown for a section, if any, is from its OWN HEADING line only (e.g. \"## 2026-08-14 …\") — never a date merely mentioned in the section's body text (a cited release date, a date in a quote, …). Only pick a section that SHOWS a date: one shown with no date is never archived, however old its body text may read.",
  "Answer with ONE JSON object and nothing else (no prose, no code fence): {\"sections\": [\"S2\", \"S5\"], \"reason\": \"...\"}.",
  "sections: 0 to 20 ids from the list below (e.g. \"S3\"), naming WHOLE sections that are obsolete and safe to move to an archive note. Never invent an id not listed. An empty list is a valid, safe answer when nothing is clearly obsolete — never guess just to answer something.",
  "reason: one short English sentence, for a log — why these (or none) were picked.",
].join("\n");

function int(v, def, min, max) { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : def; }

function archiveSettings(raw = {}, env = {}) {
  const a = raw && typeof raw === "object" ? raw : {};
  const envOn = String(env.MEMGLOW_AUTO_ARCHIVE || "").toLowerCase();
  const excludeFoldersRaw = typeof env.MEMGLOW_EXCLUDE_FOLDERS === "string" && env.MEMGLOW_EXCLUDE_FOLDERS.trim()
    ? env.MEMGLOW_EXCLUDE_FOLDERS.split(",") : a.excludeFolders;
  const includeFoldersRaw = typeof env.MEMGLOW_INCLUDE_FOLDERS === "string" && env.MEMGLOW_INCLUDE_FOLDERS.trim()
    ? env.MEMGLOW_INCLUDE_FOLDERS.split(",") : a.includeFolders;
  return {
    enabled: envOn === "1" || envOn === "true" ? true : envOn === "0" || envOn === "false" ? false : a.enabled === true,
    keepDays: int(env.MEMGLOW_ARCHIVE_KEEP_DAYS || a.keepDays, DEFAULTS.keepDays, 1, 3650),
    minTokens: int(env.MEMGLOW_ARCHIVE_MIN_TOKENS || a.minTokens, DEFAULTS.minTokens, 0, 1000000),
    maxShare: float01(a.maxShare, DEFAULTS.maxShare),
    idleMinutes: int(a.idleMinutes, DEFAULTS.idleMinutes, 0, 1440),
    scanHours: int(a.scanHours, DEFAULTS.scanHours, 0, 168),
    maxChecksPerScan: int(a.maxChecksPerScan, DEFAULTS.maxChecksPerScan, 1, 1000),
    maxActionsPerScan: int(a.maxActionsPerScan, DEFAULTS.maxActionsPerScan, 1, 1000),
    timeoutMs: int(env.MEMGLOW_AI_TIMEOUT_MS || a.timeoutMs, DEFAULTS.timeoutMs, 1000, 600000),
    excludeFolders: autoSplit.sanitizeExcludeFolders(excludeFoldersRaw, a.archiveFolder),
    // 0.5.5: never null (unlike every other worker's own includeFolders) — an explicit list wins
    // outright as always, but with nothing set, archive falls back to ITS OWN default
    // (DEFAULT_INCLUDE_FOLDERS) rather than the shared "index note's own folder" one.
    includeFolders: autoSplit.sanitizeIncludeFolders(includeFoldersRaw) || DEFAULT_INCLUDE_FOLDERS.slice(),
    ...aiProvider.providerFieldsFrom(a, env),
  };
}

const DATE_RE = /\b(\d{4}-\d{2}-\d{2})\b/g;

/** The MOST RECENT (not merely the first) YYYY-MM-DD found in `text`, or null — ISO dates sort
 * lexicographically, so a plain string max is exact. */
function latestDate(text) {
  let latest = null;
  for (const m of String(text || "").matchAll(DATE_RE)) if (!latest || m[1] > latest) latest = m[1];
  return latest;
}

/**
 * heading text ([S<n>] level text, ≈tokens, date if found) — same id convention as
 * lib/auto-split.js's own outline(), plus the MOST RECENT YYYY-MM-DD found in the section's OWN
 * HEADING LINE — e.g. "## 2026-08-14 …", "### 2026-08-14: …", "## Fix (2026-08-14)".
 *
 * 0.5.5 bug fix (fourth real-KB run): a date was previously taken from anywhere in the section's
 * TEXT (heading + body), which archived "## Firmware staged (sha256 verified on both sides)" —
 * a note written TODAY — purely because its BODY happened to cite old firmware RELEASE dates
 * ("released 2025-04-03", "released 2026-03-28", …). A date in the BODY is content, not when the
 * section itself was written; only a date in the heading line is ever used as the section's own
 * age, here and in the keepDays enforcement below — a section with no heading date is NEVER
 * eligible (not "assumed old", not "assumed recent": simply out of scope for this worker).
 *
 * 0.7.13: a section that cannot leave (another note links to its heading, `pins`, or a cut there
 * would fall inside a block: engine.cutOptions) shows no date either, for the same reason: it is
 * never eligible, and a note with nothing else is not asked about.
 */
function outline(body, pins = null) {
  const spans = engine.sectionSpans(body).filter((s) => s.text);
  const dates = spans.map((s) => latestDate(s.text));
  const movable = dates.some(Boolean) ? engine.cutOptions(body, { pins, parts: false }).movable : [];
  return spans.map((s, i) => ({ level: s.level, text: s.text, tokens: engine.estimateTokens(body.slice(s.start, s.end)), date: dates[i] && movable[i] ? dates[i] : null }));
}

/**
 * 0.5.5 bug fix: the cheap, AI-free pre-filter — the combined token size of `heads`' TOP-LEVEL
 * sections (engine.topSections(), the level auto-split uses too; disjoint spans, so this never double-counts a
 * parent together with its own subsection) whose `latestDate()` is older than `cutoff` (an ISO
 * date string; the cutoff day itself is NOT old — same semantics as the keepDays enforcement in
 * attemptOne() below, and as the prompt's own words, see isOld()).
 * `heads` is outline()'s own array. Pure.
 */
/**
 * Engine loop, round 6: "older than the cutoff" means the same thing everywhere. The prompt tells
 * the AI "a dated entry older than <cutoff> may be obsolete", and it reads that to the letter: in
 * the production log, 45 of 71 "left" verdicts say a section "dated exactly on the cutoff is not
 * older than it", and not one of 20 archivings moved a section of the cutoff day. The code used
 * to count that day as old, so a note was asked about on the very day the AI was sure to refuse
 * (35 of the 52 calls that ended "left"), one day before the same question had a real answer.
 */
const isOld = (date, cutoff) => !!date && date < cutoff;

function oldSectionsTotal(heads, cutoff) {
  let total = 0;
  for (const h of engine.topSections(heads)) if (isOld(h.date, cutoff)) total += h.tokens;
  return total;
}

/**
 * Engine loop, round 5: can ANY answer of the AI end in an archive? attemptOne() keeps only the
 * chosen sections whose heading date is older than `cutoff`, then wants their sizes (a
 * subsection is counted again with its parent here; the worker counts it once since round 6, so
 * for such a pair this can say "yes" where the worker then says "left", never the reverse) to reach `minTokens` without
 * going over `maxShare` of the body. When no set of the old sections lands in that range, every
 * answer ends as "left", so the note is not asked about at all. Exact (a subset sum over whole
 * token counts), never a guess; pure.
 */
function canArchiveSomething(heads, cutoff, bodyTokens, { minTokens = DEFAULTS.minTokens, maxShare = DEFAULTS.maxShare } = {}) {
  const sizes = heads.filter((h) => isOld(h.date, cutoff)).map((h) => h.tokens);
  if (!sizes.length) return false;
  // The two tests of attemptOne(), word for word.
  const fits = (sum) => sum >= minTokens && !((bodyTokens > 0 ? sum / bodyTokens : 0) > maxShare);
  if (sizes.some(fits)) return true; // one section alone (also the only way an empty one counts)
  if (!(bodyTokens > 0)) return fits(sizes.reduce((a, b) => a + b, 0));
  const top = Math.ceil(maxShare * bodyTokens) + 1; // no sum above this can fit
  const reach = new Uint8Array(top + 1);
  reach[0] = 1;
  for (const t of sizes) {
    if (t > top) continue;
    for (let s = top - t; s >= 0; s--) {
      if (!reach[s] || reach[s + t]) continue;
      if (fits(s + t)) return true;
      reach[s + t] = 1;
    }
  }
  return false;
}

/** The headings the AI chooses from: outline() of the raw text, with what is displayed (`shown`)
 * masked. Throws when the two lists do not line up: an id would then name another section. */
function shownOutline(body, pins = null) {
  const heads = outline(body, pins), shown = engine.shownHeadings(body, maskSecrets);
  if (heads.length !== shown.length) throw new engine.SplitError("the note's sections cannot be listed safely");
  return heads.map((h, i) => ({ ...h, shown: shown[i] }));
}

function buildPrompt(note, cfg, now, pins = null) {
  const heads = shownOutline(engine.splitFM(note.raw).body || "", pins);
  const cutoff = engine.dateOf(now - cfg.keepDays * 86400000);
  const lines = [
    `Note: "${note.title}" (id: ${note.slug || note.base})`,
    `Today: ${engine.dateOf(now)}. keepDays: ${cfg.keepDays} (a dated entry older than ${cutoff} may be obsolete).`,
    heads.length ? "Sections ([id] level text, ≈tokens, date if any):" : "No headings at all: nothing this worker can archive.",
    ...heads.map((h, i) => `[S${i + 1}] ${"#".repeat(h.level)} ${h.shown} (≈${h.tokens} tokens${h.date ? ", date " + h.date : ""})`),
  ];
  return lines.join("\n");
}

/**
 * 0.5.5 bug fix: "S<n>" (or, failing that, an exact heading text that appears exactly once) →
 * the 0-based INDEX into `heads` (outline() order) — never the heading TEXT: a note with two
 * identically-worded headings must still resolve exactly, and only an index can (moveSections()
 * — the TEXT-based selector — refuses a duplicate heading outright as ambiguous). Unresolvable or
 * duplicate ids are dropped (never invented, never thrown on); de-duplicated, order preserved.
 */
function resolveIndices(ids, heads) {
  const out = [];
  const seen = new Set();
  for (const ref of ids || []) {
    const m = /^\[?S(\d{1,4})\]?$/i.exec(String(ref).trim());
    let i = -1;
    if (m) { const k = Number(m[1]) - 1; if (k >= 0 && k < heads.length) i = k; }
    else { const hits = heads.map((h, idx) => (h.text === ref || (h.shown && h.shown === ref) ? idx : -1)).filter((idx) => idx >= 0); if (hits.length === 1) i = hits[0]; }
    if (i >= 0 && !seen.has(i)) { seen.add(i); out.push(i); }
  }
  return out;
}

function parsePlan(text) {
  let s = String(text || "").trim();
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/i.exec(s);
  if (fence) s = fence[1].trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("the AI's answer is not a JSON object");
  const parsed = JSON.parse(s.slice(a, b + 1));
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.sections)) throw new Error('the answer must have a "sections" array (possibly empty)');
  return parsed;
}

const ARCHIVED_LINE_RE = /^Archived sections: see \[\[([^\]]+)\]\]\.$/m;

/** The archive slug for `note` — "<slug>-archive", kebab, same naming the rest of the codebase
 * already uses for a sibling note. */
function archiveSlugFor(note) { return `${note.slug || note.base}-archive`; }

/**
 * Builds the two (or one, when the archive note already exists and is simply appended to) new
 * file texts for archiving the sections at `sectionIndices` (0-based, outline()/[S#] order) out
 * of `note` — pure, no I/O; throws only when moveSectionsByIndex itself refuses (overlap,
 * out-of-range, zero-loss failure — see lib/split-engine.js). `existingArchive` is the
 * already-resolved archive note record, or null to create one.
 */
function buildArchiveTexts({ note, sectionIndices, existingArchive, now, expect = null, pins = null }) {
  const { block, head, body } = engine.splitFM(note.raw);
  const r = engine.moveSectionsByIndex(body == null ? "" : body, sectionIndices, { expect, pins });
  if (!r.ok) throw new engine.SplitError(r.errors.join("; "));
  const already = ARCHIVED_LINE_RE.test(r.kept);
  const archiveSlug = archiveSlugFor(note);
  const newSourceBody = already ? r.kept : r.kept + `\n\nArchived sections: see [[${archiveSlug}]].\n`;
  const sourceHeadOut = block == null ? "" : (head.endsWith("\n") ? head : head + "\n");
  const sourceText = block == null ? newSourceBody : sourceHeadOut + "\n" + newSourceBody;

  const hubPartOf = note.frontmatter && typeof note.frontmatter.part_of === "string" ? note.frontmatter.part_of.trim() : "";
  const idOf = (n) => n.slug || n.base;
  const partOfId = hubPartOf || idOf(note);
  const date = engine.dateOf(now);

  let archiveText, archiveRel;
  if (existingArchive) {
    const { block: ab, head: ah, body: abody } = engine.splitFM(existingArchive.raw);
    // 0.7.13: what is added must be read there as it was in the source (lib/cut-guard.js).
    const aLines = String(abody || "").split("\n"), unclosed = engine.unclosedReason(abody);
    if (unclosed) throw new engine.SplitError(`the archive note cannot take more text: ${unclosed}`);
    const clash = [...references(r.moved.split("\n")).defs].find((d) => references(aLines).defs.has(d));
    if (clash) throw new engine.SplitError(`the archive note already defines [${clash.slice(0, 40)}]`);
    const newBody = trimBlankEnd(String(abody || "")) + `\n\n${r.moved}\n`;
    const ahOut = ab == null ? "" : (ah.endsWith("\n") ? ah : ah + "\n");
    archiveText = ab == null ? newBody : ahOut + "\n" + newBody;
    archiveRel = existingArchive.rel;
  } else {
    const folder = note.dir || "";
    archiveRel = (folder ? folder + "/" : "") + archiveSlug + ".md";
    const group = {};
    for (const k of ["theme", "subtheme", "sous_theme"]) if (note.frontmatter && note.frontmatter[k] != null) group[k] = note.frontmatter[k];
    const fm = {
      title: archiveSlug, type: "note", permalink: generatePermalink(archiveRel), name: archiveSlug,
      ...group, description: `Archived sections from [[${idOf(note)}]].`, part_of: partOfId,
    };
    const upLine = `Up: [[${partOfId}]] — archived from ${idOf(note)} on ${date}.`;
    archiveText = buildNote(fm, `${upLine}\n\n${r.moved}\n`);
  }
  return { sourceText, archiveRel, archiveText, already };
}

function createArchiveWorker({ store, writer, config, dataDir = null, env = process.env, log = () => {}, now = Date.now, setIntervalFn = setInterval, clearIntervalFn = clearInterval, aiRun = null, indexNote = ["MEMORY", "index"], journal: journalOpt = null }) {
  const cfg = archiveSettings(config, env);
  const events = createEventLog({ dir: dataDir, file: "auto-archive-log.json", keepMs: 90 * 86400000, max: 500, now, label: "auto-archive", clean: (e) => (e && typeof e.t === "number" && typeof e.kind === "string" ? { t: e.t, kind: e.kind, note: String(e.note || "").slice(0, 200), detail: String(e.detail || "").slice(0, 500) } : null) });
  const runAi = aiRun || ((prompt) => aiProvider.run(cfg, { system: SYSTEM, prompt, timeoutMs: cfg.timeoutMs }, { dataDir, env }));
  // 0.5.5: a "left" verdict (nothing eligible, whether the AI's own call or this file's own
  // keepDays/minTokens filtering) is cached by the note's own CONTENT hash — never re-asked
  // until that content actually changes, surviving a restart (module doc above).
  const leftCache = createVerdictCache({ dataDir, file: "auto-archive-cache.json", now });
  let lastScanAt = null, lastError = null;

  function status() {
    let keySet = false;
    try { keySet = aiProvider.describe(cfg, { dataDir, env }).key === "set"; } catch { keySet = false; }
    const nextScanAt = cfg.scanHours > 0 && lastScanAt != null ? lastScanAt + cfg.scanHours * 3600000 : null;
    return { enabled: !!cfg.enabled, provider: cfg.provider, model: cfg.model, keySet, keepDays: cfg.keepDays, lastScanAt, nextScanAt, lastError: lastError ? { t: lastError.t, message: lastError.message } : null };
  }
  if (!cfg.enabled || !writer || !store) return { start() {}, stop() {}, scanOnce: async () => [], recentEvents: () => [], status, inert: true };

  // 0.7.1: the write journal (lib/write-journal.js) — the writer's own unless one is given (tests).
  const journal = journalOpt || journalFor({ store, writer, dataDir, log });

  function logEvent(kind, note, detail) { events.add({ t: now(), kind, note, detail }); log(`memglow auto-archive: ${kind}${note ? " " + note : ""}${detail && !/^(left|archived)$/.test(kind) ? " — " + String(detail).slice(0, 200) : ""}`) /* 0.7.1: AI-written reasons can quote note content: kept in the authenticated events, not in container logs */; }

  function candidates() {
    const includeFolders = autoSplit.effectiveIncludeFolders(cfg, store, indexNote);
    return store.notes().filter((n) => n && n.type !== "index" && autoSplit.underIncluded(n.rel, includeFolders) && !autoSplit.underExcluded(n.rel, cfg.excludeFolders) && !(n.frontmatter && n.frontmatter.memglow_split === false) && !n.rel.endsWith("-archive.md"));
  }

  /** → true (archived), false (a transient failure — ask-failed/no-provider/aborted; never
   * cached, retried next scan regardless of content), "left" (the AI or this file's own
   * keepDays/minTokens filtering found nothing eligible — the caller caches this by content
   * hash), or "auth-error". */
  async function attemptOne(n) {
    if (!cfg.provider) return false;
    const { body } = engine.splitFM(n.raw); // the raw text: ids, dates and sizes are the real sections'
    let heads, prompt;
    try { const pins = anchorsTo(store, n); heads = shownOutline(body == null ? "" : body, pins); prompt = buildPrompt(n, cfg, now(), pins); }
    catch (e) { logEvent("left", n.slug || n.base, e.message); return "left"; }
    if (!heads.length) return "left"; // nothing headed to archive — stable for this content
    let ai;
    try { ai = await runAi(prompt); } catch (e) { ai = { ok: false, error: e.message }; }
    if (!ai || !ai.ok) {
      const errMsg = (ai && ai.error) || "the AI provider failed";
      if (aiProvider.isAuthError(errMsg)) { lastError = { t: now(), message: errMsg.slice(0, 300) }; logEvent("auth-error", n.slug || n.base, errMsg); return "auth-error"; }
      logEvent("ask-failed", n.slug || n.base, errMsg);
      return false;
    }
    let plan;
    try { plan = parsePlan(ai.text); } catch (e) { logEvent("ask-failed", n.slug || n.base, e.message); return false; }
    let indices = resolveIndices(plan.sections, heads);
    // 0.5.5 bug fix: keepDays is enforced HERE, in code, on the section's own HEADING date only
    // — a chosen section with NO heading date, or one newer than the cutoff, is dropped,
    // whatever the AI itself answered (module doc above: a body date is content, not age).
    const cutoff = engine.dateOf(now() - cfg.keepDays * 86400000);
    const ineligible = indices.filter((i) => !isOld(heads[i].date, cutoff));
    indices = indices.filter((i) => isOld(heads[i].date, cutoff));
    if (!indices.length) {
      logEvent("left", n.slug || n.base, ineligible.length ? "every chosen section has no heading date, or one more recent than keepDays" : (plan.reason || "nothing clearly obsolete"));
      return "left";
    }
    // Engine loop, round 6: a chosen section that lies inside another chosen one goes with it.
    // The AI naming both ("S5 and its dated sub-section S10") used to end in "section #10 overlaps
    // a section already chosen": a failure, never a verdict, so the same call was made, and
    // failed, at every scan. The sub-section is dropped from the list, not from the archive: its
    // lines are part of its parent's, and are counted once.
    const spans = engine.sectionSpans(body == null ? "" : body).filter((sp) => sp.text);
    if (spans.length === heads.length) indices = indices.filter((i) => !indices.some((j) => j !== i && spans[j].start <= spans[i].start && spans[i].end <= spans[j].end && (spans[j].start < spans[i].start || spans[i].end < spans[j].end)));
    // 0.5.5 bug fix: minTokens — never archive a handful of lines into a brand-new note.
    const totalTokens = indices.reduce((s, i) => s + heads[i].tokens, 0);
    if (totalTokens < cfg.minTokens) {
      logEvent("left", n.slug || n.base, `chosen sections total ≈${totalTokens} tokens, below minTokens (${cfg.minTokens})`);
      return "left";
    }
    // 0.5.5 bug fix: maxShare (default 0.7) — never move more than this SHARE of the note's own
    // total body size. A note that is almost entirely old content is already, functionally, an
    // archive itself; moving nearly all of it into a new sibling note is not "pruning", and
    // leaves the source looking emptied out.
    const bodyTokens = engine.estimateTokens(body);
    const share = bodyTokens > 0 ? totalTokens / bodyTokens : 0;
    if (share > cfg.maxShare) {
      logEvent("left", n.slug || n.base, `chosen sections are ${Math.round(share * 100)}% of the note's own body, over maxShare (${Math.round(cfg.maxShare * 100)}%) — looks like the whole note is old, not a section of it`);
      return "left";
    }
    store.refreshNote && store.refreshNote(n.rel);
    const fresh = store.resolve(n.rel);
    if (!fresh || fresh.mtimeMs !== n.mtimeMs || fresh.raw !== n.raw) { logEvent("archive-aborted", n.slug || n.base, "the note changed while the AI was deciding"); return false; }
    // 0.7.1: the archive note is rewritten from its text as it is on disk NOW, not a cached copy.
    let existingArchive = store.resolve(archiveSlugFor(fresh));
    if (existingArchive && store.refreshNote && store.refreshNote(existingArchive.rel)) existingArchive = store.resolve(archiveSlugFor(fresh));
    let built;
    try { built = buildArchiveTexts({ note: fresh, sectionIndices: indices, existingArchive: existingArchive || null, now: now(), expect: heads.map((h) => h.text), pins: anchorsTo(store, fresh) }); }
    catch (e) {
      logEvent("archive-failed", n.slug || n.base, e.message);
      return e instanceof engine.SplitError ? "left" : false; // refused for what the text is: not asked again until it changes
    }
    // `built.already`: the source already carries the "Archived sections: see […]" link from an
    // earlier pass (buildArchiveTexts never duplicates that one line) — the archiving itself
    // still goes ahead, this is purely informational.
    // 0.7.1 (zero loss): the ARCHIVE note first — the sections' new home — and only then the
    // source that loses them (it used to be the other way round: a stop between the two, or an
    // archive name the disk refused, dropped the sections for good). Both as one journaled change
    // (lib/write-journal.js): alone in the writer's queue, each file compared with the text read
    // above before anything is written, an intent file, undo on failure, recovery at the next start.
    try {
      await journal.commit({ op: "archive", note: fresh.slug || fresh.base, steps: [
        { rel: built.archiveRel, before: existingArchive ? existingArchive.raw : null, after: built.archiveText },
        { rel: fresh.rel, before: fresh.raw, after: built.sourceText },
      ] });
    } catch (e) {
      if (e && e.stale) { logEvent("archive-aborted", n.slug || n.base, `nothing was written: ${e.message}`); return false; }
      logEvent("archive-failed", n.slug || n.base, e && e.outcome === "kept" ? `interrupted, the sections may be in both notes: ${e.message}` : e && e.rolledBack === false ? `interrupted, settled at the next scan or start: ${e.message}` : `nothing was kept: ${e.message}`);
      return false;
    }
    logEvent("archived", n.slug || n.base, `${indices.length} section(s) → ${path.basename(built.archiveRel, ".md")}: ${plan.reason || ""}`);
    return true;
  }

  async function scanOnce() {
    lastScanAt = now();
    if (lastError) return [];
    const d = aiRun ? { available: true } : aiProvider.detect(cfg, { dataDir, env });
    if (!d.available) { logEvent("inert", null, d.reason || "no AI provider available"); return []; }
    if (journal.retry) await journal.retry(); // 0.7.13: a change left unsettled does not wait for a restart
    // 0.7.13: not asked about: an archive note its owner protected or put in an excluded folder, or
    // that ends inside a comment or code block, is not written to; a note of an earlier change that
    // is not settled yet is left alone.
    const closed = (n) => {
      const a = store.resolve(archiveSlugFor(n));
      if (a && engine.unclosedReason(engine.splitFM(a.raw).body)) return true;
      return (!!a && ((a.frontmatter && a.frontmatter.memglow_split === false) || autoSplit.underExcluded(a.rel, cfg.excludeFolders))) || (!!journal.blocked && !!journal.blocked([n.rel, a && a.rel]));
    };
    const t = now();
    const cutoff = engine.dateOf(t - cfg.keepDays * 86400000);
    // 0.5.5 bug fix: the cheap, AI-free pre-filter + ranking, BEFORE any AI call — see module doc.
    // A note already cached "left" for this exact content, or that fails the pre-filter outright
    // (nothing old enough, or not big enough once it is), is dropped here, silently, at no cost.
    const ranked = [];
    let cacheHits = 0; // 0.5.5 bug fix: a cache hit is never its own log line (looked like a
    // fresh AI call) — counted here instead, for the one optional summary line below.
    for (const n of candidates()) {
      // 0.5.6 bug fix: a freshly written file's mtime can land a fraction of a ms AFTER `t` (clock/
      // filesystem timestamp rounding on a fast runner) — the age must never go negative, and
      // idleMinutes <= 0 means "always idle" outright, never a real-valued comparison at all.
      const age = Math.max(0, t - (n.mtimeMs || 0));
      if (cfg.idleMinutes > 0 && age < cfg.idleMinutes * 60000) continue;
      const hash = leftCache.sha1(n.raw);
      const { body } = engine.splitFM(n.raw);
      const heads = outline(body == null ? "" : body, anchorsTo(store, n));
      const oldTokens = oldSectionsTotal(heads, cutoff);
      if (oldTokens < cfg.minTokens) continue; // not eligible at all — never logged, never asked
      // Engine loop, round 5: no set of the old sections fits between minTokens and maxShare, so
      // whatever the AI picks is refused in attemptOne(): not asked, no call of the budget spent.
      if (!canArchiveSomething(heads, cutoff, engine.estimateTokens(body), cfg)) continue;
      // 0.7.1 bug fix: a "left" verdict depends on TODAY's date, not just the content — a section
      // dated at the keepDays boundary becomes old the day the cutoff passes it, note unchanged.
      // The key therefore also carries which top-level sections are old as of today (dates +
      // sizes): the verdict expires exactly when the date changes the answer.
      const top = engine.topSections(heads);
      const oldSig = top.filter((h) => isOld(h.date, cutoff)).map((h) => h.date + ":" + h.tokens).join(",");
      const verdictKey = leftCache.key(hash, oldSig);
      // Engine loop, round 6: a "left" recorded while the cutoff day still counted as old (see
      // isOld()) was the AI refusing a section for being ON the cutoff, and its key is the one the
      // note has from the next day on, when that section IS older: such a verdict would keep the
      // note from ever being asked again. It is recognised by its own date (the note, same text,
      // has a top-level section dated on the cutoff of the day the verdict was given, and that day
      // is now past) and asked again once; a verdict recorded since cannot look like that, its key
      // holds only older sections. 0.7.7 review: only a section the key is made of (top level), and
      // only once its day is past — a sub-section of that date, or a second scan on the same day,
      // is an ordinary cached verdict, and was asked again for nothing.
      if (leftCache.get(verdictKey) === "left") {
        const at = leftCache.time(verdictKey);
        const cutoffThen = Number.isFinite(at) ? engine.dateOf(at - cfg.keepDays * 86400000) : null;
        if (!(cutoffThen && cutoffThen < cutoff && top.some((h) => h.date === cutoffThen))) { cacheHits++; continue; }
      }
      if (closed(n)) continue;
      ranked.push({ n, hash, verdictKey, oldTokens });
    }
    ranked.sort((a, b) => b.oldTokens - a.oldTokens); // biggest old-tokens total first: spend the capped AI-call budget where the gain is largest
    const applied = [];
    let checks = 0; // 0.5.5 bug fix: caps AI CALLS themselves — maxActionsPerScan below still
    // caps archives actually APPLIED, separately (it used to be the only cap, and never fired at
    // all while most candidates turned out to have nothing eligible — see module doc).
    for (const { n, verdictKey } of ranked) {
      if (checks >= cfg.maxChecksPerScan || applied.length >= cfg.maxActionsPerScan) break;
      checks++;
      const r = await attemptOne(n);
      if (r === "auth-error") break;
      if (r === "left") leftCache.set(verdictKey, "left");
      else if (r) applied.push(n.rel);
    }
    // 0.5.5 bug fix: one optional summary line per scan — never one line per cache hit.
    if (cacheHits > 0) logEvent("cache-reused", null, `${cacheHits} cached verdict${cacheHits === 1 ? "" : "s"} reused`);
    return applied;
  }

  let timer = null;
  function start() {
    scanOnce().catch((e) => log(`memglow auto-archive: scan failed: ${e.message}`));
    if (cfg.scanHours > 0) {
      const ms = Math.min(cfg.scanHours * 3600000, 2147483647);
      timer = setIntervalFn(() => { scanOnce().catch(() => {}); }, ms);
      if (timer && timer.unref) timer.unref();
    }
  }
  function stop() { if (timer) clearIntervalFn(timer); timer = null; events.flush(); leftCache.flush(); }
  return { start, stop, scanOnce, recentEvents: (since) => events.events(since), status, inert: false };
}

module.exports = { archiveSettings, outline, latestDate, oldSectionsTotal, canArchiveSomething, buildPrompt, resolveIndices, parsePlan, archiveSlugFor, buildArchiveTexts, createArchiveWorker, DEFAULTS, DEFAULT_INCLUDE_FOLDERS, SYSTEM };
