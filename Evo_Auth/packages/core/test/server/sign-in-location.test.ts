// SPDX-License-Identifier: MIT
// TST-0239, the sign-in address and unauthenticated value part (ARC-0155).

import { describe, expect, it } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import { UNAUTHENTICATED, signInLocation } from "../../src/index.js";

const make = (extra: Record<string, unknown> = {}) => validateConfig({ publicUrl: "https://app.example.com/auth", providers: [], ...extra });

describe("signInLocation", () => {
  const config = make();
  const { signInUrl } = config;

  it("sets redirect= to the page asked for, path and query kept as given", () => {
    expect(signInLocation(config, "/protected?a=1&b=x%20y")).toBe(`${signInUrl}?redirect=${encodeURIComponent("/protected?a=1&b=x%20y")}`);
  });

  it("removes the loop-guard marker from redirect=, whatever its value, keeping every other piece in order", () => {
    const marker = `${config.cookies.prefix}_hs`;
    expect(signInLocation(config, `/p?a=1&${marker}=1&b=2`)).toBe(`${signInUrl}?redirect=${encodeURIComponent("/p?a=1&b=2")}`);
    expect(signInLocation(config, `/p?${marker}=0`)).toBe(`${signInUrl}?redirect=${encodeURIComponent("/p")}`);
  });

  it("gives signInUrl with no redirect= when the page is unknown or the redirect rule refuses it", () => {
    expect(signInLocation(config, null)).toBe(signInUrl);
    expect(signInLocation(config, "//evil.example.com/x")).toBe(signInUrl);
    expect(signInLocation(config, "https://evil.example.com/x")).toBe(signInUrl);
  });

  it("puts redirect= in the query when signInUrl has a query or a fragment", () => {
    const withQuery = make({ signInUrl: "/sign-in?x=1#top" });
    expect(signInLocation(withQuery, "/p")).toBe(`/sign-in?x=1&redirect=${encodeURIComponent("/p")}#top`);
    expect(signInLocation(withQuery, null)).toBe("/sign-in?x=1#top");
  });

  it("keeps an absolute signInUrl absolute", () => {
    const absolute = make({ signInUrl: "https://app.example.com/sign-in" });
    expect(signInLocation(absolute, "/p")).toBe(`https://app.example.com/sign-in?redirect=${encodeURIComponent("/p")}`);
  });
});

describe("UNAUTHENTICATED", () => {
  it("is the frozen { ok: false, error: 'unauthenticated' } value", () => {
    expect(UNAUTHENTICATED).toEqual({ ok: false, error: "unauthenticated" });
    expect(Object.isFrozen(UNAUTHENTICATED)).toBe(true);
  });
});
