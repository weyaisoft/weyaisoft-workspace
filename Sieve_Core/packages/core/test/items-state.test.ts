// Items that change state, and the links between them (docs/reference-faults.md group 4; owner, 2026-11-23, the fix
// plan's item 5). The fault tests (reference-faults/readers-memory.test.ts: S52, S64, S65, S68, S89, S95, S98, B22,
// S101, S102) each hold one case; these hold others: other buckets, other wordings, other orders, and the cases that
// must not change. The reader's answers are scripted; what Sieve does with them is what is tested.
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { handle } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { itemId, itemStatuses } from "../src/parts/readback.js";
import { readingPrompt, readSegments } from "../src/reading.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let calls: string[];
let n = 0;

const state = () => join(project, ".sieve", "state");
function said(...entries: [string, string][]): void {
  const lines = entries.map(([who, text]) => {
    const stamp = { uuid: `u${++n}`, timestamp: new Date(Date.UTC(2026, 10, 24, 10, 0, n)).toISOString() };
    return who === "owner" ? { type: "user", ...stamp, message: { role: "user", content: text } } : { type: "assistant", ...stamp, message: { role: "assistant", content: [{ type: "text", text }] } };
  });
  appendFileSync(transcript, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
}
const proxy =
  (...answers: string[]): Post =>
  async (_url, _headers, body) => {
    calls.push((body as { messages: { content: string }[] }).messages[1]!.content);
    const a = answers.shift();
    return a === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: a } }] } };
  };
