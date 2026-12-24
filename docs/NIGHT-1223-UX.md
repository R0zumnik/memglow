# Night 12-23 — UX audit, round A (Souffle 0.7.12)

Audit only: no product code changed. Test instance: `night/0713` as it was at v0.7.12, on
`127.0.0.1`, on a private copy of the memory (489 notes, 1 048 links, 5 groups), French UI, a
read-only memory server behind it, plus a second instance on an empty folder. Production untouched.
The branch has since received security, privacy, organisation, performance and zero-loss fixes: none
of them was re-tested here; line references below are to function names, not numbers.
Screenshots (private, never in the repository): `a private folder`
(`d1440-*` desktop 1440×900, `p390-*` phone 390×844, `-dark` / `-light`). Mockups, next to them in
`shots/mockups/`: `m1-scene-calm-focus.html`, `m2-settings-folders-ai.html` (names in them are examples).

**Coverage.** Desktop dark: home, first-run layout, group hidden, palette (results, none), note,
link + Back, note end, Escape, four settings tabs, write / read / search events, Night Shift, load
error, note error, empty memory. Phone dark: the same except the Tab order. Desktop and phone light:
home, search, note, Back, AI and Display tabs, Night Shift (phone). Contrast: computed on every DOM
text of each screen. Camera follow: measured under a paused browser clock. See "Not checked".

## What works and must stay

- **Phone first screen**: status pill never cut, one row of group chips, the day as a sentence, four
  whole tab names. **"Mes groupes"** sheet: counts, focus on its title, Escape returns to its button.
- **Search**: palette and phone list find English-named notes from a French word; arrows, Enter work.
- **A note is a page**: breadcrumb, description, chips for parts / related / cited by / recently read,
  group-coloured edge, Close in its bar, the in-page back arrow after a link. Paper and ink both read well.
- **Settings drawer**: focus on the first tab, Escape returns to "Réglages" (desktop); the **Display**
  tab (moods, theme, four rows, Advanced folded, Tools) is right as it is.
- **An event on the scene**: the bar's sentence, the toast (writer, note, group), the red ring and the
  note's name, the row entering "24 heures" (`d1440-dark-cam-write-3s`).
- Night Shift "not configured": honest headline, three steps, one done. Skip link first in its Tab order.
- No horizontal overflow, no page error, no stars or point cloud. Contrast: every DOM text passes AA
  in dark; in light one failure (item L4).

**12-21 fixes, re-checked and holding:** M1 mood indicator, M2 French query → right notes, S1 one tap
to the drawer, S2 one "selected" grammar, S3 tabs fit at 390 px, S6/S7 note header and Close, S8 the
sum line (but see item 6), S9 short groups intro. Not re-checked: S10–S13 (need running workers).

## Tonight: 8 changes, three lots with separate files

Kind: **D** defect, **T** taste. Ranked by value for the owner / effort inside the whole list (1 = first).

### Lot A — the scene: `public/app.js`, `public/app.css` (+ tests of its pure functions)

**1. Closing a note leaves you inside the graph, and that close-up becomes the saved start view** — D, small.
Screens: `d1440-dark-3e-after-escape`, `p390-dark-3e-after-escape` (a tangle of lines, discs 60–100 px
wide, glows under the counters); the next load, on any device, opens there (`d1440-dark-cam-0-rest`,
`d1440-light-1-rest`, `p390-light-1-rest`: the counters unreadable). The saved camera sat 90 units
from the note. Most likely source of "messy, too many lines". Also happens when the note fails to load.
Change: in `ouvrir()` remember the camera (position + target) held when the first note opens and do
not call `planifierCamera()` for an automatic aim; in `fermerNote()` fly back to it (900 ms, at once
under reduced motion) unless the person moved the camera meanwhile. Only a gesture saves a camera.
Verify: open, Escape → probe notes back within 5 % of their screen positions; `/api/view` camera
unchanged; reload shows the overview.

