// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 ARC-0025 IMP-0022
// A signer that can be made to fail on demand (ARC-0025). It wraps the real signer of createAccessTokenSigner(config)
// and has the same signAccessToken(signingKey, input) method, so the signing pipeline (ARC-0034, IMP-0039) can be given
// it in place of the real one. A failure is a thrown error; otherwise the real signer's result passes through unchanged.

import type { AuthConfig } from "../src/config/validate.js";
import { type AccessTokenSigner, createAccessTokenSigner } from "../src/tokens/sign.js";

export interface FailingSigner extends AccessTokenSigner {
  /** Makes the next `count` calls throw (one by default). Counts add to any still pending. */
  failNext(count?: number): void;
  /** Makes every call throw until heal() is called. */
  failAll(): void;
  /** Stops failing: clears pending failures and failAll. */
  heal(): void;
  /** How many calls reached the signer, failed or not. */
  readonly calls: number;
}

/** Wraps createAccessTokenSigner(config). A failure throws a plain Error whose text names no key or token. */
export function createFailingSigner(config: AuthConfig): FailingSigner {
  const real = createAccessTokenSigner(config);
  let pending = 0;
  let always = false;
  let calls = 0;
  return {
    async signAccessToken(signingKey, input) {
      calls += 1;
      if (always) throw new Error("failing signer: told to fail every call");
      if (pending > 0) {
        pending -= 1;
        throw new Error("failing signer: told to fail this call");
      }
      return real.signAccessToken(signingKey, input);
    },
    failNext(count = 1) {
      if (!Number.isInteger(count) || count < 1) throw new RangeError("failNext: the count must be a positive integer");
      pending += count;
    },
    failAll() {
      always = true;
    },
    heal() {
      pending = 0;
      always = false;
    },
    get calls() {
      return calls;
    },
  };
}
