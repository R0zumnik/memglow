"use strict";
// The camera's one owner (creerSuiviCamera in public/app.js) and its pure helpers, under a fake
// clock: an event is shown and the view comes home exactly; a burst is one subject; a gesture
// always wins; an open note, a hidden page and reduced motion keep the camera still.
const test = require("node:test");
const assert = require("node:assert");
const M = require("../public/app.js");

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const HOME = { pos: { x: 0, y: 0, z: 1200 }, cible: { x: 0, y: 0, z: 0 } };

/** A scene with a fake clock and a camera that is a plain object. */
function scene(opts) {
  opts = opts || {};
  const s = {
    t: 0, hidden: false, writes: 0, poses: [], jumps: 0, rotation: true,
    cam: { pos: Object.assign({}, HOME.pos), cible: Object.assign({}, HOME.cible) },
  };
  s.suivi = M.creerSuiviCamera({
    reduit: !!opts.reduit,
    maintenant: () => s.t,
    fov: () => 50,
    aspect: () => 1.6,
    lireCamera: () => s.cam,
    ecrireCamera: (p, c) => { s.writes++; s.cam = { pos: { x: p.x, y: p.y, z: p.z }, cible: { x: c.x, y: c.y, z: c.z } }; },
    ensemble: () => ({ distance: 1200 }),
    proche: opts.proche,
    cachee: () => s.hidden,
    pose: (r) => s.poses.push(r),
    saut: () => { s.jumps++; },
    pauseRotation: () => { s.rotation = false; },
    reprendreRotation: () => { s.rotation = true; },
  });
  /** Runs the clock for ms, one frame every `step` ms. */
  s.run = (ms, step) => {
    step = step || 16;
    for (let done = 0; done < ms; done += step) { s.t += step; s.suivi.tic(step); }
  };
  s.atHome = () => dist(s.cam.pos, HOME.pos) === 0 && dist(s.cam.cible, HOME.cible) === 0;
  return s;
}
const note = (x, y, z, id) => ({ id: id || "n" + x + "_" + y, x, y, z: z || 0 });

test("one write: the camera goes to the note, holds, then returns to exactly the view held before", () => {
  const s = scene(), n = note(300, 120, -40);
  assert.strictEqual(s.suivi.viser({ notes: [n], proches: [note(320, 130, -40)] }), true);
  assert.strictEqual(s.suivi.etat().mode, "suivi");
  assert.strictEqual(s.rotation, false, "the view does not turn while the page holds the camera");
  s.run(1500);
  assert.ok(dist(s.cam.cible, n) < 5, "after 1.5 s the note is in the middle (" + dist(s.cam.cible, n).toFixed(2) + ")");
  const d = dist(s.cam.pos, s.cam.cible);
  assert.ok(d >= M.SUIVI_PLANCHER - 5 && d <= 1200 * M.SUIVI_PART + 5, "close, not a close-up: " + d.toFixed(0));
  // Same direction as before: the camera slid and came closer, it did not swing round.
  assert.ok(Math.abs(s.cam.pos.x - s.cam.cible.x) < 2 && Math.abs(s.cam.pos.y - s.cam.cible.y) < 2 && s.cam.pos.z > s.cam.cible.z);
  s.run(2500);
  assert.strictEqual(s.suivi.etat().mode, "suivi", "still held 4 s after the event");
  assert.ok(dist(s.cam.cible, n) < 0.5);
  s.run(4000);
  assert.strictEqual(s.suivi.etat().mode, "repos", "8 s after the event the camera is home");
  assert.ok(s.atHome(), "exactly the view held before, not near it: " + JSON.stringify(s.cam));
  assert.strictEqual(s.suivi.etat().maison, false);
  s.run(100);
  assert.strictEqual(s.rotation, true, "the rotation resumes once home");
});

