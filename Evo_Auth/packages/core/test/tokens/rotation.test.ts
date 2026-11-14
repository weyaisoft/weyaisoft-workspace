// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 TST-0006
// TST-0006: on the real key module, a token signed before a rotation verifies until its key's removeAfter has passed,
// tokens of the new key verify from the rotate step on, and a retired key stops verifying with unknown_kid. Each
// step builds its verifier from the public set as fromEnv and publicSetOf give it. Every key is generated here.

import { beforeAll, describe, expect, it } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import { exportPrivateJwk, exportPublicJwk, importSigningKey, jwkThumbprint } from "../../src/crypto/ecdsa.js";
import { base64urlDecode, base64urlEncode } from "../../src/crypto/encoding.js";
import { newJti, newSessionId, randomBytes } from "../../src/crypto/random.js";
import {
  KeysError,
  type PublicKeySet,
  activate,
  buildJwks,
  jwksBody,
  loadSigningKey,
  publicSetOf,
  requireActiveKidPublished,
  rotate,
  serializePublicSet,
} from "../../src/keys/index.js";
import { SecretsError, type SigningKeyEntry, fromEnv } from "../../src/secrets/index.js";
import { createAccessTokenSigner } from "../../src/tokens/sign.js";
import { createAccessTokenVerifier } from "../../src/tokens/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] });
const signer = createAccessTokenSigner(config);
const MASTER = base64urlEncode(randomBytes(32));
const T0 = 1_800_000_000;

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

function authSecrets(signing: unknown, publicKeys: string) {
  return fromEnv({ EVO_AUTH_SECRET: MASTER, EVO_AUTH_SIGNING_KEY: JSON.stringify(signing), EVO_AUTH_PUBLIC_KEYS: publicKeys }, "auth");
}

async function sign(key: SigningKeyEntry, issuedAtSeconds: number): Promise<string> {
  const { accessToken } = await signer.signAccessToken(key, {
    userId: "user_rotation",
    sessionId: newSessionId(),
    displayName: "Rotation Test",
    avatarUrl: null,
    expiresAt: (issuedAtSeconds + 86_400) * 1000,
    jti: newJti(),
    issuedAtMs: issuedAtSeconds * 1000,
  });
  return accessToken;
}

function kidOf(token: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(token.split(".")[0]) as Uint8Array)).kid;
}

/** A verifier on the given set whose clock the test moves, in whole seconds. */
function verifierAt(set: PublicKeySet, seconds: number) {
  const clock = { now: seconds };
  const verifier = createAccessTokenVerifier(config, set, { clock: () => clock.now * 1000 });
  return { clock, verify: (token: string) => verifier.verifyAccessToken(token) };
}

let a: Pair;
let b: Pair;
let c: Pair;

beforeAll(async () => {
  [a, b, c] = await Promise.all([newPair(), newPair(), newPair()]);
});

