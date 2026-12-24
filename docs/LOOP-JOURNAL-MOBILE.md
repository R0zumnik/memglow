# Mobile improvement loop — journal

A loop on the *phone* experience of the viewer (`memglow serve`: the graph, note reading, search,
the Night Shift panel, the first-run wizard). Same method as `LOOP-JOURNAL-VISUAL.md`: one change
per round, measured with a fixed rubric before and after, kept only if the targeted score improves
and nothing objective regresses (phone, plus a desktop sanity picture at 1280 px).

Owner's constraints: easy to read, easy to touch, smooth — and **no stars or starfield anywhere**.
Changes stay phone-only where possible (media queries, touch handlers), because two other loops
work on the desktop visuals and on the panel wording at the same time.

**State of this journal: eight rounds, all kept.** The loop was interrupted once (the headless
Chromium used as the instrument was removed from the machine during round 4, then restored), and
one fault of its own harness was found afterwards — both are told below, with what they do and do
not change about the measurements.

## The fixed mobile rubric

Instrument: Playwright + headless Chromium (software WebGL) with device emulation — iPhone 13
(390 × 844, touch, mobile) and a small Android (360 × 740), portrait and landscape (844 × 390) —
against a copy of the real knowledge base: 543 notes, 874 links, five themes, wizard done.

Objective:

