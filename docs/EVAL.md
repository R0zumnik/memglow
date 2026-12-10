# The feedback loop: `memglow eval`

memglow changes are decided on numbers measured on real usage, not on impressions:

```
propose  →  measure  →  challenge  →  keep or revert
```

`memglow eval` is the measuring instrument. It replays what the assistant really searched for
against a frozen copy of the notes, with the code as it is now, and prints a scorecard. A saved
scorecard is the **baseline**; a change is kept only if it beats the baseline somewhere and makes
nothing else worse.

Everything is local and read-only: no AI is called, nothing is written into the notes, nothing
leaves the machine.

## 1. The eval set: real usage, no labelling

```
memglow eval extract            # reads ~/.claude/projects, writes ~/.memglow/eval/episodes.jsonl
memglow eval extract --transcripts <dir> --since 2026-11-01 --out <file>
```

Each memory search found in the Claude Code transcripts becomes an **episode**: the query (and
its `memglow_queries` phrasings), and what the assistant did next.

| label | what happened | used as |
|---|---|---|
| `clicked` | a note listed by the search was read or edited right after | the positive |
| `blind` | a note was read right after, but the search had not listed it | a hard positive: the search failed to surface it |
| `reformulated` | another search followed with no read in between, and that one led to a read | a hard positive for the first phrasing |
| `none` | nothing usable followed | counted, sized, never scored |

Every read of a note is kept too, search before it or not, with what it asked for (`memglow_section`,
`memglow_fresh`). A read keeps its **evidence**: the words of the note that the
assistant went on to write itself (its next messages, tool calls, edits) and that were nowhere in
the session before the search. It stands for "what the read was for", and it is stored as hashes,
never as words.

Parallel searches of one turn are not treated as reformulations of each other. Failed tool calls
are skipped.

The file holds query texts (secret-looking lines masked), note slugs and sizes: never a note body,
never a tool answer. It is private. Keep it out of any repository (`~/.memglow/eval/` by default,
`MEMGLOW_EVAL_DIR` to move it; `.eval/` and `eval-private/` are git-ignored here). The repository
only holds an invented fixture (`test/fixtures/eval-kb.js`, `test/fixtures/eval/`).

Known biases, to keep in mind when reading a score:

- `clicked` notes can only be notes the engine of the day showed, in the order it showed them.
  This favours the status quo: a change that wins anyway has earned it.
- `blind` and `reformulated` are noisy (the assistant may have read that note for another reason).
  They are reported apart, as "hard cases".
- The notes are today's, the queries are older. A hub split since has moved its text into parts,
  so the scorecard also gives a "family" score (the note used, or one of its parts).

### Which labels are scored

A label is only as good as the link between the query and the note. One rule decides
(`labelConfirmed` in `lib/eval/search-eval.js`):

- a `clicked` episode whose query was sent alone is always scored: the page of that very query
  showed the note and the assistant opened it;
- any other episode (`blind`, `reformulated`, or a click on a page merged from several phrasings,
  where another phrasing may have brought the note) is scored only if the note used, or its family
  (the note and its parts), holds **more than half** of the query's distinct words.

An episode that fails the rule is **unconfirmed**. It is still replayed, its row is in `--details`
with `unconfirmed: true` and its `overlap`, and the scorecard counts it and gives its hit@10 apart
(`search.unconfirmed`). It is in none of the search scores: headline, family, hard cases, causes.
In the "with phrasings" block, any of the phrasings sent can confirm the label.

Why half: on the real set of 2026-12, the unconfirmed episodes were reads made for another reason
(a note about heating, after a search about garden lights) and clicks reached through a phrasing in
another language. No ranking of that query could have put that note first, so they only added a
constant to the miss rate. The price: a real miss whose words are in no note at all ("portail"
for a note that says "gate") is unconfirmed too when it was not a plain click. A change meant for
those (aliases, semantic search) is judged on `search.unconfirmed` and on the phrasings block.

### Aliases

