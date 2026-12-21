"use strict";
/**
 * Refusal reasons as codes (0.7.11). Validators write plain English sentences (kept as the fallback
 * and for the logs); the page words them in its own language from a code + params, like
 * `errorCodes` already does for regroup/tidy. Rather than thread a code through every
 * `errors.push`, the English sentences are matched here against ONE catalog of templates:
 * "part {n}: "title" must be one short line" → { code: "part-title", params: { n: "2" } }.
 * public/i18n/<lang>.json carries the same template under `ai.err.<code>` (a test checks that
 * the English file equals this catalog, so English output stays byte-identical).
 * A message that matches nothing keeps its English text (classify → null).
 */
const TEMPLATES = {
  // The AI's raw answer
  "ai-empty": "the AI returned an empty answer",
  "ai-not-object": "the AI's answer is not a JSON object",
  "ai-bad-json": "the AI's answer is not valid JSON",
  "not-object": "the answer is not a JSON object",
  "unknown-key": "unknown key \"{key}\"",
  "validation-error": "validation error: {msg}",
  "archive-prepare": "cannot prepare the archive: {msg}",
  // Split proposal
  "summary-empty": "\"summary\" must be a non-empty string",
  "summary-large": "\"summary\" is too large",
  "parts-range": "\"parts\" must be a list of 1 to {max} notes",
  "linkupdates-max": "\"linkUpdates\" must be a list of at most {max} items",
  "notes-string": "\"notes\" must be a string",
  "part-not-object": "part {n} is not an object",
  "part-unknown-key": "part {n}: unknown key \"{key}\"",
  "part-title": "part {n}: \"title\" must be one short line",
  "part-file": "part {n}: \"file\" must be a plain file name ending in .md (letters, digits, . _ -), no folder",
  "part-name": "part {n}: \"{file}\" is not a valid note name",
  "part-original": "part {n}: \"{file}\" is the original note itself",
  "part-replace": "part {n}: \"{file}\" would replace the existing note \"{slug}\"",
  "part-twice": "part {n}: \"{file}\" is used twice",
  "part-exists": "part {n}: a file \"{rel}\" already exists",
  "part-content-empty": "part {n}: \"content\" must be a non-empty string",
  "part-content-large": "part {n}: \"content\" is too large",
  "part-frontmatter": "part {n}: \"content\" must not include frontmatter (memglow writes it)",
  "summary-nolink": "the summary does not link to [[{slug}]]",
  "secret-unknown": "unknown hidden-line marker ⟦memglow-secret-{k}⟧",
  "secret-count": "hidden line {k} appears {c} times (must be once)",
  "secret-missing": "hidden line {k} is missing",
  "secret-alone": "a hidden-line marker must stay alone on its line",
  "lines-missing": "{n} line(s) of the original note are missing from the proposal, e.g.: {examples}",
  "lu-shape": "link update {n}: must be {\"note\", \"from\", \"to\"}",
  "lu-note": "link update {n}: \"{note}\" is not a note that links to the original",
  "lu-from": "link update {n}: \"from\" must be a [[link]] to {id}",
  "lu-to": "link update {n}: \"to\" must be a [[link]] to one of the new parts",
  "note-unreadable": "note \"{id}\" cannot be read",
  "note-changed": "note \"{id}\" changed since the request: ask again",
  "lu-missing": "link update: \"{from}\" is not in note \"{id}\"",
  "too-large": "{rel} would be too large",
  // Regroup
  "group-change": "\"{key}\": changing or renaming a group is not allowed — a regroup only changes sub-themes inside the group",
  "subtheme-format": "\"subtheme\" must be a lower-case id: letters, digits and dashes (e.g. \"ops\")",
  "moves-range": "\"moves\" must be a list of 1 to {max} notes",
  "move-not-object": "move {n} is not an object",
  "move-group-key": "move {n}: \"{key}\": changing a note's group is not allowed",
  "move-unknown-key": "move {n}: unknown key \"{key}\"",
  "move-note": "move {n}: \"{note}\" is not one of the notes memglow suggested",
  "move-twice": "move {n}: \"{note}\" is listed twice",
  "move-folder": "move {n}: folder \"{folder}\" is not one of the folders of this group",
  "text-change": "\"{note}\": its text would change",
  "theme-change": "\"{note}\": its \"theme\" line would change",
  "leave-group": "\"{note}\" would leave its group \"{group}\" (it would land in \"{to}\")",
  "land-twice": "move {n}: two notes would land on {rel}",
  "land-exists": "move {n}: {rel} already exists — memglow never replaces a file",
  // Tidy / index trim
  "remove-list": "\"remove\" must be a list of at most {max} items",
  "remove-item": "each item of \"remove\" must be {\"id\", \"links\"}",
  "unknown-id": "unknown id \"{id}\"",
  "listed-twice": "\"{id}\" is listed twice",
  "links-list": "\"{id}\": \"links\" must be a list",
  "not-candidate": "\"{id}\": \"{link}\" is not one of its candidate links",
  // Archive
  "arch-none": "no section chosen",
  "arch-badref": "bad section reference",
  "arch-chosen-twice": "section {key} chosen twice",
  "note-not-found": "note \"{id}\" not found",
  "arch-no-theme": "note \"{id}\" has no theme of its own: its sections cannot go to a same-theme archive",
  "arch-in-archive": "note \"{id}\" is already in the archive folder",
  "arch-section-changed": "a section of \"{id}\" changed since it was listed: refresh and choose again",
  "arch-name-clash": "a note named \"{clash}\" already exists ({where}): the archive note {file} would take its name",
  "arch-sum-clash": "a note named \"{clash}\" already exists ({where}): the archive summary {file} would take its name",
  "file-unreadable": "{rel} exists but cannot be read",
  "arch-not-archive": "{rel} exists and is not a memglow archive note: memglow never overwrites it",
  "arch-not-summary": "{rel} exists and is not a memglow archive summary: memglow never overwrites it",
  "arch-other-theme": "{rel} belongs to another theme (\"{other}\"), not \"{theme}\"",
  "arch-heading": "a section titled \"{heading}\" is already in {rel}: rename one of them first",
  "arch-only-new": "only new and modified files are allowed",
  "arch-bad-path": "bad path {path}",
  "arch-outside": "{rel} is outside the notes folder",
  "arch-file-twice": "{rel} appears twice",
  "arch-overwrite": "{rel} already exists: it would be overwritten",
  "arch-plan-changed": "{rel} changed since the plan was made",
  "arch-fm": "{rel}: its frontmatter would change",
  "arch-stub": "{rel}: the \"Archived:\" line for \"{heading}\" is missing or repeated",
  "arch-lost": "{rel}: content would be lost or changed (the original cannot be rebuilt exactly from the note and its archived sections)",
  "arch-no-change": "no change planned for \"{id}\"",
  "arch-append": "{rel}: existing archive content would be changed (only appending is allowed)",
  "arch-not-flag": "{rel}: not marked as a memglow archive note",
  "arch-theme": "{rel}: theme \"{theme}\" is not the theme \"{want}\" of {note} (sections stay in their theme)",
  "arch-once": "{rel}: section \"{heading}\" of {note} is not there exactly once, word for word (content would be lost)",
  // Protected groups (lib/zones.js)
  "zone-create": "{rel} would be created in the group \"{after}\" instead of \"{from}\" — \"{prot}\" is a protected group",
  "zone-add": "{rel} would be added to the protected group \"{after}\" from outside it",
  "zone-move": "{rel} would move from the group \"{before}\" to \"{after}\" — protected groups never change",
  "zone-theme": "{rel}: the \"theme\" line of a note in the protected group \"{before}\" must not change",
  "zone-delete": "{rel} would be removed — notes are never deleted",
  "zone-out": "{rel} would move out of the protected group \"{group}\"",
};
/** Wording of a message the server prefixes (the prefix is its own entry: ai.err.via-<name>). */
const PREFIXES = { "protected-groups": "protected groups: " };
const VIA_TEMPLATES = { "via-protected-groups": "protected groups: {reason}" };

