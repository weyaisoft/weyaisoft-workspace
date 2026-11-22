// Skills mechanisms for any skill in any repo (owner, 2026-11-22): a rule's check can name the work a skill covers
// (the files changed), the moment it applies (commit, pull request, publish), what satisfies it (other files changed,
// or the skill used in the session), and a reminder at the end of a turn. The documents check (docs_current, with
// the keep-docs-current skill) is the first to use them: on in every repo, as a warning; other skill checks stay off.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig } from "../src/check.js";
import { loadConfig } from "../src/config.js";
import { handle } from "../src/hook.js";
import { installCoreSkills, SKILL_MARK } from "../src/install.js";
import { branchChanges, commandDir } from "../src/parts/rulecheck.js";
import { onStop } from "../src/parts/stopcheck.js";

let project: string;
let env: NodeJS.ProcessEnv;

const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
const write = (path: string, text: string) => {
  mkdirSync(resolve(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const folder = () => join(project, ".sieve", "state", "T");
const usedSkill = (name: string) => {
  mkdirSync(folder(), { recursive: true });
  writeFileSync(join(folder(), "skills.json"), JSON.stringify({ turn: null, suggested: [], used: [], stopped: [], session_used: [name] }));
};
const command = async (cmd: string, cwd = project) =>
  JSON.stringify(await handle({ hook_event_name: "PreToolUse", session_id: "T", cwd, tool_name: "Bash", tool_input: { command: cmd } }, env));
const repoRules = (rules: object) => write(".sieve/config/rules.json", JSON.stringify(rules));

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-skillchecks-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), PATH: process.env.PATH };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  write("src/a.ts", "export const a = 1;\n");
  write("README.md", "# A\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  // The default branch as the remote has it: the work being committed is what differs from it.
  git("update-ref", "refs/remotes/origin/main", "HEAD");
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the folder a command runs in", () => {
  it("follows a cd, Set-Location, pushd or git -C before the command, from the session's folder", () => {
    const cwd = resolve("/work/main");
    expect(commandDir('cd "D:/x/wt" && git commit -m a', cwd)).toBe(resolve("D:/x/wt"));
    expect(commandDir("cd sub && git commit -m a", cwd)).toBe(resolve(cwd, "sub"));
    expect(commandDir("Set-Location C:\\a\\b; gh pr create --fill", cwd)).toBe(resolve("C:\\a\\b"));
    expect(commandDir("git -C '/repo/x' commit -m a", cwd)).toBe(resolve("/repo/x"));
    expect(commandDir("cd a && cd ../b && git commit", cwd)).toBe(resolve(cwd, "b"));
    expect(commandDir("git commit -m a", cwd)).toBe(cwd);
  });

  it("reads Git Bash's /d/... paths as drive paths on Windows", () => {
    const dir = commandDir("cd /d/Projects/x && git commit", resolve("/w"));
    expect(dir).toBe(process.platform === "win32" ? resolve("D:/Projects/x") : resolve("/d/Projects/x"));
  });
});

