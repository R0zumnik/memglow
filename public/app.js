/*!
 * memglow — live 3D view of an AI assistant's Markdown memory.
 * MIT License. Uses 3d-force-graph and three.js (MIT), bundled in vendor/memglow-graph.js.
 *
 * Pure, testable pieces first (camera follow, activation envelope, comets, single-note target),
 * then the page: graph loading, live stream (/api/stream), activity journal, note panel.
 */
/* One note is written, read or found: where the camera goes to show it. The note sits in the
   middle; the distance fits the note and its nearest linked notes (already chosen by the caller:
   same group, nearest first), never closer than SUIVI_PLANCHER (a note seen from nearer is a disc
   that hides the others) and never further than SUIVI_PART of the distance of the whole view (from
   further away the note is one dot among five hundred, and nothing was shown).
   tanDemi = tan of half the field of view on the stage's smaller side; distEnsemble = the distance
   of the whole view (cadrage), 0 when unknown. Pure. → { centre: {x,y,z}, distance } or null. */
var SUIVI_PROCHES = 4, SUIVI_PLANCHER = 170, SUIVI_PART = 1 / 3, SUIVI_MARGE = 1.6;
function cadreNote(note, proches, tanDemi, distEnsemble) {
  function ok(p) { return p && isFinite(p.x) && isFinite(p.y) && isFinite(p.z) && typeof p.x === "number"; }
  if (!ok(note)) return null;
  var r = 0;
  (proches || []).filter(ok).slice(0, SUIVI_PROCHES).forEach(function(p) {
    r = Math.max(r, Math.hypot(p.x - note.x, p.y - note.y, p.z - note.z));
  });
  var d = r / (tanDemi > 0 ? tanDemi : Math.tan(25 * Math.PI / 180)) * SUIVI_MARGE;
  var plafond = distEnsemble > 0 ? Math.max(SUIVI_PLANCHER, distEnsemble * SUIVI_PART) : Infinity;
  return { centre: { x: note.x, y: note.y, z: note.z }, distance: Math.min(plafond, Math.max(SUIVI_PLANCHER, d)) };
}
/* Which notes the camera frames for an event. ids = the notes of the event; o = { note(id),
   visible(note), voisins(id) → ids, groupe(note) }. A note that is not on the scene (unknown, no
   position yet, its group hidden) is left out: the camera never flies to an empty place. One note:
   that note first, then its nearest linked notes OF THE SAME GROUP (a hub or the index at the other
   end of the scene must not pull the frame away from it). Several notes: those notes, nothing
   else — their box is the subject. Pure. → { notes: [...], proches: [...] } */
function noeudsSuivis(ids, o) {
  function pose(n) { return n && typeof n.x === "number" && isFinite(n.x) && isFinite(n.y) && isFinite(n.z); }
  var vus = {}, notes = [];
  (ids || []).forEach(function(id) {
    var n = o.note(id);
    if (!pose(n) || vus[n.id] || !o.visible(n)) return;
    vus[n.id] = 1;
    notes.push(n);
  });
  if (notes.length !== 1) return { notes: notes.slice(0, 60), proches: [] };
  var n0 = notes[0], g = o.groupe(n0);
  var proches = (o.voisins(n0.id) || []).map(o.note).filter(function(v) {
    if (!pose(v) || vus[v.id] || !o.visible(v) || o.groupe(v) !== g) return false;
    vus[v.id] = 1;
    return true;
  }).sort(function(a, b) {
    return Math.hypot(a.x - n0.x, a.y - n0.y, a.z - n0.z) - Math.hypot(b.x - n0.x, b.y - n0.y, b.z - n0.z);
  }).slice(0, SUIVI_PROCHES);
  return { notes: notes, proches: proches };
}
/* Is this camera a close-up? A start view must show the memory: a camera that sits inside the
   cloud of notes, or just outside it, opens on a tangle (discs a hand wide, the counters unreadable
   over them). vue = { position: [x,y,z] } or { pos: {x,y,z} }; ensemble = cadrage(…) of the notes
   shown. Close = nearer to the centre of the notes than VUE_PROCHE × the radius holding 95 % of
   them (the whole view stands at about 2.5 × that radius). Unknown → not close: nothing is thrown
   away on a doubt. Pure. */
var VUE_PROCHE = 1.5;
function vueProche(vue, ensemble) {
  if (!vue || !ensemble || !ensemble.centre || !(ensemble.rayon > 0)) return false;
  var p = Array.isArray(vue.position) ? vue.position : vue.pos ? [vue.pos.x, vue.pos.y, vue.pos.z] : null;
  if (!p || !p.every(function(x) { return typeof x === "number" && isFinite(x); })) return false;
  var c = ensemble.centre;
  return Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < VUE_PROCHE * ensemble.rayon;
}
/* One start view is saved for every device. A view framed on a wide computer screen, opened on a
   phone held upright, showed the middle of the memory and cut both sides off; the other way round
   it came back small. A saved view that this device did not set itself (sienne false), that looks
   at the middle of the notes (so: a framing, not a corner someone chose) and that is too tight or
   too loose for this screen is framed again here — and not saved, the other device keeps its own.
   vue = { position, target }; ensemble = cadrage(…) for this screen. Pure. */
var VUE_SERREE = 0.95, VUE_LACHE = 1.3, VUE_CENTREE = 0.6;
function vueACadrer(vue, ensemble, sienne) {
  if (sienne || !vue || !ensemble || !ensemble.centre || !(ensemble.rayon > 0) || !(ensemble.distance > 0)) return false;
  var p = vue.position, t = vue.target, c = ensemble.centre;
  if (!Array.isArray(p) || !Array.isArray(t) || !p.concat(t).every(function(x) { return typeof x === "number" && isFinite(x); })) return false;
  if (Math.hypot(t[0] - c[0], t[1] - c[1], t[2] - c[2]) > VUE_CENTREE * ensemble.rayon) return false;
  var d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
  return d < VUE_SERREE * ensemble.distance || d > VUE_LACHE * ensemble.distance;
}
/* The same view, give or take the rounding of a save? a, b = { position, target }. Pure. */
function memeVue(a, b) {
  if (!a || !b || !Array.isArray(a.position) || !Array.isArray(b.position) || !Array.isArray(a.target) || !Array.isArray(b.target)) return false;
  var e = 0;
  for (var i = 0; i < 3; i++) e += Math.abs(a.position[i] - b.position[i]) + Math.abs(a.target[i] - b.target[i]);
  return e < 0.5;
}
/* A note that could not be fetched, as the sheet shows it: what the graph already knows (its name,
   its group) and why there is no text — "gone" (the server answered 404: removed or archived
   since) or "load" (no answer, or an error). noeud = the graph's node; erreur.mgStatus = the HTTP
   status when there was an answer. Pure. */
function noteEchouee(noeud, erreur) {
  var n = noeud || {};
  return {
    id: n.id, label: n.label || n.id || "", theme: n.theme, subtheme: n.subtheme, description: "",
    outgoing: [], incoming: [], failed: erreur && erreur.mgStatus === 404 ? "gone" : "load"
  };
}
/* The camera has ONE owner: every move the page makes by itself goes through here (the library's
   own flights, cameraPosition with a duration and zoomToFit, are no longer used). The person's
   gestures belong to the orbit controls; a gesture always wins, at once.

   "Home" is the view the person had when the page began to move the camera for them. Whatever
   follows — an event shown, a note opened on top of it, a link taken to another note — ends where
   it began: exactly that view, not a guess at it. A gesture makes the view under the hand the new
   one: there is nothing to go back to any more.

   Modes: "repos" (nothing asked) · "suivi" (showing the notes of an event) · "note" (aimed at a
   note the person opened; held until rentrer) · "retour" (flying home) · "vol" (flying to a view
   that becomes the person's own: the whole memory, a sub-theme they clicked).

   o = { reduit, maintenant() ms, fov() deg, aspect(), lireCamera() → { pos, cible },
         ecrireCamera(pos, cible), pauseRotation(), reprendreRotation(),
         ensemble() → { distance } | null   the whole view (cadrage), to cap how far a follow goes
         cachee() → true while the page is not shown
         pose(raison)                       a "vol" has landed: this view may be remembered
         saut()                             the camera was set without animation }
   Reduced motion: an event never moves the camera; a move the person asked for is made at once. */
function creerSuiviCamera(o) {
  "use strict";
  var TENUE_MS = 5e3, FENETRE_MS = 5e3, SILENCE_MS = 6e3;
  var TEMPS_RESSORT = 0.3, TEMPS_VISEE = 0.24, PAS_MAX = 1 / 30, SAUT_MS = 3e3;
  var MARGE = 1.35, RAYON_MIN = 28, DIST_MIN = 55;
  var actif = true, reduit = !!o.reduit;
  var mode = "repos", raison = "";
  var points = [], proches = [], maison = null, fixe = null, garde = null, appui = null;
  // The view the person had before the page moved the camera for them, kept when a gesture breaks
  // that move half-way: they are left in a close-up they did not choose, and it must not become
  // "home". It stays the view to go back to until they really navigate — a view of their own that
  // is not a close-up (o.proche), or a move they ask for.
  var retenue = null, gardeAuto = false;
  function domicile() {
    if (retenue && !(o.proche && o.proche(lire()))) retenue = null;
    return retenue;
  }
  var dernierEvt = -1e9, silenceJusqua = -1e9, enGeste = false, lecture = false, rotationEnPause = false;
  var pos = null, cible = null;
  var vPos = { x: 0, y: 0, z: 0 }, vCib = { x: 0, y: 0, z: 0 };
  var visPos = null, visCib = null;
  var vVisPos = { x: 0, y: 0, z: 0 }, vVisCib = { x: 0, y: 0, z: 0 };
  var enMouvement = false, dernierTic = -1e9;
  function norme(v) {
    return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  }
  function aPos(n) {
    return n && typeof n.x === "number" && isFinite(n.x) && isFinite(n.y) && isFinite(n.z);
  }
  function copie(p) {
    return { x: p.x, y: p.y, z: p.z };
  }
  function demiAngle() {
    var demiV = (o.fov() || 50) * Math.PI / 360;
    return Math.min(demiV, Math.atan(Math.tan(demiV) * (o.aspect() || 1)));
  }
  // The box of several notes: its centre, and the distance at which its sphere fits the stage.
  function cadre(pts, marge, rayonMin) {
    var mn = { x: Infinity, y: Infinity, z: Infinity }, mx = { x: -Infinity, y: -Infinity, z: -Infinity }, k = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (!aPos(p)) continue;
      k++;
      mn.x = Math.min(mn.x, p.x);
      mn.y = Math.min(mn.y, p.y);
      mn.z = Math.min(mn.z, p.z);
      mx.x = Math.max(mx.x, p.x);
      mx.y = Math.max(mx.y, p.y);
      mx.z = Math.max(mx.z, p.z);
    }
    if (!k) return null;
    var c = { x: (mn.x + mx.x) / 2, y: (mn.y + mx.y) / 2, z: (mn.z + mx.z) / 2 }, r = 0;
    for (var j = 0; j < pts.length; j++) {
      if (!aPos(pts[j])) continue;
      r = Math.max(r, Math.hypot(pts[j].x - c.x, pts[j].y - c.y, pts[j].z - c.z));
    }
    r = Math.max(r, rayonMin);
    return { centre: c, distance: Math.max(DIST_MIN, r / Math.sin(demiAngle()) * marge) };
  }
  function lire() {
    var cam = o.lireCamera();
    return { pos: copie(cam.pos), cible: copie(cam.cible) };
  }
  function ecrire(v) {
    pos = copie(v.pos);
    cible = copie(v.cible);
    o.ecrireCamera(pos, cible);
  }
  // Where an event is looked at from: the direction of the view the person had. The camera slides
  // and comes closer; it does not swing round the scene.
  function directionMaison() {
    var v = maison || lire();
    var d = { x: v.pos.x - v.cible.x, y: v.pos.y - v.cible.y, z: v.pos.z - v.cible.z }, n = norme(d);
    return n > 1e-6 ? { x: d.x / n, y: d.y / n, z: d.z / n, n: n } : { x: 0, y: 0, z: 1, n: 0 };
  }
  function but() {
    if (mode === "retour") return maison;
    if (mode === "note" || mode === "vol") return fixe;
    if (mode !== "suivi") return null;
    var pts = points.map(function(e) { return e.n; }).filter(aPos), f, dir = directionMaison();
    var tout = o.ensemble ? o.ensemble() : null, loin = tout && tout.distance > 0 ? tout.distance : 0;
    if (pts.length === 1) {
      f = cadreNote(pts[0], proches, Math.tan(demiAngle()), loin);
      // Already nearer than that (the person is looking at this corner): the camera only slides.
      if (f && dir.n > 0) f.distance = Math.min(f.distance, Math.max(dir.n, DIST_MIN));
    } else {
      f = cadre(pts, MARGE, RAYON_MIN);
      // Notes far apart: never further away than the whole view, or than the person already was.
      if (f && loin) f.distance = Math.min(f.distance, Math.max(loin, dir.n));
    }
    if (!f) return null;
    return {
      cible: f.centre,
      pos: { x: f.centre.x + dir.x * f.distance, y: f.centre.y + dir.y * f.distance, z: f.centre.z + dir.z * f.distance }
    };
  }
  function amortir(cur, tgt, vit, dt, temps) {
    var omega = 2 / temps, x = omega * dt;
    var e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    ["x", "y", "z"].forEach(function(a) {
      var ch = cur[a] - tgt[a], tmp = (vit[a] + omega * ch) * dt;
      vit[a] = (vit[a] - omega * tmp) * e;
      cur[a] = tgt[a] + (ch + tmp) * e;
    });
  }
  function demarrer() {
    if (!enMouvement) {
      var v = lire();
      pos = v.pos;
      cible = v.cible;
      vPos = { x: 0, y: 0, z: 0 };
      vCib = { x: 0, y: 0, z: 0 };
      visPos = copie(pos);
      visCib = copie(cible);
      vVisPos = { x: 0, y: 0, z: 0 };
      vVisCib = { x: 0, y: 0, z: 0 };
    }
    enMouvement = true;
    if (!rotationEnPause) {
      rotationEnPause = true;
      o.pauseRotation();
    }
  }
  function auRepos() {
    mode = "repos";
    enMouvement = false;
    points = [];
    proches = [];
    fixe = null;
  }
  // The end of a flight: the camera is put exactly on its goal.
  function atterrir(b) {
    ecrire(b);
    enMouvement = false;
    if (mode === "retour") {
      if (maison === retenue) retenue = null; // home reached: nothing kept aside any more
      maison = null;
      auRepos();
    } else if (mode === "vol") {
      var r = raison;
      maison = null;
      auRepos();
      if (o.pose) o.pose(r);
    }
  }
  function sauter(b) {
    atterrir(b);
    if (o.saut) o.saut();
  }
  return {
    /* An event on these notes ({ notes, proches } from noeudsSuivis, or a plain list). → true when
       the camera takes it. Not while the person holds the scene or has just let go of it, not
       while a note is open or a move they asked for is under way, not while the page is hidden. */
    viser: function(quoi) {
      if (!actif || reduit) return false;
      if (o.cachee && o.cachee()) return false;
      var t = o.maintenant();
      if (enGeste || t < silenceJusqua || lecture || mode === "note" || mode === "vol") return false;
      var neufs = (Array.isArray(quoi) ? quoi : quoi && quoi.notes || []).filter(aPos);
      if (!neufs.length) return false;
      if (mode === "repos") maison = domicile() || lire();
      // A burst is one subject: the notes of the last few seconds are framed together, the frame
      // widens and settles instead of hopping from note to note.
      points = mode === "suivi" ? points.filter(function(e) {
        return t - e.t < FENETRE_MS && neufs.indexOf(e.n) < 0;
      }) : [];
      neufs.forEach(function(n) {
        points.push({ n: n, t: t });
      });
      if (points.length > 60) points = points.slice(-60);
      proches = points.length === 1 && !Array.isArray(quoi) && quoi.proches || [];
      dernierEvt = t;
      mode = "suivi";
      demarrer();
      return true;
    },
    /* The person asked to look at something. retour: true (a note they opened) — the view they had
       is kept and rentrer() flies back to it. Otherwise (the whole memory, a sub-theme) the view
       reached becomes theirs: o.pose(raison) is called when it is reached. */
    aller: function(versPos, versCible, opts) {
      opts = opts || {};
      if (!aPos(versPos) || !aPos(versCible)) return false;
      var b = { pos: copie(versPos), cible: copie(versCible) };
      if (opts.retour) {
        // Home stays the view from before the page began to move: the follow under way, or the
        // note already open, are not views the person chose.
        if (mode === "repos" || !maison) maison = mode === "vol" && fixe ? fixe : lire();
        lecture = true;
        mode = "note";
      } else {
        maison = null;
        retenue = null;
        mode = "vol";
        raison = opts.raison || "";
      }
      points = [];
      proches = [];
      fixe = b;
      if (reduit || opts.direct) {
        if (!rotationEnPause) { rotationEnPause = true; o.pauseRotation(); }
        sauter(b);
      } else demarrer();
      return true;
    },
    /* The whole memory, framed by the page itself (first visit, end of the layout): while an event
       or a note holds the camera, the frame only replaces the view to go back to. */
    ensemble: function(versPos, versCible, direct) {
      if (!aPos(versPos) || !aPos(versCible)) return false;
      if (mode === "suivi" || mode === "note" || mode === "retour" || lecture) {
        if (maison) maison = { pos: copie(versPos), cible: copie(versCible) };
        return false;
      }
      return this.aller(versPos, versCible, { raison: "ensemble", direct: !!direct });
    },
    /* The note is closed: back to the view held before it opened — unless the person moved the
       scene meanwhile (then there is nothing to go back to). */
    rentrer: function() {
      lecture = false;
      if (mode !== "note") return false;
      if (!maison) { auRepos(); return false; }
      mode = "retour";
      fixe = null;
      if (reduit) sauter(maison);
      else demarrer();
      return true;
    },
    /* The person takes the scene (tenu: a press that lasts until relache). Everything stops where
       it is; the view under their hand is theirs. */
    interaction: function(tenu) {
      silenceJusqua = o.maintenant() + SILENCE_MS;
      // A press may be a plain click (on a note, on nothing): the view to go back to is kept
      // aside until the press ends, and dropped if the camera moved under the finger.
      var auto = (mode === "suivi" || mode === "retour") && !!maison;
      if (tenu) {
        if (!enGeste) { appui = lire(); garde = mode !== "repos" ? maison : null; gardeAuto = auto; }
        enGeste = true;
      } else {
        // A wheel turn during the page's own move: the view from before it is kept (see retenue).
        if (auto && !enGeste) retenue = maison;
        garde = null;
      }
      maison = null;
      auRepos();
    },
    relache: function() {
      if (!enGeste) return;
      enGeste = false;
      silenceJusqua = o.maintenant() + SILENCE_MS;
      var v = garde && appui ? lire() : null;
      if (v && Math.hypot(v.pos.x - appui.pos.x, v.pos.y - appui.pos.y, v.pos.z - appui.pos.z) + Math.hypot(v.cible.x - appui.cible.x, v.cible.y - appui.cible.y, v.cible.z - appui.cible.z) < 0.5) {
        // Nothing moved: the page's own move was only stopped half-way. It ends where it began.
        maison = garde;
        mode = "retour";
        if (reduit) sauter(maison);
        else demarrer();
      } else if (garde && gardeAuto) retenue = garde; // a drag during the page's own move
      garde = null;
      appui = null;
      gardeAuto = false;
    },
    /* The view to go back to after a gesture broke a move of the page (null: there is none, the
       view under the person's hand is theirs). */
    domicile: function() {
      var d = domicile();
      return d ? { pos: copie(d.pos), cible: copie(d.cible) } : null;
    },
    /* The page is hidden: nobody watches a flight. What was under way is finished at once — an
       event shown goes home, a move asked for lands — so the page comes back on a settled view. */
    visibilite: function(cachee) {
      if (!cachee || mode === "repos") return;
      if (mode === "suivi") mode = "retour";
      var b = but();
      if (!b) { maison = null; auRepos(); }
      else if (enMouvement || mode === "retour") sauter(b);
    },
    /* Once a frame. The time gone by is read on the owner's own clock: the page caps the step it
       hands to its animations (a slow frame must not make a comet leap), but a camera that is late
       must be where the clock says — or the hold is over before the flight has arrived. */
    tic: function() {
      var t = o.maintenant(), dtMs = dernierTic > -1e8 ? t - dernierTic : 16;
      dernierTic = t;
      if (rotationEnPause && mode === "repos" && !enGeste && t >= silenceJusqua) {
        rotationEnPause = false;
        o.reprendreRotation();
      }
      if (mode === "repos") return;
      if (mode === "suivi" && t - dernierEvt > TENUE_MS) {
        mode = "retour";
        demarrer();
      }
      if (!enMouvement) return;
      var b = but();
      if (!b) {
        if (mode === "suivi") { mode = "retour"; b = maison; }
        if (!b) { maison = null; auRepos(); return; }
      }
      // Frames that did not come (a tab in the background, a machine out of breath): no slow
      // motion afterwards, the move is where the clock says, or over.
      if (dtMs > SAUT_MS && mode !== "suivi") { sauter(b); return; }
      var reste = Math.min(SAUT_MS, Math.max(1, dtMs)) / 1e3;
      while (reste > 1e-6) {
        var dt = Math.min(PAS_MAX, reste);
        reste -= dt;
        amortir(visPos, b.pos, vVisPos, dt, TEMPS_VISEE);
        amortir(visCib, b.cible, vVisCib, dt, TEMPS_VISEE);
        amortir(pos, visPos, vPos, dt, TEMPS_RESSORT);
        amortir(cible, visCib, vCib, dt, TEMPS_RESSORT);
      }
      var ecart = Math.hypot(pos.x - b.pos.x, pos.y - b.pos.y, pos.z - b.pos.z) + Math.hypot(cible.x - b.cible.x, cible.y - b.cible.y, cible.z - b.cible.z);
      if (ecart < 0.4 && norme(vPos) < 0.6 && norme(vCib) < 0.6 && norme(vVisPos) < 0.6 && norme(vVisCib) < 0.6) {
        // An event's notes may still drift with the layout: the camera stays with them until it
        // goes home. Any other flight is over.
        if (mode === "suivi") o.ecrireCamera(pos, cible);
        else atterrir(b);
        return;
      }
      o.ecrireCamera(pos, cible);
    },
    activer: function(oui) {
      actif = !!oui;
      // Switched off while an event is shown: the view comes home, it is not left in a close-up.
      if (!actif && mode === "suivi") {
        mode = "retour";
        demarrer();
      }
    },
    etat: function() {
      return { mode: mode, enMouvement: enMouvement, points: points.length, maison: !!maison, lecture: lecture, enGeste: enGeste, silence: o.maintenant() < silenceJusqua, rotationEnPause: rotationEnPause };
    },
    _cadre: cadre
  };
}
function creerEnveloppe(opts) {
  opts = opts || {};
  var MONTEE = opts.montee || 150, RETOUR = opts.retour || 2500;
  function adoucir(u) {
    return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
  }
  function niveau(o, t) {
    var e = o && o.__env;
    if (!e) return 0;
    var dt = t - e.debut;
    if (dt < 0) return e.depart;
    if (dt < MONTEE) return e.depart + (e.crete - e.depart) * adoucir(dt / MONTEE);
    dt -= MONTEE;
    if (dt < e.maintien) return e.crete;
    dt -= e.maintien;
    if (dt < RETOUR) return e.crete * (1 - adoucir(dt / RETOUR));
    return 0;
  }
  return {
    activer: function(o, force, maintien, t) {
      var e = o.__env;
      var courant = niveau(o, t);
      var enMaintien = e && t - e.debut < MONTEE + e.maintien;
      var crete = Math.max(force, enMaintien ? e.crete : 0);
      o.__env = { depart: courant, crete, debut: t, maintien: Math.max(maintien || 0, enMaintien ? e.debut + MONTEE + e.maintien - t - MONTEE : 0) };
    },
    niveau,
    phase: function(o, t) {
      var e = o && o.__env;
      if (!e) return "repos";
      var dt = t - e.debut;
      if (dt < MONTEE) return "montee";
      if (dt < MONTEE + e.maintien) return "maintien";
      if (dt < MONTEE + e.maintien + RETOUR) return "retour";
      return "repos";
    },
    finie: function(o, t) {
      var e = o && o.__env;
      return !e || t - e.debut >= MONTEE + e.maintien + RETOUR;
    }
  };
}
function creerCometes(o) {
  var N = o.points || 14;
  var FIN = o.fin || 450;
  var MAX = o.max || 220, GARDER = o.garder || 60;
  var fond = o.fond || [0.016, 0.07, 0.06];
  var libres = [], actives = [], total = 0;
  var pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  function adoucir(u) {
    return 0.7 * u + 0.3 * u * u * (3 - 2 * u);
  }
  function poignee() {
    var p = libres.pop();
    if (p) return p;
    if (total < MAX) {
      total++;
      return { h: o.fabrique(), libreDepuis: 0 };
    }
    var i = actives.findIndex(function(c2) {
      return c2.lent;
    });
    if (i < 0) i = 0;
    var c = actives.splice(i, 1)[0];
    return c.p;
  }
  function relacher(c) {
    c.p.h.montrer(false);
    c.p.libreDepuis = o.maintenant();
    libres.push(c.p);
  }
  return {
    lancer: function(de, vers, couleur, opt) {
      opt = opt || {};
      var c = {
        de,
        vers,
        couleur,
        debut: o.maintenant(),
        duree: opt.duree || 1e3,
        lent: !!opt.lent,
        eclat: opt.eclat == null ? 1 : opt.eclat,
        taille: opt.taille || 1,
        longueur: opt.longueur || 0.3,
        cle: opt.cle || null,
        p: poignee()
      };
      c.p.h.montrer(true);
      actives.push(c);
      return c;
    },
    enCours: function(cle) {
      return actives.some(function(c) {
        return c.cle === cle;
      });
    },
    tic: function() {
      var t = o.maintenant();
      for (var i = actives.length - 1; i >= 0; i--) {
        var c = actives[i], d = c.de, v = c.vers;
        if (d.x == null || v.x == null) {
          actives.splice(i, 1);
          relacher(c);
          continue;
        }
        var ecoule = t - c.debut, u = Math.min(1, ecoule / c.duree);
        var tete = adoucir(u), queue, alpha, opTete;
        if (ecoule <= c.duree) {
          queue = Math.max(0, tete - c.longueur);
          alpha = 1;
          opTete = 1;
        } else {
          var e = (ecoule - c.duree) / FIN;
          if (e >= 1) {
            actives.splice(i, 1);
            relacher(c);
            continue;
          }
          tete = 1;
          queue = 1 - c.longueur * (1 - e);
          alpha = Math.pow(1 - e, 1.2);
          opTete = 1 - e;
        }
        var dx = v.x - d.x, dy = v.y - d.y, dz = v.z - d.z;
        for (var k = 0; k < N; k++) {
          var f = k / (N - 1);
          var s = queue + (tete - queue) * f;
          pos[3 * k] = d.x + dx * s;
          pos[3 * k + 1] = d.y + dy * s;
          pos[3 * k + 2] = d.z + dz * s;
          var a = Math.pow(f, 1.6) * alpha * c.eclat;
          for (var j = 0; j < 3; j++) col[3 * k + j] = fond[j] + (c.couleur[j] - fond[j]) * a;
        }
        c.p.h.trainee(pos, col, N);
        c.p.h.tete(d.x + dx * tete, d.y + dy * tete, d.z + dz * tete, c.taille * (0.6 + 0.4 * opTete), opTete * c.eclat);
      }
      if (libres.length > GARDER) {
        for (var m = libres.length - 1; m >= 0 && libres.length > GARDER; m--) {
          if (t - libres[m].libreDepuis > 1e4) {
            libres[m].h.liberer();
            libres.splice(m, 1);
            total--;
          }
        }
      }
    },
    etat: function() {
      return { actives: actives.length, libres: libres.length, total };
    },
    detruire: function() {
      actives.forEach(function(c) {
        c.p.h.liberer();
      });
      libres.forEach(function(p) {
        p.h.liberer();
      });
      actives = [];
      libres = [];
      total = 0;
    }
  };
}
function hauteurPanneau(basScene, hautPanneau, marge, mini) {
  return Math.max(mini || 140, Math.floor(basScene - hautPanneau - (marge || 16)));
}

/* ---- Phone layout (COMPACT block of app.css) ----
   Portrait under 640 px, or a phone on its side (little height, whatever the width). The CSS and
   these helpers share this query: change one, change the other. Above it, the chip, magnifier and
   sheet parts are hidden by CSS and the page is exactly as before. The three helpers below only
   touch the elements they are given (testable with a fake DOM, see test/page-smoke.test.js). */
var COMPACT_QUERY = "(max-width: 640px), (max-height: 500px) and (orientation: landscape)";

function estEchap(e) { return !!e && (e.key === "Escape" || e.key === "Esc"); }

/** Settings as a bottom sheet: o = { details, closeButton, scrim, handle, compact() }.
    Opened on a phone: focus to the close button. Closed by that button, the dimmed background, a
    swipe of more than 50 px down from the handle, or close() (Escape, wired by the page); the
    focus goes back to the gear (the <summary>). → { isOpen(), close() }, or null without details. */
function setupSheet(o) {
  var d = o && o.details;
  if (!d || !d.addEventListener) return null;
  var resume = d.querySelector ? d.querySelector("summary") : null;
  function isOpen() { return !!d.open; }
  function close() {
    if (!d.open) return;
    d.open = false;
    if (d.removeAttribute) d.removeAttribute("open");
    if (resume && resume.focus) resume.focus();
  }
  d.addEventListener("toggle", function() {
    if (d.open && o.compact() && o.closeButton && o.closeButton.focus) o.closeButton.focus();
  });
  if (o.closeButton) o.closeButton.addEventListener("click", close);
  if (o.scrim) o.scrim.addEventListener("click", close);
  var h = o.handle, depart = null;
  if (h && h.addEventListener) {
    h.addEventListener("touchstart", function(e) {
      if (!o.compact() || !e.touches || !e.touches.length) return;
      depart = e.touches[0].clientY;
      if (e.stopPropagation) e.stopPropagation();
    }, { passive: true });
    h.addEventListener("touchmove", function(e) { if (e.stopPropagation) e.stopPropagation(); }, { passive: true });
    h.addEventListener("touchend", function(e) {
      if (depart === null) return;
      var fin = e.changedTouches && e.changedTouches.length ? e.changedTouches[0].clientY : depart;
      var glisse = fin - depart;
      depart = null;
      if (glisse > 50) close();
    });
  }
  return { isOpen: isOpen, close: close };
}

/** Search behind the magnifier: o = { button, form, field, compact(), later(fn, ms), active() }.
    The button opens the field (focus in it) and folds it again; Escape or leaving the field folds
    it, and the focus returns to the button on Escape. → { open(), close(focusButton) }. */
function setupSearchFold(o) {
  var b = o && o.button, f = o && o.form, c = o && o.field;
  if (!b || !f || !c || !b.addEventListener) return null;
  var CLASSE = "mem-cherche--ouverte";
  function estOuvert() { return f.classList.contains(CLASSE); }
  function open() {
    f.classList.add(CLASSE);
    b.setAttribute("aria-expanded", "true");
    if (c.focus) c.focus();
  }
  function close(rendre) {
    if (!estOuvert()) return;
    f.classList.remove(CLASSE);
    b.setAttribute("aria-expanded", "false");
    if (rendre && b.focus) b.focus();
  }
  b.addEventListener("click", function() { if (estOuvert()) close(true); else open(); });
  c.addEventListener("keydown", function(e) {
    if (estEchap(e) && o.compact() && estOuvert()) {
      close(true);
      if (e.stopPropagation) e.stopPropagation();
    }
  });
  c.addEventListener("blur", function() {
    if (!o.compact()) return;
    // A short delay: picking a suggestion of the datalist blurs and refocuses the field.
    o.later(function() { if (o.active() !== c) close(false); }, 180);
  });
  return { open: open, close: close, isOpen: estOuvert };
}
/* ---- Search across languages ----
   Notes are named in English ("The family"), the reader often types French ("famille"). What is
   typed is looked for first, as typed: in the name, the id, the folder, the group's name (the
   reader's own word for it, "Maison") and the description. This small table of everyday FR ↔ EN
   equivalents is only a fallback, used when fewer than three names hold the typed words
   (chercherNotes below). One line = ONE idea; the terms on it stand for each other, so a word with
   two meanings stays off ("carte" is a map, not a plan; "auto", "works", "key", "health",
   "summary", "admin" matched too much that had nothing to do with the query). Written without
   accents (the query and the notes are folded too). */
var MOTS_EQUIVALENTS = [
  "famille familial family", "enfant enfants kids children child", "femme epouse wife", "mari epoux husband", "parents parent",
  "anniversaire birthday", "cadeau cadeaux gift gifts", "maison logement domicile home house housing", "appartement appartements flat flats apartment apartments",
  "immeuble batiment building", "location locatif loue rental rent rented", "loyer loyers rent", "locataire locataires tenant tenants", "achat acheter acquisition purchase buy",
  "vente ventes vendre sale sales sell", "travaux renovation chantier", "voisin voisins neighbour neighbor", "jardin garden", "cuisine kitchen", "garage",
  "cave cellar basement", "meuble meubles furnished furniture", "chauffage chaudiere heating boiler heat", "climatisation clim climate air conditioning", "temperature thermostat",
  "energie energy", "electricite electricity power", "eau water", "fuite leak", "adoucisseur softener", "vanne valve", "volet volets shutter shutters cover covers",
  "lumiere lumieres eclairage light lights lighting", "portail gate portal", "alarme alarm alarmo", "camera cameras", "enregistrement enregistrements recording recordings",
  "securite security safety", "domotique home assistant ha automation automations", "capteur capteurs sensor sensors", "tableau de bord dashboard dashboards",
  "voiture vehicule vehicules car vehicle vehicles", "moto motorbike motorcycle", "impot impots fiscal fiscalite tax taxes dgfip", "banque bancaire bank",
  "epargne placement placements savings", "pret emprunt credit loan financing", "assurance assurances insurance", "comptable comptabilite accountant accounting",
  "facture factures invoice invoices bill", "argent finances finance budget money", "cout couts prix cost price", "salaire paie salary payroll", "notaire notary",
  "sinistre claim", "contrat contrats contract contracts", "papiers documents document paperwork papers", "sante medecin medical",
  "vacances conges holiday holidays vacation", "voyage voyages trip travel", "vol avion flight flights airlines airways", "noel christmas", "ecole school",
  "travail boulot emploi job work", "poste job", "carriere career", "candidature candidatures application applications", "entretien interview", "reunion meeting",
  "strategie strategy", "partenaire partenaires partner partners", "client clients customer customers leads", "marche market", "presentation deck decks slides",
  "reseau wifi network", "pare feu parefeu firewall", "routeur router", "serveur server nas", "sauvegarde sauvegardes backup backups", "stockage storage",
  "mot de passe mots de passe identifiants password passwords credentials", "acces access", "cle cles clef clefs keys", "courriel courrier mail email", "ordinateur mac computer",
  "telephone phone", "mise a jour mises a jour update updates upgrade firmware", "panne incident incidents outage", "depannage diagnostic troubleshooting",
  "correctif correction corrections fix fixes", "bogue bug bugs", "installation configuration reglage reglages setup config settings", "nettoyage menage cleanup",
  "memoire memory", "regle regles consigne consignes rule rules conventions", "methode method working", "habitude habitudes preference preferences",
  "retour feedback", "profil profile", "projet projets project projects", "idee idees idea ideas", "tache taches todo backlog", "feuille de route roadmap",
  "decision decisions", "journal historique log history", "recherche research", "analyse analysis", "revue bilan review audit", "resume synthese",
  "etape etapes step steps", "procedure marche a suivre", "archive archives ancien anciens archived old", "russie russia", "carte map", "photo photos",
  "lancement launch", "version versions release releases", "conception design", "nuit night", "agent agents", "modele model"
];
/* Equivalents that must be the exact word: "work" (travail) is not "how it works". */
var SANS_PLURIEL = { work: 1 };
/** What is compared: lower case, accents folded (é → e), œ → oe. */
function plierTexte(s) {
  s = String(s == null ? "" : s).toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae");
  return s.normalize ? s.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : s;
}
/** Folded, and every run of anything but letters and digits is one space, with one at each end:
    " the family " — a word, or a start of word, is then found with a plain indexOf(" " + w). */
