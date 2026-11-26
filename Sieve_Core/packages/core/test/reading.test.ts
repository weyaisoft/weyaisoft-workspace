// The reading pass at Stop (part 3; owner, 2026-11-20): a model (the batch role, through the cliproxy) reads what was
// said since the last pass into the buckets. Every item carries the exact words it came from, and an item whose words
// aren't there is dropped. It runs in the background; a failure is announced and the same text is read next time.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { itemId } from "../src/parts/readback.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let calls: { model: string; user: string; system: string }[];

let entryCount = 0;
function said(...entries: [string, string][]): void {
  const lines = entries.map(([who, text]) => {
    const n = ++entryCount;
    const stamp = { uuid: `u${n}`, timestamp: `2026-11-23T10:00:${String(n).padStart(2, "0")}.000Z` };
    return who === "owner"
      ? { type: "user", ...stamp, message: { role: "user", content: text } }
      : { type: "assistant", ...stamp, message: { role: "assistant", content: [{ type: "text", text }] } };
  });
  appendFileSync(transcript, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
}

function layer(): void {
  const dir = join(project, ".sieve", "config");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {}, b: {} } } },
      roles: { batch: { model: "a", effort: null, fallbacks: [{ model: "b", effort: null }] } },
    }),
  );
  // These tests are about what one reading does (its calls, in order, and its answers); reading each piece twice, the
  // default since 2026-11-24 (S59), is tested in "reading each piece twice" below.
  writeFileSync(join(dir, "settings.json"), JSON.stringify(ONE_READING));
}
const ONE_READING = { reading: { runs: 1 } };

/** A cliproxy whose models answer in turn from the list: text, or an HTTP status. */
const proxy =
  (...answers: (string | number)[]): Post =>
  async (_url, _headers, body) => {
    const b = body as { model: string; messages: { content: string }[] };
    calls.push({ model: b.model, user: b.messages[1]!.content, system: b.messages[0]!.content });
    const answer = answers.shift();
    if (answer === undefined || typeof answer === "number") return { status: answer ?? 500, body: null };
    return { status: 200, body: { choices: [{ message: { content: answer } }] } };
  };

const stop = (post: Post) => handle({ hook_event_name: "Stop", session_id: "S", transcript_path: transcript, cwd: project }, env, post);
const bucket = (key: string) => JSON.parse(readFileSync(join(project, ".sieve", "state", "buckets", `${key}.json`), "utf8")).items;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-reading-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX" };
  calls = [];
  layer();
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

const ITEMS = {
  items: [
    { bucket: "decisions", text: "Use Redis for the cache", status: "current", source: "O1", quote: "use redis for the cache" },
    { bucket: "commitments_tasks", text: "Add the cache module with tests", status: "outstanding", source: "A1", quote: "I'll add the cache module" },
    { bucket: "questions", text: "Should reports.py be renamed?", status: "open", source: "A1", quote: "Should I rename reports.py?" },
  ],
  updates: [],
  current_state: "Redis chosen for the cache; the module is next.",
};

