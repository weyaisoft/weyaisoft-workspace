// A hook never runs a half-written build (problem p-c2a3dea2, found live 2026-11-24: a hook that started while
// `npm run build` rewrote packages/core/dist loaded a mix of old and new files, and the guards extension failed with
// "does not provide an export named 'isOpen'"). The build is sealed: a complete copy of dist, switched to by an atomic
// pointer, which the stable launcher (packages/core/launch.js) reads. These tests run the launcher as Claude Code
// does, as its own process with the event on stdin, on a stand-in core whose dist the test half-writes.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtFile } from "../src/extensions.js";
import { DEFAULT_HOOK_COMMAND } from "../src/install.js";

const CORE = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LAUNCHER = join(CORE, "launch.js");
let core: string;

/** A stand-in core: launch.js, a package.json, and a dist whose hook.js needs a name from a second module. */
function build(name: string, value: string): void {
  mkdirSync(join(core, "dist", "parts"), { recursive: true });
  writeFileSync(join(core, "dist", "parts", "mark.js"), `export const ${name} = ${JSON.stringify(value)};\n`);
  writeHook(name);
}
function writeHook(name: string): void {
  // Like the real hook.js: reads the event on stdin, and loads an extension's code only when a part needs it.
  writeFileSync(
    join(core, "dist", "hook.js"),
    `import { readFileSync } from "node:fs";\nimport { ${name} } from "./parts/mark.js";\n` +
      `export async function main() {\n  const input = JSON.parse(readFileSync(0, "utf8") || "{}");\n` +
      `  const ext = await import("./ext.js");\n  process.stdout.write(JSON.stringify({ event: input.hook_event_name, build: ${name}, ext: ext.mark }));\n}\n`,
  );
  writeFileSync(join(core, "dist", "ext.js"), `import { ${name} } from "./parts/mark.js";\nexport const mark = ${name};\n`);
}
const seal = () => execFileSync(process.execPath, [join(core, "launch.js"), "--seal"], { encoding: "utf8", windowsHide: true });
/** Runs the hook as Claude Code does: its own process, the event's JSON on stdin. */
function fire(script = join(core, "launch.js")) {
  const run = spawnSync(process.execPath, [script], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read" }), encoding: "utf8", windowsHide: true });
  return { status: run.status, out: run.stdout, err: run.stderr };
}
const sealed = () => readdirSync(core).filter((f) => f.startsWith(".dist-") && f !== ".dist-current");

beforeEach(() => {
  core = mkdtempSync(join(tmpdir(), "sieve-sealed-"));
  copyFileSync(LAUNCHER, join(core, "launch.js"));
  writeFileSync(join(core, "package.json"), JSON.stringify({ type: "module" }));
});
afterEach(() => rmSync(core, { recursive: true, force: true }));

describe("the hook runs a complete build, never a half-written one", () => {
  it("a hook started while dist is half-written runs the last sealed build, then the new one once it is sealed", () => {
    build("markA", "A");
    seal();
    expect(JSON.parse(fire().out)).toEqual({ event: "PreToolUse", build: "A", ext: "A" });
    // The build has rewritten hook.js and ext.js but not yet parts/mark.js: the mix the fault loaded.
    writeHook("markB");
    const direct = fire(join(core, "dist", "hook.js"));
    expect(direct.status).not.toBe(0);
    expect(direct.err).toMatch(/does not provide an export named 'markB'/);
    const during = fire();
    expect(during.err).toBe("");
    expect(JSON.parse(during.out)).toEqual({ event: "PreToolUse", build: "A", ext: "A" });
    // The build ends complete and is sealed: the next hook runs it.
    build("markB", "B");
    seal();
    expect(JSON.parse(fire().out)).toEqual({ event: "PreToolUse", build: "B", ext: "B" });
  });

  it("runs dist itself where nothing was ever sealed (a published package), and when the pointer names a missing build", () => {
    build("markA", "A");
    expect(JSON.parse(fire().out).build).toBe("A");
    writeFileSync(join(core, ".dist-current"), JSON.stringify({ build: "nosuch" }));
    expect(JSON.parse(fire().out).build).toBe("A");
    writeFileSync(join(core, ".dist-current"), "not json");
    expect(JSON.parse(fire().out).build).toBe("A");
  });

  it("passes the hook's arguments through (--background, --foreground)", () => {
    build("markA", "A");
    writeFileSync(join(core, "dist", "hook.js"), `export async function main() { process.stdout.write(process.argv.slice(2).join(" ")); }\n`);
    seal();
    const run = spawnSync(process.execPath, [join(core, "launch.js"), "--background"], { input: "{}", encoding: "utf8", windowsHide: true });
    expect(run.stdout).toBe("--background");
  });

  it("removes an old sealed build once no running hook uses it, and keeps one a live hook still uses", () => {
    build("markA", "A");
    seal();
    const [first] = sealed();
    // A hook still running on the first build (this test's own process stands in for it) keeps it.
    mkdirSync(join(core, first!, ".users"), { recursive: true });
    writeFileSync(join(core, first!, ".users", String(process.pid)), "");
    build("markB", "B");
    seal();
    expect(sealed()).toContain(first);
    expect(sealed()).toHaveLength(2);
    // When that hook has ended (a pid no process has), the next seal removes it; the current one always stays.
    rmSync(join(core, first!, ".users", String(process.pid)));
    writeFileSync(join(core, first!, ".users", "999999999"), "");
    build("markC", "C");
    seal();
    expect(sealed()).toHaveLength(1);
    expect(JSON.parse(fire().out).build).toBe("C");
  });

  it("leaves no record of a hook that has ended in its build", () => {
    build("markA", "A");
    seal();
    fire();
    const [current] = sealed();
    const users = join(core, current!, ".users");
    expect(existsSync(users) ? readdirSync(users) : []).toEqual([]);
  });
});

describe("every install and build uses it, with nothing for the agent to do", () => {
  it("the hook command sieve install writes runs the launcher, in this repo and any other", () => {
    expect(DEFAULT_HOOK_COMMAND).toContain(`${CORE.replace(/\\/g, "/")}/launch.js`);
    const layer = JSON.parse(readFileSync(join(CORE, "..", "..", ".sieve", "config", "hooks.json"), "utf8")) as { command: string };
    expect(layer.command).toContain("packages/core/launch.js");
    expect(layer.command).not.toContain("dist/hook.js");
  });

  it("npm run build seals the core's build after compiling it, and the package ships the launcher", () => {
    const root = JSON.parse(readFileSync(join(CORE, "..", "..", "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(root.scripts.build).toMatch(/^tsc -b packages\/core [^&]*&& node packages\/core\/launch\.js --seal\b/);
    const pkg = JSON.parse(readFileSync(join(CORE, "package.json"), "utf8")) as { files: string[]; bin: Record<string, string> };
    expect(pkg.files).toContain("launch.js");
    expect(pkg.bin["sieve-hook"]).toBe("launch.js");
  });

  it("a sealed build loads the shipped extensions' code from itself, not from dist", () => {
    const dist = join(CORE, "dist");
    const sealedDir = join(CORE, ".dist-abc");
    const file = join(dist, "extensions", "guards", "index.js");
    expect(builtFile(file, sealedDir)).toBe(join(sealedDir, "extensions", "guards", "index.js"));
    expect(builtFile(file, dist)).toBe(file);
    const elsewhere = join(CORE, "..", "other", "dist", "index.js");
    expect(builtFile(elsewhere, sealedDir)).toBe(elsewhere);
  });
});
