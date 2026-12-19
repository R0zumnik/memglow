/*! memglow — MIT License */
/* The reading experience (area: note — docs/DESIGN-DIRECTION.md). public/app.js still fills the
   note card (#mem-panneau: title, description, linked notes, text); this file owns what the card
   becomes: it listens to "note:open" / "note:close" on the bus (public/core.js) and never reaches
   into the stage. Foundation version: the card takes its theme's colour and enters as a page. */

/** The class that carries a theme's colour (tokens.css derives --th-ink / --th-soft / --th-line from it). */
function noteThemeClass(theme) {
  return "th--" + String(theme || "other").replace(/[^A-Za-z0-9_-]/g, "");
}

if (typeof module !== "undefined" && module.exports) module.exports = { noteThemeClass: noteThemeClass };

(function () {
  "use strict";
  if (typeof window === "undefined" || !window.memglow) return;
  var mg = window.memglow, card = document.getElementById("mem-panneau"), cls = "";
  if (!card) return;
  mg.on("note:open", function (d) {
    if (cls) card.classList.remove(cls);
    cls = noteThemeClass(d && d.theme);
    card.classList.add(cls);
    mg.motion.play(card, "mg-page-in");
  });
})();
