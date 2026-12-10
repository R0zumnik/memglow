# Health loop journal (runtime: memory, start-up, idle, latency)

One entry per round of the improvement loop on the runtime health of the memory server:
hypothesis, change, numbers before and after with their spread, verdict, lesson. Read it before
proposing anything: a rejected idea is retried only with a stated difference.

**Protocol.** `node bench/health.js --kb <copy of the notes> --prod-data <copy of the data folder>`
starts the real server process the way production does (all-in-one, the production lever switches,
the three maintenance workers on; their AI command is a stub that fails at once, so no AI is
called) on a 573-note copy of 2026-12-07, and measures one process from outside (`/proc`) and from
inside (`bench/health-preload.js`: `process.memoryUsage()`, event-loop delay). Three runs per
measure, reported as `median [min – max]`. Each candidate is measured from a frozen copy of the
tree (`--server`), so an edit made while a run is in progress cannot leak into it.

The machine is the NAS itself (2 cores), shared with other agents: the load average was 8 to 11
during the whole loop. Wall-clock times therefore move a lot between runs; CPU seconds, RSS and
heap figures are steadier and decide first. A change is kept only if its target moves by more than
the spread of the two sets of runs and nothing else gets worse; tests of the touched area pass and
`memglow eval` gives the same scorecard as the starting code (latency lines aside).

## Starting point (0.7.3)

| measure | median | min – max |
|---|---|---|
| start: /healthz OK (ms) | 1013 | 1010 – 2409 |
| start: first tool answer (ms) | 9444 | 9127 – 15884 |
| start: worst /healthz answer while starting (ms) | 3166 | 2854 – 4139 |
| start: event-loop delay max (ms) | 3161 | 2872 – 4121 |
| start: CPU until the first answer (s) | 4.22 | 4.16 – 4.30 |
| start: CPU 15 s after the first answer (s) | 4.99 | 4.97 – 5.13 |
| memory: peak RSS at start-up (MB) | 167.5 | 166.7 – 168.9 |
| memory: RSS at 2 minutes (MB) | 129.8 | 129.5 – 132.0 |
| memory: heap used / total at 2 minutes (MB) | 59.2 / 62.5 | 59.1 – 59.2 / 62.5 – 62.7 |
| idle: CPU (% of one core) | 1.00 | 0.98 – 1.02 |
| idle: wake-ups per second | 6.4 | 5.0 – 9.1 |
| load: search p50 / p95 (ms) | 26.8 / 98.5 | 25.8 – 31.9 / 68.3 – 100.2 |
| load: read p50 / p95 (ms) | 4.5 / 25.9 | 4.4 – 4.5 / 22.3 – 27.7 |
| load: event-loop delay p99 / max (ms) | 86.7 / 142 | 65.2 – 93.7 / 113 – 191 |

What the profiles said before any change (`--cpu-prof`, a heap snapshot, and a
20 ms timer that records every stall of the event loop over 150 ms, matched to the CPU profile):

- **Retained heap is 46 MB after a full GC**, and it is already tight: the notes' own text 11 MB
  (5.8 M characters, two bytes each: almost every note holds a character outside Latin-1), the
  search tables 12 MB (word ids, postings), word sequences 4 MB, code 4 MB. Nothing holds a second
  copy of a note. The 130 MB of RSS at two minutes is 62 MB of V8 heap, about 40 MB that any node
  process has at boot, and what the allocator has not given back.
- **The start-up peak has two steps**: a steady climb to about 140 MB while the notes are read and
  indexed, then +25 MB in the three seconds that follow "ready" — the first scan of the structure
  worker (`audit()` three times in a row).
- **The event loop stalls for 3 s right when the server becomes ready**: the last, synchronous
  step of the index build (0.5 to 0.9 s), the levers' note index, then the structure worker's
  first `audit()` (1.2 s), all in one turn; a second stall of 1.9 s follows (the next `audit()`).
  Before that, start-up is cut in pieces of 16 notes, but one piece of big notes still holds the
  loop for up to 1 s, and loading the modules holds it for 1 to 1.4 s before the port opens.
- **Idle CPU is the 15 s safety-net rescan**: 80 to 190 ms of CPU per rescan, three quarters of it
  in 573 `fs.promises.stat` calls.

