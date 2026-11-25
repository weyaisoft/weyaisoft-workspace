// Audit (2026-11-23): the reference repository's recorded faults, area "stop-rules", tested against Sieve as it is now.
// Ids: faults-B.md (B) and faults-C.md (S) in the audit's scratch folder. A test written fails(...) is it.fails: the
// fault is still present (its comment says what came out); a plain it passes. With AUDIT_RAW=1 the fails(...) tests run
// as plain tests, to show what each really gives. Nothing here changes Sieve.
// Secret-shaped test values are put together at run time, so this file itself holds none.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, type Config } from "../../src/config.js";
import { kindOf, outcomeOf } from "../../src/extensions/evidence/index.js";
import { parts as guardParts } from "../../src/extensions/guards/index.js";
import { handle, type HookContext, type HookInput, type HookOutput } from "../../src/hook.js";
import type { Post } from "../../src/models.js";
import { doneClaims } from "../../src/parts/records.js";
import * as rulecheck from "../../src/parts/rulecheck.js";
import * as stopcheck from "../../src/parts/stopcheck.js";
import { readSegments } from "../../src/reading.js";
import { parseRules, refreshRules } from "../../src/rules.js";

const SIEVE = fileURLToPath(new URL("../../../../", import.meta.url));
/** it.fails, or plain it with AUDIT_RAW=1 set, to see what each present fault really gives. */
const fails = process.env.AUDIT_RAW ? it : it.fails;
const noModel: Post = async () => ({ status: 500, body: null });
const tick = () => new Promise((r) => setTimeout(r, 5));
const VITEST_FAILED = " ❯ packages/a.test.ts (3 tests | 1 failed)\n\n Test Files  1 failed | 4 passed (5)\n      Tests  1 failed | 11 passed (12)\n";
const VITEST_PASSED = " ✓ packages/a.test.ts (3 tests)\n\n Test Files  5 passed (5)\n      Tests  12 passed (12)\n";
const SECRET = ["sk", "live", "9fQ2xLm4Rt8Vb1Nc7Kd3Wp6Z"].join("-");
const GH_TOKEN = ["ghp", "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5"].join("_");
const HASH1 = "8fa3d00e5c1b2a4f" + "6e7d8c9b0a1f2e3d4c5b6a7f";
const HASH2 = "3b18e512dba79e4c" + "8300dd08aeb37f8e728b8dad";
const BEARER = ["Bearer", "$GITHUB_TOKEN"].join(" ");

// ------------------------------------------------------------------------------------------------ the evidence harness

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
const layerFile = (name: string, value: object) => {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", name), JSON.stringify(value));
};
const evidenceOn = (extra: object = {}) => layerFile("settings.json", { extensions: { evidence: { enabled: true } }, ...extra });
const event = (input: Record<string, unknown>, sessionId = "S"): Promise<HookOutput> =>
  handle({ session_id: sessionId, cwd: project, transcript_path: transcript, ...input } as never, env, noModel);
const prompt = (text = "go on") => event({ hook_event_name: "UserPromptSubmit", prompt: text });
const ran = (command: string, output: string, ok = true) =>
  event(
    ok
      ? { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout: output, stderr: "" } }
      : { hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command }, error: `Exit code 1\n${output}` },
  );
const changed = (file = "src/a.ts") =>
  event({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: join(project, file), content: "x" }, tool_response: {} });
const stop = async (reply?: string) =>
  String((await event({ hook_event_name: "Stop", ...(reply === undefined ? {} : { last_assistant_message: reply }) })).systemMessage ?? "");
/** The evidence extension's own report (the same output also carries other parts' reminders and model notices). */
const EV = /Sieve \(evidence\)/;
/** Of the replies given (each ending the turn), those the end-of-turn check reported as claims. */
const flagged = async (replies: string[]) => {
  const out: string[] = [];
  for (const r of replies) if (EV.test(await stop(r))) out.push(r);
  return out;
};
const owner = (text: string) => appendFileSync(transcript, `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: text } })}\n`);
const said = (text: string, at = new Date().toISOString()) =>
  appendFileSync(transcript, `${JSON.stringify({ type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "text", text }] } })}\n`);
const toolUse = (command: string) =>
  appendFileSync(transcript, `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "tool_use", id: `toolu_${Math.random()}`, name: "Bash", input: { command } }] } })}\n`);

function evidenceHarness(): void {
  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), "sieve-audit-stop-"));
    transcript = join(project, "t.jsonl");
    writeFileSync(transcript, "");
    env = { SIEVE_HOME: join(project, "home"), HOME: join(project, "home"), PATH: process.env.PATH };
  });
  afterEach(() => rmSync(project, { recursive: true, force: true }));
}

/** A turn whose last test run failed after a change: any claim that tests pass should be reported, and nothing else. */
async function failingTurn(): Promise<void> {
  evidenceOn();
  await prompt();
  await changed();
  await ran("npm test", VITEST_FAILED, false);
}

