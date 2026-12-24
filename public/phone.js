/*! memglow — MIT License */
/* The phone (area: phone — docs/DESIGN-DIRECTION.md, "phone — the phone"). One hand, one thumb.

   What this file adds while the phone layout applies (same media query as COMPACT_QUERY in
   public/app.js and the block of public/phone.css — change one, change the three):
     - a thumb bar in #mg-phone: Memory · 24 h · Search · Settings (Night Shift: a row of Settings);
     - "My groups": a sheet with the reader's own groups, opened from the first chip of the legend;
     - the dock (#mg-dock) as a bottom sheet with two stops, peek and open, dragged or tapped;
     - the note's reading sheet closed by a swipe down;
     - the search field kept above the keyboard;
     - the back gesture closes the sheet or the search (the note and Settings: public/app.js);
     - a pinch whose first finger lands on a bubble zooms instead of dragging that bubble.

   It builds its own elements inside its mount and nowhere else. It talks to the other areas on the
   bus (public/core.js). Search and Settings have no bus method yet: they are opened through their
   own controls (#mem-cherche-ouvrir, #mem-options), exactly as a finger would — and through
   memglow.stage.search() / .settings() the day the stage offers them.

   Pure pieces first (tested in test/ux-phone.test.js), then the page. */

var PHONE_QUERY = "(max-width: 640px), (max-height: 500px) and (orientation: landscape)";

/** The four destinations of the thumb bar, in order: each name fits under its icon, whole, in the
    eight languages. The second one opens the sheet of the last 24 hours and says so ("24 h").
    Night Shift is another page: its door is a row of Settings (PHONE_NIGHT), not a fifth tab whose
    name was cut. */
var PHONE_TABS = [
  { id: "memory", key: "phone.memory" },
  { id: "today", key: "home.tab24" },
  { id: "search", key: "phone.search" },
  { id: "settings", key: "settings.summary" },
];
var PHONE_NIGHT = { key: "phone.night", href: "/panel" };

/* English, used until the language file is in (and by the tests): same texts as public/i18n/en.json. */
var PHONE_EN = {
  "phone.nav": "Main",
  "phone.memory": "Memory",
  "home.tab24": "24 h",
  "phone.search": "Search",
  "phone.night": "Night Shift",
  "phone.below": "Further down",
  "settings.summary": "Settings",
  "cost.title": "Memory cost",
  "ai.title": "Assistant",
  "groups.title": "My groups",
  "groups.notes": { one: "{n} note", other: "{n} notes" },
  "groups.day": { one: "{n} changed in 24 h", other: "{n} changed in 24 h" },
  "groups.protected": "protected",
  "groups.alone": "shown alone",
  "groups.hidden": "hidden",
  "groups.all": "Show all",
  "groups.folders": "Sub-themes of {group}",
  "groups.close": "Close",
  "groups.hint": "Tap a group to show it alone. The arrow, or a long press on its chip, opens its sub-themes.",
};

/** What a row of "My groups" says under the group's name, as [{ key, n }] for the caller to
    translate and join: how many notes, how many of them changed in the day (when some did), and
    its state when the groups are not all shown ("shown alone" / "hidden").
    g = { notes, day, shown }, all = are all the groups shown, alone = is it the only one. */
function phoneGroupLine(g, all, alone) {
  var out = [{ key: "groups.notes", n: g.notes || 0 }];
  if (g.day > 0) out.push({ key: "groups.day", n: g.day });
  if (!all) { if (alone) out.push({ key: "groups.alone" }); else if (!g.shown) out.push({ key: "groups.hidden" }); }
  return out;
}

/** Where a dragged sheet comes to rest. y = its offset now (0 = open, `travel` = peek), v = the
    finger's speed at release in px/ms (positive = downwards), from = the stop it left.
    A flick decides (0.35 px/ms); a slow drag goes to the nearer stop, with a little help in the
    direction it was going (a third of the way is enough to change stop). → "open" | "peek". */
function phoneSheetStop(y, v, travel, from) {
  if (!(travel > 0)) return from === "open" ? "open" : "peek";
  if (v > 0.35) return "peek";
  if (v < -0.35) return "open";
  var u = Math.max(0, Math.min(1, y / travel)); // 0 = open, 1 = peek
  if (from === "open") return u > 1 / 3 ? "peek" : "open";
  return u < 2 / 3 ? "open" : "peek";
}

/** The offset shown for a finger that pulled the sheet to y: free between the two stops, and a
    rubber band beyond them (a third of the extra distance, never more than 48 px). */
function phoneRubber(y, travel) {
  var band = function (d) { return Math.min(48, d / 3); };
  if (y < 0) return -band(-y);
  if (y > travel) return travel + band(y - travel);
  return y;
}

/** A finger's speed over its last samples: [{ t (ms), y (px) }] → px/ms, positive downwards.
    Only the last 120 ms count: a drag that stops and then lifts is not a flick. */
function phoneVelocity(samples) {
  if (!samples || samples.length < 2) return 0;
  var last = samples[samples.length - 1], first = last;
  for (var i = samples.length - 2; i >= 0; i--) {
    if (last.t - samples[i].t > 120) break;
    first = samples[i];
  }
  var dt = last.t - first.t;
  return dt > 0 ? (last.y - first.y) / dt : 0;
}

