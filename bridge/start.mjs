// The MCP bridge to Synapse HUD (ARC-0008, IMP-0013): runs @utcp/mcp-bridge 1.1.0, installed in this folder only
// (npm ci --prefix bridge), on bridge/hud.utcp.json unless UTCP_CONFIG_FILE names another.
//
// The token comes from SYNAPSE_HUD_TOKEN and is handed to the bridge under the name the manual "hud" looks it up by
// (hud_SYNAPSE_HUD_TOKEN: UTCP prefixes each variable with its manual's name); it is never written anywhere. The
// agent's identity, for answer-back: the variables SYNAPSE_HUD_IDENTITY_ENV lists (the provider records' names, put
// there by scripts/hud_bridge.py) that are set, and this process's working folder (the agent's repo), as base64url JSON
// in hud_SYNAPSE_HUD_IDENTITY, which the config sends to the HUD as X-Synapse-Identity. The bridge's own console.log
// lines go to stderr, so stdout carries only MCP.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const MANUAL = "hud";
const NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

if (!process.env.UTCP_CONFIG_FILE) {
  process.env.UTCP_CONFIG_FILE = path.join(here, "hud.utcp.json");
}
if (process.env.SYNAPSE_HUD_TOKEN) {
  process.env[`${MANUAL}_SYNAPSE_HUD_TOKEN`] = process.env.SYNAPSE_HUD_TOKEN;
}
const env = {};
for (const name of (process.env.SYNAPSE_HUD_IDENTITY_ENV || "").split(",")) {
  if (NAME.test(name) && !name.startsWith("SYNAPSE_HUD_") && process.env[name]) {
    env[name] = process.env[name];
  }
}
process.env[`${MANUAL}_SYNAPSE_HUD_IDENTITY`] = Buffer.from(
  JSON.stringify({ env, repo: process.cwd() }),
).toString("base64url");

console.log = (...args) => console.error(...args);
console.info = console.log;
await import(pathToFileURL(path.join(here, "node_modules", "@utcp", "mcp-bridge", "dist", "index.js")).href);
