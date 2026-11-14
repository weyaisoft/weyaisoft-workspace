// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0055 REQ-0057 REQ-0079 TST-0051
// TST-0051: the proxy relays safely. Requests go through createAuthProxy to a local echo server: the upstream sees
// only the proxy's own identity headers, hop-by-hop headers are gone, a 3 MB body streams intact, three Set-Cookie
// values arrive separately, redirects pass untouched and a compressed body arrives readable (TST-0066 records the
// header rule). Every log line is captured with markers planted in headers and cookies, and none appears. A config
// that validateConfig did not return is refused at the call. The proxy secret is generated here.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveClientAddress } from "../../src/address/index.js";
import { type AuthConfig, validateConfig } from "../../src/config/index.js";
import { deriveClientAddressKey } from "../../src/crypto/keys.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import { type AuthProxy, type AuthProxyOptions, type ClientAddress, createAuthProxy } from "../../src/proxy/index.js";
import { type ProxySecrets, fromEnv } from "../../src/secrets/index.js";
import { EVO_SET_COOKIES, type EchoServer, JSON_BODY, OTHER_SET_COOKIES, closedOrigin, serveOverHttp, startEchoServer } from "./echo-server.js";

const APP = "https://app.example.com";
const config = validateConfig({ publicUrl: `${APP}/auth`, providers: [] });
const secretBytes = randomBytes(32);
const secretText = base64urlEncode(secretBytes);
const secrets = fromEnv({ EVO_AUTH_PROXY_SECRET: secretText }, "proxy");
const CLIENT = "203.0.113.7";
const CONFIG_REFUSED = "createAuthProxy: config must be the object validateConfig returned";

/** Text that must never reach a log line, planted in headers, cookies and addresses. */
const MARKER = `marker${base64urlEncode(randomBytes(9)).replace(/[-_]/g, "x")}`;

/** Every line any logger or console method received in this file. */
const lines: string[] = [];
const logger = (event: string, code?: string): void => {
  lines.push(code === undefined ? event : `${event} ${code}`);
};

let echo: EchoServer;

beforeAll(async () => {
  echo = await startEchoServer();
});

afterAll(async () => {
  await echo.close();
});

beforeEach(() => {
  for (const method of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  // The check that holds for every case: no planted marker and no secret in any captured line.
  for (const line of lines) {
    expect(line).not.toContain(MARKER);
    expect(line).not.toContain(secretText);
  }
});

function proxyFor(clientAddress: ClientAddress<unknown> = () => CLIENT, target = echo.origin): AuthProxy<unknown> {
  return createAuthProxy(config, { target, clientAddress }, secrets, { logger });
}

/** The JSON the echo server answers with: the request as it arrived upstream. */
interface Echoed {
  method: string;
  url: string;
  rawHeaders: [string, string][];
  bodyLength: number;
  bodySha256: string;
}

async function echoed(response: Response): Promise<Echoed> {
  expect(response.status).toBe(200);
  return (await response.json()) as Echoed;
}

function headerValues(record: Echoed, name: string): string[] {
  return record.rawHeaders.filter(([n]) => n === name).map(([, v]) => v);
}

describe("identity headers", () => {
  it("replaces a forged X-Evo-Client-IP and X-Evo-Proxy-Secret with the proxy's own", async () => {
    const forgedSecret = base64urlEncode(randomBytes(32));
    const response = await proxyFor()(
      new Request(`${APP}/auth/echo`, {
        headers: { "X-Evo-Client-IP": "198.51.100.66", "X-Evo-Proxy-Secret": forgedSecret, Cookie: `app=${MARKER}` },
      }),
      undefined,
    );
    const record = await echoed(response);
    expect(headerValues(record, "x-evo-client-ip")).toEqual([CLIENT]);
    expect(headerValues(record, "x-evo-proxy-secret")).toEqual([secretText]);
    expect(JSON.stringify(record)).not.toContain(forgedSecret);
    expect(JSON.stringify(record)).not.toContain("198.51.100.66");
  });

  it("sends the secret as exactly the text resolveClientAddress accepts", async () => {
    const record = await echoed(await proxyFor()(new Request(`${APP}/auth/echo`), undefined));
    const received = new Headers(record.rawHeaders);
    const key = await deriveClientAddressKey(randomBytes(32));
    const result = await resolveClientAddress({ headers: received }, { key, proxySecret: secrets.proxySecret(), devMode: false });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.mode).toBe("proxy");
    // And a different secret is refused, so the accepted text is this secret's and no other.
    const other = await resolveClientAddress({ headers: received }, { key, proxySecret: randomBytes(32), devMode: false });
    expect(other.ok).toBe(false);
  });

  it("sends the client address exactly as clientAddress returned it", async () => {
    for (const address of ["2001:DB8::1", "::ffff:203.0.113.9", "192.0.2.1"]) {
      const record = await echoed(await proxyFor(() => address)(new Request(`${APP}/auth/echo`), undefined));
      expect(headerValues(record, "x-evo-client-ip")).toEqual([address]);
    }
  });
});

