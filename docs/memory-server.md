# memglow — The memglow memory server

[← back to the README](../README.md)

<a id="memory-server"></a>
## 🗃️ memglow memory server (preview)

A third, separate piece, still a **preview** (internal stage 0.4.5.2): memglow as the memory
server **itself** — a fast, file-based MCP memory server, tool-compatible with basic-memory's
own tools: same tool names, same arguments, compatible text output (`# Search Results` blocks
with `- permalink:` lines, `# Context:`, `## Recent Activity:` …), so existing clients, hooks
and the [MCP proxy](integrations.md#mcp-proxy) in front of it keep working unchanged. Your Markdown files stay
the source of truth throughout — this server reads and writes the same notes folder basic-memory
does, in the same layout, nothing in a database. Notes are indexed in memory and refreshed on
every file change (one non-recursive `fs.watch` per note folder — never `.git`, `.trash` or any
dot-folder, so a git snapshot costs nothing; a change is visible in well under a second — plus a
cheap fallback rescan every `--poll-ms`, 3 s by default). `--no-watch` (rescan only) is no longer
needed to keep a `.git` folder in the notes root quiet: it was, before 0.4.10.4, when the watch was
recursive. Searches are lexical (BM25-style;
accents folded, English + French stop-words, title boost, `"phrases"`, `AND`/`OR`/`NOT`/`-word`,
`prefix*`, `tag:x`) and answer in milliseconds, many requests at once. Zero dependencies.

**Quick start — try it as a shadow first, enable writes only once you trust it:**

```bash
memglow memory-server --root ~/knowledge --listen 127.0.0.1:8000   # Streamable HTTP on /mcp, read-only
memglow memory-server --root ~/knowledge --stdio                    # or stdio
memglow memory-server --root ~/knowledge --listen 127.0.0.1:8000 --read-write \
  --on-write 'node ~/bin/snapshot-notes.js'                         # writes on, git snapshot after them
# also: node memory-server/memglow-memory-server.js … / npx memglow-memory-server …
```

New to memglow, with no memory server yet? The [quick start of the README](../README.md#quick-start)
is shorter: `memglow init` prints this command for your folder. A `--root` that does not exist is
created when `--read-write` is given, it is under your home folder and its parent folder exists
(said in the log); otherwise, and always read-only, the server starts and warns that there is
nothing to read, so a mistyped path is never turned into a new, empty memory.

1. Point it at a **read-only copy** of your notes folder (or the real one — it never writes
   without `--read-write`) and run it alongside basic-memory, unused by any client yet: a
   **shadow deployment**. `--read-only` makes the read-only default explicit and always wins
   over `--read-write` if both are given.
2. **Compare it with basic-memory call by call** using `bench/compat.js` (latency, identical
   reads, search overlap, text shape — see below) before trusting it with real traffic.
3. **Switch the upstream**: point your hooks / the [MCP proxy](integrations.md#mcp-proxy) at this server instead
   of basic-memory (`memglow-mcp-proxy --upstream http://127.0.0.1:8000/mcp`, or the stdio form
   in front of `memglow memory-server --stdio`) — reads only, still no `--read-write`.
4. Once you are comfortable, add `--read-write` to enable the write tools, and only then **stop
   basic-memory**.

**Safety flags**: `--read-only` / `--read-write` (writes are off unless `--read-write` or
`MEMGLOW_MEMORY_READ_WRITE=1` is given; `--read-only` always wins over either), `--token` /
`MEMGLOW_MEMORY_TOKEN` (requires `Authorization: Bearer …` on every request but `GET /healthz` —
in Docker, prefer `--env-file` over an inline `-e MEMGLOW_MEMORY_TOKEN=…`, the same way
`docker-compose.example.yml` keeps `MEMGLOW_TOKEN` in `.env` rather than the compose file itself,
so the token never lands in shell history or `docker inspect`; see the one-container example
below), `--allow-origin` (a browser-style `Origin` header is refused unless listed — MCP/CLI clients send
none and are accepted either way), `--on-write CMD` (a debounced hook run after writes, e.g. a
git snapshot), `--file-mode` (force the mode of files it writes, instead of keeping the existing
one), `--fsync-mode sync|deferred|none` (see **Write durability** below; `--no-fsync` = `none`), `--kebab-filenames`
/ `MEMGLOW_MEMORY_KEBAB_FILENAMES=1` (write new notes as `kebab-case.md` instead of
basic-memory's as-is title, accents transliterated: a title `Chantier air loft Nimbus – état au
2026-10-11 soir` gives `chantier-air-loft-nimbus-etat-au-2026-10-11-soir.md`, while the
frontmatter `title:` keeps the title exactly as given — useful since memglow's own note index
only resolves slugged file names; pair it with the `slugHint` lever to also nudge the assistant
towards slug titles in a sub-folder).

**Measured — on the author's memory** (not a controlled benchmark; see `bench/compat.js` and
`bench/memory-server-speed.js` to measure your own): search ≈20–75 ms vs ≈45 s for
basic-memory on the same notes folder; writes ≈50 ms with `--fsync-mode deferred` vs 2–4 s for
basic-memory; relevance (MRR) 0.28 vs 0.13 on 31 real search→read pairs; reads byte-identical
between the two servers. No claim beyond what was measured this way — your own notes, query mix
and hardware will differ.

- **Search text output** (0.4.10.6, leaner): one `### title` block per hit with `- permalink:`,
  `- score:` and a `- match:` excerpt of at most 120 characters around the query (no match line
  when it would only repeat the title), and a short footer (`*10 results, page 1, more: page=2*`).
  The `external_id` line is gone from the text (it stays in `output_format: "json"`). About
  −30 to −40 % tokens per 10-hit search. `--no-structured-read` (env
  `MEMGLOW_MEMORY_STRUCTURED_READ=0`) also drops the FastMCP `structuredContent` copy of the note
  from `read_note`'s text answer.
- **Lean answers** (`--lean-answers`, env `MEMGLOW_MEMORY_LEAN_ANSWERS=1`, or
  `"memoryServer": { "leanAnswers": true }` in `memglow.config.json`; **off by default** — it
  changes the shape of answers, nothing else): fewer tokens per call, same information.
  - Every answer is sent **once**: no `structuredContent` copy of the text (Claude Code hands
    the model that copy JSON-encoded — `{"result":"…\n…"}` — instead of the plain text), and
    `tools/list` then declares no `outputSchema` for those tools, so the answers stay valid MCP.
    `read_content` and the ChatGPT-style `search` / `fetch` keep their structured answers.
  - `search_notes` text: no `*project: …*` line, no `- score:` line (the order is the ranking),
    no echo of the query in the heading, and a hit whose title is only its file name again is
    one line, `### permalink: …`, instead of a title line and a permalink line.
  - `write_note` / `edit_note` text: what was done, the permalink, the operation, and the links
    that point nowhere (by name). No project, file path, checksum, counts or session footer.
  - `recent_activity` and `list_directory` text: no internal `id:` (no tool takes it).
  - `build_context`: compact Markdown unless `output_format: "json"` is asked (it was JSON by
    default: about twice the tokens for the same note and links).

  Measured with `bench/core-perf.js` on a 478-note memory (≈ bytes / 4, as the model receives
  them): a 10-hit search −9 to −10 %, `recent_activity` −38 %, `build_context` −51 %, a note read
  −1 to −2 % (the JSON escapes of the copy), half the bytes on the wire for every call. JSON
  answers asked explicitly (`output_format: "json"`) keep every field. The levers (stateView,
  dedupe, multiQuery, hints) work unchanged on lean answers. If a client of yours parses the
  `- score:` or `- permalink:` lines or reads `structuredContent.result`, leave it off.
- **Read tools**: `search_notes`, `read_note`, `read_content`, `view_note`,
  `build_context`, `recent_activity`, `list_directory`, `list_memory_projects`,
  `list_workspaces`, `search` / `fetch`, `basic_memory_diagnostics`, `memory_core`,
  `memory_index_level`. `read_content` serves text
  and image files only (`.md .txt .json .csv .yaml .yml .png .jpg .jpeg .gif .webp .svg .pdf`,
  since 0.4.9.1); `--serve-files any` (or `MEMGLOW_MEMORY_SERVE_FILES=any`) serves any regular
  file under the root, as before. `schema_*`,
  `create_memory_project` and `delete_project` answer "not supported".
- **Per-project core loading — `memory_core` / `memory_index_level`** (internal 0.5.1.1): the
  index note (`--index MEMORY,index`, env `MEMGLOW_MEMORY_INDEX`) loaded whole at every session is
  the biggest part of the [Memory cost](memory-cost.md#memory-cost); `memory_core` answers with
  just (a) a compact global index — one line per top-level group (`## heading` in the index),
  naming only its CONFIRMED hubs ([hub and spoke](hub-and-spoke.md)'s `part_of`/structural
  detection — a group with no confirmed hub lists none; with none known at all, every entry
  counts, the honest fallback), never their hooks; (b) the hub(s) matching `cwd` / `project`, in
  full; (c) one line on how to expand (`read_note` / `memory_index_level`). Matching order:
  1. an explicit `coreMap` in `memglow.config.json` (`{"<path-or-repo-glob>": "<hub-slug>"}`,
     `~` honoured — read-only even in the control panel, never editable from the browser, and
     never read from a `./memglow.config.json` inside the notes folder itself, the same
     trust boundary as everywhere else), or `MEMGLOW_MEMORY_CORE_MAP` (a JSON object, for
     overrides/tests);
  2. a candidate's own `project_paths:` (glob, `~` honoured) or `repo:` frontmatter;
  3. a word match between `cwd`'s last two path segments / `project` hints and a candidate's id,
     title, description and index hook;
  4. no match at all → the top-3 most-read hubs, from memglow's own accounting file
     (`activity-counts.json` in `MEMGLOW_DATA_DIR`), when one is configured and has per-note
     data. Still nothing to show → (0.5.3) a one-line savings summary for the last 7 days from
     `proxy-savings.json` instead, when THAT file has data (the common case for a deployment
     that only ever runs the MCP proxy / all-in-one levers, which never writes
     `activity-counts.json` at all) — otherwise memglow says so plainly.
  `budget_tokens` (default 1500) truncates to whole lines and says what was cut.
  `memory_index_level(level, group?)` is the deterministic (no AI) tree it is built from:
  `level=0` groups + confirmed hubs, one compact line each (same filtering as above); `level=1`
  the same as a `## group` / `- hub` block; `level=2` the index exactly as stored, hooks
  included; `group` restricts the answer to one group. Measured: level 0 ≈168 tokens on the
  author's real ~2,390-token index (7 %); on `demo/memory` and `test/fixtures/synthetic-index-70.md`
  (no confirmed hubs — nothing there declares `part_of`), it degrades to the honest "every entry
  counts" fallback, ≈22–23 % of the full index — still well under it, and ≈4 % on the same
  synthetic index once hubs ARE confirmed. A ready-to-use **SessionStart hook**,
  `hooks/memglow-session-core.js`, calls `memory_core` with the session's own folder (and its
  git remote) over HTTP (`MEMGLOW_MEMORY_URL`, bearer token from `MEMGLOW_MEMORY_TOKEN` or
  `~/.config/memglow/token`) and prints the hook JSON
  (`hookSpecificOutput.additionalContext`); it **fails open on anything at all** — server down,
  bad token, a timeout, a malformed answer — printing nothing, exit 0, so a session never starts
  broken. Wire it in Claude Code's `settings.json`:
  ```json
  { "hooks": { "SessionStart": [ { "hooks": [
      { "type": "command", "command": "node /path/to/hooks/memglow-session-core.js" }
  ] } ] } }
  ```
- **Write tools — only with `--read-write`** (or `MEMGLOW_MEMORY_READ_WRITE=1`; `--read-only`
  always wins). Without it they answer `memglow memory server: read-only (phase A / shadow mode)`.
  - `write_note` creates `<directory>/<title>.md` with the frontmatter laid out as
    basic-memory lays it out (`title`, `type`, `permalink`, the `metadata` keys, `tags`;
    same quoting and line folding), merges a frontmatter the content itself starts with, and
    refuses an existing note unless `overwrite=true` (`--overwrite-default` flips that default).
    Replacing keeps the note's other frontmatter keys and its permalink, and copies the previous
    version to `.trash/` first.
  - `edit_note`: `append`, `prepend` (after the frontmatter), `find_replace` (exactly
    `expected_replacements` occurrences, default 1, else nothing changes), `replace_section`
    (`replace_subsections`, default true), `insert_before_section`, `insert_after_section` (a
    missing or duplicated heading is an error); `metadata` merges frontmatter keys with any
    operation. Everything not changed stays byte-for-byte (CRLF and BOM included).
    `append`/`prepend` on a missing note create it.
  - `move_note` (a note or, with `is_directory`, a folder) never replaces an existing file; the
    permalink is kept (`--update-permalinks-on-move` makes it follow the new path).
  - `edit_note`, `move_note` and `delete_note` refuse an identifier that only matches by title or
    file name and fits several notes (use the permalink). A frontmatter change is read back before
    it is written: if any key would not read back as intended, nothing is written.
  - `delete_note` **never deletes**: files move to `<root>/.trash/<timestamp>/<same path>`, a
    dot-folder nothing indexes, searches or serves. Restore = move the file back; empty the trash
    by hand.
  - Answers keep basic-memory's shape (`# Created note` / `# Updated note` / `# Edited note (op)`
    with `project:`, `file_path:`, `permalink:`, `checksum:` lines; `true`/`false` for one
    delete), so the proxy's levers keep working.
- **Write safety**: one global write queue (writes run one at a time, in order — no lost update;
  reads never wait); every path must stay inside the root's real path (no `..`, no dot-folders,
  no symlink leading out); atomic replace (temporary dot-file in the same folder, fsync, rename,
  folder fsync — a crash leaves the old file; `--no-fsync` for very slow disks); a file changed
  on disk during an edit is re-read and the edit redone; a new note never replaces a file that
  appeared meanwhile; the index is updated by the write itself (the next read sees it, the watcher
  re-reads nothing). Files keep their mode, and a new note file gets `0660` (since 0.4.9.1; it
  used to get `0666` minus the umask, usually world-readable — `--file-mode 0664` to force a mode
  on every file written); its group still comes from the folder. Running as root,
  new files and folders take the owner of the folder they are created in (a container running as
  root keeps the share's owner, e.g. 1000:100 on a NAS). Names differing only by Unicode normalisation (NFD
  from a Mac over SMB) reuse the existing folder or file instead of creating a twin.
- **Write durability — `--fsync-mode`** (0.4.10.1; env `MEMGLOW_MEMORY_FSYNC`, or
  `"memoryServer": { "fsyncMode": "deferred" }` in `memglow.config.json` — read only from
  `MEMGLOW_CONFIG` or `~/.memglow/`, never from the current folder). Every mode writes atomically
  (temporary file + rename): a reader, or a crash/`kill -9` of the server, always finds the old or
  the new version of a note, never a mix.
  - `sync` (**the default**): the file and its folder are fsync'd before the write is answered —
    nothing answered is ever lost, even to a power cut. Slow on some disks: an fsync on a busy
    btrfs volume can take a second or more.
  - `deferred`: answered right after the rename; the file and folder fsyncs run just after, in
    the background (shutdown and `idle()` wait for them). **Trade-off**: a power cut (or a kernel
    crash) inside the deferred window can lose that last write. The window is the time the
    background fsyncs take: about a second on a quiet disk, but **several seconds (or more) on a
    slow or busy btrfs volume**, and longer after a burst of writes — the note is then still its
    previous version (or, for a note just created, missing or empty) — but a file is never torn.
    "Never torn" relies on the filesystem writing a replaced file's data before the rename that
    replaces it (ext4's default `auto_da_alloc`, btrfs' rename-over-existing flush — Synology
    volumes are one or the other). **On XFS, or ext4 mounted `noauto_da_alloc`, an edited note
    can come back EMPTY after a power cut in that window** (the previous version lost too): use
    `sync` there. A note just created (hard link) or moved within that second is in the same
    window. A failed background fsync (EIO) is logged and counted (`deferredSyncErrors`). A crash or `kill -9` of the server alone loses nothing (the data is
    in the OS cache). Safe with a UPS. Measured on a temp folder: write p50 ≈8 ms instead of ≈2.4 s.
    Pending fsyncs are coalesced (each file and each folder once per batch) and run 8 at a time.
  - **Shutdown**: on SIGTERM / SIGINT the server waits for writes in progress and pending fsyncs,
    at most `--shutdown-timeout` seconds (default 25, env `MEMGLOW_MEMORY_SHUTDOWN_TIMEOUT`).
    Give the container a longer grace period than that, or the runtime kills it first:
    `docker run --stop-timeout 30 …`, or `stop_grace_period: 30s` in docker compose (Docker's
    default is 10 s).
  - `none`: no fsync at all (still atomic); the OS writes the data back on its own schedule
    (typically within 30 s).
  The settings panel shows the active mode as a read-only badge under "Memory server" (when
  that server's full status is visible to it); it cannot be changed from the page.
- **File names**: the title as is, like basic-memory (`--kebab-filenames` or
  `MEMGLOW_MEMORY_KEBAB_FILENAMES=1` for kebab-case, accents transliterated; the frontmatter title
  is kept as given). memglow's
  own note index (viewer, proxy levers) only knows notes whose file name is a slug, so with
  free-form titles prefer `--kebab-filenames`.
- **Run it as the notes folder's owner** (1000:100 on the NAS) **or as root**: a write replaces the
  file, so a server running as another user makes every note it touches its own (it warns at
  startup). As root, new files get the folder's owner, and group-write when the folder has it.
- Startup removes temp files an interrupted write left (`.mg-<hex>.tmp`) and reports notes present
  under two paths (an interrupted move) in `basic_memory_diagnostics`.
- **`--on-write CMD`**: a shell command run in the notes folder after writes, debounced (10 s of
  quiet by default, `--on-write-delay-ms`, never less; at most 60 s after the first pending
  write), never blocking a write, never two at once; `MEMGLOW_CHANGED_FILES` lists the changed
  paths (one per line). Meant for a snapshot, e.g. a script that `git add -A && git commit`s the
  notes folder.
- **One project** (`--project`, default `main`): permalinks are the frontmatter `permalink:` when
  present, else `<project>/<path>`; `project` / `project_id` / `workspace` arguments are accepted
  and ignored.
- **Semantic search is optional, off by default**: `search_type` `vector` / `semantic` / `hybrid`
  run the same lexical engine UNLESS a local embeddings provider is configured (no model ships
  with memglow, no new dependency) — see **Semantic search (optional)** below.
- **HTTP**: legacy sessions (`initialize` → `Mcp-Session-Id`) and the MCP 2026-07-28
  per-request mode (no session, `MCP-Protocol-Version` header and/or `params._meta`) both work;
  JSON answers, or one SSE event for a client that only accepts `text/event-stream`. See
  **Session identity with Claude Code (headersHelper)** below for the 2026-07-28 case with
  Claude Code specifically, where the per-connection fallback alone is not enough.
- **Security**: a request carrying an `Origin` header (a browser page — DNS rebinding) is
  refused unless listed with `--allow-origin` (default: none; MCP and CLI clients send no
  Origin and are accepted). `--token` (better: env `MEMGLOW_MEMORY_TOKEN`) requires
  `Authorization: Bearer …` on every request but `GET /healthz`. Only regular files whose real
  path stays inside `--root` are indexed or read: symlinks leaving it, dot-files/dot-folders
  (`.git/…`) and special files are refused.
- `bench/compat.js` compares it with another server call by call (latency, identical reads,
  search overlap, text shape); `bench/memory-server-speed.js` measures it on a notes folder.

<a id="session-identity"></a>
### Session identity with Claude Code (headersHelper)

Claude Code talks MCP 2026-07-28: **stateless**, no `Mcp-Session-Id` at all. Without one, the
server (and the [MCP proxy](integrations.md#mcp-proxy) in front of it) falls back to one session key per TCP
connection — and Claude Code opens a **new connection between calls**, even within the same
conversation. The per-session levers (`dedupe`, `stateView`…) then never see a
repeat: every call looks like a brand new session, and they save nothing in practice.

The fix (0.5.3) is a request header, `x-memglow-session` (validated: 8-128 characters of
`[A-Za-z0-9._:-]`, otherwise ignored — never required), checked right after `Mcp-Session-Id` and
before the per-connection fallback. Claude Code itself has no session id of its own to send —
but it supports a `headersHelper`: a command whose JSON stdout becomes headers sent on *every*
request of that MCP server for the rest of the conversation, and Claude Code runs it with
`CLAUDE_CODE_SESSION_ID` (a UUID, unique per conversation) already in its environment.
`hooks/memglow-headers.js` is exactly that helper — zero dependencies, never throws, always
prints valid JSON and exits 0 — printing `{"x-memglow-session": "<CLAUDE_CODE_SESSION_ID>"}`,
plus `"Authorization": "Bearer <token>"` when one is configured (`MEMGLOW_MEMORY_TOKEN`, or
`~/.config/memglow/token`).

Point Claude Code's MCP entry at it (`claude mcp add`, or `.claude.json` directly):

```json
{
  "mcpServers": {
    "memglow": {
      "type": "http",
      "url": "http://127.0.0.1:8000/mcp",
      "headersHelper": "node /path/to/memglow/hooks/memglow-headers.js"
    }
  }
}
```

`memglow init` installs the helper at `~/.memglow/app/hooks/memglow-headers.js` and prints the
ready-made `claude mcp add-json memglow '{…}'` line with that path; from a checkout, use the
`hooks/memglow-headers.js` of the repository.

Every request this MCP entry sends for the rest of the conversation now carries
`x-memglow-session`, whatever TCP connection it happens to go out on — the all-in-one server and
the MCP proxy both recognise it (same validation, same priority order) and key the session by it
instead of the connection, so the per-session levers finally see the repeats they are meant to
save tokens on. No `headersHelper` configured, or an invalid/missing header on a given request:
nothing breaks — it is exactly the pre-0.5.3 per-connection behaviour, just without the benefit.

### Tool descriptions (lean listing)

`tools/list` carries one-line purposes and short parameter texts (about 35 % fewer tokens than before 0.6.4). The details:

- `search_notes`: accents folded, title weighs most; `"phrases"`, `AND`, `OR`, `NOT` / `-word`, `prefix*`, `tag:name`. `search_type` is `text` (default), `title`, `permalink` (exact, prefix or `*` pattern), or `vector` / `semantic` / `hybrid`, which use the lexical engine unless an embeddings provider is configured (see below). Filters: `note_types`, `entity_types`, `categories`, `tags`, `status`, `metadata_filters` (values may be lists or `{"$in"|"$gt"|"$gte"|"$lt"|"$lte"|"$contains": …}`), `after_date`. Results are ordered by score, then permalink.
- `edit_note`: `append` / `prepend` create a missing note; `find_replace` needs exactly `expected_replacements` matches (default 1); `replace_section` keeps sub-headings only with `replace_subsections=false`; `metadata` merges frontmatter keys (never title, type or permalink); the rest of the file is kept byte for byte.
- `write_note`: an existing note is refused unless `overwrite=true` (body replaced, other frontmatter and permalink kept).
- `delete_note`: files move to `.trash/<timestamp>/`, which is never indexed. Write tools answer an error on a read-only server.
- `memory_core`: matches, in order, a `coreMap` entry (config), the candidate's `project_paths:` / `repo:` frontmatter, a word match on the cwd name and project hints; no match: the 3 most-read hubs. Meant for one call at session start.
- `project`, `project_id`, `workspace`, `search_all_projects`, `min_similarity`: accepted for basic-memory compatibility and ignored (one project).

<a id="semantic-search"></a>
### Semantic search (optional)

Lexical search (above) has a ceiling: a note about "the car" is invisible to a search for
"automobile". Semantic search closes some of that gap by also ranking notes with an **embeddings
model** — **off by default**, **no model ships with memglow**, **no new dependency** (a plain
HTTP call to a provider you already run or point at, over Node's built-in `fetch`).

**Setup — pick one:**

- **Ollama, local, free** (recommended; multilingual FR+EN models exist):
  ```bash
  ollama pull nomic-embed-text   # or: ollama pull bge-m3
  ollama serve                    # http://localhost:11434
  export MEMGLOW_SEMANTIC_URL=http://localhost:11434
  export MEMGLOW_SEMANTIC_MODEL=nomic-embed-text
  export MEMGLOW_SEMANTIC_PROVIDER=ollama   # default once any of the three is set
  memglow memory-server --root ~/knowledge --listen 127.0.0.1:8000
  ```
- **An OpenAI-compatible endpoint** (LM Studio, llama.cpp's `server` with `--embedding`, or a
  hosted API): `MEMGLOW_SEMANTIC_PROVIDER=openai`, `MEMGLOW_SEMANTIC_URL=http://127.0.0.1:1234`
  (no trailing `/v1/embeddings` — it is added), `MEMGLOW_SEMANTIC_MODEL=…`, and, for a hosted key,
  `"search": { "semantic": { "apiKeyEnv": "MY_PROVIDER_KEY" } }` in `memglow.config.json`
  (`MEMGLOW_CONFIG` or `~/.memglow/` only — never a key written in the file itself, same rule as
  the optional assistant's own provider keys) with `MY_PROVIDER_KEY` set in the environment.
  **Privacy**: with this provider, the TEXT of every embedded chunk and every search query is
  sent to that endpoint — only use one you trust with your notes.

**Config** (`memglow.config.json`, `MEMGLOW_CONFIG` or `~/.memglow/` only — the same trust
boundary as every other memory-server setting, never a `./memglow.config.json` in the notes
folder itself):
```json
{ "search": { "semantic": { "provider": "ollama", "url": "http://localhost:11434", "model": "nomic-embed-text" } } }
```
Env wins over the file: `MEMGLOW_SEMANTIC_URL`, `MEMGLOW_SEMANTIC_MODEL`, `MEMGLOW_SEMANTIC_PROVIDER`
(`ollama` or `openai`). **Any one of the three being set is what turns this on** — there is no
separate on/off switch, and with none of them set, `search_type` `vector`/`semantic`/`hybrid`
keep running the plain lexical engine, byte for byte, exactly as before this feature existed.

**How it works**: each note is split into chunks (one per `##` section, long ones further split,
~400 tokens each); a background pass (never on the request path, started a second or so after
startup and re-run, debounced, whenever a note changes) embeds title + description + heading +
chunk text for every chunk whose content actually changed since the last pass, and caches the
vectors in `<dataDir>/embeddings.bin`/`.json` (a disposable cache — delete it to force a full
re-embed, e.g. after switching models). A search's own query is embedded on the request path,
with an 800 ms budget: `search_type: "vector"`/`"semantic"` rank purely by embedding similarity;
`"hybrid"` fuses that with the lexical ranking (Reciprocal Rank Fusion); omitting `search_type`
defaults to `"hybrid"` once a provider is configured (plain `"text"` otherwise). A slow or
unreachable provider is never fatal: that one query (or that one background pass) falls back to
lexical-only, logged once, retried automatically once the provider answers again.

**CPU/RAM**: embedding is the provider's job, not memglow's — Ollama with `nomic-embed-text` on
CPU embeds a few notes a second on ordinary hardware (a one-off cost per changed chunk, not per
search); memglow itself just keeps the resulting vectors in memory (a few hundred bytes per
chunk) and does a brute-force cosine top-k over them, which measures in single-digit
milliseconds for a few thousand chunks (a few hundred notes) — see `bench/semantic-eval.js`.

**Measuring it on your own notes**: `node bench/semantic-eval.js --pairs <search→read
pairs>.jsonl --memory <your notes folder>` (provider configured as above) replays a JSONL of
`{"query", "target"}` pairs and reports lexical vs semantic MRR / in-results — the same shape as
the lexical-engine duel earlier in this section. Committed generic, with no private data: both
the pairs file and the notes folder are arguments, never built in.

<a id="auto-split"></a>
### Automatic AI note splitting (optional)

Split big notes is normally something you (or the assistant, with `split_plan` — see
[MCP server](integrations.md#mcp-server)) decide and do. With `--read-write`, the memory server can instead
decide and do it **by itself**: an AI you pick gets the note's headings and sizes, proposes a
plan, and [`lib/split-engine.js`](#) (the same zero-loss engine `split_plan`'s own proposal is
built from) applies it — **off by default everywhere**, it needs both `autoSplit.enabled` and a
configured, reachable AI provider.

```json
{
  "autoSplit": {
    "enabled": true,
    "thresholdTokens": 5000,
    "idleMinutes": 30,
    "scanHours": 24,
    "journal": false,
    "provider": "anthropic",
    "model": "claude-haiku-4-5",
    "apiKeyFile": "/path/to/a/key-alone-file"
  }
}
```

(`memglow.config.json`, `MEMGLOW_CONFIG` or `~/.memglow/` only — same trust boundary as every
other memory-server setting. `MEMGLOW_AUTO_SPLIT=1` turns it on without the file.)

**Pick a provider** (`lib/ai-provider.js`, shared with the [structure guardian](#star-structure)
below — reuses the exact same, already-reviewed HTTP/CLI plumbing the [optional interactive
assistant](assistant.md#assistant) uses, never a second client for the same API):

| `provider` | What it needs | Notes |
|---|---|---|
| `claude-code` | nothing extra — your `claude` CLI, logged in (`claude setup-token` for a subscription token, or an existing login) | Runs `claude` headless, **no tool at all** — it only ever answers a plan. `command` overrides the binary (`MEMGLOW_AI_CLAUDE_BIN`); `model` an alias (`haiku`, default) or a full id. |
| `anthropic` | an API key | `model` (default `claude-haiku-4-5`), `apiKeyEnv` (the NAME of an env var) or `apiKeyFile` (a key alone in a file — any path, trimmed, refused if group/other-readable), or `MEMGLOW_AI_API_KEY` / `MEMGLOW_AI_API_KEY_FILE` directly. |
| `openai-compatible` | a base URL (+ a key unless local) | OpenAI, Mistral, OpenRouter, Groq, a local Ollama (`http://127.0.0.1:11434/v1`) or LM Studio (`http://127.0.0.1:1234/v1`) — set `baseUrl` and `model`. **Gemini**: its own OpenAI-compatible endpoint works here too (`https://generativelanguage.googleapis.com/v1beta/openai`) — not a separate client. |

Env overrides (any provider): `MEMGLOW_AI_PROVIDER`, `MEMGLOW_AI_MODEL`, `MEMGLOW_AI_BASE_URL`,
`MEMGLOW_AI_API_KEY` (the key itself), `MEMGLOW_AI_API_KEY_FILE` (a path). The key is never logged
and never shown beyond "set" / "not set".

**How it works**: a write that leaves a note over `thresholdTokens` queues it; a periodic full
scan (`scanHours`, default 24, 0 = write-triggered only; at most `maxSplitsPerScan`, default 10,
per sweep) also finds a note that grew some other way. A queued note is only actually split once
it has been quiet for `idleMinutes` — **never mid-conversation** — one note at a time, and it is
re-read and compared right before applying: changed since it was queued, the attempt is abandoned
(tried again once it is quiet again). Always skipped: the index note, anything under
`excludeFolders` (an array of folder prefixes relative to the KB root, default `["archive"]`; the
original single-string `archiveFolder` setting still works as a one-item alias — useful for a
versioned work document, or any folder the owner wants left whole), and a note with
`memglow_split: false` in its frontmatter (an explicit opt-out — a manual split still works, only
the automatic one is off). **`includeFolders`** (an array of folder prefixes relative to the KB
root) is the other side of the same coin: when the KB root holds the memory folder ALONGSIDE
other, unrelated content (a one-way-synced project's own docs, say) and only the memory itself
should ever be touched, set it explicitly; left unset, it defaults to the folder that holds the
index note (`indexNote`, e.g. `MEMORY.md` living under `memory/` scopes everything to
`memory/**`), or to the whole KB root when the index note itself lives there. An explicit
`includeFolders` always wins over that default. The AI gets the note's headings (exact text,
level, ≈tokens) and a secret-masked preview of its untitled intro — never the whole body verbatim
— and answers with a strict JSON plan (parts, each a few existing headings to move, a short
English description and hook); a plan the engine refuses is retried once with its exact errors,
then memglow gives up on that note until it is reconsidered, logging either way. One call in
flight at a time, with its own timeout (`timeoutMs`, default 180 s).

What counts as a section: the shallowest heading level that has at least two (a `# Title` followed
by twelve `##` is twelve sections). A part with fewer than two sections is never asked about, a plan
that leaves over 80% of the note in one part is refused, and a note the AI cannot split is not asked
about again until its text changes. A hub's `## Parts` list never moves. When the note split is
itself a part, its new parts hang from its hub, and it keeps one line that leads to them:
`Split into: [[garden-pump]], [[garden-valves]].` A part split by a version before 0.7.13 lacks that
line: the periodic scan adds it from the maintenance log (kept 90 days), once per split.

A split is refused, and the note stays whole, when a cut would fall inside a comment (`<!--`, `%%`), a
code block, `<pre>`, `<details>` or another block of HTML, when such a block is never closed, or when a
link definition (`[manual]: …`) or a footnote would be separated from its use. The archive worker cuts
with the same rules. The AI names sections by numbers read from the note as it is; only what it is
shown is masked. What it writes (descriptions, hooks, summary) is put on one line.

A section stays in its note when a link names its heading (`[[garden#Pump]]`, `(garden.md#pump)`) or a
`^block` in it, from another note or the note itself: the link would no longer find it. This holds for
archiving too.

Splitting a part adds lines to the note it is a part of. So a part stays whole when that parent has
`memglow_split: false`, is the index, is outside the folders maintenance works in or in an archive
folder the part is not in, or ends inside an open comment, code block or `<details>`, where the new
lines would not be seen. This, and whether the note can be cut in two at all, is checked before the AI
is asked; the status line gives the reason (`Not split: garden-pump (its parent note is opted out).`).

<a id="journal"></a>
**Hubs used as journals** (`journal`, **off by default**, no AI and no provider needed; auto-split
itself must be on). Assistants append dated entries to the note whose name they know, the hub, which
then outgrows any split. This step moves the old ones, word for word, to `<hub>-log`, a part of the
hub; near the threshold a new log is opened (`<hub>-log-2`, …). It is off because an old entry can
still be in force, and no program can tell for sure. To turn it on:

- for one note: `memglow_journal: true` in its frontmatter (a note without parts can ask too);
- for every hub: `"journal": true`, or `MEMGLOW_AUTO_SPLIT_JOURNAL=1`. Notes whose type, folder or name says
  reference, feedback or user stay out of it unless they ask themselves. `memglow_journal: false`
  keeps one note out.

A dated entry is a section whose heading starts with `YYYY-MM-DD`, or an unindented bullet that does,
bold or not, with what is indented under it. Entries move only when the note is over
`thresholdTokens` and holds three or more of them in one place, and only those at least 60 days old and
beyond the newest two sections, or five bullets. An entry stays in the hub when it holds an unticked
task, a date to come, a word of decision or rule (several languages: a complement, **not a
guarantee**), a link definition or footnote, or when another note links to it by its heading.

When in doubt nothing moves. Not from the note: a comment, `<pre>` or `<details>` over several lines, a
block never closed, CRLF line ends, headings that appear twice on the way to the list. Not from a list:
a date to come in it (a plan, not a journal), an undated item after a dated one, a line of text just
above it that says what it is about.

In the log an entry keeps the headings it was under (`## Pump` › `### Log`), and the entries already
there are checked to be still whole. The hub's line for the log lists the headings that moved, or the
number and dates of the bullets. A log with `memglow_split: false`, or moved to an excluded folder, is
not written to any more: the next one is opened.

<a id="write-journal"></a>
**What happens when a change is interrupted.** Splits, archivings, the journal step and structure fixes
write several files as one change, recorded first in `write-journal/` in the data folder (without one:
`.memglow-journal/` in the notes folder). The note that loses lines is always written last. At the next
start, or before the next maintenance scan, an interrupted change is completed; if you edited one of its notes meanwhile, your version stays
and the rest is taken back, but only the files whose lines are also in the other notes of the change:
otherwise they stay, so a line may be in two notes, never in none. Nothing is deleted: what is taken
back goes to `.trash/`, and the record is kept as `<id>.resolved` (it holds the text of the notes;
remove it when you like). While a record cannot be cleared, maintenance leaves its notes alone; while
one cannot even be read (a disk or permission error), it could be about any note, and maintenance
changes none. A record whose content is damaged is kept as `<id>.unreadable` and changes nothing; one
about another notes folder is left for the server of that folder.

memglow never deletes `.resolved` and `.unreadable` files, nor anything in `.trash/`: they can hold the
only copy of an older text. `GET /api/maintenance` counts them (`journal: { waiting, resolved,
unreadable, trash }`; `trash` is the number of dated folders in `.trash/`), and `memory_core` adds a few
words when a change is waiting or a record is damaged. Remove them yourself once you have looked.
One gap remains: a program other than the memory server (the viewer applying a proposal, an editor)
that saves a note in the instant between the server's last check and its write can be overwritten.

<a id="star-structure"></a>
### Star structure guardian (optional)

Alongside auto-split, the memory server can also keep the memory's
[hub-and-spoke](hub-and-spoke.md) ("star") layout tidy by itself — **off by default**:
`"maintenance": { "structure": { "enabled": true } }` in `memglow.config.json`, or
`MEMGLOW_AUTO_STRUCTURE=1`. Same schedule family as auto-split (`scanHours`, default 24;
`maxFixesPerScan`, default 10).

`lib/star-audit.js`'s `audit()` is a pure, deterministic detector (built on top of
`lib/hub-spoke.js`'s own one — never reimplemented) of five rules: **R1** the index lists only
hubs and standalone notes, never a part; **R2** every part has `part_of:` and an `Up: [[hub]]`
line; **R3** every hub's `## Parts` lists all its parts and nothing that isn't one; **R4** a part
does not list its siblings; **R5** no orphan — every note is reachable from the index, is a part,
or is named in a hub's `## Parts`. (Later additions, in the same list: R6 index sections, R7 unknown
themes, and **R8**, report only: subthemes that differ only by case, accents or separators, such as
`Garden` and `garden`, make two groups for one subject.) **"Declared beats inferred, everywhere automatic"**: a note
only counts as "a part" for R1/R2/R3's own automatic fixes when its OWN frontmatter declares
`part_of:`/`parent:` — a body line that merely *looks* like a hub marker ("Up: [[Something]]", an
ordinary cross-reference) is never enough on its own to drive an automatic change.

**ADD-only, always** — the worker never deletes or rewrites a line it did not itself just add: it
adds a missing `Up:`/`part_of:` line, or appends a hub's forgotten bullet. **R1 is report-only
(`fix: null`), unconditionally** — the index is never auto-edited: a note the index should not be
listing is reported (with the hub it declares), never removed or rewritten automatically; the same
goes for R4 (a part listing its siblings) — nothing is ever deleted, not even an
obviously-redundant sibling-listing line. Both stay a human (or AI, see below) decision, applied
by hand (`buildFix()` still knows "replace-index-line"/"remove-line" for that) or through
`split_plan`'s own instruction.

**Exclusions**: `excludeFolders` (an array of folder prefixes relative to the KB root, default
`["archive"]`; `archiveFolder`, a single string, still works as a one-item alias) and
`includeFolders` (unset = scoped to the index note's own folder, see [auto-split](#auto-split)
above for the exact default rule) — both shared with auto-split, so a folder the owner wants left
whole (a versioned work document, say) is never scanned, fixed, or reported as an orphan by either
worker, and content outside the memory itself (synced project docs living at the same KB root)
never gets flagged as an "orphan" in the first place. A note's own `memglow_split: false` is
honoured by both too.

**AI judgement for the two genuinely ambiguous cases** — an R5 orphan (no obvious hub) and an R3
note two or more hubs' own `## Parts` both list — off unless `structure.ai.enabled` **and** a
[provider](#auto-split) resolves (same `lib/ai-provider.js`, same env vars, independently
configurable from `autoSplit`'s own). The AI gets the note's title/description/first ~40 lines
(secret-masked), the candidate hubs (id + description) and the index's own section headings, and
answers strict JSON: `{"action":"attach","hub":…,"hook":…}` (adds `part_of:` + an `Up:` line to
the note, and the hub's own bullet — all three are additions), `{"action":"index","section":…,
"hook":…}` (one new bullet at the end of that index section — nothing else in the index moves or
is removed), or `{"action":"leave"}` (never guesses). Validated (the hub must be a confirmed hub
or a stand-alone note already in the index; the section must be one of the index's own headings)
before anything is applied; an invalid or unparseable answer is retried once, then memglow gives
up on that note and logs it. **A hub is only ever offered as an "attach" target when its own
`theme` equals the orphan note's `theme`, when BOTH declare one** — a tech note is never attached
to a family-admin hub just because it has no obvious home; with no theme-matching hub, the AI
still has the index-placement fallback or "leave". At most `structure.ai.maxDecisionsPerScan`
(default 10) per scan.

**Visibility**: `GET /api/maintenance` on the memory server's own HTTP port (same auth as every
other request there) answers `{ autoSplit: {enabled, provider, model, keySet, thresholdTokens,
pendingCount, over, lastScanAt, nextScanAt, lastError, recent}, structure: {enabled, ai, issues,
r4Verdicts, lastScanAt, nextScanAt, lastError, recent}, archive: {…}, duplicates: {…, reported} }`
— never the key itself, only whether one resolved; `archive`/`duplicates` are the two newer
workers below ([PRUNE STALE → ARCHIVE](#auto-archive), [DUPLICATES](#auto-duplicates)), present
(all-false) even when not configured at all. `structure.r4Verdicts` is the AI's `{action,reason}`
answer for every R4 sibling-line issue asked about in the most recent scan.
`lastError` is `null` until a worker's AI call fails with a bad credential (401/403/"invalid
bearer token"/"failed to authenticate"/"unauthorized", any provider — `lib/ai-provider.js`'s
`isAuthError()`): at that point the worker stops the rest of that scan outright (no point retrying
every remaining candidate against the same dead key) and `lastError` becomes `{t, message}` —
timestamp plus the provider's own (truncated) error text — and stays set until the process is
restarted with a fixed credential. The viewer's own Settings → Control panel shows it too (next to
the existing "Memory server" health card) when `MEMGLOW_MEMORY_URL` points at it — a worker's
`lastError`, if any, as its own warning line — and `memory_core`'s answer always ends with one
line, `maintenance: N structure issue(s), M note(s) over threshold (auto-split on/off).` (M is the real
count, not the queue; `Not split: garden-pump (a single section).` follows for a note that will stay
whole, also in `autoSplit.over`), win or lose, so the AI reading its own memory sees the state without a separate call.

<a id="auto-archive"></a>
### PRUNE STALE → ARCHIVE (optional)

A third worker alongside auto-split/structure, same family — **off by default**:
`"maintenance": { "archive": { "enabled": true } }` or `MEMGLOW_AUTO_ARCHIVE=1`, plus a
[provider](#auto-split) (shared config shape, independently configurable). **Scope defaults to
`includeFolders: ["memory/project"]`** — never `feedback/`, `user/`, `reference/` by default
(standing rules and reference material are not a project journal to prune); set
`maintenance.archive.includeFolders` to widen or change it. **A section's age is a date in its
OWN HEADING LINE ONLY** ("## 2026-08-14 …", "### 2026-08-14: …", "## Fix (2026-08-14)") — never
a date merely cited in its body text (a release date, a quoted date, …): a section whose heading
carries no date of its own is NEVER eligible, however old its body text reads. A cheap, AI-FREE
code pre-filter runs first: a note only becomes a candidate at all when at least one of its
TOP-LEVEL sections has a heading date older than `keepDays` AND those old sections' combined size
reaches `minTokens` (default 400) — everything else is skipped silently, no AI call, no log line.
Eligible candidates are then ranked by their old-tokens total, biggest first, and
**`maxChecksPerScan` (default 5) caps the AI calls themselves** for this spent budget
(`maxActionsPerScan` separately caps archives actually applied — the two used to be conflated,
so a scan with nothing to apply yet asked the AI about every single note). For each one asked,
the AI is shown the note's outline (`[S1]`-style ids, the heading's own date if it has one) and
`keepDays`, and picks sections that are clearly obsolete — a closed incident, a superseded
version, an old dated entry — or none, never guessing. **`keepDays`, `minTokens` and `maxShare`
are all also enforced IN CODE** on the AI's own answer, not merely asked of it: a chosen section
with no heading date, or one newer than the `keepDays` cutoff, is dropped; the remaining chosen
sections' combined size must still reach `minTokens`; and that same combined size must not
exceed `maxShare` (default 0.7, i.e. 70%) of the note's own total body size — never archive a
dated entry that is not actually old enough (or not dated at all in its own heading), a handful
of lines into a brand-new note, or nearly the whole note (which is already, functionally, an
archive). Sections are selected by their outline INDEX (the `[S#]` id itself), never by heading
text, so a note with two identically-worded headings works fine. Chosen sections then move
VERBATIM into a sibling note `<slug>-archive` (appended to if it already exists, else created
with `part_of` pointing at the note's own hub, or the note itself, and an `Up:` line); the source
note gets one new line, ADD only: `Archived sections: see [[<slug>-archive]].`. A "nothing
eligible" verdict (from the AI itself) is also cached by the note's own CONTENT HASH, written to
disk at once (never debounced — survives even an abrupt process exit) — never re-asked until the
note actually changes, surviving a restart; a cache hit is SILENT (no per-note log line — one
optional summary line per scan, "N cached verdicts reused", covers the whole worker family,
below). This is independent of — and complements — the existing [dormancy-based archive
tier](memory-cost.md#archive) (usage
counters, no AI): that one finds content nobody has *read*, this one finds content that is
*obviously stale on its own terms*. Config: `maintenance.archive: { enabled, keepDays, minTokens,
maxShare, idleMinutes, scanHours, maxChecksPerScan, maxActionsPerScan, includeFolders, provider,
model, … }`. `test/auto-archive.test.js`.

<a id="auto-duplicates"></a>
### Possible duplicate notes (report-only, no AI)

Since 0.6.0 duplicates no longer call an AI and nothing is ever merged. When the **structure guardian**
is on, its audit lists candidate pairs as rule **D1 "possible duplicate"**, with a score, in
`GET /api/maintenance` (`structure.issueList`, `structure.duplicates`), the control panel and the
`memory_core` "Needs your eye" line. The pairs come from a cheap lexical pre-filter (title / description /
id word overlap: at least 3 shared significant words covering 70 % of the shorter side, generic words,
bare numbers and dates dropped, never across two different declared themes or a hub and its own part,
never a `feedback-*` against a `project-*` note). What to do with a pair is your call.
`maintenance.duplicates` (`enabled`, `autoMerge`, `ai`…) and `MEMGLOW_AUTO_DUPLICATES[_MERGE]` are
accepted and ignored, with one log line. `test/duplicate-candidates.test.js`.

<a id="usage-aware-search"></a>
### Usage-aware search (optional, on by default)

Search ranking gets a small, capped nudge from the SAME learned (word → note) log lever 10
(`aliases`) already keeps privately and locally (`lib/learned-aliases.js`) — a note the owner
actually opened right after a similar past search scores a little higher next time, decayed over
`halfLifeDays` (default 30). The nudge only ever reorders notes the text search already matched
(it can never invent a new result). It is capped (`cap`, default 4: about half a title-word
match) and scaled by the share of the query's words that were learned for the note, so one
common word shared with an old search does not carry a note to the top of a different question. `search.usageBoost: {
enabled, halfLifeDays, cap }` in `memglow.config.json` (`MEMGLOW_SEARCH_USAGE_BOOST=0/1`) —
enabled by default, since it is a true no-op until there is actual usage data to learn from; the
memory server only ever *reads* `learned-aliases.json` for this (the MCP proxy stays its one
writer). `test/search-usage-boost.test.js`.

#### Running the `claude-code` provider in Docker

Unlike the [interactive assistant's own Claude Code provider](configuration.md#docker-claude-code) (a dedicated
`--build-arg CLAUDE_CODE=1` image variant, installed at build time), the memory server's own
auto-split/structure-guardian image is meant to stay small and its container's root filesystem is
often **read-only** in production (`docker run --read-only`, or a Kubernetes `readOnlyRootFilesystem:
true`). `lib/assistant/providers/claude-code.js` (reused as-is by `lib/ai-provider.js`) needs three
things, each of which fits a read-only container without rebuilding the image:

1. **The `claude` binary itself.** Install it once into a directory you mount in, rather than
   baking it into the image:
   ```bash
   mkdir -p ./claude-install && npm install --prefix ./claude-install @anthropic-ai/claude-code
   docker run --read-only -v "$PWD/claude-install:/opt/claude:ro" \
     -e MEMGLOW_AI_CLAUDE_BIN=/opt/claude/node_modules/.bin/claude \
     … memglow-memory-server --read-write …
   ```
   `autoSplit.command` / `structure.ai.command` (or the shared `MEMGLOW_AI_CLAUDE_BIN` env var)
   point the provider at that path instead of searching `PATH`.
2. **A writable `$HOME`.** Claude Code writes its own config/cache under `$HOME/.claude`; a
   read-only root filesystem has none. `lib/ai-provider.js` already checks this itself — when
   `process.env.HOME` is not writable, it falls back to `claudeHome` (default
   `os.tmpdir()/memglow-claude`, which on a container is the `/tmp` tmpfs memglow already needs
   nothing special for) and sets the CLI's `HOME` to that for the one call, never touching the
   process's own. Mount a small tmpfs explicitly if you want it isolated from the rest of `/tmp`:
   `docker run --read-only --tmpfs /tmp:size=64m,mode=1777 …`.
3. **The sign-in token.** Same mechanism as the interactive assistant's own Claude Code provider
   (see [Claude Code subscription in Docker](configuration.md#docker-claude-code)): run `claude setup-token` on a
   machine where you are signed in, and pass the printed token as `CLAUDE_CODE_OAUTH_TOKEN` — or
   write it alone to `<MEMGLOW_DATA_DIR>/claude-code-oauth-token` (mode 600; the same file the
   interactive assistant's own page-saved token uses, read from the SAME `MEMGLOW_DATA_DIR`
   volume, so one sign-in powers both). Never on the command line, never baked into the image.

The memory server's own data volume (`MEMGLOW_DATA_DIR`, already needed for its counters) is
enough for (3); (1) and (2) are each one extra mount, no image rebuild.

<a id="all-in-one"></a>
### A faster start: the words file

When the server has a data folder (`MEMGLOW_DATA_DIR`), it keeps the words of the notes there
between two starts (`search-words.bin`, a few megabytes, mode 600). At the next start a note that
has not changed gets its words from the file instead of being cut into words again: the search
index is ready about a quarter sooner in CPU time (measured on 573 notes: 1.9 → 1.4 s), and it is
the same index, word for word and id for id.

The file can only save time. A note is matched by a hash of its title, description, tags and
body, so an edited note is read again as before; the file is refused whole when it is damaged,
half-written, or was written by another version of the tokeniser or of node, and the notes are
then read again as before. It is rewritten after the index is ready, only when something changed.
Deleting it is always safe. `MEMGLOW_SEARCH_WORDS_FILE=0` turns it off.

### All-in-one: one container

With **`--levers`** (or `MEMGLOW_MEMORY_LEVERS=1`) the memory server applies the
[MCP proxy](integrations.md#mcp-proxy)'s levers **itself**, in the same process: one process, one container, one
port, instead of "memglow-mcp-proxy → memory server". The answers are the same, byte for byte, as
through the proxy (a test replays one session through both set-ups and compares them).

- **Same settings as the proxy**: the `MEMGLOW_PROXY_*` variables, the `"proxy"` section of
  `memglow.config.json` (`MEMGLOW_CONFIG`), and memglow's data folder `MEMGLOW_DATA_DIR` for the
  token savings, learned aliases, negative cache and delta-read ledgers. `--name` plays the
  proxy's `--name` role (the `unsupportedTools` table and the activity reports; default
  `memglow-memory`), `--source` its `--source`.
- **Memory rules** (`MEMGLOW_RULES`, Settings → Memory rules) are appended to the `initialize`
  instructions, once per session, as the proxy does.
- **multiQuery** (`memglow_queries`) calls the server's own search once per phrasing, in process
  (no HTTP sub-calls), then merges as the proxy does.
- **Note index for the levers**: `<root>/memory` when that folder exists, else `--root` —
  unless `MEMGLOW_MEMORY_DIR` is set. It is refreshed right after each of the server's own writes.
- **Activity** reaches the memglow viewer as with the proxy (`MEMGLOW_URL`, `MEMGLOW_TOKEN`,
  `MEMGLOW_MACHINE`), with the channel `memory-server` instead of `mcp-proxy`.
- **Sessions**: one per `Mcp-Session-Id` (the `initialize` that opens it included); a stateless
  MCP 2026-07-28 client gets one per connection; stdio: one per process.
- Without `--levers` the server behaves exactly as before. Do not also put the proxy in front of
  an all-in-one server: the levers would run twice.

**One container** (NAS example: notes folder owned by 1000:100, port 8765, memglow checked out
in `/srv/memglow`):

```bash
docker run -d --name memglow-memory --restart unless-stopped \
  --user 1000:100 -p 8765:8765 \
  -v /srv/memglow:/app:ro \
  -v /srv/KB:/kb \
  -v /srv/memglow-data:/data \
  -e MEMGLOW_DATA_DIR=/data -e MEMGLOW_HOME=/data \
  -e MEMGLOW_URL=http://192.0.2.10:4747 -e MEMGLOW_TOKEN=... -e MEMGLOW_MACHINE=nas \
  -w /app node:22-alpine \
  node memory-server/memglow-memory-server.js --root /kb --listen 0.0.0.0:8765 --read-write --levers --quiet
```

Add `-e MEMGLOW_MEMORY_TOKEN=...` to require a bearer token (without it, the server says loudly at start that
anyone who reaches the port has every right on the notes), `-e MEMGLOW_PROXY_…=1` (or a
`memglow.config.json` in `/data`) to turn levers on or off. The KB volume is read-write
(`--read-write`); drop both for a read-only server. Prefer `--env-file` over inline `-e` for the
tokens (`MEMGLOW_TOKEN`, `MEMGLOW_MEMORY_TOKEN`), so neither ends up in shell history or
`docker inspect`:
```bash
printf 'MEMGLOW_TOKEN=%s\nMEMGLOW_MEMORY_TOKEN=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" \
  > /srv/memglow-data/memory-server.env
chmod 600 /srv/memglow-data/memory-server.env
# then: docker run … --env-file /srv/memglow-data/memory-server.env … (drop the two -e TOKEN lines above)
```

**Migrating from the two containers** (`memglow-proxy` on 8765 → `memglow-memory` on 8766):

1. Stop both: `docker stop memglow-proxy memglow-memory` (rename or remove them so the name is
   free: `docker rename memglow-memory memglow-memory-old`, `docker rename memglow-proxy memglow-proxy-old`).
2. Start the one container above, with the **same data folder** the proxy used
   (`MEMGLOW_DATA_DIR`, so savings, aliases and ledgers carry on) and the **same port, 8765**:
   clients keep `http://<nas>:8765/mcp` and change nothing.
3. Check: `curl http://<nas>:8765/healthz`, then one search from a client.
4. **Rollback**: `docker stop memglow-memory && docker rm memglow-memory`, then
   `docker start memglow-memory-old memglow-proxy-old` (renamed back if you like) — the notes
   and the data folder are the same, nothing to restore.

<a id="five-minute-start"></a>
<a id="five-minute-profile"></a>
## Several access tokens

`--tokens-file FILE` (env `MEMGLOW_MEMORY_TOKENS_FILE`) adds named tokens to the general one, which keeps every right.
The file holds SHA-256 fingerprints, never a token, and must be private (`chmod 600`):

```json
{ "tokens": [
  { "name": "general-next", "sha256": "<64 hex>", "full": true },
  { "name": "sales", "sha256": "<64 hex>", "read": ["memory/work/acme/"],
    "exclude": ["memory/work/acme/audit-"], "tools": ["search_notes", "read_note"] }
] }
```

- `node memory-server/tokens.js new NAME OUTFILE` writes a new token to a private file and prints its entry;
  `hash FILE` prints an existing token's fingerprint; `check TOKENS.json NOTES_DIR` says in words what each token may
  do, and warns about a `read` or `exclude` that matches no note of that folder (NOTES_DIR is optional).
- A token without `full` is limited: read only, `tools` among search_notes, read_note, build_context, recent_activity
  (these four by default) and list_directory.
- `read` lists folders, written exactly as on the disk (`Work` is not `work`). For every folder, leave `read` out: an
  empty entry is refused.
- `exclude` lists starts of names, upper or lower case alike, anywhere in the path: `audit-` hides every file or folder
  that starts so, `acme/audit-` only those directly in a folder `acme`. It covers the parts a later split creates, and
  the note stays hidden once archived or moved.
- For a limited token, a note out of its folders does not exist: same answers, no title, snippet or suggestion. In the
  notes it does see, links to it (every form), its path, its permalink and its file name become `[…]`. A link between
  two visible notes never changes because a hidden one has the same name. A symbolic link counts as the note it points to.
  **Not covered**: a one-word file name on its own (`ledger`; `ledger.md`, `home/ledger` and `[[ledger]]` are covered),
  a file name with spaces that reads as ordinary words (`project plan`), and what a visible note says about a hidden one
  in its own words, including its title in plain prose.
- `/api/maintenance` is for full tokens only; `/healthz` gives a limited one the version only, not the number of notes
  (which it still tells a caller without a token).
- The file is read again when it changes (within 2 s). **A mistake** in it refuses the whole file: limited tokens stop,
  full ones already accepted go on (at start none is yet: only the general token works), and the log says why. **Deleting it** (or its folder no longer being mounted) revokes
  every token it held, full ones included, until it is back. The log names tokens, never their value.
- To rotate the general token: add the new one with `full`, move the clients, watch the log for
  `token "general" used by …`, then make the new one `MEMGLOW_MEMORY_TOKEN`,
  restart, and only then remove its entry.
- In Docker, mount the FOLDER that holds the file (read only), not the file: a single mounted file keeps showing
  the old version when an editor replaces it.

## ⏱️ The default profile

What `--levers` applies (the all-in-one server), and what the MCP proxy applies in front of another server.

**Recommended profile — it is already the default, there is nothing to configure:**

| Setting | Default since 0.6.0 | Why |
|---|---|---|
| `tools.profile` | `minimal` | 11 tools listed instead of 23: the compat tools (`schema_*`, `view_note`, `read_content`, `list_workspaces`, `list_memory_projects`, `create_memory_project`, `delete_project`, `basic_memory_diagnostics`, ChatGPT's `search`/`fetch`) are not listed (≈ -2,500 tokens at every session start) but stay callable by name. `MEMGLOW_TOOLS_PROFILE=full` lists everything. |
| `stateView` | on | A journal-style note (appended dated sections) is read as its current state plus the 2 latest entries; the older ones are named, one call away. The only token lever with a measured gain in production. `MEMGLOW_PROXY_STATE_VIEW=0` turns it off. |
| `multiQuery`, `aliases`, `sizeWarning` | on | Fewer search round trips, learned synonyms, one-line "this note is large" hint. |
| Everything else | off | Opt-in, see [Advanced](integrations.md#advanced-levers). |

These defaults apply wherever the levers run (the all-in-one server with `--levers`, or the MCP proxy).
The memory server also tells you what it costs: the `memory_core` accounting line ends with
**"Session start ≈ N tokens"** (average `memory_core` + `tools/list` answer served), and so does the
control panel.

<a id="removed-in-060"></a>
### Removed in 0.6.0

Dead weight, measured and removed: `deltaRead` (13), `alreadyLoaded` (8, with its exempt-clients and
require-activity rules), `indexHint` (12), `searchDetails` (2), `suggestions` (3) and
`sessionBudget` (18). Their environment variables and `proxy` keys are still **accepted and ignored** —
one start-up log line each (`memglow: ignored: lever X removed in 0.6.0`) — so an existing
deployment keeps starting. The AI duplicates worker is gone too: possible duplicates are listed by the
structure audit as rule **D1** (report-only, no AI, no merge). See the [CHANGELOG](../CHANGELOG.md).
