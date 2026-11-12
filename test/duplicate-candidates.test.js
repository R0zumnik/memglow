"use strict";
// lib/duplicate-candidates.js — the lexical pre-filter kept from the old AI duplicates worker (0.6.0).
const test = require("node:test");
const assert = require("node:assert");
const dup = require("../lib/duplicate-candidates");

test("findDuplicatePairs: cheap title/description overlap, deduped, ranked", () => {
  const notes = [
    { id: "coffee-a", label: "Espresso Grind Timing Notes", description: "Grind size and timing notes for espresso brewing" },
    { id: "coffee-b", label: "Espresso Grind Timing Guide", description: "Grind size and timing guide for espresso brewing" },
    { id: "unrelated-note", label: "Unrelated Note", description: "garden watering schedule" },
  ];
  const pairs = dup.findDuplicatePairs(notes);
  assert.ok(pairs.some((p) => [p.a, p.b].sort().join() === ["coffee-a", "coffee-b"].sort().join()));
  assert.ok(!pairs.some((p) => p.a === "unrelated-note" || p.b === "unrelated-note"));
});

test("findDuplicatePairs (0.5.5 bug fix): tighter than the duplicateHint lever's own thresholds — a weak, merely-generic overlap no longer matches", () => {
  // feedback-latitude-and-caring vs project-gadgets-v04-strategy (the real-KB false positive):
  // generic words only ("notes", "project", "feedback") never clear MIN_SHARED/MIN_COVERAGE now.
  const notes = [
    { id: "feedback-latitude-and-caring", label: "Feedback: autonomy and safety", description: "Notes on project feedback about autonomy and safety concerns" },
    { id: "project-gadgets-v04-strategy", label: "Project memglow v0.4 strategy", description: "Notes on project roadmap and release strategy" },
  ];
  const pairs = dup.findDuplicatePairs(notes);
  assert.deepStrictEqual(pairs, []);
});

test("findDuplicatePairs (0.5.5 bug fix): ignores generic words (memglow, project, note, dates, bare numbers) in the overlap — the real-KB false positive no longer matches even with those words shared", () => {
  const notes = [
    { id: "feedback-latitude-and-caring", label: "Feedback: autonomy and safety", description: "Notes on the memglow project, dated 2026-09-01, entry 2" },
    { id: "project-gadgets-v04-strategy", label: "Project memglow v0.4 strategy", description: "Notes on the memglow project, dated 2026-09-02, entry 3" },
  ];
  // Every shared word here ("notes", "memglow", "project", "dated", the dates/numbers) is
  // generic — with them filtered out, there is nothing left to share.
  assert.deepStrictEqual(dup.findDuplicatePairs(notes), []);
});

test("findDuplicatePairs (0.5.5 bug fix): requires the SAME declared theme when BOTH notes set one — a strong word overlap is not enough across declared themes", () => {
  const notes = [
    { id: "reference-ha-automations", label: "Home Assistant Automations Reference", description: "Automation triggers conditions blueprints scripts entities devices reference", theme: "home-assistant" },
    { id: "project-automations-journal", label: "Automations Journal Project", description: "Automation triggers conditions blueprints scripts entities devices, project journal", theme: "project" },
  ];
  assert.deepStrictEqual(dup.findDuplicatePairs(notes), [], "different declared themes: excluded outright, whatever the word overlap");
  // 0.5.6: same theme is no longer enough on its own either — their titles only share
  // "automations" (1 word), so the SAME declared subtheme is what now clears the pair.
  const sameTheme = notes.map((n) => ({ ...n, theme: "home-assistant", subtheme: "automations" }));
  assert.strictEqual(dup.findDuplicatePairs(sameTheme).length, 1, "same theme + same subtheme: the pair is found as before");
  const sameThemeNoSubtheme = notes.map((n) => ({ ...n, theme: "home-assistant" }));
  assert.deepStrictEqual(dup.findDuplicatePairs(sameThemeNoSubtheme), [], "0.5.6: same theme alone, no subtheme match and < 2 shared title words — no longer enough");
});

