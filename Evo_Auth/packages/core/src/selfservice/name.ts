// SPDX-License-Identifier: MIT
// POST {basePath}/account/name (REQ-0177, ARC-0103; review 15 section 5): a signed-in user changes their own display
// name. A self-service route in the style of POST {basePath}/account/unlink: the Bearer token and checkSession, then the
// body, then one self_service hit per session, then the change. The value is trimmed, then must be 1 to 128 UTF-16 code
// units, so an empty name is refused, since getEvoIdentity refuses an empty name claim; a control character or a lone
// surrogate is refused with a plain reason and never removed, as for passkey names: a person's own typing is never
// changed silently. There is no confirm-identity step, since the name is display data. The change fires user.updated
// through the webhook slot and records no auth event. The new name reaches the access token at its next refresh.
//
// A refusal a person can act on is 400 invalid_request with `reason`: name_length for an empty name or one of more than
// 128 units, name_characters for a control character or a lone surrogate. Nothing logs the name.

import { MAX_NAME_UNITS } from "../tokens/claims.js";
import type { Storage } from "../storage/index.js";
import {
  type SelfServiceContext,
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

/** The storage operation the name route calls besides the ones every self-service route has. */
export const NAME_STORAGE_OPERATIONS = Object.freeze(["setDisplayName"] as const satisfies readonly (keyof Storage)[]);

/** Why a name was refused: its length after trimming, or a character a person may not set. */
export type NameRefusalReason = "name_length" | "name_characters";

/** Whether a trimmed name can be stored, or why not. */
export function checkDisplayName(name: string): NameRefusalReason | null {
  if (name.length === 0 || name.length > MAX_NAME_UNITS) return "name_length";
  for (let i = 0; i < name.length; i += 1) {
    const unit = name.charCodeAt(i);
    if (unit < 0x20 || (unit >= 0x7f && unit <= 0x9f)) return "name_characters";
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = name.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return "name_characters";
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return "name_characters";
    }
  }
  return null;
}

/**
 * POST {basePath}/account/name with the JSON body { name }. 401 unauthenticated, 401 session_ended, 400 invalid_request
 * for a body that is not exactly { name } with a string, 400 invalid_request with reason name_length or name_characters,
 * 429 rate_limited (self_service per session), 503 unavailable; otherwise the trimmed name is stored and the answer is
 * 200 { done: true }. The handler has already matched the method and path and passed the Origin check.
 */
export async function handleAccountName(request: Request, ctx: SelfServiceContext): Promise<Response> {
  const c = readContext(request, ctx, "handleAccountName", NAME_STORAGE_OPERATIONS);
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");
    const body = await readJsonObject(request);
    if (body === null || !hasExactly(body.record, ["name"]) || !writtenOnce(body) || typeof body.record.name !== "string") return refuse(c, "invalid_request");
    const name = body.record.name.trim();
    const reason = checkDisplayName(name);
    if (reason !== null) {
      c.logger(`self_service.${reason}`, "invalid_request");
      return new Response(JSON.stringify({ error: "invalid_request", reason }), {
        status: 400,
        headers: { "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL },
      });
    }
    const limited = await countSelfService(c, caller);
    if (limited !== null) return limited;
    const storage = c.storage as unknown as Pick<Storage, "setDisplayName">;
    const changed = await storage.setDisplayName(caller.userId, name);
    if (changed?.outcome === "updated") return success({ done: true });
    if (changed?.outcome === "not_found") return refuse(c, "session_ended");
    throw new Error("setDisplayName gave an outcome the storage interface does not name");
  });
}
