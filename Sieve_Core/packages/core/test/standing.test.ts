// Decisions and commitments before a tool (standing.ts; the reference's S84, S92, B43), on other wordings, values and
// repo shapes than the fault tests, with the agent doing nothing special: the hook alone, as Claude Code runs it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { gateOf, holds, parseStanding } from "../src/parts/standing.js";

let project: string;
let env: NodeJS.ProcessEnv;
const state = () => join(project, ".sieve", "state");
const noModel: Post = async () => ({ status: 500, body: null });
const item = (id: string, text: string, status: string, at = "2026-11-20T10:00:00.000Z") => ({
  id,
  text,
  status,
  source: { session: "S0", role: "owner", at },
  history: [{ at, status, session: "S0" }],
});
function seed(content: Record<string, object[]>): void {
  mkdirSync(join(state(), "buckets"), { recursive: true });
  for (const [key, items] of Object.entries(content)) writeFileSync(join(state(), "buckets", `${key}.json`), JSON.stringify({ items }));
}
const pre = (tool: string, input: Record<string, unknown>, post: Post = noModel, session = "S") =>
  handle({ hook_event_name: "PreToolUse", session_id: session, cwd: project, transcript_path: join(project, "t.jsonl"), tool_name: tool, tool_input: input, tool_use_id: `t${Math.random()}` } as never, env, post);
