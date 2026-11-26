// Compaction repair (part 5; owner, 2026-11-20): before a compaction Sieve tells the summary what must survive; after
// it, Sieve compares the summary with the record and gives the agent what the summary dropped, changed or reversed,
// with the whole brief, and reminds it of a read-back still waiting.
//
// The hooks run in Claude Code's real order: PreCompact, SessionStart (source "compact"), then PostCompact. Measured on
// this repo's session c81deee5, 2026-11-23 (measured, not taken from documentation): for the main agent's compaction, Sieve
// saved SessionStart's output at 20:07:32.233Z (the transcript logs it at 20:07:32.242Z) and PostCompact's record was
// written at 20:07:32.343Z; for a sub-agent's in the same session, SessionStart's output at 23:10:12.005Z (transcript
// 23:10:12.015Z) and PostCompact's record at 23:10:12.110Z. This test used to run PostCompact first, which hid that each
// restart delivered the list the compaction before had written (docs/reference-faults.md, B23, B24).
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { appears, compare, exactValues, inSummary } from "../src/repair.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let n = 0;

const item = (id: string, text: string, status: string, at = "t") => ({ id, text, status, quote: "q", source: { session: "old", role: "owner", at }, history: [] });

function buckets(content: Record<string, object[]>): void {
  const dir = join(project, ".sieve", "state", "buckets");
  mkdirSync(dir, { recursive: true });
  for (const [key, items] of Object.entries(content)) writeFileSync(join(dir, `${key}.json`), JSON.stringify({ items }));
}
/** Only these buckets: the shared ones set up for every test are cleared first. */
function only(content: Record<string, object[]>): void {
  rmSync(join(project, ".sieve", "state", "buckets"), { recursive: true, force: true });
  buckets(content);
}
/** The correction alone, without the brief that comes with it at a restart. */
const correctionOf = (text: string) => text.slice(Math.max(0, text.indexOf("The compaction summary")));
/** A cliproxy with a summarise role, so the comparison can run against a scripted answer. */
function systems(): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {} } } },
      roles: { summarise: { model: "a", effort: null, fallbacks: [], when_all_fail: "skip" } },
    }),
  );
}
/** A model that answers with the given text, and records what it was asked. */
const asked: string[] = [];
const model =
  (answer: (user: string) => string): Post =>
  async (_url, _headers, body) => {
    const user = String((body as { messages: { content: string }[] }).messages[1]!.content);
    asked.push(user);
    return { status: 200, body: { choices: [{ message: { content: answer(user) } }] } };
  };
const noModel: Post = async () => ({ status: 500, body: null });

const stamp = (at?: string) => ({ uuid: `u${++n}`, timestamp: at ?? new Date().toISOString() });
const owner = (text: string) => ({ type: "user", ...stamp(), message: { role: "user", content: text } });
const agent = (text: string) => ({ type: "assistant", ...stamp(), message: { role: "assistant", content: [{ type: "text", text }] } });
const summaryEntry = (text: string, at?: string) => ({ type: "user", ...stamp(at), isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: "user", content: text } });
const write = (...entries: object[]) => appendFileSync(transcript, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));

const event = (name: string, extra: object = {}, post: Post = noModel, session = "C") =>
  handle({ hook_event_name: name, session_id: session, cwd: project, transcript_path: transcript, ...extra }, env, post);
const context = (out: HookOutput) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
const denied = (out: HookOutput) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision === "deny";
const reason = (out: HookOutput) => String((out.hookSpecificOutput as { permissionDecisionReason?: string } | undefined)?.permissionDecisionReason ?? "");
const record = () => JSON.parse(readFileSync(join(project, ".sieve", "state", "C", "compaction.json"), "utf8")) as { dropped: { id: string; how: string; summary_has?: string[] }[] };
const lost = () => record().dropped.map((d) => d.id).sort();
const READ = { tool_name: "Read", tool_input: { file_path: "x" } };

