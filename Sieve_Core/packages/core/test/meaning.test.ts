// The meaning extension (owner approved, 2026-11-23, item 4 of the meaning-search plan): SemAtlas's method on Sieve's
// ids. The batch model describes each unit of code (what it does, its inputs, outputs and side effects, other names,
// questions it answers), one call per file, kept by code id with the file's blob; BM25 searches those descriptions
// with the units' names and code, the buckets' items, the recorded changes and the linked commits. The reference's
// lessons shape it (reference-2026-11-20, SemAtlas exp 04 and C10): word search, no embeddings; tests rank lower; a
// result is a pointer labelled as a guess, never an answer or a link; finding nothing is not evidence that nothing
// exists. These tests use a real git repository with the project one folder down, as Sieve_Core sits in the
// monorepo, and a fake cliproxy: no real model is called.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blobId, loadMap } from "../src/atlas/map.js";
import { checkConfig } from "../src/check.js";
import { loadConfig } from "../src/config.js";
import { askExtensions, extensionCommand, extensionMetrics } from "../src/extensions.js";
import { search, stem, tokens } from "../src/extensions/meaning/index.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { itemId } from "../src/parts/readback.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const session = () => join(root(), "A");

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
  });

const write = (path: string, text: string) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const read = (path: string) => readFileSync(join(project, path), "utf8");
const change = (path: string, from: string, to: string) => write(path, read(path).replace(from, to));

function settings(extra: object = {}): void {
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { meaning: { enabled: true } }, ...extra }));
}

/** The fake cliproxy: each call's file and the unit keys it asks about, answered from `answers` by file (else `plain`). */
type Answer = Record<string, unknown> | string | number;
let calls: { path: string; keys: string[]; system: string }[];
let answers: Record<string, (keys: string[]) => Answer>;
const plain = (keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, { does: `Does the work of ${k}.`, inputs: "", outputs: "", effects: "", names: [], questions: [`What does ${k} do?`] }]));
const describer: Post = async (_url, _headers, body) => {
  const b = body as { messages: { content: string }[] };
  const user = b.messages[1]!.content;
  const path = /^File: (.+)$/m.exec(user)?.[1] ?? "";
  const keys = [...user.matchAll(/^- (\S+) \(/gm)].map((m) => m[1]!);
  calls.push({ path, keys, system: b.messages[0]!.content });
  const answer = (answers[path] ?? plain)(keys);
  if (typeof answer === "number") return { status: answer, body: null };
  return { status: 200, body: { choices: [{ message: { content: typeof answer === "string" ? answer : JSON.stringify(answer) } }] } };
};

const base = () => ({ session_id: "A", cwd: project, transcript_path: transcript });
const startBg = () => handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, describer, { background: true });
const stopBg = () => handle({ hook_event_name: "Stop", ...base() }, env, describer, { background: true });
const pre = (tool: string, id: string, input: object) => handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env, describer);
const post = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env, describer);
async function edit(id: string, path: string, act: () => void): Promise<void> {
  const input = { file_path: join(project, path), old_string: "x", new_string: "y" };
  await pre("Edit", id, input);
  act();
  await post("Edit", id, input);
}
const context = (out: HookOutput) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");

const descriptions = () =>
  JSON.parse(readFileSync(join(root(), "meaning", "descriptions.json"), "utf8")) as { ids: Record<string, Record<string, unknown>> };
function idOf(path: string, name: string): string {
  const found = Object.entries(loadMap(root())!.ids).filter(([, e]) => e.status === "unit" && e.path === path && e.name === name);
  if (found.length !== 1) throw new Error(`${found.length} units named ${name} in ${path}`);
  return found[0]![0];
}
function bucket(key: string, items: object[]): void {
  mkdirSync(join(root(), "buckets"), { recursive: true });
  writeFileSync(join(root(), "buckets", `${key}.json`), JSON.stringify({ items }));
}
const item = (id: string, text: string, extra: object = {}) => ({ id, text, quote: text.toLowerCase(), status: "current", source: { session: "S0", role: "owner", at: "t" }, history: [], ...extra });