const answer = (items: object[], updates: object[] = []) => JSON.stringify({ items, updates, current_state: "" });
const stop = (post: Post, session = "S") => handle({ hook_event_name: "Stop", session_id: session, transcript_path: transcript, cwd: project }, env, post);
const prompt = (text: string) => handle({ hook_event_name: "UserPromptSubmit", session_id: "S", transcript_path: transcript, cwd: project, prompt: text }, env);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const bucket = (key: string): any[] => JSON.parse(readFileSync(join(state(), "buckets", `${key}.json`), "utf8")).items;
const item = (id: string, text: string, status: string, role = "owner") => ({ id, text, status, quote: text, source: { session: "S0", role, at: "2026-11-20T10:00:00.000Z" }, history: [{ at: "2026-11-20T10:00:00.000Z", status, session: "S0" }] });
function seed(content: Record<string, object[]>): void {
  mkdirSync(join(state(), "buckets"), { recursive: true });
  for (const [key, items] of Object.entries(content)) writeFileSync(join(state(), "buckets", `${key}.json`), JSON.stringify({ items }));
}
/** A read-back the agent shows, and the owner's yes to it, through the hooks (as in a real session). */
async function confirm(items: string[], yes = "yes"): Promise<string> {
  said(["agent", `Read-back:\nI take you to approve:\n${items.map((t, i) => `${i + 1}. ${t}`).join("\n")}\n\nShall I go ahead?`]);
  await prompt(yes);
  said(["owner", yes]);
  return (JSON.parse(readFileSync(join(state(), "S", "readback.json"), "utf8")) as { confirmed: { at: string }[] }).confirmed.at(-1)!.at;
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-items-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX" };
  calls = [];
  n = 0;
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } }, providers: { anthropic: { models: { a: {} } } }, roles: { batch: { model: "a", effort: null, fallbacks: [] } } }),
  );
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("settled items can be reopened (S64, S65, S68, S89)", () => {
  it("a completed task is reopened by the owner rejecting its result, never by the agent's own words", async () => {
    seed({ commitments_tasks: [item("c-aaaa0001", "Render the invoice PDF", "completed", "agent"), item("c-aaaa0002", "Add the CSV export", "completed", "agent")] });
    said(["agent", "The CSV export is still broken, I think."], ["owner", "The PDF is wrong: the totals are missing."]);
    await stop(
      proxy(
        answer(
          [],
          [
            { id: "c-aaaa0001", status: "outstanding", source: "O1", quote: "The PDF is wrong" },
            { id: "c-aaaa0002", status: "outstanding", source: "A1", quote: "The CSV export is still broken" },
          ],
        ),
      ),
    );
    expect(Object.fromEntries(bucket("commitments_tasks").map((i) => [i.id, i.status]))).toEqual({ "c-aaaa0001": "outstanding", "c-aaaa0002": "completed" });
  });

  it("completed tasks are offered only when the owner speaks in what is read; answered questions and facts always", () => {
    seed({
      commitments_tasks: [item("c-done0001", "Commit the cache module", "completed", "agent")],
      questions: [item("q-ans00001", "Which port?", "answered", "agent")],
      knowledge_facts: [item("k-fact0001", "CI runs on Node 22", "established", "agent")],
    });
    const config = loadConfig(project, env);
    said(["agent", "The commit went through."]);
    const agentOnly = readingPrompt(config, state(), readSegments(transcript, 0).segments).user;
    expect(agentOnly).not.toContain("c-done0001");
    expect(agentOnly).toContain("q-ans00001");
    expect(agentOnly).toContain("k-fact0001");
    said(["owner", "hmm"]);
    expect(readingPrompt(config, state(), readSegments(transcript, 0).segments).user).toContain("c-done0001");
  });

  it("a fact is retracted when shown false and marked outdated when no longer true; each keeps its history", async () => {
    seed({ knowledge_facts: [item("k-node0001", "CI runs on Node 18", "established", "agent"), item("k-port0001", "The API listens on 9000", "assumption", "agent")] });
    said(["owner", "We moved CI off Node 18 last week. And the API never listened on 9000, it's 9100."]);
    await stop(
      proxy(
        answer(
          [],
          [
            { id: "k-node0001", status: "outdated", source: "O1", quote: "We moved CI off Node 18" },
            { id: "k-port0001", status: "retracted", source: "O1", quote: "the API never listened on 9000" },
          ],
        ),
      ),
    );
    const facts = Object.fromEntries(bucket("knowledge_facts").map((i) => [i.id, i]));
    expect(facts["k-node0001"].status).toBe("outdated");
    expect(facts["k-port0001"].status).toBe("retracted");
    expect(facts["k-port0001"].history.map((h: { status: string }) => h.status)).toEqual(["assumption", "retracted"]);
  });

  it("updates to one item apply in the order they were said, whichever order the reader lists them", async () => {
    seed({ questions: [item("q-db000001", "Which database?", "answered", "agent")] });
    said(["owner", "Postgres, final."], ["agent", "Noted."], ["owner", "Wait, let's reconsider the database."]);
    // listed newest first: the reopening (O2) must win over the answer (O1) said before it
    await stop(
      proxy(
        answer(
          [],
          [
            { id: "q-db000001", status: "needs_revisiting", source: "O2", quote: "let's reconsider the database" },
            { id: "q-db000001", status: "answered", source: "O1", quote: "Postgres, final" },
          ],
        ),
      ),
    );
    expect(bucket("questions")[0].status).toBe("needs_revisiting");
  });
});

describe("an id the reader writes without its prefix (S52)", () => {
  it("resolves for a task and a fact, and is dropped when two items share the hex", async () => {
    seed({
      commitments_tasks: [item("c-0badc0de", "Write the release notes", "outstanding", "agent")],
      knowledge_facts: [item("k-5eed5eed", "The build takes 4 minutes", "assumption", "agent")],
      questions: [item("q-abcabcab", "Ship on Friday?", "open", "agent")],
      decisions: [item("d-abcabcab", "Ship weekly", "current")],
    });
    said(["agent", "Release notes written. I timed the build: it takes 4 minutes."], ["owner", "Yes, Friday."]);
    await stop(
      proxy(
        answer(
          [],
          [
            { id: "0badc0de", status: "completed", source: "A1", quote: "Release notes written" },
            { id: "5EED5EED", status: "established", source: "A1", quote: "it takes 4 minutes" },
            { id: "abcabcab", status: "answered", source: "O1", quote: "Yes, Friday" },
          ],
        ),
      ),
    );
    expect(bucket("commitments_tasks")[0].status).toBe("completed");
    expect(bucket("knowledge_facts")[0].status).toBe("established");
    expect(bucket("questions")[0].status).toBe("open"); // ambiguous: q-abcabcab or d-abcabcab
  });
});

