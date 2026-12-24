#!/usr/bin/env node
"use strict";
/**
 * memglow memory server (preview, stage 0.4.5.2 — phase A: engine + read tools; phase B: write
 * tools, enabled with --read-write).
 *
 * An MCP memory server over a folder of Markdown notes, tool-compatible with basic-memory
 * (same tool names and arguments, compatible text output), so the clients, hooks and the memglow
 * MCP proxy in front of it keep working unchanged. In-memory index, refreshed on file change;
 * lexical search (no embeddings). Zero dependencies.
 *
 *   memglow-memory-server --root ~/knowledge --listen 127.0.0.1:8000     Streamable HTTP on /mcp
 *   memglow-memory-server --root ~/knowledge --stdio                      newline-delimited stdio
 *   memglow memory-server …                                                same, via the memglow CLI
 *
 * Options: see HELP below. Read-only unless --read-write (or MEMGLOW_MEMORY_READ_WRITE=1) is given;
 * --read-only always wins.
 */
const path = require("path");
const { createStore } = require("../lib/store/store");
const { createTools, SERVER_VERSION, sameFileTwins } = require("./tools");
const { createRpc, INSTRUCTIONS, INSTRUCTIONS_RW } = require("./rpc");
const { createScopes } = require("./scoped");
const { createWriter, ownershipWarning, FSYNC_MODES } = require("./writer");
const defaultsLib = require("../lib/defaults");
const { createHttpServer } = require("./http");
const { createAllInOne } = require("./all-in-one");
const memoryCore = require("../lib/memory-core");
const { createAutoSplitWorker, autoSplitSettings } = require("../lib/auto-split");
const { journalFor } = require("../lib/write-journal");
const { createStructureWorker, structureSettings } = require("../lib/star-audit");
const { createArchiveWorker, archiveSettings } = require("../lib/auto-archive");
const { ignoredDuplicatesNote } = require("../lib/duplicate-candidates");
const { usageBoostSettings } = require("../lib/learned-aliases");
const { archivePenaltySettings } = require("../lib/store/search");
const { isLoopback } = require("../lib/assistant/providers/http");

const HELP = `memglow memory server ${SERVER_VERSION} (preview)

usage:
  memglow-memory-server [--root DIR] [--project main] --listen HOST:PORT    HTTP, endpoint /mcp
  memglow-memory-server [--root DIR] [--project main] --stdio               stdio (default)

options:
  --root DIR      notes folder (default: $MEMGLOW_MEMORY_ROOT, else the current folder)
  --project NAME  project name used in permalinks and outputs (default: main)
  --read-write    enable the write tools (write_note, edit_note, move_note, delete_note).
                  Env MEMGLOW_MEMORY_READ_WRITE=1. Without it the server is read-only.
  --read-only     write tools answer an error (the default; wins over --read-write)
  --file-mode MODE  octal mode for every file written (e.g. 0664; default: an existing file
                  keeps its mode, a new one gets 0660 — group kept from the folder as before)
  --on-write CMD  shell command run after writes (debounced, never blocking a write), in the
                  notes folder, with MEMGLOW_CHANGED_FILES (one path per line) — e.g. a git
                  snapshot script
  --on-write-delay-ms N  quiet time before the on-write command runs (default and minimum 10000)
  --overwrite-default  write_note replaces an existing note when \`overwrite\` is omitted
                  (default: it refuses, like basic-memory)
  --serve-files text|any  read_content serves only text and image files (.md .txt .json .csv
                  .yaml .yml .png .jpg .jpeg .gif .webp .svg .pdf) by default; "any" serves any
                  regular file under the root, as before 0.4.9.1. Env MEMGLOW_MEMORY_SERVE_FILES
  --no-structured-read  read_note's text answer carries the note once (in content), without the
                  FastMCP structuredContent copy of the same text (fewer tokens with clients that
                  pass both on). Env MEMGLOW_MEMORY_STRUCTURED_READ=0
  --lean-answers  fewer tokens per answer (off by default — it changes the shape of answers):
                  every answer is sent once (no structuredContent copy of the text; tools/list then
                  declares no outputSchema for those tools), search_notes drops its "*project*" and
                  "- score:" lines, recent_activity and list_directory drop the internal ids, and
                  build_context answers compact Markdown unless output_format="json" is asked.
                  Env MEMGLOW_MEMORY_LEAN_ANSWERS=1, or "memoryServer": { "leanAnswers": true }
                  in memglow.config.json (MEMGLOW_CONFIG or ~/.memglow only)
  --kebab-filenames  file names of new notes in kebab-case, accents transliterated ("Été à
                  Nimbus" → ete-a-nimbus.md); the title in the frontmatter stays as given
                  (default: the title as is). Env MEMGLOW_MEMORY_KEBAB_FILENAMES=1
  --update-permalinks-on-move  a moved note's permalink follows its new path (default: kept)
  --fsync-mode sync|deferred|none  durability of writes (default: sync). sync: fsync the file
                  and its folder before answering. deferred: answer right after the atomic rename,
                  fsync just after in the background (a power cut inside that window — a second
                  or so, several seconds on a slow btrfs — can lose that write; on btrfs / ext4 defaults the previous version survives, on XFS or
                  ext4 noauto_da_alloc the note can come back empty; safe with a UPS). none: no fsync. Env
                  MEMGLOW_MEMORY_FSYNC, or "memoryServer": { "fsyncMode": … } in memglow.config.json
                  (MEMGLOW_CONFIG or ~/.memglow only, never the current folder)
  --no-fsync      same as --fsync-mode none
  --shutdown-timeout S  on SIGTERM / SIGINT / end of stdin, wait at most S seconds for writes in
                  progress and pending fsyncs (default 25). Keep it under the supervisor's grace
                  period: docker run --stop-timeout 30 / compose stop_grace_period: 30s.
                  Env MEMGLOW_MEMORY_SHUTDOWN_TIMEOUT
  --poll-ms N     fallback periodic rescan, in ms (default 3000; 0 = file watching only)
  --no-watch      do not watch the note folders (periodic rescan only). Not needed any more for a
                  .git snapshot folder: since 0.4.10.4 only the note folders themselves are
                  watched, non-recursively (never .git, .trash, @eaDir, node_modules, dot-folders)
  --allow-origin O  accept browser requests from this Origin (repeatable or comma-separated;
                  default: none — any request carrying an Origin header is refused, requests
                  without one, as MCP clients send them, are accepted). Env MEMGLOW_MEMORY_ALLOW_ORIGIN
  --token T       require "Authorization: Bearer T" on every HTTP request (GET /healthz excepted).
                  Env MEMGLOW_MEMORY_TOKEN (preferred: keeps it out of the process list).
                  Without one, a warning at start when --listen is not this computer (even --quiet)
  --tokens-file F more named tokens, as SHA-256 fingerprints in a private JSON file (chmod 600):
                  full ones (to rotate --token) and limited ones (read only, chosen tools and
                  folders). Read again when it changes. Env MEMGLOW_MEMORY_TOKENS_FILE.
                  See memory-server/tokens.js; "node memory-server/tokens.js check F NOTES_DIR" verifies it
  --levers        all-in-one mode: apply the memglow MCP proxy's levers, memory rules and
                  activity reporting in this process (no separate memglow-mcp-proxy needed).
                  Env MEMGLOW_MEMORY_LEVERS=1. Lever switches: MEMGLOW_PROXY_* / memglow.config.json
                  "proxy", as for the proxy; data in MEMGLOW_DATA_DIR
  --name NAME     with --levers: the server name the levers and activity reports use
                  (default: memglow-memory)
  --source S      with --levers: the activity source label (default: mcp)
  --index NOTE[,NOTE…]  the memory's index note, tried in order (default: MEMORY,index — the
                  same default as lib/config.js's indexNote). Used by memory_core /
                  memory_index_level only. Env MEMGLOW_MEMORY_INDEX
  --quiet         no log on stderr

memory_core / memory_index_level (always-loaded cost: per-project core loading) also read, when
present: a "coreMap" key of memglow.config.json (MEMGLOW_CONFIG or ~/.memglow only, never a
./memglow.config.json inside the notes folder — same trust boundary as everywhere else), or
MEMGLOW_MEMORY_CORE_MAP (a JSON object string, for tests/overrides); and, for the "most-read"
fallback only, MEMGLOW_DATA_DIR (memglow's own accounting file, optional, best effort).
`;

