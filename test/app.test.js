"use strict";
// Pure pieces of public/app.js (no DOM, no WebGL): signal speed, link level, minimum on-screen
// size, bubble size, backgrounds, name fading, spacing vs gravity, saved hidden themes.
const test = require("node:test");
const assert = require("node:assert");
const M = require("../public/app.js");

const close = (a, b, e = 1e-6) => Math.abs(a - b) < e;

test("signal speed: 1.8 s per link by default, bounded, ambient flow 2.4× slower", () => {
  assert.strictEqual(M.dureeComete(1), 1800);
  assert.strictEqual(M.dureeComete(), 1800);
  assert.strictEqual(M.dureeComete(2), 900);
  assert.strictEqual(M.dureeComete(0.5), 3600);
  assert.strictEqual(M.dureeComete(10), 900, "max ×2");
  assert.strictEqual(M.dureeComete(0.01), 6000, "min ×0.3");
  assert.strictEqual(M.dureeComete("x"), 1800);
  assert.strictEqual(M.dureeComete(1, true), 4320);
});

test("links: dark while a comet flies, then a fading trace", () => {
  assert.strictEqual(M.niveauLien({ propre: 1, actA: 1.2, actB: 1, enVol: true }), 0);
  assert.ok(close(M.niveauLien({ actA: 1 }), 0.3));
  assert.ok(close(M.niveauLien({ actA: 1, relais: true }), 0.45));
  assert.ok(close(M.niveauLien({ propre: 0.9, actA: 1 }), 0.9), "clicked note: clearly lit");
  assert.strictEqual(M.niveauLien({ propre: 3 }), 1);

  const env = M.creerEnveloppe();
  const link = {}, arrival = M.dureeComete(1);
  env.activer(link, 0.35, 250, arrival);
  const level = (t, act) => M.niveauLien({ propre: link.__env ? env.niveau(link, t) : 0, actA: act || 0, enVol: t < arrival });
  let maxInFlight = 0;
  for (let t = 0; t < arrival; t += 20) maxInFlight = Math.max(maxInFlight, level(t, 1.2));
  assert.strictEqual(maxInFlight, 0, "resting level for the whole flight");
  assert.ok(level(arrival + 150) > 0.34 && level(arrival + 150) <= 0.35 + 1e-9, "trace rises at arrival");
  assert.ok(level(arrival + 1000) > level(arrival + 2000) && level(arrival + 2000) > 0, "then fades");
  assert.ok(close(level(arrival + 2900), 0) && env.finie(link, arrival + 2900));
});

