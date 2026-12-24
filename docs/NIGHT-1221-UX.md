# Night 12-21 — UX audit, round A (Souffle 0.7.10)

Audit only: no production code changed. Test instance: this worktree on a copy of the memory
(`~/.memglow/eval/kb-2026-12-07`, 406 notes) with the owner's 5 groups, French UI.
Screenshots: `<scratch>/design/night-1221/before/` (`p390-*` phone, `d1440-*` desktop, `-dark`/`-light`).
Mockups: `<scratch>/design/night-1221/mockups/`. Figures in mockups are illustrative.

**Coverage, honestly.** Full graph shots: phone dark only (rest, 24 h, search, note, settings, groups,
AI, assistant, display, Night Shift). Phone light and desktop dark: settings tabs and Night Shift
only, graph script blocked (empty stage). Desktop light and desktop with graph: none (machine load
30+, screenshots timed out). The sandbox has no system-ui font, so body text renders monospace:
judge layout, not type. "405 notes modified" is an artefact of the copy's file dates. Night Shift
reads "not configured": the test has no memory server.

## Critique, by impact

1. **The phone's first screen speaks in truncated fragments.** The top bar sentence is cut
   ("Au repos · dernier changement il y a 26…"), two of five tab labels are cut ("Aujourd'h…",
   "Night Shi…"), and the sheet shouts "405 notes modifiées" with no meaning. [rest](before/p390-dark-1-rest.png)
2. **His 5 groups are hidden on the phone.** Behind a "Thèmes" chip whose icon renders as a broken
   glyph; on desktop they are a wrapped chip row. [rest](before/p390-dark-1-rest.png)
3. **Search is a dead end.** Typing "famille" gives a native tooltip "Aucune note correspondante":
   titles are English ("The family"), the query is French. [search](before/p390-dark-3-note.png)
4. **Settings is three layers.** A sheet (3 links, 4 pill buttons of unequal rank, ~25 sliders), then a
   drawer with 4 tabs, then "Affichage" inside the drawer is a card with an "Ouvrir" button that opens
   yet another menu. [sheet](before/p390-dark-4-options.png) · [display](before/d1440-dark-5-hub-display.png)
5. **Walls of explanation.** Groups and AI tabs open on 8–10 lines of prose before the first control
   (the groups intro is ~40 % of the screen). [groups](before/p390-dark-5-hub-groups.png)
6. **Heavy emphasis.** A full-width neon "Fermer les réglages", cream active tab, outlined pills,
   bordered tiles: four button grammars. The "24 h" list repeats "il y a 26 minutes" on every row.
   [today](before/p390-dark-1c-today.png)
7. **Leftover English.** UI strings are 99 % translated (only 9 identical keys: "Structure · hub and
   spoke", "Sections", "Maintenance", "open source (MIT)"). The English that the owner sees is
   data: note titles, graph labels ("Nx climate"), folder names (`project, reference`).
8. **Light is a different product.** Light chrome over a still-dark stage ("Fond: Profond");
   theme and background are two settings. [light](before/p390-light-4-options.png)
9. Night Shift opens with a status plus a 3-step setup card: good tone, but too long before the
   first answer. [panel](before/p390-dark-6-nightshift.png)

**Keep:** the graph itself (colour per group, glow, 0.7.10's calmer lines), the breathing brand dot,
the "Au repos" idea, bottom sheet + 44 px tabs, the Bricolage display titles, the French "tu" voice,
the drawer's tab concept, the Night Shift headline sentence.

## Proposals

**P1 — One calm status line, honest tab labels** ([mockup](mockups/m1-phone-home.png)).
Bar: brand + pill "Au repos · 23 min" (never truncated). Tabs: Mémoire · 24 h · Chercher · Réglages;
Night Shift moves into Réglages (and the portal). Sheet peek: one sentence, not a count.
Files: `public/phone.js` (PHONE_TABS), `public/phone.css`, `public/shell.css`, `public/i18n/*.json` (`phone.*`, `shell.*`).

**P2 — "Aujourd'hui" as a sentence + 3 rows** (same mockup). "3 notes ont bougé · Claude Code a écrit
*Notre famille*"; group the rows by time ("il y a 13 min", "3 h"), show the relative time only when it
changes. Files: `public/live.js`, `public/live.css`.

**P3 — "Mes groupes", the 5 names first** ([mockup](mockups/m2-groups.png)). Replace the "Thèmes" chip:
phone gets a one-line scrolling chip row (name + count) and a "Mes groupes" sheet (tap = isolate,
long-press = its folders, "protégé" tag on Archives). Fix the broken glyph. Files: `public/app.js` (legend),
`public/phone.js`, `public/zones.js`, `public/phone.css`.

**P4 — Settings in two levels** ([mockup](mockups/m3-settings.png)). Drawer tabs Groupes · IA ·
Assistant · Affichage; "Affichage" = presets (Calme / Équilibré / Détaillé), 4 plain rows, and
"Réglages avancés" folding the physics sliders. Move Recentrer/Réorganiser/Contrôle/Configuration
initiale into one "Outils" list; no cream-vs-green double. Delete the "Ouvrir" hop. Files:
`public/index.html`, `public/hub.js`, `public/hub.css`, `public/app.js` (option wiring).

**P5 — A note is a page** ([mockup](mockups/m4-note.png)). Full-screen on phone, 5 px top edge in the
group's colour, eyebrow "Moi & famille · il y a 13 min", serif body, linked notes as chips with their
group dot. Files: `public/note.js`, `public/note.css`.

**P6 — Night Shift: conclusion first** ([mockup](mockups/m5-nightshift.png)). One sentence, one button
("Revoir les 5 suggestions"), 3 figures; cost and rules folded. Setup steps collapse once done.
Files: `public/panel.html`, `public/panel.css`, `public/control.js`.

**P7 — Search that finds, in either language.** Replace the native datalist with the app's own result
list (already built for phones, `mem-cherche__resultats`), match on description and tags, show
"Aucune note pour « famille » — essayer « family » ?". Files: `public/app.js` (search), `public/phone.js`.

**P8 — One button grammar, light = whole page.** Primary (green) only for the one main action per
screen; everything else quiet. "Light" switches stage and chrome together (the stage follows the
theme unless he pins it). Files: `public/tokens.css`, `public/app.css`, `public/shell.css`, `public/boot.js`.

Order of value: P1, P3, P4, P7, P5, P2, P6, P8. Round B should ask the owner which of P3/P4 he
notices first on his phone.
