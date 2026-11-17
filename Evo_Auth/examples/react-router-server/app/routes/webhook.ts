// SPDX-License-Identifier: MIT
// The webhook receiver's route: POST /webhooks/evo-auth, the URL of the "app" endpoint in server/settings.ts. The Evo
// Auth server calls it with no cookie, so the middleware that also runs here reads it as signed out and lets it through.

import { receiveWebhook } from "../lib/users.server.js";
import type { Route } from "./+types/webhook";

export function action({ request }: Route.ActionArgs): Promise<Response> {
  return receiveWebhook(request);
}