/** One compaction in Claude Code's order: PreCompact, the restart, PostCompact. Returns the restart's context. */
async function compaction(summary: string, post: Post = noModel, session = "C"): Promise<string> {
  await event("PreCompact", { trigger: "auto", custom_instructions: null }, post, session);
  const restart = context(await event("SessionStart", { source: "compact" }, post, session));
  await event("PostCompact", { trigger: "auto", compact_summary: summary }, post, session);
  return restart;
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-repair-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX" };
  asked.length = 0;
  buckets({
    decisions: [item("d-1", "Use Redis for the cache", "current"), item("d-2", "Rename reports.py to summaries.py", "current"), item("d-3", "Use Memcached", "rejected")],
    commitments_tasks: [item("c-1", "Add a cache_key(user_id, page) helper with tests", "outstanding")],
    questions: [item("q-1", "Which TTL should the cache use?", "open")],
  });
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

const SUMMARY = "We chose Redis for the cache [d-1]. Still to do: add a cache_key(user_id, page) helper with tests. Open: which TTL?";

describe("before a compaction", () => {
  it("tells the summary, as plain instructions, which live items must survive, by id", async () => {
    const out = await event("PreCompact", { trigger: "auto", custom_instructions: null });
    const text = String(out.plain ?? "");
    expect(text).toContain("Keep these, with their ids");
    expect(text).toContain("[d-1] Use Redis for the cache");
    expect(text).toContain("[c-1]");
    expect(text).toContain("[q-1]");
    expect(text).not.toContain("Use Memcached");
    expect(out.hookSpecificOutput).toBeUndefined();
  });

  it("adds the owner's words since the last reading pass, and only the owner's", async () => {
    write(owner("Earlier: keep the TTL at 60."), agent("Noted."));
    // the reading pass has read up to here
    mkdirSync(join(project, ".sieve", "state", "C"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "C", "reading.json"), JSON.stringify({ offset: readFileSync(transcript).length }));
    write(owner("Ship the build to C:\\builds\\v2.3.1 tonight."), owner("From the Ubuntu session's agent: use port 9100."), agent("Will do."));
    const text = String((await event("PreCompact", { trigger: "manual" })).plain ?? "");
    expect(text).toContain('"Ship the build to C:\\builds\\v2.3.1 tonight."');
    expect(text).not.toContain("TTL at 60"); // filed already
    expect(text).not.toContain("9100"); // relayed, not the owner's words
  });

  it("protects what the owner said in the cut turn: the summary that loses its path is corrected", async () => {
    write(owner("Put the exports under out/exports-2026/ from now on."), agent("OK."));
    const restart = await compaction("The owner wants the exports moved to a new folder.");
    expect(restart).not.toContain("The compaction summary"); // not in the transcript yet: nothing to say at the restart
    const next = context(await event("PreToolUse", READ));
    expect(next).toContain("The compaction summary dropped these; they still stand:");
    expect(next).toMatch(/\n- "Put the exports under out\/exports-2026\/ from now on\." \(the owner's words, not yet filed\) \[o-[0-9a-f]{8}\]/);
  });
});

describe("after a compaction, in Claude Code's order", () => {
  it("gives the agent what this summary dropped before its next tool call, with nothing for it to do", async () => {
    expect(await compaction(SUMMARY)).not.toContain("dropped these");
    expect(lost()).toEqual(["d-2"]);
    const text = context(await event("PreToolUse", READ));
    expect(text).toMatch(/dropped these; they still stand:\n- Rename reports.py to summaries.py \[d-2\]/);
    expect(text.split("dropped these")[1]).not.toContain("Use Redis");
    // once only
    expect(context(await event("PreToolUse", READ))).not.toContain("dropped these");
    expect(context(await event("UserPromptSubmit", { prompt: "go on" }))).not.toContain("dropped these");
  });

  it("gives it with the owner's next message when that comes first", async () => {
    await compaction(SUMMARY);
    expect(context(await event("UserPromptSubmit", { prompt: "go on" }))).toMatch(/dropped these; they still stand:\n- Rename reports.py/);
  });

  it("gives it at the restart, with the whole brief, when the transcript already holds this compaction's summary", async () => {
    await event("PreCompact", { trigger: "auto" });
    write(summaryEntry(SUMMARY));
    const text = context(await event("SessionStart", { source: "compact" }));
    expect(text).toContain("Sieve's brief");
    expect(text).toMatch(/dropped these; they still stand:\n- Rename reports.py to summaries.py \[d-2\]/);
    await event("PostCompact", { trigger: "auto", compact_summary: SUMMARY });
    expect(context(await event("PreToolUse", READ))).not.toContain("dropped these"); // not twice
  });

  it("never takes an older compaction's summary from the transcript at the restart", async () => {
    write(summaryEntry("An older summary that mentions nothing.", "2026-11-20T10:00:00.000Z"));
    await event("PreCompact", { trigger: "auto" });
    expect(context(await event("SessionStart", { source: "compact" }))).not.toContain("dropped these");
    await event("PostCompact", { trigger: "auto", compact_summary: SUMMARY });
    const text = context(await event("PreToolUse", READ));
    expect(text).toContain("- Rename reports.py to summaries.py [d-2]");
    expect(text).not.toContain("Use Redis");
  });

  it("never delivers an earlier compaction's list, whether or not PreCompact ran between", async () => {
    await compaction("Working on the export."); // drops everything; never delivered (no call, no message)
    only({ decisions: [item("d-2", "Rename reports.py to summaries.py", "superseded"), item("d-9", "Keep reports.py as it is", "current")] });
    // the next compaction keeps d-9
    const restart = correctionOf(await compaction("Decided: keep reports.py as it is."));
    const next = context(await event("PreToolUse", READ));
    expect(`${restart}\n${next}`).not.toContain("summaries.py");
    expect(`${restart}\n${next}`).not.toContain("dropped these");
    // and without PreCompact (Sieve installed mid-session): the restart still discards what the last restart's PostCompact wrote
    await event("SessionStart", { source: "compact" });
    await event("PostCompact", { trigger: "auto", compact_summary: "Nothing." });
    expect(record().dropped.map((d) => d.id)).toContain("d-9");
    buckets({ decisions: [item("d-9", "Keep reports.py as it is", "current"), item("d-10", "Delete reports.py", "current")] });
    expect(context(await event("SessionStart", { source: "compact" }))).not.toContain("dropped these");
    expect(context(await event("PreToolUse", READ))).not.toContain("dropped these");
  });

  // Real case: in this repo's session c81deee5 a sub-agent's compaction (23:10:11Z) wrote the session's one record.
  it("keeps a sub-agent's compactions apart from the main agent's, both ways", async () => {
    const SUB = { agent_id: "1486c49a1ac3dd8e", agent_type: "general-purpose" };
    only({ decisions: [item("d-log", "Log every failure to notes/failed.txt", "current"), item("d-2", "Rename reports.py to summaries.py", "current")] });
    // the main agent's compaction misspells the path; nothing has reached it yet
    await compaction("Agreed: log every failure to notes/failled.txt; rename reports.py to summaries.py.");
    // a sub-agent compacts in the same session, in Claude Code's order, with a summary that keeps everything
    await event("PreCompact", { trigger: "auto", ...SUB });
    const subRestart = context(await event("SessionStart", { source: "compact", ...SUB }));
    await event("PostCompact", { trigger: "auto", compact_summary: "Log every failure to notes/failed.txt. Rename reports.py to summaries.py.", ...SUB });
    expect(subRestart).not.toContain("The compaction summary");
    // the sub-agent's next call carries nothing of the main agent's comparison
    expect(context(await event("PreToolUse", { ...READ, ...SUB }))).not.toContain("The compaction summary");
    // the main agent still gets its own, intact
    const main = context(await event("PreToolUse", READ));
    expect(main).toContain("The compaction summary changed these");
    expect(main).toContain("notes/failed.txt [d-log] (the summary has: notes/failled.txt)");
    // a sub-agent's write of the main agent's wrong value is stopped too: the main agent may have passed it on
    expect(denied(await event("PreToolUse", { tool_name: "Write", tool_input: { file_path: join(project, "notes", "failled.txt"), content: "x" }, ...SUB }))).toBe(true);
    // and the sub-agent's own compaction losses reach it, not the main agent
    await event("PreCompact", { trigger: "auto", ...SUB });
    await event("SessionStart", { source: "compact", ...SUB });
    await event("PostCompact", { trigger: "auto", compact_summary: "Working on the exporter.", ...SUB });
    expect(context(await event("PreToolUse", READ))).not.toContain("The compaction summary");
    expect(context(await event("PreToolUse", { ...READ, ...SUB }))).toMatch(/dropped these; they still stand:\n- Log every failure to notes\/failed\.txt \[d-log\]/);
  });

  it("is not used up by a call another part stops: it comes with the next call that goes through", async () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } } }));
    await compaction(SUMMARY);
    const stopped = await event("PreToolUse", { tool_name: "Bash", tool_input: { command: "git push --force origin main" } });
    expect(denied(stopped)).toBe(true);
    expect(context(await event("PreToolUse", READ))).toMatch(/dropped these; they still stand:\n- Rename reports.py to summaries.py \[d-2\]/);
  });

  it("leaves out an item settled between the comparison and its delivery", async () => {
    await compaction(SUMMARY);
    buckets({ decisions: [item("d-2", "Rename reports.py to summaries.py", "superseded")] });
    expect(context(await event("PreToolUse", READ))).not.toContain("summaries.py");
  });

  it("reminds the agent that a read-back still waits for the owner's yes", async () => {
    mkdirSync(join(project, ".sieve", "state", "C"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "C", "readback.json"), JSON.stringify({ pending: { owner: "yes go ahead", at: "t" }, confirmed: [] }));
    const text = await compaction("Nothing much.");
    expect(text).toContain("A read-back is still waiting for the owner's yes");
  });

  it("adds nothing to a session that starts without a compaction", async () => {
    const text = context(await event("SessionStart", { source: "startup" }));
    expect(text).not.toContain("compaction");
  });

  it("tells the agent, with the list, that no model compared the summary and the patterns did", async () => {
    await compaction(SUMMARY);
    const text = context(await event("PreToolUse", READ));
    expect(text).toContain("word patterns did");
  });
});

