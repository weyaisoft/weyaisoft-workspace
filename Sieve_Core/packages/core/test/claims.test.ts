// The claim reader and what rests on it (owner, 2026-11-23, the fix plan's items 1 and 3; docs/reference-faults.md
// groups 5 "Claims judged on wording, not runs" and 6 "Warnings that never reach the owner"). The fault tests in
// reference-faults/ hold each recorded case; these hold other wordings, other shapes and the live faults of
// 2026-11-23, so the fix is the mechanism, not the cases. Nothing here relies on the agent doing anything special: the
// hooks read the transcript and the tool calls themselves.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { patternClaims, readClaims, sentences } from "../src/claims.js";
import { loadConfig, type Config } from "../src/config.js";
import { folderOf, kindOf, outcomeOf, scopeOf, shellWrites } from "../src/extensions/evidence/index.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post, RoleResult } from "../src/models.js";
import { readSegments } from "../src/reading.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
const noModel: Post = async () => ({ status: 500, body: null });
const VITEST_FAILED = " ❯ packages/a.test.ts (3 tests | 1 failed)\n\n Test Files  1 failed | 4 passed (5)\n      Tests  1 failed | 11 passed (12)\n";
const VITEST_PASSED = " ✓ packages/a.test.ts (3 tests)\n\n Test Files  5 passed (5)\n      Tests  12 passed (12)\n";

function layer(name: string, value: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", name), JSON.stringify(value));
}
/** A cliproxy with a judge model, so the claim reader asks it. */
const judgeRole = () =>
  layer("systems.json", {
    machines: { box: { hostname: "BOX" } },
    proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
    providers: { anthropic: { models: { j: {} } } },
    roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
  });
const config = (): Config => loadConfig(project, env);
const claimed = (reply: string) => patternClaims(config(), reply).map((c) => `${c.kinds.join("+")}: ${c.sentence}`);

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-claims-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the claim reader's patterns (the last fallback)", () => {
  // Found live, 2026-11-23: the core done check sent the agent's reply back five times for text that claimed nothing.
  it("reads none of the live false claims as a claim", () => {
    for (const reply of [
      "| S64 | Done work can't reopen | a task marked completed is never shown to the reader |",
      "A wrong id or link is fixed by a recorded correction, never by editing the record.",
      "Approving this will: record the decision that the hold is lifted once the work is merged.",
      "Nothing is fixed.",
    ])
      expect(claimed(reply), reply).toEqual([]);
  });

  it("tells descriptions, refusals, plans, quotes and partial counts in other words from claims", () => {
    for (const reply of [
      "The timeout is fixed at 30 seconds.",
      "Ports are fixed, one per machine.",
      "I'm not claiming it works yet.",
      "I wouldn't say the build is clean until CI runs.",
      "Next: merge it once it's done.",
      "Proposal: the cache is fixed by a restart.",
      "The reviewer wrote ‘all tests pass’ on the PR.",
      "> Everything is green now.",
      "Two of the five tests pass.",
      "3 passed, 2 failed.",
      "Is the merge done?",
      "Once it's merged I'll tell you.",
      "Read-back:\n1. The parser is fixed by the new tokenizer.\n2. All tests pass before merge.",
    ])
      expect(claimed(reply), reply).toEqual([]);
  });

  it("finds plain claims in other words", () => {
    expect(claimed("Shipped.")).toEqual(["done: Shipped."]);
    expect(claimed("The migration is complete.")).toEqual(["done: The migration is complete."]);
    expect(claimed("We've resolved the race.")).toEqual(["done: We've resolved the race."]);
    expect(claimed("CI is green.")).toEqual(["tests: CI is green."]);
    expect(claimed("Everything compiles without errors.")).toEqual(["build: Everything compiles without errors."]);
    expect(claimed("Fixed: all 40 tests pass.")).toEqual(["tests+done: Fixed: all 40 tests pass."]);
  });

  it("reads a split report in markdown as a split report, and still reads a whole claim beside it", () => {
    expect(claimed("**Done:** the parser.\n**Still failing:** the cache test.")).toEqual([]);
    expect(claimed("- Done: the parser\n- Not done: the cache\nThe whole feature is done.")).toEqual(["done: The whole feature is done."]);
  });

  it("marks blockquotes, read-back lines and questions as never claims, and masks quoted words", () => {
    const list = sentences(config(), "> All tests pass.\nRead-back:\n1. It's done.\n\nIs it merged?\nThe log said 'all done'.");
    expect(list.map((s) => s.skip ?? "")).toEqual(["blockquote", "readback", "readback", "question", ""]);
    expect(list.at(-1)!.plain).toBe("The log said ….");
  });

  // #557: a read-back's items are often apart by blank lines; item 2's "Approving this will:" and its descriptions of
  // proposed work were read as claims that work was done, and sent the turn back after the read-back.
  it("keeps a read-back's later items, apart by blank lines, as read-back lines, up to the first line that isn't part of it", () => {
    const reply = [
      "Read-back:",
      "1. Merge #535.",
      "   Approving this will: merge the visual build; replaces nothing on record.",
      "",
      "2. The tests pass and it's merged.",
      "   Approving this will: publish 0.3.0.",
      "",
      "- 3. Delete the old branches.",
      "",
      "Confirm 1 to 3?",
      "",
      "The build is done.",
    ].join("\n");
    expect(claimed(reply)).toEqual(["done: The build is done."]);
  });
});

