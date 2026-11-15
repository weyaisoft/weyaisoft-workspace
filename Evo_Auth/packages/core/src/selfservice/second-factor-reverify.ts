// SPDX-License-Identifier: MIT
// POST {basePath}/second-factor/reverify (ARC-0120, REQ-0186; review 16 sections 8 and 13 point 2): a signed-in person
// with a second factor confirms their identity with an authenticator code or a backup code, the two ways besides a
// passkey that are open to them. Mounted only while secondFactor.enabled is on, beside the other second-factor routes.
//
// Order: the Origin check (the handler's), the Bearer token and checkSession, the body { method, code }, the refresh
// cookie of the caller's own session (reverified.ts), then the second-step buckets (ARC-0118): both are peeked first and
// a full one refuses with 429 and Retry-After, a right code included; a wrong code hits both. The handler, which alone
// holds the keys, opens the authenticator's secret and matches the code, or hashes the backup code; one storage
// operation, reverifyWithSecondFactor, accepts the step or uses the code up and stamps the session, so a code confirms
// once, as at sign-in. The answer carries a new access token, whose vat is the stamp just written.
//
// Nothing here logs a code, a secret or a hash, and no refusal quotes one. Refusals: 401 unauthenticated and
// session_ended; 400 invalid_request for a body that is not exactly { method, code } with method authenticator or
// backup_code; 401 invalid_refresh; 429 rate_limited; 404 not_found for a person with no second factor; 400
// invalid_request with reason wrong_code for a code that does not confirm (wrong, already used, or an earlier step);
// then the rotation's own refusals; 503 unavailable for a fault, a secret that will not open among them.

import type { AuthCookieJar } from "../cookies/index.js";
import type { PipelineContext } from "../pipeline/index.js";
import { bucketKey } from "../ratelimit/index.js";
import { hashBackupCode, matchTotp, openSecret } from "../second-factor/index.js";
import type { SecondFactorProof, Storage } from "../storage/index.js";
import { answerReverified, callerRefresh, readReverifiedContext } from "./reverified.js";
import {
  type Context,
  type SelfServiceContext,
  type SelfServiceStorage,
  SELF_SERVICE_CACHE_CONTROL,
  checkCaller,
  guarded,
  hasExactly,
  readContext,
  readJsonObject,
  refuse,
  verifyBearer,
  writtenOnce,
} from "./index.js";

/** The storage operations this route calls besides the ones every self-service route has. */
export const SECOND_FACTOR_REVERIFY_STORAGE_OPERATIONS = Object.freeze(["readSecondFactor", "reverifyWithSecondFactor"] as const satisfies readonly (keyof Storage)[]);

/** What the route takes besides the request: a self-service context, the cookie jar, the pipeline and the two keys. */
export interface SecondFactorReverifyContext extends SelfServiceContext {
  /** createCookies(config): the refresh candidates and signedOut. */
  readonly cookies: AuthCookieJar;
  /** The signing pipeline's context for this request; the new token is issued through it. */
  readonly pipeline: PipelineContext;
  readonly storage: SelfServiceStorage & Pick<Storage, (typeof SECOND_FACTOR_REVERIFY_STORAGE_OPERATIONS)[number]>;
  /** deriveSecondFactorSecretKey: opens authenticator secrets (ARC-0112). */
  readonly secretKey: CryptoKey;
  /** deriveBackupCodeKey: hashes backup codes (ARC-0114). */
  readonly backupCodeKey: CryptoKey;
}

/** The two ways this route takes (review 16 section 13 point 2). */
export const SECOND_FACTOR_REVERIFY_METHODS = Object.freeze(["authenticator", "backup_code"] as const);

type Method = (typeof SECOND_FACTOR_REVERIFY_METHODS)[number];

/** The most bytes the route reads from its body: room for the method and a code as a person types one. */
const MAX_BODY_BYTES = 256;

const ROUTE = "handleSecondFactorReverify";

/** The body { method, code }, written once, with a method this route takes and a code of at most 64 characters. */
async function readBody(request: Request): Promise<{ readonly method: Method; readonly code: string } | null> {
  const body = await readJsonObject(request, MAX_BODY_BYTES);
  if (body === null || !hasExactly(body.record, ["method", "code"]) || !writtenOnce(body)) return null;
  const { method, code } = body.record;
  if (typeof method !== "string" || !(SECOND_FACTOR_REVERIFY_METHODS as readonly string[]).includes(method)) return null;
  if (typeof code !== "string" || code.length === 0 || code.length > 64) return null;
  return { method: method as Method, code };
}

