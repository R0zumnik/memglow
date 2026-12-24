# Night 2026-12-21 — implementation plan (round B)

Sources: docs/NIGHT-1221-PRODUCT.md, docs/NIGHT-1221-UX.md, mockups in <scratch>/design/night-1221/mockups/.
Production is never redeployed tonight; everything is tested on a test instance. Visual changes wait for the owner's validation of the screenshots in the morning.

| Track | Branch | Owner files | Items |
|---|---|---|---|
| B1 functional | night/0711 | lib/, server.js, memory-server/, i18n keys `maint.*` `ai.err*` `struct.*` | product top 5: translations of maintenance/refusals, organisation_suggestions filters, AI failure back-off, "Garder tel quel" for R4, version from one source |
| B2 home & groups & search | night/ux-home | public/app.js, app.css, phone.*, live.*, i18n `home.*` `groups.*` `search.*` | UX proposals 1, 2, 4: phone status pill, honest tabs, a sentence for the day; "Mes groupes" chips/sheet with his 5 groups (fix the broken glyph); search across FR/EN (titles in English, queries in French: aliases/synonyms, descriptions, folder words) |
| B3 settings | night/ux-settings | public/hub.*, setup.js (display part), i18n `settings.*` | UX proposal 3: two-level settings, Calme/Équilibré/Détaillé presets, physics sliders under "Avancé" |
| B4 note & Night Shift | night/ux-note-panel | public/note.*, panel.*, control.js, i18n `note.*` `panel.*` | UX proposal 5: note as a page; Night Shift conclusion first |

Then round C: one independent critic; round D: revision, full test suite and screenshots. Then loop.
