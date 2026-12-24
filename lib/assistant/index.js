"use strict";
/**
 * memglow's optional assistant — "the AI proposes, memglow applies".
 *
 *   1. propose(noteId)  (or proposeRegroup(suggestionId), lib/assistant/regroup.js) the chosen provider (lib/assistant/providers) gets the note in its prompt,
 *                       with NO tool, and answers with a JSON proposal (lib/assistant/proposal.js);
 *   2. memglow validates it and computes the exact diff of every file (lib/assistant/diff.js);
 *   3. confirm(jobId)   the "Apply" button asks for a one-time confirmation token (random 256 bits,
 *                       2 minutes, single use, bound to this proposal; only its hash is kept);
 *   4. apply(jobId, t)  checks the token, checks that no file changed since the proposal, backs up
 *                       (lib/assistant/backup.js: git snapshot or copy) — if the backup fails nothing
 *                       is written — then writes atomically;
 *   5. undo(jobId)      restores the backup (only the files still as memglow left them).
 *
 * One job at a time. Starts are rate limited. Logs carry ids, states and durations, never note
 * text nor the AI's answer. No HTTP here (server.js mounts the routes).
 */
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const providers = require("./providers");
const proposal = require("./proposal");
const regroup = require("./regroup");
const tidy = require("./tidy");
const errorCodes = require("./error-codes");
const failureCause = require("../failure-cause");
const indexTrim = require("../index-trim");
const zonesLib = require("../zones");
const { themeResolver } = require("../memory");
const backup = require("./backup");
const { diffLines } = require("./diff");
const { looksSecret, maskSecrets } = require("../memory");
const archive = require("../archive");
const { dayOf } = require("../cost");

const TOKEN_TTL = 2 * 60 * 1000;
const PROPOSAL_TTL = 30 * 60 * 1000;
const STARTS_MAX = 6;            // provider runs per 10 minutes
const STARTS_WINDOW = 10 * 60 * 1000;
const HISTORY = 5;               // applied jobs kept for Undo
const EXTRA_MAX = 1000;          // characters of optional user instructions
const ARCHIVE_KEYS_MAX = 100;    // sections in one archive proposal

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

