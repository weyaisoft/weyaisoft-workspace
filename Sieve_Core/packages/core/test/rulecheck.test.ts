// Rule checks before tools (part 7; owner, 2026-11-20): a core rule in rules.json may carry checks, each naming the
// tools it looks at, the pattern that breaks it, what is allowed anyway, and whether a match stops the call or warns.
// The first is no_secrets: a secret-looking value written into a file is stopped (.env files, where keys belong, and
// values marked as fake are allowed); one in a command is warned about, since full commit hashes look the same.
// The secrets below are put together at run time, so this file holds none.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig } from "../src/check.js";
import { loadConfig } from "../src/config.js";
import { handle } from "../src/hook.js";

const KEY = ["sk", "live", "9fQ2xLm4Rt8Vb1Nc7Kd3Wp6Z"].join("-");
const BEARER = `Authorization: ${["Bearer", "q8Lk2Vn5Tz9Rb3Xw"].join(" ")}`;

let project: string;
let env: NodeJS.ProcessEnv;

const tool = async (tool_name: string, tool_input: Record<string, unknown>) =>
  handle({ hook_event_name: "PreToolUse", session_id: "T", cwd: project, tool_name, tool_input }, env);
const decision = (out: Record<string, unknown>) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision;
const reason = (out: Record<string, unknown>) => String((out.hookSpecificOutput as { permissionDecisionReason?: string }).permissionDecisionReason);

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-rulecheck-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("no secrets written into files", () => {
  it("stops a Write whose content holds a secret, naming the rule and never the value", async () => {
    const out = await tool("Write", { file_path: join(project, "src", "client.ts"), content: `const key = "${KEY}";\n` });
    expect(decision(out)).toBe("deny");
    expect(reason(out)).toContain("no_secrets");
    expect(reason(out)).not.toContain(KEY);
    expect(JSON.stringify(out)).not.toContain(KEY);
  });

  it("stops an Edit, a MultiEdit and a NotebookEdit that would add one", async () => {
    expect(decision(await tool("Edit", { file_path: "a.ts", old_string: "x", new_string: `token: "${KEY}"` }))).toBe("deny");
    const edits = [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: BEARER }];
    expect(decision(await tool("MultiEdit", { file_path: "a.ts", edits }))).toBe("deny");
    expect(decision(await tool("NotebookEdit", { notebook_path: "n.ipynb", new_source: `key = '${KEY}'` }))).toBe("deny");
  });

  it("allows it in a .env file, where keys are kept, but not in .env.example", async () => {
    expect(await tool("Write", { file_path: join(project, ".env"), content: `API_KEY=${KEY}\n` })).toEqual({});
    expect(await tool("Write", { file_path: "deploy/.env.local", content: `API_KEY=${KEY}\n` })).toEqual({});
    expect(decision(await tool("Write", { file_path: ".env.example", content: `API_KEY=${KEY}\n` }))).toBe("deny");
  });

  it("allows values marked as fake, as test examples are", async () => {
    expect(await tool("Edit", { file_path: "t.ts", old_string: "x", new_string: '"sk-ant-api03-FAKEFAKEFAKEFAKE1234"' })).toEqual({});
  });

  it("lets ordinary writes through", async () => {
    expect(await tool("Write", { file_path: "a.ts", content: "const commit = 'see the log';\n" })).toEqual({});
    expect(await tool("Read", { file_path: KEY })).toEqual({});
  });
});

describe("secrets in commands", () => {
  it("warns about a command carrying one, without stopping it or repeating the value", async () => {
    const out = await tool("Bash", { command: `curl -H "${BEARER}" http://127.0.0.1:8317/v1/models` });
    expect(decision(out)).toBeUndefined();
    expect(out.systemMessage).toContain("no_secrets");
    expect(JSON.stringify(out)).not.toContain(BEARER);
  });

  // Found live, 2026-11-22: a warning went only into systemMessage, which Claude Code shows the user and not Claude
  // (hooks.md, "systemMessage: Warning message shown to the user"; "additionalContext ... into Claude's context
  // window", for PreToolUse "next to the tool result"), so no rule's warning ever reached the agent.
  it("gives the warning to the agent too, next to the tool's result", async () => {
    const out = await tool("Bash", { command: `curl -H "${BEARER}" http://127.0.0.1:8317/v1/models` });
    const spec = out.hookSpecificOutput as { hookEventName?: string; additionalContext?: string };
    expect(spec.hookEventName).toBe("PreToolUse");
    expect(spec.additionalContext).toContain("no_secrets");
    expect(spec.additionalContext).not.toContain(BEARER);
  });

  it("says nothing about ordinary commands", async () => {
    expect(await tool("Bash", { command: "git status" })).toEqual({});
  });
});

