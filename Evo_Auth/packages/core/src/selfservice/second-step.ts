// SPDX-License-Identifier: MIT
// The second step at sign-in (ARC-0116 to ARC-0118; review 16 sections 2, 5, 6 and 13 to 15), mounted under basePath
// while secondFactor.enabled is on:
//
//   GET  /signin/second-factor          the pending step: { step, methods, expiresAt, account }, or the generic 404
//   POST /signin/second-factor/verify   { method, code } or { method: "passkey", credential }: completes the sign-in
//   POST /signin/second-factor/cancel   deletes the pending challenge and clears its cookie
//
// None of them takes a session: each opens the sealed __Host-evo_signin cookie, hashes its binding and has storage read
// the challenge by id, comparing the binding's hash in constant time. A missing cookie, one that will not open, and one
// whose binding is another browser's are the generic 404 (not_found) and touch no bucket and no attempt, so the page
// shows the normal sign-in and a crafted link cannot fake a step. The pending cookie opens nothing else: every route
// that needs a session reads only the session cookie or the Bearer token.
//
// verify, in this order: the cookie and the challenge (a cookie that opens and matches but whose row is gone or past its
// ten minutes is 400 invalid_request with reason challenge_expired); both second-factor buckets peeked before any work
// (429 rate_limited with Retry-After, a right code included, so the limit protects something); the body; then the
// proof, checked outside storage (for a code, every value of the row opened under the current key and then the previous
// one, then the code matched against the opened secret or against every opened backup code; a passkey assertion verified
// against its stored key), and the signing pipeline, whose one storage operation either deletes the challenge and makes
// the session or counts the wrong attempt on the row and in both buckets. A value checked against that opens under
// neither key is 503 unavailable, logged as second_factor.key_unusable, with nothing counted; a `changed` answer (the
// matched text was replaced in between) is read, opened, matched and committed once more, then 503 (review 20). A wrong proof is
// 400 with reason wrong_code, the fifth 400 with reason too_many_attempts, and a refused passkey response counts as a
// wrong code (review 16 section 15 point 2). A right one answers as a passkey sign-in does, with the session cookies, the
// access token and the redirect the challenge kept, and clears the pending cookie.
//
// No failure here changes the factor, the password or its failure count (ARC-0118). Nothing logs a code, a binding, a
// secret or an id; a refusal quotes none.

import type { AuthCookieJar } from "../cookies/index.js";
import { boundUserAgent } from "../oauth/callback.js";
import { type PipelineContext, issueSession } from "../pipeline/index.js";
import { bucketKey } from "../ratelimit/index.js";
import { type SecondFactorKeys, buildReseal, matchBackupCode, matchTotp, openRow, wipeRow } from "../second-factor/index.js";
import { type SignInCookieContext, openSignInCookie, pendingAnswer, signInBindingHash } from "../second-factor/pending.js";
import type { PasswordFailureBucket, PendingSignIn, SecondStepProof, Storage } from "../storage/operations.js";
import { MAX_PASSKEY_BODY_BYTES, secondStepAssertion } from "./passkeys.js";
import { ROUNDS, type SecondFactorRouteKeys, changedTwice, keyUnusable, routeKeys, textsOfRow } from "./second-factor-keys.js";
import {
  type Context,
  type SelfServiceContext,
  type SelfServiceStorage,
  SELF_SERVICE_CACHE_CONTROL,
  guarded,
  readContext,
  readJsonObject,
  refuse,
  success,
  writtenOnce,
} from "./index.js";

/** The storage operations the second step's routes call besides the ones every self-service route has. */
export const SECOND_STEP_STORAGE_OPERATIONS = Object.freeze([
  "readSignInChallenge",
  "completeSignInChallenge",
  "cancelSignInChallenge",
  "readSecondFactor",
  "hitRateLimit",
] as const satisfies readonly (keyof Storage)[]);

export type SecondStepStorage = SelfServiceStorage &
  Pick<Storage, (typeof SECOND_STEP_STORAGE_OPERATIONS)[number]> &
  Partial<Pick<Storage, "getPasskeyByCredentialHash">>;

/** The second step's routes, by the function each one runs. */
export const SECOND_STEP_ROUTES = Object.freeze(["secondStepRead", "secondStepVerify", "secondStepCancel"] as const);

export type SecondStepRouteName = (typeof SECOND_STEP_ROUTES)[number];

/** What a second-step route takes besides the request. */
export interface SecondStepRouteContext extends SelfServiceContext, SecondFactorRouteKeys {
  readonly storage: SecondStepStorage;
  /** createCookies(config): the pending cookie, the passkey cookie and the refresh candidates of the browser. */
  readonly cookies: AuthCookieJar;
  /** deriveSignInChallengeKey: opens the pending cookie. */
  readonly signInKey: CryptoKey;
  /** deriveOAuthFlowKey: opens the passkey ceremony's cookie. */
  readonly flowKey: CryptoKey;
  /** The signing pipeline's context for this request. */
  readonly pipeline: PipelineContext;
}

