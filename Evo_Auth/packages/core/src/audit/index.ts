// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0021 ARC-0011 ARC-0014 IMP-0033
// What route code calls to record the redirect_fallback audit event (ARC-0014, REQ-0016). The event is written only
// while two rate-limit buckets admit it: the site-wide redirect_fallback_site (subject `all`) is hit first, and only
// when it admits is redirect_fallback hit for the client address. So at most one event per address and one hundred
// across the site in each window, and above the site limit no row of any kind is written. A tripped limit never
// throws: the fallback itself still happens and only the event is skipped. The flow file that writes the event may
// not import the bucket helpers, so the gate lives here, in route code.

import type { RateLimitSettings } from "../ratelimit/index.js";
import { bucketKey } from "../ratelimit/index.js";
import type { Storage } from "../storage/index.js";

/** The slice of the adapter the helper uses. */
export type AuditStorage = Pick<Storage, "hitRateLimit" | "recordEvent">;

function requireStorage(storage: unknown): asserts storage is AuditStorage {
  const held = storage as { hitRateLimit?: unknown; recordEvent?: unknown } | null;
  if (held === null || typeof held !== "object" || typeof held.hitRateLimit !== "function" || typeof held.recordEvent !== "function") {
    throw new TypeError("recordRedirectFallback: storage must be the storage adapter");
  }
}

function settingOf(rateLimits: RateLimitSettings, bucket: "redirect_fallback_site" | "redirect_fallback"): { readonly limit: number; readonly windowSeconds: number } {
  const setting = (rateLimits as Partial<RateLimitSettings> | null | undefined)?.[bucket];
  if (setting === undefined || typeof setting.limit !== "number" || typeof setting.windowSeconds !== "number") {
    throw new TypeError("recordRedirectFallback: rateLimits must be the validated config's rateLimits");
  }
  return setting;
}

/**
 * Records a redirect_fallback event for the address when both buckets admit it, and returns whether the event was
 * recorded. `addressHmac` is the `addressHash` of resolveClientAddress; `rateLimits` is the validated config's
 * rateLimits. Above either limit it returns false and the caller falls back as usual.
 */
export async function recordRedirectFallback(storage: AuditStorage, addressHmac: string, rateLimits: RateLimitSettings): Promise<boolean> {
  requireStorage(storage);
  if (typeof addressHmac !== "string" || addressHmac.length === 0) throw new TypeError("recordRedirectFallback: addressHmac must be a non-empty string");
  const site = settingOf(rateLimits, "redirect_fallback_site");
  const address = settingOf(rateLimits, "redirect_fallback");

  const siteAnswer = await storage.hitRateLimit(bucketKey("redirect_fallback_site", "all"), site.limit, site.windowSeconds);
  if (siteAnswer.outcome === "rate_limited") return false;
  const addressAnswer = await storage.hitRateLimit(bucketKey("redirect_fallback", addressHmac), address.limit, address.windowSeconds);
  if (addressAnswer.outcome === "rate_limited") return false;
  await storage.recordEvent({ type: "redirect_fallback" });
  return true;
}
