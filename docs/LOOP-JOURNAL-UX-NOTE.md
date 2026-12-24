# UX loop — the note (reading experience) — journal

Area **note** of the "Souffle" redesign (`docs/DESIGN-DIRECTION.md`, § 9). Files: `public/note.js`,
`public/note.css`, `test/ux-note.test.js`, and the `note.*` keys of `public/i18n/*.json` (after
`panel.incoming`, as the split says). Nothing frozen was edited.

## Instrument

`~/.claude/jobs/02575a2b/tmp/design/ux-note/`: `serve.sh` (port 4882, a private copy of the real
knowledge base, 544 notes), `shoot.js` (opens notes through `memglow.stage.open`, audits the card:
overflow, contrast of every text node, small targets, body size, line height, characters per line,
where the first line of text sits, focus, an XSS flag), `extra.js` (the walk: wiki link → note →
way back → browser back → Escape → a file rewritten while the note is open).
A fixture note (`zz-reading-fixture`, only in the private copy) holds every Markdown shape, French
text, a 150-character path and thirty hostile inputs (`<img onerror>`, `javascript:` links…).

Measurement notes:
- The machine draws WebGL in software and is shared: a picture with the scene animating costs
  2–4 minutes and often times out. **Under reduced motion the scene is drawn once**: the same
  picture costs seconds. All scenarios but one run reduced.
- The headless browser has Liberation fonts only. A `fonts.conf` maps `serif` to Liberation Serif
  (as narrow as Times): the measure it reports is the upper bound; Georgia / Charter / Iowan are
  wider (≈ 0.47 em a character): 527 px ÷ (17 px × 0.47) ≈ **66 characters**.
- Links inside a sentence are left out of the 44 px count (WCAG 2.5.8 exempts them).

## Baseline (foundation, `d128c62`)

Pictures: `ux-redesign/phase1/final/{d1440,light1280,p390,lightp390}-note.png`, `ux-note/r0-base/`.

| | |
|---|---|
| Text | a `<pre>`: `## The household`, `**Alex**`, `[[user-owner-profile]]` shown raw |
| Links | 8 chips then "+ 28 more." — no direction, no group |
| Where am I | "FAMILY" only; no hub, no way back |
| Width at 1440 | 544 px card inside the stage (500 px left to the graph), the dock beside it |
| First line of text | y = 525 |
| What changed | nothing |
| Close | scrolls away with the text (Escape only) |

## Rounds

### Round 1 — a note is a page — KEPT (`fd6c0dd`)

- **Change.** `note.js` reads the Markdown itself (headings, emphasis, lists and nested lists,
  task lists, `[fact]` labels, quotes, fenced code, tables with alignment, rules, links, bare
  URLs, `[[wiki links]]` with alias) and builds the page with `createElement` / `createTextNode`
  only. Links: `http`, `https`, `mailto` — anything else stays text, as written. An image is a
  link in words, never loaded. A sticky bar (theme · sub-theme › hub › part, the way back, Close,
  a hairline of progress; the title joins it once scrolled past). Header in words ("Written 37
  minutes ago · 4 min read · ≈ 2,066 tokens"), "Related 20 · Mentioned by 16" as jump links,
  "On this page" for long notes. Linked notes at the end, grouped: Part of / Parts / Related /
  Mentioned by / Recently read — rows with the theme's dot, the name, the first words, the age.
  "What changed": the text seen in this session is kept in memory; when the file changes while the
  note is open (bus `change`) the page reads it again without moving, says so, and shows a line
  diff in a second tab. Focus goes to the title on open and back to where it was on close; the
  browser's back button closes; the address names the note (`?note=<id>`).
  At ≥ 1100 px the page is fixed on the window's right edge and **the dock gives way** (§ 4.3):
  the scene keeps 848 px at 1440 instead of 500.
- **Measured (1440, ink).** Card 592 px; body 17 px / 1.68; measure 527 px (73 characters in
  Liberation Serif, ≈ 66 in a device serif); first line of text y = 458 (was 525); 0 overflow;
  0 contrast failure; focus on the title; `window.__xss` = 0 on the hostile fixture.
- **Lesson.** The tokens' `--th-soft` (16–18 %) is fine under primary ink but leaves the tertiary
  ink at 4.0:1 and the Archive colour at 4.45:1 on ink — computed before any picture showed it.
  A local 11 % wash (`--note-wash`) keeps every pair above 4.5:1.

### Round 2 — tinted grounds, numbers, quieter links; the four screens and the walk — KEPT (`6b02ef4`)

- **Change.** `--note-wash` (11 %) for every tinted ground of the page; figures through the page
  language ("2,066"); wiki links lose their bold (a hub's paragraph was a wall of bold green) and
  keep their theme's colour and stroke; the "↗" after an outside link removed (a missing glyph on
  a device without it is worse than no mark); "Part of" shows no count.
- **Measured** (`ux-note/r2/`, audit of the card, both notes — "The family" and the fixture):

| | 1440 ink | 1440 paper | 390 ink |
|---|---|---|---|
| Horizontal overflow (page / card) | 0 / 0 | 0 / 0 | 0 / 0 (150-character path, long identifier) |
| Contrast failures (DOM text, top and one screen down) | 0 | 0 | 0 |
| Body | 17 px / 1.68 | 17 px / 1.68 | 17 px / 1.68 |
| Measure (Liberation Serif; device serif ≈ 0.9 ×) | 73 max, 69 median | 73 / 69 | 54 / 49 |
| First line of text | y = 458 of 900 | 458 | 567 of 844 |
| Controls under 44 px | — (desktop) | — | **0** |
| Console errors | 0 | 0 | 0 |
| `window.__xss` after the hostile fixture | 0 | 0 | 0 |

- **The walk** (same result in the three): focus on the title at open; a `[[link]]` opens "Our
  family", scroll back to 0, the way back appears; the way back returns to the fixture; the
  browser's back button closes and the address is clean again (desktop); focus returns to the
  search field; the file rewritten while open → "This note has just changed. +4 −1", scroll kept
  at 300, "What changed" shows 4 added / 1 removed lines and two folds; Escape closes.
- **Lesson.** Polling a slow instrument costs more than the instrument: with four areas shooting
  at once the machine's load was 12–16 and one scenario took fifteen minutes. One run, all
  scenarios, read once — and the pure checks (parser, XSS, diff, contrast arithmetic) in Node,
  where they cost seconds.

## Left for later / asked of other owners

- **Server** (`server.js`, `lib/memory.js`): `/api/note/<id>` does not send `part_of` (the hub is
  read from the note's first lines or from its name), a folded YAML `description:` is cut at its
  first line ("…personal"), and there is no diff endpoint (`data-diff` is absent, so app.js's own
  `montrerDiff` never runs): "what changed" only knows the versions seen in this session. A
  `GET /api/note/<id>/diff` (or the previous body kept server-side) would make it true across
  sessions and for the dock's "Last 24 hours".
- **Tokens**: `--mg-ok-soft` (an added line's ground) and a lighter theme wash (`--note-wash`,
  11 %) are local to `note.css`.
- **Stage**: at ≥ 1100 px the note's page is `position: fixed` on the window's right edge (592 px,
  over the dock). The camera offset should use the card's real left edge
  (`#mem-panneau.getBoundingClientRect().left`), not a width inside the stage.
- **Phone**: `Close` now lives in the page's sticky bar (`.note-bar`); its fixed place at the
  bottom right (app.css) is unchanged. The sheet has a 3 px edge in the theme's colour.
- Not done: syntax colours in code blocks; word-level marks inside a changed line; footnotes.
