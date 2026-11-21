// The app's write path: changes go only to the repo layer (.sieve/config/*.json), are checked with the core's
// checkConfig before saving, and are refused, with the problems shown, when the result would fail.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CORE_CONFIG, loadConfig } from "sieve-core";
import { setRuleEnabled, setValue } from "../src/server/write.js";

let project: string;
let env: NodeJS.ProcessEnv;
const repo = (name: string) => join(project, ".sieve", "config", name);
const read = (name: string) => JSON.parse(readFileSync(repo(name), "utf8"));
const coreFiles = () => Object.fromEntries(readdirSync(CORE_CONFIG).filter((f) => f.endsWith(".json")).map((f) => [f, readFileSync(join(CORE_CONFIG, f), "utf8")]));

let before: Record<string, string>;
beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-app-write-"));
  env = { SIEVE_HOME: join(project, "home"), PATH: process.env.PATH };
  before = coreFiles();
});
afterEach(() => {
  expect(coreFiles()).toEqual(before); // the core's files are never touched
  expect(existsSync(join(project, "home", "config"))).toBe(false); // nor the user's layer
  rmSync(project, { recursive: true, force: true });
});

describe("setValue", () => {
  it("sets a setting in the repo layer, keeping what the file already held", () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(repo("settings.json"), JSON.stringify({ readback: { judge: true } }));
    const result = setValue(project, env, "settings.json", "record.enabled", false);
    expect(result).toMatchObject({ saved: true, problems: [] });
    expect(read("settings.json")).toEqual({ readback: { judge: true }, record: { enabled: false } });
    expect(loadConfig(project, env).settings.record.enabled).toBe(false);
  });

  it("refuses a change that would fail sieve check, shows the problems, and leaves the file as it was", () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(repo("settings.json"), JSON.stringify({ readback: { judge: true } }));
    const wrongType = setValue(project, env, "settings.json", "readback.enabled", "yes");
    expect(wrongType.saved).toBe(false);
    expect(wrongType.problems.join("\n")).toContain("settings.readback.enabled (repo): should be a boolean, not a string");
    const unknown = setValue(project, env, "settings.json", "readbak.enabled", false);
    expect(unknown.saved).toBe(false);
    expect(unknown.problems.join("\n")).toContain("not a setting Sieve knows");
    expect(read("settings.json")).toEqual({ readback: { judge: true } });
  });

  it("removes a value from the repo layer, so the earlier layer's applies again", () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(repo("settings.json"), JSON.stringify({ readback: { judge: true } }));
    expect(setValue(project, env, "settings.json", "readback.judge", undefined).saved).toBe(true);
    expect(read("settings.json")).toEqual({});
    expect(loadConfig(project, env).settings.readback.judge).toBe(false);
  });

  it("changes hooks.json and says that sieve install must run", () => {
    const result = setValue(project, env, "hooks.json", "parts.PostToolUse", ["record"]);
    expect(result.saved).toBe(true);
    expect(result.install).toBe(true);
    expect(read("hooks.json")).toEqual({ parts: { PostToolUse: ["record"] } });
    const bad = setValue(project, env, "hooks.json", "parts.PostToolUse", ["no_such_part"]);
    expect(bad.saved).toBe(false);
    expect(bad.problems.join("\n")).toContain("no_such_part");
  });

  it("writes only settings.json and hooks.json, and only paths inside them", () => {
    expect(() => setValue(project, env, "../../evil.json", "a", 1)).toThrow();
    expect(() => setValue(project, env, "systems.json", "roles.judge.model", "x")).toThrow();
    expect(() => setValue(project, env, "settings.json", "", 1)).toThrow();
    expect(() => setValue(project, env, "settings.json", "__proto__.polluted", 1)).toThrow();
    expect(existsSync(join(project, ".sieve"))).toBe(false);
  });
});

describe("setRuleEnabled", () => {
  it("switches a core rule off by id in the repo layer, and back on", () => {
    const off = setRuleEnabled(project, env, "edit_with_tools", false);
    expect(off.saved).toBe(true);
    expect(read("rules.json")).toEqual({ rules: [{ id: "edit_with_tools", enabled: false }] });
    expect(loadConfig(project, env).rules.rules.find((r) => r.id === "edit_with_tools")!.enabled).toBe(false);
    expect(setRuleEnabled(project, env, "edit_with_tools", true).saved).toBe(true);
    expect(read("rules.json")).toEqual({ rules: [] });
    expect(loadConfig(project, env).rules.rules.find((r) => r.id === "edit_with_tools")!.enabled).not.toBe(false);
  });

  it("keeps a repo rule's own fields when switching it", () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(repo("rules.json"), JSON.stringify({ rules: [{ id: "mine", what: "my rule", source: "me", moments: ["before_tool"], needs_user_rule: false }] }));
    expect(setRuleEnabled(project, env, "mine", false).saved).toBe(true);
    expect(read("rules.json").rules[0]).toEqual({ id: "mine", what: "my rule", source: "me", moments: ["before_tool"], needs_user_rule: false, enabled: false });
  });

  it("keeps a switch-on in the repo layer when the user's layer switched the rule off", () => {
    mkdirSync(join(project, "home", "config"), { recursive: true });
    writeFileSync(join(project, "home", "config", "rules.json"), JSON.stringify({ rules: [{ id: "edit_with_tools", enabled: false }] }));
    expect(setRuleEnabled(project, env, "edit_with_tools", true).saved).toBe(true);
    expect(read("rules.json")).toEqual({ rules: [{ id: "edit_with_tools", enabled: true }] });
    rmSync(join(project, "home"), { recursive: true, force: true });
  });

  it("refuses a rule id that doesn't exist", () => {
    const result = setRuleEnabled(project, env, "no_such_rule", false);
    expect(result.saved).toBe(false);
    expect(result.problems.join("\n")).toContain("no_such_rule");
    expect(existsSync(repo("rules.json"))).toBe(false);
  });
});
