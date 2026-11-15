// SPDX-License-Identifier: MIT
// The email code and link routes of ARC-0097 (review 15 sections 1 and 5), under {basePath}/email, all POST with fixed
// paths and everything in the JSON body:
//
//   POST /email/sign-in/code    { email }   sends one message with the code and the link; in the table while
//                                           emailAuth.code or emailAuth.link is true
//   POST /email/verify          { code }    the code typed in the browser that asked; while emailAuth.code is true
//   POST /email/verify-link     { token }   the link page's button; while emailAuth.link is true
//
// The fetch handler has already matched the path and refused a POST with a missing, null or unlisted Origin.
//
// /email/sign-in/code reads the body, normalises the address, counts email_send for the client address and
// email_recipient for the address's hash (refused with 429 before anything is written or sent), makes the code, the
// link token and the binding and hashes them with the email-challenge key, then commits startEmailChallenge, sets the
// sealed email cookie, and only then sends the message, when the operation says to. A known and an unknown address run
// this same code, and the answer, 200 { sent: true } with the cookie, is the same for both (review 15 section 5 ruling 1).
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
import type { Storage } from "../storage/index.js";
import type { EmailProof } from "../storage/operations.js";
import { EMAIL_PROVIDER } from "../storage/flows/email.js";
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
  EMAIL_LINK_PARAMETER,
  type EmailCookieContext,
  absoluteLink,
  emailCodeHash,
  emailLinkHash,
  isEmailCode,
  isEmailLinkToken,
  newEmailBinding,
  newEmailCode,
  newEmailLinkToken,
  openEmailCookie,
  sealEmailCookie,
} from "./challenge.js";
import { type EmailSender, buildEmailMessage, siteNameOf } from "./message.js";
import { countEmailSend } from "./limits.js";
import { deliverEmail } from "./send.js";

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
  /** The sender for this request: email.sender, or what the host adapter gave for it (on Convex, the app's action). */
  readonly sendEmail: EmailSender | undefined;
}

/** The plain refusals a person can act on, sent beside invalid_request as `reason`. */
export type EmailRefusalReason = "email_address" | "email_other_browser";

interface EmailRun {
  readonly c: Context;
  readonly storage: EmailStorage;
  readonly cookies: AuthCookieJar;
  readonly flowKey: CryptoKey;
  readonly emailKey: CryptoKey;
  readonly pipeline: PipelineContext;
  readonly sendEmail: EmailSender | undefined;
}

function fault(route: string, member: string, what: string): TypeError {
  return new TypeError(`${route}: ${member} must be ${what}`);
}

function readEmailContext(request: unknown, ctx: EmailRouteContext, route: string): EmailRun {
  const c = readContext(request, ctx, route, EMAIL_STORAGE_OPERATIONS);
  const cookies: unknown = ctx.cookies;
  const flowKey: unknown = ctx.flowKey;
  const emailKey: unknown = ctx.emailKey;
  const pipeline: unknown = ctx.pipeline;
  const sendEmail: unknown = ctx.sendEmail;
  for (const name of ["read", "email", "clearEmail", "verifiedCandidates"] as const) {
    if (typeof (cookies as Record<string, unknown>)[name] !== "function") throw fault(route, `ctx.cookies.${name}`, "a function");
  }
  if (!(flowKey instanceof CryptoKey) || flowKey.algorithm.name !== "AES-GCM") throw fault(route, "ctx.flowKey", "the key from deriveOAuthFlowKey");
  if (!(emailKey instanceof CryptoKey) || emailKey.algorithm.name !== "HMAC") throw fault(route, "ctx.emailKey", "the key from deriveEmailChallengeKey");
  if (pipeline === null || typeof pipeline !== "object") throw fault(route, "ctx.pipeline", "the signing pipeline's context");
  if (sendEmail !== undefined && typeof sendEmail !== "function") throw fault(route, "ctx.sendEmail", "a function or undefined");
  return {
    c,
    storage: c.storage as EmailStorage,
    cookies: cookies as AuthCookieJar,
    flowKey,
    emailKey,
    pipeline: pipeline as PipelineContext,
    sendEmail: sendEmail as EmailSender | undefined,
  };
}

function cookieContext(run: EmailRun): EmailCookieContext {
  const nowMs: unknown = run.c.clock();
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) throw new TypeError("email: ctx.clock must return milliseconds");
  return { key: run.flowKey, cookieName: run.cookies.names.email, nowMs };
}

