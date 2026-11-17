// TST-0254, the command line's half (review 21 A4, Q8 and A): evo-auth init --stack for tanstack-server,
// tanstack-convex and nextjs-server writes exactly its files in a throwaway git repository under temp/, makes the keys
// and writes every secret to .env.local and nowhere else (no written file, no line of output), never edits package.json
// or any existing file and prints each edit with its file name; it refuses, writing nothing, when any of its files
// exists, without git, when .env.local is not git-ignored, and when .env.local already holds a secret it would make; for
// Convex it sets the deployment's variables with each value on standard input. The install line is the registry form
// for the package manager in npm_config_user_agent, and --from keeps the tarball and URL forms.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { REPO_ROOT, gitProject, newScratch, removeScratch, snapshot } from "./support.js";
import { main } from "../../src/cli/main.js";
import { STACKS, type Stack, stackPlan } from "../../src/cli/stack.js";
import { ownVersion } from "../../src/cli/templates.js";

// Each case starts git as a hidden child; on a busy machine that can pass the 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const SOURCE_INDEX = pathToFileURL(join(REPO_ROOT, "packages/core/src/index.ts")).href;
const VERSION = ownVersion();
const PNPM = "pnpm/10.16.0 npm/? node/v26.3.0 win32 x64";
const SECRETS = ["EVO_AUTH_SECRET", "EVO_AUTH_SIGNING_KEY", "EVO_AUTH_PROXY_SECRET", "EVO_AUTH_PASSWORD_PEPPER", "EVO_AUTH_SECOND_FACTOR_KEY"];
const VARIABLES = [...SECRETS, "EVO_AUTH_PUBLIC_KEYS"].sort();
const PACKAGE_JSON = '{ "name": "my-app", "scripts": { "dev": "vite dev" } }\n';

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) removeScratch(dir);
});

/** A git project whose .gitignore lists .env.local, with a package.json and the files a new app already has. */
function project(ignored: readonly string[] = [".env.local"]): string {
  const dir = newScratch();
  scratches.push(dir);
  const app = join(dir, "app");
  mkdirSync(join(app, "src", "routes"), { recursive: true });
  gitProject(spawnSync, app, ignored);
  writeFileSync(join(app, "package.json"), PACKAGE_JSON);
  writeFileSync(join(app, "src", "routes", "__root.tsx"), "// the app's own root\n");
  return app;
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

async function init(app: string, args: readonly string[], userAgent: string | null = PNPM): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["init", ...args], { cwd: app, userAgent: userAgent ?? undefined, out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** A stand-in for the project's Convex command line that records each call's arguments and standard input. */
function fakeConvex(app: string, fail = false): () => { argv: string[]; input: string }[] {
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
      `  if (${fail}) { process.stderr.write("no deployment\\n"); process.exit(1); }`,
      '  process.stdout.write("Successfully set " + process.argv[4] + "\\n");',
      "});",
      "",
    ].join("\n"),
  );
  return () => JSON.parse(readFileSync(join(pkg, "calls.json"), "utf8")) as { argv: string[]; input: string }[];
}

function readEnv(app: string): Record<string, string> {
  return parseEnv(readFileSync(join(app, ".env.local"), "utf8")) as Record<string, string>;
}

/** Every file init wrote: the files of the snapshot after, less those of the snapshot before. */
function written(before: Record<string, string>, after: Record<string, string>): string[] {
  return Object.keys(after).filter((path) => before[path] !== after[path]).sort();
}

/** No secret value of .env.local appears in any other file of the project or in what the command printed. */
function expectSecretsOnlyInEnvFile(app: string, result: Run): void {
  const env = readEnv(app);
  const files = snapshot(app);
  for (const name of SECRETS) {
    const value = env[name]!;
    expect(value.length, name).toBeGreaterThanOrEqual(43);
    for (const [path, text] of Object.entries(files)) {
      if (path === ".env.local" || path.startsWith("node_modules/")) continue;
      expect(text.includes(value), `${name} in ${path}`).toBe(false);
    }
    expect(result.out.includes(value) || result.err.includes(value), `${name} in the output`).toBe(false);
  }
}

