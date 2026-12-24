# Night 12-21 — Independent critique (round C)

Branch `night/0711` (= `release/0.7.10` + B1 functional, B2 home/groups/search, B3 settings, B4 note/Night Shift).
Reviewer did not write the code and fixed nothing. Nothing deployed, pushed or written to memory.

**Test instance.** One server of the merged branch, port 4961, on a private copy of
`~/.memglow/eval/kb-2026-12-07` (406 notes, `MEMORY_DIR` = its `memory/`), scratch data folder,
production's viewer config without its `assistant` section (5 groups, Archives protected), French UI.
No memory server behind it, so Night Shift reads "not configured" here: for the conclusion-first
layout I rely on B4's own shots (fake data). Stopped at the end.

**Evidence.** Screenshots: `<scratch>/design/night-1221/critic/shots/`
(`p390-*` phone, `d1440-*` desktop, `-dark` / `-light`); logs with the DOM read-outs next to them
(`critic/*.log`). "Before" = `night-1221/before/`, mockups = `night-1221/mockups/`.
The sandbox has no system-ui font: body text renders monospace. Judge layout, not type.

**Coverage.** Phone dark: everything. Phone light: home, groups, 24 h, search, note, settings, Night
Shift. Desktop dark: home, search, note, settings (Night Shift shot timed out). Desktop light: home, settings,
Display. Mood persistence: 5 loads observed.

**Verdict.** Clearly better than 0.7.10 on the phone's first screen, groups, search and the Display
tab. One real defect in the merged result (the mood indicator can lie after a reload), one feature
that needs pruning before the owner sees it (the FR↔EN table returns wrong notes first), and the
settings path still has one layer too many.

Counts: **2 MUST-FIX, 14 SHOULD-FIX, 12 KEEP.**

---

## MUST-FIX

### M1 — The mood (Calme / Équilibré / Détaillé) can show the wrong one after a reload
The values themselves ARE saved and reapplied (localStorage and `/api/view`): after "Calme" and a
reload, glow 0.6, links hidden, rotation off came back every time. What is wrong is the indicator:
`paintDisplay()` in `public/hub.js` runs once at load and then only on `input`/`change` inside the
pane, on a theme change and on a language change. When the stage restores the saved view after that
first paint (it sets the controls without firing events), the segmented control keeps saying
"Équilibré" and the sentence under it keeps describing the default view. Opening the drawer does not
repaint (`open()` → `select()` only).

Seen in 3 of 5 loads (both desktop loads, one of three phone loads):
- `critic/p390-dark-settings.log`, line `RELOAD1`: `lueur 0.6, liens masques, rotation false` with
  `preset: "balanced"`, note "La vue par défaut : liens discrets, lueur légère."
- `critic/shots/d1440-dark-7-display.png`: "Équilibré" lit while "Rotation automatique" is off; the
  saved view at that moment was Calm (`GET /api/view`: `glow 0.6, linksAtRest hidden, autoRotate false`).
- `critic/shots/d1440-light-7-display.png`: the same on desktop light, a fresh browser profile that
  received the Calm view from the server.
- Correct in `RELOAD2` (same log), in `critic/p390-dark-2.log` (`RELOAD-before-open`) and in
  `critic/shots/p390-light-7-display.png`: it is a race, not a constant.

Expected: the mood is recomputed from the controls each time the Display tab is shown, and when the
stage has finished applying a saved view. `test/settings-two-levels.test.js` only checks the pure
function; add a case for "values changed without an event".

### M2 — French search puts unrelated notes first for common words
The idea works ("famille" → *The family* first, `critic/shots/p390-dark-4-search-famille.png`,
desktop `d1440-dark-4-search-famille.png`; "chauffage", "impôts", "assurance", "vol" are good).
But several lines of `MOTS_EQUIVALENTS` (`public/app.js`) join words that are not the same idea, and
only six results are shown, so the noise is what he sees. Run on the real 406 notes
(`chercherNotes` with the 5 group labels):

