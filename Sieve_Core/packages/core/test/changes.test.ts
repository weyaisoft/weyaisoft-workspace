// Change memory and decision-to-code links (docs/design/core-config.md, "Change memory (DIFFMEM) as part of the core"
// and "Making decision-to-code robust"; owner approved, 2026-11-21). For every call that can change files, Sieve
// snapshots the project's working tree before and after, with its own index and object folder so the repository's
// index and objects are never touched, and keeps the exact change. After a confirmed read-back each change is tied to
// the approved item it is for, and a commit's changes carry those items into links.jsonl. These tests use a real git
// repository with the project one folder down, as Sieve_Core sits in the monorepo.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import { type Change, findChanges, readChanges, readLinks, undoes } from "../src/parts/changes.js";
import { itemId } from "../src/parts/readback.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const session = () => join(root(), "C");

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
  });

const base = () => ({ session_id: "C", cwd: project, transcript_path: transcript });
const pre = (tool: string, id: string, input: object, extra: object = {}) =>
  handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, ...extra }, env);
const post = (tool: string, id: string, input: object, extra: object = {}) =>
  handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {}, ...extra }, env);
const failed = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PostToolUseFailure", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, error: "Exit code 1" }, env);

/** A call that runs `act` between its before and after hooks, as Claude Code runs the tool between them. */
async function call(tool: string, id: string, input: object, act: () => void, extra: object = {}): Promise<void> {
  const out = await pre(tool, id, input, extra);
  expect(out).toEqual({});
  act();
  await post(tool, id, input, extra);
}

const changes = () => readChanges(root()).filter((c) => !c.note);
/** Before-snapshots still waiting for their call to finish. */
const pending = () => (existsSync(join(session(), "changes-pending")) ? readdirSync(join(session(), "changes-pending")) : []);
const write = (path: string, text: string) => writeFileSync(join(project, path), text);

function confirmed(readback: string): void {
  mkdirSync(session(), { recursive: true });
  writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at: "2026-11-21T10:00:00.000Z" }] }));
}

