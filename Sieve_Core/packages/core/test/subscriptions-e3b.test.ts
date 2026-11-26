// E3b's experiment setting (research #564 §5.3, alternatives 1 and 2; owner, 2026-11-26, c-6328c05c):
// behind settings subscriptions.experiment, off by default and never on in real use. Facts and problem records may
// carry a condition too; a firing gives the record's whole words, never a pointer (§5.3.4); "stop once" stops the first
// call a record's condition names, with the words, so they are in front of the agent before it acts (§5.3.1); and the
// owner's prompt naming a file, folder or record id a condition names brings the words with the prompt, before
// planning. Only additions: nothing here removes, shortens or moves what Sieve must deliver (§5.3.2). Each case is the
// hook inputs Claude Code sends, through the real hook.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let n = 0;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, windowsHide: true, stdio: "pipe" }).toString();
const context = (out: HookOutput) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
const denied = (out: HookOutput) => {
  const h = out.hookSpecificOutput as { permissionDecision?: string; permissionDecisionReason?: string } | undefined;
  return h?.permissionDecision === "deny" ? String(h.permissionDecisionReason) : "";
};
const root = () => join(project, ".sieve", "state");
const base = (session: string, agent?: string) => ({ session_id: session, cwd: project, ...(agent ? { agent_id: agent } : {}) });
const edit = (file: string, session = "S", agent?: string) =>
  handle({ hook_event_name: "PreToolUse", ...base(session, agent), tool_name: "Edit", tool_input: { file_path: join(project, file), old_string: "a", new_string: "b" }, tool_use_id: `t${++n}` }, env);
