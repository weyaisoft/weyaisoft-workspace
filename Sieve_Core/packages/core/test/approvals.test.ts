// Approvals that end or get spent wrongly (docs/reference-faults.md, group 2), on cases other than the fault tests':
// other wordings, other shapes, several read-backs at once. Each runs with the agent doing nothing special.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { handle } from "../src/hook.js";
import { namedReasons } from "../src/parts/changes.js";
import { approvedList, itemId, onPrompt, onTool, patternDecision, type ReadbackState } from "../src/parts/readback.js";

let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const config = () => loadConfig(project, env);
const root = () => join(project, ".sieve", "state");
const folder = () => join(root(), "A");
const state = () => JSON.parse(readFileSync(join(folder(), "readback.json"), "utf8")) as ReadbackState;
const T = (minute: number) => new Date(Date.UTC(2026, 10, 23, 10, minute)).toISOString();
const rb = (items: string[], extra = "") => `Read-back:\n${items.map((t, i) => `${i + 1}. ${t}`).join("\n")}\n${extra}\nConfirm?`;
const PLAN = rb(["Write the fault list", "Fix group 1", "Fix group 2", "Fix group 3", "Fix the remaining groups, one pull request each"]);
/** The owner's message as the read-back reads it (the patterns, or the judge's decision when given). */
const owner = (before: string, prompt: string, minute: number, decision?: Parameters<typeof onPrompt>[5]) => onPrompt(config(), folder(), before, prompt, T(minute), decision);
const named = (text: string) => namedReasons(config(), root(), folder(), text);

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-approvals-"));
  env = { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH };
  transcript = join(project, "session.jsonl");
  mkdirSync(folder(), { recursive: true });
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("a confirmed read-back stays approved until replaced or withdrawn (owner, 2026-11-23)", () => {
  // Found live: after the five-item plan was confirmed, "what is measure-vscode.json" ended it, and every commit naming
  // "item 5" was refused. Questions, thanks, remarks and new requests, by the patterns and by the judge, end nothing.
  for (const [prompt, decision] of [
    ["what is measure-vscode.json", undefined],
    ["what is measure-vscode.json", "question"],
    ["thanks!", undefined],
    ["the apps not open", undefined],
    ["why are you stuck thinking", "other"],
    ["now look at the logs", "answer"],
  ] as [string, Parameters<typeof onPrompt>[5]][]) {
    it(`a commit naming item 5 still ties to it after: ${prompt} (${decision ?? "patterns"})`, () => {
      owner(PLAN, "confirm", 0);
      owner("The fault list is written.", prompt, 5, decision);
      expect(state().confirmed[0]!.ended).toBeUndefined();
      expect(named("Sieve_Core: compaction repair (item 5, group 3)").items.map((i) => i.text)).toEqual(["Fix the remaining groups, one pull request each"]);
    });
  }

  it("ties a number in several open read-backs to the latest that has it, and says so; an item's id names the earlier one", () => {
    owner(PLAN, "confirm", 0);
    owner(rb(["Switch the judge on by default", "Make the fallback stop misreading"]), "yes", 10);
    expect(state().confirmed.every((c) => !c.ended)).toBe(true);
    const two = named("Fix the fallback (item 2)");
    expect(two.items.map((i) => i.text)).toEqual(["Make the fallback stop misreading"]);
    expect(two.note).toMatch(/item 2 is in 2 open read-backs; taken from the latest/);
    // only the plan has an item 5: no ambiguity
    expect(named("item 5").items.map((i) => i.text)).toEqual(["Fix the remaining groups, one pull request each"]);
    expect(named("item 5").note).toBeUndefined();
    // the plan's item 2, by its lasting id
    const id = itemId("A", T(0), 2);
    expect(named(`group 1 (${id})`).items.map((i) => i.text)).toEqual(["Fix group 1"]);
  });

  // Found live 2026-11-25 (p-06bab83d, cause shown 2026-11-26): the latest read-back listed "2. Publish 0.2.0 after
  // checking: still open", not approved; a commit naming "item 2" for that work fell through to the day before's
  // read-back, whose item 2 was approved, and was judged against unrelated work. A number the latest read-back lists
  // is that read-back's: still open there, it names nothing approved, and the note says why.
  it("a number the latest read-back lists but leaves open names nothing, rather than an older read-back's item", () => {
    owner(PLAN, "confirm", 0);
    owner(rb(["Get the token from .env", "Publish 0.2.0 after checking: still open, since your message doesn't say it"]), "confirm", 10);
    expect(state().confirmed).toHaveLength(2);
    const two = named("published READMEs (item 2)");
    expect(two.items).toEqual([]);
    expect(two.note).toMatch(/item 2 .*still open/);
    // A number only the older read-back lists still ties to it.
    expect(named("item 5").items.map((i) => i.text)).toEqual(["Fix the remaining groups, one pull request each"]);
  });

  it("tells the agent the ids when a newly confirmed read-back shares item numbers with an open one", () => {
    owner(PLAN, "confirm", 0);
    const told = owner(rb(["Switch the judge on", "Fix the fallback"]), "yes", 10);
    expect(told).toContain(`item 1 = ${itemId("A", T(10), 1)}`);
  });

  it("ends the items the owner withdraws, or the whole read-back, and nothing else", () => {
    owner(PLAN, "confirm", 0);
    expect(owner("Group 1 is merged.", "actually, drop item 2", 5)).toMatch(/withdrew item 2/);
    expect(named("item 2").items).toEqual([]);
    expect(named("item 3").items).toHaveLength(1);
    expect(owner("Group 2 is merged.", "no, scrap the plan", 6)).toMatch(/withdrew the read-back/);
    expect(named("item 3").items).toEqual([]);
    // "drop the cache table" asks for work: it withdraws nothing
    owner(PLAN, "confirm", 7);
    owner("Done.", "drop the cache table", 8);
    expect(named("item 3").items).toHaveLength(1);
  });

  it("ends an earlier read-back that a later confirmed one says it replaces, or repeats in full", () => {
    owner(rb(["Use Redis for the cache"]), "yes", 0);
    owner(rb(["Use Memcached for the cache"], "This replaces the earlier read-back."), "yes", 5);
    expect(state().confirmed[0]).toMatchObject({ ended_why: "replaced", replaced_by: T(5) });
    owner(rb(["Rename beta", "Add a changelog"]), "yes", 10);
    owner(rb(["Rename beta", "Add a changelog", "Tag the release"]), "yes", 15);
    expect(state().confirmed[2]).toMatchObject({ ended_why: "replaced" });
    expect(state().confirmed[1]!.ended).toBeUndefined();
  });

  it("keeps a read-back recorded before the owner's rule changed open, though it carries an old `ended`", () => {
    writeFileSync(join(folder(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: PLAN, owner: "confirm", at: T(0), ended: T(1) }] }));
    expect(named("item 5 (group 2)").items).toHaveLength(1);
  });
});

