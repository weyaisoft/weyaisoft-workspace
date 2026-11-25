// The app's Extensions API (owner, 2026-11-22: optional parts outside the core, switched on or off per repo): every
// extension Sieve knows here, a switch for this repo (the repo's layer, checked first), the hooks installed at once,
// and the numbers each switched-on extension counts (owner, 2026-11-22), with no app change for each.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getExtensions, setExtensionEnabled } from "../src/server/extensions.js";

let project: string;
let ext: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-app-ext-"));
  ext = join(project, "ext-demo");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), USERPROFILE: join(project, "home"), PATH: process.env.PATH };
  mkdirSync(join(ext, "config"), { recursive: true });
  writeFileSync(
    join(ext, "extension.json"),
    JSON.stringify({ name: "demo", what: "A demo extension.", main: "index.mjs", parts: { SubagentStop: ["demo.sub"] }, metrics: "demo.counts" }),
  );
  writeFileSync(
    join(ext, "index.mjs"),
    "export const parts = { 'demo.sub': {} };\nexport const metrics = { 'demo.counts': () => [{ name: 'notes shown', value: 7, what: 'Each note before a message.' }] };\n",
  );
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { demo: { enabled: false, path: ext } } }));
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the Extensions API", () => {
  it("lists every extension with whether it is on here", async () => {
    // The ones Sieve ships are listed too, all off in a new repo.
    const found = (await getExtensions(project, env)).extensions;
    expect(found.find((e) => e.name === "demo")).toEqual(expect.objectContaining({ what: "A demo extension.", enabled: false, source: "path", problems: [], metrics: null }));
    expect(found.filter((e) => e.source === "shipped").every((e) => !e.enabled && !e.problems.length)).toBe(true);
  });

  it("switches one on in the repo's layer and installs the hooks; refuses a name no extension has", async () => {
    expect(setExtensionEnabled(project, env, "demo", true)).toMatchObject({ saved: true, problems: [] });
    expect((await getExtensions(project, env)).extensions.find((e) => e.name === "demo")!.enabled).toBe(true);
    expect(JSON.parse(readFileSync(join(project, ".claude", "settings.json"), "utf8")).hooks.SubagentStop).toBeTruthy();
    const refused = setExtensionEnabled(project, env, "nosuch", true);
    expect(refused.saved).toBe(false);
    expect(refused.problems.join("\n")).toMatch(/nosuch/);
    expect(existsSync(join(project, ".sieve", "config", "settings.json"))).toBe(true);
  });

  it("gives the numbers a switched-on extension counts, and none while it is off", async () => {
    setExtensionEnabled(project, env, "demo", true);
    const demo = (await getExtensions(project, env)).extensions.find((e) => e.name === "demo")!;
    expect(demo.metricsProblem).toBeUndefined();
    expect(demo.metrics).toEqual([{ name: "notes shown", value: 7, what: "Each note before a message." }]);
  });

  it("gives the shipped extensions' numbers once they are switched on", async () => {
    setExtensionEnabled(project, env, "evidence", true);
    setExtensionEnabled(project, env, "guards", true);
    const found = (await getExtensions(project, env)).extensions;
    for (const name of ["evidence", "guards"]) {
      const e = found.find((x) => x.name === name)!;
      expect(e.metricsProblem).toBeUndefined();
      expect(e.metrics!.length).toBeGreaterThan(0);
      expect(e.metrics!.every((m) => m.value === 0 && m.what)).toBe(true);
    }
  });
});
