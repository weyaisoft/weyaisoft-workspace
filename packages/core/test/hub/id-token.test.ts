// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0108 REQ-0112 TST-0101
// TST-0101, the hub's id_token: mintIdToken writes exactly ARC-0053's claims for users with and without a login, a
// picture and an email; the hub's own JWKS verifies it; oidc()'s id_token checks (verifyIdToken, as an evoHub() provider
// runs them) accept it; and the access-token verifier refuses it in every case, as it refuses any token without sid.
// grantMatches makes each of its three comparisons, each shown here on its own.

import { afterEach, describe, expect, it, vi } from "vitest";
import { type AuthConfig, validateConfig } from "../../src/config/index.js";
import { base64urlDecode, base64urlEncode, codeChallengeS256, importVerifyKey, newCodeVerifier, newJti, newSessionId, sha256, signEs256, verifyEs256 } from "../../src/crypto/index.js";
import { ID_TOKEN_LIFETIME_SECONDS, grantMatches, mintIdToken } from "../../src/hub/index.js";
import { jwksBody, loadSigningKey, publicSetOf } from "../../src/keys/index.js";
import { verifyIdToken } from "../../src/providers/id-token.js";
import type { AuthSecrets, SigningKeyEntry } from "../../src/secrets/index.js";
import type { AuthCodeUser } from "../../src/storage/index.js";
import { createAccessTokenVerifier } from "../../src/tokens/index.js";
import { createTestConfig } from "../../test-support/index.js";

const HUB = "https://auth.example.com/auth";
const CLIENT = "https://notes.example.com";
const NOW_MS = 1_800_000_000_000;
const NOW = NOW_MS / 1000;

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2" as const, label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

interface Hub {
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  readonly key: SigningKeyEntry;
}

async function hub(): Promise<Hub> {
  const { config, secrets } = await createTestConfig({
    config: { publicUrl: HUB, appId: "evo-hub", hub: { enabled: true, allowedClients: ["https://*.example.com/auth/evo/callback"] } },
  });
  return { config, secrets, key: await loadSigningKey(secrets) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function parts(token: string): { header: Record<string, unknown>; payload: Record<string, unknown> } {
  const [header, payload] = token.split(".") as [string, string, string];
  const decode = (part: string) => JSON.parse(new TextDecoder().decode(base64urlDecode(part) as Uint8Array)) as Record<string, unknown>;
  return { header: decode(header), payload: decode(payload) };
}

const PLAIN: AuthCodeUser = { displayName: "Plain User", avatarUrl: null };
const FULL: AuthCodeUser = {
  displayName: "Ada Lovelace",
  avatarUrl: "https://avatars.example.com/u/1",
  login: "ada",
  email: "ada@example.com",
  emailVerified: true,
};

async function mint(h: Hub, user: AuthCodeUser, nonce = "nonce-1"): Promise<string> {
  return mintIdToken(h.config, h.key, { clientId: CLIENT, userId: "user-1", nonce, authTime: NOW_MS - 30_000, user, issuedAtMs: NOW_MS });
}

/** Serves the hub's JWKS for verifyIdToken, and nothing else. */
function serveJwks(h: Hub): void {
  const body = jwksBody(publicSetOf(h.secrets));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== `${HUB}/.well-known/jwks.json`) throw new Error("test: only the hub's JWKS answers here");
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  });
}

describe("TST-0101: the claims of an id_token", () => {
  it("for a user with a login, a picture and an email: exactly the twelve claims, aud one string, exp 300 s after iat, no sid", async () => {
    const h = await hub();
    const { header, payload } = parts(await mint(h, FULL));
    expect(header).toEqual({ alg: "ES256", typ: "JWT", kid: h.key.kid });
    expect(payload).toEqual({
      iss: HUB,
      sub: "user-1",
      aud: CLIENT,
      iat: NOW,
      exp: NOW + 300,
      nonce: "nonce-1",
      auth_time: NOW - 30,
      name: "Ada Lovelace",
      preferred_username: "ada",
      picture: "https://avatars.example.com/u/1",
      email: "ada@example.com",
      email_verified: true,
    });
    expect(ID_TOKEN_LIFETIME_SECONDS).toBe(300);
  });

  it("for a user without a login, a picture or an email: the eight claims every id_token carries", async () => {
    const h = await hub();
    expect(Object.keys(parts(await mint(h, PLAIN)).payload)).toEqual(["iss", "sub", "aud", "iat", "exp", "nonce", "auth_time", "name"]);
  });

  it("leaves out an empty login and a picture access tokens would not keep, and writes email_verified false unless it is true", async () => {
    const h = await hub();
    const { payload } = parts(await mint(h, { displayName: "X", avatarUrl: "http://insecure.example.com/a", login: "", email: "x@example.com" }));
    expect(payload).not.toHaveProperty("preferred_username");
    expect(payload).not.toHaveProperty("picture");
    expect(payload).toMatchObject({ email: "x@example.com", email_verified: false });
  });

  it("verifies against the hub's own JWKS", async () => {
    const h = await hub();
    const token = await mint(h, FULL);
    const [jwk] = JSON.parse(jwksBody(publicSetOf(h.secrets))).keys as JsonWebKey[];
    const key = await importVerifyKey(jwk as never);
    const [head, body, signature] = token.split(".") as [string, string, string];
    expect(await verifyEs256(key, base64urlDecode(signature) as Uint8Array, `${head}.${body}`)).toBe(true);
  });

  it("is accepted by oidc()'s id_token checks, with the hub as issuer and the client as audience", async () => {
    const h = await hub();
    serveJwks(h);
    for (const user of [FULL, PLAIN]) {
      const verified = await verifyIdToken(await mint(h, user, "nonce-2"), {
        issuer: HUB,
        clientId: CLIENT,
        jwksUri: `${HUB}/.well-known/jwks.json`,
        nonce: "nonce-2",
        nowSeconds: NOW,
        skewSeconds: 5,
        reauthenticatedAfter: NOW - 60,
      });
      expect(verified.ok).toBe(true);
    }
  });

  it("refuses to mint for the hub's own origin or its appId as the audience, or with hub mode off", async () => {
    const h = await hub();
    const input = { userId: "user-1", nonce: "n", authTime: NOW_MS, user: PLAIN, issuedAtMs: NOW_MS };
    await expect(mintIdToken(h.config, h.key, { ...input, clientId: "https://auth.example.com" })).rejects.toThrow(TypeError);
    await expect(mintIdToken(h.config, h.key, { ...input, clientId: "evo-hub" })).rejects.toThrow(TypeError);
    await expect(mintIdToken(h.config, h.key, { ...input, clientId: `${CLIENT}/path` })).rejects.toThrow(TypeError);
    const off = validateConfig({ publicUrl: HUB, providers: [github()] });
    await expect(mintIdToken(off, h.key, { ...input, clientId: CLIENT })).rejects.toThrow(/hub.enabled/);
  });
});

