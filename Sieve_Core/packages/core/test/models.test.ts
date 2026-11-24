// Calling a model for one of Sieve's jobs: through this machine's cliproxy only, the role's model then each fallback
// in order, within the hook's time, and never silently (owner, 2026-11-21): every switch comes back as an announcement.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { callRole, type Post } from "../src/models.js";
import { judge, judgeInput, parseDecision } from "../src/judge.js";

const KEY = "not-a-real-key-42";
let project: string;
let home: string;
let env: NodeJS.ProcessEnv;
let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown>; timeoutMs: number }[];

function systems(roles: object, extra: object = {}): void {
  const dir = join(project, ".sieve", "config");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: "box-key" } },
      keys: { "box-key": { machine: "box", file: "~/.claude/settings.json", field: "env.HEADERS#X-Api-Key", read_with: "json-header" } },
      providers: { anthropic: { models: { a: {}, b: {}, c: {} } } },
      roles,
      ...extra,
    }),
  );
}

/** A cliproxy where each model answers as the map says: text, an HTTP status, or null for no answer at all. */
function proxy(answers: Record<string, string | number | null>, clock?: { t: number; cost: number }): Post {
  return async (url, headers, body, timeoutMs) => {
    sent.push({ url, headers, body: body as Record<string, unknown>, timeoutMs });
    if (clock) clock.t += clock.cost;
    const answer = answers[(body as { model: string }).model];
    if (answer === null || answer === undefined) return null;
    if (typeof answer === "number") return { status: answer, body: { error: { message: "upstream said no" } } };
    return { status: 200, body: { choices: [{ message: { content: answer } }] } };
  };
}