A word that is in no note cannot be found by any ranking; an `aliases:` key in a note's
frontmatter is the one place it can be written (the key is searched like any other frontmatter
value). What the aliases are worth is measured by taking them away (`aliasReplay` in
`lib/eval/search-eval.js`, block `search.aliases` of the scorecard): every labelled episode is
ranked twice by the same engine, on the notes as they are and on the same notes without that key.
The block gives, with and without, the scores of the episodes whose note (or a part of it) carries
aliases, the count of episodes that got better and worse on every other note (an alias can take a
place on someone else's page), and the unconfirmed labels apart, where a vocabulary gain shows
first. It is not in the gate, and it is absent while no note carries the key.

The test is only honest for aliases written **blind**, before the question was asked: by the
assistant when it creates a note, or by a worker, never by someone who has read the eval set.
`--aliases-since DATE` keeps the episodes recorded from the day the aliases started to be
written. Read the better / worse counts, not the means: a few dozen such episodes are needed
before the numbers say anything (docs/LOOP-JOURNAL-ENGINE.md, rounds 4.6 and 5.4).

## 2. The scorecard

```
memglow eval --kb <copy of the notes> [--prod-data <copy of the data folder>]
```

Take a copy of the notes first (the point is a frozen snapshot; the command never writes to it):

```
tar czf - -C /path/to/knowledge --exclude=.git --exclude=.trash . | tar xzf - -C ~/.memglow/eval/kb-YYYY-MM-DD
```

| block | scores |
|---|---|
| search | hit@1, hit@3, hit@10, MRR, miss rate (not in the first page of 10); the same for the hub family, with the extra phrasings merged as the lever merges them, and for the hard cases; why the note was not first (words only in the body, missing words, a sister part first, no shared word) |
| excerpts | the `- match:` lines of the first page, as served: the share of the query's words they show, and of the words the title lacks (`newWords`); how many show at least one such word (`beyondTitle`, among the hits whose body has one); how many are the generated `Up: [[hub]] — split on …` line (`breadcrumb`). The same for the note used, plus how often its excerpt holds a word the assistant went on to use (evidence; a few dozen episodes, read it as a hint) |
| usage boost | the episodes replayed in the order they happened, each scored only with what earlier ones taught: boost off vs on, separately for notes never read before (the cases a popularity boost can only hurt), and for the hub family (`familyOn`) |
| tokens | search answer + `read_note` of the note used, per resolved lookup (and what the transcripts show was really paid); session start = `memory_core` + `tools/list` |
| tokens, every read | every `read_note` of the transcripts (most follow no search), replayed as it was asked, `memglow_section` and `memglow_fresh` included: same scores as a lookup, and apart, the reads that asked for a section |
| tokens, as served | the same lookups replayed through the levers, as a session gets them (`served`, sized as the model receives it: a non-lean answer reaches it JSON-encoded), and **answer still reachable**: the share of lookups whose evidence is in what was served by the search and the first read. When it is not, the replay asks for more the way the assistant would have to (`memglow_section`, then `memglow_fresh`), counts those answers (`toAnswer`) and prices each extra call as a model turn (`effective`, 5000 tokens a turn as in `bench/replay.js`). `lost` = evidence still missing after the whole note was asked for |
| latency | `search_notes` p50 / p95, start-up time, in wall time and in CPU time of the process (the one to compare on a shared machine: a busy host stretches wall time several times over) |
| maintenance | dry-run on the copy of split, archive and structure. The AI is replaced by a deterministic stand-in (or `--verdicts <file>` with recorded plans). Zero loss is re-checked line by line, independently of the engine; runaway slugs; part sizes; parts still over the threshold. `splitStress` runs the split at half the threshold for a larger sample. With `--prod-data`, the event logs as failure rates, and how many failures were the same note failing the same way again |

`--json` prints the scorecard as JSON, `--out <file>` saves it, `--details <file>` writes one row
per episode (rank, first three results, diagnosis). The details file holds query texts: private.
`--lookups <file>` writes one row per replayed lookup (sizes, evidence coverage, follow-up calls);
`--lever NAME=VALUE` (repeatable) sets a lever's environment switch for the replay, to measure a
lever before changing its default; `--lean` runs the server with lean answers.

A token cut is judged on `effective` and on `reach.direct` together: fewer tokens served with the
answer gone, or with a second call on one lookup in three, is a loss. The evidence is a proxy
(a word can be reused by chance, today's note is not the note of the day): a regression detector
between two runs on the same set, not an absolute truth. With fewer than 100 scored lookups, read
the list of the worst episodes, not the third digit.

## 3. Baseline and gate

```
memglow eval --kb <copy> --save-baseline                 # ~/.memglow/eval/baseline.json
memglow eval --kb <copy> --baseline ~/.memglow/eval/baseline.json
```

With `--baseline`, every gated score is compared and the command exits with code 1 on a
regression. The policy is one table, `GATES` in `lib/eval/scorecard.js`: which scores count, which
way is better, how much noise each is allowed (0.02 on a search rate, about 3 episodes out of 170;
5% on tokens per lookup; nothing at all on lost lines or runaway slugs). `--tolerance 0` makes it
strict. Latency is reported but not gated unless `--gate-latency` (same machine only).

Compare only runs made on the **same copy and the same eval set**. After refreshing either, save
a new baseline before proposing anything.

The same gate runs in the test suite on the invented fixture
(`node --test test/eval-loop.test.js`). It fails when a change drops a gated score below
`test/fixtures/eval/baseline.json`.

## 4. One turn of the loop

1. **Propose.** Start from the scorecard: the worst block, or the most frequent "not first
   because" cause. State what should move and by how much before touching the code.
2. **Measure.** `memglow eval --kb <copy> --baseline <baseline> --details ~/.memglow/eval/after.json`.
3. **Challenge.** Try to break your own change before anyone else does:
   - diff `--details` before and after and list the episodes that got worse, not just the average;
   - check the subsets a change can hide behind: hard cases, notes never read before, the main
     query alone when the change touches phrasings;
   - count: with under 200 episodes, 3 episodes are noise. Better / worse counts say more than a
     third decimal;
   - if a constant was tuned, check its neighbours. A gain that exists for one value only is luck.
4. **Keep or revert.** Keep if at least one gated score improved beyond its tolerance and none
   regressed. Then save the new private baseline, and, if the fixture's scores moved on purpose,
   `node test/fixtures/eval-kb.js --save-baseline`. Otherwise revert. A measured "no" is a result:
   write it down so nobody tries it again blind.

Tried and rejected so far (0.7.1, 170 real episodes): changing the BM25 field weights, K1, B, the
coverage curve or the prefix length moves MRR by ±0.005 at most. Ranking constants are on a
plateau; the gains are elsewhere.

## 5. Refreshing from new usage

Every few weeks, or before a release:

```
memglow eval extract                                     # new episodes from new transcripts
tar … > ~/.memglow/eval/kb-YYYY-MM-DD                    # a fresh copy of the notes
memglow eval --kb ~/.memglow/eval/kb-YYYY-MM-DD --prod-data <copy of the data folder> --save-baseline
```

Transcripts of other machines can be added with more `--transcripts <dir>`. Keep the previous
episodes file and copy if you want to re-run an old comparison: a baseline is only meaningful with
the set and the copy it was measured on.