| Query | First results | Why |
|---|---|---|
| carte | *Nx plug cleanup plan*, *Nx fan plan* (37 hits) — `critic/shots/p390-dark-4b-search-carte.png` | line "carte plan map": "carte" is also a bank card, a grey card |
| papiers | *Nx access and admin* first (31 hits) | "papiers … administratif admin": Home Assistant admin is not paperwork |
| travaux | *Orchard listing watch how it works* ×4 after the one good hit | "works" as a whole word matches "how it works" |
| voiture | *Live graph split banner*, *Nx climate operations* in the top 5 | "auto" matches "auto-split", "auto mode" |
| clé | *Household documents filing map…*, *Nx audit tidying set b* (32 hits) | "key" matches "key facts", "key points" in descriptions |
| travail / poste | 70 hits; *Orchard listing watch how it works* in the top 5 | plural rule lets "work" match "works" |
| santé | *Nx health review*, *Server notes* | system "health" |
| résumé | *Laptop*, *Memglow* | "summary" in any description |

Also a miss: "portail" finds only the gate note, not the *Portal* hub (the table has "portail
gate" and the expression "portail web portal", never "portail" ↔ "portal").

Expected: remove or split the ambiguous lines (carte/plan, papiers/admin, auto, works, cle/key,
sante/health, resume/summary); do not apply the plural rule to "work"; rank a description-only
match (rank 5) below everything and do not let it fill the six slots when name matches exist; for
ranks 3–5 the order is "shortest name first", which is arbitrary. Keep `test/` cases for the
queries above. Product note: `NIGHT-1221-PRODUCT.md` §5 said "no ranking changes blind"; this is the
viewer's box, not the MCP search, but the same caution applies.

---

## SHOULD-FIX

### S1 — Settings on the phone is still two hops, and the first hop only repeats the second
Tab "Réglages" opens a sheet of five links (`critic/shots/p390-dark-6-settings.png`); four of them
are exactly the four tabs of the drawer they open (`p390-dark-7b-calm.png`). The mockup
(`mockups/m3-settings.png`) goes straight to the drawer. On desktop the same duplication exists: the
gear next to the search opens a popover with the same four links
(`critic/shots/d1440-dark-6-settings.png`), while "Réglages" in the header opens the drawer
directly. Two doors to one room, one of them through a corridor. Proposal: the phone tab and the gear
open the drawer on its last tab; Night Shift becomes a row at the foot of the drawer (or stays a
header button on desktop).

### S2 — Still two button grammars for "selected", and the neon close bar is still there
Active drawer tab = cream (dark) / black (light); active mood, theme and switches = green
(`p390-dark-7b-calm.png`, `p390-light-7-display.png`). UX audit P4 asked for "no cream-vs-green
double". The full-width neon "Fermer les réglages" (audit point 6) is unchanged
(`p390-dark-6-settings.png`), now under a list of five quiet rows where it is the loudest thing.

### S3 — Drawer tabs do not fit on the phone
"Groupes et dossiers" pushes the row wider than 390 px: with "Affichage" selected the first tab is
cut ("dossiers", `p390-dark-7b-calm.png`); with the first selected, "Affichage" is off-screen
(`p390-light-10-hub-groups.png`). The mockup says "Groupes". A cut label is what audit point 1
criticised on the old tab bar.

### S4 — "Calme" says "rotation lente" but turns rotation off
`settings.presetNote.calm` = "Lueur douce, liens masqués, rotation lente"; the preset sets
`rotation: false` and `vitesse: 0.6`, which is the signal speed (`signalSpeed` in `/api/view`), not
the rotation speed. The switch under it shows "Rotation automatique" off
(`p390-dark-7b-calm.png`). Fix the sentence (8 languages) or the preset. Same family: "flux
permanent" in the Detailed note vs "Influx permanent" on the control.

### S5 — Under "Réglages avancés", "Fond" still competes with "Thème"
"Thème : Papier / Encre" drives the background (good: one tap now switches stage and chrome
together, `p390-dark-9-theme-switched.png`), but the old "Fond" select is still listed in Advanced,
under a legend that is again "Affichage" inside the Affichage tab (`p390-dark-8-advanced.png`).
Audit point 8 ("theme and background are two settings") is half done. The hint "forces, liens,
opac…" is cut on the phone.

### S6 — The note's header on the phone has two caps lines; the second wraps with a dangling "·"
"● MOI & FAMILLE · HOUSEHOLD", then "ÉCRITE IL Y A 13 MINUTES · / 4 MIN DE LECTURE · ≈ 2 066 TOKENS"
on two lines, all green capitals (`critic/shots/p390-dark-5-note.png`, light:
`p390-light-5-note.png`). The mockup (`mockups/m4-note.png`) has one eyebrow: group · age. On
desktop it fits on one line and reads well (`d1440-dark-5-note.png`). Proposal for the phone: one
line "Moi & famille · il y a 13 min"; reading time and tokens after the description, in quiet ink.

### S7 — The floating "Fermer" covers the note's text on the phone
`p390-dark-5-note.png`, `p390-light-5-note.png`: the green pill sits on the last visible lines
("Dana bo…"). Not new in this round, but the note is now presented as a page, and the page has a
button on its text. The sheet already closes by swipe and by the handle.

### S8 — Group counts do not add up to the total shown above them
"Mes groupes": 406 notes · 867 liens, then 36 + 38 + 163 + 84 + 8 = 329
(`critic/shots/p390-dark-2-groups.png`; same chips on desktop `d1440-dark-1-home.png`). 77 notes
belong to no group (index, unknown theme). Say so ("77 hors groupe") or count them in.

### S9 — Groups tab: the wall of text is untouched and still says "thèmes"
"Quels sont tes grands thèmes ?" plus ten lines before the first control, ending with "Réglages →
Groupes protégés", a path that does not exist (`critic/shots/p390-light-10-hub-groups.png`). The
rest of the product now says "groupes". Audit point 5, not addressed by any track.

### S10 — A usage-limit pause of auto-split is invisible in Night Shift
`lib/auto-split.js` now exposes `status().paused` and `stuck[].cause`, and logs a new event
`split-paused`. Nothing in `public/control.js` reads `paused` or `cause`, and `split-paused` is in
no event group (`control.js` line 822, `lib/weekly-report.js`). Only the MCP status line
(`memory-server/tools.js`) says it, in English. Product criterion 3 ("the message names the cause in
the page's language") holds for "Do it with AI" (`cause.*` keys, 8 languages) but not for the night
worker. `stuck` items also carry no "next try" date although the worker knows it (`verdict.until`).

### S11 — "usage limit" is claimed for failures that are not one
`lib/failure-cause.js` classifies `overloaded`, `rate limit`, `429`, `too many requests`, `quota`
and any "limit reached" as kind `limit`: every "Do it with AI" kind is then refused for one hour
with "L'IA a atteint sa limite d'utilisation ou son crédit". A provider that is briefly overloaded
is not out of credit. Separate a short "busy, retry in a minute" from the real usage limit. Also:
`resetTime()` reads "resets 4:40pm" as UTC when no zone is given (the real CLI message has none and
means local time); west of UTC this can turn a 2-hour wait into a 19-hour one. Bounded, never
permanent, but wrong.

### S12 — "Garder tel quel" answers 404 when the viewer cannot read the note
`server.js`: with `keep: true`, no hash → `404 note not found`. The audit comes from the memory
server; a note it knows but that lies outside the viewer's `MEMORY_DIR` cannot be kept. Fall back to
the plain dismissal (as before 0.7.11) rather than refuse. To verify on production's layout
(`knowledge/` vs `knowledge/memory/`); not testable here without a memory server.

### S13 — Night Shift figures: plural and mixed signal
B4's shot `b4/rfp-top.png`: "1 erreurs" (the label is a fixed plural, `panel.figErrors`), and a green
"Tout va bien" badge above a red "1" and "1 tentative n'a pas abouti". Use plural forms for the three
figure labels; decide whether one failed attempt still reads "Tout va bien".

### S14 — Small things
- "tokens" (40 French strings, the note header, the AI tab) vs "jetons" (12, among them B1's new
  `maint.*` and `cause.split-lopsided`): pick one.
- The day's sentence renders as "3 notes ont bougé·la dernière:The family" in the display face: the
  spaces around "·" and before ":" collapse (`critic/shots/p390-dark-1-home.png`).
- "+ 14 de plus." has a full stop inside a button (`p390-dark-5b-note-end.png`).
- Help text under Tools says "double-clique" on a phone (`p390-dark-8b-advanced-end.png`).
- Desktop search palette: the key hint before "ouvrir" is an empty box
  (`d1440-dark-4-search-famille.png`); the broken-glyph fix of the "Thèmes" chip (drawn arrow) was
  not applied there. May be the sandbox's fonts; check on a real phone/Mac.
- `hub.js` comment says names are "not part of a mood" while the three presets set `noms`.
- `package.json` still says 0.7.10 while the code and CHANGELOG-style comments say 0.7.11.
- `test/agents.test.js` "hook scripts…" waits 4 s for three detached senders; see Tests.

---

## KEEP

1. **Phone first screen** (`critic/shots/p390-dark-1-home.png` vs `before/p390-dark-1-rest.png`):
   pill "Au repos · 9 min" never cut, four whole tab labels, the day as a sentence with the newest
   note in its group's colour, rows "9 min / 3 h". Matches `mockups/m1-phone-home.png`. Light is as
   good (`p390-light-1-home.png`).
2. **"Mes groupes"** (`p390-dark-2-groups.png`): his five names, counts, "1 a bougé en 24 h",
   "protégé" on Archives, the drawn grid icon instead of the broken glyph. Matches `m2-groups.png`.
3. **24 h sheet** (`p390-dark-3-24h.png`): sentence, small timeline, age said once per run of rows.
4. **Night Shift row in the settings sheet**: B2's `phone.js` appends `a.ph-night` into B3's
   reshaped `.mem-options__memoire`; it lands as the fifth row, same 52 px height, font, padding and
   chevron as the four buttons, exactly once (`OPTIONS` line of `critic/p390-dark-settings.log`,
   `p390-dark-6-settings.png`). The desktop header button is hidden on the phone and vice versa: no
   duplicate, no dead door.
5. **Display tab, level one** (`p390-dark-7b-calm.png`, `d1440-dark-7-display.png`,
   `p390-light-7-display.png`): mood, theme, four plain rows, switches, Advanced folded, Tools. The
   "Ouvrir" hop is gone. Close to `m3-settings.png`.
6. **Mood values persist**: Calm and Detailed came back after every reload, from localStorage and
   from `/api/view` on another device profile (logs above). Only the indicator is at fault (M1).
7. **Theme = whole page**: "Papier" switches stage and chrome together (`THEME` line of the log:
   `fond clair`, `data-theme light`; `p390-dark-9-theme-switched.png`).
8. **Linked notes as chips with the group dot**, 5 px group edge, sticky mini-header
   (`p390-dark-5b-note-end.png`).
9. **Night Shift, conclusion first** (`b4/rfp-top.png`): sentence, one main action, "Ou tout
   laisser : rien ne change.", three figures, decisions before the story.
10. **Back-off logic (B1)**: no permanent lockout anywhere. Auto-split: a usage limit pauses every
    attempt until the announced reset (+1 min), notes stay queued, then it asks again; the same AI
    failure on the same text waits 1, 3, 7 days (capped), an edit starts afresh, a restart asks once
    more. "Do it with AI": 429 with `cause` and `retryAt` until the reset; three identical failures
    block that note for 6 h only; a proposal clears the count; a cancel is not counted. Read in
    `lib/auto-split.js`, `lib/assistant/index.js`, `lib/failure-cause.js`; covered by the four new
    tests in `test/auto-split.test.js` and `test/assistant.test.js`.
11. **`organise.live()`**: one filter for the viewer and the MCP tool, same identity semantics as
    the inline code it replaced; the MCP tool now slices after filtering. **Error-code catalog**:
    unmatched sentences keep their English text, a missing `via-` key falls back to the English
    sentence, `aiCause` falls back to the provider's own words. **"Garder tel quel"**: hash of the
    file, forgotten on the first change or when unreadable, restore drops the flag
    (`test/ux-text.test.js`). **Version**: `lib/version.js` is the only reader of `package.json`;
    the CHANGELOG suffix is gone.
12. **French**: no "vous" in `fr.json`, 0 missing keys, the 35 strings identical to English are
    cognates or names (Index, Maintenance, Night Shift…). The English he still sees is data.

---

## Tests

- **Hook-script test** (`test/agents.test.js`, "hook scripts: expected stdout, exit 0, one POST with
  ids only"): rerun alone three times under load ≈ 12–17, 3/3 pass (2.4–3.3 s). Not a regression:
  the branch touches neither `adapters/`, `lib/agent-core.js`, `lib/send-activity.js` nor that test.
  It spawns three detached Node senders and waits 4 s for their POSTs; on a loaded NAS a cold Node
  start can exceed that. Timing flake; raising the wait to ~15 s would remove it.
- **Full `npm test`** (once, at the end): **1358 tests, 1358 pass, 0 fail**, 0 skipped, 728 s, exit 0
  (load ≈ 11; the hook-script test passed in this run too). Log:
  `<scratch>/design/night-1221/critic/npm-test.log`.

---

## Revision (round D)

By the revision engineer, on the same branch (`night/0711`), one commit per item (`git log 2d2fe65..`).
Nothing deployed, pushed or written to memory; the test servers were stopped at the end.

**Test instance.** As round C: a private copy of `~/.memglow/eval/kb-2026-12-07` (406 notes,
`MEMORY_DIR` = its `memory/`), scratch data folder, production's viewer config without `assistant`,
French UI, port 4971 — plus a local memory server of the branch on the same copy (port 4972), so
Night Shift shows real data: read-only while the viewer was shot, then read-write with the structure
worker on (no AI) for the Night Shift shots.

**After screenshots**, named as `night-1221/before/` so they pair:
`<scratch>/design/night-1221/after/`. Same caveat as before: the sandbox
has no system-ui font, body text renders monospace. Judge layout, not type.

### MUST-FIX

| Item | Status | What was done |
|---|---|---|
| **M1** mood indicator after a reload | **fixed** | The stage emits `stage:settings` once its controls hold the saved view (they are set without DOM events); the Display tab repaints on it (replayed if it came first) and each time it is shown. Seen on the test instance (phone, dark): Calm → reload → "Calme" lit with its own sentence, before and after the drawer is opened. Two new cases in `test/settings-two-levels.test.js` run `hub.js` on a small fake page ("values changed without an event"). |
| **M2** French search, unrelated notes first | **fixed** | (1) Table: one idea per line — `plan`, `admin`/`administratif`, `auto`, `works`, `key`, `health`, `summary`, `doctor`, `courant`, `lead`, `pay` are off; `portail` = gate **and** portal; `work` has no plural form; an equivalent that begins another expression is skipped ("home" is not "home assistant"). (2) The table is a **fallback**: not used at all when three names or more hold what was typed. (3) Order: name typed → name via the table → folder → group → description; a description reached only through the table is **dropped** when three better notes exist. (4) Inside a rank the order is no longer "shortest name" everywhere: names shortest first (the hub before its parts), folder/group the most linked note first, descriptions the earliest mention first; parts of a note that is itself found wait behind whole notes (six rows = six subjects). (5) Three typed letters are a whole word ("vol" ≠ "volume1"); an accented query matches whole words ("clé" ≠ "clean", "socle"). Two new tests in `test/mobile.test.js` hold the critic's eight queries and the fallback rules. Measured below. |

**Search relevance, first 3 results on the 406 real notes** (`rev/search-critic-top3.txt` → `rev/search-revised.txt`; `rev/measure.js`):

| Query | Round C | After revision |
|---|---|---|
| carte | *Nx plug cleanup plan*, *Nx fan plan*, filing map | *Household documents filing map* and its parts (11 hits, was 37) |
| papiers | *Nx access and admin* first | *Family papers and records*, … filing map, … tidy up |
| travaux | *Renovation neighbour 12*, then *Orchard listing watch how it works* ×2 | *Renovation neighbour 12* (1 hit) |
| voiture | scooter tracker, cargo bike, *Nx climate operations* | scooter tracker, cargo bike, *Broken gate hinge* (a car in its description); 4 hits, was 8 |
| clé | *… picture clean up set 4*, *Nx audit tidying set b* ×2 (32 hits) | *Office network ssh* (keys) — 1 hit |
| travail | grant request, job requests, its tracker (70 hits, "how it works" 5th) | grant request, job requests, *Xy tickets hub* (the Pro "work" folder, most linked first); 39 hits |
| santé | *Nx health review*, *Nx audit health audit*, one more note | **nothing** ("Aucune note pour « santé »"): see the note below |
| résumé | 3 × *Programmes 0 synthese*, then *Laptop*, *Memglow* | the same 3, then 2 notes whose description says "resume" (5 hits, was 22) |
| portail | the gate note ×3 | gate note, *Acme status board*, *Acme portal* (the portal folder) |
| domotique | *Nx conventions automation tagging*, 2 fix journals | *Nx climate*, *Nx conventions*, *Nx 2b apartment* (the hubs) |
| caméras | the hub and 2 of its parts | the hub, *Picture relay*, *Nx face recognition* |
| famille, maison, chauffage, impôts, réseau, épargne, sécurité, mot de passe, vacances, sauvegarde, poste, assurance, vol | good | still good (same first result; "vol" now also finds *Zed airways claim* first) |

Of the 24 queries (b2's 15 + the critic's 9), round C had an unrelated note in the first three for 6
(carte, papiers, travaux, voiture, clé, santé) and missed the portal for "portail". After revision I
find none in the first three, and one query (santé) answers nothing. "Has a hit": 15/15 → 14/15 on
b2's list, on purpose.

*Note on "santé".* The only notes that say "health" here are Home Assistant's system-health audits
(and one note that uses the word in its description). With `health` on the line, the two audits came first;
without it, nothing does. I chose the honest empty answer; adding "health" back is one word if the owner
prefers that note third behind two audits. The table was tuned on this memory: it is a short list of
everyday words, not a dictionary.

### SHOULD-FIX

| Item | Status | What was done |
|---|---|---|
| **S1** two hops to Settings | **fixed** | The phone's "Réglages" tab, the gear and `memglow.stage.settings()` open the drawer itself, on the section last shown (remembered across reloads, `memglow.hub.section`). The drawer says open/close on the bus (`hub` event): the thumb bar's state and the back gesture follow it. Night Shift is one row at the drawer's foot on the phone (`#mg-hub-foot`), exactly once (the Assistant tab's own link is hidden there); the desktop keeps its header button. **Left in place, never shown:** the `<details id="mem-options">` markup — its two buttons are what `zones.js` / `setup.js` listen to, and it is the fallback if `hub.js` is absent. Removing it is a refactor of `app.js`'s sheet code and ~10 tests; not done tonight. Found on the way and fixed: a form that answered late (its owner fetches it) pulled the reader back to "Groupes" after they had tapped another tab. |
| **S2** two grammars for "selected", neon close bar | **fixed** | One rule for the chosen tab, mood and theme: a tint of the accent with its ink and a thin accent border. The full accent stays for a main action and a switch that is on. The neon "Fermer les réglages" went with the sheet; the drawer keeps its quiet ×. **To validate:** the mockup had the chosen tab and mood in solid green; I chose the tint because three solid greens plus the switches on one screen is the "heavy emphasis" of audit point 6. One line of CSS to change (`hub.css`, the shared rule). |
| **S3** drawer tabs do not fit | **fixed** | One row sharing its width by the length of each name; the first tab says "Groupes" (title keeps "Groupes et dossiers"), 8 languages. At 390 px: Groupes 20–108, IA 110–159, Assistant 161–264, Affichage 266–370, none cut, in the sandbox's wide monospace. |
| **S4** "rotation lente" | **fixed** | The sentence: "…, sans rotation : la mémoire au repos." (8 languages; the preset is unchanged). "influx permanent" as on its switch, checked per language by a test. |
| **S5** "Fond" vs "Thème" | **fixed** | Under Advanced the list is "Fond de l'encre" (deep / plain / night): its "Clair" entry is not offered (that is the Paper theme) and the list rests while the page is on paper. The section is "Apparence", not a second "Affichage". Phone: "Réglages avancés" and its hint on two lines (no more "opac…"). |
| **S6** note header on the phone | **fixed** | One eyebrow in the bar: "● MOI & FAMILLE · 11 MIN" (the folder's name gives way to a short age; a part of a hub keeps its path instead). Reading time and tokens follow the description, small, quiet ink, no capitals. The dot between two facts is drawn by CSS and clipped at a line's start: nothing ends on a dangling "·", on any width. Desktop keeps its one-line eyebrow (KEEP). |
| **S7** floating "Fermer" over the text | **fixed** | Close is a quiet 44 px button in the note's own bar, which stays at the top while one reads. Pull-down and the back gesture still close. |
| **S8** group counts do not add up | **fixed** | "406 notes · 867 liens · 77 hors groupe" (stage and "Mes groupes" sheet), with a title that says what they are; nothing when the groups add up. 8 languages. |
| **S9** wall of text, "thèmes" | **fixed** | "Tes groupes" + two sentences; the path that did not exist is gone. 8 languages. |
| **S10** auto-split pause invisible | **fixed** | The viewer dropped the fields: `lib/setup.js` now lets `autoSplit.paused` and `.stuck` through, validated. Night Shift: an amber line under the conclusion and on the worker's card — "La division automatique attend jusqu'à 06:49. L'IA a atteint sa limite d'utilisation ; elle sera de nouveau disponible à 4:40pm. Rien n'est perdu…"; chip "En attente"; "Prochain passage" = the end of the wait; the folded summary says "2 sur 3 en marche · 1 en attente". Stuck notes: which, why (`cause.*` in the page's language) and the next try (`status().stuck[].nextTryAt`, new). `split-paused` is an event class of its own ("wait"): told in the story and the card's log in the page's language, counted as an AI call (`weekly-report.js` too), never as an error. 8 languages. Only seen with canned data (the test instance has no AI): `after/p390-dark-6c-…EXAMPLE-canned-data.png`. |
| **S11** "usage limit" for a busy provider | **fixed** | `overloaded`, `rate limit`, `429`, `529`, `too many requests` → code `busy`: everyone waits one minute (or the provider's own delay, capped at 15 min) under "L'IA est occupée pour l'instant…". A real limit keeps its reset time, or one hour. "resets 4:40pm" without a zone is the machine's local time (tested under `TZ=America/Los_Angeles`: 2 h 11, not 19 h). |
| **S12** "Garder tel quel" answers 404 | **fixed, not verified on production** | No hash → a plain dismissal (as before 0.7.11) and `kept: false` in the answer. Production's layout (`knowledge/` vs `knowledge/memory/`) was not touched, by rule. |
| **S13** "1 erreurs", green badge over a red figure | **fixed** | Plural forms for the figure labels (where the language has them). The badge says "Tout va bien" only when no attempt failed in 24 h and no worker waits; otherwise an amber "À surveiller". The error figure is amber, not red: nothing was changed. |
| **S14** small things | **fixed, one to confirm** | "tokens" for the unit everywhere in French ("jeton" stays for an access token: 4 strings). The day's sentence: the spaces were not collapsed, the display face has a thin space under negative tracking — `word-spacing` on that line. "+ 14 de plus" without the full stop (`note.moreCount`). No "double-clique" on a touch screen (`settings.helpTouch`). The palette's Enter key is drawn (**to confirm on a real Mac**: the other two hints are still glyphs/words). `hub.js` comment corrected. `package.json` says 0.7.11 and the CHANGELOG has a "0.7.11 — unreleased" entry (**a release decision the owner may undo**: one line). The hook-script test waits up to 15 s. |

### KEEP — all intact, one moved

1–3, 5–12: untouched in behaviour (the tests that hold them still pass; phone home, "Mes groupes", 24 h
sheet, Display level one, mood values, theme = whole page, chips and edge, conclusion first, back-off
logic, `organise.live()`, French). **4** (Night Shift row in the settings sheet) moved with S1: the
sheet is no longer shown, so the row lives at the foot of the drawer — still the phone's own
(`a.ph-night`), still exactly once, the desktop button still hidden on the phone and vice versa.
**10**: the back-off logic is unchanged; S11 only shortens the wait of a *busy* provider and S10 only
reads it.

### Not done

- The dead sheet/popover markup and its CSS are still in the page (S1 above).
- Nothing was checked on a real phone or Mac: fonts, the Enter glyph, the tint's contrast in daylight.
- The search table is hand-made and tuned on one memory; the MCP search (`search_notes`) was not touched.

### Tests

- Targeted while fixing: the test files of each area after each change (hub, settings-two-levels,
  mobile, ux-phone, ux-note, ux-panel, i18n, setup, auto-split, assistant, ux-text, page-smoke).
  New cases: 2 for M1 (+1 source check), 2 for M2, 1 each for S1 (door), S1 (late form), S2/S3, S4,
  S5, S6, S8, S10; assertions added for S7, S11, S12, S13 and the stuck notes' next try.
- **Full `npm test`, once, at the end** (load 10–16): **1371 tests, 1370 pass, 1 fail**, 0 skipped,
  1010 s. The one failure was mine: `test/i18n.test.js` "maintenance items…" still expected
  "5000 jetons" after the S14 wording change ("tokens"). The expectation was corrected and that file
  rerun alone: 43/43 with `ux-panel` and `night-shift`. The full suite was **not** run a second time
  (the NAS is shared); the last two commits (that expectation, and "a worker that waits is not counted
  as running") were checked by those three files only. The hook-script test passed in the full run.
  Log: `<scratch>/design/night-1221/rev/npm-test.log`.

### After screenshots (`night-1221/after/`)

| View | After | Pairs with (before) |
|---|---|---|
| Phone home, dark | `p390-dark-1-rest.png` | `p390-dark-1-rest.png` |
| Phone 24 h sheet | `p390-dark-1c-today.png` | `p390-dark-1c-today.png` |
| Phone "Mes groupes" | `p390-dark-1d-my-groups-NEW.png` | none (the groups were behind the "Thèmes" chip of `1-rest`) |
| Phone search "famille" | `p390-dark-2-search.png` | `p390-dark-2-search.png` |
| Phone note | `p390-dark-3-note.png`, `3b-note-end.png` | `p390-dark-3-note.png` |
| Phone settings (one tap) | `p390-dark-4-options.png` | `p390-dark-4-options.png` |
| Phone settings, Groups / Display | `p390-dark-5-hub-groups.png`, `5-hub-display.png` | same names |
| Phone Night Shift (real data of the local memory server) | `p390-dark-6-nightshift.png`, `6b-nightshift-full.png` | same names |
| Phone Night Shift, auto-split waiting (**canned data**) | `p390-dark-6c-…EXAMPLE-canned-data.png`, `6d-…` | none |
| Phone home, light | `p390-light-1-rest.png` | none in `before/` (light had no graph shot); critic's `p390-light-1-home.png` |
| Desktop home, dark | `d1440-dark-1-rest.png` | none in `before/`; critic's `d1440-dark-1-home.png` |
| Desktop note, dark | `d1440-dark-3-note.png`, `3b-note-end.png` | none in `before/`; critic's `d1440-dark-5-note.png` |
| Desktop Night Shift, dark | `d1440-dark-6-nightshift.png`, `6b-nightshift-full.png` | same names |

Working files of this round (scripts, logs, the search measurements): `night-1221/rev/`.
