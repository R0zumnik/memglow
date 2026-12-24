# memglow — Configuration and Docker

[← back to the README](../README.md)

<a id="configuration"></a>
## ⚙️ Configuration

Environment variables, or `memglow.config.json` (see [`memglow.config.example.json`](../memglow.config.example.json)).
With neither, `memglow` uses what `memglow init` wrote in `~/.memglow`.

| Setting | Default | What it does |
|---|---|---|
| `MEMORY_DIR` | `./memory` | folder of notes (read-only access is enough, unless you use the assistant) |
| `PORT` / `HOST` | `4747` / `127.0.0.1` | use `HOST=0.0.0.0` to expose it, with a password: without one, memglow then answers every request with an explanation and nothing else |
| `MEMGLOW_TOKEN` | — | enables `POST /api/activity` for hooks (32+ chars) |
| `MEMGLOW_PASSWORD` | — | HTTP Basic auth on the viewer (user `memglow`, 12+ chars). Repeated wrong passwords are answered more slowly (2 s at most); the right one never waits |
| `MEMGLOW_ALLOW_OPEN` | off | `1`: serve without a password although `HOST` is not this computer. Only when something else limits who reaches the port, such as Docker's `-p 127.0.0.1:4747:4747` (environment only, not the config file) |
| `MEMGLOW_ALLOWED_HOSTS` | — | extra host names served without a password (beyond this computer, with `MEMGLOW_ALLOW_OPEN=1`), comma-separated (e.g. `mybox.local`); localhost names are always allowed |
| `MEMGLOW_SHOW_BODIES` | `true` | show note text in the side panel |
| `MEMGLOW_POLL_MS` | `2000` | how often the folder is checked |
| `MEMGLOW_DATA_DIR` / `dataDir` | `~/.memglow` | memglow's own data (Memory cost counts, saved view); never the notes folder |
| `MEMGLOW_SEARCH_WORDS_FILE` | on | memory server: `0` stops it keeping the notes' words in the data folder between two starts ([a faster start](memory-server.md#a-faster-start-the-words-file)) |
| `MEMGLOW_LARGE_NOTE_TOKENS` / `largeNoteTokens` | `5000` | Memory cost: a note above this is "too large" |
| `splitChunkTokens` | `2000` | Memory cost: target size of each part of a split suggestion |
| `MEMGLOW_ASSISTANT` / `assistant.enabled` | off | the optional [assistant](assistant.md#assistant) (`1` on, `0` off whatever the file says) |
| `MEMGLOW_ASSISTANT_PROVIDER` / `assistant.provider` | `claude-code` | which AI proposes |
| `MEMGLOW_ASSISTANT_COMMAND` / `assistant.command` | `claude` | path of the Claude Code CLI |
| `MEMGLOW_ASSISTANT_MODEL` / `assistant.model` | CLI default; `claude-sonnet-5-5` for `anthropic` | model name passed to the provider |
| `MEMGLOW_ASSISTANT_BASE_URL` / `assistant.baseUrl` | — | API address of `openai-compatible` (or another Anthropic endpoint); HTTPS unless on this machine |
| `MEMGLOW_ASSISTANT_PRESET` / `assistant.preset` | — | `openai`, `mistral`, `openrouter`, `ollama`, `lmstudio` (fills `baseUrl`) |
| `MEMGLOW_ASSISTANT_API_KEY` | — | API key of the HTTP provider (never in the config file); or `assistant.apiKeyEnv` = name of another variable, or a mode-600 file `assistant-api-key` (`assistant.apiKeyFile`) in the data folder |
| `assistant.maxTokens` | `32000` (`anthropic`), unset | longest answer allowed |
| `assistant.timeoutMinutes`, `assistant.maxBudgetUsd` | `10`, — | stop a proposal after this long; spending cap for Claude Code |
| `assistant.backup` | `auto` | `auto` (git snapshot if the notes are a git repository, else a copy), `git` or `copy` |
| `assistant.allowMissingLines` | `0` | how many original lines may be missing from a proposal (0 = none) |
| `protectedThemes` | not set (asked at first run) | [protected groups](memory-cost.md#protected-groups): theme ids the assistant never moves notes across; a choice saved from the page wins |
| `alwaysLoaded` | `[]` | instruction files loaded at every session (`"~/.claude/CLAUDE.md"`, `"./CLAUDE.md"`, `"AGENTS.md"`…); size only, never read; relative paths from where memglow starts |
| `coreMap` / `MEMGLOW_MEMORY_CORE_MAP` | `{}` | [`memory_core`](memory-server.md#memory-server)'s explicit `{"<path-or-repo-glob>": "<hub-slug>"}` map (config file only, `~` honoured); shown read-only in Settings → Control, never editable from the browser; `MEMGLOW_MEMORY_CORE_MAP` (JSON) is for the memory server process specifically (tests/overrides) |
| `sessionsPerDay` | `5` | Always loaded: sessions per day when no read of the index note was counted |
| `indexWarningTokens` | `2000` | Always loaded: "trim" tip above this; also the threshold of the proxy's `indexWarning` |
| `MEMGLOW_INDEX_TRIM_MAX_CHARS` / `indexTrimMaxChars` | `90` | **Trim the index**: an index line's hook longer than this many characters is a candidate for deterministic shortening (30-1000) |
| `MEMGLOW_MAINTENANCE_EVERY_HOURS` / `maintenanceEveryHours` | `24` | **Maintenance**: how often the scheduled scan (archive/split/indexTrim) reruns; `0` turns off the repeat (the start-up scan still runs once) (0-8784) |
| `MEMGLOW_ARCHIVE_AFTER_DAYS` / `archiveAfterDays` (or `archive.afterDays`) | `105` | [archive tier](memory-cost.md#archive): a section is dormant after this many days without a read, a search hit or an edit (7-3650) |
| `archive.folder`, `archive.summaryNote` | `archive`, `archive-summary` | where archive notes and the archive summary go (inside the notes folder) |
| `archive.maxSuggestions`, `archive.minSectionTokens` | `20`, `100` | at most this many dormant sections listed (biggest first); smaller sections are never suggested |
| `themes`, `themeByFolder`, `defaultTheme`, `subthemeLabels`, `title` | — | config file only |

<a id="docker"></a>
## 🐳 Docker

```bash
docker run -d --name memglow -p 127.0.0.1:4747:4747 \
  -v /path/to/notes:/memory:ro \
  -v memglow-data:/data \
  -e MEMGLOW_TOKEN=$(cat ~/.memglow/token) \
  -e MEMGLOW_ALLOW_OPEN=1 \
  ghcr.io/r0zumnik/memglow:0.7.6
```

`MEMGLOW_ALLOW_OPEN=1` goes with `-p 127.0.0.1:…`: the page is reachable from this computer only, so it needs no
password. To open it to your network (`-p 4747:4747`), replace that line with `-e MEMGLOW_PASSWORD=…` (12 characters
or more, user `memglow`). With neither, the page says what to set and shows no note.

`/data` keeps the Memory cost counts (note ids and numbers only) and the saved view (settings,
layout, camera) across restarts.

Or with Compose: copy [`docker-compose.example.yml`](../docker-compose.example.yml), set `NOTES`,
then `docker compose up -d` — `memglow init --docker` writes one for you in `~/.memglow/`.

Images for amd64 and arm64 (Apple silicon, Raspberry Pi) are published on every release; pin a version with `ghcr.io/r0zumnik/memglow:0.7.6`.

The hooks and the MCP proxy run next to your AI tools, not in the container: point them at the
container with `MEMGLOW_URL` (default `http://127.0.0.1:4747`) and the same token.

<a id="first-run"></a>
### First run

The first time the page opens (npx or Docker alike — everything goes through the page), memglow
shows a three-step set-up. Every step can be skipped, and Settings → **First-run setup** runs it
again.

1. **Your AI tools** — tick every tool you use (Claude Code, Codex, Gemini CLI, Cursor, Windsurf,
   Copilot, Cline, ChatGPT, other MCP client); what `memglow init` detected is pre-ticked. For each
   ticked tool the page shows exactly how memglow sees it: the hook `memglow init` installed, the
   command to install it, or the MCP proxy command. **In Docker** it reminds you that hooks run next
   to the tool, on your computer, and need `MEMGLOW_URL` and `MEMGLOW_TOKEN`.
2. **Assistant (optional)** — off or on; one or several providers (Claude Code subscription,
   Anthropic API, OpenAI-compatible API with a preset, Ollama / LM Studio on this machine), each with
   its model, its address, its key, a **Test connection** button and where your notes would go.
3. **Your big themes** — the [protected groups](memory-cost.md#protected-groups) screen.

The choices are saved in `/data/setup.json` (the data folder, mode 600). The variables below do
the same from the environment, and **an environment variable always wins over the page** (the page
then shows the field as "set by …"):

| Variable | Same as |
|---|---|
| `MEMGLOW_CLIENTS` | step 1, e.g. `claude-code,codex` (or `none`) |
| `MEMGLOW_ASSISTANT=1` / `0` | step 2, on / off |
| `MEMGLOW_ASSISTANT_PROVIDER`, `MEMGLOW_ASSISTANT_MODEL`, `MEMGLOW_ASSISTANT_PRESET`, `MEMGLOW_ASSISTANT_BASE_URL` | default provider and its model / preset / address |
| `MEMGLOW_ASSISTANT_API_KEY_ANTHROPIC`, `MEMGLOW_ASSISTANT_API_KEY_OPENAI_COMPATIBLE` (or the shared `MEMGLOW_ASSISTANT_API_KEY`) | the key fields |
| `CLAUDE_CODE_OAUTH_TOKEN` | the Claude Code subscription token |
| `MEMGLOW_TRUST_PROXY=1` | trust `X-Forwarded-Proto` from your HTTPS reverse proxy (see below) |

`memglow init --docker` writes your answers in `~/.memglow/.env` (mode 600) with the key lines
commented out; delete a line to hand that choice back to the page.

**Typing a key in the page** works only when the browser is on the same computer
(`http://127.0.0.1`, no proxy in between) **or** when memglow has a password
(`MEMGLOW_PASSWORD`) and the connection is HTTPS. With Docker's port mapping the container never
sees a loopback address, so put the key in `.env` instead — or, behind an HTTPS reverse proxy with
a password, set `MEMGLOW_TRUST_PROXY=1`. Otherwise the field is disabled and the page says why.

<a id="docker-claude-code"></a>
### Claude Code subscription in Docker

The image does not include the `claude` command (the page then says *Claude Code not available in
this container*). Build the variant that does:

```bash
docker build --build-arg CLAUDE_CODE=1 -t memglow:claude .
```

It installs Claude Code from npm **at build time** (about +230 MB; nothing is downloaded when the
container starts, and its auto-update is off). To sign in without a browser, run
`claude setup-token` on a computer where you are signed in to your Claude subscription, and pass
the printed token as `CLAUDE_CODE_OAUTH_TOKEN` in `.env` (or type it in the page from
`http://127.0.0.1`). memglow gives it only to the `claude` process it starts.
