// `sieve extensions`: every extension Sieve knows here, on or off; `sieve extensions on|off <name>` switches one in this
// repo's layer, checked first, and then installs the hooks, since an extension can add events (owner, 2026-11-22).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { run } from "../src/sieve.js";

let project: string;
let ext: string;
let env: NodeJS.ProcessEnv;

async function sieve(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await run([...args, "--project", project], env, (l) => lines.push(l));
  return { code, out: lines.join("\n") };
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-cli-ext-"));
  ext = join(project, "ext-demo");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), USERPROFILE: join(project, "home"), PATH: process.env.PATH };
  mkdirSync(join(ext, "config"), { recursive: true });
  writeFileSync(join(ext, "extension.json"), JSON.stringify({ name: "demo", what: "A demo extension.", main: "index.mjs", parts: { SubagentStop: ["demo.sub"] } }));
  writeFileSync(join(ext, "index.mjs"), "export const parts = { 'demo.sub': {} };\n");
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { demo: { enabled: false, path: ext } } }));
  // Every moment's event has a core part since 2026-11-24 (S139): this repo takes SubagentStop's away, so the event is
  // the extension's alone.
  writeFileSync(join(project, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { SubagentStop: [] } }));
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

const hooks = () => JSON.parse(readFileSync(join(project, ".claude", "settings.json"), "utf8")).hooks;

it("lists each extension with whether it is on here", async () => {
  const { code, out } = await sieve("extensions");
  expect(code).toBe(0);
  expect(out).toMatch(/^off\s+demo\s+A demo extension\./m);
  expect(out).toMatch(/\d+ extensions?, 0 on here/); // the ones Sieve ships are listed too, all off in a new repo
});

it("switches one on and off, installing the hooks each time", async () => {
  const on = await sieve("extensions", "on", "demo");
  expect(on.code).toBe(0);
  expect(on.out).toMatch(/demo is now on in this repo/);
  expect(hooks().SubagentStop).toBeTruthy();
  expect((await sieve("extensions")).out).toMatch(/^on\s+demo/m);
  const off = await sieve("extensions", "off", "demo");
  expect(off.code).toBe(0);
  expect(hooks().SubagentStop).toBeUndefined();
});

it("refuses a name no extension has, and changes nothing", async () => {
  const before = readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8");
  const { code, out } = await sieve("extensions", "on", "nosuch");
  expect(code).toBe(1);
  expect(out).toMatch(/nosuch.*no extension of that name/);
  expect(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8")).toBe(before);
  expect(existsSync(join(project, ".claude", "settings.json"))).toBe(false);
});

// An extension's own CLI commands (2026-11-23, item 3 of the approved plan).
it("runs a switched-on extension's command, says which extension adds it, and none while it is off", async () => {
  writeFileSync(
    join(ext, "extension.json"),
    JSON.stringify({ name: "demo", what: "A demo extension.", main: "index.mjs", parts: { SubagentStop: ["demo.sub"] }, commands: { hello: "demo.hello" } }),
  );
  writeFileSync(join(ext, "index.mjs"), "export const parts = { 'demo.sub': {} };\nexport const commands = { 'demo.hello': (args, ctx) => { ctx.print(`hello ${args.join(' ')}`); return 0; } };\n");
  const off = await sieve("hello", "there");
  expect(off.code).toBe(2);
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { demo: { enabled: true, path: ext } } }));
  const on = await sieve("hello", "there");
  expect(on.code).toBe(0);
  expect(on.out).toBe("hello there");
  expect((await sieve("extensions")).out).toMatch(/commands: hello/);
  // Its own flags reach it, in order (the meaning extension's `sieve find ... --all`); only --project is Sieve's.
  expect((await sieve("hello", "there", "--all")).out).toBe("hello there --all");
});
