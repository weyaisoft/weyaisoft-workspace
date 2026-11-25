// The agent can't put words in the owner's mouth (owner, 2026-11-25, r-b1eb37b6). Found live: the agent told the owner
// a pull request stayed unmerged "which you asked to stay unmerged until you've read it". The owner never said it: the
// words "unmerged until you say" were the agent's own, in a read-back the owner answered with "confirm", and "until
// you've read it" was said by no one. Now a foreground Stop part reads the reply for sentences that say what the owner
// said, asked, wanted or decided, and the judge checks each against the owner's own messages; one they don't support
// sends the turn back. A confirmed read-back counts as the owner's approval of its items, never as the owner's words.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";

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
let asked: { system: string; user: string }[];
/** The judge's answer to the attribution question; any other judge call (the promise check) finds nothing. */
const judge =
  (answer: string): Post =>
  async (_url, _headers, body) => {
    const [system, user] = (body as { messages: { content: string }[] }).messages.map((m) => m.content);
    asked.push({ system: system!, user: user! });
    return { status: 200, body: { choices: [{ message: { content: /said, asked/.test(system!) ? answer : "none" } }] } };
  };
const attributionCalls = () => asked.filter((a) => /said, asked/.test(a.system));
/** The transcript: the owner's messages and the agent's replies, in order. */
function said(...lines: [role: "owner" | "agent", text: string][]): void {
  writeFileSync(
    transcript,
    lines
      .map(([role, text], i) =>
        JSON.stringify(
          role === "owner"
            ? { type: "user", uuid: `u${i}`, timestamp: `2026-11-25T10:0${i}:00.000Z`, message: { role: "user", content: text } }
            : { type: "assistant", uuid: `a${i}`, timestamp: `2026-11-25T10:0${i}:30.000Z`, message: { role: "assistant", content: [{ type: "text", text }] } },
        ),
      )
      .join("\n") + "\n",
  );
}

beforeEach(() => {
  proj = mkdtempSync(join(tmpdir(), "sieve-attributed-"));
  mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
  transcript = join(proj, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(proj, "sieve-home"), HOME: join(proj, "home"), SIEVE_HOSTNAME: "BOX" };
  asked = [];
});
afterEach(() => rmSync(proj, { recursive: true, force: true }));

const READBACK = "Read-back:\n1. **Write the design first, nothing built.** As a pull request for you to read, unmerged until you say.\nConfirm?";
const LIVE = "The revised design is pushed. Its commitment closes when you merge that PR, which you asked to stay unmerged until you've read it.";

describe("a reply that says what the owner said or asked", () => {
  it("is sent back when the owner's own messages don't say it (the live case)", async () => {
    judgeRole();
    said(["owner", "I want to discuss a new feature"], ["agent", READBACK], ["owner", "confirm"], ["agent", LIVE]);
    const out = await stop(LIVE, judge(`UNSUPPORTED: which you asked to stay unmerged until you've read it | the owner only said "confirm"; "unmerged until you say" was the agent's read-back wording`));
    expect(sentBack(out)).toContain("Sieve (no_false_attribution:");
    expect(sentBack(out)).toContain("which you asked to stay unmerged until you've read it");
    expect(sentBack(out)).toMatch(/only said "confirm"/);
  });

  it("the judge is shown the owner's own words apart from the read-backs they confirmed, which are the agent's wording", async () => {
    judgeRole();
    said(["owner", "I want to discuss a new feature"], ["agent", READBACK], ["owner", "confirm"], ["agent", LIVE]);
    mkdirSync(join(proj, ".sieve", "state", "S"), { recursive: true });
    writeFileSync(join(proj, ".sieve", "state", "S", "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: READBACK, owner: "confirm", at: "2026-11-25T10:02:00.000Z" }] }));
    await stop(LIVE, judge("none"));
    const user = attributionCalls()[0]!.user;
    expect(user).toContain('"I want to discuss a new feature"');
    expect(user).toContain('"confirm"');
    expect(user).toMatch(/read-backs? The owner confirmed.*the agent's wording/i);
    expect(user).toContain("unmerged until you say");
    // The read-back is not listed among the owner's own words.
    const own = user.slice(user.indexOf("The owner's own messages"), user.search(/read-backs? The owner confirmed/i));
    expect(own).not.toContain("unmerged until you say");
  });

  it("goes through when the owner's words support it, in other wordings", async () => {
    judgeRole();
    said(["owner", "park the research for now"], ["agent", "Parked."]);
    for (const reply of ["As you asked, the research is parked.", "You said to park the research, so it's parked.", "Per your request, it's parked."]) {
      expect(sentBack(await stop(reply, judge("none")))).toBe("");
    }
    expect(attributionCalls()).toHaveLength(3);
  });

  it("asks no model when the reply attributes nothing to the owner", async () => {
    judgeRole();
    said(["owner", "park it"]);
    expect(sentBack(await stop("Parked. The branch and worktree are kept.", judge("none")))).toBe("");
    expect(attributionCalls()).toHaveLength(0);
  });

  it("once per sentence: the same unsupported sentence again goes through", async () => {
    judgeRole();
    said(["owner", "confirm"]);
    const reply = "You wanted it merged before Friday.";
    expect(sentBack(await stop(reply, judge(`UNSUPPORTED: You wanted it merged before Friday. | nothing the owner wrote mentions Friday`)))).not.toBe("");
    expect(sentBack(await stop(reply, judge(`UNSUPPORTED: You wanted it merged before Friday. | nothing the owner wrote mentions Friday`)))).toBe("");
  });

  it("a sentence the judge names that isn't in the reply is ignored", async () => {
    judgeRole();
    said(["owner", "confirm"]);
    expect(sentBack(await stop("You asked for the cache.", judge("UNSUPPORTED: You asked for the database. | invented")))).toBe("");
  });

  it("with no model to judge, nothing is sent back: support can't be told by patterns", async () => {
    said(["owner", "confirm"]);
    expect(sentBack(await stop("You asked for it to stay unmerged until you've read it."))).toBe("");
  });

  it("switched off with the rule", async () => {
    judgeRole();
    layer("rules.json", { rules: [{ id: "no_false_attribution", enabled: false }] });
    said(["owner", "confirm"]);
    expect(sentBack(await stop(LIVE, judge("UNSUPPORTED: which you asked to stay unmerged until you've read it | no")))).toBe("");
  });
});
