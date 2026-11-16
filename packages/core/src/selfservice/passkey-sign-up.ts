// SPDX-License-Identifier: MIT
// Passkey sign-up's routes (ARC-0128; review 17 section 4 and section 12 points 1, 2, 7, 8, 10, 12 and 13), under
// {basePath}/passkeys/sign-up, all POST with fixed paths, in the table only while passkeys.signUp is on:
//
//   POST /passkeys/sign-up/start     { email }                  sends a code (and a link) to prove the address
//   POST /passkeys/sign-up/options   { code }, { token } or {}  proves the address; answers the registration options
//   POST /passkeys/sign-up/verify    { name, credential }       checks the passkey and makes the account
//
// The fetch handler has already matched the path and refused a POST with a missing, null or unlisted Origin.
//
// start does what /email/sign-in/code does, the same work for every address and no account read: it counts
// email_sign_up, email_send and email_recipient in that order (point 14), then one storage write voids the address's
// earlier sign-up rows and starts the sign_up_passkey row, which schedules the email job, and the answer carries the
// sealed email cookie. The job sends the sign_up message, or the existing_account_notice to an address with an email
// account, whose row it keeps without hashes so its codes fail as an unknown address's do (point 1).
//
// options checks, in order, the binding (the email cookie; for a link, the row the link names and the cookie of that
// row), that the row is live, and the proof, through verifyPasskeySignUp. The first right proof makes the person's user
// handle, 16 random bytes as 22-character base64url text, here, since storage draws no randomness. The answer is the
// registration options, the handle travelling as the UTF-8 bytes of that text (point 3), with the passkey cookie of
// purpose sign_up bound to the row, and the email cookie sealed again to the row's new expiry. Nothing is recorded.
//
// verify checks the name first, then opens both cookies, which must name the same row (point 12), reads the row, checks
// the registration as an added passkey is checked, and makes the account through the signing pipeline (kind
// passkey_sign_up), which starts the session directly: no second-step decision (point 10). A missing, expired or
// foreign passkey cookie is passkey_failed and counts nothing (point 7); a registration that fails its checks is
// passkey_failed and counts toward the row's 5, as a wrong code does. Every answer clears the passkey cookie; a
// successful one clears the email cookie too, and a refusal keeps it so the person can try again.
//
// Refusals are reasons on a 400 invalid_request; a missing or foreign email cookie for a code, {} or verify is the
// generic 404. Nothing here logs, stores or returns a code, a token, a link, an address or a handle.

import { base64urlEncode } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";
import { isEmailAddress, normalizeEmail } from "../email/address.js";
import {
  type EmailCookieValue,
  emailCodeHash,
  emailLinkHash,
  isEmailCode,
  isEmailLinkToken,
  newEmailBinding,
  openEmailCookie,
  sealEmailCookie,
} from "../email/challenge.js";
import { countEmailSend } from "../email/limits.js";
import { type EmailRouteContext, type EmailRun, cookieContext, readEmailContext, readOne } from "../email/routes.js";
import { boundUserAgent } from "../oauth/callback.js";
import { type ChallengeContext, credentialIdHash, openChallenge, sealChallenge } from "../passkeys/ceremony.js";
import { registrationOptions } from "../passkeys/options.js";
import { verifyRegistration } from "../passkeys/verify.js";
import { issueSession } from "../pipeline/index.js";
import { accountSubject, bucketKey } from "../ratelimit/index.js";
import type { Storage } from "../storage/index.js";
import type { PasskeySignUpProof } from "../storage/operations.js";
import { EMAIL_PROVIDER } from "../storage/flows/email.js";
import { isPasskeyName } from "../storage/records.js";
import { SELF_SERVICE_CACHE_CONTROL, guarded, hasExactly, readJsonObject, refuse, success, writtenOnce } from "./index.js";
import { readRegistrationBody } from "./passkeys.js";

/** The storage operations passkey sign-up's routes call besides the ones every self-service route has. */
export const PASSKEY_SIGN_UP_STORAGE_OPERATIONS = Object.freeze([
  "startEmailChallenge",
  "verifyPasskeySignUp",
  "readPasskeySignUp",
  "completePasskeySignUp",
] as const satisfies readonly (keyof Storage)[]);

/** Passkey sign-up's routes, by the function each one runs. */
export const PASSKEY_SIGN_UP_ROUTES = Object.freeze(["passkeySignUpStart", "passkeySignUpOptions", "passkeySignUpVerify"] as const);
export type PasskeySignUpRouteName = (typeof PASSKEY_SIGN_UP_ROUTES)[number];

