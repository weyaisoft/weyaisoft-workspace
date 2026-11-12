// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0021 ARC-0024 TST-0075
// The root loader's guard, at unit level: every request under /auth is answered by the proxy, so no request over HTTP
// reaches a render without the middleware's auth state. The guard returns the state when it is there and throws when
// it is not, so such a render would fail instead of starting signed out. A source check shows the root loader reads
// its state through it.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { middlewareAuthState } from "../../src/lib/auth-state.js";

describe("middlewareAuthState", () => {
  it("returns the auth state the middleware set", () => {
    const auth = { state: "signed-out" as const };
    expect(middlewareAuthState({ auth })).toBe(auth);
  });

  it.each([
    ["an empty context", {}],
    ["no context", undefined],
  ])("throws for %s", (_name, context) => {
    expect(() => middlewareAuthState(context)).toThrow("the auth middleware did not run for this request");
  });

  it("is what the root loader reads the auth state through", () => {
    // By source: the loader's server function runs only inside Start, so no unit can call it.
    const root = readFileSync(new URL("../../src/routes/__root.tsx", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
    expect(root).toContain("initialState: middlewareAuthState(context)");
    expect(root).not.toMatch(/context\??\.auth/);
  });
});
