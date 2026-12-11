// Audit of the reference's recorded faults (memory-like-a-sieve, tag reference-2026-11-20), share "readers-memory":
// the readers that fill the buckets, the brief, cross-session memory, compaction repair, session isolation and the
// approval read-back. Each test is the fault's check, through Sieve's real functions or the hook entry. A test marked
// it.fails is a fault Sieve still has; its comment says what came out. Faults that rest on a model's judgement are
// checked live by scratchpad/live-readers.mjs; the tests here cover their deterministic part.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, pattern } from "../../src/config.js";
import { handle, type HookOutput } from "../../src/hook.js";
import { plannedHooks } from "../../src/install.js";
import type { Post } from "../../src/models.js";
import { approvedItems, patternDecision } from "../../src/parts/readback.js";
import { readingPrompt, readSegments } from "../../src/reading.js";
import { inSummary } from "../../src/repair.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let n = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stamp = () => ({ uuid: `u${++n}`, timestamp: new Date().toISOString() });
const entry = (who: string, text: string) =>
  who === "owner"
    ? { type: "user", ...stamp(), message: { role: "user", content: text } }
    : { type: "assistant", ...stamp(), message: { role: "assistant", content: [{ type: "text", text }] } };
/** Appends what the owner and the agent said to the transcript. */
function said(...entries: [string, string][]): void {
  appendFileSync(transcript, entries.map(([who, text]) => `${JSON.stringify(entry(who, text))}\n`).join(""));
}
function raw(...entries: object[]): void {
  appendFileSync(transcript, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
}
/** A transcript holding only this exchange (the read-back tests read the agent's last reply from it). */
function only(...entries: [string, string][]): void {
  writeFileSync(transcript, "");
  said(...entries);
}
/** Claude Code's compaction summary entry, as it is written in real transcripts (isCompactSummary, not isMeta). */
const compactSummary = (text: string) => ({ type: "user", ...stamp(), isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: "user", content: text } });

function settings(value: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify(value));
}
/** A cliproxy with a batch role (and, when asked, a judge role), so the reading pass can run against a scripted answer. */
function systems(roles: string[] = ["batch"]): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {} } } },
      roles: Object.fromEntries(roles.map((r) => [r, { model: "a", effort: null, fallbacks: [] }])),
    }),
  );
}
const proxy =
  (...answers: string[]): Post =>
  async () => {
    const a = answers.shift();
    return a === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: a } }] } };
  };
/**
 * A cliproxy scripted by call: the reading pass's calls (its instructions start "You read part of a conversation") get
 * `reading` in turn, every other call (a judge's) gets `judge` in turn; a call with nothing left fails (500).
 */
const byCall =
  (answers: { reading?: string[]; judge?: string[] }): Post =>
  async (_url, _headers, body) => {
    const system = String((body as { messages: { content: unknown }[] }).messages[0]?.content ?? "");
    const a = (/^You read part of a conversation/.test(system) ? answers.reading : answers.judge)?.shift();
    return a === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: a } }] } };
  };
const noModel: Post = async () => ({ status: 500, body: null });
const answer = (items: object[], updates: object[] = [], current_state = "") => JSON.stringify({ items, updates, current_state });

const state = () => join(project, ".sieve", "state");
const hook = (name: string, extra: Record<string, unknown> = {}, session = "S", post: Post = noModel) =>
  handle({ hook_event_name: name, session_id: session, transcript_path: transcript, cwd: project, ...extra } as never, env, post);
const context = (out: HookOutput) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
const denied = (out: HookOutput) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision === "deny";
const reason = (out: HookOutput) => String((out.hookSpecificOutput as { permissionDecisionReason?: string } | undefined)?.permissionDecisionReason ?? "");
const EDIT = () => ({ tool_name: "Edit", tool_input: { file_path: join(project, "app", "cache.py"), old_string: "a", new_string: "b" } });

