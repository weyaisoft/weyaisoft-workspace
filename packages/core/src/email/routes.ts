// SPDX-License-Identifier: MIT
// The email code and link routes of ARC-0097 (review 15 sections 1 and 5), under {basePath}/email, all POST with fixed
// paths and everything in the JSON body:
//
//   POST /email/sign-in/code    { email }   starts a challenge whose email job sends one message with the code and
//                                           the link; in the table while emailAuth.code or emailAuth.link is true
//   POST /email/verify          { code }    the code typed in the browser that asked; while emailAuth.code is true, or
//                                           while a password sign-up's code needs it; sign-in purposes only, and any
//                                           bearer token is ignored (the confirm-identity code has its own route,
//                                           /email/reverify/verify, review 15 section 5, the third security review, point 2)
//   POST /email/verify-link     { token }   the link page's button; while emailAuth.link is true
//
// The fetch handler has already matched the path and refused a POST with a missing, null or unlisted Origin.
//
// /email/sign-in/code reads the body, normalises the address, counts email_send for the client address and
// email_recipient for the address (refused with 429 before anything is written), makes the binding, commits
// startEmailChallenge, which voids the address's earlier challenge, writes the row without hashes and schedules the
// email job with the row's id, and answers 200 { sent: true } with the sealed email cookie. It never reads the account
// and never waits for a message: the job decides whether one is sent, makes the code and the link and calls the sender
// after the answer has gone (email/job.ts). Every address runs this same code with the same storage calls, so neither
// the answer nor its timing tells which addresses have accounts (review 15 section 5, the code route's timing).
//
// /email/verify and /email/verify-link sign in through the signing pipeline (completeEmailSignIn), so a session is made
// as a provider sign-in makes one, and answer as POST {basePath}/token does: 200 { accessToken, expiresAt } with the
// session, refresh and uat cookies, and the email cookie cleared. Every failure of a code or a link is the same generic
// refusal, 400 invalid_request: a missing or foreign cookie, a malformed code, a wrong, used, replaced, voided or expired
// one. A link whose challenge is live but whose cookie this browser does not hold answers 400 invalid_request with the
// reason email_other_browser, so the page can say to open the link where the address was asked for, or type the code
// there; it signs nobody in. An address that is not one answers 400 invalid_request with the reason email_address.
//
// Nothing here logs, stores or returns a code, a token, a link or an address: the log lines name a cause by code.

import { accountSubject } from "../ratelimit/index.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { boundUserAgent } from "../oauth/callback.js";
import { type PipelineContext, issueSession } from "../pipeline/index.js";
import { pendingAnswer } from "../second-factor/pending.js";
import type { Storage } from "../storage/index.js";
import type { EmailProof } from "../storage/operations.js";
import { EMAIL_PROVIDER } from "../storage/flows/email.js";
import type { EmailChallengePurpose } from "../storage/records.js";
import {
  type Context,
  type SelfServiceContext,
  type SelfServiceStorage,
  SELF_SERVICE_CACHE_CONTROL,
  guarded,
  hasExactly,
  readContext,
  readJsonObject,
  refuse,
  success,
  writtenOnce,
} from "../selfservice/index.js";
import { isEmailAddress, normalizeEmail } from "./address.js";
import {
  type EmailCookieContext,
  emailCodeHash,
  emailLinkHash,
  isEmailCode,
  isEmailLinkToken,
  newEmailBinding,
  openEmailCookie,
  sealEmailCookie,
} from "./challenge.js";
import { countEmailSend } from "./limits.js";

export { countEmailSend } from "./limits.js";

/** The storage operations the email routes call besides the ones every self-service route has. */
export const EMAIL_STORAGE_OPERATIONS = Object.freeze(["startEmailChallenge", "completeEmailSignIn"] as const satisfies readonly (keyof Storage)[]);

