// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0107 ARC-0054 TST-0102
// TST-0102, the check half: evo-auth check with an evoHub() provider, against the fake OIDC provider playing the hub
// (tokenAuth none). It compares the hub's discovery document as for any oidc() provider, expecting none among
// token_endpoint_auth_methods_supported; asks no EVO_AUTH_EVO_* variable; prints the exact callback address the hub must list in
// hub.allowedClients and that no client secret is needed, whether or not the hub answers; and reports a hub that does
// not answer as the same problem, with the same exit code, whether or not another provider is listed beside it. Each
// case runs the command line in its own throwaway git repository under temp/, with a config that imports the
// library's source; no value of any variable is printed.

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { main } from "../../src/cli/main.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";
import { REPO_ROOT, gitProject, newScratch, removeScratch } from "../cli/support.js";
import { GITHUB_ID, GITHUB_SECRET, completeEnv, envText, jwksServer, plantedValues } from "./support.js";

const SOURCE_INDEX = pathToFileURL(join(REPO_ROOT, "packages/core/src/index.ts")).href;

let jwks: Awaited<ReturnType<typeof jwksServer>>;
let fake: FakeOidc;
let urls: FakeOidcUrls;
/** This app's origin: the client id the hub knows it by. */
let appOrigin: string;
beforeAll(async () => {
  jwks = await jwksServer();
  appOrigin = `http://127.0.0.1:${jwks.port}`;
  fake = createFakeOidc({ tokenAuth: "none", clientId: appOrigin });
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
 * The config: evoHub() at the hub url, alone or beside github(), on a loopback publicUrl with cookies.devMode; with
 * dressed, also an oidc() provider with id acme given the hub's own issuer and endpoints.
 */
function configText(hubUrl: string, withGithub: boolean, dressed = false): string {
  const acme = dressed
    ? `, oidc({ id: "acme", label: "Acme", issuer: ${JSON.stringify(urls.issuer)}, authorizationEndpoint: ${JSON.stringify(urls.authorizationEndpoint)}, tokenEndpoint: ${JSON.stringify(urls.tokenEndpoint)}, jwksUri: ${JSON.stringify(urls.jwksUri)} })`
    : "";
  return [
    `import { evoHub, github, oidc, validateConfig } from ${JSON.stringify(SOURCE_INDEX)};`,
    "",
    "export default validateConfig({",
    `  publicUrl: "${appOrigin}/auth",`,
    "  cookies: { devMode: true },",
    `  providers: [evoHub({ url: ${JSON.stringify(hubUrl)} })${withGithub ? ", github()" : ""}${acme}],`,
    "});",
    "",
  ].join("\n");
}

interface Ran {
  readonly code: number;
  readonly out: string;
}

/** A complete project for the config, with GitHub's credentials only when it lists github(), and check run in it. */
async function check(options: { readonly hubUrl?: string; readonly withGithub?: boolean; readonly dressed?: boolean } = {}): Promise<Ran> {
  const withGithub = options.withGithub ?? true;
  const { env, active } = await completeEnv();
  if (!withGithub) {
    delete env[GITHUB_ID];
    delete env[GITHUB_SECRET];
  }
  jwks.serve([active.publicJwk]);
  const dir = newScratch();
  scratches.push(dir);
  const app = join(dir, "app");
  mkdirSync(app);
  gitProject(spawnSync, app);
  writeFileSync(join(app, "evo-auth.config.ts"), configText(options.hubUrl ?? urls.issuer, withGithub, options.dressed));
  writeFileSync(join(app, ".env.local"), envText(env));
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["check"], { cwd: app, out: (line) => out.push(line), err: (line) => err.push(line), confirm: async () => null });
  const all = [...out, ...err].join("\n");
  for (const value of plantedValues(env)) expect(all.includes(value)).toBe(false);
  return { code, out: out.join("\n") };
}

const allowedLine = (): string => `Provider evo is the shared sign-in server: it must list this app's exact callback address in hub.allowedClients: ${appOrigin}/auth/evo/callback`;
const NO_SECRET_LINE = "Provider evo needs no client secret: this app signs in to it as a public client, with its origin as the client id.";

describe("evo-auth check with evoHub()", () => {
  it("passes on a matching discovery document, asks no EVO_AUTH_EVO_* variable, and prints the callback address to register at the hub and the no-secret line", async () => {
    const result = await check();
    expect(result.out).not.toContain("problem:");
    expect(result.out).toContain(`The discovery document of provider evo (${urls.discoveryUrl}) matches the config.`);
    expect(result.out).toContain(allowedLine());
    expect(result.out).toContain(NO_SECRET_LINE);
    expect(result.out).not.toContain("EVO_AUTH_EVO_");
    expect(result.out).not.toContain("Register this callback URL with Evo");
    expect(result.out).toContain(`Register this callback URL with GitHub: ${appOrigin}/auth/github/callback`);
    expect(result.code).toBe(0);
  });

  it("still asks an oidc() provider given the hub's own settings for its two variables", async () => {
    const result = await check({ dressed: true });
    expect(result.code).toBe(1);
    expect(result.out).toContain("problem: EVO_AUTH_ACME_CLIENT_ID and EVO_AUTH_ACME_CLIENT_SECRET: are not set, and the config enables acme");
    expect(result.out).not.toContain("EVO_AUTH_EVO_");
    expect(result.out).not.toContain("Provider acme is the shared sign-in server");
  });

  it("passes with evoHub() alone and no provider variable at all", async () => {
    const result = await check({ withGithub: false });
    expect(result.out).not.toContain("problem:");
    expect(result.out).toContain(allowedLine());
    expect(result.code).toBe(0);
  });

  it("fails a mismatching document, naming the member, and still prints both lines", async () => {
    fake.setDiscovery({ token_endpoint: `${urls.issuer}/elsewhere/token` });
    const result = await check();
    expect(result.code).toBe(1);
    expect(result.out).toContain(
      `problem: the discovery document of provider evo (${urls.discoveryUrl}): token_endpoint differs from the config; the config's tokenEndpoint is ${urls.tokenEndpoint}`,
    );
    expect(result.out).not.toContain("/elsewhere/token");
    expect(result.out).toContain(allowedLine());
    expect(result.out).toContain(NO_SECRET_LINE);
    expect(result.out).toContain("check found 1 problem.");
  });

  for (const [what, methods] of [
    ["lists client_secret_basic only", ["client_secret_basic"]],
    ["has no token_endpoint_auth_methods_supported, whose default is client_secret_basic", undefined],
  ] as const) {
    it(`fails a document that ${what}, since the preset sends no secret`, async () => {
      fake.setDiscovery({ token_endpoint_auth_methods_supported: methods });
      const result = await check();
      expect(result.code).toBe(1);
      expect(result.out).toContain(
        `problem: the discovery document of provider evo (${urls.discoveryUrl}): token_endpoint_auth_methods_supported does not list none, the method evoHub() uses (no client secret)`,
      );
      expect(result.out).toContain("check found 1 problem.");
    });
  }

  it("reports a hub that does not answer as the same problem and exit code, with github() beside it or alone, and prints both lines", async () => {
    const down = `${urls.issuer}/not-a-hub`;
    const problem = `problem: the discovery document of provider evo (${down}/.well-known/openid-configuration): could not be read`;
    const beside = await check({ hubUrl: down });
    const alone = await check({ hubUrl: down, withGithub: false });
    for (const result of [beside, alone]) {
      expect(result.code).toBe(1);
      expect(result.out).toContain(problem);
      expect(result.out).toContain(allowedLine());
      expect(result.out).toContain(NO_SECRET_LINE);
      expect(result.out).toContain("check found 1 problem.");
    }
  });
});
