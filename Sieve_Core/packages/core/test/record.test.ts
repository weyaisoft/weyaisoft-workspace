// The after-tool record (part 1 of the buckets and hook moments, owner 2026-11-20): what the agent actually did and
// what each call returned or how it failed, kept in the session's state folder as the raw source for the Actions and
// Results & Evidence buckets (docs/design/buckets.md, 6 and 7). Secrets never reach it.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";

let project: string;
let env: NodeJS.ProcessEnv;

const after = (input: object) => handle({ hook_event_name: "PostToolUse", session_id: "R", cwd: project, ...input }, env);
const failed = (input: object) => handle({ hook_event_name: "PostToolUseFailure", session_id: "R", cwd: project, ...input }, env);
const records = () =>
  readFileSync(join(project, ".sieve", "state", "R", "actions.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-record-"));
  env = { SIEVE_HOME: join(project, "sieve-home") };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the after-tool record", () => {
  it("records a call: the tool, what it was asked in brief, and what it returned, tied to the call", async () => {
    const out = await after({
      tool_name: "Bash",
      tool_use_id: "t1",
      tool_input: { command: "git status --short", description: "Show working tree status" },
      tool_response: { stdout: " M a.ts\n", stderr: "", interrupted: false },
    });
    expect(out).toEqual({});
    expect(records()[0]).toMatchObject({ id: "t1", tool: "Bash", ok: true, action: "Show working tree status", input: "git status --short", result: " M a.ts\n" });
    expect(typeof records()[0].at).toBe("string");
  });

  // Claude Code fires the same hooks for a sub-agent's calls, with agent_id and agent_type (hooks reference, "Hook
  // locations"); checked live 2026-11-21: they land in the main session's record, so the record says whose they are.
  it("says which sub-agent made a call, and nothing for the main agent's", async () => {
    await after({ tool_name: "Bash", tool_use_id: "s1", agent_id: "a01", agent_type: "general-purpose", tool_input: { command: "git status" }, tool_response: { stdout: "" } });
    await after({ tool_name: "Bash", tool_use_id: "m1", tool_input: { command: "git status" }, tool_response: { stdout: "" } });
    expect(records()[0]).toMatchObject({ id: "s1", agent: { id: "a01", type: "general-purpose" } });
    expect(records()[1]).not.toHaveProperty("agent");
  });

  it("records a failure with its error", async () => {
    await failed({ tool_name: "Bash", tool_use_id: "t2", tool_input: { command: "npm test" }, error: "Exit code 1\nTests failed: 3" });
    expect(records()[0]).toMatchObject({ id: "t2", tool: "Bash", ok: false, input: "npm test", error: "Exit code 1\nTests failed: 3" });
  });

  it("names the file for file tools and keeps no file contents", async () => {
    await after({ tool_name: "Edit", tool_use_id: "t3", tool_input: { file_path: "src/a.ts", old_string: "x".repeat(50), new_string: "y" }, tool_response: { filePath: "src/a.ts" } });
    await after({ tool_name: "Read", tool_use_id: "t4", tool_input: { file_path: "src/b.ts" }, tool_response: { file: { content: "secret-ish source" } } });
    const [edit, read] = records();
    expect(edit).toMatchObject({ tool: "Edit", input: "src/a.ts" });
    expect(read).toMatchObject({ tool: "Read", input: "src/b.ts" });
    expect(JSON.stringify(records())).not.toContain("secret-ish source");
    expect(JSON.stringify(records())).not.toContain("xxxxxxxx");
  });

  // No cap without proof it is needed (owner's rule, 2026-11-21): long output is kept whole.
  it("keeps long output and long commands whole", async () => {
    const stdout = `first line\n${"middle\n".repeat(2000)}last line: 12 passed`;
    const command = `echo ${"word ".repeat(1000)}`;
    await after({ tool_name: "Bash", tool_use_id: "t5", tool_input: { command, description: "step ".repeat(100) }, tool_response: { stdout, stderr: "" } });
    const line = records()[0];
    expect(line.result).toBe(stdout);
    expect(line.input).toBe(command);
    expect(line.action).toBe("step ".repeat(100));
  });

  it("never records anything that looks like a secret", async () => {
    const key = "cpa-0123456789abcdef0123456789abcdef";
    await after({ tool_name: "Bash", tool_use_id: "t6", tool_input: { command: `curl -H "x-api-key: ${key}" http://127.0.0.1:8317` }, tool_response: { stdout: `token=${key}`, stderr: "" } });
    const text = readFileSync(join(project, ".sieve", "state", "R", "actions.jsonl"), "utf8");
    expect(text).not.toContain(key);
    expect(text).toContain("<redacted>");
  });

  it("records nothing when switched off", async () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ record: { enabled: false } }));
    await after({ tool_name: "Bash", tool_use_id: "t7", tool_input: { command: "ls" }, tool_response: { stdout: "a" } });
    expect(existsSync(join(project, ".sieve", "state", "R", "actions.jsonl"))).toBe(false);
  });

  it("is switched on at the after-tool moment by the core's hooks.json", async () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    expect(hooks.parts.PostToolUse).toContain("record");
    expect(hooks.parts.PostToolUseFailure).toContain("record");
  });
});
