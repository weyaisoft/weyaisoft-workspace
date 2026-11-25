// systems.json: the machines, how they connect, what the cliproxy offers, where keys are kept (never their values) and
// which model does each of Sieve's jobs, with fallbacks (owner, 2026-11-21). `sieve check` holds it to that.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig } from "../src/check.js";
import { loadConfig } from "../src/config.js";
import { effortsFor, readKey } from "../src/systems.js";

let project: string;
let env: NodeJS.ProcessEnv;

function repoSystems(value: object): void {
  const dir = join(project, ".sieve", "config");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "systems.json"), JSON.stringify(value));
}

const MODELS = {
  anthropic: { models: { "claude-haiku-5-5": { efforts: ["low", "high"] }, "claude-sonnet-5-5": {}, "claude-3-5-haiku-20241022": {} } },
};

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-systems-"));
  env = { SIEVE_HOME: join(project, "home") };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("systems.json in sieve check", () => {
  it("passes as shipped, and warns that no model has been chosen for each role", () => {
    const result = checkConfig(project, env);
    expect(result.problems).toEqual([]);
    for (const role of ["default", "judge", "batch", "summarise"]) {
      expect(result.warnings.join("\n")).toContain(`roles.${role}: no model chosen yet`);
    }
  });

  it("does not warn about a role the owner skipped", () => {
    repoSystems({ skipped: ["roles.batch"] });
    const warnings = checkConfig(project, env).warnings.join("\n");
    expect(warnings).not.toContain("roles.batch");
    expect(warnings).toContain("roles.judge");
  });

  it("fails on a value that looks like a key, naming where it is and never what it is", () => {
    const secret = "cpa-0123456789abcdef0123456789abcdef";
    repoSystems({ proxies: { local: { url: "http://127.0.0.1:8317", note: `key is ${secret}` } } });
    const result = checkConfig(project, env);
    expect(result.problems.join("\n")).toContain("systems.proxies.local.note (repo): looks like a secret");
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it("fails on a key entry that holds a value instead of where it is kept", () => {
    repoSystems({ keys: { github: { file: ".env", field: "GITHUB_TOKEN", read_with: "dotenv", value: "hunter2" } } });
    expect(checkConfig(project, env).problems.join("\n")).toContain("systems.keys.github.value (repo): a key entry says where a key is kept");
  });

  it("fails on a key entry with no file, no field or a way of reading Sieve doesn't have", () => {
    repoSystems({ keys: { a: { field: "X", read_with: "dotenv" }, b: { file: ".env", read_with: "dotenv" }, c: { file: ".env", field: "X", read_with: "cat" } } });
    const problems = checkConfig(project, env).problems.join("\n");
    expect(problems).toContain("systems.keys.a: needs file");
    expect(problems).toContain("systems.keys.b: needs field");
    expect(problems).toContain('systems.keys.c: read_with "cat" is not one of dotenv, json, json-header');
  });

  it("fails on a proxy that isn't on this machine (model calls only go through the local cliproxy)", () => {
    repoSystems({ proxies: { far: { url: "https://api.example.com" } } });
    expect(checkConfig(project, env).problems.join("\n")).toContain("systems.proxies.far.url: must be a local address");
  });

  it("fails on a role naming a model the cliproxy doesn't offer, or an effort the model doesn't have", () => {
    repoSystems({
      providers: MODELS,
      roles: {
        judge: { model: "claude-haiku-5-5", effort: "max", fallbacks: [{ model: "gpt-9", effort: null }] },
        batch: { model: "claude-nope", effort: null },
        summarise: { model: "claude-3-5-haiku-20241022", effort: "low" },
      },
    });
    const problems = checkConfig(project, env).problems.join("\n");
    expect(problems).toContain('systems.roles.judge: effort "max" is not one claude-haiku-5-5 offers (low, high)');
    expect(problems).toContain('systems.roles.judge.fallbacks[0]: model "gpt-9" is not one the cliproxy offers');
    expect(problems).toContain('systems.roles.batch: model "claude-nope" is not one the cliproxy offers');
    expect(problems).toContain('systems.roles.summarise: effort "low" is not one claude-3-5-haiku-20241022 offers (none)');
  });

  it("passes a role with a model, an effort it offers and fallbacks that exist", () => {
    repoSystems({
      providers: MODELS,
      roles: { judge: { model: "claude-haiku-5-5", effort: "low", fallbacks: [{ model: "claude-sonnet-5-5", effort: "low" }] } },
    });
    const result = checkConfig(project, env);
    expect(result.problems).toEqual([]);
    expect(result.warnings.join("\n")).not.toContain("roles.judge");
  });

  it("sets no time limit on the core's roles (no cap without proof), and still refuses one that isn't above 0", () => {
    const core = JSON.parse(readFileSync(new URL("../config/systems.json", import.meta.url), "utf8"));
    for (const role of Object.values(core.roles) as object[]) expect(role).not.toHaveProperty("timeout_seconds");
    repoSystems({ roles: { judge: { timeout_seconds: 0 } } });
    expect(checkConfig(project, env).problems.join("\n")).toContain("systems.roles.judge: timeout_seconds must be above 0");
  });

  it("fails on a role whose last resort is neither the patterns nor skipping", () => {
    repoSystems({ roles: { judge: { when_all_fail: "wait" } } });
    expect(checkConfig(project, env).problems.join("\n")).toContain('systems.roles.judge: when_all_fail "wait" is not one of patterns, skip');
  });

  it("takes a new role from a layer with no code", () => {
    repoSystems({ providers: MODELS, roles: { review: { what: "Reviews diffs.", model: "claude-sonnet-5-5", effort: "high", timeout_seconds: 120, fallbacks: [], when_all_fail: "skip" } } });
    const result = checkConfig(project, env);
    expect(result.problems).toEqual([]);
    expect(loadConfig(project, env).systems.roles.review?.model).toBe("claude-sonnet-5-5");
  });
});

describe("effort levels", () => {
  it("come from the model's own entry, else from the first known family it matches", () => {
    repoSystems({ providers: { anthropic: { models: { "claude-opus-5-5": {}, "claude-haiku-5-5": { efforts: ["low"] }, "deepseek-v4.1-flash": {} } } } });
    const systems = loadConfig(project, env).systems;
    expect(effortsFor(systems, "claude-opus-5-5")).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(effortsFor(systems, "claude-haiku-5-5")).toEqual(["low"]);
    expect(effortsFor(systems, "deepseek-v4.1-flash")).toEqual([]);
  });
});

describe("core rules apply by default (owner, 2026-11-21)", () => {
  it("warns about a rule that would only apply when a repo's own rules state it", () => {
    const dir = join(project, ".sieve", "config");
    mkdirSync(dir, { recursive: true });
    const rules = { rules: [{ id: "extra", what: "x", source: "test", moments: [], needs_user_rule: true }] };
    writeFileSync(join(dir, "rules.json"), JSON.stringify(rules));
    expect(checkConfig(project, env).warnings.join("\n")).toContain("rule extra (repo): needs_user_rule is true, but core rules apply by default");
  });
});

describe("reading a key", () => {
  const value = "not-a-real-value-123";
  function withKey(entry: object, file: string, text: string) {
    writeFileSync(join(project, file), text);
    repoSystems({ keys: { k: { ...entry, file: join(project, file) } } });
    return loadConfig(project, env).systems;
  }

  it("reads a .env variable", () => {
    const systems = withKey({ field: "TOKEN", read_with: "dotenv" }, ".env", `# c\nOTHER=1\nTOKEN="${value}"\n`);
    expect(readKey(systems, "k", project)).toBe(value);
  });

  it("reads a value in a JSON file by its dotted path", () => {
    const systems = withKey({ field: "env.KEY", read_with: "json" }, "s.json", JSON.stringify({ env: { KEY: value } }));
    expect(readKey(systems, "k", project)).toBe(value);
  });

  it("reads a header held in a JSON file", () => {
    const headers = `Other: 1\nX-Api-Key: ${value}`;
    const systems = withKey({ field: "env.HEADERS#x-api-key", read_with: "json-header" }, "s.json", JSON.stringify({ env: { HEADERS: headers } }));
    expect(readKey(systems, "k", project)).toBe(value);
  });

  it("gives null for a key that isn't there, and never puts a value in an error", () => {
    const systems = withKey({ field: "MISSING", read_with: "dotenv" }, ".env", `TOKEN=${value}\n`);
    expect(readKey(systems, "k", project)).toBeNull();
    expect(readKey(systems, "nope", project)).toBeNull();
    repoSystems({ keys: { k: { file: join(project, "gone.env"), field: "TOKEN", read_with: "dotenv" } } });
    expect(readKey(loadConfig(project, env).systems, "k", project)).toBeNull();
  });

  it("expands ~ to the home folder it is given", () => {
    mkdirSync(join(project, "h"), { recursive: true });
    writeFileSync(join(project, "h", ".env"), `TOKEN=${value}\n`);
    repoSystems({ keys: { k: { file: "~/.env", field: "TOKEN", read_with: "dotenv" } } });
    expect(readKey(loadConfig(project, env).systems, "k", join(project, "h"))).toBe(value);
  });
});

describe("the judge switched on", () => {
  it("warns when the judge is on but no model has been chosen for it", () => {
    const dir = join(project, ".sieve", "config");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ readback: { judge: true } }));
    expect(checkConfig(project, env).warnings.join("\n")).toContain("settings.readback.judge is on, but roles.judge has no model: the patterns decide until one is chosen");
  });
});