const STORE = [
  "const shelf = new Map<string, string>();",
  "",
  "export function keepFor(key: string, value: string): void {",
  "  shelf.set(key, value);",
  "  shelf.set(`${key}:at`, String(Date.now()));",
  "}",
  "",
  "export function dropOld(limit: number): number {",
  "  let gone = 0;",
  "  for (const k of shelf.keys()) if (k.endsWith(':at') && Number(shelf.get(k)) < limit) gone++;",
  "  return gone;",
  "}",
  "",
].join("\n");
const REPORT = [
  'import { legacyChecksum } from "./old";',
  "",
  "export function renderTotals(rows: number[]): string {",
  "  const sum = rows.reduce((a, b) => a + b, 0);",
  "  const check = legacyChecksum(rows);",
  "  return `total ${sum} ${check}`;",
  "}",
  "",
].join("\n");
const STORE_WORDS = (keys: string[]) => ({
  ...plain(keys.filter((k) => k !== "keepFor" && k !== "dropOld")),
  ...(keys.includes("keepFor")
    ? { keepFor: { does: "Remembers a value so that repeated lookups are fast.", inputs: "a key and a value", outputs: "nothing", effects: "writes to the shelf", names: ["memoize", "cache put"], questions: ["Where are lookups memoized?"] } }
    : {}),
  ...(keys.includes("dropOld")
    ? { dropOld: { does: "Forgets entries older than a time limit.", inputs: "the time limit", outputs: "how many were forgotten", effects: "none", names: ["evict", "expire"], questions: ["How are old entries expired?"] } }
    : {}),
});

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sieve-meaning-"));
  project = join(repo, "proj");
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_HOSTNAME: "BOX" };
  calls = [];
  answers = {};
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({
      parts: { SessionStart: [], UserPromptSubmit: [], PreToolUse: ["atlas", "changes"], PostToolUse: ["changes"], PostToolUseFailure: ["changes"], Stop: [], SessionEnd: [] },
      background: { SessionStart: ["atlas"] },
    }),
  );
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:8317", key: null } },
      providers: { anthropic: { models: { a: {}, b: {} } } },
      roles: { batch: { model: "a", effort: null, fallbacks: [{ model: "b", effort: null }] } },
    }),
  );
  settings();
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  write("src/store.ts", STORE);
  write("src/report.ts", REPORT);
  write("notes.txt", "notes\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("words", () => {
  it("splits identifiers, lowercases, drops common words and strips common endings", () => {
    const c = loadConfig(project, env);
    expect(tokens(c, "keepFor shelf_map Box.addItem")).toEqual(["keep", "shelf", "map", "box", "add", "item"]);
    expect(tokens(c, "Where are the lookups memoized?")).toEqual(["lookup", "memoiz"]);
    expect(["memoize", "memoizes", "memoized", "memoizing"].map(stem)).toEqual(["memoiz", "memoiz", "memoiz", "memoiz"]);
    expect(["cache", "caches", "cached", "caching"].map(stem)).toEqual(["cach", "cach", "cach", "cach"]);
    expect(["entries", "entry", "running", "passed", "is", "status"].map(stem)).toEqual(["entry", "entry", "run", "pass", "is", "status"]);
  });

  // Found 2026-11-23 (q24, "ids that last"): the plural -s came off only words longer than three letters, so "ids" never
  // met "id" in the code and its description.
  it("takes the plural -s off three-letter words too, and leaves -ss, -us and -is alone", () => {
    expect(["ids", "id", "ops", "pss", "bus", "his"].map(stem)).toEqual(["id", "id", "op", "pss", "bus", "his"]);
  });
});

describe("descriptions", () => {
  it("are written by the batch model, one call per file holding its units, kept by code id with the file's blob", async () => {
    await startBg();
    expect(calls.map((c) => c.path).sort()).toEqual(["src/report.ts", "src/store.ts"]);
    expect(calls.find((c) => c.path === "src/store.ts")!.keys.sort()).toEqual(["dropOld", "keepFor"]);
    expect(calls[0]!.system).toMatch(/JSON/);
    const d = descriptions();
    expect(Object.keys(d.ids).sort()).toEqual([idOf("src/store.ts", "keepFor"), idOf("src/store.ts", "dropOld"), idOf("src/report.ts", "renderTotals")].sort());
    expect(d.ids[idOf("src/store.ts", "keepFor")]).toMatchObject({ path: "src/store.ts", name: "keepFor", blob: blobId(read("src/store.ts")), does: "Does the work of keepFor." });
  });

  it("re-describes the units of a file that changed, and not the others", async () => {
    await startBg();
    calls = [];
    change("src/report.ts", "total ${sum}", "sum of all ${sum}");
    await stopBg();
    expect(calls.map((c) => c.path)).toEqual(["src/report.ts"]);
    expect(descriptions().ids[idOf("src/report.ts", "renderTotals")]!.blob).toBe(blobId(read("src/report.ts")));
    calls = [];
    await stopBg();
    expect(calls).toEqual([]);
  });

  it("leave a file's units waiting after a failed call, stop the build, and try again next time after the others", async () => {
    answers["src/report.ts"] = () => 500;
    const out = await startBg();
    expect([...new Set(calls.map((c) => c.path))]).toEqual(["src/report.ts"]); // both models tried, then the build stopped
    expect(String(out.hookSpecificOutput ? context(out) : "") + String(out.systemMessage ?? "")).toMatch(/batch/);
    expect(existsSync(join(root(), "meaning", "descriptions.json")) ? Object.keys(descriptions().ids) : []).toEqual([]);
    calls = [];
    answers = {};
    await stopBg();
    expect(calls.map((c) => c.path)).toEqual(["src/store.ts", "src/report.ts"]);
    expect(Object.keys(descriptions().ids)).toHaveLength(3);
  });

  it("leave waiting only the units an answer garbles or leaves out, and ask about only those next time", async () => {
    answers["src/store.ts"] = () => ({ keepFor: plain(["keepFor"]).keepFor, dropOld: { does: 42 } });
    await startBg();
    expect(descriptions().ids[idOf("src/store.ts", "keepFor")]).toBeTruthy();
    expect(descriptions().ids[idOf("src/store.ts", "dropOld")]).toBeUndefined();
    calls = [];
    answers = {};
    await stopBg();
    expect(calls).toEqual([expect.objectContaining({ path: "src/store.ts", keys: ["dropOld"] })]);
  });

  it("are built by one process at a time: a live lock leaves the build to it; a dead one is taken over", async () => {
    mkdirSync(join(root(), "meaning"), { recursive: true });
    const lock = join(root(), "meaning", "lock");
    writeFileSync(lock, String(process.pid));
    await startBg();
    expect(calls).toEqual([]);
    writeFileSync(lock, "2147483646");
    await stopBg();
    expect(Object.keys(descriptions().ids)).toHaveLength(3);
    expect(existsSync(lock)).toBe(false);
  });
});

