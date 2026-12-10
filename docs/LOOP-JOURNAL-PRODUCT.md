# Product loop journal: first run and security re-review

Branch `feat/product5-loop`, from `release/0.7.5`. Two parts: the first-run experience of a new
public user, measured and fixed as a loop; a security re-review of what was added since 0.7.1.

# Round 5 (2026-12-10)

## How the first run is measured

A scripted walkthrough, run as a new user would:

- a clean temporary `HOME` and an empty folder, no notes, no AI tool installed;
- the repository packed with `npm pack`, the tarball installed with `npm install --offline`
  (memglow has no dependency, so nothing comes from the network);
- then the README followed literally, each command timed, every non-zero exit counted as an error;
- the client side is played with `curl` on `/mcp` (initialize, `write_note`, `search_notes`) and by
  running the `headersHelper` command with a `CLAUDE_CODE_SESSION_ID`; Claude Code itself is not
  installed on the test machine, so `claude mcp add-json` is printed and checked as JSON, not run;
- the viewer is asked for `/api/graph` to see whether the note written is a bubble.

Servers are started as `node node_modules/.bin/memglow …` (what `npx memglow` runs) so that the
script holds their PIDs and stops exactly those. Wall times are from a shared machine: read the
step and error counts first, the seconds as an order of magnitude.

## Baseline: the README of 0.7.5, followed literally

18 steps, 5 errors, 37 s (a second run: 20 s).

| # | Step | Result |
|---|---|---|
| 1 | `npm install <tarball>` | ok |
| 2 | `npx memglow init` (quick start, line 1) | **exit 1**: "no notes folder found — pass one with --dir". A new user has neither a basic-memory project nor an Obsidian vault |
| 3 | `npx memglow init --dir ~/notes` (the example the error gives) | **exit 1, the same message**: the folder does not exist, and the message does not say so |
| 4 | `mkdir ~/notes` (guessed) | ok |
| 5 | `npx memglow init --dir ~/notes` again | ok. It ends on "start the viewer with `memglow`": there is no `memglow` on the PATH of an npx user |
| 6–7 | `npx memglow`, `npx memglow doctor` | ok |
| 8 | "5-minute start", step 1: `memory-server --root ~/knowledge …` | starts, "0 notes indexed". `~/knowledge` does not exist, nothing says so. It is also not the folder `init` was given two steps earlier |
| 9 | "5-minute start", step 2: `"headersHelper": "node /path/to/memglow/hooks/memglow-headers.js"` | a placeholder: the reader has to find the file (`node_modules/memglow/hooks/`, guessed) |
| 10 | write a note | **error**: "Path is not allowed: it resolves outside the project" |
| 11–13 | `mkdir ~/knowledge` (guessed from nothing), restart, write again | ok |
| 14 | search it | ok |
| 15 | is the note in the viewer? | **no**: the viewer was set up on `~/notes`, the memory server on `~/knowledge` |
| 16–17 | `init --dir ~/knowledge`, restart the viewer | ok |
| 18 | is the note in the viewer now? | **still no**: the note is `Coffee order.md`, and the viewer only shows file names made of letters, digits, `.`, `_`, `-`. Nothing says so anywhere on the path |

Also seen: `memglow doctor` says "Memory server: not connected (optional)" while one is running.

## Round 5.1 — a memory server on a folder that does not exist: KEPT

- **Change.** `memglow memory-server`: a `--root` that does not exist is created when the server
  may write (`--read-write`), with one log line; read-only, the server starts and warns that
  there is nothing to read; a `--root` that is a file is an error (exit 1).
- **Walkthrough.** Steps 10–12 disappear (one error less).
- Tests: `test/first-run-memory-server.test.js` (the rule, and a server started over stdio on a
  missing folder: first write and first search work).

## Round 5.2 — doctor says which notes the viewer does not show: KEPT

- **Change.** The notes check counts the Markdown files whose name the viewer skips and says what
  to do (`--kebab-filenames`, or rename). An empty folder is said to be normal for a new memory.
- **Walkthrough.** Step 18 of the baseline has an explanation; with round 5.3 it no longer happens.
- Tests: `test/first-run-doctor.test.js`.

## Round 5.3 — init starts a notes folder and prints the next commands: KEPT

