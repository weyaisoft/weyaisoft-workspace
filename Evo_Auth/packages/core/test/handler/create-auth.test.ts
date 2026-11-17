// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0015 REQ-0019 REQ-0055 REQ-0056 REQ-0057 REQ-0065 REQ-0090 TST-0036
// TST-0036, the createAuth part: the config and secrets it refuses at the call, the client-address key it derives
// from the decoded master secret, the keys derived once and shared, and the package root's exact runtime exports.
// TST-0102, the createAuth part: a provider the evoHub() preset made needs no credential variable, while an
// app-written provider with id evo and an oidc() provider dressed as the preset are each still asked for both and
// refused without them, and the dressed one is refused tokenAuth "none".

import { afterEach, describe, expect, it, vi } from "vitest";
import { addressHashInput, parseIpLiteral } from "../../src/address/literal.js";
import { isValidatedConfig, validateConfig } from "../../src/config/index.js";
import { createAuth } from "../../src/create-auth.js";
import { base64urlDecode, base64urlEncode, deriveClientAddressKey, exportPublicJwk, hmacSha256 } from "../../src/crypto/index.js";
import { evoHub, github, oidc } from "../../src/providers/index.js";
import type { Provider } from "../../src/providers/types.js";
import { LIST_USERS_PAGE_LIMIT } from "../../src/api/index.js";
import { AuthError, ERROR_CODES } from "../../src/errors/index.js";
import { SecretsError, fromEnv } from "../../src/secrets/index.js";
import { createTestConfig } from "../../test-support/index.js";
import { ADDRESS, createWorld, expectRefusal, request } from "./support.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const CONFIG_REFUSED = "createAuth: config must be the object validateConfig returned";

