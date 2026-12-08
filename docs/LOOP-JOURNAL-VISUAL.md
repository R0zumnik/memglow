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
  Housing, Heating climate, Mac, Ca savings…); hierarchy 3 → 3.5 (group names now sit above the
  dots as a second level). Still weak: a name over a dense hub ("Mac") is washed out by the glow,
  and one-note groups ("Raz", "Second") add noise.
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