/** The plain refusals the sign-up card acts on, sent beside invalid_request as `reason`. */
export type PasskeySignUpRefusalReason =
  | "email_address"
  | "email_other_browser"
  | "wrong_code"
  | "challenge_expired"
  | "too_many_attempts"
  | "passkey_failed"
  | "passkey_name"
  | "passkey_exists"
  | "address_taken";

/** What passkey sign-up's routes take: an email route's context, whose cookie jar also writes the passkey cookie. */
export type PasskeySignUpRouteContext = EmailRouteContext;

type Run = EmailRun & { readonly storage: EmailRun["storage"] & Pick<Storage, (typeof PASSKEY_SIGN_UP_STORAGE_OPERATIONS)[number]> };

function readSignUpContext(request: unknown, ctx: PasskeySignUpRouteContext, route: PasskeySignUpRouteName): Run {
  const run = readEmailContext(request, ctx, route, PASSKEY_SIGN_UP_STORAGE_OPERATIONS);
  for (const name of ["passkey", "clearPasskey"] as const) {
    if (typeof (run.cookies as unknown as Record<string, unknown>)[name] !== "function") throw new TypeError(`${route}: ctx.cookies.${name} must be a function`);
  }
  return run as Run;
}

/** A plain refusal: 400 invalid_request with the reason, logged by the reason alone. */
function refuseFor(run: Run, reason: PasskeySignUpRefusalReason): Response {
  run.c.logger(`passkey_sign_up.${reason}`, "invalid_request");
  return new Response(JSON.stringify({ error: "invalid_request", reason }), {
    status: 400,
    headers: { "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL },
  });
}

/** The generic 404 of a missing or foreign email cookie, logged by its cause. */
function notFound(run: Run, cause: string): Response {
  run.c.logger(`passkey_sign_up.${cause}`, "not_found");
  return refuse(run.c, "not_found");
}

/** The generic refusal of a dead link or a malformed body, logged by its cause. */
function generic(run: Run, cause: string): Response {
  run.c.logger(`passkey_sign_up.${cause}`, "invalid_request");
  return refuse(run.c, "invalid_request");
}

function challengeContext(run: Run): ChallengeContext {
  const nowMs: unknown = run.c.clock();
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) throw new TypeError("passkey sign-up: ctx.clock must return milliseconds");
  return { key: run.flowKey, cookieName: run.cookies.names.passkey, nowMs };
}

/** The email cookie this browser holds, opened; null for none, an expired, a foreign or a tampered one. */
function emailCookie(run: Run, request: Request): Promise<EmailCookieValue | null> {
  return openEmailCookie(cookieContext(run), run.cookies.read(request.headers.get("cookie")).email);
}

/** The part of a normalised address before its last @: the name a new person is shown by. */
function localPart(address: string): string {
  const at = address.lastIndexOf("@");
  return at > 0 ? address.slice(0, at) : address;
}

/**
 * POST {basePath}/passkeys/sign-up/start with { email }. The body (400 invalid_request) and the address (reason
 * email_address); email_sign_up, then email_send and email_recipient (429 with Retry-After); then the row, which
 * schedules the email job, and the cookie. 200 { sent: true } for every address.
 */
