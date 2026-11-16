// SPDX-License-Identifier: MIT
// The development mailbox's intake: POST /dev/mailbox, where the Evo Auth server's development sender
// (shared/dev-mailbox.ts) hands each message to the app. The Evo Auth server calls it, never a browser. Outside
// development it answers 404.

import { receiveMessage } from "../../../lib/dev-mailbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return receiveMessage(request);
}
