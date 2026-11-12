// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 TST-0033
// TST-0033: evo-auth init and keys write what they should, refuse what they should and change nothing when they
// refuse, keep every other line of the env file, start every child hidden with no shell and no secret in its
// arguments, and print no secret. Each case runs the command line in its own throwaway git repository under temp/.
// Every child process and every file opened by the command line is recorded through pass-through mocks.
import type * as ChildProcess from "node:child_process";
import type * as Fs from "node:fs";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { parseEnv } from "node:util";

import { afterEach, describe, expect, it, vi } from "vitest";

import { REPO_ROOT, gitProject, newScratch, removeScratch, runQuiet, snapshot } from "./support.js";
import { redactValues } from "../../src/cli/convex.js";
import { samePath } from "../../src/cli/key-file.js";
import { USAGE, main } from "../../src/cli/main.js";
import { ENV_VARIABLES, PROVIDER_CREDENTIALS } from "../../src/config/definition.js";
import { jwkThumbprintSync } from "../../src/crypto/ecdsa.js";
import { base64urlDecode, base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import { publicSetOf } from "../../src/keys/index.js";
import { SecretsError, fromEnv } from "../../src/secrets/index.js";

const recorded = vi.hoisted(() => ({
  spawns: [] as { file: string; args: string[]; options: Record<string, unknown>; status?: number | null }[],
  opens: [] as { path: string; flags: unknown; mode: unknown }[],
  /** The next file step of this kind fails once, as a full disk or a locked file would make it. */
  failNext: "" as "" | "rename" | "write" | "sync",
  /**
   * When set, sees each child the command line starts and may answer in its place, as a broken or missing git would.
   * Nothing on the machine changes: the real git and every setting stay as they are.
   */
  intercept: null as
    | null
    | ((file: string, args: string[], options: Record<string, unknown>, actual: typeof ChildProcess.spawnSync) => unknown),
}));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>();
  const spawnSync = (file: string, args: readonly string[], options: Record<string, unknown>) => {
    const call: (typeof recorded.spawns)[number] = { file, args: [...args], options };
    recorded.spawns.push(call);
    const answer = recorded.intercept?.(file, [...args], options, actual.spawnSync);
    const result = answer !== undefined ? answer : actual.spawnSync(file, args, options);
    call.status = (result as { status: number | null }).status;
    return result;
  };
  return { ...actual, spawnSync };
});

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof Fs>();
  const openSync = (path: Fs.PathLike, flags?: Fs.OpenMode, mode?: Fs.Mode | null) => {
    recorded.opens.push({ path: String(path), flags, mode });
    return actual.openSync(path, flags, mode);
  };
  const failing = (step: "rename" | "write" | "sync"): void => {
    if (recorded.failNext !== step) return;
    recorded.failNext = "";
    throw Object.assign(new Error(`injected ${step} failure`), { code: "EIO" });
  };
  const renameSync: typeof actual.renameSync = (from, to) => {
    failing("rename");
    actual.renameSync(from, to);
  };
  const writeSync = ((fd: number, data: Uint8Array) => {
    failing("write");
    return actual.writeSync(fd, data);
  }) as typeof actual.writeSync;
  const fsyncSync: typeof actual.fsyncSync = (fd) => {
    failing("sync");
    actual.fsyncSync(fd);
  };
  return { ...actual, openSync, renameSync, writeSync, fsyncSync };
});

const realChild = await vi.importActual<typeof ChildProcess>("node:child_process");

const MASTER = "EVO_AUTH_SECRET";
const SIGNING = "EVO_AUTH_SIGNING_KEY";
const PUBLIC = "EVO_AUTH_PUBLIC_KEYS";
const STAGED = "EVO_AUTH_STAGED_SIGNING_KEY";
const PROXY = "EVO_AUTH_PROXY_SECRET";
const VERSION = (JSON.parse(readFileSync(join(REPO_ROOT, "packages/core/package.json"), "utf8")) as { version: string }).version;
const TARBALLS = ["core", "convex", "react"].map((name) => `evo-auth-${name}-${VERSION}.tgz`);

/** Every line any command printed in this file, and every secret any command wrote; the last case compares them. */
const transcript: string[] = [];
const secrets = new Set<string>();

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

async function run(cwd: string, ...argv: string[]): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { cwd, out: (line) => out.push(line), err: (line) => err.push(line) });
  transcript.push(...out, ...err);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** The env file's variables as Node's own parser reads them, and each secret value in it remembered for the scans. */
function readEnvFile(path: string): Record<string, string> {
  const env = parseEnv(readFileSync(path, "utf8")) as Record<string, string>;
  for (const name of [MASTER, SIGNING, STAGED]) {
    const value = env[name];
    if (value === undefined) continue;
    secrets.add(value);
    if (name !== MASTER) secrets.add((JSON.parse(value) as { d: string }).d);
  }
  return env;
}

function expectNoSecret(text: string): void {
  for (const value of secrets) expect(text.includes(value)).toBe(false);
}

const scratches: string[] = [];

function project(ignored?: readonly string[]): string {
  const dir = newScratch();
  scratches.push(dir);
  const app = join(dir, "app");
  mkdirSync(app);
  gitProject(realChild.spawnSync, app, ignored);
  return app;
}

afterEach(() => {
  for (const dir of scratches.splice(0)) removeScratch(dir);
});

/** What the stand-in prints besides its success line: the value JSON-escaped, one key member alone, or the value on stderr. */
type EchoMode = "escaped" | "member" | "stderr-line";

/**
 * A stand-in for the Convex command line: records its arguments and standard input, fails when asked to, and, when
 * given an echo mode, prints the value back the way a careless command might.
 */
function fakeConvex(app: string): {
  calls: () => { argv: string[]; input: string }[];
  fail: () => void;
  echo: (mode: EchoMode) => void;
} {
  const pkg = join(app, "node_modules", "convex");
  mkdirSync(join(pkg, "bin"), { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "convex", version: "0.0.0", bin: { convex: "bin/main.cjs" } }));
  writeFileSync(
    join(pkg, "bin", "main.cjs"),
    [
      'const fs = require("node:fs");',
      'const path = require("node:path");',
      'let input = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => { input += chunk; });',
      'process.stdin.on("end", () => {',
      '  const log = path.join(__dirname, "..", "calls.json");',
      '  const calls = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : [];',
      "  calls.push({ argv: process.argv.slice(2), input });",
      "  fs.writeFileSync(log, JSON.stringify(calls));",
      '  if (fs.existsSync(path.join(__dirname, "..", "fail"))) {',
      '    process.stderr.write("refused the value " + input + "\\n");',
      "    process.exit(1);",
      "  }",
      '  const modeFile = path.join(__dirname, "..", "mode");',
      '  const mode = fs.existsSync(modeFile) ? fs.readFileSync(modeFile, "utf8") : "";',
      '  if (mode === "escaped") process.stdout.write("stored \\"" + JSON.stringify(input).slice(1, -1) + "\\"\\n");',
      '  if (mode === "member") {',
      "    const parsed = JSON.parse(input);",
      '    process.stdout.write("member " + (Array.isArray(parsed) ? parsed[0].x : parsed.d) + "\\n");',
      "  }",
      '  if (mode === "stderr-line") process.stderr.write("warning: could not confirm " + input + " was stored; retrying\\n");',
      '  process.stdout.write("Successfully set " + process.argv[4] + "\\n");',
      "});",
      "",
    ].join("\n"),
  );
  return {
    calls: () => {
      const log = join(pkg, "calls.json");
      try {
        return JSON.parse(readFileSync(log, "utf8")) as { argv: string[]; input: string }[];
      } catch {
        return [];
      }
    },
    fail: () => writeFileSync(join(pkg, "fail"), ""),
    echo: (mode) => writeFileSync(join(pkg, "mode"), mode),
  };
}

