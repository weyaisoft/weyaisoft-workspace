// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0083 TST-0066
// TST-0066: the proxy forwards only what the auth endpoints need. Against a local echo server: the forwarding and
// identity headers a client sends never reach the upstream; an app cookie and an unlisted header are not forwarded;
// each bad path gets 404 with no upstream call; only evo Set-Cookie values come back; a gzip response arrives
// readable, and this file records which of Content-Encoding and Content-Length the proxy drops; start-up without the
// proxy secret or a clientAddress function throws. The proxy secret is generated here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validateConfig } from "../../src/config/index.js";
import { createCookies } from "../../src/cookies/index.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import { AuthError, renderAuthError } from "../../src/errors/index.js";
import { evoCookieHeader, upstreamRequestHeaders } from "../../src/proxy/headers.js";
import { type AuthProxyOptions, createAuthProxy } from "../../src/proxy/index.js";
import { type ProxySecrets, SecretsError, fromEnv } from "../../src/secrets/index.js";
import { EVO_SET_COOKIES, type EchoServer, JSON_BODY, SIGN_IN_SET_COOKIES, serveOverHttp, startEchoServer } from "./echo-server.js";
import { createAuth } from "../../src/create-auth.js";
import { appleAt } from "../../src/providers/apple.js";
import { OPERATION_NAMES, type Storage, type Transaction, flows } from "../../src/storage/index.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";
import { PUBLIC_URL, clockMs, createOidcWorld, readFormPostPage } from "../providers/oidc-support.js";

const APP = "https://app.example.com";
const config = validateConfig({ publicUrl: `${APP}/auth`, providers: [] });
const secretText = base64urlEncode(randomBytes(32));
const secrets = fromEnv({ EVO_AUTH_PROXY_SECRET: secretText }, "proxy");
const CLIENT = "203.0.113.7";
const names = createCookies(config).names;
const cookieNames = new Set([names.session, names.refresh, names.uat, names.oauth]);
const lines: string[] = [];
const logger = (event: string): void => {
  lines.push(event);
};

let echo: EchoServer;
beforeAll(async () => {
  echo = await startEchoServer();
});
afterAll(async () => {
  await echo.close();
});

const proxy = (request: Request): Promise<Response> =>
  createAuthProxy(config, { target: echo.origin, clientAddress: () => CLIENT }, secrets, { logger })(request, undefined);

interface Echoed {
  method: string;
  url: string;
  rawHeaders: [string, string][];
}

async function echoed(request: Request): Promise<Echoed> {
  const response = await proxy(request);
  expect(response.status).toBe(200);
  return (await response.json()) as Echoed;
}

