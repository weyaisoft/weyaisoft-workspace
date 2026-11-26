// No stopping on a promise (owner, 2026-11-24: "the stop hook is supposed to stop you exiting when you have already
// said what is next"). Found live: the agent ended a turn with "Next: ... I'll check it next." and went idle; the
// on-stop check that lists outstanding work ran in the background, after the turn had ended, so it could only report.
// Now a foreground Stop part sends the turn back when the reply says what the agent will do next by itself, or when
// work it said it would do in this session is still outstanding: once per promise, never while the reply waits for
// the owner. Nothing relies on the agent remembering: the hook reads the reply and the buckets itself.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { run as cli } from "../../cli/src/sieve.js";

let proj: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const layer = (name: string, value: object) => writeFileSync(join(proj, ".sieve", "config", name), JSON.stringify(value));
const stop = (reply: string, post?: Post) =>
  handle({ hook_event_name: "Stop", session_id: "S", cwd: proj, transcript_path: transcript, last_assistant_message: reply, stop_hook_active: false }, env, post, { foreground: true });
const sentBack = (out: HookOutput) => (out.decision === "block" ? String(out.reason ?? "") : "");
const judgeRole = () =>
  layer("systems.json", {
    machines: { box: { hostname: "BOX" } },
    proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
    providers: { anthropic: { models: { j: {} } } },
    roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
  });
let asked: string[];
const judge =
  (answer: string): Post =>
  async (_url, _headers, body) => {
    asked.push((body as { messages: { content: string }[] }).messages[1]!.content);
    return { status: 200, body: { choices: [{ message: { content: answer } }] } };
  };
function commitments(items: object[]): void {
  mkdirSync(join(proj, ".sieve", "state", "buckets"), { recursive: true });
  writeFileSync(join(proj, ".sieve", "state", "buckets", "commitments_tasks.json"), JSON.stringify({ items }));
}
const task = (id: string, text: string, extra: object = {}) => ({ id, text, status: "outstanding", who: "agent", quote: text, source: { session: "S", role: "agent", at: "2026-11-24T10:00:00.000Z" }, history: [], ...extra });

beforeEach(() => {
  proj = mkdtempSync(join(tmpdir(), "sieve-promised-"));
  mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
  transcript = join(proj, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(proj, "sieve-home"), HOME: join(proj, "home"), SIEVE_HOSTNAME: "BOX" };
  asked = [];
});
afterEach(() => rmSync(proj, { recursive: true, force: true }));

const REPLY = "Done: the decision links are merged (#508, #509).\n\n**Next:** Sieve flagged some lines as replaced outside recorded sessions. I'll check it next.";

describe("a reply that says what the agent will do next", () => {
  it("is sent back to do it, as the judge reads the reply", async () => {
    judgeRole();
    const out = await stop(REPLY, judge("I'll check it next."));
    expect(sentBack(out)).toContain('"I\'ll check it next."');
    expect(sentBack(out)).toMatch(/Do it now/);
    expect(asked[0]).toContain("I'll check it next.");
    // #558: it doesn't push the agent to end the turn on a question instead (it asked about a deferred item that way).
    expect(sentBack(out)).not.toMatch(/ask them/);
    expect(sentBack(out)).toMatch(/goal or a permission/);
    expect(sentBack(out)).toMatch(/put off/);
  });

  it("once per promise: the same promise again is let through", async () => {
    judgeRole();
    expect(sentBack(await stop(REPLY, judge("I'll check it next.")))).not.toBe("");
    expect(sentBack(await stop(REPLY, judge("I'll check it next.")))).toBe("");
  });

  it("not when the reply waits for the owner (a question or a read-back)", async () => {
    judgeRole();
    expect(sentBack(await stop(`${REPLY}\n\nShall I also publish 0.2.0?`, judge("I'll check it next.")))).toBe("");
    expect(sentBack(await stop("Read-back:\n1. Fix the hold.\n   Approving this will: change the judge.\n\nConfirm 1?", judge("none")))).toBe("");
  });

  it("not when the judge finds no promise, whatever words the reply uses, nor on a sentence the reply doesn't hold", async () => {
    judgeRole();
    expect(sentBack(await stop("All merged. Next: no new piece is planned.", judge("none")))).toBe("");
    expect(sentBack(await stop("All merged.", judge("I'll rewrite the parser next.")))).toBe("");
  });

  it("with no model here, the patterns read it", async () => {
    expect(sentBack(await stop("Merged #509.\n\nNext: I'll fix the line-history fault."))).toContain("I'll fix the line-history fault.");
    expect(sentBack(await stop("Merged #510. Next: no new piece is planned."))).toBe("");
  });

  it("does nothing when a layer switches the rule off", async () => {
    layer("rules.json", { rules: [{ id: "no_stop_on_promise", enabled: false }] });
    expect(sentBack(await stop("Merged #509.\n\nNext: I'll fix the line-history fault."))).toBe("");
  });
});

