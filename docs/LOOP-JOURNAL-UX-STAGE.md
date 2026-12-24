# UX redesign, area "stage" — journal

The stage area of the 0.8 "Souffle" redesign (`docs/DESIGN-DIRECTION.md`, § 9): the graph and the
home layout. Branch `feat/ux-stage`, from the foundation (`d128c62`). Files touched: `public/app.js`,
`public/app.css`, `public/i18n/*.json` (four `stage.` keys after `stage.hint`), `test/app.test.js`,
`test/ux-stage.test.js` (new). No frozen file was edited.

Instrument: `~/.claude/jobs/02575a2b/tmp/design/ux-stage/` — `serve.sh` (port 4881, a copy of the
real knowledge base, 543 notes / 874 links), `probe.js` through `run.sh` (one walk per state:
rest → "/" → palette → a note → theme switch → Settings → under the first screen; each step is
audited for console errors, horizontal overflow, AA contrast of DOM text, and photographed).
Pictures: `r1/` … in that folder; the "before" pictures are the foundation's (`before/`).
The machine was shared with four other areas (load 9 to 22 on two cores, WebGL in software): one
walk of one state cost 10 to 25 minutes, so the rounds were stacked and read from the same walk.

## What was wrong (the foundation's known limits)

| Seen at 1280 × 800 | Why it is a problem |
|---|---|
| The scene is green-black (`#04120F`, a teal gradient) inside an ink page (`#0A0D12`). | Two materials on one screen: the stage reads as an embedded widget. |
| The sun button fades the page out and reloads it. | A theme is a light switch, not a navigation; the graph, the camera and an open note are lost. |
| Search is a field with the browser's `<datalist>`; the list of matches exists on a phone only. | No keyboard way in, a system pop-up in the middle of the product. |
| "Settings ▾" opens 25 controls in one column. | A machine room under the counters. |
| With a note open, the camera aims at the middle of the stage — under the note's own page. | The note one reads is hidden by its text. |
| Counters, legend, field, button: 0.7.7's, system face, green glass. | The HUD is the one part of the first screen the redesign had not touched. |

## Round 1 — the two materials, on the scene (kept)

`FONDS.profond` / `uni` are the page's ink (`#0A0D12`, a cool gradient `#151D2B → #05070A`);
`FONDS.clair` is the page's paper (`#F4F0E8`). The ids and the saved setting do not change
(`lib/view.js` validates them): "Deep", "Plain" and "Night blue" are inks, "Light" is paper. The
plate and the ink of a name on the scene are cut from the same two materials (`PLAQUE_NOM`,
`ENCRE_NOM`). **Check**: `test/ux-stage.test.js` reads `--mg-bg` of both themes from `tokens.css`
and compares; every dark tint stays under luminance 0.03 (the glow threshold test of `app.test.js`).

## Round 2 — a theme switch without a reload (kept)

Every colour that was picked once from `estClair` is now re-derived by `changerMatiere()`: the
colour map (from `COULEUR_BRUTE`, the colours as configured), threads, rings, comets, the
gradient, the glow — and the bubbles and names are rebuilt by the library, as they already are
for a new note. `core.js` is frozen and its `theme.set` reloads, so the stage takes
`memglow.theme.set` over at start-up: same storage key, same `theme` event (with `live: true`),
the attribute on `<html>`, the browser bar's colour, the button's `aria-pressed`. Where the
browser has view transitions the two materials cross-fade; never under reduced motion.

**Measured** (r1, 1280 dark → light with a note open): a marker set on `window` before the click
is still there after it, `data-theme="light"`, the stage carries `mem-stage--clair`, the saved
Background setting is untouched (`null`), the note stays open, the camera stays.
**A fault found by the walk**: the first version waited two frames inside the transition's
callback; on this renderer that passed Chrome's 4 s limit — one console error ("Transition was
aborted because of timeout in DOM update"). The callback is now synchronous and its three
promises are caught.

## Round 3 — the command palette (kept)

"/" outside a field, ⌘K / Ctrl+K anywhere, or a click in the pill: the same `<form>` rises to the
middle of the free part of the stage. Before a letter: the six notes last written. Then up to
eight matches (`chercherNotes`, unchanged ranking), each with its theme's dot and name; ↑ ↓ move
(wrapping), Enter opens the lit row — an exact name still wins when nothing was moved — Escape
closes the palette and not the note behind it. `role="combobox"`, `aria-activedescendant`. The
`<datalist>` is unplugged on every width. The phone keeps its own search (COMPACT).
**Measured** (r1): "/" opens it, 6 recent rows, "fam" lists 8 rows, Escape closes and leaves the
note panel hidden. **Fault found by the picture**: the palette was positioned against the tools'
row (452 px) instead of the stage — it sat on the left, over the legend. The row now spans the HUD.

## Round 4 — a quiet HUD (kept)