describe("evo-auth init", () => {
  it("writes the config skeleton, .env.example and the master secret, and prints the install command", async () => {
    const app = project();
    const result = await run(app, "init");
    expect(result.code).toBe(0);
    expect(readFileSync(join(app, "evo-auth.config.ts"), "utf8")).toMatch(
      /import \{ validateConfig \} from "@evo-auth\/core";[\s\S]*export default validateConfig\(\{/,
    );
    expect(readFileSync(join(app, ".env.example"), "utf8")).toContain(`\n${MASTER}=\n`);
    const env = readEnvFile(join(app, ".env.local"));
    expect(Object.keys(env)).toEqual([MASTER]);
    const decoded = base64urlDecode(env[MASTER]);
    expect(decoded?.length).toBe(32);
    expect(base64urlEncode(decoded!)).toBe(env[MASTER]);
    expect(result.out).toContain(`Wrote ${MASTER} to .env.local`);
    expectNoSecret(result.out + result.err);
  });

  it("generates a different master secret in each project", async () => {
    const first = project();
    const second = project();
    expect((await run(first, "init")).code).toBe(0);
    expect((await run(second, "init")).code).toBe(0);
    expect(readEnvFile(join(first, ".env.local"))[MASTER]).not.toBe(readEnvFile(join(second, ".env.local"))[MASTER]);
  });

  for (const existing of ["evo-auth.config.ts", ".env.example"]) {
    it(`refuses when ${existing} exists and changes nothing`, async () => {
      const app = project();
      writeFileSync(join(app, existing), "kept as it was\n");
      const before = snapshot(app);
      const result = await run(app, "init");
      expect(result.code).toBe(1);
      expect(result.err).toContain(`${existing} already exists`);
      expect(snapshot(app)).toEqual(before);
    });
  }

  it("refuses to run twice, changing nothing the second time", async () => {
    const app = project();
    expect((await run(app, "init")).code).toBe(0);
    readEnvFile(join(app, ".env.local"));
    const before = snapshot(app);
    const result = await run(app, "init");
    expect(result.code).toBe(1);
    expect(result.err).toContain("evo-auth.config.ts already exists");
    expect(result.err).toContain(`.env.local already assigns ${MASTER}`);
    expect(snapshot(app)).toEqual(before);
    expectNoSecret(result.out + result.err);
  });

  it("refuses an env file that already assigns the master secret, even with the other files absent", async () => {
    const app = project();
    writeFileSync(join(app, ".env.local"), `${MASTER}=${base64urlEncode(randomBytes(32))}\n`);
    readEnvFile(join(app, ".env.local"));
    const before = snapshot(app);
    const result = await run(app, "init");
    expect(result.code).toBe(1);
    expect(snapshot(app)).toEqual(before);
    expectNoSecret(result.out + result.err);
  });

  it("refuses when git does not ignore the env file, changing nothing", async () => {
    const app = project([]);
    const result = await run(app, "init");
    expect(result.code).toBe(1);
    expect(result.err).toContain(".env.local is not ignored by git");
    expect(result.err).toContain("Add it to .gitignore");
    expect(snapshot(app)).toEqual({});
  });

  it("refuses outside a git work tree, changing nothing", async () => {
    const dir = newScratch();
    scratches.push(dir);
    const plain = join(dir, "plain");
    mkdirSync(plain);
    const saved = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = dir;
    try {
      const result = await run(plain, "init");
      expect(result.code).toBe(1);
      expect(result.err).toContain("git cannot confirm that .env.local is ignored");
    } finally {
      if (saved === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = saved;
    }
    expect(snapshot(plain)).toEqual({});
  });

  it("prints the install command by file path in the working directory by default", async () => {
    const result = await run(project(), "init");
    const line = result.out.split("\n").filter((l) => l.includes("npm install"));
    expect(line).toEqual([`  npm install ${TARBALLS.map((name) => `./${name}`).join(" ")}`]);
  });

  it("prints the install command by URL when --from is a URL prefix", async () => {
    const result = await run(project(), "init", "--from", "https://example.com/releases/v1");
    expect(result.code).toBe(0);
    expect(result.out).toContain(`npm install ${TARBALLS.map((name) => `https://example.com/releases/v1/${name}`).join(" ")}`);
  });

  it("prints the install command by file path when --from is a folder", async () => {
    const app = project();
    mkdirSync(join(app, "tarballs"));
    const result = await run(app, "init", "--from", "tarballs");
    expect(result.code).toBe(0);
    expect(result.out).toContain(`npm install ${TARBALLS.map((name) => `.${sep}tarballs${sep}${name}`).join(" ")}`);
  });

  for (const [what, from] of [
    ["a missing folder", "no-such-folder"],
    ["a URL with a query", "https://example.com/releases?v=1"],
    ["a URL that is not http or https", "ftp://example.com/releases/"],
  ] as const) {
    it(`refuses a --from that is ${what}, changing nothing`, async () => {
      const app = project();
      const result = await run(app, "init", "--from", from);
      expect(result.code).toBe(1);
      expect(result.err).toContain("--from");
      expect(snapshot(app)).toEqual({ ".gitignore": ".env.local\n" });
    });
  }
});

describe(".env.example", () => {
  const definedNames = new Set([
    ...ENV_VARIABLES.map((v) => v.name),
    ...Object.values(PROVIDER_CREDENTIALS).flatMap((c) => [c.clientId, c.clientSecret]),
  ]);

  it("lists every EVO_AUTH_* name of the config definition: the required ones empty, the optional ones commented out", async () => {
    const app = project();
    await run(app, "init");
    const lines = readFileSync(join(app, ".env.example"), "utf8").split("\n");
    const active = lines.filter((l) => /^EVO_AUTH_\w+=/.test(l));
    const commented = lines.filter((l) => /^# EVO_AUTH_\w+=/.test(l));
    expect(active).toEqual([`${MASTER}=`, `${SIGNING}=`, `${PUBLIC}=`]);
    const commentedNames = commented.map((l) => l.slice(2, -1));
    expect(commentedNames).toContain(PROXY);
    for (const credentials of Object.values(PROVIDER_CREDENTIALS)) {
      expect(commentedNames).toContain(credentials.clientId);
      expect(commentedNames).toContain(credentials.clientSecret);
    }
    expect(new Set([...active.map((l) => l.slice(0, -1)), ...commentedNames])).toEqual(definedNames);
  });

  it("starts under fromEnv when copied with only the required lines filled", async () => {
    const app = project();
    await run(app, "init");
    expect((await run(app, "keys", "generate")).code).toBe(0);
    const filled = readEnvFile(join(app, ".env.local"));
    const template = readFileSync(join(app, ".env.example"), "utf8");
    const copy = template.replace(/^(EVO_AUTH_\w+)=$/gm, (_line, name: string) => `${name}=${filled[name]}`);
    const env = parseEnv(copy) as Record<string, string>;
    expect(Object.keys(env).sort()).toEqual([MASTER, PUBLIC, SIGNING].sort());
    const secretsObject = fromEnv(env, "auth");
    expect((await secretsObject.signingKey()).kid).toBe(jwkThumbprintSync(JSON.parse(filled[PUBLIC]!)[0]));
  });

  it("is refused by fromEnv when copied with the required lines left empty", async () => {
    const app = project();
    await run(app, "init");
    const env = parseEnv(readFileSync(join(app, ".env.example"), "utf8")) as Record<string, string>;
    expect(() => fromEnv(env, "auth")).toThrow(SecretsError);
  });
});

describe("evo-auth keys generate", () => {
  it("writes EVO_AUTH_SIGNING_KEY and EVO_AUTH_PUBLIC_KEYS that fromEnv loads, beside init's master secret", async () => {
    const app = project();
    await run(app, "init");
    const result = await run(app, "keys", "generate");
    expect(result.code).toBe(0);
    const env = readEnvFile(join(app, ".env.local"));
    expect(Object.keys(env).sort()).toEqual([MASTER, SIGNING, PUBLIC].sort());
    const secretsObject = fromEnv(env, "auth");
    const published = publicSetOf(secretsObject);
    expect(published).toHaveLength(1);
    expect((await secretsObject.signingKey()).kid).toBe(jwkThumbprintSync(published[0]));
    expect(result.out).toContain(`Wrote ${SIGNING} and ${PUBLIC} to .env.local`);
    expectNoSecret(result.out + result.err);
  });

  it("keeps every other line of an existing env file byte for byte", async () => {
    const app = project();
    const original = "# local settings\r\nOTHER=1\r\n\r\nexport QUOTED=\"a b\" # note\r\nLATIN=caf\xe9\r\nBROKEN LINE\r\n";
    writeFileSync(join(app, ".env.local"), Buffer.from(original, "latin1"));
    expect((await run(app, "keys", "generate")).code).toBe(0);
    const after = readFileSync(join(app, ".env.local"), "latin1");
    expect(after.startsWith(original)).toBe(true);
    expect(after.slice(original.length)).toMatch(new RegExp(`^${SIGNING}=\\{[^\\r\\n]*\\}\\r\\n${PUBLIC}=\\[[^\\r\\n]*\\]\\r\\n$`));
    readEnvFile(join(app, ".env.local"));
  });

  it("ends an unterminated last line before adding the keys, and changes nothing else", async () => {
    const app = project();
    writeFileSync(join(app, ".env.local"), "OTHER=1");
    expect((await run(app, "keys", "generate")).code).toBe(0);
    const after = readFileSync(join(app, ".env.local"), "latin1");
    expect(after.startsWith("OTHER=1\n")).toBe(true);
    expect(Object.keys(readEnvFile(join(app, ".env.local"))).sort()).toEqual(["OTHER", SIGNING, PUBLIC].sort());
  });

  it("refuses when keys already exist, changing nothing", async () => {
    const app = project();
    expect((await run(app, "keys", "generate")).code).toBe(0);
    readEnvFile(join(app, ".env.local"));
    const before = snapshot(app);
    const result = await run(app, "keys", "generate");
    expect(result.code).toBe(1);
    expect(result.err).toContain(`.env.local already holds ${SIGNING} and ${PUBLIC}`);
    expect(snapshot(app)).toEqual(before);
    expectNoSecret(result.out + result.err);
  });

  it("refuses an env file that git tracks, changing nothing", async () => {
    const app = project();
    writeFileSync(join(app, ".env.local"), "OTHER=1\n");
    runQuiet(realChild.spawnSync, "git", ["add", "-f", ".env.local"], app);
    const before = snapshot(app);
    const result = await run(app, "keys", "generate");
    expect(result.code).toBe(1);
    expect(result.err).toContain(".env.local is tracked by git");
    expect(result.err).toContain("git rm --cached");
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses an env file that git does not ignore, changing nothing", async () => {
    const app = project();
    const before = snapshot(app);
    const result = await run(app, "keys", "generate", "--file", ".env.production");
    expect(result.code).toBe(1);
    expect(result.err).toContain(".env.production is not ignored by git");
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses an env file whose folder is in no git repository, changing nothing", async () => {
    const app = project();
    const scratch = dirname(app);
    mkdirSync(join(scratch, "outside"));
    const before = snapshot(scratch);
    const saved = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = scratch;
    try {
      const result = await run(app, "keys", "generate", "--file", "../outside/.env.local");
      expect(result.code).toBe(1);
      expect(result.err).toContain("its folder is not in a git repository");
    } finally {
      if (saved === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = saved;
    }
    expect(snapshot(scratch)).toEqual(before);
  });

  it("refuses an env file under a linked folder that git ignores when the real folder is not ignored", async () => {
    // .gitignore lists the link "shared"; the key would land in real/.env.local, which git would commit.
    const app = project(["shared"]);
    mkdirSync(join(app, "real"));
    symlinkSync(join(app, "real"), join(app, "shared"), "junction");
    const before = snapshot(app);
    const result = await run(app, "keys", "generate", "--file", join("shared", ".env.local"));
    expect(result.code).toBe(1);
    expect(result.err).toContain(`${join("real", ".env.local")} is not ignored by git`);
    expect(snapshot(app)).toEqual(before);
    expect(readdirSync(join(app, "real"))).toEqual([]);
  });

  it("refuses an env file a nested repository tracks, from the outer folder and from the inner one", async () => {
    // The outer repository ignores vendor/; vendor/app is its own repository and tracks .env.local.
    const app = project(["vendor/"]);
    const inner = join(app, "vendor", "app");
    mkdirSync(inner, { recursive: true });
    gitProject(realChild.spawnSync, inner);
    writeFileSync(join(inner, ".env.local"), "OTHER=1\n");
    runQuiet(realChild.spawnSync, "git", ["add", "-f", ".env.local"], inner);
    const before = snapshot(app);

    const fromOuter = await run(app, "keys", "generate", "--file", join("vendor", "app", ".env.local"));
    expect(fromOuter.code).toBe(1);
    expect(fromOuter.err).toContain(`${join("vendor", "app", ".env.local")} is tracked by git`);
    expect(snapshot(app)).toEqual(before);

    const fromInner = await run(inner, "keys", "generate");
    expect(fromInner.code).toBe(1);
    expect(fromInner.err).toContain(".env.local is tracked by git");
    expect(snapshot(app)).toEqual(before);
  });

  it("accepts a project reached through a linked parent folder whose env file is ignored", async () => {
    const app = project();
    const viaLink = join(dirname(app), "via-link");
    symlinkSync(app, viaLink, "junction");
    const result = await run(viaLink, "keys", "generate");
    expect(result.code).toBe(0);
    expect(result.out).toContain(`Wrote ${SIGNING} and ${PUBLIC} to .env.local`);
    expect(Object.keys(readEnvFile(join(app, ".env.local"))).sort()).toEqual([PUBLIC, SIGNING].sort());
  });

  it("writes at the real location when the env file is named through a linked folder from outside it", async () => {
    // Run from the project folder with the file named through the link: the typed path and the real path differ.
    const app = project([".env.local"]);
    mkdirSync(join(app, "real"));
    symlinkSync(join(app, "real"), join(app, "shared"), "junction");
    const result = await run(app, "keys", "generate", "--file", join("shared", ".env.local"));
    expect(result.code).toBe(0);
    expect(result.out).toContain(`Wrote ${SIGNING} and ${PUBLIC} to ${join("real", ".env.local")} (`);
    expect(readdirSync(join(app, "real"))).toEqual([".env.local"]);
    const written = readEnvFile(join(app, "real", ".env.local"));
    expect(Object.keys(written).sort()).toEqual([PUBLIC, SIGNING].sort());
    expect(fromEnv(written, "render")).toBeDefined();
  });

  /** A project whose index tracks `tracked` (relative to the project), with .gitignore listing .env.local. */
  function trackingProject(tracked: string): string {
    const app = project([".env.local"]);
    mkdirSync(dirname(join(app, tracked)), { recursive: true });
    writeFileSync(join(app, tracked), "OTHER=1\n");
    runQuiet(realChild.spawnSync, "git", ["add", "-f", "--", tracked], app);
    return app;
  }

  it("refuses keys generate when the repository tracks the env file under another letter case", async () => {
    const app = trackingProject(".env.Local");
    const before = snapshot(app);
    const result = await run(app, "keys", "generate");
    expect(result.code).toBe(1);
    expect(result.err).toContain(".env.Local is tracked by git");
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses init when the repository tracks the env file under another letter case", async () => {
    const app = trackingProject(".env.Local");
    const before = snapshot(app);
    const result = await run(app, "init");
    expect(result.code).toBe(1);
    expect(result.err).toContain(".env.Local is tracked by git");
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses a typed path whose folder and file differ in letter case from a tracked file", async () => {
    const app = trackingProject("Tracked/.env.local");
    const before = snapshot(app);
    const result = await run(app, "keys", "generate", "--file", join("TRACKED", ".ENV.LOCAL"));
    expect(result.code).toBe(1);
    expect(result.err).toContain(`${join("Tracked", ".env.local")} is tracked by git`);
    expect(snapshot(app)).toEqual(before);
  });

  it("writes into an existing ignored env file under its own letter case when the name is typed in another", async () => {
    const app = project([".env.local"]);
    writeFileSync(join(app, ".env.Local"), "OTHER=1\n");
    const result = await run(app, "keys", "generate");
    expect(result.code).toBe(0);
    expect(result.out).toContain(`Wrote ${SIGNING} and ${PUBLIC} to .env.Local (`);
    expect(readdirSync(app).filter((name) => name.toLowerCase() === ".env.local")).toEqual([".env.Local"]);
    expect(readFileSync(join(app, ".env.Local"), "latin1").startsWith("OTHER=1\n")).toBe(true);
    readEnvFile(join(app, ".env.Local"));
  });

  for (const setting of ["true", "false", "unset"] as const) {
    it(`refuses when a tracked .env.Local is missing from disk, with core.ignorecase ${setting}`, async () => {
      const app = trackingProject(".env.Local");
      rmSync(join(app, ".env.Local"));
      const args = setting === "unset" ? ["config", "--unset", "core.ignorecase"] : ["config", "core.ignorecase", setting];
      runQuiet(realChild.spawnSync, "git", args, app);
      const before = snapshot(app);
      const result = await run(app, "keys", "generate");
      expect(result.code).toBe(1);
      expect(result.err).toContain(".env.local would collide with .env.Local, which git tracks");
      expect(snapshot(app)).toEqual(before);
      expect(existsSync(join(app, ".env.local"))).toBe(false);
    });
  }

  it("refuses a file in a folder renamed on disk only in letter case, for keys generate and init, on disk or deleted", async () => {
    // Cfg/.env.local is committed, then the folder is renamed to cfg on disk; git keeps Cfg/.env.local in its index.
    const app = trackingProject("Cfg/.env.local");
    runQuiet(realChild.spawnSync, "git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "tracked"], app);
    renameSync(join(app, "Cfg"), join(app, "cfg"));
    expect(readdirSync(app)).toContain("cfg");
    const tracked = join("Cfg", ".env.local");
    let before = snapshot(app);
    for (const argv of [["keys", "generate"], ["init"]]) {
      const result = await run(app, ...argv, "--file", join("cfg", ".env.local"));
      expect(result.code).toBe(1);
      expect(result.err).toContain(`would collide with ${tracked}, which git tracks`);
      expect(snapshot(app)).toEqual(before);
    }
    rmSync(join(app, "cfg", ".env.local"));
    before = snapshot(app);
    const deleted = await run(app, "keys", "generate", "--file", join("cfg", ".env.local"));
    expect(deleted.code).toBe(1);
    expect(deleted.err).toContain(`would collide with ${tracked}, which git tracks`);
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses a file tracked at its real path when it is named through a linked folder", async () => {
    const app = trackingProject("real/.env.local");
    symlinkSync(join(app, "real"), join(app, "shared"), "junction");
    const before = snapshot(app);
    const result = await run(app, "keys", "generate", "--file", join("shared", ".env.local"));
    expect(result.code).toBe(1);
    expect(result.err).toContain(`${join("real", ".env.local")} is tracked by git`);
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses a name that differs from a tracked one only by Unicode normalisation", async () => {
    // NTFS keeps names as written, so the decomposed and the composed spelling are two different names on disk.
    const decomposed = "café.env";
    const composed = "café.env";
    const app = project(["*.env"]);
    writeFileSync(join(app, decomposed), "OTHER=1\n");
    runQuiet(realChild.spawnSync, "git", ["add", "-f", "--", decomposed], app);
    const before = snapshot(app);
    const result = await run(app, "keys", "generate", "--file", composed);
    expect(result.code).toBe(1);
    expect(result.err).toContain(`would collide with ${decomposed}, which git tracks`);
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses a name that differs from a tracked one only by letter case outside ASCII", async () => {
    const app = project(["*.env"]);
    writeFileSync(join(app, "Äpfel.env"), "OTHER=1\n");
    runQuiet(realChild.spawnSync, "git", ["add", "-f", "--", "Äpfel.env"], app);
    rmSync(join(app, "Äpfel.env"));
    const before = snapshot(app);
    const result = await run(app, "keys", "generate", "--file", "äpfel.env");
    expect(result.code).toBe(1);
    expect(result.err).toContain("would collide with Äpfel.env, which git tracks");
    expect(snapshot(app)).toEqual(before);
  });

  it("compares whole paths under NFC and both letter cases", () => {
    expect(samePath("Cfg/.env.local", "cfg/.ENV.LOCAL")).toBe(true);
    expect(samePath("café.env", "cafÉ.ENV")).toBe(true);
    expect(samePath("straße.env", "STRASSE.env")).toBe(true);
    expect(samePath("sub/.env.local", ".env.local")).toBe(false);
    expect(samePath(".envl", ".env[l]")).toBe(false);
    expect(samePath("Cfg. /.env.local. ", "cfg/.env.local")).toBe(true);
  });

  it("accepts a root .env.local when only sub/.env.local is tracked", async () => {
    const app = trackingProject("sub/.env.local");
    const result = await run(app, "keys", "generate");
    expect(result.code).toBe(0);
    readEnvFile(join(app, ".env.local"));
  });

  it("accepts .env[l] beside a tracked .envl when .gitignore lists .env*", async () => {
    // A glob would match .envl for .env[l]; the comparison is literal.
    const app = project([".env*"]);
    writeFileSync(join(app, ".envl"), "OTHER=1\n");
    runQuiet(realChild.spawnSync, "git", ["add", "-f", "--", ".envl"], app);
    const result = await run(app, "keys", "generate", "--file", ".env[l]");
    expect(result.code).toBe(0);
    readEnvFile(join(app, ".env[l]"));
    expect(readFileSync(join(app, ".envl"), "utf8")).toBe("OTHER=1\n");
  });

  it("accepts ignored names with a space and with a leading dash", async () => {
    const app = project([".env local", "-env.local"]);
    for (const name of [".env local", "-env.local"]) {
      const result = await run(app, "keys", "generate", "--file", name);
      expect(result.code).toBe(0);
      readEnvFile(join(app, name));
    }
  });

  it("accepts an ignored file in a repository whose index lists more than Node's default output limit", async () => {
    const app = project([".env.local"]);
    const blob = realChild.spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: app, input: "x\n", encoding: "utf8", windowsHide: true, shell: false });
    expect(blob.status).toBe(0);
    const sha = blob.stdout.trim();
    const lines = Array.from({ length: 30_000 }, (_, i) => `100644 ${sha}\tbulk/d${i % 100}/a-file-with-a-longer-name-${i}.txt\n`).join("");
    const added = realChild.spawnSync("git", ["update-index", "--add", "--index-info"], { cwd: app, input: lines, windowsHide: true, shell: false });
    expect(added.status).toBe(0);
    const listing = realChild.spawnSync("git", ["ls-files", "-z"], { cwd: app, windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024 });
    expect(listing.stdout.length).toBeGreaterThan(1024 * 1024);
    const result = await run(app, "keys", "generate");
    expect(result.code).toBe(0);
    readEnvFile(join(app, ".env.local"));
  });

  describe("fails closed when git does not answer in full", () => {
    type Spawn = typeof ChildProcess.spawnSync;
    type Intercept = (file: string, args: string[], options: Record<string, unknown>, actual: Spawn) => unknown;
    /** Answers in git's place for the nth call of one git command (counted from 1), and lets the others through. */
    const onCall =
      (command: string, nth: number, answer: (file: string, args: string[], options: Record<string, unknown>, actual: Spawn) => unknown): (() => Intercept) =>
      () => {
        let seen = 0;
        return (file, args, options, actual) => (args.includes(command) && ++seen === nth ? answer(file, args, options, actual) : undefined);
      };
    const fatal = (code: number) => () => ({ status: code, signal: null, stdout: Buffer.from(""), stderr: Buffer.from("fatal: unable to read\n") });
    const cutShort = (file: string, args: string[], options: Record<string, unknown>, actual: Spawn) => {
      const full = actual(file, args, options) as { stdout: Buffer };
      return { ...full, stdout: full.stdout.subarray(0, full.stdout.length - 3) };
    };
    const incomplete = "git did not give a complete answer";
    // The scratch repository sits inside this checkout's own repository, so the second rev-parse and ls-files of a
    // command are the walk's first enclosing repository.
    const failures: [string, () => Intercept, string][] = [
      ["git is missing", () => (file, args, options, actual) => actual("evo-auth-test-no-such-git", args, options), "git could not be started"],
      ["ls-files fails", onCall("ls-files", 1, fatal(128)), incomplete],
      ["the ls-files listing is cut short", onCall("ls-files", 1, cutShort), incomplete],
      [
        "the ls-files listing is larger than the limit",
        onCall("ls-files", 1, () => ({
          status: null,
          signal: "SIGTERM",
          stdout: Buffer.from("sub/"),
          stderr: Buffer.from(""),
          error: Object.assign(new Error("spawnSync git ENOBUFS"), { code: "ENOBUFS" }),
        })),
        "is too large for evo-auth to read (over 256 MiB)",
      ],
      [
        "the index holds a path that is not valid UTF-8",
        onCall("ls-files", 1, () => ({ status: 0, signal: null, stdout: Buffer.from([0x73, 0x2f, 0xff, 0x00]), stderr: Buffer.from("") })),
        "holds a path that is not valid UTF-8",
      ],
      ["rev-parse fails", onCall("rev-parse", 1, fatal(128)), incomplete],
      ["the upward rev-parse fails for a reason other than no repository", onCall("rev-parse", 2, fatal(128)), incomplete],
      ["the upward rev-parse exits with an unexpected code", onCall("rev-parse", 2, fatal(1)), incomplete],
      ["an enclosing repository's ls-files fails", onCall("ls-files", 2, fatal(128)), incomplete],
      ["an enclosing repository's ls-files listing is cut short", onCall("ls-files", 2, cutShort), incomplete],
    ];
    for (const [what, make, message] of failures) {
      it(`refuses and writes nothing when ${what}`, async () => {
        const app = trackingProject("sub/.env.local");
        const before = snapshot(app);
        recorded.intercept = make();
        try {
          const result = await run(app, "keys", "generate");
          expect(result.code).toBe(1);
          expect(result.err).toContain(message);
          expect(result.out).toBe("");
        } finally {
          recorded.intercept = null;
        }
        expect(snapshot(app)).toEqual(before);
      });
    }

    it("ends the walk where git finds no repository and no .git lies above, and then accepts", async () => {
      const app = project([".env.local"]);
      const first = recorded.spawns.length;
      const result = await run(app, "keys", "generate");
      expect(result.code).toBe(0);
      const located = recorded.spawns.slice(first).filter((s) => s.args.includes("rev-parse"));
      // The scratch repository, this checkout's repository, then the folder above it, which is in none.
      expect(located.map((s) => s.status)).toEqual([0, 0, 128]);
      const last = located.at(-1)!.args[1]!;
      expect(REPO_ROOT.startsWith(last)).toBe(true);
      readEnvFile(join(app, ".env.local"));
    });
  });

  describe("an enclosing repository", () => {
    const commit = (dir: string): void => {
      runQuiet(realChild.spawnSync, "git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "c"], dir);
    };

    /** outer/ is a repository that tracks `tracked` (relative to outer/); then app/ inside it gets its own git init. */
    function enclosed(tracked: string, options: { deleted?: boolean } = {}): { outer: string; app: string } {
      const dir = newScratch();
      scratches.push(dir);
      const outer = join(dir, "outer");
      mkdirSync(outer);
      gitProject(realChild.spawnSync, outer, []);
      mkdirSync(dirname(join(outer, tracked)), { recursive: true });
      writeFileSync(join(outer, tracked), "OTHER=1\n");
      runQuiet(realChild.spawnSync, "git", ["add", "-f", "--", tracked], outer);
      commit(outer);
      if (options.deleted) rmSync(join(outer, tracked));
      const app = join(outer, "app");
      mkdirSync(app, { recursive: true });
      gitProject(realChild.spawnSync, app, [".env.local"]);
      return { outer, app };
    }

    for (const argv of [["keys", "generate"], ["init"]]) {
      it(`refuses ${argv.join(" ")} for a file an enclosing repository tracks, naming that repository and its entry`, async () => {
        const { outer, app } = enclosed("app/.env.local");
        const before = snapshot(outer);
        const result = await run(outer, ...argv, "--file", join("app", ".env.local"));
        expect(result.code).toBe(1);
        expect(result.err).toContain(`${join("app", ".env.local")} is tracked by the enclosing git repository at ${outer}`);
        expect(snapshot(outer)).toEqual(before);
        expect(existsSync(join(app, "evo-auth.config.ts"))).toBe(false);
      });
    }

    it("refuses when the enclosing repository's tracked file is deleted from disk", async () => {
      const { outer, app } = enclosed("app/.env.local", { deleted: true });
      const before = snapshot(outer);
      const result = await run(app, "keys", "generate");
      expect(result.code).toBe(1);
      expect(result.err).toContain(`is tracked by the enclosing git repository at ${outer}`);
      expect(snapshot(outer)).toEqual(before);
    });

    it("refuses when the enclosing repository's entry differs only in letter case", async () => {
      const { outer, app } = enclosed("app/.env.Local", { deleted: true });
      const before = snapshot(outer);
      const result = await run(app, "keys", "generate");
      expect(result.code).toBe(1);
      expect(result.err).toContain(`would collide with .env.Local, which the enclosing git repository at ${outer} tracks`);
      expect(snapshot(outer)).toEqual(before);
    });

    it("refuses a file tracked two repositories up", async () => {
      // top/ tracks mid/app/.env.local; then mid/ and mid/app/ each get their own git init.
      const dir = newScratch();
      scratches.push(dir);
      const top = join(dir, "top");
      mkdirSync(join(top, "mid", "app"), { recursive: true });
      gitProject(realChild.spawnSync, top, []);
      writeFileSync(join(top, "mid", "app", ".env.local"), "OTHER=1\n");
      runQuiet(realChild.spawnSync, "git", ["add", "-f", "--", "mid/app/.env.local"], top);
      commit(top);
      gitProject(realChild.spawnSync, join(top, "mid"), []);
      gitProject(realChild.spawnSync, join(top, "mid", "app"), [".env.local"]);
      const before = snapshot(top);
      const result = await run(join(top, "mid", "app"), "keys", "generate");
      expect(result.code).toBe(1);
      expect(result.err).toContain(`is tracked by the enclosing git repository at ${top}`);
      expect(snapshot(top)).toEqual(before);
    });

    it("accepts when the enclosing repository tracks a different file in the same folder", async () => {
      const { app } = enclosed("app/config.txt");
      const result = await run(app, "keys", "generate");
      expect(result.code).toBe(0);
      readEnvFile(join(app, ".env.local"));
    });

    it("accepts when the enclosing repository tracks a file of the same name in a sibling folder", async () => {
      const { app } = enclosed("other/.env.local");
      const result = await run(app, "keys", "generate");
      expect(result.code).toBe(0);
      readEnvFile(join(app, ".env.local"));
    });

    it("accepts a file inside a submodule folder that the superproject records as one entry", async () => {
      // super/ records sub/ as a gitlink (mode 160000), the way a real submodule is recorded, without fetching anything.
      const dir = newScratch();
      scratches.push(dir);
      const superproject = join(dir, "super");
      const sub = join(superproject, "sub");
      mkdirSync(sub, { recursive: true });
      gitProject(realChild.spawnSync, superproject, []);
      gitProject(realChild.spawnSync, sub, [".env.local"]);
      commit(sub);
      const head = runQuiet(realChild.spawnSync, "git", ["rev-parse", "HEAD"], sub).trim();
      runQuiet(realChild.spawnSync, "git", ["update-index", "--add", "--cacheinfo", `160000,${head},sub`], superproject);
      expect(runQuiet(realChild.spawnSync, "git", ["ls-files", "-s"], superproject)).toContain(`160000 ${head} 0\tsub`);
      const result = await run(sub, "keys", "generate");
      expect(result.code).toBe(0);
      readEnvFile(join(sub, ".env.local"));
    });
  });

  for (const onDisk of [true, false]) {
    it(`refuses a name with a trailing dot or space that Windows would open as a tracked file ${onDisk ? "on disk" : "deleted from disk"}`, async () => {
      const app = trackingProject(".env.local");
      if (!onDisk) rmSync(join(app, ".env.local"));
      const before = snapshot(app);
      for (const typed of [".env.local.", ".env.local "]) {
        const result = await run(app, "keys", "generate", "--file", typed);
        expect(result.code).toBe(1);
        expect(result.err).toMatch(/\.env\.local (is tracked by git|, which git tracks)|would collide with \.env\.local, which git tracks/);
        expect(snapshot(app)).toEqual(before);
      }
    });
  }

  it("refuses a file tracked by the repository that GIT_DIR and GIT_WORK_TREE name in the environment", async () => {
    // The tool passes its environment to git unchanged, so git sees the repository the user's own git would see.
    const dir = newScratch();
    scratches.push(dir);
    const work = join(dir, "work");
    const app = join(work, "app");
    mkdirSync(app, { recursive: true });
    const gitDir = join(dir, "elsewhere.git");
    runQuiet(realChild.spawnSync, "git", ["init", "-q", "--bare", gitDir], dir);
    runQuiet(realChild.spawnSync, "git", ["--git-dir", gitDir, "config", "core.bare", "false"], dir);
    writeFileSync(join(app, ".env.local"), "OTHER=1\n");
    runQuiet(realChild.spawnSync, "git", ["--git-dir", gitDir, "--work-tree", work, "add", "-f", "--", "app/.env.local"], dir);
    gitProject(realChild.spawnSync, app, [".env.local"]);
    const before = snapshot(dir);
    const saved = { dir: process.env.GIT_DIR, tree: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = gitDir;
    process.env.GIT_WORK_TREE = work;
    try {
      const result = await run(app, "keys", "generate");
      expect(result.code).toBe(1);
      expect(result.err).toContain(".env.local is tracked by git");
    } finally {
      if (saved.dir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved.dir;
      if (saved.tree === undefined) delete process.env.GIT_WORK_TREE;
      else process.env.GIT_WORK_TREE = saved.tree;
    }
    expect(snapshot(dir)).toEqual(before);
  });

  it("resolves an 8.3 short name to the long name, and so refuses the tracked file it names", async () => {
    const app = trackingProject("secrets/.env.local");
    const short = join(app, "secrets", "ENV~1.LOC");
    if (!existsSync(short)) {
      // This volume makes no 8.3 short names: say so, and test the resolution step on the long name instead.
      console.warn("8.3 short names are disabled on the scratch volume; the short-name case cannot run here");
      expect(realpathSync.native(join(app, "secrets", ".env.local"))).toBe(join(app, "secrets", ".env.local"));
      return;
    }
    const before = snapshot(app);
    const result = await run(app, "keys", "generate", "--file", join("secrets", "ENV~1.LOC"));
    expect(result.code).toBe(1);
    expect(result.err).toContain(`${join("secrets", ".env.local")} is tracked by git`);
    expect(snapshot(app)).toEqual(before);
  });

  for (const step of ["rename", "write", "sync"] as const) {
    it(`leaves no temporary file and the env file unchanged when the ${step} step fails`, async () => {
      const app = project();
      writeFileSync(join(app, ".env.local"), "OTHER=1\n");
      const before = snapshot(app);
      recorded.failNext = step;
      try {
        const result = await run(app, "keys", "generate");
        expect(result.code).toBe(1);
        expect(result.err).toBe("Could not write .env.local (EIO); it was not changed.");
      } finally {
        recorded.failNext = "";
      }
      expect(readdirSync(app).filter((name) => name.endsWith(".tmp"))).toEqual([]);
      expect(snapshot(app)).toEqual(before);
    });
  }

  it("refuses an env file that is a folder or a link, changing nothing", async () => {
    const app = project();
    mkdirSync(join(app, ".env.local"));
    let result = await run(app, "keys", "generate");
    expect(result.code).toBe(1);
    expect(result.err).toContain("is not a regular file");

    const other = project([".env.local", "target"]);
    mkdirSync(join(other, "target"));
    symlinkSync(join(other, "target"), join(other, ".env.local"), "junction");
    const before = snapshot(other);
    result = await run(other, "keys", "generate");
    expect(result.code).toBe(1);
    expect(result.err).toContain("is a symbolic link");
    expect(snapshot(other)).toEqual(before);
    expect(readdirSync(join(other, "target"))).toEqual([]);
  });

  it("creates the key file with mode 0600 through a temporary file in the same folder", async () => {
    const app = project();
    const firstOpen = recorded.opens.length;
    expect((await run(app, "keys", "generate")).code).toBe(0);
    readEnvFile(join(app, ".env.local"));
    const keyOpens = recorded.opens.slice(firstOpen).filter((o) => dirname(o.path) === app);
    expect(keyOpens).toHaveLength(1);
    expect(keyOpens[0]).toMatchObject({ flags: "wx", mode: 0o600 });
    expect(readdirSync(app).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    const mode = statSync(join(app, ".env.local")).mode & 0o777;
    if (process.platform === "win32") {
      // Windows keeps only a read-only flag, so the bits do not restrict access; the help text says so.
      expect(mode).toBe(0o666);
      expect(USAGE).toContain("On Windows the mode does not restrict access");
    } else {
      expect(mode).toBe(0o600);
    }
  });
});

describe("an env file that starts with a UTF-8 byte-order mark", () => {
  const MARK = "\xEF\xBB\xBF";

  it("init refuses when the master secret is on line 1, as it does without the mark", async () => {
    const app = project();
    const value = base64urlEncode(randomBytes(32));
    secrets.add(value);
    writeFileSync(join(app, ".env.local"), Buffer.from(`${MARK}${MASTER}=${value}\nOTHER=1\n`, "latin1"));
    const before = snapshot(app);
    const result = await run(app, "init");
    expect(result.code).toBe(1);
    expect(result.err).toContain(`.env.local already assigns ${MASTER}`);
    expect(snapshot(app)).toEqual(before);
    expectNoSecret(result.out + result.err);
  });

  it("keys generate refuses when a key is on line 1", async () => {
    const app = project();
    writeFileSync(join(app, ".env.local"), Buffer.from(`${MARK}${PUBLIC}=[]\n`, "latin1"));
    const before = snapshot(app);
    const result = await run(app, "keys", "generate");
    expect(result.code).toBe(1);
    expect(result.err).toContain(`.env.local already holds ${PUBLIC}`);
    expect(snapshot(app)).toEqual(before);
  });

  it("keeps the mark and every other byte after a successful write", async () => {
    const app = project();
    const original = `${MARK}OTHER=1\r\n# note\r\n`;
    writeFileSync(join(app, ".env.local"), Buffer.from(original, "latin1"));
    expect((await run(app, "keys", "generate")).code).toBe(0);
    const after = readFileSync(join(app, ".env.local"), "latin1");
    expect(after.startsWith(original)).toBe(true);
    expect(after.indexOf(MARK, 1)).toBe(-1);
    expect(Object.keys(readEnvFile(join(app, ".env.local")))).toContain(SIGNING);
  });
});

describe("evo-auth keys rotate", () => {
  it("stages a new key that nothing signs with: both keys published, the signing key unchanged", async () => {
    const app = project();
    await run(app, "init");
    await run(app, "keys", "generate");
    const before = readEnvFile(join(app, ".env.local"));
    const textBefore = readFileSync(join(app, ".env.local"), "latin1");
    const result = await run(app, "keys", "rotate");
    expect(result.code).toBe(0);
    const after = readEnvFile(join(app, ".env.local"));
    expect(Object.keys(after).sort()).toEqual([MASTER, SIGNING, PUBLIC, STAGED].sort());
    expect(after[MASTER]).toBe(before[MASTER]);
    expect(after[SIGNING]).toBe(before[SIGNING]);

    const textAfter = readFileSync(join(app, ".env.local"), "latin1");
    const unchangedLines = (text: string) => text.split("\n").filter((l) => !l.startsWith(`${PUBLIC}=`) && !l.startsWith(`${STAGED}=`));
    expect(unchangedLines(textAfter)).toEqual(unchangedLines(textBefore));

    const oldSet = JSON.parse(before[PUBLIC]!) as object[];
    const newSet = JSON.parse(after[PUBLIC]!) as object[];
    expect(newSet).toHaveLength(2);
    expect(newSet[0]).toEqual(oldSet[0]);
    const staged = JSON.parse(after[STAGED]!) as Record<string, string>;
    const stagedKid = jwkThumbprintSync({ kty: staged.kty, crv: staged.crv, x: staged.x, y: staged.y });
    expect(jwkThumbprintSync(newSet[1])).toBe(stagedKid);

    const auth = fromEnv(after, "auth");
    const signing = await auth.signingKey();
    expect(signing.kid).toBe(jwkThumbprintSync(oldSet[0]));
    expect(signing.kid).not.toBe(stagedKid);
    expect(publicSetOf(fromEnv(after, "render")).map((k) => jwkThumbprintSync(k))).toEqual([signing.kid, stagedKid]);
    expectNoSecret(result.out + result.err);
  });

  it("refuses to stage a second key while one is staged, changing nothing", async () => {
    const app = project();
    await run(app, "keys", "generate");
    expect((await run(app, "keys", "rotate")).code).toBe(0);
    readEnvFile(join(app, ".env.local"));
    const before = snapshot(app);
    const result = await run(app, "keys", "rotate");
    expect(result.code).toBe(1);
    expect(result.err).toContain(`already holds a staged key (${STAGED})`);
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses an env file without keys, changing nothing", async () => {
    const app = project();
    writeFileSync(join(app, ".env.local"), "OTHER=1\n");
    const before = snapshot(app);
    const result = await run(app, "keys", "rotate");
    expect(result.code).toBe(1);
    expect(result.err).toContain(`holds no ${SIGNING}`);
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses a public set fromEnv refuses, naming the variable and changing nothing", async () => {
    const app = project();
    await run(app, "keys", "generate");
    const env = readEnvFile(join(app, ".env.local"));
    writeFileSync(join(app, ".env.local"), `${SIGNING}=${env[SIGNING]}\n${PUBLIC}=not json\n`);
    const before = snapshot(app);
    const result = await run(app, "keys", "rotate");
    expect(result.code).toBe(1);
    expect(result.err).toContain(`${PUBLIC}: is not a JSON list`);
    expect(snapshot(app)).toEqual(before);
    expectNoSecret(result.out + result.err);
  });

  it("refuses an env file that git tracks, changing nothing", async () => {
    const app = project();
    await run(app, "keys", "generate");
    readEnvFile(join(app, ".env.local"));
    runQuiet(realChild.spawnSync, "git", ["add", "-f", ".env.local"], app);
    const before = snapshot(app);
    const result = await run(app, "keys", "rotate");
    expect(result.code).toBe(1);
    expect(result.err).toContain("is tracked by git");
    expect(snapshot(app)).toEqual(before);
  });
});

describe("--convex", () => {
  it("keys generate sets both variables with each value on standard input, never in the arguments", async () => {
    const app = project();
    const convex = fakeConvex(app);
    const firstSpawn = recorded.spawns.length;
    const result = await run(app, "keys", "generate", "--convex");
    expect(result.code).toBe(0);
    const env = readEnvFile(join(app, ".env.local"));
    const calls = convex.calls();
    expect(calls.map((c) => c.argv)).toEqual([
      ["env", "set", SIGNING],
      ["env", "set", PUBLIC],
    ]);
    expect(calls.map((c) => c.input)).toEqual([env[SIGNING], env[PUBLIC]]);
    const convexSpawns = recorded.spawns.slice(firstSpawn).filter((s) => s.file === process.execPath);
    expect(convexSpawns).toHaveLength(2);
    for (const spawn of convexSpawns) {
      expect(spawn.args.slice(1)).toEqual(["env", "set", expect.stringMatching(/^EVO_AUTH_/)]);
      for (const value of secrets) expect(spawn.args.join(" ")).not.toContain(value);
    }
    expect(result.out).toContain(`Set ${SIGNING} and ${PUBLIC} on the Convex deployment.`);
    expectNoSecret(result.out + result.err);
  });

  it("keys rotate sets only the public set on Convex; the staged key stays in the file", async () => {
    const app = project();
    await run(app, "keys", "generate");
    const convex = fakeConvex(app);
    const result = await run(app, "keys", "rotate", "--convex");
    expect(result.code).toBe(0);
    const env = readEnvFile(join(app, ".env.local"));
    expect(convex.calls()).toEqual([{ argv: ["env", "set", PUBLIC], input: env[PUBLIC] }]);
    expectNoSecret(result.out + result.err);
  });

  for (const [mode, what] of [
    ["escaped", "prints the value JSON-escaped"],
    ["member", "prints a private key's d (and the public set's x) on its own"],
    ["stderr-line", "prints the value inside a longer line on standard error"],
  ] as const) {
    it(`hides the secret material when the Convex command line ${what}, and passes its own message on`, async () => {
      const app = project();
      const convex = fakeConvex(app);
      convex.echo(mode);
      const result = await run(app, "keys", "generate", "--convex");
      expect(result.code).toBe(0);
      const env = readEnvFile(join(app, ".env.local"));
      const signing = JSON.parse(env[SIGNING]!) as Record<string, string>;
      const shown = result.out + result.err;
      expectNoSecret(shown);
      for (const value of [env[SIGNING]!, env[PUBLIC]!]) {
        expect(shown).not.toContain(value);
        expect(shown).not.toContain(JSON.stringify(value).slice(1, -1));
      }
      for (const member of [signing.d!, signing.x!, signing.y!]) expect(shown).not.toContain(member);
      expect(result.err).toContain("[redacted]");
      expect(result.err).toContain(`Successfully set ${SIGNING}`);
      expect(result.err).toContain(`Successfully set ${PUBLIC}`);
    });
  }

  it("hides the JSON-escaped form of a value that is not JSON, and passes everything else on unchanged", () => {
    const value = `quote" backslash\\ tab\t ${base64urlEncode(randomBytes(12))}`;
    const escaped = JSON.stringify(value).slice(1, -1);
    expect(escaped).not.toBe(value);
    const output = redactValues(`first ${escaped} then ${value}\nSuccessfully set NAME (on dev deployment x)`, [value]);
    expect(output).toBe("first [redacted] then [redacted]\nSuccessfully set NAME (on dev deployment x)");
  });

  it("reports a Convex failure by variable name, with the file written and the child's output redacted", async () => {
    const app = project();
    const convex = fakeConvex(app);
    convex.fail();
    const result = await run(app, "keys", "generate", "--convex");
    expect(result.code).toBe(1);
    const env = readEnvFile(join(app, ".env.local"));
    expect(env[SIGNING]).toBeDefined();
    expect(result.err).toContain("refused the value [redacted]");
    expect(result.err).toContain(`could not be set on the Convex deployment`);
    expectNoSecret(result.out + result.err);
  });

  it("refuses before writing anything when the project has no Convex command line", async () => {
    const app = project();
    mkdirSync(join(app, "node_modules", "convex"), { recursive: true });
    writeFileSync(join(app, "node_modules", "convex", "package.json"), JSON.stringify({ name: "convex", version: "0.0.0" }));
    const before = snapshot(app);
    const result = await run(app, "keys", "generate", "--convex");
    expect(result.code).toBe(1);
    expect(result.err).toContain("--convex needs the convex package installed");
    expect(snapshot(app)).toEqual(before);
  });
});

describe("the command line", () => {
  for (const argv of [[], ["ban"], ["ban", "user_1"], ["keys"], ["keys", "delete"], ["init", "--force"], ["keys", "generate", "--file"], ["keys", "generate", "--env-file", ".env.production"], ["init", "--env-file", ".env.local"], ["keys", "rotate", "--convex", "--convex"], ["init", "extra"]]) {
    it(`prints usage and exits 2 for: evo-auth ${argv.join(" ")}`, async () => {
      const app = project();
      const result = await run(app, ...argv);
      expect(result.code).toBe(2);
      expect(result.err).toContain(USAGE);
      expect(snapshot(app)).toEqual({ ".gitignore": ".env.local\n" });
    });
  }

  it("has no ban command", () => {
    expect(USAGE).not.toMatch(/\bban\b/);
  });

  it("prints usage and exits 0 for --help", async () => {
    const result = await run(project(), "--help");
    expect(result.code).toBe(0);
    expect(result.out).toBe(USAGE);
  });

  for (const argv of [["keys", "activate"], ["check"]]) {
    it(`answers that evo-auth ${argv.join(" ")} is not available and exits 1`, async () => {
      const result = await run(project(), ...argv);
      expect(result.code).toBe(1);
      expect(result.err).toBe(`evo-auth ${argv.join(" ")} is not available in this version.`);
    });
  }

  it("reads no environment variable and no deployment credential in its own code", () => {
    const folder = join(REPO_ROOT, "packages/core/src/cli");
    for (const name of readdirSync(folder)) {
      const source = readFileSync(join(folder, name), "utf8");
      expect(source).not.toMatch(/process\.env|CONVEX_DEPLOY|CONVEX_DEPLOYMENT|ADMIN_KEY|\benv:/);
    }
  });

  it("started every child hidden, without a shell and with no secret in its arguments", () => {
    expect(recorded.spawns.length).toBeGreaterThan(0);
    for (const spawn of recorded.spawns) {
      expect([process.execPath, "git"]).toContain(spawn.file);
      expect(spawn.options.windowsHide).toBe(true);
      expect(spawn.options.shell).toBe(false);
      for (const value of secrets) expect(spawn.args.join(" ")).not.toContain(value);
    }
  });

  it("printed no secret in any output, success or refusal", () => {
    expect(secrets.size).toBeGreaterThan(10);
    expectNoSecret(transcript.join("\n"));
  });
});
