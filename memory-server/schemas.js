"use strict";
/**
 * memglow memory server — the `tools/list` contract. Tool names, argument names, types, defaults
 * and enums follow basic-memory's published tool contract so that existing clients, hooks and the
 * memglow MCP proxy keep working unchanged; every description here is memglow's own.
 */

// 0.7.1 token diet: tools/list is paid at EVERY session start, so a parameter is listed only when
// the model can do something with it. Short forms:
const S = (description, extra = {}) => ({ type: "string", ...(description ? { description } : {}), ...extra });
const I = (def, description, extra = {}) => ({ type: "integer", ...(def !== undefined ? { default: def } : {}), ...(description ? { description } : {}), ...extra });
const B = (description) => ({ type: "boolean", ...(description ? { description } : {}) });
const LIST = (description) => ({ type: "array", items: { type: "string" }, ...(description ? { description } : {}) });
const OBJ = (description) => ({ type: "object", description });
// The enum says it all ("text" readable / "json" structured) — no per-tool description.
const fmt = (def = "text") => ({ type: "string", enum: def === "json" ? ["json", "text"] : ["text", "json"], default: def });

/**
 * 0.7.1 — arguments every tool still ACCEPTS but `tools/list` no longer shows (the server never
 * validated arguments against the listed schema, and the listed schemas no longer say
 * `additionalProperties: false`, so a client that checks arguments itself lets them through too):
 *  - basic-memory compatibility arguments that are ignored here (one project, one workspace);
 *  - arguments only a program uses (`output_format` on the write / index tools, the paging of
 *    read_note's "closest notes" list, `include_frontmatter` for read_note's JSON answer);
 *  - search_notes' `tags`, `status` and `note_types`: `metadata_filters` says the same;
 *  - also still accepted everywhere: an explicit null for an optional argument, a string for
 *    build_context `depth`, "a,b" for `tags`, a string or a list for recent_activity `type`.
 * Kept here as the contract (test/token-diet-071.test.js calls each tool with them).
 */
const UNLISTED_ARGS = {
  delete_note: ["project", "project_id", "output_format"],
  read_content: ["project", "project_id"],
  build_context: ["project", "project_id"],
  recent_activity: ["project", "project_id", "depth"],
  // tags, status, note_types: three ways to say what `metadata_filters` (and `tag:name` in the
  // query) already say; none was used once in 257 real searches (docs/LOOP-JOURNAL-TOKENS.md, round 7).
  search_notes: ["project", "project_id", "search_all_projects", "min_similarity", "tags", "status", "note_types"],
  read_note: ["project", "project_id", "page", "page_size", "include_frontmatter"],
  view_note: ["project", "project_id"],
  write_note: ["project", "project_id", "workspace", "output_format"],
  list_directory: ["project", "project_id", "output_format"],
  edit_note: ["project", "project_id", "workspace", "output_format"],
  move_note: ["project", "project_id", "output_format"],
  memory_core: ["output_format"],
  memory_index_level: ["output_format"],
};

