# Engine loop journal (ranking)

One entry per round of the improvement loop on the search engine: hypothesis, change, scores
before and after, verdict, lesson. Read it before proposing anything: a rejected idea is retried
only with a stated difference.

**Protocol.** `memglow eval` on the private set (239 episodes, 170 scored, 573-note copy of
2026-12-07). The sessions are split once, by a hash of the session id: 119 scored episodes to
decide on ("train"), 51 held out (30%) to confirm. A change is kept only if its primary target
improves on the held-out part and no gated score regresses on the whole set. Scores are written
`hit@1 / hit@3 / hit@10 / MRR`; "family" = the note used or one of its parts. With 51 held-out
episodes, one episode is 2 points: the better / worse counts say more than the decimals.

Scope: ranking only. Serving the matching section after a search (read path) is handled by
another loop.

Starting point (0.7.1 + RRF): strict 33.5 / 55.3 / 77.1 / 0.468, family hit@1 54.1 MRR 0.626.
Held-out: strict 33.3 / 52.9 / 74.5 / 0.462, family 49.0 / 64.7 / 84.3 / 0.596.

## Round 1 — title search that matches no title in full: KEPT

- **Hypothesis.** `search_type: "title"` with "MEMORY index" came back empty 6 times (5 scored),
  each followed by a blind read of the note titled "MEMORY". Listing the titles that hold some
  of the words, only when nothing matches in full, turns 5 misses into rank 1.
- **Change.** `titleHits` (lib/store/search.js): when it has no hit and the query has several
  words, titles holding at least one of them are listed, scored under any real title match by
  the share of query words found, then by the share of the title the query covers.
- **Scores.** Train strict 33.6 / 56.3 / 78.2 / 0.471 → 36.1 / 58.8 / 80.7 / 0.496 (+3 −0).
  Held-out strict 33.3 / 52.9 / 74.5 / 0.462 → 37.3 / 56.9 / 78.4 / 0.501 (+2 −0); family MRR
  0.596 → 0.636. Whole set: 36.5 / 58.2 / 80.0 / 0.497, hard cases hit@10 24% → 44%.
- **Self-critique.** All 5 gains are the same query: this is one bug fixed, not a general
  ranking gain. No episode got worse; a title search with a real match is untouched by
  construction. Tokens per resolved lookup +42 (3360 → 3402) only because 5 more lookups now
  resolve, on a large note; the search answer itself is +2 tokens.
- **Lesson.** An empty answer is the most expensive result: it costs a second call or a blind
  read. Look for the empty answers before tuning the order of the full ones.

## Round 2 — usage boost: cap 1 → 4, scaled by query coverage: KEPT

