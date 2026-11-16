// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0033 REQ-0060 REQ-0071 TST-0052
// TST-0052 from a fresh clone: the repository is cloned from its committed state into a scratch folder under temp/,
// its packages installed from the lockfile with no network (--offline, from the local package store) and built, and
// the built bin is run the way a user runs it, node with the bin's path, hidden, from the fixture folder inside the
// clone. There the fixture config imports @evo-auth/core by name and Node resolves it to the clone's own build, and
// loads the config through its built-in TypeScript type stripping. The env file is written for one run and removed
// with the clone; the JWKS comes from a local server. The lowest Node version the bin runs on is the one the
// package's engines field names.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  type Env,
  GITHUB_ID,
  GITHUB_SECRET,
  MASTER,
  PUBLIC,
  SIGNING,
  STAGED,
  completeEnv,
  configText,
  envText,
  jwksServer,
  newKey,
  newSecret,
  plantedValues,
} from "./support.js";
import { REPO_ROOT, newScratch, removeScratch } from "../cli/support.js";
import { jwkThumbprintSync } from "../../src/crypto/ecdsa.js";
import { serializePublicSet } from "../../src/keys/index.js";

/** The engines field of @evo-auth/core: the lowest Node version that runs the bin and loads a TypeScript config. */
const ENGINES = "^22.18.0 || >=23.6.0";

