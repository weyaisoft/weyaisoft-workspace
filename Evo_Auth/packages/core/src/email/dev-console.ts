// SPDX-License-Identifier: MIT
// devConsoleSender() (review 21 A4 and Q4, ARC-0165): the development sender. It sends nothing and writes each message's
// code and link to the auth side's own log, so a first sign-up needs no mail account. It is the one sender that may log a
// code, so it is held to local development twice over:
//
// - validateConfig refuses it unless cookies.devMode is on (config/validate.ts reads the mark set here).
// - At send time it refuses unless the auth side is shown to be local, the development mailbox's rule
//   (examples/tanstack-convex/convex/devMailbox.ts): on Convex, the deployment's own address, CONVEX_CLOUD_URL, which
//   the Convex runtime sets, must be on a loopback host. A cloud deployment made by `npx convex dev` runs the same config
//   with devMode on, so devMode alone is not enough. Where the runtime gives no such address it refuses too: it never
//   judges from anything a request carries. A refusal throws before anything is written; core then logs
//   email.send_failed, with no code, and the person's answer does not change.
//
// The standalone Node server's half of the rule (a loopback listen host) needs that server to tell core its listen host,
// which it does not yet do, so on the Node server this sender refuses every send until it does.

import type { EmailMessage, EmailSender } from "./message.js";

/** The mark validateConfig looks for. Symbol.for, so a second copy of core recognises a sender made by the first. */
export const DEV_CONSOLE_SENDER_MARK = Symbol.for("evo-auth.devConsoleSender");

const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || LOOPBACK_V4.test(hostname);
}

/** The runtime's environment as the host gives it: Node's and Convex's process.env, or none. Read, never enumerated. */
function runtimeEnv(): Readonly<Record<string, string | undefined>> | undefined {
  return (globalThis as { readonly process?: { readonly env?: Readonly<Record<string, string | undefined>> } }).process?.env;
}

/**
 * True only when the runtime shows the auth side is reachable from this machine alone: on Convex, a CONVEX_CLOUD_URL on
 * a loopback host (a local backend). False everywhere else, the Node server included, and for any address that does not
 * parse.
 */
export function isLocalAuthSide(env: Readonly<Record<string, string | undefined>> | undefined = runtimeEnv()): boolean {
  const cloudUrl = env?.["CONVEX_CLOUD_URL"];
  if (typeof cloudUrl !== "string" || cloudUrl === "") return false;
  try {
    return isLoopbackHost(new URL(cloudUrl).hostname);
  } catch {
    return false;
  }
}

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
 * sending it. validateConfig refuses it without cookies.devMode, and each send refuses unless the auth side is local (a
 * Convex local backend), so it can never put a code in a deployed server's log. For local development only: an app that
 * sends real email gives email.sender a function that calls its mail service.
 */
export function devConsoleSender(): EmailSender {
  const sender: EmailSender = async (message) => {
    if (!isLocalAuthSide()) throw new Error("devConsoleSender works only on a local auth side");
    for (const line of devConsoleLines(message)) console.log(line);
  };
  Object.defineProperty(sender, DEV_CONSOLE_SENDER_MARK, { value: true });
  return sender;
}
