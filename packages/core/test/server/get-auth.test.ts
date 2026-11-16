// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0031 REQ-0043 REQ-0047 REQ-0055 REQ-0080 TST-0020
// TST-0020: getAuth returns the right state and the page headers in every branch and never touches the refresh
// token. getAuth is made with createGetAuth(config, fromEnv(env, "render")) as the app makes it, and every token is
// really signed with keys generated in this file. Every request carries a refresh cookie holding a planted marker,
// and no result or error contains it.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { type AuthConfig, validateConfig } from "../../src/config/index.js";
import { createCookies } from "../../src/cookies/index.js";
import { exportPrivateJwk, exportPublicJwk, importSigningKey, jwkThumbprint } from "../../src/crypto/ecdsa.js";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { newJti, newSessionId, randomBytes } from "../../src/crypto/random.js";
import { loadSigningKey } from "../../src/keys/index.js";
import { type RenderSecrets, SecretsError, type SigningKeyEntry, fromEnv } from "../../src/secrets/index.js";
import { type AuthState, type GetAuth, PAGE_HEADERS, createGetAuth, hasPermission } from "../../src/server/index.js";
import { requireRecentVerification } from "../../src/index.js";
import { type AccessTokenInput, createAccessTokenSigner } from "../../src/tokens/sign.js";
import { type TestConfig, createTestConfig } from "../../test-support/index.js";

const APP = "https://app.example.com";
const CONFIG_REFUSED = "createGetAuth: config must be the object validateConfig returned";
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Planted in the refresh cookie of every request; it must appear in no result and no error. */
const MARKER = `marker${base64urlEncode(randomBytes(9)).replace(/[-_]/g, "x")}`;

let test: TestConfig;
let config: AuthConfig;
let renderSecrets: RenderSecrets;
let signingKey: SigningKeyEntry;
let strangerKey: SigningKeyEntry;
let getAuth: GetAuth;
let names: ReturnType<typeof createCookies>["names"];

/** Every result and every error message getAuth gave in this file. */
const seen: { result?: AuthState; error?: string }[] = [];

beforeAll(async () => {
  test = await createTestConfig();
  config = test.config;
  renderSecrets = fromEnv(test.env, "render");
  signingKey = await loadSigningKey(test.secrets);
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const strangerPrivate = await exportPrivateJwk(pair.privateKey);
  strangerKey = {
    key: await importSigningKey(strangerPrivate),
    kid: await jwkThumbprint(await exportPublicJwk(pair.publicKey)),
  };
  getAuth = createGetAuth(config, renderSecrets);
  names = createCookies(config).names;
});

afterAll(() => {
  expect(seen.length).toBeGreaterThan(0);
  for (const entry of seen) {
    expect(JSON.stringify(entry)).not.toContain(MARKER);
    // The page headers come back with every state.
    if (entry.result !== undefined) expect(entry.result.headers).toEqual(PAGE_HEADERS);
  }
});

function tokenInput(extra: Partial<AccessTokenInput> = {}): AccessTokenInput {
  return {
    userId: "user_0123456789",
    sessionId: newSessionId(),
    displayName: "Ada Lovelace",
    avatarUrl: "https://avatars.example.com/u/1?v=4",
    expiresAt: Date.now() + 30 * DAY_MS,
    jti: newJti(),
    issuedAtMs: Date.now(),
    ...extra,
  };
}

async function sign(extra: Partial<AccessTokenInput> = {}, key: SigningKeyEntry = signingKey) {
  return createAccessTokenSigner(config).signAccessToken(key, tokenInput(extra));
}

/** A token whose exp is well past the clock skew: issued an hour ago with the 300-second lifetime. */
async function expiredToken(): Promise<string> {
  return (await sign({ issuedAtMs: Date.now() - 60 * MINUTE_MS })).accessToken;
}

const uatFor = (sessionId: string = newSessionId()): string => `1700000000.${sessionId}`;

interface RequestSpec {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  /** Cookie pairs in order, sent after the planted refresh cookie. */
  readonly cookies?: readonly (readonly [string, string])[];
}

function request(path: string, spec: RequestSpec = {}): Request {
  const pairs: (readonly [string, string])[] = [[names.refresh, `${newSessionId()}.${MARKER}`], ...(spec.cookies ?? [])];
  const headers = new Headers(spec.headers);
  headers.set("cookie", pairs.map(([name, value]) => `${name}=${value}`).join("; "));
  return new Request(`${APP}${path}`, { method: spec.method ?? "GET", headers });
}

/** Document navigation headers as a browser sends them. */
const NAVIGATION = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none" };

