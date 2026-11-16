// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0010 REQ-0012 REQ-0068 REQ-0069 TST-0003
// TST-0003: verifyAccessToken returns the named failure for each bad token and accepts a good one, with the skew
// edges exact and no network call; an issued token carries exactly the fixed claim list, so no metadata appears, and
// the size limits hold for the records' cases and for the worst name and picture. Every key is generated here.

import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import { createCookies } from "../../src/cookies/index.js";
import { exportPrivateJwk, exportPublicJwk, importSigningKey, jwkThumbprint, signEs256 } from "../../src/crypto/ecdsa.js";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { hmacSha256, importHmacKey } from "../../src/crypto/digest.js";
import { newJti, newNonce, newSessionId, randomBytes } from "../../src/crypto/random.js";
import { loadSigningKey, publicSetOf } from "../../src/keys/index.js";
import { fromEnv, type SigningKeyEntry } from "../../src/secrets/index.js";
import { type AccessTokenInput, createAccessTokenSigner } from "../../src/tokens/sign.js";
import { TOKEN_CLAIMS } from "../../src/tokens/claims.js";
import { CLAIM_NAMES, MAX_TOKEN_LENGTH, createAccessTokenVerifier } from "../../src/tokens/index.js";
import { createAccessTokenVerifier as createVerifierBeforeVat } from "./fixtures/verify-before-vat.js";

// The claims of a token for a session never verified: every name but vat (ARC-0121).
const WITHOUT_VAT = CLAIM_NAMES.filter((name) => name !== "vat");

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] });
const ISSUER = "https://app.example.com/auth";
const AUDIENCE = "https://app.example.com";
const SKEW = 5;

// A reading with milliseconds, so the round-down to whole seconds is exercised.
const NOW_MS = 1_800_000_000_789;
const NOW = Math.floor(NOW_MS / 1000);
const DAY_MS = 86_400_000;

interface Pair {
  privateJwk: Record<string, string>;
  publicJwk: Record<string, string>;
  kid: string;
  key: CryptoKey;
}

async function newPair(): Promise<Pair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = { ...(await exportPrivateJwk(pair.privateKey)) };
  const publicJwk = { ...(await exportPublicJwk(pair.publicKey)) };
  return { privateJwk, publicJwk, kid: await jwkThumbprint(publicJwk), key: await importSigningKey(privateJwk) };
}

let a: Pair;
let stranger: Pair;
let signingKey: SigningKeyEntry;
let verify: (token: unknown) => ReturnType<ReturnType<typeof createAccessTokenVerifier>["verifyAccessToken"]>;
const signer = createAccessTokenSigner(config);
const fetchSpy = vi.fn(() => {
  throw new Error("a network call was made");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  [a, stranger] = await Promise.all([newPair(), newPair()]);
  const secrets = fromEnv(
    {
      EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)),
      EVO_AUTH_SIGNING_KEY: JSON.stringify(a.privateJwk),
      EVO_AUTH_PUBLIC_KEYS: JSON.stringify([a.publicJwk]),
    },
    "auth",
  );
  signingKey = await loadSigningKey(secrets);
  const verifier = createAccessTokenVerifier(config, publicSetOf(secrets), { clock: () => NOW_MS });
  verify = (token) => verifier.verifyAccessToken(token);
});

afterAll(() => {
  // No verification in this file made a network call (REQ-0012).
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function input(extra: Partial<AccessTokenInput> = {}): AccessTokenInput {
  return {
    userId: "user_0123456789",
    sessionId: newSessionId(),
    displayName: "Ada Lovelace",
    avatarUrl: "https://avatars.example.com/u/1?v=4",
    expiresAt: NOW_MS + 30 * DAY_MS,
    jti: newJti(),
    issuedAtMs: NOW_MS,
    ...extra,
  };
}

function claims(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: "user_0123456789",
    sid: newSessionId(),
    iat: NOW,
    nbf: NOW,
    exp: NOW + 300,
    jti: newJti(),
    v: 1,
    name: "Ada Lovelace",
    picture: "https://avatars.example.com/u/1",
    ...extra,
  };
}

/** A part from an object (as JSON) or from raw JSON text. */
function part(value: unknown): string {
  return base64urlEncode(utf8(typeof value === "string" ? value : JSON.stringify(value)));
}

type Signature = (signingInput: string) => Promise<Uint8Array> | Uint8Array;

/** A compact token from any header and payload, signed by key A over the signing input unless told otherwise. */
async function forge(header: unknown, payload: unknown, signature?: Signature): Promise<string> {
  const signingInput = `${part(header)}.${part(payload)}`;
  const sig = signature === undefined ? await signEs256(a.key, signingInput) : await signature(signingInput);
  return `${signingInput}.${base64urlEncode(sig)}`;
}

const goodHeader = (): Record<string, unknown> => ({ alg: "ES256", typ: "JWT", kid: a.kid });

/** A raw 64-byte R || S signature written as ASN.1 DER, the form some libraries produce. */
function toDer(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array): number[] => {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    const value = Array.from(bytes.subarray(i));
    if ((value[0] as number) & 0x80) value.unshift(0);
    return [0x02, value.length, ...value];
  };
  const r = integer(raw.slice(0, 32));
  const s = integer(raw.slice(32));
  return Uint8Array.from([0x30, r.length + s.length, ...r, ...s]);
}

