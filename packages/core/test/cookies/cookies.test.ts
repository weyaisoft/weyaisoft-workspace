// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0008 REQ-0010 REQ-0042 REQ-0052 TST-0044
// TST-0044: every cookie has the exact attributes of ARC-0032 in production and in the development cookie mode,
// no header carries Domain, and the reader's rules hold on header strings. The lookalike names come from
// published cookie-parsing research and are unverified in a browser (TST-0072 records what browsers send).
import { describe, expect, it } from "vitest";
import { validateConfig, type AuthConfig } from "../../src/config/index.js";
import { createCookies, type SignedInCookieValues } from "../../src/cookies/index.js";
import { newNonce, newSessionId, randomBytes, base64urlEncode } from "../../src/crypto/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

function production(extra: Record<string, unknown> = {}): AuthConfig {
  return validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()], ...extra });
}

function development(): AuthConfig {
  return validateConfig({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true }, providers: [github()] });
}

/** A Set-Cookie header split into its name, value and attributes (attribute names lower-cased). */
function parse(header: string): { name: string; value: string; attributes: Map<string, string | true> } {
  const [first, ...rest] = header.split("; ");
  const eq = (first as string).indexOf("=");
  const attributes = new Map<string, string | true>();
  for (const part of rest) {
    const at = part.indexOf("=");
    attributes.set((at < 0 ? part : part.slice(0, at)).toLowerCase(), at < 0 ? true : part.slice(at + 1));
  }
  return { name: (first as string).slice(0, eq), value: (first as string).slice(eq + 1), attributes };
}

/** Values made inside the test: random text in the shape of each token, no real secret. */
function signedInValues(sessionId = newSessionId()): SignedInCookieValues {
  return {
    accessToken: `${base64urlEncode(randomBytes(20))}.${base64urlEncode(randomBytes(40))}.${base64urlEncode(randomBytes(64))}`,
    accessTokenMaxAge: 300,
    refreshToken: `${sessionId}.0.${newNonce()}.${base64urlEncode(randomBytes(32))}`,
    sessionMaxAge: 2_000_000,
    sessionId,
    signedInSeconds: 1_790_000_000,
  };
}

function expectAttributes(
  header: string,
  expected: { name: string; value?: string; maxAge: string; path: string; secure: boolean; httpOnly: boolean },
): void {
  const cookie = parse(header);
  expect(cookie.name).toBe(expected.name);
  if (expected.value !== undefined) expect(cookie.value).toBe(expected.value);
  const want = new Map<string, string | true>([
    ["max-age", expected.maxAge],
    ["path", expected.path],
    ["samesite", "Lax"],
  ]);
  if (expected.secure) want.set("secure", true);
  if (expected.httpOnly) want.set("httponly", true);
  expect(Object.fromEntries(cookie.attributes)).toEqual(Object.fromEntries(want));
}

