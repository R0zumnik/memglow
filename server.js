#!/usr/bin/env node
"use strict";
/**
 * memglow — a live 3D view of an AI assistant's Markdown memory.
 *
 *   MEMORY_DIR=./my-notes npx memglow        # then open http://127.0.0.1:4747
 *
 * Zero runtime dependencies (Node >= 18). See README.md for configuration and security.
 */
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { loadConfig } = require("./lib/config");
const { createMemory } = require("./lib/memory");
const { createCounters, createWriteDedup } = require("./lib/counters");
const { computeCost, dayOf } = require("./lib/cost");
const view = require("./lib/view");
const { createAssistant } = require("./lib/assistant");
const zonesLib = require("./lib/zones");
const setupLib = require("./lib/setup");
const organise = require("./lib/organise");
const regroupLib = require("./lib/assistant/regroup");
const { measureFiles, alwaysLoadedCost, prefixStatus } = require("./lib/always-loaded");
const indexTrimLib = require("./lib/index-trim");
const archive = require("./lib/archive");
const maintenanceLib = require("./lib/maintenance");
const memoryRules = require("./lib/memory-rules");
const hubSpoke = require("./lib/hub-spoke");
const { createFindTime } = require("./lib/find-time");
const { createEngineSpeed, cleanDuration } = require("./lib/engine-speed");
const { readClientSavings, readDailySavings, proxyConfig } = require("./lib/proxy-levers");
const { isLoopback } = require("./lib/assistant/providers/http");