describe("search", () => {
  beforeEach(async () => {
    answers["src/store.ts"] = STORE_WORDS;
    await startBg();
  });
  const find = (q: string) => search(loadConfig(project, env), root(), project, q);

  it("finds a unit by its description when its name and code share no word with the question", () => {
    expect(read("src/store.ts")).not.toMatch(/memoiz|lookup/i);
    const [first] = find("where do we memoize lookups");
    expect(first).toMatchObject({ kind: "unit", id: idOf("src/store.ts", "keepFor"), guess: true });
    expect(first!.where).toBe("src/store.ts::keepFor (lines 3-6)");
    expect(first!.matched.sort()).toEqual(["lookups", "memoize"]);
  });

  it("finds a decision by its words, carrying the code its recorded link ties it to", async () => {
    const at = "2026-11-21T10:00:00.000Z";
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: "I take you to approve:\n1. Drop old entries hourly\n\nShall I go ahead?", owner: "yes", at }] }));
    writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: the hourly drop." }] } })}\n`);
    await edit("e1", "src/store.ts", () => change("src/store.ts", "let gone = 0;", "let gone = 0; // hourly"));
    bucket("decisions", [item("d-aaaa1111", "Run the hourly sweep", { readback_items: [{ id: itemId("A", at, 1), readback_at: at, number: 1 }] }), item("d-bbbb2222", "Sweep weekly")]);
    const found = find("hourly sweep").find((r) => r.id === "d-aaaa1111");
    expect(found).toMatchObject({ kind: "item", bucket: "decisions", guess: true });
    expect(found!.links?.map((l) => l.where)).toEqual(["src/store.ts::dropOld (lines 8-12)"]);
    expect(find("weekly sweep").find((r) => r.id === "d-bbbb2222")!.where).toMatch(/unrecorded/);
  });

  it("finds a change by an identifier only its removed lines hold, with the units it touched", async () => {
    await edit("e2", "src/report.ts", () => write("src/report.ts", REPORT.replace('import { legacyChecksum } from "./old";\n', "").replace("  const check = legacyChecksum(rows);\n", "").replace(" ${check}", "")));
    expect(read("src/report.ts")).not.toMatch(/legacy/);
    const found = find("legacy checksum");
    expect(found[0]).toMatchObject({ kind: "change", id: "e2", guess: true });
    expect(found[0]!.links?.map((l) => l.where)).toContain("src/report.ts::renderTotals");
  });

  it("ranks test code below working code for the same words, by the setting test_weight", async () => {
    write("src/tax.ts", ["export function totalInvoiceTax(lines: number[], rate: number): number {", "  const net = lines.reduce((a, b) => a + b, 0);", "  return net * rate;", "}", ""].join("\n"));
    write(
      "src/tax.test.ts",
      ["export function checkTotalInvoiceTax(): boolean {", "  const tax = totalInvoiceTax([1], 0.2);", "  return tax === totalInvoiceTax([1], 0.2);", "}", ""].join("\n"),
    );
    git("add", "-A");
    git("commit", "-q", "-m", "tax");
    rmSync(join(root(), "atlas"), { recursive: true, force: true });
    answers["src/tax.ts"] = (keys) => Object.fromEntries(keys.map((k) => [k, { does: "Works out an amount.", names: [], questions: [] }]));
    answers["src/tax.test.ts"] = answers["src/tax.ts"];
    await startBg();
    const order = () => find("invoice tax total").filter((r) => r.kind === "unit").map((r) => `${r.where.split(" ")[0]}${r.test ? " (test)" : ""}`);
    settings({ meaning: { test_weight: 1 } });
    expect(order()[0]).toBe("src/tax.test.ts::checkTotalInvoiceTax (test)");
    settings();
    expect(order().slice(0, 2)).toEqual(["src/tax.ts::totalInvoiceTax", "src/tax.test.ts::checkTotalInvoiceTax (test)"]);
  });

  // Measured, 2026-11-23 (24 questions, tools/meaning-questions.json): short type definitions and constants ranked first
  // because their few words all matched, above the function that does the work.
  it("ranks a type definition or constant below a function for the same words, by the setting definition_weight", async () => {
    write(
      "src/tax.ts",
      [
        "export interface InvoiceTaxTotal {",
        "  invoice: number;",
        "  tax: number;",
        "  total: number;",
        "}",
        "",
        "export const INVOICE_TAX_TOTAL = {",
        "  invoice: 0,",
        "  tax: 0,",
        "};",
        "",
        "export function totalInvoiceTax(lines: number[], rate: number): number {",
        "  const net = lines.reduce((a, b) => a + b, 0);",
        "  const gross = net + net * rate;",
        "  return gross - net;",
        "}",
        "",
      ].join("\n"),
    );
    git("add", "-A");
    git("commit", "-q", "-m", "tax");
    rmSync(join(root(), "atlas"), { recursive: true, force: true });
    answers["src/tax.ts"] = (keys) => Object.fromEntries(keys.map((k) => [k, { does: "Works out an amount.", names: [], questions: [] }]));
    await startBg();
    const order = () => find("invoice tax total").filter((r) => r.kind === "unit").map((r) => r.where.split(" ")[0]);
    settings({ meaning: { definition_weight: 1 } });
    expect(order()[0]).not.toBe("src/tax.ts::totalInvoiceTax");
    settings();
    expect(order()[0]).toBe("src/tax.ts::totalInvoiceTax");
  });

  // Measured, 2026-11-23: a past change found by the question's words listed every unit it touched in file order, so the
  // first code it pointed at was often one the question has nothing to do with.
  it("lists the units a change touched best first for the question, so a past change points at the code it is about", async () => {
    await edit("e3", "src/store.ts", () => write("src/store.ts", STORE.replaceAll("shelf", "rack")));
    const found = find("shelf expire").find((r) => r.id === "e3");
    expect(found).toMatchObject({ kind: "change", guess: true });
    // the unit the question's words reach first, then the other units, then the file as a whole
    expect(found!.links?.map((l) => l.where)).toEqual(["src/store.ts::dropOld", "src/store.ts::keepFor", "src/store.ts"]);
  });

  // Measured, 2026-11-23 (owner approved, code first): a merge recorded as one change, carrying a pull request's whole
  // text and touching dozens of units, outranked the unit that does the work and pointed at another. The words found the
  // right unit (in the top 15 code units for 21 of 24 questions, 30 of 30 fresh ones); the order and the printing lost it.
  it("lists code first, up to the setting candidates, then the changes, decisions and commits", () => {
    bucket("decisions", [item("d-dddd4444", "Expire old entries hourly")]);
    // The config comes between the code candidates and the records by design (search.ts); the shipped rules.json shares
    // the word "entries" with this question (transcript.kinds, 2026-11-23), so the order is checked without it.
    const kinds = () => find("expire old entries hourly").map((r) => r.kind).filter((k) => k !== "config");
    settings({ meaning: { candidates: 0 } });
    expect(kinds()[0]).toBe("item");
    settings();
    expect(kinds()[0]).toBe("unit");
    expect(find("expire old entries hourly")[0]).toMatchObject({ where: "src/store.ts::dropOld (lines 8-12)", head: "export function dropOld(limit: number): number {" });
    // fewer than 15 units match here, so every one comes before the decision
    const all = kinds();
    expect(all.slice(0, all.indexOf("item")).every((k) => k === "unit")).toBe(true);
    expect(all.slice(all.indexOf("item")).includes("unit")).toBe(false);
  });

  // Measured, 2026-11-23 (q05): a long function's code drowned its description, so a short one whose code held a few of
  // the words ranked above it. Its name and description are now one field and its code another, each against its own
  // average length (BM25F), so a long body no longer dilutes what the description says.
  it("scores a unit's name and description apart from its code, by the setting fields", async () => {
    const body = Array.from({ length: 80 }, (_, n) => `  const step${n} = rows.length + ${n};`);
    write(
      "src/pass.ts",
      [
        "export function fileTurn(rows: string[]): number {",
        ...body,
        "  return rows.length;",
        "}",
        "",
        "export function bucketNames(): string[] {",
        '  return ["goals", "decisions", "tasks"];',
        "}",
        "",
      ].join("\n"),
    );
    git("add", "-A");
    git("commit", "-q", "-m", "pass");
    rmSync(join(root(), "atlas"), { recursive: true, force: true });
    answers["src/pass.ts"] = (keys) =>
      Object.fromEntries(
        keys.map((k) => [k, k === "fileTurn" ? { does: "Sorts what was said in a turn into goals, decisions and tasks.", names: [], questions: [] } : { does: "Gives a list of names.", names: [], questions: [] }]),
      );
    await startBg();
    const first = () => find("sort what was said in a turn into goals decisions tasks").filter((r) => r.kind === "unit")[0]!.where.split(" ")[0];
    settings({ meaning: { fields: false } });
    expect(first()).toBe("src/pass.ts::bucketNames");
    settings();
    expect(first()).toBe("src/pass.ts::fileTurn");
  });

  // Measured, 2026-11-23 (q21): "where is it checked, at a commit or pull request, that the documents were kept up to
  // date" is answered by a rule in rules.json, applied by code that names none of those words. The config's rules,
  // patterns and settings are now searched by their descriptions, each carrying the code that names its compound names
  // (a check's fields like requires_skill, its patterns like skills.commit_or_pr, a setting like test_weight).
  it("finds a rule in the config by its description, with the code that applies it", async () => {
    write("src/gate.ts", ["export function hint(check: { requires_skill?: string }): string {", '  return check.requires_skill ? `use ${check.requires_skill}` : "";', "}", ""].join("\n"));
    git("add", "-A");
    git("commit", "-q", "-m", "gate");
    rmSync(join(root(), "atlas"), { recursive: true, force: true });
    await startBg();
    const found = find("checked at a commit or pull request that the documents were kept up to date").find((r) => r.kind === "config" && r.id === "rule docs_current");
    expect(found).toMatchObject({ guess: true });
    expect(found!.where).toMatch(/rules\.json/);
    expect(found!.links?.map((l) => l.where)).toContain("src/gate.ts::hint");
    const pattern = find("a command that commits or opens a pull request").find((r) => r.kind === "config" && r.id === "pattern skills.commit_or_pr");
    expect(pattern).toBeDefined();
  });

  // Found 2026-11-23 (p-dbf4bc64): the search's own code (the meaning extension, and the script that scores it) holds the
  // words every question about code shares, because searching code for questions is what it is about ("token",
  // "documents", "commit", "changes", "stored"), so it took places among the first code results of questions about
  // other code. It now ranks like test code: its score times `meaning.own_weight`, by the pattern meaning.own_code.
  it("ranks the search's own code below other code for the same words, by the pattern meaning.own_code and the setting own_weight", async () => {
    write("src/ledger.ts", ["export function closeLedgerDay(rows: number[]): number {", "  const total = rows.reduce((a, b) => a + b, 0);", "  return total;", "}", ""].join("\n"));
    const own = ["export function ledgerDayDocs(rows: number[]): number[] {", "  const closeLedgerDay = rows.map((day) => day);", "  return closeLedgerDay.filter((day) => day > 0);", "}", ""].join("\n");
    write("packages/core/src/extensions/meaning/ledger.ts", own);
    write("tools/score-meaning.mjs", own.replace(/: number\[\]/g, "").replace(": number", "").replace("ledgerDayDocs", "ledgerDayScore"));
    git("add", "-A");
    git("commit", "-q", "-m", "ledger");
    rmSync(join(root(), "atlas"), { recursive: true, force: true });
    const same = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, { does: "Closes a ledger day.", names: [], questions: [] }]));
    answers["src/ledger.ts"] = same;
    answers["packages/core/src/extensions/meaning/ledger.ts"] = same;
    answers["tools/score-meaning.mjs"] = same;
    await startBg();
    const order = () => find("close the ledger day").filter((r) => r.kind === "unit").map((r) => r.where.split(" ")[0]);
    settings({ meaning: { own_weight: 1 } });
    expect(order()[0]).not.toBe("src/ledger.ts::closeLedgerDay");
    settings();
    expect(order().slice(0, 3)).toEqual(["src/ledger.ts::closeLedgerDay", expect.stringMatching(/ledgerDay(Docs|Score)$/), expect.stringMatching(/ledgerDay(Docs|Score)$/)]);
    // still found: a question about the search itself reaches its code
    expect(order()).toContain("packages/core/src/extensions/meaning/ledger.ts::ledgerDayDocs");
  });

  // Found 2026-11-23 (p-f24d9498): every question about a decision or a past change missed, because the records they
  // need are older than the exact chain from items to code (nothing ties them to code), and most past work came as merge
  // lumps. Git's history is the chain every repo has: each commit's message, and the lines it added to files that hold no
  // code (the documents written with it), are words about the units its added lines are in, as the field `history`.
  describe("the history of the code (git commits)", () => {
    const commit = (message: string) => {
      git("add", "-A");
      git("commit", "-q", "-m", message);
    };
    const rebuild = async () => {
      rmSync(join(root(), "atlas"), { recursive: true, force: true });
      await startBg();
    };
    const units = (q: string) => find(q).filter((r) => r.kind === "unit").map((r) => r.where.split(" ")[0]);

    it("gives each unit the words of the commits that changed it, so a question about past work finds that code", async () => {
      change("src/report.ts", "total ${sum}", "sum ${sum}");
      commit("Totals no longer drift when a ledger is reopened after midnight\n\nThe carried-over rows were counted twice.");
      await rebuild();
      expect(read("src/report.ts") + JSON.stringify(descriptions())).not.toMatch(/midnight|drift|reopen/i);
      expect(units("where did the fix go for totals that drifted once a ledger was reopened past midnight")[0]).toBe("src/report.ts::renderTotals");
      expect(units("which code changed when reopening after midnight made the ledger drift")[0]).toBe("src/report.ts::renderTotals");
      settings({ meaning: { history: false } });
      expect(units("which code changed when reopening after midnight made the ledger drift")).not.toContain("src/report.ts::renderTotals");
    });

    it("takes the lines a commit added to its documents as words about the code it changed", async () => {
      write("docs/notes.md", "# Notes\n\nReopened ledgers no longer drift after midnight: carried-over rows count once.\n");
      change("src/report.ts", "total ${sum}", "sum ${sum}");
      commit("fix");
      await rebuild();
      expect(units("reopened ledgers drift after midnight")[0]).toBe("src/report.ts::renderTotals");
    });

    it("weighs a commit's words by how many units it changed, so one that touched many speaks less for each", async () => {
      change("src/store.ts", "let gone = 0;", "let gone = 0; // nightly");
      commit("Evict stale rows nightly");
      change("src/store.ts", "shelf.set(key, value);", "shelf.set(key, value); // nightly");
      change("src/report.ts", "total ${sum}", "sum ${sum}");
      commit("Evict stale rows nightly, and tidy");
      await rebuild();
      expect(units("evict stale rows nightly").slice(0, 3)).toEqual(["src/store.ts::dropOld", expect.anything(), expect.anything()]);
    });

    it("leaves out a commit's trailers and merges, and counts a commit that only took lines out of a unit", async () => {
      change("src/report.ts", "total ${sum}", "sum ${sum}");
      commit("Tidy totals\n\nCo-Authored-By: Somebody Else <zebra@example.com>");
      git("checkout", "-q", "-b", "side");
      change("src/store.ts", "let gone = 0;", "let gone = 0; // side");
      commit("side work");
      git("checkout", "-q", "-");
      change("src/report.ts", "sum ${sum}", "sum: ${sum}");
      commit("main work");
      git("merge", "-q", "--no-ff", "-m", "Merge quokka branch", "side");
      change("src/store.ts", "  shelf.set(`${key}:at`, String(Date.now()));\n", "");
      commit("Drop the walrus timestamp");
      await rebuild();
      expect(units("zebra example somebody")).toEqual([]);
      expect(units("quokka")).toEqual([]);
      expect(units("walrus timestamp")[0]).toBe("src/store.ts::keepFor");
    });
  });

  it("marks every result as a guess", () => {
    bucket("decisions", [item("d-cccc3333", "Expire old entries")]);
    const all = find("expire old entries lookups");
    expect(all.length).toBeGreaterThan(1);
    expect(all.every((r) => r.guess === true)).toBe(true);
  });
});