// Owner, 2026-11-21: files edited through shell commands came out corrupted. The tool halves backslashes on the way
// to the shell (checked: 'two\\slashes' arrived as two\slashes), so "\n" in code became a real line break. Files are
// edited with the Edit and Write tools; a script file written with Write may still be run.
describe("no file edits through shell commands", () => {
  const stopped = [
    ["Bash", "sed -i 's/a/b/' src/x.ts"],
    ["Bash", "perl -pi -e 's/a/b/' x.ts"],
    ["Bash", "python - <<'EOF'\nopen('x.ts','w').write(s)\nEOF"],
    ["Bash", "node -e \"require('fs').writeFileSync('a.json', x)\""],
    ["Bash", "echo '{}' > config/hooks.json"],
    ["Bash", "cat a.md >> docs/notes.md"],
    ["PowerShell", "(Get-Content a.ts) -replace 'x','y' | Set-Content a.ts"],
    ["PowerShell", "'x' | Out-File notes.md"],
  ];
  for (const [name, command] of stopped) {
    it(`stops ${name}: ${command.split("\n")[0]}`, async () => {
      const out = await tool(name!, { command });
      expect(decision(out)).toBe("deny");
      expect(reason(out)).toContain("edit_with_tools");
    });
  }
  const allowed = [
    "git status",
    // a scoped run: a bare `npm test` is stopped by scoped_tests since 2026-11-25, not by this rule
    "npx vitest run test/a.test.ts 2>&1 | tail -5",
    "node scratch/add-checks.cjs",
    "sed -n 1,20p src/x.ts",
    "node -e \"console.log(require('fs').readFileSync('a.json','utf8'))\"",
    "node x.mjs > /tmp/claude/scratchpad/out.txt",
    "npm run build > /dev/null",
    "node -e \"[1].map(a => a.json)\"",
  ];
  for (const command of allowed) {
    it(`allows: ${command}`, async () => expect(await tool("Bash", { command })).toEqual({}));
  }
});

describe("rule checks are configured in rules.json", () => {
  it("are switched on before tools by the core's hooks.json, after the read-back (and before the change snapshot)", () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    // SemAtlas's context (atlas) sits between them since 2026-11-21; it never stops a call. The skills gate (a Skill
    // call for a skill the repo doesn't allow; 2026-11-21) comes after the rule checks, and the records rules (a commit
    // with no reason, a merge whose records aren't clean; 2026-11-23) right after them. Compaction repair (2026-11-23)
    // comes after every part that may stop the call, just before the change snapshot.
    expect(hooks.parts.PreToolUse).toEqual(["readback", "rulecheck", "records", "skills", "atlas", "repair", "changes"]);
  });

  it("are checked by sieve check: patterns must exist and the action must be stop or warn", () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    const rules = {
      rules: [{ id: "bad", what: "x", source: "test", moments: ["before_tool"], needs_user_rule: false, checks: [{ tools: ["Write"], pattern: "no.such", action: "explode" }] }],
    };
    writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify(rules));
    const { problems } = checkConfig(project, env);
    expect(problems.join("\n")).toContain('rule bad: a check names a pattern "no.such"');
    expect(problems.join("\n")).toContain('rule bad: a check\'s action is "explode"');
  });

  it("a repo can add its own rule with a check", async () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    const rules = {
      rules: [{ id: "no_force_push", what: "No force-push.", source: "test", moments: ["before_tool"], needs_user_rule: false, checks: [{ tools: ["Bash"], pattern: "repo.force_push", action: "stop" }] }],
      patterns: { "repo.force_push": { what: "A force-push.", regex: "\\bgit\\s+push\\b.*\\s(?:-f|--force)\\b", flags: "", must_match: ["git push -f origin x"], must_not_match: ["git push origin x"] } },
    };
    writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify(rules));
    const out = await tool("Bash", { command: "git push --force origin main" });
    expect(decision(out)).toBe("deny");
    expect(reason(out)).toContain("No force-push.");
    expect(await tool("Bash", { command: "git push origin main" })).toEqual({});
    // Core rules apply by default (owner, 2026-11-21): a repo's own rule list adds to them, never drops them.
    expect(decision(await tool("Write", { file_path: "src/k.ts", content: `const k = "${KEY}";` }))).toBe("deny");
    expect(decision(await tool("Bash", { command: "sed -i 's/a/b/' x.ts" }))).toBe("deny");
  });

  it("a repo switches a core rule off only by saying so, by its id, and sieve check says it is off", async () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "edit_with_tools", enabled: false }] }));
    expect(await tool("Bash", { command: "sed -i 's/a/b/' x.ts" })).toEqual({});
    expect(decision(await tool("Write", { file_path: "src/k.ts", content: `const k = "${KEY}";` }))).toBe("deny");
    const { problems, warnings } = checkConfig(project, env);
    expect(problems).toEqual([]);
    expect(warnings.join("\n")).toContain("rule edit_with_tools is switched off (repo)");
  });

  it("a repo changes a core rule's fields by its id, keeping the rest", async () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "no_secrets", source: "repo note" }] }));
    const rules = loadConfig(project, env).rules.rules;
    expect(rules.map((r) => r.id)).toEqual([
      "readback",
      "no_secrets",
      "edit_with_tools",
      "change_memory",
      "reason_per_commit",
      "merge_when_clean",
      "done_means_checked",
      "no_stop_on_promise",
      // content_readback and no_false_attribution (#535, #536) came in without this list; readback_same_reply is #553.
      "readback_same_reply",
      "content_readback",
      "no_false_attribution",
      "scoped_tests",
      "known_faults",
      "skill_for_pptx",
      "docs_current",
      "decisions_hold",
      "commitments_gate",
    ]);
    expect(rules[1]).toMatchObject({ id: "no_secrets", source: "repo note" });
    // a file, a command, a command that prints a secret, and a reply (2026-11-24)
    expect(rules[1]!.checks).toHaveLength(4);
  });
});
