"use strict";
/**
 * What a limited token (tokens.js) works on.
 *
 * The filter is at the SOURCE, not on the answers: the tools of a limited token run on a store
 * that holds only the notes it may see (lib/store/store.js, `source`). Search, snippets, scores,
 * "closest notes", links, back-links and recent activity therefore cannot name another note: for
 * them it does not exist, and asking for it answers exactly like a note that was never written.
 *
 * What a visible note SAYS about a hidden one is masked too (memory-server/mask.js): links to it, its
 * path, its file name. A hidden note's title quoted in plain prose is not: that text belongs to the
 * visible note.
 *
 * No proxy lever runs here: they keep state shared by every client (learned aliases, "already
 * seen" views, usage boosts), which would tell one token about another's work.
 */
const fs = require("fs");
const path = require("path");
const { createStore } = require("../lib/store/store");
const { parseNote } = require("../lib/store/note");
const { createTools } = require("./tools");
const { createRpc } = require("./rpc");
const { allows, sameScope, unmatched } = require("./tokens");
const { maskText, hiddenNames, MASK } = require("./mask");

/** The store of the notes `entry` may see. `mask` (tests): what masks a text. */
function createView(store, entry, mask = maskText) {
  let cache = new Map(); // rel → { from, text, note }
  let seen = -1, list = [], before = null, names = null, shownStore = null;
  // A symbolic link shows the file it points to: both paths must be in scope.
  const visible = (n) => {
    if (!allows(entry, n.rel)) return false;
    if (!store.isSymlink(n.rel)) return true;
    try { return allows(entry, path.relative(store.realRoot(), fs.realpathSync(path.join(store.root, n.rel))).split(path.sep).join("/")); } catch { return false; }
  };
  const sameNames = (a, b) => a === b || (a.rel === b.rel && a.title === b.title && a.permalink === b.permalink && a.permalinkDeclared === b.permalinkDeclared);
  // The visible notes as written, only to resolve a link among them first: a hidden note with the
  // same name must not change what a visible one says. Made again only when a name moved.
  const storeOf = (notes) => createStore({ root: store.root, project: store.project, watch: false, pollMs: 0, source: { version: () => 1, refreshNote() {}, notes: () => notes } });

  /**
   * Builds the view of the store as it is now, pausing (yield) about every 15 ms. Everything is made
   * aside and put in place at the end, so another build may run during a pause, and a view that
   * could not be made is made again, never served half done.
   */
  function* build() {
    const v = store.version(), all = store.notes(), lookup = store.lookup(), shown = all.map(visible);
    const shownList = all.filter((n, i) => shown[i]);
    // A text is masked again only when it changed, or when a name appeared, went or changed side.
    const same = before && before.all.length === all.length && all.every((n, i) => shown[i] === before.shown[i] && sameNames(n, before.all[i]));
    const old = same ? cache : new Map(), next = new Map();
    const hidden = same ? names : hiddenNames(all.filter((n, i) => !shown[i]), shownList, store.project);
    const resolving = same ? shownStore : storeOf(shownList);
    const resolve = (target) => (resolving.lookup().resolveLink(target) ? "shown" : lookup.resolveLink(target) ? "hidden" : null);
    const out = [];
    let t0 = Date.now();
    for (const n of shownList) {
      let c = old.get(n.rel);
      if (!c || c.from !== n) {
        if (Date.now() - t0 >= 15) { yield; t0 = Date.now(); }
        const text = mask(n.raw, hidden, resolve, n.dir);
        const note = text === n.raw ? n : Object.assign(parseNote({ rel: n.rel, text, mtimeMs: n.mtimeMs, ctimeMs: n.ctimeMs, size: Buffer.byteLength(text), project: store.project }), { statKey: n.statKey });
        c = { from: n, note };
      }
      next.set(n.rel, c);
      out.push(c.note);
    }
    cache = next; names = hidden; shownStore = resolving; before = { all, shown }; list = out; seen = v;
  }

  const source = {
    version: () => store.version(),
    refreshNote: (rel) => store.refreshNote(rel),
    notes() {
      if (store.version() !== seen) for (const _ of build()); // all at once
      return list;
    },
  };
  const view = createStore({ root: store.root, project: store.project, watch: false, pollMs: 0, source });
  /**
   * The same build without holding the event loop. → null when nothing was left to do within the
   * first 15 ms (an edit), else a promise, resolved once the view is built.
   */
  view.prepare = () => {
    if (store.version() === seen) return null;
    let steps = build();
    if (steps.next().done) return null;
    return (async () => {
      // Written meanwhile: once or twice more (an edit is quick), then the request does the rest.
      for (let pass = 0; pass < 3; pass++) {
        do await new Promise((ok) => setImmediate(ok)); while (!steps.next().done);
        if (store.version() === seen) return;
        steps = build();
      }
    })();
  };
  return view;
}