Counters in the display face (24 px, counting up through `memglow.motion.countTo`); the legend
as six chips in the theme's own colour (`th--<id>`, hover in `--th-soft`, a hidden theme is a
dashed, hollow chip — no more strike-through); one search pill with its "/" key; Settings behind
one gear, its card anchored to the HUD's left edge, its four groups folded ("Display" open: 9 of
the 25 controls on first sight), closed by Escape or a click outside. Everything reads tokens: the
block holds one hex value (the index chip's gold).
The HUD is also the heaviest box of the names' declutter (`boitesHud`): a sub-theme or landmark
name is never drawn under the counters, the legend, the pill, the gear or the open card — the
acceptance line "nothing of the HUD overlaps a sub-theme name" holds by construction at every
camera, not only at rest.

## Round 5 — the camera keeps clear of the note's page (kept)

`decalageVue`: when the page covers one side of the stage, the camera takes a view offset of half
the page's width (`camera.setViewOffset`) — nothing moves in the world, a click still lands where
it shows, and what the camera aims at sits in the middle of the free part. It glides with the
page (`--mg-d-3`) and is set at once, with one still pass, under reduced motion. No offset on a
phone or when the page takes more than 72 % of the stage. `memglow.stage.screen(id)` gives a
note's position on the stage to the other areas.
**Measured**: see the table below (note's x against the free width).

## Round 6 — the breath, and the tiles under the first screen (kept)

The glow's strength follows one sine of 7 s (the brand dot's period), ± 10 %: one uniform per
frame, no object, no particle, no star; exactly 1 under reduced motion (`souffleLueur`).
"Memory cost" and the assistant tile: the tile's name is a title in the display face, the figures
are 24 px display numbers under caps labels, block titles get a hairline, 24 px of padding.

## Final pass — measured

One walk per state (`r2/`, `r3/` in the instrument's folder), each step audited.

| State | Console errors | Overflow | AA failures (DOM text) | Theme switch reloads? | Open note's x / free width |
|---|---|---|---|---|---|
| 1440 × 900, ink | 0 | 0 | 0 (after the lit row's theme label went from ink-3, 4.04:1, to ink-2) | no (marker kept) | 316 / 548 |
| 1280 × 800, paper → ink | 0 | 0 | 0 | no | 250 / 500 |
| 1280 × 800, ink, reduced motion | 0 | 0 | 0 | no | 284 / 500 |
| 390 × 844, ink → paper | 0 | 0 | 0 — and 0 target under 44 px in rest, note, switched, Settings | no | (a sheet: no offset) |
| 390 × 844, paper → ink | 0 | 0 | 0 — and 0 target under 44 px in the four states | no | (a sheet: no offset) |

In every state: "/" opens the palette with the 6 notes last written, "fam" lists 8 matches,
Escape closes it and leaves the note panel closed; Settings shows 9 of its controls in 4 groups;
the saved Background setting is not written by a theme switch.
Before the offset the open note sat at the stage's centre (x = 466 of 932 at 1280, under a page
that starts at 500 at best and 432 at worst); it is now in the middle of the free part.

Two faults found by the walks and fixed in them: the view transition timing out on a slow
renderer (round 2), the palette placed against the wrong box (round 3). One found by the still
picture under reduced motion: a sub-theme name touching the legend's lower edge — the HUD's
boxes now carry 8 px of air.

Tests: `test/ux-stage.test.js` (9 tests: the materials against `tokens.css`, the preset per
theme, no reload, the offset, the palette's keys and rows, tokens only in the stage's CSS, the
fold, the breath, the eight languages) and `test/app.test.js` (two pins moved: the plain preset's
colour, the glow's base strength). Full `npm test`: see the last line of this file.

## Lessons

1. **An instrument written in a hurry measures itself first**: the probe's own `waitForFunction`
   was refused by the page's CSP (no `eval`), then a regex rewrite of it turned a time-out into
   "at once". Both produced plausible failures of the *page*. Read the first failure as the
   instrument's.
2. **A slow renderer is a test bench for time-outs**: the view transition's 4 s limit would never
   fire on a laptop. Do the work synchronously inside such a callback and catch its promises.
3. **Position a floating thing against the box you mean**: one `position: relative` added for the
   Settings card silently became the palette's containing block.
4. **A frozen file can still be superseded at run time** when the contract is small and public
   (`memglow.theme.set`): say so in the report, so the foundation takes the change back.
5. **Make an acceptance line true by construction when a rule can do it** (the HUD as a box of the
   declutter) rather than by a camera position that the next layout will move.

## Handed on

- `core.js`: `theme.set` should stop reloading (the stage re-derives its colours); today `app.js`
  replaces the method at start-up. The `.mg-leaving` rule of `shell.css` is then dead.
- `index.html`: the `<datalist id="mem-cherche-liste">` and the field's `list` attribute are no
  longer used; the palette's help line and the Settings fold buttons are built by `app.js` and
  could be markup.
- Not done: the draw-call count per frame was not re-measured (no new scene object was added:
  the breath is a uniform, the offset a projection); frame time cannot be ranked on this machine.

Full `npm test` at the end (commit 90f708e + this journal): 1268 tests, 1268 pass, 0 fail.