test("the camera is still once it has landed", () => {
  const s = scene();
  s.suivi.viser([note(200, 0)]);
  s.run(9000);
  const w = s.writes;
  s.run(3000);
  assert.strictEqual(s.writes, w, "no write at rest");
});

test("a burst of writes is one subject: the frame holds them all and never hops from note to note", () => {
  const s = scene(), ns = [note(300, 0), note(380, 60), note(340, -80), note(420, 20), note(310, 90)];
  let worst = 0, last = null, dMin = Infinity;
  const step = () => {
    s.t += 16; s.suivi.tic(16);
    if (last) worst = Math.max(worst, dist(s.cam.cible, last));
    last = { x: s.cam.cible.x, y: s.cam.cible.y, z: s.cam.cible.z };
    dMin = Math.min(dMin, dist(s.cam.pos, s.cam.cible));
  };
  ns.forEach((n) => { s.suivi.viser({ notes: [n], proches: [] }); for (let i = 0; i < 19; i++) step(); }); // one write every 300 ms
  for (let i = 0; i < 150; i++) step();
  assert.strictEqual(s.suivi.etat().points, 5, "the five notes are framed together");
  const box = s.suivi._cadre(ns, 1.35, 28);
  assert.ok(dist(s.cam.cible, box.centre) < 2, "aimed at the middle of the burst");
  assert.ok(Math.abs(dist(s.cam.pos, s.cam.cible) - box.distance) < 3, "at the distance that shows them all");
  assert.ok(worst < 14, "the aim never jumps: at most " + worst.toFixed(1) + " units in a frame");
  // The return is counted from the LAST write (2.7 s ago here), and ends at home.
  s.run(1200);
  assert.strictEqual(s.suivi.etat().mode, "suivi");
  s.run(6000);
  assert.ok(s.atHome());
});

test("notes written seconds apart: the earlier ones leave the frame, home stays the first view", () => {
  const s = scene(), a = note(-400, 0), b = note(400, 0);
  s.suivi.viser([a]);
  s.run(3000);
  s.suivi.viser([b]);
  assert.strictEqual(s.suivi.etat().points, 2, "3 s apart: both in the frame");
  s.run(4000);
  const c = note(0, 300);
  s.suivi.viser([c]);
  assert.strictEqual(s.suivi.etat().points, 2, "the first one is 7 s old: out of the frame");
  s.run(12000);
  assert.ok(s.atHome(), "home is the view from before the first event");
});

test("an event during the flight home turns the camera round, and home is still the first view", () => {
  const s = scene();
  s.suivi.viser([note(300, 0)]);
  s.run(5000);
  assert.strictEqual(s.suivi.etat().mode, "retour");
  const n2 = note(-300, 50);
  assert.strictEqual(s.suivi.viser([n2]), true);
  s.run(2000);
  assert.ok(dist(s.cam.cible, n2) < 3);
  s.run(7000);
  assert.ok(s.atHome());
});

test("a gesture during the move stops it at once, and the page does not take the camera back", () => {
  const s = scene();
  s.suivi.viser([note(300, 0)]);
  s.run(400);
  const w = s.writes;
  s.suivi.interaction(true); // press
  s.cam = { pos: { x: 50, y: 20, z: 900 }, cible: { x: 10, y: 0, z: 0 } }; // the person drags the scene
  const theirs = JSON.stringify(s.cam);
  s.run(3000);
  assert.strictEqual(s.writes, w, "not one write while the scene is held");
  assert.strictEqual(s.suivi.viser([note(-200, 0)]), false, "an event while the scene is held is not followed");
  s.suivi.relache();
  s.run(3000);
  assert.strictEqual(JSON.stringify(s.cam), theirs, "the view under the hand is theirs: nothing to go back to");
  assert.strictEqual(s.suivi.viser([note(-200, 0)]), false, "nor in the seconds after they let go");
  s.run(4000);
  assert.strictEqual(s.suivi.viser([note(-200, 0)]), true, "6 s later the follow is back");
  s.run(9000);
  assert.strictEqual(JSON.stringify(s.cam), theirs, "and it returns to the view THEY set");
});