- **Change.** With no notes found, `init` proposes `~/notes` and creates it (asked when
  interactive); a `--dir` that does not exist is created. Its last lines are the memory server
  command on that same folder (with `--kebab-filenames`, so that what is written is shown) and the
  `claude mcp add-json` line with the path of the helper it just installed
  (`~/.memglow/app/hooks/memglow-headers.js`). Run through npx, commands are printed as
  `npx memglow …`. `installer.init()` called by anything else still refuses a missing folder.
- **Walkthrough.** 18 steps, 5 errors → 9 steps, 0 errors (18 s; a later run 26 s on a busier
  machine). Nothing is guessed any more: every command after `init` is copied from its output.
- Tests: `test/first-run-init.test.js`, `test/doctor.test.js`.

## Round 5.4 — README: one quick start, features, measured scores: KEPT

- **Finding.** 1913 lines. Two quick starts in a row that did not agree (see steps 8 and 15), the
  feature table after them, no search score anywhere, 670 lines of memory server reference in the
  middle.
- **Change.** 451 lines. Order: quick start (the four commands of round 5.3), features (two rows
  added: the memory server and the maintenance workers), "Measured", screenshots, works with, how
  it works, install, a documentation table, notes, demo, security, FAQ. The reference sections are
  moved word for word to `docs/memory-server.md`, `memory-cost.md`, `assistant.md`, `viewer.md`,
  `integrations.md`, `configuration.md`, links rewritten by script. Every anchor linked from
  outside (`docs/index.html`, `mcp-proxy/README.md`, `docs/api.md`, the changelog) is kept in the
  README.
- **The scores quoted** are those of `docs/LOOP-JOURNAL-ENGINE.md` (round 3 table, unchanged by
  round 4): 157 confirmed labels 40.1 / 64.3 / 88.5 / MRR 0.550, family 94.3 / 0.725, all 173
  labels 36.4 / 58.4 / 80.3 / 0.499, answer reachable 95.7%, 3016 effective tokens per lookup,
  session start 2573 tokens, search 9 / 20 ms of CPU. `docs/EVAL.md` describes the method and holds
  no score, so the journal is the source. The README says what they are: one person's memory,
  labels that favour the engine in place, not a public benchmark.
