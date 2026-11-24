// Decisions tied to the work that carried them out (owner, 2026-11-24, read-back items r-ed6e39db and r-a929203d): a
// decision reported in the agent's words takes the recorded changes of the turn it was said in, after the reading pass at
// every Stop, with nothing asked of the agent; `sieve tie-old` does the same for decisions filed before, from each
// session's transcript. Found on this repo's records: 55 of 60 current decisions reached no code.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run as cli } from "../../cli/src/sieve.js";
import { decisionTurn, promptTimes, transcriptMessages } from "../src/decision-work.js";
import { handle } from "../src/hook.js";
import type { Post } from "../src/models.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
const root = () => join(project, ".sieve", "state");
const T = (s: number) => `2026-11-23T10:00:${String(s).padStart(2, "0")}.000Z`;

const owner = (uuid: string, at: string, text: string) => ({ type: "user", uuid, timestamp: at, message: { role: "user", content: text } });
const agent = (uuid: string, at: string, text: string) => ({ type: "assistant", uuid, timestamp: at, message: { role: "assistant", content: [{ type: "text", text }] } });
const toolResult = (uuid: string, at: string) => ({ type: "user", uuid, timestamp: at, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "ok" }] } });
const lines = (entries: object[]) => entries.map((e) => `${JSON.stringify(e)}\n`).join("");

/** A recorded change in session S: work unless `extra` says it is a pull or a note. */
const change = (id: string, at: string, extra: object = {}) => ({ id, at, tool: "Edit", ok: true, input: "", before: "a", after: "b", files: [{ path: `src/${id}.ts`, status: "M" }], diff: `+${id}`, ...extra });
function changes(session: string, list: object[]): void {
  mkdirSync(join(root(), session), { recursive: true });
  writeFileSync(join(root(), session, "changes.jsonl"), lines(list));
}
const decisions = () => JSON.parse(readFileSync(join(root(), "buckets", "decisions.json"), "utf8")).items as { id: string; text: string; work?: { changes: string[]; from: string | null; to: string } }[];

function layer(): void {
  const dir = join(project, ".sieve", "config");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {} } } },
      roles: { batch: { model: "a", effort: null, fallbacks: [] } },
    }),
  );
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ reading: { runs: 1 } }));
}
const proxy =
  (answer: object): Post =>
  async () => ({ status: 200, body: { choices: [{ message: { content: JSON.stringify(answer) } }] } });

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-decision-work-"));
  transcript = join(project, "S.jsonl");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX" };
  layer();
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

// The owner asks at 01; the agent edits (02: work; 03: a pull, no one's work) and reports at 05; the owner asks again
// at 06 and the agent edits at 07. A change at 00 came before the turn.
const TURN = [
  owner("u1", T(1), "make sieve stop edits made through the shell"),
  toolResult("u2", T(2)),
  agent("u3", T(5), "Done: Sieve now stops any command that edits a file, and points to the edit tools."),
  owner("u4", T(6), "thanks, now the docs"),
  agent("u5", T(8), "Docs updated."),
];
const CHANGES = [change("c0", T(0)), change("c1", T(2)), change("c2", T(3), { pull: { from: "a", to: "b" } }), change("c3", T(7))];
const FILED = {
  items: [
    { bucket: "decisions", text: "Sieve stops any command that edits a file", status: "current", source: "A1", quote: "Sieve now stops any command that edits a file" },
    { bucket: "decisions", text: "Make Sieve stop shell edits", status: "current", source: "O1", quote: "make sieve stop edits made through the shell" },
  ],
  updates: [],
  current_state: "",
};