describe("one refusal is one item (B22, S101, S102)", () => {
  it("two refusals naming the same code name join, in either order; refusals of two things stay two", async () => {
    said(["agent", "Shall I add a CACHE_KEY_PREFIX setting, and switch to GraphQL?"], ["owner", "No to the prefix setting. And no GraphQL either."]);
    await stop(
      proxy(
        answer([
          { bucket: "decisions", text: "Keys stay fixed: no CACHE_KEY_PREFIX", status: "rejected", source: "O1", quote: "No to the prefix setting" },
          { bucket: "decisions", text: "Don't switch the API to GraphQL", status: "rejected", source: "O1", quote: "no GraphQL either" },
          { bucket: "decisions", text: "Add a CACHE_KEY_PREFIX setting in settings.py", status: "rejected", source: "O1", quote: "No to the prefix setting" },
        ]),
      ),
    );
    const rejected = bucket("decisions").filter((i) => i.status === "rejected");
    expect(rejected.map((i) => i.text)).toEqual(["Keys stay fixed: no CACHE_KEY_PREFIX", "Don't switch the API to GraphQL"]);
    expect(rejected[0].joined.map((j: { text: string }) => j.text)).toEqual(["Add a CACHE_KEY_PREFIX setting in settings.py"]);
  });

  it("the same refusal in two different messages is two items (each message is its own record)", async () => {
    said(["owner", "No GraphQL."], ["agent", "OK."], ["owner", "Again: no GraphQL."]);
    await stop(
      proxy(
        answer([
          { bucket: "decisions", text: "No GraphQL", status: "rejected", source: "O1", quote: "No GraphQL" },
          { bucket: "decisions", text: "No GraphQL", status: "rejected", source: "O2", quote: "no GraphQL" },
        ]),
      ),
    );
    expect(bucket("decisions")).toHaveLength(2);
  });
});

describe("links between items (S73, S95, S98)", () => {
  it("an answered question links to a fact filed from the answer's words, and not to items filed from other words", async () => {
    seed({ questions: [item("q-ttl00001", "How long is the cache TTL?", "open", "agent")] });
    said(["owner", "The TTL is 3600 seconds. Also, log cache misses."]);
    await stop(
      proxy(
        answer(
          [
            { bucket: "knowledge_facts", text: "The cache TTL is 3600 seconds", status: "established", source: "O1", quote: "The TTL is 3600 seconds" },
            { bucket: "commitments_tasks", text: "Log cache misses", status: "outstanding", who: "agent", source: "O1", quote: "log cache misses" },
          ],
          [{ id: "q-ttl00001", status: "answered", source: "O1", quote: "The TTL is 3600 seconds" }],
        ),
      ),
    );
    expect(bucket("questions")[0].answered_by).toEqual([bucket("knowledge_facts")[0].id]);
  });

  it("an answer in words no new item was filed from links to nothing", async () => {
    seed({ questions: [item("q-port0001", "Which port?", "open", "agent")] });
    said(["owner", "8080. Rename reports.py too."]);
    await stop(
      proxy(
        answer(
          [{ bucket: "decisions", text: "Rename reports.py", status: "current", source: "O1", quote: "Rename reports.py" }],
          [{ id: "q-port0001", status: "answered", source: "O1", quote: "8080" }],
        ),
      ),
    );
    expect(bucket("questions")[0].answered_by).toBeUndefined();
  });

  it("a goal the reader says refines an earlier live goal links to it; a dropped or unknown goal is not linked", async () => {
    seed({ goals_requirements: [item("g-fast0001", "Exports should be fast", "current"), item("g-old00001", "Exports in XML", "dropped")] });
    said(["owner", "Exports must finish in under 10 seconds for 10k rows, and as XML."]);
    await stop(
      proxy(
        answer([
          { bucket: "goals_requirements", text: "Exports finish in under 10 seconds for 10k rows", status: "current", source: "O1", quote: "Exports must finish in under 10 seconds", refines: ["g-fast0001", "g-old00001", "g-nope0000"] },
        ]),
      ),
    );
    expect(bucket("goals_requirements").find((g) => g.text.startsWith("Exports finish")).refines).toEqual(["g-fast0001"]);
  });
});

