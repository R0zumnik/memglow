"use strict";
// Synthetic fixture for `memglow eval` (test/eval-loop.test.js, docs/EVAL.md): a small invented
// household memory — no real note, no real query. makeEvalKb() writes it to a temp folder;
// test/fixtures/eval/episodes.jsonl holds the matching invented episodes and
// test/fixtures/eval/baseline.json the scorecard the regression gate compares with.
//
//   node test/fixtures/eval-kb.js --save-baseline     rewrite baseline.json from the current code
//                                                     (only after a change you decided to KEEP)
const fs = require("fs");
const os = require("os");
const path = require("path");

const NOW = Date.parse("2026-06-01T12:00:00Z");
const THRESHOLD = 700;

const fm = (o) => "---\n" + Object.entries(o).map(([k, v]) => `${k}: ${Array.isArray(v) ? "[" + v.join(", ") + "]" : v}`).join("\n") + "\n---\n\n";
const note = (slug, meta, body) => fm({ title: slug, type: "note", permalink: `main/memory/${slug}`, ...meta }) + body.trim() + "\n";
const filler = (topic, n) => Array.from({ length: n }, (_, i) => `- ${topic} step ${i + 1}: checked the ${topic} setting, wrote down the value and the reason it was changed.`).join("\n");

const NOTES = {
  "memory/MEMORY.md": note("MEMORY", {}, `# Memory index

## home
- [[project-heating]] — heating of the Maple house: boiler, thermostats, schedule
- [[project-garden-irrigation]] — drip irrigation and the rain sensor
- [[project-solar-panels]] — solar panels on the barn roof
- [[project-renovation-journal]] — renovation journal, room by room

## tech
- [[reference-network-router]] — router, wifi and VLANs
- [[reference-backup-nas]] — NAS backups and the off-site copy

## family
- [[user-family-profile]] — who lives in the house
- [[reference-recettes-cuisine]] — recettes de cuisine de la famille
- [[reference-insurance-contracts]] — insurance contracts and renewal dates

## work
- [[feedback-language-rule]] — dashboards are written in English only
- [[project-bike-repair]] — bike workshop notes
- [[project-car-maintenance]] — car service log`),
  "memory/home/project-heating.md": note("project-heating", { theme: "home", description: "Heating of the Maple house: hub for the boiler, thermostats and schedule", tags: ["heating", "home"] }, `Hub for everything about heating.

## Parts
- [[project-heating-boiler]] — gas boiler settings and flow temperature
- [[project-heating-thermostats]] — room thermostats and radiator valves
- [[project-heating-schedule]] — weekly schedule and holiday mode`),
  "memory/home/project-heating-boiler.md": note("project-heating-boiler", { theme: "home", part_of: "project-heating", description: "Gas boiler settings, flow temperature and the mixing valve" }, `Up: [[project-heating]] — the boiler.

## Flow temperature
The flow temperature is capped at 55 degrees; the mixing valve of the floor circuit opens at 35.

## Error codes
F28 means the burner failed to ignite: reset once, then call the plumber.`),
  "memory/home/project-heating-thermostats.md": note("project-heating-thermostats", { theme: "home", part_of: "project-heating", description: "Room thermostats and radiator valves" }, `Up: [[project-heating]] — thermostats.

## Radiator valves
The towel rail in the bathroom has a zigbee valve; the kids room uses a wall thermostat.

## Presets
Comfort is 20.5 degrees, eco 18, away 15.`),
  "memory/home/project-heating-schedule.md": note("project-heating-schedule", { theme: "home", part_of: "project-heating", description: "Weekly heating schedule and holiday mode" }, `Up: [[project-heating]] — schedule.

## Weekly schedule
Weekdays: comfort from 06:30 to 08:00 and from 17:00 to 22:00. Weekend: comfort all day.

## Holiday mode
Holiday mode keeps every room at the away preset until the return date.`),
  "memory/home/project-garden-irrigation.md": note("project-garden-irrigation", { theme: "home", description: "Drip irrigation, valves and the rain sensor", tags: ["garden"] }, `## Valves
Four zones: vegetable beds, hedge, lawn, greenhouse. The pump is in the garden shed.

## Rain sensor
Watering is skipped when the rain sensor reports more than 4 mm in the last day.`),
  "memory/home/project-solar-panels.md": note("project-solar-panels", { theme: "home", description: "Solar panels on the barn roof, inverter and production", tags: ["energy"] }, `## Inverter
The inverter reports production every five minutes; the electricity meter counts the surplus sold.

## Cleaning
Panels are rinsed in spring, never with a pressure washer.`),
  "memory/tech/reference-network-router.md": note("reference-network-router", { theme: "tech", description: "Router, wifi networks and VLANs", tags: ["network"] }, `## Wifi
Two networks: one for the family, one for guests. Cameras sit on their own VLAN.

## Firewall
Inbound traffic is dropped; the VPN is the only way in from outside.`),
  "memory/tech/reference-backup-nas.md": note("reference-backup-nas", { theme: "tech", description: "NAS backups, snapshots and the off-site copy", tags: ["backup", "nas"] }, `## Snapshots
Hourly snapshots are kept for two days, daily ones for a month.

## Off-site copy
An encrypted archive leaves every night for the off-site storage; the encryption key is in the safe.`),
  "memory/family/user-family-profile.md": note("user-family-profile", { theme: "family", description: "Who lives in the Maple house" }, `Two adults and two children live in the Maple house, plus a cat.

## Preferences
Dinner is at 19:30. Nobody likes coriander.`),
  "memory/family/reference-recettes-cuisine.md": note("reference-recettes-cuisine", { theme: "family", description: "Recettes de cuisine de la famille", tags: ["cuisine"] }, `## Tarte aux pommes
Pâte brisée, six pommes, cuisson quarante minutes au four.

## Soupe de courge
Courge rôtie, bouillon de légumes, crème, noix de muscade.`),
  "memory/family/reference-insurance-contracts.md": note("reference-insurance-contracts", { theme: "family", description: "Insurance contracts: home, car, renewal dates" }, `## Home
The home contract renews in March; the claim number for the storm damage is kept here.

## Car
The car contract renews in September.`),
  "memory/work/feedback-language-rule.md": note("feedback-language-rule", { theme: "work", description: "Rule: dashboards are written in English only" }, `Dashboards and their labels are written in English only, whatever language the request came in.`),
  "memory/work/project-bike-repair.md": note("project-bike-repair", { theme: "work", description: "Bike workshop: brakes, chain, tyres" }, `## Brakes
Disc brake pads are replaced below one millimetre.

## Chain
The chain is measured every thousand kilometres.`),
  "memory/work/project-car-maintenance.md": note("project-car-maintenance", { theme: "work", description: "Car service log: oil, tyres, inspection" }, `## Service log
Oil change every fifteen thousand kilometres; winter tyres go on in November.

## Inspection
The next inspection is due in two years.`),
  // A long, dated journal: over the split threshold, and with sections old enough to archive.
  "memory/home/project-renovation-journal.md": note("project-renovation-journal", { theme: "home", description: "Renovation journal of the Maple house, room by room" }, `Journal of the works, newest last.

## 2025-01-10 Kitchen
${filler("kitchen", 9)}

## 2025-03-22 Bathroom
${filler("bathroom", 9)}

## 2025-09-05 Attic insulation
${filler("attic", 9)}

## 2026-04-18 Barn roof
${filler("barn", 9)}

## 2026-05-20 Garden shed
${filler("shed", 9)}`),
  "memory/archive/project-old-shed.md": note("project-old-shed", { theme: "archive", description: "The old garden shed, demolished" }, `The old shed was demolished; its heating and irrigation notes are obsolete.`),
};

