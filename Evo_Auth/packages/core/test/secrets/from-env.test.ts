// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0033 REQ-0056 TST-0058
// TST-0058: fromEnv reads the documented variables for each role, refuses weak or malformed ones by name and never
// by value, and hides everything it returns. fromEnv is synchronous and refuses every fault of shape; a key that is
// well formed but fails to import is refused on first use. Every key and secret is generated here.
import { inspect } from "node:util";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { ENV_VARIABLES } from "../../src/config/definition.js";
import { exportPrivateJwk, exportPublicJwk, jwkThumbprint } from "../../src/crypto/ecdsa.js";
import { base64urlDecode, base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import { bindProviderPattern, bindVariable } from "../../src/secrets/bind.js";
import {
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

interface KeyPair {
  privateJwk: Record<string, string>;
  publicJwk: Record<string, string>;
  kid: string;
}

async function newKeyPair(): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = { ...(await exportPrivateJwk(pair.privateKey)) };
  const publicJwk = { ...(await exportPublicJwk(pair.publicKey)) };
  return { privateJwk, publicJwk, kid: await jwkThumbprint(publicJwk) };
}

/** A key of the right shape whose point is (with overwhelming probability) not on P-256. */
function offCurveKey(): KeyPair {
  const publicJwk = { kty: "EC", crv: "P-256", x: secretOf(32), y: secretOf(32) };
  return { publicJwk, privateJwk: { ...publicJwk, d: secretOf(32) }, kid: "" };
}

let active: KeyPair;
let retiring: KeyPair;
let complete: Record<string, string>;

beforeAll(async () => {
  active = await newKeyPair();
  retiring = await newKeyPair();
  complete = {
    [MASTER]: secretOf(32),
    [PROXY]: secretOf(32),
    [SIGNING]: JSON.stringify(active.privateJwk),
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

/** Checks that a refusal names every variable and contains none of the env's values. */
function checkRefusal(error: unknown, names: string[], env: SecretsEnv): SecretsError {
  expect(error).toBeInstanceOf(SecretsError);
  const refusal = error as SecretsError;
  expect(refusal.issues.map((i) => i.variable).sort()).toEqual([...new Set(names)].sort());
  const text = `${refusal.message} ${String(refusal)} ${JSON.stringify(refusal.issues)} ${refusal.stack ?? ""}`;
  for (const name of names) expect(text).toContain(name);
  expectNoValues(text, env);
  return refusal;
}

/** Checks that text holds none of the env's values, nor the members of a JSON value such as a key's d, x and y. */
function expectNoValues(text: string, env: SecretsEnv): void {
  for (const value of Object.values(env)) {
    if (typeof value !== "string" || value.length < 8) continue;
    expect(text).not.toContain(value);
    for (const part of value.match(/[A-Za-z0-9_-]{16,}/g) ?? []) expect(text).not.toContain(part);
  }
}

/** Calls fromEnv synchronously and checks its refusal. */
function expectRefused(load: () => unknown, names: string[], env: SecretsEnv): SecretsError {
  let thrown: unknown;
  try {
    load();
  } catch (e) {
    thrown = e;
  }
  if (thrown === undefined) throw new Error("expected fromEnv to throw");
  return checkRefusal(thrown, names, env);
}

/** Awaits a first-use rejection and checks it. */
async function expectRejected(result: Promise<unknown>, names: string[], env: SecretsEnv): Promise<SecretsError> {
  const error = await result.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e,
  );
  return checkRefusal(error, names, env);
}

describe("fromEnv with a complete environment", () => {
  it("returns the role object itself, not a promise", () => {
    for (const role of ["render", "proxy", "auth"] as const) {
      const result: unknown = fromEnv(complete, role as "auth");
      expect(result).not.toBeInstanceOf(Promise);
      expect(typeof (result as { then?: unknown }).then).toBe("undefined");
    }
  });

  it("role render returns the public key set only", async () => {
    const secrets = fromEnv(complete, "render");
    expect(isRenderSecrets(secrets)).toBe(true);
    const keys = await secrets.publicKeys();
    expect(keys.map((k) => k.kid)).toEqual([active.kid, retiring.kid]);
    expect(keys[1]!.jwk).toEqual({ kty: "EC", crv: "P-256", x: retiring.publicJwk.x, y: retiring.publicJwk.y });
    expect(keys[0]!.key.type).toBe("public");
    for (const name of ["masterSecret", "signingKey", "proxySecret", "providerCredentials"]) {
      expect(name in secrets).toBe(false);
    }
  });

  it("role proxy returns the proxy secret only", () => {
    const secrets = fromEnv(complete, "proxy");
    expect(isProxySecrets(secrets)).toBe(true);
    expect(base64urlEncode(secrets.proxySecret())).toBe(complete[PROXY]);
    for (const name of ["masterSecret", "signingKey", "publicKeys", "providerCredentials"]) {
      expect(name in secrets).toBe(false);
    }
  });

  it("role auth returns every secret, and the proxy secret selects proxy mode", async () => {
    const secrets = fromEnv(complete, "auth");
    expect(isAuthSecrets(secrets)).toBe(true);
    expect(base64urlEncode(secrets.masterSecret())).toBe(complete[MASTER]);
    expect(base64urlEncode(secrets.proxySecret()!)).toBe(complete[PROXY]);
    const signing = await secrets.signingKey();
    expect(signing.key.type).toBe("private");
    expect(signing.key.extractable).toBe(false);
    expect(signing.key.usages).toEqual(["sign"]);
    expect(signing.kid).toBe(active.kid);
    expect((await secrets.publicKeys()).map((k) => k.kid)).toEqual([active.kid, retiring.kid]);
    expect(secrets.providerCredentials("github")).toEqual({
      clientId: complete[GITHUB_ID],
      clientSecret: complete[GITHUB_SECRET],
    });
    expect(secrets.providerCredentials("google")).toBeNull();
  });

  it("imports each key set once and returns the same promise on every call", async () => {
    const render = fromEnv(complete, "render");
    expect(render.publicKeys()).toBe(render.publicKeys());
    const auth = fromEnv(complete, "auth");
    expect(auth.signingKey()).toBe(auth.signingKey());
    expect(auth.publicKeys()).toBe(auth.publicKeys());
    expect((await auth.signingKey()).key).toBe((await auth.signingKey()).key);
  });

  it("role auth without the proxy secret is not in proxy mode", () => {
    expect(fromEnv(envWith({ [PROXY]: undefined }), "auth").proxySecret()).toBeNull();
  });

  it("reads the password pepper only from its variable, null when unset, and refuses one equal to the master secret", () => {
    const PEPPER = "EVO_AUTH_PASSWORD_PEPPER";
    expect(fromEnv(complete, "auth").passwordPepper()).toBeNull();
    const pepper = secretOf(32);
    expect(fromEnv(envWith({ [PEPPER]: pepper }), "auth").passwordPepper()?.length).toBe(32);
    const same = envWith({ [PEPPER]: complete[MASTER] as string });
    expectRefused(() => fromEnv(same, "auth"), [PEPPER], same);
  });

  it("reads the second-factor key only from its variable, null when unset, a fresh copy each call, and refuses a bad one by name (ARC-0111)", () => {
    const KEY = "EVO_AUTH_SECOND_FACTOR_KEY";
    expect(fromEnv(complete, "auth").secondFactorKey()).toBeNull();
    const key = base64urlEncode(new Uint8Array(32).fill(0x5f));
    const secrets = fromEnv(envWith({ [KEY]: key }), "auth");
    const first = secrets.secondFactorKey();
    expect(first).toEqual(new Uint8Array(32).fill(0x5f));
    first?.fill(0);
    expect(secrets.secondFactorKey()).toEqual(new Uint8Array(32).fill(0x5f));
    expect(secrets.secondFactorKey()).not.toBe(secrets.secondFactorKey());
    for (const bad of ["not base64url!", base64urlEncode(new Uint8Array(31).fill(0x5f)), `${key}=`]) {
      const env = envWith({ [KEY]: bad });
      expectRefused(() => fromEnv(env, "auth"), [KEY], env);
    }
    const sameAsMaster = envWith({ [KEY]: complete[MASTER] as string });
    expectRefused(() => fromEnv(sameAsMaster, "auth"), [KEY], sameAsMaster);
    const pepper = base64urlEncode(new Uint8Array(32).fill(0x2a));
    const sameAsPepper = envWith({ EVO_AUTH_PASSWORD_PEPPER: pepper, [KEY]: pepper });
    expectRefused(() => fromEnv(sameAsPepper, "auth"), [KEY], sameAsPepper);
  });

  it("reads the previous second-factor key with the key's rules, accepts it equal to the key, and refuses it equal to the master secret or the pepper by name (TST-0226)", () => {
    const KEY = "EVO_AUTH_SECOND_FACTOR_KEY";
    const PREVIOUS = "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS";
    expect(fromEnv(complete, "auth").secondFactorPreviousKey()).toBeNull();
    const key = base64urlEncode(new Uint8Array(32).fill(0x5f));
    const previous = base64urlEncode(new Uint8Array(32).fill(0x61));
    const secrets = fromEnv(envWith({ [KEY]: key, [PREVIOUS]: previous }), "auth");
    const first = secrets.secondFactorPreviousKey();
    expect(first).toEqual(new Uint8Array(32).fill(0x61));
    first?.fill(0);
    expect(secrets.secondFactorPreviousKey()).toEqual(new Uint8Array(32).fill(0x61));
    expect(secrets.secondFactorPreviousKey()).not.toBe(secrets.secondFactorPreviousKey());
    // Equal to the current key: accepted, the first step of a rotation.
    expect(fromEnv(envWith({ [KEY]: key, [PREVIOUS]: key }), "auth").secondFactorPreviousKey()).toEqual(new Uint8Array(32).fill(0x5f));
    // Without the key: the previous key is still read; createAuth asks for neither while the setting is off.
    expect(fromEnv(envWith({ [PREVIOUS]: previous }), "auth").secondFactorPreviousKey()).toEqual(new Uint8Array(32).fill(0x61));
    for (const bad of ["not base64url!", base64urlEncode(new Uint8Array(31).fill(0x61)), `${previous}=`, ""]) {
      const env = envWith({ [KEY]: key, [PREVIOUS]: bad });
      expectRefused(() => fromEnv(env, "auth"), [PREVIOUS], env);
    }
    const sameAsMaster = envWith({ [KEY]: key, [PREVIOUS]: complete[MASTER] as string });
    expectRefused(() => fromEnv(sameAsMaster, "auth"), [PREVIOUS], sameAsMaster);
    const pepper = base64urlEncode(new Uint8Array(32).fill(0x2a));
    const sameAsPepper = envWith({ EVO_AUTH_PASSWORD_PEPPER: pepper, [KEY]: key, [PREVIOUS]: pepper });
    expectRefused(() => fromEnv(sameAsPepper, "auth"), [PREVIOUS], sameAsPepper);
  });

  it("roles render and proxy require only their own variable", () => {
    expect(isRenderSecrets(fromEnv({ [PUBLIC]: complete[PUBLIC] }, "render"))).toBe(true);
    expect(isProxySecrets(fromEnv({ [PROXY]: complete[PROXY] }, "proxy"))).toBe(true);
  });

  it("returns a copy of each secret's bytes, so a caller cannot change the held value", () => {
    const secrets = fromEnv(complete, "auth");
    secrets.masterSecret().fill(0);
    secrets.proxySecret()!.fill(0);
    expect(base64urlEncode(secrets.masterSecret())).toBe(complete[MASTER]);
    expect(base64urlEncode(secrets.proxySecret()!)).toBe(complete[PROXY]);
  });

  it("role proxy returns a fresh copy of the proxy secret on each call", () => {
    const secrets = fromEnv(complete, "proxy");
    const first = secrets.proxySecret();
    const second = secrets.proxySecret();
    expect(second).not.toBe(first);
    expect(second).toEqual(first);
    first.fill(0);
    const third = secrets.proxySecret();
    expect(third).toEqual(second);
    expect(base64urlEncode(third)).toBe(complete[PROXY]);
  });

  it("providerCredentials(id) returns the same frozen object on every call", () => {
    const secrets = fromEnv(complete, "auth");
    const credentials = secrets.providerCredentials("github");
    expect(credentials).not.toBeNull();
    expect(secrets.providerCredentials("github")).toBe(credentials);
    expect(Object.isFrozen(credentials)).toBe(true);
  });
});

describe("the variables come from the config definition", () => {
  const NAMED = ENV_VARIABLES.filter((v) => v.provider === undefined);

  it("every non-provider variable of the definition is read in each of its roles", () => {
    expect(NAMED.length).toBeGreaterThan(0);
    for (const variable of NAMED) {
      for (const role of variable.roles) {
        const env = envWith({ [variable.name]: "!" });
        expectRefused(() => fromEnv(env, role as "auth"), [variable.name], env);
      }
    }
  });

  it("binding a name throws when the definition lacks it or lists other roles for it", () => {
    const master = ENV_VARIABLES.find((v) => v.name === MASTER)!;
    expect(bindVariable(ENV_VARIABLES, MASTER, ["auth"])).toBe(master);
    const without = ENV_VARIABLES.filter((v) => v.name !== MASTER);
    expect(() => bindVariable(without, MASTER, ["auth"])).toThrow(`secrets: ${MASTER} is not in the config definition`);
    const otherRoles = ENV_VARIABLES.map((v) => (v.name === MASTER ? { ...v, roles: ["auth", "proxy"] as const } : v));
    expect(() => bindVariable(otherRoles, MASTER, ["auth"])).toThrow(`secrets: the config definition gives ${MASTER} other roles`);
    expect(() => bindVariable(ENV_VARIABLES, PROXY, ["proxy"])).toThrow(`gives ${PROXY} other roles`);
    // A provider's variable does not bind as a non-provider one.
    expect(() => bindVariable(ENV_VARIABLES, GITHUB_ID, ["auth"])).toThrow("is not in the config definition");
  });

  it("binding the provider credential pattern throws when the definition lacks a row or gives it another role", () => {
    expect(() => bindProviderPattern(ENV_VARIABLES)).not.toThrow();
    const without = ENV_VARIABLES.filter((v) => v.name !== "EVO_AUTH_{ID}_CLIENT_SECRET");
    expect(() => bindProviderPattern(without)).toThrow(
      "secrets: the config definition does not list EVO_AUTH_{ID}_CLIENT_SECRET as a provider credential read by role auth",
    );
    const otherRoles = ENV_VARIABLES.map((v) => (v.name === "EVO_AUTH_{ID}_CLIENT_ID" ? { ...v, roles: ["auth", "render"] as const } : v));
    expect(() => bindProviderPattern(otherRoles)).toThrow("EVO_AUTH_{ID}_CLIENT_ID as a provider credential read by role auth");
  });

  it("each variable is required exactly in the roles the definition says", () => {
    for (const variable of NAMED) {
      for (const role of variable.roles) {
        const env = envWith({ [variable.name]: undefined });
        if (variable.requiredIn.includes(role)) {
          expectRefused(() => fromEnv(env, role as "auth"), [variable.name], complete);
        } else {
          expect(() => fromEnv(env, role as "auth")).not.toThrow();
        }
      }
    }
  });
});

describe("fromEnv refuses a missing or faulty variable by name, never by value", () => {
  it("refuses each role's missing variable", () => {
    expectRefused(() => fromEnv(envWith({ [PUBLIC]: undefined }), "render"), [PUBLIC], complete);
    expectRefused(() => fromEnv(envWith({ [PROXY]: undefined }), "proxy"), [PROXY], complete);
    for (const name of [MASTER, SIGNING, PUBLIC]) {
      expectRefused(() => fromEnv(envWith({ [name]: undefined }), "auth"), [name], complete);
    }
  });

  it("names every faulty variable in one refusal", () => {
    const env = envWith({ [MASTER]: undefined, [SIGNING]: "{}" });
    expectRefused(() => fromEnv(env, "auth"), [MASTER, SIGNING], env);
  });

  it.each([
    ["not base64url (standard alphabet)", () => `${secretOf(32).slice(0, 42)}+`],
    ["not base64url (padded)", () => `${secretOf(32)}=`],
    ["31 bytes", () => secretOf(31)],
  ])("refuses a master secret that is %s", (_, make) => {
    const env = envWith({ [MASTER]: make() });
    expectRefused(() => fromEnv(env, "auth"), [MASTER], env);
  });

  it("accepts a master secret of exactly 32 bytes", () => {
    const value = secretOf(32);
    const secrets = fromEnv(envWith({ [MASTER]: value }), "auth");
    expect(secrets.masterSecret().length).toBe(32);
    expect(base64urlEncode(secrets.masterSecret())).toBe(value);
  });

  it.each([
    ["not base64url", () => `${secretOf(32).slice(0, 42)}/`],
    ["31 bytes", () => secretOf(31)],
  ])("refuses a proxy secret that is %s, in roles proxy and auth", (_, make) => {
    const env = envWith({ [PROXY]: make() });
    expectRefused(() => fromEnv(env, "proxy"), [PROXY], env);
    expectRefused(() => fromEnv(env, "auth"), [PROXY], env);
  });

  it("refuses an empty proxy secret in role auth rather than leaving proxy mode off, saying what to do", () => {
    const refusal = expectRefused(() => fromEnv(envWith({ [PROXY]: "" }), "auth"), [PROXY], complete);
    expect(refusal.issues[0]!.problem).toBe("is set but empty; remove it or give it a value");
  });

  // A required variable can only be given a value; one the role can do without may also be removed. The provider
  // variables are optional as a pair: removing both leaves the provider out.
  const GIVE = "is set but empty; give it a value";
  const REMOVE_OR_GIVE = "is set but empty; remove it or give it a value";
  it.each([
    [MASTER, "auth", GIVE],
    [SIGNING, "auth", GIVE],
    [PUBLIC, "render", GIVE],
    [PUBLIC, "auth", GIVE],
    [PROXY, "proxy", GIVE],
    [PROXY, "auth", REMOVE_OR_GIVE],
    [GITHUB_ID, "auth", REMOVE_OR_GIVE],
    [GITHUB_SECRET, "auth", REMOVE_OR_GIVE],
  ] as const)("refuses %s set but empty in role %s, by name and saying what to do", (name, role, problem) => {
    // A provider's variables are read when its credentials are first asked for (ARC-0043), not by fromEnv itself.
    const env = envWith({ [name]: "" });
    const load = name === GITHUB_ID || name === GITHUB_SECRET ? () => fromEnv(env, "auth").providerCredentials("github") : () => fromEnv(env, role as "auth");
    const refusal = expectRefused(load, [name], complete);
    expect(refusal.issues).toEqual([{ variable: name, problem }]);
    expect(refusal.message).toContain(`${name}: ${problem}`);
  });

  it("accepts a proxy secret of exactly 32 bytes in roles proxy and auth", () => {
    const value = secretOf(32);
    const env = envWith({ [PROXY]: value });
    expect(base64urlEncode(fromEnv(env, "proxy").proxySecret())).toBe(value);
    expect(base64urlEncode(fromEnv(env, "auth").proxySecret()!)).toBe(value);
  });

  it("role auth refuses a proxy secret equal to the master secret, naming both and neither value", () => {
    const env = envWith({ [PROXY]: complete[MASTER] });
    const refusal = expectRefused(() => fromEnv(env, "auth"), [PROXY], env);
    expect(refusal.message).toContain(MASTER);
    // Role proxy cannot see the master secret; evo-auth check reports the pair there.
    expect(isProxySecrets(fromEnv(env, "proxy"))).toBe(true);
  });

  it("role auth accepts a proxy secret that differs from the master secret in its last byte only", () => {
    const bytes = randomBytes(32);
    const other = new Uint8Array(bytes);
    other[31] = other[31]! ^ 1;
    const env = envWith({ [MASTER]: base64urlEncode(bytes), [PROXY]: base64urlEncode(other) });
    expect(isAuthSecrets(fromEnv(env, "auth"))).toBe(true);
  });

  it.each([
    ["not JSON", () => "{not json"],
    ["a public JWK", () => JSON.stringify(active.publicJwk)],
    ["a key on another curve", () => JSON.stringify({ ...active.privateJwk, crv: "P-384" })],
    ["a key whose d is not 32 bytes", () => JSON.stringify({ ...active.privateJwk, d: secretOf(31) })],
    ["a key for another algorithm", () => JSON.stringify({ ...active.privateJwk, alg: "RS256" })],
    ["a key for encryption", () => JSON.stringify({ ...active.privateJwk, use: "enc" })],
  ])("refuses a signing key that is %s", (_, make) => {
    const env = envWith({ [SIGNING]: make() });
    expectRefused(() => fromEnv(env, "auth"), [SIGNING], env);
  });

  it("refuses a signing key whose public part is not in the public set", () => {
    const env = envWith({ [PUBLIC]: JSON.stringify([retiring.publicJwk]) });
    const refusal = expectRefused(() => fromEnv(env, "auth"), [SIGNING], env);
    expect(refusal.message).toContain(PUBLIC);
  });

  it.each([
    ["not JSON", () => "[{"],
    ["a JSON object, not a list", () => JSON.stringify(active.publicJwk)],
    ["an empty list", () => "[]"],
    ["a list holding a private key", () => JSON.stringify([active.privateJwk])],
    ["a list holding a key with a short x", () => JSON.stringify([active.publicJwk, { ...retiring.publicJwk, x: secretOf(31) }])],
    ["a list holding a key without y", () => JSON.stringify([active.publicJwk, { kty: "EC", crv: "P-256", x: secretOf(32) }])],
    ["a list holding a key for another algorithm", () => JSON.stringify([active.publicJwk, { ...retiring.publicJwk, alg: "RS256" }])],
    ["a list holding a key for encryption", () => JSON.stringify([active.publicJwk, { ...retiring.publicJwk, use: "enc" }])],
  ])("refuses a public set that is %s, in roles render and auth", (_, make) => {
    const env = envWith({ [PUBLIC]: make() });
    expectRefused(() => fromEnv(env, "render"), [PUBLIC], env);
    expectRefused(() => fromEnv(env, "auth"), [PUBLIC], env);
  });

  it("loads a provider only when both of its variables are present", () => {
    expect(fromEnv(envWith({ [GITHUB_ID]: undefined, [GITHUB_SECRET]: undefined }), "auth").providerCredentials("github")).toBeNull();
    const idOnly = envWith({ [GITHUB_SECRET]: undefined });
    expectRefused(() => fromEnv(idOnly, "auth").providerCredentials("github"), [GITHUB_SECRET], idOnly);
    const secretOnly = envWith({ [GITHUB_ID]: undefined });
    expectRefused(() => fromEnv(secretOnly, "auth").providerCredentials("github"), [GITHUB_ID], secretOnly);
    const empty = expectRefused(() => fromEnv(envWith({ [GITHUB_SECRET]: "" }), "auth").providerCredentials("github"), [GITHUB_SECRET], complete);
    expect(empty.issues[0]!.problem).toBe("is set but empty; remove it or give it a value");
  });

  it("counts a provider variable that is not a string as unset, so its pair is refused by name", () => {
    const env = { ...complete, [GITHUB_ID]: 42 } as unknown as SecretsEnv;
    const refusal = expectRefused(() => fromEnv(env, "auth").providerCredentials("github"), [GITHUB_ID], complete);
    expect(refusal.issues[0]!.problem).toBe("is not set");
  });

  it("counts a value that is not a string as unset, and reads each variable as env[name], an inherited one included", () => {
    const env = { ...complete, [MASTER]: 42 } as unknown as SecretsEnv;
    const refusal = expectRefused(() => fromEnv(env, "auth"), [MASTER], complete);
    expect(refusal.issues[0]!.problem).toBe("is not set");
    // The variable is read as env[name] and nothing else, so a value the object answers through its prototype is read.
    const inherited = Object.create({ [PROXY]: complete[PROXY] }) as SecretsEnv;
    expect(isProxySecrets(fromEnv(inherited, "proxy"))).toBe(true);
  });

  it("refuses an unknown role and an env that is not an object", () => {
    expect(() => fromEnv(complete, "admin" as "auth")).toThrow("fromEnv: role must be render, proxy or auth");
    expect(() => fromEnv(null as unknown as SecretsEnv, "auth")).toThrow("fromEnv: env must be an object");
  });
});

/**
 * An environment that behaves like Convex's process.env in a function: a property read answers with the value, but it
 * has no own keys, `in` and Object.hasOwn are false and it gives no property descriptor. `asked` records every
 * question other than a read, so a case can show fromEnv asks none.
 */
function convexLike(values: Readonly<Record<string, string | undefined>>): { env: SecretsEnv; asked: string[] } {
  const asked: string[] = [];
  const env = new Proxy(
    {},
    {
      get: (_target, key) => (typeof key === "string" ? values[key] : undefined),
      has: (_target, key) => (asked.push(`has ${String(key)}`), false),
      ownKeys: () => (asked.push("ownKeys"), []),
      getOwnPropertyDescriptor: (_target, key) => (asked.push(`describe ${String(key)}`), undefined),
    },
  ) as SecretsEnv;
  return { env, asked };
}

describe("an environment that behaves like Convex's process.env", () => {
  it("answers reads only: no own keys, no in, no hasOwn and no descriptor", () => {
    const { env } = convexLike(complete);
    expect(env[MASTER]).toBe(complete[MASTER]);
    expect(Object.keys(env)).toEqual([]);
    expect(MASTER in env).toBe(false);
    expect(Object.hasOwn(env, MASTER)).toBe(false);
    expect(Object.getOwnPropertyDescriptor(env, MASTER)).toBeUndefined();
  });

  it("serves every role, reading each variable as env[name] and asking nothing else", async () => {
    const { env, asked } = convexLike(complete);
    const render = fromEnv(env, "render");
    expect(render.publicJwks().map((key) => key.x)).toEqual([active.publicJwk["x"], retiring.publicJwk["x"]]);
    expect(base64urlEncode(fromEnv(env, "proxy").proxySecret())).toBe(complete[PROXY]);
    const auth = fromEnv(env, "auth");
    expect(base64urlEncode(auth.masterSecret())).toBe(complete[MASTER]);
    expect(base64urlEncode(auth.proxySecret() as Uint8Array)).toBe(complete[PROXY]);
    expect((await auth.signingKey()).kid).toBe(active.kid);
    expect(auth.providerCredentials("github")).toEqual({ clientId: complete[GITHUB_ID], clientSecret: complete[GITHUB_SECRET] });
    expect(asked).toEqual([]);
  });

  it("refuses a missing or malformed variable by name, never by value, in every role", () => {
    const missing = envWith({ [MASTER]: undefined, [PUBLIC]: undefined });
    expectRefused(() => fromEnv(convexLike(missing).env, "auth"), [MASTER, PUBLIC], complete);
    expectRefused(() => fromEnv(convexLike(missing).env, "render"), [PUBLIC], complete);
    expectRefused(() => fromEnv(convexLike(envWith({ [PROXY]: undefined })).env, "proxy"), [PROXY], complete);
    const malformed = envWith({ [MASTER]: "not base64url!", [SIGNING]: "{}" });
    expectRefused(() => fromEnv(convexLike(malformed).env, "auth"), [MASTER, SIGNING], malformed);
    const half = envWith({ [GITHUB_SECRET]: undefined });
    expectRefused(() => fromEnv(convexLike(half).env, "auth").providerCredentials("github"), [GITHUB_SECRET], complete);
  });
});

describe("a well-formed key that fails to import is refused on first use", () => {
  it("a public key whose point is not on the curve, in roles render and auth", async () => {
    const bad = offCurveKey();
    const env = envWith({ [PUBLIC]: JSON.stringify([active.publicJwk, bad.publicJwk]) });
    const render = fromEnv(env, "render");
    await expectRejected(render.publicKeys(), [PUBLIC], env);
    // The same rejection on every call, never a retry that could succeed or a value.
    await expectRejected(render.publicKeys(), [PUBLIC], env);
    const auth = fromEnv(env, "auth");
    await expectRejected(auth.publicKeys(), [PUBLIC], env);
    expect((await auth.signingKey()).kid).toBe(active.kid);
  });

  it("a signing key whose point is not on the curve", async () => {
    const bad = offCurveKey();
    const env = envWith({
      [SIGNING]: JSON.stringify(bad.privateJwk),
      [PUBLIC]: JSON.stringify([active.publicJwk, bad.publicJwk]),
    });
    const auth = fromEnv(env, "auth");
    await expectRejected(auth.signingKey(), [SIGNING], env);
    await expectRejected(auth.signingKey(), [SIGNING], env);
  });
});

describe("a signing key whose d belongs to another key", () => {
  /** A well-formed private JWK whose x and y are the active key's (in the public set) and whose d is another key's. */
  const mismatched = (): Record<string, string> => ({ ...active.privateJwk, d: retiring.privateJwk.d! });
  const isMismatched = (data: unknown): boolean => {
    const jwk = data as Record<string, unknown> | null;
    return typeof jwk === "object" && jwk !== null && jwk.d === retiring.privateJwk.d && jwk.x === active.privateJwk.x;
  };

  async function expectRefusedOnFirstUse(): Promise<SecretsError> {
    const env = envWith({ [SIGNING]: JSON.stringify(mismatched()) });
    const auth = fromEnv(env, "auth");
    const first = auth.signingKey();
    const refusal = await expectRejected(first, [SIGNING], env);
    // Imported once: every later call returns the same promise, so the same rejection, never a retry.
    expect(auth.signingKey()).toBe(first);
    expect(await expectRejected(auth.signingKey(), [SIGNING], env)).toBe(refusal);
    expect((await auth.publicKeys()).map((k) => k.kid)).toEqual([active.kid, retiring.kid]);
    return refusal;
  }

  it("passes fromEnv and is refused at the first call of signingKey(), and on every later call", async () => {
    await expectRefusedOnFirstUse();
  });

  it("is refused by the first-use step itself where the import builds the key from d alone", async () => {
    // Bun, Deno, Convex and browsers import through other libraries; this stands in for one that ignores x and y.
    const subtle = crypto.subtle;
    const importKey = subtle.importKey.bind(subtle) as (...args: unknown[]) => Promise<CryptoKey>;
    const fromDAlone = (format: unknown, data: unknown, ...rest: unknown[]): Promise<CryptoKey> =>
      importKey(format, isMismatched(data) ? retiring.privateJwk : data, ...rest);
    const spy = vi.spyOn(subtle, "importKey").mockImplementation(fromDAlone as typeof subtle.importKey);
    try {
      const refusal = await expectRefusedOnFirstUse();
      expect(spy.mock.calls.some(([, data]) => isMismatched(data))).toBe(true);
      expect(refusal.issues[0]!.problem).toBe("its d does not belong to its x and y");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("the public-set entries hold only the key members and the recomputed kid", () => {
  it("drop removeAfter, use, alg and a kid member that disagrees with the thumbprint, in roles render and auth", async () => {
    // The stored kid is a real thumbprint, of another key, so only recomputing it gives the right one.
    const decorated = { ...retiring.publicJwk, removeAfter: 1_900_000_000, use: "sig", alg: "ES256", kid: active.kid };
    const env = envWith({ [PUBLIC]: JSON.stringify([active.publicJwk, decorated]) });
    for (const secrets of [fromEnv(env, "render"), fromEnv(env, "auth")]) {
      const entries = await secrets.publicKeys();
      expect(entries.map((e) => e.kid)).toEqual([active.kid, retiring.kid]);
      for (const [entry, pair] of [[entries[0]!, active], [entries[1]!, retiring]] as const) {
        expect(Object.keys(entry).sort()).toEqual(["jwk", "key", "kid"]);
        expect(Object.keys(entry.jwk).sort()).toEqual(["crv", "kty", "x", "y"]);
        expect(entry.jwk).toEqual({ kty: "EC", crv: "P-256", x: pair.publicJwk.x, y: pair.publicJwk.y });
        expect(entry.kid).toBe(await jwkThumbprint(entry.jwk));
      }
      expect(entries[1]!.kid).not.toBe(decorated.kid);
    }
  });
});

describe("the secrets objects", () => {
  it("are frozen and print [redacted] through JSON, toString and inspect", () => {
    for (const role of ["render", "proxy", "auth"] as const) {
      const secrets = fromEnv(complete, role as "auth");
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

  it("hand out no secret material to inspect with customInspect off, showHidden and getters on", async () => {
    // Bytes as inspect would print them: decimal, as in "Uint8Array(32) [ 1, 2, ... ]", and as hex.
    const byteForms = (text: string): string[] => {
      const bytes = base64urlDecode(text);
      if (bytes === null) return [];
      const head = Array.from(bytes.subarray(0, 8));
      return [head.join(", "), head.map((b) => b.toString(16).padStart(2, "0")).join(" ")];
    };
    for (const role of ["render", "proxy", "auth"] as const) {
      const secrets = fromEnv(complete, role as "auth");
      if (isAuthSecrets(secrets)) await Promise.all([secrets.signingKey(), secrets.publicKeys()]);
      const printed = inspect({ secrets }, { customInspect: false, showHidden: true, getters: true, depth: 5 });
      expectNoValues(printed, complete);
      // inspect may print one byte per line, so compare with the whitespace collapsed.
      const flat = printed.replace(/\s+/g, " ");
      for (const name of [MASTER, PROXY]) {
        for (const form of byteForms(complete[name]!)) expect(flat).not.toContain(form);
      }
    }
  });

  it("let no spread, Object.entries or structuredClone copy a value out", async () => {
    const secrets = fromEnv(complete, "auth");
    await secrets.signingKey();
    await secrets.publicKeys();
    expect(Object.keys({ ...secrets })).toEqual([]);
    expect(Object.entries(secrets)).toEqual([]);
    expect(Reflect.ownKeys(secrets)).toEqual([]);
    expect(Object.keys(structuredClone(secrets) as object)).toEqual([]);
  });

  /**
   * Everything reachable from a role object without calling a function: the object's own properties, each
   * prototype's up to Object.prototype, and the static properties of each class reached through `constructor`. The
   * walk allows only what it can see all the way through. It descends into plain objects (prototype Object.prototype
   * or null), arrays, Maps (keys and values), Sets (members) and functions, with a visited set so cycles end. A
   * function is never called; its own properties are walked like an object's, since anyone holding it can read them
   * (a memoised method's cache, say). Nothing on a function is skipped by name: length and name are primitives and are
   * checked like any other, and prototype is walked like any other property unless it is already being walked, as a
   * class's own prototype is. A stored class's prototype is a plain object and is walked with its methods. A
   * generator function's prototype inherits from the generator prototype, not Object.prototype, so it is reported as
   * an opaque value: a false alarm, since that object is empty, and it hides nothing.
   * Primitives are passed over, with strings checked for secret text. Every other value is reported as opaque with its
   * kind, whatever it is (a Promise, a WeakMap or WeakRef, bytes, a CryptoKey, a class instance), because the walk
   * cannot show what it holds. Accessors are reported at every depth. What no walk can see is a closure's captured
   * variables, a bound function's bound arguments and an object's private fields: only the code that made them can
   * read them, and that is where the secrets belong. Everything a holder of the role object can reach by property
   * access is walked.
   *
   * For the next maintainer: a non-secret constant that is not plain data (a RegExp, say) placed on a role class or
   * prototype fails this test by design; keep such constants at module scope.
   */
  function findExposed(root: object, secretTexts: readonly string[]): string[] {
    const found: string[] = [];
    const seen = new Set<unknown>();
    const kindOf = (value: object): string => {
      const tag = Object.prototype.toString.call(value).slice(8, -1);
      if (tag !== "Object") return tag;
      const owner: unknown = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(value) ?? {}, "constructor")?.value;
      return typeof owner === "function" && owner.name !== "" ? owner.name : tag;
    };
    const visitValue = (value: unknown, path: string): void => {
      if (typeof value === "string") {
        if (secretTexts.some((text) => value.includes(text))) found.push(`${path} holds secret text`);
        return;
      }
      if ((typeof value !== "object" && typeof value !== "function") || value === null || seen.has(value)) return;
      seen.add(value);
      const prototype: unknown = Object.getPrototypeOf(value);
      if (typeof value === "function") {
        visitOwn(value, path);
      } else if (prototype === Object.prototype || prototype === null || (Array.isArray(value) && prototype === Array.prototype)) {
        visitOwn(value, path);
      } else if (prototype === Map.prototype) {
        for (const [key, entry] of Map.prototype.entries.call(value as Map<unknown, unknown>)) {
          visitValue(key, `${path} (Map key)`);
          visitValue(entry, `${path} (Map value)`);
        }
        visitOwn(value, path);
      } else if (prototype === Set.prototype) {
        for (const member of Set.prototype.values.call(value as Set<unknown>)) visitValue(member, `${path} (Set member)`);
        visitOwn(value, path);
      } else {
        found.push(`${path} holds an opaque value (${kindOf(value)})`);
      }
    };
    const visitOwn = (target: object, path: string): void => {
      for (const name of Reflect.ownKeys(target)) {
        const descriptor = Object.getOwnPropertyDescriptor(target, name)!;
        const at = `${path}.${String(name)}`;
        if (descriptor.get !== undefined || descriptor.set !== undefined) found.push(`${at} is an accessor`);
        else visitValue(descriptor.value, at);
      }
    };
    let depth = 0;
    for (let level: object | null = root; level !== null && level !== Object.prototype; level = Object.getPrototypeOf(level) as object | null) {
      seen.add(level);
      // The class first, so its statics are labelled as the class's rather than as this level's constructor.
      const owner: unknown = Object.getOwnPropertyDescriptor(level, "constructor")?.value;
      if (typeof owner === "function" && !seen.has(owner)) {
        seen.add(owner);
        visitOwn(owner, `class ${owner.name}`);
      }
      visitOwn(level, depth === 0 ? "object" : `prototype ${depth}`);
      depth += 1;
    }
    return found;
  }

  it("reports an accessor, secret text and every value it cannot see through, wherever an object, prototype or class holds it", async () => {
    const newKey = async (): Promise<CryptoKey> =>
      (await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"])) as CryptoKey;
    const [deepKey, promisedKey, mapKey, memoKey] = await Promise.all([newKey(), newKey(), newKey(), newKey()]);
    class Planted {
      static cache = new Map<string, unknown>([["k", [{ deep: new Set([deepKey]) }]]]);
      static byInstance = new WeakMap<object, unknown>();
    }
    const prototype = Planted.prototype as unknown as Record<string, unknown>;
    prototype.store = { bytes: new Uint8Array(4) };
    prototype.pending = Promise.resolve(promisedKey);
    // A memoised helper: the function is never called, but its cache is a property anyone can read.
    prototype.memoised = Object.assign(() => 0, { cache: new Map([["k", memoKey]]) });
    const instance = new Planted();
    Planted.byInstance.set(instance, complete[MASTER]);
    const planted = Object.assign(instance, {
      note: { text: `x${complete[MASTER]}x` },
      ref: new WeakRef({ secret: complete[MASTER] }),
      index: new Map([[mapKey, "public"]]),
      [Symbol("planted")]: complete[MASTER],
    }) as unknown as Record<string, unknown>;
    Object.defineProperty(planted, "hidden", { get: () => 1 });
    planted.loop = planted;
    expect(findExposed(planted, [complete[MASTER]!]).sort()).toEqual([
      "class Planted.byInstance holds an opaque value (WeakMap)",
      "class Planted.cache (Map value).0.deep (Set member) holds an opaque value (CryptoKey)",
      "object.Symbol(planted) holds secret text",
      "object.hidden is an accessor",
      "object.index (Map key) holds an opaque value (CryptoKey)",
      "object.note.text holds secret text",
      "object.ref holds an opaque value (WeakRef)",
      "prototype 1.memoised.cache (Map value) holds an opaque value (CryptoKey)",
      "prototype 1.pending holds an opaque value (Promise)",
      "prototype 1.store.bytes holds an opaque value (Uint8Array)",
    ]);
  });

  it("hold no accessor and no secret or key anywhere reachable from the object, its prototypes or its class, after first use", async () => {
    const secretTexts = [complete[MASTER]!, complete[PROXY]!, complete[GITHUB_ID]!, complete[GITHUB_SECRET]!, active.privateJwk.d!];
    for (const role of ["render", "proxy", "auth"] as const) {
      const secrets: unknown = fromEnv(complete, role as "auth");
      // Use every method first, so anything a method caches is there to be found.
      if (isAuthSecrets(secrets)) {
        await Promise.all([secrets.signingKey(), secrets.publicKeys()]);
        secrets.masterSecret();
        secrets.proxySecret();
        secrets.providerCredentials("github");
        secrets.publicJwks();
      } else if (isRenderSecrets(secrets)) {
        await secrets.publicKeys();
        secrets.publicJwks();
      } else if (isProxySecrets(secrets)) {
        secrets.proxySecret();
      } else {
        throw new Error(`fromEnv returned no role object for ${role}`);
      }
      expect(findExposed(secrets, secretTexts), role).toEqual([]);
    }
  });

  it("are refused by every other role's guard", () => {
    const render = fromEnv(complete, "render");
    const proxy = fromEnv(complete, "proxy");
    const auth = fromEnv(complete, "auth");
    expect([isRenderSecrets(render), isRenderSecrets(proxy), isRenderSecrets(auth)]).toEqual([true, false, false]);
    expect([isProxySecrets(render), isProxySecrets(proxy), isProxySecrets(auth)]).toEqual([false, true, false]);
    expect([isAuthSecrets(render), isAuthSecrets(proxy), isAuthSecrets(auth)]).toEqual([false, false, true]);
  });

  it("cannot be forged by a look-alike, the prototype or the constructor", () => {
    const auth = fromEnv(complete, "auth");
    const prototype = Object.getPrototypeOf(auth) as object;
    const lookAlike = {
      masterSecret: auth.masterSecret(),
      signingKey: () => auth.signingKey(),
      publicKeys: () => auth.publicKeys(),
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
