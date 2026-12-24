# UX redesign — the "alive" layer (area: live) — journal

Area `live` of the "Souffle" redesign (`docs/DESIGN-DIRECTION.md` § 9). Files owned:
`public/live.js`, `public/live.css`, `test/ux-live.test.js`; the area's words are the `live.*`
keys, placed after `"shell.justNow"` in the eight language files. Nothing else was edited.

What the owner asked for: something *more alive* — when an assistant reads, searches or writes,
one sees who, what and where; calm at rest; still under reduced motion; cheap. No stars.

## Instruments

Harness: `~/.claude/jobs/02575a2b/tmp/design/ux-live/` (port 4885, its own copy of the knowledge
base — never production).

- **`bench.js` — the light bench.** The real `tokens.css`, `shell.css`, `live.css`, `core.js`,
  `live.js`, `i18n.js` on a page *without the WebGL graph*: a fake `memglow.stage` (20 notes of
  the day, 300 old ones), events sent on the bus. A picture costs 3 s instead of 3 minutes, so a
  movement can be photographed: the bench slows the page's animations to 2 % (CDP
  `Animation.setPlaybackRate`) and the layer's timers × 8, and reads each state *in the same
  call that caused it*. Scenarios: 1440 dark / light, 390 dark / light, reduced motion, French,
  no change at all (dark / light), first visit ever, back after three days. Per state: console
  errors, overflow, contrast of the layer's text, targets < 44 px, the stage's box, the running
  animations (and which loop).
- **`cpu1440`** — same page, real time, no picture: main-thread share over 10 s at rest, during
  a burst (40 activity events and 10 file changes) and after it, against the foundation's
  `live.js` (`base`), same run.
- **`real.js`** — the real viewer with the graph, a real `POST /api/activity` and a real file
  appended in the local copy. Few pictures (each costs minutes on this machine).
- `test/ux-live.test.js` — the pure pieces and the rules of the two files.

## Baseline (the foundation, d128c62)

The block listed the notes changed in 24 hours (rebuilt at each change, no movement), the bar
said the sentence, the dot beat. `#mg-live` was empty. Nothing said what was new since one last
looked, who had been there, or where a change sat in the day; the dock said "Waiting for a read,
a search or a write…" under it. CPU at rest on the bench: 5.5 % main thread, 0 layout.

## Round 1 — the day's story, the toast, the visit — KEPT (b48d320)

**What.**
- *The sentence.* "**20** notes changed · 7 since your last visit": the figure counts up.
- *The ribbon.* The period from left to right, one mark per change in its theme's colour, piled
  when a quarter of an hour holds several (4 at most, the newest kept); the part since the last
  visit is softly lit behind a dashed line. A new mark grows once.
- *Who is here.* One pill per assistant heard in the last quarter of an hour, its dot in the
  colour of its last act (read / search / write); full ink while at work (two minutes), quiet
  ink after. No number: the age is in the title.
- *The rows.* Kept, moved and updated in place (FLIP through `memglow.motion.flip`), never
  rebuilt: the touched note glides to the top and flashes once. Two lines: name, then theme and —
  when an assistant's write was reported within ten minutes of the file's date — its name in the
  write's colour. "Since your last visit" / "Earlier" headings.
- *The toast* (`#mg-live`, under the bar): "Claude Code is writing / **Trip to Japan** / ● Family".
  One at a time; a following event changes its words in place. A click asks
  `memglow.stage.open(id, true, diff)` — the stage opens the note and aims the camera at its
  bubble, the live layer never moves the camera itself. With a note open it sits against the
  note's page, clear of the counters.
- *Since your last visit.* A marker kept on the device (`memglow.live.visit`): a reload within
  30 minutes keeps it; coming back after a real absence (a new load, or the tab shown again)
  moves it to when one left. Away for more than a day: the block becomes "Since your last
  visit" and tells that whole period (14 days at most).
- *Rest.* Nothing changed: one sentence, an empty ribbon, one quiet line; the empty "Live
  activity" journal steps aside instead of saying "Waiting…".
- *A burst* says one thing at a time (700 ms apart), a write on screen is not pushed out by a
  read; a hook's write and its file's own change flash the row once.
- *Screen readers*: one announcement per event; replayed history, the minute's redraw and the
  return to rest are silent (`aria-live="off"` while they are written).

**Measured (bench).**

