// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049
// TST-0034, one public URL everywhere: the token's iss and aud, the callback URL the provider receives, the customJwt
// entry and the JWKS location all follow publicUrl and appId, for two different configs, and the invalid publicUrl
// forms are refused by the validator. And the auth-config and identity cases of TST-0049: authConfigProvider's entry
// returned synchronously, its data-URI JWKS equal to the JWKS route's body for the same environment with each key
// exactly kty, crv, x, y and kid, a token the handler signed verifying against it; getEvoIdentity with and without an
// identity, reading picture.

import { describe, expect, it } from "vitest";
import { validateConfig } from "@evo-auth/core";
import { authConfigProvider } from "../../src/client/index.js";
import { api } from "./app/_generated/api.js";
import { fromBase64url } from "./encoding.js";
import { createFakeGithub } from "./fake-github.js";
import { createWorld, decodeJwt, keys, send, signIn, useEnv, verifiesWith, type World } from "./support.js";

const DATA_URI_PREFIX = "data:text/plain;charset=utf-8;base64,";

function dataUriText(uri: string): string {
  expect(uri.startsWith(DATA_URI_PREFIX)).toBe(true);
  return new TextDecoder().decode(fromBase64url(uri.slice(DATA_URI_PREFIX.length).replaceAll("=", "")));
}

/** Signs in through the routes and returns the access token the session cookie holds. */
async function accessToken(world: World): Promise<string> {
  const { browser, response } = await signIn(world);
  expect(response.status).toBe(303);
  return browser.cookie("session") as string;
}

describe("one public URL everywhere", () => {
  for (const [label, overrides] of [
    ["the default basePath", { publicUrl: "https://app.example.com/auth", appId: "app-one" }],
    ["another origin, basePath and appId", { publicUrl: "https://login.example.org/sign", basePath: "/sign", appId: "app-two" }],
  ] as const) {
    it(`derives iss, aud, the callback URL, the customJwt entry and the JWKS location from publicUrl and appId (${label})`, async () => {
      const world = await createWorld({ config: overrides });
      const token = await accessToken(world);
      const { payload } = decodeJwt(token);
      expect(payload["iss"]).toBe(overrides.publicUrl);
      expect(payload["aud"]).toBe(overrides.appId);
      expect(world.fake.redirectUris).toEqual([`${overrides.publicUrl}/github/callback`]);

      const entry = authConfigProvider(world.config);
      expect(entry.issuer).toBe(payload["iss"]);
      expect(entry.applicationID).toBe(payload["aud"]);

      // The JWKS location is {publicUrl}/.well-known/jwks.json: the path under basePath the routes serve.
      const jwksPath = `${new URL(overrides.publicUrl).pathname}/.well-known/jwks.json`;
      const jwks = await send(world, jwksPath);
      expect(jwks.status).toBe(200);
      expect(dataUriText(entry.jwks)).toBe(await jwks.text());
    });
  }

  it("refuses a publicUrl with a query, a fragment or a path that differs from basePath", () => {
    const providers = [createFakeGithub().provider];
    for (const input of [
      { publicUrl: "https://app.example.com/auth?x=1" },
      { publicUrl: "https://app.example.com/auth#top" },
      { publicUrl: "https://app.example.com/other" },
      { publicUrl: "https://app.example.com/auth", basePath: "/sign" },
    ]) {
      expect(() => validateConfig({ ...input, providers })).toThrow(/publicUrl/);
    }
  });
});