/** The reasons verify gives beside invalid_request (review 16 section 14 point 6). */
export type SecondStepRefusalReason = "wrong_code" | "challenge_expired" | "too_many_attempts";

interface Run {
  readonly c: Context;
  readonly storage: SecondStepStorage;
  readonly cookies: AuthCookieJar;
  readonly signInKey: CryptoKey;
  readonly keys: SecondFactorKeys;
  readonly flowKey: CryptoKey;
  readonly pipeline: PipelineContext;
}

/** The pending challenge a request's cookie names, with the binding's hash, or null when there is no live one to show. */
interface Opened {
  readonly challengeId: string;
  readonly bindingHash: string;
}

/** The pending cookie's sealing context: the derived key, the cookie's name and this request's time. */
export function signInCookieContext(key: CryptoKey, cookies: Pick<AuthCookieJar, "names">, clock: () => number): SignInCookieContext {
  const nowMs: unknown = clock();
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) throw new TypeError("second step: ctx.clock must return milliseconds");
  return { key, cookieName: cookies.names.signin, nowMs };
}

/** Opens the request's pending cookie: its challenge id and its binding's hash, or null when it is missing or will not open. */
export async function openPending(key: CryptoKey, cookies: AuthCookieJar, clock: () => number, request: Request): Promise<Opened | null> {
  const opened = await openSignInCookie(signInCookieContext(key, cookies, clock), cookies.read(request.headers.get("cookie")).signin);
  return opened === null ? null : { challengeId: opened.id, bindingHash: await signInBindingHash(opened.binding) };
}

/** The two second-factor buckets of ARC-0118 for a user and an address, as the settings give them. */
export function secondStepBuckets(config: Context["config"], userId: string, addressHash: string): readonly PasswordFailureBucket[] {
  const user = config.rateLimits.second_factor_user;
  const address = config.rateLimits.second_factor_address;
  return [
    { key: bucketKey("second_factor_user", userId), limit: user.limit, windowSeconds: user.windowSeconds },
    { key: bucketKey("second_factor_address", addressHash), limit: address.limit, windowSeconds: address.windowSeconds },
  ];
}

/**
 * Peeks the buckets in order, counting nothing (ARC-0118): the seconds to wait when one is full, or null. A correct
 * code is refused while one is, otherwise the limit would protect nothing.
 */
export async function peekBuckets(storage: Pick<Storage, "hitRateLimit">, buckets: readonly PasswordFailureBucket[]): Promise<number | null> {
  for (const bucket of buckets) {
    const answer = await storage.hitRateLimit(bucket.key, bucket.limit, bucket.windowSeconds, true);
    if (answer?.outcome === "rate_limited") return answer.retryAfterSeconds;
    if (answer?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  }
  return null;
}

/** A refusal the person can act on: 400 invalid_request with a reason, with any cookies to set or clear. */
function refuseFor(run: Run, reason: SecondStepRefusalReason, setCookies: readonly string[] = []): Response {
  run.c.logger(`second_step.${reason}`, "invalid_request");
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL });
  for (const cookie of setCookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify({ error: "invalid_request", reason }), { status: 400, headers });
}

