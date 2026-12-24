# Night 12-21 — Product audit (round A)

Scope: audit only, nothing implemented. Evidence: backlog notes, CHANGELOG 0.7.x, DESIGN-DIRECTION,
loop journals, eval baseline (`~/.memglow/eval`, 239 episodes, 2026-12-07), read-only
`/api/maintenance` (2026-12-21), source of `release/0.7.10`.

## 1. Jobs to be done

1. **Recall for assistants** (dominant): Claude Code sessions on NAS and Mac call `search_notes` →
   `read_note` at session start and mid-task. Eval: 170 scored searches, hit@1 34%, hit@3 55%,
   hit@10 77%; hard cases (search failed, note read blind) hit@10 24%.
2. **Write back durable facts**: every session ends with a memory write (standing rule). Needs
   clean frontmatter, a theme that exists, a hub link.
3. **Glance at "what did my assistants do today?"** from phone/laptop on R0Z. This is the
   viewer's stated promise (DESIGN-DIRECTION §1), yet it was the least visible thing.
4. **Keep the memory small and orderly** without doing it by hand: auto-split (active, haiku), Memory
   cost, Organisation, Tidy hub-and-spoke, "Do it with AI".
5. **Be proud of it**: The owner asked for "plus joli, fonctionnel". Six polish rounds plus 0.7.8–0.7.10
   (graph calm, drawer) were reactions to "messy", "can't find settings".

## 2. Top 10 gaps (impact × frequency)

| # | Gap | Evidence |
|---|---|---|
| 1 | **Search ranks the wanted note too low**: 1 in 3 first; body-only matches (28), sibling parts (15) and partial matches (15) are the top causes of "not first" | eval `notFirstCauses`; baseline is 2 weeks old and was measured on 0.7.0 |
| 2 | **No "today" on the first screen**: unclear whether the viewer shows today's assistant reads/writes. The graph fills screen one; Live activity is a log line | DESIGN-DIRECTION audit; 0.7.8 made the graph full-screen, 0.7.9 had to re-add settings. Unverified for 0.7.10 |
| 3 | **"Do it with AI" is slow and opaque**: depends on a CLI session; failures read "You've hit your session limit · resets 4:40pm" and "AI proposed fewer than 2 parts" (4 repeats on the same 3 notes: weather-station, orchard-building, phone-contract). Nothing says wait, retry later or leave it | `autoSplit.recent`: 6 failures in 10 attempts over 5 days |
| 4 | **Failures repeat forever**: the same failing notes are retried daily with no backoff or "give up, needs you" state | same list; `stuck: []` hides them |
| 5 | **Refusals and maintenance titles are still English**: `errors` text in proposal.js (`"summary" must be a non-empty string`, `cannot prepare the archive…`) and rule detail strings (`links sit inside prose…`, `not in the index, not a part…`). Only coded refusals (regroup/tidy/trim) are translated in 0.7.10 | code `lib/assistant/proposal.js`; `/api/maintenance` returns `code` plus English `detail` |
| 6 | **"Needs your eye" items cannot be closed from the viewer**: 4×R4.prose (links inside prose; by design never auto-edited since 0.7.10) have no action, not even "accept as is" | `fixable:0, needsReview:6` |
| 7 | **R5/R7 orphan with a known fix**: `project-attic-inventory-2026` has theme "personal" (suggest: family) and no hub. The suggestion exists, the button does not. The note belongs to a stopped side project (archive candidate); that is the owner's call | maintenance `R7.themeSuggest` has `suggest:"family"` |
| 8 | **MCP `organisation_suggestions` is not filtered** like the viewer's: it does not run the 0.7.10 void/refused checks, and returns a "ready-to-use English instruction" to assistants | `mcp-server/memglow-mcp.js:368` vs `organise` 0.7.10 changelog; to confirm by test |
| 9 | **Version mismatch "build 0.7.9" on 0.7.10**: not reproducible from source (only code comments cite 0.7.9; `package.json` says 0.7.10). Probably a stale cache or a deployed asset; needs a test of where the viewer reads its build string | grep of `public/`, `server.js` |
| 10 | **Eval is stale**: baseline from 2026-12-07 (v0.7.0), episodes file not refreshed since. Decisions on search are therefore not tracked | `ls -la ~/.memglow/eval` |

## 3. Top 5 opportunities for tonight (small, safe, testable offline)

1. **Translate maintenance titles and proposal refusals** (gaps 5, 6): give each rule code a label
   (8 languages) and move the remaining `errors` onto `errorCodes`; English stays as fallback.
2. **Filter MCP `organisation_suggestions` through the same void/refused checks** as the viewer (gap 8).
3. **Failure backoff and honest wording for auto-split and "Do it with AI"** (gaps 3, 4): classify
   the failure (limit reached, too small to split, other), show it with a retry time, and
   after 3 identical failures mark the note "left alone" instead of retrying daily.
4. **"Today" strip on the first screen** (gap 2): one line, "Today: 12 reads, 3 writes, last 14:02
   Claude Code", from data already served by Live activity. If already shown in 0.7.10, only verify and fix.
5. **Version single-source and "Accept as is" for R4.prose** (gaps 9, 6): one `version` value served
   by `/api/version`, used by footer, settings and service worker; R4.prose items get a
   per-note "Keep as is" that is remembered like `organisation-refused.json`.

## 4. Acceptance criteria (test instance, copy of the KB, no production)

1. Language `fr`: 0 English strings on the maintenance list and in refusals, checked over all
   rule codes and `errorCodes` by a test that fails on any untranslated key in the 8 languages;
   `en` output byte-identical to today.
2. On a fixture with one void and one refused suggestion, the MCP tool returns the same ids as the
   viewer endpoint (0 void, 0 refused); existing MCP tests still pass.
3. With a stub AI that fails 3×, the 4th run is skipped, `stuck` lists the note with a reason and
   a date; a "limit reached" failure is retried only after its reset time; the message names the
   cause in the page's language.
4. At 390×844 and 1440×900 the "today" line shows without scrolling; counts equal the activity log
   of the test instance's day (±0); it says "Nothing yet today" at zero.
5. A test renders every place the version appears and all equal `package.json`; "Keep as is"
   removes the R4 item from "Needs your eye" (6 → 5) and persists after restart; reversible.
Common gate: `npm test` green, no change to note files (hash of the notes folder identical before/after).

## 5. Not tonight

- Any deploy, restart or exec in `memglow` / `memglow-viewer`; any push; any memory note.
- Fixing `project-attic-inventory-2026` (archive or move to family?): the owner decides; that work is stopped.
- Editing prose links for R4 (0.7.10 rule: a sentence is never edited).
- Ranking or tokenizer changes: need a fresh `eval extract` from real transcripts and an A/B against
  the baseline; run the eval, do not tune blind.
- New AI providers or keys, anything that spends tokens in a real session.
- Visual redesign of the graph (calmed two days ago; let the owner react first).
- Raising the auto-split threshold (5000 tokens) or switching its model.