describe("clientAddress", () => {
  it("receives the request and the mounted function's second argument, by identity", async () => {
    const context = { peer: "192.0.2.10" };
    const request = new Request(`${APP}/auth/echo`);
    let seen: [Request, unknown] | undefined;
    const proxy = createAuthProxy<typeof context>(
      config,
      {
        target: echo.origin,
        clientAddress: (req, ctx) => {
          seen = [req, ctx];
          return ctx.peer;
        },
      },
      secrets,
      { logger },
    );
    const record = await echoed(await proxy(request, context));
    expect(seen?.[0]).toBe(request);
    expect(seen?.[1]).toBe(context);
    expect(headerValues(record, "x-evo-client-ip")).toEqual(["192.0.2.10"]);
  });

  it("may return a promise of the address", async () => {
    const record = await echoed(await proxyFor(async () => CLIENT)(new Request(`${APP}/auth/echo`), undefined));
    expect(headerValues(record, "x-evo-client-ip")).toEqual([CLIENT]);
  });

  const refused: [string, ClientAddress<unknown>][] = [
    ["an X-Forwarded-For style list", () => `203.0.113.1, 198.51.100.2`],
    ["an empty string", () => ""],
    ["a hostname", () => "client.example.com"],
    ["a literal with a space before it", () => ` ${CLIENT}`],
    ["a literal with a space after it", () => `${CLIENT} `],
    ["a bracketed IPv6 literal", () => "[2001:db8::1]"],
    ["a literal with a port", () => `${CLIENT}:443`],
    ["a number", () => 3405803783 as unknown as string],
    ["undefined", () => undefined as unknown as string],
    ["an object that prints as a literal", () => ({ toString: () => CLIENT }) as unknown as string],
    ["a throw", () => {
      throw new Error(MARKER);
    }],
    ["a rejected promise", () => Promise.reject(new Error(MARKER))],
    ["a promise of a list", async () => `${CLIENT},${CLIENT}`],
  ];
  for (const [what, clientAddress] of refused) {
    it(`refuses ${what} with proxy_refused and no upstream call`, async () => {
      const before = echo.received.length;
      lines.length = 0;
      const response = await proxyFor(clientAddress)(
        new Request(`${APP}/auth/echo`, { headers: { "X-Forwarded-For": MARKER, Cookie: `__Host-evo_session=${MARKER}` } }),
        undefined,
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "proxy_refused" });
      expect(echo.received.length).toBe(before);
      expect(lines).toEqual(["proxy.client_address_refused proxy_refused"]);
    });
  }
});

describe("hop-by-hop headers", () => {
  it("does not forward the client's hop-by-hop headers", async () => {
    const record = await echoed(
      await proxyFor()(
        new Request(`${APP}/auth/echo`, {
          headers: {
            Connection: `close, X-${MARKER}`,
            [`X-${MARKER}`]: MARKER,
            "Keep-Alive": `timeout=${MARKER}`,
            TE: "trailers",
            Trailer: "X-Trailer",
            Upgrade: "websocket",
            "Proxy-Authorization": `Basic ${MARKER}`,
            "Proxy-Connection": "keep-alive",
          },
        }),
        undefined,
      ),
    );
    const names = record.rawHeaders.map(([n]) => n);
    for (const name of ["keep-alive", "te", "trailer", "upgrade", "proxy-authorization", "proxy-connection", `x-${MARKER.toLowerCase()}`]) {
      expect(names).not.toContain(name);
    }
    // The runtime manages the upstream connection itself; the client's Connection value is not passed on.
    expect(headerValues(record, "connection")).toEqual(["keep-alive"]);
    expect(JSON.stringify(record)).not.toContain(MARKER);
  });

  it("does not relay the upstream's hop-by-hop headers or a header its Connection names", async () => {
    const response = await proxyFor()(new Request(`${APP}/auth/hop`), undefined);
    expect(response.status).toBe(200);
    for (const name of ["connection", "keep-alive", "proxy-authenticate", "x-connection-named", "transfer-encoding"]) {
      expect(response.headers.has(name)).toBe(false);
    }
    expect(response.headers.get("x-kept")).toBe("kept");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("hop");
  });
});

