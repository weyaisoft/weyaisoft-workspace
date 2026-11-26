// Rules that stop the failings found on 2026-11-23 (owner: "there needs to be new rules and enforcement to prevent
// these failings"): most of a day's changes were tied to no approved item, because a change was tied only when the
// agent named its item before each edit; faults fixed without asking had nothing to tie to; and work was called done
// once its tests passed, without its records being checked. Now:
// - reason_per_commit: a commit's untied changes take the item or open commitment the commit (or the agent's words
//   before it) names, in the change record and in SemAtlas's links; a commit naming neither is stopped.
// - merge_when_clean: gh pr merge is stopped until the pull request's records are clean.
// - done_means_checked: a reply saying work is done is sent back while the session's records since the last clean
//   check aren't clean; once per reply.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLinks } from "../src/atlas/map.js";
import { itemId } from "../src/ids.js";
import { loadConfig } from "../src/config.js";
import { handle } from "../src/hook.js";
import { readChanges, readLinks } from "../src/parts/changes.js";
import { type Change } from "../src/parts/changes.js";
import { addCommitment, checkRecords, commitScope, holdsWork, mergeCall, messageFiles, prTarget, reportLines, tieOld } from "../src/parts/records.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const session = () => join(root(), "R");

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
  });

const base = () => ({ session_id: "R", cwd: project, transcript_path: transcript });
const pre = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env);
const post = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env);
const stop = (reply: string, active = false) =>
  handle({ hook_event_name: "Stop", ...base(), last_assistant_message: reply, stop_hook_active: active }, env, undefined, { foreground: true });

const denied = (out: Record<string, unknown>) =>
  (out.hookSpecificOutput as { permissionDecision?: string; permissionDecisionReason?: string } | undefined)?.permissionDecision === "deny"
    ? String((out.hookSpecificOutput as { permissionDecisionReason?: string }).permissionDecisionReason)
    : null;

/** A call that runs `act` between its before and after hooks; the before hook's answer is returned. */
async function call(tool: string, id: string, input: object, act: () => void): Promise<Record<string, unknown>> {
  const out = await pre(tool, id, input);
  if (denied(out)) return out;
  act();
  await post(tool, id, input);
  return out;
}
const write = (path: string, text: string) => writeFileSync(join(project, path), text);
const edit = (id: string, path: string, text: string) => call("Edit", id, { file_path: join(project, path), old_string: "x", new_string: "y" }, () => write(path, text));
const commit = (id: string, message: string) =>
  call("Bash", id, { command: `git add -A && git commit -m "${message}"` }, () => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  });

