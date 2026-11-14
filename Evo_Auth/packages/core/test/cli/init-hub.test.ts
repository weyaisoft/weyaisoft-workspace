// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0107 ARC-0054 TST-0102
// TST-0102, the init half: evo-auth init --hub <url> writes a config whose providers are [evoHub({ url })], which
// validateConfig accepts with the preset as its one provider, and an .env.example with no provider variable; a url
// that is not a hub's publicUrl (https, or http on loopback for development) is refused before anything is written,
// naming --hub and never the value. Each case runs the command line in its own throwaway git repository under temp/.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { REPO_ROOT, gitProject, newScratch, removeScratch, snapshot } from "./support.js";
import { main } from "../../src/cli/main.js";
import type { AuthConfig } from "../../src/config/index.js";
import { isEvoHubProvider, oidcSettingsOf } from "../../src/providers/oidc.js";

// Each case starts git as a hidden child; on a busy machine that can pass the 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const SOURCE_INDEX = pathToFileURL(join(REPO_ROOT, "packages/core/src/index.ts")).href;

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) removeScratch(dir);
});

/** A new git project whose .env.local is ignored. */
function project(): string {
  const dir = newScratch();
  scratches.push(dir);
  const app = join(dir, "app");
  mkdirSync(app);
  gitProject(spawnSync, app);
  return app;
}

async function init(app: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["init", ...args], { cwd: app, out: (line) => out.push(line), err: (line) => err.push(line), confirm: async () => null } as never);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("evo-auth init --hub <url>", () => {
  for (const hub of ["https://auth.example.com/auth", "http://127.0.0.1:3001/auth"]) {
    it(`writes providers: [evoHub({ url })] for ${new URL(hub).protocol.slice(0, -1)}, which validateConfig accepts, and no provider variable`, async () => {
      const app = project();
      const result = await init(app, "--hub", hub);
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
      const config = readFileSync(join(app, "evo-auth.config.ts"), "utf8");
      expect(config).toContain('import { evoHub, validateConfig } from "@evo-auth/core";');
      expect(config).toMatch(new RegExp(`^ {2}providers: \\[evoHub\\(\\{ url: ${JSON.stringify(hub).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")} \\}\\)\\],$`, "m"));
      expect(config).not.toContain("github");
      const example = readFileSync(join(app, ".env.example"), "utf8");
      expect(example).not.toMatch(/_CLIENT_(ID|SECRET)/);
      expect(example).toContain("\nEVO_AUTH_SECRET=\n");
      // The written config, pointed at the library's source, is a valid config whose one provider is the preset.
      writeFileSync(join(app, "loaded.config.ts"), config.replace('from "@evo-auth/core"', `from ${JSON.stringify(SOURCE_INDEX)}`));
      const loaded = ((await import(pathToFileURL(join(app, "loaded.config.ts")).href)) as { default: AuthConfig }).default;
      expect(loaded.providers).toHaveLength(1);
      expect(isEvoHubProvider(loaded.providers[0])).toBe(true);
      expect(oidcSettingsOf(loaded.providers[0])?.issuer).toBe(hub);
    });
  }

  const refused: readonly [string, string][] = [
    ["http on a host that is not loopback", "http://auth.example.com/auth"],
    ["a bare origin, with no basePath", "https://auth.example.com"],
    ["a query", "https://auth.example.com/auth?next=1"],
    ["a user name", "https://someone@auth.example.com/auth"],
    ["text that is not a URL", "auth.example.com"],
  ];
  for (const [what, hub] of refused) {
    it(`refuses a --hub url with ${what} before writing anything, naming --hub and not the value`, async () => {
      const app = project();
      const before = snapshot(app);
      const result = await init(app, "--hub", hub);
      expect(result.code).toBe(1);
      expect(result.err).toContain("--hub must ");
      expect(result.err).toContain("init changed nothing.");
      expect(result.err).not.toContain(hub);
      expect(result.out).toBe("");
      expect(snapshot(app)).toEqual(before);
    });
  }

  it("is a usage error when --hub has no value", async () => {
    const app = project();
    const result = await init(app, "--hub");
    expect(result.code).toBe(2);
    expect(result.err).toContain("--hub needs a value.");
  });
});
