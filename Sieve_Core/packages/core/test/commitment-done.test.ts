// `sieve commitment done <id> --by <#PR or commit>` settles an open commitment with evidence: the pull request merged,
// or the commit on the main branch. Found 2026-11-25: 11 of 12 open commitments were done, but stayed open, since a
// commitment was settled only by a merged commit naming its own id, and these were finished under another id (the same
// work filed twice), by a check, or before the commitment was filed; the agent saying so in a reply settled nothing.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadBucket } from "../src/reading.js";
import { addCommitment, settleCommitment } from "../src/parts/records.js";

let repo: string;
let root: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
  }).trim();
const commit = (file: string, message: string) => {
  writeFileSync(join(repo, file), `${file}\n`);
  git("add", file);
  git("commit", "-qm", message);
  return git("rev-parse", "HEAD");
};
const task = (id: string) => loadBucket(root, "commitments_tasks").find((t) => t.id === id)!;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sieve-done-"));
  root = mkdtempSync(join(tmpdir(), "sieve-done-state-"));
  git("init", "-q", "-b", "main");
  commit("a.txt", "first");
  // A pull request merged the way GitHub merges one.
  git("checkout", "-qb", "fix-b");
  commit("b.txt", "fix the B60 test");
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "fix-b", "-m", "Merge pull request #7 from org/fix-b");
  // Work on a branch not merged.
  git("checkout", "-qb", "side");
  commit("c.txt", "unmerged work");
  git("checkout", "-q", "main");
});
afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
});

describe("sieve commitment done", () => {
  it("settles an open commitment by a merged pull request, and keeps what showed it", () => {
    const id = addCommitment(root, "Fix the B60 test so it uses Git Bash", "2026-11-25T00:00:00.000Z");
    const got = settleCommitment(root, repo, id, "#7", "2026-11-25T01:00:00.000Z");
    expect(got.ok).toBe(true);
    const t = task(id);
    expect(t.status).toBe("completed");
    const last = t.history!.at(-1)!;
    expect(last).toMatchObject({ status: "completed", at: "2026-11-25T01:00:00.000Z" });
    expect(String((last as { evidence?: string }).evidence)).toMatch(/Merge pull request #7/);
  });

  it("settles one by a commit on the main branch, also a short id", () => {
    const sha = git("log", "--format=%H", "-1", "fix-b");
    const a = addCommitment(root, "Fix the B60 test", "2026-11-25T00:00:00.000Z");
    expect(settleCommitment(root, repo, a, sha).ok).toBe(true);
    const b = addCommitment(root, "Another task", "2026-11-25T00:00:01.000Z");
    expect(settleCommitment(root, repo, b, sha.slice(0, 8)).ok).toBe(true);
    expect(task(b).status).toBe("completed");
  });

  it("refuses work not on the main branch, a pull request not merged, and an id that isn't open", () => {
    const id = addCommitment(root, "Do the unmerged work", "2026-11-25T00:00:00.000Z");
    const side = git("rev-parse", "side");
    for (const ref of [side, "#99", "nosuchref", ""]) {
      const got = settleCommitment(root, repo, id, ref);
      expect(got.ok, ref).toBe(false);
      expect(task(id).status).toBe("outstanding");
    }
    expect(settleCommitment(root, repo, id, side)).toMatchObject({ ok: false, why: expect.stringMatching(/main branch/) });
    expect(settleCommitment(root, repo, "c-00000000", "#7")).toMatchObject({ ok: false, why: expect.stringMatching(/no open commitment/) });
    expect(settleCommitment(root, repo, id, "#7").ok).toBe(true);
    // Settled already: not open any more.
    expect(settleCommitment(root, repo, id, "#7")).toMatchObject({ ok: false, why: expect.stringMatching(/no open commitment/) });
  });
});
