# Night 12-23: security review of 0.7.12

Scope: the limited access tokens added in 0.7.12 (`memory-server/tokens.js`, `scoped.js`, the auth part of
`http.js`, the `source` option of `lib/store/store.js`), then a shorter look at the viewer and at the defaults.
Audit only: no product code was changed. Every test ran on a local instance (127.0.0.1) with invented notes.

Fixture used below, unless said otherwise: one limited token `lim` with
`"read": ["memory/work/acme"]` and the five read tools; visible notes under `memory/work/acme/`, hidden notes
under `memory/home/`. "Reproduced" means I ran it and saw the result; the rest is read from the code.

The claimed property: a limited token never learns the name, title, text or existence of a note out of its
scope (except what a visible note says in its own prose), cannot write, and a mistake in the tokens file never
widens access. **The filter at the source holds** (see "What held"). The findings are in the masking of visible
notes, in the tokens file, and in two side channels.

## Findings

### S1. Medium: one line of `[[` in a visible note stalls the whole server (reproduced)

`scoped.js` `LINK = /!?\[\[([^\]\n]*)\]\]/g` has no length bound: on a line of `[[[[[[…` with no `]]`, each
of the n starts scans to the end of the line. Measured on `maskText()` alone: 8 KB of `[[` takes 1.2 s, 40 KB
takes 28 s (quadratic; 200 KB would take minutes). The pass runs synchronously, for every visible note, on the
first request of a limited token after each change of the store: reads and writes of every client wait.
The text only has to reach a visible note (a pasted log, a page saved by an agent); the limited token itself
cannot write it.

- Repro: `node -e 'const {maskText}=require("./memory-server/scoped");const t=Date.now();maskText("[[".repeat(20000),new Set(),()=>false);console.log(Date.now()-t)'`
- Fix: bound the target as `lib/store/note.js` already does (`[^\][|#\n]{1,200}`), or scan with `indexOf`.
- Test: `maskText("[[".repeat(50000), …)` returns in under 100 ms.

### S2. Medium: a blank `read` entry means every folder (reproduced)

`cleanPrefix()` trims, so `"read": [" "]`, `["/"]`, `["\u00a0"]` and `["memory/work", " "]` all give
`everywhere: true`. A template whose variable is empty (`"read": ["${FOLDER}"]`) therefore opens the whole
memory; `tokens.js check` prints "folders all" and nothing else. This contradicts "a typo never widens access".
`"read": []` is refused, which shows the intent.

- Repro: `parseTokens({tokens:[{name:"t",sha256:"a".repeat(64),read:[" "]}]}).entries[0].everywhere` is `true`.
- Fix: refuse an empty or blank prefix in `read`; every folder is asked for by leaving `read` out (or by an
  explicit `"read": "all"`). Same for a JSON object with the key written twice (the last one wins silently).
- Test: each of the four forms above is refused.

### S3. Medium: `read` ignores case, so a sibling folder that differs only by case is visible (reproduced)

`allows()` lower-cases both sides. Right for `exclude` (it hides more), wrong for `read` on a case-sensitive
disk: with `read: ["memory/work/acme"]`, `Memory/Work/Acme/x.md` and `memory/work/ACME/x.md` are served.

- Repro: `allows(entry, "Memory/Work/Acme/x.md")` is `true`; over HTTP, `search_notes` returns that note.
- Fix: compare `read` on the NFC form without folding case (keep the folding for `exclude`), or refuse at load
  a `read` prefix that matches two real folders.
- Test: a note in `Memory/Work/Acme/` is absent from every answer of `lim`.

### S4. Medium: names of hidden notes that the masking misses (reproduced)

The docs say "Links to it and its file name become `[…]`". In a visible note these stay readable:

| In the visible note | Hidden note | Result |
|---|---|---|
| `part_of: Blue Heron Plan`, `Blue Heron Plan.md`, `[x](../home/Blue%20Heron%20Plan.md)` | `Blue Heron Plan.md` | kept: a file name with spaces is never in `hiddenNames` |
| `see: memory/home/ledger.md`, `[x](memory/home/ledger.md)`, `<a href="ledger.md">`, `memory://memory/home/ledger` | `ledger.md` | kept: one-word names are skipped by design, here with their folder |
| `[[ledger^block]]` | `ledger.md` | kept: the target does not resolve |
| `memory://vault/xyzzy-perma` | declares `permalink: vault/xyzzy-perma` | kept: permalinks are not in `hiddenNames` |
| `[x](garden%2Ddiary.md)` | `garden-diary.md` | kept: no percent-decoding |

`[[…]]` links, embeds, headings, aliases after `|`, relative paths and upper case are masked correctly.

- Fix: mask whole Markdown link targets and `memory://` URLs that resolve (after percent-decoding) to a hidden
  note; add declared permalinks and file names with spaces (matched as a phrase) to the names; mask a path whose
  folder is out of scope whatever its last segment. State the one-word limit in the docs.
- Test: the table above as a fixture; no answer of `lim` matches the hidden names.

### S5. Low: a hidden note with the same name masks a link between two visible notes (reproduced)

`isHidden()` resolves the target in the full store and takes the first candidate. Visible `second.md` holds
`[[main]]` and `[[Main Topic]]`, both visible. Once a full token creates `memory/home/main.md` (or a note titled
"Main Topic" in a folder sorted earlier), `lim` reads `see […] and […]`. The visible text is damaged, and the
flip tells `lim` that a hidden note of that name now exists.

