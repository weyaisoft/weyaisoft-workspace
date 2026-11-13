// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The webhook receiver (REQ-0118): takes the raw body bytes, checks them with verifyWebhook and the endpoint's secret,
// and only then reads them. A delivery that fails the check is answered 400 with the reason's code and changes nothing.
// A good one is answered 204 once the users table has applied it; one whose webhook-id the table has seen before is
// answered 204 and changes nothing. It logs event names and reason codes only, never a header, the body or a secret.

import { WebhookError, verifyWebhook } from "@evo-auth/core";

import type { UsersTable } from "./users-table.js";

export interface WebhookReceiverOptions {
  /** The endpoint's secret, `whsec_` and the base64 of the key: EVO_AUTH_WEBHOOK_APP_SECRET. */
  readonly secret: string;
  readonly table: UsersTable;
  /** Milliseconds since the epoch; Date.now by default. */
  readonly now?: () => number;
  /** Receives event names and reason codes only. */
  readonly log?: (line: string) => void;
}

function json(status: number, body: object): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

/** The handler for POST /webhooks/evo-auth. */
export function createWebhookReceiver(options: WebhookReceiverOptions): (request: Request) => Promise<Response> {
  const { secret, table, now = Date.now, log = (line: string) => console.warn(line) } = options;
  return async (request) => {
    const body = new Uint8Array(await request.arrayBuffer());
    const time = now();
    let event;
    try {
      event = await verifyWebhook({ secrets: [secret], headers: request.headers, body, now: time });
    } catch (error) {
      if (!(error instanceof WebhookError)) throw error;
      // A malformed secret is this app's own setting, not the sender's fault.
      if (error.code === "invalid_secret") {
        log("[webhook] refused: EVO_AUTH_WEBHOOK_APP_SECRET is not a whsec_ secret");
        return json(500, { error: "receiver_misconfigured" });
      }
      log(`[webhook] refused: ${error.code}`);
      return json(400, { error: error.code });
    }
    // This app keeps users only. An endpoint without an events list is sent the three user events; any other type a
    // listed endpoint is sent is acknowledged and changes nothing.
    if (event.type !== "user.created" && event.type !== "user.updated" && event.type !== "user.deleted") {
      log(`[webhook] ${event.type} ignored`);
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }
    // verifyWebhook has checked that webhook-id is present and well formed.
    const deliveryId = request.headers.get("webhook-id") as string;
    const result = table.apply(deliveryId, event, time);
    log(`[webhook] ${event.type} ${result}`);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  };
}
