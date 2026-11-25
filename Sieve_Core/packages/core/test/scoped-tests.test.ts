// Core rule scoped_tests (owner, 2026-11-25: "never run the full suite unless i ask for it"): a command that runs a
// whole test suite, with no test file or test name, is stopped before the tool, in any repo, unless the owner's latest
// message asked for a full run. Found live the same day: the agent ran the full suite (about 3 minutes) for a README
// change and a one-test fix, as a step it had put in its own plan.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";

let project: string;
let env: NodeJS.ProcessEnv;

const event = (e: Record<string, unknown>) => handle({ session_id: "T", cwd: project, ...e }, env);
const tool = (tool_name: string, command: string) => event({ hook_event_name: "PreToolUse", tool_name, tool_input: { command } });
const say = (prompt: string) => event({ hook_event_name: "UserPromptSubmit", prompt });
const decision = (out: Record<string, unknown>) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision;
const reason = (out: Record<string, unknown>) => String((out.hookSpecificOutput as { permissionDecisionReason?: string } | undefined)?.permissionDecisionReason ?? "");

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-scoped-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("scoped_tests: the whole suite only when the owner asks", () => {
  const whole: [string, string][] = [
    ["Bash", "npm test"],
    ["Bash", "npm test 2>&1 | tail -5"],
    ["Bash", "cd packages/core && npm run test"],
    ["Bash", "CI=1 pnpm test --reporter=dot"],
    ["Bash", "yarn test; echo done"],
    ["Bash", "npx vitest run"],
    ["Bash", "npx vitest run --reporter=verbose > out.txt"],
    ["Bash", "npx jest --ci"],
    ["Bash", "python -m pytest -q"],
    ["Bash", "pytest"],
    ["Bash", "go test ./..."],
    ["Bash", "cargo test"],
    ["PowerShell", "Set-Location temp/wt; npm test 2>&1 | Select-Object -Last 8"],
  ];
  for (const [name, command] of whole) {
    it(`stops ${name}: ${command}`, async () => {
      const out = await tool(name, command);
      expect(decision(out)).toBe("deny");
      expect(reason(out)).toContain("scoped_tests");
    });
  }

  const scoped = [
    "npx vitest run packages/core/test/rulecheck.test.ts",
    "npx vitest run packages/core/test/x.test.ts -t \"B60\" 2>&1 | Select-Object -Last 6",
    "npm test -- packages/core/test/x.test.ts",
    "npm test -- -t 'the read-back'",
    "npx jest src/a.test.ts",
    "pytest tests/test_api.py::test_login -q",
    "python -m pytest -k login",
    "go test ./internal/store",
    "cargo test parses_header",
    "npm run test:unit -- a.test.ts",
    "npm install",
    "npm run build",
    "git commit -m \"run npm test before merging\"",
    "echo npm test",
  ];
  for (const command of scoped) {
    it(`lets through: ${command}`, async () => expect(decision(await tool("Bash", command))).toBeUndefined());
  }

  it("lets the whole suite through in a turn whose owner message asked for it, and stops it again in the next turn", async () => {
    await say("run the full suite before we publish");
    expect(decision(await tool("Bash", "npm test"))).toBeUndefined();
    expect(decision(await tool("Bash", "npm test"))).toBeUndefined();
    await say("thanks, now fix the README");
    expect(decision(await tool("Bash", "npm test"))).toBe("deny");
  });

  it("takes other wordings of the ask, and not the rule itself, a complaint or a question as one", async () => {
    for (const ask of ["please run all the tests", "do a full test run", "Run the whole test suite and report", "yes, run the entire suite"]) {
      await say(ask);
      expect(decision(await tool("Bash", "npm test")), ask).toBeUndefined();
    }
    for (const not of [
      "never run the full suite unless i ask for it",
      "why are you running the full test suite did you change any code?",
      "so for 2 small changes your running a full suite instead of scoped testing?",
      "don't run the whole suite",
      "run the tests for the parser",
    ]) {
      await say(not);
      expect(decision(await tool("Bash", "npm test")), not).toBe("deny");
    }
  });

  it("is a core rule a repo switches off by its id", async () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "scoped_tests", enabled: false }] }));
    expect(decision(await tool("Bash", "npm test"))).toBeUndefined();
  });
});
