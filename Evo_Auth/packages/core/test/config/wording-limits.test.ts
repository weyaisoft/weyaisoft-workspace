// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0010 REQ-0055 REQ-0058 REQ-0064 REQ-0088 ARC-0004 ARC-0026 ARC-0039 TST-0077
// TST-0077: the definition and the error table read correctly, the length limits of publicUrl and appId hold, and with
// both at their limits the session cookie's Set-Cookie header stays under 4,096 bytes for the worst user id, name and
// picture the claim rules allow. The staged signing key is listed as the command line's, and no role reads it. Every
// key and secret is generated here.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { ENV_VARIABLES, RATE_LIMIT_BUCKETS, SETTINGS, checkConfig, validateConfig } from "../../src/config/index.js";
import { createCookies } from "../../src/cookies/index.js";
import { exportPrivateJwk, exportPublicJwk } from "../../src/crypto/ecdsa.js";
import { base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { newJti, newNonce, newSessionId, randomBytes } from "../../src/crypto/random.js";
import { ERROR_CODES } from "../../src/errors/index.js";
import { loadSigningKey } from "../../src/keys/index.js";
import { fromEnv } from "../../src/secrets/index.js";
import { createAccessTokenSigner } from "../../src/tokens/sign.js";

const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

const setting = (name: string) => {
  const found = SETTINGS.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`the definition has no setting ${name}`);
  return found;
};
const variable = (name: string) => {
  const found = ENV_VARIABLES.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`the definition has no variable ${name}`);
  return found;
};
const reason = (code: string) => {
  const found = ERROR_CODES.find((row) => row.code === code);
  if (found === undefined) throw new Error(`the table has no code ${code}`);
  return found;
};

/** A publicUrl of exactly `length` characters whose path is also the basePath it needs. */
function urlOfLength(length: number): { publicUrl: string; basePath: string } {
  const origin = "https://app.example.com";
  const basePath = `/${"a".repeat(length - origin.length - 1)}`;
  return { publicUrl: `${origin}${basePath}`, basePath };
}

describe("length limits of publicUrl and appId", () => {
  it("accepts a publicUrl of 256 characters", () => {
    const { publicUrl, basePath } = urlOfLength(256);
    expect(publicUrl.length).toBe(256);
    expect(checkConfig({ publicUrl, basePath, providers: [github()] }).ok).toBe(true);
  });

  it("refuses a publicUrl of 257 characters, naming the setting and not the value", () => {
    const { publicUrl, basePath } = urlOfLength(257);
    expect(publicUrl.length).toBe(257);
    const result = checkConfig({ publicUrl, basePath, providers: [github()] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([{ setting: "publicUrl", problem: "must be at most 256 characters" }]);
    expect(JSON.stringify(result)).not.toContain("aaaaaaaa");
  });

  it("accepts an appId of 256 characters", () => {
    expect(checkConfig({ publicUrl: "https://app.example.com/auth", appId: "x".repeat(256), providers: [github()] }).ok).toBe(true);
  });

  it("refuses an appId of 257 characters, naming the setting and not the value", () => {
    const result = checkConfig({ publicUrl: "https://app.example.com/auth", appId: "x".repeat(257), providers: [github()] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.setting)).toEqual(["appId"]);
    expect(result.issues[0]?.problem).toContain("256");
    expect(JSON.stringify(result)).not.toContain("xxxxxxxx");
  });

  it("states both limits in the definition's limits text", () => {
    expect(setting("publicUrl").limitsText).toContain("at most 256 characters");
    expect(setting("appId").limitsText).toContain("at most 256 characters");
  });
});

describe("the session cookie at the limits", () => {
  it("keeps the worst-case Set-Cookie header under 4,096 bytes", async () => {
    const { publicUrl, basePath } = urlOfLength(256);
    // 256 units of a character that takes three bytes in UTF-8: the most bytes per unit the claim rules allow.
    const appId = "中".repeat(256);
    const config = validateConfig({ publicUrl, basePath, appId, providers: [github()] });
    expect(config.publicUrl.length).toBe(256);
    expect(config.appId.length).toBe(256);

    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const secrets = fromEnv(
      {
        EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)),
        EVO_AUTH_SIGNING_KEY: JSON.stringify(await exportPrivateJwk(pair.privateKey)),
        EVO_AUTH_PUBLIC_KEYS: JSON.stringify([await exportPublicJwk(pair.publicKey)]),
      },
      "auth",
    );
    const nowMs = 1_800_000_000_000;
    const userId = "u".repeat(64);
    const sessionId = newSessionId();
    const { accessToken } = await createAccessTokenSigner(config).signAccessToken(await loadSigningKey(secrets), {
      userId,
      sessionId,
      // 128 UTF-16 units, each a character that takes three bytes in UTF-8 (a four-byte character takes two units).
      displayName: "中".repeat(128),
      // 512 visible ASCII characters.
      avatarUrl: `https://e.example/${"~".repeat(512 - 18)}`,
      expiresAt: nowMs + 30 * 86_400_000,
      jti: newJti(),
      issuedAtMs: nowMs,
    });
    const [session] = createCookies(config).signedIn({
      accessToken,
      accessTokenMaxAge: 900,
      refreshToken: `${sessionId}.4294967295.${newNonce()}.${base64urlEncode(randomBytes(32))}`,
      sessionMaxAge: 400 * 86_400,
      sessionId,
      signedInSeconds: Math.floor(nowMs / 1000),
    });
    const value = utf8(session as string).length;
    const withName = utf8(`Set-Cookie: ${session as string}`).length;
    console.info(`worst-case session Set-Cookie at the limits: ${value} bytes (${withName} with the "Set-Cookie: " name)`);
    expect(value).toBeLessThan(4096);
    expect(withName).toBeLessThan(4096);
  });
});

