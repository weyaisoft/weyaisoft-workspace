// Core change 4 of the visual design (docs/design/visual-atlas.md §1, "Blocking a done-claim"; c-38842f78): the done
// check at Stop asks the switched-on extensions the core's question "done.claims" with the reply's claims; an extension
// that answers that a claim lacks its evidence sends the turn back, as the core's own records rules do. With no
// extension answering, nothing changes: the reply isn't even read for claims. The extension here is the tests' own.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CORE_QUESTIONS } from "../src/extensions.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";

let project: string;
let ext: string;
let transcript: string;
let env: NodeJS.ProcessEnv;
let asked: number;
/** No model answers; a call asking the claim reader's question (judge-claims.md) is counted. */
const noModel: Post = async (_u, _h, body) => {
  if (/Say which\s+sentences are the agent's own claim/.test(String((body as { messages?: { content?: unknown }[] }).messages?.[0]?.content ?? ""))) asked++;
  return { status: 500, body: null };
};

function repoFile(name: string, value: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", name), JSON.stringify(value));
}

/**
 * An extension that answers "done.claims": a claim of its kind ("probe") or a "done" claim lacks evidence unless the
 * project holds scanned.txt. `answer` replaces its code's answer, to test odd ones.
 */
function probe(answer?: string): void {
  mkdirSync(join(ext, "config"), { recursive: true });
  writeFileSync(
    join(ext, "extension.json"),
    JSON.stringify({ name: "probe", what: "A probe for the tests.", main: "index.mjs", answers: ["done.claims"], claims: { probe: { what: "the probed screen looks right now", pattern: "probe.claim" } } }),
  );
  writeFileSync(
    join(ext, "index.mjs"),
    [
      "import { existsSync, writeFileSync } from 'node:fs';",
      "import { join } from 'node:path';",
      "export const parts = {};",
      "export const answers = {",
      `  'done.claims': ${
        answer ??
        "(config, root, input) => { writeFileSync(join(root, 'probe-input.json'), JSON.stringify(input)); return existsSync(join(input.project, 'scanned.txt')) ? [] : input.claims.filter((c) => c.kinds.includes('probe') || c.kinds.includes('done')).map((c) => ({ sentence: c.sentence, why: 'no scan of the screen was taken after the last change' })); }"
      },`,
      "};",
    ].join("\n"),
  );
  writeFileSync(
    join(ext, "config", "rules.json"),
    JSON.stringify({ rules: [], patterns: { "probe.claim": { what: "a claim the screen looks right", regex: "\\blooks right\\b", flags: "i", must_match: ["The panel looks right now."], must_not_match: ["Does it look right?"] } } }),
  );
}
const on = () => repoFile("settings.json", { extensions: { probe: { enabled: true, path: ext } } });

/** The foreground Stop hook, as Claude Code runs it (the one that can send the turn back). */
const stop = (reply: string, extra: Record<string, unknown> = {}): Promise<HookOutput> =>
  handle({ hook_event_name: "Stop", session_id: "S", cwd: project, transcript_path: transcript, last_assistant_message: reply, ...extra } as never, env, noModel, { foreground: true });

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-donequestion-"));
  ext = join(project, "ext-probe");
  transcript = join(project, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(project, "home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
  asked = 0;
  // The core's own records rule has its own tests; here it would only add its own findings.
  repoFile("rules.json", { rules: [{ id: "done_means_checked", enabled: false }] });
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the done check's question to extensions", () => {
  it("is one of the core's questions", () => {
    expect(CORE_QUESTIONS).toContain("done.claims");
  });

  it("sends the turn back when an extension answers that a claim lacks its evidence, saying which and why", async () => {
    probe();
    on();
    const out = await stop("I moved the panel. The panel looks right now.");
    expect(out.decision).toBe("block");
    expect(String(out.reason)).toMatch(/Sieve \(probe\): your reply says "The panel looks right now\.", but no scan of the screen was taken after the last change\./);
    expect(String(out.reason)).toMatch(/Get the evidence it needs, or take the claim back/);
  });

  it("works for a core kind too, in other words, and lets the turn end once the evidence is there", async () => {
    probe();
    on();
    expect((await stop("Shipped: the header is fixed.")).decision).toBe("block");
    writeFileSync(join(project, "scanned.txt"), "");
    const out = await stop("Shipped: the header is fixed.");
    expect(out.decision).toBeUndefined();
    expect(String(out.systemMessage ?? "")).not.toMatch(/probe/);
  });

  it("asks with the session, the project and the claims, each with its kinds", async () => {
    probe();
    on();
    await stop("The panel looks right now.");
    const input = JSON.parse(readFileSync(join(project, ".sieve", "state", "probe-input.json"), "utf8")) as Record<string, unknown>;
    expect(input).toMatchObject({ session: "S", project, claims: [{ sentence: "The panel looks right now.", kinds: ["probe"] }] });
    expect(typeof input.folder).toBe("string");
  });

  it("reports instead of sending back once Claude Code says a stop hook already sent this turn back, and for a read-back", async () => {
    probe();
    on();
    let out = await stop("The panel looks right now.", { stop_hook_active: true });
    expect(out.decision).toBeUndefined();
    expect(String(out.systemMessage ?? "")).toMatch(/Sieve \(probe\): your reply says "The panel looks right now\."/);
    out = await stop("The panel looks right now.\n\nRead-back:\n1. Move the panel.\n\nShall I go ahead?");
    expect(out.decision).toBeUndefined();
    expect(String(out.systemMessage ?? "")).toMatch(/Not sent back: the reply is a read-back for the owner/);
  });

  it("an answer that isn't a list of findings, or an extension that fails, sends nothing back", async () => {
    probe("() => 'all good'");
    on();
    expect((await stop("The panel looks right now.")).decision).toBeUndefined();
    probe("() => { throw new Error('broken'); }");
    expect((await stop("The panel looks right now.")).decision).toBeUndefined();
    probe("() => [{ sentence: 'x' }]");
    expect((await stop("The panel looks right now.")).decision).toBeUndefined();
  });
});

describe("no extension answers: nothing changes", () => {
  it("a done claim with no extension switched on isn't sent back, and the reply isn't read for claims", async () => {
    repoFile("systems.json", {
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { j: {} } } },
      roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
    });
    probe();
    const out = await stop("It's done. The panel looks right now.");
    expect(out.decision).toBeUndefined();
    expect(asked).toBe(0);
    // The count is real: with the extension on, the same reply is read for claims.
    on();
    await stop("It's done. The panel looks right now.");
    expect(asked).toBeGreaterThan(0);
  });

  it("an extension switched on that doesn't answer the question changes nothing either", async () => {
    probe();
    writeFileSync(join(ext, "extension.json"), JSON.stringify({ name: "probe", what: "A probe for the tests.", main: "index.mjs" }));
    on();
    expect((await stop("It's done.")).decision).toBeUndefined();
  });
});
