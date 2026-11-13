// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// evo-auth-server webhooks failed and webhooks redeliver <id> (REQ-0121, ARC-0067). failed lists the deliveries that
// gave up. redeliver makes a failed delivery due again with the same id, through the one function the server package
// has for it; the running server's delivery loop sends it. Neither sends anything or takes the lease.

import { quoted, WEBHOOK_DELIVERIES_TABLE } from "../storage/schema.js";
import { redeliverWebhook } from "../webhooks/index.js";
import { openExistingDatabase } from "./context.js";
import type { CliIo } from "./main.js";
import { loadServerOptions } from "./options.js";
import { Refusal } from "./refusal.js";

const FAILED = `SELECT "id", "endpointId", "type", "firstAttemptAt", "attempts" FROM ${quoted(WEBHOOK_DELIVERIES_TABLE)} WHERE "state" = 'failed' ORDER BY "seq"`;

/** A time in milliseconds as an ISO 8601 date and time in UTC, which reads the same on every machine. */
function utc(ms: number): string {
  return new Date(ms).toISOString();
}

export async function webhooksFailedCommand(io: CliIo, optionsFile: string | undefined): Promise<void> {
  const loaded = await loadServerOptions(io.cwd, optionsFile);
  const adapter = openExistingDatabase(loaded, "webhooks failed");
  try {
    const rows = await adapter.transactTables((tables) => tables.all(FAILED, []));
    if (rows.length === 0) {
      io.out("No webhook deliveries have failed.");
      return;
    }
    for (const row of rows) {
      const first = row["firstAttemptAt"];
      io.out(`${row["id"]}  endpoint ${row["endpointId"]}  ${row["type"]}  first tried ${typeof first === "number" ? utc(first) : "never"}  ${row["attempts"]} attempts`);
    }
  } finally {
    await adapter.close();
  }
}

export async function webhooksRedeliverCommand(io: CliIo, id: string, optionsFile: string | undefined): Promise<void> {
  const loaded = await loadServerOptions(io.cwd, optionsFile);
  const adapter = openExistingDatabase(loaded, "webhooks redeliver");
  try {
    const result = await redeliverWebhook(adapter, id);
    switch (result.outcome) {
      case "redelivered":
        io.out(`Delivery ${id} is due again. The running server sends it, with the same id.`);
        return;
      case "not_found":
        throw new Refusal(`No webhook delivery has the id ${id}.`);
      case "not_failed":
        throw new Refusal(`Delivery ${id} is ${result.state}, not failed, so it was left as it is.`);
    }
  } finally {
    await adapter.close();
  }
}