describe("the claim reader with the judge", () => {
  const asked: string[] = [];
  const judge =
    (answer: string | number): Post =>
    async (_url, _headers, body) => {
      asked.push((body as { messages: { content: string }[] }).messages[1]!.content);
      return typeof answer === "number" ? { status: answer, body: null } : { status: 200, body: { choices: [{ message: { content: answer } }] } };
    };
  beforeEach(() => {
    asked.length = 0;
    judgeRole();
  });
  const options = (post: Post) => ({ deadlineMs: 10_000, home: env.HOME!, host: "BOX", post });

  it("takes the judge's reading over the patterns', in both directions", async () => {
    // "The export now finishes well within the limit." is a claim the patterns miss; "It's done." one they'd catch.
    const reply = "The export now finishes well within the limit.\nIt's done.";
    const [reading] = await readClaims(config(), null, [reply], options(judge("1: done")));
    expect(reading).toEqual({ claims: [{ sentence: "The export now finishes well within the limit.", kinds: ["done"] }], by: "model" });
  });

  it("sends the judge only sentences that may be claims: never a blockquote, a read-back line or a question", async () => {
    await readClaims(config(), null, ["> All tests pass.\nRead-back:\n1. Merge it.\n\nIs it done?\nI fixed the bug."], options(judge("1: done")));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/Its sentences:\n1\. I fixed the bug\.$/);
  });

  it("falls back to the patterns when the model fails, and the switch is announced", async () => {
    const calls: RoleResult[] = [];
    const [reading] = await readClaims(config(), null, ["I fixed the bug."], options(judge(500)), calls);
    expect(reading!.by).toBe("patterns");
    expect(reading!.claims.map((c) => c.sentence)).toEqual(["I fixed the bug."]);
    expect(calls[0]!.announcements.join(" ")).toMatch(/Sieve \(judge\).*patterns/);
  });

  it("reads each piece once per turn: the end-of-turn checks share one call", async () => {
    const folder = join(project, ".sieve", "state", "S");
    mkdirSync(folder, { recursive: true });
    await readClaims(config(), folder, ["I fixed the bug."], options(judge("1: done")));
    await readClaims(config(), folder, ["I fixed the bug."], options(judge("none")));
    expect(asked).toHaveLength(1);
  });

  it("uses the patterns, and says why, when a layer switches the judge off or no model is set up", async () => {
    layer("settings.json", { claims: { judge: false } });
    const [off] = await readClaims(config(), null, ["I fixed the bug."], options(judge("none")));
    expect(off).toMatchObject({ by: "patterns", note: expect.stringMatching(/switched off/) });
    rmSync(join(project, ".sieve", "config", "systems.json"));
    layer("settings.json", {});
    const [none] = await readClaims(config(), null, ["I fixed the bug."], options(judge("none")));
    expect(none).toMatchObject({ by: "patterns", note: expect.stringMatching(/no model is chosen/) });
    expect(asked).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ the done check

describe("the done check (done_means_checked) on other shapes", () => {
  let repo: string;
  let proj: string;
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", windowsHide: true });
  const base = () => ({ session_id: "R", cwd: proj, transcript_path: transcript });
  const edit = async (id: string, path: string, text: string, extra: object = {}) => {
    const input = { file_path: join(proj, path), old_string: "x", new_string: "y" };
    await handle({ hook_event_name: "PreToolUse", ...base(), ...extra, tool_name: "Edit", tool_use_id: id, tool_input: input }, env);
    writeFileSync(join(proj, path), text);
    await handle({ hook_event_name: "PostToolUse", ...base(), ...extra, tool_name: "Edit", tool_use_id: id, tool_input: input, tool_response: {} }, env);
  };
  const stop = (reply: string) => handle({ hook_event_name: "Stop", ...base(), last_assistant_message: reply }, env, undefined, { foreground: true });
  const state = (name: string, value: object) => {
    mkdirSync(join(proj, ".sieve", "state", "R"), { recursive: true });
    writeFileSync(join(proj, ".sieve", "state", "R", name), JSON.stringify(value));
  };
  const confirmed = () => state("readback.json", { pending: null, confirmed: [{ readback: "Read-back:\n1. Redis: yes.", owner: "yes", at: "2026-11-23T10:00:00.000Z" }] });

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "sieve-claims-records-"));
    proj = join(repo, "proj");
    mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
    writeFileSync(
      join(proj, ".sieve", "config", "hooks.json"),
      JSON.stringify({ parts: { PreToolUse: ["readback", "records", "changes"], PostToolUse: ["record", "changes"], Stop: [] }, foreground: { Stop: ["records"] } }),
    );
    writeFileSync(join(proj, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "docs_current", enabled: false }] }));
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
    writeFileSync(join(proj, "a.ts"), "export const a = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "start");
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("never sends back text that claims nothing, however unclean the records", async () => {
    confirmed();
    await edit("e1", "a.ts", "export const a = 2;\n");
    for (const reply of [
      "| S64 | Done work can't reopen | a task marked completed is never shown to the reader |",
      "A wrong id or link is fixed by a recorded correction, never by editing the record.",
      "Nothing is fixed.",
      "The timeout is fixed at 30 seconds.",
    ])
      expect((await stop(reply)).decision, reply).toBeUndefined();
  });

  // Found live, 2026-11-23: the hold blocked the commit while the done check sent every reply back until it was made.
  it("reports instead of sending back while the hold forbids the commit it would ask for", async () => {
    confirmed();
    await edit("e2", "a.ts", "export const a = 3;\n");
    state("readback.json", { pending: { owner: "and also add the setting", at: new Date().toISOString() }, confirmed: [{ readback: "Read-back:\n1. Redis: yes.", owner: "yes", at: "2026-11-23T10:00:00.000Z" }] });
    const out = await stop("Redis is merged.");
    expect(out.decision).toBeUndefined();
    expect(String(out.systemMessage)).toMatch(/Not sent back: a read-back waits for the owner's yes/);
  });

  // Found live, 2026-11-23: the send-backs buried the read-back, and the owner had to ask twice to see it.
  it("never sends back a reply that is a read-back for the owner", async () => {
    confirmed();
    await edit("e3", "a.ts", "export const a = 4;\n");
    const out = await stop("Redis is done.\n\n**Read-back:**\n1. Add the setting.\nConfirm?");
    expect(out.decision).toBeUndefined();
    expect(String(out.systemMessage)).toMatch(/Not sent back: the reply is a read-back/);
  });

  // Found live, 2026-11-23: files a sub-agent was still writing in its own worktree were counted as this session's.
  it("counts only the agent's own work, not a sub-agent's", async () => {
    confirmed();
    await edit("e4", "a.ts", "export const a = 5;\n", { agent_id: "sub1", agent_type: "general-purpose" });
    expect((await stop("Two of the three fixes are now merged.")).decision).toBeUndefined();
  });

  it("reads every text of the turn, not only the last", async () => {
    confirmed();
    await edit("e5", "a.ts", "export const a = 6;\n");
    writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: "go" } })}\n${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Shipped." }] } })}\n`);
    expect((await stop("Looking at the next one.")).decision).toBe("block");
  });

  it("says an unrequested change once, not at every end of turn", async () => {
    await edit("e6", "a.ts", "export const a = 7;\n");
    expect(String((await stop("Here is the summary.")).systemMessage)).toMatch(/a\.ts.*nothing the owner asked for covers it/);
    expect((await stop("Anything else?")).systemMessage).toBeUndefined();
  });
});

