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

// TST-0257, core's part (review 19 section 18 V3, V10): each connectSrc entry must be one exact http, https, ws or wss origin.
describe("pagePolicy's check of connectSrc", () => {
  // The message is fixed text that names the position: equal to it, it cannot carry the refused value.
  const message = (position: string): string =>
    position === "connectSrc"
      ? "pagePolicy: connectSrc must be an array of origins"
      : `pagePolicy: ${position} must be an exact http, https, ws or wss origin, such as https://example.com`;
  const refused = (connectSrc: unknown, position: string): void => {
    let thrown: unknown;
    let policy: string | undefined;
    try {
      policy = pagePolicy(N, { connectSrc: connectSrc as readonly string[] });
    } catch (error) {
      thrown = error;
    }
    expect(policy).toBeUndefined();
    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as TypeError).message).toBe(message(position));
  };

  it("refuses an entry that would add a directive: https://a.com; script-src 'unsafe-inline' (the case that must fail)", () => {
    refused(["https://a.com; script-src 'unsafe-inline'"], "connectSrc[0]");
    refused(["https://ok.example", "https://a.com; script-src 'unsafe-inline'"], "connectSrc[1]");
  });

  it("accepts exact origins, in order after 'self', with every other directive the policy made without them", () => {
    const sources = ["https://a.convex.cloud", "wss://a.convex.cloud", "http://127.0.0.1:3210", "ws://localhost:24678", "http://[::1]:3210"];
    const policy = pagePolicy(N, { connectSrc: sources });
    const parts = policy.split("; ");
    const without = PRODUCTION.split("; ");
    expect(parts).toHaveLength(without.length);
    for (const [index, part] of parts.entries()) {
      if (part.startsWith("connect-src ")) expect(part).toBe(`connect-src 'self' ${sources.join(" ")}`);
      else expect(part).toBe(without[index]);
    }
  });

  it("accepts the TanStack examples' values: URL.origin output, the socket built from URL.host and Vite's live-reload socket", () => {
    for (const url of ["https://happy-otter-123.convex.cloud", "http://127.0.0.1:3210"]) {
      const convex = new URL(url);
      const socket = `${convex.protocol === "https:" ? "wss:" : "ws:"}//${convex.host}`;
      expect(pagePolicy(N, { connectSrc: [convex.origin, socket] })).toContain(`connect-src 'self' ${convex.origin} ${socket};`);
    }
    expect(pagePolicy(N, { connectSrc: ["ws://localhost:24678"] })).toContain("connect-src 'self' ws://localhost:24678;");
  });

  it("refuses *, scheme-only sources and wildcard hosts", () => {
    for (const entry of ["*", "https:", "data:", "blob:", "https://*.convex.cloud", "wss://*.convex.cloud", "https://*"]) refused([entry], "connectSrc[0]");
  });

  it("refuses keywords, nonces and hashes", () => {
    for (const entry of ["'self'", "'unsafe-inline'", "'unsafe-eval'", "'none'", "'nonce-abc'", "'sha256-abc'", "https://'self'"]) {
      refused([entry], "connectSrc[0]");
    }
  });

  it("refuses anything that is not exactly its own origin: a path, upper case, a default port, a user, a query or a fragment", () => {
    for (const entry of ["https://a.com/", "https://a.com/x", "https://A.com", "HTTPS://a.com", "https://a.com:443", "http://a.com:80", "wss://a.com:443", "https://user@a.com", "https://user:pw@a.com", "https://a.com?x", "https://a.com#x"]) {
      refused([entry], "connectSrc[0]");
    }
  });

  it("refuses other schemes, separators and white space anywhere", () => {
    for (const entry of ["ftp://a.com", "file:///x", "javascript:x", "https://a.com,https://b.com", "https://a.com;", " https://a.com", "https://a.com ", "https://a .com", "https://a.com\n", "https://a.com\tb", ""]) {
      refused([entry], "connectSrc[0]");
    }
  });

  it("refuses a host with anything but letters, digits, dots and hyphens, or a bracketed IPv6 address", () => {
    for (const entry of ["https://a_b.com", "https://a!b.com", "https://a$b.com", "https://a&b.com", "https://a'b.com", "https://a(b).com", "https://a+b.com", "https://a=b.com", "https://a~b.com"]) {
      refused([entry], "connectSrc[0]");
    }
  });

  it("refuses a non-string entry and a connectSrc that is not an array", () => {
    for (const entry of [42, null, undefined, {}, ["https://a.com"], new URL("https://a.com")]) refused([entry], "connectSrc[0]");
    for (const value of ["https://a.com", { 0: "https://a.com", length: 1 }, null, 42]) refused(value, "connectSrc");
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
