// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0059 ARC-0002 ARC-0009 TST-0060
// The GitHub provider's export (ARC-0002, ARC-0009): github() on the package root with no options, githubForTesting on
// the testing entry, and the root's built output free of the testing module. The type and build checks run the
// TypeScript compiler (hidden).

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import * as root from "../../src/index.js";
import { githubAt } from "../../src/providers/index.js";
import * as testing from "../../src/testing/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");
const FLAGS = [
  "--ignoreConfig", "--strict", "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext",
  "--lib", "ES2022,DOM", "--types", "", "--skipLibCheck", "--noUncheckedIndexedAccess", "--verbatimModuleSyntax",
];

function compile(args: readonly string[], cwd: string): { status: number | null; output: string } {
  const result = spawnSync(process.execPath, [tsc, ...FLAGS, ...args], { cwd, encoding: "utf8", windowsHide: true, timeout: 180_000 });
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}${result.error?.message ?? ""}` };
}

const emitted: string[] = [];
afterAll(() => {
  for (const folder of emitted) rmSync(folder, { recursive: true, force: true });
});

describe("the package root", () => {
  it("exports github, which takes its one options object", () => {
    expect(typeof root.github).toBe("function");
    expect(root.github.length).toBe(1);
  });

  it("builds github()'s authorize URL on GitHub's login origin", () => {
    const url = new URL(root.github().authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x", redirectUri: "https://app.example.com/auth/github/callback", reauthenticate: false }));
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/login/oauth/authorize");
  });

  it("does not export githubForTesting or the shared builder", () => {
    expect(Object.keys(root)).not.toContain("githubForTesting");
    expect(Object.keys(root)).not.toContain("githubAt");
  });

  it("gives a type error for github({ apiBase }) and a public GithubOptions, and types github() as the public Provider", () => {
    const result = compile(["--noEmit", "github-export-types.ts"], join(here, "fixtures"));
    expect(result.output).toBe("");
    expect(result.status).toBe(0);
  }, 180_000);

  it("types an app-written provider's credentials.clientSecret as string and keeps the hub's credentials type internal", () => {
    const result = compile(["--noEmit", "credentials-types.ts"], join(here, "fixtures"));
    expect(result.output).toBe("");
    expect(result.status).toBe(0);
  }, 180_000);

  it("has built output that does not import the testing module", () => {
    const out = mkdtempSync(join(tmpdir(), "evo-root-emit-"));
    emitted.push(out);
    const result = compile(["--outDir", out, "--declaration", "--rootDir", resolve(here, "..", "..", "src"), resolve(here, "..", "..", "src", "index.ts")], here);
    expect(result.output).toBe("");
    expect(result.status).toBe(0);
    const files = (function list(folder: string): string[] {
      return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? list(join(folder, entry.name)) : [join(folder, entry.name)]));
    })(out);
    expect(files.some((file) => file.endsWith("index.js"))).toBe(true);
    for (const file of files) {
      const relative = file.slice(out.length + 1).replaceAll("\\", "/");
      expect(relative.startsWith("testing/"), `${relative} is emitted for the root`).toBe(false);
      if (file.endsWith(".js") || file.endsWith(".d.ts")) {
        const specifiers = [...readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((match) => match[1] as string);
        for (const specifier of specifiers) expect(specifier, `${relative} imports ${specifier}`).not.toMatch(/(^|\/)testing(\/|\.|$)/);
      }
    }
    const declaration = readFileSync(join(out, "index.d.ts"), "utf8");
    expect(declaration).toMatch(/export \{ github \} from "\.\/providers\/github\.js";/);
  }, 180_000);
});

describe("the testing entry", () => {
  it("exports githubForTesting, which builds the provider the shared builder builds", () => {
    expect(typeof testing.githubForTesting).toBe("function");
    const origins = { loginBase: "http://127.0.0.1:1", apiBase: "http://127.0.0.1:1" };
    const made = testing.githubForTesting(origins);
    expect(Object.keys(made).sort()).toEqual(Object.keys(githubAt("githubForTesting", origins)).sort());
    const url = new URL(made.authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x", redirectUri: "https://app.example.com/auth/github/callback", reauthenticate: false }));
    expect(url.origin).toBe("http://127.0.0.1:1");
  });
});
