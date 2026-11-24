// The known-faults gate (owner, 2026-11-23, the fix plan's read-back item 4): "`sieve check` reports how many fault
// tests are still marked as known failures. Sieve also refuses a reply saying Sieve works, or that all its faults are
// fixed, while any remain." It works in any repo: a repo names the tests whose known-failure marks count
// (settings known_faults.paths); with none named, nothing happens. Nothing here relies on the agent doing anything
// special: the Stop hook reads the reply and counts the marks itself.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig } from "../src/check.js";
import { loadConfig } from "../src/config.js";
import { knownFaults, marksIn } from "../src/faults.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";

let repo: string;
let proj: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", windowsHide: true });
const layer = (name: string, value: object) => writeFileSync(join(proj, ".sieve", "config", name), JSON.stringify(value));
const file = (path: string, text: string) => {
  mkdirSync(join(proj, path, ".."), { recursive: true });
  writeFileSync(join(proj, path), text);
};
const base = () => ({ session_id: "R", cwd: proj, transcript_path: transcript });
const stop = (reply: string, active = false, post?: Post) =>
  handle({ hook_event_name: "Stop", ...base(), last_assistant_message: reply, stop_hook_active: active }, env, post, { foreground: true });
const said = (out: HookOutput) => `${String(out.reason ?? "")}${String(out.systemMessage ?? "")}`;
/** A cliproxy with a judge model, so the claim reader asks it. */
const judgeRole = () =>
  layer("systems.json", {
    machines: { box: { hostname: "BOX" } },
    proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
    providers: { anthropic: { models: { j: {} } } },
    roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
  });
const judge =
  (answer: string | number): Post =>
  async () =>
    typeof answer === "number" ? { status: answer, body: null } : { status: 200, body: { choices: [{ message: { content: answer } }] } };

const MARKED = [
  'import { describe, expect, it } from "vitest";',
  "// it.fails(\"S1: a commented-out mark isn't a mark\", () => {});",
  'describe("faults", () => {',
  '  it("S2: a fixed fault is a plain test", () => expect(1).toBe(1));',
  '  it.fails("S9: the reader forgets the goal", () => expect(1).toBe(2));',
  "});",
  "",
].join("\n");

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sieve-known-faults-"));
  proj = join(repo, "proj");
  mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
  layer("hooks.json", { parts: { PreToolUse: ["readback", "records", "changes"], PostToolUse: ["record", "changes"], Stop: [] }, foreground: { Stop: ["records"] } });
  layer("rules.json", { rules: [{ id: "docs_current", enabled: false }] });
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  file("test/faults/memory.test.ts", MARKED);
  git("add", "-A");
  git("commit", "-q", "-m", "start");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("the count of known-failure marks", () => {
  it("counts it.fails, test.fails and a local alias at the start of a line, and names each by its title's ids", () => {
    const text = [
      "const fails = process.env.AUDIT_RAW ? it : it.fails;",
      'it.fails("B12: one", () => {});',
      "test.fails('S30, S31: two', () => {});",
      "  fails(",
      '    "L44: three, its title on the next line",',
      "    async () => {},",
      "  );",
      'it("S5: plain", () => {});',
      "// it.fails(\"S6: a comment\", () => {});",
      'const note = "it.fails(\\"S7: in a string\\")";',
      'test.fails("no ids in this title", () => {});',
    ].join("\n");
    const marks = marksIn(text, "a.test.ts");
    expect(marks.map((m) => m.name)).toEqual(["B12", "S30, S31", "L44", "no ids in this title"]);
    expect(marks.map((m) => m.line)).toEqual([2, 3, 4, 11]);
    expect(marks[1]!.ids).toEqual(["S30", "S31"]);
  });

  it("reads the folders and files the repo names, says which are missing, and counts nothing with none named", () => {
    file("test/one.test.ts", 'it.fails("X1: alone", () => {});\n');
    file("test/faults/README.md", 'A test marked `it.fails("Z1: prose")` is a fault.\n');
    expect(knownFaults(loadConfig(proj, env), proj)).toEqual({ paths: [], marks: [], missing: [] });
    layer("settings.json", { known_faults: { paths: ["test/faults", "test/one.test.ts", "test/gone"] } });
    const got = knownFaults(loadConfig(proj, env), proj);
    expect(got.marks.map((m) => `${m.name} ${m.file}:${m.line}`)).toEqual(["S9 test/faults/memory.test.ts:5", "X1 test/one.test.ts:1"]);
    expect(got.missing).toEqual(["test/gone"]);
  });

  it("is reported by sieve check's result when paths are set, and not otherwise", () => {
    expect(checkConfig(proj, env).faults).toBeUndefined();
    layer("settings.json", { known_faults: { paths: ["test/faults"] } });
    const result = checkConfig(proj, env);
    expect(result.problems).toEqual([]);
    expect(result.faults?.marks.map((m) => m.name)).toEqual(["S9"]);
  });
});

