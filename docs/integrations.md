# memglow — Hooks by hand, activity API, MCP proxy, MCP server

[← back to the README](../README.md)

<a id="claude-code-hook"></a>
<a id="live-activity-from-claude-code"></a>
## 🤖 Hooks by hand

Prefer to edit config files yourself? Each [adapter](../adapters/) has a README with the official
mechanism, its source, and a ready-to-paste config snippet. For Claude Code, for example, add to
`~/.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "mcp__.*|Read|Write|Edit|MultiEdit",
        "hooks": [{ "type": "command", "command": "node /path/to/memglow/adapters/claude-code/hook.js", "timeout": 5 }]
      }
    ]
  }
}
```

and store the server's token: `mkdir -p ~/.memglow && printf '%s' "$MEMGLOW_TOKEN" > ~/.memglow/token && chmod 600 ~/.memglow/token`.

Adapter settings (environment of the AI tool, else `~/.memglow/memglow.config.json`):

| Variable | Default | What it does |
|---|---|---|
| `MEMGLOW_URL` | `http://127.0.0.1:4747` | where memglow runs |
| `MEMGLOW_TOKEN` / `MEMGLOW_TOKEN_FILE` | `~/.memglow/token` | the server's activity token |
| `MEMGLOW_MEMORY_DIR` | from `memglow init` | plain file reads / edits count only for `.md` files in this folder |
| `MEMGLOW_MCP_SERVERS` | `basic-memory,memory,obsidian,notes,filesystem` | MCP servers that count as "memory" |
| `MEMGLOW_MACHINE` | short hostname | label for this machine in the journal (e.g. "laptop"); also settable as `machine` in `~/.memglow/memglow.config.json` |

Every adapter answers its tool at once, sends the event from a detached process that gives up
after 3 s, prints nothing else and exits 0: memglow being down never slows your assistant.

The v0.1 Claude Code hook, `hooks/memglow-activity.js`, keeps working unchanged (it also reads
`MEMGLOW_MACHINE`, same default).

<a id="activity-api"></a>
## 📡 Activity API

Any program can light notes up:

```bash
curl -H "Authorization: Bearer $(cat ~/.memglow/token)" -H 'Content-Type: application/json' \
  -d '{"type":"read","ids":["alice"],"source":"my-agent"}' http://127.0.0.1:4747/api/activity
```

`type` is `read`, `search` or `write`; `ids` are note names or paths (only existing notes are
kept); `source` is the tool shown in the journal (each line reads *action · group · note ·
machine · channel · tool*, e.g. *Write · Projects · Release notes · laptop · hook · my-agent* —
`machine` and `channel` are optional extras, v0.4: a short per-sender label and how the event got
there — `hook`, `mcp-proxy`, `file` or `api`; an event without them shows exactly as before).
`durationMs` (optional, v0.4, sent by the MCP proxy) is the memory server's response time for
that call, used by *Memory engine speed*; a value that is not a number from 0 to 600,000 is
ignored. Full
reference with Python and Node examples: [docs/api.md](api.md).

<a id="mcp-proxy"></a>
## 🔌 MCP proxy

For MCP clients without hooks (Claude Desktop, Continue, Roo Code…), put the proxy in front of
the memory server. It reports note names only, and relays the server's answers — with, if you
want, a few levers that make the assistant find faster and read less. It also delivers
memglow's [built-in memory rules](memory-cost.md#memory-rules) to the wrapped server's `initialize`
`instructions`, on by default, independently of every lever below.

```json
"basic-memory": {
  "command": "node",
  "args": ["/path/to/memglow/mcp-proxy/memglow-mcp-proxy.js", "--name", "basic-memory", "--", "uvx", "basic-memory", "mcp"]
}
```

Streamable HTTP servers too: `memglow-mcp-proxy --upstream http://127.0.0.1:8000/mcp --listen 127.0.0.1:8765`.
Tool-name mapping is configurable. Details: [mcp-proxy/README.md](../mcp-proxy/README.md).

<a id="advanced-levers"></a>
### Advanced: lever by lever