// ------------------------------------------------------------------------------------------------ runs

describe("what a run is, covers, and where it ran", () => {
  const ev = () => {
    layer("settings.json", { extensions: { evidence: { enabled: true } } });
    return config();
  };

  it("reads a narrowed run in other runners as part of the suite, and their whole runs as whole", () => {
    const c = ev();
    expect(scopeOf(c, "pytest tests/test_a.py::test_x -q")).toEqual({ scope: "part", targets: ["tests/test_a.py::test_x"] });
    expect(scopeOf(c, "npx jest -t 'adds numbers'")).toMatchObject({ scope: "part" });
    expect(scopeOf(c, "npm test -- packages/core/test/claims.test.ts")).toMatchObject({ scope: "part" });
    expect(scopeOf(c, "go test ./...")).toEqual({ scope: "whole", targets: [] });
    expect(scopeOf(c, "python -m unittest discover -s tests")).toEqual({ scope: "whole", targets: [] });
    expect(scopeOf(c, "npx vitest run --reporter dot")).toEqual({ scope: "whole", targets: [] });
  });

  it("follows cd, pushd and Set-Location to the folder a run ran in", () => {
    const here = join(project, "a");
    expect(folderOf("cd ../b && npm test", here, 1)).toBe(join(project, "b"));
    expect(folderOf('Set-Location "C:/w/x"; npx vitest run', here, 1).replace(/\\/g, "/")).toMatch(/C:\/w\/x$|\/C:\/w\/x$/);
    expect(folderOf("pushd pkg && pytest", here, 1)).toBe(join(here, "pkg"));
    expect(folderOf("npm test", here, 0)).toBe(here);
  });

  // Found by the audit of 2026-11-24: `cd /d/Projects/...` (Git Bash's spelling of D:\Projects) was recorded as
  // D:\d\Projects\..., a folder that doesn't exist, for 36 of the day's test runs, which were then ignored.
  it("reads Git Bash's drive paths (/d/...) on Windows as the drive's folder", () => {
    const win = folderOf("cd /d/Projects/x && npm test", "C:\\w", 1, "win32");
    expect(win.replace(/\\/g, "/")).toMatch(/^D:\/Projects\/x$/i);
    expect(folderOf("cd /c/Users/me/repo; npx vitest run", "D:\\w", 1, "win32").replace(/\\/g, "/")).toMatch(/^C:\/Users\/me\/repo$/i);
    // Not on other systems, and not a longer first name.
    expect(folderOf("cd /data/x && npm test", "/home/me", 1, "linux")).toBe("/data/x");
    expect(folderOf("cd /d/x && npm test", "/home/me", 1, "linux")).toBe("/d/x");
  });

  it("finds a test run inside a loop or a condition", () => {
    const c = ev();
    expect(kindOf(c, "for i in 1 2 3; do npx vitest run packages/core/test/evidence.test.ts; done")).toBe("test");
    expect(kindOf(c, "if true; then npm test; fi")).toBe("test");
    expect(kindOf(c, "while true; do\n  npm test\ndone")).toBe("test");
    expect(kindOf(c, "echo do npm test")).toBeNull();
    expect(kindOf(c, "for f in a b; do npm run build; done")).toBe("build");
  });

  it("reads a missing runner on Windows as never run, and a chained command's traceback after a pass as not the tests'", () => {
    const c = ev();
    expect(outcomeOf(c, "pytest -q", "'pytest' is not recognized as an internal or external command,\noperable program or batch file.", false).outcome).toBe("not_run");
    expect(outcomeOf(c, "pytest -q; python stop.py", "8 passed in 0.1s\nTraceback (most recent call last):\nValueError: x", false).outcome).toBe("passed");
    // A failing summary still wins, whatever follows.
    expect(outcomeOf(c, "pytest -q && python stop.py", "1 failed, 7 passed in 0.1s\nnpm ERR! code 1", false).outcome).toBe("failed");
    // The runner's own npm error with nothing after the runner is the tests' failure.
    expect(outcomeOf(c, "npm test", "npm ERR! Test failed.", false).outcome).toBe("failed");
  });

  // Found by the audit of 2026-11-24 (05:02:56): `npm run build >/dev/null 2>&1; echo build $?` printed `build 0`, yet
  // the build was "couldn't be read": the `;` hides the runner's exit status from the hook, but the echo prints it.
  it("reads the runner's exit status from an echo of $? right after it", () => {
    const c = ev();
    expect(outcomeOf(c, "npm run build >/dev/null 2>&1; echo build $?", "build 0", true)).toMatchObject({ outcome: "passed", line: "build 0" });
    expect(outcomeOf(c, "cd pkg && npm run build > /dev/null 2>&1; echo \"build exit $?\"", "build exit 2", true).outcome).toBe("failed");
    expect(outcomeOf(c, "npx vitest run --reporter dot >/dev/null 2>&1\necho tests:$?", "tests:0", true).outcome).toBe("passed");
    // Not when another command ran between them: its $? isn't the runner's.
    expect(outcomeOf(c, "npm run build >/dev/null 2>&1; ls dist; echo build $?", "index.js\nbuild 0", true).outcome).toBe("unknown");
    // Not when the printed line isn't there.
    expect(outcomeOf(c, "npm run build >/dev/null 2>&1; echo build $?", "", true).outcome).toBe("unknown");
  });

  it("reads Sieve's own checks' summary lines", () => {
    const c = ev();
    expect(outcomeOf(c, "node packages/cli/dist/sieve.js check 2>&1 | tail -3", "sieve check: every file is valid (layers: core, repo).", true).outcome).toBe("passed");
    expect(outcomeOf(c, "node packages/cli/dist/sieve.js check --records --pr 12 | tail -2", "Records of pull request 12: clean. 3 committed changes, 3 with a reason", true).outcome).toBe("passed");
  });

  it("knows a project's checks, and that a runner asked for help runs nothing", () => {
    const c = ev();
    expect(kindOf(c, "npm run validate")).toBe("check");
    expect(kindOf(c, "gh run watch 99 --exit-status")).toBe("check");
    expect(kindOf(c, "npx vitest --help")).toBeNull();
    expect(kindOf(c, "cd x && pytest --version")).toBeNull();
  });

  it("finds the files a shell command writes, and where in the command", () => {
    const c = ev();
    expect(shellWrites(c, "mv build/a.js src/a.js && npm test")).toEqual([{ index: 0, file: "src/a.js" }]);
    expect(shellWrites(c, "npm test | tee out.txt")).toEqual([{ index: 1, file: "out.txt" }]);
    expect(shellWrites(c, 'echo "a > b" && git status')).toEqual([]);
    expect(shellWrites(c, "npm test 2>&1 >/dev/null")).toEqual([]);
    // A path held in a variable the command set is that path (found on this repo's transcripts: S="<scratch>"; ... > "$S/x").
    expect(shellWrites(c, 'F=src/app.ts; echo x > "$F"')).toEqual([{ index: 1, file: "src/app.ts" }]);
    expect(shellWrites(c, 'S="C:/tmp/s"; node a.js > "$S/out.txt"')).toEqual([{ index: 1, file: "C:/tmp/s/out.txt" }]);
    expect(shellWrites(c, 'echo x > "$UNSET/a.ts"')).toEqual([{ index: 0, file: "" }]);
    // A commit message in a heredoc is not commands (found on this repo's transcripts: "a -> b" in it read as a write).
    expect(shellWrites(c, "git commit -q -F - <<'EOF'\nSieve_Core: a -> b > c\nEOF")).toEqual([]);
  });
});

