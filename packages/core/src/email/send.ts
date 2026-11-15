// SPDX-License-Identifier: MIT
// Sending one message after its operation has committed (review 15 section 1, ARC-0094). The caller calls deliverEmail
// only once the storage operation that asked for the message has resolved, so a failed operation sends nothing. The
// message is built here, inside the same guard, so a template that throws counts as a failed send. Whatever fails, the
// route still gives its normal answer, so a failure cannot tell which addresses have accounts. The one log line names
// the failure only: no address, code, token, link or error message.

import type { Logger } from "../log/index.js";
import type { EmailMessage, EmailSender } from "./message.js";

/** The event logged when a message could not be built or the sender threw. */
export const EMAIL_SEND_FAILED = "email.send_failed";

/** Builds the message and hands it to the sender; a failure of either is logged as email.send_failed and goes no further. */
export async function deliverEmail(sender: EmailSender | undefined, build: () => EmailMessage, logger: Logger): Promise<void> {
  try {
    if (sender === undefined) throw new Error("no sender");
    await sender(build());
  } catch {
    logger(EMAIL_SEND_FAILED);
  }
}