interface Ran {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function hidden(file: string, args: readonly string[], cwd: string, input = ""): Ran {
  const result = spawnSync(file, [...args], { cwd, encoding: "utf8", windowsHide: true, shell: false, input, maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function mustRun(file: string, args: readonly string[], cwd: string): void {
  const result = hidden(file, args, cwd);
  if (result.status !== 0) throw new Error(`${args.slice(0, 3).join(" ")} exited ${result.status}: ${result.stderr.slice(-2000)}`);
}

let scratch: string;
let clone: string;
let fixture: string;
let bin: string;
let jwks: Awaited<ReturnType<typeof jwksServer>>;
const planted = new Set<string>();
const outputs: string[] = [];

beforeAll(async () => {
  // pnpm sets npm_execpath to its own script when it runs the tests; it is started with this Node, hidden.
  const pnpm = process.env.npm_execpath;
  if (pnpm === undefined || !/pnpm/i.test(pnpm)) throw new Error("run this test through pnpm (pnpm test:core), which names its own script in npm_execpath");
  scratch = newScratch();
  // The project is the Git repository's root, or a folder inside a larger repository (the monorepo): Git names the
  // checkout's top and this folder's path below it, and the clone of the top holds the project at that same path.
  const top = hidden("git", ["rev-parse", "--show-toplevel"], REPO_ROOT);
  const prefix = hidden("git", ["rev-parse", "--show-prefix"], REPO_ROOT);
  if (top.status !== 0 || prefix.status !== 0) throw new Error(`git rev-parse exited ${top.status}: ${top.stderr.slice(-2000)}`);
  const checkout = join(scratch, "clone");
  mustRun("git", ["clone", "-q", "--no-hardlinks", "--", top.stdout.trim(), checkout], scratch);
  clone = join(checkout, prefix.stdout.trim());
  mustRun(process.execPath, [pnpm, "install", "--frozen-lockfile", "--offline", "--ignore-scripts"], clone);
  mustRun(process.execPath, [pnpm, "run", "build"], clone);
  fixture = join(clone, "packages", "core", "test", "cli-check", "fixture");
  bin = join(clone, "packages", "core", "dist", "cli", "bin.js");
  jwks = await jwksServer();
  writeFileSync(join(fixture, "evo-auth.config.ts"), configText(jwks.port));
}, 900_000);

afterAll(async () => {
  await jwks?.close();
  if (scratch !== undefined) removeScratch(scratch);
});

/**
 * Runs the built bin, hidden, with `input` on standard input. Asynchronous, so the JWKS server in this process keeps
 * answering while the child runs.
 */
async function evoAuth(args: readonly string[], input = ""): Promise<Ran> {
  const result = await new Promise<Ran>((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: fixture, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(input);
  });
  outputs.push(result.stdout, result.stderr);
  return result;
}

function writeEnv(env: Env): void {
  for (const value of plantedValues(env)) planted.add(value);
  writeFileSync(join(fixture, ".env.local"), envText(env));
}

function expectNoValue(text: string): void {
  for (const value of planted) expect(text.includes(value)).toBe(false);
}

describe("evo-auth check from a fresh clone", () => {
  it("names every missing setting and exits 1 when there is no env file", async () => {
    rmSync(join(fixture, ".env.local"), { force: true });
    const result = await evoAuth(["check"]);
    expect(result.status).toBe(1);
    for (const name of [MASTER, SIGNING, PUBLIC]) expect(result.stdout).toContain(`problem: ${name}: is not set`);
    expect(result.stdout).toContain(`problem: ${GITHUB_ID} and ${GITHUB_SECRET}: are not set, and the config enables github`);
    expect(result.stdout).toContain(".env.local does not exist, so every variable is read as not set.");
    expect(result.stderr).toBe("");
  });

  it("exits 0 on the complete fixture and prints the callback URL, the wildcard warning, the address mode and the cookie mode", async () => {
    const { env, active } = await completeEnv();
    writeEnv(env);
    jwks.serve([active.publicJwk]);
    const result = await evoAuth(["check"]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Register this callback URL with GitHub: http://127.0.0.1:${jwks.port}/auth/github/callback`);
    expect(result.stdout).toContain("WARNING: wildcard redirect matching must be off on the GitHub OAuth app.");
    expect(result.stdout).toContain("Client-address mode: connection_address");
    expect(result.stdout).toContain("Development cookie mode: on");
    expect(result.stdout.trimEnd().endsWith("check found no problems.")).toBe(true);
    expectNoValue(result.stdout + result.stderr);
  });

  it("names a weak master secret and a differing published set, and exits 1", async () => {
    const { env, active } = await completeEnv();
    env[MASTER] = newSecret(31);
    writeEnv(env);
    const other = await newKey();
    jwks.serve([other.publicJwk]);
    const result = await evoAuth(["check"]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`problem: ${MASTER}: decodes to fewer than 32 bytes`);
    expect(result.stdout).toContain(`it lacks kid ${jwkThumbprintSync(active.publicJwk)}`);
    expectNoValue(result.stdout + result.stderr);
  });

  it("keys activate reads the confirmation from standard input: nothing changes without it, yes activates, and the printed command rolls back", async () => {
    const { env, active } = await completeEnv();
    const staged = await newKey();
    env[PUBLIC] = serializePublicSet([active.publicJwk, staged.publicJwk]);
    env[STAGED] = staged.text;
    writeEnv(env);
    jwks.serve([active.publicJwk, staged.publicJwk]);
    const before = readFileSync(join(fixture, ".env.local"));

    let result = await evoAuth(["keys", "activate", jwkThumbprintSync(staged.publicJwk)]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Not confirmed. Nothing was written.");
    expect(readFileSync(join(fixture, ".env.local")).equals(before)).toBe(true);

    result = await evoAuth(["keys", "activate", jwkThumbprintSync(staged.publicJwk)], "yes\n");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    let written = parseEnv(readFileSync(join(fixture, ".env.local"), "utf8")) as Record<string, string>;
    expect(written[SIGNING]).toBe(staged.text);
    expect(written[STAGED]).toBe(active.text);
    const printed = /To roll back: evo-auth keys activate (\S+) \(available until \S+\)/.exec(result.stdout);
    expect(printed?.[1]).toBe(jwkThumbprintSync(active.publicJwk));
    expectNoValue(result.stdout + result.stderr);

    result = await evoAuth(["keys", "activate", printed![1]!], "yes\n");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    written = parseEnv(readFileSync(join(fixture, ".env.local"), "utf8")) as Record<string, string>;
    expect(written[SIGNING]).toBe(active.text);
    expect(written[STAGED]).toBe(staged.text);
    expectNoValue(result.stdout + result.stderr);
  });

  it("states the lowest Node version it runs on in the package's engines", () => {
    const manifest = JSON.parse(readFileSync(join(clone, "packages", "core", "package.json"), "utf8")) as { engines?: { node?: unknown } };
    expect(manifest.engines?.node).toBe(ENGINES);
  });

  it("printed no planted secret value in any run", () => {
    expect(planted.size).toBeGreaterThan(5);
    expectNoValue(outputs.join("\n"));
  });
});