/** Does a swipe down on the reading sheet close it? dy = how far it was pulled (px), v = px/ms. */
function phoneSwipeCloses(dy, v) {
  return dy > 110 || (dy > 24 && v > 0.5);
}

/** Height hidden by the on-screen keyboard, from the two viewports (0 when there is none, and
    when a browser resizes the layout viewport itself). Pinch-zoomed pages (scale ≠ 1) → 0. */
function phoneKeyboardInset(layoutHeight, visualHeight, visualTop, scale) {
  if (!(layoutHeight > 0) || !(visualHeight > 0)) return 0;
  if (scale && Math.abs(scale - 1) > 0.01) return 0;
  var k = Math.round(layoutHeight - visualHeight - (visualTop || 0));
  return k > 60 ? k : 0;
}

/** Which tab is lit: the layer on top wins; under the first screen, none. "My groups" is a view of
    the memory: its tab stays lit. */
function phoneActiveTab(s) {
  if (s.settings) return "settings";
  if (s.search) return "search";
  if (s.sheet) return "today";
  if (s.below) return "";
  return "memory";
}

/** What the page's history says after a "back": does our own layer (`mine`, e.g. "today") survive?
    state = history.state after the move. Our entry is { memglow: "ph-<key>" }; the stage's own
    entries ({ memglow: "note" | "settings" }) are always above ours, so landing on one of them
    means ours is still below. → true when the layer must close. */
function phoneLayerGone(state, mine) {
  var m = state && typeof state === "object" ? state.memglow : null;
  if (!mine) return false;
  if (m === "ph-" + mine) return false;
  if (m === "note" || m === "settings") return false;
  return true;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    PHONE_QUERY: PHONE_QUERY, PHONE_TABS: PHONE_TABS, PHONE_NIGHT: PHONE_NIGHT, PHONE_EN: PHONE_EN, phoneGroupLine: phoneGroupLine, phoneSheetStop: phoneSheetStop, phoneRubber: phoneRubber,
    phoneVelocity: phoneVelocity, phoneSwipeCloses: phoneSwipeCloses, phoneKeyboardInset: phoneKeyboardInset, phoneActiveTab: phoneActiveTab,
    phoneLayerGone: phoneLayerGone,
  };
}

