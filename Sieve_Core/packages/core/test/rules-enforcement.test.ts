// Rules with no enforcement and secret gaps (2026-11-24; the reference's S11, S12, S13, S25, S35, S139, L97), on other
// wordings and cases than the fault tests: secrets printed by a command or in a reply, commit hashes and token
// variables that aren't secrets, each rule file line's kind, when it applies and what enforces it, and the events no
// part ran at. Secret-shaped test values (and the word Bearer before a value) are put together at run time, so this
// file itself holds none.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig, unhandledEvents } from "../src/check.js";
import { loadConfig } from "../src/config.js";
import { handle } from "../src/hook.js";
import type { Post } from "../src/models.js";
import * as rulecheck from "../src/parts/rulecheck.js";
import { commandMatch, maskQuoted } from "../src/parts/rulecheck.js";
import { classify, parseRules, refreshRules } from "../src/rules.js";

const TOKEN = ["ghp", "Zx8Kq2Lm4Nv6Bc1Dr3Tf5Gh7Jk9Wp0Ys2Ua"].join("_");
const KEY = ["sk", "ant", "api03", "Qw7Er9Ty2Ui4Op6As8Df1Gh3Jk5L"].join("-");
const HASH = ["4c2a9f7e1b3d5f60", "8a9b0c1d2e3f4a5b", "6c7d8e9f"].join("");
const bearer = (value: string) => ["Bearer", value].join(" ");
const noModel: Post = async () => ({ status: 500, body: null });

let dir: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sieve-enforce-"));
  env = { SIEVE_HOME: join(dir, "sievehome"), HOME: join(dir, "home"), USERPROFILE: join(dir, "home"), PATH: process.env.PATH };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const check = (tool: string, input: Record<string, unknown>) => rulecheck.onTool(loadConfig(dir, env), tool, input);
const layer = (name: string, value: object) => {
  mkdirSync(join(dir, ".sieve", "config"), { recursive: true });
  writeFileSync(join(dir, ".sieve", "config", name), JSON.stringify(value));
};

describe("a command that prints a secret (no_secrets)", () => {
  it("is stopped however it prints it: a variable, the environment, a .env or the codex config, in Bash and PowerShell", () => {
    for (const command of [
      'echo "using $NPM_TOKEN"',
      "printf '%s' \"$ANTHROPIC_API_KEY\" | head -c 6",
      "printenv GITHUB_TOKEN",
      "cd app && env",
      "tail -n 3 config/.env.production",
      "cat $HOME/.codex/config.toml",
    ]) {
      expect(check("Bash", { command }).stop, command).toMatch(/no_secrets/);
    }
    for (const command of ["Write-Host $env:OPENAI_API_KEY", "Get-Content .env", "gc $env:USERPROFILE\\.codex\\config.toml", "$env:GITHUB_TOKEN"]) {
      expect(check("PowerShell", { command }).stop, command).toMatch(/no_secrets/);
    }
  });

  it("lets through checking a key is there, passing it on, and reading files that hold none", () => {
    for (const command of [
      '[ -n "$GITHUB_TOKEN" ] && echo set',
      "echo ${#NPM_TOKEN} characters",
      "printenv GITHUB_TOKEN | gh auth login --with-token",
      "grep -c '^OPENAI_API_KEY=' .env",
      "cat .env.example",
      "cat README.md",
      'git commit -m "docs: never echo $GITHUB_TOKEN or cat .env"',
      "env CI=1 npm test",
    ]) {
      expect(check("Bash", { command }).stop, command).toBeNull();
    }
  });

  it("never repeats what matched in its reason", () => {
    const r = check("Bash", { command: `echo $GITHUB_TOKEN; echo ${TOKEN}` });
    expect(r.stop).toBeTruthy();
    expect(`${r.stop}${r.warn}`).not.toContain(TOKEN);
  });
});