describe("the reading pass", () => {
  it("files what was said into the buckets, each item with its source and exact words", async () => {
    said(["owner", "ok use redis for the cache"], ["agent", "I'll add the cache module and its tests. Should I rename reports.py?"]);
    const out = await stop(proxy(JSON.stringify(ITEMS)));
    expect(out.systemMessage).toBeUndefined();
    expect(bucket("decisions")[0]).toMatchObject({ text: "Use Redis for the cache", status: "current", quote: "use redis for the cache", source: { session: "S", role: "owner" } });
    expect(bucket("commitments_tasks")[0]).toMatchObject({ status: "outstanding", source: { role: "agent" } });
    expect(bucket("questions")[0].id).toMatch(/^q-/);
    expect(bucket("current_state")[0]).toMatchObject({ text: "Redis chosen for the cache; the module is next." });
    expect(calls[0]!.user).toContain("[O1] ok use redis for the cache");
    expect(calls[0]!.user).toContain("[A1] I'll add the cache module");
  });

  // Found live (2026-11-21): the agent's suggestion that the owner may revoke a token was filed as the agent's work,
  // because whose task it is was taken from who said it.
  // The exact chain (2026-11-23, item 2 of the approved plan): each item records the message it came from (its id and
  // when it was said, not when the pass ran), and an item that carries out a confirmed read-back's item is tied to
  // that item's id, so the changes and code tied to the item can be found by lookup. The reference's C8 lesson: tie to
  // what governed the work, exactly, and keep broad words ("merge it") from spreading to everything.
  it("records the message each item came from: its id and when it was said", async () => {
    said(["owner", "ok use redis for the cache"], ["agent", "I'll add the cache module and its tests. Should I rename reports.py?"]);
    await stop(proxy(JSON.stringify(ITEMS)));
    const decision = bucket("decisions")[0];
    expect(decision.source.message).toBe(`u${entryCount - 1}`);
    expect(decision.source.said_at).toBe(`2026-11-23T10:00:${String(entryCount - 1).padStart(2, "0")}.000Z`);
  });

  it("ties an item to the confirmed read-back item it carries out, and not on a few words", async () => {
    const readback = "Read-back:\n1. Use Redis for the cache, with a 60 second expiry.\n2. Merge it.\nConfirm?";
    const at = "2026-11-23T09:59:00.000Z";
    mkdirSync(join(project, ".sieve", "state", "S"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "S", "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at }] }));
    said(["agent", readback], ["owner", "yes"]);
    const answer = {
      items: [
        { bucket: "decisions", text: "Use Redis for the cache with a 60 second expiry", status: "current", source: "A1", quote: "Use Redis for the cache, with a 60 second expiry" },
        { bucket: "decisions", text: "Merge it", status: "current", source: "A1", quote: "Merge it." },
        { bucket: "knowledge_facts", text: "Redis is in use", status: "established", source: "A1", quote: "Use Redis" },
      ],
      updates: [],
      current_state: "",
    };
    await stop(proxy(JSON.stringify(answer)));
    const [redis, merge] = bucket("decisions");
    expect(redis.readback_items).toEqual([{ id: itemId("S", at, 1), readback_at: at, number: 1, how: "words" }]);
    expect(merge.readback_items).toEqual([{ id: itemId("S", at, 2), readback_at: at, number: 2, how: "words" }]);
    // a few words out of a longer item are not that item
    expect(bucket("knowledge_facts")[0].readback_items).toBeUndefined();
  });

  // The reading pass's hook for extensions (2026-11-23, item 3): a switched-on extension answering "reading.filed" may
  // say which earlier items a new one may be the same as; that is kept on the item as a guess, labelled with who said it.
  it("keeps what an extension says a new item may be the same as, as a labelled guess, and only for items that exist", async () => {
    const ext = join(project, "ext-rel");
    mkdirSync(ext, { recursive: true });
    writeFileSync(join(ext, "extension.json"), JSON.stringify({ name: "rel", what: "Says which items may be the same.", main: "index.mjs", answers: ["reading.filed"] }));
    writeFileSync(
      join(ext, "index.mjs"),
      "export const parts = {};\nexport const answers = { 'reading.filed': (c, root, input) => input.items.map((i) => ({ id: i.id, related: [{ id: 'd-0ld00000', why: 'same words: redis, cache' }, { id: 'd-n0ne0000', why: 'not there' }] })) };\n",
    );
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ ...ONE_READING, extensions: { rel: { enabled: true, path: ext } } }));
    mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
    const old = { id: "d-0ld00000", text: "Cache in Redis", status: "current", source: { session: "S0", role: "owner", at: "t" }, history: [] };
    writeFileSync(join(project, ".sieve", "state", "buckets", "decisions.json"), JSON.stringify({ items: [old] }));
    said(["owner", "ok use redis for the cache"], ["agent", "I'll add the cache module and its tests. Should I rename reports.py?"]);
    await stop(proxy(JSON.stringify(ITEMS)));
    const added = bucket("decisions").find((i: { id: string }) => i.id !== "d-0ld00000");
    expect(added.related).toEqual([{ id: "d-0ld00000", why: "same words: redis, cache", by: "rel" }]);
  });

  it("keeps whose task a commitment is apart from who said it", async () => {
    said(["agent", "Published. You can revoke the npm token whenever you like. I'll update the README next."]);
    const answer = {
      items: [
        { bucket: "commitments_tasks", text: "Revoke the npm token (owner's choice)", status: "outstanding", who: "owner", source: "A1", quote: "You can revoke the npm token" },
        { bucket: "commitments_tasks", text: "Update the README", status: "outstanding", who: "agent", source: "A1", quote: "I'll update the README next" },
        { bucket: "commitments_tasks", text: "Something", status: "outstanding", who: "nobody", source: "A1", quote: "Published." },
      ],
      updates: [],
      current_state: "",
    };
    await stop(proxy(JSON.stringify(answer)));
    const items = bucket("commitments_tasks");
    expect(items[0]).toMatchObject({ who: "owner", source: { role: "agent" } });
    expect(items[1]).toMatchObject({ who: "agent", source: { role: "agent" } });
    expect(items[2].who).toBeUndefined(); // only the owner, the agent or someone else
    expect(calls[0]!.system).toMatch(/"who" is whoever is to do it/);
  });

  // Found live (2026-11-22): the agent's list of known gaps ("I haven't yet measured...", "Remaining: ...", "Not done:
  // ...") was filed as work it promised, and the on-stop check then reported it as left undone. The model's reading is
  // scored live by tools/score-reading.mjs on tools/reading-commitment-cases.json; this keeps the rule in its prompt.
  it("tells the reader that a report of what isn't done is not a commitment", async () => {
    said(["agent", "Remaining: the uninstall command. Not done: the lock for hooks running at once."]);
    await stop(proxy(JSON.stringify({ items: [], updates: [], current_state: "" })));
    expect(calls[0]!.system).toMatch(/saying what isn't done yet [\s\S]* is not a commitment/i);
  });

  // Found 2026-11-22 (and by the old system, link plan C2): what the owner types while the agent is busy is stored as a
  // queued_command attachment, not a user entry, and is almost never written again as one (37 exact repeats in 1,044
  // across this PC's transcripts), so the reading pass never read it. Only origin "human" is the owner: task notices,
  // a lead's relayed messages ("peer", or no origin), CI events and delegate results are not.
  // A message another session sent in (origin "peer") is read as what it is, relayed and labelled, never as the owner's
  // (2026-11-23, group 1 "Who said it": every segment carries who wrote it); a task's notice and an unmarked queued
  // message are set aside.
  it("reads what the owner typed while the agent was busy as the owner's, a relayed message as relayed, and nothing else that was queued", async () => {
    const queued = (prompt: string, extra: Record<string, unknown>) =>
      appendFileSync(transcript, `${JSON.stringify({ type: "attachment", isSidechain: false, attachment: { type: "queued_command", prompt, ...extra } })}\n`);
    said(["owner", "build the lock"], ["agent", "Building the lock now."]);
    queued("also add a test for two hooks at once", { commandMode: "prompt", origin: { kind: "human" }, humanTurn: true });
    queued("<task-notification>\n<status>completed</status>\n</task-notification>", { commandMode: "task-notification", origin: { kind: "task-notification" } });
    queued("New instruction from your lead: stop at 20.", { commandMode: "prompt", origin: { kind: "peer" } });
    queued("Lead: read their results now.", { commandMode: "prompt" });
    said(["agent", "Added the test too."]);
    await stop(proxy(JSON.stringify({ items: [], updates: [], current_state: "" })));
    const user = calls[0]!.user;
    expect(user).toContain("[O2] also add a test for two hooks at once");
    expect(user).toContain("[A2] Added the test too.");
    expect(user).toContain("[R1] (relayed: another agent or session wrote this into the owner's channel; not the owner's words) New instruction from your lead: stop at 20.");
    expect(user).not.toMatch(/\[O\d+\][^\n]*stop at 20/);
    expect(user).not.toMatch(/task-notification|read their results/);
  });

  it("reads only what is new since the last pass, and calls no model when nothing is", async () => {
    said(["owner", "ok use redis for the cache"], ["agent", "I'll add the cache module and its tests. Should I rename reports.py?"]);
    await stop(proxy(JSON.stringify(ITEMS)));
    await stop(proxy());
    expect(calls).toHaveLength(1);
    said(["owner", "yes rename it"]);
    await stop(proxy(JSON.stringify({ items: [], updates: [], current_state: "" })));
    expect(calls).toHaveLength(2);
    expect(calls[1]!.user).toContain("[O1] yes rename it");
    expect(calls[1]!.user).not.toContain("use redis");
  });

  // No cap without proof it is needed (owner, 2026-11-21): nothing said is cut before the model reads it, and every open
  // item is offered to be settled.
  it("gives the model everything said since the last pass, however long, and every open item", async () => {
    const long = `FIRSTWORDS ${"word ".repeat(30_000)}LASTWORDS`;
    said(["owner", long], ["agent", "noted"]);
    const open = Array.from({ length: 45 }, (_, i) => ({ id: `q-${i}`, text: `Open question ${i}`, status: "open", source: { session: "S", role: "agent", at: "t" }, history: [] }));
    mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "buckets", "questions.json"), JSON.stringify({ items: open }));
    await stop(proxy(JSON.stringify({ items: [], updates: [], current_state: "" })));
    expect(calls[0]!.user).toContain("FIRSTWORDS");
    expect(calls[0]!.user).toContain("LASTWORDS");
    expect(calls[0]!.user).toContain("q-0 (questions, open)");
    expect(calls[0]!.user).toContain("q-44 (questions, open)");
  });

  it("drops an item whose words aren't in the text it names, or that names a bucket or status that doesn't exist", async () => {
    said(["owner", "ok use redis for the cache"]);
    const made = {
      items: [
        { bucket: "decisions", text: "Use Postgres", status: "current", source: "O1", quote: "use postgres" },
        { bucket: "wishes", text: "x", status: "open", source: "O1", quote: "use redis" },
        { bucket: "decisions", text: "Redis", status: "maybe", source: "O1", quote: "use redis" },
        { bucket: "decisions", text: "Redis", status: "current", source: "A9", quote: "use redis" },
      ],
      updates: [],
      current_state: "",
    };
    await stop(proxy(JSON.stringify(made)));
    expect(existsSync(join(project, ".sieve", "state", "buckets", "decisions.json"))).toBe(false);
    const log = readFileSync(join(project, ".sieve", "state", "reading.jsonl"), "utf8");
    expect(log).toContain('"dropped":4');
  });

  it("updates an open item when the text settles it, with the words that settle it", async () => {
    said(["owner", "ok use redis for the cache"], ["agent", "I'll add the cache module and its tests. Should I rename reports.py?"]);
    await stop(proxy(JSON.stringify(ITEMS)));
    const id = bucket("questions")[0].id;
    said(["owner", "yes rename it"]);
    await stop(proxy(JSON.stringify({ items: [], updates: [{ id, status: "answered", source: "O1", quote: "yes rename it" }], current_state: "" })));
    expect(calls[1]!.user).toContain(`${id} (questions, open): Should reports.py be renamed?`);
    expect(bucket("questions")[0]).toMatchObject({ status: "answered" });
    expect(bucket("questions")[0].history.at(-1)).toMatchObject({ status: "answered", quote: "yes rename it" });
  });

  // Found live, 2026-11-22: the owner sent a message meant for another repo, then said "wrong repo ignore that". Its
  // tasks could be dropped, but its seven goals could not: goals had no statuses, so they stayed in every brief.
  it("files a goal as current, and drops it when the owner withdraws it, so it is no longer offered or briefed", async () => {
    said(["owner", "Build autonomous discovery of research papers."]);
    const filed = { items: [{ bucket: "goals_requirements", text: "Discover research papers", status: "current", source: "O1", quote: "autonomous discovery of research papers" }], updates: [], current_state: "" };
    await stop(proxy(JSON.stringify(filed)));
    const id = bucket("goals_requirements")[0].id;
    expect(bucket("goals_requirements")[0].status).toBe("current");
    said(["owner", "wrong repo ignore that"]);
    await stop(proxy(JSON.stringify({ items: [], updates: [{ id, status: "dropped", source: "O1", quote: "wrong repo ignore that" }], current_state: "" })));
    expect(calls[1]!.user).toContain(`${id} (goals_requirements, current)`);
    expect(calls[1]!.system).toMatch(/goals_requirements \(statuses: current, dropped\)/);
    expect(bucket("goals_requirements")[0]).toMatchObject({ status: "dropped" });
    said(["owner", "ok"]);
    await stop(proxy(JSON.stringify({ items: [], updates: [], current_state: "" })));
    expect(calls[2]!.user).not.toContain(id);
  });

  it("switches to the fallback model on an answer it can't read, and announces it", async () => {
    said(["owner", "ok use redis for the cache"]);
    const out = await stop(proxy("I think the owner decided on Redis.", JSON.stringify({ items: [], updates: [], current_state: "" })));
    expect(calls.map((c) => c.model)).toEqual(["a", "b"]);
    expect(out.systemMessage).toContain("Sieve (batch): a failed (its answer could not be used");
  });

  it("when every model fails, says the step was skipped and reads the same text next time", async () => {
    said(["owner", "ok use redis for the cache"]);
    const out = await stop(proxy(500, 500));
    expect(out.systemMessage).toContain("skipping this step");
    await stop(proxy(JSON.stringify(ITEMS)));
    expect(calls[2]!.user).toContain("[O1] ok use redis for the cache");
  });

  // Claude Code doesn't time out background hooks (hooks reference, "Run hooks in the background"), so neither does
  // Sieve: the model gets as long as it takes.
  it("runs in the background at Stop with no time limit", async () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    expect(hooks.parts.Stop).toContain("reading");
    expect(hooks.events.Stop).toEqual({ async: true });
    said(["owner", "ok use redis for the cache"]);
    let limit = 0;
    await stop(async (_url, _headers, _body, timeoutMs) => {
      limit = timeoutMs;
      return { status: 200, body: { choices: [{ message: { content: JSON.stringify({ items: [], updates: [], current_state: "" }) } }] } };
    });
    expect(limit).toBe(Infinity);
  });
});