function decodePart(token: string, index: number): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(token.split(".")[index]) as Uint8Array));
}

async function expectFailure(token: unknown, failure: string): Promise<void> {
  const result = await verify(token);
  expect(result).toEqual({ ok: false, failure });
  // A failure carries its code alone: no token text, claim or key.
  expect(Object.keys(result)).toEqual(["ok", "failure"]);
}

describe("TST-0003: the table of bad tokens", () => {
  it("accepts a good token and returns its claims", async () => {
    const body = claims();
    const result = await verify(await forge(goodHeader(), body));
    expect(result).toEqual({ ok: true, claims: body });
  });

  it("refuses alg none, with or without a signature", async () => {
    await expectFailure(await forge({ alg: "none", typ: "JWT", kid: a.kid }, claims(), () => new Uint8Array(0)), "unsupported_alg");
    await expectFailure(await forge({ alg: "none", typ: "JWT", kid: a.kid }, claims()), "unsupported_alg");
  });

  it("refuses alg HS256 signed with the public key's bytes", async () => {
    const hmac = async (signingInput: string) => hmacSha256(await importHmacKey(utf8(JSON.stringify(a.publicJwk))), signingInput);
    await expectFailure(await forge({ alg: "HS256", typ: "JWT", kid: a.kid }, claims(), hmac), "unsupported_alg");
    const rawPoint = async (signingInput: string) => {
      const point = new Uint8Array([4, ...(base64urlDecode(a.publicJwk.x) as Uint8Array), ...(base64urlDecode(a.publicJwk.y) as Uint8Array)]);
      return hmacSha256(await importHmacKey(point), signingInput);
    };
    await expectFailure(await forge({ alg: "HS256", typ: "JWT", kid: a.kid }, claims(), rawPoint), "unsupported_alg");
  });

  it("refuses every other alg and a missing or non-string alg", async () => {
    for (const alg of ["RS256", "ES384", "es256", "ES256 ", "EdDSA", null, 1, ["ES256"]]) {
      await expectFailure(await forge({ alg, typ: "JWT", kid: a.kid }, claims()), "unsupported_alg");
    }
    await expectFailure(await forge({ typ: "JWT", kid: a.kid }, claims()), "unsupported_alg");
  });

  it("ignores a jwk or jku header: the key comes only from the configured set", async () => {
    const strangerSigns = (signingInput: string) => signEs256(stranger.key, signingInput);
    // The attacker's own key, embedded and named by its kid: not in the set.
    await expectFailure(
      await forge({ alg: "ES256", typ: "JWT", kid: stranger.kid, jwk: stranger.publicJwk }, claims(), strangerSigns),
      "unknown_kid",
    );
    // The configured kid with the attacker's key embedded and signing: the configured key is used.
    await expectFailure(
      await forge({ alg: "ES256", typ: "JWT", kid: a.kid, jwk: stranger.publicJwk }, claims(), strangerSigns),
      "bad_signature",
    );
    await expectFailure(
      await forge({ alg: "ES256", typ: "JWT", kid: stranger.kid, jku: "https://attacker.example/jwks.json" }, claims(), strangerSigns),
      "unknown_kid",
    );
    await expectFailure(
      await forge({ alg: "ES256", typ: "JWT", kid: a.kid, jku: "https://attacker.example/jwks.json" }, claims(), strangerSigns),
      "bad_signature",
    );
    // A genuine token that also carries those members still verifies: they are ignored, not trusted or refused.
    const body = claims();
    const ok = await verify(await forge({ ...goodHeader(), jwk: stranger.publicJwk, jku: "https://attacker.example/jwks.json", x5u: "https://attacker.example/c" }, body));
    expect(ok).toEqual({ ok: true, claims: body });
  });

  it("refuses an unknown, missing or non-string kid", async () => {
    await expectFailure(await forge({ alg: "ES256", typ: "JWT", kid: stranger.kid }, claims(), (s) => signEs256(stranger.key, s)), "unknown_kid");
    for (const kid of [undefined, null, 7, [a.kid], { kid: a.kid }, "", "__proto__", "constructor", "toString", a.kid.slice(1)]) {
      await expectFailure(await forge({ alg: "ES256", typ: "JWT", kid }, claims()), "unknown_kid");
    }
  });

  it("refuses a flipped signature bit", async () => {
    const token = await forge(goodHeader(), claims());
    const [h, p, s] = token.split(".") as [string, string, string];
    for (const bit of [0, 7, 255, 511]) {
      const sig = base64urlDecode(s) as Uint8Array;
      sig[bit >> 3] = (sig[bit >> 3] as number) ^ (1 << (bit & 7));
      await expectFailure(`${h}.${p}.${base64urlEncode(sig)}`, "bad_signature");
    }
  });

  it("refuses a signature of the wrong length: DER instead of 64 raw bytes, and 63 or 65 bytes", async () => {
    await expectFailure(await forge(goodHeader(), claims(), async (s) => toDer(await signEs256(a.key, s))), "bad_signature");
    await expectFailure(await forge(goodHeader(), claims(), async (s) => (await signEs256(a.key, s)).slice(0, 63)), "bad_signature");
    await expectFailure(await forge(goodHeader(), claims(), async (s) => new Uint8Array([...(await signEs256(a.key, s)), 0])), "bad_signature");
    await expectFailure(await forge(goodHeader(), claims(), () => new Uint8Array(0)), "bad_signature");
  });

  it("refuses a payload changed after signing", async () => {
    const token = await forge(goodHeader(), claims());
    const [h, , s] = token.split(".");
    await expectFailure(`${h}.${part(claims({ sub: "someone_else" }))}.${s}`, "bad_signature");
  });

  it("refuses a wrong iss, compared exactly", async () => {
    for (const iss of ["https://evil.example/auth", `${ISSUER}/`, "https://APP.example.com/auth", "https://app.example.com"]) {
      await expectFailure(await forge(goodHeader(), claims({ iss })), "wrong_iss");
    }
  });

  it("refuses a wrong aud and an array aud", async () => {
    await expectFailure(await forge(goodHeader(), claims({ aud: "https://other.example.com" })), "wrong_aud");
    await expectFailure(await forge(goodHeader(), claims({ aud: `${AUDIENCE}/` })), "wrong_aud");
    await expectFailure(await forge(goodHeader(), claims({ aud: [AUDIENCE] })), "wrong_aud");
    await expectFailure(await forge(goodHeader(), claims({ aud: [] })), "wrong_aud");
  });

  it("refuses a v other than 1", async () => {
    for (const v of [2, 0, "1", 1.5, null, true]) {
      await expectFailure(await forge(goodHeader(), claims({ v })), "bad_version");
    }
  });

  it("refuses malformed compact forms before anything else", async () => {
    const good = await forge(goodHeader(), claims());
    const [h, p, s] = good.split(".") as [string, string, string];
    const cases: unknown[] = [
      `${h}.${p}`,
      `${h}.${p}.${s}.${s}`,
      `${h}..${s}`,
      `.${p}.${s}`,
      "..",
      "",
      `${h}=.${p}.${s}`,
      `${h}.${p.replace(/^./, "+")}.${s}`,
      `${h}.${p}.${s}=`,
      `${h}.${p}.${s.slice(0, -1)}!`,
      ` ${good}`,
      `${good}\n`,
      `${h.slice(0, -1)}.${p}.${s}`,
      `${part([])}.${p}.${s}`,
      `${part("null")}.${p}.${s}`,
      `${part('"ES256"')}.${p}.${s}`,
      `${h}.${part("[1,2]")}.${s}`,
      `${h}.${part("{bad json")}.${s}`,
      `${base64urlEncode(Uint8Array.of(0x7b, 0xff, 0x7d))}.${p}.${s}`,
      `${base64urlEncode(Uint8Array.of(0xef, 0xbb, 0xbf, ...utf8(JSON.stringify(goodHeader()))))}.${p}.${s}`,
    ];
    for (const token of cases) await expectFailure(token, "malformed");
  });

  it("returns malformed for values that are not tokens and never throws", async () => {
    for (const value of [undefined, null, 0, 1n, true, {}, [], ["a.b.c"], new String("a.b.c"), Symbol("t"), () => "a.b.c"]) {
      await expectFailure(value, "malformed");
    }
  });

  it("refuses a token longer than any this service issues before decoding it", async () => {
    const good = await forge(goodHeader(), claims());
    await expectFailure(good + "A".repeat(MAX_TOKEN_LENGTH - good.length + 1), "malformed");
    const huge = "a".repeat(20_000_000);
    const started = performance.now();
    await expectFailure(huge, "malformed");
    expect(performance.now() - started).toBeLessThan(50);
  });

  it("returns malformed for a validly signed token whose claims are missing or of the wrong type", async () => {
    const without = (name: string): Record<string, unknown> => {
      const body = claims();
      delete body[name];
      return body;
    };
    const bodies: unknown[] = [
      without("iss"),
      without("aud"),
      without("v"),
      without("sub"),
      without("sid"),
      without("iat"),
      without("nbf"),
      without("exp"),
      without("jti"),
      without("name"),
      claims({ iss: 1 }),
      claims({ aud: 1 }),
      claims({ aud: null }),
      claims({ sub: "" }),
      claims({ sub: 42 }),
      claims({ sid: "short" }),
      claims({ jti: "x".repeat(23) }),
      claims({ iat: "1800000000" }),
      claims({ nbf: -1 }),
      claims({ exp: 1.5 }),
      claims({ exp: 2 ** 53 }),
      claims({ name: null }),
      claims({ name: "x".repeat(129) }),
      claims({ name: "line\nbreak" }),
      claims({ picture: null }),
      claims({ picture: "http://avatars.example.com/u/1" }),
      claims({ picture: `https://e.example/${"a".repeat(512)}` }),
    ];
    for (const body of bodies) await expectFailure(await forge(goodHeader(), body), "malformed");
  });

  it("accepts a validly signed token with a claim outside the fixed list and leaves that claim out of claims", async () => {
    for (const extra of [{ privateMetadata: { role: "admin" } }, { publicMetadata: {} }]) {
      const body = claims();
      expect(await verify(await forge(goodHeader(), { ...body, ...extra }))).toEqual({ ok: true, claims: body });
    }
  });

  it("handles hostile JSON inside a validly signed token: deep nesting, overflowing numbers, __proto__, lone surrogates", async () => {
    const body = JSON.stringify(claims());
    const raw = [
      body.replace(/"exp":\d+/, '"exp":1e400'),
      body.replace(/"iat":\d+/, '"iat":-1e400'),
      body.replace(/"nbf":\d+/, '"nbf":18000000000000000000'),
      body.replace(/"sub":"[^"]*"/, '"sub":"\\ud800"'),
      body.replace(/"name":"[^"]*"/, '"name":"a\\udc00b"'),
      `{"iss":${"[".repeat(400)}${"]".repeat(400)}}`,
      `${'{"a":'.repeat(400)}1${"}".repeat(400)}`,
    ];
    for (const text of raw) await expectFailure(await forge(goodHeader(), text), "malformed");
    // A __proto__ member in the payload is an unknown claim: ignored, absent from claims, and no prototype changes.
    const proto = await verify(await forge(goodHeader(), body.replace(/^\{/, '{"__proto__":{"admin":true},')));
    expect(proto).toEqual({ ok: true, claims: JSON.parse(body) });
    expect(proto.ok && Object.getPrototypeOf(proto.claims)).toBe(Object.prototype);
    expect(proto.ok && (proto.claims as unknown as Record<string, unknown>).admin).toBeUndefined();
    // A __proto__ member in the header is an ordinary ignored member; it neither supplies alg nor kid.
    await expectFailure(await forge('{"__proto__":{"alg":"ES256","kid":"x"}}', claims()), "unsupported_alg");
    // Deep nesting in the header is refused or ignored without a throw.
    const deep = await verify(await forge(`{"alg":"ES256","kid":${JSON.stringify(a.kid)},"x":${"[".repeat(800)}${"]".repeat(800)}}`, claims()));
    expect(deep.ok).toBe(true);
  });

  it("applies the skew allowance with both edges accepted at the boundary, in whole seconds", async () => {
    const at = async (extra: Record<string, unknown>) => verify(await forge(goodHeader(), claims(extra)));
    expect((await at({ exp: NOW - SKEW })).ok).toBe(true);
    expect(await at({ exp: NOW - SKEW - 1 })).toEqual({ ok: false, failure: "expired" });
    expect((await at({ nbf: NOW + SKEW, iat: NOW + SKEW })).ok).toBe(true);
    expect(await at({ nbf: NOW + SKEW + 1, iat: NOW + SKEW + 1 })).toEqual({ ok: false, failure: "not_yet_valid" });
    // REQ-0069 with the default of 5 seconds: expired by 4 verifies, expired by 6 does not.
    expect(config.clockSkewSeconds).toBe(5);
    expect((await at({ exp: NOW - 4 })).ok).toBe(true);
    expect(await at({ exp: NOW - 6 })).toEqual({ ok: false, failure: "expired" });
  });

  it("rounds a millisecond clock down to the second", async () => {
    const verifier = createAccessTokenVerifier(config, [a.publicJwk as never], { clock: () => (NOW + SKEW + 1) * 1000 + 999 });
    const token = await forge(goodHeader(), claims({ exp: NOW }));
    expect(await verifier.verifyAccessToken(token)).toEqual({ ok: false, failure: "expired" });
  });

  it("checks the claims in the order iss, aud, v, claim types, nbf, exp", async () => {
    const all = { iss: "https://evil.example/auth", aud: "x", v: 2, sub: 1, nbf: NOW + 99, exp: NOW - 99 };
    await expectFailure(await forge(goodHeader(), claims(all)), "wrong_iss");
    await expectFailure(await forge(goodHeader(), claims({ ...all, iss: ISSUER })), "wrong_aud");
    await expectFailure(await forge(goodHeader(), claims({ ...all, iss: ISSUER, aud: AUDIENCE })), "bad_version");
    await expectFailure(await forge(goodHeader(), claims({ ...all, iss: ISSUER, aud: AUDIENCE, v: 1 })), "malformed");
    await expectFailure(await forge(goodHeader(), claims({ ...all, iss: ISSUER, aud: AUDIENCE, v: 1, sub: "u" })), "not_yet_valid");
    await expectFailure(await forge(goodHeader(), claims({ iss: ISSUER, aud: AUDIENCE, v: 1, sub: "u", exp: NOW - 99 })), "expired");
  });

  it("proves no network call by its imports: the tokens module references no fetch and imports only core modules", () => {
    const dir = new URL("../../src/tokens/", import.meta.url);
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const text = readFileSync(new URL(file, dir), "utf8");
      expect(text).not.toMatch(/\bfetch\b|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\(/);
      for (const [, from] of text.matchAll(/from "([^"]+)"/g)) {
        // storage/records.js holds the organisation slug and role key rules the o claim follows, and imports nothing.
        expect(from).toMatch(/^\.\/(claims|sign|verify)\.js$|^\.\.\/(crypto|keys|config|secrets)\/[a-z-]+\.js$|^\.\.\/storage\/records\.js$/);
      }
    }
  });
});