/** createScopes({ store, tools, leanAnswers, indexNote, log }) → { rpcFor(entry), handleAny(entry, payload, ctx) }: what a limited token talks to. */
function createScopes({ store, tools, structuredRead = true, leanAnswers = false, indexNote, log = () => {} }) {
  const views = new Map(); // scope → tools, shared by the tokens with the same folders
  const viewOf = new WeakMap(), building = new WeakMap(); // tools → its view, its build under way
  function toolsFor(entry) {
    const scope = sameScope(entry);
    if (scope === null) return tools; // every folder: the server's own index (the tool list still applies)
    let t = views.get(scope);
    if (!t) {
      if (views.size >= 20) views.clear();
      const view = createView(store, entry);
      t = createTools({ store: view, readOnly: true, writer: null, structuredRead, leanAnswers, semantic: null, searchUsage: null, coreMap: {}, dataDir: null, ...(indexNote ? { indexNote } : {}), log });
      views.set(scope, t);
      viewOf.set(t, view);
      for (const p of unmatched(entry, store.notes().map((n) => n.rel)).read) log(`memglow memory server: WARNING: token "${entry.name}": read "${p}" matches no note (upper and lower case count)`);
    }
    return t;
  }
  function rpcFor(entry) {
    const base = toolsFor(entry), allowed = new Set(entry.tools);
    return createRpc({
      tools: {
        tools: base.tools.filter((t) => allowed.has(t.name)),
        call(name, args) {
          const ok = allowed.has(name);
          log(`memglow memory server: token "${entry.name}": ${ok ? name : "refused a tool it may not use"}`);
          return ok ? base.call(name, args) : null; // null: "Unknown tool", as for one that does not exist
        },
      },
      instructions: `memglow memory server, limited read-only access. Tools: ${entry.tools.join(", ")}.`,
    });
  }
  /** Builds a scope's view, then its search index, in pieces. → null when there is nothing to wait for. */
  function prepare(entry) {
    const t = toolsFor(entry), view = viewOf.get(t);
    if (!view) return null; // every folder: the server's own index
    let p = building.get(t);
    if (!p) {
      const q = view.prepare();
      if (!q) return null;
      // A failure here comes back, and is answered, when the request itself builds the view.
      p = q.then(() => t.engine.warmAsync()).catch(() => {}).then(() => { building.delete(t); });
      building.set(t, p);
    }
    return p;
  }
  const rpcs = new WeakMap();
  const talk = (entry) => { let r = rpcs.get(entry); if (!r) rpcs.set(entry, r = rpcFor(entry)); return r; };
  /** One request (or batch) of a limited token: a tool call waits for its view; nothing else waits for it. */
  function handleAny(entry, payload, ctx) {
    const rpc = talk(entry);
    const p = [].concat(payload).some((m) => m && m.method === "tools/call") ? prepare(entry) : null;
    return p ? p.then(() => rpc.handleAny(payload, ctx)) : rpc.handleAny(payload, ctx);
  }
  return { rpcFor: talk, handleAny };
}

module.exports = { createScopes, createView, maskText, MASK };