describe("sieve find", () => {
  beforeEach(async () => {
    answers["src/store.ts"] = STORE_WORDS;
    await startBg();
  });
  async function sieveFind(...args: string[]): Promise<{ code: number; out: string }> {
    const config = loadConfig(project, env);
    const cmd = await extensionCommand(config, "find");
    expect(cmd?.extension).toBe("meaning");
    const lines: string[] = [];
    const code = await cmd!.run(args, { project, root: root(), config, print: (l) => lines.push(l) });
    return { code, out: lines.join("\n") };
  }

  it("prints ranked results, each marked as a guess with its matched words", async () => {
    const { code, out } = await sieveFind("memoize", "lookups");
    expect(code).toBe(0);
    expect(out).toMatch(/not an answer and not a recorded link/);
    const first = out.split("\n").find((l) => l.startsWith("[guess]"));
    expect(first).toMatch(/src\/store\.ts::keepFor \(lines 3-6\)/);
    expect(first).toMatch(/matched: (memoize, lookups|lookups, memoize)/);
  });

  it("shows the code the setting candidates says and the background show says, and every one with --all", async () => {
    bucket("decisions", [item("d-eeee5555", "Keep entries on the shelf"), item("d-ffff6666", "Shelf entries keep their value")]);
    settings({ meaning: { candidates: 1, show: 1 } });
    const some = await sieveFind("entries", "value", "shelf");
    expect(some.out.split("\n").filter((l) => l.startsWith("[guess] unit"))).toHaveLength(1);
    expect(some.out.split("\n").filter((l) => /^\[guess\] (decision|change|commit)/.test(l))).toHaveLength(1);
    expect(some.out).toMatch(/--all shows every one/);
    const all = await sieveFind("entries", "value", "shelf", "--all");
    expect(all.out.split("\n").filter((l) => l.startsWith("[guess] unit")).length).toBeGreaterThan(1);
    expect(all.out).not.toMatch(/--all shows/);
  });

  it("prints the code first, each with its first line and description, asks the agent to pick, then the background", async () => {
    bucket("decisions", [item("d-gggg7777", "Expire old entries hourly")]);
    const { out } = await sieveFind("expire", "old", "entries", "hourly");
    const lines = out.split("\n");
    expect(out).toMatch(/pick the one that does the work/i);
    const unit = lines.findIndex((l) => l.startsWith("[guess] unit src/store.ts::dropOld"));
    expect(unit).toBeGreaterThan(-1);
    expect(lines.slice(unit + 1, unit + 4).join("\n")).toMatch(/export function dropOld\(limit: number\): number \{/);
    expect(lines.slice(unit + 1, unit + 4).join("\n")).toMatch(/does: Forgets entries older than a time limit\./);
    const background = lines.findIndex((l) => /^Background/.test(l));
    expect(background).toBeGreaterThan(unit);
    expect(lines.findIndex((l) => l.includes("d-gggg7777"))).toBeGreaterThan(background);
  });

  it("prints the config's rules, patterns and settings in their own part, after the code, each with its code", async () => {
    write("src/gate.ts", ["export function hint(check: { requires_skill?: string }): string {", '  return check.requires_skill ? `use ${check.requires_skill}` : "";', "}", ""].join("\n"));
    git("add", "-A");
    git("commit", "-q", "-m", "gate");
    rmSync(join(root(), "atlas"), { recursive: true, force: true });
    await startBg();
    const { out } = await sieveFind("checked", "at", "a", "commit", "that", "the", "documents", "were", "kept", "up", "to", "date");
    const lines = out.split("\n");
    const config = lines.findIndex((l) => /^Config/.test(l));
    expect(config).toBeGreaterThan(-1);
    const rule = lines.findIndex((l) => l.includes("rule docs_current"));
    expect(rule).toBeGreaterThan(config);
    expect(lines.slice(rule, rule + 4).join("\n")).toMatch(/src\/gate\.ts::hint/);
  });

  it("says it found nothing, and that this is not evidence that nothing exists", async () => {
    const { code, out } = await sieveFind("zebra", "quantum");
    expect(code).toBe(0);
    expect(out).toMatch(/found nothing/i);
    expect(out).toMatch(/not evidence that nothing exists/);
    expect(out).not.toMatch(/\[guess\]/);
  });
});

describe("answers", () => {
  const input = { session: "S1", items: [{ id: "d-new00000", text: "Keep the lookup cache in Redis", quote: "keep the lookup cache in redis" }] };
  beforeEach(() => {
    bucket("decisions", [item("d-0ld00001", "Cache lookups in Redis"), item("d-0ld00002", "Use tabs for indentation"), item("d-new00000", "Keep the lookup cache in Redis")]);
    bucket("goals_requirements", [item("g-0ld00003", "Lookups stay fast", { status: "active" })]);
  });
  const filed = async () => (await askExtensions(loadConfig(project, env), root(), "reading.filed", input))[0]!;

  it("say which earlier items a new one may be the same as, with the shared words, never the item itself", async () => {
    const said = await filed();
    expect(said.extension).toBe("meaning");
    const [answer] = said.answer as { id: string; related: { id: string; why: string }[] }[];
    expect(answer!.id).toBe("d-new00000");
    expect(answer!.related.map((r) => r.id)).toEqual(["d-0ld00001"]);
    expect(answer!.related[0]!.why).toMatch(/lookup/);
    expect(answer!.related[0]!.why).toMatch(/cache/);
    expect(answer!.related[0]!.why).toMatch(/redis/i);
  });

  it("keep to the setting related_ratio", async () => {
    settings({ meaning: { related_ratio: 0.99 } });
    expect(await filed()).toMatchObject({ answer: [] });
    settings({ meaning: { related_ratio: 0.1 } });
    const [answer] = (await filed()).answer as { related: { id: string }[] }[];
    expect(answer!.related.map((r) => r.id).sort()).toEqual(["d-0ld00001", "g-0ld00003"]);
  });

  it("answer meaning.search for other parts with the ranked results", async () => {
    const [said] = await askExtensions(loadConfig(project, env), root(), "meaning.search", { question: "cache lookups", project });
    expect((said!.answer as { id: string; guess: boolean }[])[0]).toMatchObject({ id: "d-0ld00001", guess: true });
  });
});

describe("before an edit", () => {
  beforeEach(async () => {
    answers["src/store.ts"] = STORE_WORDS;
    await startBg();
  });
  const inDropOld = { file_path: "", old_string: "let gone = 0;", new_string: "let gone = 1;" };
  const at = (input: typeof inDropOld) => ({ ...input, file_path: join(project, "src/store.ts") });

  it("offers bucket items that may be related, labelled as a guess, once per unit per session", async () => {
    bucket("decisions", [item("d-dddd4444", "Drop expired entries")]);
    const text = context(await pre("Edit", "e1", at(inDropOld)));
    expect(text).toMatch(/possibly related \(a guess by word match, not a recorded link\)/);
    expect(text).toContain("d-dddd4444");
    expect(text).toContain("Drop expired entries");
    expect(text).toContain("dropOld");
    expect(await pre("Edit", "e2", at(inDropOld))).toEqual({});
  });

  it("stays quiet when no item passes the related_ratio rule", async () => {
    bucket("decisions", [item("d-dddd4444", "Drop expired entries")]);
    expect(await pre("Edit", "e1", at({ ...inDropOld, old_string: "shelf.set(key, value);", new_string: "shelf.set(key, value + '');" }))).toEqual({});
  });

  it("stays quiet where SemAtlas has an exact link for the code", async () => {
    const when = "2026-11-21T10:00:00.000Z";
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: "I take you to approve:\n1. Tidy dropOld\n\nShall I go ahead?", owner: "yes", at: when }] }));
    writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: tidying dropOld." }] } })}\n`);
    await edit("e1", "src/store.ts", () => change("src/store.ts", "let gone = 0;", "let gone = 0; // tidy"));
    bucket("decisions", [item("d-dddd4444", "Drop expired entries")]);
    const first = context(await pre("Edit", "e2", at({ ...inDropOld, old_string: "return gone;", new_string: "return gone + 0;" })));
    expect(first).toMatch(/carries approved work/);
    expect(first).not.toMatch(/possibly related/);
    expect(await pre("Edit", "e3", at({ ...inDropOld, old_string: "return gone;", new_string: "return gone + 0;" }))).toEqual({});
  });

  // On this repo's records, 38 of 93 files holding units carry a link on the file itself (a change outside any unit),
  // often from unrelated work: such a link says the file changed under an item, not that this unit is governed by one.
  it("still offers a guess for a unit with no link of its own when only the file carries one", async () => {
    const when = "2026-11-21T10:00:00.000Z";
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: "I take you to approve:\n1. Name the shelf\n\nShall I go ahead?", owner: "yes", at: when }] }));
    writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: naming the shelf." }] } })}\n`);
    await edit("e1", "src/store.ts", () => change("src/store.ts", "const shelf = new Map<string, string>();", "const shelf = new Map<string, string>(); // named"));
    bucket("decisions", [item("d-dddd4444", "Drop expired entries")]);
    const text = context(await pre("Edit", "e2", at(inDropOld)));
    // The file's link covers only the line its change wrote (outside any unit): it isn't brought in for this unit
    // (the audit's Appendix B, reverse question by file), and the guess still comes.
    expect(text).not.toMatch(/carries approved work/);
    expect(text).not.toContain("Name the shelf");
    expect(text).toMatch(/possibly related[\s\S]*d-dddd4444/);
  });
});