describe("TST-0003: the issued token", () => {
  it("has the header alg, typ, kid and exactly the claims iss, aud, sub, sid, iat, nbf, exp, jti, v, name, picture", async () => {
    const given = input();
    const { accessToken, claims: issued } = await signer.signAccessToken(signingKey, given);
    expect(Object.keys(decodePart(accessToken, 0))).toEqual(["alg", "typ", "kid"]);
    expect(decodePart(accessToken, 0)).toEqual({ alg: "ES256", typ: "JWT", kid: a.kid });
    const payload = decodePart(accessToken, 1);
    expect(Object.keys(payload)).toEqual([...WITHOUT_VAT]);
    expect(payload).toEqual({
      iss: ISSUER,
      aud: AUDIENCE,
      sub: given.userId,
      sid: given.sessionId,
      iat: NOW,
      nbf: NOW,
      exp: NOW + 300,
      jti: given.jti,
      v: 1,
      name: "Ada Lovelace",
      picture: given.avatarUrl,
    });
    expect(issued).toEqual(payload);
    expect(await verify(accessToken)).toEqual({ ok: true, claims: payload });
  });

  it("caps exp at the session's expiry rounded down, and refuses when that leaves no life", async () => {
    const capped = await signer.signAccessToken(signingKey, input({ expiresAt: NOW_MS + 100_999 }));
    expect(capped.claims.exp).toBe(Math.floor((NOW_MS + 100_999) / 1000));
    expect(capped.claims.exp - capped.claims.iat).toBe(101);
    await expect(signer.signAccessToken(signingKey, input({ expiresAt: NOW_MS + 200 }))).rejects.toThrow(/session expires/);
    await expect(signer.signAccessToken(signingKey, input({ expiresAt: NOW_MS - DAY_MS }))).rejects.toThrow(/session expires/);
  });

  it("carries no metadata: privateMetadata and publicMetadata on the input never reach the token (REQ-0068)", async () => {
    const withMetadata = {
      ...input(),
      privateMetadata: { secretRole: "admin-private-marker" },
      publicMetadata: { plan: "public-marker" },
      generation: 3,
    } as unknown as AccessTokenInput;
    const { accessToken, claims: issued } = await signer.signAccessToken(signingKey, withMetadata);
    const payload = decodePart(accessToken, 1);
    expect(Object.keys(payload)).toEqual([...WITHOUT_VAT]);
    expect(JSON.stringify(payload)).not.toMatch(/Metadata|private-marker|public-marker|generation/);
    expect(JSON.stringify(issued)).not.toMatch(/Metadata|marker/);
  });

  it("changes only iat, nbf, exp and jti between refreshes", async () => {
    const first = input();
    const later = { ...first, jti: newJti(), issuedAtMs: NOW_MS + 240_000 };
    const one = decodePart((await signer.signAccessToken(signingKey, first)).accessToken, 1);
    const two = decodePart((await signer.signAccessToken(signingKey, later)).accessToken, 1);
    const changed = Object.keys(one).filter((k) => one[k] !== two[k]);
    expect(changed).toEqual(["iat", "nbf", "exp", "jti"]);
  });

  it("refuses a caller's faulty input by member name, never by value", async () => {
    const faults: [Partial<AccessTokenInput> | null, RegExp][] = [
      [{ sessionId: "session.id.with.dots!" }, /input\.sessionId/],
      [{ jti: "jti-value-xyz" }, /input\.jti/],
      [{ userId: "" }, /input\.userId/],
      [{ displayName: 5 as never }, /input\.displayName/],
      [{ avatarUrl: 5 as never }, /input\.avatarUrl/],
      [{ expiresAt: Number.NaN }, /input\.expiresAt/],
      [{ issuedAtMs: -1 }, /input\.issuedAtMs/],
    ];
    for (const [extra, message] of faults) {
      const error = await signer.signAccessToken(signingKey, input(extra ?? {})).catch((e: Error) => e);
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toMatch(message);
      expect((error as Error).message).not.toMatch(/session.id.with.dots!|jti-value-xyz/);
    }
    await expect(signer.signAccessToken({ key: signingKey.key, kid: "short" }, input())).rejects.toThrow(/signingKey\.kid/);
    await expect(signer.signAccessToken(null as never, input())).rejects.toThrow(TypeError);
  });

  it("refuses a config that validateConfig did not return, naming the setting", () => {
    expect(() => createAccessTokenSigner({ ...config, accessToken: { lifetimeSeconds: 5 } })).toThrow(/accessToken\.lifetimeSeconds/);
    expect(() => createAccessTokenVerifier({ ...config, clockSkewSeconds: 61 }, [a.publicJwk as never])).toThrow(/clockSkewSeconds/);
    expect(() => createAccessTokenVerifier({ ...config, appId: "" }, [a.publicJwk as never])).toThrow(/appId/);
  });
});