In production (read-only look, 2026-12-09, 32 h of uptime): the node process peaked at 151 MB
(`VmHWM`) and sits at 97 MB; it used 507 s of CPU (0.44% of one core on average). The container's
own counter says it **reached its 512 MB limit** (`memory.max_usage_in_bytes` = the limit,
`failcnt` 8423, 6 MB swapped): that is not the server but the `claude -p` child processes the
maintenance workers start inside the same container. "302 MB right after start" is the server
plus one of those children.

## Round 1 — duplicate candidates: each note's part worked out once, not once per pair: KEPT

- **Hypothesis.** `audit()` (the structure worker) takes 1.2 s for 573 notes and runs three times
  per scan. A third of it is `findDuplicatePairs`: 300 notes compared two by two (45 000 pairs),
  and each pair ran a RegExp on both ids, built a string, split both ids and did four Map lookups.
- **Change.** `lib/duplicate-candidates.js`: the leading slug word, the id with "-" appended, the
  slug words, the words, theme and `part_of` of each note are taken once, before the pair loop.
  Same checks, same order.
- **Numbers.** `audit()` alone, 7 repetitions × 3: median 1184 – 1267 ms → 777 – 843 ms, output
  identical (same hash of the issue list). Server: CPU of the 15 s after the first answer
  0.81 [0.78 – 0.84] s → 0.49 [0.49 – 0.54] s; whole start-up 4.98 [4.88 – 5.02] → 4.47 [4.45 – 4.56] s.
  Peak RSS 167.4 [162.2 – 167.6] → 162.4 [162.2 – 165.5] MB: inside the spread, not claimed.
- **Self-critique.** The scan runs at start and once a day: this is a third of a second of CPU per
  scan, nothing more. What it really buys is a shorter stall (round 2 is about that stall).
- **Lesson.** A loop over pairs multiplies whatever is inside by 45 000: look at what a pair
  recomputes about one note before looking at the algorithm.

## Round 2 — a turn of the event loop between the long steps at the end of start-up: KEPT

- **Hypothesis.** The 3 s stall is not one computation but five in one turn: the last step of the
  index build, the levers' note index, then the first scan of each worker, started in the very
  turn that makes the server ready, with `audit()` three times back to back. Letting the event
  loop turn between them divides the stall without changing any of them.
- **Change.** `createMemoryServer` (deferred start only, the CLI): one `setImmediate` after the
  index build and before each worker's `start()`; `scanOnce()` of the structure worker yields
  before each `audit()`. A worker is not started if the server was closed meanwhile.
- **Numbers.** Event-loop delay max at start-up 2419 [2173 – 3121] ms → 1251 [1134 – 1496] ms;
  worst `/healthz` answer 2407 [2132 – 3125] → 1196 [1096 – 1483] ms. CPU until the first answer
  3.84 [3.69 – 3.97] → 3.52 [3.48 – 3.52] s (the scan no longer runs before it); total CPU
  unchanged within the spread (4.35 [4.19 – 4.48] vs 4.50 [4.45 – 4.50]).
- **Self-critique.** The longest single step is still over a second (see round 3); the wall-clock
  time to the first answer did not move outside the noise (10.9 vs 11.7 s, overlapping).
- **Lesson.** "Chunked" code is only as smooth as its last, unchunked step and whatever is chained
  right behind it. Measure the longest turn, not the average one.

## Round 3 — start-up pieces cut by time (12 ms) as well as by count: REVERTED

- **Hypothesis.** The load and the index build yield every 16 notes; 16 big notes in a row hold
  the loop for up to a second. Ending a piece after 12 ms as well should bring the longest turn
  down.
- **Change.** `startAsync` (store) and `warmAsync` (search): a piece also ends once it has run
  for 12 ms.
- **Numbers.** Event-loop delay max at start-up 1139 [788 – 1246] ms → 1100 [970 – 1388] ms:
  nothing. CPU until the first answer 3.45 [3.40 – 3.48] → 3.52 [3.49 – 3.64] s: slightly worse.
- **Why.** The longest turn is no longer a piece of notes. After round 2 it is, in order: the last
  step of the index build (`buildIndex`, one block of 0.5 to 1 s), the first `audit()` (0.8 s,
  1.2 s the first time, before the JIT has warmed up), and loading the modules before the port
  opens (1 to 1.2 s).
- **Lesson.** Slicing what is already sliced buys nothing while one unsliced step is longer than
  any slice. To retry only after `buildIndex` and `audit()` themselves are cut.

