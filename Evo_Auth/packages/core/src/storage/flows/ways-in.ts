// SPDX-License-Identifier: MIT
// The last-way-in rule (ARC-0048, ARC-0077): a user's provider accounts and passkeys are counted together, so neither
// unlinking an account nor removing a passkey, by the user or by an admin, can leave a user with no way to sign in.
// unlinkAccount and removePasskey both ask this one helper. It reads at most two rows of each table.

import type { Transaction } from "../transaction.js";

/** The one row a change is about to delete: an account or a passkey, by its id. */
export interface RemovedWayIn {
  readonly table: "accounts" | "passkeys";
  readonly id: string;
}

/** True when the user still has an account or a passkey once `removing` is deleted. */
export async function leavesAWayIn(tx: Transaction, userId: string, removing: RemovedWayIn): Promise<boolean> {
  const accounts = await tx.query("accounts", "by_userId", { eq: [userId], limit: 2 });
  if (accounts.some((row) => !(removing.table === "accounts" && row._id === removing.id))) return true;
  const passkeys = await tx.query("passkeys", "by_userId", { eq: [userId], limit: 2 });
  return passkeys.some((row) => !(removing.table === "passkeys" && row._id === removing.id));
}
