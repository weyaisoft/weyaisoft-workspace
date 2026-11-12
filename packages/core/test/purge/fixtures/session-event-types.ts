// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// Compiled by types.test.ts, and it must compile without error. recordEvent's event type has no sessionId, so a flow
// cannot pass one; recordSessionEvent needs one; and recordSessionEvent is not a member of Operations, the flows object
// or Storage, so no adapter or route reaches it.

import { recordEvent, recordSessionEvent } from "../../../src/storage/flows/audit.js";
import { flows, type AuthEventInput, type Operations, type Storage, type Transaction } from "../../../src/storage/index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Has<T, K extends string> = K extends keyof T ? true : false;

export type Checks = [
  Expect<Equal<Has<AuthEventInput, "sessionId">, false>>,
  Expect<Equal<Has<Parameters<typeof recordEvent>[1], "sessionId">, false>>,
  Expect<Equal<Has<Parameters<Operations["recordEvent"]>[1], "sessionId">, false>>,
  Expect<Equal<Parameters<typeof recordSessionEvent>[1]["sessionId"], string>>,
  Expect<Equal<Has<Operations, "recordSessionEvent">, false>>,
  Expect<Equal<Has<typeof flows, "recordSessionEvent">, false>>,
  Expect<Equal<Has<Storage, "recordSessionEvent">, false>>,
];

declare const tx: Transaction;

// @ts-expect-error the event flow takes no session id
void recordEvent(tx, { type: "sign_out", userId: "u", sessionId: "s" });

// @ts-expect-error nor through the flows object
void flows.recordEvent(tx, { type: "sign_out", sessionId: "s" });

// @ts-expect-error the session-event writer needs one
void recordSessionEvent(tx, { type: "sign_out", userId: "u" });

void recordEvent(tx, { type: "user_banned", userId: "u" });
void recordSessionEvent(tx, { type: "sign_out", userId: "u", sessionId: "s" });
