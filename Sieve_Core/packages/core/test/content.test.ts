// Approving the work isn't approving what it says (owner, 2026-11-25, r-f4d1eec9). Found live: the owner confirmed a
// read-back item "Write the design first, nothing built. I'll write docs/design/visual-atlas.md ... It will cover:
// <topics>", and the agent wrote the design, choosing its placement, core changes and experiments itself, then only
// summarised it. The owner never had a read-back of what the design proposed. Now, when a change was made for an item
// that approves writing a design, plan, proposal or the like, its content must come back to the owner as its own
// read-back: at the end of the turn (a foreground Stop part sends the turn back until it is put to them) and before a
// merge (a pull request carrying it is stopped until a read-back naming it is confirmed after its last change).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { itemId } from "../src/ids.js";
import { readChanges } from "../src/parts/changes.js";
import { unreviewed, writesProposal } from "../src/parts/content.js";

let proj: string;
let env: NodeJS.ProcessEnv;
const state = () => join(proj, ".sieve", "state");
const stop = (reply: string, post?: Post, transcript = join(proj, "none.jsonl")) =>
  handle({ hook_event_name: "Stop", session_id: "S", cwd: proj, transcript_path: transcript, last_assistant_message: reply, stop_hook_active: false }, env, post, { foreground: true });
/** A transcript whose current turn began with the owner's message at `at`. */
function turnBegan(at: string): string {
  const path = join(proj, "t.jsonl");
  const lines = [
    { type: "user", timestamp: "2026-11-25T09:00:00.000Z", message: { role: "user", content: "write the design" } },
    { type: "assistant", timestamp: "2026-11-25T09:01:00.000Z", message: { role: "assistant", content: [{ type: "text", text: "Written." }] } },
    { type: "user", timestamp: at, message: { role: "user", content: "now fix the hold" } },
    { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "text", text: "Fixed." }] } },
  ];
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return path;
}
const judgeRole = () =>
  writeFileSync(
    join(proj, ".sieve", "config", "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { j: {} } } },
      roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
    }),
  );
let asked: string[];
let itemsAsked: string[];
/**
 * The judge: its verdict on whether a read-back put the work's content to the owner, and on whether an item asks for a
 * document of the agent's own choices (PROPOSAL, unless the item contains one of `notWriting`).
 */
const judge =
  (verdict: "CONTENT" | "WORK", notWriting: string[] = []): Post =>
  async (_url, _headers, body) => {
    const [system, user] = (body as { messages: { content: string }[] }).messages.map((m) => m.content);
    if (/put the content of a piece of\s+written work/.test(system!)) asked.push(user!);
    if (/asks an AI agent to write a document/.test(system!)) {
      itemsAsked.push(user!);
      return { status: 200, body: { choices: [{ message: { content: notWriting.some((n) => user!.includes(n)) ? "OTHER | builds a check" : "PROPOSAL | a design to write" } }] } };
    }
    return { status: 200, body: { choices: [{ message: { content: /written work/.test(system!) ? `${verdict} | judged` : "none" } }] } };
  };
const call = (post: Post) => ({ deadlineMs: 60_000, home: env.HOME!, host: "BOX", post });
const sentBack = (out: HookOutput) => (out.decision === "block" ? String(out.reason ?? "") : "");

const DESIGN_AT = "2026-11-25T15:42:45.998Z";
const DESIGN_RB =
  "Read-back:\n1. **The scope is all three jobs.** Your words: \"all of them\".\n2. **Write the design first, nothing built.** I'll write `docs/design/visual-atlas.md` in a worktree as a pull request for you to read. It will cover: visual units, links, diffs.\nConfirm?";
