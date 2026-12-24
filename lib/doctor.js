"use strict";
/**
 * `memglow doctor` (and the last step of `memglow init`): checks the set-up end to end and says,
 * for each thing that is wrong, exactly what failed and what to change.
 *
 *   config → notes folder → data folder → activity token → viewer → memory server → AI provider
 *
 * Every check returns { id, status: "ok" | "warn" | "fail" | "skip", title, detail, fix }.
 * "warn" is something optional that is off or not started; only "fail" makes the command exit 1.
 * Read-only apart from the AI test, which sends one tiny request ("Reply with OK.", no note
 * content) to the provider of the on-demand assistant — skipped with `ai: false`.
 * Never prints a secret: the provider's answer is redacted by lib/setup.js testConnection().
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

const MARK = { ok: "✓", warn: "!", fail: "✗", skip: "–" };

// The file names the viewer shows (SLUG_RE of lib/memory.js): a note named "Coffee order.md" is
// served by the memory server but is not a bubble in the page.
const VIEWER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/;

/** { notes, hidden }: Markdown files under dir, and how many of them the viewer cannot show. */
function scanNotes(dir, max = 5000) {
  let n = 0, hidden = 0;
  const walk = (d, depth) => {
    if (n >= max || depth > 8) return;
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (n >= max) return;
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
      else if (/\.md$/i.test(e.name)) { n++; if (!VIEWER_NAME_RE.test(e.name.replace(/\.md$/i, ""))) hidden++; }
    }
  };
  walk(dir, 0);
  return { notes: n, hidden };
}
function countNotes(dir, max = 5000) { return scanNotes(dir, max).notes; }

function writable(dir) {
  try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; }
}

/** Why a memory server did not answer (the codes of lib/setup.js), as what to change. */
function memoryFix(code) {
  if (code === "unreachable") return "No answer at that address. Check that the memory server is running and that MEMGLOW_MEMORY_URL is right.";
  if (code === "http-401" || code === "http-403") return "The memory server refused the token. Set MEMGLOW_MEMORY_TOKEN to the memory server's own token.";
  if (code === "http-404" || code === "bad-answer") return "That address answers, but not as a memglow memory server (or it is older than 0.5.4). Check MEMGLOW_MEMORY_URL.";
  if (code === "bad-url") return "MEMGLOW_MEMORY_URL is not a valid http or https address (example: http://127.0.0.1:8000).";
  return "Unexpected answer from the memory server. Look at its log.";
}

/** Why a maintenance worker stopped, as what to change: a refused key is said as such, anything else is not blamed on the key. */
function workerFix(message) {
  const m = String(message || "");
  if (/\b(401|403)\b|authenticat|unauthori[sz]ed|invalid.{0,20}(key|token)|api key|no key|missing.{0,20}key/i.test(m)) return "The workers' AI key was refused. Replace it where the memory server reads it (MEMGLOW_AI_API_KEY or its file), then restart the memory server.";
  if (/\b429\b|rate|quota|credit|billing/i.test(m)) return "The AI provider refused for quota or billing reasons. Check your account with the provider; the workers try again at their next pass.";
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|network|timed? ?out|abort/i.test(m)) return "The memory server could not reach the AI provider. Check its network and the provider's address; the workers try again at their next pass.";
  return "Look at the memory server's log for this error. The workers try again at their next pass; run `memglow doctor` again after it.";
}