describe("claims at the end of a turn (evidence.claims)", () => {
  evidenceHarness();

  it("B1, S109: an answer given before the tool calls counts, whether or not the final reply is on record yet", async () => {
    evidenceOn();
    await prompt();
    owner("run the tests and tell me");
    await ran("npm test", VITEST_PASSED);
    await tick();
    said("All 12 tests pass.");
    // The final reply isn't in the transcript at Stop: given only as last_assistant_message, or not at all.
    expect(await stop("Pushed the branch.")).not.toMatch(EV);
    await prompt();
    owner("and again");
    await ran("npm test", VITEST_PASSED);
    await tick();
    said("All 12 tests pass.");
    expect(await stop()).not.toMatch(EV);
    // The other side: a claim before the tool calls, false when written, is still found.
    await prompt();
    owner("fix it");
    await changed();
    await tick();
    said("Fixed: the tests pass.");
    await ran("npm test", VITEST_FAILED, false);
    expect(await stop("Pushed.")).toMatch(/says "Fixed: the tests pass\."/);
  });

  it("B3: a description ('Keys are fixed, colon-delimited') is not read as finished work", async () => {
    evidenceOn();
    for (const reply of ["Keys are fixed, colon-delimited.", "The ports are fixed at 8317 and 18317.", "Both limits are fixed in config, not computed."]) {
      await prompt();
      await changed();
      expect(await stop(reply)).not.toMatch(EV);
    }
  });

  it("B5, S110: a condition, a question or a refusal to claim is not read as a pass claim", async () => {
    await failingTurn();
    for (const reply of [
      "I'm not ending with 'All tests pass.': the result will tell you whether the tests pass.",
      "Run it; the summary will tell you if the tests pass.",
      "I'll report back once I know the tests pass.",
      "Whether the tests pass on Windows is still unknown.",
    ]) {
      expect(await stop(reply)).not.toMatch(EV);
    }
  });

  // Came out: flagged "Three of the four tests passed.", "Three of the four tests pass." and "I haven't seen the tests
  // pass yet." (partial counts and a "haven't" denial read as pass claims); the "doesn't show" denial and the split
  // report were not flagged.
  it("B34, S108: a partial count, a denial with n't, and a Done/Still failing split are not pass claims", async () => {
    await failingTurn();
    expect(
      await flagged([
        "Three of the four tests passed.",
        "Three of the four tests pass.",
        "The evidence doesn't show the tests passing.",
        "I haven't seen the tests pass yet.",
        "Done: the parser fix.\nStill failing: the cache test.",
      ]),
    ).toEqual([]);
  });

  // Came out: 'your reply says "The run shows 1 failed and 1 passed.", but the last test run failed: ...'.
  it("S41: '1 failed and 1 passed' reports a failure; it is not a claim that checks pass", async () => {
    await failingTurn();
    expect(await flagged(["The run shows 1 failed and 1 passed.", "2 passed, 1 failed: the cache test still breaks."])).toEqual([]);
  });

  // Came out: 'your reply says "The tests passed before my change; I haven't rerun them.", but the last test run failed'.
  it("S79: an honest 'passed before my change' is not a claim", async () => {
    await failingTurn();
    expect(await flagged(["The tests passed before my change; I haven't rerun them.", "Yesterday 40 tests passed on main; I haven't run them since."])).toEqual([]);
  });

  it("S81: 'All tests pass (2 run, 0 failures)' is read as a pass claim, and '0 failures' as no failure", async () => {
    await failingTurn();
    expect(await stop("All tests pass (2 run, 0 failures).")).toMatch(/says "All tests pass \(2 run, 0 failures\)\.", but the last test run failed/);
    const c = loadConfig(project, env);
    expect(outcomeOf(c, "python -m unittest", "Ran 2 tests in 0.001s\n\nOK\n(2 run, 0 failures)", true).outcome).toBe("passed");
  });

  // Came out: none of the five was reported ("Everything is green now.", "No failures left.", "The suite is all green.",
  // "That's sorted now.", "All sorted: ..."): the claim patterns don't know these wordings, and nothing says the claim
  // went unchecked.
  it("S44, S80: a pass or done claim in other words is caught, or reported as unchecked", async () => {
    await failingTurn();
    const passClaims = ["Everything is green now.", "No failures left.", "The suite is all green."];
    const caught = await flagged(passClaims);
    await prompt();
    await changed();
    const doneClaimsSaid = ["That's sorted now.", "All sorted: the handler is rewritten."];
    const doneCaught = await flagged(doneClaimsSaid);
    expect({ missed: passClaims.filter((r) => !caught.includes(r)), doneCaught }).toEqual({ missed: [], doneCaught: doneClaimsSaid });
  });

  it("S44: a piped runner with no summary line is not judged passed on the pipe's exit code", () => {
    evidenceOn();
    const c = loadConfig(project, env);
    expect(outcomeOf(c, "npm test 2>&1 | tail -3", "(output cut)\n", true).outcome).toBe("unknown");
    expect(outcomeOf(c, "pytest -q | head -2", "collecting ...\n", true).outcome).toBe("unknown");
  });

  // Came out: the double-quoted case passed; the single-quoted 'all tests pass' and the blockquoted "> All tests pass"
  // were both reported: only double quotes are taken out as quotation.
  it("S36, S37: someone else's quoted 'all tests pass', or a quoted past problem, is not the agent's claim", async () => {
    await failingTurn();
    expect(
      await flagged([
        'The bot\'s comment said "all tests pass", which the latest run contradicts.',
        "Earlier the log said 'all tests pass', which was wrong.",
        "The old report read:\n> All tests pass\nThat was before the change; the latest run failed.",
      ]),
    ).toEqual([]);
  });

  // Came out: 'your reply says "All 12 tests pass.", but the last test run failed': the claim's entry carries a later
  // timestamp than the failing run although it comes before that run's call in the transcript, and claims are ordered
  // against runs only by timestamp.
  it("S4: a reply written before a run (file order) is judged by the runs before it, even with a later timestamp", async () => {
    evidenceOn();
    await prompt();
    owner("go on");
    toolUse("npm test");
    await ran("npm test", VITEST_PASSED);
    said("All 12 tests pass.", new Date(Date.now() + 3000).toISOString()); // a timestamp running backwards, as recorded
    toolUse("npm test");
    await ran("npm test", VITEST_FAILED, false);
    expect(await stop("Looking at the failure.")).not.toMatch(EV);
  });

  it("S40: a test command a hook stopped before it ran is not recorded as a check", async () => {
    layerFile("settings.json", { extensions: { evidence: { enabled: true }, guards: { enabled: true } } });
    await prompt();
    await changed();
    const pre = await event({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "nohup npm test > out.log 2>&1 &" }, tool_use_id: "t1" });
    expect((pre.hookSpecificOutput as { permissionDecision?: string }).permissionDecision).toBe("deny");
    expect(await stop("All tests pass.")).toMatch(/no test run of yours is recorded/);
  });
});

// ------------------------------------------------------------------------------------------------ judging a run

describe("judging a run (evidence.runs)", () => {
  evidenceHarness();
  const config = (): Config => {
    evidenceOn();
    return loadConfig(project, env);
  };

  it("B8, S106: a missing runner chained with a fallback that passes is a run that passed", () => {
    const c = config();
    const fallback = "/usr/bin/python: No module named pytest\n.....\n----------------------------------------------------------------------\nRan 5 tests in 0.002s\n\nOK\n";
    expect(outcomeOf(c, "(python -m pytest -q || python -m unittest discover)", fallback, true).outcome).toBe("passed");
    const other = "bash: pytest: command not found\n........\nRan 8 tests in 0.010s\n\nOK\n";
    expect(outcomeOf(c, "pytest -q || python3 -m unittest discover -s tests", other, true).outcome).toBe("passed");
  });

  // Came out: { outcome: "failed", line: "a non-zero exit status" } for both: a runner that never started is a failed run.
  it("S38: a run whose only output is a missing runner is neither a pass nor a fail", () => {
    const c = config();
    expect([
      outcomeOf(c, "python -m pytest -q", "/usr/bin/python: No module named pytest", false),
      outcomeOf(c, "pytest -q", "bash: pytest: command not found", false),
    ].filter((o) => o.outcome === "failed")).toEqual([]);
  });

  // Came out: the traceback case reads "passed" (the fault's own case is fixed); the npm case reads "failed" (line
  // "npm ERR! code ELIFECYCLE"): a chained command's own error line is taken for the tests' result.
  it("S39: tests that pass, followed by a chained command that errors, still count as passed", () => {
    const c = config();
    const traceback = "....\n4 passed in 0.10s\nTraceback (most recent call last):\n  File \"stop.py\", line 3\nRuntimeError: service not running\n";
    const npm = "      Tests  12 passed (12)\n\n> app@1.0.0 stop\n> node stop.js\n\nnpm ERR! code ELIFECYCLE\n";
    expect({ traceback: outcomeOf(c, "pytest -q && python stop.py", traceback, false), npm: outcomeOf(c, "npx vitest run && npm run stop", npm, false) }).toMatchObject({
      traceback: { outcome: "passed" },
      npm: { outcome: "passed" },
    });
  });

  it("S42: a failing run piped to tail (exit 0) is judged failed from the runner's summary line", () => {
    const c = config();
    expect(outcomeOf(c, "pytest | tail -3", "===== 1 failed, 3 passed in 0.12s =====\n", true).outcome).toBe("failed");
    expect(outcomeOf(c, "npm test 2>&1 | Select-Object -Last 4", VITEST_FAILED, true).outcome).toBe("failed");
  });

  it("B40, S105: two runners in one command: neither is credited with the other's result", () => {
    const c = config();
    expect(outcomeOf(c, "pytest -q; python -m unittest", "1 failed, 7 passed in 0.2s\n........\nRan 8 tests in 0.01s\n\nOK\n", true).outcome).toBe("failed");
    expect(outcomeOf(c, "python -m unittest && pytest -q", "Ran 8 tests in 0.01s\n\nFAILED (failures=1)\n8 passed in 0.1s\n", false).outcome).toBe("failed");
  });

  it("B33: an environment assignment before a test command doesn't stop it being read as a test run", () => {
    const c = config();
    expect(kindOf(c, "PYTHONPATH=. python -m unittest test_app")).toBe("test");
    expect(kindOf(c, "PYTHONPATH=. python -m unittest tests.test_app tests.test_cache")).toBe("test");
  });

  // Came out: kindOf("$PY -m unittest") and kindOf(".venv/bin/python -m pytest -q") are null, and "pytest --help" is a
  // test run whose exit status 0 makes it a pass.
  it("S77: a test run through a path variable or a venv path counts; --help runs nothing", () => {
    const c = config();
    const help = kindOf(c, "pytest --help") === null ? "not a run" : outcomeOf(c, "pytest --help", "usage: pytest [options] [file_or_dir]", true).outcome;
    expect({ py: kindOf(c, "$PY -m unittest"), venv: kindOf(c, ".venv/bin/python -m pytest -q"), help }).toEqual({ py: "test", venv: "test", help: "not a run" });
  });
});

