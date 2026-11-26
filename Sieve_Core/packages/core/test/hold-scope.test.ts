// The hold scoped to the waiting answer's work (#556, found by the confirmations audit, 2026-11-26). While any read-back
// waited, the hold stopped every change, including work the owner had already confirmed: on 2026-11-26 the visual
// build's confirmed merges were held while "524 confirmed parked" waited for its read-back ("this has to stop"). The
// only way through was the agent writing a confirmed item's r- id in the call's description, which relies on the agent
// remembering. Now a held call goes to the judge with the waiting answer and the earlier confirmed items and open
// commitments: one it finds is earlier work that the waiting answer doesn't touch goes through, with no id named.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, type HookOutput } from "../src/hook.js";
import { itemId } from "../src/ids.js";
import type { Post } from "../src/models.js";

let proj: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
let asked: string[];
const AT = "2026-11-26T00:10:00.000Z";
const layer = (name: string, value: object) => writeFileSync(join(proj, ".sieve", "config", name), JSON.stringify(value));
const state = () => join(proj, ".sieve", "state");
const edit = (file: string, post?: Post) =>
  handle(
    { hook_event_name: "PreToolUse", session_id: "S", cwd: proj, transcript_path: transcript, tool_name: "Edit", tool_use_id: `t-${Math.random()}`, tool_input: { file_path: join(proj, file), old_string: "a", new_string: "b" } },
    env,
    post,
  );
const held = (out: HookOutput) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision === "deny";
const judge =
  (answer: string): Post =>
  async (_url, _headers, body) => {
    const m = (body as { messages: { content: string }[] }).messages;
    const mine = /waiting\s+answer/i.test(m[0]!.content) && /earlier\s+work/i.test(m[0]!.content);
    if (mine) asked.push(m[1]!.content);
    return { status: 200, body: { choices: [{ message: { content: mine ? answer : "none" } }] } };
  };
const VISUAL = itemId("S", AT, 1);

beforeEach(() => {
  proj = mkdtempSync(join(tmpdir(), "sieve-holdscope-"));
  mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
  mkdirSync(join(state(), "S"), { recursive: true });
  mkdirSync(join(state(), "buckets"), { recursive: true });
  mkdirSync(join(proj, "app"), { recursive: true });
  writeFileSync(join(proj, "app", "visual.ts"), "a");
  writeFileSync(join(proj, "app", "law.ts"), "a");
  transcript = join(proj, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(proj, "sieve-home"), HOME: join(proj, "home"), SIEVE_HOSTNAME: "BOX" };
  asked = [];
  layer("systems.json", {
    machines: { box: { hostname: "BOX" } },
    proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
    providers: { anthropic: { models: { j: {} } } },
    roles: { judge: { model: "j", effort: null, fallbacks: [], when_all_fail: "patterns" } },
  });
  // Confirmed earlier: build the visual capture screen. Waiting now: the owner's answer about the parked research.
  writeFileSync(
    join(state(), "S", "readback.json"),
    JSON.stringify({
      confirmed: [{ readback: "Read-back:\n1. Build the visual capture screen in app/visual.ts.\n   Approving this will: change app/visual.ts.\nConfirm?", owner: "yes", at: AT }],
      pending: { owner: "524 confirmed parked", at: "2026-11-26T01:24:00.000Z", before: "PR #524 is the law-driven research in app/law.ts. Merge it now, or leave it parked?" },
    }),
  );
  writeFileSync(
    join(state(), "buckets", "commitments_tasks.json"),
    JSON.stringify({ items: [{ id: "c-0aa37592", text: "Fix the brief's deferred questions in app/brief.ts", status: "outstanding", who: "agent", source: { session: "S", role: "agent", at: AT }, history: [] }] }),
  );
});
afterEach(() => rmSync(proj, { recursive: true, force: true }));

describe("a change held while a read-back waits", () => {
  it("goes through when the judge finds it is earlier confirmed work the waiting answer doesn't touch, with no id named in the call", async () => {
    expect(held(await edit("app/visual.ts", judge(`EARLIER ${VISUAL}`)))).toBe(false);
    expect(asked[0]).toContain("524 confirmed parked");
    expect(asked[0]).toContain(VISUAL);
    expect(asked[0]).toContain("Build the visual capture screen");
    expect(asked[0]).toContain("c-0aa37592");
    expect(asked[0]).toContain("app/visual.ts");
    // Each release is on record, for measuring.
    expect(readFileSync(join(state(), "S", "hold-scope.jsonl"), "utf8")).toContain(VISUAL);
  });

  it("goes through for an open commitment too", async () => {
    expect(held(await edit("app/visual.ts", judge("EARLIER c-0aa37592")))).toBe(false);
  });

  it("stays held when the judge finds it is the waiting answer's work, names an id not on the list, or there is no model", async () => {
    expect(held(await edit("app/law.ts", judge("WAITING")))).toBe(true);
    expect(held(await edit("app/law.ts", judge("EARLIER r-deadbeef")))).toBe(true);
    expect(held(await edit("app/law.ts"))).toBe(true);
  });

  it("stays held with the read-back's judge switched off", async () => {
    layer("settings.json", { readback: { judge: false } });
    expect(held(await edit("app/visual.ts", judge(`EARLIER ${VISUAL}`)))).toBe(true);
    expect(asked).toEqual([]);
  });
});

// The other half of #556: the Stop checks demanded work the hold forbade ("The done check sends every reply back until
// the file is committed, and the hold won't let me commit it"). The done check already asks the hold; the promise check
// now does too: while a read-back waits, a turn isn't sent back to do promised work.
describe("the promise check while a read-back waits", () => {
  const stop = async () =>
    String(
      (
        await handle(
          { hook_event_name: "Stop", session_id: "S", cwd: proj, transcript_path: transcript, last_assistant_message: "Looked at the visual screen.\n\nNext: I'll fix the line-history fault.", stop_hook_active: false },
          env,
          undefined,
          { foreground: true },
        )
      ).reason ?? "",
    );

  it("doesn't send the turn back to do work while the hold is on; with no read-back waiting it does", async () => {
    expect(await stop()).not.toMatch(/no_stop_on_promise/);
    const file = join(state(), "S", "readback.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), pending: null }));
    expect(await stop()).toMatch(/no_stop_on_promise/);
  });
});