## Round 4 — one full GC when the index is ready (with `--expose-gc`): REVERTED

- **Hypothesis.** Loading leaves a heap of about 100 MB for 46 MB kept; V8 gives it back only a
  minute later, after the workers' scans and the AI child processes have added their own memory.
  One `global.gc()` right after the first answers (opt-in: only when node runs with
  `--expose-gc`) would bring RSS down before that.
- **Change.** `createMemoryServer`: `global.gc()` once, between "ready" and the first scan.
- **Numbers** (both sides with `--expose-gc`). RSS 5 s after the first answer
  162.1 [161.5 – 165.2] → 163.7 [161.6 – 165.6] MB; peak 163.8 → 165.4 MB; heap total at 60 s
  99.8 → 98.5 MB. Nothing moved.
- **Why.** A forced collection frees objects, not pages: the heap stays committed until V8's own
  idle-time reducer runs (60 to 80 s after start here — at 60 s the runs split in two groups,
  122 MB and 165 MB, depending on whether it had run yet).
- **Lesson.** RSS after start-up is decided by how far the heap was allowed to grow, not by when
  it is collected. The lever is a cap given to node (see "Settings"), not a call in the code.

## Round 5 — the safety-net rescan asks its stats with callbacks: KEPT (small)

- **Hypothesis.** When nobody talks to the server, all it does is the 15 s rescan, and three
  quarters of a rescan is 573 `fs.promises.stat` calls. The same stats asked with `fs.stat`
  callbacks and one promise for the lot cost less (measured alone, 20 scans × 3: 16 – 25 ms of CPU
  per scan with `fs.promises`, 9 – 15 ms with callbacks; `statSync` would be 5 ms but blocks).
- **Change.** `lib/store/store.js`: `statAll(files)`, used by the start-up load and the rescan.
  Still asynchronous, still all at once, same answers (null for a vanished file).
- **Numbers.** Idle CPU over 60 s: 0.97 [0.90 – 0.98] % → 0.88 [0.82 – 0.90] % of one core. The
  ranges touch: a real but small gain. Nothing else moved (steady RSS 127.8 → 125.3 MB, inside
  the spread; latencies inside the spread).
- **Self-critique.** One tenth of one percent of a core. The rest of the idle cost is the listing
  itself and comparing 573 stats; going further means rescanning less often, which changes what
  the safety net guarantees — not done.
- **Lesson.** `fs.promises` is the comfortable API, not the cheap one: for hundreds of calls in a
  loop that runs forever, callbacks halve the bill.

## Soak — 10 minutes of reads, searches and writes: no leak, one finding

`--soak-s 600`: 10 557 operations (17.6 per second: 60% reads, 30% searches, 10% writes, edits
and deletes; a new client session every 50 operations), a forced GC before each 30 s reading.

- **Heap after GC** 56.8 → 61.3 MB, flat over the last minute. It is the levers' per-session
  state filling up to its cap of 200 sessions (reached at the end of the run), not a leak: with a
  new session every 8 operations (`--soak-session-ops 8`, 720 sessions in 330 s) the cap is
  reached after 90 s and the heap then gains 0.5 MB in 210 s (59.2 → 59.7 MB) — learned aliases
  (cap 2000), negative cache (cap 1000) and the soak's own notes growing. Every cache met has a
  bound. Production agrees: 97 MB of RSS after 32 hours.
- **RSS** 163.6 → 170.2 MB, following the heap.
- **Finding: the slowest answers.** Reads that take 4 ms took up to 0.8 s, searches up to 0.9 s.
  A CPU profile of one minute of soak shows the event loop held 15% of the time by two system
  calls, `rename` and `open`: the synchronous saves of three small state files
  (`negative-cache.json`, `learned-aliases.json`, `proxy-savings.json`), each rewritten 2 s after
  any change. On this volume, under load, creating and renaming a file takes 50 to 300 ms, and
  every request waits behind it. That is round 6.

## Round 6 — the three state files saved off the event loop: REVERTED (reads better, writes worse)

- **Hypothesis.** The synchronous saves hold the event loop 15% of the time under load (soak
  above). Saving with the asynchronous fs calls (same content, same 2 s delay, a flush that still
  writes before it returns and always has the last word) frees the loop for the requests.
