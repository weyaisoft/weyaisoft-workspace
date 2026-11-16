// SPDX-License-Identifier: MIT
// The example's email.sender for development: it sends nothing, and hands each message to the app's development
// mailbox instead, where the Mailbox page (/mailbox) shows it. The Evo Auth server runs the sender in its own process, so
// the message goes to the app over the loopback address, as the server's webhooks do: a POST of the message as JSON to
// the app's /dev/mailbox, which keeps it in memory. The app accepts it only from its development server, so with a
// production build of the app every send fails (Evo Auth logs email.send_failed and nothing is kept). An app that sends
// real email gives email.sender a function that calls its mail service instead.

import type { EmailSender } from "@evo-auth/core";

/** The path of the app's route that takes the messages. */
export const DEV_MAILBOX_PATH = "/dev/mailbox";

/** A sender that posts each message to the development mailbox of the app at appOrigin. */
export function devMailboxSender(appOrigin: string): EmailSender {
  const target = new URL(DEV_MAILBOX_PATH, appOrigin).href;
  return async (message, { signal }) => {
    const response = await fetch(target, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message), signal });
    if (!response.ok) throw new Error(`the development mailbox answered ${response.status}`);
  };
}
