<p align="center">
  <img src="docs/assets/banner.svg" alt="memglow — See your AI's memory come alive" width="100%">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/memglow"><img alt="npm" src="https://img.shields.io/npm/v/memglow?style=flat-square&labelColor=04120F&color=2EE89B"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-0F4F46?style=flat-square&labelColor=04120F"></a>
  <img alt="Node 18+" src="https://img.shields.io/badge/node-18%2B-009597?style=flat-square&labelColor=04120F&logo=nodedotjs&logoColor=white">
  <img alt="No build step" src="https://img.shields.io/badge/no%20build%20step-zero%20deps-00696B?style=flat-square&labelColor=04120F">
  <a href="#works-with"><img alt="Works with Claude Code, Codex, Gemini CLI, Cursor, Copilot and more" src="https://img.shields.io/badge/works%20with-Claude%20·%20Codex%20·%20Gemini%20·%20Cursor%20·%20Copilot%20·%20more-2EE89B?style=flat-square&labelColor=04120F"></a>
</p>

<p align="center">
  <img src="docs/demo.gif" alt="memglow demo: a search lights up several notes and the camera follows, then a write flashes one note red-orange" width="100%">
</p>

<p align="center">
  <b>Watch your AI assistant think.</b> memglow turns the Markdown memory of your AI tools — a basic-memory<br>
  knowledge base, an Obsidian vault, any folder of notes — into a live 3D brain that lights up as notes are read, searched and written.
</p>

<p align="center">
  <b>And it keeps that memory cheap to read.</b> On notes over 5,000 tokens, splitting cut the note text our assistant<br>
  actually read by about half (−51%, 95% CI −60% to −29%) with no loss of correctness in our benchmark — at the price of<br>
  roughly one extra tool call per answer. memglow shows which notes to split, and can do it for you.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#features">Features</a> ·
  <a href="#measured">Measured</a> ·
  <a href="#works-with">Works with</a> ·
  <a href="#install">Install</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#security">Security</a> ·
  <a href="#faq">FAQ</a>
</p>

---

<a id="quick-start"></a>
<a id="five-minute-start"></a>
## 🚀 Quick start

Node 18+, nothing else to install (zero dependencies, no build step).

```bash
npx memglow init      # 1. finds your notes folder (or starts ~/notes), sets up your AI tools, checks everything
npx memglow           # 2. the viewer: open http://127.0.0.1:4747
```

`init` ends by printing the next two commands **with your own paths filled in**: copy them from
your terminal. They give your AI tools that folder as a memory they read and write over MCP.

```bash
# 3. the memory server, on the same folder (leave it running)
npx memglow memory-server --root ~/notes --listen 127.0.0.1:8000 --read-write --levers --kebab-filenames

# 4. connect Claude Code (any other MCP client: give it the address http://127.0.0.1:8000/mcp)
claude mcp add-json memglow '{"type":"http","url":"http://127.0.0.1:8000/mcp","headersHelper":"node /home/you/.memglow/app/hooks/memglow-headers.js"}'
```

Ask your assistant to remember something, then to find it again: the note appears in the viewer
and lights up when it is read.

