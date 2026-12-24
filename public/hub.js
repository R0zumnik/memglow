/*!
 * memglow — Settings drawer ("Souffle" shell, 0.7.9). MIT License.
 *
 * Since the graph fills the first screen, the forms that were tiles under it in 0.7.7 (the groups
 * of the memory, the AI settings) and the two tiles still under it (Memory cost, the assistant)
 * had no door one could see. This drawer is that door: three sections —
 *   groups     Groups and folders   the form of public/zones.js (#mg-zones)
 *   ai         AI                   the form of public/setup.js (#mg-llmset): the automatic work, then the
 *                                   on-demand assistant; at its foot, the doors to what they produce
 *   display    Display              the stage's own settings (memglow.stage.settings())
 * Until 0.7.12 there was a fourth, "assistant" (two doors and a paragraph): that name, in an old
 * link, a saved tab or memglow.hub.open("assistant"), now opens AI (HUB_ALIAS).
 * It owns no data and calls no API: zones.js and setup.js keep loading and saving their own forms
 * (same requests as 0.7.7), asked through the buttons they already listen to (#mem-zones,
 * #mem-llmset). A form shown by its owner (first run, the "#ai-settings" link of the panel, step 3
 * of the set-up) opens the drawer on its section; one closed by its owner closes the drawer.
 * On the bus: memglow.hub.open(section?) / .close() / .section(), and the event "hub"
 * ({ open, section }) each time it opens or closes. It is the only Settings there is: the stage's
 * gear, memglow.stage.settings() and the phone's Settings tab all open it (0.7.11).
 */
var HUB_SECTIONS = ["groups", "ai", "display"];
var HUB_ALIAS = { assistant: "ai", folders: "groups" };
/** The section to show: the asked one when it exists, else the last one shown, else the first. */
function hubSection(asked, last) {
  var known = function (s) { return Object.prototype.hasOwnProperty.call(HUB_ALIAS, s) ? HUB_ALIAS[s] : s; };
  asked = known(asked); last = known(last);
  if (HUB_SECTIONS.indexOf(asked) >= 0) return asked;
  return HUB_SECTIONS.indexOf(last) >= 0 ? last : HUB_SECTIONS[0];
}
/** The tab an arrow key lands on (wraps), or null for another key. */
function hubArrow(current, key) {
  var i = HUB_SECTIONS.indexOf(current), n = HUB_SECTIONS.length;
  if (i < 0) return null;
  if (key === "ArrowRight" || key === "ArrowDown") return HUB_SECTIONS[(i + 1) % n];
  if (key === "ArrowLeft" || key === "ArrowUp") return HUB_SECTIONS[(i + n - 1) % n];
  if (key === "Home") return HUB_SECTIONS[0];
  if (key === "End") return HUB_SECTIONS[n - 1];
  return null;
}
/* Display, level one: a mood sets several values at once. The keys are the stage's own controls
   (#mem-<id>): "Balanced" is what a fresh install shows. Theme, language and "follow the activity"
   are not part of a mood — they are essentials, set one by one. Names are in both: a mood sets
   them, the row under it changes them alone. */
var HUB_PRESETS = {
  calm: { lueur: 0.6, noms: "aucun", liens: "masques", "opacite-liens": 0.8, rotation: false, influx: false, vitesse: 0.6 },
  balanced: { lueur: 0.9, noms: "aucun", liens: "masques", "opacite-liens": 1, rotation: true, influx: false, vitesse: 1 },
  detailed: { lueur: 1.1, noms: "tous", liens: "visibles", "opacite-liens": 1.5, rotation: true, influx: true, vitesse: 1 }
};
/** The mood whose values all equal the current ones ("calm", "balanced", "detailed"), else null (custom). */
function hubPresetMatch(values, presets) {
  presets = presets || HUB_PRESETS;
  var names = Object.keys(presets);
  for (var i = 0; i < names.length; i++) {
    var p = presets[names[i]], ok = true;
    Object.keys(p).forEach(function (k) {
      var a = p[k], b = values ? values[k] : undefined;
      if (typeof a === "number") { if (!(typeof b === "number" && Math.abs(a - b) < 0.051)) ok = false; }
      else if (a !== b) ok = false;
    });
    if (ok) return names[i];
  }
  return null;
}
if (typeof module !== "undefined" && module.exports) module.exports = { HUB_SECTIONS: HUB_SECTIONS, hubSection: hubSection, hubArrow: hubArrow, HUB_PRESETS: HUB_PRESETS, hubPresetMatch: hubPresetMatch, HUB_ALIAS: HUB_ALIAS };

