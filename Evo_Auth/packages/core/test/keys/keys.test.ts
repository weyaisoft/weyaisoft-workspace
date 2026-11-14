// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 ARC-0007 TST-0059
// TST-0059: key loading, the published key set and the rotation plan follow ARC-0007 and never expose a private key.
// Every key is generated here; refusals are checked to carry no key material.

import { beforeAll, describe, expect, it } from "vitest";

import { exportPrivateJwk, exportPublicJwk, jwkThumbprint } from "../../src/crypto/ecdsa.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import {
  JWKS_CACHE_CONTROL,
  KeysError,
  type PublicKeyRecord,
  type PublicKeySet,
  activate,
  buildJwks,
  isKeyLive,
  jwksBody,
  jwksDataUri,
  loadSigningKey,
  publicSetOf,
  readPublicSet,
  requireActiveKidPublished,
  retiringRemoveAfter,
  rotate,
  serializePublicSet,
} from "../../src/keys/index.js";
import { SecretsError, fromEnv } from "../../src/secrets/index.js";

interface Pair {
  privateJwk: Record<string, string>;
  publicJwk: Record<string, string>;
  kid: string;
}

async function newPair(): Promise<Pair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = { ...(await exportPrivateJwk(pair.privateKey)) };
  const publicJwk = { ...(await exportPublicJwk(pair.publicKey)) };
  return { privateJwk, publicJwk, kid: await jwkThumbprint(publicJwk) };
}

const TIMES = { accessToken: { lifetimeSeconds: 300 }, clockSkewSeconds: 5 };
const NOW = 1_800_000_000;

let a: Pair;
let b: Pair;
let c: Pair;
const MASTER = base64urlEncode(randomBytes(32));

beforeAll(async () => {
  [a, b, c] = await Promise.all([newPair(), newPair(), newPair()]);
});

function authEnv(signing: Pair, publicKeys: unknown[]): Record<string, string> {
  return {
    EVO_AUTH_SECRET: MASTER,
    EVO_AUTH_SIGNING_KEY: JSON.stringify(signing.privateJwk),
    EVO_AUTH_PUBLIC_KEYS: JSON.stringify(publicKeys),
  };
}

/** A refusal is a KeysError (or the given class) whose message holds none of the keys' private or public members. */
function expectRefusal(run: () => unknown, pattern: RegExp, type: new (...args: never[]) => Error = KeysError): void {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(type);
  const message = (caught as Error).message;
  expect(message).toMatch(pattern);
  for (const pair of [a, b, c]) {
    for (const value of [pair.privateJwk.d!, pair.publicJwk.x!, pair.publicJwk.y!]) expect(message).not.toContain(value);
  }
}

describe("loading the keys", () => {
  it("loads a valid pair, with the kid recomputed from the key", async () => {
    const secrets = fromEnv(authEnv(a, [a.publicJwk]), "auth");
    const entry = await loadSigningKey(secrets);
    expect(entry.kid).toBe(a.kid);
    expect(entry.key.type).toBe("private");
  });

  it("ignores a kid field that disagrees with the thumbprint", async () => {
    const secrets = fromEnv(
      authEnv(a, [{ ...a.publicJwk, kid: b.kid }, { ...b.publicJwk, kid: "not-a-thumbprint", removeAfter: NOW }]),
      "auth",
    );
    expect((await loadSigningKey(secrets)).kid).toBe(a.kid);
    expect(buildJwks(publicSetOf(secrets)).keys.map((k) => k.kid)).toEqual([a.kid, b.kid]);
    expect(buildJwks(readPublicSet([{ ...a.publicJwk, kid: "attacker-chosen" }])).keys[0]!.kid).toBe(a.kid);
  });

  it("refuses a configuration whose recomputed active kid is missing from the public set", () => {
    // fromEnv already refuses it at the call, naming the variable.
    expectRefusal(() => fromEnv(authEnv(a, [b.publicJwk]), "auth"), /EVO_AUTH_SIGNING_KEY/, SecretsError);
    // The loader's own check over recomputed kids, the invariant of ARC-0007.
    expectRefusal(
      () => requireActiveKidPublished(a.kid, [b.kid, c.kid]),
      new RegExp(`^EVO_AUTH_SIGNING_KEY: its recomputed kid ${a.kid} is not in EVO_AUTH_PUBLIC_KEYS$`),
    );
    expect(() => requireActiveKidPublished(a.kid, [b.kid, a.kid])).not.toThrow();
  });

  it("refuses an object that is not the auth-role object", async () => {
    const render = fromEnv({ EVO_AUTH_PUBLIC_KEYS: JSON.stringify([a.publicJwk]) }, "render");
    await expect(loadSigningKey(render as never)).rejects.toThrow(TypeError);
    expect(() => publicSetOf({ publicJwks: () => [a.publicJwk] } as never)).toThrow(TypeError);
  });
});

