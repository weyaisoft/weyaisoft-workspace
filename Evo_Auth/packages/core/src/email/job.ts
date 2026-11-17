// SPDX-License-Identifier: MIT
// The email job (review 15 section 5, the code route's timing). POST /email/sign-in/code does the same work for every
// address and schedules this job with the challenge's id as its only argument; the job decides and sends, after the
// route has answered, so how long the answer takes says nothing about whether the address has an account.
//
// One run: the job makes what a message could carry, a code (which a sign-in message carries only while emailAuth.code
// is on) and the link token while emailAuth.link is, and hashes them with the email-challenge key (the code with the
// challenge's id).
// Then one storage operation, claimEmailChallenge, re-checks that the row is live and has no hashes, reads the
// address's account, decides by the challenge's purpose and, only for `send`, writes the hashes of what that message
// carries: only the hash of what is sent is ever written (review 15 section 5, records pass 29), and no request can void
// the row between the decision and the write. A sign-in message carries the code while emailAuth.code is on and the link
// while emailAuth.link is; the password task's sign_up, verify_address and reset_password messages always carry the
// code, and the sign_up message the link too while emailAuth.link is on (review 15 section 5); verify_address is sent
// with passwords off too, since an address can be added while any email sign-in setting is on. For `none` (a voided,
// expired or already sent challenge, or an address that gets nothing) the job ends: nothing written, nothing sent,
// nothing logged. For `notice` it sends the notice the claim names, which carries no code and no link of its own: the
// existing_account_notice (a sign-up for an address that has an account), password_disabled (a password turned off
// after 100 failed sign-ins in a row) or one of the four second-factor notices (review 16 sections 13 to 15), whose
// wording and count of codes left the claim reads from the row. For `send` it builds the message and hands it to the sender, outside any
// transaction, under deliverEmail's 30 s bound. A failed or timed-out send is logged as
// email.send_failed and not retried: the person asks for a new code. A throw from the storage operation reaches the
// host, which may run the job again; since the hashes are written once, a rerun after they were written sends nothing.
// The code and the token exist only in this function's memory and in the message.
//
// Each host runs it as auth.sendEmailChallenge(challengeId, { storage, sendEmail?, localAuthSide? }) when the job comes due: on Convex a
// scheduled action, on the Node server the durable jobs runner, in core's tests the in-memory adapter's job list. The
// purposes the password task adds (sign-up, reset request, verify address) go through this same job.

import type { AuthConfig } from "../config/index.js";
import type { Logger } from "../log/index.js";
import type { Storage } from "../storage/index.js";
import { EMAIL_LINK_PARAMETER, PASSKEY_SIGN_UP_LINK_PARAMETER, absoluteLink, emailCodeHash, emailLinkHash, newEmailCode, newEmailLinkToken } from "./challenge.js";
import { type EmailMessageInput, type EmailSender, buildEmailMessage, siteNameOf } from "./message.js";
import { deliverEmail, readLocalAuthSide, withLocalAuthSide } from "./send.js";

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
  /**
   * True when the host says the auth side is reachable from this machine alone (review 21, "devConsoleSender's local
   * rule, by host"): evo-auth-server once listen() has bound a loopback address, the Convex adapter when the
   * deployment's CONVEX_CLOUD_URL is on a loopback host. The sender is given it in its second argument;
   * devConsoleSender() prints only when it is true. Missing counts as false.
   */
  readonly localAuthSide?: boolean;
}

/** auth.sendEmailChallenge: runs the email job for one challenge. */
export type EmailJob = (challengeId: string, context: EmailJobContext) => Promise<void>;

/** What createAuth gives the job: the settings, the logger, the clock and the email-challenge key. */
export interface EmailJobPieces {
  readonly config: AuthConfig;
  readonly logger: Logger;
  readonly clock: () => number;
  /** The email-challenge key, derived once with the handler's keys; null while no email setting is on. */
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
    const localAuthSide = readLocalAuthSide(context, CALLER);
    const emailKey = await pieces.emailKey();
    if (emailKey === null) {
      throw new TypeError(`${CALLER}: the email job runs only while emailAuth.password, emailAuth.code, emailAuth.link or secondFactor.enabled is true`);
    }
    const jobStorage = storage as EmailJobContext["storage"];

    const { link } = config.emailAuth;
    const code = newEmailCode();
    const token = link ? newEmailLinkToken() : null;
    const [codeHash, linkHash] = await Promise.all([emailCodeHash(emailKey, challengeId, code), token === null ? null : emailLinkHash(emailKey, token)]);
    // The sign-in code's hash while emailAuth.code is on; the code a sign-up, a reset or an added address always carries.
    const found = await jobStorage.claimEmailChallenge(challengeId, config.emailAuth.signUp, config.emailAuth.code ? codeHash : null, linkHash, codeHash);
    if (found?.outcome === "none") return;
    if (found?.outcome !== "send" && found?.outcome !== "notice") throw unnamed("claimEmailChallenge");

    const siteName = siteNameOf(config.publicUrl, config.appName);
    let input: EmailMessageInput;
    if (found.outcome === "notice") {
      // A notice carries a plain link to the sign-in page, but second_factor_enabled carries none (review 16 section 14
      // point 16), and nothing that expires. A second-factor notice also carries its wording or its count of codes left.
      input = {
        type: found.type,
        to: found.emailLower,
        siteName,
        ...(found.type === "second_factor_enabled" ? {} : { url: absoluteLink(config.publicUrl, config.signInUrl) }),
        ...("wording" in found ? { wording: found.wording } : {}),
        ...("codesLeft" in found ? { codesLeft: found.codesLeft } : {}),
        now: clock(),
      };
    } else {
      // Only a purpose whose message carries a code or a link is sent; a notice's purpose is claimed as a notice.
      const purpose = found.purpose;
      if (
        purpose !== "sign_in" &&
        purpose !== "sign_up" &&
        purpose !== "sign_up_passkey" &&
        purpose !== "verify_address" &&
        purpose !== "reset_password" &&
        purpose !== "reverify"
      ) {
        throw unnamed("claimEmailChallenge");
      }
      // A passkey sign-up sends the sign_up message (ARC-0129): always a code, and a link while emailAuth.link is on, whose
      // parameter tells the sign-in page it is a sign-up's.
      const passkeySignUp = purpose === "sign_up_passkey";
      const sendsCode = purpose === "sign_in" ? config.emailAuth.code : true;
      const sendsLink = purpose === "sign_in" || purpose === "sign_up" || passkeySignUp ? link : false;
      const parameter = passkeySignUp ? PASSKEY_SIGN_UP_LINK_PARAMETER : EMAIL_LINK_PARAMETER;
      input = {
        type: passkeySignUp ? "sign_up" : purpose,
        to: found.emailLower,
        siteName,
        ...(sendsCode ? { code } : {}),
        ...(sendsLink && token !== null ? { url: absoluteLink(config.publicUrl, config.signInUrl, parameter, token) } : {}),
        expiresAt: found.expiresAt,
        now: clock(),
      };
    }

    // The hashes have committed (or the noticed row is gone): only now may the message go out (ARC-0094).
    await deliverEmail(withLocalAuthSide((given as EmailSender | undefined) ?? configSender, localAuthSide), () => buildEmailMessage(input, config.email.templates), logger);
  };
}