describe("work the agent said it would do in this session, still outstanding", () => {
  it("sends the turn back to do it or say why not, once per item", async () => {
    commitments([task("c-11111111", "Check the line-history warning"), task("c-22222222", "Owner sends the token", { who: "owner" }), task("c-33333333", "Done already", { status: "completed" }), task("c-44444444", "Another session's", { source: { session: "OTHER", role: "agent", at: "t" } })]);
    const first = sentBack(await stop("Merged #509."));
    expect(first).toContain("Check the line-history warning [c-11111111]");
    expect(first).not.toMatch(/c-22222222|c-33333333|c-44444444/);
    // Saying it's done settles nothing: the message names the command that settles it with evidence (2026-11-25).
    expect(first).toContain("sieve commitment done <id> --by <#PR or commit>");
    expect(sentBack(await stop("Merged #509, and checked."))).toBe("");
  });

  it("not when the reply waits for the owner", async () => {
    commitments([task("c-11111111", "Check the line-history warning")]);
    expect(sentBack(await stop("Which of the two do you want first?"))).toBe("");
  });
});

// Found 2026-11-26 (owner: "why isnt the fix known faults rule being enforced?"): the agent ended a turn listing two
// faults it had filed as "still open" and went idle. Every fault it filed with `sieve commitment add` carried the session
// "sieve-cli", so this check, which counts only the session's own items, never saw them; and a fault it recorded as a
// problem (Problems & Corrections) wasn't checked at all. Now the CLI files under the session it runs in
// (CLAUDE_CODE_SESSION_ID, which Claude Code sets in its shell calls: measured 2026-11-26 in a Bash call), and an open
// fault the agent found in the session counts like its outstanding work.
describe("faults the agent found in this session, still open", () => {
  it("a commitment it filed through the CLI inside the session sends the turn back", async () => {
    const lines: string[] = [];
    await cli(["commitment", "add", "Fix the worktree writes by path", "--project", proj], { ...env, CLAUDE_CODE_SESSION_ID: "S" }, (l) => lines.push(l));
    expect(sentBack(await stop("Both fixes are listed as still open."))).toContain("Fix the worktree writes by path");
    // Filed outside any session (a person at a terminal), it is no session's work.
    await cli(["commitment", "add", "Tidy the docs", "--project", proj], env, (l) => lines.push(l));
    expect(sentBack(await stop("Nothing else."))).not.toContain("Tidy the docs");
  });

  it("an open fault the agent recorded as a problem sends the turn back, once; not the owner's, a fixed one, another session's, or one from before the check ran", async () => {
    mkdirSync(join(proj, ".sieve", "state", "buckets"), { recursive: true });
    // The check first ran here at 09:00; a fault recorded before it is the backlog, not a send-back.
    mkdirSync(join(proj, ".sieve", "state", "S"), { recursive: true });
    writeFileSync(join(proj, ".sieve", "state", "S", "promised.json"), JSON.stringify({ sent: [], faults_since: "2026-11-26T09:00:00.000Z" }));
    const problem = (id: string, text: string, extra: object = {}) => ({ id, text, status: "open", author: "agent", source: { session: "S", role: "agent", at: "2026-11-26T09:37:12.587Z" }, history: [], ...extra });
    writeFileSync(
      join(proj, ".sieve", "state", "buckets", "problems_corrections.json"),
      JSON.stringify({
        items: [
          problem("p-11111111", "The commit check judged an item by its own words only"),
          problem("p-22222222", "Repeated confirmations ruin the flow", { author: "owner", source: { session: "S", role: "owner", at: "t" } }),
          problem("p-33333333", "Fixed already", { status: "fixed" }),
          problem("p-44444444", "Another session's", { source: { session: "OTHER", role: "agent", at: "t" } }),
          problem("p-55555555", "Recorded before the check ran", { source: { session: "S", role: "agent", at: "2026-11-25T10:00:00.000Z" } }),
          // A lesson about how to work stays open (it is what was learned), but there is nothing to fix: found
          // 2026-11-26 (p-2373eaae, p-567b8bec), each lesson sent the turn back, and each restatement filed another.
          problem("p-66666666", "Lesson: run the tests that check the changed behaviour, not only those named after it", { lesson: true }),
        ],
      }),
    );
    const first = sentBack(await stop("Done for now."));
    expect(first).toContain("The commit check judged an item by its own words only [p-11111111]");
    expect(first).not.toMatch(/p-22222222|p-33333333|p-44444444|p-55555555|p-66666666/);
    expect(sentBack(await stop("Done for now, really."))).toBe("");
  });
});
