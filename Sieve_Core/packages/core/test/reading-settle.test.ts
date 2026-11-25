// What the reading pass settles from Sieve's own records, not from the reader remembering (2026-11-24, an audit of real
// use): tasks finished in merged pull requests stayed outstanding, as the reader settled a task only from words in the
// turn it read and the change record (which commit names which task) never reached it; and the owner's "yes to both"
// to a two-item read-back filed neither item as a decision, as the reader saw a bare "yes to both" whose read-back was
// read in the pass before, and items it was shown only as a list to name in "carries".
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { itemId } from "../src/parts/readback.js";

let project: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let calls: { user: string; system: string }[];
let entryCount = 0;

/** Entries one second apart from 10:00:00, so a confirmation's time can be set after the owner's words. */
const stampOf = (n: number) => `2026-11-24T10:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z`;
function said(...entries: [string, string][]): string[] {
  const stamps: string[] = [];
  const lines = entries.map(([who, text]) => {
    const n = ++entryCount;
    const stamp = { uuid: `u${n}`, timestamp: stampOf(n) };
    stamps.push(stamp.timestamp);
    return who === "owner"
      ? { type: "user", ...stamp, message: { role: "user", content: text } }
      : { type: "assistant", ...stamp, message: { role: "assistant", content: [{ type: "text", text }] } };
  });
  appendFileSync(transcript, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  return stamps;
}

const proxy =
  (...answers: string[]): Post =>
  async (_url, _headers, body) => {
    const b = body as { messages: { content: string }[] };
    calls.push({ user: b.messages[1]!.content, system: b.messages[0]!.content });
    const answer = answers.shift();
    return answer === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: answer } }] } };
  };
const NOTHING = JSON.stringify({ items: [], updates: [], current_state: "" });

const state = (...p: string[]) => join(project, ".sieve", "state", ...p);
const stop = (post: Post) => handle({ hook_event_name: "Stop", session_id: "S", transcript_path: transcript, cwd: project }, env, post);
const bucket = (key: string) => (existsSync(state("buckets", `${key}.json`)) ? JSON.parse(readFileSync(state("buckets", `${key}.json`), "utf8")).items : []);
const putBucket = (key: string, items: unknown[]) => {
  mkdirSync(state("buckets"), { recursive: true });
  writeFileSync(state("buckets", `${key}.json`), JSON.stringify({ items }));
};
const confirm = (readback: string, owner: string, at: string) => {
  mkdirSync(state("S"), { recursive: true });
  const file = state("S", "readback.json");
  const now = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { pending: null, confirmed: [] };
  now.confirmed.push({ readback, owner, at });
  writeFileSync(file, JSON.stringify(now));
};
/** A second after a stamp: when the UserPromptSubmit hook records the owner's yes (live: 1.9 s after its entry). */
const after = (stamp: string) => new Date(Date.parse(stamp) + 1500).toISOString();

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-settle-"));
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX" };
  calls = [];
  const dir = join(project, ".sieve", "config");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {} } } },
      roles: { batch: { model: "a", effort: null } },
    }),
  );
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ reading: { runs: 1 } }));
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

const TWO = [
  "Read-back:",
  "1. **Publish 0.2.0:** bump the three packages, merge that through a PR, then publish all three.",
  "   Approving this will: put 0.2.0 on npm.",
  "2. **Fix the noisy brief:** a third reading on just the disputed items; anything still split stays out of the brief.",
  "   Approving this will: change the reading pass.",
  "",
  "Do you confirm 1, and 2 as well?",
].join("\n");

