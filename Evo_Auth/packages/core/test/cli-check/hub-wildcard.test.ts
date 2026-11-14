// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0111 REQ-0112 ARC-0050 TST-0100
// evo-auth check on the hub's own deployment: one warning for each wildcard in hub.allowedClients, naming the domain it
// covers and saying to use a wildcard only for a domain you own (review 12 section 10). A warning is not a problem: the
// exit code is the one the same config gives with an exact origin in the wildcard's place. Each case runs the command
// line in its own throwaway git repository under temp/, with a config that imports the library's source; the hub's
// published JWKS is answered in this process, so no request leaves the machine, and no value of any variable is printed.

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { wildcardWarnings } from "../../src/cli/check.js";
import { main } from "../../src/cli/main.js";
import { validateConfig } from "../../src/config/index.js";
import { jwksBody } from "../../src/keys/index.js";
import { REPO_ROOT, gitProject, newScratch, removeScratch } from "../cli/support.js";
import { completeEnv, envText, plantedValues } from "./support.js";

const SOURCE_INDEX = pathToFileURL(join(REPO_ROOT, "packages/core/src/index.ts")).href;
const HUB_URL = "https://auth.example.com/auth";
const JWKS_URL = `${HUB_URL}/.well-known/jwks.json`;

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) removeScratch(dir);
  vi.unstubAllGlobals();
});

function configText(allowedClients: readonly string[]): string {
  return [
    `import { github, validateConfig } from ${JSON.stringify(SOURCE_INDEX)};`,
    "",
    "export default validateConfig({",
    `  publicUrl: ${JSON.stringify(HUB_URL)},`,
    '  appId: "my-hub",',
    `  hub: { enabled: true, allowedClients: ${JSON.stringify(allowedClients)} },`,
    "  providers: [github()],",
    "});",
    "",
  ].join("\n");
}

/** check in a complete project for a hub listing `allowedClients`; the hub's JWKS answers with the env's key. */
async function check(allowedClients: readonly string[]): Promise<{ readonly code: number; readonly out: string }> {
  const { env, active } = await completeEnv();
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === JWKS_URL) return Promise.resolve(new Response(jwksBody([active.publicJwk]), { status: 200, headers: { "content-type": "application/json" } }));
    if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost")) return realFetch(input, init);
    return Promise.reject(new Error("test: no request leaves this machine"));
  });
  const dir = newScratch();
  scratches.push(dir);
  const app = join(dir, "app");
  mkdirSync(app);
  gitProject(spawnSync, app);
  writeFileSync(join(app, "evo-auth.config.ts"), configText(allowedClients));
  writeFileSync(join(app, ".env.local"), envText(env));
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["check"], { cwd: app, out: (line) => out.push(line), err: (line) => err.push(line) });
  const all = [...out, ...err].join("\n");
  for (const value of plantedValues(env)) expect(all.includes(value)).toBe(false);
  return { code, out: out.join("\n") };
}

const WARNING = (index: number): string =>
  `WARNING: hub.allowedClients[${index}] is a wildcard: every site at https://<name>.example.com may sign in through this hub. Use a wildcard only for a domain you own; a hub on a shared hosting name such as my-hub.vercel.app would otherwise let every app on that host sign in through it.`;

describe("evo-auth check warns once for each wildcard in hub.allowedClients", () => {
  it("prints one warning naming the covered domain, and the exit code is the one an exact address gives", async () => {
    const exact = await check(["https://notes.example.com/auth/evo/callback", "http://localhost/auth/evo/callback"]);
    expect(exact.out).not.toContain("WARNING: hub.allowedClients");
    const wildcard = await check(["https://*.example.com/auth/evo/callback", "http://localhost/auth/evo/callback"]);
    expect(wildcard.out.split("\n").filter((line) => line.includes("WARNING: hub.allowedClients"))).toEqual([`  ${WARNING(0)}`]);
    expect(wildcard.out).not.toContain("problem: hub.allowedClients");
    expect(wildcard.code).toBe(exact.code);
    expect(wildcard.code, wildcard.out).toBe(0);
  });

  it("prints one warning for each wildcard entry, by position", async () => {
    const result = await check(["https://*.example.com/auth/evo/callback", "https://notes.example.com/auth/evo/callback", "https://*.example.com/other/callback"]);
    expect(result.out.split("\n").filter((line) => line.includes("WARNING: hub.allowedClients"))).toEqual([`  ${WARNING(0)}`, `  ${WARNING(2)}`]);
    expect(result.code).toBe(0);
  });

  it("wildcardWarnings lists nothing for exact and loopback entries", () => {
    const fn = (): undefined => undefined;
    const config = validateConfig({
      publicUrl: HUB_URL,
      appId: "my-hub",
      hub: { enabled: true, allowedClients: ["https://app.example.org/auth/evo/callback", "http://localhost/auth/evo/callback", "http://127.0.0.1/auth/evo/callback"] },
      providers: [{ id: "github", kind: "oauth2" as const, label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn }],
    });
    expect(wildcardWarnings(config)).toEqual([]);
  });
});
