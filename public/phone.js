/*! memglow — MIT License */
/* The phone layout's own behaviour (area: phone — docs/DESIGN-DIRECTION.md). The sheet, the search
   fold and the back button still live in public/app.js (setupSheet, setupSearchFold,
   setupBackClose); what the redesign adds for a phone goes here, on the bus (public/core.js).
   Foundation version: one class on <body> while the phone layout applies, kept in step with the
   same media query as app.js (COMPACT_QUERY) so phone.css and this file agree. */

var PHONE_QUERY = "(max-width: 640px), (max-height: 500px) and (orientation: landscape)";

if (typeof module !== "undefined" && module.exports) module.exports = { PHONE_QUERY: PHONE_QUERY };

(function () {
  "use strict";
  if (typeof window === "undefined" || !window.matchMedia || !document.body) return;
  var mq = window.matchMedia(PHONE_QUERY);
  function apply() { document.body.classList.toggle("mg-phone", mq.matches); }
  apply();
  if (mq.addEventListener) mq.addEventListener("change", apply);
  else if (mq.addListener) mq.addListener(apply);
})();