describe("the JWKS body and the data URI", () => {
  it("hold exactly kty, crv, x, y and the recomputed kid of each reduced entry, with nothing else from the raw variable", () => {
    const raw = [
      { ...a.publicJwk, kid: "stale", alg: "ES256", use: "sig" },
      { ...b.publicJwk, alg: "ES256", use: "sig", removeAfter: NOW + 600 },
    ];
    const secrets = fromEnv(authEnv(a, raw), "auth");
    const body = JSON.parse(jwksBody(publicSetOf(secrets))) as { keys: Record<string, string>[] };
    expect(body).toEqual({
      keys: [
        { kty: "EC", crv: "P-256", x: a.publicJwk.x, y: a.publicJwk.y, kid: a.kid },
        { kty: "EC", crv: "P-256", x: b.publicJwk.x, y: b.publicJwk.y, kid: b.kid },
      ],
    });
    for (const key of body.keys) expect(Object.keys(key).sort()).toEqual(["crv", "kid", "kty", "x", "y"]);

    // The render role publishes the same body.
    const render = fromEnv({ EVO_AUTH_PUBLIC_KEYS: JSON.stringify(raw) }, "render");
    expect(jwksBody(publicSetOf(render))).toBe(jwksBody(publicSetOf(secrets)));
  });

  it("builds the data URI from a decorated set with exactly kty, crv, x, y and the recomputed kid of each entry", () => {
    // The first entry's kid field is another key's real thumbprint, so only recomputing it gives the right one.
    const raw = [
      { ...a.publicJwk, kid: b.kid, alg: "ES256", use: "sig" },
      { ...b.publicJwk, alg: "ES256", use: "sig", removeAfter: NOW + 600 },
    ];
    const prefix = "data:text/plain;charset=utf-8;base64,";
    const expectedKeys = [
      { kty: "EC", crv: "P-256", x: a.publicJwk.x, y: a.publicJwk.y, kid: a.kid },
      { kty: "EC", crv: "P-256", x: b.publicJwk.x, y: b.publicJwk.y, kid: b.kid },
    ];
    const render = fromEnv({ EVO_AUTH_PUBLIC_KEYS: JSON.stringify(raw) }, "render");
    for (const secrets of [fromEnv(authEnv(a, raw), "auth"), render]) {
      const uri = jwksDataUri(publicSetOf(secrets));
      expect(uri.startsWith(prefix)).toBe(true);
      const decoded = JSON.parse(atob(uri.slice(prefix.length))) as { keys: Record<string, string>[] };
      expect(Object.keys(decoded)).toEqual(["keys"]);
      expect(decoded.keys).toEqual(expectedKeys);
      for (const key of decoded.keys) expect(Object.keys(key).sort()).toEqual(["crv", "kid", "kty", "x", "y"]);
      expect(atob(uri.slice(prefix.length))).not.toMatch(/removeAfter|"alg"|"use"/);
    }
  });

  it("builds the data URI as standard base64 of the JWKS body, synchronously", () => {
    const set = publicSetOf(fromEnv({ EVO_AUTH_PUBLIC_KEYS: JSON.stringify([a.publicJwk, b.publicJwk]) }, "render"));
    const uri = jwksDataUri(set);
    const prefix = "data:text/plain;charset=utf-8;base64,";
    expect(uri.startsWith(prefix)).toBe(true);
    const payload = uri.slice(prefix.length);
    expect(payload).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(atob(payload)).toBe(jwksBody(set));
  });

  it("exports the route's Cache-Control value", () => {
    expect(JWKS_CACHE_CONTROL).toBe("public, max-age=300");
  });

  it("refuses a set with a private member, by entry and never by value", () => {
    // fromEnv refuses it at the call.
    expectRefusal(() => fromEnv({ EVO_AUTH_PUBLIC_KEYS: JSON.stringify([a.privateJwk]) }, "render"), /EVO_AUTH_PUBLIC_KEYS: entry 0/, SecretsError);
    // A set handed to the key module directly is refused too, never published with the member dropped.
    const withPrivate = [b.publicJwk, a.privateJwk] as unknown as PublicKeySet;
    for (const build of [buildJwks, jwksBody, jwksDataUri, serializePublicSet]) {
      expectRefusal(() => build(withPrivate), /^EVO_AUTH_PUBLIC_KEYS: entry 1 holds the private member d/);
    }
  });

  it("refuses any member outside the named list, a malformed key, a bad removeAfter, a duplicate and an empty set", () => {
    const cases: [unknown, RegExp][] = [
      [[{ ...a.publicJwk, alg: "ES256" }], /entry 0 has the member "alg"/],
      [[a.publicJwk, { ...b.publicJwk, p: "x" }], /entry 1 has the member "p"/],
      [[{ ...a.publicJwk, crv: "P-384" }], /entry 0 is not an ES256 public JWK/],
      [["text"], /entry 0 is not a JSON object/],
      [[{ ...a.publicJwk, removeAfter: "soon" }], /entry 0 has a removeAfter that is not a whole number/],
      [[{ ...a.publicJwk, removeAfter: 1.5 }], /entry 0 has a removeAfter that is not a whole number/],
      [[a.publicJwk, b.publicJwk, { ...a.publicJwk, removeAfter: NOW }], new RegExp(`entries 0 and 2 are the same key \\(kid ${a.kid}\\)`)],
      [[], /lists no key/],
      [{}, /is not a list of public keys/],
    ];
    for (const [set, pattern] of cases) expectRefusal(() => buildJwks(set as PublicKeySet), pattern);
    // fromEnv passes removeAfter through unchecked, so the key module refuses it from a secrets object too.
    const odd = fromEnv({ EVO_AUTH_PUBLIC_KEYS: JSON.stringify([{ ...a.publicJwk, removeAfter: "soon" }]) }, "render");
    expectRefusal(() => publicSetOf(odd), /^EVO_AUTH_PUBLIC_KEYS: entry 0 has a removeAfter/);
  });
});

