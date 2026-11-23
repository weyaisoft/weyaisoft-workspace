// @vitest-environment jsdom
// The app's Skills page (owner approved, 2026-11-21): every skill Claude Code can load for the project, an on/off switch
// per skill for this repo (written to the repo's layer, checked first like every other change), and what happened
// with each, labelled a link, not proof.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSkills, setSkillAllowed } from "../src/server/skills.js";
import type { SkillsResponse } from "../src/server/types.js";
import { SkillsView } from "../src/ui/views/Skills.js";

let root: string;
let project: string;
let env: NodeJS.ProcessEnv;

function skill(dir: string, name: string, description: string): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\nBody.\n`);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sieve-app-skills-"));
  project = join(root, "repo");
  mkdirSync(join(project, ".git"), { recursive: true });
  env = { SIEVE_HOME: join(root, "sieve-home"), HOME: join(root, "home"), USERPROFILE: join(root, "home"), PATH: process.env.PATH };
  skill(join(root, "home", ".claude", "skills"), "pptx", "Make and edit PowerPoint decks.");
  skill(join(project, ".claude", "skills"), "release", "Cut a release.");
});
afterEach(() => {
  cleanup();
  rmSync(root, { recursive: true, force: true });
});

describe("the Skills API", () => {
  it("lists every skill, whether this repo allows it, and the counts, without writing Sieve's state", () => {
    const state = join(project, ".sieve", "state");
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "skills.jsonl"), `${JSON.stringify({ at: "t", session: "S", turn: "t", event: "used", skill: "pptx", by: "agent" })}\n`);
    const data = getSkills(project, env);
    expect(data.mode).toBe("all_except");
    expect(data.skills.map((s) => [s.name, s.source, s.allowed])).toEqual([
      ["pptx", "user", true],
      ["release", "project", true],
    ]);
    expect(data.skills[0]!.counts).toMatchObject({ used: 1 });
    expect(data.note).toMatch(/a link, not proof/i);
  });

  it("switches a skill off and on in the repo's layer, keeping the rest of the setting", () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ skills: { suggest: false } }));
    expect(setSkillAllowed(project, env, "pptx", false)).toMatchObject({ saved: true, problems: [] });
    const saved = () => JSON.parse(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8")).skills;
    expect(saved()).toEqual({ suggest: false, mode: "all_except", list: ["pptx"] });
    expect(getSkills(project, env).skills.find((s) => s.name === "pptx")!.allowed).toBe(false);
    setSkillAllowed(project, env, "pptx", true);
    expect(saved()).toEqual({ suggest: false, mode: "all_except", list: [] });
  });

  // The redesign (owner, 2026-11-23): each skill shows the layer that decides whether it runs here.
  it("names the layer that decides each skill: the list's for one it names, the mode's for the rest", () => {
    expect(getSkills(project, env).skills.map((s) => s.decidedBy)).toEqual(["core", "core"]);
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ skills: { list: ["pptx"] } }));
    expect(getSkills(project, env).skills.map((s) => [s.name, s.decidedBy])).toEqual([
      ["pptx", "repo"],
      ["release", "core"],
    ]);
  });
});

describe("the Skills view", () => {
  const data: SkillsResponse = {
    enabled: true,
    mode: "all_except",
    list: ["release"],
    suggest: true,
    skills: [
      { name: "pptx", description: "Make decks.", source: "user", plugin: null, model_invocable: true, allowed: true, decidedBy: "core", counts: { suggested: 2, used: 1, ignored: 1, stopped: 0, turns_used: 1, problems_when_used: 0, turns_not: 3, problems_when_not: 1 } },
      { name: "release", description: "Cut a release.", source: "project", plugin: null, model_invocable: true, allowed: false, decidedBy: "repo", counts: null },
    ],
    turns: { all: 4, with_skill: 1, problems_with_skill: 0, without_skill: 3, problems_without_skill: 1, problems_unplaced: 0 },
    note: "A link, not proof.",
  };

  it("shows each skill with an on/off switch, its counts, and the link note", () => {
    const toggle = vi.fn();
    render(<SkillsView data={data} onToggle={toggle} />);
    expect(screen.getByText("Make decks.")).toBeTruthy();
    expect(screen.getByText(/suggested 2 · used 1 · ignored 1 · stopped 0/)).toBeTruthy();
    expect(screen.getByText("A link, not proof.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("release off"));
    expect(toggle).toHaveBeenCalledWith("release", true);
    fireEvent.click(screen.getByLabelText("pptx on"));
    expect(toggle).toHaveBeenCalledWith("pptx", false);
  });
});