**2. "Follow activity" does not put the written note in front of you, then discards your view** — D, medium.
Measured under a paused clock, one `write` event: at +1.5 s and +3 s the note sits at (595, 239) of a
900×420 stage (centre 450, 210), no closer than before — the camera framed the middle of the note and
a linked note. At +7.5 s it has flown to an overview where the graph takes 328×240 px of 900×420:
smaller than the load framing, and not the view held before. Same on the phone (`p390-dark-5a-write`).
Causes in `creerSuiviCamera` / `noeudsPour`: one note is framed with up to 6 linked notes (hub and
index included), centred on their box; "return" uses `cadre` (largest radius ×1.12), the load uses
`cadrage` (95th percentile ×1.08), "Recentrer" uses `zoomToFit`: three overviews. No test covers it.
Change: one note → centre on it, distance fitted to it and its nearest linked notes of the same group,
capped (close floor … a third of the overview distance); several notes → their box, as now; return to
the camera held before the follow began; one overview function shared by load, Recentrer and return.
Verify: Playwright `page.clock.pauseAt`, POST `/api/activity` write, run 1.5 s → note within 40 px of
the centre of the free stage; run 8 s → camera as before ±1 %. Unit tests on the pure function. Mockup `m1`.

**3. At rest the default still draws every thread** — T (his words), small.
Screens: `d1440-dark-5a-write` (settled overview, "Équilibré": each cluster is a net), `p390-dark-5a-write`.
Change: `REPOS_LIENS` default = no thread at rest; threads for the hovered note, the open note and an
event. Today "Masqués" shows nothing even on hover (`filSurvol` needs alpha > 0): lift that. Only where
no choice was saved; "Détaillé" keeps them. (`HUB_PRESETS.balanced` in `public/hub.js` follows: lot B.)
Verify: overview without a line; hover one note → only its threads; test on `filSurvol`.

**4. Counters, chips and search have nothing behind them** — D, small. Screens: `d1440-dark-cam-0-rest`,
`d1440-dark-3-note` (a disc over the search field), `d1440-dark-1-rest`. Change: a soft gradient of the
stage's colour behind `.mem-hud` (top ~150 px, fading), both themes, `public/app.css`.
Verify: pixels behind "notes · liens" in a close-up: contrast ≥ 4.5:1.