describe("TST-0003 and REQ-0010: the size limits", () => {
  const sessionId = newSessionId();
  const cookies = createCookies(config);

  /** The custom claims (name, picture, sid, v) serialised, in bytes. */
  function customBytes(payload: Record<string, unknown>): number {
    const custom: Record<string, unknown> = { name: payload.name };
    if (payload.picture !== undefined) custom.picture = payload.picture;
    custom.sid = payload.sid;
    custom.v = payload.v;
    return utf8(JSON.stringify(custom)).length;
  }

  /** The session cookie's real Set-Cookie header, in bytes, from the cookie module's writer. */
  function sessionCookieBytes(accessToken: string): number {
    const [session] = cookies.signedIn({
      accessToken,
      accessTokenMaxAge: 900,
      refreshToken: `${sessionId}.4294967295.${newNonce()}.${base64urlEncode(randomBytes(32))}`,
      sessionMaxAge: 31_536_000,
      sessionId,
      signedInSeconds: NOW,
    });
    expect(session).toMatch(/^__Host-evo_session=/);
    return utf8(session as string).length;
  }

  async function issue(displayName: string, avatarUrl: string | null) {
    const { accessToken } = await signer.signAccessToken(signingKey, input({ sessionId, displayName, avatarUrl }));
    const payload = decodePart(accessToken, 1);
    expect(await verify(accessToken)).toEqual({ ok: true, claims: payload });
    return { accessToken, payload, custom: customBytes(payload), cookie: sessionCookieBytes(accessToken) };
  }

  const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

  it("REQ-0010: a name of 300 four-byte characters and a 600-character avatar URL", async () => {
    const name = "\u{1F600}".repeat(300);
    const avatar = `https://avatars.example.com/${"a".repeat(600 - 28)}`;
    expect(avatar.length).toBe(600);
    const { payload, custom, cookie } = await issue(name, avatar);
    expect(payload.name).toBe("\u{1F600}".repeat(64));
    expect((payload.name as string).length).toBe(128);
    expect(LONE_SURROGATE.test(payload.name as string)).toBe(false);
    expect(payload).not.toHaveProperty("picture");
    expect(custom).toBeLessThanOrEqual(1200);
    expect(cookie).toBeLessThan(4096);
  });

  it("TST-0003: a 400-character name is cut to 128 characters; an http or over-512 picture is left out", async () => {
    for (const picture of ["http://avatars.example.com/u/1", `https://e.example/${"p".repeat(513 - 18)}`]) {
      const { payload, custom, cookie } = await issue("n".repeat(400), picture);
      expect(payload.name).toBe("n".repeat(128));
      expect(payload).not.toHaveProperty("picture");
      expect(custom).toBeLessThanOrEqual(1200);
      expect(cookie).toBeLessThan(4096);
    }
    const exactly512 = `https://e.example/${"p".repeat(512 - 18)}`;
    expect(exactly512.length).toBe(512);
    expect((await issue("n", exactly512)).payload.picture).toBe(exactly512);
  });

  it("never splits a surrogate pair at the cut", async () => {
    const { payload } = await issue(`a${"\u{1F600}".repeat(200)}`, null);
    expect(payload.name).toBe(`a${"\u{1F600}".repeat(63)}`);
    expect((payload.name as string).length).toBe(127);
    expect(LONE_SURROGATE.test(payload.name as string)).toBe(false);
  });

  it("drops control characters and replaces lone surrogates in the name", async () => {
    expect((await issue("Ada\u0000\n\tLove\u001flace", null)).payload.name).toBe("AdaLovelace");
    expect((await issue("a\uD800b\uDC00c", null)).payload.name).toBe("a�b�c");
    expect((await issue("\u0001".repeat(400), null)).payload.name).toBe("");
  });

  it("leaves out a picture that is not plain visible ASCII without quote or backslash, or not https", async () => {
    for (const picture of [
      "https://avatars.example.com/ü",
      'https://avatars.example.com/"x',
      "https://avatars.example.com/a\\b",
      "https://avatars.example.com/a b",
      "https://",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "//avatars.example.com/u/1",
      "",
    ]) {
      expect((await issue("n", picture)).payload).not.toHaveProperty("picture");
    }
    expect((await issue("n", "HTTPS://avatars.example.com/u/1")).payload.picture).toBe("HTTPS://avatars.example.com/u/1");
  });

  it("holds both bounds for the worst name and picture the rules allow", async () => {
    const picture = `https://e.example/${"~".repeat(512 - 18)}`;
    const names = [
      "中".repeat(400),
      "￿".repeat(400),
      '"'.repeat(400),
      "\\".repeat(400),
      "\u0001".repeat(400) + "中".repeat(400),
      "\uD800".repeat(400),
      " ".repeat(400),
      "\u{10FFFF}".repeat(400),
    ];
    let worstCustom = 0;
    let worstCookie = 0;
    for (const name of names) {
      const { custom, cookie, payload } = await issue(name, picture);
      expect(payload.picture).toBe(picture);
      worstCustom = Math.max(worstCustom, custom);
      worstCookie = Math.max(worstCookie, cookie);
    }
    // 61 bytes of structure, 128 units of at most 3 bytes each (384), and 512 bytes of picture.
    expect(worstCustom).toBe(957);
    expect(worstCustom).toBeLessThanOrEqual(1200);
    expect(worstCookie).toBeLessThan(4096);
    console.info(`worst custom claims ${worstCustom} bytes; worst session Set-Cookie ${worstCookie} bytes`);
  });

  it("TST-0130: holds both bounds with the worst o as well: an id of 64, a slug of 40, a role key of 32 and a user id of 64", async () => {
    const organization = { id: "~".repeat(64), slug: "s".repeat(40), role: "r".repeat(32) };
    const picture = `https://e.example/${"~".repeat(512 - 18)}`;
    const userId = "u".repeat(64);
    let worstCustom = 0;
    let worstCookie = 0;
    for (const name of ["中".repeat(400), '"'.repeat(400), "\\".repeat(400), "\u{10FFFF}".repeat(400)]) {
      const { accessToken } = await signer.signAccessToken(signingKey, input({ sessionId, userId, displayName: name, avatarUrl: picture, organization }));
      const payload = decodePart(accessToken, 1);
      expect(await verify(accessToken)).toEqual({ ok: true, claims: payload });
      expect(payload.o).toEqual({ id: organization.id, slg: organization.slug, rol: organization.role });
      const custom = customBytes(payload) + utf8(`,"o":${JSON.stringify(payload.o)}`).length;
      worstCustom = Math.max(worstCustom, custom);
      worstCookie = Math.max(worstCookie, sessionCookieBytes(accessToken));
    }
    // The 957 bytes of the worst name and picture, and 168 for the worst o with its comma and name.
    expect(worstCustom).toBe(1125);
    expect(worstCustom).toBeLessThanOrEqual(1200);
    expect(worstCookie).toBeLessThan(4096);
    console.info(`with o: worst custom claims ${worstCustom} bytes; worst session Set-Cookie ${worstCookie} bytes`);
  });
});