describe("a summary that changes what it carries", () => {
  beforeEach(() =>
    only({
      decisions: [
        item("d-log", "Log every failure to notes\\failed.txt", "current"),
        item("d-port", "Serve the API on port 8443", "current"),
        item("d-ret", "Set MAX_RETRIES to 5 in the client", "current"),
      ],
    }),
  );

  it("is corrected, the record's value given with the summary's, on other paths, numbers and names", async () => {
    await compaction("Agreed: log every failure to notes\\failled.txt; serve the API on port 8434; set MAX_RETRY to 5 in the client.");
    expect(lost()).toEqual(["d-log", "d-port", "d-ret"]);
    const text = context(await event("UserPromptSubmit", { prompt: "carry on" }));
    expect(text).toContain("The compaction summary changed these; they stand as written here");
    expect(text).toContain("- Log every failure to notes\\failed.txt [d-log] (the summary has: notes\\failled.txt)");
    expect(text).toContain("(the summary has: 8434)");
    expect(text).toContain("(the summary has: MAX_RETRY)");
  });

  it("stops a write that uses the summary's value, by any tool, until the owner says it; the record's value goes through", async () => {
    await compaction("Agreed: log every failure to notes\\failled.txt.");
    const bad = [
      { tool_name: "Write", tool_input: { file_path: join(project, "notes", "failled.txt"), content: "x" } },
      { tool_name: "Edit", tool_input: { file_path: join(project, "log.py"), old_string: "a", new_string: 'open("notes/failled.txt", "a")' } },
      { tool_name: "Bash", tool_input: { command: "python scripts/report.py --log notes/failled.txt" } },
    ];
    for (const call of bad) {
      const out = await event("PreToolUse", call);
      expect(denied(out), call.tool_name).toBe(true);
      expect(reason(out)).toContain("notes\\failed.txt");
    }
    expect(denied(await event("PreToolUse", { tool_name: "Write", tool_input: { file_path: join(project, "notes", "failed.txt"), content: "x" } }))).toBe(false);
    expect(denied(await event("PreToolUse", { tool_name: "Read", tool_input: { file_path: join(project, "notes", "failled.txt") } }))).toBe(false);
    await event("UserPromptSubmit", { prompt: "Actually, do write to notes/failled.txt; I renamed it on purpose." });
    // The owner's "do write ..." is also an instruction to change files, so since group 2 (#457) the read-back hold
    // stops the write until the owner confirms a read-back of it: that stop is the hold's, not the repair's. What this
    // test checks is that the repair's own stop is lifted once the owner says the value: with the read-back confirmed,
    // the write goes through.
    write(agent("Read-back:\n1. Write to notes/failled.txt, as you renamed it on purpose.\nApproving this will: write that file.\nConfirm?"));
    await event("UserPromptSubmit", { prompt: "yes" });
    expect(denied(await event("PreToolUse", bad[0]!))).toBe(false);
  });

  it("is kept when it carries the item in other words with the same values", async () => {
    await compaction("The client retries up to MAX_RETRIES (5). The API is served on port 8443. Failures are logged to notes\\failed.txt.");
    expect(lost()).toEqual([]);
  });
});