function confirmed(readback: string): void {
  mkdirSync(session(), { recursive: true });
  writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at: "2026-11-23T10:00:00.000Z" }] }));
}
function agentSaid(text: string): void {
  writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } })}\n`);
}
/** Transcript lines, in order: the owner's message, the agent's text, the end of a Stop (Claude Code's summary of its
 * Stop hooks), or a background task's notice that started a turn while the agent was idle. */
type Line = { owner: string } | { agent: string } | { stopped: true } | { notice: string };
function transcriptOf(...lines: Line[]): void {
  const entry = (l: Line) =>
    "owner" in l
      ? { type: "user", message: { role: "user", content: l.owner } }
      : "agent" in l
        ? { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: l.agent }] } }
        : "stopped" in l
          ? { type: "system", subtype: "stop_hook_summary", hookCount: 1, preventedContinuation: false }
          : { type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: `<task-notification>\n<task-id>${l.notice}</task-id>\n<status>completed</status>\n</task-notification>` } };
  writeFileSync(transcript, lines.map((l) => `${JSON.stringify(entry(l))}\n`).join(""));
}
function commitment(id: string, text: string, status = "outstanding"): void {
  mkdirSync(join(root(), "buckets"), { recursive: true });
  const item = { id, text, status, who: "agent", source: { session: "R", role: "owner", at: "2026-11-23T09:00:00.000Z" }, history: [] };
  writeFileSync(join(root(), "buckets", "commitments_tasks.json"), JSON.stringify({ items: [item] }));
}
const changes = () => readChanges(root()).filter((c) => !c.note);

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sieve-records-"));
  project = join(repo, "proj");
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home") };
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({
      parts: { PreToolUse: ["readback", "records", "changes"], PostToolUse: ["record", "changes"], PostToolUseFailure: ["record", "changes"] },
      foreground: { Stop: ["records"] },
    }),
  );
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ atlas: { enabled: true } }));
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  write("a.ts", "export function a(n: number): number {\n  return n + 1;\n}\n");
  write("b.ts", "export function b(n: number): number {\n  return n * 2;\n}\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("a commit ties its changes to the item or commitment it names", () => {
  it("ties an untied change to the approved item the commit message names, in the record and in SemAtlas", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await edit("e1", "a.ts", "export function a(n: number): number {\n  return n + 2;\n}\n");
    expect(changes()[0]?.for).toMatchObject({ how: "unnamed", items: [] });
    expect(denied(await commit("g1", "The setting (item 2)"))).toBeNull();
    expect(changes()[0]?.for).toMatchObject({ how: "commit", items: [{ number: 2, text: "The setting: yes." }] });
    const [link] = readLinks(root());
    expect(link?.items.map((i) => i.number)).toEqual([2]);
    expect(link?.without_item).toBeUndefined();
    // SemAtlas's link names the item by its lasting id; its words are the change record's (above).
    const refs = Object.values(loadLinks(root())).flat().filter((r) => r.change === "e1");
    expect(refs.length).toBeGreaterThan(0);
    expect([...new Set(refs.map((r) => r.item))]).toEqual([itemId("R", "2026-11-23T10:00:00.000Z", 2)]);
  });

  it("ties to an open commitment the agent's words before the commit name, with no read-back at all", async () => {
    commitment("c-0a1b2c3d", "Fix the stale link");
    await edit("e2", "b.ts", "export function b(n: number): number {\n  return n * 3;\n}\n");
    agentSaid("Committing the fix for c-0a1b2c3d.");
    expect(denied(await commit("g2", "Fix the link"))).toBeNull();
    expect(changes()[0]?.for).toMatchObject({ how: "commit", items: [{ kind: "commitment", id: "c-0a1b2c3d", text: "Fix the stale link" }] });
  });
});

describe("reason_per_commit: a commit whose changes have no reason is stopped", () => {
  // Found live 2026-11-24 (three agents' commits): a message given in a file, `git commit -F <file>`, was never read,
  // so a commit naming its reason there was stopped as naming none.
  it("reads a message given in a file (-F, --file, --file=), relative to the command's folder", async () => {
    commitment("c-0a1b2c3d", "Fix the stale link");
    const msg = join(repo, "msg.txt");
    writeFileSync(msg, "Fix the link\n\nThe stale link (c-0a1b2c3d).\n");
    await edit("f1", "a.ts", "export function a(n: number): number {\n  return n + 41;\n}\n");
    const byFile = (id: string, command: string) =>
      call("Bash", id, { command }, () => {
        git("add", "-A");
        git("commit", "-q", "-F", msg);
      });
    expect(denied(await byFile("gf1", `git add -A && git commit -F ${msg.replace(/\\/g, "/")}`))).toBeNull();
    expect(changes().find((c) => c.id === "f1")?.for).toMatchObject({ how: "commit", items: [{ id: "c-0a1b2c3d" }] });
    await edit("f2", "b.ts", "export function b(n: number): number {\n  return n * 41;\n}\n");
    expect(denied(await byFile("gf2", `cd ${repo.replace(/\\/g, "/")} && git commit --file=msg.txt`))).toBeNull();
    await edit("f3", "a.ts", "export function a(n: number): number {\n  return n + 42;\n}\n");
    expect(denied(await byFile("gf3", `git commit -a --file "${msg.replace(/\\/g, "/")}"`))).toBeNull();
  });

  it("still stops a commit whose message file names no reason, or doesn't exist", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    const msg = join(repo, "tidy.txt");
    writeFileSync(msg, "Tidy\n");
    await edit("f4", "a.ts", "export function a(n: number): number {\n  return n + 43;\n}\n");
    expect(denied(await call("Bash", "gf4", { command: `git commit -F ${msg.replace(/\\/g, "/")}` }, () => {}))).toContain("reason_per_commit");
    expect(denied(await call("Bash", "gf5", { command: "git commit -F no-such-file.txt" }, () => {}))).toContain("reason_per_commit");
  });

  it("finds message files in other spellings, and only in the commit's own part of the command", () => {
    const dir = mkdtempSync(join(tmpdir(), "sieve-msgfile-"));
    try {
      writeFileSync(join(dir, "m one.txt"), "one");
      writeFileSync(join(dir, "m2.txt"), "two");
      writeFileSync(join(dir, "pat.txt"), "not a message");
      const at = (cmd: string) => cmd.indexOf("git");
      const read = (cmd: string) => messageFiles(cmd, dir, at(cmd));
      expect(read(`git commit -aF m2.txt`)).toEqual(["two"]);
      expect(read(`git commit -Fm2.txt`)).toEqual(["two"]);
      expect(read(`git commit --file 'm one.txt'`)).toEqual(["one"]);
      expect(read(`git commit -m "a && b" -F m2.txt`)).toEqual(["two"]);
      expect(read(`git commit -m x && grep -F pat.txt log`)).toEqual([]);
      expect(read(`git commit -F - <<'EOF'\nmsg\nEOF`)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stops it, naming the files and the ways to give a reason", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await edit("e3", "a.ts", "export function a(n: number): number {\n  return n + 3;\n}\n");
    const reason = denied(await commit("g3", "Tidy"));
    expect(reason).toContain("reason_per_commit");
    expect(reason).toContain("a.ts");
    expect(reason).toContain("sieve commitment add");
    expect(readLinks(root())).toEqual([]);
  });

  it("doesn't take a commitment that is no longer open, or an item the read-back doesn't approve", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    commitment("c-0a1b2c3d", "Fix the stale link", "completed");
    await edit("e4", "a.ts", "export function a(n: number): number {\n  return n + 4;\n}\n");
    const reason = denied(await commit("g4", "Fix (c-0a1b2c3d, item 7)"));
    expect(reason).toContain("reason_per_commit");
    // What it named is said, with why it doesn't count, not dropped (found live, 2026-11-24).
    expect(reason).toMatch(/item 7, which no open read-back approves/);
    expect(reason).toMatch(/c-0a1b2c3d, which isn't an open commitment/);
  });

  // Found live, 2026-11-24 (00:03:46): a commit was said to name c-05b5104c, which came from the agent's reply of the
  // day before, not from the commit; the commit itself named "item 5", which no open read-back had, and it was dropped.
  it("takes no reason from the agent's words of an earlier turn, ended by a Stop or begun by a task's notice", async () => {
    commitment("c-0a1b2c3d", "Fix the stale link");
    await edit("e4b", "a.ts", "export function a(n: number): number {\n  return n + 44;\n}\n");
    transcriptOf({ owner: "fix the link" }, { agent: "The guard is filed as open commitment c-0a1b2c3d." }, { stopped: true }, { owner: "and the tidy-up?" });
    expect(denied(await commit("g4b", "Tidy"))).toContain("reason_per_commit");
    transcriptOf({ owner: "fix the link" }, { agent: "Working on c-0a1b2c3d now." }, { stopped: true }, { notice: "b7" });
    expect(denied(await commit("g4c", "Tidy"))).toContain("reason_per_commit");
    // The words of this turn still count, and so does a message file.
    transcriptOf({ owner: "fix the link" }, { agent: "Earlier words." }, { stopped: true }, { notice: "b8" }, { agent: "Committing the fix for c-0a1b2c3d." });
    expect(denied(await commit("g4d", "Fix the link"))).toBeNull();
  });

  it("ties nothing after the commit to what an earlier turn's words named", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    commitment("c-0a1b2c3d", "Fix the stale link");
    await edit("e4e", "a.ts", "export function a(n: number): number {\n  return n + 45;\n}\n");
    // The agent wrote nothing in this turn before the commit: its last words are the earlier turn's.
    transcriptOf({ owner: "go" }, { agent: "Filed as c-0a1b2c3d; it waits." }, { stopped: true }, { notice: "b9" });
    expect(denied(await commit("g4e", "Redis (item 1)"))).toBeNull();
    const link = readLinks(root()).find((l) => l.changes.includes("e4e"));
    expect(link?.items.map((i) => i.kind ?? `item ${i.number}`)).toEqual(["item 1"]);
  });

  it("says when a commit names an item the read-back doesn't have beside one it does, and lets it through", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await edit("e4f", "a.ts", "export function a(n: number): number {\n  return n + 46;\n}\n");
    const out = await commit("g4f", "Redis (item 1; item 9)");
    expect(denied(out)).toBeNull();
    expect(String(out.systemMessage ?? "")).toMatch(/item 9, which no open read-back approves/);
  });

  // Found live 2026-11-24, over and over: "the #491 pull call", "Review of #498:", "#491 moved the bin" were each said
  // to name an item no read-back approves. A bare "#N" that no read-back has as an item is a pull request or issue
  // number (GitHub's way of naming them), not a stray item; "item 9" naming a missing item is still said.
  it("doesn't call a bare #N a stray item when no read-back has that item: it names a pull request or an issue", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await edit("e4g", "a.ts", "export function a(n: number): number {\n  return n + 47;\n}\n");
    const out = await commit("g4g", "Redis (item 1): the #491 pull call missed it\n\n#498 moved the bin; review of #502 follows");
    expect(denied(out)).toBeNull();
    expect(String(out.systemMessage ?? "")).not.toMatch(/which no open read-back approves/);
    const link = readLinks(root()).find((l) => l.changes.includes("e4g"));
    expect(link?.items.map((i) => `item ${i.number}`)).toEqual(["item 1"]);
  });

  it("but a bare #N that a read-back has as an item still names it", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await edit("e4h", "a.ts", "export function a(n: number): number {\n  return n + 48;\n}\n");
    expect(denied(await commit("g4h", "The setting: #2"))).toBeNull();
    const link = readLinks(root()).find((l) => l.changes.includes("e4h"));
    expect(link?.items.map((i) => `item ${i.number}`)).toEqual(["item 2"]);
  });

  it("lets through a commit that names its reason, and one in a repo with nothing uncommitted of the session's", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    await edit("e5", "a.ts", "export function a(n: number): number {\n  return n + 5;\n}\n");
    expect(denied(await commit("g5", "Redis (item 1)"))).toBeNull();
    expect(denied(await pre("Bash", "g6", { command: "git commit --allow-empty -m nothing" }))).toBeNull();
  });

  it("doesn't tie work to a read-back's only item unasked: the change waits, and a commit naming nothing is stopped (2026-11-23)", async () => {
    confirmed("Read-back:\n1. Create the .env for the npm token.");
    await edit("e5b", "a.ts", "export function a(n: number): number {\n  return n + 55;\n}\n");
    expect(changes()[0]?.for).toMatchObject({ how: "unnamed", items: [] });
    expect(denied(await commit("g5b", "Fix the hook"))).toContain("every commit names its reason");
  });

  it("stops a commit naming its reason when a change was tied as it was made but the commit names nothing", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    agentSaid("Item 2: the setting.");
    await edit("e5c", "a.ts", "export function a(n: number): number {\n  return n + 56;\n}\n");
    expect(changes()[0]?.for?.items.map((i) => i.number)).toEqual([2]);
    agentSaid("Committing.");
    expect(denied(await commit("g5c", "Tidy"))).toContain("made for item 2");
  });

  it("doesn't count a change put back since, nor changes recorded before the rule went live", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    const before = readFileSync(join(project, "a.ts"), "utf8");
    await edit("e7", "a.ts", "export function a(n: number): number {\n  return 0;\n}\n");
    await edit("e8", "a.ts", before);
    expect(denied(await pre("Bash", "g7", { command: "git commit -am x" }))).toBeNull();
    await edit("e9", "b.ts", "export function b(n: number): number {\n  return 9;\n}\n");
    writeFileSync(join(root(), "records-baseline.json"), JSON.stringify({ at: new Date(Date.now() + 1000).toISOString() }));
    expect(denied(await pre("Bash", "g8", { command: "git commit -am x" }))).toBeNull();
  });
});

describe("the records check", () => {
  it("finds a commit made outside any recorded call, and is clean for commits whose changes have reasons and links", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    await edit("e10", "a.ts", "export function a(n: number): number {\n  return n + 10;\n}\n");
    await commit("g10", "Redis (item 1)");
    const recorded = git("rev-parse", "HEAD").trim();
    const config = loadConfig(project, env);
    expect(checkRecords(config, root(), commitScope(config, root(), [recorded], project)).clean).toBe(true);
    write("b.ts", "unrecorded\n");
    git("commit", "-qam", "outside");
    const outside = git("rev-parse", "HEAD").trim();
    const report = checkRecords(config, root(), commitScope(config, root(), [recorded, outside], project));
    expect(report.clean).toBe(false);
    expect(report.problems.join("\n")).toContain(`${outside.slice(0, 8)} (outside) has no record`);
  });

  // Found live, 2026-11-24: commit 6c562925 named "c-bd762203; item 5", and the report said it "named no approved item".
  it("says what a commit named when some of its changes aren't tied to it, not that it named nothing", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    agentSaid("Item 2: the setting.");
    await edit("u1", "a.ts", "export function a(n: number): number {\n  return n + 61;\n}\n");
    agentSaid("A tidy-up along the way.");
    await edit("u2", "b.ts", "export function b(n: number): number {\n  return n * 61;\n}\n");
    // No judge: by rule, only the changes to the files already tied to item 2 take it (changes.ts commitTies).
    expect(denied(await commit("gu", "The setting (item 2)"))).toBeNull();
    const sha = git("rev-parse", "HEAD").trim();
    const config = loadConfig(project, env);
    const report = checkRecords(config, root(), commitScope(config, root(), [sha], project));
    const problem = report.problems.find((p) => p.includes("change u2 "));
    expect(problem).toBeDefined();
    expect(problem).not.toMatch(/named no approved item/);
    expect(problem).toMatch(/names item 2/);
    expect(problem).toMatch(/isn't tied to it/);
    expect(problem).not.toContain("change u1 ");
  });

  it("says what a commit named that no read-back approves, when that is why its change has no reason", async () => {
    const config = loadConfig(project, env);
    mkdirSync(root(), { recursive: true });
    const change = { id: "u3", at: "2026-11-24T00:00:00.000Z", session: "R", tool: "Edit", files: [{ path: "a.ts" }], diff: "+x" } as unknown as Change;
    writeFileSync(join(root(), "links.jsonl"), `${JSON.stringify({ at: change.at, session: "R", commit: "f".repeat(40), subject: "Tidy (item 5)", files: ["a.ts"], items: [], changes: ["u3"], without_item: 1, note: "names item 5, which no open read-back approves" })}\n`);
    const report = checkRecords(config, root(), { label: "x", committed: [change], unrecorded: [], uncommitted: [], outside: [] });
    expect(report.problems.join("\n")).toMatch(/names item 5, which no open read-back approves/);
  });

  it("says what SemAtlas has ids for, not that a change to a document touched code", async () => {
    confirmed("Read-back:\n1. The notes: yes.");
    write("notes.md", "# Notes\n");
    await call("Write", "e18", { file_path: join(project, "notes.md"), content: "# Notes\n" }, () => write("notes.md", "# Notes\n\nMore.\n"));
    await commit("g18", "Notes (item 1)");
    const config = loadConfig(project, env);
    const head = reportLines(checkRecords(config, root(), commitScope(config, root(), [git("rev-parse", "HEAD").trim()], project)))[0] ?? "";
    expect(head).not.toContain("touched code");
    expect(head).toContain("1 with SemAtlas ids, 1 of them linked");
  });

  it("files an open commitment from the command line, which a commit can then name", async () => {
    const id = addCommitment(root(), "Fix the fault found in the merge check", "2026-11-23T12:00:00.000Z");
    expect(id).toMatch(/^c-[0-9a-f]{8}$/);
    await edit("e11", "a.ts", "export function a(n: number): number {\n  return n + 11;\n}\n");
    expect(denied(await commit("g11", `Fix the fault (${id})`))).toBeNull();
    expect(changes()[0]?.for?.items[0]).toMatchObject({ kind: "commitment", id });
  });
});

describe("commits recorded before the rules tie by their messages", () => {
  // Commits made the way they were before the rules: the commit rule off, so a commit naming nothing goes through.
  beforeEach(() => writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "reason_per_commit", enabled: false }] })));

  /** A commit recorded the way it was before commits tied anything: its line in links.jsonl has no ties. */
  async function oldCommit(id: string, file: string, text: string, message: string): Promise<void> {
    await edit(`e-${id}`, file, text);
    await commit(id, message);
    const path = join(root(), "links.jsonl");
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    for (const l of lines) delete l.tied;
    writeFileSync(path, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  }

  it("ties an old commit's untied changes to the item its message names, of the read-back open when it was made", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await oldCommit("o1", "a.ts", "export function a(n: number): number {\n  return n + 21;\n}\n", "The setting (item 2)");
    expect(changes()[0]?.for?.items ?? []).toEqual([]);
    const config = loadConfig(project, env);
    expect(tieOld(config, root(), project)).toEqual({ commits: 1, changes: 1, untied: 0 });
    expect(changes()[0]?.for).toMatchObject({ how: "commit message, tied later", items: [{ number: 2, text: "The setting: yes." }] });
    // How it was tied is the change record's (above); SemAtlas's link names the item and the change.
    expect(Object.values(loadLinks(root())).flat().some((r) => r.change === "e-o1" && r.item === itemId("R", "2026-11-23T10:00:00.000Z", 2))).toBe(true);
    // Run again: nothing more to tie.
    expect(tieOld(config, root(), project)).toEqual({ commits: 0, changes: 0, untied: 0 });
  });

  it("leaves untied what the message doesn't name, or names but the read-back open then doesn't approve", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await oldCommit("o2", "a.ts", "export function a(n: number): number {\n  return n + 22;\n}\n", "Tidy (item 7)");
    // The owner withdrew the read-back after that commit and before the next (a confirmed read-back ends only when
    // replaced or withdrawn: owner, 2026-11-23).
    const state = JSON.parse(readFileSync(join(session(), "readback.json"), "utf8"));
    state.confirmed[0].ended = new Date().toISOString();
    state.confirmed[0].ended_why = "withdrawn";
    writeFileSync(join(session(), "readback.json"), JSON.stringify(state));
    await oldCommit("o3", "b.ts", "export function b(n: number): number {\n  return n * 23;\n}\n", "The setting (item 2)");
    expect(tieOld(loadConfig(project, env), root(), project)).toEqual({ commits: 0, changes: 0, untied: 0 });
    expect(changes().every((c) => !c.for?.items.length)).toBe(true);
  });
});

describe("old silent ties to a read-back's only item", () => {
  /** A change recorded the way it was before 2026-11-23: tied to the read-back's only item, and linked in SemAtlas. */
  function oldTie(id: string, file: string): void {
    mkdirSync(session(), { recursive: true });
    const items = [{ number: 1, text: "Create the .env for the npm token." }];
    const units = [{ id: `u-${id}`, kind: "file", name: file, path: file }];
    const line = { at: new Date().toISOString(), id, tool: "Bash", ok: true, input: "git pull", before: "x", after: "y", files: [{ path: file, status: "M" }], diff: "+x", for: { readback_at: "2026-11-21T22:04:13.135Z", how: "only item", items }, units };
    writeFileSync(join(session(), "changes.jsonl"), `${JSON.stringify(line)}\n`, { flag: "a" });
    const path = join(root(), "atlas", "links.json");
    mkdirSync(join(root(), "atlas"), { recursive: true });
    let all: { ids: Record<string, unknown[]> } = { ids: {} };
    try {
      all = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      // first link
    }
    all.ids[`u-${id}`] = [{ session: "R", change: id, tool: "Bash", at: line.at, readback_at: line.for.readback_at, how: "only item", items }];
    writeFileSync(path, JSON.stringify({ schema: "sieve-atlas/1", ...all }));
  }

  it("drops those on changes no commit carried, from the record and SemAtlas, and keeps a carried one's", async () => {
    oldTie("pull1", "a.ts");
    oldTie("kept1", "b.ts");
    writeFileSync(join(root(), "links.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), session: "R", commit: "abc", subject: "kept", files: ["b.ts"], items: [], changes: ["kept1"] })}\n`);
    tieOld(loadConfig(project, env), root(), project);
    const byId = new Map(changes().map((c) => [c.id, c]));
    expect(byId.get("pull1")?.for).toMatchObject({ how: "untied: a read-back's only item, carried by no commit", items: [] });
    expect(byId.get("kept1")?.for?.items.map((i) => i.number)).toEqual([1]);
    const refs = Object.values(loadLinks(root())).flat();
    expect(refs.some((r) => r.change === "pull1")).toBe(false);
    expect(refs.some((r) => r.change === "kept1")).toBe(true);
  });
});

