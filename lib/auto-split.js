"use strict";
/**
 * 0.5.4: the built-in auto-split worker — memglow decides BY ITSELF, with an AI the owner picks
 * (lib/ai-provider.js), when and how to split a note that has grown too large, and applies it
 * through lib/split-engine.js (the same zero-loss, hub-and-spoke-preserving engine `split_plan`'s
 * proposal is built from). OFF by default everywhere (public and NAS): it needs `enabled: true`
 * (or MEMGLOW_AUTO_SPLIT=1) AND a configured, reachable AI provider — `--levers` does not turn it
 * on by itself. Lives in the memory server only (memory-server/memglow-memory-server.js wires it
 * through `writer`'s `onWrote` hook, read-write mode only); the plain viewer never runs it.
 *
 * Triggers:
 *   - a write (write_note/edit_note/move_note, or this worker's own previous split) that leaves a
 *     note over `thresholdTokens`: queued, with the time of that write.
 *   - a periodic full scan (every `scanHours`, default 24; 0 = the worker still watches writes,
 *     but never sweeps the whole folder) of every note over the threshold, so a note grown some
 *     other way (edited on disk, synced in) is found too — at most `maxSplitsPerScan` per sweep.
 * A queued note is only actually split once it has been quiet for `idleMinutes` (default 30: never
 * mid-conversation), one note at a time, never while a write to it could be in flight: right
 * before applying, the note is re-read and its mtime compared to what triggered the attempt —
 * changed since, the attempt is abandoned (the next tick tries again once it is quiet again).
 *
 * 0.7.13: before any of this, and without AI, a hub used as a journal can hand its old dated entries
 * to its log (lib/journal-roll.js): same queue, same quiet period. OFF unless asked for, by the
 * note (`memglow_journal: true`) or for all of them (`journal`).
 *
 * Skipped, always: the index note (config.indexNote), anything under an `archive/`-named folder
 * (lib/archive.js's own convention), and a note whose frontmatter has `memglow_split: false` (an
 * explicit opt-out — dropped from the queue, never re-added by a plain re-scan over the
 * threshold; a direct `split_plan`/manual split by the owner still works, this only turns off the
 * automatic one).
 *
 * The AI gets the note's structure (headings, sizes, a masked preview of its untitled intro) and
 * answers with a strict JSON split_apply-shaped plan; lib/split-engine.js validates it — a refused
 * plan is retried exactly once, with the engine's own error list appended to the prompt, then
 * memglow gives up on that note until it is reconsidered (write, or the next full scan).
 */
const path = require("path");
const { maskSecrets } = require("./memory");
const engine = require("./split-engine");
const aiProvider = require("./ai-provider");
const { createEventLog } = require("./event-log");
const { createVerdictCache } = require("./verdict-cache");
const failureCause = require("./failure-cause");
const { journalFor } = require("./write-journal");
const journalRoll = require("./journal-roll");
const { anchorsTo } = require("./anchors");

const DEFAULTS = {
  enabled: false,
  thresholdTokens: 5000,
  idleMinutes: 30,
  journal: false,
  scanHours: 24,
  maxSplitsPerScan: 10,
  timeoutMs: 180000,
  archiveFolder: "archive",
};
const MAX_PART_SHARE = 0.8; // 0.7.1: a plan whose biggest part is over 80% of the source splits nothing
const WRITE_ERROR_BACKOFF_MS = 24 * 3600000; // 0.7.1: after a filesystem/write error, no new attempt for a day
const AI_ERROR_BACKOFF_MS = [1, 3, 7].map((d) => d * 86400000); // 0.7.11: the same AI failure on the same text: wait 1, then 3, then 7 days
const STUCK_AFTER = 3; // 0.7.1: the same note failing the same way this many scans in a row is surfaced
// 0.7.13: why a note over the threshold stays whole, in the words of the status line.
const BLOCK_WORDS = {
  index: "the index", "opt-out": "opted out", "one-section": "a single section",
  "parent-index": "its parent note is the index", "parent-opt-out": "its parent note is opted out", "parent-scope": "its parent note is outside the folders maintenance works in",
  "parent-archive": "its parent note is in an archive folder", "parent-unclosed": "its parent note has a code block, comment or tag never closed",
  unclosed: "a code block, comment or tag is never closed", linked: "its sections are linked to by their heading", uncuttable: "no two sections can be separated",
};
const OWN_BLOCKS = ["index", "scope", "opt-out"]; // the note itself is not the worker's to change, by any step
const OUTCOME_WORDS = { "cannot-split": "the AI found no good split", "write-error": "write error, retried in a day", "ai-error": "AI error, retried later" };
const MAX_PATH_BYTES = 4000;
const DEFAULT_EXCLUDE_FOLDERS = ["archive"];
const MAX_EXCLUDE_FOLDERS = 20;
const MAX_TIMEOUT_MS = 2147483647; // 2^31 - 1 (lib/maintenance.js: Node's timer clamp, never a runaway)
const TICK_MS = 60000; // the debounce queue is drained at most once a minute
const TARGET_PART_SHARE = 0.6; // "≤ ~60% of threshold" (direction message)
const SYSTEM = [
  "You split one note of an AI assistant's Markdown memory into smaller notes, by naming EXISTING headings (and, rarely, exact loose lines) to move — you never rewrite or summarise content.",
  "Answer with ONE JSON object and nothing else (no prose, no code fence): {\"parts\": [{\"slug\": \"...\", \"description\": \"...\", \"hook\": \"...\", \"sections\": [\"...\"]}], \"hub_summary\": \"...\"}.",
  "parts: 1 to 8 new notes. slug: kebab-case, English, shaped \"<hub>-<topic>\" (the hub's own id, a dash, a short topic). description: one English sentence (what the part holds). hook: a short English clause for the hub's own \"- [[slug]] — hook\" line (defaults to description if omitted). sections: one or more existing top-level sections of the note, each named by its id from the list (\"S3\") — or, failing that, its EXACT heading text (verbatim, no \"#\"); its whole section (and any of its own subsections) moves. Only when content is NOT under any heading, \"lines\" may name exact loose lines to move instead (rare).",
  "Group whole, already-adjacent sections into each part, aiming for parts of about the target size given below — never split a single section's own text apart.",
  "hub_summary: 1-3 short English sentences replacing the note's old body (what it covers now, and that it was split) — do not list the parts yourselves, memglow adds that list.",
  "Never invent a heading that is not listed below. Never ask for the same content twice.",
].join("\n");

