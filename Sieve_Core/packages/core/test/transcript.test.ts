// Reading the agent's last reply from Claude Code's transcript, however far back it is (no cap without proof; owner,
// 2026-11-21: it used to read only the last 2 MB, so a long tool output after the reply hid it).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { lastReply } from "../src/transcript.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sieve-transcript-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("finds the agent's last reply even with megabytes of tool output after it", () => {
  const path = join(dir, "t.jsonl");
  const lines = [
    { type: "user", message: { role: "user", content: "go" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "REPLY-START here is my answer" }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", content: "o".repeat(3_000_000) }] } },
  ];
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  expect(lastReply(path)).toContain("REPLY-START here is my answer");
});