- **Hypothesis.** The eval report said cap 4 lifts MRR on re-read notes. Checked with a replay in
  time order (162 dated episodes, each scored only with what earlier ones taught; "MRR" below is
  that replay's, boost off = 0.521 train / 0.506 held-out).
- **What the data showed first.** Raising the cap alone works on train (cap 1: 0.528, +7 −3;
  cap 4: 0.545, +12 −4) but barely on held-out (0.513 → 0.518, +3 −3), and whatever the cap the
  same 3 or 4 episodes get worse: notes never read before, pushed down by a note that shares one
  common word with an old search (novel train 0.548 → 0.533).
- **Change.** `computeUsageBoosts`: the capped boost is multiplied by the share of the query's
  significant words that were learned for the note. Default cap 4.
- **Scores.** Train 0.521 → 0.538 (+9 −0), novel notes untouched (0.548). Held-out 0.506 → 0.520
  (+3 −1), against 0.513 (+1 −3) before the change. Scorecard: usageReplay.on 0.523 → 0.533,
  novelOn 0.496 → 0.505. Main scores are measured with the boost off: unchanged.
- **Self-critique.** Neighbours: weighted cap 2 / 4 / 8 / 16 = 0.531 / 0.538 / 0.544 / 0.544 on
  train, 0.516 / 0.520 / 0.533 / 0.533 held-out: monotone, a plateau from 8, no lucky value; 4
  kept as the smaller step. Tried and dropped: squared coverage (0.535, no better), "at least two
  learned words" (keeps 3 losses). The clicks come from the engine of the day, which already had
  a boost: this measure flatters any popularity signal, one more reason for the smaller cap.
- **Lesson.** The boost's losses did not come from its size but from what it fires on. Fix the
  trigger before turning the knob: the weighting removed every train loss, the cap then only
  decided how much of the gain to take.

## Round 3 — at most N results of one hub family per page: REJECTED

- **Hypothesis.** Parts of one hub crowd a page (the 20-point gap between the strict and the
  family score); letting at most N results of a family through, the rest moved after, frees
  places for other notes and raises hit@3 / hit@10.
- **Change (reverted).** After the sort, the (N+1)th and later results of the same root hub were
  moved behind everything else. Tried N = 1, 2, 3.
- **Scores.** Held-out strict hit@10 78.4 → 49.0 / 58.8 / 66.7 for N = 1 / 2 / 3 (worse on
  16 / 11 / 6 episodes, better on 2 / 2 / 0); held-out family MRR 0.636 → 0.589 / 0.607 / 0.615.
  With phrasings: hit@10 91.3 → 56.3 / 78.8 / 88.8 on the whole set. Nothing improved anywhere.
- **Self-critique.** The family score fell too, which a pure "crowding" story cannot explain:
  the note used is very often the 3rd to 6th result of its own family, and sub-hubs of one root
  (the HA climate project, the Zigbee firmware log) are separate targets that the cap threw out
  together.
- **Lesson.** In this memory a handful of large hubs own most questions: several siblings on a
  page are the candidates, not noise. The strict/family gap is mostly a labelling effect (the
  text moved from the hub into its parts after the search was recorded), not a ranking fault.
  Do not collapse or cap siblings; pick better among them (round 4).

## Round 4 — best-passage (proximity) bonus: REJECTED

- **Hypothesis.** "Words only in the body" is the first cause of a note not being first (28 of
  78). A note where the query's words sit close together in one passage should beat a long note
  that holds them scattered: multiply the score of the first 40 candidates by
  `1 + a × (idf of the query words found in the best window of W body words / idf of all)`.
- **Scores (train, the deciding part; nothing was confirmed on held-out).** a = 0.5, W = 30:
  strict MRR 0.496 → 0.498 (+13 −5) but hit@1 36.1 → 34.5 and family MRR 0.664 → 0.655.
  a = 1, W = 30: 0.488, family 0.647. a = 1, W = 12: 0.483, family 0.641 (+6 −10).
- **Self-critique.** The gains are ranks 6 → 4, the losses are ranks 1 → 2: it moves the middle
  of the page and breaks the top. It also scans the body of 40 notes per search.
- **Lesson.** Passage proximity rewards operational logs that pack many keywords in one line
  over the note that is *about* the subject. Reverted.

## Round 5 — title specificity (share of the title the query covers): REJECTED

- **Hypothesis.** The title field has no length normalisation: for "energy dashboard", the hub
  `…-energy-dashboard` and its part `…-energy-dashboard-state` get the same title credit.
  Multiply by `1 + b × (query words in title / title words)`.
- **Scores (train).** Only when every query word is in the title, b = 0.5: strict MRR 0.496 →
  0.502 (+1 −0), family unchanged, with phrasings 0.439 → 0.417 (+0 −3); b = 1: 0.495, phrasings
  0.392. For any title word, b = 0.5: strict 0.511 (+12 −7) but family 0.664 → 0.649 (+4 −9) and
  phrasings 0.408.
- **Self-critique.** The strict gain is the labelling effect of round 3 (the hub was read back
  when it still held the text); the family score, which is blind to it, goes down.
- **Lesson.** A change that lifts the strict score and lowers the family score is promoting
  hubs over the parts that now hold the answer. Judge ranking changes on the family score first.

## Round 6 — coverage weighted by word rarity: REJECTED

- **Hypothesis.** Coverage counts every query word alike; missing "automation" should cost less
  than missing an identifier. Mix the plain share with the idf-weighted share.
- **Scores (train).** Mix 0.5: strict MRR 0.496 → 0.496 (+0 −2), phrasings hit@10 91.8 → 87.8.
  Mix 1: 0.486 (+0 −4), family 0.664 → 0.653.
- **Lesson.** Third lexical formula in a row inside ±0.01, as docs/EVAL.md warned for field
  weights, K1, B and the coverage curve: the BM25 formula is on a plateau for this memory. Stop
  spending rounds on scoring formulas.

## Round 7 — popularity prior (notes read often, whatever the words): REJECTED

- **Hypothesis.** After round 2, add a query-independent boost for notes read often and
  recently: `g × min(1, log2(1 + decayed reads) / 5)`.
- **Scores (time-ordered replay, round 2 = train 0.538 / held-out 0.520).** g = 0.5: 0.545 /
  0.523, novel notes 0.548 → 0.536. g = 1: 0.548 / 0.523, novel 0.528. g = 2: 0.561 / 0.511,
  held-out novel 0.385 → 0.324. g = 4: 0.549 / 0.551 with 12 and 6 episodes worse.
- **Self-critique.** Train goes up and held-out does not follow until the prior is large enough
  to flip many episodes both ways: the signature of overfitting to which notes are popular in
  one set of sessions. The replay also flatters popularity (clicks come from an engine that
  showed those notes first).
- **Lesson.** The usage signal is worth something only when tied to the words of the query.
  Unconditional popularity pays on notes already found and charges it to new ones.

## Round 8 — quoted phrases joined by OR: NOT KEPT (real bug, invisible to the eval)

- **Hypothesis.** Following round 1's lesson (look for empty answers): `"a b" OR "c d" OR "e"`
  returns nothing, because a quoted phrase is always required and `OR` is ignored between them.
  Verified on the copy: 0 results, while each phrase alone finds 1, 6 and 3 notes.
- **Change (reverted).** `parseQuery` grouped the clauses joined by `OR`; a note had to hold one
  alternative of each group, and a phrase counted only where it was present. The query above
  went from 0 to 9 results; the existing search tests passed unchanged (25 of 25).
- **Scores.** Train and held-out identical to the digit, no episode moved: the set holds two
  such queries, one asked for observations only (a path that never enforced phrases), the other
  already found its note.
- **Verdict.** The rule is "kept only if the target improves on the held-out part", and nothing
  improved: not kept by the loop. The patch is ready to apply
  (`~/.memglow/eval/engine-loop/round8-or-phrase-groups.patch` on the NAS) and should go in as an
  ordinary bug fix with its own test, decided by a person, not by this score.
- **Follow-up (0.7.2 review).** Applied as an ordinary bug fix, with its own unit test
  (`test/engine-loop.test.js`, "round 8"); the scorecard is identical before and after (+0 −0).
- **Lesson.** The eval measures what was asked often. A correctness bug on a rare syntax needs
  a unit test, not a scorecard; the loop must not be the only door a fix can come through.

## Where the loop stopped (8 rounds, 2 kept)

Whole set, against the starting point: strict 33.5 / 55.3 / 77.1 / 0.468 → 36.5 / 58.2 / 80.0 /
0.497; family hit@1 54.1 → 57.1, MRR 0.626 → 0.655; hard cases hit@10 24% → 44%; usage replay
MRR 0.492 → 0.533 with the boost on. Tokens per resolved lookup 3360 → 3402 (within tolerance:
five more lookups resolve, on a large note). Zero loss unchanged. The loop's baseline is saved
apart from the shared one, as `baseline-engine-loop.json` in the private eval folder.

Stopped because four scoring formulas in a row landed inside the noise. What is left to try,
best first:

1. ~~Apply round 8's patch as a plain bug fix (with a unit test).~~ Done in the 0.7.2 review.
2. Snippets of parts: the line chosen is often the "Up: [[hub]] — split on …" breadcrumb,
   because the hub's name holds the query's words. It tells the assistant nothing about which
   sibling to open, and choosing among siblings is where the remaining misses are. Needs a
   measure the eval does not have yet (does the snippet hold a query word that is not in the
   title?).
3. Carry a learned (word → hub) pair over to the parts created when that hub is split, so the
   usage boost survives a split instead of pointing at an emptied hub.

# Round 2 (2026-12-08)

Second night of the loop, on 0.7.2. Same protocol, same split (a hash of the session id, so every
episode of the first night keeps its side).

**Set and baseline.** `memglow eval extract` again: 241 episodes (2 new, both from the evening of
2026-12-07; the 239 others unchanged, label for label), 455 reads, evidence included. 172 scored:
120 to decide, 52 held out. Same 573-note copy. Fresh 0.7.2 baseline: strict 36.6 / 58.7 / 80.2 /
0.500, miss 19.8%, family 57.0 / 70.9 / 85.5 / 0.656; usage replay 0.519 off, 0.535 on. The set,
the baseline and every run of the night are in `~/.memglow/eval/engine2-loop/` (the shared
`episodes.jsonl` was left alone: two other loops were reading it).

## Round 2.0 — two measures the eval did not have: KEPT (tooling)

- **Excerpts** (`search.snippets`). The first night ended on "needs a measure the eval does not
  have yet". It now reads the `- match:` lines of the first page as served and says, against the
  query: the share of its words shown, the share of the words the title lacks (`newWords`), how
  many excerpts show at least one such word (`beyondTitle`), how many are the generated
  `Up: [[hub]] — split on …` line (`breadcrumb`); the same for the note used, plus whether its
  excerpt holds a word the assistant went on to write (evidence, n=38: a hint, not a judge).
- **Usage replay on the family** (`usageReplay.familyOff / familyOn`), for any change that moves
  a boost between a hub and its parts.
- **0.7.2 measured.** 1228 first-page hits: 10.3% of excerpts are the breadcrumb, 87.9% show a
  word the title does not, 42.2% of such words are shown. The note used: 5.0% / 91.0%.
- **Lesson.** The breadcrumb problem was real but half the size the first night guessed from
  reading examples: one excerpt in ten, one in twenty for the note that gets opened.

## Round 2.1 — the excerpt says what the title does not: KEPT

- **Hypothesis.** The excerpt line is the one holding most query words, the first on a tie. The
  breadcrumb is the first line of every part and holds the hub's name, so it wins ties while
  telling siblings apart in nothing. Count a query word the title already shows for less, and
  use a breadcrumb only when no other line matches.
- **Change.** `snippet()` in lib/store/search.js: weight 0.25 for a query word present in the
  title or file name; a line matching `Up: [[` is the last resort. Ranking code untouched.
- **Scores (0.7.2 → kept).** All hits: breadcrumb 10.3% → 0, `beyondTitle` 87.9% → 92.7%,
  `newWords` 42.2% → 44.4%. The note used, to decide: 91.3% → 93.8%; held out: 90.3% → 96.8%
  (breadcrumb 8.6% → 0). Search answer 562 → 560 tokens. Every rank identical.
- **Self-critique.** Neighbours of the weight, all hits: 0.75 / 0.5 / 0.25 = 91.5 / 92.0 / 92.7,
  monotone; 0 was not tried on purpose (a note matched by its title alone would lose its
  excerpt). Dropping the breadcrumb alone, without the weight, made the note used slightly
  worse (91.0 → 89.2): the line that replaced it was the next one repeating the title. The share
  of all query words shown goes down (43.5% → 41.1%): those were title words said twice. The
  evidence hint lost one episode of 38 (the breadcrumb quoted the part's description, which is
  also in the frontmatter). The ranking snapshot test pins excerpts: 293 of its 1863 were
  re-recorded after checking that every order, total and score was identical.
- **Lesson.** Removing a bad candidate is not enough; say what a good one is. The measure had to
  count only the words the title lacks, or the breadcrumb would have scored as the best excerpt.

## Round 2.2 — a hub's learned words go on to its parts: REJECTED

- **Hypothesis** (idea 3 of the first night). A learned (word → note) pair keeps boosting a hub
  after a split has moved the text into parts. Let each part under the note inherit the pair when
  its own text holds the word (the hub's title and description folded into every part did not
  count).
- **Change (reverted).** `computeUsageBoosts` took an `inherit(note, word)` function, given by
  the search engine from the `part_of` chains. Tried: every word, only the words the hub's title
  lacks, inherited at full or half weight.
- **Scores (time-ordered replay, boost on; 0.7.2 = to decide 0.538, held out 0.529; family 0.699
  / 0.664).** Every word: strict 0.528 (+0 −6) / 0.527 (+1 −1), family 0.698 / 0.662. Distinct
  words only: 0.531 (+0 −4) / 0.527. Half weight: 0.530 (+0 −4) / 0.527 (+0 −1), family 0.699 /
  0.662. Nothing improved on either part.
- **Self-critique.** The set cannot reward this change. A hub that learned words is already in
  its own family, boosted: handing the boost on can only reorder inside the family, which the
  family score does not see and the strict score punishes (the recorded positive is the hub).
  A gain needs episodes recorded after the split whose words were learned before it; the set
  holds one.
- **Lesson.** Before building, count the episodes that could show the gain. One is not a test.
  The patch is kept apart (`round2-inherit-learned-words.patch` in the private folder) for the
  day the set has a few dozen post-split episodes.

## Round 2.3 — the text of the lines that link to a note, as a search field: REJECTED

- **Hypothesis** (the "body-only words" misses, with a new source rather than a constant). A hub
  or the index describes a note on the line that links to it (`- [[note]] — what it holds`).
  Sized first: of 103 not-first episodes with a query word outside the title and frontmatter, 23
  have such a word on a line linking to the note used (41 words of 476).
- **Change (reverted).** A field `anchor`: the words of every line that links to that note and to
  no other, each counted once. Weights 1.5 and 3.
- **Scores.** To decide: strict MRR 0.496 → 0.502 (+4 −2) at 1.5, 0.505 (+9 −2) at 3; with
  phrasings 0.439 → 0.427 / 0.424. Held out: 0.511 → 0.512 (+1 −1) at 1.5, 0.511 (+1 −3) at 3;
  family 0.643 → 0.644 / 0.646. Hard cases hit@10 44% → 48% on the whole set (one episode).
- **Self-critique.** The gain exists where the weight was chosen and not where it was not, and
  the phrasings lose what the main query wins. These lines mostly repeat the description, which
  is already a field at weight 3. A real implementation would also have to rebuild a note's
  index entry whenever another note's line changes.
- **Lesson.** The same as rounds 4 to 6 of the first night, from the other side: a new lexical
  source inside the notes behaves like a new constant. The words that are missing are not
  written anywhere in the memory.

## Round 2.4 — smaller notes instead of partial reads: ANALYSIS, no change

Question from the token loop: reads are 81% of the spend and a read is as big as its note, so
would a lower split threshold pay? A temporary copy of the notes was split for real by the engine
(`splitNote`), the AI replaced by the eval's deterministic stand-in plan (consecutive sections
packed to 60% of the threshold), pass after pass. Then the 394 plain reads and the 138 lookups
the search resolves were replayed through the levers. First read: the note the assistant named
(reads), or the first hit of its family on the page (lookups). While under 80% of the evidence
was served, the replay opened the part holding most of what was missing: the best possible
choice, so the follow-up counts are a floor. Zero evidence lost at every threshold.