describe("a decision in the agent's words takes the changes of the turn it was said in", () => {
  it("at Stop, after the reading pass files it, with nothing asked of the agent", async () => {
    writeFileSync(transcript, lines(TURN));
    changes("S", CHANGES);
    await handle({ hook_event_name: "Stop", session_id: "S", transcript_path: transcript, cwd: project }, env, proxy(FILED));
    const [mine, theirs] = decisions();
    expect(mine!.text).toBe("Sieve stops any command that edits a file");
    // only the turn's work: not the change before it, not the pull, not the next turn's
    expect(mine!.work).toEqual({ changes: ["c1"], how: "turn", from: T(1), to: T(5) });
    // the owner's words, with no read-back behind them: the work done after them, up to the owner's next message
    expect(theirs!.work).toEqual({ changes: ["c1"], how: "turn", from: T(1), to: T(6) });
  });

  it("an owner's decision is placed only once their next message exists, and one reached through a read-back item never by turn", async () => {
    writeFileSync(transcript, lines(TURN.slice(0, 3)));
    changes("S", CHANGES);
    const filed = {
      items: [
        FILED.items[1],
        { bucket: "decisions", text: "Stop shell edits", status: "current", source: "A1", quote: "Sieve now stops any command that edits a file" },
      ],
      updates: [],
      current_state: "",
    };
    await handle({ hook_event_name: "Stop", session_id: "S", transcript_path: transcript, cwd: project }, env, proxy(filed));
    expect(decisions()[0]!.work).toBeUndefined(); // the owner hasn't spoken again: the turn isn't over
    expect(decisions()[1]!.work).toMatchObject({ changes: ["c1"] });
    const file = join(root(), "buckets", "decisions.json");
    const items = decisions();
    (items[0] as Record<string, unknown>).readback_items = [{ id: "r-00000000", readback_at: T(0), number: 1 }];
    writeFileSync(file, JSON.stringify({ items }));
    writeFileSync(transcript, lines(TURN));
    await handle({ hook_event_name: "Stop", session_id: "S", transcript_path: transcript, cwd: project }, env, proxy({ items: [], updates: [], current_state: "" }));
    expect(decisions()[0]!.work).toBeUndefined();
  });

  it("a decision said in a turn that changed nothing is placed with no changes, and not placed again", async () => {
    writeFileSync(transcript, lines([owner("u1", T(1), "what do we do about shell edits?"), agent("u3", T(5), "We'll keep stopping shell edits; nothing to change.")]));
    changes("S", [change("c0", T(0))]);
    await handle(
      { hook_event_name: "Stop", session_id: "S", transcript_path: transcript, cwd: project },
      env,
      proxy({ items: [{ bucket: "decisions", text: "Keep stopping shell edits", status: "current", source: "A1", quote: "We'll keep stopping shell edits" }], updates: [], current_state: "" }),
    );
    expect(decisions()[0]!.work).toEqual({ changes: [], how: "turn", from: T(1), to: T(5) });
  });

  // Found on this repo's records: d-32261283's turn held four pulls and no edit; the work was a delegate's, committed in
  // its worktree and merged, then pulled. The commits a pull brings carry their changes by the commit records.
  it("a pull in the turn brings the changes its commits carry, made in another session", () => {
    writeFileSync(transcript, lines(TURN));
    const turn = [
      { ...change("p1", T(2), { pull: { from: "aaa", to: "ccc" } }), session: "S" },
      { ...change("d1", T(0)), session: "D" },
      { ...change("d2", T(0)), session: "D" },
    ] as never[];
    const links = [
      { at: T(0), session: "D", commit: "bbb", subject: "x", files: [], items: [], changes: ["d1"] },
      { at: T(0), session: "D", commit: "zzz", subject: "y", files: [], items: [], changes: ["d2"] },
    ] as never[];
    const between = (from: string, to: string) => (from === "aaa" && to === "ccc" ? ["ccc", "bbb"] : []);
    const decision = { id: "d-1", text: "x", status: "current", quote: "Sieve now stops any command that edits a file", source: { session: "S", role: "agent", at: T(9) }, history: [] } as never;
    expect(decisionTurn(decision, transcriptMessages(transcript), turn, links, between)).toEqual({ changes: [], how: "turn", from: T(1), to: T(5), brought: ["d1"] });
  });

  // A decision reported in a later turn than its work, naming the pull request that carried it out.
  it("the merged pull requests its words name bring the changes their commits carry; a number with none gives nothing", () => {
    writeFileSync(transcript, lines([owner("u1", T(1), "status?"), agent("u3", T(5), "Ranking fix merged as #443; item 3 is next.")]));
    const links = [{ at: T(0), session: "D", commit: "m443", subject: "x", files: [], items: [], changes: ["w1", "w2"] }] as never[];
    const prs = (pr: number) => (pr === 443 ? ["m443", "c2"] : pr === 3 ? ["old"] : []);
    const decision = { id: "d-1", text: "The ranking fix is merged as #443 (item #3 next)", status: "current", quote: "Ranking fix merged as #443", source: { session: "S", role: "agent", at: T(9) }, history: [] } as never;
    expect(decisionTurn(decision, transcriptMessages(transcript), [], links, () => [], prs)).toEqual({ changes: [], how: "turn", from: T(1), to: T(5), prs: [443], named: ["w1", "w2"] });
  });

  it("the user's own messages bound a turn: not a tool's result, a compaction summary, a meta entry or a sub-agent's prompt", () => {
    writeFileSync(
      transcript,
      lines([
        owner("u1", T(1), "first"),
        toolResult("u2", T(2)),
        { ...owner("u3", T(3), "This session is being continued from a previous conversation"), isCompactSummary: true },
        { ...owner("u4", T(4), "<system-reminder>x</system-reminder>"), isMeta: true },
        { ...owner("u5", T(5), "sub-agent brief"), isSidechain: true },
        { type: "user", uuid: "u6", timestamp: T(6), message: { role: "user", content: [{ type: "text", text: "second, with an image" }] } },
      ]),
    );
    expect(promptTimes(transcript)).toEqual([T(1), T(6)]);
  });
});

