"use strict";
/**
 * `memglow eval` — the feedback loop's measuring instrument (docs/EVAL.md).
 *
 *   memglow eval extract [--transcripts DIR]… [--out FILE] [--since YYYY-MM-DD]
 *       build the eval set from real usage (Claude Code transcripts); private, never committed.
 *   memglow eval --kb DIR [--set FILE] [--baseline FILE] [--save-baseline [FILE]] [--json]
 *                [--out FILE] [--details FILE] [--prod-data DIR] [--usage-data DIR]
 *                [--threshold-tokens N] [--verdicts FILE] [--tolerance X] [--gate-latency]
 *                [--no-maintenance] [--no-search] [--now ISO]
 *       replay the set against a COPY of the notes with the current code; print the scorecard;
 *       compare with a baseline (exit code 1 on a regression).
 *
 * Read-only on the notes folder: nothing is written there, no AI is called, nothing leaves the
 * machine. Use a copy anyway — the point is a frozen, comparable snapshot.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { extract, writeEvalSet, readEvalSet } = require("./extract");
const { runSearchEval } = require("./search-eval");
const { runMaintenanceEval } = require("./maintenance-eval");
const { compare, summary } = require("./scorecard");

const HELP = `memglow eval — measure search, tokens, latency and maintenance on real usage

  memglow eval extract [--transcripts DIR]... [--out FILE] [--since YYYY-MM-DD]
      Build the eval set from Claude Code transcripts (default ~/.claude/projects):
      each memory search and the note the assistant used next. Written to
      ~/.memglow/eval/episodes.jsonl (private: query texts, never note bodies).

  memglow eval --kb DIR [options]
      --kb DIR              a COPY of the notes folder (read, never written)
      --set FILE            eval set (default ~/.memglow/eval/episodes.jsonl)
      --baseline FILE       compare with this scorecard; exit 1 on a regression
      --save-baseline [F]   save this run as the baseline (default: the --baseline file,
                            else ~/.memglow/eval/baseline.json)
      --json                print the scorecard as JSON instead of the summary
      --out FILE            also write the scorecard JSON there
      --details FILE        per-episode ranks and diagnoses (PRIVATE: holds query texts)
      --lookups FILE        per-lookup and per-read sizes, evidence coverage, follow-up calls
      --lean                run the server with lean answers (as --lean-answers serves them)
      --lever NAME=VALUE    a lever's environment switch for the replay (repeatable)
      --prod-data DIR       a copy of the data folder: maintenance logs as failure rates
      --usage-data DIR      score with the learned aliases of this data folder (leaks the
                            answers into the ranking: for curiosity, never for a baseline)
      --aliases-since DATE  the day "aliases:" started to be written in notes: their worth is
                            measured on the episodes recorded from that day on (search.aliases)
      --threshold-tokens N  split threshold of the dry-run (default 5000)
      --exclude-folders A,B folders the workers skip (as in memglow.config.json), besides archive/
      --verdicts FILE       recorded AI verdicts {split:{note:plan}, archive:{note:[i]}}
      --tolerance X         scale every allowance of the gate (default 1; 0 = strict)
      --gate-latency        latency counts as a regression too (same machine only)
      --no-maintenance, --no-search, --now ISO-DATE

  The eval set, --details and --lookups are private (query texts, note names). They are refused
  inside a git repository unless the path is git-ignored there, or with --allow-in-repo.
`;

function defaultDir(env = process.env) { return env.MEMGLOW_EVAL_DIR || path.join(os.homedir(), ".memglow", "eval"); }

/**
 * The eval set, --details and --lookups hold the user's search queries and note names. Written
 * inside a git repository, at a path that repository does not ignore, they are one `git add -A`
 * away from being published: refused (null = fine, else the reason). `--allow-in-repo` overrides.
 * No git on the machine: a file under a `.git` work tree is refused all the same.
 */
