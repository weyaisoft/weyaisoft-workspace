// SPDX-License-Identifier: MIT
// The email job (review 15 section 5, the code route's timing). POST /email/sign-in/code does the same work for every
// address and schedules this job with the challenge's id as its only argument; the job decides and sends, after the
// route has answered, so how long the answer takes says nothing about whether the address has an account.
//
// One run: the job makes what the message would carry, the code while emailAuth.code is on and the link token while
// emailAuth.link is, and nothing else, and hashes them with the email-challenge key (the code with the challenge's id).
// Then one storage operation, claimEmailChallenge, re-checks that the row is live and has no hashes, reads the
// address's account, decides (a usable email account, or sign-up on) and, only for `send`, writes those hashes: only the
// hash of what is sent is ever written (review 15 section 5, records pass 29), and no request can void the row between
// the decision and the write. For `none` (a voided, expired or already sent challenge, or an address that gets
// nothing) the job ends: nothing written, nothing sent, nothing logged. For `send` it builds the message and hands it
// to the sender, outside any transaction, under deliverEmail's 30 s bound. A failed or timed-out send is logged as
// email.send_failed and not retried: the person asks for a new code. A throw from the storage operation reaches the
// host, which may run the job again; since the hashes are written once, a rerun after they were written sends nothing.
// The code and the token exist only in this function's memory and in the message.
//
// Each host runs it as auth.sendEmailChallenge(challengeId, { storage, sendEmail? }) when the job comes due: on Convex a
// scheduled action, on the Node server the durable jobs runner, in core's tests the in-memory adapter's job list. The
// purposes the password task adds (sign-up, reset request, verify address) are to go through this same job.

import type { AuthConfig } from "../config/index.js";
import type { Logger } from "../log/index.js";
import type { Storage } from "../storage/index.js";
import { EMAIL_LINK_PARAMETER, absoluteLink, emailCodeHash, emailLinkHash, newEmailCode, newEmailLinkToken } from "./challenge.js";
import { type EmailSender, buildEmailMessage, siteNameOf } from "./message.js";
import { deliverEmail } from "./send.js";

/** The storage operations the email job calls. */
export const EMAIL_JOB_STORAGE_OPERATIONS = Object.freeze(["claimEmailChallenge"] as const satisfies readonly (keyof Storage)[]);

/** What a host gives auth.sendEmailChallenge besides the challenge's id. */
export interface EmailJobContext {
  /** The storage, as the handler takes it; the job calls claimEmailChallenge. */
  readonly storage: Pick<Storage, (typeof EMAIL_JOB_STORAGE_OPERATIONS)[number]>;
  /**
   * The sender, when email.sender is not a function: on Convex, one that runs the app's action with ctx.runAction. When
   * email.sender is a function it is used and this member is not needed.
   */
  readonly sendEmail?: EmailSender;
}

/** auth.sendEmailChallenge: runs the email job for one challenge. */
export type EmailJob = (challengeId: string, context: EmailJobContext) => Promise<void>;

/** What createAuth gives the job: the settings, the logger, the clock and the email-challenge key. */
export interface EmailJobPieces {
  readonly config: AuthConfig;
  readonly logger: Logger;
  readonly clock: () => number;
  /** The email-challenge key, derived once with the handler's keys; null while no email route is listed. */
  readonly emailKey: () => Promise<CryptoKey | null>;
}

const CALLER = "auth.sendEmailChallenge";

function unnamed(what: string): Error {
  return new Error(`${CALLER}: ${what} gave an outcome the storage interface does not name`);
}

/** Builds auth.sendEmailChallenge. The wiring is checked at each call, before anything is read. */
export function createEmailJob(pieces: EmailJobPieces): EmailJob {
  const { config, logger, clock } = pieces;
  const configSender = typeof config.email.sender === "function" ? (config.email.sender as EmailSender) : undefined;
  const needsSender = config.email.sender !== null && configSender === undefined;

  return async function sendEmailChallenge(challengeId: string, context: EmailJobContext): Promise<void> {
    if (typeof challengeId !== "string" || challengeId.length === 0) throw new TypeError(`${CALLER}: challengeId must be a non-empty string`);
    if (context === null || typeof context !== "object") throw new TypeError(`${CALLER}: context must be an object holding storage`);
    const storage: unknown = context.storage;
    for (const name of EMAIL_JOB_STORAGE_OPERATIONS) {
      if (typeof (storage as Record<string, unknown> | null)?.[name] !== "function") throw new TypeError(`${CALLER}: context.storage.${name} must be a function`);
    }
    const given: unknown = context.sendEmail;
    if (given !== undefined && typeof given !== "function") throw new TypeError(`${CALLER}: context.sendEmail must be a function`);
    if (needsSender && given === undefined) {
      throw new TypeError(`${CALLER}: context.sendEmail must be given when email.sender is not a function (the Convex email job gives it)`);
    }
    const emailKey = await pieces.emailKey();
    if (emailKey === null) throw new TypeError(`${CALLER}: the email job runs only while emailAuth.code or emailAuth.link is true`);
    const jobStorage = storage as EmailJobContext["storage"];

    const code = config.emailAuth.code ? newEmailCode() : null;
    const token = config.emailAuth.link ? newEmailLinkToken() : null;
    const [codeHash, linkHash] = await Promise.all([
      code === null ? null : emailCodeHash(emailKey, challengeId, code),
      token === null ? null : emailLinkHash(emailKey, token),
    ]);
    const found = await jobStorage.claimEmailChallenge(challengeId, config.emailAuth.signUp, codeHash, linkHash);
    if (found?.outcome === "none") return;
    if (found?.outcome !== "send") throw unnamed("claimEmailChallenge");

    // The hashes have committed: only now may the message go out (ARC-0094).
    await deliverEmail(
      (given as EmailSender | undefined) ?? configSender,
      () =>
        buildEmailMessage(
          {
            type: "sign_in",
            to: found.emailLower,
            siteName: siteNameOf(config.publicUrl, config.appName),
            ...(code === null ? {} : { code }),
            ...(token === null ? {} : { url: absoluteLink(config.publicUrl, config.signInUrl, EMAIL_LINK_PARAMETER, token) }),
            expiresAt: found.expiresAt,
            now: clock(),
          },
          config.email.templates,
        ),
      logger,
    );
  };
}
