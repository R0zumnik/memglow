# UX text loop — journal

A loop on the *words* memglow shows: the Night Shift panel and the viewer (8 languages), the CLI
(`doctor`, `init`, `repair-chains`), and the text the memory server hands to the AI at every
session start (`memory_core`). One change per round, each with a check that can fail; a change is
kept only if its check passes and the targeted tests around it still do.

Readers: the owner (French, says "tu", not a developer) and public npm users (English).

Checks used: `test/ux-text.test.js` (written during this loop), `test/i18n.test.js` (same keys in
all 8 languages, same placeholders), token counts of the `memory_core` tail with the repository's
own estimator, and a full `npm test` at the end.

## Round 1 — structure issues explained in the panel's language

**Before.** `lib/star-audit.js` explains each issue with an English sentence (`detail`), and the
panel printed it as is: a French panel read "Note orpheline, rien n'y mène — **bike** not in the
index, not a part, not named in any hub's "## Parts"". Two more defects showed up while reading
the sentences: an R6 issue named the index as its note and never said *which* note was misplaced,
and an R2/R3 issue whose automatic fix could not be built reached the owner with no explanation
at all (the sentence was derived from the `fix` object, which had just been set to null).

**Change.** Every issue now also carries `code` (15 cases, `star.DETAIL_CODES`), `target` (the
other note involved) and `params`. `/api/maintenance` sends them next to the unchanged English
`detail`; the viewer re-validates them (`issueInfoOf` in `lib/setup.js`); the panel renders
`panel.detail.<code>` in the reader's language and falls back to `detail` for an older server or
an unknown code. 15 sentences x 8 languages. The R6 sentences name the misplaced note. The
"Copy for your assistant" request uses the same translated sentence.

**Check.** `test/ux-text.test.js`: every code has a sentence in all 8 languages and none is the
English one; a real audit (R1–R7, D1 in one fixture) gives every issue a known code; the French
panel renders none of the server's English sentences, for the 15 synthetic cases and the real
audit. Before: 15/15 English. After: 0/15.

**Lesson.** A sentence built on the server is a sentence in one language. Send the case and its
values; let the page own the words. Keeping the old string costs nothing and keeps old pages and
old servers working in both directions.

## Round 2 — the `memory_core` "Needs your eye" line

**Before.** The digest is English; its last line was `À regarder : 9 structure issues (R1 ×4,
R4 ×5) · 2 possible duplicates (D1).` A French label, and rule codes the AI can only explain by
guessing. The weekly line above it repeated the same duplicate count.

**Change.** `Needs your eye: 4 parts listed in the index (R1), 5 parts listing siblings (R4), 2
possible duplicates (D1).` Same name as the panel's section. Each rule gets three to six plain
words and keeps its code as the handle; an unknown rule falls back to "structure issue (Rx)".
ASCII only. "stuck" and "last AI error" (which carry their own commas) are set apart with "; ".
When the line gives the duplicate count, the weekly line no longer repeats it (same rule 0.7.1
applied to the structure count).

**Check.** Tokens with the repository's estimator, ceil(UTF-8 bytes / 4), on a fixture with 4 R1,
5 R4, 2 D1 (`test/ux-text.test.js` pins the exact line and the budget):

| | before | after |
|---|---|---|
| the line alone | 20 tokens (80 bytes) | 27 tokens (108 bytes) |
| the three maintenance lines | 62 tokens (245 bytes) | 63 tokens (250 bytes) |
| whole digest (fixture) | 112 | 113 |

Without any duplicate there is nothing to de-duplicate and the cost is the full difference:
`À regarder : 9 structure issues (R1 ×4, R4 ×5).` 13 tokens, the new line 20 (+7). With one rule
only (`3 orphan notes (R5)`) the new line is shorter: 11 to 9. Kept: +1 to +7 tokens per session
buys a line that needs no lookup. `token-diet-071`, `core-perf-*` and `hooks-session-core` pass.

**Lesson.** "×" and "·" look free and cost two bytes each; "À" too. A code alone is cheap to send
and expensive to understand; three words plus the code is the better trade. Pay for added words
by removing a repeat somewhere else in the same block.

## Round 3 — French says "tu" everywhere

**Before.** The Night Shift panel says "tu" ("À toi de décider", "Demande à ton assistant"); the
memory page, the cost page, the assistant and the setup wizard said "vous" ("Rechargez la page",
"Vos grands thèmes"). 57 strings in `fr.json` were formal. The owner says "tu".

**Change.** The 57 strings rewritten in the "tu" form (imperatives included: "Recharge la page",
"Coche ceux à protéger", "connecte-toi"). Nothing else in them was touched.

**Check.** `test/ux-text.test.js` scans every French string for vous / votre / vos / faites /
dites / êtes and any word ending in -ez (except assez, chez, nez, rez). Before: 57 strings. After:
0. Key and placeholder parity across the 8 languages still passes (`test/i18n.test.js`).

