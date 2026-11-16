// SPDX-License-Identifier: MIT
// The Evo Auth server's options (`pnpm run server` runs `evo-auth-server start`, which reads this file; every other
// evo-auth-server command reads it too). The settings themselves are in server/settings.ts, beside the app's own
// TypeScript: the auth config it shares with the app, where it listens, and the app's webhook endpoint.
//
// Two things happen before the settings are imported, so that every command run in this folder works the same way:
// - .env.server.local, when it exists, is loaded into this process's environment (process.loadEnvFile). A variable
//   already set in the environment is kept. The server reads its secrets from the environment (README.md names them);
//   none is ever in this file.
// - server/resolve-ts.mjs registers the resolve hook that lets Node load the app's TypeScript, which it runs with its
//   own type stripping: the example writes relative imports without an extension, as Next.js does, and the hook retries
//   them as .ts. A module's static imports are resolved before its code runs, so the settings are imported dynamically,
//   after it.
//
// The database is data/evo-auth.sqlite, relative to this file, in the example's git-ignored data folder.

import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import "./server/resolve-ts.mjs";

const envFile = fileURLToPath(new URL(".env.server.local", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

mkdirSync(fileURLToPath(new URL("data", import.meta.url)), { recursive: true });

const { config, listen, webhookEndpoint } = await import("./server/settings.ts");

export default {
  config,
  database: { path: "data/evo-auth.sqlite" },
  listen,
  webhooks: [webhookEndpoint],
};
