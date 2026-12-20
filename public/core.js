/*! memglow — MIT License */
/* The shell's shared kernel (docs/DESIGN-DIRECTION.md, "The bus" and "Motion"): loaded before every
   other page script of the viewer. Three things and no more —
     memglow.on / memglow.emit   the bus the areas talk through (stage, note, live, phone);
     memglow.motion              the shared motion helpers, all still under reduced motion;
     memglow.theme               light or dark, one choice for the viewer and the panel.
   An area never calls into another area's file: it listens to an event, or asks memglow.stage (set
   by public/app.js once the graph is in). */

/** A bus that never lets one listener break another. `replay` hands the last event to a late listener. */
function mgCreateBus() {
  var listeners = {}, last = {};
  return {
    on: function (name, fn, replay) {
      if (typeof fn !== "function") return function () {};
      (listeners[name] = listeners[name] || []).push(fn);
      if (replay && Object.prototype.hasOwnProperty.call(last, name)) { try { fn(last[name]); } catch (e) { /* the listener's own fault */ } }
      return function () { listeners[name] = (listeners[name] || []).filter(function (f) { return f !== fn; }); };
    },
    emit: function (name, detail) {
      last[name] = detail;
      (listeners[name] || []).slice().forEach(function (fn) {
        try { fn(detail); } catch (e) { if (typeof console !== "undefined" && console.warn) console.warn("[memglow] " + name + " listener failed:", e); }
      });
    },
    last: function (name) { return last[name]; },
  };
}

/** "3 minutes ago" from two instants, in words the caller translates: { key, n } (n absent for "just now"). */
function mgAgo(then, now) {
  var s = Math.max(0, Math.floor((now - then) / 1000));
  if (s < 60) return { key: "shell.justNow" };
  if (s < 3600) return { key: "common.minutesAgo", n: Math.floor(s / 60) };
  if (s < 86400) return { key: "common.hoursAgo", n: Math.floor(s / 3600) };
  return { key: "common.daysAgo", n: Math.floor(s / 86400) };
}

/** The other theme. */
function mgOtherTheme(t) { return t === "light" ? "dark" : "light"; }

/** One step of a count-up: the value shown at progress u (0..1), eased out, whole numbers only. */
function mgCountStep(from, to, u) {
  u = Math.max(0, Math.min(1, u));
  return Math.round(from + (to - from) * (1 - Math.pow(1 - u, 3)));
}

if (typeof module !== "undefined" && module.exports) module.exports = { mgCreateBus: mgCreateBus, mgAgo: mgAgo, mgOtherTheme: mgOtherTheme, mgCountStep: mgCountStep };

