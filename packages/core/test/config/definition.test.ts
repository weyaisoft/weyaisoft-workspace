// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0017 REQ-0018 REQ-0033 REQ-0042 REQ-0046 REQ-0055 REQ-0066 REQ-0069 ARC-0004 TST-0057
// The definition table lists every setting of ARC-0004 and every EVO_AUTH_* name, each with type, default, limits
// and doc text, and holds no secret field.
import { describe, expect, it } from "vitest";
import { ENV_VARIABLES, RATE_LIMIT_BUCKETS, SETTINGS, providerCredentialNames } from "../../src/config/index.js";

const EXPECTED_SETTINGS = [
  "publicUrl",
  "basePath",
  "appId",
  "appName",
  "cookies.prefix",
  "cookies.devMode",
  "allowedOrigins",
  "allowedRedirectOrigins",
  "afterSignInUrl",
  "afterSignOutUrl",
  "signInUrl",
  "session.lifetimeSeconds",
  "accessToken.lifetimeSeconds",
  "clockSkewSeconds",
  "refresh.reuseGraceSeconds",
  "reverification.maxAgeSeconds",
  "rateLimits.redirect_fallback_site.limit",
  "rateLimits.redirect_fallback_site.windowSeconds",
  "rateLimits.redirect_fallback.limit",
  "rateLimits.redirect_fallback.windowSeconds",
  "rateLimits.callback_refusal.limit",
  "rateLimits.callback_refusal.windowSeconds",
  "rateLimits.sign_in_account.limit",
  "rateLimits.sign_in_account.windowSeconds",
  "rateLimits.session_refresh.limit",
  "rateLimits.session_refresh.windowSeconds",
  "rateLimits.self_read.limit",
  "rateLimits.self_read.windowSeconds",
  "rateLimits.self_service.limit",
  "rateLimits.self_service.windowSeconds",
  "rateLimits.admin_read.limit",
  "rateLimits.admin_read.windowSeconds",
  "rateLimits.admin_write.limit",
  "rateLimits.admin_write.windowSeconds",
  "rateLimits.authorize.limit",
  "rateLimits.authorize.windowSeconds",
  "rateLimits.token.limit",
  "rateLimits.token.windowSeconds",
  "rateLimits.passkey_signin.limit",
  "rateLimits.passkey_signin.windowSeconds",
  "rateLimits.organization_create.limit",
  "rateLimits.organization_create.windowSeconds",
  "rateLimits.email_send.limit",
  "rateLimits.email_send.windowSeconds",
  "rateLimits.email_recipient.limit",
  "rateLimits.email_recipient.windowSeconds",
  "rateLimits.password_sign_in_account.limit",
  "rateLimits.password_sign_in_account.windowSeconds",
  "rateLimits.password_sign_in_address.limit",
  "rateLimits.password_sign_in_address.windowSeconds",
  "rateLimits.email_sign_up.limit",
  "rateLimits.email_sign_up.windowSeconds",
  "rateLimits.second_factor_user.limit",
  "rateLimits.second_factor_user.windowSeconds",
  "rateLimits.username_change.limit",
  "rateLimits.username_change.windowSeconds",
  "rateLimits.second_factor_address.limit",
  "rateLimits.second_factor_address.windowSeconds",
  "authEvents.retentionSeconds",
  "admins.userIds",
  "hub.enabled",
  "hub.allowedClients",
  "passkeys.enabled",
  "passkeys.signUp",
  "passkeys.rpId",
  "organizations.enabled",
  "organizations.roles",
  "organizations.creatorRole",
  "organizations.creation",
  "organizations.invitationUrl",
  "email.sender",
  "email.templates",
  "emailAuth.code",
  "emailAuth.link",
  "emailAuth.signUp",
  "emailAuth.password",
  "password.minLength",
  "password.breachCheck",
  "usernames.enabled",
  "usernames.reserved",
  "secondFactor.enabled",
  "secondFactor.required",
  "providers",
];

/** The twenty-one rate-limit buckets with their defaults: [name, limit, windowSeconds]. */
const EXPECTED_BUCKETS: readonly (readonly [string, number, number])[] = [
  ["redirect_fallback_site", 100, 600],
  ["redirect_fallback", 1, 600],
  ["callback_refusal", 20, 600],
  ["sign_in_account", 10, 600],
  ["session_refresh", 60, 600],
  ["self_read", 300, 600],
  ["self_service", 30, 600],
  ["admin_read", 300, 600],
  ["admin_write", 30, 600],
  ["authorize", 20, 600],
  ["token", 20, 600],
  ["passkey_signin", 20, 600],
  ["organization_create", 10, 600],
  ["email_send", 10, 3_600],
  ["email_recipient", 5, 3_600],
  ["password_sign_in_account", 10, 900],
  ["password_sign_in_address", 30, 900],
  ["email_sign_up", 10, 3_600],
  ["second_factor_user", 10, 900],
  ["username_change", 10, 86_400],
  ["second_factor_address", 30, 900],
];