describe("request headers", () => {
  it("never forwards the forwarding and identity headers a client sends, and sets its own", async () => {
    const record = await echoed(
      new Request(`${APP}/auth/echo`, {
        headers: {
          "X-Forwarded-For": "198.51.100.1",
          "X-Forwarded-Host": "evil.example",
          "X-Forwarded-Proto": "http",
          Forwarded: "for=198.51.100.1;host=evil.example",
          "X-Real-IP": "198.51.100.2",
          "X-Evo-Client-IP": "198.51.100.3",
          "X-Evo-Proxy-Secret": "forged",
        },
      }),
    );
    const names = record.rawHeaders.map(([n]) => n);
    for (const name of ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "x-real-ip"]) {
      expect(names).not.toContain(name);
    }
    expect(record.rawHeaders.filter(([n]) => n === "x-evo-client-ip")).toEqual([["x-evo-client-ip", CLIENT]]);
    expect(record.rawHeaders.filter(([n]) => n === "x-evo-proxy-secret")).toEqual([["x-evo-proxy-secret", secretText]]);
    expect(JSON.stringify(record)).not.toMatch(/198\.51\.100|evil\.example|forged/);
  });

  it("forwards the allowlisted headers unchanged and no unlisted one", async () => {
    const sent = {
      Authorization: "Bearer a.b.c",
      Origin: APP,
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": "Mozilla/5.0 (test)",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-User": "?1",
    };
    const record = await echoed(
      new Request(`${APP}/auth/echo`, {
        method: "POST",
        body: "{}",
        headers: { ...sent, "X-Unlisted": "nope", Referer: `${APP}/page`, "Accept-Language": "en-GB", "X-Requested-With": "x", "Sec-Ch-Ua": "ua" },
      }),
    );
    for (const [name, value] of Object.entries(sent)) {
      expect(record.rawHeaders.filter(([n]) => n === name.toLowerCase())).toEqual([[name.toLowerCase(), value]]);
    }
    const names = record.rawHeaders.map(([n]) => n);
    for (const name of ["x-unlisted", "referer", "x-requested-with", "sec-ch-ua"]) expect(names).not.toContain(name);
    // Accept-Language is not on the list; the runtime sends its own value in its place.
    expect(record.rawHeaders.filter(([n]) => n === "accept-language")).toEqual([["accept-language", "*"]]);
  });

  it("sends a typical request upstream with only these headers", async () => {
    const record = await echoed(
      new Request(`${APP}/auth/echo?x=1`, {
        method: "POST",
        body: "{}",
        headers: {
          Cookie: `app=1; ${names.session}=abc; ${names.refresh}=r`,
          Origin: APP,
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (test)",
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Dest": "empty",
          "Accept-Language": "en-GB",
          Referer: `${APP}/x`,
          "X-Forwarded-For": "198.51.100.1",
        },
      }),
    );
    expect(record.url).toBe("/auth/echo?x=1");
    expect(record.rawHeaders.map(([n]) => n).sort()).toEqual(
      [
        // Set by the runtime for the upstream connection.
        "host",
        "connection",
        "transfer-encoding",
        "accept-encoding",
        "accept-language",
        // Forwarded from the allowlist.
        "accept",
        "content-type",
        "cookie",
        "origin",
        "sec-fetch-dest",
        "sec-fetch-mode",
        "sec-fetch-site",
        "user-agent",
        // Set by the proxy.
        "x-evo-client-ip",
        "x-evo-proxy-secret",
      ].sort(),
    );
    expect(record.rawHeaders.find(([n]) => n === "cookie")?.[1]).toBe(`${names.session}=abc; ${names.refresh}=r`);
  });
});