describe("its numbers", () => {
  it("count units described and waiting, searches run, and guesses offered before edits", async () => {
    answers["src/store.ts"] = (keys) => ({ ...STORE_WORDS(keys), keepFor: { does: "" } });
    await startBg();
    search(loadConfig(project, env), root(), project, "expire entries");
    search(loadConfig(project, env), root(), project, "totals");
    bucket("decisions", [item("d-dddd4444", "Drop expired entries")]);
    await pre("Edit", "e1", { file_path: join(project, "src/store.ts"), old_string: "let gone = 0;", new_string: "let gone = 1;" });
    const got = (await extensionMetrics(loadConfig(project, env), root())).meaning!;
    expect(got.problem).toBeUndefined();
    expect(Object.fromEntries(got.metrics.map((m) => [m.name, m.value]))).toEqual({
      "units described": 2,
      "units waiting for a description": 1,
      "searches run": 2,
      "guesses offered before edits": 1,
    });
    expect(got.metrics.every((m) => m.what)).toBe(true);
  });
});

describe("the extension in Sieve's files", () => {
  it("passes sieve check while on, and the core no longer knows a search-by-meaning switch", () => {
    expect(checkConfig(project, env).problems).toEqual([]);
    const core = JSON.parse(readFileSync(new URL("../config/settings.json", import.meta.url), "utf8"));
    expect(core.atlas.search_by_meaning).toBeUndefined();
    const own = JSON.parse(readFileSync(new URL("../extensions/meaning/config/settings.json", import.meta.url), "utf8"));
    for (const key of Object.keys(own.meaning).filter((k) => k !== "what")) expect(own.meaning.what[key], key).toBeTruthy();
  });

  it("does nothing while switched off", async () => {
    settings({ extensions: { meaning: { enabled: false } } });
    await startBg();
    expect(calls).toEqual([]);
    expect(await extensionCommand(loadConfig(project, env), "find")).toBeNull();
  });
});