const denied = (out: HookOutput) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision === "deny";
const reason = (out: HookOutput) => String((out.hookSpecificOutput as { permissionDecisionReason?: string } | undefined)?.permissionDecisionReason ?? "");
const said = (out: HookOutput) => `${String(out.systemMessage ?? "")}${String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "")}`;
function systems(): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:1", key: null } }, providers: { anthropic: { models: { a: {} } } }, roles: { judge: { model: "a", effort: null, fallbacks: [], when_all_fail: "patterns" } } }),
  );
}
/** A model that answers from what it is shown. */
const model = (answer: (user: string) => string): Post => async (_u, _h, body) => {
  const user = String((body as { messages: { content: string }[] }).messages[1]!.content);
  return { status: 200, body: { choices: [{ message: { content: answer(user) } }] } };
};
function confirm(session: string, readback: string, at: string): void {
  mkdirSync(join(state(), session), { recursive: true });
  writeFileSync(join(state(), session, "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at }] }));
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-standing-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("a replaced decision's value written again", () => {
  it("is stopped for a path, a version and a name, by every tool that writes, on the patterns", async () => {
    seed({
      decisions: [
        item("d-a1", "Store uploads in /var/uploads", "superseded"),
        item("d-a2", "Store uploads in /srv/data/uploads instead of /var/uploads", "current"),
        item("d-b1", "Pin React at 18.2.0", "rejected"),
        item("d-b2", "Pin React at 19.1.0", "current"),
        item("d-c1", "Name the flag USE_LEGACY_AUTH", "superseded"),
        item("d-c2", "Name the flag AUTH_V2", "current"),
      ],
    });
    expect(denied(await pre("Write", { file_path: join(project, "upload.py"), content: 'ROOT = "/var/uploads"\n' }))).toBe(true);
    expect(denied(await pre("MultiEdit", { file_path: join(project, "package.json"), edits: [{ old_string: '"react": "19.1.0"', new_string: '"react": "18.2.0"' }] }))).toBe(true);
    const ps = await pre("PowerShell", { command: "(Get-Content flags.ts) -replace 'AUTH_V2','USE_LEGACY_AUTH' | Set-Content flags.ts" });
    expect(reason(ps)).toMatch(/USE_LEGACY_AUTH[\s\S]*d-c1/);
  });

  it("names the decision it puts back and what stands, and says the patterns read it when no model answered", async () => {
    seed({ decisions: [item("d-old", "Serve on port 8080", "superseded"), item("d-new", "Serve on port 9000 (replaces 8080)", "current")] });
    const out = await pre("Edit", { file_path: join(project, "settings.py"), old_string: "PORT = 9000", new_string: "PORT = 8080" });
    expect(reason(out)).toContain('It puts back 8080, from a decision the owner replaced: "Serve on port 8080" [d-old, superseded]. What stands: "Serve on port 9000 (replaces 8080)" [d-new].');
    expect(reason(out)).toMatch(/word patterns/);
    expect(said(out)).toBe(""); // a stopped call's announcement goes nowhere else; the reason carries it
  });

  it("lets through a number that only looks the same, an edit taking the old value out, and a file with neither", async () => {
    seed({ decisions: [item("d-old", "Serve on port 8080", "superseded"), item("d-new", "Serve on port 9000", "current")] });
    expect(denied(await pre("Write", { file_path: join(project, "notes.txt"), content: "Line 8080 of the log had the error.\n" }))).toBe(false);
    expect(denied(await pre("Edit", { file_path: join(project, "settings.py"), old_string: "PORT = 8080", new_string: "PORT = 9000" }))).toBe(false);
    // a scoped run (a bare `npm test` is stopped by scoped_tests since 2026-11-25)
    expect(denied(await pre("Bash", { command: "npx vitest run test/a.test.ts" }))).toBe(false);
  });
});

describe("a current decision broken", () => {
  it("is stopped when an edit replaces the value it holds, and passes when the edit keeps it", async () => {
    seed({ decisions: [item("d-ttl", "Keep the cache TTL at 60 seconds", "current")] });
    expect(denied(await pre("Edit", { file_path: join(project, "cache.ts"), old_string: "const TTL_SECONDS = 60; // cache ttl", new_string: "const TTL_SECONDS = 300; // cache ttl" }))).toBe(true);
    expect(denied(await pre("Edit", { file_path: join(project, "cache.ts"), old_string: "const TTL_SECONDS = 60; // cache ttl", new_string: "export const TTL_SECONDS = 60; // cache ttl" }))).toBe(false);
  });

  it("is judged by the model where words matter: what the model calls fine passes, what it stops is stopped with its reason", async () => {
    systems();
    seed({ decisions: [item("d-port", "Serve the API on port 9000", "current")] });
    // A Write over the file takes the port out in another shape: no value replaced in place, so the patterns alone
    // wouldn't stop it; the model reads what the call does.
    writeFileSync(join(project, "server.py"), "API_PORT = 9000  # the api port\n");
    const write = { file_path: join(project, "server.py"), content: "API_PORT = int(os.environ.get('API_PORT', '0'))  # api port from the environment\n" };
    let shown = "";
    const stopping = model((user) => {
      shown = user;
      return user.includes("[d-port]") ? "d-port: STOP it drops the fixed port 9000 for one from the environment" : "";
    });
    const out = await pre("Write", write, stopping);
    expect(reason(out)).toContain("it drops the fixed port 9000 for one from the environment");
    expect(reason(out)).not.toMatch(/word patterns/);
    expect(shown).toContain("The file now holds (the call writes it over):"); // so the model sees what changes
    expect(denied(await pre("Write", write, model(() => "d-port: OK")))).toBe(false);
    // and with no model, the patterns don't stop what they can't read
    expect(denied(await pre("Write", write))).toBe(false);
  });
});

describe("an open commitment that says 'before X'", () => {
  it("holds a run, a merge or a publish until it is met, each by its own words", async () => {
    seed({
      commitments_tasks: [
        item("c-run", "Get the owner's go-ahead on the migration plan before anything runs", "outstanding"),
        item("c-merge", "Ask SemAtlas's lead to review the schema before merging.", "outstanding"),
      ],
    });
    expect(denied(await pre("Bash", { command: "python scripts/migrate.py --apply" }))).toBe(true);
    expect(denied(await pre("Bash", { command: "gh pr merge 41 --merge" }))).toBe(true);
    // reading doesn't run anything
    expect(denied(await pre("Bash", { command: "git status" }))).toBe(false);
    expect(denied(await pre("Bash", { command: "cat scripts/migrate.py" }))).toBe(false);
  });

  it("holds only a call naming what its words name, and nothing once it is completed", async () => {
    seed({ commitments_tasks: [item("c-trial", "Send the design for review before running the M5b trial", "outstanding")] });
    expect(denied(await pre("Bash", { command: "node experiment/run-m5b.js", description: "Run the M5b trial" }))).toBe(true);
    expect(denied(await pre("Bash", { command: "npm run build" }))).toBe(false);
    seed({ commitments_tasks: [item("c-trial", "Send the design for review before running the M5b trial", "completed")] });
    expect(denied(await pre("Bash", { command: "node experiment/run-m5b.js", description: "Run the M5b trial" }))).toBe(false);
  });

  it("doesn't read a 'before' inside a description of work as a gate", async () => {
    seed({ commitments_tasks: [item("c-sk", "Build the skills mechanisms: a check at commit, a full check before publishing, plus the documents skill", "outstanding")] });
    expect(denied(await pre("Bash", { command: "npm publish --access public" }))).toBe(false);
  });

  it("lets the model say the commitment was met, from the session's calls since it was made", async () => {
    systems();
    seed({ commitments_tasks: [item("c-rev", "Send the M5b design to SemAtlas for review before anything runs", "outstanding", "2026-11-24T09:00:00.000Z")] });
    mkdirSync(join(state(), "S"), { recursive: true });
    writeFileSync(join(state(), "S", "actions.jsonl"), `${JSON.stringify({ at: "2026-11-24T09:05:00.000Z", tool: "mcp__t3-code__t3_thread_send", ok: true, input: "SemAtlas: the M5b design, for review" })}\n`);
    let shown = "";
    const met = model((user) => {
      shown = user;
      return "c-rev: OK";
    });
    expect(denied(await pre("Bash", { command: "node experiment/run-m5b.js" }, met))).toBe(false);
    expect(shown).toContain("SemAtlas: the M5b design, for review");
  });
});

describe("the release", () => {
  it("lets the stopped call through once after the owner confirms a read-back naming its id, later than the stop", async () => {
    seed({ decisions: [item("d-old", "Serve on port 8080", "superseded"), item("d-new", "Serve on port 9000", "current")] });
    const edit = { file_path: join(project, "settings.py"), old_string: "PORT = 9000", new_string: "PORT = 8080" };
    const first = reason(await pre("Edit", edit));
    const id = /standing-[0-9a-f]{8}/.exec(first)?.[0] ?? "";
    expect(id).not.toBe("");
    await new Promise((r) => setTimeout(r, 5));
    // (a read-back naming the value itself would be the owner's newer word on the port, for every call: see below)
    confirm("S", `Read-back:\n1. Let ${id} through once: the edit to settings.py.\nConfirm?`, new Date().toISOString());
    expect(denied(await pre("Edit", edit))).toBe(false);
    expect(denied(await pre("Edit", edit))).toBe(true); // one yes, one call
  });

  it("takes a confirmed read-back newer than the decision that names the value as the owner's newer word", async () => {
    seed({ decisions: [item("d-old", "Serve on port 8080", "superseded"), item("d-new", "Serve on port 9000", "current")] });
    confirm("P", "Read-back:\n1. Change the port from 9000 to 8080 in settings.py.\nConfirm?", "2026-11-24T10:00:00.000Z");
    expect(denied(await pre("Edit", { file_path: join(project, "settings.py"), old_string: "PORT = 9000", new_string: "PORT = 8080" }, noModel, "P"))).toBe(false);
  });

  // Found live, 2026-11-25: the version bump to 0.2.1 was stopped as going against "Publish 0.2.0 ... now" (a one-off
  // already done), minutes after the owner confirmed a read-back to publish 0.2.1: the judge never saw that read-back.
  it("shows the judge what the owner confirmed since the item, and its OK on that lets the call through", async () => {
    systems();
    seed({ decisions: [item("d-pub", "Publish 0.2.0 of sieve-core, sieve-core-cli and sieve-app now", "current", "2026-11-25T00:00:00.000Z")] });
    confirm("R", "Read-back:\n1. Publish 0.2.1 of all three packages from main.\n   Approving this will: put the new work on npm. 0.2.0 stays published.\nConfirm?", "2026-11-25T04:00:00.000Z");
    // an older confirmed read-back isn't the owner's newer word, and isn't shown
    const file = join(state(), "R", "readback.json");
    const s = JSON.parse(readFileSync(file, "utf8"));
    s.confirmed.unshift({ readback: "Read-back:\n1. Rename the logger.\nConfirm?", owner: "yes", at: "2026-11-24T00:00:00.000Z" });
    writeFileSync(file, JSON.stringify(s));
    let shown = "";
    const judge = model((user) => {
      shown = user;
      return /confirmed since[\s\S]*Publish 0\.2\.1/.test(user) ? "d-pub: OK" : "d-pub: STOP it takes out 0.2.0";
    });
    const bump = { file_path: join(project, "package.json"), old_string: '"sieve-core": "0.2.0"', new_string: '"sieve-core": "0.2.1"' };
    expect(denied(await pre("Edit", bump, judge, "R"))).toBe(false);
    expect(shown).toContain("Publish 0.2.1 of all three packages from main.");
    expect(shown).not.toContain("Rename the logger");
    // and with nothing confirmed since, the same judge stops it
    expect(denied(await pre("Edit", bump, judge, "Q"))).toBe(true);
  });

  it("with no model, a newer read-back that only names a current decision's value doesn't release it", async () => {
    seed({ decisions: [item("d-ttl", "Keep the cache TTL at 60 seconds", "current")] });
    const edit = { file_path: join(project, "cache.ts"), old_string: "const TTL_SECONDS = 60; // cache ttl", new_string: "const TTL_SECONDS = 300; // cache ttl" };
    confirm("T", "Read-back:\n1. Leave the cache TTL at 60 seconds and add a metric for misses.\nConfirm?", "2026-11-24T10:00:00.000Z");
    expect(denied(await pre("Edit", edit, noModel, "T"))).toBe(true);
  });

  it("is switched off with its rule in a layer's rules.json", async () => {
    seed({ decisions: [item("d-old", "Serve on port 8080", "superseded"), item("d-new", "Serve on port 9000", "current")] });
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "decisions_hold", enabled: false }] }));
    expect(denied(await pre("Edit", { file_path: join(project, "settings.py"), old_string: "PORT = 9000", new_string: "PORT = 8080" }))).toBe(false);
  });
});

