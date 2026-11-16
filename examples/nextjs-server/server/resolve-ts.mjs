// SPDX-License-Identifier: MIT
// Lets Node load the server's TypeScript directly: evo-auth.server.mjs imports this module before it imports
// server/settings.ts. Node strips the types itself, but the example writes its relative imports with .js extensions, as TypeScript's NodeNext
// resolution requires; this resolve hook retries a relative .js import that does not exist as the .ts file beside it.

import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (error?.code !== "ERR_MODULE_NOT_FOUND" || !/^\.\.?\//.test(specifier) || !specifier.endsWith(".js")) throw error;
      return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
    }
  },
});
