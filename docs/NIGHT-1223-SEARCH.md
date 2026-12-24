# Night of 2026-12-23: does search find the right note, does maintenance keep notes tidy?

Audit of 0.7.12 (2675d16). Offline only: private copies of the notes, no AI call, no product change.
Example names are invented. Sizes are memglow's own estimate (characters / 4).

**In short.** Ranking is close to what this eval set can measure: none of the ideas tried gives a gain
that holds on held-out searches. The defects are in maintenance: two guards stop the notes that grow
most from ever being split, and the status line does not count them.

## Findings, by value for effort

| # | Finding | Measured | Effort |
|---|---|---|---|
| 1 | Splitting a *part* leaves a note that does not say where its text went | 5 such notes; 14 of 461 recorded reads named one of them | S |
| 2 | Auto-split never considers notes under a single `# Title`, or two levels below a root hub | 4 of the 5 oversized notes; with the fix 5 → 2, no line lost | S |
| 3 | "0 notes over threshold" is the queue length, not a count | code reading: 0 once the queue is empty, with 5 notes over | XS |
| 4 | Hubs are used as journals, and nothing moves the old entries out | 59% of additions go to a hub; simulated hub maximum 29,424 → 2,945 tokens | M |
| 5 | The archive worker has the same single-title blind spot | 40 → 53 notes eligible, 66k → 86k tokens (at `keepDays` 60) | S |
| 6 | No rule checks subthemes or broken links | 68 subthemes, 31 used once, 2 duplicated by spelling | S |
| 7 | Search page grouped by family, nothing hidden | 504 → 423 tokens a page (−16%), about −3% per lookup | S |
| 8 | Show the description in a result, not only the matching line | useful word shown 8 → 17 times of 72; not confirmed on held-out | S, test first |

Do 1 before 2: the fix for 2 makes more splits of parts, so more notes with defect 1.

### 1. A split part becomes a dead end
- **Cause.** `lib/split-engine.js`: when the note being split has a `part_of`, the new parts are attached to
  its parent and listed there (`skipOwnParts` in `composeHubBody`). The note itself keeps a summary such as
  "this was split into three parts" and names none of them.
- **Evidence.** 5 notes of 190 to 230 tokens. Of the 14 reads that named one, 10 were of a note still full in
  the 2026-12-07 copy: assistants know these names. A read there now costs a second search.
- **Change.** Add one line, `Split into: [[garden-pump]], [[garden-valves]].`, and exempt that exact prefix from
  the sibling rule (R4) in `lib/hub-spoke.js`. Repair the 5 existing notes once.
- **Verify.** Tried in a scratch copy: the 3 parts split there carry the line, R4 count unchanged (4), no line
  lost. Add a unit test: split a part, then follow its links to every new part.

### 2. The notes that grow most are never split
- **Cause.** `candidate()` in `lib/auto-split.js` drops a part for either of two reasons, without a log line:
  - `splittableSections() < 2`: it counts only the shallowest heading level. A note written as `# Title` then
    twelve `##` sections counts as one section. 54 of 373 parts are misread this way.
  - `chainOf().depth >= maxSplitDepth` (2). Since new parts are attached to the *parent*, a split no longer
    deepens the chain. The other guards (two sections, 80% share, cached verdicts) already end the recursion.
- **Scale.** 10 of the 12 hubs that are themselves parts can never be split.
- **Why no test saw it.** The dry run in `lib/eval/maintenance-eval.js` skips `candidate()`, and its stand-in
  plan already looks below a single title. It splits notes that production refuses.
- **Change.** Count sections at the shallowest level that has two or more; drop the depth test. Ignore the
  `## Parts` heading, or a plan may move the hub's own list into a part (the stand-in plan did). Same level rule
  in `greedyEnginePlan` (`split_plan` proposes nothing for 3 of the 5 notes). Make the dry run use `candidate()`.
- **Verify.** Real worker with a fake AI on the copy. Before: 1 note asked about, 5 over. After: 4 asked,
  3 split, 2 over, 0 lines lost, same audit result. The 2 left are long bullet lists under one heading; for
  one, dated bullets are 5,074 of its 7,247 tokens (see 4).
- **Without a release:** `autoSplit.maxSplitDepth: 10` in the config frees 2 of the 4 blocked notes, but do 1 first.

### 3. The status line hides it
`maintenanceLine()` in `memory-server/tools.js` prints `autoSplit.status().pendingCount`, the queue. A note
refused by `candidate()`, or with a cached "cannot split", is not in it. Count the notes over the threshold and
name those that will not be split, with the reason. Test: one oversized blocked note must give "1 note over".

### 4. Why one hub keeps growing back, and what would stop it for good
- **Who writes there.** 902 `edit_note` calls in the local transcripts since 2026-10-09: 85% are `append`.
  Of 770 additions, 454 (59%) went to a note that is a hub today. Assistants append to the name they know.
- **The busiest hub.** 11 dated sections of about 490 tokens; without them it is 1,115 tokens. Entries come
  in bursts (780 tokens in 80 minutes one evening, 1,124 in under three hours another day), so a hub cleaned
  to 3,000-4,000 tokens can be over again within hours. It is blocked by *both* guards of 2, so it now only grows.
- **Fix 2 alone is not enough.** The hub is split again at each crossing, with an AI call each time.
- **Change.** A step without AI in the split worker: when a hub is over about 3,000 tokens and has three or more
  dated entries (sections, or bullets starting with a date), move all but the last two sections (last five
  bullets) to a part `<hub>-log`, and start a new log part near the threshold. `moveSectionsByIndex` and the
  write journal exist already; moving bullets is new code.
