// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0045 TST-0028
// TST-0028: each mode takes the address only from its trusted source, and only a keyed HMAC of it comes back. Proxy
// mode refuses every request without the right secret and a valid literal, with one proxy_refused, before any other
// work; connection-address mode reads no header; Convex development metadata needs cookies.devMode; addresses in one
// /64 share a hash, which is the rate limiter's bucket key; no raw address or secret reaches a result, error or log.
// The master and proxy secrets are generated here; no real secret is used.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ClientAddressResult,
  type ConnectionAddress,
  type RequestHeaders,
  type ResolveClientAddressOptions,
  resolveClientAddress,
} from "../../src/address/index.js";
import { base64urlDecode, base64urlEncode, deriveClientAddressKey, hmacSha256, importHmacKey, randomBytes } from "../../src/crypto/index.js";
import { HKDF_LABELS, hkdf } from "../../src/crypto/keys.js";
import { AuthError, renderAuthError } from "../../src/errors/index.js";

const masterText = base64urlEncode(randomBytes(32));
const masterBytes = base64urlDecode(masterText)!;
const key = await deriveClientAddressKey(masterBytes);
const otherKey = await deriveClientAddressKey(randomBytes(32));

const proxySecret = randomBytes(32);
const secretText = base64urlEncode(proxySecret);

const HASH = /^[A-Za-z0-9_-]{43}$/;

/** The hash expected for the canonical HMAC input bytes, computed here without the module. */
async function expected(input: number[], withKey: CryptoKey = key): Promise<string> {
  return base64urlEncode(await hmacSha256(withKey, Uint8Array.from(input)));
}

/** A request whose Headers records every method call, with the header names lower-cased. */
function recorded(init: Record<string, string> | [string, string][] = {}): { request: RequestHeaders; calls: string[] } {
  const target = new Headers(init);
  const calls: string[] = [];
  const headers = new Proxy(target, {
    get(t, prop) {
      const value: unknown = Reflect.get(t, prop, t);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(`${String(prop)}(${args.map((a) => String(a).toLowerCase()).join(",")})`);
        return (value as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });
  return { request: { headers }, calls };
}

/** A request whose headers can hold values a real Headers refuses (non-Latin-1 text, any length). */
function raw(values: Record<string, unknown>): RequestHeaders {
  const map = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v]));
  return { headers: { get: (name: string) => (map.has(name.toLowerCase()) ? (map.get(name.toLowerCase()) as string) : null) } };
}

const proxyOptions = (extra: Partial<ResolveClientAddressOptions> = {}): ResolveClientAddressOptions => ({
  key,
  proxySecret,
  devMode: false,
  ...extra,
});

const connection = (address: string | null): ConnectionAddress => ({ source: "connection", address });
const convexDev = (address: string | null): ConnectionAddress => ({ source: "convex_dev_metadata", address });
const connectionOptions = (connectionAddress: ConnectionAddress | null | undefined, devMode = false): ResolveClientAddressOptions => ({
  key,
  proxySecret: null,
  connectionAddress,
  devMode,
});

// Every result and every value the module was given, for the leak search at the end.
const results: ClientAddressResult[] = [];
const consoleCalls: unknown[][] = [];

async function resolve(request: RequestHeaders, options: ResolveClientAddressOptions): Promise<ClientAddressResult> {
  const result = await resolveClientAddress(request, options);
  results.push(result);
  return result;
}

async function hashOf(request: RequestHeaders, options: ResolveClientAddressOptions, mode = "proxy"): Promise<string> {
  const result = await resolve(request, options);
  if (!result.ok) throw new Error(`expected an address hash, got ${result.error.code}`);
  expect(result.mode).toBe(mode);
  expect(result.addressHash).toMatch(HASH);
  return result.addressHash;
}