/** A response with cookies added: the refusals of refuse() are fresh responses whose headers may be changed. */
function withCookies(response: Response, setCookies: readonly string[]): Response {
  for (const cookie of setCookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

/**
 * The live challenge the request's cookie names: the challenge as it is shown and the cookie's id and binding hash;
 * the generic 404 for a missing, unopenable or other-browser cookie; challenge_expired for one that opens and matches
 * but whose row is gone, expired or its user's sign-in refused. Nothing is counted.
 */
async function liveChallenge(run: Run, request: Request): Promise<{ readonly opened: Opened; readonly pending: PendingSignIn } | Response> {
  const opened = await openPending(run.signInKey, run.cookies, run.c.clock, request);
  if (opened === null) return refuse(run.c, "not_found");
  const read = await run.storage.readSignInChallenge(opened.challengeId, opened.bindingHash);
  switch (read?.outcome) {
    case "found":
      return { opened, pending: read.pending };
    case "mismatch":
      return refuse(run.c, "not_found");
    case "expired":
      return refuseFor(run, "challenge_expired", [run.cookies.clearSignin()]);
    default:
      throw new Error("readSignInChallenge gave an outcome the storage interface does not name");
  }
}

/**
 * GET {basePath}/signin/second-factor: 200 { step, methods, expiresAt, account } for a live challenge this browser's
 * cookie names, built by the one function the first factor's answer uses; otherwise the generic 404 (an expired row
 * included), with no bucket and no attempt counted. A read: no Origin check, no token.
 */
async function read(run: Run, request: Request): Promise<Response> {
  const opened = await openPending(run.signInKey, run.cookies, run.c.clock, request);
  if (opened === null) return refuse(run.c, "not_found");
  const found = await run.storage.readSignInChallenge(opened.challengeId, opened.bindingHash);
  if (found?.outcome === "found") return success(pendingAnswer(found.pending));
  if (found?.outcome !== "mismatch" && found?.outcome !== "expired") throw new Error("readSignInChallenge gave an outcome the storage interface does not name");
  return refuse(run.c, "not_found");
}

/** verify's body: { method, code } for a code, or { method: "passkey", credential }, written once; null otherwise. */
async function readVerifyBody(request: Request): Promise<{ readonly method: string; readonly code?: string; readonly credential?: unknown } | null> {
  const body = await readJsonObject(request, MAX_PASSKEY_BODY_BYTES);
  if (body === null || !writtenOnce(body)) return null;
  const { record } = body;
  const keys = Object.keys(record).sort();
  const method = record.method;
  if (method === "passkey") return keys.join(",") === "credential,method" ? { method, credential: record.credential } : null;
  if ((method === "authenticator" || method === "backup_code") && keys.join(",") === "code,method" && typeof record.code === "string") {
    return { method, code: record.code };
  }
  return null;
}

/**
 * The proof of an authenticator code or a backup code (ARC-0144): the row read and every value of it opened under the
 * current key and then the previous one before anything is compared (Q7); then the code matched against the working
 * secret, or against every opened backup code, whichever matches; on a match the reseal when some values are under the
 * previous key (Q8). `null` when there is no confirmed authenticator to check against; `unusable` when the value checked
 * against opens under neither key, which is 503 and counts nothing.
 */
async function codeProof(run: Run, userId: string, method: "authenticator" | "backup_code", code: string): Promise<SecondStepProof | "unusable" | null> {
  const row = await run.storage.readSecondFactor(userId);
  if (row === null || !row.confirmed) return null;
  const opened = await openRow(run.keys, textsOfRow(row));
  try {
    if (method === "authenticator") {
      if (opened.secret === null) return "unusable";
      const step = await matchTotp(opened.secret.value, code, Math.floor(run.c.clock() / 1000));
      return { method, matchedSealed: row.secretSealed, step, reseal: step === null ? null : await buildReseal(run.keys, opened) };
    }
    if (opened.codes.some((each) => each === null)) return "unusable";
    const index = await matchBackupCode(opened, code);
    const matched = index < 0 ? null : (row.backupCodeHashes[index] as string);
    return { method, matchedSealedCode: matched, notify: notifies(run), reseal: matched === null ? null : await buildReseal(run.keys, opened) };
  } finally {
    wipeRow(opened);
  }
}

/** Whether email.sender is set: a used backup code's notice is started only then (ARC-0119). */
function notifies(run: Run): boolean {
  return run.c.config.email.sender !== null;
}

/**
 * POST {basePath}/signin/second-factor/verify. See the file's header for the order; the refusals are the generic 404,
 * 400 invalid_request (a malformed body, a method this user is not offered, a challenge that asks to set up), 400 with
 * reason wrong_code, too_many_attempts or challenge_expired, and 429 rate_limited with Retry-After. A passkey answer, a
 * refusal included, clears the passkey cookie.
 */
async function verify(run: Run, request: Request): Promise<Response> {
  const live = await liveChallenge(run, request);
  if (live instanceof Response) return live;
  const { opened, pending } = live;
  const buckets = secondStepBuckets(run.c.config, pending.userId, run.c.addressHash);
  const wait = await peekBuckets(run.storage, buckets);
  if (wait !== null) return refuse(run.c, "rate_limited", wait);
  const body = await readVerifyBody(request);
  if (body === null || pending.step !== "verify" || !(pending.methods as readonly string[]).includes(body.method)) return refuse(run.c, "invalid_request");

  const after: string[] = [];
  const candidates = await run.cookies.verifiedCandidates(request.headers.get("cookie"), run.pipeline.macKey);
  const commit = (proof: SecondStepProof) =>
    issueSession(run.pipeline, {
      kind: "second_step",
      challengeId: opened.challengeId,
      bindingHash: opened.bindingHash,
      proof,
      failureBuckets: buckets,
      userAgent: boundUserAgent(request.headers.get("user-agent")),
      replaced: candidates.sessionId === null ? null : { sessionId: candidates.sessionId, candidates: candidates.candidates },
    });
  let result: Awaited<ReturnType<typeof commit>>;
  if (body.method === "passkey") {
    after.push(run.cookies.clearPasskey());
    const assertion = await secondStepAssertion(
      { config: run.c.config, storage: run.storage, cookies: run.cookies, flowKey: run.flowKey, clock: run.c.clock, logger: run.c.logger },
      request.headers.get("cookie"),
      body.credential,
      opened.challengeId,
    );
    result = await commit({ method: "passkey", assertion });
  } else {
    // A code: read, open, match and commit; on `changed` once more from the read (review 20 Q2), then 503.
    for (let round = 1; ; round += 1) {
      const proof = await codeProof(run, pending.userId, body.method as "authenticator" | "backup_code", body.code as string);
      // The authenticator was removed after the challenge was read: nothing to check a code against.
      if (proof === null) return refuseFor(run, "challenge_expired", [run.cookies.clearSignin()]);
      if (proof === "unusable") return keyUnusable(run.c);
      result = await commit(proof);
      if (result.kind !== "step_refused" || result.reason !== "changed") break;
      if (round >= ROUNDS) return changedTwice(run.c);
    }
  }
  switch (result.kind) {
    case "issued":
      run.c.logger("second_step.signed_in");
      return success({ accessToken: result.accessToken, expiresAt: result.expiresAt, redirect: result.redirect }, [...result.setCookie, run.cookies.clearSignin(), ...after]);
    case "step_refused":
      switch (result.reason) {
        case "wrong_code":
          return refuseFor(run, "wrong_code", after);
        case "too_many_attempts":
          return refuseFor(run, "too_many_attempts", [run.cookies.clearSignin(), ...after]);
        case "challenge_expired":
          return refuseFor(run, "challenge_expired", [run.cookies.clearSignin(), ...after]);
        case "other_browser":
          return withCookies(refuse(run.c, "not_found"), after);
        default:
          return withCookies(refuse(run.c, "invalid_request"), after);
      }
    case "refused":
      // The user was banned or deleted since the first factor: the step has ended.
      return refuseFor(run, "challenge_expired", [run.cookies.clearSignin(), ...after]);
    case "transient":
      return withCookies(result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code), after);
    default:
      return withCookies(refuse(run.c, "unavailable"), after);
  }
}

/**
 * POST {basePath}/signin/second-factor/cancel, with no body read: deletes the challenge this browser's cookie names, when
 * its binding matches, and clears the cookie. 200 { done: true } whether or not this browser holds a pending step: a
 * missing cookie, or one that does not open, is cleared too and no storage call is made, so a client may cancel before
 * any first factor without knowing whether a step is pending.
 */
async function cancel(run: Run, request: Request): Promise<Response> {
  const opened = await openPending(run.signInKey, run.cookies, run.c.clock, request);
  if (opened === null) return success({ done: true }, [run.cookies.clearSignin()]);
  const cancelled = await run.storage.cancelSignInChallenge(opened.challengeId, opened.bindingHash);
  if (cancelled?.outcome !== "cancelled" && cancelled?.outcome !== "not_found") throw new Error("cancelSignInChallenge gave an outcome the storage interface does not name");
  run.c.logger("second_step.cancelled");
  return success({ done: true }, [run.cookies.clearSignin()]);
}

/** Runs one second-step route. A throw past the context check is 503 unavailable, as for every self-service route. */
export async function handleSecondStep(route: SecondStepRouteName, request: Request, ctx: SecondStepRouteContext): Promise<Response> {
  if (!SECOND_STEP_ROUTES.includes(route)) throw new TypeError("handleSecondStep: route must be one of the second step's route names");
  const c = readContext(request, ctx, "handleSecondStep", SECOND_STEP_STORAGE_OPERATIONS);
  const { cookies, signInKey, flowKey, pipeline } = ctx;
  for (const [name, key] of Object.entries({ signInKey, flowKey })) {
    if (!(key instanceof CryptoKey)) throw new TypeError(`handleSecondStep: ctx.${name} must be the derived key`);
  }
  const keys = routeKeys(ctx, "handleSecondStep");
  if (cookies === null || typeof cookies !== "object" || typeof cookies.clearSignin !== "function") throw new TypeError("handleSecondStep: ctx.cookies must be the cookie jar");
  if (pipeline === null || typeof pipeline !== "object") throw new TypeError("handleSecondStep: ctx.pipeline must be the signing pipeline's context");
  const run: Run = { c, storage: c.storage as SecondStepStorage, cookies, signInKey, keys, flowKey, pipeline };
  return guarded(c, () => {
    switch (route) {
      case "secondStepRead":
        return read(run, request);
      case "secondStepVerify":
        return verify(run, request);
      case "secondStepCancel":
        return cancel(run, request);
    }
  });
}
