"use strict";
/**
 * Why an AI call (or a split built from it) failed, in plain words (0.7.11). Providers and the
 * split engine give raw sentences ("You've hit your session limit · resets 4:40pm (UTC)", "cannot
 * split: the AI proposed fewer than 2 parts"). This turns one into { code, params, plain[, until] }:
 *   code    stable id; the page words it from `cause.<code>` (public/i18n/<lang>.json)
 *   params  the figures to put in it
 *   plain   the same in English (fallback, logs, MCP text)
 *   until   (ms) the earliest time a retry can work — a usage limit and a busy provider have one
 *   kind    "limit" (provider-wide: stop asking everybody), "transient" (retry later), "content"
 *           (retrying the same text cannot change it), "setup" (a person must fix something)
 */
const TEMPLATES = {
  "usage-limit": "The AI has reached its usage limit; it can be used again at {time}.",
  "usage-limit-later": "The AI has reached its usage limit or credit; try again later.",
  "busy": "The AI is busy right now; try again in a minute.",
  "auth": "The AI refused the key or sign-in: fix it in the AI settings.",
  "timeout": "The AI took too long to answer.",
  "unreachable": "The AI could not be reached (network).",
  "split-too-small": "The AI found nothing to divide: it proposed fewer than 2 parts.",
  "split-lopsided": "The AI's plan would leave {part} holding {tokens} of the note's {total} tokens (over {pct}%): too lopsided to count as a split.",
  "split-path": "The folder path is too long for new part files.",
  "split-write": "Writing the parts failed, nothing was kept: {detail}",
  "split-refused": "memglow refused the AI's plan {n} scans in a row on this unchanged note: {detail}",
  "ai-failed": "The AI failed: {detail}",
  "repeat-failure": "This request already failed {n} times in a row for the same reason; try again in a few hours, or when the note changes.",
};

/** How long nobody asks a provider that said it is busy, when it gave no delay of its own. */
const BUSY_WAIT_MS = 60000;
/** The UTC ms of `y-m-d hh:mm` read in time zone `tz` (IANA name or UTC); null when `tz` is unknown. */
function zonedToUtc(y, m, d, hh, mm, tz) {
  if (!tz || /^(utc|gmt|z)$/i.test(tz)) return Date.UTC(y, m - 1, d, hh, mm);
  try {
    const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    const guess = Date.UTC(y, m - 1, d, hh, mm);
    const part = (t, k) => Number(fmt.formatToParts(new Date(t)).find((p) => p.type === k).value);
    const asIf = (t) => Date.UTC(part(t, "year"), part(t, "month") - 1, part(t, "day"), part(t, "hour"), part(t, "minute"));
    let t = guess - (asIf(guess) - guess);
    t = guess - (asIf(t) - t);
    return t;
  } catch { return null; }
}
/** The UTC ms of `y-m-d hh:mm` on this machine's own clock (Date normalises a day past the month's end). */
function localToUtc(y, m, d, hh, mm) { return new Date(y, m - 1, d, hh, mm).getTime(); }
/** "resets 4:40pm (UTC)" → the next such moment after `now` (ms), or null. Without a zone
    ("resets 4:40pm", as the Claude Code CLI writes it) the time is this machine's local time:
    read as UTC, a 2-hour wait became a 19-hour one west of Greenwich. */
function resetTime(message, now) {
  const m = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:\(([^)]+)\))?/i.exec(String(message || ""));
  if (!m) return null;
  let h = Number(m[1]); const min = m[2] ? Number(m[2]) : 0; const ap = (m[3] || "").toLowerCase();
  if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  const today = new Date(now);
  if (!m[4] || !m[4].trim()) {
    let l = localToUtc(today.getFullYear(), today.getMonth() + 1, today.getDate(), h, min);
    if (l <= now) l = localToUtc(today.getFullYear(), today.getMonth() + 1, today.getDate() + 1, h, min);
    return Number.isFinite(l) ? l + 60000 : null;
  }
  const tz = m[4].trim();
  // Today's date in that zone (fall back to the UTC date), then the first such moment after now.
  let y = today.getUTCFullYear(), mo = today.getUTCMonth() + 1, d = today.getUTCDate();
  try {
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: /^(utc|gmt|z)$/i.test(tz) ? "UTC" : tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(today).split("-").map(Number);
    if (f.length === 3 && f.every(Number.isFinite)) { y = f[0]; mo = f[1]; d = f[2]; }
  } catch { return null; }
  let t = zonedToUtc(y, mo, d, h, min, tz);
  if (t == null) return null;
  if (t <= now) t = zonedToUtc(y, mo, d + 1, h, min, tz);
  return t == null ? null : t + 60000;
}
/** The label of that moment as the provider wrote it ("4:40pm (UTC)"). */
function resetLabel(message) {
  const m = /resets?\s+(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?(?:\s*\([^)]+\))?)/i.exec(String(message || ""));
  return m ? m[1].trim() : "";
}

