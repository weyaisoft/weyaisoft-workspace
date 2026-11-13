// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0097 BRN-0098 REQ-0126 TST-0122
// TST-0122: two createAuth instances in one process, each with its own validated config (different publicUrl and
// appId), its own secrets and signing key, and its own in-memory storage, share no sessions, rate limits or keys. A
// session cookie, a refresh value and an access token made by one are refused by the other; filling a rate-limit bucket
// on one leaves the other's untouched; each JWKS lists only its own key, and neither verifies the other's token. Both
// instances see the same client address and the same cookie names, so only what is per instance keeps them apart.
// Every key and secret is generated here.

import { describe, expect, it } from "vitest";

import { exportPrivateJwk, exportPublicJwk, jwkThumbprint } from "../../src/crypto/ecdsa.js";
import { base64urlDecode } from "../../src/crypto/encoding.js";
import { publicSetOf } from "../../src/keys/index.js";
import { fromEnv } from "../../src/secrets/index.js";
import { createGetAuth } from "../../src/server/index.js";
import { createAccessTokenVerifier } from "../../src/tokens/index.js";
import { Browser, type World, authorize, createWorld, expectRefusal, expectSignedIn, request, snapshot } from "../handler/support.js";

interface App {
  readonly world: World;
  readonly origin: string;
  readonly base: string;
  readonly kid: string;
}

/** One instance: its own publicUrl, appId, signing key, master secret, provider secret, clock and storage. */
async function app(origin: string, appId: string, config: Record<string, unknown> = {}): Promise<App> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicJwk = await exportPublicJwk(pair.publicKey);
  const world = await createWorld({
    config: { publicUrl: `${origin}/auth`, appId, ...config },
    env: {
      EVO_AUTH_SIGNING_KEY: JSON.stringify(await exportPrivateJwk(pair.privateKey)),
      EVO_AUTH_PUBLIC_KEYS: JSON.stringify([publicJwk]),
    },
  });
  // getAuth reads the real clock, so each instance's clock starts at the real time.
  world.clock.set(Date.now());
  return { world, origin, base: `${origin}/auth`, kid: await jwkThumbprint(publicJwk) };
}

async function twoApps(config: Record<string, unknown> = {}): Promise<[App, App]> {
  return [await app("https://one.example.com", "app-one", config), await app("https://two.example.com", "app-two", config)];
}

/** Signs a new user in on `target` through its own handler and its fake GitHub; returns the browser holding the cookies. */
async function signIn(target: App): Promise<Browser> {
  const browser = new Browser(target.world);
  const started = await browser.send(`${target.base}/github/start`);
  expect(started.status).toBe(302);
  const done = await browser.send(await authorize(started.headers.get("location") as string));
  expect(done.status).toBe(303);
  expect(browser.jar.get(target.world.cookies.names.session)).toBeDefined();
  return browser;
}

function verifierOf(target: App) {
  const { world } = target;
  return createAccessTokenVerifier(world.config, publicSetOf(world.secrets), { clock: () => world.clock.now() });
}

function kidOf(token: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(token.split(".")[0] as string) as Uint8Array)).kid;
}

describe("TST-0122: two instances in one process", () => {
  it("are what they claim to be: different issuer, audience and signing key, the same cookie names", async () => {
    const [one, two] = await twoApps();
    expect(one.world.config.publicUrl).not.toBe(two.world.config.publicUrl);
    expect(one.world.config.appId).toBe("app-one");
    expect(two.world.config.appId).toBe("app-two");
    expect(one.kid).not.toBe(two.kid);
    expect(one.world.cookies.names).toEqual(two.world.cookies.names);
  });

  it("refuse each other's session cookie: the other's getAuth does not render signed in", async () => {
    const [one, two] = await twoApps();
    const browser = await signIn(one);
    const page = (target: App) =>
      createGetAuth(target.world.config, fromEnv(target.world.env, "render"))(new Request(`${target.origin}/dashboard`, { headers: { cookie: browser.header() as string } }));
    expect((await page(one)).state).toBe("signed-in");
    expect((await page(two)).state).not.toBe("signed-in");
  });

  it("refuse each other's refresh value: POST /token answers invalid_refresh and the other's storage is unchanged", async () => {
    const [one, two] = await twoApps();
    const browser = await signIn(one);
    await signIn(two);
    const before = snapshot(two.world);
    const response = await two.world.handle(request(two.world, `${two.base}/token`, { method: "POST", origin: two.origin, cookie: browser.header() }));
    await expectRefusal(response, 401, "invalid_refresh");
    expect(snapshot(two.world)).toBe(before);
    // The value still works where it was made.
    const own = await one.world.handle(request(one.world, `${one.base}/token`, { method: "POST", origin: one.origin, cookie: browser.header() }));
    expectSignedIn(one.world, own);
  });

  it("refuse each other's access token: a Bearer request answers unauthenticated, and neither verifier accepts the other's token", async () => {
    const [one, two] = await twoApps();
    const tokenOne = (await signIn(one)).accessToken();
    const tokenTwo = (await signIn(two)).accessToken();
    expect(kidOf(tokenOne)).toBe(one.kid);
    expect(kidOf(tokenTwo)).toBe(two.kid);
    await expectRefusal(await two.world.handle(request(two.world, `${two.base}/me`, { bearer: tokenOne })), 401, "unauthenticated");
    await expectRefusal(await one.world.handle(request(one.world, `${one.base}/me`, { bearer: tokenTwo })), 401, "unauthenticated");
    expect((await verifierOf(one).verifyAccessToken(tokenOne)).ok).toBe(true);
    expect((await verifierOf(two).verifyAccessToken(tokenTwo)).ok).toBe(true);
    expect(await verifierOf(two).verifyAccessToken(tokenOne)).toEqual({ ok: false, failure: "unknown_kid" });
    expect(await verifierOf(one).verifyAccessToken(tokenTwo)).toEqual({ ok: false, failure: "unknown_kid" });
  });

  it("keep their own rate limits: filling one's bucket leaves the other's untouched", async () => {
    const [one, two] = await twoApps({ rateLimits: { self_read: { limit: 1, windowSeconds: 600 } } });
    const tokenOne = (await signIn(one)).accessToken();
    const tokenTwo = (await signIn(two)).accessToken();
    const before = JSON.stringify(two.world.adapter.dump("rateLimits"));
    expect((await one.world.handle(request(one.world, `${one.base}/me`, { bearer: tokenOne }))).status).toBe(200);
    await expectRefusal(await one.world.handle(request(one.world, `${one.base}/me`, { bearer: tokenOne })), 429, "rate_limited");
    expect(JSON.stringify(two.world.adapter.dump("rateLimits"))).toBe(before);
    expect((await two.world.handle(request(two.world, `${two.base}/me`, { bearer: tokenTwo }))).status).toBe(200);
  });

  it("each publish a JWKS listing only their own key", async () => {
    const [one, two] = await twoApps();
    for (const [target, other] of [
      [one, two],
      [two, one],
    ] as const) {
      const response = await target.world.handle(request(target.world, `${target.base}/.well-known/jwks.json`));
      expect(response.status).toBe(200);
      const { keys } = (await response.json()) as { keys: { kid: string }[] };
      expect(keys.map((key) => key.kid)).toEqual([target.kid]);
      expect(keys.map((key) => key.kid)).not.toContain(other.kid);
    }
  });
});
