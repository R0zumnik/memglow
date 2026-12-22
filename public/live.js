/*! memglow — MIT License */
/* The "alive" layer of the viewer (area: live — docs/DESIGN-DIRECTION.md). It owns the dock's
   "Last 24 hours" block (the day's story: a sentence, a ribbon, the rows), the pulse line of the
   top bar and the live layer over the scene (#mg-live: one toast naming what an assistant does).
   It owns nothing of the stage: it listens to the bus (public/core.js) and asks memglow.stage to
   open a note — which is also what aims the camera at its bubble.
   At rest nothing here moves: every movement is one short answer to one event. */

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
  "live.sinceTitle": "Since your last visit",
  "live.sinceCount": "{n} since your last visit",
  "live.earlier": "Earlier",
  "live.now": "now",
  "live.toastRead": "{who} is reading",
  "live.toastWrite": "{who} is writing",
  "live.andMore": "{note} and {n} more",
  "live.restHint": "Reads, searches and writes show here as they happen.",
  "home.moved": { one: "{n} note changed", other: "{n} notes changed" },
  "home.movedMost": "Almost everything changed: {n} notes",
  "home.wrote": "{who} wrote {note}",
  "home.latest": "latest: {note}",
  "home.min": "{n} min",
  "home.hour": "{n} h",
  "home.day": "{n} d",
  "cost.moreCount": "+ {n} more.",
  "common.minutesAgo": { one: "{n} minute ago", other: "{n} minutes ago" },
  "common.hoursAgo": { one: "{n} hour ago", other: "{n} hours ago" },
  "common.daysAgo": { one: "{n} day ago", other: "{n} days ago" }
};

var LIVE_DAY_MS = 24 * 3600 * 1000;
var LIVE_WINDOW_MAX_MS = 14 * LIVE_DAY_MS; // "since your last visit" never reaches further back
var LIVE_SITTING_MS = 30 * 60 * 1000;      // away for less than this: the same visit goes on
var LIVE_SHOWN = 8;        // rows of the day's story before "+ n more"
var LIVE_PULSE_MS = 6000;  // how long the bar and the toast say what an assistant is doing
var LIVE_SAY_MS = 700;     // a burst of events says one thing at a time, this far apart
var LIVE_ONCE_MS = 4000;   // a reported write and its file's own change are one event: one flash
var LIVE_AUTHOR_MS = 10 * 60 * 1000; // a write reported this close to the file's date signs the change
var LIVE_SLOTS = 96;       // columns of the ribbon (a quarter of an hour each over a day)
var LIVE_STACK = 4;        // marks piled in one column before it is full
var LIVE_PRESENT_MS = 15 * 60 * 1000; // an assistant heard this recently is "here"
var LIVE_ACTIVE_MS = 2 * 60 * 1000;   // … and one heard this recently is at work
var LIVE_PRESENT_MAX = 4;
var LIVE_MOST = 30;        // this many changes, and half of the memory: "almost everything", not a list
// The phone layout: same query as COMPACT_QUERY (public/app.js) and PHONE_QUERY (public/phone.js).
var LIVE_PHONE_QUERY = "(max-width: 640px), (max-height: 500px) and (orientation: landscape)";

/** An age in a few characters, for the bar's pill and the rows: { key, n } ("23 min", "3 h", "2 d";
    n absent under a minute: "just now"). */
function liveShortAge(ms) {
  var m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return { key: "shell.justNow" };
  if (m < 60) return { key: "home.min", n: m };
  if (m < 1440) return { key: "home.hour", n: Math.floor(m / 60) };
  return { key: "home.day", n: Math.floor(m / 1440) };
}

/** The day in one sentence, not a count. changed = the notes changed in the period, newest first;
    total = how many notes the memory has; who = the assistant that signed the newest change ("" if none).
    → { head: { key, n }, tail: { key } | null, note: the newest note or null, who }
    Nothing: the resting sentence. A few: "3 notes changed · Claude Code wrote The family" (or
    "· latest: The family"; one note alone is simply named). Half of the memory at once (a
    re-import, a sync): said as such, without pretending one note matters more than the others. */
