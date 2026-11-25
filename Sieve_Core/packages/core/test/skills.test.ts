// Skills (owner approved, 2026-11-21, item 1 of three): a Skills bucket listing every skill Claude Code can load, the
// owner deciding per repo which may run (a `skills` setting: only these, or all except these; the user layer sets the
// default, a repo's layer changes it), a skill that isn't allowed stopped before it runs (the Skill tool before a tool,
// a typed /name at UserPromptSubmit), the judge naming allowed skills that fit in its one call, a rule able to require
// a skill, and what happened measured per skill.
//
// Checked, not guessed: a real Skill call's input is {"skill": "<name>", "args"?: "..."} (Claude Code transcripts on
// windows-host, 2026-11-21: {"skill":"claude-api","args":"..."}, {"skill":"fleet-memory"}, plugin skills as
// {"skill":"roadshow-progress:sub-agents"}). UserPromptSubmit gets a typed skill "as you typed it" and blocking it
// means "the command doesn't run" (https://code.claude.com/docs/en/hooks.md, "UserPromptSubmit").
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig } from "../src/check.js";
import { loadConfig } from "../src/config.js";
import { handle } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { parseDecision } from "../src/judge.js";
import {
  findSkills,
  installSkillOverrides,
  parseFrontmatter,
  parseSkills,
  refreshSkills,
  skillAllowed,
  skillOfPrompt,
  skillStats,
  skillSwitch,
  writeSkillSwitch,
} from "../src/skills.js";

