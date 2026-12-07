"use strict";
/**
 * memglow — the write path of automatic maintenance (0.7.1): compare-and-swap and a write-ahead
 * journal, shared by auto-split (lib/split-engine.js splitNote), auto-archive and the structure
 * guardian's fixes (lib/star-audit.js). The golden rule is zero loss.
 *
 * A maintenance change is a list of STEPS, each one whole file: `{ rel, before, after }` —
 * `before` is the exact text the new text was built from (null = the file must not exist yet).
 * commit() then:
 *
 *  1. runs alone in the writer's queue (memory-server/writer.js run()), so an MCP write_note /
 *     edit_note / move_note can never interleave with it;
 *  2. checks EVERY step before writing anything (compare-and-swap): a file to replace must hold
 *     exactly `before` on disk right now (sha-256 of its text — not the store's cached copy, not
 *     an mtime), a file to create must not exist, and each name must be writable (no control
 *     character, each segment ≤ 255 bytes). One stale or impossible step refuses the whole
 *     change (StaleWriteError / WriteError): nothing was written, the caller retries on a later
 *     scan from the note's new text;
 *  3. with two steps or more, writes an INTENT file first — `<dir>/write-journal/<id>.json`,
 *     listing each target with the checksum expected before and after, and the texts — durable
 *     before the first note write according to the writer's fsync mode ("sync": file and folder
 *     fsync'd first; "deferred": fsync'd in the background, like the notes themselves in that
 *     mode; "none": no fsync);
 *  4. writes the steps in the order given (each one atomic: writer.writeAtomic, with the stat
 *     taken in 2. — a save landing between the check and the rename is refused there);
 *  5. removes the intent file.
 *
 * A step failing in 4. undoes the steps already written (a created file is removed, a replaced
 * one gets `before` back — each only when it still holds exactly what this call wrote) and
 * throws. When undoing is not possible either (the disk is gone, the process dies), the intent
 * file stays, and recover() — called at server start — settles it: completed (rolled forward)
 * when every remaining target is still as the change expected it, rolled back when one of them
 * changed in between (a user edit made after the crash is never overwritten: the files this
 * change created go to the trash, the ones it replaced get their previous text back). Either way
 * every line is in at least one live note, and an event is recorded (write-journal-log.json).
 *
 * Callers order their steps so that a stop after any of them duplicates, never drops: the new
 * home of a line is written BEFORE the file it leaves (parts, then the hub; the archive note,
 * then its source).
 *
 * The intent file holds note text (mode 600, folder 700, removed as soon as the change is done).
 * Without a data folder it lives in `<notes root>/.memglow-journal/` (a dot-folder: never indexed).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { createEventLog } = require("./event-log");

const NAME_MAX_BYTES = 255;
const PATH_MAX_BYTES = 4000;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const BOM = "﻿";

/** A step refused before anything was written: the note is no longer what the change was built from. */
class StaleWriteError extends Error {
  constructor(message, code, rel) { super(message); this.name = "StaleWriteError"; this.code = code; this.rel = rel; this.stale = true; }
}
class JournalError extends Error {
  constructor(message, code, rel) { super(message); this.name = "JournalError"; this.code = code; this.rel = rel; }
}

const stripBom = (t) => (typeof t === "string" && t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);
const sha = (text) => crypto.createHash("sha256").update(stripBom(String(text)), "utf8").digest("hex");

/** Why `rel` cannot be written as a file name, or null. Pure. */
function nameProblem(rel, absLength = 0) {
  const parts = String(rel).split("/");
  for (const seg of parts) {
    if (CONTROL_RE.test(seg)) return { code: "INVALID_NAME", message: `"${rel.replace(CONTROL_RE, "?")}" has a control character in its name` };
    const bytes = Buffer.byteLength(seg, "utf8");
    if (bytes > NAME_MAX_BYTES) return { code: "NAME_TOO_LONG", message: `the file name "${seg.slice(0, 40)}…" is ${bytes} bytes long (the limit is ${NAME_MAX_BYTES})` };
  }
  if (absLength > PATH_MAX_BYTES) return { code: "PATH_TOO_LONG", message: `the path of "${parts[parts.length - 1].slice(0, 40)}…" is ${absLength} bytes long (the limit is ${PATH_MAX_BYTES})` };
  return null;
}