export type EmailStorage = SelfServiceStorage & Pick<Storage, (typeof EMAIL_STORAGE_OPERATIONS)[number]>;

/** The email routes, by the function each one runs. */
export const EMAIL_ROUTES = Object.freeze(["emailSignInCode", "emailVerify", "emailVerifyLink"] as const);
export type EmailRouteName = (typeof EMAIL_ROUTES)[number];

/** What an email route takes besides the request. */
export interface EmailRouteContext extends SelfServiceContext {
  readonly storage: EmailStorage;
  /** createCookies(config): the email cookie, the refresh candidates of a sign-in. */
  readonly cookies: AuthCookieJar;
  /** deriveOAuthFlowKey(secrets.masterSecret()): the key the email cookie is sealed with, under its own name. */
  readonly flowKey: CryptoKey;
  /** deriveEmailChallengeKey(secrets.masterSecret()): the key codes and link tokens are hashed with. */
  readonly emailKey: CryptoKey;
  /** The signing pipeline's context for this request. */
  readonly pipeline: PipelineContext;
}

/**
 * The plain refusals a person can act on, sent beside invalid_request as `reason`. The password routes add theirs: the
 * one answer for an unknown address and a wrong password, why a new password was refused (as NIST asks), and what an
 * added address ran into.
 */
export type EmailRefusalReason =
  | "email_address"
  | "email_other_browser"
  | "invalid_credentials"
  | "password_too_short"
  | "password_too_long"
  | "password_breached"
  | "email_taken"
  | "no_email_account"
  | "username_invalid"
  | "username_reserved";

/** One email route's request, once the context is checked. */
export interface EmailRun {
  readonly c: Context;
  readonly storage: EmailStorage;
  readonly cookies: AuthCookieJar;
  readonly flowKey: CryptoKey;
  readonly emailKey: CryptoKey;
  readonly pipeline: PipelineContext;
}

function fault(route: string, member: string, what: string): TypeError {
  return new TypeError(`${route}: ${member} must be ${what}`);
}

/** Checks the context of an email route; `operations` are the storage operations it needs besides the shared ones. */
export function readEmailContext(request: unknown, ctx: EmailRouteContext, route: string, operations: readonly string[] = EMAIL_STORAGE_OPERATIONS): EmailRun {
  const c = readContext(request, ctx, route, operations);
  const cookies: unknown = ctx.cookies;
  const flowKey: unknown = ctx.flowKey;
  const emailKey: unknown = ctx.emailKey;
  const pipeline: unknown = ctx.pipeline;
  for (const name of ["read", "email", "clearEmail", "verifiedCandidates"] as const) {
    if (typeof (cookies as Record<string, unknown>)[name] !== "function") throw fault(route, `ctx.cookies.${name}`, "a function");
  }
  if (!(flowKey instanceof CryptoKey) || flowKey.algorithm.name !== "AES-GCM") throw fault(route, "ctx.flowKey", "the key from deriveOAuthFlowKey");
  if (!(emailKey instanceof CryptoKey) || emailKey.algorithm.name !== "HMAC") throw fault(route, "ctx.emailKey", "the key from deriveEmailChallengeKey");
  if (pipeline === null || typeof pipeline !== "object") throw fault(route, "ctx.pipeline", "the signing pipeline's context");
  return {
    c,
    storage: c.storage as EmailStorage,
    cookies: cookies as AuthCookieJar,
    flowKey,
    emailKey,
    pipeline: pipeline as PipelineContext,
  };
}

export function cookieContext(run: EmailRun): EmailCookieContext {
  const nowMs: unknown = run.c.clock();
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) throw new TypeError("email: ctx.clock must return milliseconds");
  return { key: run.flowKey, cookieName: run.cookies.names.email, nowMs };
}