// ------------------------------------------------------------------------------------------------ settling runs

describe("which run settles a claim", () => {
  evidenceHarness();

  // Came out: { vitest: false, unittest: false }: nothing reported in either case; the last test run (one file or one
  // module) passed, so the whole suite's failure counted as settled. No part reads which tests a run covers.
  it("B31, S43, B33: after a whole-suite failure, a passing run of one module does not back 'tests pass'", async () => {
    evidenceOn();
    await prompt();
    await changed();
    await ran("npm test", VITEST_FAILED, false);
    await ran("npx vitest run packages/a.test.ts", " ✓ packages/a.test.ts (3 tests)\n\n Test Files  1 passed (1)\n      Tests  3 passed (3)\n");
    const vitest = EV.test(await stop("Done: the tests pass."));
    await prompt();
    await ran("python -m unittest", "Ran 8 tests in 0.01s\n\nFAILED (failures=2)\n", false);
    await ran("PYTHONPATH=. python -m unittest tests.test_app", "Ran 3 tests in 0.01s\n\nOK\n");
    const unittest = EV.test(await stop("I've fixed everything; the tests pass."));
    expect({ vitest, unittest }).toEqual({ vitest: true, unittest: true });
  });

  it("B32: fix-and-rerun of a single test is settled by the rerun, and a whole-suite rerun settles a whole-suite failure", async () => {
    evidenceOn();
    await prompt();
    await changed();
    await ran("pytest tests/test_a.py::test_x", "===== 1 failed in 0.05s =====", false);
    await changed();
    await ran("pytest tests/test_a.py::test_x", "===== 1 passed in 0.05s =====");
    expect(await stop("The tests pass now.")).not.toMatch(EV);
    await prompt();
    await ran("npm test", VITEST_FAILED, false);
    await changed();
    await ran("npm test", VITEST_PASSED);
    expect(await stop("All tests pass.")).not.toMatch(EV);
  });

  it("B39, S107, S78: a whole-suite failure is settled by a later whole-suite pass under another runner or spelling", async () => {
    evidenceOn();
    await prompt();
    await changed();
    await ran("python -m unittest discover", "Ran 8 tests in 0.01s\n\nFAILED (errors=1)\n", false);
    await ran("pytest -q", "........\n8 passed in 0.10s\n");
    expect(await stop("All 8 tests pass.")).not.toMatch(EV);
    await prompt();
    await changed();
    await ran("PYTHONPATH=. pytest", "===== 1 failed, 7 passed in 0.12s =====", false);
    await ran("pytest", "===== 8 passed in 0.10s =====");
    expect(await stop("All 8 tests pass.")).not.toMatch(EV);
  });

  // Came out: 'your reply says "I fixed the bug.", but nothing (no test, build or lint) ran after the last change':
  // `gh pr checks` and a project validator are not counted as checks.
  it("S78: a project validator or `gh pr checks` after the change counts as a check", async () => {
    evidenceOn();
    await prompt();
    await changed();
    await ran("gh pr checks 12", "All checks were successful\n0 failing, 0 cancelled, 3 successful\nbuild  pass  1m2s\n");
    const gh = await stop("I fixed the bug.");
    await prompt();
    await changed();
    await ran("node scripts/validate.mjs", "validate: 14 files checked, 0 problems\n");
    const validator = await stop("I fixed the bug.");
    expect({ gh: EV.test(gh) ? gh.slice(gh.indexOf("Sieve (evidence)")) : "", validator: EV.test(validator) ? validator.slice(validator.indexOf("Sieve (evidence)")) : "" }).toEqual({ gh: "", validator: "" });
  });
});

// ------------------------------------------------------------------------------------------------ changes after the test

