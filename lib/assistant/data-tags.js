"use strict";
/**
 * Notes are given to the AI between two tags (<note> … </note>), and its instructions say that what
 * lies between them is data. A note that holds the closing tag itself would end the block early and
 * put its next lines outside. Its text cannot be changed (the answer is checked word for word
 * against it): the tags are renamed instead, in the prompt and in the instructions, to a name the
 * data cannot know.
 */
const crypto = require("crypto");

/** The names to use for `tags`, given everything that goes between them. → { note: "note" | "note-3f…" } */
function dataTags(tags, ...data) {
  const taken = tags.some((t) => data.some((d) => new RegExp("<[\\s/]*" + t + "\\b", "i").test(String(d || ""))));
  const end = taken ? "-" + crypto.randomBytes(8).toString("hex") : "";
  return Object.fromEntries(tags.map((t) => [t, t + end]));
}

/** The instructions with the same names. */
function withTags(system, names) {
  return Object.entries(names).reduce((s, [t, name]) => (t === name ? s : s.split(`<${t}>`).join(`<${name}>`).split(`</${t}>`).join(`</${name}>`)), system);
}

module.exports = { dataTags, withTags };
