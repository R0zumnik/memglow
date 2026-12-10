#!/usr/bin/env node
"use strict";
/**
 * memglow memory server — runtime health of the REAL server process, started like production
 * (all-in-one, the production lever switches, the three maintenance workers on). Free and local:
 * the workers' AI command is a stub that fails at once (bench/health-stub-ai.sh), nothing leaves
 * the machine, and only COPIES of the notes and data folders are touched.
 *
 *   node bench/health.js --kb <copy of the notes> [--prod-data <copy of the data folder>]
 *     --runs 3          how many times the whole measure is repeated (report: median [min–max])
 *     --steady-s 120    when "steady" is read, in seconds after the process starts
 *     --idle-s 60       length of the idle window that ends at --steady-s (no request at all)
 *     --n 200           calls of the light load (half searches, half reads, 20 ms apart)
 *     --soak-s 0        then a soak of that many seconds: reads, searches and writes, a snapshot
 *                       every 30 s after a forced GC (the server runs with --expose-gc)
 *     --soak-session-ops 50  operations per client session during the soak (the levers keep
 *                       state per session, 200 sessions at most: fewer operations per session
 *                       reach that cap sooner, which tells a cache filling up from a leak)
 *     --server DIR      another checkout of memglow to measure (default: this one)
 *     --vs DIR          a second checkout, measured in turn with the first (run 1 of each, run 2
 *                       of each…), so a change of machine load hits both alike; the report then
 *                       has two columns
 *     --node-arg ARG    passed to node (repeatable), e.g. --max-old-space-size=128
 *     --env KEY=VALUE   for the server (repeatable)   --no-workers  maintenance workers off
 *     --label NAME  --json  --out FILE (one JSON line appended)  --keep (keep the temp folder)
 *
 * What one run measures:
 *   start-up   ms to GET /healthz 200, ms to the first tool answer (it waits for the index), the
 *              server's own "indexed in N ms", the worst /healthz answer while starting
 *              (how long the event loop was held), CPU seconds used by then;
 *   memory     peak RSS (VmHWM) 15 s after the first answer, RSS 5 s after it, RSS and process.memoryUsage() at
 *              --steady-s, RSS after the load;
 *   idle       CPU % and wake-ups per second (voluntary context switches of the main thread)
 *              over the idle window — nobody talks to the server, bench/health-preload.js has
 *              its histogram off;
 *   load       p50 / p95 of search_notes and read_note, event-loop delay p50 / p99 / max;
 *   soak       heap after GC and RSS at each snapshot, their slope over the second half.
 * The report holds numbers only: never a note name or text.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const net = require("net");
const cp = require("child_process");

const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
// docker inspect of the production container, 2026-12-09 (0.7.3).
const PROD_ENV = {
  MEMGLOW_PROXY_ORPHAN_HINT: "1", MEMGLOW_PROXY_DEDUPE: "1", MEMGLOW_PROXY_SLUG_HINT: "1", MEMGLOW_PROXY_HUB_HINT: "1",
  MEMGLOW_PROXY_NEGATIVE_CACHE: "1", MEMGLOW_PROXY_STATE_VIEW: "1", MEMGLOW_MEMORY_KEBAB_FILENAMES: "1",
  MEMGLOW_PROXY_SAVINGS_FILE: "1", MEMGLOW_PROXY_DUPLICATE_HINT: "1", MEMGLOW_MEMORY_LEAN_ANSWERS: "1",
};
const PROD_ARGS = ["--project", "main", "--levers", "--poll-ms", "15000", "--read-write", "--fsync-mode", "deferred"];
const EXCLUDE = ["archive", "memory/project/archive", "memory/project/work/ibs/initiatives"];
/** The production memglow.config.json, the AI command replaced by the stub. */
function prodConfig(stub) {
  const ai = { provider: "claude-code", model: "haiku", command: stub };
  return {
    autoSplit: { enabled: true, ...ai, thresholdTokens: 5000, idleMinutes: 30, scanHours: 24, maxSplitsPerScan: 5, timeoutMs: 300000, excludeFolders: EXCLUDE },
    structure: { enabled: true, scanHours: 24, maxFixesPerScan: 20, excludeFolders: EXCLUDE, ai: { enabled: true, ...ai, maxDecisionsPerScan: 5 } },
    maintenance: { archive: { enabled: true, ...ai, keepDays: 60, minTokens: 400, maxShare: 0.7, maxChecksPerScan: 5, maxActionsPerScan: 3, excludeFolders: EXCLUDE } },
  };
}