/** makeEvalKb() → { root, cleanup() }. Every file gets the same, fixed modification time. */
function makeEvalKb() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-eval-kb-"));
  const at = new Date(NOW - 86400000);
  for (const [rel, text] of Object.entries(NOTES)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    fs.utimesSync(abs, at, at);
  }
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const EPISODES = path.join(__dirname, "eval", "episodes.jsonl");
const BASELINE = path.join(__dirname, "eval", "baseline.json");

/** The fixture run both the test and --save-baseline make: same set, same clock, same threshold. */
function runFixtureEval() {
  const { runEval } = require("../../lib/eval");
  const { readEvalSet } = require("../../lib/eval/extract");
  const kb = makeEvalKb();
  try { return runEval({ kb: kb.root, episodes: readEvalSet(EPISODES).episodes, setName: "fixture", thresholdTokens: THRESHOLD, now: NOW, env: {} }); }
  finally { kb.cleanup(); }
}

if (require.main === module) {
  const { card } = runFixtureEval();
  if (process.argv.includes("--save-baseline")) {
    delete card.latency; // the machine's, not the code's
    fs.writeFileSync(BASELINE, JSON.stringify(card, null, 2) + "\n");
    console.log(`baseline written to ${BASELINE}`);
  } else console.log(require("../../lib/eval/scorecard").summary(card));
}

module.exports = { makeEvalKb, runFixtureEval, NOTES, NOW, THRESHOLD, EPISODES, BASELINE };