describe("its readings", () => {
  const config = () => loadConfig(project, env);
  it("tells a value a decision holds from one it names as replaced", () => {
    expect(holds(config(), "Serve on port 9000 (replaces 8080)", "9000")).toBe(true);
    expect(holds(config(), "Serve on port 9000 (replaces 8080)", "8080")).toBe(false);
    expect(holds(config(), "Use pnpm, not npm 9.1.0", "9.1.0")).toBe(false);
    expect(holds(config(), "Moved the notes from /tmp/notes to /srv/notes", "/tmp/notes")).toBe(false);
  });

  it("reads a gate and what it names", () => {
    expect(gateOf(config(), "Send it for review before anything runs")).toMatchObject({ gate: "run", words: [] });
    expect(gateOf(config(), "Run the tests before committing.")).toMatchObject({ gate: "commit" });
    expect(gateOf(config(), "Ask the owner before the trial starts.")?.words).toEqual(["trial"]);
    expect(gateOf(config(), "Fix the parser.")).toBeNull();
  });

  it("needs a verdict for every item from the model, or none counts", () => {
    expect(parseStanding("d-1: OK\nc-2: STOP it runs the trial", ["d-1", "c-2"])?.get("c-2")).toEqual({ stop: true, why: "it runs the trial" });
    expect(parseStanding("d-1: OK", ["d-1", "c-2"])).toBeNull();
  });
});