| threshold | notes | reads: served | with follow-ups | extra calls per read | effective | answer in the first read | lookups: effective | in the first read |
|---|---|---|---|---|---|---|---|---|
| none (today) | 573 | 1994 | 2240 | 0.09 | 2672 | 203 of 237 | 3650 | 45 of 47 |
| 3500 | 662 | 1415 | 1896 | 0.25 | 3152 | 161 of 237 | 4020 | 36 of 47 |
| 2500 | 839 | 1117 | 1756 | 0.46 | 4053 | 116 of 237 | 4288 | 28 of 47 |
| 1500 | 1185 | 938 | 1655 | 0.64 | 4853 | 79 of 237 | 4449 | 25 of 47 |

("effective" prices an extra call as a 5000-token turn, as everywhere in the eval. Held-out
reads alone: 2282 → 2825 → 3516 → 4745, the same slope.)

- **What it shows.** Raw tokens do fall, by 15% at 3500 and 26% at 1500, but every step buys them
  with extra calls. An extra call would have to cost under about 2100 tokens for 3500 to break
  even, under 1300 for 2500, under 1100 for 1500. The cause is structural: most reads name a
  note, the name now belongs to a hub of about 250 tokens, and that hub answered 0 of the 70
  scored reads that landed on it. A search does land on the right part more often, yet the
  lookups lose too (the first read holds the answer 36 times of 47 instead of 45).
