// SPDX-License-Identifier: MIT
// The email and password routes of ARC-0103 (review 15 sections 2 and 5), under {basePath}/email, all POST with fixed
// paths and everything in the JSON body, in the table only while emailAuth.password is true:
//
//   POST /email/sign-up             { email, password }  only while emailAuth.signUp is true too; sends a code
//   POST /email/sign-in/password    { email, password }
//   POST /email/reset/request       { email }            sends a reset code
//   POST /email/reset/complete      { code, password }   in the browser that asked; signs it in
//   POST /email/password/change     { password }         signed in, with a recent reverification
//   POST /email/add                 { email }            signed in, with a recent reverification; sends a code
//   POST /email/add/verify          { code }             signed in, in the browser that asked
//
// The fetch handler has already matched the path and refused a POST with a missing, null or unlisted Origin.
//
// The three routes that send (sign-up, reset request, add) do what /email/sign-in/code does: the same work for every
// address, one storage write that schedules the email job with the challenge's id, the sealed email cookie, and an
// answer that never waits for a message; the job decides and sends (email/job.ts). None of them reads the account by
// the address. The sign-up route hashes the password before it writes, for every address (ARC-0100), so that work is
// equal too; the job sends the existing_account_notice to an address that has an account, instead of a code.
//
// Password sign-in reads the address's password, verifies the password outside storage against it, or against the
// fixed dummy hash for an address with none, so the same derivation runs either way, and answers a wrong password and an
// unknown address with the same 400 invalid_request, reason invalid_credentials. Only failures count, in two buckets
// peeked before and hit after: password_sign_in_account per address (kept as a hash) and password_sign_in_address per
// client address. A wrong password for a real one also counts toward the 100 that turn it off.
//
// A new password (sign-up, reset, change) is checked by checkPassword: its length in code points and, with
// password.breachCheck on, the Pwned Passwords range check; a refusal is 400 invalid_request with the reason. Hashing
// runs here, never in storage, and only the finished hash crosses into storage.
//
// Nothing here logs, stores or returns a password, a hash, a code, a token or an address: log lines name a cause by code.

import { boundUserAgent } from "../oauth/callback.js";
import { issueSession } from "../pipeline/index.js";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "../passwords/hash.js";
import { checkPassword } from "../passwords/rules.js";
import { accountSubject, bucketKey } from "../ratelimit/index.js";
import {
  type Caller,
  checkCaller,
  countSelfService,
  guarded,
  recentlyVerified,
  refuse,
  success,
  verifyBearer,
} from "../selfservice/index.js";
import type { Storage } from "../storage/index.js";
import { EMAIL_PROVIDER } from "../storage/flows/email.js";
import { isEmailAddress, normalizeEmail } from "./address.js";
import { emailCodeHash, isEmailCode, newEmailBinding, openEmailCookie, sealEmailCookie } from "./challenge.js";
import { countEmailSend } from "./limits.js";
import {
  EMAIL_STORAGE_OPERATIONS,
  type EmailRouteContext,
  type EmailRun,
  codeRefused,
  cookieContext,
  readEmailContext,
  readOne,
  readStrings,
  refuseFor,
} from "./routes.js";

/** The storage operations the password routes call besides the ones every email route has. */
export const PASSWORD_STORAGE_OPERATIONS = Object.freeze([
  "readPassword",
  "recordPasswordFailure",
  "passwordSignIn",
  "completePasswordReset",
  "changePassword",
  "startAddEmail",
  "completeAddEmail",
] as const satisfies readonly (keyof Storage)[]);

/** The password routes, by the function each one runs. */
export const PASSWORD_ROUTES = Object.freeze([
  "emailSignUp",
  "emailSignInPassword",
  "emailResetRequest",
  "emailResetComplete",
  "emailPasswordChange",
  "emailAdd",
  "emailAddVerify",
] as const);
export type PasswordRouteName = (typeof PASSWORD_ROUTES)[number];