describe("whether a commit holds a change's work", () => {
  const change = (diff: string) => ({ diff }) as Change;
  it("needs most of the change's lines in the commit's own diff, not a few shared ones (found live: 3 of 223)", () => {
    const work = change("@@\n+  const alpha = 1;\n+  const beta = 2;\n+  const gamma = 3;\n+  mkdirSync(folder);");
    expect(holdsWork(work, "@@\n+  const alpha = 1;\n+  const beta = 2;\n+  const gamma = 3;\n+  mkdirSync(folder);")).toBe(true);
    // Edited again before its commit: three of its four lines are there.
    expect(holdsWork(work, "@@\n+  const alpha = 1;\n+  const beta = 2;\n+  const gamma = 9;\n+  mkdirSync(folder);")).toBe(true);
    // Half isn't most.
    expect(holdsWork(work, "@@\n+  const alpha = 1;\n+  const beta = 2;")).toBe(false);
    expect(holdsWork(work, "@@\n+  mkdirSync(folder);\n+  const other = 4;")).toBe(false);
    // A change that only took lines out: most of them taken out in the commit too.
    expect(holdsWork(change("@@\n-  old();\n-  older();"), "@@\n-  old();\n-  older();")).toBe(true);
    expect(holdsWork(change("@@\n-  old();\n-  older();"), "@@\n+  old();")).toBe(false);
  });
});

