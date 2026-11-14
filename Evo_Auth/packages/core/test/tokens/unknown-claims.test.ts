// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0097 BRN-0098 REQ-0125 TST-0121
// TST-0121, core's half: a version 1 verifier accepts a validly signed token carrying a claim it does not know, of any
// JSON type, and leaves that claim out of the claims it returns; the claim rescues nothing, so every known fault beside
// it keeps its failure. The stand-in is fea, a claim another issuer writes that this verifier never reads; o, which once
// stood in here, is the organisation claim now and is checked (ARC-0083). Every key is generated here.

import { beforeAll, describe, expect, it } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import { exportPrivateJwk, exportPublicJwk, importSigningKey, jwkThumbprint, signEs256 } from "../../src/crypto/ecdsa.js";
import { base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { newJti, newSessionId, randomBytes } from "../../src/crypto/random.js";
import { publicSetOf } from "../../src/keys/index.js";
import { fromEnv } from "../../src/secrets/index.js";
import { type VerifyAccessTokenResult, createAccessTokenVerifier } from "../../src/tokens/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] });
const NOW_MS = 1_800_000_000_000;
const NOW = NOW_MS / 1000;

let signingKey: CryptoKey;
let kid: string;
let verify: (token: string) => Promise<VerifyAccessTokenResult>;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = await exportPrivateJwk(pair.privateKey);
  const publicJwk = await exportPublicJwk(pair.publicKey);
  signingKey = await importSigningKey(privateJwk);
  kid = await jwkThumbprint(publicJwk);
  const secrets = fromEnv(
    {
      EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)),
      EVO_AUTH_SIGNING_KEY: JSON.stringify(privateJwk),
      EVO_AUTH_PUBLIC_KEYS: JSON.stringify([publicJwk]),
    },
    "auth",
  );
  const verifier = createAccessTokenVerifier(config, publicSetOf(secrets), { clock: () => NOW_MS });
  verify = (token) => verifier.verifyAccessToken(token);
});

/** Every version 1 claim, valid for this config and clock. */
function known(): Record<string, unknown> {
  return {
    iss: "https://app.example.com/auth",
    aud: "https://app.example.com",
    sub: "user_0123456789",
    sid: newSessionId(),
    iat: NOW,
    nbf: NOW,
    exp: NOW + 300,
    jti: newJti(),
    v: 1,
    name: "Ada Lovelace",
    picture: "https://avatars.example.com/u/1",
  };
}

const part = (value: unknown): string => base64urlEncode(utf8(JSON.stringify(value)));

async function sign(payload: Record<string, unknown>): Promise<string> {
  const signingInput = `${part({ alg: "ES256", typ: "JWT", kid })}.${part(payload)}`;
  return `${signingInput}.${base64urlEncode(await signEs256(signingKey, signingInput))}`;
}

const EXTRAS: readonly [string, unknown][] = [
  ["a string", "acme"],
  ["a number", 42],
  ["an object", { id: "org_1", role: "admin" }],
  ["an array", ["admin", "billing"]],
  ["null", null],
];

describe("TST-0121: a claim the verifier does not know", () => {
  it.each(EXTRAS)("of type %s is accepted and left out of claims", async (_type, value) => {
    const body = known();
    const result = await verify(await sign({ ...body, fea: value }));
    expect(result).toEqual({ ok: true, claims: body });
    expect(result.ok && Object.keys(result.claims)).not.toContain("fea");
    expect(result.ok && Object.isFrozen(result.claims)).toBe(true);
  });

  it.each([
    ["a wrong iss", { iss: "https://evil.example/auth" }, "wrong_iss"],
    ["an array aud", { aud: ["https://app.example.com"] }, "wrong_aud"],
    ["a v of 2", { v: 2 }, "bad_version"],
    ["a malformed name", { name: "line\nbreak" }, "malformed"],
    ["a sub of the wrong type", { sub: 42 }, "malformed"],
    ["an expired exp", { exp: NOW - 300 }, "expired"],
  ])("does not rescue a token with %s beside it", async (_fault, fault, failure) => {
    for (const [, value] of EXTRAS) {
      expect(await verify(await sign({ ...known(), ...fault, fea: value }))).toEqual({ ok: false, failure });
    }
  });
});
