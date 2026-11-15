// SPDX-License-Identifier: MIT
// The development mailbox's intake: POST /dev/mailbox, where the Evo Auth server's development sender
// (shared/dev-mailbox.ts) hands each message to the app. The request middleware leaves this path alone, as it does the
// webhook receiver's: the Evo Auth server calls it, never a browser. Outside development it answers 404.

import { createFileRoute } from "@tanstack/react-router";

import { receiveMessage } from "../../lib/dev-mailbox.server.js";

export const Route = createFileRoute("/dev/mailbox")({
  server: { handlers: { POST: ({ request }: { request: Request }) => receiveMessage(request) } },
});
