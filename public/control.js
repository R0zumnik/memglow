/*!
 * memglow — the control panel ("Night Shift"), served at /panel. MIT License.
 *
 * One page that answers, in order: is everything fine? what did memglow do while nobody was
 * using the memory? what does it need from me? what does it save? Then the settings.
 *
 * Data (all read through the viewer, same access rule as the page itself):
 *   GET /api/setup               control.proxy (levers, where each value comes from), tuning,
 *                                control.memoryServer (/healthz), control.memoryMaintenance (the
 *                                memory server's workers: auto-split, structure, archive, weekly)
 *   GET /api/maintenance         the viewer's own tidy-up suggestions (a count here)
 *   GET /api/maintenance/events  7 days of worker events, per-day counts, last/next scan
 *   GET /api/cost                clientTokens (by AI tool, by lever, session start), savingsByDay
 * Writes: PUT /api/setup ({ proxy } for a lever, { tuning } for the schedule), POST
 * /api/maintenance/run, POST /api/setup/secret ({ provider, remove: true }, danger zone).
 *
 * Never shows a secret, a disk path or the memory server's start-up flags: a key is "set" or
 * "not set", nothing more. Every text that comes from the server goes through cEsc() before
 * innerHTML; a chart's tooltip is filled with textContent.
 *
 * The first half of this file is pure (data in, HTML string out) and runs in Node for the tests;
 * the browser part at the end only fetches, measures and wires events.
 */

function cEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

/* ---- i18n: an English copy of every key this file renders, kept in sync with
   public/i18n/en.json by a test (same approach as zones.js / setup.js). */
var EN_CONTROL = {
  "settings.control": "Control",
  "control.title": "Control panel",
  "control.advanced": "Advanced",
  "control.sourceEnv": "set by {name}",
  "control.sourcePage": "saved here",
  "control.sourceFile": "memglow.config.json",
  "control.sourceDefault": "default",
  "control.locked": "Locked by {name}",
  "control.memoryServerOff": "Not configured (MEMGLOW_MEMORY_URL is not set).",
  "control.memoryServerError": "Could not reach it: {error}",
  "control.memoryServerOk": "{mode} · {notes} notes · v{version}",
  "control.memoryServerReadOnly": "read-only",
  "control.memoryServerReadWrite": "read-write",
  "control.memoryServerTokenYes": "token required",
  "control.memoryServerTokenNo": "no token required",
  "control.memoryServerFsync": "writes: fsync {mode}",
  "control.workerAutoSplit": "Auto-split",
  "control.workerStructure": "Structure guardian",
  "control.workerArchive": "Auto-archive",
  "control.proxySeen": "MCP proxy last seen {ago} ({ms} ms)",
  "control.proxyNeverSeen": "The MCP proxy has not reported in yet.",
  "control.lever.sizeWarning": "Warn when a note being read (or just written) is over the large-note threshold.",
  "control.lever.indexWarning": "Warn when the memory index itself is over its own threshold.",
  "control.lever.dedupe": "An unchanged note, re-read in the same session, gets a short “unchanged” stub instead of its full text.",
  "control.lever.toc": "A large note gets a table of contents first; a section is fetched only on demand.",
  "control.lever.archiveHint": "A search that finds nothing live lists the matching titles of the archive summary.",
  "control.lever.hideUnsupportedTools": "Hide tools a client cannot use (e.g. ChatGPT-only tools) from its own tools list.",
  "control.lever.multiQuery": "Several search phrasings are sent upstream as one round trip instead of one model turn each.",
  "control.lever.aliases": "A past search's words, learned from what was actually read afterwards, surface a likely note at the top of a similar later search.",
  "control.lever.learnAliases": "Record which note a search's words actually led to, for the aliases lever above to use later.",
  "control.lever.negativeCache": "A search that found nothing useful last time gets a short reminder, while the memory has not changed since.",
  "control.lever.duplicateHint": "Writing a new note whose title already matches or resembles an existing one gets a short duplicate warning.",
  "control.lever.slugHint": "Writing a note whose title is not a kebab slug, or directly in the notes root, gets a short hint suggesting the slug and a sub-folder.",
  "control.restartNotice": "Restart the MCP proxy to apply a lever change: it reads its settings once, at start.",
  "control.resetToDefault": "Reset to default",
  "control.maintEveryHoursLabel": "Scan every (hours, 0 = only at start)",
  "control.archiveAfterDaysLabel": "Archive after not read for (days)",
  "control.indexTrimMaxCharsLabel": "Index-trim candidate line length (characters)",
  "control.indexWarningTokensLabel": "The index itself is too large above (tokens)",
  "control.sessionsPerDayLabel": "Sessions per day (when activity counters cannot tell)",
  "control.runNow": "Run now",
  "control.ranNow": "Scan complete: {n} item(s) found.",
  "setup.saving": "Saving…", "setup.saved": "Saved.", "setup.notSaved": "Not saved: {error}",
  "aiset.save": "Save",
  "common.loading": "Loading…",
  "common.daysAgo": { one: "{n} day ago", other: "{n} days ago" },
  "common.hoursAgo": { one: "{n} hour ago", other: "{n} hours ago" },
  "common.minutesAgo": { one: "{n} minute ago", other: "{n} minutes ago" },
  "common.secondsAgo": { one: "{n} second ago", other: "{n} seconds ago" },
  "common.retry": "Retry", "common.reload": "Reload",
  "error.connectionLost": "Connection lost. Check your network and retry.",
  "error.unauthorized": "Unauthorized. Reload the page to sign in again.",
  "error.serverError": "Server error. Please retry.",

  "panel.skip": "Skip to content",
  "panel.backToGraph": "Memory graph",
  "panel.language": "Language",
  "panel.theme": "Theme",
  "panel.themeSystem": "System theme",
  "panel.themeLight": "Light",
  "panel.themeDark": "Dark",
  "panel.navAria": "Sections",
  "panel.navOverview": "Overview",
  "panel.navMaintenance": "Maintenance",
  "panel.navSavings": "Savings",
  "panel.navProvider": "AI provider",
  "panel.navSettings": "Settings",
  "panel.navBadge": { one: "{n} thing waiting", other: "{n} things waiting" },
  "panel.serverOnline": "Memory server online",
  "panel.serverOffline": "Memory server out of reach",
  "panel.serverNone": "No memory server connected",
  "panel.serverMore": "{mode}, v{version}, {notes} notes",

  "panel.heroTidied": { one: "memglow tidied {n} thing in your memory this week.", other: "memglow tidied {n} things in your memory this week." },
  "panel.heroQuiet": "Your memory is in order. Nothing needed tidying this week.",
  "panel.heroStopped": "memglow stopped at {time}. Its AI key was refused.",
  "panel.heroSetup": "Maintenance is not set up yet.",
  "panel.heroUnreachable": "memglow cannot reach the memory server.",
  "panel.whenWeek": "Last 7 days. Last pass {when}.",
  "panel.whenWeekNoScan": "Last 7 days. No pass has run yet.",
  "panel.whenStopped": "Stopped {when}. Nothing in your memory was changed.",
  "panel.whenSetup": "Nothing runs on its own for now.",
  "panel.tallySplit": { one: "{n} note split", other: "{n} notes split" },
  "panel.tallyFixes": { one: "{n} structure fix", other: "{n} structure fixes" },
  "panel.tallyArchived": { one: "{n} section archived", other: "{n} sections archived" },
  "panel.verdictOk": "All good",
  "panel.verdictNeeds": "Needs you",
  "panel.verdictSetup": "Not set up yet",
  "panel.verdictOkText": "Nothing was deleted. Next pass {when}.",
  "panel.verdictOkTextNoNext": "Nothing was deleted.",
  "panel.verdictOkLink": { one: "{n} thing to look at when you like", other: "{n} things to look at when you like" },
  "panel.ctaReview": { one: "Review the {n} suggestion", other: "Review the {n} suggestions" },
  "panel.ctaKeep": "Or leave it all: nothing changes.",
  "panel.figReview": "to review",
  "panel.figErrors": { one: "error", other: "errors" },
  "panel.figTidied": "tidied (7 d)",
  "panel.verdictNeedsText": { one: "{n} worker is paused. Nothing in your memory was changed.", other: "{n} workers are paused. Nothing in your memory was changed." },
  "panel.verdictNeedsLink": "Check the AI provider",
  "panel.verdictSetupText": "Your memory is safe as it is. Turn the workers on in the memory server and memglow tidies it at night.",
  "panel.verdictSetupLink": "See what is missing",
  "panel.verdictUnreachableText": "The workers may still be running; this page cannot see them. {error}",
  "panel.stepsTitle": "Set up maintenance in three steps",
  "panel.stepsHint": "Done where memglow runs, not from this page",
  "panel.step1": "Connect this page to your memory server",
  "panel.step1Text": "Where the viewer runs, set MEMGLOW_MEMORY_URL to the memory server's address (and MEMGLOW_MEMORY_TOKEN if it asks for a token), then restart the viewer.",
  "panel.step2": "Turn the workers on",
  "panel.step2Text": "On the memory server, started with --read-write, set MEMGLOW_AUTO_STRUCTURE=1 (needs no AI), MEMGLOW_AUTO_SPLIT=1 and MEMGLOW_AUTO_ARCHIVE=1, then restart it.",
  "panel.step2ReadOnly": "This memory server is read-only, so the workers cannot write. Start it with --read-write.",
  "panel.step3": "Choose the AI the workers ask",
  "panel.step3Text": "On the memory server, set MEMGLOW_AI_PROVIDER, MEMGLOW_AI_MODEL and its key. Auto-split and auto-archive need it; the structure guardian works without.",
  "panel.stepDone": "Done",
  "panel.stepTodo": "To do",
  "panel.stepsCheck": "To check each step from a terminal: memglow doctor",
  "panel.reach.unreachable": "No answer at that address. Check that the memory server is running and that MEMGLOW_MEMORY_URL is right.",
  "panel.reach.auth": "The memory server refused the token. Set MEMGLOW_MEMORY_TOKEN to its token, then restart the viewer.",
  "panel.reach.notFound": "That address answers, but not as a memglow memory server (or it is older than 0.5.4).",
  "panel.reach.badUrl": "MEMGLOW_MEMORY_URL is not a valid http or https address.",
  "panel.reach.other": "The memory server gave an unexpected answer ({error}).",
  "panel.stripAria": "Last 24 hours of maintenance, night hours shaded",
  "panel.legendNight": "Night, 22:00 to 07:00",
  "panel.legendError": "Stopped on an error",
  "panel.stripEmpty": "No maintenance in the last 24 hours.",
  "panel.nightTitle": { one: "Last 24 hours: {n} change", other: "Last 24 hours: {n} changes" },
  "panel.nightMore": "and {n} more",

  "panel.vitalSaved": "Tokens saved, last 7 days",
  "panel.vitalSaved30": "≈ {n} over 30 days",
  "panel.vitalSavedNone": "No saving measured yet",
  "panel.vitalWorkers": "Maintenance workers",
  "panel.workersRunning": "{n} of {total} running",
  "panel.workersPaused": "{n} of {total} paused",
  "panel.workersOff": "None running",
  "panel.vitalProvider": "AI provider",
  "panel.provNone": "Not chosen",
  "panel.provSubOk": "{model}, key set",
  "panel.provSubNoKeyNeeded": "{model}, no key needed",
  "panel.provSubNoKey": "{model}, key not set",
  "panel.provSubAuth": "Key refused at {time}",
  "panel.provSubNone": "Maintenance that needs an AI is waiting",
  "panel.prov.anthropic": "Anthropic API",
  "panel.prov.openai-compatible": "OpenAI-compatible API",
  "panel.prov.claude-code": "Claude Code subscription",

  "panel.bannerAuth": "Maintenance stopped {when}.",
  "panel.bannerAuthToday": "Maintenance stopped at {time}.",
  "panel.atTime": "at {time}",
  "panel.bannerAuthRest": "{message} Nothing in your memory was changed. Fix the key and the workers resume on their next pass.",
  "panel.bannerAuthBtn": "See AI provider",

  "panel.maintTitle": "Maintenance",
  "panel.maintIntro": "Three workers keep your memory small and well linked. They wait until no assistant has touched a note for a while, so they never work in the middle of a conversation.",
  "panel.ledgerTitle": "This week",
  "panel.ledgerSplit": "Notes split",
  "panel.ledgerSplitSub": "long notes cut into linked parts",
  "panel.ledgerFixes": "Structure fixes",
  "panel.ledgerFixesSub": "links and lists put back in place",
  "panel.ledgerArchived": "Sections archived",
  "panel.ledgerArchivedSub": "long unread, still searchable",
  "panel.ledgerDuplicates": "Possible duplicates",
  "panel.ledgerDuplicatesSub": "reported, never merged",
  "panel.ledgerAi": "AI calls",
  "panel.ledgerAiSub": "headings and short excerpts only",
  "panel.ledgerCached": "Verdicts reused",
  "panel.ledgerCachedSub": "AI calls that were not needed",
  "panel.ledgerErrors": "Errors",
  "panel.ledgerErrorsNone": "none this week",
  "panel.ledgerErrorsSome": "see the workers below",
  "panel.ledgerBarsAria": "Per day, oldest first: {list}",
  "panel.lanesTitle": "Who worked when",
  "panel.lanesHint": "7 days, a dot per action",
  "panel.lanesAria": "Seven-day timeline of each maintenance worker, night hours shaded",
  "panel.lanesEmpty": "No worker has logged anything in the last 7 days.",
  "panel.lanesUnavailable": "This memory server does not send its timeline yet. Update it to see the lanes.",
  "panel.ev.split": "Note split",
  "panel.ev.fix": "Structure fix",
  "panel.ev.archived": "Sections archived",
  "panel.ev.error": "Stopped on an error",
  "panel.ev.other": "Checked",
  "panel.issuesTitle": "Needs your eye",
  "panel.issuesHint": "What memglow will not decide for you",
  "panel.issuesEmpty": "Nothing needs you. Anything memglow is not allowed to fix alone will be listed here.",
  "panel.issuesMore": { one: "Show {n} more", other: "Show {n} more" },
  "panel.issueFixable": "memglow fixes this on its next pass",
  "panel.issueReview": "Yours to decide",
  "panel.issuesAuto": { one: "{n} more that memglow fixes by itself on its next pass", other: "{n} more that memglow fixes by itself on its next pass" },
  "panel.issueDo": "What to do:",
  "panel.issueCopy": "Copy for your assistant",
  "panel.issueCopied": "Copied",
  "panel.issueCopyFailed": "Could not copy",
  "panel.issueOpen": "Open the note",
  "panel.issueOpenTitle": "Open “{note}” in the memory graph",
  "panel.issueDismiss": "Dismiss",
  "panel.issueKeep": "Keep as is",
  "panel.issueKeepTitle": "You looked at it and it is fine as written. memglow will not list it again until this note changes; you can bring it back below.",
  "panel.issueDismissTitle": "Takes this off the list. memglow keeps checking it; you can bring it back below.",
  "panel.issueRestore": "Bring back",
  "panel.issuesDismissed": "Dismissed by you: {n}",
  "panel.issuePrompt": "In my memory, about the note “{note}”: {title} ({rule}{detail}). {todo}",
  "panel.issueAuthTitle": { one: "AI key refused, {n} worker paused", other: "AI key refused, {n} workers paused" },
  "panel.issueSuggestions": { one: "{n} tidy-up suggestion is waiting on the memory page", other: "{n} tidy-up suggestions are waiting on the memory page" },
  "panel.issueSuggestionsLink": "Open the memory page",
  "panel.rule.R1": "The index lists a part directly",
  "panel.rule.R2": "A part has lost the link up to its hub",
  "panel.rule.R3": "A hub's list of parts is out of date",
  "panel.rule.R4": "A part lists its sibling notes",
  "panel.rule.R5": "Orphan note, nothing leads to it",
  "panel.rule.R6": "A note sits in the wrong section of the index",
  "panel.rule.R7": "Theme not in your list",
  "panel.rule.R8": "One sub-theme written several ways",
  "panel.rule.D1": "Possible duplicate",
  "panel.rule.other": "Structure issue",
  "panel.ruleDo.R1": "Ask your assistant to move this line from the index to the hub the part belongs to.",
  "panel.ruleDo.R2": "Ask your assistant to add the “Up:” link to the right hub, or to detach the note if it is no longer a part.",
  "panel.ruleDo.R3": "Ask your assistant to check this hub's list of parts: add the missing part, or remove the line of a note that is not one.",
  "panel.ruleDo.R4": "Ask your assistant to remove the sibling links from this part; the hub already lists them.",
  "panel.ruleDo.R5": "Ask your assistant to list it in the index or under a hub. If it is no longer useful, archive or delete it.",
  "panel.ruleDo.R6": "Ask your assistant to move its line to the index section that matches its theme, or to correct the note's theme.",
  "panel.ruleDo.R7": "Change the note's theme to one of yours, or add this theme to your list.",
  "panel.ruleDo.R8": "Choose one spelling and ask your assistant to use it in every note concerned. memglow never chooses for you.",
  "panel.ruleDo.D1": "Read both notes. Ask your assistant to merge them if they say the same thing; otherwise leave them, memglow never merges.",
  "panel.ruleDo.other": "Ask your assistant to look at this note's links to the index and to its hub.",
  "panel.detail.R1.listed": "“{part}” is a part of “{hub}” but the index still lists it (memglow never removes that line by itself)",
  "panel.detail.R2.noUp": "the “Up:” link back to its hub “{hub}” is missing",
  "panel.detail.R3.noPartOf": "the part_of: key is missing from its header (hub: “{hub}”)",
  "panel.detail.R3.noPartsLine": "its “## Parts” list has no line for the part “{part}”",
  "panel.detail.R3.claimed": "{n} hubs list it under “## Parts”: {hubs}",
  "panel.detail.R4.pure": "a line made only of links to sibling notes (to remove by hand)",
  "panel.detail.R4.prose": "the sibling links sit inside a sentence, not on a line of their own",
  "panel.detail.R5.orphan": "not in the index, not a part, not listed by any hub",
  "panel.detail.R6.badTheme": "“{part}” is active but listed under “{section}” (its theme “{theme}” is not in your list, so it is not moved; see R7)",
  "panel.detail.R6.activeMoves": "“{part}” is active but listed under “{section}”; it moves to “{to}”",
  "panel.detail.R6.activeNoSection": "“{part}” is active but listed under “{section}” (theme {theme}: no single matching section)",
  "panel.detail.R6.archivedMoves": "“{part}” is archived but listed under “{section}”; it moves to “{to}”",
  "panel.detail.R7.theme": "theme “{theme}” is not in your list ({valid})",
  "panel.detail.R7.themeSuggest": "theme “{theme}” is not in your list ({valid}); suggested: {suggest}",
  "panel.r8Spellings": { one: "the sub-theme “{sub}” ({n} note) is also written “{main}” ({m}): memglow shows two sub-themes for one subject", other: "the sub-theme “{sub}” ({n} notes) is also written “{main}” ({m}): memglow shows two sub-themes for one subject" },
  "panel.detail.D1.pair": "looks like “{other}” (score {score})",
  "panel.workerSplitDesc": "Cuts a note that has grown too long into smaller linked notes, once it has been quiet for a while.",
  "panel.workerStructureDesc": "Keeps every note reachable from the index and every part linked to its hub. It only adds lines.",
  "panel.workerArchiveDesc": "Moves sections nobody has read for a long time into the archive. They stay searchable.",
  "panel.statusRunning": "Running",
  "panel.statusPaused": "Paused",
  "panel.statusOff": "Off",
  "panel.workerStopped": "Stopped {when}.",
  "panel.workerStoppedRest": "{message} Nothing was changed.",
  "panel.kvAi": "AI",
  "panel.kvAiNone": "None, rules only",
  "panel.kvLast": "Last pass",
  "panel.kvNext": "Next pass",
  "panel.kvQueue": "Queue",
  "panel.never": "Never",
  "panel.nextAfterFix": "After the key is fixed",
  "panel.nextUnknown": "Not scheduled",
  "panel.queueSplit": { one: "{n} note waiting to go quiet", other: "{n} notes waiting to go quiet" },
  "panel.queueStructure": { one: "{n} issue found, {review} to review", other: "{n} issues found, {review} to review" },
  "panel.queueArchive": "Sections unread for {n} days",
  "panel.noEvents": "No activity in the last 7 days.",

  "panel.savingsTitle": "Token savings",
  "panel.savingsIntro": "What your assistants did not have to read again, as measured by the MCP proxy. Estimates: 4 bytes ≈ 1 token.",
  "panel.savedWeek": "Saved in the last 7 days",
  "panel.savedUnit": "tokens your assistants did not have to read",
  "panel.saved30": "Last 30 days",
  "panel.savedSessions": "Session starts' worth",
  "panel.savedCalls": "Calls relayed, 7 days",
  "panel.perDayTitle": "Saved per day",
  "panel.perDayHint": "30 days, the last 7 in full colour",
  "panel.perDayAria": "Tokens saved per day over the last 30 days",
  "panel.perDayTip": "≈ {n} tokens saved",
  "panel.today": "Today",
  "panel.byLeverTitle": "By lever, 7 days",
  "panel.byClientTitle": "Relayed by AI tool, 7 days",
  "panel.rankCalls": { one: "{n} call", other: "{n} calls" },
  "panel.savingsEmpty": "Nothing measured yet. Savings appear once an assistant reads your memory through the MCP proxy.",
  "panel.sessionTitle": "What a session costs before the first question",
  "panel.sessionIntro": "Measured on real sessions over 7 days: the memory summary an assistant loads, plus the list of tools it is given.",
  "panel.sessionTotal": "≈ {n} tokens per session start",
  "panel.sessionCore": "Memory summary (memory_core)",
  "panel.sessionTools": "List of tools (tools/list)",
  "panel.sessionServed": { one: "average of {n} answer", other: "average of {n} answers" },
  "panel.sessionEmpty": "Not measured yet. The figure appears after the first session that goes through the MCP proxy.",

  "panel.providerTitle": "AI provider",
  "panel.providerIntro": "The AI that the maintenance workers ask for a split plan or a judgement. It only sees headings, sizes and short masked excerpts, never a whole note.",
  "panel.provOkTitle": "Connected. Key set.",
  "panel.provOkTitleNoKey": "Connected through your Claude subscription.",
  "panel.provOkText": "The key itself is never shown here.",
  "panel.provAuthTitle": "Key refused {when}",
  "panel.provAuthText": "The provider answered: {message} The key may have been revoked or mistyped. Replace it where the memory server reads it, then restart the memory server. The workers resume on their next pass.",
  "panel.provNoKeyTitle": "No key yet",
  "panel.provNoKeyText": "A provider is chosen but its key is not set. The workers that need an AI wait; the others keep running.",
  "panel.provNoneTitle": "No provider yet",
  "panel.provNoneText": "Your memory is not at risk. Choose a provider and memglow can split long notes and judge the hard cases at night.",
  "panel.provHow": "The provider is set on the memory server, not from this page: MEMGLOW_AI_PROVIDER, MEMGLOW_AI_MODEL and its key (a variable or a file). Restart the memory server to apply a change.",
  "panel.kvProvider": "Provider",
  "panel.kvModel": "Model",
  "panel.kvKey": "Key",
  "panel.keySet": "set",
  "panel.keyNotSet": "not set",
  "panel.keyNotNeeded": "not needed",
  "panel.kvUsedBy": "Used by",
  "panel.assistantTitle": "On-demand assistant",
  "panel.assistantOn": "On, with {provider}.",
  "panel.assistantOff": "Off. Turn it on to tidy a note yourself from the memory page.",
  "panel.assistantOpen": "Open AI settings",

  "panel.settingsTitle": "Settings",
  "panel.settingsIntro": "Every lever starts on a safe default. A value set by an environment variable is locked here and shows its name.",
  "panel.leversTitle": "Token-saving levers",
  "panel.leversAdvanced": { one: "Advanced lever ({n})", other: "Advanced levers ({n})" },
  "panel.badgeDefault": "Default",
  "panel.badgeChanged": "Changed here",
  "panel.badgeFile": "From memglow.config.json",
  "panel.leverSaved": "≈ {n} saved in 7 days",
  "panel.capsTitle": "Thresholds",
  "panel.lever.sizeWarning": "Warn about large notes",
  "panel.lever.indexWarning": "Warn when the index grows too big",
  "panel.lever.dedupe": "Unchanged re-reads",
  "panel.lever.toc": "Table of contents first",
  "panel.lever.archiveHint": "Point to the archive",
  "panel.lever.hideUnsupportedTools": "Hide tools a client cannot use",
  "panel.lever.multiQuery": "Several searches in one round trip",
  "panel.lever.aliases": "Learned shortcuts in search",
  "panel.lever.learnAliases": "Learn shortcuts",
  "panel.lever.negativeCache": "Remember empty searches",
  "panel.lever.duplicateHint": "Duplicate warning on write",
  "panel.lever.slugHint": "Naming hint",
  "panel.lever.hubHint": "Suggest a hub for a growing note",
  "panel.lever.stateView": "Current state of a journal note",
  "panel.lever.orphanHint": "Orphan warning on write",
  "panel.leverHelp.hubHint": "A note that keeps growing gets a short hint to turn it into a hub with parts.",
  "panel.leverHelp.stateView": "A long dated journal note is answered with its current state first; the full history stays one call away.",
  "panel.leverHelp.orphanHint": "Writing a brand-new note that nothing links to gets a short hint to list it in the index or a hub.",
  "panel.scheduleTitle": "Schedule",
  "panel.serverTitle": "Memory server and proxy",
  "panel.dangerTitle": "Danger zone",
  "panel.dangerResetTitle": "Put every lever back to its default",
  "panel.dangerResetText": { one: "{n} lever was changed from this page. Your notes are not touched.", other: "{n} levers were changed from this page. Your notes are not touched." },
  "panel.dangerResetNone": "No lever was changed from this page.",
  "panel.dangerResetBtn": "Reset levers",
  "panel.dangerResetConfirm": { one: "Reset {n} lever? Values set by an environment variable or by memglow.config.json stay as they are.", other: "Reset {n} levers? Values set by an environment variable or by memglow.config.json stay as they are." },
  "panel.dangerKeyTitle": "Forget the AI key saved from the browser",
  "panel.dangerKeyText": "Removes the key of {provider} from memglow's data folder. The on-demand assistant stops until you paste a new one.",
  "panel.dangerKeyNone": "No key was saved from the browser.",
  "panel.dangerKeyBtn": "Forget key",
  "panel.dangerKeyConfirm": "Forget the key of {provider}? It cannot be read back; you will have to paste it again.",
  "panel.nightShift": "Night Shift",
  "panel.skyNow": "now",
  "panel.storyNight": "Last night memglow {list}.",
  "panel.storyDay": "In the last 24 hours memglow {list}.",
  "panel.storySplit": { one: "split {n} note", other: "split {n} notes" },
  "panel.storyFixes": { one: "fixed {n} link", other: "fixed {n} links" },
  "panel.storyArchived": { one: "archived {n} section", other: "archived {n} sections" },
  "panel.storyJournal": { one: "moved {n} old journal entry", other: "moved {n} old journal entries" },
  "panel.storyQuietNight": "A quiet night. Nothing needed tidying.",
  "panel.storyQuietDay": "All quiet. Nothing needed tidying in the last 24 hours.",
  "panel.storyErrors": { one: "{n} attempt did not go through; nothing was changed.", other: "{n} attempts did not go through; nothing was changed." },
  "panel.storyAi": { one: "{n} AI call", other: "{n} AI calls" },
  "panel.storyLastPass": "Last pass {when}",
  "panel.storyTitle": "What memglow did",
  "panel.storyMore": { one: "Show {n} earlier change", other: "Show {n} earlier changes" },
  "panel.tallyErrors": { one: "{n} attempt failed", other: "{n} attempts failed" },
  "panel.did.split": { one: "Split into {n} part", other: "Split into {n} parts" },
  "panel.did.archived": { one: "{n} section moved to the archive", other: "{n} sections moved to the archive" },
  "panel.did.journal": { one: "{n} old dated entry moved to its log note", other: "{n} old dated entries moved to its log note" },
  "panel.did.add-up-line": "Got its link back up to its hub",
  "panel.did.append-hub-parts-line": "Its list of parts was completed",
  "panel.did.add-part-of": "Marked as a part of its hub",
  "panel.did.move-index-line": "Its line in the index moved to the right place",
  "panel.did.append-index-section-line": "Listed in the index",
  "panel.did.attach": "Attached to a hub",
  "panel.did.remove-line": "A line of sibling links was removed",
  "panel.did.splitFailed": "Could not be split. Nothing was changed.",
  "panel.did.journalFailed": "Its old dated entries could not be moved. Nothing was changed.",
  "panel.did.fixFailed": "A fix could not be applied. Nothing was changed.",
  "panel.did.archiveFailed": "Could not be archived. Nothing was changed.",
  "panel.did.authError": "The AI key was refused. Nothing was changed.",
  "panel.did.splitPaused": "Waiting for the AI. Nothing was changed.",
  "panel.verdictWatch": "Worth a look",
  "panel.statusWaiting": "Waiting",
  "panel.splitWaits": "Automatic splitting waits until {when}.",
  "panel.splitWaitsKeep": "Nothing is lost: the notes stay in the queue.",
  "panel.stuckTitle": { one: "{n} note cannot be split for now", other: "{n} notes cannot be split for now" },
  "panel.stuckNext": "Next try: {when}.",
  "panel.stuckWhenChanged": "Tried again when the note changes.",
  "panel.evWhy": "Why",
  "panel.evAi": "Decided with the AI",
  "panel.evParts": "Its parts",
  "panel.evArchive": "Its archive",
  "panel.foldChanged": { one: "{n} lever changed here", other: "{n} levers changed here" },

  "panel.cancel": "Cancel",
  "panel.done": "Done",
  "panel.foot": "memglow keeps this page on your machine: no web font, no tracker, no outside request.",
};

