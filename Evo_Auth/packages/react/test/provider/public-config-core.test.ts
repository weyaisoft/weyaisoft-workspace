// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0018 IMP-0018 TST-0017
// TST-0017's pairing of the two packages: what @evo-auth/core's publicConfig returns, as a type and as run-time data,
// against this package's own PublicConfig and its check. The type half runs the TypeScript compiler (hidden)
// over fixtures: one must compile clean, and two must fail, one where core adds a field and one where it drops a
// field, so the check is not vacuous in either direction.
// @vitest-environment node

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { github, publicConfig, validateConfig } from "@evo-auth/core";
import { describe, expect, it } from "vitest";

import { checkPublicConfig } from "../../src/provider/config.js";

const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");

function typecheck(file: string): { status: number | null; output: string } {
  const result = spawnSync(
    process.execPath,
    [
      tsc,
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--target", "ES2022",
      "--module", "NodeNext",
      "--moduleResolution", "NodeNext",
      "--lib", "ES2022,DOM",
      "--types", "",
      "--skipLibCheck",
      "--noUncheckedIndexedAccess",
      "--verbatimModuleSyntax",
      file,
    ],
    { cwd: fixtures, encoding: "utf8", windowsHide: true, timeout: 180_000 },
  );
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}${result.error?.message ?? ""}` };
}

describe("core's PublicConfig type and React's", () => {
  it("are assignable to each other and name the same keys", () => {
    const result = typecheck("public-config-accepts.ts");
    expect(result.output).toBe("");
    expect(result.status).toBe(0);
  }, 180_000);

  it("stop matching when core adds a field React's type lacks", () => {
    const result = typecheck("public-config-core-adds.ts");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("public-config-core-adds.ts");
    expect(result.output).toContain("publicUrl");
  }, 180_000);

  it("stop matching when core drops a field React needs", () => {
    const result = typecheck("public-config-core-drops.ts");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("public-config-core-drops.ts");
    expect(result.output).toContain("loopGuardParam");
  }, 180_000);
});

describe("core's publicConfig output through React's check", () => {
  const configs: readonly [string, Record<string, unknown>][] = [
    ["the default config", { publicUrl: "https://app.example.com/auth" }],
    ["the development cookie mode", { publicUrl: "http://localhost:3000/auth", cookies: { devMode: true } }],
    ["a custom cookie prefix", { publicUrl: "https://app.example.com/auth", cookies: { prefix: "acme" } }],
  ];

  it.each(configs)("passes for %s and comes back unchanged", (_name, input) => {
    const given = publicConfig(validateConfig({ ...input, providers: [github()] }));
    const checked = checkPublicConfig(given);
    expect(checked).toEqual(given);
    expect(checked.providers).toEqual([{ id: "github", label: "GitHub", icon: github().icon }]);
  });

  it("carries passkeys through as the server set it", () => {
    for (const enabled of [true, false]) {
      const given = publicConfig(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()], passkeys: { enabled } }));
      expect(checkPublicConfig(given).passkeys).toBe(enabled);
    }
  });

  it("carries organizations through as the server set it: off with no roles, or on with each role's key and label", () => {
    const off = publicConfig(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }));
    expect(checkPublicConfig(off).organizations).toEqual({ enabled: false, roles: [] });
    const on = publicConfig(
      validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()], organizations: { enabled: true, invitationUrl: "https://app.example.com/invite" } }),
    );
    expect(checkPublicConfig(on).organizations).toEqual({ enabled: true, roles: [{ key: "admin", label: "Admin" }, { key: "member", label: "Member" }] });
  });

  it("carries password through as the server set it while passwords are on, and has none while they are off", () => {
    const base = { publicUrl: "https://app.example.com/auth", providers: [github()] };
    const off = publicConfig(validateConfig(base));
    expect("password" in checkPublicConfig(off)).toBe(false);
    const on = publicConfig(validateConfig({ ...base, email: { sender: () => Promise.resolve() }, emailAuth: { password: true }, password: { minLength: 10, breachCheck: false } }));
    expect(checkPublicConfig(on)).toEqual(on);
    expect(checkPublicConfig(on).password).toEqual({ minLength: 10, breachCheck: false });
  });

  it("accepts the same output with one more field and returns it without that field", () => {
    const given = publicConfig(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }));
    expect(checkPublicConfig({ ...given, publicUrl: "https://app.example.com/auth" })).toEqual(given);
  });

  it("refuses the same output with a field missing, so the check is the one doing the work", () => {
    const { basePath: _basePath, ...rest } = publicConfig(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }));
    expect(() => checkPublicConfig(rest)).toThrow("publicConfig.basePath");
  });
});
