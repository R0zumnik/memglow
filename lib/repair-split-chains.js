"use strict";
/**
 * Repair of runaway auto-split chains (a bug re-split a note's part again and again, leaving
 * `<base>-parts-details-parts-details-…` chains: ~1 KB stub notes on the way down, the whole body in
 * the deepest note, one hub bullet per level).
 *
 *   memglow repair-chains --root <kb> [--apply] [--report <file>]
 *
 * Dry-run by default. Golden rule = zero loss, so nothing is deleted: removed notes go to
 * `<root>/.trash/<timestamp>/<same relative path>` (the folder delete_note uses), every file that is
 * rewritten (hub, linking notes) is first copied there too, and a chain is only touched after PROOF:
 * every non-empty content line of every note of the chain is present in the kept leaf, the hub or
 * the base note — except generated lines (frontmatter, `Up:`, chain-link bullets, a `## Parts`
 * heading) and the one short summary paragraph of a pure stub (AI text written by the split; the
 * stub itself stays in the trash). Anything else unique → the chain is SKIPPED and the reason reported.
 *
 * Detection (per folder): notes are put in a tree by slug prefix (the longest other slug that is a
 * "-"-boundary prefix is the parent). A child subtree of a note is a runaway chain when one of its
 * members is deeper than 2 levels below that note, repeats a token in its suffix, or has a name over
 * 150 chars; it must also be linear, every member must carry a generated `Up: … — split on` line and
 * all must agree on the same hub (`part_of`), or it is skipped. Notes outside such a subtree
 * (`-observations`, `-relations`, a normal `-parts`) are never touched.
 */
const fs = require("fs");
const path = require("path");

const MAX_DEPTH = 2;
const MAX_NAME = 150;
const MAX_SLUG = 60;
const GENERIC_HEADINGS = new Set(["parts", "part", "details", "detail", "contents", "content", "main", "core", "body", "section", "sections", "notes", "note", "full", "all"]);
const SKIP_DIRS = new Set(["node_modules", "@eaDir", "#recycle", "#snapshot", "__pycache__"]);
const LINK_RE = /\[\[([^\]|#\n]+)([#|][^\]\n]*)?\]\]/g;

const norm = (l) => l.replace(/\s+/g, " ").trim();

function splitFm(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { fm: null, body: text };
  return { fm: m[1], body: text.slice(m[0].length) };
}
function fmGet(fm, key) {
  if (!fm) return null;
  const lines = fm.split("\n");
  const i = lines.findIndex((l) => l.startsWith(key + ":"));
  if (i < 0) return null;
  let v = lines[i].slice(key.length + 1).trim();
  for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]); j++) v += " " + lines[j].trim();
  v = v.replace(/\s+/g, " ").trim();
  if (/^'.*'$/.test(v)) v = v.slice(1, -1).replace(/''/g, "'");
  else if (/^".*"$/.test(v)) v = v.slice(1, -1);
  return v;
}
function fmSet(fm, key, value) {
  const lines = fm.split("\n");
  const i = lines.findIndex((l) => l.startsWith(key + ":"));
  if (i < 0) { lines.push(`${key}: ${value}`); return lines.join("\n"); }
  let j = i + 1;
  while (j < lines.length && /^\s+\S/.test(lines[j])) j++;
  lines.splice(i, j - i, `${key}: ${value}`);
  return lines.join("\n");
}

function walk(root) {
  const out = [];
  (function rec(dir) {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory()) { if (!e.name.startsWith(".") && !SKIP_DIRS.has(e.name)) rec(path.join(dir, e.name)); }
      else if (e.isFile() && e.name.endsWith(".md")) out.push(path.join(dir, e.name));
    }
  })(root);
  return out;
}

function parentSlug(slug, set) {
  let i = slug.lastIndexOf("-");
  while (i > 0) { const p = slug.slice(0, i); if (set.has(p)) return p; i = slug.lastIndexOf("-", i - 1); }
  return null;
}

