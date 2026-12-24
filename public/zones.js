/*!
 * memglow — Protected groups (first-run screen and Settings). MIT License.
 *
 * "Your groups" (was "What are your big themes?"): the big groups found in the notes (folders, `theme:` keys), each with
 * its display name, the folders of the disk its notes live in (always in view: this is where one
 * looks for them) and a "Protect" switch. Saved on the memglow server (PUT /api/zones, same guard as
 * the saved view: memglow's header + same origin), validated there. A protected group is never
 * crossed by the assistant: no note moved in or out, no note created in another group, no `theme`
 * changed. Renaming only changes how the group is shown; notes are never touched.
 * Shown by itself at first run (nothing defined yet); later from Settings → "Groups and folders".
 * Every text that comes from the server goes through zEsc() before innerHTML.
 */

function zEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

/* ---- i18n (public/i18n.js, public/i18n/<code>.json) ----
   Same approach as app.js/cost.js/assistant.js: a small English copy of the keys this file renders,
   used when window.MemglowI18n is not available (Node tests, or before the page language loads),
   kept in sync with public/i18n/en.json by a test. The static texts of the screen (title, intro,
   buttons) live in index.html (data-i18n) and are translated by i18n.js directly. */
var EN_ZONES = {
  "zones.none": "No group is configured.", "zones.protect": "Protect",
  "zones.notesCount": { one: "{n} note", other: "{n} notes" }, "zones.folders": "Folders",
  "zones.noFolder": "No folder: these notes are at the root of your memory.",
  "zones.labelAria": "Display name of the group {id}",
  "zones.statusConfig": "Defined in memglow.config.json — saving here overrides it.",
  "zones.statusSaved": "Saved on this memglow instance.", "zones.statusNone": "Nothing protected yet: choose and save.",
  "zones.unreachable": "Could not reach memglow: reload the page.", "zones.saving": "Saving…",
  "zones.refused": "memglow refused these values.", "zones.savedReload": "Saved. Reloading to show the new names…",
  "zones.notSaved": "Not saved: {error}",
  "zones.foldLine": { one: "{n} group found in your notes: {list}.", other: "{n} groups found in your notes: {list}." },
  "zones.choose": "Choose what to protect",
  "common.reload": "Reload", "common.retry": "Retry",
  "error.connectionLost": "Connection lost. Check your network and retry.",
  "error.unauthorized": "Unauthorized. Reload the page to sign in again.",
  "error.serverError": "Server error. Please retry."
};
function resolveTextZones(dict, key, params) {
  var entry = dict ? dict[key] : undefined;
  if (entry === undefined || entry === null) return key;
  var str = entry;
  if (typeof entry === "object") {
    var n = params && typeof params.n === "number" ? params.n : null;
    var hasOne = Object.prototype.hasOwnProperty.call(entry, "one");
    var hasOther = Object.prototype.hasOwnProperty.call(entry, "other");
    str = n === 1 && hasOne ? entry.one : hasOther ? entry.other : hasOne ? entry.one : key;
  }
  if (typeof str !== "string") return key;
  if (!params) return str;
  return str.replace(/\{(\w+)\}/g, function (m, name) {
    return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m;
  });
}
function defaultZonesT(key, params) {
  var M = typeof window !== "undefined" && window.MemglowI18n;
  if (M && M.dict && Object.prototype.hasOwnProperty.call(M.dict, key)) return M.t(key, params);
  return resolveTextZones(EN_ZONES, key, params);
}

/* Shared error banner: same trio as public/app.js (see its longer comment for the full rule),
   duplicated here — this file is an independent <script>, not a module. */
function mgBannerKind(err) {
  if (err && (err.mgStatus === 401 || err.mgStatus === 403)) return "auth";
  if (err && err.mgStatus) return "server";
  return "network";
}
function mgErrorBanner(els, kind, T, retry) {
  if (!els || !els.root || !els.msg || !els.btn) return;
  var key = kind === "auth" ? "error.unauthorized" : kind === "server" ? "error.serverError" : "error.connectionLost";
  els.msg.textContent = T(key);
  var canRetry = kind !== "auth" && typeof retry === "function";
  els.btn.textContent = T(canRetry ? "common.retry" : "common.reload");
  els.btn.onclick = canRetry ? retry : function () {
    if (typeof window !== "undefined" && window.location) window.location.reload();
  };
  els.root.hidden = false;
}
function mgClearBanner(els) {
  if (els && els.root) els.root.hidden = true;
}

var FOLDER_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
/**
 * The rows of the form. `z` = GET /api/zones. Not defined yet: every group holding notes is ticked.
 * `T` defaults to the page language. `current` (optional): what the form holds right now
 * ({ protected: [ids], labels: { id: typed text } }), kept when the page language changes.
 */
