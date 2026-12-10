"use strict";
// `memglow eval`: the private outputs (the eval set built from the transcripts, --details,
// --lookups: query texts and note names) are never written inside a git repository at a path
// that repository does not ignore (docs/LOOP-JOURNAL-PRODUCT.md, security review).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const evalCli = require("../lib/eval");

const hasGit = spawnSync("git", ["--version"], { stdio: "ignore" }).status === 0;

function sandbox() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "memglow-eval-private-")));
  const repo = path.join(root, "repo"), outside = path.join(root, "outside"), transcripts = path.join(root, "transcripts");
  for (const d of [repo, outside, transcripts]) fs.mkdirSync(d);
  // A work tree as the guard sees it: a .git entry at its top (a real one when git is there).
  if (hasGit) spawnSync("git", ["init", "-q", repo], { stdio: "ignore" }); else fs.mkdirSync(path.join(repo, ".git"));
  fs.writeFileSync(path.join(repo, ".gitignore"), ".eval/\n*.episodes.jsonl\n");
  return { root, repo, outside, transcripts, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}
function run(argv, env) {
  const out = [], err = [];
  const code = evalCli.main(argv, { out: (s) => out.push(s), err: (s) => err.push(s), env: env || {} });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("eval extract: the eval set is refused inside a git repository, written when git-ignored there or outside", () => {
  const s = sandbox();
  try {
    const inRepo = path.join(s.repo, "episodes.jsonl");
    const r = run(["extract", "--transcripts", s.transcripts, "--out", inRepo]);
    assert.strictEqual(r.code, 2);
    assert.match(r.err, /the eval set is not written to .*episodes\.jsonl: it is inside the git repository .*repo and is not git-ignored/);
    assert.match(r.err, /--allow-in-repo/);
    assert.ok(!fs.existsSync(inRepo), "nothing written");
    // A folder of the repository that does not exist yet is no way round.
    assert.strictEqual(run(["extract", "--transcripts", s.transcripts, "--out", path.join(s.repo, "new", "deep", "set.jsonl")]).code, 2);
    assert.ok(!fs.existsSync(path.join(s.repo, "new")));
    // Nor is a symbolic link from outside into the repository.
    fs.symlinkSync(s.repo, path.join(s.outside, "link"));
    assert.strictEqual(run(["extract", "--transcripts", s.transcripts, "--out", path.join(s.outside, "link", "set.jsonl")]).code, 2);
    // The default folder moved into the repository (MEMGLOW_EVAL_DIR) is checked too.
    assert.strictEqual(run(["extract", "--transcripts", s.transcripts], { MEMGLOW_EVAL_DIR: path.join(s.repo, "evals") }).code, 2);
    // Outside any repository: written, private.
    const ok = path.join(s.outside, "episodes.jsonl");
    assert.strictEqual(run(["extract", "--transcripts", s.transcripts, "--out", ok]).code, 0);
    assert.strictEqual(fs.statSync(ok).mode & 0o077, 0);
    // Written over a file that was readable by all: closed again.
    fs.chmodSync(ok, 0o644);
    assert.strictEqual(run(["extract", "--transcripts", s.transcripts, "--out", ok]).code, 0);
    assert.strictEqual(fs.statSync(ok).mode & 0o077, 0);
    // Said out loud: the user decides.
    assert.strictEqual(run(["extract", "--transcripts", s.transcripts, "--out", inRepo, "--allow-in-repo"]).code, 0);
    assert.ok(fs.existsSync(inRepo));
    if (hasGit) {
      // Git-ignored by that repository: fine (this is how .eval/ and eval-private/ work here).
      assert.strictEqual(run(["extract", "--transcripts", s.transcripts, "--out", path.join(s.repo, ".eval", "set.jsonl")]).code, 0);
      assert.strictEqual(run(["extract", "--transcripts", s.transcripts, "--out", path.join(s.repo, "mine.episodes.jsonl")]).code, 0);
    }
  } finally { s.done(); }
});

test("eval: --details and --lookups are refused inside a git repository before anything runs; the scorecard (numbers only) is not", () => {
  const s = sandbox();
  try {
    const kb = path.join(s.outside, "kb");
    fs.mkdirSync(kb);
    fs.writeFileSync(path.join(kb, "a.md"), "# A\n\nhello\n");
    for (const flag of ["--details", "--lookups"]) {
      const f = path.join(s.repo, "after.json");
      const r = run(["--kb", kb, "--no-search", "--no-maintenance", flag, f]);
      assert.strictEqual(r.code, 2, flag);
      assert.match(r.err, new RegExp(flag + " is not written to .*after\\.json: it is inside the git repository"));
      assert.ok(!fs.existsSync(f));
    }
    const card = path.join(s.repo, "card.json");
    const r = run(["--kb", kb, "--no-search", "--no-maintenance", "--out", card, "--details", path.join(s.outside, "after.json")]);
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(fs.existsSync(card) && fs.existsSync(path.join(s.outside, "after.json")));
  } finally { s.done(); }
});

test("eval: this repository's own .gitignore keeps the documented private folders out", { skip: !hasGit }, () => {
  const top = path.join(__dirname, "..");
  if (!fs.existsSync(path.join(top, ".git"))) return; // an installed package, not a checkout
  assert.strictEqual(evalCli.privateOutputProblem(path.join(top, ".eval", "episodes.jsonl")), null);
  assert.strictEqual(evalCli.privateOutputProblem(path.join(top, "eval-private", "after.json")), null);
  assert.match(evalCli.privateOutputProblem(path.join(top, "after.json")), /not git-ignored/);
  assert.match(evalCli.privateOutputProblem(path.join(top, "docs", "episodes.jsonl")), /not git-ignored/);
});
