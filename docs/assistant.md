# memglow — The optional assistant

[← back to the README](../README.md)

<a id="assistant"></a>
## 🤖 Assistant (optional, off by default)

> **The AI only proposes. memglow only writes what you approved in a diff, with a backup and Undo.**

Turn it on and every large or costly note in Memory cost gets a **Do it with Claude** button next
to *Copy prompt for your AI*, and an **Assistant** panel appears below Memory cost:

1. **Ask** — memglow sends the note (and its context: title, group, folder, sections, suggested
   split, the lines of other notes that link to it) to the AI you chose. The AI gets **no tool at
   all**: it cannot read, write, run or fetch anything. It answers with one JSON proposal:
   a short summary for the original note, the new notes (title, file name, content), and optional
   link updates in the notes that point to it.
2. **Check** — memglow validates the proposal and refuses it, with the reasons, if anything is off:
   a file name with a path or `..`, a new note that would replace an existing one, content missing
   from the original note (every non-empty line must be found in a part or in the summary), a part
   that brings its own frontmatter, a summary that does not link every part, a link update outside
   the notes that link to the original. New notes get the original note's `theme` / `subtheme`
   lines, so the group never changes; the original note keeps its frontmatter byte for byte.
   Nothing is ever deleted, moved or renamed.
3. **Review** — the panel shows the **exact changes, file by file** (added lines in green, removed
   in red), the AI's short note, and the gain: tokens to read the note today vs the new summary.
4. **Apply** — the *Apply this plan* button asks the server for a **one-time confirmation token**
   (random, 2 minutes, single use, bound to this proposal; typing "yes" anywhere does nothing).
   memglow then checks that no file changed since the proposal, **backs up** the notes it will
   modify — a snapshot commit if your notes are a git repository (only those files, author
   `memglow`, your hooks not run), otherwise a copy in `<dataDir>/backups/<time>-<job>/` — and
   **if the backup fails, nothing is written**. Files are written atomically; a new note never
   overwrites a file.
5. **Undo** — restores the backup and removes the new notes, except files you changed since
   (those are listed and left alone). The last 5 applied changes keep their Undo button; every
   backup folder also has a `job.json` for a manual restore.

Lines that look like secrets (API keys, tokens, `password: …`) **never leave your machine**: memglow
replaces them with placeholders before sending the note, checks they all come back once, and puts
the real lines back when writing. Everything else in the note **is sent to the AI** you chose.

**Turn it on** — in `memglow.config.json`:

```json
{ "assistant": { "enabled": true, "provider": "claude-code" } }
```

or `MEMGLOW_ASSISTANT=1`. It needs `MEMGLOW_SHOW_BODIES` on (you must see what will be written)
and a data folder outside your notes (for backups). Off, its routes answer `404` like any unknown
route, and no button or panel is shown.

**Providers** (`assistant.provider` sets the default; every ready provider can be picked in the
panel when you ask):

