// The on-stop check (part 6; owner, 2026-11-20): after each turn, Sieve reports (never blocks: an old fault sent a
// correct answer back by blocking at Stop) changes made while a read-back was waiting, and work the agent said it would
// do this turn that is still outstanding when its last reply asks the owner nothing.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
const state = () => join(project, ".sieve", "state");
const session = () => join(state(), "T");

function agentSaid(text: string): void {
  writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } })}\n`);
}

function settings(): void {
  // The reading pass is left out here: these tests are about the check alone.
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { Stop: ["stopcheck"] } }));
  // The documents check's reminder has its own tests (skill-checks.test.ts).
  writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "docs_current", enabled: false }] }));
}

function action(line: object): void {
  mkdirSync(session(), { recursive: true });
  appendFileSync(join(session(), "actions.jsonl"), `${JSON.stringify(line)}\n`);
}

function commitment(id: string, text: string, at: string, role = "agent", status = "outstanding", who?: string): void {
  mkdirSync(join(state(), "buckets"), { recursive: true });
  const file = join(state(), "buckets", "commitments_tasks.json");
  let items: object[] = [];
  try {
    items = JSON.parse(readFileSync(file, "utf8")).items;
  } catch {
    items = [];
  }
  items.push({ id, text, status, quote: "q", ...(who ? { who } : {}), source: { session: "T", role, at }, history: [] });
  writeFileSync(file, JSON.stringify({ items }));
}

const stop = () => handle({ hook_event_name: "Stop", session_id: "T", cwd: project, transcript_path: transcript }, env);

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-stopcheck-"));
  transcript = join(project, "t.jsonl");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
  settings();
  agentSaid("Done.");
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("changes made while a read-back waited", () => {
  it("are reported to the owner and filed as a problem", async () => {
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: { owner: "yes go ahead", at: "2026-11-21T10:00:00Z" }, confirmed: [] }));
    action({ at: "2026-11-21T09:59:00Z", tool: "Edit", ok: true, input: "before.ts" });
    action({ at: "2026-11-21T10:01:00Z", tool: "Bash", ok: true, input: "git status" });
    action({ at: "2026-11-21T10:02:00Z", tool: "Edit", ok: true, input: "src/cache.ts" });
    action({ at: "2026-11-21T10:03:00Z", tool: "PowerShell", ok: true, input: "Set-Content x.txt 1" });
    action({ at: "2026-11-21T10:04:00Z", tool: "Write", ok: false, input: "failed.ts", error: "denied" });
    const out = await stop();
    // The read-back's own report (the documents check may remind about the same files in a report of its own).
    const report = String(out.systemMessage).split("\n\n").find((p) => p.includes("read-back was waiting")) ?? "";
    expect(report).toContain("Sieve: changes were made while a read-back was waiting for the owner's yes");
    expect(report).toContain("Edit src/cache.ts");
    expect(report).toContain("PowerShell Set-Content x.txt 1");
    expect(report).not.toContain("before.ts");
    expect(out.systemMessage).not.toContain("git status");
    expect(out.systemMessage).not.toContain("failed.ts");
    const problems = JSON.parse(readFileSync(join(state(), "buckets", "problems_corrections.json"), "utf8")).items;
    expect(problems[0]).toMatchObject({ source: { role: "sieve" } });
    expect(problems[0].text).toContain("changed files while a read-back was waiting");
  });

  it("are all listed, however many, with each command whole", async () => {
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: { owner: "yes", at: "2026-11-21T10:00:00Z" }, confirmed: [] }));
    for (let i = 0; i < 25; i++) action({ at: "2026-11-21T10:02:00Z", tool: "Edit", ok: true, input: `src/file${i}.ts` });
    const long = `Set-Content out.txt ${"z".repeat(400)}END`;
    action({ at: "2026-11-21T10:03:00Z", tool: "PowerShell", ok: true, input: long });
    const out = await stop();
    for (let i = 0; i < 25; i++) expect(out.systemMessage).toContain(`Edit src/file${i}.ts`);
    expect(out.systemMessage).toContain(long);
    const problem = JSON.parse(readFileSync(join(state(), "buckets", "problems_corrections.json"), "utf8")).items[0].text;
    expect(problem).toContain("src/file24.ts");
  });

  it("are reported once, not again at the next stop", async () => {
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: { owner: "yes", at: "2026-11-21T10:00:00Z" }, confirmed: [] }));
    action({ at: "2026-11-21T10:02:00Z", tool: "Edit", ok: true, input: "src/cache.ts" });
    expect((await stop()).systemMessage).toBeDefined();
    expect((await stop()).systemMessage).toBeUndefined();
  });

  it("are not reported when no read-back is waiting", async () => {
    action({ at: "2026-11-21T10:02:00Z", tool: "Edit", ok: true, input: "src/cache.ts" });
    expect(await stop()).toEqual({});
  });
});

describe("changes under several approved items", () => {
  const TWO = "Read-back:\n1. Redis: yes.\n   Approving this will: change app/cache.py.\n2. CACHE_TTL: yes.\n3. still open";
  function confirmed(): void {
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: TWO, owner: "yes", at: "2026-11-21T10:00:00Z" }] }));
    action({ at: "2026-11-21T10:02:00Z", tool: "Edit", ok: true, input: "app/cache.py" });
  }

  it("are reported when the agent's reply doesn't say which item each change was for", async () => {
    confirmed();
    agentSaid("Done: the cache module is in place and the setting is added.");
    expect((await stop()).systemMessage).toContain("changed files under 2 approved items without saying which item each change was for");
  });

  it("are not reported when the reply names the items", async () => {
    confirmed();
    agentSaid("For 1: app/cache.py now uses Redis. Item 2 is next.");
    expect(await stop()).toEqual({});
  });

  // Found live (2026-11-21): the warning came back turn after turn while sub-agents wrote their own files in scratch.
  function confirmedOnly(): void {
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: TWO, owner: "yes", at: "2026-11-21T10:00:00Z" }] }));
    agentSaid("Done: the tests are running.");
  }

  it("count only the agent's own changes, not a sub-agent's", async () => {
    confirmedOnly();
    action({ at: "2026-11-21T10:02:00Z", tool: "Write", ok: true, input: join(project, "src", "a.ts"), agent: { id: "a1", type: "general-purpose" } });
    action({ at: "2026-11-21T10:03:00Z", tool: "Bash", ok: true, input: "npm install", agent: { id: "a2", type: null } });
    expect(await stop()).toEqual({});
  });

  it("count only changes inside the project, not files written in scratch or temp", async () => {
    confirmedOnly();
    for (const outside of [join(tmpdir(), "scratch", "run.mjs"), join(project, "..", "elsewhere", "notes.md"), "/tmp/claude-1000/x.json"]) {
      action({ at: "2026-11-21T10:02:00Z", tool: "Write", ok: true, input: outside });
    }
    expect(await stop()).toEqual({});
  });

  // Found live (2026-11-26, p-42365b12): every change of the turn was tied by its commit to an approved item or to a
  // commitment the agent filed for a fault, and the note still asked the agent to say which. The record says it; the
  // note is for changes the record can't account for.
  describe("when the change record already ties each change", () => {
    const change = (id: string, extra: object = {}) => appendFileSync(join(session(), "changes.jsonl"), `${JSON.stringify({ at: "2026-11-21T10:02:30Z", session: "T", id, tool: "Edit", ok: true, input: "app/cache.py", before: "", after: "", files: [{ path: "app/cache.py", status: "M" }], diff: "", ...extra })}\n`);
    const link = (ids: string[], items: object[]) => appendFileSync(join(state(), "links.jsonl"), `${JSON.stringify({ at: "2026-11-21T10:03:00Z", session: "T", commit: "abc1234", message: "m", changes: ids, tied: ids.map((change) => ({ change, readback_at: "2026-11-21T10:00:00Z", items })) })}\n`);

    it("says nothing when each change is tied to an item or a commitment, as it happened or by its commit", async () => {
      confirmed();
      agentSaid("Done: the cache module is in place and the setting is added.");
      change("t1", { for: { readback_at: "2026-11-21T10:00:00Z", how: "description", items: [{ number: 1, text: "Redis" }] } });
      change("t2");
      link(["t2"], [{ number: 0, id: "c-0a1b2c3d", kind: "commitment", text: "A fault the agent filed" }]);
      expect(String((await stop()).systemMessage ?? "")).not.toContain("without saying which item");
    });

    it("a file added and removed again in the turn leaves nothing to say which item it was for", async () => {
      confirmed();
      agentSaid("Done: the cache module is in place and the setting is added.");
      change("t1", { for: { readback_at: "2026-11-21T10:00:00Z", how: "description", items: [{ number: 1, text: "Redis" }] } });
      change("t2", { tool: "Write", input: "test/tmp-debug.test.ts", files: [{ path: "test/tmp-debug.test.ts", status: "A" }] });
      change("t3", { tool: "Bash", input: "rm test/tmp-debug.test.ts", files: [{ path: "test/tmp-debug.test.ts", status: "D" }] });
      expect(String((await stop()).systemMessage ?? "")).not.toContain("without saying which item");
    });

    // Found live (2026-11-26, c-9069b1ae): a turn whose only commands ran on another machine over ssh drew the note; the
    // change record, which saw no change in the project, is what counts, not a guess from the command's text.
    it("says nothing when the change record shows no change in the turn, whatever the commands looked like", async () => {
      confirmed();
      agentSaid("Run 72 of 80 is done.");
      change("t0", { at: "2026-11-21T09:00:00Z" });
      action({ at: "2026-11-21T10:05:00Z", tool: "Bash", ok: true, input: 'ssh linux-host "cd /tmp/x && python3 judge.py out claims.jsonl > judge.log"' });
      expect(String((await stop()).systemMessage ?? "")).not.toContain("without saying which item");
    });

    it("still asks when one change is tied to nothing", async () => {
      confirmed();
      agentSaid("Done: the cache module is in place and the setting is added.");
      change("t1", { for: { readback_at: "2026-11-21T10:00:00Z", how: "description", items: [{ number: 1, text: "Redis" }] } });
      change("t2");
      expect((await stop()).systemMessage).toContain("changed files under 2 approved items without saying which item each change was for");
    });
  });

  it("still count the agent's own changes inside the project, by full or relative path", async () => {
    confirmedOnly();
    action({ at: "2026-11-21T10:02:00Z", tool: "Edit", ok: true, input: join(project, "src", "cache.ts") });
    expect((await stop()).systemMessage).toContain("changed files under 2 approved items");
    action({ at: "2026-11-21T10:04:00Z", tool: "Edit", ok: true, input: "src/other.ts" });
    expect((await stop()).systemMessage).toContain("changed files under 2 approved items");
    action({ at: "2026-11-21T10:05:00Z", tool: "PowerShell", ok: true, input: "Set-Content x.txt 1" });
    expect((await stop()).systemMessage).toContain("changed files under 2 approved items");
  });
});

describe("work promised this turn and not done", () => {
  it("is reported when the agent stops without asking the owner anything", async () => {
    commitment("c-old", "Old promise", "2000-01-01T00:00:00Z");
    await stop(); // marks where this check last looked
    commitment("c-1", "Run the tests on Ubuntu", new Date(Date.now() + 1000).toISOString());
    commitment("c-2", "The owner will send the logs", new Date(Date.now() + 1000).toISOString(), "owner");
    commitment("c-3", "Already done", new Date(Date.now() + 1000).toISOString(), "agent", "completed");
    const out = await stop();
    expect(out.systemMessage).toContain("Sieve: the agent stopped with work it said it would do still outstanding:");
    expect(out.systemMessage).toContain("- Run the tests on Ubuntu [c-1]");
    for (const not of ["Old promise", "send the logs", "Already done"]) expect(out.systemMessage).not.toContain(not);
  });

  // Found live (2026-11-21): the owner's optional step, said by the agent, was reported as the agent's unfinished work.
  it("is the agent's to do, whoever said it", async () => {
    await stop();
    const soon = new Date(Date.now() + 1000).toISOString();
    commitment("c-1", "Revoke the npm token", soon, "agent", "outstanding", "owner");
    commitment("c-2", "Send the logs to the agent", soon, "owner", "outstanding", "agent");
    const out = await stop();
    expect(out.systemMessage).toContain("Send the logs to the agent [c-2]");
    expect(out.systemMessage).not.toContain("Revoke the npm token");
  });

  it("is not reported when the agent's last reply waits for the owner", async () => {
    await stop();
    commitment("c-1", "Run the tests on Ubuntu", new Date(Date.now() + 1000).toISOString());
    agentSaid("I'll run the tests on Ubuntu next, waiting for your go-ahead.");
    expect(await stop()).toEqual({});
  });
});

// Found live, 2026-11-24 (00:21, 00:54, 04:10, 05:02): work handed to a background agent still running was reported as
// left undone. The guards extension knows which agents are running and their briefs, and answers the core's question
// "stopcheck.delegated" (extensions.ts); with no extension answering, the check is as before.
describe("work handed to a background agent still running", () => {
  /** A background Agent launch in the transcript's real shape (its call, then Claude Code's "Async agent launched"). */
  const launch = (id: string, description: string, prompt: string) => [
    { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Agent", input: { description, prompt, run_in_background: true } }] } },
    {
      type: "user",
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: `Async agent launched successfully.\nagentId: ag_${id}` }] }] },
      toolUseResult: { isAsync: true, status: "async_launched", agentId: `ag_${id}`, description },
    },
  ];
  const ended = (id: string) => ({
    type: "user",
    origin: { kind: "task-notification" },
    message: { role: "user", content: `<task-notification>\n<task-id>ag_${id}</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n</task-notification>` },
  });
  const said = { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Both agents are at work; I'll check their reports when they finish." }] } };
  const lines = (...entries: object[]) => writeFileSync(transcript, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
  const guardsOn = () =>
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } } }));
  const BRIEF_A = "Your task: the release notes for version 2 are stale. Rewrite CHANGELOG.md's newest section from the merged pull requests, test the links, and open a pull request. Commitment c-77aa11bb.";
  const BRIEF_B = "Fix the flaky timeout in the upload tests (uploads.test.ts): find why the retry waits too long, write a failing test first, then fix it.";

  it("isn't reported as left undone, but as with the agent: by its id in the brief, or by its words", async () => {
    guardsOn();
    await stop();
    lines(...launch("toolu_a", "Release notes", BRIEF_A), ...launch("toolu_b", "Flaky upload test", BRIEF_B), said);
    const soon = new Date(Date.now() + 1000).toISOString();
    commitment("c-77aa11bb", "Bring the changelog up to date for the release", soon);
    commitment("c-2", "Fix the flaky upload test timeout, test first", soon);
    commitment("c-3", "Publish the docs site after the merge", soon);
    const out = String((await stop()).systemMessage);
    const undone = out.split("\n\n").find((p) => p.includes("still outstanding")) ?? "";
    expect(undone).toContain("Publish the docs site after the merge [c-3]");
    expect(undone).not.toContain("c-77aa11bb");
    expect(undone).not.toContain("[c-2]");
    const handed = out.split("\n\n").find((p) => p.includes("background agent")) ?? "";
    expect(handed).toContain("[c-77aa11bb]");
    expect(handed).toContain("Release notes");
    expect(handed).toContain("[c-2]");
    expect(handed).toContain("Flaky upload test");
  });

  it("is reported as left undone once that agent has ended", async () => {
    guardsOn();
    await stop();
    lines(...launch("toolu_a", "Release notes", BRIEF_A), ended("toolu_a"), said);
    commitment("c-77aa11bb", "Bring the changelog up to date for the release", new Date(Date.now() + 1000).toISOString());
    const out = String((await stop()).systemMessage);
    expect(out).toContain("still outstanding:\n- Bring the changelog up to date for the release [c-77aa11bb]");
  });

  it("finds the work in a brief kept in a file the brief names (live: \"Read and carry out the brief in ...md\")", async () => {
    guardsOn();
    await stop();
    const file = join(project, "brief-loader.md");
    writeFileSync(file, "Rename the config loader's options so their names match the documentation, and keep the old names working.");
    lines(...launch("toolu_f", "Loader names", `Read and carry out the brief in ${file}. Report back.`), said);
    commitment("c-4", "Rename the loader options to match the docs", new Date(Date.now() + 1000).toISOString());
    const out = String((await stop()).systemMessage);
    expect(out).not.toContain("still outstanding");
    expect(out).toContain("Rename the loader options to match the docs [c-4], with \"Loader names\"");
  });

  it("counts an agent that had finished and was resumed by a message, until it ends again (live: work sent back to the same agent)", async () => {
    guardsOn();
    await stop();
    const send = (id: string, to: string, message: string) => [
      { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "SendMessage", input: { to, summary: "more", message } }] } },
      {
        type: "user",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: `{"success":true,"message":"Message queued for delivery to ${to} at its next tool round. If it finishes first, it is resumed with the message and notifies again."}` }] }] },
      },
    ];
    const base = [...launch("toolu_r", "Options rename", "Rename the loader's options."), ended("toolu_r"), ...send("toolu_s", "ag_toolu_r", "Now write a migration note for the renamed options in UPGRADING.md.")];
    lines(...base, said);
    commitment("c-5", "Write the upgrade note about the renamed options", new Date(Date.now() + 1000).toISOString());
    const out = String((await stop()).systemMessage);
    expect(out).not.toContain("still outstanding");
    expect(out).toContain("[c-5], with \"Options rename\"");
    // It ends again: work filed after that is left undone.
    lines(...base, ended("toolu_r"), said);
    commitment("c-6", "Write the upgrade note about the renamed options, second part", new Date(Date.now() + 2000).toISOString());
    const later = String((await stop()).systemMessage);
    expect(later.split("\n\n").find((p) => p.includes("still outstanding")) ?? "").toContain("- Write the upgrade note about the renamed options, second part [c-6]");
    expect(later).not.toContain("background agent still running");
  });

  it("is reported as left undone when no extension says which agents are running", async () => {
    await stop();
    lines(...launch("toolu_b", "Flaky upload test", BRIEF_B), said);
    commitment("c-2", "Fix the flaky upload test timeout, test first", new Date(Date.now() + 1000).toISOString());
    expect(String((await stop()).systemMessage)).toContain("still outstanding:\n- Fix the flaky upload test timeout, test first [c-2]");
  });
});

describe("the hold while a read-back waits", () => {
  // PowerShell is no way around the hold. Since 2026-11-22 a PowerShell command that only reads may run (as in Bash).
  it("holds PowerShell commands that change files too", async () => {
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: { owner: "yes", at: "t" }, confirmed: [] }));
    const out = await handle({ hook_event_name: "PreToolUse", session_id: "T", cwd: project, tool_name: "PowerShell", tool_input: { command: "Get-ChildItem *.log | Remove-Item" } }, env);
    expect((out.hookSpecificOutput as { permissionDecision?: string }).permissionDecision).toBe("deny");
  });

  it("is switched on at Stop after the reading pass by the core's hooks.json", () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    // The skills part (2026-11-21) closes the turn after them: it only records.
    expect(hooks.parts.Stop).toEqual(["reading", "stopcheck", "skills"]);
  });
});
