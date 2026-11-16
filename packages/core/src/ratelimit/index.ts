// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 ARC-0011 ARC-0012 IMP-0012
// What route code calls to use the rate limiter (ARC-0011): the storage key of a bucket, the two per-address helpers,
// the hash of a provider account and the hash of a hub client and address. The bucket names are the twenty-one of the configuration definition and the limits
// and windows come from the validated config's rateLimits, never from a table of their own. The helpers take the
// storage adapter the routes hold (the `Storage` of @evo-auth/core/storage); the storage flows hash nothing, so the
// subject of a key arrives here already hashed or as plain text the caller has (the client-address HMAC, a session
// id, `all`). No error or result carries a subject.

import { RATE_LIMIT_BUCKETS, type AuthConfig, type RateLimitBucket } from "../config/index.js";
import { base64urlEncode, sha256 } from "../crypto/index.js";
import type { HitRateLimitOutcome, Storage } from "../storage/index.js";

/** The slice of the adapter the helpers use. */
export type RateLimitStorage = Pick<Storage, "hitRateLimit">;

/** The `rateLimits` of the validated config: limit and windowSeconds of each of the twenty-one buckets. */
export type RateLimitSettings = AuthConfig["rateLimits"];

/** The buckets whose subject is the client-address HMAC. */
export const ADDRESS_BUCKETS = Object.freeze(["redirect_fallback", "callback_refusal", "self_read", "authorize", "token", "passkey_signin"] as const);

export type AddressBucket = (typeof ADDRESS_BUCKETS)[number];

/** The answer of the per-address helpers: admitted, or refused with the seconds for the Retry-After header. */
export type BucketAnswer = { readonly outcome: "allowed" } | { readonly outcome: "rate_limited"; readonly retryAfterSeconds: number };

const BUCKET_NAMES: ReadonlySet<string> = new Set(RATE_LIMIT_BUCKETS.map((definition) => definition.bucket));
const ADDRESS_BUCKET_NAMES: ReadonlySet<string> = new Set(ADDRESS_BUCKETS);

function requireBucket(name: unknown, caller: string): asserts name is RateLimitBucket {
  if (typeof name !== "string" || !BUCKET_NAMES.has(name)) throw new TypeError(`${caller}: bucket must be one of the twenty-one rate-limit bucket names`);
}

function requireSubject(subject: unknown, caller: string, what: string): asserts subject is string {
  if (typeof subject !== "string" || subject.length === 0) throw new TypeError(`${caller}: ${what} must be a non-empty string`);
}

function requireAddressBucket(name: unknown, caller: string): asserts name is AddressBucket {
  if (typeof name !== "string" || !ADDRESS_BUCKET_NAMES.has(name)) {
    throw new TypeError(`${caller}: bucket must be one of the per-address buckets (${ADDRESS_BUCKETS.join(", ")})`);
  }
}

function requireStorage(storage: unknown, caller: string): asserts storage is RateLimitStorage {
  if (storage === null || typeof storage !== "object" || typeof (storage as { hitRateLimit?: unknown }).hitRateLimit !== "function") {
    throw new TypeError(`${caller}: storage must be the storage adapter`);
  }
}

function settingOf(rateLimits: RateLimitSettings, bucket: RateLimitBucket, caller: string): { readonly limit: number; readonly windowSeconds: number } {
  const setting = (rateLimits as Partial<RateLimitSettings> | null | undefined)?.[bucket];
  if (setting === undefined || typeof setting.limit !== "number" || typeof setting.windowSeconds !== "number") {
    throw new TypeError(`${caller}: rateLimits must be the validated config's rateLimits`);
  }
  return setting;
}

/**
 * The storage key of a bucket's row: `<bucket>:<subject>`. The bucket is checked against the twenty-one names; the subject
 * is a non-empty string the caller already has (the client-address HMAC, the session id, the hash from
 * accountSubject, or `all`). A wrong argument is a TypeError that names the argument and never its value.
 */
export function bucketKey(bucket: RateLimitBucket, subject: string): string {
  requireBucket(bucket, "bucketKey");
  requireSubject(subject, "bucketKey", "subject");
  return `${bucket}:${subject}`;
}

/**
 * The subject of a sign_in_account key: the SHA-256 of `provider:providerUserId` as base64url, made before the
 * storage operation so the flow never hashes. Both parts are non-empty strings or a TypeError is thrown.
 */
export async function accountSubject(provider: string, providerUserId: string): Promise<string> {
  requireSubject(provider, "accountSubject", "provider");
  requireSubject(providerUserId, "accountSubject", "providerUserId");
  return base64urlEncode(await sha256(`${provider}:${providerUserId}`));
}

/**
 * The subject of the hub's token bucket for a request whose client the client rule accepted (ARC-0011, ARC-0051): the
 * SHA-256 of `<address HMAC>:<client id>` as base64url, so refusals are counted per client and address and one
 * client's lockout never reaches another client behind the same address. The address HMAC is base64url and holds no
 * colon, so the pair is unambiguous. A request the client rule refused has no client to name and is counted against
 * the address HMAC alone. Both parts are non-empty strings or a TypeError is thrown.
 */
export async function clientAddressSubject(clientId: string, addressHmac: string): Promise<string> {
  requireSubject(clientId, "clientAddressSubject", "clientId");
  requireSubject(addressHmac, "clientAddressSubject", "addressHmac");
  return base64urlEncode(await sha256(`${addressHmac}:${clientId}`));
}

/**
 * Peeks each listed per-address bucket for the address, in order, and returns the first refusal, or admits. Nothing
 * is counted or written. `addressHmac` is the `addressHash` of resolveClientAddress, or for the token bucket of an
 * accepted client the subject clientAddressSubject made from it.
 */
export async function checkAddressBuckets(
  storage: RateLimitStorage,
  buckets: readonly AddressBucket[],
  addressHmac: string,
  rateLimits: RateLimitSettings,
): Promise<BucketAnswer> {
  requireStorage(storage, "checkAddressBuckets");
  if (!Array.isArray(buckets)) throw new TypeError("checkAddressBuckets: buckets must be a list of bucket names");
  requireSubject(addressHmac, "checkAddressBuckets", "addressHmac");
  for (const bucket of buckets) requireAddressBucket(bucket, "checkAddressBuckets");
  for (const bucket of buckets) {
    const { limit, windowSeconds } = settingOf(rateLimits, bucket, "checkAddressBuckets");
    const answer: HitRateLimitOutcome = await storage.hitRateLimit(bucketKey(bucket, addressHmac), limit, windowSeconds, true);
    if (answer.outcome === "rate_limited") return answer;
  }
  return { outcome: "allowed" };
}

/**
 * Counts one hit on a per-address bucket for the address and returns whether it was admitted. The route calls it for
 * callback_refusal only when the request is refused after the sign-in cookie opened, and for authorize and token only
 * when the hub's route refuses the request; no helper counts a success. `addressHmac` is as for checkAddressBuckets.
 */
export async function countRefusal(
  storage: RateLimitStorage,
  bucket: AddressBucket,
  addressHmac: string,
  rateLimits: RateLimitSettings,
): Promise<BucketAnswer> {
  requireStorage(storage, "countRefusal");
  requireAddressBucket(bucket, "countRefusal");
  requireSubject(addressHmac, "countRefusal", "addressHmac");
  const { limit, windowSeconds } = settingOf(rateLimits, bucket, "countRefusal");
  const answer = await storage.hitRateLimit(bucketKey(bucket, addressHmac), limit, windowSeconds);
  return answer.outcome === "rate_limited" ? answer : { outcome: "allowed" };
}