- **Limits.** The stand-in cuts by position, an AI would cut by topic (fewer follow-ups); the
  follow-up choice is the best possible (more in reality); the evidence overstates the need
  (the token loop saw 64% predicted against 35% observed on the state view). Halving the
  follow-ups still leaves 3500 at break-even, not ahead.
- **Recommendation.** Keep the threshold at 5000. Not lower before a read of a hub can serve the
  part that answers in the same call.
- **Lesson.** Splitting does not shorten a read, it turns one read into two. The same number as
  the state view of the token loop, larger: a partial answer costs a second call, and here on
  every read by name.

## What the refreshed data shows

Two new episodes: no new pattern. The 34 misses were read one by one instead. 25 miss the family
too, and in 18 of those the note used holds half of the query's words or fewer (13 are
reformulated or blind episodes whose note is about something else). The strict miss rate has a
floor near 10 to 12% on this set that no ranking change can cross: it is labelling, not search.

## Where round 2 stopped (4 rounds and one analysis; 1 engine change kept)

Against 0.7.2, whole set: every search score identical (36.6 / 58.7 / 80.2 / 0.500, family MRR
0.656, usage replay 0.535), excerpts showing a word the title lacks 87.9% → 92.7%, breadcrumb
excerpts 10.3% → 0, search answer 562 → 560 tokens, lookups, reads and session start unchanged.

