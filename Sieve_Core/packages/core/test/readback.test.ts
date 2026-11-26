// The approval read-back (docs/design/approval-readback.md), through the hook entry point as Claude Code calls it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import { loadConfig } from "../src/config.js";
import { isPending, itemId, onPrompt, onTool, readOnly, readOnlyPowerShell } from "../src/parts/readback.js";
import { judgeInput, parseDecision } from "../src/judge.js";
import { approvedList } from "../src/parts/changes.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;

const QUESTIONS = "Three things need your call:\n1. Use Redis for the cache?\n2. Add a CACHE_TTL setting?\n3. Rename reports.py?";
const EDIT = { tool_name: "Edit", tool_input: { file_path: "app/cache.py", old_string: "a", new_string: "b" } };
const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });

function agentSaid(text: string): void {
  const lines = [
    { type: "user", message: { role: "user", content: "start" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } },
  ];
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

async function say(prompt: string): Promise<string> {
  const out = await handle({ hook_event_name: "UserPromptSubmit", session_id: "A", transcript_path: transcript, cwd: project, prompt }, env);
  return (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
}

async function tool(call: object): Promise<{ permissionDecision?: string; permissionDecisionReason?: string }> {
  const out = await handle({ hook_event_name: "PreToolUse", session_id: "A", transcript_path: transcript, cwd: project, ...call }, env);
  return (out.hookSpecificOutput ?? {}) as { permissionDecision?: string; permissionDecisionReason?: string };
}

function repoSettings(settings: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify(settings));
}

const held = (out: { permissionDecision?: string; permissionDecisionReason?: string }) => {
  expect(out.permissionDecision).toBe("deny");
  expect(out.permissionDecisionReason).toContain("Read-back:");
};

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-readback-"));
  transcript = join(project, "session.jsonl");
  env = { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the read-back", () => {
  it("asks for a read-back after an answer, and holds changes until it is confirmed", async () => {
    agentSaid(QUESTIONS);
    const told = await say("yes go ahead");
    for (const words of ["Read-back:", "still open", "Approving this will", "replaces"]) expect(told).toContain(words);
    held(await tool(EDIT));
    held(await tool(bash("echo x > app/cache.py")));
    expect((await tool(bash("git status"))).permissionDecision).toBeUndefined(); // looking is fine: the impact needs it
  });

  // Found live, 2026-11-22: while a read-back waited, a command that only read files was held because it began with
  // `cd`, and every PowerShell command was held whatever it did. The hold is for changes only.
  const ps = (command: string) => ({ tool_name: "PowerShell", tool_input: { command } });
  it("lets commands that only read through while a read-back waits, in either shell, and still holds changes", async () => {
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    const looks = [
      bash(`cd "D:/Projects/x" && grep -n '"license"' packages/*/package.json; ls packages/*/LICENSE* 2>/dev/null; grep -n -i "licen" docs/a.md 2>/dev/null | head`),
      bash("cd packages/core && git log --oneline -3"),
      bash("gh pr view 408 --json state"),
      // Found live, 2026-11-26 (p-5d416edc): reading a PR's comments through `gh api` was held. A plain `gh api` call is
      // a GET; so is one with -X GET (its fields become the query).
      bash("gh api repos/o/r/issues/564/comments --jq '.[] | .body'"),
      bash(`for n in 564 524; do gh api "repos/o/r/pulls/$n/comments" --jq '.[] | .body' 2>/dev/null | tail -3; done`),
      bash("gh api --paginate -X GET search/issues -f q=repo:o/r"),
      bash("gh api --method=get repos/o/r/pulls/1/reviews"),
      ps("Get-NetTCPConnection -LocalPort 7341 -State Listen -ErrorAction SilentlyContinue | Select-Object OwningProcess"),
      ps(`Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -match 'sieve.js' | Select-Object ProcessId, CommandLine`),
      ps("Set-Location D:\\Projects; git status"),
    ];
    for (const call of looks) expect((await tool(call)).permissionDecision, JSON.stringify(call)).toBeUndefined();
    for (const call of [
      bash("cd packages && rm -rf dist"),
      bash("gh pr merge 408"),
      // A field without -X GET makes `gh api` a POST; any other method, or a body from a file, changes something.
      bash("gh api repos/o/r/issues/1/comments -f body=hi"),
      bash("gh api repos/o/r/issues/1/comments -Fbody=hi"),
      bash("gh api -X POST repos/o/r/issues/1/comments -f body=hi"),
      bash("gh api --method DELETE repos/o/r/git/refs/heads/x"),
      bash("gh api graphql -f query='mutation { x }'"),
      bash("gh api repos/o/r/issues --input body.json"),
      ps("Remove-Item -Recurse dist"),
      ps("Get-ChildItem *.tmp | Remove-Item"),
      ps("Get-Content a.txt | Set-Content b.txt"),
      ps("Get-Process node | Stop-Process"),
      ps("Get-ChildItem | ForEach-Object { $_.Delete() }"),
      ps("Start-Process node -ArgumentList 'app.js'"),
      ps("'x' > out.txt"),
      ps("& ./script.ps1"),
    ]) held(await tool(call));
  });

  // Found live, 2026-11-24: a background sub-agent building work the owner had already confirmed was held by a read-back
  // the main conversation was waiting on (about something else), and told to "reply with the read-back", which a
  // sub-agent can't get confirmed; it polled the state file to wait. A sub-agent already at work before the read-back
  // began carries earlier work and isn't held; one started after it could be carrying the unconfirmed answer, so it is,
  // and it is told what it can do.
  it("doesn't hold a sub-agent already at work before the read-back began; holds one started after, telling it what it can do", async () => {
    const as = (agent: string, call: object) => ({ ...call, agent_id: agent, agent_type: "general-purpose" });
    agentSaid(QUESTIONS);
    expect((await tool(as("early", bash("git status")))).permissionDecision).toBeUndefined();
    await say("yes go ahead");
    expect((await tool(as("early", EDIT))).permissionDecision).toBeUndefined();
    expect((await tool(as("early", bash("npm run build")))).permissionDecision).toBeUndefined();
    const late = await tool(as("late", EDIT));
    expect(late.permissionDecision).toBe("deny");
    expect(late.permissionDecisionReason).toMatch(/sub-agent/i);
    expect(late.permissionDecisionReason).not.toContain("Reply with the read-back");
    // The main conversation is held as before.
    held(await tool(EDIT));
  });

  // Found by the audit of 2026-11-24: what the judge decided on each owner message wasn't kept anywhere (only the latest
  // request in readback.json), so whether each was right could only be guessed from what the agent was told.
  it("logs each owner message's decision: what decided it, the category, and whether a read-back then waits", async () => {
    agentSaid(QUESTIONS);
    await say("what does option 2 cost?");
    await say("yes go ahead");
    const lines = readFileSync(join(project, ".sieve", "state", "A", "judged.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ owner: "what does option 2 cost?", by: "patterns", waits: false });
    expect(lines[1]).toMatchObject({ owner: "yes go ahead", by: "patterns", waits: true });
    for (const l of lines) expect(typeof l.at).toBe("string");
  });

  it("lets changes through after a plain yes to the read-back, and keeps what was confirmed", async () => {
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n   Approving this will: change app/cache.py.\n2. still open\n3. still open\nConfirm?");
    expect(await say("yes")).toContain("confirmed your read-back");
    expect((await tool(EDIT)).permissionDecision).toBeUndefined();
    const state = JSON.parse(readFileSync(join(project, ".sieve", "state", "A", "readback.json"), "utf8"));
    expect(state.confirmed[0].owner).toBe("yes");
    expect(state.confirmed[0].readback).toContain("1. Redis: yes.");
  });

  // Owner's open question, decided 2026-11-21 ("do them all"): with several approved items, each change says which.
  it("asks the agent to say which item each change is for when the confirmed read-back approves several", async () => {
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n   Approving this will: change app/cache.py.\n2. CACHE_TTL: yes.\n   Approving this will: add a setting.\n3. still open\nConfirm?");
    expect(await say("yes")).toContain("say which item (by its number) each change is for");
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n   Approving this will: change app/cache.py.\n2. still open\n3. still open\nConfirm?");
    expect(await say("yes")).not.toContain("each change is for");
  });

  // Owner, 2026-11-21: a read-back, then the owner's own question, then the agent's answer pointing back to it ("say yes
  // and I'll ..."); the owner's "yes" was taken as a new answer and the read-back was asked for again.
  function conversation(...turns: [string, string][]): void {
    const lines = turns.map(([who, text]) =>
      who === "owner"
        ? { type: "user", message: { role: "user", content: text } }
        : { type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } },
    );
    writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  }
  const READBACK = "Read-back:\n1. Create the .env file: yes.\n   Approving this will: add .env.\nIs that right?";

  it("takes a yes as confirming the read-back still waiting when the agent's last reply only points back to it", async () => {
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    conversation(["owner", "start"], ["agent", READBACK], ["owner", "when did you ask?"], ["agent", "I asked an hour ago. The read-back above still waits: say yes and I'll create the file."]);
    expect(await say("why not?")).toContain("still waits");
    expect(await say("yes")).toContain("confirmed your read-back");
    expect((await tool(EDIT)).permissionDecision).toBeUndefined();
    const state = JSON.parse(readFileSync(join(project, ".sieve", "state", "A", "readback.json"), "utf8"));
    expect(state.confirmed.at(-1).readback).toContain("1. Create the .env file: yes.");
  });

  it("doesn't, when the agent's last reply asks the owner something new", async () => {
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    conversation(["owner", "start"], ["agent", READBACK], ["owner", "and the token?"], ["agent", "Should I also add a GITHUB_TOKEN line?"]);
    expect(await say("yes")).not.toContain("confirmed your read-back");
    expect((await tool(EDIT)).permissionDecision).toBe("deny");
  });

  // Owner, 2026-11-21: a sub-agent's finishing notice reached the hook as a prompt and was read as the owner's answer.
  // Claude Code sends such notices as "<task-notification>..." (checked in this session's transcript: origin.kind
  // "task-notification"); they are never the owner's words.
  const NOTICE = "<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<result>Done: yes, all changes made.</result>\n</task-notification>";

  it("ignores a background-task notice: no read-back asked, none confirmed, nothing held or released", async () => {
    agentSaid(QUESTIONS);
    expect(await say(NOTICE)).toBe("");
    expect((await tool(EDIT)).permissionDecision).toBeUndefined();
    await say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n2. still open\n3. still open\nConfirm?");
    expect(await say(NOTICE)).toBe("");
    expect((await tool(EDIT)).permissionDecision).toBe("deny");
  });

  // Owner, 2026-11-22 ("why cant the readback be part of the initial response"): the agent writes a proposal as a
  // finished read-back in its first reply, so the owner's yes confirms it in one round instead of two.
  describe("the read-back in the first reply", () => {
    const start = async () => {
      const out = await handle({ hook_event_name: "SessionStart", session_id: "A", transcript_path: transcript, cwd: project, source: "startup" }, env);
      return (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
    };

    it("is asked of the agent at the start of every session", async () => {
      const told = await start();
      expect(told).toContain("Read-back:");
      expect(told).toMatch(/same reply/);
      expect(told).toContain("Approving this will");
    });

    it("leaves out the impact line when the repo's settings switch it off, and isn't asked when the read-back is off", async () => {
      repoSettings({ readback: { impact: false } });
      const told = await start();
      expect(told).toContain("Read-back:");
      expect(told).not.toContain("Approving this will");
      repoSettings({ readback: { enabled: false } });
      expect(await start()).not.toContain("Read-back:");
    });

    // Found live, 2026-11-22: after a long brief the instruction fell past Claude Code's 10,000 characters and was only
    // in the saved file. It comes first, so it is always in what Claude Code passes on.
    it("comes before the brief, so a brief past Claude Code's limit can't push it out", async () => {
      mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
      const items = Array.from({ length: 200 }, (_, i) => ({
        id: `d-${i}`,
        text: `Decision number ${i} ${"x".repeat(80)}`,
        status: "current",
        source: { session: "S", role: "owner", at: "2026-11-22T00:00:00Z" },
        history: [],
      }));
      writeFileSync(join(project, ".sieve", "state", "buckets", "decisions.json"), JSON.stringify({ items }));
      const told = await start();
      // Past the limit, the main hook gives part 1 of standalone parts (staged.ts); the instruction is in it.
      expect(told).toMatch(/Sieve \(part 1 of \d+/);
      expect(told.indexOf("in one round")).toBeGreaterThanOrEqual(0);
      expect(told.indexOf("in one round")).toBeLessThan(told.indexOf("Sieve's brief"));
    });

    it("takes the owner's plain yes to it as the confirmation: one round, nothing held", async () => {
      agentSaid("I can add the cache.\n\nRead-back:\n1. Add a Redis cache.\n   Approving this will: change app/cache.py; replaces nothing on record.\nSay yes and I'll build it.");
      const told = await say("yes");
      expect(told).toContain("confirmed your read-back");
      expect(told).not.toContain('Start your reply with a line "Read-back:"');
      expect((await tool(EDIT)).permissionDecision).toBeUndefined();
    });

    it("still reads back a yes that changes it", async () => {
      agentSaid("Read-back:\n1. Add a Redis cache.\n   Approving this will: change app/cache.py.\nSay yes and I'll build it.");
      expect(await say("yes but use memcached instead")).toContain('Start your reply with a line "Read-back:"');
      held(await tool(EDIT));
    });
  });

  // Found live, 2026-11-22: the owner confirmed a read-back, the agent then reported it settled and waited for "build
  // it", and the owner's go-ahead ("3 confirmations for you to build what i have asked") was read as a new approval,
  // so a fourth read-back was asked for. The judge may now confirm a go-ahead on work already confirmed in the session
  // without a fresh read-back; with nothing confirmed earlier, its confirm still needs one.
  describe("a go-ahead on work the owner already confirmed", () => {
    const SETTLED = "Settled. Both decisions are on record. Nothing is built yet; say \"build it\" when you want it made.";
    const folder = () => join(project, ".sieve", "state", "A");
    const config = () => loadConfig(project, env);
    const at = "2026-11-22T00:00:00.000Z";

    it("goes ahead, with no fresh read-back, when a read-back was confirmed earlier in the session", () => {
      mkdirSync(folder(), { recursive: true });
      onPrompt(config(), folder(), QUESTIONS, "1 yes", at, "answer");
      onPrompt(config(), folder(), "Read-back:\n1. Redis: yes.\n   Approving this will: change app/cache.py.\nConfirm?", "yes", at, "confirm");
      const told = onPrompt(config(), folder(), SETTLED, "3 confirmations for you to build what i have asked", at, "confirm");
      expect(told).toContain("go-ahead");
      expect(told).not.toContain("Read-back:");
      expect(isPending(folder())).toBe(false);
      const state = JSON.parse(readFileSync(join(folder(), "readback.json"), "utf8"));
      // what it carries on is the read-back confirmed earlier, with its items (2026-11-23: it was the agent's report)
      expect(state.confirmed.at(-1).readback).toBe("Read-back:\n1. Redis: yes.\n   Approving this will: change app/cache.py.\nConfirm?");
    });

    // Before the owner's rule of 2026-11-26 (r-92ba77ca, #552) this asked for a read-back; now the judge's yes with nothing
    // confirmed earlier is a clear order, acted on and filed; the patterns' yes is still read back.
    it("takes the judge's go-ahead with nothing confirmed earlier as a clear order; the patterns' still asks for a read-back", () => {
      mkdirSync(folder(), { recursive: true });
      expect(onPrompt(config(), folder(), SETTLED, "build it", at, "confirm")).toMatch(/clear order/);
      expect(isPending(folder())).toBe(false);
      const other = join(project, ".sieve", "state", "B");
      mkdirSync(other, { recursive: true });
      expect(onPrompt(config(), other, SETTLED, "yes", at)).toContain("Read-back:");
    });

    it("tells the judge so, and the judge's instructions say when a go-ahead confirms", () => {
      expect(judgeInput(SETTLED, "build it", false, [], true)).toContain("already confirmed a read-back earlier in this session: yes");
      expect(judgeInput(SETTLED, "build it", false)).toContain("already confirmed a read-back earlier in this session: no");
      expect(config().instructions("judge-readback")).toMatch(/already confirmed/);
    });
  });

  it("keeps the owner's words and the confirmed read-back whole, however long", async () => {
    agentSaid(QUESTIONS);
    const answer = `yes go ahead ${"and also this ".repeat(60)}END`;
    await say(answer);
    expect(JSON.parse(readFileSync(join(project, ".sieve", "state", "A", "readback.json"), "utf8")).pending.owner).toBe(answer);
    const readback = `Read-back:\n${"1. Redis: yes. Approving this will: change app/cache.py.\n".repeat(120)}Confirm?`;
    agentSaid(readback);
    await say("yes");
    expect(JSON.parse(readFileSync(join(project, ".sieve", "state", "A", "readback.json"), "utf8")).confirmed[0].readback).toBe(readback);
  });

  it("asks again after a correction, which approves only what it names", async () => {
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n2. CACHE_TTL: yes.\n3. Rename: yes.\nConfirm?");
    expect(await say("no I meant only questions 3 and 2")).toContain("Read-back:");
    held(await tool(EDIT));
  });

  it("needs no read-back for a new request when nothing was asked", async () => {
    agentSaid("I've added the cache module and the tests pass.");
    // The judge is on by default (owner, 2026-11-23); with no model chosen, the patterns decide, and that is said.
    const told = await say("now add a docstring to app/cache.py");
    expect(told).not.toContain("Read-back:");
    expect(told).toContain("no model has been chosen for this job yet (sieve setup asks); using the patterns instead");
    expect((await tool(EDIT)).permissionDecision).toBeUndefined();
  });

  it("asks for one after a general go-ahead to a proposal with no question mark (old fault: read as approval)", async () => {
    agentSaid("The key format is f\"user:{id}\". The design is open until you say go.");
    expect(await say("Now implement it and run the tests.")).toContain("Read-back:");
  });

  it("reads a handed-over choice back as the agent's own", async () => {
    agentSaid(QUESTIONS);
    expect(await say("you decide")).toContain("decided by me");
  });

  it("leaves out the impact lines when the repo's settings switch them off", async () => {
    repoSettings({ readback: { impact: false } });
    agentSaid(QUESTIONS);
    const told = await say("yes");
    expect(told).toContain("Read-back:");
    expect(told).not.toContain("Approving this will");
    expect(loadConfig(project, env).origin["settings.readback.impact"]).toBe("repo");
  });

  it("does nothing when the repo's settings switch it off", async () => {
    repoSettings({ readback: { enabled: false } });
    agentSaid(QUESTIONS);
    expect(await say("yes")).toBe("");
    expect((await tool(EDIT)).permissionDecision).toBeUndefined();
  });

  it("says so, and blocks nothing, when a config file is broken", async () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "settings.json"), "{ not json");
    const out = await handle({ hook_event_name: "PreToolUse", session_id: "A", transcript_path: transcript, cwd: project, ...EDIT }, env);
    expect(String(out.systemMessage)).toContain("not valid JSON");
    expect(out.hookSpecificOutput).toBeUndefined();
  });
});

