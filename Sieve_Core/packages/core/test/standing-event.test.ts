// Core change 5 of the visual design (docs/design/visual-atlas.md §1, "Stopping a change that goes against a
// decision"; c-38842f78): the decisions and commitments check judges an event that isn't a tool call ("this capture
// shows the header changed"), with the same judge instructions and the same release rules as before a tool: a
// read-back naming the event's standing- id lets it through once, a confirmed read-back newer than the item naming it
// is the owner's newer word, and the owner's own later messages that order what a decision ruled out overrule it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Post, RoleResult } from "../src/models.js";
import { judgeEvent, type StandingEvent } from "../src/parts/standing.js";

let project: string;
let env: NodeJS.ProcessEnv;
const state = () => join(project, ".sieve", "state");
const folder = () => join(state(), "S");
const item = (id: string, text: string, status: string, at = "2026-11-20T10:00:00.000Z") => ({ id, text, status, source: { session: "S0", role: "owner", at }, history: [{ at, status, session: "S0" }] });
function seed(content: Record<string, object[]>): void {
  mkdirSync(join(state(), "buckets"), { recursive: true });
  for (const [key, items] of Object.entries(content)) writeFileSync(join(state(), "buckets", `${key}.json`), JSON.stringify({ items }));
}
function systems(): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:1", key: null } }, providers: { anthropic: { models: { a: {} } } }, roles: { judge: { model: "a", effort: null, fallbacks: [], when_all_fail: "patterns" } } }),
  );
}
let shown: { system: string; user: string }[];
/** A model that answers from what it is shown. */
const model =
  (answer: (user: string) => string): Post =>
  async (_u, _h, body) => {
    const messages = (body as { messages: { content: string }[] }).messages;
    shown.push({ system: String(messages[0]!.content), user: String(messages[1]!.content) });
    return { status: 200, body: { choices: [{ message: { content: answer(String(messages[1]!.content)) } }] } };
  };
const noModel: Post = async () => {
  shown.push({ system: "", user: "" });
  return { status: 500, body: null };
};
const judge = (event: StandingEvent, post: Post, now = "2026-11-26T12:00:00.000Z", transcript?: string) => {
  const calls: RoleResult[] = [];
  return judgeEvent(loadConfig(project, env), state(), folder(), event, now, { deadlineMs: 10_000, home: env.HOME!, host: "BOX", post }, calls, transcript).then((r) => ({ ...r, calls }));
};
const decision = (id: string) => (JSON.parse(readFileSync(join(state(), "buckets", "decisions.json"), "utf8")).items as { id: string; status: string; history: Record<string, string>[] }[]).find((i) => i.id === id)!;
function confirm(readback: string, at: string): void {
  mkdirSync(folder(), { recursive: true });
  writeFileSync(join(folder(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at }] }));
}

const HEADER: StandingEvent = { what: "a capture of the home screen shows the header region changed", shows: "header: background red, title centred", removed: "header: background navy, title left", items: ["d-head"], source: "capture c1" };

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-standing-event-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
  shown = [];
  systems();
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("judging an event that isn't a tool call", () => {
  it("asks the judge with the standing instructions about the event and the decisions named for it, and returns its verdicts", async () => {
    seed({ decisions: [item("d-head", "The header stays navy with the title on the left", "current"), item("d-other", "Footers are grey", "current")] });
    const r = await judge(HEADER, model(() => "d-head: STOP it turns the header red and centres the title"));
    expect(shown[0]!.system).toBe(loadConfig(project, env).instructions("judge-standing"));
    expect(shown[0]!.user).toMatch(/not a tool call/);
    expect(shown[0]!.user).toContain(HEADER.what);
    expect(shown[0]!.user).toContain("header: background red");
    expect(shown[0]!.user).toMatch(/\[d-head\].*current decision: The header stays navy/);
    expect(shown[0]!.user).not.toContain("d-other");
    expect(r.stopped).toBe(true);
    expect(r.by).toBe("model");
    expect(r.verdicts).toEqual([expect.objectContaining({ id: "d-head", kind: "breaks", stop: true, why: "it turns the header red and centres the title" })]);
    expect(r.reason).toMatch(/goes against a current decision: "The header stays navy with the title on the left" \[d-head\]/);
    expect(r.reason).toContain(r.id);
    expect(r.id).toMatch(/^standing-[0-9a-f]{8}$/);
  });

  it("a verdict of OK stops nothing; with nothing standing for it, no model is asked", async () => {
    seed({ decisions: [item("d-head", "The header stays navy", "current")] });
    expect((await judge(HEADER, model(() => "d-head: OK"))).stopped).toBe(false);
    seed({ decisions: [item("d-x", "Use pnpm", "current")] });
    shown = [];
    const r = await judge({ what: "a capture of the settings screen shows the save button moved", shows: "save button at bottom right" }, model(() => "none"));
    expect(r).toMatchObject({ stopped: false, verdicts: [], by: null });
    expect(shown).toEqual([]);
  });

  it("finds a decision by what the event shows, as for a call, when the caller names none; the patterns stop it when no model answers", async () => {
    seed({ decisions: [item("d-height", "The header height is 64 px on every screen", "current")] });
    const r = await judge({ what: "a capture shows the header changed", shows: "header height: 48 px", removed: "header height: 64 px" }, noModel);
    expect(r.stopped).toBe(true);
    expect(r.by).toBe("patterns");
    expect(r.reason).toMatch(/takes out 64/);
    expect(r.reason).toMatch(/Read by the word patterns/);
    expect(r.calls[0]!.announcements.join("\n")).toMatch(/word patterns did/);
  });

  it("a decision named for it but only linked, with no model, isn't stopped on the patterns' word alone", async () => {
    seed({ decisions: [item("d-head", "The header stays navy", "current")] });
    expect((await judge({ ...HEADER, removed: undefined }, noModel)).stopped).toBe(false);
  });

  it("a replaced decision named for it isn't what stands, and an open commitment named for it is judged", async () => {
    seed({
      decisions: [item("d-old", "The header is green", "superseded")],
      commitments_tasks: [item("c-0a1b2c3d", "Show the owner a capture before the header changes again", "outstanding")],
    });
    const r = await judge({ ...HEADER, items: ["d-old", "c-0a1b2c3d"] }, model((u) => (u.includes("[c-0a1b2c3d]") && !u.includes("[d-old]") ? "c-0a1b2c3d: STOP the header changed before the capture was shown" : "")));
    expect(r.verdicts.map((v) => `${v.id}:${v.kind}:${v.stop}`)).toEqual(["c-0a1b2c3d:before:true"]);
  });
});