function parseArgs(argv, env = process.env) {
  const o = { root: env.MEMGLOW_MEMORY_ROOT || "", project: env.MEMGLOW_MEMORY_PROJECT || "main", listen: "", stdio: false, readOnly: true, pollMs: 3000, watch: true, quiet: false,
    readWrite: /^(1|true|yes|on)$/i.test(String(env.MEMGLOW_MEMORY_READ_WRITE || "")), forceReadOnly: false, fileMode: null, onWrite: env.MEMGLOW_MEMORY_ON_WRITE || "", onWriteDelayMs: 10000,
    overwriteDefault: false, kebabFilenames: /^(1|true|yes|on)$/i.test(String(env.MEMGLOW_MEMORY_KEBAB_FILENAMES || "")), updatePermalinksOnMove: false, fsync: true,
    allowOrigins: String(env.MEMGLOW_MEMORY_ALLOW_ORIGIN || "").split(",").map((x) => x.trim()).filter(Boolean), token: env.MEMGLOW_MEMORY_TOKEN || "", tokensFile: env.MEMGLOW_MEMORY_TOKENS_FILE || "",
    levers: /^(1|true|yes|on)$/i.test(String(env.MEMGLOW_MEMORY_LEVERS || "")), name: "", source: "mcp",
    serveFiles: String(env.MEMGLOW_MEMORY_SERVE_FILES || "").toLowerCase() === "any" ? "any" : "text",
    structuredRead: !/^(0|false|no|off)$/i.test(String(env.MEMGLOW_MEMORY_STRUCTURED_READ || "")),
    leanAnswers: null, // null = not said on the command line: env, then the config file (resolveLeanAnswers)
    indexNote: String(env.MEMGLOW_MEMORY_INDEX || "").split(",").map((s) => s.trim()).filter(Boolean),
    shutdownTimeoutMs: Math.max(0, Number(env.MEMGLOW_MEMORY_SHUTDOWN_TIMEOUT) || 25) * 1000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--root") o.root = argv[++i] || "";
    else if (a.startsWith("--root=")) o.root = a.slice(7);
    else if (a === "--project") o.project = argv[++i] || "main";
    else if (a.startsWith("--project=")) o.project = a.slice(10);
    else if (a === "--listen") o.listen = argv[++i] || "";
    else if (a.startsWith("--listen=")) o.listen = a.slice(9);
    else if (a === "--stdio") o.stdio = true;
    else if (a === "--read-only") o.forceReadOnly = true;
    else if (a === "--read-write") o.readWrite = true;
    else if (a === "--file-mode") o.fileMode = argv[++i] || "";
    else if (a.startsWith("--file-mode=")) o.fileMode = a.slice(12);
    else if (a === "--on-write") o.onWrite = argv[++i] || "";
    else if (a.startsWith("--on-write=")) o.onWrite = a.slice(11);
    else if (a === "--on-write-delay-ms") o.onWriteDelayMs = Math.max(10000, Number(argv[++i]) || 0);
    else if (a === "--overwrite-default") o.overwriteDefault = true;
    else if (a === "--kebab-filenames") o.kebabFilenames = true;
    else if (a === "--no-fsync") { o.fsync = false; o.fsyncMode = "none"; }
    else if (a === "--fsync-mode" || a.startsWith("--fsync-mode=")) {
      const v = String(a === "--fsync-mode" ? argv[++i] || "" : a.slice(13)).toLowerCase();
      if (FSYNC_MODES.includes(v)) o.fsyncMode = v; else o.badFsyncMode = v;
    }
    else if (a === "--update-permalinks-on-move") o.updatePermalinksOnMove = true;
    else if (a === "--poll-ms") o.pollMs = Math.max(0, Number(argv[++i]) || 0);
    else if (a === "--no-watch") o.watch = false;
    else if (a === "--no-structured-read") o.structuredRead = false;
    else if (a === "--lean-answers") o.leanAnswers = true;
    else if (a === "--no-lean-answers") o.leanAnswers = false;
    else if (a === "--shutdown-timeout" || a.startsWith("--shutdown-timeout=")) {
      const v = Number(a === "--shutdown-timeout" ? argv[++i] : a.slice(19));
      if (Number.isFinite(v) && v >= 0) o.shutdownTimeoutMs = v * 1000; else o.badShutdown = true;
    }
    else if (a === "--serve-files" || a.startsWith("--serve-files=")) {
      const v = String(a === "--serve-files" ? argv[++i] || "" : a.slice(14)).toLowerCase();
      if (v === "any" || v === "text") o.serveFiles = v; else o.badServeFiles = v;
    }
    else if (a === "--allow-origin") o.allowOrigins.push(...String(argv[++i] || "").split(",").map((x) => x.trim()).filter(Boolean));
    else if (a === "--token") o.token = argv[++i] || "";
    else if (a === "--tokens-file") o.tokensFile = argv[++i] || "";
    else if (a.startsWith("--tokens-file=")) o.tokensFile = a.slice(14);
    else if (a === "--levers") o.levers = true;
    else if (a === "--name") o.name = argv[++i] || "";
    else if (a.startsWith("--name=")) o.name = a.slice(7);
    else if (a === "--source") o.source = argv[++i] || "mcp";
    else if (a.startsWith("--source=")) o.source = a.slice(9);
    else if (a === "--index") o.indexNote = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (a.startsWith("--index=")) o.indexNote = a.slice(8).split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--quiet" || a === "-q") o.quiet = true;
    else if (a === "-h" || a === "--help") o.help = true;
    else o.unknown = (o.unknown || []).concat(a);
  }
  if (!o.root) o.root = process.cwd();
  o.readOnly = o.forceReadOnly || !o.readWrite;
  if (o.fileMode != null) {
    const m = /^0?o?([0-7]{3,4})$/.exec(String(o.fileMode).trim());
    if (m) o.fileMode = parseInt(m[1], 8);
    else o.badFileMode = String(o.fileMode);
  }
  return o;
}

