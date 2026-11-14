// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The Evo Auth server's options (`pnpm run server` runs `evo-auth-server start`, which reads this file; every other
// evo-auth-server command reads it too). The settings themselves are in server/settings.ts, beside the app's own
// TypeScript: the auth config it shares with the app, where it listens, and the app's webhook endpoint.
//
// Two things happen before the settings are imported, so that every command run in this folder works the same way:
// - .env.server.local, when it exists, is loaded into this process's environment (process.loadEnvFile). A variable
//   already set in the environment is kept. The server reads its secrets from the environment (see .env.example);
//   none is ever in this file.
// - server/resolve-ts.mjs registers the resolve hook that lets Node load the app's TypeScript, which it runs with its
//   own type stripping: the example writes relative imports with .js extensions, and the hook retries them as .ts. A
//   module's static imports are resolved before its code runs, so the settings are imported dynamically, after it.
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