describe("definition wording", () => {
  it("makes EVO_AUTH_PROXY_SECRET's role column and purpose agree", () => {
    const proxy = variable("EVO_AUTH_PROXY_SECRET");
    expect(proxy.roles).toEqual(["proxy", "auth"]);
    expect(proxy.requiredIn).toEqual(["proxy"]);
    expect(proxy.purpose).toContain("The proxy role requires it.");
    expect(proxy.purpose).toContain("does not refuse to start without it");
    expect(proxy.purpose).not.toContain("Required on Convex");
    expect(read("../../../../docs/reference/configuration.md")).toContain("- Read by: `proxy` (required), `auth` (not required)");
  });

  it("names each bucket once and does not repeat its text in both entries", () => {
    for (const bucket of RATE_LIMIT_BUCKETS) {
      const limit = setting(`rateLimits.${bucket.bucket}.limit`).doc;
      const window = setting(`rateLimits.${bucket.bucket}.windowSeconds`).doc;
      expect(limit, bucket.bucket).toContain(bucket.doc);
      expect(window, bucket.bucket).not.toContain(bucket.doc);
      expect(window, bucket.bucket).toContain(`\`${bucket.bucket}\``);
      expect((limit + window).split(bucket.doc).length - 1, bucket.bucket).toBe(1);
    }
  });

  it("gives each of the three redirect-target URLs its limits once, outside the description", () => {
    for (const name of ["afterSignInUrl", "afterSignOutUrl", "signInUrl"]) {
      const entry = setting(name);
      expect(entry.limitsText, name).toContain("allowedRedirectOrigins");
      expect(entry.doc, name).not.toContain(entry.limitsText);
    }
  });

  it("leaves no fragment in refresh.reuseGraceSeconds", () => {
    const doc = setting("refresh.reuseGraceSeconds").doc;
    expect(doc).not.toContain("a failed sign");
    expect(doc).toContain("then a lost response, a double reload or restored tabs each end the session and cost a sign-in.");
  });

  it("names the required label in the providers limits text", () => {
    expect(setting("providers").limitsText).toContain("a label (non-empty text with no control character)");
  });

  it("says retention rewrites neither event rows nor session purgeAt values", () => {
    const doc = setting("authEvents.retentionSeconds").doc;
    expect(doc).toContain("rewrites neither the auth event rows already written nor the `purgeAt` of session rows already written");
  });

  it("writes names, cookie names and URLs in descriptions in backticks", () => {
    expect(setting("publicUrl").doc).toContain("`https://app.example.com/auth`");
    expect(setting("publicUrl").doc).toContain("`{publicUrl}/.well-known/jwks.json`");
    expect(setting("cookies.prefix").doc).toContain("`__Host-evo_session`");
    expect(setting("cookies.devMode").doc).toContain("`http://localhost`");
    expect(variable("EVO_AUTH_PROXY_SECRET").purpose).toContain("`X-Evo-Proxy-Secret`");
    expect(variable("EVO_AUTH_PUBLIC_KEYS").purpose).toContain("`{publicUrl}/.well-known/jwks.json`");
    // The generated page renders a pair of backticks as code, not as literal backtick characters.
    const page = read("../../../../docs/reference/configuration.md");
    expect(page).toContain("`__Host-evo_session`");
    expect(page).not.toContain("\\`");
  });
});