async function start(run: Run, request: Request): Promise<Response> {
  const given = await readOne(request, "email");
  if (given === null) return refuse(run.c, "invalid_request");
  const address = normalizeEmail(given);
  if (!isEmailAddress(address)) return refuseFor(run, "email_address");
  const { limit, windowSeconds } = run.c.config.rateLimits.email_sign_up;
  const hit = await run.storage.hitRateLimit(bucketKey("email_sign_up", run.c.addressHash), limit, windowSeconds);
  if (hit?.outcome === "rate_limited") return refuse(run.c, "rate_limited", hit.retryAfterSeconds);
  if (hit?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  const limited = await countEmailSend(run.storage, run.c.config, run.c.addressHash, address);
  if (limited !== null) return refuse(run.c, "rate_limited", limited.retryAfterSeconds);
  const subject = await accountSubject(EMAIL_PROVIDER, address);
  const binding = newEmailBinding();
  const started = await run.storage.startEmailChallenge({ purpose: "sign_up_passkey", emailLower: address, binding });
  if (started?.outcome !== "started") throw new Error("startEmailChallenge gave an outcome the storage interface does not name");
  const sealed = await sealEmailCookie(cookieContext(run), { id: started.challengeId, binding, subject }, started.expiresAt);
  return success({ sent: true }, [run.cookies.email(sealed)]);
}

/**
 * POST {basePath}/passkeys/sign-up/options with { code }, { token } or {}. The body (400 invalid_request), then
 * verifyPasskeySignUp: the binding (the generic 404 without the email cookie for a code or {}; 400 email_other_browser
 * for a link whose row this browser holds no cookie of, nothing counted), then the expiry (400 challenge_expired; a dead,
 * used or expired link is the generic 400 the link page shows as its dead-link wording), then the proof (400 wrong_code,
 * the fifth too_many_attempts; {} on a row not yet proved is wrong_code, uncounted). 200 with the registration options,
 * the passkey cookie for this row and the email cookie sealed to the row's new expiry.
 */
async function options(run: Run, request: Request): Promise<Response> {
  const body = await readJsonObject(request);
  if (body === null || !writtenOnce(body)) return generic(run, "malformed_input");
  const record = body.record;
  const cookie = await emailCookie(run, request);
  let proof: PasskeySignUpProof;
  let link = false;
  if (Object.keys(record).length === 0) {
    if (cookie === null) return notFound(run, "cookie_refused");
    proof = { kind: "none", challengeId: cookie.id, binding: cookie.binding };
  } else if (hasExactly(record, ["code"])) {
    if (!isEmailCode(record.code)) return generic(run, "malformed_input");
    if (cookie === null) return notFound(run, "cookie_refused");
    proof = { kind: "code", challengeId: cookie.id, binding: cookie.binding, codeHash: await emailCodeHash(run.emailKey, cookie.id, record.code) };
  } else if (hasExactly(record, ["token"])) {
    if (!isEmailLinkToken(record.token)) return generic(run, "malformed_input");
    link = true;
    proof = {
      kind: "link",
      linkHash: await emailLinkHash(run.emailKey, record.token),
      challengeId: cookie?.id ?? null,
      binding: cookie?.binding ?? null,
    };
  } else {
    return generic(run, "malformed_input");
  }

  // The handle is made before the operation, for every proof alike, and kept only when this proof is the first right one.
  const outcome = await run.storage.verifyPasskeySignUp(proof, base64urlEncode(randomBytes(16)));
  switch (outcome?.outcome) {
    case "verified": {
      if (cookie === null) throw new Error("verifyPasskeySignUp proved a row without the email cookie's binding");
      const issued = await sealChallenge(challengeContext(run), "sign_up", outcome.challengeId);
      const resealed = await sealEmailCookie(cookieContext(run), { id: outcome.challengeId, binding: cookie.binding, subject: cookie.subject }, outcome.expiresAt);
      run.c.logger("passkey_sign_up.options");
      return success(
        registrationOptions({
          challenge: issued.challenge,
          rpId: run.c.config.passkeys.rpId,
          userId: outcome.userHandle,
          userName: outcome.emailLower,
          displayName: localPart(outcome.emailLower),
          exclude: [],
        }),
        [run.cookies.passkey(issued.sealed), run.cookies.email(resealed)],
      );
    }
    case "not_found":
      return link ? generic(run, "link_dead") : notFound(run, "row_not_found");
    case "other_browser":
      return refuseFor(run, "email_other_browser");
    case "expired":
      return link ? generic(run, "link_dead") : refuseFor(run, "challenge_expired");
    case "wrong_code":
      return refuseFor(run, "wrong_code");
    case "too_many_attempts":
      return refuseFor(run, "too_many_attempts");
    default:
      throw new Error("verifyPasskeySignUp gave an outcome the storage interface does not name");
  }
}

/**
 * POST {basePath}/passkeys/sign-up/verify with { name, credential }. The body (passkey_failed), the name (passkey_name),
 * the email cookie (the generic 404), the passkey cookie for sign_up bound to that cookie's row (passkey_failed, not
 * counted), the row (challenge_expired, or the generic 404), the registration's checks (passkey_failed, counted), then
 * the account through the pipeline (address_taken and passkey_exists, neither counted). 200 { accessToken, expiresAt }
 * with the session cookies and the email cookie cleared.
 */
async function verify(run: Run, request: Request): Promise<Response> {
  const body = await readRegistrationBody(request);
  if (body === null) return refuseFor(run, "passkey_failed");
  if (!isPasskeyName(body.name)) return refuseFor(run, "passkey_name");
  const name = body.name;
  const cookieHeader = request.headers.get("cookie");
  const cookie = await emailCookie(run, request);
  if (cookie === null) return notFound(run, "cookie_refused");
  const challenge = await openChallenge(challengeContext(run), run.cookies.read(cookieHeader).passkey, "sign_up", cookie.id);
  if (challenge === null) {
    run.c.logger("passkey_sign_up.challenge_refused", "invalid_request");
    return refuseFor(run, "passkey_failed");
  }
  const row = await run.storage.readPasskeySignUp(cookie.id, cookie.binding);
  if (row?.outcome === "expired") return refuseFor(run, "challenge_expired");
  if (row?.outcome !== "found") {
    if (row?.outcome === "not_found") return notFound(run, "row_not_found");
    throw new Error("readPasskeySignUp gave an outcome the storage interface does not name");
  }

  const verified = await verifyRegistration(
    { clientDataJSON: body.clientDataJSON, attestationObject: body.attestationObject },
    { challenge, origin: new URL(run.c.config.publicUrl).origin, rpId: run.c.config.passkeys.rpId },
  );
  // The id inside the signed authenticator data must be the one the browser reported (WebAuthn section 7.1).
  if (!verified.ok || verified.credentialId !== body.credentialId.text) {
    run.c.logger(`passkey_sign_up.${verified.ok ? "credential_mismatch" : verified.reason}`, "invalid_request");
    const counted = await run.storage.verifyPasskeySignUp({ kind: "ceremony_failed", challengeId: cookie.id, binding: cookie.binding }, base64urlEncode(randomBytes(16)));
    if (counted?.outcome !== "counted" && counted?.outcome !== "too_many_attempts" && counted?.outcome !== "not_found" && counted?.outcome !== "expired") {
      throw new Error("verifyPasskeySignUp gave an outcome the storage interface does not name");
    }
    return refuseFor(run, "passkey_failed");
  }

  const replaced = await run.cookies.verifiedCandidates(cookieHeader, run.pipeline.macKey);
  const result = await issueSession(run.pipeline, {
    kind: "passkey_sign_up",
    challengeId: cookie.id,
    binding: cookie.binding,
    emailLower: row.emailLower,
    registration: {
      credentialId: verified.credentialId,
      credentialIdHash: await credentialIdHash(body.credentialId.bytes),
      publicKey: verified.publicKey,
      algorithm: verified.algorithm,
      signCount: verified.signCount,
      transports: body.transports,
      backupEligible: verified.backupEligible,
      backedUp: verified.backedUp,
      name,
    },
    userAgent: boundUserAgent(request.headers.get("user-agent")),
    replaced: replaced.sessionId === null ? null : { sessionId: replaced.sessionId, candidates: replaced.candidates },
  });
  switch (result.kind) {
    case "issued":
      run.c.logger("passkey_sign_up.signed_up");
      return success({ accessToken: result.accessToken, expiresAt: result.expiresAt }, [...result.setCookie, run.cookies.clearEmail()]);
    case "refused":
      if (result.reason === "address_taken" || result.reason === "passkey_exists") return refuseFor(run, result.reason);
      return notFound(run, "row_refused");
    case "step_refused":
      return refuseFor(run, "challenge_expired");
    case "transient":
      return result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code);
    default:
      // A sign-up has no terminal or pending result; anything else sets no cookie.
      return refuse(run.c, "unavailable");
  }
}

/**
 * Runs one of passkey sign-up's routes. A throw past the context check is 503 unavailable, as for every self-service
 * route; verify's answer, that one included, clears the passkey cookie.
 */
export async function handlePasskeySignUp(route: PasskeySignUpRouteName, request: Request, ctx: PasskeySignUpRouteContext): Promise<Response> {
  if (!PASSKEY_SIGN_UP_ROUTES.includes(route)) throw new TypeError("handlePasskeySignUp: route must be one of passkey sign-up's route names");
  const run = readSignUpContext(request, ctx, route);
  const response = await guarded(run.c, async () => {
    switch (route) {
      case "passkeySignUpStart":
        return start(run, request);
      case "passkeySignUpOptions":
        return options(run, request);
      case "passkeySignUpVerify":
        return verify(run, request);
    }
  });
  if (route === "passkeySignUpVerify") response.headers.append("Set-Cookie", run.cookies.clearPasskey());
  return response;
}
