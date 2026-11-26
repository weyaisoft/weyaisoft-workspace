// Problems that are fixed, and tasks the owner put off, leave what Sieve treats as live (found on real use, 2026-11-24:
// the brief carried 162 problems, several worded as open but fixed in merged pull requests, and "Publish to npm" stood
// as outstanding beside the owner's decision to defer publishing; compaction repair handed the same items back as still
// standing). Problems have statuses (open, fixed, retracted; one with none counts as open), tasks a deferred status. The
// reader is shown the live problems and the deferred tasks, so a later pass can settle them; the brief, the brief before
// each owner message and compaction repair keep to what is live. The reader's answers are scripted; what Sieve does with
// them is what is tested, with no special step by the agent.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { readingPrompt, readSegments } from "../src/reading.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let n = 0;

const state = () => join(project, ".sieve", "state");
const stamp = () => ({ uuid: `u${++n}`, timestamp: new Date(Date.UTC(2026, 10, 24, 10, 0, n)).toISOString() });
const owner = (text: string) => ({ type: "user", ...stamp(), message: { role: "user", content: text } });
const agent = (text: string) => ({ type: "assistant", ...stamp(), message: { role: "assistant", content: [{ type: "text", text }] } });
/** The agent runs a command and its output comes back: a tool result in the turn. */
const ran = (command: string, output: string) => [
  { type: "assistant", ...stamp(), message: { role: "assistant", content: [{ type: "tool_use", id: `t${n}`, name: "Bash", input: { command } }] } },
  { type: "user", ...stamp(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${n - 1}`, content: output }] } },
];
const write = (...entries: object[]) => appendFileSync(transcript, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));

const item = (id: string, text: string, status: string, role = "owner") => ({ id, text, status, quote: text, source: { session: "S0", role, at: "2026-11-20T10:00:00.000Z" }, history: [{ at: "2026-11-20T10:00:00.000Z", status, session: "S0" }] });
function seed(content: Record<string, object[]>): void {
  mkdirSync(join(state(), "buckets"), { recursive: true });
  for (const [key, items] of Object.entries(content)) writeFileSync(join(state(), "buckets", `${key}.json`), JSON.stringify({ items }));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const bucket = (key: string): any[] => JSON.parse(readFileSync(join(state(), "buckets", `${key}.json`), "utf8")).items;
const statuses = (key: string) => Object.fromEntries(bucket(key).map((i) => [i.id, i.status]));

const calls: string[] = [];
const proxy =
  (...answers: string[]): Post =>
  async (_url, _headers, body) => {
    calls.push((body as { messages: { content: string }[] }).messages[1]!.content);
    const a = answers.shift();
    return a === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: a } }] } };
  };
const noModel: Post = async () => ({ status: 500, body: null });
const answer = (items: object[], updates: object[] = []) => JSON.stringify({ items, updates, current_state: "" });
const event = (name: string, extra: object = {}, post: Post = noModel, session = "S") =>
  handle({ hook_event_name: name, session_id: session, cwd: project, transcript_path: transcript, ...extra }, env, post);
const stop = (post: Post) => event("Stop", {}, post);
const context = (out: HookOutput) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
const offered = () => readingPrompt(loadConfig(project, env), state(), readSegments(transcript, 0).segments).user.split("Approved read-back items")[0]!;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-lifecycle-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX" };
  calls.length = 0;
  n = 0;
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } }, providers: { anthropic: { models: { a: {} } } }, roles: { batch: { model: "a", effort: null, fallbacks: [] } } }),
  );
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ reading: { runs: 1 } }));
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

const PROBLEMS = [
  item("p-0pen0001", "Relayed messages read as the owner's", "open", "agent"),
  item("p-1egacy01", "Asked about subscriptions without reading the cliproxy docs first", ""),
  item("p-f1xed001", "Compaction repair runs a step late", "fixed", "agent"),
  item("p-retr0001", "The judge times out on long read-backs", "retracted", "agent"),
];
const TASKS = [item("c-0utst001", "Add the CSV export", "outstanding"), item("c-def00001", "Publish to npm", "deferred"), item("c-d0ne0001", "Build the judge", "completed")];

describe("the brief keeps to what is live", () => {
  it("shows open problems (and those filed before problems had statuses), never fixed or retracted ones", async () => {
    seed({ problems_corrections: PROBLEMS });
    const brief = context(await event("SessionStart", { source: "startup" }));
    expect(brief).toContain("Relayed messages read as the owner's");
    expect(brief).toContain("Asked about subscriptions without reading the cliproxy docs first");
    expect(brief).not.toContain("Compaction repair runs a step late");
    expect(brief).not.toContain("The judge times out");
  });

  it("lists a deferred task apart from outstanding work, saying the owner put it off", async () => {
    seed({ commitments_tasks: TASKS });
    const brief = context(await event("SessionStart", { source: "startup" }));
    const outstanding = brief.slice(brief.indexOf("Outstanding work"), brief.search(/\nDeferred/));
    expect(outstanding).toContain("Add the CSV export [c-0utst001]");
    expect(outstanding).not.toContain("Publish to npm");
    expect(brief).toMatch(/Deferred[^\n]*put off by the owner[^\n]*:\n- Publish to npm \[c-def00001\]/);
    expect(brief).not.toContain("Build the judge");
  });

  // #558 (found 2026-11-26): the agent asked twice about #524, which the owner had deferred, because its question stayed
  // "open" in the brief (questions had no deferred status) while the owner's objection settled nothing.
  it("leaves out a question the owner deferred, and marks the agent's own open questions as asked already", async () => {
    seed({
      questions: [
        item("q-defer001", "Does the owner want to go through the parked research now?", "deferred", "agent"),
        item("q-0pen0002", "Should the done check skip uncommitted work?", "open", "agent"),
        item("q-own00003", "How would Sieve do in a new repo?", "open", "owner"),
      ],
    });
    const brief = context(await event("SessionStart", { source: "startup" }));
    expect(brief).not.toContain("parked research");
    expect(brief).toMatch(/Open questions \(the agent's own[^\n]*asked already[^\n]*don't ask[^\n]*again[^\n]*\):\n- Should the done check/);
    expect(brief).toContain("How would Sieve do in a new repo?");
  });

  it("before an owner message, says which items shown before are no longer live, and how", async () => {
    seed({ problems_corrections: [PROBLEMS[0]!, PROBLEMS[1]!], commitments_tasks: [TASKS[0]!, item("c-pub00001", "Publish 0.2.0 to npm", "outstanding")] });
    await event("SessionStart", { source: "startup" });
    // A later pass settles one problem and the owner puts a task off.
    seed({ problems_corrections: [{ ...PROBLEMS[0]!, status: "fixed" }, PROBLEMS[1]!], commitments_tasks: [TASKS[0]!, item("c-pub00001", "Publish 0.2.0 to npm", "deferred")] });
    const next = context(await event("UserPromptSubmit", { prompt: "go on" }));
    expect(next).toMatch(/No longer live[^\n]*:\n(?:- [^\n]*\n)*- Relayed messages read as the owner's \[p-0pen0001\] \(now fixed\)/);
    expect(next).toMatch(/Deferred[^\n]*:\n- Publish 0\.2\.0 to npm \[c-pub00001\]/);
    expect(next).not.toContain("Asked about subscriptions"); // unchanged: shown once already
    expect(next).not.toContain("Add the CSV export");
    // Said once.
    expect(context(await event("UserPromptSubmit", { prompt: "and?" }))).toBe("");
  });
});

describe("compaction repair keeps to what is live", () => {
  it("asks the summary to keep open problems by id, not fixed ones or deferred tasks", async () => {
    seed({ problems_corrections: PROBLEMS, commitments_tasks: TASKS });
    const text = String((await event("PreCompact", { trigger: "auto", custom_instructions: null })).plain ?? "");
    expect(text).toContain("[p-0pen0001]");
    expect(text).toContain("[p-1egacy01]");
    expect(text).toContain("[c-0utst001]");
    for (const id of ["p-f1xed001", "p-retr0001", "c-def00001", "c-d0ne0001"]) expect(text).not.toContain(id);
  });

  it("never hands back a fixed problem or a deferred task as dropped and still standing", async () => {
    seed({ problems_corrections: PROBLEMS, commitments_tasks: TASKS });
    await event("PreCompact", { trigger: "auto" });
    await event("SessionStart", { source: "compact" });
    await event("PostCompact", { trigger: "auto", compact_summary: "We are adding the CSV export." });
    const lost = (JSON.parse(readFileSync(join(state(), "S", "compaction.json"), "utf8")) as { dropped: { id: string }[] }).dropped.map((d) => d.id);
    expect(lost).toContain("p-0pen0001");
    for (const id of ["p-f1xed001", "p-retr0001", "c-def00001"]) expect(lost).not.toContain(id);
  });
});

describe("the reader can settle problems and defer tasks", () => {
  it("is shown the live problems (open or with no status yet) and the deferred tasks, with the statuses they take", () => {
    seed({ problems_corrections: PROBLEMS, commitments_tasks: TASKS });
    write(owner("hello"));
    const list = offered();
    expect(list).toContain("p-0pen0001 (problems_corrections, open)");
    expect(list).toContain("p-1egacy01 (problems_corrections, open)");
    expect(list).toContain("c-def00001 (commitments_tasks, deferred)");
    expect(list).not.toContain("p-f1xed001");
    expect(list).not.toContain("p-retr0001");
    const system = readingPrompt(loadConfig(project, env), state(), readSegments(transcript, 0).segments).system;
    expect(system).toMatch(/problems_corrections \(statuses: open, fixed, retracted\)/);
    expect(system).toMatch(/commitments_tasks \(statuses: outstanding, completed, dropped, deferred\)/);
    // #558: a question can be deferred, and the reader is told when, and that a deferral is no commitment to ask again.
    expect(system).toMatch(/questions \(statuses: open, answered, needs_revisiting, deferred\)/);
    expect(system).toMatch(/question[^.]*"deferred"/);
    expect(system).toMatch(/not a commitment[^.]*ask/i);
  });

  it("files a new problem as open, also when the reader gives it no status", async () => {
    write(owner("You pushed to main again. And the build broke on Windows."));
    await stop(
      proxy(
        answer([
          { bucket: "problems_corrections", text: "Pushed to main", status: "", source: "O1", quote: "You pushed to main again" },
          { bucket: "problems_corrections", text: "The build broke on Windows", status: "open", source: "O1", quote: "the build broke on Windows" },
        ]),
      ),
    );
    expect(bucket("problems_corrections").map((p) => p.status)).toEqual(["open", "open"]);
  });

  it("settles a problem as fixed from the owner's words, or the agent's when a tool result in its turn shows it", async () => {
    seed({ problems_corrections: [item("p-aaaa0001", "Relayed messages read as the owner's", "open", "agent"), item("p-aaaa0002", "Compaction repair runs a step late", "", "agent"), item("p-aaaa0003", "The tie-break files one thing twice", "open", "agent")] });
    write(owner("The relayed-message bug is gone now, I checked."), agent("Merging the repair fix."), ...ran("gh pr merge 458 --merge", "Merged pull request #458"), agent("PR #458 is merged: compaction repair is no longer a step late."));
    await stop(
      proxy(
        answer(
          [],
          [
            { id: "p-aaaa0001", status: "fixed", source: "O1", quote: "The relayed-message bug is gone now" },
            { id: "p-aaaa0002", status: "fixed", source: "A2", quote: "compaction repair is no longer a step late" },
          ],
        ),
      ),
    );
    expect(statuses("problems_corrections")).toEqual({ "p-aaaa0001": "fixed", "p-aaaa0002": "fixed", "p-aaaa0003": "open" });
    const repaired = bucket("problems_corrections").find((p) => p.id === "p-aaaa0002");
    expect(repaired.history.map((h: { status: string }) => h.status)).toEqual(["", "fixed"]);
  });

  it("does not take the agent's word alone that a problem is fixed: with no tool result in its turn it stays open", async () => {
    seed({ problems_corrections: [item("p-bbbb0001", "The brief carries stale problems", "open", "agent")] });
    write(owner("Where are we?"), agent("That stale-problems fault is fixed now, I believe."));
    await stop(proxy(answer([], [{ id: "p-bbbb0001", status: "fixed", source: "A1", quote: "That stale-problems fault is fixed now" }])));
    expect(statuses("problems_corrections")).toEqual({ "p-bbbb0001": "open" });
  });

  it("defers a task when the owner puts it off, in other wordings, and only from the owner's words", async () => {
    seed({
      commitments_tasks: [item("c-cccc0001", "Publish to npm", "outstanding"), item("c-cccc0002", "Write the release notes", "outstanding"), item("c-cccc0003", "Set up the nightly run", "outstanding")],
    });
    write(owner("Let's hold off on publishing for now."), owner("The release notes can wait until next month."), agent("I'll leave the nightly run until later."));
    await stop(
      proxy(
        answer(
          [],
          [
            { id: "c-cccc0001", status: "deferred", source: "O1", quote: "hold off on publishing for now" },
            { id: "c-cccc0002", status: "deferred", source: "O2", quote: "The release notes can wait until next month" },
            { id: "c-cccc0003", status: "deferred", source: "A1", quote: "I'll leave the nightly run until later" },
          ],
        ),
      ),
    );
    expect(statuses("commitments_tasks")).toEqual({ "c-cccc0001": "deferred", "c-cccc0002": "deferred", "c-cccc0003": "outstanding" });
    const brief = context(await event("SessionStart", { source: "startup" }, noModel, "S2"));
    expect(brief.slice(brief.indexOf("Outstanding work"))).toMatch(/Outstanding work[^\n]*:\n- Set up the nightly run/);
    expect(brief).toMatch(/Deferred[^\n]*:\n- Publish to npm \[c-cccc0001\]/);
  });

  it("takes a deferred task up again only from the owner's words; a new task filed as deferred from the agent's is outstanding", async () => {
    seed({ commitments_tasks: [item("c-dddd0001", "Publish to npm", "deferred"), item("c-dddd0002", "Write the release notes", "deferred")] });
    write(owner("OK, publish it now."), agent("I'll get the release notes done too, and I'll put the docs site off for later."));
    await stop(
      proxy(
        answer(
          [{ bucket: "commitments_tasks", text: "Build the docs site", status: "deferred", who: "agent", source: "A1", quote: "I'll put the docs site off for later" }],
          [
            { id: "c-dddd0001", status: "outstanding", source: "O1", quote: "publish it now" },
            { id: "c-dddd0002", status: "outstanding", source: "A1", quote: "I'll get the release notes done too" },
          ],
        ),
      ),
    );
    const tasks = Object.fromEntries(bucket("commitments_tasks").map((i) => [i.text, i.status]));
    expect(tasks).toEqual({ "Publish to npm": "outstanding", "Write the release notes": "deferred", "Build the docs site": "outstanding" });
  });
});