const viaProxy = (address: string, extra: Record<string, string> = {}) =>
  hashOf(raw({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": address, ...extra }), proxyOptions());

/** The error's stack from its first line through the resolveClientAddress frame: the part the library writes. */
function libraryStack(error: AuthError): string {
  const lines = (error.stack ?? "").split("\n");
  const at = lines.findIndex((line) => /\bat (async )?resolveClientAddress\b/.test(line));
  expect(at).toBeGreaterThan(0);
  return lines.slice(0, at + 1).join("\n");
}

const proxyRefusals: AuthError[] = [];

let sign: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  sign = vi.spyOn(crypto.subtle, "sign");
  for (const method of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      consoleCalls.push([method, ...args]);
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Expects proxy_refused with no HMAC, and keeps the error for the sameness check. */
async function expectProxyRefused(request: RequestHeaders, options: ResolveClientAddressOptions = proxyOptions()): Promise<void> {
  sign.mockClear();
  const result = await resolve(request, options);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error).toBeInstanceOf(AuthError);
  expect(result.error.code).toBe("proxy_refused");
  expect(sign).not.toHaveBeenCalled();
  proxyRefusals.push(result.error);
}

describe("proxy mode: the secret is checked first", () => {
  const SECRET_ONLY = ["get(x-evo-proxy-secret)"];

  it("refuses a request with no secret header before reading anything else", async () => {
    const { request, calls } = recorded({ "X-Evo-Client-IP": "1.2.3.4", "X-Forwarded-For": "5.6.7.8" });
    await expectProxyRefused(request);
    expect(calls).toEqual(SECRET_ONLY);
  });

  it("refuses a wrong secret before reading anything else", async () => {
    const { request, calls } = recorded({ "X-Evo-Proxy-Secret": base64urlEncode(randomBytes(32)), "X-Evo-Client-IP": "1.2.3.4" });
    await expectProxyRefused(request);
    expect(calls).toEqual(SECRET_ONLY);
  });

  it("refuses an empty secret header", async () => {
    const { request, calls } = recorded({ "X-Evo-Proxy-Secret": "", "X-Evo-Client-IP": "1.2.3.4" });
    await expectProxyRefused(request);
    expect(calls).toEqual(SECRET_ONLY);
  });

  it("refuses two secret values joined by the runtime, even both right", async () => {
    const { request, calls } = recorded([
      ["X-Evo-Proxy-Secret", secretText],
      ["X-Evo-Proxy-Secret", secretText],
      ["X-Evo-Client-IP", "1.2.3.4"],
    ]);
    await expectProxyRefused(request);
    expect(calls).toEqual(SECRET_ONLY);
  });

  it("refuses the secret in any encoding but canonical base64url, without decoding or trimming it", async () => {
    const standard = btoa(String.fromCharCode(...proxySecret));
    const variants = [
      `${secretText}=`,
      standard,
      standard.replace(/=+$/, ""),
      ` ${secretText}`,
      `${secretText}\n`,
      secretText.slice(0, -1),
      `${secretText}A`,
      secretText.toLowerCase() === secretText ? secretText.toUpperCase() : secretText.toLowerCase(),
      Array.from(proxySecret, (b) => b.toString(16).padStart(2, "0")).join(""),
      String.fromCharCode(...proxySecret),
    ].filter((variant) => variant !== secretText);
    expect(variants.length).toBeGreaterThan(7);
    for (const variant of variants) await expectProxyRefused(raw({ "X-Evo-Proxy-Secret": variant, "X-Evo-Client-IP": "1.2.3.4" }));
  });

  it("refuses the master secret or the proxy secret's text bytes sent as the header", async () => {
    await expectProxyRefused(raw({ "X-Evo-Proxy-Secret": masterText, "X-Evo-Client-IP": "1.2.3.4" }));
    await expectProxyRefused(raw({ "X-Evo-Proxy-Secret": base64urlEncode(new TextEncoder().encode(secretText)), "X-Evo-Client-IP": "1.2.3.4" }));
  });

  it("refuses hostile secret values without throwing", async () => {
    for (const value of ["x".repeat(2_000_000), "é中😀", "\ud800", "\u0000\u0001\u007f", "__proto__", "constructor", 42, {}, undefined]) {
      await expectProxyRefused(raw({ "X-Evo-Proxy-Secret": value, "X-Evo-Client-IP": "1.2.3.4" }));
    }
  });
});

describe("proxy mode: the address comes only from X-Evo-Client-IP", () => {
  it("refuses the right secret with a missing client address, without any HMAC", async () => {
    const { request, calls } = recorded({ "X-Evo-Proxy-Secret": secretText, "X-Forwarded-For": "1.2.3.4", Forwarded: "for=1.2.3.4", "X-Real-IP": "1.2.3.4" });
    await expectProxyRefused(request);
    expect(calls).toEqual(["get(x-evo-proxy-secret)", "get(x-evo-client-ip)"]);
  });

  it.each([
    "",
    "1.2.3",
    "01.2.3.4",
    "0x1.2.3.4",
    "1.2.3.4.",
    "1::2::3",
    "1:2:3:4:5:6:7:8:9",
    "12345::1",
    "[::1]",
    "::1%eth0",
    "1.2.3.4:80",
    "1.2.3.4, 5.6.7.8",
    "2001:db8::/64",
    "unknown",
  ])("refuses the right secret with the malformed client address %j, without any HMAC", async (address) => {
    const { request } = recorded({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": address });
    await expectProxyRefused(request);
  });

  it("refuses the right secret with hostile client-address values without throwing", async () => {
    for (const value of ["1".repeat(1_000_000), "1.2.3.٤", "中", "\ud800", "1.2.3.4\u0000", "\u00001.2.3.4", "__proto__", "constructor", 16909060, ["1.2.3.4"]]) {
      await expectProxyRefused(raw({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": value }));
    }
  });

  it("hashes an IPv4 client address as HMAC of 0x04 and its four bytes", async () => {
    const { request, calls } = recorded({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": "203.0.113.7" });
    expect(await hashOf(request, proxyOptions())).toBe(await expected([0x04, 203, 0, 113, 7]));
    expect(calls).toEqual(["get(x-evo-proxy-secret)", "get(x-evo-client-ip)"]);
  });

  it("computes the HMAC exactly once for an accepted request, so the no-HMAC checks above can fail", async () => {
    const want = await expected([0x04, 203, 0, 113, 7]);
    sign.mockClear();
    const { request } = recorded({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": "203.0.113.7" });
    expect(await hashOf(request, proxyOptions())).toBe(want);
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it("hashes an IPv6 client address as HMAC of 0x06 and its first eight bytes", async () => {
    expect(await viaProxy("2001:db8:aaaa:bbbb:1:2:3:4")).toBe(await expected([0x06, 0x20, 0x01, 0x0d, 0xb8, 0xaa, 0xaa, 0xbb, 0xbb]));
  });

  it("hashes an IPv4-mapped client address as its IPv4 address", async () => {
    expect(await viaProxy("::ffff:203.0.113.7")).toBe(await viaProxy("203.0.113.7"));
  });

  it("ignores forged X-Forwarded-For, Forwarded and X-Real-IP", async () => {
    const forged = { "X-Forwarded-For": "198.51.100.1", Forwarded: "for=198.51.100.1", "X-Real-IP": "198.51.100.1" };
    const hash = await viaProxy("203.0.113.7", forged);
    expect(hash).toBe(await viaProxy("203.0.113.7"));
    expect(hash).not.toBe(await viaProxy("198.51.100.1"));
  });

  it("ignores a connection address handed in as well", async () => {
    const given = connection("198.51.100.1");
    const request = raw({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": "203.0.113.7" });
    expect(await hashOf(request, proxyOptions({ connectionAddress: given }))).toBe(await viaProxy("203.0.113.7"));
    await expectProxyRefused(raw({ "X-Evo-Proxy-Secret": secretText }), proxyOptions({ connectionAddress: given }));
    await expectProxyRefused(raw({ "X-Evo-Proxy-Secret": secretText }), proxyOptions({ connectionAddress: convexDev("198.51.100.1"), devMode: true }));
  });

  it("accepts a Web Request", async () => {
    const request = new Request("https://auth.example.com/auth/session", {
      headers: { "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": "203.0.113.7" },
    });
    expect(await hashOf(request, proxyOptions())).toBe(await viaProxy("203.0.113.7"));
  });

  it("gives every proxy refusal the same error, made in one place", async () => {
    expect(proxyRefusals.length).toBeGreaterThan(30);
    const first = proxyRefusals[0]!;
    const shape = (error: AuthError) => ({
      names: Object.getOwnPropertyNames(error).sort(),
      message: error.message,
      code: error.code,
      status: error.status,
      cause: (error as { cause?: unknown }).cause,
      retry: error.retryAfterSeconds,
      allow: error.allow,
      stack: libraryStack(error),
    });
    const render = async (error: AuthError) => {
      const response = renderAuthError(error, { navigation: false, publicUrl: "https://auth.example.com/auth", signInUrl: "/sign-in" });
      return { status: response.status, headers: [...response.headers], body: await response.text() };
    };
    for (const error of proxyRefusals) {
      expect(shape(error)).toEqual(shape(first));
      expect(await render(error)).toEqual(await render(first));
    }
    expect(first.message).toBe("proxy_refused");
    expect(first.status).toBe(403);
    expect("cause" in first).toBe(false);
  });
});

describe("connection-address mode", () => {
  const forged = {
    "X-Evo-Client-IP": "198.51.100.1",
    "X-Evo-Proxy-Secret": secretText,
    "X-Forwarded-For": "198.51.100.1",
    Forwarded: "for=198.51.100.1",
    "X-Real-IP": "198.51.100.1",
  };

  it("uses the connection address and reads no header at all", async () => {
    const { request, calls } = recorded(forged);
    const hash = await hashOf(request, connectionOptions(connection("203.0.113.7")), "connection_address");
    expect(hash).toBe(await expected([0x04, 203, 0, 113, 7]));
    expect(hash).not.toBe(await viaProxy("198.51.100.1"));
    expect(calls).toEqual([]);
  });

  it("normalises the connection address the same way", async () => {
    const at = (address: string) => hashOf(raw({}), connectionOptions(connection(address)), "connection_address");
    expect(await at("::ffff:203.0.113.7")).toBe(await viaProxy("203.0.113.7"));
    expect(await at("2001:db8:1:2::99")).toBe(await viaProxy("2001:db8:1:2:ffff::1"));
  });

  it.each([
    ["no connection address", undefined],
    ["a null connection address", null],
    ["a connection with no address", connection(null)],
    ["a malformed connection address", connection("1.2.3.4:5678")],
    ["a connection address with a zone id", connection("fe80::1%eth0")],
    ["a bracketed connection address", connection("[::1]")],
    ["Convex development metadata with devMode off", convexDev("203.0.113.7")],
  ] as const)("refuses %s with unavailable and reads no header", async (_label, given) => {
    const { request, calls } = recorded(forged);
    const result = await resolve(request, connectionOptions(given));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("unavailable");
      expect(result.error.message).toBe("unavailable");
    }
    expect(calls).toEqual([]);
    expect(sign).not.toHaveBeenCalled();
  });

  it("reads the connection address's source once, so a getter cannot pass the check as one source and act as another", async () => {
    let reads = 0;
    const shifting = {
      get source() {
        reads += 1;
        return reads === 1 ? "connection" : "convex_dev_metadata";
      },
      address: "203.0.113.7",
    } as unknown as ConnectionAddress;
    const hash = await hashOf(raw({}), connectionOptions(shifting, false), "connection_address");
    expect(hash).toBe(await expected([0x04, 203, 0, 113, 7]));
    expect(reads).toBe(1);
  });

  it("refuses a non-text connection address without throwing", async () => {
    for (const address of [16909060, ["203.0.113.7"], {}, "1".repeat(1_000_000), "__proto__"]) {
      const result = await resolve(raw({}), connectionOptions({ source: "connection", address } as unknown as ConnectionAddress));
      expect(result.ok ? "ok" : result.error.code).toBe("unavailable");
    }
  });
});

describe("Convex development metadata", () => {
  it("is used only with cookies.devMode on, and reported as its own mode", async () => {
    const { request, calls } = recorded({ "X-Evo-Client-IP": "198.51.100.1", "X-Forwarded-For": "198.51.100.1" });
    const hash = await hashOf(request, connectionOptions(convexDev("203.0.113.7"), true), "convex_dev_metadata");
    expect(hash).toBe(await viaProxy("203.0.113.7"));
    expect(calls).toEqual([]);
    const off = await resolve(request, connectionOptions(convexDev("203.0.113.7"), false));
    expect(off.ok ? "ok" : off.error.code).toBe("unavailable");
  });

  it("refuses a malformed metadata address even in development", async () => {
    const result = await resolve(raw({}), connectionOptions(convexDev("1.2.3.4, 5.6.7.8"), true));
    expect(result.ok ? "ok" : result.error.code).toBe("unavailable");
  });

  it("cannot be handed in as a bare string", async () => {
    await expect(resolveClientAddress(raw({}), connectionOptions("203.0.113.7" as unknown as ConnectionAddress, true))).rejects.toThrow(TypeError);
    await expect(resolveClientAddress(raw({}), connectionOptions({ source: "x-forwarded-for", address: "203.0.113.7" } as unknown as ConnectionAddress, true))).rejects.toThrow(TypeError);
  });
});

describe("normalisation and the keyed hash", () => {
  it("gives one value for every spelling of one address", async () => {
    const v6 = await Promise.all(["2001:db8::1", "2001:DB8:0:0:0:0:0:1", "2001:0db8:0000::0001", "2001:db8:0::1"].map((a) => viaProxy(a)));
    expect(new Set(v6).size).toBe(1);
    const mapped = await Promise.all(["1.2.3.4", "::ffff:1.2.3.4", "::FFFF:102:304", "0:0:0:0:0:ffff:0102:0304"].map((a) => viaProxy(a)));
    expect(new Set(mapped).size).toBe(1);
  });

  it("gives addresses in one /64 one value, the limiter's bucket key", async () => {
    const bucket = await Promise.all(["2001:db8:1:2::1", "2001:db8:1:2::2", "2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::"].map((a) => viaProxy(a)));
    expect(new Set(bucket).size).toBe(1);
  });

  it("gives neighbours in different /64s different values", async () => {
    const neighbours = await Promise.all(["2001:db8:1:1:ffff:ffff:ffff:ffff", "2001:db8:1:2::", "2001:db8:1:3::"].map((a) => viaProxy(a)));
    expect(new Set(neighbours).size).toBe(3);
  });

  it("gives different addresses different values, and IPv4 never the value of an IPv6 prefix", async () => {
    const values = await Promise.all(["1.2.3.4", "1.2.3.5", "102:304::", "::1.2.3.4", "0.0.0.0"].map((a) => viaProxy(a)));
    expect(new Set(values).size).toBe(values.length);
    // ::1.2.3.4 is IPv4-compatible, not mapped, so it is IPv6 and shares the all-zero /64 with ::.
    expect(await viaProxy("::")).toBe(await viaProxy("::1.2.3.4"));
  });

  it("gives different keys different values", async () => {
    const request = raw({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": "1.2.3.4" });
    expect(await hashOf(request, proxyOptions({ key: otherKey }))).not.toBe(await hashOf(request, proxyOptions()));
    expect(await hashOf(request, proxyOptions({ key: otherKey }))).toBe(await expected([0x04, 1, 2, 3, 4], otherKey));
  });

  it("uses the key derived from the decoded base64url master secret", async () => {
    // The client-address key is HKDF over the decoded bytes with the evo-auth/v1/client-address label.
    const fromDecoded = await importHmacKey(await hkdf(masterBytes, HKDF_LABELS.clientAddress));
    expect(await viaProxy("1.2.3.4")).toBe(await expected([0x04, 1, 2, 3, 4], fromDecoded));
    // A key made from the base64url text's own bytes gives another value.
    const fromText = await deriveClientAddressKey(new TextEncoder().encode(masterText));
    const request = raw({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": "1.2.3.4" });
    expect(await hashOf(request, proxyOptions({ key: fromText }))).not.toBe(await viaProxy("1.2.3.4"));
  });
});

describe("a wrong argument from the calling code throws a TypeError", () => {
  const request = raw({ "X-Evo-Proxy-Secret": secretText, "X-Evo-Client-IP": "1.2.3.4" });

  it.each([
    ["no key", { key: undefined }],
    ["an AES key", { key: "aes" }],
    ["an HMAC-SHA-384 key", { key: "sha384" }],
    ["an HMAC key that cannot sign", { key: "verify" }],
    ["a proxy secret as text", { proxySecret: secretText }],
    ["a proxy secret shorter than 32 bytes", { proxySecret: randomBytes(31) }],
    ["an empty proxy secret", { proxySecret: new Uint8Array(0) }],
    ["no devMode", { devMode: undefined }],
  ] as const)("%s", async (_label, change) => {
    const keys: Record<string, CryptoKey> = {
      aes: await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
      sha384: await crypto.subtle.importKey("raw", randomBytes(32), { name: "HMAC", hash: "SHA-384" }, false, ["sign"]),
      verify: await crypto.subtle.importKey("raw", randomBytes(32), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]),
    };
    const options = { ...proxyOptions(), ...change } as Record<string, unknown>;
    if (typeof change.key === "string") options.key = keys[change.key];
    await expect(resolveClientAddress(request, options as unknown as ResolveClientAddressOptions)).rejects.toThrow(TypeError);
  });

  it("a request without headers, or no options", async () => {
    await expect(resolveClientAddress({} as RequestHeaders, proxyOptions())).rejects.toThrow(TypeError);
    await expect(resolveClientAddress(null as unknown as RequestHeaders, proxyOptions())).rejects.toThrow(TypeError);
    await expect(resolveClientAddress(request, null as unknown as ResolveClientAddressOptions)).rejects.toThrow(TypeError);
  });
});

describe("nothing leaks", () => {
  it("imports no storage, log, secrets loader or environment", () => {
    const folder = new URL("../../src/address/", import.meta.url);
    const allowed = new Set(["../crypto/digest.js", "../crypto/encoding.js", "../crypto/keys.js", "../errors/index.js", "./literal.js"]);
    const files = readdirSync(folder).filter((name) => name.endsWith(".ts"));
    expect(files.sort()).toEqual(["index.ts", "literal.ts"]);
    for (const name of files) {
      const source = readFileSync(new URL(name, folder), "utf8");
      const imports = [...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gm)].map((m) => m[1]);
      for (const specifier of imports) expect(allowed.has(specifier!), `${name} imports ${specifier}`).toBe(true);
      expect(source).not.toMatch(/\bprocess\b|\bconsole\b|\bimport\(/);
    }
  });

  it("puts no raw or normalised address and no secret in any result, error or log line", () => {
    expect(results.length).toBeGreaterThan(60);
    expect(consoleCalls).toEqual([]);
    const haystack = JSON.stringify(
      results.map((result) =>
        result.ok ? result : { ...result, error: { ...result.error, message: result.error.message, stack: result.error.stack } },
      ),
    );
    const markers = [
      "203.0.113.7",
      "198.51.100.1",
      "2001:db8",
      "20010db8",
      "cb007107",
      "cb00:7107",
      "1.2.3.4",
      "01020304",
      secretText,
      masterText,
    ];
    for (const marker of markers) expect(haystack.includes(marker), marker).toBe(false);
    for (const result of results) {
      expect(Object.keys(result).sort()).toEqual(result.ok ? ["addressHash", "mode", "ok"] : ["error", "ok"]);
      expect(Object.isFrozen(result)).toBe(true);
    }
  });
});