async function run(req: Request, fn: GetAuth = getAuth): Promise<AuthState> {
  try {
    const result = await fn(req);
    seen.push({ result });
    return result;
  } catch (error) {
    seen.push({ error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
    throw error;
  }
}

/** The handshake location for a redirect target, built independently of the module. */
const handshakeTo = (target: string): string => `/auth/handshake?redirect=${encodeURIComponent(target)}`;

describe("a verified session cookie", () => {
  it("renders signed in on GET with the verified token, its expiry in milliseconds and the user", async () => {
    const { accessToken, claims } = await sign();
    const result = await run(request("/dashboard", { headers: NAVIGATION, cookies: [[names.session, accessToken]] }));
    expect(result).toEqual({
      state: "signed-in",
      headers: PAGE_HEADERS,
      accessToken,
      expiresAt: claims.exp * 1000,
      user: { id: "user_0123456789", name: "Ada Lovelace", picture: claims.picture },
      organization: null,
      verifiedAt: null,
    });
    if (result.state !== "signed-in") throw new Error("not signed in");
    // Milliseconds since the epoch, about the token's 300-second life ahead.
    expect(Number.isInteger(result.expiresAt)).toBe(true);
    expect(result.expiresAt).toBeGreaterThan(Date.now());
    expect(result.expiresAt).toBeLessThanOrEqual(Date.now() + 301_000);
  });

  it("gives a null picture when the token carries none", async () => {
    const { accessToken } = await sign({ avatarUrl: null });
    const result = await run(request("/", { cookies: [[names.session, accessToken]] }));
    expect(result.state === "signed-in" && result.user).toEqual({ id: "user_0123456789", name: "Ada Lovelace", picture: null });
  });

  it("renders signed in on HEAD", async () => {
    const { accessToken } = await sign();
    const result = await run(request("/dashboard", { method: "HEAD", cookies: [[names.session, accessToken]] }));
    expect(result.state).toBe("signed-in");
  });

  it("renders signed in on POST with an allowed Origin", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/_serverFn/save", { method: "POST", headers: { origin: APP }, cookies: [[names.session, accessToken]] }),
    );
    expect(result.state).toBe("signed-in");
  });

  it("renders signed out with reason origin on POST with an unlisted Origin", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/_serverFn/save", {
        method: "POST",
        headers: { origin: "https://evil.example.com" },
        cookies: [[names.session, accessToken]],
      }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: "origin", handshakeLocation: null });
  });

  it("renders signed out with reason origin on POST with Origin null", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/_serverFn/save", { method: "POST", headers: { origin: "null" }, cookies: [[names.session, accessToken]] }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: "origin", handshakeLocation: null });
  });

  it("renders signed out with reason origin when the Origin differs from a listed one only in case or a trailing /", async () => {
    const { accessToken } = await sign();
    for (const origin of ["https://APP.example.com", `${APP}/`]) {
      const result = await run(
        request("/_serverFn/save", { method: "POST", headers: { origin }, cookies: [[names.session, accessToken]] }),
      );
      expect(result.state === "signed-out" && result.reason).toBe("origin");
    }
  });

  it("renders signed in on POST with no Origin and Sec-Fetch-Site same-origin", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/_serverFn/save", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" },
        cookies: [[names.session, accessToken]],
      }),
    );
    expect(result.state).toBe("signed-in");
  });

  it("renders signed out with reason origin on POST with no Origin and Sec-Fetch-Site cross-site", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/_serverFn/save", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
        cookies: [[names.session, accessToken]],
      }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: "origin", handshakeLocation: null });
  });

  it("renders signed out with reason origin on POST with neither Origin nor Sec-Fetch-Site", async () => {
    const { accessToken } = await sign();
    const result = await run(request("/_serverFn/save", { method: "POST", cookies: [[names.session, accessToken]] }));
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: "origin", handshakeLocation: null });
  });

  it("does not take Sec-Fetch-Site same-origin when an unlisted Origin is sent", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/_serverFn/save", {
        method: "POST",
        headers: { origin: "https://evil.example.com", "sec-fetch-site": "same-origin" },
        cookies: [[names.session, accessToken]],
      }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: "origin", handshakeLocation: null });
  });

  it("applies the Origin rule to every method other than GET and HEAD", async () => {
    const { accessToken } = await sign();
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const refused = await run(
        request("/x", { method, headers: { origin: "https://evil.example.com" }, cookies: [[names.session, accessToken]] }),
      );
      expect(refused.state === "signed-out" && refused.reason).toBe("origin");
      const allowed = await run(request("/x", { method, headers: { origin: APP }, cookies: [[names.session, accessToken]] }));
      expect(allowed.state).toBe("signed-in");
    }
  });

  it("does not hand the session to a POST with an unlisted Origin even when uat names a session", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/form", {
        method: "POST",
        headers: { ...NAVIGATION, origin: "https://evil.example.com" },
        cookies: [
          [names.session, accessToken],
          [names.uat, uatFor()],
        ],
      }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: "origin", handshakeLocation: null });
  });
});

