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

// #557, found by the confirmations audit: Stop send-backs made the agent write more after its read-back, in the same
// turn, so the read-back ended far up and the owner couldn't find it ("Show me the readback I have missed it"); and the
// owner's yes was judged against a last reply with no read-back in it, so it confirmed nothing. Now a turn whose final
// reply has lost a read-back written since the owner's last message is sent back once to show it again, last, whole.
describe("a read-back buried under later text in the same turn", () => {
  const RB = "Read-back:\n1. Merge #535, the visual build.\n   Approving this will: merge it; replaces nothing on record.\n\nConfirm 1?";
  const turn = (...agent: string[]) =>
    writeFileSync(
      transcript,
      [
        { type: "user", message: { role: "user", content: "what's next for the visual build?" } },
        ...agent.map((text) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } })),
      ]
        .map((e) => `${JSON.stringify(e)}\n`)
        .join(""),
    );

  it("is sent back once to show it again last, with its text, and with no model needed", async () => {
    const final = "Committed the doc fix the done check asked for; records are clean.";
    turn(`The build is ready.\n\n${RB}`, "Stop hook feedback handled.", final);
    const out = sentBack(await stop(final));
    expect(out).toMatch(/read-back.*buried|buried.*read-back/i);
    expect(out).toContain("1. Merge #535, the visual build.");
    expect(out).toContain("Approving this will: merge it; replaces nothing on record.");
    expect(sentBack(await stop(final))).toBe("");
  });

  it("not when the final reply holds the read-back, nor when no read-back was written since the owner spoke", async () => {
    turn("Working on it.", `Done with the docs.\n\n${RB}`);
    expect(sentBack(await stop(`Done with the docs.\n\n${RB}`))).toBe("");
    turn("Merged #565.", "All clean.");
    expect(sentBack(await stop("All clean."))).toBe("");
  });

  it("not with the read-back switched off", async () => {
    layer("settings.json", { readback: { enabled: false } });
    turn(`Ready.\n\n${RB}`, "More text after it.");
    expect(sentBack(await stop("More text after it."))).toBe("");
  });

  // Found live, 2026-11-26: a read-back of three actions, then a send-back asking for a read-back of a document's
  // content, which the agent wrote as a second read-back, saying the first still waited. The owner's "confirm"
  // answered both, but their yes is read against the last read-back alone, so the three actions were never approved.
  // A read-back buried under a later read-back that doesn't carry its items is sent back the same way: one read-back,
  // last, holding every item still waiting.
  const ACTIONS = "Read-back:\n1. Widen the scope to facts and problems.\n   Approving this will: widen it.\n2. Build and run the pilot.\n   Approving this will: add code.\n\nConfirm?";
  const CONTENT = "Read-back (content of findings.md):\n1. Withdraw the first draft.\n   Approving this will: retire it.\n\nThe actions above still wait for your yes too. Confirm?";

  it("an earlier read-back under a later one that doesn't carry its items: sent back once to show one read-back with every item, last", async () => {
    turn(`Revised.\n\n${ACTIONS}`, CONTENT);
    const out = sentBack(await stop(CONTENT));
    expect(out).toMatch(/two read-backs|more than one read-back/i);
    expect(out).toContain("1. Widen the scope to facts and problems.");
    expect(out).toContain("2. Build and run the pilot.");
    expect(sentBack(await stop(CONTENT))).toBe("");
  });

  it("not when the later read-back carries the earlier one's items, or says it replaces it", async () => {
    const carried = "Read-back:\n1. Widen the scope to facts and problems.\n2. Build and run the pilot.\n3. Withdraw the first draft.\n\nConfirm?";
    turn(`Revised.\n\n${ACTIONS}`, carried);
    expect(sentBack(await stop(carried))).toBe("");
    const replacing = "Read-back (this replaces the one above):\n1. Build the pilot only.\n\nConfirm?";
    turn(`Revised.\n\n${ACTIONS}`, replacing);
    expect(sentBack(await stop(replacing))).toBe("");
  });

  // Found live, 2026-11-26: a report with a table whose row began "| Read-back fixes (#598) |" was taken for a
  // read-back, so the next reply was sent back as burying it, though nothing in the turn asked for approval.
  it("not for a table row that starts with the word: a table cell isn't a read-back", async () => {
    turn(
      "| Piece | State |\n|---|---|\n| Read-back fixes (#598) | merged |\n| **Readback** ids | fixed |\n| read-back mark | next |",
      "The live run goes on; 8 of 24 done.",
    );
    expect(sentBack(await stop("The live run goes on; 8 of 24 done."))).toBe("");
  });
});
