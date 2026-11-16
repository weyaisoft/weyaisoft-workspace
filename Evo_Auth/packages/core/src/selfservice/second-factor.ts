// SPDX-License-Identifier: MIT
// The second factor's self-service routes (ARC-0119; review 16 sections 3, 4, 7 and 8, sections 13 to 15): a signed-in
// person turns two-step sign-in on, replaces the authenticator, makes new backup codes and turns it off. All four are
// POST, mounted only while secondFactor.enabled is on, with the self-service rules of ARC-0022: the Origin check (the
// handler's), the Bearer token and checkSession, the self_service bucket, the input, then the storage operation.
//
// What leaves: the start answer alone carries the secret, as base32 text, in the otpauth URI and in its QR code; the
// first confirm's and the regenerate answer alone carry the ten backup codes, each once. Every answer is private,
// no-store. Storage receives the sealed secret and the codes' keyed hashes only; nothing here logs a secret, a code or
// a hash, and no refusal quotes one.
//
// Set-up during sign-in (ARC-0117; review 16 section 13 point 5): under secondFactor.required a person with no way to
// pass a second step has a pending challenge that asks to set up. start and confirm then take the pending sign-in cookie
// in place of a session: a request with no Authorization header whose cookie names such a challenge sets up the
// challenge's user's authenticator, and a right code at confirm confirms it and completes the sign-in in one storage
// operation, answering with the ten backup codes, the session cookies, the access token and the redirect the challenge
// kept. Each start and confirm counts one self_service hit keyed on the challenge's user (review 16 section 17 point 2).
// No other route takes the pending cookie. A cookie that is missing, will not open or is another browser's is the
// generic 404, as at the second step's own routes.
//
// The otpauth label (review 16 section 16 point 1) is the email account's address, then the display name, then the
// provider account's login, then "account", and the URI is built before the storage call, so a refused set-up uses up
// no confirmation of identity.
//
// A refusal a person can act on is 400 invalid_request with `reason`: wrong_code for a code that does not match the
// secret waiting to be confirmed (or is not 6 digits), challenge_expired when nothing is waiting, or what waits is more
// than an hour old or was replaced by a later start. The rest are the self-service codes: 401 unauthenticated and
// session_ended, 403 reverification_required, 404 not_found (no second factor to change), 429 rate_limited, 503
// unavailable for a fault, a secret that will not open under the key among them.

import {
  type SecondFactorKeys,
  currentSealOf,
  encodeQr,
  formatBackupCode,
  generateBackupCodes,
  generateSecret,
  matchTotp,
  openRow,
  otpauthUri,
  sealBackupCode,
  sealSecret,
  toBase32,
  wipeRow,
} from "../second-factor/index.js";
import { ROUNDS, type SecondFactorRouteKeys, changedTwice, keyUnusable, routeKeys, textsOfRow } from "./second-factor-keys.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { boundUserAgent } from "../oauth/callback.js";
import { type PipelineContext, issueSession } from "../pipeline/index.js";
import { otpauthLabel } from "../second-factor/pending.js";
import type { PendingSignIn, SecondFactorRow } from "../storage/operations.js";
import { openPending, secondStepBuckets } from "./second-step.js";
import { siteNameOf } from "../email/message.js";
import { EMAIL_PROVIDER } from "../storage/flows/email.js";
import { SECOND_FACTOR_PENDING_MS } from "../storage/flows/second-factor.js";
import type { Storage } from "../storage/index.js";
import {
  type Caller,
  type Context,
  type SelfServiceContext,
  type SelfServiceStorage,
  SELF_SERVICE_CACHE_CONTROL,
  checkCaller,
  countSelfService,
  countSelfServiceFor,
  guarded,
  hasExactly,
  readContext,
  readJsonObject,
  refuse,
  success,
  verifyBearer,
  writtenOnce,
} from "./index.js";

/** The storage operations the second-factor routes call besides the ones every self-service route has. */
export const SECOND_FACTOR_STORAGE_OPERATIONS = Object.freeze([
  "readSecondFactor",
  "startSecondFactor",
  "confirmSecondFactor",
  "regenerateBackupCodes",
  "removeSecondFactor",
] as const satisfies readonly (keyof Storage)[]);