/** A raw failure sentence → { code, params, plain, kind[, until] }. Never throws. */
function classify(message, now = Date.now()) {
  const s = String(message == null ? "" : message);
  const done = (code, params, kind, until) => {
    const o = { code, params, kind, plain: TEMPLATES[code].replace(/\{(\w+)\}/g, (x, k) => (params[k] != null ? String(params[k]) : x)) };
    if (until) o.until = until;
    return o;
  };
  let m;
  // A real usage limit (a quota, a credit, a session window) is not a provider that is briefly
  // busy (overloaded, rate limited, 429): the first waits for its reset — an hour when it gives
  // none —, the second for a minute, or for the delay the provider asks. Both stop every request
  // meanwhile (kind "limit"), each under its own words.
  const spent = /session limit|usage limit|limit reached|out of credit|credit balance|quota/i.test(s);
  const busy = /rate.?limit|\b429\b|\b529\b|too many requests|overloaded/i.test(s);
  if ((spent || busy) && !/part .* would still hold/.test(s)) {
    const t = resetTime(s, now);
    const retry = /retry(?:-after)?(?: in|:)? ?(\d+) ?s/i.exec(s);
    if (t) return done("usage-limit", { time: resetLabel(s) }, "limit", t);
    if (spent) return done("usage-limit-later", {}, "limit", retry ? now + Number(retry[1]) * 1000 + 1000 : now + 3600000);
    return done("busy", {}, "limit", now + Math.min(Math.max(retry ? Number(retry[1]) * 1000 + 1000 : BUSY_WAIT_MS, 5000), 15 * 60000));
  }
  if (/\b40[13]\b|invalid[ _-]?(bearer[ _-]?token|api[ _-]?key)|failed to authenticate|unauthori[sz]ed/i.test(s)) return done("auth", {}, "setup");
  if (/timed? ?out|timeout|ETIMEDOUT/i.test(s)) return done("timeout", {}, "transient");
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|network|unreachable|socket hang up/i.test(s)) return done("unreachable", {}, "transient");
  if (/fewer than 2 parts/.test(s)) return done("split-too-small", {}, "content");
  if ((m = /part (\S+) would still hold (\d+) of the note's (\d+) tokens \(over (\d+)%\)/.exec(s))) return done("split-lopsided", { part: m[1], tokens: m[2], total: m[3], pct: m[4] }, "content");
  if (/folder path is too long/.test(s)) return done("split-path", {}, "content");
  if ((m = /^write error, backing off: ([\s\S]*)$/.exec(s))) return done("split-write", { detail: m[1].slice(0, 160) }, "transient");
  if ((m = /^refused (\d+) scans in a row: ([\s\S]*)$/.exec(s))) return done("split-refused", { n: m[1], detail: m[2].slice(0, 160) }, "content");
  return done("ai-failed", { detail: s.replace(/^[a-z-]+: /, "").slice(0, 160) || "?" }, "transient");
}

/** Strips a "kind: " prefix the worker adds ("cannot-split: …"), then classifies. */
function classifyStuck(message, now) { return classify(String(message || "").replace(/^(cannot-split|write-error|split-failed|ai-error): /, ""), now); }

/** The refusal after the same request failed `n` times in a row. */
function repeated(n) { const params = { n: String(n) }; return { code: "repeat-failure", params, kind: "transient", plain: TEMPLATES["repeat-failure"].replace("{n}", params.n) }; }

module.exports = { repeated, TEMPLATES, classify, classifyStuck, resetTime, resetLabel };