/**
 * Builds store + (writer) + tools + rpc for a root (used by the CLI and by tests). Writes are
 * enabled only with readOnly: false. `writerHooks` (tests): fault injection in the writer.
 * `allInOne` (0.4.8.1, --levers): false/undefined = the plain server, exactly as before; true or
 * { env, name, source, onReport, levers, rules } = the proxy's levers, rules and activity
 * reporting applied in process (memory-server/all-in-one.js) — then `rpc` is that wrapped
 * dispatcher and `rawRpc` the server's own.
 * `deferStart` (0.4.10.2, the CLI): return at once and load the notes folder and build the
 * search index in setImmediate chunks (`ready` resolves when done); a request arriving before
 * that waits for it (never fails, never sees a half-loaded folder). Without it everything is
 * loaded before this returns, as before (`ready` is already resolved).
 */
/**
 * The fsync mode in effect and where it comes from: --fsync-mode / --no-fsync, else
 * MEMGLOW_MEMORY_FSYNC, else memglow.config.json "memoryServer.fsyncMode" (MEMGLOW_CONFIG or
 * ~/.memglow/memglow.config.json — never a ./memglow.config.json in the current folder, the
 * 0.4.7.6 trust boundary), else "sync". → { mode, source, warning? }
 */
function resolveFsyncMode(o, env = process.env) {
  if (o.fsyncMode) return { mode: o.fsyncMode, source: o.fsync === false && o.fsyncMode === "none" ? "--no-fsync" : "--fsync-mode" };
  const e = String(env.MEMGLOW_MEMORY_FSYNC || "").trim().toLowerCase();
  if (e) {
    if (FSYNC_MODES.includes(e)) return { mode: e, source: "MEMGLOW_MEMORY_FSYNC" };
    return { mode: "sync", source: "default", warning: `memglow memory server: ignoring MEMGLOW_MEMORY_FSYNC="${e.slice(0, 40)}" (expected sync, deferred or none)` };
  }
  let cfg = {};
  try { cfg = defaultsLib.resolveConfigFiles({ env, allowCwd: false }).config || {}; } catch { cfg = {}; }
  const ms = cfg && typeof cfg.memoryServer === "object" && cfg.memoryServer ? cfg.memoryServer : {};
  const c = typeof ms.fsyncMode === "string" ? ms.fsyncMode.trim().toLowerCase() : "";
  if (c && FSYNC_MODES.includes(c)) return { mode: c, source: "memglow.config.json" };
  return { mode: "sync", source: "default" };
}