describe("the exact request allowlist", () => {
  // Written out here, not imported from the source, so a change to either list shows up as a failure.
  const ALLOWED: [string, string][] = [
    ["Authorization", "Bearer a.b.c"],
    ["Origin", APP],
    ["Content-Type", "application/json; charset=utf-8"],
    ["Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8"],
    ["User-Agent", "Mozilla/5.0 (X11; Linux x86_64) Test/1.0"],
    ["Sec-Fetch-Dest", "document"],
    ["Sec-Fetch-Mode", "navigate"],
    ["Sec-Fetch-Site", "same-origin"],
    ["Sec-Fetch-User", "?1"],
    ["Sec-Purpose", "prefetch;anonymous-client-ip"],
    ["Purpose", "prefetch"],
  ];

  const values = (record: Echoed, name: string): string[] => record.rawHeaders.filter(([n]) => n === name).map(([, v]) => v);

  /**
   * What the upstream receives for a header sent with this value. Node's fetch always replaces Sec-Fetch-Mode with its
   * own request mode, cors, whatever the proxy hands it (and it cannot send navigate at all); every other name arrives
   * as sent.
   */
  const arrives = (name: string, value: string): string => (name === "Sec-Fetch-Mode" ? "cors" : value);

  for (const [name, value] of ALLOWED) {
    it(`forwards ${name} ${name === "Sec-Fetch-Mode" ? "to fetch, which replaces it with its own mode" : "exactly as sent"}`, async () => {
      const record = await echoed(new Request(`${APP}/auth/echo`, { method: "POST", body: "{}", headers: { [name]: value } }));
      expect(values(record, name.toLowerCase())).toEqual([arrives(name, value)]);
    });
  }

  it("hands every listed header to fetch exactly as sent, Sec-Fetch-Mode included", () => {
    const built = upstreamRequestHeaders(new Headers(ALLOWED), cookieNames);
    expect([...built].sort()).toEqual(ALLOWED.map(([n, v]) => [n.toLowerCase(), v]).sort());
  });

  it("forwards Cookie, cut down to the evo cookies", async () => {
    const record = await echoed(new Request(`${APP}/auth/echo`, { headers: { Cookie: `app=1; ${names.session}=abc` } }));
    expect(values(record, "cookie")).toEqual([`${names.session}=abc`]);
  });

  it("forwards all twelve together, each exactly as sent", async () => {
    const record = await echoed(
      new Request(`${APP}/auth/echo`, { method: "POST", body: "{}", headers: [...ALLOWED, ["Cookie", `${names.uat}=0`]] }),
    );
    for (const [name, value] of ALLOWED) expect(values(record, name.toLowerCase()), name).toEqual([arrives(name, value)]);
    expect(values(record, "cookie")).toEqual([`${names.uat}=0`]);
  });

  it("forwards Sec-Purpose sent in another letter case", async () => {
    const record = await echoed(new Request(`${APP}/auth/echo`, { headers: { "SEC-PURPOSE": "prefetch" } }));
    expect(values(record, "sec-purpose")).toEqual(["prefetch"]);
  });

  it("forwards a duplicated Sec-Purpose as the runtime joined it", async () => {
    const sent = new Headers([
      ["Sec-Purpose", "prefetch"],
      ["Sec-Purpose", "prerender"],
    ]);
    const record = await echoed(new Request(`${APP}/auth/echo`, { headers: sent }));
    expect(values(record, "sec-purpose")).toEqual([sent.get("sec-purpose")!]);
    expect(values(record, "sec-purpose")).toEqual(["prefetch, prerender"]);
  });

  it("forwards a comma-joined Sec-Purpose unchanged", async () => {
    const record = await echoed(new Request(`${APP}/auth/echo`, { headers: { "Sec-Purpose": "prefetch, prerender" } }));
    expect(values(record, "sec-purpose")).toEqual(["prefetch, prerender"]);
  });

  for (const [name, value] of [
    ["Sec-Fetch-Storage-Access", "active"],
    ["Sec-Fetch-Other", "made-up"],
    ["Sec-CH-UA", '"Chromium";v="140"'],
    ["Sec-GPC", "1"],
    ["X-Purpose", "preview"],
    ["Accept-Language", "en-GB,en;q=0.9"],
  ] as const) {
    it(`does not forward the client's ${name}`, async () => {
      const record = await echoed(new Request(`${APP}/auth/echo`, { headers: { [name]: value } }));
      // Absent upstream, except Accept-Language, where Node's fetch sends its own value.
      expect(values(record, name.toLowerCase())).toEqual(name === "Accept-Language" ? ["*"] : []);
    });
  }

  it("sends a prefetch-marked request upstream with only the listed headers", async () => {
    const record = await echoed(
      new Request(`${APP}/auth/echo`, {
        headers: {
          Accept: "text/html",
          "User-Agent": "Mozilla/5.0 (test)",
          "Sec-Fetch-Dest": "document",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Site": "none",
          "Sec-Purpose": "prefetch",
          Cookie: `${names.refresh}=r; app=1`,
          "Accept-Language": "en-GB",
          "Sec-CH-UA": "ua",
        },
      }),
    );
    expect(record.rawHeaders.map(([n]) => n).sort()).toEqual(
      [
        // Set by the runtime for the upstream connection.
        "host",
        "connection",
        "accept-encoding",
        "accept-language",
        // Forwarded from the allowlist.
        "accept",
        "user-agent",
        "sec-fetch-dest",
        "sec-fetch-mode",
        "sec-fetch-site",
        "sec-purpose",
        "cookie",
        // Set by the proxy.
        "x-evo-client-ip",
        "x-evo-proxy-secret",
      ].sort(),
    );
    expect(values(record, "sec-purpose")).toEqual(["prefetch"]);
    expect(values(record, "accept-language")).toEqual(["*"]);
  });

  it("sends nothing in place of an absent Sec-Fetch-Dest, Sec-Fetch-Site, Sec-Fetch-User, Sec-Purpose or Purpose", async () => {
    const record = await echoed(new Request(`${APP}/auth/echo`));
    const sent = record.rawHeaders.map(([n]) => n);
    for (const name of ["sec-fetch-dest", "sec-fetch-site", "sec-fetch-user", "sec-purpose", "purpose"]) expect(sent).not.toContain(name);
  });
});

