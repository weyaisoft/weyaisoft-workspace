// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0033 REQ-0056 TST-0058
// TST-0058: fromEnv reads the documented variables for each role, refuses weak or malformed ones by name and never
// by value, and hides everything it returns. Every key and secret is generated here; none is written down.
import { inspect } from "node:util";

import { beforeAll, describe, expect, it } from "vitest";

import { exportPrivateJwk, exportPublicJwk, jwkThumbprint } from "../../src/crypto/ecdsa.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import {
  type AuthSecrets,
  type SecretsEnv,
  SecretsError,
  fromEnv,
  isAuthSecrets,
  isProxySecrets,
  isRenderSecrets,
} from "../../src/secrets/index.js";

const MASTER = "EVO_AUTH_SECRET";
const PROXY = "EVO_AUTH_PROXY_SECRET";
const SIGNING = "EVO_AUTH_SIGNING_KEY";
const PUBLIC = "EVO_AUTH_PUBLIC_KEYS";
const GITHUB_ID = "EVO_AUTH_GITHUB_CLIENT_ID";
const GITHUB_SECRET = "EVO_AUTH_GITHUB_CLIENT_SECRET";

const secretOf = (bytes: number): string => base64urlEncode(randomBytes(bytes));

async function newKeyPair(): Promise<{ privateJwk: string; publicJwk: Record<string, string>; kid: string }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = await exportPrivateJwk(pair.privateKey);
  const publicJwk = { ...(await exportPublicJwk(pair.publicKey)) };
  return { privateJwk: JSON.stringify(privateJwk), publicJwk, kid: await jwkThumbprint(publicJwk) };
}

let active: Awaited<ReturnType<typeof newKeyPair>>;
let retiring: Awaited<ReturnType<typeof newKeyPair>>;
let complete: Record<string, string>;

beforeAll(async () => {
  active = await newKeyPair();
  retiring = await newKeyPair();
  complete = {
    [MASTER]: secretOf(32),
    [PROXY]: secretOf(32),
    [SIGNING]: active.privateJwk,
    // A retiring key carries removeAfter and a stale kid member; neither is read.
    [PUBLIC]: JSON.stringify([active.publicJwk, { ...retiring.publicJwk, kid: "stale", removeAfter: 1 }]),
    [GITHUB_ID]: secretOf(15),
    [GITHUB_SECRET]: secretOf(30),
  };
});

