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

# Round 4 (2026-12-10)

Fourth night, on 0.7.4. Same set, same split, same 573-note copy as round 3 (no new extraction:
the set of 2026-12-09 is one day old); the label rule of round 3.0. The starting code gives the
scorecard of `baseline-engine3-loop.json` to the digit. Four changes kept, all speed or tokens,
and one of them corrected after the health bench caught what it cost elsewhere (round 4.7); one
change reverted, two ideas counted and not built. No ranking change: every rank, score and
excerpt is identical to 0.7.4, so there was nothing to confirm on the held-out part; the gate
was the same ranks on all 173 episodes and no line of the scorecard worse. Scripts and runs are
in `~/.memglow/eval/engine4-loop/`.

**The machine.** Two other loops on the same two cores, load average 10 to 15 most of the night
and 22 to 24 at the end. A CPU
time measured twice moved by a factor of two (an edit: 19 ms, then 37 ms, same code). So every
speed figure below comes from the old and the new code run one after the other, several times
(`/tmp` copy of the tree before the change against the working tree), or from both in one
process; and a profile is read as shares of the busy time, then turned into milliseconds with
the CPU time of the loop it covers.

## Round 4.1 — hub detection parses a note once per version of it: KEPT

- **Hypothesis** (idea 1 of round 3). `memory_index_level` costs 140 to 400 ms because it runs
  hub-spoke `detect()` over every note at each call. Round 3 left it alone: no transcript calls
  it. What round 3 missed is that `memory_core` runs the same `detect()`, and its cache is
  emptied by every write: the first session start after any edit paid it too (about ten session
  starts and twelve edits a day in the production counters).
- **Change.** `detect()` (lib/hub-spoke.js) keeps what a note says on its own (its lines, their
  link targets, the hub it declares) for the object the caller hands in as `ref`; the memory
  server passes the store's note, which is replaced when its file changes. Which targets exist
  is still decided at each call. The server also keeps the set of hub titles for the store's
  current version.
- **Numbers.** `detect()` on the 573 notes, one note changed before each call, the 0.7.4 code and
  the new one in one process (40 calls): median 104 → 25 ms, same report. (The first measure of
  this round said 199 → 25: its "before" was this round's own code called without `ref`, which
  parsed every note twice. See round 4.7.) In the server (one run of each code,
  ten calls: orders of magnitude): `memory_core` after an edit 145 → 29 ms (7 ms when
  `memory_index_level` was asked first); `memory_index_level` level 0 and 1 between two changes
  237 and 159 → 1 ms. Same text at every level (hash compared).
- **Self-critique.** The 25 ms that remain are the lines of every note copied and filtered at
  each call (`detect()` hands out arrays a caller may change). The structure worker's `audit()`
  calls `detect()` with its own records and does not pass `ref`: it runs once a day, and was
  thought untouched. It was not: round 4.7.
- **Lesson.** "Nobody calls this tool" was true and beside the point: the cost was in a function
  two tools share. Look for who else calls the slow function before filing it as unused.

## Round 4.2 — the weekly line of memory_core names only what happened: KEPT (small)