/** What a password route takes besides an email route's context. */
export interface PasswordRouteContext extends EmailRouteContext {
  /** The decoded EVO_AUTH_PASSWORD_PEPPER; createAuth refuses to start without it while passwords are on. */
  readonly pepper: Uint8Array;
}

interface PasswordRun extends Omit<EmailRun, "storage"> {
  readonly storage: EmailRun["storage"] & Pick<Storage, (typeof PASSWORD_STORAGE_OPERATIONS)[number]>;
  readonly pepper: Uint8Array;
}

const OPERATIONS: readonly string[] = [...EMAIL_STORAGE_OPERATIONS, ...PASSWORD_STORAGE_OPERATIONS];

function readPasswordContext(request: unknown, ctx: PasswordRouteContext, route: string): PasswordRun {
  const run = readEmailContext(request, ctx, route, OPERATIONS);
  const pepper: unknown = ctx.pepper;
  if (!(pepper instanceof Uint8Array) || pepper.length === 0) throw new TypeError(`${route}: ctx.pepper must be the decoded EVO_AUTH_PASSWORD_PEPPER`);
  return { ...run, storage: run.storage as PasswordRun["storage"], pepper };
}

/** The new password against the rules; null when it passes, otherwise the refusal with its reason. */
async function refusedPassword(run: PasswordRun, password: string): Promise<Response | null> {
  const checked = await checkPassword(password, run.c.config.password, { logger: run.c.logger });
  return checked.ok ? null : refuseFor(run, checked.reason);
}

/** The route's one challenge write, the same for every address, then the email cookie and 200 { sent: true }. */
async function started(run: PasswordRun, outcome: { readonly outcome: string; readonly challengeId?: string; readonly expiresAt?: number }, binding: string, address: string): Promise<Response> {
  if (outcome?.outcome !== "started" || typeof outcome.challengeId !== "string" || typeof outcome.expiresAt !== "number") {
    throw new Error("a challenge write gave an outcome the storage interface does not name");
  }
  const subject = await accountSubject(EMAIL_PROVIDER, address);
  const sealed = await sealEmailCookie(cookieContext(run), { id: outcome.challengeId, binding, subject }, outcome.expiresAt);
  return success({ sent: true }, [run.cookies.email(sealed)]);
}

