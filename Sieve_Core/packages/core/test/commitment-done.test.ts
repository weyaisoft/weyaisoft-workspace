// `sieve commitment done <id> --by <#PR or commit>` settles an open commitment with evidence: the pull request merged,
// or the commit on the main branch. Found 2026-11-25: 11 of 12 open commitments were done, but stayed open, since a
// commitment was settled only by a merged commit naming its own id, and these were finished under another id (the same
// work filed twice), by a check, or before the commitment was filed; the agent saying so in a reply settled nothing.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Post } from "../src/models.js";
import { loadBucket } from "../src/reading.js";
import { addCommitment, settleChecked, settleCommitment } from "../src/parts/records.js";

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

// Found 2026-11-26 (p-665beda8, p-70e13ee5): a fault the agent found and fixed in the same session was filed as an open
// problem, and nothing could settle a problem with evidence, so the end-of-turn check sent every turn back for work
// already merged. `sieve problem fixed <p-id> --by <#PR or commit>` settles one the same way a commitment is settled.
describe("sieve problem fixed", () => {
  const problem = (id: string, status: string) => {
    mkdirSync(join(root, "buckets"), { recursive: true });
    writeFileSync(join(root, "buckets", "problems_corrections.json"), JSON.stringify({ items: [{ id, text: "A test still expected out-of-date wording and failed", status, source: { session: "S", role: "agent", at: "2026-11-26T00:00:00.000Z" }, history: [] }] }));
  };
  const fault = (id: string) => loadBucket(root, "problems_corrections").find((p) => p.id === id)!;

  it("settles an open problem (or one filed before problems had statuses) as fixed by merged work, keeping what showed it", () => {
    for (const status of ["open", ""]) {
      problem("p-0000000a", status);
      const got = settleCommitment(root, repo, "p-0000000a", "#7", "2026-11-26T01:00:00.000Z");
      expect(got.ok, status).toBe(true);
      expect(fault("p-0000000a").status).toBe("fixed");
      expect(String((fault("p-0000000a").history!.at(-1) as { evidence?: string }).evidence)).toMatch(/Merge pull request #7/);
    }
  });

  it("refuses work not on the main branch, and a problem that isn't open", () => {
    problem("p-0000000b", "open");
    expect(settleCommitment(root, repo, "p-0000000b", git("rev-parse", "side"))).toMatchObject({ ok: false, why: expect.stringMatching(/main branch/) });
    expect(fault("p-0000000b").status).toBe("open");
    expect(settleCommitment(root, repo, "p-0000000c", "#7")).toMatchObject({ ok: false, why: expect.stringMatching(/no open problem/) });
    expect(settleCommitment(root, repo, "p-0000000b", "#7").ok).toBe(true);
    expect(settleCommitment(root, repo, "p-0000000b", "#7")).toMatchObject({ ok: false, why: expect.stringMatching(/no open problem/) });
  });

  it("is checked by the judge against the problem, like a commitment", async () => {
    problem("p-0000000d", "open");
    mkdirSync(join(repo, ".sieve", "config"), { recursive: true });
    writeFileSync(
      join(repo, ".sieve", "config", "systems.json"),
      JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } }, providers: { anthropic: { models: { j: {} } } }, roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } } }),
    );
    const config = loadConfig(repo, { SIEVE_HOME: join(root, "home"), HOME: join(root, "h"), SIEVE_HOSTNAME: "BOX" });
    const seen: string[] = [];
    const post: Post = async (_u, _h, body) => {
      seen.push((body as { messages: { content: string }[] }).messages[1]!.content);
      return { status: 200, body: { choices: [{ message: { content: "DOESN'T FIT: it fixes the B60 test, not the wording" } }] } };
    };
    const got = await settleChecked(config, root, repo, "p-0000000d", "#7", { deadlineMs: 30_000, home: join(root, "h"), host: "BOX", post });
    expect(got).toMatchObject({ ok: false });
    expect(fault("p-0000000d").status).toBe("open");
    expect(seen[0]).toContain("out-of-date wording");
  });
});

