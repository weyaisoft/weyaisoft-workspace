// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The Evo Auth server's settings for local use, in one module: the auth config it shares with the app, where it
// listens, its SQLite file and the app's webhook endpoint. Secrets are never here: the server reads them from its
// environment (see .env.example).

import { authConfig } from "../shared/auth-config.js";

/** The auth config, the same object the app's proxy and getAuth use. */
export const config = authConfig;

/** Where the server listens: the loopback address only, on 3011, beside the app on 3010 (ARC-0068). */
export const listen = { host: "127.0.0.1", port: 3011 } as const;

/** The origin the app's /auth proxy relays to. */
export const serverOrigin = `http://${listen.host}:${listen.port}`;

/** The server's SQLite file, in the example's git-ignored data folder. */
export const database = new URL("../data/evo-auth.sqlite", import.meta.url);

/**
 * The app's webhook receiver (src/routes/webhooks/evo-auth.ts). Its secret is EVO_AUTH_WEBHOOK_APP_SECRET, the same
 * value in the server's environment and the app's. It goes in createServer's options as `webhooks: [webhookEndpoint]`
 * once the server sends webhooks; until then createServer refuses a webhooks option, so start.ts does not pass it.
 */
export const webhookEndpoint = { id: "app", url: "http://localhost:3010/webhooks/evo-auth" } as const;
