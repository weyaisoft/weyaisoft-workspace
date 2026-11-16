// SPDX-License-Identifier: MIT
// The app server's users table and webhook receiver. Server only. Each is made on first use, never when the module
// loads: `next build` loads route modules to collect page data, and the build must neither need the webhook secret nor
// create the table's file.
//
// The table is data/app.sqlite in the folder the app server runs in, which is the example's folder for `pnpm dev` and
// `pnpm start`; the folder is git-ignored. The receiver's secret is EVO_AUTH_WEBHOOK_APP_SECRET, the value the Evo Auth
// server signs this endpoint's deliveries with. Without it the receiver refuses to start, and the error names the
// variable and never a value.

import "server-only";

import { join } from "node:path";

import { type UsersTable, openUsersTable } from "./users-table";
import { createWebhookReceiver } from "./webhook-receiver";

const SECRET_VARIABLE = "EVO_AUTH_WEBHOOK_APP_SECRET";

function webhookSecret(): string {
  const value = process.env[SECRET_VARIABLE];
  if (value === undefined || value === "") throw new Error(`${SECRET_VARIABLE} is not set`);
  if (!value.startsWith("whsec_")) throw new Error(`${SECRET_VARIABLE} must be whsec_ followed by the base64 of the key`);
  return value;
}

// On globalThis, so the development server's reload of this module keeps the one open table.
const holder = globalThis as { __evoExampleUsersTable?: UsersTable };

/** The users table, opened on first use. */
export function usersTable(): UsersTable {
  return (holder.__evoExampleUsersTable ??= openUsersTable(join(process.cwd(), "data", "app.sqlite")));
}

let receiver: ((request: Request) => Promise<Response>) | undefined;

/** POST /webhooks/evo-auth. */
export function receiveWebhook(request: Request): Promise<Response> {
  receiver ??= createWebhookReceiver({ secret: webhookSecret(), table: usersTable() });
  return receiver(request);
}