/**
 * core-perf — lean answers on or off: --lean-answers / --no-lean-answers, else
 * MEMGLOW_MEMORY_LEAN_ANSWERS, else memglow.config.json "memoryServer.leanAnswers" (MEMGLOW_CONFIG
 * or ~/.memglow only — same trust boundary as the fsync mode), else off.
 */
function resolveLeanAnswers(o, env = process.env) {
  if (typeof o.leanAnswers === "boolean") return o.leanAnswers;
  const e = String(env.MEMGLOW_MEMORY_LEAN_ANSWERS || "").trim();
  if (/^(1|true|yes|on)$/i.test(e)) return true;
  if (/^(0|false|no|off)$/i.test(e)) return false;
  let cfg = {};
  try { cfg = defaultsLib.resolveConfigFiles({ env, allowCwd: false }).config || {}; } catch { cfg = {}; }
  const ms = cfg && typeof cfg.memoryServer === "object" && cfg.memoryServer ? cfg.memoryServer : {};
  return ms.leanAnswers === true;
}

/**
 * 0.5.4: the auto-split worker's own settings — "autoSplit" top-level key of memglow.config.json,
 * allowCwd: false (same restricted trust boundary as every other memory-server setting: a notes
 * folder that is itself an untrusted, cloned repository must never be able to turn this on, point
 * it at an attacker's AI endpoint, or read an env var — only an explicit MEMGLOW_CONFIG or
 * ~/.memglow/memglow.config.json, owned by the person running memglow, plus real env vars, apply).
 */
function resolveAutoSplit(env = process.env) {
  let cfg = {};
  try { cfg = defaultsLib.resolveConfigFiles({ env, allowCwd: false }).config || {}; } catch { cfg = {}; }
  const raw = cfg && typeof cfg.autoSplit === "object" ? cfg.autoSplit : {};
  return autoSplitSettings(raw, env);
}

/** Same trust boundary as resolveAutoSplit() above — "structure" top-level key, under "maintenance"
 * too (maintenance.structure) for a caller that nests it there, env wins either way. */
function resolveStructure(env = process.env) {
  let cfg = {};
  try { cfg = defaultsLib.resolveConfigFiles({ env, allowCwd: false }).config || {}; } catch { cfg = {}; }
  const raw = (cfg.maintenance && typeof cfg.maintenance === "object" && cfg.maintenance.structure) || cfg.structure || {};
  return structureSettings(raw, env);
}

/** Same trust boundary — "maintenance.archive" top-level key. */
function resolveArchive(env = process.env) {
  let cfg = {};
  try { cfg = defaultsLib.resolveConfigFiles({ env, allowCwd: false }).config || {}; } catch { cfg = {}; }
  const raw = (cfg.maintenance && typeof cfg.maintenance === "object" && cfg.maintenance.archive) || {};
  return archiveSettings(raw, env);
}

/** 0.6.0: the AI duplicates worker is gone; its old config / env are accepted and ignored (one log line). */
function resolveDuplicates(env = process.env, log = () => {}) {
  let cfg = {};
  try { cfg = defaultsLib.resolveConfigFiles({ env, allowCwd: false }).config || {}; } catch { cfg = {}; }
  const raw = (cfg.maintenance && typeof cfg.maintenance === "object" && cfg.maintenance.duplicates) || {};
  const note = ignoredDuplicatesNote(raw, env);
  if (note) { try { log(note); } catch { /* ignore */ } }
  return null;
}

/** Same trust boundary — "search.usageBoost" top-level key (E — usage-aware search). */
function resolveSearchUsage(env = process.env) {
  let cfg = {};
  try { cfg = defaultsLib.resolveConfigFiles({ env, allowCwd: false }).config || {}; } catch { cfg = {}; }
  const raw = (cfg.search && typeof cfg.search === "object" && cfg.search.usageBoost) || {};
  return usageBoostSettings(raw, env);
}

/** Same trust boundary — "search.archivePenalty" top-level key (0.5.9 — archive ranking penalty). */
function resolveSearchArchivePenalty(env = process.env) {
  let cfg = {};
  try { cfg = defaultsLib.resolveConfigFiles({ env, allowCwd: false }).config || {}; } catch { cfg = {}; }
  const raw = (cfg.search && typeof cfg.search === "object" && cfg.search) || {};
  return archivePenaltySettings(raw, env);
}