describe("the Cookie header", () => {
  it("does not forward an app cookie beside an evo cookie", async () => {
    const record = await echoed(new Request(`${APP}/auth/echo`, { headers: { Cookie: `app_session=secret-app; ${names.session}=abc; theme=dark` } }));
    expect(record.rawHeaders.filter(([n]) => n === "cookie")).toEqual([["cookie", `${names.session}=abc`]]);
  });

  it("forwards the passkey ceremony's cookie, which carries its challenge", async () => {
    const record = await echoed(new Request(`${APP}/auth/echo`, { headers: { Cookie: `app_session=1; ${names.passkey}=120.sealed` } }));
    expect(record.rawHeaders.filter(([n]) => n === "cookie")).toEqual([["cookie", `${names.passkey}=120.sealed`]]);
  });

  it("forwards the email challenge's cookie and the form_post callback's, which the sign-in steps read back", async () => {
    const jar = createCookies(config);
    const record = await echoed(
      new Request(`${APP}/auth/echo`, { headers: { Cookie: `app_session=1; ${names.email}=600.sealed; ${jar.formUserName}=1700000060.sealed` } }),
    );
    expect(record.rawHeaders.filter(([n]) => n === "cookie")).toEqual([["cookie", `${names.email}=600.sealed; ${jar.formUserName}=1700000060.sealed`]]);
  });

  it("forwards the pending sign-in's cookie, which the second step reads back", async () => {
    const record = await echoed(new Request(`${APP}/auth/echo`, { headers: { Cookie: `app_session=1; ${names.signin}=600.sealed-pending` } }));
    expect(record.rawHeaders.filter(([n]) => n === "cookie")).toEqual([["cookie", `${names.signin}=600.sealed-pending`]]);
  });

  it("relays the Set-Cookie of the email challenge, of the form_post callback's 303 and of a pending sign-in, and no other", async () => {
    const response = await proxy(new Request(`${APP}/auth/sign-in-cookies`, { method: "POST" }));
    expect(response.status).toBe(303);
    expect(response.headers.getSetCookie()).toEqual([...SIGN_IN_SET_COOKIES]);
  });

  it("sends no Cookie header when there is no evo cookie", async () => {
    const record = await echoed(new Request(`${APP}/auth/echo`, { headers: { Cookie: "app_session=1; theme=dark" } }));
    expect(record.rawHeaders.map(([n]) => n)).not.toContain("cookie");
  });

  it("keeps every evo pair in order with its text, duplicates included, and drops look-alikes", () => {
    const header = [
      `${names.refresh}=r1`,
      `app=1`,
      `\t${names.session}=s=with=equals \t`,
      `${names.refresh}=r2`,
      `${names.refresh}=r1`,
      `evo_session=devmode-name`,
      `x${names.uat}=prefixed`,
      `${names.uat}`,
      `${names.uat}x=suffixed`,
      ` ${names.oauth}=nbsp`,
      `${names.oauth} =spaced-name`,
      `${names.uat}=1700000000.AAAAAAAAAAAAAAAAAAAAAA`,
    ].join(";");
    expect(evoCookieHeader(header, cookieNames)).toBe(
      [
        `${names.refresh}=r1`,
        `${names.session}=s=with=equals`,
        `${names.refresh}=r2`,
        `${names.refresh}=r1`,
        `${names.oauth} =spaced-name`,
        `${names.uat}=1700000000.AAAAAAAAAAAAAAAAAAAAAA`,
      ].join("; "),
    );
  });

  it("gives the cookie reader the same cookies as the header it was cut from", () => {
    const reader = createCookies(config);
    const headers = [
      `${names.session}=a; app=1; ${names.refresh}=x.1.n.m; ${names.refresh}=y.2.n.m; ${names.uat}=0`,
      `${names.session}=a; ${names.session}=b; ${names.oauth}=sealed`,
      ` \t${names.uat} \t= 1700000000.AAAAAAAAAAAAAAAAAAAAAA ;app=2`,
      `${names.refresh}; ${names.refresh}=; =${names.refresh}`,
      "",
    ];
    for (const header of headers) {
      expect(reader.read(evoCookieHeader(header, cookieNames))).toEqual(reader.read(header));
    }
  });

  it("uses the development cookie names when cookies.devMode is on", () => {
    const dev = validateConfig({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true }, providers: [] });
    const devNames = createCookies(dev).names;
    const devSet = new Set([devNames.session, devNames.refresh, devNames.uat, devNames.oauth]);
    expect(evoCookieHeader(`${names.session}=prod; evo_session=dev`, devSet)).toBe("evo_session=dev");
  });
});