describe("cookie writer (production)", () => {
  const jar = createCookies(production());

  it("names every cookie from cookies.prefix with the __Host- and __Secure- prefixes", () => {
    expect(jar.names).toEqual({
      session: "__Host-evo_session",
      refresh: "__Secure-evo_refresh",
      uat: "__Host-evo_uat",
      oauth: "__Host-evo_oauth",
      passkey: "__Host-evo_passkey",
      email: "__Host-evo_email",
      signin: "__Host-evo_signin",
    });
    expect(createCookies(production({ cookies: { prefix: "zq1" } })).names.session).toBe("__Host-zq1_session");
  });

  it("sets session, refresh and uat together with the exact attributes", () => {
    const values = signedInValues();
    const headers = jar.signedIn(values);
    expect(headers).toHaveLength(3);
    expectAttributes(headers[0] as string, {
      name: "__Host-evo_session", value: values.accessToken, maxAge: "300", path: "/", secure: true, httpOnly: true,
    });
    expectAttributes(headers[1] as string, {
      name: "__Secure-evo_refresh", value: values.refreshToken, maxAge: "2000000", path: "/auth", secure: true, httpOnly: true,
    });
    expectAttributes(headers[2] as string, {
      name: "__Host-evo_uat", value: `1790000000.${values.sessionId}`, maxAge: "2000000", path: "/", secure: true, httpOnly: false,
    });
  });

  it("writes the refresh cookie's Path from basePath", () => {
    const nested = createCookies(production({ publicUrl: "https://app.example.com/api/auth", basePath: "/api/auth" }));
    expect(parse(nested.signedIn(signedInValues())[1] as string).attributes.get("path")).toBe("/api/auth");
  });

  it("builds the oauth cookie with Max-Age 600", () => {
    const sealed = base64urlEncode(randomBytes(120));
    expectAttributes(jar.oauth(sealed), { name: "__Host-evo_oauth", value: sealed, maxAge: "600", path: "/", secure: true, httpOnly: true });
  });

  it("sets four Set-Cookie headers on a callback: three cookies and the cleared oauth cookie", () => {
    const headers = jar.callback(signedInValues());
    expect(headers).toHaveLength(4);
    expect(headers.map((h) => parse(h).name)).toEqual(["__Host-evo_session", "__Secure-evo_refresh", "__Host-evo_uat", "__Host-evo_oauth"]);
    expectAttributes(headers[3] as string, { name: "__Host-evo_oauth", value: "", maxAge: "0", path: "/", secure: true, httpOnly: true });
  });

  it("builds the passkey cookie with Max-Age 120 and clears it, on a name of its own", () => {
    const sealed = base64urlEncode(randomBytes(120));
    expectAttributes(jar.passkey(sealed), { name: "__Host-evo_passkey", value: sealed, maxAge: "120", path: "/", secure: true, httpOnly: true });
    expectAttributes(jar.clearPasskey(), { name: "__Host-evo_passkey", value: "", maxAge: "0", path: "/", secure: true, httpOnly: true });
  });

  it("clears by repeating name, Path and prefix rules with Max-Age=0", () => {
    expectAttributes(jar.clearOAuth(), { name: "__Host-evo_oauth", value: "", maxAge: "0", path: "/", secure: true, httpOnly: true });
  });

  it("signs out by clearing the session, expiring the host-only refresh cookie and setting uat to 0", () => {
    const headers = jar.signedOut();
    expect(headers).toHaveLength(3);
    expectAttributes(headers[0] as string, { name: "__Host-evo_session", value: "", maxAge: "0", path: "/", secure: true, httpOnly: true });
    expectAttributes(headers[1] as string, { name: "__Secure-evo_refresh", value: "", maxAge: "0", path: "/auth", secure: true, httpOnly: true });
    // uat 0 lasts the configured session lifetime (default 30 days).
    expectAttributes(headers[2] as string, { name: "__Host-evo_uat", value: "0", maxAge: "2592000", path: "/", secure: true, httpOnly: false });
    const custom = createCookies(production({ session: { lifetimeSeconds: 7_200 } }));
    expect(parse(custom.signedOut()[2] as string).attributes.get("max-age")).toBe("7200");
  });
});

describe("cookie writer (development cookie mode)", () => {
  const prod = createCookies(production());
  const dev = createCookies(development());

  it("drops the prefixes and Secure only, keeping every other attribute", () => {
    expect(dev.names).toEqual({ session: "evo_session", refresh: "evo_refresh", uat: "evo_uat", oauth: "evo_oauth", passkey: "evo_passkey", email: "evo_email", signin: "evo_signin" });
    const values = signedInValues();
    const sealed = base64urlEncode(randomBytes(60));
    const pairs: [readonly string[], readonly string[]][] = [
      [prod.signedIn(values), dev.signedIn(values)],
      [prod.callback(values), dev.callback(values)],
      [prod.signedOut(), dev.signedOut()],
      [[prod.oauth(sealed), prod.clearOAuth()], [dev.oauth(sealed), dev.clearOAuth()]],
      [[prod.passkey(sealed), prod.clearPasskey()], [dev.passkey(sealed), dev.clearPasskey()]],
    ];
    for (const [fromProd, fromDev] of pairs) {
      expect(fromDev).toHaveLength(fromProd.length);
      fromProd.forEach((header, i) => {
        const p = parse(header);
        const d = parse(fromDev[i] as string);
        expect(d.name).toBe(p.name.replace(/^__Host-|^__Secure-/, ""));
        expect(d.value).toBe(p.value);
        expect(d.attributes.has("secure")).toBe(false);
        p.attributes.delete("secure");
        expect(Object.fromEntries(d.attributes)).toEqual(Object.fromEntries(p.attributes));
      });
    }
  });
});

