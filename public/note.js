/*! memglow — MIT License */
/* The reading experience (area: note — docs/DESIGN-DIRECTION.md). public/app.js opens a note and
   says so on the bus ("note:open", with the note as the server sent it); this file owns what the
   card (#mem-panneau) becomes: a page. It never reaches into the stage: it listens to the bus
   (public/core.js) and asks memglow.stage to open another note.

   Three parts, in this order:
     1. pure pieces (exported for the Node tests): the Markdown reader (noteBlocks / noteInline),
        the link filter (noteSafeHref), who a note belongs to (noteRelations), the line diff
        (noteDiff / noteHunks);
     2. the renderer (noteRender): a tree of DOM nodes built with createElement / createTextNode.
        A note's text is NEVER parsed as HTML — no innerHTML, no attribute built from a note
        except a checked href and plain text ones (title, data-note);
     3. the page: bar and breadcrumb, header, text, what changed, linked notes by group. */

// English fallback (same keys as public/i18n/en.json — checked by test/ux-note.test.js).
var EN_NOTE = {
  "note.where": "Where this note sits",
  "note.back": "Back to {note}",
  "note.readTime": { one: "{n} min read", other: "{n} min read" },
  "home.min": "{n} min", "home.hour": "{n} h", "home.day": "{n} d",
  "note.moreCount": "+ {n} more",
  "note.tabs": "Text or changes",
  "note.tabText": "Text",
  "note.tabChanges": "What changed",
  "note.changedNow": "This note has just changed.",
  "note.changedSince": "This note changed since you last read it.",
  "note.seeChanges": "See what changed",
  "note.diffSum": "{plus} added, {minus} removed",
  "note.diffSame": { one: "{n} line unchanged", other: "{n} lines unchanged" },
  "note.hub": "Part of",
  "note.parts": "Parts",
  "note.related": "Related",
  "note.mentionedBy": "Mentioned by",
  "note.recent": "Recently read",
  "note.toc": "On this page",
  "note.copy": "Copy",
  "note.copied": "Copied",
  "note.missing": "No note by this name yet",
  "note.empty": "This note has no text yet.",
  "note.noText": "Note texts are not shown on this viewer.",
  "note.loadFailed": "This note could not be loaded. Check your connection and try again.",
  "note.gone": "This note is no longer in the memory.",
  "common.retry": "Retry",
  "note.image": "Image: {alt}",
  "note.taskDone": "Done",
  "note.taskTodo": "To do",
  "panel.written": "Written {when}",
  "panel.tokens": { one: "≈ {show} token", other: "≈ {show} tokens" },
  "panel.close": "Close",
  "theme.note": "Note",
  "shell.justNow": "just now",
  "cost.moreCount": "+ {n} more.",
  "common.minutesAgo": { one: "{n} minute ago", other: "{n} minutes ago" },
  "common.hoursAgo": { one: "{n} hour ago", other: "{n} hours ago" },
  "common.daysAgo": { one: "{n} day ago", other: "{n} days ago" }
};

var NOTE_MAX_CHARS = 400000;   // beyond this a note's tail is shown as plain text
var NOTE_MAX_DEPTH = 8;        // quotes in lists in quotes…: deeper than this is plain text
var NOTE_GROUP_SHOWN = 6;      // rows of a group of linked notes before "+ n more"
var NOTE_TRAIL = 6;            // notes kept in "Recently read"
var NOTE_WORDS_PER_MIN = 230;
var NOTE_DIFF_CELLS = 4000000; // lines × lines above which the diff stops looking for moves
var NOTE_PHONE_QUERY = "(max-width: 640px), (max-height: 500px) and (orientation: landscape)"; // = COMPACT_QUERY (app.js)

/** The class that carries a theme's colour (tokens.css derives --th-ink / --th-soft / --th-line from it). */
function noteThemeClass(theme) {
  return "th--" + String(theme || "other").replace(/[^A-Za-z0-9_-]/g, "");
}

/* ------------------------------------------------------------------------------------------
   1. Pure pieces
   ------------------------------------------------------------------------------------------ */

/** A link a note may carry: http, https or mailto and nothing else. → the cleaned URL, or null.
    Control characters and spaces are removed first (a browser ignores them inside a scheme:
    "java\tscript:" is "javascript:"). */