function createMemoryServer({ root, project = "main", readOnly = true, pollMs = 3000, watch = true, maxFileBytes, log = () => {},
  fsync = true, fsyncMode = null, cleanupTempsMinAgeMs = 60000, fileMode = null, serveFiles = "text", structuredRead = true, leanAnswers = false, onWrite = "", onWriteDelayMs = 10000, overwriteDefault = false, kebabFilenames = false, updatePermalinksOnMove = false, writerHooks = {}, chownToParent, allInOne, deferStart = false,
  coreMap = {}, dataDir = null, indexNote = ["MEMORY", "index"], autoSplit = null, structure = null, archive = null, duplicates = null, searchUsage = null, archivePenalty, searchWordsFile = true }) {
  // Engine loop, round 6: the words of the notes, kept in the data folder between two starts
  // (lib/store/search.js). No data folder, or MEMGLOW_SEARCH_WORDS_FILE=0: the start-up of before.
  const wordsFile = dataDir && searchWordsFile ? path.join(dataDir, "search-words.bin") : null;
  let wordsState = null; // { read, hits, misses, refused, written } of this start, once the index is ready
  let tools = null, warmTimer = null, isReady = !deferStart, closed = false;
  // health loop: one turn of the event loop — requests that are waiting get their answer between
  // two long synchronous steps of a deferred start, instead of after all of them.
  const turn = () => new Promise((ok) => setImmediate(ok));
  // The search index is rebuilt lazily by the next search anyway; warming it after a change is
  // coalesced (a burst of writes costs one rebuild, not one per write).
  const onChange = () => {
    // Not during a deferred start: warmAsync builds the index in chunks (0.4.10.6b).
    if (!tools || warmTimer || (deferStart && !isReady)) return;
    warmTimer = setImmediate(() => { warmTimer = null; try { tools.warm(); } catch { /* next search rebuilds */ } });
  };
  const store = createStore({ root, project, pollMs, watch, log, ...(maxFileBytes ? { maxFileBytes } : {}), onChange });
  // 0.5.4: the auto-split worker (lib/auto-split.js) is built before the writer (it needs one),
  // and the writer needs the worker's noteWritten() (it needs the other) — a late-bound callback
  // breaks the cycle; `autoSplitWorker` is only ever read AFTER createAutoSplitWorker() below runs.
  let autoSplitWorker = null;
  const onWrote = readOnly ? null : (rels) => { if (autoSplitWorker) autoSplitWorker.noteWritten(rels); };
  const writer = readOnly ? null : createWriter({ store, fsync, fsyncMode, fileMode, onWrite, onWriteDelayMs, log, hooks: writerHooks, onWrote, ...(maxFileBytes ? { maxFileBytes } : {}), ...(chownToParent != null ? { chownToParent } : {}) });
  // 0.7.1: the write journal of automatic maintenance (lib/write-journal.js) — made here, with the
  // data folder, before the workers (they and splitNote() pick up this same one by its writer).
  const journal = writer ? journalFor({ store, writer, dataDir, log }) : null;
  let recovery = Promise.resolve([]);
  autoSplitWorker = createAutoSplitWorker({ store, writer, project, config: autoSplit || {}, dataDir, log, indexNote });
  const structureWorker = createStructureWorker({ store, writer, config: structure || {}, dataDir, log, indexNote });
  // 0.5.5 (A, B — PRUNE STALE → ARCHIVE, DUPLICATES): same shape as the two workers above —
  // OFF by default, inert without `writer`/`store`, started/stopped alongside them.
  const archiveWorker = createArchiveWorker({ store, writer, config: archive || {}, dataDir, log, indexNote });
  const startupChecks = () => {
    if (!writer) return;
    try { const w = ownershipWarning(require("fs").statSync(root)); if (w) log(w); } catch { /* no root: nothing to warn about */ }
    writer.cleanupTemps(cleanupTempsMinAgeMs);
    // 0.7.1: a maintenance change a crash interrupted is completed or undone now — queued in the
    // writer before any request's write, and before the workers start (below).
    if (journal) recovery = journal.recover().catch((e) => { log(`memglow memory server: write-journal recovery failed: ${e.message}`); return []; });
    const twins = sameFileTwins(store.notes());
    const col = store.collisions();
    if (twins.length || col.length) log(`memglow memory server: ${twins.length + col.length} note(s) present under several paths or permalinks (an interrupted move?) — see basic_memory_diagnostics`);
  };
  tools = createTools({ store, project, readOnly, writer, serveFiles, structuredRead, leanAnswers, log, coreMap, dataDir, indexNote, writeOptions: { overwriteDefault, kebabFilenames, updatePermalinksOnMove }, autoSplit: autoSplitWorker, structure: structureWorker, archive: archiveWorker, journal, searchUsage, archivePenalty });
  let ready;
  if (!deferStart) {
    store.start();
    startupChecks();
    tools.warm();
    ready = Promise.resolve();
  } else {
    ready = store.startAsync()
      .then(() => { try { startupChecks(); } catch { /* best effort */ } })
      .then(() => tools.engine.warmAsync({ wordsFile, log, onWords: (st) => { wordsState = st; } }))
      .then(turn)
      // 0.4.10.3: the levers' note index (fed from the store) built now, not by the first request.
      .then(() => { try { if (aio && aio.lv && aio.lv.index) aio.lv.index.allNotes(); } catch { /* lazily then */ } })
      .catch(() => { /* a request still gets the plain scan / a lazy index */ })
      .then(() => { isReady = true; });
  }
  // health loop: with a deferred start, each worker's first scan begins in a turn of its own —
  // the requests that waited for `ready` are answered first (the three scans used to run in the
  // very turn that made the server ready: 3 s without an answer on a 2-core NAS).
  const startWorker = (w) => { if (closed) return; try { w.start(); } catch { /* inert is the safe default */ } };
  if (!deferStart) ready.then(() => recovery).then(() => { startWorker(autoSplitWorker); startWorker(structureWorker); startWorker(archiveWorker); });
  else ready.then(() => recovery).then(turn).then(() => startWorker(autoSplitWorker)).then(turn).then(() => startWorker(structureWorker)).then(turn).then(() => startWorker(archiveWorker));
  // Limited tokens (memory-server/tokens.js, scoped.js): their requests never reach the levers.
  const scoped = createScopes({ store, tools, structuredRead, leanAnswers, indexNote, log });
  const scopes = { handleAny: (entry, m, ctx) => (isReady ? scoped.handleAny(entry, m, ctx) : ready.then(() => scoped.handleAny(entry, m, ctx))) };
  const rawRpc = createRpc({ tools, instructions: readOnly ? INSTRUCTIONS : INSTRUCTIONS_RW });
  const aio = allInOne ? createAllInOne({ rpc: rawRpc, root, log, store, ...(allInOne === true ? {} : allInOne) }) : null;
  const inner = aio ? aio.rpc : rawRpc;
  // Until the folder is loaded and indexed, a request waits for it (deferStart only).
  const rpc = deferStart ? {
    serverInfo: inner.serverInfo,
    handle: (m, ctx) => (isReady ? inner.handle(m, ctx) : ready.then(() => inner.handle(m, ctx))),
    handleAny: (m, ctx) => (isReady ? inner.handleAny(m, ctx) : ready.then(() => inner.handleAny(m, ctx))),
  } : inner;
  return {
    store, tools, rpc, rawRpc, scopes, aio, writer, journal, recovery: () => recovery, ready, isReady: () => isReady, searchWords: () => wordsState, autoSplit: autoSplitWorker, structure: structureWorker, archive: archiveWorker,
    close: () => { closed = true; if (warmTimer) { clearImmediate(warmTimer); warmTimer = null; } autoSplitWorker.stop(); structureWorker.stop(); archiveWorker.stop(); if (journal) journal.flush(); store.stop(); if (writer) writer.flushHook(); if (aio) aio.close(); },
  };
}

