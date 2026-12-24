# Performance audit, 0.7.12 (audit only, no product change)

## How it was measured

- A copy of a real memory (489 notes, 3.4 MB of text), local instances on 127.0.0.1, Node 22, 2 cores.
- Server flags and lever variables as in the production deploy script, `--fsync-mode deferred`.
- **The machine was busy throughout: load 8 to 18 on 2 cores.** Wall times are upper bounds and vary
  by a factor of 2 between runs. CPU ms (from `/proc`, averaged over a batch) is the figure to compare.
- Scripts and raw outputs are kept outside the repository (private).

## Numbers

### Server start and memory

| measure | value (median) | runs, load |
|---|---|---|
| cold start (no words file): `/healthz` / first search answer | 4.6 s / 19 s (8 to 33) | 5, 15-18 |
| warm start (words file): `/healthz` / first search answer | 2.3 s / 13 s (11 to 22) | 5, 11 |
| CPU to first answer, cold / warm | 2.9 s / 2.4 s | 5 + 5 |
| RSS / heap after GC, at rest | 115 MB / 44 MB | 2 |
| RSS peak over 200 mixed calls / heap after GC | 178 to 201 MB / 53 MB (RSS back to ~122 after idle) | 2 |
| idle CPU | 0.6 % of one core | 1 |

The first-answer wall times are load: on a quiet machine an earlier round measured about 2.5 s of
work. Limit is 768 MB, so memory is not a concern.

### Server calls (60 quiet and 20 after-edit calls per tool per run, 2 runs, load ~10; ms)

| tool | quiet p50 | quiet p95 | CPU/call | right after an edit, p50 |
|---|---|---|---|---|
| search_notes | 18 to 36 | 34 to 60 | 7 to 9 | 18 to 23 |
| read_note | 6 to 15 | 15 to 35 | 3 | 5 |
| edit_note | 67 to 150 (noise) | 400 to 620 (noise) | 30 to 32 | 67 to 96 |
| build_context | 11 to 20 | 28 to 36 | 4 to 5 | 14 to 18 |
| recent_activity | 10 to 12 | 25 to 32 | 3 to 4 | 6 |
| memory_core | 7 to 14 | 33 to 34 | 5 to 6 | 115 to 133 (CPU 46 to 50) |

Event loop: longest pause in a quiet batch 18 to 270 ms, during 200 mixed calls p99 200 to 300 ms,
max ~620 ms. At this load that is mostly scheduling noise. CPU of one `edit_note`: 37 ms with
`--levers`, 22 ms without (3 x 30 edits, twice each).

### Limited tokens (`memory-server/scoped.js`)

| measure | 1 scope | 3 scopes |
|---|---|---|
| extra heap | +15 MB | +34 MB (15 + 15 + 4) |
| RSS with every scope warm | 136 MB | 153 MB |
| first call of a scope: CPU / event loop blocked | 1.4 s / 5 s | 0.45 to 1.2 s / 2 to 8 s |
| limited call right after an edit: CPU | **540 ms** | **480 to 510 ms, per scope** |
| same, wall p50 / p95 | 2.2 / 2.8 s | 2.0 / 5.4 s |
| general `read_note` sent 3 ms after such a call, p50 | **2.1 s** (alone: 7 ms) | 1.6 s (alone: 5 ms) |

In process: after one edit the general index takes 7 ms CPU, a scoped view's `notes()` **594 ms**.
Nearly all of it is `maskText` run again over every visible note (the word regex alone: 390 ms).
It is synchronous, so **it is not fine for the general token's users**: every limited call that
follows any write stalls them.

### Viewer (`server.js`)

| measure | value |
|---|---|
| start: listening / CPU / RSS (3 runs, load ~9.5) | 3.6 s (3.3 to 7.1) / 1.2 s / 112 MB; peak 141 MB of 512 |
| first page load: requests / gzipped / raw / server CPU | 27 / 711 KB / 2.4 MB / 1.2 s (the 3D bundle is 372 KB of it) |
| `/api/graph`: raw / gzipped / CPU / p50 | 254 KB / 51 KB / 22 ms / 174 ms (load 12) |
| `/api/cost` / `/api/titles` / one note: CPU | 66 ms / 5 ms / 4 ms |
| idle CPU, no client / one open live stream (45 s each) | 0.4 % / 1.6 % of one core |