function motsDe(s) {
  return " " + plierTexte(s).replace(/[^a-z0-9\u00c0-\uffff]+/g, " ").trim() + " ";
}
var MOTS_VIDES = { de: 1, du: 1, des: 1, le: 1, la: 1, les: 1, un: 1, une: 1, et: 1, ou: 1, a: 1, au: 1, aux: 1, en: 1, pour: 1, sur: 1, dans: 1, mon: 1, ma: 1, mes: 1, the: 1, of: 1, and: 1, to: 1, "for": 1, my: 1 };
var equivalentsIndex = null;
/** word → the lines of the table it is on ([[terms]]), built once. */
function equivalents() {
  if (equivalentsIndex) return equivalentsIndex;
  var parMot = {}, groupes = [];
  // A line is words, and expressions of several words: a word that never stands alone in the
  // table of single words below is glued to its neighbours ("mot de passe", "home assistant").
  var EXPRESSIONS = ["pare feu", "mot de passe", "mots de passe", "mise a jour", "mises a jour", "tableau de bord", "home assistant", "air conditioning", "feuille de route", "marche a suivre"];
  MOTS_EQUIVALENTS.forEach(function(ligne) {
    var reste = " " + ligne + " ", termes = [];
    EXPRESSIONS.forEach(function(x) {
      if (reste.indexOf(" " + x + " ") >= 0) { termes.push(x); reste = reste.replace(" " + x + " ", " "); }
    });
    reste.trim().split(/\s+/).forEach(function(m) { if (m) termes.push(m); });
    groupes.push(termes);
    termes.forEach(function(t) { (parMot[t] = parMot[t] || []).push(termes); });
  });
  equivalentsIndex = { parMot: parMot, groupes: groupes, expressions: EXPRESSIONS };
  return equivalentsIndex;
}
/** A query → its ideas: [{ mot, autres: [terms] }]. Expressions first ("mot de passe" is one idea),
    then each remaining word that says something; `autres` = what the table gives for it. A word
    of four letters or more that only begins a term of the table ("chauff") already stands for it. */
function ideesDe(q) {
  var eq = equivalents(), texte = motsDe(q), idees = [];
  eq.expressions.forEach(function(x) {
    if (texte.indexOf(" " + x + " ") < 0) return;
    texte = texte.replace(" " + x + " ", " ");
    idees.push({ mot: x, autres: autresTermes([x], x) });
  });
  var mots = texte.trim().split(" ").filter(Boolean);
  var utiles = mots.filter(function(m) { return !MOTS_VIDES[m]; });
  (utiles.length ? utiles : mots).forEach(function(m) {
    var cles = eq.parMot[m] ? [m] : [];
    if (!cles.length && m.length >= 4) cles = Object.keys(eq.parMot).filter(function(k) { return k.indexOf(m) === 0; });
    idees.push({ mot: m, autres: autresTermes(cles, m) });
  });
  return idees;
}
function autresTermes(cles, mot) {
  var eq = equivalents(), vus = {}, out = [];
  cles.forEach(function(k) {
    (eq.parMot[k] || []).forEach(function(termes) {
      termes.forEach(function(t) { if (t !== mot && !vus[t]) { vus[t] = true; out.push(t); } });
    });
  });
  return out;
}
/** Where the term is in the text (as motsDe gives it), or -1. What was typed counts from the start
    of a word ("secur" finds "security") once it has four letters — "vol" is not "volume", "cle" is
    not "cleanup"; an equivalent from the table must be the whole word, or
    its plural — "car" (voiture) is not "career" — and not the first word of another expression
    of the table: "home" (maison) is not "home assistant". */
function termeDans(texte, terme, tape, sauf) {
  var p = texte.indexOf(" " + terme);
  while (p >= 0) {
    if (tape && (terme.length >= 4 || texte.charAt(p + 1 + terme.length) === " ")) return p;
    if (tape) { p = texte.indexOf(" " + terme, p + 1); continue; }
    var apres = p + 1 + terme.length, fin = texte.substr(apres, 3);
    var entier = fin.charAt(0) === " " || (!SANS_PLURIEL[terme] && (fin.substr(0, 2) === "s " || fin === "es "));
    if (entier && !debutExpression(texte, p, terme, sauf)) return p;
    p = texte.indexOf(" " + terme, p + 1);
  }
  return -1;
}
function debutExpression(texte, p, terme, sauf) {
  var xs = equivalents().expressions;
  for (var i = 0; i < xs.length; i++) {
    var x = xs[i];
    if (x.length > terme.length && x.indexOf(terme + " ") === 0 && texte.substr(p, x.length + 2) === " " + x + " " && !(sauf && sauf.indexOf(x) >= 0)) return true;
  }
  return false;
}
/** Position of the idea in the text, as typed (etendre false) or through the table too; -1 = absent. */
function ideeDans(texte, idee, etendre) {
  if (!etendre) return termeDans(texte, idee.mot, true);
  for (var i = 0; i < idee.autres.length; i++) {
    var p = termeDans(texte, idee.autres[i], false, idee.autres);
    if (p >= 0) return p;
  }
  return -1;
}
/** Notes matching what is typed, best first.
    What was typed, in the name: a name that starts with it (0), a word of the name that starts
    with it (1), a name or an id that contains it (2), every word of the query in the name (3).
    Then, each idea of the query placed where it is best found — the worst place of the ideas
    ranks the note: an equivalent of the table in the name (4); the folder, typed (5) or through
    the table (6); the group's name, typed (7) or through the table (8); the description, typed (9)
    or through the table (10).
    The table is a fallback: with three names or more holding what was typed (at the start of
    a word), it is not used at all. And a description reached only through the table (10) is shown only when fewer than
    three better notes exist — it never fills the list next to real matches.
    The whole notes come before the parts of a note that is itself found as well or better (names,
    folders and groups first, then descriptions).
    Order inside a rank: alphabetical for 0–2; names (3–4) the shortest first (the note that IS
    the subject before its parts); folder and group (5–8) the most linked note first, when
    o.liens tells; descriptions (9–10) the one that says it earliest.
    nodes = [{ id, label, description, subtheme }]; o = { theme(n) → its group's name, sous(n) →
    its folder's name, liens(n) → how many links it has } (all optional).
    → at most `max` of them ([] for an empty query). */
var CHERCHE_DIRECTS = 3;
function chercherNotes(nodes, q, max, o) {
  q = String(q || "").trim().toLowerCase();
  if (!q) return [];
  var idees = ideesDe(q), qp = plierTexte(q), fiches = [], directs = 0, i, k;
  for (i = 0; i < nodes.length; i++) {
    var n = nodes[i], a = String(n.label == null ? "" : n.label).toLowerCase(), b = String(n.id == null ? "" : n.id).toLowerCase();
    var ap = plierTexte(a);
    var p = a.indexOf(q), rang = -1;
    // Folded only ("clé" in "clean up", in "socle"): typed with its accent, it is a whole word.
    if (p < 0) { p = ap.indexOf(qp); if (p >= 0 && qp !== q && (/[a-z0-9]/.test(ap.charAt(p + qp.length)) || (p > 0 && /[a-z0-9]/.test(ap.charAt(p - 1))))) p = -1; }
    var parId = b.indexOf(q) >= 0 || (qp === q && plierTexte(b).indexOf(qp) >= 0);
    if (p === 0) rang = 0;
    else if (p > 0 && /[^a-z0-9\u00c0-\uffff]/.test(a.charAt(p - 1))) rang = 1;
    else if (p > 0 || parId) rang = 2;
    var f = { n: n, a: a, rang: rang, etendu: -1, cle: 0 };
    if (rang < 0 && idees.length) {
      var champs = [motsDe(a + " " + b), motsDe((n.subtheme || "") + " " + (o && o.sous ? o.sous(n) || "" : "")), motsDe(o && o.theme ? o.theme(n) || "" : ""), n.description ? motsDe(n.description) : " "];
      // place of an idea = 2 × field (name, folder, group, description) + (0 typed, 1 through the table)
      var pireTape = 0, pireTout = 0, posTape = 0, posTout = 0;
      for (k = 0; k < idees.length; k++) {
        var tape = -1, tout = -1, pt = 0, pe = 0;
        for (var c = 0; c < 4 && tout < 0; c++) {
          var x = ideeDans(champs[c], idees[k], false);
          if (x >= 0) { tape = tout = 2 * c; pt = pe = x; break; }
          x = ideeDans(champs[c], idees[k], true);
          if (x >= 0) { tout = 2 * c + 1; pe = x; }
        }
        if (tout >= 0 && tape < 0) for (c = (tout >> 1) + 1; c < 4; c++) { var y = ideeDans(champs[c], idees[k], false); if (y >= 0) { tape = 2 * c; pt = y; break; } }
        if (tape < 0) pireTape = -1; else if (pireTape >= 0 && tape >= pireTape) { pireTape = tape; posTape = pt; }
        if (tout < 0) pireTout = -1; else if (pireTout >= 0 && tout >= pireTout) { pireTout = tout; posTout = pe; }
        if (pireTout < 0) break;
      }
      if (pireTape >= 0) { f.rang = 3 + pireTape; f.cle = posTape; }
      if (pireTout >= 0) { f.etendu = 3 + pireTout; f.cleEtendu = posTout; }
    }
    if (f.rang === 0 || f.rang === 1 || f.rang === 3) directs++;
    if (f.rang >= 0 || f.etendu >= 0) fiches.push(f);
  }
  var etendre = directs < CHERCHE_DIRECTS, trouves = [], mieux = 0;
  fiches.forEach(function(f) {
    if (etendre && f.etendu >= 0 && (f.rang < 0 || f.etendu < f.rang)) { f.rang = f.etendu; f.cle = f.cleEtendu; }
    if (f.rang < 0) return;
    if (f.rang < 10) mieux++;
    trouves.push(f);
  });
  if (mieux >= CHERCHE_DIRECTS) trouves = trouves.filter(function(f) { return f.rang < 10; });
  trouves.forEach(function(f) {
    if (f.rang <= 4) f.cle = 0;
    else if (f.rang <= 8) f.cle = -(o && o.liens ? o.liens(f.n) || 0 : 0);
  });
  // A part of a note that is itself found, and found at least as well ("X" and "X details"), waits
  // behind the whole notes: six rows then show six subjects, not one note and five of its parts.
  var noms = {};
  trouves.forEach(function(f) { if (!(noms[f.a] <= f.rang)) noms[f.a] = f.rang; });
  trouves.forEach(function(f) {
    f.bande = f.rang <= 8 ? 0 : 2;
    for (var e = f.a.indexOf(" "); e > 0; e = f.a.indexOf(" ", e + 1)) if (noms[f.a.slice(0, e)] <= f.rang) { f.bande++; break; }
  });
  trouves.sort(function(u, v) { return u.bande - v.bande || u.rang - v.rang || (u.rang > 2 ? u.cle - v.cle || u.a.length - v.a.length : 0) || (u.a < v.a ? -1 : u.a > v.a ? 1 : 0); });
  return trouves.slice(0, max || 6).map(function(t) { return t.n; });
}
/** How many notes are in none of the groups: the total minus the groups' own counts and minus the
    index (`index` = how many notes are the index: it is the table of contents of the memory, in
    no group by nature — saying "1 in no group" for it reads as a note gone astray). Never negative. */
function notesHorsGroupes(total, groupes, index) {
  var dans = (groupes || []).reduce(function(s, g) { return s + (Number(g && g.notes) || 0); }, 0);
  return Math.max(0, (Number(total) || 0) - dans - (index > 0 ? Number(index) : 0));
}
/** Glow by density, phone layout: the same memory drawn in a fifth of the pixels piles its halos
    on top of each other, and the centre of the cluster burns to white. → factor for the strength
    of the glow: 1 when each note has 1600 px² of screen or more (a computer screen with this many
    notes), down to 0.45 on a small crowded one. aire = canvas area in CSS px², notes = how many. */
function lueurDensite(aire, notes) {
  if (!(aire > 0) || !(notes > 0)) return 1;
  return Math.max(0.45, Math.min(1, Math.sqrt(aire / notes / 1600)));
}
/** A thumb is not a mouse: the point nearest to a tap, within `rayon` px on screen.
    points = [{ x, y, d }] in screen px (d = distance to the camera; null entries are skipped).
    Two points within 4 px of the same distance from the tap: the one nearer to the camera wins
    (it is the one drawn on top). → index in points, or -1 when none is within reach. */
function plusProche(points, x, y, rayon) {
  var mieux = -1, dMieux = Infinity;
  for (var i = 0; i < points.length; i++) {
    var p = points[i];
    if (!p) continue;
    var d = Math.hypot(p.x - x, p.y - y);
    if (d > rayon) continue;
    if (mieux < 0 || d < dMieux - 4 || (Math.abs(d - dMieux) <= 4 && p.d < points[mieux].d)) {
      mieux = i;
      dMieux = d;
    }
  }
  return mieux;
}
/** The note a finger was aiming at when it came DOWN, for the tap that ends now. vise = { id, x, y,
    note } taken at pointerdown (null if none), ev = the pointerup the library hands over. → that
    note when it is the same finger and it has not travelled (12 px), else null (the caller then
    looks under the finger as things are now). */
function viseDoigt(vise, ev) {
  if (!vise || !vise.note || !ev || vise.id !== ev.pointerId) return null;
  return Math.hypot(ev.clientX - vise.x, ev.clientY - vise.y) <= 12 ? vise.note : null;
}
/** Fingers on the graph, counted: down(id) / up(id) for each touch pointer. up() → true when the
    finger that lifts is the LAST one of a gesture that had two or more down at once (a pinch). */
function suiviDoigts() {
  var actifs = {}, n = 0, plusieurs = false;
  return {
    down: function(id) { if (!actifs[id]) { actifs[id] = true; n++; } if (n > 1) plusieurs = true; },
    up: function(id) {
      if (actifs[id]) { delete actifs[id]; n--; }
      if (n > 0) return false;
      var fin = plusieurs;
      plusieurs = false;
      return fin;
    }
  };
}
/** Back button / back gesture on a phone: it closes what is open (the note sheet, the Settings
    sheet) instead of leaving the page. o = { history, onPop(fn), compact() }.
    opened(key, close): a layer has just opened — one history entry is pushed for it (phone layout
    only; once per key). closed(key): the layer was closed by its own button — its entries are
    used up (history.back, or history.go when it has steps). On "popstate" the layer opened last
    is closed — unless it has steps left.
    step(key, undo): one more entry for a layer already open — a link followed inside the note
    sheet. The back button then calls undo() (show the note read before) instead of closing the
    layer; at most BACK_STEPS entries, after which the last one is reused. → "push", "reuse", or
    false (layer not open, not a phone). unstep(key): the page undid its last step itself (its own
    back arrow): that entry is used up.
    → { opened, closed, step, unstep, depth() }, or null without the History API. */
var BACK_STEPS = 24;
function setupBackClose(o) {
  var h = o && o.history;
  if (!h || typeof h.pushState !== "function" || typeof h.back !== "function") return null;
  var pile = [], aIgnorer = 0;
  function rang(key) {
    for (var i = 0; i < pile.length; i++) if (pile[i].key === key) return i;
    return -1;
  }
  o.onPop(function() {
    if (aIgnorer > 0) { aIgnorer--; return; }
    var haut = pile[pile.length - 1];
    if (!haut) return;
    if (haut.steps.length) { haut.steps.pop()(); return; }
    pile.pop();
    haut.close();
  });
  return {
    opened: function(key, close) {
      var i = rang(key);
      if (i >= 0) { pile[i].close = close; return; }
      if (!o.compact()) return;
      try { h.pushState({ memglow: key }, ""); } catch (e) { return; }
      pile.push({ key: key, close: close, steps: [] });
    },
    closed: function(key) {
      var i = rang(key);
      if (i < 0) return;
      var n = 1 + pile[i].steps.length;
      pile.splice(i, 1);
      aIgnorer++;
      if (n > 1 && typeof h.go === "function") h.go(-n);
      else h.back();
    },
    step: function(key, undo) {
      var i = rang(key);
      if (i < 0 || typeof undo !== "function") return false;
      var st = pile[i].steps;
      if (st.length >= BACK_STEPS) { st[st.length - 1] = undo; return "reuse"; }
      try { h.pushState({ memglow: key }, ""); } catch (e) { return false; }
      st.push(undo);
      return "push";
    },
    unstep: function(key) {
      var i = rang(key);
      if (i < 0 || !pile[i].steps.length) return false;
      pile[i].steps.pop();
      aIgnorer++;
      h.back();
      return true;
    },
    depth: function() { return pile.length; },
  };
}
var CIBLE_COULEUR = { read: "#4DEBFF", write: "#FF4D2E", search: "#C9A6FF" };
// Same hue family as CIBLE_COULEUR, darkened for contrast on the "Light" background (≥3:1 against
// its brightest tint, ≈0.93 relative luminance — see FONDS.clair and teinteLisible below).
var CIBLE_COULEUR_CLAIR = { read: "#0086A8", write: "#B33A1E", search: "#7A4FD1" };
// The index note's colour on "Light": the usual warm gold (#FFF3D6) is too pale to scale down and
// stay warm (see teinteLisible), so a proper dark goldenrod is used directly — same hue family.
var COULEUR_CLAIR_INDEX = "#B8860B";
function creerCible(opts) {
  "use strict";
  var o = opts || {};
  var CYCLE = o.cycle || 550, NB = o.clignotements || 3, MAINTIEN = o.maintien || 4e3, RETOUR = o.retour || 2500, ANNEAU = o.anneau || 700;
  var BLINK = CYCLE * NB;
  function adoucir(u) {
    return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
  }
  return {
    CLIGNOTEMENT_MS: BLINK,
    activer: function(n, type, t) {
      var c = n.__cible;
      var enClignotement = c && t - c.t0 < BLINK;
      if (enClignotement) {
        c.type = type;
        c.finMaintien = Math.max(c.finMaintien, t + MAINTIEN);
      } else {
        n.__cible = { type, t0: t, finMaintien: t + BLINK + MAINTIEN };
      }
      return n.__cible;
    },
    etat: function(n, t, reduit) {
      var c = n.__cible;
      if (!c) return null;
      var d = t - c.t0;
      if (t >= c.finMaintien + RETOUR) return null;
      var force, allume = true;
      if (t > c.finMaintien) force = 1 - adoucir((t - c.finMaintien) / RETOUR);
      else if (d < BLINK && !reduit) {
        allume = d % CYCLE < CYCLE / 2;
        force = allume ? 1 : 0.2;
      } else force = 1;
      var anneau = reduit ? 1 : adoucir(d / ANNEAU);
      return { type: c.type, force, allume, anneau, nom: t > c.finMaintien ? force : 1 };
    },
    finie: function(n, t) {
      var c = n.__cible;
      return !c || t >= c.finMaintien + RETOUR;
    }
  };
}
/* Bubble radius. "Size by": links (default: grows with the number of links) or token cost (grows
   with the square root of the note's token estimate, clamped, so one huge note does not crush the
   rest). "Bubble size" multiplies notes and the index (0.5 to 3); relay bubbles get half the
   effect. The index is the "sun" of the graph: clearly bigger than any note at every factor. */
var RAYON_INDEX = 14, RAYON_LIENS_BASE = 1.6, RAYON_LIENS_PAS = 0.9, RAYON_RELAIS = 3.4;
var RAYON_JETONS_MIN = 1.2, RAYON_JETONS_MAX = 7.5, RAYON_JETONS_K = 0.07;
var FACTEUR_TAILLE_MIN = 0.5, FACTEUR_TAILLE_MAX = 3;
function facteurTaille(f) {
  f = Number(f);
  return isFinite(f) && f > 0 ? Math.min(FACTEUR_TAILLE_MAX, Math.max(FACTEUR_TAILLE_MIN, f)) : 1;
}
function rayonNote(opts) {
  var o = opts || {};
  var f = facteurTaille(o.facteur == null ? 1 : o.facteur);
  if (o.estIndex) return RAYON_INDEX * f;
  if (o.mode === "jetons") {
    var r = RAYON_JETONS_K * Math.sqrt(Math.max(0, o.jetons || 0));
    return Math.min(RAYON_JETONS_MAX, Math.max(RAYON_JETONS_MIN, r)) * f;
  }
  return (RAYON_LIENS_BASE + Math.sqrt(Math.max(0, o.degre || 0)) * RAYON_LIENS_PAS) * f;
}
function rayonRelais(facteur) {
  return RAYON_RELAIS * (1 + (facteurTaille(facteur) - 1) * 0.5);
}

/* Minimum on-screen size: the radius a sphere of radius r, at distance d from the camera, needs to
   be at least minPx pixels on screen (perspective: px = r · (H/2) / (d · tan(fov/2))). Close up
   nothing changes. `lointain` (0 → 1) says how much the floor enlarged it (used to brighten it a
   little from afar). */
function plancherRayon(r, d, tanDemiFov, hauteurPx, minPx) {
  if (!(d > 0) || !(hauteurPx > 0) || !(tanDemiFov > 0)) return { rayon: r, lointain: 0 };
  var mini = minPx * d * tanDemiFov / (hauteurPx / 2);
  if (mini <= r) return { rayon: r, lointain: 0 };
  return { rayon: mini, lointain: Math.min(1, (mini / r - 1) / 2) };
}

/* Flying to a note (search, a chip of the note panel, a journal line): the camera used to stop 90
   units away whatever the note. Right for an ordinary note; a hub is five times wider and came out
   as one saturated disc a sixth of the stage high, with a halo to match. distanceVisee backs the
   camera off so that the bubble's radius takes at most VISEE_PART of the stage's height
   (perspective: r / (d · tan(fov/2)) is the radius as a share of half the height). Never closer
   than before. Pure. */
var VISEE_DISTANCE = 90, VISEE_PART = 0.045;
function distanceVisee(rayon, tanDemiFov) {
  if (!(rayon > 0) || !(tanDemiFov > 0)) return VISEE_DISTANCE;
  return Math.max(VISEE_DISTANCE, rayon / (2 * VISEE_PART * tanDemiFov));
}

/* The note panel's linked notes. A hub's 24 chips stood between its description and its text —
   nine rows on a computer, a whole screen on a phone — so reading a note began with scrolling.
   Folded, the panel shows the first LIENS_PLIES and one "+ n more." chip; unfolded, every linked
   note (the cap of 24 is gone: the count on the chip is what it reveals). One or two more than
   the fold are simply shown: a chip that hides a single chip saves nothing. Pure. */
var LIENS_PLIES = 8;
function liensMontres(total, deplie) {
  total = total > 0 ? Math.floor(total) : 0;
  if (deplie || total <= LIENS_PLIES + 2) return { montres: total, reste: 0 };
  return { montres: LIENS_PLIES, reste: total - LIENS_PLIES };
}

/* Reading a note. Its text is shown as written (Markdown, never interpreted as HTML), and it read
   as one grey block: a "## Heading" line weighed what a sentence weighs. lignesNote cuts the text
   into runs of lines of one kind — "h1", "h2", "h3" (a "#" title, its marks kept: the text stays
   what the file says), "quote" (a "> " line), "code" (inside a fenced block, where a "#" is a
   comment, not a title) and "text" — so the panel can give each kind its weight. Joining the runs
   gives the text back, character for character. Pure. */