function args(argv) {
  const o = { kb: "", prodData: "", runs: 3, steadyS: 120, idleS: 60, n: 200, soakS: 0, soakSessionOps: 50, server: path.join(__dirname, ".."), vs: "", nodeArgs: [], env: {}, workers: true, label: "", json: false, out: "", keep: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--kb") o.kb = argv[++i] || "";
    else if (a === "--prod-data") o.prodData = argv[++i] || "";
    else if (a === "--runs") o.runs = Math.max(1, Number(argv[++i]) || 1);
    else if (a === "--steady-s") o.steadyS = Math.max(5, Number(argv[++i]) || 120);
    else if (a === "--idle-s") o.idleS = Math.max(1, Number(argv[++i]) || 60);
    else if (a === "--n") o.n = Math.max(0, Number(argv[++i]) || 0);
    else if (a === "--soak-s") o.soakS = Math.max(0, Number(argv[++i]) || 0);
    else if (a === "--soak-session-ops") o.soakSessionOps = Math.max(1, Number(argv[++i]) || 50);
    else if (a === "--server") o.server = path.resolve(argv[++i] || ".");
    else if (a === "--vs") o.vs = path.resolve(argv[++i] || ".");
    else if (a === "--node-arg") o.nodeArgs.push(argv[++i] || "");
    else if (a === "--env") { const kv = String(argv[++i] || ""); const k = kv.indexOf("="); if (k > 0) o.env[kv.slice(0, k)] = kv.slice(k + 1); }
    else if (a === "--no-workers") o.workers = false;
    else if (a === "--label") o.label = argv[++i] || "";
    else if (a === "--json") o.json = true;
    else if (a === "--out") o.out = argv[++i] || "";
    else if (a === "--keep") o.keep = true;
    else { process.stderr.write(`bench/health.js: unknown option ${a}\n`); process.exit(2); }
  }
  if (!o.kb) { process.stderr.write("bench/health.js: --kb <copy of the notes> is required\n"); process.exit(2); }
  return o;
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const MB = 1024 * 1024;
const freePort = () => new Promise((ok, ko) => { const s = net.createServer(); s.on("error", ko); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
function quant(a, p) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }

function request(url, { method = "GET", body = null, headers = {}, agent, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const t0 = process.hrtime.bigint();
    const req = http.request(url, { method, agent, headers: { accept: "application/json", "user-agent": "claude-code/2.1 (bench)", ...(data ? { "content-type": "application/json", "mcp-protocol-version": "2026-07-28", "content-length": data.length } : {}), ...headers } }, (res) => {
      const parts = [];
      res.on("data", (c) => parts.push(c));
      res.on("end", () => resolve({ ms: Number(process.hrtime.bigint() - t0) / 1e6, status: res.statusCode, text: Buffer.concat(parts).toString() }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(data || undefined);
  });
}

/** /proc figures of the server: RSS, peak RSS, CPU seconds, wake-ups of the main thread. */
function procOf(pid) {
  try {
    const st = fs.readFileSync(`/proc/${pid}/status`, "utf8");
    const num = (k, unit) => { const m = new RegExp("^" + k + ":\\s+(\\d+)" + (unit ? " kB" : ""), "m").exec(st); return m ? Number(m[1]) : null; };
    const f = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
    return { rssMB: num("VmRSS", 1) / 1024, peakMB: num("VmHWM", 1) / 1024, cpuS: (Number(f[11]) + Number(f[12])) / 100, wakeups: num("voluntary_ctxt_switches"), threads: num("Threads") };
  } catch { return null; }
}

/** Search queries and read targets taken from the folder itself, deterministic, never printed. */
function workload(root) {
  const { createStore } = require("../lib/store/store");
  const store = createStore({ root, watch: false, pollMs: 0 });
  store.start();
  const notes = store.notes().slice().sort((a, b) => (a.rel < b.rel ? -1 : 1));
  store.stop();
  const queries = [], reads = [];
  const step = Math.max(1, Math.floor(notes.length / 60));
  for (let i = 0; i < notes.length; i += step) {
    const n = notes[i];
    const words = String(n.title || n.base || "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3);
    if (words.length) queries.push(words.slice(0, 1 + (i % 3)).join(" "));
    reads.push(n.permalink || n.base);
  }
  return { notes: notes.length, queries, reads };
}

function copyFolder(src, dst) {
  fs.cpSync(src, dst, { recursive: true, filter: (s) => !/(^|\/)(\.git|@eaDir|node_modules)(\/|$)/.test(path.relative(src, s)) });
}

async function oneRun(o, runNo) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-health-"));
  const root = path.join(base, "kb"), dataDir = path.join(base, "data"), snapFile = path.join(base, "snap.jsonl");
  copyFolder(o.kb, root);
  if (o.prodData) copyFolder(o.prodData, dataDir); else fs.mkdirSync(dataDir, { recursive: true });
  const cfgFile = path.join(dataDir, "memglow.config.json");
  fs.writeFileSync(cfgFile, JSON.stringify(o.workers ? prodConfig(path.join(__dirname, "health-stub-ai.sh")) : {}));
  const wl = workload(root);
  const port = await freePort();
  const env = { ...process.env, ...PROD_ENV, HOME: path.join(base, "home"), MEMGLOW_HOME: path.join(base, "home"), MEMGLOW_CONFIG: cfgFile, MEMGLOW_DATA_DIR: dataDir, MEMGLOW_URL: "http://127.0.0.1:9", MEMGLOW_HEALTH_SNAP: snapFile, ...(o.soakS ? { MEMGLOW_HEALTH_GC: "1" } : {}), ...o.env };
  delete env.MEMGLOW_MEMORY_TOKEN; delete env.NODE_OPTIONS;
  fs.mkdirSync(env.HOME, { recursive: true });
  const nodeArgs = [...o.nodeArgs, ...(o.soakS ? ["--expose-gc"] : []), "--require", path.join(__dirname, "health-preload.js")];
  const t0 = Date.now();
  const p = cp.spawn(process.execPath, [...nodeArgs, path.join(o.server, "memory-server", "memglow-memory-server.js"), "--root", root, "--listen", `127.0.0.1:${port}`, ...PROD_ARGS], { env, stdio: ["ignore", "ignore", "pipe"] });
  let err = "", exited = false;
  p.stderr.on("data", (c) => { err += c; });
  p.on("exit", () => { exited = true; });
  const since = () => Date.now() - t0;
  const agent = new http.Agent({ keepAlive: true, maxSockets: 2 });
  const probeAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const urlBase = `http://127.0.0.1:${port}`;
  let id = 0;
  const call = async (name, a, session = "health-load") => {
    const r = await request(urlBase + "/mcp", { method: "POST", agent, body: { jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: a, _meta: META } }, headers: { "x-memglow-session": session } });
    let j = null; try { j = JSON.parse(r.text); } catch { /* not JSON */ }
    return { ms: r.ms, ok: !!(j && j.result && !j.result.isError) };
  };
  // RSS, sampled from outside every 100 ms for the whole run (reading /proc wakes nothing up).
  const series = [];
  const sampler = setInterval(() => { const q = procOf(p.pid); if (q) series.push([since(), q.rssMB]); }, 100);
  const snaps = () => { try { return fs.readFileSync(snapFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const snapshot = async () => { const before = snaps().length; p.kill("SIGUSR2"); for (let i = 0; i < 400 && snaps().length === before && !exited; i++) await sleep(25); return snaps()[before] || null; };
  const out = { run: runNo, notes: wl.notes };
  try {
    // ---- start-up
    let healthzMs = null;
    while (healthzMs == null && !exited && since() < 120000) {
      try { const r = await request(urlBase + "/healthz", { agent: probeAgent, timeoutMs: 5000 }); if (r.status === 200) healthzMs = since(); } catch { await sleep(20); }
    }
    if (healthzMs == null) throw new Error("the server never answered /healthz: " + err.slice(-400));
    let firstAnswerMs = null, worstProbe = 0;
    const first = call("search_notes", { query: wl.queries[0] || "memory" }).then(() => { firstAnswerMs = since(); });
    while (firstAnswerMs == null && !exited) {
      try { const r = await request(urlBase + "/healthz", { agent: probeAgent, timeoutMs: 60000 }); worstProbe = Math.max(worstProbe, r.ms); } catch { /* next probe */ }
      await sleep(50);
    }
    await first;
    const m = /(\d+) notes indexed from .* in (\d+) ms/.exec(err);
    const atFirst = procOf(p.pid);
    Object.assign(out, { healthzMs, firstAnswerMs, indexMs: m ? Number(m[2]) : null, worstHealthzMs: r1(worstProbe), startCpuS: atFirst.cpuS, rssAtFirstAnswerMB: r1(atFirst.rssMB) });
    // ---- the workers' first scans, then the start-up snapshot (histogram off from here)
    await sleep(15000);
    { const at = series.find(([t]) => t >= firstAnswerMs + 5000); if (at) out.rss5sAfterMB = r1(at[1]); }
    const s1 = await snapshot();
    const afterStart = procOf(p.pid);
    Object.assign(out, { peakStartMB: r1(afterStart.peakMB), startLagMaxMs: s1 && s1.lag ? r1(s1.lag.max) : null, cpuAfterStartS: afterStart.cpuS, postStartCpuS: r2(afterStart.cpuS - atFirst.cpuS) });
    // ---- idle window, ending at --steady-s
    const idleFrom = Math.max(since() + 500, (o.steadyS - o.idleS) * 1000);
    await sleep(Math.max(0, idleFrom - since()));
    const i0 = procOf(p.pid), ti0 = Date.now();
    await sleep(Math.max(1000, o.steadyS * 1000 - since()));
    const i1 = procOf(p.pid), idleS = (Date.now() - ti0) / 1000;
    Object.assign(out, { idleCpuPct: r2(((i1.cpuS - i0.cpuS) / idleS) * 100), idleWakeupsPerS: r2((i1.wakeups - i0.wakeups) / idleS), idleWindowS: r1(idleS), steadyRssMB: r1(i1.rssMB), threads: i1.threads });
    const s2 = await snapshot();
    if (s2) Object.assign(out, { steadyHeapUsedMB: r1(s2.heapUsed / MB), steadyHeapTotalMB: r1(s2.heapTotal / MB), steadyExternalMB: r1(s2.external / MB), steadyArrayBuffersMB: r1(s2.arrayBuffers / MB) });
    // ---- light load
    if (o.n > 0) {
      const sMs = [], rMs = []; let failed = 0;
      for (let i = 0; i < o.n; i++) {
        const r = i % 2 === 0 ? await call("search_notes", { query: wl.queries[(i / 2) % wl.queries.length] }) : await call("read_note", { identifier: wl.reads[((i - 1) / 2) % wl.reads.length] });
        (i % 2 === 0 ? sMs : rMs).push(r.ms);
        if (!r.ok) failed++;
        await sleep(20);
      }
      const s3 = await snapshot();
      const q = procOf(p.pid);
      Object.assign(out, { searchP50: r2(quant(sMs, 0.5)), searchP95: r2(quant(sMs, 0.95)), readP50: r2(quant(rMs, 0.5)), readP95: r2(quant(rMs, 0.95)), loadFailed: failed,
        loadLagP50: s3 && s3.lag ? r2(Math.max(0, s3.lag.p50)) : null, loadLagP99: s3 && s3.lag ? r2(Math.max(0, s3.lag.p99)) : null, loadLagMaxMs: s3 && s3.lag ? r1(s3.lag.max) : null, rssAfterLoadMB: r1(q.rssMB), peakMB: r1(q.peakMB) });
    }
    // ---- soak: reads, searches and writes; a snapshot (after a forced GC) every 30 s
    if (o.soakS > 0) {
      const points = [], live = [];
      let ops = 0, failed = 0, k = 0, nextSnap = Date.now();
      const end = Date.now() + o.soakS * 1000;
      const worst = { search: 0, read: 0, write: 0 }, all = { search: [], read: [], write: [] };
      while (Date.now() < end && !exited) {
        if (Date.now() >= nextSnap) { const s = await snapshot(); const q = procOf(p.pid); if (s && q) points.push({ tS: Math.round((s.t - t0) / 1000), heapUsedMB: r2(s.heapUsed / MB), heapTotalMB: r1(s.heapTotal / MB), externalMB: r2(s.external / MB), rssMB: r1(q.rssMB), lagP99Ms: s.lag ? r1(Math.max(0, s.lag.p99)) : null, lagMaxMs: s.lag ? r1(s.lag.max) : null, ops }); nextSnap += 30000; }
        const step = k++ % 10;
        let r, kind;
        // one session name per --soak-session-ops operations (50): the levers keep per-session state, as real clients make them do
        const session = "health-soak-" + Math.floor(k / o.soakSessionOps);
        if (step < 6) { kind = "read"; r = await call("read_note", { identifier: wl.reads[k % wl.reads.length] }, session); }
        else if (step < 9) { kind = "search"; r = await call("search_notes", { query: wl.queries[k % wl.queries.length] }, session); }
        else {
          kind = "write";
          const w = Math.floor(k / 10) % 3;
          if (w === 0 || !live.length) { const title = `health soak ${runNo}-${k}`; r = await call("write_note", { title, directory: "bench-soak", content: `# ${title}\n\n- soak line ${k}\n` }, session); if (r.ok) live.push(title); }
          else if (w === 1) r = await call("edit_note", { identifier: live[live.length - 1], operation: "append", content: `- appended ${k}\n` }, session);
          else if (live.length > 10) r = await call("delete_note", { identifier: live.shift() }, session);
          else r = await call("edit_note", { identifier: live[0], operation: "append", content: `- appended ${k}\n` }, session);
        }
        ops++; if (!r.ok) failed++;
        worst[kind] = Math.max(worst[kind], r.ms); all[kind].push(r.ms);
        await sleep(30);
      }
      { const s = await snapshot(); const q = procOf(p.pid); if (s && q) points.push({ tS: Math.round((s.t - t0) / 1000), heapUsedMB: r2(s.heapUsed / MB), heapTotalMB: r1(s.heapTotal / MB), externalMB: r2(s.external / MB), rssMB: r1(q.rssMB), lagP99Ms: s.lag ? r1(Math.max(0, s.lag.p99)) : null, lagMaxMs: s.lag ? r1(s.lag.max) : null, ops }); }
      // least-squares slope over the second half, in MB per hour
      const half = points.slice(Math.floor(points.length / 2));
      const slope = (key) => { if (half.length < 3) return null; const xs = half.map((q) => q.tS / 3600), ys = half.map((q) => q[key]); const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length; let nu = 0, de = 0; for (let i = 0; i < xs.length; i++) { nu += (xs[i] - mx) * (ys[i] - my); de += (xs[i] - mx) ** 2; } return de ? r1(nu / de) : null; };
      out.soak = { seconds: o.soakS, ops, failed, opsPerS: r1(ops / o.soakS), heapFirstMB: points[0] && points[0].heapUsedMB, heapLastMB: points.length ? points[points.length - 1].heapUsedMB : null, rssFirstMB: points[0] && points[0].rssMB, rssLastMB: points.length ? points[points.length - 1].rssMB : null,
        heapSlopeMBh: slope("heapUsedMB"), rssSlopeMBh: slope("rssMB"), worstMs: { search: r1(worst.search), read: r1(worst.read), write: r1(worst.write) }, points };
      // the first snapshot's window is the load before the soak; a snapshot's forced GC lands in the next window's max, not in its p99
      const p99s = points.slice(1).map((q) => q.lagP99Ms).filter((x) => typeof x === "number");
      Object.assign(out, { soakLagP99: quant(p99s, 0.5), soakWorstReadMs: r1(worst.read), soakWorstSearchMs: r1(worst.search), soakWorstWriteMs: r1(worst.write),
        soakReadP95: r2(quant(all.read, 0.95)), soakReadP99: r2(quant(all.read, 0.99)), soakSearchP95: r2(quant(all.search, 0.95)), soakSearchP99: r2(quant(all.search, 0.99)), soakWriteP50: r2(quant(all.write, 0.5)), soakWriteP95: r2(quant(all.write, 0.95)) });
    }
    const fin = procOf(p.pid);
    if (fin) { out.peakMB = r1(fin.peakMB); out.cpuTotalS = fin.cpuS; }
    // RSS once per second for the first 30 s (the shape of the start-up peak)
    out.rssFirst30s = []; for (let s = 0; s < 30; s++) { const pts = series.filter(([t]) => t >= s * 1000 && t < (s + 1) * 1000).map(([, v]) => v); if (pts.length) out.rssFirst30s.push(Math.round(Math.max(...pts))); }
  } finally {
    clearInterval(sampler);
    agent.destroy(); probeAgent.destroy();
    const ts = Date.now();
    if (!exited) { p.kill("SIGTERM"); await new Promise((ok) => { p.on("exit", ok); setTimeout(ok, 30000).unref(); }); }
    out.shutdownMs = Date.now() - ts;
    if (!exited) { try { process.kill(p.pid, "SIGKILL"); } catch { /* gone */ } }
    if (o.keep) process.stderr.write(`kept: ${base}\n`); else { try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* leave it */ } }
  }
  return out;
}

const KEYS = [
  ["healthzMs", "start: /healthz OK (ms)"], ["firstAnswerMs", "start: first tool answer (ms)"], ["indexMs", "start: indexed in (ms, server log)"],
  ["worstHealthzMs", "start: worst /healthz answer (ms)"], ["startLagMaxMs", "start: event-loop delay max (ms)"], ["startCpuS", "start: CPU until first answer (s)"], ["cpuAfterStartS", "start: CPU 15 s after first answer (s)"], ["postStartCpuS", "start: CPU of the 15 s after the first answer (s)"],
  ["peakStartMB", "memory: peak RSS at start-up (MB)"], ["rss5sAfterMB", "memory: RSS 5 s after the first answer (MB)"], ["steadyRssMB", "memory: RSS at steady (MB)"], ["steadyHeapUsedMB", "memory: heap used at steady (MB)"], ["steadyHeapTotalMB", "memory: heap total at steady (MB)"], ["steadyExternalMB", "memory: external at steady (MB)"],
  ["rssAfterLoadMB", "memory: RSS after the load (MB)"], ["peakMB", "memory: peak RSS, whole run (MB)"],
  ["idleCpuPct", "idle: CPU (% of one core)"], ["idleWakeupsPerS", "idle: wake-ups per second"],
  ["searchP50", "load: search p50 (ms)"], ["searchP95", "load: search p95 (ms)"], ["readP50", "load: read p50 (ms)"], ["readP95", "load: read p95 (ms)"],
  ["loadLagP50", "load: event-loop delay p50 (ms)"], ["loadLagP99", "load: event-loop delay p99 (ms)"], ["loadLagMaxMs", "load: event-loop delay max (ms)"], ["soakLagP99", "soak: event-loop delay p99, median of the 30 s windows (ms)"], ["soakReadP95", "soak: read p95 (ms)"], ["soakReadP99", "soak: read p99 (ms)"], ["soakSearchP95", "soak: search p95 (ms)"], ["soakSearchP99", "soak: search p99 (ms)"], ["soakWriteP50", "soak: write p50 (ms)"], ["soakWriteP95", "soak: write p95 (ms)"],
  ["soakWorstReadMs", "soak: slowest read (ms)"], ["soakWorstSearchMs", "soak: slowest search (ms)"], ["soakWorstWriteMs", "soak: slowest write (ms)"],
  ["shutdownMs", "stop: SIGTERM to exit (ms)"],
];

function summarize(runs) {
  const s = {};
  for (const [k] of KEYS) { const v = runs.map((r) => r[k]).filter((x) => typeof x === "number"); if (v.length) s[k] = { median: quant(v, 0.5), min: Math.min(...v), max: Math.max(...v) }; }
  return s;
}

async function main() {
  const o = args(process.argv.slice(2));
  const runs = [], runsB = [];
  for (let i = 1; i <= o.runs; i++) {
    process.stderr.write(`bench/health.js: run ${i}/${o.runs}…\n`);
    runs.push(await oneRun(o, i));
    if (o.vs) runsB.push(await oneRun({ ...o, server: o.vs }, i));
  }
  const load = os.loadavg().map((x) => r2(x));
  const report = { label: o.label, at: new Date().toISOString(), node: process.version, cpus: os.cpus().length, loadavg: load, steadyS: o.steadyS, idleS: o.idleS, n: o.n, soakS: o.soakS, nodeArgs: o.nodeArgs, workers: o.workers, summary: summarize(runs), runs, ...(o.vs ? { vs: { summary: summarize(runsB), runs: runsB } } : {}) };
  if (o.out) fs.appendFileSync(o.out, JSON.stringify(report) + "\n");
  if (o.json) { process.stdout.write(JSON.stringify(report, null, 1) + "\n"); return; }
  const L = [`memglow health${o.label ? " — " + o.label : ""}: ${runs[0].notes} notes, ${o.runs} run(s), node ${process.version}, load average ${load.join(" ")}`, ""];
  if (o.vs) {
    L.push("| measure | --server: median [min – max] | --vs: median [min – max] |", "|---|---|---|");
    for (const [k, name] of KEYS) { const v = report.summary[k], w = report.vs.summary[k]; if (v && w) L.push(`| ${name} | ${v.median} [${v.min} – ${v.max}] | ${w.median} [${w.min} – ${w.max}] |`); }
  } else {
    L.push("| measure | median | min – max |", "|---|---|---|");
    for (const [k, name] of KEYS) { const v = report.summary[k]; if (v) L.push(`| ${name} | ${v.median} | ${v.min} – ${v.max} |`); }
  }
  for (const r of runs) if (r.soak) {
    const s = r.soak;
    L.push("", `soak (run ${r.run}): ${s.seconds} s, ${s.ops} operations (${s.opsPerS}/s), ${s.failed} failed; heap after GC ${s.heapFirstMB} → ${s.heapLastMB} MB (slope of the second half ${s.heapSlopeMBh} MB/h), RSS ${s.rssFirstMB} → ${s.rssLastMB} MB (${s.rssSlopeMBh} MB/h); worst answer: search ${s.worstMs.search} ms, read ${s.worstMs.read} ms, write ${s.worstMs.write} ms`);
    L.push("  t (s) / heap after GC / RSS: " + s.points.map((q) => `${q.tS}/${q.heapUsedMB}/${q.rssMB}`).join("  "));
  }
  L.push("", "RSS per second, first 30 s (run 1, MB): " + (runs[0].rssFirst30s || []).join(" "));
  process.stdout.write(L.join("\n") + "\n");
}

if (require.main === module) main().catch((e) => { process.stderr.write(`bench/health.js: ${e.stack || e}\n`); process.exit(1); });
module.exports = { summarize, prodConfig };