describe("the error table", () => {
  it("gives proxy_refused an action for the user and rate_limited one for the integrator", () => {
    expect(reason("proxy_refused").action).toContain("User:");
    expect(reason("proxy_refused").action).toContain("Integrator:");
    expect(reason("rate_limited").action).toContain("Integrator:");
    const page = read("../../../../docs/reference/errors.md");
    expect(page).toContain(reason("proxy_refused").action);
    expect(page).toContain(reason("rate_limited").action);
  });
});

describe("EVO_AUTH_STAGED_SIGNING_KEY", () => {
  const NAME = "EVO_AUTH_STAGED_SIGNING_KEY";

  it("is listed as the command line's, required by no role and read by none", () => {
    const staged = variable(NAME);
    expect(staged.ownedBy).toBe("command-line");
    expect(staged.roles).toEqual([]);
    expect(staged.requiredIn).toEqual([]);
    expect(staged.secret).toBe(true);
    expect(staged.purpose).toContain("`evo-auth keys rotate` stages");
    expect(staged.purpose).toContain("`evo-auth keys activate <kid>` makes it `EVO_AUTH_SIGNING_KEY`");
    expect(staged.purpose).toContain("After activation it holds the previous signing key");
    expect(staged.purpose).toContain("never sent to a deployment");
    expect(ENV_VARIABLES.filter((candidate) => candidate.ownedBy !== undefined).map((candidate) => candidate.name)).toEqual([NAME]);
  });

  it("is given to no role by fromEnv: a malformed value in the environment changes nothing", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const publicKeys = JSON.stringify([await exportPublicJwk(pair.publicKey)]);
    const env = {
      EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)),
      EVO_AUTH_PROXY_SECRET: base64urlEncode(randomBytes(32)),
      EVO_AUTH_SIGNING_KEY: JSON.stringify(await exportPrivateJwk(pair.privateKey)),
      EVO_AUTH_PUBLIC_KEYS: publicKeys,
    };
    // A library that read the variable would refuse this value; one that did not read it ignores it.
    const canary = "staged-key-canary-not-a-key";
    for (const role of ["render", "proxy", "auth"] as const) {
      const without = fromEnv(env, role);
      const withStaged = fromEnv({ ...env, [NAME]: canary }, role);
      expect(Object.keys(withStaged), role).toEqual(Object.keys(without));
      expect(JSON.stringify(withStaged), role).toBe(JSON.stringify(without));
      expect(String(withStaged), role).not.toContain(canary);
    }
    // The variable is not required either: an environment without it is complete.
    expect(() => fromEnv(env, "auth")).not.toThrow();
  });

  it("is shown on the generated page with the command line's note", () => {
    const page = read("../../../../docs/reference/configuration.md");
    const section = page.slice(page.indexOf(`### \`${NAME}\``));
    const text = section.slice(0, section.indexOf("\n### ", 4) === -1 ? undefined : section.indexOf("\n### ", 4));
    expect(text).toContain("- Read by: no role");
    expect(text).toContain("- Holds a secret: yes");
    expect(text).toContain("- Note: the command line writes this variable; it does not go in `.env.example`.");
  });
});
