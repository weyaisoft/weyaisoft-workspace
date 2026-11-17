// SPDX-License-Identifier: MIT
// The record of one quickstart run, and the verdict on a stack's three (scripts/quickstart-harness, IMP-0132, TST-0255).
//
//   node summarize.mjs record --log <log folder> --page <page.md> --stack <name> --out <record.json>
//   node summarize.mjs verdict <record.json> <record.json> <record.json>
//
// `record` reads the run's commands.tsv and report.json and writes:
//   commandSeconds   the time at least one command was running, from the first command to the last screenshot, with the
//                    agent's thinking left out: the union of every command's [start, end], and for a server that never
//                    ends, [start, the time `qs wait` saw it ready]. A server that was never waited for counts from its
//                    start to its start (zero) and is listed under neverReady.
//   spanSeconds      the first command to the last screenshot, thinking included (for information only)
//   steps            the number the agent reported
//   guesses          every command line the agent typed that is not a line of a shell block on the page
//   shot             whether a screenshot was taken
// `verdict` applies REQ-0238's target to three records of one stack: a median command time of 180 seconds or less, the
// step count the stack's page sets (9, or 10 for Convex), no guesses, and a screenshot on every run.
import { readFileSync, writeFileSync } from "node:fs";

const STEPS = { "tanstack-server": 9, "tanstack-convex": 10, "nextjs-server": 9 };
const TARGET_SECONDS = 180;

function option(name) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
const normal = (text) => text.replace(/\s+/g, " ").trim();

/** The lines of the page's shell blocks: the fenced blocks with no language. */
export function pageCommands(markdown) {
  // Walk the fences line by line: a block opens at ``` plus a language or nothing and closes at the next bare ```. A regex
  // over the whole text pairs a closing fence with the next opening one as soon as a block with a language (```tsx)
  // precedes it, and then takes prose for commands and misses the real blocks after it.
  const lines = [];
  let open = false;
  let shell = false;
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const fence = /^```[ \t]*(\S*)[ \t]*$/.exec(raw);
    if (fence) {
      if (open) open = false;
      else {
        open = true;
        shell = fence[1] === "";
      }
    } else if (open && shell && normal(raw) !== "") lines.push(normal(raw));
  }
  return lines;
}

/** The length of the union of intervals, in seconds. */
export function unionSeconds(intervals) {
  const sorted = intervals.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of sorted) {
    const from = Math.max(a, end);
    if (b > from) total += b - from;
    end = Math.max(end, b);
  }
  return total;
}

export function record(tsv, page, stack, report) {
  const rows = tsv.split("\n").filter(Boolean).map((line) => {
    const [kind, term, at, rc, ...text] = line.split("\t");
    return { kind, term, at: Number(at), rc, text: text.join("\t") };
  });
  const open = new Map();
  const intervals = [];
  const commands = [];
  const neverReady = [];
  const finished = [];
  for (const r of rows) {
    if (r.kind === "S") {
      const stack = open.get(r.term) ?? [];
      stack.push(r);
      open.set(r.term, stack);
      if (r.term !== "browser") commands.push(normal(r.text));
    } else if (r.kind === "E") {
      const started = open.get(r.term)?.shift();
      if (started) intervals.push([started.at, r.at]);
    }
  }
  for (const [term, started] of open) {
    for (const s of started) {
      const ready = rows.find((r) => r.kind === "W" && r.term === term && r.at >= s.at);
      if (ready) intervals.push([s.at, ready.at]);
      else neverReady.push(`${term}: ${normal(s.text)}`);
    }
  }
  const starts = rows.filter((r) => r.kind === "S").map((r) => r.at);
  const shots = rows.filter((r) => r.kind === "P").map((r) => r.at);
  const first = Math.min(...starts);
  const last = shots.length > 0 ? Math.max(...shots) : Math.max(...rows.map((r) => r.at));
  const known = new Set(pageCommands(page));
  const guesses = commands.filter((c) => c !== "" && !known.has(c) && !/^qs( |$)/.test(c));
  return {
    stack,
    commandSeconds: Math.round(unionSeconds(intervals.map(([a, b]) => [Math.max(a, first), Math.min(b, last)])) * 10) / 10,
    spanSeconds: Math.round((last - first) * 10) / 10,
    steps: report?.steps ?? null,
    note: report?.note ?? "",
    guesses,
    neverReady,
    shot: shots.length > 0,
  };
}

export function verdict(records) {
  const stack = records[0]?.stack;
  const want = STEPS[stack];
  const times = records.map((r) => r.commandSeconds).sort((a, b) => a - b);
  const median = times.length % 2 === 1 ? times[(times.length - 1) / 2] : (times[times.length / 2 - 1] + times[times.length / 2]) / 2;
  const problems = [];
  if (new Set(records.map((r) => r.stack)).size !== 1) problems.push("the records are not all of one stack");
  if (want === undefined) problems.push(`no step count is set for stack '${stack}'`);
  if (records.length !== 3) problems.push(`${records.length} records: the target is judged on three runs`);
  if (median > TARGET_SECONDS) problems.push(`median command time ${median} s is over ${TARGET_SECONDS} s`);
  records.forEach((r, i) => {
    if (r.steps !== want) problems.push(`run ${i + 1}: ${r.steps} steps reported, the page sets ${want}`);
    if (r.guesses.length > 0) problems.push(`run ${i + 1}: guesses: ${r.guesses.join(" | ")}`);
    if (r.neverReady.length > 0) problems.push(`run ${i + 1}: a server was never waited for, so its start-up is not timed: ${r.neverReady.join(" | ")}`);
    if (!r.shot) problems.push(`run ${i + 1}: no screenshot of the signed-in page`);
  });
  return { stack, median, times, problems, meets: problems.length === 0 };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("summarize.mjs")) {
  const mode = process.argv[2];
  if (mode === "record") {
    const log = option("log");
    const out = option("out");
    let report;
    try {
      report = JSON.parse(readFileSync(`${log}/report.json`, "utf8"));
    } catch {
      report = undefined;
    }
    const result = record(readFileSync(`${log}/commands.tsv`, "utf8"), readFileSync(option("page"), "utf8"), option("stack"), report);
    writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
    console.log(JSON.stringify(result, null, 2));
  } else if (mode === "verdict") {
    const result = verdict(process.argv.slice(3).map((file) => JSON.parse(readFileSync(file, "utf8"))));
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.meets ? 0 : 1);
  } else {
    console.error("usage: summarize.mjs record --log <folder> --page <page.md> --stack <name> --out <file> | verdict <file> <file> <file>");
    process.exit(2);
  }
}