(function () {
  "use strict";
  if (typeof window === "undefined" || !window.matchMedia || !document.body) return;
  var mq = window.matchMedia(PHONE_QUERY);
  var body = document.body, root = document.documentElement;
  var BUS = window.memglow || null;
  var mount = document.getElementById("mg-phone");
  var dock = document.getElementById("mg-dock");
  var stageEl = document.querySelector(".mem-stage");
  var graphEl = document.getElementById("mem-graphe");
  var panel = document.getElementById("mem-panneau");
  var options = document.getElementById("mem-options");
  var searchForm = document.getElementById("mem-cherche");
  var searchField = document.getElementById("mem-cherche-champ");
  var searchButton = document.getElementById("mem-cherche-ouvrir");
  var SVG = "http://www.w3.org/2000/svg";
  var ICONS = {
    // Memory: three notes and their threads. Today: a day's arc. Search, the night's moon, the sliders.
    memory: ["M6.5 8.5 12 5l5.5 3.5M6.5 8.5 12 18l5.5-9.5", "c6.5 8.5 2.2", "c12 5 2.2", "c17.5 8.5 2.2", "c12 18 2.2"],
    today: ["M12 7v5l3 2", "c12 12 8.5"],
    search: ["c11 11 6.5", "M20 20l-4.2-4.2"],
    night: ["M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.6 6.6 0 0 0 9.7 9.7z"],
    settings: ["M4 7h9M17 7h3M4 17h3M11 17h9", "c15 7 2", "c9 17 2"],
  };

  function phone() { return mq.matches; }
  function reduced() { return !!(BUS && BUS.motion && BUS.motion.reduced()); }
  function T(key, params) { return BUS && BUS.t ? BUS.t(key, params || null, PHONE_EN) : PHONE_EN[key] || key; }
  function el(tag, cls) { var e = document.createElement(tag); if (cls) e.className = cls; return e; }
  function icon(name) {
    var s = document.createElementNS(SVG, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
    s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "1.8");
    s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round");
    (ICONS[name] || []).forEach(function (d) {
      var n;
      if (d.charAt(0) === "c") {
        var p = d.slice(1).split(" ");
        n = document.createElementNS(SVG, "circle");
        n.setAttribute("cx", p[0]); n.setAttribute("cy", p[1]); n.setAttribute("r", p[2]);
      } else { n = document.createElementNS(SVG, "path"); n.setAttribute("d", d); }
      s.appendChild(n);
    });
    return s;
  }

  /* ---- State: one object, one function that writes it on the page ---- */
  var S = { sheet: false, search: false, settings: false, below: false, note: false, groups: false };
  var tabs = {}, ink = null, bar = null, scrim = null, more = null, built = false;

  function paint() {
    var on = phone();
    body.classList.toggle("mg-phone", on);
    if (mount) mount.hidden = !on;
    body.classList.toggle("ph-sheet-open", on && S.sheet);
    body.classList.toggle("ph-search", on && S.search);
    body.classList.toggle("ph-settings", on && S.settings);
    body.classList.toggle("ph-below", on && S.below);
    body.classList.toggle("ph-groups-open", on && S.groups);
    if (!built) return;
    var active = phoneActiveTab(S);
    PHONE_TABS.forEach(function (t, i) {
      var b = tabs[t.id];
      if (!b) return;
      if (t.id === active) { b.setAttribute("aria-current", "true"); if (ink) ink.style.setProperty("--ph-i", String(i)); }
      else b.removeAttribute("aria-current");
    });
    if (ink) ink.classList.toggle("ph-bar__ink--off", !active);
    if (tabs.today) tabs.today.setAttribute("aria-expanded", S.sheet ? "true" : "false");
    if (S.sheet && tabs.today) tabs.today.classList.remove("ph-tab--news");
  }

  /* ---- The back gesture: one history entry for our own layer (the sheet or the search) ---- */
  var H = window.history, layer = null, skip = 0, after = null;
  function canHistory() { return !!(H && typeof H.pushState === "function" && typeof H.back === "function"); }
  function layerOpened(key, close) {
    if (!canHistory() || !phone()) { layer = { key: key, close: close, plain: true }; return; }
    try {
      // Our entries are layers of one screen, not places on the page: a step back must not scroll it.
      if ("scrollRestoration" in H) H.scrollRestoration = "manual";
      var st = { memglow: "ph-" + key };
      if (layer && !layer.plain) H.replaceState(st, ""); else H.pushState(st, "");
      layer = { key: key, close: close };
    } catch (e) { layer = { key: key, close: close, plain: true }; }
  }
  /** The layer was closed by its own control: its entry is used up, then `then` runs. */
  function layerClosed(key, then) {
    var l = layer;
    if (!l || l.key !== key) { if (then) then(); return; }
    layer = null;
    var st = null;
    try { st = H.state; } catch (e) { st = null; }
    if (l.plain || !st || st.memglow !== "ph-" + key) { if (then) then(); return; }
    skip++; after = then || null;
    H.back();
  }
  window.addEventListener("popstate", function (e) {
    // What waits for the entry to be gone runs after the browser has finished this step back.
    if (skip > 0) { skip--; var f = after; after = null; if (f) setTimeout(f, 0); return; }
    if (layer && phoneLayerGone(e.state, layer.key)) { var l = layer; layer = null; l.close(); }
  });

  /* ---- The dock as a bottom sheet ---- */
  var travel = 0; // px between the two stops, measured when a drag starts or the sheet moves
  function measure() {
    if (!dock) return 0;
    // phone.css says how the sheet rests: a strip above the bar (portrait), or out of sight beside the rail (landscape).
    var cs = getComputedStyle(dock);
    var rail = cs.getPropertyValue("--ph-rail").trim() === "1";
    var peek = parseFloat(cs.getPropertyValue("--ph-peek")) || 0;
    travel = rail ? dock.offsetHeight : Math.max(0, dock.offsetHeight - peek - (bar ? bar.offsetHeight : 0));
    return travel;
  }
  function setSheet(open, fromHistory) {
    open = !!open;
    if (S.sheet === open) return;
    S.sheet = open;
    if (dock) {
      dock.style.removeProperty("--ph-y");
      if (!open) dock.scrollTop = 0;
    }
    paint();
    if (open) layerOpened("today", function () { setSheet(false, true); });
    else if (!fromHistory) layerClosed("today");
  }
  function setupSheet() {
    if (!dock) return;
    var g = null; // the gesture in progress
    function start(e) {
      if (!phone() || S.search || S.settings || !e.touches || e.touches.length !== 1) { g = null; return; }
      var t = e.touches[0];
      g = { x: t.clientX, y: t.clientY, top: dock.scrollTop, from: S.sheet ? "open" : "peek", mode: "", samples: [{ t: e.timeStamp, y: t.clientY }], moved: false };
    }
    function move(e) {
      if (!g || !e.touches || !e.touches.length) return;
      var t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
      if (!g.mode) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // Open, the list scrolls under the finger; the sheet itself moves only when the list is at
        // its top and the finger goes down. At peek every vertical move is the sheet's.
        if (Math.abs(dx) > Math.abs(dy)) g.mode = "none";
        else if (g.from === "peek") g.mode = "drag";
        else g.mode = g.top <= 0 && dock.scrollTop <= 0 && dy > 0 ? "drag" : "scroll";
        if (g.mode === "drag") { measure(); body.classList.add("ph-dragging"); g.y0 = t.clientY; }
      }
      if (g.mode !== "drag") return;
      if (e.cancelable) e.preventDefault();
      g.moved = true;
      g.samples.push({ t: e.timeStamp, y: t.clientY });
      if (g.samples.length > 8) g.samples.shift();
      var base = g.from === "open" ? 0 : travel;
      g.at = base + (t.clientY - g.y0);
      var shown = phoneRubber(g.at, travel);
      dock.style.setProperty("--ph-y", shown + "px");
      body.style.setProperty("--ph-open", String(travel ? Math.max(0, Math.min(1, 1 - shown / travel)) : 0));
    }
    function end() {
      if (!g) return;
      var was = g;
      g = null;
      if (was.mode !== "drag") return;
      body.classList.remove("ph-dragging");
      body.style.removeProperty("--ph-open");
      var stop = phoneSheetStop(was.at == null ? (was.from === "open" ? 0 : travel) : was.at, phoneVelocity(was.samples), travel, was.from);
      dock.style.removeProperty("--ph-y");
      // The drag ended with a finger on the sheet: the tap that may follow is not a toggle.
      swallow = Date.now();
      if ((stop === "open") === S.sheet) { void dock.offsetWidth; return; }
      setSheet(stop === "open");
    }
    var swallow = 0;
    dock.addEventListener("touchstart", start, { passive: true });
    dock.addEventListener("touchmove", move, { passive: false });
    dock.addEventListener("touchend", end);
    dock.addEventListener("touchcancel", end);
    // A tap on the strip opens it. Open, a tap on a row belongs to that row (public/live.js).
    dock.addEventListener("click", function (e) {
      if (!phone() || S.sheet || Date.now() - swallow < 350) return;
      if (e.target && e.target.closest && e.target.closest("a, button, input, select, summary")) return;
      setSheet(true);
    });
  }

  /* ---- The reading sheet: a swipe down closes it ---- */
  function setupNoteSwipe() {
    if (!panel) return;
    var g = null;
    function reset(animated) {
      panel.classList.toggle("ph-settle", !!animated);
      panel.style.removeProperty("transform");
      if (animated) setTimeout(function () { panel.classList.remove("ph-settle"); }, 320);
    }
    panel.addEventListener("touchstart", function (e) {
      if (!phone() || !e.touches || e.touches.length !== 1) { g = null; return; }
      var t = e.touches[0];
      // A finger on a control (a linked note, "Close") is a tap, and a long line of code scrolls sideways.
      g = { x: t.clientX, y: t.clientY, top: panel.scrollTop, mode: "", samples: [{ t: e.timeStamp, y: t.clientY }] };
    }, { passive: true });
    panel.addEventListener("touchmove", function (e) {
      if (!g || !e.touches || !e.touches.length) return;
      var t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
      if (!g.mode) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        g.mode = Math.abs(dy) > Math.abs(dx) && dy > 0 && g.top <= 0 && panel.scrollTop <= 0 ? "drag" : "scroll";
        if (g.mode === "drag") { g.y0 = t.clientY; panel.classList.remove("ph-settle"); panel.classList.add("ph-held"); }
      }
      if (g.mode !== "drag") return;
      if (e.cancelable) e.preventDefault();
      g.dy = Math.max(0, t.clientY - g.y0);
      g.samples.push({ t: e.timeStamp, y: t.clientY });
      if (g.samples.length > 8) g.samples.shift();
      panel.style.transform = "translate3d(0," + g.dy + "px,0)";
    }, { passive: false });
    function end() {
      if (!g) return;
      var was = g;
      g = null;
      if (was.mode !== "drag") return;
      panel.classList.remove("ph-held");
      if (!phoneSwipeCloses(was.dy || 0, phoneVelocity(was.samples))) { reset(true); return; }
      var close = function () { reset(false); if (BUS && BUS.stage && BUS.stage.close) BUS.stage.close(); else { var b = document.getElementById("mem-fermer"); if (b) b.click(); } };
      if (reduced()) { close(); return; }
      panel.classList.add("ph-settle");
      panel.style.transform = "translate3d(0,105%,0)";
      setTimeout(function () { panel.classList.remove("ph-settle"); close(); }, 230);
    }
    panel.addEventListener("touchend", end);
    panel.addEventListener("touchcancel", end);
    if (BUS) {
      BUS.on("note:open", function () { S.note = true; panel.classList.remove("ph-settle", "ph-held"); panel.style.removeProperty("transform"); });
      BUS.on("note:close", function () { S.note = false; });
    }
  }

  /* ---- Search: opened from the bar, kept above the keyboard ---- */
  function searchIsOpen() { return !!(searchForm && searchForm.classList.contains("mem-cherche--ouverte")); }
  function openSearch() {
    if (BUS && BUS.stage && typeof BUS.stage.search === "function") { BUS.stage.search(); return; }
    if (!searchButton || searchIsOpen()) { if (searchField) searchField.focus(); return; }
    searchButton.click(); // setupSearchFold (public/app.js): opens the field and puts the focus in it
  }
  function closeSearch() {
    if (!searchIsOpen()) return;
    if (searchField && document.activeElement === searchField) searchField.blur(); // app.js folds it on blur
    else if (searchButton) searchButton.click();
  }
  function setupSearch() {
    if (!searchForm || typeof MutationObserver !== "function") return;
    new MutationObserver(function () {
      var open = searchIsOpen();
      if (open === S.search) return;
      S.search = open;
      if (open) {
        if (S.sheet) { S.sheet = false; if (dock) dock.scrollTop = 0; } // one layer at a time: its history entry is taken over
        layerOpened("search", closeSearch);
      } else layerClosed("search");
      paint();
      keyboard();
    }).observe(searchForm, { attributes: true, attributeFilter: ["class"] });
  }
  var vv = window.visualViewport || null;
  function keyboard() {
    var k = vv ? phoneKeyboardInset(window.innerHeight, vv.height, vv.offsetTop, vv.scale) : 0;
    root.style.setProperty("--ph-kb", k + "px");
  }

  /* ---- Settings: the drawer (public/hub.js), opened from the bar on the section last shown ----
     One hop: the sheet that listed the drawer's sections again is gone (0.7.11). Without the
     drawer, the stage's own sheet is the fallback. */
  function hub() { return BUS && BUS.hub && typeof BUS.hub.open === "function" ? BUS.hub : null; }
  function openSettings() {
    if (hub()) { hub().open(); return; }
    if (BUS && BUS.stage && typeof BUS.stage.settings === "function") { BUS.stage.settings(); return; }
    if (options && !options.open) options.open = true;
  }
  function closeSettings() {
    if (hub()) { hub().close(); return; }
    if (options) { var c = document.getElementById("mem-options-fermer"); if (c) c.click(); else options.open = false; }
  }
  function setupSettings() {
    if (BUS && typeof BUS.on === "function") BUS.on("hub", function (d) {
      var open = !!(d && d.open);
      if (open === S.settings) return;
      S.settings = open;
      paint();
      if (!phone()) return;
      if (open) layerOpened("settings", function () { if (hub()) hub().close(); });
      else layerClosed("settings");
    }, true);
    if (!options) return;
    options.addEventListener("toggle", function () {
      S.settings = !!options.open;
      paint();
      // Closed, the stage hands the focus back to its gear, which the bar replaces on a phone.
      if (!S.settings && phone() && tabs.settings) setTimeout(function () {
        var a = document.activeElement;
        if (!a || a === body || (options.contains(a) && a.tagName === "SUMMARY")) tabs.settings.focus({ preventScroll: true });
      }, 0);
    });
  }

  /* ---- Night Shift: another page, one row of Settings away ----
     The row is the phone's own, at the foot of the Settings drawer (#mg-hub-foot, whatever its
     section); if the drawer is not there, the door is at the foot of the open sheet instead (.ph-more). */
  function nightLink(cls) {
    var a = el("a", cls);
    a.href = PHONE_NIGHT.href;
    var s = el("span");
    s.textContent = T(PHONE_NIGHT.key); s.setAttribute("data-i18n", PHONE_NIGHT.key);
    a.appendChild(s);
    return a;
  }
  function setupNight() {
    var foot = document.getElementById("mg-hub-foot");
    if (!foot) return false;
    if (!foot.querySelector(".ph-night")) foot.appendChild(nightLink("mg-hub__row ph-night"));
    return true;
  }

  /* ---- "My groups": the reader's own groups, by name ----
     The stage owns the groups (memglow.stage.groups / only / showAll, public/app.js) and the line
     of chips; this sheet lists them with their figures and folders. A tap on a row shows that
     group alone and closes the sheet; the arrow unfolds its folders. */
  var G = { el: null, list: null, all: null, total: null, open: {}, guarded: null, from: null };
  function stage() { return BUS && BUS.stage ? BUS.stage : null; }
  function buildGroups() {
    if (G.el || !mount) return;
    var d = G.el = el("section", "ph-groups");
    d.id = "ph-groups"; d.hidden = true;
    d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true"); d.setAttribute("aria-labelledby", "ph-groups-title");
    var head = el("div", "ph-groups__head"), h = el("h2", "ph-groups__title");
    h.id = "ph-groups-title"; h.tabIndex = -1;
    h.textContent = T("groups.title"); h.setAttribute("data-i18n", "groups.title");
    G.all = el("button", "ph-groups__all"); G.all.type = "button"; G.all.hidden = true;
    G.all.textContent = T("groups.all"); G.all.setAttribute("data-i18n", "groups.all");
    G.all.addEventListener("click", function () { var st = stage(); if (st && st.showAll) st.showAll(); setGroups(false); });
    var x = el("button", "ph-groups__close"); x.type = "button";
    x.setAttribute("aria-label", T("groups.close")); x.setAttribute("data-i18n-attr", "aria-label:groups.close");
    x.addEventListener("click", function () { setGroups(false); });
    head.appendChild(h); head.appendChild(G.all); head.appendChild(x);
    G.total = el("p", "ph-groups__total");
    G.list = el("ul", "ph-groups__list");
    var hint = el("p", "ph-groups__hint");
    hint.textContent = T("groups.hint"); hint.setAttribute("data-i18n", "groups.hint");
    d.appendChild(head); d.appendChild(G.total); d.appendChild(G.list); d.appendChild(hint);
    d.addEventListener("keydown", function (e) { if (e.key === "Escape" || e.key === "Esc") { e.stopPropagation(); setGroups(false); } });
    mount.appendChild(d);
  }
  function renderGroups() {
    var st = stage();
    if (!G.el || !st || !st.groups) return;
    var groups = st.groups(), shown = groups.filter(function (g) { return g.shown; });
    var all = shown.length === groups.length;
    var stat = document.querySelector(".mem-hud__stat");
    G.total.textContent = stat ? stat.textContent.replace(/\s+/g, " ").trim() : "";
    G.all.hidden = all;
    G.list.textContent = "";
    groups.forEach(function (g) {
      var li = el("li", "ph-groups__item"), alone = !all && shown.length === 1 && g.shown;
      li.style.setProperty("--th", g.color);
      var row = el("button", "ph-groups__row"); row.type = "button";
      row.setAttribute("aria-pressed", g.shown ? "true" : "false");
      var dot = el("i", "ph-groups__dot"); dot.setAttribute("aria-hidden", "true");
      var txt = el("span", "ph-groups__txt"), name = el("span", "ph-groups__name"), line = el("span", "ph-groups__line");
      name.textContent = g.label;
      if (G.guarded && G.guarded.indexOf(g.id) >= 0) {
        var tag = el("span", "ph-groups__tag");
        tag.textContent = T("groups.protected");
        name.appendChild(tag);
      }
      line.textContent = phoneGroupLine(g, all, alone).map(function (p) { return T(p.key, p.n === undefined ? null : { n: p.n }); }).join(" · ");
      txt.appendChild(name); txt.appendChild(line);
      row.appendChild(dot); row.appendChild(txt);
      row.addEventListener("click", function () {
        if (st.only) st.only(g.id);
        setGroups(false);
        // Its chip comes into view on the line: what is shown is said where the eye is.
        var chip = null;
        Array.prototype.forEach.call(document.querySelectorAll(".mem-filtre"), function (c) { if (c.getAttribute("data-theme") === g.id) chip = c; });
        if (chip && chip.scrollIntoView) chip.scrollIntoView({ block: "nearest", inline: "center", behavior: reduced() ? "auto" : "smooth" });
      });
      li.appendChild(row);
      if (g.folders && g.folders.length) {
        var more = el("button", "ph-groups__more"), sub = el("ul", "ph-groups__folders");
        more.type = "button";
        sub.id = "ph-groups-f-" + String(g.id).replace(/[^A-Za-z0-9_-]/g, "");
        more.setAttribute("aria-label", T("groups.folders", { group: g.label }));
        more.setAttribute("aria-controls", sub.id);
        var unfolded = !!G.open[g.id];
        more.setAttribute("aria-expanded", unfolded ? "true" : "false");
        sub.hidden = !unfolded;
        g.folders.forEach(function (fo) {
          var fi = el("li"), fn = el("span", "ph-groups__fname"), fc = el("span", "ph-groups__fn");
          fn.textContent = fo.label; fc.textContent = String(fo.notes);
          fi.appendChild(fn); fi.appendChild(fc); sub.appendChild(fi);
        });
        more.addEventListener("click", function () {
          G.open[g.id] = !G.open[g.id];
          more.setAttribute("aria-expanded", G.open[g.id] ? "true" : "false");
          sub.hidden = !G.open[g.id];
        });
        li.appendChild(more); li.appendChild(sub);
      }
      G.list.appendChild(li);
    });
  }
  /** Which groups are protected is the organiser's knowledge (GET /api/zones): asked once, and the
      sheet does without it when the answer does not come. */
  function askGuarded() {
    if (G.guarded || typeof window.fetch !== "function") return;
    G.guarded = [];
    window.fetch("/api/zones", { headers: { Accept: "application/json" } }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !Array.isArray(j.protected)) return;
      G.guarded = j.protected;
      if (S.groups) renderGroups();
    }).catch(function () { /* no tag, nothing else changes */ });
  }
  function setGroups(open, fromHistory, unfold) {
    open = !!open;
    if (open && (!phone() || !stage() || !stage().groups)) return;
    if (open) {
      buildGroups();
      if (unfold) { G.open = {}; G.open[unfold] = true; }
      askGuarded();
      renderGroups();
    }
    if (S.groups === open) return;
    S.groups = open;
    if (G.el) G.el.hidden = !open;
    if (open && S.sheet) { S.sheet = false; if (dock) dock.scrollTop = 0; }
    paint();
    if (open) {
      layerOpened("groups", function () { setGroups(false, true); });
      var h = G.el.querySelector(".ph-groups__title");
      if (h) h.focus({ preventScroll: true });
      if (unfold) { var u = G.el.querySelector('.ph-groups__more[aria-expanded="true"]'); if (u && u.scrollIntoView) u.scrollIntoView({ block: "nearest" }); }
    } else {
      if (!fromHistory) layerClosed("groups");
      var back = G.from; G.from = null;
      if (back && back.isConnected && back.focus) back.focus({ preventScroll: true });
    }
  }
  /** A long press on a chip of the legend opens the sheet on that group's folders; the tap that
      ends it is not the chip's. */
  function setupGroups() {
    if (!BUS) return;
    BUS.on("groups:open", function (d) { if (!phone()) return; G.from = d && d.from ? d.from : null; setGroups(true); });
    BUS.on("groups:change", function () { if (S.groups) renderGroups(); });
    document.addEventListener("memglow:language", function () { if (S.groups) renderGroups(); });
    var legend = document.querySelector(".mem-legende");
    if (!legend) return;
    var timer = null, held = 0, at = null;
    function cancel() { clearTimeout(timer); timer = null; at = null; }
    legend.addEventListener("touchstart", function (e) {
      cancel();
      var b = e.target && e.target.closest ? e.target.closest(".mem-filtre") : null;
      if (!b || !phone() || !e.touches || e.touches.length !== 1) return;
      at = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      timer = setTimeout(function () {
        timer = null; held = Date.now();
        G.from = b;
        setGroups(true, false, b.getAttribute("data-theme"));
      }, 480);
    }, { passive: true });
    legend.addEventListener("touchmove", function (e) {
      if (!timer || !at || !e.touches || !e.touches.length) return;
      if (Math.hypot(e.touches[0].clientX - at.x, e.touches[0].clientY - at.y) > 10) cancel(); // the line of chips is being scrolled
    }, { passive: true });
    legend.addEventListener("touchend", cancel);
    legend.addEventListener("touchcancel", cancel);
    legend.addEventListener("contextmenu", function (e) { if (phone() && e.target && e.target.closest && e.target.closest(".mem-filtre")) e.preventDefault(); });
    legend.addEventListener("click", function (e) {
      if (Date.now() - held < 700) { e.stopPropagation(); e.preventDefault(); held = 0; }
    }, true);
  }

  /* ---- The bar ---- */
  function home() {
    // Everything closed, the first screen again; already there, the memory is framed whole.
    var wasHome = !S.sheet && !S.search && !S.settings && !S.below && !S.note && !S.groups;
    if (S.groups) setGroups(false);
    if (S.search) closeSearch();
    if (S.settings) closeSettings();
    if (S.sheet) setSheet(false);
    toTop();
    if (wasHome) { var r = document.getElementById("mem-recentrer"); if (r) r.click(); }
  }
  function toTop() {
    if (!stageEl) return;
    var y = stageEl.getBoundingClientRect().top + window.pageYOffset - barHeight();
    if (Math.abs(window.pageYOffset - y) < 2) return;
    try { window.scrollTo({ top: Math.max(0, y), behavior: reduced() ? "auto" : "smooth" }); } catch (e) { window.scrollTo(0, Math.max(0, y)); }
  }
  function barHeight() { var h = document.querySelector(".mg-head"); return h ? h.offsetHeight : 56; }
  function go(id) {
    if (S.groups && id !== "memory") {
      // One layer at a time: the next one takes over this one's history entry (Settings has its own).
      S.groups = false; if (G.el) G.el.hidden = true; G.from = null;
      if (id === "settings") { paint(); layerClosed("groups", openSettings); return; }
    }
    if (id === "memory") home();
    else if (id === "today") {
      if (S.sheet) { setSheet(false); return; }
      if (S.search) closeSearch();
      toTop();
      setSheet(true);
    } else if (id === "search") {
      if (S.search) { closeSearch(); return; }
      openSearch(); // in the tap itself: a phone shows its keyboard only for a focus made by a gesture
    } else if (id === "settings") {
      if (S.settings) return;
      if (S.search) closeSearch();
      if (S.sheet) { S.sheet = false; if (dock) dock.scrollTop = 0; paint(); layerClosed("today", openSettings); }
      else openSettings();
    }
  }
  function below(targetId) {
    var t = document.getElementById(targetId);
    if (!t) return;
    var scroll = function () { try { t.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); } catch (e) { t.scrollIntoView(); } };
    if (S.sheet) { S.sheet = false; if (dock) dock.scrollTop = 0; paint(); layerClosed("today", scroll); }
    else scroll();
  }
  function build() {
    if (built || !mount) return;
    built = true;
    scrim = el("div", "ph-scrim");
    scrim.addEventListener("click", function () { if (S.groups) setGroups(false); else if (S.search) closeSearch(); else if (S.sheet) setSheet(false); });
    mount.appendChild(scrim);

    // What lies under the first screen, one tap away from the open sheet.
    var targets = [["mg-cost", "cost.title"], ["mg-ai", "ai.title"]].filter(function (p) { return !!document.getElementById(p[0]); });
    var nightInSettings = setupNight();
    if (targets.length || !nightInSettings) {
      more = el("div", "ph-more");
      more.setAttribute("role", "group");
      more.setAttribute("aria-label", T("phone.below"));
      more.setAttribute("data-i18n-attr", "aria-label:phone.below");
      targets.forEach(function (p) {
        var b = el("button", "ph-more__btn");
        b.type = "button";
        var s = el("span");
        s.textContent = T(p[1]); s.setAttribute("data-i18n", p[1]);
        b.appendChild(s);
        var a = document.createElementNS(SVG, "svg");
        a.setAttribute("viewBox", "0 0 24 24"); a.setAttribute("aria-hidden", "true"); a.setAttribute("fill", "none"); a.setAttribute("stroke", "currentColor");
        a.setAttribute("stroke-width", "2"); a.setAttribute("stroke-linecap", "round"); a.setAttribute("stroke-linejoin", "round");
        var pth = document.createElementNS(SVG, "path"); pth.setAttribute("d", "M12 5v14M6 13l6 6 6-6"); a.appendChild(pth);
        b.appendChild(a);
        b.addEventListener("click", function () { below(p[0]); });
        more.appendChild(b);
      });
      if (!nightInSettings) more.appendChild(nightLink("ph-more__btn ph-night"));
      mount.appendChild(more);
    }

    bar = el("nav", "ph-bar");
    bar.setAttribute("aria-label", T("phone.nav"));
    bar.setAttribute("data-i18n-attr", "aria-label:phone.nav");
    ink = el("i", "ph-bar__ink");
    ink.setAttribute("aria-hidden", "true");
    bar.appendChild(ink);
    PHONE_TABS.forEach(function (t) {
      var b = el(t.href ? "a" : "button", "ph-tab ph-tab--" + t.id);
      if (t.href) b.href = t.href; else b.type = "button";
      b.appendChild(icon(t.id));
      var s = el("span", "ph-tab__txt");
      s.textContent = T(t.key);
      // Product names are never translated: "Night Shift" is the same in the eight languages.
      s.setAttribute("data-i18n", t.key);
      b.appendChild(s);
      if (!t.href) b.addEventListener("click", function () { go(t.id); });
      if (t.id === "today") { b.setAttribute("aria-controls", "mg-dock"); b.setAttribute("aria-expanded", "false"); }
      tabs[t.id] = b;
      bar.appendChild(b);
    });
    mount.appendChild(bar);
  }

  /* ---- Under the first screen: the sheet steps aside ---- */
  var ticking = false;
  function watchScroll() {
    if (ticking) return;
    ticking = true;
    (window.requestAnimationFrame || setTimeout)(function () {
      ticking = false;
      if (!phone() || !stageEl) return;
      var r = stageEl.getBoundingClientRect();
      var b = r.bottom < window.innerHeight * 0.55;
      if (b !== S.below) { S.below = b; paint(); }
    });
  }

  /* ---- A pinch whose first finger landed on a bubble ----
     The graph library starts dragging that bubble and switches the camera controls off: the second
     finger was never seen by them, and the two fingers moved one note instead of zooming. When a
     second finger comes down, the drag is ended the way the library ends one (a "pointerleave" on
     its canvas, heard by its drag controls only): the camera controls are on again before they
     receive that second finger, and the bubble goes back where it was. The same is done again
     once the canvas has heard the second finger, in case that one landed on a bubble too. */
  function setupPinch() {
    if (!graphEl || typeof window.PointerEvent !== "function") return;
    var down = {}, n = 0;
    function held() {
      // The bubble the library is dragging: it keeps where it was taken from on the node itself.
      var nodes = BUS && BUS.stage && BUS.stage.nodes ? BUS.stage.nodes() : null, out = [];
      if (!nodes) return out;
      for (var i = 0; i < nodes.length; i++) {
        var d = nodes[i];
        if (d && d.__initialPos && d.__initialFixedPos) out.push({ d: d, p: { x: d.__initialPos.x, y: d.__initialPos.y, z: d.__initialPos.z }, f: { fx: d.__initialFixedPos.fx, fy: d.__initialFixedPos.fy, fz: d.__initialFixedPos.fz } });
      }
      return out;
    }
    function release() {
      var canvas = graphEl.querySelector("canvas");
      if (!canvas) return;
      var was = held();
      try { canvas.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "touch", bubbles: false })); } catch (e) { return; }
      was.forEach(function (h) {
        var d = h.d;
        d.x = h.p.x; d.y = h.p.y; d.z = h.p.z;
        ["fx", "fy", "fz"].forEach(function (k) { if (h.f[k] === undefined) delete d[k]; else d[k] = h.f[k]; });
      });
    }
    graphEl.addEventListener("pointerdown", function (e) {
      if (!e.isTrusted || e.pointerType !== "touch") return;
      // The first finger of a new gesture: whatever was counted before is over (a lift that was never heard).
      if (e.isPrimary) { down = {}; n = 0; }
      if (!down[e.pointerId]) { down[e.pointerId] = true; n++; }
      if (n < 2) return;
      release();
      setTimeout(release, 0);
    }, true);
    graphEl.addEventListener("pointerdown", function (e) { if (e.isTrusted && e.pointerType === "touch" && n >= 2) release(); });
    ["pointerup", "pointercancel"].forEach(function (type) {
      window.addEventListener(type, function (e) {
        if (e.pointerType !== "touch" || !down[e.pointerId]) return;
        delete down[e.pointerId];
        n = Math.max(0, n - 1);
      }, true);
    });
  }

  /* ---- Start ---- */
  function apply() {
    if (phone()) build();
    else {
      // Back on a wide screen: nothing of the phone stays behind.
      if (S.sheet) { S.sheet = false; layer = null; }
      if (S.groups) { S.groups = false; layer = null; if (G.el) G.el.hidden = true; }
      if (dock) dock.style.removeProperty("--ph-y");
    }
    paint();
    if (phone()) { watchScroll(); keyboard(); }
  }
  setupSheet();
  setupNoteSwipe();
  setupSearch();
  setupSettings();
  setupGroups();
  setupPinch();
  apply();
  if (mq.addEventListener) mq.addEventListener("change", apply);
  else if (mq.addListener) mq.addListener(apply);
  window.addEventListener("scroll", watchScroll, { passive: true });
  window.addEventListener("resize", function () { watchScroll(); keyboard(); });
  if (vv) { vv.addEventListener("resize", keyboard); vv.addEventListener("scroll", keyboard); }
  // An assistant acted while the sheet was down: the Today tab says so, once, until it is opened.
  if (BUS) BUS.on("activity", function (d) {
    if (!d || d.past || !phone() || S.sheet || !tabs.today) return;
    tabs.today.classList.add("ph-tab--news");
    if (BUS.motion) BUS.motion.play(tabs.today.querySelector("svg"), "mg-beat");
  });
  // A reload with the sheet's own history entry on top: the sheet is where it was left.
  try { if (phone() && H.state && H.state.memglow === "ph-today") { S.sheet = true; layer = { key: "today", close: function () { setSheet(false, true); } }; paint(); } } catch (e) { /* no history */ }
})();