describe("createAuth refuses at the call", () => {
  it("refuses a hand-built config whose cookies.devMode is the string false, with the generic error", async () => {
    const { secrets } = await createTestConfig();
    const handBuilt = {
      publicUrl: "https://app.example.com/auth",
      basePath: "/auth",
      cookies: { prefix: "evo", devMode: "false" },
      allowedOrigins: ["https://app.example.com"],
      providers: [],
    };
    expect(() => createAuth(handBuilt as never, secrets)).toThrow(new TypeError(CONFIG_REFUSED));
  });

  it("refuses a spread copy and a JSON copy of a validated config, with the same generic error", async () => {
    const { config, secrets } = await createTestConfig();
    expect(() => createAuth({ ...config }, secrets)).toThrow(new TypeError(CONFIG_REFUSED));
    expect(() => createAuth(JSON.parse(JSON.stringify(config)), secrets)).toThrow(new TypeError(CONFIG_REFUSED));
  });

  it("refuses a config that enables github with secrets loaded without the GitHub variables, naming github and both variables and no value", async () => {
    const { config, env } = await createTestConfig({ config: { providers: [github()] } });
    const without = { ...env };
    delete (without as Record<string, string>).EVO_AUTH_GITHUB_CLIENT_ID;
    delete (without as Record<string, string>).EVO_AUTH_GITHUB_CLIENT_SECRET;
    const secrets = fromEnv(without, "auth");
    let thrown: unknown;
    try {
      createAuth(config, secrets);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SecretsError);
    const message = (thrown as Error).message;
    expect(message).toContain("github");
    expect(message).toContain("EVO_AUTH_GITHUB_CLIENT_ID");
    expect(message).toContain("EVO_AUTH_GITHUB_CLIENT_SECRET");
    for (const value of Object.values(env)) expect(message).not.toContain(value);
    expect((thrown as SecretsError).issues.map((issue) => issue.variable)).toEqual(["EVO_AUTH_GITHUB_CLIENT_ID", "EVO_AUTH_GITHUB_CLIENT_SECRET"]);
  });

  /** createAuth's SecretsError for the config, or a failure when it starts. */
  function refusal(providers: readonly Provider[], env: Readonly<Record<string, string>>): SecretsError {
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [...providers] });
    try {
      createAuth(config, fromEnv(env, "auth"));
    } catch (error) {
      expect(error).toBeInstanceOf(SecretsError);
      return error as SecretsError;
    }
    throw new Error("expected createAuth to refuse");
  }

  it("with secondFactor.enabled refuses to start without EVO_AUTH_SECOND_FACTOR_KEY, naming it and no value, and starts with it (ARC-0111)", async () => {
    const { env } = await createTestConfig();
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()], secondFactor: { enabled: true } });
    let thrown: unknown;
    try {
      createAuth(config, fromEnv(env, "auth"));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SecretsError);
    expect((thrown as SecretsError).issues.map((issue) => issue.variable)).toEqual(["EVO_AUTH_SECOND_FACTOR_KEY"]);
    for (const value of Object.values(env)) expect((thrown as Error).message).not.toContain(value);
    const withKey = { ...env, EVO_AUTH_SECOND_FACTOR_KEY: base64urlEncode(new Uint8Array(32).fill(0x5f)) };
    expect(() => createAuth(config, fromEnv(withKey, "auth"))).not.toThrow();
  });

  it("with secondFactor.enabled off does not require the second-factor key, and starts with or without it", async () => {
    const { config, env } = await createTestConfig();
    expect(() => createAuth(config, fromEnv(env, "auth"))).not.toThrow();
    expect(() => createAuth(config, fromEnv({ ...env, EVO_AUTH_SECOND_FACTOR_KEY: base64urlEncode(new Uint8Array(32).fill(0x5f)) }, "auth"))).not.toThrow();
  });

  const HUB = "https://auth.example.com/auth";

  it("starts with an evoHub() provider and no EVO_AUTH_EVO_* variable", async () => {
    const { env } = await createTestConfig();
    expect(Object.keys(env).some((name) => name.startsWith("EVO_AUTH_EVO_"))).toBe(false);
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [evoHub({ url: HUB }), github()] });
    expect(() => createAuth(config, fromEnv(env, "auth"))).not.toThrow();
  });

  it("still asks an app-written provider with id evo for both variables, and refuses it without them", async () => {
    const { env } = await createTestConfig();
    const appWritten: Provider = {
      id: "evo",
      kind: "oidc",
      label: "Evo",
      authorizationUrl: () => `${HUB}/oidc/authorize`,
      exchangeCode: async () => ({ ok: false, error: new AuthError("oauth_failed") }),
      fetchProfile: async () => ({ ok: false, error: new AuthError("oauth_failed") }),
    };
    // With the preset's functions grafted on, short of all three under the preset's id, it is still app-written.
    const preset = evoHub({ url: HUB });
    for (const provider of [appWritten, { ...appWritten, fetchProfile: preset.fetchProfile }, { ...preset, exchangeCode: appWritten.exchangeCode }]) {
      const error = refusal([provider], env);
      expect(error.issues.map((issue) => issue.variable)).toEqual(["EVO_AUTH_EVO_CLIENT_ID", "EVO_AUTH_EVO_CLIENT_SECRET"]);
      for (const value of Object.values(env)) expect(error.message).not.toContain(value);
    }
  });

  it("still asks an oidc() provider dressed as the preset for both variables, and refuses it tokenAuth none", async () => {
    const { env } = await createTestConfig();
    const hubSettings = {
      id: "evo",
      label: "Evo",
      issuer: HUB,
      authorizationEndpoint: `${HUB}/oidc/authorize`,
      tokenEndpoint: `${HUB}/oidc/token`,
      jwksUri: `${HUB}/.well-known/jwks.json`,
    };
    expect(() => oidc({ ...hubSettings, tokenAuth: "none" })).toThrow(
      new TypeError("oidc(): tokenAuth must be basic; a token exchange without a client secret is made only by evoHub()"),
    );
    const dressed = oidc(hubSettings);
    // The mark every oidc() provider carries, copied as an app could, is not the preset's.
    const wrapper = (...args: Parameters<Provider["fetchProfile"]>) => dressed.fetchProfile(...args);
    Object.defineProperty(wrapper, Symbol.for("evo-auth.oidc"), { value: true });
    const marked = { ...dressed, fetchProfile: wrapper };
    for (const provider of [dressed, marked]) {
      expect(refusal([provider], env).issues.map((issue) => issue.variable)).toEqual(["EVO_AUTH_EVO_CLIENT_ID", "EVO_AUTH_EVO_CLIENT_SECRET"]);
    }
  });

  it("refuses a secrets object of another role", async () => {
    const { config, env } = await createTestConfig();
    expect(() => createAuth(config, fromEnv(env, "render") as never)).toThrow(SecretsError);
    expect(() => createAuth(config, {} as never)).toThrow(SecretsError);
  });

  it("refuses a third argument whose logger or clock is not a function", async () => {
    const { config, secrets } = await createTestConfig();
    expect(() => createAuth(config, secrets, null as never)).toThrow(TypeError);
    expect(() => createAuth(config, secrets, { logger: "console" } as never)).toThrow(new TypeError("createAuth: extras.logger must be a function"));
    expect(() => createAuth(config, secrets, { clock: 5 } as never)).toThrow(new TypeError("createAuth: extras.clock must be a function"));
  });

  it("returns a frozen object holding the handler and the email job, and nothing else", async () => {
    const { config, secrets } = await createTestConfig();
    const auth = createAuth(config, secrets);
    expect(Object.isFrozen(auth)).toBe(true);
    expect(Object.keys(auth)).toEqual(["handler", "sendEmailChallenge"]);
    expect(typeof auth.handler).toBe("function");
    expect(typeof auth.sendEmailChallenge).toBe("function");
  });
});

