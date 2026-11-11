// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0056 REQ-0075 TST-0038
// Compiled by verified-candidate.test.ts. Every forgery below must be a type error; the expect-error
// directive above each one makes tsc fail if that line compiles.

import { type VerifiedCandidate, verifyRefresh } from "../../../src/crypto/index.js";

declare function store(candidate: VerifiedCandidate): void;

// @ts-expect-error an object literal with the right fields is not a VerifiedCandidate
const literal: VerifiedCandidate = { generation: 0, nonceHash: "fake" };

const plain = { generation: 0, nonceHash: "fake" };
// @ts-expect-error a plain object cannot be handed to a storage operation
store(plain);

// @ts-expect-error neither can a frozen one
store(Object.freeze({ generation: 0, nonceHash: "fake" }));

// The value verifyRefresh returns is accepted once junk is ruled out.
export async function accepted(key: CryptoKey, value: string, sessionId: string): Promise<void> {
  const candidate = await verifyRefresh(key, value, sessionId);
  // @ts-expect-error junk (null) is not a candidate
  store(candidate);
  if (candidate !== null) store(candidate);
}

export { literal };
