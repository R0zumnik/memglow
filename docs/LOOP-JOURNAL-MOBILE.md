# Mobile improvement loop — journal

A loop on the *phone* experience of the viewer (`memglow serve`: the graph, note reading, search,
the Night Shift panel, the first-run wizard). Same method as `LOOP-JOURNAL-VISUAL.md`: one change
per round, measured with a fixed rubric before and after, kept only if the targeted score improves
and nothing objective regresses (phone, plus a desktop sanity picture at 1280 px).

Owner's constraints: easy to read, easy to touch, smooth — and **no stars or starfield anywhere**.
Changes stay phone-only where possible (media queries, touch handlers), because two other loops
work on the desktop visuals and on the panel wording at the same time.

**State of this journal: three rounds measured and kept, then the loop stopped.** During round 4
the headless Chromium used as the instrument disappeared from the machine (see "Why the loop
stopped"). Rounds 4 to 7 exist as patches that were *not* committed, because they could not be
measured to the end.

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
  The whole-visit figure in a browser was not re-measured (see "Why the loop stopped"); from the
  per-answer figures it should be near 0.66 MB, down from 1.01 MB.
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

### Round 4 — a tap beside a bubble opens the nearest note — NOT KEPT (unverified)

- **Why**: a tap 14 px beside a note never opened it. A fingertip covers about 48 px; a bubble
  is 4 to 12 px wide.
- **Change** (patch, not committed): on a *touch* tap that hits the background, the visible note
  nearest to the finger within 24 px on screen is opened (`plusProche`, pure, tested); a mouse
  click is unchanged.
- **Measured**: tap beside a note 0 of 3 → opens at the first try; exact tap opens at the first
  try (was the second). **But in the same run the pinch and the one-finger drag moved the camera
  by exactly zero**, where both passed at baseline.
- **Reading, not proof**: the change only acts inside the background-click callback, and "exactly
  zero" is what the existing behaviour gives when a gesture *starts on a bubble* (the bubble is
  dragged and the camera is locked — "drag a bubble to move it"). In that run the first-visit
  framing had put the brightest hub at the centre of the tile, exactly where the script starts
  its gestures. The check to settle it — the same gestures started from a point with no bubble
  under it, on both builds — was written (`dbg.js`) and could not be run: the browser was gone.
- **Decision**: an interaction check went from passing to failing and the cause is not proven,
  so by this loop's own rule the change is not kept. It is saved as a patch to re-measure.
- **Lesson**: a scripted gesture needs a start point chosen like the tap targets were — by what
  is under it — not "the centre of the canvas". The baseline passed by luck of the layout.

## Why the loop stopped

At 09:46:42 (machine time), while round 4 was being measured, `~/.cache/ms-playwright/` — the
Chromium builds every loop on this machine uses — was removed. Not by this loop: its only
deletions are inside its own scratch folder. No other browser is installed. Downloading and
reinstalling a browser on a shared machine, minutes after someone removed it, is not this loop's
decision to take, so nothing further could be measured — and nothing unmeasured was committed.

## Prepared, not measured, not committed

In `/home/node/.claude/jobs/02575a2b/tmp/design/mobile-loop/drafts/`:

| File | What it does | Target |
|---|---|---|
| `round-4-fat-finger-tap.patch` | Round 4 above (app.js + test) | tap beside a note |
| `round-5-touch-targets-viewer.patch` | a TOUCH block at the end of `app.css`: 44 px buttons, chips, magnifier, gear, legend filters, cost rows, "Sections" summaries, wizard rows | 298 / 300 tap violations |
| `round-6-touch-panel.append-to-panel.css` | the same for the Night Shift panel bar and buttons, and 16 px fields in landscape | 14 / 24 violations; 7 inputs that zoom in landscape |
| `round-7-type-scale.append-to-app.css` | one phone type scale (16 / 15 / 14 / 13) instead of nine sizes from 11 to 15 px | 100 % of characters under 16 px |

Each is one round: apply, run `measure.sh round-N skip,phone,desktop` (statics) or
`skip,inter` (gestures), keep or drop.

