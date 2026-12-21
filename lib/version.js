"use strict";
/**
 * The ONE place the running version comes from: package.json's "version". Nothing else is read
 * (not the CHANGELOG heading, not a build label): a CHANGELOG that lags or leads the release can
 * never make the server report "0.7.10 (build 0.7.9)". Every surface that names the version
 * (MCP serverInfo, the memory server's initialize/--help/log, the eval header, the installer
 * manifest) requires this module.
 */
let VERSION = "0.0.0";
try { const v = require("../package.json").version; if (typeof v === "string" && /^\d+\.\d+\.\d+/.test(v)) VERSION = v; } catch { /* keep the default */ }
module.exports = { VERSION };
