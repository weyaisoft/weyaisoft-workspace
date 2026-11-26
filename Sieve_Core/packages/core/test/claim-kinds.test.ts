// Core change 3 of the visual design (docs/design/visual-atlas.md §1, '"Done" needs a capture'; c-38842f78): the
// claim reader's kinds and the evidence extension's run kinds are extendable. An extension's extension.json adds a
// claim kind (what it means, for the judge; a pattern, for the fallback; the kinds of evidence that back it) and a kind
// of evidence (a shell command that produces it, by a pattern). The core knows nothing of what the kinds are about:
// these tests use a made-up extension, "probe", with a "probe" claim and "probe.scan" evidence.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig } from "../src/check.js";
import { claimKinds, patternClaims, readClaims } from "../src/claims.js";
import { loadConfig } from "../src/config.js";
import { findExtensions } from "../src/extensions.js";
import { kindOf } from "../src/extensions/evidence/index.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";

let project: string;
let ext: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
const noModel: Post = async () => ({ status: 500, body: null });

function repoFile(name: string, value: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", name), JSON.stringify(value));
}

const PROBE_CLAIMS = {
  probe: { what: "the probed screen looks right now (\"The panel looks right now.\", \"The screen matches.\")", pattern: "probe.claim", evidence: ["probe.scan"] },
};
const PROBE_EVIDENCE = { "probe.scan": { what: "a scan of the screen", pattern: "probe.scan_command" } };

/** An extension of the tests' own, with a claim kind and a kind of evidence. */
function probe(manifest: Record<string, unknown> = { claims: PROBE_CLAIMS, evidence: PROBE_EVIDENCE }): void {
  mkdirSync(join(ext, "config"), { recursive: true });
  writeFileSync(join(ext, "extension.json"), JSON.stringify({ name: "probe", what: "A probe for the tests.", main: "index.mjs", ...manifest }));
  writeFileSync(join(ext, "index.mjs"), "export const parts = {};\n");
  writeFileSync(
    join(ext, "config", "rules.json"),
    JSON.stringify({
      rules: [],
      patterns: {
        "probe.claim": { what: "a claim the screen looks right", regex: "\\b(?:looks right|matches the mockup)\\b", flags: "i", must_match: ["The panel looks right now."], must_not_match: ["Does it look right?", "it looked odd"] },
        "probe.scan_command": { what: "a scan", regex: "\\bprobe-scan\\b", flags: "", must_match: ["probe-scan --screen home"], must_not_match: ["scan"] },
      },
    }),
  );
}
const on = (evidence = true) => repoFile("settings.json", { extensions: { probe: { enabled: true, path: ext }, ...(evidence ? { evidence: { enabled: true } } : {}) } });
const config = () => loadConfig(project, env);

const event = (input: Record<string, unknown>, post: Post = noModel): Promise<HookOutput> => handle({ session_id: "S", cwd: project, transcript_path: transcript, ...input } as never, env, post);
const prompt = () => event({ hook_event_name: "UserPromptSubmit", prompt: "go on" });
const ran = (command: string, output: string, ok = true) =>
  event(
    ok
      ? { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout: output, stderr: "" } }
      : { hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command }, error: `Exit code 1\n${output}` },
  );
const changed = (file = "src/ui.ts") => event({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: join(project, file), content: "x" }, tool_response: {} });
const stop = async (reply: string) => String((await event({ hook_event_name: "Stop", last_assistant_message: reply })).systemMessage ?? "");

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-claimkinds-"));
  ext = join(project, "ext-probe");
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("an extension's claim kind", () => {
  it("is one of the reader's kinds only while its extension is on", () => {
    probe();
    expect(claimKinds(config())).toEqual(["tests", "build", "done", "whole"]);
    on(false);
    expect(claimKinds(config())).toEqual(["tests", "build", "done", "whole", "probe"]);
  });

  it("is read by its pattern when no model answers, beside the core's kinds", () => {
    probe();
    on(false);
    expect(patternClaims(config(), "The panel looks right now.\nIt's done.").map((c) => `${c.kinds.join("+")}: ${c.sentence}`)).toEqual(["probe: The panel looks right now.", "done: It's done."]);
    // Not in a question, a quote or a description the core's patterns already set aside.
    expect(patternClaims(config(), "Does it look right?\n> The panel looks right now.")).toEqual([]);
  });

  it("is told to the judge with what it means, and the judge's answer naming it counts", async () => {
    probe();
    on(false);
    repoFile("systems.json", {
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { j: {} } } },
      roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
    });
    const systems: string[] = [];
    const post: Post = async (_u, _h, body) => {
      systems.push(String((body as { messages: { content: unknown }[] }).messages[0]!.content));
      return { status: 200, body: { choices: [{ message: { content: "1: probe, done" } }] } };
    };
    const [reading] = await readClaims(config(), null, ["The layout is what was asked for."], { deadlineMs: 10_000, home: env.HOME!, host: "BOX", post });
    expect(reading!.claims).toEqual([{ sentence: "The layout is what was asked for.", kinds: ["probe", "done"] }]);
    expect(systems[0]).toMatch(/probe: the probed screen looks right now/);
  });

  it("with no extension adding one, the judge is asked exactly as before and an unknown kind in its answer is no claim", async () => {
    repoFile("systems.json", {
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { j: {} } } },
      roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
    });
    const systems: string[] = [];
    const post: Post = async (_u, _h, body) => {
      systems.push(String((body as { messages: { content: unknown }[] }).messages[0]!.content));
      return { status: 200, body: { choices: [{ message: { content: "1: probe" } }] } };
    };
    const [reading] = await readClaims(config(), null, ["The panel looks right now."], { deadlineMs: 10_000, home: env.HOME!, host: "BOX", post });
    expect(systems[0]).toBe(config().instructions("judge-claims"));
    // "1: probe" names no kind the reader knows here: not an answer, so the patterns read it.
    expect(reading!.by).toBe("patterns");
  });
});