Most people never touch these — the [5-minute start](memory-server.md#five-minute-start) profile is the default. Levers
2, 3, 8, 12, 13 and 18 (`searchDetails`, `suggestions`, `alreadyLoaded`, `indexHint`, `deltaRead`,
`sessionBudget`) were removed in 0.6.0 and are not listed; `tools.profile` and `stateView` are described above.

**Token-saving and speed levers (v0.4).** The proxy annotates the memory server's *answers* —
never your notes, which it only reads. Levers 1-3 only add a short block before or after the
server's own content; 4, 5 and 8 may replace a read answer, so they are off by default; 9
(`multiQuery`) replaces a search call's one request/response pair with several upstream calls
merged into one, so it is its own case (see below). `searchDetails` and `suggestions` (2 and 3)
were on by default through 0.4.2.1b and are gone since 0.6.0; measured with the free replay harness
([bench/README.md](../bench/README.md)) and against a real 2-day usage log, they only added
delivered tokens without a measurable upside, so stage 0.4.2.2 turned them off by default too
(shortened either way, for whoever turns them back on). `sizeWarning` and `multiQuery` are the
two levers on by default: the first is a single short line, once per large note per session,
that plausibly prevents a wasted call; the second genuinely removes both calls and tokens on a
real usage log (stage 0.4.2.2b — [bench/README.md](../bench/README.md)).

| # | Lever (`proxy` key / variable) | Default | Effect |
|---|---|---|---|
| 1 | `sizeWarning` / `MEMGLOW_PROXY_SIZE_WARNING` | on | `⚠ memglow: this note is ≈N tokens (threshold T)…` before a large note, or after a write that makes it large — suggests a split within the same theme. Once per note and session. |
| 4 | `dedupe` / `MEMGLOW_PROXY_DEDUPE` | off | An unchanged note re-read in the same session → a short "unchanged, ≈N tokens saved" notice. |
| 5 | `toc` / `MEMGLOW_PROXY_TOC` | off | A large note → its outline with ≈tokens per section first; then one section on demand. |
| 6 | `archiveHint` / `MEMGLOW_PROXY_ARCHIVE_HINT` | off | A search that finds nothing in the live memory (no result, or only [archive](memory-cost.md#archive) notes) → `memglow: nothing found in the live memory — the archive summary lists: …` with the **titles** of the archived sections that match the query (never their text). |
| 7 | `hideUnsupportedTools` / `MEMGLOW_PROXY_HIDE_UNSUPPORTED` | off | Hides, from `tools/list` and **per client session**, the tools a config table marks unsupported for that client — default: basic-memory's `search`/`fetch` (its ChatGPT-only adapters) hidden from any client that is not OpenAI's MCP client. A client that calls a hidden tool anyway is relayed unchanged; one unrecognised client is never filtered. |
| 9 | `multiQuery` / `MEMGLOW_PROXY_MULTI_QUERY` | on | A search call carrying `memglow_queries` (2-4 extra phrasings, advertised in `tools/list`) is sent upstream as ONE call per phrasing, sequentially, the original first — instead of a separate model turn per phrasing. Hits merged, deduped by note id (found by more phrasings ranks higher), capped to one call's usual result count, returned as ONE result (the server's own hit blocks when safe, else a compact listing); any later phrasing's failed call fails the whole thing open to the first phrasing's own result. |
| 10 | `aliases` + `learnAliases` / `MEMGLOW_PROXY_ALIASES` + `MEMGLOW_PROXY_LEARN_ALIASES` | **on** (since 0.4.2.5) | `learnAliases` (recording): a search followed within 2 minutes by a single-note read of a note NOT in its results teaches that search's significant words as aliases of it, locally, nothing ever sent anywhere. `aliases` (using it): a LATER search sharing ≥ 2 learned aliases of a note (or 1 seen ≥ 2 times) gets that note added at the top, in the upstream's own row shape when safe. Independent switches. On by default since the harness learned to count a dropped retry call, not just raw tokens (0.4.2.5) — see that stage below. |
| 11 | `negativeCache` / `MEMGLOW_PROXY_NEGATIVE_CACHE` | off | A search not followed by any read within 2 minutes in the same session (or superseded by another search/write first) is remembered, locally, as "futile" for the memory's current state. A LATER search with the same significant words, while nothing has changed since, gets one line prepended: `memglow: this search found nothing you used last time (<date>); the memory has not changed since.` The results themselves are always still relayed right after — never hidden. Off by default: a clear win on its own dedicated fixture (a dropped retry call), but a real, unmodelled cost on `bench/replay-heavy.jsonl` (a naturally recurring search gets the hint with no call saved there) — see 0.4.2.6 below. |
| 14 | `duplicateHint` / `MEMGLOW_PROXY_DUPLICATE_HINT` | off | After a `write_note` (never `edit_note`/`move_note`) whose title already names an existing note: `memglow: a note with this title already exists: [[<id>]] — this write_note may replace or duplicate it; prefer edit_note.` A title close to (but not matching) an existing note's id/label/description gets up to 2 candidates instead, with the same "prefer edit_note" suggestion. Checked before the write reaches the server, so the note being created is never mistaken for its own duplicate; same note never hinted twice per session. Advisory only — never blocks the write, never changes its arguments. Off by default: a pure, unconditional add, same bucket as `searchDetails`/`suggestions`/`archiveHint`/`indexHint` — see 0.4.4.1 below. |
| 15 | `slugHint` / `MEMGLOW_PROXY_SLUG_HINT` | off | After a successful `write_note` (never `edit_note`/`move_note`) whose title is not a kebab slug (lower-case ASCII words joined by `-`), or that lands directly in the notes root (`directory` empty, `/` or `memory`): `memglow: title "Chantier eau cave Choisy – état au 2026-10-11 soir" is not a kebab slug — prefer "chantier-eau-cave-choisy-etat-au-2026-10-11-soir" in a memory/<folder>/ directory (title = kebab slug, file = slug.md).` The suggested slug is the file name `--kebab-filenames` gives (accents transliterated). Advisory only — never blocks the write, never changes its arguments. Off by default: a house style (title = kebab slug, file = `slug.md`, inside `memory/<folder>/`), not a general rule. |
| 16 | `hubHint` / `MEMGLOW_PROXY_HUB_HINT` | off | For a memory that uses hub-and-spoke notes (a hub lists its parts under a `## Parts` heading, and/or a part declares itself with frontmatter `part_of`/`parent`): an `edit_note` append/prepend/insert-before/insert-after, or a `write_note` overwrite, that adds more than `hubHintTokens` (default 400) tokens of new content to a note that HAS parts gets one advisory line: `memglow: "<hub>" is a hub — add detail to one of its parts instead: [[part-a]] (topic), [[part-b]] (topic)…`, parts ranked by shared significant words with the added text, best match first. Same hub never hinted twice per session. Advisory only — never blocks the write. Off by default: useful only to a memory that actually follows this convention; see `docs/hub-and-spoke.md`. |
| 18 | `orphanHint` / `MEMGLOW_PROXY_ORPHAN_HINT` | off | After a `write_note` that creates a BRAND NEW note (never an edit, never an overwrite of a note that already existed) whose id, once written, memglow's own graph finds no link to or from (either direction — a dangling `[[future-note]]` elsewhere in the memory counts once this write resolves it): `memglow: note [[<id>]] links to nothing and nothing links to it — add an "Up: [[hub]]" line or list it in its hub/index, or it will float alone in the graph.` The index note never qualifies. Same note never hinted twice per session. Advisory only — never blocks the write, never changes its arguments. Off by default: same bucket as `duplicateHint`/`slugHint`/`hubHint` — a pure, unconditional add on the one note it fires for. |
| — | `indexWarning` / `MEMGLOW_PROXY_INDEX_WARNING` | off | The **index** note read while above `indexWarningTokens` (default 2,000): `⚠ memglow: the index note … is loaded at every session` — suggests trimming it. Once per session. |

Levers 4, 5 and 17 (`stateView`) change what the assistant receives: **measure answer quality before
enabling 4 and 5**. Adding `"memglow_fresh": true` always brings the full note back; repeating the
same read works too. Configuration (`memglow.config.json` →
`"proxy": {…}`), examples and the exact rules:
[mcp-proxy/README.md](../mcp-proxy/README.md#token-saving-and-speed-levers-v04).

<a id="mcp-server"></a>
## 🧠 MCP server (read-only)

A second, separate MCP server — not the proxy above — that lets your assistant **ask memglow
questions about its own memory**, instead of only being watched by it: which notes are too
large, what to read first about a topic, what something costs to read. It starts entirely on its
own (no viewer, no network, nothing else to run first) and never writes anything — not the
notes, not even memglow's own counters. Like the proxy, it adds memglow's
[built-in memory rules](memory-cost.md#memory-rules) to its own `initialize` `instructions`, and offers them
again as an MCP prompt named `memory-hygiene` (`prompts/list` / `prompts/get`).

```json
"memglow": {
  "command": "npx",
  "args": ["-y", "memglow-mcp"],
  "env": { "MEMORY_DIR": "/path/to/your/notes" }
}
```

Works the same way in Claude Code (`claude mcp add memglow -- npx -y memglow-mcp`), Cursor
(`.cursor/mcp.json`, same `command`/`args`/`env`) or any MCP client that can run a stdio
command. Locally, straight from the repo: `node mcp-server/memglow-mcp.js`. Configuration is the
same as the viewer's (`MEMORY_DIR`, `memglow.config.json`, `MEMGLOW_DATA_DIR`, `MEMGLOW_LARGE_NOTE_TOKENS`,
`splitChunkTokens` — see [Configuration](configuration.md#configuration)); if `MEMGLOW_DATA_DIR` holds the
viewer's activity counters, the tools below use real 7-day read counts, otherwise they say so
plainly instead of guessing. An empty or missing notes folder is not an error: the tools just
answer "no notes found".

| Tool | Arguments | What it returns |
|---|---|---|
| `memory_health` | *(none)* | Notes over the large-note threshold, the costliest notes to read over 7 days and the notes never read in 30 days (both only once enough activity history exists), the size of the index note, and the always-loaded cost (index + `alwaysLoaded` files, × sessions per day). |
| `split_plan` | `note` | A deterministic split of one note along its `##` sections (same rule as the Memory cost panel), or an honest "no split needed" under the threshold — plus a ready-to-paste English instruction for the assistant's **own** memory tool (memglow itself never edits notes). |
| `related_notes` | `note` or `topic`, `limit` | Notes related to a note (its outgoing/incoming `[[wikilinks]]`, notes in the same sub-theme, and — when activity history exists — notes read on the same days) or to a free-text topic matched against titles, descriptions, ids and sub-themes. |
| `note_cost` | `note` | Estimated tokens, the large-note threshold, status, and reads over the last 7 days (when available) for one note. |
| `organisation_suggestions` | `limit` | Notes about one subject scattered across sub-themes of a group (same rules as Memory cost → Organisation), with the reasons and a ready-to-paste instruction for the assistant's own memory tool that names your protected groups. |
| `archive_lookup` | `query`, `limit` | For when a search of the live memory found nothing: the [archived sections](memory-cost.md#archive) whose topic or original note matches, read from the archive summary — title, original note, archive note, `[[link]]`, date, ≈tokens. Never the archived text. |
| `index_trim_plan` | `maxChars` | Which index lines could be shortened deterministically (same rule as Memory cost → Always loaded → **Trim the index**) and the tokens that would save per session, plus a "skipped" list with why a line was left as is. The plan only — it writes nothing; the assistant's own `indexTrim` proposal is what actually applies it. |
| `maintenance_proposals` | *(none)* | The same scheduled **Maintenance** list the viewer shows — dormant sections, over-threshold notes, an index-trim opportunity, ranked by estimated token gain — computed fresh and read-only on every call (never a cache file, never a counter touched). Applying one still goes through the normal assistant pipeline, not this tool. |

No write tool, and no tool ever returns a full note body: only ids, titles, token estimates,
frontmatter descriptions and section headings — masked for secret-looking lines like everywhere
else in memglow.