function envWith(changes: Record<string, string | undefined>): SecretsEnv {
  const env: Record<string, string | undefined> = { ...complete };
  for (const [name, value] of Object.entries(changes)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  return env;
}

/** Awaits a refusal and checks that it names every variable and contains none of the env's values. */
async function expectRefused(result: Promise<unknown>, names: string[], env: SecretsEnv): Promise<SecretsError> {
  const error = await result.then(
    () => {
      throw new Error("expected fromEnv to refuse");
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(SecretsError);
  const refusal = error as SecretsError;
  expect(refusal.issues.map((i) => i.variable).sort()).toEqual([...new Set(names)].sort());
  const text = `${refusal.message} ${String(refusal)} ${JSON.stringify(refusal.issues)} ${refusal.stack ?? ""}`;
  for (const name of names) expect(text).toContain(name);
  for (const value of Object.values(env)) {
    if (typeof value === "string" && value.length >= 8) expect(text).not.toContain(value);
  }
  return refusal;
}

describe("fromEnv with a complete environment", () => {
  it("role render returns the public key set only", async () => {
    const secrets = await fromEnv(complete, "render");
    expect(isRenderSecrets(secrets)).toBe(true);
    expect(secrets.publicKeys.map((k) => k.kid)).toEqual([active.kid, retiring.kid]);
    expect(secrets.publicKeys[1]!.jwk).toEqual({ kty: "EC", crv: "P-256", x: retiring.publicJwk.x, y: retiring.publicJwk.y });
    expect(secrets.publicKeys[0]!.key.type).toBe("public");
    for (const name of ["masterSecret", "signingKey", "signingKid", "proxySecret", "providerCredentials"]) {
      expect(name in secrets).toBe(false);
    }
  });

  it("role proxy returns the proxy secret only", async () => {
    const secrets = await fromEnv(complete, "proxy");
    expect(isProxySecrets(secrets)).toBe(true);
    expect(base64urlEncode(secrets.proxySecret)).toBe(complete[PROXY]);
    for (const name of ["masterSecret", "signingKey", "signingKid", "publicKeys", "providerCredentials"]) {
      expect(name in secrets).toBe(false);
    }
  });

  it("role auth returns every secret, and the proxy secret selects proxy mode", async () => {
    const secrets = await fromEnv(complete, "auth");
    expect(isAuthSecrets(secrets)).toBe(true);
    expect(base64urlEncode(secrets.masterSecret)).toBe(complete[MASTER]);
    expect(base64urlEncode(secrets.proxySecret!)).toBe(complete[PROXY]);
    expect(secrets.signingKey.type).toBe("private");
    expect(secrets.signingKey.extractable).toBe(false);
    expect(secrets.signingKid).toBe(active.kid);
    expect(secrets.publicKeys.map((k) => k.kid)).toEqual([active.kid, retiring.kid]);
    expect(secrets.providerCredentials("github")).toEqual({
      clientId: complete[GITHUB_ID],
      clientSecret: complete[GITHUB_SECRET],
    });
    expect(secrets.providerCredentials("google")).toBeNull();
  });

  it("role auth without the proxy secret is not in proxy mode", async () => {
    const secrets = await fromEnv(envWith({ [PROXY]: undefined }), "auth");
    expect(secrets.proxySecret).toBeNull();
  });

  it("roles render and proxy require only their own variable", async () => {
    await expect(fromEnv({ [PUBLIC]: complete[PUBLIC] }, "render")).resolves.toSatisfy(isRenderSecrets);
    await expect(fromEnv({ [PROXY]: complete[PROXY] }, "proxy")).resolves.toSatisfy(isProxySecrets);
  });

  it("returns a copy of each secret's bytes, so a caller cannot change the held value", async () => {
    const secrets = await fromEnv(complete, "auth");
    secrets.masterSecret.fill(0);
    secrets.proxySecret!.fill(0);
    expect(base64urlEncode(secrets.masterSecret)).toBe(complete[MASTER]);
    expect(base64urlEncode(secrets.proxySecret!)).toBe(complete[PROXY]);
  });
});

describe("fromEnv refuses a missing or faulty variable by name, never by value", () => {
  it("refuses each role's missing variable", async () => {
    await expectRefused(fromEnv(envWith({ [PUBLIC]: undefined }), "render"), [PUBLIC], complete);
    await expectRefused(fromEnv(envWith({ [PROXY]: undefined }), "proxy"), [PROXY], complete);
    for (const name of [MASTER, SIGNING, PUBLIC]) {
      await expectRefused(fromEnv(envWith({ [name]: undefined }), "auth"), [name], complete);
    }
  });

  it("names every faulty variable in one refusal", async () => {
    const env = envWith({ [MASTER]: undefined, [SIGNING]: "{}" });
    await expectRefused(fromEnv(env, "auth"), [MASTER, SIGNING], env);
  });

  it.each([
    ["not base64url (standard alphabet)", () => `${secretOf(32).slice(0, 42)}+`],
    ["not base64url (padded)", () => `${secretOf(32)}=`],
    ["31 bytes", () => secretOf(31)],
  ])("refuses a master secret that is %s", async (_, make) => {
    const env = envWith({ [MASTER]: make() });
    await expectRefused(fromEnv(env, "auth"), [MASTER], env);
  });

  it("accepts a master secret of exactly 32 bytes", async () => {
    const value = secretOf(32);
    const secrets = await fromEnv(envWith({ [MASTER]: value }), "auth");
    expect(secrets.masterSecret.length).toBe(32);
    expect(base64urlEncode(secrets.masterSecret)).toBe(value);
  });

  it.each([
    ["not base64url", () => `${secretOf(32).slice(0, 42)}/`],
    ["31 bytes", () => secretOf(31)],
  ])("refuses a proxy secret that is %s, in roles proxy and auth", async (_, make) => {
    const env = envWith({ [PROXY]: make() });
    await expectRefused(fromEnv(env, "proxy"), [PROXY], env);
    await expectRefused(fromEnv(env, "auth"), [PROXY], env);
  });

  it("refuses an empty proxy secret in role auth rather than leaving proxy mode off", async () => {
    const env = envWith({ [PROXY]: "" });
    await expectRefused(fromEnv(env, "auth"), [PROXY], complete);
  });

  it("accepts a proxy secret of exactly 32 bytes in roles proxy and auth", async () => {
    const value = secretOf(32);
    const env = envWith({ [PROXY]: value });
    expect(base64urlEncode((await fromEnv(env, "proxy")).proxySecret)).toBe(value);
    expect(base64urlEncode((await fromEnv(env, "auth")).proxySecret!)).toBe(value);
  });

  it("role auth refuses a proxy secret equal to the master secret, naming both and neither value", async () => {
    const env = envWith({ [PROXY]: complete[MASTER] });
    const refusal = await expectRefused(fromEnv(env, "auth"), [PROXY], env);
    expect(refusal.message).toContain(MASTER);
    // Role proxy cannot see the master secret; evo-auth check reports the pair there.
    await expect(fromEnv(env, "proxy")).resolves.toSatisfy(isProxySecrets);
  });

  it.each([
    ["not JSON", () => "{not json"],
    ["a public JWK", () => JSON.stringify(active.publicJwk)],
    ["a key on another curve", () => JSON.stringify({ ...JSON.parse(active.privateJwk), crv: "P-384" })],
  ])("refuses a signing key that is %s", async (_, make) => {
    const env = envWith({ [SIGNING]: make() });
    await expectRefused(fromEnv(env, "auth"), [SIGNING], env);
  });

  it("refuses a signing key whose public part is not in the public set", async () => {
    const env = envWith({ [PUBLIC]: JSON.stringify([retiring.publicJwk]) });
    const refusal = await expectRefused(fromEnv(env, "auth"), [SIGNING], env);
    expect(refusal.message).toContain(PUBLIC);
  });

  it.each([
    ["not JSON", () => "[{"],
    ["a JSON object, not a list", () => JSON.stringify(active.publicJwk)],
    ["an empty list", () => "[]"],
    ["a list holding a private key", () => JSON.stringify([JSON.parse(active.privateJwk)])],
    ["a list holding a malformed key", () => JSON.stringify([active.publicJwk, { kty: "EC", crv: "P-256", x: "AA" }])],
  ])("refuses a public set that is %s, in roles render and auth", async (_, make) => {
    const env = envWith({ [PUBLIC]: make() });
    await expectRefused(fromEnv(env, "render"), [PUBLIC], env);
    await expectRefused(fromEnv(env, "auth"), [PUBLIC], env);
  });

  it("loads a provider only when both of its variables are present", async () => {
    const without = await fromEnv(envWith({ [GITHUB_ID]: undefined, [GITHUB_SECRET]: undefined }), "auth");
    expect(without.providerCredentials("github")).toBeNull();
    const idOnly = envWith({ [GITHUB_SECRET]: undefined });
    await expectRefused(fromEnv(idOnly, "auth"), [GITHUB_SECRET], idOnly);
    const secretOnly = envWith({ [GITHUB_ID]: undefined });
    await expectRefused(fromEnv(secretOnly, "auth"), [GITHUB_ID], secretOnly);
    const empty = envWith({ [GITHUB_SECRET]: "" });
    await expectRefused(fromEnv(empty, "auth"), [GITHUB_SECRET], complete);
  });

  it("refuses a value that is not a string and never reads an inherited property", async () => {
    const env = { ...complete, [MASTER]: 42 } as unknown as SecretsEnv;
    await expectRefused(fromEnv(env, "auth"), [MASTER], complete);
    const inherited = Object.assign(Object.create({ [PROXY]: complete[PROXY] }) as object, {}) as SecretsEnv;
    await expectRefused(fromEnv(inherited, "proxy"), [PROXY], complete);
  });

  it("refuses an unknown role and an env that is not an object", async () => {
    await expect(fromEnv(complete, "admin" as "auth")).rejects.toThrow("fromEnv: role must be render, proxy or auth");
    await expect(fromEnv(null as unknown as SecretsEnv, "auth")).rejects.toThrow("fromEnv: env must be an object");
  });
});

describe("the secrets objects", () => {
  it("are frozen and print [redacted] through JSON, toString and inspect", async () => {
    for (const role of ["render", "proxy", "auth"] as const) {
      const secrets = await fromEnv(complete, role as "auth");
      expect(Object.isFrozen(secrets)).toBe(true);
      const printed = [
        JSON.stringify(secrets),
        JSON.stringify({ secrets }),
        String(secrets),
        `${secrets}`,
        inspect(secrets),
        inspect({ secrets }, { depth: 5, showHidden: true }),
      ];
      expect(printed).toEqual([
        '"[redacted]"',
        '{"secrets":"[redacted]"}',
        "[redacted]",
        "[redacted]",
        "[redacted]",
        "{ secrets: [redacted] }",
      ]);
    }
  });

  it("let no spread, Object.entries or structuredClone copy a value out", async () => {
    const secrets: AuthSecrets = await fromEnv(complete, "auth");
    expect(Object.keys({ ...secrets })).toEqual([]);
    expect(Object.entries(secrets)).toEqual([]);
    expect(Reflect.ownKeys(secrets)).toEqual([]);
    expect(Object.keys(structuredClone(secrets) as object)).toEqual([]);
  });

  it("are refused by every other role's guard", async () => {
    const render = await fromEnv(complete, "render");
    const proxy = await fromEnv(complete, "proxy");
    const auth = await fromEnv(complete, "auth");
    expect([isRenderSecrets(render), isRenderSecrets(proxy), isRenderSecrets(auth)]).toEqual([true, false, false]);
    expect([isProxySecrets(render), isProxySecrets(proxy), isProxySecrets(auth)]).toEqual([false, true, false]);
    expect([isAuthSecrets(render), isAuthSecrets(proxy), isAuthSecrets(auth)]).toEqual([false, false, true]);
  });

  it("cannot be forged by a look-alike, the prototype or the constructor", async () => {
    const auth = await fromEnv(complete, "auth");
    const prototype = Object.getPrototypeOf(auth) as object;
    const lookAlike = {
      masterSecret: auth.masterSecret,
      signingKey: auth.signingKey,
      signingKid: auth.signingKid,
      publicKeys: auth.publicKeys,
      proxySecret: null,
      providerCredentials: () => null,
    };
    for (const forged of [lookAlike, Object.create(prototype) as object, { ...auth }, structuredClone(auth), null, "x"]) {
      expect(isAuthSecrets(forged)).toBe(false);
      expect(isRenderSecrets(forged)).toBe(false);
      expect(isProxySecrets(forged)).toBe(false);
    }
    const Constructor = prototype.constructor as new (...args: unknown[]) => unknown;
    expect(() => new Constructor(Symbol("evo-auth secrets"), {})).toThrow("secrets objects are made only by fromEnv");
    expect(Object.isFrozen(prototype)).toBe(true);
  });
});