describe("TST-0130: the organisation claim o", () => {
  const organization = { id: "organizations:42", slug: "acme-research", role: "member" };
  const o = { id: "organizations:42", slg: "acme-research", rol: "member" };

  it("is written after the fixed claims when the input carries an organisation, and returned by the verifier", async () => {
    const { accessToken, claims: issued } = await signer.signAccessToken(signingKey, input({ organization }));
    const payload = decodePart(accessToken, 1);
    expect(Object.keys(payload)).toEqual([...WITHOUT_VAT, "o"]);
    expect(payload.o).toEqual(o);
    expect(issued.o).toEqual(o);
    expect(payload.v).toBe(1);
    expect(await verify(accessToken)).toEqual({ ok: true, claims: payload });
    for (const none of [null, undefined]) {
      const plain = decodePart((await signer.signAccessToken(signingKey, input({ organization: none }))).accessToken, 1);
      expect(Object.keys(plain)).toEqual([...WITHOUT_VAT]);
    }
  });

  it("refuses a token whose o is anything but exactly three strings within their rules", async () => {
    const bad: unknown[] = [
      null,
      "organizations:42",
      42,
      [o.id, o.slg, o.rol],
      {},
      { id: o.id, slg: o.slg },
      { ...o, perms: ["docs:edit"] },
      { ...o, id: 42 },
      { ...o, id: "" },
      { ...o, id: "x".repeat(65) },
      { ...o, id: 'a"b' },
      { ...o, slg: "Acme" },
      { ...o, slg: "s".repeat(41) },
      { ...o, rol: "Admin" },
      { ...o, rol: "r".repeat(33) },
      { ...o, rol: null },
    ];
    for (const value of bad) await expectFailure(await forge(goodHeader(), claims({ o: value })), "malformed");
    expect(await verify(await forge(goodHeader(), claims({ o })))).toMatchObject({ ok: true, claims: { o } });
  });

  it("refuses an organisation input outside the rules, by member name and never by value", async () => {
    for (const given of [{ ...organization, slug: "Bad Slug Marker" }, { ...organization, role: "" }, { ...organization, id: "x".repeat(65) }, "marker"]) {
      const error = await signer.signAccessToken(signingKey, input({ organization: given as never })).catch((e: Error) => e);
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toMatch(/input\.organization/);
      expect((error as Error).message).not.toMatch(/Marker|marker|xxxx/);
    }
  });
});