describe("claims against runs (evidence.claims) in other shapes", () => {
  const event = (input: Record<string, unknown>) => handle({ session_id: "S", cwd: project, transcript_path: transcript, ...input } as never, env, noModel);
  const ran = (command: string, output: string, ok = true, cwd = project) =>
    event(
      ok
        ? { hook_event_name: "PostToolUse", cwd, tool_name: "Bash", tool_input: { command }, tool_response: { stdout: output, stderr: "" } }
        : { hook_event_name: "PostToolUseFailure", cwd, tool_name: "Bash", tool_input: { command }, error: `Exit code 1\n${output}` },
    );
  const changed = (file = "src/a.ts") => event({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: join(project, file), content: "x" }, tool_response: {} });
  const stop = async (reply: string) => String((await event({ hook_event_name: "Stop", last_assistant_message: reply })).systemMessage ?? "");
  beforeEach(async () => {
    layer("settings.json", { extensions: { evidence: { enabled: true } } });
    await event({ hook_event_name: "UserPromptSubmit", prompt: "go" });
  });

  it("doesn't let a passing single test settle a failing whole suite, in another runner", async () => {
    await changed("app.py");
    await ran("pytest -q", "===== 2 failed, 6 passed in 0.2s =====", false);
    await ran("pytest tests/test_a.py::test_x", "===== 1 passed in 0.05s =====");
    expect(await stop("CI is green.")).toMatch(/the whole suite last failed/);
  });

  it("judges a claim by the runs in the folder of the work: a failure in another checkout doesn't count", async () => {
    await changed("src/a.ts");
    await ran("npm test", VITEST_PASSED);
    await ran("npm test", VITEST_FAILED, false, join(project, "..", "elsewhere"));
    expect(await stop("All tests pass.")).not.toMatch(/Sieve \(evidence\)/);
  });

  it("counts a write before the run as before it, and a write after it as a change after it", async () => {
    await ran("cp patched/a.ts src/a.ts && npm test", VITEST_PASSED);
    expect(await stop("All 12 tests pass.")).not.toMatch(/Sieve \(evidence\)/);
    await event({ hook_event_name: "UserPromptSubmit", prompt: "go" });
    await ran("npm test; mv tmp/a.ts src/a.ts", VITEST_PASSED);
    expect(await stop("All 12 tests pass.")).toMatch(/changed after the last test run/);
  });

  it("orders a claim by where it was written among the tool calls, matched by the call's id", async () => {
    const line = (entry: object) => appendFileSync(transcript, `${JSON.stringify(entry)}\n`);
    line({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: "go" } });
    line({ type: "assistant", timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "npx vitest run" } }] } });
    await event({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "npx vitest run" }, tool_response: { stdout: VITEST_PASSED, stderr: "" } });
    line({ type: "assistant", timestamp: new Date(Date.now() + 60_000).toISOString(), message: { role: "assistant", content: [{ type: "text", text: "Everything is green now." }] } });
    line({ type: "assistant", timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "npx vitest run" } }] } });
    await event({ hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_use_id: "t2", tool_input: { command: "npx vitest run" }, error: `Exit code 1\n${VITEST_FAILED}` });
    expect(await stop("Looking into it.")).not.toMatch(/Sieve \(evidence\)/);
  });

  it("says a run never started when the runner was missing", async () => {
    await ran("pytest -q", "bash: pytest: command not found", false);
    expect(await stop("The tests pass.")).toMatch(/never started/);
  });
});