describe("the same release rules as before a tool", () => {
  it("the owner's yes to a read-back naming the event's id, after its stop, lets it through once", async () => {
    seed({ decisions: [item("d-head", "The header stays navy with the title on the left", "current")] });
    const stop = model(() => "d-head: STOP it turns the header red");
    const first = await judge(HEADER, stop, "2026-11-26T12:00:00.000Z");
    expect(first.stopped).toBe(true);
    confirm(`Read-back:\n1. Let ${first.id} through: the header goes red.`, "2026-11-26T12:05:00.000Z");
    const second = await judge(HEADER, stop, "2026-11-26T12:06:00.000Z");
    expect(second).toMatchObject({ stopped: false, released: true });
    expect((await judge(HEADER, stop, "2026-11-26T12:07:00.000Z")).stopped).toBe(true);
  });

  it("a confirmed read-back newer than the decision naming its id is the owner's newer word: not judged at all", async () => {
    seed({ decisions: [item("d-head", "The header stays navy", "current")] });
    confirm("Read-back:\n1. Replace d-head: the header goes red.", "2026-11-25T10:00:00.000Z");
    const r = await judge(HEADER, model(() => "d-head: STOP"));
    expect(r).toMatchObject({ stopped: false, verdicts: [] });
    expect(shown).toEqual([]);
  });

  it("the owner's own later message ordering it overrules the decision and marks it superseded; an earlier one doesn't", async () => {
    seed({ decisions: [item("d-head", "The header stays navy with the title on the left", "current", "2026-11-25T10:00:00.000Z")] });
    const transcript = join(project, "t.jsonl");
    const says = (lines: { text: string; at: string }[]) => writeFileSync(transcript, `${lines.map((l) => JSON.stringify({ type: "user", timestamp: l.at, message: { content: l.text } })).join("\n")}\n`);
    const reads = model((u) => (/make the header red/i.test(u.split("The owner's own messages since")[1] ?? "") ? 'd-head: OVERRULED "make the header red"' : "d-head: STOP it turns the header red"));
    says([{ text: "make the header red", at: "2026-11-24T10:00:00.000Z" }]);
    expect((await judge(HEADER, reads, undefined, transcript)).stopped).toBe(true);
    expect(decision("d-head").status).toBe("current");
    says([{ text: "ok, make the header red now", at: "2026-11-26T09:00:00.000Z" }]);
    const r = await judge(HEADER, reads, undefined, transcript);
    expect(r.stopped).toBe(false);
    expect(r.verdicts[0]).toMatchObject({ id: "d-head", stop: false, overruled: { quote: "make the header red", said: "2026-11-26T09:00:00.000Z" } });
    expect(decision("d-head")).toMatchObject({ status: "superseded" });
    expect(decision("d-head").history.at(-1)).toMatchObject({ by: "owner", said_at: "2026-11-26T09:00:00.000Z" });
  });

  it("with decisions_hold switched off, a decision isn't judged for an event either", async () => {
    seed({ decisions: [item("d-head", "The header stays navy", "current")] });
    writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "decisions_hold", enabled: false }] }));
    expect(await judge(HEADER, model(() => "d-head: STOP"))).toMatchObject({ stopped: false, verdicts: [] });
  });
});