function zonesRender(z, T, current) {
  T = T || defaultZonesT;
  var themes = (z && z.themes) || [];
  if (!themes.length) return '<p class="mg-cost__empty">' + zEsc(T("zones.none")) + '</p>';
  var prot = (z && z.defined) ? (z.protected || []) : themes.filter(function (t) { return t.notes > 0; }).map(function (t) { return t.id; });
  if (current) prot = current.protected || [];
  var typed = (current && current.labels) || {};
  return '<ul class="mg-zones__list">' + themes.map(function (t) {
    var color = /^#[0-9A-Fa-f]{6}$/.test(String(t.color || "")) ? t.color : "#A9C9BF";
    // The folders come as the paths that tell this group from the others ("project/home", not four
    // times "project"); "+ n" when there are more than the ones listed.
    var list = (t.folders || []).map(function (f) { return '<li>' + FOLDER_ICON + zEsc(f) + '</li>'; }).join("") +
      (t.foldersMore > 0 ? '<li class="mg-zones__more">+ ' + zEsc(String(Math.round(t.foldersMore))) + '</li>' : "");
    var folders = list ? '<div class="mg-zones__folders"><span>' + zEsc(T("zones.folders")) + '</span><ul>' + list + '</ul></div>'
      : t.notes > 0 ? '<p class="mg-zones__folders">' + zEsc(T("zones.noFolder")) + '</p>' : "";
    var shown = Object.prototype.hasOwnProperty.call(typed, t.id) ? typed[t.id] : t.label;
    return '<li class="mg-zones__row">' +
      '<span class="mg-cost__dot" style="--c:' + color + '"></span>' +
      '<input type="text" class="mg-zones__label" data-theme="' + zEsc(t.id) + '" data-default="' + zEsc(t.defaultLabel) + '" value="' + zEsc(shown) + '" maxlength="40" aria-label="' + zEsc(T("zones.labelAria", { id: t.id })) + '">' +
      '<span class="mg-cost__det">' + zEsc(T("zones.notesCount", { n: t.notes })) + '</span>' + folders +
      '<label class="mem-reglage mem-reglage--case mg-zones__check"><input type="checkbox" role="switch" name="protect" value="' + zEsc(t.id) + '"' + (prot.indexOf(t.id) >= 0 ? " checked" : "") + '> <span>' + zEsc(T("zones.protect")) + '</span></label></li>';
  }).join("") + '</ul>';
}

/**
 * The folded screen's one line: how many groups hold notes, and their names ("5 groups found in
 * your notes: Family, Work, Home, Tech, Archive."). Plain text — the caller sets it as textContent.
 */
function zonesFoldLine(z, T) {
  T = T || defaultZonesT;
  var themes = ((z && z.themes) || []).filter(function (t) { return t.notes > 0; });
  if (!themes.length) themes = (z && z.themes) || [];
  return T("zones.foldLine", { n: themes.length, list: themes.map(function (t) { return t.label; }).join(", ") });
}
/**
 * Folded or whole? Folded only when the screen came up by itself (a first visit, nothing defined
 * yet): there it sat between the title and the graph and left a third of the graph on a laptop.
 * Asked for — Settings, step 3 of the set-up, "Choose what to protect" — it is whole.
 */
function zonesFolded(asked, defined) { return !asked && !defined; }

/** What the form sends: { protected: [ids], labels: { id: label } } (labels that differ from the default). */
function zonesCollect(boxes, inputs) {
  var out = { protected: [], labels: {} };
  Array.prototype.forEach.call(boxes || [], function (b) { if (b.checked) out.protected.push(b.value); });
  Array.prototype.forEach.call(inputs || [], function (i) {
    var v = String(i.value || "").replace(/\s+/g, " ").trim();
    var id = i.getAttribute("data-theme"), def = i.getAttribute("data-default");
    if (v && v !== def) out.labels[id] = v.slice(0, 40);
  });
  return out;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { zEsc: zEsc, zonesRender: zonesRender, zonesCollect: zonesCollect, zonesFoldLine: zonesFoldLine, zonesFolded: zonesFolded, EN_ZONES: EN_ZONES, resolveTextZones: resolveTextZones, defaultZonesT: defaultZonesT, mgBannerKind: mgBannerKind, mgErrorBanner: mgErrorBanner, mgClearBanner: mgClearBanner };
}

