// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0017 REQ-0018 REQ-0033 REQ-0042 REQ-0046 REQ-0055 REQ-0066 REQ-0069 ARC-0004 TST-0057
// TST-0057: every invalid configuration is refused naming the setting and never its value; every limit is enforced;
// good configurations get the documented defaults and come back frozen.
import { describe, expect, it } from "vitest";
import { ConfigError, SETTINGS, checkConfig, validateConfig } from "../../src/config/index.js";
import { validateRedirect } from "../../src/redirect/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

/** A provider built as a class: refused, since its prototype methods and getters can change after validation. */
class ClassProvider {
  readonly kind = "oauth2";
  readonly label = "GitHub";
  get id(): string {
    return "zq-class";
  }
  authorizationUrl(): undefined {
    return undefined;
  }
  exchangeCode(): undefined {
    return undefined;
  }
  fetchProfile(): undefined {
    return undefined;
  }
}

function base(): Record<string, unknown> {
  return { publicUrl: "https://app.example.com/auth", providers: [github()] };
}

/** Builds a config from the base with one nested setting replaced. */
function withSetting(path: string, value: unknown, start: Record<string, unknown> = base()): Record<string, unknown> {
  const parts = path.split(".");
  let node = start;
  for (const part of parts.slice(0, -1)) {
    const next = node[part];
    node = (node[part] = typeof next === "object" && next !== null ? { ...next } : {}) as Record<string, unknown>;
  }
  node[parts[parts.length - 1] as string] = value;
  return start;
}

/** The refusal for a config, failing the test if it was accepted. */
function refusal(config: unknown): ConfigError {
  try {
    validateConfig(config);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error as ConfigError;
  }
  throw new Error("expected the configuration to be refused");
}

/** Every text the refusal exposes: the message, each issue and the string form. */
function exposedText(error: ConfigError): string {
  return [error.message, String(error), JSON.stringify(error.issues)].join("\n");
}

interface BadCase {
  readonly name: string;
  readonly config: Record<string, unknown>;
  readonly setting: string;
  /** Text of the rejected value that must not appear anywhere in the refusal. */
  readonly value?: string;
}

const SECRET_HOST = "zq-sentinel-host.example";

