#!/usr/bin/env node
"use strict";
/**
 * Refuses personal data in tracked files. Run before a commit:  node scripts/check-private.js
 *
 * Always: a private-range IPv4 address other than the invented examples below, and a path into a
 * user's `.claude/jobs` folder.
 * With MEMGLOW_PRIVATE_WORDS=/path/outside/the/repository/words.txt (one word or expression per
 * line, `#` for comments): any of them, case and accents aside, as a whole word. The list itself is
 * never committed, and a finding names its line number in the list, not the word.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

/** Invented addresses already used by the examples and tests. New ones: prefer 192.0.2.0/24. */
const EXAMPLE_IPS = new Set(["10.0.0.2", "10.20.7.4", "172.17.0.1", "192.168.0.10"]);
const PRIVATE_IP = /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}(?!\.?\d)/g;
const JOBS_PATH = /\/(?:home|Users)\/[^\/\s"'`<>]+\/\.claude\/jobs\b/;

const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function readWords(file) {
  return fs.readFileSync(file, "utf8").split("\n")
    .map((l, i) => ({ line: i + 1, word: fold(l.trim()) }))
    .filter((w) => w.word && !w.word.startsWith("#"))
    .map((w) => ({
      line: w.line,
      word: w.word,
      re: new RegExp("(?<![\\p{L}\\p{N}])" + w.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}])", "u"),
    }));
}

/** Findings in one text: [{ line, what }]. */
function check(text, words) {
  const found = [];
  String(text).split("\n").forEach((raw, i) => {
    const add = (what) => found.push({ line: i + 1, what });
    for (const ip of raw.match(PRIVATE_IP) || []) if (!EXAMPLE_IPS.has(ip)) add("private network address");
    if (JOBS_PATH.test(raw)) add("path into a .claude/jobs folder");
    if (words && words.length) {
      const l = fold(raw);
      for (const w of words) if (l.includes(w.word) && w.re.test(l)) add("entry at line " + w.line + " of the private word list");
    }
  });
  return found;
}

function run(root, env) {
  const words = env.MEMGLOW_PRIVATE_WORDS ? readWords(env.MEMGLOW_PRIVATE_WORDS) : null;
  const files = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
  const out = [];
  for (const f of files) {
    let buf;
    try { buf = fs.readFileSync(path.join(root, f)); } catch { continue; } // deleted, not yet staged
    for (const hit of check(f, words)) out.push(f + ": file name: " + hit.what);
    if (buf.subarray(0, 8000).includes(0)) continue; // binary
    for (const hit of check(buf.toString("utf8"), words)) out.push(f + ":" + hit.line + ": " + hit.what);
  }
  return out;
}

if (require.main === module) {
  const out = run(path.join(__dirname, ".."), process.env);
  if (out.length) {
    console.error(out.join("\n"));
    console.error(out.length + " finding(s).");
    process.exitCode = 1;
  }
}

module.exports = { check, readWords, run };
