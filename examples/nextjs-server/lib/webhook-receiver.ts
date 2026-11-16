// SPDX-License-Identifier: MIT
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