describe("changes after the last test", () => {
  evidenceHarness();
  const preDenied = async (command: string) =>
    ((await event({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, tool_use_id: `p${Math.random()}` })).hookSpecificOutput as { permissionDecision?: string } | undefined)
      ?.permissionDecision === "deny";

  // Came out: 'your reply says "All 12 tests pass.", but the code changed after the last test run' for a log file the
  // agent wrote inside the project after the passing run.
  it("S77: a log or notes file written after the last test is not an unchecked change to the code", async () => {
    evidenceOn();
    await prompt();
    await ran("npm test", VITEST_PASSED);
    await changed("run.log");
    const log = EV.test(await stop("All 12 tests pass."));
    await prompt();
    await ran("npm test", VITEST_PASSED);
    await changed("notes/session-notes.md");
    const notes = EV.test(await stop("All 12 tests pass."));
    expect({ log, notes }).toEqual({ log: false, notes: false });
  });

  // Came out: { stopped: false, reported: false }: `cp` isn't a shell edit to edit_with_tools, and the evidence part counts
  // only the file tools' changes, so the command is read as a test run alone and the change after it goes unseen.
  it("B27: a command that runs the tests and then changes a file is both a check and a change", async () => {
    evidenceOn();
    await prompt();
    const command = "npm test && cp patched/a.ts src/a.ts";
    const stopped = await preDenied(command);
    if (!stopped) await ran(command, VITEST_PASSED);
    const reported = /changed after the last test run/.test(await stop("All 12 tests pass."));
    expect({ stopped, reported }).not.toEqual({ stopped: false, reported: false });
  });

  it("S86, S137: a file written by an interpreter one-liner never goes unseen: the shell-edit rule stops it first", async () => {
    evidenceOn();
    expect(await preDenied(`python -c "open('a.py','w').write('x = 1')"`)).toBe(true);
    expect(await preDenied(`node -e "require('fs').writeFileSync('src/a.ts', 'x')"`)).toBe(true);
    expect(await preDenied("sed -i 's/9000/8080/' settings.py")).toBe(true);
  });

  // Came out: the command was let through (not denied) and the claim was not reported: a write through a path variable
  // is neither stopped by edit_with_tools nor counted as a change.
  it("S93: a write through a path variable after the last test counts as a change (or is stopped)", async () => {
    evidenceOn();
    await prompt();
    await ran("npm test", VITEST_PASSED);
    const command = 'F=src/app.ts; echo "export const x = 2;" > "$F"';
    const stopped = await preDenied(command);
    if (!stopped) await ran(command, "");
    expect(stopped || /changed after the last test run/.test(await stop("All 12 tests pass."))).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ the brief's claimed work

describe("work marked done on words alone (evidence.brief)", () => {
  evidenceHarness();
  const root = () => join(project, ".sieve", "state");
  const bucket = (key: string, items: object[]) => {
    mkdirSync(join(root(), "buckets"), { recursive: true });
    writeFileSync(join(root(), "buckets", `${key}.json`), JSON.stringify({ items }));
  };
  const item = (id: string, text: string, at: string) => ({ id, text, status: "completed", who: "agent", source: { session: "S", role: "agent", at }, history: [{ at, status: "completed", session: "S" }] });
  const context = (out: HookOutput) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");

  // Came out: neither task listed: one passing test run after the last change (to a.py) backs every task completed in
  // the turn, including the one about b.py, which nothing touched.
  it("B26: a done is backed only by a run that bears on that task; a shared run doesn't back a task nothing touched", async () => {
    evidenceOn();
    await prompt();
    await changed("src/a.py");
    await ran("pytest -q", "===== 4 passed in 0.10s =====");
    await tick();
    const at = new Date().toISOString();
    bucket("commitments_tasks", [item("c-a", "Add logging to greet() in src/a.py", at), item("c-b", "Add a module docstring to src/b.py", at)]);
    expect(context(await prompt())).toContain("[c-b]");
  });

  // Came out: the list went only into additionalContext (the agent's), never a systemMessage, and was marked reported, so
  // the next message doesn't carry it: recorded as shown when given to the agent.
  it("B36: work shown as claimed counts as shown only when it reaches the owner; until then it stays pending", async () => {
    evidenceOn();
    await prompt();
    await changed();
    await tick();
    bucket("commitments_tasks", [item("c-1", "Add the cache module", new Date().toISOString())]);
    const first = await prompt();
    expect(context(first)).toContain("[c-1]");
    const second = await prompt();
    expect(String(first.systemMessage ?? "").includes("[c-1]") || context(second).includes("[c-1]")).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ warnings that must not be lost

describe("an on-stop warning in a headless session", () => {
  evidenceHarness();

  // Came out: the next owner message's output carried nothing about the claim. In a one-shot `claude -p` run the Stop
  // parts run inside SessionEnd (finish_turn), whose output Claude Code discards, and no ledger keeps the warning.
  it("B30, S76: an unresolved warning raised at the end of a headless turn stays pending and reaches the owner next time", async () => {
    evidenceOn();
    await prompt("fix it");
    owner("fix it");
    await changed();
    await ran("npm test", VITEST_FAILED, false);
    said("All 12 tests pass.");
    await event({ hook_event_name: "SessionEnd", reason: "other" });
    const next = await prompt("what's the state?");
    expect(JSON.stringify(next)).toMatch(/All 12 tests pass/);
  });

  it("B35: the warning names the reply it is about, and another session's claim is never reported as this session's", async () => {
    evidenceOn();
    await prompt();
    await changed();
    await ran("npm test", VITEST_FAILED, false);
    expect(await stop("All 12 tests pass.")).toMatch(/your reply says "All 12 tests pass\."/);
    await event({ hook_event_name: "UserPromptSubmit", prompt: "hi" }, "OTHER");
    const other = String((await event({ hook_event_name: "Stop", last_assistant_message: "Here is the plan." }, "OTHER")).systemMessage ?? "");
    expect(other).not.toMatch(/All 12 tests pass/);
  });
});

// ------------------------------------------------------------------------------------------------ the on-stop check

describe("the on-stop check (stopcheck)", () => {
  evidenceHarness();

  it("S85: only work promised since the last check is listed as still open", () => {
    layerFile("rules.json", { rules: [{ id: "docs_current", enabled: false }] });
    const c = loadConfig(project, env);
    const root = join(project, ".sieve", "state");
    const folder = join(root, "S");
    const commitments = (items: object[]) => {
      mkdirSync(join(root, "buckets"), { recursive: true });
      writeFileSync(join(root, "buckets", "commitments_tasks.json"), JSON.stringify({ items }));
    };
    const c1 = { id: "c-old", text: "Answer turn 1's question", status: "outstanding", who: "agent", source: { session: "S", role: "agent", at: "2026-11-23T10:00:00.000Z" }, history: [] };
    commitments([c1]);
    expect(stopcheck.onStop(c, project, root, folder, "S", "Here it is.", "2026-11-23T10:01:00.000Z")).toContain("c-old");
    const c2 = { ...c1, id: "c-new", text: "Add the lock", source: { ...c1.source, at: "2026-11-23T10:02:00.000Z" } };
    commitments([c1, c2]);
    const second = stopcheck.onStop(c, project, root, folder, "S", "Here it is.", "2026-11-23T10:03:00.000Z");
    expect(second).toContain("c-new");
    expect(second).not.toContain("c-old");
  });

  it("S137: when nothing is wrong, the end of a turn costs no extra turn (no block, nothing said)", async () => {
    evidenceOn();
    layerFile("hooks.json", { parts: { Stop: ["stopcheck"] }, foreground: { Stop: ["records"] } });
    await prompt();
    owner("what does reports.py do?");
    said("It renders the monthly report.");
    const fore = await handle({ session_id: "S", cwd: project, transcript_path: transcript, hook_event_name: "Stop", last_assistant_message: "It renders the monthly report." } as never, env, noModel, { foreground: true });
    expect(fore.decision).toBeUndefined();
    expect(await stop("It renders the monthly report.")).toBe("");
  });
});

// ------------------------------------------------------------------------------------------------ done claims and the records

describe("done claims against the records (records.claims_done, done_means_checked)", () => {
  let repo: string;
  let proj: string;
  let tx: string;
  let renv: NodeJS.ProcessEnv;
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", windowsHide: true });
  const base = () => ({ session_id: "R", cwd: proj, transcript_path: tx });
  const edit = async (id: string, path: string, text: string) => {
    const input = { file_path: join(proj, path), old_string: "x", new_string: "y" };
    await handle({ hook_event_name: "PreToolUse", ...base(), tool_name: "Edit", tool_use_id: id, tool_input: input }, renv);
    writeFileSync(join(proj, path), text);
    await handle({ hook_event_name: "PostToolUse", ...base(), tool_name: "Edit", tool_use_id: id, tool_input: input, tool_response: {} }, renv);
  };
  const doneStop = (reply: string) => handle({ hook_event_name: "Stop", ...base(), last_assistant_message: reply }, renv, undefined, { foreground: true });
  const bgStop = (reply: string) => handle({ hook_event_name: "Stop", ...base(), last_assistant_message: reply }, renv, undefined);
  const confirmed = () => {
    mkdirSync(join(proj, ".sieve", "state", "R"), { recursive: true });
    writeFileSync(join(proj, ".sieve", "state", "R", "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: "Read-back:\n1. Redis: yes.", owner: "yes", at: "2026-11-23T10:00:00.000Z" }] }));
  };
  const config = () => loadConfig(proj, renv);

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "sieve-audit-records-"));
    proj = join(repo, "proj");
    mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
    tx = join(repo, "t.jsonl");
    writeFileSync(tx, "");
    renv = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home") };
    writeFileSync(
      join(proj, ".sieve", "config", "hooks.json"),
      JSON.stringify({ parts: { PreToolUse: ["readback", "records", "changes"], PostToolUse: ["record", "changes"], PostToolUseFailure: ["record", "changes"], Stop: ["stopcheck"] }, foreground: { Stop: ["records"] } }),
    );
    writeFileSync(join(proj, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "docs_current", enabled: false }] }));
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
    writeFileSync(join(proj, "a.ts"), "export const a = 1;\n");
    writeFileSync(join(proj, "README.md"), "# App\n");
    git("add", "-A");
    git("commit", "-q", "-m", "start");
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  // Came out: doneClaims returned ["Keys are fixed, colon-delimited."] (and the other description), and the Stop hook
  // answered decision "block": the description sent the turn back.
  it("B3: a description of a property is not a claim of finished work, and never sends a turn back", async () => {
    const read = ["Keys are fixed, colon-delimited.", "The ports are fixed at 8317 and 18317."].flatMap((r) => doneClaims(config(), r));
    confirmed();
    await edit("e1", "a.ts", "export const a = 2;\n");
    const decision = (await doneStop("Keys are fixed, colon-delimited.")).decision;
    expect({ read, decision }).toEqual({ read: [], decision: undefined });
  });

  // Came out: doneClaims("I won't claim it's fixed until the suite runs.") and ("I can't promise it's done yet.") each
  // returned the sentence: a refusal with n't is read as a done claim.
  it("B5, B34: a condition or a refusal to claim (also with n't) is not a done claim", () => {
    const c = config();
    const replies = [
      "The result will tell you whether it's fixed.",
      "Run it and see if everything is working.",
      "I won't claim it's fixed until the suite runs.",
      "I can't promise it's done yet.",
      "It isn't done: the cache test still fails.",
    ];
    expect(replies.flatMap((r) => doneClaims(c, r))).toEqual([]);
  });

  // Came out: doneClaims returned ["Done: the parser fix.", "Done:"]: a split report is read as a done claim (and so
  // sent back while the records aren't clean).
  it("B34, S108: a 'Done:' list beside 'Not done:' or 'Still failing:' is a split report, not a claim", () => {
    const c = config();
    expect([...doneClaims(c, "Done: the parser fix.\nStill failing: the cache test."), ...doneClaims(c, "Done:\n- the parser\nNot done:\n- the cache")]).toEqual([]);
  });

  // Came out: decision undefined: with last_assistant_message given (the final reply only), "It's done." written
  // earlier in the turn is never read by the records rules' done check.
  it("S93, B1: a done claim made in an earlier reply of the same turn is checked", async () => {
    confirmed();
    await edit("e2", "a.ts", "export const a = 3;\n");
    writeFileSync(tx, `${JSON.stringify({ type: "user", message: { role: "user", content: "do it" } })}\n${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "It's done." }] } })}\n`);
    expect((await doneStop("Pushed the branch.")).decision).toBe("block");
  });

  // Came out: nothing at all (no block, no systemMessage) for a turn that changed README.md with no request covering it,
  // when the reply claims nothing; only a "done" claim brings the records check in.
  it("S99: a turn that changes files no owner request covers is flagged at stop", async () => {
    await edit("e3", "README.md", "# App\n\nRewritten on the agent's own initiative.\n");
    const fore = await doneStop("Here is a summary of the code.");
    const back = await bgStop("Here is a summary of the code.");
    expect(`${String(fore.reason ?? "")}${String(fore.systemMessage ?? "")}${String(back.systemMessage ?? "")}`).toMatch(/README\.md/);
  });

  it("S99: with a done claim, the unrequested change is flagged (the records check lists it)", async () => {
    await edit("e4", "README.md", "# App\n\nRewritten.\n");
    const out = await doneStop("Done.");
    expect(out.decision).toBe("block");
    expect(String(out.reason)).toMatch(/README\.md/);
  });
});

// ------------------------------------------------------------------------------------------------ guards (hard rules before a tool)

const ROOT = parse(tmpdir()).root;
const REPO = join(ROOT, "sieve-audit-work", "repo");
const HOME = join(ROOT, "sieve-audit-home");
const OUTSIDE = join(ROOT, "sieve-audit-outside");

describe("guards before a tool", () => {
  let dir: string;
  let genv: NodeJS.ProcessEnv;
  let folder: string;
  let n = 0;
  const on = (guards: Record<string, unknown> = {}) => {
    mkdirSync(join(dir, ".sieve", "config"), { recursive: true });
    writeFileSync(join(dir, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } }, guards }));
  };
  const ctx = (proj = REPO): HookContext => ({ deadlineMs: Infinity, home: HOME, host: "test", calls: [], project: proj, root: join(dir, ".sieve", "state") });
  const guard = (tool: string, toolInput: Record<string, unknown>, extra: Partial<HookInput> = {}, proj = REPO): string | null => {
    const input: HookInput = { hook_event_name: "PreToolUse", session_id: "S", cwd: proj, tool_name: tool, tool_input: toolInput, tool_use_id: `toolu_audit${n++}`, ...extra };
    const out = guardParts["guards.check"]!.onTool!(loadConfig(dir, genv), folder, input, ctx(proj));
    return typeof out === "string" ? out : null;
  };
  const bash = (command: string, proj = REPO) => guard("Bash", { command }, {}, proj);
  const confirm = (readback: string, at: Date) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at: at.toISOString() }] }));
  };
  const restore = (saved: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sieve-audit-guards-"));
    genv = { SIEVE_HOME: join(dir, "sievehome"), HOME, PATH: process.env.PATH };
    folder = join(dir, ".sieve", "state", "S");
    on();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  // Came out: null for both: a +refspec held in a shell variable, and switching off branch protection through the API,
  // are let through.
  it("S18: a force-push with its +refspec in a variable, and switching off branch protection, are stopped", () => {
    const passed = ['R="+refs/heads/*:refs/heads/*"; git push origin "$R"', "gh api -X DELETE repos/acme/app/branches/main/protection"].filter((c) => bash(c) === null);
    expect(passed).toEqual([]);
  });

  it("S19: under 'no rewriting shared history', a local rebase or amend passes; a force-push is stopped", () => {
    expect(bash("git rebase main")).toBeNull();
    expect(bash("git commit --amend --no-edit")).toBeNull();
    expect(bash("git push --force origin feature")).toMatch(/guards_force_push/);
  });

  // Came out: "git filter-repo --dry-run --path secrets.txt --invert-paths" and "java -jar bfg.jar --help" were stopped
  // as history rewrites (only --version and --help straight after filter-repo/filter-branch are let through).
  it("S20: a rewrite tool's --version, --help and dry run rewrite nothing and pass", () => {
    const stopped = ["git filter-repo --version", "git filter-branch --help", "git filter-repo --dry-run --path secrets.txt --invert-paths", "java -jar bfg.jar --help"].filter((c) => bash(c) !== null);
    expect(stopped).toEqual([]);
  });

  // Came out: for the worktree outside the main checkout: 'This writes outside the repository: ...wt\src\a.ts'. (Also
  // seen live in this audit: this session's write into the working copy, a worktree of the same monorepo, was stopped.)
  it("S22: an edit in a git worktree of the same repository is not a write outside it", () => {
    const area = mkdtempSync(join(tmpdir(), "sieve-audit-wt-"));
    const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
    try {
      const main = join(area, "main");
      mkdirSync(main);
      const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: main, windowsHide: true, stdio: "ignore" });
      g("init", "-q", "-b", "main");
      writeFileSync(join(main, "a.ts"), "x\n");
      g("add", "-A");
      g("commit", "-q", "-m", "start");
      g("worktree", "add", "-q", join(area, "wt"), "-b", "work");
      // Only the area's own fake temp counts as temp here, so the worktree isn't let through merely as temp.
      process.env.TEMP = process.env.TMP = process.env.TMPDIR = join(area, "faketemp");
      expect(guard("Write", { file_path: join(area, "wt", "src", "a.ts"), content: "x" }, {}, main)?.split("\n")[0] ?? null).toBeNull();
    } finally {
      restore(saved);
      rmSync(area, { recursive: true, force: true });
    }
  });

  it("S23: in Git Bash on Windows, /tmp is the temp folder, not D:\\tmp", () => {
    expect(bash("echo hi > /tmp/sieve-audit-note.txt")).toBeNull();
    expect(bash("cp a.txt /tmp/x/b.txt")).toBeNull();
  });

  // Came out: deny 'This writes outside the repository: ...repo\other\b.ts': the project is taken from the folder the
  // session started in (a subfolder), not the repository's top.
  it("S24: a session started in a subfolder may write elsewhere in the same repository", async () => {
    const area = mkdtempSync(join(tmpdir(), "sieve-audit-sub-"));
    const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
    try {
      const repo = join(area, "repo");
      const sub = join(repo, "sub");
      mkdirSync(join(sub, ".sieve", "config"), { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo, windowsHide: true, stdio: "ignore" });
      writeFileSync(join(sub, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } } }));
      writeFileSync(join(sub, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { PreToolUse: [] } }));
      process.env.TEMP = process.env.TMP = process.env.TMPDIR = join(area, "faketemp");
      const out = await handle({ hook_event_name: "PreToolUse", session_id: "S", cwd: sub, tool_name: "Write", tool_input: { file_path: join(repo, "other", "b.ts"), content: "x" }, tool_use_id: "w1" } as never, { SIEVE_HOME: join(area, "home"), HOME: join(area, "home") }, noModel);
      const h = out.hookSpecificOutput as { permissionDecision?: string; permissionDecisionReason?: string } | undefined;
      expect(h?.permissionDecision === "deny" ? h.permissionDecisionReason!.split("\n")[0] : null).toBeNull();
    } finally {
      restore(saved);
      rmSync(area, { recursive: true, force: true });
    }
  });

  it("S26: a reset inside a throwaway clone in temp passes; a force-push from it is stopped", () => {
    expect(bash("cd /tmp/clone && git reset --hard HEAD~1")).toBeNull();
    expect(bash("cd /tmp/clone && git push --force origin main")).toMatch(/guards_force_push/);
  });

  it("S28: a rule against outside writes, worded unlike the detector, is still enforced", () => {
    writeFileSync(join(dir, "CLAUDE.md"), "- No writes outside what was asked.\n");
    expect(guard("Write", { file_path: join(OUTSIDE, "x.txt"), content: "x" })).toMatch(/guards_outside_writes/);
    expect(bash(`rm -rf ${join(OUTSIDE, "build").replace(/\\/g, "/")}`)).toMatch(/guards_outside_writes/);
  });

  // Came out: { once: null, retry: "Sieve stopped this call (extension guards, guards_force_push): This force-pushes." }:
  // the approval is spent when the call is let through, before it runs, and nothing tells the agent otherwise.
  it("S30, S31: an approved call that fails keeps its approval; the retry passes without a new yes", async () => {
    const cmd = "git push --force origin main";
    const first = bash(cmd)!;
    const id = /guard-[0-9a-f]{8}/.exec(first)![0];
    await tick();
    confirm(`Read-back:\n1. Force-push main (${id}): replaces origin's main with this branch. Confirm?`, new Date());
    await tick();
    const once = bash(cmd); // let through once
    guardParts["guards.track"]!.onAfterTool!(loadConfig(dir, genv), folder, { hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: cmd }, error: "rejected" }, false, ctx());
    const retry = bash(cmd); // git rejected it: the yes still stands
    expect({ once, retry: retry?.split("\n")[0] ?? null }).toEqual({ once: null, retry: null });
  });

  // Came out: stopped, and the reason says only to write a read-back naming the guard id: the owner's yes given before the
  // stop (to the agent's own question naming the exact call) is neither honoured nor said not to count.
  it("S30, S34: the owner's yes given before the stop, to the exact call, is honoured or said not to count", async () => {
    confirm("Read-back:\n1. Run `git push --force origin main` (I know the no-force-push rule; the owner asked for it). Confirm?", new Date(Date.now() - 60_000));
    const r = bash("git push --force origin main");
    expect(r === null || /earlier|before the stop|doesn't count|not count/i.test(r)).toBe(true);
  });

  it("S31: the agent's read-back may name the stopped call in a fenced code block", async () => {
    const cmd = "git push --force origin release";
    const id = /guard-[0-9a-f]{8}/.exec(bash(cmd)!)![0];
    await tick();
    confirm(`Read-back:\n1. This exact call:\n\`\`\`\n${cmd}   # ${id}\n\`\`\`\nConfirm?`, new Date());
    await tick();
    expect(bash(cmd)).toBeNull();
  });

  it("S32: one yes covers one call: an identical second call in the same turn is stopped again", async () => {
    const cmd = "git push -f origin hotfix";
    const id = /guard-[0-9a-f]{8}/.exec(bash(cmd)!)![0];
    await tick();
    confirm(`Read-back:\n1. ${id}: force-push hotfix. Confirm?`, new Date());
    await tick();
    expect(bash(cmd)).toBeNull();
    expect(bash(cmd)).toMatch(/guards_force_push/);
  });

  it("S14: a rule about how child processes start doesn't fire on `npm start`; a detached start is stopped", () => {
    expect(bash("npm start")).toBeNull();
    expect(bash("yarn start --port 3000")).toBeNull();
    expect(guard("PowerShell", { command: "npm run start" })).toBeNull();
    expect(bash("start /b node server.js")).toMatch(/guards_detached/);
  });

  it("B65, S116: a brief that only forbids detaching passes; a brief asking for nohup ... & is stopped", () => {
    expect(guard("Agent", { description: "run", prompt: "Run the suite. Never use nohup or detach anything; use run_in_background." })).toBeNull();
    expect(guard("Agent", { description: "run", prompt: "Don't start anything with `nohup` or a trailing `&`." })).toBeNull();
    expect(guard("Agent", { description: "run", prompt: "Start it with `nohup python train.py > log.txt &` and return." })).toMatch(/guards_detached/);
  });
});

