// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 ARC-0007 TST-0058 TST-0059 REQ-0056 REQ-0033
// TST-0059, the secrets side: publicJwks() hands the key module the public set fromEnv validated, synchronously,
// as key members plus removeAfter where an entry has one, so the key module never reads the variable's text again.
// Every key is generated here.

import { beforeAll, describe, expect, it } from "vitest";

import { exportPrivateJwk, exportPublicJwk } from "../../src/crypto/ecdsa.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import { fromEnv } from "../../src/secrets/index.js";

let env: Record<string, string>;
let activePublic: Record<string, string>;
let retiringPublic: Record<string, string>;

async function newPair(): Promise<{ privateJwk: Record<string, string>; publicJwk: Record<string, string> }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { privateJwk: { ...(await exportPrivateJwk(pair.privateKey)) }, publicJwk: { ...(await exportPublicJwk(pair.publicKey)) } };
}

beforeAll(async () => {
  const active = await newPair();
  const retiring = await newPair();
  activePublic = active.publicJwk;
  retiringPublic = retiring.publicJwk;
  env = {
    EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)),
    EVO_AUTH_SIGNING_KEY: JSON.stringify(active.privateJwk),
    EVO_AUTH_PUBLIC_KEYS: JSON.stringify([
      { ...activePublic, kid: "stale", alg: "ES256", use: "sig" },
      { ...retiringPublic, removeAfter: 1_900_000_000 },
    ]),
  };
});

describe("publicJwks()", () => {
  it("returns the validated set with removeAfter where an entry has one, for the render and auth roles", () => {
    const expected = [activePublic, { ...retiringPublic, removeAfter: 1_900_000_000 }];
    expect(fromEnv(env, "render").publicJwks()).toEqual(expected);
    expect(fromEnv(env, "auth").publicJwks()).toEqual(expected);
  });

  it("keeps no kid, alg, use or other raw member, and no removeAfter key on an entry without one", () => {
    const [first] = fromEnv(env, "render").publicJwks();
    expect(Object.keys(first!).sort()).toEqual(["crv", "kty", "x", "y"]);
  });

  it("passes removeAfter through as written, leaving its check to the key module", () => {
    const odd = { ...env, EVO_AUTH_PUBLIC_KEYS: JSON.stringify([{ ...activePublic, removeAfter: "soon" }]) };
    expect(fromEnv(odd, "render").publicJwks()[0]!.removeAfter).toBe("soon");
  });

  it("is synchronous and returns the same frozen array of frozen entries on every call, for the render and auth roles", () => {
    for (const secrets of [fromEnv(env, "render"), fromEnv(env, "auth")]) {
      const set = secrets.publicJwks();
      expect(Array.isArray(set)).toBe(true);
      expect(secrets.publicJwks()).toBe(set);
      expect(Object.isFrozen(set)).toBe(true);
      for (const entry of set) expect(Object.isFrozen(entry)).toBe(true);
    }
  });

  it("agrees with publicKeys() on the key members of each entry", async () => {
    const secrets = fromEnv(env, "auth");
    const imported = await secrets.publicKeys();
    expect(secrets.publicJwks().map(({ kty, crv, x, y }) => ({ kty, crv, x, y }))).toEqual(imported.map((e) => e.jwk));
  });
});