function lignesNote(corps) {
  var lignes = String(corps == null ? "" : corps).split("\n"), runs = [], code = false;
  for (var i = 0; i < lignes.length; i++) {
    var l = lignes[i], cloture = /^\s{0,3}(```|~~~)/.test(l), t;
    if (cloture) { t = "code"; code = !code; }
    else if (code) t = "code";
    else {
      var h = /^(#{1,6})\s+\S/.exec(l);
      t = h ? "h" + Math.min(3, h[1].length) : /^\s{0,3}>/.test(l) ? "quote" : "text";
    }
    var s = l + (i < lignes.length - 1 ? "\n" : "");
    var d = runs[runs.length - 1];
    if (d && d.t === t && t !== "h1" && t !== "h2" && t !== "h3") d.s += s;
    else runs.push({ t: t, s: s });
  }
  return runs.filter(function(r) { return r.s !== ""; });
}

/* A bubble seen from close keeps its theme's colour. The glow adds a blurred copy of every bright
   pixel: around a small bubble that is a halo; inside a bubble wider than the blur it is the
   bubble's own light added once more — green and blue hit the ceiling, and a Family-green hub came
   out as the same pale cyan disc as a Tech one. teinteProche is the factor that brings such a
   bubble's light just under the glow's threshold (it stops feeding its own glow and shows the
   colour of the legend): 1 under PROCHE_PX_MIN px of radius — every bubble of the opening view —
   then eased in up to PROCHE_PX_MAX. `lum`: the colour's relative luminance, linear. Pure. */
var PROCHE_PX_MIN = 6, PROCHE_PX_MAX = 20, PROCHE_MARGE = 0.03;
function teinteProche(lum, pxRayon, seuil) {
  if (!(lum > 0) || !(pxRayon > PROCHE_PX_MIN) || !(seuil > 0)) return 1;
  var cible = Math.max(0, seuil - PROCHE_MARGE) / lum;
  if (cible >= 1) return 1;
  var u = Math.min(1, (pxRayon - PROCHE_PX_MIN) / (PROCHE_PX_MAX - PROCHE_PX_MIN));
  return 1 + (cible - 1) * u * u * (3 - 2 * u);
}

/* ...and it is a ball, not a disc. Under the glow’s threshold a big bubble is one flat colour: a
   matte disc among glowing dots. Seen from close it takes a soft shade — full light on its upper
   part, down to OMBRE_BAS of it underneath, as if lit from above (ombreNiveau: the share of light
   at a height from 0, the bottom, to 1, the top). ombreProche is how much of that shade a bubble
   takes: none under PROCHE_PX_MIN px of radius — every bubble of the opening view is drawn as it
   always was — then eased in up to PROCHE_PX_MAX, like teinteProche. Never brighter than the
   colour itself, so the shade cannot push a bubble back over the glow’s threshold. Pure. */
var OMBRE_BAS = 0.3, OMBRE_PLEIN = 0.62;
function ombreNiveau(h) {
  if (!(h < OMBRE_PLEIN)) return 1;
  var u = Math.max(0, h) / OMBRE_PLEIN;
  return OMBRE_BAS + (1 - OMBRE_BAS) * u * u * (3 - 2 * u);
}
function ombreProche(pxRayon) {
  if (!(pxRayon > PROCHE_PX_MIN)) return 0;
  var u = Math.min(1, (pxRayon - PROCHE_PX_MIN) / (PROCHE_PX_MAX - PROCHE_PX_MIN));
  return u * u * (3 - 2 * u);
}

/* Where the first-visit line sits: at the bottom of the stage — or, when the bottom of the stage is
   under the fold (the themes tile of a new instance is still above the graph: at 1280 × 800 a
   third of the stage shows and the line was 325 px under the screen), at the bottom of the part
   of the stage that is on screen. Returns the CSS `bottom` in px. `haut` / `bas`: the stage’s
   top and bottom in the viewport, `vue`: the viewport’s height, `hauteur`: the line’s. With too
   little of the stage on screen for the line, it stays at the bottom of the stage. Pure. */
function basAstuce(o) {
  var marge = o && o.marge > 0 ? o.marge : 16;
  if (!o || !isFinite(o.haut + o.bas + o.vue)) return marge;
  var cache = o.bas - o.vue;
  if (!(cache > 0) || o.vue - o.haut < (o.hauteur > 0 ? o.hauteur : 0) + 2 * marge) return marge;
  return Math.round(cache + marge);
}

/* The layout ends by steps, not by seconds. The graph library stops a layout after 15 s of wall
   clock, whatever its state — and by nothing else. At 60 frames a second that is 900 steps, long
   after the layout has cooled (it is still by step 300). On a slow or busy phone it is a few
   dozen steps: the layout freezes hot, and every tap on a bubble thaws it for a few more — the
   bubbles slide under the finger. The clock is switched off and the layout stops when its
   energy is spent (d3’s own end: alpha under ALPHA_FIN), on every device after the same number
   of steps — pasLayout: about 300 at the default decay, about 65 when a saved layout is restored
   (decay 0.1). Pure. */
var ALPHA_FIN = 1e-3;
function pasLayout(decroissance, alphaFin) {
  var d = Number(decroissance), a = alphaFin === void 0 ? ALPHA_FIN : Number(alphaFin);
  if (!(d > 0 && d < 1) || !(a > 0 && a < 1)) return Infinity;
  return Math.ceil(Math.log(a) / Math.log(1 - d));
}

/* The first-visit line of words on the stage ("Drag to turn · scroll to zoom · click a note"):
   shown only when it can teach something — no camera saved for this view (nobody has moved it),
   never dismissed in this browser, a mouse, and not the phone layout. Pure. */
function astuceUtile(o) {
  return !!o && !o.camera && !o.vue && !!o.souris && !o.compact;
}

/* The floor follows the density. Zoomed out, every bubble sits at its floor: 543 bubbles of 5 px
   in a graph 90 px wide cover it one and a half times over — one pale blob, no colour, no shape.
   densiteLointaine is the share of the floor (and of what the floor brings: the whitening, the
   extra opacity) that still fits: the floor-sized bubbles may cover about an eighth of the disc the
   graph takes on screen (`rayonPx`, its radius in px). 1 at the opening view of a graph of a few
   hundred notes and closer; never under PLANCHER_PART_MIN (a bubble stays a dot of ≈ 2 px). Pure. */
var PLANCHER_COUVERTURE = 0.12, PLANCHER_PX_REF = 2.4, PLANCHER_PART_MIN = 0.38;
function densiteLointaine(nb, rayonPx) {
  if (!(nb > 0) || !(rayonPx > 0)) return 1;
  var px = rayonPx * Math.sqrt(PLANCHER_COUVERTURE / nb);
  return Math.max(PLANCHER_PART_MIN, Math.min(1, px / PLANCHER_PX_REF));
}

/* The resting threads follow the density too. A thread is one pixel wide whatever the zoom: the
   threads that read as a light web across the opening view pile up into a pale mat once the graph
   is half as wide — the ink per pixel grows as threads / radius. densiteLiens is the share of
   their resting opacity that keeps that ink at what LIENS_PAR_PX threads per pixel of on-screen
   radius give (the opening view of a graph of a few hundred notes: 1); never under
   LIENS_PART_MIN, so the web still shows from afar. A lit link is not concerned; neither is the
   "Light" background (see vivre). Pure. */
var LIENS_PAR_PX = 3.3, LIENS_PART_MIN = 0.3;
/* On "Light" the threads are dark ink on a pale ground: thinned as far as on a dark ground they
   vanish, and the web is what gives the picture its shape there — they keep LIENS_PART_CLAIR at least. */
var LIENS_PART_CLAIR = 0.6;
/* A thread between two notes of one theme wears that theme, toned down: TEINTE_FIL of the theme
   colour over the neutral thread. The eye then reads families of threads, not a grey mat. */
var TEINTE_FIL = 0.6, TEINTE_FIL_SOMBRE = 0.7;
/* The thread of a hovered note is drawn clearly (as an open note’s, FIL_NOTE) — the others stay as
   they are: hovering is a glance, it does not dim the rest. Also when the threads are hidden at
   rest (the default): "at rest" is what the picture shows when nothing is asked, and a hover asks.
   (A thread of a hidden group never comes here: alphaNappe leaves it out before.) Pure. */
function filSurvol(alpha, touche) {
  return touche ? Math.max(alpha > 0 ? alpha : 0, FIL_NOTE) : alpha;
}
function densiteLiens(nbLiens, rayonPx) {
  if (!(nbLiens > 0) || !(rayonPx > 0)) return 1;
  return Math.max(LIENS_PART_MIN, Math.min(1, rayonPx * LIENS_PAR_PX / nbLiens));
}

/* A note is open: the camera is inside the graph and the whole web runs at full strength behind
   the panel, the open note’s own threads no stronger than any other. While it is open a resting
   thread that does not touch it keeps FIL_HORS_NOTE of its opacity, and one that does is drawn at
   FIL_NOTE at least: the picture says where one can go from here, as the chips of the panel do.
   The open note's threads are drawn even when the threads are hidden at rest (the default): an
   open note is not rest. The others, hidden, stay hidden. Pure. */
var FIL_HORS_NOTE = 0.35, FIL_NOTE = 0.4;
function filNoteOuverte(alpha, ouverte, touche) {
  if (!ouverte) return alpha;
  if (touche) return Math.max(alpha > 0 ? alpha : 0, FIL_NOTE);
  return alpha > 0 ? alpha * FIL_HORS_NOTE : alpha;
}

/* Signal speed: time a comet takes along one link — 1.8 s at the default (×1), bounds 0.3 to 2.
   The ambient flow stays 2.4 times slower than a burst. */
var DUREE_COMETE = 1800, VITESSE_MIN = 0.3, VITESSE_MAX = 2;
function dureeComete(vitesse, lent) {
  var v = Number(vitesse);
  if (!isFinite(v) || v <= 0) v = 1;
  v = Math.min(VITESSE_MAX, Math.max(VITESSE_MIN, v));
  return Math.round(DUREE_COMETE * (lent ? 2.4 : 1) / v);
}

/* Light level of a link (0 → 1): the signal, not the link.
   - comet in flight on it: the link stays at its resting level — only the comet lights the way;
   - after arrival: a trace (its own envelope, set at arrival time) fades out, plus a faint echo of
     its two notes' activity (0.3 between notes, 0.45 for a relay thread);
   - clicking a note sets its own envelope at 0.9: its links light up clearly. */
function niveauLien(o) {
  if (o.enVol) return 0;
  var bouts = Math.max(o.actA || 0, o.actB || 0) * (o.relais ? 0.45 : 0.3);
  return Math.min(1, Math.max(o.propre || 0, bouts));
}

/* Links at rest in ONE draw call. Each link used to be its own line object: ≈1400 draw calls per
   frame for lines that all share one colour and differ only by a faint opacity. ecrireNappe packs
   every link that `alphaDe` gives an opacity (> 0) into two flat arrays — positions (2 points × xyz)
   and colours (2 points × rgba) — for a single line-segments object; a link with opacity 0 (lit,
   hidden, or without positions yet) takes no room. Returns the number of segments written.
   Pure: `bouts(l)` gives the two ends as [a, b] ({ x, y, z } each) or null. `teinteDe(l)` (optional)
   gives a thread its own colour as [r, g, b] — the tint of its theme — or nothing for the shared one. */
function ecrireNappe(pos, col, liens, bouts, alphaDe, r, g, b, teinteDe) {
  var n = 0, max = Math.min(Math.floor(pos.length / 6), Math.floor(col.length / 8));
  for (var i = 0; i < liens.length && n < max; i++) {
    var l = liens[i], al = alphaDe(l);
    if (!(al > 0)) continue;
    var e = bouts(l), p = e && e[0], q = e && e[1];
    if (!p || !q || !isFinite(p.x + p.y + p.z + q.x + q.y + q.z)) continue;
    var o = n * 6, c = n * 8, k = teinteDe ? teinteDe(l) : null, cr = k ? k[0] : r, cg = k ? k[1] : g, cb = k ? k[2] : b;
    pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = p.z; pos[o + 3] = q.x; pos[o + 4] = q.y; pos[o + 5] = q.z;
    col[c] = col[c + 4] = cr; col[c + 1] = col[c + 5] = cg; col[c + 2] = col[c + 6] = cb; col[c + 3] = col[c + 7] = al;
    n++;
  }
  return n;
}

/* 3D collision (the bundle has no forceCollide). Two bubbles closer than radiusA + radiusB +
   effective margin are pushed apart (anticipated positions x + vx, correction shared equally).
   The margin is RELATIVE to the spread (margin × spread × 0.75) — it used to be absolute and was
   swamped by the scale of the graph — and the correction is firmer (0.5, two passes per tick), so
   "Minimum spacing" wins over "Gravity". */
var COLLISION_FORCE = 0.5, COLLISION_PASSES = 2;
function margeEffective(marge, ecart) {
  return Math.max(0, marge) * Math.max(0.5, ecart) * 0.75;
}

/* Forces (Settings → Forces, multipliers around spread/gravity, default 1 = today's behaviour, at
   the identical value — checked by a test). Pure, so the default can be asserted without d3/three.
   - Repulsion multiplies the charge (-30 × spread) that pushes every bubble away from every other.
   - Link force multiplies the tension of EVERY link — notes↔notes (d3's own default strength,
     passed in as `degreeFactor`) AND the threads to sub-theme bubbles (0.06 × gravity). Different
     from Gravity, which only tunes the sub-theme threads; Link force applies on top, to all links.
   - Link distance multiplies the RESTING length of links alone (9×spread for a sub-theme thread,
     18×spread otherwise), without touching repulsion. Not a duplicate of Spread: Spread changes
     charge AND distance together (the scene's overall "zoom"); Link distance only stretches or
     tightens the links, at a fixed spread and repulsion — handy to loosen a dense graph without
     resizing the whole thing.
   Link curvature was looked at and dropped: comets interpolate LINEARLY between the two nodes
   (see the `tic`-like per-frame position below), so a curved link would no longer match the
   comet travelling along it — a bigger rewrite than a settings slider, left for another time. */
function chargeStrength(spread, repulsion) {
  return -30 * spread * (repulsion == null ? 1 : repulsion);
}
function linkRestDistance(relay, spread, linkDistance) {
  return (relay ? 9 : 18) * spread * (linkDistance == null ? 1 : linkDistance);
}
function linkRestStrength(relay, gravity, degreeFactor, linkForce) {
  var lf = linkForce == null ? 1 : linkForce;
  return (relay ? 0.06 * gravity : degreeFactor) * lf;
}
/* Opacity of the links at rest (Settings → Links): multiplies whichever of the three "Links at
   rest" presets (hidden/subtle/visible) applies — not a fourth preset, an intensifier of it. */
function linkRestOpacity(base, linkOpacity) {
  return Math.min(1, base * (linkOpacity == null ? 1 : linkOpacity));
}

function creerCollision(rayonDe, margeCourante) {
  var noeuds = [], rayons = [];
  function force() {
    var nb = noeuds.length, m = margeCourante();
    for (var r = 0; r < nb; r++) rayons[r] = rayonDe(noeuds[r]);
    for (var passe = 0; passe < COLLISION_PASSES; passe++) {
      for (var i = 0; i < nb; i++) {
        var a = noeuds[i], ra = rayons[i] + m;
        var ax = a.x + a.vx, ay = a.y + a.vy, az = a.z + a.vz;
        for (var j = i + 1; j < nb; j++) {
          var b = noeuds[j];
          var dx = b.x + b.vx - ax, dy = b.y + b.vy - ay, dz = b.z + b.vz - az;
          var min = ra + rayons[j];
          var d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= min * min) continue;
          if (d2 === 0) {
            dx = Math.random() - 0.5;
            dy = Math.random() - 0.5;
            dz = Math.random() - 0.5;
            d2 = dx * dx + dy * dy + dz * dz;
          }
          var d = Math.sqrt(d2), p = (min - d) / d * COLLISION_FORCE * 0.5;
          dx *= p;
          dy *= p;
          dz *= p;
          a.vx -= dx;
          a.vy -= dy;
          a.vz -= dz;
          b.vx += dx;
          b.vy += dy;
          b.vz += dz;
          ax -= dx;
          ay -= dy;
          az -= dz;
        }
      }
    }
  }
  force.initialize = function(nodes) {
    noeuds = nodes || [];
  };
  return force;
}

/* Scene background presets ("Background" setting): deep (default: radial gradient and vignette —
   no stars, no star dust, on any preset: the owner asked for none), plain (#04120F, the former background), night blue, light. Every DARK
   tint stays very dark (luminance < 0.03, far below the glow threshold 0.58): the glow never
   spreads over the background. "clair" (Light) is the one deliberate exception — a near-white,
   faintly mint-tinted gradient (luminance up to ≈0.93) in the spirit of the project's own light
   charte — so for it alone: the glow is raised to a threshold above the
   background itself and cut almost to nothing (seuilLueur, coefLueur — see the Glow slider wiring
   below), and `clair: true` flags every other place in this file that must darken a colour to stay
   readable on white (teinteLisible, CIBLE_COULEUR_CLAIR, COULEUR_CLAIR_INDEX). Data only; the page
   draws it on a canvas. */
var FONDS = {
  profond: { uni: "#0A0D12", centre: "#151D2B", milieu: "#0B0F16", bord: "#05070A" },
  uni: { uni: "#0A0D12" },
  nuit: { uni: "#050B18", centre: "#122447", milieu: "#07102A", bord: "#010208" },
  clair: {
    uni: "#F4F0E8", centre: "#FBF8F1", milieu: "#F3EEE4", bord: "#E8E1D3",
    clair: true, seuilLueur: 0.97, coefLueur: 0.12
  }
};
/* 0.8 "Souffle": the two materials of the page are the two families of presets. "Deep" and "Plain"
   are the INK of the dark theme (the page's --mg-bg, #0A0D12 — no longer the green-black #04120F),
   "Light" is the PAPER of the light one (--mg-bg, #F4F0E8). The plate behind a name on the scene
   is cut from the same material. */
var PLAQUE_NOM = { encre: "rgba(8,11,16,0.66)", papier: "rgba(255,253,249,0.82)" };
var ENCRE_NOM = { encre: "#F1EDE4", papier: "#1C1B18" };
var PLAQUE_CIBLE = { encre: "rgba(8,11,16,0.86)", papier: "rgba(255,253,249,0.94)" };
/** Which preset the stage takes for a page theme: paper is always "clair"; ink keeps the saved
    choice among the dark presets ("clair" saved, dark page → "profond"). Pure. */
function fondPourTheme(theme, choisi) {
  var v = fondValide(choisi);
  if (theme === "light") return "clair";
  return FONDS[v].clair ? "profond" : v;
}
/** The view offset (px) that keeps the scene's centre in the part of the stage a note's page
    leaves free: half the page's width when the page covers one side, 0 when there is no page, on
    a phone, or when the page takes most of the stage (a sheet). Pure. */
function decalageVue(largeurScene, largeurPage, compact) {
  if (compact || !(largeurScene > 0) || !(largeurPage > 0)) return 0;
  if (largeurPage > largeurScene * 0.72) return 0;
  return Math.round(largeurPage / 2);
}
/** The width (px) of the stage that a note's page covers. `scene` = the stage's box ({ left,
    right }); the page is `largeurPage` wide and sits against the stage's right edge — or, when it
    is fixed to the window (`largeurFenetre` > 0), against the window's right edge, where a dock may
    lie between the two. Never negative, never more than the page. Pure. */
function pageSurScene(scene, largeurPage, largeurFenetre) {
  if (!scene || !(largeurPage > 0)) return 0;
  if (!(largeurFenetre > 0)) return largeurPage;
  return Math.max(0, Math.min(largeurPage, Math.round(scene.right - (largeurFenetre - largeurPage))));
}
/** The row a key moves to in the palette's list: -1 = none yet. Wraps at both ends. Pure. */
function rangPalette(actuel, touche, nb) {
  if (!(nb > 0)) return -1;
  if (touche === "ArrowDown") return actuel < 0 ? 0 : (actuel + 1) % nb;
  if (touche === "ArrowUp") return actuel <= 0 ? nb - 1 : actuel - 1;
  if (touche === "Home") return 0;
  if (touche === "End") return nb - 1;
  return actuel;
}
/** Does this key open the palette? "/" outside a field, or ⌘K / Ctrl+K anywhere. Pure. */
function touchePalette(e, dansChamp) {
  if (!e) return false;
  if ((e.metaKey || e.ctrlKey) && !e.altKey && String(e.key).toLowerCase() === "k") return true;
  return e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !dansChamp;
}
/** Is this the element the keyboard goes back to when the palette closes? avant = what had the
    focus when it opened; estCorps = it was <body> (nothing); dedans = it was inside the palette
    itself. Pure. */
function focusApresPalette(avant, estCorps, dedans) {
  return !!avant && !estCorps && !dedans;
}
/** With the search field focused at rest, does this key open the palette? A character, ↓ ↑,
    Enter, Backspace: yes. Tab, Escape, a lone modifier, a shortcut with ⌘ / Ctrl / Alt: no. Pure. */
function toucheReveil(e) {
  if (!e || e.metaKey || e.ctrlKey || e.altKey) return false;
  var k = e.key;
  if (typeof k !== "string" || !k) return false;
  return k.length === 1 || k === "ArrowDown" || k === "ArrowUp" || k === "Enter" || k === "Backspace";
}
/** The notes last written, newest first: what the palette offers before a letter is typed. Pure. */
function notesRecentes(nodes, max) {
  return (nodes || []).filter(function(n) { return n && typeof n.mtime === "number"; })
    .sort(function(a, b) { return b.mtime - a.mtime; }).slice(0, max || 6);
}
/** The scene's resting breath: a factor around 1 for the glow, one slow sine (the brand dot's
    period), never more than `ampleur` away from 1; exactly 1 under reduced motion. Pure. */
function souffleLueur(t, periodeMs, ampleur, reduit) {
  if (reduit || !(periodeMs > 0)) return 1;
  return 1 + (ampleur || 0.08) * Math.sin(2 * Math.PI * t / periodeMs);
}
function fondValide(v) {
  return Object.prototype.hasOwnProperty.call(FONDS, v) ? v : "profond";
}
// WCAG-2.1 relative luminance of an sRGB colour (0-1 channels). Pure.
function luminanceRelative(r, g, b) {
  function lin(u) { return u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4); }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/* On the "Light" background, a colour must be dark enough to read: scaled down — same hue, same
   ratio between channels, so the same colour family, just darker — until its relative luminance is
   at or under `max` (default 0.24, ≈3.4:1 against Light's brightest tint). Left unchanged outside
   "clair" mode, already-dark colours, or an unparsable hex. Pure, no THREE, no DOM: notes, links,
   comets, sub-theme bubbles and the 3D legend all go through it (see the rendering code below). */
var ENCRE_NOM_CLAIR = 0.15;
function teinteLisible(hex, clair, max) {
  if (!clair || typeof hex !== "string") return hex;
  var m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return hex;
  var seuil = typeof max === "number" ? max : 0.24;
  var h = m[1];
  var r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
  if (luminanceRelative(r, g, b) <= seuil) return "#" + h.toUpperCase();
  var lo = 0, hi = 1;
  for (var i = 0; i < 24; i++) {
    var mid = (lo + hi) / 2;
    if (luminanceRelative(r * mid, g * mid, b * mid) > seuil) hi = mid; else lo = mid;
  }
  function h2(v) {
    var n = Math.max(0, Math.min(255, Math.round(v * lo))).toString(16);
    return n.length < 2 ? "0" + n : n;
  }
  return "#" + h2(r * 255) + h2(g * 255) + h2(b * 255);
}

/* "Name distance": opacity of a name from the camera → note distance. Full up to `seuil`, zero at
   1.35 × seuil, smooth in between; seuil = Infinity: always shown. */
function opaciteNom(d, seuil) {
  if (!(seuil < Infinity)) return 1;
  var u = (d - seuil) / (0.35 * seuil);
  if (u <= 0) return 1;
  if (u >= 1) return 0;
  return 1 - u * u * (3 - 2 * u);
}

/* Saved hidden themes: keep only the themes that exist in this configuration. */
/* Sub-theme names stay readable at every zoom. A name sprite of world height h, at distance d from
   the camera, is h · (H/2) / (d · tan(fov/2)) pixels tall: from afar that fell to 3 px and the
   clusters were anonymous. hauteurNom gives the world height that keeps it at least minPx tall
   (close up nothing changes); pxNomRelais is that floor, bigger for a bigger group (15 to 20 px:
   the sprite's height, its letters are about 0.6 of it — 9 to 12 px type. It was 11 to 16, type
   of 7 px that nobody read; fewer names fit, and the ones that show can be read).
   A group of one or two notes gets no floor (0): its name appears when the camera comes close,
   as before, instead of adding noise to the overview. */
var NOM_RELAIS_PX_MIN = 15, NOM_RELAIS_PX_MAX = 20, NOM_RELAIS_NB_MIN = 3;
function pxNomRelais(nb) {
  if (!(nb >= NOM_RELAIS_NB_MIN)) return 0;
  return Math.min(NOM_RELAIS_PX_MAX, NOM_RELAIS_PX_MIN + 0.5 * Math.sqrt(Math.max(0, nb || 0)));
}
function hauteurNom(h, minPx, d, tanDemiFov, hauteurPx) {
  if (!(d > 0) || !(hauteurPx > 0) || !(tanDemiFov > 0)) return h;
  return Math.max(h, minPx * d * tanDemiFov / (hauteurPx / 2));
}
/* Landmark notes. Sub-theme names say where one is; inside a cluster every note was still anonymous
   until hovered. The most linked notes (the hubs: at least `min` links, the `max` first) carry
   their name all the time, with the same on-screen floor and the same declutter as the sub-theme
   names — at their smallest size (11 px), plain ink, so the sub-theme names stay the upper level.
   notesReperes: { id: true } from a table of link counts; ties go to the lower id (stable); with
   `groupeDe` (id → theme) the places are dealt by theme, in turns.
   nomCourt: a long title is cut at a word and ends with "…". Both pure. */
var REPERES_MAX = 12, REPERES_DEGRE_MIN = 10, NOM_REPERE_PX = 15, NOM_REPERE_H = 3.6, NOM_REPERE_LONGUEUR = 26;
// The name over a note an assistant touches (read, search, write): world height, and its floor on screen.
// 26 px of sprite is 18 px type: the one name of the moment, read from the other side of the room.
var NOM_CIBLE_H = 5.8, NOM_CIBLE_PX = 26, NOM_CIBLE_LARGEUR = 0.86;
/* The name of the note being written goes under the note, not above it, when "above" would be in
   the top band of the stage: yPx = where the name would sit (px from the top of the stage);
   etroit = the phone layout (a shorter band: the chips and the activity line). Pure. */
var NOM_CIBLE_HAUT = 215, NOM_CIBLE_HAUT_ETROIT = 150;
function nomSousLaNote(yPx, etroit) {
  return yPx < (etroit ? NOM_CIBLE_HAUT_ETROIT : NOM_CIBLE_HAUT);
}
/* A name smaller than this on screen is not a name, it is a dash: it is not drawn at all (it comes
   back when the camera comes close). px = the height of its sprite on screen (type of 8 px). Pure. */
var NOM_LISIBLE_PX = 13.5;
function nomLisible(px) {
  return px >= NOM_LISIBLE_PX;
}
/* The height of a name on screen, in px: world height h at distance d. Pure. */
function pxNom(h, d, tanDemiFov, hauteurPx) {
  if (!(d > 0) || !(tanDemiFov > 0) || !(hauteurPx > 0)) return 0;
  return h * (hauteurPx / 2) / (d * tanDemiFov);
}
/* Several notes touched at once (a burst of writes, a search): twenty names in one corner of the
   scene are twenty names nobody reads. One note is named — the latest touched — in large letters;
   the others keep their ring, and are counted beside the name ("+ 19 more."). cibles = [{ id, t }]
   (t = when it was last touched; ties go to the later entry). → { id, autres } or null. Pure. */
function cibleNommee(cibles) {
  var best = null, nb = 0;
  (cibles || []).forEach(function(c) {
    if (!c || c.id == null) return;
    nb++;
    if (!best || c.t >= best.t) best = c;
  });
  return best ? { id: best.id, autres: nb - 1 } : null;
}
/* The ring around a note an assistant touches was sized in world units too: 15 px across at the
   opening view, thinner than a pixel — the name could be read (NOM_CIBLE_PX), the "here" could not
   be seen. Its sprite keeps ANNEAU_PX px on screen when it appears and ANNEAU_PX + ANNEAU_PX_PLUS
   when it has spread (the ring itself is 78 % of the sprite: 34 then 56 px, a 2 px line). From
   close its world size is larger than the floor: nothing changes there. Pure. */
var ANNEAU_PX = 44, ANNEAU_PX_PLUS = 28;
function echelleAnneau(rayon, etape, d, tanDemiFov, hauteurPx) {
  var e = etape > 0 ? Math.min(1, etape) : 0;
  return hauteurNom((rayon > 0 ? rayon : 2) * (4.6 + 4.4 * e), ANNEAU_PX + ANNEAU_PX_PLUS * e, d, tanDemiFov, hauteurPx);
}
function notesReperes(degres, max, min, groupeDe) {
  var out = {};
  var ids = Object.keys(degres || {}).filter(function(id) { return degres[id] >= min; }).sort(function(a, b) {
    return degres[b] - degres[a] || (a < b ? -1 : a > b ? 1 : 0);
  });
  max = Math.max(0, max);
  if (typeof groupeDe !== "function") {
    ids.slice(0, max).forEach(function(id) { out[id] = true; });
    return out;
  }
  // By theme, in turns: the most linked note of each theme, then the second of each, and so on
  // until `max`. Taken globally, the landmarks all went to the one or two themes with the most
  // links (five of twelve in Home, none in Work): a theme with fewer links was left without a
  // single named entry point. Themes are served in the order of their best note.
  var files = {}, ordre = [];
  ids.forEach(function(id) {
    var g = String(groupeDe(id));
    if (!files[g]) { files[g] = []; ordre.push(g); }
    files[g].push(id);
  });
  for (var tour = 0, n = 0, pris = true; pris && n < max; tour++) {
    pris = false;
    for (var i = 0; i < ordre.length && n < max; i++) {
      var id = files[ordre[i]][tour];
      if (id === void 0) continue;
      out[id] = true;
      n++;
      pris = true;
    }
  }
  return out;
}
function nomCourt(texte, max) {
  var t = String(texte == null ? "" : texte).trim();
  if (!(max > 1) || t.length <= max) return t;
  var c = t.slice(0, max - 1), i = c.lastIndexOf(" ");
  if (i >= max * 0.6) c = c.slice(0, i);
  return c.replace(/[\s,;:.\-–—]+$/, "") + "…";
}
/* A landmark note named like a sub-theme ("Orchard building project 2026" beside "Orchard building
   project", "Xy tickets hub" beside "Xy tickets") says the same thing twice, a few pixels apart:
   it yields to the sub-theme's name. True when the note's name is the group's name,
   or starts with it at a word boundary — case, accents and punctuation aside. Pure. */
function nomRedondant(nomNote, nomGroupe) {
  var plat = function(t) {
    t = String(t == null ? "" : t).toLowerCase();
    if (t.normalize) t = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return t.replace(/[^a-z0-9\u00c0-\uffff]+/g, " ").trim();
  };
  var a = plat(nomNote), b = plat(nomGroupe);
  if (!a || !b) return false;
  return a === b || a.indexOf(b + " ") === 0;
}
/* The graph library ends every bubble drag by sending the orbit controls a made-up "pointerup"
   (no pointer id). With a mouse the controls still hold the real pointer at that moment, and go
   looking for a touch position they never stored: "Cannot read properties of undefined (reading
   'x')" in the console at the end of each drag. The real pointerup follows and releases the
   pointer properly, so this made-up one has nothing to do: pointeurFantome says when to skip it —
   a synthetic event, one pointer still held, no position known for it. A touch drag (position
   known) goes through as before. Pure. */
function pointeurFantome(ev, pointeurs, positions) {
  if (!ev || ev.isTrusted !== false || !pointeurs || pointeurs.length !== 1) return false;
  return !(positions && positions[pointeurs[0]]);
}
/* Names never pile up: given screen boxes { x, y, w, h, poids } (centre, size in px), keep the
   heaviest first and drop every box that would touch one already kept (marge px of air around).
   Returns an array of booleans, same order as the input. Pure; ≈50 boxes, so n² is nothing. */
function desencombrer(boites, marge) {
  var m = marge == null ? 3 : marge, garde = [], out = [];
  var ordre = boites.map(function(_, i) { return i; }).sort(function(a, b) { return (boites[b].poids || 0) - (boites[a].poids || 0) || a - b; });
  for (var i = 0; i < boites.length; i++) out.push(false);
  for (var k = 0; k < ordre.length; k++) {
    var b = boites[ordre[k]], libre = !!b && b.w > 0 && b.h > 0;
    for (var j = 0; libre && j < garde.length; j++) {
      var g = garde[j];
      if (Math.abs(b.x - g.x) * 2 < b.w + g.w + 2 * m && Math.abs(b.y - g.y) * 2 < b.h + g.h + 2 * m) libre = false;
    }
    if (libre) { garde.push(b); out[ordre[k]] = true; }
  }
  return out;
}
/* Framing the whole graph: the centre (mean of the points) and the camera distance at which a
   sphere holding `part` of the points (default 0.95 — a few stragglers may touch the edge, they
   must not shrink everyone else) fills the smaller side of the stage. Tighter than the library's
   zoomToFit, which frames the bounding box of everything and left the graph in the middle third.
   Pure: points are { x, y, z }; fovDeg is the vertical field of view; aspect = width / height. */
var CADRAGE_AIR_DEBOUT = 1.2;
function cadrage(points, fovDeg, aspect, part) {
  var pts = (points || []).filter(function(p) { return p && isFinite(p.x) && isFinite(p.y) && isFinite(p.z); });
  if (!pts.length) return null;
  var cx = 0, cy = 0, cz = 0;
  pts.forEach(function(p) { cx += p.x; cy += p.y; cz += p.z; });
  cx /= pts.length; cy /= pts.length; cz /= pts.length;
  var d = pts.map(function(p) { return Math.hypot(p.x - cx, p.y - cy, p.z - cz); }).sort(function(a, b) { return a - b; });
  var k = part > 0 && part <= 1 ? part : 0.95;
  var rayon = Math.max(1, d[Math.min(d.length - 1, Math.ceil(k * d.length) - 1)]);
  var tanV = Math.tan((fovDeg > 0 && fovDeg < 180 ? fovDeg : 50) * Math.PI / 360);
  var tan = Math.min(tanV, tanV * (aspect > 0 ? aspect : 1));
  // Upright (a phone), the width is the short side and names stick out of the cloud sideways: a
  // little more air there, so that the names of the outer groups are whole.
  return { centre: [cx, cy, cz], rayon: rayon, distance: rayon / tan * (aspect > 0 && aspect < 1 ? CADRAGE_AIR_DEBOUT : 1.08) };
}
/** "Only this group": what is hidden after a tap on the group `id`. ordre = the groups' ids.
    A tap on the only group shown shows everything again. The notes that are in no group ("other")
    follow the others: hidden with them, back with them. → a new { theme: true } */
function masquesIsoles(masques, ordre, id) {
  var m = masques || {}, out = {};
  var seul = ordre.every(function(t) { return (t === id) === !m[t]; });
  if (seul || ordre.indexOf(id) < 0) return out;
  ordre.forEach(function(t) { if (t !== id) out[t] = true; });
  out.other = true;
  return out;
}
/** One group shown or hidden (the legend on a computer). Once every group is shown again, so are
    the notes that are in none: nothing stays hidden without a chip to bring it back. */
function masquesBascule(masques, ordre, id) {
  var out = {};
  Object.keys(masques || {}).forEach(function(k) { if (masques[k] === true) out[k] = true; });
  if (out[id]) delete out[id]; else out[id] = true;
  if (!ordre.some(function(t) { return out[t]; })) delete out.other;
  return out;
}
/** The groups in figures: { id: { notes, jour, sous: { folder: n } } } for the ids of `ordre`.
    jour = the notes changed in the last `dayMs` before `now`. */
function compterGroupes(nodes, ordre, now, dayMs) {
  var out = {};
  ordre.forEach(function(t) { out[t] = { notes: 0, jour: 0, sous: {} }; });
  (nodes || []).forEach(function(n) {
    var g = n && out[n.theme];
    if (!g) return;
    g.notes++;
    if (typeof n.mtime === "number" && now - n.mtime >= 0 && now - n.mtime < dayMs) g.jour++;
    var st = n.subtheme || "general";
    g.sous[st] = (g.sous[st] || 0) + 1;
  });
  return out;
}
function masquesValides(masques, themes) {
  var out = {};
  Object.keys(masques || {}).forEach(function(k) {
    if (masques[k] === true && (themes.indexOf(k) >= 0 || k === "index" || k === "other")) out[k] = true;
  });
  return out;
}

/* ---- i18n (public/i18n.js, public/i18n/<code>.json) ----
   app.js never blocks on the language file: window.MemglowI18n.t is used once loaded (and kept
   live — see "memglow:language" below); until then, and in the Node tests (no window/document at
   all), T() falls back to this small English copy of the few keys app.js itself renders. Static
   Settings labels live in index.html (data-i18n) and are translated by i18n.js directly: app.js
   does not need them. Kept in sync with public/i18n/en.json by a test. */
var EN_APP = {
  "theme.index": "Index", "theme.other": "Other", "theme.note": "Note",
  "journal.actionRead": "Read", "journal.actionSearch": "Search", "journal.actionWrite": "Write",
  "journal.actionAdded": "New note", "journal.actionChanged": "Note changed", "journal.actionMoved": "Note moved", "journal.actionRemoved": "Note removed",
  "journal.actionGeneric": "Activity",
  "journal.sourceAgent": "Agent", "journal.sourceDemo": "Demo", "journal.sourceFile": "File",
  "journal.channelFile": "file", "journal.channelDemo": "demo",
  "journal.diffBadge": "± view",
  "diff.notFound": "Change not found.", "diff.lineWord": { one: "line", other: "lines" },
  "panel.written": "Written {when}",
  "panel.tokens": { one: "≈ {show} token", other: "≈ {show} tokens" },
  "cost.moreCount": "+ {n} more.",
  "panel.outgoingLinks": { one: "{n} outgoing link", other: "{n} outgoing links" },
  "panel.incoming": "{n} incoming",
  "common.today": "today", "common.yesterday": "yesterday",
  "common.daysAgo": { one: "{n} day ago", other: "{n} days ago" },
  "common.reload": "Reload", "common.retry": "Retry",
  "note.loadFailed": "This note could not be loaded. Check your connection and try again.", "note.gone": "This note is no longer in the memory.",
  "search.noMatch": "No matching note.", "search.none": "No note for “{q}”.",
  "groups.title": "My groups",
  "stage.paletteRecent": "Last written", "stage.paletteMove": "choose", "stage.paletteOpen": "open", "stage.paletteClose": "close", "stage.moreNotes": "+ {n} more",
  "status.loading": "Loading the graph…", "status.noNotes": "No notes yet.",
  "error.libraryFailed": "The graph library could not load.",
  "error.loadFailed": "Could not load the memory. Reload the page.",
  "error.webgl": "Your browser cannot display 3D here (WebGL unavailable).",
  "error.connectionLost": "Connection lost. Check your network and retry.",
  "error.unauthorized": "Unauthorized. Reload the page to sign in again.",
  "error.serverError": "Server error. Please retry.",
  "stats.notesWord": { one: "note", other: "notes" }, "stats.linksWord": { one: "link", other: "links" }, "stats.outside": "in no group"
};
/** Same interpolation/plural rule as public/i18n.js (resolveText), duplicated on purpose: every
    page script here is self-contained (see esc()/costEsc()/aiEsc(), each its own copy too). */
function resolveTextApp(dict, key, params) {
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
  return str.replace(/\{(\w+)\}/g, function(m, name) {
    return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m;
  });
}
function defaultT(key, params) {
  var M = typeof window !== "undefined" && window.MemglowI18n;
  if (M && M.dict && Object.prototype.hasOwnProperty.call(M.dict, key)) return M.t(key, params);
  return resolveTextApp(EN_APP, key, params);
}

/* Numbers and times in the memglow language (the Settings choice, window.MemglowI18n.lang() — not
   the browser locale, which the journal clock used to follow), with Intl. Same options as
   public/i18n.js formatNumber/formatTime/formatDateTime, copied so this file stays self-contained;
   `lang` defaults to the page language, English in the Node tests and without Intl. */
var APP_FMT = {};
function appLang() {
  var M = typeof window !== "undefined" && window.MemglowI18n;
  return M && typeof M.lang === "function" ? M.lang() : "en";
}
function appIntl(kind, lang, opts, key) {
  var k = kind + "|" + lang + "|" + key;
  if (!Object.prototype.hasOwnProperty.call(APP_FMT, k)) {
    var f = null;
    try { if (typeof Intl !== "undefined" && Intl[kind]) f = new Intl[kind](lang, opts); } catch (e) { f = null; }
    APP_FMT[k] = f || (lang !== "en" ? appIntl(kind, "en", opts, key) : null);
  }
  return APP_FMT[k];
}
function deux(n) { return (n < 10 ? "0" : "") + n; }
/** 1234 → "1,234" (en), "1 234" (fr), "1.234" (de)… */
function appNum(n, lang) {
  n = Math.round(Number(n) || 0);
  var f = appIntl("NumberFormat", lang || appLang(), { maximumFractionDigits: 0 }, "n");
  return f ? f.format(n) : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
/** Clock of a journal line (local time): "02:05:09 PM" (en), "14:05:09" (fr)… */
function appTime(ms, lang) {
  var d = new Date(ms);
  if (!isFinite(d.getTime())) return "";
  var f = appIntl("DateTimeFormat", lang || appLang(), { hour: "2-digit", minute: "2-digit", second: "2-digit" }, "time");
  return f ? f.format(d) : deux(d.getHours()) + ":" + deux(d.getMinutes()) + ":" + deux(d.getSeconds());
}
/** Day, short month and time (local): "Sep 30, 02:05:09 PM" (en), "30 sept., 14:05:09" (fr)… */
function appDateTime(ms, lang) {
  var d = new Date(ms);
  if (!isFinite(d.getTime())) return "";
  var f = appIntl("DateTimeFormat", lang || appLang(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }, "datetime");
  return f ? f.format(d) : d.toISOString().slice(0, 19).replace("T", " ");
}

/* Activity journal line: ACTION · GROUP · NOTE · MACHINE · CHANNEL · TOOL ("Write · Projects ·
   Smart home · laptop · hook · Claude Code"), for an activity as for "Note changed / New note /
   Note removed" (channel "file": seen on disk, no machine or tool). The group is the top-level
   theme, spelled out (`names`: { themeId: label }). The colour of the dot (the action's colour
   for an activity on a single note) is decided elsewhere and does not change.
   Backward compatible: `machine` and `channel` are optional — an activity sent before v0.4 (or by
   a sender that does not know about them) has neither, and the line reads exactly as it used to:
   ACTION · GROUP · NOTE · TOOL. o: { type, theme, label, more, source, machine, channel }.
   `source` "mcp" is the generic placeholder every mcp-proxy/memory-server report falls back to
   when the specific MCP tool is not known to the caller — right after a channel that already says
   "MCP proxy" / "memory server" it would just repeat the same word ("MCP proxy · MCP"), so it is
   hidden in that one case (REDUNDANT_GENERIC_SOURCE below). Any other source — a real agent/CLI
   name, or, once a sender passes it, the specific tool, e.g. "search_notes" — is shown as before.
   T defaults to the page language (defaultT); tests pass the 2-argument form and get English.
   Pure otherwise. */
var JOURNAL_ACTION_KEYS = {
  read: "journal.actionRead", search: "journal.actionSearch", write: "journal.actionWrite",
  added: "journal.actionAdded", changed: "journal.actionChanged", moved: "journal.actionMoved", removed: "journal.actionRemoved"
};
var SOURCE_TRANSLATED_KEYS = { agent: "journal.sourceAgent", demo: "journal.sourceDemo", file: "journal.sourceFile" };
// Product names: never translated (CLAUDE.md: "garde les noms de produits... tels quels").
var SOURCE_LABELS = {
  claude: "Claude Code", "claude-code": "Claude Code", codex: "Codex", gemini: "Gemini CLI", cursor: "Cursor",
  copilot: "Copilot", windsurf: "Windsurf", cline: "Cline", mcp: "MCP"
};
// "channel": how the event reached memglow (see docs/api.md). Unknown values are shown as sent.
// "hook", "MCP proxy" and "API" are technical names, the same in every language; "file" and "demo"
// are words, translated (CHANNEL_TRANSLATED_KEYS, English in CHANNEL_LABELS for reference).
var CHANNEL_LABELS = {
  hook: "hook", "mcp-proxy": "MCP proxy", "memory-server": "memory server", file: "file", api: "API", demo: "demo"
};
var CHANNEL_TRANSLATED_KEYS = { file: "journal.channelFile", demo: "journal.channelDemo" };
// A channel whose own label already says "this came through MCP": its generic "mcp" source
// would just repeat it ("MCP proxy · MCP", "memory server · MCP") and is dropped — see the
// function comment above. Any other source under the same channel (a real agent/CLI name, or a
// specific tool) is unaffected.
var REDUNDANT_GENERIC_SOURCE = { "mcp-proxy": "mcp", "memory-server": "mcp" };
function formatJournalLine(o, names, T) {
  T = T || defaultT;
  o = o || {};
  names = names || {};
  var theme = typeof o.theme === "string" && o.theme ? o.theme : "other";
  var group = Object.prototype.hasOwnProperty.call(names, theme) && names[theme] ? String(names[theme])
    : theme === "index" ? T("theme.index") : T("theme.other");
  var more = Math.max(0, Math.floor(Number(o.more) || 0));
  var src = typeof o.source === "string" ? o.source : "";
  var mach = typeof o.machine === "string" ? o.machine : "";
  var chan = typeof o.channel === "string" ? o.channel : "";
  var srcRedundant = REDUNDANT_GENERIC_SOURCE[chan] === src;
  var p = {
    action: Object.prototype.hasOwnProperty.call(JOURNAL_ACTION_KEYS, o.type) ? T(JOURNAL_ACTION_KEYS[o.type]) : T("journal.actionGeneric"),
    theme: theme,
    group: group,
    note: String(o.label == null ? "" : o.label) + (more ? " +" + more : ""),
    machine: mach,
    channel: Object.prototype.hasOwnProperty.call(CHANNEL_TRANSLATED_KEYS, chan) ? T(CHANNEL_TRANSLATED_KEYS[chan])
      : Object.prototype.hasOwnProperty.call(CHANNEL_LABELS, chan) ? CHANNEL_LABELS[chan] : chan,
    source: srcRedundant ? "" : Object.prototype.hasOwnProperty.call(SOURCE_LABELS, src) ? SOURCE_LABELS[src]
      : Object.prototype.hasOwnProperty.call(SOURCE_TRANSLATED_KEYS, src) ? T(SOURCE_TRANSLATED_KEYS[src]) : src
  };
  p.text = [p.action, p.group, p.note, p.machine, p.channel, p.source].filter(function(x) { return x; }).join(" · ");
  return p;
}

/* Saved view (GET/PUT /api/view, lib/view.js): one per memglow instance, the same on every device.
   The page keeps its settings as strings under French keys (the localStorage form, which stays a
   cache: "1"/"0", numbers as text, hidden themes as JSON); the server keeps them TYPED under English
   keys. VIEW_SETTINGS maps one to the other: local key → [api key, type, bounds or values
   (local value → api value)]. Must match SETTINGS in lib/view.js (checked by a test). */
var VIEW_SETTINGS = {
  ecart: ["spread", "number", 1, 30],
  gravite: ["gravity", "number", 0, 10],
  marge: ["spacing", "number", 0, 20],
  facteurTaille: ["bubbleSize", "number", 0.5, 3],
  vitesse: ["signalSpeed", "number", 0.3, 2],
  distNoms: ["nameDistance", "number", 1, 20],
  lueur: ["glow", "number", 0, 2],
  taille: ["sizeBy", "choice", { liens: "links", jetons: "tokens" }],
  fond: ["background", "choice", { profond: "deep", uni: "plain", nuit: "night", clair: "light" }],
  liens: ["linksAtRest", "choice", { masques: "hidden", discrets: "subtle", visibles: "visible" }],
  noms: ["names", "choice", { aucun: "none", actifs: "active", tous: "all" }],
  rotation: ["autoRotate", "bool"],
  influx: ["ambientFlow", "bool"],
  grouper: ["groupByTheme", "bool"],
  sousCats: ["subThemes", "bool"],
  fixer: ["keepDragged", "bool"],
  suivre: ["followActivity", "bool"],
  masquesThemes: ["hiddenThemes", "themes"],
  langue: ["language", "choice", { en: "en", fr: "fr", de: "de", es: "es", "pt-BR": "pt-BR", ja: "ja", ko: "ko", "zh-CN": "zh-CN" }],
  // Forces (Settings → Forces, 2026-10-01): see chargeStrength/linkRestDistance/linkRestStrength
  // above for what each one multiplies. "liens" (plural, "Links at rest") stays the preset picker;
  // "opaciteLiens" is its intensity, in the same Links section.
  repulsion: ["repulsion", "number", 0.3, 3],
  forceLiens: ["linkForce", "number", 0.2, 3],
  distanceLiens: ["linkDistance", "number", 0.3, 3],
  opaciteLiens: ["linkOpacity", "number", 0, 3]
};
/** Typed settings (server) → { localKey: string } (localStorage form). Unknown keys ignored. */
function settingsToLocal(s) {
  var out = {};
  if (!s || typeof s !== "object") return out;
  Object.keys(VIEW_SETTINGS).forEach(function(k) {
    var d = VIEW_SETTINGS[k], api = d[0];
    if (!Object.prototype.hasOwnProperty.call(s, api)) return;
    var v = s[api];
    if (d[1] === "number" && typeof v === "number" && isFinite(v)) out[k] = String(v);
    else if (d[1] === "choice" && typeof v === "string") {
      Object.keys(d[2]).forEach(function(local) { if (d[2][local] === v) out[k] = local; });
    } else if (d[1] === "bool" && typeof v === "boolean") out[k] = v ? "1" : "0";
    else if (d[1] === "themes" && Array.isArray(v)) {
      var m = {};
      v.forEach(function(x) { if (typeof x === "string") m[x] = true; });
      out[k] = JSON.stringify(m);
    }
  });
  return out;
}
/** read(localKey) → string or null; returns the typed settings to send (unset keys left out). */
function settingsFromLocal(read) {
  var out = {};
  Object.keys(VIEW_SETTINGS).forEach(function(k) {
    var s = read(k);
    if (s === null || s === undefined) return;
    var d = VIEW_SETTINGS[k], api = d[0];
    if (d[1] === "number") {
      var n = parseFloat(s);
      if (isFinite(n) && n >= d[2] && n <= d[3]) out[api] = n;
    } else if (d[1] === "choice") {
      if (Object.prototype.hasOwnProperty.call(d[2], s)) out[api] = d[2][s];
    } else if (d[1] === "bool") out[api] = s === "1";
    else if (d[1] === "themes") {
      try {
        var m = JSON.parse(s) || {};
        out[api] = Object.keys(m).filter(function(x) { return m[x] === true; });
      } catch (e) { /* unreadable: left out */ }
    }
  });
  return out;
}

/* Saved layout → graph nodes, BEFORE they go to the simulation.
   - a node with a saved position takes it back (zero speed); if it was pinned, fx/fy/fz too;
   - a node without one (a note added since) is put near near(n) — its sub-theme bubble, or the
     centre of its group — shifted by a small offset derived from its id (deterministic, never two
     new notes on the same point). near(n) may use nodes already restored: saved positions are set
     first, in one pass, then the others.
   Returns { restored, placed }. Pure (no three.js), testable. */
function offsetFor(id, radius) {
  var h = 2166136261;
  for (var i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  var u = (h % 1000) / 1000, w = ((h >>> 10) % 1000) / 1000;
  var th = u * Math.PI * 2, ph = Math.acos(2 * w - 1);
  return { x: radius * Math.sin(ph) * Math.cos(th), y: radius * Math.sin(ph) * Math.sin(th), z: radius * Math.cos(ph) };
}
function seedPositions(nodes, layout, near, radius) {
  var pos = (layout && layout.positions) || {}, pinned = {}, restored = 0, placed = 0;
  ((layout && layout.pinned) || []).forEach(function(id) { pinned[id] = true; });
  var without = [];
  (nodes || []).forEach(function(n) {
    var p = Object.prototype.hasOwnProperty.call(pos, n.id) ? pos[n.id] : null;
    if (p && p.length === 3 && isFinite(p[0]) && isFinite(p[1]) && isFinite(p[2])) {
      n.x = p[0]; n.y = p[1]; n.z = p[2]; n.vx = n.vy = n.vz = 0;
      if (pinned[n.id]) { n.fx = p[0]; n.fy = p[1]; n.fz = p[2]; }
      restored++;
    } else if (typeof n.x !== "number" || !isFinite(n.x)) without.push(n);
  });
  if (!restored) return { restored: 0, placed: 0 }; // nothing saved: the simulation starts from scratch
  without.forEach(function(n) {
    var c = near ? near(n) : null;
    if (!c || !isFinite(c.x) || !isFinite(c.y) || !isFinite(c.z)) return;
    var e = offsetFor(String(n.id), radius || 12);
    n.x = c.x + e.x; n.y = c.y + e.y; n.z = c.z + e.z; n.vx = n.vy = n.vz = 0;
    placed++;
  });
  return { restored: restored, placed: placed };
}
/* Current layout to save: rounded positions (0.01) of placed nodes, pinned ones (fx set), at most
   `max` (the server keeps 2000). Pure. */
function layoutOf(nodes, max) {
  var positions = {}, pinned = [], n = 0, lim = max || 2000;
  function r(x) { return Math.round(x * 100) / 100; }
  for (var i = 0; i < (nodes || []).length && n < lim; i++) {
    var o = nodes[i];
    if (!o || typeof o.id !== "string" || !isFinite(o.x) || !isFinite(o.y) || !isFinite(o.z)) continue;
    positions[o.id] = [r(o.x), r(o.y), r(o.z)];
    if (o.fx != null && isFinite(o.fx)) pinned.push(o.id);
    n++;
  }
  return { positions: positions, pinned: pinned };
}

/* No failed load or action fails silently (graph, note, saved view, SSE — cost.js/zones.js/
   assistant.js duplicate this same trio, each self-contained like the rest of this file).
   `mgBannerKind(err)`: classifies a fetch failure from the Error thrown when `!r.ok` (with
   `.mgStatus` set to the HTTP status by the caller, see below) or a plain rejected fetch (offline,
   DNS, CORS — no response, no status at all): "auth" (401/403), "server" (any other non-2xx) or
   "network" (no response reached the page).
   `mgErrorBanner(els, kind, T, retry)`: fills and shows a banner `{ root, msg, btn }` — three
   already-existing elements (public/index.html's #mg-banner/#mg-banner-msg/#mg-banner-btn), shared
   by every page script, rather than each creating its own (pure DOM, no document.getElementById
   inside: testable with a tiny fake `els`, same approach as setupSheet above). "auth" always offers
   "Reload" (memglow's HTTP Basic auth, MEMGLOW_PASSWORD, is stateless: a fresh request is the only
   way to be asked for credentials again); any other kind offers "Retry" when the caller passes one
   (it re-runs the failed action), "Reload" otherwise.
   `mgClearBanner(els)`: hides it again once a request of that kind succeeds. */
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
  els.btn.onclick = canRetry ? retry : function() {
    if (typeof window !== "undefined" && window.location) window.location.reload();
  };
  els.root.hidden = false;
}
function mgClearBanner(els) {
  if (els && els.root) els.root.hidden = true;
}

if (typeof module !== "undefined" && module.exports) module.exports = {
  creerSuiviCamera, cadreNote, noeudsSuivis, vueProche, vueACadrer, memeVue, CADRAGE_AIR_DEBOUT, SUIVI_PLANCHER, SUIVI_PART, creerEnveloppe, creerCometes, hauteurPanneau, creerCible, CIBLE_COULEUR,
  COMPACT_QUERY, setupSheet, setupSearchFold, setupBackClose, plusProche, viseDoigt, suiviDoigts, chercherNotes, ideesDe, plierTexte, MOTS_EQUIVALENTS, lueurDensite, notesHorsGroupes,
  CIBLE_COULEUR_CLAIR, COULEUR_CLAIR_INDEX,
  rayonNote, rayonRelais, facteurTaille, plancherRayon, astuceUtile, basAstuce, distanceVisee, VISEE_DISTANCE, liensMontres, LIENS_PLIES, lignesNote, teinteProche, ombreProche, ombreNiveau, pasLayout, ALPHA_FIN, densiteLointaine, densiteLiens, filNoteOuverte, filSurvol, LIENS_PART_CLAIR, TEINTE_FIL, dureeComete, niveauLien, ecrireNappe, creerCollision,
  margeEffective, FONDS, fondValide, PLAQUE_NOM, ENCRE_NOM, fondPourTheme, decalageVue, pageSurScene, rangPalette, touchePalette, focusApresPalette, toucheReveil, notesRecentes, souffleLueur, luminanceRelative, teinteLisible, ENCRE_NOM_CLAIR, opaciteNom, masquesValides, masquesIsoles, masquesBascule, compterGroupes, RAYON_INDEX,
  pxNomRelais, hauteurNom, nomLisible, pxNom, NOM_LISIBLE_PX, cibleNommee, nomSousLaNote, desencombrer, cadrage, notesReperes, nomRedondant, pointeurFantome, nomCourt, REPERES_MAX, REPERES_DEGRE_MIN, NOM_CIBLE_H, NOM_CIBLE_PX, NOM_RELAIS_PX_MIN, NOM_RELAIS_PX_MAX, echelleAnneau, ANNEAU_PX, ANNEAU_PX_PLUS,
  chargeStrength, linkRestDistance, linkRestStrength, linkRestOpacity,
  JOURNAL_ACTION_KEYS, SOURCE_LABELS, SOURCE_TRANSLATED_KEYS, CHANNEL_LABELS, CHANNEL_TRANSLATED_KEYS, formatJournalLine, VIEW_SETTINGS, settingsToLocal, settingsFromLocal,
  offsetFor, seedPositions, layoutOf, BACK_STEPS, EN_APP, resolveTextApp, defaultT, appNum, appTime, appDateTime,
  mgBannerKind, mgErrorBanner, mgClearBanner, noteEchouee
};
(function() {
  "use strict";
  if (typeof document === "undefined") return;
  var T = defaultT; // live page language: reads window.MemglowI18n at call time, English otherwise
  var el = document.getElementById("mem-graphe");
  if (!el) return;
  var etat = document.getElementById("mem-etat");
  function dire(t) {
    if (etat) {
      etat.textContent = t;
      etat.hidden = !t;
    }
  }
  if (!window.MemglowGraph) {
    dire(T("error.libraryFailed"));
    return;
  }
  // Shared error banner (mgErrorBanner/mgClearBanner above): one set of elements in index.html,
  // used by this file and by cost.js/zones.js/assistant.js alike.
  var banner = { root: document.getElementById("mg-banner"), msg: document.getElementById("mg-banner-msg"), btn: document.getElementById("mg-banner-btn") };
  // ---- Saved view of this instance, server side (GET/PUT /api/view) ----
  // Read BEFORE settings and graph are set up: every browser and device that opens this instance
  // gets the same view (settings, bubble layout, pinned bubbles, camera). localStorage stays a
  // cache: fallback when the server does not answer within 2.5 s, and a local copy of each setting.
  var URL_VUE = el.getAttribute("data-vue");
  var CLE_DISPO = "memglow.view"; // local cache of the layout (positions, pinned, camera)
  function lireLocal(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function ecrireLocal(k, v) {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (e) {
      // Private browsing / storage disabled or full: nothing lost that matters here, the server's
      // own saved view (chargerVue/envoyerVue below) is the real copy on every other device anyway.
    }
  }
  function dispoLocale() {
    try {
      var d = JSON.parse(lireLocal(CLE_DISPO) || "null");
      return d && typeof d === "object" ? d : null;
    } catch (e) {
      return null;
    }
  }
  function chargerVue(suite) {
    var fini = false;
    function finir(v) {
      if (fini) return;
      fini = true;
      suite(v);
    }
    if (!URL_VUE || !window.fetch) return finir(null);
    var ctrl = window.AbortController ? new AbortController() : null;
    setTimeout(function() {
      if (ctrl) ctrl.abort();
      finir(null);
    }, 2500);
    fetch(URL_VUE, { credentials: "same-origin", signal: ctrl ? ctrl.signal : void 0 }).then(function(r) {
      if (!r.ok) { var e = new Error(String(r.status)); e.mgStatus = r.status; throw e; }
      mgClearBanner(banner);
      return r.json();
    }).then(finir).catch(function(e) {
      // Offline, slow or a transient server hiccup: the local cache (settings) already keeps the
      // page usable without the server's view (see lib/view.js: "comfort, not access control"), and
      // the graph fetch right after surfaces a real, ongoing outage with its own banner — so only a
      // confirmed auth failure is flagged this early, since it would also block every other request.
      if (mgBannerKind(e) === "auth") mgErrorBanner(banner, "auth", T);
      finir(null);
    });
  }
  chargerVue(demarrer);

  // The rest of the page, once the saved view is known (not re-indented, to keep history readable).
  function demarrer(vueServeur) {
  var serveurOk = !!(vueServeur && typeof vueServeur === "object");
  // Settings: the instance's (server) win and fill the local cache; without an answer from the
  // server, the local cache alone (offline, slow server: the page works anyway).
  var reglagesVue = serveurOk ? settingsToLocal(vueServeur.settings) : null;
  if (reglagesVue) Object.keys(reglagesVue).forEach(function(k) { ecrireLocal("memglow." + k, reglagesVue[k]); });
  // The saved language, if any, wins over whatever i18n.js already started loading (its own
  // detect() only had the local cache and navigator.languages to go on, synchronously, before this
  // fetch resolved).
  if (reglagesVue && reglagesVue.langue && window.MemglowI18n && window.MemglowI18n.lang() !== reglagesVue.langue) {
    window.MemglowI18n.setLanguage(reglagesVue.langue);
  }
  // First visit of an instance with nothing saved yet: this browser's local settings go up.
  var migrerReglages = serveurOk && !Object.keys(reglagesVue || {}).length;
  // Layout: the instance's if it has one, otherwise the local cache (server unreachable only).
  var dispoDepart = null;
  if (serveurOk && vueServeur.positions && Object.keys(vueServeur.positions).length) {
    dispoDepart = { positions: vueServeur.positions, pinned: vueServeur.pinned || [], camera: vueServeur.camera || null };
    ecrireLocal(CLE_DISPO, JSON.stringify(dispoDepart));
  } else if (!serveurOk) dispoDepart = dispoLocale();
  else if (vueServeur.camera) dispoDepart = { positions: {}, pinned: [], camera: vueServeur.camera };

  function lireReglage(cle, defaut) {
    if (reglagesVue && Object.prototype.hasOwnProperty.call(reglagesVue, cle)) return reglagesVue[cle];
    var v = lireLocal("memglow." + cle);
    return v === null ? defaut : v;
  }
  function lireReglageBrut(cle) {
    return lireReglage(cle, null);
  }
  var minuterieReglages = null, reglagesSales = false;
  function garderReglage(cle, v) {
    ecrireLocal("memglow." + cle, String(v));
    if (reglagesVue) reglagesVue[cle] = String(v);
    reglagesSales = true;
    clearTimeout(minuterieReglages);
    minuterieReglages = setTimeout(envoyerReglages, 500); // a slider being dragged = one request
  }
  // PUT with memglow's own header (the server refuses a write without it: CSRF guard).
  function envoyerVue(corps, garder) {
    if (!URL_VUE || !window.fetch) return;
    try {
      fetch(URL_VUE, {
        method: "PUT", credentials: "same-origin", keepalive: !!garder,
        headers: { "Content-Type": "application/json", "X-Memglow": "1" },
        body: JSON.stringify(corps)
      }).then(function(r) {
        if (!r.ok) { var e = new Error(String(r.status)); e.mgStatus = r.status; throw e; }
        mgClearBanner(banner);
      }).catch(function(e) {
        // A save that fails otherwise stays quiet: the local cache (already written before this
        // call, see garderReglage/layoutOf callers) keeps the view for this browser even if the
        // server never gets it. A confirmed auth failure is the exception — it would also block
        // every other request, so it gets the same visible banner as everywhere else.
        if (mgBannerKind(e) === "auth") mgErrorBanner(banner, "auth", T);
      });
    } catch (e) {
      // offline: the local cache keeps the view
    }
  }
  function envoyerReglages(garder) {
    clearTimeout(minuterieReglages);
    if (!reglagesSales) return;
    reglagesSales = false;
    envoyerVue({ settings: settingsFromLocal(lireReglageBrut) }, garder);
  }
  if (migrerReglages && Object.keys(settingsFromLocal(lireReglageBrut)).length) {
    reglagesSales = true;
    setTimeout(envoyerReglages, 1500);
  }
  var modeNoms = lireReglage("noms", "aucun");
  if (["aucun", "actifs", "tous"].indexOf(modeNoms) < 0) modeNoms = "aucun";
  // Size by (links / token cost), bubble size factor (0.5-3), signal speed (0.3-2, 1 = 1.8 s per
  // link), background preset, name distance (in link lengths; 20 = always).
  var modeTaille = lireReglage("taille", "liens");
  if (["liens", "jetons"].indexOf(modeTaille) < 0) modeTaille = "liens";
  var facteur = facteurTaille(parseFloat(lireReglage("facteurTaille", "1")));
  var vitesse = parseFloat(lireReglage("vitesse", "1"));
  if (!(vitesse >= VITESSE_MIN && vitesse <= VITESSE_MAX)) vitesse = 1;
  var modeFond = fondValide(lireReglage("fond", "profond"));
  // 0.8 shell: the page has a light and a dark theme (boot.js resolves it before the first paint,
  // core.js switches it). The stage follows — paper takes the "Light" preset, ink never keeps it —
  // without touching the saved setting: the Background choice still picks among the dark presets.
  var BUS = typeof window !== "undefined" && window.memglow && typeof window.memglow.emit === "function" ? window.memglow : null;
  function emettre(nom, detail) {
    if (!BUS) return;
    try { BUS.emit(nom, detail); } catch (e) { /* a listener of another area failed: the stage goes on */ }
  }
  var themePage = null;
  try { themePage = document.documentElement.getAttribute("data-theme"); } catch (e) { themePage = null; }
  if (themePage === "light") modeFond = "clair";
  else if (themePage === "dark" && modeFond === "clair") modeFond = "profond";
  var distNoms = parseFloat(lireReglage("distNoms", "20"));
  if (!(distNoms >= 1 && distNoms <= 20)) distNoms = 20;
  var CFG = {};
  try {
    CFG = JSON.parse(document.getElementById("memglow-config").textContent || "{}");
  } catch (e) {
    CFG = {};
  }
  var MG = window.MemglowGraph;
  var THREE = MG.THREE;
  var reduit = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var avecCorps = CFG.showBodies !== false;
  var URL_NOTE = el.getAttribute("data-note");
  // "Light" background: every colour read from COULEUR below is darkened first (same hue, see
  // teinteLisible), and the index note gets a proper dark gold instead of its usual pale warm
  // white (too pale to scale down and stay warm). CIBLE_COULEUR_ACTIVE does the same for the
  // read/search/write highlight colour (comets, target rings, dots).
  var estClair = !!FONDS[modeFond].clair;
  var CIBLE_COULEUR_ACTIVE = estClair ? CIBLE_COULEUR_CLAIR : CIBLE_COULEUR;
  var COULEUR = { index: "#FFFFFF", autre: "#A9C9BF", other: "#A9C9BF" };
  // The colours as configured: COULEUR is re-derived from them when the page changes material
  // (poserMatiere, below) — a theme switch needs no reload.
  var COULEUR_BRUTE = {};
  var NOM_THEME = { index: T("theme.index"), autre: T("theme.note"), other: T("theme.other") };
  var ORDRE_THEMES = [];
  (CFG.themes || []).forEach(function(t) {
    COULEUR[t.id] = t.color;
    NOM_THEME[t.id] = t.label;
    ORDRE_THEMES.push(t.id);
  });
  Object.keys(COULEUR).forEach(function(k) { COULEUR_BRUTE[k] = COULEUR[k]; });
  function poserMatiere() {
    estClair = !!FONDS[modeFond].clair;
    CIBLE_COULEUR_ACTIVE = estClair ? CIBLE_COULEUR_CLAIR : CIBLE_COULEUR;
    Object.keys(COULEUR_BRUTE).forEach(function(k) { COULEUR[k] = estClair ? teinteLisible(COULEUR_BRUTE[k], true) : COULEUR_BRUTE[k]; });
    if (estClair) COULEUR.index = COULEUR_CLAIR_INDEX;
  }
  poserMatiere();
  var NOM_SOUS_THEME = CFG.subthemeLabels || {};
  function nomSousTheme(id) {
    if (NOM_SOUS_THEME[id]) return NOM_SOUS_THEME[id];
    var t = String(id || "").replace(/-/g, " ");
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function themeDe(n) {
    return n && n.theme || "other";
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function eclat(n) {
    var jours = (Date.now() - (n.mtime || 0)) / 864e5;
    if (jours < 1) return 1;
    if (jours < 3) return 0.85;
    if (jours < 10) return 0.65;
    if (jours < 30) return 0.5;
    return 0.34;
  }
  var degre = {}, reperes = {};
  function recompterDegres(data) {
    degre = {};
    data.links.forEach(function(l) {
      var s = typeof l.source === "object" ? l.source.id : l.source;
      var t = typeof l.target === "object" ? l.target.id : l.target;
      degre[s] = (degre[s] || 0) + 1;
      degre[t] = (degre[t] || 0) + 1;
    });
    var themeParId = {};
    data.nodes.forEach(function(n) { themeParId[n.id] = themeDe(n); });
    reperes = notesReperes(degre, REPERES_MAX, REPERES_DEGRE_MIN, function(id) { return themeParId[id] || ""; });
  }
  var geo = new THREE.SphereGeometry(1, 20, 14);
  var BLANC = new THREE.Color("#FFFFFF");
  var geoRelais = new THREE.SphereGeometry(1, 12, 8);
  function objetNoeud(n) {
    if (n.__relais) return objetRelais(n);
    var estIndex = themeDe(n) === "index";
    var c = new THREE.Color(COULEUR[themeDe(n)] || COULEUR.autre);
    var e = estIndex ? 1 : eclat(n);
    // The index, "sun" of the graph: warm white above 1 (the glow pass renders in float), so it is
    // always above the glow threshold, however old its last write. On "Light" the glow itself is
    // cut (see appliquerLueur below), so the index just keeps its already-darkened COULEUR.index
    // (COULEUR_CLAIR_INDEX) instead of being pushed brighter — pushing it would wash out on white.
    if (estIndex) { if (!estClair) c.set("#FFF3D6").multiplyScalar(1.15); }
    else c.multiplyScalar(0.25 + 0.95 * e);
    // On "Light" a translucent bubble blends toward the (near-white) background, so the opacity
    // floor is raised: otherwise a recent note, which already has the lowest floor, would nearly
    // vanish into it.
    var opaciteBase = estClair ? 0.78 : 0.55, opaciteGamme = estClair ? 0.22 : 0.45;
    var m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: c.clone(), transparent: true, opacity: opaciteBase + opaciteGamme * e }));
    // Shaded when seen from close (ombreProche); strength 0 = drawn exactly as before. Not the index.
    if (!estIndex) {
      m.material.aoMap = textureOmbre();
      m.material.aoMapIntensity = 0;
    }
    var r = rayonNote({ estIndex, mode: modeTaille, degre: degre[n.id], jetons: n.tokens, facteur });
    m.scale.setScalar(r);
    m.userData.rayon = r;
    m.userData.base = c;
    m.userData.opacite = opaciteBase + opaciteGamme * e;
    m.userData.minPx = estIndex ? 7 : 2.4;
    if (n.__phase === void 0) n.__phase = Math.random() * Math.PI * 2;
    n.__mesh = m;
    n.__nom = null;
    n.__halo = null;
    var g = new THREE.Group();
    g.add(m);
    if (estIndex) {
      // Corona: a soft additive halo that breathes slowly (see vivre()); never hovered or clicked.
      var halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: textureHalo(),
        color: new THREE.Color("#FFE7B8"),
        transparent: true,
        depthWrite: false,
        blending: ADDITIF,
        opacity: 0.4
      }));
      halo.scale.setScalar(r * 4.5);
      halo.renderOrder = -1;
      halo.raycast = function() {
      };
      g.add(halo);
      n.__halo = halo;
    }
    // A landmark note (see notesReperes) carries its name all the time — except in "all names"
    // mode, where every note already does.
    n.__nomRepere = null;
    if (reperes[n.id] && modeNoms !== "tous") {
      var sr = spriteTexte(nomCourt(n.label, NOM_REPERE_LONGUEUR), estClair ? ENCRE_NOM.papier : ENCRE_NOM.encre, 30, 600, NOM_REPERE_H, estClair ? PLAQUE_NOM.papier : PLAQUE_NOM.encre);
      sr.position.y = r + 3.2;
      sr.userData.ratio = sr.scale.x / sr.scale.y;
      sr.userData.h = NOM_REPERE_H;
      g.add(sr);
      n.__nomRepere = sr;
      if (n.__nomK === void 0) n.__nomK = 1; // declutter level, as for the sub-theme names
    }
    if (modeNoms === "aucun") return estIndex || n.__nomRepere ? g : m;
    var s = spriteNom(n.label);
    s.position.y = r + 3.5;
    s.visible = modeNoms === "tous";
    g.add(s);
    n.__nom = s;
    return g;
  }
  function objetRelais(n) {
    var c = new THREE.Color(COULEUR[n.theme] || COULEUR.autre);
    var base = c.clone().multiplyScalar(0.8);
    var m = new THREE.Mesh(geoRelais, new THREE.MeshBasicMaterial({ color: base.clone(), wireframe: true, transparent: true, opacity: 0.55 }));
    var r = rayonRelais(facteur);
    m.scale.setScalar(r);
    m.userData.rayon = r;
    m.userData.base = base;
    m.userData.opacite = 0.55;
    m.userData.minPx = 1.6;
    if (n.__phase === void 0) n.__phase = Math.random() * Math.PI * 2;
    n.__mesh = m;
    var g = new THREE.Group();
    g.add(m);
    // On "Light" the name is text, not a bubble: a darker shade of the theme's colour than the
    // bubble's (ENCRE_NOM_CLAIR: about 5:1 on its white backing, where the bubble tint gives 3.4:1).
    var s = spriteTexte(n.label, teinteLisible(COULEUR[n.theme] || COULEUR.autre, estClair, ENCRE_NOM_CLAIR), 30, 700, 4.4, estClair ? PLAQUE_NOM.papier : PLAQUE_NOM.encre);
    s.position.y = r + 3.6;
    s.userData.ratio = s.scale.x / s.scale.y;
    s.userData.h = 4.4;
    g.add(s);
    n.__nomRelais = s;
    if (n.__nomK === void 0) n.__nomK = 1; // declutter level (0 hidden → 1 shown), see trierNomsRelais
    return g;
  }
  var ADDITIF = 2; // THREE.AdditiveBlending (the constant is not exported by the bundle)
  // The shade of a bubble seen from close (ombreNiveau): one column of greys, top row = top of the
  // sphere, read by every note’s material as an occlusion map whose strength is 0 until the
  // bubble is big on screen (vivre). Data, not a colour: no colour space declared.
  var texOmbre = null;
  function textureOmbre() {
    if (texOmbre) return texOmbre;
    var c = document.createElement("canvas"), N = 64;
    c.width = 2;
    c.height = N;
    var ctx = c.getContext("2d");
    for (var y = 0; y < N; y++) {
      var g = Math.round(255 * ombreNiveau(1 - y / (N - 1)));
      ctx.fillStyle = "rgb(" + g + "," + g + "," + g + ")";
      ctx.fillRect(0, y, 2, 1);
    }
    texOmbre = new THREE.CanvasTexture(c);
    texOmbre.minFilter = THREE.LinearFilter;
    return texOmbre;
  }
  var texHalo = null;
  function textureHalo() {
    if (texHalo) return texHalo;
    var c = document.createElement("canvas");
    c.width = c.height = 128;
    var ctx = c.getContext("2d");
    var gr = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,255,255,0.9)");
    gr.addColorStop(0.18, "rgba(255,255,255,0.45)");
    gr.addColorStop(0.45, "rgba(255,255,255,0.12)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 128, 128);
    texHalo = new THREE.CanvasTexture(c);
    texHalo.colorSpace = "srgb";
    texHalo.minFilter = THREE.LinearFilter;
    return texHalo;
  }
  // Bubble size changed: radii updated in place (no rebuild); the collision reads userData.rayon,
  // so enlarged bubbles do not overlap.
  function redimensionnerBulles() {
    var tous = donnees.nodes.concat(listeRelais);
    for (var i = 0; i < tous.length; i++) {
      var n = tous[i], m = n.__mesh;
      if (!m) continue;
      var r = n.__relais ? rayonRelais(facteur) : rayonNote({ estIndex: themeDe(n) === "index", mode: modeTaille, degre: degre[n.id], jetons: n.tokens, facteur });
      m.userData.rayon = r;
      m.scale.setScalar(r);
      if (n.__halo) n.__halo.scale.setScalar(r * 4.5);
      if (n.__nom) n.__nom.position.y = r + 3.5;
      if (n.__nomRelais) n.__nomRelais.position.y = r + 3.6;
    }
  }
  function spriteNom(texte) {
    // Note names float above their bubble as plain text (no COULEUR tinting): near-white on the
    // dark presets, dark ink on "Light".
    return spriteTexte(texte, estClair ? ENCRE_NOM.papier : ENCRE_NOM.encre, 40, 600, 4.2);
  }
  // `plaque` (optional, a CSS colour): a rounded backing behind the text, for names that sit over
  // dense bubbles and links (sub-theme names) — the text stays readable whatever glows behind it.
  function spriteTexte(texte, couleur, px, graisse, h, plaque) {
    var c = document.createElement("canvas");
    var ctx = c.getContext("2d");
    var police = graisse + " " + px + "px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.font = police;
    var t = String(texte || "").slice(0, 48);
    c.width = Math.ceil(ctx.measureText(t).width) + 24;
    c.height = px + 20;
    ctx.font = police;
    ctx.textBaseline = "middle";
    if (plaque) {
      var x0 = 2, y0 = 5, w0 = c.width - 4, h0 = c.height - 10, ray = h0 / 2;
      ctx.fillStyle = plaque;
      ctx.beginPath();
      ctx.moveTo(x0 + ray, y0);
      ctx.arcTo(x0 + w0, y0, x0 + w0, y0 + h0, ray);
      ctx.arcTo(x0 + w0, y0 + h0, x0, y0 + h0, ray);
      ctx.arcTo(x0, y0 + h0, x0, y0, ray);
      ctx.arcTo(x0, y0, x0 + w0, y0, ray);
      ctx.closePath();
      ctx.fill();
    }
    ctx.shadowColor = "rgba(0,0,0,0.9)";
    ctx.shadowBlur = plaque ? 0 : 8;
    ctx.fillStyle = couleur;
    ctx.fillText(t, 12, c.height / 2);
    var tex = new THREE.CanvasTexture(c);
    // A canvas is painted in sRGB: say so. Left undeclared, the renderer took these pixels for
    // linear light and encoded them a second time on the way out — every name came out washed
    // (a theme colour drifted to near-white, a dark ink to mid-grey, the backing lost its depth).
    tex.colorSpace = "srgb";
    tex.minFilter = THREE.LinearFilter;
    var s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    s.scale.set(h * c.width / c.height, h, 1);
    return s;
  }
  var enveloppe = creerEnveloppe();
  var MAINTIEN_NOTE = 4e3, MAINTIEN_VOISIN = 2e3;
  function activer(id, force, maintien) {
    var n = parId[id];
    if (!n) return;
    var t = performance.now(), m = maintien || MAINTIEN_NOTE;
    enveloppe.activer(n, Math.min(1.2, force), m, t);
    var r = relaisDe(n);
    if (r) enveloppe.activer(r, Math.min(0.7, force * 0.45), m, t);
  }
  var cible = creerCible();
  var couleursCible = {};
  Object.keys(CIBLE_COULEUR).forEach(function(k) {
    couleursCible[k] = new THREE.Color(CIBLE_COULEUR_ACTIVE[k]);
  });
  var texAnneau = null;
  function textureAnneau() {
    if (texAnneau) return texAnneau;
    var c = document.createElement("canvas");
    c.width = c.height = 128;
    var ctx = c.getContext("2d");
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 6;
    ctx.shadowColor = "rgba(255,255,255,0.85)";
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(64, 64, 50, 0, Math.PI * 2);
    ctx.stroke();
    texAnneau = new THREE.CanvasTexture(c);
    texAnneau.minFilter = THREE.LinearFilter;
    return texAnneau;
  }
  var ciblees = [];
  var minuterieReduite = null;
  function objetsCible(n, type) {
    var hex = CIBLE_COULEUR_ACTIVE[type];
    var o = n.__cibleObj;
    if (o && o.type === type) return o;
    if (o) {
      graphe.scene().remove(o.nom);
      o.nom.material.map.dispose();
      o.nom.material.dispose();
    }
    // Plain ink on a firm backing: the ring says what happens (its colour), the name is for reading.
    var nom = spriteTexte(nomCourt(n.label, 34), estClair ? ENCRE_NOM.papier : ENCRE_NOM.encre, 46, 700, NOM_CIBLE_H, estClair ? PLAQUE_CIBLE.papier : PLAQUE_CIBLE.encre);
    nom.userData.ratio = nom.scale.x / nom.scale.y;
    nom.userData.h = NOM_CIBLE_H;
    nom.material.depthTest = false;
    nom.renderOrder = 21;
    graphe.scene().add(nom);
    if (!o) {
      var anneau = new THREE.Sprite(new THREE.SpriteMaterial({ map: textureAnneau(), transparent: true, depthWrite: false, depthTest: false }));
      anneau.renderOrder = 20;
      graphe.scene().add(anneau);
      o = n.__cibleObj = { anneau };
      ciblees.push(n);
    }
    o.anneau.material.color.set(hex);
    o.nom = nom;
    o.type = type;
    return o;
  }
  // "+ n more.": the notes touched with the one that is named (cibleNommee). One sprite, redrawn
  // only when the count changes.
  var resume = null, resumeNb = 0, cibleVue = null;
  function majResume(nb) {
    if (resume && resumeNb === nb) return resume;
    if (resume) {
      graphe.scene().remove(resume);
      resume.material.map.dispose();
      resume.material.dispose();
      resume = null;
    }
    resumeNb = nb;
    if (!(nb > 0)) return null;
    resume = spriteTexte(T("stage.moreNotes", { n: nb }), estClair ? ENCRE_NOM.papier : ENCRE_NOM.encre, 40, 600, NOM_CIBLE_H * 0.72, estClair ? PLAQUE_CIBLE.papier : PLAQUE_CIBLE.encre);
    resume.userData.ratio = resume.scale.x / resume.scale.y;
    resume.material.depthTest = false;
    resume.renderOrder = 21;
    graphe.scene().add(resume);
    return resume;
  }
  function retirerCible(n) {
    var o = n.__cibleObj;
    if (o) {
      graphe.scene().remove(o.anneau);
      graphe.scene().remove(o.nom);
      o.anneau.material.dispose();
      o.nom.material.map.dispose();
      o.nom.material.dispose();
    }
    n.__cibleObj = null;
    n.__cible = null;
    if (n.__mesh) n.__mesh.material.color.copy(n.__mesh.userData.base);
  }
  function cibler(id, type) {
    var n = parId[id];
    if (!n || themeDe(n) === "index" || !CIBLE_COULEUR_ACTIVE[type]) return;
    var t = performance.now();
    cible.activer(n, type, t);
    n.__cibleQuand = t;
    objetsCible(n, type);
    if (!reduit) activer(id, 1.2, cible.CLIGNOTEMENT_MS + MAINTIEN_NOTE);
    majCibles(t);
    if (reduit && !minuterieReduite) {
      minuterieReduite = setInterval(function() {
        majCibles(performance.now());
        if (!ciblees.length) {
          clearInterval(minuterieReduite);
          minuterieReduite = null;
        }
      }, 250);
    }
  }
  function colorerCible(n, st) {
    var m = n.__mesh;
    if (!m) return;
    if (!st.allume) {
      m.material.color.copy(couleursCible[st.type]).multiplyScalar(0.25);
      m.material.opacity = 0.35;
    } else {
      m.material.color.copy(m.userData.base).lerp(couleursCible[st.type], Math.min(1, 0.4 + 0.6 * st.force));
      m.material.opacity = Math.max(m.material.opacity, 0.7 + 0.3 * st.force);
    }
    m.scale.setScalar(Math.max(m.scale.x, m.userData.rayon * (1.6 + 0.9 * st.force)));
  }
  function majCibles(t) {
    // The name of a note an assistant is reading, searching or writing is what "live" means: like
    // the other names it keeps a minimum height on screen (NOM_CIBLE_PX; it was 3 px tall at the
    // opening view), grows upwards from where it sat, and clears the bubble as the bubble is drawn.
    var cp = ciblees.length && camera ? camera.position : null, hVue = el.clientHeight || 600;
    var tanC = cp ? Math.tan((camera.fov || 50) * Math.PI / 360) : 0;
    // One name for all of them: the latest touched that is on the scene (cibleNommee).
    var nommee = cibleNommee(ciblees.filter(function(c) {
      return c.__cibleObj && typeof c.x === "number" && visible(themeDe(c)) && cible.etat(c, t, reduit);
    }).map(function(c) { return { id: c.id, t: c.__cibleQuand || 0 }; }));
    cibleVue = null;
    for (var i = ciblees.length - 1; i >= 0; i--) {
      var n = ciblees[i], o = n.__cibleObj;
      var st = o && cible.etat(n, t, reduit);
      if (!st) {
        retirerCible(n);
        ciblees.splice(i, 1);
        continue;
      }
      var vu = typeof n.x === "number" && visible(themeDe(n));
      o.anneau.visible = vu;
      o.nom.visible = vu && !!nommee && nommee.id === n.id;
      if (!vu) continue;
      if (reduit) colorerCible(n, st);
      var r = n.__mesh && n.__mesh.userData.rayon || 2;
      o.anneau.position.set(n.x, n.y, n.z);
      var dC = cp ? Math.hypot(n.x - cp.x, n.y - cp.y, n.z - cp.z) : 0;
      o.anneau.scale.setScalar(echelleAnneau(r, st.anneau, dC, tanC, hVue));
      o.anneau.material.opacity = (0.95 - 0.4 * st.anneau) * st.force;
      var hC = cp ? hauteurNom(NOM_CIBLE_H, NOM_CIBLE_PX, dC, tanC, hVue) : NOM_CIBLE_H;
      // ...and never wider than the stage (a long title on a phone): smaller rather than cut.
      var pxL = cp ? pxNom(hC, dC, tanC, hVue) * o.nom.userData.ratio : 0, maxL = NOM_CIBLE_LARGEUR * (el.clientWidth || 800);
      if (pxL > maxL) hC = Math.max(NOM_CIBLE_H, hC * maxL / pxL);
      if (o.nom.userData.h !== hC) {
        o.nom.userData.h = hC;
        o.nom.scale.set(hC * o.nom.userData.ratio, hC, 1);
      }
      var rVu = Math.max(r, n.__mesh ? n.__mesh.scale.x : 0);
      // Above the note; under it when "above" is the top of the stage, where the counters, the
      // groups and their veil are (the latest note of a burst is often at the edge of the frame:
      // its name came out dimmed by the veil, half off the stage).
      var dyN = rVu * 2.4 + 6 + (hC - NOM_CIBLE_H) / 2, sens = 1;
      if (o.nom.visible && cp) {
        pointNom.set(n.x, n.y + dyN, n.z).project(camera);
        if (pointNom.z < 1 && nomSousLaNote((1 - pointNom.y) * hVue / 2, compact())) sens = -1;
      }
      o.nom.position.set(n.x, n.y + sens * dyN, n.z);
      o.nom.material.opacity = st.nom;
      if (o.nom.visible) {
        // The count of the others, one line beyond the name; and where both show, for the other
        // names to step aside (trierNomsRelais).
        var sm = majResume(nommee.autres), hS = hC * 0.72;
        if (sm) {
          sm.scale.set(hS * sm.userData.ratio, hS, 1);
          sm.position.set(n.x, o.nom.position.y + sens * (hC * 0.5 + hS * 0.62), n.z);
          sm.material.opacity = st.nom;
        }
        var hT = hC + (sm ? hS * 1.24 : 0);
        cibleVue = { x: n.x, y: o.nom.position.y + (sm ? sens * hS * 0.62 : 0), z: n.z, h: hT, ratio: Math.max(o.nom.userData.ratio * hC, sm ? sm.userData.ratio * hS : 0) / hT };
      }
    }
    if (!cibleVue && resume) majResume(0);
  }
  var dernierPas = performance.now();
  var suivi = null;
  var cometes = null;
  // Which sub-theme names to show: every 200 ms, the names' boxes on screen (projected through the
  // camera), heaviest group first; a name that would touch a kept one is faded out. Hidden themes
  // and names behind the camera take no room.
  var dernierTriNoms = 0, pointNom = new THREE.Vector3();
  var etendue = null; // centre, radius and number of the visible notes (see vivre)
  // The resting breath (docs/DESIGN-DIRECTION.md, stage goal 4): the glow swells and settles on the
  // brand dot's seven seconds — one uniform per frame, no object, no particle; still under reduced motion.
  var PERIODE_SOUFFLE = 7000, AMPLEUR_SOUFFLE = 0.1, lueurBase = 0;
  var densiteVue = 1; // densiteLointaine at the current camera: 1 up close, less when the graph is small on screen
  var boitesHudCache = [], boitesHudT = 0;
  function boitesHud() {
    var t = performance.now();
    if (boitesHudT && t - boitesHudT < 1000) return boitesHudCache;
    boitesHudT = t;
    boitesHudCache = [];
    if (compact() || !scene || !scene.querySelectorAll) return boitesHudCache;
    var o = el.getBoundingClientRect();
    Array.prototype.forEach.call(scene.querySelectorAll(".mem-hud__stat, .mem-legende, .mem-cherche, .mem-options > summary, .mem-options[open] > .mem-options__corps"), function(e) {
      var r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) boitesHudCache.push({ x: r.left - o.left + r.width / 2, y: r.top - o.top + r.height / 2, w: r.width + 16, h: r.height + 16, poids: Infinity }); // 8 px of air around each
    });
    return boitesHudCache;
  }
  function trierNomsRelais() {
    if (!camera) return;
    // Sub-theme names and landmark-note names share the room; a group's weight is its number of
    // notes, a landmark's a quarter of its links: a sub-theme name wins over the hub under it.
    var porteurs = sousCats ? listeRelais.slice() : [];
    for (var q = 0; q < donnees.nodes.length; q++) if (donnees.nodes[q].__nomRepere) porteurs.push(donnees.nodes[q]);
    if (!porteurs.length) return;
    var W = el.clientWidth || 800, H = el.clientHeight || 600, boites = [];
    for (var i = 0; i < porteurs.length; i++) {
      var r = porteurs[i], s = r.__nomRelais || r.__nomRepere, b = null;
      // A landmark named like a sub-theme (its own or another: "Xy tickets hub" is filed under
      // "Project") stays silent while that sub-theme's name is showing.
      if (r.__nomRepere && sousCats) {
        if (r.__jumeauxDe !== listeRelais) {
          r.__jumeauxDe = listeRelais;
          r.__jumeaux = listeRelais.filter(function(g) { return nomRedondant(r.label, g.label); });
        }
        for (var u = 0; s && u < r.__jumeaux.length; u++) {
          var g = r.__jumeaux[u];
          if (g.__nomVu !== false && g.__nomK > 0.5 && visible(themeDe(g))) s = null;
        }
      }
      if (s && typeof r.x === "number" && visible(themeDe(r))) {
        pointNom.set(r.x, r.y + s.position.y, r.z).project(camera);
        if (pointNom.z < 1 && Math.abs(pointNom.x) < 1.1 && Math.abs(pointNom.y) < 1.1) {
          var d = Math.hypot(r.x - camera.position.x, r.y - camera.position.y, r.z - camera.position.z);
          var px = s.userData.h * (H / 2) / (d * Math.tan((camera.fov || 50) * Math.PI / 360));
          // Too small to be read: it takes no room and is not drawn (__nomVu false → faded out).
          if (nomLisible(px)) b = { x: (pointNom.x + 1) * W / 2, y: (1 - pointNom.y) * H / 2, w: px * s.userData.ratio, h: px, poids: r.__relais ? r.nb : (degre[r.id] || 0) / 4 };
        }
      }
      boites.push(b || { x: 0, y: 0, w: 0, h: 0, poids: -1 });
    }
    // The HUD is the heaviest "name" of all: a sub-theme or landmark name never shows under the
    // counters, the legend, the search or Settings (computer layout; the phone has its own chips).
    var hud = boitesHud();
    // So is the name of the note an assistant is touching: nothing is written under it.
    if (cibleVue) {
      pointNom.set(cibleVue.x, cibleVue.y, cibleVue.z).project(camera);
      if (pointNom.z < 1) {
        var dV = Math.hypot(cibleVue.x - camera.position.x, cibleVue.y - camera.position.y, cibleVue.z - camera.position.z);
        var pxV = pxNom(cibleVue.h, dV, Math.tan((camera.fov || 50) * Math.PI / 360), H);
        hud = hud.concat([{ x: (pointNom.x + 1) * W / 2, y: (1 - pointNom.y) * H / 2, w: pxV * cibleVue.ratio + 12, h: pxV + 8, poids: Infinity }]);
      }
    }
    var vus = desencombrer(hud.concat(boites), 3);
    for (var j = 0; j < porteurs.length; j++) porteurs[j].__nomVu = vus[hud.length + j];
  }
  function vivre(t) {
    var dt = Math.min(100, t - dernierPas);
    dernierPas = t;
    if (!document.hidden) {
      var tous = sousCats ? donnees.nodes.concat(listeRelais) : donnees.nodes;
      // Minimum on-screen size and name fading: camera → bubble distance, no allocation.
      var cp = camera && camera.position, H = el.clientHeight || 600;
      var tanDemi = camera ? Math.tan((camera.fov || 50) * Math.PI / 360) : 0;
      var seuilNoms = distNoms >= 20 ? Infinity : distNoms * 18 * ecart;
      // How big the graph is on screen (twice a second: its centre and radius only move with the
      // layout or a filter), then how much of the floor fits at that size (densiteLointaine).
      if (!etendue || t - etendue.t > 500 || t < etendue.t) {
        var vis = donnees.nodes.filter(function(q) { return visible(themeDe(q)); });
        var cad = cadrage(vis, camera ? camera.fov : 50, 1);
        etendue = { t: t, c: cad ? cad.centre : null, rayon: cad ? cad.rayon : 0, nb: vis.length };
      }
      var dense = 1, fils = 1;
      if (cp && etendue.c && tanDemi > 0) {
        var dCentre = Math.hypot(etendue.c[0] - cp.x, etendue.c[1] - cp.y, etendue.c[2] - cp.z);
        // Inside the graph, or close to it: the floor as it is.
        if (dCentre > etendue.rayon) {
          var rayonPx = etendue.rayon * (H / 2) / (dCentre * tanDemi);
          dense = densiteLointaine(etendue.nb, rayonPx);
          // The resting threads thin out with the same on-screen radius (densiteLiens): one
          // opacity on their shared object, nothing rewritten. Not on "Light" (the ink the
          // threads were given at load): dark threads on a pale ground do not pile up into a
          // white mat, and thinned they vanish — the web is what gives the picture its shape there.
          if (nappe && !estClair) fils = densiteLiens(nappeNb, rayonPx);
          else if (nappe) fils = Math.max(LIENS_PART_CLAIR, densiteLiens(nappeNb, rayonPx));
        }
      }
      if (nappe && Math.abs(nappe.material.opacity - fils) > 0.01) nappe.material.opacity = fils;
      // The glow is a blur in screen pixels: the same halo that sits around one bubble up close
      // covers the whole graph once it is small — it follows the density too (appliquerLueur).
      if (Math.abs(dense - densiteVue) > 0.01 || (dense === 1) !== (densiteVue === 1)) {
        densiteVue = dense;
        appliquerLueur();
      }
      for (var i = 0; i < tous.length; i++) {
        var n = tous[i], m = n.__mesh;
        if (!m) continue;
        // Reduced motion: this pass runs once per camera change, not per frame (passeReduite), so
        // nothing that moves with time may enter it — no activity swell, no breathing.
        var act = n.__env && !reduit ? enveloppe.niveau(n, t) : 0;
        if (act > 0 && enveloppe.phase(n, t) === "maintien") act *= 1 + 0.08 * Math.sin(t * 6e-3 + n.__phase);
        if (n.__env && enveloppe.finie(n, t)) n.__env = null;
        n.__act = act;
        var souffle = reduit ? 1 : 1 + 0.07 * Math.sin(t * 11e-4 + n.__phase);
        var dist = cp && n.x != null ? Math.hypot(n.x - cp.x, n.y - cp.y, n.z - cp.z) : 0;
        var pl = plancherRayon(m.userData.rayon, dist, tanDemi, H, (m.userData.minPx || 2) * dense);
        m.scale.setScalar(pl.rayon * (souffle + 1.6 * act));
        var mat = m.material;
        // From afar, a bubble enlarged by the floor gets a little lighter to stay readable.
        var blanc = Math.min(0.85, act * 0.8 + pl.lointain * 0.3);
        if (blanc > 0) mat.color.copy(m.userData.base).lerp(BLANC, blanc);
        else if (!mat.color.equals(m.userData.base)) mat.color.copy(m.userData.base);
        mat.opacity = Math.min(1, m.userData.opacite + act * 0.5 + pl.lointain * 0.3);
        if (n.__cible) {
          var stc = cible.etat(n, t, reduit);
          if (stc) colorerCible(n, stc);
        }
        // Seen from close, a bubble wider than the glow's blur keeps its colour (teinteProche).
        // Not the index: the "sun" is meant to burn. The colour is rebuilt from its base on the
        // next frame (above), so the factor never accumulates.
        if (!n.__halo && dist > 0 && tanDemi > 0) {
          var pxR = m.scale.x * (H / 2) / (dist * tanDemi);
          if (bloom && pxR > PROCHE_PX_MIN) {
            var kP = teinteProche(0.2126 * mat.color.r + 0.7152 * mat.color.g + 0.0722 * mat.color.b, pxR, bloom.threshold);
            if (kP < 1) mat.color.multiplyScalar(kP);
          }
          // ...and its shade (ombreProche): a ball, not a matte disc. On every background.
          if (mat.aoMap) {
            var om = ombreProche(pxR);
            if (mat.aoMapIntensity !== om) mat.aoMapIntensity = om;
          }
        }
        if (n.__halo) n.__halo.material.opacity = 0.36 + 0.06 * Math.sin(t * 7e-4) + 0.2 * act;
        if (n.__nom && modeNoms === "actifs") n.__nom.visible = act > 0.06;
        var nom = n.__nom || n.__nomRelais;
        if (n.__nomRelais) {
          // Readable from afar: at least 11-16 px tall on screen, lifted so it clears the bubble.
          var hNom = hauteurNom(4.4, pxNomRelais(n.nb), dist, tanDemi, H);
          if (nom.userData.h !== hNom) {
            nom.userData.h = hNom;
            nom.scale.set(hNom * nom.userData.ratio, hNom, 1);
          }
          nom.position.y = m.scale.x + hNom * 0.5 + 1.2;
          // Names that would overlap a bigger group's name fade out (trierNomsRelais).
          var kNom = n.__nomVu === false ? 0 : 1;
          n.__nomK = reduit ? kNom : n.__nomK + (kNom - n.__nomK) * Math.min(1, dt / 180);
        }
        if (nom && nom.visible) {
          var op = opaciteNom(dist, seuilNoms) * (n.__nomRelais ? n.__nomK : 1);
          if (nom.material.opacity !== op) nom.material.opacity = op;
          // A name faded out (too far, or decluttered) is not drawn at all: at opacity 0 the
          // renderer would still issue its draw call (same rule as the links, majLiens).
          nom.material.visible = op > 4e-3;
        }
        var rep = n.__nomRepere;
        if (rep) {
          // Landmark note: same floor and declutter; it steps aside while the note's own
          // "active notes" name is showing.
          var hRep = hauteurNom(NOM_REPERE_H, NOM_REPERE_PX, dist, tanDemi, H);
          if (rep.userData.h !== hRep) {
            rep.userData.h = hRep;
            rep.scale.set(hRep * rep.userData.ratio, hRep, 1);
          }
          rep.position.y = m.scale.x + hRep * 0.5 + 1;
          var kRep = n.__nomVu === false || (n.__nom && n.__nom.visible) ? 0 : 1;
          n.__nomK = reduit ? kRep : n.__nomK + (kRep - n.__nomK) * Math.min(1, dt / 180);
          var opRep = opaciteNom(dist, seuilNoms) * n.__nomK;
          if (rep.material.opacity !== opRep) rep.material.opacity = opRep;
          rep.material.visible = opRep > 4e-3;
        }
      }
    }
    if (!document.hidden) {
      majRetour(t);
      if (t - dernierTriNoms > 200) {
        dernierTriNoms = t;
        trierNomsRelais();
      }
      majLiens(t);
      majCibles(t);
    }
    if (cometes && !document.hidden) {
      influxTic(t, dt);
      cometes.tic();
    }
    if (suivi) suivi.tic(dt);
    if (bloom && !reduit) bloom.strength = lueurBase * souffleLueur(t, PERIODE_SOUFFLE, AMPLEUR_SOUFFLE, false);
    majDecalage(t);
    if (!reduit) requestAnimationFrame(vivre);
  }
  /* A note's page covers one side of the stage: the picture is shifted (a view offset on the
     camera — no object moves, a click still lands where it shows) so that the scene's centre, and
     the open note the camera aims at, sit in the middle of the part left free. Glides with the
     page (--mg-d-3); set at once under reduced motion. */
  var decalage = { px: 0, de: 0, vers: 0, t0: 0, ms: 0, pose: 0 };
  function poserDecalage(px) {
    if (!camera) return;
    var W = el.clientWidth || 1, H = el.clientHeight || 1;
    px = Math.round(px);
    if (px) camera.setViewOffset(W, H, px, 0, W, H);
    else if (camera.view) camera.clearViewOffset();
    decalage.pose = px;
  }
  function viserDecalage() {
    // What the page covers OF THE STAGE: on a wide screen the page is fixed on the window's right
    // edge, over the dock, so only part of its width lies on the scene (note.css). Measured from
    // the layout (offsetWidth, the stage's box), never from a rectangle a transition is moving.
    var page = panneau && !panneau.hidden ? pageSurScene(el.getBoundingClientRect(), panneau.offsetWidth, getComputedStyle(panneau).position === "fixed" ? window.innerWidth : 0) : 0;
    var vers = decalageVue(el.clientWidth || 0, page, compact());
    if (scene) scene.style.setProperty("--stage-page-w", (vers ? page : 0) + "px");
    if (vers === decalage.vers && decalage.pose === decalage.px) return;
    var ms = reduit ? 0 : (BUS && BUS.motion ? BUS.motion.ms("--mg-d-3") : 420);
    decalage.de = decalage.px; decalage.vers = vers; decalage.t0 = performance.now(); decalage.ms = ms;
    if (!ms) { decalage.px = vers; poserDecalage(vers); passeReduite(); }
  }
  function majDecalage(t) {
    if (decalage.px === decalage.vers) {
      if (decalage.pose !== decalage.px) poserDecalage(decalage.px);
      return;
    }
    var u = decalage.ms ? Math.max(0, Math.min(1, (t - decalage.t0) / decalage.ms)) : 1;
    decalage.px = u >= 1 ? decalage.vers : decalage.de + (decalage.vers - decalage.de) * (1 - Math.pow(1 - u, 3));
    poserDecalage(decalage.px);
  }
  /* prefers-reduced-motion: there is no animation loop, so the on-screen floors (bubbles, sub-theme
     and landmark names) and the declutter were never applied — names kept their world size, 3 px
     from afar. One still pass when the view changes instead: sizes, then which names fit, then
     their visibility. At most one per frame; nothing in it depends on time (see vivre). */
  var passeDemandee = false;
  function passeReduite() {
    if (!reduit || !graphePret || passeDemandee) return;
    passeDemandee = true;
    requestAnimationFrame(function(t) {
      passeDemandee = false;
      vivre(t);
      trierNomsRelais();
      vivre(t);
    });
  }
  function liensDe(id) {
    return donnees.links.filter(function(l) {
      var s = typeof l.source === "object" ? l.source.id : l.source;
      var c = typeof l.target === "object" ? l.target.id : l.target;
      return s === id || c === id;
    });
  }
  function voisinsDe(id) {
    return liensDe(id).map(function(l) {
      var s = typeof l.source === "object" ? l.source.id : l.source;
      var c = typeof l.target === "object" ? l.target.id : l.target;
      return s === id ? c : s;
    });
  }
  // Additive trail fading to black (= transparent in additive blending): it fades the same way on
  // every background preset.
  var FOND_RVB = [0, 0, 0];
  var couleursComete = {};
  function couleurComete(n) {
    var th = themeDe(n);
    if (!couleursComete[th]) {
      var c = new THREE.Color(COULEUR[th] || COULEUR.autre);
      // Lightened 45% towards white — except on "Light", where COULEUR is already the darkened
      // (readable) version of the theme colour, and lightening it further would only wash it out.
      if (!estClair) c.lerp(BLANC, 0.45);
      couleursComete[th] = [c.r, c.g, c.b];
    }
    return couleursComete[th];
  }
  function noeudDe(x) {
    return typeof x === "object" ? x : parId[x];
  }
  function montre(n) {
    return n && n.x != null && n.__mesh && n.__mesh.parent && visible(themeDe(n));
  }
  // Bigger, brighter comet head: whitened and pushed above 1 so the glow makes it the brightest
  // point of the trip.
  var TETE = 2.4;
  function fabriqueComete(groupe) {
    return function() {
      var geo2 = new THREE.BufferGeometry();
      var posA = new THREE.BufferAttribute(new Float32Array(14 * 3), 3);
      var colA = new THREE.BufferAttribute(new Float32Array(14 * 3), 3);
      geo2.setAttribute("position", posA);
      geo2.setAttribute("color", colA);
      var ligne = new THREE.Line(geo2, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: ADDITIF }));
      ligne.frustumCulled = false;
      ligne.renderOrder = 5;
      var tete = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: ADDITIF }));
      tete.frustumCulled = false;
      tete.renderOrder = 6;
      ligne.visible = tete.visible = false;
      groupe.add(ligne);
      groupe.add(tete);
      var couleurTete = new THREE.Color();
      return {
        montrer: function(oui) {
          ligne.visible = tete.visible = !!oui;
        },
        trainee: function(pos, col, n) {
          posA.array.set(pos);
          colA.array.set(col);
          posA.needsUpdate = true;
          colA.needsUpdate = true;
          geo2.setDrawRange(0, n);
          couleurTete.setRGB(col[3 * (n - 1)], col[3 * (n - 1) + 1], col[3 * (n - 1) + 2]);
          // Whitened and pushed above 1 so the comet head is the brightest point of the trip — on
          // "Light" that would wash it out against the pale background, so it is darkened instead.
          if (estClair) couleurTete.multiplyScalar(0.8); else couleurTete.lerp(BLANC, 0.55).multiplyScalar(1.5);
          tete.material.color.copy(couleurTete);
        },
        tete: function(x, y, z, echelle, opacite) {
          tete.position.set(x, y, z);
          tete.scale.setScalar(TETE * echelle);
          tete.material.opacity = Math.max(0, Math.min(1, opacite));
        },
        liberer: function() {
          groupe.remove(ligne);
          groupe.remove(tete);
          geo2.dispose();
          ligne.material.dispose();
          tete.geometry.dispose();
          tete.material.dispose();
        }
      };
    };
  }
  // Comet in flight on a link: the link stays at its resting level until arrival (niveauLien),
  // then keeps a trace that fades out (envelope set at arrival time).
  function voler(l, t, duree, trace) {
    l.__volFin = Math.max(l.__volFin || 0, t + duree);
    enveloppe.activer(l, trace, 250, t + duree);
  }
  function salve(id, eclatSalve) {
    if (!cometes || reduit) return;
    var n = parId[id];
    if (!montre(n) || themeDe(n) === "index") return;
    liensDe(id).forEach(function(l) {
      var a = noeudDe(l.source), b = noeudDe(l.target);
      var vers = a && a.id === id ? b : a;
      if (!montre(vers)) return;
      var t = performance.now(), duree = dureeComete(vitesse) * (0.95 + Math.random() * 0.1);
      voler(l, t, duree, 0.35 * (eclatSalve || 1));
      cometes.lancer(n, vers, couleurComete(n), { duree, eclat: eclatSalve || 1, longueur: 0.38 });
    });
  }
  var REPOS_LIENS = {
    // Hidden (the default since 0.7.13) = really nothing at rest, no stubs around the relay
    // bubbles: the picture is the notes, their colours and their sub-themes. A thread shows when
    // something asks for it — its note hovered or open (filSurvol, filNoteOuverte), a signal
    // running on it (niveauLien) — and goes back to nothing.
    masques: { intra: 0, inter: 0, relais: 0 },
    // Subtle: the threads inside a theme, thin and tinted (teinteFil); a
    // thread ACROSS themes all but invisible at rest — it shows when its note is hovered or open
    // (filSurvol, filNoteOuverte) or when a signal runs on it; the fans of a sub-theme no louder
    // than the threads between notes (0.14 made them the loudest lines of the picture).
    discrets: { intra: 0.07, inter: 6e-3, relais: 0.06 },
    visibles: { intra: 0.3, inter: 0.15, relais: 0.2 }
  };
  // Where no choice was ever saved, nothing is drawn at rest; a saved choice is kept as it is.
  var LIENS_DEFAUT = "masques";
  var modeLiens = lireReglage("liens", LIENS_DEFAUT);
  if (!REPOS_LIENS[modeLiens]) modeLiens = LIENS_DEFAUT;
  // Link opacity (Settings → Links, multiplier, default 1 = today's behaviour): see
  // linkRestOpacity above for what it multiplies — not a fourth "Links at rest" preset, an
  // intensifier of whichever of the three applies.
  var opaciteLiens = parseFloat(lireReglage("opaciteLiens", "1"));
  if (!(opaciteLiens >= 0 && opaciteLiens <= 3)) opaciteLiens = 1;
  var GRIS_LIEN = new THREE.Color(teinteLisible("#A9C9BF", estClair));
  function materiauLien(l) {
    if (!l.__mat) l.__mat = new THREE.LineBasicMaterial({ color: GRIS_LIEN.clone(), transparent: true, opacity: 0.1, depthWrite: false });
    return l.__mat;
  }
  function allumerLiens(id, force, maintien) {
    var t = performance.now();
    liensDe(id).forEach(function(l) {
      enveloppe.activer(l, force, maintien, t);
    });
  }
  var couleurLien = new THREE.Color();
  function majLiens(t) {
    var repos2 = REPOS_LIENS[modeLiens];
    var liste = sousCats ? donnees.links.concat(liensRelaisVue) : donnees.links;
    for (var i = 0; i < liste.length; i++) {
      var l = liste[i], mat = l.__mat, obj = l.__lineObj;
      if (!mat || !obj) continue;
      var a = noeudDe(l.source), b = noeudDe(l.target);
      if (!a || !b) continue;
      var base = linkRestOpacity(l.__relais ? repos2.relais : themeDe(a) === themeDe(b) ? repos2.intra : repos2.inter, opaciteLiens);
      var propre = l.__env ? enveloppe.niveau(l, t) : 0;
      if (l.__env && enveloppe.finie(l, t)) l.__env = null;
      var enVol = l.__volFin > t;
      if (l.__volFin && !enVol) l.__volFin = 0;
      var niv = niveauLien({ propre, actA: a.__act, actB: b.__act, relais: l.__relais, enVol });
      if (niv < 2e-3 && l.__repos === base) continue;
      nappeSale = true;
      if (niv < 2e-3) {
        // At rest: drawn by the shared object (one draw call for all), its own line switched off.
        l.__repos = base;
        l.__nappe = base > 4e-3 ? base : 0;
        mat.visible = false;
        continue;
      }
      l.__repos = -1;
      l.__nappe = 0;
      var source = (a.__act || 0) >= (b.__act || 0) ? a : b;
      var c = couleurComete(source);
      couleurLien.setRGB(c[0], c[1], c[2]);
      mat.color.copy(GRIS_LIEN).lerp(couleurLien, niv);
      mat.opacity = base + (0.95 - base) * niv;
      mat.visible = mat.opacity > 4e-3;
    }
    majNappe(liste, t);
  }
  // The shared object for links at rest (see ecrireNappe). Rewritten when something moved: a tick
  // of the layout, a link lit or back to rest, a theme shown or hidden, new data — and twice a
  // second regardless, as a net. Drawn first (renderOrder -2): bubbles and names always sit over
  // the resting threads. The bundle exports Line but not LineSegments; the renderer picks
  // "separate segments" from the isLineSegments flag alone, so the flag is set by hand
  // (test/page-bundle.test.js checks the bundle still reads it).
  var noteOuverte = null; // id of the note whose panel is open (filNoteOuverte)
  var nappe = null, nappePos = null, nappeCol = null, nappeSale = true, nappeTic = -1, nappeQuand = 0, nappeNb = 0;
  function boutsLien(l) {
    var a = noeudDe(l.source), b = noeudDe(l.target);
    return a && b ? [a, b] : null;
  }
  function alphaNappe(l) {
    // Lit by a signal: its own line draws it (majLiens), not the shared object.
    if (l.__repos === -1 || !l.__lineObj || !l.__lineObj.parent) return 0;
    var a = noeudDe(l.source), b = noeudDe(l.target);
    if (!a || !b || !visible(themeDe(a)) || !visible(themeDe(b))) return 0;
    // A thread with no ink at rest (l.__nappe 0) still shows for its note, open or hovered.
    var al = filNoteOuverte(l.__nappe, noteOuverte, a.id === noteOuverte || b.id === noteOuverte);
    return survol ? filSurvol(al, a === survol || b === survol) : al;
  }
  // The tint of a resting thread: its theme when both ends share it, the neutral thread otherwise.
  var teintesFil = {};
  function teinteFil(l) {
    var a = noeudDe(l.source), b = noeudDe(l.target), th = a && b ? themeDe(a) : "";
    if (!th || th === "index" || themeDe(b) !== th) return null;
    if (!teintesFil[th]) {
      var c = GRIS_LIEN.clone().lerp(new THREE.Color(COULEUR[th] || COULEUR.autre), TEINTE_FIL);
      // On a dark ground a saturated thread glows more than the neutral one did: toned down, so the tint costs no extra ink.
      if (!estClair) c.multiplyScalar(TEINTE_FIL_SOMBRE);
      teintesFil[th] = [c.r, c.g, c.b];
    }
    return teintesFil[th];
  }
  function majNappe(liste, t) {
    if (!graphe) return;
    if (!nappeSale && nappeTic === tics && t - nappeQuand < 500) return;
    if (!nappe || nappePos.array.length < liste.length * 6) {
      var cap = Math.ceil(liste.length * 1.25) + 16, geoN = new THREE.BufferGeometry();
      nappePos = new THREE.BufferAttribute(new Float32Array(cap * 6), 3);
      nappeCol = new THREE.BufferAttribute(new Float32Array(cap * 8), 4);
      geoN.setAttribute("position", nappePos);
      geoN.setAttribute("color", nappeCol);
      if (nappe) {
        nappe.geometry.dispose();
        nappe.geometry = geoN;
      } else {
        nappe = new THREE.Line(geoN, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
        nappe.isLineSegments = true;
        nappe.frustumCulled = false;
        nappe.renderOrder = -2;
        nappe.raycast = function() {
        };
        graphe.scene().add(nappe);
      }
    }
    var n = ecrireNappe(nappePos.array, nappeCol.array, liste, boutsLien, alphaNappe, GRIS_LIEN.r, GRIS_LIEN.g, GRIS_LIEN.b, teinteFil);
    nappe.geometry.setDrawRange(0, n * 2);
    nappeNb = n;
    nappe.visible = n > 0;
    nappePos.needsUpdate = true;
    nappeCol.needsUpdate = true;
    nappeSale = false;
    nappeTic = tics;
    nappeQuand = t;
  }
  // ---- Phone: portrait under 640 px AND landscape phone (little height, whatever the width). Same
  // query as the COMPACT block of app.css: change one, change the other. Above that, nothing below
  // changes anything visible (the chip, magnifier and sheet parts stay hidden by CSS).
  var mqlCompact = window.matchMedia ? window.matchMedia(COMPACT_QUERY) : null;
  function compact() { return !!(mqlCompact && mqlCompact.matches); }
  var panneauOptions = document.getElementById("mem-options");
  var corpsOptions = document.getElementById("mem-options-corps");
  function bornerPanneau() {
    if (!panneauOptions || !corpsOptions || !panneauOptions.open) return;
    if (compact()) {
      corpsOptions.style.removeProperty("--mem-corps-max");
      return;
    }
    var scene = el.getBoundingClientRect(), haut = corpsOptions.getBoundingClientRect().top;
    corpsOptions.style.setProperty("--mem-corps-max", hauteurPanneau(scene.bottom, haut, 16, 140) + "px");
  }
  if (panneauOptions && corpsOptions && corpsOptions.addEventListener) {
    panneauOptions.addEventListener("toggle", bornerPanneau);
    if (window.addEventListener) window.addEventListener("resize", bornerPanneau);
    ["wheel", "touchstart", "touchmove", "pointerdown"].forEach(function(type) {
      corpsOptions.addEventListener(type, function(e) {
        e.stopPropagation();
      }, { passive: true });
    });
  }
  // 0.8: the 25 controls are grouped (the page's own fieldsets) and folded — "Display" open, the
  // others one click away. The legend's words move into a button (they keep their data-i18n).
  if (corpsOptions && corpsOptions.querySelectorAll) {
    Array.prototype.forEach.call(corpsOptions.querySelectorAll(".mem-options__section"), function(fs, i) {
      var lg = fs.querySelector ? fs.querySelector("legend") : null;
      if (!lg || !document.createElement) return;
      var bt = document.createElement("button"), mot = document.createElement("span"), ouvert = i === 0;
      bt.type = "button";
      bt.className = "mem-options__pli";
      mot.textContent = lg.textContent;
      if (lg.getAttribute("data-i18n")) { mot.setAttribute("data-i18n", lg.getAttribute("data-i18n")); lg.removeAttribute("data-i18n"); }
      lg.textContent = "";
      bt.appendChild(mot);
      lg.appendChild(bt);
      var poser = function() {
        fs.classList.toggle("mem-options__section--pliee", !ouvert);
        bt.setAttribute("aria-expanded", ouvert ? "true" : "false");
      };
      bt.addEventListener("click", function() { ouvert = !ouvert; poser(); bornerPanneau(); });
      poser();
    });
    // A click outside closes the card (computer layout: the phone's sheet has its dimmed background).
    document.addEventListener("pointerdown", function(e) {
      if (!panneauOptions.open || compact() || !e.target || panneauOptions.contains(e.target)) return;
      panneauOptions.open = false;
    });
  }
  // Settings sheet (phone): opened, the focus goes to "Close settings"; closed by that button,
  // Escape, a tap on the dimmed background or a swipe down from the handle — and the focus comes
  // back to the gear (setupSheet, top of this file).
  var feuille = setupSheet({
    details: panneauOptions,
    closeButton: document.getElementById("mem-options-fermer"),
    scrim: document.getElementById("mem-options-scrim"),
    handle: document.getElementById("mem-options-poignee"),
    compact: compact,
  });
  // Back button / back gesture (phone): closes the note sheet or the Settings sheet, whichever
  // was opened last, instead of leaving the page (setupBackClose, top of this file).
  var retour = setupBackClose({
    history: window.history,
    onPop: function(fn) { window.addEventListener("popstate", fn); },
    compact: compact,
  });
  if (retour && feuille && panneauOptions) {
    panneauOptions.addEventListener("toggle", function() {
      if (panneauOptions.open) retour.opened("settings", feuille.close);
      else retour.closed("settings");
    });
  }
  function fermerNote() {
    if (!panneau || panneau.hidden) return;
    panneau.hidden = true;
    viserDecalage();
    if (suivi) suivi.rentrer(); // back to the view held before the note opened
    emettre("note:close", {});
    filNotes = [];
    retourNote = false;
    noteOuverte = null;
    nappeSale = true;
    passeReduite();
    if (retour) retour.closed("note");
  }
  // Escape: closes the Settings sheet first, else the note card.
  document.addEventListener("keydown", function(e) {
    if (e.key !== "Escape" && e.key !== "Esc") return;
    if (feuille && feuille.isOpen()) { feuille.close(); return; }
    fermerNote();
  });
  var choixLiens = document.getElementById("mem-liens");
  if (choixLiens) {
    choixLiens.value = modeLiens;
    choixLiens.addEventListener("change", function() {
      modeLiens = REPOS_LIENS[choixLiens.value] ? choixLiens.value : LIENS_DEFAUT;
      garderReglage("liens", modeLiens);
      donnees.links.concat(liensRelaisVue).forEach(function(l) {
        l.__repos = -1;
      });
    });
  }
  // No "soft reheat" here: opacity does not touch the layout (same treatment as "Links at rest"
  // above) — just invalidate every link's resting cache so majLiens() recomputes next frame.
  var curseurOpaciteLiens = document.getElementById("mem-opacite-liens");
  if (curseurOpaciteLiens) {
    curseurOpaciteLiens.value = opaciteLiens;
    curseurOpaciteLiens.addEventListener("input", function() {
      var v = parseFloat(curseurOpaciteLiens.value);
      if (!isFinite(v)) return;
      opaciteLiens = Math.min(3, Math.max(0, v));
      garderReglage("opaciteLiens", opaciteLiens);
      donnees.links.concat(liensRelaisVue).forEach(function(l) {
        l.__repos = -1;
      });
    });
  }
  var influxActif = false;
  function influxTic(t, dt) {
    if (!influxActif || reduit) return;
    var liens = donnees.links, proba = dt / 9e3;
    for (var i = 0; i < liens.length; i++) {
      if (Math.random() > proba) continue;
      var l = liens[i], a = noeudDe(l.source), b = noeudDe(l.target);
      if (!montre(a) || !montre(b)) continue;
      var cle = a.id + "\n" + b.id;
      if (cometes.enCours(cle)) continue;
      var sens = Math.random() < 0.5;
      var duree = dureeComete(vitesse, true);
      voler(l, t, duree, 0.15);
      cometes.lancer(
        sens ? a : b,
        sens ? b : a,
        couleurComete(sens ? a : b),
        { duree, eclat: 0.5, taille: 0.7, lent: true, cle, longueur: 0.38 }
      );
    }
  }
  var sousCats = lireReglage("sousCats", "1") === "1";
  var relais = {};
  var listeRelais = [];
  function cleRelais(n) {
    var t = themeDe(n);
    if (ORDRE_THEMES.indexOf(t) < 0) return null;
    return t + "/" + (n.subtheme || "general");
  }
  var degreVue = {};
  function idDe(x) {
    return typeof x === "object" ? x.id : x;
  }
  function compterDegresVue(liens) {
    degreVue = {};
    liens.forEach(function(l) {
      var a = idDe(l.source), b = idDe(l.target);
      degreVue[a] = (degreVue[a] || 0) + 1;
      degreVue[b] = (degreVue[b] || 0) + 1;
    });
  }
  function relaisDe(n) {
    var k = n && cleRelais(n);
    return k ? relais[k] || null : null;
  }
  var liensRelaisVue = [];
  function remplacerFils(nouveaux) {
    var anciens = liensRelaisVue;
    liensRelaisVue = nouveaux;
    setTimeout(function() {
      anciens.forEach(function(l) {
        if (l.__mat) {
          l.__mat.dispose();
          l.__mat = null;
        }
      });
    }, 2e3);
  }
  function vue() {
    if (!sousCats) {
      listeRelais = [];
      remplacerFils([]);
      compterDegresVue(donnees.links);
      return donnees;
    }
    var vus = {}, liensRelais = [];
    donnees.nodes.forEach(function(n) {
      var k = cleRelais(n);
      if (!k) return;
      var r = relais[k];
      if (!r) {
        r = relais[k] = {
          id: "~" + k,
          __relais: true,
          theme: themeDe(n),
          sousTheme: n.subtheme || "general",
          label: nomSousTheme(n.subtheme || "general"),
          nb: 0
        };
      }
      if (!vus[k]) {
        vus[k] = true;
        r.nb = 0;
      }
      r.nb++;
      liensRelais.push({ source: r.id, target: n.id, __relais: true });
    });
    listeRelais = Object.keys(vus).map(function(k) {
      return relais[k];
    });
    remplacerFils(liensRelais);
    var liens = donnees.links.concat(liensRelais);
    compterDegresVue(liens);
    return { nodes: donnees.nodes.concat(listeRelais), links: liens };
  }
  function parRelaisId(id) {
    for (var i = 0; i < listeRelais.length; i++) if (listeRelais[i].id === id) return listeRelais[i];
    return null;
  }
  function viserRelais(r) {
    if (typeof r.x === "number") {
      // The person asked for this sub-theme: the view reached is theirs (nothing to go back to),
      // but it is a close-up — never the start view (noterVueDepart).
      var d = 120, ray = Math.hypot(r.x, r.y, r.z) || 1, k = 1 + d / ray;
      volCamera({ x: r.x * k, y: r.y * k, z: r.z * k }, r, { raison: "relais" });
    }
    enveloppe.activer(r, 0.7, MAINTIEN_NOTE, performance.now());
    notesDuRelais(r).forEach(function(n, i) {
      setTimeout(function() {
        activer(n.id, 0.6);
      }, 60 * i);
    });
  }
  function notesDuRelais(r) {
    return donnees.nodes.filter(function(n) {
      return cleRelais(n) === r.theme + "/" + r.sousTheme;
    });
  }
  var fixer = lireReglage("fixer", "1") === "1";
  var masques = {};
  try {
    masques = JSON.parse(lireReglage("masquesThemes", "{}")) || {};
  } catch (e) {
    masques = {};
  }
  masques = masquesValides(masques, ORDRE_THEMES);
  // The index is not a group: it has no legend entry (0.7.9), so a mask saved by an older version
  // would hide the hub of the graph with nothing left to bring it back.
  delete masques.index;
  function visible(theme) {
    return !masques[theme || "other"];
  }
  function garderMasques() {
    garderReglage("masquesThemes", JSON.stringify(masques));
  }
  var dernierClic = { id: null, t: 0 }, dernierClicFond = 0;
  // Bubble under the pointer (null = empty background): only used by the background double-click;
  // hovering lights nothing up.
  var survol = null, dernierRecentrage = 0;
  function recentrerDepuisFond() {
    var t = Date.now();
    if (t - dernierRecentrage < 600) return; // native dblclick + own detection: once only
    dernierRecentrage = t;
    dernierClicFond = 0;
    recentrer();
  }
  function cliquerNoeud(n) {
    if (n.__relais) {
      viserRelais(n);
      return;
    }
    var t = Date.now();
    if (dernierClic.id === n.id && t - dernierClic.t < 380) {
      liberer(n);
      dernierClic = { id: null, t: 0 };
      return;
    }
    dernierClic = { id: n.id, t };
    dernierClicFond = 0;
    allumerLiens(n.id, 0.9, MAINTIEN_NOTE);
    ouvrir(n.id, true);
  }
  // Touch: the visible note nearest to the tap, within RAYON_DOIGT px on screen (a fingertip covers
  // about 48 px; a bubble is 4 to 12 px wide at the opening zoom). null when none is that close.
  var RAYON_DOIGT = 24, pointDoigt = null;
  function noteSousLeDoigt(ev) {
    if (!camera || !donnees.nodes.length) return null;
    var r = el.getBoundingClientRect(), W = el.clientWidth || 1, H = el.clientHeight || 1;
    pointDoigt = pointDoigt || new THREE.Vector3();
    var notes = [], points = [];
    for (var i = 0; i < donnees.nodes.length; i++) {
      var n = donnees.nodes[i];
      if (typeof n.x !== "number" || !visible(themeDe(n))) continue;
      pointDoigt.set(n.x, n.y, n.z).project(camera);
      if (!(pointDoigt.z < 1)) continue;
      notes.push(n);
      points.push({ x: (pointDoigt.x + 1) * W / 2, y: (1 - pointDoigt.y) * H / 2, d: Math.hypot(n.x - camera.position.x, n.y - camera.position.y, n.z - camera.position.z) });
    }
    var k = plusProche(points, ev.clientX - r.left, ev.clientY - r.top, RAYON_DOIGT);
    return k < 0 ? null : notes[k];
  }
  var tics = 0;
  function liberer(n) {
    n.fx = n.fy = n.fz = void 0;
    if (graphe) graphe.d3ReheatSimulation();
  }
  // First visit (no camera saved on this instance yet): the library opens at a distance guessed
  // from the number of notes, and the graph was cut by the stage on three sides. Until the person
  // touches the view, it is framed whole: twice while the layout spreads, once when it settles
  // (then saved, like any camera). A saved camera, or any gesture, switches this off for good.
  var cadrageAuto = !(dispoDepart && dispoDepart.camera), CADRAGE_TICS = [40, 120], CADRAGE_MS = 15e3, CADRAGE_SUITE_MS = 8e3, cadrageHorloge = 0, debutLayout = 0;
  // The same first visit gets one line of words (index.html, "stage.hint"): nobody has moved this
  // view yet, a mouse is there, and the line was never dismissed in this browser. The first press
  // or wheel turn on the graph, or the first note opened, removes it for good. Not on the phone layout (hidden by CSS too).
  var astuce = document.getElementById("mem-astuce"), retirerAstuce = null;
  if (astuce && astuceUtile({ camera: !!(dispoDepart && dispoDepart.camera), vue: lireLocal("memglow.astuce"), souris: !!(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches), compact: compact() })) {
    astuce.hidden = false;
    // At the bottom of what shows of the stage (basAstuce), kept there while the page scrolls or
    // the tiles above the graph come and go.
    var scene = astuce.parentElement, placerAstuce = function() {
      if (astuce.hidden || !scene) return;
      var r = scene.getBoundingClientRect();
      var bas = basAstuce({ haut: r.top, bas: r.bottom, vue: window.innerHeight, marge: 16, hauteur: astuce.offsetHeight }) + "px";
      if (astuce.style.bottom !== bas) astuce.style.bottom = bas;
    };
    placerAstuce();
    window.addEventListener("scroll", placerAstuce, { passive: true });
    window.addEventListener("resize", placerAstuce);
    var guetAstuce = typeof ResizeObserver === "function" ? new ResizeObserver(placerAstuce) : null;
    if (guetAstuce) guetAstuce.observe(document.body);
    retirerAstuce = function() {
      if (astuce.hidden) return;
      window.removeEventListener("scroll", placerAstuce);
      window.removeEventListener("resize", placerAstuce);
      if (guetAstuce) guetAstuce.disconnect();
      el.removeEventListener("pointerdown", retirerAstuce, true);
      el.removeEventListener("wheel", retirerAstuce, true);
      ecrireLocal("memglow.astuce", "1");
      astuce.classList.add("mem-astuce--part");
      setTimeout(function() { astuce.hidden = true; }, reduit ? 0 : 450);
    };
    el.addEventListener("pointerdown", retirerAstuce, true);
    el.addEventListener("wheel", retirerAstuce, { capture: true, passive: true });
  }
  // The whole memory as the stage shows it (the groups not hidden): the ONE overview — the first
  // framing, "Recentre", the end of "Rearrange", and how far an event may pull the camera back.
  function vueEnsemble() {
    if (!camera) return null;
    return cadrage(donnees.nodes.filter(function(n) { return visible(themeDe(n)); }), camera.fov, (el.clientWidth || 1) / (el.clientHeight || 1));
  }
  // A move of the camera asked by the person: through the camera's owner; without it (no camera
  // follow could be built), set at once.
  function volCamera(p, c, opts) {
    if (suivi) { suivi.interaction(); suivi.aller(p, c, opts); }
    else if (graphe) graphe.cameraPosition(p, c, 0);
  }
  // ms = 0: set at once. demande: the person asked (the button, a double click) — otherwise the
  // page frames by itself, and never takes the camera from an event or an open note.
  function cadrer(ms, demande) {
    if (!graphe || !camera || !controles || !controles.target) return;
    var c = vueEnsemble();
    if (!c) return;
    // Same viewing direction as now (the view keeps turning), new centre and distance.
    var p = camera.position, t = controles.target, dx = p.x - t.x, dy = p.y - t.y, dz = p.z - t.z, n = Math.hypot(dx, dy, dz) || 1;
    if (!(n > 1)) { dx = 0; dy = 0; dz = 1; n = 1; }
    var q = c.distance / n;
    var vers = { x: c.centre[0] + dx * q, y: c.centre[1] + dy * q, z: c.centre[2] + dz * q }, centre = { x: c.centre[0], y: c.centre[1], z: c.centre[2] };
    if (!suivi) { graphe.cameraPosition(vers, centre, 0); noterVueDepart(); return; }
    if (demande) { suivi.interaction(); suivi.aller(vers, centre, { raison: "ensemble", direct: !ms }); }
    else suivi.ensemble(vers, centre, !ms);
  }
  var graphe;
  try {
    graphe = MG.ForceGraph3D({ controlType: "orbit" })(el).backgroundColor(FONDS[modeFond].uni).showNavInfo(false).nodeId("id").nodeThreeObject(objetNoeud).nodeLabel(function(n) {
      if (n.__relais) {
        return '<div class="mem-bulle"><strong>' + esc(n.label) + "</strong><br>" + esc(NOM_THEME[n.theme] || "") + " · " + esc(appNum(n.nb)) + " " + esc(T("stats.notesWord", { n: n.nb })) + "</div>";
      }
      var nJ = Math.round(n.tokens);
      var jetons = typeof n.tokens === "number" && isFinite(n.tokens) ? "<br><small>" + esc(T("panel.tokens", { n: nJ, show: appNum(nJ) })) + "</small>" : "";
      return '<div class="mem-bulle"><strong>' + esc(n.label) + "</strong>" + (n.description ? "<br>" + esc(n.description) : "") + jetons + "</div>";
    }).linkWidth(0).linkMaterial(materiauLien).linkDirectionalParticles(0).linkDirectionalParticleWidth(1.5).linkDirectionalParticleSpeed(55e-4).linkDirectionalParticleResolution(6).linkDirectionalParticleColor(function() {
      return "#CFFFEA";
    }).nodeVisibility(function(n) {
      return visible(themeDe(n));
    }).linkVisibility(function(l) {
      var s = typeof l.source === "object" ? l.source : parId[l.source];
      var t = typeof l.target === "object" ? l.target : parId[l.target];
      if (!s && typeof l.source === "string") s = parRelaisId(l.source);
      return !!(s && t && visible(themeDe(s)) && visible(themeDe(t)));
    }).onNodeDrag(function() {
      nappeSale = true; // the resting threads follow the bubble being dragged
      if (reduit) majLiens(performance.now());
    }).onNodeDragEnd(function(n) {
      if (fixer) {
        n.fx = n.x;
        n.fy = n.y;
        n.fz = n.z;
      } else {
        n.fx = n.fy = n.fz = void 0;
      }
      planifierDisposition(); // saved view: the bubble stays where it was put, on every device
    }).onEngineTick(function() {
      tics++;
      if (!debutLayout) debutLayout = performance.now();
      if (cadrageAuto && (tics === CADRAGE_TICS[0] || tics === CADRAGE_TICS[1])) cadrer(600);
      // The 15 s the library used to stop at were also when a slow device got its framing (at the
      // stop); the layout now goes on to its end, so that framing keeps its place on the clock.
      // ...and again every few seconds until the layout rests (a slow device's layout goes on for
      // a minute: the groups drift apart, the first framing no longer holds them). Only while
      // nobody has moved the scene (cadrageAuto); the last one is taken at the stop.
      else if (cadrageAuto && performance.now() - (cadrageHorloge || debutLayout) > (cadrageHorloge ? CADRAGE_SUITE_MS : CADRAGE_MS)) {
        cadrageHorloge = performance.now();
        cadrer(900);
      }
    }).onEngineStop(function() {
      if (reduit) {
        majLiens(performance.now());
        passeReduite();
      }
      finSimulation();
    }).onNodeHover(function(n) {
      if ((n || null) !== survol) nappeSale = true; // its threads come forward, the previous one’s step back (filSurvol)
      survol = n || null;
      // Over a bubble the library shows the pointing hand; elsewhere the stage shows the open
      // hand (app.css): the view can be taken and turned.
      el.classList.toggle("mem-canvas--survol", !!n);
    }).onNodeClick(function(n, ev) {
      if (ev && ev.pointerType === "touch") toucher(n, ev);
      else cliquerNoeud(n);
    }).onLinkClick(function(l, ev) {
      // A finger on a line between two bubbles: the library reports the line. Same answer as a
      // tap on the background (the nearest note, if one is under the finger). A mouse: nothing.
      if (ev && ev.pointerType === "touch") toucher(null, ev);
    }).onBackgroundClick(function(ev) {
      if (ev && ev.pointerType === "touch") toucher(null, ev);
      else cliquerFond();
    }).showPointerCursor(function(d) {
      return !!d && d.source === undefined; // a note, not a line
    });
  } catch (e) {
    dire(T("error.webgl"));
    return;
  }
  // The layout stops when it has cooled, not after 15 s of wall clock (pasLayout).
  graphe.cooldownTime(Infinity).d3AlphaMin(ALPHA_FIN);
  // A tap of the finger: what is under it NOW decides. The library answers with its last hover
  // test — made at most every 50 ms, on a drawn frame, at the last pointer position: a quick tap
  // got the bubble of the PREVIOUS touch, or a line, or nothing. So: the note nearest to the
  // finger (noteSousLeDoigt); else the library's bubble if the finger really is on it (a large
  // bubble, touched on its edge); else the background.
  // And "now" is the moment the finger came DOWN (vise, taken at pointerdown): lifting it from a
  // bubble ends a zero-length drag, which restarts the layout, and the library reports the tap one
  // frame later — after a step of that layout. While the layout is still hot (first seconds, a
  // slow phone, after "Rearrange") the bubble had already left the finger: the tap opened nothing,
  // or the neighbour that had slid under it.
  var vise = null;
  el.addEventListener("pointerdown", function(ev) {
    if (!ev.isTrusted) return;
    vise = ev.pointerType === "touch" && ev.isPrimary !== false ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY, note: noteSousLeDoigt(ev) } : null;
  }, true);
  // After a pinch the next tap did nothing. The library marks "dragging" on any touch move, and
  // clears it only when a pointer it saw go down comes up — but it keeps ONE "pressed" flag for
  // all fingers: the first finger to lift clears it, the other one still moves ("dragging" again),
  // and its own lift clears nothing. The next tap is then taken for the end of a drag and thrown
  // away. So when the last finger of a pinch lifts, the library is shown a made-up press, move
  // and release on its own container (not bubbling: nobody else hears them) — a drag that ends,
  // which leaves both of its flags down and reports no click.
  var doigts = suiviDoigts();
  function finPincement() {
    var c = el.querySelector(".scene-container");
    if (!c || typeof PointerEvent !== "function") return;
    ["pointerdown", "pointermove", "pointerup"].forEach(function(type) {
      c.dispatchEvent(new PointerEvent(type, { pointerType: "mouse", button: 0, movementX: 4, movementY: 4, bubbles: false }));
    });
  }
  el.addEventListener("pointerdown", function(ev) { if (ev.isTrusted && ev.pointerType === "touch") doigts.down(ev.pointerId); }, true);
  ["pointerup", "pointercancel"].forEach(function(type) {
    el.addEventListener(type, function(ev) {
      if (ev.isTrusted && ev.pointerType === "touch" && doigts.up(ev.pointerId)) setTimeout(finPincement, 0);
    }, true);
  });
  function toucher(n, ev) {
    var sous = viseDoigt(vise, ev) || noteSousLeDoigt(ev);
    vise = null;
    if (sous) { cliquerNoeud(sous); return; }
    if (n && surLaBulle(n, ev)) { cliquerNoeud(n); return; }
    cliquerFond();
  }
  function surLaBulle(n, ev) {
    if (!camera || typeof n.x !== "number") return false;
    var r = el.getBoundingClientRect(), W = el.clientWidth || 1, H = el.clientHeight || 1;
    pointDoigt = pointDoigt || new THREE.Vector3();
    var d = Math.hypot(n.x - camera.position.x, n.y - camera.position.y, n.z - camera.position.z);
    pointDoigt.set(n.x, n.y, n.z).project(camera);
    if (!(pointDoigt.z < 1)) return false;
    var px = rayonDe(n) / Math.max(1e-6, d * Math.tan((camera.fov || 50) * Math.PI / 360)) * H / 2;
    return Math.hypot((pointDoigt.x + 1) * W / 2 - (ev.clientX - r.left), (1 - pointDoigt.y) * H / 2 - (ev.clientY - r.top)) <= px + 8;
  }
  function cliquerFond() {
    // Double-click on empty background: back to the overview (like "Recenter"). Two paths: the
    // native `dblclick` event (wired below; follows the system double-click speed and tolerates a
    // slight trackpad movement), and this own detection (500 ms) for touch screens.
    var t = Date.now();
    if (dernierClicFond && t - dernierClicFond < 500) {
      recentrerDepuisFond();
      return;
    }
    dernierClicFond = t;
  }
  var curseur = document.getElementById("mem-ecart");
  function reglageDefaut(cle, ancien, nouveau) {
    var v = parseFloat(lireReglage(cle, String(nouveau)));
    return isNaN(v) || v === ancien ? nouveau : v;
  }
  var ecart = reglageDefaut("ecart", 4, 7) || 7;
  var gravite = reglageDefaut("gravite", 5, 6);
  if (!(gravite >= 0 && gravite <= 10)) gravite = 6;
  var marge = reglageDefaut("marge", 4, 8);
  if (!(marge >= 0 && marge <= 20)) marge = 8;
  // ---- Forces (Settings → Forces): multipliers around spread/gravity, default 1 = today's
  // behaviour, at the identical value (see chargeStrength/linkRestDistance/linkRestStrength, top
  // of this file, for what each one multiplies and why none of them duplicates spread/gravity).
  // Bounds are tight (like bubbleSize/signalSpeed): past them the simulation diverges or collapses.
  var repulsion = parseFloat(lireReglage("repulsion", "1"));
  if (!(repulsion >= 0.3 && repulsion <= 3)) repulsion = 1;
  var forceLiens = parseFloat(lireReglage("forceLiens", "1"));
  if (!(forceLiens >= 0.2 && forceLiens <= 3)) forceLiens = 1;
  var distanceLiens = parseFloat(lireReglage("distanceLiens", "1"));
  if (!(distanceLiens >= 0.3 && distanceLiens <= 3)) distanceLiens = 1;
  function ecarter(k) {
    ecart = k;
    graphe.d3Force("charge").strength(chargeStrength(k, repulsion));
    graphe.d3Force("link").distance(function(l) {
      return linkRestDistance(l.__relais, k, distanceLiens);
    }).strength(function(l) {
      var degreFacteur = 1 / Math.max(1, Math.min(degreVue[idDe(l.source)] || 1, degreVue[idDe(l.target)] || 1));
      return linkRestStrength(l.__relais, gravite, degreFacteur, forceLiens);
    });
    graphe.d3ReheatSimulation();
  }
  if (curseur) {
    curseur.value = ecart;
    curseur.addEventListener("input", function() {
      var k = parseFloat(curseur.value) || 7;
      garderReglage("ecart", k);
      ecarter(k);
    });
  }
  var grouper = lireReglage("grouper", "1") === "1";
  function centreDe(theme) {
    if (theme === "index") return { x: 0, y: 0, z: 0 };
    var i = ORDRE_THEMES.indexOf(theme);
    if (i < 0) return null;
    var N = ORDRE_THEMES.length, R = 38 * ecart * (1.5 - 0.1 * gravite);
    var y = 1 - 2 * (i + 0.5) / N, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    return { x: R * r * Math.cos(a), y: R * y * 0.8, z: R * r * Math.sin(a) };
  }
  var noeudsForce = [];
  function forceThemes(alpha) {
    if (!grouper) return;
    var g = gravite / 5;
    for (var i = 0; i < noeudsForce.length; i++) {
      var n = noeudsForce[i], c = centreDe(themeDe(n));
      if (!c) continue;
      var k = (themeDe(n) === "index" ? 0.3 : (n.__relais ? 0.12 : 0.07) * g) * alpha;
      n.vx += (c.x - n.x) * k;
      n.vy += (c.y - n.y) * k;
      n.vz += (c.z - n.z) * k;
    }
  }
  forceThemes.initialize = function(nodes) {
    noeudsForce = nodes || [];
  };
  graphe.d3Force("themes", forceThemes);
  // Collision (creerCollision, top of file): margin relative to the spread, firm correction, two
  // passes. It reads the scaled radius (userData.rayon), so enlarged bubbles do not overlap. The
  // simulation stops by itself at rest: no cost when nothing moves.
  function rayonDe(n) {
    var m = n.__mesh;
    if (m && m.userData && m.userData.rayon) return m.userData.rayon;
    return n.__relais ? rayonRelais(facteur) : themeDe(n) === "index" ? RAYON_INDEX * facteur : 2 * facteur;
  }
  graphe.d3Force("collision", creerCollision(rayonDe, function() {
    return margeEffective(marge, ecart);
  }));
  function brancherCurseur(id, cle, lire2, appliquer2) {
    var c = document.getElementById(id);
    if (!c) return;
    c.value = lire2();
    c.addEventListener("input", function() {
      var v = parseFloat(c.value);
      if (!isFinite(v)) return;
      garderReglage(cle, v);
      appliquer2(v);
      ecarter(ecart);
    });
  }
  brancherCurseur("mem-gravite", "gravite", function() {
    return gravite;
  }, function(v) {
    gravite = Math.min(10, Math.max(0, v));
  });
  brancherCurseur("mem-marge", "marge", function() {
    return marge;
  }, function(v) {
    marge = Math.min(20, Math.max(0, v));
  });
  brancherCurseur("mem-facteur", "facteurTaille", function() {
    return facteur;
  }, function(v) {
    facteur = facteurTaille(v);
    redimensionnerBulles();
  });
  brancherCurseur("mem-repulsion", "repulsion", function() {
    return repulsion;
  }, function(v) {
    repulsion = Math.min(3, Math.max(0.3, v));
  });
  brancherCurseur("mem-force-liens", "forceLiens", function() {
    return forceLiens;
  }, function(v) {
    forceLiens = Math.min(3, Math.max(0.2, v));
  });
  brancherCurseur("mem-distance-liens", "distanceLiens", function() {
    return distanceLiens;
  }, function(v) {
    distanceLiens = Math.min(3, Math.max(0.3, v));
  });
  ecarter(ecart);
  // "Reset forces": repulsion, link force and link distance back to 1 (today's behaviour) —
  // spread/gravity/spacing and the current layout are left untouched.
  var boutonReinitForces = document.getElementById("mem-reinit-forces");
  if (boutonReinitForces) {
    boutonReinitForces.addEventListener("click", function() {
      repulsion = forceLiens = distanceLiens = 1;
      garderReglage("repulsion", 1);
      garderReglage("forceLiens", 1);
      garderReglage("distanceLiens", 1);
      [["mem-repulsion", 1], ["mem-force-liens", 1], ["mem-distance-liens", 1]].forEach(function(p) {
        var c = document.getElementById(p[0]);
        if (c) c.value = p[1];
      });
      ecarter(ecart);
    });
  }
  var caseGrouper = document.getElementById("mem-grouper");
  if (caseGrouper) {
    caseGrouper.checked = grouper;
    caseGrouper.addEventListener("change", function() {
      grouper = caseGrouper.checked;
      garderReglage("grouper", grouper ? "1" : "0");
      graphe.d3ReheatSimulation();
    });
  }
  var caseSousCats = document.getElementById("mem-souscats");
  if (caseSousCats) {
    caseSousCats.checked = sousCats;
    caseSousCats.addEventListener("change", function() {
      sousCats = caseSousCats.checked;
      garderReglage("sousCats", sousCats ? "1" : "0");
      graphe.graphData(vue());
    });
  }
  var caseInflux = document.getElementById("mem-influx");
  function influx(oui) {
    influxActif = !!oui && !reduit;
  }
  if (caseInflux) {
    caseInflux.checked = lireReglage("influx", "0") === "1";
    caseInflux.disabled = reduit;
    caseInflux.addEventListener("change", function() {
      garderReglage("influx", caseInflux.checked ? "1" : "0");
      influx(caseInflux.checked);
    });
    influx(caseInflux.checked);
  }
  if (!reduit) {
    var groupeCometes = new THREE.Group();
    graphe.scene().add(groupeCometes);
    cometes = creerCometes({
      fabrique: fabriqueComete(groupeCometes),
      maintenant: function() {
        return performance.now();
      },
      fond: FOND_RVB,
      points: 14,
      max: 220,
      garder: 60
    });
  }
  // ---- Scene background ("Background" setting, FONDS presets at the top of the file) ----
  // Deep / night blue: a canvas the size of the stage (radial gradient + vignette, light dithering
  // against gradient banding — and nothing else: no stars), redrawn
  // only when the size or the preset changes. Always a SCENE background — a plain colour, or a
  // texture declared sRGB — never only the renderer's clear colour (see the note below).
  var texFond = null, cleFond = "", minuterieFond = null;
  function dessinerFond() {
    var sc = graphe.scene(), p = FONDS[modeFond];
    el.style.backgroundColor = p.uni;
    graphe.backgroundColor(p.uni);
    if (!p.centre) {
      if (texFond) {
        texFond.dispose();
        texFond = null;
      }
      cleFond = modeFond;
      sc.background = new THREE.Color(p.uni);
      return;
    }
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = Math.max(64, Math.round((el.clientWidth || 800) * dpr)), h = Math.max(64, Math.round((el.clientHeight || 600) * dpr));
    var k = Math.min(1, 2048 / Math.max(w, h));
    w = Math.round(w * k);
    h = Math.round(h * k);
    var cle = modeFond + ":" + w + "x" + h;
    if (cle === cleFond && texFond) return;
    cleFond = cle;
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var ctx = c.getContext("2d");
    var cx = w * 0.5, cy = h * 0.46, R = Math.hypot(w, h) * 0.6;
    var gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    gr.addColorStop(0, p.centre);
    gr.addColorStop(0.42, p.milieu);
    gr.addColorStop(1, p.bord);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, w, h);
    var img = ctx.getImageData(0, 0, w, h), d = img.data, graine = 12345;
    function alea() {
      graine = graine * 1664525 + 1013904223 >>> 0;
      return graine / 4294967296;
    }
    for (var i = 0; i < d.length; i += 4) {
      var bruit = alea() < 0.5 ? -1 : 1;
      if (alea() < 0.5) {
        d[i] += bruit;
        d[i + 1] += bruit;
        d[i + 2] += bruit;
      }
    }
    ctx.putImageData(img, 0, 0);
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = "srgb";
    tex.minFilter = THREE.LinearFilter;
    sc.background = tex;
    if (texFond) texFond.dispose();
    texFond = tex;
  }
  function planifierFond() {
    clearTimeout(minuterieFond);
    minuterieFond = setTimeout(function() {
      try {
        dessinerFond();
      } catch (e) {
        // Cosmetic only (a resize redrew the background texture): the scene keeps whatever
        // background it already had, same fallback as the very first draw just below.
      }
    }, 250);
  }
  // The counters, legend, search and Settings sit straight on the scene: on "Light" their pale ink
  // was pale on a pale sky. A class on the stage switches their ink with the preset (app.css,
  // .mem-stage--clair) — follows the live choice, unlike the note colours picked at load.
  var scene = el.closest ? el.closest(".mem-stage") : null;
  function encreFond() {
    if (!scene) return;
    scene.classList.toggle("mem-stage--clair", !!FONDS[modeFond].clair);
    // The veil behind the counters and the search is cut from the scene's own colour (app.css, .mem-hud::before).
    scene.style.setProperty("--stage-voile", FONDS[modeFond].uni);
  }
  encreFond();
  var choixFond = document.getElementById("mem-fond");
  if (choixFond) {
    choixFond.value = modeFond;
    choixFond.addEventListener("change", function() {
      // "Light" is the paper theme, any other preset the ink one: core.js hears the event and sets
      // the page's theme (memglow.theme.set, which switches in place — nothing reloads). Every colour
      // of the scene is then re-derived in place (changerMatiere).
      modeFond = fondValide(choixFond.value);
      garderReglage("fond", modeFond);
      emettre("stage:background", { mode: modeFond, light: !!FONDS[modeFond].clair });
      changerMatiere();
    });
  }
  /* The page changed material (paper ↔ ink) or the preset changed: the gradient, the glow, the ink
     of the HUD — and, when light became dark or dark light, every colour picked from `estClair`:
     bubbles and names (rebuilt by the library, as for a new note), threads, comets, rings. Nothing
     is reloaded; the layout, the camera and an open note stay where they are. */
  function changerMatiere() {
    var avant = estClair;
    poserMatiere();
    encreFond();
    try {
      dessinerFond();
    } catch (e) {
      // Cosmetic only: see planifierFond above, same fallback (keep the previous background).
    }
    appliquerLueur();
    if (choixFond && choixFond.value !== modeFond) choixFond.value = modeFond;
    if (avant !== estClair) {
      GRIS_LIEN.set(teinteLisible("#A9C9BF", estClair));
      Object.keys(couleursCible).forEach(function(k) { couleursCible[k].set(CIBLE_COULEUR_ACTIVE[k]); });
      couleursComete = {};
      teintesFil = {};
      if (donnees) donnees.links.concat(liensRelaisVue).forEach(function(l) {
        if (l.__mat) l.__mat.color.copy(GRIS_LIEN);
        l.__repos = -1;
      });
      nappeSale = true;
      if (graphePret) graphe.nodeThreeObject(objetNoeud);
      if (reduit && graphePret) majLiens(performance.now());
    }
    passeReduite();
  }
  /* The theme switch without a reload. core.js (memglow.theme.set) saves the choice, sets the
     attribute on <html> and says "theme" on the bus — inside a view transition where the browser
     can, so the two materials cross-fade; the stage answers in the same call by re-deriving its
     colours for the page's new material. */
  if (BUS && typeof BUS.on === "function") {
    BUS.on("theme", function(d) {
      if (!d || !d.live) return;
      modeFond = fondPourTheme(d.theme, lireReglage("fond", "profond"));
      changerMatiere();
    });
  }
  try {
    dessinerFond();
  } catch (e) {
    graphe.scene().background = new THREE.Color(FONDS[modeFond].uni);
  }
  var bloom = null;
  try {
    var composer = graphe.postProcessingComposer();
    [composer.renderTarget1, composer.renderTarget2].forEach(function(rt) {
      if (rt && "samples" in rt) {
        rt.samples = 4;
        rt.dispose();
      }
    });
    // Background as a scene colour, not only the renderer's clear colour. With a bloom pass the
    // scene is drawn into the composer's linear render target, but RenderPass clears it with the
    // clear colour cached by the previous frame's final pass (which ran on the screen, so it was
    // stored as sRGB); the output pass then encodes it to sRGB a second time and the background
    // came out washed-out teal (#224B45 instead of #04120F). A scene background is converted for
    // whichever target is current, so it is right both through the composer and without it.
    // (dessinerFond, just above, sets it: a colour, or a texture declared sRGB.)
    bloom = new MG.UnrealBloomPass(new THREE.Vector2(el.clientWidth, el.clientHeight), 0.8, 0.28, 0.58);
    composer.addPass(bloom);
  } catch (e) {
    bloom = null;
  }
  var curseurLueur = document.getElementById("mem-lueur");
  var lueur = parseFloat(lireReglage("lueur", "0.9"));
  if (!(lueur >= 0 && lueur <= 2)) lueur = 0.9;
  // On "Light" the background itself is near-white (up to ≈0.93 relative luminance): left at the
  // base threshold (0.58) it would bloom, washing the whole scene out. FONDS.clair instead raises
  // the threshold above it and cuts the strength to a trace (seuilLueur, coefLueur) — reapplied
  // here and on every change of Background or of the Glow slider, so it always matches the CURRENT
  // preset (unlike note/link colours, this needs no mesh to be touched).
  function appliquerLueur() {
    if (!bloom) return;
    var p = FONDS[modeFond] || FONDS.profond;
    bloom.threshold = typeof p.seuilLueur === "number" ? p.seuilLueur : 0.58;
    // Phone layout only: less glow when the notes are crowded on a small screen (lueurDensite).
    var dense = compact() && donnees ? lueurDensite((el.clientWidth || 0) * (el.clientHeight || 0), donnees.nodes.length) : 1;
    // Desktop zoom density (densiteVue) and phone crowding (dense) both tame the glow: take the
    // stronger of the two, never both multiplied.
    lueurBase = lueur * (typeof p.coefLueur === "number" ? p.coefLueur : 1) * Math.min(dense, densiteVue);
    bloom.strength = lueurBase * souffleLueur(performance.now(), PERIODE_SOUFFLE, AMPLEUR_SOUFFLE, reduit);
  }
  appliquerLueur();
  if (curseurLueur) {
    curseurLueur.value = lueur;
    curseurLueur.disabled = !bloom;
    curseurLueur.addEventListener("input", function() {
      var v = parseFloat(curseurLueur.value);
      if (!(v >= 0 && v <= 2)) return;
      garderReglage("lueur", v);
      lueur = v;
      appliquerLueur();
    });
  }
  var controles = graphe.controls();
  if (controles && typeof controles._onPointerUp === "function") {
    var finPointeur = controles._onPointerUp;
    controles._onPointerUp = function(ev) {
      if (pointeurFantome(ev, controles._pointers, controles._pointerPositions)) return;
      return finPointeur.apply(this, arguments);
    };
  }
  var caseRotation = document.getElementById("mem-rotation");
  var tourner = lireReglage("rotation", "1") === "1";
  function appliquerRotation() {
    if (controles) {
      // Not while the page holds the camera (an event shown, a note open): the view to go back to must not turn away.
      controles.autoRotate = tourner && !reduit && !(suivi && suivi.etat().mode !== "repos");
      controles.autoRotateSpeed = 0.45;
    }
  }
  appliquerRotation();
  if (caseRotation) {
    caseRotation.checked = tourner;
    caseRotation.disabled = reduit;
    caseRotation.addEventListener("change", function() {
      tourner = caseRotation.checked;
      garderReglage("rotation", tourner ? "1" : "0");
      appliquerRotation();
    });
  }
  // Native double-click: empty background only (a bubble under the pointer has its own
  // double-click, which releases it).
  el.addEventListener("dblclick", function() {
    if (!survol) recentrerDepuisFond();
  });
  var repos;
  // Capture: before the orbit controls' own listener on the canvas (their "start" must find the
  // press already known to the camera's owner).
  el.addEventListener("pointerdown", function() {
    if (suivi) suivi.interaction(true);
    if (!controles || reduit || !tourner) return;
    controles.autoRotate = false;
    clearTimeout(repos);
    repos = setTimeout(appliquerRotation, 12e3);
  }, true);
  var caseSuivre = document.getElementById("mem-suivre");
  var suivre = lireReglage("suivre", "1") === "1";
  var camera = graphe.camera ? graphe.camera() : null;
  suivi = camera && controles && controles.target ? creerSuiviCamera({
    reduit,
    maintenant: function() {
      return performance.now();
    },
    fov: function() {
      return camera.fov;
    },
    aspect: function() {
      return camera.aspect;
    },
    lireCamera: function() {
      return { pos: camera.position, cible: controles.target };
    },
    ecrireCamera: function(p, c) {
      camera.position.set(p.x, p.y, p.z);
      controles.target.set(c.x, c.y, c.z);
      camera.lookAt(c.x, c.y, c.z);
    },
    ensemble: vueEnsemble,
    proche: function(v) {
      return vueProche(v, vueEnsemble());
    },
    cachee: function() {
      return !!document.hidden;
    },
    // The whole memory has been framed: that view is the one to open on next time.
    pose: function(raison) {
      if (raison !== "ensemble") return;
      // Framed for this screen from another device's view (restaurerCamera): not saved.
      if (cadragePrive) cadragePrive = false;
      else noterVueDepart();
    },
    saut: passeReduite,
    pauseRotation: function() {
      if (controles) controles.autoRotate = false;
    },
    reprendreRotation: appliquerRotation
  }) : null;
  if (suivi) suivi.activer(suivre);
  /* "Recenter", on the scene itself, whenever the view is a close-up the person is left in (a
     gesture that broke a camera move, a zoom they made): one tap away from the whole memory, no
     trip to Settings. It goes back to the view held before the page moved the camera when there
     is one (suivi.domicile), to the whole memory otherwise. Not while a note is open or the
     camera is moving for an event: those end by themselves. */
  var boutonRetour = null, dernierRetourVu = 0;
  if (scene && document.createElement) {
    boutonRetour = document.createElement("button");
    boutonRetour.type = "button";
    boutonRetour.className = "mem-recentre";
    boutonRetour.hidden = true;
    boutonRetour.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="2.2" fill="currentColor"/><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg><span></span>';
    boutonRetour.lastChild.textContent = T("settings.recenter");
    boutonRetour.addEventListener("click", function() {
      var d = suivi && suivi.domicile();
      if (d) volCamera(d.pos, d.cible, { raison: "ensemble", direct: reduit });
      else cadrer(reduit ? 0 : 900, true);
      boutonRetour.hidden = true;
    });
    scene.appendChild(boutonRetour);
  }
  function majRetour(t) {
    if (!boutonRetour || !camera) return;
    if (t && t - dernierRetourVu < 500) return;
    dernierRetourVu = t || performance.now();
    var e = suivi ? suivi.etat() : null;
    var vu = !!e && e.mode === "repos" && !e.enGeste && !e.lecture && (!panneau || panneau.hidden) && vueProche({ position: [camera.position.x, camera.position.y, camera.position.z] }, vueEnsemble());
    if (boutonRetour.hidden === vu) boutonRetour.hidden = !vu;
  }
  // A gesture takes the camera. A flight in progress (the automatic framing of a first visit, the
  // aim at a note just opened) is written by the library frame after frame until it lands: a pinch
  // or a drag made meanwhile was undone on the next frame — the first pinch of a first visit did
  // nothing at all. The flight is cut where the camera is: asking the library for the position the
  // camera already has, with no duration, ends its flights (they jump to their end) and then puts
  // the camera back here, before anything is drawn.
  function prendreCamera() {
    if (!graphe || !camera || !controles || !controles.target) return;
    var p = camera.position, c = controles.target;
    graphe.cameraPosition({ x: p.x, y: p.y, z: p.z }, { x: c.x, y: c.y, z: c.z }, 0);
  }
  if (controles && controles.addEventListener) controles.addEventListener("start", function() {
    cadrageAuto = false;
    prendreCamera();
    // A press is already known (pointerdown, below); a wheel turn has no press: it is a move.
    if (suivi && !suivi.etat().enGeste) suivi.interaction();
  });
  function finGeste() {
    if (suivi) suivi.relache();
  }
  window.addEventListener("pointerup", finGeste);
  window.addEventListener("pointercancel", finGeste);
  if (caseSuivre) {
    caseSuivre.checked = suivre;
    caseSuivre.disabled = reduit;
    caseSuivre.addEventListener("change", function() {
      suivre = caseSuivre.checked;
      garderReglage("suivre", suivre ? "1" : "0");
      if (suivi) suivi.activer(suivre);
      if (!suivre) appliquerRotation();
    });
  }
  // What the camera frames for an event (noeudsSuivis, top of this file).
  function noeudsPour(ids) {
    return noeudsSuivis(ids, {
      note: function(id) { return parId[id]; },
      visible: function(n) { return visible(themeDe(n)); },
      voisins: voisinsDe,
      groupe: themeDe
    });
  }
  var choixNoms = document.getElementById("mem-noms");
  if (choixNoms) {
    choixNoms.value = modeNoms;
    choixNoms.addEventListener("change", function() {
      var v = choixNoms.value;
      if (["aucun", "actifs", "tous"].indexOf(v) < 0) return;
      modeNoms = v;
      garderReglage("noms", v);
      graphe.nodeThreeObject(objetNoeud);
    });
  }
  var choixTaille = document.getElementById("mem-taille");
  if (choixTaille) {
    choixTaille.value = modeTaille;
    choixTaille.addEventListener("change", function() {
      var v = choixTaille.value;
      if (["liens", "jetons"].indexOf(v) < 0) return;
      modeTaille = v;
      garderReglage("taille", v);
      redimensionnerBulles();
      graphe.d3ReheatSimulation();
    });
  }
  // Language: i18n.js owns detection/loading; here it is just another saved setting (VIEW_SETTINGS
  // "langue"), kept in sync with the page's actual language (i18n.js may have picked a different
  // one than the saved value if the browser's language changed, or on first visit).
  var choixLangue = document.getElementById("mem-langue");
  if (choixLangue) {
    var I18N = window.MemglowI18n;
    choixLangue.value = I18N ? I18N.lang() : lireReglage("langue", "en");
    choixLangue.addEventListener("change", function() {
      garderReglage("langue", choixLangue.value);
      if (I18N) I18N.setLanguage(choixLangue.value);
    });
    document.addEventListener("memglow:language", function(e) {
      var lang = e.detail && e.detail.lang;
      if (lang && choixLangue.value !== lang) choixLangue.value = lang;
    });
  }
  // Sliders that do not touch the simulation: signal speed, name distance (applied by vivre()).
  function brancherSimple(id, cle, valeur, appliquer2) {
    var c = document.getElementById(id);
    if (!c) return;
    c.value = valeur;
    c.addEventListener("input", function() {
      var v = parseFloat(c.value);
      if (!isFinite(v)) return;
      garderReglage(cle, v);
      appliquer2(v);
    });
  }
  brancherSimple("mem-vitesse", "vitesse", vitesse, function(v) {
    vitesse = Math.min(VITESSE_MAX, Math.max(VITESSE_MIN, v));
  });
  brancherSimple("mem-dist-noms", "distNoms", distNoms, function(v) {
    distNoms = Math.min(20, Math.max(1, v));
  });
  var caseFixer = document.getElementById("mem-fixer");
  function libererTout() {
    donnees.nodes.concat(listeRelais).forEach(function(n) {
      n.fx = n.fy = n.fz = void 0;
    });
    graphe.d3ReheatSimulation();
  }
  if (caseFixer) {
    caseFixer.checked = fixer;
    caseFixer.addEventListener("change", function() {
      fixer = caseFixer.checked;
      garderReglage("fixer", fixer ? "1" : "0");
      if (!fixer) libererTout();
    });
  }
  var boutonLiberer = document.getElementById("mem-liberer");
  if (boutonLiberer) boutonLiberer.addEventListener("click", libererTout);
  var boutonRecentrer = document.getElementById("mem-recentrer");
  function recentrer() {
    cadrer(900, true);
  }
  if (boutonRecentrer) boutonRecentrer.addEventListener("click", recentrer);

  // ---- Saved layout and camera (the instance's view, see chargerVue) ----
  // Restore: positions set on the nodes BEFORE the simulation (seedPositions, top of file), pinned
  // bubbles pinned again, new notes put near their sub-theme bubble or their group's centre; the
  // simulation restarts "warm" (fast decay) so the view holds. Reduced motion: computed without
  // animation (no intermediate frames), camera set at once.
  // Save: end of the simulation, a bubble dragged, the end of a camera gesture (grouped, 2 s); and
  // when the page is closed or hidden (keepalive request).
  var DECROISSANCE_ALPHA = 0.0228; // d3 default: ≈ 300 steps
  var restaurationEnCours = false, apresReorganiser = false, cadragePrive = false, CLE_VUE_NOTEE = "memglow.vueNotee";
  var minuterieDispo = null, minuterieCamera = null, dispoSale = false, derniereCamera = "";
  function tripletOk(t) {
    return Array.isArray(t) && t.length === 3 && t.every(function(x) { return typeof x === "number" && isFinite(x); });
  }
  function repliPosition(n) {
    var r = !n.__relais && relaisDe(n);
    if (r && typeof r.x === "number" && isFinite(r.x)) return r;
    return grouper ? centreDe(themeDe(n)) : null;
  }
  function restaurerDisposition(noeuds) {
    if (!dispoDepart || !dispoDepart.positions || typeof dispoDepart.positions !== "object") return;
    var r = seedPositions(noeuds, dispoDepart, repliPosition, 3 * ecart);
    if (!r.restored) return;
    restaurationEnCours = true;
    if (reduit) graphe.warmupTicks(60).cooldownTicks(0); // computed at once, nothing animated
    else graphe.d3AlphaDecay(0.1); // ≈ 65 steps instead of 300: the view holds
  }
  // The start view: the camera this instance opens on, everywhere. It is NOT "the camera as it is
  // when something gets saved" — that made a start view of whatever the page had aimed at (an open
  // note, an event), and the next visit opened inside the graph. It is the last view the person
  // set with their hand, or the whole memory framed by the page; and never a close-up (vueProche).
  // null = not known yet: the saved one is then left as it is on the server.
  var vueDepart = null;
  function cleCamera() {
    return vueDepart ? vueDepart.position.concat(vueDepart.target).map(function(x) { return Math.round(x * 10) / 10; }).join(",") : "";
  }
  function noterVueDepart() {
    if (!camera || !controles || !controles.target) return;
    if (suivi && suivi.etat().mode !== "repos") return; // a view the page made
    var p = camera.position, t = controles.target, r = function(x) { return Math.round(x * 100) / 100; };
    var v = { position: [r(p.x), r(p.y), r(p.z)], target: [r(t.x), r(t.y), r(t.z)] };
    if (!v.position.concat(v.target).every(isFinite) || vueProche(v, vueEnsemble())) return;
    vueDepart = v;
    ecrireLocal(CLE_VUE_NOTEE, JSON.stringify(v)); // this device set it (vueACadrer)
    planifierCamera();
  }
  function restaurerCamera() {
    var c = dispoDepart && dispoDepart.camera;
    if (!c || !tripletOk(c.position) || !tripletOk(c.target) || !camera || !controles || !controles.target) return;
    // After the library's first update (which moves the camera back according to the number of
    // notes if it has not moved); no transition: the view is found again as it was.
    setTimeout(function() {
      // A close-up saved by an earlier version (the camera aimed at a note, then saved): not
      // restored. The memory is framed whole instead, as on a first visit, and that view replaces
      // the bad one on the server once the layout rests. Nothing else of the saved view is touched.
      if (vueProche(c, vueEnsemble())) {
        cadrageAuto = true;
        cadrer(0);
        return;
      }
      // A view set on another shape of screen that does not fit this one: framed for this one,
      // the saved view is left as it is (vueACadrer).
      var notee = null;
      try { notee = JSON.parse(lireLocal(CLE_VUE_NOTEE) || "null"); } catch (e) { notee = null; }
      if (vueACadrer(c, vueEnsemble(), memeVue(c, notee))) {
        cadragePrive = true;
        cadrer(0);
        return;
      }
      camera.position.set(c.position[0], c.position[1], c.position[2]);
      controles.target.set(c.target[0], c.target[1], c.target[2]);
      camera.lookAt(c.target[0], c.target[1], c.target[2]);
      if (controles.update) controles.update();
      vueDepart = { position: c.position.slice(), target: c.target.slice() };
      derniereCamera = cleCamera();
    }, 60);
  }
  function corpsDisposition() {
    var d = layoutOf(listeRelais.concat(donnees.nodes), 2000), corps = { positions: d.positions, pinned: d.pinned };
    if (vueDepart) corps.camera = vueDepart;
    return corps;
  }
  function envoyerDisposition(garder) {
    clearTimeout(minuterieDispo);
    clearTimeout(minuterieCamera);
    if (!donnees.nodes.length || restaurationEnCours) return;
    if (!dispoSale && cleCamera() === derniereCamera) return;
    var corps = corpsDisposition();
    if (!Object.keys(corps.positions).length) return;
    dispoSale = false;
    derniereCamera = cleCamera();
    var texte = JSON.stringify(corps);
    ecrireLocal(CLE_DISPO, texte);
    // keepalive caps the body at 64 KB: above that (a huge memory), a normal request.
    envoyerVue(corps, garder === true && texte.length < 60000);
  }
  function planifierDisposition() {
    dispoSale = true;
    clearTimeout(minuterieDispo);
    minuterieDispo = setTimeout(envoyerDisposition, 2000);
  }
  function planifierCamera() {
    clearTimeout(minuterieCamera);
    minuterieCamera = setTimeout(envoyerDisposition, 2000);
  }
  // Called by onEngineStop (see where the graph is created).
  function finSimulation() {
    if (restaurationEnCours) {
      restaurationEnCours = false;
      graphe.d3AlphaDecay(DECROISSANCE_ALPHA).warmupTicks(0).cooldownTicks(Infinity);
    }
    if (cadrageAuto || apresReorganiser) {
      cadrageAuto = false;
      apresReorganiser = false;
      cadrer(900);
    }
    planifierDisposition();
  }
  // "Rearrange": layout and pinned bubbles cleared (instance + local cache), simulation restarted
  // from scratch; settings stay. The new layout is saved when the simulation ends.
  function reorganiser() {
    donnees.nodes.concat(listeRelais).forEach(function(n) {
      n.x = n.y = n.z = NaN; // d3 places nodes without a position (NaN) as on the first day
      n.vx = n.vy = n.vz = 0;
      n.fx = n.fy = n.fz = void 0;
    });
    ecrireLocal(CLE_DISPO, null);
    clearTimeout(minuterieDispo);
    clearTimeout(minuterieCamera);
    dispoSale = false;
    envoyerVue({ reset: true });
    restaurationEnCours = false;
    graphe.d3AlphaDecay(DECROISSANCE_ALPHA).warmupTicks(0).cooldownTicks(Infinity);
    apresReorganiser = true;
    if (suivi) suivi.interaction();
    graphe.graphData(vue());
  }
  var boutonReorganiser = document.getElementById("mem-reorganiser");
  if (boutonReorganiser) boutonReorganiser.addEventListener("click", reorganiser);
  // End of a camera gesture (drag, wheel, pinch): saved 2 s later.
  if (controles && controles.addEventListener) controles.addEventListener("end", function() {
    finGeste();
    noterVueDepart();
    majRetour(); // at once: under reduced motion there is no loop to show "Recenter"
  });
  if (reduit && controles && controles.addEventListener) controles.addEventListener("change", passeReduite);
  // Page closed or sent to the background (phone): a last request, which outlives the page.
  function toutEnvoyer() {
    envoyerReglages(true);
    envoyerDisposition(true);
  }
  if (window.addEventListener) window.addEventListener("pagehide", toutEnvoyer);
  document.addEventListener("visibilitychange", function() {
    if (suivi) suivi.visibilite(document.hidden);
    if (document.hidden) toutEnvoyer();
  });
  // ---- "My groups": the legend's chips, with how many notes each one holds ----
  var filtres = document.querySelectorAll(".mem-filtre");
  function majFiltres() {
    var nb = compterGroupes(donnees ? donnees.nodes : [], ORDRE_THEMES, Date.now(), 864e5);
    Array.prototype.forEach.call(filtres, function(b) {
      var th = b.getAttribute("data-theme");
      b.setAttribute("aria-pressed", visible(th) ? "true" : "false");
      if (!b._nb) {
        b._nb = document.createElement("small");
        b._nb.className = "mem-filtre__n";
        b.appendChild(b._nb);
      }
      var n = nb[th] ? String(nb[th].notes) : "";
      if (b._nb.textContent !== n) b._nb.textContent = n;
    });
  }
  function appliquerMasques() {
    garderMasques();
    majFiltres();
    graphe.nodeVisibility(graphe.nodeVisibility()).linkVisibility(graphe.linkVisibility());
    nappeSale = true;
    emettre("groups:change", null);
  }
  /** What the other areas read: the groups in the order of the legend, with their figures and folders. */
  function groupes() {
    var nb = compterGroupes(donnees ? donnees.nodes : [], ORDRE_THEMES, Date.now(), 864e5);
    return ORDRE_THEMES.map(function(t) {
      var g = nb[t];
      return {
        id: t, label: NOM_THEME[t] || t, color: COULEUR[t] || COULEUR.other, notes: g.notes, day: g.jour, shown: visible(t),
        folders: Object.keys(g.sous).map(function(k) { return { id: k, label: nomSousTheme(k), notes: g.sous[k] }; })
          .sort(function(u, v) { return v.notes - u.notes || (u.label < v.label ? -1 : 1); })
      };
    });
  }
  Array.prototype.forEach.call(filtres, function(b) {
    b.addEventListener("click", function() {
      // A phone has one line of chips: a tap shows that group alone (again: all of them).
      // A computer shows them all at once: a click hides or shows one.
      var d = b.getAttribute("data-theme");
      masques = compact() ? masquesIsoles(masques, ORDRE_THEMES, d) : masquesBascule(masques, ORDRE_THEMES, d);
      appliquerMasques();
    });
  });
  majFiltres();
  // Each chip carries its theme (tokens.css: --th, --th-ink, --th-soft from the class).
  Array.prototype.forEach.call(filtres, function(b) {
    var th = b.getAttribute("data-theme");
    if (th && b.classList) b.classList.add("th--" + th);
  });
  // The legend is always there: on a phone it is one line of chips at the top of the memory
  // (public/phone.css), no longer folded behind a "Themes" chip. Its first chip opens "My groups",
  // the phone's sheet (public/phone.js hears "groups:open").
  var ddLegende = document.getElementById("mem-legende-dd");
  if (ddLegende) {
    ddLegende.open = true;
    var listeLegende = ddLegende.querySelector ? ddLegende.querySelector(".mem-legende") : null;
    if (listeLegende && filtres.length && document.createElementNS) {
      var liTous = document.createElement("li"), btTous = document.createElement("button"), txTous = document.createElement("span");
      liTous.className = "mem-legende__tous";
      btTous.type = "button";
      btTous.className = "mem-groupes-btn";
      btTous.id = "mem-groupes-ouvrir";
      btTous.setAttribute("aria-haspopup", "dialog");
      var icTous = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icTous.setAttribute("viewBox", "0 0 24 24");
      icTous.setAttribute("aria-hidden", "true");
      icTous.setAttribute("focusable", "false");
      [[7, 7], [17, 7], [7, 17], [17, 17]].forEach(function(p) {
        var c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        c.setAttribute("cx", p[0]); c.setAttribute("cy", p[1]); c.setAttribute("r", "3.2");
        icTous.appendChild(c);
      });
      txTous.className = "mem-groupes-btn__txt";
      txTous.textContent = T("groups.title");
      txTous.setAttribute("data-i18n", "groups.title");
      btTous.appendChild(icTous);
      btTous.appendChild(txTous);
      btTous.addEventListener("click", function() { emettre("groups:open", { from: btTous }); });
      liTous.appendChild(btTous);
      listeLegende.insertBefore(liTous, listeLegende.firstChild);
    }
  }
  var formCherche = document.getElementById("mem-cherche");
  var champCherche = document.getElementById("mem-cherche-champ");
  // Search behind the magnifier on a phone (setupSearchFold); folded again after a choice.
  var plierCherche = setupSearchFold({
    button: document.getElementById("mem-cherche-ouvrir"), form: formCherche, field: champCherche, compact: compact,
    later: function(fn, ms) { return setTimeout(fn, ms); },
    active: function() { return document.activeElement; },
  });
  function remplirListe() {
    var dl = document.getElementById("mem-cherche-liste");
    if (!dl) return;
    dl.textContent = "";
    donnees.nodes.map(function(n) {
      return n.label;
    }).sort().forEach(function(l) {
      var o = document.createElement("option");
      o.value = l;
      dl.appendChild(o);
    });
  }
  // Where a query is looked for besides a note's name: its group and its folder, as the reader names them.
  var OU_CHERCHER = { theme: function(n) { return NOM_THEME[themeDe(n)] || ""; }, sous: function(n) { return n.subtheme ? nomSousTheme(n.subtheme) : ""; }, liens: function(n) { return degre[n.id] || 0; } };
  function trouver(q) {
    q = String(q || "").trim().toLowerCase();
    if (!q) return null;
    var exact = null, partiel = null;
    donnees.nodes.forEach(function(n) {
      var a = String(n.label).toLowerCase(), b = String(n.id).toLowerCase();
      if (a === q || b === q) exact = exact || n;
      else if (!partiel && (a.indexOf(q) >= 0 || b.indexOf(q) >= 0)) partiel = n;
    });
    return exact || partiel || chercherNotes(donnees.nodes, q, 1, OU_CHERCHER)[0] || null;
  }
  // Phone: the matching notes as a list of 44 px rows above the field (the native <datalist> is a
  // system picker there: tiny on Android, a strip over the keyboard on iOS). A tap on a row opens
  // the note. On a computer the list stays empty and hidden, and the datalist does the job.
  // 0.8: the same list on every width — the search is a command palette on a computer ("/" or
  // ⌘K): the field rises to the middle of the free stage, the matches are listed under it (the
  // notes last written before a letter is typed), ↑ ↓ choose, Enter opens. The native datalist is
  // unplugged everywhere.
  var listeCherche = document.getElementById("mem-cherche-resultats");
  var PALETTE = "mem-cherche--palette", rangActif = -1, rangBouge = false, paletteVide = null, paletteAide = null;
  function paletteOuverte() { return !!formCherche && formCherche.classList.contains(PALETTE); }
  function marquerActif() {
    if (!listeCherche) return;
    var lignes = listeCherche.querySelectorAll("[data-id]");
    Array.prototype.forEach.call(lignes, function(li, i) {
      li.setAttribute("aria-selected", i === rangActif ? "true" : "false");
      if (i === rangActif && li.scrollIntoView && paletteOuverte()) li.scrollIntoView({ block: "nearest" });
    });
    if (champCherche) {
      if (rangActif >= 0 && lignes[rangActif]) champCherche.setAttribute("aria-activedescendant", lignes[rangActif].id);
      else champCherche.removeAttribute("aria-activedescendant");
    }
  }
  function majResultats() {
    if (!listeCherche || !champCherche) return;
    var sur = compact(), q = champCherche.value, pal = paletteOuverte();
    champCherche.removeAttribute("list");
    var res = sur ? chercherNotes(donnees.nodes, q, 6, OU_CHERCHER) : pal ? (String(q).trim() ? chercherNotes(donnees.nodes, q, 8, OU_CHERCHER) : notesRecentes(donnees.nodes, 6)) : [];
    listeCherche.textContent = "";
    // Phone: nothing found is said in the list itself, with the words that were typed.
    var rien = sur && !res.length && !!String(q).trim();
    if (rien) {
      var non = document.createElement("li");
      non.className = "mem-cherche__rien";
      non.setAttribute("role", "presentation");
      non.textContent = T("search.none", { q: String(q).trim() });
      listeCherche.appendChild(non);
    }
    if (pal && !sur && res.length && !String(q).trim()) {
      var tete = document.createElement("li");
      tete.className = "mem-cherche__tete";
      tete.setAttribute("role", "presentation");
      tete.textContent = T("stage.paletteRecent");
      tete.setAttribute("data-i18n", "stage.paletteRecent");
      listeCherche.appendChild(tete);
    }
    res.forEach(function(n, i) {
      var li = document.createElement("li"), pt = document.createElement("span"), nom = document.createElement("span");
      li.setAttribute("role", "option");
      li.setAttribute("data-id", n.id);
      li.id = "mem-cherche-r" + i;
      li.className = "th--" + themeDe(n);
      pt.className = "mem-cherche__pt";
      pt.style.background = COULEUR[themeDe(n)] || "";
      nom.className = "mem-cherche__nom";
      nom.textContent = n.label;
      li.appendChild(pt);
      li.appendChild(nom);
      if (NOM_THEME[themeDe(n)] && themeDe(n) !== "other") {
        var th = document.createElement("span");
        th.className = "mem-cherche__theme";
        th.textContent = NOM_THEME[themeDe(n)] || "";
        li.appendChild(th);
      }
      listeCherche.appendChild(li);
    });
    rangActif = pal && !sur && res.length && String(q).trim() ? 0 : -1;
    rangBouge = false;
    marquerActif();
    if (paletteVide) paletteVide.hidden = !(pal && !sur && !res.length && !!String(q).trim());
    listeCherche.hidden = !res.length && !rien;
    champCherche.setAttribute("aria-expanded", res.length ? "true" : "false");
  }
  // Where the keyboard was before the palette opened: Escape gives it back (focusApresPalette).
  var avantPalette = null, focusRepos = false;
  function focusPossible(e) {
    return !!e && e.isConnected !== false && typeof e.focus === "function" && (!e.checkVisibility || e.checkVisibility());
  }
  // The search field focused AT REST (the palette stays closed): where the keyboard lands when
  // there is nowhere better to give it back to. Typing, ↓ or Enter there opens the palette.
  function reposerFocus() {
    if (compact() || !focusPossible(champCherche)) return false;
    if (document.activeElement !== champCherche) {
      focusRepos = true;
      try { champCherche.focus({ preventScroll: true }); } catch (e) { champCherche.focus(); }
      focusRepos = false;
    }
    return document.activeElement === champCherche;
  }
  function ouvrirPalette() {
    if (!formCherche || !champCherche || compact()) return;
    if (!paletteOuverte()) {
      var avant = document.activeElement;
      avantPalette = focusApresPalette(avant, avant === document.body, !!avant && formCherche.contains(avant)) ? avant : null;
      formCherche.classList.add(PALETTE);
      if (scene) scene.classList.add("mem-stage--palette");
      if (BUS && BUS.motion) BUS.motion.play(formCherche, "mem-palette-in");
    }
    if (document.activeElement !== champCherche) champCherche.focus();
    majResultats();
  }
  function fermerPalette(rendre) {
    if (!paletteOuverte()) return;
    formCherche.classList.remove(PALETTE);
    if (scene) scene.classList.remove("mem-stage--palette");
    champCherche.value = "";
    champCherche.setCustomValidity("");
    majResultats();
    // Escape, or a note chosen: the keyboard goes back to what had it before "/" (a button, a
    // row of the dock), else it stays on the search field at rest. Never on nothing (<body>): the
    // next Tab would start again from the top of the page.
    if (rendre) {
      var vers = avantPalette;
      avantPalette = null;
      if (focusPossible(vers)) { try { vers.focus({ preventScroll: true }); } catch (e) { vers.focus(); } }
      if (!focusPossible(vers) || document.activeElement !== vers) reposerFocus();
    } else avantPalette = null;
  }
  if (formCherche && champCherche && listeCherche) {
    champCherche.setAttribute("role", "combobox");
    champCherche.setAttribute("aria-controls", "mem-cherche-resultats");
    champCherche.setAttribute("aria-autocomplete", "list");
    champCherche.setAttribute("aria-keyshortcuts", "/ Meta+K Control+K");
    // "Nothing matches" and the keys, said under the list (built here: index.html is the shell's).
    paletteVide = document.createElement("p");
    paletteVide.className = "mem-cherche__vide";
    paletteVide.hidden = true;
    paletteVide.textContent = T("search.noMatch");
    paletteVide.setAttribute("data-i18n", "search.noMatch");
    paletteAide = document.createElement("p");
    paletteAide.className = "mem-cherche__aide";
    paletteAide.setAttribute("aria-hidden", "true");
    [["↑↓", "stage.paletteMove"], ["↵", "stage.paletteOpen"], ["esc", "stage.paletteClose"]].forEach(function(k) {
      var kb = document.createElement("kbd"), sp = document.createElement("span");
      // The Enter key is drawn (U+21B5 is missing from many monospace fonts: it showed as an empty box).
      if (k[0] === "↵" && document.createElementNS) {
        var NS = "http://www.w3.org/2000/svg", sv = document.createElementNS(NS, "svg"), pa = document.createElementNS(NS, "path");
        sv.setAttribute("viewBox", "0 0 24 24"); sv.setAttribute("width", "12"); sv.setAttribute("height", "12"); sv.setAttribute("fill", "none"); sv.setAttribute("stroke", "currentColor");
        sv.setAttribute("stroke-width", "2.4"); sv.setAttribute("stroke-linecap", "round"); sv.setAttribute("stroke-linejoin", "round"); sv.setAttribute("aria-hidden", "true");
        pa.setAttribute("d", "M9 10l-4 4 4 4M5 14h10a4 4 0 0 0 4-4V5");
        sv.appendChild(pa); kb.appendChild(sv);
      } else kb.textContent = k[0];
      sp.textContent = T(k[1]);
      sp.setAttribute("data-i18n", k[1]);
      paletteAide.appendChild(kb);
      paletteAide.appendChild(sp);
    });
    formCherche.appendChild(paletteVide);
    formCherche.appendChild(paletteAide);
    champCherche.addEventListener("focus", function() { if (!focusRepos) ouvrirPalette(); });
    // Focused at rest (reposerFocus): a click, or a key that means "search", opens the palette.
    champCherche.addEventListener("click", function() { if (!compact() && !paletteOuverte()) ouvrirPalette(); });
    champCherche.addEventListener("keydown", function(e) {
      if (compact() || paletteOuverte() || !toucheReveil(e)) return;
      if (e.key === "/") e.preventDefault();
      ouvrirPalette();
    });
    formCherche.addEventListener("focusout", function(e) {
      if (e.relatedTarget && formCherche.contains(e.relatedTarget)) return;
      // Left with something typed and nothing chosen: the pill goes back to rest, empty.
      setTimeout(function() { if (!formCherche.contains(document.activeElement)) fermerPalette(false); }, 0);
    });
    champCherche.addEventListener("keydown", function(e) {
      if (!paletteOuverte()) return;
      if (estEchap(e)) { e.preventDefault(); e.stopPropagation(); fermerPalette(true); return; }
      var nb = listeCherche.querySelectorAll("[data-id]").length;
      var r = rangPalette(rangActif, e.key, nb);
      if (r !== rangActif && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); rangActif = r; rangBouge = true; marquerActif(); }
    });
    document.addEventListener("keydown", function(e) {
      var a = document.activeElement, dans = !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
      if (compact() || !touchePalette(e, dans)) return;
      e.preventDefault();
      ouvrirPalette();
    });
  }
  if (listeCherche && champCherche) {
    // The field keeps the focus (and the keyboard) while a row is pressed: no blur, no fold.
    listeCherche.addEventListener("mousedown", function(e) { e.preventDefault(); });
    listeCherche.addEventListener("click", function(e) {
      var li = e.target && e.target.closest ? e.target.closest("[data-id]") : null;
      var n = li ? parId[li.getAttribute("data-id")] : null;
      if (!n) return;
      champCherche.value = "";
      majResultats();
      allerA(n);
      if (champCherche.blur) champCherche.blur();
      fermerPalette(false);
    });
    champCherche.addEventListener("input", majResultats);
    champCherche.addEventListener("focus", majResultats);
    if (mqlCompact && mqlCompact.addEventListener) mqlCompact.addEventListener("change", majResultats);
  }
  function allerA(n) {
      if (!visible(themeDe(n))) {
        delete masques[themeDe(n)];
        garderMasques();
        majFiltres();
        graphe.nodeVisibility(graphe.nodeVisibility()).linkVisibility(graphe.linkVisibility());
      nappeSale = true;
      }
      activer(n.id, 1);
      ouvrir(n.id, true);
      if (plierCherche && compact()) plierCherche.close(false);
  }
  if (formCherche && champCherche) {
    formCherche.addEventListener("submit", function(e) {
      e.preventDefault();
      // The palette opens the row that is lit (the first match unless ↑ ↓ moved); elsewhere, and
      // when the list is empty, the exact name wins, then the first note that contains the words.
      var lignes = paletteOuverte() && listeCherche ? listeCherche.querySelectorAll("[data-id]") : [];
      var n = null, q = String(champCherche.value).trim().toLowerCase();
      if (lignes.length && rangBouge && rangActif >= 0) n = parId[lignes[rangActif].getAttribute("data-id")];
      if (!n && q) n = donnees.nodes.filter(function(x) { return String(x.label).toLowerCase() === q || String(x.id).toLowerCase() === q; })[0] || null;
      if (!n && lignes.length && q) n = parId[lignes[0].getAttribute("data-id")];
      if (!n) n = trouver(champCherche.value);
      if (!n) {
        // A phone says it in the list (majResultats); elsewhere the field itself does.
        if (compact() || paletteOuverte()) { majResultats(); return; }
        champCherche.setCustomValidity(T("search.noMatch"));
        champCherche.reportValidity();
        return;
      }
      champCherche.setCustomValidity("");
      if (compact()) { champCherche.value = ""; majResultats(); }
      allerA(n);
      if (paletteOuverte()) fermerPalette(true);
    });
    champCherche.addEventListener("input", function() {
      champCherche.setCustomValidity("");
    });
  }
  function dimensionner() {
    graphe.width(el.clientWidth).height(el.clientHeight);
    viserDecalage();
    poserDecalage(decalage.px);
    boitesHudT = 0;
    appliquerLueur();
    planifierFond();
    passeReduite();
  }
  dimensionner();
  if (window.ResizeObserver) new ResizeObserver(dimensionner).observe(el);
  var donnees = { nodes: [], links: [] };
  var parId = {};
  var graphePret = false; // true once the first successful load has set up vivre()/ecouter()
  function chargerGraphe() {
    fetch(el.getAttribute("data-graphe"), { credentials: "same-origin" }).then(function(r) {
      if (!r.ok) { var e = new Error(String(r.status)); e.mgStatus = r.status; throw e; }
      mgClearBanner(banner);
      return r.json();
    }).then(function(g) {
      donnees = { nodes: g.nodes, links: g.links };
      g.nodes.forEach(function(n) {
        parId[n.id] = n;
      });
      recompterDegres(donnees);
      var d = vue();
      restaurerDisposition(d.nodes);
      graphe.graphData(d);
      restaurerCamera();
      compter();
      majFiltres();
      remplirListe();
      appliquerLueur();
      historique(g.activities);
      dire(g.nodes.length ? "" : T("status.noNotes"));
      if (!graphePret) {
        graphePret = true;
        if (!reduit) requestAnimationFrame(vivre);
        else passeReduite();
        ecouter();
        // 0.7.2: /?note=<id> (the control panel's "Open the note") opens that note once, when the graph is in.
        try {
          var voulu = new URLSearchParams(window.location.search).get("note");
          if (voulu && parId[voulu]) ouvrir(voulu, true);
        } catch (e) { /* no URLSearchParams: the page opens as usual */ }
      }
      // What the other areas may ask the stage (docs/DESIGN-DIRECTION.md, "The bus"). Set before
      // "graph:ready", replaced at every reload of the graph: always the live objects.
      if (BUS) BUS.stage = {
        open: function(id, aim, diffId) { if (parId[id]) ouvrir(id, aim !== false, diffId); },
        close: fermerNote,
        node: function(id) { return parId[id] || null; },
        nodes: function() { return donnees.nodes; },
        themeOf: themeDe,
        themeName: function(id) { return NOM_THEME[id] || id; },
        themeColor: function(id) { return COULEUR[id] || COULEUR.other; },
        // "My groups" (public/phone.js): the groups with their figures; one alone (again: all); all of them.
        groups: groupes,
        only: function(id) { masques = masquesIsoles(masques, ORDRE_THEMES, id); appliquerMasques(); },
        showAll: function() { masques = {}; appliquerMasques(); },
        background: function() { return modeFond; },
        // Where a note is on the stage, in CSS px from the stage's top left corner (null when unknown).
        // `free` = the width of the stage a note's page leaves uncovered.
        screen: function(id) {
          var n = parId[id];
          if (!n || typeof n.x !== "number" || !graphe.graph2ScreenCoords) return null;
          var p = graphe.graph2ScreenCoords(n.x, n.y, n.z);
          return { x: p.x, y: p.y, free: (el.clientWidth || 0) - (decalage.vers ? decalage.vers * 2 : 0) };
        },
        // The same place, with whether one can see it: inside the stage and not under a note's page.
        locate: function(id) {
          var p = BUS.stage.screen(id);
          if (!p) return null;
          return { x: p.x, y: p.y, visible: p.x >= 0 && p.y >= 0 && p.x <= p.free && p.y <= (el.clientHeight || 0) };
        },
        // The keyboard put on the search field at rest (false on a phone: a field there raises the keys).
        restFocus: reposerFocus,
        // Opens the search: the command palette on a wide screen, the folded field on a phone.
        search: function() {
          if (!compact()) { ouvrirPalette(); return; }
          if (plierCherche && !plierCherche.isOpen()) plierCherche.open();
          else if (champCherche) champCherche.focus();
        },
        // Opens Settings; settings(false) closes them (and hands the focus back, as their own button does).
        settings: function(open) {
          // The drawer (public/hub.js) is Settings; the card below is what is left without it.
          var tiroir = BUS && BUS.hub;
          if (tiroir && typeof tiroir.open === "function") { if (open !== false) tiroir.open(); else tiroir.close(); return; }
          if (!panneauOptions) return;
          if (open !== false) { panneauOptions.open = true; return; }
          if (feuille) feuille.close(); else panneauOptions.open = false;
        },
        // The whole memory in view again.
        recenter: recentrer,
        reduced: !!reduit
      };
      // The controls now hold the saved view (set without DOM events): the Display tab re-reads them.
      emettre("stage:settings", {});
      emettre("graph:ready", { notes: g.nodes.length, links: g.links.length });
      try {
        document.dispatchEvent(new CustomEvent("memglow:pret"));
      } catch (e) {
        // Old browser without CustomEvent: cost.js/zones.js listen for it to refresh together,
        // but each also loads on its own, so nothing is actually lost here.
      }
    }).catch(function(e) {
      dire(T("error.loadFailed"));
      mgErrorBanner(banner, mgBannerKind(e), T, graphePret ? chargerGraphe : null);
    });
  }
  chargerGraphe();
  function compter() {
    var a = document.getElementById("mem-nb-notes"), b = document.getElementById("mem-nb-liens");
    var wa = document.getElementById("mem-mot-notes"), wb = document.getElementById("mem-mot-liens");
    // The two figures count up to their value (memglow.motion.countTo: set at once under reduced motion).
    var mo = BUS && BUS.motion && typeof BUS.motion.countTo === "function" ? BUS.motion : null;
    if (a) { if (mo) mo.countTo(a, donnees.nodes.length, appNum); else a.textContent = appNum(donnees.nodes.length); }
    if (b) { if (mo) mo.countTo(b, donnees.links.length, appNum); else b.textContent = appNum(donnees.links.length); }
    if (wa) wa.textContent = T("stats.notesWord", { n: donnees.nodes.length });
    if (wb) wb.textContent = T("stats.linksWord", { n: donnees.links.length });
    // The groups' counts must add up to the total: a note of a theme that is none of the groups is
    // said beside it — "406 notes · 867 links · 77 in no group". Nothing when there is none; the
    // index is not one of them (notesHorsGroupes).
    var hors = document.getElementById("mem-hors");
    if (hors) {
      var dehors = notesHorsGroupes(donnees.nodes.length, groupes(), donnees.nodes.filter(function(n) { return themeDe(n) === "index"; }).length);
      hors.textContent = dehors ? " · " + appNum(dehors) + " " + T("stats.outside") : "";
      hors.hidden = !dehors;
    }
  }
  function eclore(id) {
    var n = parId[id];
    if (!n) return;
    n.mtime = Date.now();
    var ancien = n.__mesh;
    graphe.nodeThreeObject(objetNoeud);
    if (reduit) return;
    setTimeout(function() {
      activer(id, 1.2);
      salve(id, 1);
    }, ancien ? 30 : 400);
  }
  function lire(id) {
    activer(id, 1);
    if (themeDe(parId[id]) === "index") return;
    salve(id, 1);
    setTimeout(function() {
      voisinsDe(id).forEach(function(v) {
        activer(v, 0.45, MAINTIEN_VOISIN);
      });
    }, dureeComete(vitesse));
  }
  function chercher(ids) {
    ids.forEach(function(id, i) {
      setTimeout(function() {
        activer(id, 0.85);
        salve(id, 0.8);
      }, i * 70);
    });
  }
  // Journal labels: formatJournalLine (top of file). Removed notes: their theme and title are kept,
  // so the "Note removed" line still shows its group.
  var retirees = {};
  var journalListe = document.getElementById("mem-journal");
  var lignesParDiff = {};
  var ecrituresRecentes = [];
  var FENETRE_LIEN = 15e3;
  function remplirLigne(li, ligne) {
    li.textContent = "";
    var heure = document.createElement("span");
    heure.className = "mem-journal__h";
    heure.textContent = appTime(ligne.t || Date.now());
    var dot = document.createElement("span");
    dot.className = ligne.cible ? "mem-dot mem-dot--cible-" + ligne.cible : "mem-dot mem-dot--" + (ligne.theme || "autre");
    // ACTION · GROUP · NOTE · MACHINE · CHANNEL · TOOL (formatJournalLine); the group is a small
    // tag tinted with its colour (.mem-grp--<theme>, generated with the theme colours). Machine and
    // channel are only present on activity sent by an updated hook/proxy — absent, they are simply
    // skipped (same backward compatibility as formatJournalLine itself). Everything in textContent.
    var f = ligne.format || formatJournalLine({}, NOM_THEME);
    var txt = document.createElement("span");
    txt.className = "mem-journal__txt";
    [f.action, f.group, f.note, f.machine, f.channel, f.source].forEach(function(m, i) {
      if (!m) return;
      if (i > 0) {
        var sep = document.createElement("span");
        sep.className = "mem-journal__sep";
        sep.textContent = " · ";
        txt.appendChild(sep);
      }
      var s = document.createElement("span");
      if (i === 1) s.className = "mem-journal__groupe mem-grp--" + f.theme;
      s.textContent = m;
      txt.appendChild(s);
    });
    txt.setAttribute("title", f.text);
    li.appendChild(heure);
    li.appendChild(dot);
    li.appendChild(txt);
    if (ligne.id && parId[ligne.id]) {
      li.tabIndex = 0;
      li.className = "mem-journal__cliquable";
      li.setAttribute("data-note", ligne.id);
    }
    if (ligne.diff) attacherDiff(li, ligne.diff);
  }
  function attacherDiff(li, diffId) {
    if (!avecCorps || !diffId || !li.getAttribute("data-note")) return;
    li.setAttribute("data-diff", diffId);
    li.classList.add("mem-journal__diff");
    if (!li.querySelector(".mem-journal__badge")) {
      var b = document.createElement("span");
      b.className = "mem-journal__badge";
      b.textContent = T("journal.diffBadge");
      li.appendChild(b);
    }
    lignesParDiff[diffId] = li;
  }
  function journal(ligne) {
    if (!journalListe) return null;
    var vide = journalListe.querySelector(".mem-journal__vide");
    if (vide) vide.remove();
    var li = document.createElement("li");
    remplirLigne(li, ligne);
    journalListe.insertBefore(li, journalListe.firstChild);
    while (journalListe.children.length > 14) journalListe.removeChild(journalListe.lastChild);
    return li;
  }
  function ouvrirDepuisLigne(li) {
    if (li && li.getAttribute("data-note")) ouvrir(li.getAttribute("data-note"), true, li.getAttribute("data-diff"));
  }
  if (journalListe) {
    journalListe.addEventListener("click", function(e) {
      ouvrirDepuisLigne(e.target.closest && e.target.closest("li[data-note]"));
    });
    journalListe.addEventListener("keydown", function(e) {
      if (e.key === "Enter") ouvrirDepuisLigne(e.target.closest && e.target.closest("li[data-note]"));
    });
  }
  function journalChangement(evt) {
    if (evt.diff && evt.type !== "removed") {
      var maintenant = Date.now();
      for (var k = ecrituresRecentes.length - 1; k >= 0; k--) {
        var r = ecrituresRecentes[k];
        if (r.id === evt.id && maintenant - r.t <= FENETRE_LIEN && r.li.isConnected) {
          attacherDiff(r.li, evt.diff);
          ecrituresRecentes.splice(k, 1);
          return;
        }
      }
    }
    // A removed note has no node in the event: its theme is the one we knew.
    var connu = evt.node || parId[evt.id] || retirees[evt.id];
    var theme = connu ? themeDe(connu) : "other";
    journal({
      id: evt.type === "removed" ? null : evt.id,
      theme: theme,
      diff: evt.diff,
      format: formatJournalLine({
        type: evt.type === "added" || evt.type === "removed" ? evt.type : "changed",
        theme: theme, label: connu && connu.label || evt.id, channel: "file"
      }, NOM_THEME)
    });
  }
  function historique(liste) {
    (liste || []).forEach(function(evt) {
      recevoirActivite(evt, true);
    });
  }
  function recevoirActivite(evt, sansAnimation) {
    var ids = (evt.ids || []).filter(function(id) {
      return parId[id];
    });
    if (!ids.length) return;
    if (!reduit && !sansAnimation) {
      if (evt.type === "read") ids.forEach(lire);
      else if (evt.type === "search") chercher(ids);
      else if (evt.type === "write") ids.forEach(eclore);
      if (suivi) suivi.viser(noeudsPour(ids));
    }
    var seule = ids.length === 1 && themeDe(parId[ids[0]]) !== "index" && CIBLE_COULEUR_ACTIVE[evt.type];
    if (seule && !sansAnimation) cibler(ids[0], evt.type);
    var premier = parId[ids[0]];
    var ligne = {
      id: ids[0],
      t: evt.t,
      theme: themeDe(premier),
      cible: seule ? evt.type : null,
      diff: evt.type === "write" ? evt.diff : null,
      format: formatJournalLine({
        type: evt.type, theme: themeDe(premier), label: premier.label, more: ids.length - 1,
        source: evt.source, machine: evt.machine, channel: evt.channel
      }, NOM_THEME)
    };
    emettre("activity", { type: evt.type, ids: ids, t: evt.t, source: evt.source || "", who: SOURCE_LABELS[evt.source] || "", machine: evt.machine || "", channel: evt.channel || "", theme: ligne.theme, label: premier.label, past: !!sansAnimation, diff: ligne.diff || null });
    var deja = ligne.diff && lignesParDiff[ligne.diff];
    if (deja && deja.isConnected) {
      remplirLigne(deja, ligne);
      return;
    }
    var li = journal(ligne);
    if (li && evt.type === "write" && !ligne.diff && !sansAnimation) {
      ecrituresRecentes.push({ id: ids[0], t: Date.now(), li });
      if (ecrituresRecentes.length > 20) ecrituresRecentes.shift();
    }
  }
  function appliquer(evt) {
    if (evt.type === "removed") {
      donnees.nodes = donnees.nodes.filter(function(n2) {
        return n2.id !== evt.id;
      });
      donnees.links = donnees.links.filter(function(l) {
        var s = typeof l.source === "object" ? l.source.id : l.source;
        var t = typeof l.target === "object" ? l.target.id : l.target;
        return s !== evt.id && t !== evt.id;
      });
      if (parId[evt.id]) retirees[evt.id] = { label: parId[evt.id].label, theme: parId[evt.id].theme };
      delete parId[evt.id];
    } else if (evt.node) {
      var n = parId[evt.id];
      if (n) {
        n.label = evt.node.label;
        n.description = evt.node.description;
        n.theme = evt.node.theme;
        n.subtheme = evt.node.subtheme;
        n.tokens = evt.node.tokens;
      } else {
        n = evt.node;
        parId[n.id] = n;
        donnees.nodes.push(n);
        // A new note is put near its sub-theme bubble (or its group's centre) rather than at the
        // centre of the scene, so the saved view is not shaken.
        var c = repliPosition(n);
        if (c && isFinite(c.x)) {
          var e = offsetFor(String(n.id), 3 * ecart);
          n.x = c.x + e.x; n.y = c.y + e.y; n.z = c.z + e.z;
        }
      }
      donnees.links = donnees.links.filter(function(l) {
        var s = typeof l.source === "object" ? l.source.id : l.source;
        return s !== evt.id;
      });
      (evt.links || []).forEach(function(l) {
        if (parId[l.target]) donnees.links.push({ source: l.source, target: l.target });
      });
    }
    recompterDegres(donnees);
    graphe.graphData(vue());
    compter();
    remplirListe();
    appliquerLueur();
    journalChangement(evt);
    emettre("change", { type: evt.type, id: evt.id, node: evt.type === "removed" ? null : parId[evt.id] || null });
    if (evt.type !== "removed") {
      eclore(evt.id);
      if (suivi && !reduit) setTimeout(function() {
        suivi.viser(noeudsPour([evt.id]));
      }, 450);
    }
  }
  function ecouter() {
    if (!window.EventSource) return;
    var src = new EventSource(el.getAttribute("data-flux"));
    src.addEventListener("change", function(m) {
      try {
        appliquer(JSON.parse(m.data));
      } catch (e) {
        // A malformed event is not actionable (nothing the viewer can retry): the stream itself
        // is fine, so it stays quiet and waits for the next one.
      }
      // A note changed on disk counts as a write (server counters): Memory cost refreshes too.
      try {
        document.dispatchEvent(new CustomEvent("memglow:changement"));
      } catch (e) {
        // Old browser without CustomEvent: cost.js polls on its own timer too, nothing lost.
      }
    });
    src.addEventListener("activity", function(m) {
      try {
        recevoirActivite(JSON.parse(m.data));
      } catch (e) {
        // Same as above: a bad activity event is skipped, not reported.
      }
      try {
        document.dispatchEvent(new CustomEvent("memglow:activite"));
      } catch (e) {
        // Old browser without CustomEvent: see above.
      }
    });
    src.onopen = function() { mgClearBanner(banner); emettre("stream", { open: true }); };
    // EventSource reconnects by itself while CONNECTING (a transient drop heals on its own, no
    // banner for that — it would just flicker on every hiccup). It only gives up and CLOSEs after a
    // non-retryable failure (the server refused the request outright, e.g. 401): that is the one
    // case worth a visible, actionable banner — reloading the page reopens the stream.
    src.onerror = function() {
      if (src.readyState === EventSource.CLOSED) mgErrorBanner(banner, "network", T);
      emettre("stream", { open: false, closed: src.readyState === EventSource.CLOSED });
    };
  }
  document.addEventListener("memglow:ouvrir", function(e) {
    if (e.detail && parId[e.detail]) ouvrir(e.detail, true);
  });
  // Language switched in Settings (or the saved one arrived from another device, see chargerVue
  // above): refresh what app.js itself renders from JS, not data-i18n (i18n.js already re-applies
  // every data-i18n element, incl. the legend). Already-written journal lines and the open panel
  // keep the words they were written with, like a log — only what is redrawn after this point uses
  // the new language.
  document.addEventListener("memglow:language", function() {
    NOM_THEME.index = T("theme.index");
    NOM_THEME.autre = T("theme.note");
    NOM_THEME.other = T("theme.other");
    compter();
  });
  window.__memglowDemo = {
    activite: recevoirActivite,
    noeuds: function() {
      return donnees.nodes;
    },
    relais: function() {
      return listeRelais;
    },
    // Where the camera is and what its owner is doing (checks made from outside the page).
    camera: function() {
      if (!camera || !controles || !controles.target) return null;
      var p = camera.position, c = controles.target;
      return { position: [p.x, p.y, p.z], target: [c.x, c.y, c.z], etat: suivi ? suivi.etat() : null, depart: vueDepart };
    }
  };
  var panneau = document.getElementById("mem-panneau");
  document.getElementById("mem-fermer").addEventListener("click", fermerNote);
  function ouvrir(id, viser, diffId) {
    var n = parId[id];
    // A note opens: the first-visit line has nothing left to say over a close view.
    if (retirerAstuce) retirerAstuce();
    montrerDiff(avecCorps ? diffId : null);
    if (n && viser && typeof n.x === "number") {
      // A hub is looked at from further away than a leaf (distanceVisee). The phone layout keeps
      // the one distance it always had.
      var d = compact() || !camera ? VISEE_DISTANCE : distanceVisee(rayonDe(n), Math.tan((camera.fov || 50) * Math.PI / 360));
      var r = Math.hypot(n.x, n.y, n.z) || 1, k = 1 + d / r;
      // The camera's owner remembers the view held before the first note opened; closing the note
      // flies back to it (fermerNote). This aim is the page's doing: it is never saved.
      if (suivi) suivi.aller({ x: n.x * k, y: n.y * k, z: n.z * k }, n, { retour: true });
      else graphe.cameraPosition({ x: n.x * k, y: n.y * k, z: n.z * k }, n, 0);
    }
    fetch(URL_NOTE + encodeURIComponent(id), { credentials: "same-origin" }).then(function(r2) {
      if (!r2.ok) { var e = new Error(String(r2.status)); e.mgStatus = r2.status; throw e; }
      mgClearBanner(banner);
      return r2.json();
    }).then(function(f) {
      remplir(f);
      // The threads that do not touch the open note step back (filNoteOuverte).
      noteOuverte = id;
      nappeSale = true;
      passeReduite(); // reduced motion: no loop to pick it up (threads, and the shade of the bubble now seen from close)
    }).catch(function(e) {
      retourNote = false;
      // A 404 here is expected and stays quiet on purpose — the note vanished between the click
      // and the fetch (removed or archived by something else); the graph's own "removed" event
      // drops it on its next SSE message. A confirmed auth failure is the one case that still
      // deserves a visible banner — it would also block every other request.
      if (mgBannerKind(e) === "auth") mgErrorBanner(banner, "auth", T);
      // ...and the person who tapped a note is told so where they look: the note's sheet opens on
      // its name with the reason (the connection, or a note that is gone) and a way to try again.
      // Before, a tap on a note with the server away did nothing at all.
      // (Guarded: this is the path taken when things already go wrong; it must never add an error.)
      // Not over the same note already open and readable (a refresh that failed): its text stays.
      if (n && panneau && !(noteOuverte === id && !panneau.hidden)) { try { remplir(noteEchouee(n, e)); noteOuverte = null; nappeSale = true; } catch (err) { /* the sheet stays as it was */ } }
      // Nothing opened: the camera does not stay aimed at a note that is not shown.
      if (suivi && (!panneau || panneau.hidden)) suivi.rentrer();
    });
  }
  // The notes read one after the other in the open sheet (phone), and the back button's step.
  var filNotes = [], retourNote = false;
  function reculerNote() {
    filNotes.pop();
    var id = filNotes[filNotes.length - 1];
    if (id && parId[id]) { retourNote = true; ouvrir(id, true); }
    else fermerNote();
  }
  var URL_DIFF = el.getAttribute("data-diff");
  var diffDemande = null;
  function montrerDiff(diffId) {
    var zone = document.getElementById("mem-p-diff");
    if (!zone) return;
    diffDemande = diffId || null;
    zone.hidden = true;
    if (!diffId || !URL_DIFF) return;
    fetch(URL_DIFF + encodeURIComponent(diffId), { credentials: "same-origin" }).then(function(r) {
      if (!r.ok) { var e = new Error(String(r.status)); e.mgStatus = r.status; throw e; }
      mgClearBanner(banner);
      return r.json();
    }).then(function(d) {
      if (diffDemande !== diffId) return;
      document.getElementById("mem-p-diff-meta").textContent = "+" + appNum(d.plus) + " / −" + appNum(d.moins) + " " + T("diff.lineWord", { n: d.plus + d.moins }) + " · " + appDateTime(d.t);
      var ol = document.getElementById("mem-p-diff-lignes");
      ol.textContent = "";
      d.lignes.forEach(function(l) {
        var li = document.createElement("li");
        li.className = "mem-diff__l mem-diff__l--" + ({ "+": "plus", "-": "moins", "@": "sep" }[l[0]] || "ctx");
        li.textContent = (l[0] === "@" ? "" : l[0] === " " ? "  " : l[0] + " ") + l[1];
        ol.appendChild(li);
      });
      zone.hidden = false;
    }).catch(function(e) {
      var auth = mgBannerKind(e) === "auth";
      if (auth) mgErrorBanner(banner, "auth", T);
      if (diffDemande !== diffId) return;
      // "Change not found" is wrong and misleading for an auth failure (the banner already says
      // what happened): leave the panel's own line blank rather than a confusing message.
      document.getElementById("mem-p-diff-meta").textContent = auth ? "" : T("diff.notFound");
      document.getElementById("mem-p-diff-lignes").textContent = "";
      zone.hidden = false;
    });
  }
  function remplir(f) {
    document.getElementById("mem-p-dossier").textContent = NOM_THEME[themeDe(f)] || T("theme.note");
    document.getElementById("mem-p-titre").textContent = f.label;
    document.getElementById("mem-p-desc").textContent = f.description || "";
    var jours = f.failed ? 0 : Math.floor((Date.now() - f.mtime) / 864e5);
    var quand = jours < 1 ? T("common.today") : jours === 1 ? T("common.yesterday") : T("common.daysAgo", { n: jours });
    var nJetons = Math.round(f.tokens);
    var jetons = typeof f.tokens === "number" ? T("panel.tokens", { n: nJetons, show: appNum(nJetons) }) + " · " : "";
    document.getElementById("mem-p-meta").textContent = f.failed ? T(f.failed === "gone" ? "note.gone" : "note.loadFailed") : T("panel.written", { when: quand }) + " · " + jetons +
      T("panel.outgoingLinks", { n: f.outgoing.length }) + ", " + T("panel.incoming", { n: f.incoming.length });
    var zone = document.getElementById("mem-p-liens");
    zone.textContent = "";
    var voisins = f.outgoing.concat(f.incoming.filter(function(x) {
      return f.outgoing.indexOf(x) < 0;
    }));
    var puce = function(id) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "mem-lien";
      b.textContent = parId[id] && parId[id].label || id;
      b.addEventListener("click", function() {
        ouvrir(id, true);
      });
      zone.appendChild(b);
      return b;
    };
    var pli = liensMontres(voisins.length, false);
    voisins.slice(0, pli.montres).forEach(puce);
    if (pli.reste) {
      // "+ n more.": the rest of the linked notes, in place; the focus goes to the first of them.
      var plus = document.createElement("button");
      plus.type = "button";
      plus.className = "mem-lien mem-lien--plus";
      plus.textContent = T("cost.moreCount", { n: pli.reste });
      plus.addEventListener("click", function() {
        plus.remove();
        var premiers = voisins.slice(pli.montres).map(puce);
        if (premiers[0] && premiers[0].focus) premiers[0].focus();
      });
      zone.appendChild(plus);
    }
    var corps = document.getElementById("mem-p-corps");
    if (avecCorps && typeof f.body === "string") {
      // Titles, quotes and code blocks get their weight (lignesNote); every run is a text node or a
      // span holding one — the note is never parsed as HTML.
      corps.textContent = "";
      lignesNote(f.body).forEach(function(run) {
        if (run.t === "text") { corps.appendChild(document.createTextNode(run.s)); return; }
        var sp = document.createElement("span");
        sp.className = "mem-corps__" + (run.t === "quote" || run.t === "code" ? run.t : "h mem-corps__" + run.t);
        sp.textContent = run.s;
        corps.appendChild(sp);
      });
      corps.hidden = false;
    } else {
      corps.textContent = "";
      corps.hidden = true;
    }
    var dejaOuvert = !panneau.hidden;
    panneau.hidden = false;
    panneau.scrollTop = 0;
    // Phone: the back button walks the notes as they were read (one history entry per link
    // followed), then closes the sheet. On a computer public/note.js does the same with the address.
    if (retour) {
      var haut = filNotes[filNotes.length - 1];
      if (!dejaOuvert || !filNotes.length) { filNotes = [f.id]; retour.opened("note", fermerNote); }
      else if (haut !== f.id && !retourNote) {
        // The sheet's own back arrow (the note read just before): its entry is used up. Else a link: one more.
        if (filNotes[filNotes.length - 2] === f.id) { filNotes.pop(); retour.unstep("note"); }
        else {
          var pas = retour.step("note", reculerNote);
          if (pas === "push") filNotes.push(f.id);
          else filNotes[filNotes.length - 1] = f.id;
        }
      }
      retourNote = false;
    }
    // The reading experience belongs to public/note.js: it gets the note as the server sent it.
    emettre("note:open", { note: f, theme: themeDe(f), themeName: NOM_THEME[themeDe(f)] || "", showBody: !!avecCorps && !f.failed, failed: f.failed || "" });
    // After the note area has dressed the page (it may change its width): the scene makes room.
    viserDecalage();
  }
  } // end of demarrer()
})();
