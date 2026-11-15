// SPDX-License-Identifier: MIT
// The two email buckets (ARC-0097, REQ-0161): email_send per client address, 10 an hour, and email_recipient per
// normalised address, 5 an hour, kept as accountSubject("email", address) so no address is a bucket key. The code route
// and the invitation routes count both before anything is written or sent.

import type { AuthConfig } from "../config/index.js";
import { accountSubject, bucketKey } from "../ratelimit/index.js";
import { EMAIL_PROVIDER } from "../storage/flows/email.js";
import type { Storage } from "../storage/index.js";

/**
 * Counts the two email buckets for a send to `address` (normalised) from this client: email_send per client address,
 * then email_recipient per address, keyed by accountSubject("email", address) so no address is stored in a bucket key.
 * The invitation route counts the same two (REQ-0162). Returns the refusal, or null when both admitted.
 */
export async function countEmailSend(
  storage: Pick<Storage, "hitRateLimit">,
  config: AuthConfig,
  addressHash: string,
  address: string,
): Promise<{ readonly retryAfterSeconds: number } | null> {
  for (const [bucket, subject] of [
    ["email_send", addressHash],
    ["email_recipient", await accountSubject(EMAIL_PROVIDER, address)],
  ] as const) {
    const { limit, windowSeconds } = config.rateLimits[bucket];
    const hit = await storage.hitRateLimit(bucketKey(bucket, subject), limit, windowSeconds);
    if (hit?.outcome === "rate_limited") return { retryAfterSeconds: hit.retryAfterSeconds };
    if (hit?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  }
  return null;
}