| Metric | How |
|---|---|
| Tap targets | every visible interactive element under 44 × 44 CSS px. The hit box counts an absolutely positioned `::before`/`::after` (the app's way of enlarging a hit area) and, for a control inside a `<label>`, the label. Inline links in a sentence are counted apart |
| Horizontal scroll | `scrollWidth − clientWidth` of the page, portrait and landscape, both devices |
| Safe areas | static reading: `viewport-fit`, `env(safe-area-inset-*)` on what is fixed to an edge |
| Text size | share of the visible characters under 16 px and under 14 px, smallest size, inputs under 16 px (iOS zooms the page on focus under 16 px) |
| Time to interactive, first graph paint | iPhone at DPR 3, CPU throttled ×4 (CDP): ms to `memglow:pret`, and to the first frame with ≥ 20 WebGL draw calls |
| Long tasks | `PerformanceObserver("longtask")`: count, total blocking time before interactive, longest |
| Bytes on the wire | CDP `Network.loadingFinished`, sum of `encodedDataLength` for one visit; curl for single answers |
| Console errors | count, all pages |
| Contrast | WCAG ratio of every visible DOM text node |

Interaction checks, scripted with real touch events (CDP `Input.dispatchTouchEvent`): pinch to
zoom and one-finger drag on the graph (camera moved, page neither zoomed nor scrolled); tap a note
— exactly on it, then 14 px beside it; search with the keyboard up (viewport shrunk to 390 × 480:
field in view, 16 px, a note opens, its title is visible); the long note (text size, share of the
screen, lines visible, a swipe scrolls the note and not the page); the system back; the Settings
sheet; reaching the Night Shift panel.

Subjective, 1–5, from the screenshots, one sentence each: **readability**, **thumb reach**
(primary actions in the lower half), **clarity**, **beauty**.

A regression is: a console error, a new overflow or contrast failure, more tap or text
violations, +10 % bytes, an interaction check going from passing to failing, or a subjective score
going down.

Known measurement artefacts: the headless machine has no `system-ui` font (screenshots fall back
to a monospace face, so line lengths in the pictures are pessimistic); the shared 2-core NAS ran
at a load of 9 to 18 during this loop and renders WebGL in software at about one frame every two
seconds, so the timings below say "this is where the time goes", not "this is what a phone does".

## Baseline (release/0.7.2)

| | Value |
|---|---|
| Tap targets under 44 px | viewer 298 / 300 · wizard 311 / 313 · Night Shift panel 14 / 24 |
| Horizontal scroll | 0 px everywhere (390 and 360 portrait, 844 landscape, viewer and panel) |
| Safe areas | viewer: no `viewport-fit=cover`, so the browser keeps the page inside the safe area; the Settings sheet already pads `env(safe-area-inset-bottom)`. Panel: `viewport-fit=cover` with `env(safe-area-inset-top)` on its sticky bar; nothing found under the notch by reading |
| Text | viewer: **100 %** of the characters under 16 px, **78 %** under 14 px, smallest 11 px. Panel: 92 % under 16 px, 37 % under 14 px. Inputs under 16 px: 0 in portrait, **7 on the panel in landscape** |
| Interactive / first graph paint (DPR 3, CPU ×4) | 38.6 s / 80.2 s (software GL on a loaded machine) |
| Long tasks | 32 (18 before interactive, 35.6 s of blocking time, longest 20.4 s — frames of the software renderer) |
| Bytes on the wire, one visit | **1 007 775** — bundle 381 kB, `/api/cost` 375 kB (187 kB, fetched twice, not compressed), app.js 45 kB, `/api/maintenance` 42 kB, `/api/view` 41 kB, graph 35 kB |
| Console errors | 0 |
| Contrast | viewer and wizard 0 failing; panel 2 (the danger buttons, 2.83 on dark — already known to the visual loop) |
| Page length on a phone | 22 387 px = **26.5 screens**; the graph tile is 525 px, the Memory cost tile is nearly all the rest |

| Interaction | Baseline |
|---|---|
| Pinch / one-finger drag | pass / pass; the page neither zooms nor scrolls |
| Tap exactly on a note | opens (second note tried) |
| Tap 14 px beside a note | **never opens** (0 of 3): the raycast wants the bubble itself, 4 to 12 px wide |
| Search, keyboard up | field in view, 16 px (no zoom), the note opens, title visible. Suggestions are a native `<datalist>` only |
| Long note | **13 px** text, the card takes **36 %** of the screen (303 px), 15 lines visible; Close 66 × 40 at the top; a swipe scrolls the note, not the page |
| System back with a note open | **leaves the page** |
| Night Shift panel | reachable, but its button is at the bottom of a 1544 px Settings sheet (2.6 sheet heights of scrolling) |

| Subjective | Score | Why |
|---|---|---|
| Readability | 2 | Not one line of the page is 16 px, and a long note is read 15 lines at a time at 13 px in a third of the screen. |
| Thumb reach | 2 | Themes, search and Settings sit at the top of the graph tile, Close at the top of the note, and the panel button under 1500 px of sliders. |
| Clarity | 3 | Three clear chips over the graph and a real bottom sheet for Settings; but the page runs for 26 screens and the back gesture throws you out. |
| Beauty | 3.5 | The glowing graph holds up well at 390 px; at DPR 3 the centre of the cluster burns to white and swallows the names there. |

## Rounds

### Round 1 — every JSON answer is gzipped — KEPT

- **Why**: bytes on the wire were the largest objective number that one small change could move.
  The visual loop had compressed the static files and the graph, but every other JSON answer went
  out raw: the cost report alone (187 kB, fetched twice per visit) weighed as much as the
  three.js bundle.
- **Change**: `json()` in `server.js` gzips any answer over 1 KB when the client sends
  `Accept-Encoding: gzip` (`Vary: Accept-Encoding`); small answers and plain clients unchanged.
  A test asserts both.
- **Measured** (curl, old and new code side by side on the same notes): `/api/cost`
  187 201 → 39 969 bytes, `/api/maintenance` 20 668 → 3 858, `/api/setup` 11 384 → 2 775, a note
  4 300 → 2 214. JSON of one visit: 259 189 → 84 444 bytes (−67 %). Nothing visual changes.
  Whole visit in a browser, final pass: 1 007 775 → 655 348 bytes (−35 %).
- **Lesson**: measure the bytes *per answer*, not only the total — the total had been "fixed" one
  loop ago while a third of it was still uncompressed. And this is not phone-only code: it was
  picked first because curl could measure it while the browser baseline was still running.

### Round 2 — the note opens as a reading sheet — KEPT

- **Why**: readability was the lowest score, and note reading is the thing a phone is used for.
  The note card was a box *inside* the graph tile: 303 px tall, 13 px text.
- **Change** (CSS, inside the phone media query only): the card is a sheet fixed to the bottom of
  the screen, up to 86 % of its height, 16 px text at 1.6, 20 px title, 44 px link chips; Close
  is a 96 × 48 button floating at the bottom right, which stays put while the note scrolls.
- **Measured**: text 13 → 16 px; share of the screen 36 → 86 %; lines visible 15 → 28; Close
  66 × 40 at the top → 96 × 48 in the lower half; a 622 px swipe scrolls the note 607 px and the
  page 0 px. Desktop at 1280: same picture, same HUD box (468 × 114), overflow 0. Errors 0.
- **Subjective**: readability 2 → 3.5; thumb reach 2 → 2.5 (Close is under the thumb; the tools
  are not).
- **Lesson**: a "bottom sheet" positioned inside its parent tile is not a bottom sheet — it
  inherits the tile's height. Check what an overlay is positioned *against* before tuning its
  size. Also found while doing it: a phone rule written above a base rule of the same weight
  never applies (the existing 36 px "Copy prompt" and 8 px row padding of the DENSITY block are
  dead for that reason; the first version of the 48 px Close lost to `.bn-btn` the same way).

### Round 3 — the back button closes what is open — KEPT

- **Why**: with a full-height sheet, back is the gesture a phone user makes to close it — and it
  left the page.
- **Change**: `setupBackClose` (pure, tested with a fake History): opening the note sheet or the
  Settings sheet pushes one history entry, in the phone layout only; back closes the layer opened
  last; closing it with its own button uses the entry up. Nothing is pushed on a computer.
- **Measured**: back with a note open — leaves the page → stays, note closed; back with Settings
  open → stays, sheet closed. Close button, Escape, search and note scroll unchanged. Errors 0.
- **Subjective**: clarity 3 → 3.5.
- **Lesson**: the harness reported "the panel cannot be opened" in the baseline. It was the
  harness: the sheet moves the focus to its Close button when it opens, which scrolls the sheet
  back to the top after the script had scrolled to the button. A check that fails at baseline
  needs the same suspicion as one that fails after a change — look at its screenshot first.

### Round 4 — a tap beside a bubble opens the nearest note — KEPT (after a second measurement)

- **Why**: a tap 14 px beside a note never opened it. A fingertip covers about 48 px; a bubble
  is 4 to 12 px wide.
- **Change**: on a *touch* tap that hits the background, the visible note nearest to the finger
  within 24 px on screen is opened (`plusProche`, pure, tested); a mouse click is unchanged.
- **First measurement**: tap beside a note 0 of 3 → opens at the first try. But the pinch and the
  drag moved the camera by exactly zero, where both passed at baseline. Not kept that day: the
  cause was not proven and the browser disappeared before it could be (see "The interruption").
- **Second measurement**, gestures started from a point with no bubble under them (a gesture
  that starts *on* a bubble drags the bubble and locks the camera — existing behaviour): pinch
  passes, drag passes, no note opened by a gesture, tap on a note and tap beside it both open at
  the first try. Kept.
- **Still open**: in the last pass of the loop (fresh instance, taps tried before any zoom, on
  the most isolated bubble of the overview) the tap beside the bubble opened the note and the tap
  *on* it did not, once. One failed try is not a verdict either way; it is listed under "Next".
- **Lesson**: a scripted gesture needs a start point chosen by what is under it, not "the centre
  of the canvas". The baseline passed by luck of the layout.

### Round 5 — every control of the viewer is at least 44 px — KEPT

- **Change**: a TOUCH block at the *end* of `app.css` (phone query): buttons, the Themes chip,
  the magnifier, the gear, legend filters, cost rows, "Sections" summaries, wizard rows.
- **Measured**: controls under 44 × 44 px — viewer 298 → 0 of 300, wizard 311 → 0 of 313 (four
  wizard buttons and the summaries needed a second pass: 40 and 43 px). Overflow 0, contrast 0,
  errors 0, desktop unchanged (same 305 controls, same HUD box).
- **Cost, stated**: taller rows made the page longer, 26.5 → 32.5 screens. Addressed in round 8.
- **Subjective**: thumb reach 2.5 → 3 (everything can be hit; the tools are still at the top).
- **Lesson**: the existing phone rules for these same controls were dead (written above the base
  rules). A fix that "is there" has to be seen applied — measure the computed size.

### Round 6 — one type scale on the phone — KEPT

- **Change**: a TYPE block at the end of `app.css`: 16 px for what is read, 15 px for controls
  and figures, 14 px for secondary lines, instead of nine sizes from 11 to 15 px.
- **Measured**: characters under 16 px 100 % → 51 %; under 14 px 78 % → 0; smallest 11 → 14 px;
  same in landscape. Overflow 0, contrast 0, tap targets still 0, desktop unchanged (body 15 px).
- **Cost, stated**: page length 32.5 → 37.1 screens.
- **Subjective**: readability 3.5 → 4.
- **Not reached**: the rubric says 16 px for body text. Lists, messages, settings and fields are
  16 px; half of the characters are secondary lines kept at 14–15 px on purpose (token details,
  captions, button labels). Reported as it is, not rounded up.

### Round 7 — the Night Shift panel under the finger — KEPT

Measured in the same browser pass as round 6: another page and another stylesheet, so the two
verdicts cannot mix.

- **Change**: a TOUCH block at the end of `panel.css` (phone, portrait and landscape): the bar's
  links, selects, section tabs and every button at 44 px; fields keep 16 px text in landscape.
- **Measured**: controls under 44 px 14 → 1 of 24 (the "See what is missing" text link, 22 px
  high); inputs under 16 px in landscape 7 → 0. Overflow 0; contrast unchanged (the 2 danger
  buttons); page height 6277 → 6336 px.

### Round 8 — long Memory cost lists fold on a phone — KEPT

- **Why**: 37 screens. Nearly all of it one tile: 119 rows, 132 "Copy prompt" buttons.
- **Change**: `costFold` (cost.js, tested): a list of more than five rows gets a class and a
  "+ n more." button (the existing string `cost.moreCount`: no new translation in eight
  languages); a phone-only rule hides the rows after the fifth; what the reader unfolds stays
  unfolded across redraws. Above 640 px the button is hidden and the class does nothing.
- **Measured**: page height at 390 px 31 347 → 7 525 px, **37.1 → 8.9 screens** (baseline 26.5).
  Tap targets 0 of 67, characters under 16 px 46 %, overflow 0, errors 0; desktop: same 305
  controls visible, same picture.
- **Subjective**: clarity 3.5 → 4.
- **Lesson**: two rounds that each "cost a little length" had added 40 % to a page that was
  already the problem. Track the side effect as a number from the first round it appears in.

## The interruption, and a fault in this loop's own harness

**The browser.** While round 4 was being measured, `~/.cache/ms-playwright/` — the Chromium
builds every loop on this machine uses — was removed (not by this loop; its only deletions are
inside its own scratch folder). The loop stopped rather than download a browser onto a shared
machine on its own; rounds 4 to 7 waited as patches. The coordinator restored Chromium (build
1248 instead of 1243) and the loop resumed.

**The leftover server.** After the resume, pictures of a *fresh* instance showed the camera deep
inside the graph, on the phone and on the desktop. Cause: a test server started by the first
version of `serve.sh` was still answering on the port. The second version killed "its" server by
PID file, the old one had none, and every new server failed with `EADDRINUSE` — silently. For
rounds 2 to 4 the pages were therefore served by that old process: files read live from the
worktree (not from the snapshot), and the saved view kept in memory across "fresh" restarts — so
a camera left next to a note by one run was restored in the next.

What this does and does not change:

- Rounds 2 and 3 measured DOM facts (text size, sheet height, history) on the code that was in
  the worktree at that moment — which was the round's code. Their numbers were measured again in
  the final pass on a truly fresh instance and are identical.
- Round 4's first measurement was taken on a non-fresh camera, and the round-5 CSS was appended
  to the worktree while it ran. Its verdict rests on the second measurement and on the final
  pass, not on the first.
- Rounds 5 to 8 and the final pass ran after the fix (`serve.sh` now refuses to start if the
  port answers, and checks its own log).

## Rubric, start to end

Final pass: fresh instance, every phase. The machine was far less loaded than at baseline
(load 9 instead of 17) and the browser build differs, so **the two timing rows are not a
comparison** — no round touched the renderer or the scripts' weight.

| | Baseline | Final |
|---|---|---|
| Tap targets under 44 px | viewer 298 / 300 · wizard 311 / 313 · panel 14 / 24 | **0 / 67 · 0 / 80 · 1 / 24** |
| Horizontal scroll | 0 everywhere | 0 everywhere |
| Text under 16 px (viewer) | 100 % of characters, 78 % under 14 px, min 11 px | **46 %, 0 % under 14 px, min 14 px** |
| Text (panel) | 92 % under 16 px, min 11.4 px | unchanged (panel type not touched) |
| Inputs under 16 px | 0 portrait, 7 panel landscape | **0 / 0** |
| Interactive / first graph paint (DPR 3, CPU ×4) | 38.6 s / 80.2 s at load 17 | 19.9 s / 31.5 s at load 9 — not comparable |
| Long tasks | 32, 35.6 s blocking | 19, 18.2 s blocking — not comparable |
| Bytes on the wire, one visit | 1 007 775 | **655 348** (−35 %) |
| Console errors | 0 | 0 |
| Contrast | 0 viewer, 2 panel | 0 viewer, 2 panel |
| Page length at 390 px | 26.5 screens | **8.9 screens** |
| Tap beside a note (14 px) | never opens (0 / 3) | **opens** (every run that had a candidate bubble: 3 of 3) |
| Tap on a note | opens (2nd try) | opens in the round-4 run; **1 failed try in the last pass** — open question |
| Long note | 13 px, 36 % of the screen, 15 lines | **16 px, 86 %, 28 lines** |
| System back | leaves the page | **closes the note or the sheet** |
| Pinch / drag | pass / pass | pass / pass (drag: 516 and 528 units in two fresh runs; a third run measured it from 34 units away from the target, where the same swipe moves 3 — the check's threshold, not the gesture) |
| Search with the keyboard up, note scroll | pass | pass |
| Portrait and landscape | work | work |

| Subjective | Baseline | Final | Why |
|---|---|---|---|
| Readability | 2 | 4 | A note reads like a page and nothing is under 14 px; the panel's small print is untouched. |
| Thumb reach | 2 | 3 | Every control can be hit and Close and back are under the thumb; Themes, search and Settings are still at the top of the tile. |
| Clarity | 3 | 4 | Nine screens instead of twenty-six, and open/close behave like a phone app; search still has no visible result list. |
| Beauty | 3.5 | 3.5 | The chips at 44 px sit well on the graph; the centre of the cluster still burns to white at DPR 3. |

## Lessons carried forward

1. Measure bytes per answer, not only the total: a "done" total hid 375 kB of raw JSON.
2. Check what an overlay is positioned against before sizing it (the sheet inside the tile).
3. In `app.css`, a phone rule above a base rule of the same weight is dead. Phone blocks go
   last, and a rule has to be seen applied (computed size), not read.
4. Suspect the harness at baseline as much as after a change; open the screenshot before the log.
5. A gesture script needs a start point chosen by what is under it.
6. Pause the graph loop (`pauseAnimation`) for every check that does not need the canvas (an
   hour → four minutes), and serve from a snapshot so the next round can be written meanwhile.
7. **A server script must prove it is the one answering.** Check the port before starting, the
   log after; "fresh" is a claim to verify (read the saved view), not a flag to pass.
8. Never kill by name pattern on a shared machine: record the PIDs you start, kill those. And the
   instrument is a dependency: when it vanishes, stop and say so rather than rebuild it alone.
9. Put the side effect of a round (here: page length) in the table from the round it appears in.

## Next ideas

1. **The one failed tap on a bubble** in the last pass: reproduce on a real phone or a GPU
   machine before anything else (settled layout, exact tap on an outlier bubble).
2. **Tools under the thumb**: Themes, search and Settings in a row at the *bottom* of the graph
   tile on a phone; the action buttons (Recenter, Control…) first in the Settings sheet instead
   of under 1600 px of sliders.
3. **Search results as a list**: 44 px rows of matching notes instead of the native `<datalist>`.
4. **Glow by density**: lower the bloom strength in the phone layout, judged on a real screen.
5. **`/api/cost` is fetched twice** per visit: one fetch saves 40 kB and a 187 kB JSON parse.
6. **Panel type**: 37 % of its characters are under 14 px (round 7 only did its controls).
7. A timing pair worth the name: baseline and final on the same machine state, with a GPU.

## Test suite at the end

`npm test`, once, on the eight kept rounds: 1148 tests, 1148 pass, 0 fail. Four tests were added by this
loop: gzip of JSON answers (`server.test.js`); the back button, the tap beside a bubble and the cost
fold (`mobile.test.js`).

---

# Round 2 (2026-12-09)

Second run of the same loop, from `release/0.7.3`, on the "Next ideas" above. Same rubric, same
instrument (Chromium build 1248, software WebGL), same knowledge base copy (543 notes, 874 links).
**Nine changes measured, nine kept.** Screenshots and metrics:
`~/.claude/jobs/02575a2b/tmp/design/mobile2-loop/` (`round-0` = baseline, `round-N`, `final`).

Method changes, all from the lessons above:

- The server runs from `git archive <commit>`, not from a copy of the worktree, and the script
  prints the commit it serves: each measurement names the code it measured, and the next rounds
  can be written (as commits on top) while one is being measured.
- Checks added to the rubric (added, never changed): the vertical position of the three tools;
  how many action buttons of the Settings sheet show without scrolling; the legend unfolded
  (inside the tile, over neither the counter nor its chip); a tap on the first row of the search
  list opens the note of that row; a 1280 px picture and computed sizes of the *panel* as well.
- Three small side instruments: `taps.js` (quick exact taps, taps 14 px beside, taps on empty
  background, on a zoomed view), `pan.js` (the same swipe from 600 and from 34 units), `glow.js`
  (share of burnt-out pixels of the graph tile in a screenshot), `lang.js` (requests for
  `/api/cost` in a visit, and after a change of language).

## Baseline (release/0.7.3)

Same as the "Final" column above, measured again: tap targets 0 / 67 (viewer), 0 / 80 (wizard),
1 / 24 (panel); overflow 0 everywhere; viewer text 46 % under 16 px, none under 14; panel text
92 % under 16 px, 37 % under 14, smallest 11.4 px; contrast 0 viewer, 2 panel; 8.9 screens;
659 174 bytes on the wire (`/api/cost` twice: 80 678); tools at the top of the tile
(`toolsInLowerHalf: false`), Control under 1649 px of sheet; search suggestions: none visible;
errors 0. Timing at DPR 3 and CPU ×4: interactive 22.5 s, first graph paint 43.5 s.

## Rounds

| # | Change | Target, before → after | Verdict |
|---|---|---|---|
| 1 | Tools at the bottom of the graph tile, actions first in Settings | tools at y = 21–70 → y = 476 of 844 (lower half); action buttons visible without scrolling 0 / 7 → 7 / 7; Control: scroll needed → none | kept |
| 2 | Search results as a list of rows | rows shown 0 → 6, 44 px each, in view with the keyboard up; a tap on a row opens that note | kept |
| 3 | `/api/cost` fetched once | 80 678 → 40 337 bytes; 2 requests → 1; whole visit 659 174 → 603 513 | kept |
| 4 | Panel type scale | under 16 px 92 → 34 % of characters; under 14 px 37 → 1 %; smallest 11.4 → 13 px | kept |
| 5 | A touch tap is hit-tested at the moment of the tap | quick exact taps opening the right note 6 / 15 → 14 / 18; 14 px beside 2 / 8 → 9 / 9; empty background opens nothing 6 / 6 → 6 / 6 | kept, one miss per run left |
| 6 | Disabled danger buttons readable (panel) | contrast failures 2 → 0 (2.83 → 5.37 lowest ratio of the page) | kept |
| 7 | The verdict link is a 44 px target (panel) | panel controls under 44 px 1 → 0 of 24 | kept |
| 8 | Glow by density | burnt-out pixels of the tile 6.25 → 2.52 %; mean luminance 0.30 → 0.23; names in the centre readable | kept |
| 9 | Open search field opaque and 44 px | field height 38 → 44 px; "Themes" no longer shows through the typed text | kept |

### Round 1 — the tools under the thumb — KEPT

- **Change** (THUMB block, last in `app.css`, phone query only): the HUD box stops positioning
  anything; the counter stays at the top of the tile, the row Themes / search / Settings is
  anchored at its bottom; the legend unfolds upwards; in the Settings sheet the block of action
  buttons comes first (`order`), the sliders after.
- **Measured**: the three tools at y = 476 on an 844 px screen (were 21 to 70); legend unfolded
  inside the tile, over neither the counter nor the chip; 7 of 7 action buttons and Control
  visible when the sheet opens (were 0 of 7, 2.6 sheet heights down). Tap targets, text,
  contrast, overflow, page length: identical. Landscape: the row sits at the bottom of the
  267 px tile. Desktop 1280: same HUD box (468 × 114), same 305 controls, same picture.
- **Subjective**: thumb reach 3 → 4.

### Round 2 — search shows what it found — KEPT

- **Change**: `chercherNotes` (pure, tested): a name that starts with what is typed, then a word
  that starts with it, then a name or id that contains it. In the phone layout the field's
  `list` attribute is removed and up to six matches are drawn as 44 px rows above the field
  (theme dot + name); a tap opens the note. A computer keeps the native datalist; the list
  element is `display: none` outside the phone query.
- **Measured**: with the keyboard up (390 × 480), 6 rows of 44 px, the first in view; a tap on
  the first row opened the note of that row. Enter still opens the best match. Nothing else moved.
- **Subjective**: clarity 4 → 4.5.

### Round 3 — one request for the cost report — KEPT

- **Why twice**: the tile loaded at start, and again when the graph said "ready" and on a change
  of language — two events that say nothing new about the notes.
- **Change**: `costOnEvent` (pure, tested): those two events redraw the report already loaded;
  they fetch only if nothing has arrived and nothing is on its way.
- **Measured**: `/api/cost` 80 678 → 40 337 bytes on the wire, one request per visit instead of
  two (`lang.js`); switching to French redraws the 119 rows in French with no new request. Same
  page (7 525 px, 67 controls). Not phone-only code, like round 1 of the first run.

### Round 4 — the panel's type scale — KEPT

- **Change** (TYPE block, last in `panel.css`, phone query): sentences 16 px, labels and controls
  15, secondary lines 14, tags 13, code 0.875 em.
- **Measured** (390, 360 and landscape): characters under 16 px 92 → 34 %, under 14 px 37 → 1 %,
  smallest 11.4 → 13 px. Overflow 0, tap targets unchanged.
- **Cost, stated**: the panel is 6 341 → 6 963 px long on a phone (+10 %).
- **Subjective**: readability 4 → 4.5.

### Round 5 — a tap opens what is under the finger — KEPT, not finished

- **Cause found**: the library answers a tap with its *last hover test* — made at most every
  50 ms, on a drawn frame, at the last pointer position. A quick tap therefore got the bubble of
  the previous touch, a line (for which there is no handler: nothing happens), or nothing. The
  round-4 fix of the first run only covered "the library says background".
- **Change**: on touch, whatever the library reports (bubble, line, background), the page
  hit-tests at the moment of the tap: the note nearest to the finger within 24 px; else the
  library's bubble if the finger really is on it (a large bubble touched on its edge); else the
  background. A mouse click is unchanged, and the pointer cursor still shows on notes only.
- **Measured** (`taps.js`, three pairs of runs, the same script before and after within a pair;
  the third pair with one real touch first and the camera proven at rest before every tap):

  | Pair | Exact tap, before → after | 14 px beside, before → after | Empty background |
  |---|---|---|---|
  | 1 | 0 / 3 → 5 / 6 | no candidate → 4 / 4 | 2 / 2 → 2 / 2 |
  | 2 | 2 / 6 → 4 / 6 | 1 / 4 → 1 / 1 | 2 / 2 → 2 / 2 |
  | 3 (camera at rest) | 4 / 6 → 5 / 6 | 1 / 4 → 4 / 4 | 2 / 2 → 2 / 2 |
  | Total | **6 / 15 → 14 / 18** | **2 / 8 → 9 / 9** | 6 / 6 → 6 / 6 |

  Before, a failed tap opened nothing (9 of 9 failures); pinch, drag, search and back unchanged.
- **What is left, and it is real**: in each of the three runs after the change, the **first**
  exact tap opened *another* note (one more tap of pair 2 opened nothing). The camera moving
  between "pick the bubble" and "tap" was the first suspect; pair 3 rules it out (camera at rest,
  same miss). The cause is not known. What the three misses share: first tap after the scripted
  zoom, on a bubble with its nearest neighbour 33 to 41 px away.
- **Honest limit**: this renderer draws a frame every one to two seconds, which makes "a tap
  quicker than a frame" the rule. A phone draws 30 to 60 frames a second: the fault exists there
  (a tap under 50 ms, or under load) but far less often. The number says the path is fixed, not
  how often a person met it.

### Rounds 6 and 7 — the panel's last two rubric failures — KEPT

Measured in one pass (two rules, two different metrics).

- **6**: a disabled danger button was half-transparent red on the dark card, 2.83:1. In the phone
  layout it keeps 86 % of its colour (6:1 dark, 4.8:1 light) and says "not now" with a dashed
  neutral border. Contrast failures 2 → 0.
- **7**: "See what is missing" was a 22 px line; it is a 44 px target. Controls under 44 px
  1 → 0 of 24.
- Desktop panel at 1280: same computed sizes, opacity 0.5 and 22 px link as before, same
  3 502 px page.

### Round 8 — glow by density — KEPT

- **Change**: `lueurDensite` (pure, tested): in the phone layout the strength of the glow is
  multiplied by √(screen area per note ÷ 1600 px²), between 0.45 and 1 — ×0.46 for 543 notes on
  a 390 px phone, ×1 for a small memory. The Glow slider still scales the result.
- **Measured** (two fresh servers, same automatic framing, `glow.js` on the tile): pixels burnt
  to white 6.25 → 2.52 %, mean luminance 0.30 → 0.23; the names in the centre of the cluster can
  be read. Desktop: same picture, same numbers.
- **Subjective**: beauty 3.5 → 4. To be judged on a real screen (software rendering here).

### Round 9 — the open search field — KEPT

Seen in the round-2 picture: the field lies over the row of chips and "Themes" showed through
it. Opaque background (and its light-background twin), 44 px high. Measured in the final pass:
field height 38 → 44 px, nothing else moved.

## Harness notes

- **The one-finger drag "failing"** in rounds 1 and 2 (`moved: 4`) is the artefact already
  described above: it appears whenever a tap of the same script opened a note first. `pan.js`
  settles it: the same swipe moves the camera by 0.77 of its distance from 600 units and 0.69
  from 34 units, on the baseline *and* on the final code, to the decimal.
- **The automatic framing fights a scripted camera**: until a person touches the graph, the page
  re-frames the whole memory while the layout spreads. A script that zooms first and taps second
  can have the camera taken back in between (it happened: one run found no bubble to tap at all).
  The tap instrument now makes one real touch before anything else, zooms again if the camera
  went back, and proves the camera at rest before each tap.
- **Glow numbers depend on the camera**: `round-0` and `final` pictures are taken after the
  interaction phase has saved a zoomed view, so only the two round-8 pictures (fresh servers, no
  interaction) are a comparison.

## Rubric, start to end of round 2

Timing rows: same machine, but a load of 4 to 10 at baseline and about 1 to 7 at the end — **not
a comparison**; no round touched the renderer.

| | Baseline (0.7.3) | Final |
|---|---|---|
| Tap targets under 44 px | viewer 0 / 67 · wizard 0 / 80 · panel 1 / 24 | **0 / 67 · 0 / 80 · 0 / 24** |
| Horizontal scroll | 0 everywhere | 0 everywhere |
| Text under 16 px (viewer) | 46 %, 0 % under 14 px, min 14 px | unchanged |
| Text under 16 px (panel) | 92 %, 37 % under 14 px, min 11.4 px | **34 %, 1 %, min 13 px** |
| Inputs under 16 px | 0 | 0 |
| Contrast | 0 viewer, 2 panel | **0 / 0** |
| Bytes on the wire, one visit | 659 174 | **617 682** (−6 %; `/api/cost` 80 678 → 40 342, scripts +2.3 kB) |
| Interactive / first graph paint | 22.5 s / 43.5 s | 16.2 s / 27.0 s — not comparable |
| Console errors | 0 | 0 |
| Page length at 390 px | viewer 8.9 screens · panel 6 341 px | 8.9 screens · **6 975 px** (+10 %, the cost of round 4) |
| Tools in the lower half | no (y = 21–70) | **yes (y = 476)** |
| Settings actions without scrolling | 0 / 7 | **7 / 7** |
| Search results to tap | none | **6 rows of 44 px; a tap opens the note** |
| Quick exact tap on a bubble | 6 / 15 | **14 / 18** (the first tap of each run opened another note) |
| Tap 14 px beside | 2 / 8 | **9 / 9** |
| Burnt-out pixels of the graph tile | 6.25 % | **2.52 %** |
| Pinch / drag / note scroll / back / keyboard | pass | pass |
| Desktop 1280 (viewer and panel) | — | same boxes, same sizes, same pictures |

| Subjective | Baseline | Final | Why |
|---|---|---|---|
| Readability | 4 | 4.5 | The panel now reads like the viewer; a third of its characters are still 13 to 15 px on purpose. |
| Thumb reach | 3 | 4 | Tools, Close, back and the actions are in the lower half; the sheet's own Close is still at its top. |
| Clarity | 4 | 4.5 | Search shows what it found and a tap opens what was tapped — most of the time. |
| Beauty | 3.5 | 4 | The centre of the cluster no longer burns; the chips over busy bubbles are still hard to read. |

## Lessons of round 2

1. **Read the library's click path before patching around it.** The first run fixed "a tap
   beside a bubble" at the one exit it had seen (background); the real fault was upstream — a
   stale hover test — and had two other exits (a stale bubble, a line with no handler).
2. **Serve a commit, not a folder.** Each log names the commit measured, and candidates can be
   stacked as commits while the instrument is busy: nine rounds in the time of four.
3. **A rubric can be extended, never edited**: new checks were added beside the old ones, with
   their baseline value, so round 1's numbers still mean what they meant.
4. **A check that depends on the camera needs the camera at rest, proven** — the automatic
   framing, the follow mode and the aim-at-note animation all move it frame by frame, and a
   software renderer stretches "a moment" to several seconds. And proving it can refute the
   comfortable explanation: the remaining tap miss was blamed on a moving camera until the run
   with the camera at rest showed the same miss.
5. **Compare pictures only from the same state**: a saved view makes two "identical" pages
   incomparable for anything measured in pixels.
6. A phone rule with the same weight as a themed variant (`.mem-stage--clair …`) silently beats
   it when written later: check each background preset, not only the default.

## Next ideas (after round 2)

1. **Finish the tap**: the first tap after a zoom opens another note, three runs of three, camera
   at rest. Log, for that tap, the screen position the page computes for the wanted bubble and
   for the one it opened (stale camera matrix after a programmatic move? layout still spreading?);
   then confirm on a real phone, and freeze the layout drift while a finger is down if needed.
2. **Close for the Settings sheet at the bottom**, like the note's, and a swipe down on the whole
   sheet header, not only on the handle.
3. **Chips readable over bubbles**: an opaque (or blurred) background for Themes, search and
   Settings now that they sit over the busiest part of the graph.
4. **Keyboard for the search list**: arrows and `aria-activedescendant` for an external keyboard.
5. **Glow on a real screen**: confirm the 0.45 floor on an OLED phone; maybe let density follow
   the zoom, not only the screen.
6. **The panel is 8 screens long on a phone**: fold its long lists like the Memory cost tile.
7. The danger-button contrast and the single cost request apply to every width in spirit; the
   first was kept phone-only because another loop owns the desktop visuals.

## Test suite at the end of round 2

`npm test`, once, on the nine kept rounds: 1171 tests, 1171 pass, 0 fail. Four tests were added
(`mobile.test.js`): the ranking of the search list, the single request for the cost report, the
glow by density, and the wiring of the touch tap (the existing tap test was updated to it).
`CHANGELOG.md` was not touched: its 0.7.3 section is dated and pinned.

---

# Round 3 (2026-12-10)

Third run, from `release/0.7.4`. Same rubric, same instrument (Chromium build 1248, software
WebGL), same knowledge base copy. **A round 0 on the tap instrument, then five changes measured,
five kept; two candidates not done.** For the first four rounds the machine was shared with two
other loops and a test suite (load 10 to 40): a frame took 2 to 50 seconds, one tap run 15 to 40
minutes. Round 5 and the final pass ran on a quiet machine (load 4), a frame in well under a
second — which is how the last fault of the instrument, and the last bug, were found.
Screenshots and data: `~/.claude/jobs/02575a2b/tmp/design/mobile3-loop/` (`round-0`,
`taps-*`, `sheet-base`, `sheet-head`).

## Round 0 — a tap instrument that can be believed (`taps3.js`)

On 0.7.4 one reviewer measured "tap 14 px beside" 0 / 4, the next 4 / 4 and 9 / 9. Six faults of
`taps.js`, each one fixed in `taps3.js`:

| Fault of the old instrument | What `taps3.js` does |
|---|---|
| A warm-up tap at a fixed point, which could open a note | No tap: the automatic framing is switched off by the controls' own `start` event |
| The verdict was "a panel is open within 7 s, with some title" — a note took 5.7 to 11.7 s to arrive here, so a tap could be read as a miss and its note as the answer to the *next* tap | The verdict is the note the page *asks the server for* after the tap, by id; nothing goes on before that answer has arrived and the panel is closed; requests arriving between two taps are counted (0 in every run) |
| The camera was wherever the last opened note had sent it | One fixed camera (centroid of the notes, straight in front, 420 away), set again before every tap |
| "At rest" meant the camera only | Every bubble pinned, then all screen positions read twice, two frames apart: drift 0.00 px, printed with each tap. `PIN=0` leaves the layout free — it turned out to be the interesting case |
| "Empty background" was measured from the centres of the bubbles | From their edges (drawn radius): the one "background tap that opened a note" was a tap on the rim of a large bubble — the page was right |
| A note *behind* the camera was a candidate: its projection lands on the screen, mirrored, where nothing is drawn (found in round 5: four "taps that open nothing" after a pinch, always the same notes) | Candidates are in front of the camera (view-space depth); the page was right again |
| A pinch lifted both fingers in the same instant | `REALPINCH=1`: one finger lifts, the other still moves, then lifts — what a hand does. This one hid a real bug (round 5) |

It also records, at pointerdown, pointerup and in the frame after, where every bubble is.

Spread on 0.7.4, layout pinned, two fresh instances: exact **8 / 8 and 5 / 5**, 14 px beside
**6 / 6 and 4 / 4**, empty background 2 / 2 valid and 3 / 3, exact tap after a real pinch
**4 / 4 and 2 / 2**, first tap right in both. The same bubbles at the same pixels in both runs.
So on a layout at rest 0.7.4 has no tap fault, and the 0 / 4 was the instrument.

## Baseline (release/0.7.4, commit cc76fcd)

Tap targets 0 / 67 viewer, 0 / 24 panel; overflow 0 everywhere; viewer text 46 % under 16 px,
none under 14; panel 34 % and 1 %, smallest 13 px; contrast 0 / 0; 664 602 bytes on the wire;
errors 0; pinch, drag, search with the keyboard up, note scroll, back, sheet actions 7 / 7: pass.
Timing at DPR 3, CPU ×4, load 13: interactive 89.8 s, first graph paint 133.5 s — the machine,
not the code. The wizard picture timed out at that load (harness, not the page). The rubric's own
two tap checks found no candidate bubble from the overview: `taps3.js` replaces them.

Added to the rubric (`sheet.js`), with their baseline: where "Close settings" is when the sheet
opens and after scrolling; how much of what is behind a chip shows through, and the worst
contrast of its label over the brightest thing that can be behind it; requests made by the panel
when the page comes back to the front; the same computed styles at 1280 px.

## Rounds

| # | Change | Target, before → after | Verdict |
|---|---|---|---|
| 0 | Tap instrument (`taps3.js`) | 0 / 4 or 9 / 9 depending on the day → the same answer twice, drift printed | kept (instrument) |
| 1 | A tap opens the note the finger came **down** on | layout still hot: exact taps right **4 / 11 → 8 / 8**; first tap after a pinch: opens a neighbour → opens the note | kept |
| 2 | "Close settings" sticks to the bottom right of the sheet | centre at y = 304 of 844, gone once the sheet scrolls → **y = 792, on screen at every scroll position**; landscape y = 88 → 314 of 390 | kept |
| 3 | Themes, search and Settings chips nearly opaque | shows through 45 % (the gear: **100 %**) → 8 %; worst contrast of the label 3.77 (gear 1.12) → **14.1** | kept |
| 4 | The panel reloads when the page comes back to the front | requests on return 0 → 1, scroll kept | kept |
| 5 | The tap that follows a pinch is no longer thrown away | exact tap after a pinch, fingers lifted one after the other: **0 / 5 → 5 / 5** | kept |
| — | Fold the panel's long lists | not done: see below | — |
| — | Pull to refresh in the panel | not done: replaced by round 4 | — |

### Round 1 — the first tap after a zoom: cause found, fixed — KEPT

- **Cause.** Lifting a finger from a bubble ends a zero-length *drag*, and the library ends every
  drag by restarting the layout. It reports the tap one frame later — after a step of that
  layout. If the layout is still hot, the bubble has left the finger by then. Measured with the
  layout free (`PIN=0`): same camera at pick, pointerdown, pointerup and in the frame after, and
  the wanted bubble **16 to 90 px away in that one frame**. The page then found nothing under the
  finger, or the neighbour that had slid there: after a pinch, "Lab services" jumped from
  (143, 268) to (210, 327) and "Nx risk audit" arrived at (151, 267) — and was opened.
- **Why "the first tap", and why here.** The library stops a layout after 15 seconds of wall
  clock, whatever its state. At one frame every two seconds that is a handful of steps: the
  layout freezes hot, each tap on a bubble thaws it for a few steps, and after two or three taps
  it has cooled. A phone at 60 frames a second cools within those 15 seconds — so there the fault
  needs a hot layout: the first seconds of a first visit, "Rearrange", a slow or busy phone.
- **Change** (`viseDoigt`, pure, tested): at `pointerdown` of a touch, the page notes the note
  under the finger; the tap opens that one if it is the same finger and it has not travelled
  12 px. Nothing under the finger at that moment: the round-2 path, as before. Mouse: untouched.
- **Measured**, layout free, exact taps: 0.7.4 **0 / 3, 2 / 4, 2 / 4** (first two wrong in every
  run) → **4 / 4 and 4 / 4**, with the same jumps recorded under the finger (28, 35, 16, 78 px).
  Paired tap after a pinch, same bubble, same 90 px jump: neighbour opened → right note opened.
  Layout pinned (no regression): exact 6 / 6, beside 4 / 4, background 3 / 3. Errors 0.
- **What looked left open** — some taps after a pinch opened nothing, before and after the
  change, with the bubble not moving at all — was two different things, both settled in round 5:
  a fault of the instrument (notes behind the camera) and a real bug it was hiding.

### Round 2 — Close settings under the thumb — KEPT

Last child of the sheet (`order`), `position: sticky` at its bottom right, 160 × 48, the look of
"Close" on a note. Opens with the sheet not scrolled (0 px), focus on it, 7 action buttons still
visible, none under it; a tap on it closes from the end of the sheet (before: it was 1 600 px up);
focus back on the gear; back still closes. **Cost**: it covers the right end of one row of
sliders at a time (scrolling moves the row out); the sheet is 12 px longer.

### Round 3 — chips that can be read over the graph — KEPT

The gear had **no background at all** in the dark presets (its rule never had one; the light
preset gave it one). Three chips, one background: 92 % dark, 94 % light. Boxes unchanged
(44 px), overflow 0.

### Round 4 — the panel is fresh when you come back to it — KEPT

The minute timer skips a hidden page, so a phone unlocked after an hour showed hour-old figures
for up to a minute; "back" from the viewer restores the page as it was left. `controlRefreshOnReturn`
(pure, tested): a quiet reload on `visibilitychange` and on a restored `pageshow` — not while a
field is being typed in, not twice in a row. This is what a pull-to-refresh would have been for,
without a gesture to learn (the browser's own pull-to-refresh still reloads the page). Not
phone-only code; nothing visible changes.

### Round 5 — the tap after a pinch — KEPT

- **First, the instrument.** On the quiet machine a debug build printed what the page saw for
  each lost tap: the library reported the tap, the page looked under the finger and found no
  note — rightly. The "bubble" was behind the camera (depth 1.0005 after projection): the pinch
  had flown past it. With such notes out of the candidates, 0.7.4 opens 5 / 5 after a pinch whose
  fingers lift together.
- **Then the bug.** With the fingers lifted one after the other, 0.7.4 (and round 1) open
  **0 / 5**: the library reports *no click at all*. It keeps one "pressed" flag for all fingers
  and one "dragging" flag: the first finger to lift clears both, the second finger still moves
  ("dragging" again), and its own lift clears nothing because "pressed" is already down. The
  next tap is taken for the end of a drag and thrown away; the one after works. On a phone:
  after every pinch, the first tap does nothing.
- **Change** (`suiviDoigts`, pure, tested): the page counts the fingers on the graph; when the
  last finger of a gesture that had two lifts, the library is shown a made-up press, move and
  release on its own container (not bubbling — the orbit and drag controls never hear them): a
  drag that ends, which lowers both flags and reports no click. Real touches only; a mouse and a
  one-finger gesture never trigger it. A test names the four vendored identifiers it leans on.
- **Measured**, same script, fingers lifted one after the other: exact tap after the pinch
  **0 / 5 → 5 / 5**; again 4 / 4 (layout pinned) and 3 / 3 (layout hot) in the final pass. The
  pinch still zooms (420 → 146), the rubric's pinch and one-finger drag pass, no click is made
  up (the library's log shows one click per tap), errors 0.

### Not done

- **Fold the panel's long lists.** Measured first: the panel already folds its lists (issues
  beyond the first, automatic ones, dismissed ones, advanced levers, thresholds). On the test
  instance its 6 975 px are three cards of prose and fields: levers 1 171 px, set-up steps 895,
  schedule 627. Folding those hides text a person needs once, and needs a panel connected to a
  memory server to judge — this instance is not.

## Desktop 1280 (sanity)

`sheet.js` and the rubric's desktop phase, on 0.7.4 and on the final commit, same sequence: 305
controls, HUD tools 468 × 114, panel 3 502 px in both; identical computed styles — Close
`display: none`, chip, magnifier and gear backgrounds and borders unchanged, HUD box 468 × 544,
Settings box 300 × 384, 246 controls, overflow 0.

## Rubric, start to end of round 3

Final pass on the last commit, fresh instance, every phase, quiet machine. **The timing row is
not a comparison** (load 13 against load 5); no round touched the renderer.

| | Baseline (0.7.4) | Final |
|---|---|---|
| Tap targets under 44 px | viewer 0 / 67 · wizard not measured (picture timed out) · panel 0 / 24 | 0 / 67 · 0 / 80 · 0 / 24 |
| Horizontal scroll | 0 everywhere | 0 everywhere |
| Text under 16 px | viewer 46 %, panel 34 %, smallest 14 and 13 px | unchanged |
| Contrast | 0 / 0 | 0 / 0 |
| Console errors | 0 | 0 |
| Bytes on the wire, one visit | 664 602 (`/api/cost` counted twice under load: 80 684) | 621 737 (`/api/cost` 40 342; `app.js` 53 700 → 54 894, +1.2 kB) |
| Interactive / first graph paint | 89.8 s / 133.5 s at load 13 | 12.7 s / 19.8 s at load 5 — not comparable |
| Pinch / drag / search / note scroll / back / sheet actions | pass | pass |
| Exact tap, layout at rest | 13 / 13 | 14 / 14 |
| Tap 14 px beside, layout at rest | 10 / 10 | 10 / 10 |
| Empty background opens nothing | 5 / 5 | 10 / 10 |
| Exact tap, layout hot | **4 / 11** | **11 / 11** |
| First tap after a pinch, layout hot | opens a neighbour | **opens the note** |
| Tap after a pinch, fingers lifted one after the other | **0 / 5** | **12 / 12** |
| Close settings | y = 304, lost on scroll | **y = 792, always on screen** |
| Chips: what is behind shows through | 45 %, gear 100 % | **8 %** |
| Panel on return | minute-old | **reloaded** |
| Desktop 1280 | — | same controls, boxes and computed styles |

| Subjective | Baseline | Final | Why |
|---|---|---|---|
| Readability | 4.5 | 4.5 | Unchanged text; the three chips are now legible over any bubble. |
| Thumb reach | 4 | 4.5 | The last control out of reach, Close settings, is under the thumb. |
| Clarity | 4.5 | 5 | A tap opens what was tapped — while the graph settles, and right after a pinch. |
| Beauty | 4 | 4 | Three chips that look alike; the floating Close hides the end of one slider row. |

## Lessons of round 3

1. **Judge a tap by what the page asks for, not by what shows up in time.** A timeout is a
   verdict on the machine: at 6 to 12 s per note, "nothing within 7 s" and "another note" were
   the same late answer.
2. **"At rest" has to be said of everything that can move** — camera, layout, and the layout
   *after the gesture itself*: the tap restarts it. Pinning the layout made the instrument
   trustworthy; un-pinning it found the bug. Keep both modes.
3. **Record the frame, not the outcome**: bubble positions at pointerdown, pointerup and one
   frame later turned "cause unknown, three runs of three" into one line of numbers.
4. **Read what the library does at the *end* of a gesture.** Round 2 read the click path; the
   fault was in the drag path the same touch also takes.
5. **A wall-clock limit means different things at different frame rates** (the 15 s cooldown):
   a slow renderer is not only slower, it reaches states a fast one never shows — worth using on
   purpose, and worth saying when a number comes from such a state.
6. A `sed` on a value that looks unique (`bottom: 0;`) changed two other rules: edit by anchor,
   and read the diff of every commit before measuring it.
7. On a shared machine, measure early: the same run cost 8 minutes at load 5 and 40 at load 30.
8. **A projection is not a picture.** A point behind the camera projects onto the screen: ask
   "is it drawn?" (depth), not only "where does it land?". The page had the test; the
   instrument did not, and blamed the page three times.
9. **Script gestures the way a hand makes them.** Two fingers lifted in the same millisecond is a
   gesture no person produces — and the only one for which the library's bookkeeping worked.
10. **When page and instrument disagree, make the page talk** (a throw-away debug build served
    from its own commit): one line of log ended two hours of reasoning about the library.

## Next ideas (after round 3)

1. **Confirm rounds 1 and 5 on a real phone** (pinch, then tap; tap during the first seconds).
   Upstream, the library should count pressed pointers instead of keeping one flag.
2. **The 15 s cooldown on a slow phone**: let the layout finish by steps, not by seconds, so a
   slow device does not freeze it hot.
3. The rubric's own two tap checks find no candidate from the overview: replace them by `taps3.js`.
4. Panel folding, judged on a connected panel (journal, proposals) rather than the set-up state.
5. Still open from round 2: keyboard for the search list; the glow floor on a real OLED screen.

## Test suite at the end of round 3

`npm test`, once, on the five kept rounds: 1182 tests, 1182 pass, 0 fail. Three tests were added
(`mobile.test.js`): the panel's reload on return, the note the finger came down on, and the
finger count that ends a pinch (the existing tap-wiring test was updated). `CHANGELOG.md` was not
touched: its 0.7.4 section is pinned.

---

# Round 5 (2026-12-10)

(There is no mobile "round 4": the numbering follows `LOOP-JOURNAL-VISUAL.md`, whose fifth run
this is.) First run that owns the phone *and* the desktop: branch `feat/viewer5-loop`, from
`release/0.7.5`; every change was measured on this rubric (390 px, the timing phase at CPU ×4)
and on the desktop states of the visual journal, which tells the desktop side. Same instrument
(Chromium build 1248, software WebGL), same knowledge-base copy, a quiet machine (load 2 to 7).
Screenshots and data: `~/.claude/jobs/02575a2b/tmp/design/viewer5-loop/` (`base`, `r1-threads` …
`r9-target`, `final`, `final2`).

## Round 0 — `taps3.js` is the rubric's tap check

Round 3's idea 3. The rubric's own two tap checks (`tapExact`, `tapNear`) pick a bubble from the
overview with no other note within 34 px: on this graph they find none in most runs ("tried 0").
They stay in `measure.js` — a rubric is extended, never edited — but the verdict on taps is now
`taps3.js`, run twice per full pass: layout pinned, and layout free (`PIN=0`). Added beside it:
`sheet.js` counts, at every scroll position of the Settings sheet (8 px steps), the rows whose
control is covered by "Close settings" while their label is not; `pinch.js` samples the camera's
distance through a pinch; `cool.js` (iPhone, CPU ×4) counts the layout's steps until the library
reports its stop, the seconds, and the notes' residual speed at that moment.

## Baseline (release/0.7.5, commit e8b955d)

Tap targets 0 / 67 viewer, 0 / 80 wizard, 0 / 24 panel; overflow 0 everywhere; viewer text 46 %
under 16 px, none under 14; panel 34 % and 1 %, smallest 13 px; contrast 0 / 0; 624 910 bytes on
the wire; errors 0; drag, search with the keyboard up, note scroll, back, sheet actions 7 / 7:
pass. Timing at DPR 3, CPU ×4, load 4: interactive 14.5 s, first graph paint 23.3 s.
`taps3.js`: exact 8 / 8, beside 6 / 6, background 3 / 3, after a pinch 4 / 4 (pinned); 4 / 4,
3 / 3, 3 / 3, 4 / 4 (free). **The rubric's pinch failed: camera 1232 → 1232** — see round 5.7.
Sheet: 11 of 22 rows have their control covered by Close while their label shows, at 69 of 139
scroll positions. Layout at CPU ×4: stopped by the clock after **10 steps** (18 s), residual
speed 52.6 units per step.

## Rounds

| # | Change | Target, before → after | Verdict |
|---|---|---|---|
| 0 | `taps3.js` adopted as the tap check | "tried 0" → 8 / 8, 6 / 6, 3 / 3, 4 / 4 with drift printed | kept (instrument) |
| 5.1 | A note open: unrelated threads step back | desktop target (visual journal); phone: nothing regresses | kept |
| 5.2 | "Close settings" is the foot of the sheet | rows with the control covered and the label not: **11 → 3 of 22**; scroll positions where it happens **69 → 6 of 139** | kept |
| 5.3 – 5.5 | Shade of close bubbles · Light line · dead sprites | desktop targets; phone: nothing regresses | kept |
| 5.6 | The layout stops when it has cooled, not after 15 s | CPU ×4: **10 steps, speed 52.6 → 303 steps, speed 0.010**; free-layout taps 4 / 4 → 8 / 8 | kept (amended) |
| 5.7 | A gesture takes the camera from a flight in progress | pinch during a flight: **1945 → 1945 → 1000 → 375**; the rubric's pinch: failed at baseline → passes in every later run | kept |
| 5.8, 5.9 | First-visit line above the fold · touched note's name at 14 px | desktop targets (the line is not shown on a phone); phone: nothing regresses | kept |

### Round 5.2 — Close settings no longer hides the end of a row — KEPT

- **Why**: round 3's own stated cost — the 160 px button stuck to the bottom right covered the
  slider or the select of one row at a time while the row's label stayed in view.
- **Change** (SHEET CLOSE block, phone query only): the button is as wide as the rows, on a strip
  of the sheet's own surface (three flat shadows: around it, down to the screen edge under the
  safe area, a soft one above). A row scrolls out under it whole, as at the top edge.
- **Measured** (`sheet.js`): rows half covered 11 → 3 of 22, at 69 → 6 of 139 scroll positions;
  the three left are rows whose select is taller than its label and is cut by the foot's top
  edge, as by any scroll edge — none is covered at its right end only. Close 160 → 358 px wide,
  48 high, centre at y = 792, on screen at every scroll position, focus on it at opening, 7
  action buttons visible, none under it; a tap closes, focus back on the gear, back closes.
  Landscape: 812 × 48, on screen. Sheet controls 53, none under 44 px. Desktop: `display: none`.
- **Cost, stated**: the foot takes 76 px of the 591 px sheet for good (it took 48 × 160 before).
- **Subjective**: beauty 4 → 4.5 (round 3 ended on "the floating Close hides the end of one
  slider row").

### Round 5.6 — the layout ends by steps, not by seconds — KEPT

- **Why**: round 3's idea 2 and its lesson 5. The library stops a layout after 15 s of wall
  clock and by nothing else (its energy floor is off by default). At 60 frames a second that is
  900 steps, long after the layout is still; on a slow or busy phone it is a few dozen — the
  layout freezes hot and each tap on a bubble thaws it.
- **Change**: the clock is switched off and the layout ends on d3's own floor (alpha under
  0.001): `pasLayout` (pure, tested) — about 300 steps on every device, about 65 when a saved
  layout is restored. A test names the library's stop condition.
- **Measured** (`cool.js`, CPU ×4): stop after 10 steps and 18 s, alpha 0.79, residual speed
  52.6 → stop after 303 steps, alpha 0.0009, residual speed 0.010. `taps3.js`, layout free: exact
  4 / 4 → 8 / 8, beside 3 / 3 → 6 / 6 (more candidates: the graph has spread). Rubric: nothing
  moved.
- **Honest limits**: on this renderer 303 steps take 8 minutes (0.6 step a second); a phone at
  30 frames a second takes 10 s, at 10 frames a second 30 s — longer than before on a slow
  phone, which is the point, and 5 s instead of 15 at 60 frames a second. The "notes moved after
  a tap" figure `cool.js` also prints is not used: the camera flies to the opened note between
  its two readings.
- **Amended** (own commit): the stop at 15 s was also when a slow device got its last automatic
  framing. That framing keeps its place on the clock.
- **Lesson**: read the defaults of the library's stop conditions, not only the one that fires:
  "stops after 15 s" hid "and by nothing else".

### Round 5.7 — the first pinch is no longer undone — KEPT

Found by the rubric: its pinch failed at the baseline (1232 → 1232) and passed in the next run.
The library writes a camera flight frame after frame until it lands — the automatic framing of
a first visit, the aim at a note just opened — and a pinch or a drag made meanwhile is undone on
the next frame. On a phone: pinch right after opening a note from the search list, nothing
happens. `pinch.js` on 0.7.5, a pinch during a 4 s flight: 1945 → 1945 at every sample; the
same pinch once the flight has landed: 1945 → 729. The fix (the flight is cut where the camera
is at the start of every gesture; desktop and phone) is told in the visual journal, round 5.7.
After: 1000 → 375 during a flight, then 375 → 141; the rubric's pinch passes in every later run.

## Desktop 1280 (sanity)

Rubric's desktop phase and `sheet.js`, baseline and final: 305 controls, HUD tools 468 × 114,
panel 3 502 px; Close `display: none`; overflow 0. The desktop states proper are in the visual
journal.

## Rubric, start to end of round 5

**The timing row is not a comparison** (load 4 at the baseline, 3 at the end); no round touched
start-up.

| | Baseline (0.7.5) | Final |
|---|---|---|
| Tap targets under 44 px | 0 / 67 · 0 / 80 · 0 / 24 | 0 / 67 · 0 / 80 · 0 / 24 |
| Horizontal scroll | 0 everywhere | 0 everywhere |
| Text under 16 px | viewer 46 %, panel 34 %, smallest 14 and 13 px | unchanged |
| Contrast | 0 / 0 | 0 / 0 |
| Console errors | 0 | 0 |
| Bytes on the wire, one visit | 624 910 | 614 261 (`app.js` 57 309 → 59 696, +2.4 kB; the saved view is smaller) |
| Interactive / first graph paint (DPR 3, CPU ×4) | 14.5 s / 23.3 s | 9.0 s / 16.3 s — not comparable |
| Pinch (rubric) | **fails** (1232 → 1232) | **passes** (2374 → 890) |
| Drag / search / note scroll / back / sheet actions | pass | pass |
| Exact tap, layout pinned · free | 8 / 8 · 4 / 4 | 8 / 8 · 8 / 8 |
| Tap 14 px beside, pinned · free | 6 / 6 · 3 / 3 | 6 / 6 · 6 / 6 |
| Empty background opens nothing | 3 / 3 · 3 / 3 | 3 / 3 · 3 / 3 |
| Exact tap after a real pinch | 4 / 4 · 4 / 4 | 4 / 4 · 4 / 4 |
| Sheet rows with the control covered, label not | 11 of 22 | **3 of 22** (cut by the foot's edge, none at its right end only) |
| Layout at CPU ×4: steps · residual speed at the stop | 10 · 52.6 | **303 · 0.010** |
| Pinch during a camera flight | undone | **zooms** |
| Desktop 1280 | — | same controls, boxes and computed styles |

| Subjective | Baseline | Final | Why |
|---|---|---|---|
| Readability | 4.5 | 4.5 | Unchanged text. |
| Thumb reach | 4.5 | 4.5 | Close settings is the whole width of the thumb's row. |
| Clarity | 5 | 5 | A pinch always zooms; the graph has finished moving when it stops. |
| Beauty | 4 | 4.5 | The foot of the sheet replaces the button that sat on a slider; a wide teal bar is a strong accent in landscape. |

## Lessons of round 5

1. **A rubric check that fails once at the baseline is a finding**: the pinch that "sometimes
   fails" was a gesture undone by a camera flight — a real fault with a window of under a second
   on a phone and of ten seconds on this renderer.
2. **Read the defaults of every stop condition** of a library's loop, not only the one that fires.
3. **State a cost when you take it, and it becomes the next candidate**: round 3 wrote "it covers
   the right end of one row"; this round only had to count it (11 of 22) to fix it.
4. **Give a cover its real extent in the metric**: the first count of "rows half covered" after
   the change was 3, not 0 — rows cut by the foot's top edge. A number that is not zero needs its
   reason written next to it, not a redefinition that makes it zero.
5. A phone-only change and a both-widths change can share one stack of commits when each pass
   names the commit it served: no merge, no "desktop sanity" guessed from a diff.

## Next ideas (after round 5)

1. **Confirm 5.6 and 5.7 on a real phone**: the layout's length at 30 frames a second (10 s
   expected), a pinch right after opening a note.
2. **The foot in landscape** is 812 px of teal: cap its width there and centre it.
3. **Stop the layout sooner on a very slow device**: an energy floor of 0.005 ends it in 230
   steps; judge the difference in the picture first.
4. Still open: keyboard for the search list, the glow floor on a real OLED screen, panel folding
   on a connected panel.

## Test suite at the end of round 5

Not run by the loop: it was cut off by the model usage limit after round 5 was committed. The full suite runs on release/0.7.6 instead.

---

# Round 6 (2026-12-11)

Sixth run of the viewer loop, phone and desktop on one branch (`feat/viewer6-loop`, from
`release/0.7.6`), the night of the first deployment on the owner's NAS: the aim is the first
impression of a person who opens it on a phone. It starts with a walk through the journey as a
designer (round 0, told in `LOOP-JOURNAL-VISUAL.md`, Round 6) and adds one score, **first 10
seconds** (1–5: does it look finished, is it clear what to do?), judged on the first screen with
no scroll. Same rubric, same instrument (Chromium build 1248, software WebGL, load 6–9 during the
round), knowledge-base copy `~/.memglow/eval/kb-2026-12-07` (543 notes drawn, 874 links).
Screenshots and data: `~/.claude/jobs/02575a2b/tmp/design/viewer6-loop/` (`base`, `final`).

## What the walk found on a phone

1. **A first visit after the set-up shows a form and no memory.** "What are your big themes?"
   comes up by itself: 893 px of a 844 px screen. The graph starts under the fold.
2. **Reading a hub starts with a screen of chips.** 24 linked-note chips of 44 px: 810 px. The
   note's text begins 1085 px into a 726 px sheet — none of it on the first screen — and reads as
   one grey block.
3. **The panel answers "this week", not "last night"**, and from the viewer it is behind the gear.
4. A new instance: the set-up's first step, nine rows in one column (622 px) — right for a phone;
   but a "Back" button shows on that first step.

## Baseline (release/0.7.6, commit cd9ee41)

Tap targets 0 / 67 viewer, 0 / 80 wizard, 0 / 24 panel; overflow 0 everywhere (390, 360,
landscape); viewer text 46 % under 16 px, none under 14; panel 34 % and 1 %, smallest 13 px;
contrast 0 / 0; errors 0; 8.9 screens (7 525 px), panel 6 975 px; drag, search with the keyboard
up (6 rows of 44 px, a row opens its note), note scroll, back, sheet actions 7 / 7: pass.
**The rubric's pinch: passed in a first run (1826 → 685), failed in the full pass (1784 → 1784)**
— see "The pinch" below. Added to the rubric this round (`probe.js`), with their baseline:

| | Baseline |
|---|---|
| First visit, themes tile: height · graph on the first screen | 893 px · 0 px |
| A hub found: chips · their height · the text starts at · text on the first screen | 24 · 810 px · 1085 px into a 726 px sheet · 0 px |
| Page header · stage top | 154 px · 194 |
| Door to the panel on the page | none (gear, then the sheet's sixth button) |
| Panel, first card: the last 24 hours in words | none |
| "Back" on the first step of the set-up | shown |
| First 10 seconds | first visit after set-up 2 · set-up done 4 · panel 4 |

## Rounds

One stack of commits; the desktop side of each is in the visual journal.

| # | Change | Phone: target, before → after | Verdict |
|---|---|---|---|
| 6.1 | Set-up step 1: tools three abreast from 900 px | not for the phone: list 622 → 622 px, same picture | kept |
| 6.2 | The themes screen that comes up by itself is one line | tile 893 → **179 px**; graph on the first screen 0 → **444 px**; both buttons 44 px | kept |
| 6.3 | A door to the control panel in the page header | none → a **44 × 44 moon** beside the title, its name kept for a screen reader; header 154 → 165 px | kept, cost stated |
| 6.4 | Panel: the last 24 hours in words | 0 → 3 named lines on the first card, 16 px, starting on the first screen; "and n more" a 44 px target | kept, cost stated |
| 6.5 | A note's linked notes fold to eight chips | chips 810 → **304 px**; the text starts 1085 → **579 px**; text on the first screen 0 → **146 px**; "+ 27 more." 44 px high | kept |
| 6.6 | The ring around a touched note keeps 44 px | desktop measure (scene); same code on a phone | kept |
| 6.7 | Tab icon and theme colour | no icon, no `theme-color` → the panel's dot; the browser bar takes the page background (#06140F) | kept |
| 6.8 | A note's titles, quotes and code get their weight | one block → bold titles (18.4 px), dim quotes, monospace code; text unchanged | kept |
| 6.9 | A hidden button is hidden | "Back" on step 1: shown (73 × 44) → gone | kept |

### Round 6.2 — the first visit shows the memory — KEPT

- **Change**: come up by itself, the themes screen is its title, one sentence ("5 groups found
  in your notes: Family, Work, Home, Tech, Archive.") and two buttons; asked for (Settings,
  step 3 of the set-up, "Choose what to protect") it is the whole form (`zonesFolded`,
  `zonesFoldLine`, pure, tested; two texts, eight languages; the sentence is 16 px on a phone).
- **Measured** (`probe.js`, 390 × 844): tile 893 → 179 px; stage top 1103 → 400; graph on the
  first screen 0 → 444 px. "Choose what to protect" (224 × 44): the whole form, focus on its
  first box. "Not now" (89 × 44): tile gone, stage top 205. Overflow 0.
- **Subjective**: first 10 seconds, first visit 2 → 4.

### Round 6.3 — the panel is one tap away — KEPT

- **Change** (DOOR block, last in `app.css`, phone query): the header's link to the panel is a
  round 44 px button with a moon, at the right of the title; its text ("Control panel") is
  clipped, not removed. The sheet's "Control" button stays.
- **Measured**: 44 × 44 at x = 330, y = 24; tap targets 0 / 68 under 44 px at 390, 360 and in landscape (the door is the new control); overflow 0.
- **Cost, stated**: the title's row is 44 px instead of 33: header 154 → 165 px, stage top
  194 → 205. The graph tile (525 px) is still whole on the first screen.
- **Honest limit**: a moon says "night", not "panel", to someone who has never seen the panel.
  A word would not fit beside the title at 390 px.

### Round 6.4 — last night, in words — KEPT

- **Change**: the panel's first card lists what was changed in the last 24 hours, newest first,
  by note (visual journal, 6.4). On a phone: 16 px lines, 14 px times, the "and n more" link a
  44 px target (same rule as the verdict's link).
- **Measured** (`panel.js`, canned week, 390 × 844): the block starts at y ≈ 670 of the first
  screen; overflow 0; small targets 0; panel type and tap numbers of the rubric
  unchanged — 0 / 24, 34 % under 16 px, smallest 13 px, contrast 0 / 115 (the rubric's panel is not connected to a memory server and shows no such block: its own numbers cannot move).
- **Cost, stated**: the canned panel is 11 205 → 11 504 px long (+299 px, +2.7 %) when three
  things changed in 24 hours; +0 when nothing did.

### Round 6.5 — the note's text on the first screen — KEPT

- **Change**: `liensMontres` (pure, tested): eight chips and "+ n more."; a tap unfolds every
  linked note in place, focus on the first new one.
- **Measured** ("The family", 47 links, sheet of 726 px): chips 24 → 9; 810 → 304 px; text
  starts 1085 → 579 px; text on the first screen 0 → 146 px (five lines at 16 px). Unfolded: 35
  chips, the focus on a chip. The rubric's long note (no links): 16 px, 86 % of the screen,
  28 lines visible, as before.
- **Subjective**: readability 4.5 → 5 with 6.8 (a note reads from its first screen, with titles).

## The pinch

The rubric's pinch passed in a first baseline run (1826 → 685), failed in the baseline's full pass
(1784 → 1784) and passed in the final pass (1945 → 729). Round 5 met the same symptom and named
a camera flight; that fix is in, so the trigger had to be named again. `pinch.js` on the final
commit, the pinch as the first touch of the visit: the camera stays at 1784 through all twelve
samples; the same pinch a moment later, elsewhere: 1784 → 669. The event trace of the first:

- the script had found **no free start point** and used its fallback (195, 300): with the whole
  memory framed in a 358 px tile, no two points 60 px apart are 26 px clear of every bubble;
- the first finger therefore came down **on a bubble**; the second finger raised no `start` on
  the orbit controls, no `change` followed, and the gesture ended with the library's made-up
  `pointerup` without an id — its end-of-drag signature (visual journal, round 3.4).

So: a pinch whose first finger lands on a bubble drags that bubble and does not zoom. Round 1
wrote this down as existing behaviour for a scripted gesture; what the trace adds is how likely
it is on a first visit — the automatic framing packs every note into the tile, and by arithmetic
(543 bubbles about 5 px wide in a disc some 300 px wide) bubbles cover roughly a sixth of it. Same code on the baseline and on the final commit: not
caused by this round, not fixed by it (the fix reaches into the vendored drag controls, and this
round could not have measured it on a real finger). It is next idea 1.

## Desktop 1280 (sanity)

Rubric's desktop phase, baseline and final: 305 → 306 controls (the door), HUD tools 468 × 114, panel
3 502 px, overflow 0 in both. The desktop states proper are in the visual journal.

## Rubric, start to end of round 6

**Timing was not measured** (no change touches start-up; the machine ran at load 6–9).

| | Baseline (0.7.6) | Final |
|---|---|---|
| Tap targets under 44 px | viewer 0 / 67 · wizard 0 / 80 · panel 0 / 24 | 0 / 68 · 0 / 80 · 0 / 24 |
| Horizontal scroll | 0 everywhere | 0 everywhere |
| Text under 16 px | viewer 46 %, panel 34 %, smallest 14 and 13 px | unchanged |
| Inputs under 16 px | 0 | 0 |
| Contrast | 0 / 0 | 0 / 0 (wizard 0 / 183: "Back" is gone) |
| Console errors | 0 | 0 |
| Page length at 390 px | viewer 7 525 px (8.9 screens) · panel 6 975 px | 7 536 px (8.9) · 6 975 px |
| Page header · stage top | 154 px · 194 | 165 px · 205 (the door's row; the 525 px tile still whole on the first screen) |
| First visit, themes tile · graph on the first screen | 893 px · 0 px | **179 px · 444 px** |
| A hub found: chips' height · the text starts at · text on the first screen | 810 px · 1085 px · 0 px | **304 px · 579 px · 146 px** |
| Door to the panel on the page | none | **44 × 44, beside the title** |
| Panel, first card: the last 24 hours in words | none | **3 named lines, on the first screen** |
| "Back" on the first step of the set-up | shown | **gone** |
| Tab icon · theme colour | none | the dot · #06140F |
| Pinch (rubric) | fails in the full pass, passes in another run | passes — see "The pinch": the trigger is a bubble under the first finger, on both commits |
| Drag / search with the keyboard up / note scroll / back / sheet actions 7 of 7 | pass | pass |
| Taps (`taps3.js`, layout pinned) | — | exact 8 / 8 · 14 px beside 6 / 6 · empty background 3 / 3 · after a real pinch 4 / 4 (as round 5: 8 / 8, 6 / 6, 3 / 3, 4 / 4) |
| Desktop 1280 | — | 306 controls, same HUD box, same panel |

| Subjective | Baseline | Final | Why |
|---|---|---|---|
| Readability | 4.5 | 5 | A hub's text starts on the first screen and has titles; the panel says last night in sentences. |
| Thumb reach | 4.5 | 4.5 | The new door is at the top right — reach was not its aim; the sheet's button is still under the thumb. |
| Clarity | 5 | 5 | Unchanged gestures; the first visit says what was found and offers two buttons. |
| Beauty | 4.5 | 4.5 | The folded tile and the moon are of a piece with the chips; nothing else moved. |
| **First 10 seconds** — first visit after set-up | 2 | 4 | The memory is on the first screen, under one sentence and two buttons. |
| **First 10 seconds** — set-up done | 4 | 4 | As it was; the tab and the browser bar are dressed. |
| **First 10 seconds** — panel | 4 | 4.5 | Week in the title, last night in words on the first screen. |

## Lessons of round 6

1. **Measure "what is on the first screen" as a number of pixels of the thing the page is for**
   (graph on screen, note text on screen). Both were 0 on a phone and no rubric line said so:
   tap targets, type and contrast were all perfect on a screen that showed the wrong thing.
2. **A screen that comes up by itself owes the reader less than one he asked for**: one line and
   two buttons, the form one tap away.
3. **State the cost of a door**: 11 px of header. A cost written down is the next round's
   candidate (round 5's lesson 3).
4. **A probe that waits a fixed time measures the machine** — two baseline boxes were empty at
   3.5 s. Wait for the element.

## Next ideas (after round 6)

1. **The set-up on a phone**: step 1 still hides the graph (nine rows, 622 px). Two columns of
   44 px rows would halve it; or the wizard as a sheet over the graph.
2. **The door's meaning**: a word under the moon, or the moon with a count ("3") when something
   changed overnight.
3. **The open note's description** clamped to three lines with "more".
4. **Confirm on a real phone**: the folded tile, the door, the ring's 44 px, and — still open
   from round 5 — a pinch right after opening a note.
5. Still open: keyboard for the search list, the glow floor on a real OLED screen, panel folding
   on a connected panel, the foot of the sheet in landscape.

## Test suite at the end of round 6

`npm test`, once, on the final tree (commit ce8d0f1): 1234 tests, 1234 pass, 0 fail. Nine tests were
added by this round (listed in the visual journal); two are in `mobile.test.js`: the door in the
header, and the tab icon with its theme colour. `CHANGELOG.md` was not touched.