Stopped after two more lexical ideas landed inside the noise on the held-out part. Next, best
first:

1. Serve the answering part with the hub: a read of a hub that follows a search (or carries the
   query) returns the hub and the best-matching part in one call. Round 2.4 says this is the
   condition for a lower threshold to pay, and it is measurable with the same replay.
2. More post-split usage before retrying round 2.2: re-extract in two or three weeks and count
   the episodes whose note is a part of a hub that learned words earlier.
3. Clean the labels: score the blind and reformulated episodes only when the note holds most of
   the query's words, so that the miss rate measures search.
4. The words that are in no note (6 "vocabulary" misses, "portail" for "gate"): only semantic
   search or aliases written at note creation can supply them; no lexical field will.

# Round 3 (2026-12-09)

Third night, on 0.7.3. Same protocol and split (a hash of the session id). Four changes kept
(one is tooling, three are speed), two ideas rejected, one analysis. No ranking change: every
rank is identical to 0.7.3.

**Set.** `memglow eval extract` again: 2 new episodes and 6 new reads (2026-12-08), 694 lines
unchanged. One transcript of 2026-11-08 has left the disk, taking one episode and one read with
it: the set is the union of the old file and the new lines (243 episodes, 461 reads), so no
episode changes side or disappears. Same 573-note copy. 0.7.3 on it, old rule: 173 scored,
strict 36.4 / 58.4 / 80.3 / 0.499, miss 19.7%, family MRR 0.658, effective tokens per lookup
3016. Everything is in `~/.memglow/eval/engine3-loop/`.