/**
 * createWriteJournal({ store, writer, dir, log, now, fsp }) → { commit, recover, pending,
 * recentEvents, flush, dir }. `dir`: memglow's data folder (the journal is its "write-journal"
 * sub-folder), or null → `<root>/.memglow-journal`. `fsp` (tests): the fs.promises used for the
 * journal's own files and for removing a created file when undoing — fault injection.
 */
function createWriteJournal({ store, writer, dir = null, log = () => {}, now = Date.now, fsp = fs.promises }) {
  const jdir = dir ? path.join(dir, "write-journal") : path.join(store.root, ".memglow-journal");
  const mode = writer.fsyncMode || "sync";
  const events = createEventLog({
    dir: dir || null, file: "write-journal-log.json", keepMs: 90 * 86400000, max: 500, now, label: "write-journal",
    clean: (e) => (e && typeof e.t === "number" && typeof e.kind === "string" ? { t: e.t, kind: e.kind, note: String(e.note || "").slice(0, 200), detail: String(e.detail || "").slice(0, 500) } : null),
  });
  function emit(kind, note, detail) {
    events.add({ t: now(), kind, note, detail });
    log(`memglow write-journal: ${kind}${note ? " " + note : ""}${detail ? " — " + String(detail).slice(0, 300) : ""}`);
  }

  // ---- the journal's own files ----

  async function syncPath(p) {
    let fh = null;
    try { fh = await fsp.open(p, "r"); await fh.sync(); } catch { /* not supported everywhere: best effort */ }
    finally { if (fh) await fh.close().catch(() => {}); }
  }
  async function writeIntent(record) {
    await fsp.mkdir(jdir, { recursive: true, mode: 0o700 });
    const file = path.join(jdir, record.id + ".json");
    const tmp = path.join(jdir, "." + record.id + ".tmp");
    let fh = null;
    try {
      fh = await fsp.open(tmp, "wx", 0o600);
      await fh.writeFile(JSON.stringify(record), "utf8");
      if (mode === "sync") await fh.sync();
      await fh.close(); fh = null;
      await fsp.rename(tmp, file);
    } catch (e) {
      if (fh) await fh.close().catch(() => {});
      await fsp.unlink(tmp).catch(() => {});
      throw e;
    }
    if (mode === "sync") await syncPath(jdir);
    else if (mode === "deferred") { syncPath(file).then(() => syncPath(jdir)).catch(() => {}); }
    return file;
  }
  async function removeIntent(file) {
    await fsp.unlink(file);
    if (mode === "sync") await syncPath(jdir);
  }
  /** The intent files waiting (a change that neither finished nor could be undone). Synchronous. */
  function pending() {
    let names;
    try { names = fs.readdirSync(jdir); } catch { return []; }
    return names.filter((n) => /^[0-9a-z-]+\.json$/i.test(n)).sort().map((n) => path.join(jdir, n));
  }

  // ---- compare-and-swap ----

  /** The file's state now: { t (writer target), text (BOM dropped) | null, bom, sha | null }. */
  async function stateOf(rel) {
    const t = await writer.target(rel);
    if (!t.stat) return { t, text: null, bom: false, sha: null };
    const disk = await writer.readText(t.abs);
    return { t, text: stripBom(disk), bom: disk.charCodeAt(0) === 0xfeff, sha: sha(disk) };
  }

  /** Step 2: every step checked against the disk; throws before anything is written. */
  async function prepare(steps) {
    const out = [];
    const seen = new Set();
    for (const s of steps) {
      if (!s || typeof s.after !== "string") throw new JournalError("a step needs its new text", "BAD_STEP", s && s.rel);
      const create = s.before == null;
      if (!create && stripBom(s.before) === stripBom(s.after)) continue; // changes nothing
      const rel = writer.cleanRel(s.rel);
      const key = rel.normalize("NFC").toLowerCase();
      if (seen.has(key)) throw new JournalError(`"${rel}" is written twice by one change`, "DUPLICATE_TARGET", rel);
      seen.add(key);
      const np = nameProblem(rel, Buffer.byteLength(path.join(store.root, rel), "utf8"));
      if (np) throw new JournalError(np.message, np.code, rel);
      const cur = await stateOf(rel);
      if (create) {
        if (cur.t.stat) throw new StaleWriteError(`"${rel}" already exists`, "EXISTS", rel);
      } else if (!cur.t.stat) {
        if (store.refreshNote) store.refreshNote(rel);
        throw new StaleWriteError(`"${rel}" is gone: it was moved or deleted since it was read`, "VANISHED", rel);
      } else if (cur.sha !== sha(s.before)) {
        if (store.refreshNote) store.refreshNote(rel);
        throw new StaleWriteError(`"${rel}" changed since it was read: nothing was written`, "CHANGED", rel);
      }
      // A byte-order mark the file starts with is kept (the store drops it from the text it holds).
      const after = cur.bom && s.after.charCodeAt(0) !== 0xfeff ? BOM + s.after : s.after;
      const before = create ? null : (cur.bom ? BOM : "") + stripBom(s.before);
      out.push({ rel: cur.t.rel, kind: create ? "create" : "replace", before, after, beforeSha: create ? null : cur.sha, afterSha: sha(after), t: cur.t });
    }
    return out;
  }

  async function applyStep(p) {
    const st = await writer.writeAtomic(p.t.abs, p.after, p.t.stat);
    store.noteWritten(p.rel, p.after, st);
    writer.wrote([p.rel]);
  }

  /** Undoes one written step, only when the file still holds exactly what was written. */
  async function undoStep(step, { trash = null } = {}) {
    const cur = await stateOf(step.rel);
    if (cur.sha !== step.afterSha) return false; // not ours any more (or already gone): left alone
    if (step.kind === "create") {
      if (trash) await writer.toTrash(cur.t.isLink ? cur.t.linkAbs : cur.t.abs, cur.t.rel, await trash());
      else await fsp.unlink(cur.t.abs);
      store.noteRemoved(cur.t.rel);
    } else {
      const st = await writer.writeAtomic(cur.t.abs, step.before, cur.t.stat);
      store.noteWritten(cur.t.rel, step.before, st);
    }
    writer.wrote([cur.t.rel]);
    return true;
  }

  /**
   * commit({ op, note, steps }) → { written: [rel], journaled: boolean }. Throws StaleWriteError
   * (nothing written), or the write error of the failing step (`e.rolledBack` true when the
   * steps before it were undone, false when the intent file was left for recover()).
   */
  function commit({ op, note = "", steps }) {
    return writer.run(async () => {
      const prepared = await prepare(Array.isArray(steps) ? steps : []);
      if (!prepared.length) return { written: [], journaled: false };
      let file = null;
      if (prepared.length > 1) {
        const id = `${now()}-${crypto.randomBytes(4).toString("hex")}`;
        file = await writeIntent({
          version: 1, id, op: String(op || ""), note: String(note || ""), t: now(), root: store.root,
          steps: prepared.map((p) => ({ rel: p.rel, kind: p.kind, beforeSha: p.beforeSha, afterSha: p.afterSha, before: p.before, after: p.after })),
        });
      }
      const done = [];
      try {
        for (const p of prepared) { await applyStep(p); done.push(p); }
      } catch (e) {
        let undone = true;
        for (const p of done.slice().reverse()) {
          try { await undoStep(p); } catch { undone = false; }
        }
        if (undone && file) { try { await removeIntent(file); } catch { undone = false; } }
        try { e.rolledBack = undone; } catch { /* a frozen error */ }
        if (!undone) emit("journal-pending", note, `${op}: ${e.message} — could not be undone now, the next start settles it`);
        throw e;
      }
      if (file) {
        try { await removeIntent(file); }
        catch (e) { emit("journal-pending", note, `${op}: done, but its intent file could not be removed (${e.message}); the next start removes it`); }
      }
      return { written: prepared.map((p) => p.rel), journaled: !!file };
    });
  }

  // ---- recovery ----

  async function recoverOne(file) {
    let rec;
    try { rec = JSON.parse(await fsp.readFile(file, "utf8")); } catch (e) { rec = null; }
    const okStep = (s) => s && typeof s.rel === "string" && (s.kind === "create" || s.kind === "replace") && typeof s.after === "string" && typeof s.afterSha === "string" && (s.kind === "create" || (typeof s.before === "string" && typeof s.beforeSha === "string"));
    if (!rec || rec.version !== 1 || !Array.isArray(rec.steps) || !rec.steps.length || !rec.steps.every(okStep)) {
      // Never guessed at: kept aside for a human (an intent file is written whole or not at all).
      await fsp.rename(file, file.replace(/\.json$/, ".unreadable")).catch(() => {});
      emit("recovery-skipped", path.basename(file), "unreadable intent file, set aside — no note was changed");
      return { file, outcome: "unreadable" };
    }
    if (rec.root && path.resolve(rec.root) !== path.resolve(store.root)) return { file, outcome: "other-root" };
    // A text that does not match its own checksum is never written.
    for (const s of rec.steps) {
      if (sha(s.after) !== s.afterSha || (s.kind === "replace" && sha(s.before) !== s.beforeSha)) {
        await fsp.rename(file, file.replace(/\.json$/, ".unreadable")).catch(() => {});
        emit("recovery-skipped", rec.note, `${rec.op}: the intent file does not match its own checksums, set aside — no note was changed`);
        return { file, outcome: "unreadable" };
      }
    }
    const states = [];
    for (const s of rec.steps) {
      const cur = await stateOf(s.rel);
      let state;
      if (cur.sha === s.afterSha) state = "after";
      else if (s.kind === "create" ? !cur.t.stat : cur.sha === s.beforeSha) state = "before";
      else state = "conflict";
      states.push({ s, cur, state });
    }
    const label = `${rec.op || "change"} of ${rec.steps.length} file(s)`;
    let outcome, detail;
    if (states[states.length - 1].state === "after") {
      // Steps are written in order: the last one landed, so the change was complete.
      outcome = "completed"; detail = `${label}: was already complete`;
    } else if (!states.some((x) => x.state === "conflict")) {
      const todo = states.filter((x) => x.state === "before");
      for (const x of todo) {
        const st = await writer.writeAtomic(x.cur.t.abs, x.cur.bom && x.s.after.charCodeAt(0) !== 0xfeff ? BOM + x.s.after : x.s.after, x.cur.t.stat);
        store.noteWritten(x.cur.t.rel, x.s.after, st);
        writer.wrote([x.cur.t.rel]);
      }
      outcome = "rolled-forward"; detail = `${label}: interrupted, completed now (${todo.map((x) => x.s.rel).join(", ")})`;
    } else {
      // A target changed since the interruption: never overwritten. What this change wrote is
      // taken back instead (created files to the trash, replaced files to their previous text).
      let trashRel = null;
      const trash = async () => trashRel || (trashRel = await writer.trashFolder());
      const undone = [];
      for (const x of states.slice().reverse()) {
        if (x.state !== "after") continue;
        if (await undoStep(x.s, { trash })) undone.push(x.s.rel);
      }
      const changed = states.filter((x) => x.state === "conflict").map((x) => x.s.rel);
      outcome = "rolled-back";
      detail = `${label}: interrupted, and ${changed.join(", ")} changed since — left as is; taken back: ${undone.length ? undone.join(", ") : "nothing"}${trashRel ? ` (new files moved to ${trashRel})` : ""}`;
    }
    await removeIntent(file);
    emit("recovered-" + outcome, rec.note, detail);
    return { file, outcome, op: rec.op, note: rec.note, detail };
  }

  /**
   * Settles every intent file left by an interrupted change (server start). Runs in the writer's
   * queue; an error on one file leaves it for the next start. → [{ file, outcome, … }].
   */
  function recover() {
    const files = pending();
    if (!files.length) return Promise.resolve([]);
    return writer.run(async () => {
      const out = [];
      for (const file of files) {
        try { out.push(await recoverOne(file)); }
        catch (e) {
          emit("recovery-failed", path.basename(file), `${e.message} — kept for the next start`);
          out.push({ file, outcome: "failed", error: e.message });
        }
      }
      // Temp files of an intent that was never completed: nothing was written for them.
      try { for (const n of fs.readdirSync(jdir)) if (/^\..+\.tmp$/.test(n)) fs.unlinkSync(path.join(jdir, n)); } catch { /* best effort */ }
      events.flush();
      return out;
    });
  }

  return { commit, recover, pending, dir: jdir, recentEvents: (since) => events.events(since), flush: () => events.flush() };
}

// One journal per writer: the server makes it (with its data folder) before the workers start;
// a worker or splitNote() called on its own (tests, a script) gets the same one, or a default.
const byWriter = new WeakMap();
function journalFor({ store, writer, dataDir = null, log, now } = {}) {
  if (!writer || !store) return null;
  let j = byWriter.get(writer);
  if (!j) { j = createWriteJournal({ store, writer, dir: dataDir, ...(log ? { log } : {}), ...(now ? { now } : {}) }); byWriter.set(writer, j); }
  return j;
}

module.exports = { createWriteJournal, journalFor, StaleWriteError, JournalError, nameProblem, sha, NAME_MAX_BYTES };