describe("the work being committed", () => {
  it("is every file that differs from the default branch: committed, changed and new", () => {
    write("src/a.ts", "export const a = 2;\n");
    write("src/new.ts", "export {};\n");
    git("checkout", "-q", "-b", "feature");
    write("lib/b.py", "x = 1\n");
    git("add", "lib/b.py");
    git("commit", "-q", "-m", "b");
    expect(branchChanges(project)?.sort()).toEqual(["lib/b.py", "src/a.ts", "src/new.ts"]);
  });

  it("is unknown outside a git repo", () => {
    const plain = mkdtempSync(join(tmpdir(), "sieve-nogit-"));
    try {
      expect(branchChanges(plain)).toBeNull();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});

describe("the documents check (docs_current), on in every repo as a warning", () => {
  it("warns at a commit with code changes and no document changes, naming the skill and the files", async () => {
    write("src/a.ts", "export const a = 2;\n");
    const out = await command("git commit -am change");
    expect(out).toContain("docs_current");
    expect(out).toContain("keep-docs-current");
    expect(out).toContain("src/a.ts");
    expect(out).not.toContain('"deny"');
  });

  it("warns the same at a pull request, and for a command run in another folder", async () => {
    const other = mkdtempSync(join(tmpdir(), "sieve-elsewhere-"));
    try {
      write("src/a.ts", "export const a = 2;\n");
      expect(await command("gh pr create --fill")).toContain("docs_current");
      expect(await command(`cd "${project.replace(/\\/g, "/")}" && git commit -am x`, other)).toContain("docs_current");
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it("is quiet when a document changed too, when the skill was used, and for changes to tests or documents only", async () => {
    write("src/a.ts", "export const a = 2;\n");
    write("README.md", "# A, updated\n");
    expect(await command("git commit -am change")).not.toContain("docs_current");
    git("checkout", "-q", "--", "README.md");
    usedSkill("keep-docs-current");
    expect(await command("git commit -am change")).not.toContain("docs_current");
  });

  it("is quiet for changes to tests or documents only, and for other commands", async () => {
    write("test/a.test.ts", "it('x', () => {});\n");
    write("docs/guide.md", "# Guide\n");
    expect(await command("git commit -am tests")).not.toContain("docs_current");
    write("src/a.ts", "export const a = 2;\n");
    for (const cmd of ["git status", "git log --oneline", "gh pr view 3", "git commit-tree abc", "echo commit"]) {
      expect(await command(cmd), cmd).not.toContain("docs_current");
    }
  });

  it("warns before publishing until the skill has been used, whatever changed", async () => {
    expect(await command("npm publish --access public")).toContain("docs_current");
    usedSkill("keep-docs-current");
    expect(await command("npm publish --access public")).not.toContain("docs_current");
  });

  it("is switched off by a repo's layer, like any core rule", async () => {
    repoRules({ rules: [{ id: "docs_current", enabled: false }] });
    write("src/a.ts", "export const a = 2;\n");
    expect(await command("git commit -am change")).not.toContain("docs_current");
  });

  it("reminds at the end of a turn that changed code and no document, once", () => {
    const config = loadConfig(project, env);
    mkdirSync(folder(), { recursive: true });
    const action = (file: string, at: string) => JSON.stringify({ at, tool: "Edit", ok: true, input: join(project, file) });
    writeFileSync(join(folder(), "actions.jsonl"), `${action("src/a.ts", "2026-11-22T10:00:00.000Z")}\n`);
    const root = join(project, ".sieve", "state");
    const said = onStop(config, project, root, folder(), "T", "Done.", "2026-11-22T10:01:00.000Z");
    expect(said).toContain("docs_current");
    expect(said).toContain("src/a.ts");
    expect(onStop(config, project, root, folder(), "T", "Done.", "2026-11-22T10:02:00.000Z")).not.toContain("docs_current");
  });

  it("doesn't remind when a document changed in the turn, or the skill was used", () => {
    const config = loadConfig(project, env);
    const root = join(project, ".sieve", "state");
    mkdirSync(folder(), { recursive: true });
    const action = (file: string) => JSON.stringify({ at: "2026-11-22T10:00:00.000Z", tool: "Write", ok: true, input: join(project, file) });
    writeFileSync(join(folder(), "actions.jsonl"), `${action("src/a.ts")}\n${action("docs/design.md")}\n`);
    expect(onStop(config, project, root, folder(), "T", "Done.", "2026-11-22T10:01:00.000Z")).not.toContain("docs_current");
    writeFileSync(join(folder(), "actions.jsonl"), `${action("src/a.ts")}\n${action("docs/design.md")}\n${action("src/b.ts")}\n`);
    usedSkill("keep-docs-current");
    expect(onStop(config, project, root, folder(), "T", "Done.", "2026-11-22T10:02:00.000Z")).not.toContain("docs_current");
  });
});

describe("other skill checks start off", () => {
  it("leaves the pptx check off in a new repo, and the documents check on", () => {
    const rules = loadConfig(project, env).rules.rules;
    expect(rules.find((r) => r.id === "skill_for_pptx")?.enabled).toBe(false);
    expect(rules.find((r) => r.id === "docs_current")?.enabled).not.toBe(false);
  });

  it("checks a rule's new check fields: the patterns they name, and a reminder only with changed files to look at", () => {
    repoRules({
      rules: [
        {
          id: "mine",
          what: "x",
          source: "test",
          moments: ["before_tool"],
          needs_user_rule: false,
          checks: [
            { tools: ["Bash"], pattern: "skills.commit_or_pr", changed: "nope", action: "warn" },
            { tools: ["Bash"], pattern: "skills.commit_or_pr", at_stop: true, action: "warn" },
          ],
        },
      ],
    });
    const problems = checkConfig(project, env).problems.join("\n");
    expect(problems).toContain('names a pattern "nope"');
    expect(problems).toContain("at_stop");
  });
});

describe("skills Sieve ships", () => {
  const file = () => join(project, ".claude", "skills", "keep-docs-current", "SKILL.md");

  it("installs keep-docs-current into the repo's .claude/skills, and leaves it once it is there", () => {
    const first = installCoreSkills(project, loadConfig(project, env));
    expect(first.written).toEqual(["keep-docs-current"]);
    const text = readFileSync(file(), "utf8");
    expect(text).toContain("name: keep-docs-current");
    expect(text).toContain(SKILL_MARK);
    expect(installCoreSkills(project, loadConfig(project, env)).written).toEqual([]);
  });

  it("never overwrites a copy the owner has made their own (the mark removed)", () => {
    mkdirSync(join(project, ".claude", "skills", "keep-docs-current"), { recursive: true });
    writeFileSync(file(), "---\nname: keep-docs-current\ndescription: mine\n---\nMine.\n");
    expect(installCoreSkills(project, loadConfig(project, env)).written).toEqual([]);
    expect(readFileSync(file(), "utf8")).toContain("Mine.");
  });

  it("doesn't install a skill the repo doesn't allow", () => {
    write(".sieve/config/settings.json", JSON.stringify({ skills: { list: ["keep-docs-current"] } }));
    expect(installCoreSkills(project, loadConfig(project, env)).written).toEqual([]);
    expect(existsSync(file())).toBe(false);
  });
});