**Lesson.** Two people translated two halves of one product. A voice rule that lives only in a
translator's head drifts; a ten-line test holds it. The first version of the scan flagged
"requêtes" as "êtes": JavaScript's `\b` only knows ASCII letters, so the boundary has to be
written with `\p{L}`.

## Round 4 — CLI wording (`doctor`, `init`, `repair-chains`)

**Finding first.** Nothing in the CLI is localized: no command reads `LANG` or a language
setting, `--help` is English, and the terminal output is what people paste into an issue. So the
CLI stays English, and the round checks the wording instead. Three sentences said something false:

1. `memglow repair-chains` without `--apply` ended its dry run with "summary: 1 chain(s)
   **repaired**, 3 note(s) to trash…" and never said how to apply. Now: "summary: 1 chain to
   repair, 3 notes to trash, … / Nothing was written. Run again with --apply to make these
   changes." After `--apply`: "1 chain repaired, 3 notes moved to trash". No chain at all: "no
   runaway split chain found. Nothing to do." The "(s)" plurals are gone.
2. `memglow doctor` answered *every* worker error with "The workers' AI key was refused", a
   timeout or a quota error included. Now only a refused key says so; a network error, a quota
   error and anything else each get their own next step, and the line reads "reported an error"
   instead of "stopped" when the worker is not actually stopped.
3. `memglow frobnicate` listed five commands; `repair-chains` and `eval` were missing.

`init` was read line by line and left as it is: every line already names the file it touched and
ends with the next two commands.

**Check.** `test/ux-text.test.js` (worker errors: 1 of 4 kinds was right before, 4 of 4 now; the
unknown-command message is compared with the commands `run()` dispatches),
`test/repair-split-chains.test.js` (a dry run never says "repaired"; `--apply` does),
`test/doctor.test.js`.

**Lesson.** A summary line written for the applied case and reused for the dry run lies in the
dry run. Read each message in every state it can appear in, not only the one it was written for.

## Round 5 — "Open the note" and "Dismiss" on each decision

**Before.** An issue waiting for a decision offered one action, "Copy for your assistant". There
was no way to look at the note, and no way to say "I have seen this, leave it": a possible
duplicate the owner had judged fine stayed in the list and in the badge forever.

**Change.**
- *Open the note*: a link to `/?note=<id>`; the memory page opens that note once its graph is in
  (seven lines in `public/app.js`). For an index issue (R1, R6) it opens the part the line names,
  not the index.
- *Dismiss* / *Bring back*: `POST /api/maintenance/issue-dismiss { rule, note, target, dismissed }`
  on the viewer, same guards as the existing dismiss route. Kept in
  `<dataDir>/structure-issues-dismissed.json` (500 entries at most), handed back to the page in
  `/api/setup` as `control.issuesDismissed`. A dismissed issue leaves the list and the badge and
  sits in a folded "Dismissed by you: n" group with "Bring back". An issue is named by rule, note
  and target, never by its wording, so a reworded sentence does not bring it back. What memglow
  fixes alone cannot be dismissed. No CSS was added: existing classes only.
- 6 new strings x 8 languages.

**Check.** `test/ux-text.test.js`: rendering (links, counts, the folded group, the empty state),
the store (validation, read back from disk, reversible) and the route (403 without the header,
400 on a bad body, visible in `/api/setup`, undone). In headless Chromium, French and English,
1280 and 390 px: 6 decisions, 6 links, 6 buttons, no horizontal overflow, no English sentence;
clicking Dismiss gives 5 buttons, badge 5, 1 "Bring back"; clicking that gives 6 again.
Screenshots: `r5-issues-*.png` in the job's `design/ux2-loop/` folder.

**Limit, on purpose.** The dismissal lives in the viewer. The memory server still counts the
issue, so the `memory_core` "Needs your eye" line and `memglow doctor` still include it.

**Lesson.** "Dismiss" is a statement about the reader, not about the data: store it where the
reader's other choices are stored and leave the audit alone. Key it on identity, not on text.

## Round 6 — say it in the changelog, then run everything

The five kept changes are listed under 0.7.2 in `CHANGELOG.md` (new API fields, the new route,
the reworded line), and the README's mention of the `memory_core` line uses its new name. Then
one full `npm test`.

## What was not done

- The dismissal is not sent to the memory server, so `memory_core` and `doctor` still count a
  dismissed issue.
- The weekly line of `memory_core` still spells out every zero ("0 split, 0 structure fixes, 0
  archived…"). Dropping the zero items would pay several times for round 2's added words; it
  changes a format three tests pin, so it was left for a round of its own.
- Worker event lines in the panel ("R2 — add-up-line on trip.md", "3 section(s) → archive") are
  still English sentences from the server: the same cure as round 1 applies.
- The translations of rounds 1 and 5 in de, es, pt-BR, ja, ko and zh-CN were written by the same
  model that wrote the code and were not read by a native speaker.
- The CLI has no localization at all. If it ever gets one, `doctor`'s checks already return
  `{ id, status }` separately from their text.