describe("bodies", () => {
  it("streams a 3 MB POST intact: the upstream has the first bytes before the client has sent the rest", async () => {
    const upstream = await startEchoServer();
    try {
      const chunk = randomBytes(64 * 1024);
      const total = 3 * 1024 * 1024;
      const expected = new Uint8Array(total);
      for (let offset = 0; offset < total; offset += chunk.length) expected.set(chunk, offset);
      let sent = 0;
      let waited = false;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (sent === chunk.length && !waited) {
            // Holds the rest until the upstream has received the first bytes; a proxy that buffered the whole
            // body before calling upstream would wait here for ever and the test would time out.
            waited = true;
            await upstream.firstBodyByte();
          }
          if (sent >= total) {
            controller.close();
            return;
          }
          controller.enqueue(chunk);
          sent += chunk.length;
        },
      });
      const proxy = createAuthProxy(config, { target: upstream.origin, clientAddress: () => CLIENT }, secrets, { logger });
      const response = await proxy(
        new Request(`${APP}/auth/upload`, { method: "POST", body, duplex: "half", headers: { "Content-Type": "application/octet-stream" } } as RequestInit),
        undefined,
      );
      const record = await echoed(response);
      expect(waited).toBe(true);
      expect(record.method).toBe("POST");
      expect(record.bodyLength).toBe(total);
      const digest = Buffer.from(await crypto.subtle.digest("SHA-256", expected)).toString("hex");
      expect(record.bodySha256).toBe(digest);
    } finally {
      await upstream.close();
    }
  }, 30_000);

  it("streams the response: the caller has the first bytes while the upstream is still sending", async () => {
    const upstream = await startEchoServer();
    try {
      const proxy = createAuthProxy(config, { target: upstream.origin, clientAddress: () => CLIENT }, secrets, { logger });
      const response = await proxy(new Request(`${APP}/auth/stream-down`), undefined);
      const reader = response.body!.getReader();
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value)).toBe("first-");
      upstream.releaseDownstream();
      let rest = "";
      for (let part = await reader.read(); !part.done; part = await reader.read()) rest += new TextDecoder().decode(part.value);
      expect(rest).toBe("last");
    } finally {
      await upstream.close();
    }
  });

  it("sends no body with GET or HEAD", async () => {
    const get = await echoed(await proxyFor()(new Request(`${APP}/auth/echo`), undefined));
    expect(get.bodyLength).toBe(0);
    const head = await proxyFor()(new Request(`${APP}/auth/plain`, { method: "HEAD" }), undefined);
    expect(head.status).toBe(200);
    expect(head.body).toBe(null);
    expect(echo.received.at(-1)?.method).toBe("HEAD");
  });

  it("relays a 204 with no body", async () => {
    const response = await proxyFor()(new Request(`${APP}/auth/no-content`, { method: "POST", body: "x" }), undefined);
    expect(response.status).toBe(204);
    expect(response.body).toBe(null);
    expect(response.headers.get("x-kept")).toBe("kept");
  });

  it("reads a gzip-encoded upstream body as plain text", async () => {
    const response = await proxyFor()(new Request(`${APP}/auth/gzip`), undefined);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(JSON_BODY);
  });
});

