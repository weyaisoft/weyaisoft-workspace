// SPDX-License-Identifier: MIT
// Sending one message after its operation has committed (review 15 section 1, ARC-0094). The caller calls deliverEmail
// only once the storage operation that asked for the message has resolved, so a failed operation sends nothing. The
// message is built here, inside the same guard, so a template that throws counts as a failed send. Whatever fails, the
// route still gives its normal answer, so a failure cannot tell which addresses have accounts. The one log line names
// the failure only: no address, code, token, link or error message.
//
// A send has a bound: after EMAIL_SEND_TIMEOUT_MS the signal handed to the sender is aborted, the wait ends and the
// send counts as failed, with no retry, so a mail service that never answers cannot hold up the job runner behind it
// (review 15, the email job's bound). A sender that ignores the signal keeps running on its own; nothing waits for it.
// The sender is also given `deadline`, the time in milliseconds since the epoch at which the wait ends, a plain number
// a host can pass on where a signal cannot go, such as the arguments of a Convex action.

import type { Logger } from "../log/index.js";
import type { EmailMessage, EmailSender } from "./message.js";

/** The event logged when a message could not be built, the sender threw or the sender did not answer in time. */
export const EMAIL_SEND_FAILED = "email.send_failed";

/** How long a send is waited for, in milliseconds, before its signal is aborted and it counts as failed. */
export const EMAIL_SEND_TIMEOUT_MS = 30_000;

/**
 * Builds the message and hands it to the sender with an AbortSignal and the deadline; a failure of either, or no answer within
 * EMAIL_SEND_TIMEOUT_MS, is logged as email.send_failed and goes no further.
 */
export async function deliverEmail(sender: EmailSender | undefined, build: () => EmailMessage, logger: Logger): Promise<void> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (sender === undefined) throw new Error("no sender");
    const message = build();
    const deadline = Date.now() + EMAIL_SEND_TIMEOUT_MS;
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const reason = new Error("the sender did not answer in time");
        controller.abort(reason);
        reject(reason);
      }, EMAIL_SEND_TIMEOUT_MS);
    });
    await Promise.race([sender(message, { signal: controller.signal, deadline }), timedOut]);
  } catch {
    logger(EMAIL_SEND_FAILED);
  } finally {
    clearTimeout(timer);
  }
}