- **Change.** A small `lib/state-file.js` (one save at a time, a flush that overrides a save
  still running) used by `learned-aliases`, `negative-cache` and the savings counters; 5 tests.
- **Numbers** (soak, three A/B of 3 runs each).
  - Reads: p99 86 [56 – 99] → 37 [19 – 54] ms, then 89 [55 – 92] → 39 [30 – 41] ms; slowest read
    316 [255 – 428] → 34 [30 – 35] ms on the quietest run. A clear gain.
  - Writes: p95 184 [120 – 202] → 382 [109 – 439] ms, then 108 [103 – 108] → 259 [105 – 271] ms
    with the saves queued one after the other; p50 28 → 34 ms. A clear loss, twice.
  - Searches: p95 33 [30 – 35] → 41 [34 – 47] ms. Slightly worse.
  - Idle CPU, RSS, start-up: unchanged once measured after V8's heap shrink (see below).
- **Why.** A note write is a chain of a dozen asynchronous fs calls, each one waiting for a free
  thread among libuv's four. Synchronous saves never took one of those threads; asynchronous
  ones do, next to the deferred fsyncs and the 573 stats of the rescan, and each takes 50 to
  300 ms on this disk. The cost did not disappear: it moved from whoever was being served to the
  writes. In real usage writes and edits are half of the calls (745 of 1468 in the eval set).
- **A trap met on the way.** The first A/B showed "idle CPU 0.5% → 2.8%" and "RSS 164 → 124 MB":
  neither was the change. V8's idle-time heap shrink (one collection of about 300 ms) happened
  to fall inside the 10 s idle window of one side and after it for the other. Idle and steady
  figures are only comparable when read after that shrink (idle window from 100 s on).
- **Lesson.** Moving blocking work to the thread pool only helps if the pool has room; here the
  pool is the scarcer resource. To retry only together with a larger pool
  (`UV_THREADPOOL_SIZE`), measured on writes first. The patch is kept outside the repository.

## Settings — what node is given matters more than the code (measured, no code change)

Two runs per setting on the final code, one setting after the other (load average 5 to 6, so
compare the memory figures, not the latencies; none of them got worse):

| setting | peak RSS at start-up (MB) | RSS at 100 s (MB) | CPU until the first answer (s) |
|---|---|---|---|
| default | 168.6 [166.0 – 168.6] | 128.8 [126.5 – 128.8] | 3.88 [3.42 – 3.88] |
| `--max-semi-space-size=2` | 143.2 [134.5 – 143.2] | 132.1 [123.7 – 132.1] | 3.35 [3.31 – 3.35] |
| `--max-semi-space-size=2 --max-old-space-size=96` | 135.1 [133.8 – 135.1] | 123.3 [121.4 – 123.3] | 3.89 [3.72 – 3.89] |

- A small young generation takes 25 to 30 MB off the start-up peak for free: indexing makes a
  lot of short-lived garbage, and by default V8 lets the young generation grow to 3 × 16 MB.
- A cap on the old generation takes a little more. 96 MB is twice what the server keeps today
  (46 MB for 573 notes, about 80 KB per note): past it node exits with "heap out of memory" and
  the container restarts, so the cap must follow the size of the memory (128 MB from about
  900 notes on).
- Steady RSS does not move: it is the 60 MB heap plus what any node process weighs.
- Not measured (the study was cut short): `UV_THREADPOOL_SIZE=8` (the lead of round 6) and
  `NODE_COMPILE_CACHE` (loading the modules is 1 s of the start-up, a third of it compiling).

## Where the loop ends

Six rounds, three kept. Against the starting point: the event loop's longest stall at start-up
went from 3.2 s to about 1.1 s, the start-up scan of the structure worker costs a third less CPU,
idle CPU is a tenth lower. Memory did not move through the code: the heap is what the notes and
the search tables need, and the start-up peak is V8's own slack — a matter of flags. The
container's 512 MB limit was reached in production because of the `claude -p` child processes of
the maintenance workers, not because of the server (151 MB at most).

Left for a next loop, in the order the profiles suggest: `buildIndex` and `audit()` cut in
pieces (the two blocks of 0.5 to 1 s that remain at start-up), then the time slices of round 3;
the state files off the event loop together with a larger thread pool (round 6); the note text
kept in two-byte strings (11 MB) and the per-note term maps (8 MB) if the heap itself must go
down — both change the search's hot path.
