// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 ARC-0043 TST-0083
// TST-0083, the check half: evo-auth check reads each oidc() provider's discovery document from the fake OIDC provider
// and compares it with the config by name. It passes on a document that matches and on one without
// token_endpoint_auth_methods_supported; it reports a differing token_endpoint by name and exits 1; it reports a list
// without client_secret_basic and exits 1; and it reports a document it cannot read. Each case runs the command line in
// its own throwaway git repository under temp/, with a config that imports the library's source and an env file made
// for the case; no value of any variable is printed.

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { main } from "../../src/cli/main.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";
import { REPO_ROOT, gitProject, newScratch, removeScratch } from "../cli/support.js";
import { type Env, completeEnv, envText, jwksServer, plantedValues } from "./support.js";

const SOURCE_INDEX = pathToFileURL(join(REPO_ROOT, "packages/core/src/index.ts")).href;

let jwks: Awaited<ReturnType<typeof jwksServer>>;
let fake: FakeOidc;
let urls: FakeOidcUrls;
beforeAll(async () => {
  jwks = await jwksServer();
  fake = createFakeOidc();
  urls = await fake.start();
});
afterAll(async () => {
  await jwks.close();
  await fake.stop();
});
beforeEach(() => {
  fake.setDiscovery({});
});
const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) removeScratch(dir);
  jwks.serve(null);
});

/**
 * How the acme provider is made. made: by oidc(). anotherCopy: as another copy of the package's oidc() makes it, with
 * the mark oidc() put on its own fetchProfile copied onto a new one, whose settings this copy cannot read. handWritten: an object the app wrote itself,
 * kind oidc, with no mark. wrapped: oidc()'s provider with its fetchProfile replaced by a wrapper, which has no mark.
 */
type AcmeShape = "made" | "anotherCopy" | "handWritten" | "wrapped";

/** The config: github() and an acme provider pointed at the fake, on a loopback publicUrl with cookies.devMode. */
function configText(issuer: string, shape: AcmeShape = "made"): string {
  const replaced: Record<Exclude<AcmeShape, "made" | "handWritten">, string> = {
    anotherCopy:
      // The new function carries the mark only when oidc() put it on its own, as another copy's oidc() would have.
      'const f = (...a: Parameters<typeof p.fetchProfile>) => p.fetchProfile(...a); const mark = Symbol.for("evo-auth.oidc"); if (Object.hasOwn(p.fetchProfile, mark)) Object.defineProperty(f, mark, { value: true }); return { ...p, fetchProfile: f };',
    wrapped: "return { ...p, fetchProfile: (...a: Parameters<typeof p.fetchProfile>) => p.fetchProfile(...a) };",
  };
  if (shape === "handWritten") {
    return [
      `import { github, validateConfig } from ${JSON.stringify(SOURCE_INDEX)};`,
      "",
      "export default validateConfig({",
      `  publicUrl: "http://127.0.0.1:${jwks.port}/auth",`,
      "  cookies: { devMode: true },",
      "  providers: [",
      "    github(),",
      "    {",
      '      id: "acme",',
      '      kind: "oidc",',
      '      label: "Acme ID",',
      `      authorizationUrl: () => ${JSON.stringify(urls.authorizationEndpoint)},`,
      '      exchangeCode: async () => ({ ok: false, error: new Error("not used") }),',
      '      fetchProfile: async () => ({ ok: false, error: new Error("not used") }),',
      "    },",
      "  ],",
      "});",
      "",
    ].join("\n");
  }
  const open = shape === "made" ? "    oidc({" : `    ((p) => { ${replaced[shape]} })(oidc({`;
  const close = shape === "made" ? "    })," : "    })),";
  return [
    `import { github, oidc, validateConfig } from ${JSON.stringify(SOURCE_INDEX)};`,
    "",
    "export default validateConfig({",
    `  publicUrl: "http://127.0.0.1:${jwks.port}/auth",`,
    "  cookies: { devMode: true },",
    "  providers: [",
    "    github(),",
    open,
    '      id: "acme",',
    '      label: "Acme ID",',
    `      issuer: ${JSON.stringify(issuer)},`,
    `      authorizationEndpoint: ${JSON.stringify(urls.authorizationEndpoint)},`,
    `      tokenEndpoint: ${JSON.stringify(urls.tokenEndpoint)},`,
    `      jwksUri: ${JSON.stringify(urls.jwksUri)},`,
    `      userinfoEndpoint: ${JSON.stringify(urls.userinfoEndpoint)},`,
    close,
    "  ],",
    "});",
    "",
  ].join("\n");
}

interface Ran {
  readonly code: number;
  readonly out: string;
  readonly all: string;
  readonly env: Env;
}