describe("the keys derived from the master secret", () => {
  it("hashes the client address with the key derived from the decoded base64url master secret", async () => {
    const world = await createWorld();
    // A refused redirect at a plain start counts redirect_fallback for the client address: its key carries the hash.
    const response = await world.handle(request(world, "/github/start?redirect=https%3A%2F%2Fevil.example.net%2F"));
    expect(response.status).toBe(302);
    const decoded = base64urlDecode(world.env.EVO_AUTH_SECRET) as Uint8Array;
    expect(decoded.length).toBeGreaterThanOrEqual(32);
    const key = await deriveClientAddressKey(decoded);
    const expected = base64urlEncode(await hmacSha256(key, addressHashInput(parseIpLiteral(ADDRESS) as Uint8Array)));
    const keys = world.adapter.dump("rateLimits").map((row) => row.key);
    expect(keys).toContain(`redirect_fallback:${expected}`);
    // The text of the variable is not the key material: a key made from its UTF-8 bytes gives another hash.
    const fromText = await deriveClientAddressKey(new TextEncoder().encode(world.env.EVO_AUTH_SECRET));
    const wrong = base64urlEncode(await hmacSha256(fromText, addressHashInput(parseIpLiteral(ADDRESS) as Uint8Array)));
    expect(keys).not.toContain(`redirect_fallback:${wrong}`);
  });

  it("derives the keys once and shares them across requests, concurrent ones included", async () => {
    const world = await createWorld();
    const deriveBits = vi.spyOn(crypto.subtle, "deriveBits");
    await Promise.all([world.handle(request(world, "/.well-known/jwks.json")), world.handle(request(world, "/.well-known/jwks.json"))]);
    await world.handle(request(world, "/.well-known/jwks.json"));
    // Three keys (refresh MAC, oauth cookie, client address), each one HKDF derivation.
    expect(deriveBits).toHaveBeenCalledTimes(3);
  });

  it("answers unavailable when the derivation fails, and derives again on the next request", async () => {
    const world = await createWorld();
    vi.spyOn(crypto.subtle, "deriveBits").mockRejectedValueOnce(new Error("derivation failed"));
    const failed = await world.handle(request(world, "/.well-known/jwks.json"));
    await expectRefusal(failed, 503, "unavailable");
    expect(world.logLines).toContainEqual(["handler.failed", "unavailable"]);
    const next = await world.handle(request(world, "/.well-known/jwks.json"));
    expect(next.status).toBe(200);
  });
});