function noteSafeHref(url) {
  var u = String(url == null ? "" : url).replace(/[\u0000-\u0020\u007F-\u00A0\u1680\u2000-\u200F\u2028-\u202F\u205F\u2060\u3000\uFEFF]/g, "");
  if (/^https?:\/\/[^\/?#]/i.test(u)) return u;
  if (/^mailto:[^\/?#]/i.test(u)) return u;
  return null;
}

/** "The Family!" → "the-family": how a [[wiki link]] written as a title finds its note. */
function noteSlug(s) {
  var t = String(s == null ? "" : s).toLowerCase();
  if (t.normalize) t = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return t.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function noteIsWord(ch) { return !!ch && /[0-9A-Za-z\u00C0-\u024F\u0400-\u04FF\u3040-\uFFDC]/.test(ch); }

/** The text of a line of inline nodes, marks removed (a heading's name in "On this page"). */
function noteText(nodes) {
  var s = "";
  (nodes || []).forEach(function (n) {
    if (typeof n === "string") s += n;
    else if (n.t === "code") s += n.s;
    else if (n.t === "wiki") s += n.label || n.target;
    else if (n.t === "image") s += n.alt;
    else if (n.t === "br") s += " ";
    else if (n.c) s += noteText(n.c);
  });
  return s;
}

/**
 * One run of text → inline nodes: strings, or { t: "strong" | "em" | "del", c }, { t: "code", s },
 * { t: "link", url, title, c, src }, { t: "image", url, alt, src }, { t: "wiki", target, label },
 * { t: "br" }. `src` is the link as it was written: the renderer shows it as plain text when the
 * URL is not one a note may carry. `inLink`: no link inside a link.
 */
function noteInline(src, inLink, depth) {
  var s = String(src == null ? "" : src), n = s.length, out = [], buf = "", i = 0, dead = {}, refused = {}, noLink = -1;
  depth = depth || 0;
  function flush() { if (buf) { out.push(buf); buf = ""; } }
  function inner(text) { return depth >= NOTE_MAX_DEPTH ? [text] : noteInline(text, inLink, depth + 1); }
  /* Where `delim` closes after `from`: not after a space, and for "_" not inside a word. What
     was looked at and refused is not looked at again (`refused`): a line of 60 000 marks that
     close nothing is read once, not once per mark. */
  function closer(delim, from) {
    if (dead[delim]) return -1;
    var p = Math.max(from, refused[delim] || 0), one = delim.length === 1, ch = delim.charAt(0);
    for (;;) {
      p = s.indexOf(delim, p);
      if (p < 0) { dead[delim] = true; return -1; }
      refused[delim] = p;
      if (s.charAt(p - 1) === "\\") { p += 1; continue; }
      // "**" inside "***": the last two close
      if (!one) { while (s.charAt(p + 2) === ch) p++; }
      var before = s.charAt(p - 1), after = s.charAt(p + delim.length);
      var ok = p > from && !/\s/.test(before);
      if (ok && one && (before === ch || after === ch)) ok = false; // part of a longer run
      if (ok && ch === "_" && noteIsWord(after)) ok = false;
      if (ok) return p;
      p += 1;
    }
  }
  function emphasis(delim, type) {
    var ch = delim.charAt(0), next = s.charAt(i + delim.length);
    if (!next || /\s/.test(next)) return false;
    if (ch === "_" && noteIsWord(s.charAt(i - 1))) return false;
    var p = closer(delim, i + delim.length);
    if (p < 0) return false;
    flush();
    out.push({ t: type, c: inner(s.slice(i + delim.length, p)) });
    i = p + delim.length;
    return true;
  }
  while (i < n) {
    var c = s.charAt(i), rest, m;
    if (c === "\\" && i + 1 < n) {
      var nx = s.charAt(i + 1);
      if (nx === "\n") { flush(); out.push({ t: "br" }); i += 2; continue; }
      if (/[!-\/:-@\[-`{-~]/.test(nx)) { buf += nx; i += 2; continue; }
    }
    if (c === "`") {
      var k = 1;
      while (s.charAt(i + k) === "`") k++;
      var fence = s.substr(i, k), q = i + k, end = -1;
      while (q < n) {
        q = s.indexOf(fence, q);
        if (q < 0) break;
        var run = k;
        while (s.charAt(q + run) === "`") run++;
        if (run === k) { end = q; break; }
        q += run;
      }
      if (end >= 0) {
        var code = s.slice(i + k, end).replace(/\n/g, " ");
        if (code.length > 2 && code.charAt(0) === " " && code.charAt(code.length - 1) === " " && code.trim()) code = code.slice(1, -1);
        flush(); out.push({ t: "code", s: code }); i = end + k; continue;
      }
      buf += fence; i += k; continue;
    }
    if (c === "\n") {
      // two spaces before the end of the line: a line break; else the line simply goes on
      if (/ {2,}$/.test(buf)) { buf = buf.replace(/ +$/, ""); flush(); out.push({ t: "br" }); }
      else buf = buf.replace(/ +$/, "") + " ";
      i++; continue;
    }
    if (c === "[" && !inLink && s.charAt(i + 1) === "[") {
      rest = s.slice(i, i + 400);
      m = /^\[\[([^\[\]\n|]{1,200})(?:\|([^\[\]\n]{1,200}))?\]\]/.exec(rest);
      if (m && m[1].trim()) { flush(); out.push({ t: "wiki", target: m[1].trim(), label: m[2] ? m[2].trim() : "" }); i += m[0].length; continue; }
    }
    if ((c === "[" || (c === "!" && s.charAt(i + 1) === "[")) && !inLink && noLink !== -2) {
      var img = c === "!", open = i + (img ? 1 : 0), d = 0, close = -1;
      // a link ends with "](": without one further on, no bracket is worth following
      if (noLink < open) { noLink = s.indexOf("](", open); if (noLink < 0) noLink = -2; }
      for (var j = open; noLink >= 0 && j < n && j < open + 1000 && noLink < open + 1000; j++) {
        var cj = s.charAt(j);
        if (cj === "\\") { j++; continue; }
        if (cj === "[") d++;
        else if (cj === "]") { d--; if (d === 0) { close = j; break; } }
      }
      if (close > open && s.charAt(close + 1) === "(") {
        m = /^\(\s*(<[^<>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"([^"\n]*)"|'([^'\n]*)'))?\s*\)/.exec(s.slice(close + 1, close + 2200));
        if (m) {
          var url = m[1].charAt(0) === "<" ? m[1].slice(1, -1) : m[1], label = s.slice(open + 1, close), all = s.slice(i, close + 1 + m[0].length);
          flush();
          if (img) out.push({ t: "image", url: url, alt: label, src: all });
          else out.push({ t: "link", url: url, title: m[2] || m[3] || "", c: depth >= NOTE_MAX_DEPTH ? [label] : noteInline(label, true, depth + 1), src: all });
          i = close + 1 + m[0].length; continue;
        }
      }
    }
    if (c === "<" && /[A-Za-z]/.test(s.charAt(i + 1))) {
      rest = s.slice(i, i + 2100);
      m = /^<br\s*\/?>/i.exec(rest);
      if (m) { flush(); out.push({ t: "br" }); i += m[0].length; continue; }
      if (!inLink) {
        m = /^<(https?:\/\/[^\s<>]{1,2000})>/i.exec(rest);
        if (m) { flush(); out.push({ t: "link", url: m[1], title: "", c: [m[1]], src: m[0] }); i += m[0].length; continue; }
        m = /^<([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,200}\.[A-Za-z]{2,24})>/.exec(rest);
        if (m) { flush(); out.push({ t: "link", url: "mailto:" + m[1], title: "", c: [m[1]], src: m[0] }); i += m[0].length; continue; }
      }
    }
    if (c === "h" && !inLink && !noteIsWord(s.charAt(i - 1)) && (s.substr(i, 7) === "http://" || s.substr(i, 8) === "https://")) {
      m = /^https?:\/\/[^\s<>"`\[\]]{2,2000}/.exec(s.slice(i, i + 2100));
      if (m) {
        var u = m[0];
        // the full stop that ends the sentence is not part of the address
        for (;;) {
          var last = u.charAt(u.length - 1);
          if (/[.,;:!?'*_~»”’]/.test(last)) { u = u.slice(0, -1); continue; }
          if (last === ")" && u.split("(").length < u.split(")").length) { u = u.slice(0, -1); continue; }
          break;
        }
        if (u.length > 10) { flush(); out.push({ t: "link", url: u, title: "", c: [u], src: u }); i += u.length; continue; }
      }
    }
    if (c === "*" || c === "_") {
      if (s.charAt(i + 1) === c) { if (emphasis(c + c, "strong")) continue; }
      else if (s.charAt(i - 1) !== c && emphasis(c, "em")) continue;
    }
    if (c === "~" && s.charAt(i + 1) === "~" && emphasis("~~", "del")) continue;
    buf += c; i++;
  }
  flush();
  return out;
}

var NOTE_RE_FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/;
var NOTE_RE_H = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
var NOTE_RE_HR = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
var NOTE_RE_QUOTE = /^ {0,3}>/;
var NOTE_RE_ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
var NOTE_RE_SEP = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** The cells of one table line ("\|" is a bar inside a cell). */
function noteCells(line) {
  var s = String(line).trim(), cells = [], cur = "";
  if (s.charAt(0) === "|") s = s.slice(1);
  if (s.charAt(s.length - 1) === "|" && s.charAt(s.length - 2) !== "\\") s = s.slice(0, -1);
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    if (c === "\\" && s.charAt(i + 1) === "|") { cur += "|"; i++; }
    else if (c === "|") { cells.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

function noteLead(l) { var m = /^ */.exec(l); return m[0].length; }

/**
 * Markdown → blocks: { t: "h", n, c, text } · { t: "p", c } · { t: "code", lang, s } ·
 * { t: "quote", c: blocks } · { t: "list", ordered, start, tight, items: [{ task, cat, c: blocks }] } ·
 * { t: "table", align, head, rows } · { t: "hr" }. `c` of a heading, a paragraph or a cell is a
 * line of inline nodes (noteInline). What is not Markdown stays text: an HTML tag is shown as
 * written, never run.
 */
function noteBlocks(md, depth) {
  var text = String(md == null ? "" : md).replace(/\r\n?/g, "\n");
  var tail = "";
  if (text.length > NOTE_MAX_CHARS) {
    var cut = text.lastIndexOf("\n", NOTE_MAX_CHARS);
    if (cut < 0) cut = NOTE_MAX_CHARS;
    tail = text.slice(cut); text = text.slice(0, cut);
  }
  var lines = text.split("\n").map(function (l) { return l.replace(/^[ \t]+/, function (w) { return w.replace(/\t/g, "    "); }); });
  var blocks = noteParseLines(lines, depth || 0);
  if (tail) blocks.push({ t: "code", lang: "", s: tail.replace(/^\n/, "") });
  return blocks;
}

function noteParseLines(lines, depth) {
  var out = [], i = 0, n = lines.length;
  if (depth > NOTE_MAX_DEPTH) {
    var all = lines.join("\n").trim();
    return all ? [{ t: "p", c: [all] }] : [];
  }
  function blank(l) { return !/\S/.test(l); }
  function tableAt(k) {
    return k + 1 < n && lines[k].indexOf("|") >= 0 && lines[k + 1].indexOf("-") >= 0 && NOTE_RE_SEP.test(lines[k + 1]) &&
      (lines[k + 1].indexOf("|") >= 0) && noteCells(lines[k]).length === noteCells(lines[k + 1]).length;
  }
  /* Does this line open a block that ends a paragraph? */
  function opens(k) {
    var l = lines[k];
    if (NOTE_RE_FENCE.test(l) || NOTE_RE_H.test(l) || NOTE_RE_HR.test(l) || NOTE_RE_QUOTE.test(l)) return true;
    var m = NOTE_RE_ITEM.exec(l);
    if (m && m[4] && (!/\d/.test(m[2]) || /^1[.)]$/.test(m[2]))) return true;
    return tableAt(k);
  }
  while (i < n) {
    var l = lines[i], m;
    if (blank(l)) { i++; continue; }
    if ((m = NOTE_RE_FENCE.exec(l))) {
      var mark = m[1].charAt(0), len = m[1].length, lang = m[2].trim().split(/\s+/)[0].slice(0, 24), body = [], strip = noteLead(l);
      i++;
      while (i < n) {
        var cm = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (cm && cm[1].charAt(0) === mark && cm[1].length >= len) { i++; break; }
        body.push(lines[i].slice(Math.min(strip, noteLead(lines[i])))); i++;
      }
      out.push({ t: "code", lang: lang, s: body.join("\n") });
      continue;
    }
    if ((m = NOTE_RE_H.exec(l)) && m[2]) {
      var hc = noteInline(m[2]);
      out.push({ t: "h", n: m[1].length, c: hc, text: noteText(hc).trim() });
      i++; continue;
    }
    if (NOTE_RE_HR.test(l)) { out.push({ t: "hr" }); i++; continue; }
    if (NOTE_RE_QUOTE.test(l)) {
      var ql = [];
      while (i < n && !blank(lines[i]) && (NOTE_RE_QUOTE.test(lines[i]) || (ql.length && !opens(i)))) {
        ql.push(lines[i].replace(/^ {0,3}> ?/, "")); i++;
      }
      out.push({ t: "quote", c: noteParseLines(ql, depth + 1) });
      continue;
    }
    if (tableAt(i)) {
      var head = noteCells(l), align = noteCells(lines[i + 1]).map(function (c) {
        var a = /^:/.test(c), b = /:$/.test(c);
        return a && b ? "c" : b ? "r" : "";
      }), rows = [];
      i += 2;
      while (i < n && !blank(lines[i]) && lines[i].indexOf("|") >= 0) {
        var cells = noteCells(lines[i]).slice(0, head.length);
        while (cells.length < head.length) cells.push("");
        rows.push(cells.map(function (c) { return noteInline(c); }));
        i++;
      }
      out.push({ t: "table", align: align, head: head.map(function (c) { return noteInline(c); }), rows: rows });
      continue;
    }
    if ((m = NOTE_RE_ITEM.exec(l))) {
      var indent = m[1].length, ordered = /\d/.test(m[2]), items = [], loose = false, start = ordered ? parseInt(m[2], 10) : null;
      while (i < n) {
        m = NOTE_RE_ITEM.exec(lines[i]);
        if (!m || NOTE_RE_HR.test(lines[i]) || /\d/.test(m[2]) !== ordered || m[1].length < indent || m[1].length - indent > 1) break;
        var col = m[1].length + m[2].length + (m[3].length >= 1 && m[3].length <= 4 ? m[3].length : 1), il = [m[4]], here = m[1].length;
        i++;
        while (i < n) {
          var x = lines[i];
          if (blank(x)) {
            var j = i + 1;
            while (j < n && blank(lines[j])) j++;
            if (j < n && noteLead(lines[j]) >= here + 2) { il.push(""); i++; continue; }
            break;
          }
          var lead = noteLead(x), xm = NOTE_RE_ITEM.exec(x);
          if (lead >= col) { il.push(x.slice(col)); i++; continue; }
          if (xm && lead >= here && lead - here < 2 && /\d/.test(xm[2]) === ordered) break; // the next item
          if (lead > here) { il.push(x.slice(lead)); i++; continue; }
          if (!xm && !opens(i)) { il.push(x.trim()); i++; continue; } // the paragraph goes on
          break;
        }
        var first = il[0], task = null, cat = "", tm;
        if ((tm = /^\[([ xX])\](?:\s+|$)/.exec(first))) { task = tm[1] !== " "; il[0] = first.slice(tm[0].length); }
        else if ((tm = /^\[([A-Za-z][A-Za-z0-9 _-]{0,23})\]\s+(?=\S)/.exec(first))) { cat = tm[1]; il[0] = first.slice(tm[0].length); }
        var c = noteParseLines(il, depth + 1);
        if (c.filter(function (b) { return b.t === "p"; }).length > 1) loose = true;
        items.push({ task: task, cat: cat, c: c });
        var k = i;
        while (k < n && blank(lines[k])) k++;
        if (k > i && k < n) {
          var sm = NOTE_RE_ITEM.exec(lines[k]);
          if (sm && !NOTE_RE_HR.test(lines[k]) && /\d/.test(sm[2]) === ordered && sm[1].length >= indent && sm[1].length - indent < 2) { loose = true; i = k; }
        }
      }
      out.push({ t: "list", ordered: ordered, start: start, tight: !loose, items: items });
      continue;
    }
    var pl = [l.replace(/^ +/, "")];
    i++;
    while (i < n && !blank(lines[i]) && !opens(i)) { pl.push(lines[i].replace(/^ +/, "")); i++; }
    out.push({ t: "p", c: noteInline(pl.join("\n").replace(/\s+$/, "")) });
  }
  return out;
}

/** Minutes to read a text, one at least. */
/** A note's age in a few letters for the phone's one-line eyebrow ("13 min", "3 h", "2 d"): { key, n }. */
function noteShortAge(ms) {
  var m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return { key: "shell.justNow" };
  if (m < 60) return { key: "home.min", n: m };
  if (m < 1440) return { key: "home.hour", n: Math.floor(m / 60) };
  return { key: "home.day", n: Math.floor(m / 1440) };
}
function noteReadMinutes(body) {
  var words = String(body == null ? "" : body).split(/\s+/).filter(function (w) { return /[0-9A-Za-z\u00C0-\uFFFF]/.test(w); }).length;
  return Math.max(1, Math.round(words / NOTE_WORDS_PER_MIN));
}

/**
 * Who a note belongs to, from what the server sends (links and text):
 *   hub         the summary note this one is a part of — declared (`part_of`), or said near its top ("Up: [[hub]]",
 *               "Part of [[hub]]", "Summary: [[hub]]", "Split … from [[hub]]"), or, failing that,
 *               a note it links to, that links back, and whose name starts its own ("x" for "x-core");
 *   parts       the notes listed under a "Parts" title, and the linked notes named after this one;
 *   related     what it links to besides;
 *   mentionedBy who links to it without being linked back.
 */
function noteRelations(note) {
  var id = String(note && note.id || ""), out = (note && note.outgoing || []).slice(), inc = (note && note.incoming || []).slice();
  var body = String(note && note.body || ""), lines = body.split("\n"), hub = null, parts = [], k, m;
  function known(target) {
    var t = String(target).trim(), all = out.concat(inc), slug = noteSlug(t.split("/").pop());
    for (var a = 0; a < all.length; a++) if (all[a] === t) return all[a];
    for (var b = 0; b < all.length; b++) if (noteSlug(all[b]) === slug) return all[b];
    return null;
  }
  // What the note declares itself (frontmatter `part_of`, resolved by the server) comes first.
  if (note && note.part_of && String(note.part_of) !== id) hub = String(note.part_of);
  for (k = 0; k < lines.length && k < 12 && !hub; k++) {
    m = /^\s*(?:>\s*)?[*_]{0,2}(?:Up|Part of|Summary|Hub|Parent)\b[^\[\n]{0,48}\[\[([^\[\]|\n]+)/i.exec(lines[k]) ||
      /^\s*(?:>\s*)?[*_]{0,2}Split\b[^\[\n]{0,64}\bfrom\s+\[\[([^\[\]|\n]+)/i.exec(lines[k]);
    if (m) { hub = known(m[1]); if (hub === id) hub = null; }
  }
  if (!hub) {
    out.forEach(function (o) {
      if (o !== id && id.indexOf(o + "-") === 0 && inc.indexOf(o) >= 0 && (!hub || o.length > hub.length)) hub = o;
    });
  }
  var inParts = false;
  for (k = 0; k < lines.length; k++) {
    var h = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(lines[k]);
    if (h) { inParts = /^(parts|sub-?notes|notes of this hub)\b/i.test(h[1]); continue; }
    if (!inParts) continue;
    m = /^\s*[-*+]\s+\[\[([^\[\]|\n]+)/.exec(lines[k]);
    if (m) { var p = known(m[1]); if (p && p !== id && p !== hub && parts.indexOf(p) < 0) parts.push(p); }
  }
  out.concat(inc).forEach(function (o) {
    if (o !== id && o !== hub && o.indexOf(id + "-") === 0 && parts.indexOf(o) < 0) parts.push(o);
  });
  var skip = function (x) { return x !== id && x !== hub && parts.indexOf(x) < 0; };
  var related = out.filter(skip).filter(function (x, a, arr) { return arr.indexOf(x) === a; });
  var mentionedBy = inc.filter(skip).filter(function (x, a, arr) { return arr.indexOf(x) === a && out.indexOf(x) < 0; });
  return { hub: hub, parts: parts, related: related, mentionedBy: mentionedBy };
}

/** A part's name next to its hub's: "Owner profile core" under "Owner profile" is "Core". */
function noteShortLabel(label, hubLabel) {
  var l = String(label || ""), h = String(hubLabel || "");
  if (h && l.length > h.length + 1 && l.toLowerCase().indexOf(h.toLowerCase()) === 0 && /[\s\-–—:·]/.test(l.charAt(h.length))) {
    var r = l.slice(h.length).replace(/^[\s\-–—:·]+/, "");
    if (r) return r.charAt(0).toUpperCase() + r.slice(1);
  }
  return l;
}

/**
 * What changed between two texts, line by line: { rows: [{ op: " " | "+" | "-", s }], plus, minus }.
 * The lines both keep are found as a longest common subsequence; two very long texts with nothing
 * in common at either end are shown as "all removed, all added" rather than freezing the page.
 */
function noteDiff(before, after) {
  var A = String(before == null ? "" : before).replace(/\r\n?/g, "\n").split("\n"), B = String(after == null ? "" : after).replace(/\r\n?/g, "\n").split("\n");
  var key = function (l) { return l.replace(/\s+$/, ""); };
  var s = 0, ea = A.length, eb = B.length, rows = [], i, j;
  while (s < ea && s < eb && key(A[s]) === key(B[s])) s++;
  while (ea > s && eb > s && key(A[ea - 1]) === key(B[eb - 1])) { ea--; eb--; }
  for (i = 0; i < s; i++) rows.push({ op: " ", s: B[i] });
  var n = ea - s, m = eb - s, plus = 0, minus = 0;
  if (n * m > NOTE_DIFF_CELLS || !n || !m) {
    for (i = s; i < ea; i++) { rows.push({ op: "-", s: A[i] }); minus++; }
    for (j = s; j < eb; j++) { rows.push({ op: "+", s: B[j] }); plus++; }
  } else {
    var W = m + 1, L = new Uint32Array((n + 1) * W);
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) {
        L[i * W + j] = key(A[s + i]) === key(B[s + j]) ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
      }
    }
    i = 0; j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && key(A[s + i]) === key(B[s + j])) { rows.push({ op: " ", s: B[s + j] }); i++; j++; }
      else if (i < n && (j >= m || L[(i + 1) * W + j] >= L[i * W + j + 1])) { rows.push({ op: "-", s: A[s + i] }); minus++; i++; }
      else { rows.push({ op: "+", s: B[s + j] }); plus++; j++; }
    }
  }
  for (j = eb; j < B.length; j++) rows.push({ op: " ", s: B[j] });
  return { rows: rows, plus: plus, minus: minus };
}

/** The diff as it is shown: changed lines with `ctx` lines around them, the rest folded ({ gap: n }). */
function noteHunks(rows, ctx) {
  ctx = ctx == null ? 2 : ctx;
  var keep = [], i, out = [];
  for (i = 0; i < rows.length; i++) {
    if (rows[i].op === " ") continue;
    for (var k = Math.max(0, i - ctx); k <= Math.min(rows.length - 1, i + ctx); k++) keep[k] = true;
  }
  for (i = 0; i < rows.length; i++) {
    if (keep[i]) { out.push(rows[i]); continue; }
    var last = out[out.length - 1];
    if (last && last.gap) last.gap++;
    else out.push({ gap: 1 });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------
   2. The renderer — DOM nodes only
   ------------------------------------------------------------------------------------------ */

/**
 * Blocks → DOM, appended to `parent`. `doc` is the document (createElement / createTextNode are
 * all it needs — the tests hand it a small stand-in). opt:
 *   resolve(target) → { id, label, theme } | null   the note a [[wiki link]] names
 *   t(key, params)                                  the page's words
 *   headings: []                                    filled with { el, text, level }
 *   copy: true                                      code blocks get a "Copy" button
 * Every piece of a note reaches the page as a text node. The only attributes that come from a
 * note are: href (after noteSafeHref, or "?note=" + an encoded id), title and data-note, all
 * set with setAttribute — never markup.
 */
function noteRender(blocks, doc, parent, opt) {
  opt = opt || {};
  var T = opt.t || function (k) { return k; }, resolve = opt.resolve || function () { return null; };
  function el(tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.appendChild(doc.createTextNode(String(text)));
    return e;
  }
  function wiki(target, label) {
    var hit = resolve(target), a;
    if (!hit) {
      a = el("span", "note-wiki note-wiki--missing", label || target);
      a.setAttribute("title", T("note.missing"));
      return a;
    }
    a = el("a", "note-wiki " + noteThemeClass(hit.theme), label || hit.label || hit.id);
    a.setAttribute("href", "?note=" + encodeURIComponent(hit.id));
    a.setAttribute("data-note", hit.id);
    return a;
  }
  function external(href, kids, title, cls) {
    var a = el("a", cls || "note-ext");
    a.setAttribute("href", href);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer nofollow");
    if (title) a.setAttribute("title", title);
    kids(a);
    return a;
  }
  function inline(nodes, into) {
    (nodes || []).forEach(function (n) {
      if (typeof n === "string") { into.appendChild(doc.createTextNode(n)); return; }
      if (n.t === "code") { into.appendChild(el("code", "note-c", n.s)); return; }
      if (n.t === "br") { into.appendChild(el("br")); return; }
      if (n.t === "wiki") { into.appendChild(wiki(n.target, n.label)); return; }
      if (n.t === "strong" || n.t === "em" || n.t === "del") { var e = el(n.t); inline(n.c, e); into.appendChild(e); return; }
      if (n.t === "link" || n.t === "image") {
        var href = noteSafeHref(n.url);
        if (href) {
          into.appendChild(external(href, function (a) {
            if (n.t === "image") a.appendChild(doc.createTextNode(T("note.image", { alt: n.alt || href })));
            else inline(n.c, a);
          }, n.title, n.t === "image" ? "note-ext note-ext--image" : "note-ext"));
          return;
        }
        // "[text](other-note.md)": a note of this memory
        var local = n.t === "link" && !/^[a-z][a-z0-9+.-]*:/i.test(String(n.url)) ? resolve(String(n.url).split(/[?#]/)[0].split("/").pop().replace(/\.md$/i, "")) : null;
        if (local) { into.appendChild(wiki(local.id, noteText(n.c))); return; }
        into.appendChild(doc.createTextNode(n.src)); // not a link a note may carry: shown as written
      }
    });
  }
  function block(b, into, tight) {
    var e, i;
    if (b.t === "p") {
      if (tight) { inline(b.c, into); return; }
      e = el("p"); inline(b.c, e); into.appendChild(e); return;
    }
    if (b.t === "h") {
      // the card's title is the page's <h2>: a note's titles start one level under it
      var level = Math.min(6, b.n + 2);
      e = el("h" + level, "note-h note-h" + Math.min(4, b.n));
      inline(b.c, e);
      if (opt.headings) {
        e.setAttribute("id", "note-h-" + opt.headings.length);
        e.setAttribute("tabindex", "-1");
        opt.headings.push({ el: e, text: b.text, level: b.n });
      }
      into.appendChild(e); return;
    }
    if (b.t === "hr") { into.appendChild(el("hr", "note-hr")); return; }
    if (b.t === "code") {
      var wrap = el("div", "note-code"), pre = el("pre", "note-code__pre"), code = el("code", null, b.s);
      pre.setAttribute("tabindex", "0");
      pre.appendChild(code);
      if (b.lang) wrap.appendChild(el("span", "note-code__lang", b.lang));
      if (opt.copy) {
        var btn = el("button", "note-code__copy", T("note.copy"));
        btn.setAttribute("type", "button");
        btn.setAttribute("data-copy", "1");
        wrap.appendChild(btn);
      }
      wrap.appendChild(pre);
      into.appendChild(wrap); return;
    }
    if (b.t === "quote") {
      e = el("blockquote", "note-quote");
      b.c.forEach(function (c) { block(c, e, false); });
      into.appendChild(e); return;
    }
    if (b.t === "list") {
      var tasks = b.items.some(function (it) { return it.task !== null; });
      e = el(b.ordered ? "ol" : "ul", "note-list" + (tasks ? " note-list--tasks" : ""));
      if (b.ordered && b.start > 1) e.setAttribute("start", String(b.start));
      b.items.forEach(function (it) {
        var li = el("li", it.task === null ? null : "note-task" + (it.task ? " note-task--done" : ""));
        if (it.task !== null) {
          var box = el("span", "note-task__box");
          box.setAttribute("role", "img");
          box.setAttribute("aria-label", T(it.task ? "note.taskDone" : "note.taskTodo"));
          li.appendChild(box);
        }
        if (it.cat) li.appendChild(el("span", "note-cat", it.cat));
        it.c.forEach(function (c, k) {
          if (b.tight && c.t === "p" && k > 0) li.appendChild(doc.createTextNode(" "));
          block(c, li, b.tight);
        });
        e.appendChild(li);
      });
      into.appendChild(e); return;
    }
    if (b.t === "table") {
      var scroll = el("div", "note-table"), table = el("table"), thead = el("thead"), tbody = el("tbody"), tr = el("tr");
      scroll.setAttribute("tabindex", "0");
      b.head.forEach(function (c, k) {
        var th = el("th", b.align[k] ? "note-al-" + b.align[k] : null);
        th.setAttribute("scope", "col");
        inline(c, th); tr.appendChild(th);
      });
      thead.appendChild(tr); table.appendChild(thead);
      for (i = 0; i < b.rows.length; i++) {
        tr = el("tr");
        b.rows[i].forEach(function (c, k) {
          var td = el("td", b.align[k] ? "note-al-" + b.align[k] : null);
          inline(c, td); tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody); scroll.appendChild(table);
      into.appendChild(scroll); return;
    }
  }
  (blocks || []).forEach(function (b) { block(b, parent, false); });
  return parent;
}

/** The browser's history for the note page, on a wide screen (on a phone app.js does it): the
    address names the note — a reload, or the theme switch, comes back to it — and the Back button
    walks the notes as they were read: one entry per link followed. A, a link to B, Back: A again;
    Back once more: the page closes. "Close" and Escape take every entry back at once, so the next
    Back leaves the page as it would have before the first note. At most NOTE_HISTORY entries
    are ours; after that the last one is rewritten.
    o = { history, phone() → true on the phone layout, search() → location.search, path() →
          location.pathname, known(id) → is that a note, show(id) → open it (false when it is
          the one already on the page), close() → close the page }
    → { opened(id, same)  a note is on the page (same: the one already there, read again)
        closed()          the page was closed by the person
        pop(state)        "popstate"
        back()            the page's own back arrow → true when the history takes the step
        depth() }         how many entries are ours */
var NOTE_HISTORY = 24;
function noteHistory(o) {
  var h = o && o.history, depth = 0, fromHistory = null, ignore = 0;
  var ok = !!h && typeof h.pushState === "function" && typeof h.replaceState === "function";
  function state() { try { var st = h.state; return st && typeof st === "object" ? st : null; } catch (e) { return null; } }
  return {
    opened: function (id, same) {
      if (!ok || o.phone()) return;
      var back = fromHistory === id;
      fromHistory = null;
      if (back || (same && depth)) return; // the history brought us here, or the same note read again
      var url = "?note=" + encodeURIComponent(id), st = state();
      try {
        // A reload: the entry the browser is on is already ours, and names this note.
        if (!depth && st && st.memglowNote === id) { depth = Math.min(NOTE_HISTORY, st.memglowDepth > 0 ? st.memglowDepth : 1); return; }
        if (!depth) {
          // The address already names a note (a link pasted): the entry below ours is the plain page.
          var q = new URLSearchParams(o.search());
          if (q.get("note")) { q.delete("note"); var rest = q.toString(); h.replaceState(null, "", o.path() + (rest ? "?" + rest : "")); }
        }
        if (depth >= NOTE_HISTORY) h.replaceState({ memglowNote: id, memglowDepth: depth }, "", url);
        else { depth++; h.pushState({ memglowNote: id, memglowDepth: depth }, "", url); }
      } catch (e) { /* no history: Escape and "Close" still close */ }
    },
    closed: function () {
      fromHistory = null;
      if (!depth) return;
      var n = depth;
      depth = 0;
      ignore++;
      try { if (n > 1 && typeof h.go === "function") h.go(-n); else h.back(); } catch (e) { ignore--; }
    },
    pop: function (st) {
      if (ignore > 0) { ignore--; return; }
      if (!ok || o.phone()) return;
      st = st && typeof st === "object" ? st : null;
      var id = st && st.memglowNote;
      if (id && o.known(id)) {
        // Back (or Forward) inside the notes read: that note, and no new entry for it.
        depth = Math.min(NOTE_HISTORY, st.memglowDepth > 0 ? st.memglowDepth : 1);
        fromHistory = id;
        if (o.show(id) === false) fromHistory = null; // that note is already on the page
        return;
      }
      if (depth) { depth = 0; fromHistory = null; o.close(); }
    },
    back: function () {
      if (!ok || o.phone() || depth < 2) return false;
      try { h.back(); return true; } catch (e) { return false; }
    },
    depth: function () { return depth; }
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    noteHistory: noteHistory, NOTE_HISTORY: NOTE_HISTORY,
    EN_NOTE: EN_NOTE, NOTE_PHONE_QUERY: NOTE_PHONE_QUERY, noteThemeClass: noteThemeClass, noteSafeHref: noteSafeHref, noteSlug: noteSlug,
    noteInline: noteInline, noteBlocks: noteBlocks, noteText: noteText, noteCells: noteCells, noteReadMinutes: noteReadMinutes, noteShortAge: noteShortAge,
    noteRelations: noteRelations, noteShortLabel: noteShortLabel, noteDiff: noteDiff, noteHunks: noteHunks, noteRender: noteRender
  };
}

/* ------------------------------------------------------------------------------------------
   3. The page
   ------------------------------------------------------------------------------------------ */
(function () {
  "use strict";
  if (typeof window === "undefined" || !window.memglow) return;
  var mg = window.memglow, card = document.getElementById("mem-panneau");
  var title = document.getElementById("mem-p-titre"), desc = document.getElementById("mem-p-desc"), closeBtn = document.getElementById("mem-fermer");
  if (!card || !title || !desc) return;

  function T(key, params) { return mg.t(key, params, EN_NOTE); }
  function num(n) { var M = window.MemglowI18n; return M && M.num ? M.num(n) : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function ago(ms) { var a = mg.ago(ms, Date.now()); return T(a.key, a.n === undefined ? undefined : { n: a.n }); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  function phone() { return !!(window.matchMedia && window.matchMedia(NOTE_PHONE_QUERY).matches); }
  function node(id) { return mg.stage ? mg.stage.node(id) : null; }
  function labelOf(id) { var n = node(id); return n && n.label || id; }

  /* ---- What this file adds to the card, built once. app.js keeps filling its own elements
     (#mem-p-dossier, -meta, -liens, -corps): with .note-on they are not shown, this page is. ---- */
  var bar = el("div", "note-bar"), back = el("button", "note-back"), crumb = el("nav", "note-crumb"), echo = el("span", "note-bar__title");
  var progress = el("span", "note-progress"), meta = el("p", "note-meta"), jump = el("p", "note-jump");
  // Phone: the eyebrow is ONE line in the bar (group · age); reading time and size follow the
  // description, in quiet ink (note.css shows `meta` on a computer, `facts` on a phone).
  var facts = el("p", "note-facts");
  var changed = el("div", "note-changed"), tabs = el("div", "note-tabs"), tabText = el("button", "note-tab"), tabDiff = el("button", "note-tab");
  var toc = el("details", "note-toc"), body = el("article", "note-body"), diffView = el("section", "note-diff"), end = el("footer", "note-end");
  var sheet = el("div", "note-sheet"); // everything that cross-fades when one note follows another

  back.type = "button"; back.hidden = true;
  back.appendChild(el("span", "note-back__arrow", "←")).setAttribute("aria-hidden", "true");
  echo.setAttribute("aria-hidden", "true");
  progress.setAttribute("aria-hidden", "true");
  bar.appendChild(back); bar.appendChild(crumb); bar.appendChild(echo);
  if (closeBtn) bar.appendChild(closeBtn);
  bar.appendChild(progress);
  tabs.setAttribute("role", "tablist");
  [tabText, tabDiff].forEach(function (b, i) {
    b.type = "button"; b.id = "note-tab-" + i;
    b.setAttribute("role", "tab");
    tabs.appendChild(b);
  });
  body.id = "note-panel-0"; diffView.id = "note-panel-1";
  tabText.setAttribute("aria-controls", body.id); tabDiff.setAttribute("aria-controls", diffView.id);
  diffView.setAttribute("role", "tabpanel"); diffView.setAttribute("aria-labelledby", tabDiff.id);
  changed.hidden = true; tabs.hidden = true; toc.hidden = true; diffView.hidden = true; jump.hidden = true;
  title.setAttribute("tabindex", "-1");
  card.insertBefore(bar, card.firstChild);
  card.insertBefore(sheet, title);
  [meta, title, desc, facts, jump, changed, tabs, toc, body, diffView, end].forEach(function (e) { sheet.appendChild(e); });
  // A whole note is not something to read aloud each time it opens: the focus goes to its title instead.
  card.setAttribute("aria-live", "off");
  card.setAttribute("aria-labelledby", "mem-p-titre");
  card.classList.add("note-on");

  var cls = "", current = null, currentData = null, origin = null, refreshing = null, refreshTimer = null;
  var trail = [];          // ids read before this one, newest first ("Recently read")
  var stack = [];          // the way back, while the page stays open
  var seen = {};           // id → the text last shown (this session, in memory only)
  var changes = {};        // id → { diff, at, live } once a text was seen to change
  var tab = 0, copyTimer = null;

  try { trail = JSON.parse(window.sessionStorage.getItem("memglow.note.trail") || "[]").filter(function (x) { return typeof x === "string"; }).slice(0, NOTE_TRAIL); } catch (e) { trail = []; }
  function saveTrail() { try { window.sessionStorage.setItem("memglow.note.trail", JSON.stringify(trail)); } catch (e) { /* kept for this page only */ } }

  function open(id) { if (mg.stage && id) mg.stage.open(id, true); }

  /** [[target]] → the note it names: by id, by the id a title makes, or by title. */
  function resolve(target) {
    var t = String(target || "").trim(), n = node(t) || node(t.split("/").pop()) || node(noteSlug(t)) || node(noteSlug(t.split("/").pop()));
    if (!n && mg.stage) {
      var low = t.toLowerCase(), all = mg.stage.nodes() || [];
      for (var i = 0; i < all.length; i++) if (String(all[i].label || "").toLowerCase() === low || String(all[i].id).toLowerCase() === low) { n = all[i]; break; }
    }
    return n ? { id: n.id, label: n.label || n.id, theme: mg.stage.themeOf(n) } : null;
  }

  /* ---- Linked notes: a row says the note's name, its first words, its age ---- */
  function row(id, short) {
    var n = node(id), b = el("a", "note-row " + noteThemeClass(n && mg.stage ? mg.stage.themeOf(n) : "other"));
    b.setAttribute("href", "?note=" + encodeURIComponent(id));
    b.setAttribute("data-note", id);
    b.appendChild(el("i", "note-row__dot")).setAttribute("aria-hidden", "true");
    var txt = b.appendChild(el("span", "note-row__text"));
    txt.appendChild(el("span", "note-row__name", short || labelOf(id)));
    if (n && n.description) { txt.appendChild(el("span", "note-row__desc", n.description)); b.setAttribute("title", n.description); }
    if (n && typeof n.mtime === "number") b.appendChild(el("span", "note-row__when", ago(n.mtime)));
    return b;
  }
  function group(key, ids, hubLabel, anchor) {
    var sec = el("section", "note-group"), h = el("h3", "note-group__title", T(key)), list = el("ul", "note-group__list");
    if (anchor) h.appendChild(el("span", "note-group__count", num(ids.length)));
    if (anchor) { sec.id = anchor; sec.setAttribute("tabindex", "-1"); }
    sec.appendChild(h); sec.appendChild(list);
    function add(id) { var li = el("li"); li.appendChild(row(id, hubLabel ? noteShortLabel(labelOf(id), hubLabel) : "")); list.appendChild(li); return li; }
    ids.slice(0, NOTE_GROUP_SHOWN).forEach(add);
    if (ids.length > NOTE_GROUP_SHOWN) {
      var li = el("li"), more = el("button", "note-more", T("note.moreCount", { n: ids.length - NOTE_GROUP_SHOWN })); // a button's name has no full stop
      more.type = "button";
      more.addEventListener("click", function () {
        li.remove();
        var first = ids.slice(NOTE_GROUP_SHOWN).map(add)[0];
        if (first && first.firstChild) first.firstChild.focus();
      });
      li.appendChild(more); list.appendChild(li);
    }
    return sec;
  }

  function renderCrumb(d, rel) {
    var n = d.note;
    crumb.textContent = "";
    crumb.setAttribute("aria-label", T("note.where"));
    var th = el("span", "note-crumb__theme", d.themeName || T("theme.note"));
    crumb.appendChild(th);
    if (n.subtheme && n.subtheme !== "general") crumb.appendChild(el("span", "note-crumb__sub", String(n.subtheme).replace(/[-_]+/g, " ")));
    // Phone only (note.css): the age beside the group, when no path to a hub needs the room.
    var inBar = !rel.hub && typeof n.mtime === "number";
    if (inBar) { var sa = noteShortAge(Date.now() - n.mtime); crumb.appendChild(el("span", "note-crumb__when", T(sa.key, sa.n === undefined ? undefined : { n: sa.n }))); }
    facts.classList.toggle("note-facts--aged", inBar);
    if (rel.hub) {
      crumb.appendChild(el("span", "note-crumb__sep", "›")).setAttribute("aria-hidden", "true");
      var a = el("a", "note-crumb__hub", labelOf(rel.hub));
      a.setAttribute("href", "?note=" + encodeURIComponent(rel.hub));
      a.setAttribute("data-note", rel.hub);
      crumb.appendChild(a);
      crumb.appendChild(el("span", "note-crumb__sep", "›")).setAttribute("aria-hidden", "true");
      var here = el("span", "note-crumb__here", noteShortLabel(n.label, labelOf(rel.hub)));
      here.setAttribute("aria-current", "page");
      crumb.appendChild(here);
    }
    echo.textContent = n.label || "";
    var prev = stack[stack.length - 1];
    back.hidden = !prev;
    if (prev) { back.setAttribute("aria-label", T("note.back", { note: labelOf(prev) })); back.setAttribute("title", T("note.back", { note: labelOf(prev) })); }
    if (closeBtn) closeBtn.textContent = T("panel.close");
  }

  function renderMeta(d) {
    var n = d.note, parts = [];
    meta.textContent = ""; facts.textContent = "";
    if (typeof n.mtime === "number") parts.push(["when", T("panel.written", { when: ago(n.mtime) })]);
    if (d.showBody && typeof n.body === "string" && n.body) { var mins = noteReadMinutes(n.body); parts.push(["read", T("note.readTime", { n: mins })]); }
    if (typeof n.tokens === "number") { var tk = Math.round(n.tokens); parts.push(["size", T("panel.tokens", { n: tk, show: num(tk) })]); }
    // The dot between two facts is drawn by CSS before each one and clipped at the start of a line:
    // a line never ends on a dangling "·".
    parts.forEach(function (p) {
      meta.appendChild(el("span", "note-fact note-fact--" + p[0], p[1]));
      facts.appendChild(el("span", "note-fact note-fact--" + p[0], p[1]));
    });
  }

  function renderBody(d) {
    var n = d.note, heads = [];
    body.textContent = ""; toc.textContent = ""; toc.hidden = true; toc.open = false;
    // The note could not be fetched (the server is away, or the note is gone): the sheet says so
    // in place of the text, with a way to try again — never an empty sheet, never a silent tap.
    if (d.failed) {
      var why = el("p", "note-none note-none--failed", T(d.failed === "gone" ? "note.gone" : "note.loadFailed"));
      why.setAttribute("role", "alert");
      body.appendChild(why);
      if (d.failed !== "gone") {
        var again = el("button", "bn-btn note-retry", T("common.retry"));
        again.type = "button";
        again.addEventListener("click", function () { if (mg.stage) mg.stage.open(n.id, true); });
        body.appendChild(again);
      }
      return;
    }
    if (!d.showBody || typeof n.body !== "string") { body.appendChild(el("p", "note-none", T("note.noText"))); return; }
    var blocks = noteBlocks(n.body);
    // a first title that only repeats the note's name says nothing more
    if (blocks[0] && blocks[0].t === "h" && noteSlug(blocks[0].text) && (noteSlug(blocks[0].text) === noteSlug(n.label) || noteSlug(blocks[0].text) === noteSlug(n.id))) blocks.shift();
    if (!blocks.length) { body.appendChild(el("p", "note-none", T("note.empty"))); return; }
    noteRender(blocks, document, body, { resolve: resolve, t: T, headings: heads, copy: !!(navigator.clipboard && navigator.clipboard.writeText) });
    var top = heads.filter(function (h) { return h.level <= 3 && h.text; });
    if (top.length >= 4) {
      var min = Math.min.apply(null, top.map(function (h) { return h.level; }));
      var sum = el("summary", "note-toc__sum", T("note.toc")), ol = el("ol", "note-toc__list");
      sum.appendChild(el("span", "note-toc__count", num(top.length)));
      top.forEach(function (h) {
        var li = el("li", h.level > min ? "note-toc__sub" : null), a = el("a", "note-toc__a", h.text);
        a.setAttribute("href", "#" + h.el.id);
        li.appendChild(a); ol.appendChild(li);
      });
      toc.appendChild(sum); toc.appendChild(ol);
      toc.hidden = false;
    }
  }

  function renderDiff(id) {
    var c = changes[id];
    diffView.textContent = "";
    if (!c) { changed.hidden = true; tabs.hidden = true; return; }
    changed.textContent = "";
    changed.appendChild(el("span", "note-changed__dot")).setAttribute("aria-hidden", "true");
    changed.appendChild(el("span", "note-changed__text", T(c.live ? "note.changedNow" : "note.changedSince")));
    var fig = changed.appendChild(el("span", "note-changed__fig"));
    fig.appendChild(el("ins", "note-fig note-fig--plus", "+" + num(c.diff.plus)));
    fig.appendChild(el("del", "note-fig note-fig--minus", "−" + num(c.diff.minus)));
    fig.setAttribute("aria-label", T("note.diffSum", { plus: num(c.diff.plus), minus: num(c.diff.minus) }));
    fig.setAttribute("role", "img");
    var see = el("button", "note-changed__see", T("note.seeChanges"));
    see.type = "button";
    see.addEventListener("click", function () { showTab(1, true); });
    changed.appendChild(see);
    changed.hidden = false; tabs.hidden = false;
    tabs.setAttribute("aria-label", T("note.tabs"));
    tabText.textContent = T("note.tabText");
    tabDiff.textContent = T("note.tabChanges");
    var head = el("p", "note-diff__head", T("note.diffSum", { plus: num(c.diff.plus), minus: num(c.diff.minus) }) + " · " + ago(c.at));
    var ol = el("ol", "note-diff__rows");
    noteHunks(c.diff.rows, 2).forEach(function (r) {
      var li;
      if (r.gap) { li = el("li", "note-diff__gap", T("note.diffSame", { n: r.gap })); ol.appendChild(li); return; }
      li = el("li", "note-diff__row note-diff__row--" + (r.op === "+" ? "plus" : r.op === "-" ? "minus" : "ctx"));
      li.appendChild(el("span", "note-diff__sign", r.op === "+" ? "+" : r.op === "-" ? "−" : "")).setAttribute("aria-hidden", "true");
      li.appendChild(el(r.op === "+" ? "ins" : r.op === "-" ? "del" : "span", "note-diff__line", r.s || " "));
      ol.appendChild(li);
    });
    diffView.appendChild(head); diffView.appendChild(ol);
  }

  function showTab(i, focus) {
    tab = changes[current] ? i : 0;
    tabText.setAttribute("aria-selected", tab === 0 ? "true" : "false"); tabText.tabIndex = tab === 0 ? 0 : -1;
    tabDiff.setAttribute("aria-selected", tab === 1 ? "true" : "false"); tabDiff.tabIndex = tab === 1 ? 0 : -1;
    body.hidden = tab !== 0; diffView.hidden = tab !== 1;
    toc.classList.toggle("note-toc--off", tab !== 0);
    if (focus) {
      (tab === 1 ? tabDiff : tabText).focus({ preventScroll: true });
      tabs.scrollIntoView({ block: "start", behavior: mg.motion.reduced() ? "auto" : "smooth" });
    }
  }
  tabText.addEventListener("click", function () { showTab(0); });
  tabDiff.addEventListener("click", function () { showTab(1); });
  tabs.addEventListener("keydown", function (e) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); showTab(tab ? 0 : 1); (tab ? tabDiff : tabText).focus(); }
  });

  function renderEnd(d, rel) {
    end.textContent = ""; jump.textContent = ""; jump.hidden = true;
    var groups = [];
    if (rel.hub) groups.push(["note.hub", [rel.hub], "", ""]);
    if (rel.parts.length) groups.push(["note.parts", rel.parts, d.note.label, "note-g-parts"]);
    if (rel.related.length) groups.push(["note.related", rel.related, "", "note-g-related"]);
    if (rel.mentionedBy.length) groups.push(["note.mentionedBy", rel.mentionedBy, "", "note-g-mentioned"]);
    var recent = trail.filter(function (id) { return id !== d.note.id && node(id); }).slice(0, 4);
    groups.forEach(function (g) {
      end.appendChild(group(g[0], g[1], g[2], g[3]));
      if (!g[3]) return;
      // the same groups, one line under the title: where the links are, and how many
      var a = el("a", "note-jump__a", T(g[0]));
      a.setAttribute("href", "#" + g[3]);
      a.appendChild(el("span", "note-jump__n", num(g[1].length)));
      jump.appendChild(a);
      jump.hidden = false;
    });
    if (recent.length) end.appendChild(group("note.recent", recent, "", ""));
    end.hidden = !end.firstChild;
  }

  function render(d) {
    var rel = noteRelations(d.note);
    renderCrumb(d, rel); renderMeta(d); renderBody(d); renderDiff(d.note.id); renderEnd(d, rel);
    desc.hidden = !d.note.description;
  }

  /* ---- History: the browser's Back walks the notes read, then closes the page (noteHistory) ---- */
  var hist = noteHistory({
    history: window.history,
    phone: phone,
    search: function () { return window.location.search; },
    path: function () { return window.location.pathname; },
    known: function (id) { return !!node(id); },
    show: function (id) { if (id === current || !mg.stage) return false; mg.stage.open(id, true); return true; },
    close: function () { if (mg.stage) mg.stage.close(); }
  });
  window.addEventListener("popstate", function (e) { hist.pop(e.state); });

  mg.on("note:open", function (d) {
    if (!d || !d.note) return;
    var n = d.note, id = n.id, wasOpen = current !== null, same = wasOpen && current === id, keep = refreshing && refreshing.id === id ? refreshing : null;
    refreshing = null;
    if (!wasOpen) {
      var a = document.activeElement;
      origin = a && a !== document.body && !card.contains(a) ? a : null;
      stack = [];
    } else if (!same) {
      // one note after another: the way back, unless this IS the way back
      if (stack[stack.length - 1] === id) stack.pop();
      else stack.push(current);
      if (stack.length > 24) stack.shift();
    }
    if (!same && current) { trail = [current].concat(trail.filter(function (x) { return x !== current; })); }
    trail = trail.filter(function (x) { return x !== id; }).slice(0, NOTE_TRAIL);
    saveTrail();
    // what changed since this text was last on the page
    if (d.showBody && typeof n.body === "string") {
      if (typeof seen[id] === "string" && seen[id] !== n.body) {
        var df = noteDiff(seen[id], n.body);
        if (df.plus || df.minus) changes[id] = { diff: df, at: Date.now(), live: !!keep };
      }
      seen[id] = n.body;
    }
    current = id; currentData = d;
    if (cls) card.classList.remove(cls);
    cls = noteThemeClass(d.theme);
    card.classList.add(cls);
    render(d);
    showTab(same ? tab : 0);
    if (keep) {
      card.scrollTop = keep.top;
      if (changes[id] && changes[id].live) mg.motion.play(changed, "mg-flash");
    } else {
      card.scrollTop = 0;
      if (!wasOpen) mg.motion.play(card, phone() ? "mg-sheet-in" : "mg-page-in");
      else if (!same) mg.motion.play(sheet, "note-swap");
      try { title.focus({ preventScroll: true }); } catch (e) { title.focus(); }
    }
    onScroll();
    hist.opened(id, same);
  });

  mg.on("note:close", function () {
    if (current === null) return;
    current = null; currentData = null; stack = []; clearTimeout(refreshTimer);
    hist.closed(); // every entry of ours goes at once
    // The keyboard goes back to where it was when the note opened. That place may be gone (the
    // palette's row, a list redrawn since): then the search field at rest, on a phone the bar —
    // never nowhere (<body>), from where the next Tab starts at the top of the page.
    var o = origin; origin = null;
    var seen = function (x) { return !!x && x.isConnected && typeof x.focus === "function" && (!x.checkVisibility || x.checkVisibility()); };
    // (The search field is given back at rest by the stage: focusing it here would open the palette.)
    if (seen(o) && o.id !== "mem-cherche-champ") { try { o.focus({ preventScroll: true }); } catch (e) { /* stays where it is */ } }
    var a = document.activeElement;
    if (!a || a === document.body || card.contains(a)) {
      if (!(mg.stage && mg.stage.restFocus && mg.stage.restFocus())) {
        // A phone: the bar's first tab, else the magnifier — the first of them that shows.
        var rest = [".ph-tab--memory", "#mem-cherche-ouvrir"].map(function (q) { return document.querySelector(q); }).filter(seen)[0];
        if (rest) { try { rest.focus({ preventScroll: true }); } catch (e) { /* stays where it is */ } }
      }
    }
  });

  /* The open note is rewritten on disk (an assistant, the night's workers): the page reads it
     again where it is — no jump, no focus taken — and says what changed. */
  mg.on("change", function (d) {
    if (!d || d.type === "removed" || d.id !== current || !mg.stage) return;
    clearTimeout(refreshTimer);
    var id = current;
    refreshTimer = setTimeout(function () {
      if (current !== id || !mg.stage) return;
      refreshing = { id: id, top: card.scrollTop };
      mg.stage.open(id, false);
    }, 400);
  });

  /* ---- One listener for every link of the page: a note opens here, an anchor scrolls the page ---- */
  card.addEventListener("click", function (e) {
    var t = e.target, a = t && t.closest ? t.closest("a[data-note], a[href^='#note-'], button[data-copy]") : null;
    if (!a || !card.contains(a)) return;
    if (a.hasAttribute("data-copy")) {
      var code = a.parentNode.querySelector("code");
      if (code && navigator.clipboard) navigator.clipboard.writeText(code.textContent).then(function () {
        a.textContent = T("note.copied");
        clearTimeout(copyTimer);
        copyTimer = setTimeout(function () { a.textContent = T("note.copy"); }, 1600);
      }, function () { /* the text can still be selected */ });
      return;
    }
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return; // a new tab is a new tab
    e.preventDefault();
    if (a.hasAttribute("data-note")) { open(a.getAttribute("data-note")); return; }
    var target = document.getElementById(a.getAttribute("href").slice(1));
    if (target && card.contains(target)) {
      target.scrollIntoView({ block: "start", behavior: mg.motion.reduced() ? "auto" : "smooth" });
      try { target.focus({ preventScroll: true }); } catch (err) { /* the scroll is enough */ }
    }
  });
  // The page's own arrow is the same step back as the browser's: it uses the same entry.
  back.addEventListener("click", function () {
    var prev = stack[stack.length - 1];
    if (!prev) return;
    if (!hist.back()) open(prev);
  });

  /* ---- The bar: the note's name joins it once the title has left, a hairline says how far one is ---- */
  var ticking = false;
  function onScroll() {
    ticking = false;
    var max = card.scrollHeight - card.clientHeight, top = card.scrollTop;
    bar.classList.toggle("note-bar--stuck", top > title.offsetTop + title.offsetHeight - bar.offsetHeight);
    progress.style.transform = "scaleX(" + (max > 0 ? Math.min(1, top / max) : 0).toFixed(4) + ")";
  }
  card.addEventListener("scroll", function () {
    if (ticking) return;
    ticking = true;
    if (window.requestAnimationFrame) window.requestAnimationFrame(onScroll); else onScroll();
  }, { passive: true });

  // The page speaks the chosen language, and "3 days ago" ages by itself.
  document.addEventListener("memglow:language", function () { if (currentData) { render(currentData); showTab(tab); } });
})();
