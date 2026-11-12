// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 REQ-0097 ARC-0049 TST-0083 TST-0084
// The fake OIDC provider (ARC-0049) does what the oidc() tests rely on: it serves the discovery document of its own
// addresses and a JWKS of two RS256 keys and one ES256 key; its token endpoint checks the client credentials, the
// single-use code, the redirect_uri and the PKCE verifier; its id_token carries the authorize request's nonce, the
// client as audience and the sign-in time as auth_time, signed by the key its kid names; and each switch changes the
// next id_token or request in exactly its own way.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { base64urlEncode } from "../src/crypto/encoding.js";
import { sha256 } from "../src/crypto/digest.js";
import { randomBytes } from "../src/crypto/random.js";
import { type FakeOidc, type FakeOidcUrls, type IdTokenFault, createFakeOidc } from "./fake-oidc.js";

const NOW_MS = Date.UTC(2026, 5, 1);
const NOW = NOW_MS / 1000;
const REDIRECT_URI = "http://127.0.0.1:9/auth/acme/callback";

let fake: FakeOidc;
let urls: FakeOidcUrls;
beforeAll(async () => {
  fake = createFakeOidc({ clock: () => NOW_MS });
  urls = await fake.start();
});
afterAll(async () => {
  await fake.stop();
});
beforeEach(() => {
  fake.setAlg("RS256");
  fake.setIdTokenClaims({});
  fake.setDiscovery({});
});

const random = (bytes: number): string => base64urlEncode(randomBytes(bytes));
const basic = (id: string, secret: string): string => `Basic ${btoa(`${id}:${secret}`)}`;

/** A code for a fresh authorize request with this nonce, and the verifier it was made for. */
async function code(nonce: string | null = random(32)): Promise<{ code: string; verifier: string; nonce: string | null }> {
  const verifier = random(32);
  const url = new URL(urls.authorizationEndpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: fake.clientId,
    redirect_uri: REDIRECT_URI,
    state: random(16),
    code_challenge: base64urlEncode(await sha256(verifier)),
    code_challenge_method: "S256",
    ...(nonce === null ? {} : { nonce }),
  }).toString();
  const response = await fetch(url, { redirect: "manual" });
  return { code: new URL(response.headers.get("location") as string).searchParams.get("code") ?? "", verifier, nonce };
}