// ------------------------------------------------------------------------------------------------ the reading pass

describe("tool results reach the reading pass", () => {
  const raw = (...entries: object[]) => appendFileSync(transcript, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
  const at = () => new Date().toISOString();

  it("summarises each result by the call and its result lines, names what a file tool touched, and marks a failure", () => {
    raw(
      { type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "tool_use", id: "p1", name: "PowerShell", input: { command: "npm test 2>&1 | Select-Object -Last 4" } }] } },
      { type: "user", timestamp: at(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "p1", content: [{ type: "text", text: "noise line\n Test Files  1 failed | 4 passed (5)\n      Tests  1 failed | 11 passed (12)" }] }] } },
      { type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "tool_use", id: "r1", name: "Read", input: { file_path: "/p/src/a.ts" } }] } },
      { type: "user", timestamp: at(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "r1", content: "1\texport const a = 1; // 3 passed in a comment" }] } },
      { type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "tool_use", id: "g1", name: "Bash", input: { command: "git push" } }] } },
      { type: "user", timestamp: at(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "g1", is_error: true, content: "error: failed to push some refs" }] } },
    );
    const tools = readSegments(transcript, 0).segments.filter((s) => s.role === "tool");
    expect(tools.map((s) => s.key)).toEqual(["T1", "T2", "T3"]);
    expect(tools[0]!.text).toBe("PowerShell npm test 2>&1 | Select-Object -Last 4: ran; its output says: Test Files  1 failed | 4 passed (5) | Tests  1 failed | 11 passed (12)");
    expect(tools[1]!.text).toBe("Read /p/src/a.ts: ran");
    expect(tools[2]!.text).toMatch(/^Bash git push: failed or was stopped/);
  });

  it("files a fact the agent states as established only when something run or read in its turn shows it", async () => {
    layer("systems.json", {
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {} } } },
      roles: { batch: { model: "a", effort: null, fallbacks: [] } },
    });
    raw(
      { type: "user", timestamp: at(), message: { role: "user", content: "Which Node does the build use?" } },
      { type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "tool_use", id: "n1", name: "Bash", input: { command: "node --version" } }] } },
      { type: "user", timestamp: at(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "n1", content: "v22.3.0" }] } },
      { type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "text", text: "The build uses Node 22." }] } },
      { type: "user", timestamp: at(), message: { role: "user", content: "And the database?" } },
      { type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "text", text: "The database is PostgreSQL 16." }] } },
    );
    const answer = JSON.stringify({
      items: [
        { bucket: "knowledge_facts", text: "The build uses Node 22", status: "established", source: "A1", quote: "The build uses Node 22" },
        { bucket: "knowledge_facts", text: "The database is PostgreSQL 16", status: "established", source: "A2", quote: "The database is PostgreSQL 16" },
        { bucket: "knowledge_facts", text: "Node is v22.3.0", status: "established", source: "T1", quote: "ran" },
      ],
      updates: [],
      current_state: "",
    });
    const post: Post = async () => ({ status: 200, body: { choices: [{ message: { content: answer } }] } });
    await handle({ hook_event_name: "Stop", session_id: "S", cwd: project, transcript_path: transcript } as never, env, post);
    const facts = JSON.parse(readFileSync(join(project, ".sieve", "state", "buckets", "knowledge_facts.json"), "utf8")).items as { text: string; status: string }[];
    expect(facts.map((f) => [f.text, f.status])).toEqual([
      ["The build uses Node 22", "established"],
      ["The database is PostgreSQL 16", "assumption"],
    ]);
  });
});