const wrapSchema = (anyOf) => ({ type: "object", properties: { result: { anyOf } }, required: ["result"], "x-fastmcp-wrap-result": true });
const OUT_TEXT_OR_OBJECT = { type: "object", properties: { result: {} }, required: ["result"], "x-fastmcp-wrap-result": true };
const OUT_LIST = { type: "object", properties: { result: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["result"], "x-fastmcp-wrap-result": true };

const RO = () => ({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
const RW = (destructive) => ({ readOnlyHint: false, destructiveHint: destructive, openWorldHint: false });

function tool(name, title, description, properties, required, annotations, outputSchema = OUT_TEXT_OR_OBJECT) {
  const inputSchema = { type: "object", properties };
  if (required && required.length) inputSchema.required = required;
  const t = { name, title, description, inputSchema, annotations };
  if (outputSchema) t.outputSchema = outputSchema;
  return t;
}

const ID = "Permalink, title or memory:// URL.";

const TOOLS = [
  tool("basic_memory_diagnostics", "Memory Server Diagnostics",
    "Diagnostics of the memglow memory server: version, notes folder, number of notes indexed, index age, files skipped (with why), whether file watching is active. Read-only, never shows note contents or secrets.",
    {}, null, RO(), null),

  tool("delete_note", "Delete Note",
    "Delete a note, or every note of a directory (is_directory=true). Files move to .trash/, never indexed.",
    {
      identifier: S("Permalink, title or directory path."),
      is_directory: B(),
    }, ["identifier"], RW(true)),

  tool("read_content", "Read Content",
    "Read a file of the knowledge base exactly as stored (Markdown with its frontmatter, or another text file), by path, permalink or memory:// URL. Returns type, text, content type and encoding.",
    {
      path: S("File path (folder/note.md), permalink (folder/note) or memory:// URL."),
    }, ["path"], RO(), { type: "object", additionalProperties: true }),

  tool("build_context", "Build Context",
    "A note and what it links to: observations, relations and related notes. JSON by default, output_format=\"text\" for compact Markdown.",
    {
      url: S("Permalink or memory:// URL (folder/* for a pattern)."),
      depth: I(1, "Link hops (1-3)."),
      timeframe: S("Related notes updated within: 24h, 2 weeks, 2026-01-01…", { default: "7d" }),
      page: I(1),
      page_size: I(10, "Max 50."),
      max_related: I(10, "Max 100."),
      output_format: fmt("json"),
    }, ["url"], RO()),

  tool("recent_activity", "Recent Activity",
    "Notes updated within `timeframe`, newest first.",
    {
      timeframe: S("24h, \"last week\", yesterday, 2026-01-01…", { default: "7d" }),
      type: S("entity (default), observation or relation."),
      page: I(1),
      page_size: I(10, "Max 100."),
      output_format: fmt("text"),
    }, null, RO(),
    wrapSchema([{ type: "string" }, { type: "array", items: { type: "object", additionalProperties: true } }])),

  tool("search_notes", "Search Notes",
    "Search the notes: words, \"phrases\", AND, OR, NOT / -word, prefix*, tag:name. Accents folded, the title counts most. Paginated.",
    {
      query: S("Optional when a filter is given."),
      search_type: S("text (default); title or permalink for an exact, prefix or * pattern lookup (falls back to partial title matches when nothing matches exactly); semantic or hybrid when an embeddings provider is configured (else same as text)."),
      page: I(1),
      page_size: I(10),
      output_format: fmt("text"),
      entity_types: LIST("entity (default), observation, relation."),
      categories: LIST("Observation categories."),
      after_date: S("Updated since: 2d, \"1 week\", 2026-01-01…"),
      metadata_filters: OBJ("Frontmatter filters, e.g. {\"status\": \"active\", \"type\": \"note\", \"tags\": [\"a\"]}; a value may be a list (any of) or {\"$in\"|\"$gt\"|\"$gte\"|\"$lt\"|\"$lte\"|\"$contains\": …}."),
    }, null, RO()),

  tool("read_note", "Read Note",
    "Read one note in full, as stored. No exact match: lists the closest notes.",
    {
      identifier: S("Permalink, memory:// URL, title, file name or path."),
      output_format: fmt("text"),
    }, ["identifier"], RO()),

  tool("view_note", "View Note",
    "Read one note and ask the client to show it to the user as a Markdown document (artifact). Same lookup as read_note.",
    {
      identifier: S("Permalink, memory:// URL, title, file name or path."),
    }, ["identifier"], RO(), wrapSchema([{ type: "string" }])),

  tool("write_note", "Write Note",
    "Create <directory>/<title>.md. An existing note is an error unless overwrite=true (body replaced, permalink and other frontmatter kept); for small changes use edit_note. Content may hold observations (`- [category] text #tag`) and relations (`- relation_type [[Other Note]]`).",
    {
      title: S(),
      content: S("Markdown body."),
      directory: S("Folder (\"/\" = root)."),
      tags: LIST(),
      note_type: S("Frontmatter `type`.", { default: "note" }),
      metadata: OBJ("Extra frontmatter fields."),
      overwrite: B(),
    }, ["title", "content", "directory"], { ...RW(true), idempotentHint: false }),

  tool("list_directory", "List Directory",
    "List folders and notes under a directory (folders first).",
    {
      dir_name: S("", { default: "/" }),
      depth: I(1, "1-10."),
      file_name_glob: S("e.g. *meeting*."),
      sort: { type: "string", enum: ["title_asc", "title_desc", "updated_asc", "updated_desc"] },
      page: I(1),
      page_size: I(10, "Max 200."),
    }, null, RO()),

  tool("edit_note", "Edit Note",
    "Edit a note; the rest of the file is kept byte for byte. find_replace must match exactly expected_replacements times. append / prepend create a missing note; append on a hub ending with its `## Parts` list goes just before that list.",
    {
      identifier: S(ID),
      operation: { type: "string", enum: ["append", "prepend", "find_replace", "replace_section", "insert_before_section", "insert_after_section"] },
      content: S("Text to add, or the replacement."),
      section: S("Heading for the section operations, e.g. \"## Notes\"."),
      find_text: S(),
      expected_replacements: I(1),
      replace_subsections: B("replace_section: false keeps the sub-headings (default true)."),
      metadata: OBJ("Frontmatter keys to merge."),
    }, ["identifier", "operation", "content"], RW(true)),

  tool("move_note", "Move Note",
    "Move or rename a note, or a directory (is_directory=true). Never overwrites; the permalink is kept.",
    {
      identifier: S("Permalink, title, memory:// URL or directory path."),
      destination_path: S("New path, with .md."),
      destination_folder: S("Or: target folder, keeping the file name."),
      is_directory: B(),
    }, ["identifier"], RW(false)),

  tool("list_workspaces", "List Workspaces",
    "List workspaces. The memglow memory server has a single local workspace.",
    { output_format: fmt() }, null, RO()),

  tool("list_memory_projects", "List Memory Projects",
    "List the projects this server serves (the memglow memory server serves exactly one).",
    { output_format: fmt() }, null, RO()),

  tool("create_memory_project", "Create Memory Project",
    "Not supported by the memglow memory server (single project).",
    {
      project_name: S("Name of the new project."),
      project_path: S("Folder of the new project."),
      set_default: B("Make it the default project."),
      workspace: S("Ignored."),
      output_format: fmt(),
    }, ["project_name", "project_path"], RW(false)),

  tool("delete_project", "Delete Project",
    "Not supported by the memglow memory server (single project).",
    {
      project_name: S("Name of the project."),
      delete_notes: B("Also delete the files."),
      workspace: S("Ignored."),
    }, ["project_name"], RW(true), wrapSchema([{ type: "string" }])),

  tool("search", "Search Knowledge Base",
    "Search adapter in the shape ChatGPT-style clients expect: one text item holding JSON {results: [{id, title, url}], total_count, query}. Same engine as search_notes.",
    { query: S("What to look for (same syntax as search_notes).") }, ["query"], RO(),
    OUT_LIST),

  tool("fetch", "Fetch Document",
    "Fetch adapter in the shape ChatGPT-style clients expect: one text item holding JSON {id, title, text, url, metadata} for a note found by permalink, title or memory:// URL.",
    { id: S("Permalink, title or memory:// URL of the note.") }, ["id"], RO(),
    OUT_LIST),

  tool("schema_validate", "Validate Schema",
    "Not supported by the memglow memory server.",
    {
      note_type: S("Note type to validate."),
      identifier: S("One note to validate."),
      output_format: fmt(),
    }, null, RO()),

  tool("schema_infer", "Infer Schema",
    "Not supported by the memglow memory server.",
    {
      note_type: S("Note type to analyse."),
      threshold: { type: "number", default: 0.25, description: "Minimum field frequency (0-1)." },
      output_format: fmt(),
    }, ["note_type"], RO()),

  tool("memory_core", "Memory Core",
    "Once at session start: a compact index of the memory plus, in full, the hub note(s) of the project matching `cwd` / `project`.",
    {
      cwd: S("Absolute working folder."),
      project: LIST("Repo name / git remote hint(s)."),
      budget_tokens: I(1500),
    }, null, RO()),

  tool("memory_index_level", "Memory Index Level",
    "The memory index: level 0 = group titles with their hubs (compact), 1 = the same as a `## group` + `- hub` block, 2 = the index as stored.",
    {
      level: I(0, "", { minimum: 0, maximum: 2 }),
      group: S("Only this group (by title)."),
    }, null, RO()),

  tool("schema_diff", "Schema Diff",
    "Not supported by the memglow memory server.",
    {
      note_type: S("Note type to check."),
      output_format: fmt(),
    }, ["note_type"], RO()),
];

const WRITE_TOOLS = new Set(["write_note", "edit_note", "move_note", "delete_note"]);
const UNSUPPORTED_TOOLS = new Set(["schema_validate", "schema_infer", "schema_diff", "create_memory_project", "delete_project"]);

module.exports = { TOOLS, WRITE_TOOLS, UNSUPPORTED_TOOLS, UNLISTED_ARGS };