function liveDaySentence(changed, total, who) {
  var n = changed ? changed.length : 0;
  if (!n) return { head: { key: "shell.todayNone" }, tail: null, note: null, who: "" };
  if (n >= LIVE_MOST && total > 0 && n * 2 >= total) return { head: { key: "home.movedMost", n: n }, tail: null, note: null, who: "" };
  return { head: { key: "home.moved", n: n }, tail: who ? { key: "home.wrote" } : n > 1 ? { key: "home.latest" } : { key: "" }, note: changed[0], who: who || "" };
}

/** Rows that follow each other with the same age say it once: ["3 h", "3 h", "5 h"] → ["3 h", "", "5 h"]. */
function liveOnce(texts) {
  var prev = null;
  return (texts || []).map(function (t) { var same = t !== null && t === prev; prev = t; return same ? "" : t; });
}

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

/** Which sentence the pulse line says for an activity event: { key, params } (more = the other notes of the event). */
function livePulseOf(evt, someone, more) {
  var who = evt && evt.who ? evt.who : someone;
  var key = evt && evt.type === "write" ? "shell.pulseWrite" : evt && evt.type === "search" ? "shell.pulseSearch" : "shell.pulseRead";
  var p = { key: key, params: { who: who, note: evt && evt.label ? evt.label : "" } };
  if (more > 0 && key !== "shell.pulseSearch") p.more = more;
  return p;
}

/** The visit marker. `stored` = { seen, since } kept locally (or null); a page opened again within the
    same sitting keeps its marker, a return after a real absence moves it to when one left. */
function liveVisit(stored, now, sittingMs) {
  var seen = stored && typeof stored.seen === "number" && stored.seen <= now ? stored.seen : null;
  var since = stored && typeof stored.since === "number" && stored.since <= now ? stored.since : null;
  if (seen !== null && now - seen > sittingMs) since = seen;
  return { seen: now, since: since };
}

/** The period the dock tells: the last 24 hours, or everything since the last visit when that is
    older (14 days at most). { windowMs, sinceMode, marker } — marker = the visit inside a 24-hour story. */
function livePeriod(since, now) {
  if (typeof since === "number" && now - since > LIVE_DAY_MS) return { windowMs: Math.min(now - since, LIVE_WINDOW_MAX_MS), sinceMode: true, marker: null };
  return { windowMs: LIVE_DAY_MS, sinceMode: false, marker: typeof since === "number" ? since : null };
}

/** The ribbon's marks: one per change, in `slots` columns, piled `stack` high at most (the newest first,
    so a full column keeps its latest). → [{ id, theme, slot, level }] */
function liveRibbon(changed, now, windowMs, slots, stack) {
  var filled = {}, marks = [];
  (changed || []).forEach(function (n) {
    var slot = Math.min(slots - 1, Math.max(0, Math.floor((1 - (now - n.mtime) / windowMs) * slots)));
    var level = filled[slot] || 0;
    if (level >= stack) return;
    filled[slot] = level + 1;
    marks.push({ id: n.id, theme: n.theme, slot: slot, level: level });
  });
  return marks;
}

/** Who signed a change: the assistant whose write was reported close to the note's date, else "". */
function liveAuthor(writes, n, nearMs) {
  var w = writes && n ? writes[n.id] : null;
  return w && w.who && typeof n.mtime === "number" && Math.abs(n.mtime - w.t) <= nearMs ? w.who : "";
}

/** What the dock lists, in order: rows, under a heading when some are new since the visit (and a
    second one before the rest). → [{ key, kind: "head" | "row" | "more", … }] */
