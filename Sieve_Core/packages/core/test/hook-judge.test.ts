// The read-back with the judge switched on (owner, 2026-11-21): a model reads the owner's message, the patterns decide
// when it can't, and every switch reaches the owner (a system message) and the agent (told to pass it on), and is
// recorded. The judge only runs when settings switch it on.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import type { Post } from "../src/models.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let asked: string[];

const QUESTIONS = "Three things need your call:\n1. Use Redis for the cache?\n2. Add a CACHE_TTL setting?\n3. Rename reports.py?";
const READBACK = "Read-back:\n1. Build the judge.\n2. Core rules apply by default.\nReply yes to confirm both.";

function agentSaid(text: string): void {
  const lines = [{ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } }];
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

function layer(settings: object, roles: object): void {
  const dir = join(project, ".sieve", "config");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "settings.json"), JSON.stringify(settings));
  writeFileSync(
    join(dir, "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {}, b: {} } } },
      roles,
    }),
  );
}

/** A cliproxy that answers each model as given (text, or a status), recording the owner's message it was shown. */
const proxy =
  (answers: Record<string, string | number>): Post =>
  async (_url, _headers, body) => {
    const b = body as { model: string; messages: { content: string }[] };
    asked.push(b.messages[1]!.content);
    const answer = answers[b.model];
    if (typeof answer === "number") return { status: answer, body: null };
    return { status: 200, body: { choices: [{ message: { content: answer } }] } };
  };

async function say(prompt: string, post: Post) {
  return handle({ hook_event_name: "UserPromptSubmit", session_id: "S", transcript_path: transcript, cwd: project, prompt }, env, post);
}
const context = (out: Record<string, unknown>) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-hook-judge-"));
  transcript = join(project, "t.jsonl");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX" };
  asked = [];
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the read-back with the judge", () => {
  it("uses the judge's reading: a numbered yes confirms a read-back the patterns would ask for again", async () => {
    layer({ readback: { judge: true } }, { judge: { model: "a", effort: null } });
    agentSaid(READBACK);
    const out = await say("1 yes 2 yes", proxy({ a: "confirm" }));
    expect(context(out)).toContain("confirmed your read-back");
    expect(out.systemMessage).toBeUndefined();
    expect(asked[0]).toContain("1 yes 2 yes");
  });

  // Sieve sets no time limit of its own: the judge gets the time Claude Code gives a UserPromptSubmit hook (30 seconds by
  // default, hooks reference "Common fields"), less what Sieve needs to answer. An old 8-second cap made it fail.
  it("gives the judge the time Claude Code gives the hook, not a limit of Sieve's own", async () => {
    layer({ readback: { judge: true } }, { judge: { model: "a", effort: null } });
    agentSaid(READBACK);
    let limit = 0;
    await say("yes", async (_u, _h, _b, timeoutMs) => {
      limit = timeoutMs;
      return { status: 200, body: { choices: [{ message: { content: "confirm" } }] } };
    });
    expect(limit).toBeGreaterThan(25_000);
    expect(limit).toBeLessThanOrEqual(30_000);
  });

  it("uses the judge's reading: a question without a question word stays quiet", async () => {
    layer({ readback: { judge: true } }, { judge: { model: "a", effort: null } });
    agentSaid(QUESTIONS);
    expect(context(await say("doesnt this already handle the CRLF case", proxy({ a: "question" })))).toBe("");
  });

  it("announces a switch to the owner and tells the agent to pass it on, and records it", async () => {
    layer({ readback: { judge: true } }, { judge: { model: "a", effort: null, fallbacks: [{ model: "b", effort: null }] } });
    agentSaid(QUESTIONS);
    const out = await say("yes go ahead", proxy({ a: 503, b: "answer" }));
    expect(out.systemMessage).toContain("Sieve (judge): a failed (the cliproxy said 503); switching to b.");
    expect(context(out)).toContain("Tell the owner in one line");
    expect(context(out)).toContain("switching to b");
    expect(context(out)).toContain("Read-back:");
    const record = readFileSync(join(project, ".sieve", "state", "models.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(record[0]).toMatchObject({ role: "judge", outcome: "model", used: { model: "b" } });
  });

  it("falls back to the patterns when every model fails, and says so", async () => {
    layer({ readback: { judge: true } }, { judge: { model: "a", effort: null } });
    agentSaid(QUESTIONS);
    const out = await say("yes go ahead", proxy({ a: 500 }));
    expect(out.systemMessage).toContain("using the patterns instead");
    expect(context(out)).toContain("Read-back:");
  });

  it("announces a judge with no model chosen once per session, not on every message", async () => {
    layer({ readback: { judge: true } }, {});
    agentSaid(QUESTIONS);
    const first = await say("yes go ahead", proxy({}));
    expect(first.systemMessage).toContain("no model has been chosen for this job yet");
    agentSaid(QUESTIONS);
    const second = await say("yes go ahead", proxy({}));
    expect(second.systemMessage).toBeUndefined();
    expect(context(second)).toContain("Read-back:");
  });

  // On by default in the core (owner, 2026-11-23, read-back item 3); a layer can switch it off.
  it("calls no model while the judge is switched off", async () => {
    layer({ readback: { judge: false } }, { judge: { model: "a", effort: null } });
    agentSaid(QUESTIONS);
    const out = await say("yes go ahead", proxy({ a: "other" }));
    expect(asked).toEqual([]);
    expect(context(out)).toContain("Read-back:");
    expect(existsSync(join(project, ".sieve", "state", "models.jsonl"))).toBe(false);
  });
});

