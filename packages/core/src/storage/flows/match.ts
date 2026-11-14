// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0066 REQ-0081 ARC-0005 ARC-0008 IMP-0051
// The storage part of the refresh matcher (ARC-0008 M1 to M3, REQ-0081) and the one liveness rule, sessionIsLive,
// that every storage check calls. matchRefresh runs inside the calling operation's transaction and only reads: the
// session through by_sessionId and its user, whatever the number of candidates. The calling operation (exchangeRefresh,
// signOut, reverifyStart, completeSignIn for the replaced session) acts on the outcome and writes from the rows it
// hands back. It is not a registry operation; the flow files import it from here.

import type { SessionDoc, UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import type { VerifiedCandidate } from "../verified-candidate.js";

/**
 * True when the session is live at `now`: revokedAt unset, `now` before expiresAt, the user neither banned nor
 * deleted, and revokedAllAt unset or earlier than the session's createdAt (ARC-0008), unless the session's sparedAt
 * equals revokedAllAt: the session a credential removal was made from, which that removal's revoke-all leaves live
 * (review 14 section 16.2). A missing user row is not live.
 * `now` is the calling operation's `tx.now()`, never a clock of its own.
 */
export function sessionIsLive(user: UserDoc | null, session: SessionDoc, now: number): boolean {
  if (user === null) return false;
  if (session.revokedAt !== undefined) return false;
  if (!(now < session.expiresAt)) return false;
  if (user.bannedAt !== undefined || user.deletedAt !== undefined) return false;
  if (user.revokedAllAt !== undefined && !(user.revokedAllAt < session.createdAt) && session.sparedAt !== user.revokedAllAt) return false;
  return true;
}

/**
 * The matcher's outcome. Every outcome hands back the rows it read, so the caller writes from them without reading
 * again; `none` with no session row has neither.
 * - `none`: no session row, or a live session for which no candidate is current, grace or reuse (only newer
 *   generations, or no candidates).
 * - `not_live`: the session row exists and sessionIsLive is false, whatever the candidates; `user` is null when the
 *   user row is missing.
 * - `reuse`: at least one candidate is a superseded token of a live session (M3: it wins over any match).
 * - `match`: no reuse, and `candidate` is the first current or grace candidate in order; `kind` says which.
 */
export type RefreshMatch =
  | { readonly outcome: "none"; readonly session: null; readonly user: null }
  | { readonly outcome: "none"; readonly session: SessionDoc; readonly user: UserDoc }
  | { readonly outcome: "not_live"; readonly session: SessionDoc; readonly user: UserDoc | null }
  | { readonly outcome: "reuse"; readonly session: SessionDoc; readonly user: UserDoc }
  | {
      readonly outcome: "match";
      readonly kind: "current" | "grace";
      readonly candidate: VerifiedCandidate;
      readonly session: SessionDoc;
      readonly user: UserDoc;
    };

type Classification = "current" | "grace" | "reuse" | "newer";

/** M2 for one candidate, with c the session's currentGeneration and the grace window in milliseconds. */
function classify(candidate: VerifiedCandidate, session: SessionDoc, now: number, graceMs: number): Classification {
  const c = session.currentGeneration;
  if (candidate.generation > c) return "newer";
  if (candidate.generation === c) return session.currentNonceHashes.includes(candidate.nonceHash) ? "current" : "reuse";
  if (
    candidate.generation === c - 1 &&
    graceMs > 0 &&
    session.previousNonceHash !== undefined &&
    candidate.nonceHash === session.previousNonceHash &&
    session.previousUsedAt !== undefined &&
    now - session.previousUsedAt >= 0 &&
    now - session.previousUsedAt <= graceMs
  ) {
    return "grace";
  }
  return "reuse";
}

/**
 * Matches the verified refresh candidates of one request to the session they name (ARC-0008, REQ-0081). M1: one read
 * of the session through by_sessionId and, when it exists, one of its user; no row is `none` and a session that is
 * not live is `not_live`. M2 classifies each candidate; M3: any reuse candidate makes the outcome `reuse`, otherwise
 * the first current or grace candidate is the match, otherwise `none`. Writes nothing; never throws for anything the
 * stored rows or the candidates hold.
 */
export async function matchRefresh(
  tx: Transaction,
  sessionId: string,
  candidates: readonly VerifiedCandidate[],
): Promise<RefreshMatch> {
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return { outcome: "none", session: null, user: null };
  const user = await tx.get("users", session.userId);
  const now = tx.now();
  if (user === null || !sessionIsLive(user, session, now)) return { outcome: "not_live", session, user };

  const graceMs = tx.settings.refreshReuseGraceSeconds * 1000;
  let first: { readonly kind: "current" | "grace"; readonly candidate: VerifiedCandidate } | null = null;
  for (const candidate of candidates) {
    const kind = classify(candidate, session, now, graceMs);
    if (kind === "reuse") return { outcome: "reuse", session, user };
    if (first === null && (kind === "current" || kind === "grace")) first = { kind, candidate };
  }
  if (first === null) return { outcome: "none", session, user };
  return { outcome: "match", kind: first.kind, candidate: first.candidate, session, user };
}
