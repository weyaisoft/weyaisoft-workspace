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
// A refusal a person can act on is 400 invalid_request with `reason`: wrong_code for a code that does not match the
// secret waiting to be confirmed (or is not 6 digits), challenge_expired when nothing is waiting, or what waits is more
// than an hour old or was replaced by a later start. The rest are the self-service codes: 401 unauthenticated and
// session_ended, 403 reverification_required, 404 not_found (no second factor to change), 429 rate_limited, 503
// unavailable for a fault, a secret that will not open under the key among them.

import { formatBackupCode, generateBackupCodes, generateSecret, hashBackupCode, matchTotp, openSecret, otpauthUri, sealSecret, toBase32, encodeQr } from "../second-factor/index.js";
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

/** What a second-factor route takes besides the request: a self-service context and the two keys. */
export interface SecondFactorRouteContext extends SelfServiceContext {
  readonly storage: SecondFactorStorage;
  /** deriveSecondFactorSecretKey: seals and opens authenticator secrets (ARC-0112). */
  readonly secretKey: CryptoKey;
  /** deriveBackupCodeKey: hashes backup codes (ARC-0114). */
  readonly backupCodeKey: CryptoKey;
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
  readonly secretKey: CryptoKey;
  readonly backupCodeKey: CryptoKey;
}

/** A plain refusal the person can act on: 400 invalid_request with a reason, logged by the reason alone. */
function refuseFor(run: Run, reason: SecondFactorRefusalReason): Response {
  run.c.logger(`second_factor.${reason}`, "invalid_request");
  return new Response(JSON.stringify({ error: "invalid_request", reason }), {
    status: 400,
    headers: { "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL },
  });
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

/** Ten new backup codes as they are shown, and their keyed hashes as they are stored. */
async function newBackupCodes(run: Run): Promise<{ readonly shown: string[]; readonly hashes: string[] }> {
  const codes = generateBackupCodes();
  const hashes: string[] = [];
  for (const code of codes) {
    const hash = await hashBackupCode(run.backupCodeKey, code);
    if (hash === null) throw new Error("a generated backup code did not hash");
    hashes.push(hash);
  }
  return { shown: codes.map(formatBackupCode), hashes };
}

/**
 * POST {basePath}/second-factor/totp/start, with no body read. Makes a secret, seals it and calls startSecondFactor with
 * the caller's session, which needs a recent reverification and uses it up. With a confirmed authenticator the new
 * secret waits as a pending replacement and the old one keeps working until it is confirmed (review 16 section 13
 * point 6). 200 { secret, uri, qrSvg }; 403 reverification_required with nothing stored.
 */
async function start(run: Run, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  // The label: the address of the email account, otherwise the display name (review 16 section 3).
  const self = await run.c.storage.getSelf(caller.sessionId);
  if (self?.outcome !== "found" || self.user.id !== caller.userId) return refuse(run.c, "session_ended");
  const label = self.accounts.find((account) => account.provider === EMAIL_PROVIDER)?.login ?? self.user.displayName;
  const secret = generateSecret();
  try {
    const sealed = await sealSecret(run.secretKey, secret);
    const started = await run.storage.startSecondFactor(bySession(run, caller), sealed);
    switch (started?.outcome) {
      case "started": {
        const text = toBase32(secret);
        const uri = otpauthUri({ issuer: siteNameOf(run.c.config.publicUrl, run.c.config.appName), label, secretBase32: text });
        const body: SecondFactorStartBody = { secret: text, uri, qrSvg: encodeQr(uri) };
        return success(body);
      }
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
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const code = await readCode(request);
  if (code === null) return refuse(run.c, "invalid_request");
  const row = await run.storage.readSecondFactor(caller.userId);
  const replacing = row !== null && row.confirmed;
  const sealed = row === null ? undefined : replacing ? row.pendingSecretSealed : row.secretSealed;
  const since = row === null ? undefined : replacing ? row.pendingCreatedAt : row.createdAt;
  const now = run.c.clock();
  if (sealed === undefined || since === undefined || now - since > SECOND_FACTOR_PENDING_MS) return refuseFor(run, "challenge_expired");
  const secret = await openSecret(run.secretKey, sealed);
  // A secret that will not open under the key is a fault of the deployment, never the request's.
  if (secret === null) throw new Error("a stored second-factor secret did not open");
  let step: number | null;
  try {
    step = await matchTotp(secret, code, Math.floor(now / 1000));
  } finally {
    secret.fill(0);
  }
  if (step === null) return refuseFor(run, "wrong_code");
  const codes = replacing ? null : await newBackupCodes(run);
  const confirmed = await run.storage.confirmSecondFactor(caller.userId, sealed, step, codes === null ? null : codes.hashes, notifies(run));
  switch (confirmed?.outcome) {
    case "enabled":
      if (codes === null) throw new Error("confirmSecondFactor enabled a factor without backup codes");
      return success({ enabled: true, backupCodes: codes.shown });
    case "replaced":
      return success({ replaced: true });
    case "refused":
      return refuseFor(run, "challenge_expired");
    default:
      throw new Error("confirmSecondFactor gave an outcome the storage interface does not name");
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
  const { secretKey, backupCodeKey } = ctx;
  if (!(secretKey instanceof CryptoKey) || !(backupCodeKey instanceof CryptoKey)) {
    throw new TypeError("handleSecondFactor: ctx.secretKey and ctx.backupCodeKey must be the derived keys");
  }
  const run: Run = { c, storage: c.storage as SecondFactorStorage, secretKey, backupCodeKey };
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