describe("paths", () => {
  const notFound = async (path: string): Promise<void> => {
    const before = echo.received.length;
    const response = await proxy(new Request(`${APP}${path}`));
    expect(response.status, path).toBe(404);
    const rendered = renderAuthError(new AuthError("not_found"), { navigation: false, publicUrl: config.publicUrl, signInUrl: config.signInUrl });
    expect([...response.headers]).toEqual([...rendered.headers]);
    expect(await response.text()).toBe(await rendered.text());
    expect(echo.received.length, path).toBe(before);
  };

  for (const path of [
    "/auth/..%2fother",
    "/auth/..%2Fother",
    "/auth/%5cother",
    "/auth/%5Cother",
    "//host/auth/x",
    "/auth/../x",
    "/auth/%2e%2e/x",
    "/auth/.%2E/x",
    "/other/x",
    "/",
    "/auth",
    "/authx/token",
    "/AUTH/token",
    "/%61uth/token",
    "/auth//token",
    "/auth/token//x",
    "/auth/%zz",
    "/auth/%E0%A4%A",
    "/auth/x%2fy",
  ]) {
    it(`answers 404 for ${path} with no upstream call`, async () => {
      await notFound(path);
    });
  }

  it("forwards a path below {basePath}/ and its query exactly as the request carries them", async () => {
    for (const path of ["/auth/token", "/auth/", "/auth/token/", "/auth/a%20b?x=1&y=%2F&z", "/auth/echo?", "/auth/echo?a=b?c", "/auth/%252e%252e/x"]) {
      const record = await echoed(new Request(`${APP}${path}`));
      expect(record.url).toBe(path);
    }
  });

  it("leaves the fragment out", async () => {
    expect((await echoed(new Request(`${APP}/auth/echo?q=1#frag`))).url).toBe("/auth/echo?q=1");
  });

  it("sees the path the runtime already parsed: . segments and \\ are resolved before the proxy runs", async () => {
    // The Request constructor parses the URL, so these reach the proxy as /auth/x and are forwarded as that.
    expect(new Request(`${APP}/auth/./x`).url).toBe(`${APP}/auth/x`);
    expect(new Request(`${APP}/auth\\x`).url).toBe(`${APP}/auth/x`);
    expect((await echoed(new Request(`${APP}/auth/./x`))).url).toBe("/auth/x");
  });

  it("ignores the request's own host: the upstream is always the target", async () => {
    const record = await echoed(new Request("https://evil.example/auth/echo"));
    expect(record.url).toBe("/auth/echo");
    expect(record.rawHeaders.find(([n]) => n === "host")?.[1]).toBe(new URL(echo.origin).host);
  });
});

describe("methods", () => {
  it("forwards a method the auth endpoints do not use, so they answer it", async () => {
    for (const method of ["OPTIONS", "PUT", "DELETE", "PATCH", "PROPFIND"]) {
      expect((await echoed(new Request(`${APP}/auth/echo`, { method }))).method).toBe(method);
    }
  });

  it("can never be handed TRACE, TRACK or CONNECT: the Request constructor refuses them", () => {
    for (const method of ["TRACE", "TRACK", "CONNECT", "trace"]) {
      expect(() => new Request(`${APP}/auth/echo`, { method })).toThrow(TypeError);
    }
  });
});

describe("Set-Cookie coming back", () => {
  it("relays only the evo cookie names", async () => {
    const response = await proxy(new Request(`${APP}/auth/cookies`));
    expect(response.headers.getSetCookie()).toEqual([...EVO_SET_COOKIES]);
  });
});