test("a wheel turn (no press) is a gesture too", () => {
  const s = scene();
  s.suivi.viser([note(300, 0)]);
  s.run(600);
  s.suivi.interaction();
  const where = JSON.stringify(s.cam);
  s.run(8000);
  assert.strictEqual(JSON.stringify(s.cam), where);
  assert.strictEqual(s.suivi.etat().mode, "repos");
});

test("a plain click during the move (nothing dragged): the view comes home instead of staying half-way", () => {
  const s = scene();
  s.suivi.viser([note(300, 0)]);
  s.run(500);
  s.suivi.interaction(true);
  s.run(120);
  s.suivi.relache();
  assert.strictEqual(s.suivi.etat().mode, "retour");
  s.run(4000);
  assert.ok(s.atHome());
});

test("a note opened during the move: the note takes the camera, and closing it returns to the view from before the event", () => {
  const s = scene();
  s.suivi.viser([note(300, 0)]);
  s.run(700);
  assert.ok(!s.atHome());
  // The click on a bubble: press, release, then the note opens.
  s.suivi.interaction(true);
  s.suivi.relache();
  const aim = { pos: { x: -500, y: 0, z: 90 }, cible: { x: -410, y: 0, z: 0 } };
  s.suivi.aller(aim.pos, aim.cible, { retour: true });
  assert.strictEqual(s.suivi.etat().mode, "note");
  s.run(4000);
  assert.ok(dist(s.cam.pos, aim.pos) === 0 && dist(s.cam.cible, aim.cible) === 0, "landed on the note, exactly");
  assert.strictEqual(s.suivi.viser([note(100, 100)]), false, "no event moves the camera while a note is read");
  s.run(20000);
  assert.ok(dist(s.cam.pos, aim.pos) === 0, "held as long as the note is open");
  // A link to another note, then close.
  s.suivi.aller({ x: 0, y: 600, z: 90 }, { x: 0, y: 510, z: 0 }, { retour: true });
  s.run(3000);
  assert.strictEqual(s.suivi.rentrer(), true);
  s.run(4000);
  assert.ok(s.atHome(), "home = the view before the page moved anything");
  assert.deepStrictEqual(s.poses, [], "none of this is a view to remember");
});

test("the person moves the scene while a note is open: closing the note leaves their view alone", () => {
  const s = scene();
  s.suivi.aller({ x: 300, y: 0, z: 90 }, { x: 300, y: 0, z: 0 }, { retour: true });
  s.run(3000);
  s.suivi.interaction(true);
  s.cam = { pos: { x: 100, y: 100, z: 500 }, cible: { x: 100, y: 0, z: 0 } };
  s.suivi.relache();
  const theirs = JSON.stringify(s.cam);
  s.run(8000);
  assert.strictEqual(s.suivi.viser([note(0, 0)]), false, "still reading");
  assert.strictEqual(s.suivi.rentrer(), false);
  s.run(3000);
  assert.strictEqual(JSON.stringify(s.cam), theirs);
  assert.strictEqual(s.suivi.viser([note(0, 0)]), true, "note closed: events are followed again");
});

test("a view the person asked for (the whole memory) is reported when reached, and only then", () => {
  const s = scene();
  s.suivi.aller({ x: 0, y: 0, z: 1500 }, { x: 10, y: 0, z: 0 }, { raison: "ensemble" });
  assert.strictEqual(s.suivi.viser([note(300, 0)]), false, "an event does not hijack it");
  s.run(500);
  assert.deepStrictEqual(s.poses, []);
  s.run(3500);
  assert.deepStrictEqual(s.poses, ["ensemble"]);
  assert.deepStrictEqual(s.cam, { pos: { x: 0, y: 0, z: 1500 }, cible: { x: 10, y: 0, z: 0 } });
  assert.strictEqual(s.suivi.etat().mode, "repos");
});

