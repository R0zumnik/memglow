# Design direction — "Souffle"

The redesign of memglow's viewer (`memglow serve`: `server.js` + `public/`), branch
`feat/ux-redesign`, from `release/0.7.7`. Six rounds polished details
(`LOOP-JOURNAL-VISUAL.md`, `LOOP-JOURNAL-MOBILE.md`, `LOOP-JOURNAL-UX.md`); the owner still saw
the same page. This document is the change of direction: what was wrong, what the viewer
becomes, the foundation that is already in the branch, and how the rest is split in five areas
that can be built at the same time.

Owner's rule, unchanged: **no stars, no starfield, anywhere.**

---

## 1. The audit — why it felt static, dense and technical

Walked on `release/0.7.7` at 1440 × 900, 1280 × 800 and 390 × 844, as a first visitor and as the
owner, on a copy of the real knowledge base (543 notes, 874 links). Pictures:
`~/.claude/jobs/02575a2b/tmp/design/ux-redesign/phase1/base/`.

| What one sees | Why it is a problem |
|---|---|
| A page of tiles: title, a sentence, the graph in a rounded box, "Live activity" in a box, "Memory cost" in a box… **17 116 px** tall at 1440, 7 536 px on a phone. | The memory is one tile among five. It reads as an admin dashboard, and a dashboard is something one checks, not something alive. |
| The graph box is 650 px of a 900 px screen, with a frame, inside a 1400 px column. | The one beautiful thing is kept small and behind glass. |
| "Live activity" is one grey log line under the graph (`06:08:04 PM ● Write · Tech · … · Claude Code`). On a phone it is under the fold. | The product's promise — *watch your assistants write* — is the least visible thing on the page. When nothing happens, nothing says so either: "Waiting for a read, a search or a write…". |
| Nothing says what changed today. The only "what happened" is on another page (the panel), and it is about maintenance. | The owner's first question every morning has no answer on the first screen. |
| A note opens as a 380 px card: system font 15 px, the body in a `<pre>` at 13 px on a darker well, `## Heading` as bold text. | Notes are the content. They are shown as a tooltip. |
| One typeface (the system's), one weight scale, on every element. The panel has a display face; the viewer does not. | No voice. Counters, titles, body and labels differ by size only. |
| Every surface is the same green-black (`#06140F`, `#0B1A17`, `#12241F`), every accent the same neon green. Theme colours exist only as dots. | Monochrome and "terminal". The five themes — the owner's own map of his life — colour nothing but 8 px dots. |
| Dark only. The stage has a "Light" background preset; the page around it stays dark. | No day. The panel follows the system theme, the viewer does not: two products. |
| Motion exists only inside the canvas. Panels appear, lists replace themselves, numbers jump. | The chrome is dead even when the graph is alive. |
| Controls: "Settings ▾" opens 25 sliders; the legend, the search field and Settings are stacked on the scene's top left. | The first thing under the counters is a machine room. |
| Phone: title, then a five-line paragraph, then the graph from y = 205; activity under the fold. | A third of the first screen is an explanation. |

What already works and is kept: the graph itself (framing, names, glow, the rings and comets of an
activity), the phone's bottom sheets and 44 px controls, the panel's first card, the words (eight
languages, "tu" in French), and every measured floor of the six rounds.

---

## 2. The concept

**Souffle** — *breath*. The memory is a living thing at rest: it breathes slowly when nobody
touches it, it stirs when an assistant reads or writes, and it tells you, in a sentence, what
happened since you last looked. The page is no longer a dashboard that contains a graph: **the
first screen is the memory**, edge to edge, with a dock beside it that answers "what changed?".
Two materials — **paper** by day, **ink** by night — and one light, memglow's green, kept for
what is alive.

## 3. Principles

1. **The memory is the page.** The stage fills the first screen. Everything else is a layer on
   it (bar, dock, a note's page, sheets) or lies under it, one scroll away.
2. **Say it in a sentence before showing a number.** "At rest · last change 20 minutes ago."
   "Claude Code is writing *Trip to Japan*." "3 notes changed." Figures come second.
3. **Calm by default, alive on events.** At rest exactly one thing moves in the chrome (the
   brand's dot breathes, 7 s). An event is a short, local movement that ends: a beat, a line that
   enters, a ring on the scene. Nothing loops for attention.
4. **A note is a page.** Reading uses a reading face, a 66-character measure and real headings.
5. **Colour means something.** Green = alive / the accent. A theme's colour = that theme,
   everywhere it appears (dot, eyebrow, hover tint, the top edge of its note). Blue / amber /
   coral = read / search / write. Nothing else is coloured.
6. **Day and night are equal.** Every component is designed in paper and in ink, AA in both.
7. **Every state keeps its floors**: no console error, no horizontal overflow, WCAG AA on DOM
   text, 44 px targets on a phone, a still version under reduced motion, no stars.
8. **Additive over the six rounds.** `app.css` and its tests stay; the new sheets load after it.

---

## 4. Key screens and states

### 4.1 Desktop, at rest (≥ 1100 px)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ● Memory │ At rest · last change 20 minutes ago            (☼)  ( ☾ Panel )   │ 56 px bar, glass
├──────────────────────────────────────────────────────┬───────────────────────┤
│ 543 notes · 874 links                                │ Last 24 hours         │
│ ● Family ● Work ● Home ● Tech ● Archive              │ 9 notes changed       │
│ [ Find a note…        ]                              │ ● The family     13 m │
│                                                      │ ● Heating        3 h  │
│                 the graph, edge to edge              │ ● Backlog UI     17 h │
│                 100dvh − 56 px                       │ + 1 more.             │
│                                                      │                       │
│                                                      │ LIVE ACTIVITY         │
│ ┌ sheets (set-up, themes) ┐                          │ 18:20 ● Write · Tech… │
│ └ lower left, over scene  ┘   drag · scroll · click  │ ─────────────────     │
│                                                      │ Every dot is a note…  │
└──────────────────────────────────────────────────────┴───────────────────────┘
   under the first screen: Memory cost · Assistant (a 1180 px column on --mg-bg-2)
```

### 4.2 Desktop, an assistant writes

```
│ ● Memory │ ● Claude Code is writing Trip to Japan                             │  the dot beats once,
├──────────────────────────────────────────────────────┬───────────────────────┤  the sentence enters
│                    ◎ ← ring + name on the scene      │ Last 24 hours         │
│                                                      │ 10 notes changed      │  the row enters at the
│                                                      │ ● Trip to Japan  now  │  top (FLIP), flashes once
```
After 6 s the bar goes back to "At rest · last change just now".

### 4.3 Desktop, a note open

```
├───────────────────────────┬──────────────────────────┬───────────────────────┤
│                           │▔▔▔▔▔▔ theme colour ▔▔▔▔▔▔│ Last 24 hours         │
│   the graph steps back,   │ ● FAMILY         (Close) │ …                     │
│   the note's own threads  │ The family               │                       │
│   stay lit                │ Who we are: the …        │                       │
│                           │ Written 70 days ago · …  │                       │
│                           │ (Alex)    (Sam)     …    │                       │
│                           │ ─────────────────────    │                       │
│                           │ The text, reading serif, │                       │
│                           │ 17 px / 1.68, 34 rem     │                       │
└───────────────────────────┴──────────────────────────┴───────────────────────┘
```
The page slides in from the stage's right edge (420 ms). Target for the note area: the dock
gives way while reading and the camera keeps the open note in the free part of the scene.

### 4.4 Phone (≤ 640 px)

```
┌──────────────────────────┐   ┌──────────────────────────┐
│ ● Memory │ At rest · (☼)(☾)│   │        (graph strip)     │
├──────────────────────────┤   ├──────────────────────────┤
│ 543 notes · 874 links    │   │▔▔▔▔ theme colour ▔▔▔▔▔▔▔▔│
│                          │   │ ● FAMILY                 │
│        the graph         │   │ The family               │
│     100dvh − 56 − 88     │   │ Who we are: …            │
│                          │   │ text, 17 px serif        │
│ (Themes) (🔍) (⚙)         │   │                          │
├──────────────────────────┤   │                          │
│ Last 24 hours     ← peek │   │                  (Close) │
└──────────────────────────┘   └──────────────────────────┘
   the dock is a card that          the reading sheet (kept
   overlaps the stage's foot        from the mobile rounds)
```
Target for the phone area: the dock becomes a real bottom sheet with two stops (peek / open), and
a thumb bar replaces the three floating buttons.

### 4.5 First run

The set-up, "AI settings" and "What are your big themes?" are **sheets on the stage's lower left
corner** at ≥ 1100 px (520 px wide, own scroll): a new instance opens on its memory *and* its
first step. Under 1100 px they stay in the flow above the stage, as before.

### 4.6 Night Shift (`/panel`)

Same tokens: paper/ink neutrals, the accent, radii, faces. The night's indigo, the three workers'
colours and the deep first card remain its own. Target for the panel area: the night told as a
story (a timeline of what the workers did, newest first, each line opening its note), the week as
a calm ledger, decisions as cards — see § 9.

---

## 5. Motion language

| What | When | How | Token |
|---|---|---|---|
| Brand dot | always | scale 1 → 1.12 and a halo, ease-in-out, loops | `--mg-d-breath` 7 s |
| Brand dot | an assistant acts | one beat (scale 1.7 → 1) | `--mg-d-4` 900 ms |
| Pulse sentence | activity / back to rest | the new sentence rises 8 px and fades in | `--mg-d-2` 240 ms |
| A row (dock, lists) | first render | enters, 40 ms stagger, 12 rows at most | `--mg-d-2` |
| A row | reordered / inserted | FLIP glide; the new one flashes `--mg-accent-soft` once | `--mg-d-3` / `--mg-d-4` |
| A number | its value changes | counts up, eased out | `--mg-d-4` |
| A note's page | opens | slides 24 px from the right (desktop), from below (phone) | `--mg-d-3` 420 ms |
| A sheet | opens | rises 24 px, fades in | `--mg-d-3` |
| Buttons, chips | hover / press | colour 120 ms; press scales to 0.97 | `--mg-d-1` |
| Theme switch | click | the two materials cross-fade in place (a view transition, never under reduced motion); nothing reloads | browser |
| The scene | activity | rings, comets, names — as built in rounds 1–6 | (app.js) |

Easings: `--mg-e-out` (.2,.8,.2,1) for everything that arrives; `--mg-e-inout` for what breathes;
`--mg-e-spring` (a slight overshoot) reserved for small things under a finger.

**Reduced motion** (`prefers-reduced-motion: reduce`): the four duration tokens collapse to
0.01 ms and the breath to 0 s in `tokens.css`; `shell.css` removes every animation class;
`memglow.motion.play/stagger/flip/countTo` do the change at once. A state must be *complete*
without its animation (lesson 6 of visual round 5: under reduced motion nothing redraws by
itself). No parallax, no auto-scrolling, nothing that follows the pointer.

Rules: an animation never delays an action; nothing moves for more than 900 ms except the breath;
never more than one looping animation in view; a movement starts where its cause is.

---

## 6. Design tokens (`public/tokens.css`)

Values only — no element is styled there. Loaded first by the viewer and the panel.

**Colour — paper (light) / ink (dark)**

| Token | Paper | Ink | Use |
|---|---|---|---|
| `--mg-bg` / `--mg-bg-2` | `#F4F0E8` / `#ECE7DC` | `#0A0D12` / `#0D1118` | the page / what lies under the first screen |
| `--mg-surface` `-2` `-3` | `#FFFDF9` `#F8F4EC` `#EFEAE0` | `#121722` `#181E2B` `#1F2736` | cards, raised parts, wells |
| `--mg-glass` / `--mg-scrim` | paper 90 % / ink 38 % | ink 90 % / black 60 % | the bar; behind a sheet |
| `--mg-line` / `--mg-line-2` | `#E2DBCD` / `#C9BFAB` | `#252E3F` / `#3A4660` | hairlines / control borders |
| `--mg-ink` `-2` `-3` | `#1C1B18` `#48453E` `#68645B` | `#F1EDE4` `#BDB9B0` `#94918B` | text, secondary, tertiary (all ≥ 4.5:1 on every surface) |
| `--mg-accent` / `-ink` / `-soft` / `--mg-on-accent` | `#0B7A55` `#086346` `#D9F0E4` `#FFFFFF` | `#3BE8A0` `#5CF0B4` `#10342A` `#04140E` | alive; links; tinted ground; text on the accent |
| `--mg-act-read` / `-search` / `-write` | `#1F62B8` `#7F5200` `#B03A08` | `#7DB4F5` `#F0B050` `#FF8E6B` | what an assistant does |
| `--mg-ok` `--mg-warn` `--mg-crit` (+ `-soft`) | | | states (`--mg-ok-soft`: the ground of an added line) |
| `--mg-focus` | `#1F6FD0` | `#8DBBF5` | focus ring, 2 px, 2 px offset |

**Per-theme colour.** The owner's themes keep their configured colour. The server writes
`.th--<id>{--th:<colour>}`; any element with a `th--<id>` class gets `--th` (raw, for dots and
edges), `--th-ink` (readable as text: mixed with 58 % ink on paper, raw on ink), `--th-soft`
(16–18 % on the surface, for hover and tinted grounds), `--th-wash` (11 %, `--mg-th-wash-mix`: a
ground on which the tertiary ink and every theme's own ink stay AA) and `--th-line` (borders).

**Type.** Display: *Bricolage Grotesque* (self-hosted, already shipped for the panel) — titles,
big figures, the brand. Body: the system interface face. Reading: the device's serif
(`--mg-f-read`: Iowan Old Style / New York / Charter / Georgia…) for a note's text and
description. Mono: `--mg-f-mono` for code only.
Scale `--mg-t-2xs…4xl`: 12 · 13 · 15 · 17 · 20 · 24 · 32 · 44 · 64 px; nothing under 12.
Line heights: 1.12 (display), 1.3, 1.5 (body), 1.68 (reading). Caps labels: 12 px, 600, +0.08 em.

**Space** `--mg-s-1…8`: 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64. **Radius** `--mg-r-sm/md/lg/pill`:
8 · 14 · 22 · 999. **Elevation** `--mg-e-1/2/3`: resting card, floating control, sheet/page (a
warm soft shadow on paper; an inner top light and a deep shadow on ink). **Layout**:
`--mg-bar-h` 56 px, `--mg-dock-w` 348 px, `--mg-read-w` 34 rem, `--mg-note-w` 37 rem (a note's
page), `--mg-tap` 44 px, z-levels
`--mg-z-stage/chrome/sheet/banner`. **Motion**: § 5.

`shell.css` re-points the old `--bn-*` tokens of `app.css` at these, so every existing tile and
control changed material without one of its rules being edited.

---

## 7. Components

| Component | Where | State today |
|---|---|---|
| Top bar (brand + breathing dot, pulse sentence, theme toggle, panel door) | `shell.css`, `index.html` | built |
| Dock (container, "about" line) | `shell.css` | built |
| "Last 24 hours" (sentence, rows with theme dot / name / age, "+ n more") | `live.js`, `live.css` | built (first version) |
| Live journal in the dock | `app.js` fills, `live.css` styles | restyled |
| Live layer over the scene (`#mg-live`: toasts, a day ribbon) | `live.js` | mount only |
| Stage HUD (counters, legend, search, Settings) | `app.css`, `app.js` | as 0.7.7 — stage area |
| Note page (eyebrow, title, description, meta, linked notes, text) | `note.css`, `note.js` | restyled; rendering still `app.js` |
| Sheets (set-up, AI settings, themes) | `shell.css` places, `app.css` styles | placed |
| Tiles under the first screen (Memory cost, Assistant) | `shell.css` re-skins | re-skinned by tokens |
| Buttons (`.bn-btn`, primary `.mg-zones__save`, `.mg-iconbtn`), labels, titles | `shell.css` | built |
| Phone: dock card, 44 px bar | `phone.css` | first version |
| Phone mount (`#mg-phone`: thumb bar / bottom sheet) | `phone.js` | mount only |
| Settings drawer (`#mg-hub`: groups and folders, AI, display) | `hub.js`, `hub.css` | tokens only |
| Night Shift panel | `panel.css`, `control.js` | tokens mapped |
| Error banner | `app.css` | as 0.7.7 |

---

## 8. The bus (`public/core.js`)

The areas never call each other's files. They talk through `window.memglow`:

```js
memglow.on(name, fn, replay?)   // → off(); replay = also get the last event already sent
memglow.emit(name, detail)
memglow.last(name)
memglow.stage                   // set by app.js before "graph:ready" (null until then):
  .open(id, aim = true, diffId?)  .close()  .node(id)  .nodes()
  .themeOf(node)  .themeName(themeId)  .themeColor(themeId)  .background()  .reduced
  .search()                       // the command palette (wide) or the folded field (phone), focused
  .settings(open = true)          // opens Settings; settings(false) closes them
  .recenter()                     // the whole memory in view again
  .screen(id) → { x, y, free } | null     // a note's place on the stage, CSS px from its top left;
                                          // free = the width a note's page leaves uncovered
  .locate(id) → { x, y, visible } | null  // the same place, and whether one can see it
memglow.motion  .reduced()  .ms("--mg-d-3")  .play(el, "mg-enter")  .stagger(parent)
                .countTo(el, n, format)  .flip(els, change)
memglow.hub     .open(section?)  .close()  .section()   // the Settings drawer (hub.js):
                                // "groups" | "ai" | "display" ("assistant", the former name, opens "ai")
memglow.theme   .get()  .set("light" | "dark")  .toggle()
memglow.t(key, params, enFallback)    memglow.ago(then, now) → { key, n }
```

| Event | Sent by | Detail |
|---|---|---|
| `graph:ready` | app.js, at each (re)load of the graph | `{ notes, links }` |
| `note:open` | app.js, once the card is filled | `{ note, theme, themeName, showBody }` — `note` is `/api/note/<id>`'s answer (label, description, mtime, tokens, outgoing, incoming, body) |
| `note:close` | app.js | `{}` |
| `activity` | app.js, per live event (and per replayed one, `past: true`) | `{ type: read|search|write, ids, t, source, who, machine, channel, theme, label, past, diff }` |
| `change` | app.js, a note added / changed / removed on disk | `{ type, id, node }` |
| `stream` | app.js | `{ open, closed? }` — the live connection |
| `hub` | hub.js, each time the Settings drawer opens or closes (it is the only Settings: the gear, `stage.settings()` and the phone's tab all open it) | `{ open, section? }` |
| `stage:settings` | app.js, once its controls hold the saved view (it sets them without DOM events) | `{}` |
| `stage:background` | app.js, the Background setting | `{ mode, light }` |
| `theme` | core.js, once `<html data-theme>` is set — the stage re-derives its colours in the same call | `{ theme, live: true }` |

Body classes kept by core.js / phone.js: `mg-ready` (graph in), `mg-note-open`, `mg-phone`.
Class on `<html>`: `data-theme="light|dark"` (always resolved on the viewer by `boot.js`).
One CSS hook set by the stage on `.mem-stage`: `--stage-page-w`, the width of the stage an open
note's page covers (0 px without one) — the palette and the live toast keep clear of it.

An area that needs something new from another area **adds an event or a `memglow.stage`
method in the owner's file through that owner** — it does not reach into the DOM of another area.

---

## 9. Implementation split — five areas, one owner per file

The foundation is in the branch (§ 10). Each area below is independent: it edits **only its own
files**. Shared files are frozen; the few shared edits have a fixed place.

**Frozen (foundation — ask the integrator):** `public/tokens.css`, `public/shell.css`,
`public/core.js`, `public/boot.js`, `public/index.html`, `server.js`, `test/shell.test.js`,
this document. An area that needs a token adds a local custom property in its own sheet,
prefixed (`--note-…`, `--live-…`) and reports it.

**Shared, with a fixed place per area (so merges never touch the same lines):**
- `public/i18n/*.json` (eight files, same keys — `test/i18n.test.js`): each area uses its own key
  prefix and inserts its keys **directly after its anchor key**:
  stage → prefix `stage.`, after `"stage.hint"` · note → `note.`, after `"panel.incoming"` ·
  live → `live.`, after `"shell.justNow"` · phone → `phone.`, after `"settings.close"` ·
  panel → `panel.` / `control.`, after the last existing `panel.` key.
- Tests: each area writes `test/ux-<area>.test.js`. An existing test is edited only by the owner
  of the file it pins (`app.test.js`, `mobile.test.js`' `app.css` assertions → stage;
  `i18n.test.js`' control.js part, `night-shift.test.js` → panel).
- DOM: an area builds its own elements from its script inside its mount; it does not edit
  `index.html`.

| Area | Owns (and nobody else edits) | Mounts / hooks |
|---|---|---|
| **stage** | `public/app.js`, `public/app.css`, `public/zones.js`, `public/setup.js`, `public/cost.js`, `public/assistant.js`, `public/assistant.html`, `test/app.test.js`, `test/mobile.test.js`, `test/page-smoke.test.js` | `.mem-stage` (HUD, canvas, Settings), `.mg-sheets`, `.mg-below`; sends every bus event |
| **note** | `public/note.js`, `public/note.css`, `test/ux-note.test.js` | `#mem-panneau` and its children; listens to `note:open` / `note:close` |
| **panel** | `public/panel.html`, `public/panel.css`, `public/control.js`, `public/panel-boot.js`, `test/night-shift.test.js`, `test/ux-panel.test.js` | the whole `/panel` page |
| **phone** | `public/phone.js`, `public/phone.css`, `test/ux-phone.test.js` | `#mg-phone`, body class `mg-phone`; everything inside the COMPACT query, by override |
| **live** | `public/live.js`, `public/live.css`, `test/ux-live.test.js` | `#mg-today`, `#mg-pulse`, `.mg-brand__dot`, `#mg-live`, the look of `.mg-dock .mem-journal` |

### stage — the graph and the home layout

**Goals.** The first screen is a composed picture, not a canvas with controls on it. (1) The HUD
becomes quiet chrome in the new material: counters in the display face that count up; the legend
as theme chips that use `--th`; search as one field with results in a list on every width (a
command palette, `/` or `⌘K`); "Settings" behind one icon, its 25 controls grouped and folded.
(2) The scene matches the material: an ink preset for the dark theme (the page's `--mg-bg`, not
green-black) and a paper preset for the light one; colours re-derived live so a theme switch
needs no reload. (3) The camera frames the graph in the free part of the scene when the note's
page is open (view offset), and the open note stays visible. (4) A resting breath in the scene
(a slow, small drift or glow modulation — no particles, no stars). (5) The tiles under the first
screen (Memory cost, Assistant) get the new type and spacing.

**Acceptance.** At rest at 1440 and 1280: nothing of the HUD overlaps a sub-theme name; the
search opens with `/`, lists matches, Enter opens the first; a theme switch does not reload the
page; with a note open, the note's bubble is inside the visible part of the scene.

**Checks.** No console error; draw calls per frame within +10 % of the baseline (idle / pan);
0 horizontal overflow at 1440 / 1280 / 390; contrast AA on the HUD in both themes on the four
backgrounds; `node --test test/app.test.js test/mobile.test.js test/page-smoke.test.js
test/page-bundle.test.js`; the open note's screen position x < stage width − page width.

### note — the reading experience

**Goals.** A note reads like a page of a well-made book. (1) Render the Markdown for real
(headings, lists, emphasis, code, quotes, tables, `[[wiki links]]` as links that open the note) —
built with DOM nodes, never `innerHTML` of note content. (2) A header that says where one is:
theme eyebrow, hub ▸ part breadcrumb, "written 3 days ago" in words, cost as a quiet figure.
(3) Linked notes as a readable list grouped by direction (or hub / parts), not 47 chips.
(4) Moving between notes glides (the page cross-fades, the scroll resets, focus goes to the
title); the last notes read are one click away. (5) What changed: when the note was opened from
a write, the diff is a first-class view, added lines tinted.

**Acceptance.** On "The family" at 1440: the first line of text is in the first screen; the
measure is 60–75 characters; a `[[link]]` opens its note; Escape and the back button close;
focus moves to the title on open and back to where it was on close.

**Checks.** No note content reaches `innerHTML` (test with a note holding `<img onerror>`);
body text ≥ 17 px desktop / 16 px phone, line-height ≥ 1.6; contrast AA in both themes; every
control ≥ 44 px on a phone; 0 overflow at 390 with a long unbroken path in the note; still under
reduced motion; `test/ux-note.test.js`.

### panel — Night Shift

**Goals.** The panel tells last night as a story and reads as the same product. (1) First
screen: one sentence ("Last night memglow split 1 note, fixed 3 links and archived nothing"), then
a timeline of events, newest first, each opening its note in the viewer. (2) The week as a calm
ledger with small bars — no dense table. (3) "Needs your eye" as decision cards (what, why, the
two or three actions). (4) Settings folded behind sections; technical words explained in place.
(5) The same top bar language as the viewer (brand dot, door back to the memory, theme choice
shared — it already is: `memglow.panel.theme`).

**Acceptance.** With the canned week (`paneldata.js`): the first screen at 1280 × 900 and
390 × 844 shows the sentence and at least three events; every event names its note and links to
`/?note=<id>`; no English sentence in the French panel.

**Checks.** No console error; contrast AA light and dark; 0 overflow at 1280 / 768 / 390; every
control ≥ 44 px at 390; page height at 390 ≤ the baseline's 11 525 px; `test/i18n.test.js`,
`test/night-shift.test.js`, `test/ux-text.test.js`.

### phone — the phone

**Goals.** One hand, one thumb. (1) The dock becomes a bottom sheet with two stops — a 88 px
peek that says the sentence of the day, and open — dragged or tapped. (2) A thumb bar at the
bottom (Memory · Today · Search · Night Shift · Settings) replaces the three floating buttons;
the top bar keeps the brand and the pulse. (3) The note's reading sheet takes the new page look,
with a grab handle and swipe-down to close. (4) Safe areas, landscape, the keyboard over search.
(5) Each transition under 300 ms on a mid-range phone.

**Acceptance.** At 390 × 844: the graph fills the first screen down to the peek; one tap reaches
each of the five destinations; the back gesture closes what was opened last (kept from mobile
round 1); nothing sits under the home indicator.

**Checks.** Every control ≥ 44 × 44 px (the harness's `smallTaps` = 0 in every state: rest, dock
open, note, settings); 0 horizontal overflow at 390 and 360; contrast AA both themes;
`taps3.js` (the mobile rounds' tap instrument) still passes; no console error; reduced motion
still; `test/mobile.test.js` untouched and green.

### live — real-time activity, the "alive" layer

**Goals.** One can *see* the assistants. (1) The pulse sentence says who does what, with the
assistant's name, and falls back to rest by itself. (2) "Last 24 hours" becomes the day's story:
grouped by theme or by hour, writes distinguished from file changes, a small 24-hour ribbon
(one tick per change, coloured by theme) — and "since your last visit" (a marker kept locally).
(3) An event enters the dock with FLIP and a single flash; counters count. (4) On the scene's
live layer (`#mg-live`): a short toast near the bar naming the note being written, click = open.
(5) Night Shift's last night in one line in the dock, with the door to the panel.
(6) An empty state that is calm and beautiful, never "Waiting…".

**Acceptance.** Posting a `write` to `/api/activity`: within 1 s the bar names the assistant and
the note, the dot beats, the row appears on top of "Last 24 hours"; 6 s later the bar is back at
rest; under reduced motion the same texts appear with no movement; with no change in 24 h the
dock says so in one sentence.

**Checks.** At most one looping animation in view at rest; no layout shift of the stage when an
event arrives (stage box unchanged before / after); no console error; contrast AA both themes;
rows ≥ 44 px on a phone; `aria-live` polite and not chatty (one announcement per event, none for
replayed history); `test/ux-live.test.js`.

---

## 10. The foundation (in the branch)

- `public/tokens.css` — § 6, shared by the viewer and the panel.
- `public/boot.js` — resolves light / dark before the first paint. One choice for both pages
  (`memglow.panel.theme`); without a choice, a saved "Light" stage means paper, else the system.
- `public/shell.css` — the bar, the grid (stage + dock at ≥ 1100 px, one column below), the
  sheets, the shared pieces, the motion classes, `--bn-*` re-pointed.
- `public/core.js` — § 8.
- `public/app.js` — speaks on the bus; the stage's background follows the page theme (paper →
  "Light", ink → never "Light") without changing the saved setting. Nothing else changed.
- `public/live.js` / `live.css`, `note.js` / `note.css`, `phone.js` / `phone.css` — a first
  version of each area, small on purpose.
- `public/panel.css` — the panel's neutrals, accent, states, radii and faces read the tokens.
- `server.js` — serves the new files; writes `.th--<id>{--th}` for each theme.
- `test/shell.test.js` — the tokens' contrast (every ink on every surface, both themes), the load
  order, the bus, the helpers, reduced motion, the eight languages, no stars.

Known limits of the foundation, each one a goal of an area above: a theme switch reloads the
page (stage); the HUD on the scene is still 0.7.7's (stage); the note's text is still the `<pre>`
of 0.7.7 in a new face (note); the open note can sit behind its own page (stage + note); the
phone's dock is a card in the flow, not a sheet (phone); the dock is quiet when nothing happened
(live).

## 11. Working rules for the areas

- Harness: `~/.claude/jobs/02575a2b/tmp/design/ux-redesign/` — `serve.sh start|stop` (port 4871,
  served straight from the worktree, stopped by PID), `shoot.js <out> <scenarios>` (screenshots
  and an audit per state: console errors, overflow, contrast, small targets). One browser at a
  time: the machine renders WebGL in software, a pass costs minutes. Each area takes its own
  port (4872–4876) by copying `serve.sh`.
- Wait for the thing, not for a time; look at the picture before the log; visit both themes,
  the phone and reduced motion before closing a change (lessons of the six journals).
- French says "tu". Product names are never translated. Eight languages or none.
- Never kill by name; never push or deploy; no stars.

## 12. Integration (0.7.8)

The five areas were merged and walked as one product. What changed in the shared files, and why:

- **`core.js`** — `memglow.theme.set` switches in place (attribute, browser bar, button, then the
  `theme` event inside a view transition); `app.js` no longer replaces the method, it listens.
  The `.mg-leaving` fade of `shell.css` is gone with the reload.
- **`app.js`** — the camera's view offset is measured from what the note's page really covers of
  the stage (`pageSurScene`: at ≥ 1100 px the page is fixed on the window's right edge, over the
  dock first); `memglow.stage` gained `search`, `settings`, `recenter`, `locate`.
- **`shell.css`** — while a note is read on a wide screen the dock, which lies under the page, is
  taken out of the tab order and the accessibility tree; events still reach the reader through
  the bar's sentence and the toast at the foot of the free scene. On a phone the bar's sentence
  takes two lines instead of being cut.
- **`tokens.css`** — `--mg-ok-soft`, `--mg-note-w`, `--mg-th-wash-mix` / `--th-wash`.
- **`server.js` / `lib/memory.js`** — `GET /api/note/<id>` sends `part_of` (the declared hub, when it
  names a note that exists); a description written over several lines is read whole;
  `GET /api/titles` (`{ notes: [{ id, label, theme }] }`, same guard as the graph) is what the panel
  asks instead of the whole graph.
