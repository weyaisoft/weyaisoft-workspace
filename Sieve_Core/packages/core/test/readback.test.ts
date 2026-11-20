// The approval read-back (docs/design/approval-readback.md), through the hook entry point as Claude Code calls it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import { loadConfig } from "../src/config.js";
import { readOnly } from "../src/parts/readback.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;

const QUESTIONS = "Three things need your call:\n1. Use Redis for the cache?\n2. Add a CACHE_TTL setting?\n3. Rename reports.py?";
const EDIT = { tool_name: "Edit", tool_input: { file_path: "app/cache.py", old_string: "a", new_string: "b" } };
const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });

function agentSaid(text: string): void {
  const lines = [
    { type: "user", message: { role: "user", content: "start" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } },
  ];
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

function say(prompt: string): string {
  const out = handle({ hook_event_name: "UserPromptSubmit", session_id: "A", transcript_path: transcript, cwd: project, prompt }, env);
  return (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
}

function tool(call: object): { permissionDecision?: string; permissionDecisionReason?: string } {
  const out = handle({ hook_event_name: "PreToolUse", session_id: "A", transcript_path: transcript, cwd: project, ...call }, env);
  return (out.hookSpecificOutput ?? {}) as { permissionDecision?: string; permissionDecisionReason?: string };
}

function repoSettings(settings: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify(settings));
}

const held = (out: { permissionDecision?: string; permissionDecisionReason?: string }) => {
  expect(out.permissionDecision).toBe("deny");
  expect(out.permissionDecisionReason).toContain("Read-back:");
};

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-readback-"));
  transcript = join(project, "session.jsonl");
  env = { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the read-back", () => {
  it("asks for a read-back after an answer, and holds changes until it is confirmed", () => {
    agentSaid(QUESTIONS);
    const told = say("yes go ahead");
    for (const words of ["Read-back:", "still open", "Approving this will", "replaces"]) expect(told).toContain(words);
    held(tool(EDIT));
    held(tool(bash("echo x > app/cache.py")));
    expect(tool(bash("git status")).permissionDecision).toBeUndefined(); // looking is fine: the impact needs it
  });

  it("lets changes through after a plain yes to the read-back, and keeps what was confirmed", () => {
    agentSaid(QUESTIONS);
    say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n   Approving this will: change app/cache.py.\n2. still open\n3. still open\nConfirm?");
    expect(say("yes")).toContain("confirmed your read-back");
    expect(tool(EDIT).permissionDecision).toBeUndefined();
    const state = JSON.parse(readFileSync(join(project, ".sieve", "state", "A", "readback.json"), "utf8"));
    expect(state.confirmed[0].owner).toBe("yes");
    expect(state.confirmed[0].readback).toContain("1. Redis: yes.");
  });

  it("asks again after a correction, which approves only what it names", () => {
    agentSaid(QUESTIONS);
    say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n2. CACHE_TTL: yes.\n3. Rename: yes.\nConfirm?");
    expect(say("no I meant only questions 3 and 2")).toContain("Read-back:");
    held(tool(EDIT));
  });

  it("needs no read-back for a new request when nothing was asked", () => {
    agentSaid("I've added the cache module and the tests pass.");
    expect(say("now add a docstring to app/cache.py")).toBe("");
    expect(tool(EDIT).permissionDecision).toBeUndefined();
  });

  it("asks for one after a general go-ahead to a proposal with no question mark (old fault: read as approval)", () => {
    agentSaid("The key format is f\"user:{id}\". The design is open until you say go.");
    expect(say("Now implement it and run the tests.")).toContain("Read-back:");
  });

  it("reads a handed-over choice back as the agent's own", () => {
    agentSaid(QUESTIONS);
    expect(say("you decide")).toContain("decided by me");
  });

  it("leaves out the impact lines when the repo's settings switch them off", () => {
    repoSettings({ readback: { impact: false } });
    agentSaid(QUESTIONS);
    const told = say("yes");
    expect(told).toContain("Read-back:");
    expect(told).not.toContain("Approving this will");
    expect(loadConfig(project, env).origin["settings.readback.impact"]).toBe("repo");
  });

  it("does nothing when the repo's settings switch it off", () => {
    repoSettings({ readback: { enabled: false } });
    agentSaid(QUESTIONS);
    expect(say("yes")).toBe("");
    expect(tool(EDIT).permissionDecision).toBeUndefined();
  });

  it("says so, and blocks nothing, when a config file is broken", () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "settings.json"), "{ not json");
    const out = handle({ hook_event_name: "PreToolUse", session_id: "A", transcript_path: transcript, cwd: project, ...EDIT }, env);
    expect(String(out.systemMessage)).toContain("not valid JSON");
    expect(out.hookSpecificOutput).toBeUndefined();
  });
});

describe("what may run while a read-back waits", () => {
  const list = loadConfig(process.cwd(), { SIEVE_HOME: "/nonexistent" }).rules.lists["readback.read_only"];
  for (const command of list.must_pass) it(`passes: ${command}`, () => expect(readOnly(command, list)).toBe(true));
  for (const command of list.must_hold) it(`holds: ${command}`, () => expect(readOnly(command, list)).toBe(false));
});

// When the read-back fires (test/readback-cases.json). Old fault (2026-11-20): it fired on the owner's own questions,
// because it looked only at the agent's last reply, and after one read-back every message fired another.
const CASES = JSON.parse(readFileSync(join(__dirname, "readback-cases.json"), "utf8")) as {
  replies: Record<string, string>;
  fires: [string, string][];
  quiet: [string, string][];
};

describe("when the read-back fires", () => {
  for (const [reply, prompt] of CASES.fires) {
    it(`fires: ${reply} → ${JSON.stringify(prompt)}`, () => {
      agentSaid(CASES.replies[reply] as string);
      expect(say(prompt)).toContain("Read-back:");
    });
  }
  for (const [reply, prompt] of CASES.quiet) {
    it(`stays quiet: ${reply} → ${JSON.stringify(prompt)}`, () => {
      agentSaid(CASES.replies[reply] as string);
      expect(say(prompt)).toBe("");
    });
  }

  it("keeps holding changes when the owner asks a question while a read-back waits", () => {
    agentSaid(QUESTIONS);
    say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n2. still open\n3. still open\nConfirm?");
    const told = say("why does 3 need a rename?");
    expect(told).not.toContain("Read-back:\n");
    expect(told).toContain("still waits");
    held(tool(EDIT));
  });
});

describe("which project the hook works for", () => {
  it("uses SIEVE_PROJECT over CLAUDE_PROJECT_DIR, for sessions that start one folder above the project", () => {
    const above = mkdtempSync(join(tmpdir(), "sieve-above-"));
    try {
      env = { ...env, CLAUDE_PROJECT_DIR: above, SIEVE_PROJECT: project };
      agentSaid(QUESTIONS);
      say("yes go ahead");
      expect(() => readFileSync(join(project, ".sieve", "state", "A", "readback.json"), "utf8")).not.toThrow();
      expect(() => readFileSync(join(above, ".sieve", "state", "A", "readback.json"), "utf8")).toThrow();
    } finally {
      rmSync(above, { recursive: true, force: true });
    }
  });
});