test("the page's own framing never takes the camera from an event: it only replaces the view to go back to", () => {
  const s = scene();
  s.suivi.viser([note(300, 0)]);
  s.run(1000);
  assert.strictEqual(s.suivi.ensemble({ x: 0, y: 0, z: 1400 }, { x: 0, y: 20, z: 0 }), false);
  assert.strictEqual(s.suivi.etat().mode, "suivi");
  s.run(8000);
  assert.deepStrictEqual(s.cam, { pos: { x: 0, y: 0, z: 1400 }, cible: { x: 0, y: 20, z: 0 } });
});

test("hidden tab: an event moves nothing; a tab hidden during a move comes back on the view held before", () => {
  const s = scene();
  s.hidden = true;
  assert.strictEqual(s.suivi.viser([note(300, 0)]), false);
  s.run(2000);
  assert.strictEqual(s.writes, 0);
  s.hidden = false;
  s.suivi.viser([note(300, 0)]);
  s.run(800);
  s.hidden = true;
  s.suivi.visibilite(true);
  assert.ok(s.atHome(), "home at once: nobody watches a flight");
  assert.strictEqual(s.suivi.etat().mode, "repos");
  // A note being opened when the tab goes away: the aim lands, the note keeps the camera.
  s.hidden = false;
  s.suivi.aller({ x: 300, y: 0, z: 90 }, { x: 300, y: 0, z: 0 }, { retour: true });
  s.run(200);
  s.suivi.visibilite(true);
  assert.deepStrictEqual(s.cam.pos, { x: 300, y: 0, z: 90 });
  assert.strictEqual(s.suivi.etat().mode, "note");
  s.suivi.rentrer();
  s.run(4000);
  assert.ok(s.atHome());
});

test("frames that did not come (throttled tab, slow machine): no slow motion, the timing holds", () => {
  const slow = scene(), n = note(300, 100);
  slow.suivi.viser([n]);
  slow.run(2000, 500); // two frames a second
  assert.ok(dist(slow.cam.cible, n) < 3, "arrived in 2 s at 2 fps: " + dist(slow.cam.cible, n).toFixed(2));
  slow.run(7000, 500);
  assert.ok(slow.atHome());
  const gone = scene();
  gone.suivi.viser([n]);
  gone.run(1000);
  gone.t += 60000; gone.suivi.tic(60000); // a minute without a frame
  assert.ok(gone.atHome(), "one frame after a long gap: home, not a flight nobody asked for");
});

test("reduced motion: an event never moves the camera; a note opened and closed is set at once", () => {
  const s = scene({ reduit: true });
  assert.strictEqual(s.suivi.viser([note(300, 0)]), false);
  s.run(1000);
  assert.strictEqual(s.writes, 0);
  s.suivi.aller({ x: 300, y: 0, z: 90 }, { x: 300, y: 0, z: 0 }, { retour: true });
  assert.deepStrictEqual(s.cam, { pos: { x: 300, y: 0, z: 90 }, cible: { x: 300, y: 0, z: 0 } }, "no flight");
  assert.strictEqual(s.writes, 1);
  s.suivi.rentrer();
  assert.ok(s.atHome());
  assert.strictEqual(s.writes, 2);
  assert.strictEqual(s.jumps, 2, "the still picture is redrawn each time");
  s.suivi.aller({ x: 0, y: 0, z: 1500 }, { x: 0, y: 0, z: 0 }, { raison: "ensemble" });
  assert.deepStrictEqual(s.poses, ["ensemble"]);
});

test("follow switched off: nothing moves; switched off during an event, the view comes home", () => {
  const s = scene();
  s.suivi.activer(false);
  assert.strictEqual(s.suivi.viser([note(300, 0)]), false);
  s.suivi.activer(true);
  s.suivi.viser([note(300, 0)]);
  s.run(1500);
  s.suivi.activer(false);
  s.run(3000);
  assert.ok(s.atHome());
});

