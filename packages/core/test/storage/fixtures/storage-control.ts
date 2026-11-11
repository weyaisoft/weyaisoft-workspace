// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 TST-0039
// Negative controls for types.test.ts: each forgery here carries no @ts-expect-error, so tsc must report an error
// on every one. They prove the type check runs and that the brand, not something else, rejects the literal.

import type { Storage, VerifiedCandidate } from "../../../src/storage/index.js";

declare const storage: Storage;

export const forged: VerifiedCandidate = { generation: 0, nonceHash: "fake" };

void storage.exchangeRefresh("s", [{ generation: 0, nonceHash: "fake" }], "h");