- **Something off?** `npx memglow doctor` says exactly what failed and what to change.
- **Undo:** `npx memglow uninstall` removes what `init` added.
- **You already run a memory server** (basic-memory, an Obsidian MCP server)? Stop after step 2:
  `init` installed the hooks that light the notes up as your tools use it. See [Works with](#works-with).
- **Just looking?** [Try the demo](#demo), a fictional memory.
- **The flags of step 3:** `--read-write` turns the write tools on (the server is read-only without
  it), `--levers` applies the token-saving defaults ([the profile](docs/memory-server.md#five-minute-profile)),
  `--kebab-filenames` names new files `like-this.md`, which is what the viewer shows. The
  `headersHelper` of step 4 makes a whole Claude Code conversation count as one session
  ([why it matters](docs/memory-server.md#session-identity)). All options: [the memory server](docs/memory-server.md).

<a id="features"></a>
## ✨ Features

| Feature | What it does |
|---|---|
| 🗃️ **MCP memory server** | Your Markdown folder served to any MCP client: search, read, write, edit, move, with the same tool names as basic-memory. Lexical search in milliseconds, files stay the source of truth, no database. [More](docs/memory-server.md) |
| 🧹 **Maintenance while you sleep** | Optional workers split notes that grew too large, keep hubs and their parts consistent, and archive sections nobody reads, each change journaled so that no line is lost. Off by default. [More](docs/memory-server.md#auto-split) |
| 🧠 **Live 3D brain** | Every note is a glowing neuron, every `[[wikilink]]` a connection. Recent notes shine brighter. |
| ⚡ **Assistant activity, live** | Hooks for Claude Code, Codex, Gemini CLI, Cursor, Windsurf, Copilot and Cline — or an MCP proxy for any other client — report each read, search and write. The note flashes — 🔵 cyan for a read, 🔴 red-orange for a write, 🟣 violet for a search — and comets run along its links. |
| 🎥 **Camera that follows** | Glides to what the assistant touches, frames a search's results, drifts back to the overview after a few calm seconds. |
| 🪙 **Memory cost** | See roughly how many tokens your assistant spends reading its memory (≈ bytes ÷ 4): tokens read today and over 7 days, the notes that cost the most, notes too large to read comfortably, notes never read in 30 days. For each large note, a split along its `##` sections and a **Copy prompt for your AI** button. [More](docs/memory-cost.md#memory-cost) |
| 🗂️ **Themes & sub-themes** | Notes cluster by theme with relay bubbles for sub-themes — from frontmatter or folder names. **Organisation** spots notes about one subject scattered across sub-themes; **Always loaded** shows what the index and your CLAUDE.md / AGENTS.md cost at every session. |
| 🧩 **Memory rules (built in)** | memglow ships with memory-hygiene rules calibrated on real use, delivered automatically to your assistant through the MCP proxy — on by default, no setup needed. [More](docs/memory-cost.md#memory-rules) |
| 🛡️ **Protected groups** | At first run, pick the big groups no assistant may ever move notes across (rename how they are shown if you like). [More](docs/memory-cost.md#protected-groups) |
| 🗄️ **Archive tier** | Sections unused for months (≈ 3.5 by default) move, word for word, to an archive note of the same theme, with a one-line summary each; the live memory stays small, nothing is lost. [More](docs/memory-cost.md#archive) |
| 🎛️ **Tune it live** | Background, glow, bubble size, size by links or token cost, names and name distance, spread, gravity, spacing, signal speed, links at rest, auto-rotate, find-a-note. Saved in your browser. [Settings](docs/viewer.md#settings) |
| 🎚️ **Control panel** | Settings → Control (`/panel`): one sentence that says whether all is well, what the maintenance workers did this week and when, what needs your eye, what was saved, the AI provider's state, and every [MCP proxy lever](docs/integrations.md#mcp-proxy) as a switch — light and dark, phone-ready. [More](docs/viewer.md#control-panel) |
| 🌐 **8 languages** | English, French, German, Spanish, Brazilian Portuguese, Japanese, Korean, Simplified Chinese — picks your browser's language, switch it any time. [Languages](docs/viewer.md#languages) |
| 🔒 **Private by design** | Localhost by default, read-only access to your notes (the optional assistant writes only what you approve), secret-looking lines masked. Hooks send note names only, never content. No CDN, no analytics. |
| 📦 **Zero dependencies** | One command, Node 18+. No build step, no database. Or one Docker container. |

<a id="measured"></a>
## 📏 Measured

memglow is tuned on numbers from real use. `memglow eval` ([docs/EVAL.md](docs/EVAL.md)) replays
the searches an assistant really made against a frozen copy of the notes and prints a scorecard; a
change is kept only when it beats the saved baseline. Scores of 0.7.5 on the author's own memory
(573 notes, 173 searches from real Claude Code sessions, lexical search, no embeddings):

| What | Score |
|---|---|
| The note the assistant went on to use is the **first** result | 40% |
| It is in the first 3 results | 64% |
| It is in the first page of 10 | 88% (94% when a part of the same split note counts) |
| Mean reciprocal rank (MRR) | 0.55 (0.73 with the parts) |
| The answer is in what the search and the first read returned | 96% of lookups |
| Tokens per lookup: the search, the read, and any extra call priced as a model turn | ≈ 3,000 |
| Session start: `memory_core` + `tools/list` | ≈ 2,600 tokens |
| `search_notes`, CPU time, warm | 9 ms median, 20 ms at p95 |
| Lines lost by the automatic split and archive, replayed on the copy | 0 |

Read them for what they are:

- The search scores count the 157 searches whose label the words confirm (the note used holds more
  than half of the query's words, or was opened from that very result page). On all 173, the first
  four lines are 36%, 58%, 80% and 0.50.
- A label is "what the assistant opened next". It can only be a note the engine of the day showed,
  which favours the engine as it is.
- One person's memory, in French and English. This is not a public benchmark: run `memglow eval`
  on your own notes and transcripts to get yours.
- Separately, in the token benchmark of [`bench/`](bench/README.md): on notes over 5,000 tokens,
  splitting cut the note text read by about half (−51%, 95% CI −60% to −29%) with no loss of
  correctness, for roughly one extra tool call per answer.

Every round, kept or rejected, with its numbers: [docs/LOOP-JOURNAL-ENGINE.md](docs/LOOP-JOURNAL-ENGINE.md).

<a id="screenshots"></a>
## 📸 Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshot-overview.png" alt="Overview: coloured clusters of notes around a central index"><br><sub><b>Overview</b> — five themes, sub-theme bubbles, the index at the centre.</sub></td>
    <td width="50%"><img src="docs/assets/screenshot-write.png" alt="A note flashing red-orange with its name after a write"><br><sub><b>A write</b> — the note flashes red-orange and shows its name.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/screenshot-search.png" alt="A search: several notes light up, comets run along their links"><br><sub><b>A search</b> — the camera frames the results, comets run along the links.</sub></td>
    <td width="50%"><img src="docs/assets/screenshot-settings.png" alt="The settings panel open next to the 3D brain"><br><sub><b>Settings</b> — display, motion and links, tuned live.</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/assets/screenshot-cost.png" alt="The Memory cost panel: tokens read, the most expensive notes, a large note with its sections and a split suggestion"><br><sub><b>Memory cost</b> — which notes cost the most tokens, which to split, a ready prompt for your AI.</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/assets/screenshot-assistant.png" alt="The Assistant panel: a split proposal with memglow's checks, the token gain, the diff of the original note and the new notes, and Apply / Discard buttons"><br><sub><b>The Assistant</b> — your own Claude Code proposes the split, memglow checks it and shows the exact diff; nothing is written until you apply.</sub></td>
  </tr>
</table>

<sub>Captured from the fictional demo memory in <code>demo/memory</code>.</sub>

<a id="works-with"></a>
## 🤝 Works with

| Tool | How memglow sees it | Reads | Searches | Writes |
|---|---|:---:|:---:|:---:|
| **Claude Code** | native hook · `PostToolUse` · [adapter](adapters/claude-code/) | ✅ | ✅ MCP | ✅ |
| **OpenAI Codex CLI** | native hook · `PostToolUse` · [adapter](adapters/codex/) | ✅ MCP | ✅ MCP | ✅ |
| **Gemini CLI** | native hook · `AfterTool` · [adapter](adapters/gemini/) | ✅ | ✅ MCP | ✅ |
| **Cursor** | native hooks · `beforeReadFile`, `afterFileEdit`, `afterMCPExecution` · [adapter](adapters/cursor/) | ✅ | ✅ MCP | ✅ |
| **Windsurf / Devin Desktop** | native Cascade hooks · `post_read_code`, `post_write_code`, `post_mcp_tool_use` · [adapter](adapters/windsurf/) | ✅ | ✅ MCP | ✅ |
| **GitHub Copilot CLI** | native hook · `postToolUse` · [adapter](adapters/copilot/) | ✅ | ✅ MCP | ✅ |
| **Cline** (3.36+, macOS / Linux) | native hook · `PostToolUse` script · [adapter](adapters/cline/) | ✅ | ✅ MCP | ✅ |
| **Claude Desktop, Continue, Roo Code**, any MCP client | [MCP proxy](docs/integrations.md#mcp-proxy) in front of the memory server | ✅ MCP | ✅ MCP | ✅ |
| **Aider**, editors, sync tools, anything that writes files | file detection (built in) | — | — | ✅ |
| **Your own agent or script** | [activity API](docs/integrations.md#activity-api) | ✅ | ✅ | ✅ |

**✅ MCP** = seen when the tool goes through a memory MCP server (basic-memory, an Obsidian or
filesystem server…). Plain file reads and edits of `.md` notes are seen directly where the tool's
hooks expose them. Each hook mechanism was checked against the vendor's documentation; the
link is in each adapter's README.

**Writes from anything are already covered.** memglow polls the notes folder: whenever a note's
body changes on disk — whoever changed it — the note blooms, the camera goes to it and the
journal says *Note changed · Projects · Release notes · file* (it also counts as a write in
Memory cost). Hooks and the proxy add what the disk cannot tell: **reads and searches**, and
*which* tool did it, from *which* machine, over *which* channel — e.g.
*Read · Projects · Release notes · laptop · hook · Claude Code*.

<a id="how-it-works"></a>
## 🧭 How it works

<p align="center">
  <img src="docs/assets/how-it-works.svg" alt="An AI tool runs a hook, which posts note ids to POST /api/activity on memglow. memglow reads the Markdown notes folder read-only and streams everything to the live 3D brain in the browser." width="100%">
</p>

memglow does two things: it **polls a folder of Markdown notes** (read-only) and it **listens for
activity** — from a hook in your AI tool, from the MCP proxy, or from any script through the
[activity API](docs/integrations.md#activity-api). Both reach the browser over a server-sent events stream. That's it.

<a id="install"></a>
## 🛠️ Install: `memglow init`

```bash
npx memglow init         # asks before each change
npx memglow init --yes   # non-interactive
```

It:

1. **finds your notes** — the default basic-memory project, `~/basic-memory`, or your most recent
   Obsidian vault (`--dir <folder>` to choose). With none of them it proposes to start `~/notes`;
   a `--dir` that does not exist yet is created;
2. writes `~/.memglow/memglow.config.json` and a **random token** in `~/.memglow/token` (mode 600);
3. **detects your AI tools** and proposes each hook (Claude Code, Codex, Gemini CLI, Cursor,
   Windsurf, Copilot CLI, Cline). Every file it changes is **backed up** first
   (`<file>.memglow-backup`), existing entries are kept, a file it cannot parse is left untouched;
4. proposes to put the [MCP proxy](docs/integrations.md#mcp-proxy) in front of Claude Desktop's memory servers;
5. proposes to add memglow's [built-in memory rules](docs/memory-cost.md#memory-rules) to the instruction file of
   each tool installed above that does not go through the MCP proxy (`CLAUDE.md`, `AGENTS.md`,
   `GEMINI.md`, …), in a replaceable block — default yes when interactive;
6. asks the **same questions as the page's [first run](docs/configuration.md#first-run)**: which AI tools you use
   (several are fine; the detected ones are proposed), whether to turn the optional assistant on,
   and with which provider(s) and model. An API key can be typed there **without echo** (it goes to
   `~/.memglow/assistant-api-key-<provider>`, mode 600) — or skipped, to set the variable or use
   the page later. `--yes` asks nothing and keeps the previous behaviour;
7. **checks the result** — notes folder, data folder, token — and, when you turned the assistant
   on, offers to send its AI provider one short test request (never with `--yes`). Anything wrong
   is printed with what to change;
8. **prints what to run next**, with your paths: the viewer, the memory server on the same folder
   and the Claude Code entry (steps 3 and 4 of the [quick start](#quick-start)).

**`memglow doctor`** runs the same checks at any time, plus the viewer, the optional memory server
(`MEMGLOW_MEMORY_URL`: reachable, token accepted, which maintenance workers run) and the AI provider.
One line per check — `✓` fine, `!` optional and off, `✗` to fix — each problem followed by an arrow
with the exact thing to change. It exits 1 only when something is broken; `--no-ai` skips the test
request to the provider.

| Option | Meaning |
|---|---|
| `--yes`, `-y` | accept every proposal (non-interactive) |
| `--dir <folder>` | notes folder |
| `--port <n>` | viewer port (default `4747`) |
| `--agents <list>` | `claude-code,codex,gemini,cursor,windsurf,copilot,cline`, `all` (default: every detected tool) or `none` |
| `--wrap-mcp` | with `--yes`: also wrap Claude Desktop's memory MCP servers |
| `--write-rules` | with `--yes`: also add the [built-in memory rules](docs/memory-cost.md#memory-rules) to CLAUDE.md/AGENTS.md/GEMINI.md/… (interactive: asked, default yes, regardless of this flag) |
| `--clients <list>` | the AI tools you use (`claude-code,codex,gemini,cursor,windsurf,copilot,cline,chatgpt,other-mcp` or `none`), without asking |
| `--docker` | also write `~/.memglow/docker-compose.yml` and `.env` — with your first-run choices as variables, and the key lines **commented out** (no key is ever asked or written for Docker) |

**Undo:** `memglow uninstall` removes exactly what `init` added — hooks, the Cline script, MCP
wrappings — and nothing else, even if you edited those files since. `--restore-backups` puts the
original files back instead; `--purge` also deletes `~/.memglow`.

Then start the viewer (`npx memglow`) and restart your AI tools.

<a id="documentation"></a>
## 📚 Documentation

The reference lives in [`docs/`](docs/), one page per subject.

| Subject | What is in it |
|---|---|
| <a id="memory-server"></a><a id="all-in-one"></a>**[Memory server](docs/memory-server.md)** | The MCP memory server: tools, safety flags, write durability, session identity with Claude Code, lean answers, semantic search (optional), the maintenance workers ([auto-split](docs/memory-server.md#auto-split), [structure guardian](docs/memory-server.md#star-structure), [auto-archive](docs/memory-server.md#auto-archive)), [all-in-one](docs/memory-server.md#all-in-one) in one container, [the default profile](docs/memory-server.md#five-minute-profile). |
| <a id="memory-cost"></a><a id="protected-groups"></a><a id="memory-rules"></a><a id="archive"></a>**[Memory cost](docs/memory-cost.md)** | The Memory cost panel (tokens read, costly notes, notes to split), [protected groups](docs/memory-cost.md#protected-groups), the [built-in memory rules](docs/memory-cost.md#memory-rules), the [archive tier](docs/memory-cost.md#archive). |
| <a id="assistant"></a>**[Assistant](docs/assistant.md)** | Optional, off by default: the AI proposes a split or a tidy-up, memglow shows the diff and writes only what you approve, with a backup and Undo. Providers, [AI settings](docs/assistant.md#ai-settings). |
| <a id="settings"></a><a id="languages"></a><a id="control-panel"></a>**[Viewer](docs/viewer.md)** | [Settings](docs/viewer.md#settings) and the saved view, the [8 languages](docs/viewer.md#languages), the [control panel](docs/viewer.md#control-panel) (`/panel`). |
| <a id="activity-api"></a><a id="mcp-proxy"></a><a id="mcp-server"></a>**[Integrations](docs/integrations.md)** | [Hooks by hand](docs/integrations.md#claude-code-hook), the [activity API](docs/integrations.md#activity-api), the [MCP proxy](docs/integrations.md#mcp-proxy) and its levers, the read-only [MCP server](docs/integrations.md#mcp-server). HTTP API: [docs/api.md](docs/api.md). |
| <a id="configuration"></a><a id="docker"></a>**[Configuration](docs/configuration.md)** | Every environment variable and `memglow.config.json` key, [Docker](docs/configuration.md#docker) and the [first run](docs/configuration.md#first-run) in a container. |
| **[Hub and spoke](docs/hub-and-spoke.md)** | How a large note becomes a hub and its parts. |
| **[Evaluation](docs/EVAL.md)** | `memglow eval`: the eval set, the scorecard, the baseline and the gate. |
| **[Changelog](CHANGELOG.md)** | Every release, with what was measured. |

<a id="your-notes"></a>
## 📝 Your notes

Any folder of `*.md` files works. memglow reads, if present:

| Frontmatter | Meaning |
|---|---|
| `title` | display name (otherwise derived from the file name) |
| `description` | shown in the tooltip and the note panel |
| `theme` | big group (must be one of the configured themes) |
| `subtheme` (or `sous_theme`) | relay bubble inside the group |

Links are `[[wikilinks]]` to another note's file name (links quoted inside code are ignored).
A note named `MEMORY` or `index` sits at the centre. Without a `theme`, a note inherits one from
its folder (`themeByFolder`), else `defaultTheme`.

<a id="demo"></a>
## 🎬 Try the demo

The [quick start](#quick-start) sets memglow up on your own notes. Just want to look first?

```bash
git clone https://github.com/R0zumnik/memglow && cd memglow
MEMORY_DIR=./demo/memory node server.js     # the fictional demo memory
open http://127.0.0.1:4747                  # or just open it in your browser
```

Want to see it move without an assistant? Start the server with a token, then run the simulator:

```bash
export MEMGLOW_TOKEN=$(openssl rand -hex 32)
MEMORY_DIR=./demo/memory node server.js &
node demo/simulate.js 60             # add --counted to fill Memory cost as well
```

<a id="security"></a>
## 🔒 Security

- Notes are read **read-only**; memglow never writes to `MEMORY_DIR` — with one opt-in exception,
  the [assistant](docs/assistant.md#assistant), off by default: **the AI only proposes; memglow only writes what you
  approved in a diff, with a backup and Undo.**
- Assistant: its routes do not exist unless it is enabled (`404` like any unknown route). They follow
  the page's access rule (localhost / `MEMGLOW_ALLOWED_HOSTS`, or `MEMGLOW_PASSWORD`), and every
  action (ask, confirm, apply, undo, cancel) needs the same CSRF protection as the saved view
  (`X-Memglow: 1` + same `Origin`), is rate limited (30 per minute, 6 proposals per 10 minutes),
  and takes an 8 KB JSON body at most. One job at a time. The AI gets no tool (for Claude Code:
  `--tools ""`, no MCP server, deny-all rule, `dontAsk`, `--restricted`, never a bypass mode); an
  answer that calls a tool anyway is rejected. Note content is sent to it as **data**, and its
  instructions say so: a note that tries to give orders can at worst produce a proposal that
  memglow's checks refuse or that you see, line by line, before deciding. Applying needs a
  one-time server token (256 bits, 2 minutes, single use, only its hash kept); a backup that fails
  stops everything. memglow's logs carry job ids, states and durations — never note text nor the
  AI's answer. Secret-looking lines are replaced by placeholders before anything is sent. HTTP
  providers: API key only from an environment variable or a mode-600 file (refused in the config
  file), never sent to the browser, logged or shown in an error; HTTPS required off this machine;
  no redirect followed; answers capped in time and size.
- By default it listens on `127.0.0.1` only. If you expose it, set `MEMGLOW_PASSWORD` and put it
  behind HTTPS. Listening beyond this computer without a password, it shows no note, only what to
  set — unless you say the port is protected otherwise (`MEMGLOW_ALLOW_OPEN=1`, for Docker's
  `-p 127.0.0.1:4747:4747`). Repeated wrong passwords are answered more and more slowly, 2 s at
  most; the right one never waits, so nobody can lock you out.
- No failed request fails silently: a lost connection, a `401`/`403` or a server error shows a
  visible, translated banner with a "Reload" or "Retry" button instead. `MEMGLOW_PASSWORD` is
  stateless HTTP Basic auth — there is no session to expire — so a `401` always means "reload the
  page to be asked for credentials again", never a stale login.
- Without a password, memglow only answers requests addressed to `localhost`, `127.0.0.1` or
  `[::1]` (plus any name you list in `MEMGLOW_ALLOWED_HOSTS`): this blocks DNS-rebinding, where a
  malicious web page points its own domain at your machine to read the viewer from your browser.
  Other host names get a `403` explaining what to do. With a password the credentials protect it.
- `/api/activity` does not exist without `MEMGLOW_TOKEN`; with a wrong or missing token it answers
  the same `404` as any unknown route (it does not reveal itself). Tokens are compared in constant
  time, bodies are capped at 4 KB, 30 events/s at most, and note ids are checked against existing
  notes.
- Hooks and the MCP proxy send **note names only** — never note content, prompts or tool results.
  The token is read from a mode-600 file and passed to the sender through its environment, never
  on a command line.
- `memglow init` backs up every file before changing it, never rewrites a file it cannot parse,
  and `memglow uninstall` removes only its own entries.
- What is **never** exposed: note bodies in the graph or the live stream (only in the note panel,
  and only if `MEMGLOW_SHOW_BODIES` is on), files outside `MEMORY_DIR`, hidden folders. Lines that
  look like secrets (API keys, tokens, `password: …`) are masked before a body is sent.
- Memory cost (`GET /api/cost`) is behind the same password as the rest. It sends note titles,
  sizes and counts; section titles only when note bodies may be shown, with secret-looking
  headings masked. Its counts are written to memglow's data folder, never to `MEMORY_DIR`.
- The saved view (`GET`/`PUT /api/view`) follows the same rule as the page: behind
  `MEMGLOW_PASSWORD` when it is set. A write must come from the page itself: it needs memglow's
  own `X-Memglow: 1` header and an `Origin` of the same host (`Host`, or `X-Forwarded-Host` behind
  a reverse proxy); anything else gets `403` (no cross-site request can save a view). Bodies are
  capped at 256 KB (`413`), unreadable ones get `400`, writes are rate limited (`429`), and the
  content is **strictly validated**: a closed list of settings with their types and bounds, finite
  bounded coordinates for existing notes and sub-theme bubbles only (2,000 at most), pinned
  bubbles among them, a bounded camera — anything else is dropped, never stored as sent. It is
  written atomically in memglow's data folder; if that folder is inside `MEMORY_DIR`, memglow
  writes nothing and keeps counts and view in memory only.
- Strict Content-Security-Policy (`script-src 'self'`), `nosniff`, no framing, no referrer.
  No CDN, no analytics, no network calls from the page.

<a id="faq"></a>
## ❓ FAQ

<details>
<summary><b>Does it work with basic-memory?</b></summary>

Yes — `memglow init` finds your default basic-memory project, and the hooks and the MCP proxy
understand basic-memory's tools out of the box. memglow is not affiliated with basic-memory
and does not include or modify it.
</details>

<details>
<summary><b>With Obsidian?</b></summary>

Yes — any vault works; `memglow init` finds your most recent one. Use `theme` frontmatter or
`themeByFolder` for the groups.
</details>

<details>
<summary><b>My AI tool is not in the list.</b></summary>

If it writes notes, memglow already sees the writes. If it uses a memory MCP server, put the
[MCP proxy](docs/integrations.md#mcp-proxy) in front of it. Otherwise, a few lines against the
[activity API](docs/integrations.md#activity-api) are enough.
</details>

<details>
<summary><b>Does it need a GPU?</b></summary>

No. Any browser with WebGL works; a few hundred notes run smoothly on a laptop. The demo GIF was
rendered in software, in a headless browser without a GPU.
</details>

<details>
<summary><b>Why polling and not file watching?</b></summary>

Watching is unreliable on network shares and many NAS filesystems; polling a few hundred notes
every 2 s is cheap and always works.
</details>

<details>
<summary><b>Does memglow write my notes?</b></summary>

Not unless you turn on the optional [assistant](docs/assistant.md#assistant) and click *Apply* on a proposal you
have reviewed. The AI only proposes; memglow checks the proposal, shows you the exact diff, backs
up the notes (git snapshot or copy) and writes only then, with Undo. Off by default.
</details>

<details>
<summary><b>Can the assistant run with something else than Claude Code?</b></summary>

Yes: the Anthropic API with your key, or any OpenAI-compatible API — OpenAI, Mistral, OpenRouter,
or a model on your own machine with Ollama or LM Studio, where nothing leaves your computer. See
[Providers](docs/assistant.md#assistant). memglow only enables an AI it can run with **no tool at all**: HTTP
requests declare none. Codex, Gemini and Cursor CLIs are listed in the panel when installed but
stay off until memglow can verify the same guarantee.
</details>

<details>
<summary><b>Why does a note not flash when a sync tool rewrites it?</b></summary>

Only a change of the note's *body* counts as a write: frontmatter-only rewrites and file copies
are ignored.
</details>

<a id="pro-coming-soon"></a>
## 💎 Pro (coming soon)

A Pro edition is being considered for people who live in their assistant's memory every day:

- **Dashboard** — words, notes, links and activity over time, most-read notes, memory health.
- **History & diffs** — click a write in the journal to see exactly which lines changed.
- **Several memories and users** — per-person access, theme-level visibility.
- **Two-factor login.**

Interested? Say so in [GitHub Discussions → Pro interest](https://github.com/R0zumnik/memglow/discussions) — no payment, no e-mail, just tell us which feature you'd use. Details: [docs/pro.html](docs/pro.html).

The open-source edition stays free and MIT.

<a id="license"></a>
## 📄 License & thanks

MIT — see [`LICENSE`](LICENSE).

memglow stands on the shoulders of [three.js](https://threejs.org/) and
[3d-force-graph](https://github.com/vasturiano/3d-force-graph) by Vasco Asturiano (with
UnrealBloomPass for the glow). Their licenses (MIT and compatible) are listed in
[`THIRD_PARTY_LICENSES`](THIRD_PARTY_LICENSES). Thanks to the hook systems of Claude Code, Codex,
Gemini CLI, Cursor, Windsurf, Copilot and Cline, and to basic-memory, for making an assistant's
memory something you can look at.

<p align="center"><sub>Not affiliated with Anthropic, OpenAI, Google, Anysphere, Cognition, GitHub, Cline, basic-memory or Obsidian.</sub></p>
