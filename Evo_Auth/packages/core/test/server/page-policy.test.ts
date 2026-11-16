// SPDX-License-Identifier: MIT
// TST-0239, the policy and nonce part (ARC-0155): pagePolicy's text for every shape, pinned string for string against
// what packages/nextjs/src/server/csp.ts, examples/tanstack-server/src/lib/csp.server.ts and
// examples/tanstack-convex/src/lib/csp.server.ts built before they moved onto it; createNonce's form.

import { describe, expect, it } from "vitest";

import { createNonce, pagePolicy } from "../../src/index.js";

const N = "AAAAAAAAAAAAAAAAAAAAAA==";

// The production text every stack shipped, written out in full.
const PRODUCTION =
  `default-src 'self'; script-src 'self' 'nonce-${N}'; style-src 'self'; img-src 'self' https: data:; connect-src 'self'; ` +
  "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

describe("pagePolicy", () => {
  it("with no option is the production text, exactly", () => {
    expect(pagePolicy(N)).toBe(PRODUCTION);
    expect(pagePolicy(N, {})).toBe(PRODUCTION);
    expect(pagePolicy(N, { scriptEval: false, inlineStyles: false, connectSrc: [] })).toBe(PRODUCTION);
  });

  it("scriptEval alone adds 'unsafe-eval' to script-src and changes nothing else", () => {
    expect(pagePolicy(N, { scriptEval: true })).toBe(PRODUCTION.replace(`'nonce-${N}'`, `'nonce-${N}' 'unsafe-eval'`));
  });

  it("inlineStyles alone adds 'unsafe-inline' to style-src and changes nothing else (the TanStack development policy)", () => {
    expect(pagePolicy(N, { inlineStyles: true })).toBe(PRODUCTION.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'"));
  });

  it("scriptEval and inlineStyles together are Next.js's development policy, exactly", () => {
    expect(pagePolicy(N, { scriptEval: true, inlineStyles: true })).toBe(
      `default-src 'self'; script-src 'self' 'nonce-${N}' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; ` +
        "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
  });

  it("connectSrc adds each source after 'self', in order, and only to connect-src", () => {
    expect(pagePolicy(N, { connectSrc: ["ws://localhost:24678"] })).toBe(PRODUCTION.replace("connect-src 'self'", "connect-src 'self' ws://localhost:24678"));
    // The Convex example's production text: its deployment's origin and socket.
    expect(pagePolicy(N, { connectSrc: ["https://x.convex.cloud", "wss://x.convex.cloud"] })).toBe(
      PRODUCTION.replace("connect-src 'self'", "connect-src 'self' https://x.convex.cloud wss://x.convex.cloud"),
    );
  });

  it("all three together change exactly the three directives", () => {
    expect(pagePolicy(N, { scriptEval: true, inlineStyles: true, connectSrc: ["ws://a:1"] })).toBe(
      `default-src 'self'; script-src 'self' 'nonce-${N}' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; ` +
        "connect-src 'self' ws://a:1; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
  });

  it("never loosens the fixed directives whatever the options", () => {
    for (const options of [{}, { scriptEval: true }, { inlineStyles: true }, { connectSrc: ["ws://a:1"] }, { scriptEval: true, inlineStyles: true, connectSrc: ["ws://a:1"] }]) {
      const parts = pagePolicy(N, options).split("; ");
      for (const fixed of ["default-src 'self'", "img-src 'self' https: data:", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"]) {
        expect(parts).toContain(fixed);
      }
      expect(parts).toHaveLength(9);
      expect(pagePolicy(N, options)).not.toMatch(/unsafe-hashes|\*|http:/);
    }
  });
});

describe("createNonce", () => {
  it("is 16 random bytes in standard base64, new each time", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const nonce = createNonce();
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(atob(nonce)).toHaveLength(16);
      seen.add(nonce);
    }
    expect(seen.size).toBe(50);
  });
});