function int(v, def, min, max) { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : def; }
function str(v, max = 200) { return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : ""; }

/**
 * 0.5.4: `excludeFolders` — a LIST of folder prefixes (relative to the KB root) neither worker
 * ever touches, shared by lib/auto-split.js (here) and lib/star-audit.js's structure guardian.
 * `archiveFolder` (the original, single-folder setting) is kept as an alias: given alone, it
 * becomes a one-item list; given together with `excludeFolders`, the explicit list wins outright
 * (never merged — one source of truth, same "full replacement" rule every config table in this
 * codebase already follows). Default: `["archive"]`, unchanged from before this existed.
 */
function sanitizeExcludeFolders(raw, archiveFolderAlias) {
  const clean = (s) => String(s == null ? "" : s).trim().replace(/^\/+|\/+$/g, "").slice(0, 200);
  let list = null;
  if (Array.isArray(raw) && raw.length) list = raw.map(clean).filter(Boolean);
  else if (typeof archiveFolderAlias === "string" && archiveFolderAlias.trim()) list = [clean(archiveFolderAlias)];
  if (!list || !list.length) list = DEFAULT_EXCLUDE_FOLDERS.slice();
  const seen = new Set(), out = [];
  for (const f of list) {
    if (!f || seen.has(f)) continue;
    seen.add(f);
    out.push(f);
    if (out.length >= MAX_EXCLUDE_FOLDERS) break;
  }
  return out.length ? out : DEFAULT_EXCLUDE_FOLDERS.slice();
}

/** Whether `rel` sits under ANY of `folders` ("archive/…", any nesting, for every entry). */
function underExcluded(rel, folders) {
  if (typeof rel !== "string") return false;
  for (const f of folders || []) if (f && (rel === f || rel.startsWith(f + "/"))) return true;
  return false;
}

/**
 * 0.5.4: `includeFolders` — the MIRROR of `excludeFolders` above, scoping BOTH workers down to a
 * list of folder prefixes instead of walking every note under the KB root. Unlike excludeFolders,
 * there is no static default: a KB root that holds the memory (with its own index note) ALONGSIDE
 * other, one-way-synced content (project docs, a workspace mirror — never meant to be scanned,
 * let alone split or "fixed") needs a SENSIBLE default without the owner having to spell it out —
 * so when `includeFolders` is not explicitly set, the EFFECTIVE scope defaults to the folder that
 * holds the index note itself (`effectiveIncludeFolders()` below, resolved against the live store
 * at scan time, never baked into settings — the index note might not exist yet when settings are
 * first read). An explicit `includeFolders` always wins outright over that default.
 */
function sanitizeIncludeFolders(raw) {
  if (!Array.isArray(raw) || !raw.length) return null;
  const clean = (s) => String(s == null ? "" : s).trim().replace(/^\/+|\/+$/g, "").slice(0, 200);
  const seen = new Set(), out = [];
  for (const f of raw.map(clean).filter(Boolean)) {
    if (seen.has(f)) continue;
    seen.add(f);
    out.push(f);
    if (out.length >= MAX_EXCLUDE_FOLDERS) break;
  }
  return out.length ? out : null;
}

/** Whether `rel` sits under ANY of `folders` — `null`/empty `folders` means "no restriction at
 * all" (everything is in scope), the opposite default from underExcluded() above. */
function underIncluded(rel, folders) {
  if (!folders || !folders.length) return true;
  if (typeof rel !== "string") return false;
  for (const f of folders) if (f && (rel === f || rel.startsWith(f + "/"))) return true;
  return false;
}

/** The default include-scope when `includeFolders` is not explicitly set: the folder holding the
 * first `indexNote` candidate that resolves — or `null` (everything) when that note sits at the
 * KB root, or none of the candidates resolve at all (nothing to anchor a default on). */
function defaultIncludeFolders(store, indexNote) {
  for (const name of indexNote || ["MEMORY", "index"]) {
    const n = store.resolve(name);
    if (n) { const dir = n.dir || ""; return dir ? [dir] : null; }
  }
  return null;
}

/** `includeFolders` actually in effect for one scan/check: the explicit setting wins outright;
 * otherwise the index note's own folder (defaultIncludeFolders above); otherwise `null`
 * (everything). Cheap (one or two store.resolve() calls) — recomputed per call on purpose, never
 * cached, since the index note might not have existed yet the first time a worker started. */
function effectiveIncludeFolders(cfg, store, indexNote) {
  if (cfg.includeFolders && cfg.includeFolders.length) return cfg.includeFolders;
  return defaultIncludeFolders(store, indexNote);
}

/**
 * autoSplitSettings(raw, env) — pure, same shape as lib/archive.js's settings(): `raw` is the
 * "autoSplit" top-level key of memglow.config.json (read by the caller, allowCwd: false — never a
 * notes-folder's own config file: this runs inside the memory server, see module doc), `env` for
 * the MEMGLOW_AUTO_SPLIT / MEMGLOW_AI_* overrides.
 */
