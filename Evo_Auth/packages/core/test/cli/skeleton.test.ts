// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 ARC-0004 TST-0033
// TST-0033: the evo-auth.config.ts that init writes exports validateConfig({...}) from @evo-auth/core with
// providers: [github()], type-checks against the built package and runs, and .env.example lists GitHub's two
// credential variables as required with no value. The package is built from source into a scratch node_modules under temp/, so
// the test needs no earlier build and writes nothing outside its scratch folder. Every child starts hidden.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { REPO_ROOT, gitProject, newScratch, removeScratch } from "./support.js";
import { main } from "../../src/cli/main.js";
import { providerCredentialNames } from "../../src/config/definition.js";

let scratch: string;
let app: string;
let tsc: string;

function hidden(file: string, args: readonly string[], cwd: string): { status: number | null; output: string } {
  const result = spawnSync(file, [...args], { cwd, encoding: "utf8", windowsHide: true, shell: false, input: "" });
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

beforeAll(async () => {
  scratch = newScratch();
  app = join(scratch, "app");
  mkdirSync(app);
  gitProject(spawnSync, app);
  const lines: string[] = [];
  const code = await main(["init"], { cwd: app, out: (l) => lines.push(l), err: (l) => lines.push(l) });
  expect(code).toBe(0);

  const { default: getExePath } = (await import(pathToFileURL(join(REPO_ROOT, "node_modules/typescript/lib/getExePath.js")).href)) as {
    default: () => string;
  };
  tsc = getExePath();
  const pkg = join(app, "node_modules", "@evo-auth", "core");
  mkdirSync(pkg, { recursive: true });
  copyFileSync(join(REPO_ROOT, "packages/core/package.json"), join(pkg, "package.json"));
  const build = hidden(
    tsc,
    ["-p", join(REPO_ROOT, "packages/core/tsconfig.json"), "--outDir", join(pkg, "dist"), "--tsBuildInfoFile", join(scratch, "core.tsbuildinfo")],
    REPO_ROOT,
  );
  expect(build.output).toBe("");
  expect(build.status).toBe(0);
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "app", private: true, type: "module" }));
}, 180_000);

afterAll(() => {
  if (scratch !== undefined) removeScratch(scratch);
});

describe("evo-auth.config.ts", () => {
  it("exports validateConfig({...}) imported from @evo-auth/core, with GitHub enabled", () => {
    const source = readFileSync(join(app, "evo-auth.config.ts"), "utf8");
    expect(source).toContain('import { github, validateConfig } from "@evo-auth/core";');
    expect(source).toMatch(/^export default validateConfig\(\{$/m);
    expect(source).toMatch(/^  providers: \[github\(\)\],$/m);
    const { clientId, clientSecret } = providerCredentialNames("github");
    expect(source).toContain(`  // GitHub needs its client id and secret in the environment: ${clientId} and ${clientSecret}.\n  providers:`);
  });

  it("type-checks against the built package", () => {
    writeFileSync(
      join(app, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          lib: ["ES2022", "DOM"],
          types: [],
          strict: true,
          noEmit: true,
          allowImportingTsExtensions: true,
        },
        files: ["evo-auth.config.ts"],
      }),
    );
    const checked = hidden(tsc, ["-p", join(app, "tsconfig.json")], app);
    expect(checked.output).toBe("");
    expect(checked.status).toBe(0);
  });

  it("runs, and validateConfig accepts the skeleton as written", () => {
    const ran = hidden(
      process.execPath,
      ["--input-type=module", "-e", 'const { default: c } = await import("./evo-auth.config.ts"); console.log(JSON.stringify([c.publicUrl, c.providers.map((p) => p.id)]));'],
      app,
    );
    expect(ran.status).toBe(0);
    expect(ran.output.trim()).toBe(JSON.stringify(["http://localhost:3000/auth", ["github"]]));
  });
});

describe(".env.example beside the skeleton", () => {
  it("lists GitHub's client id and secret as required, with no value written for either", () => {
    const lines = readFileSync(join(app, ".env.example"), "utf8").split("\n");
    const { clientId, clientSecret } = providerCredentialNames("github");
    // Each is assigned once, empty; the comment above it may name it as the example of the naming rule.
    for (const name of [clientId, clientSecret]) {
      expect(lines.filter((line) => new RegExp(`^(# )?${name}=`).test(line))).toEqual([`${name}=`]);
    }
    expect(lines).toContain("EVO_AUTH_SECRET=");
    expect(readFileSync(join(app, ".env.local"), "utf8")).not.toContain("GITHUB");
  });
});