(function () {
  "use strict";
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var bus = mgCreateBus();
  var root = document.documentElement;
  var THEME_KEY = "memglow.panel.theme"; // shared with the control panel (public/control.js)
  var mqReduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function reduced() { return !!(mqReduce && mqReduce.matches); }
  function ms(token) {
    // A duration token of tokens.css, in milliseconds (0 under reduced motion).
    if (reduced()) return 0;
    var v = "";
    try { v = getComputedStyle(root).getPropertyValue(token).trim(); } catch (e) { v = ""; }
    var n = parseFloat(v);
    if (!isFinite(n)) return 0;
    return /ms$/.test(v) ? n : n * 1000;
  }

  var motion = {
    reduced: reduced,
    ms: ms,
    /** Plays a one-shot class (shell.css: mg-enter, mg-beat, mg-flash…), removed when it ends. */
    play: function (el, cls) {
      if (!el || !el.classList) return;
      if (reduced()) return;
      el.classList.remove(cls);
      void el.offsetWidth; // restart
      el.classList.add(cls);
      // Ended, or cut short (the element was hidden mid-way): either way the listener goes with it.
      var done = function (e) {
        if (e && e.target !== el) return;
        el.classList.remove(cls); el.removeEventListener("animationend", done); el.removeEventListener("animationcancel", done);
      };
      el.addEventListener("animationend", done);
      el.addEventListener("animationcancel", done);
    },
    /** Children enter one after the other (CSS reads --i). */
    stagger: function (parent, cls) {
      if (!parent) return;
      var kids = parent.children;
      for (var i = 0; i < kids.length; i++) { kids[i].style.setProperty("--i", String(Math.min(i, 12))); motion.play(kids[i], cls || "mg-enter"); }
    },
    /** A number counts up to its value (set at once under reduced motion). */
    countTo: function (el, to, format) {
      if (!el) return;
      format = format || String;
      var from = parseFloat(el.getAttribute("data-n")) || 0, d = ms("--mg-d-4");
      el.setAttribute("data-n", String(to));
      if (!d || from === to || !window.requestAnimationFrame) { el.textContent = format(to); return; }
      var t0 = performance.now();
      (function tick(t) {
        var u = (t - t0) / d;
        el.textContent = format(mgCountStep(from, to, u));
        if (u < 1 && el.getAttribute("data-n") === String(to)) requestAnimationFrame(tick);
      })(t0);
    },
    /** FLIP: `change()` moves things in the DOM, the listed elements glide from where they were. */
    flip: function (els, change) {
      els = Array.prototype.slice.call(els || []);
      var d = ms("--mg-d-3");
      if (!d || !els.length || !els[0].animate) { change(); return; }
      var before = els.map(function (e) { return e.getBoundingClientRect(); });
      change();
      els.forEach(function (e, i) {
        if (!e.isConnected) return;
        var a = e.getBoundingClientRect(), dx = before[i].left - a.left, dy = before[i].top - a.top;
        if (dx || dy) e.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }], { duration: d, easing: "cubic-bezier(.2,.8,.2,1)" });
      });
    },
  };

  /** The page takes the other material, in place: the attribute tokens.css reads, the browser bar's
      colour, the button's state — then the "theme" event, sent synchronously so that the stage
      (public/app.js) re-derives its colours in the same frame. Nothing reloads. */
  function applyTheme(t) {
    root.setAttribute("data-theme", t);
    try {
      var meta = document.querySelector('meta[name="theme-color"]');
      var bg = getComputedStyle(root).getPropertyValue("--mg-bg").trim();
      if (meta && bg) meta.setAttribute("content", bg);
      var b = document.getElementById("mg-theme-toggle");
      if (b) b.setAttribute("aria-pressed", t === "light" ? "true" : "false");
    } catch (e) { /* the bar's colour and the button's state are a courtesy */ }
    bus.emit("theme", { theme: t, live: true });
  }
  var theme = {
    get: function () { return root.getAttribute("data-theme") === "light" ? "light" : "dark"; },
    /** Saves the choice and switches at once. Where the browser can, the two materials cross-fade
        (a view transition — never under reduced motion). */
    set: function (t) {
      t = t === "light" ? "light" : "dark";
      if (t === theme.get()) return;
      try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* kept until the next load only */ }
      if (!reduced() && typeof document.startViewTransition === "function") {
        try {
          // The change is made inside the callback, at once: a slow renderer can never time the
          // transition out half done. Its three promises may reject (skipped, aborted): the theme is
          // already set, there is nothing to report.
          var vt = document.startViewTransition(function () { applyTheme(t); });
          [vt && vt.ready, vt && vt.finished, vt && vt.updateCallbackDone].forEach(function (p) { if (p && p.catch) p.catch(function () { /* skipped or aborted: the theme is already set */ }); });
          return;
        } catch (e) { /* no transition: the change is made at once, below */ }
      }
      applyTheme(t);
    },
    toggle: function () { theme.set(mgOtherTheme(theme.get())); },
  };

  function t(key, params, en) {
    var M = window.MemglowI18n;
    if (M && M.dict && Object.prototype.hasOwnProperty.call(M.dict, key)) return M.t(key, params);
    var entry = en ? en[key] : undefined, str = entry;
    if (entry && typeof entry === "object") str = params && params.n === 1 && entry.one ? entry.one : entry.other || entry.one;
    if (typeof str !== "string") return key;
    return str.replace(/\{(\w+)\}/g, function (m, name) { return params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m; });
  }

  window.memglow = { on: bus.on, emit: bus.emit, last: bus.last, motion: motion, theme: theme, t: t, ago: mgAgo, stage: null };

  function wire() {
    // The browser bar takes the page's colour (the meta is written for the dark theme).
    try {
      var meta = document.querySelector('meta[name="theme-color"]');
      var bg = getComputedStyle(root).getPropertyValue("--mg-bg").trim();
      if (meta && bg) meta.setAttribute("content", bg);
    } catch (e) { /* the static value stays */ }
    var b = document.getElementById("mg-theme-toggle");
    if (b) {
      b.setAttribute("aria-pressed", theme.get() === "light" ? "true" : "false");
      b.addEventListener("click", theme.toggle);
    }
    // The stage's own Background choice: "Light" is the paper theme, any other preset the ink one.
    bus.on("stage:background", function (d) { if (d) theme.set(d.light ? "light" : "dark"); });
    // A note is open / closed: one class on <body>, so every area's stylesheet can answer.
    bus.on("note:open", function () { document.body.classList.add("mg-note-open"); });
    bus.on("note:close", function () { document.body.classList.remove("mg-note-open"); });
    bus.on("graph:ready", function () { document.body.classList.add("mg-ready"); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
