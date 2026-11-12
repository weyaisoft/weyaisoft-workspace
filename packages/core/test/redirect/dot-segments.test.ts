// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0023 REQ-0042 REQ-0043 TST-0079
// TST-0079, the redirect part: a relative target whose path holds a dot segment, a segment that is . or .., plain or
// with %2e or %2E for a dot, is refused as the absolute form is: validateRedirect falls back in both modes, the start
// route records redirect_fallback, and afterSignInUrl is refused naming the setting and never the value. /a/.../b,
// /a/.b and a /../ inside the query are not dot segments of the path and are kept.

import { describe, expect, it } from "vitest";
import { ConfigError, validateConfig } from "../../src/config/index.js";
import { validateRedirect } from "../../src/redirect/index.js";
import { createWorld, request } from "../handler/support.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const config = validateConfig({ publicUrl: "https://app.example.com/auth", afterSignInUrl: "/home", providers: [github()] });

const REFUSED = ["/a/../b", "/./a", "/.//evil.example", "/a/%2e%2e/b", "/a/%2E/b"] as const;
const KEPT = ["/a/.../b", "/a/.b", "/a?x=/../"] as const;

describe("validateRedirect", () => {
  it.each(REFUSED)("falls back for %s", (value) => {
    expect(validateRedirect(value, { config })).toStrictEqual({ target: "/home", fellBack: true });
    expect(validateRedirect(value, { config, relativeOnly: true })).toStrictEqual({ target: "/home", fellBack: true });
  });

  it.each(KEPT)("keeps %s", (value) => {
    expect(validateRedirect(value, { config })).toStrictEqual({ target: value, fellBack: false });
    expect(validateRedirect(value, { config, relativeOnly: true })).toStrictEqual({ target: value, fellBack: false });
  });
});

describe("the start route", () => {
  async function fallbackEvents(value: string): Promise<number> {
    const world = await createWorld();
    const response = await world.handle(request(world, `/github/start?redirect=${encodeURIComponent(value)}`));
    expect(response.status).toBe(302);
    return world.adapter.dump("authEvents").filter((event) => event.type === "redirect_fallback").length;
  }

  it.each(REFUSED)("records redirect_fallback for %s", async (value) => {
    expect(await fallbackEvents(value)).toBe(1);
  });

  it.each(KEPT)("records no redirect_fallback for %s", async (value) => {
    expect(await fallbackEvents(value)).toBe(0);
  });
});

describe("afterSignInUrl", () => {
  it.each(REFUSED)("refuses %s, naming the setting and not the value", (value) => {
    let thrown: unknown;
    try {
      validateConfig({ publicUrl: "https://app.example.com/auth", afterSignInUrl: value, providers: [github()] });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    const issues = (thrown as ConfigError).issues;
    expect(issues.map((issue) => issue.setting)).toEqual(["afterSignInUrl"]);
    expect((thrown as ConfigError).message).toContain("afterSignInUrl");
    expect((thrown as ConfigError).message).not.toContain(value);
    expect(JSON.stringify(issues)).not.toContain(value);
  });

  it.each(KEPT)("accepts %s", (value) => {
    const accepted = validateConfig({ publicUrl: "https://app.example.com/auth", afterSignInUrl: value, providers: [github()] });
    expect(accepted.afterSignInUrl).toBe(value);
  });
});