function agentSaid(text: string): void {
  writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } })}\n`);
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sieve-changes-"));
  project = join(repo, "proj");
  mkdirSync(project);
  transcript = join(repo, "t.jsonl");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home") };
  // The record part runs too, as it does live, so the state folder fills while the snapshots are taken.
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({ parts: { PreToolUse: ["readback", "changes"], PostToolUse: ["record", "changes"], PostToolUseFailure: ["record", "changes"] } }),
  );
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  writeFileSync(join(repo, "outside.txt"), "outside\n");
  write("a.ts", "export const a = 1;\n");
  write("b.ts", "export const b = 2;\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("the exact change of each call", () => {
  it("keeps what an edit changed, scoped to the project, without touching the repository's index or objects", async () => {
    await call("Edit", "e1", { file_path: join(project, "a.ts"), old_string: "1", new_string: "10" }, () => {
      write("a.ts", "export const a = 10;\n");
      writeFileSync(join(repo, "outside.txt"), "changed outside the project\n");
    });
    const [change] = changes();
    expect(change).toMatchObject({ id: "e1", tool: "Edit", ok: true, files: [{ path: "a.ts", status: "M" }] });
    expect(change.before).toMatch(/^[0-9a-f]{40}$/);
    expect(change.after).toMatch(/^[0-9a-f]{40}$/);
    expect(change.before).not.toBe(change.after);
    // The before tree is the project's folder at HEAD: the snapshot is of the project, not the whole repository.
    expect(change.before).toBe(git("rev-parse", "HEAD:proj").trim());
    expect(change.diff).toContain("-export const a = 1;");
    expect(change.diff).toContain("+export const a = 10;");
    expect(change.diff).not.toContain("outside");
    // The repository's own index still has nothing staged, and the new content isn't in its objects.
    expect(git("diff", "--cached", "--name-only")).toBe("");
    const blob = git("hash-object", "proj/a.ts").trim();
    expect(() => git("cat-file", "-e", blob)).toThrow();
  });

  it("keeps a shell command's real effect, not just the command", async () => {
    await call("Bash", "b1", { command: "./tidy.sh", description: "Tidy the sources" }, () => {
      unlinkSync(join(project, "b.ts"));
      mkdirSync(join(project, "lib"));
      write("lib/c.ts", "export const c = 3;\n");
    });
    const [change] = changes();
    expect(change).toMatchObject({ id: "b1", tool: "Bash", action: "Tidy the sources", input: "./tidy.sh" });
    expect(change.files).toEqual([
      { path: "b.ts", status: "D" },
      { path: "lib/c.ts", status: "A" },
    ]);
    expect(change.diff).toContain("+export const c = 3;");
    expect(change.diff).toContain("-export const b = 2;");
  });

  it("follows each change from the last: a second call starts where the first left off", async () => {
    await call("Write", "w1", { file_path: join(project, "a.ts") }, () => write("a.ts", "one\n"));
    await call("Write", "w2", { file_path: join(project, "a.ts") }, () => write("a.ts", "two\n"));
    const [first, second] = changes();
    expect(second?.before).toBe(first?.after);
    expect(second?.diff).toContain("-one");
    expect(second?.diff).toContain("+two");
  });

  it("records a change made by a call that failed", async () => {
    await pre("Bash", "f1", { command: "npm run gen" });
    write("gen.ts", "half written\n");
    await failed("Bash", "f1", { command: "npm run gen" });
    expect(changes()[0]).toMatchObject({ id: "f1", ok: false, files: [{ path: "gen.ts", status: "A" }] });
  });

  it("says which sub-agent made the change", async () => {
    await call("Edit", "s1", { file_path: join(project, "a.ts") }, () => write("a.ts", "x\n"), { agent_id: "a01", agent_type: "general-purpose" });
    expect(changes()[0]).toMatchObject({ id: "s1", agent: { id: "a01", type: "general-purpose" } });
  });

  it("takes no snapshot for read-only commands or tools that change nothing, and keeps no line for a call that changed nothing", async () => {
    await call("Bash", "r1", { command: "git status --short" }, () => write("a.ts", "changed by someone else\n"));
    await call("Read", "r2", { file_path: join(project, "a.ts") }, () => undefined);
    await call("Bash", "r3", { command: "npm test" }, () => undefined);
    expect(changes()).toEqual([]);
    expect(pending()).toEqual([]);
  });

  it("leaves Sieve's own state folder out even when git doesn't ignore it", async () => {
    writeFileSync(join(repo, ".gitignore"), "t.jsonl\nsieve-home/\nhome/\n");
    await call("Bash", "n1", { command: "make" }, () => write("made.ts", "made\n"));
    await call("Bash", "n2", { command: "make again" }, () => write("made2.ts", "made\n"));
    const all = changes().flatMap((c) => c.files.map((f) => f.path));
    expect(all).toContain("made.ts");
    expect(all).toContain("made2.ts");
    expect(all.some((p) => p.startsWith(".sieve"))).toBe(false);
  });

  it("never keeps anything that looks like a secret in the diff", async () => {
    const key = "cpa-0123456789abcdef0123456789abcdef";
    await call("Bash", "k1", { command: "./configure" }, () => write("settings.ts", `export const key = "${key}";\n`));
    const text = readFileSync(join(session(), "changes.jsonl"), "utf8");
    expect(text).not.toContain(key);
    expect(text).toContain("<redacted>");
  });

  it("keeps a long diff whole", async () => {
    const body = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join("\n");
    await call("Write", "l1", { file_path: join(project, "big.ts") }, () => write("big.ts", `${body}\n`));
    expect(changes()[0]?.diff).toContain("+line 0\n");
    expect(changes()[0]?.diff).toContain("+line 2999");
  });

  it("skips quietly outside a git repository, with one note", async () => {
    const plain = mkdtempSync(join(tmpdir(), "sieve-nogit-"));
    try {
      const input = (id: string) => ({ session_id: "N", cwd: plain, tool_name: "Write", tool_use_id: id, tool_input: { file_path: join(plain, "x") } });
      for (const id of ["n1", "n2"]) {
        expect(await handle({ hook_event_name: "PreToolUse", ...input(id) }, env)).toEqual({});
        writeFileSync(join(plain, "x"), id);
        expect(await handle({ hook_event_name: "PostToolUse", ...input(id) }, env)).toEqual({});
      }
      const lines = readChanges(join(plain, ".sieve", "state"));
      expect(lines).toHaveLength(1);
      expect(lines[0]?.note).toContain("not in a git repository");
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it("is switched off by a setting", async () => {
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ changes: { enabled: false } }));
    await call("Write", "o1", { file_path: join(project, "a.ts") }, () => write("a.ts", "off\n"));
    expect(existsSync(join(session(), "changes.jsonl"))).toBe(false);
  });

  it("is switched on by the core's hooks.json, last before a tool so a stopped call takes no snapshot", () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    expect(hooks.parts.PreToolUse.at(-1)).toBe("changes");
    expect(hooks.parts.PostToolUse).toContain("changes");
    expect(hooks.parts.PostToolUseFailure).toContain("changes");
  });

  it("takes no snapshot for a call the read-back holds", async () => {
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: { owner: "go", at: "2026-11-21T10:00:00Z" }, confirmed: [] }));
    const out = await pre("Edit", "h1", { file_path: join(project, "a.ts") });
    expect(JSON.stringify(out)).toContain("deny");
    expect(pending()).toEqual([]);
  });
});

describe("each change tied to the approved item it is for", () => {
  it("is tied to a read-back's one item only when something names it (owner, 2026-11-23: unrelated work was tied to it)", async () => {
    confirmed("Read-back:\n1. Redis for the cache: yes.\n2. The rename: still open.");
    await call("Edit", "i1", { file_path: join(project, "a.ts") }, () => write("a.ts", "redis\n"));
    expect(changes()[0]?.for).toEqual({ readback_at: "2026-11-21T10:00:00.000Z", how: "unnamed", items: [] });
    agentSaid("Item 1: Redis.");
    await call("Edit", "i1b", { file_path: join(project, "b.ts") }, () => write("b.ts", "redis too\n"));
    const id = itemId("C", "2026-11-21T10:00:00.000Z", 1);
    expect(changes()[1]?.for).toEqual({ readback_at: "2026-11-21T10:00:00.000Z", how: "reply", items: [{ id, number: 1, text: "Redis for the cache: yes." }] });
  });

  it("is tied to the item the call's description names when several are approved", async () => {
    confirmed("Read-back:\n1. **Redis:** yes.\n2. **The setting:** yes.\n3. The rename: still open.");
    await call("Bash", "i2", { command: "./set.sh", description: "Add the setting (for 2)" }, () => write("a.ts", "setting\n"));
    await call("Bash", "i3", { command: "./both.sh", description: "Items 1 and 2: wire it up" }, () => write("b.ts", "both\n"));
    await call("Bash", "i4", { command: "./misc.sh", description: "Tidy up" }, () => write("c.ts", "tidy\n"));
    await call("Bash", "i5", { command: "./rename.sh", description: "Do #3" }, () => write("d.ts", "renamed\n"));
    const [two, both, none, open] = changes();
    expect(two?.for).toEqual({ readback_at: "2026-11-21T10:00:00.000Z", how: "description", items: [{ id: itemId("C", "2026-11-21T10:00:00.000Z", 2), number: 2, text: "The setting: yes." }] });
    expect(both?.for?.items.map((i) => i.number)).toEqual([1, 2]);
    expect(none?.for).toEqual({ readback_at: "2026-11-21T10:00:00.000Z", how: "unnamed", items: [] });
    // Item 3 is still open in the latest read-back that lists it, so it names nothing (080fb8fa, c-c349f028).
    expect(open?.for).toMatchObject({ how: "unnamed", items: [], note: "item 3 of the latest read-back that lists it (confirmed 2026-11-21T10:00:00.000Z) is still open there, not approved, so it names nothing approved" });
  });

  it("takes the item from the agent's words before the call when the tool has no description", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    agentSaid("Item 1 is done. Now for 2: the setting.");
    await call("Edit", "i6", { file_path: join(project, "a.ts") }, () => write("a.ts", "setting\n"));
    expect(changes()[0]?.for).toMatchObject({ how: "reply", items: [{ number: 2, text: "The setting: yes." }] });
  });

  // Found live, 2026-11-26 (c-88743b07): the agent named item 3, did and committed it, then moved to other work; its
  // later words weren't in the transcript yet (Claude Code writes them after the hook reads it), so the last words
  // there still named item 3, and an edit for the other work was tied to it. A commit closes the work its earlier
  // words named: words from before this session's last commit don't tie a later change, which its own commit then
  // names.
  it("doesn't take the item from words the agent said before its last commit", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.\n3. The proposal: yes.");
    const said = (text: string, at: string) =>
      writeFileSync(transcript, `${JSON.stringify({ type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "text", text }] } })}\n`);
    said("Now item 3: the proposal.", new Date(Date.now() - 60_000).toISOString());
    await call("Edit", "p1", { file_path: join(project, "a.ts") }, () => write("a.ts", "proposal\n"));
    expect(changes()[0]?.for).toMatchObject({ how: "reply", items: [{ number: 3 }] });
    await call("Bash", "p2", { command: 'git commit -qam "the proposal (item 3)"' }, () => git("commit", "-qam", "the proposal (item 3)"));
    await call("Edit", "p3", { file_path: join(project, "b.ts") }, () => write("b.ts", "another fault\n"));
    expect(changes().find((c) => c.id === "p3")?.for).toMatchObject({ how: "unnamed", items: [] });
    // Words said after that commit still name the item.
    said("Item 2 next: the setting.", new Date(Date.now() + 1000).toISOString());
    await call("Edit", "p4", { file_path: join(project, "a.ts") }, () => write("a.ts", "setting\n"));
    expect(changes().find((c) => c.id === "p4")?.for).toMatchObject({ how: "reply", items: [{ number: 2 }] });
  });

  // The same fault in a commit's reasons (c-88743b07): a second commit's reasons were read from the agent's words from
  // before the first commit, so it named item 3 though its message didn't.
  it("doesn't read a commit's reasons from words said before the session's previous commit", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.\n3. The proposal: yes.");
    writeFileSync(transcript, `${JSON.stringify({ type: "assistant", timestamp: new Date(Date.now() - 60_000).toISOString(), message: { role: "assistant", content: [{ type: "text", text: "Now item 3: the proposal." }] } })}\n`);
    await call("Edit", "q1", { file_path: join(project, "a.ts") }, () => write("a.ts", "proposal\n"));
    await call("Bash", "q2", { command: 'git commit -qam "the proposal"' }, () => git("commit", "-qam", "the proposal"));
    expect(readLinks(root()).at(-1)?.items.map((i) => i.number)).toEqual([3]);
    await call("Edit", "q3", { file_path: join(project, "b.ts") }, () => write("b.ts", "tidy\n"));
    await call("Bash", "q4", { command: 'git commit -qam "tidy b"' }, () => git("commit", "-qam", "tidy b"));
    expect(readLinks(root()).at(-1)?.items ?? []).toEqual([]);
  });

  it("does not read a duration as an item", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await call("Bash", "i7", { command: "./wait.sh", description: "Wait for 2 minutes then build" }, () => write("a.ts", "built\n"));
    expect(changes()[0]?.for).toMatchObject({ how: "unnamed", items: [] });
  });

  it("carries no item before any read-back is confirmed", async () => {
    await call("Edit", "i8", { file_path: join(project, "a.ts") }, () => write("a.ts", "free\n"));
    expect(changes()[0]).not.toHaveProperty("for");
  });
});

describe("commits carry the links", () => {
  it("records which approved items a commit's changes were for, without changing the command or the commit", async () => {
    confirmed("Read-back:\n1. Redis: yes.\n2. The setting: yes.");
    await call("Bash", "c1", { command: "./redis.sh", description: "for 1" }, () => write("a.ts", "redis\n"));
    await call("Bash", "c2", { command: "./setting.sh", description: "for 2" }, () => write("b.ts", "setting\n"));
    await call("Bash", "c3", { command: "./later.sh", description: "for 2" }, () => write("later.ts", "not committed\n"));
    const command = 'git add a.ts b.ts && git commit -m "Redis and the setting"';
    await call("Bash", "g1", { command, description: "Commit" }, () => {
      git("add", "proj/a.ts", "proj/b.ts");
      git("commit", "-q", "-m", "Redis and the setting");
    });
    const sha = git("rev-parse", "HEAD").trim();
    expect(git("log", "-1", "--format=%B").trim()).toBe("Redis and the setting");
    const [link] = readLinks(root());
    expect(link).toMatchObject({ session: "C", commit: sha, subject: "Redis and the setting", files: ["a.ts", "b.ts"], changes: ["c1", "c2"] });
    expect(link?.items).toEqual([
      { readback_at: "2026-11-21T10:00:00.000Z", number: 1, text: "Redis: yes." },
      { readback_at: "2026-11-21T10:00:00.000Z", number: 2, text: "The setting: yes." },
    ]);

    // The next commit takes only the changes not yet committed.
    await call("Bash", "g2", { command: "git commit -am 'Later'" }, () => {
      git("add", "proj/later.ts");
      git("commit", "-q", "-m", "Later");
    });
    const later = readLinks(root())[1];
    expect(later).toMatchObject({ subject: "Later", files: ["later.ts"], changes: ["c3"] });
  });

  it("records nothing for a commit command that made no commit", async () => {
    await call("Bash", "g3", { command: "git commit -m nothing" }, () => undefined);
    expect(readLinks(root())).toEqual([]);
  });
});

describe("telling an undo in a worktree from new work", () => {
  const change = (id: string, checkout: string | undefined, diff: string) =>
    ({ id, checkout, diff, at: "", tool: "Bash", session: "s" }) as unknown as Change;
  const wt = "/repo/temp/wt-a/proj";

  it("takes a change for an undo when the lines it adds are only ones earlier work there took out, or moved", () => {
    // Found live, 2026-11-23: `git checkout --` put back the main checkout's lines, and git's diff showed one unchanged
    // line as taken out and added again, so the undo looked like new work.
    const all = [
      change("try", wt, "@@\n-    share: 1,\n+    share: 0.5,\n+    calls: true,\n     keep();"),
      change("undo", wt, "@@\n-    share: 0.5,\n-    calls: true,\n-    keep();\n+    share: 1,\n+    keep();"),
    ];
    expect([...undoes(all)]).toEqual(["undo"]);
  });

  it("doesn't take new work for an undo: a line nothing took out, in that checkout or another, or in the main checkout", () => {
    const all = [
      change("try", wt, "@@\n-    share: 1,\n+    share: 0.5,"),
      change("other", "/repo/temp/wt-b/proj", "@@\n-    fresh();\n+    share: 1,"),
      change("main", undefined, "@@\n-    share: 0.5,\n+    share: 1,"),
      change("new", wt, "@@\n-    share: 0.5,\n-    keep();\n+    share: 1,\n+    keep();\n+    fresh();"),
      change("moved", wt, "@@\n-    keep();\n     share: 1,\n+    keep();"),
    ];
    expect([...undoes(all)]).toEqual([]);
  });
});

describe("finding the code changes for an approved item", () => {
  it("finds them by number or by words of the item, with the commits that carry them", async () => {
    confirmed("Read-back:\n1. Redis for the cache: yes.\n2. The setting: yes.");
    await call("Bash", "q1", { command: "./redis.sh", description: "for 1" }, () => write("a.ts", "redis\n"));
    await call("Bash", "q2", { command: "./setting.sh", description: "for 2" }, () => write("b.ts", "setting\n"));
    await call("Bash", "q3", { command: "git commit -am redis" }, () => {
      git("add", "proj/a.ts");
      git("commit", "-q", "-m", "redis");
    });
    const byNumber = findChanges(root(), "1");
    expect(byNumber.changes.map((c) => c.id)).toEqual(["q1"]);
    expect(byNumber.links.map((l) => l.subject)).toEqual(["redis"]);
    const byWords = findChanges(root(), "the SETTING");
    expect(byWords.changes.map((c) => c.id)).toEqual(["q2"]);
    expect(byWords.links).toEqual([]);
  });
});
