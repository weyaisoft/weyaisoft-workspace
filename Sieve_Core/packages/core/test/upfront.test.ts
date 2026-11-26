// The read-back in the same reply (#553, found by the confirmations audit, 2026-11-26): "write the read-back in the
// same reply" was only an instruction, so a reply that asked the owner to approve something that still needs a
// read-back ("May I merge it outside Sieve's check?", "Shall I publish 0.3.0?") without one cost a second round. Since a
// clear order goes straight through (#551), a yes to a specific offer needs no read-back; what still does is deleting,
// publishing, rewriting history, overruling a decision, or a choice left open. A foreground Stop check now sends such a
// reply back once, read by the judge, so the owner's first yes confirms it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";

let proj: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
let asked: string[];
const layer = (name: string, value: object) => writeFileSync(join(proj, ".sieve", "config", name), JSON.stringify(value));
const stop = (reply: string, post?: Post) =>
  handle({ hook_event_name: "Stop", session_id: "S", cwd: proj, transcript_path: transcript, last_assistant_message: reply, stop_hook_active: false }, env, post, { foreground: true });
const sentBack = (out: HookOutput) => (out.decision === "block" ? String(out.reason ?? "") : "");
const judge =
  (answer: string): Post =>
  async (_url, _headers, body) => {
    // Only this check's question (its instructions) gets the answer and is counted; the other foreground checks get "none".
    const mine = /needs\s+a\s+read-back/.test((body as { messages: { content: string }[] }).messages[0]!.content);
    if (mine) asked.push((body as { messages: { content: string }[] }).messages[1]!.content);
    return { status: 200, body: { choices: [{ message: { content: mine ? answer : "none" } }] } };
  };

beforeEach(() => {
  proj = mkdtempSync(join(tmpdir(), "sieve-upfront-"));
  mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
  transcript = join(proj, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(proj, "sieve-home"), HOME: join(proj, "home"), SIEVE_HOSTNAME: "BOX" };
  asked = [];
  layer("systems.json", {
    machines: { box: { hostname: "BOX" } },
    proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
    providers: { anthropic: { models: { j: {} } } },
    roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
  });
});
afterEach(() => rmSync(proj, { recursive: true, force: true }));

describe("a reply asking the owner to approve what still needs a read-back, with none in it", () => {
  const PUBLISH = "Release 0.3.0 is ready and its documents are checked. Shall I publish it to npm now?";

  it("is sent back once to write the read-back, naming what it asks", async () => {
    const out = await stop(PUBLISH, judge("NEEDS | Shall I publish it to npm now?"));
    expect(sentBack(out)).toMatch(/read-back/i);
    expect(sentBack(out)).toContain("Shall I publish it to npm now?");
    expect(sentBack(await stop(PUBLISH, judge("NEEDS | Shall I publish it to npm now?")))).toBe("");
  });

  it("not when the judge finds none (a specific offer a plain yes can act on)", async () => {
    const out = await stop("Built and tested. Should I start on the core's files?", judge("NONE"));
    expect(sentBack(out)).not.toMatch(/read-back in the same reply/);
  });

  it("not when the reply already holds the read-back, nor when it asks the owner nothing (no model call for it)", async () => {
    await stop("Read-back:\n1. Publish 0.3.0 to npm.\n   Approving this will: publish the three packages.\nConfirm?", judge("NEEDS | x"));
    await stop("Done: the fix is merged as #561.", judge("NEEDS | x"));
    expect(asked).toEqual([]);
  });

  it("not with the read-back switched off", async () => {
    layer("settings.json", { readback: { enabled: false } });
    expect(sentBack(await stop(PUBLISH, judge("NEEDS | Shall I publish it to npm now?")))).not.toMatch(/read-back in the same reply/);
  });
});