describe("what may run while a read-back waits", () => {
  const list = loadConfig(process.cwd(), { SIEVE_HOME: "/nonexistent" }).rules.lists["readback.read_only"];
  for (const command of list.must_pass) it(`passes: ${command}`, () => expect(readOnly(command, list)).toBe(true));
  for (const command of list.must_hold) it(`holds: ${command}`, () => expect(readOnly(command, list)).toBe(false));
  const ps = loadConfig(process.cwd(), { SIEVE_HOME: "/nonexistent" }).rules.lists["readback.read_only_powershell"];
  for (const command of ps.must_pass) it(`passes in PowerShell: ${command}`, () => expect(readOnlyPowerShell(command, ps, list)).toBe(true));
  for (const command of ps.must_hold) it(`holds in PowerShell: ${command}`, () => expect(readOnlyPowerShell(command, ps, list)).toBe(false));
});

// When the read-back fires (test/readback-cases.json). Old fault (2026-11-20): it fired on the owner's own questions,
// because it looked only at the agent's last reply, and after one read-back every message fired another.
const CASES = JSON.parse(readFileSync(join(__dirname, "readback-cases.json"), "utf8")) as {
  replies: Record<string, string>;
  fires: [string, string][];
  quiet: [string, string][];
};

describe("when the read-back fires", () => {
  // These cases score the patterns, the judge's last fallback; with the judge on (the core's default since 2026-11-23)
  // and no model chosen, each first message would also carry the fallback's announcement.
  beforeEach(() => repoSettings({ readback: { judge: false } }));
  for (const [reply, prompt] of CASES.fires) {
    it(`fires: ${reply} → ${JSON.stringify(prompt)}`, async () => {
      agentSaid(CASES.replies[reply] as string);
      expect(await say(prompt)).toContain("Read-back:");
    });
  }
  for (const [reply, prompt] of CASES.quiet) {
    it(`stays quiet: ${reply} → ${JSON.stringify(prompt)}`, async () => {
      agentSaid(CASES.replies[reply] as string);
      expect(await say(prompt)).toBe("");
    });
  }

  // The judge-only cases are scored live against the model (scratch score-judge.mjs); here, only that each is well formed.
  it("has judge-only cases that each name a reply the file has", () => {
    const judgeCases = (CASES as unknown as { judge: Record<string, unknown> }).judge;
    const groups = Object.entries(judgeCases).filter(([, v]) => Array.isArray(v)) as [string, [string, string][]][];
    expect(groups.map(([k]) => k).sort()).toEqual(["aside", "confirms", "fires", "go_ahead_confirms", "go_ahead_not_confirms", "not_aside", "not_confirms", "not_orders", "orders", "quiet"]);
    for (const [, list] of groups) for (const [reply, prompt] of list) expect(typeof CASES.replies[reply], `${reply} -> ${prompt}`).toBe("string");
  });

  it("keeps holding changes when the owner asks a question while a read-back waits", async () => {
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    agentSaid("Read-back:\n1. Redis: yes.\n2. still open\n3. still open\nConfirm?");
    const told = await say("why does 3 need a rename?");
    expect(told).not.toContain("Read-back:\n");
    expect(told).toContain("still waits");
    held(await tool(EDIT));
  });
});

