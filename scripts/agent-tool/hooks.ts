// trace: REQ-0007 ARC-0004
// Lets Node load the app's own modules the agent tool runs (the runtime's wrapper app/src/runtime.ts, and relation.ts,
// with words.ts behind both), which are written for Vite: their relative imports name no extension, and words.ts imports
// the text catalogue's JSON with no import attribute. Loaded before the server with node --import (.mcp.json):
//
//   node --experimental-strip-types --import ./scripts/agent-tool/hooks.ts scripts/agent-tool/server.ts
//
// A relative import with no extension resolves to its .ts file when there is one, and a .json module is loaded as JSON.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.(?:[cm]?[jt]s|json)$/.test(specifier)) {
      try { return next(`${specifier}.ts`, context) } catch { /* not a .ts module: resolved as written below */ }
    }
    const found = next(specifier, context)
    return found.url.endsWith('.json') ? { ...found, importAttributes: { type: 'json' } } : found
  },
})