function runStdio(rpc, input = process.stdin, output = process.stdout, onEnd = () => process.exit(0), ready = null) {
  let buf = "";
  let pending = 0, ended = false;
  // 0.4.10.2: until the notes folder is loaded (`ready`), lines are only buffered — then handled
  // in arrival order, so the answers keep the order they always had.
  let isReady = !ready;
  const finish = () => { if (isReady && ended && !pending) output.write("", () => onEnd()); };
  input.setEncoding("utf8");
  if (ready) ready.then(() => { isReady = true; onData(""); finish(); }, () => { isReady = true; onData(""); finish(); });
  input.on("data", (chunk) => onData(chunk));
  function onData(chunk) {
    buf += chunk;
    if (!isReady) return;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); }
      catch { output.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n"); continue; }
      let out;
      try { out = rpc.handleAny(msg, {}); } catch (e) { out = { jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal error: " + e.message } }; }
      const emit = (o) => { if (o == null || (Array.isArray(o) && !o.length)) return; output.write(JSON.stringify(o) + "\n"); };
      if (out && typeof out.then === "function") {
        // A write: answered when done (JSON-RPC ids let the client match answers to requests).
        pending++;
        out.then(emit, (e) => emit({ jsonrpc: "2.0", id: msg && msg.id !== undefined ? msg.id : null, error: { code: -32603, message: "Internal error: " + (e && e.message) } }))
          .finally(() => { pending--; finish(); });
        continue;
      }
      emit(out);
    }
    if (buf.length > 20 * 1024 * 1024) buf = "";
  }
  // Exit only once every answer (pending writes included) has been written and flushed: a write's
  // callback runs after the data is handed to the OS, in order, so the empty write's callback
  // comes after all of them.
  input.on("end", () => { ended = true; finish(); });
  input.resume();
}

/**
 * The notes folder at start-up → { created, message, error }. A missing folder is created when the
 * server may write (never otherwise: a read-only server writes nothing, not even a folder), and
 * said in one line. A path that is a file, or a folder that cannot be created, is an error.
 * Before 0.7.6 a missing folder started "0 notes indexed" and every write then failed with
 * "Path is not allowed: it resolves outside the project".
 */
function ensureRoot(root, readOnly, home = require("os").homedir()) {
  const fs = require("fs");
  let st = null;
  try { st = fs.statSync(root); } catch { st = null; }
  if (st && st.isDirectory()) return { created: false };
  if (st) return { created: false, error: `--root ${root} is a file, not a folder of notes` };
  if (readOnly) return { created: false, message: `WARNING: the notes folder ${root} does not exist, there is nothing to read. Check --root, or start with --read-write to have it created.` };
  // 0.7.6 review: only the last folder of a path under the home folder is created. A typo in a
  // path elsewhere (a mounted volume, a NAS share: "/srv/docker/knowlege") must not quietly
  // start an empty memory beside the real one, nor build a tree of folders.
  const parent = path.dirname(root);
  let parentOk = false;
  try { parentOk = fs.statSync(parent).isDirectory(); } catch { parentOk = false; }
  const rel = home ? path.relative(path.resolve(home), root) : "";
  const underHome = !!home && !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  if (!underHome || !parentOk) return { created: false, message: `WARNING: the notes folder ${root} does not exist, and it is not created (${underHome ? "its parent folder does not exist either" : "it is outside your home folder"}): check --root, or create the folder first.` };
  try { fs.mkdirSync(root); }
  catch (e) { return { created: false, error: `the notes folder ${root} does not exist and cannot be created (${e.code || e.message})` }; }
  return { created: true, message: `created the notes folder ${root} (it did not exist)` };
}

