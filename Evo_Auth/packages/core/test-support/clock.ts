// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 ARC-0025 IMP-0022
// The fake clock (ARC-0025). Core already has one, in the in-memory adapter; this re-exports it so a test imports every
// helper from one place, and adds the one-line adapter the token verifier's `clock` option needs, so a single clock can
// drive the memory adapter and the verifier together.

export { DEFAULT_CLOCK_START, createMemoryClock, type MemoryClock } from "../src/testing/memory-adapter.js";

import type { MemoryClock } from "../src/testing/memory-adapter.js";

/** A clock function for createAccessTokenVerifier's `clock` option: it reads the memory clock on every call. */
export function clockFunction(clock: MemoryClock): () => number {
  return () => clock.now();
}