function liveStory(changed, marker, shown) {
  var rows = changed.slice(0, shown), items = [];
  var fresh = marker === null ? 0 : rows.filter(function (n) { return n.mtime > marker; }).length;
  rows.forEach(function (n, i) {
    if (fresh > 0 && i === 0) items.push({ key: "h:new", kind: "head", label: "live.sinceTitle" });
    if (fresh > 0 && i === fresh) items.push({ key: "h:earlier", kind: "head", label: "live.earlier" });
    items.push({ key: "n:" + n.id, kind: "row", node: n, fresh: marker !== null && n.mtime > marker });
  });
  if (changed.length > rows.length) items.push({ key: "more", kind: "more", n: changed.length - rows.length });
  return items;
}

/** One flash per event: the ids of `ids` not flashed within `onceMs` (and `last` remembers them). → { id: true } or null */
function liveFlash(last, ids, now, onceMs) {
  var flash = null;
  (ids || []).forEach(function (id) {
    if (typeof last[id] === "number" && now - last[id] >= 0 && now - last[id] < onceMs) return;
    last[id] = now; (flash = flash || {})[id] = true;
  });
  return flash;
}

/** Who is here: the assistants heard within the window, the latest first. `heard` = { name: { who, type, t } }. */
function livePresence(heard, now, windowMs, max) {
  return Object.keys(heard || {}).map(function (k) { return heard[k]; }).filter(function (h) {
    return h && typeof h.t === "number" && now - h.t >= 0 && now - h.t < windowMs;
  }).sort(function (a, b) { return b.t - a.t; }).slice(0, max);
}

/** A burst says one thing at a time: is `next` allowed to replace what is shown? A write that is
    still on screen is not pushed out by a read or a search. */
function liveMaySay(shown, next, now, holdMs) {
  if (!shown || !next) return !!next;
  if (shown.type === "write" && next.type !== "write" && now - shown.at < holdMs) return false;
  return true;
}

if (typeof module !== "undefined" && module.exports) module.exports = {
  EN_LIVE: EN_LIVE, liveChanged: liveChanged, liveLatest: liveLatest, livePulseOf: livePulseOf, liveVisit: liveVisit, livePeriod: livePeriod,
  liveRibbon: liveRibbon, liveAuthor: liveAuthor, liveStory: liveStory, livePresence: livePresence, liveFlash: liveFlash, liveMaySay: liveMaySay,
  liveShortAge: liveShortAge, liveDaySentence: liveDaySentence, liveOnce: liveOnce, LIVE_PHONE_QUERY: LIVE_PHONE_QUERY, LIVE_MOST: LIVE_MOST,
  LIVE_SHOWN: LIVE_SHOWN, LIVE_DAY_MS: LIVE_DAY_MS, LIVE_SITTING_MS: LIVE_SITTING_MS, LIVE_PULSE_MS: LIVE_PULSE_MS, LIVE_SLOTS: LIVE_SLOTS, LIVE_STACK: LIVE_STACK, LIVE_PRESENT_MS: LIVE_PRESENT_MS
};