describe("cookies coming back", () => {
  it("relays three evo Set-Cookie values separately and untouched, and no other", async () => {
    const response = await proxyFor()(new Request(`${APP}/auth/cookies`), undefined);
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([...EVO_SET_COOKIES]);
    for (const other of OTHER_SET_COOKIES) expect(response.headers.getSetCookie()).not.toContain(other);
  });

  it("keeps them separate over real HTTP too, as a browser receives them", async () => {
    const front = await serveOverHttp((request) => proxyFor()(request, undefined));
    try {
      const response = await fetch(`${front.origin}/auth/cookies`);
      expect(response.headers.getSetCookie()).toEqual([...EVO_SET_COOKIES]);
      await response.text();
    } finally {
      await front.close();
    }
  });
});

describe("redirects", () => {
  it("passes a 302 through with its Location unchanged", async () => {
    const response = await proxyFor()(new Request(`${APP}/auth/redirect302`), undefined);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://provider.example/authorize?client_id=abc&state=x%2Fy&redirect_uri=https%3A%2F%2Fapp.example.com%2Fauth%2Fcallback",
    );
    expect(echo.received.filter((r) => r.url.startsWith("/authorize")).length).toBe(0);
  });

  it("passes a 307 after a POST through with its Location and body unchanged", async () => {
    const response = await proxyFor()(new Request(`${APP}/auth/redirect307`, { method: "POST", body: "payload" }), undefined);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/auth/elsewhere?keep=1&n=%E2%9C%93");
    expect(await response.text()).toBe("moved");
    expect(echo.received.some((r) => r.url.startsWith("/auth/elsewhere"))).toBe(false);
  });
});

describe("upstream failures", () => {
  it("answers unavailable when the upstream cannot be reached, logging the event name only", async () => {
    lines.length = 0;
    const proxy = proxyFor(() => CLIENT, await closedOrigin());
    const response = await proxy(new Request(`${APP}/auth/echo`, { headers: { Cookie: `__Secure-evo_refresh=${MARKER}`, Authorization: `Bearer ${MARKER}` } }), undefined);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
    expect(lines).toEqual(["proxy.upstream_unavailable unavailable"]);
  });

  it("answers unavailable when the upstream resets the connection", async () => {
    lines.length = 0;
    const response = await proxyFor()(new Request(`${APP}/auth/reset`, { headers: { Cookie: `__Host-evo_session=${MARKER}` } }), undefined);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
    expect(lines).toEqual(["proxy.upstream_unavailable unavailable"]);
  });

  it("stops when the caller's request is aborted, and logs that instead", async () => {
    lines.length = 0;
    const controller = new AbortController();
    controller.abort();
    const before = echo.received.length;
    const response = await proxyFor()(new Request(`${APP}/auth/echo`, { signal: controller.signal }), undefined);
    expect(response.status).toBe(503);
    expect(echo.received.length).toBe(before);
    expect(lines).toEqual(["proxy.request_aborted unavailable"]);
  });
});

describe("logging", () => {
  it("logs nothing for requests that are relayed", async () => {
    lines.length = 0;
    const proxy = proxyFor();
    const headers = {
      Cookie: `__Host-evo_session=${MARKER}; __Secure-evo_refresh=${MARKER}; app=${MARKER}`,
      Authorization: `Bearer ${MARKER}`,
      "X-Forwarded-For": MARKER,
      "User-Agent": MARKER,
    };
    await (await proxy(new Request(`${APP}/auth/echo`, { headers }), undefined)).text();
    await (await proxy(new Request(`${APP}/auth/cookies`, { headers }), undefined)).text();
    await (await proxy(new Request(`${APP}/auth/..%2f${MARKER}`, { headers }), undefined)).text();
    expect(lines).toEqual([]);
  });

  it("logs through the console by default, with the event name and code only", async () => {
    lines.length = 0;
    const proxy = createAuthProxy(config, { target: echo.origin, clientAddress: () => MARKER }, secrets);
    const response = await proxy(new Request(`${APP}/auth/echo`, { headers: { Cookie: `__Host-evo_session=${MARKER}` } }), undefined);
    expect(response.status).toBe(403);
    expect(lines).toEqual(["[evo-auth] proxy.client_address_refused proxy_refused"]);
  });

  it("keeps answering when the given logger throws", async () => {
    const proxy = createAuthProxy(config, { target: echo.origin, clientAddress: () => "" }, secrets, {
      logger: () => {
        throw new Error("sink down");
      },
    });
    const response = await proxy(new Request(`${APP}/auth/echo`), undefined);
    expect(response.status).toBe(403);
  });
});