const EXPECTED_ENV = [
  "EVO_AUTH_SECRET",
  "EVO_AUTH_PROXY_SECRET",
  "EVO_AUTH_PASSWORD_PEPPER",
  "EVO_AUTH_SECOND_FACTOR_KEY",
  "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS",
  "EVO_AUTH_SIGNING_KEY",
  "EVO_AUTH_STAGED_SIGNING_KEY",
  "EVO_AUTH_PUBLIC_KEYS",
  "EVO_AUTH_{ID}_CLIENT_ID",
  "EVO_AUTH_{ID}_CLIENT_SECRET",
];

describe("configuration definition", () => {
  it("lists every setting exactly once", () => {
    expect(SETTINGS.map((s) => s.name)).toEqual(EXPECTED_SETTINGS);
  });

  it("gives each setting a type, a default or required flag, limits and doc text", () => {
    for (const s of SETTINGS) {
      expect(s.type, s.name).toMatch(/^(string|boolean|integer|string\[\]|Provider\[\]|Record<string, Role>|EmailSender|EmailTemplates)$/);
      expect(s.doc.length, s.name).toBeGreaterThan(10);
      expect(s.defaultText.length, s.name).toBeGreaterThan(0);
      expect(s.limitsText.length, s.name).toBeGreaterThan(0);
      expect(s.sources.length, s.name).toBeGreaterThan(0);
      const hasDefault = s.default !== undefined || s.derivedDefault !== undefined;
      expect(hasDefault !== s.required, s.name).toBe(true);
    }
  });

  it("states the defaults and limits of ARC-0004", () => {
    const by = new Map(SETTINGS.map((s) => [s.name, s]));
    expect(by.get("publicUrl")?.required).toBe(true);
    expect(by.get("basePath")?.default).toBe("/auth");
    expect(by.get("appId")?.derivedDefault).toBe("publicUrlOrigin");
    expect(by.get("cookies.prefix")?.default).toBe("evo");
    expect(by.get("cookies.devMode")?.default).toBe(false);
    expect(by.get("allowedOrigins")?.derivedDefault).toBe("publicUrlOriginList");
    expect(by.get("allowedRedirectOrigins")?.derivedDefault).toBe("publicUrlOriginList");
    expect(by.get("afterSignInUrl")?.default).toBe("/");
    expect(by.get("afterSignOutUrl")?.default).toBe("/");
    expect(by.get("signInUrl")?.default).toBe("/sign-in");
    expect(by.get("session.lifetimeSeconds")).toMatchObject({ default: 2_592_000, min: 3_600, max: 34_560_000 });
    expect(by.get("accessToken.lifetimeSeconds")).toMatchObject({ default: 300, min: 60, max: 900 });
    expect(by.get("clockSkewSeconds")).toMatchObject({ default: 5, min: 0, max: 60 });
    expect(by.get("refresh.reuseGraceSeconds")).toMatchObject({ default: 30, min: 0, max: 60 });
    expect(by.get("reverification.maxAgeSeconds")).toMatchObject({ default: 600, min: 60, max: 3_600 });
    expect(by.get("authEvents.retentionSeconds")).toMatchObject({ default: 7_776_000, min: 86_400, max: 34_560_000 });
  });

  it("states the password settings of ARC-0098: off by default, 15 characters down to 8, the breach check on, and no iteration count", () => {
    const by = new Map(SETTINGS.map((s) => [s.name, s]));
    expect(by.get("emailAuth.password")).toMatchObject({ type: "boolean", default: false });
    expect(by.get("password.minLength")).toMatchObject({ type: "integer", default: 15, min: 8, max: 128 });
    expect(by.get("password.breachCheck")).toMatchObject({ type: "boolean", default: true });
    expect(SETTINGS.some((s) => /iteration/i.test(s.name))).toBe(false);
    const pepper = ENV_VARIABLES.find((v) => v.name === "EVO_AUTH_PASSWORD_PEPPER");
    expect([pepper?.roles, pepper?.requiredIn, pepper?.secret]).toEqual([["auth"], [], true]);
  });

  it("states the username settings of ARC-0134: off by default, and a reserved list empty by default that holds names by the username rule", () => {
    const by = new Map(SETTINGS.map((s) => [s.name, s]));
    expect(by.get("usernames.enabled")).toMatchObject({ type: "boolean", required: false, default: false });
    expect(by.get("usernames.reserved")).toMatchObject({ type: "string[]", format: "username", required: false, derivedDefault: "emptyList" });
  });

  it("states the second factor's settings of ARC-0111: both off by default, and its own key, read by role auth only", () => {
    const by = new Map(SETTINGS.map((s) => [s.name, s]));
    expect(by.get("secondFactor.enabled")).toMatchObject({ type: "boolean", required: false, default: false });
    expect(by.get("secondFactor.required")).toMatchObject({ type: "boolean", required: false, default: false });
    const key = ENV_VARIABLES.find((v) => v.name === "EVO_AUTH_SECOND_FACTOR_KEY");
    expect([key?.roles, key?.requiredIn, key?.secret]).toEqual([["auth"], [], true]);
    expect(key?.purpose).toMatch(/EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS/);
    expect(key?.purpose).not.toMatch(/sets up their authenticator again/);
  });

  it("lists EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: read by role auth only, required nowhere, a secret with the key's format (TST-0226)", () => {
    const previous = ENV_VARIABLES.find((v) => v.name === "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS");
    expect([previous?.roles, previous?.requiredIn, previous?.secret, previous?.ownedBy]).toEqual([["auth"], [], true, undefined]);
    expect(previous?.strength).toMatch(/decodes to at least 32 bytes/);
  });

  it("names the twenty-one rate-limit buckets with their defaults and limits", () => {
    const by = new Map(SETTINGS.map((s) => [s.name, s]));
    expect(RATE_LIMIT_BUCKETS.map((b) => [b.bucket, b.limit, b.windowSeconds])).toEqual(EXPECTED_BUCKETS);
    for (const [bucket, limit, windowSeconds] of EXPECTED_BUCKETS) {
      expect(by.get(`rateLimits.${bucket}.limit`), bucket).toMatchObject({ type: "integer", default: limit, min: 1, max: 1_000_000 });
      expect(by.get(`rateLimits.${bucket}.windowSeconds`), bucket).toMatchObject({
        type: "integer",
        default: windowSeconds,
        min: 1,
        max: 86_400,
      });
    }
  });

  it("makes every seconds setting a whole number with a range", () => {
    const seconds = SETTINGS.filter((s) => s.name.endsWith("Seconds"));
    expect(seconds.length).toBe(27);
    for (const s of seconds) {
      expect(s.type, s.name).toBe("integer");
      expect(s.min, s.name).toBeTypeOf("number");
      expect(s.max, s.name).toBeTypeOf("number");
      expect(s.limitsText, s.name).toContain("whole number");
    }
  });

  it("says in the retention doc text that a change rewrites neither event rows nor session purgeAt values", () => {
    const doc = SETTINGS.find((s) => s.name === "authEvents.retentionSeconds")?.doc ?? "";
    expect(doc).toContain("rewrites neither the auth event rows already written nor the `purgeAt` of session rows already written");
    expect(doc).toContain("expiresAt");
  });

  it("has no logger setting: the logger is createAuth's third argument", () => {
    expect(SETTINGS.some((s) => /logger/i.test(s.name))).toBe(false);
  });

  it("warns in the grace window's doc text what 0 costs (REQ-0066)", () => {
    const doc = SETTINGS.find((s) => s.name === "refresh.reuseGraceSeconds")?.doc ?? "";
    for (const words of ["0", "a lost response", "a double reload", "restored tabs", "end the session"]) {
      expect(doc).toContain(words);
    }
  });

  it("has no secret setting and no pending-state setting", () => {
    for (const s of SETTINGS) {
      expect(s.name).not.toMatch(/secret|signingKey|privateKey|pending/i);
    }
  });

  it("lists every EVO_AUTH_* name with its roles, purpose and strength rule", () => {
    expect(ENV_VARIABLES.map((v) => v.name)).toEqual(EXPECTED_ENV);
    for (const v of ENV_VARIABLES) {
      expect(v.purpose.length, v.name).toBeGreaterThan(10);
      // Only a variable the command line owns has no reading role.
      if (v.ownedBy === undefined) expect(v.roles.length, v.name).toBeGreaterThan(0);
      for (const role of v.requiredIn) expect(v.roles, v.name).toContain(role);
    }
    const by = new Map(ENV_VARIABLES.map((v) => [v.name, v]));
    expect(by.get("EVO_AUTH_SECRET")?.strength).toContain("at least 32 bytes");
    expect(by.get("EVO_AUTH_PROXY_SECRET")?.strength).toContain("at least 32 bytes");
    expect(by.get("EVO_AUTH_PROXY_SECRET")?.strength).toContain("must differ from EVO_AUTH_SECRET");
    expect(by.has("EVO_AUTH_JWKS")).toBe(false);
    expect(by.get("EVO_AUTH_PUBLIC_KEYS")?.roles).toEqual(["render", "auth"]);
    expect(by.get("EVO_AUTH_PROXY_SECRET")?.requiredIn).toEqual(["proxy"]);
  });

  it("documents the provider credential pattern once, as two rows read by role auth, the secret one marked secret", () => {
    const rows = ENV_VARIABLES.filter((v) => v.provider !== undefined);
    expect(rows.map((v) => [v.name, v.provider, v.roles, v.secret])).toEqual([
      ["EVO_AUTH_{ID}_CLIENT_ID", "{id}", ["auth"], false],
      ["EVO_AUTH_{ID}_CLIENT_SECRET", "{id}", ["auth"], true],
    ]);
    // The rule's names for github() fill the pattern.
    const github = providerCredentialNames("github");
    expect(rows.map((v) => v.name.replace("{ID}", "GITHUB"))).toEqual([github.clientId, github.clientSecret]);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(SETTINGS)).toBe(true);
    expect(SETTINGS.every((s) => Object.isFrozen(s))).toBe(true);
    expect(Object.isFrozen(ENV_VARIABLES)).toBe(true);
    expect(ENV_VARIABLES.every((v) => Object.isFrozen(v) && Object.isFrozen(v.roles))).toBe(true);
  });
});