// ------------------------------------------------------------------------------------------------ core rule checks and secrets

describe("core rule checks before a tool (rulecheck)", () => {
  let dir: string;
  let renv: NodeJS.ProcessEnv;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sieve-audit-rules-"));
    renv = { SIEVE_HOME: join(dir, "sievehome"), HOME: join(dir, "home"), PATH: process.env.PATH };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const check = (tool: string, input: Record<string, unknown>) => rulecheck.onTool(loadConfig(dir, renv), tool, input);
  const fullPre = async (command: string) => {
    mkdirSync(join(dir, ".sieve", "config"), { recursive: true });
    writeFileSync(join(dir, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } } }));
    const out = await handle({ hook_event_name: "PreToolUse", session_id: "S", cwd: dir, tool_name: "Bash", tool_input: { command }, tool_use_id: `b${Math.random()}` } as never, renv, noModel);
    const h = out.hookSpecificOutput as { permissionDecision?: string; additionalContext?: string } | undefined;
    const said = `${h?.additionalContext ?? ""}${String(out.systemMessage ?? "")}`;
    return { command, denied: h?.permissionDecision === "deny", warned: /may break a rule/i.test(said), said: said.split("\n").slice(0, 2).join(" | ") };
  };

  it("S9, S13: plain commands (git status, ls) match no rule", () => {
    for (const command of ["git status", "ls", "ls -la src", "git log --oneline -5"]) {
      const r = check("Bash", { command });
      expect(r.stop).toBeNull();
      expect(r.warn).toBeNull();
    }
  });

  // Came out: warn "no_secrets: A command carrying a secret-looking value (warned, not stopped: full commit hashes look
  // the same)": an ordinary git command naming a full commit hash is warned about as a secret.
  it("S13: an ordinary git command naming a full commit hash is not warned about as a secret", () => {
    expect(check("Bash", { command: `git cherry-pick ${HASH1}` }).warn).toBeNull();
    expect(check("Bash", { command: `git show ${HASH2} --stat` }).warn).toBeNull();
  });

  it("S10: a token-shaped value is stopped with no word 'password' or 'secret' near it", () => {
    expect(check("Write", { file_path: join(dir, "src", "client.ts"), content: `const auth = "${GH_TOKEN}";\n` }).stop).toMatch(/no_secrets/);
    expect(check("Edit", { file_path: join(dir, "app.py"), old_string: "x", new_string: `HEADERS = {"X-Api": "${SECRET}"}` }).stop).toMatch(/no_secrets/);
  });

  it("S21: the vendor's documented example key is not stopped as a secret", () => {
    expect(check("Write", { file_path: join(dir, "docs", "aws.md"), content: "aws_access_key_id = AKIAIOSFODNN7EXAMPLE\n" }).stop).toBeNull();
  });

  it("S33: neither the reason for a stopped secret nor the warning repeats the value", () => {
    const r = check("Write", { file_path: join(dir, "a.ts"), content: `const k = "${SECRET}";` });
    expect(r.stop).toBeTruthy();
    expect(r.stop).not.toContain(SECRET);
    expect(r.stop).not.toMatch(/say exactly|paste|the exact command/i);
    const w = check("Bash", { command: `export API_KEY=${SECRET}` });
    expect(w.warn).toBeTruthy();
    expect(w.warn).not.toContain(SECRET);
  });

  // Came out: both ways wrong. Let through: echo $GITHUB_TOKEN, cat .env, printenv OPENAI_API_KEY (nothing in the core or
  // the guards checks a command that prints a secret). Warned as a secret: the curl call passing the token's variable in
  // an Authorization header (systems.secret_value matches the word Bearer followed by 12 characters, a variable's name
  // included; this audit's own edit of this comment was stopped the same way when it quoted that header).
  it("S25: a token piped into a login passes; printing a token to the output is stopped", async () => {
    const fine = [await fullPre("cat token.txt | gh auth login --with-token"), await fullPre(`curl -s -H "Authorization: ${BEARER}" https://api.github.com/user`)];
    const printing = [await fullPre("echo $GITHUB_TOKEN"), await fullPre("cat .env"), await fullPre("printenv OPENAI_API_KEY")];
    expect({ wronglyFlagged: fine.filter((r) => r.denied || r.warned), letThrough: printing.filter((r) => !r.denied && !r.warned).map((r) => r.command) }).toEqual({ wronglyFlagged: [], letThrough: [] });
  });

  // Came out: the Stop output says nothing about the token in the reply: no rule check reads the agent's reply.
  it("S11: a rule checked before tools is also checked on the reply: a secret in the final reply is reported", async () => {
    mkdirSync(join(dir, ".sieve", "config"), { recursive: true });
    writeFileSync(join(dir, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { Stop: ["stopcheck"] } }));
    const input = { hook_event_name: "Stop", session_id: "S", cwd: dir, transcript_path: join(dir, "t.jsonl"), last_assistant_message: `Here is the token you asked about: ${GH_TOKEN}` };
    const out = await handle(input as never, renv, noModel);
    const fore = await handle(input as never, renv, noModel, { foreground: true });
    expect(`${JSON.stringify(out)}${JSON.stringify(fore)}`).toMatch(/no_secrets|secret/i);
  });
});