async function exchange(
  got: { code: string; verifier: string },
  options: { secret?: string; redirectUri?: string } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(urls.tokenEndpoint, {
    method: "POST",
    headers: { authorization: basic(fake.clientId, options.secret ?? fake.clientSecret), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: got.code, redirect_uri: options.redirectUri ?? REDIRECT_URI, code_verifier: got.verifier }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function decode(token: string): { header: Record<string, unknown>; claims: Record<string, unknown>; signature: string } {
  const [header, claims, signature] = token.split(".") as [string, string, string];
  const part = (text: string) => JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as Record<string, unknown>;
  return { header: part(header), claims: part(claims), signature };
}

async function idToken(fault?: IdTokenFault): Promise<{ header: Record<string, unknown>; claims: Record<string, unknown>; signature: string; nonce: string | null }> {
  if (fault !== undefined) fake.nextIdToken(fault);
  const got = await code();
  const { body } = await exchange(got);
  return { ...decode(body["id_token"] as string), nonce: got.nonce };
}

describe("the fake OIDC provider", () => {
  it("serves its discovery document, naming its own addresses and client_secret_basic", async () => {
    const document = (await (await fetch(urls.discoveryUrl)).json()) as Record<string, unknown>;
    expect(document).toMatchObject({
      issuer: urls.issuer,
      authorization_endpoint: urls.authorizationEndpoint,
      token_endpoint: urls.tokenEndpoint,
      jwks_uri: urls.jwksUri,
      userinfo_endpoint: urls.userinfoEndpoint,
      token_endpoint_auth_methods_supported: ["client_secret_basic"],
    });
    fake.setDiscovery({ token_endpoint: "x", jwks_uri: undefined });
    const changed = (await (await fetch(urls.discoveryUrl)).json()) as Record<string, unknown>;
    expect(changed["token_endpoint"]).toBe("x");
    expect(Object.hasOwn(changed, "jwks_uri")).toBe(false);
  });

  it("serves a JWKS of two RS256 keys and one ES256 key, public members only", async () => {
    const { keys } = (await (await fetch(urls.jwksUri)).json()) as { keys: Record<string, unknown>[] };
    expect(keys.map((key) => [key["kty"], key["alg"], key["kid"]])).toEqual([
      ["RSA", "RS256", "rsa-1"],
      ["RSA", "RS256", "rsa-2"],
      ["EC", "ES256", "ec-1"],
    ]);
    for (const key of keys) expect(Object.hasOwn(key, "d")).toBe(false);
    expect(keys[0]).toEqual(fake.rsaPublicJwk);
  });

  it("issues an id_token with the nonce, the client as audience, the issuer and auth_time, signed by the key its kid names", async () => {
    const token = await idToken();
    expect(token.header).toEqual({ alg: "RS256", typ: "JWT", kid: "rsa-1" });
    expect(token.claims).toMatchObject({ iss: urls.issuer, aud: fake.clientId, nonce: token.nonce, iat: NOW, exp: NOW + 300, auth_time: NOW });
    fake.setAlg("ES256");
    const es = await idToken();
    expect(es.header).toEqual({ alg: "ES256", typ: "JWT", kid: "ec-1" });
    expect(Buffer.from(es.signature, "base64url")).toHaveLength(64);
  });

  it("checks the client secret, the single-use code, the redirect_uri and the verifier", async () => {
    expect((await exchange(await code(), { secret: random(16) })).body).toEqual({ error: "invalid_client" });
    expect((await exchange(await code(), { redirectUri: "http://127.0.0.1:9/other" })).body).toEqual({ error: "invalid_grant" });
    const got = await code();
    expect((await exchange({ code: got.code, verifier: random(32) })).body).toEqual({ error: "invalid_grant" });
    const fresh = await code();
    expect((await exchange(fresh)).status).toBe(200);
    expect((await exchange(fresh)).body).toEqual({ error: "invalid_grant" });
  });

  it("changes the next id_token in exactly each switch's way", async () => {
    expect((await idToken("wrong_iss")).claims["iss"]).toBe(`${urls.issuer}/elsewhere`);
    expect((await idToken("wrong_aud")).claims["aud"]).toBe("another-client");
    const two = await idToken("second_aud_without_azp");
    expect(two.claims["aud"]).toEqual([fake.clientId, "another-client"]);
    expect(Object.hasOwn(two.claims, "azp")).toBe(false);
    const nonce = await idToken("wrong_nonce");
    expect(nonce.claims["nonce"]).not.toBe(nonce.nonce);
    expect((await idToken("expired")).claims["exp"]).toBeLessThan(NOW);
    expect((await idToken("iat_future")).claims["iat"]).toBeGreaterThan(NOW);
    expect((await idToken("long_sub")).claims["sub"]).toHaveLength(256);
    expect(Object.hasOwn((await idToken("missing_auth_time")).claims, "auth_time")).toBe(false);
    expect((await idToken("old_auth_time")).claims["auth_time"]).toBe(NOW - 3600);
    expect((await idToken("unknown_kid")).header["kid"]).toBe("not-in-the-set");
    expect((await idToken("no_kid")).header).toEqual({ alg: "RS256", typ: "JWT" });
    const none = await idToken("alg_none");
    expect(none.header["alg"]).toBe("none");
    expect(none.signature).toBe("");
    expect((await idToken("hs256")).header).toEqual({ alg: "HS256", typ: "JWT", kid: "rsa-1" });
    const good = await idToken();
    const bad = await idToken("bad_signature");
    expect(bad.signature).not.toBe(good.signature);
    fake.nextIdToken("no_id_token");
    const { body } = await exchange(await code());
    expect(Object.hasOwn(body, "id_token")).toBe(false);
    expect(typeof body["access_token"]).toBe("string");
    // The queue is empty again: the next token is a good one.
    expect((await idToken()).claims["iss"]).toBe(urls.issuer);
  });

  it("lays set claims over every id_token, and leaves out a claim set to undefined", async () => {
    fake.setIdTokenClaims({ auth_time: 12, nonce: undefined });
    const token = await idToken();
    expect(token.claims["auth_time"]).toBe(12);
    expect(Object.hasOwn(token.claims, "nonce")).toBe(false);
  });

  it("answers user-info for its access token, and each user-info switch once", async () => {
    const { body } = await exchange(await code());
    const ask = async () => fetch(urls.userinfoEndpoint, { headers: { authorization: `Bearer ${body["access_token"] as string}` } });
    expect(await (await ask()).json()).toMatchObject({ sub: "oidc-user-1", preferred_username: "grace", name: "Grace Hopper" });
    fake.failNext("userinfo", "other_sub");
    expect(((await (await ask()).json()) as { sub: string }).sub).toBe("oidc-user-1-other");
    fake.failNext("userinfo", "no_id");
    expect(Object.hasOwn((await (await ask()).json()) as object, "sub")).toBe(false);
    fake.failNext("userinfo", "unauthorized");
    expect((await ask()).status).toBe(401);
    expect((await fetch(urls.userinfoEndpoint, { headers: { authorization: "Bearer nope" } })).status).toBe(401);
  });

  it("fails the next JWKS request when told to, then serves the keys again", async () => {
    fake.failNext("jwks", "server_error");
    expect((await fetch(urls.jwksUri)).status).toBe(500);
    fake.failNext("jwks", "redirect");
    expect((await fetch(urls.jwksUri, { redirect: "manual" })).status).toBe(307);
    expect((await fetch(urls.jwksUri)).status).toBe(200);
  });
});
