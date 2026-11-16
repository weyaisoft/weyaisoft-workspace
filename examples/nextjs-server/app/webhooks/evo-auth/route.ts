// SPDX-License-Identifier: MIT
// The webhook receiver's route: POST /webhooks/evo-auth, the URL of the "app" endpoint in server/settings.ts. The Evo
// Auth server calls it with no cookie, so the proxy that also runs here reads it as signed out and lets it through.

import { receiveWebhook } from "../../../lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return receiveWebhook(request);
}