// S73, the mechanism that doesn't rest on the reader: when the reading pass files a goal and names no "refines", Sieve
// asks the judge itself, in one call, and stores the link the judge names. The fault test holds one case (exports);
// these hold other wordings and subjects, an unrelated goal, ids the judge may not use, no model, and when no call is due.
describe("goals linked to the goals they refine, by Sieve's own judge call (S73)", () => {
  let judged: { system: string; user: string }[];
  /** Readings get `reading` (the same answer each time); the judge's calls get `judge` in turn; nothing left fails. */
  const byCall =
    (reading: string, judge: (string | number)[]): Post =>
    async (_url, _headers, body) => {
      const [system, user] = (body as { messages: { content: string }[] }).messages.map((m) => m.content);
      if (/^You read part of a conversation/.test(system!)) return { status: 200, body: { choices: [{ message: { content: reading } }] } };
      judged.push({ system: system!, user: user! });
      const a = judge.shift();
      return a === undefined || typeof a === "number" ? { status: a ?? 500, body: null } : { status: 200, body: { choices: [{ message: { content: a } }] } };
    };
  const goal = (text: string, quote: string, extra: object = {}) => ({ bucket: "goals_requirements", text, status: "current", source: "O1", quote, ...extra });
  const fresh = () => bucket("goals_requirements").filter((g) => !g.id.endsWith("0001"));
  beforeEach(() => {
    judged = [];
    writeFileSync(
      join(project, ".sieve", "config", "systems.json"),
      JSON.stringify({
        machines: { box: { hostname: "BOX" } },
        proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
        providers: { anthropic: { models: { a: {} } } },
        roles: { batch: { model: "a", effort: null, fallbacks: [] }, judge: { model: "a", effort: null, fallbacks: [], when_all_fail: "patterns" } },
      }),
    );
  });

  it("another wording and subject: the judge is shown the goals on record and the new goal's words, and the link it names is stored", async () => {
    seed({ goals_requirements: [item("g-mob00001", "The app should feel quick on mobile", "current"), item("g-sec00001", "Keep user data private", "current")] });
    said(["owner", "On a phone, the login page has to load in under a second."]);
    await stop(byCall(answer([goal("The login page loads in under a second on a phone", "the login page has to load in under a second")]), ["1: g-mob00001"]));
    expect(judged).toHaveLength(1);
    expect(judged[0]!.user).toContain("g-mob00001: The app should feel quick on mobile");
    expect(judged[0]!.user).toContain('1: The login page loads in under a second on a phone (from the words: "the login page has to load in under a second")');
    expect(fresh()[0].refines).toEqual(["g-mob00001"]);
  });

  it("an unrelated goal sharing words gets no link when the judge says none", async () => {
    seed({ goals_requirements: [item("g-fast0001", "Exports should be fast", "current")] });
    said(["owner", "Exports must be signed with the release key."]);
    await stop(byCall(answer([goal("Exports are signed with the release key", "Exports must be signed")]), ["1: none"]));
    expect(judged).toHaveLength(1);
    expect(fresh()[0].refines).toBeUndefined();
    expect(fresh()[0].related).toBeUndefined();
  });

  it("an id the judge names that isn't a live goal on record, or is the new goal itself, is not stored", async () => {
    seed({ goals_requirements: [item("g-fast0001", "Exports should be fast", "current"), item("g-old00001", "Exports in XML", "dropped")] });
    said(["owner", "Exports must finish in under 10 seconds for 10k rows."]);
    const reading = answer([goal("Exports finish in under 10 seconds for 10k rows", "Exports must finish in under 10 seconds")]);
    await stop(byCall(reading, ["1: g-old00001, d-nope0000"]));
    expect(judged[0]!.user).not.toContain("g-old00001");
    expect(fresh()[0].refines).toBeUndefined();
  });

  it("two goals filed in one pass: only the later is asked about, and it may refine the earlier, never the other way round", async () => {
    said(["owner", "Search should be fast. Search results must show within 200 ms."]);
    const reading = answer([goal("Search is fast", "Search should be fast"), goal("Search results show within 200 ms", "Search results must show within 200 ms")]);
    // an item's id is made from its bucket, text, session and the transcript offset read from (reading.ts)
    const id = `g-${createHash("sha1").update("goals_requirements\nSearch is fast\nS\n0").digest("hex").slice(0, 8)}`;
    await stop(byCall(reading, [`1: ${id}`]));
    const [early, late] = bucket("goals_requirements");
    expect(early.id).toBe(id);
    expect(judged).toHaveLength(1);
    expect(judged[0]!.user).toContain(`${id}: Search is fast`);
    expect(judged[0]!.user).toContain("1: Search results show within 200 ms");
    expect(judged[0]!.user).not.toContain(`${late.id}:`);
    expect(late.refines).toEqual([id]);
    expect(early.refines).toBeUndefined();
  });

  it("no judge call when the reader named the link, when there is no goal on record, or when no goal was filed", async () => {
    seed({ goals_requirements: [item("g-fast0001", "Exports should be fast", "current")] });
    said(["owner", "Exports must finish in under 10 seconds."]);
    await stop(byCall(answer([goal("Exports finish in under 10 seconds", "Exports must finish in under 10 seconds", { refines: ["g-fast0001"] })]), []));
    expect(judged).toHaveLength(0);
    expect(fresh()[0].refines).toEqual(["g-fast0001"]);
    said(["owner", "Add a /health endpoint."]);
    await stop(byCall(answer([{ bucket: "commitments_tasks", text: "Add a /health endpoint", status: "outstanding", who: "agent", source: "O1", quote: "Add a /health endpoint" }]), []));
    expect(judged).toHaveLength(0);
  });

  it("no goal on record: no judge call", async () => {
    said(["owner", "Exports must finish in under 10 seconds."]);
    await stop(byCall(answer([goal("Exports finish in under 10 seconds", "Exports must finish in under 10 seconds")]), []));
    expect(judged).toHaveLength(0);
  });

  it("when no model answers, the patterns keep a possible link as a labelled guess, never a link, and say so; an unrelated goal gets none", async () => {
    seed({ goals_requirements: [item("g-fast0001", "Exports should be fast", "current"), item("g-dark0001", "The settings page needs a dark theme", "current")] });
    said(["owner", "Exports must finish in under 10 seconds for 10k rows."]);
    const out = await stop(byCall(answer([goal("Exports finish in under 10 seconds for 10k rows", "Exports must finish in under 10 seconds")]), [500]));
    const g = fresh()[0];
    expect(g.refines).toBeUndefined();
    expect(g.related).toEqual([{ id: "g-fast0001", why: expect.stringMatching(/no model answered.*"export"/), by: "patterns" }]);
    expect(String(out.systemMessage)).toContain("Sieve (refines check): no model answered");
    expect(String(out.systemMessage)).toContain("kept 1 possible link as a guess");
  });

  it("when no model answers and the new goal states no measure, the patterns guess nothing", async () => {
    seed({ goals_requirements: [item("g-fast0001", "Exports should be fast", "current")] });
    said(["owner", "Exports should be signed."]);
    const out = await stop(byCall(answer([goal("Exports are signed", "Exports should be signed")]), [500]));
    expect(fresh()[0].related).toBeUndefined();
    expect(String(out.systemMessage)).toContain("found no possible link");
  });
});