let root: string;
let project: string;
let home: string;
let env: NodeJS.ProcessEnv;
let asked: { system: string; user: string }[];

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function skill(dir: string, name: string, description: string, extra = ""): void {
  write(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n\nBody.\n`);
}

function repoLayer(file: string, value: object): void {
  write(join(project, ".sieve", "config", file), JSON.stringify(value));
}
function userLayer(file: string, value: object): void {
  write(join(root, "sieve-home", "config", file), JSON.stringify(value));
}

const state = () => join(project, ".sieve", "state");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sieve-skills-"));
  project = join(root, "repo");
  home = join(root, "home");
  mkdirSync(join(project, ".git"), { recursive: true });
  env = { SIEVE_HOME: join(root, "sieve-home"), HOME: home, SIEVE_HOSTNAME: "BOX" };
  asked = [];
  skill(join(home, ".claude", "skills"), "pptx", "Make and edit PowerPoint decks.");
  skill(join(home, ".claude", "skills"), "morning", "The owner's morning brief.", "disable-model-invocation: true\n");
  skill(join(project, ".claude", "skills"), "release", "Cut a release of this repo.");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the Skills bucket", () => {
  it("reads a skill's name and description from its frontmatter, folded or quoted", () => {
    const fm = parseFrontmatter('---\nname: deck\ndescription: >\n  Builds decks\n  from notes.\nwhen_to_use: "When slides are wanted"\nuser-invocable: false\n---\nBody');
    expect(fm).toMatchObject({ name: "deck", description: "Builds decks from notes.", when_to_use: "When slides are wanted", "user-invocable": "false" });
    expect(parseFrontmatter("# no frontmatter\n")).toEqual({});
  });

  it("lists the user's skills, the repo's (up to the repository's root), legacy commands and enabled plugins' skills", () => {
    // A skill in a parent folder inside the repository loads too (skills.md, "Load skills in monorepos").
    const inner = join(project, "packages", "app");
    mkdirSync(inner, { recursive: true });
    write(join(project, ".claude", "commands", "ops", "deploy.md"), "---\ndescription: Deploy it.\n---\nSteps.\n");
    write(join(home, ".claude", "skills", "nameless", "SKILL.md"), "# Nameless\n\nThe first paragraph describes it.\n");
    // Plugins: installed (installed_plugins.json) and enabled (enabledPlugins in settings).
    const kit = join(home, ".claude", "plugins", "cache", "market", "kit", "1.0.0");
    skill(join(kit, "skills"), "review", "Review a pull request.");
    write(join(kit, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "kit" }));
    const off = join(home, ".claude", "plugins", "cache", "market", "off", "1.0.0");
    skill(join(off, "skills"), "hidden", "Never listed.");
    const elsewhere = join(home, ".claude", "plugins", "cache", "market", "other", "1.0.0");
    skill(join(elsewhere, "skills"), "theirs", "Installed for another project only.");
    write(
      join(home, ".claude", "plugins", "installed_plugins.json"),
      JSON.stringify({
        version: 2,
        plugins: {
          "kit@market": [{ scope: "user", installPath: kit }],
          "off@market": [{ scope: "user", installPath: off }],
          "other@market": [{ scope: "project", projectPath: join(root, "elsewhere"), installPath: elsewhere }],
        },
      }),
    );
    write(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "kit@market": true, "off@market": false, "other@market": true } }));

    const found = findSkills(inner, home);
    const byName = Object.fromEntries(found.map((s) => [s.name, s]));
    expect(Object.keys(byName).sort()).toEqual(["kit:review", "morning", "nameless", "ops:deploy", "pptx", "release"]);
    expect(byName.pptx).toMatchObject({ source: "user", description: "Make and edit PowerPoint decks.", model_invocable: true });
    expect(byName.morning!.model_invocable).toBe(false);
    expect(byName.release!.source).toBe("project");
    expect(byName["ops:deploy"]!.source).toBe("command");
    expect(byName["kit:review"]).toMatchObject({ source: "plugin", plugin: "kit" });
    expect(byName.nameless!.description).toBe("The first paragraph describes it.");
  });

  it("is rebuilt only when a skill's file changes, and each change is kept in its history", () => {
    const first = refreshSkills(project, home, state(), "t1");
    expect(first.changed).toBe(true);
    expect(refreshSkills(project, home, state(), "t2").changed).toBe(false);
    skill(join(project, ".claude", "skills"), "release", "Cut a release, now with notes.");
    const third = refreshSkills(project, home, state(), "t3");
    expect(third.changed).toBe(true);
    skill(join(home, ".claude", "skills"), "fresh", "A new one.");
    const fourth = refreshSkills(project, home, state(), "t4");
    expect(fourth.added).toEqual(["fresh"]);
    const history = readFileSync(join(state(), "buckets", "skills-history.jsonl"), "utf8").trim().split("\n");
    expect(history).toHaveLength(3);
    expect(JSON.parse(history[2]!)).toMatchObject({ at: "t4", added: ["fresh"], removed: [] });
  });

  it("is refreshed before the owner's message is read", async () => {
    await handle({ hook_event_name: "UserPromptSubmit", session_id: "S", cwd: project, prompt: "hello" }, env);
    const bucket = JSON.parse(readFileSync(join(state(), "buckets", "skills.json"), "utf8"));
    expect(bucket.skills.map((s: { name: string }) => s.name).sort()).toEqual(["morning", "pptx", "release"]);
  });
});

describe("which skills may run, per repo", () => {
  it("allows every skill unless a layer says otherwise", () => {
    expect(skillAllowed(loadConfig(project, env), "pptx")).toBe(true);
  });

  it("takes 'all except these' and 'only these', the user layer's default changed by the repo's layer", () => {
    userLayer("settings.json", { skills: { mode: "all_except", list: ["pptx"] } });
    expect(skillAllowed(loadConfig(project, env), "pptx")).toBe(false);
    expect(skillAllowed(loadConfig(project, env), "release")).toBe(true);
    repoLayer("settings.json", { skills: { mode: "only", list: ["pptx", "kit:review"] } });
    const c = loadConfig(project, env);
    expect(skillAllowed(c, "pptx")).toBe(true);
    expect(skillAllowed(c, "kit:review")).toBe(true);
    expect(skillAllowed(c, "release")).toBe(false);
  });

  it("is checked by sieve check: the mode must be one of the two and the list names", () => {
    repoLayer("settings.json", { skills: { mode: "some", list: [3] } });
    const { problems } = checkConfig(project, env);
    expect(problems.join("\n")).toContain("settings.skills.mode");
    expect(problems.join("\n")).toContain("settings.skills.list");
  });

  it("switches one skill on or off for this repo, keeping the mode", () => {
    const c = loadConfig(project, env);
    expect(skillSwitch(c, "pptx", false)).toEqual({ mode: "all_except", list: ["pptx"] });
    repoLayer("settings.json", { skills: { mode: "only", list: ["pptx"] } });
    const only = loadConfig(project, env);
    expect(skillSwitch(only, "release", true)).toEqual({ mode: "only", list: ["pptx", "release"] });
    expect(skillSwitch(only, "pptx", false)).toEqual({ mode: "only", list: [] });
  });

  it("writes the switch into the repo's layer and leaves the file alone when the result fails the check", () => {
    repoLayer("settings.json", { readback: { judge: true } });
    expect(writeSkillSwitch(project, env, "pptx", false, checkConfig).problems).toEqual([]);
    const saved = JSON.parse(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8"));
    expect(saved).toEqual({ readback: { judge: true }, skills: { mode: "all_except", list: ["pptx"] } });
    expect(skillAllowed(loadConfig(project, env), "pptx")).toBe(false);
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ readback: { judge: "yes" } }));
    const refused = writeSkillSwitch(project, env, "pptx", true, checkConfig);
    expect(refused.problems.join("\n")).toContain("settings.readback.judge");
    expect(JSON.parse(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8"))).toEqual({ readback: { judge: "yes" } });
  });
});

const PreTool = (tool_name: string, tool_input: Record<string, unknown>, session = "S") =>
  handle({ hook_event_name: "PreToolUse", session_id: session, cwd: project, tool_name, tool_input }, env);
const PostTool = (tool_name: string, tool_input: Record<string, unknown>, session = "S") =>
  handle({ hook_event_name: "PostToolUse", session_id: session, cwd: project, tool_name, tool_input, tool_response: "ok" }, env);
const decision = (out: Record<string, unknown>) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision;
const reason = (out: Record<string, unknown>) => String((out.hookSpecificOutput as { permissionDecisionReason?: string }).permissionDecisionReason);
const events = () =>
  existsSync(join(state(), "skills.jsonl"))
    ? readFileSync(join(state(), "skills.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>)
    : [];

describe("a skill that isn't allowed is stopped before it runs", () => {
  beforeEach(() => repoLayer("settings.json", { skills: { mode: "all_except", list: ["pptx", "kit:review"] } }));

  it("stops the agent's Skill tool call, saying why and what to do, and records it", async () => {
    const out = await PreTool("Skill", { skill: "pptx", args: "make a deck" });
    expect(decision(out)).toBe("deny");
    expect(reason(out)).toContain("pptx");
    expect(reason(out)).toContain("not allowed in this repo");
    expect(decision(await PreTool("Skill", { skill: "kit:review" }))).toBe("deny");
    expect(events().filter((e) => e.event === "stopped").map((e) => [e.skill, e.by])).toEqual([
      ["pptx", "agent"],
      ["kit:review", "agent"],
    ]);
  });

  it("lets an allowed skill through and records its use after it ran", async () => {
    expect(await PreTool("Skill", { skill: "release" })).toEqual({});
    await PostTool("Skill", { skill: "release" });
    expect(events().filter((e) => e.event === "used").map((e) => e.skill)).toEqual(["release"]);
  });

  it("blocks the owner's typed /name for a skill that isn't allowed, before anything else reads the message", async () => {
    const out = await handle({ hook_event_name: "UserPromptSubmit", session_id: "S", cwd: project, prompt: "/pptx make a deck" }, env);
    expect(out.decision).toBe("block");
    expect(String(out.reason)).toContain("pptx");
    expect(out.hookSpecificOutput).toBeUndefined();
    expect(events().filter((e) => e.event === "stopped").map((e) => [e.skill, e.by])).toEqual([["pptx", "owner"]]);
  });

  it("blocks a typed /name the owner listed as off even when Sieve found no file for it (a skill synced to the account, say)", async () => {
    repoLayer("settings.json", { skills: { mode: "all_except", list: ["anthropic-skills:docx"] } });
    const out = await handle({ hook_event_name: "UserPromptSubmit", session_id: "S", cwd: project, prompt: "/anthropic-skills:docx write it up" }, env);
    expect(out.decision).toBe("block");
    expect(decision(await PreTool("Skill", { skill: "anthropic-skills:docx" }))).toBe("deny");
  });

  it("leaves Claude Code's own commands, allowed skills and ordinary messages alone", async () => {
    for (const prompt of ["/compact", "/release now", "please make a deck", "/ not a command", "path /pptx/x"]) {
      const out = await handle({ hook_event_name: "UserPromptSubmit", session_id: "S", cwd: project, prompt }, env);
      expect(out.decision).toBeUndefined();
    }
  });

  it("reads the skill a typed message names", () => {
    expect(skillOfPrompt("/pptx make a deck")).toEqual({ name: "pptx", args: "make a deck" });
    expect(skillOfPrompt("  /kit:review 12")).toEqual({ name: "kit:review", args: "12" });
    expect(skillOfPrompt("make a deck /pptx")).toBeNull();
    expect(skillOfPrompt("/")).toBeNull();
  });
});

/** A cliproxy that answers with the given text, recording what it was shown. */
const proxy =
  (answer: string): Post =>
  async (_url, _headers, body) => {
    const b = body as { messages: { content: string }[] };
    asked.push({ system: b.messages[0]!.content, user: b.messages[1]!.content });
    return { status: 200, body: { choices: [{ message: { content: answer } }] } };
  };

function judgeOn(settings: object = {}): void {
  repoLayer("settings.json", { readback: { judge: true }, ...settings });
  repoLayer("systems.json", {
    machines: { box: { hostname: "BOX" } },
    proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
    providers: { anthropic: { models: { a: {} } } },
    roles: { judge: { model: "a", effort: null } },
  });
}

const say = (prompt: string, post: Post, session = "S") => handle({ hook_event_name: "UserPromptSubmit", session_id: session, cwd: project, prompt }, env, post);
const context = (out: Record<string, unknown>) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";

describe("the judge names an allowed skill that fits, in its one call", () => {
  it("reads the decision and the skills from one answer, keeping only names it was offered", () => {
    expect(parseDecision("other\nskills: pptx")).toBe("other");
    expect(parseDecision("skills: none\nquestion")).toBe("question");
    expect(parseSkills("other\nskills: pptx, `release`, /made-up", ["pptx", "release"])).toEqual(["pptx", "release"]);
    expect(parseSkills("answer\nSkills: none", ["pptx"])).toEqual([]);
    expect(parseSkills("answer", ["pptx"])).toEqual([]);
    // Measured, 2026-11-21: Sonnet 5.5 sometimes puts both on one line.
    expect(parseDecision("other skills: pptx")).toBe("other");
    expect(parseSkills("other skills: pptx", ["pptx"])).toEqual(["pptx"]);
    expect(parseDecision("answer\nskills: question-helper")).toBe("answer");
  });

  it("offers the allowed skills Claude can use, and tells the agent to use the one the judge names", async () => {
    judgeOn({ skills: { mode: "all_except", list: ["release"] } });
    const out = await say("make me a deck of the Q3 numbers", proxy("other\nskills: pptx"));
    expect(asked).toHaveLength(1); // folded into the judge's call: no extra model call
    expect(asked[0]!.user).toContain("pptx: Make and edit PowerPoint decks.");
    expect(asked[0]!.user).not.toContain("release"); // not allowed here: never offered
    expect(asked[0]!.user).not.toContain("morning"); // Claude can't invoke it (disable-model-invocation)
    expect(asked[0]!.system).toContain("skills:");
    expect(context(out)).toContain("pptx");
    expect(context(out)).toContain("Skill tool");
    expect(events().filter((e) => e.event === "suggested").map((e) => e.skill)).toEqual(["pptx"]);
  });

  it("never suggests a skill that isn't allowed, even when the model names it", async () => {
    judgeOn({ skills: { mode: "all_except", list: ["release"] } });
    const out = await say("cut a release", proxy("other\nskills: release"));
    expect(context(out)).not.toContain("release");
    expect(events().filter((e) => e.event === "suggested")).toEqual([]);
  });

  it("leaves the judge's prompt as it was when suggestions are off, and asks no model when the judge is off", async () => {
    judgeOn({ skills: { suggest: false } });
    await say("make me a deck", proxy("other"));
    expect(asked[0]!.user).not.toContain("pptx");
    expect(asked[0]!.system).not.toContain("skills:");
    repoLayer("settings.json", { readback: { judge: false } });
    asked = [];
    const out = await say("make me a deck", proxy("other\nskills: pptx"));
    expect(asked).toEqual([]);
    expect(context(out)).not.toContain("pptx");
  });
});

describe("what happened, measured per skill", () => {
  const tick = () => new Promise((done) => setTimeout(done, 5));
  const stop = (session = "S") => handle({ hook_event_name: "Stop", session_id: session, cwd: project, last_assistant_message: "Done." }, env);

  it("counts suggested, used, ignored and stopped per skill, and problems in turns with and without a skill, as a link", async () => {
    judgeOn({ skills: { mode: "all_except", list: ["kit:review"] } });
    // Turn 1: pptx suggested and used.
    await say("make me a deck", proxy("other\nskills: pptx"));
    await PreTool("Skill", { skill: "pptx" });
    await PostTool("Skill", { skill: "pptx" });
    await stop();
    // Turns are told apart by when they started: a few milliseconds between them, as between real messages.
    await tick();
    // Turn 2: release suggested, not used (ignored); a disallowed skill tried and stopped.
    await say("ship it", proxy("other\nskills: release"));
    await PreTool("Skill", { skill: "kit:review" });
    await stop();
    await tick();
    // Turn 3: nothing suggested or used.
    await say("thanks", proxy("other"));
    await stop();

    const turns = events().filter((e) => e.event === "turn");
    expect(turns).toHaveLength(3);
    // Problems & Corrections: the owner correcting turn 1 (said at the start of turn 2) and a problem Sieve filed in turn 3.
    const at = (i: number) => String(turns[i]!.turn);
    const later = (t: string) => new Date(new Date(t).getTime() + 1).toISOString();
    write(
      join(state(), "buckets", "problems_corrections.json"),
      JSON.stringify({
        items: [
          { id: "p1", text: "no, the deck is wrong", status: "", source: { session: "S", role: "owner", at: later(at(1)) } },
          { id: "p2", text: "changed files under a hold", status: "", source: { session: "S", role: "sieve", at: later(at(2)) } },
        ],
      }),
    );

    const stats = skillStats(state());
    expect(stats.skills.pptx).toMatchObject({ suggested: 1, used: 1, ignored: 0, stopped: 0 });
    expect(stats.skills.release).toMatchObject({ suggested: 1, used: 0, ignored: 1, stopped: 0 });
    expect(stats.skills["kit:review"]).toMatchObject({ stopped: 1, used: 0 });
    expect(stats.turns).toMatchObject({ all: 3, with_skill: 1, problems_with_skill: 1, without_skill: 2, problems_without_skill: 1 });
    expect(stats.skills.pptx).toMatchObject({ turns_used: 1, problems_when_used: 1, problems_when_not: 1, turns_not: 2 });
    expect(stats.note).toMatch(/a link, not proof/i);
  });
});

describe("a rule can require an allowed skill for certain work", () => {
  let deck: { file_path: string; content: string };
  beforeEach(() => {
    deck = { file_path: join(project, "decks", "q3.pptx"), content: "x" };
  });

  it("is off unless the owner switches it on", async () => {
    expect(loadConfig(project, env).rules.rules.find((r) => r.id === "skill_for_pptx")?.enabled).toBe(false);
    expect(await PreTool("Write", deck)).toEqual({});
  });

  it("when on, stops work on a .pptx until the pptx skill has been used in the session, and warns on a shell command", async () => {
    repoLayer("rules.json", { rules: [{ id: "skill_for_pptx", enabled: true }] });
    const out = await PreTool("Write", deck);
    expect(decision(out)).toBe("deny");
    expect(reason(out)).toContain("skill_for_pptx");
    expect(reason(out)).toContain("pptx skill");
    const shell = await PreTool("Bash", { command: "python build_deck.py out/q3.pptx" });
    expect(decision(shell)).toBeUndefined();
    expect(String(shell.systemMessage)).toContain("skill_for_pptx");
    expect(await PreTool("Write", { file_path: "notes.md", content: "x" })).toEqual({});
    // A plugin's pptx skill counts as the pptx skill.
    await PostTool("Skill", { skill: "anthropic-skills:pptx" });
    expect(await PreTool("Write", deck)).toEqual({});
    // Another session hasn't used it.
    expect(decision(await PreTool("Write", deck, "OTHER"))).toBe("deny");
  });

  it("says so when the skill it requires isn't allowed in this repo", async () => {
    repoLayer("rules.json", { rules: [{ id: "skill_for_pptx", enabled: true }] });
    repoLayer("settings.json", { skills: { mode: "all_except", list: ["pptx"] } });
    expect(reason(await PreTool("Write", deck))).toContain("isn't allowed in this repo");
  });

  it("is checked by sieve check: a check names a pattern or paths, and requires_skill is a name", () => {
    repoLayer("rules.json", {
      rules: [{ id: "bad", what: "x", source: "t", moments: ["before_tool"], needs_user_rule: false, checks: [{ tools: ["Write"], action: "stop", requires_skill: 3 }] }],
    });
    const { problems } = checkConfig(project, env);
    expect(problems.join("\n")).toContain("rule bad: a check names neither a pattern nor paths");
    expect(problems.join("\n")).toContain("rule bad: requires_skill must be a skill's name");
  });
});

describe("sieve install switches off, in Claude Code's own settings, the skills this repo doesn't allow", () => {
  // skillOverrides "off" hides a skill and refuses it by name; plugin skills are not affected by it
  // (https://code.claude.com/docs/en/skills.md, "Override skill visibility from settings").
  const settings = () => JSON.parse(readFileSync(join(project, ".claude", "settings.json"), "utf8"));

  it("writes skillOverrides off for a skill that isn't allowed, keeps other settings, and reports plugin skills it can't switch off", () => {
    const kit = join(home, ".claude", "plugins", "cache", "market", "kit", "1.0.0");
    skill(join(kit, "skills"), "review", "Review a pull request.");
    write(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "kit@market": [{ scope: "user", installPath: kit }] } }));
    write(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "kit@market": true } }));
    write(join(project, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, skillOverrides: { release: "name-only" } }));
    repoLayer("settings.json", { skills: { mode: "all_except", list: ["pptx", "release", "kit:review"] } });
    const result = installSkillOverrides(project, loadConfig(project, env), home, state());
    expect(settings()).toEqual({ permissions: { allow: ["Bash(ls)"] }, skillOverrides: { release: "off", pptx: "off" } });
    expect(result.off.sort()).toEqual(["pptx", "release"]);
    expect(result.plugin).toEqual(["kit:review"]);
  });

  it("takes its own entries back out when the skill is allowed again, restoring what was there before", () => {
    write(join(project, ".claude", "settings.json"), JSON.stringify({ skillOverrides: { release: "name-only" } }));
    repoLayer("settings.json", { skills: { mode: "all_except", list: ["pptx", "release"] } });
    installSkillOverrides(project, loadConfig(project, env), home, state());
    repoLayer("settings.json", { skills: { mode: "all_except", list: [] } });
    const result = installSkillOverrides(project, loadConfig(project, env), home, state());
    expect(settings()).toEqual({ skillOverrides: { release: "name-only" } });
    expect(result.off).toEqual([]);
  });

  it("writes nothing when every skill is allowed", () => {
    const result = installSkillOverrides(project, loadConfig(project, env), home, state());
    expect(result.changed).toBe(false);
    expect(existsSync(join(project, ".claude", "settings.json"))).toBe(false);
  });
});

describe("skills are switched on by the core's hooks.json", () => {
  it("before the brief at UserPromptSubmit (a blocked message is read by nothing else), and after the judge for suggestions", () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    const prompt: string[] = hooks.parts.UserPromptSubmit;
    expect(prompt.indexOf("skills")).toBeLessThan(prompt.indexOf("brief"));
    expect(prompt.indexOf("skills")).toBeLessThan(prompt.indexOf("readback"));
    expect(prompt.indexOf("skill_suggest")).toBeGreaterThan(prompt.indexOf("readback"));
    expect(hooks.parts.PreToolUse).toContain("skills");
    expect(hooks.parts.PostToolUse).toContain("skills");
    expect(hooks.parts.Stop).toContain("skills");
  });
});
