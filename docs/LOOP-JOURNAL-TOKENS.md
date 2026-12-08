# Loop journal: token cost of lookups

One entry per round of the loop in `docs/EVAL.md` (propose, measure, challenge, keep or revert),
on the cost of finding something in the memory. Read it before proposing anything: a measured
"no" is a result.

## How a round is measured

- Set: 239 real search episodes and 450 real reads (2026-10-08 to 2026-12-07), extracted with
  evidence (`memglow eval extract --until …`), replayed on a frozen copy of the notes (573 notes).
  Private files, never in the repository.
- Split: by session, 70% to decide (dev), 30% to confirm (held-out).
  131 resolved lookups (100 + 31), 45 with enough evidence to score (28 + 17);
  449 reads (306 + 143), 259 scored (166 + 93).
- Scores (`tokens.lookup` and `tokens.reads`, levers on, sized as the model receives them):
  `served`, `effective` (+ follow-up reads, each extra call priced as a 5000-token turn),
  `reach.direct` (the evidence is in what was served), `lost`.
- Keep rule: `effective` drops on the held-out split, `reach.direct` does not drop there beyond
  one or two episodes, `lost` stays 0, no search score moves. Otherwise revert.

## Starting point (0.7.1 + eval tooling)

| | tokens |
|---|---|
| per resolved lookup, full read (the scorecard so far) | 3360 = search 558 + read 2778 |
| per lookup as served and received (levers on) | 2905 = search 596 + read 2309 |
| per lookup, effective (follow-up calls priced) | 3027 |
| answer reachable in the first read, lookups | 93.3% (42 of 45), 0 lost |
| every read, served / effective | 2008 / 2574 |
| answer reachable, every read | 86.5% (224 of 259), 0 lost |
| session start | 2638 = memory_core 247 + tools/list 2391 (2505 with the levers' arguments) |

Where the tokens of two months went (answers of the memory tools, from the transcripts):
`read_note` 958k (454 reads, 81%), `search_notes` 138k (257), `edit_note` answers 72k (713).
Only 196 of the 454 reads follow a search; 43 of the 145 "clicked" searches are followed by an
edit and no read at all.

## Round 0: measure "answer still reachable" first (kept)

The scorecard sized `search_notes` + a full `read_note` and nothing else: any cut would have
looked like a win, lost content included. Added:

- evidence per read (`lib/eval/extract.js`): hashed terms of the answer that the assistant wrote
  next and that were nowhere in the session before;
- the lookup block and the reads block (`lib/eval/lookup-eval.js`): replayed through the levers,
  evidence looked for in what was served, real follow-up calls when it is missing;
- sizes as the model receives them (a non-lean answer reaches it JSON-encoded: +1.5%);
- gates on `effective`, `reach.direct`, `reach.lost`; `--lean`, `--lever NAME=VALUE`, `--lookups`.

Lesson: build the detector for the damage before the thing that can do damage. The first version
scored 45 lookups; replaying every read gave 259, enough to see a lever that loses the answer.

## Round 1: after a search, serve the matching section and an outline (rejected)

Candidate (a). Simulated on the lookups before writing the lever: keep the frontmatter and intro,
the sections that best match the query words, name the others.

| variant | reads changed | read tokens | answer reachable (dev) | (held-out) |
|---|---|---|---|---|
| whole note, as today | 0 | 2343 | 26 of 28 | 16 of 17 |
| best-matching sections | 56 of 100 | 1373 | 16 of 28 | 10 of 17 |
| sections within 30% of the best | 22 of 100 | 1975 | 20 of 28 | 13 of 17 |
| only when one section clearly wins | 20 of 100 | 1996 | 24 of 28 | 16 of 17 (1 read changed) |
| oracle: the sections that hold any evidence | 6 of 45 | | | |

The query does not say which section will be used: the section holding most of the evidence is
the best-matching one in 19 of 39 cases. And the oracle row settles it: when the assistant reads
a note after a search, it uses words from nearly every section. With a follow-up call at 5000
tokens, losing the answer on 10 lookups to save 970 tokens on 56 is a loss. Not built.

Lesson: these notes are 2000 to 4500 tokens in 4 to 12 sections and they are read whole for a
reason. The cut has to come from somewhere else than guessing the section.

## Round 2: `memglow_section` that understands what the assistant sends (rejected)

Found in the transcripts: of 60 real `memglow_section` requests, 26 got a section (≈820 tokens)
and 34 got the whole note, silently (≈2880 tokens), because only an exact heading matches. What
the assistant sends is a shortened heading, a date, or one word for a topic ("vpn", "docker").
Built a matcher (heading without case and marks, prefix, words of the heading, words of the text)
and replayed the 60 requests.

| | served | answer reachable | effective |
|---|---|---|---|
| exact heading only (today) | 2060 | 22 of 23 | 2222 |
| + prefix | 1797 | 15 of 23 | 3012 |
| + words of the heading | 1597 | 13 of 23 | 3090 |
| + words of the text | 1276 | 10 of 23 | 3226 |

Held-out alone: 9 of 9 down to 3 of 9. The assistant asked for a part, received the whole note,
and then used the rest of it (8 of the 28 changed reads are the index note, asked for one theme
and used across themes). Reverted.

Left as a known defect, not a token matter: asking for a heading that only has sub-headings
returns its own line (29 tokens for the index note's theme headings).

Lesson: what the assistant asks for is narrower than what it then uses. Serving exactly the
request is not automatically right; the evidence of what followed is the judge.

## Round 3: is the state view (lever 17) worth its follow-ups? (no change)

The reads block priced something already shipped: stateView shortens 73 of 389 plain reads.

| | lookups: served / effective / reachable | plain reads: served / effective / reachable |
|---|---|---|
| stateView off | 3362 / 3362 / 45 of 45 | 2452 / 2452 / 236 of 236 |
| stateView on (default) | 2872 / 2994 / 42 of 45 | 1981 / 2609 / 202 of 236 |

(Sizes before the JSON-encoding correction, same on both rows.) On the reads it shortens and that
carry evidence, the evidence is fully served 19 times out of 53. Real usage agrees in kind: 72
state views in the transcripts, 25 followed by a request for the rest (35%). Tried on dev: apply
only above a saving of 1000 to 3000 tokens, above a saved share of 40 to 70%, above a note size.
None beats "on" for lookups and "off" for plain reads on both splits; the more a view drops, the
more often the rest is asked for.

Not changed: in raw tokens the state view saves 16 to 20%; at 5000 tokens a turn it is break-even
on today's notes (they have been split since it shipped), and the proxy overstates the need
(64% predicted, 35% observed). A default is not flipped on a tie.

Lesson: a partial view costs a second call about one time in three. That is the number every
future "serve less" idea has to beat, and it is why the remaining rounds only remove what carries
no information.

## Lean answers: where the remaining rounds land

Production does not run with lean answers (`--lean-answers`, off by default: it changes the shape
of answers). Measured as the model receives them, on the same set:

| | default | lean (0.7.1) |
|---|---|---|
| per lookup, served | 2905 | 2834 |
| session start | 2638 | 2309 |

Rounds 4 and later change shapes, so they go under that switch: the default answers stay
byte-identical. Their gain reaches production the day lean answers are turned on there
(`MEMGLOW_MEMORY_LEAN_ANSWERS=1`, or `"memoryServer": { "leanAnswers": true }`).

## Round 4: lean acknowledgement of a write or an edit (kept, lean only)

The transcripts hold 745 writes and edits against 257 searches. Each is acknowledged with the
project, the file path, the permalink, a checksum, counts of observations and resolved links and
a session footer: ≈100 tokens, of which the assistant acts on three lines. Lean answers now give
the heading (what was done), the permalink, the operation line, and the links that point nowhere
(by name, which the counts never gave).

| real acknowledgements, re-shaped | n | today | lean | |
|---|---|---|---|---|
| dev | 445 | 101 | 45 | -56% |
| held-out | 114 | 99 | 42 | -58% |

No note text is involved, so there is nothing to make unreachable; `output_format: "json"` keeps
every field. Over two months that is ≈42k tokens, a third of everything `search_notes` answered.

Lesson: count calls before optimising a call. The lookup was the brief; the edit acknowledgement
is paid three times as often and nobody had looked at it.

## Round 5: lean search hits without what they say twice (kept, lean only)

A search answer is 557 tokens: titles 95, permalinks 178, match lines 224, the rest 62. In this
memory a title is almost always the file name again (77 tokens a search), and the heading echoes
the query the assistant has just written. Lean answers now print such a hit as one line,
`### permalink: …`, keep a real title on its own line, and head the answer `# Search Results`.

| lean answers | search | per lookup, served | effective | answer reachable |
|---|---|---|---|---|
| before | 523 | 2834 (dev 2889, held-out 2658) | 2957 | 42 of 45 |
| after | 428 | 2731 (dev 2786, held-out 2556) | 2854 | 42 of 45 |

Every hit and permalink is still there, in the same order (the test compares them with the plain
answer); the multi-query merge and the levers read the new blocks unchanged; default answers are
byte-identical. Worst case looked for: a title that says more than its file name. It keeps its
line; only case and accents of a title equal to its slug are lost.

Not done: dropping the match line of hits 6 to 10 (≈75 tokens a search). 14 of the 145 clicks
were on a hit ranked 6 or lower: the excerpt is what lets the assistant pick them.

Lesson: the cheapest tokens are the ones that repeat a neighbour. Look at the composition of an
answer line by line before touching what it says.

## Round 6: trim the frontmatter of a read (not built)

Candidate (c). Sized on the notes of the 131 lookups: the frontmatter is 3.95% of what a read
serves; the lines that repeat what the caller already has (`permalink`, `title`, `type`) are
1.3%, about 30 tokens a read; wikilinks are 3.2% and they are content.

Not built: a read is also what the assistant copies from when it rewrites a note
(`write_note` with `overwrite`, content opening with its own frontmatter). A read that leaves
lines out turns a rewrite into a silent loss of those lines. 1.3% does not buy that risk.

Lesson: an answer that is also a source cannot be trimmed like an answer that is only read.

## Round 7: three search filters leave the listing (kept, default and lean)

Candidate (d). `tools/list` was already cut in 0.7.1; what is left is used, with one exception
the transcripts show: in 257 real searches, `tags`, `status` and `note_types` were never sent,
and `metadata_filters` (plus `tag:name` in the query) says the same three things. They are still
accepted (a test compares each with its `metadata_filters` twin); the listing shows
`metadata_filters` with an example of all three.

| | search_notes schema | tools/list | session start |
|---|---|---|---|
| before | 412 | 2391 | 2638 |
| after | 354 | 2333 | 2581 |

Looked at and left: `title` and `annotations` (≈520 tokens of the listing) are for the client,
not for the model, and `outputSchema` (264) already goes with lean answers; `entity_types` (11
uses) and `after_date` (7) are used; `categories` has no equivalent.

Lesson: usage counts turn "could the model need this?" into a lookup. The same counts say the
listing is near its floor: the next cut there would remove something that is used.

## Where it stands after 7 rounds

| | start | now, default | now, lean answers |
|---|---|---|---|
| per lookup, served | 2905 | 2905 | 2731 (held-out 2732 → 2556) |
| per lookup, effective | 3027 | 3027 | 2854 |
| answer reachable, lookups | 42 of 45 | 42 of 45 | 42 of 45 |
| answer reachable, every read | 224 of 259 | 224 of 259 | 224 of 259 |
| session start | 2638 | 2581 | 2251 |
| acknowledgement of a write or an edit | 101 | 101 | 45 |

The large cut the loop was started for is not there to take: every way of serving less of a note
(rounds 1 to 3) lost the answer often enough to cost more than it saved. What was kept removes
only repetition. Most of it sits behind `leanAnswers`, which production does not use yet.

Next ideas, in order of expected gain:

1. Turn lean answers on in production and re-measure on real transcripts after two weeks (the
   replay cannot say whether the assistant behaves differently with the leaner shapes).
2. Smaller notes rather than partial reads: replay the reads against a copy split at half the
   threshold (`splitStress` already builds the plan) and score reachability across the parts
   the assistant would have opened. Reads are 81% of the spend and their size is the note's size.
3. An online test of the state view on plain reads (no search before): the replay says it is
   break-even there; only real follow-up rates, per kind of read, can settle it.
