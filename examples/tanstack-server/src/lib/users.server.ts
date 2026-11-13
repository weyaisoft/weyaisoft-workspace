// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The app server's users table and webhook receiver, each made once, when the server first loads this module. Server
// only: the .server suffix makes Start refuse to bundle it into the browser build.
//
// The table is data/app.sqlite in the folder the app server runs in, which is the example's folder for `pnpm dev` and
// `pnpm start`; the folder is git-ignored. The receiver's secret is EVO_AUTH_WEBHOOK_APP_SECRET, the value the Evo Auth
// server signs this endpoint's deliveries with. Without it this module fails, so the server serves no page, and its
// log names the variable and never a value.

import { join } from "node:path";

import { openUsersTable } from "./users-table.js";
import { createWebhookReceiver } from "./webhook-receiver.js";

const SECRET_VARIABLE = "EVO_AUTH_WEBHOOK_APP_SECRET";

function webhookSecret(): string {
  const value = process.env[SECRET_VARIABLE];
  if (value === undefined || value === "") throw new Error(`${SECRET_VARIABLE} is not set`);
  if (!value.startsWith("whsec_")) throw new Error(`${SECRET_VARIABLE} must be whsec_ followed by the base64 of the key`);
  return value;
}

export const usersTable = openUsersTable(join(process.cwd(), "data", "app.sqlite"));

export const receiveWebhook = createWebhookReceiver({ secret: webhookSecret(), table: usersTable });