test("already closer than the follow would go: the camera slides to the note without backing away", () => {
  const s = scene();
  s.cam = { pos: { x: 0, y: 0, z: 100 }, cible: { x: 0, y: 0, z: 0 } };
  const n = note(60, 10);
  s.suivi.viser({ notes: [n], proches: [note(200, 0)] });
  s.run(2500);
  assert.ok(dist(s.cam.cible, n) < 1);
  assert.ok(Math.abs(dist(s.cam.pos, s.cam.cible) - 100) < 1, "same distance as before");
});

test("the notes followed: the written note, its nearest linked notes of the same group; nothing off the scene", () => {
  const notes = {
    a: { id: "a", x: 0, y: 0, z: 0, theme: "home" },
    near: { id: "near", x: 20, y: 0, z: 0, theme: "home" },
    far: { id: "far", x: 90, y: 0, z: 0, theme: "home" },
    hub: { id: "hub", x: 10, y: 0, z: 0, theme: "index" },
    other: { id: "other", x: 5, y: 0, z: 0, theme: "work" },
    hidden: { id: "hidden", x: 300, y: 0, z: 0, theme: "archive" },
    fresh: { id: "fresh", theme: "home" }, // just created: no place on the scene yet
  };
  const hiddenGroups = { archive: true };
  const o = {
    note: (id) => notes[id],
    visible: (n) => !hiddenGroups[n.theme],
    voisins: () => ["far", "hub", "other", "near", "hidden", "fresh", "gone"],
    groupe: (n) => n.theme,
  };
  const one = M.noeudsSuivis(["a"], o);
  assert.deepStrictEqual(one.notes.map((n) => n.id), ["a"]);
  assert.deepStrictEqual(one.proches.map((n) => n.id), ["near", "far"], "same group only, nearest first: not the index, not another group");
  assert.deepStrictEqual(M.noeudsSuivis(["hidden"], o), { notes: [], proches: [] }, "a note of a hidden group");
  assert.deepStrictEqual(M.noeudsSuivis(["fresh"], o).notes, [], "a note with no position yet");
  assert.deepStrictEqual(M.noeudsSuivis(["gone"], o).notes, [], "an unknown note");
  const many = M.noeudsSuivis(["a", "far", "hidden", "a"], o);
  assert.deepStrictEqual(many.notes.map((n) => n.id), ["a", "far"]);
  assert.deepStrictEqual(many.proches, [], "several notes: their box is the subject");
  // And the camera does not move for nothing.
  const s = scene();
  assert.strictEqual(s.suivi.viser(M.noeudsSuivis(["hidden"], o)), false);
  assert.strictEqual(s.suivi.etat().mode, "repos");
  s.run(1000);
  assert.strictEqual(s.writes, 0);
});

test("framing one note: centred on it, fitted to its nearest notes, between the floor and a third of the whole view", () => {
  const tan = Math.tan(25 * Math.PI / 180), n = { x: 10, y: 20, z: 30 };
  const alone = M.cadreNote(n, [], tan, 1200);
  assert.deepStrictEqual(alone.centre, n);
  assert.strictEqual(alone.distance, M.SUIVI_PLANCHER, "a note alone: the floor, not a close-up");
  const mid = M.cadreNote(n, [{ x: 80, y: 20, z: 30 }], tan, 1200);
  assert.ok(mid.distance > M.SUIVI_PLANCHER && mid.distance < 400, "fitted: " + mid.distance);
  assert.deepStrictEqual(mid.centre, n, "centred on the note, not on the middle of the group");
  const wide = M.cadreNote(n, [{ x: 900, y: 0, z: 0 }], tan, 1200);
  assert.strictEqual(wide.distance, 400, "never further than a third of the whole view");
  assert.strictEqual(M.cadreNote(n, [{ x: 900, y: 0, z: 0 }], tan, 300).distance, M.SUIVI_PLANCHER, "a small memory: the floor wins");
  assert.strictEqual(M.cadreNote({ x: NaN, y: 0, z: 0 }, [], tan, 1200), null);
});