const COMPILED = Object.keys(TEMPLATES).map((code) => {
  const names = [];
  const src = TEMPLATES[code].split(/(\{\w+\})/).map((p) => {
    const m = /^\{(\w+)\}$/.exec(p);
    if (m) { names.push(m[1]); return "([\\s\\S]*?)"; }
    return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("");
  return { code, names, re: new RegExp("^" + src + "$") };
});

function classifyPlain(text) {
  for (const c of COMPILED) {
    const m = c.re.exec(text);
    if (m) { const params = {}; c.names.forEach((n, i) => { params[n] = m[i + 1]; }); return { code: c.code, params }; }
  }
  return null;
}
/** An English refusal sentence → { code, params[, via] }, or null (the page then shows the English). */
function classify(text) {
  const s = String(text == null ? "" : text);
  for (const via of Object.keys(PREFIXES)) {
    if (s.startsWith(PREFIXES[via])) {
      const inner = classifyPlain(s.slice(PREFIXES[via].length));
      return inner ? Object.assign(inner, { via }) : null;
    }
  }
  return classifyPlain(s);
}
/** `errors` + the codes the validator already gave (same order) → one code per error, null when none. */
function codesFor(errors, given) {
  return (errors || []).map((t, i) => (given && given[i]) || classify(t));
}

module.exports = { TEMPLATES, VIA_TEMPLATES, classify, codesFor };
