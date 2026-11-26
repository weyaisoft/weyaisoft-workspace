// Who said it (owner, 2026-11-23; docs/reference-faults.md group 1): every segment of the transcript carries who wrote
// it, and only the owner's own words count as the owner's, for the read-back, the readers and the brief. These are the
// cases beyond the faults' own tests: other relay wordings and shapes from this PC's real transcripts, Claude Code's own
// messages, pasted text, entry kinds the reader doesn't know, the read-back through the hooks with nothing special done
// by the agent, the readers' authors and delegations, the brief's labels, and bucket files written before authors.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { authorPatterns, ownerWords, splitOwnerText } from "../src/author.js";
import { checkConfig } from "../src/check.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { readSegments } from "../src/reading.js";
import { lastReply } from "../src/transcript.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let n = 0;

const stamp = () => ({ uuid: `u${++n}`, timestamp: `2026-11-23T10:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z` });
const owner = (text: string, extra: object = {}) => ({ type: "user", ...stamp(), message: { role: "user", content: text }, ...extra });
const agent = (text: string) => ({ type: "assistant", ...stamp(), message: { role: "assistant", content: [{ type: "text", text }] } });
function raw(...entries: object[]): void {
  appendFileSync(transcript, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
}
const segs = () => readSegments(transcript, 0);
const roles = () => segs().segments.map((s) => `${s.role}:${s.text}`);

const hook = (name: string, extra: Record<string, unknown> = {}, session = "S", post?: Post) =>
  handle({ hook_event_name: name, session_id: session, transcript_path: transcript, cwd: project, ...extra } as never, env, post ?? (async () => ({ status: 500, body: null })));
const context = (out: HookOutput) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
const state = () => join(project, ".sieve", "state");
const rb = (session = "S") => JSON.parse(readFileSync(join(state(), session, "readback.json"), "utf8")) as { pending: unknown; confirmed: { owner: string; ended?: string }[] };

function systems(): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {} } } },
      roles: { batch: { model: "a", effort: null, fallbacks: [] } },
    }),
  );
}
let asked: string[] = [];
const proxy =
  (...answers: string[]): Post =>
  async (_url, _headers, body) => {
    asked.push((body as { messages: { content: string }[] }).messages[1]!.content);
    const a = answers.shift();
    return a === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: a } }] } };
  };