The production health check calls `/api/graph` without the password, so it costs nothing.

### Tokens (bytes / 4; 25 calls per tool)

| answer | median | max |
|---|---|---|
| `tools/list` (11 tools) / server instructions | 2132 / 531 | |
| `memory_core` | 231 | |
| `search_notes` | 528 | 592 |
| `read_note` | 1390 | 4917 |
| `edit_note` | 37 | 96 |
| `recent_activity` | 228 | 254 |
| `build_context` | 1416 (mean of 60: 2657) | 6810 |

## Improvements, by gain for the effort

1. **Re-mask only what changed** (`memory-server/scoped.js`, 3 lines). `store.lookup().byTitle` keeps
   its identity when an edit changes no name, title or permalink, and then neither the hidden names
   nor link resolution can differ. So: `if (same && c && c.from === n) return c.note;` before calling
   `maskText`. Prototyped on a copy: `notes()` after an edit **594 → 4 ms CPU**, output identical over
   5 edits (482 notes); in the server, limited call after edit **541 → 41 ms CPU** (1 run).
   Verify: after edit, add, rename, delete and retitle (of a hidden and of a visible note), the
   long-lived view equals a freshly built one.
2. **Cheaper word pass in `maskText`** (same file). Only names with `-` or `_` can be hidden, so first
   take chunks with a plain class (`/[^\s()\[\]{}"'`,:;!?<>|*#=+]+/g`) and run `WORD` only on chunks
   holding one. Whole corpus: **572 → 324 ms CPU**, same output on all 489 notes. Helps the first call
   and every add or rename, which item 1 does not cover. Verify: compare both on fixtures with
   punctuation around names (`«x-y»`, `—x_y…`, `a/x-y.md`).
3. **Build a scope without holding the event loop** (`scoped.js`). The first call of a scope, and the
   first after a note is added or renamed, is one synchronous block of 0.45 to 1.4 s CPU. Mask in
   `setImmediate` chunks, as `warmAsync` does (`scopes.handleAny` may already return a promise).
   Verify: general `read_note` sent beside a first limited call stays under 100 ms on a quiet machine.
4. **`build_context` says observations twice** (`memory-server/tools.js`, `contextMarkdown`). The
   lean Markdown prints the whole body, then its `- [category]` lines again under `### Observations`:
   **18 % of the tokens** over 60 calls (21 of them had the section). Drop it when the body is shown;
   JSON output unchanged. Verify: every dropped line is in the body; `bench/core-perf.js`.
5. **Lever bookkeeping after a write** (`memory-server/store-memory.js` `data()`,
   `lib/levers/note-index.js`). A profile shows both rebuilding the whole graph after each edit, about
   9 of the ~15 ms CPU that levers add (path sort included). Reuse the order and maps when only a body
   changed. Verify: same `graph()` output, `edit_note` CPU over 3 x 30 edits.
6. **Viewer polling, configuration only**: `MEMGLOW_POLL_MS=5000` instead of 2000 should remove most
   of the extra 1.2 % of a core while a page is open (estimate, not measured); live view up to 5 s late.
7. **Gzip the page itself** (`server.js`, route `/`): 33 KB sent raw while every asset is compressed.
   Small gain, small change. Verify: `Content-Encoding` with `Accept-Encoding: gzip`.

## Already good enough (leave alone)

- Search, read, `recent_activity`, `build_context` latency and CPU for the general token.
- Server and viewer memory, idle CPU, `/healthz`.
- Start-up CPU (2.4 s warm): earlier rounds (engine 5.5, 5.6) already mapped it.
- `tools/list`, `memory_core`, `edit_note` and search answers. Excerpts that are only a breadcrumb:
  2 % of hits. The `main/memory/` prefix is ~29 tokens of a 528-token search: not worth a format change.
- `/api/graph` at 51 KB gzipped, computed per request.

## Not covered

No browser measure (rendering, frame rate), no run on a quiet machine, no run at the real container
memory limits, live stream measured with one client only.