describe("an expired session cookie with uat naming a session", () => {
  async function expiredCookies(): Promise<[string, string][]> {
    return [
      [names.session, await expiredToken()],
      [names.uat, uatFor()],
    ];
  }

  it("sends an unmarked GET document request to the handshake with the exact Location", async () => {
    const result = await run(request("/dashboard?tab=2", { headers: NAVIGATION, cookies: await expiredCookies() }));
    expect(result).toEqual({
      state: "handshake",
      headers: PAGE_HEADERS,
      status: 307,
      location: "/auth/handshake?redirect=%2Fdashboard%3Ftab%3D2",
    });
  });

  it("takes a request with no Sec-Fetch headers and an Accept listing text/html as a document request", async () => {
    const accept = "application/xhtml+xml, TEXT/HTML;q=0.9, */*;q=0.8";
    const result = await run(request("/dashboard", { headers: { accept }, cookies: await expiredCookies() }));
    expect(result.state === "handshake" && result.location).toBe(handshakeTo("/dashboard"));
  });

  it("sends a request with no session cookie at all to the handshake", async () => {
    const result = await run(request("/", { headers: NAVIGATION, cookies: [[names.uat, uatFor()]] }));
    expect(result.state === "handshake" && result.location).toBe(handshakeTo("/"));
  });

  it("renders a HEAD request signed out", async () => {
    const result = await run(request("/dashboard", { method: "HEAD", headers: NAVIGATION, cookies: await expiredCookies() }));
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
  });

  it("renders a prefetch marked with Sec-Purpose signed out", async () => {
    for (const purpose of ["prefetch", "prefetch;prerender", "PREFETCH"]) {
      const result = await run(
        request("/dashboard", { headers: { ...NAVIGATION, "sec-purpose": purpose }, cookies: await expiredCookies() }),
      );
      expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    }
  });

  it("renders a prefetch marked with Purpose signed out", async () => {
    const result = await run(
      request("/dashboard", { headers: { ...NAVIGATION, purpose: "prefetch" }, cookies: await expiredCookies() }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
  });

  it("renders a non-document GET such as a server function call signed out, carrying the handshake location", async () => {
    const cases: Record<string, string>[] = [
      { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", "sec-fetch-site": "same-origin" },
      // A Sec-Fetch header without Sec-Fetch-Dest is not a document request, whatever Accept says.
      { "sec-fetch-site": "same-origin", accept: "text/html" },
      // No Sec-Fetch headers and an Accept that does not list text/html.
      { accept: "application/json" },
      { accept: "text/htmlx, application/json" },
      {},
    ];
    for (const headers of cases) {
      const result = await run(request("/_serverFn/load", { headers, cookies: await expiredCookies() }));
      expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: handshakeTo("/_serverFn/load") });
    }
  });

  it("renders a POST document request signed out: only GET is handshaken", async () => {
    const result = await run(
      request("/form", { method: "POST", headers: { ...NAVIGATION, origin: APP }, cookies: await expiredCookies() }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
  });

  it("renders a marked request signed out", async () => {
    for (const path of ["/dashboard?evo_hs=1", "/dashboard?a=1&evo_hs=1&b=2", "/dashboard?evo%5Fhs=1"]) {
      const result = await run(request(path, { headers: NAVIGATION, cookies: await expiredCookies() }));
      expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    }
  });

  it("removes every other {prefix}_hs parameter and keeps the rest of the query in order as sent", async () => {
    const result = await run(
      request("/search?q=caf%C3%A9&evo_hs=0&b=x+y&evo_hs&c=%2F%3F&a=1", { headers: NAVIGATION, cookies: await expiredCookies() }),
    );
    expect(result.state === "handshake" && result.location).toBe(handshakeTo("/search?q=caf%C3%A9&b=x+y&c=%2F%3F&a=1"));
    // The handshake reads redirect back as the exact path and query.
    if (result.state !== "handshake") throw new Error("no handshake");
    const back = new URL(result.location, APP);
    expect(back.pathname).toBe("/auth/handshake");
    expect([...back.searchParams.keys()]).toEqual(["redirect"]);
    expect(back.searchParams.get("redirect")).toBe("/search?q=caf%C3%A9&b=x+y&c=%2F%3F&a=1");
  });

  it("drops the ? when nothing is left of the query", async () => {
    const result = await run(request("/page?evo_hs=", { headers: NAVIGATION, cookies: await expiredCookies() }));
    expect(result.state === "handshake" && result.location).toBe(handshakeTo("/page"));
  });

  it("encodes the path as the URL parser writes it", async () => {
    const result = await run(request("/café/a b", { headers: NAVIGATION, cookies: await expiredCookies() }));
    expect(result.state === "handshake" && result.location).toBe(handshakeTo("/caf%C3%A9/a%20b"));
  });

  it("builds the target from the request URL alone, never Host, X-Forwarded-* or Referer", async () => {
    const result = await run(
      request("/a?b=1", {
        headers: {
          ...NAVIGATION,
          host: "evil.example.com",
          "x-forwarded-host": "evil.example.com",
          "x-forwarded-proto": "http",
          referer: "https://evil.example.com/x",
        },
        cookies: await expiredCookies(),
      }),
    );
    expect(result.state === "handshake" && result.location).toBe(handshakeTo("/a?b=1"));
  });

  it("renders signed out, with no handshake, a path the redirect rule refuses", async () => {
    for (const path of ["//evil.example.com/x", "/\\evil.example.com/x", "/p?x=a\\b"]) {
      const result = await run(request(path, { headers: NAVIGATION, cookies: await expiredCookies() }));
      expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    }
  });

  it("handshakes a path and query of exactly 2,048 characters and renders 2,049 signed out, with no redirect built from it", async () => {
    const targetOf = (length: number): string => `/p?q=${"a".repeat(length - "/p?q=".length)}`;
    const atLimit = targetOf(2_048);
    expect(atLimit).toHaveLength(2_048);
    const accepted = await run(request(atLimit, { headers: NAVIGATION, cookies: await expiredCookies() }));
    expect(accepted.state === "handshake" && accepted.location).toBe(handshakeTo(atLimit));

    const tooLong = targetOf(2_049);
    expect(tooLong).toHaveLength(2_049);
    const refused = await run(request(tooLong, { headers: NAVIGATION, cookies: await expiredCookies() }));
    expect(refused).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    expect(JSON.stringify(refused)).not.toContain("redirect");
  });
});

describe("TST-0230: handshakeLocation on a signed-out answer (ARC-0150)", () => {
  async function expiredCookies(): Promise<[string, string][]> {
    return [
      [names.session, await expiredToken()],
      [names.uat, uatFor()],
    ];
  }

  /** A client-side navigation's fetch of a page, as a framework's router sends it: not a document, not a prefetch. */
  const FETCH = { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", "sec-fetch-site": "same-origin", rsc: "1" };

  const signedOutWith = (handshakeLocation: string | null): AuthState => ({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation });

  it("is the handshake's location for an unmarked non-document, non-prefetch GET with a live uat", async () => {
    const result = await run(request("/protected?tab=2", { headers: FETCH, cookies: await expiredCookies() }));
    expect(result).toEqual(signedOutWith(handshakeTo("/protected?tab=2")));
  });

  it("removes the marker's other values from the location and keeps the other parameters in order", async () => {
    const result = await run(request("/p?a=1&evo_hs=0&b=2", { headers: FETCH, cookies: await expiredCookies() }));
    expect(result).toEqual(signedOutWith(handshakeTo("/p?a=1&b=2")));
  });

  it("leaves a document request to the handshake state, unchanged", async () => {
    const result = await run(request("/protected", { headers: NAVIGATION, cookies: await expiredCookies() }));
    expect(result).toEqual({ state: "handshake", headers: PAGE_HEADERS, status: 307, location: handshakeTo("/protected") });
  });

  it("is null for a marked request, a prefetch, a HEAD and a POST", async () => {
    const cases: Request[] = [
      request("/protected?evo_hs=1", { headers: FETCH, cookies: await expiredCookies() }),
      request("/protected?a=1&evo_hs=1", { headers: FETCH, cookies: await expiredCookies() }),
      request("/protected", { headers: { ...FETCH, "sec-purpose": "prefetch" }, cookies: await expiredCookies() }),
      request("/protected", { headers: { ...FETCH, purpose: "prefetch" }, cookies: await expiredCookies() }),
      request("/protected", { method: "HEAD", headers: FETCH, cookies: await expiredCookies() }),
      request("/protected", { method: "POST", headers: { ...FETCH, origin: APP }, cookies: await expiredCookies() }),
    ];
    for (const req of cases) expect(await run(req)).toEqual(signedOutWith(null));
  });

  it("is null for a uat of 0, a missing uat and a malformed uat", async () => {
    const sid = newSessionId();
    const sets: [string, string][][] = [
      [
        [names.session, await expiredToken()],
        [names.uat, "0"],
      ],
      [[names.session, await expiredToken()]],
      [
        [names.session, await expiredToken()],
        [names.uat, `0.${sid}`],
      ],
      [
        [names.session, await expiredToken()],
        [names.uat, `1.${sid}x`],
      ],
    ];
    for (const cookies of sets) expect(await run(request("/protected", { headers: FETCH, cookies }))).toEqual(signedOutWith(null));
  });

  it("is null for a path the redirect rule refuses", async () => {
    const result = await run(request("//evil.example.com/x", { headers: FETCH, cookies: await expiredCookies() }));
    expect(result).toEqual(signedOutWith(null));
  });

  it("is null in the origin refusal", async () => {
    const token = (await sign()).accessToken;
    const cookies: [string, string][] = [
      [names.session, token],
      [names.uat, uatFor()],
    ];
    const result = await run(request("/form", { method: "POST", headers: { origin: "https://evil.example.com" }, cookies }));
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: "origin", handshakeLocation: null });
  });

  it("is never set beside a verified session: a signed-in GET fetch stays signed in", async () => {
    const token = (await sign()).accessToken;
    const cookies: [string, string][] = [
      [names.session, token],
      [names.uat, uatFor()],
    ];
    const result = await run(request("/protected", { headers: FETCH, cookies }));
    expect(result.state).toBe("signed-in");
    expect(result).not.toHaveProperty("handshakeLocation");
  });

  it("builds the location from the request URL's path and query alone, never Host or a forwarding header", async () => {
    const result = await run(
      request("/a?b=1", { headers: { ...FETCH, host: "evil.example.com", "x-forwarded-host": "evil.example.com" }, cookies: await expiredCookies() }),
    );
    expect(result).toEqual(signedOutWith(handshakeTo("/a?b=1")));
  });
});

describe("validateRedirect from the package root (ARC-0150)", () => {
  it("is exported from @evo-auth/core: it keeps a relative path and refuses an absolute URL with relativeOnly", async () => {
    const root = await import("../../src/index.js");
    expect(root.validateRedirect("/p?q=1", { config, relativeOnly: true })).toEqual({ target: "/p?q=1", fellBack: false });
    expect(root.validateRedirect("https://app.example.com/p", { config, relativeOnly: true }).fellBack).toBe(true);
  });
});

describe("uat", () => {
  it("renders signed out when uat is 0 or missing", async () => {
    for (const cookies of [[[names.uat, "0"]], []] as [string, string][][]) {
      const result = await run(request("/", { headers: NAVIGATION, cookies: [[names.session, await expiredToken()], ...cookies] }));
      expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    }
  });

  it("renders a malformed uat signed out", async () => {
    const sid = newSessionId();
    const malformed = [
      "abc",
      sid,
      `1.${sid.slice(1)}`,
      `1.${sid}x`,
      `01.${sid}`,
      `-1.${sid}`,
      `+1.${sid}`,
      `1.5.${sid}`,
      `1.${sid}.x`,
      `1.${sid.slice(1)}=`,
      `9007199254740993.${sid}`,
      // The number is zero, so it names no session.
      `0.${sid}`,
      "",
    ];
    for (const uat of malformed) {
      const result = await run(
        request("/", {
          headers: NAVIGATION,
          cookies: [
            [names.session, await expiredToken()],
            [names.uat, uat],
          ],
        }),
      );
      expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    }
  });
});

describe("tokens that do not verify", () => {
  it("never signs in with a token signed by a key not in the set, and never throws", async () => {
    const { accessToken } = await sign({}, strangerKey);
    const out = await run(request("/", { headers: NAVIGATION, cookies: [[names.session, accessToken]] }));
    expect(out).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    const handshake = await run(
      request("/", {
        headers: NAVIGATION,
        cookies: [
          [names.session, accessToken],
          [names.uat, uatFor()],
        ],
      }),
    );
    expect(handshake.state).toBe("handshake");
  });

  it("never signs in with a tampered signature", async () => {
    const { accessToken } = await sign();
    const at = accessToken.lastIndexOf(".") + 10;
    const flipped = accessToken[at] === "A" ? "B" : "A";
    const tampered = accessToken.slice(0, at) + flipped + accessToken.slice(at + 1);
    expect(tampered).not.toBe(accessToken);
    const result = await run(request("/", { headers: NAVIGATION, cookies: [[names.session, tampered]] }));
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
  });

  it("never signs in with a tampered payload", async () => {
    const { accessToken } = await sign();
    const [header, body, signature] = accessToken.split(".") as [string, string, string];
    const payload = JSON.parse(new TextDecoder().decode(base64urlDecode(body) ?? new Uint8Array())) as object;
    const forged = `${header}.${base64urlEncode(utf8(JSON.stringify({ ...payload, sub: "someone_else" })))}.${signature}`;
    const result = await run(request("/", { cookies: [[names.session, forged]] }));
    expect(result.state).toBe("signed-out");
  });

  it("never signs in with an expired token, a wrong issuer or audience, or junk", async () => {
    const other = validateConfig({ publicUrl: "https://other.example.com/auth", providers: [] });
    const foreign = await createAccessTokenSigner(other).signAccessToken(signingKey, tokenInput());
    for (const token of [await expiredToken(), foreign.accessToken, "junk", "a.b.c", "x".repeat(10_000)]) {
      const result = await run(request("/", { cookies: [[names.session, token]] }));
      expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    }
  });
});

describe("the cookie reader", () => {
  it("counts duplicate session cookies as absent", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/", {
        headers: NAVIGATION,
        cookies: [
          [names.session, accessToken],
          [names.session, accessToken],
        ],
      }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
  });

  it("counts duplicate uat cookies as absent: no handshake", async () => {
    const sid = newSessionId();
    const result = await run(
      request("/", {
        headers: NAVIGATION,
        cookies: [
          [names.session, await expiredToken()],
          [names.uat, uatFor(sid)],
          [names.uat, uatFor(sid)],
        ],
      }),
    );
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
  });

  it("is not affected by a duplicated oauth cookie", async () => {
    const { accessToken } = await sign();
    const result = await run(
      request("/", {
        cookies: [
          [names.session, accessToken],
          [names.oauth, "sealed"],
          [names.oauth, "sealed"],
        ],
      }),
    );
    expect(result.state).toBe("signed-in");
  });

  it("ignores a lookalike session cookie name, which does not make the real one a duplicate", async () => {
    const { accessToken } = await sign();
    for (const lookalike of [` ${names.session}`, names.session.toLowerCase(), `${names.session}x`]) {
      const alone = await run(request("/", { cookies: [[lookalike, accessToken]] }));
      expect(alone.state).toBe("signed-out");
      const beside = await run(
        request("/", {
          cookies: [
            [lookalike, accessToken],
            [names.session, accessToken],
          ],
        }),
      );
      expect(beside.state).toBe("signed-in");
    }
  });

  it("uses the development cookie names when cookies.devMode is on", async () => {
    const dev = validateConfig({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true }, providers: [] });
    const devAuth = createGetAuth(dev, renderSecrets);
    const token = await createAccessTokenSigner(dev).signAccessToken(signingKey, tokenInput());
    const prod = await run(
      new Request("http://localhost:3000/", { headers: { cookie: `${names.session}=${token.accessToken}` } }),
      devAuth,
    );
    expect(prod.state).toBe("signed-out");
    const result = await run(
      new Request("http://localhost:3000/", {
        headers: { cookie: `evo_refresh=${MARKER}; evo_session=${token.accessToken}` },
      }),
      devAuth,
    );
    expect(result.state).toBe("signed-in");
  });

  it("never returns the refresh cookie, even beside a verified session", async () => {
    const { accessToken } = await sign();
    const result = await run(request("/", { cookies: [[names.session, accessToken]] }));
    expect(result.state).toBe("signed-in");
    expect(JSON.stringify(result)).not.toContain(MARKER);
  });
});

