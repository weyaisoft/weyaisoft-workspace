"use server";
// SPDX-License-Identifier: MIT
// The protected page's server action, "Export my data". It reads the session with requireAuthForAction, which answers
// { ok: false, error: "unauthenticated" } rather than redirecting or throwing (Next.js masks a thrown error in
// production), and the action returns that failure as it is: the client calls it through useFreshSession, which
// refreshes the token once and calls it again. The export also needs a recent confirmation of identity: with none in the
// last 5 minutes it answers reverification_required, and useReverification opens the confirm-identity dialog.

import { requireRecentVerification } from "@evo-auth/core";

import { evo } from "../../lib/auth";
import { EXPORT_MAX_AGE_SECONDS } from "../../shared/export";

export type ExportResult =
  | { readonly ok: true; readonly data: { readonly name: string; readonly userId: string } }
  | { readonly ok: false; readonly error: "unauthenticated" }
  | { readonly ok: false; readonly error: "reverification_required"; readonly maxAgeSeconds: number };

export async function exportData(): Promise<ExportResult> {
  const session = await evo.requireAuthForAction();
  if (!session.ok) return session;
  const recent = requireRecentVerification(session.auth, { maxAgeSeconds: EXPORT_MAX_AGE_SECONDS });
  if (!recent.ok) return recent;
  return { ok: true, data: { name: session.auth.user.name, userId: session.auth.user.id } };
}