const answer = (items: object[], updates: object[] = []) => JSON.stringify({ items, updates, current_state: "" });
const bucket = (key: string) => JSON.parse(readFileSync(join(state(), "buckets", `${key}.json`), "utf8")).items as Record<string, any>[];
function seed(key: string, items: object[]): void {
  mkdirSync(join(state(), "buckets"), { recursive: true });
  writeFileSync(join(state(), "buckets", `${key}.json`), JSON.stringify({ items }));
}
const READBACK = "Read-back:\n1. Rename beta to shout.\n   Approving this will: change src/b.ts.\nConfirm?";

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-author-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
  asked = [];
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("who wrote each segment of the transcript", () => {
  it("relayed messages in their real T3 shapes are relayed, never the owner's; the owner's own 'From ...' openings stay the owner's", () => {
    const relays = [
      "From the Evo_Auth lead: our VM is removed from linux-host. We're taking that slot.",
      "From the memory-like-a-sieve thread, at the owner's request. Thanks for experiment 22.",
      "From Synapse_Overlay's agent: not ready yet; linux-host is powered off.",
      "From Sieve: yes to 1, 2 and 3, and 4A.",
      "Delegated task node:delegated-task:command%3Amcp%3Aabc (Compute ops) [completed]:\nI built all the compute ops.",
      "Act as the review sub-agent for this task.\n\nReview PR 12.",
    ];
    const own = ["From now on, keep the cache keys fixed.", "From what I can see the lead was right; use Redis.", "from the brainstorm what is left to build?"];
    raw(...relays.map((t) => owner(t, { promptSource: "sdk", entrypoint: "t3-code" })), ...own.map((t) => owner(t)));
    const got = segs().segments;
    expect(got.filter((s) => s.role === "relayed").map((s) => s.text)).toEqual(relays);
    expect(got.filter((s) => s.role === "owner").map((s) => s.text)).toEqual(own);
    expect(got.map((s) => s.key)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "O1", "O2", "O3"]);
  });

  it("Claude Code's own relays are told by their origin, and its own notices and summaries are set aside and counted", () => {
    raw(
      owner("The interchat-mod plugin sent a message:\n[interchat] New mail: use port 9300.", { origin: { kind: "plugin" } }),
      owner("<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>", { origin: { kind: "task-notification" } }),
      owner("The coordinator sent a message while you were working:\nStop at 20.", { isMeta: true, origin: { kind: "coordinator" } }),
      owner("This session is being continued from a previous conversation that ran out of context.\n\nThe owner decided to drop the cache.", { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
      // an older summary, written without the mark
      owner("This session is being continued from a previous conversation that ran out of context. The owner chose MySQL."),
      owner("<command-name>/compact</command-name>\n<command-message>compact</command-message>"),
      { type: "attachment", ...stamp(), attachment: { type: "queued_command", prompt: "<cross-session-message from=\"x\">use port 9400</cross-session-message>", origin: { kind: "peer" } } },
      owner("ok, go on"),
    );
    const read = segs();
    expect(read.segments.map((s) => `${s.role}:${s.text.split("\n")[0]}`)).toEqual([
      "relayed:The interchat-mod plugin sent a message:",
      "relayed:<cross-session-message from=\"x\">use port 9400</cross-session-message>",
      "owner:ok, go on",
    ]);
    expect(read.setAside).toMatchObject({ "user:task-notification": 1, "user:meta": 1, "user:compact summary": 1, "user:claude code": 2 });
    expect(read.unrecognised).toBe(0);
  });

  it("pasted text is pasted, and the owner's own words around it stay the owner's", () => {
    raw(
      owner("\n\n<pasted_content id=\"f713\">\nThe agent says: drop the legacy API and move to v2.\n</pasted_content id=\"f713\">\n\nwhy didn't you find this?", { origin: { kind: "human" } }),
      owner("Codex replied:\nUse SQLite, not Postgres.\nKeep the WAL on."),
      owner("Look at this:\n> We decided the ports must be above 9000.\n> Nothing below.\nI don't agree; keep 8317."),
      owner("I said:\nkeep it simple"),
      owner("<artifact-view-context artifact=\"611a\">\n{\"mode\":\"canvas\"}\n</artifact-view-context>\nmake the title bigger", { origin: { kind: "human" } }),
    );
    expect(roles()).toEqual([
      "pasted:The agent says: drop the legacy API and move to v2.",
      "owner:why didn't you find this?",
      "owner:Codex replied:",
      "pasted:Use SQLite, not Postgres.\nKeep the WAL on.",
      "owner:Look at this:",
      "pasted:We decided the ports must be above 9000.\nNothing below.",
      "owner:I don't agree; keep 8317.",
      "owner:I said:\nkeep it simple",
      "owner:make the title bigger",
    ]);
  });

  it("an entry, attachment, message part or origin of a kind the reader doesn't know is counted, never read as anyone's words", () => {
    raw(
      owner("add the cache"),
      { type: "owner-memo", ...stamp(), message: { role: "user", content: "also keep the TTL at 60" } },
      { type: "attachment", ...stamp(), attachment: { type: "brand_new_notice", prompt: "use port 1" } },
      { type: "user", ...stamp(), message: { role: "user", content: "use port 2" }, origin: { kind: "brand-new-origin" } },
      { type: "assistant", ...stamp(), message: { role: "assistant", content: [{ type: "new_part", text: "x" }, { type: "text", text: "On it." }] } },
      { type: "attachment", ...stamp(), attachment: { type: "hook_non_blocking_error", hookName: "PostToolUse", stderr: "boom" } },
    );
    const read = segs();
    expect(read.segments.map((s) => `${s.role}:${s.text}`)).toEqual(["owner:add the cache", "agent:On it."]);
    expect(read.unrecognisedKinds).toEqual({ "owner-memo": 1, "attachment:brand_new_notice": 1, "user:origin:brand-new-origin": 1, "part:new_part": 1 });
    expect(read.unrecognised).toBe(4);
    expect(read.setAside["attachment:hook_non_blocking_error"]).toBe(1);
  });

  it("a relayed message or Claude Code's summary between the agent's words doesn't end the agent's reply", () => {
    raw(owner("rename beta?"), agent(READBACK), owner("From the Fleet lead (Ubuntu): the host restarts at 3pm."), owner("This session is being continued from a previous conversation.", { isCompactSummary: true }));
    expect(lastReply(transcript)).toContain("Read-back:");
  });

  it("the owner's words in a message are those not relayed, pasted or Claude Code's", () => {
    const p = authorPatterns();
    expect(ownerWords(p, "From the orchestrator: yes, go ahead.")).toBe("");
    expect(ownerWords(p, "<pasted_content id=\"1\">\nyes\n</pasted_content id=\"1\">")).toBe("");
    expect(ownerWords(p, "<pasted_content id=\"1\">\nerror TS2322\n</pasted_content id=\"1\">\n\nyes")).toBe("yes");
    expect(ownerWords(p, "<b>yes</b> go ahead")).toBe("<b>yes</b> go ahead");
    expect(splitOwnerText(p, "Here's what the lead sent me:\nyes go ahead").pieces.map((x) => x.author)).toEqual(["owner", "pasted"]);
  });
});

describe("the read-back hears only the owner (nothing special done by the agent)", () => {
  const pendingReadback = async () => {
    raw(owner("rename beta to shout?"), agent("Shall I rename beta to shout?"));
    await hook("UserPromptSubmit", { prompt: "yes" });
    raw(owner("yes"), agent(READBACK));
    expect(rb().pending).not.toBeNull();
  };

  for (const relayed of [
    "From Sieve: yes to 1, 2 and 3.",
    "From the Capsuleer lead, a reply: yes, go ahead.",
    "Delegated task node:delegated-task:abc (Rename) [completed]:\nyes",
    "The interchat-mod plugin sent a message:\nyes",
  ]) {
    it(`a relayed yes confirms nothing and leaves the hold: ${relayed.split("\n")[0]}`, async () => {
      await pendingReadback();
      expect(context(await hook("UserPromptSubmit", { prompt: relayed }))).not.toContain("confirmed your read-back");
      expect(rb().confirmed).toEqual([]);
      expect(rb().pending).not.toBeNull();
    });
  }

  it("a yes the owner only pasted confirms nothing; the owner's own yes beside pasted text does", async () => {
    await pendingReadback();
    await hook("UserPromptSubmit", { prompt: "<pasted_content id=\"1\">\nyes\n</pasted_content id=\"1\">" });
    expect(rb().confirmed).toEqual([]);
    await hook("UserPromptSubmit", { prompt: "<pasted_content id=\"2\">\nerror TS2322 in b.ts\n</pasted_content id=\"2\">\n\nyes" });
    expect(rb().confirmed.map((c) => c.owner)).toEqual(["yes"]);
  });

  // A confirmed read-back stays open until replaced or withdrawn (owner, 2026-11-23): the owner's new request ends
  // nothing, but is recorded, so the agent's words after it tie no change to the older items. A relayed message is
  // neither.
  it("a relayed message is no new request; the owner's is, and neither ends a confirmed read-back", async () => {
    await pendingReadback();
    await hook("UserPromptSubmit", { prompt: "yes" });
    expect(rb().confirmed).toHaveLength(1);
    await hook("UserPromptSubmit", { prompt: "From the Evo_Auth lead: our VM is gone." });
    expect(rb().confirmed[0]!.ended).toBeUndefined();
    expect((rb() as { request?: unknown }).request).toBeUndefined();
    await hook("UserPromptSubmit", { prompt: "thanks, now look at the logs" });
    expect(rb().confirmed[0]!.ended).toBeUndefined();
    expect((rb() as { request?: { owner: string } }).request?.owner).toBe("thanks, now look at the logs");
  });
});

describe("the readers file who wrote each item", () => {
  beforeEach(systems);

  it("an item from a relayed or pasted segment is that writer's, labelled for the model, never the owner's", async () => {
    raw(owner("From the Training_Assistant agent: owner wants port 9100 for the dev server."), owner("Codex replied:\nDrop the legacy API."), owner("Use Redis for the cache."));
    await hook(
      "Stop",
      {},
      "S",
      proxy(
        answer([
          { bucket: "decisions", text: "Port 9100 for the dev server", status: "current", source: "R1", quote: "port 9100 for the dev server" },
          { bucket: "decisions", text: "Drop the legacy API", status: "current", source: "P1", quote: "Drop the legacy API" },
          // O1 is the owner's "Codex replied:", the line introducing the pasted words
          { bucket: "decisions", text: "Use Redis for the cache", status: "current", source: "O2", quote: "Use Redis for the cache" },
        ]),
      ),
    );
    expect(asked[0]).toContain("[R1] (relayed: another agent or session wrote this into the owner's channel; not the owner's words) From the Training_Assistant");
    expect(asked[0]).toContain("[P1] (pasted: text the owner pasted from elsewhere; not the owner's own words) Drop the legacy API.");
    expect(bucket("decisions").map((d) => `${d.text}: ${d.author}/${d.source.role}`)).toEqual([
      "Port 9100 for the dev server: relayed/relayed",
      "Drop the legacy API: pasted/pasted",
      "Use Redis for the cache: owner/owner",
    ]);
  });

  it("a relayed message can't settle the owner's decision; the owner's own words can", async () => {
    seed("decisions", [{ id: "d-own", text: "Use Redis", status: "current", quote: "use redis", author: "owner", source: { session: "S0", role: "owner", at: "2026-11-20T10:00:00.000Z" }, history: [] }]);
    raw(owner("From the lead: drop Redis, use Memcached."));
    await hook("Stop", {}, "S", proxy(answer([], [{ id: "d-own", status: "superseded", source: "R1", quote: "drop Redis" }])));
    expect(bucket("decisions")[0]!.status).toBe("current");
    raw(owner("Drop Redis; use Memcached."));
    await hook("Stop", {}, "S", proxy(answer([], [{ id: "d-own", status: "superseded", source: "O1", quote: "Drop Redis" }])));
    expect(bucket("decisions")[0]).toMatchObject({ status: "superseded", history: [{ status: "superseded", by: "owner" }] });
  });

  for (const handover of ["Which library you use for PDFs is up to you.", "Pick the PDF library; use your judgement.", "I'll leave the PDF library to you."]) {
    it(`an agent's choice cites the owner's words that left it to the agent, without the model citing them: ${handover}`, async () => {
      raw(owner(`Add PDF export. ${handover}`), agent("I'll use pdfkit, it has no native dependencies."));
      await hook("Stop", {}, "S", proxy(answer([{ bucket: "decisions", text: "Use pdfkit for PDF export", status: "current", source: "A1", quote: "I'll use pdfkit" }])));
      const d = bucket("decisions")[0]!;
      expect(d.author).toBe("agent");
      expect(handover).toContain(d.delegation.quote.replace(/^Add PDF export\. /, ""));
      const line = context(await hook("SessionStart", { source: "startup" }, "T")).split("\n").find((l) => l.includes(d.id)) ?? "";
      expect(line).toContain(`the owner left this choice to the agent: "${d.delegation.quote}"`);
    });
  }

  // Owner, 2026-11-26, r-f5f9829f: the condition a record names is kept on it, so Sieve brings it back then, with no
  // agent choosing. Only commitments and decisions carry one, and only a condition Sieve can observe.
  it("a commitment or decision keeps the condition the reader found; another bucket, or one Sieve can't observe, doesn't", async () => {
    raw(owner("Before committing, run the migration check. When you touch src/cache.ts keep the old key format. Use Redis. The service must stay fast."));
    await hook(
      "Stop",
      {},
      "S",
      proxy(
        answer([
          { bucket: "commitments_tasks", text: "Run the migration check before committing", status: "outstanding", who: "agent", source: "O1", quote: "Before committing, run the migration check", when: { event: "commit" } },
          { bucket: "decisions", text: "Keep the old key format in src/cache.ts", status: "current", source: "O1", quote: "When you touch src/cache.ts keep the old key format", when: { event: "edit", path: "src/cache.ts" } },
          { bucket: "problems_corrections", text: "The service was slow", status: "open", source: "O1", quote: "The service must stay fast", when: { event: "commit" } },
          { bucket: "decisions", text: "Use Redis", status: "current", source: "O1", quote: "Use Redis", when: { event: "edit", path: "/etc/hosts" } },
        ]),
      ),
    );
    expect(bucket("commitments_tasks")[0]!.when).toEqual({ event: "commit" });
    const [cache, redis] = bucket("decisions");
    expect(cache!.when).toEqual({ event: "edit", path: "src/cache.ts" });
    expect(redis!.when).toBeUndefined();
    const problem = bucket("problems_corrections")[0];
    expect(problem).toBeDefined();
    expect(problem!.when).toBeUndefined();
  });

  it("a problem the reader marks as a lesson keeps the mark; a fault, or an item in another bucket, doesn't take it", async () => {
    raw(owner("Why did that break?"), agent("I missed it because I ran only the test named after the change. The export also drops the last row."));
    await hook(
      "Stop",
      {},
      "S",
      proxy(
        answer([
          { bucket: "problems_corrections", text: "Lesson: run the tests that check the behaviour", status: "open", source: "A1", quote: "I ran only the test named after the change", lesson: true },
          { bucket: "problems_corrections", text: "The export drops the last row", status: "open", source: "A1", quote: "The export also drops the last row" },
          { bucket: "knowledge_facts", text: "Tests are scoped", status: "assumption", source: "A1", quote: "I ran only the test named after the change", lesson: true },
        ]),
      ),
    );
    const [lesson, fault] = bucket("problems_corrections");
    expect(lesson!.lesson).toBe(true);
    expect(fault!.lesson).toBeUndefined();
    expect(bucket("knowledge_facts")[0]!.lesson).toBeUndefined();
  });

  it("the reader's own citation is used when its words are the owner's; an agent's choice with no handing over cites nothing", async () => {
    raw(owner("Ports: whatever you think fits."), owner("Also add a health check."), agent("I'll use port 9000 and put the health check on /health."));
    await hook(
      "Stop",
      {},
      "S",
      proxy(
        answer([
          { bucket: "decisions", text: "Port 9000", status: "current", source: "A1", quote: "I'll use port 9000", delegated_by: { source: "O1", quote: "whatever you think fits" } },
          { bucket: "decisions", text: "Health check on /health", status: "current", source: "A1", quote: "health check on /health", delegated_by: { source: "A1", quote: "I'll use port 9000" } },
        ]),
      ),
    );
    const [port, health] = bucket("decisions");
    expect(port!.delegation.quote).toBe("whatever you think fits");
    // A1 is the agent's own words, not a handing over: the pattern finds the owner's nearest one instead
    expect(health!.delegation.quote).toBe("Ports: whatever you think fits.");
    raw(owner("Add a cache."), agent("I'll use an LRU cache."));
    await hook("Stop", {}, "S", proxy(answer([{ bucket: "decisions", text: "LRU cache", status: "current", source: "A1", quote: "I'll use an LRU cache" }])));
    expect(bucket("decisions")[2]!.delegation).toBeUndefined();
  });

  it("the agent's earlier view in Claude Code's summary is never filed as the owner's (found live, 2026-11-23)", async () => {
    raw(
      owner("This session is being continued from a previous conversation that ran out of context.\n\nThe guard was right to stop the first working copy.", { isCompactSummary: true }),
      agent("The guard was right to stop the first working copy, I think."),
    );
    await hook("Stop", {}, "S", proxy(answer([{ bucket: "decisions", text: "The guard was right to stop the first working copy", status: "current", source: "A1", quote: "The guard was right to stop the first working copy" }])));
    expect(asked[0]).not.toContain("[O1]");
    expect(bucket("decisions")[0]!.author).toBe("agent");
    const brief = context(await hook("SessionStart", { source: "startup" }, "T"));
    const lines = brief.split("\n");
    const at = lines.findIndex((l) => l.includes("The guard was right"));
    expect(lines.slice(0, at).reverse().find((l) => l.endsWith(":"))).toBe("Current decisions (the agent's own, not the owner's):");
  });

  it("the reading log reports what wasn't read, by kind, and `sieve check` reports the kinds it doesn't know", async () => {
    raw(owner("run it"), { type: "brand-new-kind", ...stamp(), message: { content: "?" } }, { type: "attachment", ...stamp(), attachment: { type: "hook_success" } }, agent("Done."));
    await hook("Stop", {}, "S", proxy(answer([])));
    const log = readFileSync(join(state(), "reading.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(log.at(-1)).toMatchObject({ unrecognised: { "brand-new-kind": 1 }, set_aside: { "attachment:hook_success": 1 } });
    expect(checkConfig(project, env).warnings.join("\n")).toMatch(/kinds the reader doesn't know.*brand-new-kind \(1, last 20/);
    // a pass with nothing to read still reports a kind it doesn't know
    raw({ type: "another-new-kind", ...stamp() });
    await hook("Stop", {}, "S", proxy());
    expect(readFileSync(join(state(), "reading.jsonl"), "utf8")).toContain("another-new-kind");
  });
});

describe("the brief shows who decided, and when", () => {
  const item = (id: string, text: string, status: string, extra: Record<string, unknown> = {}) => ({
    id,
    text,
    status,
    quote: text,
    source: { session: "11111111-2222-3333-4444-555555555555", role: "owner", at: "2026-11-21T09:00:00.000Z", ...((extra.source as object) ?? {}) },
    history: [],
    ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== "source")),
  });

  it("each section keeps the owner's items apart from the agent's, relayed, pasted and unrecorded ones, every line with its session and date", async () => {
    seed("goals_requirements", [
      item("g-1", "Ship the export", "current", { author: "owner" }),
      item("g-2", "Support Excel too", "current", { author: "relayed", source: { role: "relayed" } }),
    ]);
    seed("decisions", [
      item("d-1", "Use Redis", "current", { author: "owner", source: { said_at: "2026-11-22T08:00:00.000Z" } }),
      item("d-2", "Use pdfkit", "current", { author: "agent", source: { role: "agent", session: "T" } }),
      item("d-3", "Drop the legacy API", "current", { author: "pasted", source: { role: "pasted" } }),
      // filed before authors were kept
      item("d-4", "Keep port 8317", "current"),
    ]);
    seed("commitments_tasks", [item("c-1", "Write the export docs", "outstanding", { author: "agent", who: "agent", source: { role: "agent" } })]);
    const brief = context(await hook("SessionStart", { source: "startup" }, "T"));
    expect(brief).toContain("Goals (the owner's):\n- Ship the export (session 11111111, 2026-11-21)");
    expect(brief).toContain("Goals (relayed from another agent or session, not the owner's):\n- Support Excel too (session 11111111, 2026-11-21)");
    expect(brief).toContain("Current decisions (the owner's):\n- Use Redis [d-1] (session 11111111, 2026-11-22)");
    expect(brief).toContain("Current decisions (the agent's own, not the owner's):\n- Use pdfkit [d-2] (this session, 2026-11-21)");
    expect(brief).toContain("Current decisions (pasted by the owner from elsewhere, not the owner's own words):\n- Drop the legacy API [d-3]");
    expect(brief).toContain("Current decisions (author not recorded):\n- Keep port 8317 [d-4] (session 11111111, 2026-11-21)");
    expect(brief).toContain("Outstanding work (the agent's own, not the owner's):\n- Write the export docs [c-1]");
  });

  it("bucket files written before authors were kept still load: an agent's words stay the agent's, the rest say 'author not recorded'", async () => {
    // the shape of this repo's real buckets on 2026-11-23: no author, source.role owner or agent, no said_at
    seed("decisions", [
      { id: "d-a", text: "Agent picked SQLite", status: "current", quote: "q", source: { session: "old", role: "agent", at: "2026-11-21T19:51:38.012Z" }, history: [{ at: "2026-11-21T19:51:38.012Z", status: "current", session: "old" }] },
      { id: "d-o", text: "Owner channel said tabs", status: "current", quote: "q", source: { session: "old", role: "owner", at: "2026-11-21T19:51:38.012Z" }, history: [] },
    ]);
    const brief = context(await hook("SessionStart", { source: "startup" }, "T"));
    expect(brief).toContain("Current decisions (the agent's own, not the owner's):\n- Agent picked SQLite [d-a] (session old, 2026-11-21)");
    expect(brief).toContain("Current decisions (author not recorded):\n- Owner channel said tabs [d-o] (session old, 2026-11-21)");
    expect(brief).not.toContain("Current decisions (the owner's)");
  });
});