describe("evo-auth init --stack", () => {
  for (const stack of ["tanstack-server", "nextjs-server"] as const) {
    it(`${stack}: writes exactly its files, the keys and secrets to .env.local only, and prints the edits`, async () => {
      const app = project();
      const before = snapshot(app);
      const result = await init(app, ["--stack", stack]);
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
      const plan = stackPlan(stack);
      const expected = [...plan.files.map((file) => file.path), ...plan.optional.map(({ file }) => file.path), ".env.local"].sort();
      expect(written(before, snapshot(app))).toEqual(expected);
      for (const file of plan.files) {
        expect(readFileSync(join(app, file.path), "utf8")).toBe(file.content);
        expect(result.out).toContain(`Wrote ${file.path}.`);
      }
      // package.json and the app's own root are untouched; each edit is printed with its file name.
      expect(readFileSync(join(app, "package.json"), "utf8")).toBe(PACKAGE_JSON);
      expect(readFileSync(join(app, "src", "routes", "__root.tsx"), "utf8")).toBe("// the app's own root\n");
      for (const edit of plan.edits) expect(result.out).toContain(`In ${edit.file}, ${edit.what}:`);
      expect(Object.keys(readEnv(app)).sort()).toEqual(VARIABLES);
      expectSecretsOnlyInEnvFile(app, result);
    });
  }

  it("tanstack-server: leaves an existing src/start.ts alone and prints its edit instead", async () => {
    const app = project();
    writeFileSync(join(app, "src", "start.ts"), "// mine\n");
    const result = await init(app, ["--stack", "tanstack-server"]);
    expect(result.code).toBe(0);
    expect(readFileSync(join(app, "src", "start.ts"), "utf8")).toBe("// mine\n");
    expect(result.out).not.toContain("Wrote src/start.ts.");
    expect(result.out).toContain("In src/start.ts, add the auth middleware to the requestMiddleware list");
  });

  it("nextjs-server: writes under src/ when the app keeps its app folder there", async () => {
    const app = project();
    mkdirSync(join(app, "src", "app"));
    const result = await init(app, ["--stack", "nextjs-server"]);
    expect(result.code).toBe(0);
    for (const path of ["src/lib/auth.ts", "src/proxy.ts", "src/app/auth/[...path]/route.ts", "src/app/sign-in/page.tsx", "src/app/sign-up/page.tsx", "server.mjs"]) {
      expect(() => readFileSync(join(app, path)), path).not.toThrow();
    }
    expect(readFileSync(join(app, "src/lib/auth.ts"), "utf8")).toContain('from "../../evo-auth.config"');
  });

  it("nextjs-server: writes files that also build under cacheComponents, and prints its layout line for it (issue 265)", async () => {
    const app = project();
    const result = await init(app, ["--stack", "nextjs-server"]);
    expect(result.code).toBe(0);
    // cacheComponents refuses runtime and dynamic; a route handler is on Node and per request without them.
    const route = readFileSync(join(app, "app/auth/[...path]/route.ts"), "utf8");
    expect(route).not.toMatch(/^export const (runtime|dynamic)\b/m);
    // Each page reads its search params only in a child inside <Suspense>, never in the page's own body.
    for (const page of ["app/sign-in/page.tsx", "app/sign-up/page.tsx"]) {
      const text = readFileSync(join(app, page), "utf8");
      expect(text, page).toMatch(/^export default function \w+Page\(/m);
      expect(text, page).toContain("<Suspense>");
      expect(text.indexOf("await searchParams"), page).toBeGreaterThan(text.indexOf("</Suspense>"));
      // instant is refused without cacheComponents, so a written file never holds it.
      expect(text, page).not.toContain("instant");
    }
    expect(route).not.toContain("instant");
    // The layout's line is printed for the developer, and only for an app with cacheComponents.
    expect(result.out).toMatch(/In app\/layout\.tsx, if next\.config turns on cacheComponents[^\n]*:\n\s+export const instant = false;/);
  });

  it("tanstack-convex: writes its files and sets each variable on the deployment on standard input only", async () => {
    const app = project();
    const calls = fakeConvex(app);
    const result = await init(app, ["--stack", "tanstack-convex"]);
    expect(result.code).toBe(0);
    // The Convex command line's own output is passed on, with every value redacted (convex.ts).
    expect(result.err.split("\n").every((line) => line.startsWith("Successfully set "))).toBe(true);
    for (const file of stackPlan("tanstack-convex").files) expect(readFileSync(join(app, file.path), "utf8")).toBe(file.content);
    const env = readEnv(app);
    const set = calls();
    expect(set.map((call) => call.argv[2]).sort()).toEqual(VARIABLES);
    for (const call of set) {
      expect(call.argv.slice(0, 2)).toEqual(["env", "set"]);
      expect(call.argv).toHaveLength(3);
      expect(call.input).toBe(env[call.argv[2]!]);
    }
    expect(result.out).toContain("on the Convex deployment.");
    expectSecretsOnlyInEnvFile(app, result);
  });

  it("tanstack-convex: refuses without the convex package, writing nothing", async () => {
    const app = project();
    // A convex package with no command line, so the repository's own installed one is not found above the scratch folder.
    mkdirSync(join(app, "node_modules", "convex"), { recursive: true });
    writeFileSync(join(app, "node_modules", "convex", "package.json"), JSON.stringify({ name: "convex", version: "0.0.0" }));
    const before = snapshot(app);
    const result = await init(app, ["--stack", "tanstack-convex"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("--stack tanstack-convex needs the convex package installed in this project");
    expect(result.err).toContain("init changed nothing.");
    expect(snapshot(app)).toEqual(before);
  });

  it("tanstack-convex: says which variables were not set when the Convex command line fails, and names no value", async () => {
    const app = project();
    fakeConvex(app, true);
    const result = await init(app, ["--stack", "tanstack-convex"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("could not be set on the Convex deployment");
    expectSecretsOnlyInEnvFile(app, result);
  });

  for (const stack of STACKS) {
    it(`${stack}: refuses when any of its files exists, writing nothing`, async () => {
      const app = project();
      const taken = stackPlan(stack).files.at(-1)!.path;
      mkdirSync(join(app, taken, ".."), { recursive: true });
      writeFileSync(join(app, taken), "// mine\n");
      if (stack === "tanstack-convex") fakeConvex(app);
      const before = snapshot(app);
      const result = await init(app, ["--stack", stack]);
      expect(result.code).toBe(1);
      expect(result.err).toContain(`${taken} already exists. init never overwrites a file`);
      expect(result.err).toContain("init changed nothing.");
      expect(snapshot(app)).toEqual(before);
    });
  }

  it("refuses without git, writing nothing", async () => {
    const dir = newScratch();
    scratches.push(dir);
    const plain = join(dir, "plain");
    mkdirSync(plain);
    const saved = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = dir;
    try {
      const result = await init(plain, ["--stack", "tanstack-server"]);
      expect(result.code).toBe(1);
      expect(result.err).toContain("git cannot confirm that .env.local is ignored");
    } finally {
      if (saved === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = saved;
    }
    expect(snapshot(plain)).toEqual({});
  });

  it("refuses when .env.local is not git-ignored, writing nothing", async () => {
    const app = project([]);
    const before = snapshot(app);
    const result = await init(app, ["--stack", "tanstack-server"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain(".env.local is not ignored by git");
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses when .env.local already holds a key it would make, writing nothing; other lines would be kept", async () => {
    const app = project();
    writeFileSync(join(app, ".env.local"), "CONVEX_DEPLOYMENT=anonymous:me\nEVO_AUTH_SIGNING_KEY=kept\n");
    const before = snapshot(app);
    const result = await init(app, ["--stack", "tanstack-server"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain(".env.local already assigns EVO_AUTH_SIGNING_KEY. init never replaces a secret or a key");
    expect(result.err).not.toContain("kept");
    expect(snapshot(app)).toEqual(before);
  });

  it("keeps the other lines of an existing .env.local, such as the ones npx convex dev wrote", async () => {
    const app = project();
    fakeConvex(app);
    writeFileSync(join(app, ".env.local"), "CONVEX_DEPLOYMENT=anonymous:me\nVITE_CONVEX_URL=http://127.0.0.1:3210\n");
    expect((await init(app, ["--stack", "tanstack-convex"])).code).toBe(0);
    const env = readEnv(app);
    expect(env["CONVEX_DEPLOYMENT"]).toBe("anonymous:me");
    expect(env["VITE_CONVEX_URL"]).toBe("http://127.0.0.1:3210");
  });

  it("refuses an unknown stack and options a stack does not take", async () => {
    const app = project();
    const before = snapshot(app);
    expect((await init(app, ["--stack", "remix"])).code).toBe(2);
    for (const extra of [["--server"], ["--hub", "https://hub.example.com"], ["--file", ".env.other"], ["--convex"]]) {
      const result = await init(app, ["--stack", "tanstack-server", ...extra]);
      expect(result.code, extra.join(" ")).toBe(1);
      expect(result.err).toContain("cannot be given with --stack");
    }
    expect(snapshot(app)).toEqual(before);
  });

  it("writes a config that validates, with devMode, email and password, the development sender and no provider", async () => {
    const app = project();
    expect((await init(app, ["--stack", "tanstack-server"])).code).toBe(0);
    writeFileSync(join(app, "loaded.config.ts"), readFileSync(join(app, "evo-auth.config.ts"), "utf8").replace('from "@evo-auth/core"', `from ${JSON.stringify(SOURCE_INDEX)}`));
    const config = ((await import(pathToFileURL(join(app, "loaded.config.ts")).href)) as { default: Record<string, any> }).default;
    expect(config.cookies.devMode).toBe(true);
    expect(config.providers).toEqual([]);
    expect(config.emailAuth).toMatchObject({ password: true, signUp: true });
    expect(typeof config.email.sender).toBe("function");
  });

  it("loads .env.local with process.loadEnvFile in every process's own file, and the server listens on loopback only", async () => {
    const app = project();
    expect((await init(app, ["--stack", "nextjs-server"])).code).toBe(0);
    expect(readFileSync(join(app, "evo-auth.server.mjs"), "utf8")).toContain("process.loadEnvFile(envFile)");
    expect(readFileSync(join(app, "evo-auth.server.mjs"), "utf8")).toContain('listen: { host: "127.0.0.1", port: 3001 }');
    expect(readFileSync(join(app, "server.mjs"), "utf8")).toContain('process.loadEnvFile(".env.local")');
    const tanstack = project();
    expect((await init(tanstack, ["--stack", "tanstack-server"])).code).toBe(0);
    expect(readFileSync(join(tanstack, "src/lib/evo-auth.server.ts"), "utf8")).toContain('process.loadEnvFile(".env.local")');
  });
});

describe("the install line", () => {
  const registry = (add: string, packages: readonly string[]): string => `  ${add} ${packages.map((name) => `@evo-auth/${name}@${VERSION}`).join(" ")}`;

  it.each([
    [PNPM, "pnpm add"],
    ["npm/11.16.0 node/v26.3.0 win32 x64 workspaces/false", "npm install"],
    ["yarn/4.9.0 npm/? node/v26.3.0 linux x64", "yarn add"],
    [null, "npm install"],
  ])("is the registry form for the package manager in %s", async (userAgent, add) => {
    const result = await init(project(), ["--stack", "nextjs-server"], userAgent);
    expect(result.out.split("\n")).toContain(registry(add, ["core", "server", "react", "nextjs"]));
  });

  it("names convex for the Convex stack and server for plain init --server", async () => {
    const app = project();
    fakeConvex(app);
    expect((await init(app, ["--stack", "tanstack-convex"])).out.split("\n")).toContain(registry("pnpm add", ["core", "convex", "react"]));
    expect((await init(project(), ["--server"])).out.split("\n")).toContain(registry("pnpm add", ["core", "server", "react"]));
  });

  it("keeps the URL and folder forms with --from", async () => {
    const url = await init(project(), ["--stack", "nextjs-server", "--from", "https://example.com/releases/v1"]);
    expect(url.out).toContain(`npm install ${["core", "server", "react", "nextjs"].map((name) => `https://example.com/releases/v1/evo-auth-${name}-${VERSION}.tgz`).join(" ")}`);
    const app = project();
    mkdirSync(join(app, "tarballs"));
    const folder = await init(app, ["--stack", "tanstack-server", "--from", "tarballs"]);
    expect(folder.code).toBe(0);
    expect(folder.out).toMatch(/npm install \.[\\/]tarballs[\\/]evo-auth-core-/);
  });
});

describe("the stacks", () => {
  it("has the three stacks of review 21 A4", () => {
    expect([...STACKS]).toEqual(["tanstack-server", "tanstack-convex", "nextjs-server"] satisfies Stack[]);
  });
});