/** Is `n` (a member, relative to base) a runaway marker? */
function runaway(slug, base, relDepth) {
  if (relDepth > MAX_DEPTH) return "depth " + relDepth;
  if (slug.length > MAX_NAME) return "name over " + MAX_NAME + " chars";
  const toks = slug.slice(base.length + 1).split("-");
  const seen = new Set();
  for (const t of toks) { if (seen.has(t) && t.length > 1) return `repeated token "${t}"`; seen.add(t); }
  return null;
}

function contentLines(body, chainSlugs) {
  const out = [];
  for (const raw of body.split("\n")) {
    const l = norm(raw);
    if (!l) continue;
    if (/^Up:/i.test(l)) continue;
    if (/^#{1,6}\s*parts\s*$/i.test(l)) continue;
    const links = [...l.matchAll(LINK_RE)].map((m) => m[1].trim());
    if (/^[-*]\s*\[\[/.test(l) && links.length && links.every((s) => chainSlugs.has(s))) continue;
    out.push(l);
  }
  return out;
}

function plan(root) {
  root = path.resolve(root);
  const files = walk(root);
  const notes = new Map(); // abs -> note
  const byDir = new Map();
  for (const abs of files) {
    let text; try { text = fs.readFileSync(abs, "utf8"); } catch { continue; }
    const slug = path.basename(abs, ".md");
    const { fm, body } = splitFm(text);
    const n = { abs, rel: path.relative(root, abs), slug, text, fm, body, dir: path.dirname(abs) };
    notes.set(abs, n);
    if (!byDir.has(n.dir)) byDir.set(n.dir, new Map());
    byDir.get(n.dir).set(slug, n);
  }
  const bySlugAll = new Map();
  for (const n of notes.values()) { if (!bySlugAll.has(n.slug)) bySlugAll.set(n.slug, []); bySlugAll.get(n.slug).push(n); }

  const chains = [], skipped = [];
  for (const [dir, slugMap] of byDir) {
    const set = new Set(slugMap.keys());
    const children = new Map();
    for (const s of set) { const p = parentSlug(s, set); if (p) { if (!children.has(p)) children.set(p, []); children.get(p).push(s); } }
    const claimed = new Set();
    const order = [...set].sort((a, b) => a.length - b.length);
    for (const base of order) {
      if (claimed.has(base)) continue;
      for (const c of (children.get(base) || []).sort()) {
        // subtree of c with depth relative to base
        const members = []; let reason = null;
        (function rec(s, d) { members.push(s); reason = reason || runaway(s, base, d); for (const k of (children.get(s) || [])) rec(k, d + 1); })(c, 1);
        if (!reason || members.length < 3 || members.some((m) => claimed.has(m))) continue; // a lone long name is not a chain
        members.forEach((m) => claimed.add(m));
        const r = buildChain(dir, slugMap, children, base, c, members, reason, bySlugAll, notes, root);
        (r.skip ? skipped : chains).push(r.skip || r.chain);
      }
    }
  }
  const linkEdits = planLinkEdits(notes, chains);
  return { root, chains, skipped, linkEdits, notes };
}

function buildChain(dir, slugMap, children, base, top, members, reason, bySlugAll, notes, root) {
  const rel = (s) => slugMap.get(s).rel;
  const sk = (why) => ({ skip: { base, top, members: members.length, reason: why, files: members.map(rel) } });
  const branching = members.filter((m) => (children.get(m) || []).length > 1);
  if (branching.length) return sk(`not a linear chain (${branching.length} member(s) have several children, first: ${branching[0].slice(0, 80)})`);
  const ordered = []; { let s = top; while (s) { ordered.push(s); s = (children.get(s) || [])[0]; } }
  const leafSlug = ordered[ordered.length - 1];
  const hubs = new Set();
  for (const s of ordered) {
    const n = slugMap.get(s);
    const up = /^Up:\s*\[\[([^\]|#]+)[^\]]*\]\]\s*—\s*split on \d{4}-\d{2}-\d{2}/m.exec(n.body);
    if (!up) return sk(`member ${s.slice(0, 80)} has no generated "Up: … — split on" line (not a pure auto-split part)`);
    hubs.add(fmGet(n.fm, "part_of") || up[1].trim());
    hubs.add(up[1].trim());
  }
  if (hubs.size !== 1) return sk(`members disagree on their hub: ${[...hubs].join(", ")}`);
  const hubSlug = [...hubs][0];
  const hubCands = bySlugAll.get(hubSlug) || [];
  const hub = hubCands.find((h) => h.dir === dir) || (hubCands.length === 1 ? hubCands[0] : null);
  if (!hub) return sk(`hub note "${hubSlug}" not found (or ambiguous)`);
  if (ordered.includes(hubSlug)) return sk("the hub is itself a chain member");
  const baseNote = slugMap.get(base);
  const leaf = slugMap.get(leafSlug);
  const chainSet = new Set(ordered);

  // zero-loss proof
  const keep = new Set([...contentLines(leaf.body, chainSet), ...contentLines(hub.body, chainSet), ...contentLines(baseNote.body, chainSet)]);
  const keepRaw = new Set([...leaf.body.split("\n"), ...hub.body.split("\n"), ...baseNote.body.split("\n")].map(norm));
  const stubSummaries = [];
  for (const s of ordered) {
    if (s === leafSlug) continue;
    const n = slugMap.get(s);
    const missing = contentLines(n.body, chainSet).filter((l) => !keep.has(l) && !keepRaw.has(l));
    if (!missing.length) continue;
    const plain = missing.every((l) => !/^([-*>|#]|\d+[.)])/.test(l));
    if (plain && missing.length <= 3 && missing.join(" ").length <= 800) stubSummaries.push({ slug: s, lines: missing });
    else return sk(`intermediate ${s.slice(0, 90)} has unique content not present in the leaf or hub: "${(missing.find((l) => /^([-*>|#]|\d+[.)])/.test(l)) || missing[0]).slice(0, 100)}"${missing.length > 1 ? ` (+${missing.length - 1} more line(s))` : ""}`);
  }

  // new slug
  const first = /^#{1,6}\s+(.+?)\s*#*\s*$/m.exec(leaf.body.split("\n").filter((l) => !/^Up:/i.test(l)).join("\n"));
  let h = first ? first[1].toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") : "";
  if (!h || h.split("-").every((t) => GENERIC_HEADINGS.has(t))) h = "log";
  let newSlug = base + "-" + h;
  if (newSlug.length > MAX_SLUG) {
    const toks = h.split("-"); while (toks.length > 1 && (base + "-" + toks.join("-")).length > MAX_SLUG) toks.pop();
    newSlug = base + "-" + toks.join("-");
    if (newSlug.length > MAX_SLUG) newSlug = base + "-log";
  }
  const taken = (s) => slugMap.has(s) && !chainSet.has(s) || (bySlugAll.get(s) || []).some((x) => !chainSet.has(x.slug) || x.dir !== dir);
  const stem = newSlug; for (let i = 2; taken(newSlug); i++) newSlug = `${stem}-${i}`;

  // rewrite of the leaf
  let fm = leaf.fm;
  const desc = fmGet(leaf.fm, "description") || "";
  if (fm != null) {
    fm = fmSet(fm, "title", newSlug);
    if (fmGet(fm, "name") != null) fm = fmSet(fm, "name", newSlug);
    const pl = fmGet(fm, "permalink");
    if (pl != null) fm = fmSet(fm, "permalink", pl.replace(/[^/]*$/, newSlug));
    fm = fmSet(fm, "part_of", hubSlug);
  }
  let body = leaf.body.replace(/^(Up:\s*)\[\[[^\]]*\]\]/m, `$1[[${hubSlug}]]`);
  const lines = body.split("\n"); const headingChanges = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{2})\s+Parts\s*$/i.exec(lines[i]);
    if (!m) continue;
    let holds = false;
    for (let j = i + 1; j < lines.length && !/^#{1,2}\s/.test(lines[j]); j++) {
      const l = norm(lines[j]); if (!l) continue;
      if (!(/^[-*]\s*\[\[[^\]]+\]\]/.test(l) && l.replace(LINK_RE, "").replace(/^[-*]\s*|[—–-]/g, "").length < 200)) { holds = true; break; }
    }
    if (holds) { lines[i] = "## Log"; headingChanges.push(i + 1); }
  }
  body = lines.join("\n");
  const newLeafText = (fm != null ? `---\n${fm}\n---\n` : "") + body;

  // hub rewrite
  const hubLines = hub.text.split("\n");
  const removed = []; const kept = []; let insertAt = -1;
  for (const l of hubLines) {
    const m = /^\s*[-*]\s*\[\[([^\]|#\n]+)[^\]\n]*\]\]/.exec(l);
    if (m && chainSet.has(m[1].trim())) { if (insertAt < 0) insertAt = kept.length; removed.push(l); } else kept.push(l);
  }
  const hook = (desc || "full log").replace(/\.+$/, "");
  const newBullet = `- [[${newSlug}]] — ${hook}`;
  const added = [];
  if (insertAt < 0) {
    let pi = kept.findIndex((l) => /^##\s+Parts\s*$/i.test(l));
    if (pi < 0) { while (kept.length && !kept[kept.length - 1].trim()) kept.pop(); kept.push("", "## Parts", newBullet, ""); }
    else { let j = pi + 1; while (j < kept.length && /^\s*[-*]\s/.test(kept[j])) j++; kept.splice(j, 0, newBullet); }
  } else kept.splice(insertAt, 0, newBullet);
  added.push(newBullet);
  const newHubText = kept.join("\n");

  return { chain: {
    dir, base, hub: hub.slug, hubAbs: hub.abs, hubRel: hub.rel, reason, members: ordered, leafSlug, leafAbs: leaf.abs, leafRel: leaf.rel,
    newSlug, newAbs: path.join(dir, newSlug + ".md"), newRel: path.relative(root, path.join(dir, newSlug + ".md")),
    newLeafText, headingChanges, newHubText, hubRemoved: removed, hubAdded: added,
    trashed: ordered.filter((s) => s !== leafSlug).map((s) => ({ slug: s, abs: slugMap.get(s).abs, rel: slugMap.get(s).rel, bytes: Buffer.byteLength(slugMap.get(s).text) })),
    stubSummaries, linesProved: contentLines(leaf.body, chainSet).length,
  } };
}

function planLinkEdits(notes, chains) {
  const map = new Map();
  for (const c of chains) for (const s of c.members) map.set(s, c.newSlug);
  const gone = new Set(chains.flatMap((c) => c.trashed.map((t) => t.abs)));
  const leaves = new Set(chains.map((c) => c.leafAbs));
  const hubs = new Set(chains.map((c) => c.hubAbs));
  const edits = [];
  for (const n of notes.values()) {
    if (gone.has(n.abs) || leaves.has(n.abs)) continue;
    let text = n.text;
    if (hubs.has(n.abs)) {
      const cs = chains.filter((c) => c.hubAbs === n.abs);
      text = cs.length === 1 ? cs[0].newHubText : applyHubs(n.text, cs);
    }
    const out = text.replace(LINK_RE, (a, t, r) => (map.has(t.trim()) ? `[[${map.get(t.trim())}${r || ""}]]` : a));
    if (out !== n.text) edits.push({ abs: n.abs, rel: n.rel, text: out, isHub: hubs.has(n.abs), links: all(text, map) });
  }
  for (const c of chains) c.newLeafText = c.newLeafText.replace(LINK_RE, (a, t, r) => (map.has(t.trim()) ? `[[${map.get(t.trim())}${r || ""}]]` : a));
  return edits;
}
function all(text, map) { let k = 0; text.replace(LINK_RE, (a, t) => { if (map.has(t.trim())) k++; return a; }); return k; }
function applyHubs(text, cs) {
  // several chains share one hub: strip every chain bullet, then insert each chain's new bullet.
  const set = new Set(cs.flatMap((c) => c.members));
  const lines = text.split("\n"); const kept = []; let at = -1;
  for (const l of lines) { const m = /^\s*[-*]\s*\[\[([^\]|#\n]+)[^\]\n]*\]\]/.exec(l); if (m && set.has(m[1].trim())) { if (at < 0) at = kept.length; } else kept.push(l); }
  if (at < 0) at = kept.length;
  kept.splice(at, 0, ...cs.flatMap((c) => c.hubAdded));
  return kept.join("\n");
}

function report(p, applied) {
  const out = [];
  out.push(`memglow repair-chains — ${applied ? "APPLIED" : "DRY RUN (nothing written)"}`);
  out.push(`root: ${p.root}`);
  out.push(`chains found: ${p.chains.length + p.skipped.length}; repairable: ${p.chains.length}; skipped: ${p.skipped.length}`);
  let nTrash = 0;
  for (const c of p.chains) {
    nTrash += c.trashed.length;
    out.push("", `== chain under "${c.base}" (hub "${c.hub}") — detected: ${c.reason}`);
    out.push(`   ${c.members.length} notes, deepest: ${c.leafSlug.length} chars`);
    out.push(`   KEEP (moved)  ${c.leafRel.length > 110 ? c.leafRel.slice(0, 50) + "…" + c.leafRel.slice(-55) : c.leafRel}`);
    out.push(`        -> ${c.newRel}   (title, name, permalink, part_of=${c.hub}, Up: fixed${c.headingChanges.length ? `; "## Parts" -> "## Log" at line ${c.headingChanges.join(",")}` : ""})`);
    out.push(`   TRASH         ${c.trashed.length} intermediate note(s), ${c.trashed.reduce((a, t) => a + t.bytes, 0)} bytes -> <root>/.trash/<timestamp>/…`);
    for (const t of c.trashed) out.push(`     - ${t.slug.length > 100 ? t.slug.slice(0, 45) + "…" + t.slug.slice(-50) : t.slug}`);
    out.push(`   PROOF         ${c.linesProved} leaf content lines kept; every other line found in leaf/hub/base, generated (Up:, chain bullets, "## Parts"), or a stub summary (${c.stubSummaries.length} dropped from the live tree, kept in the trash)`);
    for (const s of c.stubSummaries) out.push(`     summary of ${s.slug.slice(-40)}: ${s.lines.join(" ").slice(0, 100)}`);
    out.push(`   HUB ${c.hubRel}: -${c.hubRemoved.length} chain bullet(s), +${c.hubAdded.length}:`);
    out.push(`     + ${c.hubAdded[0]}`);
    for (const r of c.hubRemoved.slice(0, 3)) out.push(`     - ${r.slice(0, 140)}`);
    if (c.hubRemoved.length > 3) out.push(`     - … ${c.hubRemoved.length - 3} more`);
  }
  const other = p.linkEdits.filter((e) => !e.isHub);
  out.push("", `link rewrites in other notes: ${other.length} file(s)`);
  for (const e of other) out.push(`   ${e.rel}: ${e.links} link(s) -> new slug`);
  if (p.skipped.length) {
    out.push("", "SKIPPED chains (untouched):");
    for (const s of p.skipped) out.push(`   "${s.base}" (${s.members} notes from ${s.top.slice(0, 60)}…): ${s.reason}`);
  }
  // The last lines say what happened, not what would: a dry run never reads "repaired".
  const n = (k, one, many) => `${k} ${k === 1 ? one : many || one + "s"}`;
  const nc = p.chains.length, nb = p.chains.reduce((a, c) => a + c.hubRemoved.length, 0);
  if (!nc && !p.skipped.length) out.push("", "summary: no runaway split chain found. Nothing to do.");
  else if (applied) out.push("", `summary: ${n(nc, "chain")} repaired, ${n(nTrash, "note")} moved to trash, ${nc} kept, ${n(nb, "hub bullet")} removed, ${nc} added, ${n(other.length, "other file")} rewritten, ${n(p.skipped.length, "chain")} skipped`);
  else {
    out.push("", `summary: ${n(nc, "chain")} to repair, ${n(nTrash, "note")} to trash, ${nc} to keep, ${n(nb, "hub bullet")} to remove, ${nc} to add, ${n(other.length, "other file")} to rewrite, ${n(p.skipped.length, "chain")} skipped`);
    out.push(nc ? "Nothing was written. Run again with --apply to make these changes." : "Nothing was written, and nothing can be repaired automatically: see the skipped chains above.");
  }
  return out.join("\n") + "\n";
}

function writeAtomic(abs, text, modeFrom) {
  const tmp = path.join(path.dirname(abs), `.mg-${process.pid}-${Math.random().toString(16).slice(2, 10)}.tmp`);
  fs.writeFileSync(tmp, text);
  try { fs.chmodSync(tmp, fs.statSync(modeFrom || abs).mode & 0o777); } catch { /* new file */ }
  fs.renameSync(tmp, abs);
}

function apply(p) {
  const root = p.root;
  if (!p.chains.length) return { trash: null };
  const trashRoot = path.join(root, ".trash");
  fs.mkdirSync(trashRoot, { recursive: true });
  if (!fs.lstatSync(trashRoot).isDirectory()) throw new Error("the trash folder (.trash) is not a plain folder");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let trash = null;
  for (let i = 0; i < 1000 && !trash; i++) { const t = path.join(trashRoot, i ? `${stamp}-${i}` : stamp); try { fs.mkdirSync(t); trash = t; } catch (e) { if (e.code !== "EEXIST") throw e; } }
  const backup = (abs) => { const dst = path.join(trash, path.relative(root, abs)); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(abs, dst, fs.constants.COPYFILE_EXCL); };
  // 1. everything that changes is first copied to the trash
  for (const c of p.chains) { backup(c.leafAbs); backup(c.hubAbs); for (const t of c.trashed) backup(t.abs); }
  for (const e of p.linkEdits) if (!fs.existsSync(path.join(trash, e.rel))) backup(e.abs);
  // 2. the intermediates leave the tree, then the leaf is written at its new name
  for (const c of p.chains) {
    for (const t of c.trashed) fs.unlinkSync(t.abs);
    writeAtomic(c.newAbs, c.newLeafText, c.leafAbs);
    if (c.newAbs !== c.leafAbs && fs.existsSync(c.leafAbs)) fs.unlinkSync(c.leafAbs);
  }
  for (const e of p.linkEdits) writeAtomic(e.abs, e.text);
  return { trash };
}

function main(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(s));
  const o = { apply: false, root: null, report: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") o.apply = true;
    else if (a === "--root") o.root = argv[++i];
    else if (a === "--report") o.report = argv[++i];
    else if (a === "-h" || a === "--help") { out("usage: memglow repair-chains --root <kb> [--apply] [--report <file>]\n  repairs runaway auto-split chains; dry-run unless --apply; removed notes go to <root>/.trash/\n"); return 0; }
    else { process.stderr.write(`repair-chains: unknown option ${a}\n`); return 2; }
  }
  if (!o.root || !fs.existsSync(o.root)) { process.stderr.write("repair-chains: --root <kb folder> is required\n"); return 2; }
  const p = plan(o.root);
  let res = null;
  if (o.apply) res = apply(p);
  const text = report(p, o.apply) + (res && res.trash ? `trash folder: ${res.trash}\n` : "");
  if (o.report) fs.writeFileSync(o.report, text);
  out(text);
  return 0;
}

module.exports = { plan, apply, report, main };