- Tests: `test/docs-links.test.js` (every relative link and anchor of the README and its pages,
  the README's length and order, the quick start equal to what `init` prints, the scores equal to
  the journal's).
- Not done: `CHANGELOG.md` is left to the release (a test reads its first heading).

## Round 5.5 — doctor finds the memory server of the quick start: KEPT

- **Change.** With no `MEMGLOW_MEMORY_URL`, doctor asks `127.0.0.1:8000/healthz` once: "running
  at … (not linked to the viewer)", or "none found" and how to start one. Never a failure.
- **Walkthrough.** Same 9 steps; the last one now confirms the server the user just started
  instead of "not connected".

## Where the first run stands

| | 0.7.5 | now |
|---|---|---|
| steps to a note written, found and shown | 18 | 9 |
| errors on the way | 5 | 0 |
| commands the reader has to guess | 4 (two `mkdir`, the helper's path, the second `init`) | 0 |
| wall time of the script | 20–37 s | 18–26 s |
| README | 1913 lines, quick start in two parts | 451 lines, one quick start |

Other documented connections, tried once on the tarball: the memory server over stdio, the
read-only `memglow-mcp` over stdio, the MCP proxy in front of a stdio memory server. All three
answer `initialize` and `tools/list`.

Left for later, best first:

1. The viewer skips `Coffee order.md` in silence. Doctor now says it; the viewer itself (or a
   default of `--kebab-filenames` for a new folder) would be the real fix. Both belong to other
   loops (viewer, memory server defaults).
2. `memglow init` could offer to start the memory server and write the Claude Code entry itself.
3. `memglow doctor` cannot test a real Claude Code connection; the `claude mcp add-json` line was
   checked as JSON only.
4. The stdio memory server without `--levers` lists 23 tools, with them 11: the quick start uses
   `--levers`, the stdio examples of `docs/memory-server.md` do not say it.

# Security re-review (v0.7.1..HEAD)

Scope: `git diff v0.7.1..HEAD --stat` (81 files, +9899 −329), then each new surface read and,
for the viewer, probed on a throwaway instance.

## Fixed

**S1 (medium) — `memglow eval`: private outputs could land in a repository.** The eval set built
from the Claude Code transcripts, `--details` and `--lookups` hold the user's search queries and
note names. They default to `~/.memglow/eval`, but `--out` / `--details` / `--lookups` take any
path, `.gitignore` only covers `.eval/`, `eval-private/` and `*.episodes.jsonl`, and
`docs/EVAL.md` itself showed `--details after.json`, which in a checkout is an untracked, not
ignored file. Now refused (exit 2, before any work) when the path is inside a git work tree and
not ignored by it, symbolic links and folders not yet created included; `--allow-in-repo`
overrides. The three files are forced to mode 600 when they overwrite an older file. The doc
example now writes to `~/.memglow/eval/`. Tests: `test/eval-private-output.test.js`.

## Reviewed, no change needed

- **`POST /api/maintenance/issue-dismiss`.** Page password, memglow header, same origin, rate
  limit, 1 KB body, strict shape (`rule` `[A-Z]\d{1,2}`, strings ≤ 200 without control
  characters), 500 entries at most, written to memglow's data folder only. Probed: 403 without
  the header, cross-origin and with a foreign `Host`; 400 on a bad rule; 413 over 1 KB. A stored
  `note` such as `<img onerror=…>` is only ever rendered through `cEsc`, under a CSP without inline
  script.
- **gzip of JSON and static files.** Only on `Accept-Encoding: gzip` (`q=0` honoured), text types
  only, never the event streams; static files come from a fixed table (no path from the request);
  `Vary: Accept-Encoding` is set.
- **Panel reload.** Client-side only: one refetch of the panel's own data on return, at most
  every 5 s.
- **`?note=` deep link.** Read with `URLSearchParams`, used only as a key of the loaded graph and
  then through `encodeURIComponent` in a fetch. Never written into the page, never a navigation:
  no XSS, no open redirect (a payload in `?note=` is not reflected; `//host/` paths serve the page).
- **Write journal.** Every target goes through the writer's `cleanRel` / `target` (no `..`, no
  dot-folder, no symbolic link out of the root), at commit and at recovery; intent files are mode
  600 in a 700 folder and are checked against their own checksums before anything is written.
- **`memglow repair-chains`.** Dry-run by default; new names are built from existing file names
  and a slugged heading (no separator can enter); symbolic links are not followed; everything
  changed is first copied to `.trash/<timestamp>/`.
- **`memglow eval extract`, logs.** Prints counts only; an episode keeps the query (secret-looking
  lines masked), slugs, sizes and hashed evidence terms, never a note body or a tool answer.

## Left open, by severity

| Severity | Finding | Why it is left |
|---|---|---|
| Low | Write-journal recovery accepts any file name the writer accepts (not only `.md`) and does not re-run `nameProblem`. With no data folder the journal lives in `<notes>/.memglow-journal/`, so whoever can drop a file there can have a text written elsewhere under the root at the next start | Needs write access to the notes folder already; confined to the root, never a dot-folder. Engine code (maintenance loop): restrict recovery to `.md` there |
| Low | The evidence hashes of the eval set are unsalted SHA-1 prefixes of single words: a dictionary recovers common words | The file is private (mode 600, now kept out of repositories); say "obfuscated", or salt per set |
| Low | `maskSecrets` on a query only catches `key: value` shapes and known token formats: "wifi password hunter22" stays in the eval set | Same file, same protection; a wider mask would also hide ordinary queries |
| Low | gzip over HTTPS of JSON that holds note text (BREACH class) | Needs an attacker-chosen string reflected in the same answer and cross-site requests, which the same-origin and host checks refuse |
| Info | `?note=constructor` passes the `parId[...]` test (an inherited key): one 404 fetch, nothing else | Viewer code: use `hasOwnProperty` when that file is next touched |
| Info | `repair-chains --report <file>` and its output hold note names and a few note lines | The path is the user's; could reuse the guard of S1 |
| Info | `repair-chains` writes its temporary files with a guessable name in the notes folder | Needs local write access to that folder |

# Commits

1. memory server: a notes folder that does not exist is created (read-write) or warned about (read-only)
2. doctor: counts the notes whose file name the viewer does not show; an empty folder is said to be normal
3. init: starts a notes folder when there is none, and prints the next commands with real paths
4. eval: private outputs are refused inside a git repository unless git-ignored there
5. README: quick start first, features, measured scores; the reference moves to docs/
6. doctor: finds a memory server started as the quick start says, linked to the viewer or not
7. this journal