**5. Keyboard focus lost after Escape** — D, small. Measured: Escape in the palette → `<body>`; a
note opened from the palette, Escape → `<body>` (its remembered origin is the palette's field, gone);
phone, Escape from Settings → `<body>` (dark run). Change: the palette (`app.js`) hands the focus back
to what had it before "/", else the search button; `note:close` in `public/note.js` falls back to the
same when its origin is not visible. Verify: "/" → Esc, and "/" → Enter → Esc: `activeElement` ≠ `body`.

**6. "1 hors groupe": the index is counted as a note without a group** — D against "none is isolated",
small. Every home screen and "Mes groupes". Change: `notesHorsGroupes` / `compter` leave the index
out; the line shows only for a real note of an unknown group. `public/phone.js` reads the same figure.
Verify: this memory shows "489 notes · 1 048 liens" and nothing else; unit test.

### Lot B — settings and words: `public/hub.js`, `index.html`, `zones.js`, `setup.js`, `i18n/*.json`, `control.js`

**7. Settings: folders and AI are hard to find** — D (his request), medium. Screens: `d1440-dark-4-hub-groups`,
`-ai`, `-assistant`, `p390-dark-4-hub-ai` (1 619 px of form in a 562 px sheet). The tab says "Groupes";
folders are one grey 12 px line per group; "Assistant" holds two doors and 60 words while "IA" opens
on "Assistant: on/off"; the phone sheet calls *sub-themes* "dossiers", Settings calls *disk folders*
"dossiers"; ignored folders are said nowhere.
Change (mockup `m2`): three tabs "Groupes et dossiers · IA · Affichage"; the Assistant tab's state
line moves to the top of IA, its two doors go; IA order = state, provider, model, then thresholds /
memory rules / usage folded with their value on the row; a group's folders as rows; "sous-thème" for
the scene and the phone sheet, "dossier" for the disk; "thème" → "groupe" in `legend.ariaLabel`,
`legend.toggle`, `settings.groupByTheme`, `setup.step3`. (Folder counts and ignored folders need
`/api/zones`: later.) Verify: "which AI" and "which folders in group X" each in two actions, keyboard
only; tab names uncut at 390 px in 8 languages; the i18n key-parity test.

**8. Labels missing in the 8 languages** — D, small. (a) Audit rule **R8** (one sub-theme written
several ways, new in 0.7.13): `panel.rule.R8`, `panel.ruleDo.R8` and its detail sentence do not exist
in `public/i18n/*.json` nor in `control.js`'s English table: Night Shift would show the raw English
detail. (b) **Journal moves**: the live journal knows `journal.actionAdded / Changed / Removed` only;
a moved or renamed note needs `journal.actionMoved` ("Note déplacée") with origin → destination, in
`app.js`'s `formatJournalLine` table (one line: coordinate with lot A) and the 8 files.
Verify: key-parity test; a fixture with two spellings of a sub-theme shows a French R8 line; a move
shows one "déplacée" line, not "retirée" + "nouvelle".

### Lot C — the note's history: `public/note.js` (after lot A's item 5 if one owner)

Item 9 below, if time remains tonight; it is self-contained.

## Later (ranked)

**9. Back after a wiki link closes the note** — D, small. Desktop and phone, dark and light: A → link
to B → Back: the page closes (expected: A). `histOpen` replaces instead of pushing; `setupBackClose`
(`app.js`) and the phone layer keep one entry. Change: one entry per followed link (cap 24), Close empties them.
**10. Names on the scene: about forty, 7–9 px letters on desktop, colliding on the phone, while "Noms"
says "Aucun"** — D, medium. Five group names as DOM labels ≥ 14 px at each group's centre; sub-theme
names only when zoomed, ≥ 12 px, never overlapping; the row says Groupes / Groupes et sous-thèmes /
Toutes les notes. Mockup `m1`. `app.js` (`pxNomRelais`, `trierNomsRelais`), `hub.js`.
**11. With a note open the scene does not step back** (DESIGN-DIRECTION §4.3) — D, medium. Camera 90
units away whatever the note, other groups at full strength, the open note unmarked
(`d1440-dark-3-note`). Frame as in item 2, ring on the open note, unlinked notes at ~30 %.
**12. Errors** — D, small. Load failure (`d1440-dark-7a-error-graph`): two messages for one fact,
"0 notes · 0 liens", the dock on "Chargement…" for ever. A note that fails to load: nothing is said,
and the camera has flown to it (`d1440-dark-7b-error-note`). One message, one "Réessayer"; say the note failed.
**13. First run and "Réorganiser": the layout is watched while it explodes** — D, medium
(`d1440-dark-1-rest`). Settle before showing, frame every 20 ticks, threads once it rests.
**14. Folders for real** — medium: `/api/zones` returns folder counts and ignored folders; "Mes groupes" on desktop.
**L. Small.** L1 (T) desktop chips wrap on two rows. L2 (D) two "Réglages" in the Tab order (bar and
the gear by the search). L3 (D) no result: "Aucune note correspondante." above "↑↓ choisir · ↵ ouvrir".
L4 (D) light: the count in a group chip is 10 px at 4.1:1 (`.mem-filtre__n`). L5 (T) paper scene: the
amber group turns flat brown. L6 (D) first run in French: default group names and "Other MCP client"
in English; the set-up card covers "Pas encore de notes.". L7 (T) palette rows could carry the description.

## Not checked

- A real phone, a Mac, Safari: fonts (the sandbox renders body text monospace), touch, daylight.
- Night Shift with workers running (the test server has none): conclusion-first layout, S10–S13.
- Follow after a real file change and during the 20 s silence after a press: read in the code only.
  The follow was measured once, from a close-up; from the overview it should zoom more, same centring.
- Real-time motion (the sandbox draws about one frame a second): durations, the breath, rotation.
- Tablet widths, landscape phone, reduced motion, the six other languages, Tab order on the phone.
- The mockups were written but not opened in a browser here.
