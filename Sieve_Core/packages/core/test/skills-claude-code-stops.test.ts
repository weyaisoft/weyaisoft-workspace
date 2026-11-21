// Found in the Docker test runs (2026-11-21): when Claude Code's own switch (skillOverrides, which `sieve install`
// writes) stops a skill the owner typed, no hook sees it, so Sieve's skill counts showed no stop. Claude Code writes the
// refusal into the transcript as a local command's output (seen in those runs' transcripts, Claude Code 2.1.330):
// {"type":"system","subtype":"local_command","content":"<local-command-stdout>Skill \"haiku-poem\" is disabled via
// skillOverrides. ...</local-command-stdout>"}. Sieve reads new transcript lines at Stop and at SessionEnd.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import { loadConfig } from "../src/config.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;

function line(entry: object): void {
  appendFileSync(transcript, `${JSON.stringify(entry)}\n`);
}
function refused(name: string): void {
  line({ type: "system", subtype: "local_command", content: `<command-name>/${name}</command-name>\n<command-args>rain</command-args>` });
  line({
    type: "system",
    subtype: "local_command",
    content: `<local-command-stdout>Skill "${name}" is disabled via skillOverrides. Remove the override from your settings to run it.</local-command-stdout>`,
  });
}
function stops(): { skill: string; by: string }[] {
  const file = join(project, ".sieve", "state", "skills.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
    .filter((e) => e.event === "stopped");
}
const event = (name: string) => handle({ hook_event_name: name, session_id: "T", cwd: project, transcript_path: transcript, reason: "other" }, env);

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-ccstop-"));
  transcript = join(project, "t.jsonl");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
  writeFileSync(transcript, "");
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { Stop: ["skills"], SessionEnd: ["finish_turn", "skills"] } }));
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("a skill Claude Code's own switch refused", () => {
  it("is counted as stopped at the end of the session, when no turn ran", async () => {
    refused("haiku-poem");
    await event("SessionEnd");
    expect(stops()).toEqual([expect.objectContaining({ skill: "haiku-poem", by: "owner" })]);
  });

  it("is counted at Stop too, and each refusal only once", async () => {
    refused("haiku-poem");
    await event("Stop");
    await event("Stop");
    refused("release-notes");
    await event("SessionEnd");
    expect(stops().map((s) => s.skill)).toEqual(["haiku-poem", "release-notes"]);
  });

  it("is not confused with the agent or the owner merely mentioning the message", async () => {
    line({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: 'Claude Code says: Skill "haiku-poem" is disabled via skillOverrides.' }] } });
    line({ type: "user", message: { role: "user", content: 'why is Skill "haiku-poem" is disabled via skillOverrides showing?' } });
    await event("SessionEnd");
    expect(stops()).toEqual([]);
  });
});

describe("the core's hooks", () => {
  it("count skills at SessionEnd, after finishing an unfinished turn", () => {
    const config = loadConfig(mkdtempSync(join(tmpdir(), "sieve-ccstop-core-")), env);
    expect(config.hooks.parts.SessionEnd).toEqual(["finish_turn", "skills"]);
  });
});