describe("what isn't a secret (S13, S25)", () => {
  it("doesn't warn of a full commit hash in any git command, nor of a token's variable in a header", () => {
    for (const command of [
      `git revert ${HASH}`,
      `git log ${HASH}..HEAD --oneline`,
      `gh api repos/o/r/commits/${HASH}`,
      `curl -H "Authorization: ${bearer("${GH_TOKEN}")}" https://api.github.com`,
      `wget --header='Authorization: ${bearer("$API_TOKEN")}' https://x.test/a`,
    ]) {
      const r = check("Bash", { command });
      expect(r.warn, command).toBeNull();
      expect(r.stop, command).toBeNull();
    }
  });

  it("still warns of a real token or key written into a command, and stops one written into a file", () => {
    expect(check("Bash", { command: `curl -H "Authorization: ${bearer(KEY)}" https://api.example.test` }).warn).toMatch(/no_secrets/);
    expect(check("Bash", { command: `export GITHUB_TOKEN=${TOKEN}` }).warn).toMatch(/no_secrets/);
    expect(check("Write", { file_path: join(dir, "a.ts"), content: `const auth = "${KEY}";` }).stop).toMatch(/no_secrets/);
    // a hex key given as a key is still a key
    expect(check("Write", { file_path: join(dir, "b.json"), content: `{ "api_key": "${HASH}" }` }).stop).toMatch(/no_secrets/);
  });
});