describe("authConfigProvider", () => {
  it("returns the customJwt entry synchronously, its data-URI JWKS equal to the JWKS route's body, each key exactly kty, crv, x, y and kid", async () => {
    const world = await createWorld();
    const entry = authConfigProvider(world.config);
    expect(entry).not.toBeInstanceOf(Promise);
    expect(Object.keys(entry).sort()).toEqual(["algorithm", "applicationID", "issuer", "jwks", "type"]);
    expect(entry).toMatchObject({ type: "customJwt", issuer: world.config.publicUrl, applicationID: world.config.appId, algorithm: "ES256" });
    const text = dataUriText(entry.jwks);
    expect(text).toBe(await (await send(world, "/auth/.well-known/jwks.json")).text());
    const { keys: published } = JSON.parse(text) as { keys: Record<string, string>[] };
    expect(published).toHaveLength(1);
    for (const key of published) expect(Object.keys(key).sort()).toEqual(["crv", "kid", "kty", "x", "y"]);
    const { signing } = await keys();
    expect(JSON.stringify(entry).includes(signing.d)).toBe(false);
    expect(text.includes(signing.d)).toBe(false);
  });

  it("drops removeAfter from a retiring key and keeps both keys", async () => {
    const world = await createWorld();
    const retiring = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const { kty, crv, x, y } = (await crypto.subtle.exportKey("jwk", retiring.publicKey)) as Record<string, string>;
    const { publicJwk } = await keys();
    useEnv({ ...world.env.values, EVO_AUTH_PUBLIC_KEYS: JSON.stringify([publicJwk, { kty, crv, x, y, removeAfter: 4_102_444_800 }]) });
    const text = dataUriText(authConfigProvider(world.config).jwks);
    expect(text.includes("removeAfter")).toBe(false);
    const { keys: published } = JSON.parse(text) as { keys: Record<string, string>[] };
    expect(published.map((key) => key["x"])).toEqual([publicJwk.x, x]);
    for (const key of published) expect(Object.keys(key).sort()).toEqual(["crv", "kid", "kty", "x", "y"]);
  });

  it("gives a key set against which a token the handler signed verifies, the kid in its header naming the key", async () => {
    const world = await createWorld();
    const token = await accessToken(world);
    const { header } = decodeJwt(token);
    const { keys: published } = JSON.parse(dataUriText(authConfigProvider(world.config).jwks)) as { keys: Record<string, string>[] };
    const key = published.find((candidate) => candidate["kid"] === header["kid"]);
    expect(header["alg"]).toBe("ES256");
    expect(key).toBeDefined();
    expect(await verifiesWith(token, key as Record<string, string>)).toBe(true);
    // A changed token does not verify: the check is real.
    expect(await verifiesWith(`${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`, key as Record<string, string>)).toBe(false);
  });

  it("reads EVO_AUTH_PUBLIC_KEYS only through fromEnv, refusing it missing by name, and refuses a config validateConfig did not return", async () => {
    const world = await createWorld();
    expect(() => authConfigProvider({ ...world.config })).toThrow("createGetAuth: config must be the object validateConfig returned");
    useEnv({});
    expect(() => authConfigProvider(world.config)).toThrow(/EVO_AUTH_PUBLIC_KEYS/);
  });
});

describe("getEvoIdentity", () => {
  it("returns null when the request carries no identity", async () => {
    const world = await createWorld();
    expect(await world.t.query(api["functions"]?.["whoami"], {})).toBeNull();
  });

  it("returns the user id, session id, name and picture from the identity, under the claim names the real backend uses", async () => {
    const world = await createWorld();
    const { payload } = decodeJwt(await accessToken(world));
    // The identity Convex builds from a verified token (docs/spikes/convex.md, Q6): subject, issuer, and the custom
    // claims as written in the token, picture among them. convex-test hands the identity through as given.
    const identity = { subject: payload["sub"], issuer: payload["iss"], name: payload["name"], picture: payload["picture"], sid: payload["sid"], v: payload["v"] };
    const result = await world.t.withIdentity(identity).query(api["functions"]?.["whoami"], {});
    expect(result).toEqual({ userId: payload["sub"], sessionId: payload["sid"], name: "Ada Lovelace", picture: "https://avatars.example.com/ada.png" });
    expect(Object.keys(result as object).sort()).toEqual(["name", "picture", "sessionId", "userId"]);

    const noPicture = await world.t.withIdentity({ ...identity, picture: undefined }).query(api["functions"]?.["whoami"], {});
    expect((noPicture as { picture: unknown }).picture).toBeNull();
    // pictureUrl, which the Convex types declare, is not what is read.
    const typesOnly = await world.t.withIdentity({ ...identity, picture: undefined, pictureUrl: "https://elsewhere.example/p.png" }).query(api["functions"]?.["whoami"], {});
    expect((typesOnly as { picture: unknown }).picture).toBeNull();
  });

  it("refuses an identity without the sid claim, naming it", async () => {
    const world = await createWorld();
    await expect(world.t.withIdentity({ subject: "user-1", name: "Someone" }).query(api["functions"]?.["whoami"], {})).rejects.toThrow(
      "getEvoIdentity: the identity has no sid claim, so evo-auth did not issue its token",
    );
  });
});
