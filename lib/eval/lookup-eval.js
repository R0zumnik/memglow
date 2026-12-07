"use strict";
/**
 * memglow eval — lookups as the assistant really pays for them, and whether the answer is still
 * in what it was served ("answer still reachable").
 *
 * search-eval.js sizes `search_notes` + a full `read_note`. That is not what a session gets: the
 * levers (lib/proxy-levers.js) sit between the tools and the client and shorten answers. Here
 * each resolved lookup is replayed THROUGH the levers, default settings, one fresh session per
 * episode: the search, then the read of the note that was used.
 *
 * A shorter answer is only a saving if the point of the lookup is still in it. The eval set
 * carries, per episode, the EVIDENCE (lib/eval/extract.js): hashed terms of the note that the
 * assistant went on to write and that were nowhere in the session before. For each episode with
 * at least MIN_EVIDENCE such terms still in today's note:
 *
 *   coverage   share of them present in what was served (search answer + first read);
 *   direct     coverage >= NEED: the lookup was answered without asking for more;
 *   follow-up  otherwise the replay does what the assistant would have to: it asks for the
 *              section holding most of the missing evidence (`memglow_section`, at most
 *              MAX_SECTION_CALLS times), then for the whole note (`memglow_fresh`). Every such
 *              call is made for real, through the levers, and its answer is counted;
 *   lost       evidence still missing after the whole note was asked for (must stay 0).
 *
 * Tokens per lookup: `served` (search + first read), `toAnswer` (+ the follow-up answers), and
 * `effective` = toAnswer + follow-up calls × TURN_TOKENS — an extra call is an extra model turn,
 * priced like bench/replay.js prices one (DEFAULT_TURN_TOKENS). `effective` is the number a
 * token cut has to beat: a cut that forces a second call on one lookup in three is a loss.
 *
 * The evidence is a proxy and a noisy one (a word can be reused by chance; today's note is not
 * the note of the day): read it as a regression detector between two runs on the same set, not
 * as an absolute truth. Episodes without enough evidence are sized, never scored.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { estimateTokens, sectionSpans } = require("../cost");
const { terms } = require("../store/text");
const { termHash } = require("./extract");
const { textOf } = require("../levers/responses");
const { ARG_FRESH, ARG_SECTION } = require("../proxy-levers");

const MIN_EVIDENCE = 3;
const NEED = 0.8;
const MAX_SECTION_CALLS = 2;
const TURN_TOKENS = 5000; // bench/replay.js DEFAULT_TURN_TOKENS

const round = (x, d = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const hashesOf = (text) => { const s = new Set(); for (const t of terms(String(text || ""))) s.add(termHash(t)); return s; };

/** The levers of a default install, on this server's notes; nothing of the machine's own setup. */
function setupLevers({ root, store, env = {} }) {
  const { setupServerLevers } = require("../../memory-server/all-in-one");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "memglow-eval-lv-"));
  // No learnt aliases (they were learnt from these very episodes), nothing written but in `home`.
  const lv = setupServerLevers({ root, store, serverName: "memglow-memory", env: {
    MEMGLOW_HOME: home, MEMGLOW_DATA_DIR: home, MEMGLOW_PROXY_LOG: "0", MEMGLOW_PROXY_SAVINGS_FILE: "0",
    MEMGLOW_PROXY_ALIASES: "0", MEMGLOW_PROXY_LEARN_ALIASES: "0", ...env } });
  return { lv, close: () => { try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* temp */ } } };
}

/**
 * runLookupEval({ tools, store, root, lookups, leverEnv }) → { summary, rows }.
 * `lookups`: [{ ep, target (the store's note), args }] — the episodes search-eval resolved.
 */
function runLookupEval({ tools, store, root, lookups = [], leverEnv = {} }) {
  const { lv, close } = setupLevers({ root, store, env: leverEnv });
  let seq = 0;
  /** One tools/call as a session gets it: through the levers, both ways. → the text served. */
  const call = (name, args, key) => {
    const req = { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } };
    const fwd = lv ? lv.clientMessage(req, key).msg : req;
    const result = tools.call(name, fwd.params.arguments);
    const resp = { jsonrpc: "2.0", id: req.id, result };
    const out = lv ? lv.serverMessage(resp, key).msg : resp;
    return out.result && Array.isArray(out.result.content) ? textOf(out.result.content) : "";
  };
  const rows = [];
  try {
    for (const { ep, target, args } of lookups) {
      const key = "eval:" + ep.id;
      const sText = call("search_notes", { ...args, query: ep.query }, key);
      const rArgs = { identifier: target.permalink };
      const rText = call("read_note", rArgs, key);
      const sTok = estimateTokens(sText), rTok = estimateTokens(rText);
      const row = { id: ep.id, session: ep.session, note: String(target.slug || target.base || "").toLowerCase(), search: sTok, read: rTok, full: estimateTokens(target.raw), served: sTok + rTok, toAnswer: sTok + rTok, followUps: 0 };
      // Evidence still in today's note (a line rewritten since cannot be asked of any answer).
      const ev = ep.evidence && Array.isArray(ep.evidence.terms) && ep.evidence.note === row.note ? ep.evidence.terms : [];
      const inNote = hashesOf(target.raw);
      const need = ev.filter((h) => inNote.has(h));
      if (need.length >= MIN_EVIDENCE) {
        const have = hashesOf(sText + "\n" + rText);
        const cov = () => need.filter((h) => have.has(h)).length / need.length;
        row.evidence = need.length;
        row.coverage = round(cov(), 3);
        row.direct = row.coverage >= NEED;
        const spans = sectionSpans(target.raw).map((sp, i) => ({ n: i + 1, title: sp.title, hashes: hashesOf(target.raw.slice(sp.start, sp.end)) }));
        const more = (extra) => { const t = call("read_note", { ...rArgs, ...extra }, key); row.followUps++; row.toAnswer += estimateTokens(t); for (const h of hashesOf(t)) have.add(h); };
        for (let k = 0; k < MAX_SECTION_CALLS && cov() < NEED; k++) {
          const missing = need.filter((h) => !have.has(h));
          let best = null, bestN = 0;
          for (const sp of spans) { const n = missing.filter((h) => sp.hashes.has(h)).length; if (n > bestN) { best = sp; bestN = n; } }
          if (!best) break;
          more({ [ARG_SECTION]: String(best.n) });
        }
        if (cov() < NEED) more({ [ARG_FRESH]: true });
        row.lost = cov() < NEED;
      }
      row.effective = row.toAnswer + row.followUps * TURN_TOKENS;
      rows.push(row);
    }
  } finally { close(); }
  return { summary: summarize(rows), rows };
}

/** rows → the scorecard block (also used on a subset: the held-out split of a loop). */
function summarize(rows) {
  const scored = rows.filter((r) => r.evidence);
  const m = (k, a = rows) => round(mean(a.map((r) => r[k])), 0);
  return {
    n: rows.length, search: m("search"), read: m("read"), fullNote: m("full"), served: m("served"), toAnswer: m("toAnswer"), effective: m("effective"),
    followUps: round(mean(rows.map((r) => r.followUps)), 3),
    reach: {
      n: scored.length, direct: scored.length ? round(scored.filter((r) => r.direct).length / scored.length) : null,
      coverage: round(mean(scored.map((r) => r.coverage)), 3), lost: scored.filter((r) => r.lost).length,
      served: m("served", scored), effective: m("effective", scored),
    },
    turnTokens: TURN_TOKENS,
  };
}

module.exports = { runLookupEval, summarize, setupLevers, MIN_EVIDENCE, NEED, TURN_TOKENS };
