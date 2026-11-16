// SPDX-License-Identifier: MIT
// POST {basePath}/account/username (review 18 section 5, section 12 points 3 and 5; ARC-0138): a signed-in user sets,
// changes or removes their own username. Listed only while usernames.enabled is true; a self-service route in the style
// of POST {basePath}/account/name: the Bearer token and checkSession, then the body, then one hit on the username_change
// bucket per user, which counts every attempt, refused ones included, so a signed-in person can try at most 10 names a
// day; then the rule and the reserved list (both public, so they cost the bucket like any other attempt), then the one
// storage operation that checks the name is free and writes it.
//
// The first name needs no reverification: a username is a second name for a password the person already has. Changing
// or removing a held name needs a recent one (point 3), which the operation checks and uses up (section 14 C3); the profile asks
// for it only when the route answers 403 reverification_required. A user without an email account may remove a name they
// hold (point 5), and cannot set one (400 no_email_account).
//
// A refusal a person can act on is 400 invalid_request with `reason`: username_invalid, username_reserved, username_taken
// or no_email_account. Nothing logs the name.

import { bucketKey } from "../ratelimit/index.js";
import type { Storage } from "../storage/index.js";
import { checkUsername } from "../usernames/rule.js";
import {
  type Context,
  type SelfServiceContext,
  SELF_SERVICE_CACHE_CONTROL,
  checkCaller,
  guarded,
  hasExactly,
  readContext,
  readJsonObject,
  refuse,
  success,
  verifyBearer,
  writtenOnce,
} from "./index.js";

/** The storage operation the username route calls besides the ones every self-service route has. */
export const USERNAME_STORAGE_OPERATIONS = Object.freeze(["changeUsername"] as const satisfies readonly (keyof Storage)[]);

/** Why a username was refused, sent beside invalid_request as `reason`. */
export type UsernameRefusalReason = "username_invalid" | "username_reserved" | "username_taken" | "no_email_account";

function refuseWith(c: Context, reason: UsernameRefusalReason): Response {
  c.logger(`self_service.${reason}`, "invalid_request");
  return new Response(JSON.stringify({ error: "invalid_request", reason }), {
    status: 400,
    headers: { "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL },
  });
}

/**
 * POST {basePath}/account/username with the JSON body { username } (a string) or { username: null }. 401 unauthenticated,
 * 401 session_ended, 400 invalid_request for a body that is not exactly that, 429 rate_limited (username_change per user,
 * with Retry-After), 400 invalid_request with reason username_invalid or username_reserved (the rule on the lower-cased
 * name, then the reserved list), 403 reverification_required (a change or removal of a held name without a recent
 * reverification), 400 with reason username_taken or no_email_account, 503 unavailable; otherwise 200 { username } with
 * the name now held, or null. A removal for a user holding none and a set to the name already held change nothing and
 * answer the same 200. The handler has already matched the method and path and passed the Origin check.
 */
export async function handleAccountUsername(request: Request, ctx: SelfServiceContext): Promise<Response> {
  const c = readContext(request, ctx, "handleAccountUsername", USERNAME_STORAGE_OPERATIONS);
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");
    const body = await readJsonObject(request);
    if (body === null || !hasExactly(body.record, ["username"]) || !writtenOnce(body)) return refuse(c, "invalid_request");
    const given: unknown = body.record.username;
    if (given !== null && typeof given !== "string") return refuse(c, "invalid_request");

    const { limit, windowSeconds } = c.config.rateLimits.username_change;
    const hit = await c.storage.hitRateLimit(bucketKey("username_change", caller.userId), limit, windowSeconds);
    if (hit?.outcome === "rate_limited") return refuse(c, "rate_limited", hit.retryAfterSeconds);
    if (hit?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");

    let username: string | null = null;
    if (given !== null) {
      const checked = checkUsername(given, c.config.usernames.reserved);
      if (!checked.ok) return refuseWith(c, checked.reason);
      username = checked.username;
    }
    const storage = c.storage as unknown as Pick<Storage, "changeUsername">;
    const changed = await storage.changeUsername({ sessionId: caller.sessionId, maxAgeSeconds: c.config.reverification.maxAgeSeconds }, username);
    switch (changed?.outcome) {
      case "set":
      case "changed":
      case "removed":
      case "unchanged":
        if (changed.outcome !== "unchanged") c.logger(`self_service.username_${changed.outcome}`);
        return success({ username: changed.username });
      case "taken":
        return refuseWith(c, "username_taken");
      case "no_email_account":
        return refuseWith(c, "no_email_account");
      case "reverification_required":
        return refuse(c, "reverification_required");
      case "not_live":
        return refuse(c, "session_ended");
      default:
        throw new Error("changeUsername gave an outcome the storage interface does not name");
    }
  });
}