// S59 (the reference: 8 of 39 cases gave different item sets across runs, and nothing reported it). The fault test
// (reference-faults/readers-memory.test.ts) holds one case; these hold others: agreement in other words, another
// bucket, statuses that differ, updates, a reading that fails, three readings, and one reading switched on.
describe("reading each piece twice (S59)", () => {
  const runs = (value?: number) => writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify(value === undefined ? {} : { reading: { runs: value } }));
  const log = () => readFileSync(join(project, ".sieve", "state", "reading.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).at(-1);
  const read = (items: object[], updates: object[] = []) => JSON.stringify({ items, updates, current_state: "" });
  beforeEach(() => runs());

  it("two readings that file the same thing in other words file it once, not unsure, with no announcement, from the same prompt", async () => {
    said(["owner", "ok use redis for the cache"], ["agent", "I checked: redis-cli is installed on the build box."]);
    const out = await stop(
      proxy(
        read([
          { bucket: "decisions", text: "Use Redis for the cache", status: "current", source: "O1", quote: "use redis for the cache" },
          { bucket: "knowledge_facts", text: "redis-cli is installed on the build box", status: "assumption", source: "A1", quote: "redis-cli is installed" },
        ]),
        read([
          { bucket: "knowledge_facts", text: "The build box has redis-cli", status: "assumption", source: "A1", quote: "redis-cli is installed on the build box" },
          { bucket: "decisions", text: "Redis is the cache", status: "current", source: "O1", quote: "redis for the cache" },
        ]),
      ),
    );
    expect(out.systemMessage).toBeUndefined();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.user).toBe(calls[0]!.user);
    expect(bucket("decisions")).toEqual([expect.objectContaining({ text: "Use Redis for the cache" })]);
    expect(bucket("decisions")[0].unsure).toBeUndefined();
    expect(bucket("knowledge_facts")).toHaveLength(1);
    expect(bucket("knowledge_facts")[0].unsure).toBeUndefined();
    expect(log().readings).toMatchObject({ asked: 2, answered: 2, items: 2, agreed: 2 });
    expect(log().readings.unsure).toBeUndefined();
  });

  it("two items one reading files from one message stay two, and are matched each to its own in the other reading", async () => {
    said(["agent", "Should I switch the API to GraphQL?"], ["owner", "No, keep REST."]);
    const both = [
      { bucket: "decisions", text: "Switch the API to GraphQL", status: "rejected", source: "O1", quote: "No, keep REST" },
      { bucket: "decisions", text: "Keep REST", status: "current", source: "O1", quote: "keep REST" },
    ];
    await stop(proxy(read(both), read([...both].reverse())));
    expect(bucket("decisions").map((d: { status: string; unsure?: string }) => [d.status, d.unsure])).toEqual([
      ["rejected", undefined],
      ["current", undefined],
    ]);
  });

  it("an item the readings give different statuses is filed once, as the first reading has it, marked unsure", async () => {
    said(["agent", "The export finishes in 40 seconds on the test data."]);
    await stop(
      proxy(
        read([{ bucket: "knowledge_facts", text: "The export takes 40 seconds on the test data", status: "established", source: "A1", quote: "finishes in 40 seconds" }]),
        read([{ bucket: "knowledge_facts", text: "Export takes 40 s", status: "assumption", source: "A1", quote: "The export finishes in 40 seconds" }]),
      ),
    );
    const facts = bucket("knowledge_facts");
    expect(facts).toHaveLength(1);
    expect(facts[0].unsure).toMatch(/different statuses/);
  });

  it("a status change only one reading makes is applied, marked unsure in its history and in the brief; one both make is not", async () => {
    const q = (id: string, text: string) => ({ id, text, status: "open", source: { session: "S0", role: "agent", at: "t" }, history: [] });
    mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "buckets", "questions.json"), JSON.stringify({ items: [q("q-port0001", "Which port?"), q("q-name0001", "Rename reports.py?")] }));
    said(["owner", "8080. And yes, rename it."]);
    await stop(
      proxy(
        read([], [{ id: "q-port0001", status: "answered", source: "O1", quote: "8080" }, { id: "q-name0001", status: "answered", source: "O1", quote: "yes, rename it" }]),
        read([], [{ id: "q-port0001", status: "answered", source: "O1", quote: "8080." }]),
      ),
    );
    const [port, name] = bucket("questions");
    expect(port.status).toBe("answered");
    expect(port.unsure).toBeUndefined();
    expect(name.status).toBe("answered");
    expect(name.unsure).toMatch(/its change to answered: 1 of 2 readings/);
    expect(name.history.at(-1).unsure).toBe(true);
    expect(log().readings).toMatchObject({ updates: 2, updates_agreed: 1 });
  });

  it("a second reading setting an item to another status than the first is logged, and only the first reading's change applied", async () => {
    const c = { id: "c-docs0001", text: "Update the README", status: "outstanding", who: "agent", source: { session: "S0", role: "agent", at: "t" }, history: [] };
    mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "buckets", "commitments_tasks.json"), JSON.stringify({ items: [c] }));
    said(["owner", "Forget the README for now."]);
    await stop(
      proxy(
        read([], [{ id: "c-docs0001", status: "dropped", source: "O1", quote: "Forget the README" }]),
        read([], [{ id: "c-docs0001", status: "completed", source: "O1", quote: "Forget the README" }]),
      ),
    );
    const task = bucket("commitments_tasks")[0];
    expect(task.status).toBe("dropped");
    expect(task.unsure).toMatch(/different statuses/);
    expect(log().readings.unsure.map((u: { why: string }) => u.why).join("\n")).toMatch(/reading 2 set it to completed/);
  });

  it("when one reading fails, what the other read is filed (not unsure), and the owner is told it rests on one reading", async () => {
    said(["owner", "ok use redis for the cache"]);
    const out = await stop(proxy(read([{ bucket: "decisions", text: "Use Redis for the cache", status: "current", source: "O1", quote: "use redis for the cache" }]), 500, 500));
    expect(bucket("decisions")[0].unsure).toBeUndefined();
    expect(out.systemMessage).toContain("Sieve (reading pass): 1 of 2 readings failed");
    expect(out.systemMessage).toContain("unchecked against another");
    expect(log().readings).toMatchObject({ asked: 2, answered: 1 });
  });

  it("when both readings fail, the same failure is announced once and the same text is read next time", async () => {
    said(["owner", "ok use redis for the cache"]);
    const out = await stop(async () => ({ status: 500, body: null }));
    const said1 = String(out.systemMessage ?? "");
    expect(said1.match(/a failed/g)?.length).toBe(1);
    calls = [];
    await stop(proxy(read([]), read([])));
    expect(calls[0]!.user).toContain("[O1] ok use redis for the cache");
  });

  // With three readings and the tie-break (2026-11-24, r-a655753a), the tie-break reading is a fourth vote: a 2-2 split
  // stays split, so what two of three file and the fourth leaves out is still unsure.
  it("with three readings, what two of them file is unsure, '2 of 3', when the tie-break reading doesn't settle it", async () => {
    runs(3);
    said(["owner", "Add a /health endpoint."]);
    const task = { bucket: "commitments_tasks", text: "Add a /health endpoint", status: "outstanding", who: "agent", source: "O1", quote: "Add a /health endpoint" };
    await stop(proxy(read([task]), read([task]), read([]), JSON.stringify({ answers: { I1: "leave out" } })));
    expect(calls).toHaveLength(4);
    expect(bucket("commitments_tasks")[0].unsure).toMatch(/^filed by 2 of 3 readings; the tie-break reading said leave out/);
  });

  it("with one reading switched on (runs 1), one call is made and nothing is marked unsure", async () => {
    runs(1);
    said(["owner", "Add a /health endpoint."]);
    await stop(proxy(read([{ bucket: "commitments_tasks", text: "Add a /health endpoint", status: "outstanding", who: "agent", source: "O1", quote: "Add a /health endpoint" }])));
    expect(calls).toHaveLength(1);
    expect(bucket("commitments_tasks")[0].unsure).toBeUndefined();
    expect(log().readings).toMatchObject({ asked: 1, answered: 1 });
  });

  it("nothing new to read calls no model, however many readings are set", async () => {
    said(["owner", "ok use redis for the cache"]);
    await stop(proxy(read([]), read([])));
    await stop(proxy());
    expect(calls).toHaveLength(2);
  });

  it("sieve check counts the disagreements over every pass read more than once, and refuses a runs that isn't a whole number from 1", async () => {
    const { checkConfig, readingLine } = await import("../src/check.js");
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    const health = { bucket: "commitments_tasks", text: "Add a /health endpoint", status: "outstanding", who: "agent", source: "O1", quote: "Add a /health endpoint" };
    const misses = { bucket: "commitments_tasks", text: "Log cache misses", status: "outstanding", who: "agent", source: "O1", quote: "log cache misses" };
    await stop(proxy(read([health, misses]), read([health])));
    said(["owner", "Use port 9000."]);
    const port = { bucket: "decisions", text: "Use port 9000", status: "current", source: "O1", quote: "Use port 9000" };
    await stop(proxy(read([port]), read([port])));
    const result = checkConfig(project, env);
    expect(result.reading).toMatchObject({ passes: 2, items: 3, unsure: 1 });
    expect(readingLine(result.reading!)).toMatch(/disagreed on 1 of 3 items \(33%\)/);
    runs(0);
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/settings\.reading\.runs .*whole number/);
  });
});