describe("TST-0101: never an access token", () => {
  it("the access-token verifier refuses every id_token, whatever user it was minted for", async () => {
    const h = await hub();
    const verifier = createAccessTokenVerifier(h.config, publicSetOf(h.secrets), { clock: () => NOW_MS });
    for (const user of [FULL, PLAIN]) {
      const result = await verifier.verifyAccessToken(await mint(h, user));
      expect(result.ok).toBe(false);
    }
  });

  it("the access-token verifier refuses a token signed with the hub's key, aud appId, every access claim but sid", async () => {
    const h = await hub();
    const verifier = createAccessTokenVerifier(h.config, publicSetOf(h.secrets), { clock: () => NOW_MS });
    const sign = async (claims: Record<string, unknown>): Promise<string> => {
      const encode = (value: object) => base64urlEncode(new TextEncoder().encode(JSON.stringify(value)));
      const input = `${encode({ alg: "ES256", typ: "JWT", kid: h.key.kid })}.${encode(claims)}`;
      return `${input}.${base64urlEncode(await signEs256(h.key.key, input))}`;
    };
    const full = { iss: HUB, aud: "evo-hub", sub: "user-1", sid: newSessionId(), iat: NOW, nbf: NOW, exp: NOW + 60, jti: newJti(), v: 1, name: "A" };
    expect((await verifier.verifyAccessToken(await sign(full))).ok, "the control with sid").toBe(true);
    const { sid: _sid, ...withoutSid } = full;
    expect(await verifier.verifyAccessToken(await sign(withoutSid))).toEqual({ ok: false, failure: "malformed" });
  });
});

describe("the token route's three comparisons (grantMatches)", () => {
  async function grant() {
    const verifier = newCodeVerifier();
    const stored = { clientId: CLIENT, redirectUri: `${CLIENT}/auth/evo/callback`, codeChallenge: await codeChallengeS256(verifier) };
    const presented = { code: "c", clientId: CLIENT, redirectUri: `${CLIENT}/auth/evo/callback`, codeVerifier: verifier };
    return { stored, presented };
  }

  it("accepts the client id, the redirect_uri and the verifier the code was bound to", async () => {
    const { stored, presented } = await grant();
    expect(await grantMatches(stored, presented)).toBe(true);
  });

  it("refuses another client id", async () => {
    const { stored, presented } = await grant();
    expect(await grantMatches(stored, { ...presented, clientId: "https://tasks.example.com" })).toBe(false);
  });

  it("refuses a redirect_uri that differs in any unit, even one the URL parser would write the same", async () => {
    const { stored, presented } = await grant();
    for (const redirectUri of [`${CLIENT}:443/auth/evo/callback`, "https://NOTES.example.com/auth/evo/callback", `${CLIENT}/auth/evo/callback/`]) {
      expect(await grantMatches(stored, { ...presented, redirectUri }), redirectUri).toBe(false);
    }
  });

  it("refuses a verifier whose S256 hash is not the stored challenge, including the challenge itself sent as the verifier", async () => {
    const { stored, presented } = await grant();
    expect(await grantMatches(stored, { ...presented, codeVerifier: newCodeVerifier() })).toBe(false);
    expect(await grantMatches(stored, { ...presented, codeVerifier: stored.codeChallenge })).toBe(false);
    expect(base64urlEncode(await sha256(presented.codeVerifier))).toBe(stored.codeChallenge);
  });
});