describe("a go-ahead to resume confirmed work goes straight through (d-956c63e3)", () => {
  // Found live, 2026-11-23: the owner interrupted running work; the agent asked "restart them, or hold?"; the owner's
  // "continue" was read as an answer (by the judge), and every change waited for a second confirm.
  const ASKED = "Your interrupt stopped all three. Nothing is running now. Do you want them restarted, or the second wave held?";
  for (const [prompt, decision] of [
    ["continue", "answer"],
    ["continue", undefined],
    ["ok carry on", "answer"],
    ["keep going!", "other"],
    ["resume please", undefined],
  ] as [string, Parameters<typeof onPrompt>[5]][]) {
    it(`"${prompt}" (${decision ?? "patterns"}) asks for no read-back and holds nothing`, () => {
      owner(PLAN, "confirm", 0);
      const told = owner(ASKED, prompt, 30, decision);
      expect(told).toMatch(/go-ahead on work they already confirmed/);
      expect(told).not.toContain("Read-back:");
      expect(state().pending).toBeNull();
      expect(onTool(config(), folder(), "Edit", { file_path: "a.ts" })).toBeNull();
      // nothing new is confirmed: the plan's items stay the ones named
      expect(state().confirmed).toHaveLength(1);
      expect(named("item 5").items).toHaveLength(1);
    });
  }

  it("makes the agent's words name the confirmed items again after a new request", () => {
    owner(PLAN, "confirm", 0);
    owner("Done.", "now look at the logs", 10);
    expect(state().request).toBeDefined();
    owner("Logs read.", "continue", 20);
    expect(state().request).toBeUndefined();
  });

  for (const prompt of ["continue with the rename instead", "continue, but skip item 2", "carry on with the new cache"]) {
    it(`asks for the read-back when the go-ahead adds or changes something: ${prompt}`, () => {
      owner(PLAN, "confirm", 0);
      expect(owner(ASKED, prompt, 30)).toContain("Read-back:");
      expect(state().pending).not.toBeNull();
    });
  }

  it("asks for the read-back when nothing was confirmed, or a new read-back is shown", () => {
    expect(owner(ASKED, "continue", 30)).toContain("Read-back:");
    owner(PLAN, "confirm", 31);
    // with a read-back shown, "continue" is read against that read-back, not taken as a resume
    expect(owner(rb(["Delete the old branch"]), "continue", 40)).not.toMatch(/go-ahead on work they already confirmed/);
  });
});

