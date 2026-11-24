// The installer (docs/design/core-config.md, step 4): Claude Code's hooks are written from hooks.json, never by hand.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { DEFAULT_HOOK_COMMAND, installHooks, SIEVE_MARK } from "../src/install.js";

let project: string;
let env: NodeJS.ProcessEnv;
const settingsFile = () => join(project, ".claude", "settings.json");
const read = () => JSON.parse(readFileSync(settingsFile(), "utf8"));
const install = () => installHooks(project, loadConfig(project, env));
const sieveCommands = (event: string) =>
  ((read().hooks?.[event] ?? []) as { hooks: { command: string }[] }[]).flatMap((g) => g.hooks.map((h) => h.command)).filter((c) => c.includes(SIEVE_MARK));

function repoFile(name: string, value: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", name), JSON.stringify(value));
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-install-"));
  env = { SIEVE_HOME: join(project, "home"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("installing Sieve's hooks", () => {
  it("writes one hook for each event that has parts, with no time limit of its own (Claude Code's applies)", () => {
    const result = install();
    expect(result.changed).toBe(true);
    const hooks = read().hooks;
    const core = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8")) as { parts: Record<string, string[]> };
    const withParts = Object.entries(core.parts).filter(([, parts]) => parts.length).map(([event]) => event);
    expect(Object.keys(hooks).sort()).toEqual(withParts.sort());
    expect(withParts).toEqual(expect.arrayContaining(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]));
    expect(hooks.Stop[0].hooks[0]).toEqual({ type: "command", command: DEFAULT_HOOK_COMMAND, async: true });
    const entry = hooks.UserPromptSubmit[0].hooks[0];
    expect(entry).toEqual({ type: "command", command: DEFAULT_HOOK_COMMAND });
    expect(entry.command).toContain(SIEVE_MARK);
  });

  it("adds a second, async hook for an event's background parts, the same command with --background", () => {
    install();
    const start = read().hooks.SessionStart as { hooks: { command: string; async?: boolean }[] }[];
    const entries = start.flatMap((g) => g.hooks);
    expect(entries).toContainEqual({ type: "command", command: DEFAULT_HOOK_COMMAND });
    expect(entries).toContainEqual({ type: "command", command: DEFAULT_HOOK_COMMAND.replace(` ${SIEVE_MARK}`, ` --background ${SIEVE_MARK}`), async: true });
    repoFile("hooks.json", { command: "node ./my/hook.js", parts: { SessionStart: [] } });
    install();
    expect(sieveCommands("SessionStart")).toEqual([`node ./my/hook.js --background ${SIEVE_MARK}`]);
    expect(install().changed).toBe(false);
  });

  it("adds a hook the session waits for, for an async event's foreground parts (--foreground, not async)", () => {
    install();
    const stop = (read().hooks.Stop as { hooks: { command: string; async?: boolean }[] }[]).flatMap((g) => g.hooks);
    expect(stop).toContainEqual({ type: "command", command: DEFAULT_HOOK_COMMAND, async: true });
    expect(stop).toContainEqual({ type: "command", command: DEFAULT_HOOK_COMMAND.replace(` ${SIEVE_MARK}`, ` --foreground ${SIEVE_MARK}`) });
    repoFile("hooks.json", { foreground: { Stop: ["nosuchpart"] } });
    expect(() => install()).toThrow(/nosuchpart/);
  });

  it("refuses background parts Sieve doesn't have", () => {
    repoFile("hooks.json", { background: { SessionStart: ["nosuchpart"] } });
    expect(() => install()).toThrow(/nosuchpart/);
  });

  it("keeps the project's other settings and other hooks", () => {
    mkdirSync(join(project, ".claude"));
    const other = { matcher: "Bash", hooks: [{ type: "command", command: "echo mine" }] };
    writeFileSync(settingsFile(), JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { PreToolUse: [other], Stop: [other], SubagentStop: [other] } }));
    install();
    const settings = read();
    expect(settings.permissions).toEqual({ allow: ["Bash(ls)"] });
    // SubagentStop has Sieve's own hook too since 2026-11-24 (a sub-agent's reply checked): the other one stays beside it.
    expect(settings.hooks.SubagentStop).toContainEqual(other);
    expect(sieveCommands("SubagentStop")).toHaveLength(1);
    expect(settings.hooks.Stop).toContainEqual(other);
    // Stop has two of Sieve's: its async parts, and the done check the session waits for (--foreground, 2026-11-23).
    expect(sieveCommands("Stop")).toHaveLength(2);
    expect(settings.hooks.PreToolUse).toContainEqual(other);
    expect(sieveCommands("PreToolUse")).toHaveLength(1);
  });

  // Old fault, 2026-11-20: git on Windows checks the file out with CRLF line ends, and the install rewrote it.
  for (const [what, reshape] of [
    ["Windows line ends", (text: string) => text.replace(/\n/g, "\r\n")],
    ["other indentation", (text: string) => JSON.stringify(JSON.parse(text), null, 4)],
  ] as const) {
    it(`leaves the file alone when only its ${what} differ`, () => {
      install();
      const reshaped = reshape(readFileSync(settingsFile(), "utf8"));
      writeFileSync(settingsFile(), reshaped);
      expect(install().changed).toBe(false);
      expect(readFileSync(settingsFile(), "utf8")).toBe(reshaped);
    });
  }

  it("changes nothing when run again", () => {
    install();
    const first = readFileSync(settingsFile(), "utf8");
    expect(install().changed).toBe(false);
    expect(readFileSync(settingsFile(), "utf8")).toBe(first);
  });

  it("replaces Sieve's old hand-written entries rather than adding a second", () => {
    mkdirSync(join(project, ".claude"));
    const old = { hooks: [{ type: "command", command: 'f="$CLAUDE_PROJECT_DIR/packages/core/dist/hook.js"; node "$f"', timeout: 10 }] };
    writeFileSync(settingsFile(), JSON.stringify({ hooks: { UserPromptSubmit: [old], PreToolUse: [old] } }));
    install();
    expect(read().hooks.UserPromptSubmit).toHaveLength(1);
    expect(sieveCommands("UserPromptSubmit")).toEqual([DEFAULT_HOOK_COMMAND]);
  });

  it("removes Sieve's hook from an event that no longer has parts, and leaves others' hooks there", () => {
    install();
    const settings = read();
    settings.hooks.PreToolUse.push({ hooks: [{ type: "command", command: "echo mine" }] });
    writeFileSync(settingsFile(), JSON.stringify(settings));
    repoFile("hooks.json", { parts: { PreToolUse: [] } });
    install();
    expect(sieveCommands("PreToolUse")).toEqual([]);
    expect(read().hooks.PreToolUse).toEqual([{ hooks: [{ type: "command", command: "echo mine" }] }]);
  });

  it("drops an event left empty once Sieve's hook is gone", () => {
    install();
    repoFile("hooks.json", { parts: { PreToolUse: [] } });
    install();
    expect(read().hooks.PreToolUse).toBeUndefined();
  });

  it("uses the command and time limit a layer sets", () => {
    repoFile("hooks.json", { command: "node ./my/hook.js", timeout_seconds: 5 });
    install();
    const entry = read().hooks.UserPromptSubmit[0].hooks[0];
    expect(entry.command).toBe(`node ./my/hook.js ${SIEVE_MARK}`);
    expect(entry.timeout).toBe(5);
  });

  it("refuses, and writes nothing, when hooks.json names a part Sieve doesn't have", () => {
    repoFile("hooks.json", { parts: { UserPromptSubmit: ["readback", "nosuchpart"] } });
    expect(() => install()).toThrow(/nosuchpart/);
    expect(existsSync(settingsFile())).toBe(false);
  });

  it("refuses when hooks.json gives parts to an event outside the four moments", () => {
    repoFile("hooks.json", { parts: { OnTuesday: ["readback"] } });
    expect(() => install()).toThrow(/OnTuesday/);
  });

  it("refuses, and leaves the file as it was, when the project's settings aren't valid JSON", () => {
    mkdirSync(join(project, ".claude"));
    writeFileSync(settingsFile(), "{ broken");
    expect(() => install()).toThrow(/not valid JSON/);
    expect(readFileSync(settingsFile(), "utf8")).toBe("{ broken");
  });
});

// 2026-11-21: a change to hooks.json was merged without `sieve install`, so the committed .claude/settings.json kept the
// old hooks and the install afterwards left the shared folder with an uncommitted change. The committed file must be
// what install writes.
describe("this repository's own hooks", () => {
  it("are what sieve install writes from the committed hooks.json files", () => {
    const repo = new URL("../../../", import.meta.url);
    cpSync(new URL(".sieve/config", repo), join(project, ".sieve", "config"), { recursive: true });
    mkdirSync(join(project, ".claude"), { recursive: true });
    writeFileSync(settingsFile(), readFileSync(new URL(".claude/settings.json", repo), "utf8"));
    expect(install().changed).toBe(false);
  });
});
