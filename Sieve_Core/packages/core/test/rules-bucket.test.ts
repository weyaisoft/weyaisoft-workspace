// The Rules bucket (part 2; docs/design/buckets.md, 1): what the written rule files say. CLAUDE.md and the files it
// loads, one rule per line of such a file (a wrapped bullet or paragraph is one line), each with its file, line and
// section. A rule changes only when its file changes, and each change is kept.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseRules, refreshRules, ruleFiles } from "../src/rules.js";

let root: string;
let home: string;
let project: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sieve-rules-"));
  home = join(root, "home");
  project = join(root, "work", "repo", "app");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(project, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("reading rules from a rule file", () => {
  const text = [
    "# Project",
    "",
    "Sieve keeps the right things in an agent's context and enforces",
    "the owner's rules.",
    "",
    "## Hard rules",
    "",
    "- No secrets in code, commits or logs. Never print `.env` values,",
    "  tokens or config files whole.",
    "- Tests run fail-fast.",
    "1. Read `docs/open-commitments.md` first.",
    "",
    "| PC | Address |",
    "|---|---|",
    "| windows-host | 100.64.0.69 |",
    "",
    "```bash",
    "npm test",
    "```",
    "<!-- a note to self -->",
    "### Replies",
    "* **Short, plain replies.** The answer first.",
  ].join("\n");

  it("takes each bullet, numbered item, paragraph and table row as one rule, joining wrapped lines", () => {
    const rules = parseRules(text, "CLAUDE.md");
    expect(rules.map((r) => r.text)).toEqual([
      "Sieve keeps the right things in an agent's context and enforces the owner's rules.",
      "No secrets in code, commits or logs. Never print `.env` values, tokens or config files whole.",
      "Tests run fail-fast.",
      "Read `docs/open-commitments.md` first.",
      "PC: windows-host; Address: 100.64.0.69",
      "**Short, plain replies.** The answer first.",
    ]);
  });

  it("keeps each rule's file, first line and section", () => {
    const rules = parseRules(text, "CLAUDE.md");
    expect(rules[1]).toMatchObject({ file: "CLAUDE.md", line: 8, section: "Project > Hard rules" });
    expect(rules[5]).toMatchObject({ line: 22, section: "Project > Hard rules > Replies" });
    expect(rules[0]!.section).toBe("Project");
  });

  it("gives the same rule the same id wherever it moves, and different rules different ids", () => {
    const a = parseRules("- Tests run fail-fast.\n- No force-push.", "CLAUDE.md");
    const b = parseRules("# New heading\n\n- No force-push.\n- Tests run fail-fast.", "CLAUDE.md");
    expect(a[0]!.id).toBe(b[1]!.id);
    expect(a[0]!.id).not.toBe(a[1]!.id);
  });
});

describe("which files are rule files", () => {
  it("reads the global CLAUDE.md, every CLAUDE.md and CLAUDE.local.md from the root down to the project, and what they load", () => {
    writeFileSync(join(home, ".claude", "CLAUDE.md"), "- Global rule.\n@~/.claude/extra.md\n");
    writeFileSync(join(home, ".claude", "extra.md"), "- Loaded from the global file.\n");
    writeFileSync(join(root, "work", "CLAUDE.md"), "- Workspace rule.\n");
    writeFileSync(join(project, "CLAUDE.md"), "- Project rule. See @docs/style.md for style.\n");
    writeFileSync(join(project, "CLAUDE.local.md"), "- Local rule.\n");
    mkdirSync(join(project, "docs"));
    writeFileSync(join(project, "docs", "style.md"), "- Style rule.\n@../CLAUDE.md\n");
    const files = ruleFiles(project, home);
    expect(files).toEqual([
      join(home, ".claude", "CLAUDE.md"),
      join(home, ".claude", "extra.md"),
      join(root, "work", "CLAUDE.md"),
      join(project, "CLAUDE.md"),
      join(project, "docs", "style.md"),
      join(project, "CLAUDE.local.md"),
    ]);
  });

  it("ignores an @ that is an email, a package name or inside code, and a file that doesn't exist", () => {
    writeFileSync(join(project, "CLAUDE.md"), "- Mail me@example.com. Use `@types/node`.\n- See @missing.md.\n");
    expect(ruleFiles(project, home)).toEqual([join(project, "CLAUDE.md")]);
  });
});

describe("the Rules bucket", () => {
  const bucket = () => JSON.parse(readFileSync(join(project, ".sieve", "state", "buckets", "rules.json"), "utf8"));

  it("fills the bucket from the rule files, each rule with its file and line", () => {
    writeFileSync(join(home, ".claude", "CLAUDE.md"), "- No force-push or history rewrite.\n");
    writeFileSync(join(project, "CLAUDE.md"), "# App\n\n- Tests run fail-fast.\n");
    const result = refreshRules(project, home, join(project, ".sieve", "state"), "2026-11-21T00:00:00Z");
    expect(result.changed).toBe(true);
    const b = bucket();
    expect(b.rules.map((r: { text: string }) => r.text)).toEqual(["No force-push or history rewrite.", "Tests run fail-fast."]);
    // Each rule's kind and when it applies are filled since 2026-11-24 (S12); nothing enforces this one (S35).
    expect(b.rules[1]).toMatchObject({ file: join(project, "CLAUDE.md"), line: 3, section: "App", kind: "rule", applies: "always", moments: null, enforced: [] });
  });

  it("changes only when a rule file changes, and keeps a record of each change", () => {
    const state = join(project, ".sieve", "state");
    writeFileSync(join(project, "CLAUDE.md"), "- Tests run fail-fast.\n");
    expect(refreshRules(project, home, state, "t1").changed).toBe(true);
    expect(refreshRules(project, home, state, "t2").changed).toBe(false);
    writeFileSync(join(project, "CLAUDE.md"), "- Tests run fail-fast.\n- No force-push.\n");
    const third = refreshRules(project, home, state, "t3");
    expect(third).toMatchObject({ changed: true, added: 1, removed: 0 });
    const history = readFileSync(join(state, "buckets", "rules-history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(history.map((h: { at: string }) => h.at)).toEqual(["t1", "t3"]);
    expect(history[1].added).toEqual(["No force-push."]);
  });

  it("keeps what a later reading pass learned about a rule while its text stays the same", () => {
    const state = join(project, ".sieve", "state");
    writeFileSync(join(project, "CLAUDE.md"), "- Tests run fail-fast.\n");
    refreshRules(project, home, state, "t1");
    const b = bucket();
    b.rules[0].applies = "whenever tests run";
    b.rules[0].moments = ["before_tool"];
    writeFileSync(join(state, "buckets", "rules.json"), JSON.stringify(b));
    writeFileSync(join(project, "CLAUDE.md"), "# Testing\n\n- Tests run fail-fast.\n- New rule.\n");
    refreshRules(project, home, state, "t2");
    expect(bucket().rules[0]).toMatchObject({ text: "Tests run fail-fast.", applies: "whenever tests run", moments: ["before_tool"], line: 3 });
    expect(existsSync(join(state, "buckets", "rules.json"))).toBe(true);
  });
});

describe("the Rules bucket in the hook", () => {
  it("is filled before the owner's message is read, and switched on at UserPromptSubmit by the core's hooks.json", async () => {
    const { handle } = await import("../src/hook.js");
    writeFileSync(join(project, "CLAUDE.md"), "- Tests run fail-fast.\n");
    await handle({ hook_event_name: "UserPromptSubmit", session_id: "S", cwd: project, prompt: "hello" }, { SIEVE_HOME: join(root, "sieve-home"), HOME: home });
    const b = JSON.parse(readFileSync(join(project, ".sieve", "state", "buckets", "rules.json"), "utf8"));
    expect(b.rules.map((r: { text: string }) => r.text)).toContain("Tests run fail-fast.");
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    expect(hooks.parts.UserPromptSubmit[0]).toBe("rules");
  });
});
