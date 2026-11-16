// SPDX-License-Identifier: MIT
// The email and password routes of ARC-0103 (review 15 sections 2 and 5), under {basePath}/email, all POST with fixed
// paths and everything in the JSON body, in the table only while emailAuth.password is true, apart from the two that
// add or change an address, which are listed while any email sign-in setting is (password, code or link):
//
//   POST /email/sign-up             { email, password }  only while emailAuth.signUp is true too; sends a code
//   POST /email/sign-in/password    { email, password }
//   POST /email/reset/request       { email }            sends a reset code
//   POST /email/reset/complete      { code, password }   in the browser that asked; signs it in
//   POST /email/password/change     { password }         signed in, with a recent reverification
//   POST /email/add                 { email }            signed in, with a recent reverification; sends a code
//   POST /email/add/verify          { code }             signed in, in the browser that asked
//   POST /email/reverify/password   { password }         signed in; confirms identity by the user's own password
//   POST /email/reverify/code       {}                   signed in; sends a code to the user's own address
//   POST /email/reverify/verify     { code }             signed in, in the browser that asked; completes that code
//   POST /username/sign-in          { username, password }  only while usernames.enabled is true (review 18 section 5)
//
// /email/reverify/code and /email/reverify/verify are listed with the two address routes, while any email sign-in setting
// is on, and hash nothing; /email/reverify/password with the other password routes (review 15 section 5, the five points
// found while the screens of gap 1 were drawn, point 1). The confirm-identity code is completed only at its own route,
// which takes only a reverify challenge of the presenting session; /email/verify takes sign-in purposes only (the third
// security review, point 2). Each ends in the reverify family's one write of lastVerifiedAt.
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
// peeked before: password_sign_in_account per address (kept as a hash) and password_sign_in_address per client address.
// Every refused sign-in then makes the same one storage operation, recordPasswordFailure, whatever the address (review 15
// section 5, the first security review, point 1): it hits both buckets and, for a wrong password for a real one, counts
// toward the 100 that turn it off, all inside that one operation, so the response time does not tell whether an
// address has a password.
//
// A new password (sign-up, reset, change) is checked by checkPassword: its length in code points and, with
// password.breachCheck on, the Pwned Passwords range check; a refusal is 400 invalid_request with the reason. Hashing
// runs here, never in storage, and only the finished hash crosses into storage. A reset checks its code first, and runs
// the rules and the hash only for a right one (point 2 of that review).
//
// Sign-in by username (review 18 section 5, section 12 points 1 and 2; ARC-0136) is a password sign-in: the same code
// below runs it, with the account bucket keyed by the username's hash in place of the address's, found or not, so a full
// bucket on one way in never changes the other's answers, while the per-password count of 100 failures stays shared. A
// name that fails the rule is answered at once with the same refusal, with no hash and no storage call; the rule is
// public, so the quick answer tells nothing.
//
// Nothing here logs, stores or returns a password, a hash, a code, a token, an address or a username: log lines name a
// cause by code.