/** A plain refusal the person can act on: 400 invalid_request with a reason, logged by the reason alone. */
function refuseFor(run: EmailRun, reason: EmailRefusalReason): Response {
  run.c.logger(`email.${reason}`, "invalid_request");
  return new Response(JSON.stringify({ error: "invalid_request", reason }), {
    status: 400,
    headers: { "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL },
  });
}

/** The generic refusal of a code or link, logged by the cause's code alone. */
function codeRefused(run: EmailRun, cause: string): Response {
  run.c.logger(`email.${cause}`, "invalid_request");
  return refuse(run.c, "invalid_request");
}

/** Reads a body of exactly one string member, written once; null for anything else. */
async function readOne(request: Request, name: string): Promise<string | null> {
  const body = await readJsonObject(request);
  if (body === null || !hasExactly(body.record, [name]) || !writtenOnce(body)) return null;
  const value = body.record[name];
  return typeof value === "string" ? value : null;
}

/**
 * POST {basePath}/email/sign-in/code with { email }. The body (400 invalid_request) and the address (400 with reason
 * email_address); email_send and email_recipient (429); then the challenge, the cookie and, after the commit, the message.
 * 200 { sent: true } with the email cookie, whether or not a message went out.
 */
async function signInCode(run: EmailRun, request: Request): Promise<Response> {
  const given = await readOne(request, "email");
  if (given === null) return refuse(run.c, "invalid_request");
  const address = normalizeEmail(given);
  if (!isEmailAddress(address)) return refuseFor(run, "email_address");
  const limited = await countEmailSend(run.storage, run.c.config, run.c.addressHash, address);
  if (limited !== null) return refuse(run.c, "rate_limited", limited.retryAfterSeconds);
  const subject = await accountSubject(EMAIL_PROVIDER, address);

  const { config } = run.c;
  const code = newEmailCode();
  const token = newEmailLinkToken();
  const binding = newEmailBinding();
  const [codeHash, linkHash] = await Promise.all([emailCodeHash(run.emailKey, binding, code), emailLinkHash(run.emailKey, token)]);
  const started = await run.storage.startEmailChallenge({ purpose: "sign_in", emailLower: address, codeHash, linkHash, binding }, config.emailAuth.signUp);
  if (started?.outcome !== "started") throw new Error("startEmailChallenge gave an outcome the storage interface does not name");

  const sealed = await sealEmailCookie(cookieContext(run), { id: started.challengeId, binding, subject }, started.expiresAt);
  // The operation has committed: only now may the message go out (ARC-0094).
  if (started.deliver) {
    await deliverEmail(
      run.sendEmail,
      () =>
        buildEmailMessage(
          {
            type: "sign_in",
            to: address,
            siteName: siteNameOf(config.publicUrl),
            ...(config.emailAuth.code ? { code } : {}),
            ...(config.emailAuth.link ? { url: absoluteLink(config.publicUrl, config.signInUrl, EMAIL_LINK_PARAMETER, token) } : {}),
            expiresAt: started.expiresAt,
            now: run.c.clock(),
          },
          config.email.templates,
        ),
      run.c.logger,
    );
  }
  return success({ sent: true }, [run.cookies.email(sealed)]);
}

/** Signs in through the pipeline with the proof, and answers as POST {basePath}/token does. */
async function signInWith(run: EmailRun, request: Request, proof: EmailProof, subject: string | null): Promise<Response> {
  const cookieHeader = request.headers.get("cookie");
  const verified = await run.cookies.verifiedCandidates(cookieHeader, run.pipeline.macKey);
  const result = await issueSession(run.pipeline, {
    kind: "email_sign_in",
    proof,
    signUp: run.c.config.emailAuth.signUp,
    accountSubject: subject,
    userAgent: boundUserAgent(request.headers.get("user-agent")),
    replaced: verified.sessionId === null ? null : { sessionId: verified.sessionId, candidates: verified.candidates },
  });
  switch (result.kind) {
    case "issued":
      run.c.logger("email.signed_in");
      return success({ accessToken: result.accessToken, expiresAt: result.expiresAt }, [...result.setCookie, run.cookies.clearEmail()]);
    case "refused":
      return result.reason === "other_browser" ? refuseFor(run, "email_other_browser") : codeRefused(run, "challenge_refused");
    case "transient":
      return result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code);
    default:
      // A sign-in has no terminal result; anything else sets no cookie.
      return refuse(run.c, "unavailable");
  }
}

/** POST {basePath}/email/verify with { code }: the code against the challenge this browser's email cookie names. */
async function verifyCode(run: EmailRun, request: Request): Promise<Response> {
  const code = await readOne(request, "code");
  if (code === null || !isEmailCode(code)) return codeRefused(run, "malformed_input");
  const cookie = await openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
  if (cookie === null) return codeRefused(run, "cookie_refused");
  const codeHash = await emailCodeHash(run.emailKey, cookie.binding, code);
  return signInWith(run, request, { kind: "code", challengeId: cookie.id, binding: cookie.binding, codeHash }, cookie.subject);
}

/** POST {basePath}/email/verify-link with { token }: the link's token, completed only in the browser that asked. */
async function verifyLink(run: EmailRun, request: Request): Promise<Response> {
  const token = await readOne(request, "token");
  if (token === null || !isEmailLinkToken(token)) return codeRefused(run, "malformed_input");
  const cookie = await openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
  const linkHash = await emailLinkHash(run.emailKey, token);
  return signInWith(run, request, { kind: "link", linkHash, binding: cookie?.binding ?? null }, cookie?.subject ?? null);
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