function resolveTextControl(dict, key, params) {
  var entry = dict ? dict[key] : undefined;
  if (entry === undefined || entry === null) return key;
  var str = entry;
  if (typeof entry === "object") {
    var n = params && typeof params.n === "number" ? params.n : null;
    var hasOne = Object.prototype.hasOwnProperty.call(entry, "one");
    var hasOther = Object.prototype.hasOwnProperty.call(entry, "other");
    str = n === 1 && hasOne ? entry.one : hasOther ? entry.other : hasOne ? entry.one : key;
  }
  if (typeof str !== "string") return key;
  if (!params) return str;
  return str.replace(/\{(\w+)\}/g, function (m, name) {
    return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m;
  });
}
function defaultControlT(key, params) {
  var M = typeof window !== "undefined" && window.MemglowI18n;
  if (M && M.dict && Object.prototype.hasOwnProperty.call(M.dict, key)) return M.t(key, params);
  return resolveTextControl(EN_CONTROL, key, params);
}

/* ---- numbers and times in the page language (Intl), English in Node and without Intl ---- */
function controlLang() {
  var M = typeof window !== "undefined" && window.MemglowI18n;
  return M && M.lang ? M.lang() : "en";
}
function cNum(n, lang) {
  n = Math.round(Number(n) || 0);
  try { return new Intl.NumberFormat(lang || controlLang()).format(n); } catch (e) { return String(n); }
}
/** 1234567 → "1.2M", 41200 → "41K" (compact, in the page language). */
function cCompact(n, lang) {
  n = Number(n) || 0;
  try { return new Intl.NumberFormat(lang || controlLang(), { notation: "compact", maximumFractionDigits: n >= 1e6 ? 2 : n >= 1e4 ? 0 : 1 }).format(n); }
  catch (e) { return String(Math.round(n)); }
}
function cHM(ms, lang) {
  try { return new Intl.DateTimeFormat(lang || controlLang(), { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms)); }
  catch (e) { var d = new Date(ms); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); }
}
function cDay(ms, lang) {
  try { return new Intl.DateTimeFormat(lang || controlLang(), { weekday: "short", day: "numeric" }).format(new Date(ms)); }
  catch (e) { return new Date(ms).toDateString().slice(0, 10); }
}
function cSameDay(a, b) {
  var x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}
/** "02:14" when `ms` is today, "Tue 17, 02:14" otherwise. */
function cWhen(ms, now, lang) {
  return cSameDay(ms, now) ? cHM(ms, lang) : cDay(ms, lang) + ", " + cHM(ms, lang);
}
/** For a sentence: "at 02:14" today (in the page language), "Tue 17, 02:14" another day. */
function cAt(ms, now, T, lang) {
  return cSameDay(ms, now) ? T("panel.atTime", { time: cHM(ms, lang) }) : cWhen(ms, now, lang);
}
function cTimeOf(iso) {
  if (typeof iso === "number") return iso;
  var t = iso ? Date.parse(iso) : NaN;
  return isFinite(t) ? t : null;
}

/** Elapsed time in words, coarsest unit that fits (days > hours > minutes > seconds). Pure. */
function controlAgo(ms, T) {
  T = T || defaultControlT;
  var s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return T("common.secondsAgo", { n: s });
  var m = Math.round(s / 60);
  if (m < 60) return T("common.minutesAgo", { n: m });
  var h = Math.round(m / 60);
  if (h < 24) return T("common.hoursAgo", { n: h });
  return T("common.daysAgo", { n: Math.round(h / 24) });
}

/** One lever's source, in words: "default" | "memglow.config.json" | "saved here" | "set by X". */
function controlSourceText(l, T) {
  T = T || defaultControlT;
  if (l.source === "env") return T("control.sourceEnv", { name: l.env || "MEMGLOW_PROXY_…" });
  if (l.source === "page") return T("control.sourcePage");
  if (l.source === "file") return T("control.sourceFile");
  return T("control.sourceDefault");
}

/* ============================== the model ============================== */

var WORKERS = [
  { id: "split", name: "control.workerAutoSplit", desc: "panel.workerSplitDesc", icon: '<path d="M6 4v6a4 4 0 0 0 4 4h8M14 10l4 4-4 4M6 20v-2"/>' },
  { id: "structure", name: "control.workerStructure", desc: "panel.workerStructureDesc", icon: '<circle cx="12" cy="12" r="2.5"/><circle cx="5" cy="5" r="1.8"/><circle cx="19" cy="5" r="1.8"/><circle cx="12" cy="20" r="1.8"/><path d="M7 7l3 3M17 7l-3 3M12 14.5V18"/>' },
  { id: "archive", name: "control.workerArchive", desc: "panel.workerArchiveDesc", icon: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10h14V9M10 13h4"/>' },
];
var ICON = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.01"/>',
  warn: '<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17.5v.01"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
};
function cIcon(name, size, sw) {
  return '<svg class="ic" width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (sw || 2.2) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON[name] || name) + '</svg>';
}

/** "act" (something was tidied), "err" (stopped on an error) or "minor" (looked, changed nothing). */
function controlEventClass(kind) {
  // "journal" (0.7.13, lib/journal-roll.js; off unless the owner asks for it): a hub's old dated
  // entries moved to its log note, by auto-split, without an AI.
  if (kind === "split" || kind === "fix" || kind === "archived" || kind === "journal") return "act";
  if (/fail|error/.test(String(kind))) return "err";
  // 0.7.11: the AI said "not now" (usage limit, busy) and the worker waits: not an error, not nothing.
  if (kind === "split-paused") return "wait";
  return "minor";
}
/** `autoSplit.paused` of /api/maintenance ({ until, cause }) while its time has not come, else null. */
function cWaitOf(p, now) {
  var until = p ? cTimeOf(p.until) : null;
  if (until == null || until <= now) return null;
  return { until: until, cause: p.cause && typeof p.cause === "object" ? p.cause : null };
}
/** `autoSplit.stuck`: the notes that failed the same way three scans in a row, with their cause and next try. */
function cStuckOf(list) {
  return (Array.isArray(list) ? list : []).filter(function (s) { return s && s.note; }).map(function (s) {
    return { note: String(s.note), scans: Number(s.scans) || 0, message: String(s.message || ""), cause: s.cause && typeof s.cause === "object" ? s.cause : null, nextTryAt: cTimeOf(s.nextTryAt) };
  });
}
/** A cause from lib/failure-cause.js ({ code, params, plain }) in the page language; its English
 *  sentence when the page has no words for that code. */
function cCause(cause, T) {
  if (!cause || typeof cause.code !== "string" || !/^[a-z][a-z-]*$/.test(cause.code)) return cause && cause.plain ? String(cause.plain) : "";
  var k = "cause." + cause.code, v = T(k, cause.params || {});
  return v && v !== k ? v : String(cause.plain || "");
}
/** The cause a "split-paused" log line tells (the worker logs the English sentence): read back into its code. */
function cCauseOfLine(detail) {
  var d = String(detail || ""), x = /it can be used again at (.+?)\. Waiting/.exec(d);
  if (x) return { code: "usage-limit", params: { time: x[1] }, plain: d };
  return { code: /is busy/.test(d) ? "busy" : "usage-limit-later", params: {}, plain: d };
}
function cEvents(arr) {
  var out = [];
  (Array.isArray(arr) ? arr : []).forEach(function (e) {
    var t = e ? cTimeOf(e.t) : null;
    if (t == null) return;
    out.push({ t: t, kind: String(e.kind || ""), cls: controlEventClass(e.kind), note: e.note || "", detail: e.detail || "" });
  });
  return out.sort(function (a, b) { return a.t - b.t; });
}

/**
 * Everything the page shows, worked out once from the four answers. Pure.
 * `kind`: "ok" | "needs" (a worker gave up on a bad credential) | "setup" (no memory server, or
 * no worker turned on) | "unreachable" (a memory server is configured but did not answer).
 */