export type SecondFactorStorage = SelfServiceStorage & Pick<Storage, (typeof SECOND_FACTOR_STORAGE_OPERATIONS)[number]>;

/** The second-factor routes, by the function each one runs. */
export const SECOND_FACTOR_ROUTES = Object.freeze(["secondFactorStart", "secondFactorConfirm", "secondFactorRegenerate", "secondFactorRemove"] as const);

export type SecondFactorRouteName = (typeof SECOND_FACTOR_ROUTES)[number];

/**
 * What a second-factor route takes besides the request: a self-service context and the keys, the current one sealing
 * everything new and opening, the previous one, while the key is rotated, only opening (ARC-0144).
 */
export interface SecondFactorRouteContext extends SelfServiceContext, SecondFactorRouteKeys {
  readonly storage: SecondFactorStorage;
  /**
   * What set-up during sign-in needs (ARC-0117): the pending sign-in cookie's key, the cookie jar and the signing
   * pipeline. Without it start and confirm take a session only.
   */
  readonly pending?: SetUpDuringSignIn;
}

/** The pieces set-up during sign-in uses. */
export interface SetUpDuringSignIn {
  readonly signInKey: CryptoKey;
  readonly cookies: AuthCookieJar;
  readonly pipeline: PipelineContext;
  readonly storage: Pick<Storage, "readSignInChallenge" | "completeSignInChallenge" | "hitRateLimit">;
}

/** Why a request was refused, as a reason the person can act on. */
export type SecondFactorRefusalReason = "wrong_code" | "challenge_expired";

/** POST /second-factor/totp/start's answer: the secret three ways. */
export interface SecondFactorStartBody {
  /** The secret as unpadded base32 text, for "Can't scan?". */
  readonly secret: string;
  /** The otpauth URI the QR code holds. */
  readonly uri: string;
  /** The QR code of the URI as an SVG document. */
  readonly qrSvg: string;
}

/** The most bytes the confirm route reads from its body. */
const MAX_CONFIRM_BODY_BYTES = 256;

interface Run {
  readonly c: Context;
  readonly storage: SecondFactorStorage;
  readonly keys: SecondFactorKeys;
  readonly pending: SetUpDuringSignIn | null;
}

/** A plain refusal the person can act on: 400 invalid_request with a reason, logged by the reason alone. */
function refuseFor(run: Run, reason: SecondFactorRefusalReason, setCookies: readonly string[] = []): Response {
  run.c.logger(`second_factor.${reason}`, "invalid_request");
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL });
  for (const cookie of setCookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify({ error: "invalid_request", reason }), { status: 400, headers });
}

/** The token, the live session and one self_service hit: the caller, or the refusal to answer with. */
async function signedIn(run: Run, request: Request): Promise<Caller | Response> {
  const claims = await verifyBearer(request, run.c);
  if (claims === null) return refuse(run.c, "unauthenticated");
  const caller = await checkCaller(run.c, claims);
  if (caller === null) return refuse(run.c, "session_ended");
  const limited = await countSelfService(run.c, caller);
  return limited ?? caller;
}

/** The person's own session and the reverification window the storage operations check. */
function bySession(run: Run, caller: Caller): { readonly sessionId: string; readonly maxAgeSeconds: number } {
  return { sessionId: caller.sessionId, maxAgeSeconds: run.c.config.reverification.maxAgeSeconds };
}

/** Whether a notice can be sent: an app with no email.sender gets none and the change still happens (ARC-0119). */
function notifies(run: Run): boolean {
  return run.c.config.email.sender !== null;
}

/** Ten new backup codes as they are shown, and as they are stored: each sealed separately under the current key. */
async function newBackupCodes(run: Run): Promise<{ readonly shown: string[]; readonly hashes: string[] }> {
  const codes = generateBackupCodes();
  const hashes: string[] = [];
  for (const code of codes) hashes.push(await sealBackupCode(run.keys.current, code));
  return { shown: codes.map(formatBackupCode), hashes };
}