describe("sieve tie-old places the decisions filed before, from each session's transcript", () => {
  it("finds the session's transcript under Claude Code's projects folder and records the turn's changes", async () => {
    const dir = join(project, "home", ".claude", "projects", "D--some-project");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "S.jsonl"), lines(TURN));
    changes("S", CHANGES);
    mkdirSync(join(root(), "buckets"), { recursive: true });
    const old = (id: string, role: string, said_at?: string, quote = id) => ({ id, text: id, status: "current", quote, source: { session: "S", role, at: T(9), ...(said_at ? { said_at } : {}) }, history: [] });
    writeFileSync(
      join(root(), "buckets", "decisions.json"),
      JSON.stringify({
        items: [
          old("d-11111111", "agent", T(5)),
          old("d-22222222", "owner", T(1)),
          // filed before items kept when their words were said: found by its exact words in the session's transcript
          old("d-33333333", "agent", undefined, "Sieve now stops any  command that edits a file"),
          old("d-44444444", "agent", undefined, "words nobody said"),
        ],
      }),
    );
    const out: string[] = [];
    expect(await cli(["tie-old", "--project", project], env, (l) => out.push(l))).toBe(0);
    expect(out.join("\n")).toContain("3 decisions placed in the turn they were said in, 3 of them with recorded changes");
    const [agentSaid, ownerSaid, byWords, notFound] = decisions();
    expect(agentSaid!.work).toEqual({ changes: ["c1"], how: "turn", from: T(1), to: T(5) });
    expect(ownerSaid!.work).toEqual({ changes: ["c1"], how: "turn", from: T(1), to: T(6) });
    expect(byWords!.work).toEqual({ changes: ["c1"], how: "turn", from: T(1), to: T(5) });
    expect(notFound!.work).toBeUndefined();
    // safe to run again: nothing is placed twice
    const again: string[] = [];
    await cli(["tie-old", "--project", project], env, (l) => again.push(l));
    expect(again.join("\n")).toContain("0 decisions placed");
  });
});