/** One hit on a bucket; the refusal when it is full. */
async function hit(run: PasswordRun, bucket: "email_sign_up" | "password_sign_in_account" | "password_sign_in_address", subject: string, peek: boolean): Promise<Response | null> {
  const { limit, windowSeconds } = run.c.config.rateLimits[bucket];
  const answer = await run.storage.hitRateLimit(bucketKey(bucket, subject), limit, windowSeconds, peek);
  if (answer?.outcome === "rate_limited") return refuse(run.c, "rate_limited", answer.retryAfterSeconds);
  if (answer?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  return null;
}

/** The address of a body, normalised, or the refusal: 400 invalid_request with reason email_address. */
function addressOf(run: PasswordRun, given: string): string | Response {
  const address = normalizeEmail(given);
  return isEmailAddress(address) ? address : refuseFor(run, "email_address");
}

/**
 * POST {basePath}/email/sign-up with { email, password }. The body (400 invalid_request), the address (reason
 * email_address), the email_sign_up bucket per client, then email_send and email_recipient (429), the password rules
 * (400 with the reason), the hash, which every address pays for, and the sign_up challenge holding it. 200 { sent: true }
 * with the email cookie for every address; the job sends the code, or the existing_account_notice to an address that has
 * an account. Nothing exists until the code is verified at /email/verify or /email/verify-link.
 */
async function signUp(run: PasswordRun, request: Request): Promise<Response> {
  const body = await readStrings(request, ["email", "password"]);
  if (body === null) return refuse(run.c, "invalid_request");
  const address = addressOf(run, body.email as string);
  if (address instanceof Response) return address;
  const limited = (await hit(run, "email_sign_up", run.c.addressHash, false)) ?? (await countEmailSend(run.storage, run.c.config, run.c.addressHash, address));
  if (limited instanceof Response) return limited;
  if (limited !== null) return refuse(run.c, "rate_limited", limited.retryAfterSeconds);
  const refusal = await refusedPassword(run, body.password as string);
  if (refusal !== null) return refusal;
  const pendingPasswordHash = await hashPassword(body.password as string, run.pepper);
  const binding = newEmailBinding();
  return started(run, await run.storage.startEmailChallenge({ purpose: "sign_up", emailLower: address, binding, pendingPasswordHash }), binding, address);
}

/**
 * POST {basePath}/email/sign-in/password with { email, password }. The body (400 invalid_request), the address (reason
 * email_address), the two failure buckets peeked (429), the stored password read, and the password verified against it
 * or, for an address with none, against the dummy hash. A match signs in through the pipeline and answers as
 * POST {basePath}/token does. Anything else (an unknown address, a wrong password, a password that is off) counts one
 * failure in both buckets and answers 400 invalid_request with reason invalid_credentials.
 */
async function signInPassword(run: PasswordRun, request: Request): Promise<Response> {
  const body = await readStrings(request, ["email", "password"]);
  if (body === null) return refuse(run.c, "invalid_request");
  const address = addressOf(run, body.email as string);
  if (address instanceof Response) return address;
  const subject = await accountSubject(EMAIL_PROVIDER, address);
  const peeked = (await hit(run, "password_sign_in_address", run.c.addressHash, true)) ?? (await hit(run, "password_sign_in_account", subject, true));
  if (peeked !== null) return peeked;

  const stored = await run.storage.readPassword(address);
  if (stored?.outcome !== "found" && stored?.outcome !== "none") throw new Error("readPassword gave an outcome the storage interface does not name");
  // The same derivation for every address: against the stored value, or against the dummy hash for an address with none.
  const verified = await verifyPassword(body.password as string, stored.outcome === "found" ? stored.hash : DUMMY_PASSWORD_HASH, run.pepper);
  if (stored.outcome === "found" && verified.ok && !stored.disabled) {
    const rehash = verified.rehash ? await hashPassword(body.password as string, run.pepper) : null;
    const cookieHeader = request.headers.get("cookie");
    const candidates = await run.cookies.verifiedCandidates(cookieHeader, run.pipeline.macKey);
    const result = await issueSession(run.pipeline, {
      kind: "password_sign_in",
      accountId: stored.accountId,
      verifiedHash: stored.hash,
      rehash,
      accountSubject: subject,
      userAgent: boundUserAgent(request.headers.get("user-agent")),
      replaced: candidates.sessionId === null ? null : { sessionId: candidates.sessionId, candidates: candidates.candidates },
    });
    switch (result.kind) {
      case "issued":
        run.c.logger("password.signed_in");
        return success({ accessToken: result.accessToken, expiresAt: result.expiresAt }, [...result.setCookie]);
      case "transient":
        return result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code);
      case "refused":
        // The password changed or was turned off between the read and the sign-in: the same answer as a wrong one.
        return refuseFor(run, "invalid_credentials");
      default:
        return refuse(run.c, "unavailable");
    }
  }
  if (stored.outcome === "found" && !verified.ok) {
    const counted = await run.storage.recordPasswordFailure(stored.accountId, stored.hash);
    if (counted?.outcome === "recorded" && counted.disabled) run.c.logger("password.disabled");
  }
  const limited = (await hit(run, "password_sign_in_address", run.c.addressHash, false)) ?? (await hit(run, "password_sign_in_account", subject, false));
  if (limited !== null) return limited;
  return refuseFor(run, "invalid_credentials");
}

/**
 * POST {basePath}/email/reset/request with { email }. The body (400 invalid_request), the address (reason email_address),
 * email_send and email_recipient (429), then the reset challenge and the email cookie: 200 { sent: true } for every
 * address. The job sends the code only to an address with an email account whose user may sign in.
 */