/**
 * The secret waiting to be confirmed, opened under the current key and then the previous one, and the code matched
 * against it (review 20 Q9): the step and the secret sealed under the current key (the stored text when it already is);
 * `unusable` when it opens under neither key; a null step for a code that does not match.
 */
async function matchWaiting(run: Run, row: SecondFactorRow, waiting: "secret" | "pending", code: string, nowMs: number): Promise<{ readonly step: number | null; readonly currentSealed: string } | "unusable"> {
  const opened = await openRow(run.keys, textsOfRow(row));
  try {
    const value = waiting === "pending" ? opened.pending : opened.secret;
    const stored = waiting === "pending" ? (row.pendingSecretSealed as string) : row.secretSealed;
    if (value === null) return "unusable";
    const step = await matchTotp(value.value, code, Math.floor(nowMs / 1000));
    return { step, currentSealed: step === null ? stored : await currentSealOf(run.keys, value, stored) };
  } finally {
    wipeRow(opened);
  }
}

/**
 * POST {basePath}/second-factor/totp/start, with no body read. Makes a secret, seals it and calls startSecondFactor with
 * the caller's session, which needs a recent reverification and uses it up. With a confirmed authenticator the new
 * secret waits as a pending replacement and the old one keeps working until it is confirmed (review 16 section 13
 * point 6). 200 { secret, uri, qrSvg }; 403 reverification_required with nothing stored.
 */
async function start(run: Run, request: Request): Promise<Response> {
  const during = await duringSignIn(run, request);
  if (during !== null) return during instanceof Response ? during : startDuringSignIn(run, during);
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  // The label (review 16 section 16 point 1): the email account's address, the display name, a provider account's login,
  // then "account".
  const self = await run.c.storage.getSelf(caller.sessionId);
  if (self?.outcome !== "found" || self.user.id !== caller.userId) return refuse(run.c, "session_ended");
  const label = otpauthLabel(
    self.accounts.find((account) => account.provider === EMAIL_PROVIDER)?.login,
    self.user.displayName,
    self.accounts.find((account) => account.provider !== EMAIL_PROVIDER && account.login.length > 0)?.login,
  );
  const secret = generateSecret();
  try {
    // Everything the answer carries is made before the storage call, so a refused start uses up nothing.
    const body = secretBody(run, label, secret);
    const sealed = await sealSecret(run.keys.current, secret);
    const started = await run.storage.startSecondFactor(bySession(run, caller), sealed);
    switch (started?.outcome) {
      case "started":
        return success(body);
      case "not_live":
        return refuse(run.c, "session_ended");
      case "reverification_required":
        return refuse(run.c, "reverification_required");
      default:
        throw new Error("startSecondFactor gave an outcome the storage interface does not name");
    }
  } finally {
    secret.fill(0);
  }
}

/** The secret three ways, for start's answer: base32 text, the otpauth URI and its QR code. */
function secretBody(run: Run, label: string, secret: Uint8Array): SecondFactorStartBody {
  const text = toBase32(secret);
  const uri = otpauthUri({ issuer: siteNameOf(run.c.config.publicUrl, run.c.config.appName), label, secretBase32: text });
  return { secret: text, uri, qrSvg: encodeQr(uri) };
}

/** A pending challenge that asks to set up, with the cookie's id and binding hash. */
interface SetUpChallenge {
  readonly challengeId: string;
  readonly bindingHash: string;
  readonly pending: PendingSignIn;
  readonly during: SetUpDuringSignIn;
}

/**
 * Whether this request is set-up during sign-in: null when it is not (an Authorization header, no pending cookie, or set-up
 * during sign-in not wired), so the session path runs as before; the challenge when the cookie names a live one that
 * asks to set up, after one self_service hit keyed on its user; otherwise the refusal: the generic 404 for a cookie that
 * will not open, another browser's or one that asks to verify, challenge_expired for an expired one, 429 rate_limited
 * past the self_service limit.
 */