function confirmed(session: string, readback: string, at: string): void {
  mkdirSync(join(state(), session), { recursive: true });
  writeFileSync(join(state(), session, "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "confirm", at }] }));
}
function change(session: string, id: string, at: string, path: string, item: { readback_at: string; number: number; text: string }): void {
  mkdirSync(join(state(), session), { recursive: true });
  const line = {
    at,
    head: "h",
    session,
    id,
    tool: "Write",
    ok: true,
    files: [{ path, status: "A" }],
    for: { readback_at: item.readback_at, how: "description", items: [{ id: itemId(session, item.readback_at, item.number), number: item.number, text: item.text }] },
  };
  writeFileSync(join(state(), session, "changes.jsonl"), `${JSON.stringify(line)}\n`, { flag: "a" });
}
const ITEM2 = { readback_at: DESIGN_AT, number: 2, text: "Write the design first, nothing built. I'll write `docs/design/visual-atlas.md` in a worktree as a pull request for you to read. It will cover: visual units, links, diffs." };

beforeEach(() => {
  proj = mkdtempSync(join(tmpdir(), "sieve-content-"));
  mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
  env = { SIEVE_HOME: join(proj, "sieve-home"), HOME: join(proj, "home"), SIEVE_HOSTNAME: "BOX" };
  // Written before the changes, so the records rules count them.
  mkdirSync(state(), { recursive: true });
  writeFileSync(join(state(), "records-baseline.json"), JSON.stringify({ at: "2026-11-25T00:00:00.000Z" }));
  // The other Stop checks are tested on their own; here only this rule speaks.
  rules([]);
  asked = [];
  itemsAsked = [];
});
const OTHERS = [{ id: "done_means_checked", enabled: false }, { id: "no_false_attribution", enabled: false }];
const rules = (extra: object[]) => writeFileSync(join(proj, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [...OTHERS, ...extra] }));
afterEach(() => rmSync(proj, { recursive: true, force: true }));

describe("which approved items approve writing something whose content is a choice", () => {
  it("items that approve writing or revising a design, plan, proposal, spec or research, in several wordings", () => {
    const config = loadConfig(proj, env);
    for (const text of [
      ITEM2.text,
      "Revise the research and proposal around the whole system, not a Sieve laws extension.",
      "Analyse first, then revise the design. I'll rewrite `docs/design/visual-atlas.md` on PR #527.",
      "Draft a migration plan for the database move.",
      "Put together a proposal for the new billing flow in docs/billing.md.",
      "Write up the spec for the export API.",
    ])
      expect(writesProposal(config, text), text).toBe(true);
  });

  it("not items that approve doing something, merging or publishing a document", () => {
    const config = loadConfig(proj, env);
    for (const text of [
      "Fix the hold, test first, in its own pull request.",
      "Publish 0.2.1 of all three packages from main.",
      "Merge PR #527 (the visual identity design doc, design only).",
      "Restart the owner's app on the new code.",
      "Drop Evo_Auth and Synapse_HUD from the research.",
      // Found live at the first Stop after #528: "run ... brief" read a guard item as writing a brief.
      "Group 7: a guard that stops a sub-agent or delegate run in the foreground when other agents run alongside it or its brief is long work, telling the agent to run it in the background",
      "Run the tests and brief me on what failed.",
      "Run the benchmark against the plan's targets.",
    ])
      expect(writesProposal(config, text), text).toBe(false);
  });

  it("an item that only talks about designs, which the judge finds doesn't ask for one to be written, isn't counted (found live: the item that built this rule)", async () => {
    judgeRole();
    const config = loadConfig(proj, env);
    const builds = [
      "Approving the work isn't approving its content. When a read-back item approves writing a design, plan or proposal, writing it is allowed, but its choices must come back to you as their own read-back before anything is merged or acted on. Sieve enforces this, test first, in its own PR.",
      "Stop agents writing a plan without the owner's read-back: a check before the merge.",
    ];
    const at = "2026-11-25T12:00:00.000Z";
    builds.forEach((text, n) => change("S", `toolu_b${n}`, `2026-11-25T12:1${n}:00.000Z`, `packages/core/src/parts/c${n}.ts`, { readback_at: at, number: n + 1, text }));
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    const open = await unreviewed(config, state(), readChanges(state()), [], call(judge("WORK", ["Approving the work", "Stop agents writing"])));
    expect(open.map((g) => g.files)).toEqual([["docs/design/visual-atlas.md"]]);
    expect(itemsAsked).toHaveLength(3);
    // Each item is asked once: the answer is kept.
    await unreviewed(config, state(), readChanges(state()), [], call(judge("WORK", ["Approving the work", "Stop agents writing"])));
    expect(itemsAsked).toHaveLength(3);
  });
});

describe("at the end of a turn", () => {
  it("a turn that wrote a design for such an item is sent back until its content is put to the owner (the live case)", async () => {
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    const out = sentBack(await stop("The design is up for you to read as PR #527. What it proposes: an extension, five core changes, seven experiments."));
    expect(out).toContain("Sieve (content_readback:");
    expect(out).toContain("docs/design/visual-atlas.md");
    expect(out).toMatch(/its own read-back/);
  });

  it("goes through when the reply is a read-back of the content naming the document", async () => {
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    const reply = "Read-back:\n1. **The design in `visual-atlas.md`: an extension `visual`, off by default.** Approving this will: accept that placement.\nConfirm?";
    expect(sentBack(await stop(reply))).toBe("");
  });

  it("goes through when a read-back naming the document, which the judge finds put its content to the owner, was confirmed after its last change", async () => {
    judgeRole();
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    confirmed("T", "Read-back:\n1. **Accept the design in docs/design/visual-atlas.md as written.** Approving this will: settle it.\nConfirm?", "2026-11-25T16:30:00.000Z");
    expect(sentBack(await stop("Noted.", judge("CONTENT")))).toBe("");
    expect(asked[0]).toContain("Accept the design in docs/design/visual-atlas.md");
    expect(asked[0]).toContain("Write the design first");
  });

  it("not when that read-back only approved editing it (found live on #524: a read-back about two references named the pull request)", async () => {
    judgeRole();
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    confirmed("T", "Read-back:\n1. **PStack and tstack are references only.** Approving this will: edit two sections of visual-atlas.md on PR #527.\nConfirm?", "2026-11-25T16:30:00.000Z");
    expect(sentBack(await stop("Edited.", judge("WORK")))).toContain("Sieve (content_readback:");
  });

  it("with no model to judge, a read-back that names the document doesn't count as reviewing its content", async () => {
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    confirmed("T", "Read-back:\n1. **Accept the design in docs/design/visual-atlas.md as written.**\nConfirm?", "2026-11-25T16:30:00.000Z");
    expect(sentBack(await stop("Noted."))).toContain("Sieve (content_readback:");
  });

  it("a commitment to write one counts too (found live on #524: the revision was committed naming a commitment)", async () => {
    change("S", "toolu_9", "2026-11-25T14:40:00.000Z", "docs/research/law-driven/05-end-to-end-workflow.md", { readback_at: "", number: 0, text: "Revisit the research and proposal around the whole end-to-end system" });
    expect(sentBack(await stop("The revised research is pushed."))).toContain("05-end-to-end-workflow.md");
  });

  it("not for a change made for an item that approves doing something", async () => {
    const at = "2026-11-25T12:00:00.000Z";
    confirmed("S", "Read-back:\n1. **Fix the hold, test first, in its own pull request.** Approving this will: change readback.ts.\nConfirm?", at);
    change("S", "toolu_2", "2026-11-25T12:10:00.000Z", "packages/core/src/parts/readback.ts", { readback_at: at, number: 1, text: "Fix the hold, test first, in its own pull request." });
    expect(sentBack(await stop("The hold is fixed."))).toBe("");
  });

  it("once per document version: the agent's answer then goes through", async () => {
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    expect(sentBack(await stop("The design is up."))).not.toBe("");
    expect(sentBack(await stop("The design is up."))).toBe("");
    // A later change to it asks again.
    change("S", "toolu_3", "2026-11-25T16:00:00.000Z", "docs/design/visual-atlas.md", ITEM2);
    expect(sentBack(await stop("Revised."))).not.toBe("");
  });

  it("only work written in this turn: work from an earlier turn waits for the merge check (found live at the first Stop after #528, which sent back two days of work)", async () => {
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    expect(sentBack(await stop("The hold is fixed.", undefined, turnBegan("2026-11-25T16:30:00.000Z")))).toBe("");
    // Written in this turn: sent back.
    change("S", "toolu_3", "2026-11-25T16:40:00.000Z", "docs/design/visual-atlas.md", ITEM2);
    expect(sentBack(await stop("Revised.", undefined, turnBegan("2026-11-25T16:30:00.000Z")))).toContain("visual-atlas.md");
  });

  it("switched off with the rule", async () => {
    rules([{ id: "content_readback", enabled: false }]);
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    expect(sentBack(await stop("The design is up."))).toBe("");
  });
});

describe("before a merge", () => {
  it("a pull request's changes made for such an item are unreviewed until a read-back of its content, naming the document or the pull request, is confirmed after them", async () => {
    judgeRole();
    const config = loadConfig(proj, env);
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    const changes = readChanges(state());
    const first = await unreviewed(config, state(), changes, ["527"], call(judge("CONTENT")));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ files: ["docs/design/visual-atlas.md"], item: expect.stringContaining("Write the design first") });
    // A read-back naming the pull request, confirmed afterwards, that the judge finds put its content: reviewed.
    confirmed("T", "Read-back:\n1. **Accept the design on PR #527, items 1 to 9.** Approving this will: merge it.\nConfirm?", "2026-11-25T17:00:00.000Z");
    expect(await unreviewed(config, state(), changes, ["527"], call(judge("CONTENT")))).toEqual([]);
  });

  // #554, found by the confirmations audit: the owner's "merge it" on the visual design's pull request was stopped by
  // this check, then a shorter content read-back was asked for again ("how many times do I need to confirm this"). The
  // owner's clear orders are filed (readback.fileOrder) and are now read as approvals too: one after the work's last
  // change that names it and that the judge finds accepts its content as it stands (merge it, build from it) reviews it.
  it("the owner's clear order to merge or build it, after its last change and naming it, reviews it; an order asking for something else doesn't", async () => {
    judgeRole();
    const config = loadConfig(proj, env);
    confirmed("S", DESIGN_RB, DESIGN_AT);
    change("S", "toolu_1", "2026-11-25T15:44:28.131Z", "docs/design/visual-atlas.md", ITEM2);
    const changes = readChanges(state());
    const order = (id: string, quote: string, at: string) => ({
      id,
      text: `The owner's order: "${quote}", answering the agent's "The design is on PR #527 (docs/design/visual-atlas.md). Merge it?"`,
      status: "outstanding",
      quote,
      who: "agent",
      author: "owner",
      source: { session: "S", role: "owner", at },
      history: [],
    });
    const orders = (...items: object[]) => {
      mkdirSync(join(state(), "buckets"), { recursive: true });
      writeFileSync(join(state(), "buckets", "commitments_tasks.json"), JSON.stringify({ items }));
    };
    const ordersJudge = (verdict: "ACCEPTS" | "OTHER"): Post => async (url, headers, body) => {
      const [system, user] = (body as { messages: { content: string }[] }).messages.map((m) => m.content);
      if (/owner's\s+order/i.test(system!) && /accepts/i.test(system!)) {
        asked.push(user!);
        return { status: 200, body: { choices: [{ message: { content: `${verdict} | judged` } }] } };
      }
      return judge("WORK")(url, headers, body);
    };
    orders(order("c-11111111", "put the design to me as a read-back first", "2026-11-25T17:00:00.000Z"));
    expect(await unreviewed(config, state(), changes, ["527"], call(ordersJudge("OTHER")))).toHaveLength(1);
    expect(asked.at(-1)).toContain("put the design to me as a read-back first");
    orders(order("c-22222222", "merge it", "2026-11-25T17:05:00.000Z"));
    expect(await unreviewed(config, state(), changes, ["527"], call(ordersJudge("ACCEPTS")))).toEqual([]);
    // Before the last change, it reviews nothing; with no model, nothing either.
    orders(order("c-33333333", "merge it", "2026-11-25T15:40:00.000Z"));
    expect(await unreviewed(config, state(), changes, ["527"], call(ordersJudge("ACCEPTS")))).toHaveLength(1);
    orders(order("c-44444444", "build it", "2026-11-25T18:00:00.000Z"));
    expect(await unreviewed(config, state(), changes, ["527"], null)).toHaveLength(1);
  });

  it("a read-back confirmed before the document's last change doesn't review the later version", async () => {
    judgeRole();
    const config = loadConfig(proj, env);
    confirmed("S", DESIGN_RB, DESIGN_AT);
    confirmed("T", "Read-back:\n1. **Accept the design in docs/design/visual-atlas.md.** Approving this will: settle it.\nConfirm?", "2026-11-25T15:50:00.000Z");
    change("S", "toolu_1", "2026-11-25T16:10:00.000Z", "docs/design/visual-atlas.md", ITEM2);
    expect(await unreviewed(config, state(), readChanges(state()), [], call(judge("CONTENT")))).toHaveLength(1);
    expect(asked).toEqual([]);
  });
});
