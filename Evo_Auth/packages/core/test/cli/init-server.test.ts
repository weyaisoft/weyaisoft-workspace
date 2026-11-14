// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118, the init half: evo-auth init --server writes the server options file beside the config, .env.example and
// the master secret, in a form that loads as { config, database, listen }; prints the install command with the server
// package in place of the Convex one; refuses an options file that already exists, changing nothing; and refuses
// --convex given with --server. Each case runs the command line in its own throwaway git repository under temp/.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { REPO_ROOT, gitProject, newScratch, removeScratch, snapshot } from "./support.js";
import { USAGE, main } from "../../src/cli/main.js";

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
  const code = await main(["init", ...args], { cwd: app, out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("evo-auth init --server", () => {
  it("writes the server options file beside the other files, and prints the server install command", async () => {
    const app = project();
    const result = await init(app, "--server");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    for (const name of ["evo-auth.config.ts", ".env.example", ".env.local", "evo-auth.server.mjs"]) {
      expect(() => readFileSync(join(app, name)), name).not.toThrow();
    }
    expect(result.out).toContain("Wrote evo-auth.server.mjs.");
    const install = result.out.split("\n").find((line) => line.trim().startsWith("npm install"))!;
    expect(install).toMatch(/evo-auth-server-[\d.]+\.tgz/);
    expect(install).not.toContain("evo-auth-convex-");
    const text = readFileSync(join(app, "evo-auth.server.mjs"), "utf8");
    expect(text).toContain('import config from "./evo-auth.config.ts";');
    expect(text).not.toMatch(/EVO_AUTH_SECRET=|whsec_/);
  });

  it("writes a file that loads as the options evo-auth-server reads", async () => {
    const app = project();
    expect((await init(app, "--server")).code).toBe(0);
    // The config is pointed at the library's source, as the other init tests do, so it loads without an install.
    writeFileSync(
      join(app, "loaded.config.ts"),
      readFileSync(join(app, "evo-auth.config.ts"), "utf8").replace('from "@evo-auth/core"', `from ${JSON.stringify(SOURCE_INDEX)}`),
    );
    writeFileSync(join(app, "loaded.server.mjs"), readFileSync(join(app, "evo-auth.server.mjs"), "utf8").replace("./evo-auth.config.ts", "./loaded.config.ts"));
    const options = ((await import(pathToFileURL(join(app, "loaded.server.mjs")).href)) as { default: Record<string, unknown> }).default;
    expect(Object.keys(options).sort()).toEqual(["config", "database", "listen"]);
    expect((options["config"] as { publicUrl: string }).publicUrl).toBe("http://localhost:3000/auth");
    expect(options["database"]).toEqual({ path: "./evo-auth.sqlite" });
    expect(options["listen"]).toEqual({ host: "127.0.0.1", port: 3000 });
  });

  it("refuses an options file that already exists, before writing anything", async () => {
    const app = project();
    writeFileSync(join(app, "evo-auth.server.mjs"), "// mine\n");
    const before = snapshot(app);
    const result = await init(app, "--server");
    expect(result.code).toBe(1);
    expect(result.err).toContain("evo-auth.server.mjs already exists. init never overwrites it");
    expect(result.err).toContain("init changed nothing.");
    expect(snapshot(app)).toEqual(before);
  });

  it("refuses --convex given with --server, before writing anything", async () => {
    const app = project();
    const before = snapshot(app);
    const result = await init(app, "--server", "--convex");
    expect(result.code).toBe(1);
    expect(result.err).toBe("--convex has no meaning with --server: a server project has no Convex deployment. init changed nothing.");
    expect(result.out).toBe("");
    expect(snapshot(app)).toEqual(before);
  });

  it("still treats --convex alone as an option init does not have", async () => {
    const result = await init(project(), "--convex");
    expect(result.code).toBe(2);
    expect(result.err).toContain("--convex is not an option of this command.");
  });

  it("does not write the options file without --server, and the usage describes the option", async () => {
    const app = project();
    const result = await init(app);
    expect(result.code).toBe(0);
    expect(() => readFileSync(join(app, "evo-auth.server.mjs"))).toThrow();
    expect(result.out).toMatch(/evo-auth-convex-[\d.]+\.tgz/);
    expect(USAGE).toContain("--server");
  });
});