async function resetRequest(run: PasswordRun, request: Request): Promise<Response> {
  const given = await readOne(request, "email");
  if (given === null) return refuse(run.c, "invalid_request");
  const address = addressOf(run, given);
  if (address instanceof Response) return address;
  const limited = await countEmailSend(run.storage, run.c.config, run.c.addressHash, address);
  if (limited !== null) return refuse(run.c, "rate_limited", limited.retryAfterSeconds);
  const binding = newEmailBinding();
  return started(run, await run.storage.startEmailChallenge({ purpose: "reset_password", emailLower: address, binding }), binding, address);
}

/**
 * POST {basePath}/email/reset/complete with { code, password }, in the browser whose email cookie names the reset
 * challenge. A malformed code, a missing or foreign cookie, and a wrong, used, voided or expired code are the one generic
 * refusal, 400 invalid_request; the password rules refuse with their reason before the code is compared, so a refused
 * password uses up no try. A right code sets the password, ends every other session of the user and signs this browser
 * in, answering as POST {basePath}/token does with the email cookie cleared. Nothing is sent.
 */
async function resetComplete(run: PasswordRun, request: Request): Promise<Response> {
  const body = await readStrings(request, ["code", "password"]);
  if (body === null || !isEmailCode(body.code)) return codeRefused(run, "malformed_input");
  const cookie = await openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
  if (cookie === null) return codeRefused(run, "cookie_refused");
  const refusal = await refusedPassword(run, body.password as string);
  if (refusal !== null) return refusal;
  const hash = await hashPassword(body.password as string, run.pepper);
  const codeHash = await emailCodeHash(run.emailKey, cookie.id, body.code as string);
  const candidates = await run.cookies.verifiedCandidates(request.headers.get("cookie"), run.pipeline.macKey);
  const result = await issueSession(run.pipeline, {
    kind: "password_reset",
    proof: { kind: "code", challengeId: cookie.id, binding: cookie.binding, codeHash, purposes: ["reset_password"] },
    hash,
    accountSubject: cookie.subject,
    userAgent: boundUserAgent(request.headers.get("user-agent")),
    replaced: candidates.sessionId === null ? null : { sessionId: candidates.sessionId, candidates: candidates.candidates },
  });
  switch (result.kind) {
    case "issued":
      run.c.logger("password.reset");
      return success({ accessToken: result.accessToken, expiresAt: result.expiresAt }, [...result.setCookie, run.cookies.clearEmail()]);
    case "refused":
      return codeRefused(run, "challenge_refused");
    case "transient":
      return result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code);
    default:
      return refuse(run.c, "unavailable");
  }
}

/** The caller of a signed-in password route, or the refusal: 401 unauthenticated or 401 session_ended. */
async function signedIn(run: PasswordRun, request: Request): Promise<Caller | Response> {
  const claims = await verifyBearer(request, run.c);
  if (claims === null) return refuse(run.c, "unauthenticated");
  const caller = await checkCaller(run.c, claims);
  return caller ?? refuse(run.c, "session_ended");
}

/**
 * POST {basePath}/email/password/change with { password }: sets or changes the signed-in user's password. The token and
 * the session, the body (400 invalid_request), a recent reverification (403 reverification_required, nothing written),
 * one self_service hit (429), the password rules (400 with the reason), then the hash. Every other session of the user
 * ends with reason credential_changed and the caller's stays. 200 { done: true }. A user with no email account is 400
 * invalid_request with reason no_email_account. No webhook is sent.
 */
async function passwordChange(run: PasswordRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const password = await readOne(request, "password");
  if (password === null) return refuse(run.c, "invalid_request");
  if (!recentlyVerified(run.c, caller, "emailPasswordChange")) return refuse(run.c, "reverification_required");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const refusal = await refusedPassword(run, password);
  if (refusal !== null) return refusal;
  const changed = await run.storage.changePassword(caller.sessionId, await hashPassword(password, run.pepper));
  switch (changed?.outcome) {
    case "set":
    case "changed":
      run.c.logger(changed.outcome === "set" ? "password.set" : "password.changed");
      return success({ done: true });
    case "no_email_account":
      return refuseFor(run, "no_email_account");
    case "not_live":
      return refuse(run.c, "session_ended");
    default:
      throw new Error("changePassword gave an outcome the storage interface does not name");
  }
}