- **Verify.** 60 simulated entries replayed on that hub: today it ends at 29,424 tokens and is over the
  threshold for 53 entries; with the step it peaks at 2,945, never over, 26 moves, 7 log parts, 0 lines lost.
  Applied once to the 10 hubs with three or more dated sections: 0 lines lost, the largest 6,649 → 1,935.
- **Not enough alone.** The existing `hubHint` lever (off) speaks after the write and only above 400 tokens: 87 of
  the 454 additions. Its threshold would have to be near 200, the median addition.

### 5. Archive worker: same level rule
`oldSectionsTotal()` and the signature in `scanOnce()` (`lib/auto-archive.js`) also use the shallowest level, so
dated `##` sections under one title are never seen. Share one helper with 2. Verify by counting eligible notes on
a copy. The AI may still refuse: 13 more notes asked about is not 13 more archived.

### 6. Checks the audit does not make
- **Subthemes.** Spellings such as `Garden` / `garden` make separate groups; 64 notes have none; one subtheme
  is spread over two themes. Add a report-only rule to `lib/star-audit.js`: same subtheme after folding case,
  accents and separators. Synonyms and translations stay a human decision.
- **Broken links.** 14 unresolved links, only 1 a real missing note. The others point to documents outside this
  copy or are examples in text. A rule must resolve against the whole folder and skip placeholders; low value.

### 7 and 8. Result page
- **Grouping.** A page of 10 covers 4.7 families on average, so the same long prefix is repeated. Printing the
  hub once with its parts under it keeps every hit and its order inside the group. Verify that assistants still
  build the right identifier from a shortened line: this is the risk, and it was not measured.
- **Description.** Among 72 searches where the words later used by the assistant are known, the matching line
  holds one 8 times, the description cut to 120 characters 17 times, for one more token per hit (only-one-side
  13 against 4, p = 0.05; tuning part 8 to 3, held-out 5 to 1, p = 0.22). It may be flattered: an assistant can
  have written the description itself after the search. Test on new searches before shipping.

## Search: what the misses are

Baseline reproduced exactly: 0 of 173 replayed episodes differ from the last saved run. 157 are scored.

| | hit@1 | hit@3 | hit@10 | MRR |
|---|---|---|---|---|
| the note used | 40.1% (95% interval 33-48) | 64.3% | 88.5% (83-93) | 0.550 |
| it or one of its parts | 63.1% (55-70) | 78.3% | 94.3% | 0.725 |

The 94 episodes where the note used is not first:

| What came first | Episodes | Reading |
|---|---|---|
| a part of the note used | 36 (7 of them past rank 10) | label: the text has moved into that part since |
| its hub or a sister part | 20 | mostly ambiguous |
| another family | 27 | ranking, or a second valid note |
| past rank 10, no part of it first | 11 | mixed: long queries, reads made for another reason |

- **Labels.** In 42 of the 94, the note *was* first and was opened at the time; the notes changed since.
- **Ceiling.** Among 35 pairs of identical queries, the first note used is the same in 26 (74%) and the family in
  28 (80%). Leaving out the 36 moved labels gives 77%. So the real ceiling is about **75% strict and 80% family**,
  not 100%: about 17 points of family hit@1 are left. The pairs are few and clustered, so this is an estimate.
- **Excerpts.** In the 47 cases on the page with no part first, title and excerpt show fewer of the query's words
  than the first hit in 27, as many in 13, more in 7. A better choice needs other information (8), not a longer line.
- **Tokens.** About 3,016 effective per lookup: the read is 2,359 and the page 580. Rank changes barely move this.

## Tried and rejected

Journal split: 106 episodes to tune, 51 held out. Family score; better / worse episodes; MRR change with a 95%
bootstrap interval.

| Idea | Tuning | Held out | Verdict |
|---|---|---|---|
| Boost the family of notes read earlier in the session, ×1.3 | +9 −3, +0.008 | +2 −4, −0.027 [−0.067, 0.002] | rejected |
| Lower notes already read in the session, ×0.8 | +4 −7, −0.019 | +3 −1, +0.012 [−0.003, 0.035] | rejected |
| Raise a hit whose sister parts match too, 0.1 | +12 −8, +0.006 | +2 −4, −0.019 [−0.055, 0.004] | rejected |
| Lower documents outside the memory folder, ×0.7 | +5 −1, +0.007 | +2 −0, +0.004 [0.000, 0.012] | within noise |

- The last one is the only one never worse on held-out: those documents take 104 of 1,528 page slots and are the
  note used in 1 of 157 episodes. Whole set +7 −1 (p = 0.07), one more first place. Retest on a larger set.
- Lowering the index note (×0.7): +1 −1 and no change on held-out.
- Pages of 5 instead of 10: 245 tokens saved, but 7.6 points of hit@10 lost, about 380 tokens at 5,000 a retry.

## Healthy, or content rather than code

- Orphans 0, index lines without a note 0. Unknown themes 0, checked against the index's own sections, not the
  production config. 7 notes still have a runaway name (a prefix written twice): rename by hand.
- R4: 4 parts name siblings inside sentences; kept on purpose. R3: 1 archive part not listed, fixed by the next scan.
- Over-splitting: no family of 4 or more parts averages under 1,000 tokens; 29 parts are under 600.
- Near duplicates: 1 pair (word overlap 0.57) that the audit does not report; 1,221 tokens repeated word for word.
- Stale: 24 notes untouched for 60 days, 107 whose latest date is older than that. No sign of a code defect.
