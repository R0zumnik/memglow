/*!
 * memglow — Settings drawer ("Souffle" shell, 0.7.9). MIT License.
 *
 * Since the graph fills the first screen, the forms that were tiles under it in 0.7.7 (the groups
 * of the memory, the AI settings) and the two tiles still under it (Memory cost, the assistant)
 * had no door one could see. This drawer is that door: four sections —
 *   groups     Groups and folders   the form of public/zones.js (#mg-zones)
 *   ai         AI                   the form of public/setup.js (#mg-llmset)
 *   assistant  Assistant            where Memory cost and the assistant's proposals are
 *   display    Display              the stage's own settings (memglow.stage.settings())
 * It owns no data and calls no API: zones.js and setup.js keep loading and saving their own forms
 * (same requests as 0.7.7), asked through the buttons they already listen to (#mem-zones,
 * #mem-llmset). A form shown by its owner (first run, the "#ai-settings" link of the panel, step 3
 * of the set-up) opens the drawer on its section; one closed by its owner closes the drawer.
 * On the bus: memglow.hub.open(section?) / .close() / .section().
 */
var HUB_SECTIONS = ["groups", "ai", "assistant", "display"];
/** The section to show: the asked one when it exists, else the last one shown, else the first. */
function hubSection(asked, last) {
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
if (typeof module !== "undefined" && module.exports) module.exports = { HUB_SECTIONS: HUB_SECTIONS, hubSection: hubSection, hubArrow: hubArrow };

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
  var current = null, last = null, opener = null, selecting = false;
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
  /** The assistant's card: what it says now, and the one button that fits (go to it, or turn it on). */
  function paintAssistant() {
    var tile = $("mg-ai"), state = $("mg-hub-ai-state"), go = $("mg-hub-ai-open"), enable = $("mg-hub-ai-enable");
    if (!state || !go || !enable) return;
    var live = tile ? $("mg-ai-status") : null;
    var text = tile ? (live ? String(live.textContent || "").trim() : "") : T("hub.assistantOff", "The assistant is off. Turn it on in AI settings.");
    state.textContent = text;
    state.hidden = !text;
    go.hidden = !tile;
    enable.hidden = !!tile;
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
    if (body) body.scrollTop = 0;
    var f = FORMS[section];
    // Its owner loads the form (fresh values at each visit) and shows it; see the observer below.
    if (f && f.tile && f.tile.hidden && f.ask) f.ask.click();
    if (section === "assistant") paintAssistant();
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
  if (closeBtn) closeBtn.addEventListener("click", close);
  if (scrim) scrim.addEventListener("click", close);
  var assist = $("mem-assist");
  if (assist) assist.addEventListener("click", function () { open("assistant"); });
  var display = $("mg-hub-display-open");
  if (display) display.addEventListener("click", function () {
    close();
    if (BUS && BUS.stage && typeof BUS.stage.settings === "function") BUS.stage.settings();
    else { var o = $("mem-options"); if (o) o.open = true; }
  });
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
        if (!tile.hidden) { if (current !== s) open(s); }
        else if (current === s && !selecting) close();
      }).observe(tile, { attributes: true, attributeFilter: ["hidden"] });
      if (!tile.hidden) open(s);
    });
  }
  // The assistant's own status line changes while the drawer shows its card.
  var st = $("mg-ai-status");
  if (st && window.MutationObserver) new MutationObserver(function () { if (current === "assistant") paintAssistant(); }).observe(st, { childList: true, characterData: true, subtree: true });
  document.addEventListener("memglow:language", function () { if (current === "assistant") paintAssistant(); });

  if (BUS) BUS.hub = { open: open, close: close, section: function () { return current; } };
})();