describe("which pull request a merge names", () => {
  it("takes the first argument that isn't an option, an option's value or a redirection (found live, 2026-11-23: 2>&1 read as #2)", () => {
    expect(prTarget("gh pr merge 449 --merge 2>&1 | tail -2")).toBe("449");
    expect(prTarget("cd x && gh pr merge --squash #12")).toBe("12");
    expect(prTarget("gh pr merge https://github.com/o/r/pull/31 --merge")).toBe("https://github.com/o/r/pull/31");
    expect(prTarget(`gh pr merge -t "fix 5" --body-file notes.md 7`)).toBe("7");
    expect(prTarget("gh pr merge feature/x --merge")).toBe("feature/x");
    expect(prTarget("gh pr merge --merge 2>&1")).toBeNull();
    expect(prTarget("gh pr merge")).toBeNull();
  });

  // Found live, 2026-11-26: merge_when_clean stopped `gh pr merge 564`, and the merge went through GitHub's REST API
  // instead (`gh api -X PUT repos/o/r/pulls/564/merge`), which the rule didn't see.
  it("a merge through GitHub's API is a merge, and names its pull request", () => {
    const config = loadConfig(project, env);
    const merge = { test: (command: string) => mergeCall(config, command, project) !== null };
    expect(merge.test("gh pr merge 5 --merge")).toBe(true);
    // Quoted text naming it isn't a merge: only the command's own words calling the API count.
    expect(merge.test(`git commit -m "use gh api -X PUT repos/o/r/pulls/5/merge"`)).toBe(false);
    expect(merge.test(`echo "curl -X PUT .../pulls/5/merge"`)).toBe(false);
    for (const command of [
      "gh api -X PUT repos/weyaisoft/weyaisoft-workspace/pulls/564/merge -f merge_method=merge",
      "gh api --method PUT /repos/o/r/pulls/12/merge",
      "gh api repos/o/r/pulls/12/merge --method=PUT -f sha=abc",
      "curl -s -X PUT -H \"Authorization: Bearer $GITHUB_TOKEN\" https://api.github.com/repos/o/r/pulls/9/merge",
      "gh pr ready 564 && gh api -XPUT repos/o/r/pulls/564/merge",
      "gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"X\"}) { clientMutationId } }'",
    ]) expect(merge.test(command), command).toBe(true);
    for (const command of [
      "gh api repos/o/r/pulls/564/merge",
      "gh api repos/o/r/pulls/564 --jq .merged",
      "gh api -X PUT repos/o/r/pulls/564/requested_reviewers",
      "gh pr view 564 --json mergeable",
    ]) expect(merge.test(command), command).toBe(false);
    expect(prTarget("gh api -X PUT repos/o/r/pulls/564/merge -f merge_method=merge")).toBe("564");
    expect(prTarget("curl -X PUT https://api.github.com/repos/o/r/pulls/9/merge")).toBe("9");
  });
});