/** A plain refusal the person can act on: 400 invalid_request with a reason, logged by the reason alone. */
export function refuseFor(run: EmailRun, reason: EmailRefusalReason): Response {
  run.c.logger(`email.${reason}`, "invalid_request");
  return new Response(JSON.stringify({ error: "invalid_request", reason }), {
    status: 400,
    headers: { "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL },
  });
}

/** The generic refusal of a code or link, logged by the cause's code alone. */
export function codeRefused(run: EmailRun, cause: string): Response {
  run.c.logger(`email.${cause}`, "invalid_request");
  return refuse(run.c, "invalid_request");
}

/** Reads a body of exactly one string member, written once; null for anything else. */
export async function readOne(request: Request, name: string): Promise<string | null> {
  const strings = await readStrings(request, [name]);
  return strings === null ? null : (strings[name] as string);
}

/** Reads a body of exactly these string members, each written once; null for anything else. */
export async function readStrings(request: Request, names: readonly string[]): Promise<Readonly<Record<string, string>> | null> {
  const body = await readJsonObject(request);
  if (body === null || !hasExactly(body.record, names) || !writtenOnce(body)) return null;
  const values: Record<string, string> = {};
  for (const name of names) {
    const value = body.record[name];
    if (typeof value !== "string") return null;
    values[name] = value;
  }
  return values;
}

/**
 * POST {basePath}/email/sign-in/code with { email }. The body (400 invalid_request) and the address (400 with reason
 * email_address); email_send and email_recipient (429); then the challenge, which schedules the email job, and the
 * cookie. 200 { sent: true } with the email cookie for every address: nothing here reads the account or waits on a send.
 */
async function signInCode(run: EmailRun, request: Request): Promise<Response> {
  const given = await readOne(request, "email");
  if (given === null) return refuse(run.c, "invalid_request");
  const address = normalizeEmail(given);
  if (!isEmailAddress(address)) return refuseFor(run, "email_address");
  const limited = await countEmailSend(run.storage, run.c.config, run.c.addressHash, address);
  if (limited !== null) return refuse(run.c, "rate_limited", limited.retryAfterSeconds);
  const subject = await accountSubject(EMAIL_PROVIDER, address);
  const binding = newEmailBinding();
  const started = await run.storage.startEmailChallenge({ purpose: "sign_in", emailLower: address, binding });
  if (started?.outcome !== "started") throw new Error("startEmailChallenge gave an outcome the storage interface does not name");
  const sealed = await sealEmailCookie(cookieContext(run), { id: started.challengeId, binding, subject }, started.expiresAt);
  return success({ sent: true }, [run.cookies.email(sealed)]);
}

/**
 * The challenge purposes whose message carries a code (`code`) or a link (`link`) under these settings: the ones
 * /email/verify and /email/verify-link accept (review 15 section 5, records pass 29). A sign-in message carries a code
 * while emailAuth.code is on and a link while emailAuth.link is. A password sign-up's message (while emailAuth.password
 * and emailAuth.signUp are both on) always carries a code, and a link while emailAuth.link is on. A reset and an added
 * address are completed by their own routes, never here. The routes and storage keep the one rule, that a challenge of
 * any other purpose is refused.
 */
export function emailProofPurposes(config: Context["config"], kind: "code" | "link"): readonly EmailChallengePurpose[] {
  const purposes: EmailChallengePurpose[] = [];
  if (kind === "code" ? config.emailAuth.code : config.emailAuth.link) purposes.push("sign_in");
  if (config.emailAuth.password && config.emailAuth.signUp && (kind === "code" || config.emailAuth.link)) purposes.push("sign_up");
  return Object.freeze(purposes);
}

/** Signs in through the pipeline with the proof, and answers as POST {basePath}/token does. */
async function signInWith(run: EmailRun, request: Request, proof: EmailProof, subject: string | null): Promise<Response> {
  const cookieHeader = request.headers.get("cookie");
  const verified = await run.cookies.verifiedCandidates(cookieHeader, run.pipeline.macKey);
  const result = await issueSession(run.pipeline, {
    kind: "email_sign_in",
    proof,
    signUp: run.c.config.emailAuth.signUp,
    usernames: run.c.config.usernames.enabled,
    accountSubject: subject,
    userAgent: boundUserAgent(request.headers.get("user-agent")),
    replaced: verified.sessionId === null ? null : { sessionId: verified.sessionId, candidates: verified.candidates },
  });
  // A password sign-up whose chosen name was taken at completion (review 18 section 5, section 12 point 7; ARC-0137):
  // only someone who has just proved the mailbox gets this member, in either answer shape.
  const taken = result.kind === "issued" || result.kind === "pending" ? result.usernameTaken === true : false;
  switch (result.kind) {
    case "issued":
      run.c.logger("email.signed_in");
      return success(
        { accessToken: result.accessToken, expiresAt: result.expiresAt, ...(taken ? { usernameTaken: true } : {}) },
        [...result.setCookie, run.cookies.clearEmail()],
      );
    case "pending":
      // A second step applies (ARC-0117): the code or link is used up, and the answer carries the step, built as the GET
      // builds it, with the pending cookie and no token. A taken name rides inside the step, which the page keeps in its
      // step handoff until the step is passed (ARC-0137).
      run.c.logger("email.second_factor");
      return success(
        { secondFactor: { ...pendingAnswer(result.pending), ...(taken ? { usernameTaken: true } : {}) } },
        [...result.setCookie, run.cookies.clearEmail()],
      );
    case "refused":
      return result.reason === "other_browser" ? refuseFor(run, "email_other_browser") : codeRefused(run, "challenge_refused");
    case "transient":
      return result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code);
    default:
      // A sign-in has no terminal result; anything else sets no cookie.
      return refuse(run.c, "unavailable");
  }
}

