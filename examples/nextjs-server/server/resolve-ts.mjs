// SPDX-License-Identifier: MIT
// Lets Node load the server's TypeScript directly: evo-auth.server.mjs imports this module before it imports
// server/settings.ts. Node strips the types itself, but the example writes its relative imports without an extension, as
// a Next.js app does; this resolve hook retries a relative import that does not exist as the .ts file of that name.

import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (error?.code !== "ERR_MODULE_NOT_FOUND" || !/^\.\.?\//.test(specifier) || /\.[cm]?[jt]s$/.test(specifier)) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});
