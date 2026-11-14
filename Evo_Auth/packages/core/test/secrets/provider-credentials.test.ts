// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0094 TST-0081
// TST-0081, the credential part: the naming rule makes each provider's two variable names from its id, the auth
// role's providerCredentials(id) reads them by property read the first time it is asked and then always gives the same
// answer, the render and proxy roles have no such method, and PROVIDER_CREDENTIALS is gone. No value appears in any
// refusal. Every value is generated here.

import { describe, expect, it } from "vitest";
import * as configModule from "../../src/config/index.js";
import { PROVIDER_ID_PATTERN, providerCredentialNames } from "../../src/config/index.js";
import { exportPrivateJwk, exportPublicJwk } from "../../src/crypto/ecdsa.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import { type SecretsEnv, SecretsError, fromEnv, providerCredentialIssues } from "../../src/secrets/index.js";

const ACME_ID = "EVO_AUTH_ACME_CLIENT_ID";
const ACME_SECRET = "EVO_AUTH_ACME_CLIENT_SECRET";
const GITHUB_ID = "EVO_AUTH_GITHUB_CLIENT_ID";
const GITHUB_SECRET = "EVO_AUTH_GITHUB_CLIENT_SECRET";

const text = (bytes: number): string => base64urlEncode(randomBytes(bytes));

/** The variables every role needs, freshly generated, plus `extra`. */
async function environment(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    EVO_AUTH_SECRET: text(32),
    EVO_AUTH_PROXY_SECRET: text(32),
    EVO_AUTH_SIGNING_KEY: JSON.stringify(await exportPrivateJwk(pair.privateKey)),
    EVO_AUTH_PUBLIC_KEYS: JSON.stringify([await exportPublicJwk(pair.publicKey)]),
    ...extra,
  };
}

/** An environment that counts each property read by name and answers nothing else, as Convex's process.env does. */
function counting(values: Readonly<Record<string, string>>): { env: SecretsEnv; reads: Map<string, number>; asked: string[] } {
  const reads = new Map<string, number>();
  const asked: string[] = [];
  const env = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (typeof key !== "string") return undefined;
        reads.set(key, (reads.get(key) ?? 0) + 1);
        return values[key];
      },
      has: (_target, key) => (asked.push(`has ${String(key)}`), false),
      ownKeys: () => (asked.push("ownKeys"), []),
      getOwnPropertyDescriptor: (_target, key) => (asked.push(`describe ${String(key)}`), undefined),
    },
  ) as SecretsEnv;
  return { env, reads, asked };
}

function refusalOf(read: () => unknown): SecretsError {
  try {
    read();
  } catch (error) {
    expect(error).toBeInstanceOf(SecretsError);
    return error as SecretsError;
  }
  throw new Error("expected a refusal");
}

describe("TST-0081 the naming rule", () => {
  it("derives EVO_AUTH_ACME_CLIENT_ID and EVO_AUTH_ACME_CLIENT_SECRET for acme, and GitHub's existing names for github", () => {
    expect(providerCredentialNames("acme")).toEqual({ clientId: ACME_ID, clientSecret: ACME_SECRET });
    expect(providerCredentialNames("github")).toEqual({ clientId: GITHUB_ID, clientSecret: GITHUB_SECRET });
    expect(Object.isFrozen(providerCredentialNames("acme"))).toBe(true);
  });

  it.each(["Acme", "a", "a".repeat(33), "acme-id", "1acme", "", " acme"])("refuses the id %j with a TypeError that does not quote it", (id) => {
    expect(() => providerCredentialNames(id)).toThrow(TypeError);
    if (id.length > 1) expect(() => providerCredentialNames(id)).not.toThrow(id);
  });

  it("accepts ids of 2 and 32 characters, and the pattern is the one the rule uses", () => {
    expect(providerCredentialNames("ab").clientId).toBe("EVO_AUTH_AB_CLIENT_ID");
    expect(providerCredentialNames(`a${"9".repeat(31)}`).clientSecret).toBe(`EVO_AUTH_A${"9".repeat(31)}_CLIENT_SECRET`);
    expect(PROVIDER_ID_PATTERN.source).toBe("^[a-z][a-z0-9]{1,31}$");
  });

  it("has no PROVIDER_CREDENTIALS table any more", () => {
    expect("PROVIDER_CREDENTIALS" in configModule).toBe(false);
  });
});