// Found 2026-11-26 (p-608b5901): "merge #535" was settled by #536, because any merged pull request was accepted. Work
// finished under another id still counts (the design above), so the commit judge decides whether the pull request's
// work does the commitment, as it does for a commit's reason; with no model, it settles as before, and says so.
describe("the work named must be the commitment's", () => {
  const judgeSays =
    (answer: string, seen: string[] = []): Post =>
    async (_u, _h, body) => {
      const m = (body as { messages: { content: string }[] }).messages;
      seen.push(m[1]!.content);
      return { status: 200, body: { choices: [{ message: { content: answer } }] } };
    };
  const setup = () => {
    mkdirSync(join(repo, ".sieve", "config"), { recursive: true });
    writeFileSync(
      join(repo, ".sieve", "config", "systems.json"),
      JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } }, providers: { anthropic: { models: { j: {} } } }, roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } } }),
    );
    return loadConfig(repo, { SIEVE_HOME: join(root, "home"), HOME: join(root, "h"), SIEVE_HOSTNAME: "BOX" });
  };
  const call = (post: Post) => ({ deadlineMs: 30_000, home: join(root, "h"), host: "BOX", post });

  it("refuses a merged pull request whose work the judge finds is something else, and says why", async () => {
    const config = setup();
    const id = addCommitment(root, "Merge #535, the visual capture part", "2026-11-25T00:00:00.000Z");
    const seen: string[] = [];
    const got = await settleChecked(config, root, repo, id, "#7", call(judgeSays("DOESN'T FIT: it fixes the B60 test, not the visual capture", seen)));
    expect(got).toMatchObject({ ok: false, why: expect.stringMatching(/B60 test, not the visual capture/) });
    expect(task(id).status).toBe("outstanding");
    expect(seen[0]).toContain("Merge #535, the visual capture part");
    expect(seen[0]).toContain("fix the B60 test");
  });

  it("settles when the judge finds it fits, and with no model to ask, as before, noting the work wasn't checked", async () => {
    const config = setup();
    const a = addCommitment(root, "Fix the B60 test", "2026-11-25T00:00:00.000Z");
    expect(await settleChecked(config, root, repo, a, "#7", call(judgeSays("FITS")))).toMatchObject({ ok: true });
    const b = addCommitment(root, "Fix the B60 test again", "2026-11-25T00:00:01.000Z");
    const got = await settleChecked(config, root, repo, b, "#7", null);
    expect(got).toMatchObject({ ok: true, evidence: expect.stringMatching(/not checked/) });
  });

  // Found 2026-11-26: #596 did two filed faults, each named in its commit. One settled; the other was refused because
  // the settle check asked the commit judge, whose rule fails work when "most of" it is for something else, so a pull
  // request doing two named jobs could settle at most one. Settling asks whether the work does this item; other work in
  // the same pull request doesn't count against it.
  it("asks whether the work does the item, with other work alongside not counting against it", async () => {
    const config = setup();
    const id = addCommitment(root, "Fix the B60 test", "2026-11-25T00:00:00.000Z");
    const system: string[] = [];
    const user: string[] = [];
    const post: Post = async (_u, _h, body) => {
      const m = (body as { messages: { content: string }[] }).messages;
      system.push(m[0]!.content);
      user.push(m[1]!.content);
      return { status: 200, body: { choices: [{ message: { content: "FITS" } }] } };
    };
    expect(await settleChecked(config, root, repo, id, "#7", call(post))).toMatchObject({ ok: true });
    expect(system[0]).toBe(config.instructions("judge-settle"));
    expect(system[0]).toMatch(/other work[\s\S]*doesn't count against it/i);
    expect(user[0]).toContain("Fix the B60 test");
    expect(user[0]).toContain("fix the B60 test");
  });
});