function controlModel(d, now) {
  d = d || {};
  now = now || Date.now();
  var setup = d.setup || {};
  var c = setup.control || {};
  var mm = c.memoryMaintenance || { configured: false };
  var ms = c.memoryServer || { configured: false };
  var up = !!(mm.configured && mm.ok);
  var ev = d.events && d.events.ok ? d.events : null;
  var sc = (ev && ev.schedule) || {};
  var as = (up && mm.autoSplit) || {}, st = (up && mm.structure) || {}, ar = (up && mm.archive) || {};
  var scS = sc.structure || {}, stAi = scS.ai && scS.ai.enabled ? scS.ai : null;
  var errOf = function (x) { var t = x && x.lastError ? cTimeOf(x.lastError.t) : null; return x && x.lastError ? { t: t, message: String(x.lastError.message || "") } : null; };
  var workers = [
    { id: "split", on: !!as.enabled, err: errOf(as), wait: cWaitOf(as.paused, now), stuck: cStuckOf(as.stuck), provider: as.provider || "", model: as.model || "", keySet: !!as.keySet,
      last: cTimeOf((sc.autoSplit || {}).lastScanAt), next: cTimeOf((sc.autoSplit || {}).nextScanAt), pending: as.pendingCount || 0, events: cEvents(ev && ev.autoSplit) },
    { id: "structure", on: !!st.enabled, err: errOf(st), provider: stAi ? stAi.provider || "" : "", model: stAi ? stAi.model || "" : "", keySet: null,
      last: cTimeOf(scS.lastScanAt), next: cTimeOf(scS.nextScanAt), issues: st.issues || 0, needsReview: scS.needsReview || 0, events: cEvents(ev && ev.structure) },
    { id: "archive", on: !!ar.enabled, err: errOf(ar), provider: ar.provider || "", model: ar.model || "", keySet: !!ar.keySet,
      last: cTimeOf(ar.lastScanAt) || cTimeOf((sc.archive || {}).lastScanAt), next: cTimeOf(ar.nextScanAt) || cTimeOf((sc.archive || {}).nextScanAt), keepDays: ar.keepDays || 0, events: cEvents(ev && ev.archive) },
  ];
  workers.forEach(function (w, i) { w.name = WORKERS[i].name; w.desc = WORKERS[i].desc; w.icon = WORKERS[i].icon; });
  var paused = workers.filter(function (w) { return w.on && w.err; });
  var running = workers.filter(function (w) { return w.on && !w.err; });
  // A worker that waits for its AI (usage limit, busy provider): nothing to fix, it resumes by itself.
  var aiWait = null;
  workers.forEach(function (w) { if (!aiWait && w.on && !w.err && w.wait) aiWait = { worker: w.id, until: w.wait.until, cause: w.wait.cause }; });
  var anyOn = workers.some(function (w) { return w.on; });
  var auth = null;
  paused.forEach(function (w) { if (!auth || (w.err.t != null && (auth.t == null || w.err.t < auth.t))) auth = { t: w.err.t, message: w.err.message }; });
  // The one provider the workers share (same MEMGLOW_AI_* on the memory server).
  var prov = null;
  workers.forEach(function (w) { if (!prov && w.on && w.provider) prov = { id: w.provider, model: w.model, keySet: w.keySet, usedBy: [] }; });
  if (prov) {
    workers.forEach(function (w) { if (w.on && w.provider === prov.id) { prov.usedBy.push(w.id); if (w.keySet === true) prov.keySet = true; } });
  }
  var provState = auth ? "auth" : !prov ? "none" : prov.id === "claude-code" ? "ok" : prov.keySet ? "ok" : "nokey";
  var kind = !mm.configured ? "setup" : !mm.ok ? "unreachable" : !anyOn ? "setup" : paused.length ? "needs" : "ok";
  var wk = (up && mm.weekly) || null;
  var tidied = wk ? (wk.notesSplit || 0) + (wk.structureFixes || 0) + (wk.sectionsArchived || 0) : 0;
  // "Needs your eye": the structure audit's own list, what needs a decision first; a D1 pair
  // the list does not already carry is added from `duplicates.reported`.
  var issues = [];
  if (st.enabled) {
    (st.issueList || []).forEach(function (it) { issues.push({ rule: it.rule || "", note: it.note || "", detail: it.detail || "", fixable: !!it.fixable, code: it.code || "", target: it.target || "", params: it.params || null }); });
    var hasD1 = issues.some(function (i) { return i.rule === "D1"; });
    if (!hasD1 && up && mm.duplicates && mm.duplicates.enabled) {
      (mm.duplicates.reported || []).forEach(function (r) {
        issues.push({ rule: "D1", note: r.a || "", detail: (r.b || "") + (r.score != null ? " (" + r.score + ")" : ""), fixable: false, code: "D1.pair", target: r.b || "", params: { other: r.b || "", score: r.score != null ? r.score : "?" } });
      });
    }
  }
  // What the owner dismissed (kept by the viewer, { rule, note, target }) leaves the list and its
  // counts; it stays reachable, folded, with a way back.
  var gone = {};
  (Array.isArray(c.issuesDismissed) ? c.issuesDismissed : []).forEach(function (x) { if (x) gone[cIssueKey(x)] = true; });
  var dismissed = issues.filter(function (i) { return !i.fixable && gone[cIssueKey(i)]; });
  issues = issues.filter(function (i) { return i.fixable || !gone[cIssueKey(i)]; });
  issues.sort(function (a, b) { return (a.fixable ? 1 : 0) - (b.fixable ? 1 : 0); });
  var review = issues.filter(function (i) { return !i.fixable; }).length;
  var lastPass = null, nextPass = null;
  workers.forEach(function (w) {
    if (!w.on) return;
    if (w.last != null && (lastPass == null || w.last > lastPass)) lastPass = w.last;
    if (w.next != null && w.next > now && (nextPass == null || w.next < nextPass)) nextPass = w.next;
  });
  var cost = d.cost || {};
  var ct = cost.clientTokens || null;
  var byDay = Array.isArray(cost.savingsByDay) ? cost.savingsByDay : [];
  var sum = function (arr) { return arr.reduce(function (a, p) { return a + (Number(p.saved) || 0); }, 0); };
  var saved7 = byDay.length ? sum(byDay.slice(-7)) : 0;
  if (!byDay.length && ct && ct.byLever) Object.keys(ct.byLever).forEach(function (k) { saved7 += Number(ct.byLever[k].tokens) || 0; });
  return {
    now: now, kind: kind, mm: mm, ms: ms, up: up, hasEvents: !!ev, eventsError: d.events && d.events.configured && !d.events.ok ? d.events.error || "" : "",
    workers: workers, paused: paused, running: running, anyOn: anyOn, auth: auth, aiWait: aiWait, prov: prov, provState: provState,
    weekly: wk, days: (ev && ev.days) || [], tidied: tidied, issues: issues, dismissed: dismissed, review: review, lastPass: lastPass, nextPass: nextPass,
    suggestions: d.maintenance && Array.isArray(d.maintenance.items) ? d.maintenance.items.length : 0,
    waiting: review + (auth ? 1 : 0),
    clientTokens: ct, byDay: byDay, saved7: saved7, saved30: sum(byDay),
    setup: setup, proxy: c.proxy || { levers: [], caps: [] }, proxySeen: c.proxySeen || null, assistant: setup.assistant || null,
    notes: cNotesIndex(d.notes, d.themes),
  };
}

/* ============================== charts (SVG strings) ============================== */

var H_MS = 3600000, D_MS = 86400000;

function cTipAttrs(title, body) {
  return ' tabindex="0" data-tip-t="' + cEsc(title) + '" data-tip-b="' + cEsc(body) + '"';
}
/** A worker's event on one line, in the reader's words: the note, what was done to it, a failure's own message. */
function cEventText(e, T, w, m) {
  var d = cDid(w, e, T), name = e.note ? (cNote(m, e.note) || {}).label || e.note : "";
  return (name ? name + ": " : "") + d.what + (d.msg ? " " + d.msg : "");
}

/**
 * Lanes: one row per worker over [from, to], night hours (22:00 → 07:00) shaded, a filled dot per
 * action, a crossed ring per error, a faint tick for a pass that changed nothing. `compact`
 * (the 24-hour strip of the first screen): thin rows, no row label, an hour axis. Colours come
 * from CSS variables (--w-<id>, --c-night, --c-line, --c-ink, --c-bg, --crit), so the same SVG
 * follows the theme without a redraw. Pure.
 */
/* The label gutter of the lanes is as wide as the longest worker name, so a name never runs over
   the start of its lane ("Automatische Archivierung" is half as long again as "Auto-archive").
   `labelPx` is the widest name in px as measured by the page; without it (tests, no DOM) the width
   is estimated from the characters (wide scripts count double). Never under 148 px (the former
   fixed gutter: short names keep the same chart), never over 38 % of the chart. Pure. */
function controlLaneGutter(names, w, labelPx) {
  var px = labelPx > 0 ? labelPx : (names || []).reduce(function (m, n) {
    var t = String(n || ""), wide = (t.match(/[\u1100-\uFFDC]/g) || []).length;
    return Math.max(m, (t.length + wide) * 6.9);
  }, 0);
  return Math.round(Math.max(148, Math.min(19 + px + 16, w * 0.38)));
}
function controlLanesSvg(o) {
  var T = o.T || defaultControlT, lang = o.lang;
  var w = Math.max(260, Math.round(o.w || 600)), compact = !!o.compact;
  var rows = o.workers || [];
  var narrow = !compact && w < 560;
  var gutter = compact || narrow ? 0 : controlLaneGutter(rows.map(function (r) { return T(r.name); }), w, o.labelPx);
  var laneH = compact ? 26 : narrow ? 42 : 40, axis = 24, top = 4;
  var h = top + rows.length * laneH + axis;
  var x = function (t) { return gutter + (t - o.from) / (o.to - o.from) * (w - gutter); };
  var s = '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" role="img" aria-label="' + cEsc(o.aria || "") + '">';
  // night bands
  var d0 = new Date(o.from); d0.setHours(0, 0, 0, 0);
  for (var t = d0.getTime() - D_MS; t < o.to; t += D_MS) {
    var a = Math.max(gutter, x(t + 22 * H_MS)), b = Math.min(w, x(t + 31 * H_MS));
    if (b > a) s += '<rect x="' + a.toFixed(1) + '" y="' + top + '" width="' + (b - a).toFixed(1) + '" height="' + (rows.length * laneH) + '" fill="var(--c-night)" rx="5"/>';
  }
  rows.forEach(function (r, i) {
    var y0 = top + i * laneH, cy = narrow ? y0 + laneH - 13 : y0 + laneH / 2;
    if (!compact) {
      s += narrow
        ? '<text x="2" y="' + (y0 + 13) + '" font-size="11.5" fill="var(--c-ink)">' + cEsc(T(r.name)) + '</text>'
        : '<circle cx="7" cy="' + cy + '" r="4.5" fill="var(--w-' + r.id + ')"/><text x="19" y="' + (cy + 4) + '" font-size="12.5" fill="var(--c-ink-strong)">' + cEsc(T(r.name)) + '</text>';
    }
    s += '<line x1="' + gutter + '" x2="' + w + '" y1="' + cy + '" y2="' + cy + '" stroke="var(--c-line)" stroke-width="1"' + (compact ? "" : ' stroke-dasharray="1 5" stroke-linecap="round"') + '/>';
    (r.events || []).forEach(function (e) {
      if (e.t < o.from || e.t > o.to) return;
      var cx = x(e.t).toFixed(1);
      var title = T(r.name) + ", " + cWhen(e.t, o.to, lang), body = cEventText(e, T, r.id, o.model);
      if (e.cls === "minor" || e.cls === "wait") {
        s += '<circle cx="' + cx + '" cy="' + cy + '" r="2" fill="var(--w-' + r.id + ')" fill-opacity=".45"><title>' + cEsc(title + ". " + body) + '</title></circle>';
      } else if (e.cls === "err") {
        s += '<g class="dot"' + cTipAttrs(title, body) + '><circle cx="' + cx + '" cy="' + cy + '" r="12" fill="transparent"/><circle cx="' + cx + '" cy="' + cy + '" r="6.5" fill="var(--c-bg)" stroke="var(--crit)" stroke-width="2.4"/>' +
          '<path d="M' + (cx - 2.6) + ' ' + (cy - 2.6) + 'l5.2 5.2M' + (+cx + 2.6) + ' ' + (cy - 2.6) + 'l-5.2 5.2" stroke="var(--crit)" stroke-width="1.8" stroke-linecap="round"/></g>';
      } else {
        s += '<g class="dot"' + cTipAttrs(title, body) + '><circle cx="' + cx + '" cy="' + cy + '" r="12" fill="transparent"/><circle cx="' + cx + '" cy="' + cy + '" r="' + (compact ? 6 : 5) + '" fill="var(--w-' + r.id + ')" stroke="var(--c-bg)" stroke-width="2"/></g>';
      }
    });
  });
  // axis
  var base = top + rows.length * laneH;
  if (compact) {
    var step = (w < 520 ? 6 : 3) * H_MS;
    var first = new Date(o.from); first.setMinutes(0, 0, 0);
    for (var tt = first.getTime(); tt < o.to; tt += H_MS) {
      if (new Date(tt).getHours() % (step / H_MS) !== 0) continue;
      var xx = x(tt);
      if (xx < gutter + 18 || xx > w - 18) continue;
      s += '<text x="' + xx.toFixed(1) + '" y="' + (base + 16) + '" font-size="11" text-anchor="middle" fill="var(--c-ink)">' + cEsc(cHM(tt, lang)) + '</text>';
    }
  } else {
    for (var td = d0.getTime(); td < o.to; td += D_MS) {
      var xm = x(td + 12 * H_MS);
      if (xm < gutter + 16 || xm > w - 12) continue;
      s += '<text x="' + xm.toFixed(1) + '" y="' + (base + 16) + '" font-size="11.5" text-anchor="middle" fill="var(--c-ink)">' + cEsc(cDay(td + 12 * H_MS, lang)) + '</text>';
    }
  }
  return s + '</svg>';
}