import { answerReverified, callerRefresh } from "../selfservice/reverified.js";
import { boundUserAgent } from "../oauth/callback.js";
import { issueSession } from "../pipeline/index.js";
import { pendingAnswer } from "../second-factor/pending.js";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "../passwords/hash.js";
import { checkPassword } from "../passwords/rules.js";
import { checkUsername, isUsername, normalizeUsername } from "../usernames/rule.js";
import { accountSubject, bucketKey } from "../ratelimit/index.js";
import {
  type Caller,
  checkCaller,
  countSelfService,
  guarded,
  hasExactly,
  readJsonObject,
  recentlyVerified,
  refuse,
  success,
  verifyBearer,
  writtenOnce,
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

/** The storage operations the two address routes call besides the ones every email route has. */
export const ADD_EMAIL_STORAGE_OPERATIONS = Object.freeze(["startAddEmail", "completeAddEmail", "startReverifyCode", "reverifyWithCode"] as const satisfies readonly (keyof Storage)[]);

/** The storage operation /username/sign-in calls besides the password routes' (ARC-0136). */
export const USERNAME_SIGN_IN_STORAGE_OPERATIONS = Object.freeze(["readUsernameSignIn"] as const satisfies readonly (keyof Storage)[]);

/** The subject prefix of a username's password_sign_in_account key, beside the email provider's for an address. */
const USERNAME_SUBJECT = "username";

/** The storage operations the password routes call besides the ones every email route and the address routes have. */
export const PASSWORD_STORAGE_OPERATIONS = Object.freeze([
  "readPassword",
  "recordPasswordFailure",
  "checkResetCode",
  "passwordSignIn",
  "completePasswordReset",
  "changePassword",
  "reverifyWithPassword",
] as const satisfies readonly (keyof Storage)[]);

/**
 * The routes listed while any email sign-in setting is on, which hash nothing and so run without the pepper: the two that
 * add or change an address (the twelve readings, point 3) and the code that confirms identity, sent and completed (the
 * five points, point 1; the third security review, point 2).
 */
export const ADD_EMAIL_ROUTES = Object.freeze(["emailAdd", "emailAddVerify", "emailReverifyCode", "emailReverifyVerify"] as const);

/** The password routes, by the function each one runs. */
export const PASSWORD_ROUTES = Object.freeze([
  "emailSignUp",
  "emailSignInPassword",
  "emailResetRequest",
  "emailResetComplete",
  "emailPasswordChange",
  "emailAdd",
  "emailAddVerify",
  "emailReverifyPassword",
  "emailReverifyCode",
  "emailReverifyVerify",
  "usernameSignIn",
] as const);
export type PasswordRouteName = (typeof PASSWORD_ROUTES)[number];

/** What a password route takes besides an email route's context. */
export interface PasswordRouteContext extends EmailRouteContext {
  /**
   * The decoded EVO_AUTH_PASSWORD_PEPPER while emailAuth.password is true (createAuth refuses to start without it), else
   * null: the two address routes, which also run with passwords off, hash nothing.
   */
  readonly pepper: Uint8Array | null;
}

interface PasswordRun extends Omit<EmailRun, "storage"> {
  readonly storage: EmailRun["storage"] &
    Pick<Storage, (typeof PASSWORD_STORAGE_OPERATIONS)[number] | (typeof ADD_EMAIL_STORAGE_OPERATIONS)[number] | (typeof USERNAME_SIGN_IN_STORAGE_OPERATIONS)[number]>;
  readonly pepper: Uint8Array | null;
}

function readPasswordContext(request: unknown, ctx: PasswordRouteContext, route: PasswordRouteName): PasswordRun {
  const addOnly = (ADD_EMAIL_ROUTES as readonly string[]).includes(route);
  const operations = [
    ...EMAIL_STORAGE_OPERATIONS,
    ...ADD_EMAIL_STORAGE_OPERATIONS,
    ...(addOnly ? [] : PASSWORD_STORAGE_OPERATIONS),
    ...(route === "usernameSignIn" ? USERNAME_SIGN_IN_STORAGE_OPERATIONS : []),
  ];
  const run = readEmailContext(request, ctx, route, operations);
  const pepper: unknown = ctx.pepper;
  const valid = pepper instanceof Uint8Array && pepper.length > 0;
  if (addOnly ? pepper !== null && pepper !== undefined && !valid : !valid) {
    throw new TypeError(`${route}: ctx.pepper must be the decoded EVO_AUTH_PASSWORD_PEPPER`);
  }
  return { ...run, storage: run.storage as PasswordRun["storage"], pepper: valid ? (pepper as Uint8Array) : null };
}

/** The pepper of a route that hashes; readPasswordContext has made sure it is there. */
function pepperOf(run: PasswordRun): Uint8Array {
  if (run.pepper === null) throw new TypeError("a password route that hashes ran without the pepper");
  return run.pepper;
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

type PasswordBucket = "email_sign_up" | "password_sign_in_account" | "password_sign_in_address";

/** One hit on a bucket; the refusal when it is full. */
async function hit(run: PasswordRun, bucket: PasswordBucket, subject: string, peek: boolean): Promise<Response | null> {
  const { limit, windowSeconds } = run.c.config.rateLimits[bucket];
  const answer = await run.storage.hitRateLimit(bucketKey(bucket, subject), limit, windowSeconds, peek);
  if (answer?.outcome === "rate_limited") return refuse(run.c, "rate_limited", answer.retryAfterSeconds);
  if (answer?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  return null;
}

/** A bucket as recordPasswordFailure counts it: its key, limit and window. */
function failureBucket(run: PasswordRun, bucket: PasswordBucket, subject: string): { key: string; limit: number; windowSeconds: number } {
  const { limit, windowSeconds } = run.c.config.rateLimits[bucket];
  return { key: bucketKey(bucket, subject), limit, windowSeconds };
}

/** The address of a body, normalised, or the refusal: 400 invalid_request with reason email_address. */
function addressOf(run: PasswordRun, given: string): string | Response {
  const address = normalizeEmail(given);
  return isEmailAddress(address) ? address : refuseFor(run, "email_address");
}

/**
 * The body of POST /email/sign-up: exactly { email, password }, or, while usernames.enabled is on, { email, password,
 * username }, each a string written once; null for anything else, a username while usernames are off included (review
 * 18 section 12 point 11).
 */
async function readSignUpBody(run: PasswordRun, request: Request): Promise<{ email: string; password: string; username: string | null } | null> {
  const body = await readJsonObject(request);
  if (body === null || !writtenOnce(body)) return null;
  const withName = run.c.config.usernames.enabled && hasExactly(body.record, ["email", "password", "username"]);
  if (!withName && !hasExactly(body.record, ["email", "password"])) return null;
  const { email, password, username } = body.record;
  if (typeof email !== "string" || typeof password !== "string" || (withName && typeof username !== "string")) return null;
  return { email, password, username: withName ? (username as string) : null };
}

/**
 * POST {basePath}/email/sign-up with { email, password } and, while usernames.enabled is on, an optional username
 * (review 18 section 5, section 12 point 11; ARC-0137). The body (400 invalid_request, a username while usernames are off
 * included), the address (reason email_address), the username's rule (reason username_invalid) and the reserved list
 * (reason username_reserved), which are public rules and depend only on what was typed, so they come before any bucket
 * counts; then the email_sign_up bucket per client, email_send and email_recipient (429), the password rules (400 with
 * the reason), the hash, which every address pays for, and the sign_up challenge holding it and the lower-cased name.
 * 200 { sent: true } with the email cookie for every address and every name: nothing here reads by_username, so no answer
 * before the mailbox is proved says whether a name is taken. The job sends the code, or the existing_account_notice to an
 * address that has an account. Nothing exists until the code is verified at /email/verify or /email/verify-link, where
 * the name is set if it is free.
 */
async function signUp(run: PasswordRun, request: Request): Promise<Response> {
  const body = await readSignUpBody(run, request);
  if (body === null) return refuse(run.c, "invalid_request");
  const address = addressOf(run, body.email);
  if (address instanceof Response) return address;
  let pendingUsername: string | undefined;
  if (body.username !== null) {
    const checked = checkUsername(body.username, run.c.config.usernames.reserved);
    if (!checked.ok) return refuseFor(run, checked.reason);
    pendingUsername = checked.username;
  }
  const limited = (await hit(run, "email_sign_up", run.c.addressHash, false)) ?? (await countEmailSend(run.storage, run.c.config, run.c.addressHash, address));
  if (limited instanceof Response) return limited;
  if (limited !== null) return refuse(run.c, "rate_limited", limited.retryAfterSeconds);
  const refusal = await refusedPassword(run, body.password);
  if (refusal !== null) return refusal;
  const pendingPasswordHash = await hashPassword(body.password, pepperOf(run));
  const binding = newEmailBinding();
  const input = { purpose: "sign_up", emailLower: address, binding, pendingPasswordHash, ...(pendingUsername === undefined ? {} : { pendingUsername }) } as const;
  return started(run, await run.storage.startEmailChallenge(input), binding, address);
}

/**
 * POST {basePath}/email/sign-in/password with { email, password }. The body (400 invalid_request), the address (reason
 * email_address), the two failure buckets peeked (429), the stored password read, and the password verified against it
 * or, for an address with none, against the dummy hash. A match signs in through the pipeline and answers as
 * POST {basePath}/token does. Anything else (an unknown address, a wrong password, a password that is off) makes the one
 * storage operation recordPasswordFailure, the same for every address, which counts the failure in both buckets and,
 * for a wrong password, on the password itself; the answer is 400 invalid_request with reason invalid_credentials.
 */
async function signInPassword(run: PasswordRun, request: Request): Promise<Response> {
  const body = await readStrings(request, ["email", "password"]);
  if (body === null) return refuse(run.c, "invalid_request");
  const address = addressOf(run, body.email as string);
  if (address instanceof Response) return address;
  const subject = await accountSubject(EMAIL_PROVIDER, address);
  return passwordSignIn(run, request, body.password as string, subject, async () => {
    const stored = await run.storage.readPassword(address);
    if (stored?.outcome !== "found" && stored?.outcome !== "none") throw new Error("readPassword gave an outcome the storage interface does not name");
    return stored.outcome === "found" ? { ...stored, sessionSubject: async () => subject } : stored;
  });
}

/**
 * POST {basePath}/username/sign-in with { username, password } (review 18 section 5, section 12 points 1 and 2;
 * ARC-0136), listed only while usernames.enabled is true. The body (400 invalid_request); the name lower-cased, and a name
 * that fails the username rule answered at once with the refusal every failure gets, 400 invalid_request with reason
 * invalid_credentials, before any bucket, storage call or hash (point 2). Then the address route's own sign-in
 * (passwordSignIn) with password_sign_in_account keyed by the username's hash, found or not (point 1), and the read
 * readUsernameSignIn, which happens for every name: an unknown name, a wrong password and a turned-off password make the
 * same storage calls, the same derivation and the same answer, and a failure counts toward the shared 100. On success the
 * session is issued for the email account's subject, so sign_in_account counts the account once whichever way in.
 */
async function usernameSignIn(run: PasswordRun, request: Request): Promise<Response> {
  const body = await readStrings(request, ["username", "password"]);
  if (body === null) return refuse(run.c, "invalid_request");
  const username = normalizeUsername(body.username as string);
  if (!isUsername(username)) return refuseFor(run, "invalid_credentials");
  const subject = await accountSubject(USERNAME_SUBJECT, username);
  return passwordSignIn(run, request, body.password as string, subject, async () => {
    const stored = await run.storage.readUsernameSignIn(username);
    if (stored?.outcome === "none") return stored;
    if (stored?.outcome !== "found") throw new Error("readUsernameSignIn gave an outcome the storage interface does not name");
    const { accountId, hash, disabled, emailLower } = stored;
    // The email account's subject is made only once the password is right, so a found name does no extra work first.
    return { outcome: "found", accountId, hash, disabled, sessionSubject: () => accountSubject(EMAIL_PROVIDER, emailLower) };
  });
}

/** What a password sign-in read: the password to verify and how to name its account for the session, or none. */
type SignInRead =
  | { readonly outcome: "found"; readonly accountId: string; readonly hash: string; readonly disabled: boolean; readonly sessionSubject: () => Promise<string> }
  | { readonly outcome: "none" };

/**
 * The password sign-in both ways in share (ARC-0101, ARC-0136): the two failure buckets peeked, password_sign_in_account
 * by `bucketSubject` (the hash of the identifier typed), the read, and the password verified against the stored value
 * or, with none, against the dummy hash, so the same derivation runs either way. A match signs in through the pipeline
 * and answers as POST {basePath}/token does, or with the second step. Anything else makes the one storage operation
 * recordPasswordFailure, which counts the failure in both buckets and, for a wrong password, on the password itself.
 */
async function passwordSignIn(run: PasswordRun, request: Request, password: string, bucketSubject: string, read: () => Promise<SignInRead>): Promise<Response> {
  const peeked = (await hit(run, "password_sign_in_address", run.c.addressHash, true)) ?? (await hit(run, "password_sign_in_account", bucketSubject, true));
  if (peeked !== null) return peeked;

  const stored = await read();
  // The same derivation for every identifier: against the stored value, or against the dummy hash for one with none.
  const verified = await verifyPassword(password, stored.outcome === "found" ? stored.hash : DUMMY_PASSWORD_HASH, pepperOf(run));
  if (stored.outcome === "found" && verified.ok && !stored.disabled) {
    const subject = await stored.sessionSubject();
    const rehash = verified.rehash ? await hashPassword(password, pepperOf(run)) : null;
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
      case "pending":
        // A second step applies (ARC-0117): no token, only the pending cookie and the step, built as the GET builds it.
        run.c.logger("password.second_factor");
        return success({ secondFactor: pendingAnswer(result.pending) }, [...result.setCookie]);
      case "transient":
        return result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code);
      case "refused":
        // The password changed or was turned off between the read and the sign-in: the same answer as a wrong one.
        return refuseFor(run, "invalid_credentials");
      default:
        return refuse(run.c, "unavailable");
    }
  }
  // One storage operation for every refused sign-in, whatever the identifier: the same call, the same work.
  const failed = await run.storage.recordPasswordFailure(
    [failureBucket(run, "password_sign_in_address", run.c.addressHash), failureBucket(run, "password_sign_in_account", bucketSubject)],
    stored.outcome === "found" && !verified.ok ? { accountId: stored.accountId, verifiedHash: stored.hash } : null,
  );
  if (failed?.outcome !== "recorded") throw new Error("recordPasswordFailure gave an outcome the storage interface does not name");
  if (failed.disabled) run.c.logger("password.disabled");
  if (failed.retryAfterSeconds !== null) return refuse(run.c, "rate_limited", failed.retryAfterSeconds);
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
 * challenge. Check first, hash after (review 15 section 5, the first security review, point 2): the cookie's binding,
 * that the challenge is live, then the code, in one storage operation (checkResetCode); a malformed code, a missing or
 * foreign cookie, and a wrong, used, voided or expired code are the one generic refusal, 400 invalid_request, and run
 * neither the breach check nor the hash. Only for a right code do the password rules run; a refusal with their reason
 * uses up one of the challenge's 5 attempts, so even a right code cannot drive unlimited breach checks or hashes. Then
 * the hash, and the completing operation sets the password, ends every other session of the user and signs this browser
 * in, answering as POST {basePath}/token does with the email cookie cleared. Nothing is sent.
 */
async function resetComplete(run: PasswordRun, request: Request): Promise<Response> {
  const body = await readStrings(request, ["code", "password"]);
  if (body === null || !isEmailCode(body.code)) return codeRefused(run, "malformed_input");
  const cookie = await openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
  if (cookie === null) return codeRefused(run, "cookie_refused");
  const codeHash = await emailCodeHash(run.emailKey, cookie.id, body.code as string);
  const proof = { kind: "code", challengeId: cookie.id, binding: cookie.binding, codeHash, purposes: ["reset_password"] } as const;
  const checked = await run.storage.checkResetCode(proof, false);
  if (checked?.outcome === "refused") return codeRefused(run, "challenge_refused");
  if (checked?.outcome !== "valid") throw new Error("checkResetCode gave an outcome the storage interface does not name");
  const refusal = await refusedPassword(run, body.password as string);
  if (refusal !== null) {
    await run.storage.checkResetCode(proof, true);
    return refusal;
  }
  const hash = await hashPassword(body.password as string, pepperOf(run));
  const candidates = await run.cookies.verifiedCandidates(request.headers.get("cookie"), run.pipeline.macKey);
  const result = await issueSession(run.pipeline, {
    kind: "password_reset",
    proof,
    hash,
    accountSubject: cookie.subject,
    userAgent: boundUserAgent(request.headers.get("user-agent")),
    replaced: candidates.sessionId === null ? null : { sessionId: candidates.sessionId, candidates: candidates.candidates },
  });
  switch (result.kind) {
    case "issued":
      run.c.logger("password.reset");
      return success({ accessToken: result.accessToken, expiresAt: result.expiresAt }, [...result.setCookie, run.cookies.clearEmail()]);
    case "pending":
      // The password is saved and the other sessions ended; this browser is signed in only after the second step
      // (review 16 section 14 point 12).
      run.c.logger("password.reset_second_factor");
      return success({ secondFactor: pendingAnswer(result.pending) }, [...result.setCookie, run.cookies.clearEmail()]);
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
 * one self_service hit (429), the password rules (400 with the reason), then the hash. The storage operation checks the
 * reverification again and uses it up with the password write, so of two changes sent together on one reverification
 * the second is 403 reverification_required. Every other session of the user ends with reason credential_changed and
 * the caller's stays. 200 { done: true }. A user with no email account is 400 invalid_request with reason
 * no_email_account. No webhook is sent.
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
  const changed = await run.storage.changePassword(caller.sessionId, await hashPassword(password, pepperOf(run)), run.c.config.reverification.maxAgeSeconds);
  switch (changed?.outcome) {
    case "set":
    case "changed":
      run.c.logger(changed.outcome === "set" ? "password.set" : "password.changed");
      return success({ done: true });
    case "no_email_account":
      return refuseFor(run, "no_email_account");
    case "not_live":
      return refuse(run.c, "session_ended");
    case "reverification_required":
      return refuse(run.c, "reverification_required");
    default:
      throw new Error("changePassword gave an outcome the storage interface does not name");
  }
}

/**
 * POST {basePath}/email/add with { email }: starts adding an address to the signed-in user, or changing the one they
 * have (review 15 section 5, the twelve readings, point 1). The token and the session, the body (400 invalid_request),
 * the address (reason email_address), a recent reverification (403), one self_service hit, email_send and
 * email_recipient (429), then the verify_address challenge, bound to this session, and the email cookie: 200
 * { sent: true }, whoever holds the address; that is said only after the code proves the mailbox. The storage operation
 * that starts the challenge checks the reverification again and uses it up, and voids the user's earlier address
 * change, so a second add needs a fresh reverification (403 reverification_required, nothing started).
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
  const outcome = await run.storage.startAddEmail(caller.sessionId, address, binding, run.c.config.reverification.maxAgeSeconds);
  if (outcome?.outcome === "user_not_found") return refuse(run.c, "session_ended");
  if (outcome?.outcome === "reverification_required") return refuse(run.c, "reverification_required");
  return started(run, outcome, binding, address);
}

/**
 * POST {basePath}/email/add/verify with { code }, signed in, in the browser whose email cookie names the challenge, and
 * in the session that started it: no re-verification is checked here, since /email/add asked for it and only that
 * session can complete the challenge (the twelve readings, point 8). The token and the session, the code's form and the
 * cookie (the generic 400 invalid_request), one self_service hit, then the code; nothing is hashed. A right code adds
 * the email account, or changes the user's address (the password moves to it and the user's other sessions end), 200
 * { done: true } with the email cookie cleared; when another user holds the address it answers 400 invalid_request with
 * reason email_taken. Nothing is sent.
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
    case "changed":
      run.c.logger(added.outcome === "added" ? "email.address_added" : "email.address_changed");
      return success({ done: true }, [run.cookies.clearEmail()]);
    case "taken":
      return refuseFor(run, "email_taken");
    case "refused":
      return codeRefused(run, "challenge_refused");
    default:
      throw new Error("completeAddEmail gave an outcome the storage interface does not name");
  }
}

/** The address of the signed-in user's email account, from getSelf; null when they have none. */
async function ownAddress(run: PasswordRun, caller: Caller): Promise<string | null | Response> {
  const self = await run.storage.getSelf(caller.sessionId);
  if (self?.outcome !== "found" || self.user.id !== caller.userId) return refuse(run.c, "session_ended");
  return self.accounts.find((account) => account.provider === EMAIL_PROVIDER)?.providerUserId ?? null;
}

/**
 * POST {basePath}/email/reverify/password with { password }: confirms the signed-in user's identity by the password of
 * their own email account (review 15 section 5, the five points found while the screens of gap 1 were drawn, point 1).
 * The token and the session (401), the body (400 invalid_request), the user's address (getSelf), the two failure buckets
 * peeked as sign-in peeks them (429), the stored password read, and the password verified against it or, for a user
 * with none, against the dummy hash. A right password that is not turned off stamps the session through the reverify
 * family (reverifyWithPassword): 200 { done: true, accessToken, expiresAt } with the rotation's cookies, the token
 * carrying the new vat (reverified.ts; a refresh cookie of the caller's own session is checked after the body, 401
 * invalid_refresh without one). While secondFactor.enabled is on, a user with a second factor is refused there (ARC-0120). Anything else, a turned-off password included, makes the one
 * storage operation of a refused sign-in, recordPasswordFailure, which counts toward the 100 for a wrong one, and answers
 * the generic 400 invalid_request with reason invalid_credentials.
 */
async function reverifyPassword(run: PasswordRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const password = await readOne(request, "password");
  if (password === null) return refuse(run.c, "invalid_request");
  const candidates = await callerRefresh(run.c, run, request, caller.sessionId);
  if (candidates instanceof Response) return candidates;
  const address = await ownAddress(run, caller);
  if (address instanceof Response) return address;
  const subject = address === null ? null : await accountSubject(EMAIL_PROVIDER, address);
  const peeked =
    (await hit(run, "password_sign_in_address", run.c.addressHash, true)) ?? (subject === null ? null : await hit(run, "password_sign_in_account", subject, true));
  if (peeked !== null) return peeked;

  const stored = address === null ? ({ outcome: "none" } as const) : await run.storage.readPassword(address);
  if (stored?.outcome !== "found" && stored?.outcome !== "none") throw new Error("readPassword gave an outcome the storage interface does not name");
  const verified = await verifyPassword(password, stored.outcome === "found" ? stored.hash : DUMMY_PASSWORD_HASH, pepperOf(run));
  if (stored.outcome === "found" && verified.ok && !stored.disabled) {
    const outcome = await run.storage.reverifyWithPassword(caller.sessionId, stored.accountId, stored.hash);
    if (outcome?.outcome === "reverified") {
      run.c.logger("password.reverified");
      return answerReverified(run.c, run, caller.sessionId, candidates);
    }
    if (outcome?.outcome !== "refused") throw new Error("reverifyWithPassword gave an outcome the storage interface does not name");
    // The password changed or was turned off between the read and the stamp: the same answer as a wrong one.
    return refuseFor(run, "invalid_credentials");
  }
  // The one storage operation of a refused password sign-in, the same call.
  const buckets = [
    failureBucket(run, "password_sign_in_address", run.c.addressHash),
    ...(subject === null ? [] : [failureBucket(run, "password_sign_in_account", subject)]),
  ];
  const failed = await run.storage.recordPasswordFailure(
    buckets,
    stored.outcome === "found" && !verified.ok ? { accountId: stored.accountId, verifiedHash: stored.hash } : null,
  );
  if (failed?.outcome !== "recorded") throw new Error("recordPasswordFailure gave an outcome the storage interface does not name");
  if (failed.disabled) run.c.logger("password.disabled");
  if (failed.retryAfterSeconds !== null) return refuse(run.c, "rate_limited", failed.retryAfterSeconds);
  return refuseFor(run, "invalid_credentials");
}

/**
 * POST {basePath}/email/reverify/code with {}: sends a code to the signed-in user's own address through the email job, as
 * purpose reverify, bound to this session (the five points, point 1); offered whether or not a password is set. The
 * token and the session (401), the body (400 invalid_request), the user's address (getSelf; none is 400 invalid_request
 * with reason no_email_account), email_send and email_recipient (429), then the challenge and the email cookie:
 * 200 { sent: true }. POST /email/reverify/verify completes it, with 5 attempts.
 */
async function reverifyCode(run: PasswordRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  if ((await readStrings(request, [])) === null) return refuse(run.c, "invalid_request");
  const address = await ownAddress(run, caller);
  if (address instanceof Response) return address;
  if (address === null) return refuseFor(run, "no_email_account");
  const limited = await countEmailSend(run.storage, run.c.config, run.c.addressHash, address);
  if (limited !== null) return refuse(run.c, "rate_limited", limited.retryAfterSeconds);
  const binding = newEmailBinding();
  const outcome = await run.storage.startReverifyCode(caller.sessionId, address, binding);
  if (outcome?.outcome === "not_live") return refuse(run.c, "session_ended");
  if (outcome?.outcome === "no_email_account") return refuseFor(run, "no_email_account");
  return started(run, outcome, binding, address);
}

/**
 * POST {basePath}/email/reverify/verify with { code }: completes the code of /email/reverify/code (review 15 section 5,
 * the third security review, point 2). The token and the session (401), the code's form and the email cookie (the
 * generic 400 invalid_request), then reverifyWithCode, which takes only a reverify challenge this very session started
 * and stamps the session through the reverify family: 200 { done: true, accessToken, expiresAt } with the rotation's
 * cookies and the email cookie cleared (reverified.ts; 401 invalid_refresh without a refresh cookie of the caller's own
 * session, checked before the code). While secondFactor.enabled is on, a user with a second factor is refused (ARC-0120). Every failure of
 * the code, a sign-in challenge's included, is the generic refusal; nobody is signed in.
 */
async function reverifyVerify(run: PasswordRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const code = await readOne(request, "code");
  if (code === null || !isEmailCode(code)) return codeRefused(run, "malformed_input");
  const cookie = await openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
  if (cookie === null) return codeRefused(run, "cookie_refused");
  const candidates = await callerRefresh(run.c, run, request, caller.sessionId);
  if (candidates instanceof Response) return candidates;
  const codeHash = await emailCodeHash(run.emailKey, cookie.id, code);
  const outcome = await run.storage.reverifyWithCode({ kind: "code", challengeId: cookie.id, binding: cookie.binding, codeHash, purposes: ["reverify"] }, caller.sessionId);
  if (outcome?.outcome === "reverified") {
    run.c.logger("email.reverified");
    return answerReverified(run.c, run, caller.sessionId, candidates, [run.cookies.clearEmail()]);
  }
  if (outcome?.outcome !== "refused") throw new Error("reverifyWithCode gave an outcome the storage interface does not name");
  return codeRefused(run, "challenge_refused");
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
      case "emailReverifyPassword":
        return reverifyPassword(run, request);
      case "emailReverifyCode":
        return reverifyCode(run, request);
      case "emailReverifyVerify":
        return reverifyVerify(run, request);
      case "usernameSignIn":
        return usernameSignIn(run, request);
    }
  });
}
