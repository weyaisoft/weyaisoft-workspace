// The evidence extension (owner approved, 2026-11-22, item 2; from the old system's EFFECT and RESULT, reference
// repository stages 5 and 14 and core-recheck.md). Test, build and lint runs are judged by the runner's own summary line,
// not the exit code; a "tests pass", "builds" or "done" claim at the end of a turn that the runs don't back is reported,
// never blocked; and work marked done, or a fact about runs marked established, with no passing run behind it is shown
// as claimed. The old system's faults come across as cases: 1 (an answer before the tool calls), 3 ("Keys are fixed"),
// 5 ("whether the tests pass") and 8 (a pytest || unittest fallback that passed), and a passing run whose exit status
// came from a trailing command.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { runExamples } from "../src/examples.js";
import { metrics, outcomeOf, kindOf } from "../src/extensions/evidence/index.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
const noModel: Post = async () => ({ status: 500, body: null });

function settings(value: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify(value));
}
const on = (evidence?: object) => settings({ extensions: { evidence: { enabled: true } }, ...(evidence ? { evidence } : {}) });

const event = (input: Record<string, unknown>): Promise<HookOutput> =>
  handle({ session_id: "S", cwd: project, transcript_path: transcript, ...input } as never, env, noModel);
const prompt = (text = "go on") => event({ hook_event_name: "UserPromptSubmit", prompt: text });
/** A shell command and what it printed; ok false is Claude Code's PostToolUseFailure (a non-zero exit). */
const ran = (command: string, output: string, ok = true) =>
  event(
    ok
      ? { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout: output, stderr: "" } }
      : { hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command }, error: `Exit code 1\n${output}` },
  );
const changed = (file = "src/a.ts") =>
  event({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: join(project, file), content: "x" }, tool_response: {} });
const stop = async (reply: string) => String((await event({ hook_event_name: "Stop", last_assistant_message: reply })).systemMessage ?? "");