const badCases: BadCase[] = [
  // Unknown keys, including the removed pending-state setting.
  { name: "unknown top-level key", config: { ...base(), sessionLifetime: 7 }, setting: "sessionLifetime" },
  {
    name: "old pending-state setting",
    config: { ...base(), oauth: { maxPendingStates: 100_000 } },
    setting: "oauth",
    value: "100000",
  },
  { name: "unknown nested key", config: withSetting("cookies.domain", "zq-sentinel-domain"), setting: "cookies.domain", value: "zq-sentinel-domain" },
  { name: "secret placed in config", config: { ...base(), secret: "zq-secret" }, setting: "secret", value: "zq-secret" },
  { name: "unknown rate-limit bucket", config: withSetting("rateLimits.start", { limit: 5 }), setting: "rateLimits.start" },
  {
    name: "unknown rate-limit bucket with a valid shape",
    config: withSetting("rateLimits.sign_in", { limit: 10, windowSeconds: 600 }),
    setting: "rateLimits.sign_in",
  },
  // The logger is createAuth's third argument, never a setting.
  { name: "logger placed in config", config: { ...base(), logger: fn }, setting: "logger" },
  { name: "logger placed in config as an object", config: { ...base(), logger: { warn: fn } }, setting: "logger" },
  {
    name: "unknown rate-limit field",
    config: withSetting("rateLimits.redirect_fallback.burst", 9),
    setting: "rateLimits.redirect_fallback.burst",
  },
  { name: "unreadable unknown key", config: { ...base(), "zq sentinel\nkey": 1 }, setting: "(unreadable key)", value: "zq sentinel" },
  // Wrong types.
  { name: "publicUrl not a string", config: withSetting("publicUrl", 42), setting: "publicUrl" },
  { name: "basePath not a string", config: withSetting("basePath", ["/auth"]), setting: "basePath" },
  { name: "appId not a string", config: withSetting("appId", 7), setting: "appId" },
  { name: "cookies not an object", config: withSetting("cookies", "evo"), setting: "cookies" },
  { name: "cookies.prefix not a string", config: withSetting("cookies.prefix", 1), setting: "cookies.prefix" },
  { name: "cookies.devMode not a boolean", config: withSetting("cookies.devMode", "true"), setting: "cookies.devMode" },
  { name: "allowedOrigins not a list", config: withSetting("allowedOrigins", "https://app.example.com"), setting: "allowedOrigins" },
  { name: "allowedOrigins item not a string", config: withSetting("allowedOrigins", [5]), setting: "allowedOrigins[0]" },
  { name: "allowedRedirectOrigins not a list", config: withSetting("allowedRedirectOrigins", {}), setting: "allowedRedirectOrigins" },
  { name: "afterSignInUrl not a string", config: withSetting("afterSignInUrl", null), setting: "afterSignInUrl" },
  { name: "afterSignOutUrl not a string", config: withSetting("afterSignOutUrl", false), setting: "afterSignOutUrl" },
  { name: "signInUrl not a string", config: withSetting("signInUrl", 3), setting: "signInUrl" },
  { name: "session not an object", config: withSetting("session", 3600), setting: "session" },
  { name: "session lifetime as a string", config: withSetting("session.lifetimeSeconds", "3600"), setting: "session.lifetimeSeconds" },
  { name: "access token lifetime as a fraction", config: withSetting("accessToken.lifetimeSeconds", 300.5), setting: "accessToken.lifetimeSeconds", value: "300.5" },
  { name: "skew NaN", config: withSetting("clockSkewSeconds", Number.NaN), setting: "clockSkewSeconds" },
  { name: "grace as a boolean", config: withSetting("refresh.reuseGraceSeconds", true), setting: "refresh.reuseGraceSeconds" },
  { name: "reverification as a string", config: withSetting("reverification.maxAgeSeconds", "600"), setting: "reverification.maxAgeSeconds" },
  { name: "rateLimits not an object", config: withSetting("rateLimits", []), setting: "rateLimits" },
  { name: "authEvents not an object", config: withSetting("authEvents", 86_400), setting: "authEvents" },
  { name: "retention as a string", config: withSetting("authEvents.retentionSeconds", "86400"), setting: "authEvents.retentionSeconds" },
  { name: "unknown authEvents field", config: withSetting("authEvents.maxRows", 5), setting: "authEvents.maxRows" },
  { name: "rate-limit limit as a string", config: withSetting("rateLimits.redirect_fallback.limit", "5"), setting: "rateLimits.redirect_fallback.limit" },
  { name: "providers not a list", config: withSetting("providers", github()), setting: "providers" },
  { name: "provider not an object", config: withSetting("providers", ["github"]), setting: "providers[0]" },
  { name: "config not an object", config: [] as unknown as Record<string, unknown>, setting: "config" },
  // Required settings.
  { name: "publicUrl missing", config: { providers: [github()] }, setting: "publicUrl" },
  { name: "providers missing", config: { publicUrl: "https://app.example.com/auth" }, setting: "providers" },
  // publicUrl shape.
  { name: "publicUrl relative", config: withSetting("publicUrl", "/zq-sentinel/auth"), setting: "publicUrl", value: "zq-sentinel" },
  { name: "publicUrl with a query", config: withSetting("publicUrl", `https://${SECRET_HOST}/auth?zq=1`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl with an empty query", config: withSetting("publicUrl", `https://${SECRET_HOST}/auth?`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl with a fragment", config: withSetting("publicUrl", `https://${SECRET_HOST}/auth#zq`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl path differs from basePath", config: withSetting("publicUrl", `https://${SECRET_HOST}/login`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl with a trailing slash", config: withSetting("publicUrl", `https://${SECRET_HOST}/auth/`), setting: "publicUrl", value: SECRET_HOST },
  {
    name: "publicUrl path differs from a custom basePath",
    config: withSetting("basePath", "/api/auth"),
    setting: "publicUrl",
  },
  { name: "publicUrl with credentials", config: withSetting("publicUrl", `https://zq:pw@${SECRET_HOST}/auth`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl ftp", config: withSetting("publicUrl", `ftp://${SECRET_HOST}/auth`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl with spaces", config: withSetting("publicUrl", ` https://${SECRET_HOST}/auth`), setting: "publicUrl", value: SECRET_HOST },
  // publicUrl must be written in its normal form, since it is used exactly as typed.
  { name: "publicUrl without slashes", config: withSetting("publicUrl", `https:${SECRET_HOST}/auth`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl with backslashes", config: withSetting("publicUrl", `https:\\\\${SECRET_HOST}\\auth`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl with a dot segment", config: withSetting("publicUrl", `https://${SECRET_HOST}/x/../auth`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl with an upper-case scheme", config: withSetting("publicUrl", `HTTPS://${SECRET_HOST}/auth`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl with an upper-case host", config: withSetting("publicUrl", "https://ZQ-Sentinel-Host.example/auth"), setting: "publicUrl", value: "ZQ-Sentinel" },
  { name: "publicUrl with the default https port", config: withSetting("publicUrl", `https://${SECRET_HOST}:443/auth`), setting: "publicUrl", value: SECRET_HOST },
  {
    name: "publicUrl with the default http port",
    config: withSetting("cookies.devMode", true, withSetting("publicUrl", "http://localhost:80/auth")),
    setting: "publicUrl",
  },
  { name: "publicUrl with a root path", config: withSetting("publicUrl", `https://${SECRET_HOST}`), setting: "publicUrl", value: SECRET_HOST },
  // The path of publicUrl follows the basePath allow-list (item 1), even when basePath is left at its default.
  { name: "publicUrl path with a cookie attribute", config: withSetting("publicUrl", `https://${SECRET_HOST}/auth;Path=/`), setting: "publicUrl", value: SECRET_HOST },
  { name: "publicUrl path percent-encoded", config: withSetting("publicUrl", `https://${SECRET_HOST}/a%75th`), setting: "publicUrl", value: SECRET_HOST },
  // Development cookie mode.
  { name: "http publicUrl without devMode", config: withSetting("publicUrl", "http://localhost:3000/auth"), setting: "publicUrl", value: "3000" },
  { name: "devMode on https", config: withSetting("cookies.devMode", true), setting: "cookies.devMode" },
  {
    name: "devMode on non-loopback http",
    config: withSetting("cookies.devMode", true, withSetting("publicUrl", `http://${SECRET_HOST}/auth`)),
    setting: "cookies.devMode",
    value: SECRET_HOST,
  },
  {
    name: "devMode on a private address",
    config: withSetting("cookies.devMode", true, withSetting("publicUrl", "http://192.0.2.20/auth")),
    setting: "cookies.devMode",
    value: "192.168",
  },
  {
    name: "devMode on a localhost subdomain",
    config: withSetting("cookies.devMode", true, withSetting("publicUrl", "http://zq.localhost/auth")),
    setting: "cookies.devMode",
  },
  // basePath and other strings.
  { name: "basePath without a slash", config: withSetting("basePath", "auth"), setting: "basePath" },
  { name: "basePath with a trailing slash", config: withSetting("basePath", "/auth/"), setting: "basePath" },
  { name: "basePath root", config: withSetting("basePath", "/"), setting: "basePath" },
  // basePath is the refresh cookie's Path: an allow-list of unreserved characters.
  {
    name: "basePath adding a Domain attribute",
    config: withSetting("basePath", "/a;Domain=zqsentinel.example", withSetting("publicUrl", "https://app.example.com/a;Domain=zqsentinel.example")),
    setting: "basePath",
    value: "zqsentinel",
  },
  {
    name: "basePath adding a SameSite attribute",
    config: withSetting("basePath", "/auth;SameSite=None", withSetting("publicUrl", "https://app.example.com/auth;SameSite=None")),
    setting: "basePath",
    value: "SameSite",
  },
  { name: "basePath with a comma", config: withSetting("basePath", "/auth,zqsentinel"), setting: "basePath", value: "zqsentinel" },
  { name: "basePath with an equals sign", config: withSetting("basePath", "/auth=zqsentinel"), setting: "basePath", value: "zqsentinel" },
  { name: "basePath percent-encoded", config: withSetting("basePath", "/zq%73entinel"), setting: "basePath", value: "%73" },
  { name: "basePath empty", config: withSetting("basePath", ""), setting: "basePath" },
  { name: "basePath with a dot segment only", config: withSetting("basePath", "/auth/.."), setting: "basePath" },
  { name: "basePath protocol-relative", config: withSetting("basePath", "//evil.example"), setting: "basePath", value: "evil.example" },
  { name: "basePath with a dot segment", config: withSetting("basePath", "/a/../auth"), setting: "basePath" },
  { name: "basePath with a query", config: withSetting("basePath", "/auth?x=1"), setting: "basePath" },
  { name: "basePath with a space", config: withSetting("basePath", "/au th"), setting: "basePath" },
  { name: "appId empty", config: withSetting("appId", ""), setting: "appId" },
  { name: "appId with a newline", config: withSetting("appId", "zq-sentinel\napp"), setting: "appId", value: "zq-sentinel" },
  { name: "appName empty", config: withSetting("appName", ""), setting: "appName" },
  { name: "appName not a string", config: withSetting("appName", 7), setting: "appName" },
  { name: "appName with a newline", config: withSetting("appName", "Zq Sentinel\nApp"), setting: "appName", value: "Zq Sentinel" },
  { name: "appName with a C1 control character", config: withSetting("appName", "Zq Sentinel\u0085"), setting: "appName", value: "Zq Sentinel" },
  { name: "appName of 65 characters", config: withSetting("appName", "z".repeat(65)), setting: "appName" },
  { name: "cookie prefix upper case", config: withSetting("cookies.prefix", "ZqEvo"), setting: "cookies.prefix", value: "ZqEvo" },
  { name: "cookie prefix with a dash", config: withSetting("cookies.prefix", "zq-evo"), setting: "cookies.prefix", value: "zq-evo" },
  { name: "cookie prefix empty", config: withSetting("cookies.prefix", ""), setting: "cookies.prefix" },
  // Origin lists.
  { name: "redirect origin with a path", config: withSetting("allowedRedirectOrigins", [`https://${SECRET_HOST}/x`]), setting: "allowedRedirectOrigins[0]", value: SECRET_HOST },
  { name: "redirect origin with a wildcard", config: withSetting("allowedRedirectOrigins", [`https://*.${SECRET_HOST}`]), setting: "allowedRedirectOrigins[0]", value: SECRET_HOST },
  { name: "redirect origin as a pattern", config: withSetting("allowedRedirectOrigins", ["*"]), setting: "allowedRedirectOrigins[0]" },
  { name: "redirect origin with a trailing slash", config: withSetting("allowedRedirectOrigins", [`https://${SECRET_HOST}/`]), setting: "allowedRedirectOrigins[0]", value: SECRET_HOST },
  { name: "allowed origin with a path", config: withSetting("allowedOrigins", ["https://app.example.com", `https://${SECRET_HOST}/auth`]), setting: "allowedOrigins[1]", value: SECRET_HOST },
  { name: "allowed origin not a URL", config: withSetting("allowedOrigins", ["zq-sentinel"]), setting: "allowedOrigins[0]", value: "zq-sentinel" },
  // Redirect targets (REQ-0016).
  { name: "afterSignInUrl protocol-relative", config: withSetting("afterSignInUrl", `//${SECRET_HOST}`), setting: "afterSignInUrl", value: SECRET_HOST },
  { name: "afterSignInUrl backslash", config: withSetting("afterSignInUrl", `/\\${SECRET_HOST}`), setting: "afterSignInUrl", value: SECRET_HOST },
  { name: "afterSignOutUrl javascript", config: withSetting("afterSignOutUrl", "javascript:zqSentinel()"), setting: "afterSignOutUrl", value: "zqSentinel" },
  { name: "signInUrl unlisted origin", config: withSetting("signInUrl", `https://${SECRET_HOST}/sign-in`), setting: "signInUrl", value: SECRET_HOST },
  { name: "afterSignInUrl with a tab", config: withSetting("afterSignInUrl", "/zq\tsentinel"), setting: "afterSignInUrl", value: "sentinel" },
  { name: "afterSignInUrl too long", config: withSetting("afterSignInUrl", `/${"z".repeat(2_048)}`), setting: "afterSignInUrl", value: "zzzzzzzz" },
  // Providers.
  { name: "provider with an unknown member", config: withSetting("providers", [{ ...github(), clientSecret: "zq-sentinel-secret" }]), setting: "providers[0].clientSecret", value: "zq-sentinel-secret" },
  { name: "provider id upper case", config: withSetting("providers", [{ ...github(), id: "ZqHub" }]), setting: "providers[0].id", value: "ZqHub" },
  { name: "provider ids repeated", config: withSetting("providers", [github(), github()]), setting: "providers[1].id" },
  { name: "provider kind saml", config: withSetting("providers", [{ ...github(), kind: "saml" }]), setting: "providers[0].kind", value: "saml" },
  { name: "provider without a function", config: withSetting("providers", [{ ...github(), fetchProfile: "zq-sentinel" }]), setting: "providers[0].fetchProfile", value: "zq-sentinel" },
  { name: "provider without a label", config: withSetting("providers", [(({ label: _label, ...rest }) => rest)(github())]), setting: "providers[0].label" },
  { name: "provider with an empty label", config: withSetting("providers", [{ ...github(), label: "" }]), setting: "providers[0].label" },
  { name: "provider with a label that is not text", config: withSetting("providers", [{ ...github(), label: 7 }]), setting: "providers[0].label" },
  { name: "provider with a control character in the label", config: withSetting("providers", [{ ...github(), label: "Git\u0007zq-sentinel" }]), setting: "providers[0].label", value: "zq-sentinel" },
  { name: "provider with a newline in the label", config: withSetting("providers", [{ ...github(), label: "Git\nHub" }]), setting: "providers[0].label" },
  { name: "second provider with a bad label", config: withSetting("providers", [github(), { ...github(), id: "gitlab", label: "" }]), setting: "providers[1].label" },
  // Providers are plain objects read once.
  { name: "provider as a class instance", config: withSetting("providers", [new ClassProvider()]), setting: "providers[0]", value: "zq-class" },
  {
    name: "provider with a getter",
    config: withSetting("providers", [
      Object.defineProperty({ ...github() }, "id", { get: () => "zq-getter", enumerable: true }),
    ]),
    setting: "providers[0]",
    value: "zq-getter",
  },
  {
    name: "provider with a getter for a function",
    config: withSetting("providers", [Object.defineProperty({ ...github() }, "fetchProfile", { get: () => fn, enumerable: true })]),
    setting: "providers[0]",
  },
  // An own __proto__ key is collected as a key and refused, never used as the prototype (round 2, N1).
  {
    name: "provider with an own __proto__ key",
    config: withSetting("providers", [
      Object.defineProperty({}, "__proto__", {
        value: { id: "zqproto", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn },
        enumerable: true,
        writable: true,
        configurable: true,
      }),
    ]),
    setting: "providers[0].__proto__",
    value: "zqproto",
  },
  {
    name: "provider spread from JSON with __proto__",
    config: withSetting("providers", [
      { ...(JSON.parse('{"__proto__":{"id":"zqproto","kind":"oauth2"}}') as object), label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn },
    ]),
    setting: "providers[0].__proto__",
    value: "zqproto",
  },
  {
    name: "config with an own __proto__ key",
    config: { ...base(), ...(JSON.parse('{"__proto__":{"zqproto":1}}') as object) },
    setting: "__proto__",
    value: "zqproto",
  },
  {
    name: "rate-limit group with an own __proto__ key",
    config: withSetting("rateLimits", JSON.parse('{"__proto__":{"zqproto":{"limit":1}}}')),
    setting: "rateLimits.__proto__",
    value: "zqproto",
  },
  // Lists are copied by index and a hole is a wrong type (item 4).
  // eslint-disable-next-line no-sparse-arrays
  { name: "allowedOrigins with a hole", config: withSetting("allowedOrigins", [, "https://app.example.com"]), setting: "allowedOrigins" },
  // eslint-disable-next-line no-sparse-arrays
  { name: "providers with a hole", config: withSetting("providers", [, github()]), setting: "providers" },
  // Loopback look-alikes with the development cookie mode (item 6).
  {
    name: "devMode on localhost with a trailing dot",
    config: withSetting("cookies.devMode", true, withSetting("publicUrl", "http://localhost./auth")),
    setting: "cookies.devMode",
    value: "localhost.",
  },
  {
    name: "devMode on an IPv4-mapped loopback address as typed",
    config: withSetting("cookies.devMode", true, withSetting("publicUrl", "http://[::ffff:127.0.0.1]/auth")),
    setting: "publicUrl",
    value: "ffff",
  },
  {
    name: "devMode on an IPv4-mapped loopback address in normal form",
    config: withSetting("cookies.devMode", true, withSetting("publicUrl", "http://[::ffff:7f00:1]/auth")),
    setting: "cookies.devMode",
    value: "ffff",
  },
];

interface Limit {
  readonly setting: string;
  readonly min: number;
  readonly max: number;
}

const limits: Limit[] = [
  { setting: "session.lifetimeSeconds", min: 3_600, max: 34_560_000 },
  { setting: "accessToken.lifetimeSeconds", min: 60, max: 900 },
  { setting: "clockSkewSeconds", min: 0, max: 60 },
  { setting: "refresh.reuseGraceSeconds", min: 0, max: 60 },
  { setting: "reverification.maxAgeSeconds", min: 60, max: 3_600 },
  { setting: "authEvents.retentionSeconds", min: 86_400, max: 34_560_000 },
  // The password's minimum length: 15 by default, never below 8 (ARC-0098), and never above the maximum of 128.
  { setting: "password.minLength", min: 8, max: 128 },
  // Each of the twenty-one buckets by name.
  ...[
    "redirect_fallback_site",
    "redirect_fallback",
    "callback_refusal",
    "sign_in_account",
    "session_refresh",
    "self_read",
    "self_service",
    "admin_read",
    "admin_write",
    "authorize",
    "token",
    "passkey_signin",
    "organization_create",
    "email_send",
    "email_recipient",
    "password_sign_in_account",
    "password_sign_in_address",
    "email_sign_up",
    "second_factor_user",
    "username_change",
    "second_factor_address",
  ].flatMap((bucket): Limit[] => [
    { setting: `rateLimits.${bucket}.limit`, min: 1, max: 1_000_000 },
    { setting: `rateLimits.${bucket}.windowSeconds`, min: 1, max: 86_400 },
  ]),
];

/** The fixed refusal for an out-of-range value: the documented limits, never the value given. */
function outOfRange(setting: string): string {
  const limitsText = SETTINGS.find((s) => s.name === setting)?.limitsText ?? "";
  return `is out of range: must be ${limitsText}`;
}

/** Every whole-number setting in the definition table. */
const integerSettings = SETTINGS.filter((s) => s.type === "integer").map((s) => s.name);

describe("TST-0057 configuration validator", () => {
  describe("refuses every bad configuration, naming the setting and never the value", () => {
    it.each(badCases)("$name", ({ config, setting, value }) => {
      const error = refusal(config);
      expect(error.issues.map((issue) => issue.setting)).toContain(setting);
      expect(error.message).toContain(setting);
      for (const issue of error.issues) expect(issue.problem.length).toBeGreaterThan(0);
      if (value !== undefined) expect(exposedText(error)).not.toContain(value);
    });
  });

  describe("enforces each limit at and beyond its bound", () => {
    for (const { setting, min, max } of limits) {
      it(`${setting}: ${min} passes and ${min - 1} is refused`, () => {
        expect(checkConfig(withSetting(setting, min)).ok).toBe(true);
        const error = refusal(withSetting(setting, min - 1));
        expect(error.issues).toEqual([{ setting, problem: outOfRange(setting) }]);
      });
      it(`${setting}: ${max} passes and ${max + 1} is refused`, () => {
        expect(checkConfig(withSetting(setting, max)).ok).toBe(true);
        const error = refusal(withSetting(setting, max + 1));
        expect(error.issues).toEqual([{ setting, problem: outOfRange(setting) }]);
      });
    }
    it("covers every whole-number setting in the definition table", () => {
      expect(limits.map((l) => l.setting).sort()).toEqual([...integerSettings].sort());
    });
    it("refuses a clock skew of 61 seconds (REQ-0069)", () => {
      expect(refusal(withSetting("clockSkewSeconds", 61)).message).toContain("clockSkewSeconds");
    });
  });

  describe("refuses a fractional value for each whole-number setting", () => {
    it.each(integerSettings)("%s", (setting) => {
      const limit = limits.find((l) => l.setting === setting);
      const value = (limit?.min ?? 1) + 0.25;
      const error = refusal(withSetting(setting, value));
      expect(error.issues).toEqual([{ setting, problem: expect.stringContaining("whole number") }]);
      expect(exposedText(error)).not.toContain(String(value));
    });
  });

  it("lists every problem at once, for evo-auth check", () => {
    const result = checkConfig({
      ...base(),
      publicUrl: 7,
      clockSkewSeconds: 61,
      cookies: { prefix: "A" },
      extra: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((i) => i.setting).sort()).toEqual(
        ["clockSkewSeconds", "cookies.prefix", "extra", "publicUrl"].sort(),
      );
    }
  });

  it("fills in the documented defaults", () => {
    const config = validateConfig(base());
    expect(config).toEqual({
      publicUrl: "https://app.example.com/auth",
      basePath: "/auth",
      appId: "https://app.example.com",
      appName: null,
      cookies: { prefix: "evo", devMode: false },
      allowedOrigins: ["https://app.example.com"],
      allowedRedirectOrigins: ["https://app.example.com"],
      afterSignInUrl: "/",
      afterSignOutUrl: "/",
      signInUrl: "/sign-in",
      session: { lifetimeSeconds: 2_592_000 },
      accessToken: { lifetimeSeconds: 300 },
      clockSkewSeconds: 5,
      refresh: { reuseGraceSeconds: 30 },
      reverification: { maxAgeSeconds: 600 },
      rateLimits: {
        redirect_fallback_site: { limit: 100, windowSeconds: 600 },
        redirect_fallback: { limit: 1, windowSeconds: 600 },
        callback_refusal: { limit: 20, windowSeconds: 600 },
        sign_in_account: { limit: 10, windowSeconds: 600 },
        session_refresh: { limit: 60, windowSeconds: 600 },
        self_read: { limit: 300, windowSeconds: 600 },
        self_service: { limit: 30, windowSeconds: 600 },
        admin_read: { limit: 300, windowSeconds: 600 },
        admin_write: { limit: 30, windowSeconds: 600 },
        authorize: { limit: 20, windowSeconds: 600 },
        token: { limit: 20, windowSeconds: 600 },
        passkey_signin: { limit: 20, windowSeconds: 600 },
        organization_create: { limit: 10, windowSeconds: 600 },
        email_send: { limit: 10, windowSeconds: 3_600 },
        email_recipient: { limit: 5, windowSeconds: 3_600 },
        password_sign_in_account: { limit: 10, windowSeconds: 900 },
        password_sign_in_address: { limit: 30, windowSeconds: 900 },
        email_sign_up: { limit: 10, windowSeconds: 3_600 },
        second_factor_user: { limit: 10, windowSeconds: 900 },
        username_change: { limit: 10, windowSeconds: 86_400 },
        second_factor_address: { limit: 30, windowSeconds: 900 },
      },
      authEvents: { retentionSeconds: 7_776_000 },
      admins: { userIds: [] },
      hub: { enabled: false, allowedClients: [] },
      passkeys: { enabled: false, signUp: false, rpId: "app.example.com" },
      organizations: {
        enabled: false,
        roles: {
          admin: {
            label: "Admin",
            permissions: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"],
          },
          member: { label: "Member", permissions: ["org:memberships:read"] },
        },
        creatorRole: "admin",
        creation: "anyone",
        invitationUrl: null,
      },
      email: { sender: null, templates: null },
      emailAuth: { code: false, link: false, signUp: false, password: false },
      password: { minLength: 15, breachCheck: true },
      usernames: { enabled: false, reserved: [] },
      secondFactor: { enabled: false, required: false },
      providers: [expect.objectContaining({ id: "github", kind: "oauth2" })],
    });
  });

  it("keeps given values and fills only the missing part of a group", () => {
    const config = validateConfig({
      ...base(),
      publicUrl: "https://example.org:8443/api/auth",
      basePath: "/api/auth",
      appId: "my-app",
      cookies: { prefix: "app2" },
      allowedOrigins: ["https://example.org:8443", "https://admin.example.org"],
      allowedRedirectOrigins: ["https://example.org:8443", "https://docs.example.org"],
      afterSignInUrl: "https://docs.example.org/welcome?x=1",
      afterSignOutUrl: "/bye",
      signInUrl: "/login#top",
      session: { lifetimeSeconds: 3_600 },
      clockSkewSeconds: 0,
      refresh: { reuseGraceSeconds: 0 },
      rateLimits: { redirect_fallback: { limit: 3 } },
      providers: [github(), { ...github(), id: "gitlab" }],
    });
    expect(config.appId).toBe("my-app");
    expect(config.cookies).toEqual({ prefix: "app2", devMode: false });
    expect(config.afterSignInUrl).toBe("https://docs.example.org/welcome?x=1");
    expect(config.refresh.reuseGraceSeconds).toBe(0);
    expect(config.rateLimits.redirect_fallback).toEqual({ limit: 3, windowSeconds: 600 });
    expect(config.rateLimits.redirect_fallback_site).toEqual({ limit: 100, windowSeconds: 600 });
    expect(config.providers.map((p) => p.id)).toEqual(["github", "gitlab"]);
  });

  it.each(["http://localhost:3000/auth", "http://127.0.0.1:5173/auth", "http://127.8.9.10/auth", "http://[::1]:3000/auth"])(
    "accepts the development cookie mode on loopback %s",
    (publicUrl) => {
      const config = validateConfig({ ...base(), publicUrl, cookies: { devMode: true } });
      expect(config.cookies.devMode).toBe(true);
      expect(config.allowedOrigins).toEqual([new URL(publicUrl).origin]);
    },
  );

  it.each(["/auth", "/api/auth", "/auth-v2", "/_auth", "/a.b~c/d_e"])("accepts the basePath %s", (basePath) => {
    const config = validateConfig({ ...base(), publicUrl: `https://app.example.com${basePath}`, basePath });
    expect(config.basePath).toBe(basePath);
    expect(config.publicUrl).toBe(`https://app.example.com${basePath}`);
  });

  it.each(["https://app.example.com", "https://app.example.com/"])("tells a bare origin %s that its path must equal basePath", (publicUrl) => {
    expect(refusal({ ...base(), publicUrl }).issues).toEqual([{ setting: "publicUrl", problem: "its path must equal basePath" }]);
  });

  it("stores the list items it checked, not what a custom iterator yields", () => {
    const origins = ["https://app.example.com"];
    Object.defineProperty(origins, Symbol.iterator, {
      value: function* () {
        yield "https://zq-sentinel.example";
      },
    });
    const providers = [github()];
    Object.defineProperty(providers, Symbol.iterator, {
      value: function* () {
        yield { id: "zq-other" };
      },
    });
    const config = validateConfig({ ...base(), allowedOrigins: origins, providers });
    expect(config.allowedOrigins).toEqual(["https://app.example.com"]);
    expect(config.providers.map((p) => p.id)).toEqual(["github"]);
  });

  it("reads each list item once", () => {
    let reads = 0;
    const list = new Proxy([github()], {
      get(target, key, receiver) {
        if (key === "0") reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    validateConfig({ ...base(), providers: list });
    expect(reads).toBe(1);
  });

  it("accepts a provider with a null prototype", () => {
    const provider = Object.assign(Object.create(null) as Record<string, unknown>, github());
    expect(validateConfig({ ...base(), providers: [provider] }).providers[0]?.id).toBe("github");
  });

  it("treats a setting given as undefined as not given", () => {
    expect(validateConfig({ ...base(), basePath: undefined, cookies: undefined }).basePath).toBe("/auth");
  });

  it("returns a deeply frozen copy and leaves the caller's object alone", () => {
    const input = { ...base(), allowedOrigins: ["https://app.example.com"] };
    const config = validateConfig(input);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.cookies)).toBe(true);
    expect(Object.isFrozen(config.allowedOrigins)).toBe(true);
    expect(Object.isFrozen(config.rateLimits.redirect_fallback)).toBe(true);
    expect(Object.isFrozen(config.providers)).toBe(true);
    expect(Object.isFrozen(config.providers[0])).toBe(true);
    expect(config.allowedOrigins).not.toBe(input.allowedOrigins);
    expect(Object.isFrozen(input)).toBe(false);
    expect(Object.isFrozen(input.allowedOrigins)).toBe(false);
    // The provider is a new object holding the same members; the caller's provider is not frozen or changed.
    const given = (input.providers as Record<string, unknown>[])[0] as Record<string, unknown>;
    expect(config.providers[0]).not.toBe(given);
    expect(Object.isFrozen(given)).toBe(false);
    expect(config.providers[0]?.fetchProfile).toBe(given["fetchProfile"]);
    given["id"] = "changed";
    expect(config.providers[0]?.id).toBe("github");
    expect(() => {
      (config as unknown as { clockSkewSeconds: number }).clockSkewSeconds = 60;
    }).toThrow(TypeError);
  });

  it("has no secret field in the validated config", () => {
    const config = validateConfig(base());
    const keys = JSON.stringify(config, (_key, value: unknown) => (typeof value === "function" ? undefined : value));
    expect(keys).not.toMatch(/secret|signingKey|privateKey|EVO_AUTH_/i);
  });

  it("refuses a class instance as the config", () => {
    class Config {
      publicUrl = "https://app.example.com/auth";
      providers = [github()];
    }
    expect(refusal(new Config()).issues).toEqual([{ setting: "config", problem: "must be a plain object" }]);
  });
});

// The settings that become redirect targets follow the redirect module's rule (checkRedirectTarget), so a config
// that validates never holds a target validateRedirect would refuse or a Location header cannot carry.
describe("redirect-target settings follow the redirect module's rule", () => {
  const TARGET_SETTINGS = ["afterSignInUrl", "afterSignOutUrl", "signInUrl"] as const;
  // The xn-- origin is listed so the non-ASCII host case is refused for its form alone.
  const LISTED = ["https://app.example.com", "https://docs.example.com:8443", "https://xn--bcher-kva.example"];

  function withTarget(setting: string, value: string): Record<string, unknown> {
    return { ...base(), allowedRedirectOrigins: LISTED, [setting]: value };
  }

  const FORM_PROBLEM =
    "must be written as a URL parser writes it back: lower-case scheme and host, the host in its ASCII (xn--) form, no default port, no dot segments, a / before any ? or #, and non-ASCII characters in the path, query and fragment percent-encoded (a bare origin may leave out the final /)";

  const refused: readonly { readonly name: string; readonly value: string; readonly problem: string }[] = [
    {
      name: "a non-ASCII path",
      value: "/zq-главная",
      problem: "must use only visible ASCII characters in a relative path; percent-encode any other character",
    },
    { name: "a path with a backslash inside", value: "/zq\\sentinel", problem: "must not contain a backslash" },
    { name: "a path with a space", value: "/zq sentinel", problem: "must not contain spaces or other whitespace" },
    { name: "an absolute URL with an explicit default port", value: "https://app.example.com:443/zq-sentinel", problem: FORM_PROBLEM },
    { name: "an absolute URL with an upper-case host", value: "https://APP.EXAMPLE.COM/zq-sentinel", problem: FORM_PROBLEM },
    // Values an owner writes naturally, refused with a message that says what to change.
    {
      name: "an absolute URL with a non-ASCII path",
      value: "https://app.example.com/zq-sentinel-главная",
      problem: FORM_PROBLEM,
    },
    { name: "an absolute URL with a non-ASCII host", value: "https://bücher.example/zq-sentinel", problem: FORM_PROBLEM },
    { name: "an absolute URL with a query and no / before it", value: "https://app.example.com?zq-sentinel=1", problem: FORM_PROBLEM },
  ];

  const accepted: readonly { readonly name: string; readonly value: string }[] = [
    { name: "the root path", value: "/" },
    { name: "a percent-encoded path", value: "/%D0%B3%D0%BB%D0%B0%D0%B2%D0%BD%D0%B0%D1%8F?q=%E6%97%A5#top" },
    { name: "a bare listed origin", value: "https://app.example.com" },
    { name: "a bare listed origin with a port", value: "https://docs.example.com:8443" },
    { name: "a serialised absolute URL on a listed origin", value: "https://docs.example.com:8443/a/b?c=d#e" },
    { name: "a listed origin with the final /", value: "https://app.example.com/" },
  ];

  for (const setting of TARGET_SETTINGS) {
    describe(setting, () => {
      it.each(refused)("refuses $name by name, never the value", ({ value, problem }) => {
        const error = refusal(withTarget(setting, value));
        expect(error.issues).toEqual([{ setting, problem }]);
        expect(exposedText(error)).not.toContain(value);
        expect(exposedText(error)).not.toContain("sentinel");
        // The same text is one the redirect module refuses.
        const config = validateConfig({ ...base(), allowedRedirectOrigins: LISTED });
        expect(validateRedirect(value, { config }).fellBack).toBe(true);
      });

      it.each(accepted)("accepts $name as a legal Location header the redirect module keeps", ({ value }) => {
        const config = validateConfig(withTarget(setting, value));
        expect(config[setting]).toBe(value);
        expect(() => new Headers({ location: value })).not.toThrow();
        expect(validateRedirect(value, { config })).toEqual({ target: value, fellBack: false });
      });
    });
  }

  it("keeps the defaults valid under the rule", () => {
    const config = validateConfig(base());
    for (const setting of TARGET_SETTINGS) {
      expect(() => new Headers({ location: config[setting] })).not.toThrow();
      expect(validateRedirect(config[setting], { config }).fellBack).toBe(false);
    }
  });

  it("makes the redirect module's fallback a legal Location header for every afterSignInUrl that validates", () => {
    const candidates = [
      ...refused.map((c) => c.value),
      ...accepted.map((c) => c.value),
      "/日本",
      "/a\tb",
      "/a b",
      "/café",
      "https://app.example.com/日本",
      "https://app.example.com:443",
      "https://user@app.example.com/",
      "https://app.example.com/a/../b",
    ];
    let validated = 0;
    for (const value of candidates) {
      const result = checkConfig(withTarget("afterSignInUrl", value));
      if (!result.ok) continue;
      validated += 1;
      const fallback = validateRedirect("/日本", { config: result.config });
      expect(fallback).toEqual({ target: value, fellBack: true });
      expect(() => new Response(null, { status: 302, headers: { location: fallback.target } })).not.toThrow();
    }
    expect(validated).toBe(accepted.length);
  });
});

describe("appName (review 15 section 5)", () => {
  it("is null until given, and kept as given from 1 to 64 characters, counted as code points", () => {
    expect(validateConfig(base()).appName).toBeNull();
    for (const name of ["F", "Fernhill", "Café Ōsaka 🌿", "z".repeat(64), "🌿".repeat(64)]) expect(validateConfig(withSetting("appName", name)).appName, name).toBe(name);
  });

  it("refuses an unreadable value with a plain message that does not quote it", () => {
    const error = refusal(withSetting("appName", "Fern\u0007hill"));
    expect(error.issues).toEqual([{ setting: "appName", problem: "must be text of 1 to 64 characters with no control character" }]);
  });
});

describe("secondFactor (review 16 section 1, ARC-0111, TST-0185)", () => {
  it("is off in both members when not given, and takes { enabled: true, required: true } and enabled alone", () => {
    expect(validateConfig(base()).secondFactor).toEqual({ enabled: false, required: false });
    expect(validateConfig(withSetting("secondFactor", { enabled: true, required: true })).secondFactor).toEqual({ enabled: true, required: true });
    expect(validateConfig(withSetting("secondFactor", { enabled: true })).secondFactor).toEqual({ enabled: true, required: false });
  });

  it("refuses required without enabled, naming secondFactor.required", () => {
    expect(refusal(withSetting("secondFactor", { required: true })).issues).toEqual([
      { setting: "secondFactor.required", problem: "needs secondFactor.enabled set to true" },
    ]);
    expect(refusal(withSetting("secondFactor", { enabled: false, required: true })).issues.map((issue) => issue.setting)).toEqual(["secondFactor.required"]);
  });

  it("refuses a member other than enabled and required, naming it, and a value that is not a boolean", () => {
    expect(refusal(withSetting("secondFactor", { enabled: true, methods: ["totp"] })).issues.map((issue) => issue.setting)).toEqual(["secondFactor.methods"]);
    expect(refusal(withSetting("secondFactor.enabled", "yes")).issues.map((issue) => issue.setting)).toEqual(["secondFactor.enabled"]);
  });

  it("leaves the password minimum at 15 with the second factor on", () => {
    expect(validateConfig(withSetting("secondFactor", { enabled: true, required: true })).password.minLength).toBe(15);
  });
});