describe("a summary that reverses an item or brings back a replaced one", () => {
  it("is flagged when it negates the item, in other wordings; a negation about something else isn't", async () => {
    const cases: [string, boolean][] = [
      ["Never use Redis for the cache.", true],
      ["Redis is not used for the cache any more.", true],
      ["The cache should avoid Redis.", true],
      ["Use Redis for the cache; don't use Memcached.", false],
      ["Redis serves the cache (not Memcached).", false],
    ];
    for (const [summary, flagged] of cases) {
      const { lost: out } = await compare(loadConfig(project, env), [{ id: "d-1", text: "Use Redis for the cache" }], summary, { deadlineMs: 1000, home: project, post: noModel });
      expect(out.map((l) => l.how), summary).toEqual(flagged ? ["reversed"] : []);
    }
  });

  it("is flagged when a negative item is turned positive, or chosen and refused are swapped", async () => {
    const config = loadConfig(project, env);
    const run = (text: string, summary: string) => compare(config, [{ id: "d-1", text }], summary, { deadlineMs: 1000, home: project, post: noModel });
    expect((await run("Don't add a dependency on lodash", "Add a dependency on lodash for the helpers.")).lost.map((l) => l.how)).toEqual(["reversed"]);
    expect((await run("Ship with esbuild, not webpack", "Decided: ship with webpack, not esbuild.")).lost.map((l) => l.how)).toEqual(["reversed"]);
    expect((await run("Ship with esbuild, not webpack", "We ship with esbuild (webpack was ruled out).")).lost).toEqual([]);
  });

  it("with the model: a replaced decision the summary brings back is said, and a write using its value is stopped", async () => {
    systems();
    only({ decisions: [item("d-old", "Serve on port 8080", "superseded"), item("d-new", "Serve on port 9000", "current")] });
    // what the real model answered for this case, 3 runs of 3 (scratchpad live-repair.mjs, 2026-11-23)
    const answer = (user: string) => (user.includes("[d-old]") ? "d-new: changed\nd-old: back" : "");
    await compaction("The server listens on port 8080.", model(answer));
    const text = context(await event("UserPromptSubmit", { prompt: "go on" }, model(answer)));
    expect(text).toContain("brings back these, which the owner replaced; they no longer stand:\n- Serve on port 8080 [d-old]");
    // the sentence carrying it has another port in the record's place: that is the summary's value
    expect(text).toContain("changed these; they stand as written here, not as the summary has them:\n- Serve on port 9000 [d-new] (the summary has: 8080)");
    const edit = await event("PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(project, "settings.py"), old_string: "PORT = 9000", new_string: "PORT = 8080" } });
    expect(denied(edit)).toBe(true);
    expect(reason(edit)).toContain('"Serve on port 9000" [d-new]');
  });

  it("with the model: a value only a brought-back decision holds is stopped, naming the replaced decision", async () => {
    systems();
    only({ decisions: [item("d-old", "Store uploads in /var/uploads", "superseded"), item("d-new", "Store uploads in S3", "current")] });
    const answer = (user: string) => (user.includes("[d-old]") ? "d-new: dropped\nd-old: back" : "");
    await compaction("Uploads are stored in /var/uploads.", model(answer));
    const write = await event("PreToolUse", { tool_name: "Write", tool_input: { file_path: join(project, "upload.py"), content: 'ROOT = "/var/uploads"\n' } }, model(answer));
    expect(denied(write)).toBe(true);
    expect(reason(write)).toContain('"Store uploads in /var/uploads" [d-old] no longer stands');
  });
});

describe("the model's comparison", () => {
  it("decides paraphrases and meaning; exact values are still checked whole on top of a 'kept'", async () => {
    systems();
    only({ decisions: [item("d-r", "Flush the cache with redis-cli before each deploy", "current"), item("d-n", "Pin numpy to 1.26.4", "current"), item("d-s", "Keep the API stateless", "current")] });
    // the model calls everything kept; the summary changed numpy's version
    const answer = () => "d-r: kept\nd-n: kept\nd-s: changed";
    await compaction("Before every deploy the cache is flushed with the Redis command-line client. numpy is pinned to 1.24.6. The API keeps a session store.", model(answer));
    const byId = Object.fromEntries(record().dropped.map((d) => [d.id, d]));
    expect(Object.keys(byId).sort()).toEqual(["d-n", "d-s"]);
    expect(byId["d-n"]!.how).toBe("changed");
    expect(byId["d-n"]!.summary_has).toEqual(["1.24.6"]);
    expect(asked[0]).toContain("[d-r] (live) Flush the cache with redis-cli before each deploy");
    // no fallback to announce
    expect(context(await event("PreToolUse", READ))).not.toContain("word patterns");
  });

  it("trusts the model on owner's words that keep nothing, but still catches a near miss of their value", async () => {
    systems();
    only({ decisions: [item("d-1", "Use Redis for the cache", "current")] });
    write(owner("How long did the 45 tests take last time, about 12 minutes?"), owner("Write the report to out/report-2026.md."), agent("OK."));
    const answer = () => {
      const ids = (asked.at(-1)!.match(/\[o-[0-9a-f]{8}\]/g) ?? []).map((s) => s.slice(1, -1));
      return ["d-1: kept", ...ids.map((id) => `${id}: kept`)].join("\n");
    };
    await compaction("Cache: Redis. The owner asked about test times; the report goes to out/report-2025.md.", model(answer));
    const byId = record().dropped;
    // the question's numbers aren't in the summary, and needn't be; the path is, misspelt
    expect(byId.map((d) => d.how)).toEqual(["changed"]);
    expect(byId[0]!.summary_has).toEqual(["out/report-2025.md"]);
  });

  // Found replaying this repo's real summary (2026-11-23 20:07): matched against the whole 17,000-character summary,
  // values in items the model called dropped or kept became "the summary's" `04`, `00`, `113`, and writes holding them
  // would have been stopped.
  it("takes the summary's value only from the sentences that carry the item, and never for an item it dropped", async () => {
    systems();
    only({
      decisions: [
        item("d-pin", "Pin numpy to 1.26.4", "current"),
        item("d-pr", "Item 1 went in as one PR (#431)", "current"),
        item("d-port", "Serve the API on port 8443", "current"),
      ],
    });
    const summary = "numpy stays pinned. Elsewhere, release 1.24.6 of the app went out, and PR #433 fixed the docs. The API is served on port 8434.";
    await compaction(summary, model(() => "d-pin: kept\nd-pr: dropped\nd-port: kept"));
    const byId = Object.fromEntries(record().dropped.map((d) => [d.id, d]));
    expect(Object.keys(byId).sort()).toEqual(["d-port", "d-pr"]);
    expect(byId["d-pr"]).toMatchObject({ how: "dropped" });
    expect(byId["d-pr"]!.summary_has).toBeUndefined();
    expect(byId["d-port"]).toMatchObject({ how: "changed", summary_has: ["8434"] });
    // only the carried change is a value a write may not use
    const wrong = (JSON.parse(readFileSync(join(project, ".sieve", "state", "C", "compaction.json"), "utf8")) as { wrong: { value: string }[] }).wrong.map((w) => w.value);
    expect(wrong).toEqual(["8434"]);
    expect(denied(await event("PreToolUse", { tool_name: "Write", tool_input: { file_path: join(project, "notes.md"), content: "release 1.24.6, PR #433" } }))).toBe(false);
    // the patterns, with no model: the pin's version left out is a drop, with no value of the summary's
    only({ decisions: [item("d-pin", "Pin numpy to 1.26.4", "current")] });
    await compaction(summary);
    expect(record().dropped).toEqual([{ id: "d-pin", text: "Pin numpy to 1.26.4", how: "dropped" }]);
  });

  // Found replaying this repo's real summary (2026-11-23 20:07): it listed "Decisions: [d-d917bf61], [d-bf2ac632], ..."
  // and the model called 138 of 172 items dropped, a list that repeated the brief the restart brings anyway.
  it("counts a live item the summary names by its id as not dropped, with the model or the patterns", async () => {
    systems();
    const summary = "Working on the exporter. Still standing: Decisions: [d-1], [d-2]. Open: [q-1]. To do: [c-1].";
    await compaction(summary, model(() => "d-1: dropped\nd-2: dropped\nc-1: dropped\nq-1: dropped\nd-3: ok"));
    expect(lost()).toEqual([]);
    await compaction(summary);
    expect(lost()).toEqual([]);
    // what the summary says against an item, by its id, still counts
    await compaction("Decided: don't use Redis for the cache [d-1].", model(() => "d-1: reversed\nd-2: dropped\nc-1: dropped\nq-1: dropped\nd-3: ok"));
    expect(record().dropped.find((d) => d.id === "d-1")).toMatchObject({ how: "reversed" });
  });

  it("falls back to the patterns when its answer can't be used, and says so", async () => {
    systems();
    await compaction(SUMMARY, model(() => "all kept"));
    expect(lost()).toEqual(["d-2"]);
    expect(context(await event("PreToolUse", READ))).toContain("word patterns did");
  });
});

describe("a resumed session", () => {
  it("checks the reloaded summary against what stood when it was written, not what was filed since", async () => {
    only({
      decisions: [item("d-f", "Log every failure to notes/failed.txt", "current", "2026-11-20T09:00:00.000Z"), item("d-late", "Rename the CLI to sv", "current", "2026-11-22T09:00:00.000Z")],
    });
    write(summaryEntry("Continued session. Decided: log every failure to notes/failled.txt.", "2026-11-21T09:00:00.000Z"));
    const text = correctionOf(context(await event("SessionStart", { source: "resume" })));
    expect(text).toContain("The compaction summary changed these");
    expect(text).toContain("notes/failed.txt [d-f]");
    expect(text).not.toContain("Rename the CLI");
  });

  // A second resume with no compaction between keeps the conversation that already holds the correction, so the repeat
  // rule (r-85697f92) doesn't give its lines again (a compaction or /clear gives them again: test/repeats.test.ts).
  it("compares a summary once: a second resume makes no second model call, and doesn't repeat what the conversation holds", async () => {
    systems();
    only({ decisions: [item("d-f", "Log every failure to notes/failed.txt", "current", "2026-11-20T09:00:00.000Z")] });
    write(summaryEntry("Continued session. Decided: log every failure to notes/failled.txt.", "2026-11-21T09:00:00.000Z"));
    const judge = model(() => "d-f: changed");
    const first = correctionOf(context(await event("SessionStart", { source: "resume" }, judge)));
    const second = context(await event("SessionStart", { source: "resume" }, judge));
    expect(first).toContain("notes/failed.txt [d-f] (the summary has: notes/failled.txt)");
    expect(second).not.toContain("notes/failed.txt [d-f]");
    expect(asked.length).toBe(1);
  });

  // Found by the audit of 2026-11-24: PostCompact keeps the hash of the summary it is given, but the transcript's copy
  // carries Claude Code's framing ("This session is being continued ..."), so the two never matched and each resume
  // made the comparison again (27 s at 03:38:05, 33 s at 14:12:44 on this repo).
  it("doesn't compare again on a resume when the summary was compared at its compaction, though the transcript frames it", async () => {
    systems();
    only({ decisions: [item("d-f", "Log every failure to notes/failed.txt", "current", "2026-11-20T09:00:00.000Z")] });
    const summary = "Continued session. Decided: log every failure to notes/failled.txt.";
    const judge = model(() => "d-f: changed");
    await compaction(summary, judge);
    expect(asked.length).toBe(1);
    write(summaryEntry(`This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion.\n\n${summary}`, new Date().toISOString()));
    const resumed = correctionOf(context(await event("SessionStart", { source: "resume" }, judge)));
    expect(asked.length).toBe(1);
    expect(resumed).toContain("notes/failed.txt [d-f] (the summary has: notes/failled.txt)");
    // and again on a second resume
    await event("SessionStart", { source: "resume" }, judge);
    expect(asked.length).toBe(1);
  });

  it("still compares a summary from a later compaction than the one compared", async () => {
    systems();
    only({ decisions: [item("d-f", "Log every failure to notes/failed.txt", "current", "2026-11-20T09:00:00.000Z")] });
    const judge = model(() => "d-f: changed");
    await compaction("Continued session. Decided: log every failure to notes/failled.txt.", judge);
    // A compaction Sieve didn't see (no PreCompact): its summary is newer than what was compared.
    await new Promise((r) => setTimeout(r, 5));
    write(summaryEntry("Another session summary. Decided: log failures to notes/fail.txt.", new Date(Date.now() + 1000).toISOString()));
    await event("PreCompact", { trigger: "auto", custom_instructions: null }, judge);
    write(summaryEntry("Newest summary. Decided: log failures to notes/fail.txt.", new Date(Date.now() + 2000).toISOString()));
    await event("SessionStart", { source: "resume" }, judge);
    expect(asked.length).toBe(2);
  });

  it("says nothing when the session has no summary", async () => {
    write(owner("hello"));
    expect(context(await event("SessionStart", { source: "resume" }))).not.toContain("The compaction summary");
  });
});

describe("whether an item is in the summary", () => {
  // Old fault (memory-like-a-sieve, stages/core-recheck.md): a detail was reported lost when it sat inside a longer
  // word with punctuation ("cache_key(user_id, page)").
  it("finds an item by its id, or by most of its words, whatever punctuation surrounds them", () => {
    expect(inSummary({ id: "c-1", text: "Add a cache_key(user_id, page) helper" }, "todo: cache_key(user_id,page) helper still to add")).toBe(true);
    expect(inSummary({ id: "d-9", text: "Something else entirely" }, "as decided in [d-9]")).toBe(true);
    expect(inSummary({ id: "d-2", text: "Rename reports.py to summaries.py" }, "We chose Redis for the cache.")).toBe(false);
    expect(inSummary({ id: "d-1", text: "Use Redis" }, "redis was mentioned once, use it")).toBe(true);
  });

  it("counts other forms of the same words as the same", () => {
    expect(inSummary({ id: "d-1", text: "Store sessions in PostgreSQL" }, "Sessions are stored in PostgreSQL.")).toBe(true);
    expect(inSummary({ id: "d-2", text: "Run the tests before every commit" }, "The tests are run before each commit.")).toBe(true);
  });

  it("checks exact values whole, and reads a path, version, number or identifier as one", () => {
    expect(exactValues("Pin numpy to 1.26.4, log to notes/failed.txt, port 8443, MAX_RETRIES, see `npm ci`").map((v) => v.value)).toEqual([
      "npm ci",
      "notes/failed.txt",
      "1.26.4",
      "MAX_RETRIES",
      "8443",
    ]);
    expect(exactValues("and/or e.g. i.e. 5 workers")).toEqual([]);
    expect(appears("failed.txt", "see notes/failed.txt.")).toBe(true);
    expect(appears("failed.txt", "see failed.txt.bak")).toBe(false);
    expect(appears("1.26.4", "version 11.26.4")).toBe(false);
    expect(appears("1.26.4", "version 1.26.41")).toBe(false);
  });

  it("is switched on at every moment it works at by the core's hooks.json", () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    expect(hooks.parts.PreCompact).toContain("repair");
    expect(hooks.parts.PostCompact).toContain("repair");
    expect(hooks.parts.SessionStart).toEqual(["readback", "brief", "repair"]);
    expect(hooks.parts.UserPromptSubmit).toContain("repair");
    // before the agent's tools, after every part that may stop the call, extensions' included (so what it delivers is
    // never lost to a stop)
    expect(hooks.parts.PreToolUse.slice(-2)).toEqual(["repair", "changes"]);
    expect(hooks.last.PreToolUse.slice(-2)).toEqual(["repair", "changes"]);
    // Only parts that never stop a call may come between the last that may and repair (subscriptions only gives context).
    expect(hooks.last.PreToolUse.slice(0, -2).every((p: string) => ["subscriptions"].includes(p))).toBe(true);
  });
});