// Found live, 2026-11-25: the agent proposed three things as a finished read-back; the owner asked "wwud" (what would
// you do); the agent recommended all three without repeating the read-back; the owner's "yes to all 3" was judged
// against that last reply alone, as an answer, and the read-back was asked for again ("OMFG this is getting fucking
// annoying"). An unconfirmed read-back the owner has only asked questions about since is shown to the judge too.
describe("a yes after a question about a read-back given up front", () => {
  const UPFRONT = "Read-back:\n1. Publish 0.2.0.\n   Approving this will: publish three packages.\n2. Add the rule to CLAUDE.md.\n   Approving this will: change one line.\nConfirm which.";
  const RECOMMEND = "I'd do both: 1 first, so the packages go out now, then 2. Say yes to go ahead with both, or name the ones you want.";
  function conversation(...turns: [string, string][]): void {
    const lines = turns.map(([who, text]) =>
      who === "owner" ? { type: "user", message: { role: "user", content: text } } : { type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } },
    );
    writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  }
  /** A judge that answers by the owner's message (the last <<< >>> block of its input), recording what it was shown. */
  const judgeBy =
    (answers: Record<string, string>): Post =>
    async (_url, _headers, body) => {
      const input = (body as { messages: { content: string }[] }).messages[1]!.content;
      asked.push(input);
      const owner = input.split("The owner's message:\n<<<\n")[1]?.split("\n>>>")[0] ?? "";
      return { status: 200, body: { choices: [{ message: { content: answers[owner] ?? "other" } }] } };
    };

  it("shows the judge the read-back the owner only asked about, and a yes then confirms it", async () => {
    layer({ readback: { judge: true } }, { judge: { model: "a", effort: null } });
    const post = judgeBy({ wwud: "question", "yes to both": "confirm" });
    conversation(["owner", "fix it"], ["agent", UPFRONT]);
    await say("wwud", post);
    conversation(["owner", "fix it"], ["agent", UPFRONT], ["owner", "wwud"], ["agent", RECOMMEND]);
    const out = await say("yes to both", post);
    expect(asked.at(-1)).toContain("1. Publish 0.2.0.");
    expect(asked.at(-1)).toContain(RECOMMEND);
    expect(context(out)).toContain("confirmed your read-back");
    const state = JSON.parse(readFileSync(join(project, ".sieve", "state", "S", "readback.json"), "utf8"));
    expect(state.confirmed.at(-1).readback).toContain("1. Publish 0.2.0.");
  });

  // Found live, 2026-11-25: after a 14-item read-back, the owner sent a message meant for another chat, then "ignore
  // that wrong chat", then "fix them" (about two faults the agent reported), each judged "other"; the agent fixed them
  // and pointed back to the read-back; the owner's "accept all" was taken as a go-ahead on older work, and the read-back
  // was never recorded as confirmed. Messages that answer nothing don't answer the read-back either.
  it("shows the judge the read-back when the owner's messages since only answered nothing, and a yes then confirms it", async () => {
    layer({ readback: { judge: true } }, { judge: { model: "a", effort: null } });
    const post = judgeBy({ "ironhand gauntlets armour 27.  shes not even wearing any gauntlets": "other", "ignore that wrong chat": "other", "fix them": "other", "accept all": "confirm" });
    const wrong: [string, string][] = [["owner", "fix it"], ["agent", UPFRONT], ["owner", "ironhand gauntlets armour 27.  shes not even wearing any gauntlets"]];
    conversation(["owner", "fix it"], ["agent", UPFRONT]);
    await say("ironhand gauntlets armour 27.  shes not even wearing any gauntlets", post);
    const ignored: [string, string][] = [...wrong, ["agent", "Ignored; nothing changed. The read-back above is still waiting: accept all, or tell me which to change?"], ["owner", "ignore that wrong chat"]];
    conversation(...wrong, ["agent", "Ignored; nothing changed. The read-back above is still waiting: accept all, or tell me which to change?"]);
    await say("ignore that wrong chat", post);
    const faults: [string, string][] = [...ignored, ["agent", "Two Sieve faults showed in that; I haven't fixed either yet."], ["owner", "fix them"]];
    conversation(...ignored, ["agent", "Two Sieve faults showed in that; I haven't fixed either yet."]);
    await say("fix them", post);
    conversation(...faults, ["agent", "Fixed both, merged as #530. The read-back above is still waiting: accept all, or tell me which to change?"]);
    const out = await say("accept all", post);
    expect(asked.at(-1)).toContain("1. Publish 0.2.0.");
    expect(context(out)).toContain("confirmed your read-back");
    const state = JSON.parse(readFileSync(join(project, ".sieve", "state", "S", "readback.json"), "utf8"));
    expect(state.confirmed.at(-1).readback).toContain("1. Publish 0.2.0.");
  });

  it("doesn't, when the owner answered or changed it in between, or it was already confirmed", async () => {
    layer({ readback: { judge: true } }, { judge: { model: "a", effort: null } });
    // answered in between: the owner's middle message changed the read-back
    let post = judgeBy({ "drop 2": "answer", yes: "confirm" });
    conversation(["owner", "fix it"], ["agent", UPFRONT]);
    await say("drop 2", post);
    conversation(["owner", "fix it"], ["agent", UPFRONT], ["owner", "drop 2"], ["agent", "Read-back:\n1. Publish 0.2.0.\n2. Dropped.\nConfirm?"]);
    await say("yes", post);
    // a later question and a recommendation: the read-back the owner confirmed isn't shown again
    post = judgeBy({ why: "question", "yes please": "answer" });
    await say("why", post);
    conversation(["owner", "fix it"], ["agent", UPFRONT], ["owner", "drop 2"], ["agent", "Read-back:\n1. Publish 0.2.0.\n2. Dropped.\nConfirm?"], ["owner", "yes"], ["owner", "why"], ["agent", "Because the old one is stale. Should I also bump the app?"]);
    asked = [];
    await say("yes please", post);
    expect(asked[0]).not.toContain("Read-back:");
  });
});