test("a close-up is never a start view", () => {
  const whole = M.cadrage([{ x: -500, y: 0, z: 0 }, { x: 500, y: 0, z: 0 }, { x: 0, y: 500, z: 0 }, { x: 0, y: -500, z: 0 }], 50, 1.6);
  assert.strictEqual(M.vueProche({ position: [0, 0, whole.distance], target: [0, 0, 0] }, whole), false, "the whole view");
  assert.strictEqual(M.vueProche({ position: [0, 0, whole.distance * 0.7], target: [0, 0, 0] }, whole), false, "a view zoomed by hand on half the memory");
  assert.strictEqual(M.vueProche({ position: [590, 0, 0], target: [500, 0, 0] }, whole), true, "90 units from a note at the rim");
  assert.strictEqual(M.vueProche({ position: [100, 50, 0], target: [0, 0, 0] }, whole), true, "inside the graph");
  assert.strictEqual(M.vueProche({ pos: { x: 100, y: 50, z: 0 } }, whole), true, "the other spelling of a camera");
  assert.strictEqual(M.vueProche({ position: [100, 50, 0] }, null), false, "no notes placed: nothing is thrown away on a doubt");
  assert.strictEqual(M.vueProche({ position: [1, "x", 0] }, whole), false);
  assert.strictEqual(M.vueProche(null, whole), false);
});

// A gesture that breaks a move of the page leaves the person in a close-up they did not choose.
const CLOSE = (v) => dist(v.pos, { x: 0, y: 0, z: 0 }) < 600;

test("a drag during the follow: left in the close-up, but home stays the view from before the flight", () => {
  const s = scene({ proche: CLOSE });
  s.suivi.viser([note(300, 0)]);
  s.run(1500);
  s.suivi.interaction(true);
  s.cam = { pos: { x: 280, y: 30, z: 260 }, cible: { x: 290, y: 10, z: 0 } }; // dragged a little, still close
  const stranded = JSON.stringify(s.cam);
  s.suivi.relache();
  s.run(9000);
  assert.strictEqual(JSON.stringify(s.cam), stranded, "the page does not take the camera from them");
  assert.deepStrictEqual(s.suivi.domicile(), HOME, "the view to go back to is the one from before the flight");
  assert.strictEqual(s.suivi.viser([note(-200, 0)]), true);
  s.run(9000);
  assert.strictEqual(s.suivi.etat().mode, "repos");
  assert.ok(s.atHome(), "the next event ends on the view from before the first flight: " + JSON.stringify(s.cam));
  assert.strictEqual(s.suivi.domicile(), null, "home reached: nothing kept any more");
});

test("a wheel turn during the follow keeps the view from before the flight too", () => {
  const s = scene({ proche: CLOSE });
  s.suivi.viser([note(300, 0)]);
  s.run(1500);
  s.suivi.interaction();
  assert.deepStrictEqual(s.suivi.domicile(), HOME);
});