describe("the rotation plan", () => {
  it("rotate adds the new public key and leaves signing on the old key", async () => {
    const before = publicSetOf(fromEnv(authEnv(a, [a.publicJwk]), "auth"));
    const after = rotate(before, b.publicJwk);
    expect(after).toEqual([a.publicJwk, b.publicJwk]);
    expect(before).toEqual([a.publicJwk]);

    // The signing key is unchanged: the old key still loads against the new set, and both kids are published.
    const secrets = fromEnv(authEnv(a, JSON.parse(serializePublicSet(after)) as unknown[]), "auth");
    expect((await loadSigningKey(secrets)).kid).toBe(a.kid);
    expect(buildJwks(after).keys.map((k) => k.kid)).toEqual([a.kid, b.kid]);
  });

  it("rotate refuses a private key, an extra member and a key already in the set", () => {
    const set = readPublicSet([a.publicJwk]);
    expectRefusal(() => rotate(set, b.privateJwk), /^the new public key: it holds the private member d/);
    expectRefusal(() => rotate(set, { ...b.publicJwk, removeAfter: NOW }), /has the member "removeAfter"/);
    expectRefusal(() => rotate(set, a.publicJwk), new RegExp(`is already in EVO_AUTH_PUBLIC_KEYS \\(kid ${a.kid}\\)`));
    // A kid field on the new key is ignored.
    expect(buildJwks(rotate(set, { ...b.publicJwk, kid: a.kid })).keys[1]!.kid).toBe(b.kid);
  });

  it("activate switches signing to the staged key and keeps the old key until removeAfter", async () => {
    const rotated = rotate(readPublicSet([a.publicJwk]), b.publicJwk);
    const { signingKey, publicSet } = activate(rotated, b.privateJwk, a.kid, NOW, TIMES);

    expect(await jwkThumbprint(signingKey)).toBe(b.kid);
    expect(signingKey).toEqual(b.privateJwk);
    expect(publicSet).toEqual([{ ...a.publicJwk, removeAfter: NOW + 300 + 5 + 300 }, b.publicJwk]);

    // fromEnv accepts what the plan writes, and the loader then signs with the new kid.
    const env = {
      EVO_AUTH_SECRET: MASTER,
      EVO_AUTH_SIGNING_KEY: JSON.stringify(signingKey),
      EVO_AUTH_PUBLIC_KEYS: serializePublicSet(publicSet),
    };
    const secrets = fromEnv(env, "auth");
    expect((await loadSigningKey(secrets)).kid).toBe(b.kid);
    expect(publicSetOf(secrets)).toEqual(publicSet);
    expect(jwksBody(publicSetOf(secrets))).not.toContain("removeAfter");
  });

  it("activate computes removeAfter as now plus the token lifetime, the skew and the 300-second cache", () => {
    expect(retiringRemoveAfter(NOW, TIMES)).toBe(NOW + 605);
    expect(retiringRemoveAfter(NOW, { accessToken: { lifetimeSeconds: 900 }, clockSkewSeconds: 60 })).toBe(NOW + 1260);
  });

  it("activate drops public keys whose removeAfter has passed and keeps the rest", () => {
    const set = readPublicSet([
      { ...c.publicJwk, removeAfter: NOW - 1 },
      a.publicJwk,
      b.publicJwk,
    ]);
    expect(activate(set, b.privateJwk, a.kid, NOW, TIMES).publicSet).toEqual([
      { ...a.publicJwk, removeAfter: NOW + 605 },
      b.publicJwk,
    ]);
    const unexpired = readPublicSet([{ ...c.publicJwk, removeAfter: NOW }, a.publicJwk, b.publicJwk]);
    expect(activate(unexpired, b.privateJwk, a.kid, NOW, TIMES).publicSet[0]).toEqual({ ...c.publicJwk, removeAfter: NOW });
  });

  it("isKeyLive drops a key whose removeAfter is earlier than now and keeps one equal to now or without removeAfter", () => {
    const [plain] = readPublicSet([a.publicJwk]);
    const withRemoveAfter = (removeAfter: number): PublicKeyRecord => ({ ...plain!, removeAfter });
    expect(isKeyLive(withRemoveAfter(NOW - 1), NOW)).toBe(false);
    expect(isKeyLive(withRemoveAfter(NOW), NOW)).toBe(true);
    expect(isKeyLive(withRemoveAfter(NOW + 1), NOW)).toBe(true);
    expect(isKeyLive(plain!, NOW)).toBe(true);
  });

  it("activate rolls back to a previous key that is still published, clearing its removeAfter", () => {
    const after = activate(rotate(readPublicSet([a.publicJwk]), b.publicJwk), b.privateJwk, a.kid, NOW, TIMES).publicSet;
    const back = activate(after, a.privateJwk, b.kid, NOW + 10, TIMES);
    expect(back.publicSet).toEqual([a.publicJwk, { ...b.publicJwk, removeAfter: NOW + 10 + 605 }]);
  });

  it("activate refuses a staged key that is not published, not private, or the key being retired, and an unknown kid", () => {
    const set = readPublicSet([a.publicJwk, b.publicJwk]);
    expectRefusal(() => activate(set, c.privateJwk, a.kid, NOW, TIMES), new RegExp(`^the staged key: \\(kid ${c.kid}\\) is not in EVO_AUTH_PUBLIC_KEYS; run rotate first$`));
    expectRefusal(() => activate(set, b.publicJwk, a.kid, NOW, TIMES), /^the staged key: is not an ES256 private JWK/);
    expectRefusal(() => activate(set, { ...b.privateJwk, alg: "ES256" }, a.kid, NOW, TIMES), /has the member "alg"/);
    expectRefusal(() => activate(set, b.privateJwk, b.kid, NOW, TIMES), /^the staged key: is the key being retired$/);
    expectRefusal(() => activate(set, b.privateJwk, c.kid, NOW, TIMES), /^retiringKid: names no key in EVO_AUTH_PUBLIC_KEYS$/);
    expectRefusal(() => activate([a.privateJwk] as never, b.privateJwk, a.kid, NOW, TIMES), /entry 0 holds the private member d/);
  });

  it("activate refuses a now or lifetime that is not whole seconds, naming the argument", () => {
    const set = readPublicSet([a.publicJwk, b.publicJwk]);
    expect(() => activate(set, b.privateJwk, a.kid, 1.5, TIMES)).toThrow(/now must be a whole number/);
    expect(() => activate(set, b.privateJwk, a.kid, NOW, { ...TIMES, clockSkewSeconds: -1 })).toThrow(/clockSkewSeconds/);
    expect(() => activate(set, b.privateJwk, a.kid, NOW, {} as never)).toThrow(/accessToken.lifetimeSeconds/);
  });

  it("returns frozen values and leaves its inputs unchanged", () => {
    const set = readPublicSet([a.publicJwk, b.publicJwk]);
    const result = activate(set, b.privateJwk, a.kid, NOW, TIMES);
    expect(Object.isFrozen(result.publicSet)).toBe(true);
    expect(Object.isFrozen(result.signingKey)).toBe(true);
    expect(set).toEqual([a.publicJwk, b.publicJwk]);
  });
});