/** A complete project for the config, with both providers' credentials, and check run in it. */
async function check(issuer = urls.issuer, shape: AcmeShape = "made"): Promise<Ran> {
  const { env, active } = await completeEnv();
  env["EVO_AUTH_ACME_CLIENT_ID"] = fake.clientId;
  env["EVO_AUTH_ACME_CLIENT_SECRET"] = fake.clientSecret;
  jwks.serve([active.publicJwk]);
  const dir = newScratch();
  scratches.push(dir);
  const app = join(dir, "app");
  mkdirSync(app);
  gitProject(spawnSync, app);
  writeFileSync(join(app, "evo-auth.config.ts"), configText(issuer, shape));
  writeFileSync(join(app, ".env.local"), envText(env));
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["check"], { cwd: app, out: (line) => out.push(line), err: (line) => err.push(line), confirm: async () => null });
  const all = [...out, ...err].join("\n");
  for (const value of [...plantedValues(env), fake.clientSecret]) expect(all.includes(value)).toBe(false);
  return { code, out: out.join("\n"), all, env };
}

const subject = (): string => `the discovery document of provider acme (${urls.discoveryUrl})`;

describe("evo-auth check compares each oidc() provider with its discovery document", () => {
  it("passes on a document that matches the config", async () => {
    const result = await check();
    expect(result.out).not.toContain("problem:");
    expect(result.out).toContain(`The discovery document of provider acme (${urls.discoveryUrl}) matches the config.`);
    expect(result.code).toBe(0);
  });

  it("reports a different token_endpoint by name and exits 1", async () => {
    fake.setDiscovery({ token_endpoint: `${urls.issuer}/elsewhere/token` });
    const result = await check();
    expect(result.code).toBe(1);
    expect(result.out).toContain(`problem: ${subject()}: token_endpoint differs from the config; the config's tokenEndpoint is ${urls.tokenEndpoint}`);
    expect(result.out).not.toContain("/elsewhere/token");
    expect(result.out).toContain("check found 1 problem.");
  });

  it("reports a token_endpoint_auth_methods_supported list with only client_secret_post and exits 1", async () => {
    fake.setDiscovery({ token_endpoint_auth_methods_supported: ["client_secret_post"] });
    const result = await check();
    expect(result.code).toBe(1);
    expect(result.out).toContain(`problem: ${subject()}: token_endpoint_auth_methods_supported does not list client_secret_basic`);
    expect(result.out).toContain("check found 1 problem.");
  });

  it("passes on a document without token_endpoint_auth_methods_supported", async () => {
    fake.setDiscovery({ token_endpoint_auth_methods_supported: undefined });
    const result = await check();
    expect(result.out).not.toContain("problem:");
    expect(result.code).toBe(0);
  });

  it("reports a missing member and a different issuer, each by name", async () => {
    fake.setDiscovery({ issuer: `${urls.issuer}/other`, jwks_uri: undefined });
    const result = await check();
    expect(result.code).toBe(1);
    expect(result.out).toContain(`problem: ${subject()}: issuer differs from the config; the config's issuer is ${urls.issuer}`);
    expect(result.out).toContain(`problem: ${subject()}: jwks_uri is missing; the config's jwksUri is ${urls.jwksUri}`);
  });

  it("names a provider another copy's oidc() made, whose settings it cannot read, as not compared, and exits 1", async () => {
    const before = fake.requests.length;
    const result = await check(urls.issuer, "anotherCopy");
    expect(result.code).toBe(1);
    const heading = result.out.indexOf("OpenID Connect discovery");
    const line = result.out.indexOf("problem: provider acme: its discovery document was not compared:");
    expect(heading).toBeGreaterThan(-1);
    expect(line).toBeGreaterThan(heading);
    expect(result.out).toContain("another copy of @evo-auth/core");
    expect(result.out).not.toContain("matches the config.");
    expect(result.out).toContain("check found 1 problem.");
    expect(fake.requests.slice(before).map((request) => request.path)).not.toContain(new URL(urls.discoveryUrl).pathname);
  });

  for (const [name, shape] of [
    ["a provider the app wrote itself with kind oidc", "handWritten"],
    ["an oidc() provider whose fetchProfile the app replaced", "wrapped"],
  ] as const) {
    it(`does not compare or report ${name}, and exits 0`, async () => {
      const before = fake.requests.length;
      const result = await check(urls.issuer, shape);
      expect(result.out).not.toContain("problem:");
      expect(result.out).not.toContain("OpenID Connect discovery");
      expect(result.out).toContain("check found no problems.");
      expect(result.code).toBe(0);
      expect(fake.requests.slice(before).map((request) => request.path)).not.toContain(new URL(urls.discoveryUrl).pathname);
    });
  }

  it("reports a document it cannot read and exits 1", async () => {
    const elsewhere = `${urls.issuer}/no-such-issuer`;
    const result = await check(elsewhere);
    expect(result.code).toBe(1);
    expect(result.out).toContain(`problem: the discovery document of provider acme (${elsewhere}/.well-known/openid-configuration): could not be read`);
  });
});
