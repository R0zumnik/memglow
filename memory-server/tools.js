"use strict";
/**
 * memglow memory server — tool handlers. Each takes the call's arguments and returns an MCP
 * `tools/call` result. Text outputs follow the layout basic-memory clients already parse (search
 * result blocks with `- permalink:` lines, `# Context:` blocks, `## Recent Activity:` …), written
 * from scratch for memglow; JSON outputs keep the same field names.
 *
 * Write tools (phase B, stage 0.4.5.2) live in write-tools.js; with `readOnly` (the default) they
 * answer the read-only error. Read tools are synchronous — except `search_notes` (and the
 * `search` tool), which return a Promise exactly when a configured semantic engine
 * (lib/store/semantic.js) is merging embeddings into the ranking; a write tool call always
 * returns a Promise.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { createSearch, clip, archivePenaltySettings } = require("../lib/store/search");
const { createSemanticSearch } = require("../lib/store/semantic");

/** A value returned by a (possibly async) tool handler — a Promise or a plain MCP result. */
const isThenable = (x) => !!x && typeof x.then === "function";
const { estimateTokens } = require("../lib/cost");
const hubSpoke = require("../lib/hub-spoke");
const indexTree = require("../lib/index-tree");
const memoryCore = require("../lib/memory-core");
const weeklyReport = require("../lib/weekly-report");

// 0.4.10.6: search_notes' TEXT output is leaner — no external_id line (it stays in the json
// output), the match excerpt cut to MATCH_MAX characters around the query, a shorter footer.
const MATCH_MAX = 120;
const { parseTimeframe } = require("../lib/store/timeframe");
const { stableId, stableInt, globToRegExp, slugify, words, fold } = require("../lib/store/text");
const { TOOLS, WRITE_TOOLS, UNSUPPORTED_TOOLS } = require("./schemas");
const { createWriteTools, ArgError } = require("./write-tools");
const { WriteError } = require("./writer");
const { EditError } = require("../lib/store/note-edit");
const searchMeta = require("../lib/search-meta");
const { createAliasStore, usageBoostSettings } = require("../lib/learned-aliases");
const { idsInText } = require("../lib/agent-core");

// 0.4.10.5: a title / snippet / query that could hold a note reference of its own (a path, a
// file name, a "permalink:" or memory:// text) — the levers' parsers would find more than the
// hit's own permalink line in it.
const REF_LIKE = /[\/]|\.md\b|permalink|memory:/i;
// A permalink both parsers capture whole: path segments, ending on a word character.
const OWN_PERMALINK = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)+$/;
const OWN_END = /[A-Za-z0-9_]$/;
/** One text block's references, as the levers' own parsers see them. */
const refsOf = (text) => ({ perm: searchMeta.permalinksIn(text), ids: idsInText(text) });

// The version is package.json's, read in one place (lib/version.js): never a CHANGELOG heading.
const SERVER_VERSION = require("../lib/version").VERSION;
const MAX_QUERY_CHARS = 2000;
const MAX_QUERY_TERMS = 64;
const READ_ONLY_MESSAGE = "memglow memory server: read-only (phase A / shadow mode)";
const WRITES_UNAVAILABLE = "memglow memory server: writes are not configured on this instance";
const UNSUPPORTED_MESSAGE = "not supported by memglow memory server";

// ---- result helpers (FastMCP-compatible shapes: the text, plus structuredContent {result}) ----

function textResult(text) {
  return { content: [{ type: "text", text }], structuredContent: { result: text }, isError: false };
}
function jsonResult(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj) }], structuredContent: { result: obj }, isError: false };
}
function errorResult(text) {
  return { content: [{ type: "text", text }], isError: true };
}
class ToolError extends Error {}

// ---- argument helpers ----

const str = (v, d = "") => (typeof v === "string" ? v : v == null ? d : String(v));
function int(v, d, { min = -Infinity, max = Infinity, name = "value" } = {}) {
  if (v == null || v === "") return d;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  if (!Number.isFinite(n) || Math.floor(n) !== n) throw new ToolError(`Invalid ${name}: ${JSON.stringify(v)} is not an integer`);
  if (n < min) throw new ToolError(`${name} must be >= ${min}, got ${n}`);
  if (n > max) throw new ToolError(`${name} must be <= ${max}, got ${n}`);
  return n;
}
const fmtOf = (v, d = "text") => (str(v, d).toLowerCase() === "json" ? "json" : str(v, d).toLowerCase() === "text" ? "text" : d);
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const trimBody = (n) => n.body.trim();
const dirOf = (rel) => { const d = path.posix.dirname(rel); return d === "." ? "" : d; };

// 0.4.9.1 (S6): the file types read_content serves by default — text and images. Any other
// regular file under the root (a database, a key file, a script…) only with `serveFiles: "any"`
// (`--serve-files any`), the behaviour before 0.4.9.1.
const SERVE_EXT = new Set([".md", ".txt", ".json", ".csv", ".yaml", ".yml", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".pdf"]);

// core-perf — lean answers (--lean-answers, off by default): the tools whose answer is NOT a
// FastMCP { result } wrap of a text / an object, so keep their structuredContent and outputSchema.
const LEAN_KEEPS_STRUCTURED = new Set(["read_content", "search", "fetch"]);
/** tools/list for lean answers: no outputSchema on the tools that no longer send structuredContent
 * (a tool that declares one must send it), build_context's default format shown as "text". */
function leanToolList(tools) {
  return tools.map((t) => {
    if (LEAN_KEEPS_STRUCTURED.has(t.name)) return t;
    const { outputSchema, ...rest } = t;
    if (t.name !== "build_context" || !rest.inputSchema || !rest.inputSchema.properties || !rest.inputSchema.properties.output_format) return rest;
    const of = rest.inputSchema.properties.output_format;
    return { ...rest, description: String(rest.description).replace('JSON by default, output_format="text" for compact Markdown.', 'Compact Markdown by default, output_format="json" for JSON.'),
      inputSchema: { ...rest.inputSchema, properties: { ...rest.inputSchema.properties, output_format: { ...of, default: "text", enum: ["text", "json"] } } } };
  });
}