describe("a confirmed read-back's items are filed as the owner's decisions", () => {
  it("files each item of a read-back the owner confirmed when the reader files nothing for it, with the read-back read in an earlier pass", async () => {
    said(["owner", "publish 0.2.0 and fix the noisy brief"], ["agent", TWO]);
    await stop(proxy(NOTHING));
    const [yes] = said(["owner", "yes to both"], ["agent", "Starting on both."]);
    const at = after(yes!);
    confirm(TWO, "yes to both", at);
    await stop(proxy(NOTHING));
    // The reader is shown what the owner's words confirmed, beside them, with the items' ids.
    expect(calls[1]!.user).toMatch(/\[O1\] yes to both\n\(Sieve: with these words the owner confirmed a read-back/);
    expect(calls[1]!.user).toContain(`${itemId("S", at, 2)} (item 2): Fix the noisy brief:`);
    const decisions = bucket("decisions");
    expect(decisions).toHaveLength(2);
    expect(decisions[0]).toMatchObject({
      text: "Publish 0.2.0: bump the three packages, merge that through a PR, then publish all three.",
      status: "current",
      author: "owner",
      quote: "yes to both",
      source: { role: "owner", message: `u${entryCount - 1}`, said_at: yes },
      readback_items: [{ id: itemId("S", at, 1), readback_at: at, number: 1, how: "confirmation" }],
    });
    expect(decisions[1].text).toContain("anything still split stays out of the brief");
    expect(decisions[1].history).toEqual([expect.objectContaining({ status: "current", by: "owner", quote: "yes to both" })]);
  });

  it("holds for other wordings, and for a read-back confirmed in the same pass", async () => {
    const readback = "Read-back:\n1. Keep the cache in Redis with a 60 second expiry.\n2. Rename reports.py to report_builder.py.\n3. Leave the CLI flags as they are.\nConfirm all three?";
    const [, , go] = said(["owner", "sort out the cache and the names"], ["agent", readback], ["owner", "go ahead with all of that"]);
    const at = after(go!);
    confirm(readback, "go ahead with all of that", at);
    await stop(proxy(NOTHING));
    const decisions = bucket("decisions");
    expect(decisions.map((d: { text: string }) => d.text)).toEqual([
      "Keep the cache in Redis with a 60 second expiry.",
      "Rename reports.py to report_builder.py.",
      "Leave the CLI flags as they are.",
    ]);
    expect(decisions.every((d: { author: string; quote: string }) => d.author === "owner" && d.quote === "go ahead with all of that")).toBe(true);
    // The owner approved them; the words are the agent's read-back (owner, 2026-11-25, r-b1eb37b6: the agent's own
    // wording "unmerged until you say" came back in the brief as the owner's decision, and the agent repeated it as
    // the owner's request).
    expect(decisions.every((d: { wording?: string }) => d.wording === "agent")).toBe(true);
  });

  it("files nothing more for an item the reader filed as a decision from the yes in the item's words; an item it filed only as a task is the owner's decision too", async () => {
    said(["owner", "publish and fix"], ["agent", TWO]);
    await stop(proxy(NOTHING));
    const [yes] = said(["owner", "yes, both"], ["agent", "On it."]);
    const at = after(yes!);
    confirm(TWO, "yes, both", at);
    const answer = {
      items: [
        { bucket: "commitments_tasks", text: "Publish 0.2.0 of the three packages", status: "outstanding", who: "agent", source: "O1", quote: "yes, both", carries: [itemId("S", at, 1)] },
        // No "carries": tied as the item it says, filed from the owner's yes.
        { bucket: "decisions", text: "Fix the noisy brief with a third reading on disputed items; still split stays out of the brief", status: "current", source: "O1", quote: "yes, both" },
      ],
      updates: [],
      current_state: "",
    };
    await stop(proxy(JSON.stringify(answer)));
    expect(bucket("commitments_tasks")).toHaveLength(1);
    expect(bucket("commitments_tasks")[0].readback_items).toEqual([{ id: itemId("S", at, 1), readback_at: at, number: 1, how: "reader" }]);
    const decisions = bucket("decisions");
    expect(decisions).toHaveLength(2);
    expect(decisions[0].readback_items).toEqual([{ id: itemId("S", at, 2), readback_at: at, number: 2, how: "confirmation" }]);
    expect(decisions[1]).toMatchObject({ text: expect.stringMatching(/^Publish 0\.2\.0:/), author: "owner", readback_items: [{ id: itemId("S", at, 1), readback_at: at, number: 1, how: "confirmation" }] });
  });

  it("files nothing for an item a decision on record already carries, nor for an item the owner has since dropped", async () => {
    said(["owner", "publish and fix"], ["agent", TWO]);
    await stop(proxy(NOTHING));
    const [yes] = said(["owner", "yes to both"]);
    const at = after(yes!);
    confirm(TWO, "yes to both", at);
    const file = state("S", "readback.json");
    const rb = JSON.parse(readFileSync(file, "utf8"));
    rb.confirmed[0].withdrawn = [{ number: 2, at }];
    writeFileSync(file, JSON.stringify(rb));
    putBucket("decisions", [{ id: "d-00000001", text: "Publish 0.2.0", status: "current", source: { session: "S", role: "owner", at: "t" }, history: [], readback_items: [{ id: itemId("S", at, 1), readback_at: at, number: 1 }] }]);
    await stop(proxy(NOTHING));
    expect(bucket("decisions")).toHaveLength(1);
  });

  it("doesn't take the same words said again later for an earlier confirmation, nor a confirmation for words said after it", async () => {
    const readback = "Read-back:\n1. Keep REST.\n2. Drop the GraphQL branch.\nConfirm?";
    said(["owner", "keep it simple"], ["agent", readback]);
    // A confirmation made before the owner's words in this pass, of a read-back not in it: not theirs.
    confirm(readback, "yes to both", "2026-11-24T09:00:00.000Z");
    await stop(proxy(NOTHING));
    said(["owner", "yes to both"], ["agent", "Done."]);
    await stop(proxy(NOTHING));
    expect(bucket("decisions")).toEqual([]);
    expect(calls[1]!.user).not.toContain("(Sieve: with these words the owner confirmed");
  });
});

/** A git repository in the project, with a main branch and commits. */
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: project, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
function commit(message: string, file: string): string {
  writeFileSync(join(project, file), message);
  git("add", file);
  git("commit", "-qm", message);
  return git("rev-parse", "HEAD").trim();
}
/** The commit's line in links.jsonl, as the change record writes it when the agent commits naming a task. */
function linked(sha: string, subject: string, ids: string[]): void {
  mkdirSync(state(), { recursive: true });
  const items = ids.map((id) => ({ readback_at: "", number: 0, text: `task ${id}`, kind: "commitment", id }));
  appendFileSync(state("links.jsonl"), `${JSON.stringify({ at: "2026-11-24T09:00:00.000Z", session: "S0", commit: sha, subject, files: [], items, changes: [] })}\n`);
}
const task = (id: string, text: string) => ({ id, text, status: "outstanding", who: "agent", source: { session: "S0", role: "agent", at: "t" }, history: [{ at: "t", status: "outstanding", session: "S0" }] });

describe("tasks named by commits now on the main branch", () => {
  beforeEach(() => {
    writeFileSync(join(project, ".gitignore"), ".sieve/\nt.jsonl\nsieve-home/\nhome/\n");
    git("init", "-q", "-b", "main");
    commit("start", "a.txt");
  });

  it("shows the reader, as a record segment, each open task a commit on main names, and settles it completed from that record", async () => {
    putBucket("commitments_tasks", [task("c-0a1b2c3d", "Fix the foreground guard for sub-agents"), task("c-99999999", "Write the release notes")]);
    git("checkout", "-q", "-b", "work");
    const sha = commit("Sieve: a guard stops a foreground sub-agent run (c-0a1b2c3d)", "b.txt");
    linked(sha, "Sieve: a guard stops a foreground sub-agent run (c-0a1b2c3d)", ["c-0a1b2c3d"]);
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "Merge pull request #7 from work", "work");
    said(["owner", "how are we doing?"], ["agent", "All merged."]);
    const answer = { items: [], updates: [{ id: "c-0a1b2c3d", status: "completed", source: "E1", quote: "is named by 1 commit now on the main branch" }], current_state: "" };
    await stop(proxy(JSON.stringify(answer)));
    expect(calls[0]!.user).toMatch(
      /\[E1\] \(record: [^)]*\) Task c-0a1b2c3d \("Fix the foreground guard for sub-agents"\) is named by 1 commit now on the main branch \(main\): [0-9a-f]{8} "Sieve: a guard stops a foreground sub-agent run \(c-0a1b2c3d\)"/,
    );
    expect(calls[0]!.user).not.toContain("Task c-99999999");
    expect(calls[0]!.system).toMatch(/\[E1\], \[E2\] … are what Sieve's change record shows/);
    const [done, other] = bucket("commitments_tasks");
    expect(done.status).toBe("completed");
    expect(done.history.at(-1)).toMatchObject({ status: "completed", quote: "is named by 1 commit now on the main branch", evidence: expect.stringContaining('Task c-0a1b2c3d ("Fix the foreground guard for sub-agents") is named by 1 commit') });
    expect(done.history.at(-1).by).toBeUndefined();
    expect(other.status).toBe("outstanding");
  });

  it("shows nothing for a commit not yet on main, and shows a commit once it is merged", async () => {
    putBucket("commitments_tasks", [task("c-0a1b2c3d", "Fix the foreground guard")]);
    git("checkout", "-q", "-b", "work");
    const sha = commit("guard fix (c-0a1b2c3d)", "b.txt");
    linked(sha, "guard fix (c-0a1b2c3d)", ["c-0a1b2c3d"]);
    said(["agent", "Committed on the branch; the pull request is open."]);
    await stop(proxy(NOTHING));
    expect(calls[0]!.user).not.toContain("[E1]");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "Merge pull request #8", "work");
    said(["agent", "Merged #8."]);
    await stop(proxy(NOTHING));
    expect(calls[1]!.user).toContain("[E1] (record:");
    expect(calls[1]!.user).toContain('Task c-0a1b2c3d ("Fix the foreground guard") is named by 1 commit');
  });

  it("shows a task's commits once: a task the reader left open isn't shown again until another commit naming it reaches main", async () => {
    putBucket("commitments_tasks", [task("c-bd762203", "Make sure everything Sieve does works (the standing job)")]);
    const first = commit("one fix (c-bd762203)", "b.txt");
    linked(first, "one fix (c-bd762203)", ["c-bd762203"]);
    said(["agent", "One fix in."]);
    await stop(proxy(NOTHING));
    expect(calls[0]!.user).toMatch(/Task c-bd762203 \("[^"]+"\) is named by 1 commit/);
    said(["agent", "Looking at the next fault."]);
    await stop(proxy(NOTHING));
    expect(calls[1]!.user).not.toContain("[E1]");
    const second = commit("another fix (c-bd762203)", "c.txt");
    linked(second, "another fix (c-bd762203)", ["c-bd762203"]);
    said(["agent", "Another fix in."]);
    await stop(proxy(NOTHING));
    // Both commits, so the reader sees what has been done for it so far.
    expect(calls[2]!.user).toMatch(/Task c-bd762203 \("[^"]+"\) is named by 2 commits/);
    expect(bucket("commitments_tasks")[0].status).toBe("outstanding");
  });

  it("shows the record again when the pass that showed it failed", async () => {
    putBucket("commitments_tasks", [task("c-0a1b2c3d", "Fix the guard")]);
    const sha = commit("guard fix (c-0a1b2c3d)", "b.txt");
    linked(sha, "guard fix (c-0a1b2c3d)", ["c-0a1b2c3d"]);
    said(["agent", "Merged."]);
    await stop(proxy());
    await stop(proxy(NOTHING));
    expect(calls.at(-1)!.user).toContain('Task c-0a1b2c3d ("Fix the guard") is named by 1 commit');
  });

  it("drops what a record segment can't settle: a new item from it, another task, a status other than completed", async () => {
    putBucket("commitments_tasks", [task("c-0a1b2c3d", "Fix the guard"), task("c-11111111", "Write the notes")]);
    putBucket("decisions", [{ id: "d-22222222", text: "Use tabs", status: "current", source: { session: "S0", role: "owner", at: "t" }, history: [] }]);
    const sha = commit("guard fix (c-0a1b2c3d)", "b.txt");
    linked(sha, "guard fix (c-0a1b2c3d)", ["c-0a1b2c3d"]);
    said(["agent", "Merged."]);
    const answer = {
      items: [{ bucket: "knowledge_facts", text: "The guard fix is on main", status: "established", source: "E1", quote: "is named by 1 commit now on the main branch" }],
      updates: [
        { id: "c-11111111", status: "completed", source: "E1", quote: "is named by 1 commit now on the main branch" },
        { id: "c-0a1b2c3d", status: "dropped", source: "E1", quote: "is named by 1 commit now on the main branch" },
        { id: "d-22222222", status: "superseded", source: "E1", quote: "is named by 1 commit now on the main branch" },
      ],
      current_state: "",
    };
    await stop(proxy(JSON.stringify(answer)));
    expect(bucket("commitments_tasks").map((t: { status: string }) => t.status)).toEqual(["outstanding", "outstanding"]);
    expect(bucket("decisions")[0].status).toBe("current");
    expect(bucket("knowledge_facts")).toEqual([]);
  });

  it("outside a git repository, or with no commit naming an open task, shows no record segment", async () => {
    putBucket("commitments_tasks", [task("c-0a1b2c3d", "Fix the guard")]);
    const sha = commit("unrelated (c-77777777)", "b.txt");
    linked(sha, "unrelated (c-77777777)", ["c-77777777"]);
    said(["agent", "Merged."]);
    await stop(proxy(NOTHING));
    expect(calls[0]!.user).not.toContain("[E1]");
    rmSync(join(project, ".git"), { recursive: true, force: true });
    linked("0123456789abcdef0123456789abcdef01234567", "guard (c-0a1b2c3d)", ["c-0a1b2c3d"]);
    said(["agent", "Again."]);
    await stop(proxy(NOTHING));
    expect(calls[1]!.user).not.toContain("[E1]");
  });
});