/**
 * POST {basePath}/email/add with { email }: starts adding an address to the signed-in user. The token and the session,
 * the body (400 invalid_request), the address (reason email_address), a recent reverification (403), one self_service
 * hit, email_send and email_recipient (429), then the verify_address challenge and the email cookie: 200 { sent: true },
 * whoever holds the address; that is said only after the code proves the mailbox. A user who already has an email
 * address is 400 invalid_request with reason email_has_address.
 */
async function addAddress(run: PasswordRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const given = await readOne(request, "email");
  if (given === null) return refuse(run.c, "invalid_request");
  const address = addressOf(run, given);
  if (address instanceof Response) return address;
  if (!recentlyVerified(run.c, caller, "emailAdd")) return refuse(run.c, "reverification_required");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const sendLimited = await countEmailSend(run.storage, run.c.config, run.c.addressHash, address);
  if (sendLimited !== null) return refuse(run.c, "rate_limited", sendLimited.retryAfterSeconds);
  const binding = newEmailBinding();
  const outcome = await run.storage.startAddEmail(caller.userId, address, binding);
  if (outcome?.outcome === "has_email") return refuseFor(run, "email_has_address");
  if (outcome?.outcome === "user_not_found") return refuse(run.c, "session_ended");
  return started(run, outcome, binding, address);
}

/**
 * POST {basePath}/email/add/verify with { code }, signed in, in the browser whose email cookie names the challenge. The
 * token and the session, the code's form and the cookie (the generic 400 invalid_request), one self_service hit, then
 * the code. A right code adds the email account (200 { done: true }, the email cookie cleared) or, when another user
 * holds the address, answers 400 invalid_request with reason email_taken. Nothing is sent.
 */
async function addVerify(run: PasswordRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const code = await readOne(request, "code");
  if (code === null || !isEmailCode(code)) return codeRefused(run, "malformed_input");
  const cookie = await openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
  if (cookie === null) return codeRefused(run, "cookie_refused");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const codeHash = await emailCodeHash(run.emailKey, cookie.id, code);
  const added = await run.storage.completeAddEmail(
    { kind: "code", challengeId: cookie.id, binding: cookie.binding, codeHash, purposes: ["verify_address"] },
    caller.sessionId,
  );
  switch (added?.outcome) {
    case "added":
      run.c.logger("email.address_added");
      return success({ done: true }, [run.cookies.clearEmail()]);
    case "taken":
      return refuseFor(run, "email_taken");
    case "has_email":
      return refuseFor(run, "email_has_address");
    case "refused":
      return codeRefused(run, "challenge_refused");
    default:
      throw new Error("completeAddEmail gave an outcome the storage interface does not name");
  }
}

/** Runs one password route. A throw past the context check is 503 unavailable, as for every self-service route. */
export async function handlePassword(route: PasswordRouteName, request: Request, ctx: PasswordRouteContext): Promise<Response> {
  if (!PASSWORD_ROUTES.includes(route)) throw new TypeError("handlePassword: route must be one of the password route names");
  const run = readPasswordContext(request, ctx, route);
  return guarded(run.c, async () => {
    switch (route) {
      case "emailSignUp":
        return signUp(run, request);
      case "emailSignInPassword":
        return signInPassword(run, request);
      case "emailResetRequest":
        return resetRequest(run, request);
      case "emailResetComplete":
        return resetComplete(run, request);
      case "emailPasswordChange":
        return passwordChange(run, request);
      case "emailAdd":
        return addAddress(run, request);
      case "emailAddVerify":
        return addVerify(run, request);
    }
  });
}