describe("cookie writer: development mode only on the boolean true", () => {
  it.each([
    ["the string \"false\"", "false"],
    ["the number 1", 1],
  ])("gives production names and Secure when devMode is %s", (_label, devMode) => {
    const validated = production();
    const copied: AuthConfig = { ...validated, cookies: { ...validated.cookies, devMode: devMode as unknown as boolean } };
    const jar = createCookies(copied);
    expect(jar.names).toEqual({
      session: "__Host-evo_session",
      refresh: "__Secure-evo_refresh",
      uat: "__Host-evo_uat",
      oauth: "__Host-evo_oauth",
      passkey: "__Host-evo_passkey",
      email: "__Host-evo_email",
      signin: "__Host-evo_signin",
    });
    const headers = [...jar.callback(signedInValues()), ...jar.signedOut(), jar.oauth("sealed")];
    for (const header of headers) expect(parse(header).attributes.get("secure")).toBe(true);
  });
});

describe("cookie writer: Domain and refusals", () => {
  it("never writes Domain in either mode", () => {
    for (const jar of [createCookies(production()), createCookies(development())]) {
      const headers = [
        ...jar.signedIn(signedInValues()),
        ...jar.callback(signedInValues()),
        ...jar.signedOut(),
        jar.oauth("sealed"),
        jar.clearOAuth(),
      ];
      expect(headers).toHaveLength(12);
      for (const header of headers) expect(header).not.toMatch(/domain/i);
    }
  });

  const jar = createCookies(production());
  const sentinel = "zqsentinel";

  it.each([
    ["a semicolon", `${sentinel};Domain=evil.example`],
    ["a space", `${sentinel} x`],
    ["a comma", `${sentinel},x`],
    ["a double quote", `"${sentinel}"`],
    ["a backslash", `${sentinel}\\x`],
    ["a control character", `${sentinel}\r\nSet-Cookie: x=y`],
    ["a non-ASCII character", `${sentinel}é`],
    ["nothing", ""],
  ])("refuses a value containing %s, naming the field and never the value", (_label, bad) => {
    for (const field of ["accessToken", "refreshToken"] as const) {
      const call = () => jar.signedIn({ ...signedInValues(), [field]: bad });
      expect(call).toThrow(TypeError);
      expect(call).toThrow(field);
      try {
        call();
      } catch (error) {
        expect((error as Error).message).not.toContain(sentinel);
      }
    }
    expect(() => jar.oauth(bad)).toThrow(/sealed attempt/);
    expect(() => jar.callback({ ...signedInValues(), accessToken: bad })).toThrow(TypeError);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "300"])("refuses a Max-Age of %s", (bad) => {
    expect(() => jar.signedIn({ ...signedInValues(), accessTokenMaxAge: bad as number })).toThrow("accessTokenMaxAge");
    expect(() => jar.signedIn({ ...signedInValues(), sessionMaxAge: bad as number })).toThrow("sessionMaxAge");
  });

  it("refuses a session id that is not 22 base64url characters and a bad sign-in time", () => {
    for (const sessionId of ["", "a".repeat(21), "a".repeat(23), `${"a".repeat(21)}.`, `${"a".repeat(21)}+`]) {
      expect(() => jar.signedIn({ ...signedInValues(), sessionId })).toThrow("sessionId");
    }
    for (const signedInSeconds of [-1, 1.5, Number.NaN, 2 ** 53]) {
      expect(() => jar.signedIn({ ...signedInValues(), signedInSeconds })).toThrow("signedInSeconds");
    }
  });
});

