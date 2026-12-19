/*! memglow — viewer: resolves light or dark before the first paint (no flash). MIT.
 * One choice for the viewer and the control panel (the panel's key, kept). Without a choice: the
 * stage's saved "Light" background means paper, else the system setting decides. The attribute is
 * always written here, so the stylesheets and public/app.js read one resolved value. */
(function () {
  var t = null;
  try {
    t = localStorage.getItem("memglow.panel.theme");
    if (t !== "light" && t !== "dark") t = localStorage.getItem("memglow.fond") === "clair" ? "light" : null;
  } catch (e) { t = null; }
  if (t !== "light" && t !== "dark") {
    t = "dark";
    try { if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) t = "light"; } catch (e) { /* dark */ }
  }
  document.documentElement.setAttribute("data-theme", t);
})();