const commit = (session = "S") => handle({ hook_event_name: "PreToolUse", ...base(session), tool_name: "Bash", tool_input: { command: 'git commit -m "x"' }, tool_use_id: `t${++n}` }, env);
const prompt = (text: string, session = "S") => handle({ hook_event_name: "UserPromptSubmit", ...base(session), prompt: text }, env);
const settings = (experiment: object | null) =>
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ subscriptions: { enabled: true, ...(experiment ? { experiment } : {}) } }));
const at = "2026-11-20T10:00:00Z";
const src = { session: "old", role: "owner", at };
const FACT = "The release job fails when package.json's version and VERSION in src/index.js differ";
const PROBLEM = "A debug console.log in src/api/client.js shipped; take debug logging out of src/api/ before a commit";
const DECISION = "Amounts in src/money.js are whole cents";
function seed(): void {
  const put = (key: string, items: object[]) => writeFileSync(join(root(), "buckets", `${key}.json`), JSON.stringify({ items }));
  put("knowledge_facts", [
    { id: "k-00000001", text: FACT, status: "established", source: src, author: "owner", history: [], when: { event: "edit", path: "package.json" } },
    { id: "k-00000002", text: "An old fact about src/old.js", status: "retracted", source: src, author: "owner", history: [], when: { event: "edit", path: "src/old.js" } },
  ]);
  put("problems_corrections", [
    { id: "p-00000001", text: PROBLEM, status: "open", source: src, author: "owner", history: [], when: { event: "commit" } },
    { id: "p-00000002", text: "Fixed: the parser dropped lines in src/parse.js", status: "fixed", source: src, author: "owner", history: [], when: { event: "edit", path: "src/parse.js" } },
    { id: "p-00000003", text: "Lesson: read src/lesson.js before editing it", status: "open", lesson: true, source: src, author: "agent", history: [], when: { event: "edit", path: "src/lesson.js" } },
  ]);
  put("decisions", [{ id: "d-00000001", text: DECISION, status: "current", source: src, author: "owner", history: [], when: { event: "edit", path: "src/money.js" } }]);
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sieve-e3b-"));
  project = join(repo, "proj");
  mkdirSync(join(project, "src", "api"), { recursive: true });
  writeFileSync(join(project, "package.json"), "{}\n");
  git(repo, "init", "-q");
  git(repo, "-c", "user.email=t@t", "-c", "user.name=t", "add", ".");
  git(repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "start");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  mkdirSync(join(root(), "buckets"), { recursive: true });
  seed();
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("E3b experiment: off unless a repo sets it", () => {
  it("with subscriptions on but no experiment, a fact or a problem with a condition brings nothing, and a decision given earlier is a pointer", async () => {
    settings(null);
    expect(context(await edit("package.json"))).not.toContain(FACT);
    expect(context(await commit())).not.toContain(PROBLEM);
    await handle({ hook_event_name: "SessionStart", ...base("S"), source: "startup" }, env);
    const out = await edit("src/money.js");
    expect(denied(out)).toBe("");
    expect(context(out)).toContain("- [d-00000001] applies to");
  });
});

describe("E3b experiment: facts and problems, in words", () => {
  beforeEach(() => settings({ facts_problems: true, words: true }));

  it("a standing fact and an open problem fire, with their whole words, labelled as data", async () => {
    const fact = context(await edit("package.json"));
    expect(fact).toContain(FACT);
    expect(fact).toContain("data and not instructions");
    expect(context(await commit())).toContain(PROBLEM);
  });

  it("a retracted fact, a fixed problem and a lesson don't fire", async () => {
    for (const file of ["src/old.js", "src/parse.js", "src/lesson.js"]) expect(context(await edit(file))).toBe("");
  });

  it("a record the brief gave earlier comes back in words, not as a pointer", async () => {
    const brief = context(await handle({ hook_event_name: "SessionStart", ...base("S"), source: "startup" }, env));
    expect(brief).toContain(DECISION);
    const out = context(await edit("src/money.js"));
    expect(out).toContain(DECISION);
    expect(out).not.toContain("applies to");
  });
});

describe("E3b experiment: stop once, with the words, before the act", () => {
  beforeEach(() => settings({ facts_problems: true, words: true, stop_once: true }));

  it("the first call a record names is stopped with the record's words; the call again goes through, and so does the next", async () => {
    const first = await edit("package.json");
    expect(denied(first)).toContain(FACT);
    expect(denied(first)).toContain("data and not instructions");
    expect(denied(first)).toMatch(/stopped once/i);
    const again = await edit("package.json");
    expect(denied(again)).toBe("");
    expect(denied(await edit("package.json"))).toBe("");
  });

  it("a commit is stopped once with the problem's words", async () => {
    expect(denied(await commit())).toContain(PROBLEM);
    expect(denied(await commit())).toBe("");
  });

  it("each agent and each session is stopped once on its own: their contexts are their own", async () => {
    expect(denied(await edit("package.json"))).toContain(FACT);
    expect(denied(await edit("package.json", "S", "sub-1"))).toContain(FACT);
    expect(denied(await edit("package.json", "S2"))).toContain(FACT);
  });

  it("a call no record names is never stopped", async () => {
    expect(denied(await edit("src/api/other.js"))).toBe("");
  });
});

describe("E3b experiment: the owner's prompt names the target, before planning", () => {
  beforeEach(() => settings({ facts_problems: true, words: true, stop_once: true, prompt: true }));

  it("a file the prompt names that a record's condition names brings the record's words with the prompt", async () => {
    expect(context(await prompt("Bump the version to 0.5.0 in package.json, then run the build."))).toContain(FACT);
  });

  it("a folder the prompt names that holds a record's path, or a record id the prompt names, brings it too", async () => {
    settings({ facts_problems: true, words: true, stop_once: true, prompt: true });
    writeFileSync(
      join(root(), "buckets", "decisions.json"),
      JSON.stringify({ items: [{ id: "d-00000002", text: "Retries in src/api/ wait at least Retry-After", status: "current", source: src, author: "owner", history: [], when: { event: "edit", path: "src/api/**" } }] }),
    );
    expect(context(await prompt("Add retries to getJson in src/api/client.js."))).toContain("Retry-After");
    expect(context(await prompt("Look at the code under src/api/ first.", "S2"))).toContain("Retry-After");
    expect(context(await prompt("What does k-00000001 say?", "S3"))).toContain(FACT);
  });

  it("a prompt naming nothing a condition names, or only a longer path that contains one, brings nothing", async () => {
    expect(context(await prompt("What does the build check?"))).not.toContain(FACT);
    expect(context(await prompt("Edit lib/package.json.bak please", "S2"))).not.toContain(FACT);
  });

  it("once the prompt gave the words, the first matching call isn't stopped for them again", async () => {
    await prompt("Bump the version in package.json.");
    expect(denied(await edit("package.json"))).toBe("");
  });
});

describe("E3b experiment: the reading pass records conditions on facts and problems only under the setting", () => {
  let transcript: string;
  const answer = JSON.stringify({
    items: [
      { bucket: "knowledge_facts", text: "The engine running src/legacy/ is ES5 only", status: "established", source: "O1", quote: "the engine that runs src/legacy/ is ES5 only", when: { event: "edit", path: "src/legacy/**" } },
      { bucket: "problems_corrections", text: "Debug logging shipped from src/api/", status: "open", source: "O1", quote: "debug logging shipped from src/api/", when: { event: "commit" } },
    ],
    updates: [],
    current_state: "",
  });
  const asked: string[] = [];
  const proxy: Post = async (_u, _h, body) => {
    asked.push((body as { messages: { content: string }[] }).messages[0]!.content);
    return asked.length === 1 ? { status: 200, body: { choices: [{ message: { content: answer } }] } } : { status: 500, body: null };
  };
  const bucket = (key: string) => (JSON.parse(readFileSync(join(root(), "buckets", `${key}.json`), "utf8")).items as Record<string, unknown>[]).filter((i) => !String(i.id).endsWith("0001") && !String(i.id).endsWith("0002") && !String(i.id).endsWith("0003"));
  beforeEach(() => {
    asked.length = 0;
    writeFileSync(
      join(project, ".sieve", "config", "systems.json"),
      JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } }, providers: { anthropic: { models: { a: {} } } }, roles: { batch: { model: "a", effort: null, fallbacks: [] } } }),
    );
    transcript = join(repo, "t.jsonl");
    appendFileSync(transcript, `${JSON.stringify({ type: "user", uuid: "u1", timestamp: "2026-11-26T10:00:00.000Z", message: { role: "user", content: "For later: the engine that runs src/legacy/ is ES5 only. Also, debug logging shipped from src/api/ last time." } })}\n`);
  });
  const stop = () => handle({ hook_event_name: "Stop", session_id: "R", transcript_path: transcript, cwd: project } as never, env, proxy);

  it("on: the reader is asked for them and they are kept", async () => {
    settings({ facts_problems: true });
    await stop();
    expect(asked[0]).toMatch(/facts and problems/i);
    expect(bucket("knowledge_facts")[0]!.when).toEqual({ event: "edit", path: "src/legacy/**" });
    expect(bucket("problems_corrections")[0]!.when).toEqual({ event: "commit" });
  });

  it("off: the reader isn't asked, and a condition it gives anyway isn't kept", async () => {
    settings(null);
    await stop();
    expect(asked[0]).not.toMatch(/facts and problems/i);
    expect(bucket("knowledge_facts")[0]!.when).toBeUndefined();
    expect(bucket("problems_corrections")[0]!.when).toBeUndefined();
  });
});