test("findDuplicatePairs (0.5.6 bug fix): a feedback/* note is NEVER paired with a project/* one, whatever they share", () => {
  const notes = [
    { id: "feedback-latitude-boundaries", label: "Autonomy boundaries feedback", description: "the owner's feedback on autonomy, scope and decision boundaries for the project", theme: "work", subtheme: "process" },
    { id: "project-gadgets-v04-strategy", label: "Autonomy boundaries project strategy", description: "Strategy notes on autonomy, scope and decision boundaries for the project", theme: "work", subtheme: "process" },
  ];
  // Both the same declared theme AND subtheme, and a strong title overlap — every other gate
  // would pass this pair; the feedback/project family guard alone must still rule it out.
  assert.deepStrictEqual(dup.findDuplicatePairs(notes), []);
  assert.strictEqual(dup.familyOf("feedback-latitude-boundaries"), "feedback");
  assert.strictEqual(dup.familyOf("project-gadgets-v04-strategy"), "project");
  assert.strictEqual(dup.neverPaired("feedback-latitude-boundaries", "project-gadgets-v04-strategy"), true);
});

test("findDuplicatePairs (0.5.6 bug fix): two project/* notes sharing only the broad theme 'project' (and, here, an identical masked-secret placeholder — both mention tokens/secrets so maskSecrets collapses their whole id+label+description line the same way, a real false-positive source on its own), different subthemes and no real title overlap, are no longer paired", () => {
  const notes = [
    { id: "project-gadgets-v04-strategy", label: "Memglow v0.4 strategy", description: "Strategy covering memglow api token rotation and secrets handling for the project", theme: "project", subtheme: "memglow" },
    { id: "project-acme-portal-tile-links-keys", label: "R0zumnik hub bento shares and secrets", description: "How the r0zumnik project hub shares bento config and secrets handling", theme: "project", subtheme: "r0zumnik" },
  ];
  // 0.6.1: the masked placeholder leaves only 4 significant words, below MIN_SHARED (6) — excluded
  // even with the same subtheme.
  const sameSubtheme = notes.map((n) => ({ ...n, subtheme: "shared-infra" }));
  assert.strictEqual(dup.findDuplicatePairs(sameSubtheme).length, 0, "0.6.1: too few shared words");
  // With their REAL, different subthemes and titles that share nothing, the new guard excludes it.
  assert.deepStrictEqual(dup.findDuplicatePairs(notes), [], "different subthemes, no title overlap: no longer paired");
});

test("findDuplicatePairs (0.5.8 bug fix): never pairs two notes of the same split family — one slug is a '-'-bounded prefix of the other's", () => {
  const notes = [
    { id: "project-acme-programmes-nordics", label: "Acme programmes Nordics", description: "Acme programmes for the Nordics" },
    { id: "project-acme-programmes-nordics-lumen-market-decks", label: "Acme programmes Nordics Lumen", description: "Acme programmes for the Nordics Lumen" },
  ];
  // Sanity: every pre-existing gate here (shared words, coverage, title overlap) already
  // passes this pair on its own — only the new split-family guard rules it out.
  assert.deepStrictEqual(dup.findDuplicatePairs(notes), []);
  assert.strictEqual(dup.sameSplitFamily("project-acme-programmes-nordics", "project-acme-programmes-nordics-lumen-market-decks"), true);
  assert.strictEqual(dup.sameSplitFamily("coffee-a", "coffee-abc"), false, "no '-' boundary: not a split family by id alone");
});