**The machine.** Three other loops ran on the same two cores. A full eval took 8 min 42 of wall
time for 37 s of CPU; the scorecard's "start 45915 ms" was 2.5 s of work. Speed is measured in
CPU time of the process in this round (round 3.0 adds it to the scorecard).

## Round 3.0 — score only the labels the words confirm: KEPT (tooling)

- **Hypothesis** (idea 3 of round 2). About half of the misses are labels, not searches. A rule
  that removes them, written before looking at which engine change it flatters.
- **Rule** (`labelConfirmed`, lib/eval/search-eval.js; docs/EVAL.md, "Which labels are scored").
  A `clicked` episode whose query was sent alone is always scored. Any other label (`blind`,
  `reformulated`, a click on a page merged from several phrasings) is scored only if the note
  used or its family holds more than half of the query's distinct words. The others are
  `unconfirmed`: replayed, listed in `--details`, counted and scored apart
  (`search.unconfirmed`), in none of the search scores. With phrasings, any phrasing can confirm.
- **Effect, same engine.** 16 of 173 episodes are unconfirmed (7 reformulated, 1 blind, 8 clicks
  through phrasings; 14 to decide, 2 held out), all 16 are misses. 157 scored: strict 40.1 /
  64.3 / 88.5 / 0.550, miss 19.7% → 11.5%; family 63.1 / 78.3 / 94.3 / 0.725; hard cases hit@10
  44% (n=25) → 64.7% (n=17). To decide (106): 40.6 / 67.0 / 91.5 / 0.561, family MRR 0.750.
  Held out (51): 39.2 / 58.8 / 82.4 / 0.526, family MRR 0.675.
- **Self-critique.** The threshold was not tuned: "half or fewer" is round 2's reading of the
  misses, and it matches the 18 rows found by hand then (16 after sparing plain clicks). The
  rule has a price, stated in the doc: a real vocabulary miss reached through phrasings
  ("car gate portail") is unconfirmed too, so a semantic or alias change has to be judged on
  `search.unconfirmed` and on the phrasings block. Two noisy labels survive it: a title search
  followed by a read of another note (the index holds every slug, every note holds "memory").
  The usage replay is left unfiltered: it learns from every episode, as production does.
  The fixture's own known miss (an English query, a French note, a blind read) is unconfirmed:
  the fixture now scores 24 episodes and its baseline was saved again on purpose.
