// Calling a model for one of Sieve's jobs: through this machine's cliproxy only, the role's model then each fallback
// in order, within the hook's time, and never silently (owner, 2026-11-21): every switch comes back as an announcement.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { callRole, modelsRecord, type Post } from "../src/models.js";
import { checkConfig } from "../src/check.js";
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

// Pictures in a model call: core change 1 of the visual design (docs/design/visual-atlas.md §1, c-38842f78). Checked
// before building: the cliproxy took a text part and an image_url part with a PNG data URL, and two models answered.
// No picture goes to a model unless the repo switches it on (§16): settings models.images, off in the core.
describe("pictures in a model call", () => {
  const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const red = Buffer.concat([SIGNATURE, Buffer.from("a red square")]);
  const blue = Buffer.concat([SIGNATURE, Buffer.from("a blue square, larger")]);
  const allow = (images: unknown = true) => {
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ models: { images } }));
  };

  it("leaves a call without pictures byte-for-byte as it was", async () => {
    systems({ judge: { model: "a", effort: "low", fallbacks: [{ model: "b", effort: null }] } });
    allow();
    await callRole(loadConfig(project, env), "judge", options(proxy({ a: 503, b: "ok" })));
    await callRole(loadConfig(project, env), "judge", options(proxy({ a: "ok" }), { images: [] }));
    expect(sent.map((s) => JSON.stringify(s.body))).toEqual([
      '{"model":"a","messages":[{"role":"system","content":"s"},{"role":"user","content":"u"}],"reasoning_effort":"low"}',
      '{"model":"b","messages":[{"role":"system","content":"s"},{"role":"user","content":"u"}]}',
      '{"model":"a","messages":[{"role":"system","content":"s"},{"role":"user","content":"u"}],"reasoning_effort":"low"}',
    ]);
  });

  it("sends the text, then each picture as a PNG data URL, naming the pictures in order in the text", async () => {
    systems({ judge: { model: "a", effort: null } });
    allow();
    const images = [
      { label: "the header, before", png: red },
      { label: "the header, after", png: blue.toString("base64") },
    ];
    const result = await callRole(loadConfig(project, env), "judge", options(proxy({ a: "Red, then blue" }), { images }));
    expect(result.text).toBe("Red, then blue");
    expect(sent[0]!.body.messages).toEqual([
      { role: "system", content: "s" },
      {
        role: "user",
        content: [
          { type: "text", text: "u\n\nPictures, in order:\n1. the header, before\n2. the header, after" },
          { type: "image_url", image_url: { url: `data:image/png;base64,${red.toString("base64")}` } },
          { type: "image_url", image_url: { url: `data:image/png;base64,${blue.toString("base64")}` } },
        ],
      },
    ]);
    expect(result.images).toEqual({ count: 2, bytes: red.length + blue.length });
  });

  it("refuses pictures, with a clear error and no call, unless the repo switches them on", async () => {
    systems({ judge: { model: "a", effort: null } });
    const images = [{ label: "x", png: red }];
    await expect(callRole(loadConfig(project, env), "judge", options(proxy({ a: "ok" }), { images }))).rejects.toThrow(/settings models\.images is off/);
    allow(false);
    await expect(callRole(loadConfig(project, env), "judge", options(proxy({ a: "ok" }), { images }))).rejects.toThrow(/settings models\.images is off/);
    expect(sent).toHaveLength(0);
  });

  it("refuses a picture that isn't a PNG, or has no bytes, before any call", async () => {
    systems({ judge: { model: "a", effort: null } });
    allow();
    const config = loadConfig(project, env);
    for (const png of [Buffer.from("GIF89a....."), Buffer.from("plain text").toString("base64"), "", Buffer.alloc(0)]) {
      await expect(callRole(config, "judge", options(proxy({ a: "ok" }), { images: [{ label: "the shot", png }] })), String(png)).rejects.toThrow(/"the shot" is not a PNG/);
    }
    expect(sent).toHaveLength(0);
  });

  it("falls back like any other call when a model fails a call with pictures, announced as usual", async () => {
    systems({ judge: { model: "a", effort: null, fallbacks: [{ model: "b", effort: null }] } });
    allow();
    const result = await callRole(loadConfig(project, env), "judge", options(proxy({ a: 400, b: "Red" }), { images: [{ label: "x", png: red }] }));
    expect(result).toMatchObject({ text: "Red", used: { model: "b" }, images: { count: 1, bytes: red.length } });
    expect(result.announcements).toEqual(["Sieve (judge): a failed (the cliproxy said 400: upstream said no); switching to b."]);
    expect(sent.map((s) => s.body.messages)).toEqual([sent[0]!.body.messages, sent[0]!.body.messages]);
  });

  it("the models record notes how many pictures and their total bytes, never the bytes", async () => {
    systems({ judge: { model: "a", effort: null } });
    allow();
    const withImages = await callRole(loadConfig(project, env), "judge", options(proxy({ a: "Red" }), { images: [{ label: "x", png: red }] }));
    const line = JSON.stringify(modelsRecord(withImages));
    expect(modelsRecord(withImages).images).toEqual({ count: 1, bytes: red.length });
    expect(line).not.toContain(red.toString("base64"));
    expect(line).not.toContain("a red square");
    const textOnly = await callRole(loadConfig(project, env), "judge", options(proxy({ a: "ok" })));
    expect(Object.keys(modelsRecord(textOnly))).toEqual(["role", "outcome", "used", "attempts", "announcements"]);
  });

  it("is off in the core, says why, and sieve check refuses anything but true or false", () => {
    systems({ judge: { model: "a", effort: null } });
    const config = loadConfig(project, env);
    expect(config.settings.models?.images).toBe(false);
    expect(config.settings.models?.what).toMatch(/§16/);
    expect(checkConfig(project, env).problems.join("\n")).not.toMatch(/models\.images/);
    allow("yes");
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/settings\.models\.images \(repo\): must be true or false, not "yes"/);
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