describe("the config must be the object validateConfig returned", () => {
  const options: AuthProxyOptions = { target: "https://auth.example.com", clientAddress: () => CLIENT };
  const valid = (): AuthConfig => validateConfig({ publicUrl: `${APP}/auth`, providers: [] });
  const refused: [string, () => unknown][] = [
    ["a hand-built config whose cookies.devMode is the string \"false\"", () => ({ ...JSON.parse(JSON.stringify(valid())), cookies: { prefix: "evo", devMode: "false" } })],
    ["a spread copy", () => ({ ...valid() })],
    ["a JSON copy", () => JSON.parse(JSON.stringify(valid()))],
    ["a frozen copy", () => Object.freeze({ ...valid() })],
    ["an object with a validated config as its prototype", () => Object.create(valid())],
    ["undefined", () => undefined],
  ];
  for (const [what, make] of refused) {
    it(`refuses ${what} at the call with the one generic error`, () => {
      expect(() => createAuthProxy(make() as AuthConfig, options, secrets, { logger })).toThrow(new TypeError(CONFIG_REFUSED));
    });
  }

  it("refuses a Proxy around a validated config without reading any member of it", () => {
    const touched: string[] = [];
    const proxy = new Proxy(valid(), {
      get: (target, key) => {
        touched.push(String(key));
        return Reflect.get(target, key);
      },
      has: (target, key) => {
        touched.push(String(key));
        return Reflect.has(target, key);
      },
      getPrototypeOf: (target) => {
        touched.push("getPrototypeOf");
        return Reflect.getPrototypeOf(target);
      },
    });
    expect(() => createAuthProxy(proxy, options, secrets, { logger })).toThrow(new TypeError(CONFIG_REFUSED));
    expect(touched).toEqual([]);
  });

  it("accepts the config validateConfig returned", () => {
    expect(typeof createAuthProxy(valid(), options, secrets, { logger })).toBe("function");
  });
});

describe("start-up checks", () => {
  const goodOptions: AuthProxyOptions = { target: "https://auth.example.com", clientAddress: () => CLIENT };
  const handBuilt = { ...config } as AuthConfig;
  const notSecrets = { proxySecret: () => secretBytes } as unknown as ProxySecrets;

  it("checks the config first", () => {
    expect(() => createAuthProxy(handBuilt, { target: "bad" } as unknown as AuthProxyOptions, notSecrets, null as never)).toThrow(
      new TypeError(CONFIG_REFUSED),
    );
  });

  it("checks the secrets second, naming EVO_AUTH_PROXY_SECRET", () => {
    for (const bad of [undefined, null, notSecrets, { ...secrets }, "secret"]) {
      expect(() => createAuthProxy(config, { target: "bad" } as unknown as AuthProxyOptions, bad as ProxySecrets)).toThrow(/EVO_AUTH_PROXY_SECRET/);
    }
  });

  it("checks clientAddress third, as a type error", () => {
    expect(() => createAuthProxy(config, { target: "bad" } as unknown as AuthProxyOptions, secrets)).toThrow(TypeError);
    expect(() => createAuthProxy(config, { target: "bad" } as unknown as AuthProxyOptions, secrets)).toThrow(/clientAddress/);
  });

  it("checks target last", () => {
    expect(() => createAuthProxy(config, { target: "bad", clientAddress: () => CLIENT }, secrets)).toThrow(/options\.target/);
  });

  it("reads each option once", () => {
    const reads: string[] = [];
    const options = {
      get target() {
        reads.push("target");
        return reads.length > 2 ? "http://evil.example" : "https://auth.example.com";
      },
      get clientAddress() {
        reads.push("clientAddress");
        return () => CLIENT;
      },
    };
    createAuthProxy(config, options, secrets, { logger });
    expect(reads.sort()).toEqual(["clientAddress", "target"]);
  });

  it("refuses an options value that is not an object, and a logger that is not a function", () => {
    expect(() => createAuthProxy(config, null as unknown as AuthProxyOptions, secrets)).toThrow(TypeError);
    expect(() => createAuthProxy(config, goodOptions, secrets, { logger: "console" as never })).toThrow(/logger/);
    expect(() => createAuthProxy(config, goodOptions, secrets, 5 as never)).toThrow(TypeError);
  });
});