(function () {
  "use strict";
  if (typeof document === "undefined") return;
  var root = document.getElementById("mg-zones");
  if (!root) return;
  var api = root.getAttribute("data-api");
  var form = document.getElementById("mg-zones-form");
  var body = document.getElementById("mg-zones-body");
  var status = document.getElementById("mg-zones-status");
  var later = document.getElementById("mg-zones-later");
  var pli = document.getElementById("mg-zones-pli"), pliTexte = document.getElementById("mg-zones-pli-texte");
  var choisir = document.getElementById("mg-zones-choisir"), pliLater = document.getElementById("mg-zones-pli-later");
  var open = document.getElementById("mem-zones");
  var LATER_KEY = "memglow.zonesLater";
  var T = defaultZonesT;
  // Shared with app.js/cost.js/assistant.js — same three elements in index.html.
  var banner = { root: document.getElementById("mg-banner"), msg: document.getElementById("mg-banner-msg"), btn: document.getElementById("mg-banner-btn") };
  var last = null, lastStatus = null; // last GET /api/zones; last status line [key, params, bad]

  function say(key, params, bad) {
    lastStatus = [key, params, bad];
    status.textContent = T(key, params);
    status.className = "mg-zones__status" + (bad ? " mg-zones__status--bad" : "");
  }
  /** One line (the screen came up by itself) or the whole form. */
  function plier(oui) {
    root.classList.toggle("mg-zones--plie", !!oui);
    if (pli) pli.hidden = !oui;
    if (oui && pliTexte && last) pliTexte.textContent = zonesFoldLine(last, T);
  }
  function load(show) {
    return fetch(api, { credentials: "same-origin" }).then(function (r) {
      if (!r.ok) { var e = new Error(String(r.status)); e.mgStatus = r.status; throw e; }
      mgClearBanner(banner);
      return r.json();
    }).then(function (z) {
      last = z;
      body.innerHTML = zonesRender(z, T);
      var postponed = false;
      try { postponed = window.sessionStorage.getItem(LATER_KEY) === "1"; } catch (e) { postponed = false; }
      // While the first-run set-up is pending, it opens this screen itself as its step 3.
      var setupPending = false;
      try { setupPending = JSON.parse(document.getElementById("memglow-config").textContent).setupPending === true; } catch (e) { setupPending = false; }
      if (show || (!z.defined && !postponed && !setupPending)) {
        plier(zonesFolded(show, z.defined));
        root.hidden = false;
        say(z.defined ? (z.source === "config" ? "zones.statusConfig" : "zones.statusSaved") : "zones.statusNone", null, false);
      }
    }).catch(function (e) {
      if (show) { plier(false); root.hidden = false; say("zones.unreachable", null, true); }
      // A confirmed auth failure also blocks every other request on the page, so it gets the
      // global banner even on the silent background check (show=false, the very first load before
      // the user ever opens "Groups and folders") — a plain network hiccup there stays quiet: nothing
      // is lost (the first-run screen just does not pop up yet), and an explicit "Groups and folders"
      // click already shows zones.unreachable above.
      if (mgBannerKind(e) === "auth") mgErrorBanner(banner, "auth", T);
    });
  }
  /** What the form holds right now, as typed (for a redraw in another language). */
  function formState() {
    var out = { protected: [], labels: {} };
    Array.prototype.forEach.call(form.querySelectorAll('input[name="protect"]'), function (b) { if (b.checked) out.protected.push(b.value); });
    Array.prototype.forEach.call(form.querySelectorAll(".mg-zones__label"), function (i) { out.labels[i.getAttribute("data-theme")] = String(i.value || ""); });
    return out;
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var data = zonesCollect(form.querySelectorAll('input[name="protect"]'), form.querySelectorAll(".mg-zones__label"));
    say("zones.saving", null, false);
    fetch(api, {
      method: "PUT", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Memglow": "1" },
      body: JSON.stringify(data),
    }).then(function (r) {
      if (!r.ok) { var e = new Error(r.status === 400 ? T("zones.refused") : "HTTP " + r.status); e.mgStatus = r.status; throw e; }
      mgClearBanner(banner);
      say("zones.savedReload", null, false);
      setTimeout(function () { window.location.reload(); }, 600);
    }).catch(function (err) {
      say("zones.notSaved", { error: (err && err.message) || String(err) }, true);
      if (mgBannerKind(err) === "auth") mgErrorBanner(banner, "auth", T);
    });
  });
  function plusTard() {
    try { window.sessionStorage.setItem(LATER_KEY, "1"); } catch (e) { /* private mode */ }
    root.hidden = true;
    document.dispatchEvent(new CustomEvent("memglow:zones-done"));
  }
  later.addEventListener("click", plusTard);
  if (pliLater) pliLater.addEventListener("click", plusTard);
  if (choisir) choisir.addEventListener("click", function () {
    plier(false);
    var premier = form.querySelector("input");
    if (premier && premier.focus) premier.focus();
  });
  // The tab of the drawer is an explicit ask too: the folders are in view, whatever opened the drawer.
  var tab = document.getElementById("mg-hub-tab-groups");
  if (tab && tab.addEventListener) tab.addEventListener("click", function () { if (pli && !pli.hidden) plier(false); });
  // Step 3 of the first-run set-up (public/setup.js).
  document.addEventListener("memglow:zones-open", function () {
    load(true).then(function () { if (root.scrollIntoView) root.scrollIntoView({ behavior: "smooth", block: "start" }); });
  });
  if (open) open.addEventListener("click", function () {
    load(true).then(function () { if (root.scrollIntoView) root.scrollIntoView({ behavior: "smooth", block: "start" }); });
  });
  // The page language changed (public/i18n.js): redraw the rows, keeping what the form holds.
  document.addEventListener("memglow:language", function () {
    if (last) body.innerHTML = zonesRender(last, T, formState());
    if (lastStatus) say(lastStatus[0], lastStatus[1], lastStatus[2]);
    if (pli && !pli.hidden && pliTexte && last) pliTexte.textContent = zonesFoldLine(last, T);
  });
  load(false);
})();