describe("configuration faults", () => {
  it("lets a public key that will not import surface as an error, never as signed out", async () => {
    // 32-byte coordinates that pass the shape check but are not a point on P-256.
    const bad = { kty: "EC", crv: "P-256", x: base64urlEncode(randomBytes(32)), y: base64urlEncode(randomBytes(32)) };
    const badKid = await jwkThumbprint(bad);
    const secrets = fromEnv({ EVO_AUTH_PUBLIC_KEYS: JSON.stringify([test.publicJwk, bad]) }, "render");
    const faulty = createGetAuth(config, secrets);
    const header = base64urlEncode(utf8(JSON.stringify({ alg: "ES256", typ: "JWT", kid: badKid })));
    const payload = base64urlEncode(utf8(JSON.stringify({ sub: "x" })));
    const token = `${header}.${payload}.${base64urlEncode(randomBytes(64))}`;
    const req = request("/", {
      headers: NAVIGATION,
      cookies: [
        [names.session, token],
        [names.uat, uatFor()],
      ],
    });
    await expect(run(req, faulty)).rejects.toThrow(/EVO_AUTH_PUBLIC_KEYS/);
    // The good key in the same set still verifies.
    const { accessToken } = await sign();
    expect((await run(request("/", { cookies: [[names.session, accessToken]] }), faulty)).state).toBe("signed-in");
  });

  it("refuses at creation a hand-built config whose cookies.devMode is the string false", () => {
    const handBuilt = { ...config, cookies: { prefix: "evo", devMode: "false" } } as unknown as AuthConfig;
    expect(() => createGetAuth(handBuilt, renderSecrets)).toThrow(new TypeError(CONFIG_REFUSED));
  });

  it("refuses at creation a spread copy and a JSON copy of a validated config", () => {
    expect(() => createGetAuth({ ...config }, renderSecrets)).toThrow(new TypeError(CONFIG_REFUSED));
    const copy = JSON.parse(JSON.stringify(config)) as AuthConfig;
    expect(() => createGetAuth(copy, renderSecrets)).toThrow(new TypeError(CONFIG_REFUSED));
    expect(() => createGetAuth(null as unknown as AuthConfig, renderSecrets)).toThrow(new TypeError(CONFIG_REFUSED));
  });

  it("refuses secrets that are not the render-role object, naming the variable and no value", () => {
    const proxy = fromEnv({ EVO_AUTH_PROXY_SECRET: base64urlEncode(randomBytes(32)) }, "proxy");
    const candidates: unknown[] = [test.secrets, proxy, { publicJwks: () => [test.publicJwk] }, undefined];
    for (const secrets of candidates) {
      let caught: unknown;
      try {
        createGetAuth(config, secrets as RenderSecrets);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SecretsError);
      const error = caught as SecretsError;
      expect(error.issues.map((issue) => issue.variable)).toEqual(["EVO_AUTH_PUBLIC_KEYS"]);
      expect(error.message).not.toContain(test.publicJwk.x);
      expect(error.message).not.toContain(test.env.EVO_AUTH_SECRET);
    }
  });

  it("accepts an optional { logger } and refuses a malformed third argument", () => {
    expect(typeof createGetAuth(config, renderSecrets, {})).toBe("function");
    expect(typeof createGetAuth(config, renderSecrets, { logger: () => undefined })).toBe("function");
    expect(() => createGetAuth(config, renderSecrets, null as unknown as object)).toThrow(TypeError);
    expect(() => createGetAuth(config, renderSecrets, { logger: 1 } as unknown as object)).toThrow(TypeError);
  });

  it("refuses anything other than a standard Request with a TypeError", async () => {
    const fake = { url: `${APP}/`, method: "GET", headers: new Headers() };
    await expect(getAuth(fake as unknown as Request)).rejects.toThrow(TypeError);
    await expect(getAuth(`${APP}/` as unknown as Request)).rejects.toThrow(TypeError);
    await expect(getAuth(undefined as unknown as Request)).rejects.toThrow(TypeError);
  });
});