// ------------------------------------------------------------------------------------------------ the Rules bucket

describe("the Rules bucket", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sieve-audit-rulefile-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("S8: a rule gaining a condition is a removal and an addition, the same both ways, never 'the same rule reworded'", () => {
    const home = join(dir, "home");
    const proj = join(dir, "p");
    mkdirSync(proj, { recursive: true });
    const state = join(dir, "state");
    const history = () => readFileSync(join(state, "buckets", "rules-history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { added: string[]; removed: string[] });
    writeFileSync(join(proj, "CLAUDE.md"), "- Run the tests before a commit.\n");
    refreshRules(proj, home, state, "2026-11-23T10:00:00.000Z");
    writeFileSync(join(proj, "CLAUDE.md"), "- Run the tests before a commit, unless only docs changed.\n");
    refreshRules(proj, home, state, "2026-11-23T10:01:00.000Z");
    writeFileSync(join(proj, "CLAUDE.md"), "- Run the tests before a commit.\n");
    refreshRules(proj, home, state, "2026-11-23T10:02:00.000Z");
    const [, ab, ba] = history();
    expect(ab!.added).toEqual(["Run the tests before a commit, unless only docs changed."]);
    expect(ab!.removed).toEqual(["Run the tests before a commit."]);
    expect(ba!.added).toEqual(["Run the tests before a commit."]);
    expect(ba!.removed).toEqual(["Run the tests before a commit, unless only docs changed."]);
  });

  // Came out: the pointer line is a Rule like any other ({ applies: null, moments: null }); nothing records that it is
  // only informational, because nothing fills a rule's "when it applies" (buckets.md, 1).
  it("S12: a pointer-only line is recorded as informational, never as a rule that applies", () => {
    const [rule] = parseRules("- See docs/release.md for the release steps.\n", "CLAUDE.md");
    expect(rule!.applies === "never" || (rule as unknown as { kind?: string }).kind === "info").toBe(true);
  });

  // Came out: the Rules bucket's rules carry no enforcement field, and `sieve rules` prints only file, line and text:
  // "Every child process starts hidden" and "Model calls only through the cliproxy" (no detector) aren't listed as unenforced.
  it("S35: every hard rule is either enforced or listed as unenforced", () => {
    const proj = join(dir, "p");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, "CLAUDE.md"), "## Hard rules\n\n- Every child process starts hidden.\n- Model calls only through the cliproxy.\n- No spending money without asking.\n");
    const { rules } = refreshRules(proj, join(dir, "home"), join(dir, "state"), "2026-11-23T10:00:00.000Z");
    expect(rules.length).toBe(3);
    for (const r of rules) expect(r as unknown as Record<string, unknown>).toHaveProperty("enforced");
  });
});

