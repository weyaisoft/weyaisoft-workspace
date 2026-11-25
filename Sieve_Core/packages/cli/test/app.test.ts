// `sieve app [--port N]` starts the app's local server on 127.0.0.1 for the project, and says where it is.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openApps, run } from "../src/sieve.js";

let project: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-cli-app-"));
  env = { SIEVE_HOME: join(project, "home"), PATH: process.env.PATH };
});
afterEach(async () => {
  for (const app of openApps.splice(0)) await app.close();
  rmSync(project, { recursive: true, force: true });
});

describe("sieve app", () => {
  it("starts the app on 127.0.0.1 for the project and prints its address", async () => {
    const lines: string[] = [];
    const code = await run(["app", "--port", "0", "--project", project], env, (line) => lines.push(line));
    expect(code).toBe(0);
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(lines.join("\n"))?.[0];
    expect(url).toBeDefined();
    const check = (await (await fetch(`${url}api/check`)).json()) as { problems: string[] };
    expect(check.problems).toEqual([]);
    const overview = (await (await fetch(`${url}api/overview`)).json()) as { project: string };
    expect(overview.project).toBe(project);
  });

  it("says so when the port is in use", async () => {
    const lines: string[] = [];
    expect(await run(["app", "--port", "0", "--project", project], env, (line) => lines.push(line))).toBe(0);
    const port = /127\.0\.0\.1:(\d+)\//.exec(lines.join("\n"))![1]!;
    const again: string[] = [];
    expect(await run(["app", "--port", port, "--project", project], env, (line) => again.push(line))).toBe(1);
    expect(again.join("\n")).toBe(`sieve app: port ${port} is in use; choose another with --port.`);
  });

  it("refuses a port that isn't a number", async () => {
    const lines: string[] = [];
    const code = await run(["app", "--port", "abc", "--project", project], env, (line) => lines.push(line));
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("--port");
  });
});