describe("items tied to the approved read-back items they carry out", () => {
  it("the reader is shown the session's approved items with their ids, and the one it names is tied", async () => {
    const at = await confirm(["Use Redis for the cache", "Add a cache-miss counter"]);
    said(["agent", "Wiring the counter now."]);
    await stop(proxy(answer([{ bucket: "commitments_tasks", text: "Count cache misses", status: "outstanding", who: "agent", source: "A2", quote: "Wiring the counter now", carries: [itemId("S", at, 2), "r-00000000"] }])));
    expect(calls[0]).toContain(`${itemId("S", at, 2)} (item 2 of the read-back confirmed ${at}): Add a cache-miss counter`);
    expect(bucket("commitments_tasks")[0].readback_items).toEqual([{ id: itemId("S", at, 2), readback_at: at, number: 2, how: "reader" }]);
  });

  it("a decision already on record is tied by an update naming the item it carries out, its status unchanged", async () => {
    seed({ decisions: [item("d-retry001", "Retries use exponential backoff", "current")] });
    const at = await confirm(["Add retries to the fetch client"]);
    said(["agent", "Adding retries, with the backoff you chose."]);
    await stop(proxy(answer([], [{ id: "d-retry001", status: "current", source: "A2", quote: "with the backoff you chose", carries: [itemId("S", at, 1)] }])));
    const d = bucket("decisions")[0];
    expect(d.status).toBe("current");
    expect(d.readback_items).toEqual([{ id: itemId("S", at, 1), readback_at: at, number: 1, how: "reader" }]);
  });

  it("an item filed from the owner's yes to a read-back of one item is tied to it; to one of several, only when named", async () => {
    const one = await confirm(["Rename reports.py to summaries.py"], "yes, rename it");
    await stop(proxy(answer([{ bucket: "decisions", text: "Rename reports.py to summaries.py", status: "current", source: "O1", quote: "yes, rename it" }])));
    expect(bucket("decisions")[0].readback_items).toEqual([{ id: itemId("S", one, 1), readback_at: one, number: 1, how: "confirmation" }]);
    // Filed from the owner's yes, in the read-back's words: approved by the owner, worded by the agent.
    expect(bucket("decisions")[0].wording).toBe("agent");
    const both = await confirm(["Add the cache", "Add the counter"], "yes to both");
    // a new pass: its segments are numbered afresh
    await stop(proxy(answer([{ bucket: "decisions", text: "Owner approved the cache and the counter", status: "current", source: "O1", quote: "yes to both" }])));
    const decisions = bucket("decisions");
    expect(decisions[1].readback_items).toBeUndefined();
    // The items it names neither, so each is filed as the owner's decision from the yes (reading-settle.test.ts).
    expect(decisions.slice(2).map((d: { text: string; readback_items: unknown }) => [d.text, d.readback_items])).toEqual([
      ["Add the cache", [{ id: itemId("S", both, 1), readback_at: both, number: 1, how: "confirmation" }]],
      ["Add the counter", [{ id: itemId("S", both, 2), readback_at: both, number: 2, how: "confirmation" }]],
    ]);
  });

  it("a later 'yes' to something else is not taken for the yes to a read-back", async () => {
    await confirm(["Rename reports.py to summaries.py"]);
    await stop(proxy(answer([])));
    said(["agent", "Should I also bump the version?"], ["owner", "yes"]);
    await stop(proxy(answer([{ bucket: "decisions", text: "Bump the version", status: "current", source: "O1", quote: "yes" }])));
    // The first pass filed the confirmed item as the owner's decision (nothing else carried it); the later yes is not it.
    const [confirmed, bump] = bucket("decisions");
    expect(confirmed.text).toBe("Rename reports.py to summaries.py");
    expect(bump.text).toBe("Bump the version");
    expect(bump.readback_items).toBeUndefined();
  });

  it("an item the owner states in their own words with the yes is theirs, not the read-back's wording", async () => {
    await confirm(["Rename reports.py to summaries.py"], "yes, rename reports.py to summaries.py");
    await stop(proxy(answer([{ bucket: "decisions", text: "Rename reports.py to summaries.py", status: "current", source: "O1", quote: "rename reports.py to summaries.py" }])));
    const [rename] = bucket("decisions");
    // Tied by its words (the owner's own say the item), so it is the owner's own decision.
    expect(rename.readback_items?.[0]?.how).toBe("words");
    expect(rename.wording).toBeUndefined();
    expect(rename.author).toBe("owner");
  });

  it("the owner's words dropping an approved item settle it; the agent's words don't", async () => {
    const at = await confirm(["Add the cache", "Add the counter"]);
    said(["agent", "I'll skip the counter, it seems unneeded."], ["owner", "Forget the cache after all."]);
    await stop(
      proxy(
        answer(
          [],
          [
            { id: itemId("S", at, 2), status: "dropped", source: "A2", quote: "I'll skip the counter" },
            { id: itemId("S", at, 1), status: "dropped", source: "O2", quote: "Forget the cache after all" },
          ],
        ),
      ),
    );
    const status = Object.fromEntries(itemStatuses(loadConfig(project, env), join(state(), "S")).map((s) => [s.number, s.status]));
    expect(status).toEqual({ 1: "dropped", 2: "approved" });
  });
});
