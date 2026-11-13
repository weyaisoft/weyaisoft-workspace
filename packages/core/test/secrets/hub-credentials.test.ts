// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0107 ARC-0054 TST-0102
// TST-0102, the secrets half: secrets are loaded with an evoHub provider and no EVO_AUTH_EVO_* variable. fromEnv asks
// no variable for it, createAuth asks none, and bindHubClients answers the preset's id with the origin of publicUrl
// and no secret, reading nothing from the environment for it, while every other provider is still read by the naming
// rule. A provider is answered so only when isEvoHubProvider holds: an app-written provider with id evo, or an oidc()
// provider with the hub's settings, is not. Keys and secrets are generated per run.

import { describe, expect, it } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import { createAuth } from "../../src/create-auth.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import { github } from "../../src/providers/github.js";
import { evoHub, oidc } from "../../src/providers/oidc.js";
import type { Provider } from "../../src/providers/types.js";
import { bindHubClients, fromEnv } from "../../src/secrets/index.js";
import { createTestConfig } from "../../test-support/index.js";

const HUB = "https://auth.example.com/auth";
const PUBLIC_URL = "https://app.example.com/auth";

/** The env as a proxy that records the name of every variable read from it. */
function recording(env: Readonly<Record<string, string>>): { env: Record<string, string>; reads: string[] } {
  const reads: string[] = [];
  const proxy = new Proxy({ ...env }, {
    get(target, name, receiver) {
      if (typeof name === "string") reads.push(name);
      return Reflect.get(target, name, receiver);
    },
  });
  return { env: proxy, reads };
}

const appWrittenEvo: Provider = {
  id: "evo",
  kind: "oidc",
  label: "Evo",
  authorizationUrl: () => `${HUB}/oidc/authorize`,
  exchangeCode: async () => ({ ok: false, error: new Error("not used") }) as never,
  fetchProfile: async () => ({ ok: false, error: new Error("not used") }) as never,
};

describe("an evoHub provider's credentials", () => {
  it("fromEnv and createAuth read no EVO_AUTH_EVO_* variable, and the bound object answers the app's origin with no secret", async () => {
    const { env } = await createTestConfig();
    const config = validateConfig({ publicUrl: PUBLIC_URL, providers: [evoHub({ url: HUB }), github()] });
    const { env: watched, reads } = recording(env);
    const secrets = fromEnv(watched, "auth");
    createAuth(config, secrets);
    const bound = bindHubClients(secrets, config.providers, config.publicUrl);
    expect(bound).not.toBe(secrets);
    expect(bound.providerCredentials("evo")).toEqual({ clientId: "https://app.example.com" });
    expect(Object.keys(bound.providerCredentials("evo") ?? {})).toEqual(["clientId"]);
    expect(Object.isFrozen(bound.providerCredentials("evo"))).toBe(true);
    // GitHub is still read by the naming rule, from the same environment.
    expect(bound.providerCredentials("github")?.clientId).toBe(env.EVO_AUTH_GITHUB_CLIENT_ID);
    expect(reads.filter((name) => name.startsWith("EVO_AUTH_EVO_"))).toEqual([]);
    expect(reads).toContain("EVO_AUTH_GITHUB_CLIENT_ID");
  });

  it("answers the preset's id from the bound object even when EVO_AUTH_EVO_* are set, and never reads them", async () => {
    const { env } = await createTestConfig({ env: { EVO_AUTH_EVO_CLIENT_ID: "someone-else", EVO_AUTH_EVO_CLIENT_SECRET: base64urlEncode(randomBytes(24)) } });
    const config = validateConfig({ publicUrl: PUBLIC_URL, providers: [evoHub({ url: HUB })] });
    const { env: watched, reads } = recording(env);
    const bound = bindHubClients(fromEnv(watched, "auth"), config.providers, config.publicUrl);
    expect(bound.providerCredentials("evo")).toEqual({ clientId: "https://app.example.com" });
    expect(reads.filter((name) => name.startsWith("EVO_AUTH_EVO_"))).toEqual([]);
  });

  it("gives back the same object when no provider is the preset", async () => {
    const { config, secrets } = await createTestConfig();
    expect(bindHubClients(secrets, config.providers, config.publicUrl)).toBe(secrets);
  });

  it("answers an app-written provider with id evo, and an oidc() provider with the hub's settings, from the environment", async () => {
    const { env } = await createTestConfig();
    const dressed = oidc({
      id: "evo",
      label: "Evo",
      issuer: HUB,
      authorizationEndpoint: `${HUB}/oidc/authorize`,
      tokenEndpoint: `${HUB}/oidc/token`,
      jwksUri: `${HUB}/.well-known/jwks.json`,
    });
    for (const provider of [appWrittenEvo, dressed]) {
      const { env: watched, reads } = recording(env);
      const secrets = fromEnv(watched, "auth");
      const bound = bindHubClients(secrets, [provider], PUBLIC_URL);
      expect(bound).toBe(secrets);
      expect(bound.providerCredentials("evo")).toBeNull();
      expect(reads).toContain("EVO_AUTH_EVO_CLIENT_ID");
    }
  });

  it("refuses a list in which another provider shares the preset's id, so only the preset is answered without a secret", async () => {
    const { secrets } = await createTestConfig();
    expect(() => bindHubClients(secrets, [evoHub({ url: HUB }), appWrittenEvo], PUBLIC_URL)).toThrow(
      new TypeError("bindHubClients: a provider evoHub() made shares its id with another provider"),
    );
  });

  it("refuses an object that is not the auth-role secrets", async () => {
    const { env } = await createTestConfig();
    expect(() => bindHubClients(fromEnv(env, "render") as never, [evoHub({ url: HUB })], PUBLIC_URL)).toThrow(TypeError);
    expect(() => bindHubClients({} as never, [evoHub({ url: HUB })], PUBLIC_URL)).toThrow(TypeError);
  });

  it("keeps the bound object's other members those of the auth role, and it prints as redacted", async () => {
    const { env, secrets } = await createTestConfig();
    const bound = bindHubClients(secrets, [evoHub({ url: HUB })], PUBLIC_URL);
    expect(bound.masterSecret()).toEqual(secrets.masterSecret());
    expect((await bound.signingKey()).kid).toBe((await secrets.signingKey()).kid);
    expect(JSON.stringify(bound)).toBe('"[redacted]"');
    expect(String(bound)).toBe("[redacted]");
    for (const value of Object.values(env)) expect(JSON.stringify({ ...bound })).not.toContain(value);
  });
});
