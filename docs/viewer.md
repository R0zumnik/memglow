# memglow — The viewer: settings, languages, control panel

[← back to the README](../README.md)

<a id="settings"></a>
## 🎛️ Settings

The **Settings** panel on the graph. Your **view** — these settings, the layout of the bubbles
(where they are, which ones you pinned by dragging) and the camera — is **saved on the memglow
instance**, in its data folder (`view.json` in `~/.memglow`, `MEMGLOW_DATA_DIR`, or the `/data`
volume in Docker). memglow has one user per instance, so every browser and device that opens it
gets the **same view**: set it up on your laptop, open it on your phone, same picture. The page
also keeps a copy in the browser (`localStorage`, keys `memglow.*`) and uses it if the server does
not answer within a few seconds.

| Section | Setting | What it does |
|---|---|---|
| Display | Glow | strength of the glow |
| | Names | none, active notes only, or all |
| | Name distance | names fade out beyond this distance (20 = always shown) |
| | Background | Deep (gradient and faint stars, default), Plain, Night blue, Light |
| | Bubble size | 0.5× to 3× |
| | Size by | number of links, or token cost |
| | Group by theme / Sub-themes | clusters and sub-theme bubbles |
| | Language | interface language — see [Languages](#languages) below |
| Motion | Spread, Gravity | size of the graph, pull towards each theme |
| | Minimum spacing | gap kept between bubbles; wins over gravity |
| | Signal speed | how fast comets run along the links (default 1.8 s per link) |
| | Auto-rotate, Follow activity, Dragged bubbles stay put | camera and dragging |
| Forces | Repulsion | 0.3× to 3×; multiplies how strongly every bubble pushes every other one away |
| | Link force | 0.2× to 3×; multiplies the tension of every link, on top of Gravity (which only tunes the sub-theme threads) |
| | Link distance | 0.3× to 3×; multiplies the resting length of links alone, independently of Spread (which changes repulsion and distance together) |
| | Reset forces | puts Repulsion, Link force and Link distance back to 1× (today's look); Spread/Gravity/Minimum spacing and the current layout are untouched |
| Links | Links at rest | hidden, subtle or visible; comets light the way anyway |
| | Link opacity | 0× to 3×; intensifies whichever "Links at rest" level is chosen, it is not a fourth level |
| | Ambient flow | slow comets at rest |

Drag a bubble to move it, double-click it to release it; double-click the background to go
back to the overview. **Rearrange** starts again from a fresh layout (your settings stay). A note
added later appears next to its sub-theme bubble, without shaking the saved layout. With
*reduced motion* on, a saved layout is restored without animation.

**On a phone** (under 640 px wide, or a phone held sideways), the controls stop covering the
graph: the legend folds behind a **Themes** chip (folded the first time; your choice is then
remembered in this browser), *Find a note* behind a magnifier, and **Settings** behind a gear that
opens a bottom sheet — close it with *Close settings*, a tap on the dimmed background, a swipe down
on its handle, or Escape; the focus goes back to the gear. The activity journal shows each entry
on two lines (action · group, then **note** · source), Memory cost names wrap instead of being
cut, and the Assistant, Protected groups and Archive blocks get full-width rows and larger
buttons. Nothing changes on a larger screen.

<a id="languages"></a>
## 🌐 Languages

The interface ships in English (reference), French, German, Spanish, Brazilian Portuguese,
Japanese, Korean and Simplified Chinese. It picks your browser's language on first visit
(`navigator.languages`, falling back to English for anything else), and you can override it any
time with **Settings → Language** — the choice is saved with the rest of your view, like every
other setting, so it follows you to any browser or device that opens the same memglow instance.
Product names (Claude Code, Codex, Cursor, Ollama…) and the word "token" are never translated, by
design. Prompts memglow builds for your AI (the *Copy prompt for your AI* text, and what the
optional assistant sends) always stay in English, whatever the interface language — the AI reads
them, not you.

Numbers and dates follow the interface language too (`Intl`, with the language you chose, not the
browser's locale): "≈ 1 234 tokens" and "30 sept." in French, "1.234" and "30. Sept." in German,
"9月30日" in Japanese. The two exceptions keep fixed English formats on purpose: the prompts for
your AI, and the lines memglow writes into the archive summary (an ISO day and "≈ 1,234 tokens",
read back by memglow itself).

Zero runtime dependency, no build step: each language is one JSON file in `public/i18n/`, loaded
by the small `public/i18n.js` on demand. **To add a language**:

1. Copy `public/i18n/en.json` to `public/i18n/<code>.json` (a code like `it`, or `pt-PT`) and
   translate every value — technical, sober tone; keep every `{placeholder}` exactly as in the
   English file; a key that needs a plural keeps the `{ "one": "…", "other": "…" }` shape
   (a language without grammatical plural, like Japanese here, may give one plain string instead).
   Set `_meta.name` (English name) and `_meta.autonym` (the language's own name for itself, shown
   in the language picker).
2. Add the code to `SUPPORTED_LANGS` in `public/i18n.js`, to `SETTINGS.language.values` in
   `lib/view.js`, to `I18N_LANGS` in `server.js`, and as an `<option>` in the Language `<select>`
   of `public/index.html`.
3. Add the same code to `LANGS` at the top of `test/i18n.test.js`, then `npm test` — it checks
   that the new file has exactly the same keys as `en.json` (none missing, none extra) and the
   same `{placeholders}`, and that the server actually serves it.

<a id="control-panel"></a>
## 🎚️ Control panel

**Settings → Display → Tools → Night Shift** opens the control panel on its own page, **`/panel`** (same access rule as
the memory page). It answers four questions in order: is everything fine, what did memglow do
while nobody was using the memory, what does it need from you, and what does it save.

- **First screen** — one sentence ("memglow tidied 9 things in your memory this week", "memglow
  stopped at 02:14. Its AI key was refused.", "Maintenance is not set up yet.") with a verdict
  (*All good* / *Needs you* / *Not set up yet*), the week's tally per worker and the last 24 hours
  as a strip with the night hours shaded. Three cards under it: tokens saved over 7 days, the
  state of the workers, the AI provider.
- **Maintenance** — needs `MEMGLOW_MEMORY_URL` pointing at a [memglow memory server](memory-server.md#memory-server).
  While it is not set up (or the server does not answer), a three-step card says what is done and
  what to change next: connect the server, turn the workers on, choose their AI. *Needs your eye*
  comes first: what waits for your decision, each with its rule in plain words (the code R1–R7 or
  D1 beside it), what to do, and **Copy for your assistant** (a ready request to paste); what
  memglow fixes by itself on its next pass is folded underneath, apart.
  *Who worked when*: one lane per worker (auto-split, structure guardian, auto-archive) over 7
  days, a dot per action, a crossed red ring for an error. *This week*: the weekly report as a
  ledger with one bar per day, structure fixes named rule by rule. One card per worker:
  running / paused / off, its AI, last and next pass, queue, last events, and its error in plain
  words.
- **Token savings** — the 7-day total, one bar per day over 30 days, a ranking per lever and per
  AI tool, and the **measured cost of a session start** (the average `memory_core` answer plus the
  average `tools/list` answer the proxy served).
- **AI provider** — the provider the workers use, with its state: key set, key refused ("stopped
  at HH:MM, nothing in your memory was changed" — the whole page reacts, with a banner under the
  top bar), no key, or no provider (nothing red: the memory is not at risk). The key is never
  shown. The provider itself is set on the memory server (`MEMGLOW_AI_PROVIDER`, …), not here; the
  on-demand assistant keeps its own **AI settings** on the memory page, one click away.
- **Settings** — every proxy lever (see [MCP proxy](integrations.md#mcp-proxy)) as a switch that saves at once,
  with a badge for where its value comes from: *Default*, *Changed here* (with "Reset to
  default"), *From memglow.config.json*, or *Locked by MEMGLOW_…* (an environment variable always
  wins; the switch is disabled). Day-one levers first, the rest under "Advanced levers". **A lever
  change needs the MCP proxy restarted** — it reads its levers once, at start. The schedule card
  holds the five tuning fields (scan interval, archive-after days, index-trim line length, the
  index's own "too large" threshold, sessions/day) and **Run now**; same priority as everywhere
  else: environment variable > this page > `memglow.config.json` > default. The **danger zone**
  (reset every lever changed here, forget an AI key saved from the browser) confirms inside its
  own row, never with a browser dialog.

Light and dark themes (system by default, switchable, remembered in the browser), a phone layout,
8 languages, reduced motion honoured. The page makes no outside request: its one display typeface
(Bricolage Grotesque, OFL-1.1) is shipped in `public/vendor/fonts/`.

Behind it, two additive read-only answers: the memory server's `GET /api/maintenance/events` (the
last 7 days of each worker's event log, the weekly counts per day, each worker's last and next
scan — same token as `GET /api/maintenance`, whose own shape is unchanged; the viewer relays it at
its own `GET /api/maintenance/events`), and `savingsByDay` in the viewer's `GET /api/cost`.

The panel never shows (not even as a field to type into) the memory server's own `--token`,
`--read-write`, `--allow-origin`, `--on-write`, `--file-mode` or `--no-fsync`, any API key or
subscription token, the tool-name mappings (`readTools`/`searchTools`/`writeTools`/
`unsupportedTools`), or a disk path. Saved settings live in the same `setup.json` as every other
page here (`<dataDir>/setup.json`'s `proxy` and `tuning` sections), through the same CSRF-protected,
rate-limited route.