describe("merge_when_clean: no merge until the pull request's records are clean", () => {
  beforeEach(() => {
    const origin = join(repo, "..", `${repo.split(/[\\/]/).pop()}-origin.git`);
    execFileSync("git", ["init", "-q", "--bare", origin], { windowsHide: true });
    git("remote", "add", "origin", origin);
    git("push", "-q", "origin", "main");
    git("fetch", "-q", "origin");
    git("checkout", "-q", "-b", "work");
  });

  it("lets the merge through when every commit of the branch is recorded with reasons", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    await edit("e12", "a.ts", "export function a(n: number): number {\n  return n + 12;\n}\n");
    await commit("g12", "Redis (item 1)");
    expect(denied(await pre("Bash", "m1", { command: `cd ${project} && gh pr merge 1 --merge` }))).toBeNull();
  });

  it("reads a merge or a commit only from the command itself, not from words in quotes or a heredoc (found live, 2026-11-23)", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await edit("e19", "a.ts", "export function a(n: number): number {\n  return n + 19;\n}\n");
    expect(denied(await pre("Bash", "q1", { command: `sieve commitment add "a fault in gh pr merge and git commit"` }))).toBeNull();
    expect(denied(await pre("Bash", "q2", { command: `cat > notes.txt <<'EOF'\nthen gh pr merge 3, then git commit -am x\nEOF` }))).toBeNull();
    expect(denied(await pre("Bash", "q3", { command: `echo 'git commit -am x'` }))).toBeNull();
    // A real commit with a heredoc message is still read as one, and its message still names the reason.
    expect(denied(await pre("Bash", "q4", { command: `git commit -F - <<'EOF'\nTidy\nEOF` }))).toContain("reason_per_commit");
    expect(denied(await pre("Bash", "q5", { command: `git commit -F - <<'EOF'\nThe setting (item 2)\nEOF` }))).toBeNull();
  });

  it("stops it while a commit of the branch has no record", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    await edit("e13", "a.ts", "export function a(n: number): number {\n  return n + 13;\n}\n");
    await commit("g13", "Redis (item 1)");
    write("b.ts", "unrecorded\n");
    git("commit", "-qam", "outside");
    const reason = denied(await pre("Bash", "m2", { command: `cd ${project} && gh pr merge 1 --merge` }));
    expect(reason).toContain("merge_when_clean");
    expect(reason).toContain("(outside) has no record");
  });
});