describe("the pattern fallback (what runs when no model answers)", () => {
  const RENAME = rb(["Rename beta to shout"]);
  it("takes a yes followed by a new request as no yes to a read-back about something else (S131, other wordings)", () => {
    for (const prompt of ["sure, also bump the version", "yes, and add retries to fetch()", "ok, write the changelog"]) {
      expect(patternDecision(config(), RENAME, prompt), prompt).not.toBe("confirm");
    }
    // and still takes a yes as a yes (the owner's own words from this repo's read-backs: "confirm", "yes to all 3")
    for (const prompt of ["ok do it", "yes, go ahead", "yes, rename it", "sure, rename beta", "yep, thanks", "confirm", "Confirmed", "yes confirmed", "yes to all 3", "yes to all"]) {
      expect(patternDecision(config(), RENAME, prompt), prompt).toBe("confirm");
    }
  });

  it("takes an acknowledgement before a question as a question, and before a remark as nothing to read back (S124, other wordings)", () => {
    const STATUS = "I've merged the fix and the tests pass.";
    expect(patternDecision(config(), STATUS, "thanks, why is it slow?")).toBe("question");
    expect(patternDecision(config(), STATUS, "right. where does it live?")).toBe("question");
    expect(patternDecision(config(), STATUS, "cool, carry on")).toBe("other");
    expect(patternDecision(config(), STATUS, "ok")).toBe("answer");
  });

  it("reads back an owner's statement that prompts work, so the work is tied to the read-back's items (L41, S132, other wordings)", () => {
    for (const [before, prompt] of [
      ["Let me know once the token is in .env.", "I've added the token to .env"],
      ["The proxy was down.", "the proxy is now running again"],
      ["Nothing changed.", "i restarted the cliproxy"],
    ]) {
      expect(patternDecision(config(), before, prompt), prompt).toBe("answer");
    }
    expect(patternDecision(config(), "The build failed.", "the build failed")).toBe("other");
  });
});

describe("read-back items with parents (L36, other shapes)", () => {
  it("links a step to the item it is a step of, through more than one level, and ignores a parent that isn't there", () => {
    const list = approvedList(config(), rb(["Build the server", "Wire the routes (part of 3)", "The schema: sub-task of item #1", "Logging, a step of item 9", "Run it in two steps"]));
    expect(list.map((i) => [i.number, i.parent])).toEqual([
      [1, undefined],
      [2, 3],
      [3, 1],
      [4, undefined],
      [5, undefined],
    ]);
    owner(rb(["Build the server", "Wire the routes (part of 3)", "The schema: sub-task of item #1"]), "yes", 0);
    expect(named("Routes done (item 2)").items.map((i) => i.number).sort()).toEqual([1, 2, 3]);
  });
});

describe("the hold is on changes only", () => {
  const pre = (command: string) =>
    handle({ hook_event_name: "PreToolUse", session_id: "A", cwd: project, transcript_path: transcript, tool_name: "Bash", tool_input: { command } }, env);
  const denied = async (command: string) => JSON.stringify(await pre(command)).includes('"deny"');
  beforeEach(() => writeFileSync(join(folder(), "readback.json"), JSON.stringify({ pending: { owner: "yes", at: T(0) }, confirmed: [] })));

  it("lets searching, reading, loops over files and test runs through while a read-back waits, and holds what writes", async () => {
    // Found live, 2026-11-23: a grep over a scratch file, piped into awk, was held.
    for (const command of [
      `cd "C:/Users/me/AppData/Local/Temp/x" && grep -n "| PRESENT" results.md | awk -F'|' '{print $2}'`,
      "for f in */readback.json; do grep -c confirmed \"$f\"; done",
      "while read line; do echo \"$line\"; done < list.txt",
      "npx vitest run test/approvals.test.ts",
    ]) {
      expect(await denied(command), command).toBe(false);
    }
    for (const command of ["awk '{ print > \"out.txt\" }' a.txt", "npm test > out.txt", "for f in *.ts; do rm \"$f\"; done"]) {
      expect(await denied(command), command).toBe(true);
    }
  });

  it("holds test runs again once one since the read-back began changed files", async () => {
    // A scoped run: a bare `npm test` is stopped by scoped_tests since 2026-11-25, whatever the hold says.
    const run = "npx vitest run test/a.test.ts";
    expect(await denied(run)).toBe(false);
    appendFileSync(join(folder(), "changes.jsonl"), `${JSON.stringify({ id: "t1", at: T(1), tool: "Bash", input: run, files: [{ path: "snap/a.snap" }] })}\n`);
    const out = JSON.stringify(await pre(run));
    expect(out).toContain("deny");
    expect(out).toContain("snap/a.snap");
  });
});