describe("an extension's kind of evidence", () => {
  it("a shell command its pattern matches is a run of that kind, after the core's own kinds", () => {
    probe();
    on();
    expect(kindOf(config(), "probe-scan --screen home")).toBe("probe.scan");
    expect(kindOf(config(), "npm test && probe-scan")).toBe("test");
  });

  it("a claim of its kind is backed only by its evidence after the last change; missing, failed or stale, it is reported", async () => {
    probe();
    on();
    await prompt();
    await changed();
    await ran("npm test", " Test Files  1 passed (1)\n      Tests  3 passed (3)\n");
    let said = await stop("The panel looks right now.");
    expect(said).toMatch(/says "The panel looks right now\.", but no probe\.scan of yours is recorded before it/);
    await prompt();
    await ran("probe-scan --screen home", "scan failed: element missing", false);
    said = await stop("The panel looks right now.");
    expect(said).toMatch(/the last probe\.scan failed/);
    await prompt();
    await ran("probe-scan --screen home", "scanned");
    await changed("src/other.ts");
    said = await stop("The screen matches the mockup.");
    expect(said).toMatch(/the code changed after the last probe\.scan/);
    await prompt();
    await ran("probe-scan --screen home", "scanned");
    expect(await stop("The panel looks right now.")).not.toMatch(/evidence|probe/);
  });

  it("with no extension adding kinds, nothing changes: the same command is no run, the same words no claim of any new kind", async () => {
    probe();
    repoFile("settings.json", { extensions: { evidence: { enabled: true } } });
    expect(kindOf(config(), "probe-scan --screen home")).toBeNull();
    await prompt();
    await changed();
    await ran("npm test", " Test Files  1 passed (1)\n      Tests  3 passed (3)\n");
    expect(await stop("The panel looks right now.")).not.toMatch(/evidence|probe/);
  });
});

describe("extension.json checks", () => {
  it("refuses a claim kind that isn't the extension's own word, is a core kind, or names a pattern or evidence that isn't there", () => {
    probe({
      claims: {
        done: { what: "x" },
        other: { what: "x" },
        probex: { what: "" },
        probey: { what: "x", pattern: "probe.none", evidence: ["probe.nothing"] },
      },
      evidence: { scan: { what: "x", pattern: "probe.scan_command" }, "probe.bad": { what: "x" } },
    });
    on();
    const problems = findExtensions(project, env).find((e) => e.name === "probe")!.problems.join("\n");
    expect(problems).toMatch(/claim kind "done" is one of the core's/);
    expect(problems).toMatch(/claim kind "other" must start with "probe"/);
    expect(problems).toMatch(/claim kind "probex" says nothing about what it means/);
    expect(problems).toMatch(/kind of evidence "scan" must start with "probe\."/);
    expect(problems).toMatch(/kind of evidence "probe\.bad" names no pattern/);
    const checked = checkConfig(project, env).problems.join("\n");
    expect(checked).toMatch(/claim kind "probey" names a pattern "probe\.none" that isn't in rules\.json/);
    expect(checked).toMatch(/claim kind "probey" is backed by "probe\.nothing", which no switched-on extension gives as a kind of evidence/);
  });

  it("a well-formed extension passes the check", () => {
    probe();
    on();
    expect(checkConfig(project, env).problems).toEqual([]);
  });
});