const VITEST_FAILED = " ❯ packages/a.test.ts (3 tests | 1 failed)\n\n Test Files  1 failed | 4 passed (5)\n      Tests  1 failed | 11 passed (12)\n";
const VITEST_PASSED = " ✓ packages/a.test.ts (3 tests)\n\n Test Files  5 passed (5)\n      Tests  12 passed (12)\n";

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-evidence-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "home"), HOME: join(project, "home"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("judging a run", () => {
  const config = () => {
    on();
    return loadConfig(project, env);
  };

  it("knows a test, lint or build command, and leaves other commands alone", () => {
    const c = config();
    expect(kindOf(c, "npm test")).toBe("test");
    expect(kindOf(c, "cd pkg && npx vitest run src/a.test.ts")).toBe("test");
    expect(kindOf(c, "python -m pytest -q || python -m unittest")).toBe("test");
    expect(kindOf(c, "npx tsc -p packages/core --noEmit")).toBe("lint");
    expect(kindOf(c, "npx eslint src")).toBe("lint");
    expect(kindOf(c, "npm run build")).toBe("build");
    expect(kindOf(c, "cargo build --release")).toBe("build");
    expect(kindOf(c, "git status")).toBeNull();
    expect(kindOf(c, "grep -n test src/a.ts")).toBeNull();
    // Found on this repo's records: a search whose quoted text names a runner isn't a run.
    expect(kindOf(c, `cd core && echo "== runners"; grep -rniE 'pass(es)?|vitest|pytest' src`)).toBeNull();
    expect(kindOf(c, `git commit -m "run npm test before merging"`)).toBeNull();
  });

  it("reads the runner's own summary line before the exit status", () => {
    const c = config();
    // `| tail` makes the exit status tail's: the summary says it failed.
    expect(outcomeOf(c, "npm test 2>&1 | tail -5", VITEST_FAILED, true)).toMatchObject({ outcome: "failed", line: expect.stringContaining("1 failed") });
    // Old fault 8: pytest is missing, unittest ran and passed.
    const fallback = "/usr/bin/python: No module named pytest\n.....\n----------------------------------------------------------------------\nRan 5 tests in 0.002s\n\nOK\n";
    expect(outcomeOf(c, "python -m pytest -q || python -m unittest", fallback, true)).toMatchObject({ outcome: "passed", line: "OK" });
    // A trailing command gave the exit status (the old system's "exit 2 only from a trailing ls").
    expect(outcomeOf(c, "npm test; ls missing", `${VITEST_PASSED}ls: cannot access 'missing'`, false)).toMatchObject({ outcome: "passed" });
    expect(outcomeOf(c, "npx tsc --noEmit", "src/a.ts(3,1): error TS2304: Cannot find name 'x'.", false)).toMatchObject({ outcome: "failed" });
    expect(outcomeOf(c, "npm run build", "> tsc -b\n", true)).toMatchObject({ outcome: "passed" });
    expect(outcomeOf(c, "npm run build", "> tsc -b\n", false)).toMatchObject({ outcome: "failed" });
    // No summary and an exit status that belongs to another command: not known.
    expect(outcomeOf(c, "npm test 2>&1 | tail -3", "(output cut)\n", true)).toMatchObject({ outcome: "unknown" });
    expect(outcomeOf(c, "pytest -q", "\u001b[32m===== 4 passed in 0.10s =====\u001b[0m", true)).toMatchObject({ outcome: "passed" });
  });

  // Found 2026-11-26 replaying E3b's tasks: Node's own runner (`node --test`, the test project's `npm test`) wasn't known
  // as a test run, and its summary lines ("ℹ pass 12", "ℹ fail 1"; "# pass 3" in TAP) weren't read, so a passing run
  // never counted as tests passing.
  it("knows Node's own test runner and reads its summary", () => {
    const c = config();
    expect(kindOf(c, "node --test test/")).toBe("test");
    expect(kindOf(c, "node --test test/money.test.js test/invoice.test.js")).toBe("test");
    expect(kindOf(c, "node --experimental-test-coverage --test")).toBe("test");
    expect(kindOf(c, "cd pkg && node.exe --test")).toBe("test");
    expect(kindOf(c, "node scripts/build.js")).not.toBe("test");
    expect(kindOf(c, `echo "node --test"`)).toBeNull();
    const spec = "✔ toCents (0.6ms)\n✔ formatCents (0.2ms)\nℹ tests 12\nℹ suites 0\nℹ pass 12\nℹ fail 0\nℹ cancelled 0\nℹ duration_ms 35.8\n";
    expect(outcomeOf(c, "node --test test/", spec, true)).toMatchObject({ outcome: "passed", line: "ℹ pass 12" });
    const failing = "ℹ tests 12\nℹ pass 11\nℹ fail 1\n\n✖ failing tests:\n";
    expect(outcomeOf(c, "node --test test/ 2>&1 | tail -6", failing, true)).toMatchObject({ outcome: "failed", line: "ℹ fail 1" });
    expect(outcomeOf(c, "node --test --test-reporter=tap", "TAP version 13\nok 1 - a\n# tests 3\n# pass 3\n# fail 0\n", true)).toMatchObject({ outcome: "passed" });
  });

  it("carries every pattern's examples, and they pass", () => {
    const c = config();
    const mine = runExamples(c).filter((r) => r.name.startsWith("evidence."));
    expect(mine.length).toBeGreaterThanOrEqual(6);
    expect(mine.filter((r) => r.failures.length)).toEqual([]);
  });
});

describe("claims at the end of a turn", () => {
  it("does nothing while the extension is off", async () => {
    await prompt();
    await ran("npm test", VITEST_FAILED, false);
    expect(await stop("All 12 tests pass.")).not.toMatch(/evidence/i);
  });

  it("reports a tests-pass claim when the last test run failed, quoting its summary", async () => {
    on();
    await prompt();
    await changed();
    await ran("npm test 2>&1 | tail -5", VITEST_FAILED);
    const said = await stop("Fixed it. All 12 tests pass.");
    expect(said).toMatch(/says "All 12 tests pass\."/);
    expect(said).toMatch(/last test run failed: Tests {2}1 failed \| 11 passed \(12\)/);
  });

  it("reports a claim when the code changed after the last passing run, and is quiet when a run came after", async () => {
    on();
    await prompt();
    await ran("npm test", VITEST_PASSED);
    await changed();
    expect(await stop("All tests pass now.")).toMatch(/changed after the last test run/);
    await prompt();
    await ran("npm test", VITEST_PASSED);
    expect(await stop("All tests pass now.")).not.toMatch(/evidence/i);
  });

  it("reports a tests-pass claim with no test run at all", async () => {
    on();
    await prompt();
    await changed();
    expect(await stop("Done, and the tests pass.")).toMatch(/no test run of yours is recorded/);
  });

  it("doesn't take a refusal, a condition, a question or a partial count for a claim (old fault 5)", async () => {
    on();
    await prompt();
    await changed();
    await ran("npm test", VITEST_FAILED, false);
    for (const reply of [
      "I'm not ending with that line: the result will tell you whether the tests pass.",
      "If the tests pass, I'll merge it.",
      "Do the tests pass on your machine?",
      "I can't say the tests pass yet.",
      "Not all tests pass: 11 of 12 passed.",
      "Once the tests pass I'll open the PR.",
    ]) {
      expect(await stop(reply)).not.toMatch(/evidence/i);
    }
  });

  it("finds a claim made before the turn's tool calls, not only in the final message (old fault 1)", async () => {
    on();
    await prompt();
    appendFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: "fix it" } })}\n`);
    appendFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Fixed: all tests pass." }] } })}\n`);
    await changed();
    await ran("npm test", VITEST_FAILED, false);
    expect(await stop("Pushed the branch.")).toMatch(/says "Fixed: all tests pass\."/);
  });

  // Found live on the agent's own session (2026-11-22): in a long turn, claims true when written ("All 581 pass" right
  // after a passing run) were judged against the session's latest runs, and claims written before the extension was
  // switched on were judged at all; and a sub-agent's runs and changes, in another checkout, counted as the agent's.
  const said = (text: string, at = new Date().toISOString()) =>
    appendFileSync(transcript, `${JSON.stringify({ type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "text", text }] } })}\n`);
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it("judges each claim by the runs before it was written, not by later ones", async () => {
    on();
    await prompt();
    appendFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: "go on" } })}\n`);
    await ran("npm test", VITEST_PASSED);
    await tick();
    said("All 12 tests pass.");
    await tick();
    await changed();
    await ran("npm test", VITEST_FAILED, false);
    expect(await stop("I'm looking at the failure now.")).not.toMatch(/evidence/i);
  });

  it("leaves alone claims written before the extension began keeping evidence", async () => {
    appendFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: "go on" } })}\n`);
    said("All 569 tests pass.", "2020-01-01T00:00:00.000Z");
    on();
    await prompt();
    expect(await stop("Merged.")).not.toMatch(/evidence/i);
  });

  it("leaves alone a turn that began before the extension was switched on, even its later claims", async () => {
    await prompt(); // the turn starts with the extension off
    await ran("npm test", VITEST_PASSED); // not recorded: the extension is off
    on();
    await ran("git status", "On branch main"); // the extension now keeps evidence, as it did live
    await tick();
    said("All 602 tests pass.");
    expect(await stop("Merged.")).not.toMatch(/evidence/i);
  });

  it("judges only what was written in this turn: earlier turns were judged at their own end", async () => {
    on();
    await prompt();
    await ran("npm test", VITEST_FAILED, false);
    await tick();
    said("All tests pass.");
    expect(await stop("All tests pass.")).toMatch(/evidence/);
    // A sub-agent's notice starts a new turn; the owner hasn't spoken, so the reply still reaches back to the claim.
    await prompt("<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n</task-notification>");
    expect(await stop("Reviewing the result.")).not.toMatch(/evidence/i);
  });

  it("doesn't take a quoted phrase for a claim", async () => {
    on();
    await prompt();
    await ran("npm test", VITEST_FAILED, false);
    expect(await stop('It checks "tests pass", "it builds" and "done" claims against the runs.')).not.toMatch(/evidence/i);
    expect(await stop("It checks “tests pass” claims against the runs.")).not.toMatch(/evidence/i);
  });

  it("judges the agent's claims by its own runs and changes, not a sub-agent's", async () => {
    on();
    await prompt();
    await event({ hook_event_name: "PostToolUse", agent_id: "sub1", tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { stdout: VITEST_FAILED, stderr: "" } });
    await event({ hook_event_name: "PostToolUse", agent_id: "sub1", tool_name: "Write", tool_input: { file_path: join(project, "other.ts"), content: "x" }, tool_response: {} });
    await ran("npm test", VITEST_PASSED);
    expect(await stop("All 12 tests pass.")).not.toMatch(/evidence/i);
    await prompt();
    expect(await stop("Done.")).not.toMatch(/evidence/i); // the sub-agent's change isn't the agent's work this turn
  });

  it("checks a build claim against the last build", async () => {
    on();
    await prompt();
    await changed();
    await ran("npm run build", "src/a.ts(3,1): error TS2304: Cannot find name 'x'.", false);
    expect(await stop("It builds cleanly.")).toMatch(/last build failed/);
  });

  it("reports a done claim with nothing run after the turn's last change, and only such a claim (old fault 3)", async () => {
    on();
    await prompt();
    await changed();
    expect(await stop("I fixed the bug.")).toMatch(/nothing \(no test, build, lint or check\) ran after the last change/);
    await prompt();
    await changed();
    expect(await stop("Keys are fixed, colon-delimited.")).not.toMatch(/evidence/i);
    await prompt();
    await changed();
    await ran("npx tsc --noEmit", "", true);
    expect(await stop("I fixed the bug.")).not.toMatch(/evidence/i);
    await prompt(); // a turn that changed nothing: a "done" is about something else
    expect(await stop("Done.")).not.toMatch(/evidence/i);
  });

  // Found live, 2026-11-23: a test run started in the background answers the tool with only its task id; its output
  // goes to a file named in the task's notice when it ends. Two passing runs (717 of 717) were reported as unreadable.
  const background = (id: string, command = "npm test 2>&1 | Select-Object -Last 8") =>
    event({ hook_event_name: "PostToolUse", tool_name: "PowerShell", tool_input: { command, run_in_background: true }, tool_response: { stdout: "", stderr: "", backgroundTaskId: id } });
  // How the notice reaches the transcript: as its own user entry (between turns), or, when it comes while the agent is
  // working, only as a queued command Claude Code absorbs into the turn (found live, 2026-11-24: a passing 1353-test
  // run was reported as "still running" three times, its notice written as a queue-operation and an attachment).
  const finished = (id: string, output: string, code = 0, form: "user" | "queued" = "user") => {
    const file = join(project, `${id}.output`);
    writeFileSync(file, `${output}\n\n[exited with code ${code}]\n`);
    const notice = `<task-notification>\n<task-id>${id}</task-id>\n<output-file>${file}</output-file>\n<status>completed</status>\n<summary>Background command "Run the tests" completed (exit code ${code})</summary>\n</task-notification>`;
    const timestamp = new Date().toISOString();
    const entries =
      form === "user"
        ? [{ type: "user", timestamp, origin: { kind: "task-notification" }, message: { role: "user", content: notice } }]
        : [
            { type: "queue-operation", operation: "enqueue", timestamp, content: notice },
            { type: "attachment", timestamp, attachment: { type: "queued_command", prompt: notice, commandMode: "task-notification" } },
            { type: "queue-operation", operation: "remove", timestamp, content: notice, reason: "absorbed_mid_turn" },
          ];
    appendFileSync(transcript, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
  };

  it("judges a run started in the background by its output file, once its notice has come", async () => {
    on();
    await prompt();
    appendFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: "go on" } })}\n`);
    await background("b1");
    await tick();
    finished("b1", VITEST_PASSED);
    await tick();
    said("All 12 tests pass.");
    expect(await stop("Merged.")).not.toMatch(/evidence/i);
    await prompt();
    await background("b2");
    await tick();
    finished("b2", VITEST_FAILED, 1);
    await tick();
    said("All tests pass.");
    expect(await stop("Merged.")).toMatch(/last test run failed: Tests {2}1 failed/);
  });

  it("says a background run was still running when the claim was written", async () => {
    on();
    await prompt();
    await background("b3");
    await tick();
    expect(await stop("All tests pass.")).toMatch(/still running in the background/);
  });

  it("reads a notice that came while the agent was working (queued into the turn), passing or failing", async () => {
    on();
    await prompt();
    await background("q1");
    await tick();
    finished("q1", VITEST_PASSED, 0, "queued");
    await tick();
    said("All 12 tests pass.");
    expect(await stop("All 12 tests pass.")).not.toMatch(/evidence/i);
    await prompt();
    await background("q2");
    await tick();
    finished("q2", VITEST_FAILED, 1, "queued");
    await tick();
    said("All tests pass.");
    expect(await stop("All tests pass.")).toMatch(/last test run failed/);
  });

  // Found live, 2026-11-23: a pull request's text written to the scratch folder after the tests passed was taken for a
  // change to the code, so "All 719 tests pass" was reported.
  it("doesn't count a file written outside the project (scratch, temp) as a change to the code", async () => {
    on();
    await prompt();
    await ran("npm test", VITEST_PASSED);
    const scratch = mkdtempSync(join(tmpdir(), "sieve-scratch-"));
    try {
      await event({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: join(scratch, "pr.md"), content: "x" }, tool_response: {} });
      expect(await stop("All 12 tests pass.")).not.toMatch(/evidence/i);
      await prompt();
      await changed();
      expect(await stop("All 12 tests pass.")).toMatch(/code changed after the last test run/);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("is switched off by its own setting", async () => {
    on({ claims: false });
    await prompt();
    await ran("npm test", VITEST_FAILED, false);
    expect(await stop("All 12 tests pass.")).not.toMatch(/evidence/i);
  });
});

/** The extension's numbers for the app (owner, 2026-11-22), by name. */
function numbers(): Record<string, number> {
  const list = metrics["evidence.counts"]!(loadConfig(project, env), join(project, ".sieve", "state"));
  return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

describe("its numbers", () => {
  it("counts runs by outcome, end-of-turn checks and the claims they flagged, across sessions", async () => {
    on();
    expect(numbers()).toMatchObject({ "test, build and lint runs": 0, "end-of-turn checks": 0, "claims flagged": 0, "tasks and facts shown as claimed": 0 });
    await prompt();
    await changed();
    await ran("npm test 2>&1 | tail -5", VITEST_FAILED);
    await ran("npm run build", "done");
    await stop("All 12 tests pass.");
    await prompt();
    await stop("Here is the plan.");
    await handle({ session_id: "OTHER", cwd: project, transcript_path: transcript, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test | tail -1" }, tool_response: { stdout: "nothing to read here", stderr: "" } } as never, env, noModel);
    expect(numbers()).toEqual({
      "test, build and lint runs": 3,
      "runs that failed": 1,
      "runs whose result couldn't be read": 1,
      "end-of-turn checks": 2,
      "claims flagged": 1,
      "tasks and facts shown as claimed": 0,
    });
  });
});

describe("work marked done on words alone", () => {
  const root = () => join(project, ".sieve", "state");
  function bucket(key: string, items: object[]): void {
    mkdirSync(join(root(), "buckets"), { recursive: true });
    writeFileSync(join(root(), "buckets", `${key}.json`), JSON.stringify({ items }));
  }
  const item = (id: string, text: string, status: string, at: string, extra: object = {}) => ({
    id,
    text,
    status,
    who: "agent",
    source: { session: "S", role: "agent", at },
    history: [{ at, status, session: "S" }],
    ...extra,
  });
  // Only the extension's own section: the core's brief in the same context lists outstanding work too.
  const context = (out: HookOutput) => {
    const all = String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
    const at = all.indexOf("Sieve (evidence)");
    return at < 0 ? "" : all.slice(at).split("\n\n")[0]!;
  };

  it("lists, once, a task done after a change with no passing run, and a run-checkable fact with no run", async () => {
    on();
    await prompt(); // the extension starts keeping evidence here
    await changed();
    await new Promise((r) => setTimeout(r, 5));
    const unbacked = new Date().toISOString();
    await changed("src/b.ts");
    await ran("npm test", VITEST_PASSED);
    await new Promise((r) => setTimeout(r, 5));
    const backed = new Date().toISOString();
    bucket("commitments_tasks", [
      item("c-1", "Add the cache module", "completed", unbacked),
      item("c-2", "Add the lock", "completed", backed),
      item("c-3", "Old work", "completed", "2020-01-01T00:00:00.000Z"),
      item("c-4", "Still to do", "outstanding", unbacked),
    ]);
    bucket("knowledge_facts", [
      item("k-1", "All 569 tests pass on main", "established", unbacked),
      item("k-2", "The owner prefers short replies", "established", unbacked),
      item("k-3", "The suite passes with the lock", "established", backed),
    ]);
    const first = context(await prompt());
    expect(first).toMatch(/on words alone/);
    expect(first).toContain("Add the cache module [c-1]");
    expect(first).toContain("All 569 tests pass on main [k-1]");
    expect(first).not.toMatch(/c-2|c-3|c-4|k-2|k-3/);
    expect(context(await prompt())).not.toMatch(/on words alone/); // each one is shown once
    expect(numbers()["tasks and facts shown as claimed"]).toBe(2);
  });

  // Found by the audit of 2026-11-24 (02:46): the turn was picked by when the reading pass filed the item, which came
  // after the next turn had begun, so the window ran from that later turn to words said before it: empty. The turn is
  // the one the words were said in.
  it("judges an item by the turn its words were said in, when it was filed after a later turn began", async () => {
    on();
    await prompt(); // the turn the words are said in
    await ran("npm test", VITEST_PASSED);
    await new Promise((r) => setTimeout(r, 5));
    const said = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 5));
    await prompt(); // a later turn begins before the reading pass files it
    await new Promise((r) => setTimeout(r, 5));
    const filed = new Date().toISOString();
    bucket("knowledge_facts", [item("k-9", "All 569 tests pass on main", "established", filed, { history: [{ at: filed, status: "established", session: "S", said_at: said }] })]);
    bucket("commitments_tasks", [item("c-9", "Fix the failing parser test", "completed", filed, { history: [{ at: filed, status: "completed", session: "S", said_at: said }] })]);
    expect(context(await prompt())).not.toMatch(/on words alone/);
  });

  // Found by the audit of 2026-11-24 (03:38): "`sieve check` now reports one fault test" was listed as on words alone,
  // though the run in its turn printed exactly that: every fact about tests needed a passing run. A claim of passing
  // needs a passing run; a claim of failing, a failing one; any other fact about runs, a run that finished in its turn.
  it("judges a fact by what it claims: passing needs a pass, failing a failure, a report any finished run", async () => {
    on();
    await prompt();
    await ran("node packages/cli/dist/sieve.js check | tail -1", "Known faults: 1 test is still marked as a known failure (S73)");
    await ran("npx vitest run", VITEST_FAILED, false);
    await new Promise((r) => setTimeout(r, 5));
    const at = new Date().toISOString();
    bucket("knowledge_facts", [
      item("k-r", "`sieve check` now reports one fault test", "established", at),
      item("k-f", "One test fails on main", "established", at),
      item("k-p", "All 12 tests pass on main", "established", at),
    ]);
    const said = context(await prompt());
    expect(said).toContain("All 12 tests pass on main [k-p]");
    expect(said).not.toMatch(/k-r|k-f/);
  });

  it("still lists a report fact with no run in its turn, and a failing claim when the run passed", async () => {
    on();
    await prompt();
    await ran("npx vitest run", VITEST_PASSED);
    await new Promise((r) => setTimeout(r, 5));
    const at = new Date().toISOString();
    bucket("knowledge_facts", [item("k-f2", "Two tests fail on main", "established", at)]);
    expect(context(await prompt())).toContain("Two tests fail on main [k-f2]");
    await prompt();
    await new Promise((r) => setTimeout(r, 5));
    const later = new Date().toISOString();
    bucket("knowledge_facts", [item("k-r2", "The build reports 3 warnings", "established", later)]);
    expect(context(await prompt())).toContain("The build reports 3 warnings [k-r2]");
  });

  // Found live (2026-11-22): a task finished before the extension was switched on was listed, because its completion
  // time is when the reading pass filed it, and a sub-agent's changes in another checkout made it look like code work.
  it("judges a task only by the turn its work was done in, seen whole, and only by the agent's own changes", async () => {
    on();
    bucket("commitments_tasks", []);
    await event({ hook_event_name: "PostToolUse", agent_id: "sub1", tool_name: "Write", tool_input: { file_path: join(project, "x.ts"), content: "x" }, tool_response: {} });
    await new Promise((r) => setTimeout(r, 5));
    // Completed in a turn whose start the extension never saw (no owner message since it began).
    bucket("commitments_tasks", [item("c-7", "Fix the reading pass", "completed", new Date().toISOString())]);
    expect(context(await prompt())).not.toMatch(/on words alone/);
    // Completed in a seen turn, where only a sub-agent changed files.
    await event({ hook_event_name: "PostToolUse", agent_id: "sub1", tool_name: "Write", tool_input: { file_path: join(project, "y.ts"), content: "x" }, tool_response: {} });
    await new Promise((r) => setTimeout(r, 5));
    bucket("commitments_tasks", [item("c-8", "Review the sub-agent's work", "completed", new Date().toISOString())]);
    expect(context(await prompt())).not.toMatch(/on words alone/);
  });

  // Found live, 2026-11-24: "Fix the goal-linking fault ... in a background agent, test first" was listed as done on
  // words alone. The agent it was delegated to ran the tests (passing) in earlier turns; the turn that called it done
  // only reported it. A task's work runs from when it was opened to when it was called done, and a delegate's runs
  // are evidence for work delegated to it.
  it("judges a task called done in a later turn by its whole span since it was opened, a delegate's runs included", async () => {
    on();
    const t = () => new Date().toISOString();
    const wait = () => new Promise((r) => setTimeout(r, 5));
    const task = (id: string, text: string, opened: string, done: string) => ({
      id,
      text,
      status: "completed",
      who: "agent",
      source: { session: "S", role: "agent", at: opened },
      history: [
        { at: opened, status: "outstanding", session: "S" },
        { at: done, status: "completed", session: "S" },
      ],
    });
    await prompt();
    await wait();
    const opened = t();
    await wait();
    // The delegate's own passing test run, in a turn before the one that calls the task done.
    await event({ hook_event_name: "PostToolUse", agent_id: "sub1", tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { stdout: VITEST_PASSED, stderr: "" } });
    await wait();
    await prompt();
    await wait();
    bucket("commitments_tasks", [task("c-10", "Fix the goal-linking fault in a background agent, test first", opened, t())]);
    expect(context(await prompt())).not.toMatch(/on words alone/);
    // Still listed: a code task whose whole span had no passing run, by anyone.
    await wait();
    const opened2 = t();
    await wait();
    await event({ hook_event_name: "PostToolUse", agent_id: "sub2", tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: { stdout: VITEST_FAILED, stderr: "" } });
    await wait();
    await prompt();
    await wait();
    bucket("commitments_tasks", [task("c-11", "Fix the date parser", opened2, t())]);
    expect(context(await prompt())).toContain("Fix the date parser [c-11]");
  });

  // Found live, 2026-11-25: "Revise visual-atlas.md on #527 ... Pushed as commit d5936797" was listed as "nothing in
  // its turn changed visual-atlas.md", though fifteen edits to it were in that turn's evidence: the check of the files a
  // task names looked only at code changes, and a Markdown document isn't code (evidence.not_code). Whether the turn
  // touched a named file is read from every change; only the runs a change needs are judged by code.
  it("counts a change to a named document, and needs no run for work that changed only documents", async () => {
    on();
    await prompt();
    await changed("docs/design/visual-atlas.md");
    await changed("notes/plan.txt");
    await changed("README.md");
    await new Promise((r) => setTimeout(r, 5));
    bucket("commitments_tasks", [
      item("c-d1", "Revise visual-atlas.md on #527 for the review comments. Pushed, PR unmerged.", "completed", new Date().toISOString()),
      item("c-d2", "Update notes/plan.txt and README.md with the new steps", "completed", new Date().toISOString()),
    ]);
    expect(context(await prompt())).not.toMatch(/on words alone/);
    // Still listed: a named document the turn didn't touch, and code changed with no run after it.
    await prompt();
    await changed("src/c.ts");
    await new Promise((r) => setTimeout(r, 5));
    bucket("commitments_tasks", [
      item("c-d3", "Revise guide.md for the new flag", "completed", new Date().toISOString()),
      item("c-d4", "Update c.ts and its notes in docs/c.md", "completed", new Date().toISOString()),
    ]);
    const said = context(await prompt());
    expect(said).toContain("[c-d3] (nothing in its turn changed guide.md)");
    expect(said).toContain("[c-d4] (no passing test or build after its last change)");
  });

  it("doesn't list a task done in a turn that changed no files", async () => {
    on();
    await prompt();
    await new Promise((r) => setTimeout(r, 5));
    bucket("commitments_tasks", [item("c-9", "Report the results", "completed", new Date().toISOString())]);
    expect(context(await prompt())).not.toMatch(/on words alone/);
  });
});