test("findDuplicatePairs (0.5.8 bug fix): never pairs two notes sharing the same declared part_of when one slug starts with the other's (even without a '-' boundary)", () => {
  const withPartOf = [
    { id: "alpha", label: "Alpha project beta notes shared gamma delta epsilon zeta eta", description: "Alpha project beta notes shared gamma delta epsilon zeta eta", partOf: "hub-x" },
    { id: "alphabeta", label: "Alpha project beta notes shared gamma delta epsilon zeta eta extra", description: "Alpha project beta notes shared gamma delta epsilon zeta eta extra", partOf: "hub-x" },
  ];
  assert.deepStrictEqual(dup.findDuplicatePairs(withPartOf), [], "same part_of + slug-prefix: excluded");
  const noPartOf = withPartOf.map((n) => ({ ...n, partOf: null }));
  assert.strictEqual(dup.findDuplicatePairs(noPartOf).length, 1, "without a shared part_of, the id-prefix alone (no '-' boundary) is NOT enough to exclude");
  const differentPartOf = [{ ...withPartOf[0], partOf: "hub-x" }, { ...withPartOf[1], partOf: "hub-y" }];
  assert.strictEqual(dup.findDuplicatePairs(differentPartOf).length, 1, "different part_of: not the same split family either");
});

test("significantWordsOf: drops GENERIC_WORDS and bare numbers/dates, keeps everything else", () => {
  const words = dup.significantWordsOf({ id: "x", label: "Espresso memglow 2026-09-01 Project Notes", description: "42 grind" });
  assert.ok(words.includes("espresso") && words.includes("grind"));
  assert.ok(!words.includes("memglow") && !words.includes("project") && !words.includes("notes"));
  assert.ok(!words.some((w) => /^\d+$/.test(w) || /^\d{4}-\d{2}-\d{2}$/.test(w)));
});

test("findDuplicatePairs (0.6.1): hub siblings, hub/part and 4-shared-word pairs are never reported; a real duplicate is", () => {
  const hub = "reference-family-papers-and-records-filing-map";
  const d = "Scanned photo lot of the family administrative documents archive map for the household";
  const sib = (n) => ({ id: `${hub}-photo-lot-${n}`, label: `Archive map photo lot ${n}`, description: d, partOf: hub, tokens: 50 });
  assert.deepStrictEqual(dup.findDuplicatePairs([sib(1), sib(4)]), []);
  assert.deepStrictEqual(dup.findDuplicatePairs([sib(1), { id: hub, label: "Archive map", description: d, tokens: 50 }]), []);
  // same long slug prefix equal to a hub slug, even without a declared partOf on the notes
  assert.deepStrictEqual(dup.findDuplicatePairs([
    { id: hub + "-photo-lot-1", label: "Archive map photo lot", description: d, tokens: 5 },
    { id: hub + "-scans-b", label: "Archive map photo lot", description: d, tokens: 5 },
    { id: "x", label: "x", description: "y", partOf: hub, tokens: 1 }]), []);
  const ha = "Heating alarmo script archived yaml cleanup audit lot home assistant";
  assert.deepStrictEqual(dup.findDuplicatePairs([
    { id: "project-nx-audit-2026-11-tidying-set-b-outdated-yaml-heating-beeper-script", label: "Heating alarmo script", description: ha, partOf: "project-nx-audit-2026-11", tokens: 9 },
    { id: "project-nx-audit-2026-11-tidying-set-b-outdated-yaml-ac-beeper-script", label: "AC alarmo script", description: ha, partOf: "project-nx-audit-2026-11", tokens: 9 }]), []);
  assert.deepStrictEqual(dup.findDuplicatePairs([
    { id: "project-gadgets-v04-strategy", label: "Memglow v04 strategy backlog bugs", description: "strategy backlog bugs release", tokens: 9 },
    { id: "project-gadgets-backlog-bugs", label: "Memglow backlog bugs strategy", description: "backlog bugs strategy release roadmap", tokens: 9 }]), []);
  const g = "espresso grinder calibration burr timing dosing brewing temperature extraction";
  const pairs = dup.findDuplicatePairs([
    { id: "coffee-grinder-a", label: "Espresso grinder calibration", description: g, partOf: "hub-one", tokens: 9 },
    { id: "coffee-grinder-b", label: "Espresso grinder calibration", description: g, partOf: "hub-two", tokens: 9 }]);
  assert.strictEqual(pairs.length, 1);
});
