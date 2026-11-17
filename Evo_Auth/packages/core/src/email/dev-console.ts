// SPDX-License-Identifier: MIT
// devConsoleSender() (review 21 A4 and Q4, ARC-0165): the development sender. It sends nothing and writes each message's
// code and link to the auth side's own log, so a first sign-up needs no mail account. It is the one sender that may log a
// code, so it is held to local development twice over:
//
// - validateConfig refuses it unless cookies.devMode is on (config/validate.ts reads the mark set here).
// - At send time it refuses unless the host says the auth side is local (review 21, "devConsoleSender's local rule, by
//   host", W1): the sender's second argument holds `localAuthSide: true`. Core reads no environment variable and no
//   global and never looks at a request; each host decides. evo-auth-server says so once listen() has bound a loopback
//   address, and the Convex adapter when the deployment's CONVEX_CLOUD_URL is on a loopback host, since a cloud
//   deployment made by `npx convex dev` runs the same config with devMode on. Missing or false, the sender throws before
//   anything is written; core then logs email.send_failed, with no code, and the person's answer does not change.

import type { EmailMessage, EmailSender } from "./message.js";

/** The mark validateConfig looks for. Symbol.for, so a second copy of core recognises a sender made by the first. */
export const DEV_CONSOLE_SENDER_MARK = Symbol.for("evo-auth.devConsoleSender");

/** The lines written for one message: who it is for, its subject, and the code and link when it has them. */
export function devConsoleLines(message: EmailMessage): readonly string[] {
  const lines = [`[evo-auth] development email (${message.type}) to ${message.to}: ${message.subject}`];
  if (message.code !== undefined) lines.push(`[evo-auth]   code: ${message.code}`);
  if (message.url !== undefined) lines.push(`[evo-auth]   link: ${message.url}`);
  return lines;
}

/** Whether a value is a sender devConsoleSender() made. */
export function isDevConsoleSender(value: unknown): boolean {
  return typeof value === "function" && (value as unknown as Record<symbol, unknown>)[DEV_CONSOLE_SENDER_MARK] === true;
}

/**
 * The development sender for email.sender: writes each message's code and link to the auth side's log instead of
 * sending it. validateConfig refuses it without cookies.devMode, and each send refuses unless the host says the auth side
 * is local (`localAuthSide: true` in the second argument), so it can never put a code in a deployed server's log. For
 * local development only: an app that sends real email gives email.sender a function that calls its mail service.
 */
export function devConsoleSender(): EmailSender {
  const sender: EmailSender = async (message, options) => {
    if (options?.localAuthSide !== true) throw new Error("devConsoleSender works only on a local auth side");
    for (const line of devConsoleLines(message)) console.log(line);
  };
  Object.defineProperty(sender, DEV_CONSOLE_SENDER_MARK, { value: true });
  return sender;
}