(function () {
  "use strict";
  if (typeof window === "undefined" || !window.memglow) return;
  var mg = window.memglow;
  var today = document.getElementById("mg-today"), title = document.getElementById("mg-today-title");
  var sum = document.getElementById("mg-today-sum"), list = document.getElementById("mg-today-list");
  var pulse = document.getElementById("mg-pulse"), dot = document.querySelector(".mg-brand__dot");
  var layer = document.getElementById("mg-live");
  var VISIT_KEY = "memglow.live.visit";
  var open = false, ready = false;
  var writes = {};   // note id → { who, t, diff }: the last write an assistant reported for it
  var flashed = {};  // note id → when its row last flashed
  var heard = {};    // assistant's name → { who, type, t }: the last thing each one did
  var items = {};    // key → <li> of the story (rows are kept, moved and updated, never rebuilt)
  var visit = { seen: Date.now(), since: null }, hiddenAt = 0;

  function T(key, params) { return mg.t(key, params, EN_LIVE); }
  function ago(ms) { var a = mg.ago(ms, Date.now()); return T(a.key, a.n === undefined ? undefined : { n: a.n }); }
  function shortAgo(ms) { var a = liveShortAge(Date.now() - ms); return T(a.key, a.n === undefined ? undefined : { n: a.n }); }
  var phoneMq = window.matchMedia ? window.matchMedia(LIVE_PHONE_QUERY) : null;
  function phone() { return !!(phoneMq && phoneMq.matches); }
  // The movements of one event start together, after everything it wrote: one layout, not one per movement.
  var plays = [];
  function play(node, cls) {
    if (!node) return;
    if (!plays.length) Promise.resolve().then(function () { var q = plays; plays = []; q.forEach(function (x) { mg.motion.play(x[0], x[1]); }); });
    plays.push([node, cls]);
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function th(theme) { return "th--" + String(theme || "other").replace(/[^A-Za-z0-9_-]/g, ""); }
  function themeName(n) {
    try { var id = mg.stage.themeOf(n); return id && id !== "other" ? mg.stage.themeName(id) || "" : ""; } catch (e) { return ""; }
  }

  // ---- The visit marker: what is new since one last looked (kept on this device only) ----
  function readVisit() { try { return JSON.parse(localStorage.getItem(VISIT_KEY) || "null"); } catch (e) { return null; } }
  function saveVisit() { visit.seen = Date.now(); try { localStorage.setItem(VISIT_KEY, JSON.stringify(visit)); } catch (e) { /* this visit only */ } }
  visit = liveVisit(readVisit(), Date.now(), LIVE_SITTING_MS);
  saveVisit();
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { hiddenAt = Date.now(); saveVisit(); return; }
    // Back on the tab after a real absence: what changed meanwhile is what is new.
    if (hiddenAt && Date.now() - hiddenAt > LIVE_SITTING_MS) visit.since = hiddenAt;
    hiddenAt = 0; saveVisit();
    if (ready) { renderToday(null); settle(); }
  });
  window.addEventListener("pagehide", saveVisit);

  // ---- The day's story: a sentence, the ribbon, the rows ----
  var ribbon = null, track = null, scaleFrom = null, scaleTo = null, hint = null, count = null, present = null, pills = {};
  function build() {
    if (ribbon || !today || !sum || !list) return;
    ribbon = el("div", "mg-ribbon"); ribbon.setAttribute("role", "img");
    track = el("div", "mg-ribbon__track");
    var scale = el("div", "mg-ribbon__scale"); scale.setAttribute("aria-hidden", "true");
    scaleFrom = el("span"); scaleTo = el("span");
    scale.appendChild(scaleFrom); scale.appendChild(scaleTo);
    ribbon.appendChild(track); ribbon.appendChild(scale);
    today.insertBefore(ribbon, list);
    present = el("ul", "mg-present"); present.hidden = true;
    today.insertBefore(present, list);
    hint = el("p", "mg-today__hint"); hint.hidden = true;
    today.appendChild(hint);
    sum.removeAttribute("data-i18n");   // from here these two sentences are written by this file
    if (title) title.removeAttribute("data-i18n");
  }

  /** The sentence of the day (liveDaySentence): the figure counts up, the newest note is named in
      its group's colour, the words around them are the language's own. */
  function renderSum(changed, total) {
    var newest = changed[0] || null;
    var d = liveDaySentence(changed, total, newest ? liveAuthor(writes, newest, LIVE_AUTHOR_MS) : "");
    var n = changed.length, head = T(d.head.key, d.head.n === undefined ? undefined : { n: d.head.n });
    var NOTE = "\uE000", name = d.note ? d.note.label || d.note.id : "";
    var tail = !d.tail ? "" : d.tail.key ? T(d.tail.key, { who: d.who, note: NOTE }) : NOTE;
    var at = n ? head.indexOf(String(n)) : -1;
    var shape = head.replace(String(n), "#") + "|" + tail + "|" + name + "|" + (d.note ? d.note.theme : "");
    document.body.classList.toggle("mg-day-quiet", !d.note);
    if (sum.getAttribute("data-shape") !== shape || (at >= 0 && (!count || !count.isConnected))) {
      var from = count ? count.getAttribute("data-n") : null;
      sum.textContent = "";
      count = null;
      if (at < 0) sum.appendChild(document.createTextNode(head));
      else {
        count = el("b", "mg-today__n"); if (from) count.setAttribute("data-n", from);
        sum.appendChild(document.createTextNode(head.slice(0, at)));
        sum.appendChild(count);
        sum.appendChild(document.createTextNode(head.slice(at + String(n).length)));
      }
      if (tail) {
        var cut = tail.indexOf(NOTE);
        sum.appendChild(document.createTextNode(" · " + tail.slice(0, cut)));
        sum.appendChild(el("span", "mg-today__note " + th(d.note.theme), name));
        sum.appendChild(document.createTextNode(tail.slice(cut + 1)));
      }
      sum.setAttribute("data-shape", shape);
    }
    if (count) mg.motion.countTo(count, n);
  }

  function renderRibbon(changed, now, period, flash) {
    var marks = liveRibbon(changed, now, period.windowMs, LIVE_SLOTS, LIVE_STACK), frag = document.createDocumentFragment();
    if (period.marker !== null && changed.length) {
      var zone = el("i", "mg-ribbon__new");
      zone.style.left = (Math.max(0, 1 - (now - period.marker) / period.windowMs) * 100).toFixed(2) + "%";
      frag.appendChild(zone);
    }
    marks.forEach(function (m) {
      var i = el("i", "mg-ribbon__tick " + th(m.theme));
      i.style.left = (m.slot / LIVE_SLOTS * 100).toFixed(3) + "%";
      i.style.setProperty("--live-lv", String(m.level));
      if (flash && flash[m.id] && !mg.motion.reduced()) i.classList.add("mg-ribbon__tick--in");
      frag.appendChild(i);
    });
    track.textContent = ""; track.appendChild(frag);
    scaleFrom.textContent = ago(now - period.windowMs);
    scaleTo.textContent = T("live.now");
    ribbon.setAttribute("aria-label", sum.textContent);
    ribbon.classList.toggle("mg-ribbon--still", !changed.length);
  }

  /** Who is here: one pill per assistant heard in the last quarter of an hour, in the colour of its last act. */
  function renderPresent(beat) {
    if (!present) return;
    var now = Date.now(), here = livePresence(heard, now, LIVE_PRESENT_MS, LIVE_PRESENT_MAX);
    var same = here.length === present.children.length && here.every(function (h, i) { return pills[h.who || ""] === present.children[i]; });
    // A pill that comes or goes moves the rows under it: they glide, they do not jump.
    if (same) fillPresent(here, beat, now); else mg.motion.flip(list.children, function () { fillPresent(here, beat, now); });
  }
  function fillPresent(here, beat, now) {
    var next = {};
    here.forEach(function (h, i) {
      var key = h.who || "", li = pills[key], born = !li;
      if (born) {
        li = el("li", "mg-present__pill");
        var d = el("i", "mg-present__dot"); d.setAttribute("aria-hidden", "true");
        li.appendChild(d); li.appendChild(el("span", "mg-present__who"));
      }
      // At work (heard in the last two minutes) or simply around: full ink or quiet ink, never a number.
      li.className = "mg-present__pill mg-present__pill--" + (h.type === "write" || h.type === "search" ? h.type : "read") + (now - h.t < LIVE_ACTIVE_MS ? "" : " mg-present__pill--idle");
      var name = h.who || T("shell.someone"), when = name + " · " + ago(h.t);
      if (li.children[1].textContent !== name) li.children[1].textContent = name;
      if (li.title !== when) { li.title = when; li.setAttribute("aria-label", when); }
      if (present.children[i] !== li) present.insertBefore(li, present.children[i] || null);
      if (born) play(li, "mg-enter");
      if (beat === key) play(li.firstChild, "mg-toast-ping");
      next[key] = li;
    });
    Object.keys(pills).forEach(function (k) { if (!next[k]) pills[k].remove(); });
    pills = next;
    present.hidden = !here.length;
  }

  function fillRow(li, it) {
    var n = it.node, b = li.firstChild, who = liveAuthor(writes, n, LIVE_AUTHOR_MS), where = themeName(n);
    b.className = "mg-today__row " + th(n.theme);
    b._id = n.id;
    var name = n.label || n.id, when = it.when;
    if (b._name.textContent !== name) b._name.textContent = name;
    if (b._where.textContent !== where) b._where.textContent = where;
    if (b._who.textContent !== who) b._who.textContent = who;
    b._where.hidden = !where; b._who.hidden = !who; b._meta.hidden = !where && !who;
    if (b._when.textContent !== when) b._when.textContent = when;
    // Said once for the rows that share it; each row still tells its own age to whoever asks.
    var full = ago(n.mtime);
    if (b._when.title !== full) b._when.title = full;
  }
  function makeItem(it) {
    var li = el("li");
    if (it.kind === "head") { li.className = "mg-today__head"; return li; }
    var b = el("button"); b.type = "button";
    if (it.kind === "more") {
      b.className = "mg-today__more";
      b.addEventListener("click", function () {
        open = true; renderToday(null);
        var next = list.children[LIVE_SHOWN]; next = next && next.querySelector("button");
        if (next) next.focus();
      });
    } else {
      var d = el("i", "mg-today__dot"); d.setAttribute("aria-hidden", "true");
      var txt = el("span", "mg-today__txt");
      b._name = el("span", "mg-today__name"); b._meta = el("span", "mg-today__meta"); b._when = el("span", "mg-today__when");
      b._where = el("span"); b._who = el("span", "mg-today__who");
      b._meta.appendChild(b._where); b._meta.appendChild(b._who);
      txt.appendChild(b._name); txt.appendChild(b._meta);
      b.appendChild(d); b.appendChild(txt); b.appendChild(b._when);
      b.addEventListener("click", function () {
        var w = writes[b._id];
        if (mg.stage) mg.stage.open(b._id, true, w && w.diff ? w.diff : undefined);
      });
    }
    li.appendChild(b);
    return li;
  }

  /** `flash` = { id: true } for the notes an event just touched (their row glides and flashes once);
      `first` = the first picture (rows enter one after the other). */
  function renderToday(flash, first) {
    if (!sum || !list || !mg.stage) return;
    build();
    var now = Date.now(), period = livePeriod(visit.since, now);
    var changed = liveChanged(mg.stage.nodes(), now, period.windowMs);
    if (title) title.textContent = T(period.sinceMode ? "live.sinceTitle" : "shell.today");
    renderSum(changed, mg.stage.nodes().length);
    renderRibbon(changed, now, period, flash);
    renderPresent(null);

    var story = liveStory(changed, period.marker, open ? changed.length : LIVE_SHOWN);
    // The age of each row, in a few characters, said once per run of rows (a heading starts a new run).
    var ages = liveOnce(story.map(function (it) { return it.kind === "row" ? shortAgo(it.node.mtime) : null; }));
    story.forEach(function (it, i) { if (it.kind === "row") it.when = ages[i]; });
    var next = {}, order = [], born = [];
    story.forEach(function (it) {
      var li = items[it.key];
      if (!li) { li = makeItem(it); born.push({ li: li, it: it }); }
      if (it.kind === "head") li.textContent = T(it.label);
      else if (it.kind === "more") li.firstChild.textContent = T("cost.moreCount", { n: it.n });
      else fillRow(li, it);
      next[it.key] = li; order.push(li);
    });
    var kept = order.filter(function (li) { return li.isConnected; });
    var same = list.children.length === order.length && order.every(function (li, i) { return list.children[i] === li; });
    if (!same) mg.motion.flip(kept, function () {
      list.textContent = "";
      order.forEach(function (li) { list.appendChild(li); });
    });
    items = next;
    if (first) mg.motion.stagger(list, "mg-enter");
    else born.forEach(function (x) { x.li.style.removeProperty("--i"); play(x.li, "mg-enter"); });
    if (flash) story.forEach(function (it) { if (it.kind === "row" && flash[it.node.id]) play(items[it.key].firstChild, "mg-flash"); });
    hint.hidden = changed.length > 0;
    if (!changed.length) hint.textContent = T("live.restHint");
    today.classList.toggle("mg-today--rest", !changed.length);
  }

  // ---- The pulse line and the toast: who does what, one thing at a time ----
  var toast = null, toastWho = null, toastNote = null, toastTheme = null, toastTimer = null, toastEvt = null;
  var pulseTimer = null, shown = null, waiting = null, sayTimer = null, lastSaid = 0;

  function rest() {
    if (!pulse || !mg.stage) return;
    var n = liveLatest(mg.stage.nodes());
    // A phone has room for a pill, not a sentence: "At rest · 23 min", never cut.
    var text = T("shell.pulseCalm") + (n ? " · " + (phone() ? shortAgo(n.mtime) : T("shell.pulseLast", { when: ago(n.mtime) })) : "");
    var was = pulse.classList.contains("mg-pulse--live");
    // Going back to rest is not news, and neither is a minute passing: a screen reader hears each event once.
    pulse.setAttribute("aria-live", "off");
    if (pulse.textContent !== text) pulse.textContent = text;
    pulse.className = "mg-pulse mg-pulse--rest";
    if (was) play(pulse, "mg-enter");
    shown = null;
  }
  /** Back to the resting sentence — never over what an assistant is doing right now. */
  function settle() { if (!pulse || !pulse.classList.contains("mg-pulse--live")) rest(); }

  function buildToast() {
    if (toast || !layer) return;
    toast = el("button", "mg-toast"); toast.type = "button"; toast.hidden = true;
    var act = el("i", "mg-toast__act"); act.setAttribute("aria-hidden", "true");
    var txt = el("span", "mg-toast__txt");
    toastWho = el("span", "mg-toast__who"); toastNote = el("span", "mg-toast__note");
    txt.appendChild(toastWho); txt.appendChild(toastNote);
    toastTheme = el("span", "mg-toast__theme");
    toast.appendChild(act); toast.appendChild(txt); toast.appendChild(toastTheme);
    toast.addEventListener("click", function () {
      var e = toastEvt; hideToast();
      // Opening the note is the stage's: it aims the camera at the bubble and shows what was written.
      if (e && mg.stage) mg.stage.open(e.ids[0], true, e.diff || undefined);
    });
    // Under the pointer or the keyboard it waits — a while, never for ever (what it says gets old).
    ["mouseenter", "focus"].forEach(function (k) { toast.addEventListener(k, function () { if (!toast.hidden) armToast(4 * LIVE_PULSE_MS); }); });
    ["mouseleave", "blur"].forEach(function (k) { toast.addEventListener(k, function () { if (!toast.hidden) armToast(); }); });
    layer.appendChild(toast);
  }
  function armToast(ms) { clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, ms || LIVE_PULSE_MS); }
  function hideToast() {
    clearTimeout(toastTimer);
    if (!toast || toast.hidden) return;
    toastEvt = null;
    var d = mg.motion.ms("--mg-d-2");
    if (!d) { toast.hidden = true; return; }
    toast.classList.add("mg-toast--out");
    setTimeout(function () { if (!toastEvt) toast.hidden = true; toast.classList.remove("mg-toast--out"); }, d);
  }
  function showToast(evt, who, note) {
    buildToast();
    if (!toast) return;
    var was = !toast.hidden && !!toastEvt, kind = evt.type === "write" || evt.type === "search" ? evt.type : "read";
    var node = mg.stage ? mg.stage.node(evt.ids[0]) : null;
    toastEvt = evt;
    toast.className = "mg-toast mg-toast--" + kind + " " + th(node ? node.theme : evt.theme);
    toastWho.textContent = kind === "search" ? T("shell.pulseSearch", { who: who }) : T(kind === "write" ? "live.toastWrite" : "live.toastRead", { who: who });
    toastNote.textContent = note;
    toastTheme.textContent = node ? themeName(node) : "";
    toastTheme.hidden = !toastTheme.textContent;
    toast.hidden = false;
    // It arrives once; a following event changes its words in place (no second entrance).
    if (!was) play(toast, "mg-toast-in"); else play(toast.children[1], "mg-enter");
    play(toast.firstChild, "mg-toast-ping");
    armToast(document.activeElement === toast ? 4 * LIVE_PULSE_MS : 0);
  }

  function say(evt) {
    var now = Date.now();
    waiting = null; clearTimeout(sayTimer); lastSaid = now;
    var who = evt.who || T("shell.someone"), more = (evt.ids || []).length - 1;
    var p = livePulseOf(evt, T("shell.someone"), more);
    var note = p.more ? T("live.andMore", { note: evt.label || "", n: p.more }) : evt.label || "";
    p.params.note = note;
    shown = { type: evt.type, at: now };
    if (pulse) {
      pulse.setAttribute("aria-live", "polite");
      pulse.textContent = T(p.key, p.params);
      pulse.className = "mg-pulse mg-pulse--live mg-pulse--" + (evt.type === "write" || evt.type === "search" ? evt.type : "read");
      play(pulse, "mg-enter");
    }
    play(dot, "mg-beat");
    showToast(evt, who, note);
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(rest, LIVE_PULSE_MS);
  }
  function hear(evt) {
    var now = Date.now();
    if (!liveMaySay(shown, evt, now, LIVE_PULSE_MS)) return;
    if (now - lastSaid >= LIVE_SAY_MS) { say(evt); return; }
    // A burst: the latest waits its turn (a write keeps its place in the queue over a read).
    if (waiting && waiting.type === "write" && evt.type !== "write") return;
    waiting = evt;
    clearTimeout(sayTimer);
    sayTimer = setTimeout(function () { if (waiting) say(waiting); }, LIVE_SAY_MS - (now - lastSaid));
  }

  mg.on("graph:ready", function () {
    var first = !ready; ready = true;
    renderToday(null, first); settle();
  }, true);
  mg.on("change", function (d) {
    // A note changed on disk: its date is now (the stage keeps the node, the server keeps the file's own date).
    var flash = null, now = Date.now();
    if (d && d.node && d.type !== "removed") { d.node.mtime = now; flash = liveFlash(flashed, [d.id], now, LIVE_ONCE_MS); }
    renderToday(flash); settle();
  });
  mg.on("activity", function (evt) {
    if (!evt || !evt.ids || !evt.ids.length) return;
    var t = evt.past ? (typeof evt.t === "number" ? evt.t : Date.parse(evt.t) || 0) : Date.now();
    if (evt.type === "write") evt.ids.forEach(function (id) { writes[id] = { who: evt.who || "", t: t, diff: evt.diff || null }; });
    var name = evt.who || "";
    if (!heard[name] || heard[name].t <= t) heard[name] = { who: name, type: evt.type, t: t };
    if (evt.past) return; // replayed history signs the rows and says who was here; it announces nothing
    if (ready) renderPresent(name);
    if (evt.type === "write" && mg.stage) {
      // A reported write is a change of the day, even before (or without) the file's own event.
      var now = Date.now(), known = evt.ids.filter(function (id) { var n = mg.stage.node(id); if (n) n.mtime = now; return !!n; });
      if (ready) renderToday(liveFlash(flashed, known, now, LIVE_ONCE_MS));
    }
    hear(evt);
  });
  document.addEventListener("memglow:language", function () { if (ready) { renderToday(null); settle(); } });
  if (phoneMq && phoneMq.addEventListener) phoneMq.addEventListener("change", function () { if (ready) settle(); });
  // The words age by themselves: "2 minutes ago" is redrawn every minute, nothing else moves.
  setInterval(function () { if (ready && !document.hidden) { saveVisit(); renderToday(null); settle(); } }, 60000);
})();
