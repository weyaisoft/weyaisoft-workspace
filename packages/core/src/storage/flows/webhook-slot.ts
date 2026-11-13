// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077
// The one call of the webhook slot (OperationContext.webhookSlot, ARC-0064). The flows that write a user's row or that
// user's accounts, other than creation and deletion, call userUpdatedSlot once after their writes. With no slot set it
// reads and writes nothing, so an adapter that sets none (the in-memory adapter, Convex) sees each flow behave exactly
// as before. The slot is not one of the app's hooks: calling it never calls onUserUpdated, nor the other way round.

import type { Transaction } from "../transaction.js";

/**
 * Hands the slot, when set, `user.updated` with the user row read back after the operation's writes. An error the slot
 * throws is not caught, so the operation's writes are discarded as they are for a hook's error.
 */
export async function userUpdatedSlot(tx: Transaction, caller: string, userId: string): Promise<void> {
  const slot = tx.webhookSlot;
  if (slot === undefined) return;
  const user = await tx.get("users", userId);
  if (user === null) throw new Error(`${caller}: the user row cannot be read back`);
  await slot({ type: "user.updated", user });
}
