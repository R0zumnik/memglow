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