describe("TST-0191: the verification claim vat", () => {
  const VERIFIED_MS = NOW_MS - 42_500;

  it("is the session's last verification in whole seconds, after picture, and absent for a session never verified", async () => {
    const { accessToken, claims: issued } = await signer.signAccessToken(signingKey, input({ lastVerifiedAt: VERIFIED_MS }));
    const payload = decodePart(accessToken, 1);
    expect(Object.keys(payload)).toEqual([...CLAIM_NAMES]);
    expect(payload.vat).toBe(Math.floor(VERIFIED_MS / 1000));
    expect(issued.vat).toBe(payload.vat);
    expect(await verify(accessToken)).toEqual({ ok: true, claims: payload });
    for (const none of [null, undefined]) {
      const plain = decodePart((await signer.signAccessToken(signingKey, input({ lastVerifiedAt: none }))).accessToken, 1);
      expect(plain).not.toHaveProperty("vat");
      expect(Object.keys(plain)).toEqual([...WITHOUT_VAT]);
    }
    const organization = { id: "organizations:42", slug: "acme", role: "member" };
    const both = decodePart((await signer.signAccessToken(signingKey, input({ lastVerifiedAt: VERIFIED_MS, organization }))).accessToken, 1);
    // The release check's claims list is exactly what the signer writes with every optional claim present.
    expect(Object.keys(both)).toEqual([...TOKEN_CLAIMS]);
  });

  it("is never later than iat: a verification stamped by a clock ahead of the signer's is carried as the issue second", async () => {
    const ahead = await signer.signAccessToken(signingKey, input({ lastVerifiedAt: NOW_MS + 3_000 }));
    expect(ahead.claims.vat).toBe(NOW);
    expect(await verify(ahead.accessToken)).toMatchObject({ ok: true, claims: { vat: NOW } });
  });

  it("refuses a lastVerifiedAt that is not milliseconds since the epoch, by member name", async () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, "1800000000000", 2 ** 60]) {
      const error = await signer.signAccessToken(signingKey, input({ lastVerifiedAt: bad as never })).catch((e: Error) => e);
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toMatch(/input\.lastVerifiedAt/);
    }
  });

  it("refuses a token whose vat is malformed: not a whole number of seconds, negative, or after iat plus the skew", async () => {
    for (const vat of [null, "1800000000", 1.5, -1, 2 ** 53, [NOW], { at: NOW }, NOW + SKEW + 1]) {
      await expectFailure(await forge(goodHeader(), claims({ vat })), "malformed");
    }
    for (const vat of [0, NOW - 600, NOW, NOW + SKEW]) {
      expect(await verify(await forge(goodHeader(), claims({ vat })))).toMatchObject({ ok: true, claims: { vat } });
    }
  });

  it("is accepted and ignored by the version 1 verifier from before this change", async () => {
    const secrets = fromEnv(
      {
        EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)),
        EVO_AUTH_SIGNING_KEY: JSON.stringify(a.privateJwk),
        EVO_AUTH_PUBLIC_KEYS: JSON.stringify([a.publicJwk]),
      },
      "auth",
    );
    const before = createVerifierBeforeVat(config, publicSetOf(secrets), { clock: () => NOW_MS });
    const { accessToken } = await signer.signAccessToken(signingKey, input({ lastVerifiedAt: VERIFIED_MS }));
    const payload = decodePart(accessToken, 1);
    expect(payload.vat).toBe(Math.floor(VERIFIED_MS / 1000));
    const { vat: _left, ...rest } = payload;
    expect(await before.verifyAccessToken(accessToken)).toEqual({ ok: true, claims: rest });
  });

  it("holds both bounds with the worst o and vat together: measured, within 1,200 bytes and under the cookie limit", async () => {
    const cookies = createCookies(config);
    const sessionId = newSessionId();
    const organization = { id: "~".repeat(64), slug: "s".repeat(40), role: "r".repeat(32) };
    const picture = `https://e.example/${"~".repeat(512 - 18)}`;
    // The largest vat with 10 digits, the most it has until the year 2286.
    const lastVerifiedAt = 9_999_999_999_000;
    const issuedAtMs = lastVerifiedAt + 1_000;
    let worstCustom = 0;
    let worstCookie = 0;
    for (const name of ["中".repeat(400), '"'.repeat(400), "\\".repeat(400), "\u{10FFFF}".repeat(400)]) {
      const given = input({
        sessionId,
        userId: "u".repeat(64),
        displayName: name,
        avatarUrl: picture,
        organization,
        lastVerifiedAt,
        issuedAtMs,
        expiresAt: issuedAtMs + DAY_MS,
      });
      const { accessToken } = await signer.signAccessToken(signingKey, given);
      const payload = decodePart(accessToken, 1);
      expect(payload.vat).toBe(9_999_999_999);
      const custom = { name: payload.name, picture: payload.picture, sid: payload.sid, v: payload.v };
      const bytes =
        utf8(JSON.stringify(custom)).length + utf8(`,"vat":${JSON.stringify(payload.vat)}`).length + utf8(`,"o":${JSON.stringify(payload.o)}`).length;
      worstCustom = Math.max(worstCustom, bytes);
      const [session] = cookies.signedIn({
        accessToken,
        accessTokenMaxAge: 900,
        refreshToken: `${sessionId}.4294967295.${newNonce()}.${base64urlEncode(randomBytes(32))}`,
        sessionMaxAge: 31_536_000,
        sessionId,
        signedInSeconds: Math.floor(issuedAtMs / 1000),
      });
      worstCookie = Math.max(worstCookie, utf8(session as string).length);
    }
    // The 1,125 bytes of the worst name, picture and o (TST-0130), and 17 for vat with its comma and quoted name.
    expect(worstCustom).toBe(1142);
    expect(worstCustom).toBeLessThanOrEqual(1200);
    expect(worstCookie).toBeLessThan(4096);
    console.info(`with o and vat: worst custom claims ${worstCustom} bytes; worst session Set-Cookie ${worstCookie} bytes`);
  });
});
