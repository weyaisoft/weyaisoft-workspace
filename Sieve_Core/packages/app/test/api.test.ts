// The app's JSON API (owner approved the app, 2026-11-21): each view reads the project's Sieve files through the
// core's own functions, against a temp project made the way the core's tests make one.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getBuckets, getCheck, getModels, getRules, getSession, getSessions, getSettings } from "../src/server/api.js";

let project: string;
let env: NodeJS.ProcessEnv;

const item = (id: string, text: string, status: string, extra: object = {}) => ({
  id,
  text,
  status,
  quote: `said: ${text}`,
  source: { session: "S1", role: "owner", at: "2026-11-21T10:00:00Z" },
  history: [],
  ...extra,
});

function write(path: string, content: object | string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
}

const repo = (name: string) => join(project, ".sieve", "config", name);
const state = (...parts: string[]) => join(project, ".sieve", "state", ...parts);
// A secret-looking value built at run time, so no file holds one (the no_secrets rule).
const lookalike = ["ghp", "_", "Q".repeat(12), "7".repeat(12)].join("");

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-app-"));
  env = { SIEVE_HOME: join(project, "home"), HOME: join(project, "home"), USERPROFILE: join(project, "home"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("buckets", () => {
  it("lists every bucket in order with its live items, status, source and quote", () => {
    write(state("buckets", "questions.json"), { items: [item("q-1", "Which port?", "open"), item("q-2", "Which colour?", "answered")] });
    write(state("buckets", "decisions.json"), { items: [item("d-1", "Use React", "current", { reason: "owner chose it" })] });
    const { buckets } = getBuckets(project, env, false);
    expect(buckets.map((b) => b.number)).toEqual([...buckets.map((b) => b.number)].sort((a, b) => a - b));
    const questions = buckets.find((b) => b.key === "questions")!;
    expect(questions.items.map((i) => i.id)).toEqual(["q-1"]);
    expect(questions.items[0]).toMatchObject({ status: "open", quote: "said: Which port?", source: { session: "S1", role: "owner" } });
    expect(questions.settledCount).toBe(1);
    expect(buckets.find((b) => b.key === "decisions")!.items[0]!.reason).toBe("owner chose it");
  });

  // The tie-break reading (2026-11-24, r-a655753a): what stays split is left out of the brief but kept in the app.
  it("keeps an item still marked unsure, with why", () => {
    write(state("buckets", "commitments_tasks.json"), { items: [item("c-1", "Log cache misses", "outstanding", { unsure: "filed by 1 of 2 readings; the tie-break reading said completed" })] });
    const tasks = getBuckets(project, env, false).buckets.find((b) => b.key === "commitments_tasks")!;
    expect(tasks.items.map((i) => [i.id, i.unsure])).toEqual([["c-1", "filed by 1 of 2 readings; the tie-break reading said completed"]]);
  });

  it("shows settled items on request, marked as settled", () => {
    write(state("buckets", "questions.json"), { items: [item("q-1", "Which port?", "open"), item("q-2", "Which colour?", "answered")] });
    const questions = getBuckets(project, env, true).buckets.find((b) => b.key === "questions")!;
    expect(questions.items.map((i) => [i.id, i.settled])).toEqual([
      ["q-1", false],
      ["q-2", true],
    ]);
  });

  // Problems got statuses, and tasks a deferred one (2026-11-24): a fixed or retracted problem is settled, as the brief
  // leaves it out; one filed before problems had statuses is open; a deferred task is still to do, so it stays listed.
  it("reads the problems' and tasks' statuses from the config: fixed and retracted problems are settled, deferred tasks aren't", () => {
    write(state("buckets", "problems_corrections.json"), { items: [item("p-1", "The build broke", "open"), item("p-2", "Pushed to main", ""), item("p-3", "Repair ran late", "fixed"), item("p-4", "Judge timed out", "retracted")] });
    write(state("buckets", "commitments_tasks.json"), { items: [item("c-1", "Publish to npm", "deferred"), item("c-2", "Add the export", "outstanding")] });
    const { buckets } = getBuckets(project, env, false);
    const problems = buckets.find((b) => b.key === "problems_corrections")!;
    expect(problems.statuses).toEqual(["open", "fixed", "retracted"]);
    expect(problems.items.map((i) => i.id)).toEqual(["p-1", "p-2"]);
    expect(problems.settledCount).toBe(2);
    const tasks = buckets.find((b) => b.key === "commitments_tasks")!;
    expect(tasks.statuses).toContain("deferred");
    expect(tasks.items.map((i) => i.id)).toEqual(["c-1", "c-2"]);
  });

  it("gives the current state and says where the record-fed buckets come from", () => {
    write(state("buckets", "current_state.json"), { items: [item("s-current", "The app is being built", "")] });
    const { buckets } = getBuckets(project, env, false);
    expect(buckets.find((b) => b.key === "current_state")!.items[0]!.text).toBe("The app is being built");
    expect(buckets.find((b) => b.key === "actions")!.note).toMatch(/after-tool record/);
  });

  it("reads the Rules bucket's own file (rules, not items) without failing, and points to the Rules view", () => {
    // Found live (2026-11-21): state/buckets/rules.json holds { fingerprint, files, rules }, not { items }.
    write(state("buckets", "rules.json"), { fingerprint: "f", files: [], rules: [{ id: "r1", text: "Test first.", file: "CLAUDE.md", line: 1, section: "", applies: null, moments: null }] });
    write(state("buckets", "results_evidence.json"), { something: "else" });
    const { buckets } = getBuckets(project, env, false);
    const rules = buckets.find((b) => b.key === "rules")!;
    expect(rules.items).toEqual([]);
    expect(rules.note).toMatch(/Rules/);
    expect(buckets.find((b) => b.key === "results_evidence")!.items).toEqual([]);
  });

  it("never shows a secret-looking value an item happens to hold", () => {
    write(state("buckets", "knowledge_facts.json"), { items: [item("k-1", `the token was ${lookalike}`, "established")] });
    const text = JSON.stringify(getBuckets(project, env, false));
    expect(text).not.toContain(lookalike);
    expect(text).toContain("<redacted>");
  });
});

describe("rules", () => {
  it("lists the core rules with their checks and whether each is on, with the layer that switched it", () => {
    write(repo("rules.json"), { rules: [{ id: "edit_with_tools", enabled: false }] });
    const { rules } = getRules(project, env);
    const secrets = rules.find((r) => r.id === "no_secrets")!;
    expect(secrets.enabled).toBe(true);
    expect(secrets.checks.length).toBeGreaterThan(0);
    expect(rules.find((r) => r.id === "edit_with_tools")).toMatchObject({ enabled: false, enabledBy: "repo" });
  });

  it("gives each pattern's examples with pass or fail, from the core's runExamples", () => {
    write(repo("rules.json"), {
      patterns: { "mine.word": { what: "a word", regex: "^hello", flags: "", must_match: ["hello there", "goodbye"], must_not_match: ["say hello"] } },
    });
    const mine = getRules(project, env).patterns.find((p) => p.name === "mine.word")!;
    expect(mine.layers).toContain("repo");
    expect(mine.examples).toEqual([
      { text: "hello there", must: "match", pass: true },
      { text: "goodbye", must: "match", pass: false },
      { text: "say hello", must: "not match", pass: true },
    ]);
    const core = getRules(project, env).patterns.filter((p) => p.name !== "mine.word");
    expect(core.length).toBeGreaterThan(0);
    expect(core.every((p) => p.failures.length === 0)).toBe(true);
  });

  it("lists the Rules bucket from the CLAUDE.md files Claude Code loads, without writing state", () => {
    write(join(project, "CLAUDE.md"), "# Rules\n\n- Always test first.\n- Never force-push.\n");
    const { claudeRules } = getRules(project, env);
    const texts = claudeRules.flatMap((f) => f.rules.map((r) => r.text));
    expect(texts).toEqual(expect.arrayContaining(["Always test first.", "Never force-push."]));
    expect(claudeRules.map((f) => f.file)).toContain(join(project, "CLAUDE.md"));
  });
});

describe("settings and hooks", () => {
  it("gives every merged setting with the layer it came from, and the repo layer's own file", () => {
    write(repo("settings.json"), { readback: { judge: true } });
    const result = getSettings(project, env);
    expect(result.settings).toContainEqual({ path: "settings.readback.judge", value: "true", layer: "repo" });
    expect(result.settings).toContainEqual({ path: "settings.readback.enabled", value: "true", layer: "core" });
    expect(result.repo.settings).toEqual({ readback: { judge: true } });
  });

  it("gives the hooks' parts per event and each event's moment", () => {
    const { hooks } = getSettings(project, env);
    const prompt = hooks.events.find((e) => e.event === "UserPromptSubmit")!;
    expect(prompt.moment).toBe("before_execution");
    expect(prompt.parts).toContain("readback");
  });
});

describe("models", () => {
  it("gives the roles, the cliproxies, where keys are kept, and the history of switches", () => {
    write(repo("systems.json"), {
      keys: { proxy: { machine: "pc", file: "~/.cli-proxy/config.yaml", field: "api-keys[0]", read_with: "dotenv" } },
    });
    write(state("models.jsonl"), `${JSON.stringify({ at: "2026-11-21T10:00:00Z", role: "judge", outcome: "fallback", announcements: ["switched"] })}\n`);
    const models = getModels(project, env);
    expect(models.roles.judge).toBeDefined();
    expect(models.keys.proxy).toMatchObject({ file: "~/.cli-proxy/config.yaml", field: "api-keys[0]" });
    expect(models.history).toEqual([expect.objectContaining({ role: "judge", outcome: "fallback" })]);
  });
});

describe("sessions", () => {
  it("lists sessions and gives one's record, read-back state and reading-pass log", () => {
    write(state("S1", "actions.jsonl"), `${JSON.stringify({ at: "t1", tool: "Bash", ok: true, input: "ls" })}\n${JSON.stringify({ at: "t2", tool: "Edit", ok: false, error: "no" })}\n`);
    write(state("S1", "readback.json"), { pending: { owner: "yes do it", at: "t3" }, confirmed: [] });
    write(state("S1", "reading.json"), { offset: 120 });
    write(state("reading.jsonl"), `${JSON.stringify({ at: "t4", session: "S1", filed: 2 })}\n${JSON.stringify({ at: "t5", session: "S2", filed: 9 })}\n`);
    write(state("buckets", "questions.json"), { items: [] });
    const sessions = getSessions(project, env).sessions;
    expect(sessions.map((s) => s.id)).toEqual(["S1"]);
    expect(sessions[0]).toMatchObject({ actions: 2, pending: true });
    const one = getSession(project, env, "S1")!;
    expect(one.actions.map((a) => a.tool)).toEqual(["Bash", "Edit"]);
    expect(one.readback).toMatchObject({ pending: { owner: "yes do it" } });
    expect(one.reading.offset).toBe(120);
    expect(one.reading.log).toEqual([expect.objectContaining({ filed: 2 })]);
  });

  it("refuses a session id that tries to leave the state folder", () => {
    expect(getSession(project, env, "..")).toBeNull();
    expect(getSession(project, env, "missing")).toBeNull();
  });
});

describe("check", () => {
  it("gives sieve check's problems and warnings", () => {
    write(repo("settings.json"), { readbak: true });
    write(repo("rules.json"), { rules: [{ id: "edit_with_tools", enabled: false }] });
    const result = getCheck(project, env);
    expect(result.problems.join("\n")).toContain("settings.readbak (repo): not a setting Sieve knows");
    expect(result.warnings.join("\n")).toContain("rule edit_with_tools is switched off");
  });
});