| Check (§ 9) | Result |
|---|---|
| Within 1 s the bar names the assistant and the note, the row is on top | in the same task as the event (read in the call that sent it) |
| Back at rest | 6.0–6.2 s on a quiet run (7.9 s once, machine at load 20) |
| Looping animations at rest | 1 (`mg-breathe`, the brand's dot) — before, during and after |
| Stage box before / after an event | unchanged (`0,56,1092,844`; phone `0,56,390,700`) |
| Console errors | 0 in the ten scenarios |
| Contrast, layer's text, both themes | 0 failing at rest and settled; 4.34:1 on the row's age *during* its 900 ms flash |
| Targets < 44 px in the layer | 0 (rows 44 px, toast 52 px) |
| Overflow | 0 at 1440 and 390 |
| Reduced motion | same texts, 0 animation started |
| No change in 24 h | "Nothing changed. The memory is at rest." + one line |

CPU, main thread, same run (machine loaded, 2 cores — the ratio matters, not the figure):

| | foundation | this round |
|---|---|---|
| at rest, 10 s | 5.5 %, 0 layout | 5.7 %, 0 layout |
| burst: 40 events + 10 changes | 43.7 % (layout 4.7, style 11.1) | 50.6 % (layout 9.8, style 15.2) |
| after the burst | 0 layout | 1 layout |

The burst costs more — there is more to draw — and nothing remains afterwards. One thing was
taken back: every movement forced its own layout (`motion.play` reads `offsetWidth`); the
movements of one event now start together in a microtask, after everything it wrote.

**Kept / reverted inside the round.**
- A ring on the dot of every new row — reverted: when everything is new, everything wears a ring.
  The heading says it once.
- "Claude Code · 1 minute ago" in the pills — reverted: three pills took three lines. Name only.
- The lit zone on an empty ribbon — removed: light on nothing.
- A toast on the left when a note is open — moved: the counters are there.

## Round 2 — the toast on the dock's side of the scene — KEPT (150a4d8)

**Why.** The first picture of the real page (1280 × 800): centred under the bar, the toast
touched the legend's row — the legend reaches x = 490 and the bench has no legend. On a phone the
toast was cut after "Claude Code is wr…": `left: 50%` halves the room a shrink-to-fit box gets.

**Change.** Top right of the scene, beside the row it announces; `width: fit-content` between
both edges on a phone. **Check** (real page, `real2/real1280-write.png`): toast at
`546,72,370,54`, the scene's controls end at x = 484; phone toast 212 px, whole sentence.

## Round 3 — a note is open: the toast goes to the foot of the free part — KEPT

**Why.** Second picture of the real page, after clicking the toast (the stage opened the note and
flew the camera to its bubble — the cooperation asked for): the next toast, against the note's
page, lay across the legend. With a note open at 1280 the free part of the scene is exactly the
500 px the note's page leaves to the counters, the legend and the search; there is no room at the
top. **Change.** With `mg-note-open` (641 px and more) the toast sits at the foot of the free
part, 64 px up (above the hint), against the page.

## Lessons

1. **Build the instrument that fits the layer.** The first pass used the real page: 25 minutes
   for five pictures, and every "frame" was three minutes after the event. The layer does not
   need the graph to be judged; a page without it gave ten scenarios in the time of one.
2. **Hold the clock, then look** (visual round 5's lesson 4, again): slow the animations and the
   timers rather than race the screenshot.
3. **Read a state in the call that causes it.** A wait between the event and the audit measures
   the machine.
4. **A mark on everything marks nothing** (the rings).
5. **The bench has no neighbours.** Both placement faults (the legend, twice) were invisible on
   the page without the graph's controls: one real picture per placement, however dear.
6. **A pointer left where one clicked is still "hovering"**: the toast first waited for ever
   under a parked pointer. Hover and focus now hold it four times longer, never for ever.

## Requests for the frozen files / other areas

- **stage** (`app.js`): `memglow.stage.locate(id) → { x, y, visible }` (the bubble's place in the
  scene, in px) would let the toast draw a thread to the bubble being written. Not built: no
  reaching into the stage.
- **note** (`note.css`): `live.css` repeats the note page's width in `--live-note-w` to keep the
  toast clear of it. A shared token (`--mg-note-w`) in `tokens.css` would remove the copy.
- **shell**: on a phone the pulse sentence is cut after "Claude Code is wr…" (the bar's two
  buttons take the room); the toast says it whole.
- Not done: goal 5 (Night Shift's last night in one line in the dock) — it needs the panel's
  data on the viewer page.

## Test suite at the end

`npm test`: 1271 tests, 1271 pass, 0 fail (19 minutes). A first run, made while the real page was
being photographed (load 17), failed two timing tests of the memory server
(`fix-0410-7`, `startup-0410-2`); alone, and in the final run, both pass. The harness server
(port 4885) was stopped by PID.