async function duringSignIn(run: Run, request: Request): Promise<SetUpChallenge | Response | null> {
  const during = run.pending;
  if (during === null || request.headers.get("Authorization") !== null) return null;
  if (during.cookies.read(request.headers.get("cookie")).signin === null) return null;
  const opened = await openPending(during.signInKey, during.cookies, run.c.clock, request);
  if (opened === null) return refuse(run.c, "not_found");
  const read = await during.storage.readSignInChallenge(opened.challengeId, opened.bindingHash);
  if (read?.outcome === "expired") return refuseFor(run, "challenge_expired", [during.cookies.clearSignin()]);
  if (read?.outcome === "mismatch") return refuse(run.c, "not_found");
  if (read?.outcome !== "found") throw new Error("readSignInChallenge gave an outcome the storage interface does not name");
  if (read.pending.step !== "set_up") return refuse(run.c, "not_found");
  // Start and confirm each count one self_service hit keyed on the challenge's user, so the storage writes are bounded;
  // a wrong code at confirm counts nothing more (review 16 section 17 point 2).
  const limited = await countSelfServiceFor(run.c, read.pending.userId);
  if (limited !== null) return limited;
  return { challengeId: opened.challengeId, bindingHash: opened.bindingHash, pending: read.pending, during };
}

/**
 * start during sign-in: a new secret for the challenge's user, stored unconfirmed (an earlier unconfirmed one is
 * replaced), with the label of section 16 point 1 and the answer made before the storage call. 200 { secret, uri, qrSvg }.
 */
async function startDuringSignIn(run: Run, challenge: SetUpChallenge): Promise<Response> {
  const { pending } = challenge;
  const label = otpauthLabel(pending.email, pending.displayName, pending.login);
  const secret = generateSecret();
  try {
    const body = secretBody(run, label, secret);
    const sealed = await sealSecret(run.keys.current, secret);
    const started = await run.storage.startSecondFactor({ userId: pending.userId }, sealed);
    switch (started?.outcome) {
      case "started":
        return success(body);
      case "not_live":
        // The user was banned or deleted since the first factor: the step has ended.
        return refuseFor(run, "challenge_expired", [challenge.during.cookies.clearSignin()]);
      case "reverification_required":
        // A confirmed authenticator appeared since: this challenge no longer sets one up.
        return refuse(run.c, "not_found");
      default:
        throw new Error("startSecondFactor gave an outcome the storage interface does not name");
    }
  } finally {
    secret.fill(0);
  }
}

/**
 * confirm during sign-in: the code against the unconfirmed secret of the challenge's user; a right one confirms it and
 * completes the sign-in in one storage operation through the signing pipeline. 200 { enabled: true, backupCodes,
 * accessToken, expiresAt, redirect } with the session cookies and the pending cookie cleared; wrong_code, which counts
 * nothing; challenge_expired when nothing waits, what waits is more than an hour old or was replaced, or the challenge
 * has gone.
 */
async function confirmDuringSignIn(run: Run, request: Request, challenge: SetUpChallenge, code: string): Promise<Response> {
  const { pending, during } = challenge;
  const candidates = await during.cookies.verifiedCandidates(request.headers.get("cookie"), during.pipeline.macKey);
  // Read, open, match and commit; on `changed` once more from the read (review 20 Q2), then 503 with nothing counted.
  for (let round = 1; ; round += 1) {
    const row = await run.storage.readSecondFactor(pending.userId);
    const now = run.c.clock();
    if (row === null || row.confirmed || now - row.createdAt > SECOND_FACTOR_PENDING_MS) return refuseFor(run, "challenge_expired");
    const matched = await matchWaiting(run, row, "secret", code, now);
    if (matched === "unusable") return keyUnusable(run.c);
    if (matched.step === null) return refuseFor(run, "wrong_code");
    const codes = await newBackupCodes(run);
    const result = await issueSession(during.pipeline, {
      kind: "second_step",
      challengeId: challenge.challengeId,
      bindingHash: challenge.bindingHash,
      proof: { method: "set_up", matchedSealed: row.secretSealed, currentSealed: matched.currentSealed, step: matched.step, backupCodeHashes: codes.hashes, notify: notifies(run) },
      failureBuckets: secondStepBuckets(run.c.config, pending.userId, run.c.addressHash),
      userAgent: boundUserAgent(request.headers.get("user-agent")),
      replaced: candidates.sessionId === null ? null : { sessionId: candidates.sessionId, candidates: candidates.candidates },
    });
    if (result.kind === "step_refused" && result.reason === "changed") {
      if (round >= ROUNDS) return changedTwice(run.c);
      continue;
    }
    return answerSetUpDuringSignIn(run, during, codes.shown, result);
  }
}