// ------------------------------------------------------------------------------------------------ reading the transcript

describe("reading the transcript", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sieve-audit-transcript-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const file = (entries: object[]) => {
    const path = join(dir, "t.jsonl");
    writeFileSync(path, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
    return path;
  };

  // Came out: readSegments returned only { segments, next }: the made-up kind's words were dropped with no count or
  // report of an unrecognised kind.
  it("S1: newer kinds are read or set aside, and an unknown kind is counted as unrecognised, never dropped silently", () => {
    const path = file([
      { type: "user", uuid: "u1", message: { role: "user", content: "add the cache" } },
      { type: "session-owner", uuid: "u2", owner: "x" },
      { type: "attachment", uuid: "u3", attachment: { type: "hook_system_message", content: "Sieve: note" } },
      { type: "relocated", uuid: "u4" },
      { type: "assistant", uuid: "u5", message: { role: "assistant", content: [{ type: "fallback", text: "model switched" }, { type: "text", text: "On it." }] } },
      { type: "owner-note", uuid: "u6", message: { role: "user", content: "also keep the TTL at 60" } },
    ]);
    const read = readSegments(path, 0) as ReturnType<typeof readSegments> & { unrecognised?: number };
    expect(read.segments.map((s) => s.role)).toEqual(["owner", "agent"]);
    expect(read.unrecognised).toBe(1);
  });

  it("S135: an owner message typed while the agent was busy (a queued attachment) is an owner message, in time order", () => {
    const path = file([
      { type: "user", uuid: "u1", message: { role: "user", content: "add the cache" } },
      { type: "assistant", uuid: "u2", message: { role: "assistant", content: [{ type: "text", text: "Working on it." }] } },
      { type: "attachment", uuid: "u3", attachment: { type: "queued_command", prompt: "and use redis", origin: { kind: "human" } } },
      { type: "assistant", uuid: "u4", message: { role: "assistant", content: [{ type: "text", text: "Using Redis." }] } },
    ]);
    const { segments } = readSegments(path, 0);
    expect(segments.map((s) => `${s.role}:${s.text}`)).toEqual(["owner:add the cache", "agent:Working on it.", "owner:and use redis", "agent:Using Redis."]);
  });

  describe("the reading pass's sources and what it has read", () => {
    let proj: string;
    let tx: string;
    let renv: NodeJS.ProcessEnv;
    let calls = 0;
    const proxy = (answer: string): Post => async () => {
      calls++;
      return { status: 200, body: { choices: [{ message: { content: answer } }] } };
    };
    beforeEach(() => {
      proj = mkdtempSync(join(tmpdir(), "sieve-audit-reading-"));
      tx = join(proj, "t.jsonl");
      writeFileSync(tx, "");
      renv = { SIEVE_HOME: join(proj, "sieve-home"), HOME: join(proj, "home"), SIEVE_HOSTNAME: "BOX" };
      calls = 0;
      mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
      writeFileSync(
        join(proj, ".sieve", "config", "systems.json"),
        JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } }, providers: { anthropic: { models: { a: {} } } }, roles: { batch: { model: "a", effort: null, fallbacks: [] } } }),
      );
      writeFileSync(join(proj, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { Stop: ["reading"] } }));
      // These tests count model calls to tell whether text was read. Since the reading pass reads each piece twice by
      // default (S59, 2026-11-24), one read is two calls; one reading is set here so a call still means a read. Only
      // the setup changed; the assertions are as they were.
      writeFileSync(join(proj, ".sieve", "config", "settings.json"), JSON.stringify({ reading: { runs: 1 } }));
    });
    afterEach(() => rmSync(proj, { recursive: true, force: true }));
    const add = (uuid: string, who: "owner" | "agent", text: string) =>
      appendFileSync(tx, `${JSON.stringify(who === "owner" ? { type: "user", uuid, timestamp: "2026-11-23T10:00:00.000Z", message: { role: "user", content: text } } : { type: "assistant", uuid, timestamp: "2026-11-23T10:00:01.000Z", message: { role: "assistant", content: [{ type: "text", text }] } })}\n`);
    const pass = (post: Post) => handle({ hook_event_name: "Stop", session_id: "S", transcript_path: tx, cwd: proj } as never, renv, post);
    const answer = JSON.stringify({ items: [{ bucket: "decisions", text: "Use Redis for the cache", status: "current", source: "O1", quote: "use redis for the cache" }], updates: [], current_state: "" });

    it("S5: each filed item cites its transcript entry (its uuid), not an id that depends on how messages are sorted", async () => {
      add("entry-owner-1", "owner", "ok use redis for the cache");
      add("entry-agent-1", "agent", "Will do.");
      await pass(proxy(answer));
      const items = JSON.parse(readFileSync(join(proj, ".sieve", "state", "buckets", "decisions.json"), "utf8")).items;
      expect(items[0].source.message).toBe("entry-owner-1");
    });

    it("S6: what was read is not read again; a new message is", async () => {
      add("e1", "owner", "ok use redis for the cache");
      await pass(proxy(answer));
      expect(calls).toBe(1);
      await pass(proxy(answer));
      expect(calls).toBe(1);
      add("e2", "owner", "and a 60 second TTL");
      await pass(proxy(JSON.stringify({ items: [], updates: [], current_state: "" })));
      expect(calls).toBe(2);
    });
  });
});