describe("a compressed upstream body", () => {
  // The rule this records: Node's fetch decodes gzip, x-gzip, deflate, br and zstd bodies itself but keeps the
  // upstream's Content-Encoding and Content-Length (the compressed length). Where it decoded the body, the proxy drops
  // both headers; with any other coding it decoded nothing, and both headers are relayed with the body as sent.
  it("arrives readable, without Content-Encoding and without Content-Length", async () => {
    const response = await proxy(new Request(`${APP}/auth/gzip`));
    expect(response.headers.get("content-encoding")).toBe(null);
    expect(response.headers.get("content-length")).toBe(null);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.text()).toBe(JSON_BODY);
  });

  it("arrives readable over real HTTP, as a browser's fetch reads it", async () => {
    const front = await serveOverHttp((request) => proxy(request));
    try {
      const response = await fetch(`${front.origin}/auth/gzip`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(JSON.parse(JSON_BODY));
    } finally {
      await front.close();
    }
  });

  it("drops the same two headers on a HEAD, so it matches the GET", async () => {
    const response = await proxy(new Request(`${APP}/auth/gzip`, { method: "HEAD" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-encoding")).toBe(null);
    expect(response.headers.get("content-length")).toBe(null);
  });

  it("keeps Content-Length on a body that was not encoded", async () => {
    const response = await proxy(new Request(`${APP}/auth/plain`));
    expect(response.headers.get("content-length")).toBe(String(new TextEncoder().encode(JSON_BODY).length));
    expect(await response.text()).toBe(JSON_BODY);
  });

  it("keeps both headers when the coding is one fetch does not decode", async () => {
    const response = await proxy(new Request(`${APP}/auth/unknown-coding`));
    expect(response.headers.get("content-encoding")).toBe("x-custom");
    expect(response.headers.get("content-length")).toBe(String(new TextEncoder().encode(JSON_BODY).length));
    expect(await response.text()).toBe(JSON_BODY);
  });
});

describe("start-up", () => {
  const options: AuthProxyOptions = { target: "https://auth.example.com", clientAddress: () => CLIENT };

  it("throws naming EVO_AUTH_PROXY_SECRET when the secret is not set", () => {
    expect(() => fromEnv({}, "proxy")).toThrow(SecretsError);
    expect(() => fromEnv({}, "proxy")).toThrow(/EVO_AUTH_PROXY_SECRET/);
    expect(() => createAuthProxy(config, options, undefined as unknown as ProxySecrets)).toThrow(SecretsError);
    expect(() => createAuthProxy(config, options, undefined as unknown as ProxySecrets)).toThrow(/EVO_AUTH_PROXY_SECRET/);
  });

  it("throws a type error with no clientAddress function", () => {
    for (const clientAddress of [undefined, null, "203.0.113.7", {}]) {
      expect(() => createAuthProxy(config, { target: options.target, clientAddress } as unknown as AuthProxyOptions, secrets)).toThrow(TypeError);
    }
  });

  const refusedTargets = [
    "http://auth.example.com",
    "http://localhost.example.com",
    "http://10.0.0.1:3210",
    "https://auth.example.com/auth",
    "https://auth.example.com/?",
    "https://auth.example.com/#",
    "https://auth.example.com?x=1",
    "https://user:pass@auth.example.com",
    "https://user@auth.example.com",
    "ws://localhost:3210",
    "ftp://auth.example.com",
    "auth.example.com",
    "/auth",
    "",
  ];
  for (const target of refusedTargets) {
    it(`refuses the target ${JSON.stringify(target)} without quoting it`, () => {
      let error: unknown;
      try {
        createAuthProxy(config, { ...options, target }, secrets);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toMatch(/options\.target/);
      if (target !== "") expect((error as Error).message).not.toContain(target);
    });
  }

  it("refuses a target that is not a string", () => {
    for (const target of [undefined, null, 42, new URL("https://auth.example.com")]) {
      expect(() => createAuthProxy(config, { ...options, target } as unknown as AuthProxyOptions, secrets)).toThrow(/options\.target/);
    }
  });

  it("accepts an https origin and an http loopback origin", () => {
    for (const target of ["https://auth.example.com", "https://auth.example.com/", "https://auth.example.com:8443", "http://localhost:3210", "http://127.0.0.1:3210", "http://127.9.9.9", "http://[::1]:3210"]) {
      expect(typeof createAuthProxy(config, { ...options, target }, secrets)).toBe("function");
    }
  });

  it("logged nothing in this file", () => {
    expect(lines).toEqual([]);
  });
});

describe("apple()'s form_post callback through the proxy", () => {
  // The whole trip runs through createAuthProxy in front of createAuth's handler served over HTTP: start, Apple's
  // form_post page (a fake), the POST callback and the GET it hands over to. The posted name rides the form_post cookie
  // from the POST's 303 to the GET, so it reaches the user only if the proxy relays that cookie both ways.
  const TEAM = "TEAMID1234";
  const KEY_ID = "KEYID56789";
  const CLIENT_ID = "com.example.web";
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  let privateKeyPem: string;

  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const body = btoa(String.fromCharCode(...der)).replace(/.{1,64}/g, "$&\n");
    privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${body}-----END PRIVATE KEY-----\n`; // pragma: allowlist secret (a key generated for this run)
    fake = createFakeOidc({ clock: clockMs, clientId: CLIENT_ID, clientAuthMethod: "post", checkClientSecret: async () => true, user: { sub: "001234.abc.1234" } });
    urls = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });

  it("keeps the name Apple posts on a first sign-in", async () => {
    fake.setFormPostUser(JSON.stringify({ name: { firstName: "Grace", lastName: "Hopper" }, email: "x7@privaterelay.example" }));
    fake.setIdTokenClaims({ iss: "https://appleid.apple.com", name: undefined, preferred_username: undefined, email: "x7@privaterelay.example", email_verified: true });
    const endpoints = { authorizationEndpoint: urls.authorizationEndpoint, tokenEndpoint: urls.tokenEndpoint, jwksUri: urls.jwksUri };
    const world = await createOidcWorld(fake, [appleAt("apple", endpoints, { teamId: TEAM, keyId: KEY_ID })], {}, {
      EVO_AUTH_ACME_CLIENT_ID: undefined,
      EVO_AUTH_ACME_CLIENT_SECRET: undefined,
      EVO_AUTH_APPLE_CLIENT_ID: CLIENT_ID,
      EVO_AUTH_APPLE_PRIVATE_KEY: privateKeyPem,
    } as never);
    const storage = Object.fromEntries(
      OPERATION_NAMES.map((operation) => [
        operation,
        (...args: unknown[]) => world.adapter.transact((tx) => (flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>)(tx, ...args)),
      ]),
    ) as unknown as Storage;
    const auth = createAuth(world.config, world.secrets, { logger: () => undefined, clock: clockMs });
    const server = await serveOverHttp((request) => auth.handler(request, { storage, connectionAddress: { source: "connection", address: "127.0.0.1" } }));
    try {
      const appProxy = createAuthProxy(world.config, { target: server.origin, clientAddress: () => CLIENT }, secrets, { logger });
      const jar = new Map<string, string>();
      const browse = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Response> => {
        const headers = new Headers(init.headers);
        if (jar.size > 0) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
        const response = await appProxy(new Request(url, { method: init.method ?? "GET", headers, body: init.body }), undefined);
        for (const line of response.headers.getSetCookie()) {
          const pair = line.slice(0, line.indexOf(";"));
          const eq = pair.indexOf("=");
          if (/; Max-Age=0(;|$)/.test(line)) jar.delete(pair.slice(0, eq));
          else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
        }
        return response;
      };
      const formUser = createCookies(world.config).formUserName;

      const started = await browse(`${PUBLIC_URL}/apple/start`);
      const page = await fetch(new URL(started.headers.get("location") as string), { redirect: "manual" });
      const form = readFormPostPage(await page.text());
      const posted = await browse(form.action, {
        method: "POST",
        headers: { origin: new URL(urls.issuer).origin, "content-type": "application/x-www-form-urlencoded" },
        body: form.fields.toString(),
      });
      expect(posted.status).toBe(303);
      expect(jar.has(formUser)).toBe(true);
      const done = await browse(posted.headers.get("location") as string);
      const location = done.headers.get("location");
      expect(done.status).toBe(303);
      expect(new URL(location as string, PUBLIC_URL).searchParams.has("error")).toBe(false);
      expect(jar.has(formUser)).toBe(false);
      expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "Grace Hopper" });
    } finally {
      await server.close();
    }
  });
});