function autoSplitSettings(raw = {}, env = {}) {
  const a = raw && typeof raw === "object" ? raw : {};
  const envOn = String(env.MEMGLOW_AUTO_SPLIT || "").toLowerCase();
  const envJournal = String(env.MEMGLOW_AUTO_SPLIT_JOURNAL || "").toLowerCase();
  const archiveFolder = str(a.archiveFolder, 80) || DEFAULTS.archiveFolder;
  const excludeFoldersRaw = typeof env.MEMGLOW_EXCLUDE_FOLDERS === "string" && env.MEMGLOW_EXCLUDE_FOLDERS.trim()
    ? env.MEMGLOW_EXCLUDE_FOLDERS.split(",") : a.excludeFolders;
  const includeFoldersRaw = typeof env.MEMGLOW_INCLUDE_FOLDERS === "string" && env.MEMGLOW_INCLUDE_FOLDERS.trim()
    ? env.MEMGLOW_INCLUDE_FOLDERS.split(",") : a.includeFolders;
  return {
    enabled: envOn === "1" || envOn === "true" ? true : envOn === "0" || envOn === "false" ? false : a.enabled === true,
    thresholdTokens: int(env.MEMGLOW_LARGE_NOTE_TOKENS || a.thresholdTokens, DEFAULTS.thresholdTokens, 200, 1000000),
    idleMinutes: int(a.idleMinutes, DEFAULTS.idleMinutes, 0, 1440),
    scanHours: int(a.scanHours, DEFAULTS.scanHours, 0, 168),
    maxSplitsPerScan: int(a.maxSplitsPerScan, DEFAULTS.maxSplitsPerScan, 1, 1000),
    timeoutMs: int(env.MEMGLOW_AI_TIMEOUT_MS || a.timeoutMs, DEFAULTS.timeoutMs, 1000, 600000),
    // 0.7.13: the journal step (lib/journal-roll.js, no AI) for every hub. Off by default: which old
    // entry is still in force is the owner's to say. A note asks for it with `memglow_journal: true`.
    journal: envJournal === "1" || envJournal === "true" ? true : envJournal === "0" || envJournal === "false" ? false : a.journal === true,
    archiveFolder, // kept: back-compat / display only — excludeFolders is what candidate() reads
    excludeFolders: sanitizeExcludeFolders(excludeFoldersRaw, archiveFolder),
    // null (not explicitly set) → effectiveIncludeFolders() falls back to the index note's own
    // folder at scan time (see that function's own doc above) — never baked in here, since the
    // index note may not exist yet when settings are first resolved.
    includeFolders: sanitizeIncludeFolders(includeFoldersRaw),
    // Provider selection (provider/model/baseUrl/apiKeyEnv/apiKeyFile/command/claudeHome): shared
    // field resolution with lib/star-audit.js's structure.ai, lib/ai-provider.js's own
    // providerFieldsFrom() — same env vars, same per-provider defaults, one place either feature
    // can diverge from if it ever needs to.
    ...aiProvider.providerFieldsFrom(a, env),
  };
}

/** Whether `rel` sits under memglow's own archive folder ("archive/…", any nesting). Kept for
 * back-compat (a single folder); excludeFolders/underExcluded above is the general form. */
function underArchive(rel, folder) { return underExcluded(rel, [folder]); }

/**
 * 0.7.13: why auto-split leaves a note alone whatever its size — "index", "scope" (outside
 * `includeFolders`, or under `excludeFolders`), "opt-out" (memglow_split: false), "one-section" (a
 * part with fewer than two sections has nothing left to divide: the AI could only hand back one
 * part, forever), a "parent-…" one (below) — or null: it may be split. Shared with the eval's dry
 * run and the status line.
 *
 * `parent`: the note `n` is a part of, if any. Splitting a part adds lines to it, so it must be
 * open to maintenance too: not the index, not opted out, inside the worker's folders, not in an
 * archive folder the part itself is outside of (a part archived together with its parent is split
 * as before), and without a block left open at its end, where the added lines would be hidden.
 */
function splitBlock(n, { includeFolders = null, excludeFolders = [], isIndex = false, parent = null, parentIsIndex = false } = {}) {
  if (isIndex || n.type === "index") return "index";
  if (!underIncluded(n.rel, includeFolders) || underExcluded(n.rel, excludeFolders)) return "scope";
  const fm = n.frontmatter || {};
  if (fm.memglow_split === false) return "opt-out";
  if (typeof fm.part_of === "string" && fm.part_of.trim() && engine.topSections(engine.sectionSpans(engine.splitFM(n.raw || "").body || "")).length < 2) return "one-section";
  if (parent && parent.rel !== n.rel) {
    const archived = (rel) => String(rel).split("/").slice(0, -1).some((d) => d.toLowerCase() === "archive");
    if (parentIsIndex || parent.type === "index") return "parent-index";
    if (parent.frontmatter && parent.frontmatter.memglow_split === false) return "parent-opt-out";
    if (!underIncluded(parent.rel, includeFolders) || underExcluded(parent.rel, excludeFolders)) return "parent-scope";
    if (archived(parent.rel) && !archived(n.rel)) return "parent-archive";
    if (engine.unclosedReason(engine.splitFM(parent.raw || "").body)) return "parent-unclosed";
  }
  return null;
}

/**
 * 0.7.13: whether the text itself can be cut in two parts at all (engine.cutOptions), asked before
 * the AI is: null, "unclosed", "linked" or "uncuttable". `pins`: the headings other notes link to.
 */
const cutCache = new WeakMap(); // note record → { pins, code }: a changed note is a new record
function cutBlock(n, pins = null) {
  const key = pins ? [...pins].sort().join("\n") : "";
  const known = cutCache.get(n);
  if (known && known.pins === key) return known.code;
  const { code } = engine.cutOptions(engine.splitFM(n.raw || "").body || "", { pins, maxTokens: MAX_PART_SHARE * engine.estimateTokens(n.raw || "") });
  cutCache.set(n, { pins: key, code });
  return code;
}

/** heading text → token-estimated size, nested cut (lib/split-engine.js's sectionSpans). */
function outline(body) {
  return engine.sectionSpans(body).filter((s) => s.text).map((s) => ({ level: s.level, text: s.text, tokens: engine.estimateTokens(body.slice(s.start, s.end)) }));
}

/** outline() of the raw text, each heading with its text as `shown` to the AI. Throws when the two
 * lists do not line up: an id would then name another section. */
function shownOutline(body) {
  const heads = outline(body), shown = engine.shownHeadings(body, maskSecrets);
  if (heads.length !== shown.length) throw new Error("the note's sections cannot be listed safely");
  return heads.map((h, i) => ({ ...h, shown: shown[i] }));
}