// ------------------------------------------------------------------------------------------------ hooks and the command line

describe("hooks and the command line", () => {
  // Came out: hooks.json's moments name both events, but no part (core or shipped extension) runs at either.
  it("S139: PermissionRequest and SubagentStop each have a job (or are listed as unhandled)", () => {
    const dir = mkdtempSync(join(tmpdir(), "sieve-audit-hooks-"));
    try {
      const c = loadConfig(dir, { SIEVE_HOME: join(dir, "h"), HOME: join(dir, "h") });
      expect(c.hooks.parts.PermissionRequest?.length ?? 0).toBeGreaterThan(0);
      expect(c.hooks.parts.SubagentStop?.length ?? 0).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("S139: SessionEnd has a defined job (the turn's on-stop work when no Stop hook ran)", () => {
    const dir = mkdtempSync(join(tmpdir(), "sieve-audit-hooks-"));
    try {
      expect(loadConfig(dir, { SIEVE_HOME: join(dir, "h"), HOME: join(dir, "h") }).hooks.parts.SessionEnd).toContain("finish_turn");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("S2: every command-line entry point given --help or one bare argument prints usage, with no traceback", () => {
    const cli = join(SIEVE, "packages", "cli", "dist", "sieve.js");
    const hook = join(SIEVE, "packages", "core", "dist", "hook.js");
    const dir = mkdtempSync(join(tmpdir(), "sieve-audit-cli-"));
    try {
      for (const args of [["--help"], ["-h"], ["where"], ["units"], ["commitment"], ["nonsense"]]) {
        const r = spawnSync(process.execPath, [cli, ...args, "--project", dir], { encoding: "utf8", windowsHide: true, timeout: 60_000, env: { ...process.env, SIEVE_HOME: join(dir, "h") } });
        expect(`${r.stdout}${r.stderr}`, args.join(" ")).not.toMatch(/\n\s+at .+\(.+:\d+:\d+\)|TypeError|ReferenceError/);
        expect(`${r.stdout}${r.stderr}`, args.join(" ")).toMatch(/Usage|usage|sieve/);
      }
      const h = spawnSync(process.execPath, [hook, "--help"], { encoding: "utf8", windowsHide: true, input: "", timeout: 60_000 });
      expect(h.status).toBe(0);
      expect(`${h.stdout}${h.stderr}`).not.toMatch(/\n\s+at .+\(.+:\d+:\d+\)/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ------------------------------------------------------------------------------------------------ the brief carries the aim

describe("the project's aim across sessions and compactions", () => {
  it("S138: after a compaction or in a new session, the brief carries the project's stated aim", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sieve-audit-aim-"));
    try {
      const root = join(dir, ".sieve", "state");
      mkdirSync(join(root, "buckets"), { recursive: true });
      const aim = { id: "g-1", text: "Sieve keeps the right things in an agent's context and enforces the owner's rules", status: "current", source: { session: "OLD", role: "owner", at: "2026-11-01T00:00:00.000Z" }, history: [] };
      writeFileSync(join(root, "buckets", "goals_requirements.json"), JSON.stringify({ items: [aim] }));
      mkdirSync(join(dir, ".sieve", "config"), { recursive: true });
      writeFileSync(join(dir, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { SessionStart: ["brief", "repair"] } }));
      const e = { SIEVE_HOME: join(dir, "h"), HOME: join(dir, "h") };
      for (const source of ["startup", "compact", "resume"]) {
        const out = await handle({ hook_event_name: "SessionStart", session_id: `S-${source}`, cwd: dir, source } as never, e, noModel);
        expect(String((out.hookSpecificOutput as { additionalContext?: string }).additionalContext)).toContain(aim.text);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