const PUBLIC = path.join(__dirname, "public");
// Interface languages shipped (public/i18n/<code>.json); must match lib/view.js SETTINGS.language
// and public/i18n.js SUPPORTED_LANGS (checked by a test).
const I18N_LANGS = ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"];
const STATIC = {
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  // 0.8 shell ("Souffle", docs/DESIGN-DIRECTION.md): tokens shared with the panel, then one script
  // and one stylesheet per area of the viewer.
  "/tokens.css": ["tokens.css", "text/css; charset=utf-8"],
  "/shell.css": ["shell.css", "text/css; charset=utf-8"],
  "/note.css": ["note.css", "text/css; charset=utf-8"],
  "/live.css": ["live.css", "text/css; charset=utf-8"],
  "/phone.css": ["phone.css", "text/css; charset=utf-8"],
  "/boot.js": ["boot.js", "text/javascript; charset=utf-8"],
  "/core.js": ["core.js", "text/javascript; charset=utf-8"],
  "/note.js": ["note.js", "text/javascript; charset=utf-8"],
  "/live.js": ["live.js", "text/javascript; charset=utf-8"],
  "/phone.js": ["phone.js", "text/javascript; charset=utf-8"],
  // The Settings drawer (groups and folders, AI settings, the assistant, the display).
  "/hub.js": ["hub.js", "text/javascript; charset=utf-8"],
  "/hub.css": ["hub.css", "text/css; charset=utf-8"],
  "/cost.js": ["cost.js", "text/javascript; charset=utf-8"],
  "/zones.js": ["zones.js", "text/javascript; charset=utf-8"],
  "/setup.js": ["setup.js", "text/javascript; charset=utf-8"],
  "/control.js": ["control.js", "text/javascript; charset=utf-8"],
  // The control panel ("Night Shift", GET /panel): its own stylesheet and one self-hosted display
  // face (Bricolage Grotesque, OFL-1.1 — THIRD_PARTY_LICENSES); never a network font.
  "/panel.css": ["panel.css", "text/css; charset=utf-8"],
  "/panel-boot.js": ["panel-boot.js", "text/javascript; charset=utf-8"],
  "/vendor/fonts/bricolage-grotesque-latin.woff2": ["vendor/fonts/bricolage-grotesque-latin.woff2", "font/woff2"],
  "/vendor/fonts/bricolage-grotesque-latin-ext.woff2": ["vendor/fonts/bricolage-grotesque-latin-ext.woff2", "font/woff2"],
  "/i18n.js": ["i18n.js", "text/javascript; charset=utf-8"],
  "/vendor/memglow-graph.js": ["vendor/memglow-graph.js", "text/javascript; charset=utf-8"],
  ...Object.fromEntries(I18N_LANGS.map((code) => [`/i18n/${code}.json`, [`i18n/${code}.json`, "application/json; charset=utf-8"]])),
};
// Wrong passwords: from the 4th in a short time, the 401 comes later and later, 2 s at most. Counted
// for everyone together: behind a reverse proxy all requests share one address.
const WRONG_FREE = 3, WRONG_DELAY_MAX_MS = 2000, WRONG_FORGET_MS = 10000, WRONG_WAITING_MAX = 50;
const STREAM_MAX = 20;
const ACTIVITY_MAX_BYTES = 4096;
const COST_SECTIONS_MAX = 40; // notes whose sections are listed in one /api/cost answer
const ASSIST_BODY_MAX = 8192;
const ASSIST_STREAM_MAX = 5;
const ASSIST_POSTS_PER_MIN = 30;
const SETUP_TESTS_PER_MIN = 10;
const MAINT_POSTS_PER_MIN = 30;
const MAINT_DISMISS_BODY_MAX = 256;

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function sameSecret(given, expected) {
  const a = crypto.createHash("sha256").update(String(given)).digest();
  const b = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Listens beyond this computer, without a password: anyone who reaches the port could read the notes. */
const isExposed = (config) => !config.password && config.host != null && !isLoopback(config.host);
const closedMessage = (config) => [
  `memglow is running but shows nothing: it listens on ${config.host}, beyond this computer, and has no password.`,
  "Anyone who reaches this port could read your notes. Do one of these, then restart memglow:",
  "",
  "  - set MEMGLOW_PASSWORD (12 characters or more) and sign in as \"memglow\";",
  "  - or listen on this computer only: HOST=127.0.0.1 (not in Docker: a container must listen on 0.0.0.0);",
  "  - or, when something else already limits who reaches the port (Docker: -p 127.0.0.1:4747:4747),",
  "    say so with MEMGLOW_ALLOW_OPEN=1.",
  "",
].join("\n");

/** True if `child` is `parent` or inside it (resolved paths). */
function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function createServer(config, memory, { counters, views, zones, assistantEnv, findTime, engineSpeed, setupStore, usage, fetchImpl, memglowHome } = {}) {
  // memglow's own files (counters, saved view) live in its data folder, NEVER in the notes folder:
  // if the data folder is inside the notes folder, nothing is written (kept in memory only).
  let dataDir = config.dataDir || null;
  if (dataDir && config.memoryDir && isInside(dataDir, config.memoryDir)) {
    console.warn(`memglow: MEMGLOW_DATA_DIR (${dataDir}) is inside the memory folder; memglow never writes there — counters and the saved view are kept in memory only`);
    dataDir = null;
  }
  // Memory cost counters.
  counters = counters || createCounters({ dir: dataDir });
  // A write seen on disk (body changed, new note) counts as a write, unless a reported write on the
  // same note within ±15 s was already counted (and the other way round). See createWriteDedup.
  const dedup = createWriteDedup(15000);
  // Time to find a note (search → first read by the same actor, lib/find-time.js) and the memory
  // engine's response times measured by the MCP proxy (lib/engine-speed.js): ids, times, numbers.
  findTime = findTime || createFindTime({ dir: dataDir });
  engineSpeed = engineSpeed || createEngineSpeed({ dir: dataDir });
  // Archive tier: the first day each section's exact text was seen (section-level "modified").
  const sectionLog = archive.createSectionLog({ dir: dataDir });
  let sectionsObserved = false;
  if (memory.onWrite) {
    memory.onWrite((id, t) => {
      if (dedup.changed(id, t)) counters.add({ type: "write", ids: [id], t });
      if (sectionsObserved && memory.rawBody) sectionLog.observe(id, memory.rawBody(id));
    });
  }
  // The saved view of this instance (settings, layout, camera): one per instance, lib/view.js.
  views = views || view.createViewStore({
    dir: dataDir,
    rules: view.createRules({ themeIds: config.themes.map((t) => t.id), noteExists: (id) => memory.has(id) }),
  });
  // Protected groups and display labels of the groups (lib/zones.js): config file, or the choice
  // saved from the page (first-run screen, Settings) in the data folder.
  zones = zones || zonesLib.createZoneStore({ dir: dataDir, config });
  const themesNow = () => zones.themes();
  const groupName = (id) => { const t = themesNow().find((x) => x.id === id); return t ? t.label : id; };
  const subthemeName = (s) => (config.subthemeLabels && typeof config.subthemeLabels[s] === "string" ? String(config.subthemeLabels[s]).slice(0, 40) : s);
  // First-run set-up and Settings → AI settings (lib/setup.js): what the page saved in the data
  // folder, applied over the configuration (environment > page > memglow.config.json).
  const runEnv = assistantEnv || process.env;
  memglowHome = memglowHome || runEnv.MEMGLOW_HOME || path.join(os.homedir(), ".memglow");
  const baseConfig = setupLib.baseOf(config);
  setupStore = setupStore || setupLib.createSetupStore({ dir: dataDir });
  usage = usage || setupLib.createUsage({ dir: dataDir });
  setupLib.apply(config, baseConfig, setupStore.read(), runEnv);
  // Minor 4 (0.4.7.6): the viewer's own dataDir and what the MCP proxy would resolve for THIS
  // SAME environment can legitimately differ now (0.4.7.6 M1's trust boundary: the proxy never
  // reads a cwd memglow.config.json, the viewer does) — logged once, in the SERVER LOG ONLY
  // (never sent to the browser, never in any API response): Control-panel figures (savings,
  // aliases) read from the PROXY's own dataDir, so a silent mismatch would otherwise look like
  // "nothing is happening" with no clue why.
  (() => {
    try {
      const proxyDataDir = proxyConfig(runEnv, config.cwd || process.cwd()).dataDir;
      if (proxyDataDir && config.dataDir && path.resolve(proxyDataDir) !== path.resolve(config.dataDir)) {
        console.warn(`memglow: this viewer's data folder (${config.dataDir}) differs from where the MCP proxy, run with this same environment, would keep its own (${proxyDataDir}). Settings → Control's savings/aliases figures read the PROXY's folder — set MEMGLOW_DATA_DIR to an absolute path shared by both if they should match.`);
      }
    } catch { /* informative only: never block start-up over this */ }
  })();
  let testWindow = 0, testsInWindow = 0;
  function testRateOk() {
    const now = Date.now();
    if (now - testWindow >= 60000) { testWindow = now; testsInWindow = 0; }
    return ++testsInWindow <= SETUP_TESTS_PER_MIN;
  }

  // Optional assistant (lib/assistant): only when enabled. Disabled = its routes, script and buttons
  // do not exist (404 like any unknown route). Created the first time it is enabled (at start, or
  // from the page); it reads config.assistant live, so later settings apply without a restart and
  // its Undo history is kept.
  let assistantInstance = null;
  const assistantNow = () => {
    if (!config.assistant || !config.assistant.enabled) return null;
    if (!assistantInstance) assistantInstance = buildAssistant();
    return assistantInstance;
  };
  const organisationRefused = organise.createRefusedStore({ dir: dataDir });
  const buildAssistant = () => createAssistant({
      config, memory, dataDir, env: runEnv, groupName, usage, fetchImpl,
      protectedIds: () => zones.protectedIds(),
      // Only the regroupings Memory cost currently suggests (by id).
      suggestion(id) { return (cost().organisation || []).find((x) => x.id === id) || null; },
      onRefused(id) { organisationRefused.add(id); },
      // Only the notes Memory cost offers to split (the ones with a "Do it with Claude" button).
      costItem(id) {
        const c = cost();
        return (c.tooLarge || []).find((n) => n.id === id) || (c.top || []).find((n) => n.id === id && n.tokens > c.chunkTokens) || null;
      },
      // Only sections of the current dormancy report can be archived.
      archiveReport: () => cost().archive,
    });
  assistantNow();

  // Scheduled maintenance proposals (lib/maintenance.js, 0.4.4.3): memglow never applies these by
  // itself — the scheduler only detects and ranks opportunities already governed by their own
  // deterministic tiers (archive/split/indexTrim); clicking one starts the matching existing
  // proposal kind through the assistant above. Runs once right away, then every
  // config.maintenanceEveryHours (0 = no repeat, the start-up scan still runs once).
  // Construction itself touches neither the notes nor the memory model (no scan here): the
  // scheduler's first run is triggered either by main() right after listen() (real deployments),
  // or lazily by the first GET /api/maintenance (tests, and any other caller of createServer()
  // directly) — exactly like cost()/alwaysLoaded() already only scan once actually requested.
  const maintenanceStore = maintenanceLib.createMaintenanceStore({ dir: dataDir });
  // "Keep as is" (0.7.11): an issue kept by the owner is forgotten as soon as its note's text changes.
  const noteHash = (id) => { const rel = memory.fileOf(id); return rel ? crypto.createHash("sha1").update(fs.readFileSync(path.join(config.memoryDir, rel))).digest("hex") : null; };
  const issueDismissStore = maintenanceLib.createIssueDismissStore({ dir: dataDir, hashOf: noteHash });
  const maintenanceScheduler = maintenanceLib.createScheduler({
    memory, config, dataDir, everyHours: config.maintenanceEveryHours, store: maintenanceStore,
    log: (m) => console.log("[memglow] maintenance " + m),
  });
  let maintStarted = false;
  function maintenanceEnsureStarted() {
    if (maintStarted) return;
    maintStarted = true;
    maintenanceScheduler.start();
  }
  let maintWindow = 0, maintInWindow = 0;
  function maintRateOk() {
    const now = Date.now();
    if (now - maintWindow >= 60000) { maintWindow = now; maintInWindow = 0; }
    return ++maintInWindow <= MAINT_POSTS_PER_MIN;
  }

  const statics = { ...STATIC, "/assistant.js": ["assistant.js", "text/javascript; charset=utf-8"] };
  const template = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
  const assistantPanelHtml = fs.readFileSync(path.join(PUBLIC, "assistant.html"), "utf8");
  const panelTemplate = fs.readFileSync(path.join(PUBLIC, "panel.html"), "utf8");
  const fingerprints = {};
  for (const [url, [file]] of Object.entries(statics)) {
    fingerprints[url] = crypto.createHash("sha1").update(fs.readFileSync(path.join(PUBLIC, file))).digest("hex").slice(0, 10);
  }
  // 0.4.7.5 (Settings → Control, "Mesures"): the last channel:"mcp-proxy" activity event — a live,
  // in-memory signal only (never persisted: "proxy seen" is about whether one is running RIGHT
  // NOW, not a history). `{ t, durationMs }`, `durationMs` possibly null when the proxy did not
  // report one.
  let proxySeen = null;
  let streams = 0, assistStreams = 0;
  let postWindow = 0, postsInWindow = 0;
  function assistRateOk() {
    const now = Date.now();
    if (now - postWindow >= 60000) { postWindow = now; postsInWindow = 0; }
    return ++postsInWindow <= ASSIST_POSTS_PER_MIN;
  }

  const headers = (res, extra = {}) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  };
  // Compression (gzip) for the text assets and the graph: the page's scripts are ≈1.9 MB raw
  // (three.js bundle, app.js, the graph JSON) and ≈0.5 MB gzipped. Only when the client asks for
  // it (Accept-Encoding), only text types, never the SSE streams. A static file is compressed
  // once and kept (keyed by size + mtime, so an edited file is compressed again).
  const gzipAccepted = (req) => /(^|,)\s*gzip\s*(;(?!\s*q=0(\.0*)?\s*(,|$))[^,]*)?(,|$)/i.test(String(req.headers["accept-encoding"] || ""));
  const COMPRESSIBLE = /^(text\/|application\/(json|javascript))/;
  const gzCache = new Map(); // file → { key, buf }
  function gzipStatic(file) {
    const full = path.join(PUBLIC, file);
    const st = fs.statSync(full);
    const key = st.size + ":" + st.mtimeMs;
    const hit = gzCache.get(file);
    if (hit && hit.key === key) return hit.buf;
    const buf = zlib.gzipSync(fs.readFileSync(full), { level: 9 });
    gzCache.set(file, { key, buf });
    return buf;
  }
  const notFound = (res) => { headers(res, { "Content-Type": "text/plain; charset=utf-8" }); res.statusCode = 404; res.end("404"); };
  // Every JSON answer over 1 KB is gzipped too when the client accepts it: on a phone the cost
  // report (≈190 KB), the saved view and the maintenance list weighed more than the page's own
  // scripts. Small answers go out as they are (the header costs more than it saves).
  const json = (res, code, obj) => {
    headers(res, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.statusCode = code;
    const text = JSON.stringify(obj);
    if (typeof text === "string" && text.length > 1024 && res.req && gzipAccepted(res.req)) {
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Content-Encoding", "gzip");
      return res.end(zlib.gzipSync(Buffer.from(text), { level: 6 }));
    }
    res.end(text);
  };

  let wrong = 0, wrongAt = 0, wrongWaiting = 0;
  /**
   * Milliseconds to hold the answer to a wrong password. Only a refusal ever waits: the password is
   * checked first, so the right one is served at once whatever others are trying, and nobody can
   * lock the owner out.
   */
  function wrongDelay() {
    const now = Date.now();
    wrong = Math.min(20, Math.max(0, wrong - (now - wrongAt) / WRONG_FORGET_MS) + 1);
    wrongAt = now;
    return wrong <= WRONG_FREE || wrongWaiting >= WRONG_WAITING_MAX ? 0 : Math.min(WRONG_DELAY_MAX_MS, 200 * 2 ** (wrong - WRONG_FREE - 1));
  }
  function viewerAllowed(req) {
    if (!config.password) return true;
    const m = /^Basic ([A-Za-z0-9+/=]{1,512})$/.exec(req.headers.authorization || "");
    if (!m) return false;
    const [user, ...rest] = Buffer.from(m[1], "base64").toString("utf8").split(":");
    return user === "memglow" && sameSecret(rest.join(":"), config.password);
  }
  /**
   * DNS-rebinding guard. Without a password, a malicious web page could point its own domain at
   * 127.0.0.1 and read the viewer from the victim's browser: the browser would treat it as the page's
   * own origin. So, when no password is set, only requests addressed to localhost, 127.0.0.1, ::1 or a
   * name listed in MEMGLOW_ALLOWED_HOSTS are served. With a password this is not needed: the attacker's
   * origin never has the credentials. POST /api/activity (bearer token) is checked before this.
   */
  const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  function hostAllowed(req) {
    if (config.password) return true;
    const raw = String(req.headers.host || "").trim().toLowerCase();
    const name = raw.startsWith("[") ? raw.slice(0, raw.indexOf("]") + 1) : raw.replace(/:\d+$/, "");
    return LOCAL_HOSTS.has(name) || (config.allowedHosts || []).includes(name);
  }
  function tokenOk(req) {
    if (!config.token) return false; // not configured: the route does not exist
    const m = /^Bearer ([A-Za-z0-9._~+/=-]{1,256})$/.exec(req.headers.authorization || "");
    return !!m && sameSecret(m[1], config.token);
  }

  /**
   * CSRF guard for PUT /api/view: memglow's custom header (a cross-site page cannot send it without
   * a CORS preflight, which memglow never answers), an Origin of the same host (Host, or the
   * X-Forwarded-Host set by a reverse proxy), and Sec-Fetch-Site "same-origin" when the browser
   * sends it. Anything else is refused.
   */
  function sameOriginWrite(req) {
    if (req.headers["x-memglow"] !== "1") return false;
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin") return false;
    let o;
    try { o = new URL(String(req.headers.origin || "")); } catch { return false; }
    if (o.protocol !== "http:" && o.protocol !== "https:") return false;
    const hosts = [req.headers.host, String(req.headers["x-forwarded-host"] || "").split(",")[0].trim()]
      .filter(Boolean).map((h) => String(h).toLowerCase());
    return hosts.includes(o.host.toLowerCase());
  }

  function page() {
    const assistant = assistantNow();
    const assistantPanel = assistant ? assistantPanelHtml : "";
    const themes = themesNow();
    const cfg = {
      themes,
      subthemeLabels: config.subthemeLabels,
      showBodies: config.showBodies,
      assistant: !!assistant,
      // Label of the default AI ("Do it with <provider>"): a name, never a setting or a key.
      assistantLabel: assistant ? assistant.label : "",
      assistantId: assistant ? String(assistant.id || "") : "",
      assistantProvider: assistant ? (assistant.label || "your AI") : "",
      // First-run set-up (public/setup.js): shown by itself until finished or skipped.
      setupPending: setupStore.read().wizardDone !== true,
    };
    // Theme colours: legend dots, and the group tag of the activity journal (tinted by --c).
    const dots = themes.map((t) => `.mem-dot--${t.id}{background:${t.color};box-shadow:0 0 6px ${t.color}}.mem-grp--${t.id}{--c:${t.color}}.th--${t.id}{--th:${t.color}}`).join("");
    // One entry per group, under the instance owner's own name for it (config.themes, or its display
    // name from Settings → Groups and folders), never translated. The index is not a group: it is the
    // hub at the centre of the graph, always shown, so it has no entry here (0.7.9).
    const legend = themes
      .map((t) => `<li><button type="button" class="mem-filtre" data-theme="${esc(t.id)}" aria-pressed="true"><span class="mem-dot mem-dot--${esc(t.id)}"></span><span>${esc(t.label)}</span></button></li>`)
      .join("");
    return template
      .replace(/{{title}}/g, esc(config.title))
      .replace("{{dots}}", dots)
      .replace("{{legend}}", legend)
      .replace("{{assistant}}", () => assistantPanel)
      .replace("{{assistantScript}}", assistant ? '<script src="/assistant.js?v=' + fingerprints["/assistant.js"] + '"></script>' : "")
      // Raw JSON in a non-executed <script type="application/json">: "<" escaped so no label can
      // close the tag; never HTML-escaped (textContent would keep the entities).
      .replace("{{config}}", JSON.stringify(cfg).replace(/</g, "\\u003c"))
      .replace(/{{v:([a-z0-9/.-]+)}}/g, (_, u) => fingerprints["/" + u] || "0");
  }

  /**
   * Memory cost (lib/cost.js): token estimates, counters, notes to split. Section titles are note
   * content, so they are only included when note bodies may be shown (MEMGLOW_SHOW_BODIES), read
   * from the notes with secret-looking lines masked.
   */
  // Cached until the counters, the notes or the day change (an activity or a file change makes the
  // next request recompute; a page refreshes ≈ 1.5 s after either).
  let costCache = null, costKey = "";
  function cost() {
    const notes = memory.costNotes(); // rescans when due: the key below sees the result
    const z = zones.read();
    const key = [counters.version(), memory.version(), dayOf(Date.now()), config.showBodies, JSON.stringify(z), config.largeNoteTokens, config.splitChunkTokens].join(":");
    if (!costCache || key !== costKey) {
      costCache = computeCostNow(notes);
      costKey = key;
    }
    return liveOrganisation(costCache);
  }
  /**
   * The suggestions really worth offering, checked at every call (the report above is cached on the
   * graph, which may lag behind the files): a note that already carries the target sub-theme in its
   * file is not "to move", a suggestion with nothing left to move is dropped, and so is one the
   * validator already refused as "nothing to change" (lib/organise.js prune, createRefusedStore).
   */
  function liveOrganisation(c) {
    const list = c.organisation || [];
    if (!list.length) return c;
    const alreadyThere = (id, target) => {
      const rel = memory.fileOf(id);
      if (!rel) return false;
      const text = fs.readFileSync(path.join(config.memoryDir, rel), "utf8");
      return regroupLib.setSubtheme(text, target) === text;
    };
    const kept = organise.live(list, { refused: organisationRefused, alreadyThere });
    return kept === list ? c : { ...c, organisation: kept };
  }
  function computeCostNow(notes) {
    const opts = { since: counters.since(), largeNoteTokens: config.largeNoteTokens, chunkTokens: config.splitChunkTokens };
    const first = withOrganisation(computeCost(counters.days(), notes, Date.now(), opts));
    first.archive = archiveNow(notes);
    first.structure = structureNow(notes);
    if (!config.showBodies) return first;
    const bodies = {};
    for (const n of first.tooLarge.concat(first.top).slice(0, COST_SECTIONS_MAX)) {
      if (n.id in bodies) continue;
      const b = memory.maskedBody(n.id);
      if (b != null) bodies[n.id] = b;
    }
    const out = withOrganisation(computeCost(counters.days(), notes, Date.now(), { ...opts, bodies }));
    out.archive = first.archive;
    out.structure = first.structure;
    return out;
  }
  /**
   * Organisation suggestions (lib/organise.js, read-only): notes of one subject scattered across
   * sub-themes of a group. Titles, ids and sub-themes only — the same metadata the graph shows.
   */
  function withOrganisation(c) {
    const g = memory.graph();
    const protectedNames = zones.protectedIds().map(groupName);
    c.protectedGroups = protectedNames; // named in the copy prompts ("never move notes across…")
    c.organisation = organise.suggest({ notes: g.nodes, links: g.links, themeName: groupName, subthemeName })
      .map((x) => ({ ...x, prompt: organise.regroupPrompt(x, { themeName: groupName, subthemeName, protectedNames }) }));
    return c;
  }
  /**
   * Always-loaded cost (lib/always-loaded.js): index note(s) + instruction files listed in
   * `alwaysLoaded` (size only, never their content), × sessions per day. Not cached: a few stats.
   */
  function alwaysLoaded() {
    const al = alwaysLoadedCost({
      index: (memory.costNotes() || []).filter((n) => n.theme === "index").map((n) => ({ id: n.id, label: n.label, tokens: Math.ceil((n.bytes || 0) / 4) })),
      files: measureFiles(config.alwaysLoaded || [], { cwd: config.cwd || process.cwd() }),
      days: counters.days(), now: Date.now(), sessionsPerDay: config.sessionsPerDay || 5, indexWarningTokens: config.indexWarningTokens || 2000,
    });
    al.indexTrim = indexTrimPlanNow();
    al.prefix = prefixStatusNow();
    return al;
  }
  /**
   * Cache-stable prefix (lib/always-loaded.js, 0.4.4.4): a stable hash of the index note's text +
   * memglow's rendered memory-rules text (lib/memory-rules.js — identical bytes for an identical
   * config), and how often that hash actually changed recently. Recorded in
   * <dataDir>/prefix-history.json; a tip appears only when it changed often (prompt-cache cost).
   */
  function prefixStatusNow() {
    const idx = (memory.costNotes() || []).find((n) => n.theme === "index");
    let indexText = "";
    if (idx && idx.rel) { try { indexText = fs.readFileSync(path.join(config.memoryDir, idx.rel), "utf8"); } catch { /* keep "" */ } }
    let rulesText = "";
    try { rulesText = memoryRules.rulesTextFor(config, runEnv); } catch { /* keep "" */ }
    return prefixStatus({ dataDir, indexText, rulesText, now: Date.now });
  }
  /**
   * "Trim the index" plan summary (lib/index-trim.js), read only: how many index lines could be
   * shortened right now, and the tokens that would save per session. Shown next to the "trim the
   * index" tip in Memory cost; the actual proposal (diff, confirm, apply) is a separate call
   * (assistant.proposeIndexTrim). Reads only the index note and the (few) notes its candidate
   * lines name — never the whole memory. `null` when there is no index note, or it cannot be read.
   */
  function indexTrimPlanNow() {
    const idx = (memory.costNotes() || []).find((n) => n.theme === "index");
    if (!idx || !idx.rel) return null;
    let indexText;
    try { indexText = fs.readFileSync(path.join(config.memoryDir, idx.rel), "utf8"); } catch { return null; }
    const archiveFolder = (config.archive && config.archive.folder) || "archive";
    const notes = [];
    for (const id of indexTrimLib.candidateTargets(indexText)) {
      const r = memory.fileOf(id);
      if (!r || r === idx.rel || r.startsWith(archiveFolder + "/")) continue;
      let text;
      try { text = fs.readFileSync(path.join(config.memoryDir, r), "utf8"); } catch { continue; }
      notes.push({ id, rel: r, text });
    }
    const plan = indexTrimLib.planIndexTrim({ indexText, notes, maxChars: config.indexTrimMaxChars || indexTrimLib.DEFAULT_MAX_CHARS });
    return { lines: plan.lines.length, tokensSaved: Math.max(0, plan.tokensBefore - plan.tokensAfter) };
  }
  /**
   * Per-client baseline tokens relayed by the MCP proxy (lib/proxy-levers.js createSavings,
   * <dataDir>/proxy-savings.json, last 7 days) — the Memory cost panel's "By AI tool" line.
   * Counts only, never note content. Not cached: a small file, read fresh each request, like
   * alwaysLoaded() above; null when there is no data folder at all.
   */
  function clientTokensNow() {
    return readClientSavings(dataDir, { now: Date.now() });
  }
  /**
   * Archive tier (lib/archive.js): dormant sections, read only. Section titles only when note bodies
   * may be shown. Keys are hashes (no content); they are what an archive proposal refers to.
   */
  function archiveNow(notes) {
    if (!memory.rawBody) return null;
    if (!sectionsObserved) {
      sectionsObserved = true;
      for (const n of notes) sectionLog.observe(n.id, memory.rawBody(n.id));
    }
    // Recomputed only when notes, the day, or a note's last read/search/write day change.
    const key = [memory.version(), dayOf(Date.now()), counters.lastVersion ? counters.lastVersion() : counters.version(), config.showBodies].join(":");
    if (archiveCache && key === archiveKey) return archiveCache;
    archiveKey = key;
    sectionLog.keep(new Set(notes.map((n) => n.id)));
    return (archiveCache = archive.detectDormant({
      notes, last: counters.last ? counters.last() : {}, started: counters.started ? counters.started() : counters.since(),
      now: Date.now(), settings: config.archive, sectionLog, readBody: (id) => memory.rawBody(id), withTitles: config.showBodies,
    }));
  }
  let archiveCache = null, archiveKey = "";
  /**
   * Hub-and-spoke structure (lib/hub-spoke.js): COUNTS only, never a note's text or even the one
   * line a finding is about — the dashboard just needs "N sub-notes in the index · M sibling
   * lists" to show a "Tidy" button; the lines themselves are only read when that job actually
   * starts (lib/assistant/tidy.js), through the same secret-masked diff every other job shows.
   */
  function structureNow(notes) {
    if (!memory.rawBody) return null;
    const key = memory.version();
    if (structureCache && key === structureKey) return structureCache;
    structureKey = key;
    const idx = notes.find((n) => n.theme === "index");
    let report;
    try {
      report = hubSpoke.detect({
        // Full raw text (frontmatter included): declaredHubOf() needs the `part_of`/`parent` key
        // and the header-line markers, both checked before any structural guess (lib/hub-spoke.js).
        notes: notes.map((n) => { let text = ""; try { text = fs.readFileSync(path.join(config.memoryDir, n.rel), "utf8"); } catch { /* unreadable: no markers, no links */ } return { id: n.id, label: n.label, text, folder: n.folder || "" }; }),
        indexId: idx ? idx.id : null,
      });
    } catch { report = null; }
    return (structureCache = report ? { counts: report.counts } : null);
  }
  let structureCache = null, structureKey = "";
  // Titles only (never note content): the label of a note id, or null if it is gone.
  function findTimeNow() {
    const labels = new Map((memory.costNotes() || []).map((n) => [n.id, n.label]));
    return findTime.summary(Date.now(), (id) => labels.get(id) || null);
  }

  /**
   * Reads a small JSON body (capped at `max` bytes, also when the declared length lies) and calls
   * `done(body)`; answers 413 / 400 itself. Never logs the body.
   */
  function readJson(req, res, max, done) {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > max) { req.resume(); return json(res, 413, { error: "too large" }); }
    if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) { req.resume(); return json(res, 415, { error: "json only" }); }
    let size = 0; const chunks = [];
    req.on("data", (c) => {
      if (res.writableEnded) return;
      size += c.length;
      if (size > max) { json(res, 413, { error: "too large" }); req.resume(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (res.writableEnded) return;
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return json(res, 400, { error: "bad json" }); }
      chunks.length = 0;
      done(body);
    });
  }
  /** Never throws (see try/catch below): a bad publicSetup() call must never crash a request. */
  const setupNow = (req, memoryServer, memoryMaintenance) => {
    try {
      return setupLib.publicSetup({
        config, saved: setupStore.read(), env: runEnv, dataDir, memglowHome, req, usage,
        maintenanceGeneratedAt: maintenanceStore.read().generatedAt, memoryServer, memoryMaintenance, proxySeen,
        issuesDismissed: issueDismissStore.list(),
      });
    } catch (e) { console.error("[memglow] /api/setup: publicSetup failed:", e.message); return { error: "not available" }; }
  };
  // Minor 5 (0.4.7.6): the memory-server health check (`/healthz`, lib/setup.js
  // memoryServerStatus) used to run fresh on EVERY GET /api/setup, up to its own 2 s timeout —
  // blocking the request on a slow or absent memory server every single time the Control panel
  // (or anything else) asks. Now a 30 s cache: memoryServerNow() always returns IMMEDIATELY
  // (the last known answer, `{ configured: false }` before the very first refresh), and kicks
  // off a background refresh — at most one in flight at a time — whenever that answer is stale.
  // The refresh's own promise is independent per call and both branches are handled (never an
  // unhandled rejection).
  const MEMORY_SERVER_CACHE_MS = 30000;
  let memoryServerCache = { configured: false };
  let memoryServerCacheAt = 0;
  let memoryServerRefreshing = false;
  function refreshMemoryServerInBackground() {
    if (memoryServerRefreshing) return;
    memoryServerRefreshing = true;
    setupLib.memoryServerStatus({ url: runEnv.MEMGLOW_MEMORY_URL, fetchImpl })
      .then((ms) => { memoryServerCache = ms; })
      .catch(() => { memoryServerCache = { configured: false }; })
      .finally(() => { memoryServerCacheAt = Date.now(); memoryServerRefreshing = false; });
  }
  function memoryServerNow() {
    if (Date.now() - memoryServerCacheAt > MEMORY_SERVER_CACHE_MS) refreshMemoryServerInBackground();
    return memoryServerCache;
  }
  // 0.5.4: the memory server's own auto-split / structure-guardian status (GET /api/maintenance)
  // — same cache, same background-refresh shape as memoryServerNow() above, just a second
  // endpoint on the same (optional) MEMGLOW_MEMORY_URL.
  let memoryMaintenanceCache = { configured: false };
  let memoryMaintenanceCacheAt = 0;
  let memoryMaintenanceRefreshing = false;
  function refreshMemoryMaintenanceInBackground() {
    if (memoryMaintenanceRefreshing) return;
    memoryMaintenanceRefreshing = true;
    setupLib.memoryMaintenanceStatus({ url: runEnv.MEMGLOW_MEMORY_URL, token: runEnv.MEMGLOW_MEMORY_TOKEN, fetchImpl })
      .then((mm) => { memoryMaintenanceCache = mm; })
      .catch(() => { memoryMaintenanceCache = { configured: false }; })
      .finally(() => { memoryMaintenanceCacheAt = Date.now(); memoryMaintenanceRefreshing = false; });
  }
  function memoryMaintenanceNow() {
    if (Date.now() - memoryMaintenanceCacheAt > MEMORY_SERVER_CACHE_MS) refreshMemoryMaintenanceInBackground();
    return memoryMaintenanceCache;
  }
  // Night Shift panel: the memory server's 7-day worker events (GET /api/maintenance/events) —
  // same 30 s cache and background refresh as the two above.
  let memoryEventsCache = { configured: false };
  let memoryEventsCacheAt = 0;
  let memoryEventsRefreshing = false;
  function memoryEventsNow() {
    if (Date.now() - memoryEventsCacheAt > MEMORY_SERVER_CACHE_MS && !memoryEventsRefreshing) {
      memoryEventsRefreshing = true;
      setupLib.memoryMaintenanceEvents({ url: runEnv.MEMGLOW_MEMORY_URL, token: runEnv.MEMGLOW_MEMORY_TOKEN, fetchImpl })
        .then((ev) => { memoryEventsCache = ev; })
        .catch(() => { memoryEventsCache = { configured: false }; })
        .finally(() => { memoryEventsCacheAt = Date.now(); memoryEventsRefreshing = false; });
    }
    return memoryEventsCache;
  }
  /** Hosts a key may be sent to, per provider, with the settings in effect now. */
  const destinations = () => Object.fromEntries(setupLib.PROVIDER_IDS.map((id) => {
    const row = setupLib.publicSetup({ config, saved: {}, env: runEnv, dataDir, memglowHome, req: null }).assistant.providers.find((x) => x.id === id);
    return [id, { destination: row.destination, key: row.key }];
  }));

  const httpServer = http.createServer((req, res) => {
    // 0.4.9.1 (S2): nothing a client sends may take the viewer down — a request the handler
    // cannot cope with is answered (400/500), never thrown out of this callback.
    try { route(req, res); }
    catch (e) {
      console.error("[memglow] request failed:", e && e.message);
      try { if (!res.headersSent) json(res, 500, { error: "internal error" }); else res.destroy(); } catch { /* socket gone */ }
    }
  });
  const closed = isExposed(config) && !config.allowOpen;
  function route(req, res) {
    if (closed) {
      req.resume();
      headers(res, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.statusCode = 403;
      return res.end(closedMessage(config));
    }
    let url;
    try { url = new URL(req.url, "http://localhost"); }
    catch { return json(res, 400, { error: "bad request-target" }); }
    const p = url.pathname;
    const assistant = assistantNow();

    // Assistant hooks report activity here. Bearer token; without a valid one the answer is the
    // plain 404 of an unknown route (never 401/403, which would advertise the route).
    if (p === "/api/activity" && req.method === "POST") {
      if (!tokenOk(req)) return notFound(res);
      let size = 0; const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > ACTIVITY_MAX_BYTES) { json(res, 413, { error: "too large" }); req.destroy(); return; }
        chunks.push(c);
      });
      req.on("end", () => {
        if (res.writableEnded) return;
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return json(res, 400, { error: "bad json" }); }
        const r = memory.activity(body);
        // Counted for Memory cost, except demo activity (animated, never counted). A write already
        // counted from the file change (same note, ±15 s) is not counted twice.
        if (r.ok && body.demo !== true) {
          const t = Date.now();
          const ids = body.type === "write" ? dedup.reported(r.ids, t) : r.ids;
          if (ids.length) counters.add({ type: body.type, ids, t });
        }
        // Time to find a note: accepted searches and reads, plus a search that found no known note
        // (a "missed" search is exactly what this measures). Engine speed: the proxy's durationMs,
        // validated and bounded (lib/engine-speed.js cleanDuration) — a bad value is just dropped.
        if (r.who && body.demo !== true && (r.ok || r.reason === "unknown")) {
          if (r.ok || r.who.type === "search") findTime.add({ ...r.who, ids: r.ok ? r.ids : [] });
          const ms = cleanDuration(body.durationMs);
          if (ms != null) engineSpeed.add({ type: r.who.type, ms, t: r.who.t });
          // 0.4.7.5: "proxy seen" — any accepted-or-unknown event the proxy itself marked with
          // its own channel, whatever its type (read/search/write).
          if (r.who.channel === "mcp-proxy") proxySeen = { t: r.who.t, durationMs: ms };
        }
        headers(res);
        res.statusCode = r.ok ? 204 : r.reason === "rate" ? 429 : 202;
        res.end();
      });
      return;
    }

    if (!hostAllowed(req)) {
      req.resume();
      headers(res, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.statusCode = 403;
      return res.end("memglow: this host name is not allowed. Open http://127.0.0.1:" + config.port +
        ", or set MEMGLOW_PASSWORD to reach memglow under another name (without a password, MEMGLOW_ALLOWED_HOSTS lists the names to accept).");
    }

    const unauthorized = () => {
      headers(res, { "WWW-Authenticate": 'Basic realm="memglow", charset="UTF-8"', "Content-Type": "text/plain" });
      res.statusCode = 401;
      const wait = req.headers.authorization ? wrongDelay() : 0; // no password sent: a browser about to ask for it
      if (!wait) return res.end("401");
      wrongWaiting++;
      setTimeout(() => { wrongWaiting--; res.end("401"); }, wait);
    };

    // Saving the view (settings, layout, camera): same access rule as the page (password when
    // MEMGLOW_PASSWORD is set), same-origin browser request with memglow's own header (CSRF),
    // rate limited, body capped, then strictly validated (lib/view.js).
    if (p === "/api/view" && req.method === "PUT") {
      if (!viewerAllowed(req)) { req.resume(); return unauthorized(); }
      if (!sameOriginWrite(req)) { req.resume(); return json(res, 403, { error: "forbidden" }); }
      if (!views.rateOk()) { req.resume(); headers(res, { "Retry-After": "5" }); return json(res, 429, { error: "too many requests" }); }
      const declared = Number(req.headers["content-length"]);
      if (Number.isFinite(declared) && declared > view.BODY_MAX) { req.resume(); return json(res, 413, { error: "too large" }); }
      let size = 0; const chunks = [];
      req.on("data", (c) => {
        if (res.writableEnded) return;
        size += c.length;
        if (size > view.BODY_MAX) { json(res, 413, { error: "too large" }); req.resume(); return; }
        chunks.push(c);
      });
      req.on("end", () => {
        if (res.writableEnded) return;
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return json(res, 400, { error: "bad json" }); }
        let v;
        try { v = views.write(body); } catch (e) { console.error("[memglow] view not saved:", e.message); return json(res, 500, { error: "not saved" }); }
        if (!v) return json(res, 400, { error: "bad view" });
        headers(res, { "Cache-Control": "no-store" });
        res.statusCode = 204;
        res.end();
      });
      return;
    }

    // Protected groups and group labels (first-run screen, Settings): same guard as the saved view —
    // page access rule, same-origin request with memglow's header (CSRF), rate limited, body capped,
    // strictly validated (lib/zones.js). A refused body is a 400: nothing is written.
    if (p === "/api/zones" && req.method === "PUT") {
      if (!viewerAllowed(req)) { req.resume(); return unauthorized(); }
      if (!sameOriginWrite(req)) { req.resume(); return json(res, 403, { error: "forbidden" }); }
      if (!zones.rateOk()) { req.resume(); headers(res, { "Retry-After": "5" }); return json(res, 429, { error: "too many requests" }); }
      const declared = Number(req.headers["content-length"]);
      if (Number.isFinite(declared) && declared > zonesLib.BODY_MAX) { req.resume(); return json(res, 413, { error: "too large" }); }
      let size = 0; const chunks = [];
      req.on("data", (c) => {
        if (res.writableEnded) return;
        size += c.length;
        if (size > zonesLib.BODY_MAX) { json(res, 413, { error: "too large" }); req.resume(); return; }
        chunks.push(c);
      });
      req.on("end", () => {
        if (res.writableEnded) return;
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return json(res, 400, { error: "bad json" }); }
        const z = zones.write(body);
        if (!z) return json(res, 400, { error: "bad zones" });
        return json(res, 200, { defined: true, source: "saved", protected: z.protected, labels: z.labels });
      });
      return;
    }

    // First-run set-up and AI settings (lib/setup.js): same guard as the saved view — page access
    // rule, same-origin request with memglow's header (CSRF), rate limited, JSON only, body capped,
    // strictly validated. No secret ever travels here (refused as "secret-field").
    if (p === "/api/setup" && req.method === "PUT") {
      if (!viewerAllowed(req)) { req.resume(); return unauthorized(); }
      if (!sameOriginWrite(req)) { req.resume(); return json(res, 403, { error: "forbidden" }); }
      if (!setupStore.rateOk()) { req.resume(); headers(res, { "Retry-After": "5" }); return json(res, 429, { error: "too many requests" }); }
      return readJson(req, res, setupLib.BODY_MAX, (body) => {
        const v = setupLib.validate(body);
        if (!v.ok) return json(res, 400, { error: v.error, field: v.field || "" });
        // Sending a key somewhere else is as sensitive as typing one: changing the address of a
        // provider that has a key needs the same conditions (this machine, or password + HTTPS).
        if (v.value.assistant) {
          const before = destinations();
          const trial = setupLib.effective(baseConfig, { ...setupStore.read(), ...v.value }, runEnv);
          const after = setupLib.publicSetup({ config: { ...config, assistant: trial.assistant }, saved: {}, env: runEnv, dataDir, memglowHome, req: null }).assistant.providers;
          const moved = after.some((row) => row.key === "set" && before[row.id] && before[row.id].destination && row.destination !== before[row.id].destination);
          if (moved && !setupLib.secretEntry(req, config).allowed) return json(res, 403, { error: "destination-change-needs-local", field: "baseUrl" });
          if (assistantInstance && assistantInstance.status().busy) return json(res, 409, { error: "assistant-busy" });
        }
        try { setupStore.write(v.value); } catch (e) { console.error("[memglow] set-up not saved:", e.code || "error"); return json(res, 500, { error: "not saved" }); }
        setupLib.apply(config, baseConfig, setupStore.read(), runEnv);
        costCache = null;
        // 0.4.7.4: a saved maintenanceEveryHours re-creates the scheduler's own timer right away
        // (lib/maintenance.js createScheduler.setEveryHours), with no process restart; a no-op
        // before the scheduler has actually started (maintenanceEnsureStarted — real deployments
        // have already started it by the time any request arrives).
        maintenanceScheduler.setEveryHours(config.maintenanceEveryHours);
        return json(res, 200, setupNow(req, memoryServerNow(), memoryMaintenanceNow()));
      });
    }
    // A secret (API key, Claude Code subscription token): its own route, its own rules. Saving one
    // needs this machine, or a password and HTTPS (setupLib.secretEntry). Removing one only needs the
    // page's access. The value is written to a mode-600 file and never sent back, never logged.
    if (p === "/api/setup/secret" && req.method === "POST") {
      if (!viewerAllowed(req)) { req.resume(); return unauthorized(); }
      if (!sameOriginWrite(req)) { req.resume(); return json(res, 403, { error: "forbidden" }); }
      if (!setupStore.rateOk()) { req.resume(); headers(res, { "Retry-After": "5" }); return json(res, 429, { error: "too many requests" }); }
      return readJson(req, res, setupLib.SECRET_BODY_MAX, (body) => {
        if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "bad-body" });
        const keys = Object.keys(body);
        const id = typeof body.provider === "string" ? body.provider : "";
        if (!setupLib.secretFile(id)) return json(res, 400, { error: "no-secret-for-provider" });
        if (!dataDir) return json(res, 409, { error: "no-data-dir" });
        if (body.remove === true && keys.every((k) => k === "provider" || k === "remove")) {
          setupLib.removeSecret(dataDir, id);
        } else if (typeof body.secret === "string" && keys.every((k) => k === "provider" || k === "secret")) {
          const entry = setupLib.secretEntry(req, config);
          if (!entry.allowed) return json(res, 403, { error: "secret-entry-refused", reason: entry.reason });
          if (!setupLib.validSecret(body.secret)) return json(res, 400, { error: "bad-secret" });
          try { setupLib.writeSecret(dataDir, id, body.secret); } catch (e) { console.error("[memglow] secret not saved:", e.code || "error"); return json(res, 500, { error: "not saved" }); }
        } else return json(res, 400, { error: "bad-body" });
        const row = setupNow(req).assistant.providers.find((x) => x.id === id);
        return json(res, 200, { provider: id, key: row.key, keySource: row.keySource, keyName: row.keyName });
      });
    }
    // Test connection: one minimal request to the provider with the settings in effect (no note
    // content), rate limited. The answer says OK or the error, redacted of every secret.
    if (p === "/api/setup/test" && req.method === "POST") {
      if (!viewerAllowed(req)) { req.resume(); return unauthorized(); }
      if (!sameOriginWrite(req)) { req.resume(); return json(res, 403, { error: "forbidden" }); }
      if (!testRateOk()) { req.resume(); headers(res, { "Retry-After": "30" }); return json(res, 429, { error: "too many requests" }); }
      return readJson(req, res, 1024, (body) => {
        const id = body && typeof body.provider === "string" && setupLib.PROVIDER_IDS.includes(body.provider) ? body.provider : "";
        if (!id) return json(res, 400, { error: "unknown-provider" });
        setupLib.testConnection({ id, assistantConfig: config.assistant, env: runEnv, dataDir, workDir: dataDir ? path.join(dataDir, "assistant-work") : null, fetchImpl })
          .then((r) => json(res, 200, { provider: id, ...r }))
          .catch(() => json(res, 200, { provider: id, ok: false, ms: 0, error: "test failed" }));
      });
    }

    // Dismissing a scheduled maintenance proposal (lib/maintenance.js): same guard as the saved
    // view — page access rule, same-origin request with memglow's header (CSRF), rate limited,
    // tiny body. Never available (not even enabled when assistant is disabled: the proposal LIST
    // is informational even without an AI; only applying one needs the assistant) — this route
    // only edits memglow's own dismissed-items bookkeeping, never a note.
    if (p === "/api/maintenance/dismiss" && req.method === "POST") {
      if (!viewerAllowed(req)) { req.resume(); return unauthorized(); }
      if (!sameOriginWrite(req)) { req.resume(); return json(res, 403, { error: "forbidden" }); }
      if (!maintRateOk()) { req.resume(); headers(res, { "Retry-After": "10" }); return json(res, 429, { error: "too many requests" }); }
      return readJson(req, res, MAINT_DISMISS_BODY_MAX, (body) => {
        const id = body && typeof body.id === "string" ? body.id : "";
        if (!/^(archive|split|indexTrim)-[0-9a-f]{16}$/.test(id)) return json(res, 400, { error: "bad id" });
        return json(res, 200, maintenanceStore.dismiss(id));
      });
    }

    // 0.7.2 (control panel, "Needs your eye"): dismiss a structure issue, or bring it back
    // ({ rule, note, target, dismissed: true|false }). Same guard as the route above. Only edits
    // memglow's own bookkeeping in the data folder: never a note, never the memory server.
    if (p === "/api/maintenance/issue-dismiss" && req.method === "POST") {
      if (!viewerAllowed(req)) { req.resume(); return unauthorized(); }
      if (!sameOriginWrite(req)) { req.resume(); return json(res, 403, { error: "forbidden" }); }
      if (!maintRateOk()) { req.resume(); headers(res, { "Retry-After": "10" }); return json(res, 429, { error: "too many requests" }); }
      return readJson(req, res, 1024, (body) => {
        const issue = issueDismissStore.validIssue(body);
        if (!issue || typeof body.dismissed !== "boolean") return json(res, 400, { error: "bad issue" });
        // keep: true ("Keep as is"): remembered against the note's current text, until it changes.
        let hash = null;
        if (body.dismissed && body.keep === true) {
          // The audit comes from the memory server: a note it knows may lie outside this viewer's
          // MEMORY_DIR (or be unreadable). Then it is a plain dismissal, as before 0.7.11 — kept
          // until brought back, not until the text changes — rather than a refusal. `kept` says which.
          try { hash = noteHash(issue.note); } catch { hash = null; }
        }
        const out = { dismissed: issueDismissStore.set(issue, body.dismissed, Date.now(), hash) };
        if (body.dismissed && body.keep === true) out.kept = !!hash;
        return json(res, 200, out);
      });
    }

    // 0.4.7.4 (Settings → Control, "Memory maintenance"): "Run now" — the very same deterministic
    // scan GET /api/maintenance would show after its own timer fires, just started on demand.
    // Same guard as every other maintenance/setup write: page access rule, same-origin request
    // with memglow's header (CSRF), rate limited. No body. Never applies anything by itself
    // (still read-only with respect to the notes — see lib/maintenance.js's own top comment).
    if (p === "/api/maintenance/run" && req.method === "POST") {
      req.resume();
      if (!viewerAllowed(req)) return unauthorized();
      if (!sameOriginWrite(req)) return json(res, 403, { error: "forbidden" });
      if (!maintRateOk()) { headers(res, { "Retry-After": "10" }); return json(res, 429, { error: "too many requests" }); }
      // Minor 6 (0.4.7.6): maintenanceEnsureStarted() itself already runs one scan (start()'s own
      // runOnce()) the FIRST time it is ever called — calling runOnce() again right after would
      // scan twice for one click. Only ask for a second scan when the scheduler was ALREADY
      // running before this request.
      const alreadyStarted = maintStarted;
      maintenanceEnsureStarted();
      return json(res, 200, alreadyStarted ? maintenanceScheduler.runOnce() : maintenanceStore.read());
    }

    // Assistant actions (only when enabled): same access rule as the page, same-origin browser request
    // with memglow's header (CSRF), rate limited, small JSON body. Every one of them can start a
    // process, spend tokens or write notes.
    const am = assistant && req.method === "POST" && /^\/api\/assistant\/(propose|archive|confirm|apply|undo|cancel)$/.exec(p);
    if (am) {
      if (!viewerAllowed(req)) { req.resume(); return unauthorized(); }
      if (!sameOriginWrite(req)) { req.resume(); return json(res, 403, { error: "forbidden" }); }
      if (!assistRateOk()) { req.resume(); headers(res, { "Retry-After": "30" }); return json(res, 429, { error: "too many requests" }); }
      const declared = Number(req.headers["content-length"]);
      if (Number.isFinite(declared) && declared > ASSIST_BODY_MAX) { req.resume(); return json(res, 413, { error: "too large" }); }
      let size = 0; const chunks = [];
      req.on("data", (c) => {
        if (res.writableEnded) return;
        size += c.length;
        if (size > ASSIST_BODY_MAX) { json(res, 413, { error: "too large" }); req.resume(); return; }
        chunks.push(c);
      });
      req.on("end", () => {
        if (res.writableEnded) return;
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { return json(res, 400, { error: "bad json" }); }
        if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "bad request" });
        const id = typeof body.job === "string" && /^[0-9a-f]{16}$/.test(body.job) ? body.job : "";
        let r;
        switch (am[1]) {
          case "propose":
            if (body.kind === "regroup") {
              const sid = typeof body.suggestion === "string" && /^rg-[0-9a-f]{12}$/.test(body.suggestion) ? body.suggestion : "";
              r = assistant.proposeRegroup(sid, { extra: typeof body.extra === "string" ? body.extra : "", provider: typeof body.provider === "string" ? body.provider.slice(0, 40) : "" });
              break;
            }
            if (body.kind === "tidy") {
              r = assistant.proposeTidy({ ai: body.ai === true, provider: typeof body.provider === "string" ? body.provider.slice(0, 40) : "" });
              break;
            }
            if (body.kind === "indexTrim") {
              r = assistant.proposeIndexTrim({ maxChars: Number.isFinite(body.maxChars) ? body.maxChars : undefined });
              break;
            }
            r = assistant.propose(String(body.note || ""), { extra: typeof body.extra === "string" ? body.extra : "", provider: typeof body.provider === "string" ? body.provider.slice(0, 40) : "" }); break;
          case "archive": r = assistant.proposeArchive(Array.isArray(body.sections) ? body.sections.slice(0, 101) : null, { ai: body.ai === true, provider: typeof body.provider === "string" ? body.provider.slice(0, 40) : "" }); break;
          case "confirm": r = assistant.confirm(id); break;
          case "apply": r = assistant.apply(id, body.token); break;
          case "undo": r = assistant.undo(id); break;
          default: r = assistant.cancel(id);
        }
        if (!r.ok) return json(res, r.code || 400, r.cause ? { error: r.error, cause: r.cause, retryAt: r.retryAt || null } : { error: r.error });
        const out = { ...r }; delete out.ok;
        return json(res, 200, out);
      });
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") return notFound(res);
    if (!viewerAllowed(req)) return unauthorized();

    if (p === "/") {
      headers(res, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      // The page itself (≈33 KB of markup and words) is made at each request: compressed then too.
      res.setHeader("Vary", "Accept-Encoding");
      if (!gzipAccepted(req)) return res.end(page());
      res.setHeader("Content-Encoding", "gzip");
      return res.end(zlib.gzipSync(page(), { level: 6 }));
    }
    if (p === "/panel") {
      // Warm the three memory-server caches: the page's own first requests then find an answer.
      memoryServerNow(); memoryMaintenanceNow(); memoryEventsNow();
      headers(res, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      return res.end(panelTemplate.replace(/{{title}}/g, esc(config.title)).replace(/{{v:([a-z0-9/.-]+)}}/g, (_, u) => fingerprints["/" + u] || "0"));
    }
    if (statics[p] && (p !== "/assistant.js" || assistant)) {
      const [file, type] = statics[p];
      headers(res, { "Content-Type": type, "Cache-Control": url.searchParams.has("v") ? "public, max-age=31536000, immutable" : "no-cache" });
      if (COMPRESSIBLE.test(type)) {
        res.setHeader("Vary", "Accept-Encoding");
        if (gzipAccepted(req)) {
          let gz = null;
          try { gz = gzipStatic(file); } catch { gz = null; }
          if (gz) { res.setHeader("Content-Encoding", "gzip"); res.setHeader("Content-Length", gz.length); return res.end(req.method === "HEAD" ? undefined : gz); }
        }
      }
      return fs.createReadStream(path.join(PUBLIC, file)).pipe(res);
    }
    if (assistant && p === "/api/assistant") return json(res, 200, assistant.status());
    if (assistant && p === "/api/assistant/stream") {
      if (assistStreams >= ASSIST_STREAM_MAX) { json(res, 429, { error: "too many streams" }); return; }
      assistStreams++;
      headers(res, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no", Connection: "keep-alive" });
      res.write("retry: 5000\n\n");
      const off = assistant.subscribe((evt) => res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`));
      const beat = setInterval(() => res.write(": beat\n\n"), 25000);
      req.on("close", () => { off(); clearInterval(beat); assistStreams--; });
      return;
    }
    if (p === "/api/graph") {
      // The one large JSON of the page (≈220 KB for 540 notes): gzipped when the client accepts it.
      const body = Buffer.from(JSON.stringify(memory.graph()));
      headers(res, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Vary: "Accept-Encoding" });
      if (gzipAccepted(req) && body.length > 1024) { res.setHeader("Content-Encoding", "gzip"); return res.end(zlib.gzipSync(body, { level: 6 })); }
      return res.end(body);
    }
    // 0.7.8: the notes' names and themes, and nothing else — what the control panel needs to call a
    // note by its title (it used to download the whole graph for that). A strict subset of
    // /api/graph, behind the same guard (viewerAllowed, above).
    if (p === "/api/titles") return json(res, 200, { notes: memory.costNotes().map((n) => ({ id: n.id, label: n.label, theme: n.theme })) });
    if (p === "/api/cost") return json(res, 200, { ...cost(), alwaysLoaded: alwaysLoaded(), findTime: findTimeNow(), engineSpeed: engineSpeed.summary(), clientTokens: clientTokensNow(), savingsByDay: readDailySavings(dataDir, { now: Date.now() }) });
    if (p === "/api/maintenance/events") return json(res, 200, memoryEventsNow());
    if (p === "/api/maintenance") { maintenanceEnsureStarted(); return json(res, 200, maintenanceStore.read()); }
    if (p === "/api/zones") {
      const z = zones.read();
      return json(res, 200, { ...z, themes: zonesLib.overview(config, memory.costNotes(), z.labels) });
    }
    if (p === "/api/view") return json(res, 200, view.publicView(views.read()));
    if (p === "/api/setup") return json(res, 200, setupNow(req, memoryServerNow(), memoryMaintenanceNow()));
    if (p.startsWith("/api/note/")) {
      let id;
      try { id = decodeURIComponent(p.slice("/api/note/".length)); }
      catch { return json(res, 400, { error: "bad note id" }); }
      const n = memory.note(id, { withBody: config.showBodies });
      return n ? json(res, 200, n) : json(res, 404, { error: "not found" });
    }
    if (p === "/api/stream") {
      if (streams >= STREAM_MAX) { json(res, 429, { error: "too many streams" }); return; }
      streams++;
      headers(res, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no", Connection: "keep-alive" });
      res.write("retry: 10000\n\n");
      const off = memory.subscribe(
        (evt) => res.write(`event: change\ndata: ${JSON.stringify(evt)}\n\n`),
        (evt) => res.write(`event: activity\ndata: ${JSON.stringify(evt)}\n\n`)
      );
      const beat = setInterval(() => res.write(": beat\n\n"), 25000);
      req.on("close", () => { off(); clearInterval(beat); streams--; });
      return;
    }
    return notFound(res);
  }
  // Real deployments (main(), below) start the scheduler right away ("runs ... at start"); a
  // caller that only uses createServer() directly (every Node test) gets it lazily instead, the
  // first time GET /api/maintenance is actually requested.
  httpServer.memglowStartMaintenance = maintenanceEnsureStarted;
  return httpServer;
}

/**
 * Environment for the CLI: when nothing is configured here (no MEMGLOW_CONFIG, no
 * ./memglow.config.json, no MEMORY_DIR), fall back to what `memglow init` wrote in ~/.memglow
 * (config file and token). An explicit setting always wins.
 */
function withInstalledDefaults(env = process.env, cwd = process.cwd()) {
  const home = env.MEMGLOW_HOME || path.join(os.homedir(), ".memglow");
  const out = { ...env };
  const installed = path.join(home, "memglow.config.json");
  if (!out.MEMGLOW_CONFIG && !out.MEMORY_DIR && !fs.existsSync(path.join(cwd, "memglow.config.json")) && fs.existsSync(installed)) {
    out.MEMGLOW_CONFIG = installed;
  }
  if (!out.MEMGLOW_TOKEN) {
    try {
      const t = fs.readFileSync(path.join(home, "token"), "utf8").trim();
      if (t.length >= 32) out.MEMGLOW_TOKEN = t;
    } catch { /* no token: live activity stays off */ }
  }
  return out;
}

function main(env = process.env) {
  // 0.4.9.1 (S2): last line of defence — an error escaping a handler is logged, not fatal.
  process.on("uncaughtException", (e) => { try { console.error("[memglow] unexpected error (kept running):", e && e.stack || e); } catch { /* ignore */ } });
  process.on("unhandledRejection", (e) => { try { console.error("[memglow] unhandled rejection (kept running):", e && e.stack || e); } catch { /* ignore */ } });
  const config = loadConfig(withInstalledDefaults(env));
  if (!fs.existsSync(config.memoryDir)) {
    console.error(`memglow: memory folder not found: ${config.memoryDir}\nRun \`memglow init\`, or set MEMORY_DIR to a folder of Markdown notes (try MEMORY_DIR=./demo/memory).`);
    process.exit(1);
  }
  const memory = createMemory({ dir: config.memoryDir, config, pollMs: config.pollMs });
  const server = createServer(config, memory);
  if (server.memglowStartMaintenance) server.memglowStartMaintenance();
  // A failed listen (EADDRINUSE…) must still end the process with an error (0.4.10.6b): the
  // uncaughtException handler above would otherwise swallow it.
  server.on("error", (e) => { console.error(`memglow: cannot listen on ${config.host}:${config.port}: ${e.message}`); process.exit(1); });
  return server.listen(config.port, config.host, () => {
    console.log(`memglow: ${config.memoryDir}`);
    if (isExposed(config) && !config.allowOpen) return console.error("\n" + closedMessage(config));
    if (isExposed(config)) console.error(`memglow: WARNING: listening on ${config.host} without a password (MEMGLOW_ALLOW_OPEN): whoever reaches port ${config.port} can read the notes.`);
    console.log(`memglow: open http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port}`);
    if (!config.token) console.log("memglow: MEMGLOW_TOKEN not set — /api/activity is disabled (live assistant activity off)");
    if (config.assistant.enabled) console.log(`memglow: assistant ON (provider ${config.assistant.provider}) — it only proposes; memglow writes what you approve, after a backup`);
  });
}

if (require.main === module) main();

module.exports = { createServer, main, withInstalledDefaults };
