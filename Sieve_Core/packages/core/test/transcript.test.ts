// Reading the agent's last reply from Claude Code's transcript, however far back it is (no cap without proof; owner,
// 2026-11-21: it used to read only the last 2 MB, so a long tool output after the reply hid it).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { loadConfig, pattern } from "../src/config.js";
import { lastReply, lastReplyMatching } from "../src/transcript.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sieve-transcript-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (lines: object[]) => {
  const path = join(dir, "t.jsonl");
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return path;
};
const owner = (content: unknown) => ({ type: "user", message: { role: "user", content } });
const agent = (text: string) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });

it("finds the agent's last reply even with megabytes of tool output after it", () => {
  const path = write([owner("go"), agent("REPLY-START here is my answer"), owner([{ type: "tool_result", content: "o".repeat(3_000_000) }])]);
  expect(lastReply(path)).toContain("REPLY-START here is my answer");
});

// A sub-agent's or background task's notice comes in as a user entry, but it is not the owner speaking, so it doesn't
// end the agent's reply (found live, 2026-11-21: a sub-agent finished while a read-back waited; the reply the owner's
// next answer was judged against began after the notice). Shapes as Claude Code writes them (this project's
// transcripts): the notice has origin.kind "task-notification"; another session's message is "<cross-session-message".
const notOwner = () => pattern(loadConfig(dir, { SIEVE_HOME: join(dir, "no-user-layer") }), "readback.not_owner");
const NOTICE = {
  type: "user",
  origin: { kind: "task-notification", producer: "session-task" },
  message: { role: "user", content: "<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent \"Lists\" finished</summary>\n</task-notification>" },
};

it("a background task's notice doesn't end the agent's reply", () => {
  const path = write([owner("build the skills part"), agent("Read-back:\n1. Skills: yes.\nShall I go ahead?"), NOTICE, agent("That was my sub-agent finishing. Want me to merge its work?")]);
  const reply = lastReply(path, notOwner());
  expect(reply).toContain("Read-back:");
  expect(reply).toContain("Want me to merge its work?");
});

it("another session's message doesn't end the agent's reply either, even with no origin on the entry", () => {
  const path = write([owner("go"), agent("Proposal: use Redis."), owner([{ type: "text", text: '<cross-session-message from="worker">done</cross-session-message>' }]), agent("The worker is done.")]);
  expect(lastReply(path, notOwner())).toContain("Proposal: use Redis.");
});

// A command the owner runs in Claude Code with none of their words in it (/compact, /clear, /context) and the output
// Claude Code prints for a command aren't the owner speaking (found live, 2026-11-26: the agent wrote a read-back, the
// owner ran /compact, then said "confirm", and the read-back was no longer the reply the "confirm" was read against).
// Shapes as Claude Code writes them (this project's transcripts): a meta caveat, the command, then its output.
const CAVEAT = { type: "user", isMeta: true, message: { role: "user", content: "<local-command-caveat>The command below was run directly in Claude Code, not sent to you as a request.</local-command-caveat>" } };
const command = (name: string, args = "") => owner(`<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`);
const STDOUT = owner("<local-command-stdout>Compacted PreCompact completed successfully</local-command-stdout>");

it("a command with none of the owner's words, and its output, don't end the agent's reply", () => {
  for (const name of ["compact", "clear", "context", "model"]) {
    const path = write([owner("go"), agent("Read-back:\n1. Merge it.\nConfirm 1?"), CAVEAT, command(name), STDOUT]);
    expect(lastReply(path, notOwner()), name).toContain("Read-back:");
  }
  const stderr = write([owner("go"), agent("Read-back:\n1. X."), CAVEAT, command("login"), owner("<local-command-stderr>failed</local-command-stderr>")]);
  expect(lastReply(stderr, notOwner())).toContain("Read-back:");
});

it("a command carrying the owner's words still ends the reply", () => {
  const path = write([owner("go"), agent("OLD reply"), command("goal", "build the parser until its tests pass"), agent("NEW reply")]);
  const reply = lastReply(path, notOwner());
  expect(reply).toContain("NEW reply");
  expect(reply).not.toContain("OLD reply");
});

it("the owner's own words still end the reply, including ones that mention a notice", () => {
  const path = write([owner("go"), agent("OLD reply"), owner("what does <task-notification> mean?"), agent("NEW reply")]);
  const reply = lastReply(path, notOwner());
  expect(reply).toContain("NEW reply");
  expect(reply).not.toContain("OLD reply");
});

it("a read-back the agent wrote before a notice is one reply with what it wrote after", () => {
  const path = write([owner("go"), agent("Read-back:\n1. X: yes."), NOTICE, agent("Still waiting for your yes."), owner("hm"), agent("Something else.")]);
  const found = lastReplyMatching(path, /^Read-back:/m, notOwner());
  expect(found).toContain("Read-back:");
  expect(found).toContain("Still waiting for your yes.");
});