function buildPrompt(note, cfg, { retryErrors = null, pins = null } = {}) {
  // 0.7.13: ids and sizes come from the raw text; only what is shown is masked (engine.shownHeadings).
  const body = engine.splitFM(note.raw).body || "";
  const spans = engine.sectionSpans(body);
  const intro = maskSecrets(spans.length && spans[0].level === 0 ? body.slice(spans[0].start, spans[0].end) : (spans.length ? "" : body));
  const heads = shownOutline(body);
  // 0.7.13: a section that no cut can take away (linked to by its heading, or half of a block) is not
  // offered. Its number is skipped, not given to the next one.
  const { movable, code } = engine.cutOptions(body, { pins, parts: false });
  const offered = (i) => code === "unclosed" || movable[i] !== false;
  const target = Math.max(200, Math.round(cfg.thresholdTokens * TARGET_PART_SHARE));
  const lines = [
    `Note: "${note.title}" (id: ${note.slug || note.base})`,
    `Size: ≈${engine.estimateTokens(note.raw)} tokens (threshold ${cfg.thresholdTokens}). Target part size: ≈${target} tokens or less.`,
    heads.length ? "Sections ([id] level text, ≈tokens) — name them in \"sections\" by their id, e.g. \"S3\":" : "No headings: everything is loose text (use \"lines\").",
    ...heads.flatMap((h, i) => (engine.isPartsHeading(h.text) || !offered(i) ? [] : [`[S${i + 1}] ${"#".repeat(h.level)} ${h.shown} (≈${h.tokens} tokens)`])),
    "",
    "Untitled intro (masked where it looked like a secret):",
    intro.trim() || "(none)",
  ];
  if (retryErrors && retryErrors.length) {
    lines.push("", "Your last answer was refused for these reasons — fix them and answer again with the full JSON object:", ...retryErrors.map((e) => "- " + e));
  }
  return lines.join("\n");
}

/**
 * 0.5.4.2: the AI names sections by the ids of buildPrompt()'s outline ("S3"), because a heading
 * that looked like a secret is shown MASKED there ("[line hidden: …]") and its real text could not
 * be echoed back (seen in production: a heading holding a commit hash). Maps every "S<n>" — and
 * any masked heading text echoed verbatim — to the REAL heading text of the unmasked note: the
 * list buildPrompt() numbered, both read from the raw text. Anything else passes through untouched
 * for the engine's own exact-match validation.
 */
function resolveSectionRefs(plan, rawNote) {
  if (!plan || !Array.isArray(plan.parts)) return plan;
  const listed = shownOutline(engine.splitFM(rawNote).body || "");
  const realHeads = listed.map((x) => x.text), maskedHeads = listed.map((x) => x.shown);
  const byMasked = new Map();
  maskedHeads.forEach((t, i) => { if (t !== realHeads[i]) byMasked.set(t, byMasked.has(t) ? null : realHeads[i]); });
  const one = (ref) => {
    const m = /^\[?S(\d{1,4})\]?$/i.exec(String(ref).trim());
    if (m) { const i = Number(m[1]) - 1; return i >= 0 && i < realHeads.length ? realHeads[i] : ref; }
    const r = byMasked.get(ref);
    return r || ref;
  };
  return { ...plan, parts: plan.parts.map((p) => (p && Array.isArray(p.sections) ? { ...p, sections: p.sections.map(one) } : p)) };
}

/** The AI's raw text → the parsed plan object, or throws with a short reason. */
function parsePlan(text) {
  let s = String(text || "").trim();
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/i.exec(s);
  if (fence) s = fence[1].trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("the AI's answer is not a JSON object");
  return JSON.parse(s.slice(a, b + 1));
}

/**
 * createAutoSplitWorker({ store, writer, project, config, dataDir, env, log, now, setTimeoutFn,
 * clearTimeoutFn, aiRun }) → { start(), stop(), noteWritten(rels), tick(), recentEvents(),
 * pendingCount(), inert }. `aiRun` is injectable (tests: a fake that never touches the network).
 */