(function () {
  "use strict";
  if (typeof document === "undefined") return;
  var hub = document.getElementById("mg-hub");
  if (!hub) return;
  var BUS = window.memglow || null;
  var $ = function (id) { return document.getElementById(id); };
  var panel = $("mg-hub-panel"), body = $("mg-hub-body");
  var tabs = {}, panes = {};
  HUB_SECTIONS.forEach(function (s) { tabs[s] = $("mg-hub-tab-" + s); panes[s] = $("mg-hub-" + s); });
  // The forms two sections hold, and the button their owner listens to (it loads the form, then shows it).
  var FORMS = { groups: { tile: $("mg-zones"), ask: $("mem-zones") }, ai: { tile: $("mg-llmset"), ask: $("mem-llmset") } };
  // The section last shown comes back at the next visit, on this device: a comfort, not a setting
  // (the stage keeps the settings themselves, and saves them on the instance).
  var KEY_LAST = "memglow.hub.section";
  function recall() { try { return window.localStorage.getItem(KEY_LAST); } catch (e) { return null; } }
  function remember(s) { try { window.localStorage.setItem(KEY_LAST, s); } catch (e) { /* private browsing: forgotten at the next load */ } }
  var current = null, last = recall(), opener = null, selecting = false;
  // A form this drawer asked for answers later (its owner fetches it first). If the reader has moved
  // to another section meanwhile, that answer must not pull them back (see the observer below).
  var asked = {};
  var T = function (key, en) {
    if (BUS && typeof BUS.t === "function") return BUS.t(key, null, en);
    var M = window.MemglowI18n;
    return M && M.dict && Object.prototype.hasOwnProperty.call(M.dict, key) ? M.t(key) : en;
  };
  function reduced() {
    if (BUS && BUS.motion && typeof BUS.motion.reduced === "function") return BUS.motion.reduced();
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function isOpen() { return !hub.hidden; }
  /** The stage's own Settings (a popover, a sheet on a phone) never stay open under the drawer. */
  function closeOptions() {
    var o = $("mem-options");
    if (!o || !o.open) return;
    if (BUS && BUS.stage && typeof BUS.stage.settings === "function") BUS.stage.settings(false); else o.open = false;
  }
  /** At the foot of AI: what the assistant says now and the door to its proposals, only while it is on. */
  function paintAssistant() {
    var tile = $("mg-ai"), state = $("mg-hub-ai-state"), go = $("mg-hub-ai-open");
    if (!state || !go) return;
    var live = tile ? $("mg-ai-status") : null;
    var text = tile ? (live ? String(live.textContent || "").trim() : "") : "";
    state.textContent = text;
    state.hidden = !text;
    go.hidden = !tile;
  }
  function select(section, focus) {
    section = hubSection(section, last);
    selecting = true;
    HUB_SECTIONS.forEach(function (s) {
      var on = s === section;
      if (tabs[s]) { tabs[s].setAttribute("aria-selected", on ? "true" : "false"); tabs[s].tabIndex = on ? 0 : -1; }
      if (panes[s]) {
        var was = !panes[s].hidden;
        panes[s].hidden = !on;
        panes[s].classList.toggle("mg-hub__pane--in", on && !was);
      }
    });
    current = last = section;
    if (isOpen()) remember(section);
    if (body) body.scrollTop = 0;
    var f = FORMS[section];
    // Its owner loads the form (fresh values at each visit) and shows it; see the observer below.
    if (f && f.tile && f.tile.hidden && f.ask) { asked[section] = true; f.ask.click(); }
    if (section === "ai") paintAssistant();
    // The mood is read from the controls each time the tab is shown: the stage sets them without events.
    if (section === "display") paintDisplay();
    if (tabs[section] && tabs[section].scrollIntoView) { try { tabs[section].scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (e) { /* old browser */ } }
    if (focus && tabs[section]) tabs[section].focus({ preventScroll: true });
    selecting = false;
  }
  function open(section) {
    var was = isOpen();
    if (!was) {
      var a = document.activeElement;
      opener = a && a !== document.body && !hub.contains(a) ? a : null;
      closeOptions();
      hub.hidden = false;
      document.body.classList.add("mg-hub-open");
    }
    select(section, !was);
    if (!was && BUS && BUS.emit) BUS.emit("hub", { open: true, section: current });
  }
  function close() {
    if (!isOpen()) return;
    hub.hidden = true;
    current = null;
    // Each form is asked again from its owner at the next visit: fresh values, and its owner shows it.
    Object.keys(FORMS).forEach(function (k) { if (FORMS[k].tile) FORMS[k].tile.hidden = true; });
    document.body.classList.remove("mg-hub-open");
    var back = opener && document.contains(opener) && opener.getClientRects().length ? opener : $("mg-hub-open");
    opener = null;
    if (back && back.getClientRects().length) back.focus({ preventScroll: true });
    if (BUS && BUS.emit) BUS.emit("hub", { open: false });
  }
  /** Out of the drawer, to a tile under the first screen (Memory cost, the assistant). */
  function goTo(id) {
    var t = $(id === "assistant" ? "mg-ai" : "mg-" + id);
    close();
    if (!t) return;
    var scroll = function () { try { t.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); } catch (e) { t.scrollIntoView(); } };
    if (window.requestAnimationFrame) window.requestAnimationFrame(scroll); else scroll();
  }

  HUB_SECTIONS.forEach(function (s) {
    if (!tabs[s]) return;
    tabs[s].addEventListener("click", function () { select(s, false); });
    tabs[s].addEventListener("keydown", function (e) {
      var to = hubArrow(s, e.key);
      if (!to) return;
      e.preventDefault();
      select(to, true);
    });
  });
  var doorBtn = $("mg-hub-open"), closeBtn = $("mg-hub-close"), scrim = $("mg-hub-scrim");
  if (doorBtn) doorBtn.addEventListener("click", function () { open(); });
  // One door: the stage's gear opens this drawer too (on the section last shown), not a popover that
  // only listed the drawer's four sections again. Its <details> never opens while the drawer exists.
  var gear = $("mem-options") && $("mem-options").querySelector ? $("mem-options").querySelector("summary") : null;
  if (gear) gear.addEventListener("click", function (e) { e.preventDefault(); open(); });
  if (closeBtn) closeBtn.addEventListener("click", close);
  if (scrim) scrim.addEventListener("click", close);
  var assist = $("mem-assist");
  if (assist) assist.addEventListener("click", function () { open("ai"); });
  var gearDisplay = $("mem-display");
  if (gearDisplay) gearDisplay.addEventListener("click", function () { open("display"); });
  hub.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-hub-goto], [data-hub-tab], [data-hub-click]") : null;
    if (!t) return;
    if (t.hasAttribute("data-hub-goto")) goTo(t.getAttribute("data-hub-goto"));
    else if (t.hasAttribute("data-hub-tab")) select(t.getAttribute("data-hub-tab"), true);
    else { var b = $(t.getAttribute("data-hub-click")); close(); if (b) b.click(); }
  });
  // Escape closes the drawer first (before the note or the stage's Settings), and Tab stays in it.
  document.addEventListener("keydown", function (e) {
    if (!isOpen()) return;
    if (e.key === "Escape" || e.key === "Esc") { e.stopImmediatePropagation(); e.preventDefault(); close(); return; }
    if (e.key !== "Tab" || !panel) return;
    var f = Array.prototype.filter.call(panel.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex="0"]'), function (el) {
      return !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0;
    });
    if (!f.length) return;
    var first = f[0], lastEl = f[f.length - 1], a = document.activeElement;
    if (e.shiftKey && (a === first || !panel.contains(a))) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && (a === lastEl || !panel.contains(a))) { e.preventDefault(); first.focus(); }
  }, true);

  // A form shown by its owner opens the drawer on its section; hidden by its owner ("Close",
  // "Not now") while it is the section in view, it closes the drawer.
  if (window.MutationObserver) {
    Object.keys(FORMS).forEach(function (s) {
      var tile = FORMS[s].tile;
      if (!tile) return;
      new MutationObserver(function () {
        if (!tile.hidden) {
          var mine = !!asked[s];
          asked[s] = false;
          // Our own request, answered after the reader chose another tab: the form waits, hidden, for the next visit.
          if (mine && isOpen() && current !== s) { tile.hidden = true; return; }
          if (current !== s) open(s);
        } else if (current === s && !selecting) close();
      }).observe(tile, { attributes: true, attributeFilter: ["hidden"] });
      if (!tile.hidden) open(s);
    });
  }
  // The assistant's own status line changes while the drawer shows its card.
  var st = $("mg-ai-status");
  if (st && window.MutationObserver) new MutationObserver(function () { if (current === "ai") paintAssistant(); }).observe(st, { childList: true, characterData: true, subtree: true });
  document.addEventListener("memglow:language", function () { if (current === "ai") paintAssistant(); });

  /* ---- Display, in two levels ----
     The stage (public/app.js) owns every control and listens to it by id, saves it, applies it. Here the
     same nodes are moved into the drawer — essentials first, the rest folded under "Advanced" — and a mood
     sets several of them by firing the event each one already listens to: instant, saved as today. */
  var display = { ready: false };
  function ctl(id) { return $("mem-" + id); }
  function readValues() {
    var v = {}, num = function (id) { var e = ctl(id); return e ? parseFloat(e.value) : NaN; };
    v.lueur = num("lueur"); v["opacite-liens"] = num("opacite-liens"); v.vitesse = num("vitesse");
    v.noms = ctl("noms") ? ctl("noms").value : undefined;
    v.liens = ctl("liens") ? ctl("liens").value : undefined;
    v.rotation = ctl("rotation") ? !!ctl("rotation").checked : undefined;
    v.influx = ctl("influx") ? !!ctl("influx").checked : undefined;
    return v;
  }
  function fire(el, type) {
    var ev;
    try { ev = new Event(type, { bubbles: true }); } catch (e) { ev = document.createEvent("Event"); ev.initEvent(type, true, false); }
    el.dispatchEvent(ev);
  }
  function setCtl(id, val) {
    var e = ctl(id);
    if (!e) return;
    if (typeof val === "boolean") { if (e.checked === val) return; e.checked = val; fire(e, "change"); }
    else if (e.type === "range") { e.value = String(val); fire(e, "input"); }
    else { if (e.value === String(val)) return; e.value = String(val); fire(e, "change"); }
  }
  function applyPreset(name) {
    var p = HUB_PRESETS[name];
    if (!p) return;
    Object.keys(p).forEach(function (k) { setCtl(k, p[k]); });
    paintDisplay();
  }
  function paintDisplay() {
    if (!display || !display.ready) return;
    var m = hubPresetMatch(readValues());
    Array.prototype.forEach.call(hub.querySelectorAll("[data-preset]"), function (b) { b.setAttribute("aria-checked", b.getAttribute("data-preset") === m ? "true" : "false"); });
    var note = $("mg-set-note");
    if (note) note.textContent = T("settings.presetNote." + (m || "custom"), m ? "" : "Your own mix.");
    var th = BUS && BUS.theme && BUS.theme.get ? BUS.theme.get() : document.documentElement.getAttribute("data-theme");
    Array.prototype.forEach.call(hub.querySelectorAll("[data-theme-pick]"), function (b) { b.setAttribute("aria-checked", b.getAttribute("data-theme-pick") === th ? "true" : "false"); });
    paintInkBackground(th);
  }
  /** "Theme" is the one setting for paper or ink. The old Background list, under Advanced, only picks
      WHICH ink (deep, plain, night): its "Light" entry is the Paper theme, so it is not offered there,
      and the list rests while the page is on paper. */
  function paintInkBackground(th) {
    var f = ctl("fond");
    if (!f || !f.options) return;
    var paper = th === "light" || f.value === "clair";
    Array.prototype.forEach.call(f.options, function (o) { if (o.value === "clair") { o.hidden = !paper; o.disabled = !paper; } });
    f.disabled = paper;
    var row = f.closest ? f.closest("label") : null;
    if (row && row.classList) row.classList.toggle("mem-reglage--rest", paper);
  }
  /** Paper = the stage's "Light" background (core.js then switches the page); ink = any other one. */
  function pickTheme(t) {
    var f = ctl("fond");
    if (!f) { if (BUS && BUS.theme) BUS.theme.set(t); return; }
    if (t === "light") { if (f.value !== "clair") { f.value = "clair"; fire(f, "change"); } }
    else if (f.value === "clair") { f.value = "profond"; fire(f, "change"); }
    paintDisplay();
  }
  (function setupDisplay() {
    var essentials = $("mg-set-slot-essentials"), adv = $("mg-set-slot-advanced"), tools = $("mg-set-slot-tools");
    var corps = $("mem-options-corps");
    if (!essentials || !adv || !tools || !corps) return;
    ["noms", "suivre", "rotation", "langue"].forEach(function (id) {
      var e = ctl(id), l = e && e.closest ? e.closest("label") : null;
      if (l) essentials.appendChild(l);
    });
    Array.prototype.slice.call(corps.querySelectorAll(".mem-options__section")).forEach(function (f) { adv.appendChild(f); });
    Array.prototype.slice.call(corps.children).forEach(function (c) {
      if (c.classList.contains("mem-options__boutons") || c.classList.contains("mem-options__aide")) tools.appendChild(c);
    });
    display.ready = true;
    Array.prototype.forEach.call(hub.querySelectorAll("[data-preset]"), function (b) { b.addEventListener("click", function () { applyPreset(b.getAttribute("data-preset")); }); });
    Array.prototype.forEach.call(hub.querySelectorAll("[data-theme-pick]"), function (b) { b.addEventListener("click", function () { pickTheme(b.getAttribute("data-theme-pick")); }); });
    var pane = $("mg-hub-display");
    // Any control (here or advanced) repaints the mood; a button that leaves the stage in a new view closes the drawer.
    if (pane) {
      pane.addEventListener("input", function () { paintDisplay(); });
      pane.addEventListener("change", function () { paintDisplay(); });
      pane.addEventListener("click", function (e) {
        var b = e.target && e.target.closest ? e.target.closest("#mem-recentrer, #mem-reorganiser") : null;
        if (b) window.setTimeout(close, 0);
      });
    }
    if (BUS && BUS.on) BUS.on("theme", paintDisplay);
    // The stage restores the saved view after this file's first paint (it waits for /api/view) and
    // sets its controls without firing events: repaint when it says so (replayed if it came first).
    if (BUS && BUS.on) BUS.on("stage:settings", paintDisplay, true);
    document.addEventListener("memglow:language", paintDisplay);
    paintDisplay();
  })();

  if (BUS) BUS.hub = { open: open, close: close, preset: applyPreset, section: function () { return current; } };
})();