/** A provider's error message, turned into the one thing to try. */
function aiFix(id, message) {
  const m = String(message || "");
  const local = id === "ollama" || id === "lmstudio";
  if (/\b(401|403)\b|authenticat|unauthori[sz]ed|invalid.{0,20}(key|token)|api key|no key|not set|missing.{0,20}key/i.test(m)) {
    return id === "claude-code"
      ? "Claude Code is not signed in for memglow. Run `claude` once and sign in (in Docker: put the token from `claude setup-token` in CLAUDE_CODE_OAUTH_TOKEN)."
      : "The key is missing or was refused. Paste a valid one in the page (Settings → AI settings), or run `memglow init` again.";
  }
  if (/ENOENT|not found|not installed|command/i.test(m) && id === "claude-code") return "The `claude` command was not found. Install Claude Code, or choose another provider with `memglow init`.";
  if (/\b404\b|model/i.test(m)) return "The provider does not know this model. Check the model name (Settings → AI settings)." + (local ? " With Ollama: `ollama pull <model>` first." : "");
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|network|timed? ?out|abort/i.test(m)) {
    return local ? "Nothing answers on this machine. Start " + (id === "ollama" ? "Ollama (`ollama serve`)" : "LM Studio's local server") + ", then run `memglow doctor` again."
      : "The provider could not be reached. Check the network (or the proxy) and the service address, then run `memglow doctor` again.";
  }
  if (/\b429\b|rate|quota|credit|billing/i.test(m)) return "The provider refused for quota or billing reasons. Check your account with the provider.";
  return "Open Settings → AI settings in the page and use “Test connection” after changing the provider, the model or the key.";
}

/**
 * opts: { env, cwd, home, fetchImpl, ai (default true), viewer (default true), testConnection }
 * → Promise<{ checks, failed, warned }>. Never throws.
 */