// Found live, 2026-11-23. While a read-back waited, notes written to the temp folder were held (a researcher's scratch
// notes), and a reply holding two read-backs (one Sieve asked for at its top, the proposal at its end) gave every
// numbered line as an approved item, so work was tied to the wrong one. A read-back confirmed in the morning kept
// binding the afternoon's unrelated work ("only item"), and a go-ahead filed the agent's report as the read-back. The
// reference's C8 trial failed on such links: an edit given to whatever was open, not to what governed it.
describe("what a read-back waits on and binds", () => {
  const config = () => loadConfig(project, env);
  const readbackFile = () => join(project, ".sieve", "state", "A", "readback.json");
  const state = () => JSON.parse(readFileSync(readbackFile(), "utf8")) as { pending: unknown; confirmed: { readback: string; ended?: string }[] };

  it("lets notes into the temp folder, outside the project, through while it waits; the project's files stay held", async () => {
    agentSaid(QUESTIONS);
    await say("yes go ahead");
    const scratch = join(tmpdir(), "sieve-scratch-notes", "notes.md");
    expect((await tool({ tool_name: "Write", tool_input: { file_path: scratch, content: "x" } })).permissionDecision).toBeUndefined();
    held(await tool({ tool_name: "Write", tool_input: { file_path: join(project, "notes.md"), content: "x" } }));
    held(await tool(EDIT));
  });

  it("takes the approved items from the reply's last read-back only", () => {
    const reply = [
      "Read-back:",
      "1. The old plan: on hold.",
      "",
      "The analysis:",
      "1. First finding.",
      "2. Second finding.",
      "",
      "Read-back:",
      "1. Fix the faults.",
      "2. Build the chain.",
      "Confirm?",
    ].join("\n");
    expect(approvedList(config(), reply).map((i) => i.text)).toEqual(["Fix the faults.", "Build the chain."]);
  });

  // Found live, 2026-11-26: a read-back's item 3 listed five alternatives as an indented numbered list, and each was
  // taken as an item of its own, so items 1-5 appeared twice with the same ids and a commit naming item 1 was judged
  // against an alternative. A numbered line indented under an item is part of that item.
  it("takes a numbered list indented under an item as part of that item, not as items", () => {
    const reply = [
      "Read-back:",
      "1. **Withdraw the first draft.**",
      "   Approving this will: retire it.",
      "2. **Five alternatives, none chosen:**",
      "   1. restore at the moment;",
      "   2. restore with the prompt;",
      "\t3. leave out discretionary context.",
      "   Approving this will: accept these as the options.",
      "3. **The safety gate.**",
      "Confirm?",
    ].join("\n");
    const list = approvedList(config(), reply);
    expect(list.map((i) => i.number)).toEqual([1, 2, 3]);
    expect(list[1]!.text).toContain("Five alternatives");
    expect(list[1]!.text).toContain("restore with the prompt");
    expect(list[1]!.text).toContain("leave out discretionary context");
    expect(list[2]!.text).toBe("The safety gate.");
  });

  it("still takes items indented alike as items (a read-back whose whole list is indented)", () => {
    const reply = ["Read-back:", "  1. Fix the faults.", "  2. Build the chain.", "Confirm?"].join("\n");
    expect(approvedList(config(), reply).map((i) => i.text)).toEqual(["Fix the faults.", "Build the chain."]);
  });

  // Owner, 2026-11-23: a confirmed read-back's items stay approved until done, replaced by a later confirmed read-back,
  // or withdrawn; a new request is recorded (the agent's words after it tie no change to the older items), and ends
  // nothing.
  it("keeps a confirmed read-back open when the owner moves on to something else, and records the new request", async () => {
    agentSaid("Read-back:\n1. Redesign the app.\nConfirm?");
    await say("yes");
    expect(state().confirmed.at(-1)?.ended).toBeUndefined();
    agentSaid("The redesign is merged.");
    await say("the apps not open");
    expect(state().confirmed.at(-1)?.ended).toBeUndefined();
    expect((state() as { request?: { owner: string } }).request?.owner).toBe("the apps not open");
  });

  // Found live, 2026-11-26 (c-35b8f986): an item removing other code, worded like the repo's other items ("merged when
  // its records are clean"), was taken to name an unrelated earlier item ("Merge #535 ...; records clean, tests pass")
  // through those shared routine words alone, and marked it no longer approved. What an item takes back is what the
  // sentence that takes it back names, not every word of the item.
  it("an item that takes something back replaces only what its taking-back sentence names", async () => {
    const replaced = () => (JSON.parse(readFileSync(join(project, ".sieve", "state", "A", "readback.json"), "utf8")).confirmed as { replaced_items?: unknown[] }[]).map((c) => c.replaced_items?.length ?? 0);
    agentSaid("Read-back:\n1. Merge #535 now (core changes 2-5; records clean, tests pass), and keep #524 parked.\n2. Write the fixtures in YAML.\nConfirm?");
    await say("yes");
    agentSaid("Read-back:\n1. Remove the conditional-context code from Sieve: its part, setting and tests. One PR, merged when its records are clean and the tests pass.\nConfirm?");
    await say("yes");
    expect(replaced()).toEqual([0, 0]);
    agentSaid("Read-back:\n1. Store the fixtures as JSON. Use JSON instead of YAML for the fixtures.\nConfirm?");
    await say("yes");
    expect(replaced()[0]).toBe(1);
  });

  it("asks for no read-back, and holds nothing, when the owner sets the proposal aside to ask for work that changes nothing", () => {
    const folder = join(project, ".sieve", "state", "A");
    mkdirSync(folder, { recursive: true });
    const proposal = "Read-back:\n1. Build the meaning extension.\n2. Widen the slot.\nConfirm?";
    onPrompt(config(), folder, QUESTIONS, "1 yes", "2026-11-23T10:00:00.000Z", "answer");
    const told = onPrompt(config(), folder, proposal, "take a step back and analyse the repo first", "2026-11-23T10:05:00.000Z", "aside");
    expect(told).not.toContain("Read-back:");
    expect(told).toMatch(/set .*aside/i);
    expect(isPending(folder)).toBe(false);
  });

  // Owner, 2026-11-26 (#551, read-back r-92ba77ca): a clear order is acted on straight away. Found by the audit: 34 of
  // 68 read-backs Sieve asked for followed a reply with no read-back, the owner's own orders ("fix them", "yes merge
  // it", "yes publish"), each costing a second round while every change was held.
  describe("a clear order from the owner", () => {
    const folder = () => join(project, ".sieve", "state", "A");
    const commitments = () =>
      (JSON.parse(readFileSync(join(project, ".sieve", "state", "buckets", "commitments_tasks.json"), "utf8")) as { items: { id: string; text: string; status: string; author?: string; quote?: string }[] }).items;

    it("asks for no read-back and holds nothing; Sieve files it as the owner's commitment, for commits to name", async () => {
      mkdirSync(folder(), { recursive: true });
      const told = onPrompt(config(), folder(), "The report is ready. Tell me to commit it and I will.", "commit it", "2026-11-26T09:00:00.000Z", "order");
      expect(told).not.toContain("Read-back:");
      expect(told).toMatch(/clear order/i);
      expect(isPending(folder())).toBe(false);
      expect(await tool(EDIT)).not.toHaveProperty("permissionDecision", "deny");
      const filed = commitments().at(-1)!;
      expect(filed).toMatchObject({ status: "outstanding", author: "owner", quote: "commit it" });
      expect(filed.text).toContain("commit it");
      expect(told).toContain(filed.id);
    });

    it("keeps the approved reply's words with the order, so a bare yes to an offer says what it approved", () => {
      mkdirSync(folder(), { recursive: true });
      onPrompt(config(), folder(), "Built and tested. Should I start on the core's files?", "yes", "2026-11-26T09:00:00.000Z", "order");
      expect(commitments().at(-1)!.text).toContain("Should I start on the core's files?");
    });

    it("leaves a read-back already waiting held: an order about other work doesn't answer it", () => {
      mkdirSync(folder(), { recursive: true });
      onPrompt(config(), folder(), "Release 0.2.0 is ready.", "publish it and delete the release branch", "2026-11-26T09:00:00.000Z", "answer");
      expect(isPending(folder())).toBe(true);
      onPrompt(config(), folder(), "Read-back:\n1. Publish 0.2.0 and delete the release branch.\nConfirm?", "fix the typo in the README too", "2026-11-26T09:01:00.000Z", "order");
      expect(isPending(folder())).toBe(true);
    });

    it("the patterns, the last fallback, never give an order: with no judge the old read-back stays", async () => {
      repoSettings({ readback: { judge: false } });
      agentSaid(QUESTIONS);
      expect(await say("yes go ahead")).toContain("Read-back:");
    });

    // #552: a yes the judge reads as confirming, when the reply before it holds no read-back to confirm (it pointed back to
    // one, or said it was still waiting), was turned into an answer and read back again: "accept all", "confirm", and
    // "how many times do I need to confirm this" among the owner's real messages.
    it("takes the judge's yes with no read-back shown as a clear order, not an answer to read back", () => {
      mkdirSync(folder(), { recursive: true });
      const told = onPrompt(config(), folder(), "The 14-item design read-back above is still waiting: accept all, or tell me which to change?", "accept all", "2026-11-26T09:00:00.000Z", "confirm");
      expect(told).not.toContain("Read-back:");
      expect(told).toMatch(/clear order/i);
      expect(isPending(folder())).toBe(false);
    });

    it("knows the judge's word for it, and the judge's instructions say what a clear order is and what still needs a read-back", () => {
      expect(parseDecision("order")).toBe("order");
      const text = config().instructions("judge-readback");
      expect(text).toMatch(/^order:/m);
      expect(text).toMatch(/delet/i);
      expect(text).toMatch(/publish/i);
      expect(text).toMatch(/history/i);
      expect(text).toMatch(/decision/i);
    });
  });

  it("knows the judge's word for it", () => {
    expect(parseDecision("aside")).toBe("aside");
    expect(config().instructions("judge-readback")).toMatch(/^aside:/m);
  });

  it("keeps the confirmed read-back's own items when the owner gives a go-ahead on it", () => {
    mkdirSync(join(project, ".sieve", "state", "A"), { recursive: true });
    writeFileSync(readbackFile(), JSON.stringify({ pending: null, confirmed: [{ readback: "Read-back:\n1. Build the chain.\nConfirm?", owner: "yes", at: "2026-11-23T10:00:00.000Z" }] }));
    onPrompt(config(), join(project, ".sieve", "state", "A"), "Item 1 is half done; the tests come next.", "carry on", "2026-11-23T11:00:00.000Z", "confirm");
    expect(state().confirmed.at(-1)?.readback).toBe("Read-back:\n1. Build the chain.\nConfirm?");
  });

  // Found live, 2026-11-23: "confirmed. Also has all this been pushed to the monorepo?" was read as an answer, so the
  // owner's yes asked for a fresh read-back and every change stayed held.
  it("takes a yes with a separate question added as the yes, and tells the agent to answer the question too", () => {
    const folder = join(project, ".sieve", "state", "A");
    mkdirSync(folder, { recursive: true });
    const readback = "Read-back:\n1. Fix the ranking.\n2. Fix the judge.\nConfirm both?";
    const told = onPrompt(config(), folder, readback, "confirmed. Also has all this been pushed?", "2026-11-23T12:00:00.000Z", "confirm");
    expect(told).toContain("confirmed your read-back");
    expect(told).toMatch(/also asks something.*answer/i);
    expect(isPending(folder)).toBe(false);
  });

  // Found live, 2026-11-25: after a read-back, a message meant for another chat ("ironhand gauntlets armour 27. shes not
  // even wearing any gauntlets"), then "ignore that wrong chat", were judged "other", yet the agent was told each one
  // answered or approved something and to read back the owner's answers. The hold stays as for an answer; what the
  // agent is told is what the judge found: the message doesn't answer the read-back, which still waits.
  it("after a read-back, tells the agent a message the judge reads as unrelated doesn't answer it, and keeps the hold", () => {
    const readback = "Read-back:\n1. Accept the purpose.\n   Approving this will: accept it.\n2. Accept the scope.\nConfirm all?";
    for (const [n, words] of [
      ["A", "ironhand gauntlets armour 27.  shes not even wearing any gauntlets"],
      ["B", "ignore that wrong chat"],
      ["C", "thanks"],
      ["D", "npm warn deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported"],
    ] as const) {
      const folder = join(project, ".sieve", "state", n);
      mkdirSync(folder, { recursive: true });
      const told = onPrompt(config(), folder, readback, words, "2026-11-25T22:14:08.000Z", "other");
      expect(told).not.toMatch(/answers or approves|Start your reply with a line "Read-back:"/);
      expect(told).toMatch(/doesn't answer your read-back/);
      expect(told).toMatch(/still waits/);
      expect(isPending(folder)).toBe(true); // nothing it asks for changes files without a confirmed read-back
    }
  });

  it("still asks for a read-back after one when the judge reads the message as an answer, and when no judge decided", () => {
    const readback = "Read-back:\n1. Accept the purpose.\n2. Accept the scope.\nConfirm all?";
    for (const [n, decision] of [["E", "answer"], ["F", undefined]] as const) {
      const folder = join(project, ".sieve", "state", n);
      mkdirSync(folder, { recursive: true });
      const told = onPrompt(config(), folder, readback, "change item 2 to web UIs only", "2026-11-25T22:20:00.000Z", decision);
      expect(told).toContain("Read-back:");
      expect(told).not.toMatch(/doesn't answer your read-back/);
      expect(isPending(folder)).toBe(true);
    }
  });

  it("has judge instructions that say a separate question doesn't stop a yes confirming, but a question about an item does", () => {
    const text = config().instructions("judge-readback");
    expect(text).toMatch(/separate question/i);
    expect(text).toMatch(/about one of the items/i);
  });
});

// Found live, 2026-11-26 (owner, read-back r-43b46971: "this has to fucking stop we cant keep going like this"): while a
// later answer waited for its read-back, the hold stopped every change, so merging work the owner had already confirmed
// (the visual build's pull requests) waited too. The hold covers what the waiting answer is about; a call that names an
// item of a read-back the owner confirmed and that still stands is that confirmed work, and goes ahead.
describe("the hold while an answer waits, against work already confirmed", () => {
  const config = () => loadConfig(project, env);
  const folder = () => join(project, ".sieve", "state", "A");
  const CONFIRMED = "Read-back:\n1. Build the visual add-on.\n   Approving this will: add code.\n2. Merge #535 now.\n   Approving this will: merge it.\nConfirm?";
  const LATER = "Read-back:\n1. Keep #524 parked.\n2. Fix the misfire.\nConfirm?";
  const T1 = "2026-11-26T01:00:00.000Z";
  const setUp = () => {
    mkdirSync(folder(), { recursive: true });
    onPrompt(config(), folder(), CONFIRMED, "yes", T1, "confirm");
    onPrompt(config(), folder(), LATER, "524 confirmed parked", "2026-11-26T02:00:00.000Z", "answer");
    expect(isPending(folder())).toBe(true);
  };
  const bashCall = (command: string, description: string) => ({ command, description });

  it("lets through a call that names an item of a confirmed read-back still standing", () => {
    setUp();
    const merge = itemId("A", T1, 2);
    expect(onTool(config(), folder(), "Bash", bashCall("gh pr merge 535 --merge", `Merge #535 (item 2, ${merge})`))).toBeNull();
    const build = itemId("A", T1, 1);
    expect(onTool(config(), folder(), "Write", { file_path: "src/visual/diff.ts", content: "x", description: `part 2 of the build, ${build}` })).toBeNull();
  });

  it("still holds a call naming nothing confirmed, an id no confirmed read-back has, or only an item number", () => {
    setUp();
    expect(onTool(config(), folder(), "Bash", bashCall("gh pr merge 535 --merge", "Merge #535"))).toContain("Read-back:");
    expect(onTool(config(), folder(), "Bash", bashCall("gh pr merge 535 --merge", "Merge #535 (r-deadbeef)"))).toContain("Read-back:");
    expect(onTool(config(), folder(), "Bash", bashCall("gh pr merge 535 --merge", "Merge #535 (item 2)"))).toContain("Read-back:");
    expect(onTool(config(), folder(), "Edit", EDIT.tool_input)).toContain("Read-back:");
  });

  it("holds a call naming an item of a read-back that no longer stands", () => {
    setUp();
    const merge = itemId("A", T1, 2);
    const file = join(folder(), "readback.json");
    const state = JSON.parse(readFileSync(file, "utf8"));
    state.confirmed[0].ended = "2026-11-26T01:30:00.000Z";
    state.confirmed[0].ended_why = "withdrawn";
    writeFileSync(file, JSON.stringify(state));
    expect(onTool(config(), folder(), "Bash", bashCall("gh pr merge 535 --merge", `Merge #535 (${merge})`))).toContain("Read-back:");
  });

  it("lets `git fetch` through: it changes no file the read-back is about", () => {
    setUp();
    expect(onTool(config(), folder(), "Bash", bashCall("git fetch -q origin", "Fetch"))).toBeNull();
    expect(onTool(config(), folder(), "Bash", bashCall("git fetch -q origin && git merge origin/main", "Fetch and merge"))).toContain("Read-back:");
  });
});

// Found live, 2026-11-26: "ah its that one leave it parked until after all the visual work is done" (after a read-back
// to merge #524) and "this has to fucking stop we cant keep going like this" (after a read-back the owner wanted done)
// each asked for yet another read-back. Putting something off approves and changes nothing; a complaint about being
// asked again that changes nothing is a yes.
describe("what the judge is told about putting off, and about complaints at being asked again", () => {
  const text = () => loadConfig(project, env).instructions("judge-readback");
  it("puts off without approving anything as aside, not answer", () => {
    expect(text()).toMatch(/puts it off|put off/i);
    expect(text()).toMatch(/leave it parked/);
    expect(text()).not.toMatch(/putting off one of its items \("park item 2"\) changes what was read back, so it is answer/);
  });
  it("takes a complaint about being asked again, changing nothing, as confirm, and one about the content as answer", () => {
    expect(text()).toMatch(/this has to stop/);
    expect(text()).toMatch(/about what was proposed .*is answer|disputes .*answer/i);
  });
});

describe("which project the hook works for", () => {
  it("uses SIEVE_PROJECT over CLAUDE_PROJECT_DIR, for sessions that start one folder above the project", async () => {
    const above = mkdtempSync(join(tmpdir(), "sieve-above-"));
    try {
      env = { ...env, CLAUDE_PROJECT_DIR: above, SIEVE_PROJECT: project };
      agentSaid(QUESTIONS);
      await say("yes go ahead");
      expect(() => readFileSync(join(project, ".sieve", "state", "A", "readback.json"), "utf8")).not.toThrow();
      expect(() => readFileSync(join(above, ".sieve", "state", "A", "readback.json"), "utf8")).toThrow();
    } finally {
      rmSync(above, { recursive: true, force: true });
    }
  });
});
