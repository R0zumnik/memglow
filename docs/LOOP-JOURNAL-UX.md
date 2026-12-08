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