/** The answer to set-up during sign-in's committed step. */
function answerSetUpDuringSignIn(run: Run, during: SetUpDuringSignIn, shown: readonly string[], result: Awaited<ReturnType<typeof issueSession>>): Response {
  const codes = { shown };
  switch (result.kind) {
    case "issued":
      run.c.logger("second_factor.signed_in");
      return success(
        { enabled: true, backupCodes: codes.shown, accessToken: result.accessToken, expiresAt: result.expiresAt, redirect: result.redirect },
        [...result.setCookie, during.cookies.clearSignin()],
      );
    case "step_refused":
      if (result.reason === "other_browser") return refuse(run.c, "not_found");
      if (result.reason === "setup_refused") return refuseFor(run, "challenge_expired");
      if (result.reason === "challenge_expired") return refuseFor(run, "challenge_expired", [during.cookies.clearSignin()]);
      return refuse(run.c, "invalid_request");
    case "refused":
      return refuseFor(run, "challenge_expired", [during.cookies.clearSignin()]);
    case "transient":
      return result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code);
    default:
      return refuse(run.c, "unavailable");
  }
}

/** The body { code } with a string, written once; null otherwise. */
async function readCode(request: Request): Promise<string | null> {
  const body = await readJsonObject(request, MAX_CONFIRM_BODY_BYTES);
  if (body === null || !hasExactly(body.record, ["code"]) || !writtenOnce(body) || typeof body.record.code !== "string") return null;
  return body.record.code;
}

/**
 * POST {basePath}/second-factor/totp/confirm with { code }. Reads the row and the secret waiting to be confirmed: the
 * unconfirmed authenticator, or a confirmed one's pending replacement. Nothing waiting, or what waits more than an hour
 * old, is challenge_expired. The secret is opened and the code matched: no match is wrong_code and changes nothing, so
 * a replacement's wrong code leaves the old authenticator in place. A first confirmation makes ten backup codes and
 * answers 200 { enabled: true, backupCodes } with them, once; a replacement makes none, keeps the old ones and answers
 * 200 { replaced: true }. A start in between that replaced the secret is challenge_expired.
 */
async function confirm(run: Run, request: Request): Promise<Response> {
  const during = await duringSignIn(run, request);
  if (during instanceof Response) return during;
  if (during !== null) {
    const pendingCode = await readCode(request);
    return pendingCode === null ? refuse(run.c, "invalid_request") : confirmDuringSignIn(run, request, during, pendingCode);
  }
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const code = await readCode(request);
  if (code === null) return refuse(run.c, "invalid_request");
  // Read, open, match and commit; on `changed` once more from the read (review 20 Q2), then 503 with nothing counted.
  for (let round = 1; ; round += 1) {
    const row = await run.storage.readSecondFactor(caller.userId);
    const replacing = row !== null && row.confirmed;
    const sealed = row === null ? undefined : replacing ? row.pendingSecretSealed : row.secretSealed;
    const since = row === null ? undefined : replacing ? row.pendingCreatedAt : row.createdAt;
    const now = run.c.clock();
    if (row === null || sealed === undefined || since === undefined || now - since > SECOND_FACTOR_PENDING_MS) return refuseFor(run, "challenge_expired");
    // The secret waiting, opened under either key; a first set-up or a replacement begun before the key changed is
    // confirmed under the current key (Q9). One that opens under neither key is 503, counting nothing.
    const matched = await matchWaiting(run, row, replacing ? "pending" : "secret", code, now);
    if (matched === "unusable") return keyUnusable(run.c);
    if (matched.step === null) return refuseFor(run, "wrong_code");
    const codes = replacing ? null : await newBackupCodes(run);
    const confirmed = await run.storage.confirmSecondFactor(caller.userId, sealed, matched.currentSealed, matched.step, codes === null ? null : codes.hashes, notifies(run));
    switch (confirmed?.outcome) {
      case "enabled":
        if (codes === null) throw new Error("confirmSecondFactor enabled a factor without backup codes");
        return success({ enabled: true, backupCodes: codes.shown });
      case "replaced":
        return success({ replaced: true });
      case "refused":
        return refuseFor(run, "challenge_expired");
      case "changed":
        if (round >= ROUNDS) return changedTwice(run.c);
        continue;
      default:
        throw new Error("confirmSecondFactor gave an outcome the storage interface does not name");
    }
  }
}