describe("the page headers", () => {
  it("are the two cache headers, frozen", () => {
    expect(PAGE_HEADERS).toEqual({ "Cache-Control": "private, no-store", Vary: "Cookie" });
    expect(Object.isFrozen(PAGE_HEADERS)).toBe(true);
  });

  it("come back with every state", async () => {
    const { accessToken } = await sign();
    const states = await Promise.all([
      run(request("/", { cookies: [[names.session, accessToken]] })),
      run(request("/", { method: "POST", cookies: [[names.session, accessToken]] })),
      run(request("/", { headers: NAVIGATION })),
      run(request("/", { headers: NAVIGATION, cookies: [[names.uat, uatFor()]] })),
    ]);
    expect(states.map((s) => s.state)).toEqual(["signed-in", "signed-out", "signed-out", "handshake"]);
    for (const state of states) expect(state.headers).toEqual(PAGE_HEADERS);
  });
});

describe("TST-0130: the active organisation in the signed-in state", () => {
  const organization = { id: "organizations:42", slug: "acme-research", role: "editor" };

  async function stateWith(organizations: Record<string, unknown>, role = organization.role): Promise<AuthState> {
    const world = await createTestConfig({ config: { organizations: { invitationUrl: "/join", ...organizations } } });
    const key = await loadSigningKey(world.secrets);
    const { accessToken } = await createAccessTokenSigner(world.config).signAccessToken(key, tokenInput({ organization: { ...organization, role } }));
    const cookie = createCookies(world.config).names.session;
    return run(request("/dashboard", { headers: NAVIGATION, cookies: [[cookie, accessToken]] }), createGetAuth(world.config, fromEnv(world.env, "render")));
  }

  const roles = {
    admin: { label: "Admin", permissions: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"] },
    editor: { label: "Editor", permissions: ["org:memberships:read", "docs:edit"] },
  };

  it("gives the organisation from o with the permissions this config's roles give the role, and hasPermission answers from it", async () => {
    const state = await stateWith({ enabled: true, roles });
    if (state.state !== "signed-in") throw new Error("not signed in");
    expect(state.organization).toEqual({ ...organization, permissions: ["org:memberships:read", "docs:edit"] });
    expect(hasPermission(state, "docs:edit")).toBe(true);
    expect(hasPermission(state, "docs:delete")).toBe(false);
    expect(hasPermission(null, "docs:edit")).toBe(false);
  });

  it("gives no permissions for a role the config does not list, an inherited name included, and null while organisations are off", async () => {
    for (const role of ["auditor", "constructor"]) {
      const state = await stateWith({ enabled: true, roles }, role);
      expect(state.state === "signed-in" && state.organization).toEqual({ ...organization, role, permissions: [] });
      expect(state.state === "signed-in" && hasPermission(state, "docs:edit")).toBe(false);
    }
    const off = await stateWith({ enabled: false });
    expect(off.state === "signed-in" && off.organization).toBeNull();
  });
});

describe("TST-0192: requireRecentVerification on Node, from getAuth's signed-in state", () => {
  const NOW_MS = 1_800_000_000_000;
  const refused = (maxAgeSeconds: number) => ({ ok: false, error: "reverification_required", maxAgeSeconds });

  it("carries the token's vat as verifiedAt in milliseconds", async () => {
    const verifiedMs = Date.now() - 90_000;
    const { accessToken, claims } = await sign({ lastVerifiedAt: verifiedMs });
    const result = await run(request("/", { cookies: [[names.session, accessToken]] }));
    expect(result.state === "signed-in" && result.verifiedAt).toBe((claims.vat as number) * 1000);
    expect(claims.vat).toBe(Math.floor(verifiedMs / 1000));
  });

  it("is ok within maxAgeSeconds and at it exactly, and refuses one second past it, without vat, or signed out", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(NOW_MS + 999);
      const at = (secondsAgo: number) => ({ verifiedAt: NOW_MS - secondsAgo * 1000 });
      expect(requireRecentVerification(at(0), { maxAgeSeconds: 300 })).toEqual({ ok: true });
      expect(requireRecentVerification(at(300), { maxAgeSeconds: 300 })).toEqual({ ok: true });
      expect(requireRecentVerification(at(301), { maxAgeSeconds: 300 })).toEqual(refused(300));
      expect(requireRecentVerification({ verifiedAt: null }, { maxAgeSeconds: 300 })).toEqual(refused(300));
      expect(requireRecentVerification({ state: "signed-out", headers: PAGE_HEADERS, reason: null }, { maxAgeSeconds: 300 })).toEqual(refused(300));
      expect(requireRecentVerification(null, { maxAgeSeconds: 300 })).toEqual(refused(300));
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts 60 and 3600 and refuses 59, 3601, 1.5 and a missing window as a TypeError naming maxAgeSeconds", () => {
    const fresh = { verifiedAt: Date.now() };
    expect(requireRecentVerification(fresh, { maxAgeSeconds: 60 })).toEqual({ ok: true });
    expect(requireRecentVerification(fresh, { maxAgeSeconds: 3600 })).toEqual({ ok: true });
    for (const maxAgeSeconds of [59, 3601, 1.5, Number.NaN, "300"]) {
      expect(() => requireRecentVerification(fresh, { maxAgeSeconds: maxAgeSeconds as number })).toThrow(
        new TypeError("requireRecentVerification: maxAgeSeconds must be a whole number of seconds from 60 to 3600"),
      );
    }
    expect(() => requireRecentVerification(fresh, undefined as never)).toThrow(TypeError);
  });

  it("writes nothing and leaves the state as it was, so an app's own check never uses the verification up", async () => {
    const { accessToken } = await sign({ lastVerifiedAt: Date.now() });
    const state = await run(request("/", { cookies: [[names.session, accessToken]] }));
    const before = JSON.stringify(state);
    expect(requireRecentVerification(state, { maxAgeSeconds: 600 })).toEqual({ ok: true });
    expect(requireRecentVerification(state, { maxAgeSeconds: 600 })).toEqual({ ok: true });
    expect(JSON.stringify(state)).toBe(before);
  });
});