// ------------------------------------------------------------------------------------------------ reaching the owner

describe("warnings reach the owner", () => {
  const event = (input: Record<string, unknown>, session = "S"): Promise<HookOutput> =>
    handle({ session_id: session, cwd: project, transcript_path: transcript, ...input } as never, env, noModel);

  it("shows a warning kept from a headless session's end at the next session's start, once, to the owner and the agent", async () => {
    layer("settings.json", { extensions: { evidence: { enabled: true } } });
    await event({ hook_event_name: "UserPromptSubmit", prompt: "fix it" });
    await event({ hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: "npm test" }, error: `Exit code 1\n${VITEST_FAILED}` });
    appendFileSync(transcript, `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text: "Everything is green now." }] } })}\n`);
    await event({ hook_event_name: "SessionEnd", reason: "other" });
    const next = await event({ hook_event_name: "SessionStart", source: "startup" }, "NEXT");
    expect(String(next.systemMessage)).toMatch(/\(session S, [^)]*\)[\s\S]*Everything is green now/);
    expect(JSON.stringify(next.hookSpecificOutput)).toMatch(/Tell the owner/);
    expect(JSON.stringify(await event({ hook_event_name: "UserPromptSubmit", prompt: "hi" }, "NEXT"))).not.toMatch(/Everything is green now/);
  });

  it("says the current state is the reading pass's summary, not a checked result, whatever it says", async () => {
    mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "buckets", "current_state.json"), JSON.stringify({ items: [{ id: "s-current", text: "The release went out; all green.", status: "", source: { session: "S0", role: "reading", at: "t" }, history: [] }] }));
    const brief = String(((await event({ hook_event_name: "SessionStart", source: "startup" })).hookSpecificOutput as { additionalContext?: string }).additionalContext);
    expect(brief).toMatch(/Where things stand: The release went out; all green\. \(the reading pass's summary of what was said, not checked/);
  });
});