describe("TST-0081 providerCredentials(id) in the auth role", () => {
  it("reads EVO_AUTH_ACME_CLIENT_ID and EVO_AUTH_ACME_CLIENT_SECRET, and returns the same frozen object on a second call", async () => {
    const values = await environment({ [ACME_ID]: text(9), [ACME_SECRET]: text(24) });
    const { env, reads, asked } = counting(values);
    const secrets = fromEnv(env, "auth");
    // fromEnv has no config and reads no provider variable.
    expect(reads.has(ACME_ID)).toBe(false);
    const first = secrets.providerCredentials("acme");
    expect(first).toEqual({ clientId: values[ACME_ID], clientSecret: values[ACME_SECRET] });
    expect(Object.isFrozen(first)).toBe(true);
    expect(secrets.providerCredentials("acme")).toBe(first);
    // Read once each, by property read only, on the first call.
    expect([reads.get(ACME_ID), reads.get(ACME_SECRET)]).toEqual([1, 1]);
    expect(asked).toEqual([]);
  });

  it("reads github's credentials by the same rule", async () => {
    const values = await environment({ [GITHUB_ID]: text(9), [GITHUB_SECRET]: text(24) });
    expect(fromEnv(values, "auth").providerCredentials("github")).toEqual({ clientId: values[GITHUB_ID], clientSecret: values[GITHUB_SECRET] });
  });

  it("returns null with both variables unset, and keeps that answer", async () => {
    const { env, reads } = counting(await environment());
    const secrets = fromEnv(env, "auth");
    expect(secrets.providerCredentials("acme")).toBeNull();
    expect(secrets.providerCredentials("acme")).toBeNull();
    expect([reads.get(ACME_ID), reads.get(ACME_SECRET)]).toEqual([1, 1]);
  });

  it.each([
    ["only the client id", { [ACME_ID]: "id" }, ACME_SECRET, "is not set"],
    ["only the client secret", { [ACME_SECRET]: "secret" }, ACME_ID, "is not set"],
    ["the client secret empty", { [ACME_ID]: "id", [ACME_SECRET]: "" }, ACME_SECRET, "is set but empty; remove it or give it a value"],
  ])("refuses a provider with %s set, naming the missing one and neither value", async (_, given, missing, problem) => {
    const planted = Object.fromEntries(Object.entries(given).map(([name, value]) => [name, value === "" ? "" : `${value}-${text(12)}`]));
    const secrets = fromEnv(await environment(planted), "auth");
    const refusal = refusalOf(() => secrets.providerCredentials("acme"));
    expect(refusal.issues).toEqual([{ variable: missing, problem }]);
    // The same refusal on every later call.
    expect(refusalOf(() => secrets.providerCredentials("acme"))).toBe(refusal);
    const shown = `${refusal.message} ${refusal.stack ?? ""} ${JSON.stringify(refusal.issues)}`;
    for (const value of Object.values(planted)) if (value !== "") expect(shown).not.toContain(value);
  });

  it("reads the variables again in a new object, so nothing is kept between instances", async () => {
    const values: Record<string, string> = await environment({ [ACME_ID]: text(9), [ACME_SECRET]: text(24) });
    const { env, reads } = counting(values);
    const first = fromEnv(env, "auth").providerCredentials("acme");
    values[ACME_SECRET] = text(24);
    const second = fromEnv(env, "auth").providerCredentials("acme");
    expect(second).not.toBe(first);
    expect(second?.clientSecret).toBe(values[ACME_SECRET]);
    expect(reads.get(ACME_SECRET)).toBe(2);
  });

  it("refuses an id outside the grammar with a TypeError", async () => {
    const secrets = fromEnv(await environment(), "auth");
    for (const id of ["Acme", "a", "a".repeat(33)]) expect(() => secrets.providerCredentials(id)).toThrow(TypeError);
  });

  it("tells evo-auth check what is wrong by name only: nothing for a usable or absent pair, the missing one for half a pair", async () => {
    const values = await environment();
    expect(providerCredentialIssues({ ...values, [ACME_ID]: text(9), [ACME_SECRET]: text(24) }, "acme")).toEqual([]);
    expect(providerCredentialIssues(values, "acme")).toEqual([]);
    const clientId = text(9);
    expect(providerCredentialIssues({ ...values, [ACME_ID]: clientId }, "acme")).toEqual([{ variable: ACME_SECRET, problem: "is not set" }]);
  });
});

describe("TST-0081 the render and proxy roles", () => {
  it("have no providerCredentials, so they return no provider credential whatever the environment holds", async () => {
    const values = await environment({ [ACME_ID]: text(9), [ACME_SECRET]: text(24), [GITHUB_ID]: text(9), [GITHUB_SECRET]: text(24) });
    for (const role of ["render", "proxy"] as const) {
      const secrets: object = fromEnv(values, role as "render");
      expect("providerCredentials" in secrets, role).toBe(false);
      expect((secrets as { providerCredentials?: unknown }).providerCredentials, role).toBeUndefined();
    }
  });
});
