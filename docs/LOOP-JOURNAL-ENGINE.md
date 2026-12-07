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
