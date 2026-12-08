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