test("comets keep the requested duration", () => {
  let clock = 0;
  const seen = [];
  const c = M.creerCometes({ maintenant: () => clock, fabrique: () => ({ montrer() {}, tete(x) { seen.push(x); }, trainee() {}, liberer() {} }) });
  const d = M.dureeComete(1);
  c.lancer({ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, [1, 1, 1], { duree: d, longueur: 0.38 });
  clock = d / 2; c.tic();
  assert.ok(seen.at(-1) > 30 && seen.at(-1) < 70);
  clock = d; c.tic();
  assert.ok(close(seen.at(-1), 100));
  clock = d + 460; c.tic();
  assert.deepStrictEqual([c.etat().actives, c.etat().libres], [0, 1]);
});

test("minimum on-screen size: unchanged close up, ≥ minPx from afar", () => {
  const tan = Math.tan(50 * Math.PI / 360);
  assert.deepStrictEqual(M.plancherRayon(3, 100, tan, 900, 2.4), { rayon: 3, lointain: 0 });
  const far = M.plancherRayon(3, 5000, tan, 900, 2.4);
  assert.ok(close(far.rayon * 450 / (5000 * tan), 2.4, 1e-9));
  assert.ok(far.lointain > 0 && far.lointain <= 1);
  assert.strictEqual(M.plancherRayon(3, 0, tan, 900, 2).rayon, 3);
});

test("bubble size: factor, size by links or tokens, index is the sun", () => {
  const maxNote = (f) => Math.max(M.rayonNote({ mode: "liens", degre: 60, facteur: f }), M.rayonNote({ mode: "jetons", jetons: 1e9, facteur: f }));
  for (const f of [0.5, 1, 3]) assert.ok(M.rayonNote({ estIndex: true, facteur: f }) >= 1.5 * maxNote(f), "index ≥ 1.5 × the largest note at ×" + f);
  assert.ok(close(M.rayonNote({ mode: "liens", degre: 4 }), 1.6 + 2 * 0.9));
  assert.ok(close(M.rayonNote({ mode: "liens", degre: 4, facteur: 2 }), 2 * 3.4));
  assert.ok(close(M.rayonNote({ mode: "jetons", jetons: 10000, facteur: 2 }), 2 * 7));
  assert.strictEqual(M.rayonNote({ mode: "jetons", jetons: 0 }), 1.2, "lower bound");
  assert.ok(M.rayonNote({ mode: "jetons", jetons: 5000 }) > M.rayonNote({ mode: "jetons", jetons: 500 }), "a costlier note is bigger");
  assert.deepStrictEqual([M.facteurTaille(9), M.facteurTaille(0.1), M.facteurTaille("x"), M.facteurTaille(0)], [3, 0.5, 1, 1]);
  assert.ok(close(M.rayonRelais(3), 3.4 * 2) && close(M.rayonRelais(1), 3.4));
});

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((u) => (u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};

test("backgrounds: dark presets stay very dark (below the glow threshold), deep by default", () => {
  const tints = [];
  Object.entries(M.FONDS).filter(([id]) => id !== "clair").forEach(([, f]) => ["uni", "centre", "milieu", "bord"].forEach((k) => f[k] && tints.push(lum(f[k]))));
  assert.ok(Math.max(...tints) < 0.03);
  assert.deepStrictEqual([M.fondValide("nuit"), M.fondValide("clair"), M.fondValide("__inconnu__")], ["nuit", "clair", "profond"]);
  assert.strictEqual(M.FONDS.uni.uni, "#0A0D12", "0.8: the ink of the page (--mg-bg), no longer the green-black");
});

test("background Light: a bright, flagged exception — glow raised above it and cut to a trace", () => {
  const c = M.FONDS.clair;
  assert.strictEqual(c.clair, true);
  ["uni", "centre", "milieu", "bord"].forEach((k) => assert.ok(lum(c[k]) > 0.7, k + " is a light tint"));
  // No preset draws stars or star dust (owner's request): the data has no such field at all.
  Object.values(M.FONDS).forEach((f) => { assert.ok(!("etoiles" in f) && !("teinteEtoile" in f)); });
  assert.ok(!/etoile|star dust:|\.arc\(x, y, r/i.test(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8").split("function dessinerFond()")[1].split("function planifierFond()")[0]), "the background draws no stars");
  assert.ok(c.seuilLueur > Math.max(lum(c.uni), lum(c.centre), lum(c.milieu), lum(c.bord)), "bloom threshold stays above the background's own luminance");
  assert.ok(c.coefLueur < 0.5, "glow cut to a trace");
  // Every other preset is untouched.
  ["profond", "uni", "nuit"].forEach((id) => assert.ok(!M.FONDS[id].clair));
});

test("teinteLisible: darkens a colour for Light, same hue, leaves everything else alone", () => {
  assert.strictEqual(M.teinteLisible("#2EE89B", false), "#2EE89B", "unchanged outside clair mode");
  assert.strictEqual(M.teinteLisible("not-a-color", true), "not-a-color", "unparsable hex left alone");
  const already = "#123456";
  assert.strictEqual(M.teinteLisible(already, true, 0.9), already, "already dark enough: unchanged");
  const d = M.teinteLisible("#2EE89B", true, 0.24);
  assert.ok(lum(d) <= 0.24 + 0.01, "darkened at or under the target luminance (within hex rounding)");
  assert.ok(lum(d) < lum("#2EE89B"), "actually darker");
  // Same hue: uniform RGB scaling keeps the ratio between channels (within rounding).
  const r = parseInt(d.slice(1, 3), 16), g = parseInt(d.slice(3, 5), 16), b = parseInt(d.slice(5, 7), 16);
  assert.ok(Math.abs(r / g - 0x2e / 0xe8) < 0.02, "hue preserved (r/g ratio)");
  // The default threshold (0.24) keeps a healthy contrast against Light's brightest tint.
  const contrast = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  const bg = lum(M.FONDS.clair.centre);
  [M.teinteLisible("#2EE89B", true), M.teinteLisible("#8FA8FF", true), M.teinteLisible("#A9C9BF", true)]
    .forEach((hex) => assert.ok(contrast(lum(hex), bg) >= 3, hex + " reads against the Light background"));
});

test("Light: a sub-theme name is text, in a darker shade of its theme than the bubbles", () => {
  const contrast = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  // The name sits on a 78 %-white backing over the Light background: at least as bright as the darkest tint.
  const fond = lum(M.FONDS.clair.bord), plaque = 0.78 + 0.22 * fond;
  ["#2EE89B", "#8FA8FF", "#FFB86B", "#4FD1E0", "#7E948D"].forEach((hex) => {
    const bulle = M.teinteLisible(hex, true), nom = M.teinteLisible(bulle, true, M.ENCRE_NOM_CLAIR);
    assert.ok(contrast(lum(nom), plaque) >= 4.5, hex + " as a name: " + contrast(lum(nom), plaque).toFixed(2));
    assert.ok(lum(nom) <= lum(bulle), "never lighter than the bubble");
    assert.strictEqual(M.teinteLisible(hex, false, M.ENCRE_NOM_CLAIR), hex, "dark presets: the theme colour as it is");
  });
  const js = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.ok(/spriteTexte\(n\.label, teinteLisible\(COULEUR\[n\.theme\] \|\| COULEUR\.autre, estClair, ENCRE_NOM_CLAIR\)/.test(js), "the sub-theme names use it");
});

test("CIBLE_COULEUR_CLAIR and COULEUR_CLAIR_INDEX: same hue family as the dark presets, dark enough to read", () => {
  const contrast = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  const bg = lum(M.FONDS.clair.centre);
  assert.deepStrictEqual(Object.keys(M.CIBLE_COULEUR_CLAIR).sort(), Object.keys(M.CIBLE_COULEUR).sort());
  Object.values(M.CIBLE_COULEUR_CLAIR).forEach((hex) => assert.ok(contrast(lum(hex), bg) >= 3, hex));
  assert.ok(contrast(lum(M.COULEUR_CLAIR_INDEX), bg) >= 3);
});

test("name distance: full up to the threshold, gone at 1.35×", () => {
  assert.strictEqual(M.opaciteNom(1e9, Infinity), 1);
  assert.strictEqual(M.opaciteNom(100, 100), 1);
  assert.strictEqual(M.opaciteNom(135, 100), 0);
  assert.ok(M.opaciteNom(110, 100) > M.opaciteNom(125, 100));
});

// Small simulation: every bubble is pulled hard towards the centre (maximum gravity) and the
// collision force keeps them apart. Minimum spacing must win over gravity.
function simulate(margin, spread, pull) {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const nodes = [];
  for (let i = 0; i < 40; i++) nodes.push({ x: rnd() * 200 - 100, y: rnd() * 200 - 100, z: rnd() * 200 - 100, vx: 0, vy: 0, vz: 0, r: 3 });
  const force = M.creerCollision((n) => n.r, () => M.margeEffective(margin, spread));
  force.initialize(nodes);
  for (let step = 0; step < 400; step++) {
    for (const n of nodes) { n.vx -= n.x * pull; n.vy -= n.y * pull; n.vz -= n.z * pull; }
    force();
    for (const n of nodes) { n.vx *= 0.6; n.vy *= 0.6; n.vz *= 0.6; n.x += n.vx; n.y += n.vy; n.z += n.vz; }
  }
  let min = Infinity;
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j];
    min = Math.min(min, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - a.r - b.r);
  }
  return min;
}

test("spacing: relative to the spread, and it wins over gravity", () => {
  assert.strictEqual(M.margeEffective(8, 7), 42);
  assert.strictEqual(M.margeEffective(0, 7), 0);
  assert.strictEqual(M.margeEffective(-3, 7), 0);
  const gaps = [0, 4, 10, 20].map((m) => simulate(m, 7, 0.05));
  for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] > gaps[i - 1], "more spacing, bigger gaps: " + gaps.join(", "));
  assert.ok(gaps[2] > 0.6 * M.margeEffective(10, 7), "most of the requested margin is kept under strong gravity: " + gaps[2]);
});

test("hidden themes: only themes of this configuration are kept", () => {
  assert.deepStrictEqual(M.masquesValides({ people: true, famille: true, index: true, other: true, x: false }, ["people", "projects"]), { people: true, index: true, other: true });
  assert.deepStrictEqual(M.masquesValides(null, ["a"]), {});
});

// ---- Forces (Settings → Forces, 2026-10-01): default 1 = today's behaviour, unchanged ----

test("forces: default (1×) matches the formulas from before this setting existed, exactly", () => {
  // Charge: was -30 * spread. Link distance: was (relay ? 9 : 18) * spread. Link strength: was
  // 0.06 * gravity for a relay thread, the degree factor alone otherwise.
  for (const spread of [1, 7, 30]) {
    assert.strictEqual(M.chargeStrength(spread, 1), -30 * spread);
    assert.strictEqual(M.chargeStrength(spread), -30 * spread, "no repulsion given: same as 1×");
    assert.strictEqual(M.linkRestDistance(true, spread, 1), 9 * spread);
    assert.strictEqual(M.linkRestDistance(false, spread, 1), 18 * spread);
    assert.strictEqual(M.linkRestDistance(true, spread), 9 * spread, "no linkDistance given: same as 1×");
  }
  for (const gravity of [0, 6, 10]) {
    assert.strictEqual(M.linkRestStrength(true, gravity, 0.5, 1), 0.06 * gravity);
    assert.strictEqual(M.linkRestStrength(true, gravity, 0.5), 0.06 * gravity, "no linkForce given: same as 1×");
  }
  for (const degreeFactor of [1, 0.5, 0.2]) {
    assert.strictEqual(M.linkRestStrength(false, 6, degreeFactor, 1), degreeFactor);
    assert.strictEqual(M.linkRestStrength(false, 6, degreeFactor), degreeFactor, "no linkForce given: same as 1×");
  }
});

test("forces: each multiplier scales only what it claims to, nothing else", () => {
  assert.strictEqual(M.chargeStrength(7, 2), -420, "repulsion doubles the charge, spread unchanged");
  assert.strictEqual(M.linkRestDistance(false, 7, 0.5), 63, "linkDistance alone halves the resting length");
  assert.strictEqual(M.linkRestDistance(false, 7, 1), 126, "...independently of repulsion (not passed here)");
  assert.strictEqual(M.linkRestStrength(true, 6, 0.3, 3), 0.06 * 6 * 3, "linkForce multiplies the relay thread's tension");
  assert.ok(close(M.linkRestStrength(false, 6, 0.3, 3), 0.9), "...and a plain note↔note link's, via the degree factor");
  assert.strictEqual(M.linkRestStrength(false, 6, 0.3, 1), 0.3, "gravity plays no part in a plain link");
});

test("forces: link opacity multiplies the resting level, capped at 1", () => {
  assert.strictEqual(M.linkRestOpacity(0.1, 1), 0.1, "default: unchanged");
  assert.strictEqual(M.linkRestOpacity(0.1), 0.1, "no linkOpacity given: same as 1×");
  assert.strictEqual(M.linkRestOpacity(0.1, 0), 0, "0: invisible even on the Visible preset");
  assert.ok(Math.abs(M.linkRestOpacity(0.1, 3) - 0.3) < 1e-9);
  assert.strictEqual(M.linkRestOpacity(0.5, 3), 1, "capped: never brighter than fully opaque");
});

test("forces: lib/view.js accepts the same bounds the page's sliders declare", () => {
  const view = require("../lib/view");
  const rules = view.createRules({ themeIds: [], noteExists: () => false });
  for (const [key, min, max] of [["repulsion", 0.3, 3], ["linkForce", 0.2, 3], ["linkDistance", 0.3, 3], ["linkOpacity", 0, 3]]) {
    assert.deepStrictEqual(view.validateSettings({ [key]: min }, rules), { [key]: min }, key + " min");
    assert.deepStrictEqual(view.validateSettings({ [key]: max }, rules), { [key]: max }, key + " max");
    assert.deepStrictEqual(view.validateSettings({ [key]: min - 0.01 }, rules), {}, key + " just under min: rejected");
    assert.deepStrictEqual(view.validateSettings({ [key]: max + 0.01 }, rules), {}, key + " just over max: rejected");
  }
  // And the page's own local↔typed round trip (VIEW_SETTINGS) matches those same bounds.
  const typed = M.settingsFromLocal((k) => ({ repulsion: "3.5", forceLiens: "1.2", distanceLiens: "0.1", opaciteLiens: "2" }[k] ?? null));
  assert.deepStrictEqual(typed, { linkForce: 1.2, linkOpacity: 2 }, "out-of-bounds values dropped, in-bounds kept");
  assert.deepStrictEqual(M.settingsToLocal({ repulsion: 2, linkForce: 1.2, linkDistance: 0.6, linkOpacity: 0 }), { repulsion: "2", forceLiens: "1.2", distanceLiens: "0.6", opaciteLiens: "0" });
});

test("sub-theme names: a floor on their on-screen height, bigger for a bigger group", () => {
  assert.strictEqual(M.pxNomRelais(0), 0, "a group of one or two notes: no floor, its name shows close up only");
  assert.strictEqual(M.pxNomRelais(2), 0);
  assert.ok(M.pxNomRelais(3) > 15 && M.pxNomRelais(3) < 16);
  assert.ok(M.pxNomRelais(25) > M.pxNomRelais(4));
  assert.strictEqual(M.pxNomRelais(5000), 20);
  // Close up: unchanged. From afar: exactly the world height that makes minPx pixels.
  assert.strictEqual(M.hauteurNom(4.4, 12, 50, 0.4, 600), 4.4);
  const h = M.hauteurNom(4.4, 12, 2000, 0.4, 600);
  assert.ok(Math.abs(h * 300 / (2000 * 0.4) - 12) < 1e-9);
  assert.strictEqual(M.hauteurNom(4.4, 12, 0, 0.4, 600), 4.4, "no distance yet: base height");
  // A name faded out (too far, or decluttered) costs no draw call: its material is switched off,
  // not only made transparent (the renderer draws an object at opacity 0).
  const boucle = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8").split("function vivre(t)")[1].split("function majLiens")[0];
  assert.match(boucle, /nom\.material\.opacity = op;\s*(\/\/[^\n]*\s*)*nom\.material\.visible = op > 4e-3;/);
});

test("sub-theme names: the heaviest wins, overlapping names are dropped, empty boxes never shown", () => {
  const b = (x, y, poids, w) => ({ x, y, w: w || 40, h: 12, poids });
  assert.deepStrictEqual(M.desencombrer([b(0, 0, 1), b(20, 5, 9), b(200, 0, 0), { x: 0, y: 0, w: 0, h: 0, poids: -1 }]), [false, true, true, false]);
  // The margin counts: 40 px boxes with 3 px of air need 43 px between centres.
  assert.deepStrictEqual(M.desencombrer([b(0, 0, 2), b(42, 0, 1)], 3), [true, false]);
  assert.deepStrictEqual(M.desencombrer([b(0, 0, 2), b(44, 0, 1)], 3), [true, true]);
  // Equal weights: the first one keeps its place (stable — no flicker between two equals).
  assert.deepStrictEqual(M.desencombrer([b(0, 0, 3), b(10, 0, 3)]), [true, false]);
  assert.deepStrictEqual(M.desencombrer([]), []);
});

test("first-visit framing: centre, a sphere holding 95 % of the notes, distance from the smaller side", () => {
  assert.strictEqual(M.cadrage([], 50, 2), null);
  const pts = [];
  for (let i = 0; i < 99; i++) pts.push({ x: 100 + 10 * Math.cos(i), y: 10 * Math.sin(i), z: 0 });
  pts.push({ x: 100, y: 5000, z: 0 }, { x: NaN, y: 0, z: 0 }); // one straggler, one unplaced note
  const c = M.cadrage(pts, 50, 2);
  assert.ok(Math.abs(c.centre[0] - 100) < 1 && c.centre[1] > 40 && c.centre[1] < 60, "mean of the placed points");
  assert.ok(c.rayon < 80, "the straggler does not set the radius");
  assert.ok(Math.abs(c.distance - c.rayon / Math.tan(25 * Math.PI / 180) * 1.08) < 1e-9, "wide stage: the height decides");
  // A portrait phone (aspect 0.5): the width decides, so the camera stands twice as far.
  // ...and a little further still: upright, the names of the outer groups stick out sideways.
  assert.ok(Math.abs(M.cadrage(pts, 50, 0.5).distance / c.distance - 2 * M.CADRAGE_AIR_DEBOUT / 1.08) < 1e-9);
  assert.ok(M.CADRAGE_AIR_DEBOUT > 1.08 && M.CADRAGE_AIR_DEBOUT <= 1.3);
  assert.ok(M.cadrage([{ x: 1, y: 2, z: 3 }], 50, 1).distance > 0, "a single note still frames");
});

test("background Light: the counters, legend and Settings switch to a dark ink that reads on every Light tint", () => {
  const fs = require("node:fs"), path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "app.css"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.ok(/classList\.toggle\("mem-stage--clair", !!FONDS\[modeFond\]\.clair\)/.test(js), "the stage carries the preset as a class");
  const regle = /\.mem-stage--clair \.mem-hud \{ --bn-ink-on-accent: (#[0-9A-F]{6}); --bn-ink-on-accent-dim: (#[0-9A-F]{6}); \}/.exec(css);
  assert.ok(regle, "ink variables redefined under .mem-stage--clair");
  const lum = (hex) => M.luminanceRelative(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const clair = M.FONDS.clair;
  for (const teinte of [clair.uni, clair.centre, clair.milieu, clair.bord]) {
    assert.ok(ratio(regle[1], teinte) >= 7, "ink on " + teinte);
    assert.ok(ratio(regle[2], teinte) >= 4.5, "dim ink on " + teinte);
  }
  assert.ok(/\.mem-stage--clair \.mem-options__corps \{ --bn-ink-on-accent: #EAF4F0;/.test(css), "the Settings card keeps its light ink on its dark surface");
});

test("links at rest: packed into one line-segments buffer, a link with no opacity or no position takes no room", () => {
  const P = { a: { x: 1, y: 2, z: 3 }, b: { x: 4, y: 5, z: 6 }, c: { x: 7, y: 8, z: 9 }, d: { x: NaN, y: 0, z: 0 } };
  const liens = [{ s: "a", t: "b", al: 0.1 }, { s: "b", t: "c", al: 0 }, { s: "a", t: "d", al: 0.2 }, { s: "a", t: "zz", al: 0.2 }, { s: "c", t: "a", al: 0.25 }];
  const pos = new Float32Array(5 * 6), col = new Float32Array(5 * 8);
  const bouts = (l) => (P[l.s] && P[l.t] ? [P[l.s], P[l.t]] : null);
  const n = M.ecrireNappe(pos, col, liens, bouts, (l) => l.al, 0.5, 0.6, 0.7);
  assert.strictEqual(n, 2, "lit/hidden (0), not-yet-placed (NaN) and unknown ends are skipped");
  assert.deepStrictEqual(Array.from(pos.slice(0, 12)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2, 3]);
  assert.ok(close(col[3], 0.1) && close(col[7], 0.1) && close(col[11], 0.25) && close(col[15], 0.25), "the resting opacity rides in the colour's alpha, both ends");
  assert.ok(close(col[0], 0.5) && close(col[5], 0.6) && close(col[14], 0.7));
  assert.strictEqual(M.ecrireNappe(new Float32Array(6), new Float32Array(8), liens, bouts, (l) => l.al, 1, 1, 1), 1, "never writes past the buffers");
  const boucle = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8").split("function majLiens(t)")[1].split("function majNappe")[0];
  assert.ok(/l\.__nappe = base > 4e-3 \? base : 0;\s*mat\.visible = false;/.test(boucle), "a link at rest switches its own line off: one draw for all, not one each");
});

test("far away, the floor follows the density: no white blob", () => {
  // 543 notes, graph 267 px in radius (the opening view): the floor as it always was.
  assert.strictEqual(M.densiteLointaine(543, 267), 1);
  assert.strictEqual(M.densiteLointaine(100, 120), 1, "a small graph keeps its floor longer");
  // Zoomed out: smaller dots, so the floor-sized bubbles cover about an eighth of the graph's disc.
  const k = M.densiteLointaine(543, 120);
  assert.ok(k < 1 && k > 0.38);
  assert.ok(close(543 * Math.pow(2.4 * k, 2) / (120 * 120), 0.12), "coverage held at 12 %");
  assert.ok(M.densiteLointaine(2000, 267) < 1, "a big memory is dense at the opening view already");
  assert.strictEqual(M.densiteLointaine(543, 20), 0.38, "a bubble stays a dot of about 2 px");
  assert.ok(M.densiteLointaine(543, 60) <= M.densiteLointaine(543, 90), "monotonic");
  [[0, 100], [543, 0], [NaN, NaN], [-1, 50]].forEach(([n, r]) => assert.strictEqual(M.densiteLointaine(n, r), 1));
  const boucle = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8").split("function vivre(t)")[1].split("function passeReduite")[0];
  assert.ok(/plancherRayon\(m\.userData\.rayon, dist, tanDemi, H, \(m\.userData\.minPx \|\| 2\) \* dense\)/.test(boucle), "every bubble's floor goes through the density");
  // The glow (a blur in screen pixels) follows it too, on every preset, with the Glow slider.
  const js = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.ok(/lueurBase = lueur \* \(typeof p\.coefLueur === "number" \? p\.coefLueur : 1\) \* Math\.min\(dense, densiteVue\);/.test(js),
    "with the phone's crowding factor (1 on a computer): the smaller of the two, never their product");
  assert.ok(/densiteVue = dense;\s*appliquerLueur\(\);/.test(boucle), "re-applied when the density moves, not every frame");
});

test("a landmark note named like its sub-theme yields to it", () => {
  assert.strictEqual(M.nomRedondant("Orchard building project — hub and timeline", "Orchard building project"), true);
  assert.strictEqual(M.nomRedondant("Xy tickets hub", "Xy tickets"), true);
  assert.strictEqual(M.nomRedondant("HOUSING", "Housing"), true, "case aside");
  assert.strictEqual(M.nomRedondant("Énergie: suivi", "Energie"), true, "accents and punctuation aside");
  assert.strictEqual(M.nomRedondant("Machine learning notes", "Mac"), false, "only at a word boundary");
  assert.strictEqual(M.nomRedondant("The family", "Household"), false);
  assert.strictEqual(M.nomRedondant("Family papers and records", "Admin"), false, "the start, not anywhere");
  [["", "x"], ["x", ""], [null, undefined]].forEach(([n, g]) => assert.strictEqual(M.nomRedondant(n, g), false));
  const tri = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8").split("function trierNomsRelais()")[1].split("function vivre(t)")[0];
  assert.ok(/nomRedondant\(r\.label, g\.label\)/.test(tri) && /g\.__nomVu !== false && g\.__nomK > 0\.5 && visible\(themeDe\(g\)\)\) s = null;/.test(tri), "the declutter gives such a landmark no room while the sub-theme name shows");
});

test("dragging a bubble with a mouse leaves no error in the console", () => {
  // The library's made-up pointerup at the end of a drag: skipped when the controls hold one
  // pointer with no stored position (a mouse), let through otherwise.
  assert.strictEqual(M.pointeurFantome({ isTrusted: false }, [1], {}), true);
  assert.strictEqual(M.pointeurFantome({ isTrusted: false }, [7], { 7: { x: 1, y: 2 } }), false, "a touch drag: position known, as before");
  assert.strictEqual(M.pointeurFantome({ isTrusted: true }, [1], {}), false, "a real pointerup always goes through");
  assert.strictEqual(M.pointeurFantome({ isTrusted: false }, [], {}), false);
  assert.strictEqual(M.pointeurFantome({ isTrusted: false }, [1, 2], {}), false);
  assert.strictEqual(M.pointeurFantome(null, [1], {}), false);
  assert.strictEqual(M.pointeurFantome({ isTrusted: false }, [1], null), true);
  const fs2 = require("node:fs"), path2 = require("node:path");
  const js = fs2.readFileSync(path2.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.ok(/pointeurFantome\(ev, controles\._pointers, controles\._pointerPositions\)\) return;/.test(js), "wired on the orbit controls");
  // The guard leans on three private names of the vendored controls: if a new bundle renames them, say so here.
  const vendor = fs2.readFileSync(path2.join(__dirname, "..", "public", "vendor", "memglow-graph.js"), "utf8");
  ["_onPointerUp=", "this._pointers[0]", "this._pointerPositions[e]"].forEach((k) => assert.ok(vendor.includes(k), "vendored controls still have " + k));
});

test("with a mouse the stage shows what can be done: open hand on the background, pointing hand on a bubble", () => {
  const fs2 = require("node:fs"), path2 = require("node:path");
  const js = fs2.readFileSync(path2.join(__dirname, "..", "public", "app.js"), "utf8"), css = fs2.readFileSync(path2.join(__dirname, "..", "public", "app.css"), "utf8");
  assert.ok(/el\.classList\.toggle\("mem-canvas--survol", !!n\)/.test(js), "the stage knows when a bubble is under the pointer");
  const bloc = /@media \(hover: hover\) and \(pointer: fine\) \{([^@]*?)\n\}/.exec(css);
  assert.ok(bloc, "mouse only: a touch screen has no cursor to show");
  assert.ok(/\.mem-canvas:not\(\.mem-canvas--survol\) canvas \{ cursor: grab !important; \}/.test(bloc[1]));
  assert.ok(/\.mem-canvas:not\(\.mem-canvas--survol\) canvas:active \{ cursor: grabbing !important; \}/.test(bloc[1]));
});

test("landmark notes: the most linked notes, a bounded few, with a short name", () => {
  const deg = { a: 30, b: 12, c: 12, d: 9, e: 50, f: 10 };
  assert.deepStrictEqual(Object.keys(M.notesReperes(deg, 12, 10)).sort(), ["a", "b", "c", "e", "f"], "under the minimum: not a landmark");
  assert.deepStrictEqual(Object.keys(M.notesReperes(deg, 3, 10)).sort(), ["a", "b", "e"], "the most linked first; a tie goes to the lower id");
  assert.deepStrictEqual(M.notesReperes({}, 12, 10), {});
  assert.deepStrictEqual(M.notesReperes(null, 12, 10), {});
  assert.ok(M.REPERES_MAX <= 15, "a few landmarks, not a second layer of noise");
  assert.strictEqual(M.nomCourt("The family", 26), "The family");
  assert.strictEqual(M.nomCourt("Orchard building project 2026 agency outreach", 26), "Orchard building project…");
  assert.strictEqual(M.nomCourt("Supercalifragilisticexpialidocious note", 12), "Supercalifr…", "no space to cut at: cut in the word");
  assert.ok(M.nomCourt("A very long title - with a dash and more words", 22).length <= 22);
  assert.strictEqual(M.nomCourt(null, 10), "");
  const boucle = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8").split("function vivre(t)")[1].split("function majLiens")[0];
  assert.ok(/hauteurNom\(NOM_REPERE_H, NOM_REPERE_PX, dist, tanDemi, H\)/.test(boucle), "same on-screen floor as the sub-theme names");
  assert.ok(/rep\.material\.visible = opRep > 4e-3;/.test(boucle), "a landmark name faded out is not drawn");
});

test("reduced motion: no animation loop, but the name and bubble floors are applied by a still pass on view change", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  const boucle = src.split("function vivre(t)")[1].split("function passeReduite()")[0];
  assert.ok(/if \(!reduit\) requestAnimationFrame\(vivre\);/.test(boucle), "the loop never reschedules itself under reduced motion");
  assert.ok(/var act = n\.__env && !reduit \?/.test(boucle) && /var souffle = reduit \? 1 :/.test(boucle), "nothing time-driven enters the still pass");
  const passe = src.split("function passeReduite()")[1].split("\n  }")[0];
  assert.ok(/if \(!reduit \|\| !graphePret \|\| passeDemandee\) return;/.test(passe), "only under reduced motion, at most one per frame");
  assert.ok(/vivre\(t\);\s*trierNomsRelais\(\);\s*vivre\(t\);/.test(passe), "sizes, then declutter, then visibility");
  assert.ok(/controles\.addEventListener\("change", passeReduite\)/.test(src), "runs when the camera moves");
});

test("note panel: the linked-note chips are readable (they are where one goes next)", () => {
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.css"), "utf8");
  const hex = (name) => new RegExp("--" + name + ": (#[0-9A-Fa-f]{6})").exec(css)[1];
  const lum = (h) => M.luminanceRelative(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const regle = /\.mem-lien \{[^}]*\}/.exec(css)[0];
  const encre = /[^-]color: var\(--([\w-]+)\);/.exec(regle)[1], fond = /background: var\(--([\w-]+)\);/.exec(regle)[1];
  assert.ok(ratio(hex(encre), hex(fond)) >= 4.5, "chip ink on the chip: " + ratio(hex(encre), hex(fond)).toFixed(2));
  assert.ok(ratio(hex(encre), hex("bn-chip-bg")) >= 4.5, "and on its hover background");
});

test("names: their canvas is declared sRGB, so a name shows the colour it was painted with", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8").split("function spriteTexte(")[1].split("\n  }")[0];
  assert.ok(/var tex = new THREE\.CanvasTexture\(c\);[\s\S]*?tex\.colorSpace = "srgb";/.test(src), "undeclared, the renderer encodes the pixels twice and every name is washed out");
});

test("flying to a note: a hub is looked at from further away, an ordinary note from where it always was", () => {
  const tan = Math.tan(25 * Math.PI / 180); // the viewer's 50° camera
  assert.strictEqual(M.distanceVisee(M.rayonNote({ degre: 2 }), tan), M.VISEE_DISTANCE, "a leaf: unchanged");
  assert.strictEqual(M.distanceVisee(M.rayonNote({ degre: 5 }), tan), M.VISEE_DISTANCE);
  const hub = M.rayonNote({ degre: 47 }), d = M.distanceVisee(hub, tan);
  assert.ok(d > 150 && d < 220, "a 47-link hub backs off: " + d);
  // On screen, the radius as a share of the stage's height: a tenth before, under a twentieth now.
  const part = (r, dist) => r / (2 * dist * tan);
  assert.ok(part(hub, M.VISEE_DISTANCE) > 0.09);
  assert.ok(part(hub, d) <= 0.0451);
  assert.ok(M.distanceVisee(20, tan) > M.distanceVisee(10, tan), "monotonic");
  [[0, tan], [NaN, tan], [5, 0], [undefined, undefined]].forEach(([r, t]) => assert.strictEqual(M.distanceVisee(r, t), M.VISEE_DISTANCE));
});

test("seen from close, a big bubble keeps its theme's colour instead of burning to pale cyan", () => {
  const seuil = 0.58, lumFamily = 0.72; // Family green written today, linear luminance
  assert.strictEqual(M.teinteProche(lumFamily, 5.4, seuil), 1, "the biggest hub at the opening view: untouched");
  assert.strictEqual(M.teinteProche(lumFamily, 2, seuil), 1);
  const k = M.teinteProche(lumFamily, 26, seuil);
  assert.ok(close(k * lumFamily, seuil - 0.03), "a wide bubble sits just under the glow's threshold: " + k);
  const mid = M.teinteProche(lumFamily, 13, seuil);
  assert.ok(mid < 1 && mid > k, "eased in between 6 and 20 px");
  assert.strictEqual(M.teinteProche(0.4, 40, seuil), 1, "a colour already under the threshold is left alone");
  assert.strictEqual(M.teinteProche(0.9, 40, 0.97), 1, "Light: the threshold is above every bubble, nothing changes");
  [[0, 30, seuil], [NaN, 30, seuil], [0.7, NaN, seuil], [0.7, 30, 0]].forEach((a) => assert.strictEqual(M.teinteProche(...a), 1));
});

test("the name of a note an assistant touches keeps a readable height on screen", () => {
  assert.strictEqual(M.NOM_CIBLE_H, 5.8, "world height: as it was, so a close view is unchanged");
  assert.ok(M.NOM_CIBLE_PX >= 22 && M.NOM_CIBLE_PX <= 30, "the one name of the moment: 15 to 21 px type");
  const tan = Math.tan(25 * Math.PI / 180), H = 576, px = (h, d) => h * (H / 2) / (d * tan);
  assert.ok(px(5.8, 1232) < 3.1, "it was 3 px tall at the opening view");
  assert.ok(close(px(M.hauteurNom(M.NOM_CIBLE_H, M.NOM_CIBLE_PX, 1232, tan, H), 1232), M.NOM_CIBLE_PX, 1e-6), "now at its floor");
  assert.strictEqual(M.hauteurNom(M.NOM_CIBLE_H, M.NOM_CIBLE_PX, 90, tan, H), 5.8, "from close (a note open): its world size");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  const maj = src.split("function majCibles(t) {")[1].split("\n  }\n")[0];
  assert.match(maj, /var dC = cp \? Math\.hypot\(n\.x - cp\.x, n\.y - cp\.y, n\.z - cp\.z\) : 0;/);
  assert.match(maj, /hauteurNom\(NOM_CIBLE_H, NOM_CIBLE_PX, dC, tanC, hVue\)/);
  assert.match(maj, /o\.nom\.scale\.set\(hC \* o\.nom\.userData\.ratio, hC, 1\);/);
});

test("seen from close a bubble is shaded like a ball; at the opening view nothing changes", () => {
  [0, 2.4, 5.4, 6, NaN, -3].forEach((px) => assert.strictEqual(M.ombreProche(px), 0, "no shade at " + px + " px: every bubble of the opening view"));
  assert.strictEqual(M.ombreProche(20), 1);
  assert.strictEqual(M.ombreProche(80), 1);
  assert.ok(M.ombreProche(9) > 0 && M.ombreProche(9) < M.ombreProche(13) && M.ombreProche(13) < 1, "eased in");
  assert.strictEqual(M.ombreNiveau(1), 1, "full light on top");
  assert.strictEqual(M.ombreNiveau(0.7), 1, "and on the upper part");
  assert.ok(close(M.ombreNiveau(0), 0.3), "the underside keeps 30 % of the light");
  for (let h = 0; h <= 1; h += 0.05) assert.ok(M.ombreNiveau(h) <= 1 && M.ombreNiveau(h) >= 0.3 && M.ombreNiveau(h) <= M.ombreNiveau(h + 0.05), "never brighter than the colour, monotonic");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(src, /m\.material\.aoMapIntensity = 0;/, "a new bubble starts unshaded");
  assert.match(src, /var om = ombreProche\(pxR\);/);
});

test("a note open: the threads that do not touch it step back, its own stand out", () => {
  assert.strictEqual(M.filNoteOuverte(0.07, null, false), 0.07, "no note open: as it was");
  assert.strictEqual(M.filNoteOuverte(0.07, null, true), 0.07);
  assert.ok(Math.abs(M.filNoteOuverte(0.3, "a", false) - 0.105) < 1e-9, "a thread elsewhere keeps about a third of its ink");
  assert.strictEqual(M.filNoteOuverte(0.07, "a", true), 0.4, "a thread of the open note is drawn clearly");
  assert.strictEqual(M.filNoteOuverte(0.6, "a", true), 0.6, "and never dimmed");
  assert.strictEqual(M.filNoteOuverte(0, "a", true), 0.4, "links hidden at rest (the default): the open note still shows where one can go");
  assert.strictEqual(M.filNoteOuverte(0, "a", false), 0, "and the others stay hidden");
  assert.strictEqual(M.filNoteOuverte(0, null, true), 0, "no note open: rest");
  assert.ok(M.filNoteOuverte(0.07, "a", true) > 3 * M.filNoteOuverte(0.3, "a", false), "the open note's threads outweigh the strongest resting thread elsewhere");
  // Wiring: the shared threads object reads it, and both ends of a note's life mark the threads dirty.
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(src, /filNoteOuverte\(l\.__nappe, noteOuverte, a\.id === noteOuverte \|\| b\.id === noteOuverte\)/);
  // The default: nothing drawn at rest where no choice was saved; a thread of a hidden group, or
  // one a signal already draws, never reaches the two functions above.
  assert.match(src, /var LIENS_DEFAUT = "masques";\s*var modeLiens = lireReglage\("liens", LIENS_DEFAUT\);/);
  assert.match(src, /masques: \{ intra: 0, inter: 0, relais: 0 \}/);
  assert.match(src, /if \(l\.__repos === -1 \|\| !l\.__lineObj \|\| !l\.__lineObj\.parent\) return 0;\s*var a = noeudDe\(l\.source\), b = noeudDe\(l\.target\);\s*if \(!a \|\| !b \|\| !visible\(themeDe\(a\)\) \|\| !visible\(themeDe\(b\)\)\) return 0;/);
  assert.match(src, /noteOuverte = id;\s*nappeSale = true;\s*passeReduite\(\);/, "and under reduced motion a still pass draws it");
  assert.match(src, /noteOuverte = null;\s*nappeSale = true;\s*passeReduite\(\);/);
});

test("zoomed out, the resting threads thin out with the graph's size on screen: no pale mat", () => {
  assert.strictEqual(M.densiteLiens(874, 290), 1, "the opening view of the reference graph: as it was");
  assert.strictEqual(M.densiteLiens(874, 600), 1, "closer: as it was");
  const mid = M.densiteLiens(874, 125);
  assert.ok(mid > 0.4 && mid < 0.5, "half the radius, about half the ink: " + mid);
  assert.strictEqual(M.densiteLiens(874, 30), 0.3, "never under the floor: the web still shows from afar");
  assert.strictEqual(M.densiteLiens(120, 100), 1, "a small memory has room for its threads");
  assert.ok(M.densiteLiens(3000, 267) < 0.5, "a big memory is thinned at the opening view already");
  assert.ok(M.densiteLiens(874, 100) <= M.densiteLiens(874, 150), "monotonic");
  [[0, 100], [874, 0], [NaN, NaN], [-1, 50]].forEach(([n, r]) => assert.strictEqual(M.densiteLiens(n, r), 1));
  // Light: dark threads on a pale ground do not whiten, and thinned they vanish — left as they were.
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(src, /if \(nappe && !estClair\) fils = densiteLiens\(nappeNb, rayonPx\);/);
});

test("landmark notes are dealt by theme, in turns: no theme takes them all, none is left without a name", () => {
  // Home has the most links, Work the fewest: taken globally, the four places all go to Home.
  const deg = { h1: 40, h2: 30, h3: 25, h4: 24, f1: 35, f2: 12, w1: 17, w2: 16, w3: 9, t1: 11 };
  const theme = (id) => ({ h: "home", f: "family", w: "work", t: "tech" })[id[0]];
  assert.deepStrictEqual(Object.keys(M.notesReperes(deg, 4, 10)).sort(), ["f1", "h1", "h2", "h3"], "without themes: the most linked, as before");
  assert.deepStrictEqual(Object.keys(M.notesReperes(deg, 4, 10, theme)).sort(), ["f1", "h1", "t1", "w1"], "first turn: the best note of each theme");
  assert.deepStrictEqual(Object.keys(M.notesReperes(deg, 6, 10, theme)).sort(), ["f1", "f2", "h1", "h2", "t1", "w1"], "second turn, themes in the order of their best note");
  const all = Object.keys(M.notesReperes(deg, 12, 10, theme));
  assert.strictEqual(all.length, 9, "never under the minimum (w3: 9 links), never more than there are");
  assert.ok(!all.includes("w3"));
  assert.deepStrictEqual(M.notesReperes(deg, 0, 10, theme), {});
  assert.deepStrictEqual(M.notesReperes({}, 12, 10, theme), {});
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(src, /notesReperes\(degre, REPERES_MAX, REPERES_DEGRE_MIN, function\(id\)/, "the viewer deals them by theme");
});

test("first visit, with a mouse: one short line of words on the stage, in every language, gone at the first gesture", () => {
  const fs = require("node:fs"), path = require("node:path"), pub = path.join(__dirname, "..", "public");
  // Shown only when it can teach something.
  assert.strictEqual(M.astuceUtile({ camera: false, vue: null, souris: true, compact: false }), true);
  assert.strictEqual(M.astuceUtile({ camera: true, vue: null, souris: true, compact: false }), false, "someone already moved this view");
  assert.strictEqual(M.astuceUtile({ camera: false, vue: "1", souris: true, compact: false }), false, "dismissed once: for good");
  assert.strictEqual(M.astuceUtile({ camera: false, vue: null, souris: false, compact: false }), false, "no mouse: the line talks about a mouse");
  assert.strictEqual(M.astuceUtile({ camera: false, vue: null, souris: true, compact: true }), false, "phone layout: never");
  assert.strictEqual(M.astuceUtile(null), false);
  // In the page, hidden until app.js says so; never in the way of a click.
  const html = fs.readFileSync(path.join(pub, "index.html"), "utf8"), css = fs.readFileSync(path.join(pub, "app.css"), "utf8");
  assert.match(html, /<p class="mem-astuce" id="mem-astuce" data-i18n="stage\.hint" hidden>/);
  const rule = css.match(/\n\.mem-astuce \{([^}]*)\}/)[1];
  assert.match(rule, /pointer-events: none/);
  assert.match(css, /@media not \(\(hover: hover\) and \(pointer: fine\)\) \{ \.mem-astuce \{ display: none; \} \}/);
  assert.ok(css.includes("@media " + M.COMPACT_QUERY + " { .mem-astuce { display: none; } }"), "hidden on the phone layout by CSS too");
  // Readable on every background: light ink on its own dark pill, over the darkest and the lightest tint.
  const ink = [234, 244, 240], pill = [4, 18, 15], a = 0.78;
  const ratio = (fg, bg) => { const L = (c) => M.luminanceRelative(c[0] / 255, c[1] / 255, c[2] / 255); const x = L(fg), y = L(bg); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  assert.match(rule, /background: rgba\(4, 18, 15, \.78\)/);
  assert.match(rule, /color: #EAF4F0/);
  for (const tint of [[11, 43, 37], [212, 230, 218], [255, 255, 255]]) assert.ok(ratio(ink, pill.map((v, i) => v * a + tint[i] * (1 - a))) >= 4.5, "tint " + tint);
  // On "Light": dark ink on white glass, like the legend there — over the preset's tints and over the darkest thing a bubble can be.
  const clair = css.match(/\n\.mem-stage--clair \.mem-astuce \{([^}]*)\}/)[1];
  assert.match(clair, /background: rgba\(255, 255, 255, \.8\)/);
  assert.match(clair, /color: #10241F/);
  assert.ok(css.indexOf(".mem-stage--clair .mem-astuce {") > css.indexOf("\n.mem-astuce {"), "after the base rule");
  for (const tint of [[212, 230, 218], [243, 249, 246], [0, 0, 0]]) assert.ok(ratio([16, 36, 31], [255, 255, 255].map((v, i) => v * 0.8 + tint[i] * 0.2)) >= 7, "Light, behind the glass: " + tint);
  // Gone at the first press or wheel turn on the graph, and when a note opens (it would sit over a close view).
  const js = fs.readFileSync(path.join(pub, "app.js"), "utf8");
  assert.match(js, /el\.addEventListener\("pointerdown", retirerAstuce, true\)/);
  assert.match(js, /el\.addEventListener\("wheel", retirerAstuce, \{ capture: true, passive: true \}\)/);
  assert.match(js.split("function ouvrir(id, viser, diffId) {")[1].slice(0, 300), /if \(retirerAstuce\) retirerAstuce\(\);/);
  // At the bottom of the stage — or of what shows of it when its bottom is under the fold.
  assert.strictEqual(M.basAstuce({ haut: 101, bas: 679, vue: 800, marge: 16, hauteur: 32 }), 16, "the whole stage on screen: where it always was");
  assert.strictEqual(M.basAstuce({ haut: 596, bas: 1174, vue: 800, marge: 16, hauteur: 32 }), 390, "themes tile above, 1280 × 800: 16 px above the fold");
  assert.strictEqual(M.basAstuce({ haut: 865, bas: 1443, vue: 800, marge: 16, hauteur: 32 }), 16, "the stage wholly under the fold: left alone");
  assert.strictEqual(M.basAstuce({ haut: 750, bas: 1328, vue: 800, marge: 16, hauteur: 32 }), 16, "50 px of stage on screen: no room for the line");
  assert.strictEqual(M.basAstuce({ haut: -300, bas: 278, vue: 800, marge: 16, hauteur: 32 }), 16, "scrolled past: bottom of the stage");
  assert.strictEqual(M.basAstuce(null), 16);
  assert.strictEqual(M.basAstuce({ haut: NaN, bas: 1, vue: 2 }), 16);
  assert.match(js, /window\.addEventListener\("scroll", placerAstuce, \{ passive: true \}\)/);
  assert.match(js, /window\.removeEventListener\("scroll", placerAstuce\)/, "nothing listens once the line is gone");
  // Very short, everywhere.
  for (const code of ["en", "fr", "de", "es", "pt-BR", "ja", "ko", "zh-CN"]) {
    const t = JSON.parse(fs.readFileSync(path.join(pub, "i18n", code + ".json"), "utf8"))["stage.hint"];
    assert.ok(typeof t === "string" && t.length >= 8 && t.length <= 70, code + ": " + t);
    assert.strictEqual(t.split(" · ").length, 3, code + ": three gestures");
  }
});

test("seen from close, the legend and Settings sit on glass and the counters keep a dark edge (desktop layout only)", () => {
  const fs = require("node:fs"), path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "app.css"), "utf8");
  const bloc = css.split("@media (min-width: 641px) and (min-height: 501px), (min-width: 641px) and (orientation: portrait) {")[1];
  assert.ok(bloc, "scoped to what is not the phone layout (COMPACT_QUERY's complement)");
  const b = bloc.split("\n}\n")[0];
  assert.match(b, /\.mem-legende \{[^}]*margin: -4px -10px; padding: 4px 10px;[^}]*background: rgba\(4, 18, 15, \.72\)/, "the glass is drawn in the legend's own margin: nothing moves");
  assert.match(b, /\.mem-options > summary \{ background: rgba\(4, 18, 15, \.72\); \}/, "same glass as the search field");
  assert.match(b, /\.mem-hud__stat \{ text-shadow:/);
  assert.match(b, /\.mem-stage--clair \.mem-legende \{ background: rgba\(255, 255, 255, \.72\); \}/, "Light: light glass under the dark ink");
  // Dim legend ink on the glass, whatever passes behind: against the glass over black and over a white bubble.
  const L = (c) => M.luminanceRelative(c[0] / 255, c[1] / 255, c[2] / 255), ratio = (x, y) => (Math.max(L(x), L(y)) + 0.05) / (Math.min(L(x), L(y)) + 0.05);
  const sur = (fond, a, verre) => verre.map((v, i) => v * a + fond[i] * (1 - a));
  const before = ratio([169, 201, 191], [255, 255, 255]), after = ratio([169, 201, 191], sur([255, 255, 255], 0.72, [4, 18, 15]));
  assert.ok(before < 2 && after > 4.3, "over a burning bubble: " + before.toFixed(2) + " -> " + after.toFixed(2));
});

test("note panel: a hub's linked notes fold to eight chips and \"+ n more.\", so its text starts on the first screen", () => {
  assert.strictEqual(M.LIENS_PLIES, 8);
  assert.deepStrictEqual(M.liensMontres(47, false), { montres: 8, reste: 39 }, "the count on the chip is what it reveals: no cap of 24");
  assert.deepStrictEqual(M.liensMontres(47, true), { montres: 47, reste: 0 });
  assert.deepStrictEqual(M.liensMontres(8, false), { montres: 8, reste: 0 });
  assert.deepStrictEqual(M.liensMontres(10, false), { montres: 10, reste: 0 }, "a chip that would hide one or two chips is not worth it");
  assert.deepStrictEqual(M.liensMontres(11, false), { montres: 8, reste: 3 });
  [0, -1, NaN, undefined].forEach((n) => assert.deepStrictEqual(M.liensMontres(n, false), { montres: 0, reste: 0 }));
  const fs = require("node:fs"), path = require("node:path");
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  const fn = js.split("function remplir(f) {")[1].split("\n  }\n")[0];
  assert.match(fn, /var pli = liensMontres\(voisins\.length, false\);\s*voisins\.slice\(0, pli\.montres\)\.forEach\(puce\);/);
  assert.match(fn, /plus\.textContent = T\("cost\.moreCount", \{ n: pli\.reste \}\);/, "an existing text, eight languages");
  assert.match(fn, /plus\.remove\(\);\s*var premiers = voisins\.slice\(pli\.montres\)\.map\(puce\);\s*if \(premiers\[0\] && premiers\[0\]\.focus\) premiers\[0\]\.focus\(\);/, "unfolded in place, the focus on the first new chip");
  assert.ok(!/voisins\.slice\(0, 24\)/.test(js));
  // The chip that is not a note: plain ink on the well, readable.
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "app.css"), "utf8");
  assert.match(css, /\.mem-lien--plus \{ color: var\(--bn-ink\); border-style: dashed; \}/);
  const hex = (name) => new RegExp("--" + name + ": (#[0-9A-Fa-f]{6})").exec(css)[1];
  const lum = (h) => M.luminanceRelative(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  assert.ok(ratio(hex("bn-ink"), hex("bn-surface-well")) >= 7);
});

test("the ring around a note an assistant touches keeps a visible size on screen", () => {
  const tan = Math.tan(25 * Math.PI / 180), H = 576, px = (w, d) => w * (H / 2) / (d * tan);
  // It was sized in world units: a leaf (radius 2) at the opening view (1232 away) got a 5 to 9 px sprite.
  assert.ok(px(2 * 4.6, 1232) < 5 && px(2 * 9, 1232) < 10);
  assert.ok(close(px(M.echelleAnneau(2, 0, 1232, tan, H), 1232), M.ANNEAU_PX, 1e-6), "appears at its floor");
  assert.ok(close(px(M.echelleAnneau(2, 1, 1232, tan, H), 1232), M.ANNEAU_PX + M.ANNEAU_PX_PLUS, 1e-6), "and still spreads");
  assert.ok(M.ANNEAU_PX >= 40 && M.ANNEAU_PX <= 48 && M.ANNEAU_PX_PLUS >= 20, "34 px of ring and a 2 px line at least");
  assert.ok(M.echelleAnneau(2, 0.5, 1232, tan, H) > M.echelleAnneau(2, 0, 1232, tan, H));
  // From close (a note open, 90 away) the world size is larger than the floor: as before.
  assert.strictEqual(M.echelleAnneau(8, 0, 90, tan, H), 8 * 4.6);
  assert.strictEqual(M.echelleAnneau(8, 1, 90, tan, H), 8 * 9);
  // No camera, odd values: the world size, never NaN.
  assert.strictEqual(M.echelleAnneau(2, 0, 0, 0, 0), 2 * 4.6);
  assert.strictEqual(M.echelleAnneau(NaN, NaN, 100, tan, H) > 0, true);
  assert.strictEqual(M.echelleAnneau(2, 7, 0, 0, 0), 2 * 9, "the step is capped at 1");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  const maj = src.split("function majCibles(t) {")[1].split("\n  }\n")[0];
  assert.match(maj, /o\.anneau\.scale\.setScalar\(echelleAnneau\(r, st\.anneau, dC, tanC, hVue\)\);/);
});

test("note panel: the note's titles, quotes and code blocks get their weight; the text stays what the file says", () => {
  const body = "> Imported\n> src\n\n# Title\n\nText a\ntext b\n## S001 - x\n```sh\n# not a title\nls\n```\n#notitle\n#### deep\n";
  const runs = M.lignesNote(body);
  assert.strictEqual(runs.map((r) => r.s).join(""), body, "joined, the runs are the text, character for character");
  assert.deepStrictEqual(runs.map((r) => r.t), ["quote", "text", "h1", "text", "h2", "code", "text", "h3"]);
  assert.strictEqual(runs[2].s, "# Title\n", "the marks are kept");
  assert.strictEqual(runs[5].s, "```sh\n# not a title\nls\n```\n", "a # inside a fenced block is a comment");
  assert.strictEqual(runs[6].s, "#notitle\n", "no space after the #: not a title");
  assert.strictEqual(runs[7].t, "h3", "deeper titles share the third level");
  assert.deepStrictEqual(M.lignesNote("# A\n# B"), [{ t: "h1", s: "# A\n" }, { t: "h1", s: "# B" }], "two titles in a row stay two runs");
  assert.deepStrictEqual(M.lignesNote(""), []);
  assert.deepStrictEqual(M.lignesNote(null), []);
  assert.deepStrictEqual(M.lignesNote("plain"), [{ t: "text", s: "plain" }]);
  assert.deepStrictEqual(M.lignesNote("~~~\n# x").map((r) => r.t), ["code"], "an unclosed block runs to the end");
  const evil = "# <img src=x onerror=alert(1)>\n<script>x</script>";
  assert.strictEqual(M.lignesNote(evil).map((r) => r.s).join(""), evil);
  const fs = require("node:fs"), path = require("node:path");
  const fn = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8").split("function remplir(f) {")[1].split("\n  }\n")[0];
  assert.match(fn, /lignesNote\(f\.body\)\.forEach\(function\(run\) \{\s*if \(run\.t === "text"\) \{ corps\.appendChild\(document\.createTextNode\(run\.s\)\); return; \}/);
  assert.match(fn, /sp\.textContent = run\.s;/);
  assert.ok(!/innerHTML/.test(fn), "the note is never parsed as HTML");
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "app.css"), "utf8");
  assert.match(css, /\.mem-corps__h \{ font-weight: 700; color: #FFFFFF; \}/);
  assert.match(css, /\.mem-corps__quote \{ color: var\(--bn-ink-dim\); \}/);
});

test("calm graph: a resting thread wears its theme, a thread across themes waits for its note, a hovered note's threads come forward", () => {
  // ecrireNappe: the optional tint replaces the shared colour, thread by thread.
  const pos = new Float32Array(12), col = new Float32Array(16);
  const liens = [{ al: 0.5, t: [0.1, 0.2, 0.3] }, { al: 0.5, t: null }];
  const bouts = () => [{ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }];
  assert.strictEqual(M.ecrireNappe(pos, col, liens, bouts, (l) => l.al, 0.5, 0.6, 0.7, (l) => l.t), 2);
  assert.deepStrictEqual(Array.from(col.slice(0, 3)).map((x) => +x.toFixed(2)), [0.1, 0.2, 0.3], "tinted");
  assert.deepStrictEqual(Array.from(col.slice(8, 11)).map((x) => +x.toFixed(2)), [0.5, 0.6, 0.7], "no tint: the shared colour");
  // filSurvol: a glance — raised, never dimmed; shown for the hovered note even when the threads
  // are hidden at rest, and only for it.
  assert.strictEqual(M.filSurvol(0.006, true), 0.4);
  assert.strictEqual(M.filSurvol(0.07, false), 0.07);
  assert.strictEqual(M.filSurvol(0, true), 0.4, "hidden at rest: hovering a note shows its threads");
  assert.strictEqual(M.filSurvol(0, false), 0, "and nobody else's");
  assert.strictEqual(M.filSurvol(undefined, true), 0.4);
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "public", "app.js"), "utf8");
  const m = /discrets: \{ intra: ([\d.e-]+), inter: ([\d.e-]+), relais: ([\d.e-]+) \}/.exec(src);
  assert.ok(m, "the subtle preset");
  assert.ok(+m[2] > 4e-3 && +m[2] <= +m[1] / 8, "across themes: all but invisible at rest, yet still a thread (so its note can light it)");
  assert.ok(+m[3] <= +m[1], "a sub-theme's fan is no louder than the threads between notes");
  assert.ok(M.filNoteOuverte(+m[2], "a", true) === 0.4, "the open note's cross-theme threads are drawn clearly");
  assert.match(src, /else if \(nappe\) fils = Math\.max\(LIENS_PART_CLAIR, densiteLiens\(nappeNb, rayonPx\)\);/, "Light thins with the density too, with a higher floor");
  assert.match(src, /GRIS_LIEN\.b, teinteFil\);/);
});

test("the keyboard after the palette: back to what had it before, never to nothing", () => {
  const btn = {}, field = {};
  assert.strictEqual(M.focusApresPalette(btn, false, false), true, "a button had the focus before /: it gets it back");
  assert.strictEqual(M.focusApresPalette({}, true, false), false, "nothing had it (<body>): the search field at rest instead");
  assert.strictEqual(M.focusApresPalette(field, false, true), false, "the palette's own field is not 'before'");
  assert.strictEqual(M.focusApresPalette(null, false, false), false);
  // With the field focused at rest, the keys that mean "search" open the palette; the others do not.
  for (const key of ["a", "é", "/", "1", " ", "ArrowDown", "ArrowUp", "Enter", "Backspace"]) assert.strictEqual(M.toucheReveil({ key }), true, key);
  for (const key of ["Tab", "Escape", "Shift", "Control", "Meta", "F5", "ArrowLeft", ""]) assert.strictEqual(M.toucheReveil({ key }), false, key);
  assert.strictEqual(M.toucheReveil({ key: "r", ctrlKey: true }), false, "a browser shortcut stays one");
  assert.strictEqual(M.toucheReveil({ key: "l", metaKey: true }), false);
  assert.strictEqual(M.toucheReveil(null), false);
  // Wiring: Escape and Enter give the focus back; the field at rest does not reopen the palette; the note page can ask for it.
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.doesNotMatch(src, /if \(rendre && champCherche\.blur\) champCherche\.blur\(\);/, "the palette no longer drops the focus on <body>");
  assert.match(src, /if \(!focusPossible\(vers\) \|\| document\.activeElement !== vers\) reposerFocus\(\);/);
  assert.match(src, /champCherche\.addEventListener\("focus", function\(\) \{ if \(!focusRepos\) ouvrirPalette\(\); \}\);/);
  assert.match(src, /restFocus: reposerFocus,/);
  const note = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "note.js"), "utf8");
  assert.match(note, /if \(!a \|\| a === document\.body \|\| card\.contains\(a\)\) \{\s*if \(!\(mg\.stage && mg\.stage\.restFocus && mg\.stage\.restFocus\(\)\)\)/, "a note closed whose origin is gone: the same fallback");
});

test("names on the scene: readable or not drawn, and one name for a burst", () => {
  // A sprite's letters are about 0.6 of its height: every floor gives type of 9 px or more.
  assert.ok(M.NOM_RELAIS_PX_MIN * 0.6 >= 9 && M.NOM_RELAIS_PX_MAX <= 22);
  assert.ok(M.NOM_LISIBLE_PX * 0.6 >= 8 && M.NOM_LISIBLE_PX <= M.NOM_RELAIS_PX_MIN);
  assert.strictEqual(M.nomLisible(3), false, "a dash is not a name");
  assert.strictEqual(M.nomLisible(M.NOM_LISIBLE_PX), true);
  assert.strictEqual(M.nomLisible(NaN), false);
  // pxNom is the inverse of hauteurNom.
  const tan = Math.tan(25 * Math.PI / 180);
  assert.ok(Math.abs(M.pxNom(M.hauteurNom(4.4, 15, 2000, tan, 844), 2000, tan, 844) - 15) < 1e-9);
  assert.strictEqual(M.pxNom(4.4, 0, tan, 844), 0);
  // A small group's name (no floor) seen from afar is below the readable size: dropped.
  assert.strictEqual(M.nomLisible(M.pxNom(M.hauteurNom(4.4, M.pxNomRelais(2), 1500, tan, 844), 1500, tan, 844)), false);
  assert.strictEqual(M.nomLisible(M.pxNom(M.hauteurNom(4.4, M.pxNomRelais(3), 1500, tan, 844), 1500, tan, 844)), true);
  // One name for the notes touched together: the latest; the others are counted.
  assert.strictEqual(M.cibleNommee([]), null);
  assert.strictEqual(M.cibleNommee(null), null);
  assert.deepStrictEqual(M.cibleNommee([{ id: "a", t: 5 }]), { id: "a", autres: 0 });
  assert.deepStrictEqual(M.cibleNommee([{ id: "a", t: 5 }, { id: "c", t: 9 }, { id: "b", t: 7 }]), { id: "c", autres: 2 });
  assert.deepStrictEqual(M.cibleNommee([{ id: "a", t: 5 }, { id: "b", t: 5 }]), { id: "b", autres: 1 }, "a tie goes to the later entry");
  // On the page: only the named note's name shows, the count sits with it, and the other names step aside.
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(src, /o\.nom\.visible = vu && !!nommee && nommee\.id === n\.id/);
  assert.match(src, /majResume\(nommee\.autres\)/);
  assert.match(src, /if \(nomLisible\(px\)\) b = \{/);
  assert.match(src, /if \(cibleVue\) \{/);
  // The name sits above its note, and under it where "above" is the top band (counters, groups, veil).
  assert.strictEqual(M.nomSousLaNote(400, false), false);
  assert.strictEqual(M.nomSousLaNote(120, false), true);
  assert.strictEqual(M.nomSousLaNote(180, true), false, "the phone's band is shorter");
  assert.strictEqual(M.nomSousLaNote(100, true), true);
  assert.strictEqual(M.nomSousLaNote(-40, false), true, "off the top of the stage: under the note too");
  assert.ok(src.includes("if (pointNom.z < 1 && nomSousLaNote((1 - pointNom.y) * hVue / 2, compact())) sens = -1;"));
  assert.ok(src.includes("o.nom.position.set(n.x, n.y + sens * dyN, n.z);"));
});

test("one saved view for every device: a framing from another shape of screen is taken again here, a chosen view is not", () => {
  const pts = [];
  for (let i = 0; i < 200; i++) pts.push({ x: 400 * Math.cos(i), y: 400 * Math.sin(i * 1.7), z: 300 * Math.sin(i * 0.3) });
  const desk = M.cadrage(pts, 50, 1092 / 844), phone = M.cadrage(pts, 50, 390 / 638);
  const view = (e, k, dx) => ({ position: [e.centre[0] + (dx || 0), e.centre[1], e.centre[2] + e.distance * (k || 1)], target: [e.centre[0] + (dx || 0), e.centre[1], e.centre[2]] });
  // Framed on the computer, opened on the phone: both sides were cut off.
  assert.strictEqual(M.vueACadrer(view(desk), phone, false), true);
  // Framed on the phone, opened on the computer: the memory came back small.
  assert.strictEqual(M.vueACadrer(view(phone), desk, false), true);
  // The same screen, or near enough: left alone.
  assert.strictEqual(M.vueACadrer(view(desk), desk, false), false);
  assert.strictEqual(M.vueACadrer(view(desk, 1.2), desk, false), false);
  assert.strictEqual(M.vueACadrer(view(desk, 0.97), desk, false), false);
  // A view this device set itself is the person's own, whatever it shows.
  assert.strictEqual(M.vueACadrer(view(desk), phone, true), false);
  // A view that looks at a corner was chosen: never taken again.
  assert.strictEqual(M.vueACadrer(view(desk, 1, desk.rayon), phone, false), false);
  // Nothing known: nothing done.
  assert.strictEqual(M.vueACadrer(null, phone, false), false);
  assert.strictEqual(M.vueACadrer(view(desk), null, false), false);
  assert.strictEqual(M.vueACadrer({ position: [0, 0, NaN], target: [0, 0, 0] }, phone, false), false);
  assert.strictEqual(M.vueACadrer({ position: [0, 0, 1] }, phone, false), false);
  // memeVue: the view this device noted, give or take the rounding of a save.
  const v = view(desk);
  assert.strictEqual(M.memeVue(v, { position: v.position.map((x) => Math.round(x * 100) / 100), target: v.target.slice() }), true);
  assert.strictEqual(M.memeVue(v, view(desk, 1.01)), false);
  assert.strictEqual(M.memeVue(v, null), false);
  assert.strictEqual(M.memeVue({ position: [1, 2, 3] }, v), false);
  // On the page: framed for this screen and NOT saved (the other device keeps its view); and a
  // fresh layout is framed again every few seconds until it rests, only while nobody moved it.
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "public", "app.js"), "utf8");
  assert.ok(src.includes("if (vueACadrer(c, vueEnsemble(), memeVue(c, notee))) {\n        cadragePrive = true;\n        cadrer(0);"));
  assert.ok(src.includes("if (cadragePrive) cadragePrive = false;\n      else noterVueDepart();"));
  assert.ok(src.includes("ecrireLocal(CLE_VUE_NOTEE, JSON.stringify(v));"));
  assert.ok(src.includes("else if (cadrageAuto && performance.now() - (cadrageHorloge || debutLayout) > (cadrageHorloge ? CADRAGE_SUITE_MS : CADRAGE_MS)) {\n        cadrageHorloge = performance.now();\n        cadrer(900);"));
  assert.ok(src.includes("controles.addEventListener(\"start\", function() {\n    cadrageAuto = false;"), "a gesture ends the automatic framing");
  assert.ok(src.includes("if (cadrageAuto || apresReorganiser) {\n      cadrageAuto = false;\n      apresReorganiser = false;\n      cadrer(900);"), "the last framing is taken when the layout rests");
});
