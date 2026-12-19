# UX redesign — the phone area — journal

Area **phone** of `docs/DESIGN-DIRECTION.md` (§ 9): `public/phone.js`, `public/phone.css`,
`test/ux-phone.test.js`, and the `phone.` keys of the eight language files (after
`"settings.close"`). Branch `feat/ux-phone`. Owner's rules: one hand, one thumb; no stars.

## Instrument

`<scratch>/tmp/design/ux-phone/` — `serve.sh` (port 4884, served straight from this
worktree, its own copy of the 543-note knowledge base, stopped by PID), `ph.js` (one page load,
the phone walked with real touches: `page.touchscreen.tap` and CDP `Input.dispatchTouchEvent`).
Devices: iPhone 13 (390 × 844, touch), a 360 × 740 Android, the iPhone in landscape, paper,
reduced motion, and a 1280 px desktop for the sanity picture.

Per state (rest, sheet open, search, note, Settings, under the first screen) the audit of the
mobile rubric, with one change taken from its lessons: **a control or a text counts only if it is
what a finger at its centre touches** (`elementFromPoint`), so what lies under a sheet or a scrim
is not measured as if it were on screen. Then the interaction checks: the sheet follows a finger,
comes to rest at a stop, scrolls its list when open; the scrim and the strip toggle it; the
search field takes the focus from the tap, 16 px, and stays above a keyboard (viewport shrunk to
58 %); a note opens from a result, scrolls, stays on a small pull, closes on a long one; Settings
opens from the bar and hands the focus back to its tab; the back gesture after each layer; the
pinch that starts on a bubble.

Known limits of the instrument, all met tonight:

- the machine was shared with the four other areas' browsers (load 14 to 24 on two cores, WebGL in
  software): a frame took up to 11 s. The graph's own render loop is therefore **paused** while
  the chrome is walked (`pauseAnimation`), resumed for the pinch. Transition times measured in
  frames say nothing here (a 280 ms transition "took" 0.4 to 1.5 s, in 3 to 6 frames); the 300 ms
  budget is held by construction instead — one duration token, `--ph-d: 280ms`, and a test that
  refuses any phone transition or animation over 300 ms;
- CPU throttle ×4 and DPR 3 were kept for the final pictures only, for the same reason;
- no `system-ui` font in the headless browser: the pictures show a monospace face, so "Night
  Shift" is cut in the bar there (11 monospace characters in 78 px) and is not on a phone;
- a scripted flick whose samples arrive more than 120 ms apart is a slow drag for the page (and
  rightly so): the harness pulls further than a third of the way instead.

## Baseline (the foundation, `d128c62`)

Picture: `ux-phone/base/p390-rest.png`. The dock is a card in the flow under the stage; three
floating tools (Themes, magnifier, gear) sit on the graph's foot; the door to Night Shift is a
moon in the top bar, out of the thumb's reach; "Last 24 hours" shows two lines and the rest is a
page scroll away — a scroll that can only start on that strip, since the stage takes every finger.

## Round 1 — the phone becomes an app (kept)

**What.** Three layers:

1. the memory, from the bar down to the sheet's strip (the canvas is `100dvh − bar − thumb bar −
   strip + 14 px`, tucked under the sheet's round corners);
2. the dock as a **bottom sheet with two stops** — an 88 px strip (handle, "Last 24 hours", the
   day's sentence) and open (to 44 px under the top bar). It follows the finger (`touchmove`, not
   passive; a rubber band past each stop), comes to rest by speed (a flick of 0.35 px/ms decides)
   or by place (a third of the way changes stop), opens on a tap of the strip, closes on the scrim.
   Open, the list scrolls under the finger and the sheet moves only when the list is at its top.
   Under the first screen and while searching the strip steps aside;
   then the **thumb bar** in `#mg-phone`: Memory · Today · Search · Night Shift · Settings, 60 px
   plus the home indicator, a light that glides under the lit tab (the one spring of the page), a
   dot on "Today" when an assistant acted while the sheet was down;
3. what covers everything: the note's reading sheet (theme-coloured top edge, grab handle, a pull
   from its top closes it — 110 px, or a quick 24 px), Settings (the stage's sheet, raised over
   the bar), and the search — one 50 px field kept **above the keyboard** (`visualViewport`), the
   matching notes above it, a cross to leave.

"Memory" closes everything and returns to the first screen; tapped again there, it recentres the
graph. At the foot of the open sheet, "Memory cost" (and "Assistant" when it is there) scroll to
what lies under the first screen — the page no longer needs a free strip to start a scroll.

