// SPDX-License-Identifier: MIT
// lib/csp.ts (TST-0237, review 19 section 18 V5): convexOrigins gives the deployment's http(s) origin and the matching
// ws(s) origin, which lib/auth.ts passes to createEvoAuth's policy.connectSrc; an address that is not an origin on https
// or a loopback host is refused, naming the variable.

import { pagePolicy } from "@evo-auth/core";
import { describe, expect, it } from "vitest";

import { convexOrigins } from "../lib/csp";

describe("convexOrigins", () => {
  it("gives ws for an http deployment on a loopback host", () => {
    expect(convexOrigins("http://127.0.0.1:3210")).toEqual(["http://127.0.0.1:3210", "ws://127.0.0.1:3210"]);
    expect(convexOrigins("http://localhost:3210")).toEqual(["http://localhost:3210", "ws://localhost:3210"]);
  });

  it("gives wss for an https deployment", () => {
    expect(convexOrigins("https://happy-animal-123.convex.cloud")).toEqual(["https://happy-animal-123.convex.cloud", "wss://happy-animal-123.convex.cloud"]);
  });

  it("gives origins core's page policy accepts", () => {
    for (const url of ["http://127.0.0.1:3210", "https://happy-animal-123.convex.cloud"]) {
      const sources = convexOrigins(url);
      expect(pagePolicy("AAAAAAAAAAAAAAAAAAAAAA==", { connectSrc: sources })).toContain(`connect-src 'self' ${sources.join(" ")};`);
    }
  });

  it("refuses an address that is not an origin on https or a loopback host, naming the variable", () => {
    for (const bad of [undefined, "", "not a url", "http://deployment.example", "https://x.convex.cloud/path", "https://X.convex.cloud", "ftp://x.convex.cloud"]) {
      expect(() => convexOrigins(bad)).toThrow("NEXT_PUBLIC_CONVEX_URL");
    }
  });
});