function createTools({ store, project = store.project, readOnly = true, startedAt = Date.now(), writer = null, writeOptions = {}, serveFiles = "text", structuredRead = true, leanAnswers = false, log = () => {}, semantic: semanticIn, coreMap = {}, dataDir = null, indexNote = ["MEMORY", "index"], autoSplit = null, structure = null, archive = null, journal = null, searchUsage: searchUsageIn, archivePenalty: archivePenaltyIn }) {
  // Optional, local-first semantic search (lib/store/semantic.js) — self-configuring from env /
  // memglow.config.json, OFF unless a provider is actually set there (see that module's header
  // comment). `semanticIn` (tests): pass an engine to control it directly, or `null` to force it
  // off whatever the environment says.
  const semantic = semanticIn !== undefined ? semanticIn : createSemanticSearch({ store, log });
  // 0.5.5 (E): usage-aware search — a READ-ONLY view of lib/learned-aliases.js's own store (the
  // MCP proxy, in the SAME shared data folder, is the only writer: this server passes
  // learnAliases:false/aliases:false, only usageBoost:true). `searchUsageIn` (tests): pass `null`
  // to force it off, an object to control it directly, or leave undefined for the real one built
  // from `dataDir` + `search.usageBoost` settings ("default ON only if data exists": `available()`
  // alone is not enough — an empty store must still behave as a true no-op, enforced by
  // usageBoosts() itself returning an empty Map with no entries).
  const searchUsageCfg = searchUsageIn !== undefined ? searchUsageIn : usageBoostSettings({}, process.env);
  const aliasStore = searchUsageCfg && searchUsageCfg.enabled && dataDir
    ? createAliasStore({ dataDir, learnAliases: false, aliases: false, usageBoost: true, usageBoostHalfLifeDays: searchUsageCfg.halfLifeDays, usageBoostCap: searchUsageCfg.cap })
    : null;
  const searchUsage = aliasStore && aliasStore.available() ? { boostsFor: (words, now) => aliasStore.usageBoosts(words, now) } : null;
  // 0.5.9: archive ranking penalty (lib/store/search.js) — `archivePenaltyIn` (tests): pass a
  // number to control it directly, or leave undefined for the real one (`search.archivePenalty` /
  // MEMGLOW_SEARCH_ARCHIVE_PENALTY, same env-only trust boundary as searchUsage above).
  const archivePenalty = archivePenaltyIn !== undefined ? archivePenaltyIn : archivePenaltySettings({}, process.env);
  const engine = createSearch(store, semantic, searchUsage, archivePenalty);
  // core-perf — lean answers: every answer once (no structuredContent copy of the text), and the
  // text itself without what the model cannot use (see README "Lean answers").
  const lean = leanAnswers === true;
  const writes = !readOnly && writer ? createWriteTools({ store, writer, project, ...writeOptions, lean }) : null;
  const projectId = stableId("memglow-project:" + project);

  // ---- search_notes ----

  function observationPermalink(n, o) {
    return `${n.permalink}/observations/${slugify(o.category, { keepSlashes: false }) || "note"}/${slugify(o.content, { keepSlashes: false }).slice(0, 80)}`;
  }
  function hitTitle(h) {
    if (h.kind === "observation") return `${h.observation.category}: ${h.observation.content.length > 80 ? h.observation.content.slice(0, 79) + "…" : h.observation.content}`;
    if (h.kind === "relation") return `${h.relation.type}: ${h.relation.target}`;
    return h.note.title;
  }
  function hitPermalink(h) {
    if (h.kind === "observation") return observationPermalink(h.note, h.observation);
    if (h.kind === "relation") return `${h.note.permalink}/${h.relation.type}/${slugify(h.relation.target, { keepSlashes: false })}`;
    return h.note.permalink;
  }
  function hitJson(h) {
    const n = h.note;
    const o = {
      title: hitTitle(h),
      type: h.kind,
      score: h.score,
      entity: n.permalink,
      external_id: h.kind === "entity" ? n.external_id : stableId("memglow-" + h.kind + ":" + hitPermalink(h)),
      permalink: hitPermalink(h),
      content: h.kind === "entity" ? trimBody(n).slice(0, 4000) : h.match,
      matched_chunk: h.match || "",
      file_path: n.file_path,
      updated_at: iso(n.mtimeMs),
      metadata: { note_type: n.type },
      entity_id: n.entity_id,
    };
    if (h.kind === "observation") o.category = h.observation.category;
    if (h.kind === "relation") { o.relation_type = h.relation.type; o.to_name = h.relation.target; }
    return o;
  }

  /** Refuses oversized queries (they would only burn CPU): MAX_QUERY_CHARS / MAX_QUERY_TERMS. */
  function checkQuery(q) {
    if (typeof q !== "string") return;
    if (q.length > MAX_QUERY_CHARS) throw new ToolError(`query too long: ${q.length} characters (maximum ${MAX_QUERY_CHARS})`);
    const n = words(q).length;
    if (n > MAX_QUERY_TERMS) throw new ToolError(`query has too many words: ${n} (maximum ${MAX_QUERY_TERMS})`);
  }

  function runSearch(args) {
    checkQuery(args.query);
    const page = int(args.page, 1, { min: 1, name: "page" });
    const pageSize = int(args.page_size, 10, { min: 1, max: 1000, name: "page_size" });
    // No explicit search_type: "hybrid" once a semantic provider is actually configured, else
    // "text" exactly as before (engine.defaultSearchType, lib/store/search.js).
    const type = args.search_type == null || args.search_type === "" ? engine.defaultSearchType : str(args.search_type).toLowerCase();
    if (!["text", "title", "permalink", "vector", "semantic", "hybrid"].includes(type)) {
      throw new ToolError(`Invalid search_type '${args.search_type}'. Valid options: hybrid, permalink, semantic, text, title, vector`);
    }
    // A Promise exactly when the semantic engine is configured AND merging this query (see
    // lib/store/search.js's own header comment) — plain object otherwise, as always.
    return engine.search({ ...args, search_type: type, page, page_size: pageSize });
  }

  function hasCriteria(args) {
    const nonEmpty = (v) => v != null && !(Array.isArray(v) && !v.length) && !(typeof v === "string" && !v.trim()) && !(typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
    return ["query", "metadata_filters", "tags", "status", "note_types", "entity_types", "categories", "after_date"].some((k) => nonEmpty(args[k]));
  }

  function search_notes(args) {
    const format = fmtOf(args.output_format);
    if (!hasCriteria(args)) {
      return textResult("# No Search Criteria\n\nGive at least one of: `query`, `metadata_filters`, `tags`, `status`, `note_types`, `entity_types`, `categories`, `after_date`.");
    }
    const r = runSearch(args);
    // runSearch() returns a Promise only when a configured semantic engine is merging this
    // query (lib/store/search.js) — everything below is the exact same formatting either way.
    return isThenable(r) ? r.then((v) => formatSearchResults(v, args, format)) : formatSearchResults(r, args, format);
  }

  function formatSearchResults(r, args, format) {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (format === "json") {
      return jsonResult({ results: r.results.map(hitJson), current_page: r.page, page_size: r.page_size, total: r.total, total_is_exact: true, has_more: r.has_more });
    }
    if (!r.results.length) {
      const where = r.page > 1 && r.total ? ` on page ${r.page} (${r.total} results in all)` : "";
      return textResult(`No results found for '${query}' in project '${project}'${where}. Try broader or different words, or call recent_activity(project="${project}") to see what changed lately.`);
    }
    // Lean answers: no "*project: …*" line (one project), no "- score:" line (the order says it),
    // no echo of the query (the assistant has just written it), and a hit whose title is only its
    // file name again is one line, `### permalink: …`, not a title line plus a permalink line.
    const lines = lean ? ["# Search Results", ""] : [query ? `# Search Results: ${query}` : "# Search Results", `*project: ${project}*`, ""];
    // 0.4.10.5: the blocks this text is made of, with their note references, handed to the
    // levers out of band (lib/search-meta.js) — they never re-split or re-scan this text.
    const head = lean ? lines[0] : lines[0] + "\n" + lines[1];
    let pure = !REF_LIKE.test(query) && !REF_LIKE.test(project);
    const chunks = [{ text: head, ...(pure ? { perm: [], ids: [] } : refsOf(head)) }];
    for (const h of r.results) {
      const j = hitJson(h);
      const sameAsSlug = lean && h.kind === "entity" && slugify(j.title, { keepSlashes: false }) === j.permalink.split("/").pop();
      const blk = sameAsSlug ? [`### permalink: ${j.permalink}`] : lean ? [`### ${j.title}`, `- permalink: ${j.permalink}`] : [`### ${j.title}`, `- permalink: ${j.permalink}`, `- score: ${h.score.toFixed(4)}`];
      // An excerpt that only repeats the title (the note's "# Title" heading line, or the title
      // itself when no line matched) says nothing new: no match line then.
      const rawMatch = h.match ? h.match.replace(/\s+/g, " ").trim() : "";
      const sameAsTitle = !!rawMatch && fold(rawMatch.replace(/^#{1,6}\s+/, "")).trim() === fold(j.title).trim();
      const match = rawMatch && !sameAsTitle ? clip(rawMatch, h.qterms, MATCH_MAX) : "";
      if (match) blk.push(`- match: ${match}`);
      lines.push(...blk, "");
      const text = blk.join("\n").trim();
      // "own": the block's only reference is its permalink line, read whole by both parsers.
      const own = !REF_LIKE.test(j.title) && !REF_LIKE.test(match) && OWN_PERMALINK.test(j.permalink) && OWN_END.test(j.permalink) && j.permalink.length <= 200;
      if (!own) pure = false;
      chunks.push({ text, ...(own ? { perm: [j.permalink], ids: [j.permalink] } : refsOf(text)) });
    }
    const c = r.results.length;
    const foot = `*${c} result${c === 1 ? "" : "s"}${r.page > 1 || r.has_more ? `, page ${r.page}` : ""}${r.has_more ? `, more: page=${r.page + 1}` : ""}*`;
    lines.push("---", foot);
    chunks.push({ text: "---\n" + foot, perm: [], ids: [] });
    const out = textResult(lines.join("\n"));
    // Only when the blocks are exactly what the levers' splitter would cut (no blank line inside).
    if (chunks.every((x) => !/\n\s*\n/.test(x.text) && x.text === x.text.trim())) searchMeta.set(out, { pure, chunks });
    return out;
  }

  // ---- read_note / view_note / read_content / fetch ----

  function relatedFor(identifier, page, pageSize) {
    // Capped like a search query (an oversized identifier just gets fewer suggestions).
    const q = words(str(identifier).replace(/^memory:\/\//i, "").slice(0, MAX_QUERY_CHARS)).slice(0, MAX_QUERY_TERMS).join(" ");
    try { return engine.search({ query: q, page, page_size: pageSize }).results; } catch { return []; }
  }

  function notFoundText(identifier, related) {
    const id = str(identifier);
    if (!related.length) {
      return [
        `# Note Not Found in ${project}: "${id}"`, "",
        `No note matches "${id}", and a search for it found nothing either.`, "",
        "## What to try",
        "- Use the exact permalink (it is listed by search_notes and list_directory).",
        `- Search with other words: search_notes(project="${project}", query="...")`,
        `- See what changed lately: recent_activity(timeframe="7d")`,
      ].join("\n");
    }
    const out = [`# Note Not Found in ${project}: "${id}"`, "", `No exact match for "${id}". Closest notes:`, ""];
    related.forEach((h, i) => {
      out.push(`## ${i + 1}. ${h.note.title}`, `- **Type**: entity`, `- **Permalink**: ${h.note.permalink}`, "",
        "Read it with:", "```", `read_note(project="${project}", identifier="${h.note.permalink}")`, "```", "");
    });
    out.push("## More", `For a wider list: search_notes(project="${project}", query="${id.replace(/"/g, '\\"')}")`);
    return out.join("\n");
  }

  function read_note(args) {
    const identifier = str(args.identifier);
    if (!identifier.trim()) throw new ToolError("identifier is required");
    const format = fmtOf(args.output_format);
    // 0.4.10.7: an outside save the watcher has not applied yet is applied first.
    let n = store.resolve(identifier);
    if (store.refreshNote && store.refreshNote(n ? n.rel : null)) n = store.resolve(identifier);
    if (n) {
      if (format === "json") {
        return jsonResult({
          title: n.title, permalink: n.permalink, file_path: n.file_path,
          content: args.include_frontmatter === true || args.include_frontmatter === "true" ? n.raw : n.raw.slice(n.bodyOffset),
          frontmatter: n.frontmatter,
        });
      }
      // 0.4.10.6: `structuredRead: false` (--no-structured-read) — the note once, in `content`,
      // not again as structuredContent { result } (FastMCP's duplicate: some clients pass both on).
      return structuredRead ? textResult(n.raw) : { content: [{ type: "text", text: n.raw }], isError: false };
    }
    const page = int(args.page, 1, { min: 1, name: "page" });
    const pageSize = int(args.page_size, 10, { min: 1, max: 100, name: "page_size" });
    const related = relatedFor(identifier, page, pageSize);
    if (format === "json") {
      const o = { title: null, permalink: null, file_path: null, content: null, frontmatter: null };
      if (related.length) o.related_results = related.map((h) => ({ title: h.note.title, permalink: h.note.permalink, file_path: h.note.file_path }));
      return jsonResult(o);
    }
    return textResult(notFoundText(identifier, related));
  }

  function view_note(args) {
    const identifier = str(args.identifier);
    if (!identifier.trim()) throw new ToolError("identifier is required");
    const n = store.resolve(identifier);
    if (!n) return textResult(notFoundText(identifier, relatedFor(identifier, 1, 10)));
    return textResult(`Note found: "${identifier}"\nShow it to the user as a Markdown document (artifact).\n\nContent:\n---\n${n.raw}\n---`);
  }

  const TEXT_EXT = new Set([".md", ".markdown", ".txt", ".json", ".yaml", ".yml", ".csv", ".tsv", ".html", ".htm", ".xml", ".js", ".ts", ".py", ".sh", ".css", ".ini", ".toml", ".log", ".conf", ".canvas"]);
  const MIME = { ".md": "text/markdown", ".markdown": "text/markdown", ".txt": "text/plain", ".json": "application/json", ".yaml": "text/yaml", ".yml": "text/yaml", ".csv": "text/csv", ".html": "text/html", ".htm": "text/html", ".xml": "application/xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".pdf": "application/pdf" };

  function read_content(args) {
    const p = str(args.path).trim();
    if (!p) throw new ToolError("path is required");
    // A note (permalink, title…) first, then a plain file under the root. Either way the real
    // path must stay inside the root (symlinks included), no dot-file/dot-folder, regular files only.
    const n = store.resolve(p);
    const sp = store.safePath(n ? n.rel : p);
    if (!sp) return errorResult(`Path '${p}' is not allowed: only regular files inside the project (no dot-files, no links leaving it)`);
    if (sp.missing) return errorResult(`File not found: '${p}'`);
    const abs = sp.abs, rel = sp.rel;
    let st;
    try { st = fs.statSync(abs); } catch { return errorResult(`File not found: '${p}'`); }
    if (!st.isFile()) return errorResult(`Not a file: '${p}'`);
    if (st.size > 10 * 1024 * 1024) return errorResult(`File too large to read: '${rel}' (${st.size} bytes)`);
    const ext = path.extname(rel).toLowerCase();
    if (serveFiles !== "any" && !SERVE_EXT.has(ext)) {
      return errorResult(`File type not served: '${p}' (read_content serves ${[...SERVE_EXT].join(" ")} files; start the server with --serve-files any to serve any file)`);
    }
    let obj;
    if (TEXT_EXT.has(ext) || !ext) {
      const text = fs.readFileSync(abs, "utf8").replace(/^﻿/, "");
      obj = { type: "text", text, content_type: (MIME[ext] || "text/plain") + "; charset=utf-8", encoding: "utf-8" };
    } else if (/^image\//.test(MIME[ext] || "")) {
      obj = { type: "image", source: { type: "base64", media_type: MIME[ext], data: fs.readFileSync(abs).toString("base64") } };
    } else {
      obj = { type: "document", source: { type: "base64", media_type: MIME[ext] || "application/octet-stream", data: fs.readFileSync(abs).toString("base64") } };
    }
    return { content: [{ type: "text", text: JSON.stringify(obj) }], structuredContent: obj, isError: false };
  }

  function chatgptResult(obj) {
    const item = { type: "text", text: JSON.stringify(obj) };
    return { content: [item], structuredContent: { result: [item] }, isError: false };
  }

  function search(args) {
    const query = str(args.query);
    let r;
    try { checkQuery(query); r = engine.search({ query, page: 1, page_size: 10 }); }
    catch (e) { return chatgptResult({ results: [], error: "Search failed", error_details: String(e.message).slice(0, 500) }); }
    return chatgptResult({ results: r.results.map((h) => ({ id: h.note.permalink, title: h.note.title || "Untitled", url: h.note.permalink })), total_count: r.results.length, query });
  }

  function fetchTool(args) {
    const id = str(args.id);
    const n = store.resolve(id);
    if (!n) return chatgptResult({ id, title: "Document Not Found", text: notFoundText(id, relatedFor(id, 1, 5)), url: id, metadata: { error: "Document not found" } });
    return chatgptResult({ id, title: n.title, text: n.raw, url: id, metadata: { format: "markdown" } });
  }

  // ---- build_context ----

  function entitySummary(n, withContent) {
    return { type: "entity", external_id: n.external_id, entity_id: n.entity_id, permalink: n.permalink, title: n.title, content: withContent ? trimBody(n) : null, file_path: n.file_path, created_at: iso(n.ctimeMs) };
  }
  function observationSummary(n, o) {
    return {
      type: "observation", observation_id: stableInt("obs:" + n.permalink + ":" + o.line), entity_id: n.entity_id,
      title: `${o.category}: ${o.content}`, file_path: n.file_path, permalink: observationPermalink(n, o),
      category: o.category, content: o.content, created_at: iso(n.ctimeMs),
    };
  }
  function relationSummary(e) {
    return {
      type: "relation", relation_id: stableInt("rel:" + e.from.permalink + ":" + e.type + ":" + e.target), entity_id: null,
      title: `${e.type}: ${e.to ? e.to.title : e.target}`, file_path: e.from.file_path, permalink: "",
      relation_type: e.type, from_entity: e.from.title, from_entity_id: e.from.entity_id, from_entity_external_id: e.from.external_id,
      to_entity: e.to ? e.to.title : null, to_name: e.target, to_entity_id: e.to ? e.to.entity_id : null,
      to_entity_external_id: e.to ? e.to.external_id : null, created_at: iso(e.from.mtimeMs),
    };
  }

  /** Notes a memory:// URL designates (exact note, `folder/*` pattern, or a folder). */
  function primariesFor(url) {
    let s = str(url).trim().replace(/^memory:\/\//i, "").replace(/^\/+|\/+$/g, "");
    if (!s) return [];
    const all = store.notes();
    const prefix = project + "/";
    const variants = (n) => { const p = n.permalink.toLowerCase(); return [p, p.startsWith(prefix) ? p.slice(prefix.length) : prefix + p, n.rel.toLowerCase().replace(/\.md$/, "")]; };
    if (s.includes("*")) {
      const re = globToRegExp(s.toLowerCase());
      return all.filter((n) => variants(n).some((v) => re.test(v)));
    }
    const exact = store.resolve(s);
    if (exact) return [exact];
    const low = s.toLowerCase();
    return all.filter((n) => variants(n).some((v) => v.startsWith(low + "/")));
  }

  function build_context(args) {
    const url = str(args.url != null ? args.url : args.uri != null ? args.uri : args.memory_url);
    if (!url.trim()) throw new ToolError("url is required");
    const depth = int(args.depth, 1, { min: 0, max: 10, name: "depth" }); // 0 = the note(s) alone, no related items
    const page = int(args.page, 1, { min: 1, name: "page" });
    const pageSize = int(args.page_size, 10, { min: 1, max: 50, name: "page_size" });
    const maxRelated = int(args.max_related, 10, { min: 0, max: 100, name: "max_related" });
    const format = fmtOf(args.output_format, lean ? "text" : "json"); // lean answers: compact Markdown unless JSON is asked for
    const now = Date.now();
    const tf = args.timeframe == null || args.timeframe === "" ? "7d" : str(args.timeframe);
    let since = parseTimeframe(tf, now);
    if (since == null) since = now - 7 * 86400000;
    const g = store.graph();
    let primaries = primariesFor(url);
    primaries = primaries.slice().sort((a, b) => b.mtimeMs - a.mtimeMs || (a.permalink < b.permalink ? -1 : 1));
    const totalPrimaries = primaries.length;
    const pageItems = primaries.slice((page - 1) * pageSize, page * pageSize);
    const shownRels = new Set(pageItems.map((n) => n.rel));

    let totalRelations = 0, totalObservations = 0, relatedCount = 0;
    const results = pageItems.map((n) => {
      const related = [];
      const seenEntity = new Set([n.rel]);
      const seenRel = new Set();
      let frontier = [n];
      for (let hop = 1; hop <= depth && related.length < maxRelated; hop++) {
        const next = [];
        for (const cur of frontier) {
          const edges = (g.outgoing.get(cur.rel) || []).concat(g.incoming.get(cur.rel) || []);
          for (const e of edges) {
            if (related.length >= maxRelated) break;
            const rk = e.from.rel + "\u0000" + e.type + "\u0000" + e.target.toLowerCase();
            if (!seenRel.has(rk)) {
              seenRel.add(rk);
              related.push(relationSummary(e));
              totalRelations++;
            }
            const other = e.from === cur ? e.to : e.from;
            if (!other || seenEntity.has(other.rel) || shownRels.has(other.rel)) continue;
            seenEntity.add(other.rel);
            if (other.mtimeMs < since) continue;
            if (related.length >= maxRelated) break;
            related.push(entitySummary(other, false));
            next.push(other);
          }
        }
        frontier = next;
      }
      relatedCount += related.length;
      const observations = n.observations.map((o) => observationSummary(n, o));
      totalObservations += observations.length;
      return { primary_result: entitySummary(n, true), observations, related_results: related };
    });
    const metadata = {
      uri: str(url).replace(/^memory:\/\//i, "").replace(/^\/+/, ""),
      types: null, depth, timeframe: iso(since), generated_at: iso(now),
      primary_count: results.length, related_count: relatedCount, total_results: results.length + relatedCount,
      total_relations: totalRelations, total_observations: totalObservations,
    };
    if (results.length === 1 && !url.includes("*")) metadata.uri = results[0].primary_result.permalink;
    const graph = { results, metadata, page, page_size: pageSize, has_more: page * pageSize < totalPrimaries };
    if (format === "json") return jsonResult(graph);
    return textResult(contextMarkdown(graph));
  }

  function contextMarkdown(graph) {
    if (!graph.results.length) return `No results found for '${graph.metadata.uri}' in project '${project}'.`;
    const blocks = graph.results.map((r) => {
      const p = r.primary_result;
      const lines = [`## ${p.title}`, `permalink: ${p.permalink}`];
      if (p.content) lines.push("", p.content);
      // No list of the observations: each one is a line of the body just shown (JSON keeps the list).
      const rels = r.related_results.filter((x) => x.type === "relation");
      if (rels.length) { lines.push("", "### Relations"); for (const x of rels) lines.push(`- ${x.relation_type} [[${x.to_entity || x.to_name}]]`); }
      const ents = r.related_results.filter((x) => x.type !== "relation");
      if (ents.length) { lines.push("", "### Related"); for (const x of ents) lines.push(`- [[${x.title}]] (${x.permalink || ""})`); }
      return lines.join("\n");
    });
    const m = graph.metadata;
    const head = graph.results.length === 1 ? `# Context: ${graph.results[0].primary_result.title}` : `# Context: ${m.uri}`;
    return [head, "", blocks.join("\n\n---\n\n"), "", "---", `*${m.primary_count} primary, ${m.related_count} related | depth=${m.depth} | project: ${project}*`].join("\n");
  }

  // ---- recent_activity ----

  function recent_activity(args) {
    const page = int(args.page, 1, { min: 1, name: "page" });
    const pageSize = int(args.page_size, 10, { min: 1, max: 100, name: "page_size" });
    int(args.depth, 1, { min: 0, max: 10, name: "depth" });
    const format = fmtOf(args.output_format);
    const tf = args.timeframe == null || args.timeframe === "" ? "7d" : str(args.timeframe);
    const now = Date.now();
    let since = parseTimeframe(tf, now);
    if (since == null) throw new ToolError(`Invalid timeframe: '${tf}' (examples: 7d, 24h, "2 days ago", "last week", 2026-01-01)`);
    let types = Array.isArray(args.type) ? args.type : str(args.type).split(",");
    types = types.map((t) => str(t).trim().toLowerCase()).filter(Boolean);
    for (const t of types) if (!["entity", "observation", "relation"].includes(t)) throw new ToolError(`Invalid type: ${t}. Valid types are: entity, observation, relation`);
    const typeFilter = types.length > 0;
    if (!types.length) types = ["entity"];
    const notes = store.notes().filter((n) => n.mtimeMs >= since).sort((a, b) => b.mtimeMs - a.mtimeMs || (a.permalink < b.permalink ? -1 : 1));
    const items = [];
    for (const n of notes) {
      if (types.includes("entity")) items.push({ kind: "entity", note: n });
      if (types.includes("observation")) for (const o of n.observations) items.push({ kind: "observation", note: n, observation: o });
      if (types.includes("relation")) for (const r of n.relations) items.push({ kind: "relation", note: n, relation: r });
    }
    const start = (page - 1) * pageSize;
    const pageItems = items.slice(start, start + pageSize);
    const hasMore = start + pageSize < items.length;
    if (format === "json") {
      return jsonResult(pageItems.map((it) => {
        const n = it.note;
        if (it.kind === "entity") return { type: "entity", title: n.title, permalink: n.permalink, file_path: n.file_path, created_at: iso(n.mtimeMs) };
        if (it.kind === "observation") return { type: "observation", title: `${it.observation.category}: ${it.observation.content}`, permalink: observationPermalink(n, it.observation), file_path: n.file_path, created_at: iso(n.mtimeMs), category: it.observation.category, content: it.observation.content };
        return { type: "relation", title: `${it.relation.type}: ${it.relation.target}`, permalink: "", file_path: n.file_path, created_at: iso(n.mtimeMs), relation_type: it.relation.type, from_entity: n.title, to_entity: it.relation.target };
      }));
    }
    const lines = [`## Recent Activity: ${project} (${tf})`];
    if (!pageItems.length) {
      if (page > 1) lines.push("", `Nothing on page ${page} for '${project}' within ${tf}.`, `Try page=${page - 1}, or page=1.`);
      else if (typeFilter && !types.includes("entity")) lines.push("", `No recent activity of that type in '${project}' within ${tf}.`, "Try another type, or omit `type` to see recent notes.");
      else lines.push("", `No recent activity in '${project}' within ${tf}.`, `Widen the window with recent_activity(project="${project}", timeframe="30d"), or look for a topic with search_notes(project="${project}", query="...").`);
      return textResult(lines.join("\n"));
    }
    const ents = pageItems.filter((i) => i.kind === "entity");
    const obs = pageItems.filter((i) => i.kind === "observation");
    const rels = pageItems.filter((i) => i.kind === "relation");
    if (ents.length) {
      lines.push("", `**📄 Recent Notes & Documents (${ents.length}):**`);
      for (const it of ents) { const d = dirOf(it.note.rel); lines.push(`  • ${it.note.title || "Untitled"}${d ? ` (${d})` : ""}${lean ? "" : ` [id: ${it.note.external_id}]`}`); }
    }
    if (obs.length) {
      lines.push("", `**🔍 Recent Observations (${obs.length}):**`);
      const byCat = new Map();
      for (const it of obs) { const c = it.observation.category; if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(it); }
      for (const [c, list] of byCat) {
        lines.push(`  **${c}:** ${list.length} items`);
        for (const it of list.slice(0, 3)) { const t = it.observation.content; lines.push(`    - ${t.length > 80 ? t.slice(0, 80).replace(/\s+\S*$/, "") + "…" : t}`); }
      }
    }
    if (rels.length) {
      lines.push("", `**🔗 Recent Connections (${rels.length}):**`);
      for (const it of rels) lines.push(`  • [[${it.note.title}]] → ${it.relation.type} → [[${it.relation.target}]]`);
    }
    lines.push("", hasMore ? `**Activity Summary:** Showing ${pageItems.length} items (page ${page}). Use page=${page + 1} to see more.` : `**Activity Summary:** ${pageItems.length} items found.`);
    return textResult(lines.join("\n"));
  }

  // ---- list_directory ----

  function list_directory(args) {
    const rawDir = args.dir_name == null || args.dir_name === "" ? "/" : str(args.dir_name);
    const depth = int(args.depth, 1, { min: 1, max: 10, name: "depth" });
    const page = int(args.page, 1, { min: 1, name: "page" });
    const pageSize = int(args.page_size, 10, { min: 1, max: 200, name: "page_size" });
    const format = fmtOf(args.output_format);
    const glob = args.file_name_glob ? str(args.file_name_glob) : null;
    const sort = args.sort ? str(args.sort) : null;
    if (sort && !["title_asc", "title_desc", "updated_asc", "updated_desc"].includes(sort)) throw new ToolError(`Invalid sort '${sort}': use title_asc, title_desc, updated_asc or updated_desc`);
    const dir = rawDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (dir.split("/").includes("..")) return errorResult(`Directory '${rawDir}' is not allowed: paths must stay inside the project`);
    const base = dir ? dir + "/" : "";
    const dirs = new Map(), files = [];
    for (const n of store.notes()) {
      if (base && !n.rel.toLowerCase().startsWith(base.toLowerCase())) continue;
      const sub = n.rel.slice(base.length).split("/");
      for (let i = 1; i < sub.length && i <= depth; i++) {
        const p = base + sub.slice(0, i).join("/");
        const cur = dirs.get(p);
        if (!cur || n.mtimeMs > cur.mtimeMs) dirs.set(p, { name: sub[i - 1], path: p, mtimeMs: n.mtimeMs });
      }
      if (sub.length <= depth) files.push(n);
    }
    let fileNodes = files;
    if (glob) { const re = globToRegExp(glob, { slashStar: false }); fileNodes = fileNodes.filter((n) => re.test(path.posix.basename(n.rel))); }
    const byName = (a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : a < b ? -1 : a > b ? 1 : 0);
    if (sort === "title_asc") fileNodes.sort((a, b) => byName(a.title, b.title) || byName(a.rel, b.rel));
    else if (sort === "title_desc") fileNodes.sort((a, b) => byName(b.title, a.title) || byName(a.rel, b.rel));
    else if (sort === "updated_asc") fileNodes.sort((a, b) => a.mtimeMs - b.mtimeMs || byName(a.rel, b.rel));
    else if (sort === "updated_desc") fileNodes.sort((a, b) => b.mtimeMs - a.mtimeMs || byName(a.rel, b.rel));
    else fileNodes.sort((a, b) => byName(a.rel, b.rel));
    const dirNodes = glob ? [] : [...dirs.values()].sort((a, b) => byName(a.path, b.path));
    const nodes = dirNodes.map((d) => ({ type: "directory", name: d.name, directory_path: "/" + d.path, path: d.path }))
      .concat(fileNodes.map((n) => ({ type: "file", name: path.posix.basename(n.rel), directory_path: "/" + n.rel, path: n.rel, title: n.title, permalink: n.permalink, updated_at: iso(n.mtimeMs), external_id: n.external_id })));
    const total = nodes.length;
    const start = (page - 1) * pageSize;
    const pageNodes = nodes.slice(start, start + pageSize);
    const hasMore = start + pageSize < total;
    const shownDir = rawDir;
    if (format === "json") return jsonResult({ dir_name: shownDir, depth, file_name_glob: glob, sort, page, page_size: pageSize, total, has_more: hasMore, nodes: pageNodes });
    if (!total) return textResult(`No files found in directory '${shownDir}'${glob ? ` matching '${glob}'` : ""}`);
    const out = [glob ? `Files in '${shownDir}' matching '${glob}' (depth ${depth}):` : `Contents of '${shownDir}' (depth ${depth}):`,
      `Page ${page} (page size ${pageSize}, ${total} total items)`, ""];
    const pd = pageNodes.filter((x) => x.type === "directory"), pf = pageNodes.filter((x) => x.type === "file");
    if (!pageNodes.length) out.push("No items on this page.");
    for (const d of pd) out.push(`📁 ${d.name.padEnd(30)} ${d.directory_path}`);
    if (pd.length && pf.length) out.push("");
    for (const f of pf) {
      let l = `📄 ${f.name.padEnd(30)} ${f.path}`;
      if (f.title && f.title !== f.name) l += ` | ${f.title}`;
      if (f.updated_at) l += ` | ${f.updated_at.slice(0, 10)}`;
      if (!lean) l += ` | id: ${f.external_id}`;
      out.push(l);
    }
    out.push("");
    const parts = [];
    if (pd.length) parts.push(`${pd.length} director${pd.length === 1 ? "y" : "ies"}`);
    if (pf.length) parts.push(`${pf.length} file${pf.length === 1 ? "" : "s"}`);
    out.push(parts.length ? `Total: ${pd.length + pf.length} items (${parts.join(", ")})` : "Total: 0 items");
    if (!pageNodes.length) out.push(`Page ${page} is past the end: the last page is ${Math.ceil(total / pageSize)}.`);
    if (hasMore) {
      const a = [`dir_name='${shownDir}'`, `depth=${depth}`, `page=${page + 1}`, `page_size=${pageSize}`];
      if (glob) a.push(`file_name_glob='${glob}'`);
      if (sort) a.push(`sort='${sort}'`);
      out.push("", `More entries on the next page: list_directory(${a.join(", ")})`);
    }
    return textResult(out.join("\n"));
  }

  // ---- memory_core / memory_index_level (always-loaded cost: per-project core loading, and a
  // deterministic RAPTOR-like index tree — both read-only, lib/memory-core.js / lib/index-tree.js) ----

  /** The memory's index note (first of `indexNote` that resolves), or null. */
  function findIndexNote() {
    for (const name of indexNote) {
      const n = store.resolve(name);
      if (n) return n;
    }
    return null;
  }

  /**
   * Which of the index's own entries (lib/index-tree.js's flat entry list) are CONFIRMED hubs
   * (lib/hub-spoke.js `detect()` over the store's own notes). Engine loop, round 4: the set of
   * hub titles is kept for the store's current `version()` (any write, move, delete or rescan
   * that changes a note bumps it), so memory_index_level and a memory_core for another folder do
   * not detect the hubs again between two changes. lib/hub-spoke.js matches a `part_of`/
   * `parent` marker, and resolves links, against whatever id scheme the caller feeds it — the
   * convention every other caller uses (lib/memory.js's own `id`, mcp-server/memglow-mcp.js,
   * server.js) is the note's bare TITLE (a wikilink's own target text, not its folder-qualified
   * `rel`), so entries built here follow the same rule, case-insensitively.
   */
  let hubTitlesCache = { version: -1, indexTitle: null, titles: null };
  function hubEntryIds(entries, indexTitle) {
    const v = store.version();
    let hubTitlesLower = hubTitlesCache.version === v && hubTitlesCache.indexTitle === indexTitle ? hubTitlesCache.titles : null;
    if (!hubTitlesLower) try {
      // `ref`: the store replaces a note's object when its file changes, so hub-spoke parses a
      // note once per version of it, not once per call (engine loop, round 4).
      const records = store.notes().map((n) => ({ id: n.title || n.base, label: n.title, text: n.raw, folder: n.dir || "", ref: n }));
      const r = hubSpoke.detect({ notes: records, indexId: indexTitle });
      hubTitlesLower = new Set(r.hubs.map((h) => h.id.toLowerCase()));
      hubTitlesCache = { version: v, indexTitle, titles: hubTitlesLower };
    } catch { hubTitlesLower = new Set(); }
    const out = new Set();
    for (const e of entries) if (hubTitlesLower.has(e.id.toLowerCase())) out.add(e.id);
    return out;
  }

  function noIndexResult(format) {
    const msg = `memglow memory server: no index note found (looked for: ${indexNote.join(", ")}) — nothing to build a core view from.`;
    return format === "json" ? jsonResult({ available: false, message: msg }) : textResult(msg);
  }

  /**
   * "maintenance: N structure issue(s), M note(s) over threshold (auto-split on/off[, archive
   * on/off][, duplicates on/off[, (F found, C checked)]])." — one line, only when BOTH autoSplit
   * AND structure were handed to createTools() (always true in production,
   * memory-server/memglow-memory-server.js; "" for any caller/test that does not pass them, so
   * memory_core's output is unchanged unless this feature is actually wired in). 0.5.6: archive/
   * duplicates are each its OWN, independent addition — appended compactly inside the SAME
   * trailing parenthesis only when that worker was ALSO handed in (a caller passing just
   * autoSplit/structure, as every test before 0.5.6 did, gets the exact pre-0.5.6 line,
   * byte-for-byte). Never a secret: every worker's own `status()` never returns the API key, only
   * counts and on/off/provider/model. 0.5.8 bug fix: `duplicates.status().reported` is every pair
   * CHECKED (duplicate true or false), not "N duplicates found" — this used to show its length as
   * if it were (a scan with 0 real duplicates among 50 checked pairs read "duplicates on (50
   * reported)"). Now shows the real find count AND the checked count, using the worker's own
   * `foundCount`/`checkedCount` (falling back to counting `reported` itself, for an older worker
   * that does not set them yet). 0.7.13: "… Not split: garden-pump (a single section)." follows when
   * a note over the threshold will stay whole.
   */
  function maintenanceLine() {
    if (!autoSplit || typeof autoSplit.status !== "function" || !structure || typeof structure.status !== "function") return "";
    const as = autoSplit.status();
    const st = structure.status();
    const issues = st.issues.total - ((st.issues.byRule && st.issues.byRule.D1) || 0); // D1 candidates are listed on the "Needs your eye" line
    // 0.7.13: the notes really over the threshold, not the queue (empty once the worker gave up).
    const over = as.over ? as.over.count : as.pendingCount;
    const blocked = as.enabled && as.over ? as.over.blocked : [];
    const whole = blocked.length ? ` Not split: ${blocked.slice(0, 2).map((b) => `${b.note} (${b.why})`).join(", ")}${blocked.length > 2 ? `, +${blocked.length - 2} more` : ""}.` : "";
    let paren = `auto-split ${as.enabled ? "on" : "off"}`;
    if (archive && typeof archive.status === "function") {
      const ar = archive.status();
      paren += `, archive ${ar.enabled ? "on" : "off"}`;
    }
    // 0.7.13: only when there is something to look at (what is set aside after a rollback is not).
    const k = journal && typeof journal.kept === "function" ? journal.kept() : null;
    const waiting = k && k.waiting ? ` ${k.waiting} interrupted change${k.waiting === 1 ? "" : "s"} not settled yet.` : "";
    const damaged = k && k.unreadable ? ` ${k.unreadable} damaged change file${k.unreadable === 1 ? "" : "s"} kept in the data folder (write-journal).` : "";
    return `maintenance: ${issues} structure issue${issues === 1 ? "" : "s"}, ${over} note${over === 1 ? "" : "s"} over threshold (${paren}).${whole}${waiting}${damaged}`;
  }

  /**
   * "maintenance this week: S split, F structure fixes, A archived, D duplicates found, C AI
   * calls." — one compact line (lib/weekly-report.js, the last 7 days of each of the four
   * workers' own event logs), only when autoSplit/structure were both handed to createTools()
   * (same gate as maintenanceLine() above — "" otherwise, so output is unchanged for any caller
   * that does not wire this in). archive/duplicates/structure are each optional on top of that,
   * same as maintenanceLine(). Never a secret — only counts. Engine loop, round 4: only the
   * counts above zero are named ("maintenance this week: 5 split, 52 AI calls."), and the line
   * is left out when all are zero.
   */
  /**
   * 0.6.0 — the "Needs your eye" line: ONE compact line naming what needs the owner's eye, and nothing
   * else: the structure issues still standing (count by rule), the D1 possible-duplicate candidates,
   * the last AI error a worker reported. Omitted entirely (empty string) when nothing is pending.
   */
  const WATCH_LABEL = "Needs your eye:";
  const WATCH_RULE_WORDS = {
    R1: ["part listed in the index", "parts listed in the index"],
    R2: ["part without an Up link", "parts without an Up link"],
    R3: ["stale hub part list", "stale hub part lists"],
    R4: ["part listing siblings", "parts listing siblings"],
    R5: ["orphan note", "orphan notes"],
    R6: ["note in the wrong index section", "notes in the wrong index section"],
    R7: ["note with an unknown theme", "notes with an unknown theme"],
    R8: ["subtheme written two ways", "subthemes written two ways"],
  };
  function watchLine() {
    if (!structure || typeof structure.status !== "function") return "";
    const st = structure.status();
    const byRule = (st.issues && st.issues.byRule) || {};
    const parts = [];
    const rules = Object.keys(byRule).filter((r) => r !== "D1" && byRule[r] > 0).sort();
    // 0.7.2: each rule in a few plain words, its code kept as the handle ("4 parts listed in the index (R1)").
    for (const r of rules) { const n = byRule[r], w = WATCH_RULE_WORDS[r] || ["structure issue", "structure issues"]; parts.push(`${n} ${w[n === 1 ? 0 : 1]} (${r})`); }
    const nDup = byRule.D1 || 0;
    if (nDup) parts.push(`${nDup} possible duplicate${nDup === 1 ? "" : "s"} (D1)`);
    let lastErr = null;
    for (const w of [structure, autoSplit, archive]) {
      const e = w && typeof w.status === "function" ? w.status().lastError : null;
      if (e && e.message && (!lastErr || (e.t || 0) > (lastErr.t || 0))) lastErr = e;
    }
    // 0.7.1: the same note failing the same way scan after scan (split-failed / fix-failed) is stuck, not quiet.
    const stuck = [];
    for (const w of [structure, autoSplit]) {
      const st2 = w && typeof w.status === "function" ? w.status().stuck : null;
      if (Array.isArray(st2)) for (const x of st2) stuck.push(x);
    }
    const extras = []; // these carry their own commas and colons: set apart with "; "
    if (stuck.length) extras.push(`${stuck.length} stuck (same failure 3+ scans): ${stuck.slice(0, 3).map((x) => x.note + (x.cause && x.cause.plain ? " (" + x.cause.plain + ")" : "")).join("; ")}${stuck.length > 3 ? ", …" : ""}`);
    const paused = autoSplit && typeof autoSplit.status === "function" ? autoSplit.status().paused : null;
    if (paused && paused.cause) extras.push(`auto-split paused: ${paused.cause.plain}`);
    if (lastErr) extras.push(`last AI error: ${String(lastErr.message).replace(/\s+/g, " ").slice(0, 120)}`);
    const all = (parts.length ? [parts.join(", ")] : []).concat(extras);
    return all.length ? `${WATCH_LABEL} ${all.join("; ")}.` : "";
  }

  function weeklyLine({ duplicates = true } = {}) {
    if (!autoSplit || typeof autoSplit.recentEvents !== "function" || !structure || typeof structure.recentEvents !== "function") return "";
    const since = weeklyReport.weeklyReportSince(Date.now());
    const evOf = (w) => (w && typeof w.recentEvents === "function" ? w.recentEvents(since) : []);
    const wk = weeklyReport.buildWeeklyReport({
      autoSplitEvents: evOf(autoSplit), structureEvents: evOf(structure), archiveEvents: evOf(archive),
      duplicateCandidates: structure.status().issues.byRule.D1 || 0,
    });
    // Engine loop, round 4: a count of zero is not said ("0 split, 0 archived…" told the reader
    // nothing at every session start), and a week where nothing happened has no line at all.
    const items = [
      [wk.notesSplit, "split", "split"], [wk.structureFixes, "structure fix", "structure fixes"], [wk.sectionsArchived, "archived", "archived"],
      [duplicates ? wk.duplicatesFound : 0, "possible duplicate", "possible duplicates"], [wk.aiCalls, "AI call", "AI calls"],
    ].filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
    return items.length ? `maintenance this week: ${items.join(", ")}.` : "";
  }

  /**
   * memory_core cache (0.5.10): the full build (hub-spoke detect() over EVERY note, index-tree
   * parse, matchHub, truncateToBudget…) measured 130-260 ms in production, almost entirely re-done
   * identically at every session start — same cwd, same budget, same notes. Keyed by the inputs
   * that can change the BUILT text (idx.title covers "which index note", plus cwd/projectHints/
   * budgetTokens — coreMap is fixed per server so folding it in is belt-and-suspenders, not load-
   * bearing) and bucketed by `store.version()` (lib/store/store.js: a monotonic counter already
   * bumped on every scan/event-apply/direct write — cheap to read, `fresh()` is a no-op once
   * loaded). A version change invalidates the WHOLE cache at once (every old entry was built from
   * notes that no longer reflect the store) rather than tracking per-key staleness. Capped so a
   * server fielding many distinct cwd/project combos never grows this unboundedly between writes.
   */
  let coreCacheVersion = -1;
  let coreCacheMap = new Map();
  const CORE_CACHE_MAX = 50;

  function buildCoreUncached({ idx, cwd, projectHints, budgetTokens }) {
    const tree = indexTree.parseIndexTree(idx.raw);
    const entries = tree.groups.flatMap((g) => g.entries);
    const notesById = new Map();
    for (const e of entries) { const n = store.resolve(e.id); if (n) notesById.set(e.id, n); }
    // A coreMap target (trusted config) may be a hub that is not itself listed in the index
    // (e.g. a project hub filed under another hub): resolve it too, or it would read "not found".
    for (const slug of Object.values(coreMap || {})) {
      if (typeof slug === "string" && !notesById.has(slug)) { const n = store.resolve(slug); if (n) notesById.set(slug, n); }
    }
    const hubIds = hubEntryIds(entries, idx.title);
    return memoryCore.buildMemoryCore({ cwd, projectHints, tree, entries, notesById, coreMap, budgetTokens, hubIds, dataDir });
  }

  function cachedCore({ idx, cwd, projectHints, budgetTokens }) {
    const v = store.version();
    if (v !== coreCacheVersion) { coreCacheMap.clear(); coreCacheVersion = v; }
    const key = JSON.stringify([idx.title, cwd, projectHints, budgetTokens, coreMap]);
    const hit = coreCacheMap.get(key);
    if (hit) return hit;
    const built = buildCoreUncached({ idx, cwd, projectHints, budgetTokens });
    if (coreCacheMap.size >= CORE_CACHE_MAX) coreCacheMap.clear();
    coreCacheMap.set(key, built);
    return built;
  }

  // The maintenance/weekly tail: its own inputs (autoSplit/structure/archive/duplicates status(),
  // the last 7 days of each worker's event log) do not move with the store's note `version()` —
  // re-reading them on every call bought nothing when memory_core is hit repeatedly within the
  // same minute. Re-read at most every 60 s; a cache hit only ever returns text up to 60 s stale.
  const CORE_TAIL_MAX_AGE_MS = 60000;
  let coreTailCache = { at: -Infinity, text: "" };

  function cachedTail() {
    const now = Date.now();
    if (now - coreTailCache.at > CORE_TAIL_MAX_AGE_MS) {
      let ml = maintenanceLine();
      const al = watchLine();
      // 0.7.1: the "Needs your eye" line already gives the same structure-issue count, by rule — say it once.
      if (/ \(R\d+\)/.test(al)) ml = ml.replace(/^maintenance: \d+ structure issues?, /, "maintenance: ");
      // 0.7.2: same for the possible duplicates: the weekly line repeated the very same current count.
      const wl = weeklyLine({ duplicates: !/ \(D1\)/.test(al) });
      coreTailCache = { at: now, text: [ml, wl, al].filter(Boolean).join("\n") };
    }
    return coreTailCache.text;
  }

  function memory_core(args) {
    const format = fmtOf(args.output_format);
    const idx = findIndexNote();
    if (!idx) return noIndexResult(format);
    const cwd = str(args.cwd, "");
    const projectHints = Array.isArray(args.project) ? args.project.map((x) => str(x)).filter(Boolean)
      : (typeof args.project === "string" && args.project.trim() ? [args.project.trim()] : []);
    const budgetTokens = int(args.budget_tokens, 1500, { min: 100, max: 20000, name: "budget_tokens" });
    const built = cachedCore({ idx, cwd, projectHints, budgetTokens });
    const tail = cachedTail();
    const text = tail ? built.text.replace(/\n*$/, "\n") + tail + "\n" : built.text;
    if (format === "json") return jsonResult({ ...built.meta, text });
    return textResult(text);
  }

  function memory_index_level(args) {
    const format = fmtOf(args.output_format);
    const idx = findIndexNote();
    if (!idx) return noIndexResult(format);
    const level = int(args.level, 0, { min: 0, max: 2, name: "level" });
    const group = args.group != null && str(args.group).trim() ? str(args.group).trim() : null;
    const tree = indexTree.parseIndexTree(idx.raw);
    const entries = tree.groups.flatMap((g) => g.entries);
    // Level 2 is the index exactly as stored: no hub filtering to compute (and nothing to save by
    // computing it) when the whole thing is being returned anyway.
    const hubIds = level < 2 ? hubEntryIds(entries, idx.title) : null;
    const titleOf = (id) => { const n = store.resolve(id); return (n && n.title) || id; };
    const text = indexTree.renderLevel(tree, level, { group, titleOf, hubIds });
    if (format === "json") return jsonResult({ level, group, text, tokens: estimateTokens(text) });
    return textResult(text);
  }

  // ---- projects / workspaces / diagnostics ----

  function list_memory_projects(args) {
    if (fmtOf(args.output_format) === "json") {
      return jsonResult({ projects: [{ name: project, path: store.root, is_default: true, external_id: projectId, source: "local" }], default_project: project });
    }
    return textResult(`Available projects:\n- ${project} (local) [${projectId}]\n\nThis memglow memory server serves this single project; the \`project\` argument of every tool can be omitted.`);
  }

  function list_workspaces(args) {
    if (fmtOf(args.output_format) === "json") return jsonResult({ workspaces: [{ name: "local", type: "local", projects: [project] }], current_workspace: "local" });
    return textResult(`Available workspaces:\n- local (this memglow memory server; project: ${project})`);
  }

  function basic_memory_diagnostics() {
    const s = store.stats();
    const lines = [
      "# memglow memory server — diagnostics", "",
      `- version: ${SERVER_VERSION} (preview)`,
      `- mode: ${readOnly ? "read-only (phase A / shadow mode)" : "read-write"}`,
      ...(writer && !readOnly ? (() => { const w = writer.stats(); return [`- writes: ${w.writes} since start (${w.failed} failed, ${w.queued} queued)${w.lastWriteAt ? `, last at ${new Date(w.lastWriteAt).toISOString()}` : ""}; deleted notes go to .trash/; on-write hook: ${w.onWrite ? "on" : "off"}`]; })() : []),
      `- project: ${project}`,
      `- root: ${store.root}`,
      `- notes indexed: ${s.notes}`,
      `- files skipped: ${s.skipped}`,
      `- index version: ${s.version}`,
      `- last scan: ${s.lastScanAt ? new Date(s.lastScanAt).toISOString() : "never"} (${s.lastScanMs.toFixed(1)} ms; index age ${s.lastScanAt ? ((Date.now() - s.lastScanAt) / 1000).toFixed(1) : "?"} s)`,
      `- first scan: ${s.firstScanMs} ms`,
      `- file watching: ${s.watching ? "on" : "off"}; rescan every ${s.pollMs} ms`,
      `- uptime: ${Math.round((Date.now() - startedAt) / 1000)} s`,
      `- runtime: Node.js ${process.version} on ${os.platform()} ${os.arch()}`,
      (() => {
        const st = semantic.stats();
        return st.configured
          ? `- search: lexical (BM25-style, accent folding, EN+FR stop-words) + semantic (${st.provider} ${st.model}, ${st.chunks} chunk(s) over ${st.notes} note(s)${st.down ? ", provider currently unreachable — falling back to lexical" : ""}); default search_type: ${engine.defaultSearchType}`
          : "- search: lexical (BM25-style, accent folding, EN+FR stop-words); vector / semantic / hybrid run the same engine (semantic search not configured — see README \"Semantic search (optional)\")";
      })(),
    ];
    const twins = sameFileTwins(store.notes());
    if (twins.length) {
      lines.push("", "## Same file under several paths (an interrupted move leaves two hard links; or a symlink): keep one");
      for (const t of twins.slice(0, 50)) lines.push(`- ${t.join(", ")}`);
    }
    const col = store.collisions();
    if (col.length) {
      lines.push("", "## Permalink collisions (several files declare the same permalink; the first one wins)");
      for (const c of col.slice(0, 50)) lines.push(`- ${c.permalink}: ${c.files.join(", ")} → serves ${c.winner}`);
    }
    if (s.warnings.length) {
      lines.push("", "## Files skipped or partly read");
      for (const w of s.warnings.slice(0, 50)) lines.push(`- ${w.file}: ${w.message}`);
    }
    return textResult(lines.join("\n"));
  }

  const HANDLERS = new Map(Object.entries({
    search_notes, read_note, view_note, read_content, build_context, recent_activity, list_directory,
    list_memory_projects, list_workspaces, basic_memory_diagnostics, search, fetch: fetchTool,
    memory_core, memory_index_level,
  })); // a Map: "toString", "constructor", "__proto__"… are unknown tools, not Object.prototype members

  /** Lean answers: the answer once — its { result } structuredContent copy dropped (the same
   * object is returned, so its out-of-band search metadata stays attached). */
  function once(name, r) {
    if (r && typeof r === "object" && "structuredContent" in r && !LEAN_KEEPS_STRUCTURED.has(name)) delete r.structuredContent;
    return r;
  }
  function call(name, args) {
    const out = callFull(name, args);
    if (!lean || !out) return out;
    return isThenable(out) ? out.then((r) => once(name, r)) : once(name, out);
  }

  /** Runs a tool call: `call(name, args)` → MCP result (never throws). */
  function callFull(name, args) {
    const a = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    if (WRITE_TOOLS.has(name)) {
      if (readOnly) return errorResult(READ_ONLY_MESSAGE);
      if (!writes) return errorResult(WRITES_UNAVAILABLE);
      const fail = (e) => {
        if (e instanceof ArgError || e instanceof ToolError || e instanceof WriteError || e instanceof EditError) return errorResult(`Error calling tool '${name}': ${e.message}`);
        return errorResult(`Error calling tool '${name}': internal error (${e && e.message})`);
      };
      try { return writes[name](a).catch(fail); } catch (e) { return Promise.resolve(fail(e)); }
    }
    if (UNSUPPORTED_TOOLS.has(name)) return errorResult(`${name}: ${UNSUPPORTED_MESSAGE}`);
    const h = typeof name === "string" ? HANDLERS.get(name) : undefined;
    if (!h) return null;
    const fail = (e) => {
      if (e instanceof ToolError) return errorResult(`Error calling tool '${name}': ${e.message}`);
      return errorResult(`Error calling tool '${name}': internal error (${e && e.message})`);
    };
    try {
      const out = h(a);
      // search_notes (and search): a Promise exactly when the semantic engine is merging this
      // query (lib/store/search.js); mergeAsync never rejects in practice, but a handler's own
      // formatting after it resolves still runs under this same safety net as any other tool.
      return isThenable(out) ? out.then((v) => v, fail) : out;
    } catch (e) { return fail(e); }
  }

  return { call, tools: lean ? leanToolList(TOOLS) : TOOLS, engine, warm: () => engine.warm() };
}

/** Groups of notes that are the same file (same inode) under different paths. */
function sameFileTwins(notes) {
  const byIno = new Map();
  for (const n of notes) {
    const ino = String(n.statKey || "").split(":").pop();
    if (!ino || ino === "0" || ino === "undefined") continue;
    const a = byIno.get(ino);
    if (a) a.push(n.rel); else byIno.set(ino, [n.rel]);
  }
  return [...byIno.values()].filter((a) => a.length > 1);
}

module.exports = { leanToolList, SERVE_EXT, sameFileTwins, createTools, SERVER_VERSION, READ_ONLY_MESSAGE, WRITES_UNAVAILABLE, UNSUPPORTED_MESSAGE, MAX_QUERY_CHARS, MAX_QUERY_TERMS };
