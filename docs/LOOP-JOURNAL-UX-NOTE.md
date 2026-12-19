# UX loop — the note (reading experience) — journal

Area **note** of the "Souffle" redesign (`docs/DESIGN-DIRECTION.md`, § 9). Files: `public/note.js`,
`public/note.css`, `test/ux-note.test.js`, and the `note.*` keys of `public/i18n/*.json` (after
`panel.incoming`, as the split says). Nothing frozen was edited.

## Instrument

`<scratch>/tmp/design/ux-note/`: `serve.sh` (port 4882, a private copy of the real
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
| Text | a `<pre>`: `## The household`, `**the owner**`, `[[user-owner-profile]]` shown raw |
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