const options = (post: Post, extra: object = {}) => ({ system: "s", user: "u", deadlineMs: 9000, home, host: "box", post, ...extra });

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-models-"));
  home = join(project, "home");
  env = { SIEVE_HOME: join(project, "sieve-home") };
  sent = [];
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ env: { HEADERS: `X-Api-Key: ${KEY}` } }));
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("calling a role's model", () => {
  it("asks the role's model through this machine's cliproxy, with the key read in memory, and announces nothing", async () => {
    systems({ judge: { model: "a", effort: "low", fallbacks: [{ model: "b", effort: null }] } });
    const result = await callRole(loadConfig(project, env), "judge", options(proxy({ a: "answer" })));
    expect(result).toMatchObject({ text: "answer", outcome: "model", used: { model: "a", effort: "low" }, announcements: [] });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("http://127.0.0.1:8317/v1/chat/completions");
    expect(sent[0]!.headers["x-api-key"]).toBe(KEY);
    expect(sent[0]!.body).toMatchObject({ model: "a", reasoning_effort: "low" });
  });

  it("switches to each fallback in order, announcing every switch with the reason", async () => {
    systems({ judge: { model: "a", effort: "low", fallbacks: [{ model: "b", effort: null }, { model: "c", effort: "high" }] } });
    const result = await callRole(loadConfig(project, env), "judge", options(proxy({ a: 503, b: null, c: "ok" })));
    expect(result.text).toBe("ok");
    expect(result.used).toEqual({ model: "c", effort: "high" });
    expect(result.announcements).toEqual([
      "Sieve (judge): a at low effort failed (the cliproxy said 503: upstream said no); switching to b.",
      "Sieve (judge): b failed (the cliproxy did not answer); switching to c at high effort.",
    ]);
  });

  it("falls back to the role's last resort when every model fails, and says so", async () => {
    systems({
      judge: { model: "a", effort: null, fallbacks: [] },
      batch: { model: "a", effort: null, fallbacks: [] },
    });
    const config = loadConfig(project, env);
    const judged = await callRole(config, "judge", options(proxy({ a: 500 })));
    expect(judged.outcome).toBe("patterns");
    expect(judged.announcements.at(-1)).toContain("no fallback is left; using the patterns instead.");
    const batched = await callRole(config, "batch", options(proxy({ a: 500 })));
    expect(batched.outcome).toBe("skip");
    expect(batched.announcements.at(-1)).toContain("skipping this step.");
  });

  it("treats an answer the caller can't use as a failure and moves on", async () => {
    systems({ judge: { model: "a", effort: null, fallbacks: [{ model: "b", effort: null }] } });
    const result = await callRole(loadConfig(project, env), "judge", options(proxy({ a: "hmm, hard to say", b: "answer" }), { accept: (t: string) => t === "answer" }));
    expect(result.text).toBe("answer");
    expect(result.announcements[0]).toContain('its answer could not be used ("hmm, hard to say")');
  });

  // Found live (2026-11-24, 16:03 and 16:17): the judge answered with stray lines, then "Correction: let me drop the
  // stray lines. Final answer:" and a usable answer. The whole text was refused and the slower fallback asked. The
  // answer after the model's own last "final answer" is its answer, when the caller can use that.
  it("uses the answer after the model's own 'final answer' when the whole text can't be used", async () => {
    systems({ judge: { model: "a", effort: null, fallbacks: [{ model: "b", effort: null }] } });
    const lines = (t: string) => t.split("\n").every((l) => /^\d+: (?:done|tests|none)(?:, (?:done|tests))*$/.test(l));
    const live = "2: done, tests\n3: none\n5: done\nx: stray\n\nCorrection: let me drop the stray lines. Final answer:\n\n2: done, tests\n5: done";
    const result = await callRole(loadConfig(project, env), "judge", options(proxy({ a: live, b: "1: done" }), { accept: lines }));
    expect(result.text).toBe("2: done, tests\n5: done");
    expect(result.used?.model).toBe("a");
    expect(result.announcements).toEqual([]);
    // Other spellings of it.
    for (const said of ["x: stray\n**Final answer:**\n2: done", "x: stray\nFinal answer: 2: done", "x: stray\n\nFINAL ANSWER\n2: done"]) {
      const r = await callRole(loadConfig(project, env), "judge", options(proxy({ a: said, b: "1: done" }), { accept: lines }));
      expect([r.text, r.used?.model], said).toEqual(["2: done", "a"]);
    }
    // Not when what follows it can't be used either: the fallback is asked, as before.
    const bad = await callRole(loadConfig(project, env), "judge", options(proxy({ a: "x: stray\nFinal answer: maybe", b: "1: done" }), { accept: lines }));
    expect(bad.used?.model).toBe("b");
  });

  it("says when no model has been chosen for the job, and doesn't call anything", async () => {
    systems({});
    const result = await callRole(loadConfig(project, env), "judge", options(proxy({})));
    expect(result).toMatchObject({ unchosen: true, outcome: "patterns" });
    expect(result.announcements[0]).toContain("no model has been chosen for this job yet");
    expect(sent).toHaveLength(0);
  });

  it("says when this machine has no cliproxy recorded, or its key can't be read", async () => {
    systems({ judge: { model: "a", effort: null } });
    const other = await callRole(loadConfig(project, env), "judge", options(proxy({ a: "x" }), { host: "elsewhere" }));
    expect(other.announcements[0]).toContain("this machine (elsewhere) is not in systems.json");
    writeFileSync(join(home, ".claude", "settings.json"), "{}");
    const nokey = await callRole(loadConfig(project, env), "judge", options(proxy({ a: "x" })));
    expect(nokey.announcements[0]).toContain("could not be read");
    expect(JSON.stringify([other, nokey])).not.toContain(KEY);
  });

  it("gives each try the role's time limit, never past the deadline, and stops with a notice when time runs out", async () => {
    systems({ judge: { model: "a", effort: null, timeout_seconds: 4, fallbacks: [{ model: "b", effort: null }, { model: "c", effort: null }] } });
    const clock = { t: 0, cost: 4000 };
    const result = await callRole(loadConfig(project, env), "judge", options(proxy({ a: 0, b: 0, c: "late" }, clock), { deadlineMs: 6000, now: () => clock.t }));
    expect(sent.map((s) => s.timeoutMs)).toEqual([4000, 2000]);
    expect(result.outcome).toBe("patterns");
    expect(result.announcements.at(-1)).toContain("no time left to try c within the hook's limit; using the patterns instead.");
  });

  // No cap without proof it is needed (owner, 2026-11-21): the cliproxy answered every model without max_tokens, and a
  // role without its own time limit gets all the time the hook has left.
  it("sets no answer length, and gives a role without a time limit all the time left", async () => {
    systems({ judge: { model: "a", effort: null, fallbacks: [{ model: "b", effort: null }] } });
    const clock = { t: 0, cost: 3000 };
    await callRole(loadConfig(project, env), "judge", options(proxy({ a: 0, b: "ok" }, clock), { deadlineMs: 9000, now: () => clock.t }));
    expect(sent.map((s) => s.timeoutMs)).toEqual([9000, 6000]);
    for (const s of sent) expect(s.body).not.toHaveProperty("max_tokens");
  });
});

describe("the judge", () => {
  it("reads one of four decisions, from the first word or the only one named", () => {
    expect(parseDecision("confirm")).toBe("confirm");
    expect(parseDecision("Answer.")).toBe("answer");
    expect(parseDecision("**question**")).toBe("question");
    expect(parseDecision("The owner's message is other.")).toBe("other");
    expect(parseDecision("either answer or question")).toBeNull();
    expect(parseDecision("yes")).toBeNull();
  });

  it("gives the model the agent's whole reply, whether a read-back waits, and the owner's whole message", () => {
    const reply = `START${"x".repeat(5000)}END`;
    const prompt = `ask${"y".repeat(6000)}end`;
    const input = judgeInput(reply, prompt, true);
    expect(input).toContain("waiting for the owner's confirmation: yes");
    expect(input).toContain(reply);
    expect(input).toContain(prompt);
  });

  it("moves to the next model when one answers with something that isn't a decision", async () => {
    systems({ judge: { model: "a", effort: null, fallbacks: [{ model: "b", effort: null }] } });
    const judged = await judge(loadConfig(project, env), "Read-back: ...", "yes", true, { deadlineMs: 9000, home, host: "box", post: proxy({ a: "Yes, I think so", b: "confirm" }) });
    expect(judged.decision).toBe("confirm");
    expect(judged.result.announcements).toHaveLength(1);
  });
});