/**
 * POST {basePath}/second-factor/backup-codes/regenerate, with no body read. Makes ten new codes and calls
 * regenerateBackupCodes, which needs a recent reverification and uses it up and replaces every old code. 200
 * { backupCodes } with them, once; 404 not_found with no second factor; 403 reverification_required.
 */
async function regenerate(run: Run, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const codes = await newBackupCodes(run);
  const { sessionId, maxAgeSeconds } = bySession(run, caller);
  const regenerated = await run.storage.regenerateBackupCodes(sessionId, codes.hashes, maxAgeSeconds, notifies(run));
  switch (regenerated?.outcome) {
    case "regenerated":
      return success({ backupCodes: codes.shown });
    case "not_found":
      return refuse(run.c, "not_found");
    case "not_live":
      return refuse(run.c, "session_ended");
    case "reverification_required":
      return refuse(run.c, "reverification_required");
    default:
      throw new Error("regenerateBackupCodes gave an outcome the storage interface does not name");
  }
}

/**
 * POST {basePath}/second-factor/remove, with no body read. removeSecondFactor with the caller's session needs a recent
 * reverification and keeps it, deletes the factor with any pending replacement, ends the user's other sessions with
 * credential_removed and records second_factor_removed. 200 { done: true }; 404 not_found with no second factor; 403
 * reverification_required.
 */
async function remove(run: Run, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const removed = await run.storage.removeSecondFactor(bySession(run, caller), notifies(run));
  switch (removed?.outcome) {
    case "removed":
      return success({ done: true });
    case "not_found":
      return refuse(run.c, "not_found");
    case "not_live":
      return refuse(run.c, "session_ended");
    case "reverification_required":
      return refuse(run.c, "reverification_required");
    default:
      throw new Error("removeSecondFactor gave an outcome the storage interface does not name");
  }
}

/** Runs one second-factor route. A throw past the context check is 503 unavailable, as for every self-service route. */
export async function handleSecondFactor(route: SecondFactorRouteName, request: Request, ctx: SecondFactorRouteContext): Promise<Response> {
  if (!SECOND_FACTOR_ROUTES.includes(route)) throw new TypeError("handleSecondFactor: route must be one of the second-factor route names");
  const c = readContext(request, ctx, "handleSecondFactor", SECOND_FACTOR_STORAGE_OPERATIONS);
  const keys = routeKeys(ctx, "handleSecondFactor");
  const pending = ctx.pending ?? null;
  if (pending !== null && (!(pending.signInKey instanceof CryptoKey) || typeof pending.cookies?.clearSignin !== "function" || pending.pipeline === null || typeof pending.pipeline !== "object")) {
    throw new TypeError("handleSecondFactor: ctx.pending must hold the sign-in key, the cookie jar and the signing pipeline");
  }
  const run: Run = { c, storage: c.storage as SecondFactorStorage, keys, pending };
  return guarded(c, () => {
    switch (route) {
      case "secondFactorStart":
        return start(run, request);
      case "secondFactorConfirm":
        return confirm(run, request);
      case "secondFactorRegenerate":
        return regenerate(run, request);
      case "secondFactorRemove":
        return remove(run, request);
    }
  });
}