| Provider | Runs | Where your note goes | Status |
|---|---|---|---|
| `claude-code` (default) | your own Claude Code CLI (`claude`), your subscription or key | wherever your CLI sends it (Anthropic by default) | ✅ supported |
| `anthropic` | Anthropic Messages API, your API key | `api.anthropic.com` | ✅ supported |
| `openai-compatible` + `preset: "openai"` | OpenAI Chat Completions, your key | `api.openai.com` | ✅ supported |
| `openai-compatible` + `preset: "mistral"` | Mistral, your key | `api.mistral.ai` | ✅ supported |
| `openai-compatible` + `preset: "openrouter"` | OpenRouter, your key | `openrouter.ai` (then the model's vendor) | ✅ supported |
| `openai-compatible` + `preset: "ollama"` | Ollama on this machine, `http://127.0.0.1:11434/v1`, no key | **nowhere: it stays on your machine** | ✅ supported |
| `openai-compatible` + `preset: "lmstudio"` | LM Studio on this machine, `http://127.0.0.1:1234/v1`, no key | **nowhere: it stays on your machine** | ✅ supported |
| `codex`, `gemini`, `cursor` | their CLIs | — | not yet: memglow has not verified a way to run them with no tool at all |

Any other OpenAI-compatible server works with `baseUrl` instead of `preset` (memglow calls
`<baseUrl>/chat/completions`).

`claude-code` is run as `claude -p --tools "" --strict-mcp-config --restricted --permission-mode
dontAsk` with a deny-all permission rule, no session saved, the prompt on stdin (never on the
command line, never through a shell), in an empty folder of memglow's data folder. Options:
`command` (path to `claude`), `model`, `maxBudgetUsd`, `timeoutMinutes` (default 10). Claude Code
must be installed and signed in (run `claude` once in a terminal), and recent enough to have
`--restricted`: memglow checks `claude --help` and refuses an older one ("This Claude Code is too old… Update it with
`claude update`."). The panel lists the providers it detects and says clearly when one is missing.

**HTTP providers** (`anthropic`, `openai-compatible`) — examples:

```json
{ "assistant": { "enabled": true, "provider": "anthropic", "model": "claude-sonnet-5-5" } }
```

```json
{ "assistant": { "enabled": true, "provider": "openai-compatible", "preset": "ollama", "model": "llama3.1" } }
```

The top-level `model`, `baseUrl`, `preset`, `maxTokens`, `apiKeyEnv`, `apiKeyFile` apply to the
default provider. To have several ready at once, give the others their own section, e.g.
`"anthropic": { "model": "…" }` or `"openai-compatible": { "preset": "lmstudio", "model": "…" }`
inside `assistant`. `anthropic` defaults to `claude-sonnet-5-5` and `maxTokens` 32000;
`openai-compatible` needs a `model` (the name your server knows) and sends `max_tokens` only if
you set `maxTokens`.

- **The API key is never in `memglow.config.json`** — memglow refuses to start the assistant if
  it finds `apiKey` (or `key`, `token`, `secret`…) there. Put it in the environment variable
  `MEMGLOW_ASSISTANT_API_KEY` (or the variable named by `apiKeyEnv`, e.g. `"apiKeyEnv":
  "ANTHROPIC_API_KEY"`), or alone in the file `assistant-api-key` of memglow's data folder
  (`apiKeyFile` to rename it) with mode `600` — a file other users can read is refused, with the
  `chmod` to run. The key is sent only to the provider's address (`x-api-key` for Anthropic,
  `Authorization: Bearer` otherwise), never to the browser (the panel only says *key: set / not
  set*), never logged, never in an error message. Ollama and LM Studio need no key.
- **HTTPS is required** for any address that is not this machine (`127.0.0.1`, `::1`,
  `localhost`): `http://` to anything else is refused, and so is a URL with a user name or
  password in it. Redirects are not followed. In Docker, a model on the host is not loopback
  from inside the container: run memglow with host networking, or put the model behind HTTPS.
- **Before you click Propose**, the panel says where the note goes: *Local model — nothing leaves
  your machine*, or *Your note will be sent to api.example.com*.
- **What is sent** is exactly the prompt built for every provider, nothing else from your memory:
  the note you picked (secret-looking lines replaced by placeholders), its title, group, size and
  sections, the lines of other notes that link to it, the names of your existing notes (so new
  files never reuse one), and your optional extra instructions. No tool is declared in the request
  (no `tools` / `functions`); an answer that tries to call one is rejected, as is an answer that is
  not valid JSON, cut off, or larger than 4 MB. Each request is time-limited (`timeoutMinutes`).
  HTTP errors are reported plainly (401 key refused, 429 rate limit with its delay, 5xx).

<a id="ai-settings"></a>
**AI settings** (Settings → AI) — first the state of the automatic work of the
[memory server](memory-server.md) (running or not, by which AI, its last action), then the same choices as the [first run](configuration.md#first-run), kept
there for good: the default provider and the configured ones (add, remove, several at once), each
with *key: set / not set / not needed*, **Test connection**, and its settings — model (known names
offered, any valid name accepted), address or preset, **max output tokens**, **temperature** (only
for providers and models that accept it), **time limit**, **cost cap per request**
(`--max-budget-usd` for Claude Code; for the APIs, max output tokens × the price, shown as an
estimate), and **Always ask before sending a note to this provider** (on by default for every
provider that is not on this machine: a box to tick before *Propose*). Below: the assistant's own
settings (a note is too large above, size of the parts, lines allowed to go missing — 0 by default,
with a warning above —, backup auto / git / copy) and a **usage** box: requests per provider over 7
and 30 days, tokens (≈ characters ÷ 4) and an estimated cost from the price you set (list prices of
Anthropic's models are pre-filled), from memglow's own counts (`assistant-usage.json`, numbers
only) — no external call.

Order of priority: **environment variable > the page > `memglow.config.json`**. Every value is
checked on the server against a closed list of fields with bounds; anything else is refused.

**Claude Code subscription (no API key)** — the `claude-code` provider uses your Claude Code
sign-in. Model: an alias `claude --model` accepts (`opus`, `sonnet`, `haiku`, `fable`,
`best`, `default`, `sonnet[1m]`, `opus[1m]`) or a full id (`claude-…`); empty = your Claude
Code default. Where `claude` is not signed in (Docker, a server), use a token from
`claude setup-token` as `CLAUDE_CODE_OAUTH_TOKEN` (see [Docker](configuration.md#docker-claude-code)); typed in
the page it is saved in `claude-code-oauth-token` (mode 600) and passed **only** in the
environment of the `claude` process memglow starts (an `ANTHROPIC_API_KEY` there is then left
out, as it would win over the subscription).

**Keys typed in the page** — saved by their own route (`POST /api/setup/secret`), one file per
provider in the data folder (`assistant-api-key-<provider>`, mode 600, written atomically), never
sent back (only *set / not set* and where it comes from), never logged, removable with *Remove key*.
A key sent anywhere else (a settings body, a model field) is refused. Order: `apiKeyEnv` or
`MEMGLOW_ASSISTANT_API_KEY_<PROVIDER>` > `MEMGLOW_ASSISTANT_API_KEY` > the page's file >
`assistant-api-key`. Changing the address of a provider that has a key needs the same conditions
as typing one (this computer, or password + HTTPS).

**Regroup** (Organisation suggestions). *Do it with …* on an Organisation suggestion asks the AI
which notes of that suggestion should share one sub-theme. The AI receives **only metadata** —
ids, titles, descriptions (secret-looking lines masked), current sub-themes and the folders of
the group, never a note's text — and answers `{"subtheme", "moves": [{"note", "folder"?}],
"notes"}`. memglow then changes **only the `subtheme` line** (or an existing `sous_theme` line;
one is added if missing) of the notes moved, and moves a file only to a folder of the **same
group** when the AI names one. Refused, with the reasons: a key that would change or rename a
group (`theme`, `group`, `rename`…), a note memglow did not list, an unknown folder, a file
that would replace another, a note that would leave its group (or a protected group), any change
of a note's text or `theme` line. Links by name stay valid (names never change); links written as
a path (`[[folder/note]]`) to a moved file are updated. Same diff, one-time token, backup and
Undo as a split (Undo puts a moved note back in its old place).

**Tidy** (hub and spoke). Detection is pure and conservative: a note counts as part of a summary
only when it says so (`part_of:` in its frontmatter — memglow's own splits write it — or a header
line such as *Split on … from [[summary]]*, *Part of … [[summary]]*, *Up: [[summary]]*), or when
the structure leaves no doubt (same folder, linked both ways, cited by nobody else). Notes that
merely link to each other are never treated as parts. Tidy never calls the AI and never loses
text: an index line that points to a part goes only once its description sits on the summary's
line for that part; a line that is nothing but a list of links to sibling notes loses those
links; missing links back are added. A link inside a sentence is never touched. Before showing
the diff, memglow checks that every word of every changed line is still there, and refuses the
proposal otherwise. Never deletes a note. Same diff, backup and Undo as a split.

With **basic-memory**, memglow writes the Markdown files directly; basic-memory re-indexes changed
files on its own (its sync watches the folder). New notes have no `permalink` until basic-memory
adds one.