describe("done_means_checked: a reply saying it's done is sent back until the records are clean", () => {
  it("sends back a done claim while the session's work is uncommitted, once per reply", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    await edit("e14", "a.ts", "export function a(n: number): number {\n  return n + 14;\n}\n");
    const out = await stop("Redis is done.");
    expect(out.decision).toBe("block");
    expect(String(out.reason)).toContain("done_means_checked");
    expect(String(out.reason)).toContain("a.ts");
    const again = await stop("Redis is done.", true);
    expect(again.decision).toBeUndefined();
    expect(String(again.systemMessage)).toContain("done_means_checked");
  });

  // Found live, 2026-11-24 (00:24:06, 00:54:07, 01:12:56): turns begun by a background agent's notice were sent back
  // over a sentence written the day before, since the reply was read from the owner's last message.
  it("reads only this turn's words: not a claim made before the last Stop, nor before a task's notice began the turn", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    await edit("e14b", "a.ts", "export function a(n: number): number {\n  return n + 18;\n}\n");
    const now = "The background agent finished; its report is next to read.";
    transcriptOf({ owner: "go" }, { agent: "Redis is done." }, { stopped: true }, { notice: "a1" }, { agent: now });
    expect((await stop(now)).decision).toBeUndefined();
    // A Stop's end alone marks the turn (a send-back, then words that claim nothing).
    const after = "Those files are the agents' work, still in their own copies.";
    transcriptOf({ owner: "go" }, { agent: "All of it is finished." }, { stopped: true }, { agent: after });
    expect((await stop(after)).decision).toBeUndefined();
    // A notice alone marks it too, with no Stop summary written.
    transcriptOf({ owner: "go" }, { agent: "It's complete and merged." }, { notice: "a2" }, { agent: now });
    expect((await stop(now)).decision).toBeUndefined();
    // A claim made in the turn the notice began is still read.
    const claim = "The fix is done and merged.";
    transcriptOf({ owner: "go" }, { agent: "Working." }, { stopped: true }, { notice: "a3" }, { agent: claim });
    const out = await stop(claim);
    expect(out.decision).toBe("block");
    expect(String(out.reason)).toContain(claim);
  });

  it("lets a reply through that claims nothing, or asks", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    await edit("e15", "a.ts", "export function a(n: number): number {\n  return n + 15;\n}\n");
    expect((await stop("Redis is half way; the setting is next.")).decision).toBeUndefined();
    expect((await stop("Is it done?")).decision).toBeUndefined();
  });

  it("lets the claim through once the work is committed with its reasons, and keeps that clean point", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    await edit("e16", "a.ts", "export function a(n: number): number {\n  return n + 16;\n}\n");
    await commit("g16", "Redis (item 1)");
    expect((await stop("Redis is done.")).decision).toBeUndefined();
    expect((await stop("All done.")).decision).toBeUndefined();
  });

  it("doesn't call a pull 'committed outside' because a later commit touched the same file (found live, 2026-11-23)", async () => {
    confirmed("Read-back:\n1. Redis: yes.");
    // A pull brings a commit made an hour before (GitHub's merge), changing a.ts.
    await call("Bash", "p1", { command: "git pull" }, () => {
      write("a.ts", "export function a(n: number): number {\n  return n + 30;\n}\n");
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qam", "pulled"], {
        cwd: repo,
        windowsHide: true,
        env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - 3600_000).toISOString(), GIT_AUTHOR_DATE: new Date(Date.now() - 3600_000).toISOString() },
      });
    });
    // Later, another merge changes other lines of the same file.
    write("a.ts", "export function a(n: number): number {\n  return n + 31;\n}\n");
    git("commit", "-qam", "a later merge");
    expect((await stop("Redis is done.")).decision).toBeUndefined();
  });

  it("sends back a done claim when a change of the session was committed with no reason", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await edit("e17", "a.ts", "export function a(n: number): number {\n  return n + 17;\n}\n");
    // committed outside the hooks' stop (the harness runs the tool even when it is denied, as a sub-agent's might)
    await pre("Bash", "g17", { command: "git commit -am x" });
    git("commit", "-qam", "x");
    await post("Bash", "g17", { command: "git commit -am x" });
    const out = await stop("It's done.");
    expect(out.decision).toBe("block");
    expect(String(out.reason)).toContain("no reason");
  });
});