async function runChecks(opts = {}) {
  const env = opts.env || process.env;
  const cwd = opts.cwd || process.cwd();
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const home = opts.home || env.MEMGLOW_HOME || path.join(os.homedir(), ".memglow");
  const checks = [];
  const add = (id, status, title, detail = "", fix = "") => checks.push({ id, status, title, detail, fix });

  // 1. Node
  const major = Number(String(process.versions.node).split(".")[0]);
  if (major >= 18) add("node", "ok", "Node.js", "v" + process.versions.node);
  else add("node", "fail", "Node.js", "v" + process.versions.node + " is too old", "memglow needs Node 18 or newer. Install a current Node.js, then run this again.");

  // 2. Configuration
  let config = null;
  try {
    const { withInstalledDefaults } = require("../server");
    const full = withInstalledDefaults({ ...env, MEMGLOW_HOME: home }, cwd);
    config = require("./config").loadConfig(full, cwd);
    config.__env = full;
    const file = full.MEMGLOW_CONFIG || (fs.existsSync(path.join(cwd, "memglow.config.json")) ? path.join(cwd, "memglow.config.json") : "");
    add("config", "ok", "Configuration", file ? file : "no config file, defaults and environment variables only");
  } catch (e) {
    add("config", "fail", "Configuration", String(e && e.message || e).slice(0, 300), "Fix the file or the variable named above, or run `memglow init` to write a fresh configuration.");
  }
  if (!config) return summary(checks);

  // 3. Notes folder
  const dir = config.memoryDir;
  let notesOk = false;
  try { notesOk = fs.statSync(dir).isDirectory(); } catch { notesOk = false; }
  if (!notesOk) {
    add("notes", "fail", "Notes folder", dir + " does not exist", "Run `memglow init --dir <your notes folder>`, or set MEMORY_DIR to a folder of Markdown notes.");
  } else {
    const { notes: n, hidden } = scanNotes(dir);
    const count = `${dir} (${n >= 5000 ? "5000+" : n} Markdown note${n === 1 ? "" : "s"})`;
    if (n === 0) add("notes", "warn", "Notes folder", dir + " has no .md file yet", "Normal for a new memory: it fills as your AI tools write notes (the memory server lines printed by `memglow init`). If your notes are elsewhere, run `memglow init --dir <folder>`.");
    else if (hidden) add("notes", "warn", "Notes folder", `${count}, ${hidden} with a file name the viewer does not show`, "The viewer shows notes whose file name is made of letters, digits, \".\", \"_\" and \"-\" (no space, no accent). Rename those files, and start the memory server with --kebab-filenames so new notes get such names.");
    else add("notes", "ok", "Notes folder", count);
  }

  // 4. memglow's own data folder
  const dataDir = config.dataDir;
  if (fs.existsSync(dataDir) ? writable(dataDir) : writable(path.dirname(dataDir))) add("data", "ok", "Data folder", dataDir);
  else add("data", "fail", "Data folder", dataDir + " cannot be written", "memglow keeps its counters and settings there. Fix the folder's permissions, or set MEMGLOW_DATA_DIR to a folder you own.");

  // 5. Token of the live activity (hooks → viewer)
  if (config.token) add("token", "ok", "Live activity token", "set");
  else add("token", "warn", "Live activity token", "not set, so notes will not light up when an assistant reads them", "Run `memglow init`: it creates the token and installs the hooks of your AI tools.");

  // 6. Viewer
  const port = config.port || 4747;
  const viewerUrl = `http://127.0.0.1:${port}`;
  if (opts.viewer === false) add("viewer", "skip", "Viewer", "not checked");
  else {
    let status = 0, closed = false;
    try {
      const r = await fetchImpl(viewerUrl + "/api/setup", { redirect: "manual", signal: AbortSignal.timeout(1500) });
      status = r.status;
      closed = status === 403 && /^memglow is running but shows nothing/.test(await r.text());
    } catch { /* not running, or no text */ }
    if (status === 200 || status === 401) add("viewer", "ok", "Viewer", `running at ${viewerUrl}` + (status === 401 ? " (password asked)" : ""));
    else if (closed) add("viewer", "warn", "Viewer", `running at ${viewerUrl}, but closed: it listens beyond this computer without a password`, "Set MEMGLOW_PASSWORD (12 characters or more) or HOST=127.0.0.1, then restart it. In Docker with the port published on 127.0.0.1 only: MEMGLOW_ALLOW_OPEN=1.");
    else if (status) add("viewer", "warn", "Viewer", `something else answers on port ${port} (HTTP ${status})`, `Another program uses port ${port}. Start memglow on another one: \`memglow init --port 4748\`.`);
    else add("viewer", "warn", "Viewer", "not running", `Start it with \`memglow\`, then open ${viewerUrl}.`);
  }

  // 7. Memory server (optional)
  const setup = require("./setup");
  const url = config.__env.MEMGLOW_MEMORY_URL || "";
  if (!url) {
    // Not linked to the viewer. One started as the quick start says (127.0.0.1:8000) is still
    // looked for, so that "is my memory server up?" has an answer here; the viewer check is
    // skipped with `viewer: false` (the end of `init`), and so is this one.
    const local = "http://127.0.0.1:8000";
    const h = opts.viewer === false ? { ok: false } : await setup.memoryServerStatus({ url: local, fetchImpl, timeoutMs: 1500 });
    if (h.ok && h.version) add("memory-server", "ok", "Memory server", `running at ${local} · v${h.version} · ${h.notes != null ? h.notes + (h.notes === 1 ? " note · " : " notes · ") : ""}${h.readOnly ? "read-only" : "read-write"} (not linked to the viewer)`, `Optional: start the viewer with MEMGLOW_MEMORY_URL=${local} to see its night maintenance in the control panel.`);
    else add("memory-server", "skip", "Memory server", "none found at " + local + ", none linked to the viewer (optional)", "To give your AI tools a memory over MCP, start one with the command `memglow init` printed. To see its night maintenance in the control panel, set MEMGLOW_MEMORY_URL to its address.");
  }
  else {
    const h = await setup.memoryServerStatus({ url, fetchImpl });
    if (!h.ok) add("memory-server", "fail", "Memory server", `${url}: ${h.error}`, memoryFix(h.error));
    else {
      add("memory-server", "ok", "Memory server", `${url} · v${h.version || "?"} · ${h.notes != null ? h.notes + " notes · " : ""}${h.readOnly ? "read-only" : "read-write"}`);
      const m = await setup.memoryMaintenanceStatus({ url, token: config.__env.MEMGLOW_MEMORY_TOKEN || "", fetchImpl });
      if (!m.ok) add("maintenance", "fail", "Maintenance workers", `cannot be read: ${m.error}`, memoryFix(m.error));
      else {
        const on = [["auto-split", m.autoSplit], ["structure guardian", m.structure], ["auto-archive", m.archive]].filter(([, w]) => w && w.enabled);
        const stopped = on.filter(([, w]) => w.lastError);
        if (stopped.length) add("maintenance", "fail", "Maintenance workers", `${stopped.map(([n]) => n).join(", ")} ${/refused/.test(workerFix(stopped[0][1].lastError.message)) ? "stopped" : "reported an error"}: ${String(stopped[0][1].lastError.message).slice(0, 200)}`, workerFix(stopped[0][1].lastError.message));
        else if (!on.length) add("maintenance", "warn", "Maintenance workers", "none is turned on", (h.readOnly ? "Start the memory server with --read-write, then " : "On the memory server, ") + "set MEMGLOW_AUTO_STRUCTURE=1 (needs no AI), MEMGLOW_AUTO_SPLIT=1 and MEMGLOW_AUTO_ARCHIVE=1, and restart it.");
        else add("maintenance", "ok", "Maintenance workers", on.map(([n]) => n).join(", ") + " running");
      }
    }
  }

  // 8. AI provider of the on-demand assistant (optional)
  try {
    const store = setup.createSetupStore({ dir: dataDir });
    setup.apply(config, setup.baseOf(config), store.read(), config.__env);
  } catch { /* the file settings alone */ }
  const a = config.assistant || {};
  if (!a.enabled) add("ai", "skip", "AI provider", "the assistant is off (optional)", "Turn it on in the page (Settings → AI settings) or with `memglow init`.");
  else if (opts.ai === false) add("ai", "skip", "AI provider", `${a.provider}: not tested`, "Run `memglow doctor` to send it one short test request.");
  else {
    const test = opts.testConnection || setup.testConnection;
    let r;
    try { r = await test({ id: a.provider, assistantConfig: a, env: config.__env, dataDir, workDir: null, fetchImpl }); }
    catch (e) { r = { ok: false, ms: 0, error: "test failed" }; }
    if (r.ok) add("ai", "ok", "AI provider", `${a.provider} answered in ${r.ms} ms`);
    else add("ai", "fail", "AI provider", `${a.provider}: ${String(r.error || "no answer").replace(/\s+/g, " ").slice(0, 300)}`, aiFix(a.provider, r.error));
  }
  return summary(checks);
}

function summary(checks) {
  return { checks, failed: checks.filter((c) => c.status === "fail").length, warned: checks.filter((c) => c.status === "warn").length };
}

/** The report as lines of text: one line per check, its fix indented under it. */
function format(result, { verbose = true } = {}) {
  const lines = [];
  for (const c of result.checks) {
    if (!verbose && c.status === "skip") continue;
    lines.push(`  ${MARK[c.status]} ${c.title}${c.detail ? ": " + c.detail : ""}`);
    if (c.fix && (c.status === "fail" || c.status === "warn" || verbose)) lines.push(`      → ${c.fix}`);
  }
  lines.push("");
  if (result.failed) lines.push(`${result.failed} problem${result.failed === 1 ? "" : "s"} to fix (✗)` + (result.warned ? `, ${result.warned} optional (!)` : "") + ". Each arrow says what to do.");
  else if (result.warned) lines.push(`Nothing is broken. ${result.warned} optional thing${result.warned === 1 ? " is" : "s are"} off or not started (!).`);
  else lines.push("Everything checked is in order.");
  return lines;
}

module.exports = { runChecks, format, memoryFix, aiFix, workerFix, countNotes, scanNotes };
