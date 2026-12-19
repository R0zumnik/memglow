/*! memglow — MIT License */
/* The "alive" layer of the viewer (area: live — docs/DESIGN-DIRECTION.md). It owns the dock's
   "Last 24 hours" block and the pulse line of the top bar, and nothing of the stage: it listens to
   the bus (public/core.js) and asks memglow.stage to open a note.
   Foundation version: the list of what changed, the sentence, the brand dot's beat. */

// English fallback (same keys as public/i18n/en.json — checked by test/shell.test.js).
var EN_LIVE = {
  "shell.today": "Last 24 hours",
  "shell.todayCount": { one: "{n} note changed", other: "{n} notes changed" },
  "shell.todayNone": "Nothing changed. The memory is at rest.",
  "shell.pulseCalm": "At rest",
  "shell.pulseLast": "last change {when}",
  "shell.pulseRead": "{who} is reading {note}",
  "shell.pulseSearch": "{who} is searching",
  "shell.pulseWrite": "{who} is writing {note}",
  "shell.someone": "An assistant",
  "shell.justNow": "just now",
  "cost.moreCount": "+ {n} more.",
  "common.minutesAgo": { one: "{n} minute ago", other: "{n} minutes ago" },
  "common.hoursAgo": { one: "{n} hour ago", other: "{n} hours ago" },
  "common.daysAgo": { one: "{n} day ago", other: "{n} days ago" }
};

var LIVE_WINDOW_MS = 24 * 3600 * 1000;
var LIVE_SHOWN = 8;        // rows of "Last 24 hours" before "+ n more"
var LIVE_PULSE_MS = 6000;  // how long the top bar says what an assistant is doing

/** The notes changed within the window, newest first (the index and notes without a date are left out). */
function liveChanged(nodes, now, windowMs) {
  return (nodes || []).filter(function (n) {
    return n && typeof n.mtime === "number" && n.theme !== "index" && now - n.mtime >= 0 && now - n.mtime < windowMs;
  }).sort(function (a, b) { return b.mtime - a.mtime; });
}

/** The newest change of all, whatever its age (the resting sentence). */
function liveLatest(nodes) {
  var best = null;
  (nodes || []).forEach(function (n) { if (n && typeof n.mtime === "number" && (!best || n.mtime > best.mtime)) best = n; });
  return best;
}

/** Which sentence the pulse line says for an activity event: { key, params }. */
function livePulseOf(evt, someone) {
  var who = evt && evt.who ? evt.who : someone;
  var key = evt && evt.type === "write" ? "shell.pulseWrite" : evt && evt.type === "search" ? "shell.pulseSearch" : "shell.pulseRead";
  return { key: key, params: { who: who, note: evt && evt.label ? evt.label : "" } };
}

if (typeof module !== "undefined" && module.exports) module.exports = { EN_LIVE: EN_LIVE, liveChanged: liveChanged, liveLatest: liveLatest, livePulseOf: livePulseOf, LIVE_SHOWN: LIVE_SHOWN };

(function () {
  "use strict";
  if (typeof window === "undefined" || !window.memglow) return;
  var mg = window.memglow;
  var sum = document.getElementById("mg-today-sum"), list = document.getElementById("mg-today-list");
  var pulse = document.getElementById("mg-pulse"), dot = document.querySelector(".mg-brand__dot");
  var open = false, pulseTimer = null, ready = false;
  function T(key, params) { return mg.t(key, params, EN_LIVE); }
  function ago(ms) { var a = mg.ago(ms, Date.now()); return T(a.key, a.n === undefined ? undefined : { n: a.n }); }

  function row(n) {
    var li = document.createElement("li"), b = document.createElement("button");
    b.type = "button";
    b.className = "mg-today__row th--" + String(n.theme || "other").replace(/[^A-Za-z0-9_-]/g, "");
    var d = document.createElement("i"); d.className = "mg-today__dot"; d.setAttribute("aria-hidden", "true");
    var name = document.createElement("span"); name.className = "mg-today__name"; name.textContent = n.label || n.id;
    var when = document.createElement("span"); when.className = "mg-today__when"; when.textContent = ago(n.mtime);
    b.appendChild(d); b.appendChild(name); b.appendChild(when);
    b.addEventListener("click", function () { if (mg.stage) mg.stage.open(n.id, true); });
    li.appendChild(b);
    return li;
  }

  function renderToday(animate) {
    if (!sum || !list || !mg.stage) return;
    var changed = liveChanged(mg.stage.nodes(), Date.now(), LIVE_WINDOW_MS);
    sum.removeAttribute("data-i18n"); // from here the sentence is written by this file
    sum.textContent = changed.length ? T("shell.todayCount", { n: changed.length }) : T("shell.todayNone");
    list.textContent = "";
    changed.slice(0, open ? changed.length : LIVE_SHOWN).forEach(function (n) { list.appendChild(row(n)); });
    if (!open && changed.length > LIVE_SHOWN) {
      var li = document.createElement("li"), more = document.createElement("button");
      more.type = "button"; more.className = "mg-today__more";
      more.textContent = T("cost.moreCount", { n: changed.length - LIVE_SHOWN });
      more.addEventListener("click", function () {
        open = true; renderToday(false);
        var next = list.children[LIVE_SHOWN]; next = next && next.querySelector("button");
        if (next) next.focus();
      });
      li.appendChild(more); list.appendChild(li);
    }
    if (animate) mg.motion.stagger(list, "mg-enter");
  }

  function rest() {
    if (!pulse || !mg.stage) return;
    var n = liveLatest(mg.stage.nodes());
    pulse.textContent = T("shell.pulseCalm") + (n ? " · " + T("shell.pulseLast", { when: ago(n.mtime) }) : "");
    pulse.classList.remove("mg-pulse--live");
  }

  /** Back to the resting sentence — never over what an assistant is doing right now. */
  function settle() { if (!pulse || !pulse.classList.contains("mg-pulse--live")) rest(); }

  mg.on("graph:ready", function () {
    var first = !ready; ready = true;
    renderToday(first); settle();
  }, true);
  mg.on("change", function (d) {
    // A note changed on disk: its date is now (the stage keeps the node, the server keeps the file's own date).
    if (d && d.node && d.type !== "removed") d.node.mtime = Date.now();
    renderToday(false);
  });
  mg.on("activity", function (evt) {
    if (!evt || evt.past || !pulse) return;
    var p = livePulseOf(evt, T("shell.someone"));
    pulse.textContent = T(p.key, p.params);
    pulse.className = "mg-pulse mg-pulse--live mg-pulse--" + (evt.type === "write" || evt.type === "search" ? evt.type : "read");
    mg.motion.play(pulse, "mg-enter");
    mg.motion.play(dot, "mg-beat");
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(rest, LIVE_PULSE_MS);
  });
  document.addEventListener("memglow:language", function () { if (ready) { renderToday(false); settle(); } });
  // The words age by themselves: "2 minutes ago" is redrawn every minute, nothing else moves.
  setInterval(function () { if (ready && !document.hidden) { renderToday(false); settle(); } }, 60000);
})();