- **Hypothesis** (the UX loop's leftover). "maintenance this week: 0 split, 0 structure fixes,
  0 archived, 0 possible duplicates, 0 AI calls." is 25 tokens of zeros at every session start.
- **Change.** A count of zero is not said; a week where nothing happened has no line. Two tests
  pinned the old sentence and were rewritten; nothing reads the line but the model.
- **Numbers.** Scorecard: `memory_core` 247 → 223 tokens, session start 2597 → 2573, nothing
  else moved. On the production logs, the line as it would have read on each of the last 21
  days: 19.9 → 17.9 tokens on average, and no change at all in the last two weeks.
- **Self-critique.** The scorecard's 24 tokens are the best case: the eval starts a server whose
  workers have done nothing. Where the workers are busy, as in production, the gain is two
  tokens. Kept because it costs nothing and a new or quiet memory does get the 24.
- **Lesson.** The eval's session start is a quiet server; production's is not. A token gain
  measured on the scorecard has to be priced on the production logs before it is announced.

## Round 4.3 — an edit carries the lookup maps over instead of rebuilding them: KEPT

- **Hypothesis** (idea 2 of round 3, moved). Round 3 put "about 19 ms" on the first search
  after a write and named the lookup maps and the hub resolver. Profiled over 150 edits, each
  followed by two searches (the profile started after the start-up): the maps are rebuilt inside
  the edit, not by the search. `data()` in the store (a sort of every note, then ten keys per
  note pushed into four maps) was 11.7 to 13.4 ms of an edit of 20; the index update that the
  next search pays is 8 to 9 ms, of which 3 to 5 tokenise the edited note.
- **Change.** `carriedOver()` (lib/store/store.js). When the files are the same and each note
  that was read again has the same lookup keys (path, permalink, title, slug) — what an edit of
  the text does — the new note takes the place of the old one in the sorted list and in each
  array that held it. Every position is checked before any is written; anything else (a note
  added, removed, renamed, a title or a permalink changed) rebuilds as before.
- **Numbers.** Maps after an edit 11.7 → 0.6 ms. `edit_note`, mean CPU, three pairs of runs of
  120 edits: 20.5 / 19.9 / 27.4 → 12.1 / 16.6 / 11.5 ms (median 16 / 18 / 24 → 10 / 14 / 9).
  After 80 edits through the server on the copy (append, prepend, frontmatter keys): all 80
  carried over, maps equal to those of a server started from scratch on the same folder, 498
  searches and 300 reads answer the same. The unit test does the same on a small folder and
  checks that each kind of other change rebuilds.
- **Tried and reverted:** the hub resolver built only when a note that declares a hub asks for
  it. 1.8 ms saved per index update, but only for a note that is not a part, and 330 of the 573
  notes are parts: nothing measurable on the edit loop. The patch is kept apart
  (`round4-lazy-hub-resolver.patch`).
- **Self-critique.** The maps are now changed in place: a caller that kept them across a write
  would see the new notes. All four callers use them within one call. The first search after a
  write is where it was (11 to 12 ms against 4 to 5 for the next one): what is left there is
  tokenising the edited note and adjusting its terms, which is the work itself.
- **Lesson.** Round 3 timed the search after the write and blamed the search. Profile the
  pair: the cost of a write can sit in the write's own acknowledgement.

## Round 4.4 — an excerpt splits the note once; the archive test is done once per note: KEPT

- **Found with** a profile of the 243 searches of the set, warm, read as shares of the CPU time
  (candidate 6, "anything the data shows"): 7.6% in the `lines` getter of a note and 6.7% in
  `isArchiveNote()`. Neither is part of ranking. `note.lines` splits the whole body at each
  access (lib/store/note.js says so, and says to read it once); the excerpt read it once per
  line better than the one before, and once more at the end. `isArchiveNote()` was asked of
  every scored note at every search and split the note's path each time.
- **Change.** `snippet()` reads the lines once, and only when a line matched. The archive flag
  is worked out with the note's index entry (`docOf`), which is rebuilt when the note changes.
- **Numbers.** All 243 searches, CPU time per round (median of 5 rounds), old and new code in
  turn: 3453 → 2971 ms, then 3032 → 2665 ms (−14% and −12%; the lowest round 3075 → 2815 and
  2947 → 2518). Per search p50 11 → 9 ms. Same answers both times (one hash over every
  answer); the snapshot test of 1863 excerpts passes unchanged.
- **Self-critique.** A third pair, run while the tests of this very change were running, gave
  less: 3258 → 3078 ms (−6%). What is left in a search, in shares: the excerpt's own pass over the body of the
  ten notes of the page (19%), the score of each query term and its prefix forms in each
  candidate (18%), observation searches (12%), the scoring loop (10%). All of it is the work
  itself; the next gain would mean touching the scoring loop for one millisecond.
- **Lesson.** A getter that computes hides its cost from the reader of the call site, even with
  a warning in its own comment. In a profile, look for the cheap-looking names first.

## Round 4.5 — a label rule for title searches: COUNTED, not built

Idea 3 of round 3, on its own condition ("once there are more than two such labels"). The set
holds 23 title searches, 16 of them scored: 14 are found at rank 1 (nine clicks, five blind
reads of the note the title names) and the same two as in round 3 are misses whose label is
noise (a title search followed by a blind read of another note). Two labels, as before. And
the rule that comes to mind (compare the query with the title of the note used) would also
throw out the five "MEMORY index" episodes that round 1 fixed: the title "MEMORY" holds one of
the two words, not more than half. A rule tuned to spare those five would be fitted to five
episodes. Not built; the two labels stay documented as noise (1.3 points of hit@10 on 157).

- **Lesson.** A label rule needs enough labels to be wrong about. With two, read them and write
  them down.

## Round 4.6 — aliases written at note creation: CEILING MEASURED, not built

- **Hypothesis** (idea 4 of rounds 2 and 3). The words that are in no note can only come from
  aliases; judge them on `search.unconfirmed` (16 episodes, hit@10 0%).
- **Counted first.** No engine change is needed to try: a frontmatter key such as `aliases:` is
  already a search field (`meta`). So the ceiling was measured with an oracle: on a temporary
  copy of the notes, the note used of each unconfirmed episode got as aliases the significant
  words of the query it does not hold (11 notes changed, 58 words of the 84 the 16 queries
  have: 1 to 7 per episode). An oracle reads the questions; no real alias writer can.
- **Scores (the 16 episodes, by id).** hit@1 0 → 5, hit@3 0 → 9, hit@10 0 → 15; all 16 become
  confirmed labels. The 157 others: 0 better, 2 worse (a note carrying seven borrowed words
  takes a place on someone else's page). With the 16 back in the headline: strict 38.7 / 63.6 /
  88.4 / 0.540 on 173 episodes.
- **What it says.** The field works, and the ceiling is high only because the oracle wrote 69%
  of each query into the note. Read one by one, the 16 are mostly not vocabulary: a question
  about a shed light whose label is the note on the mixing valve, "VMC manual hold" labelled
  with a security review. Three or four are words a writer could have guessed at creation
  ("portail" for the gate, "assistant conversationnel" for the RAZ project), and those are
  already found through phrasings (ranks 9, 10 and 3 today). A codename coined later ("hermes")
  is in no alias written at creation.
- **Verdict.** Nothing to build in the engine, and nothing this set can confirm: every alias it
  could score would be written after reading the questions. The honest test is aliases written
  blind (by the assistant when it creates a note, or by a maintenance worker, both of which
  cost tokens at each session or each note), on notes created after the change, then
  `search.unconfirmed` on the episodes recorded after that. Until then the measured facts are
  two: `aliases:` in the frontmatter is searched today, and each stuffed note costs a little
  elsewhere (2 episodes of 157).
- **Lesson.** An oracle run is cheap and answers "could this ever show?" before anything is
  built. Here it also showed that the question was about who writes, not about the engine.

## Round 4.7 — bench/health.js finds what round 4.1 cost the structure worker: FIXED

- **First attempt, under the night's load.** The working tree against a copy of 0.7.4 (`--vs`).
  It stopped in the first run on a request that got no answer in 120 s (the 0.7.4 side had been
  given 2 s of CPU in two minutes, load average 22 to 24). No figure came out of it. The first
  full `npm test` of the round was lost the same way: 13 failures in tests that start a child
  process or race a timer, then a hang, load average up to 58.
- **Second attempt, on a quiet machine** (load 2 to 6), three runs of each side, a 90 s soak,
  then the same again with the two sides swapped. Better in both orders: search under light
  load p50 14.2 → 8.3 and 14.7 → 12.5 ms, a write in the soak p50 29.2 → 25.3 and 30.1 → 23.6
  ms. Worse in both orders: the CPU of the 15 s after the first answer 1.01 → 1.10 and 1.02 →
  1.12 s, and the soak's read p99 86 → 140 and 75 → 159 ms.
- **Cause.** Round 4.1 asked `parsedOf()` twice per note: once for its lines, once for the hub
  it declares. With `ref` the second call is a cache hit. Without `ref`, as in the structure
  worker's `audit()`, nothing is kept, so every note was parsed twice at each `detect()`: about
  100 ms more per call, three calls per scan, on the event loop while reads wait.
- **Change.** `detect()` keeps each note's parse for the length of the call. The round 4.1 test
  now counts how often a note's text is read without `ref` (6 times before, 3 now).
- **Numbers.** `detect()` in one process: 0.7.4 104 ms, now 109 ms without `ref`, 25 ms with it.
  Third run of the bench, 0.7.4 against the fixed code: CPU of the 15 s after the first answer
  0.98 [0.90 – 1.01] against 1.00 [0.98 – 1.16] s; soak read p99 114 [102 – 116] against
  125 [56 – 137] ms; write p50 21.8 → 18.7 ms; soak search p95 25.3 → 21.3 ms. No line
  separates against the new code any more.
- **Self-critique.** The soak's read p99 moved from 75 to 114 ms for the same 0.7.4 code
  between two runs: it is too noisy to prove the fix by itself; the CPU line and the count of
  reads do. Round 4.1's own check compared the new code with and without `ref`, so the doubled
  path was its "before" and looked like a gain of 174 ms instead of 79.
- **Lesson.** A cache makes the cached path fast and can make the uncached one slower; measure
  the callers that do not use it, against the code before the change, not against the new code
  with the switch off. And the bench that starts the whole server found in ten minutes what
  four targeted measures had not looked at.

## Where round 4 stopped (4 changes kept and 1 fix, 1 reverted, 2 ideas counted and not built)

| | 0.7.4 | now |
|---|---|---|
| every search score (strict, family, phrasings, usage replay, excerpts) | — | identical, +0 −0 on 173 episodes |
| session start, tokens (quiet server) | 2597 (memory_core 247) | 2573 (memory_core 223) |
| the weekly line on the production logs, 21 days | 19.9 tokens | 17.9 tokens |
| hub detection, one note changed, CPU | 104 ms | 25 ms (109 ms for a caller without `ref`) |
| memory_core after an edit, CPU | 145 ms | 29 ms |
| memory_index_level, levels 0 and 1, between two changes | 159–237 ms | 1 ms |
| lookup maps after an edit, CPU | 11.7 ms | 0.6 ms |
| edit_note, mean CPU (three pairs of runs) | 20.5 / 19.9 / 27.4 ms | 12.1 / 16.6 / 11.5 ms |
| the 243 searches of the set, CPU per round (three pairs) | 3453 / 3032 / 3258 ms | 2971 / 2665 / 3078 ms |
| bench/health.js, search under light load, p50 (three runs of the bench) | 14.2 / 14.7 / 10.4 ms | 8.3 / 12.5 / 9.9 ms |
| bench/health.js, a write in the soak, p50 | 29.2 / 30.1 / 21.8 ms | 25.3 / 23.6 / 18.7 ms |

Scorecard against the starting code: no regression, one line improved (session start); it was
run before the fix of round 4.7, which changes no answer (same `detect()` report, tests). The
private baseline of the round is `baseline-engine4-loop.json` (search, tokens and latency; the
maintenance block was not run again, no change touches it).

Stopped because the profiles have no cheap line left: what remains in an edit, a search and a
session start is the work itself (tokenising the edited note, scoring, the excerpt's pass over
the body). Next, best first:

1. Run `bench/health.js --vs` with both orders as part of every round that touches speed, not
   at the end: it is the only measure that starts the workers.
2. Aliases written blind (round 4.6): a small set of notes created after the change, aliases
   written without the questions, then `search.unconfirmed` on later episodes. The engine needs
   nothing; the cost is tokens in a tool description or a worker's AI call.
3. `detect()` for the structure worker's `audit()`: the same `ref` as round 4.1 would take about
   80 ms out of each of its three passes over every note (0.8 s each); it runs at start-up and
   once a day.
4. The 25 ms left in hub detection: lines that hold no link copied at every call.
5. From round 3, unchanged: round 2.2 again when the set holds a few dozen post-split
   episodes; a label rule for title searches when there are more than two labels to judge.

# Round 5 (2026-12-10)

Fifth night, on 0.7.5. This round looks at the maintenance workers and at start-up more than at
ranking: no change touches a rank, a score or an excerpt, so the gate was again "the same
scorecard on all 173 episodes" (same set, same split, same 573-note copy as rounds 3 and 4), and
each change has its own replay or both-order measure. New data, read-only: the production data
folder (the workers' logs and verdict caches, 2026-10-27 to 2026-12-10) and the memory's own git
history (717 snapshots), which gives any note as it was on the day a worker judged it. Scripts
and runs are in `~/.memglow/eval/engine5-loop/`.

## What the production logs say about the workers' AI calls (candidate 3): ANALYSIS

| week of | archive | split | structure | duplicates | calls |
|---|---|---|---|---|---|
| 2026-10-26 | 3 | 9 | 0 | 16 | 28 |
| 2026-11-02 | 2 | 8 | 5 | 2 | 17 |
| 2026-11-09 | 2 | 4 | 1 | 5 | 12 |
| 2026-11-16 | 3 | 8 | 3 | 0 | 14 |
| 2026-11-23 | 10 | 68 | 1 | 0 | 79 |
| 2026-11-30 | 32 | 19 | 0 | 0 | 51 |
| 2026-12-07 (4 days) | 30 | 3 | 1 | 0 | 34 |

(One logged decision = one call; a split refused once and asked again is two, so the split column
is a floor.) Three facts:

- **The week of 2026-11-23 is a runaway, already fixed.** 65 of its 68 split calls are two
  chains (40 and 25 calls) that split a part into a single part again and again, 59 times, until
  the file name was too long; the two notes then failed with `ENAMETOOLONG` once a day (22
  calls) until 2026-12-07. The guards of 0.7.1 (depth,
  "fewer than 2 parts", outcomes kept by content) ended it; nothing left to do here.
- **Since then the archive worker is the caller**: 62 of the last 85 calls. It asks about five
  notes a day, the cap, because sections dated in early October cross the 60-day line every day.
- **The prompts are already small.** Replayed on the note as it was: an archive call is 410
  tokens (median, system prompt included; 524 at most), a split call about 650 (353 of system
  prompt, 298 of outline for a note of 5300 tokens). Both send headings and sizes, never the
  text. A real `claude -p` call with a 400-token prompt was billed 1303 input tokens and one with
  a two-line prompt 661: Claude Code adds about 600 tokens of its own, more than a prompt could
  give back. There is no token round to run on the prompts; the lever is the number of calls.

## Round 5.1 — the structure worker's audit hands hub detection the store's note: KEPT (small)

- **Hypothesis** (idea 3 of round 4). `audit()` runs hub detection over every note three or four
  times per scan without `ref`, so each pass parses every note again: "about 80 ms" per pass.
- **Change.** `recordsFrom()` (lib/star-audit.js) puts the store's note in each record as `ref`.
  The store replaces a note's object when its file changes, so a changed note is parsed again
  and no other.
- **Numbers.** `audit()` on the 435 notes in the worker's scope, the 0.7.5 code and the new one
  in turn in one process, 12 times each, then the two swapped: 123 → 78 ms and 128 → 75 ms on a
  quiet machine (220 → 127 under load), same issues (hash). So 45 ms per pass, not 80: round
  4's figure was taken under load.
- **`bench/health.js --vs`, three runs a side, both orders, three times** (this change alone;
  the final tree; the final tree with a longer idle read). 0.7.5 → new, base first then new
  first:

  | | base first | new first |
  |---|---|---|
  | CPU of the 15 s after the first answer, s (this change) | 1.07 [1.05 – 1.09] → 0.92 [0.92 – 1.11] | 1.04 [1.01 – 1.10] → 1.00 [0.94 – 1.05] |
  | the same, final tree | 1.08 [1.07 – 1.37] → 1.01 [0.92 – 1.08] | 1.05 [0.99 – 1.08] → 0.92 [0.92 – 0.95] |
  | the same, final tree, third bench | 0.99 [0.90 – 1.00] → 0.87 [0.80 – 0.88] | 0.94 [0.93 – 0.97] → 0.84 [0.77 – 0.87] |
  | peak RSS at start-up, MB (the three benches) | 168.7 → 164.4, 170.0 → 165.2, 170.4 → 163.6 | 173.2 → 167.8, 168.9 → 165.8, 170.5 → 165.3 |
  | heap used at steady, MB (58.8 → 61.1 in the third bench, read later) | 56.4 → 58.6 | 56.4 → 58.6 |
  | idle CPU read 100 to 130 s after the start, % of a core | 0.43 [0.40 – 0.50] → 0.43 [0.37 – 0.43] | 0.40 [0.30 – 0.43] → 0.40 [0.37 – 0.43] |

  The CPU of the first scan goes the right way in every pair, by 0.04 to 0.15 s, with ranges
  apart in four of the six. The start-up peak is 3 to 7 MB lower in every pair, which was not the
  target: the peak is the worker's first scan (health loop), and its second and third passes
  no longer parse every note again.
- **What the bench caught against the change.** Heap at steady +2.2 to +2.3 MB in every pair. It is the parse kept for each note. Checked apart (`heap-ref.js`):
  `memory_core` keeps the very same parse for the same notes since round 4.1 (+5.5 MB for the
  573 notes), and after it the audit adds nothing (+0.7 MB, as much as the old code). The
  2.2 MB are real only on a server where no session has started yet: the bench, not production.
- **A false alarm, checked.** The first two benches read idle CPU 40 to 60 s after the start
  and gave the new code 0.05 to 0.2 point more in all four pairs. The health journal had
  warned that V8's heap shrink falls in that window; read from 100 s on, the two codes are the
  same.
- **Self-critique.** A tenth of a second of CPU a day and a few megabytes of a peak. Kept
  because its one cost is already paid in production and each pass holds the event loop 45 ms
  less.
- **Lesson.** "Next idea: about 80 ms" was a number from a loaded night, repeated without a
  measure: a next-idea line should say how its number was obtained. And four pairs agreeing on
  a line the change cannot explain are a reason to measure again properly, not a finding.

## Round 5.2 — the archive worker does not ask about a note nothing can be archived from: KEPT

- **Hypothesis.** 12 of the 66 "left" verdicts of the log read "chosen sections are 98% of the
  note's own body, over maxShare": the AI picked the only old section, and the code refused it.
  For some notes every possible answer ends that way, and that can be known before asking.
- **Change.** `canArchiveSomething` (lib/auto-archive.js), in the scan's AI-free pre-filter: the
  sections whose heading date is past the cutoff are the only ones `attemptOne()` keeps; if no
  set of them has a size between `minTokens` and `maxShare` of the body (a subset sum over
  whole token counts, with the worker's own two tests), the note is skipped: no call, no log
  line, no call of the scan's budget taken, exactly like the size pre-filter.
- **Eval: the recorded decisions replayed.** For each of the 82 logged decisions (66 "left", 16
  "archived") the note was taken from the memory's git history at the snapshot before the
  decision. All 66 "left" were confirmed as the text the worker judged: the cache key computed
  from the snapshot is in the production verdict cache, written within ten minutes of the log
  line. Result: **19 of the 66 "left" calls are not made** (17 of the 57 since 2026-11-23), and
  **all 16 archivings are still asked**. 6752 of 33 091 prompt tokens, 19 of 82 calls (23%).
- **Verdicts unchanged, by construction and by test.** A skipped note has no acceptable answer,
  so its verdict was "left" whatever the AI said; an archived note had one, so it is never
  skipped. A test compares the function with a brute-force walk over every subset of 400 random
  outlines, with the worker's own two inequalities.
- **Self-critique.** The first replay matched only 17 verdicts, then 25: the cache key changed
  format in 0.7.1 and a snapshot can be one or two commits away from the decision. The count
  was only believed once every one of the 66 was matched. Two existing tests failed and were
  right to: their fixtures were notes that are 77% and 99% old, which the worker now leaves
  without asking; the fixtures were given a larger current section, their assertions kept. The full
  `npm test` found a third such fixture that the targeted runs had missed (the restart test of
  the verdict cache: 1201 passed, 1 failed), fixed the same way and its file run again. A
  skipped note is not written to the verdict cache (the check is a few microseconds), so the
  panel shows nothing for it, like the size pre-filter. And the calls saved are not calls
  removed from a day while a backlog exists: the cap of five is then spent on notes that can be
  archived from, so the backlog ends sooner.
- **Not done, and why.** 8 more "left" are a choice over `maxShare` where a smaller choice would
  have fitted: the prompt never tells the AI about the limit. Saying it would change verdicts
  (more archivings), which no replay without the AI can check.
- **Lesson.** A rule enforced after the AI's answer is a question the code can often answer
  before it. Read the reasons of the refusals in the log, not only their count.

## Round 5.3 — the workers' `claude -p` children run one at a time: KEPT

- **Hypothesis** (health loop: the container reached its 512 MB limit because of the children,
  not the server). Two ways were offered: smaller prompts, no parallel children.
- **Measured first** (`child-mem.js`: the provider's own arguments, a synthetic outline as the
  prompt, `VmHWM` of the child read from `/proc`). One child, 400-token prompt: **213 MB**. One
  child, 6000-token prompt: **215 MB**. Three children at once: 212 + 215 + 209, **602 MB**
  resident at the same time. The size of the prompt does not matter; the number of children is
  the whole story. The server is 130 to 170 MB: one child fits in 512 MB, two do not.
- **Why they were parallel.** Each worker scans at start and every 24 hours after, so the three
  scans begin within the same second every day, and each called the provider on its own. In the
  production logs, decisions of two different workers end within 30 s of each other on 15 of
  the 38 days that had AI calls.
- **Change.** `run()` of lib/ai-provider.js: the calls of a command-line provider wait in one
  line per process and run one after the other; a call that fails does not hold the line; the
  wait is not part of a call's timeout (it starts with the child). HTTP providers start no
  process and are not queued.
- **Numbers.** Test with a stand-in `claude` that writes when it starts and ends: four calls
  made together gave four children at once before, one after, in the order asked. With the
  measured 213 MB per child that is 602 → 213 MB of children at the daily scan.
- **Self-critique.** Nothing was measured in the production container itself (no deploy in
  this loop): the 213 MB are this machine's `claude` 2.1.330, and the peak of the container
  after the change is an addition, not a reading. A scan now lasts as long as its calls in a
  row (at most 11 calls a day, a few seconds to half a minute each). The panel's assistant
  calls the provider directly and is not in the line: a click during the daily scan is still
  a second child.
- **Lesson.** Measure both suspects before choosing. "Smaller prompts" was the idea that
  sounded like engineering, and it is worth 2 MB.

## Round 5.4 — what a note's aliases are worth, measured by taking them away: KEPT (tooling)

- **Hypothesis** (round 4.6's next step: aliases written blind, on notes created after the
  change). Can it be measured tonight? No: not one note of the memory carries `aliases:` (0 of
  390 today, 0 of 573 in the copy). So the measurement was built, as asked, and nothing else.
- **Design.** The trap of round 4.6 was an oracle that wrote aliases after reading the questions.
  The clean test needs no second set and no label rule: the same engine ranks every labelled
  episode twice, on the notes as they are and on the same notes with the `aliases` key hidden
  (`aliasReplay`, block `search.aliases`, option `--aliases-since DATE` for the day the aliases
  started to be written, so that only later questions count). It reports the episodes whose
  note carries aliases (with / without), the better / worse counts on every other note (round
  4.6 saw 2 of 157 get worse under stuffed notes), and the unconfirmed labels apart. Not in the
  gate; absent while no note has the key.
- **Checked** on a four-note fixture: a note found only through its alias (rank 0 → 1), a
  borrowed word that costs nothing here, an episode before the date left out, no file written,
  the live engine untouched. The fixture scorecard and the private one do not move.
- **What it still needs.** Someone to write aliases blind. That is a change of a tool
  description or of a worker (tokens at each note creation), to be decided by a person, and a
  few dozen episodes recorded afterwards.
- **Lesson.** When the thing to test does not exist yet, the useful night's work is the
  instrument, with the leak it must avoid written into its options.

## Round 5.5 — start-up: where the time is (candidate 4): ANALYSIS

`start-prof.js`: the store's load then the index build, as the server chains them, with CPU and
wall time per phase and a CPU profile (573 notes, 5.83 M characters, load average 4 to 5).

| phase | CPU | wall |
|---|---|---|
| loading the store and search modules | 36 ms | 40–56 ms |
| listing, stat, reading and parsing the 573 files | 720–740 ms | 0.9–1.1 s |
| per-note index entries (the words of each note turned into ids, then counted) | about 1600 ms | |
| assembling the index from the entries | 176 ms (270 the first time) | |
| index, both steps | 1830–1880 ms | 2.1–2.6 s |

- **The biggest remaining cost is giving each word of each body its id**: `textOf()` is 1150 ms
  of the profile's 2900 busy (40%), of which the Map lookup per word alone (`wordId`) is 436 and
  the matching of the words 103; `docOf()`'s own counting is 340, the garbage collector 275,
  parsing the notes 616 in all. 896 921 words for 35 595 distinct ones.
- **Wall time is not CPU time.** The same code is 2.6 s of CPU here and 3.0 to 3.7 s of wall;
  the server's "indexed in" line of the health bench is 4.3 to 5.5 s at load 5, and the 12 s
  seen in production are the same 2.6 s shared with whatever else runs: between two pieces of 16
  notes the server gives its turn away. Nothing in the code waits.
- **What would cut it.** Not doing it: the word ids of a note kept on disk under the hash of
  its text (3.6 MB for this memory) would spare up to 1.6 of the 2.6 s at each start, for the
  price of a file to keep in step with the word table. Not built: it is a feature with its own
  failure modes (a stale or half-written file), not a round of a loop.

## Round 5.6 — the words of a line found in place, without a string per word: REVERTED

- **Hypothesis.** A line that is ASCII once folded (nearly all) can be read character by
  character, the hash of each word worked out on the way, and a table of ids (open addressing,
  the slot checked against the word in place) answers without a substring or a Map lookup:
  the 436 + 103 ms above, and some of the garbage, should mostly go.
- **Change (reverted).** `pushAsciiWordIds()` in lib/store/search.js, a new word still going
  through `wordId()` so that every id and term stays what it was.
- **Numbers.** Index build, CPU, 0.7.5 and the new code in turn, three pairs of fresh
  processes: 1882 → 1729, 1849 → 1642, 1865 → 1828 ms. Between 2 and 11%, the last pair inside
  the noise. The profile says why: the new function alone is 777 ms, as much as the three
  lines it replaced. The folded lines are slices of one long string, and reading a slice a
  character at a time from JavaScript is not faster than V8's own regular expression and Map.
- **Verdict.** Not a both-order gain worth 60 lines in the hottest path of the index. Reverted;
  the patch is kept apart (`round5-inplace-word-scanner.patch`).
- **Lesson.** The tokeniser is at the speed of the engine underneath: the same plateau as the
  BM25 constants, on the speed side. What is left at start-up can be skipped (5.5), not
  hurried.

## Where round 5 stopped (3 changes and 1 tooling change kept, 1 reverted, 2 analyses)

| | 0.7.5 | now |
|---|---|---|
| every search score (strict, family, phrasings, usage replay, excerpts) | — | identical, +0 −0 on 173 episodes |
| maintenance dry-run | zero loss | zero loss |
| archive worker, the 82 recorded production decisions replayed | 82 AI calls | 63 (19 "left" not asked, the 16 archivings asked) |
| the same, prompt tokens | 33 091 | 26 339 |
| `claude -p` children at the same time (four calls made together) | 4 | 1 |
| memory of the children at the daily scan, three workers asking | 602 MB (measured, three at once) | 213 MB (one) |
| `audit()` of the structure worker, 435 notes, CPU (two orders) | 123 / 128 ms | 78 / 75 ms |
| bench/health.js, CPU of the 15 s after the first answer (final tree, four pairs) | 1.08 / 1.05 / 0.99 / 0.94 s | 1.01 / 0.92 / 0.87 / 0.84 s |
| bench/health.js, peak RSS at start-up (the same pairs) | 170.0 / 168.9 / 170.4 / 170.5 MB | 165.2 / 165.8 / 163.6 / 165.3 MB |
| bench/health.js, heap at steady, no session started | 56.4 MB | 58.6 MB |
| the worth of aliases | not measurable | `search.aliases`, waiting for notes that carry some |

The scorecard against round 4's baseline: no regression, nothing improved (as expected: no
ranking change). The round's private baseline is `baseline-engine5-loop.json`, this time with
the maintenance block.

Stopped because the two questions asked of the workers are answered (the calls that could be
spared without touching a verdict are spared; the memory peak was the number of children, not
their prompts) and start-up has no line left that can be hurried. Next, best first:

1. **Tell the archive AI about `maxShare`.** 8 of the 66 recorded "left" are a choice over the
   limit where a smaller one fitted (replay, round 5.2). One sentence in the prompt; it changes
   verdicts, so it needs real calls on recorded notes (a few dozen, haiku) and a person to read
   what gets archived. Not measured: only counted.
2. **The structure worker repeats itself in the production log**: the same two `R3` fixes fail
   every day since 2026-11-30 at least ("fix cannot be built", on the two notes of the split runaway),
   and `append-hub-parts-line` is applied to the same hubs again days apart, three times in one
   scan on 2026-12-10. No AI call is involved, so it was out of this round's question; read
   from the log, not reproduced.
3. **A saved index** (round 5.5): up to 1.6 of the 2.6 s of start-up CPU, measured as the time
   of a second build over entries already made (176 ms against 1788). A feature to design, with
   a stale-file story.
4. **Aliases written blind** (round 5.4): the instrument is there; the writer is a product
   decision.
5. **The panel's assistant in the children's line** (round 5.3): today a click during the daily
   scan is a second child. Read from the code, not measured.
6. From rounds 3 and 4, unchanged: round 2.2 again with a few dozen post-split episodes; a label
   rule for title searches with more than two labels.

Tests: one full `npm test` at the end, 1201 passed and 1 failed (the fixture above); after the
fixture was corrected that file passes. The full suite was not run a second time.

# Round 6 (2026-12-11)

Sixth night, on 0.7.6. Like round 5 this one is about the workers and start-up, not ranking: no
change touches a rank, a score or an excerpt, and the gate was "the same scorecard" (same set,
same split, same 573-note copy as rounds 3 to 5), run on the starting tree and on the last
commit. New data, read-only: the production logs and
verdict caches up to 2026-12-11 16:00, and the memory's git history (727 snapshots), which gives
any note as it was when a worker judged it. Scripts and runs are in
`~/.memglow/eval/engine6-loop/`.

## Candidate 1 — the structure worker repeating itself: ANALYSIS, nothing to cache

Round 5 read two repetitions in `structure-log.json`: the same two `R3` fixes failing every day,
and `append-hub-parts-line` applied to the same hubs again and again. Each logged scan since
2026-11-25 was replayed (`structure-replay.js`: the memory as it was two minutes before the scan,
`audit()` of today's code, no write), and each logged fix was matched to the commit that holds
its line.

- **The failures are over, and were not a repetition to cache.** 21 `fix-failed` lines, one on
  2026-11-27 then two a day until the morning of 2026-12-07, none since the server was started
  again that evening (the scan of 21:22). On the same snapshots today's `audit()` offers 0 fix
  that cannot be built: since 0.7.1 that case is "needs review" before the fix is tried.
- **The repeated fixes are not repeats.** 68 logged `append-hub-parts-line`; since 0.6.4
  (2026-11-22) each is found as a new line of its hub, and no part was ever listed twice. The
  replay gives the same count as the log on every scan (17 fixes since 2026-11-28, 17 in the
  log) and names the parts: 13 are the `…-archive` note the archive worker created the day
  before, which declares its hub and is not yet listed there; the 4 others are new notes that
  declare a hub. "Three times in one scan on 2026-12-10" is three archive notes under one hub.
- **Not built: the archive worker writing the hub's line itself.** It would end the daily fix,
  for the same number of writes one day sooner. But the two workers are separate switches, and
  an archive worker that edits hubs would do structure fixes for someone who left them off.
- **Lesson.** A log line that comes back every day is a repetition only if its object is the
  same. The log names the hub, not the part: the answer was in the diff of the note, one
  command away, and a cache "by content hash" would have cached nothing.

## Round 6.1 — the words of the notes are kept between two starts: KEPT

- **Hypothesis** (round 5.5, idea 3). Giving each word of each body its id is most of the index
  build; the words of a note that has not changed are the same as at the last start.
- **Measured first, and the first design was wrong.** `textOf()` alone is 890–930 ms of CPU for
  the 573 notes (not the 1150 of round 5's profile: the profiler stretches it). A first file
  with each note's own list of distinct words only brought it to 500: 309 000 words to look up
  again (351 ms in the Map alone). One list of the 35 595 distinct words for the whole file, and
  each note's sequence as numbers into it: 256–277 ms.
- **Change.** `search-words.bin` in the data folder (lib/store/search.js,
  `warmAsync({ wordsFile })`; 2.3 MB here, mode 600). Per note: a SHA-1 of exactly what is tokenised (title, description,
  tags, body), the word sequence as 16-bit numbers, the line ends. A word of the list gets its
  id when the first note that holds it is read, which is when a fresh pass would meet it.
  Written to a temporary name and renamed, in the background after the index is ready, only
  when a note had to be tokenised or the file holds entries no note uses.
- **Invalidation, and the fallback.** Nothing is believed that is not checked: the file is
  refused whole unless its last 20 bytes are the SHA-1 of the rest, and unless it was written
  under the same tokeniser, which is a hash of the source of `fold()`, `words()`, `textOf()`,
  the token patterns and node's Unicode, ICU and V8 versions (an edit of the tokeniser or a node
  upgrade makes the file stale with no version number to remember). An edited note has another
  hash; an entry whose numbers do not add up is dropped alone, before any word gets an id. In
  every one of these cases the note is tokenised as before. `MEMGLOW_SEARCH_WORDS_FILE=0`, or no
  data folder: the start-up of 0.7.6.
- **Same index.** One digest over every note's word ids, line ends, lengths and term weights,
  the vocabulary, the document frequencies and a search: identical in 30 fresh processes (10
  without the file, 10 reading it, 10 writing it). The scorecard does not move.
- **Numbers, fresh processes in turn, five each, both orders** (`ab-start.sh`; CPU, ms, median
  [min – max]):

  | | 0.7.6 | with the file | no file yet (writes it) |
  |---|---|---|---|
  | index build, base first | 1906 [1830 – 1924] | 1466 [1347 – 1510] | 2015 [1840 – 2103] |
  | index build, new first | 1894 [1868 – 1935] | 1388 [1336 – 1436] | 2048 [1927 – 2154] |
  | whole start, base first | 2774 [2687 – 2846] | 2270 [2136 – 2441] | 2943 [2912 – 3163] |
  | whole start, new first | 2696 [2673 – 2750] | 2171 [2112 – 2236] | 2955 [2844 – 3108] |

  0.44 to 0.5 s less at each start (23 to 27% of the index build), ranges apart in both orders.
  The first start after an upgrade pays once: 0.1 to 0.15 s more in the build (the hashes) and
  about 0.12 s to write the file.
- **`bench/health.js --vs`, three runs a side, both orders** (the real server, the three workers
  on). With the file in the data folder, 0.7.6 → new:

  | | base first | new first |
  |---|---|---|
  | CPU until the first answer, s | 3.49 [3.28 – 3.51] → 2.89 [2.86 – 2.91] | 3.43 [3.15 – 3.51] → 2.91 [2.74 – 2.91] |
  | first tool answer, ms (wall, load average 7) | 9153 → 8154 | 8898 → 6467 |
  | "indexed in" of the server's log, ms | 7500 → 6072 | 7267 → 5281 |
  | CPU of the 15 s after the first answer, s | 1.02 → 0.99 | 0.95 → 0.98 |
  | peak RSS at start-up, MB | 166.9 → 167.3 | 167.4 → 169.9 |
  | heap used at steady, MB | 58.7 → 58.8 | 58.7 → 58.8 |
  | idle CPU read 60 to 80 s after the start, % of a core | 0.9 [0.25 – 1.55] → 1.65 [0.95 – 1.65] | 1.5 [1.4 – 1.55] → 1.5 [1.5 – 1.5] |

  The first start, no file yet (final tree, steady and idle read 110 to 130 s after the start):

  | | base first | new first |
  |---|---|---|
  | CPU until the first answer, s | 3.28 [3.27 – 3.32] → 3.42 [3.08 – 3.43] | 3.26 [3.14 – 3.34] → 3.45 [3.34 – 3.57] |
  | CPU of the 15 s after the first answer, s | 0.84 → 0.93 | 0.84 → 0.90 |
  | peak RSS at start-up, MB | 163.6 → 170.1 | 163.3 → 172.4 |
  | RSS at steady, MB | 126.8 → 130.2 | 127.8 → 132.7 |
  | idle CPU, % of a core | 0.6 → 0.55 | 0.6 → 0.5 |

  With the file: 0.5 to 0.6 s of CPU less before the first answer, ranges apart in both
  orders; nothing after it; the start-up peak 0.4 to 2.5 MB higher (the file is 2.3 MB and is
  held while it is read). Without it yet: 0.14 to 0.19 s more before the first answer, 0.06 to
  0.09 s after it, and 6.5 to 9 MB on the peak, once.
- **What the bench and a smoke test caught.** (1) The first cold bench, on the first commit:
  the peak 12 MB higher (164.6 → 176.3 and 166.3 → 178.0). The writer made three copies of the
  numbers (32-bit, 16-bit, then two joins); it now makes each sequence once in its written
  form and takes the checksum over the pieces: the 6.5 to 9 MB above, same file byte for byte.
  (2) The real server in stdio mode, one request then end of input: the process stopped before
  the background write, so the next start found no file. The three stop paths now wait for the
  write as for a note being written, under `--shutdown-timeout`. (3) The idle pair 0.9 → 1.65:
  the window is the one the health journal warns about (V8's heap shrink), the other order
  reads 1.5 → 1.5, and read from 110 s on the two codes are the same (0.6 → 0.55, 0.6 → 0.5).
  The code leaves no timer behind. (4) Heap after a full GC, bare process: 44.4 MB before,
  44.6 with each note's hash kept; the hashes are let go once the file is written: 44.5.
- **Self-critique.** Round 5 promised "up to 1.6 s": that was the time of a second build over
  entries already made, which also skips the per-note term weights and their Maps. Those are
  not saved, and are now the larger half of the build (about 700 of 1400 ms; the assembly 190).
  The gain is real and a third of the promise. A start that changes one note rewrites the whole
  file (2.3 MB, 0.12 s of CPU, after the first answer). Nothing was measured in the production
  container (no deploy in this loop): how often it restarts decides what half a second is worth.
- **Lesson.** A what-if that reuses objects in memory measures a ceiling no file can reach:
  price the idea with the cheapest real version of it (here a 40-line reader) before writing
  the number in a next-ideas list. And time the pieces without the profiler before choosing a
  layout: the first one looked reasonable and kept 55% of the cost.

## Round 6.2 — the archive worker does not ask about a section on its cutoff day: KEPT

- **Found by reading the reasons** (round 5.2's lesson, applied to the lines round 5 had filed
  under "the AI said no"). 45 of the 71 recorded "left" say the same thing in different words:
  "S1 is dated exactly on the 2026-10-06 cutoff rather than older than it". The prompt says "a
  dated entry older than <cutoff> may be obsolete" and the AI reads it to the letter. The code
  counted the cutoff day as old (`date <= cutoff`) in the pre-filter, so it asked on the one day
  the answer was sure to be no.
- **Replay** (`archive-replay6.js`: the 91 recorded decisions, 71 "left" and 20 "archived", each
  on the note as it was, every "left" confirmed by its key in the production cache). Of the 72
  calls the 0.7.6 code would make, **35 are asked only because of a section dated on the cutoff
  day**: all 35 ended "left" (31 for that reason in so many words, 4 for another). **None of the
  20 archivings moved a section of the cutoff day**, and all 20 are still asked. 72 → 37 calls,
  29 947 → 15 177 prompt tokens; since 2026-11-23, 64 → 35.
- **What those calls cost besides tokens.** The verdict was cached under the key the note has
  from the next day on, when the section is older, so the right question was not asked then
  either. 31 of the 35 notes were not asked again within three days; 7 were archived 4 to 13
  days later, when another section crossed the line; 5 notes of today's memory are still held
  by such a verdict (about 11 600 tokens of old sections; `blocked2.js`, the production cache
  read with the new rule).
- **Change.** `isOld()` in lib/auto-archive.js: older than the cutoff means `date < cutoff`, in
  the pre-filter, in `canArchiveSomething`, in the check of the AI's choice and in the verdict
  key (and in the eval's dry-run stand-in). A cached "left" is not believed when the note, same
  text, has a section dated on the cutoff of the day the verdict was recorded: asked again
  once. A verdict recorded by the new code cannot look like that.
- **Self-critique.** The calls saved are the ones asked a day early; the question itself comes
  the day after, and is then a call with a possible "archived" at the end, so the daily count
  falls by less than half while a backlog lasts. The verdicts of the day after cannot be
  replayed without the AI: what is measured is that the AI never archived such a section in 20
  archivings and refused it 45 times. The other reading, telling the AI "on or before", would
  change its input and need real calls; making the code say what the prompt already says needs
  none.
- **Lesson.** Two layers each right alone ("old means at or before the cutoff", "older than
  the cutoff") and wrong together. When the code and the prompt state the same rule, write it
  once and quote it in the other, or the difference is paid in calls every day.

## Round 6.3 — a section named with one of its own sub-sections is archived once: KEPT (small)

- **Found in** the log of 2026-12-11: `archive-failed: section #10 overlaps a section already
  chosen`. On the note as it was, S10 ("… as of 2026-09-12") is a sub-section of S5, also dated:
  the AI named both. A failure is not a verdict, so it is never cached: the same call is made
  again at every scan, and nothing keeps the AI from naming both again. This is the kind of
  daily repetition candidate 1 was looking for, in another worker, on its first day.
- **Change.** `attemptOne()` drops from the AI's list a section that lies inside another chosen
  one; its lines are its parent's, and it is counted once against `minTokens` and `maxShare`
  (it was counted twice).
- **Replay.** The note of that day with S5, S10 and its other old section S12 chosen: refused
  by 0.7.6; now S5 and S12 are moved, 1149 of 2142 tokens (54%), zero loss.
- **Self-critique.** One event, one note. `canArchiveSomething` still counts such a pair twice:
  it can say "ask" where the worker then says "left", never skip a note that could be archived.
- **Lesson.** Before a failure is "retried next scan", ask what will be different next scan.

## Candidate 3 — telling the archive AI about `maxShare`: ANALYSIS, not built

The question was whether a check without the AI can capture it. For the 37 decisions still
asked, the share of the body that is old was set against the verdict (`archive-share.js`):

- the 9 "left: over maxShare" have 85 to 99% of their body old;
- **8 of the 20 archivings have 80 to 100% of their body old too**: the AI picked 16 to 62% of
  it. At the same old share the AI sometimes picks a part and sometimes everything.

No rule on the outline separates them: "skip when the old sections are over `maxShare`" would
have removed 8 archivings to spare 9 calls. Trimming the AI's choice until it fits (oldest
first) needs no AI either, but it archives what the rule exists to leave alone, a note that is
old as a whole. So this stays what round 5 said: one sentence in the prompt, real calls, a
person reading the result. Not built.

## Candidate 4 — the eval set extracted again: ANALYSIS, nothing new to learn yet

`memglow eval extract` on the sessions of 2026-12-11 (393 transcript files, 1.3 GB, 7 minutes):
241 episodes and 458 reads. Against the set in use: **1 new episode and 1 new read** (both of
2026-12-10), and 7 lines of the old set that this extraction no longer gives (not looked into;
the oldest transcripts may be gone). The union keeps them, as in round 3, so no episode changes
side; the set in use was left as it is (one episode is not a reason to move a baseline).

- **Why so few.** The transcripts written since 2026-12-08 hold 17 memory searches: 15 on
  2026-12-08, already in the set, and 2 on 2026-12-10. The sessions of these days are the
  improvement loops themselves, which read code and logs, not the memory.
- **The one new episode**, scored on the memory of today (396 notes of `memory/`): the note
  used is a part made by a split three days before; it is 7th for the main query and 2nd with
  the phrasings, behind its sibling part ("sibling" in the scorecard's own causes). It is one
  more post-split episode for round 2.2's question, not a new class.
- **Lesson.** The set grows with real use of the memory, not with nights of loops: count the
  new searches in the transcripts (one `grep`, a few seconds) before paying for an extraction.

## Where round 6 stopped (3 changes kept, 3 analyses)

| | 0.7.6 | now |
|---|---|---|
| every search score (strict, family, phrasings, usage replay, excerpts) | — | identical: 0 of the 173 episodes differs in a rank, a top 3 or an excerpt measure |
| maintenance dry-run (same day, both trees) | zero loss | zero loss, every block identical |
| index build at start-up, CPU, fresh processes (two orders) | 1906 / 1894 ms | 1466 / 1388 ms with the words file |
| bench/health.js, CPU until the first answer (two orders) | 3.49 / 3.43 s | 2.89 / 2.91 s with the file; 3.42 / 3.45 s the first time |
| bench/health.js, peak RSS at start-up | 166.9 / 167.4 MB | 167.3 / 169.9 MB; 170.1 / 172.4 MB the first time |
| archive worker, the 91 recorded production decisions replayed | 72 AI calls | 37 (35 asked on a cutoff day not asked; the 20 archivings asked) |
| the same, prompt tokens | 29 947 | 15 177 |
| cached "left" given on a cutoff day that keeps a note from being asked | 5 notes today, ≈11 600 tokens of old sections | asked again once |
| a section chosen with its own sub-section | fails, asked again at every scan | archived once (the note of 2026-12-11: 1149 of 2142 tokens) |
| structure worker: fixes that fail every day, lines added twice | 0 since 2026-12-07, 0 ever since 0.6.4 | nothing to do |

The round's private baseline is `baseline-engine6-loop.json` (the scorecard against round 5's:
no regression, nothing improved, as expected).

Stopped because the start-up has no saved thing left that a file can give back cheaply, and the
archive worker's log has no other reason that comes back in bulk. Next, best first, each with
how its number was obtained:

1. **Check 6.2 on the production log** two weeks after it is live: the "exactly on the cutoff"
   reasons should be gone (45 of 71 "left" today, counted by reading them), and the archive
   worker's calls per day should fall once the backlog of first questions is through. If the
   AI still refuses the day after, the prompt needs the sentence, not the code.
2. **The term weights of a note** are now the larger half of the index build: about 700 of
   1400 ms (`phase.js`: `textOf` alone, then the rest, CPU, no profiler; the assembly is 190).
   The cost is the Maps keyed by strings (535 of the 729 profile-ms of `docOf` are its own
   loop), so saving them only pays if the index terms become numbers: a change of the hot path
   of every search, to be decided on a search-speed measure, not a start-up one.
3. **Loading the notes** (listing, stat, read, parse) is the largest phase of a start with the
   file: 0.7 to 0.9 s of CPU of 2.2 (`start-prof.js`, `loadCpu`, 30 processes). Not looked at
   this round.
4. **`maxShare` in the prompt** (round 5's idea 1): still real calls and a person. It concerns
   9 "left" of the 37 calls that remain.
5. **The archive note listed in its hub by the archive worker** (candidate 1): 13 of the 17
   hub fixes since 2026-11-28 are that line, written a day late. A product decision: it makes
   the archive worker edit hubs.
6. From before, unchanged: aliases written blind (5.4); the panel's assistant in the children's
   line (5.3); round 2.2 with a few dozen post-split episodes (one more tonight); a label rule
   for title searches.

Tests: one full `npm test` at the end, on the last code commit: 1239 passed, 0 failed (298 s).
The gate was run again after it on the same commit: no regression, 0 improved.