function main(argv = process.argv.slice(2), env = process.env) {
  const o = parseArgs(argv, env);
  if (o.help) { process.stdout.write(HELP); return 0; }
  const log = o.quiet ? () => {} : (s) => process.stderr.write(s + "\n");
  // Last line of defence: nothing a client sends may take the server down. Every request path
  // already catches its own errors; anything that still escapes is logged, not fatal.
  process.on("uncaughtException", (e) => { try { process.stderr.write("memglow memory server: unexpected error (kept running): " + (e && e.stack || e) + "\n"); } catch { /* ignore */ } });
  process.on("unhandledRejection", (e) => { try { process.stderr.write("memglow memory server: unhandled rejection (kept running): " + (e && e.stack || e) + "\n"); } catch { /* ignore */ } });
  if (o.unknown) { process.stderr.write(`memglow-memory-server: unknown option(s): ${o.unknown.join(" ")}\n\n${HELP}`); return 2; }
  if (o.badShutdown) { process.stderr.write("memglow-memory-server: bad --shutdown-timeout (expected a number of seconds)\n"); return 2; }
  if (o.badFsyncMode != null) { process.stderr.write(`memglow-memory-server: bad --fsync-mode "${o.badFsyncMode}" (expected sync, deferred or none)\n`); return 2; }
  if (o.badServeFiles != null) { process.stderr.write(`memglow-memory-server: bad --serve-files "${o.badServeFiles}" (expected text or any)\n`); return 2; }
  if (o.badFileMode != null) { process.stderr.write(`memglow-memory-server: bad --file-mode "${o.badFileMode}" (expected an octal mode such as 0664)\n`); return 2; }
  const root = path.resolve(o.root);
  // First run: a notes folder that does not exist yet. With writes on it is created (an empty
  // memory is a fine start); read-only, the server says so instead of indexing nothing in silence.
  const rootState = ensureRoot(root, o.readOnly, env.HOME || require("os").homedir());
  if (rootState.error) { process.stderr.write(`memglow-memory-server: ${rootState.error}\n`); return 1; }
  if (rootState.message) log(`memglow memory server: ${rootState.message}`);
  const t0 = Date.now();
  const fsyncInfo = resolveFsyncMode(o, env);
  // memory_core / memory_index_level (always-loaded cost, per-project core loading): the coreMap
  // config (never a ./memglow.config.json inside the notes folder — same trust boundary as the
  // fsync mode just above) and, best-effort only, memglow's own data folder (top-3 most-read
  // fallback). Neither is required: absent, memory_core just has fewer matching tiers to use.
  const coreMap = memoryCore.readCoreMap(env, root);
  const dataDir = env.MEMGLOW_DATA_DIR ? path.resolve(env.MEMGLOW_DATA_DIR) : null;
  const autoSplit = resolveAutoSplit(env);
  const structure = resolveStructure(env);
  const archive = resolveArchive(env);
  const duplicates = resolveDuplicates(env, log);
  const searchUsage = resolveSearchUsage(env);
  const archivePenalty = resolveSearchArchivePenalty(env);
  // 0.4.10.2: the port opens at once; the notes folder is loaded and indexed in the background
  // (requests meanwhile wait for it, they never fail).
  const srv = createMemoryServer({ root, project: o.project, readOnly: o.readOnly, pollMs: o.pollMs, watch: o.watch, log,
    coreMap, dataDir, indexNote: o.indexNote.length ? o.indexNote : ["MEMORY", "index"], autoSplit, structure, archive, duplicates, searchUsage, archivePenalty,
    searchWordsFile: env.MEMGLOW_SEARCH_WORDS_FILE !== "0",
    fsync: o.fsync, fsyncMode: fsyncInfo.mode, fileMode: o.fileMode, serveFiles: o.serveFiles, structuredRead: o.structuredRead, leanAnswers: resolveLeanAnswers(o, env), onWrite: o.onWrite, onWriteDelayMs: o.onWriteDelayMs, overwriteDefault: o.overwriteDefault, kebabFilenames: o.kebabFilenames, updatePermalinksOnMove: o.updatePermalinksOnMove,
    // 0.5.4: when BOTH --levers and autoSplit are on, sizeWarning's hint (lib/proxy-levers.js)
    // tells the AI memglow will split the note itself, instead of asking it to call split_plan —
    // this env var is the only channel: it must never leak to a standalone MCP proxy in front of
    // an unrelated memory server, which has no such worker.
    allInOne: o.levers ? { env: autoSplit.enabled ? { ...env, MEMGLOW_PROXY_AUTOSPLIT_IDLE_MINUTES: String(autoSplit.idleMinutes) } : env, name: o.name || "memglow-memory", source: o.source } : false, deferStart: true });
  if (fsyncInfo.warning) log(fsyncInfo.warning);
  if (autoSplit.enabled && o.readOnly) log("memglow memory server: autoSplit is enabled in the config but the server is read-only (--read-write is required): staying inert");
  srv.ready.then(() => {
    const st = srv.store.stats();
    log(`memglow memory server ${SERVER_VERSION}: ${st.notes} notes indexed from ${root} in ${Date.now() - t0} ms (project "${o.project}", ${o.readOnly ? "read-only" : "read-write, fsync " + fsyncInfo.mode + (fsyncInfo.source !== "default" ? " (" + fsyncInfo.source + ")" : "")}${st.watching ? ", watching" : ""})`);
    const sw = srv.searchWords();
    if (sw) log(`memglow memory server: search index — the words of ${sw.hits} note(s) read from the words file, ${sw.misses} tokenised`);
    if (srv.aio) {
      const c = srv.aio.lv && srv.aio.lv.config;
      log(`memglow memory server: all-in-one — levers ${c ? "on (notes index: " + (c.memoryDir || "none") + ", data: " + c.dataDir + ")" : "all off"}, memory rules ${srv.aio.rules ? "on" : "off"}, activity channel "memory-server"`);
    }
  });
  // Engine loop, round 6: a stop that comes while the words file is being written (a second or so
  // after the index is ready) waits for it like for a note being written, under the same cap:
  // a short session would otherwise never leave the file its next start reads.
  const wordsWritten = () => { const sw = srv.searchWords(); return sw && sw.written ? sw.written.catch(() => 0) : null; };
  if (o.listen) {
    const m = /^(?:\[?([^\]]*)\]?:)?(\d+)$/.exec(o.listen.trim());
    if (!m) { process.stderr.write(`memglow-memory-server: bad --listen "${o.listen}" (expected HOST:PORT)\n`); return 2; }
    const host = m[1] || "127.0.0.1", port = Number(m[2]);
    const server = createHttpServer({ rpc: srv.rpc, store: srv.store, log, allowOrigins: o.allowOrigins, token: o.token, tokensFile: o.tokensFile ? path.resolve(o.tokensFile) : "", scopes: srv.scopes, readOnly: o.readOnly, fsyncMode: srv.writer ? srv.writer.fsyncMode : null, autoSplit: srv.autoSplit, structure: srv.structure, archive: srv.archive, journal: srv.journal });
    server.once("error", (e) => { process.stderr.write(`memglow-memory-server: cannot listen on ${host}:${port}: ${e.message}\n`); srv.close(); process.exit(1); });
    // Said even with --quiet: whoever reaches the port has every right on the notes.
    if (!o.token && !o.tokensFile && !isLoopback(host)) {
      process.stderr.write(["", `memglow memory server: WARNING: listening on ${host}, beyond this computer, WITHOUT a token.`,
        `Anyone who reaches port ${port} can read ${o.readOnly ? "" : "AND CHANGE "}every note. Set MEMGLOW_MEMORY_TOKEN (for example: openssl rand -hex 32),`,
        "or listen on 127.0.0.1 only.", "", ""].join("\n"));
    }
    server.listen(port, host, () => log(`memglow memory server: listening on http://${host}:${server.address().port}/mcp`));
    // Writes in progress — and, with --fsync-mode deferred, their pending fsyncs — finish first
    // (at most --shutdown-timeout, 25 s by default), so a stop never leaves a half-done edit (an interrupted one would leave the
    // old file anyway: writes are atomic).
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      // 0.4.10.9: the per-client / per-lever savings are written at once, before the wait below
      // (a container stop may not leave the whole --shutdown-timeout).
      if (srv.aio) srv.aio.flush();
      server.close();
      const idle = Promise.all([srv.writer ? srv.writer.idle() : null, wordsWritten()]);
      const cap = new Promise((ok) => { const t = setTimeout(ok, o.shutdownTimeoutMs); if (t.unref) t.unref(); });
      Promise.race([idle, cap]).finally(() => { srv.close(); process.exit(0); });
    };
    process.on("SIGINT", stop); process.on("SIGTERM", stop);
    return null;
  }
  // SIGTERM / SIGINT in stdio mode too: pending writes and fsyncs first (0.4.10.6b).
  const stopStdio = () => {
    if (srv.aio) srv.aio.flush(); // 0.4.10.9: savings first, see stop() above
    const idle = Promise.all([srv.writer ? srv.writer.idle() : null, wordsWritten()]);
    const cap = new Promise((ok) => { const t = setTimeout(ok, o.shutdownTimeoutMs); if (t.unref) t.unref(); });
    Promise.race([idle, cap]).finally(() => { srv.close(); process.exit(0); });
  };
  process.on("SIGINT", stopStdio); process.on("SIGTERM", stopStdio);
  // stdin closed: pending writes AND their deferred fsyncs finish first (at most --shutdown-timeout).
  runStdio(srv.rpc, process.stdin, process.stdout, () => {
    const idle = Promise.all([srv.writer ? srv.writer.idle() : null, wordsWritten()]);
    const cap = new Promise((ok) => { const t = setTimeout(ok, o.shutdownTimeoutMs); if (t.unref) t.unref(); });
    Promise.race([idle, cap]).finally(() => { srv.close(); process.exit(0); });
  }, srv.ready);
  return null;
}

if (require.main === module) { const code = main(); if (code != null) process.exitCode = code; }

module.exports = { main, parseArgs, createMemoryServer, runStdio, resolveFsyncMode, resolveLeanAnswers, ensureRoot, HELP };