function privateOutputProblem(file) {
  const abs = path.resolve(file);
  // The nearest folder that exists (the others are created by the write), symbolic links resolved.
  let anc = path.dirname(abs);
  while (!fs.existsSync(anc)) { const up = path.dirname(anc); if (up === anc) return null; anc = up; }
  let dir = anc;
  try { dir = fs.realpathSync(anc); } catch { /* as given */ }
  const real = path.join(dir, path.relative(anc, abs));
  let top = null;
  for (let d = dir; ;) {
    if (fs.existsSync(path.join(d, ".git"))) { top = d; break; }
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  if (!top) return null;
  try {
    const r = require("child_process").spawnSync("git", ["-C", top, "check-ignore", "-q", "--", real], { stdio: "ignore", timeout: 5000 });
    if (r.status === 0) return null;
  } catch { /* no git: refused below */ }
  return `it is inside the git repository ${top} and is not git-ignored`;
}

function parse(argv) {
  const o = { _: [], transcripts: [], leverEnv: {} };
  const valued = new Set(["--kb", "--set", "--baseline", "--out", "--details", "--lookups", "--prod-data", "--usage-data", "--threshold-tokens", "--verdicts", "--tolerance", "--since", "--until", "--now", "--keep-days", "--exclude-folders", "--aliases-since"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const key = a.replace(/^--/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (a === "--transcripts") o.transcripts.push(argv[++i]);
    else if (a === "--lever") { const [k, ...v] = String(argv[++i] || "").split("="); if (k) o.leverEnv[k] = v.join("="); }
    else if (a === "--save-baseline") { o.saveBaseline = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true; }
    else if (valued.has(a)) o[key] = argv[++i];
    else if (a === "-h" || a === "--help") o.help = true;
    else if (a.startsWith("--")) o[key] = true;
    else o._.push(a);
  }
  return o;
}

function versionOf() { try { return "memglow " + require("../../package.json").version; } catch { return "memglow"; } }

/** runEval(options) → the scorecard (plain object; `details` separate). No printing, no exit. */
function runEval({ kb, episodes = [], reads = [], setName = "", prodData = null, usageData = null, thresholdTokens = 5000, keepDays, excludeFolders, verdicts = null, now = Date.now(), search = true, maintenance = true, env = process.env, leverEnv = {}, lean = false, aliasesSince = 0 } = {}) {
  const card = { meta: { memglow_scorecard: 1, version: versionOf(), created: new Date(now).toISOString(), set: setName, notes: null, ...(lean ? { lean: true } : {}) } };
  let details = [], lookups = { lookups: [], reads: [] };
  if (search) {
    const r = runSearchEval({ root: kb, episodes, reads, usageDataDir: usageData, env, leverEnv, lean, aliasesSince });
    details = r.details;
    lookups = { lookups: r.lookups, reads: r.reads };
    card.search = r.search; card.tokens = r.tokens; card.latency = r.latency;
    card.meta.notes = r.latency.notes;
  }
  if (maintenance) {
    card.maintenance = runMaintenanceEval({ root: kb, thresholdTokens, ...(keepDays ? { keepDays } : {}), ...(excludeFolders ? { excludeFolders } : {}), verdicts, now, dataDir: prodData });
    if (card.meta.notes == null) card.meta.notes = card.maintenance.state.notes;
  }
  return { card, details, lookups };
}

function main(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(s + "\n"));
  const err = io.err || ((s) => process.stderr.write(s + "\n"));
  const o = parse(argv);
  if (o.help) { out(HELP); return 0; }
  const dir = defaultDir(io.env || process.env);
  // Private outputs are checked before any work is done (see privateOutputProblem).
  const privateOuts = o._[0] === "extract" ? [["the eval set", o.out || path.join(dir, "episodes.jsonl")]] : [["--details", o.details], ["--lookups", o.lookups]];
  for (const [what, f] of privateOuts) {
    const why = f && !o.allowInRepo ? privateOutputProblem(path.resolve(f)) : null;
    if (why) {
      err(`memglow eval: ${what} is not written to ${path.resolve(f)}: ${why}.\n  It holds your search queries and note names. Write it under ${dir}, add the path to .gitignore, or pass --allow-in-repo.`);
      return 2;
    }
  }

  if (o._[0] === "extract") {
    const dirs = o.transcripts.length ? o.transcripts : [path.join(os.homedir(), ".claude", "projects")];
    const since = o.since ? Date.parse(o.since) || 0 : 0;
    const until = o.until ? Date.parse(o.until) || Infinity : Infinity;
    const r = extract({ dirs, since, until });
    const file = path.resolve(o.out || path.join(dir, "episodes.jsonl"));
    writeEvalSet(file, r, { sources: dirs.length });
    const b = r.stats.byLabel;
    out(`${r.stats.episodes} episodes from ${r.stats.sessions} sessions (${r.stats.files} files, ${r.stats.searches} searches, ${r.stats.errors} failed calls skipped)`);
    out(`  clicked ${b.clicked || 0} · blind ${b.blind || 0} · reformulated ${b.reformulated || 0} · unlabelled ${b.none || 0}  (${r.stats.from || "?"} → ${r.stats.to || "?"})`);
    out(`written to ${file} (private: keep it out of any repository)`);
    return 0;
  }

  if (!o.kb) { err("memglow eval: --kb <a copy of the notes folder> is required\n\n" + HELP); return 2; }
  const kb = path.resolve(o.kb);
  if (!fs.existsSync(kb)) { err(`memglow eval: no such folder: ${kb}`); return 2; }
  const setFile = path.resolve(o.set || path.join(dir, "episodes.jsonl"));
  let episodes = [], reads = [], setName = "no eval set";
  if (!o.noSearch) {
    if (!fs.existsSync(setFile)) { err(`memglow eval: no eval set at ${setFile} — build one with: memglow eval extract`); return 2; }
    const set = readEvalSet(setFile);
    episodes = set.episodes;
    reads = set.reads || [];
    setName = `${path.basename(setFile)} (${episodes.length} episodes)`;
  }
  let verdicts = null;
  if (o.verdicts) { try { verdicts = JSON.parse(fs.readFileSync(path.resolve(o.verdicts), "utf8")); } catch (e) { err(`memglow eval: cannot read --verdicts: ${e.message}`); return 2; } }
  const now = o.now ? Date.parse(o.now) : Date.now();
  if (!Number.isFinite(now)) { err("memglow eval: --now must be a date"); return 2; }

  const { card, details, lookups } = runEval({ kb, episodes, reads, setName, leverEnv: o.leverEnv, lean: !!o.lean, prodData: o.prodData ? path.resolve(o.prodData) : null, usageData: o.usageData ? path.resolve(o.usageData) : null,
    thresholdTokens: o.thresholdTokens ? Number(o.thresholdTokens) : 5000, keepDays: o.keepDays ? Number(o.keepDays) : undefined, excludeFolders: o.excludeFolders ? ["archive", ...o.excludeFolders.split(",").map((x) => x.trim()).filter(Boolean)] : undefined, verdicts, now, search: !o.noSearch, maintenance: !o.noMaintenance, env: io.env || process.env, aliasesSince: o.aliasesSince ? Date.parse(o.aliasesSince) || 0 : 0 });

  let cmp = null;
  const baseFile = o.baseline ? path.resolve(o.baseline) : null;
  if (baseFile) {
    let base;
    try { base = JSON.parse(fs.readFileSync(baseFile, "utf8")); } catch (e) { err(`memglow eval: cannot read --baseline ${baseFile}: ${e.message}`); return 2; }
    card.meta.baseline = `${path.basename(baseFile)}, ${base.meta && base.meta.version}, ${String((base.meta && base.meta.created) || "").slice(0, 10)}`;
    cmp = compare(base, card, { tolerance: o.tolerance != null ? Number(o.tolerance) : 1, latency: !!o.gateLatency });
    card.comparison = { ok: cmp.ok, regressions: cmp.regressions, improvements: cmp.improvements };
  }
  if (o.out) fs.writeFileSync(path.resolve(o.out), JSON.stringify(card, null, 2) + "\n");
  // Mode 600 even when the file was already there with a wider mode (`mode` only counts at creation).
  const writePrivate = (f, data) => { fs.writeFileSync(f, JSON.stringify(data, null, 1) + "\n", { mode: 0o600 }); try { fs.chmodSync(f, 0o600); } catch { /* not ours to change */ } };
  if (o.details) writePrivate(path.resolve(o.details), details);
  if (o.lookups) writePrivate(path.resolve(o.lookups), lookups);
  if (o.saveBaseline) {
    const file = path.resolve(typeof o.saveBaseline === "string" ? o.saveBaseline : baseFile || path.join(dir, "baseline.json"));
    const { comparison, ...toSave } = card; // a baseline never carries someone else's verdict
    void comparison;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(toSave, null, 2) + "\n");
    err(`baseline saved to ${file}`);
  }
  out(o.json ? JSON.stringify(card, null, 2) : summary(card, cmp));
  return cmp && !cmp.ok ? 1 : 0;
}

module.exports = { main, runEval, parse, defaultDir, privateOutputProblem, HELP };
