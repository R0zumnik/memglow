# Loop journal — "Souffle", the panel area (Night Shift, `/panel`)

Branch `feat/ux-panel`, from the foundation of `feat/ux-redesign` (docs/DESIGN-DIRECTION.md § 4.6
and § 9, panel). Files of the area only: `public/panel.html`, `panel.css`, `control.js`,
`test/ux-panel.test.js`, the control.js part of `test/i18n.test.js`, and the `panel.*` keys added
after `"panel.foot"` in the eight language files. Nothing frozen was touched.

**Goal.** Opened in the morning, the page says in five seconds what the workers did overnight and
what waits for a decision — a read, not a dashboard.

## Instruments

`~/.claude/jobs/02575a2b/tmp/design/ux-panel/`: `serve.sh` (port 4883, this worktree, stopped by
PID), `pshoot.js` (the panel only, no WebGL: first screen + full page + the shared audit —
overflow, contrast, small targets — plus what the first screen holds: the sentence, the events in
view, their links, looping animations), `act.js` (the interactions one after the other), and two
data sets: the canned week (`paneldata.js`) and `realdata.js`, the production workers' own events
of the last seven days (read-only copy, shifted so the newest is six hours old). The clock of the
page and of the data is set to 08:40: the morning read. Headless Chromium has no system
interface font: body text is drawn in a monospace fallback, so every width measured is wider
than on a real screen.

## Baseline (the foundation's panel)

| | 1440 × 900 | 390 × 844 |
|---|---|---|
| Page height, canned week | 5 698 px | 11 525 px |
| First screen | a deep card: "memglow tidied 15 things this week", a tally, three lines of the log ("Structure fix: MEMORY, The index lists a part directly (R1)"), a three-lane chart, then three figure cards | the sentence, the tally, the verdict; the first event at the fold |
| Events that open their note | 0 | 0 |
| Real data | "Note split: project-xy-tickets-crm-resellers, 2 part(s): project-xy-tickets-crm-resellers-partner-deals, …" — the log line itself | same |
| Decisions | a list of rows under "Maintenance", 900 px down | 2 900 px down |
| Top | two rows: brand + server pill + selects, then five tabs | 144 px before the content (52 stuck) |

Pictures: `ux-panel/base/`.

## Round 1 — the page is rebuilt as a story — KEPT

- **Why.** The first screen answered "how much this week?" with figures; the morning's question is
  "what happened last night, and what do I have to do?". Events were log lines; none led anywhere.
- **Change.**
  - *One sentence* in the display face, made of what happened only: "Last night memglow split 1
    note and fixed 2 links." Each deed is underlined in its worker's colour; the list is joined
    by `Intl.ListFormat` in the page language. "Last night" only when every change fell between
    yesterday 18:00 and 09:00 and it is not yet the afternoon; otherwise "In the last 24 hours".
    Nothing happened: "A quiet night. Nothing needed tidying."
  - *The sky*: a ribbon of the last 24 hours — night, dawn, day, dusk where they fall, in four
    colours of the stylesheet — and, standing on it, a bar per half hour in which something was
    done (taller for more, coloured by worker, hatched red for a failure). A bar says its half
    hour (tooltip, focus) and leads to its line. HTML and CSS only: no measuring, no redraw.
    Bars, not points of light: nothing on the page can be read as a star.
  - *The timeline*: the week, newest first, a heading per day ("Today", "Yesterday" from Intl), a
    thread with the worker's mark. Each line is one link to `/?note=<id>`: the note by its title
    and its theme's colour when the viewer knows them (`/api/graph` and `/api/zones`, asked once,
    the first drawing waits 700 ms for them at most), then what was done in the reader's words —
    the log line is read (`cDid`), never shown: "Its list of parts was completed", "Split into 4
    parts" with each part as a link, "3 sections moved to the archive" with the archive note and
    the AI's reason behind "Why". Seven lines in view, the rest one tap away.
  - *Decisions as cards*, beside the timeline: whose it is, what, why, what to do, then "Copy for
    your assistant" (primary), "Open the note", "Dismiss".
  - *The week* under the timeline: its sentence, three lines with a bar per day under the days'
    letters, then four quiet figures (duplicates, AI calls, verdicts reused, errors).
  - *Everything technical folded*: workers, savings, AI provider, settings — one line each that
    already says its state ("3 of 3 running", "≈ 18,858 tokens saved", "Claude Code
    subscription, no key needed", "1 lever changed here"). A refused key opens the provider and
    the workers by itself. A link to a folded part unfolds it; a chart is drawn when its fold opens.
  - *The viewer's bar*: brand with the breathing dot (the page's only loop, on `--mg-d-breath`),
    "/ Night Shift", the memory server in a sentence, language, one light-or-dark button (the
    same saved choice as the viewer), the door back. The five tabs are gone.
  - *Motion*: the first drawing rises into place (sentence, bars from the ribbon, lines 40 ms
    apart); a refresh never moves; a line that was not there a minute ago is lit once; a dismissed
    card leaves; reduced motion: everything is simply there.