describe("known_faults: a reply saying the whole system works is sent back while marks remain", () => {
  beforeEach(() => layer("settings.json", { known_faults: { paths: ["test/faults"] } }));

  it("sends back a whole claim once, naming the count and the marked tests; the second time it reports", async () => {
    const out = await stop("Sieve works now.");
    expect(out.decision).toBe("block");
    expect(String(out.reason)).toContain("known_faults");
    expect(String(out.reason)).toMatch(/1 test is still marked as a known failure/);
    expect(String(out.reason)).toContain("S9 (test/faults/memory.test.ts:5)");
    const again = await stop("Sieve works now.", true);
    expect(again.decision).toBeUndefined();
    expect(String(again.systemMessage)).toContain("S9");
  });

  it("sends back other wordings of the whole claim (the patterns, with no model set up)", async () => {
    for (const reply of [
      "Everything works.",
      "All the faults are fixed.",
      "Nothing is left broken.",
      "The whole system works now.",
      "Every known fault is fixed.",
      "There are no known faults left.",
      "Done. Everything is working now.",
    ]) {
      const out = await stop(reply);
      expect(out.decision, reply).toBe("block");
      expect(String(out.reason), reply).toMatch(/Read as a claim by the patterns: no model is chosen/);
    }
  });

  it("lets through claims about one piece of work, descriptions, proposals, refusals and questions", async () => {
    for (const reply of [
      "#464 is merged.",
      "The guard works.",
      "The parser bug is fixed.",
      "All the faults in group 5 are fixed.",
      "Not everything works yet.",
      "Everything works except S9.",
      "Sieve works by reading the transcript at each Stop.",
      "Here is how Sieve works now.",
      "Proposal: make sure everything works before the release.",
      "I won't say everything works until S9 is fixed.",
      "Does everything work now?",
      "Once all the faults are fixed, we publish.",
    ])
      expect((await stop(reply)).decision, reply).toBeUndefined();
  });

  it("lets the claim through once no mark remains", async () => {
    file("test/faults/memory.test.ts", MARKED.replace('  it.fails("S9', '  it("S9'));
    expect((await stop("Sieve works now.")).decision).toBeUndefined();
  });

  it("does nothing in a repo that names no paths, whatever the tests hold", async () => {
    layer("settings.json", {});
    expect((await stop("Everything works. All the faults are fixed.")).decision).toBeUndefined();
    expect((await stop("Everything works.")).systemMessage).toBeUndefined();
  });

  it("does nothing when a layer switches the rule off", async () => {
    layer("rules.json", { rules: [{ id: "docs_current", enabled: false }, { id: "known_faults", enabled: false }] });
    expect((await stop("Sieve works now.")).decision).toBeUndefined();
  });

  it("reads the claim whether or not the records are clean, and with done_means_checked off", async () => {
    layer("rules.json", { rules: [{ id: "docs_current", enabled: false }, { id: "done_means_checked", enabled: false }] });
    expect((await stop("Everything works.")).decision).toBe("block");
  });

  it("reports instead of sending back when the reply is a read-back, or while the hold forbids changes", async () => {
    const rb = await stop("Everything works.\n\n**Read-back:**\n1. Publish 1.4.\nConfirm?");
    expect(rb.decision).toBeUndefined();
    expect(String(rb.systemMessage)).toMatch(/known_faults[\s\S]*Not sent back: the reply is a read-back/);
    mkdirSync(join(proj, ".sieve", "state", "R"), { recursive: true });
    writeFileSync(join(proj, ".sieve", "state", "R", "readback.json"), JSON.stringify({ pending: { owner: "publish it", at: new Date().toISOString() }, confirmed: [] }));
    const held = await stop("All the faults are fixed.");
    expect(held.decision).toBeUndefined();
    expect(String(held.systemMessage)).toMatch(/Not sent back: a read-back waits for the owner's yes/);
  });

  it("takes the judge's reading: a whole claim in words the patterns miss, and none where it reads none", async () => {
    judgeRole();
    const missed = await stop("Every part of the project now behaves as it should.", false, judge("1: done, whole"));
    expect(missed.decision).toBe("block");
    expect(said(missed)).not.toMatch(/by the patterns/);
    expect((await stop("Everything works.", false, judge("none"))).decision).toBeUndefined();
    expect((await stop("The guard works.", false, judge("1: done"))).decision).toBeUndefined();
  });

  it("falls back to the patterns when the judge's model fails, and says so", async () => {
    judgeRole();
    const out = await stop("All the faults are fixed.", false, judge(500));
    expect(out.decision).toBe("block");
    expect(said(out)).toMatch(/patterns/);
  });
});