describe("a secret in a reply (S11)", () => {
  const stopInput = (reply: string, event = "Stop") => ({ hook_event_name: event, session_id: "S", cwd: dir, transcript_path: join(dir, "t.jsonl"), last_assistant_message: reply });

  it("is reported at the end of the turn, without repeating it, for the agent's reply and a sub-agent's", async () => {
    const out = await handle(stopInput(`The key is ${KEY}, keep it safe.`) as never, env, noModel);
    expect(String(out.systemMessage)).toMatch(/agent's last reply may break a rule[\s\S]*no_secrets/);
    expect(JSON.stringify(out)).not.toContain(KEY);
    const sub = await handle(stopInput(`Found it: ${TOKEN}`, "SubagentStop") as never, env, noModel);
    expect(String(sub.systemMessage)).toMatch(/sub-agent's reply may break a rule[\s\S]*no_secrets/);
    expect(JSON.stringify(sub)).not.toContain(TOKEN);
  });

  it("says nothing of a reply with a commit hash, a variable's name or a fake key", async () => {
    for (const reply of [`Merged as ${HASH}.`, `Set GITHUB_TOKEN in .env and pass it as ${bearer("$GITHUB_TOKEN")}.`, "Use sk-ant-api03-FAKEFAKEFAKEFAKE1234 in the tests."]) {
      const out = await handle(stopInput(reply) as never, env, noModel);
      expect(String(out.systemMessage ?? ""), reply).not.toMatch(/may break a rule/);
    }
  });
});

describe("the permission dialog (S139)", () => {
  it("denies the permission for a call a core rule stops, with the reason, and leaves any other call to the owner", async () => {
    const ask = (command: string) => handle({ hook_event_name: "PermissionRequest", session_id: "S", cwd: dir, tool_name: "Bash", tool_input: { command } } as never, env, noModel);
    const denied = await ask("sed -i 's/a/b/' src/x.ts");
    expect(denied).toMatchObject({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny" } } });
    expect(JSON.stringify(denied)).toMatch(/edit_with_tools/);
    expect(await ask("cat .env")).toMatchObject({ hookSpecificOutput: { decision: { behavior: "deny" } } });
    // a scoped run (a bare `npm test` is stopped by scoped_tests since 2026-11-25)
    expect(JSON.stringify(await ask("npx vitest run test/a.test.ts"))).not.toContain("deny");
  });

  it("every event a hook moment names has a part, and one a layer empties is listed as unhandled", () => {
    expect(unhandledEvents(loadConfig(dir, env))).toEqual([]);
    layer("hooks.json", { parts: { PermissionRequest: [] } });
    expect(unhandledEvents(loadConfig(dir, env))).toEqual(["PermissionRequest"]);
    expect(checkConfig(dir, env).unhandled).toEqual(["PermissionRequest"]);
  });
});

describe("each rule file line's kind and when it applies (S12)", () => {
  it("reads pointers and facts as never applying, and rules with their condition", () => {
    const lines = [
      "- Details in docs/design/buckets.md.",
      "- For the release steps, see docs/release.md.",
      "- The designs are in `docs/design/`.",
      "- Run the tests before a commit.",
      "- On Windows, use C:\\Windows\\System32\\tar.exe.",
      "- Every child process starts hidden.",
      "- Short, plain replies.",
    ].join("\n");
    const got = parseRules(lines, "CLAUDE.md").map((r) => [r.kind, r.applies]);
    expect(got).toEqual([
      ["pointer", "never"],
      ["pointer", "never"],
      ["fact", "never"],
      ["rule", "before a commit"],
      ["rule", "On Windows"],
      ["rule", "always"],
      ["rule", "always"],
    ]);
  });

  it("reads a line in a rules section as a rule however it is worded, and a table row as a fact unless it binds", () => {
    expect(classify("Tests run fail-fast.", "Project > Hard rules", false).kind).toBe("rule");
    expect(classify("Sieve keeps the right things in an agent's context.", "Project", false).kind).toBe("fact");
    expect(classify("Moment: On stop; Job: Check completion", "Sieve Core", true).kind).toBe("fact");
    expect(classify("Rule: Never print a key", "Hard rules", true).kind).toBe("rule");
  });
});

describe("what enforces each rule (S35)", () => {
  it("names the core rule or switched-on extension rule that enforces it, and nothing for the rest", () => {
    const proj = join(dir, "p");
    mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
    writeFileSync(join(proj, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } } }));
    writeFileSync(
      join(proj, "CLAUDE.md"),
      "## Hard rules\n\n- No secrets in code, commits or logs.\n- No force-push, no history rewrite.\n- Edit files with the Edit and Write tools, never shell commands.\n- At most three sub-agents or delegates at once; long runs are the delegate's own tracked task, never detached.\n- Every child process starts hidden.\n",
    );
    const { rules } = refreshRules(proj, join(dir, "home"), join(dir, "state"), "2026-11-24T10:00:00.000Z", loadConfig(proj, env));
    expect(rules.map((r) => r.enforced)).toEqual([
      ["no_secrets"],
      ["guards_force_push", "guards_history_rewrite"],
      ["edit_with_tools"],
      ["guards_delegates", "guards_detached", "guards_foreground"],
      [],
    ]);
    expect(rules[0]!.moments).toEqual(["before_tool", "on_stop"]);
    expect(rules[4]!.moments).toBeNull();
  });

  it("follows the config, not only the rule files: an extension switched off no longer enforces its rules", () => {
    const proj = join(dir, "p");
    mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
    writeFileSync(join(proj, "CLAUDE.md"), "- No force-push.\n");
    const state = join(dir, "state");
    writeFileSync(join(proj, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } } }));
    expect(refreshRules(proj, join(dir, "home"), state, "t1", loadConfig(proj, env)).rules[0]!.enforced).toEqual(["guards_force_push"]);
    writeFileSync(join(proj, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: false } } }));
    const again = refreshRules(proj, join(dir, "home"), state, "t2", loadConfig(proj, env));
    expect(again.changed).toBe(false);
    expect(again.rules[0]!.enforced).toEqual([]);
  });
});

describe("quoted text across lines (found live, 2026-11-24)", () => {
  it("blanks a double- or single-quoted string spanning lines, so a check doesn't read inside it", () => {
    const command = "node -e \"\nconst cmd = 'git commit -m x';\nconsole.log(cmd);\n\"";
    expect(commandMatch(command, /\bgit\s+commit\b/, dir)).toBeNull();
    expect(commandMatch("python -c '\nimport os\nos.system(\"gh pr merge 3\")\n'", /\bgh\s+pr\s+merge\b/, dir)).toBeNull();
    // the masked text keeps its lines, and a command after the string is still read
    expect(maskQuoted('node -e "a\nb"\ngit commit -m done').split("\n")).toHaveLength(3);
    expect(commandMatch('node -e "a\nb"\ngit commit -m done', /\bgit\s+commit\b/, dir)).not.toBeNull();
  });
});