The back gesture: one history entry for the sheet or the search (the search *takes over* the
sheet's entry, `replaceState`, so nothing is pushed while a `back()` is still on its way);
Settings opened from an open sheet waits for the sheet's entry to be used up. The note and
Settings keep the stage's own entries (mobile round 1).

Everything that replaces a control of the page waits for the class `mg-phone`, which phone.js
sets: without the script the page keeps the foundation's layout and stays whole.

**Measured (iPhone 390 × 844, ink; `ux-phone/r1/`, `r1b/`).**

| | Baseline | Round 1 |
|---|---|---|
| Controls under 44 px — rest / sheet open / search / note / Settings | 0 at rest | 0 / 0 / 0 / 0 / 0 |
| Horizontal overflow | 0 | 0 in every state |
| Contrast failures (DOM text) | 0 | 0 in every state |
| Fields under 16 px | 0 | 0 (search 16 px) |
| Console errors | 0 | 0 |
| Taps to Night Shift / Settings / Search / today's list | top bar (out of reach) / 1 / 1 / a page scroll | 1 / 1 / 1 / 1, all in the bottom 60 px |
| Graph on the first screen | 56 → 756 px, the tools on it | 56 → 696 px, clear but "Themes" |
| Sheet: follows the finger / rests at a stop / list scrolls when open | — | yes (top 100 → 190 mid-drag → 696) / yes / yes (list 130 px, sheet still) |
| Scrim closes, strip opens | — | yes / yes |
| Search: focus from the tap, field in view with the keyboard | field at the stage's foot | yes — field 12,782 308 × 50; keyboard up: bottom at 478 of 490, results above |
| Note: opens from a result, scrolls, small pull stays, long pull closes | no pull | yes / 225 px, page 0 / stays / closes |
| Settings: opens, focus on "Close", focus back on the tab | focus back on the gear | yes |
| Back: after the sheet / the search / sheet then Settings | leaves the page | closes each, URL unchanged, history length unchanged |

**Subjective.** Thumb reach 3 → 5 (every destination in the bottom 60 px; "Close" under the thumb
in both sheets). Clarity 4 → 4.5 (one bar says where one is). Beauty 4 → 4.5 (the sheet, the
strip and the bar read as one piece of the same material). Readability 4.5, unchanged (rows 16 px).

**Found by the first pass, fixed before the keep:**

- "Memory cost" closed the sheet and did not scroll: the step back that uses up the sheet's entry
  restored the page's scroll after the scroll had started. Our entries are layers, not places:
  `history.scrollRestoration = "manual"`, and what waits for the entry runs after the step.
- Behind the search, the tiles under the first screen read through the sheet's scrim when the
  viewport is short (an Android keyboard): the search has its own, deeper scrim (88 % of the page).
- "Close settings" had lost its fill under the shell's button rule: it is the sheet's one filled
  button again, as "Close" on a note.

**Lesson.** A history entry of one's own is not free on a page that scrolls: the browser restores
the scroll on the way back, after `popstate`. Say `manual` when the entries are layers.

## Round 2 — a pinch that starts on a bubble (see the numbers below)

**Why.** Mobile round 6, "The pinch": the first finger lands on a bubble, the library starts
dragging it and switches the camera controls off; the second finger is never seen by them. With
543 notes framed in a phone's width a sixth of the scene is bubbles.

**What, without touching app.js or the vendored library.** A capture listener on `#mem-graphe`
(phone.js): when a second finger comes down, the drag is ended the way the library ends one — a
non-bubbling `pointerleave` on its canvas, which only its drag controls listen to. Their
`dragend` switches the camera controls on again *before* the canvas hears the second finger, so
the controls (which had kept the first finger since its `pointerdown`) start a two-finger zoom.
The bubble is put back where it was taken from, pinned or free as it was (the library keeps both
on the node during a drag; the nodes come from `memglow.stage.nodes()`). The same is done once
more after the canvas has heard the second finger, in case that one landed on a bubble too. One
finger still drags a bubble.

**Measured (`ph.js pinch`, every note pinned, first finger on the bubble "CONTEXTE", 3 px of
travel before the second finger, then both apart; the same gesture with `setupPinch()` taken out
of the served file).**

| | Without (`r1nofix`) | With (`r1fix`, `r2`) |
|---|---|---|
| Camera distance | 1000 → 1000 | 1000 → 446 · 1994 → 889 |
| The bubble | dragged 65 units (13 drag callbacks) | where it was, still pinned (1 drag callback, then its end) |
| A note opened by the gesture | no | no |
| One finger on a bubble afterwards | drags it | drags it (5 callbacks, 37 units) |
| Console errors | 0 | 0 |

**Kept.** A first version counted fingers by `pointerdown` / `pointerup` alone; a lift that is
never heard would have left every later one-finger drag cancelled, so a primary touch (the first
finger of a new gesture) now resets the count.

**Lesson.** The instrument's "one finger still drags" failed once for its own reason: the bubble
it aimed at had left the screen with the zoom that had just succeeded. A check that follows a
gesture must pick its target after it.

**For the stage's owner.** Nothing is needed in `app.js`. If the stage later wants this in its own
file, it is `graphe.controls().enabled = true` + ending the drag when `suiviDoigts` counts two.