test("the person really navigated (a view of their own that is not a close-up): that view is home", () => {
  const s = scene({ proche: CLOSE });
  s.suivi.viser([note(300, 0)]);
  s.run(1500);
  s.suivi.interaction(true);
  s.cam = { pos: { x: 200, y: 100, z: 1000 }, cible: { x: 50, y: 0, z: 0 } };
  const theirs = JSON.stringify(s.cam);
  s.suivi.relache();
  assert.strictEqual(s.suivi.domicile(), null);
  s.run(7000);
  assert.strictEqual(s.suivi.viser([note(-200, 0)]), true);
  s.run(9000);
  assert.strictEqual(JSON.stringify(s.cam), theirs);
  // Left in a close-up first, then zoomed out by hand: same thing.
  const s2 = scene({ proche: CLOSE });
  s2.suivi.viser([note(300, 0)]);
  s2.run(1500);
  s2.suivi.interaction(true);
  s2.cam = { pos: { x: 280, y: 30, z: 260 }, cible: { x: 290, y: 10, z: 0 } };
  s2.suivi.relache();
  assert.ok(s2.suivi.domicile());
  s2.suivi.interaction();
  s2.cam = { pos: { x: 280, y: 30, z: 900 }, cible: { x: 290, y: 10, z: 0 } };
  assert.strictEqual(s2.suivi.domicile(), null);
  s2.cam = { pos: { x: 280, y: 30, z: 260 }, cible: { x: 290, y: 10, z: 0 } };
  assert.strictEqual(s2.suivi.domicile(), null, "and it does not come back when they zoom in again");
});

test("a move the person asks for, or a close-up they made themselves at rest, keeps nothing aside", () => {
  const s = scene({ proche: CLOSE });
  s.suivi.viser([note(300, 0)]);
  s.run(1500);
  s.suivi.interaction(true);
  s.cam = { pos: { x: 280, y: 30, z: 260 }, cible: { x: 290, y: 10, z: 0 } };
  s.suivi.relache();
  s.suivi.aller({ x: 0, y: 0, z: 1500 }, { x: 0, y: 0, z: 0 }, { raison: "ensemble" });
  assert.strictEqual(s.suivi.domicile(), null);
  const r = scene({ proche: CLOSE });
  r.suivi.interaction(true);
  r.cam = { pos: { x: 100, y: 0, z: 300 }, cible: { x: 100, y: 0, z: 0 } };
  r.suivi.relache();
  assert.strictEqual(r.suivi.domicile(), null, "their own close-up is theirs");
  // A note opened from the close-up they were left in, then closed: back in that close-up, and
  // the view from before the flight is still the one "Recenter" goes to.
  const n = scene({ proche: CLOSE });
  n.suivi.viser([note(300, 0)]);
  n.run(1500);
  n.suivi.interaction(true);
  n.cam = { pos: { x: 280, y: 30, z: 260 }, cible: { x: 290, y: 10, z: 0 } };
  const stranded = JSON.stringify(n.cam);
  n.suivi.relache();
  n.run(7000);
  n.suivi.aller({ x: 300, y: 0, z: 120 }, { x: 300, y: 0, z: 0 }, { retour: true });
  n.run(3000);
  n.suivi.rentrer();
  n.run(4000);
  assert.strictEqual(JSON.stringify(n.cam), stranded);
  assert.deepStrictEqual(n.suivi.domicile(), HOME);
});

test("\"Recenter\" on the scene: only at rest in a close-up, back to the view kept aside when there is one", () => {
  const fs = require("fs"), path = require("path");
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "app.css"), "utf8");
  assert.match(js, /boutonRetour\.className = "mem-recentre";\s+boutonRetour\.hidden = true;/, "hidden until the view is a close-up");
  assert.match(js, /e\.mode === "repos" && !e\.enGeste && !e\.lecture && \(!panneau \|\| panneau\.hidden\) && vueProche\(/, "never during a move of the page, a gesture or an open note");
  assert.match(js, /var d = suivi && suivi\.domicile\(\);\s+if \(d\) volCamera\(d\.pos, d\.cible, \{ raison: "ensemble", direct: reduit \}\);\s+else cadrer\(reduit \? 0 : 900, true\);/);
  assert.match(js, /T\("settings\.recenter"\)/, "the word Settings already uses, in the eight languages");
  assert.ok(js.includes("    finGeste();\n    noterVueDepart();\n    majRetour();"), "shown as soon as a gesture ends, loop or no loop (reduced motion)");
  assert.match(css, /\.mem-recentre\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.mem-recentre \{ bottom: auto; top: 68px;[^}]*min-height: 44px;/, "a full tap target on the phone layout");
});