function createAssistant({ config, memory, dataDir, env = process.env, fetchImpl, usage = null, costItem, suggestion = () => null, onRefused = () => {}, archiveReport = () => null, protectedIds = () => [], groupName = (t) => t, log = (m) => console.log("[memglow] assistant " + m) }) {
  const resolver = themeResolver(config);
  // Protected groups, read at each request (the user may change them in Settings at any time).
  const zoneOpts = () => ({ resolver, protect: protectedIds() || [], name: groupName });
  const protectedLine = () => zonesLib.promptLine(protectedIds() || [], groupName);
  // Read at each use: Settings → AI settings may change the assistant's settings while it runs
  // (lib/setup.js updates config.assistant in place).
  const acNow = () => config.assistant || {};
  const ac = acNow();
  const defaultProvider = () => providers.get(acNow().provider) || providers.get("claude-code");
  const workDir = dataDir ? path.join(dataDir, "assistant-work") : null;
  const ctxOf = (p = defaultProvider()) => ({ config: providers.configFor(acNow(), p.id), env, dataDir, workDir, fetch: fetchImpl, providerId: p.id });
  /** Time limit of one run: the provider's own (AI settings), else the assistant's, 1-60 minutes. */
  const timeoutOf = (p) => Math.max(1, Math.min(60, Number(ctxOf(p).config.timeoutMinutes) || Number(acNow().timeoutMinutes) || 10)) * 60 * 1000;
  /**
   * Runs a provider and counts the request for the usage box of AI settings (lib/setup.js usage
   * store): provider id, day, characters sent and received. Never any text.
   */
  function runProvider(prov, request) {
    return Promise.resolve()
      .then(() => prov.run(ctxOf(prov), request))
      .catch((e) => ({ ok: false, error: "provider error: " + String(e && e.message || e).slice(0, 200) }))
      .then((r) => {
        if (usage) {
          try { usage.add({ provider: prov.id, ok: !!(r && r.ok), inChars: String(request.system || "").length + String(request.prompt || "").length, outChars: String((r && r.text) || "").length }); } catch { /* counting never fails a run */ }
        }
        return r;
      });
  }
  // An API key written in memglow.config.json: refused (only its field name is ever shown).
  const keyInConfig = Array.isArray(ac.keyInConfig) && ac.keyInConfig.length
    ? "Refused: memglow.config.json contains " + ac.keyInConfig.join(", ") + ". Remove it — memglow reads an API key only from the environment variable MEMGLOW_ASSISTANT_API_KEY (or the one named in assistant.apiKeyEnv) or from the file assistant-api-key in its data folder (chmod 600)."
    : "";
  if (keyInConfig) log("disabled: an API key field is present in the config file (" + ac.keyInConfig.join(", ") + ")");
  let job = null;           // current job
  const history = [];       // applied jobs (newest first), for Undo
  const tokens = new Map(); // jobId → { hash, exp }
  const starts = [];
  const listeners = new Set();

  function emit(evt) { for (const f of listeners) { try { f(evt); } catch { /* a closed stream */ } } }
  function subscribe(f) { listeners.add(f); return () => listeners.delete(f); }

  /** Why memglow cannot write anything for the user here, whatever the AI (null = it can). */
  function blockedWrite() {
    if (keyInConfig) return keyInConfig;
    if (!config.showBodies) return "MEMGLOW_SHOW_BODIES is false: the assistant needs to show you the exact changes before anything is written.";
    if (!dataDir) return "No data folder: memglow needs MEMGLOW_DATA_DIR (outside the notes) for backups.";
    return null;
  }
  /** Why the assistant cannot run here (null = it can). */
  function blocked(p = defaultProvider()) {
    const w = blockedWrite();
    if (w) return w;
    const d = p.detect(ctxOf(p));
    if (!p.implemented || !d.available) return d.reason || "This provider is not available.";
    return null;
  }

  function maskLine(s) { return looksSecret(s) ? "[line hidden: looks like a secret]" : s; }
  function publicFiles(files) {
    return files.map((f) => {
      const d = diffLines(f.before, f.after);
      return { rel: f.rel, kind: f.kind, role: f.role, added: d.added, removed: d.removed, hunks: d.hunks.map((h) => ({ lines: h.lines.map((l) => ({ t: l.t, s: maskLine(l.s) })) })) };
    });
  }
  function publicJob(j) {
    if (!j) return null;
    return {
      id: j.id, kind: j.kind || "split", target: j.target || "", archive: j.archive || null, keep: j.keep || [],
      state: j.state, note: j.note, provider: j.provider, startedAt: j.startedAt, finishedAt: j.finishedAt || null,
      chars: j.chars || 0, error: j.error || "", cause: j.cause || null, errors: j.errors || [], errorCodes: errorCodes.codesFor(j.errors, j.errorCodes), warnings: j.warnings || [], notes: j.notes || "",
      files: j.publicFiles || [], gain: j.gain || null, expiresAt: j.state === "proposed" ? j.proposedAt + PROPOSAL_TTL : null,
      backup: j.backup ? { kind: j.backup.kind, ref: j.backup.ref ? j.backup.ref.slice(0, 12) : "", dir: j.backup.kind === "copy" ? j.backup.dir : "" } : null,
      undo: j.undo || null,
    };
  }
  // 0.7.11: what failed lately, so "Do it with AI" does not keep asking an AI that cannot answer.
  //   limit     the provider's usage limit, until the reset time it announced (every kind of job waits)
  //   failures  kind:target -> { code, count, t }: the same note failing the same way again and again
  let limit = null;
  const failures = new Map();
  const REPEAT_AFTER = 3, REPEAT_WAIT_MS = 6 * 3600000;
  const cause = (c) => ({ code: c.code, params: c.params, plain: c.plain });
  /** The provider failed: say why in plain words and remember it. → extra fields for the "failed" state. */
  function providerFailed(j, error) {
    const c = failureCause.classify(error);
    if (c.kind === "limit") limit = { until: c.until, cause: cause(c) };
    else {
      const k = (j.kind || "split") + ":" + (j.target || ""), prev = failures.get(k);
      failures.set(k, { code: c.code, count: prev && prev.code === c.code ? prev.count + 1 : 1, t: Date.now() });
    }
    return { error: error || "failed", cause: cause(c) };
  }
  /** A refusal when asking now cannot work: the usage limit has not reset, or this note failed the same way 3 times in a row lately. */
  function coolRefusal(kind, target) {
    const now = Date.now();
    if (limit && now < limit.until) {
      return { ok: false, code: 429, error: limit.cause.plain, cause: limit.cause, retryAt: limit.until };
    }
    const f = failures.get(kind + ":" + (target || ""));
    if (f && f.count >= REPEAT_AFTER && now - f.t < REPEAT_WAIT_MS) {
      const c = failureCause.repeated(f.count);
      return { ok: false, code: 429, error: c.plain, cause: cause(c), retryAt: f.t + REPEAT_WAIT_MS };
    }
    return null;
  }
  function status() {
    const why = blocked();
    return {
      enabled: true,
      available: !why,
      reason: why || "",
      provider: { id: defaultProvider().id, label: defaultProvider().label },
      providers: providers.list((id) => ctxOf(providers.get(id))),
      busy: !!(job && (job.state === "running" || job.state === "applying")),
      job: publicJob(job),
      archive: { ready: !blockedWrite(), reason: blockedWrite() || "" },
      history: history.map((j) => ({ id: j.id, kind: j.kind || "split", note: j.note, finishedAt: j.finishedAt, state: j.state, undo: j.undo || null, files: (j.changes || []).map((c) => ({ rel: c.rel, kind: c.kind })) })),
    };
  }
  function setState(j, state, extra = {}) {
    if (state === "proposed") failures.delete((j.kind || "split") + ":" + (j.target || ""));
    Object.assign(j, extra, { state });
    emit({ type: "job", job: publicJob(j) });
  }
  function busy() { return !!(job && (job.state === "running" || job.state === "applying")); }

  /** The provider asked for (the panel may pick another one than the configured one: only a known, ready one). */
  function pick(wanted) {
    const prov = wanted ? providers.get(String(wanted)) : defaultProvider();
    if (!prov) return { error: { ok: false, code: 400, error: "Unknown provider." } };
    const why = blocked(prov);
    if (why) return { error: { ok: false, code: 503, error: why } };
    if (busy()) return { error: { ok: false, code: 409, error: "The assistant is already working." } };
    return { prov };
  }
  function rateOk(now) {
    while (starts.length && now - starts[0] > STARTS_WINDOW) starts.shift();
    if (starts.length >= STARTS_MAX) return false;
    starts.push(now);
    return true;
  }

  /** Starts a proposal for one note. → { ok, job } | { ok: false, code, error } */
  function propose(noteId, { extra = "", provider: wanted = "" } = {}) {
    const { prov, error } = pick(wanted);
    if (error) return error;
    const item = typeof noteId === "string" ? costItem(noteId) : null;
    const meta = item ? memory.note(noteId, { withBody: false }) : null;
    const rel = meta ? memory.fileOf(noteId) : null;
    if (!item || !meta || !rel) return { ok: false, code: 404, error: "This note is not one Memory cost suggests splitting." };
    const now = Date.now();
    { const c = coolRefusal("split", meta.id); if (c) return c; }
    if (!rateOk(now)) return { ok: false, code: 429, error: "Too many requests: try again in a few minutes." };
    let req;
    try {
      req = proposal.buildRequest({
        memoryDir: config.memoryDir,
        note: { id: meta.id, rel, label: meta.label, theme: meta.theme, subtheme: meta.subtheme, folder: meta.folder },
        incoming: meta.incoming.map((id) => ({ id, rel: memory.fileOf(id) })).filter((x) => x.rel),
        existingIds: memory.ids(),
        item, extra: String(extra || "").slice(0, EXTRA_MAX), chunkTokens: config.splitChunkTokens, groupName: groupName(meta.theme),
        protectedLine: protectedLine(),
      });
    } catch (e) {
      return { ok: false, code: 500, error: "Cannot read the note." };
    }
    return start(prov, req, { kind: "split", target: meta.id, note: { id: meta.id, label: meta.label } }, now);
  }

  /**
   * Starts a regroup proposal for one organisation suggestion (lib/organise.js), by its id. Only the
   * notes memglow listed in that suggestion can be moved; only metadata is sent (no note body).
   */
  function proposeRegroup(suggestionId, { extra = "", provider: wanted = "" } = {}) {
    const { prov, error } = pick(wanted);
    if (error) return error;
    const s = typeof suggestionId === "string" ? suggestion(suggestionId) : null;
    if (!s) return { ok: false, code: 404, error: "This is not one of the current organisation suggestions." };
    const notes = [];
    for (const n of s.notes) {
      const meta = memory.note(n.id, { withBody: false });
      const rel = meta ? memory.fileOf(n.id) : null;
      if (!meta || !rel || meta.theme !== s.theme) return { ok: false, code: 409, error: "The notes changed since: reload Memory cost." };
      notes.push({ id: meta.id, rel, label: meta.label, description: meta.description, subtheme: meta.subtheme });
    }
    const now = Date.now();
    { const c = coolRefusal("regroup", suggestionId); if (c) return c; }
    if (!rateOk(now)) return { ok: false, code: 429, error: "Too many requests: try again in a few minutes." };
    const all = memory.ids().map((id) => ({ id, rel: memory.fileOf(id) })).filter((x) => x.rel);
    // Folders of this group: the folders of its notes (the AI may only pick one of them).
    const folders = new Set();
    const subs = new Set();
    for (const n of memory.costNotes()) {
      if (n.theme !== s.theme) continue;
      folders.add(n.folder || "");
      if (n.subtheme) subs.add(n.subtheme);
    }
    let req;
    try {
      req = regroup.buildRequest({
        memoryDir: config.memoryDir, suggestion: s, notes, allNotes: all, folders: [...folders].sort(),
        groupName: groupName(s.theme), protectedLine: protectedLine(), extra: String(extra || "").slice(0, EXTRA_MAX),
        existingSubthemes: [...subs].sort(),
      });
    } catch (e) {
      return { ok: false, code: 500, error: "Cannot read the notes." };
    }
    return start(prov, req, { kind: "regroup", target: s.id, note: { id: s.id, label: s.notes.length + " notes about " + s.topic, count: s.notes.length, topic: s.topic } }, now);
  }

  function start(prov, req, { kind, target, note }, now) {
    const j = { id: crypto.randomBytes(8).toString("hex"), kind, target, state: "running", note, provider: prov.id, startedAt: now, chars: 0, req };
    if (job && job.state === "proposed") tokens.delete(job.id);
    job = j;
    j.abort = new AbortController();
    log(`${j.id}: proposal requested (provider ${prov.id})`);
    emit({ type: "job", job: publicJob(j) });
    let lastEmit = 0;
    const timeoutMs = timeoutOf(prov);
    runProvider(prov, {
        system: req.system, prompt: req.prompt, signal: j.abort.signal, timeoutMs,
        onText(t) {
          j.chars += t.length;
          const n = Date.now();
          if (n - lastEmit > 300) { lastEmit = n; emit({ type: "progress", id: j.id, chars: j.chars }); }
        },
      })
      .then((r) => {
        j.finishedAt = Date.now();
        const secs = ((j.finishedAt - j.startedAt) / 1000).toFixed(1);
        if (j.state !== "running") return; // cancelled meanwhile
        if (!r.ok) { log(`${j.id}: provider failed after ${secs} s`); return setState(j, j.abort.signal.aborted ? "cancelled" : "failed", providerFailed(j, r.error)); }
        let obj;
        try { obj = proposal.parseAnswer(r.text); } catch (e) { log(`${j.id}: answer rejected (not JSON) after ${secs} s`); return setState(j, "invalid", { errors: [e.message] }); }
        let v;
        try {
          v = req.kind === "regroup"
            ? regroup.validate(obj, req.ctx, { resolver, zone: zoneOpts() })
            : proposal.validate(obj, req.ctx, { allowMissingLines: acNow().allowMissingLines || 0, zone: zoneOpts() });
        } catch (e) { v = { ok: false, errors: ["validation error: " + e.message.slice(0, 200)], warnings: [] }; }
        if (!v.ok) {
          log(`${j.id}: proposal refused (${v.errors.length} problem(s)) after ${secs} s`);
          // Nothing to change: this suggestion is void — it is not offered again (lib/organise.js createRefusedStore).
          if (req.kind === "regroup" && (v.codes || []).some((c) => c && c.code === "regroup-nothing")) { try { onRefused(j.target); } catch { /* best effort */ } }
          return setState(j, "invalid", { errors: v.errors.slice(0, 20), errorCodes: (v.codes || []).slice(0, 20), warnings: v.warnings });
        }
        j.files = v.files;
        log(`${j.id}: proposal ready (${v.files.length} file(s)) after ${secs} s`);
        setState(j, "proposed", { proposedAt: Date.now(), publicFiles: publicFiles(v.files), gain: v.gain, warnings: v.warnings, notes: v.notes });
      });
    return { ok: true, job: publicJob(j) };
  }

  // ---- archive tier (lib/archive.js) ----

  function noteInfo(id) {
    const rel = memory.fileOf(id);
    const n = rel ? memory.note(id, { withBody: false }) : null;
    return n ? { id: n.id, rel, theme: n.theme, label: n.label } : null;
  }
  function startOk() { return rateOk(Date.now()); }

  // ---- tidy tier (lib/hub-spoke.js, lib/assistant/tidy.js) ----

  /** The current index note's id (lib/memory.js's `theme === "index"`), or null. */
  function indexNoteId() {
    const idx = memory.costNotes().find((n) => n.theme === "index");
    return idx ? idx.id : null;
  }

  /**
   * "Tidy into hub and spoke": deterministic fixes only (index lines whose hook moves to the hub,
   * pure link-list lines, missing uplinks/hub lines), finished in this same call.
   *
   * NO AI CALL, on purpose (2026-12-20). The review used to ask the user's AI which [[links]]
   * sitting inside a sentence to take out; memglow no longer edits a line that holds prose
   * (zero loss, lib/assistant/tidy.js), so no answer could change anything: asking would only
   * spend tokens. `ai`/`provider` from an older page are accepted and ignored. Those
   * cross-links are left alone and counted in the message shown to the user.
   */
  function proposeTidy() {
    const w = blockedWrite();
    if (w) return { ok: false, code: 503, error: w };
    if (busy()) return { ok: false, code: 409, error: "The assistant is already working." };
    { const c = coolRefusal("tidy", ""); if (c) return c; }
    if (!startOk()) return { ok: false, code: 429, error: "Too many requests: try again in a few minutes." };
    const now = Date.now();
    let built;
    try {
      const notes = memory.costNotes().map((n) => ({ id: n.id, label: n.label, rel: n.rel }));
      built = tidy.plan({ memoryDir: config.memoryDir, notes, indexId: indexNoteId() });
    } catch (e) {
      return { ok: false, code: 500, error: "Cannot read the notes." };
    }
    const j = { id: crypto.randomBytes(8).toString("hex"), kind: "tidy", state: "running", note: { id: "", label: "memory structure" }, provider: "", startedAt: now, chars: 0, tidy: built };
    if (job && job.state === "proposed") tokens.delete(job.id);
    job = j;
    log(`${j.id}: tidy proposal requested (${built.ambiguous.length} cross-link(s) inside sentences left as is, no AI)`);
    finishTidy(j, built.ambiguous.length ? `${built.ambiguous.length} cross-link(s) inside sentences left untouched: memglow never rewrites a sentence.` : "");
    return { ok: true, job: publicJob(j) };
  }

  /** Builds the final files from the plan's edits, runs the checks, and shows the diff. */
  function finishTidy(j, extraNote) {
    const built = j.tidy;
    const files = tidy.filesFromEdits(built.edits);
    j.finishedAt = Date.now();
    if (!files.length) {
      log(`${j.id}: nothing to tidy`);
      return setState(j, "invalid", { errors: ["Nothing to tidy: the memory already follows hub and spoke."], errorCodes: [{ code: "tidy-nothing", params: {} }], warnings: built.warnings });
    }
    const zerr = zonesLib.checkFiles(files, zoneOpts());
    if (zerr.length) { log(`${j.id}: tidy plan refused by protected groups`); return setState(j, "invalid", { errors: zerr.map((e) => "protected groups: " + e) }); }
    // Hard zero-loss check, before anything is shown or can be approved (lib/assistant/tidy.js).
    const lost = tidy.checkZeroLoss(files, built.edits);
    if (lost.length) {
      log(`${j.id}: tidy plan refused by the zero-loss check (${lost.length} file(s))`);
      return setState(j, "invalid", { errors: lost.map((e) => e.text), errorCodes: lost.map((e) => ({ code: e.code, params: e.params })), warnings: built.warnings });
    }
    j.files = files;
    const note = extraNote || `${files.length} note(s) adjusted to follow hub and spoke.`;
    log(`${j.id}: tidy proposal ready (${files.length} file(s))`);
    setState(j, "proposed", { proposedAt: Date.now(), publicFiles: publicFiles(files), warnings: built.warnings, notes: note });
  }

  // ---- index trim tier (lib/index-trim.js) ----

  /**
   * "Trim the index" (lib/index-trim.js): fully deterministic, no AI, no provider — same template
   * as `proposeTidy`'s/`proposeArchive`'s no-AI path, finished in the same call. Reads only the
   * index note and the (few) notes its own candidate lines name (`candidateTargets`), never the
   * whole memory. `maxChars` lets the caller override `config.indexTrimMaxChars` for one request.
   */
  function proposeIndexTrim({ maxChars } = {}) {
    const w = blockedWrite();
    if (w) return { ok: false, code: 503, error: w };
    if (busy()) return { ok: false, code: 409, error: "The assistant is already working." };
    { const c = coolRefusal("indexTrim", ""); if (c) return c; }
    if (!startOk()) return { ok: false, code: 429, error: "Too many requests: try again in a few minutes." };
    const idxId = indexNoteId();
    if (!idxId) return { ok: false, code: 409, error: "No index note found." };
    const rel = memory.fileOf(idxId);
    if (!rel) return { ok: false, code: 404, error: "The index note could not be found." };
    let indexText;
    try { indexText = fs.readFileSync(path.join(config.memoryDir, rel), "utf8"); }
    catch { return { ok: false, code: 500, error: "Cannot read the index note." }; }
    const chars = Number.isFinite(maxChars) && maxChars >= 30 && maxChars <= 1000 ? Math.floor(maxChars) : (config.indexTrimMaxChars || indexTrim.DEFAULT_MAX_CHARS);
    const archiveFolder = (config.archive && config.archive.folder) || "archive";
    const notes = [];
    for (const id of indexTrim.candidateTargets(indexText)) {
      const r = memory.fileOf(id);
      // Never the archive folder: its notes are memglow's own, never a place to add a description to.
      if (!r || r === rel || r.startsWith(archiveFolder + "/")) continue;
      let text;
      try { text = fs.readFileSync(path.join(config.memoryDir, r), "utf8"); } catch { continue; }
      notes.push({ id, rel: r, text });
    }
    const now = Date.now();
    const j = { id: crypto.randomBytes(8).toString("hex"), kind: "indexTrim", state: "running", note: { id: idxId, label: "the memory index" }, provider: "", startedAt: now, chars: 0 };
    if (job && job.state === "proposed") tokens.delete(job.id);
    job = j;
    log(`${j.id}: index-trim proposal requested (maxChars ${chars})`);
    const plan = indexTrim.planIndexTrim({ indexText, notes, maxChars: chars });
    finishIndexTrim(j, rel, indexText, plan);
    return { ok: true, job: publicJob(j) };
  }

  /** Builds the exact files (the index note, and any note that also gets a `description:` line). */
  function finishIndexTrim(j, rel, indexText, plan) {
    j.finishedAt = Date.now();
    if (!plan.lines.length) {
      log(`${j.id}: nothing to trim`);
      return setState(j, "invalid", {
        errors: ["Nothing to trim: every index line is already short enough, or its dropped detail is not (yet) in the linked note."],
        errorCodes: [{ code: "trim-nothing", params: {} }],
        warnings: plan.skipped.map((s) => `line ${s.lineNo + 1}: ${s.reason}`),
      });
    }
    const files = [{ rel, kind: "modify", role: "index-trim", before: indexText, after: plan.indexAfter, beforeHash: backup.sha(indexText) }];
    for (const m of plan.movedDescriptions) files.push({ rel: m.rel, kind: "modify", role: "index-trim", before: m.before, after: m.after, beforeHash: backup.sha(m.before) });
    const zerr = zonesLib.checkFiles(files, zoneOpts());
    if (zerr.length) { log(`${j.id}: index-trim plan refused by protected groups`); return setState(j, "invalid", { errors: zerr.map((e) => "protected groups: " + e) }); }
    j.files = files;
    const moved = plan.movedDescriptions.length;
    const saved = plan.tokensBefore - plan.tokensAfter;
    const notes = `${plan.lines.length} index line(s) shortened, ≈${saved} token(s) saved per session`
      + (moved ? `; ${moved} note(s) get the full original hook as their description.` : ".")
      + (plan.skipped.length ? ` ${plan.skipped.length} line(s) left as is (detail not found in the note, or an unresolved link).` : "");
    log(`${j.id}: index-trim proposal ready (${files.length} file(s), ≈${saved} token(s)/session saved)`);
    setState(j, "proposed", {
      proposedAt: Date.now(), publicFiles: publicFiles(files), warnings: [], notes,
      gain: { tokensBefore: plan.tokensBefore, tokensAfter: plan.tokensAfter, saved },
    });
  }

  /**
   * Proposal to archive dormant sections. `keys` = sections chosen in Memory cost, taken ONLY from
   * the current dormancy report. Without `ai`, memglow builds the move at once (deterministic: it is
   * a verbatim move, no judgement needed). With `ai`, the provider first REVIEWS the list (titles,
   * sizes, last read day, a few lines of each, secrets masked) and answers which ones to archive;
   * memglow then builds the move itself — the AI never writes any file content.
   */
  function proposeArchive(keys, { ai = false, provider: wanted = "" } = {}) {
    const w = blockedWrite();
    if (w) return { ok: false, code: 503, error: w };
    if (busy()) return { ok: false, code: 409, error: "The assistant is already working." };
    if (!Array.isArray(keys) || !keys.length || keys.length > ARCHIVE_KEYS_MAX || keys.some((k) => typeof k !== "string" || !/^[0-9a-f]{16}$/.test(k))) {
      return { ok: false, code: 400, error: "Choose at least one section." };
    }
    let rep = null;
    try { rep = archiveReport(); } catch { rep = null; }
    if (!rep || !rep.available) return { ok: false, code: 409, error: rep && rep.reason ? "Archive: " + rep.reason + "." : "No dormant section to archive." };
    const byKey = new Map(rep.sections.map((x) => [x.key, x]));
    const chosen = [...new Set(keys)].map((k) => byKey.get(k));
    if (chosen.some((x) => !x)) return { ok: false, code: 409, error: "A section is no longer dormant, or changed: refresh Memory cost and choose again." };
    let prov = null;
    if (ai) {
      prov = wanted ? providers.get(String(wanted)) : defaultProvider();
      if (!prov) return { ok: false, code: 400, error: "Unknown provider." };
      const why = blocked(prov);
      if (why) return { ok: false, code: 503, error: why };
    }
    { const c = coolRefusal("archive", ""); if (c) return c; }
    if (!startOk()) return { ok: false, code: 429, error: "Too many requests: try again in a few minutes." };
    const now = Date.now();
    const j = { id: crypto.randomBytes(8).toString("hex"), kind: "archive", state: "running", note: { id: "", label: chosen.length + " dormant section" + (chosen.length === 1 ? "" : "s") }, provider: prov ? prov.id : "", startedAt: now, chars: 0 };
    if (job && job.state === "proposed") tokens.delete(job.id);
    job = j;
    log(`${j.id}: archive proposal requested (${chosen.length} section(s), ${prov ? "provider " + prov.id : "no AI"})`);
    if (!prov) { finishArchive(j, chosen, [], ""); return { ok: true, job: publicJob(j) }; }

    const items = chosen.map((section, i) => ({ id: "s" + (i + 1), section }));
    const excerpt = (x) => {
      const body = memory.rawBody(x.note);
      const b = body == null ? null : archive.blocksOf(body).find((y) => archive.keyOf(x.note, y.text) === x.key);
      if (!b) return "";
      return maskSecrets(b.text.split("\n").slice(1).filter((l) => l.trim()).slice(0, 6).join("\n")).slice(0, 600);
    };
    const req = archive.buildSelectionRequest(items, excerpt);
    j.abort = new AbortController();
    emit({ type: "job", job: publicJob(j) });
    let lastEmit = 0;
    const timeoutMs = timeoutOf(prov);
    runProvider(prov, {
        system: req.system, prompt: req.prompt, signal: j.abort.signal, timeoutMs,
        onText(t) {
          j.chars += t.length;
          const n = Date.now();
          if (n - lastEmit > 300) { lastEmit = n; emit({ type: "progress", id: j.id, chars: j.chars }); }
        },
      })
      .then((r) => {
        j.finishedAt = Date.now();
        if (j.state !== "running") return;
        if (!r.ok) { log(`${j.id}: provider failed`); return setState(j, j.abort.signal.aborted ? "cancelled" : "failed", providerFailed(j, r.error)); }
        let obj;
        try { obj = proposal.parseAnswer(r.text); } catch (e) { return setState(j, "invalid", { errors: [e.message] }); }
        const v = archive.validateSelection(obj, new Map(items.map((i) => [i.id, i.section])));
        const keep = v.keep.map((k) => ({ note: k.section.note, label: k.section.label, title: k.section.title, why: k.why }));
        if (!v.ok) { log(`${j.id}: archive review refused (${v.errors.length} problem(s))`); return setState(j, "invalid", { errors: v.errors.slice(0, 20), keep, notes: v.notes || "" }); }
        finishArchive(j, v.chosen, keep, v.notes);
      });
    return { ok: true, job: publicJob(j) };
  }

  /** Builds and checks the exact files (lib/archive.js), then shows them. Nothing is written here. */
  function finishArchive(j, chosen, keep, notes) {
    const mem = config.memoryDir;
    let plan;
    try {
      plan = archive.planArchive({
        memoryDir: mem, picks: chosen.map((x) => ({ note: x.note, key: x.key })), settings: config.archive, themes: config.themes,
        today: dayOf(Date.now()), noteInfo, existingIds: memory.ids(),
      });
    } catch (e) { plan = { ok: false, errors: ["cannot prepare the archive: " + String(e.message).slice(0, 200)] }; }
    if (plan.ok) {
      const errs = archive.checkArchivePlan({ files: plan.files, moved: plan.moved, memoryDir: mem, noteTheme: (id) => (noteInfo(id) || {}).theme, knownIds: memory.ids() });
      if (errs.length) plan = { ok: false, errors: errs };
    }
    if (plan.ok) {
      // Protected groups: checked here and again at Apply, as for every other proposal.
      const zerr = zonesLib.checkFiles(plan.files, zoneOpts());
      if (zerr.length) plan = { ok: false, errors: zerr.map((e) => "protected groups: " + e) };
    }
    j.finishedAt = Date.now();
    if (!plan.ok) { log(`${j.id}: archive plan refused (${plan.errors.length} problem(s))`); return setState(j, "invalid", { errors: plan.errors.slice(0, 20), keep, notes }); }
    j.files = plan.files;
    j.moved = plan.moved;
    log(`${j.id}: archive proposal ready (${plan.moved.length} section(s), ${plan.files.length} file(s))`);
    setState(j, "proposed", {
      proposedAt: Date.now(), publicFiles: publicFiles(plan.files), keep, notes: notes || "", warnings: [],
      archive: {
        moved: plan.moved.map((m) => ({ note: m.note, heading: maskLine(m.heading), archive: m.archive, tokens: m.tokens })),
        gain: plan.gain,
      },
    });
  }

  function find(id) {
    if (job && job.id === id) return job;
    return history.find((j) => j.id === id) || null;
  }

  /** One-time confirmation token for applying the current proposal. */
  function confirm(id) {
    const j = find(id);
    if (!j || j.state !== "proposed") return { ok: false, code: 409, error: "There is no proposal to apply." };
    if (Date.now() - j.proposedAt > PROPOSAL_TTL) return { ok: false, code: 409, error: "This proposal expired: ask again." };
    const token = crypto.randomBytes(32).toString("hex");
    tokens.set(j.id, { hash: sha(token), exp: Date.now() + TOKEN_TTL });
    return { ok: true, token, expiresIn: TOKEN_TTL / 1000 };
  }

  function apply(id, token) {
    const j = find(id);
    const t = j ? tokens.get(j.id) : null;
    if (j) tokens.delete(j.id); // single use: consumed by any attempt, right or wrong
    if (!j || !t || typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token) || !crypto.timingSafeEqual(sha(token), t.hash) || Date.now() > t.exp) {
      return { ok: false, code: 403, error: "Confirmation missing, wrong or expired: click Apply again." };
    }
    if (j.state !== "proposed") return { ok: false, code: 409, error: "There is no proposal to apply." };
    if (busy()) return { ok: false, code: 409, error: "The assistant is already working." };
    setState(j, "applying");
    const mem = config.memoryDir;
    // Protected groups may have changed since the proposal: check again.
    const zerr = zonesLib.checkFiles(j.files, zoneOpts());
    if (zerr.length) { setState(j, "failed", { error: "Refused by the protected groups, nothing was written: " + zerr[0] }); return { ok: false, code: 409, error: j.error }; }
    // Nothing changed since the proposal?
    for (const f of j.files) {
      let now = null;
      try { now = fs.readFileSync(path.join(mem, f.rel), "utf8"); } catch { /* missing */ }
      const ok = f.kind === "create" ? now == null : now != null && backup.sha(now) === f.beforeHash;
      if (!ok) { setState(j, "failed", { error: `${f.rel} changed since the proposal: nothing was written. Ask again.` }); return { ok: false, code: 409, error: j.error }; }
      const r = path.relative(path.resolve(mem), path.resolve(mem, f.rel));
      if (!r || r.startsWith("..") || path.isAbsolute(r)) { setState(j, "failed", { error: "A file is outside the notes folder: nothing was written." }); return { ok: false, code: 409, error: j.error }; }
    }
    // An archive plan is checked once more, right before writing (lib/archive.js checkArchivePlan).
    if (j.kind === "archive") {
      const errs = archive.checkArchivePlan({ files: j.files, moved: j.moved || [], memoryDir: mem, noteTheme: (id) => (noteInfo(id) || {}).theme, knownIds: memory.ids() });
      if (errs.length) { setState(j, "failed", { error: "Nothing was written: " + errs[0] }); return { ok: false, code: 409, error: j.error }; }
    }
    let b;
    try {
      b = backup.create({ memoryDir: mem, dataDir, jobId: j.id, files: j.files, mode: acNow().backup || "auto" });
    } catch (e) {
      log(`${j.id}: backup failed, nothing written`);
      setState(j, "failed", { error: "Backup failed, nothing was written: " + e.message });
      return { ok: false, code: 500, error: j.error };
    }
    const written = [];
    // New files first, then changes, then old places of moved notes (removed only once their new
    // copy exists): a failure part-way never loses a note.
    const order = j.files.filter((f) => f.kind === "create").concat(j.files.filter((f) => f.kind === "modify"), j.files.filter((f) => f.kind === "delete"));
    // The memory server writes in the same folder: each file is looked at again right before it is
    // written, removed or put back, so a note edited since the first check is never overwritten.
    const read = (f) => { try { return fs.readFileSync(path.join(mem, f.rel), "utf8"); } catch (e) { if (e && e.code === "ENOENT") return null; throw e; } };
    try {
      for (const f of order) {
        const file = path.join(mem, f.rel);
        const now = read(f);
        if (f.kind === "create" ? now != null : now == null || backup.sha(now) !== f.beforeHash) throw Object.assign(new Error("changed meanwhile"), { code: "CHANGED", rel: f.rel });
        if (f.kind === "delete") fs.unlinkSync(file);
        else {
          if (f.kind === "create") fs.mkdirSync(path.dirname(file), { recursive: true });
          backup.writeAtomic(file, f.after, { create: f.kind === "create" });
        }
        written.push(f);
      }
    } catch (e) {
      // Roll back what was written, except a file someone else changed since; the backup stays.
      const kept = [];
      for (const f of written.reverse()) {
        try {
          const file = path.join(mem, f.rel);
          if (f.kind === "delete") { backup.writeAtomic(file, f.before, { create: true }); continue; } // refuses a file that came back
          const now = read(f);
          if (now == null || backup.sha(now) !== backup.sha(f.after)) { kept.push(f.rel); continue; }
          if (f.kind === "create") fs.unlinkSync(file);
          else backup.writeAtomic(file, f.before);
        } catch { kept.push(f.rel); }
      }
      const changed = e.code === "CHANGED";
      const left = kept.length ? ` Not rolled back, changed by someone else meanwhile or not writable: ${kept.join(", ")}; the previous versions are in the backup.` : "";
      log(`${j.id}: ${changed ? "a note changed meanwhile" : "write failed"}, rolled back${kept.length ? ` except ${kept.length} file(s)` : ""}`);
      setState(j, "failed", { error: (changed ? `${e.rel} changed while the proposal was being applied; the other changes were rolled back. Ask again.` : "Writing failed (" + (e.code || "error") + "); the changes were rolled back.") + left, backup: b });
      return { ok: false, code: changed ? 409 : 500, error: j.error };
    }
    j.changes = j.files.map((f) => ({ rel: f.rel, kind: f.kind, afterHash: backup.sha(f.after).toString(), ...(f.movedTo ? { movedTo: f.movedTo } : {}) }));
    backup.record(b, { job: j.id, note: j.note.id, provider: j.provider, at: new Date().toISOString(), backup: { kind: b.kind, ref: b.ref || null }, changes: j.changes.map((c) => ({ ...c, beforeHash: (j.files.find((f) => f.rel === c.rel) || {}).beforeHash })) });
    j.files = j.files.map((f) => ({ rel: f.rel, kind: f.kind })); // drop contents from memory
    j.req = null;
    j.moved = null;
    j.tidy = null; // drop the working copies of every note it read (tidy jobs only)
    j.finishedAt = Date.now();
    history.unshift(j);
    if (history.length > HISTORY) history.pop();
    log(`${j.id}: applied (${j.changes.length} file(s), backup ${b.kind})`);
    setState(j, "applied", { backup: b });
    try { memory.scan(); } catch { /* the poller will see it */ }
    return { ok: true, job: publicJob(j) };
  }

  function undo(id) {
    const j = find(id);
    if (!j || j.state !== "applied" || !j.backup) return { ok: false, code: 409, error: "Nothing to undo." };
    if (busy()) return { ok: false, code: 409, error: "The assistant is already working." };
    const r = backup.undo({ memoryDir: config.memoryDir, backup: j.backup, changes: j.changes });
    log(`${j.id}: undo (${r.restored.length} restored, ${r.removed.length} removed, ${r.skipped.length} skipped)`);
    setState(j, "undone", { undo: r });
    try { memory.scan(); } catch { /* the poller will see it */ }
    return { ok: true, job: publicJob(j), undo: r };
  }

  function cancel(id) {
    const j = find(id);
    if (!j) return { ok: false, code: 409, error: "Nothing to cancel." };
    if (j.state === "running") {
      j.abort.abort();
      log(`${j.id}: cancelled`);
      setState(j, "cancelled", { error: "Cancelled." , finishedAt: Date.now() });
      return { ok: true };
    }
    if (j.state === "proposed" || j.state === "invalid" || j.state === "failed") {
      tokens.delete(j.id);
      setState(j, "discarded");
      return { ok: true };
    }
    return { ok: false, code: 409, error: "Nothing to cancel." };
  }

  return { get label() { return defaultProvider().label; }, get id() { return defaultProvider().id; }, status, propose, proposeRegroup, proposeArchive, proposeTidy, proposeIndexTrim, confirm, apply, undo, cancel, subscribe, _tokens: tokens };
}

// 0.4.12.3: TOKEN_TTL and PROPOSAL_TTL are only ever used from inside this file — de-exported,
// not deleted.
module.exports = { createAssistant };
