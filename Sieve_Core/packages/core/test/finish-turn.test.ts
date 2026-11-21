// Found in the Docker test runs (2026-11-21) and measured with a probe the same day: in a one-shot `claude -p` run,
// Claude Code never starts a background (async) Stop hook, so Sieve's on-stop work (the reading pass, the on-stop
// check, the skills turn record) never ran. SessionEnd does fire there (reason "other"). Sieve marks when each turn
// starts and when its on-stop work finishes; at SessionEnd, a turn whose on-stop work never finished gets it then.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import { plannedHooks } from "../src/install.js";
import { loadConfig } from "../src/config.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
const session = () => join(project, ".sieve", "state", "T");
const checked = () => join(session(), "stopcheck.json");

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-finish-"));
  transcript = join(project, "t.jsonl");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
  writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Done." }] } })}\n`);
  // Only the on-stop check at Stop: it leaves stopcheck.json behind when it runs.
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { UserPromptSubmit: [], Stop: ["stopcheck"], SessionEnd: ["finish_turn"] } }));
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

const event = (name: string, extra: object = {}) => handle({ hook_event_name: name, session_id: "T", cwd: project, transcript_path: transcript, ...extra }, env);

describe("a turn whose on-stop work never finished", () => {
  it("gets it at the end of the session", async () => {
    await event("UserPromptSubmit", { prompt: "say hi" });
    expect(existsSync(checked())).toBe(false);
    await event("SessionEnd", { reason: "other" });
    expect(existsSync(checked())).toBe(true);
  });

  it("gets it only once", async () => {
    await event("UserPromptSubmit", { prompt: "say hi" });
    await event("SessionEnd", { reason: "other" });
    const first = readFileSync(checked(), "utf8");
    await new Promise((r) => setTimeout(r, 5));
    await event("SessionEnd", { reason: "other" });
    expect(readFileSync(checked(), "utf8")).toBe(first);
  });
});

describe("a turn whose on-stop work finished", () => {
  it("is not run again at the end of the session", async () => {
    await event("UserPromptSubmit", { prompt: "say hi" });
    await event("Stop");
    const first = readFileSync(checked(), "utf8");
    await new Promise((r) => setTimeout(r, 5));
    await event("SessionEnd", { reason: "other" });
    expect(readFileSync(checked(), "utf8")).toBe(first);
  });

  it("nor is a session with no turn at all", async () => {
    await event("SessionEnd", { reason: "other" });
    expect(existsSync(checked())).toBe(false);
  });
});

describe("the core's hooks", () => {
  it("finish an unfinished turn at SessionEnd, with Claude Code's longest allowed time for it", () => {
    const config = loadConfig(mkdtempSync(join(tmpdir(), "sieve-finish-core-")), env);
    // First, so the parts after it see the finished turn.
    expect(config.hooks.parts.SessionEnd[0]).toBe("finish_turn");
    const planned = plannedHooks(config);
    expect(planned.SessionEnd).toEqual([expect.objectContaining({ timeout: 60 })]);
    expect(planned.SessionEnd[0].async).toBeUndefined();
  });
});