describe("the package root", () => {
  it("exports exactly the factories, validateConfig, isValidatedConfig, fromEnv, github, oauth2, oidc, PAGE_HEADERS, the page policy pieces (pagePolicy, createNonce, signInLocation, UNAUTHENTICATED), hasPermission, requireRecentVerification, resealSecondFactors, the two public-key functions, the error table and class and the listUsers page, the email message types, normalizeEmail, isReservedUsername and validateRedirect bound at runtime", async () => {
    const root = await import("../../src/index.js");
    expect(Object.keys(root).sort()).toEqual(
      [
        "createAuth",
        "fromEnv",
        "validateConfig",
        "isValidatedConfig",
        "createAccessTokenVerifier",
        "createGetAuth",
        "hasPermission",
        "requireRecentVerification",
        "resealSecondFactors",
        "PAGE_HEADERS",
        "pagePolicy",
        "createNonce",
        "signInLocation",
        "UNAUTHENTICATED",
        "createAuthProxy",
        "createAuthApi",
        "publicConfig",
        "publicSetOf",
        "jwksDataUri",
        "LIST_USERS_PAGE_LIMIT",
        "ERROR_CODES",
        "AuthError",
        "github",
        "google",
        "microsoft",
        "apple",
        "gitlab",
        "slack",
        "twitch",
        "linkedin",
        "oauth2",
        "oidc",
        "evoHub",
        "verifyWebhook",
        "WebhookError",
        "discord",
        "facebook",
        "spotify",
        "x",
        "EMAIL_MESSAGE_TYPES",
        "normalizeEmail",
        "devConsoleSender",
        "isReservedUsername",
        "validateRedirect",
      ].sort(),
    );
    expect(root.github).toBe(github);
    expect(root.validateConfig).toBe(validateConfig);
    expect(root.isValidatedConfig).toBe(isValidatedConfig);
    expect(root.createAuth).toBe(createAuth);
    expect(root.ERROR_CODES).toBe(ERROR_CODES);
    expect(root.AuthError).toBe(AuthError);
    expect(root.LIST_USERS_PAGE_LIMIT).toBe(LIST_USERS_PAGE_LIMIT);
  });

  it("publicSetOf through the root reads a render-role object made from only EVO_AUTH_PUBLIC_KEYS, and the set and its data URI hold no private member", async () => {
    const root = await import("../../src/index.js");
    const { env } = await createTestConfig();
    const retiring = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const retiringJwk = await exportPublicJwk(retiring.publicKey);
    const published = [...(JSON.parse(env.EVO_AUTH_PUBLIC_KEYS as string) as object[]), { ...retiringJwk, removeAfter: 1_900_000_000 }];
    const renderOnly = root.fromEnv({ EVO_AUTH_PUBLIC_KEYS: JSON.stringify(published) }, "render");
    const set = root.publicSetOf(renderOnly);
    expect(set).toHaveLength(2);
    expect(Object.keys(set[0] as object).sort()).toEqual(["crv", "kty", "x", "y"]);
    expect(Object.keys(set[1] as object).sort()).toEqual(["crv", "kty", "removeAfter", "x", "y"]);
    for (const entry of set) expect(Object.keys(entry).every((member) => ["kty", "crv", "x", "y", "kid", "removeAfter"].includes(member))).toBe(true);
    const uri = root.jwksDataUri(set);
    const prefix = "data:text/plain;charset=utf-8;base64,";
    expect(uri.startsWith(prefix)).toBe(true);
    const body = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(uri.slice(prefix.length)), (c) => c.charCodeAt(0)))) as { keys: Record<string, unknown>[] };
    expect(body.keys).toHaveLength(2);
    for (const key of body.keys) expect(Object.keys(key).sort()).toEqual(["crv", "kid", "kty", "x", "y"]);
    expect(JSON.stringify(body)).not.toContain('"d"');
  });

  it("ERROR_CODES is the frozen table of fourteen codes and AuthError carries one of them as code", async () => {
    const root = await import("../../src/index.js");
    expect(Object.isFrozen(root.ERROR_CODES)).toBe(true);
    expect(root.ERROR_CODES).toHaveLength(14);
    const error = new root.AuthError("not_found");
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe("not_found");
    expect(error.status).toBe(404);
  });
});
