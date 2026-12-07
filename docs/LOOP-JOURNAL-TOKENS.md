# Loop journal: token cost of lookups

One entry per round of the loop in `docs/EVAL.md` (propose, measure, challenge, keep or revert),
on the cost of finding something in the memory. Read it before proposing anything: a measured
"no" is a result.

## How a round is measured

- Set: 239 real episodes (2026-10-08 to 2026-12-07), re-extracted with evidence
  (`memglow eval extract --until …`), on a frozen copy of the notes (573 notes). Private files.
- Split: by session, 70% to decide (dev), 30% to confirm (held-out). 131 resolved lookups
  (100 dev, 31 held-out); 45 of them carry enough evidence to score reachability (28 + 17).
- Scores, from the lookup block (`tokens.lookup`, levers on, as a session gets them):
  `served` (search + first read), `effective` (+ follow-up reads, each extra call priced as a
  5000-token turn), `reach.direct` (the evidence is in what was served), `lost`.
- Keep rule: `effective` drops on the held-out split, `reach.direct` does not drop by more than
  one episode there, `lost` stays 0, no search score moves. Otherwise revert.

## Starting point (0.7.1 + eval tooling)

| | tokens |
|---|---|
| per resolved lookup, full read (the scorecard so far) | 3360 = search 558 + read 2778 |
| as served, levers on (stateView already shortens journals) | 2872 = search 582 + read 2290 |
| effective (with follow-up calls) | 2994 |
| answer reachable in the first read | 93.3% (42 of 45), 0 lost |
| session start | 2638 = memory_core 247 + tools/list 2391 |

## Round 0: measure "answer still reachable" first (kept)

The scorecard sized `search_notes` + a full `read_note` and nothing else: any cut would have
looked like a win, lost content included. Added:

- evidence per episode (`lib/eval/extract.js`): hashed terms of the note read that the assistant
  wrote next and that were nowhere in the session before the search;
- the lookup block (`lib/eval/lookup-eval.js`): lookups replayed through the levers, evidence
  looked for in what was served, real follow-up calls when it is missing;
- gates on `tokens.lookup.effective`, `reach.direct`, `reach.lost`.

Findings before any change:

- The old figure overstated the cost: the default levers already serve 2872, not 3360.
- 50 of the 145 "clicked" episodes are a search followed by an edit with no read at all: the
  search was used to locate a note to write to. For those the read cost in the scorecard was
  never paid.
- The evidence is thin: 120 episodes end in a read, 45 resolved ones have 3 or more evidence
  terms still in today's note. A held-out split of 17 scored lookups cannot see a 5% effect on
  reachability; it can see a lever that loses the answer one time in four.

Lesson: build the detector for the damage before the thing that can do damage. And the unit is
small: decisions below lean on the list of worst episodes as much as on the averages.
