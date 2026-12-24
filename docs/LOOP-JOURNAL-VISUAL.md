# Visual improvement loop — journal

An overnight loop on the *visuals* of the viewer (`memglow serve`: `server.js` + `public/`): the
graph, the first-run wizard, the Night Shift panel. One change per round, measured with the same
rubric before and after, kept only if the targeted score improves and nothing objective regresses.

Owner's constraints: genuinely beautiful, readable, fast — and **no stars or starfield anywhere**.

## The fixed rubric

Measured with headless Chromium (Playwright, software WebGL) against a copy of the real knowledge
base: 543 notes, 874 links, five themes (family, work, home, tech, archive), wizard done.

Objective:

| Metric | How |
|---|---|
| First graph paint | ms from navigation to the first frame with ≥ 20 WebGL draw calls |
| Interactive | ms from navigation to `memglow:pret` (graph data in, controls live) |
| Frame cost | WebGL draw calls per frame (median) while idle, panning, zooming — deterministic; frame time (rAF sampling) is recorded too but the test machine is a shared 2-core NAS rendering in software (≈1 fps, load 5–6), so frame time only counts when it moves by more than 25 % |
| Bytes | raw and transferred (gzip) size of the page's JS, CSS and graph JSON |
| Console errors | count, all pages |
| Contrast | WCAG ratio of every visible DOM text node (4.5, or 3 for large text); canvas labels judged on the screenshot |
| Layout | horizontal overflow at 1280 px and 390 px |
| Keyboard focus | focusable elements reached by Tab without a visible indicator |
| Stars | none drawn (owner's rule) |

Subjective, 1–5, from the screenshots, one sentence each: **hierarchy**, **readability** (labels
and density), **coherence/beauty**, **next step** (clarity of what to do next).

A regression is: a console error, a new contrast or overflow failure, +10 % draw calls per frame,
+10 % bytes transferred, or a subjective score going down.

Known measurement artefacts (not counted): the headless machine has no `system-ui` font, so the
screenshots fall back to a monospace face; the Night Shift panel's "contrast failures" on its hero
(ratio 1.02) are text over a gradient the script cannot read; the "Themes" chip shows its focus
ring on the inner chip, which the script does not see.

## Baseline (0.7.1 + eval tooling)

| | Value |
|---|---|
| Interactive / first graph paint | 7.1 s / 16.0 s (software GL, loaded machine) |
| Draw calls per frame | idle 1920 · pan 1991 · zoom 1743 |
| Frame time (median) | idle 1617 ms · pan 2517 ms · zoom 2100 ms |
| Bytes, raw | own JS 269 kB · graph bundle 1416 kB · CSS 38 kB · graph JSON 220 kB — **no compression at all** |
| Console errors | 0 |
| Contrast (DOM) | viewer 0 / 626 failing (min 5.34) · wizard 0 / 630 · panel: 2 real (danger buttons 2.41 light, 2.83 dark) |
| Overflow | 0 px at 1280 and 390, viewer, wizard and panel |
| Focus | visible everywhere (22 / 22 viewer) |
| Stars | **drawn** on the default "Deep" and on "Night blue" backgrounds |

| Subjective | Score | Why |
|---|---|---|
| Hierarchy | 3 | The graph dominates once set-up is done, but the counters and the legend sit straight on the bubbles with no backing, and the first run stacks a full-width tile that pushes the graph under the fold. |
| Readability | 2 | Not one name is readable: note names are off by default and the sub-theme names render as 3-pixel marks at the opening zoom, so the clusters are anonymous. |
| Coherence / beauty | 3 | Theme colours and glow work well together; the star dust breaks the owner's rule and the graph is cropped by the stage on three sides. |
| Next step | 3 | Search and Settings are visible; the zones tile says "Nothing protected yet" while every box is ticked. |

## Rounds

### Round 1 — no star dust on any background — KEPT

- **Why**: the default "Deep" background and "Night blue" drew seeded star dust; the owner asked
  for no stars anywhere. A rule broken is worth more than any polish.
- **Change**: `dessinerFond()` draws the gradient, the vignette and the anti-banding dither, and
  nothing else; the `etoiles` / `teinteEtoile` preset fields are gone; a test asserts it.
- **Measured**: stars drawn → none. Draw calls per frame 1920 / 1991 / 1743 → 2014 / 2039 / 1979
  (a background texture cannot add a draw call: this is the run-to-run spread, ≈ ±7 %, since the
  camera turns and the layout settles differently — noted for later rounds). app.js −864 bytes.
  Errors 0, contrast 0 failing, overflow 0.
- **Subjective**: coherence 3 → 3.5 (the background is now a calm, clean gradient that lets the
  theme colours carry the picture). Others unchanged.
- **Lesson**: read the drawing code before trusting a screenshot — the dust was too faint to spot
  at 1× in a screenshot, but it was there on every load; a rule like "no stars" needs a test, not
  an eyeball.

### Round 2 — gzip for the text assets and the graph — KEPT

- **Why**: the server sent everything raw: 1.99 MB for the viewer page (three.js bundle, own
  scripts, CSS, English strings, graph JSON). On a phone over a tunnel that is the whole wait.
- **Change**: `server.js` gzips static text assets (compressed once, kept in memory, keyed by
  size + mtime) and `/api/graph`, only when the client sends `Accept-Encoding: gzip`;
  `Vary: Accept-Encoding`; fonts (woff2) and the SSE streams untouched; no new dependency (zlib).
- **Measured** (curl, same server): viewer page transfer 1 989 708 → 520 252 bytes (−74 %);
  bundle 1416 → 381 kB, app.js 136 → 42 kB, graph JSON 219 → 35 kB; panel's control.js 89 → 26 kB.
  Inflated bytes identical to the files. Nothing visual changes, so the subjective scores stand.
- **Lesson**: the biggest "fast" win was not in the renderer at all — measure bytes on the wire
  before touching draw calls. A browserless measurement (curl) was enough and cost seconds, where
  a browser pass on this machine costs fifteen minutes: pick the cheapest instrument that can see
  the change.

### Round 3 — sub-theme names readable at every zoom, never overlapping — KEPT

- **Why**: readability was the lowest score (2). The 51 sub-theme names were drawn at a fixed
  world size: 3 px tall at the opening zoom, so no cluster could be told from another.
- **Change**: each sub-theme name keeps a minimum on-screen height (11 px, up to 16 px for the
  biggest groups) and is lifted above its bubble; every 200 ms the names' screen boxes are sorted
  by group size and a name that would touch a kept one fades out (`hauteurNom`, `pxNomRelais`,
  `desencombrer` — pure, tested). No new draw call: the sprites already existed.
- **Measured**: draw calls per frame 2014 / 2039 / 1979 → 1983 / 2029 / 1962 (within the spread);
  frame time 2533 / 2783 / 3250 ms → 1633 / 2350 / 1733 ms (machine load, not the change); errors
  0; contrast 0 failing; overflow 0; app.js +4.1 kB raw (+1.2 kB gzipped).
- **Subjective**: readability 2 → 3.5 (about thirty cluster names can be read at the opening zoom:
  Housing, Heating climate, Mac, Xy tickets…); hierarchy 3 → 3.5 (group names now sit above the
  dots as a second level). Still weak: a name over a dense hub ("Mac") is washed out by the glow,
  and one-note groups ("Abc", "Extra") add noise.
- **Lesson**: the labels existed all along — the fault was a world-space size on a view that opens
  zoomed out. Check what size a thing is *on screen* at the default camera before adding anything
  new; a screen-space floor fixed it with zero extra geometry.

### Round 4 — a backing behind the names (KEPT) and behind the counters/legend (REVERTED)

Two changes tried together under one aim, "text over the graph stays readable"; judged apart.

- **Kept — names**: each sub-theme name is drawn on a rounded, 62 %-dark backing (78 %-white on
  "Light") instead of a blurred shadow, and a group of one or two notes no longer gets the
  on-screen floor (its name shows when the camera comes close, as before round 3).
  Readability 3.5 → 4: the names read as crisp tags over links and bubbles; the overview shows
  ≈ 25 names instead of ≈ 35, the lost ones being one-note archive groups. Still weak: "Mac",
  on the brightest hub, is half-washed by the glow.
- **Reverted — a dark card behind the counters, legend and search** (desktop). It did make that
  text readable on the "Light" background, where it is pale ink on a pale sky. But on the default
  dark background it was a 460 × 208 px slab over 12 % of the stage, with bubbles and names
  ghosting through it, and the legend wrapped to two lines: hierarchy 3.5 → 3, beauty down.
  A targeted score went down → reverted.
- **Measured** (both changes on): draw calls 1983 / 2029 / 1962 → 1970 / 1952 / 1707; first paint
  10.3 s, interactive 6.2 s (first valid timing since the baseline: the probe had been silently
  blocked by the page's CSP, see lesson); contrast 0 failing; overflow 0.
  One `TypeError: Cannot read properties of undefined (reading 'x')` appeared once in this run;
  two dedicated replays of the same gestures (pan, zoom, background switch, Tab) with a stack
  trace armed did not reproduce it. Not attributed; watched in the following rounds.
- **Lessons**: (1) one aim is not one change — bundle two and the verdict has to be split by eye;
  measure them apart next time. (2) A fix for a rare mode (Light) must not tax the default one:
  the right fix for Light is to change the ink there, not to put a card everywhere. (3) The timing
  probe returned 0 for two rounds because `waitForFunction` is refused by `script-src 'self'`;
  an instrument that fails silently is worse than none — it now polls with `evaluate`.

### Round 5 — i18n.js gets a real cache fingerprint — KEPT

- **Why**: the resource timeline of the page (taken to find where the 6 s before "interactive"
  go) showed `/i18n.js?v={{v:i18n.js}}`: the placeholder pattern accepted letters only, "i18n"
  has digits, so the URL kept the literal placeholder — and any URL with `?v=` is served
  `immutable` for a year. After an upgrade a browser would keep the old i18n.js: missing strings,
  wrong language list.
- **Change**: the pattern accepts digits (as the panel's already did); a test asserts every asset
  URL of the page ends with a 10-hex fingerprint. (The one-line server fix went out in the
  round 4 commit by mistake; this round's commit carries its test.)
- **Measured**: asset URLs with a placeholder 1 → 0. Nothing else moves.
- **Lesson**: a timeline read for speed surfaced a correctness bug — when a measurement shows
  something odd that is not what you were looking for, stop and read it. Also: stage files by
  name (`git add <file>`), never `-A`, when two rounds overlap in the working tree.
- Same timeline, on speed: the scripts arrive in 0.45 s and the graph JSON in 0.5 s; the 4.3 s
  from "graph received" to "interactive" and the 4 s more to first paint are frames of the software
  renderer (≈ 1 s each), not downloads. An experiment that switched off bloom and MSAA gave
  1550 → 750 ms per frame once, 1050 ms the next minute with *fewer* objects: with a load of 4–6
  on two cores the frame time here cannot rank renderer changes. Left for a machine with a GPU.

### Round 6 — the first visit frames the whole graph — KEPT (second attempt)

- **Why**: on a first visit (no camera saved yet) the library opens at a distance guessed from the
  number of notes; with 543 notes the graph was cut by the stage at the top and the bottom, and
  stayed so until the person found "Recenter".
- **Attempt 1 — the library's `zoomToFit` — rejected**: it frames the bounding box of everything,
  stragglers included: the graph shrank to the middle third of the stage (≈ 330 × 390 px of
  1246 × 576), names piled up, readability 4 → 3.
- **Attempt 2 — kept; what differs**: own framing (`cadrage`, pure, tested): centre = mean of the
  visible notes, radius = the sphere holding 95 % of them, distance so that sphere fills the
  smaller side of the stage; the viewing direction is kept. Applied twice while the layout spreads
  and once when it settles — only until the person touches the view, never when a camera is saved.
- **Measured** (fresh instance, stage screenshot 100 s after load, same moment before/after):
  cropped on two sides → whole graph in view, filling the height, clear of the counters and
  search. No console error. Tests 19 / 19.
- **Subjective**: coherence 3.5 → 4 (the picture is composed instead of cut); hierarchy 3.5 → 4
  (counters and legend no longer sit on bubbles at the opening view); readability stays 4.
- **Lesson**: "fit to view" is not one thing — fitting the box of *everything* lets five stragglers
  decide the size of five hundred notes. Frame the mass, tolerate the outliers. And a first
  attempt that makes the target worse is information: it said the padding was the problem, not
  the idea.

## Final state after six rounds

| | Baseline | Final |
|---|---|---|
| Interactive / first graph paint | 7.1 s / 16.0 s | 5.4 s / 9.0 s (machine load differs; no renderer change — not claimed as a gain) |
| Draw calls per frame (idle · pan · zoom) | 1920 · 1991 · 1743 | 2075 · 2074 · 1995 |
| Bytes on the wire, viewer page | 1 989 708 | ≈ 522 000 (gzip) |
| Own JS, raw | 269 kB | 276 kB (+2.6 %; 85 kB gzipped) |
| Console errors | 0 | 0 |
| Contrast (DOM text) | 0 failing, viewer and wizard | 0 failing |
| Overflow at 1280 / 390 | 0 / 0 | 0 / 0 |
| Focus visible | all | all |
| Stars | drawn on two backgrounds | none, asserted by a test |
| Asset URLs without a fingerprint | 1 (i18n.js) | 0 |

Draw calls, read honestly: +8 % idle, +4 % pan, +14 % zoom against the baseline run. The zoom
figure passes the +10 % line set at the top. Two things explain it and neither is new geometry
(no round added an object): the baseline's 1743 was the low end of a ±7 % spread (rounds 1 and 3,
before any framing change, read 1979 and 1962), and since round 6 the whole graph is in view
instead of a cropped part, so nothing is culled. Flagged, not hidden; a renderer-side reduction
is the first idea below.

| Subjective | Baseline | Final | Why |
|---|---|---|---|
| Hierarchy | 3 | 4 | Graph framed whole, group names form a second level above the dots; the first-run tile still pushes the graph under the fold. |
| Readability | 2 | 4 | About 25 sub-theme names readable at the opening zoom on clean backings; individual notes are still anonymous until hovered. |
| Coherence / beauty | 3 | 4 | Clean gradient, no stars, composed picture; the glow still washes names on the brightest hub. |
| Next step | 3 | 3 | Untouched: search and Settings as before. |

## Lessons carried forward

1. Check a thing's size *on screen at the default camera* before adding anything — the names
   existed, 3 px tall.
2. Use the cheapest instrument that can see the change: curl for bytes, one screenshot for
   framing; a full browser pass costs 15 minutes on this NAS.
3. An instrument that fails silently is worse than none (the CSP-blocked timing probe).
4. One aim is not one change: measure and commit them apart; stage files by name.
5. Never tax the default mode to fix a rare one (the reverted card).
6. Frame-time on a loaded 2-core software renderer cannot rank renderer changes; draw calls can
   only say "no new objects". Renderer work needs a GPU machine.

## Next ideas (not tried)

1. **Fewer draw calls**: one `LineSegments` for all links at rest (≈ 1400 draws → 1) — the bundle
   must export it; measure on a machine with a GPU, where bloom + 4× MSAA should be profiled too.
2. **Names of the important notes** (hubs, recently written) with the same screen-space floor and
   declutter as the sub-theme names; today a note is anonymous until hovered.
3. **Ink for the "Light" background**: the counters, legend and search are pale ink on a pale
   sky there — switch their colour with the preset (a class on the stage), not a card (round 4).
   Also: run the name floor and declutter on camera change under `prefers-reduced-motion`,
   where the animation loop is off and the names keep their old fixed size.

## Test suite at the end

`npm test`, once: 1130 tests, 1126 pass on the first run. Three failures were this loop's — the
page smoke tests run the scripts against hand-written stubs of the canvas and of three.js, which
lacked `moveTo` / `arcTo` / `closePath` and `Vector3.set` / `.project` (used since rounds 3–4);
stubs completed, the three pass. The fourth is not from this loop and is left as found:
`memory-server-http.test.js`, "HTTP /api/maintenance (0.5.4)…" — the auto-split status now
carries a `stuck` key the test's expected shape does not list (files untouched by this branch).
Lesson: run the page smoke test with every change to `public/app.js`, not only `app.test.js`.

## 0.7.2 review — the draw-call increase, measured apart

The +14 % on zoom was checked by an independent pass: same notes (543, five themes), fresh
instance, 1280 × 720, draw calls counted per frame at three moments — the opening view, after six
wheel notches in, and after zooming far out until everything is in the frustum (which counts the
objects that exist).

| | 0.7.1 | after the loop | with the fix below |
|---|---|---|---|
| everything in view (= objects) | 1872 | 1872 | 1828 |
| opening view | 1778–1797 | 1871 | 1850–1855 |
| six notches in | 1425 | 1822 | 1821 |

- **No object was added**: 1872 = 1872. The count is stable to ±1 from frame to frame, so the
  ±7 % "spread" of the rounds was not noise either: it was how much of the graph each run's camera
  happened to crop.
- **The increase is real, and it is the framing of round 6**: 0.7.1 opened on a cropped graph
  (about 5 % of the objects outside the frustum); the framed view shows all of it, and the same
  zoom gesture, starting further out, ends further out (+28 % at that point). More is drawn
  because more is shown. Undoing it would undo the framing.
- **What was avoidable, fixed**: a sub-theme name faded out by the declutter or by distance was
  still drawn at opacity 0. Its material is now switched off (as the links already do): −1 % at
  the opening view, −2.3 % from afar. It also covers note names in "all names" mode.
- Console errors: 0 on every run, CSP unchanged. The real reduction is still idea 1 below the
  final rubric (one `LineSegments` for the links at rest).

# Round 2 (2026-12-08)

Second night of the loop, same fixed rubric, same knowledge-base copy (543 notes, 874 links), same
machine. Branch `feat/visual2-loop`, from `release/0.7.2`. Candidates came from the "next ideas"
above. The Night Shift panel's wording and the translations belong to another agent this round:
layout and CSS only.

## Instruments this round

The machine was busier than last night (load 8–12 on two cores, two other agents): the full rubric
pass took **35 minutes**, a single page load with one screenshot 5–9 minutes. So: one full pass for
the baseline, then per round the cheapest instrument that can see the change —
`quick.sh` (fresh instance, one page load, the stage screenshot, draw calls per frame at the
opening view and from afar), `panel.sh` (the panel with canned data, no WebGL, seconds), and
arithmetic for contrast against known background tints.

## Baseline (0.7.2)

| | Value |
|---|---|
| Interactive / first graph paint | 19.8 s / 28.5 s (load 10; not comparable with last night's 5.4 / 9.0) |
| Draw calls per frame | idle 2059 · pan 2064 · zoom 2035 |
| Own JS, raw | 276 kB (app.js 144 kB) · CSS 38 kB |
| Console errors | 0 |
| Contrast (DOM) | viewer 0 / 611 failing (min 5.34) · wizard 0 / 630 · panel: the 2 danger buttons (2.41 light, 2.83 dark), as last night |
| Overflow | 0 px at 1280 and 390, viewer, wizard, panel |
| Focus | visible everywhere at 1280; the phone "Themes" chip is the known artefact |
| Stars | none |

Subjective, default dark view: hierarchy 4 · readability 4 · coherence 4 · next step 3 (last
night's final scores, confirmed on this run's screenshots). On the **Light** background, judged
apart: readability 2 — the counters, the legend and "Settings" are pale ink on a pale sky
(1.05–1.67:1), invisible in the screenshot.

## Rounds

### Round 2.1 — dark ink on the Light background — KEPT

- **Why**: idea 3 of last night. On "Light" the counters, the legend and "Settings" were pale ink
  on a pale sky: 1.05–1.67:1, unreadable. Last night's card behind them was reverted because it
  taxed the default dark view; what differs here: no card, nothing changes on the dark presets.
- **Change**: `app.js` puts a class on the stage that follows the Background preset (live, on
  change too); under `.mem-stage--clair` the ink variables of the overlay switch to dark, the
  search field and the Settings pill go white-on-glass. The Settings card keeps its dark surface
  and its light ink. A test computes the ratios against every tint of the preset.
- **Measured** (arithmetic against the preset's tints, then one screenshot): ink 1.05–1.16 →
  12.5–15.2; dim ink 1.37–1.67 → 7.4–9.1; focus ring 5.0+. Default dark view: byte-identical
  rules, untouched. CSS +1.2 kB raw. Errors 0.
- **Subjective** (Light only): readability 2 → 3.5, next step 2 → 3 (search and Settings can be
  seen at all). Dark view unchanged: 4 / 4 / 4 / 3.
- **Lesson**: the contrast script reads DOM backgrounds, and this text sits on a canvas — it
  reported 0 failures two nights in a row for text nobody could read. When the instrument cannot
  see the background, compute against the known tints instead of trusting its silence.
- Seen, not done: on Light the sub-theme names are pale theme colours on a white backing — weak.

### Round 2.2 — links at rest in one draw call — KEPT

- **Why**: idea 1 of last night, and the flag left open in the 0.7.2 review: ≈ 1400 of the ≈ 2000
  draw calls per frame were links, one line object each, all the same colour.
- **Change**: links at rest are packed into one line-segments buffer (`ecrireNappe`, pure, tested):
  positions plus an RGBA colour whose alpha is the link's resting opacity. A link that lights up
  (hover, click, a comet's trace) gets its own line back for as long as it is lit; its own line is
  switched off at rest. Rewritten only when something moved (layout tick, link state, filter,
  drag) and twice a second as a net. The bundle does not export `LineSegments`; the renderer keys
  on the `isLineSegments` flag, set by hand, and a test on the real bundle guards that.
- **Measured** (draw calls per frame, fresh instance, same notes — not frame time):

  | | before | after |
  |---|---|---|
  | opening view | 2061 | 646 (−69 %) |
  | everything in view (far) | 2053 | 640 |
  | one theme hidden (Tech) | — | 348 |
  | a note found, its links lit | — | 373–410 |

  Console errors 0 through hide / show / find. Far-view screenshots before and after are the same
  picture. app.js +4.5 kB raw. Subjective scores unchanged (4 / 4 / 4 / 3): nothing is meant to
  look different — bubbles and names now always sit over the resting threads, which reads
  slightly crisper.
- **Not claimed**: a frame-time gain. On this machine a frame costs 4–7 s whatever is drawn
  (software GL, load 8+); the count says the GPU will get a third of the commands, not how much
  faster it will be.
- **Lesson**: the cheapest version of an idea may not need what the idea said it needed — "the
  bundle must export LineSegments" was wrong; reading how the renderer picks its mode (one flag)
  saved rebuilding a 1.4 MB vendor file. Check the consumer's contract before changing the supplier.

### Round 2.3 — the most linked notes carry their name — KEPT (modest)

- **Why**: idea 2 of last night; the rubric's sentence on readability was "individual notes are
  still anonymous until hovered".
- **Change**: the twelve most linked notes (ten links or more — `notesReperes`, pure, tested) show
  a short name (cut at a word, 26 characters — `nomCourt`) on the same dark backing, with the same
  on-screen floor and the same declutter pass as the sub-theme names. A sub-theme name outweighs
  the hub under it. Not in "all names" mode. First try at a 10 px floor read too small next to
  the 11–16 px sub-theme names; raised to 11 px (a parameter of the same change, not a new one).
- **Measured**: draw calls at the opening view 646 → 654 (+1.2 %); errors 0; app.js +3.3 kB raw.
  About 7 of the 12 names show at the opening view, none overlapping, mostly on the rim where
  there is room ("Owner profile", "Family papers and records", "Xy tickets hub"…).
- **Subjective**: readability 4 → 4.5 (named entry points inside the clusters). Coherence stays 4:
  the picture is a little busier, and plain-ink hub names are hard to tell from the tinted
  sub-theme names once the glow whitens both — a weakness, see next ideas.
- **Lesson**: on this machine the layout has not settled after three minutes, so every screenshot
  shows the worst case for labels (a tight ball). A labelling change judged there is judged
  harshly — good for catching clutter, bad for seeing the benefit. Say which state was judged.

### Round 2.4 — reduced motion keeps the on-screen floors — KEPT

- **Why**: second half of last night's idea 3. With `prefers-reduced-motion` the animation loop
  is off, and the loop is where the minimum on-screen size of bubbles and names and the declutter
  lived: names 3 px tall, bubbles as specks. The people who ask for less motion got less text.
- **Change**: one still pass (`passeReduite`) when the view changes — layout settled, camera
  moved, stage resized: sizes, then which names fit, then their visibility. At most one per
  frame. Nothing time-driven enters it: no breathing, no activity swell (the loop body takes
  `reduit` into account instead of being duplicated).
- **Measured** (one screenshot each, `reducedMotion: reduce`): readable names 0 → ≈ 30 (sub-themes
  and hubs), bubbles at their floor. Errors 0. Default mode: the loop is byte-for-byte the same
  path except two `reduit ?` branches.
- **Subjective** (reduced motion only): readability 2 → 4. Default view unchanged.
- **A false alarm worth keeping**: the first two "after" runs timed out (a locator waiting 170 s),
  right after the change — it looked like a hang caused by the patch. A probe (round-trip time of
  an `evaluate`, frames counted) showed the page alive at one frame per 5–20 s: the machine's load
  had gone from 12 to 17 because another agent started its own browser pass.
- **Lesson**: on a shared machine "it broke right after my change" is a coincidence until a probe
  says otherwise — measure the machine (load, frames) before reading the failure as a verdict.
  And screenshots by clip, not by locator: a locator waits for two stable frames, which under load
  never come.

### Round 2.5 — the linked-note chips can be read — KEPT

- **Why**: candidate 5, "clarity of what to do next", 3/5 two nights running. The functional check
  of round 2.2 opened a note for the first time in this loop — and the panel's chips, the names
  of the linked notes one can jump to, were dark on dark. The rubric's contrast pass never opens
  a note, so it never saw them.
- **Change** (`app.css`, one rule): the chips used `--bn-accent-teal-ink`, the ink meant for
  text *on* the accent colour, on the dark well. They take the link colour, a border that shows,
  and a hover that answers. A test computes the ratio from the stylesheet's own tokens.
- **Measured**: chip text 1.11:1 → 10.8:1 (hover background 1.36 → 8.8); 24 chips on the test
  note, all readable in the screenshot; errors 0; CSS +0.3 kB.
- **Subjective**: next step 3 → 4 (an open note now says where one can go from here). Others
  unchanged.
- **Lesson**: a fixed rubric only sees the states it visits. Two nights of "0 contrast failures"
  covered the page at rest and no opened note, no hover, no Light preset. Add one *used* state
  (a note open) to the fixed pass — the worst finding of this round came from a functional check
  made for another reason.

### Round 2.6 — the panel on a phone: only the tabs stay stuck — KEPT

- **Why**: candidate 4 (Night Shift panel: hierarchy, mobile width; layout and CSS only). The
  panel is already carefully built; measured at 390 × 844 its weak point is room: the sticky
  header holds three rows — brand, language/theme, tabs — 144 px, 17 % of the screen, for ever.
- **Change** (`panel.css`, inside the ≤ 640 px block only): the header box dissolves
  (`display: contents`), its first two rows scroll away with the page, the tabs alone stick on
  the same blurred glass. Section anchors land at 64 px instead of 150.
- **Measured** (`panel.sh`, canned data, dark and light, ok and auth-error states): stuck height
  144 → 52 px (+92 px of content, +11 % of the screen); overflow 0; page height unchanged
  (10 005 → 10 010 px). A bug fell out: after a tap on "Savings" the highlighted tab was
  "Maintenance" — the 150 px anchor margin sat exactly on the scroll-spy's 150 px line and lost
  by a fraction of a pixel; at 64 px the right tab lights (checked: `aria-current` = Savings).
  Desktop (stuck 100 px, one row + tabs) untouched.
- **Subjective** (panel, phone): hierarchy 4 → 4.5 (the content has the screen; the tabs are the
  one thing that stays). Wording untouched.
- **Not done, on purpose**: on desktop the lane label "Structure guardian" runs over the start of
  its dotted lane in the "Who worked when" chart. The label gutter is computed in `control.js`,
  which another agent is editing for wording tonight — left as a next idea.
- **Resolved artefact**: the two "danger button" contrast failures reported two nights in a row
  (2.41 / 2.83) are *disabled* buttons at 50 % opacity — nothing to reset on a fresh instance.
  Disabled controls are exempt; the script now deserves a `:disabled` skip.
- **Lesson**: "polish" on a page that is already polished starts with a ruler, not with taste —
  measuring what the fixed parts cost on the smallest screen found the one thing worth changing,
  and its side effect found a real bug.

### Round 2.7 — darker ink for the sub-theme names on Light — REVERTED

- **Why**: seen in round 2.1 — on Light the sub-theme names are pale tints on a white backing.
  By arithmetic the bubble tint used for them gives 3.4:1; a darker shade of the same hue
  (luminance cap 0.10 instead of 0.24) gives 6.6:1.
- **Measured**: one Light screenshot. The names were as pale as before. The targeted score did
  not move → reverted, test removed.
- **Why it failed, found by asking why the pixels disagreed with the arithmetic**: the canvas
  behind each name was given to the renderer without a colour space. Its sRGB pixels were taken
  for linear light and encoded once more on output: a 6.6:1 ink left the canvas and a ≈ 2.5:1 ink
  reached the screen. Darkening the input was pushing on the wrong end.
- **Lesson**: when a computed contrast and a screenshot disagree, the screenshot is right and the
  computation is missing a stage. Do not tune the number further — find the stage.

### Round 2.8 — names show the colour they were painted with — KEPT

- **What differs from 2.7**: not a darker ink, the missing stage itself. One line:
  `tex.colorSpace = "srgb"` on the canvas texture of every name (the background and the halo
  already declared it). It changes the default dark view too, so both were shot.
- **Measured**: draw calls 649 at the opening view (unchanged; 654 the round before — one name
  more or less in view); errors 0; +0.3 kB.
  *Dark*: sub-theme names were all a washed near-white; they now carry their theme's colour —
  orange "Housing", green "Admin finance", blue "Career", as in the legend — on a backing that is
  really 62 % dark; the landmark notes' plain ink reads as a different level, which was the
  weakness noted in round 2.3. *Light*: names legible (brown, teal, green on white), hub names
  near-black.
- **Subjective**: coherence 4 → 4.5 (the names speak the legend's colour code; last night's
  "the glow washes the names" was mostly this bug, not the glow); hierarchy 4 → 4.5 (theme →
  sub-theme in its colour → landmark note in plain ink). Light readability 3.5 → 4.
- **Lesson**: a defect that has "always looked like that" gets explained instead of fixed — last
  night blamed the glow for washed names and tuned around it with a backing. One assertion that
  failed to hold (2.7) was worth more than two nights of looking at the same screenshots.

## Final state after round 2 (eight rounds, seven kept)

Full rubric pass on the final tree (viewer desktop and phone, panel; the wizard's files are
untouched), same script as the baseline apart from screenshots taken by clip.

| | Baseline (0.7.2) | Final |
|---|---|---|
| Draw calls per frame (idle · pan · zoom) | 2059 · 2064 · 2035 | **653 · 658 · 624** (−68 %) |
| Interactive / first graph paint | 19.8 s / 28.5 s at load 10 | 28.4 s / 43.0 s at load 14–16 — the machine, not comparable; no claim either way |
| Own JS, raw / app.js gzipped | 276.5 kB / 45.1 kB | 285.8 kB (+3.4 %) / 48.2 kB — viewer page on the wire ≈ +0.7 % |
| CSS, raw | app 38.1 kB · panel 32.5 kB | app 39.5 kB · panel 33.2 kB |
| Console errors | 0 | 0 (every run of the night) |
| Contrast (DOM text, at rest) | 0 failing viewer; panel: 2 disabled buttons | same |
| Contrast the script cannot see | overlay on Light 1.05–1.67 · note chips 1.11 | 7.4–15.2 · 10.8 (both now under test) |
| Overflow at 1280 / 390 | 0 / 0 | 0 / 0 |
| Focus visible | all | all |
| Panel, phone: height stuck at the top | 144 px | 52 px |
| Stars | none | none |
| Tests | 1130 | 1152, all pass (`npm test`, once, on the final tree) |

| Subjective (default dark view) | Start | End | Why |
|---|---|---|---|
| Hierarchy | 4 | 4.5 | Three levels that look different: theme legend, sub-theme names in their theme's colour, landmark notes in plain ink. The first-run tile still pushes the graph down. |
| Readability | 4 | 4.5 | The most linked notes are named; names are crisp on a backing that is really dark. Dense centre still busy before the layout settles. |
| Coherence / beauty | 4 | 4.5 | Names speak the legend's colours instead of a washed near-white; bubbles sit over the threads. Zoomed far out the graph is still a white blob. |
| Next step | 3 | 4 | An open note shows where one can go (readable chips); the stage itself still gives no hint that a bubble can be clicked. |

Judged apart — **Light** background: readability 2 → 4, next step 2 → 3.5. **Reduced motion**:
readability 2 → 4. **Panel on a phone**: hierarchy 4 → 4.5.

## Lessons carried forward (round 2)

1. A fixed rubric only sees the states it visits: open a note, switch the preset, ask for reduced
   motion at least once per night. The two worst defects (1.1:1 chips, washed names) were in
   states the pass never reached or had always looked at.
2. When arithmetic and pixels disagree, a stage is missing from the arithmetic — find it, do not
   tune the input (the reverted 2.7 led straight to the colour-space fix of 2.8).
3. Read the consumer's contract before changing the supplier: one flag stood in for a rebuilt
   vendor bundle.
4. On a shared machine, time-outs right after a change are the machine until a probe says
   otherwise; take screenshots by clip, not by locator.
5. Draw calls, bytes and contrast can be measured here; frame time and start-up time cannot be
   compared between two runs an hour apart (load 10 → 17).
6. Polish on an already polished page starts with a ruler (what the fixed parts cost on the
   smallest screen), not with taste.

## Next ideas (not tried)

1. **Fixed pass, three more states**: a note open, the Light preset loaded (not switched live),
   reduced motion; skip `:disabled` controls in the contrast script; canvas text judged by
   sampling pixels around it.
2. **A hint on the stage** that bubbles can be clicked and the view turned (wording — the other
   agent's ground this round), for "next step" 4 → 5.
3. **Sub-theme name ink on Light**, darker (3.4:1 today) — now that the colour reaches the screen
   as painted, the reverted 2.7 would do what its arithmetic says. What differs: the pipeline.
4. **A landmark note named like its sub-theme** ("Orchard building project…" under "Rental
   building project") should yield to it; hubs could also be chosen per theme, not globally.
5. **Zoomed far out** the minimum bubble size plus the glow make one white blob: scale the floor
   or the glow down with distance.
6. **"Who worked when" lane labels** (panel, desktop): give the label gutter the width of the
   longest label (`control.js`), once the wording work has landed.
7. **Theme-name and ring textures** (`spriteTheme`, `textureAnneau`) also lack a colour-space
   declaration — check them with one screenshot each before touching them.
8. Profile start-up and frame time on a machine with a GPU: the links layer should show there.

# Round 3 (2026-12-09)

Third night, desktop only (a mobile agent owns the phone media queries at the end of `app.css` /
`panel.css`). Same fixed rubric, same knowledge-base copy (543 notes, 874 links), same machine
(load 4–11, one frame every 3–7 s in software GL). Branch `feat/visual3-loop`, from
`release/0.7.3`. Candidates: round 2's next ideas.

## The fixed pass, extended

Round 2's first lesson was "a fixed rubric only sees the states it visits". The pass (`scn.js`, one
scenario per fresh server) now visits five states instead of one: **dark at rest**, **a note
open** (found by search, panel and chips on screen), **Light loaded** (stored preset, not switched
live), **reduced motion**, and for each of dark / Light / reduced motion two zoomed-out views
(**mid**: five wheel notches out, **far**: fourteen). The contrast script skips `:disabled`
controls and takes the preset's tint as the background of text that sits on the canvas. The
panel's "Who worked when" chart has its own ruler (`lanes.js`: right edge of each label against
the start of its lane, three languages, dark and light, 1280 and 900 px).

Two instrument faults met on the way, both silent: the first "far" shot was a picture of the page
scrolled down (the focus test, run before it, had moved the page: the wheel then scrolled the
document, not the graph) — the focus test now runs last; and the contrast script reported 11
failures on Light for dark ink that was plainly readable, because it stopped at the stage's own
CSS background, which the canvas covers.

## Baseline (0.7.3)

| | Value |
|---|---|
| Interactive / first graph paint | 16.2 s / 27.9 s (load 8–10) |
| Draw calls per frame | idle 653 · pan 653 · mid 653 · far 631 |
| Own bytes, raw (gzip) | app.js 158.3 kB (49.5) · control.js 104.6 kB (29.8) · app.css 45.2 kB (10.2) |
| Console errors | 0 at rest, note open, Light, reduced motion — **1 per bubble drag** (found in round 3.3, reproduced on the untouched 0.7.3 tree: 2 drags, 2 errors) |
| Contrast (DOM text) | 0 / 611 failing at rest (min 5.34) · 0 / 641 with a note open · Light and reduced motion 0 |
| Overflow at 1280 | 0, every state |
| Focus | visible on every stop |
| Stars | none |
| Panel lanes, labels over their lane | en 1 of 3 · fr 3 of 3 · de 2 of 3 (headless fallback font, wider than a real one — see 3.1) |
| Cursor over the stage | `auto` on the background, `pointer` on a bubble |

Subjective, dark at rest: hierarchy 4.5 · readability 4.5 · coherence 4.5 · next step 4 (round 2's
final scores, confirmed on this run's screenshots). Judged apart: **note open** 4.5 / 4.5 / 4 / 4.5
(panel and chips read well; the found bubble is a large saturated disc). **Light** readability 4
(sub-theme names pale on their white backing). **Reduced motion** 4. **Zoomed out, mid**
coherence 3 (centre washed white); **far** coherence 1.5, readability 1 — one white disc, 90 px
wide, no colour, one name.

## Rounds

### Round 3.1 — the lanes start after the longest worker name — KEPT

- **Why**: round 2's idea 6, left then because another agent was in `control.js`. The label
  gutter of "Who worked when" was a fixed 148 px; a longer name ran over the first dots of its
  own lane and the first night band.
- **Change**: `controlLaneGutter` (pure, tested): the gutter is the width of the longest name —
  measured by the page with the chart's own font, estimated from the characters where nothing can
  be measured — never under 148 px (short names: the same chart as before), never over 38 % of
  the chart. Lanes, night bands and day labels all start from it.
- **Measured** (`lanes.js`): labels over their lane en 1 → 0, fr 3 → 0, de 2 → 0, at 1280 and
  900 px, dark and light; overflow 0; errors 0. control.js +1.5 kB raw.
- **Subjective** (panel, desktop): readability 4 → 4.5 in the long-name languages.
- **Honest limit**: the headless machine has no `system-ui` font and falls back to a wide
  monospace, so English ("Structure guardian", 163 px there) probably fitted on a real Mac;
  German ("Automatische Archivierung") and French did not fit on any font.
- **Lesson**: a fixed number that fits the language you write in is a bug waiting in the seven
  others — when a layout depends on a text's length, measure the text, in the longest language.

### Round 3.2 — zoomed out, the bubbles' floor follows the density — KEPT

- **Why**: candidate 1, and the weakest score of the baseline (far: coherence 1.5). Every bubble
  has a minimum on-screen size (≈ 5 px across) so it never vanishes; zoomed out, all 543 sit at
  that floor in a graph 90 px wide and cover its disc one and a half times over. The floor also
  whitens and solidifies what it enlarges.
- **Change**: `densiteLointaine` (pure, tested): the share of the floor that still fits when the
  floor-sized bubbles may cover about an eighth of the disc the graph takes on screen; 1 at the
  opening view and closer, never under 0.38 (a 2 px dot). The graph's centre and radius are
  recomputed twice a second (`cadrage`, already there). No new object.
- **Measured**: draw calls mid 653 → 653, far 631 → 629; errors 0; app.js +1.9 kB raw. Far: a
  white disc → separate dots, three names instead of one, still a pale core. Mid: a little less
  white in the centre. Opening view: identical by construction (factor 1).
- **Subjective**: far coherence 1.5 → 3, readability 1 → 2.5; mid 3 → 3.5.
- **Lesson**: a floor is a promise made for one object ("never smaller than this"); five hundred
  objects keeping the same promise in the same place break it for all of them. Any minimum size
  needs to know how many neighbours are claiming it.

### Round 3.3 — a landmark note named like a sub-theme yields to it — KEPT (second attempt)

- **Why**: candidate 3. "Xy tickets hub" beside "Xy tickets", "Orchard building project 2026"
  beside "Orchard building project": the same words twice a few pixels apart, in a view where
  room for names is what is scarce.
- **Attempt 1 — yield to the note's *own* sub-theme — no effect**: the screenshot still showed
  both pairs. The data said why: these hubs are not filed under the sub-theme that carries their
  name ("Xy tickets hub" is tech/project, "Orchard building project 2026" is home/housing). Only
  "Owner profile" under "Owner" matched.
- **Attempt 2 — kept; what differs**: the landmark yields to *any* sub-theme name that is
  showing and that its own name starts with (`nomRedondant`, pure, tested: case, accents and
  punctuation aside, at a word boundary — "Machine learning" does not yield to "Mac"). It comes
  back when that sub-theme's name is hidden.
- **Measured**: duplicated pairs at the opening view 2–3 → 0; draw calls idle 653 → 653; contrast,
  overflow, focus unchanged. One console error in both runs — see round 3.4: not this change.
- **Subjective**: readability 4.5 → 4.5 (cleaner, not a half-point), coherence unchanged.
- **Lesson**: I wrote the rule from the idea's sentence ("a hub under its sub-theme") instead of
  from the data. Ten lines of the real graph (which hub, which folder) would have shown the
  premise was wrong before the six-minute screenshot did. Look at the rows before coding the rule.

### Round 3.4 — dragging a bubble no longer logs an error — KEPT

- **Why**: "Console errors: 0" has been in the rubric since the first night, and the first night
  met `TypeError: Cannot read properties of undefined (reading 'x')` once, could not reproduce
  it, and wrote "not attributed; watched". It came back twice in round 3.3. This time the stack
  was kept: it is wholly inside the vendored graph library. A replay on the untouched 0.7.3 tree
  settled it: 2 bubble drags, 2 errors — in every release so far, at the end of each mouse drag
  of a bubble. The pass's "pan" gesture only met it when its first point happened to land on a
  bubble.
- **Cause**: the library ends a drag by sending the orbit controls a made-up `pointerup` with no
  pointer id; with a mouse the controls still hold the real pointer and read a touch position
  they never stored.
- **Change**: `pointeurFantome` (pure, tested): that synthetic event is skipped when the one
  pointer held has no stored position. The real `pointerup` that follows releases the pointer as
  it always did — the throw used to leave the same state, so nothing else changes; a touch drag
  (position known) goes through as before. The vendor bundle is untouched; a test names the three
  private fields the guard relies on, so a future bundle that renames them fails loudly.
- **Measured** (`drag.js`): 2 drags, 2 errors → 2 drags, 0 errors. Final pass, pan included: 0.
- **Lesson**: "could not reproduce" twice was a gesture that sometimes hit a bubble and sometimes
  the background — the randomness was in my instrument, not in the bug. An intermittent error is
  a deterministic one whose trigger has not been named; keep the stack the first time.

### Round 3.5 — Light: sub-theme names in a darker shade of their theme — KEPT

- **Why**: candidate 5, the retry of round 2.7. On Light a sub-theme name used the bubble's tint,
  3.4:1 on its white backing. What differs from 2.7: since 2.8 the name textures declare their
  colour space, so a darker ink painted is a darker ink shown.
- **Change**: on Light only, the name takes a darker shade of the same hue (`ENCRE_NOM_CLAIR`).
  First value (luminance 0.10, ≈ 6.6:1) read well but nearly black: the theme's colour was gone
  and the names merged with the plain-ink landmarks. Second value, same change: 0.15, ≈ 5:1 —
  every theme at 4.5 or more against the backing, under test, and still brown / teal / indigo.
- **Measured** (Light loaded): names legible and tinted in the screenshot, as the arithmetic
  says this time; contrast 0 failing; errors 0; dark presets byte-identical output
  (`teinteLisible` returns the colour unchanged outside Light).
- **Subjective** (Light): readability 4 → 4.5.
- **Lesson**: a reverted idea is not a wrong idea — 2.7 was right and its pipeline was broken.
  When a revert names the missing stage, write the retry into the next ideas with "what differs";
  it cost one screenshot here.

### Round 3.6 — the cursor says what the stage does — KEPT

- **Why**: candidate 4, "next step" 4: nothing on the stage said the view can be turned. The
  pointing hand over a bubble already existed; the background showed a plain arrow.
- **Change**: with a mouse (`hover: hover` and `pointer: fine`), an open hand over the
  background, a closed hand while turning, the pointing hand over a bubble as before. One class
  on the stage while a bubble is hovered, three lines of CSS, no word added — a hint sentence
  would be wording, in eight languages, and one more thing over the graph.
- **Measured** (`cursor.js`): background `auto` → `grab`; turning → `grabbing`; bubble
  `pointer`; back to `grab`. Errors 0. CSS +0.5 kB.
- **Subjective**: next step 4 → 4.5 (modest: a cursor is only seen once the mouse is on the stage).
- **Lesson**: before adding an affordance, list the ones already there — half of this candidate
  ("hover cursor") existed, and the missing half was the cheapest one.

### Round 3.7 — zoomed out, the glow follows the density too — KEPT

- **Why**: after 3.2 the far view still had a pale core and a halo wider than the graph. The glow
  is a blur measured in screen pixels: the halo that sits around one bubble up close covers the
  whole graph once it is 90 px wide.
- **Change**: the glow's strength is multiplied by the same density factor as the floor (1 at the
  opening view and closer), re-applied only when the factor moves. Works with every preset and
  with the Glow slider.
- **Measured**: draw calls mid 651, far 632 (unchanged); errors 0. Far: the halo no longer floods
  the ball; five names; clusters keep their colour (final pass: orange, cyan, green groups can be
  told apart at 110 px). Mid: slightly less white.
- **Subjective**: far coherence 3 → 4, readability 2.5 → 3.5; mid 3.5 → 4.
- **Lesson**: effects defined in screen pixels (blur, minimum sizes, label heights) and things
  defined in world units drift apart as the camera moves. Each screen-space effect needs one
  look at the smallest size the scene can take.

## Final state after round 3 (seven rounds, seven kept; two needed a second attempt)

Full pass on the final tree, lower load (4–6) than the baseline.

| | Baseline (0.7.3) | Final |
|---|---|---|
| Draw calls per frame (idle · pan · mid · far) | 653 · 653 · 653 · 631 | 651 · 648 · 652 · 625 |
| Interactive / first graph paint | 16.2 s / 27.9 s at load 8–10 | 8.9 s / 15.5 s at load 4–6 — the machine, no claim |
| Own bytes, raw (gzip) | app.js 158.3 (49.5) · control.js 104.6 (29.8) · app.css 45.2 (10.2) kB | 163.7 (51.5) · 106.2 (30.4) · 45.7 (10.4) kB — viewer page on the wire ≈ +0.4 % |
| Console errors | 0 at rest; 1 per bubble drag | 0, drag included |
| Contrast (DOM text) | 0 failing: rest, note open, Light, reduced motion | same (0 / 611, 0 / 641) |
| Sub-theme names on Light | 3.4:1 | ≥ 4.5:1, every theme (under test) |
| Overflow at 1280 | 0 | 0 |
| Focus visible | all | all |
| Panel lanes, labels over their lane (en · fr · de) | 1 · 3 · 2 | 0 · 0 · 0 |
| Cursor on the background | `auto` | `grab` / `grabbing` |
| Stars | none | none |

| Subjective | Start | End | Why |
|---|---|---|---|
| Hierarchy | 4.5 | 4.5 | Unchanged at the opening view: legend, tinted sub-theme names, plain-ink landmarks. |
| Readability | 4.5 | 4.5 | No name said twice any more; the tight centre before the layout settles is still busy. |
| Coherence / beauty | 4.5 | 4.5 | Opening view identical by construction; the gain is in the states judged apart. |
| Next step | 4 | 4.5 | The cursor shows the view can be taken; still no word for someone who never moves the mouse there. |

Judged apart — **zoomed out, far**: coherence 1.5 → 4, readability 1 → 3.5. **Mid**: coherence
3 → 4. **Light**: readability 4 → 4.5. **Note open**: unchanged (4.5 / 4.5 / 4 / 4.5).
**Reduced motion**: 4 → 4, and its far view gains the same as the default. **Panel, desktop,
long-name languages**: readability 4 → 4.5.

## Lessons carried forward (round 3)

1. A minimum size is a promise for one object; ask what happens when five hundred keep it in the
   same place. Same for every effect measured in screen pixels (glow, floors, label heights):
   look once at the smallest size the scene can take.
2. An intermittent error is a deterministic one whose trigger is not named yet. Keep the stack
   the first time; replay on the untouched tree before blaming or clearing a change.
3. Write a rule from the rows, not from the idea's sentence (the hubs were not under the
   sub-theme of their name).
4. A reverted idea whose revert names the missing stage is the cheapest next round.
5. Layout numbers that depend on a text's length are measured from the text, in the longest
   language.
6. The pass itself needs a pass: both instrument faults of the night (a scrolled "far" shot, a
   contrast background the canvas covers) produced plausible output. Look at the first picture
   and the first failure list of a new instrument before trusting the next ones.
7. Edits to served files contaminate a measurement in flight — the server reads `public/` live.
   Prepare patches as scripts, apply them when the pass is over.

## Next ideas (not tried)

1. **Note open**: the found bubble is a large saturated disc and the counters / legend sit on
   bubbles once the camera has flown in; tune the target's size and colour, and check the HUD
   over a close view.
2. **Mid zoom, centre still pale**: the 874 resting threads add up where they converge; scale the
   threads' resting alpha with the same density factor (one uniform on the links layer).
3. **A first-visit hint in words** ("drag to turn · click a bubble"), dismissed for good at the
   first gesture — wording in eight languages, so with whoever owns the strings.
4. **Hubs chosen per theme**, not globally (round 2's idea 4, second half): ten of the twelve
   landmarks are home / tech.
5. **Theme-name and ring textures** still lack a colour-space declaration (round 2's idea 7).
6. **The vendored controls**: the phantom `pointerup` is guarded from outside; drop the guard if
   a newer bundle fixes it (the test that names the private fields will say when).
7. Profile start-up and frame time on a machine with a GPU.

## Test suite at the end (round 3)

`npm test`, once, on the final tree: 1173 tests, 1173 pass (1152 at the end of round 2; this
round adds seven test blocks of its own). The page smoke test was run with every change to
`public/app.js`, as the first night's lesson asked. Test servers (ports 4797–4799) stopped by
PID and checked silent; one had outlived its PID file — `nohup` had recorded the wrapper's PID,
not the server's — and was found by its working directory, proven to be this loop's by the
`app.js` it served, then stopped.

# Round 4 (2026-12-10)

Fourth night, desktop only (a mobile agent owns the phone media queries at the end of `app.css` /
`panel.css` and the touch chain of `app.js`). Same fixed rubric and states (rest, note open, Light,
reduced motion, mid and far zoom), same knowledge-base copy (543 notes, 874 links). Branch
`feat/visual4-loop`, from `release/0.7.4`. Candidates: round 3's next ideas, plus the Night Shift
panel on a desktop and, this time, wording allowed for a first-visit hint.

## The machine, and what the pass became

Two other agents were measuring on the same two cores (load 11–15). One scenario of the fixed pass
(`scn.js dark`: opening view, pan, mid, far, focus) took **28 minutes**, the note scenario 11. So
the baseline pass was cut to *dark* and *note open* — the two states this round's candidates aim
at; Light and reduced motion are visited by the final pass, against round 3's final pictures of
the same desktop code. Per round, the cheapest instrument that can see the change:

- `step.js` — one page load on a fresh server, the steps given on the command line (`wait:`,
  `find:`, `out:`, `shot:`, `draws:`, `eval:`, `drag`…): 4 to 6 minutes;
- `px.js` / `sat.js` — a 40-line PNG reader: the colour and width of a disc, the share of
  near-white pixels inside a circle. Pictures were *measured*, not only looked at;
- `pcard.js` — the panel's "This week" ledger and worker cards with canned data, no WebGL: the
  empty pixels inside each row and each card, three languages, dark and light — seconds.

The two panel rounds ran while the viewer baseline was still measuring: the viewer page loads
neither `panel.css` nor `control.js` (checked in `index.html`), so nothing served to the pass
changed under it. No viewer file was edited while a viewer pass ran.

## Baseline (0.7.4)

| | Value |
|---|---|
| Interactive / first graph paint | 17.7 s / 37.9 s (load 11–15) |
| Draw calls per frame | pan 655 · mid 659 · far 631 (idle: fewer than two frames in the 7 s window) |
| Own bytes, raw (gzip) | app.js 169.5 kB (53.2) · app.css 49.2 kB (11.2) · panel.css 36.5 kB (8.8) · control.js 106.2 kB (30.4) |
| Console errors | 0 at rest, 0 with a note open |
| Contrast (DOM text) | 0 / 611 failing at rest (min 5.34) · 0 / 641 with a note open |
| Overflow at 1280 | 0 |
| Focus | visible on every stop (5 / 5) |
| Stars | none |
| Note open, the found hub ("The family", 47 links, Family) | a disc **101 px** wide, rgb 102 255 255 — **hue 180**, the legend's Family green is hue 155 |
| Mid zoom, centre of the graph (r = 60 px) | 31 % of the pixels near-white; in the whole disc 74 % of the lit pixels are pale (saturation under 0.25) |
| Landmark names by theme | Home 5 · Family 3 · Tech 3 · Work 0 · Archive 0 (+ the index) |
| Panel, "This week" ledger at 1280 | 96 px of nothing inside the "Notes split" row (card 426 px) |
| Panel, worker cards at 1280 | 126 and 154 px of nothing between "Queue" and the last events (190 and 206 in German) |

Subjective, dark at rest: hierarchy 4.5 · readability 4.5 · coherence 4.5 · next step 4.5 (round
3's final scores, confirmed). Judged apart: **note open** 4.5 / 4 / 4 / 4.5 — the found hub is a
pale cyan disc a sixth of the stage high, whatever its theme, and the legend and "Settings" have
bubbles passing behind them. **Mid zoom** coherence 4 (a pale mat of threads in the centre).
**Far** 4 / 3.5. **Panel, desktop** hierarchy 4.5, density 3.5 (holes inside the ledger and two of
the three worker cards).

## Rounds

### Round 4.1 — the week's ledger in two independent columns — KEPT

- **Why**: candidate 6, with a ruler first (round 2's lesson 6). The ledger was a grid of paired
  rows: "Structure fixes", with its breakdown by rule, made the row beside it as tall as itself.
- **Change** (`panel.css`, from 641 px up only): two column flows instead of paired rows; a line
  is never cut between them; every line keeps its top rule and the first of each column is
  clipped. Left: the three workers' figures; right: the neutral counters.
- **Measured** (`pcard.js`): empty pixels inside the rows 96 → 0; card 426 → 363 px (German and
  French 383); overflow 0 at 1280 and 900; errors 0; dark and light. Phone layout untouched by
  construction (its single grid column is asserted by a test).
- **Subjective** (panel, desktop): density 3.5 → 4.
- **Lesson**: a grid pairs rows — fine while every cell has the same height, a hole as soon as one
  cell may grow. When one item of a list can carry a breakdown, the columns must be flows.

### Round 4.2 — a worker's last events follow its facts — KEPT

- **Why**: same ruler. The three cards share one height and the events list was pinned to the
  bottom: in the two shorter cards, a hole in the middle and a rule floating at three different
  heights.
- **Change** (`panel.css`, one value): the list follows the facts; the spare room sits at the
  bottom of the card.
- **Measured**: gap before the events 126 / 12 / 154 px → 12 / 12 / 12 (German 190 / 12 / 206 →
  12 / 12 / 12); the three rules line up; page height unchanged; errors 0.
- **Subjective** (panel, desktop): density 4 → 4.5.
- **Lesson**: empty space reads as room at the end of a card and as something missing in its
  middle. Same pixels, different place.

### Round 4.3 — a hub that is found is looked at from further away — KEPT

- **Why**: candidate 1, "tone down the found bubble when a note is open". The camera stopped 90
  units from the note whatever the note: an ordinary note came out under 40 px wide, a 47-link hub 101.
- **Change**: `distanceVisee` (pure, tested): the camera backs off so that the bubble's radius
  takes at most 4.5 % of the stage's height; never closer than before, so a note with five links
  or fewer is seen from exactly where it was. Desktop layout only.
- **Measured** (`px.js` on the note-open shot): disc 101 → 53 px; its neighbours are in view;
  errors 0; draw calls not concerned (no object).
- **Tried inside the round and taken back**: with the camera further away the name over the
  bubble was smaller, so I gave the target's name sprite an on-screen floor — and the picture did
  not change. The name on screen was not that sprite (it belongs to agent events) but the
  landmark name, which has its own 11 px floor. Removed: a change that shows nothing is not kept.
- **Subjective** (note open): coherence 4 → 4 (smaller, but still the same pale cyan: see 4.4).
- **Lesson**: before resizing a thing, find which object draws it — three different sprites can
  write the same words over the same bubble.

### Round 4.4 — seen from close, a big bubble keeps its theme's colour — KEPT

- **Why**: the disc of 4.3 was still pale cyan for a *Family* note. First guess: the cyan of a
  "read" event still running. Checked with the cheapest instrument (curl on the event stream
  while fetching the note): no event. The pixel said rgb 102 255 255; the theme is 46 232 155.
  Cause: the glow adds a blurred copy of every bright pixel; inside a bubble wider than the blur
  that copy is the bubble's own light once more — green and blue hit the ceiling. Every big
  bubble of a light theme burnt to the same cyan-white: the colour code was gone exactly where
  one looks.
- **Change**: `teinteProche` (pure, tested): above 6 px of on-screen radius a bubble is eased,
  up to 20 px, just under the glow's threshold — it stops feeding its own glow. Rebuilt from the
  base colour every frame; not the index (the "sun" is meant to burn); nothing on Light (its
  threshold is above every bubble).
- **Measured**: found hub rgb 102 255 255 (hue 180) → **52 232 157 (hue 155)**, the legend's
  green; a Home hub beside it 255 255 255 → 255 197 117. Opening view: no bubble reaches 6 px
  (the biggest hub is 5.4), identical by construction. Errors 0.
- **Subjective** (note open): coherence 4 → 4.5, hierarchy 4.5 → 4.5. The price: a big bubble is
  now a matte disc among glowing dots (as Work-blue bubbles always were, their colour sits under
  the threshold). Accepted; a soft shading for close bubbles is in the next ideas.
- **Lesson**: "a large saturated disc" was one sentence for two defects — a size and a colour —
  with two unrelated causes. A description of a picture names a symptom; sample the pixel and
  compare it with the value the code meant before deciding what it is.

### Round 4.5 — zoomed out, the resting threads thin out — KEPT

- **Why**: candidate 2. Round 3's idea was to scale the threads with *the same density factor*
  as the bubbles' floor. Computed first: at mid zoom that factor is 0.77–0.93 — it would have done
  next to nothing. Threads follow another law: a thread is one pixel wide whatever the zoom, so
  the ink per pixel grows as threads / radius.
- **Change**: `densiteLiens` (pure, tested): the resting threads' opacity follows the graph's
  on-screen radius — 1 at the opening view of the reference graph (3.3 threads per pixel of
  radius), never under 0.3. One opacity on the threads' shared object: nothing rewritten, no
  object added; a lit link is not concerned.
- **Measured** (`sat.js`, mid zoom): near-white pixels in the centre 31.1 % → 20.5 %; pale pixels
  among the lit ones 73.7 % → 50.4 %; mean saturation 0.20 → 0.25. Far: near-white 9.5 % → 1.8 %.
  Draw calls mid 659 → 650. Errors 0.
- **Amended after the final pass's Light state**: on Light the thinned threads vanished at mid
  zoom and the graph lost its shape. Dark threads on a pale ground do not pile up into white:
  there was nothing to cure there. The thinning is off on Light (own commit; Light mid and far
  shot again: the web is back).
- **Subjective**: mid coherence 4 → 4.5; far 4 → 4.5 (dots and colours instead of a pale core).
- **Lesson**: an idea that says "reuse the factor we have" deserves one multiplication before one
  line of code. Each effect has its own scaling law (area for bubbles, length for threads).

### Round 4.6 — landmark notes are dealt by theme — KEPT (modest)

- **Why**: candidate 3. The twelve named notes were the twelve most linked of the whole graph:
  Home 5, Family 3, Tech 3 — Work and Archive had no named entry point.
- **Change**: `notesReperes` takes the theme of each note and deals the places in turns (the best
  note of each theme, then the second of each…). Same twelve places, same minimum of ten links,
  same declutter. Rows read first this time (round 3's lesson 3).
- **Measured** (the pure function on the real graph): themes with a named landmark 3 of 5 → 5 of
  5 (Home 3 · Family 3 · Tech 2 · Work 2 · Archive 1). On screen at the opening view: "Pro acme"
  appears in the Work cluster; "Acme presentations" yields to the sub-theme "Acme" (round 3.3's
  rule); draw calls 650; errors 0.
- **Subjective**: readability 4.5 → 4.5 (fairer, not a half-point).

### Round 4.7 — a first-visit line of words — KEPT

- **Why**: candidate 5, "next step" — round 3 ended on "still no word for someone who never moves
  the mouse there". Wording is allowed this round.
- **Change**: on a first visit (no camera saved for this view), with a mouse, one line at the
  bottom of the stage: "Drag to turn · scroll to zoom · click a note", in the eight languages
  (`stage.hint`). Light ink on its own dark pill (16:1 on the dark backgrounds, 9.6:1 on Light,
  under test), never in the way of a click. `astuceUtile` (pure, tested) decides; the first press
  or wheel turn on the graph removes it for good.
- **Measured** (`step.js`): shown on a fresh instance; a drag → hidden, the flag stored; errors 0;
  +0.1 kB of strings per language.
- **Amended after looking at the other states**: on the note-open state the line was still there,
  telling to click a note over an open note. Opening a note now removes it too (own commit).
- **Subjective**: next step 4.5 → 5.
- **Lesson**: a new element is designed in one state and lives in all of them. Look at it in every
  state of the rubric before calling the round done — the fault was on the second picture.

### Round 4.8 — seen from close, the legend and Settings sit on glass — KEPT

- **Why**: second half of round 3's idea 1, and what the note-open pictures of 4.3–4.7 kept
  showing: with the camera inside the graph, bubbles and threads pass behind the legend (dim
  12 px ink) and "Settings" (no backing at all).
- **Attempt 1 — a dark edge around the glyphs (text-shadow)**: "Archive" and "Index" stayed
  washed over a bright bubble. Not enough.
- **Attempt 2 — kept; what differs**: the legend and "Settings" get the glass of the search field
  beside them (the legend's is drawn in its own margin: nothing moves); the counters keep the
  dark edge. Light glass on Light. What differs from the card reverted on the first night
  (round 1.4): 488 × 36 px hugging one line instead of a 460 × 208 slab.
- **Measured**: legend ink over a burning bubble 1.8:1 → 4.4:1 (arithmetic, under test); layout
  identical (legend text still at x = 33). At the opening view the glass is a quiet capsule over
  the empty corner, of a kind with the search field under it — visible, not a slab. Errors 0.
  CSS +1.1 kB.
- **Subjective** (note open): readability 4 → 4.5.
- **Lesson**: the reverted card of the first night was the right idea at the wrong size. "Reverted"
  records a dose as much as a direction — retry at the smallest size that does the job.

### Candidate 4 — colour space on the theme-name and ring textures — NOT A ROUND

Read before scheduling, as round 2 asked ("check them with one screenshot each before touching
them"): the theme-name sprites are never visible (`placerNomsThemes` sets `visible = false`
unconditionally — dead code since the sub-theme names took over), and the ring texture is pure
white, tinted by its material's colour, which the renderer already converts. Nothing on screen
would change. Left as it is; the dead sprites are in the next ideas.

## Final state after round 4 (eight rounds, eight kept; two amended after a look at another state)

Final pass on the final tree. The machine got worse during it (load 22, then 30 to 55 while other
sessions ran): the dark scenario went through `scn.js` as usual (35 minutes); the note-open
scenario timed out there (a locator that never saw two stable frames) and a first Light run timed
out on a screenshot at load 40–55. Note open, Light and reduced motion were then taken with
`step.js` (same page, same gestures, the contrast function borrowed from `scn.js`).

| | Baseline (0.7.4) | Final |
|---|---|---|
| Draw calls per frame (pan · mid · far) | 655 · 659 · 631 | 655 · 650 · 630 (mid from round 4.5's run, far from the reduced-motion run: at load 22 the dark scenario's windows held fewer than two frames) |
| Interactive / first graph paint | 17.7 s / 37.9 s at load 11–15 | 29.0 s / 62.1 s at load 22 — the machine, no claim |
| Own bytes, raw (gzip) | app.js 169.5 (53.2) · app.css 49.2 (11.2) · panel.css 36.5 (8.8) kB | 176.3 (55.5) · 51.6 (11.8) · 37.1 (9.0) kB — app.js +4.0 %; viewer page on the wire ≈ +0.6 % |
| Console errors | 0 | 0 — every run of the night, drag included |
| Contrast (DOM text) | 0 / 611 at rest · 0 / 641 note open | 0 / 612 at rest (the hint is the new node) · 0 / 641 note open · 0 / 612 on Light; min 5.34 |
| Overflow at 1280 | 0 | 0 (rest, note open, Light; panel at 1280 and 900) |
| Focus visible | 5 / 5 | 5 / 5 |
| Stars | none | none |
| Note open: the found hub | 101 px wide, hue 180 (pale cyan) | **52 px wide, hue 154** (rgb 57 235 158 — the legend's Family green) |
| Note open: legend ink over a burning bubble | 1.8:1, "Settings" with no backing | 4.4:1 on glass; "Settings" on the search field's glass |
| Mid zoom: near-white pixels in the centre · pale among the lit pixels | 31.1 % · 73.7 % | **15.9 % · 52.1 %** (same scenario, same gestures) |
| Far zoom: near-white pixels | 9.5 % | 1.5 % |
| Themes with a named landmark note | 3 of 5 | 5 of 5 |
| First visit: words on the stage | none | one line, eight languages, gone at the first gesture |
| Panel: empty px inside the ledger's rows · before a worker's events | 96 · 126 / 154 (de 190 / 206) | 0 · 12 / 12 (en, fr, de) |

| Subjective (dark at rest) | Start | End | Why |
|---|---|---|---|
| Hierarchy | 4.5 | 4.5 | Unchanged: legend, tinted sub-theme names, plain-ink landmarks — now with one in every theme. The legend sits in a quiet capsule, like the search field under it. |
| Readability | 4.5 | 4.5 | The web is a little lighter at the opening view; the tight centre before the layout settles is still busy. |
| Coherence / beauty | 4.5 | 4.5 | Opening view nearly identical; the gains are in the states judged apart. |
| Next step | 4.5 | 5 | A first visit is told in words what the stage does, and the words leave at the first gesture. |

Judged apart — **note open**: 4.5 / 4 / 4 / 4.5 → 4.5 / 4.5 / 4.5 / 4.5 (the found hub is a disc of
its theme's colour half as wide, its neighbours in view, the legend and "Settings" readable over
whatever passes behind). **Mid zoom**: coherence 4 → 4.5. **Far**: coherence 4 → 4.5,
readability 3.5 → 3.5. **Light**: 4.5 → 4.5 (white glass under the legend; threads as before, see
4.5). **Reduced motion**: 4 → 4, same gains at mid and far. **Panel, desktop**: density 3.5 → 4.5.

## Lessons carried forward (round 4)

1. A description of a picture names a symptom, not a defect. "A large saturated disc" was a size
   (one camera distance for every radius) *and* a colour (the glow adding a bubble's light to
   itself). Sample the pixel, compare it with the value the code meant, then decide what it is.
2. Before resizing or recolouring a thing, find which object draws it: the name over the found
   bubble was the landmark sprite, not the target sprite I gave a floor to.
3. "Reuse the factor we have" deserves one multiplication before one line of code: the bubbles'
   density factor is 0.8–0.9 at mid zoom, useless for threads, whose ink grows as
   threads / radius. Each effect has its own scaling law.
4. A new element is designed in one state and lives in all of them. The hint sat over an open
   note, the thinned threads vanished on Light: both were found by looking at the *other* states
   — one during the round, one only in the final pass. Visit every state of the rubric before
   closing a round whose change is not confined to one state by construction.
5. A grid pairs rows: as soon as one cell may grow, use independent flows. Empty space reads as
   room at the end of a card and as something missing in its middle.
6. Some candidates are already dead: the theme-name sprites are never shown
   (`placerNomsThemes` hides them unconditionally) and the ring texture is pure white tinted by
   its material — "declare their colour space" had nothing to fix. Check that an idea's object
   reaches the screen before scheduling a round for it.
7. Make a new assertion fail once: the hint's contrast test passed with 0–255 values fed to a
   function that takes 0–1. The glass test, printed first, said 3.0:1 and changed the design
   (0.62 → 0.72).
8. A hang right after a change is not always the machine either (round 2's lesson, mirrored): the
   panel ruler's screenshot hung because the page scrolls smoothly, so the clip box was read
   before the scroll and lay outside the viewport. Print the box.
9. Rounds whose served files do not overlap can share the clock: the two panel rounds ran while
   the viewer baseline measured (the viewer page loads no panel file — checked, not assumed).

## Next ideas (not tried)

1. **Close bubbles look flat**: a big bubble is now a matte disc of the right colour among glowing
   dots; a soft rim or a hint of shading from 6 px up would read as a sphere.
2. **Names of notes an agent touches** (the read / write / search target sprite) have a fixed
   world size: about 4 px tall at the opening view. Same on-screen floor as the other names —
   needs a stream event in the pass to be seen.
3. **A note open, threads everywhere**: with the camera inside the graph the whole web is at full
   strength behind the panel; dim the threads that do not touch the open note while it is open.
4. **Dead code**: the five theme-name sprites (canvas, texture, scene object each) are created and
   never shown; remove them or bring theme names back from afar, where sub-theme names give up.
5. **The hint on Light** is a dark pill on a pale stage; a light glass variant would sit better.
6. **Light and reduced motion through the full `scn.js` pass** on a quieter machine, and frame
   time / start-up on a machine with a GPU (unchanged since the first night).
7. **The vendored controls**: the phantom `pointerup` guard of round 3.4 is still needed.

## Test suite at the end (round 4)

`npm test`, once, on the final tree (after the last code commit; only this journal was written
afterwards): 1187 tests, 1187 pass (1173 at the end of round 3; this round adds nine test blocks
of its own, in `test/app.test.js` and `test/i18n.test.js`). The page smoke test was run with
every change to `public/app.js`; it caught one of them (the thread count read from a geometry
field its stub does not have — the count is now kept by the code that writes the threads). Test
servers (ports 4767 and 4768) stopped by PID after every run and checked silent at the end.

# Round 5 (2026-12-10)

Fifth run, and the first that owns **both** the desktop and the phone: one branch
(`feat/viewer5-loop`, from `release/0.7.5`), one stack of commits, every change measured on the
desktop states of this journal *and* on the phone rubric of `LOOP-JOURNAL-MOBILE.md` (its Round 5
has the phone side). Same knowledge-base copy (543 notes, 874 links). Candidates: round 4's next
ideas. Screenshots and data: `~/.claude/jobs/02575a2b/tmp/design/viewer5-loop/` (`base`,
`r1-threads` … `r9-target`, `final`, `final2`).

## Method this round

- **One server script, one commit at a time** (`serve.sh`): the files come from `git archive <ref>`,
  the script refuses a port that already answers, and prints the proof with every run — commit,
  PID, working directory, and that the `app.js` served has the hash of that commit's.
- **Candidates stacked as commits, measured in turn** while the next ones were written: each
  commit differs from the one before by one change, so each pass names its change. A quiet
  machine (load 2–7): one desktop state in 3 to 7 minutes instead of 28.
- **Per candidate**: the dark and Light states at rest and with a note open (`dpass.sh`), then the
  phone rubric's `phone` and `inter` phases. Full pass (dark, Light, reduced motion, mid, far;
  the whole phone rubric with CPU ×4 timing, the sheet, the taps pinned and hot) at the baseline
  and at the end.
- New small instruments: `ink.js` (share of thread-grey pixels in a picture), `pinch.js` (the
  camera's distance sampled through a pinch), `cool.js` (steps, seconds and residual speed when
  the layout stops, CPU ×4), and three steps in `step.js`: `act:` (posts a live-activity event to
  the server), `top` / `page:` (the unscrolled page), `NOZONES` / `FRESH` (a new instance's tiles
  left in place).

## Baseline (0.7.5, commit e8b955d)

| | Value |
|---|---|
| Draw calls per frame | idle 655 · mid 646 · far 622 · note open 282 |
| Own bytes, raw (gzip) | app.js 179.9 kB (56.8) · app.css 53.6 kB (12.2) |
| Console errors | 0 — rest, note open, Light, reduced motion |
| Contrast (DOM text) | 0 / 612 at rest · 0 / 641 note open · same on Light; min 5.34 |
| Overflow at 1280 · focus · stars | 0 · visible · none |
| Note open: thread ink in the picture, open ÷ closed, same camera | 10.3 % ÷ 10.4 % = **0.99** (the web as strong as with no note open) |
| Note open: the found hub, top · bottom luminance | 0.83 · 0.80 — a flat disc (hue 153, 54 px) |
| First-visit line, whole stage on screen (1280 × 800) | in view (y = 629–662) |
| First-visit line, themes tile of a new instance still above the graph | **under the fold** (y = 1125 of 800; a third of the stage shows) |
| First-visit line on Light | dark pill, light ink |
| A pinch or a drag during a camera flight | **undone**: camera 1945 → 1945 |
| Name over a note an assistant is reading (opening view) | **2.8 px** tall |

Subjective, dark at rest: hierarchy 4.5 · readability 4.5 · coherence 4.5 · next step 5 (round
4's final scores, confirmed). Note open: 4.5 / 4.5 / 4.5 / 4.5. Light 4.5. Reduced motion 4.

## Rounds

| # | Change | Target, before → after | Verdict |
|---|---|---|---|
| 5.1 | A note open: the threads that do not touch it step back | thread ink, note open ÷ closed, same camera: 0.99 → **0.61**; the open note's own threads at 0.4 | kept (amended for reduced motion) |
| 5.2 | Phone: "Close settings" is the foot of the sheet | see the mobile journal | kept |
| 5.3 | Seen from close, a bubble is shaded like a ball | found hub, top · bottom luminance 0.75 · 0.77 → **0.77 · 0.58**, hue 154 kept | kept (amended for reduced motion) |
| 5.4 | The first-visit line on white glass on Light | pill `rgba(4,18,15,.78)` + light ink → `rgba(255,255,255,.8)` + dark ink, 10:1 at worst | kept |
| 5.5 | The five theme-name sprites, never shown, removed | 5 canvases, textures and scene objects, a pass over every note each 8th step → none; app.js −1.8 kB | kept |
| 5.6 | The layout stops when it has cooled, not after 15 s | see the mobile journal (10 steps, hot → 303 steps, still) | kept (amended: framing at 15 s) |
| 5.7 | A gesture takes the camera from a flight in progress | pinch during a flight: 1945 → 1945 → **1000 → 375** | kept |
| 5.8 | The first-visit line stays above the fold | themes tile up, 1280 × 800: y = 1125 (under) → **751–783, in view**; whole stage on screen: 629–662, unchanged | kept |
| 5.9 | The name of a note an assistant touches keeps 14 px | 2.8 px → **13.9 px** at the opening view | kept |

### Round 5.1 — a note open: the web steps back — KEPT

- **Why**: round 4's idea 3. With the camera inside the graph every thread ran at full strength
  behind the panel, and the open note's own threads were no stronger than any other once their
  four seconds of light were over.
- **Change**: `filNoteOuverte` (pure, tested): while a note is open, a resting thread that does
  not touch it keeps 35 % of its opacity and one that does is drawn at 0.4 at least. Hidden
  threads stay hidden. No object: the shared threads buffer is rewritten once at open and close.
- **Measured** (`ink.js`, the note-open picture against the picture taken after Escape, same
  camera, same layout): thread ink open ÷ closed 0.99 → 0.61 — and that 0.61 *includes* the open
  note's 47 threads, now brighter. Draw calls with a note open 282 → 281 (final pass). Light:
  the open note's threads fan out, the rest is a faint web. Contrast, overflow, errors: 0.
- **Subjective** (note open): hierarchy 4.5 → 5 — the picture now says what the panel's chips say:
  this note, and where one can go from it.
- **Lesson**: compare a state with *its own* other state. The first number (ink 10.3 % → 21.9 %
  against the baseline's picture) said the change had made things worse: another run, another
  layout, another camera. Open against closed within one run is the only pair that holds.

### Round 5.3 — a ball, not a disc — KEPT

- **Why**: round 4's idea 1, the price it had accepted: under the glow's threshold a big bubble
  is one flat colour.
- **Change**: `ombreProche` / `ombreNiveau` (pure, tested): from 6 px of on-screen radius, eased
  in up to 20 px, a bubble takes a soft shade — full light on its upper part, 30 % underneath.
  One shared one-column texture, read by the notes' material as an occlusion map whose strength
  is 0 at the opening view: no object, no draw call, nothing brighter than the colour itself (so
  it cannot push a bubble back over the glow's threshold). A test guards the three places of the
  vendored bundle it leans on.
- **Measured** (`px.js`, same layout in both runs): the found hub's luminance top · bottom
  0.75 · 0.77 → 0.77 · 0.58, hue 154 → 154. Opening view: no bubble reaches 6 px; draw calls
  655 → 655.
- **Subjective** (note open): coherence 4.5 → 4.5 (reads as a lit ball; subtle on purpose).
- **Lesson**: before adding an object for an effect, look at what the material already has: the
  basic material carries an occlusion map with a strength — a shade that can be eased in for free.

### Round 5.4 — the line on Light, 5.5 — dead sprites — KEPT

Two small ones, each its own commit and pass. On Light the first-visit line was the one dark slab
on a pale stage: there it takes the white glass and dark ink of the legend (10:1 over the darkest
thing that can pass behind, under test); dark presets byte-identical. The five theme-name sprites
were created at start and hidden unconditionally: removed with their calls; nothing on screen
changes (same draw calls, same pictures), 1.8 kB less.

### Round 5.7 — a gesture takes the camera — KEPT

- **How it was found**: the phone rubric's pinch *failed at the baseline* (camera 1232 → 1232) and
  passed in the next run. Not noise: the library writes a camera flight (the automatic framing
  of a first visit, the aim at a note just opened) frame after frame until it lands, and a
  gesture made meanwhile is undone on the next frame. `pinch.js`, a pinch during a 4 s flight on
  0.7.5: 1945 → 1945, every sample; the same pinch after the flight: 1945 → 729.
- **Change**: at the start of every gesture (`controls` "start": mouse, wheel, touch) the flight
  is cut where the camera is — asking the library for the position the camera already has, with
  no duration, ends its flights and puts the camera back before anything is drawn. A test names
  the library code it leans on.
- **Measured**: pinch during a flight 1945 → 1945 → 1000 → 375; a second pinch 375 → 141. The
  rubric's pinch passed in every later run (six of six). Errors 0.
- **Lesson**: a check that fails once at the baseline is a finding, not a flake, until its trigger
  is named (round 3's lesson 2, again). The trigger here was *when* the gesture fell — and a slow
  machine stretches a 0.9 s window to ten seconds, which is the only reason it was ever seen.

### Round 5.8 — the first-visit line above the fold — KEPT

- **Measured first**: with set-up done the stage fits the screen at 1280 × 800 and the line is in
  view (y = 629–662). The candidate's "under the fold" is a *new instance*: with the themes tile
  still above the graph a third of the stage shows and the line sat 325 px under the screen.
- **Change**: `basAstuce` (pure, tested): the line sits at the bottom of the part of the stage
  that is on screen, follows the scroll, the resize and the tiles that come and go, and stays at
  the bottom of the stage when the whole stage shows or when too little of it does.
- **Measured**: themes tile up: y = 1125 → 751–783 (in view); scrolled by 300 px: still 751–783;
  scrolled past: back at the bottom of the stage. Whole stage on screen: 629–662, as before.
- **Subjective**: next step 5 → 5 at rest; on a new instance 4 → 5.

### Round 5.9 — the name of a note an assistant touches — KEPT

- **Why**: round 4's idea 2. The name over a note being read, searched or written had a fixed
  world size: 2.8 px tall at the opening view — where a first visitor watches the graph "light
  up, live".
- **Change**: the same on-screen floor as the other names (`hauteurNom`), 14 px; it grows upwards
  from where it sat and clears the bubble as drawn. From close: its world size, as before.
- **Measured** (`act:` posts a read event; sizes read from the scene, then a picture with the
  page's clock held during the hold): 2.8 px → 13.9 px tall, 13 → 64 px wide. Draw calls 663 →
  658 (same objects).
- **Still weak**: it can sit on a landmark name next to it, and the ring is still sized in world
  units (15 px at the opening view).
- **Lesson**: a transient element needs its instrument too. Five pictures showed nothing: a
  screenshot here takes longer than the event lives. Read the scene first (is it there, how
  big), then hold the page's clock to take the picture.

### Amendments after the final pass

- **Reduced motion** (own commit): the final pass's reduced-motion picture of an open note showed
  the web at full strength and a flat bubble — with no animation loop nothing redrew when a note
  opened or closed. One still pass at both moments. Re-shot (`final2`).
- **Framing at 15 s** (own commit, with 5.6): the 15 s at which the library used to stop the
  layout were also when a slow device got its last automatic framing; that framing keeps its
  place on the clock now that the layout runs to its end.

## Final state after round 5 (nine rounds, nine kept; three amended)

| | Baseline (0.7.5) | Final |
|---|---|---|
| Draw calls per frame (idle · mid · far · note open) | 655 · 646 · 622 · 282 | 659 · 644 · 628 · 281 |
| Own bytes, raw (gzip) | app.js 179.9 (56.8) · app.css 53.6 (12.2) kB | 187.0 (59.2) · 54.5 (12.5) kB — app.js +3.9 %; viewer page on the wire 624 910 → 614 261 bytes |
| Console errors | 0 | 0 — every run of the round |
| Contrast (DOM text) | 0 / 612 · 0 / 641 | 0 / 612 · 0 / 641, dark, Light, reduced motion; min 5.34 |
| Overflow at 1280 · focus · stars | 0 · visible · none | same |
| Note open: thread ink, open ÷ closed | 0.99 | **0.61** (0.79 in the final pass's view, where few threads cross the picture) |
| Note open: found hub, top · bottom luminance | 0.83 · 0.80 | **0.77 · 0.58**, hue kept |
| First-visit line with the themes tile up | under the fold | **in view** |
| First-visit line on Light | dark pill | white glass, dark ink |
| A pinch or drag during a camera flight | undone | **holds** |
| Name over a note an assistant touches | 2.8 px | **13.9 px** |
| Theme-name sprites never shown | 5 | 0 |

| Subjective (dark at rest) | Start | End | Why |
|---|---|---|---|
| Hierarchy | 4.5 | 4.5 | Unchanged at rest. |
| Readability | 4.5 | 4.5 | At rest as before; a note being read by an assistant now carries a name one can read. |
| Coherence / beauty | 4.5 | 4.5 | On this machine the rest picture is better spread (the layout goes on past 15 s); not claimed for a real one, where it had cooled anyway. |
| Next step | 5 | 5 | The line is seen on a new instance too. |

Judged apart — **note open**: 4.5 / 4.5 / 4.5 / 4.5 → **5** / 4.5 / 4.5 / 4.5 (the note and its
threads are the picture; the hub is a ball). **Light**: 4.5 → 4.5 (white pill; the open note's
threads fan out clearly). **Reduced motion**: 4 → 4, with the same note-open gains after the
amendment. **Mid / far**: unchanged.

## Lessons carried forward (round 5)

1. Compare a state with its own other state, in the same run (note open against closed): two
   runs do not share a layout or a camera, and a picture metric between them says nothing.
2. A check that fails once at the baseline is a finding until its trigger is named. This one was
   a real fault (a gesture undone by a camera flight) that only a slow machine made visible.
3. Read the candidate's premise before coding it: "the hint is under the fold at 1280 × 800" was
   false with set-up done and true on a new instance — a different state, a different fix.
4. A transient element needs an instrument that can hold it: read the scene, then hold the clock.
5. Look at what the material already offers before adding an object (the occlusion map).
6. Reduced motion is a state where *nothing redraws by itself*: every change that reacts to an
   event needs its still pass. Both note-open rounds missed it; the final pass found it (round
   4's lesson 4, once more — it now belongs in the per-candidate pass, not only the final one).
7. Stack candidates as commits and measure them in turn: nine rounds in the time of four.

## Next ideas (not tried)

1. **The ring around a touched note** is sized in world units (15 px at the opening view, 31 px
   from closer): give it the floor its name now has, and let the name yield to a landmark name
   it would cover.
2. **The stage on a new instance**: the themes tile leaves a third of the graph on a 1280 × 800
   screen; fold the tile to one line once the graph is ready.
3. **Per-candidate pass**: add the reduced-motion note-open picture (lesson 6).
4. **Shade on the relay bubbles** (sub-theme hubs) and a faint rim light, judged on a real screen.
5. **A flight cut by a gesture** could ease out over two frames instead of stopping dead.
6. Frame time and start-up on a machine with a GPU (unchanged since the first night).

## Test suite at the end (round 5)

Not run by the loop: it was cut off by the model usage limit after round 5 was committed. The full suite runs on release/0.7.6 instead.

# Round 6 (2026-12-11)

Sixth run, desktop and phone on one branch (`feat/viewer6-loop`, from `release/0.7.6`), the night
the viewer is deployed on its owner's NAS for the first time: the aim is the first impression of
a real person who opens it on a laptop and on a phone. So this round starts with a **round 0 as a
UX designer** — the whole journey, not the list of next ideas — and adds one score to the rubric
(added, never edited): **first 10 seconds**, 1–5, "does it look finished, and is it clear what to
do?", judged on the first screen of each landing state with no scroll and no gesture.
Knowledge-base copy: `~/.memglow/eval/kb-2026-12-07` (573 files; the viewer draws the same 543
notes and 874 links as before). Screenshots and data:
`~/.claude/jobs/02575a2b/tmp/design/viewer6-loop/` (`base`, `final`). The phone side is in
`LOOP-JOURNAL-MOBILE.md`, Round 6.

## Round 0 — the journey, looked at fresh

Walked on the baseline (0.7.6, commit cd9ee41), 1280 × 800 and 390 × 844, a new instance and a
set-up one, then the panel with a week of canned maintenance. Ranked by what a first visitor meets:

1. **A new instance opens on a form, not on a memory.** Step 1 of the set-up is nine full-width
   rows holding one tick box each: 528 px of list. "Next" sits at y = 796 of an 800 px screen, the
   graph — the thing the page is for — is wholly under the fold, and a "Back" button shows on the
   first step, where there is nothing to go back to.
2. **Once set up, the first visit puts a second form over the graph.** "What are your big
   themes?" comes up by itself: 480 px between the title and the graph on a laptop (204 px of
   graph left), 893 px on a phone — the whole first screen, no graph at all.
3. **What maintenance did overnight has no door, and no sentence.** The panel is reached by the
   gear, then "Control", sixth button under the sliders. Its first card speaks of the week and
   draws the last 24 hours as dots on three lanes: which note was touched is three cards down.
4. **Reading a note starts with scrolling.** A hub's 24 linked-note chips stand between its
   description and its text: the text begins 840 px into a 552 px panel (phone: 1085 px into a
   726 px sheet) — not one line of it on the first screen — and it is one grey block, a
   "## Heading" weighing what a sentence weighs.
5. **"Live" cannot be seen.** The ring around a note an assistant touches is an 8 px sprite at the
   opening view (round 5 made its name readable, not the ring).
6. **The tab is anonymous**: no icon on the viewer page (a grey globe, and a 404 for
   `/favicon.ico`), though the panel has one.

What already works and was left alone: the landing of a set-up instance (the graph framed whole,
counters, legend, search, one line of words), the open note's picture, the panel's first card.

## Instruments this round

- `probe.js` — one fresh server, the journey's states in order (set-up pending, themes tile,
  rest, a hub found), desktop and phone: boxes of what matters (list, "Next", tile, stage, door,
  chips, where the note's text starts) read from the DOM once the thing is on screen, and the
  ring's on-screen size read from the scene after a posted "read" event. The first version waited
  3.5 s instead of waiting for the tile: on this machine (load 6–9, one frame every 4 s) two of
  its baseline boxes were empty. It now waits for the element; the two boxes were measured again.
- `panel.js` (round 4's, canned week) for the panel's first screen; `dpass.sh` (dark, Light: rest,
  mid, far, note open) and the phone rubric (`measure.js`, all phases; `taps3.js`) at the baseline
  and on the final commit.
- **Stacked commits, one pass**: the nine changes touch nine different things on screen (a list,
  a tile, a link, a block of the panel, the chips, the ring, the head of the page, the note's
  text, a button), so each targeted number can only be moved by its own commit. The targeted
  numbers were read at the baseline and on the last commit; the fixed rubric likewise. Stated as
  a limit: a regression seen in the final pass would have needed a bisection — there was none.
- The baseline pass cost 70 minutes for the desktop states alone (other sessions on the two
  cores): `serve.sh` got a `pin` file so commits could be stacked while it ran without being
  served to it.

## Baseline (0.7.6, commit cd9ee41)

| | Value |
|---|---|
| Draw calls per frame | idle 654 · mid 645 · far 622 · note open 278 |
| Own bytes, raw (gzip) | app.js 187.0 kB (59.2) · app.css 54.5 kB (12.5) · control.js 107.3 kB (30.8) · panel.css 37.1 kB (9.0) |
| Console errors | 0 — rest, note open, Light, new instance, probe |
| Contrast (DOM text) | 0 / 612 at rest · 0 / 641 note open · same on Light; min 5.34 |
| Overflow at 1280 · focus · stars | 0 · visible · none |
| New instance, 1280 × 800: tools list · "Next" · graph on screen | 528 px · y = 796–828 (4 px above the fold) · 0 px (the stage starts at 865); "Back" shown on step 1 |
| First visit, themes tile: height · graph on screen | 480 px · 204 of 578 px |
| Door to the panel on the page | none (gear → sixth button) |
| Panel, first card: the last 24 hours in words | none (dots on three lanes) |
| A hub found: chips · their height · the text starts at · text on the first screen | 24 · 560 px · 840 px into a 552 px panel · 0 px |
| Ring around a touched note (sprite, opening view) | 8.4 px, 18–21 px once spread |
| Tab icon · theme colour | none · none |

Subjective, dark at rest: hierarchy 4.5 · readability 4.5 · coherence 4.5 · next step 5 (round
5's final scores, confirmed on this run's pictures). Note open 5 / 4.5 / 4.5 / 4.5.
**First 10 seconds** (new): new instance 2.5 · first visit after set-up 3 · set-up done 4.5 ·
panel 4.

## Rounds

| # | Change | Target, before → after | Verdict |
|---|---|---|---|
| 6.1 | Set-up step 1: the tools three abreast on a computer | list 528 → **171 px**; "Next" y = 796–828 (cut) → **401–433**; graph on the first screen 0 → **330 px** | kept |
| 6.2 | The themes screen that comes up by itself is one line | tile 480 → **58 px**; graph on screen 204 → **578 px** (all of it); "Choose what to protect" opens the whole form, focus in it | kept |
| 6.3 | A door to the control panel in the page header | gear + sixth button → **one named link**, 151 × 32, top right; stage top unchanged (101) | kept |
| 6.4 | Panel: the last 24 hours in words on the first card | 0 → **3 lines, by note, newest first**, above their chart; nothing when nothing changed | kept |
| 6.5 | A note's linked notes fold to eight chips | chips 24 → **8 + "+ 27 more."**; 560 → 184 px; text starts at 840 → **464 px**; text on the first screen 0 → **88 px** | kept |
| 6.6 | The ring around a touched note keeps a size on screen | sprite 8.4 → **44 px** appearing, 18–21 → **72–78 px** spread | kept |
| 6.7 | Tab icon and theme colour on the viewer page | none → the panel's dot; `theme-color` = the page background | kept |
| 6.8 | A note's titles, quotes and code blocks get their weight | one grey block → bold titles, dim quotes, monospace code; the text unchanged, character for character | kept |
| 6.9 | A button hidden with `hidden` is hidden | "Back" on step 1: shown → **gone** (and "Remove the key" after the key is removed) | kept |
| — | A flight cut by a gesture eases out | not done: see below | — |
| — | Shade and rim light on the sub-theme hubs | not a round: see below | — |

### Round 6.1 — the tools three abreast — KEPT

- **Why**: critique 1. The first thing a new instance shows.
- **Change** (`app.css`, from 900 px up; one class in `setup.js`): the list is a three-column
  grid; a ticked tool, which carries its help and its command, takes the whole row
  (`mg-setup__client--aide`, dense flow so no hole is left beside it). The phone keeps its column.
- **Measured** (`probe.js`, 1280 × 800): list 528 → 171 px, nine tools on three rows; "Next"
  796–828 (cut by the fold) → 401–433; the stage starts at 470 instead of 865: 330 px of the
  graph, its counters, legend and search on the first screen. One tool ticked: its row is
  1214 px of 1214, list 296 px, graph 305 px. Overflow 0, errors 0. Phone: list 622 → 622 px.
- **Said as it is**: the "after" server had an activity token and the baseline had none; without
  a token the step carries one more line (the orange warning) and the same picture reads "Next"
  at about 440–470 and 292 px of graph (`final/fresh-top0.png`). The list is the same 171 px.
- **Subjective**: first 10 seconds, new instance 2.5 → 4 (with 6.9).
- **Lesson**: a list of nine one-word choices is not nine rows. Count the words in a row before
  giving it the page's width.

### Round 6.2 — the themes screen is one line until asked — KEPT

- **Why**: critique 2, and round 5's idea 2. The candidate said "fold it once the graph is
  ready": a tile that folds after the reader has started it is a jump. What differs: it is one
  line from the start when it comes up **by itself**, and whole when it is **asked for**
  (Settings, step 3 of the set-up, its own button).
- **Change**: `zonesFolded` / `zonesFoldLine` (pure, tested): the folded tile is its title, one
  sentence — "5 groups found in your notes: Family, Work, Home, Tech, Archive." — and two
  buttons, "Choose what to protect" and "Not now". Two new texts, eight languages.
- **Measured**: tile 480 → 58 px; stage top 596 → 175; graph on screen 204 → 578 px. "Choose…":
  the whole form (480 px), the focus on its first box. "Not now": tile gone, as before. Errors 0.
- **Subjective**: first 10 seconds, first visit 3 → 4.5; hierarchy on a new instance 4 → 4.5
  (round 1's "the first-run tile still pushes the graph down" is closed).
- **Lesson**: "shown by itself" and "asked for" are two states of one screen; the size that suits
  a person who clicked is wrong for a person who did not.

### Round 6.3 — a door to the panel — KEPT

- **Why**: critique 3, first half. The morning's question — what did it do overnight? — had its
  answer two taps and a scroll away, behind a word ("Control") that does not say so.
- **Change**: a link at the right of the page title, moon + "Control panel" (`control.title`, a
  text that exists in the eight languages). The button in Settings stays.
- **Measured**: link 151 × 32 at x = 1113, y = 25; header height 61 → 61; stage top 101 → 101;
  contrast 0 / 613 failing at rest, dark and Light (the link is the new node); focus ring visible (the `.bn-btn` rule); overflow 0.
- **Subjective**: next step stays 5; first 10 seconds, set-up done 4.5 → 4.5 (one more thing to
  do is in view, nothing moved).
- **Not done**: a live figure on the door ("3 changes last night") — it needs the panel's data
  on the viewer page; next ideas.

### Round 6.4 — the panel says the last 24 hours — KEPT

- **Why**: critique 3, second half, and the brief's "morning summary".
- **Change**: `controlNight` (pure, tested): what the workers that are on changed or stumbled on
  in the last 24 hours — never a pass that changed nothing — newest first, three lines and "and n
  more" (a link to the workers). Each line: the worker's dot, the time, the existing event
  sentence with the note's name. Above the 24-hour chart, whose title it becomes. Nothing in 24
  hours: no block, the chart's own "No maintenance in the last 24 hours." says it. Two new
  texts, eight languages.
- **Measured** (`panel.js`, canned week, dark and light, 1280 and 390): the block reads "Last 24
  hours: 3 changes" and three named lines; first card about 400 → 547 px on a computer (read on
  the two pictures), still whole on the first screen with the three summary cards under it;
  overflow 0; tiny text and small targets as before; phone: see the mobile journal.
- **Subjective** (panel): first 10 seconds 4 → 4.5 — the card answers "this week" in its title
  and "last night" in words.
- **Lesson**: a chart of events is a picture of *when*; the morning's question is *what*. Put the
  words above the picture they explain.

### Round 6.5 — eight chips, then the text — KEPT

- **Why**: critique 4, first half. Measured first: with a hub open not one pixel of the note's
  text was on the first screen, on either device.
- **Change**: `liensMontres` (pure, tested): the first eight linked notes and one "+ n more."
  chip (an existing text); a tap unfolds every linked note in place and moves the focus to the
  first new chip. The cap of 24 is gone: the count on the chip is what it reveals (35 for this
  hub). Ten or fewer are simply shown.
- **Measured** ("The family", 47 links): chips 24 → 9 (8 + the fold); 560 → 184 px; the text
  starts 840 → 464 px into the 552 px panel; text on the first screen 0 → 88 px. Unfolded: 35
  chips, focus on a chip. Contrast 0 failing with the note open (0 / 635, dark and Light).
- **Honest limit**: 88 px is four lines. This hub's description is six lines long; the chips were
  the part that could give way.
- **Subjective** (note open): readability 4.5 → 5 with 6.8.

### Round 6.6 — the ring can be seen — KEPT

- **Why**: critique 5, round 5's idea 1 ("give it the floor its name now has").
- **Change**: `echelleAnneau` (pure, tested), built on the names' `hauteurNom`: the sprite keeps
  44 px on screen when it appears and 72 px once spread (the ring is 78 % of the sprite: 34 then
  56 px, a 2 px line). From close its world size is the larger one: nothing changes there.
- **Measured** (a "read" event posted to the server, the scene read every 0.7 s): sprite 8.4 →
  44 px appearing; 18–21 → 77–78 px spread (the camera is flying towards the note meanwhile).
  Draw calls: same objects.
- **Not shown**: a picture. The ring lives eight seconds and a screenshot here takes sixty
  (round 5's lesson 4); the number is from the scene. To be looked at on a real screen.
- **Not done**: the name yielding to a landmark name it covers (second half of the idea).

### Rounds 6.7, 6.8, 6.9 — three small ones, each its own commit

- **6.7** The viewer page declared no icon: it takes the panel's dot (a data URL its policy
  already allows) and a `theme-color` equal to the page background. Probe: icon no → yes.
- **6.8** `lignesNote` (pure, tested) cuts a note's text into runs of one kind — title, quote,
  fenced code, text — and the panel gives each its weight. The marks are kept, the runs joined
  are the text character for character, every run is a text node or a span holding one: nothing
  is parsed as HTML. A "#" inside a fenced block is a comment, not a title.
- **6.9** Found on the baseline's own picture: `.bn-btn { display: inline-flex }` beat the
  browser's rule for `[hidden]`. One rule. Probe: "Back" box on step 1 → none.
- **Lesson** (6.9): the defect had been in every wizard picture of five rounds. A fixed pass
  that measures boxes does not read buttons; read the screen like a person at least once a round.

### Not done

- **A flight cut by a gesture eases out.** Read first: the gesture that cuts the flight is the
  motion that follows it — the camera continues under the finger from the frame of the cut, so
  there is no dead stop to soften, except for one wheel notch. And an ease-out is a few frames: at
  one frame every four seconds here it can be neither seen nor measured. Left for a GPU machine.
- **Shade and rim light on the sub-theme hubs.** Read first: the hubs are wireframe globes drawn
  with the basic material (a rim light needs another object or another material), and with a
  note open they are 7–8 px in radius on screen, where round 5's shade is at 3 % of its strength
  (it starts at 6 px and is whole at 20). Nothing on screen would change. Not scheduled.

## Final state after round 6 (nine rounds, nine kept)

Final pass on the last code commit (ce8d0f1): `probe.js`, the dark and Light states, the phone rubric
with every phase, `taps3.js`, the panel with its canned week.

| | Baseline (0.7.6) | Final |
|---|---|---|
| Draw calls per frame (idle · mid · far · note open) | 654 · 645 · 622 · 278 | 636 · 651 · 619 · 279 (no object added; the ring's sprite existed) |
| Own bytes, raw (gzip) | app.js 187.0 (59.2) · app.css 54.5 (12.5) · control.js 107.3 (30.8) · panel.css 37.1 (9.0) kB | 191.1 (60.7) · 57.4 (13.2) · 108.9 (31.3) · 38.1 (9.2) kB — app.js +2.2 %, app.css +5.4 %; the viewer page on the wire ≈ +3.2 kB (+0.5 %) |
| Console errors | 0 | 0 — every run of the round |
| Contrast (DOM text) | 0 / 612 at rest · 0 / 641 note open | 0 / 613 · 0 / 635 (fewer chips), dark and Light; min 5.34 |
| Overflow at 1280 · stars | 0 · none | 0 · none |
| Focus | visible | not re-run; the new controls take the existing rules (`.bn-btn`, `.mem-lien`, the panel's `:focus-visible`) |
| New instance, 1280 × 800: tools list · "Next" · graph on the first screen | 528 px · 796–828 (cut) · 0 px | **171 px · 401–433 · 330 px** |
| "Back" on the first step | shown | **gone** |
| First visit, themes tile: height · graph on screen | 480 px · 204 px | **58 px · 578 px** (the whole stage) |
| Door to the panel on the page | none | **a named link in the header** (151 × 32) |
| Panel, first card: the last 24 hours in words | none | **3 named lines** (and "and n more") |
| A hub found: chips · the text starts at · text on the first screen | 24 · 840 px · 0 px | **8 and "+ 27 more." · 464 px · 88 px** |
| Ring around a touched note (sprite, opening view) | 8.4 px, 18–21 px spread | **44 px, 72–78 px spread** |
| Tab icon · theme colour | none · none | the panel's dot · the page background |
| Desktop controls (phone rubric's sanity) · HUD tools · panel length | 305 · 468 × 114 · 3 502 px | 306 (the door) · 468 × 114 · 3 502 px |

| Subjective (dark at rest) | Start | End | Why |
|---|---|---|---|
| Hierarchy | 4.5 | 4.5 | Unchanged at rest; one quiet link more in the header. |
| Readability | 4.5 | 4.5 | At rest as before. |
| Coherence / beauty | 4.5 | 4.5 | Unchanged at rest. |
| Next step | 5 | 5 | The panel is one click from the first screen. |
| **First 10 seconds** — new instance | 2.5 | 4 | A compact first step, "Next" in view, no stray "Back", and the memory itself on the first screen. Still a form first. |
| **First 10 seconds** — first visit after set-up | 3 | 4.5 | The whole graph, and one line that says what was found and what to do about it. |
| **First 10 seconds** — set-up done | 4.5 | 4.5 | As it was, with its tab icon and the door. |
| **First 10 seconds** — panel | 4 | 4.5 | The week in the title, last night in words. |

Judged apart — **note open**: 5 / 4.5 / 4.5 / 4.5 → 5 / **5** / 4.5 / 4.5 (the text begins on the
first screen and has titles). **Light**, **mid**, **far**: unchanged
(Light re-shot at rest, mid and with the hub open: contrast 0 / 613 and 0 / 635, the fold and the titles on the same dark card). **Reduced motion**: not visited by this round's pass — every change is DOM
or CSS except the ring, whose size is computed in the same still pass as its name (round 5.9).

## Lessons carried forward (round 6)

1. **Walk the journey before reading the list of ideas.** The five candidates handed to this
   round were the last round's leftovers — the ring, the tile, a shade, an ease-out. The walk
   found what a first visitor meets first: a form over the graph, a button that should not be
   there, no way to the panel. Two of the five candidates turned out to have nothing to show.
2. **A fixed pass measures boxes; a person reads buttons.** "Back" on step 1 was in every wizard
   picture since the wizard exists.
3. **Folded when it comes by itself, whole when asked for**: one screen, two entrances, two sizes.
4. **Count before folding**: the chips fold only from eleven (a chip that hides one or two chips
   saves nothing), and the count on the fold is what it reveals — the old silent cap of 24 would
   have made "+ 16 more" a lie for a note with 47 links.
5. **An instrument that waits a fixed time measures the machine.** `probe.js` read two empty
   boxes at 3.5 s. Wait for the thing, then read it (round 1's lesson 3, again).
6. **When changes do not overlap on screen, stack them and read each one's own number** — nine
   rounds in the time of two full passes. The price is stated: no per-round regression pass.

## Next ideas (not tried)

1. **A live figure on the door**: "3 changes last night" beside "Control panel" — the viewer page
   would read the panel's events once.
2. **The set-up beside the graph on a wide screen**: at 1280 px and more, the wizard in a left
   column and the graph on the right, so a new instance opens on its memory *and* its first step.
   On a phone the wizard still hides the graph entirely (list 622 px).
3. **The open note's description**: six lines for a hub; clamp it to three with "more", so the
   text starts higher still.
4. **The ring on a real screen** (44 → 72 px), and the touched note's name yielding to a
   landmark name it covers.
5. **The themes form's status line** says "Nothing protected yet: choose and save." over five
   ticked boxes (first night's remark, still there).
6. Frame time, start-up and the flight's ease-out on a machine with a GPU.

## Test suite at the end (round 6)

`npm test`, once, on the final tree (the last code commit, ce8d0f1; only the two journals were
written afterwards): 1234 tests, 1234 pass, 0 fail. Nine tests were added by this round —
`setup.test.js` (the three-column list, the hidden button), `organisation.test.js` (the folded
themes screen and its eight languages), `mobile.test.js` (the door, the tab icon), `i18n.test.js`
(the last 24 hours), `app.test.js` (the chips fold, the ring, the note's text) — and one existing
assertion was updated (the touched note's name now shares its distance with the ring). The page
smoke test was run with every change to `public/`. Test servers (ports 4861 and 4852) were
stopped by PID after every run and checked silent at the end. `CHANGELOG.md` was not touched.