/**
 * POST {basePath}/email/verify with { code }: the code against the challenge this browser's email cookie names, for the
 * sign-in purposes only (emailProofPurposes). Any Authorization header is ignored: a signed-in browser's bearer token
 * never turns this into another kind of code (review 15 section 5, the third security review, point 2).
 */
async function verifyCode(run: EmailRun, request: Request): Promise<Response> {
  const code = await readOne(request, "code");
  if (code === null || !isEmailCode(code)) return codeRefused(run, "malformed_input");
  const cookie = await openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
  if (cookie === null) return codeRefused(run, "cookie_refused");
  const codeHash = await emailCodeHash(run.emailKey, cookie.id, code);
  const purposes = emailProofPurposes(run.c.config, "code");
  return signInWith(run, request, { kind: "code", challengeId: cookie.id, binding: cookie.binding, codeHash, purposes }, cookie.subject);
}

/** POST {basePath}/email/verify-link with { token }: the link's token, completed only in the browser that asked. */
async function verifyLink(run: EmailRun, request: Request): Promise<Response> {
  const token = await readOne(request, "token");
  if (token === null || !isEmailLinkToken(token)) return codeRefused(run, "malformed_input");
  const cookie = await openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
  const linkHash = await emailLinkHash(run.emailKey, token);
  const purposes = emailProofPurposes(run.c.config, "link");
  return signInWith(run, request, { kind: "link", linkHash, binding: cookie?.binding ?? null, purposes }, cookie?.subject ?? null);
}

/** Runs one email route. A throw past the context check is 503 unavailable, as for every self-service route. */
export async function handleEmail(route: EmailRouteName, request: Request, ctx: EmailRouteContext): Promise<Response> {
  if (!EMAIL_ROUTES.includes(route)) throw fault("handleEmail", "route", "one of the email route names");
  const run = readEmailContext(request, ctx, route);
  return guarded(run.c, async () => {
    switch (route) {
      case "emailSignInCode":
        return signInCode(run, request);
      case "emailVerify":
        return verifyCode(run, request);
      case "emailVerifyLink":
        return verifyLink(run, request);
    }
  });
}