/** The two buckets of the second step for this user and this client address (ARC-0118). */
function buckets(c: Context, userId: string): readonly { readonly key: string; readonly limit: number; readonly windowSeconds: number }[] {
  const user = c.config.rateLimits.second_factor_user;
  const address = c.config.rateLimits.second_factor_address;
  return [
    { key: bucketKey("second_factor_user", userId), limit: user.limit, windowSeconds: user.windowSeconds },
    { key: bucketKey("second_factor_address", c.addressHash), limit: address.limit, windowSeconds: address.windowSeconds },
  ];
}

/** Peeks (counts nothing) or hits both buckets; the 429 refusal when one is full, otherwise null. */
async function countBuckets(c: Context, userId: string, peek: boolean): Promise<Response | null> {
  let refusal: Response | null = null;
  for (const { key, limit, windowSeconds } of buckets(c, userId)) {
    const answer = await c.storage.hitRateLimit(key, limit, windowSeconds, peek);
    if (answer?.outcome === "rate_limited") refusal ??= refuse(c, "rate_limited", answer.retryAfterSeconds);
    else if (answer?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  }
  return refusal;
}

/** A code that does not confirm: both buckets hit, then 400 invalid_request with reason wrong_code. */
async function wrongCode(c: Context, userId: string): Promise<Response> {
  // A wrong code is answered as a wrong code even when it filled a bucket; the next request is the one refused.
  await countBuckets(c, userId, false);
  c.logger("second_factor.reverify_refused", "invalid_request");
  return new Response(JSON.stringify({ error: "invalid_request", reason: "wrong_code" }), {
    status: 400,
    headers: { "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL },
  });
}

/** The proof the code makes for the user's row, or null when it does not match. */
async function proofOf(ctx: SecondFactorReverifyContext, c: Context, method: Method, code: string, secretSealed: string): Promise<SecondFactorProof | null> {
  if (method === "backup_code") {
    const hash = await hashBackupCode(ctx.backupCodeKey, code);
    return hash === null ? null : { method, hash };
  }
  const secret = await openSecret(ctx.secretKey, secretSealed);
  // A secret that will not open under the key is a fault of the deployment, never the request's.
  if (secret === null) throw new Error("a stored second-factor secret did not open");
  try {
    const step = await matchTotp(secret, code, Math.floor(c.clock() / 1000));
    return step === null ? null : { method, secretSealed, step };
  } finally {
    secret.fill(0);
  }
}

/** Runs POST {basePath}/second-factor/reverify. A throw past the context check is 503 unavailable. */
export async function handleSecondFactorReverify(request: Request, ctx: SecondFactorReverifyContext): Promise<Response> {
  const c = readContext(request, ctx, ROUTE, SECOND_FACTOR_REVERIFY_STORAGE_OPERATIONS);
  const fresh = readReverifiedContext(ctx, ROUTE);
  if (!(ctx.secretKey instanceof CryptoKey) || !(ctx.backupCodeKey instanceof CryptoKey)) {
    throw new TypeError(`${ROUTE}: ctx.secretKey and ctx.backupCodeKey must be the derived keys`);
  }
  const storage = c.storage as SecondFactorReverifyContext["storage"];
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");
    const body = await readBody(request);
    if (body === null) return refuse(c, "invalid_request");
    const candidates = await callerRefresh(c, fresh, request, caller.sessionId);
    if (candidates instanceof Response) return candidates;
    const limited = await countBuckets(c, caller.userId, true);
    if (limited !== null) return limited;

    const row = await storage.readSecondFactor(caller.userId);
    if (row === null || !row.confirmed) return refuse(c, "not_found");
    const proof = await proofOf(ctx, c, body.method, body.code, row.secretSealed);
    if (proof === null) return wrongCode(c, caller.userId);
    const notify = c.config.email.sender !== null;
    const outcome = await storage.reverifyWithSecondFactor(caller.sessionId, proof, notify);
    if (outcome?.outcome === "refused") return wrongCode(c, caller.userId);
    if (outcome?.outcome !== "reverified") throw new Error("reverifyWithSecondFactor gave an outcome the storage interface does not name");
    c.logger("second_factor.reverified");
    return answerReverified(c, fresh, caller.sessionId, candidates);
  });
}