/** A 7-point line with a soft fill and a dot on the last value. */
function controlSparkSvg(vals, w) {
  w = Math.max(140, Math.round(w || 240));
  var h = 44, n = vals.length, mx = Math.max.apply(null, vals.concat([1]));
  if (n < 2) return "";
  var pts = vals.map(function (v, i) { return [3 + i / (n - 1) * (w - 6), h - 5 - (v / mx) * (h - 12)]; });
  var line = "M" + pts.map(function (p) { return p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("L");
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" aria-hidden="true"><path d="' + line + 'L' + (w - 3) + ' ' + h + 'L3 ' + h + 'Z" fill="var(--glow)" fill-opacity=".13"/>' +
    '<path d="' + line + '" fill="none" stroke="var(--glow)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
    '<circle cx="' + pts[n - 1][0].toFixed(1) + '" cy="' + pts[n - 1][1].toFixed(1) + '" r="4" fill="var(--glow)" stroke="var(--surface)" stroke-width="2"/></svg>';
}

/** Seven small bars, one per day; an empty day keeps a hairline so the week stays readable. */
function controlMiniBars(vals, color, label, w, h) {
  w = w || 88; h = h || 24;
  var mx = Math.max.apply(null, vals.concat([1])), n = vals.length || 1, gap = w > 120 ? 6 : 3, bw = w / n - gap;
  var s = '<svg class="mini" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + cEsc(label || "") + '">';
  vals.forEach(function (v, i) {
    var bh = v ? Math.max(4, v / mx * h) : 2;
    s += '<rect x="' + (i * (bw + gap) + gap / 2).toFixed(1) + '" y="' + (h - bh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="' + (v ? 2 : 1) + '" fill="' + (v ? color : "var(--line-2)") + '"/>';
  });
  return s + '</svg>';
}

function cNiceMax(v) {
  if (v <= 0) return 100;
  var p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10)), m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/** Tokens saved per day: one bar per day, the last 7 at full strength. `byDay` oldest first. */
function controlBarsSvg(byDay, w, T, lang) {
  T = T || defaultControlT;
  w = Math.max(280, Math.round(w || 640));
  var h = 210, padL = 44, padB = 24, padT = 10, n = byDay.length || 1;
  var mx = cNiceMax(Math.max.apply(null, byDay.map(function (p) { return p.saved || 0; }).concat([0])));
  var bw = (w - padL) / n, gap = Math.max(2, bw * 0.28);
  var y = function (v) { return h - padB - v / mx * (h - padB - padT); };
  var s = '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" role="img" aria-label="' + cEsc(T("panel.perDayAria")) + '">';
  [0, mx / 2, mx].forEach(function (v) {
    s += '<line x1="' + padL + '" x2="' + w + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="var(--line)"/>' +
      '<text x="' + (padL - 8) + '" y="' + (y(v) + 4).toFixed(1) + '" font-size="11" text-anchor="end" fill="var(--ink-3)">' + cEsc(v ? cCompact(v, lang) : "0") + '</text>';
  });
  byDay.forEach(function (p, i) {
    var v = p.saved || 0, x0 = padL + i * bw + gap / 2, bwi = bw - gap, r = Math.min(4, bwi / 2), recent = i >= n - 7, last = i === n - 1;
    var t = Date.parse(p.day + "T12:00:00");
    var yy = v ? Math.min(y(v), h - padB - 3) : h - padB - 1.5;
    var path = v
      ? '<path d="M' + x0.toFixed(1) + ' ' + (h - padB) + 'V' + (yy + r).toFixed(1) + 'q0 -' + r + ' ' + r + ' -' + r + 'H' + (x0 + bwi - r).toFixed(1) + 'q' + r + ' 0 ' + r + ' ' + r + 'V' + (h - padB) + 'Z" fill="var(--glow)" fill-opacity="' + (recent ? 1 : 0.38) + '"/>'
      : '<rect x="' + x0.toFixed(1) + '" y="' + yy + '" width="' + bwi.toFixed(1) + '" height="1.5" fill="var(--line-2)"/>';
    s += '<g class="dot"' + cTipAttrs(last ? T("panel.today") : cDay(t, lang), T("panel.perDayTip", { n: cNum(v, lang) })) + '><rect x="' + (padL + i * bw).toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="' + (h - padB) + '" fill="transparent"/>' + path + '</g>';
    if ((n - 1 - i) % 7 === 0) s += '<text x="' + (x0 + bwi / 2).toFixed(1) + '" y="' + (h - 6) + '" font-size="11" text-anchor="' + (last ? "end" : "middle") + '" fill="var(--ink-3)"' + (last ? ' dx="' + (bwi / 2).toFixed(1) + '"' : "") + '>' + cEsc(last ? T("panel.today") : cDay(t, lang)) + '</text>';
  });
  return s + '</svg>';
}

/* ============================== sections ============================== */

function cProvLabel(id, T) {
  var k = "panel.prov." + id, v = T(k);
  return v === k ? id : v;
}
function cChip(cls, html) { return '<span class="chip' + (cls ? " chip--" + cls : "") + '">' + html + '</span>'; }
function cDot(id) { return '<i class="gl" style="background:var(--w-' + id + ')" aria-hidden="true"></i>'; }

/** A provider's raw message, trimmed and closed by a full stop (it is quoted inside a sentence). */
function cSentence(msg) {
  var s = String(msg || "").trim().slice(0, 220);
  if (!s) return "";
  return /[.!?…]$/.test(s) ? s : s + ".";
}

/* ============================== the night, told ============================== */

/**
 * What the viewer knows of the notes (GET /api/titles: id, label, theme) and of the owner's themes
 * (GET /api/zones: id, label, colour): a title and a colour for a slug. Both are optional: without
 * them a note is named by its slug, as the workers log it. Pure.
 */
function cNotesIndex(notes, themes) {
  var th = Object.create(null), ix = { byId: Object.create(null), byLow: Object.create(null) };
  (Array.isArray(themes) ? themes : []).forEach(function (t) {
    if (t && t.id) th[t.id] = { label: String(t.label || t.id), color: /^#[0-9a-fA-F]{3,8}$/.test(String(t.color || "")) ? String(t.color) : "" };
  });
  (Array.isArray(notes) ? notes : []).forEach(function (n) {
    if (!n || !n.id) return;
    var v = { id: String(n.id), label: String(n.label || n.id), theme: th[n.theme] || null };
    ix.byId[v.id] = v; ix.byLow[v.id.toLowerCase()] = v;
  });
  return ix;
}
function cNote(m, id) {
  var ix = m && m.notes;
  if (!ix || !id) return null;
  return ix.byId[id] || ix.byLow[String(id).toLowerCase()] || null;
}
/** A note as a link that opens it in the viewer, named by its title when the viewer knows it. */
function cNoteLink(m, id, T, cls, text) {
  var n = cNote(m, id), label = n ? n.label : String(id);
  return '<a class="' + cls + '" href="/?note=' + cEsc(encodeURIComponent(id)) + '" title="' + cEsc(T("panel.issueOpenTitle", { note: label })) + '">' + cEsc(text || label) + '</a>';
}
/** A part under its hub: its own words, without the hub's name in front. */
function cPartName(m, id, parent) {
  var n = cNote(m, id), p = cNote(m, parent);
  if (n && p && n.label.toLowerCase().indexOf(p.label.toLowerCase() + " ") === 0) return n.label.slice(p.label.length + 1);
  if (n) return n.label;
  return parent && String(id).indexOf(parent + "-") === 0 ? String(id).slice(String(parent).length + 1) : String(id);
}

var STORY_SHOWN = 7, STORY_MAX = 150, PARTS_SHOWN = 6;
// What a worker logs only after asking its AI (same list as lib/weekly-report.js).
var AI_KINDS = {
  split: ["split", "split-failed", "split-aborted", "split-paused", "auth-error"],
  structure: ["ai-call", "ai-failed"],
  archive: ["archived", "left", "ask-failed", "archive-aborted", "archive-failed", "auth-error"],
};
// The fix each rule gets when the log line does not name it (an older memory server).
var FIX_OF_RULE = { R1: "move-index-line", R2: "add-up-line", R3: "append-hub-parts-line", R4: "remove-line", R5: "append-index-section-line", R6: "move-index-line" };

/**
 * The story the first screen tells: what the workers that are on changed or stumbled on over the
 * last seven days, newest first (never a pass that changed nothing), and the last 24 hours counted
 * — notes split, links fixed, sections archived, attempts that failed, AI calls made. `night`:
 * every one of those changes fell between yesterday 18:00 and this morning 09:00 and it is not yet
 * the afternoon, so the sentence may say "last night". Pure.
 */
function controlStory(m) {
  var now = (m && m.now) || 0, from = now - 24 * 3600000, week = [];
  var c = { split: 0, fixes: 0, sections: 0, journal: 0, errors: 0, ai: 0 };
  var d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  var eve = d0.getTime() - 6 * 3600000, morning = d0.getTime() + 9 * 3600000, night = new Date(now).getHours() < 15;
  ((m && m.workers) || []).forEach(function (w) {
    if (!w.on) return;
    (w.events || []).forEach(function (e) {
      if (e.t > now) return;
      var recent = e.t >= from;
      if (recent && (AI_KINDS[w.id] || []).indexOf(e.kind) >= 0) c.ai++;
      if (e.cls === "minor") return;
      week.push({ w: w.id, e: e });
      if (!recent || e.cls === "wait") return; // a wait is told in the story, and counted nowhere
      if (e.cls === "err") c.errors++;
      else if (e.kind === "split") c.split++;
      else if (e.kind === "fix") c.fixes++;
      else if (e.kind === "archived") c.sections += cSectionsOf(e);
      else if (e.kind === "journal") c.journal += parseInt(e.detail, 10) || 1;
      if (e.t < eve || e.t > morning) night = false;
    });
  });
  week.sort(function (a, b) { return b.e.t - a.e.t; });
  // The lines of the timeline: the same thing done to the same note several times in a row (a
  // hub that gets fourteen parts gets fourteen identical log lines) is one line, counted.
  var rows = [], rowOf = [];
  week.forEach(function (x, i) {
    var p = rows[rows.length - 1], q = p && p.e;
    if (q && p.w === x.w && q.kind === x.e.kind && q.note === x.e.note && q.detail === x.e.detail && cSameDay(q.t, x.e.t)) p.n++;
    else rows.push({ w: x.w, e: x.e, n: 1, i: i });
    rowOf.push(rows[rows.length - 1].i);
  });
  return { now: now, from: from, week: week, rows: rows, rowOf: rowOf, recent: week.filter(function (x) { return x.e.t >= from; }), counts: c, night: night };
}
function cSectionsOf(e) {
  var x = /^(\d+)\s+section/.exec(String((e && e.detail) || ""));
  return x ? Number(x[1]) : 1;
}
/** "a, b and c" in the page language. */
function cList(parts, lang) {
  try { return new Intl.ListFormat(lang || controlLang(), { style: "long", type: "conjunction" }).format(parts); }
  catch (e) { return parts.join(", "); }
}
function cCap(s) { s = String(s || ""); return s.charAt(0).toUpperCase() + s.slice(1); }
/** "Saturday 19 December" — the date of the morning the page is read. */
function cLongDay(ms, lang) {
  try { return cCap(new Intl.DateTimeFormat(lang || controlLang(), { weekday: "long", day: "numeric", month: "long" }).format(new Date(ms))); }
  catch (e) { return new Date(ms).toDateString(); }
}
/** "Today", "Yesterday" (in the page language, from Intl), else the day in full. */
function cDayWord(t, now, lang) {
  var a = new Date(t), b = new Date(now);
  a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0);
  var diff = Math.round((a.getTime() - b.getTime()) / 86400000);
  if (diff === 0 || diff === -1) {
    try { return cCap(new Intl.RelativeTimeFormat(lang || controlLang(), { numeric: "auto" }).format(diff, "day")); } catch (e) { /* the date below */ }
  }
  return cLongDay(t, lang);
}

/**
 * The one sentence of the first screen, as HTML: "Last night memglow split 1 note and fixed 3
 * links." Only what happened is listed; each deed is underlined in its worker's colour. A quiet
 * night says so. Every word comes from a key; the list is joined by Intl in the page language.
 */
function controlStorySentence(m, T, lang, story) {
  T = T || defaultControlT;
  story = story || controlStory(m);
  var c = story.counts, parts = [];
  var say = function (w, key, n) { parts.push('<span class="say say--' + w + '">' + cEsc(T(key, { n: n })) + '</span>'); };
  if (c.split) say("split", "panel.storySplit", c.split);
  if (c.journal) say("split", "panel.storyJournal", c.journal);
  if (c.fixes) say("structure", "panel.storyFixes", c.fixes);
  if (c.sections) say("archive", "panel.storyArchived", c.sections);
  if (!parts.length) return cEsc(T(story.night ? "panel.storyQuietNight" : "panel.storyQuietDay"));
  return cEsc(T(story.night ? "panel.storyNight" : "panel.storyDay", { list: "\u0001" })).replace("\u0001", cList(parts, lang));
}

/**
 * One logged event in the reader's words. The workers log an English line ("R3 —
 * append-hub-parts-line on memory/x.md", "2 part(s): a, b", "3 section(s) → x-archive: why"); this
 * reads what it can from it — the fix that was made, the parts, the archive note, the AI's reason
 * — and never shows the line itself, except a failure's own message. Pure.
 */
function cDid(w, e, T) {
  var d = String(e.detail || ""), cut = d.length >= 300, x;
  var o = { what: "", parts: [], more: 0, archive: "", why: "", msg: "", ai: false, tag: "" };
  if (e.cls === "wait") {
    o.what = T("panel.did.splitPaused");
    o.msg = cCause(cCauseOfLine(d), T);
  } else if (e.cls === "err") {
    o.what = T(e.kind === "auth-error" ? "panel.did.authError" : e.kind === "journal-failed" ? "panel.did.journalFailed" : w === "split" ? "panel.did.splitFailed" : w === "structure" ? "panel.did.fixFailed" : "panel.did.archiveFailed");
    o.msg = /^(success|\d{3})?$/.test(d.trim()) ? "" : cSentence(d);
  } else if (e.kind === "split") {
    x = /^(\d+)\s+part(?:\(s\)|s)?(?::\s*(.*))?$/.exec(d);
    o.what = x ? T("panel.did.split", { n: Number(x[1]) }) : T("panel.ev.split");
    if (x && x[2]) {
      var names = x[2].split(/,\s*/).filter(Boolean);
      if (cut) names.pop(); // the memory server cuts a line at 300 characters: a name cut short is not a name
      o.parts = names.slice(0, PARTS_SHOWN);
      o.more = Math.max(0, Number(x[1]) - o.parts.length);
    }
  } else if (e.kind === "journal") {
    // "3 dated entries moved to big-hub-log, big-hub-log-2"
    x = /^(\d+) dated entr(?:y|ies) moved to (.+)$/.exec(d);
    o.what = T("panel.did.journal", { n: x ? Number(x[1]) : 1 });
    if (x) { o.parts = x[2].split(/,\s*/).filter(Boolean); if (cut) o.parts.pop(); o.parts = o.parts.slice(0, PARTS_SHOWN); }
  } else if (e.kind === "archived") {
    x = /^(\d+)\s+section(?:\(s\)|s)?\s*(?:\u2192|->)\s*([^\s:]+)(?::\s*([\s\S]*))?$/.exec(d);
    o.what = x ? T("panel.did.archived", { n: Number(x[1]) }) : T("panel.ev.archived");
    if (x) { o.archive = /-archive$/.test(x[2]) ? x[2] : ""; o.why = String(x[3] || "").trim() + (x[3] && cut ? "…" : ""); }
  } else if (e.kind === "fix") {
    x = /^(R[1-9]|D1|AI)\b\s*(?:[\u2014\u2013:-]\s*(.*))?$/.exec(d);
    var rule = x ? x[1] : "", act = x && x[2] ? (/^([a-z]+(?:-[a-z]+)*)(?= on |$)/.exec(x[2]) || [])[1] || "" : "";
    [act, FIX_OF_RULE[rule]].forEach(function (a) {
      if (o.what || !a) return;
      var k = "panel.did." + a, v = T(k);
      if (v !== k) o.what = v;
    });
    if (!o.what) o.what = T("panel.ev.fix");
    o.ai = rule === "AI"; o.tag = rule && rule !== "AI" ? rule : "";
  } else o.what = T("panel.ev.other");
  return o;
}

function cWorkerOf(id) { return WORKERS.filter(function (w) { return w.id === id; })[0] || WORKERS[0]; }
function cEvKey(x) { return x.w + "|" + x.e.t + "|" + x.e.kind + "|" + x.e.note; }

/** One line of the story: the time, the worker's mark on the thread, the note (a link that opens
 *  it in the viewer), what was done to it, its theme; then its parts, its archive, the AI's reason. */
function cStoryRow(x, i, m, T, lang, sameMinute, nth) {
  var e = x.e, w = cWorkerOf(x.w), err = e.cls === "err", d = cDid(x.w, e, T);
  var n = cNote(m, e.note), th = n && n.theme;
  var label = n ? n.label : e.note ? String(e.note) : T(w.name);
  var what = '<span class="ev__what">' + cEsc(d.what) +
    (x.n > 1 ? ' <span class="ev__times num">× ' + cEsc(cNum(x.n, lang)) + '</span>' : "") +
    (d.tag ? ' <span class="tag" title="' + cEsc(cRuleName(d.tag, T)) + '">' + cEsc(d.tag) + '</span>' : "") +
    (d.ai ? ' <span class="tag tag--ai" title="' + cEsc(T("panel.evAi")) + '">' + cEsc(T("panel.kvAi")) + '</span>' : "") +
    (th ? ' <span class="ev__theme"' + (th.color ? ' style="--th:' + cEsc(th.color) + '"' : "") + '><i aria-hidden="true"></i>' + cEsc(th.label) + '</span>' : "") + '</span>';
  var inner = '<span class="ev__note">' + cEsc(label) + '</span>' + what;
  var open = e.note
    ? '<a class="ev__open" href="/?note=' + cEsc(encodeURIComponent(e.note)) + '" title="' + cEsc(T("panel.issueOpenTitle", { note: label })) + '">' + inner + '</a>'
    : '<div class="ev__open">' + inner + '</div>';
  var chips = "";
  if (d.parts.length) {
    chips = '<ul class="ev__parts" aria-label="' + cEsc(T("panel.evParts")) + '">' + d.parts.map(function (p) {
      return '<li>' + cNoteLink(m, p, T, "ev__part", cPartName(m, p, e.note)) + '</li>';
    }).join("") + (d.more ? '<li class="ev__plus">+ ' + cEsc(cNum(d.more, lang)) + '</li>' : "") + '</ul>';
  } else if (d.archive) {
    chips = '<ul class="ev__parts" aria-label="' + cEsc(T("panel.evArchive")) + '"><li>' + cNoteLink(m, d.archive, T, "ev__part") + '</li></ul>';
  }
  var why = d.why ? '<details class="ev__why"><summary>' + cEsc(T("panel.evWhy")) + '</summary><p>' + cEsc(d.why) + '</p></details>' : "";
  var msg = d.msg ? '<p class="ev__msg">' + cEsc(d.msg) + '</p>' : "";
  return '<li class="ev ev--' + x.w + (err ? " ev--err" : "") + '" id="ev-' + i + '" data-ev="' + cEsc(cEvKey(x)) + '" style="--i:' + Math.min(nth, 12) + '">' +
    '<time class="ev__time' + (sameMinute ? " ev__time--same" : "") + '" datetime="' + cEsc(new Date(e.t).toISOString()) + '">' + cEsc(cHM(e.t, lang)) + '</time>' +
    '<span class="ev__node" title="' + cEsc(T(w.name)) + '">' + cIcon(err ? "alert" : w.icon, 15, 2.2) + '</span>' +
    '<div class="ev__body">' + open + chips + msg + why + '</div></li>';
}

/**
 * The timeline: the week's changes, newest first, a heading per day, a repeated line said once
 * with its count; the first seven in view, the rest one tap away. Nothing to tell: one calm line (and why, when the memory server is too old
 * to send its events).
 */
function controlRenderStory(m, T, lang, story) {
  T = T || defaultControlT;
  story = story || controlStory(m);
  if (!story.week.length) return '<p class="empty empty--soft">' + cEsc(T(m.hasEvents ? "panel.lanesEmpty" : "panel.lanesUnavailable")) + '</p>';
  var rows = [], lastDay = "", lastMin = -1;
  story.rows.slice(0, STORY_MAX).forEach(function (x, nth) {
    var dt = new Date(x.e.t), day = dt.getFullYear() + "-" + dt.getMonth() + "-" + dt.getDate(), min = Math.floor(x.e.t / 60000), html = "";
    if (day !== lastDay) { html = '<li class="story__day"><span>' + cEsc(cDayWord(x.e.t, m.now, lang)) + '</span></li>'; lastDay = day; lastMin = -1; }
    rows.push(html + cStoryRow(x, x.i, m, T, lang, min === lastMin, nth));
    lastMin = min;
  });
  var rest = rows.slice(STORY_SHOWN);
  return '<ol class="story">' + rows.slice(0, STORY_SHOWN).join("") + '</ol>' +
    (rest.length ? '<details class="more story__more" data-keep="story-more"><summary>' + cEsc(T("panel.storyMore", { n: rest.length })) + '</summary><ol class="story story--rest">' + rest.join("") + '</ol></details>' : "");
}

/* The sky of the last 24 hours, as a ribbon: night, dawn, day, dusk at the hours they fall. The
   colours are the page's own (--sky-*), so the ribbon follows the theme without a redraw. */
var SKY_SLOTS = 48;
var SKY_KEYS = [[0, "night"], [5, "night"], [6.5, "dawn"], [8.5, "day"], [17.5, "day"], [20, "dusk"], [22, "night"], [24, "night"]];
function controlSkyGradient(from, to) {
  var pts = [], d0 = new Date(from), col = function (c) { return "var(--sky-" + c + ")"; };
  d0.setHours(0, 0, 0, 0);
  for (var t = d0.getTime() - 86400000; t <= to + 86400000; t += 86400000) SKY_KEYS.forEach(function (k) { pts.push([t + k[0] * 3600000, k[1]]); });
  var at = function (x) {
    for (var i = 1; i < pts.length; i++) {
      if (pts[i][0] < x) continue;
      var a = pts[i - 1], b = pts[i];
      if (a[1] === b[1] || b[0] === a[0]) return col(b[1]);
      return "color-mix(in oklab, " + col(b[1]) + " " + Math.round((x - a[0]) / (b[0] - a[0]) * 100) + "%, " + col(a[1]) + ")";
    }
    return col("night");
  };
  var stops = [at(from) + " 0%"];
  pts.forEach(function (p) { if (p[0] > from && p[0] < to) stops.push(col(p[1]) + " " + ((p[0] - from) / (to - from) * 100).toFixed(1) + "%"); });
  stops.push(at(to) + " 100%");
  return "linear-gradient(90deg, " + stops.join(", ") + ")";
}
/**
 * The last 24 hours at a glance, above the timeline: a bar per half hour in which a worker changed
 * something (taller when more was done, coloured by worker, red for a failure), standing on the
 * sky's ribbon. A bar says its half hour in words (tooltip, keyboard focus) and leads to its line
 * of the timeline. No bar: the ribbon alone, and the sentence above already says the night was
 * quiet. Pure HTML, no measuring: it follows the width by itself.
 */
function controlRenderSky(m, T, lang, story) {
  T = T || defaultControlT;
  story = story || controlStory(m);
  var from = story.from, to = story.now, slot = (to - from) / SKY_SLOTS, bins = {}, top = 4;
  story.week.forEach(function (x, i) {
    if (x.e.t < from || x.e.cls === "wait") return;
    var s = Math.min(SKY_SLOTS - 1, Math.floor((x.e.t - from) / slot));
    var b = bins[s] || (bins[s] = { first: i, n: 0, split: 0, structure: 0, archive: 0, err: 0, sections: 0 });
    b.first = Math.min(b.first, i); b.n++;
    if (x.e.cls === "err") b.err++; else { b[x.w]++; if (x.e.kind === "archived") b.sections += cSectionsOf(x.e); }
    top = Math.max(top, b.n);
  });
  var bars = Object.keys(bins).map(function (k) {
    var s = Number(k), b = bins[k], say = [];
    if (b.split) say.push(T("panel.tallySplit", { n: b.split }));
    if (b.structure) say.push(T("panel.tallyFixes", { n: b.structure }));
    if (b.archive) say.push(T("panel.tallyArchived", { n: b.sections || b.archive }));
    if (b.err) say.push(T("panel.tallyErrors", { n: b.err }));
    var title = cHM(from + s * slot, lang) + " \u2013 " + cHM(from + (s + 1) * slot, lang), body = say.join(", ");
    var segs = ["split", "structure", "archive"].map(function (w) { return b[w] ? '<i style="flex:' + b[w] + ';background:var(--w-' + w + ')"></i>' : ""; }).join("") +
      (b.err ? '<i class="sky__err" style="flex:' + b.err + '"></i>' : "");
    return '<span class="sky__bar" role="img" tabindex="0" style="grid-column:' + (s + 1) + ';height:' + Math.round((0.3 + 0.7 * b.n / top) * 100) + '%" data-jump="ev-' + story.rowOf[b.first] + '" aria-label="' + cEsc(title + ": " + body) + '" data-tip-t="' + cEsc(title) + '" data-tip-b="' + cEsc(body) + '">' + segs + '</span>';
  }).join("");
  var hours = "", h0 = new Date(from);
  h0.setMinutes(0, 0, 0);
  for (var t = h0.getTime(); t < to; t += 3600000) {
    var hr = new Date(t).getHours(), p = (t - from) / (to - from) * 100;
    if (hr % 3 !== 0 || p < 3 || p > 91) continue;
    hours += '<span' + (hr % 6 !== 0 || p > 80 ? ' class="sky__h3"' : "") + ' style="left:' + p.toFixed(1) + '%">' + cEsc(cHM(t, lang)) + '</span>';
  }
  return '<div class="sky" style="--sky:' + controlSkyGradient(from, to) + '"><p class="sr">' + cEsc(T("panel.stripAria")) + '</p>' +
    '<div class="sky__bars" style="grid-template-columns:repeat(' + SKY_SLOTS + ',minmax(0,1fr))">' + bars + '</div>' +
    '<div class="sky__ribbon" aria-hidden="true"><i class="sky__dot"></i></div>' +
    '<div class="sky__hours" aria-hidden="true">' + hours + '<span class="sky__now">' + cEsc(T("panel.skyNow")) + '</span></div></div>';
}

/**
 * The top of the page: is everything fine (one word), the date, the sentence, what follows from
 * it in one line, and the doors — what waits for a decision, the last pass, the AI calls made.
 */
/** Three figures under the conclusion: what waits for you, what went wrong, what was tidied. */
function controlFigures(m, story, T, lang) {
  // The label follows its number ("1 error", "2 errors"). An attempt that failed changed nothing: amber, not red.
  var f = function (n, key, cls) { return '<li class="fig' + (cls ? " fig--" + cls : "") + '"><b>' + cEsc(cNum(n, lang)) + '</b><span>' + cEsc(T(key, { n: Number(n) || 0 })) + '</span></li>'; };
  return '<ul class="figs">' + f(m.review, "panel.figReview", m.review ? "warn" : "") + f(story.counts.errors || 0, "panel.figErrors", story.counts.errors ? "warn" : "") + f(m.tidied || 0, "panel.figTidied") + '</ul>';
}

/** A worker waits for its AI: until when, and why, in the page's words. Nothing to do: it resumes by itself. */
function cWaitLine(m, T, lang) {
  if (!m.aiWait || (m.kind !== "ok" && m.kind !== "needs")) return "";
  return '<p class="lead__wait" role="status"><b>' + cEsc(T("panel.splitWaits", { when: cWhen(m.aiWait.until, m.now, lang) })) + '</b> ' + cEsc(cCause(m.aiWait.cause, T)) + ' ' + cEsc(T("panel.splitWaitsKeep")) + '</p>';
}
function controlRenderHead(m, T, lang, story) {
  T = T || defaultControlT;
  story = story || controlStory(m);
  var state, title, lede, doors = [], facts = [];
  var door = function (href, text, cls) { doors.push('<a class="pill' + (cls ? " pill--" + cls : "") + '" href="' + href + '">' + cEsc(text) + '</a>'); };
  if (m.kind === "needs") {
    state = '<span class="state state--crit">' + cIcon("alert", 15, 2.4) + cEsc(T("panel.verdictNeeds")) + '</span>';
    title = cEsc(T("panel.heroStopped", { time: m.auth && m.auth.t != null ? cHM(m.auth.t, lang) : "?" }));
    lede = T("panel.verdictNeedsText", { n: m.paused.length });
    door("#provider", T("panel.verdictNeedsLink"), "crit");
  } else if (m.kind === "setup") {
    state = '<span class="state">' + cEsc(T("panel.verdictSetup")) + '</span>';
    title = cEsc(T("panel.heroSetup"));
    lede = T("panel.verdictSetupText");
    door("#setup-steps", T("panel.verdictSetupLink"));
  } else if (m.kind === "unreachable") {
    state = '<span class="state state--crit">' + cIcon("alert", 15, 2.4) + cEsc(T("panel.verdictNeeds")) + '</span>';
    title = cEsc(T("panel.heroUnreachable"));
    lede = T("panel.verdictUnreachableText", { error: cReach(m.mm.error, T) });
    door("#setup-steps", T("panel.verdictSetupLink"));
  } else {
    // "All good" is said only when it is: not over a failed attempt, not while a worker waits for its AI.
    state = story.counts.errors || m.aiWait
      ? '<span class="state state--warn">' + cEsc(T("panel.verdictWatch")) + '</span>'
      : '<span class="state state--ok">' + cIcon("check", 15, 2.8) + cEsc(T("panel.verdictOk")) + '</span>';
    title = controlStorySentence(m, T, lang, story);
    lede = m.nextPass != null ? T("panel.verdictOkText", { when: cWhen(m.nextPass, m.now, lang) }) : T("panel.verdictOkTextNoNext");
  }
  var cta = "";
  if (m.up && m.review) {
    if (m.kind === "ok") cta = '<a class="cta" href="#issues">' + cEsc(T("panel.ctaReview", { n: m.review })) + '</a><p class="cta__keep">' + cEsc(T("panel.ctaKeep")) + '</p>';
    else door("#issues", T("panel.verdictOkLink", { n: m.review }), "warn");
  }
  if (m.kind === "ok" || m.kind === "needs") {
    if (m.lastPass != null) facts.push(T("panel.storyLastPass", { when: cWhen(m.lastPass, m.now, lang) }));
    if (story.counts.ai) facts.push(T("panel.storyAi", { n: story.counts.ai }));
    if (story.counts.errors) facts.push(T("panel.storyErrors", { n: story.counts.errors }));
  }
  return '<p class="lead__eyebrow">' + state + '<span class="lead__date">' + cEsc(cLongDay(m.now, lang)) + '</span></p>' +
    '<h1 id="heroTitle">' + title + '</h1><p class="lead__lede">' + cEsc(lede) + '</p>' + cWaitLine(m, T, lang) + cta +
    (m.kind === "ok" || m.kind === "needs" ? controlFigures(m, story, T, lang) : "") +
    (doors.length || facts.length ? '<p class="lead__meta">' + doors.join("") + facts.map(function (f) { return '<span class="lead__fact">' + cEsc(f) + '</span>'; }).join("") + '</p>' : "");
}

var CHEVRON = '<svg class="fold__chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
/**
 * A section of the lower half, folded: its name and, beside it, its state in a sentence (so the
 * closed page already answers "how many workers run? what was saved? which AI?"); the detail is
 * one tap away. `say` is HTML, already escaped.
 */
function cFold(id, titleId, title, say, intro, body, open) {
  return '<section class="block fold" id="' + id + '" aria-labelledby="' + titleId + '"><details data-keep="fold-' + id + '"' + (open ? " open" : "") + '>' +
    '<summary><h2 id="' + titleId + '">' + cEsc(title) + '</h2><span class="fold__say">' + say + '</span>' + CHEVRON + '</summary>' +
    '<div class="fold__body">' + (intro ? '<p class="fold__intro">' + cEsc(intro) + '</p>' : "") + body + '</div></details></section>';
}

/** The first letter of each day of the week shown, in the page language ("S", "M", "T"…). */
function cDayLetter(day, lang) {
  var t = Date.parse(day + "T12:00:00");
  try { return new Intl.DateTimeFormat(lang || controlLang(), { weekday: "narrow" }).format(new Date(t)); }
  catch (e) { return String(day).slice(8, 10); }
}
/**
 * The week as a calm ledger: three lines for what was done (a figure, what it means, a bar per
 * day under the days' letters), then, smaller, what it took — duplicates reported, AI calls,
 * verdicts reused, errors.
 */
function controlRenderLedger(m, T, lang) {
  T = T || defaultControlT;
  var wk = m.weekly || { notesSplit: 0, structureFixes: 0, structureFixesByKind: {}, sectionsArchived: 0, duplicatesFound: 0, aiCalls: 0, cachedVerdicts: 0, errors: 0 };
  var days = m.days || [];
  var series = function (k) { return days.map(function (d) { return d[k] || 0; }); };
  var rules = Object.keys(wk.structureFixesByKind || {}).sort();
  var main = [
    { w: "split", n: wk.notesSplit, l: "panel.ledgerSplit", sub: T("panel.ledgerSplitSub"), d: series("notesSplit") },
    { w: "structure", n: wk.structureFixes, l: "panel.ledgerFixes", sub: T("panel.ledgerFixesSub"), d: series("structureFixes"),
      extra: rules.length ? '<span class="ledger__rules">' + rules.map(function (r) {
        return '<span><b class="num">' + cEsc(cNum(wk.structureFixesByKind[r], lang)) + '</b> ' + cEsc(cRuleName(r, T)) + ' <span class="tag">' + cEsc(r) + '</span></span>';
      }).join("") + '</span>' : "" },
    { w: "archive", n: wk.sectionsArchived, l: "panel.ledgerArchived", sub: T("panel.ledgerArchivedSub"), d: series("sectionsArchived") },
  ];
  var facts = [
    { n: wk.duplicatesFound, l: "panel.ledgerDuplicates", sub: T("panel.ledgerDuplicatesSub") },
    { n: wk.aiCalls, l: "panel.ledgerAi", sub: T("panel.ledgerAiSub") },
    { n: wk.cachedVerdicts, l: "panel.ledgerCached", sub: T("panel.ledgerCachedSub") },
    { n: wk.errors, l: "panel.ledgerErrors", sub: T(wk.errors ? "panel.ledgerErrorsSome" : "panel.ledgerErrorsNone"), crit: wk.errors > 0 },
  ];
  var axis = days.length ? '<li class="ledger__axis" aria-hidden="true"><span class="ledger__days">' + days.map(function (d, i) {
    return '<span' + (i === days.length - 1 ? ' class="ledger__today"' : "") + '>' + cEsc(cDayLetter(d.day, lang)) + '</span>';
  }).join("") + '</span></li>' : "";
  return '<div class="ledger"><ul class="ledger__main">' + axis + main.map(function (r) {
    var bars = r.d.length ? controlMiniBars(r.d, "var(--w-" + r.w + ")", T("panel.ledgerBarsAria", { list: r.d.join(", ") }), 210, 34) : "";
    return '<li><span class="ledger__n num' + (r.n ? "" : " ledger__n--zero") + '">' + cEsc(cNum(r.n || 0, lang)) + '</span>' +
      '<span class="ledger__l">' + cDot(r.w) + '<span>' + cEsc(T(r.l)) + '<span class="ledger__sub">' + cEsc(r.sub) + '</span>' + (r.extra || "") + '</span></span>' + bars + '</li>';
  }).join("") + '</ul><ul class="ledger__facts">' + facts.map(function (r) {
    return '<li><span class="ledger__n num' + (r.crit ? " ledger__n--crit" : r.n ? "" : " ledger__n--zero") + '">' + cEsc(cNum(r.n || 0, lang)) + '</span><span>' + cEsc(T(r.l)) + '<span class="ledger__sub">' + cEsc(r.sub) + '</span></span></li>';
  }).join("") + '</ul></div>';
}

var ISSUES_SHOWN = 6;
/** A structure rule in plain words ("Orphan note, nothing leads to it"); an unknown code still gets a title. */
function cRuleName(rule, T) {
  var k = "panel.rule." + rule, v = T(k);
  return v === k ? T("panel.rule.other") : v;
}
/** What the owner can do about an issue memglow will not fix alone, by rule. */
function cRuleDo(rule, T) {
  var k = "panel.ruleDo." + rule, v = T(k);
  return v === k ? T("panel.ruleDo.other") : v;
}
/** What names an issue across scans and wordings: its rule, its note, the other note involved. */
function cIssueKey(it) { return (it.rule || "") + "\n" + (it.note || "") + "\n" + (it.target || ""); }
/** The same, as the body of POST /api/maintenance/issue-dismiss (in a data- attribute). */
function cIssueRef(it) {
  var o = { rule: it.rule || "", note: it.note || "", target: it.target || "" };
  if (it.rule === "R4") o.keep = true; // "Keep as is": remembered until the note itself changes
  return JSON.stringify(o);
}
/** The note worth opening: the one that has to change (the part an index line names), else the issue's own note. */
function cIssueOpenId(it) { return (it.rule === "R1" || it.rule === "R6") && it.target ? it.target : it.note || ""; }
/**
 * Why this note is listed, in the reader's language: the server sends { code, params } next to its
 * English `detail`; a code this page has no sentence for (a newer server) or no code at all (an
 * older one) falls back to that English string, never to nothing.
 */
function cIssueDetail(it, T) {
  // R8 (the structure audit) sends its English sentence and no code yet: its four values are read back from it.
  var r8 = it && it.rule === "R8" && !it.code && /^subtheme "([\s\S]+)" \((\d+) notes?\) is also written "([\s\S]+)" \((\d+)\): /.exec(it.detail || "");
  if (r8) return T("panel.r8Spellings", { sub: r8[1], n: Number(r8[2]), main: r8[3], m: Number(r8[4]) });
  if (it && it.code) {
    var k = "panel.detail." + it.code, v = T(k, it.params || {});
    if (v !== k) return v;
  }
  return (it && it.detail) || "";
}
/** The sentence "Copy for your assistant" puts in the clipboard: the note, the problem, what to do. */
function controlIssuePrompt(it, T) {
  T = T || defaultControlT;
  return T("panel.issuePrompt", { note: it.note || "?", title: cRuleName(it.rule, T), rule: it.rule || "?", detail: cIssueDetail(it, T) ? ", " + cIssueDetail(it, T) : "", todo: cRuleDo(it.rule, T) });
}
/**
 * "Needs your eye", two groups that are never mixed: what waits for a decision (a refused key
 * first, then what the structure audit will not fix alone, each with what to do and a request
 * ready to paste to an assistant), then, folded, what memglow fixes by itself on its next pass.
 */
function controlRenderIssues(m, T, lang) {
  T = T || defaultControlT;
  var items = [], auto = [], hidden = [];
  var open = function (it) {
    var id = cIssueOpenId(it);
    return id ? '<a class="btn btn--small" href="/?note=' + cEsc(encodeURIComponent(id)) + '" title="' + cEsc(T("panel.issueOpenTitle", { note: id })) + '">' + cEsc(T("panel.issueOpen")) + '</a>' : "";
  };
  var headOf = function (it, eye) {
    var n = cNote(m, it.note);
    return '<span class="issue__bar" aria-hidden="true"></span><div>' + (eye ? '<p class="issue__eye">' + cEsc(eye) + '</p>' : "") + '<h4>' + cEsc(cRuleName(it.rule, T)) + ' <span class="tag">' + cEsc(it.rule || "?") + '</span></h4><p><b>' + cEsc(n ? n.label : it.note) + '</b>' + (cIssueDetail(it, T) ? " " + cEsc(cIssueDetail(it, T)) : "") + '</p>';
  };
  if (m.auth) {
    items.push('<li class="issue issue--crit"><span class="issue__bar" aria-hidden="true"></span><div><h4>' + cEsc(T("panel.issueAuthTitle", { n: m.paused.length })) + '</h4><p>' +
      cEsc(cSentence(m.auth.message)) + '</p></div><div class="issue__acts"><a class="btn btn--danger-solid" href="#provider">' + cEsc(T("panel.bannerAuthBtn")) + '</a></div></li>');
  }
  m.issues.forEach(function (it) {
    var head = headOf(it, it.fixable ? "" : T("panel.issueReview"));
    if (it.fixable) {
      auto.push('<li class="issue issue--auto">' + head + '</div><div class="issue__acts">' + cChip("", cEsc(T("panel.issueFixable"))) + '</div></li>');
    } else {
      items.push('<li class="issue issue--warn">' + head + '<p class="issue__do"><b>' + cEsc(T("panel.issueDo")) + '</b> ' + cEsc(cRuleDo(it.rule, T)) + '</p></div>' +
        '<div class="issue__acts">' +
        '<button type="button" class="btn btn--small" data-copy="' + cEsc(controlIssuePrompt(it, T)) + '">' + cEsc(T("panel.issueCopy")) + '</button>' + open(it) +
        '<button type="button" class="btn btn--small" data-issue-dismiss="' + cEsc(cIssueRef(it)) + '" title="' + cEsc(T(it.rule === "R4" ? "panel.issueKeepTitle" : "panel.issueDismissTitle")) + '">' + cEsc(T(it.rule === "R4" ? "panel.issueKeep" : "panel.issueDismiss")) + '</button></div></li>');
    }
  });
  (m.dismissed || []).forEach(function (it) {
    hidden.push('<li class="issue issue--auto">' + headOf(it) + '</div><div class="issue__acts">' + open(it) +
      '<button type="button" class="btn btn--small" data-issue-restore="' + cEsc(cIssueRef(it)) + '">' + cEsc(T("panel.issueRestore")) + '</button></div></li>');
  });
  if (m.suggestions) {
    items.push('<li class="issue issue--auto"><span class="issue__bar" aria-hidden="true"></span><div><h4>' + cEsc(T("panel.issueSuggestions", { n: m.suggestions })) + '</h4></div>' +
      '<div class="issue__acts"><a class="btn" href="/">' + cEsc(T("panel.issueSuggestionsLink")) + '</a></div></li>');
  }
  var folded = auto.length ? '<details class="more" data-keep="issues-auto"><summary>' + cEsc(T("panel.issuesAuto", { n: auto.length })) + '</summary><ul class="issues">' + auto.join("") + '</ul></details>' : "";
  if (hidden.length) folded += '<details class="more" data-keep="issues-dismissed"><summary>' + cEsc(T("panel.issuesDismissed", { n: hidden.length })) + '</summary><ul class="issues">' + hidden.join("") + '</ul></details>';
  if (!items.length) return '<p class="empty">' + cIcon("check", 18, 2.4) + '<span>' + cEsc(T("panel.issuesEmpty")) + '</span></p>' + folded;
  var head = items.slice(0, ISSUES_SHOWN), rest = items.slice(ISSUES_SHOWN);
  return '<ul class="issues">' + head.join("") + '</ul>' +
    (rest.length ? '<details class="more" data-keep="issues-more"><summary>' + cEsc(T("panel.issuesMore", { n: rest.length })) + '</summary><ul class="issues">' + rest.join("") + '</ul></details>' : "") + folded;
}

/** One card per worker: state, the error in plain words, its AI, last and next pass, queue, last events. */
function controlRenderWorkers(m, T, lang) {
  T = T || defaultControlT;
  return '<div class="workers">' + m.workers.map(function (w) {
    var state = !w.on ? cChip("off", cEsc(T("panel.statusOff"))) : w.err ? cChip("crit", cEsc(T("panel.statusPaused"))) : w.wait ? cChip("warn", cEsc(T("panel.statusWaiting"))) : cChip("ok", cEsc(T("panel.statusRunning")));
    // Waiting for the AI (usage limit, busy): until when and why. Stuck notes: which, why, and the next try.
    var wait = w.on && !w.err && w.wait
      ? '<p class="wwait"><b>' + cEsc(T("panel.splitWaits", { when: cWhen(w.wait.until, m.now, lang) })) + '</b> ' + cEsc(cCause(w.wait.cause, T)) + ' ' + cEsc(T("panel.splitWaitsKeep")) + '</p>' : "";
    var stuck = w.on && w.stuck && w.stuck.length
      ? '<div class="wstuck"><p><b>' + cEsc(T("panel.stuckTitle", { n: w.stuck.length })) + '</b></p><ul>' + w.stuck.slice(0, 5).map(function (s) {
        var id = s.note.replace(/^.*\//, "").replace(/\.md$/, ""), n = cNote(m, id);
        return '<li><b>' + cEsc(n ? n.label : id) + '</b> ' + cEsc(cCause(s.cause, T) || cSentence(s.message)) + ' <span class="wstuck__next">' +
          cEsc(s.nextTryAt != null && s.nextTryAt > m.now ? T("panel.stuckNext", { when: cWhen(s.nextTryAt, m.now, lang) }) : T("panel.stuckWhenChanged")) + '</span></li>';
      }).join("") + '</ul></div>' : "";
    var err = w.on && w.err
      ? '<p class="werr"><b>' + cEsc(T("panel.workerStopped", { when: w.err.t != null ? cAt(w.err.t, m.now, T, lang) : "" })) + '</b> ' + cEsc(T("panel.workerStoppedRest", { message: cSentence(w.err.message) })) + ' <a href="#provider">' + cEsc(T("panel.bannerAuthBtn")) + '</a></p>' : "";
    var kv = "";
    if (w.on) {
      var ai = w.provider ? cProvLabel(w.provider, T) + (w.model ? ", " + w.model : "") : T("panel.kvAiNone");
      var queue = w.id === "split" ? T("panel.queueSplit", { n: w.pending || 0 }) : w.id === "structure" ? T("panel.queueStructure", { n: w.issues || 0, review: w.needsReview || 0 }) : T("panel.queueArchive", { n: w.keepDays || "?" });
      kv = '<dl class="kv"><dt>' + cEsc(T("panel.kvAi")) + '</dt><dd>' + cEsc(ai) + '</dd>' +
        '<dt>' + cEsc(T("panel.kvLast")) + '</dt><dd>' + cEsc(w.last != null ? cWhen(w.last, m.now, lang) + ", " + controlAgo(m.now - w.last, T) : T("panel.never")) + '</dd>' +
        '<dt>' + cEsc(T("panel.kvNext")) + '</dt><dd>' + cEsc(w.err ? T("panel.nextAfterFix") : w.wait ? cWhen(w.wait.until, m.now, lang) : w.next != null ? cWhen(w.next, m.now, lang) : T("panel.nextUnknown")) + '</dd>' +
        '<dt>' + cEsc(T("panel.kvQueue")) + '</dt><dd>' + cEsc(queue) + '</dd></dl>';
    }
    var shown = w.events.filter(function (e) { return e.cls !== "minor"; }).slice(-3).reverse();
    var evs = w.on ? '<ul class="events">' + (shown.length ? shown.map(function (e) {
      return '<li' + (e.cls === "err" ? ' class="events__err"' : e.cls === "wait" ? ' class="events__wait"' : "") + '><time>' + cEsc(cWhen(e.t, m.now, lang)) + '</time><span>' + cEsc(cEventText(e, T, w.id, m)) + '</span></li>';
    }).join("") : '<li class="events__none">' + cEsc(T("panel.noEvents")) + '</li>') + '</ul>' : "";
    return '<article class="card worker' + (w.on ? "" : " worker--off") + '" data-worker="' + w.id + '"><div class="worker__head"><span class="worker__icon" style="--wc:var(--w-' + w.id + ')">' + cIcon(w.icon, 18, 2) + '</span><h4>' + cEsc(T(w.name)) + '</h4>' + state + '</div>' +
      '<p class="worker__desc">' + cEsc(T(w.desc)) + '</p>' + err + wait + kv + stuck + evs + '</article>';
  }).join("") + '</div>';
}

/** Why the memory server did not answer, in a sentence that says what to change. */
function cReach(code, T) {
  var c = String(code || "");
  if (c === "unreachable") return T("panel.reach.unreachable");
  if (c === "http-401" || c === "http-403") return T("panel.reach.auth");
  if (c === "http-404" || c === "bad-answer") return T("panel.reach.notFound");
  if (c === "bad-url") return T("panel.reach.badUrl");
  return T("panel.reach.other", { error: c || "?" });
}
/** A sentence with MEMGLOW_… names and --flags set as code. Escaped first. */
function cCode(text) {
  return cEsc(text).replace(/(MEMGLOW_[A-Z_]+(?:=1)?|--[a-z][a-z-]+|memglow doctor)/g, "<code>$1</code>");
}
/**
 * "Not set up yet" or "cannot reach": the three steps that turn maintenance on, each marked done
 * or to do from what the page can see, with the exact setting to change. Nothing when all runs.
 */
function controlRenderSteps(m, T) {
  T = T || defaultControlT;
  if (m.kind !== "setup" && m.kind !== "unreachable") return "";
  var connected = !!m.up;
  var steps = [
    { done: connected, t: "panel.step1", x: T("panel.step1Text"), bad: m.kind === "unreachable" ? cReach(m.mm.error, T) : "" },
    { done: connected && m.anyOn, t: "panel.step2", x: T("panel.step2Text"), bad: connected && m.ms && m.ms.readOnly === true ? T("panel.step2ReadOnly") : "" },
    { done: connected && m.anyOn && (m.provState === "ok"), t: "panel.step3", x: T("panel.step3Text"), bad: "" },
  ];
  return '<div class="card steps" id="setup-steps"><div class="card__head"><h3>' + cEsc(T("panel.stepsTitle")) + '</h3><span class="hint">' + cEsc(T("panel.stepsHint")) + '</span></div><ol class="steps__list">' +
    steps.map(function (s, i) {
      return '<li class="step' + (s.done ? " step--done" : "") + '"><span class="step__n" aria-hidden="true">' + (s.done ? cIcon("check", 16, 2.8) : String(i + 1)) + '</span><div><h4>' + cEsc(T(s.t)) + ' ' + cChip(s.done ? "ok" : "", cEsc(T(s.done ? "panel.stepDone" : "panel.stepTodo"))) + '</h4>' +
        (s.bad ? '<p class="step__bad">' + cCode(s.bad) + '</p>' : "") + (s.done ? "" : '<p>' + cCode(s.x) + '</p>') + '</div></li>';
    }).join("") + '</ol><p class="how">' + cCode(T("panel.stepsCheck")) + '</p></div>';
}

/** The week in one sentence and its ledger — only once a worker is on. */
function controlRenderWeek(m, T, lang) {
  T = T || defaultControlT;
  if (!m.up || !m.anyOn) return "";
  return '<section class="block week" id="maintenance" aria-labelledby="mTitle"><p class="label">' + cEsc(T("panel.ledgerTitle")) + '</p>' +
    '<h2 id="mTitle">' + cEsc(m.tidied > 0 ? T("panel.heroTidied", { n: m.tidied }) : T("panel.heroQuiet")) + '</h2>' + controlRenderLedger(m, T, lang) + '</section>';
}
/** The three workers, folded: how many run (in words, with their names), then who worked when
 *  over seven days and a card each. Open by itself when one of them is paused. */
function controlRenderWorkersFold(m, T, lang) {
  T = T || defaultControlT;
  var on = m.workers.filter(function (w) { return w.on; });
  // A worker that waits for its AI is not counted as running: "2 of 3 running · 1 waiting".
  var waiting = on.filter(function (w) { return !w.err && w.wait; }).length;
  var say = !on.length ? T("panel.workersOff") : m.paused.length ? T("panel.workersPaused", { n: m.paused.length, total: on.length })
    : T("panel.workersRunning", { n: on.length - waiting, total: on.length }) + (waiting ? " · " + waiting + " " + T("panel.statusWaiting").toLowerCase() : "");
  var chips = m.workers.map(function (w) { return cChip(!w.on ? "off" : w.err ? "crit" : w.wait ? "warn" : "ok", cDot(w.id) + cEsc(T(w.name))); }).join("");
  var lanes = !m.up || !m.anyOn ? "" : '<div class="card"><div class="card__head"><h3>' + cEsc(T("panel.lanesTitle")) + '</h3><span class="hint">' + cEsc(T("panel.lanesHint")) + '</span></div>' +
    (!m.hasEvents ? '<p class="empty empty--soft">' + cEsc(T("panel.lanesUnavailable")) + '</p>'
      : m.workers.some(function (w) { return w.events.length; }) ? '<div class="chartbox" data-chart="lanes"></div>'
        : '<p class="empty empty--soft">' + cEsc(T("panel.lanesEmpty")) + '</p>') + '</div>';
  return cFold("workers", "wTitle", T("panel.vitalWorkers"), '<b' + (m.paused.length ? ' class="crit"' : "") + '>' + cEsc(say) + '</b><span class="chips">' + chips + '</span>',
    T("panel.maintIntro"), lanes + controlRenderWorkers(m, T, lang), m.kind === "needs");
}
function cRank(rows, T, lang, neutral) {
  var mx = Math.max.apply(null, rows.map(function (r) { return r.v; }).concat([1]));
  return '<ul class="rank' + (neutral ? " rank--neutral" : "") + '">' + rows.map(function (r) {
    return '<li><span class="rank__l">' + cEsc(r.label) + (r.calls != null ? '<span class="rank__sub">' + cEsc(T("panel.rankCalls", { n: r.calls })) + '</span>' : "") + '</span>' +
      '<span class="rank__track"><span class="rank__bar" style="width:' + Math.max(1.5, r.v / mx * 100).toFixed(1) + '%"></span></span><span class="rank__v num">' + cEsc(cCompact(r.v, lang)) + '</span></li>';
  }).join("") + '</ul>';
}
function cLeverName(key, T) {
  var k = "panel.lever." + key, v = T(k);
  return v === k ? key : v;
}

/** Savings: the total, the days, the levers that earn it, and what a session start costs. */
function controlRenderSavings(m, T, lang) {
  T = T || defaultControlT;
  var ct = m.clientTokens || {}, byLever = ct.byLever || {}, byClient = ct.byClient || {}, ss = ct.sessionStart || null;
  var levers = Object.keys(byLever).map(function (k) { return { label: cLeverName(k, T), v: Number(byLever[k].tokens) || 0, calls: Number(byLever[k].calls) || 0 }; }).sort(function (a, b) { return b.v - a.v; });
  var clients = Object.keys(byClient).map(function (k) { return { label: k, v: Number(byClient[k].tokens) || 0, calls: Number(byClient[k].calls) || 0 }; }).sort(function (a, b) { return b.v - a.v; });
  var calls7 = clients.reduce(function (a, r) { return a + r.calls; }, 0);
  var has = m.saved7 > 0 || m.saved30 > 0 || levers.length || clients.length;
  var out = "";
  if (!has) out += '<p class="empty">' + cEsc(T("panel.savingsEmpty")) + '</p>';
  else {
    var sessions = ss && ss.total > 0 ? Math.round(m.saved7 / ss.total) : 0;
    out += '<div class="savehero"><div class="card"><p class="muted">' + cEsc(T("panel.savedWeek")) + '</p><p class="big num">≈ ' + cEsc(cNum(m.saved7, lang)) + '</p><p class="faint small">' + cEsc(T("panel.savedUnit")) + '</p>' +
      '<dl class="equiv"><div><dt>' + cEsc(T("panel.saved30")) + '</dt><dd class="num">≈ ' + cEsc(cNum(m.saved30, lang)) + '</dd></div>' +
      (sessions ? '<div><dt>' + cEsc(T("panel.savedSessions")) + '</dt><dd class="num">' + cEsc(cNum(sessions, lang)) + ' ×</dd></div>' : "") +
      (calls7 ? '<div><dt>' + cEsc(T("panel.savedCalls")) + '</dt><dd class="num">' + cEsc(cNum(calls7, lang)) + '</dd></div>' : "") + '</dl></div>' +
      '<div class="card"><div class="card__head"><h3>' + cEsc(T("panel.perDayTitle")) + '</h3><span class="hint">' + cEsc(T("panel.perDayHint")) + '</span></div><div class="chartbox" data-chart="bars"></div></div></div>';
    if (levers.length || clients.length) {
      out += '<div class="split2 split2--even">' +
        (levers.length ? '<div class="card"><div class="card__head"><h3>' + cEsc(T("panel.byLeverTitle")) + '</h3></div>' + cRank(levers, T, lang, false) + '</div>' : "") +
        (clients.length ? '<div class="card"><div class="card__head"><h3>' + cEsc(T("panel.byClientTitle")) + '</h3></div>' + cRank(clients, T, lang, true) + '</div>' : "") + '</div>';
    }
  }
  // The measured session-start cost: memory_core + tools/list, averaged over what was served.
  out += '<div class="card session"><div class="session__text"><h3>' + cEsc(T("panel.sessionTitle")) + '</h3><p class="muted small">' + cEsc(T("panel.sessionIntro")) + '</p></div>';
  if (ss && ss.total > 0) {
    var pc = Math.round(ss.memoryCoreAvg / ss.total * 100);
    out += '<div class="session__fig"><p class="session__total num">' + cEsc(T("panel.sessionTotal", { n: cNum(ss.total, lang) })) + '</p>' +
      '<div class="stack" aria-hidden="true"><span class="stack__a" style="width:' + pc + '%"></span><span class="stack__b" style="width:' + (100 - pc) + '%"></span></div>' +
      '<ul class="stack__legend"><li><i class="sq sq--a" aria-hidden="true"></i><span>' + cEsc(T("panel.sessionCore")) + '</span><b class="num">≈ ' + cEsc(cNum(ss.memoryCoreAvg, lang)) + '</b><span class="faint">' + cEsc(T("panel.sessionServed", { n: ss.memoryCoreServed || 0 })) + '</span></li>' +
      '<li><i class="sq sq--b" aria-hidden="true"></i><span>' + cEsc(T("panel.sessionTools")) + '</span><b class="num">≈ ' + cEsc(cNum(ss.toolsListAvg, lang)) + '</b><span class="faint">' + cEsc(T("panel.sessionServed", { n: ss.toolsListServed || 0 })) + '</span></li></ul></div>';
  } else out += '<p class="empty empty--soft session__fig">' + cEsc(T("panel.sessionEmpty")) + '</p>';
  var saved = m.saved7 > 0 || m.saved30 > 0;
  return cFold("savings", "sTitle", T("panel.savingsTitle"), saved ? '<b class="num glow">≈ ' + cEsc(cNum(m.saved7, lang)) + '</b><span>' + cEsc(T("panel.vitalSaved")) + '</span>' : '<span>' + cEsc(T("panel.vitalSavedNone")) + '</span>',
    T("panel.savingsIntro"), out + '</div>', false);
}

/** The AI the workers use: key set / key refused / no key / no provider. Never the key itself. */
function controlRenderProvider(m, T, lang) {
  T = T || defaultControlT;
  var st = m.provState, line;
  if (st === "auth") {
    line = '<div class="statusline statusline--crit" role="alert">' + cIcon("alert", 20, 2.4) + '<div class="statusline__t"><b>' + cEsc(T("panel.provAuthTitle", { when: m.auth.t != null ? cAt(m.auth.t, m.now, T, lang) : "" })) + '</b><span>' + cEsc(T("panel.provAuthText", { message: cSentence(m.auth.message) })) + '</span></div></div>';
  } else if (st === "none") {
    line = '<div class="statusline"><div class="statusline__t"><b>' + cEsc(T("panel.provNoneTitle")) + '</b><span>' + cEsc(T("panel.provNoneText")) + '</span></div></div>';
  } else if (st === "nokey") {
    line = '<div class="statusline statusline--warn">' + cIcon("warn", 20, 2) + '<div class="statusline__t"><b>' + cEsc(T("panel.provNoKeyTitle")) + '</b><span>' + cEsc(T("panel.provNoKeyText")) + '</span></div></div>';
  } else {
    line = '<div class="statusline statusline--ok"><span class="pulse" aria-hidden="true"></span><div class="statusline__t"><b>' + cEsc(T(m.prov.id === "claude-code" ? "panel.provOkTitleNoKey" : "panel.provOkTitle")) + '</b><span>' + cEsc(T("panel.provOkText")) + '</span></div></div>';
  }
  var kv = "";
  if (m.prov) {
    var key = m.prov.id === "claude-code" ? T("panel.keyNotNeeded") : st === "auth" ? T("panel.provSubAuth", { time: m.auth.t != null ? cHM(m.auth.t, lang) : "?" }) : m.prov.keySet ? T("panel.keySet") : T("panel.keyNotSet");
    kv = '<dl class="kv kv--wide"><dt>' + cEsc(T("panel.kvProvider")) + '</dt><dd>' + cEsc(cProvLabel(m.prov.id, T)) + '</dd><dt>' + cEsc(T("panel.kvModel")) + '</dt><dd>' + cEsc(m.prov.model || "?") + '</dd>' +
      '<dt>' + cEsc(T("panel.kvKey")) + '</dt><dd' + (st === "auth" ? ' class="crit"' : "") + '>' + cEsc(key) + '</dd>' +
      '<dt>' + cEsc(T("panel.kvUsedBy")) + '</dt><dd>' + m.workers.filter(function (w) { return m.prov.usedBy.indexOf(w.id) >= 0; }).map(function (w) { return cChip(w.err ? "crit" : "", cDot(w.id) + cEsc(T(w.name))); }).join(" ") + '</dd></dl>';
  }
  var a = m.assistant, def = a && a.providers ? a.providers.filter(function (p) { return p.id === a.provider; })[0] : null;
  var assistant = a ? '<div class="card assistant"><div><h3>' + cEsc(T("panel.assistantTitle")) + '</h3><p class="muted small">' +
    cEsc(a.enabled ? T("panel.assistantOn", { provider: def ? def.label : a.provider }) : T("panel.assistantOff")) + '</p></div>' +
    '<a class="btn" href="/#ai-settings">' + cEsc(T("panel.assistantOpen")) + '</a></div>' : "";
  var pv, ps;
  if (st === "auth") { pv = m.prov ? cProvLabel(m.prov.id, T) : T("panel.verdictNeeds"); ps = T("panel.provSubAuth", { time: m.auth.t != null ? cHM(m.auth.t, lang) : "?" }); }
  else if (st === "none") { pv = T("panel.provNone"); ps = T("panel.provSubNone"); }
  else { pv = cProvLabel(m.prov.id, T); ps = T(m.prov.id === "claude-code" ? "panel.provSubNoKeyNeeded" : st === "nokey" ? "panel.provSubNoKey" : "panel.provSubOk", { model: m.prov.model || "?" }); }
  return cFold("provider", "pTitle", T("panel.providerTitle"), '<b' + (st === "auth" ? ' class="crit"' : "") + '>' + cEsc(pv) + '</b><span>' + cEsc(ps) + '</span>', T("panel.providerIntro"),
    '<div class="card provider provider--' + st + '">' + line + kv + '<p class="how">' + cEsc(T("panel.provHow")) + '</p></div>' + assistant, st === "auth" || st === "nokey");
}

/**
 * One lever row: a real switch, saved at once (PUT /api/setup, `proxy`), with where its value
 * comes from: Default, Changed here (with "Reset to default"), From memglow.config.json, or
 * Locked by MEMGLOW_… (disabled: the page can never override an environment variable).
 * `vals` (optional): what the switches hold right now, kept across a redraw.
 */
function controlLeverRow(l, T, vals, saved, lang) {
  T = T || defaultControlT;
  var checked = vals && Object.prototype.hasOwnProperty.call(vals, l.key) ? !!vals[l.key] : !!l.value;
  var help = T("control.lever." + l.key);
  if (help === "control.lever." + l.key) { help = T("panel.leverHelp." + l.key); if (help === "panel.leverHelp." + l.key) help = ""; }
  var badge = l.envLocked ? '<span class="src src--lock">' + cEsc(T("control.locked", { name: l.env || "" })) + '</span>'
    : l.source === "page" ? '<span class="src src--changed">' + cEsc(T("panel.badgeChanged")) + '</span>'
    : l.source === "file" ? '<span class="src">' + cEsc(T("panel.badgeFile")) + '</span>'
    : '<span class="src">' + cEsc(T("panel.badgeDefault")) + '</span>';
  var reset = !l.envLocked && l.source !== "default"
    ? '<button type="button" class="btn btn--quiet btn--tiny" data-reset-lever="' + cEsc(l.key) + '">' + cEsc(T("control.resetToDefault")) + '</button>' : "";
  var gain = saved && saved[l.key] && saved[l.key].tokens > 0 ? '<span class="lever__save num">' + cEsc(T("panel.leverSaved", { n: cCompact(saved[l.key].tokens, lang) })) + '</span>' : "";
  var id = "lv-" + cEsc(l.key);
  return '<li class="lever" data-lever="' + cEsc(l.key) + '"><div class="lever__t"><label for="' + id + '">' + cEsc(cLeverName(l.key, T)) + '</label>' + badge + reset + gain + '</div>' +
    '<span class="switch"><input type="checkbox" id="' + id + '" data-lever="' + cEsc(l.key) + '"' + (checked ? " checked" : "") + (l.envLocked ? " disabled" : "") + '><span aria-hidden="true"></span></span>' +
    '<p>' + cEsc(help) + ' <code>' + cEsc(l.key) + '</code></p></li>';
}

/** The levers: the day-one ones first, the rest folded under "Advanced levers (n)". */
function controlRenderLevers(proxy, T, vals, saved, lang) {
  T = T || defaultControlT;
  var levers = (proxy && proxy.levers) || [], caps = (proxy && proxy.caps) || [];
  var day1 = levers.filter(function (l) { return l.day1; }), rest = levers.filter(function (l) { return !l.day1; });
  var row = function (l) { return controlLeverRow(l, T, vals, saved, lang); };
  var out = '<ul class="levers">' + day1.map(row).join("") + '</ul>';
  if (rest.length) out += '<details class="adv" data-keep="levers-adv"><summary>' + cEsc(T("panel.leversAdvanced", { n: rest.length })) + '</summary><ul class="levers">' + rest.map(row).join("") + '</ul></details>';
  if (caps.length) {
    out += '<details class="adv" data-keep="levers-caps"><summary>' + cEsc(T("panel.capsTitle")) + '</summary><ul class="caps">' + caps.map(function (c) {
      return '<li><code>' + cEsc(c.key) + '</code><b class="num">' + cEsc(c.value) + '</b><span class="src' + (c.envLocked ? " src--lock" : "") + '">' + cEsc(controlSourceText(c, T)) + '</span></li>';
    }).join("") + '</ul></details>';
  }
  return out;
}

/**
 * What the lever switches hold right now → { key: boolean } (disabled/locked ones excluded).
 * With `effectiveByKey` ({ key: current effective boolean }), only the keys whose switch DIFFERS
 * from that value are included: saving must never pin every lever as "changed here" just because
 * the page renders all of them. Without it, every enabled switch is included.
 */
function controlCollectProxy(inputs, effectiveByKey) {
  var out = {};
  Array.prototype.forEach.call(inputs || [], function (el) {
    var k = el.getAttribute("data-lever");
    if (!k || el.disabled) return;
    var v = !!el.checked;
    if (effectiveByKey && Object.prototype.hasOwnProperty.call(effectiveByKey, k) && effectiveByKey[k] === v) return;
    out[k] = v;
  });
  return out;
}

// The "tuning" fields of the schedule card, [key, i18n label key, min, max].
var MAINT_TUNING_FIELDS = [
  // Capped at 168 h (one week): above 2^31-1 ms Node clamps a timer to 1 ms (lib/setup.js TUNING).
  ["maintenanceEveryHours", "control.maintEveryHoursLabel", 0, 168],
  ["archiveAfterDays", "control.archiveAfterDaysLabel", 7, 3650],
  ["indexTrimMaxChars", "control.indexTrimMaxCharsLabel", 30, 1000],
  ["indexWarningTokens", "control.indexWarningTokensLabel", 100, 1000000],
  ["sessionsPerDay", "control.sessionsPerDayLabel", 1, 1000],
];

/** The schedule card: five numbers (PUT /api/setup, `tuning`) and "Run now" (POST /api/maintenance/run). */
function controlRenderSchedule(tuning, T, vals) {
  T = T || defaultControlT;
  tuning = tuning || {};
  var locked = tuning.locked || {};
  return '<form id="mg-control-maint-form" class="fields">' + MAINT_TUNING_FIELDS.map(function (f) {
    var key = f[0], v = vals && Object.prototype.hasOwnProperty.call(vals, key) ? vals[key] : tuning[key], lock = locked[key];
    return '<label class="field"><span>' + cEsc(T(f[1])) + (lock ? ' <span class="src src--lock">' + cEsc(T("control.locked", { name: lock })) + '</span>' : "") + '</span>' +
      '<input type="number" data-maint="' + cEsc(key) + '" min="' + f[2] + '" max="' + f[3] + '" step="1" inputmode="numeric" value="' + cEsc(v == null ? "" : v) + '"' + (lock ? " disabled" : "") + '></label>';
  }).join("") +
    '<div class="btns"><button type="submit" class="btn btn--primary">' + cEsc(T("aiset.save")) + '</button><button type="button" class="btn" id="mg-control-run-now">' + cEsc(T("control.runNow")) + '</button></div>' +
    '<p class="status" id="mg-control-maint-status" role="status"></p></form>';
}

/** What the schedule inputs hold right now → { key: number } (disabled/locked excluded). */
function controlCollectMaintTuning(inputs) {
  var out = {};
  Array.prototype.forEach.call(inputs || [], function (el) {
    var k = el.getAttribute("data-maint");
    if (!k || el.disabled) return;
    var raw = String(el.value == null ? "" : el.value).trim();
    if (raw !== "") out[k] = Number(raw);
  });
  return out;
}

/** The memory server's own /healthz in one line, never a secret; the fsync mode as a badge. */
function controlRenderMemoryServer(ms, T) {
  T = T || defaultControlT;
  if (!ms || !ms.configured) return '<p class="line">' + cEsc(T("control.memoryServerOff")) + '</p>';
  if (!ms.ok) return '<p class="line line--bad">' + cEsc(T("control.memoryServerError", { error: ms.error || "?" })) + '</p>';
  var mode = T(ms.readOnly === false ? "control.memoryServerReadWrite" : "control.memoryServerReadOnly");
  var tok = T(ms.tokenRequired ? "control.memoryServerTokenYes" : "control.memoryServerTokenNo");
  var fsb = ms.fsyncMode === "sync" || ms.fsyncMode === "deferred" || ms.fsyncMode === "none"
    ? ' <span class="src" data-fsync-mode="' + cEsc(ms.fsyncMode) + '">' + cEsc(T("control.memoryServerFsync", { mode: ms.fsyncMode })) + '</span>' : "";
  return '<p class="line">' + cEsc(T("control.memoryServerOk", { mode: mode, notes: ms.notes != null ? ms.notes : "?", version: ms.version || "?" })) + ' · ' + cEsc(tok) + fsb + "</p>";
}

/** Danger zone: two real, irreversible-enough actions, each confirmed in its own row. */
function controlRenderDanger(m, T) {
  T = T || defaultControlT;
  var changed = ((m.proxy && m.proxy.levers) || []).filter(function (l) { return !l.envLocked && l.source === "page"; });
  var keys = ((m.assistant && m.assistant.providers) || []).filter(function (p) { return p.key === "set" && p.keySource === "page"; });
  var row = function (id, title, text, btn, confirm, extra, disabled) {
    return '<div class="drow"><div><b>' + cEsc(title) + '</b><p>' + cEsc(text) + '</p></div>' +
      '<button type="button" class="btn btn--danger" data-dz="' + id + '"' + (disabled ? " disabled" : "") + '>' + cEsc(btn) + '</button>' +
      '<div class="confirm" data-confirm="' + id + '" hidden><span>' + cEsc(confirm) + '</span><button type="button" class="btn" data-dz-cancel="' + id + '">' + cEsc(T("panel.cancel")) + '</button>' +
      '<button type="button" class="btn btn--danger-solid" data-dz-ok="' + id + '"' + (extra || "") + '>' + cEsc(btn) + '</button></div>' +
      '<p class="status" role="status" data-dz-status="' + id + '"></p></div>';
  };
  var out = '<div class="danger"><h3>' + cEsc(T("panel.dangerTitle")) + '</h3>' +
    row("levers", T("panel.dangerResetTitle"), changed.length ? T("panel.dangerResetText", { n: changed.length }) : T("panel.dangerResetNone"), T("panel.dangerResetBtn"), T("panel.dangerResetConfirm", { n: changed.length }), "", !changed.length);
  if (keys.length) keys.forEach(function (p) {
    out += row("key-" + p.id, T("panel.dangerKeyTitle"), T("panel.dangerKeyText", { provider: p.label }), T("panel.dangerKeyBtn"), T("panel.dangerKeyConfirm", { provider: p.label }), ' data-provider="' + cEsc(p.id) + '"', false);
  });
  else out += row("key", T("panel.dangerKeyTitle"), T("panel.dangerKeyNone"), T("panel.dangerKeyBtn"), "", "", true);
  return out + '</div>';
}

function controlRenderSettings(m, T, lang, vals) {
  T = T || defaultControlT;
  vals = vals || {};
  var saved = (m.clientTokens && m.clientTokens.byLever) || {};
  var seen = m.proxySeen ? T("control.proxySeen", { ago: controlAgo(m.now - m.proxySeen.t, T), ms: m.proxySeen.durationMs != null ? m.proxySeen.durationMs : "?" }) : T("control.proxyNeverSeen");
  var changed = ((m.proxy && m.proxy.levers) || []).filter(function (l) { return !l.envLocked && l.source === "page"; }).length;
  return cFold("settings", "setTitle", T("panel.settingsTitle"), '<span>' + cEsc(changed ? T("panel.foldChanged", { n: changed }) : T("panel.dangerResetNone")) + '</span>', T("panel.settingsIntro"),
    '<div class="setgrid"><div class="card"><p class="restart" id="mg-control-restart" role="status"' + (vals.restart ? "" : " hidden") + '>' + cEsc(T("control.restartNotice")) + '</p>' +
    '<div class="card__head"><h3>' + cEsc(T("panel.leversTitle")) + '</h3><p class="status" id="mg-control-proxy-status" role="status"></p></div>' +
    '<form id="mg-control-proxy-form">' + controlRenderLevers(m.proxy, T, vals.proxy, saved, lang) + '</form></div>' +
    '<div class="setcol"><div class="card"><div class="card__head"><h3>' + cEsc(T("panel.scheduleTitle")) + '</h3></div>' + controlRenderSchedule(m.setup.tuning, T, vals.maint) + '</div>' +
    '<div class="card"><div class="card__head"><h3>' + cEsc(T("panel.serverTitle")) + '</h3></div>' + controlRenderMemoryServer(m.ms, T) + '<p class="line">' + cEsc(seen) + '</p></div>' +
    controlRenderDanger(m, T) + '</div></div>', !!vals.restart);
}

/** The whole page body from { setup, maintenance, cost, events, notes, themes }. `vals`
 * (optional): { proxy, maint, restart } — what the forms hold right now, kept across a redraw.
 * In order: the night in one sentence over its sky; the timeline, then the week, beside what
 * needs a decision; then, folded, the workers, the savings, the AI provider and the settings. */
function controlRender(data, T, vals, now, lang) {
  T = T || defaultControlT;
  var m = controlModel(data, now), story = controlStory(m), live = m.kind === "ok" || m.kind === "needs";
  var eye = m.up
    ? '<section class="eye" id="issues" aria-labelledby="iTitle"><div class="col__head"><h2 class="label" id="iTitle">' + cEsc(T("panel.issuesTitle")) +
      (m.waiting ? ' <span class="count">' + cEsc(cNum(m.waiting, lang)) + '</span>' : "") + '</h2><span class="hint">' + cEsc(T("panel.issuesHint")) + '</span></div>' + controlRenderIssues(m, T, lang) + '</section>'
    : "";
  var told = live
    ? '<section class="told" aria-labelledby="stTitle"><div class="col__head"><h2 class="label" id="stTitle">' + cEsc(T("panel.storyTitle")) + '</h2></div>' + controlRenderStory(m, T, lang, story) + '</section>'
    : controlRenderSteps(m, T);
  told = '<div class="cols__main">' + told + controlRenderWeek(m, T, lang) + '</div>';
  return '<section class="lead lead--' + m.kind + '" id="overview" aria-labelledby="heroTitle">' + controlRenderHead(m, T, lang, story) + (live ? controlRenderSky(m, T, lang, story) : "") + '</section>' +
    '<div class="cols' + (eye ? "" : " cols--one") + '">' + told + eye + '</div>' +
    controlRenderWorkersFold(m, T, lang) + controlRenderSavings(m, T, lang) + controlRenderProvider(m, T, lang) + controlRenderSettings(m, T, lang, vals) +
    '<p class="foot">' + cEsc(T("panel.foot")) + '</p>';
}

/** The pill in the top bar: is a memory server connected, and how. Never a secret. */
function controlServerPill(ms, T, lang) {
  T = T || defaultControlT;
  if (!ms || !ms.configured) return '<span class="pulse pulse--off" aria-hidden="true"></span><span>' + cEsc(T("panel.serverNone")) + '</span>';
  if (!ms.ok) return '<span class="pulse pulse--bad" aria-hidden="true"></span><span>' + cEsc(T("panel.serverOffline")) + '</span>';
  var mode = T(ms.readOnly === false ? "control.memoryServerReadWrite" : "control.memoryServerReadOnly");
  return '<span class="pulse" aria-hidden="true"></span><span>' + cEsc(T("panel.serverOnline")) + '</span><span class="server__more">' +
    cEsc(T("panel.serverMore", { mode: mode, version: ms.version || "?", notes: ms.notes != null ? cNum(ms.notes, lang) : "?" })) + '</span>';
}

/** Coming back to the panel — the phone unlocked, the browser brought to the front, "back" from the
    viewer (the page is taken out of the back/forward cache as it was left): is a quiet reload due?
    The minute timer skips a hidden page, so what is on screen can be as old as the absence. Not
    while a field is being typed in, and not twice in a row (visibilitychange and pageshow both
    fire). o = { hidden, busy, now, lastLoad, minGapMs } → boolean. */
function controlRefreshOnReturn(o) {
  if (!o || o.hidden || o.busy) return false;
  return !(o.lastLoad > 0) || o.now - o.lastLoad >= (o.minGapMs || 5000);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    controlRefreshOnReturn: controlRefreshOnReturn,
    cEsc: cEsc, EN_CONTROL: EN_CONTROL, resolveTextControl: resolveTextControl, defaultControlT: defaultControlT,
    controlAgo: controlAgo, controlSourceText: controlSourceText, controlEventClass: controlEventClass, controlModel: controlModel,
    controlLanesSvg: controlLanesSvg, controlLaneGutter: controlLaneGutter, controlSparkSvg: controlSparkSvg, controlMiniBars: controlMiniBars, controlBarsSvg: controlBarsSvg,
    controlStory: controlStory, controlStorySentence: controlStorySentence, controlRenderStory: controlRenderStory, controlRenderSky: controlRenderSky, controlSkyGradient: controlSkyGradient, controlRenderHead: controlRenderHead, cDid: cDid, cNotesIndex: cNotesIndex,
    controlRenderWeek: controlRenderWeek, controlRenderWorkersFold: controlRenderWorkersFold,
    controlRenderLedger: controlRenderLedger, controlRenderIssues: controlRenderIssues, cIssueDetail: cIssueDetail, cIssueKey: cIssueKey, cIssueOpenId: cIssueOpenId, controlIssuePrompt: controlIssuePrompt, controlRenderSteps: controlRenderSteps, controlRenderWorkers: controlRenderWorkers,
    controlRenderSavings: controlRenderSavings, controlRenderProvider: controlRenderProvider,
    controlLeverRow: controlLeverRow, controlRenderLevers: controlRenderLevers, controlCollectProxy: controlCollectProxy,
    controlRenderSchedule: controlRenderSchedule, controlCollectMaintTuning: controlCollectMaintTuning,
    controlRenderMemoryServer: controlRenderMemoryServer, controlRenderDanger: controlRenderDanger, controlRenderSettings: controlRenderSettings,
    controlRender: controlRender, controlServerPill: controlServerPill,
  };
}

/* ============================== the page ============================== */
(function () {
  "use strict";
  if (typeof document === "undefined") return;
  var body = document.getElementById("ns-body");
  if (!body) return;
  var T = defaultControlT;
  var top = { server: document.getElementById("ns-server"), lang: document.getElementById("ns-lang"), theme: document.getElementById("ns-theme") };
  var errBox = document.getElementById("ns-error"), errMsg = document.getElementById("ns-error-msg"), errBtn = document.getElementById("ns-error-btn");
  var tip = document.getElementById("ns-tip");
  var live = document.getElementById("ns-live") || document.createElement("div");
  var last = null;      // { setup, maintenance, cost, events, notes, themes }
  var known = null;     // { notes, themes }: the viewer's titles and theme colours, fetched once
  var drawn = false;    // the first drawing arrives with a movement; a refresh never moves
  var model = null;
  var typed = {};       // { proxy, maint, restart }
  var REFRESH_MS = 60000, lastLoad = 0;
  var copiedUntil = 0;

  function get(url) {
    return fetch(url, { credentials: "same-origin" }).then(function (r) {
      if (!r.ok) { var e = new Error(String(r.status)); e.mgStatus = r.status; throw e; }
      return r.json();
    });
  }
  function send(method, url, payload) {
    return fetch(url, {
      method: method, credentials: "same-origin",
      headers: payload === undefined ? { "X-Memglow": "1" } : { "Content-Type": "application/json", "X-Memglow": "1" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(String(r.status)); e.mgStatus = r.status; e.body = j; throw e; }
        return j;
      });
    });
  }
  function showError(err, retry) {
    var auth = err && (err.mgStatus === 401 || err.mgStatus === 403);
    errMsg.textContent = T(auth ? "error.unauthorized" : err && err.mgStatus ? "error.serverError" : "error.connectionLost");
    errBtn.textContent = T(auth || !retry ? "common.reload" : "common.retry");
    errBtn.onclick = auth || !retry ? function () { window.location.reload(); } : retry;
    errBox.hidden = false;
  }
  function sayAt(el, text, bad) {
    if (typeof el === "string") el = document.getElementById(el);
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("status--bad", !!bad);
  }
  function failText(err) {
    return T("setup.notSaved", { error: (err && err.body && err.body.error) || (err && err.mgStatus ? "HTTP " + err.mgStatus : T("error.connectionLost")) });
  }

  /* ---- drawing ---- */
  function drawCharts() {
    if (!model) return;
    var lang = controlLang();
    var each = function (name, fn) {
      Array.prototype.forEach.call(body.querySelectorAll('[data-chart="' + name + '"]'), function (el) {
        var w = el.clientWidth;
        if (w > 0) el.innerHTML = fn(w, el);
      });
    };
    // The widest worker name as this browser draws it (the chart's own font, 12.5 px): the lanes
    // start after it. 0 when it cannot be measured: the chart then estimates from the characters.
    var labelWidth = function (el, list) {
      try {
        var c = document.createElement("canvas").getContext("2d");
        c.font = "12.5px " + (getComputedStyle(el).fontFamily || "sans-serif");
        return list.reduce(function (m, r) { return Math.max(m, c.measureText(T(r.name)).width); }, 0);
      } catch (e) { return 0; }
    };
    var rows = model.workers.filter(function (w) { return w.on; });
    each("lanes", function (w, el) { return controlLanesSvg({ from: model.now - 7 * 86400000, to: model.now, w: w, workers: rows, labelPx: labelWidth(el, rows), T: T, lang: lang, aria: T("panel.lanesAria"), model: model }); });
    each("bars", function (w) { return controlBarsSvg(model.byDay, w, T, lang); });
  }
  function render() {
    var open = {}, seen = {}, had = 0;
    Array.prototype.forEach.call(body.querySelectorAll("details[data-keep]"), function (d) { open[d.getAttribute("data-keep")] = d.open; });
    Array.prototype.forEach.call(body.querySelectorAll("[data-ev]"), function (r) { seen[r.getAttribute("data-ev")] = true; had++; });
    // A redraw replaces every node: keyboard focus is put back on the same control afterwards,
    // or a quiet refresh would throw a keyboard user back to the top of the page every minute.
    var FOCUSABLE = "a[href], button, summary, input, select, textarea, [tabindex]";
    var act = document.activeElement, at = -1, tag = "";
    if (act && act !== body && body.contains(act)) { at = Array.prototype.indexOf.call(body.querySelectorAll(FOCUSABLE), act); tag = act.tagName; }
    model = controlModel(last);
    body.innerHTML = controlRender(last, T, typed, model.now, controlLang());
    // What was opened or closed by hand stays so; a line of the story that was not there a minute
    // ago is lit once; the first drawing rises into place (CSS, .is-fresh), a refresh does not move.
    Array.prototype.forEach.call(body.querySelectorAll("details[data-keep]"), function (d) { var k = d.getAttribute("data-keep"); if (Object.prototype.hasOwnProperty.call(open, k)) d.open = open[k]; });
    if (had) Array.prototype.forEach.call(body.querySelectorAll("[data-ev]"), function (r) { if (!seen[r.getAttribute("data-ev")]) r.classList.add("ev--new"); });
    if (!drawn) { drawn = true; body.classList.add("is-fresh"); setTimeout(function () { body.classList.remove("is-fresh"); }, 1600); }
    else body.classList.remove("is-fresh");
    top.server.innerHTML = controlServerPill(model.ms, T, controlLang());
    document.title = (model.waiting ? "(" + model.waiting + ") " : "") + (document.documentElement.getAttribute("data-title") || "memglow") + " · " + T("panel.nightShift");
    document.documentElement.setAttribute("data-state", model.kind);
    drawCharts();
    if (at >= 0) {
      var again = body.querySelectorAll(FOCUSABLE)[at];
      if (again && again.tagName === tag) { try { again.focus({ preventScroll: true }); } catch (e) { again.focus(); } }
    }
    hideTip();
  }
  function load(quiet, wait) {
    return Promise.all([get("/api/setup"), get("/api/maintenance"), get("/api/cost"), get("/api/maintenance/events").catch(function () { return null; }), wait]).then(function (r) {
      last = { setup: r[0], maintenance: r[1], cost: r[2], events: r[3], notes: known && known.notes, themes: known && known.themes };
      lastLoad = Date.now();
      errBox.hidden = true;
      render();
    }).catch(function (e) { if (!quiet || !last) showError(e, function () { load(false); }); });
  }
  /** The viewer's own knowledge of the notes: their titles and their themes' colours, so the story
      names a note as the memory page does. Asked once; without it the slugs are shown. */
  function learnNotes() {
    // /api/titles (0.7.8): id, label, theme — a tenth of the graph. An older server has only the graph.
    return Promise.all([get("/api/titles").catch(function () { return get("/api/graph"); }), get("/api/zones").catch(function () { return null; })]).then(function (r) {
      known = { notes: (r[0] && (r[0].notes || r[0].nodes)) || [], themes: (r[1] && r[1].themes) || [] };
    }).catch(function () { known = null; });
  }
  /** A link inside the page: what it points to may sit in a folded part; unfold down to it. */
  function reveal(id) {
    var el = id ? document.getElementById(id) : null;
    if (!el) return null;
    var own = el.classList.contains("fold") ? el.querySelector("details") : null;
    if (own && !own.open) own.open = true;
    for (var p = el.parentElement; p && p !== body; p = p.parentElement) if (p.tagName === "DETAILS" && !p.open) p.open = true;
    drawCharts();
    return el;
  }
  /** A redraw would throw away a field being typed in or an open confirmation: wait for the next tick. */
  function busy() {
    var a = document.activeElement;
    if (a && body.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== "checkbox") return true;
    if (Date.now() < copiedUntil) return true; // "Copied" stays readable
    return !!body.querySelector(".confirm:not([hidden])");
  }

  /* ---- tooltip (charts): text only, follows the pointer or sits on the focused mark ---- */
  function showTip(x, y, el) {
    tip.textContent = "";
    var b = document.createElement("b"); b.textContent = el.getAttribute("data-tip-t") || "";
    var s = document.createElement("span"); s.textContent = el.getAttribute("data-tip-b") || "";
    tip.appendChild(b); tip.appendChild(s);
    tip.hidden = false;
    var r = tip.getBoundingClientRect(), px = x + 14, py = y + 14;
    if (px + r.width > window.innerWidth - 8) px = Math.max(8, x - r.width - 14);
    if (py + r.height > window.innerHeight - 8) py = Math.max(8, y - r.height - 14);
    tip.style.left = px + "px"; tip.style.top = py + "px";
  }
  function hideTip() { tip.hidden = true; }
  var tipTarget = function (e) { return e.target && e.target.closest ? e.target.closest("[data-tip-t]") : null; };
  body.addEventListener("pointermove", function (e) { var n = tipTarget(e); if (n) showTip(e.clientX, e.clientY, n); else hideTip(); });
  body.addEventListener("pointerleave", hideTip);
  body.addEventListener("focusin", function (e) { var n = tipTarget(e); if (n) { var r = n.getBoundingClientRect(); showTip(r.right, r.top, n); } });
  body.addEventListener("focusout", hideTip);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") hideTip(); });

  /* ---- levers: a switch saves at once ---- */
  function saveProxy(diff) {
    sayAt("mg-control-proxy-status", T("setup.saving"), false);
    return send("PUT", "/api/setup", { proxy: diff }).then(function (j) {
      last.setup = j; typed.proxy = null; typed.restart = true;
      render();
      sayAt("mg-control-proxy-status", T("setup.saved"), false);
    }).catch(function (err) { typed.proxy = null; render(); sayAt("mg-control-proxy-status", failText(err), true); });
  }
  body.addEventListener("change", function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute("data-lever")) { var d = {}; d[t.getAttribute("data-lever")] = !!t.checked; saveProxy(d); }
    else if (t.getAttribute("data-maint")) typed.maint = controlCollectMaintTuning(body.querySelectorAll("input[data-maint]"));
  });
  body.addEventListener("submit", function (e) {
    e.preventDefault();
    var maint = e.target && e.target.closest ? e.target.closest("#mg-control-maint-form") : null;
    if (!maint) return;
    typed.maint = controlCollectMaintTuning(maint.querySelectorAll("input[data-maint]"));
    sayAt("mg-control-maint-status", T("setup.saving"), false);
    send("PUT", "/api/setup", { tuning: typed.maint }).then(function (j) {
      last.setup = j; typed.maint = null;
      render();
      sayAt("mg-control-maint-status", T("setup.saved"), false);
    }).catch(function (err) { sayAt("mg-control-maint-status", failText(err), true); });
  });
  /** Clipboard: the async API on a secure origin, a hidden field elsewhere (plain http on a LAN). The button says what happened. */
  function copyText(text, btn) {
    var label = btn.getAttribute("data-label") || btn.textContent;
    btn.setAttribute("data-label", label);
    var done = function (ok) {
      btn.textContent = T(ok ? "panel.issueCopied" : "panel.issueCopyFailed");
      btn.classList.toggle("is-done", !!ok);
      copiedUntil = Date.now() + 2300;
      live.textContent = btn.textContent;
      clearTimeout(btn._t);
      btn._t = setTimeout(function () { btn.textContent = label; btn.classList.remove("is-done"); }, 2200);
    };
    var legacy = function () {
      var ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      document.body.removeChild(ta); btn.focus(); done(ok);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, legacy);
    else legacy();
  }
  body.addEventListener("click", function (e) {
    // A bar of the sky leads to its line of the story, lit once.
    var jump = e.target && e.target.closest ? e.target.closest("[data-jump]") : null;
    if (jump) {
      var row = reveal(jump.getAttribute("data-jump"));
      if (row) { row.classList.remove("ev--new"); void row.offsetWidth; row.classList.add("ev--new"); row.scrollIntoView({ block: "center", behavior: window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }
      return;
    }
    var b = e.target && e.target.closest ? e.target.closest("button, a[href^='#']") : null;
    if (!b) return;
    if (b.tagName === "A") {
      // In-page links: the target is unfolded first; the sticky bar would hide its heading without scroll-margin (CSS).
      reveal(b.getAttribute("href").slice(1));
      return;
    }
    var copy = b.getAttribute("data-copy");
    if (copy != null) { copyText(copy, b); return; }
    // "Dismiss" / "Bring back": the viewer remembers it (never the browser), then the list redraws.
    var off = b.getAttribute("data-issue-dismiss"), back = b.getAttribute("data-issue-restore");
    if (off != null || back != null) {
      var ref; try { ref = JSON.parse(off != null ? off : back); } catch (e2) { return; }
      ref.dismissed = off != null;
      if (back != null) delete ref.keep;
      b.disabled = true;
      var card = b.closest(".issue");
      if (card) card.classList.add("is-leaving");
      send("POST", "/api/maintenance/issue-dismiss", ref).then(function (j) {
        if (last && last.setup && last.setup.control) last.setup.control.issuesDismissed = j.dismissed || [];
        render();
      }).catch(function (err) { b.disabled = false; if (card) card.classList.remove("is-leaving"); b.textContent = failText(err); });
      return;
    }
    var key = b.getAttribute("data-reset-lever");
    if (key) { var d = {}; d[key] = null; saveProxy(d); return; }
    if (b.id === "mg-control-run-now") {
      typed.maint = controlCollectMaintTuning(body.querySelectorAll("input[data-maint]"));
      sayAt("mg-control-maint-status", T("setup.saving"), false);
      send("POST", "/api/maintenance/run").then(function (j) {
        last.maintenance = j;
        render();
        sayAt("mg-control-maint-status", T("control.ranNow", { n: (j.items || []).length }), false);
      }).catch(function (err) { sayAt("mg-control-maint-status", failText(err), true); });
      return;
    }
    // Danger zone: the confirmation opens inside the row, never a browser dialog.
    var dz = b.getAttribute("data-dz"), cancel = b.getAttribute("data-dz-cancel"), ok = b.getAttribute("data-dz-ok");
    var q = function (sel) { return body.querySelector(sel); };
    if (dz) { var c = q('[data-confirm="' + dz + '"]'); c.hidden = false; b.hidden = true; q('[data-dz-cancel="' + dz + '"]').focus(); return; }
    if (cancel) { q('[data-confirm="' + cancel + '"]').hidden = true; var o = q('[data-dz="' + cancel + '"]'); o.hidden = false; o.focus(); return; }
    if (ok) {
      var st = q('[data-dz-status="' + ok + '"]');
      sayAt(st, T("setup.saving"), false);
      var done = function () { render(); sayAt(q('[data-dz-status="' + ok + '"]') || q('[data-dz-status="key"]'), T("panel.done"), false); };
      var fail = function (err) { q('[data-confirm="' + ok + '"]').hidden = true; q('[data-dz="' + ok + '"]').hidden = false; sayAt(st, failText(err), true); };
      if (ok === "levers") {
        var reset = {};
        ((model.proxy && model.proxy.levers) || []).forEach(function (l) { if (!l.envLocked && l.source === "page") reset[l.key] = null; });
        send("PUT", "/api/setup", { proxy: reset }).then(function (j) { last.setup = j; typed.proxy = null; typed.restart = true; done(); }).catch(fail);
      } else {
        var pid = b.getAttribute("data-provider");
        send("POST", "/api/setup/secret", { provider: pid, remove: true }).then(function () { return get("/api/setup"); }).then(function (j) { last.setup = j; done(); }).catch(fail);
      }
    }
  });

  /* ---- top bar: language, theme, current section ---- */
  if (top.lang) {
    top.lang.addEventListener("change", function () { if (window.MemglowI18n) window.MemglowI18n.setLanguage(top.lang.value); });
  }
  // Light or dark: one button, the same saved choice as the memory page ("memglow.panel.theme").
  // Without a choice the system decides (the stylesheets' media query); the first press picks the other one.
  function themeNow() {
    var v = document.documentElement.getAttribute("data-theme");
    if (v === "light" || v === "dark") return v;
    try { return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; } catch (e) { return "light"; }
  }
  if (top.theme) {
    top.theme.setAttribute("aria-pressed", themeNow() === "dark" ? "true" : "false");
    top.theme.addEventListener("click", function () {
      var v = themeNow() === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", v);
      top.theme.setAttribute("aria-pressed", v === "dark" ? "true" : "false");
      try { localStorage.setItem("memglow.panel.theme", v); } catch (e) { /* lost on reload only */ }
    });
  }
  document.addEventListener("memglow:language", function () {
    if (top.lang && window.MemglowI18n) top.lang.value = window.MemglowI18n.lang();
    if (last) { typed.maint = controlCollectMaintTuning(body.querySelectorAll("input[data-maint]")); render(); }
  });
  window.addEventListener("scroll", hideTip, { passive: true });
  // A chart inside a folded part has no width until it is opened: drawn then.
  body.addEventListener("toggle", function (e) { if (e.target && e.target.open) drawCharts(); }, true);
  var rt = null;
  window.addEventListener("resize", function () { clearTimeout(rt); rt = setTimeout(drawCharts, 120); });

  // Back on the page (see controlRefreshOnReturn): fresh figures at once, not at the next minute.
  function onReturn() {
    if (last && controlRefreshOnReturn({ hidden: document.hidden, busy: busy(), now: Date.now(), lastLoad: lastLoad })) { lastLoad = Date.now(); load(true); }
  }
  document.addEventListener("visibilitychange", onReturn);
  window.addEventListener("pageshow", function (e) { if (e.persisted) onReturn(); });

  var start = function () {
    // The titles are asked for at the same time; the first drawing waits for them a moment, not more.
    var notes = learnNotes();
    load(false, Promise.race([notes, new Promise(function (ok) { setTimeout(ok, 700); })])).then(function () {
      notes.then(function () { if (last && known && last.notes !== known.notes) { last.notes = known.notes; last.themes = known.themes; render(); } });
      if (location.hash) { var el = reveal(location.hash.slice(1)); if (el) el.scrollIntoView(); }
      // The viewer answers at once with what it knows; the memory server's own status is fetched
      // behind it. One early second look, then a quiet refresh every minute.
      setTimeout(function () { if (!busy()) load(true); }, 1500);
      setInterval(function () { if (!document.hidden && !busy()) load(true); }, REFRESH_MS);
    });
  };
  if (window.MemglowI18n && window.MemglowI18n.ready) window.MemglowI18n.ready(start); else start();
})();
