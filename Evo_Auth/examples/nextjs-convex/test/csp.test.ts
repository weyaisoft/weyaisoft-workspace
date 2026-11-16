// SPDX-License-Identifier: MIT
// lib/csp.ts: the example adds the Convex deployment's two origins to the connect-src of the policy @evo-auth/nextjs's
// proxy makes, and changes nothing else in it; a policy with no connect-src 'self' is refused rather than passed on, and
// so is an address that is not an origin on https or a loopback host. The policy below is the package's production
// policy as packages/nextjs/src/server/csp.ts writes it; the browser cases (tests/acceptance/app/nextjs-session.spec.ts)
// run the example's proxy against the package's real one, and the proxy throws when the wording stops matching.

import { describe, expect, it } from "vitest";

import { allowConvex } from "../lib/csp";

const LOCAL = "http://127.0.0.1:3210";

const PACKAGE_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'nonce-AAAAAAAAAAAAAAAAAAAAAA=='",
  "style-src 'self'",
  "img-src 'self' https: data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

describe("allowConvex", () => {
  it("adds the deployment's http and ws origins to connect-src and changes no other directive", () => {
    const after = allowConvex(PACKAGE_POLICY, LOCAL);
    expect(after).toContain("connect-src 'self' http://127.0.0.1:3210 ws://127.0.0.1:3210; object-src 'none'");
    expect(after.replace(" http://127.0.0.1:3210 ws://127.0.0.1:3210", "")).toBe(PACKAGE_POLICY);
  });

  it("uses wss for an https deployment, and extends a connect-src that ends the policy", () => {
    expect(allowConvex("default-src 'self'; connect-src 'self'", "https://happy-animal-123.convex.cloud")).toBe(
      "default-src 'self'; connect-src 'self' https://happy-animal-123.convex.cloud wss://happy-animal-123.convex.cloud",
    );
  });

  it("refuses a policy with no connect-src 'self' to extend", () => {
    expect(() => allowConvex("default-src 'self'", LOCAL)).toThrow("no connect-src 'self'");
    expect(() => allowConvex("connect-src https://elsewhere.example", LOCAL)).toThrow("no connect-src 'self'");
  });

  it("refuses an address that is not an origin on https or a loopback host, naming the variable", () => {
    for (const bad of [undefined, "", "not a url", "http://deployment.example", "https://x.convex.cloud/path"]) {
      expect(() => allowConvex("connect-src 'self'", bad)).toThrow("NEXT_PUBLIC_CONVEX_URL");
    }
  });
});
