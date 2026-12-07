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