// The tie-break reading (owner, 2026-11-24, read-back item 2, r-a655753a): "when the two readings disagree, run a third
// reading on just the disputed items. An item is filed if two of the three readings agree on it. Anything still split
// stays out of the brief, but is kept in the app and records as unsure. The extra model calls only happen on
// disagreements." The model is scripted: the two readings, then the tie-break call's answer.
describe("the tie-break reading on disputed items", () => {
  const settings = (reading: object = {}) => writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ reading }));
  const log = () => readFileSync(join(project, ".sieve", "state", "reading.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).at(-1);
  const read = (items: object[], updates: object[] = []) => JSON.stringify({ items, updates, current_state: "" });
  const tie = (answers: Record<string, string>) => JSON.stringify({ answers });
  const brief = async () => {
    const out = await handle({ hook_event_name: "SessionStart", session_id: "T", transcript_path: transcript, cwd: project, source: "startup" } as never, env, async () => ({ status: 500, body: null }));
    return String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
  };
  const seed = (key: string, items: object[]) => {
    mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "buckets", `${key}.json`), JSON.stringify({ items }));
  };
  const health = { bucket: "commitments_tasks", text: "Add a /health endpoint", status: "outstanding", who: "agent", source: "O1", quote: "Add a /health endpoint" };
  const misses = { bucket: "commitments_tasks", text: "Log cache misses", status: "outstanding", who: "agent", source: "O1", quote: "log cache misses" };
  beforeEach(() => settings());

  it("makes no third call when the readings agree", async () => {
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    await stop(proxy(read([health, misses]), read([misses, health]), tie({ I1: "leave out" })));
    expect(calls).toHaveLength(2);
    expect(bucket("commitments_tasks").map((t: { unsure?: string }) => t.unsure)).toEqual([undefined, undefined]);
    expect(log().readings.tiebreak).toBeUndefined();
  });

  it("files an item only one reading filed, not unsure, when the third reading files it too (2 of 3); the call asks about just that item", async () => {
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    const out = await stop(proxy(read([health, misses]), read([health]), tie({ I1: "outstanding" })));
    expect(calls).toHaveLength(3);
    // A focused call: its own instructions first (so it isn't taken for a reading), the same conversation, and only the
    // disputed candidate.
    expect(calls[2]!.system).toMatch(/^You settle/);
    expect(calls[2]!.system).toContain(calls[0]!.system);
    expect(calls[2]!.user).toContain("[O1] Add a /health endpoint, and log cache misses.");
    expect(calls[2]!.user).toMatch(/I1\. .*commitments_tasks.*log cache misses/s);
    expect(calls[2]!.user).not.toMatch(/I2\./);
    expect(calls[2]!.user).not.toMatch(/Add a \/health endpoint"/);
    // Not what the readers answered (measured live: shown "the readers filed it as", it filed 21 of 22 disputed items;
    // not shown, 12 of 21; three blind readings' majority filed 7 of 22).
    expect(calls[2]!.user).not.toMatch(/filed it as|readers? (filed|gave|said)/i);
    const tasks = bucket("commitments_tasks");
    expect(tasks.map((t: { text: string; unsure?: string }) => [t.text, t.unsure])).toEqual([
      ["Add a /health endpoint", undefined],
      ["Log cache misses", undefined],
    ]);
    // (The on-stop check reports the outstanding tasks; the reading pass announces nothing.)
    expect(String(out.systemMessage ?? "")).not.toMatch(/reading pass|tie-break/);
    const t = log().readings.tiebreak;
    expect(t).toMatchObject({ asked: 1, answered: true, items: 1, updates: 0, settled: 1, filed: 1, left_out: 0, still_split: 0 });
    expect(t.decided[0]).toMatchObject({ id: "I1", text: "Log cache misses", said: "outstanding", decision: "filed as outstanding", votes: ["outstanding", "not filed", "outstanding"] });
    expect(typeof t.ms).toBe("number");
    // The disagreement itself is still logged and counted as before.
    expect(log().readings).toMatchObject({ items: 2, agreed: 1 });
  });

  it("leaves out an item only one reading filed when the third reading leaves it out too (2 of 3)", async () => {
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    const out = await stop(proxy(read([health, misses]), read([health]), tie({ I1: "leave out" })));
    expect(bucket("commitments_tasks").map((t: { text: string }) => t.text)).toEqual(["Add a /health endpoint"]);
    expect(String(out.systemMessage ?? "")).not.toMatch(/reading pass|tie-break/);
    expect(log().filed).toBe(1);
    expect(log().dropped).toBe(0);
    expect(log().readings.tiebreak).toMatchObject({ settled: 1, filed: 0, left_out: 1, still_split: 0 });
    expect(log().readings.tiebreak.decided[0]).toMatchObject({ decision: "left out" });
  });

  it("settles a status the two readings gave differently: filed with the status two of three gave, in the words of the reading that gave it", async () => {
    // The owner's words: an agent's fact with no tool result would be an assumption either way (the next test).
    said(["owner", "The export finishes in 40 seconds on the test data."]);
    await stop(
      proxy(
        read([{ bucket: "knowledge_facts", text: "The export takes 40 seconds on the test data", status: "established", source: "O1", quote: "finishes in 40 seconds" }]),
        read([{ bucket: "knowledge_facts", text: "Export takes 40 s (unchecked)", status: "assumption", source: "O1", quote: "The export finishes in 40 seconds" }]),
        tie({ I1: "assumption" }),
      ),
    );
    expect(calls[2]!.user).toMatch(/I1\. .*knowledge_facts.*established, assumption, retracted, outdated/s);
    const facts = bucket("knowledge_facts");
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ text: "Export takes 40 s (unchecked)", status: "assumption", quote: "The export finishes in 40 seconds" });
    expect(facts[0].unsure).toBeUndefined();
  });

  // Found on the live measurement (2026-11-24): two of three still split were an agent's fact a reading gave as an
  // assumption and the tie-break reading as established, which Sieve files as an assumption anyway (B68, S66).
  it("compares votes as the item would be filed: an agent's fact with no tool result in its turn is an assumption whoever says established", async () => {
    said(["agent", "The export finishes in 40 seconds on the test data."]);
    await stop(
      proxy(
        read([{ bucket: "knowledge_facts", text: "The export takes 40 seconds on the test data", status: "assumption", source: "A1", quote: "finishes in 40 seconds" }]),
        read([]),
        tie({ I1: "established" }),
      ),
    );
    const fact = bucket("knowledge_facts")[0];
    expect([fact.status, fact.unsure]).toEqual(["assumption", undefined]);
    expect(log().readings.tiebreak.decided[0]).toMatchObject({ decision: "filed as assumption", said: "established", votes: ["assumption", "not filed", "assumption"] });
  });

  // Found live (2026-11-24, the first live tie-break): each reading filed the same fact from one agent message in its own
  // words, quoting different lines of it, so the two weren't put together; each was "filed by 1 of 2", the tie-break
  // reading filed both, and the fact was filed twice. The tie-break reading now also says which disputed items are the
  // same thing, and those are one item before the vote.
  const sameFact = (said: string) => [
    { bucket: "knowledge_facts", text: "Disputed items in the brief fell from 15 to 6; wall time rose from 94 s to 133 s.", status: "assumption", source: "O1", quote: said.split(". ")[0] },
    { bucket: "knowledge_facts", text: "On the 8 turns, unsure items in the brief went from 15 to 6, at 42% more wall time.", status: "assumption", source: "O1", quote: said.split(". ")[1] },
  ];
  it("files one item when the tie-break reading says two disputed items from different readings are the same thing", async () => {
    const words = "Measured on the same 8 real turns as before. Unsure items going into the brief: 15 before, 6 after, wall time 94 s to 133 s.";
    said(["owner", words]);
    const [a, b] = sameFact(words);
    await stop(proxy(read([a!]), read([b!]), JSON.stringify({ answers: { I1: "assumption", I2: "assumption" }, same: { I2: "I1" } })));
    expect(calls[2]!.system).toMatch(/"same"/);
    const facts = bucket("knowledge_facts");
    expect(facts.map((f: { text: string; unsure?: string }) => [f.text, f.unsure])).toEqual([[a!.text, undefined]]);
    const t = log().readings.tiebreak;
    expect(t).toMatchObject({ settled: 2, filed: 1, joined: 1, still_split: 0 });
    expect(t.decided[0]).toMatchObject({ id: "I1", decision: "filed as assumption", votes: ["assumption", "assumption", "assumption"], joined: ["I2"] });
    expect(t.decided[1]).toMatchObject({ id: "I2", decision: "joined to I1" });
    // Before the tie-break, the readings disagreed on both, as before.
    expect(log().readings).toMatchObject({ items: 2, agreed: 0 });
  });

  it("joins a disputed item to another only when they are from different readings; two items of one reading are decided on their own", async () => {
    const words = "Measured on the same 8 real turns as before. Unsure items going into the brief: 15 before, 6 after, wall time 94 s to 133 s.";
    said(["owner", words]);
    const [a, b] = sameFact(words);
    // I1 and I2 both from the first reading: no join.
    await stop(proxy(read([a!, b!]), read([]), JSON.stringify({ answers: { I1: "assumption", I2: "leave out" }, same: { I2: "I1" } })));
    expect(bucket("knowledge_facts").map((f: { text: string }) => f.text)).toEqual([a!.text]);
    expect(log().readings.tiebreak).toMatchObject({ joined: 0, settled: 2, filed: 1, left_out: 1 });
  });

  // Found live (2026-11-24, the pass after #476): two things each filed once as a fact by one reading and once as a
  // problem by the other, both filed twice; and on the first live tie-break, one fact and decision. The same thing in
  // two buckets is one item too: each vote is a bucket and a status, and two of three decide both.
  it("joins the same thing filed in two buckets, and files it once, in the bucket and with the status two of three give", async () => {
    const words = "Measured on the same 8 real turns as before. Unsure items going into the brief: 15 before, 6 after, wall time 94 s to 133 s.";
    said(["owner", words]);
    const [a, b] = sameFact(words);
    const asProblem = { ...b!, bucket: "problems_corrections", status: "" };
    await stop(proxy(read([a!]), read([asProblem]), JSON.stringify({ answers: { I1: "assumption", I2: "file" }, same: { I2: "I1" } })));
    expect(bucket("knowledge_facts").map((f: { text: string; unsure?: string }) => [f.text, f.unsure])).toEqual([[a!.text, undefined]]);
    expect(bucket("problems_corrections")).toEqual([]);
    const t = log().readings.tiebreak;
    expect(t).toMatchObject({ joined: 1, filed: 1, still_split: 0 });
    // Problems have statuses since 2026-11-24: one given none, and the tie-break's "file", are the default, open.
    expect(t.decided[0]).toMatchObject({ id: "I1", joined: ["I2"], decision: "filed as assumption", votes: ["assumption", "problems_corrections open", "assumption"] });
  });

  it("files the joined item in the other reading's bucket when the tie-break reading files only that one", async () => {
    const words = "Measured on the same 8 real turns as before. Unsure items going into the brief: 15 before, 6 after, wall time 94 s to 133 s.";
    said(["owner", words]);
    const [a, b] = sameFact(words);
    const asProblem = { ...b!, bucket: "problems_corrections", status: "" };
    await stop(proxy(read([a!]), read([asProblem]), JSON.stringify({ answers: { I1: "leave out", I2: "file" }, same: { I2: "I1" } })));
    expect(bucket("knowledge_facts")).toEqual([]);
    expect(bucket("problems_corrections").map((p: { text: string; unsure?: string }) => [p.text, p.unsure])).toEqual([[b!.text, undefined]]);
    expect(log().readings.tiebreak.decided[0]).toMatchObject({ decision: "filed in problems_corrections as open", votes: ["assumption", "problems_corrections open", "problems_corrections open"] });
    expect(bucket("problems_corrections")[0].status).toBe("open");
  });

  it("keeps what is still split filed and unsure, out of the brief and in the records the app reads", async () => {
    said(["owner", "The export finishes in 40 seconds on the test data."], ["owner", "Use port 9000."]);
    const port = { bucket: "decisions", text: "Use port 9000", status: "current", source: "O2", quote: "Use port 9000" };
    await stop(
      proxy(
        read([{ bucket: "knowledge_facts", text: "The export takes 40 seconds on the test data", status: "established", source: "O1", quote: "finishes in 40 seconds" }, port]),
        read([{ bucket: "knowledge_facts", text: "Export takes 40 s", status: "assumption", source: "O1", quote: "The export finishes in 40 seconds" }, port]),
        tie({ I1: "leave out" }),
      ),
    );
    const fact = bucket("knowledge_facts")[0];
    // Filed as the first reading has it.
    expect(fact.text).toBe("The export takes 40 seconds on the test data");
    expect(fact.status).toBe("established");
    expect(fact.unsure).toMatch(/different statuses \(established, assumption\); the tie-break reading said leave out/);
    expect(log().readings.tiebreak).toMatchObject({ settled: 0, still_split: 1 });
    expect(log().readings.tiebreak.split[0]).toMatchObject({ id: "I1", said: "leave out", votes: ["established", "assumption", "not filed"] });
    // The brief: the agreed decision is there, the split fact isn't (a fact isn't briefed, so a split task stands in).
    const decision = bucket("decisions")[0];
    expect(await brief()).toContain(decision.id);
    // A still-split task: kept in the bucket, unsure, and left out of the brief.
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    await stop(proxy(read([health, misses]), read([health]), tie({ I1: "completed" })));
    const task = bucket("commitments_tasks").find((t: { text: string }) => t.text === "Log cache misses");
    expect(task.unsure).toMatch(/^filed by 1 of 2 readings; the tie-break reading said completed/);
    const text = await brief();
    expect(text).toContain("Add a /health endpoint");
    expect(text).not.toContain("Log cache misses");
    expect(text).not.toContain(task.id);
  });

  it("settles a status change only one reading made: applied when the third makes it too, not applied when it doesn't", async () => {
    const q = (id: string, text: string) => ({ id, text, status: "open", source: { session: "S0", role: "agent", at: "t" }, history: [] });
    seed("questions", [q("q-port0001", "Which port?"), q("q-name0001", "Rename reports.py?"), q("q-logs0001", "Keep the logs?")]);
    said(["owner", "8080. And yes, rename it. Logs: whatever."]);
    await stop(
      proxy(
        read([], [{ id: "q-port0001", status: "answered", source: "O1", quote: "8080" }, { id: "q-name0001", status: "answered", source: "O1", quote: "yes, rename it" }]),
        read([], [{ id: "q-port0001", status: "answered", source: "O1", quote: "8080." }, { id: "q-logs0001", status: "answered", source: "O1", quote: "Logs: whatever" }]),
        tie({ U1: "answered", U2: "unchanged" }),
      ),
    );
    expect(calls[2]!.user).toMatch(/U1\. q-name0001 \(questions, now open\): "Rename reports\.py\?"\. Statuses it can take: open, answered, needs_revisiting, deferred\./);
    expect(calls[2]!.user).toMatch(/U2\. q-logs0001 .*Keep the logs\?/s);
    expect(calls[2]!.user).not.toMatch(/q-port0001/);
    // Not the changes the readers proposed, so the tie-break reading decides on its own.
    expect(calls[2]!.user.split("Candidates:")[1]).not.toMatch(/proposed|rename it|whatever/i);
    const [port, name, logs] = bucket("questions");
    expect([port.status, port.unsure]).toEqual(["answered", undefined]);
    expect([name.status, name.unsure]).toEqual(["answered", undefined]);
    expect(name.history.at(-1).unsure).toBeUndefined();
    expect([logs.status, logs.unsure, logs.history]).toEqual(["open", undefined, []]);
    expect(log().readings.tiebreak).toMatchObject({ asked: 2, items: 0, updates: 2, settled: 2, still_split: 0 });
    expect(log().updated).toBe(2);
  });

  it("settles a status change the readings made differently: the status two of three set is applied", async () => {
    seed("commitments_tasks", [{ id: "c-docs0001", text: "Update the README", status: "outstanding", who: "agent", source: { session: "S0", role: "agent", at: "t" }, history: [] }]);
    said(["owner", "Forget the README for now."]);
    await stop(
      proxy(
        read([], [{ id: "c-docs0001", status: "completed", source: "O1", quote: "Forget the README" }]),
        read([], [{ id: "c-docs0001", status: "dropped", source: "O1", quote: "Forget the README" }]),
        tie({ U1: "dropped" }),
      ),
    );
    const task = bucket("commitments_tasks")[0];
    expect(task.status).toBe("dropped");
    expect(task.unsure).toBeUndefined();
    expect(task.history.map((h: { status: string }) => h.status)).toEqual(["dropped"]);
  });

  it("when the tie-break reading fails, the disputed items stay unsure as before, and the owner is told", async () => {
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    const out = await stop(proxy(read([health, misses]), read([health]), 500, 500));
    expect(bucket("commitments_tasks")[1].unsure).toBe("filed by 1 of 2 readings");
    expect(String(out.systemMessage)).toContain("the tie-break reading on 1 disputed item failed");
    expect(log().readings.tiebreak).toMatchObject({ asked: 1, answered: false, settled: 0, still_split: 1 });
  });

  it("an answer that misses a candidate or gives a status the bucket doesn't take goes to the fallback model", async () => {
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    await stop(proxy(read([health, misses]), read([health]), tie({ I1: "maybe" }), tie({ I1: "outstanding" })));
    expect(calls).toHaveLength(4);
    expect(calls[3]!.model).toBe("b");
    expect(bucket("commitments_tasks")[1].unsure).toBeUndefined();
  });

  it("with the tie-break switched off (reading.tiebreak false), no third call is made and disputed items are unsure", async () => {
    settings({ tiebreak: false });
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    await stop(proxy(read([health, misses]), read([health]), tie({ I1: "outstanding" })));
    expect(calls).toHaveLength(2);
    expect(bucket("commitments_tasks")[1].unsure).toBe("filed by 1 of 2 readings");
    expect(log().readings.tiebreak).toBeUndefined();
  });

  it("sieve check counts what the tie-break readings settled and what stays split, and refuses a tiebreak that isn't true or false", async () => {
    const { checkConfig, readingLine } = await import("../src/check.js");
    said(["owner", "Add a /health endpoint, and log cache misses."]);
    await stop(proxy(read([health, misses]), read([health]), tie({ I1: "leave out" })));
    said(["owner", "Use port 9000, and add a /metrics page."]);
    // Each pass reads only what is new, so its first owner message is O1 again.
    const port = { bucket: "decisions", text: "Use port 9000", status: "current", source: "O1", quote: "Use port 9000" };
    const metrics = { bucket: "commitments_tasks", text: "Add a /metrics page", status: "outstanding", who: "agent", source: "O1", quote: "add a /metrics page" };
    await stop(proxy(read([port, metrics]), read([]), tie({ I1: "current", I2: "completed" })));
    const r = checkConfig(project, env).reading!;
    expect(r).toMatchObject({ passes: 2, items: 4, unsure: 3, tiebreaks: 2, tiebreakCalls: 2, disputed: 3, settled: 2, stillSplit: 1 });
    expect(readingLine(r)).toMatch(/a tie-break reading settled 2 of 3 disputed items and status changes \(67%\); 1 still split, kept unsure and out of the brief/);
    settings({ tiebreak: "yes" });
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/settings\.reading\.tiebreak .*true or false/);
  });
});
