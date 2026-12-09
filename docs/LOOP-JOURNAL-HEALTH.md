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

What the profiles said before any change (`--cpu-prof`, `--heap-prof`, a heap snapshot, and a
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
