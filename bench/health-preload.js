"use strict";
/**
 * bench/health.js loads this file into the server process (node --require). It adds no timer of
 * its own once the event-loop histogram is off, so idle CPU figures stay the server's own.
 *
 * SIGUSR2 → one JSON line appended to $MEMGLOW_HEALTH_SNAP: process.memoryUsage(), the
 * event-loop delay seen since the previous snapshot (monitorEventLoopDelay, ms), CPU used. Then
 * the histogram is reset and switched on or off: on at start, off after the 1st snapshot (idle
 * window), on again after the 2nd (load / soak). With MEMGLOW_HEALTH_GC=1 (the soak, with --expose-gc) a full GC runs first, so the
 * heap figure is what is really retained.
 */
const fs = require("fs");
const { monitorEventLoopDelay } = require("perf_hooks");
const file = process.env.MEMGLOW_HEALTH_SNAP;
if (file) {
  const h = monitorEventLoopDelay({ resolution: 10 });
  let on = true, n = 0;
  h.enable();
  process.on("SIGUSR2", () => {
    const lag = on && h.count ? { p50: h.percentile(50) / 1e6 - 10, p99: h.percentile(99) / 1e6 - 10, max: h.max / 1e6 - 10, count: h.count } : null;
    let gcMs = null;
    if (process.env.MEMGLOW_HEALTH_GC === "1" && typeof global.gc === "function") { const t = process.hrtime.bigint(); global.gc(); gcMs = Number(process.hrtime.bigint() - t) / 1e6; }
    const m = process.memoryUsage();
    const cpu = process.cpuUsage();
    const line = { n: ++n, t: Date.now(), upS: process.uptime(), rss: m.rss, heapTotal: m.heapTotal, heapUsed: m.heapUsed, external: m.external, arrayBuffers: m.arrayBuffers, cpuS: (cpu.user + cpu.system) / 1e6, lag, gcMs };
    try { fs.appendFileSync(file, JSON.stringify(line) + "\n"); } catch { /* the bench reports the gap */ }
    h.reset();
    if (n === 1) { h.disable(); on = false; } else if (!on) { h.enable(); on = true; }
  });
}