- **Also.** `latency.searchCpuMs` and `loadCpuMs`: the same timings in CPU time.
- **Lesson.** Half of the "miss rate" was the eval's own labels. Clean the instrument before
  reading it: the held-out miss rate (17.6%) is now twice the other side's (8.5%), a gap the
  noise was hiding.

## Round 3.1 — serve the answering part with its hub: REJECTED (simulated, not built)

- **Hypothesis** (idea 1 of round 2, candidate a). When the note opened after a search is a hub,
  attach its best-matching part (the first part of that hub on the search's page) to the same
  answer, so that no second call is needed.
- **Counted first.** On the real hubs of the copy (46 hubs, p50 1285 tokens, not the 250 of
  round 2.4's stand-in split), with the evidence asked of the whole family: 56 labelled episodes
  point at a note that has parts; a family member is on the page for 43; the first one is
  already a part for 31 and the hub for 12, of which 4 have enough evidence to score.
- **Scores, effective tokens per scored lookup** (an extra call = 5000). Model 1, the assistant
  opens the first hit of the family: no attachment 7392 (to decide 8345, held out 3898), always
  attach 8066 (8840 / 5228), only under 600 / 1000 / 1500 / 2500 tokens of hub: 7506 / 7506 /
  7895 / 7895; answered in the first read 5 of 14 in every variant. Model 2, the assistant opens
  the hub as it did then (22 scored): 6380 → 6811 (to decide 8313 → 8494, held out 2997 →
  3866); answered in the first read 9 → 13 of 22, paid with +1700 tokens on 40 of 56 lookups.
- **Self-critique.** Worse on both sides under both models and at every threshold; the more
  favourable model gains 4 answers and still loses. The cause is the token loop's round 1 again:
  the evidence of one read is spread over several parts (after landing on a part, 3 of 10 scored
  lookups are answered directly), so one attached part rarely carries it. And the reads by name
  have no query at all: 146 plain reads are of a note that is a hub today, 40 of them within two
  minutes of a search.
- **Lesson.** The search already lands on the part 31 times of 43; the hub was the problem of a
  simulated split, not of this memory. The lower threshold of round 2.4 stays closed: its cost
  was the reads by name, and nothing ties those to a part.

## Round 3.2 — an observation search skips the lines without a query term: KEPT

- **Found with** CPU time per query on the 243 searches: p50 9 ms, p95 20 ms, and the ten
  slowest (72 to 92 ms) all ask for `entity_types: ["observation"]`. Every observation of every
  note was tokenised again on each such search.
- **Change.** `observationHits` (lib/store/search.js): the index terms that can count for the
  query are listed once (each term, and every term starting with one of four letters or more,
  uncapped); an observation whose line holds none of them, read from the word numbers the note
  already keeps, is skipped before any tokenising.
- **Scores.** Same hits, same scores, same order on 944 searches compared with 0.7.3 (the set's
  queries and probes for prefixes, NOT, categories, title searches, date filters), 0 different.
  The ten observation searches: 72–92 ms → 34–51 ms; a two-word one: 86 → 17 ms. All 243, warm:
  2834 → 2374 ms of CPU, max 91 → 51 ms; first pass p95 74 → 40 ms. Every rank identical.
- **Self-critique.** A first version restricted the notes with the index's `candidates()`; it
  passed the comparison and was still wrong in principle (prefix expansion is capped at 60 terms
  there). Replaced before commit. Queries full of numbers gain least: "0" and "7" are on most
  lines.
- **Lesson.** The p95 hid a whole class: 4% of the searches were eight times slower. Sort by
  time and read the arguments of the slowest before profiling anything.

## Round 3.3 — document frequencies from the posting lists: KEPT (small)

- **Change.** `buildIndex` counted each term once per note in a second map; the count is the
  length of the term's list, set once at the end.
- **Scores.** Same vocabulary and frequencies (hash compared). Assembling the index for 573
  notes: 302 → 213 ms of CPU (median of 12). Start-up as a whole: 2.5 to 2.7 s before and after,
  inside its own noise.
- **Self-critique.** A third of a step that is a tenth of the start. Start-up has no cheap win
  left: 0.75 s to read and parse, 1.6 s to tokenise (one map lookup per word), 0.2 s to assemble.
- **Lesson.** The scorecard's "start 15.8 s" was the machine, not the code.

## Round 3.4 — a write does not build the link graph: KEPT

- **Found with** a count of calls (token loop, round 4: 738 edits for 262 searches) and a CPU
  profile of 30 edits: half of `edit_note` was `store.graph()`, resolving every link of every
  note to count the resolved links of one, for the acknowledgement.
- **Change.** `store.lookup()` gives the lookup maps and `resolveLink` without the graph;
  memory-server/write-tools.js uses it for the acknowledgement and for unique permalinks.
- **Scores.** Same answers (the write tests, golden files included). CPU time of an edit, three
  runs of 30: mean 22.3 / 22.9 / 22.6 ms → 17.8 / 19.7 / 17.3 ms; p50 20 / 17 / 18 → 14 / 15 / 15.
- **Tried and reverted:** posting lists kept as arrays on an incremental update (no conversion
  to a Set): the first search after an edit 26.9 → 24.9 ms, inside the noise. That search costs
  about 19 ms more than the next one; the rest is tokenising the edited note and rebuilding the
  lookup maps.
- **Not done:** `memory_index_level` takes 140 to 400 ms of CPU per call, uncached. It appears in
  no transcript of the two months, so it was left alone.
- **Lesson.** The same as the token loop's: count calls before optimising a call. The edit is
  the most frequent tool and nobody had timed it.

## Round 3.5 — how phrasings are merged: REJECTED (offline, no code)

- **Hypothesis.** With phrasings, the note used or a part of it is first in one of the lists 57
  times of 79 and first after the merge 40 times: a better fusion could take some of the 17.
- **Scores, family MRR, to decide / held out (48 / 31; today 0.658 / 0.643).** RRF K = 1: 0.655 /
  0.644; K = 4: 0.649 / 0.650; lists of 20: 0.667 / 0.642; of 50: 0.671 / 0.666 with hit@10
  93.8 → 89.6 to decide; main query weighted 1.5: 0.631 / 0.648; round robin: 0.658 / 0.652; sum
  of normalised scores: 0.663 / 0.632; first place to the best raw score: 0.679 / 0.660 with +5
  −5 and +5 −6 episodes.
- **Lesson.** As many episodes worse as better is noise, whatever the mean says. The fusion is
  on the same plateau as the BM25 constants; which list is right is not in the ranks.

## The misses that are left (candidate c): ANALYSIS

18 strict misses of 157. Eight are a hub whose text has moved into a part that ranks in the first
three (the family score counts them as hits). Two are title searches followed by a read of
another note (label noise the rule cannot see). One is a blind read after a search that had the
right note first. Seven are real and all different: long queries of five to nine words of which
the note holds 60 to 80%. No class to fix. The number to watch is the family miss rate, 5.7%
(9 of 157), of which about 6 are searches.

One more fact from the arguments: 62% of the searches ask for a page smaller than 10 (5 most
often). Counted on the page really asked for, 135 of 157 are found instead of 139.

## Where round 3 stopped (5 rounds and one analysis; 3 engine changes and 1 tooling change kept)

| | 0.7.3 | now |
|---|---|---|
| strict hit@1 / hit@3 / hit@10 / MRR, old labels (173) | 36.4 / 58.4 / 80.3 / 0.499 | identical |
| the same, confirmed labels (157) | 40.1 / 64.3 / 88.5 / 0.550 | identical |
| miss rate | 19.7% (11.5% confirmed) | 11.5% |
| family MRR | 0.658 (0.725 confirmed) | 0.725 |
| with phrasings, MRR | 0.448 (n=81) | 0.460 (n=79, same ranks) |
| effective tokens per lookup / answer reachable | 3016 / 95.7% | 3016 / 95.7% |
| search, CPU: p50 / p95 / max, warm | 9 / 20 / 91 ms | 9 / 20 / 51 ms |
| observation search, CPU | 72–92 ms | 34–51 ms |
| edit_note, CPU mean | 22.6 ms | 18.3 ms |
| index assembly, CPU | 302 ms | 213 ms |

Every search score moves only through the label rule; zero loss unchanged. The new private
baseline is `baseline-engine3-loop.json`.

Next, best first:

1. Cache `memory_index_level` per store version if it is ever used (140 to 400 ms a call).
2. The first search after a write (about 19 ms more): rebuild the lookup maps and the hub
   resolver for the changed note only.
3. A second rule for title and permalink searches (compare with the title, not the text), once
   there are more than two such labels to judge it on.
4. Aliases written at note creation, judged on `search.unconfirmed` (16 episodes, hit@10 0%):
   the only place a vocabulary gain can show.
5. Round 2.2 again when the set holds a few dozen post-split episodes.