## Rubric, start to end

| | Baseline | After round 3 |
|---|---|---|
| Tap targets under 44 px (viewer / wizard / panel) | 298 / 311 / 14 | unchanged (not targeted yet; note Close now 96 × 48) |
| Horizontal scroll | 0 | 0 |
| Text under 16 px (viewer) | 100 % of characters | unchanged on the page; **the note is 16 px** |
| Inputs under 16 px | 0 portrait, 7 panel landscape | unchanged |
| Interactive / first graph paint (CPU ×4) | 38.6 s / 80.2 s | not re-measured |
| Long tasks | 32, 35.6 s blocking | not re-measured |
| Bytes on the wire | 1 007 775 (JSON part 259 kB) | JSON part **84 kB** by curl; whole visit not re-measured |
| Console errors | 0 | 0 |
| Contrast | 0 viewer, 2 panel | unchanged |
| Tap on a note / beside it | opens / never | unchanged (round 4 not kept) |
| Long note | 13 px, 36 % of the screen, 15 lines | **16 px, 86 %, 28 lines** |
| System back | leaves the page | **closes the note or the sheet** |
| Pinch, drag, search with keyboard, note scroll | pass | pass (pinch and drag last verified at baseline; untouched by rounds 1–3) |

| Subjective | Baseline | After round 3 | Why |
|---|---|---|---|
| Readability | 2 | 3.5 | A note now reads like a page; everything around it is still 11 to 15 px. |
| Thumb reach | 2 | 2.5 | Close is under the thumb and back works; Themes, search and Settings are still at the top. |
| Clarity | 3 | 3.5 | Open and close behave like a phone app; the page is still 26 screens long. |
| Beauty | 3.5 | 3.5 | Untouched: the centre still burns to white at DPR 3. |

## Lessons carried forward

1. Measure bytes per answer, not only the total: a "done" total hid 375 kB of raw JSON.
2. Check what an overlay is positioned against before sizing it (the sheet inside the tile).
3. In `app.css`, a phone rule above a base rule of the same weight is dead. Phone blocks go last,
   and a rule that "is there" has to be seen applied (computed size), not read.
4. Suspect the harness at baseline as much as after a change; open the screenshot before the log.
5. A gesture script needs a start point chosen by what is under it. "The centre" passed by luck.
6. Pause the graph loop (`pauseAnimation`) for every check that does not need the canvas: the
   interaction pass went from an hour to four minutes. And run the server from a *snapshot* of
   the worktree, so the next round can be written while the current one is measured.
7. The instrument is a dependency like any other: this loop lost its browser mid-run. Note what
   it is, where it lives and who else uses it at the top of the journal — and never kill
   processes by a name pattern on a shared machine; record the PIDs you start and kill those.

## Next ideas (after the four prepared rounds)

1. **Memory cost on a phone**: 26 screens, 119 rows and 132 "Copy prompt" buttons. Show the top
   five and fold the rest — the single biggest gain in clarity left.
2. **Tools under the thumb**: Themes, search and Settings in a row at the *bottom* of the graph
   tile on a phone; the action buttons (Recenter, Control…) first in the Settings sheet instead
   of last (CSS `order`).
3. **Search results as a list**: 44 px rows of matching notes under the field instead of the
   native `<datalist>`, which a phone shows poorly.
4. **Glow by density**: at DPR 3 the cluster centre burns out; lower the bloom strength in the
   phone layout, judged on a real phone or a GPU machine.
5. **`/api/cost` is fetched twice** per visit (once by `cost.js` on load, once on
   `memglow:pret`): one fetch saves 40 kB and a JSON parse of 187 kB on the phone.
6. Re-run the timing pass (DPR 3, CPU ×4) on a machine with a GPU; here it measures the software
   renderer.

## Test suite at the end

`npm test`, once, on the three kept rounds: 1146 tests, 1146 pass, 0 fail. Two tests were added by
this loop (gzip of JSON answers in `server.test.js`; the back button in `mobile.test.js`).