- **Measured** (canned week).

| | before | after |
|---|---|---|
| Page height 1440 / 390 | 5 698 / 11 525 px | 2 439 / 4 927 px |
| Events in the first screen, 1280 × 900 / 390 × 844 | 3 log lines / 1 | 4 / 3, each a link to its note |
| Events that open their note | 0 of 3 | 6 of 6 (real week: 34 of 34) |
| Overflow 1440 / 1280 / 768 / 390 | 0 | 0 |
| Contrast failures, dark and light | 0 | 0 (no text on a background image: the page's light is a layer of its own) |
| Targets under 44 px at 390 | 0 | 0 at rest |
| Looping animations | 0 | 1 (the brand's dot); 0 under reduced motion |
| Console errors | 0 | 0 |

## Round 2 — said once — KEPT

- **Why.** Looked at with a refused key: a red banner, a red sentence, a red pill and a red card
  said the same thing four times. In French the three buttons of a card wrapped and "Ignorer" fell
  alone on a line; the brand was cut to "Mem…" at 1280. A night with a failure had a three-line
  paragraph before the timeline.
- **Change.** No banner: the sentence of the first screen says it. "Dismiss" sits in the card's
  corner, level with "Yours to decide". A failure is a quiet fact after the last pass and the AI
  calls. Zeros of the ledger are dimmed. The brand never shrinks; the server's sentence does.
- **Measured.** Refused key at 1280: 4 → 2 red calls to action in the first screen; events in
  view 2 → 4. French cards: 2 rows of actions → 1.

## Round 3 — a repeated line is one line — KEPT

- **Why.** The production week: a hub that received fourteen parts logged fourteen identical
  lines — a third of the timeline. The workers' cards and the lanes' tooltips still showed the
  log line. On a phone, with every fold open, number fields were 43 px and switches 41 px.
- **Change.** The same thing done to the same note several times in a row, the same day, is one
  line with "× 14"; the sky's bars still lead to it. Worker cards and lanes use the story's words
  ("trip: Split into 3 parts"). Fields 44 px, switches 45 px under the finger.
- **Measured.** Real week: 49 → 34 lines; on a phone with every fold open, the 9 small targets `act.js` listed (4 switches at 41 px, 5 fields at 43 px) are now 45 and 44 px by rule (not re-shot).

## Acceptance (§ 9, panel) on the final tree

Canned week, 1280 × 900 and 390 × 844: the sentence and 4 / 3 events in the first screen; every
event names its note and links to `/?note=<id>`; the French page has no English sentence of the
page's own. No console error; contrast AA in both themes; 0 overflow at 1440 / 1280 / 768 / 390;
0 small targets at 390 at rest; page height at 390: 4 927 px (French 5 099) against the 11 525 px floor.
`act.js`: a bar leads to its line, "Show earlier changes", "Why", the pill to the decisions,
copy ("Copied"), dismiss (4 → 3, folded "Dismissed by you"), the four folds open with their
charts, light or dark is saved — desktop, and phone under reduced motion.

Pictures: `ux-panel/after/` (canned: `d1440`, `l1440`, `p390`, `lp390`, `fr1280`, `frp390`,
`t768`, `reduce1280`, `auth1280`, `authp390`; real week: `real1440`, `reall1440`, `realp390`),
`ux-panel/r4/` (not set up, a quiet night), `ux-panel/r5act/` (the interactions).

## What was not done, and what the other areas should know

- **Quoted English.** The AI's reason behind "Why" and a failure's own message are the memory
  server's words, quoted as they are. The canned week's issues carry no `code`, so their detail
  shows the server's English in the French pictures; the real server sends codes (UX round 1).
- **The real week on a phone**: one full event in the first screen (two at 1440) when the newest
  line is a split with its parts as 44 px links and a failure with its message under it. The
  canned week meets the acceptance; the fallback monospace face makes it worse than it is.
- **Translations** of the new keys (de, es, pt-BR, ja, ko, zh-CN) were written by the model that
  wrote the code and were not read by a native speaker.
- **Unused keys** stay in the language files (`panel.nav*`, `panel.banner*`, `panel.night*`,
  `panel.strip*`, `panel.theme*`, `panel.maintTitle`…): removing them is a change in eight files
  that another area may be editing.
- **For the integrator** (frozen files, nothing required): the panel now reads `GET /api/graph`
  and `GET /api/zones` once per visit for titles and theme colours — a small endpoint answering
  `{ id: { label, theme } }` would spare 216 kB (35 kB gzip). The page title is now
  "(n) <title> · Night Shift" once loaded; the static `<title>` of `panel.html` still says
  "Control panel". Local tokens declared in `panel.css` and worth promoting if another area wants
  them: `--sky-night|dawn|day|dusk`, `--haze-a|b`. The CHANGELOG has no entry for this area.

Full `npm test` on the final tree: 1 265 tests, 1 265 pass, 0 fail.