describe("cookie reader", () => {
  const jar = createCookies(production());

  it("reads each cookie once present and collects every refresh value in header order", () => {
    const cookies = jar.read("__Host-evo_session=s1; __Secure-evo_refresh=r1; other=x; __Host-evo_uat=u1; __Secure-evo_refresh=r2; __Host-evo_oauth=o1; __Host-evo_passkey=p1");
    expect(cookies).toEqual({ session: "s1", uat: "u1", oauth: "o1", passkey: "p1", email: null, signin: null, refresh: ["r1", "r2"] });
  });

  it("reads nothing from a missing or empty header", () => {
    for (const header of [null, undefined, ""]) {
      expect(jar.read(header)).toEqual({ session: null, uat: null, oauth: null, passkey: null, email: null, signin: null, refresh: [] });
    }
  });

  it.each(["__Host-evo_session", "__Host-evo_uat", "__Host-evo_oauth"])("treats a byte-identical duplicate %s as absent", (name) => {
    const key = name.endsWith("session") ? "session" : name.endsWith("uat") ? "uat" : "oauth";
    expect(jar.read(`${name}=a; ${name}=b`)[key]).toBeNull();
    expect(jar.read(`${name}=a; x=y; ${name}=a`)[key]).toBeNull();
    expect(jar.read(`${name}=a`)[key]).toBe("a");
  });

  it.each([
    ["U+00A0", " "],
    ["U+FEFF", "﻿"],
    ["U+2000", " "],
  ])("ignores a name led by %s and still reads the real cookie", (_label, lead) => {
    for (const [name, key] of [
      ["__Host-evo_session", "session"],
      ["__Host-evo_uat", "uat"],
      ["__Host-evo_oauth", "oauth"],
    ] as const) {
      expect(jar.read(`${lead}${name}=planted; ${name}=real`)[key]).toBe("real");
      expect(jar.read(`${name}=real; ${lead}${name}=planted`)[key]).toBe("real");
      expect(jar.read(`${lead}${name}=planted`)[key]).toBeNull();
    }
    expect(jar.read(`${lead}__Secure-evo_refresh=planted; __Secure-evo_refresh=real`).refresh).toEqual(["real"]);
  });

  it("ignores names that differ in case or by a trailing character", () => {
    expect(jar.read("__host-evo_uat=planted; __Host-evo_uat=real").uat).toBe("real");
    expect(jar.read("__Host-evo_uat =planted; __Host-evo_uat=real").uat).toBe("real");
    expect(jar.read("__Host-evo_uatx=planted").uat).toBeNull();
  });

  it("ignores a pair with no =, which does not count as a duplicate", () => {
    expect(jar.read("__Host-evo_session; __Host-evo_session=real").session).toBe("real");
    expect(jar.read("__Host-evo_session").session).toBeNull();
    expect(jar.read("__Secure-evo_refresh; __Secure-evo_refresh=r").refresh).toEqual(["r"]);
  });

  it("splits a value at its first =", () => {
    expect(jar.read("__Host-evo_oauth=a=b==").oauth).toBe("a=b==");
    expect(jar.read("__Host-evo_session==x").session).toBe("=x");
  });

  it("trims ASCII space and tab around names and values, and nothing else", () => {
    expect(jar.read(" \t__Host-evo_session\t = \tv1\t ;\t__Host-evo_uat=u").session).toBe("v1");
    expect(jar.read("__Host-evo_session= v").session).toBe(" v");
    expect(jar.read("\n__Host-evo_session=v").session).toBeNull();
  });

  it("reads the development mode's unprefixed names and ignores the production ones there", () => {
    const dev = createCookies(development());
    expect(dev.read("evo_session=s; __Host-evo_session=p; evo_refresh=r").session).toBe("s");
    expect(dev.read("__Host-evo_session=p").session).toBeNull();
    expect(jar.read("evo_session=s").session).toBeNull();
  });
});