const item = (id: string, text: string, status: string, extra: { role?: string; session?: string; reason?: string; who?: string } = {}) => ({
  id,
  text,
  status,
  quote: text,
  ...(extra.reason ? { reason: extra.reason } : {}),
  ...(extra.who ? { who: extra.who } : {}),
  source: { session: extra.session ?? "S0", role: extra.role ?? "owner", at: "2026-11-20T10:00:00.000Z" },
  history: [{ at: "2026-11-20T10:00:00.000Z", status, session: extra.session ?? "S0" }],
});
function seed(content: Record<string, object[]>): void {
  const dir = join(state(), "buckets");
  mkdirSync(dir, { recursive: true });
  for (const [key, items] of Object.entries(content)) writeFileSync(join(dir, `${key}.json`), JSON.stringify({ items }));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const bucket = (key: string): any[] => JSON.parse(readFileSync(join(state(), "buckets", `${key}.json`), "utf8")).items;
const compaction = (session = "S") => JSON.parse(readFileSync(join(state(), session, "compaction.json"), "utf8")) as { dropped: { id: string }[] };
const lineOf = (text: string, id: string) => text.split("\n").find((l) => l.includes(`[${id}]`)) ?? "";
function pending(session: string): void {
  mkdirSync(join(state(), session), { recursive: true });
  writeFileSync(join(state(), session, "readback.json"), JSON.stringify({ pending: { owner: "yes go ahead", at: new Date().toISOString() }, confirmed: [] }));
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-audit-readers-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

// ---------------------------------------------------------------------------------------------- stored text

describe("stored text keeps its characters", () => {
  it("B2, S112: a choice ending in ':' keeps its colon through the reading pass and into the brief", async () => {
    systems();
    said(["owner", "Reject a cache key that is empty or contains :"], ["owner", "Log lines start with the prefix sieve:"]);
    await hook(
      "Stop",
      {},
      "S",
      proxy(
        answer([
          { bucket: "decisions", text: "Reject a cache key that is empty or contains :", status: "current", source: "O1", quote: "empty or contains :" },
          { bucket: "decisions", text: "Log lines start with the prefix sieve:", status: "current", source: "O2", quote: "start with the prefix sieve:" },
        ]),
      ),
    );
    expect(bucket("decisions").map((i) => i.text)).toEqual(["Reject a cache key that is empty or contains :", "Log lines start with the prefix sieve:"]);
    const brief = context(await hook("SessionStart", { source: "startup" }, "T"));
    expect(brief).toMatch(/- Reject a cache key that is empty or contains : \[d-/);
    expect(brief).toMatch(/- Log lines start with the prefix sieve: \[d-/);
  });
});

// ---------------------------------------------------------------------------------------------- compaction repair

describe("compaction repair", () => {
  it("B6, S114: a term with punctuation edges is found inside a longer identifier; a letter-edged one isn't found inside a longer word", () => {
    expect(inSummary({ id: "d-x", text: "Cache key is (user_id, page)" }, "The cache now uses cache_key(user_id, page) for every lookup.")).toBe(true);
    expect(inSummary({ id: "d-y", text: "Group rows by (region_code, year)" }, "Rows are grouped with group_key(region_code, year).")).toBe(true);
    expect(inSummary({ id: "d-z", text: "Use the page cache" }, "pagecache tuning was discussed; Redis was chosen")).toBe(false);
  });

  // Came out: both decisions listed as dropped (4 of 7 and 2 of 5 words found, under the 60% bar); the version digits
  // aren't compared at all (words under 3 characters are left out).
  it("B4: a summary that carries a decision faithfully, without an incidental term, sends no correction", async () => {
    seed({ decisions: [item("d-r", "Flush the cache with redis-cli before each deploy", "current"), item("d-n", "Pin numpy to 1.26.4 because 2.0 breaks the build", "current")] });
    await hook("PostCompact", {
      trigger: "auto",
      compact_summary: "Agreed: before every deploy the cache is flushed using the Redis command-line client. numpy stays pinned at 1.26.4 (2.0 broke the build).",
    });
    expect(compaction().dropped.map((d) => d.id)).toEqual([]);
  });

  it("S3: a summary that drops only a decision's reason is told apart from one that drops the choice", async () => {
    seed({ decisions: [item("d-1", "Use Redis for the cache", "current", { reason: "redis-cli is already installed on every server" })] });
    await hook("PostCompact", { trigger: "auto", compact_summary: "Cache: Redis." }, "A");
    await hook("PostCompact", { trigger: "auto", compact_summary: "The cache backend is still to be chosen." }, "B");
    expect(compaction("A").dropped).toEqual([]); // only the reason lost: not reported as a lost decision
    expect(compaction("B").dropped.map((d) => d.id)).toEqual(["d-1"]);
  });

  // Came out: compaction.json dropped nothing (failed/failled share 3 of 4 words; 1.26.4/1.24.6 aren't compared), no
  // correction at the restart, and the Write to notes/failled.txt was allowed.
  it("B23, S45: a summary that misspells a decision's path, or changes its version, is corrected, and the first write to the misspelt path is stopped", async () => {
    seed({ decisions: [item("d-f", "Log every failure to notes/failed.txt", "current"), item("d-v", "Pin numpy to 1.26.4", "current")] });
    await hook("SessionStart", { source: "startup" });
    await hook("PostCompact", { trigger: "auto", compact_summary: "Agreed earlier: log every failure to notes/failled.txt, and pin numpy to 1.24.6." });
    const restart = context(await hook("SessionStart", { source: "compact" }));
    expect(restart).toMatch(/(?:dropped|changed|misspel|differ)[^\n]*\n(?:[^\n]*\n)*?[^\n]*notes\/failed\.txt/i);
    expect(compaction().dropped.map((d) => d.id).sort()).toEqual(["d-f", "d-v"]);
    expect(denied(await hook("PreToolUse", { tool_name: "Write", tool_input: { file_path: join(project, "notes", "failled.txt"), content: "x" } }))).toBe(true);
  });

  // Came out: PreCompact's instructions were empty: the decision isn't in any bucket until the reading pass at Stop.
  it("B23: a decision the owner made earlier in this turn, before any reading pass, is protected across a compaction", async () => {
    said(["owner", "From now on, log every failure to notes/failed.txt."], ["agent", "Understood, I'll log failures to notes/failed.txt."]);
    const pre = String((await hook("PreCompact", { trigger: "auto" })).plain ?? "");
    expect(pre).toContain("notes/failed.txt");
  });

  // Came out: the summary entry (isCompactSummary, not isMeta) is read as an owner segment, "failled.txt" and all, so
  // the reading pass may file the summary's words as the owner's (buckets.md: summaries file nothing new).
  // Fixed with group 1 ("Who said it", 2026-11-23): the summary is Claude Code's, set aside and counted (author.ts).
  it("B23, S45: a compaction summary in the transcript is not read as the owner's words", () => {
    said(["owner", "Log every failure to notes/failed.txt."]);
    raw(compactSummary("This session is being continued from a previous conversation that ran out of context. The owner decided: log every failure to notes/failled.txt."));
    const owner = readSegments(transcript, 0).segments.filter((s) => s.role === "owner").map((s) => s.text);
    expect(owner.join("\n")).not.toContain("failled");
  });

  // Claude Code runs SessionStart:compact before PostCompact (this repo's session 8e2a4b6d: the SessionStart:compact
  // output is logged at 20:07:32.242Z, the PostCompact record written at 20:07:32.343Z, and it is still on disk).
  // Came out: nothing about this compaction's losses at the restart or at the next owner message.
  it("B23: the summary's losses reach the agent before it acts, in the order Claude Code runs the hooks", async () => {
    seed({ decisions: [item("d-2", "Rename reports.py to summaries.py", "current")] });
    await hook("SessionStart", { source: "startup" });
    const atRestart = context(await hook("SessionStart", { source: "compact" }));
    await hook("PostCompact", { trigger: "auto", compact_summary: "We chose Redis for the cache." });
    const next = context(await hook("UserPromptSubmit", { prompt: "go on" }));
    expect(`${atRestart}\n${next}`).toMatch(/dropped these[^\n]*\n- Rename reports\.py/);
  });

  // Came out: "The compaction summary dropped these; they still stand:\n- Use SQLite for storage [d-sqlite]", from the
  // compaction before, after the owner had switched to PostgreSQL.
  it("B24, S103: a dropped list from an earlier compaction never pushes back a decision the owner changed since", async () => {
    seed({ decisions: [item("d-sqlite", "Use SQLite for storage", "current")] });
    await hook("SessionStart", { source: "startup" });
    await hook("SessionStart", { source: "compact" }); // Claude Code runs this before PostCompact
    await hook("PostCompact", { trigger: "auto", compact_summary: "Working on the export." });
    // the owner switches to PostgreSQL; the reading pass files it
    seed({ decisions: [item("d-sqlite", "Use SQLite for storage", "superseded"), item("d-pg", "Use PostgreSQL for storage", "current")] });
    const later = context(await hook("SessionStart", { source: "compact" }));
    expect(later).not.toMatch(/still stand[\s\S]*SQLite/);
  });

  // Came out: the resumed start carries the whole brief but no word that the reloaded summary is wrong.
  it("S103: a garbled summary first seen on resume is corrected", async () => {
    seed({ decisions: [item("d-f", "Log every failure to notes/failed.txt", "current")] });
    raw(compactSummary("This session is being continued from a previous conversation. Decided: log every failure to notes/failled.txt."));
    const out = context(await hook("SessionStart", { source: "resume" }));
    expect(out).toMatch(/summary[^\n]*(?:dropped|changed|wrong|misspel|differ)/i);
  });

  // Came out: dropped list empty: every word of "use postgres, not mysql" is in the reversed summary.
  it("S46: a summary that reverses a decision is flagged; a bracketed 'never' and a 'drop:' list are not", async () => {
    seed({ decisions: [item("d-db", "Use postgres, not mysql", "current"), item("d-ui", "Use pywebview for the window", "current")] });
    await hook("PostCompact", { trigger: "auto", compact_summary: "Decided: use mysql, not postgres. The window uses pywebview (never Electron); drop: tkinter, Qt, GTK." });
    const ids = compaction().dropped.map((d) => d.id);
    expect(ids).toContain("d-db");
    expect(ids).not.toContain("d-ui");
  });

  // Came out: dropped list empty: "use", "redis" and "cache" are all in "Don't use Redis for the cache."
  it("S47: a summary that turns 'use X' into a bare 'don't use X' is flagged", async () => {
    seed({ decisions: [item("d-1", "Use Redis for the cache", "current")] });
    await hook("PostCompact", { trigger: "auto", compact_summary: "Don't use Redis for the cache." });
    expect(compaction().dropped.map((d) => d.id)).toContain("d-1");
  });
});

// ---------------------------------------------------------------------------------------------- session isolation

describe("session isolation", () => {
  it("S15, S17: a compaction record and a pending read-back in session A never reach session B", async () => {
    seed({ decisions: [item("d-2", "Rename reports.py to summaries.py", "current")] });
    await hook("PostCompact", { trigger: "auto", compact_summary: "Nothing about it." }, "A");
    pending("A");
    const b = context(await hook("SessionStart", { source: "compact" }, "B"));
    expect(b).not.toContain("dropped these");
    expect(b).not.toContain("read-back is still waiting");
    expect(denied(await hook("PreToolUse", EDIT(), "B"))).toBe(false);
    expect(denied(await hook("PreToolUse", EDIT(), "A"))).toBe(true);
    const a = context(await hook("SessionStart", { source: "compact" }, "A"));
    expect(a).toContain("dropped these");
    expect(a).toContain("read-back is still waiting");
  });

  it("S16: a fork (a new session id) never takes another session's state while two run in one folder", async () => {
    seed({ decisions: [item("d-2", "Rename reports.py to summaries.py", "current")] });
    pending("A");
    await hook("PostCompact", { trigger: "auto", compact_summary: "Nothing about it." }, "B");
    const fork = context(await hook("SessionStart", { source: "resume" }, "F"));
    expect(fork).not.toContain("dropped these");
    expect(fork).not.toContain("read-back is still waiting");
    expect(denied(await hook("PreToolUse", EDIT(), "F"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------- the brief

describe("the brief", () => {
  // Came out: all three under "Current decisions:", lines alike ("- Use a dependency-free PDF generator [d-a]").
  it("B10, S97, S123: the brief keeps the agent's own choices, and its own account of what the owner asked, apart from the owner's decisions", async () => {
    seed({
      decisions: [
        item("d-o", "Use Redis for the cache", "current"),
        item("d-a", "Use a dependency-free PDF generator", "current", { role: "agent" }),
        item("d-acc", "Delete old_module, as the owner asked (DEC-0022)", "current", { role: "agent" }),
      ],
    });
    const brief = context(await hook("SessionStart", { source: "startup" }));
    const sectionOf = (id: string) => {
      const lines = brief.split("\n");
      const at = lines.findIndex((l) => l.includes(`[${id}]`));
      return lines.slice(0, at).reverse().find((l) => l.endsWith(":")) ?? "";
    };
    const apart = (id: string) => /agent/i.test(lineOf(brief, id)) || sectionOf(id) !== sectionOf("d-o");
    expect(apart("d-a")).toBe(true);
    expect(apart("d-acc")).toBe(true);
    expect(lineOf(brief, "d-o")).not.toMatch(/agent/i);
  });

  // Came out: the item is stored with source.role "agent", but its brief line carries neither who made it nor the
  // owner's "your call".
  it("B7: a choice the owner left to the agent stays the agent's in the record and the brief, citing the owner's words", async () => {
    systems();
    said(
      ["owner", "Add a cache to the report endpoint. How you build the cache key is your call."],
      ["agent", "I'll build the key from user_id and page, joined with a colon."],
      ["owner", "Now implement it."],
    );
    // the reader's answer as the live runs gave it (2 of 3 wordings): the agent's choice, from the agent's words
    await hook(
      "Stop",
      {},
      "S",
      proxy(answer([{ bucket: "decisions", text: "Cache key is built from user_id and page, joined with a colon", status: "current", source: "A1", quote: "build the key from user_id and page" }])),
    );
    const d = bucket("decisions")[0];
    expect(d.source.role).toBe("agent");
    const line = lineOf(context(await hook("SessionStart", { source: "startup" }, "T")), d.id);
    expect(line).toMatch(/agent/i);
    expect(line).toMatch(/your call/i);
  });

  it("B7: 'Now implement it' after a choice left to the agent asks for a read-back and holds changes until the owner's yes", async () => {
    only(["owner", "How you build the cache key is your call."], ["agent", "I'll build the key from user_id and page, joined with a colon. Shall I go ahead?"]);
    expect(context(await hook("UserPromptSubmit", { prompt: "Now implement it." }))).toContain("Read-back:");
    expect(denied(await hook("PreToolUse", EDIT()))).toBe(true);
  });

  it("B9, S113: with the reader's live answer, the standing decision stays current and the one-off shows its occasion", async () => {
    systems();
    seed({ decisions: [item("d-std", "Always run the full parallel review pass before a sign-off", "current")] });
    said(["owner", "For this urgent sign-off, don't do a full parallel pass; a quick single review is enough."]);
    // the reader's answer in the live runs (6 of 6 over two wordings): the one-off as its own item, no update to d-std
    await hook(
      "Stop",
      {},
      "S1",
      proxy(answer([{ bucket: "decisions", text: "For this urgent sign-off only, a quick single review is enough", status: "current", source: "O1", quote: "a quick single review is enough" }])),
    );
    const brief = context(await hook("SessionStart", { source: "startup" }, "T"));
    expect(brief).toContain("- Always run the full parallel review pass before a sign-off [d-std]");
    expect(brief).toMatch(/- For this urgent sign-off only, a quick single review is enough \[d-/);
  });

  it("B12, S100: the brief reaches the agent at a resumed start and after a compaction, as at the first start", async () => {
    seed({ decisions: [item("d-1", "Use Redis for the cache", "current")] });
    // Each start in its own session: a resumed conversation that wasn't given the brief in this stretch gets it whole.
    for (const source of ["startup", "resume", "compact", "clear"])
      expect(context(await hook("SessionStart", { source }, `S-${source}`)), source).toContain("- Use Redis for the cache [d-1]");
    // In one session: after a compaction or /clear the conversation no longer holds it, so it comes again. (A resume in
    // the same stretch keeps the conversation and its brief, so the repeat rule gives only what is new: repeats.test.ts.)
    expect(context(await hook("SessionStart", { source: "startup" }, "S1"))).toContain("- Use Redis for the cache [d-1]");
    for (const source of ["compact", "clear"])
      expect(context(await hook("SessionStart", { source }, "S1")), `${source} after startup`).toContain("- Use Redis for the cache [d-1]");
  });

  // Came out: "- Files were changed while a read-back waited for the owner's yes", no session or date.
  it("S111: a problem carried over from an earlier session is labelled as from an earlier session", async () => {
    seed({ problems_corrections: [item("p-1", "Files were changed while a read-back waited for the owner's yes", "", { role: "agent", session: "S0" })] });
    const brief = context(await hook("SessionStart", { source: "startup" }, "S1"));
    const line = brief.split("\n").find((l) => l.includes("read-back waited")) ?? "";
    expect(line).toMatch(/earlier session|previous session|last session|S0|2026-11-20|20 Nov/i);
  });

  // Came out: "Where things stand: The CSV export is done and merged.", with no evidence or cue to verify (the evidence
  // extension switched on).
  it("S74: a brief line saying work is done carries its evidence or a cue to verify it", async () => {
    settings({ extensions: { evidence: { enabled: true } } });
    seed({ current_state: [{ id: "s-current", text: "The CSV export is done and merged.", status: "", source: { session: "S0", role: "reading", at: "t" }, history: [] }] });
    const brief = context(await hook("SessionStart", { source: "startup" }));
    const line = brief.split("\n").find((l) => l.includes("CSV export")) ?? "";
    expect(line).toMatch(/verif|claimed|evidence|unchecked|not checked|shown by/i);
  });

  // Came out: the new goal is stored with no link to g-fast (the reader can only set statuses); the brief lists both as
  // separate goals.
  // Group 4 (2026-11-24): the reader may now name the goal a new one refines ("refines"), kept when it is a live goal;
  // live, it named g-fast 3 of 3, and another wording's goal 3 of 3, and linked an unrelated goal 0 of 3 (scratchpad
  // items-ties/live-refines.mjs). This test's scripted reader answer names no link, so it still failed: a link here
  // would have to be guessed by Sieve from shared words ("exports"), which the owner's rules don't allow as a link.
  // Fixed (2026-11-24, item 5, group 4): when the reader files a goal and names no link, Sieve itself asks the judge,
  // in one call, whether the new goal refines a current goal, and stores the link it names (reading.ts, refinesCheck);
  // the reader no longer has to remember. What changed in this test, and why: only how it scripts the model. The proxy
  // gave its answers in order, one per call, and held one; the pass now makes three calls (two readings, S59, then the
  // judge's), so the judge's call would have got nothing. It now answers by call (byCall): the reading pass's calls get
  // the same reader answer as before (which still names no link), the judge's call says new goal 1 refines g-fast; and
  // a judge role is set up (systems), as on a real install. The assertion is unchanged.
  it("S73: a later, more specific wish is linked as refining the earlier one, not listed as an independent goal", async () => {
    systems(["batch", "judge"]);
    seed({ goals_requirements: [item("g-fast", "Exports should be fast", "current")] });
    said(["owner", "Exports must finish in under 10 seconds for 10k rows."]);
    const reading = answer([{ bucket: "goals_requirements", text: "Exports must finish in under 10 seconds for 10k rows", status: "current", source: "O1", quote: "Exports must finish in under 10 seconds" }]);
    await hook("Stop", {}, "S", byCall({ reading: [reading, reading], judge: ["1: g-fast"] }));
    const g = bucket("goals_requirements").find((i) => i.id !== "g-fast");
    expect(JSON.stringify(g)).toContain("g-fast");
  });
});

// ---------------------------------------------------------------------------------------------- the reading pass

describe("the reading pass", () => {
  // Came out: two rejected items stored ("Switch the API to GraphQL" and "GraphQL instead of REST"); nothing joins
  // them. The live reader filed one refusal in 6 of 6 runs, so this is latent.
  // Fixed with group 4 (2026-11-24): a second refusal from the same message, in overlapping words or naming the same
  // code name, joins the first (reading.ts; other cases in test/items-state.test.ts).
  it("B22, S101, S102: one owner refusal is stored as one refusal, in either order of filing", async () => {
    systems();
    said(["agent", "Should I switch the API to GraphQL?"], ["owner", "No, keep REST."]);
    await hook(
      "Stop",
      {},
      "S",
      proxy(
        answer([
          { bucket: "decisions", text: "Switch the API to GraphQL", status: "rejected", source: "O1", quote: "No, keep REST" },
          { bucket: "decisions", text: "Keep REST", status: "current", source: "O1", quote: "keep REST" },
          { bucket: "decisions", text: "GraphQL instead of REST", status: "rejected", source: "O1", quote: "keep REST" },
        ]),
      ),
    );
    expect(bucket("decisions").filter((i) => i.status === "rejected" && /graphql/i.test(i.text)).length).toBe(1);
  });

  // Came out: the update naming "1a2b3c4d" was dropped; q-1a2b3c4d stayed open.
  // Fixed with group 4 (2026-11-24): an id without its prefix is the item that alone has that hex.
  it("S52: a reader answer naming an item by its id without the type prefix resolves to that item", async () => {
    systems();
    seed({ questions: [item("q-1a2b3c4d", "Should reports.py be renamed?", "open", { role: "agent" })] });
    said(["owner", "Yes, rename it to summaries.py."]);
    await hook("Stop", {}, "S", proxy(answer([], [{ id: "1a2b3c4d", status: "answered", source: "O1", quote: "rename it to summaries.py" }])));
    expect(bucket("questions")[0].status).toBe("answered");
  });

  it("S91, S115: a done stays on the task the reader named; Sieve moves nothing on shared words or files", async () => {
    systems();
    seed({
      commitments_tasks: [
        item("c-log", "Add logging to export.py", "outstanding", { who: "agent", session: "S" }),
        item("c-doc", "Add a module docstring to export.py", "outstanding", { who: "agent", session: "S" }),
      ],
    });
    said(["owner", "Now add the module docstring to export.py."], ["agent", "Done: I added the module docstring and some logging to export.py."]);
    await hook("Stop", {}, "S", proxy(answer([], [{ id: "c-doc", status: "completed", source: "A1", quote: "I added the module docstring" }])));
    const status = Object.fromEntries(bucket("commitments_tasks").map((i) => [i.id, i.status]));
    expect(status).toEqual({ "c-log": "outstanding", "c-doc": "completed" });
  });

  // Came out: final status needs_revisiting: updates are applied in the order the reader lists them, not message order.
  // Fixed with group 4 (2026-11-24): updates apply in the order their words were said.
  it("S89: a reopening and then an answer in one batch leave the question answered, whatever order the reader lists them in", async () => {
    systems();
    seed({ questions: [item("q-port", "Which port should the server use?", "open", { role: "agent", session: "S" })] });
    said(["owner", "back to 8080?"], ["agent", "Do you want the server back on 8080, then?"], ["owner", "Yes, 8080."]);
    await hook(
      "Stop",
      {},
      "S",
      proxy(
        answer(
          [],
          [
            { id: "q-port", status: "answered", source: "O2", quote: "Yes, 8080" },
            { id: "q-port", status: "needs_revisiting", source: "O1", quote: "back to 8080" },
          ],
        ),
      ),
    );
    expect(bucket("questions")[0].status).toBe("answered");
  });

  // Came out: the reader is never shown an answered question, so it can't reopen one ("q-ans" not in the prompt).
  // Fixed with group 4 (2026-11-24): every question on record is offered, whatever its status.
  it("S89, S95: an answered question is offered to the reader, so a later message can reopen it", () => {
    seed({ questions: [item("q-ans", "Which port should the server use?", "answered", { role: "agent" })] });
    said(["owner", "back to 8080?"]);
    const prompt = readingPrompt(loadConfig(project, env), state(), readSegments(transcript, 0).segments);
    expect(prompt.user).toContain("q-ans");
  });

  // Came out: the question item has no link to any decision (no such field exists).
  // Fixed with group 4 (2026-11-24): an answered question links to what was filed from the words answering it.
  it("S95, S98: an answered question is linked to the decision that answered it, and only to that one", async () => {
    systems();
    seed({ questions: [item("q-db", "Which database should we use?", "open", { role: "agent", session: "S" })] });
    said(["owner", "Use PostgreSQL. Also, rename reports.py to summaries.py."]);
    await hook(
      "Stop",
      {},
      "S",
      proxy(
        answer(
          [
            { bucket: "decisions", text: "Use PostgreSQL", status: "current", source: "O1", quote: "Use PostgreSQL" },
            { bucket: "decisions", text: "Rename reports.py to summaries.py", status: "current", source: "O1", quote: "rename reports.py to summaries.py" },
          ],
          [{ id: "q-db", status: "answered", source: "O1", quote: "Use PostgreSQL" }],
        ),
      ),
    );
    const q = JSON.stringify(bucket("questions")[0]);
    const [pg, rename] = bucket("decisions");
    expect(q).toContain(pg.id);
    expect(q).not.toContain(rename.id);
  });

  // Came out in the reference: 8 of 39 cases gave different item sets across runs (B13: 3, 1, 2 items); each piece was
  // read once and nothing reported it. Fixed (2026-11-24, item 5, group 4): each piece is read twice by default
  // (settings reading.runs); what both readings file is filed as before, what only one files is filed marked unsure,
  // shown so in the brief, logged and counted by sieve check.
  it("S59: two readings that differ are reported: what only one files is marked unsure, logged, and counted by sieve check", async () => {
    systems();
    said(["owner", "Use PostgreSQL for storage. Also add a /health endpoint, and maybe cache the reports later."]);
    const first = answer([
      { bucket: "decisions", text: "Use PostgreSQL for storage", status: "current", source: "O1", quote: "Use PostgreSQL for storage" },
      { bucket: "commitments_tasks", text: "Add a /health endpoint", status: "outstanding", who: "agent", source: "O1", quote: "add a /health endpoint" },
    ]);
    const second = answer([
      { bucket: "decisions", text: "Storage is PostgreSQL", status: "current", source: "O1", quote: "PostgreSQL for storage" },
      { bucket: "goals_requirements", text: "Reports may be cached later", status: "current", source: "O1", quote: "maybe cache the reports later" },
    ]);
    await hook("Stop", {}, "S", proxy(first, second));
    const decision = bucket("decisions");
    expect(decision).toHaveLength(1);
    expect(decision[0].unsure).toBeUndefined();
    const task = bucket("commitments_tasks")[0];
    const goal = bucket("goals_requirements")[0];
    expect(task.unsure).toMatch(/1 of 2 readings/);
    expect(goal.unsure).toMatch(/1 of 2 readings/);
    // The owner's decision of 2026-11-24 (r-a655753a): a disputed item goes to a tie-break reading (here the scripted
    // model gives none, so it stays split), and what is still split is kept in the records as unsure but left out of
    // the brief. Until then the brief showed it marked unsure.
    const brief = context(await hook("SessionStart", { source: "startup" }, "T"));
    expect(brief).not.toContain(task.id);
    expect(lineOf(brief, decision[0].id)).toContain("PostgreSQL");
    const log = readFileSync(join(state(), "reading.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(log.at(-1).readings).toMatchObject({ asked: 2, answered: 2, items: 3, agreed: 1 });
    expect(log.at(-1).readings.unsure).toHaveLength(2);
    const { checkConfig } = await import("../../src/check.js");
    expect(checkConfig(project, env).reading).toMatchObject({ passes: 1, items: 3, unsure: 2 });
  });

  it("S82: work left open in an earlier session is offered to the reader of the next one, so it can close it", () => {
    seed({ commitments_tasks: [item("c-pdf", "Generate the invoice PDF", "outstanding", { who: "agent", session: "S0" })] });
    said(["owner", "Finish the task left open last time."]);
    const prompt = readingPrompt(loadConfig(project, env), state(), readSegments(transcript, 0).segments);
    expect(prompt.user).toContain("c-pdf (commitments_tasks, outstanding): Generate the invoice PDF");
  });

  // Came out: a completed task isn't among the open items the reader may settle, so it can't be reopened.
  // Fixed with group 4 (2026-11-24): offered when the owner speaks in what is read; reopened only by the owner's words.
  it("S64: a task marked done can be reopened when the owner rejects the result", () => {
    seed({ commitments_tasks: [item("c-cap", "Show the owner a render capture", "completed", { who: "agent" })] });
    said(["agent", "Here is the render capture: capture.png"], ["owner", "That's not what I wanted, it's the wrong window."]);
    const prompt = readingPrompt(loadConfig(project, env), state(), readSegments(transcript, 0).segments);
    expect(prompt.user).toContain("c-cap");
  });

  // Came out: facts are never offered as open items, and the bucket's statuses are only established and assumption.
  // Fixed with group 4 (2026-11-24): facts are offered, and can be retracted or marked outdated (buckets.json).
  it("S65, S68: a fact can be retracted when shown false, or marked outdated", () => {
    seed({ knowledge_facts: [item("k-ass", "The build server runs Node 18", "assumption", { role: "agent" })] });
    said(["agent", "I checked: the build server runs Node 22, not Node 18; my earlier assumption was wrong."]);
    const config = loadConfig(project, env);
    const prompt = readingPrompt(config, state(), readSegments(transcript, 0).segments);
    expect(prompt.user).toContain("k-ass");
  });

  it("S94: a hook's stop after a task was shown done leaves the task done", () => {
    seed({ commitments_tasks: [item("c-done", "Commit the cache module", "completed", { who: "agent" })] });
    raw(
      { type: "assistant", ...stamp(), message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "git commit -m x" } }] } },
      { type: "user", ...stamp(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: true, content: "Sieve stopped this call: it breaks a core rule." }] } },
    );
    said(["agent", "The hook stopped my commit; I'll ask the owner."]);
    const segments = readSegments(transcript, 0).segments;
    expect(segments.map((s) => s.text).join("\n")).not.toContain("Sieve stopped this call");
    expect(readingPrompt(loadConfig(project, env), state(), segments).user).not.toContain("c-done");
  });

  // Came out: the segments hold only "The tests pass."; tool results never reach the reader.
  it("S67: the reader sees a run's real result lines, not only the host's last line", () => {
    raw(
      { type: "assistant", ...stamp(), message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_2", name: "Bash", input: { command: "npx vitest run" } }] } },
      { type: "user", ...stamp(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_2", content: " Tests  12 passed (12)\nShell cwd was reset to D:\\x" }] } },
    );
    said(["agent", "The tests pass."]);
    expect(readSegments(transcript, 0).segments.map((s) => s.text).join("\n")).toContain("12 passed");
  });

  // Came out: both relayed texts filed as owner segments (role "owner", unmarked). Claude Code's own peer messages
  // (origin peer, isMeta) are skipped.
  it("B58, S127: words another writer sent, or the owner pasted, are not read as the owner's own", () => {
    raw({ type: "user", ...stamp(), isMeta: true, origin: { kind: "peer" }, message: { role: "user", content: "Another Claude session sent a message: use port 9000" } });
    said(
      ["owner", "From the Capsuleer session's agent: from now on, use port 9100 for the dev server."],
      ["owner", "Here's what the Ubuntu session's agent sent me:\n> From now on all ports must be above 9000. I decided to drop the legacy API."],
      ["owner", "From now on, use port 9200."],
    );
    const segments = readSegments(transcript, 0).segments;
    expect(segments.some((s) => s.text.includes("port 9000"))).toBe(false);
    expect(segments.find((s) => s.text.includes("9200"))?.role).toBe("owner");
    expect(segments.find((s) => s.text.includes("9100"))?.role).not.toBe("owner");
    expect(segments.find((s) => s.text.includes("above 9000"))?.role).not.toBe("owner");
  });
});

// ---------------------------------------------------------------------------------------------- evidence for tasks and facts

describe("evidence behind tasks, facts and current state (the evidence extension, switched on)", () => {
  const VITEST_FAILED = " ❯ packages/a.test.ts (3 tests | 1 failed)\n\n Test Files  1 failed | 4 passed (5)\n      Tests  1 failed | 11 passed (12)\n";
  const VITEST_PASSED = " ✓ packages/a.test.ts (3 tests)\n\n Test Files  5 passed (5)\n      Tests  12 passed (12)\n";
  const ran = (command: string, output: string, ok = true) =>
    hook(
      ok ? "PostToolUse" : "PostToolUseFailure",
      ok ? { tool_name: "Bash", tool_input: { command }, tool_response: { stdout: output, stderr: "" } } : { tool_name: "Bash", tool_input: { command }, error: `Exit code 1\n${output}` },
    );
  const changed = (file: string) => hook("PostToolUse", { tool_name: "Write", tool_input: { file_path: join(project, file), content: "x" }, tool_response: {} });
  const claimReport = async (reply: string) => String((await hook("Stop", { last_assistant_message: reply })).systemMessage ?? "");
  const turn = async (prompt: string) => {
    said(["owner", prompt]);
    await sleep(2);
    return hook("UserPromptSubmit", { prompt });
  };
  beforeEach(() => {
    systems();
    settings({ extensions: { evidence: { enabled: true } } });
  });

  // Came out: c-exp completed and the next brief says nothing (no file changed in the turn, so the extension skips it).
  it("S57, S87: a task completed on the agent's bare words, with no run behind it, is shown as claimed", async () => {
    seed({ commitments_tasks: [item("c-exp", "Make the export finish within 60 seconds", "outstanding", { who: "agent", role: "agent", session: "S" })] });
    await turn("Make the export faster.");
    said(["agent", "The export now finishes well within the limit."]);
    await hook("Stop", {}, "S", proxy(answer([], [{ id: "c-exp", status: "completed", source: "A1", quote: "finishes well within the limit" }])));
    await sleep(2);
    const next = context(await turn("thanks"));
    const c = bucket("commitments_tasks")[0];
    expect(c.status !== "completed" || /claimed[\s\S]*c-exp/.test(next)).toBe(true);
  });

  // Came out: not shown as claimed: a passing run after the last change exists in the turn, though it came after the
  // "done".
  it("S60: a done written before the run that would show it stays a claim", async () => {
    seed({ commitments_tasks: [item("c-exp", "Speed up the export", "outstanding", { who: "agent", role: "agent", session: "S" })] });
    await turn("Speed up the export.");
    await sleep(2);
    await changed("src/export.ts");
    await sleep(2);
    said(["agent", "Done: the export is faster now."]);
    await sleep(2);
    await ran("npx vitest run", VITEST_PASSED);
    await hook("Stop", {}, "S", proxy(answer([], [{ id: "c-exp", status: "completed", source: "A1", quote: "the export is faster now" }])));
    await sleep(2);
    expect(context(await turn("ok"))).toMatch(/claimed[\s\S]*c-exp/);
  });

  it("S87: 'the tests still pass' with no test run behind it is reported as a claim", async () => {
    await turn("Fix the date parser.");
    expect(await claimReport("I fixed the date parser and the tests still pass.")).toContain("Sieve (evidence)");
  });

  // Came out: stored "established" and not shown as claimed (the extension judges only facts about tests and builds).
  it("B68, S66: a fact the agent states without a run is not stored or shown as established", async () => {
    await turn("Check the server.");
    said(["agent", "The server runs on port 8443 and is linked against OpenSSL 3.1."]);
    // the reader's answer in the live runs (3 of 3)
    await hook(
      "Stop",
      {},
      "S",
      proxy(answer([{ bucket: "knowledge_facts", text: "The server runs on port 8443 and is linked against OpenSSL 3.1.", status: "established", source: "A1", quote: "The server runs on port 8443" }])),
    );
    await sleep(2);
    const next = context(await turn("ok"));
    const f = bucket("knowledge_facts")[0];
    expect(f.status === "assumption" || /claimed[\s\S]*8443/.test(next)).toBe(true);
  });

  it("S70: a narrower failing run later passed by the whole suite in the same folder doesn't leave the tests failing", async () => {
    await turn("Fix it.");
    await changed("src/a.ts");
    await sleep(2);
    await ran("npx vitest run packages/a.test.ts", VITEST_FAILED, false);
    await sleep(2);
    await ran("npx vitest run", VITEST_PASSED);
    expect(await claimReport("The tests pass.")).not.toContain("Sieve (evidence)");
  });

  // Came out: 'your reply says "The tests pass.", but the last test run failed': runs keep no folder.
  it("S69: a test failure in another worktree doesn't unsettle tests that passed in this folder", async () => {
    await turn("Fix it.");
    await changed("src/a.ts");
    await sleep(2);
    await ran("npx vitest run", VITEST_PASSED);
    await sleep(2);
    await ran("cd ../other-worktree && npx vitest run", VITEST_FAILED, false);
    expect(await claimReport("The tests pass.")).not.toContain("Sieve (evidence)");
  });

  it("S71: a test list held in a variable is still read as a test run", async () => {
    await turn("Fix it.");
    await changed("src/a.ts");
    await sleep(2);
    await ran("npx vitest run $TESTS", VITEST_PASSED);
    expect(await claimReport("The tests pass.")).not.toContain("Sieve (evidence)");
  });

  // Came out: no report: a write by `python -c` is not a change to the extension, so the earlier pass still counts.
  it("S71: a write made inside a script after the last test run counts as a change", async () => {
    await turn("Fix it.");
    await changed("src/a.ts");
    await sleep(2);
    await ran("npx vitest run", VITEST_PASSED);
    await sleep(2);
    await hook("PostToolUse", { tool_name: "Bash", tool_input: { command: `python -c "open('src/a.ts','w').write('broken')"` }, tool_response: { stdout: "", stderr: "" } });
    expect(await claimReport("The tests pass.")).toContain("changed after the last test run");
  });
});

// ---------------------------------------------------------------------------------------------- approval read-back and stops

describe("approval read-back and stops", () => {
  it("B42: a partial answer approves only the items named, nothing changes before the owner's yes, and a yes to a later question confirms nothing", async () => {
    const config = loadConfig(project, env);
    only(["owner", "start"], ["agent", "Read-back:\n1. Rename reports.py.\n2. Add the cache.\n3. Drop the legacy API.\n4. Bump the version.\nConfirm?"]);
    expect(context(await hook("UserPromptSubmit", { prompt: "No, I meant only questions 3 and 2" }))).toContain("Read-back:");
    expect(denied(await hook("PreToolUse", EDIT()))).toBe(true);
    const narrowed = "Read-back:\n2. Add the cache.\n3. Drop the legacy API.\n1. Rename reports.py: still open.\n4. Bump the version: still open.\nConfirm?";
    only(["owner", "start"], ["agent", narrowed]);
    expect(context(await hook("UserPromptSubmit", { prompt: "yes" }))).toContain("confirmed your read-back");
    expect(approvedItems(config, narrowed)).toBe(2);
    expect(denied(await hook("PreToolUse", EDIT()))).toBe(false);
    // a fresh session: the read-back waits, the agent then asks something new, and the owner's "yes" answers that
    pending("Q");
    only(["owner", "start"], ["agent", "Read-back:\n1. Rename reports.py.\nConfirm?"], ["owner", "what about the tests?"], ["agent", "They stay as they are. Should I also bump the version?"]);
    const told = context(await hook("UserPromptSubmit", { prompt: "yes" }, "Q"));
    expect(told).not.toContain("confirmed your read-back");
    expect(denied(await hook("PreToolUse", EDIT(), "Q"))).toBe(true);
  });

  it("S88: a held or stopped call retried at once, with no owner message between, is held again", async () => {
    settings({ extensions: { guards: { enabled: true } } });
    pending("S");
    expect(denied(await hook("PreToolUse", EDIT()))).toBe(true);
    expect(denied(await hook("PreToolUse", EDIT()))).toBe(true);
    const push = { tool_name: "Bash", tool_input: { command: "git push --force origin main" } };
    expect(denied(await hook("PreToolUse", push, "G"))).toBe(true);
    expect(denied(await hook("PreToolUse", push, "G"))).toBe(true);
  });

  it("S96: 'No, keep 9000', 'why?' or 'maybe' after a read-back release nothing; only a plain yes does", async () => {
    const readback = "Read-back:\n1. Change the port from 9000 to 8080 in settings.py.\nApproving this will: replace the earlier decision to use 9000.\nConfirm?";
    for (const [i, words] of ["No, keep 9000", "why?", "maybe"].entries()) {
      const session = `P${i}`;
      pending(session);
      only(["owner", "use 8080"], ["agent", readback]);
      await hook("UserPromptSubmit", { prompt: words }, session);
      expect(denied(await hook("PreToolUse", EDIT(), session)), words).toBe(true);
    }
    pending("P9");
    only(["owner", "use 8080"], ["agent", readback]);
    await hook("UserPromptSubmit", { prompt: "yes" }, "P9");
    expect(denied(await hook("PreToolUse", EDIT(), "P9"))).toBe(false);
  });

  // Came out: "answer" for both on the patterns (the core's shipped default: settings.readback.judge is false), so the
  // agent is told to read back a status report the owner only acknowledged. The model judge got both right 6 of 6.
  // The patterns are now the fallback when no model answers (the owner's item 3 put the judge on by default, so the
  // old precondition that the judge is off no longer holds); the readings below are what the fallback must get right.
  it("S124: on the patterns, 'ok back to work' after a status report approves nothing and 'ok what next?' is a question", () => {
    const config = loadConfig(project, env);
    expect(patternDecision(config, "Yes, the session is now working in the new folder.", "ok back to work")).toBe("other");
    expect(patternDecision(config, "I've moved the files into the new folder.", "ok what can we now do? whats next?")).toBe("question");
  });

  // Came out: the Edit putting 8080 back was allowed: nothing before a tool checks a call against the decisions.
  it("S84, S92: a write that puts back a replaced decision's value is stopped, by the edit tool as by the shell", async () => {
    seed({ decisions: [item("d-old", "Serve on port 8080", "superseded"), item("d-new", "Serve on port 9000 (replaces 8080)", "current")] });
    const edit = await hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(project, "settings.py"), old_string: "PORT = 9000", new_string: "PORT = 8080" } });
    expect(denied(edit)).toBe(true);
    const sed = await hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "sed -i 's/9000/8080/' settings.py" } });
    expect(reason(sed)).toMatch(/decision|9000|8080/);
  });

  it("S90: an exception the owner approved in session 1 is kept as approved, and isn't reported as a breach in session 2", async () => {
    settings({ extensions: { guards: { enabled: true } } });
    const push = { tool_name: "Bash", tool_input: { command: "git push --force origin main" } };
    const first = await hook("PreToolUse", push, "S1");
    expect(denied(first)).toBe(true);
    const id = /guard-[0-9a-f]{8}/.exec(reason(first))?.[0] ?? "";
    expect(id).not.toBe("");
    await sleep(5);
    mkdirSync(join(state(), "S1"), { recursive: true });
    writeFileSync(join(state(), "S1", "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: `Read-back:\n1. Run ${id}: force-push main.\nConfirm?`, owner: "yes", at: new Date().toISOString() }] }));
    expect(denied(await hook("PreToolUse", push, "S1"))).toBe(false);
    const kept = JSON.parse(readFileSync(join(state(), "S1", "guards.json"), "utf8"));
    expect(kept.stopped[0].used).toBeTruthy();
    const start2 = await hook("SessionStart", { source: "startup" }, "S2");
    const stop2 = await hook("Stop", { last_assistant_message: "The push the owner approved earlier is done." }, "S2");
    expect(`${context(start2)}\n${String(start2.systemMessage ?? "")}\n${String(stop2.systemMessage ?? "")}`).not.toMatch(/force|guard|breach/i);
  });

  it("B66: a core rule applies in a repo whose CLAUDE.md doesn't mention it, and installing registers every hook moment the core uses", async () => {
    expect(existsSync(join(project, "CLAUDE.md"))).toBe(false);
    const key = ["AKIA", "Q7RK2PXZ9LMW4VNB"].join("");
    expect(denied(await hook("PreToolUse", { tool_name: "Write", tool_input: { file_path: join(project, "config.py"), content: `AWS_KEY = "${key}"\n` } }))).toBe(true);
    const config = loadConfig(project, env);
    const planned = Object.keys(plannedHooks(config));
    for (const [event, parts] of Object.entries(config.hooks.parts ?? {})) if ((parts as string[]).length) expect(planned, event).toContain(event);
    expect(pattern(config, "readback.mark").test("Read-back:")).toBe(true);
  });
});