describe("TST-0006: the two-step rotation keeps old tokens valid until their key is removed", () => {
  it("runs generate, rotate, activate and removal in the documented order", async () => {
    // Key A alone: sign a token.
    const secrets0 = authSecrets(a.privateJwk, JSON.stringify([a.publicJwk]));
    const keyA = await loadSigningKey(secrets0);
    expect(keyA.kid).toBe(a.kid);
    const set0 = publicSetOf(secrets0);
    const tokenA = await sign(keyA, T0);
    expect(kidOf(tokenA)).toBe(a.kid);
    expect((await verifierAt(set0, T0).verify(tokenA)).ok).toBe(true);

    // Step one, keys rotate: the public set has A and B, B's private key is staged, A still signs.
    const set1Text = serializePublicSet(rotate(set0, b.publicJwk));
    const secrets1 = authSecrets(a.privateJwk, set1Text);
    expect((await loadSigningKey(secrets1)).kid).toBe(a.kid);
    const set1 = publicSetOf(secrets1);
    expect(buildJwks(set1).keys.map((k) => k.kid)).toEqual([a.kid, b.kid]);
    const staged: SigningKeyEntry = { key: await importSigningKey(b.privateJwk), kid: b.kid };
    const tokenBStaged = await sign(staged, T0 + 10);
    const step1 = verifierAt(set1, T0 + 10);
    expect((await step1.verify(tokenA)).ok).toBe(true);
    expect((await step1.verify(tokenBStaged)).ok).toBe(true);

    // Step two, keys activate: B signs, A gets removeAfter = now + lifetime + skew + 300.
    const activatedAt = T0 + 20;
    const activation = activate(set1, b.privateJwk, a.kid, activatedAt, config);
    const secrets2 = authSecrets(activation.signingKey, serializePublicSet(activation.publicSet));
    const keyB = await loadSigningKey(secrets2);
    expect(keyB.kid).toBe(b.kid);
    const set2 = publicSetOf(secrets2);
    const removeAfter = activatedAt + config.accessToken.lifetimeSeconds + config.clockSkewSeconds + 300;
    expect(set2.find((k) => k.x === a.publicJwk.x)?.removeAfter).toBe(removeAfter);
    const tokenB = await sign(keyB, activatedAt);
    expect(kidOf(tokenB)).toBe(b.kid);
    const step2 = verifierAt(set2, activatedAt);
    expect((await step2.verify(tokenA)).ok).toBe(true);
    expect((await step2.verify(tokenBStaged)).ok).toBe(true);
    expect((await step2.verify(tokenB)).ok).toBe(true);

    // The pre-rotation token keeps verifying until its own expiry (plus skew) while A is still published.
    step2.clock.now = T0 + 300 + config.clockSkewSeconds;
    expect((await step2.verify(tokenA)).ok).toBe(true);
    step2.clock.now += 1;
    expect(await step2.verify(tokenA)).toEqual({ ok: false, failure: "expired" });

    // The removeAfter edge, on one verifier whose cached A key must not outlive removeAfter. By removeAfter every
    // token A signed in normal use has expired (that is how removeAfter is chosen), so the edge is shown with a token
    // signed by A's key whose time claims are valid at removeAfter.
    const lateA = await sign(keyA, removeAfter - 100);
    step2.clock.now = removeAfter;
    expect((await step2.verify(lateA)).ok).toBe(true);
    step2.clock.now = removeAfter + 1;
    expect(await step2.verify(lateA)).toEqual({ ok: false, failure: "unknown_kid" });
    expect(await step2.verify(tokenA)).toEqual({ ok: false, failure: "unknown_kid" });
    const tokenBLate = await sign(keyB, removeAfter + 1);
    expect((await step2.verify(tokenBLate)).ok).toBe(true);

    // The next rotation's activate drops A from the variable itself: the set has B (retiring) and C only.
    const set3 = rotate(set2, c.publicJwk);
    const next = activate(set3, c.privateJwk, b.kid, removeAfter + 1, config);
    const secrets4 = authSecrets(next.signingKey, serializePublicSet(next.publicSet));
    const set4 = publicSetOf(secrets4);
    expect(buildJwks(set4).keys.map((k) => k.kid)).toEqual([b.kid, c.kid]);
    const step4 = verifierAt(set4, removeAfter + 1);
    expect(await step4.verify(lateA)).toEqual({ ok: false, failure: "unknown_kid" });
    expect((await step4.verify(tokenBLate)).ok).toBe(true);
  });

  it("refuses at the loader a signing key whose recomputed kid is not in the public set, naming the variable", async () => {
    const error = (() => {
      try {
        authSecrets(b.privateJwk, JSON.stringify([a.publicJwk]));
      } catch (e) {
        return e as Error;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(SecretsError);
    expect(error?.message).toMatch(/EVO_AUTH_SIGNING_KEY/);
    expect(error?.message).not.toContain(b.privateJwk.d);
    // fromEnv refuses first, so loadSigningKey's own check is reached through the function it calls.
    expect(() => requireActiveKidPublished(b.kid, [a.kid])).toThrow(KeysError);
    expect(() => requireActiveKidPublished(b.kid, [a.kid])).toThrow(/^EVO_AUTH_SIGNING_KEY: /);
  });

  it("ignores a kid field that disagrees with the thumbprint", async () => {
    const secrets = authSecrets({ ...a.privateJwk, kid: b.kid }, JSON.stringify([{ ...a.publicJwk, kid: "not-the-thumbprint" }]));
    const key = await loadSigningKey(secrets);
    expect(key.kid).toBe(a.kid);
    const set = publicSetOf(secrets);
    expect(set.every((k) => !("kid" in k))).toBe(true);
    expect(buildJwks(set).keys[0]?.kid).toBe(a.kid);
    const token = await sign(key, T0);
    expect(kidOf(token)).toBe(a.kid);
    expect((await verifierAt(set, T0).verify(token)).ok).toBe(true);
  });

  it("publishes a JWKS body with no removeAfter and no private member", () => {
    const set1 = rotate([{ kty: "EC", crv: "P-256", x: a.publicJwk.x as string, y: a.publicJwk.y as string }], b.publicJwk);
    const { publicSet } = activate(set1, b.privateJwk, a.kid, T0, config);
    expect(publicSet.some((k) => k.removeAfter !== undefined)).toBe(true);
    const body = jwksBody(publicSet);
    expect(body).not.toMatch(/removeAfter|"d"/);
    expect(body).not.toContain(b.privateJwk.d);
    for (const key of JSON.parse(body).keys) expect(Object.keys(key).sort()).toEqual(["crv", "kid", "kty", "x", "y"]);
  });
});