function createAutoSplitWorker({ store, writer, project = "main", config, dataDir = null, env = process.env, log = () => {}, now = Date.now, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, setIntervalFn = setInterval, clearIntervalFn = clearInterval, aiRun = null, indexNote = ["MEMORY", "index"] }) {
  // autoSplitSettings() is idempotent on an already-resolved object (every field re-validated to
  // the same value), so a caller may pass either the raw "autoSplit" config-file key or a
  // previously resolved settings object — always through here, so a partial test fixture still
  // gets every default field.
  const cfg = autoSplitSettings(config, env);
  const events = createEventLog({ dir: dataDir, file: "auto-split-log.json", keepMs: 90 * 86400000, max: 500, now, label: "auto-split", clean: (e) => (e && typeof e.t === "number" && typeof e.kind === "string" ? { t: e.t, kind: e.kind, note: String(e.note || "").slice(0, 200), detail: String(e.detail || "").slice(0, 500) } : null) });
  const runAi = aiRun || ((prompt) => aiProvider.run(cfg, { system: SYSTEM, prompt, timeoutMs: cfg.timeoutMs }, { dataDir, env }));
  let lastScanAt = null;
  // 0.7.1: outcomes that retrying cannot change ("cannot split", a filesystem error), keyed by the
  // note's CONTENT hash: no AI call is made again until the note changes (a write error also expires
  // after a day, in case the cause was transient).
  const verdicts = createVerdictCache({ dataDir, file: "auto-split-verdicts.json", now });
  const verdictKey = (n) => verdicts.key("split", verdicts.sha1(n.raw));
  let scanId = 0;
  const failStreak = new Map(); // rel -> { hash, scanId, count, message }
  // 0.5.4 bug fix: a bad credential (auth error) is never fixed by retrying — once seen, it is
  // kept here (never cleared automatically: only a restart, after the key/token is actually
  // fixed, re-reads it) and surfaced in status(); every tick() below bails out at once while it
  // is set, so one bad key never gets hammered once per candidate per scan.
  let lastError = null;
  // 0.7.11: a usage limit ("session limit · resets 4:40pm") belongs to the provider, not to a note:
  // every attempt waits until the reset time it announced (kept in memory: a restart asks once more).
  let limit = null; // { until, cause }
  /** `/api/maintenance` (memory-server/http.js) and memory_core's own status line — never the
   * key itself, only whether one resolved ("set"/"not set"/"not needed"). */
  function status(pendingCount = 0) {
    let keySet = false;
    try { keySet = aiProvider.describe(cfg, { dataDir, env }).key === "set"; } catch { keySet = false; }
    const nextScanAt = cfg.scanHours > 0 && lastScanAt != null ? lastScanAt + cfg.scanHours * 3600000 : null;
    return {
      enabled: !!cfg.enabled, provider: cfg.provider, model: cfg.model, keySet, thresholdTokens: cfg.thresholdTokens, pendingCount, lastScanAt, nextScanAt,
      lastError: lastError ? { t: lastError.t, message: lastError.message } : null,
      over: overThreshold(),
      // cause: { code, params, plain, kind } — why, in words the page translates (lib/failure-cause.js).
      // nextTryAt (ms, or null): when the worker asks again by itself — the end of an AI back-off or of a
      // write-error back-off; null = only when the note changes.
      stuck: [...failStreak.entries()].filter(([, v]) => v.count >= STUCK_AFTER).map(([rel, v]) => {
        const c = failureCause.classifyStuck(v.message, now());
        const k = verdicts.get(verdicts.key("split", v.hash));
        const nextTryAt = k && k.kind === "ai-error" && k.until ? k.until : k && k.kind === "write-error" ? k.t + WRITE_ERROR_BACKOFF_MS : null;
        return { note: rel, scans: v.count, message: v.message, cause: { code: c.code, params: c.params, plain: c.plain, kind: c.kind }, nextTryAt };
      }),
      paused: limit && now() < limit.until ? { until: limit.until, cause: { code: limit.cause.code, params: limit.cause.params, plain: limit.cause.plain } } : null,
    };
  }

  /**
   * 0.7.13: the notes really over the threshold (the queue is empty once the worker has given up on
   * them), and those that will not be split as they are, each with a few words saying why.
   */
  function overThreshold() {
    const out = { count: 0, blocked: [] };
    if (!store) return out;
    const includeFolders = effectiveIncludeFolders(cfg, store, indexNote);
    for (const n of store.notes()) {
      if (engine.estimateTokens(n.size || 0) <= cfg.thresholdTokens) continue;
      const block = splitBlockOf(n, includeFolders);
      if (block === "scope") continue; // not the worker's: neither split nor counted
      out.count++;
      const known = block ? null : knownOutcome(n);
      const why = block ? BLOCK_WORDS[block] : known && OUTCOME_WORDS[known.kind];
      if (why) out.blocked.push({ note: n.slug || n.base, why });
    }
    return out;
  }

  if (!cfg.enabled || !writer || !store) {
    return { start() {}, stop() {}, noteWritten() {}, tick: async () => {}, recentEvents: () => [], pendingCount: () => 0, status: () => status(0), inert: true };
  }

  const pending = new Map(); // rel -> since-ms (when it became a candidate / was last written)
  let warnedNoProvider = false;
  let processing = false;
  let tickTimer = null, scanTimer = null, started = false;

  function logEvent(kind, note, detail) {
    events.add({ t: now(), kind, note, detail });
    log(`memglow auto-split: ${kind}${note ? " " + note : ""}${detail && !/^(left|archived)$/.test(kind) ? " — " + String(detail).slice(0, 200) : ""}`) /* 0.7.1: AI-written reasons can quote note content: kept in the authenticated events, not in container logs */;
  }

  /**
   * 0.5.4 bug fix: SCOPE — a KB root holding the memory (with its own index note) alongside
   * other, one-way-synced content (project docs, a workspace mirror) must never have this
   * worker wander into that other content at all — `includeFolders` (explicit, or defaulted to
   * the index note's own folder; see effectiveIncludeFolders()'s own doc) is checked FIRST, before
   * excludeFolders, on every candidate check.
   */
  /** 0.7.1: the slug of the root hub above a note (follows part_of, at most 12 hops). */
  function rootOf(n) {
    let cur = n, depth = 0;
    const seen = new Set([n.rel]);
    while (depth < 12) {
      const up = cur.frontmatter && typeof cur.frontmatter.part_of === "string" ? cur.frontmatter.part_of.trim() : "";
      if (!up) break;
      const parent = store.resolve(up);
      if (!parent || seen.has(parent.rel)) break;
      seen.add(parent.rel);
      cur = parent; depth++;
    }
    return cur.slug || cur.base;
  }
  function knownOutcome(n) {
    const v = verdicts.get(verdictKey(n));
    if (!v || v.kind === "refused") return null;
    if (v.kind === "write-error" && now() - v.t >= WRITE_ERROR_BACKOFF_MS) return null;
    if (v.kind === "ai-error" && now() >= v.until) return null; // 0.7.11: backed off, the wait is over
    return v;
  }
  /** Counts one more scan with the same failure for this note (once per scan). */
  function bumpStuck(n, message) {
    const hash = verdicts.sha1(n.raw);
    const prev = failStreak.get(n.rel);
    if (prev && prev.hash === hash && prev.scanId === scanId) return;
    const count = prev && prev.hash === hash && prev.scanId === scanId - 1 ? prev.count + 1 : 1;
    failStreak.set(n.rel, { hash, scanId, count, message: String(message || "").slice(0, 200) });
  }
  function recordOutcome(n, kind, reason) {
    verdicts.set(verdictKey(n), { kind, reason: String(reason).slice(0, 300), t: now() });
    bumpStuck(n, kind + ": " + reason);
    logEvent("split-failed", n.slug || n.base, (kind === "cannot-split" ? "cannot split: " : "write error, backing off: ") + reason);
  }
  /** 0.7.11: the AI itself failed (not its plan) on this text: back off 1, 3, then 7 days instead of asking at every scan. */
  function recordAiError(n, reason) {
    const cause = failureCause.classify(reason, now());
    const prev = verdicts.get(verdictKey(n));
    const count = prev && prev.kind === "ai-error" && prev.code === cause.code ? prev.count + 1 : 1;
    const wait = AI_ERROR_BACKOFF_MS[Math.min(count, AI_ERROR_BACKOFF_MS.length) - 1];
    verdicts.set(verdictKey(n), { kind: "ai-error", code: cause.code, count, reason: String(reason).slice(0, 300), t: now(), until: now() + wait });
    bumpStuck(n, "ai-error: " + reason);
    logEvent("split-failed", n.slug || n.base, cause.plain + " Next try in " + Math.round(wait / 86400000) + " day(s) unless the note changes.");
  }

  /** The note `n` is a part of, or null. */
  function parentOf(n) {
    const up = n && n.frontmatter && typeof n.frontmatter.part_of === "string" ? n.frontmatter.part_of.trim() : "";
    return up ? store.resolve(up) : null;
  }
  /** splitBlock() with this worker's own settings (the index note is never split, whatever its type). */
  function blockOf(n, includeFolders) {
    const index = indexNote.map((name) => store.resolve(name)).find(Boolean);
    const parent = parentOf(n);
    return splitBlock(n, { includeFolders, excludeFolders: cfg.excludeFolders, isIndex: !!index && index.rel === n.rel, parent, parentIsIndex: !!index && !!parent && index.rel === parent.rel });
  }
  /** blockOf(), then whether the text can be cut at all: only for a note over the threshold. */
  function splitBlockOf(n, includeFolders) { return blockOf(n, includeFolders) || cutBlock(n, anchorsTo(store, n)); }
  const inScope = (n, includeFolders) => !!n && !OWN_BLOCKS.includes(blockOf(n, includeFolders));
  // 0.7.13: no depth test any more. New parts hang from the split note's parent, so a split does not
  // deepen a chain; what ends the recursion is the two-section rule, the 80% share and the cached verdicts.
  const candidate = (n, includeFolders) => !!n && blockOf(n, includeFolders) === null;

  const journalKey = (n) => verdicts.key("journal", verdicts.sha1(n.raw)); // a failure of that step, kept apart from the split's
  /** 0.7.13: whether the journal step may touch this note at all (setting, opt-in, scope). */
  const journalOn = (n, includeFolders) => inScope(n, includeFolders) && journalRoll.wantsRoll(n, cfg.journal);
  /** 0.7.13: the dated entries of a hub used as a journal that should move to its log now, or null. */
  function journalPlan(n, includeFolders) {
    if (!n || !journalOn(n, includeFolders)) return null;
    const failed = verdicts.get(journalKey(n));
    if (failed && now() - failed.t < WRITE_ERROR_BACKOFF_MS) return null;
    return journalRoll.rollPlanFor(store, n, { thresholdTokens: cfg.thresholdTokens, now: now() });
  }
  const isIdle = (since) => !(cfg.idleMinutes > 0 && Math.max(0, now() - (since || 0)) < cfg.idleMinutes * 60000);

  /** The journal step on the first quiet note that needs it → true when it took this turn. No AI. */
  async function rollOne() {
    const includeFolders = effectiveIncludeFolders(cfg, store, indexNote);
    for (const [rel, since] of [...pending.entries()].sort((a, b) => a[1] - b[1])) {
      const n = store.resolve(rel);
      if (!n || !isIdle(Math.max(since, n.mtimeMs || 0)) || !journalPlan(n, includeFolders)) continue;
      const name = n.slug || n.base;
      try {
        const r = await journalRoll.rollHub({ store, writer, project, rel, thresholdTokens: cfg.thresholdTokens, now: now(), mayWrite: (log) => inScope(log, includeFolders) });
        if (!r) continue;
        logEvent("journal", name, `${r.entries} dated entr${r.entries === 1 ? "y" : "ies"} moved to ${r.logs.join(", ")}`);
        noteWritten([rel]); // still too big: the split waits its own quiet period
      } catch (e) {
        pending.delete(rel);
        if (e && e.stale) logEvent("journal-skipped", name, "nothing was written: " + e.message); // the next scan sees the new text
        else { verdicts.set(journalKey(n), { kind: "journal-failed", t: now() }); logEvent("journal-failed", name, e.message); }
      }
      return true;
    }
    return false;
  }

  function noteWritten(rels) {
    const includeFolders = effectiveIncludeFolders(cfg, store, indexNote);
    for (const rel of rels || []) {
      const n = store.resolve(rel);
      // The size alone here (this runs inside a write): the journal step looks closer once it is quiet.
      const journal = journalOn(n, includeFolders) && engine.estimateTokens(n.size || 0) > cfg.thresholdTokens;
      if (!journal && !candidate(n, includeFolders)) { pending.delete(rel); continue; }
      pending.set(n.rel, now());
    }
  }

  /**
   * 0.7.13: a part split before 0.7.13 was left saying only "this was split": nothing in it named
   * the new parts. The event log does (note → part slugs, 90 days), so the periodic scan adds the
   * missing "Split into:" line, without AI: one line added, nothing removed, only when the note is
   * still a part, names none of those notes, has been quiet for `idleMinutes`, and each note named
   * exists as a part of the same hub. Done once per split (a line the owner removes stays removed).
   */
  async function repairDeadEnds() {
    const includeFolders = effectiveIncludeFolders(cfg, store, indexNote);
    for (const e of events.events().filter((x) => x.kind === "split")) {
      const key = verdicts.key("split-pointer", String(e.t), e.note);
      if (verdicts.get(key)) continue;
      const m = /^\d+ part\(s\): (.+)$/.exec(e.detail);
      let n = store.resolve(e.note);
      if (!m || !n || !inScope(n, includeFolders)) continue;
      if (store.refreshNote && store.refreshNote(n.rel)) n = store.resolve(e.note);
      const parent = parentOf(n);
      if (!parent || (n.slug || n.base) !== e.note) continue;
      if (cfg.idleMinutes > 0 && now() - (n.mtimeMs || 0) < cfg.idleMinutes * 60000) continue;
      // The log cuts a long detail at 500 characters: its last slug may be half of one, so it is dropped.
      const slugs = m[1].split(", ").slice(0, e.detail.length >= 500 ? -1 : undefined).filter((s) => { const p = store.resolve(s); return p && p.rel !== n.rel && (p.slug || p.base) === s && (parentOf(p) || {}).rel === parent.rel; });
      if (!slugs.length) continue;
      const body = engine.splitFM(n.raw).body || "";
      if (!slugs.some((s) => body.toLowerCase().includes("[[" + s.toLowerCase()))) {
        if (!n.raw.endsWith(body) || engine.unclosedReason(body)) continue; // the line could be hidden: the next scan looks again
        const after = n.raw.slice(0, n.raw.length - body.length) + engine.withSplitPointer(body, slugs); // one line added, nothing else touched
        try { await journalFor({ store, writer }).commit({ op: "split-pointer", note: e.note, steps: [{ rel: n.rel, before: n.raw, after }] }); }
        catch (err) { logEvent("pointer-failed", e.note, err.message); continue; }
        logEvent("pointer-added", e.note, slugs.join(", "));
      }
      verdicts.set(key, { kind: "split-pointer", t: now() });
    }
  }

  /**
   * 0.5.4 bug fix: a note the periodic scan finds waits `idleMinutes` from its own file mtime
   * (the note's real last-edit time), same as a write-triggered one waits from "since our own
   * write" — a note last touched long before this server even started (the common case for most
   * of an established KB on every restart) is correctly already idle and eligible at once; one
   * genuinely edited minutes ago is not, however long ago the scan itself ran.  A note that is
   * BOTH already queued (a recent write) AND re-seen by this scan keeps whichever of the two
   * signals is MORE RECENT (`Math.max`): a write still in flight must never look idle just
   * because the scan also noticed it, and vice versa.
   */
  async function runScan() {
    lastScanAt = now();
    scanId++;
    await journalFor({ store, writer }).retry(); // 0.7.13: a change left unsettled does not wait for a restart
    await repairDeadEnds();
    const includeFolders = effectiveIncludeFolders(cfg, store, indexNote);
    let added = 0;
    for (const n of store.notes()) {
      if (added >= cfg.maxSplitsPerScan) break;
      if (engine.estimateTokens(n.size || 0) <= cfg.thresholdTokens) continue; // the journal step has the same limit
      const journal = journalPlan(n, includeFolders);
      if (!journal && splitBlockOf(n, includeFolders)) continue;
      const known = journal ? null : knownOutcome(n);
      if (known) { bumpStuck(n, known.kind + ": " + known.reason); continue; } // 0.7.1: decided already, same content
      const mtimeSince = n.mtimeMs || now();
      if (pending.has(n.rel)) { pending.set(n.rel, Math.max(pending.get(n.rel), mtimeSince)); continue; }
      pending.set(n.rel, mtimeSince);
      added++;
    }
    for (const [k, v] of [...failStreak]) {
      const n = store.resolve(k);
      if (!n || verdicts.sha1(n.raw) !== v.hash || engine.estimateTokens(n.size || 0) <= cfg.thresholdTokens) failStreak.delete(k);
    }
  }

  async function attempt(rel) {
    // "Idle" is measured against OUR OWN clock (`now()`, injectable) FROM the moment `pending`
    // last recorded for this note — which noteWritten() sets to "now" (our own write clock) and
    // runScan() sets to the note's real file mtime, Math.max'd with any existing entry (see that
    // function's own doc above): a note edited twice in quick succession always waits the full
    // idle window from its LAST edit, not its first; one the scan found quietly sitting there for
    // days is correctly already idle, however recently the scan itself happened to run.
    const since = pending.get(rel);
    let n = store.resolve(rel);
    const includeFolders = effectiveIncludeFolders(cfg, store, indexNote);
    if (!candidate(n, includeFolders)) { pending.delete(rel); return; }
    if (engine.estimateTokens(n.size || 0) <= cfg.thresholdTokens) { pending.delete(rel); return; }
    if (splitBlockOf(n, includeFolders)) { pending.delete(rel); return; } // 0.7.13: no answer could be applied: not asked; the status line says why
    // 0.5.6 bug fix: the age must never go negative (a fast clock/filesystem can put `since` a
    // fraction of a ms after `now()`), and idleMinutes <= 0 means "always idle" outright.
    const age = Math.max(0, now() - (since || 0));
    if (cfg.idleMinutes > 0 && age < cfg.idleMinutes * 60000) return; // still being worked on: try later
    if (!cfg.provider) return; // inert without a provider (logged once at start())

    // 0.7.1: decided already for this exact content (cannot split / write error): never ask again.
    const known = knownOutcome(n);
    if (known) { pending.delete(rel); bumpStuck(n, known.kind + ": " + known.reason); return; }
    // 0.7.13: an earlier change to this note is not settled yet: no AI call, the next scan looks again.
    const parent = parentOf(n);
    if (journalFor({ store, writer }).blocked([n.rel, parent && parent.rel])) { pending.delete(rel); return; }
    // 0.7.1: the new part files must be able to exist at all — checked BEFORE spending an AI call.
    const root = rootOf(n);
    try {
      const probeRel = (n.dir ? n.dir + "/" : "") + "x".repeat(engine.MAX_SLUG_LEN + 8) + ".md";
      const t = await writer.target(probeRel);
      if (Buffer.byteLength(t.abs) > MAX_PATH_BYTES) { pending.delete(rel); recordOutcome(n, "cannot-split", "the folder path is too long for new part files"); return; }
    } catch (e) { pending.delete(rel); recordOutcome(n, "write-error", e.message); return; }

    let result = null, lastErrors = null, aiFailure = null;
    for (let attemptN = 0; attemptN < 2; attemptN++) {
      const prompt = buildPrompt(n, cfg, { retryErrors: attemptN ? lastErrors : null, pins: anchorsTo(store, n) });
      let ai;
      try { ai = await runAi(prompt); } catch (e) { ai = { ok: false, error: e.message }; }
      if (!ai || !ai.ok) {
        const errMsg = (ai && ai.error) || "the AI provider failed";
        // 0.5.4 bug fix: a bad credential is never fixed by a retry with error feedback (that is
        // for a malformed JSON plan, not an auth failure) — stop THIS attempt at once, and every
        // other candidate still queued in this (and every future) scan, rather than hammer the
        // provider with the same doomed call once per note.
        if (aiProvider.isAuthError(errMsg)) {
          lastError = { t: now(), message: errMsg.slice(0, 300) };
          logEvent("auth-error", n.slug || n.base, errMsg);
          return;
        }
        // 0.7.11: a usage limit stops EVERY attempt until its reset time; the note stays queued, untouched.
        const cause = failureCause.classify(errMsg, now());
        if (cause.kind === "limit") {
          limit = { until: cause.until, cause };
          logEvent("split-paused", n.slug || n.base, cause.plain + " Waiting until " + new Date(cause.until).toISOString().slice(0, 16).replace("T", " ") + " UTC.");
          return;
        }
        aiFailure = errMsg;
        lastErrors = [errMsg]; continue;
      }
      aiFailure = null; // the AI answered: from here on only its plan can fail
      let plan;
      try { plan = resolveSectionRefs(parsePlan(ai.text), n.raw); } catch (e) { lastErrors = [e.message]; continue; }
      // 0.7.1: one part (or none) is not a split: retrying cannot fix a note with nothing to divide.
      if (!plan || !Array.isArray(plan.parts) || plan.parts.length < 2) { pending.delete(rel); recordOutcome(n, "cannot-split", "the AI proposed fewer than 2 parts"); return; }
      // Abort if the note changed since it was queued (a write could be in flight): the mtime
      // seen right before this round must still be the one from the queue, AND re-read fresh now.
      store.refreshNote && store.refreshNote(rel);
      const fresh = store.resolve(rel);
      if (!fresh || fresh.mtimeMs !== n.mtimeMs || fresh.raw !== n.raw) { logEvent("split-aborted", n.slug || n.base, "the note changed while the AI was deciding"); pending.delete(rel); return; }
      const common = { store, writer, project, identifier: rel, plan, threshold: cfg.thresholdTokens, now: now(), slugRoot: root, mayWrite: () => !String(blockOf(fresh, includeFolders) || "").startsWith("parent-") };
      const dry = await engine.splitNote({ ...common, dryRun: true });
      if (dry.parentClosed) { logEvent("split-aborted", n.slug || n.base, dry.errors.join("; ")); pending.delete(rel); return; } // closed while the AI was deciding: not its fault
      if (!dry.ok) { lastErrors = dry.errors; result = dry; continue; }
      const srcTokens = engine.estimateTokens(n.raw);
      const big = dry.parts.find((p) => p.tokens > MAX_PART_SHARE * srcTokens);
      if (big) { pending.delete(rel); recordOutcome(n, "cannot-split", "part " + big.slug + " would still hold " + big.tokens + " of the note's " + srcTokens + " tokens (over " + Math.round(MAX_PART_SHARE * 100) + "%)"); return; }
      result = await engine.splitNote(common);
      if (result.ok) break;
      // 0.7.1: a filesystem/write error is not a bad plan: never fed back to the AI, backed off.
      if (result.stale) { lastErrors = result.errors; break; }
      if (result.fsError) { pending.delete(rel); recordOutcome(n, "write-error", result.errors.join("; ")); return; }
      lastErrors = result.errors;
    }
    pending.delete(rel);
    if (!result || !result.ok) {
      const why = lastErrors ? lastErrors.join("; ") : "unknown error";
      // 0.7.11: the AI call itself failed twice (timeout, network, provider error): wait before asking again.
      if (aiFailure && !(result && result.stale)) { recordAiError(n, aiFailure); return; }
      // 0.7.1: the note changed while the split was being written: nothing written, nothing cached;
      // the next scan sees the new text.
      if (result && result.stale) { logEvent("split-skipped", n.slug || n.base, why); return; }
      bumpStuck(n, "split-failed: " + why);
      const st = failStreak.get(rel);
      // 0.7.1: plans refused STUCK_AFTER scans in a row on the same unchanged text: stop asking the
      // AI (cached as cannot-split until the note changes) instead of paying for it every scan.
      // 0.7.13: the count is kept with the verdict, so a restart between two scans does not start it again.
      const prev = verdicts.get(verdictKey(n));
      const count = Math.max(st ? st.count : 1, prev && prev.kind === "refused" ? prev.count + 1 : 1);
      verdicts.set(verdictKey(n), count >= STUCK_AFTER ? { kind: "cannot-split", reason: ("refused " + count + " scans in a row: " + why).slice(0, 300), t: now() } : { kind: "refused", count, t: now() });
      logEvent("split-failed", n.slug || n.base, why);
      return;
    }
    failStreak.delete(rel);
    logEvent("split", n.slug || n.base, `${result.parts.length} part(s): ${result.parts.map((p) => p.slug).join(", ")}`);
  }

  async function tick() {
    if (processing || !pending.size) return;
    // 0.7.13: first, because it needs no AI: neither a bad key, a usage limit nor a missing provider stops it.
    processing = true;
    try { if (await rollOne()) return; } finally { processing = false; }
    if (lastError) return; // a bad credential was already seen: stop hammering it (see attempt())
    if (limit && now() < limit.until) return; // 0.7.11: the provider's usage limit has not reset yet
    if (!cfg.provider) {
      if (!warnedNoProvider) { warnedNoProvider = true; log("memglow auto-split: enabled, but no AI provider is configured — set autoSplit.provider (anthropic, openai-compatible or claude-code); staying inert"); }
      return;
    }
    const d = aiProvider.detect(cfg, { dataDir, env });
    if (!d.available) {
      if (!warnedNoProvider) { warnedNoProvider = true; log(`memglow auto-split: enabled, but the AI provider is not available (${d.reason || "unknown reason"}); staying inert`); }
      return;
    }
    // Oldest-queued first, deterministic.
    const [rel] = [...pending.entries()].sort((a, b) => a[1] - b[1]).map(([r]) => r);
    if (!rel) return;
    processing = true;
    try { await attempt(rel); }
    catch (e) {
      pending.delete(rel);
      const n = store.resolve(rel);
      if (n) recordOutcome(n, "write-error", e.message); else logEvent("split-failed", rel, e.message);
    }
    finally { processing = false; }
  }

  function start() {
    if (started) return;
    started = true;
    tickTimer = setIntervalFn(() => { tick().catch(() => {}); }, TICK_MS);
    if (tickTimer && tickTimer.unref) tickTimer.unref();
    if (cfg.scanHours > 0) {
      const ms = Math.min(cfg.scanHours * 3600000, MAX_TIMEOUT_MS);
      runScan().catch(() => {});
      scanTimer = setIntervalFn(() => { runScan().catch(() => {}); }, ms);
      if (scanTimer && scanTimer.unref) scanTimer.unref();
    }
  }
  function stop() {
    started = false;
    if (tickTimer) clearIntervalFn(tickTimer);
    if (scanTimer) clearIntervalFn(scanTimer);
    tickTimer = scanTimer = null;
    events.flush();
  }

  return { start, stop, noteWritten, tick, runScan, recentEvents: (since) => events.events(since), pendingCount: () => pending.size, status: () => status(pending.size), inert: false };
}

module.exports = {
  resolveSectionRefs, createAutoSplitWorker, autoSplitSettings, buildPrompt, parsePlan, outline,
  splitBlock, cutBlock, underArchive, underExcluded, sanitizeExcludeFolders, DEFAULT_EXCLUDE_FOLDERS,
  sanitizeIncludeFolders, underIncluded, defaultIncludeFolders, effectiveIncludeFolders,
  DEFAULTS, SYSTEM, TARGET_PART_SHARE,
};
