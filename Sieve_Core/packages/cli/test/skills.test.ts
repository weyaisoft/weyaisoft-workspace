// `sieve skills`: every skill Claude Code can load here, whether this repo allows it, and what happened with each
// (suggested, used, ignored, stopped, and problems beside turns with and without it, as a link). `sieve skills on|off
// <name>` switches one for this repo; `sieve install` also switches off, in Claude Code's own settings, the ones the
// repo doesn't allow.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { run } from "../src/sieve.js";

let root: string;
let project: string;
let env: NodeJS.ProcessEnv;

function skill(dir: string, name: string, description: string): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\nBody.\n`);
}

async function sieve(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await run([...args, "--project", project], env, (l) => lines.push(l));
  return { code, out: lines.join("\n") };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sieve-cli-skills-"));
  project = join(root, "repo");
  mkdirSync(join(project, ".git"), { recursive: true });
  env = { SIEVE_HOME: join(root, "sieve-home"), HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  skill(join(root, "home", ".claude", "skills"), "pptx", "Make and edit PowerPoint decks.");
  skill(join(project, ".claude", "skills"), "release", "Cut a release.");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("lists every skill with where it comes from and whether this repo allows it", async () => {
  const { code, out } = await sieve("skills");
  expect(code).toBe(0);
  expect(out).toMatch(/on\s+pptx\s+\(user\)/);
  expect(out).toMatch(/on\s+release\s+\(project\)/);
  expect(out).toContain("Make and edit PowerPoint decks.");
  expect(out).toContain("sieve skills: 2 skills, 2 allowed here (all except those listed).");
});

it("switches one off and on again for this repo, in the repo's layer", async () => {
  expect((await sieve("skills", "off", "pptx")).out).toContain("pptx is now off in this repo");
  expect(JSON.parse(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8")).skills).toEqual({ mode: "all_except", list: ["pptx"] });
  expect((await sieve("skills")).out).toMatch(/off\s+pptx/);
  expect((await sieve("skills", "on", "pptx")).out).toContain("pptx is now on in this repo");
  expect(JSON.parse(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8")).skills).toEqual({ mode: "all_except", list: [] });
  expect((await sieve("skills", "off")).code).toBe(2);
});

it("shows what happened per skill, labelled a link, not proof", async () => {
  const state = join(project, ".sieve", "state");
  mkdirSync(state, { recursive: true });
  const lines = [
    { at: "t1", session: "S", turn: "t1", event: "suggested", skill: "pptx", by: "judge" },
    { at: "t1", session: "S", turn: "t1", event: "used", skill: "pptx", by: "agent" },
    { at: "t2", session: "S", turn: "t1", event: "turn", suggested: ["pptx"], used: ["pptx"], stopped: [] },
  ];
  writeFileSync(join(state, "skills.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const { out } = await sieve("skills");
  expect(out).toMatch(/pptx.*suggested 1, used 1, ignored 0, stopped 0/);
  expect(out).toContain("Turns: 1, 1 with a skill used");
  expect(out).toMatch(/a link, not proof/i);
});

it("install writes skillOverrides off for a skill the repo doesn't allow", async () => {
  await sieve("skills", "off", "release");
  const { code, out } = await sieve("install");
  expect(code).toBe(0);
  expect(out).toContain("switched off in Claude Code's settings: release");
  expect(JSON.parse(readFileSync(join(project, ".claude", "settings.json"), "utf8")).skillOverrides).toEqual({ release: "off" });
  await sieve("skills", "on", "release");
  await sieve("install");
  expect(JSON.parse(readFileSync(join(project, ".claude", "settings.json"), "utf8")).skillOverrides).toBeUndefined();
  expect(existsSync(join(project, ".claude", "settings.json"))).toBe(true);
});
