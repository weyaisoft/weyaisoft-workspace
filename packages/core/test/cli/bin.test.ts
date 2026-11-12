// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 TST-0033
// TST-0033: the built bin, run as a real process the way a user runs it (node with the bin's path), so Node's own
// handling of the command line is part of the test: an option Node takes for itself would never reach the tool. The
// package is built from source into a scratch folder under temp/, so the test needs no earlier build. Every child is
// started hidden, without a shell, with its arguments as a list and standard input closed.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { REPO_ROOT, gitProject, newScratch, removeScratch } from "./support.js";

let scratch: string;
let bin: string;

function hidden(file: string, args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(file, [...args], { cwd, encoding: "utf8", windowsHide: true, shell: false, input: "" });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function evoAuth(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  return hidden(process.execPath, [bin, ...args], cwd);
}

function repository(name: string, ignored: readonly string[]): string {
  const dir = join(scratch, name);
  mkdirSync(dir);
  gitProject(spawnSync, dir, ignored);
  return dir;
}

beforeAll(async () => {
  scratch = newScratch();
  const pkg = join(scratch, "core");
  mkdirSync(pkg);
  copyFileSync(join(REPO_ROOT, "packages/core/package.json"), join(pkg, "package.json"));
  const { default: getExePath } = (await import(pathToFileURL(join(REPO_ROOT, "node_modules/typescript/lib/getExePath.js")).href)) as {
    default: () => string;
  };
  const build = hidden(
    getExePath(),
    ["-p", join(REPO_ROOT, "packages/core/tsconfig.json"), "--outDir", join(pkg, "dist"), "--tsBuildInfoFile", join(scratch, "core.tsbuildinfo")],
    REPO_ROOT,
  );
  expect(build.stdout + build.stderr).toBe("");
  expect(build.status).toBe(0);
  bin = join(pkg, "dist", "cli", "bin.js");
}, 180_000);

afterAll(() => {
  if (scratch !== undefined) removeScratch(scratch);
});

describe("the built evo-auth bin", () => {
  it("keys generate --file creates a new ignored env file", () => {
    const app = repository("generate", [".env.production"]);
    const result = evoAuth(app, "keys", "generate", "--file", ".env.production");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("to .env.production (");
    const env = parseEnv(readFileSync(join(app, ".env.production"), "utf8")) as Record<string, string>;
    const signing = env.EVO_AUTH_SIGNING_KEY!;
    expect(env.EVO_AUTH_PUBLIC_KEYS).toBeDefined();
    expect(result.stdout).not.toContain(signing);
    expect(result.stdout).not.toContain((JSON.parse(signing) as { d: string }).d);
  });

  it("init exits 0 in a fresh repository and writes its three files", () => {
    const app = repository("init", [".env.local"]);
    const result = evoAuth(app, "init");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    for (const name of ["evo-auth.config.ts", ".env.example", ".env.local"]) expect(existsSync(join(app, name))).toBe(true);
    const secret = (parseEnv(readFileSync(join(app, ".env.local"), "utf8")) as Record<string, string>).EVO_AUTH_SECRET!;
    expect(result.stdout).not.toContain(secret);
  });

  it("exits 2 for an unknown command", () => {
    const result = evoAuth(repository("unknown", []), "ban");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("ban is not a command.");
  });

  it("prints its own usage for --help given after the bin's path", () => {
    const result = evoAuth(repository("help", []), "--help");
    expect(result.status).toBe(0);
    expect(result.stdout.startsWith("Usage: evo-auth <command> [options]")).toBe(true);
  });
});