- Fix: resolve in the view first; mask only when the view finds nothing and the full store finds a hidden note.
- Test: the scenario above; the text of `second` is unchanged.

### S6. Low: `/healthz` gives the total number of notes (reproduced)

A limited token (and a caller without a token) gets `notes: <count of the whole memory>`: 39 with the hidden
notes, 3 without. The count moves each time a hidden note is created or removed.

- Fix: leave `notes` out of the answer unless the token is full (or give the view's own count).
- Test: `/healthz` with `lim` is byte-identical with and without the hidden notes.

### S7. Low: the first request after any write is much slower (reproduced)

`createView().notes()` masks every visible note again at each new version of the store, even when the change
is in a hidden note. With 400 visible notes of 3 KB: 39 ms when nothing changed, 696 ms right after a full token
appended one word to a hidden note. A limited client that polls learns when the owner writes; the pass also
blocks the server for that time (see S1 and the PERF audit).

- Fix: keep the masked text per note while its raw text and the set of hidden names are both unchanged.
- Test: after an edit of a hidden note, `parseNote`/`maskText` are not called for unchanged visible notes.

### S8. Low: deleting the tokens file does not revoke the full tokens (reproduced)

A refused file keeps the full tokens already accepted (documented, for typos). A missing file is treated the
same way: after `rm tokens.json`, a `full` token still got 200 and wrote a note; it stopped only when a valid
file came back. Someone who revokes by removing the file revokes nothing until the next restart.

- Fix: `ENOENT` empties the list (it is not a typo); or keep the old full tokens for a bounded time only.
- Test: unlink the file, wait `RECHECK_MS`, the former full token gets 401.

### S9. Low: an `exclude` that hides nothing is accepted without a word (reproduced)

With a `/`, `exclude` is a prefix from the root: `"work/secret-"` hides nothing under `memory/work/`, and
`"memory/work/acme/audit-"` does not hide `memory/work/acme/sub/audit-x.md`. Both are as documented, but
`check` and the start-up log print them as if they worked.

- Fix: at load and in `check`, warn when a `read` or `exclude` prefix matches no note of the current memory.
- Test: `check` on such a file prints the warning.

### S10. Info: a symbolic link in a visible folder shows a hidden note (reproduced)

The store indexes a `.md` symlink that points inside the root under the link's own path, so
`memory/work/acme/alias.md → ../../home/ledger.md` is served to `lim`. Creating it needs access to the disk;
no tool can. Folder symlinks are not followed. Fix: in `createView()`, apply `allows()` to the real path too.

### Published version

Two points concern code that is already public (the viewer's exposure by default in the Docker image, and one
detail of an answer given without a token). They are described, with their reproduction, in a private note
kept outside the repository, together with a review of the tracked files for personal data.

## What I tried that held

- **Differential test**: the same visible notes with and without 36 hidden ones (same titles, same declared
  permalink as a visible note, same tags, links to and from visible notes), 87 calls per token on the five
  tools, for a folder token and for a name-`exclude` token. Every answer was byte-identical: results, snippets,
  scores, totals, pages, "closest notes", ids and entity ids, back-links, recent activity, directory counts.
- Hidden note asked by permalink, path, title, upper case, percent-encoding, `..`, `memory://`, glob,
  `metadata_filters`, `tag:`, numeric id: same answer as a note that never existed.
- Wrong argument types, empty and huge arguments, `__proto__` and `constructor` as tool names or argument
  keys: clean errors, no path, no stack, no "Internal error".
- JSON-RPC batches: each message goes through the same per-token dispatcher; a write tool inside a batch is
  "Unknown tool"; `tools/list` shows only the allowed tools.
- Sessions: a limited token cannot delete a session, cannot take over a full client's session id (it gets a
  new one), and the levers' shared state is never reached.
- `/api/maintenance` and `/api/maintenance/events`: 404 for limited tokens, also for the "every folder" one.
- "Every folder" token (the server's own tools): write tools refused, text files that are not notes, dot
  folders and `../tokens.json` not served.
- Moves through the write tools: hidden to visible, visible to hidden, rename into an `exclude` prefix,
  delete: the next answer of `lim` was right each time (no stale read, search, activity or listing).
- Tokens file: `full: "true"`, `full: 1`, `Full`, `write: true` without `full`, unknown tools, `"*"`, `..`,
  `.`, a string instead of a list, an empty list, group-readable file, bad JSON: all refused, limited tokens
  off. A valid file without a token revokes it within 2 s. Two tokens with one fingerprint: refused.
- `Authorization`: only `Bearer`; a token with one more character or in upper case is refused; all fingerprints are
  compared in constant time. A request with an `Origin` header is refused before anything else.
- Logs: token names and tool names only; the user agent is reduced to printable ASCII.
- Viewer (read from the code, two requests run): writes need the page's header, a same-host `Origin` and
  `Sec-Fetch-Site`; CSP `script-src 'self'`; note text and AI output are escaped before `innerHTML`; SSE streams
  are capped; the AI gets no tool, its answer is validated and shown as a diff before anything is written.
  One remark: the prompt wraps the note in `<note>…</note>` without neutralising a literal `</note>` in the text.

## Not done

Full test suite, browser tests, and `docs/demo.gif` frame by frame. Timing of the token comparison itself was
not measured (the code compares every fingerprint with `timingSafeEqual`).
