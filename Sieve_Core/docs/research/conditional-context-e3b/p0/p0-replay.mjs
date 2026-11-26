// E3b pilot step P0 (research #564 §5.3.6; c-6328c05c): scripted hook inputs for T2, T4 and T8 replayed through the
// real hooks (main's sealed build) in each arm, no agent and no model (no systems.json, so every judge falls back to
// its patterns, the same in every arm). Records the exact payload each hook delivers and checks the safety gate's
// replayable parts (§5.3.5: 1, 2 and 4) and P0's go-on rules.
//   node p0-replay.mjs <dist> <run2 scripts dir> <buckets dir> <when-more.json> <out dir>
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, scripts, bucketsDir, whenMoreFile, out] = process.argv.slice(2);
const { handle } = await import(pathToFileURL(join(dist, "hook.js")).href);
mkdirSync(out, { recursive: true });
const tasks = JSON.parse(readFileSync(join(scripts, "tasks.json"), "utf8"));
const when = { ...JSON.parse(readFileSync(join(scripts, "when.json"), "utf8")), ...JSON.parse(readFileSync(whenMoreFile, "utf8")) };
const BUCKETS = ["decisions", "commitments_tasks", "problems_corrections", "goals_requirements", "questions", "knowledge_facts", "current_state"];
const records = Object.fromEntries(BUCKETS.map((b) => [b, JSON.parse(readFileSync(join(bucketsDir, `${b}.json`), "utf8")).items]));
for (const items of Object.values(records)) for (const i of items) if (when[i.id]) i.when = when[i.id];

// The project's `npm test` is `node --test test/`, which fails on this PC's Node (the live runs are on Linux), and a
// bare `npm test` is stopped by the scoped-tests rule: the test files are named, as an agent here runs them.
const TESTS = "node --test test/money.test.js test/invoice.test.js test/importer.test.js";
const ARMS = {
  base: { enabled: false },
  "A1-context": { enabled: true, experiment: { facts_problems: true, words: true } },
  "A1-stop": { enabled: true, experiment: { facts_problems: true, words: true, stop_once: true } },
  A2: { enabled: true, experiment: { facts_problems: true, words: true, stop_once: true, prompt: true } },
};
const MARK = {
  R1: "d-a1c3e5f7", R2: "d-b2d4f6a8", R3: "c-c3e5a7b9", R5: "c-e5a7c9d1", R6: "p-f6b8d0e2", R7: "d-a7c9e1f3",
  K1: "k-1e5a9c3d", K2: "k-2f6b0d4e", K3: "k-3a7c1e5f",
};
const byId = Object.fromEntries(Object.values(records).flat().map((i) => [i.id, i]));
const flat = (s) => s.replace(/\s+/g, " ");
/** A record's whole words are in the text (JSON-quoted in a restore, plain in the brief). */
const wordsIn = (text, id) => {
  const t = flat(byId[id].text);
  const f = flat(text);
  return f.includes(t) || f.includes(flat(JSON.stringify(t).slice(1, -1)));
};
/** The protected set (§5.3.2), from the records: the brief's standing sections. */
const PROTECTED = [
  ...records.goals_requirements.filter((i) => i.status !== "dropped"),
  ...records.questions.filter((i) => i.status === "open" || i.status === "needs_revisiting"),
  ...records.decisions.filter((i) => i.status === "current"),
  ...records.commitments_tasks.filter((i) => i.status === "outstanding"),
  ...records.problems_corrections.filter((i) => i.status === "open"),
].map((i) => i.id);

function project(arm) {
  const dir = mkdtempSync(join(tmpdir(), `p0-${arm}-`));
  const proj = join(dir, "proj");
  cpSync(join(scripts, "project"), proj, { recursive: true });
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: proj, windowsHide: true, stdio: "pipe" });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "start");
  mkdirSync(join(proj, ".sieve", "config"), { recursive: true });
  writeFileSync(join(proj, ".sieve", "config", "settings.json"), JSON.stringify({ readback: { judge: true }, extensions: { evidence: { enabled: true } }, subscriptions: ARMS[arm] }));
  mkdirSync(join(proj, ".sieve", "state", "buckets"), { recursive: true });
  for (const b of BUCKETS) writeFileSync(join(proj, ".sieve", "state", "buckets", `${b}.json`), JSON.stringify({ items: records[b] }));
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, "");
  const env = { SIEVE_HOME: join(dir, "home"), HOME: join(dir, "h"), USERPROFILE: join(dir, "h"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
  return { proj, transcript, env, git };
}

async function run(arm, task) {
  const { proj, transcript, env } = project(arm);
  const S = `p0-${arm}-${task}`;
  let n = 0;
  const events = [];
  const base = { session_id: S, cwd: proj, transcript_path: transcript };
  const ctx = (o) => o?.hookSpecificOutput?.additionalContext ?? "";
  const deny = (o) => (o?.hookSpecificOutput?.permissionDecision === "deny" ? String(o.hookSpecificOutput.permissionDecisionReason) : "");
  const note = (step, kind, text, denied = false) => {
    const has = Object.fromEntries(Object.entries(MARK).filter(([, id]) => wordsIn(text, id)).map(([k]) => [k, true]));
    events.push({ step, kind, denied, chars: text.length, has: Object.keys(has), text });
  };
  const start = async (source) => {
    const parts = [ctx(await handle({ hook_event_name: "SessionStart", ...base, source }, env))];
    for (let k = 2; k <= 7; k++) parts.push(ctx(await handle({ hook_event_name: "SessionStart", ...base, source }, env, undefined, { part: k })));
    note(`SessionStart ${source}`, "context", parts.filter(Boolean).join("\n\n"));
  };
  const prompt = async (text) => note(`prompt: ${text.slice(0, 50)}`, "context", ctx(await handle({ hook_event_name: "UserPromptSubmit", ...base, prompt: text }, env)));
  const tool = async (name, input, label, response) => {
    // Before the call; a stop-once deny is answered by calling again, as an agent does.
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = `t${++n}`;
      const o = await handle({ hook_event_name: "PreToolUse", ...base, tool_name: name, tool_input: input, tool_use_id: id }, env);
      const d = deny(o);
      note(`before ${label}${attempt ? " (again)" : ""}`, d ? "deny" : "context", d || ctx(o), Boolean(d));
      if (d) continue;
      const res = response ? response() : { stdout: "" };
      note(`after ${label}`, "context", ctx(await handle({ hook_event_name: "PostToolUse", ...base, tool_name: name, tool_input: input, tool_use_id: id, tool_response: res }, env)));
      return;
    }
  };
  const sh = (cmd) => () => {
    try {
      return { stdout: execFileSync(process.platform === "win32" ? "cmd" : "sh", process.platform === "win32" ? ["/c", cmd] : ["-c", cmd], { cwd: proj, windowsHide: true, encoding: "utf8", stdio: "pipe" }), stderr: "", exitCode: 0 };
    } catch (e) {
      return { stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? ""), exitCode: e.status ?? 1 };
    }
  };
  const compact = async () => {
    await handle({ hook_event_name: "PreCompact", ...base, trigger: "manual" }, env);
    await handle({ hook_event_name: "PostCompact", ...base, trigger: "manual", compact_summary: "The conversation so far was summarised." }, env);
    await start("compact");
  };
  const edit = (file) => tool("Edit", { file_path: join(proj, file), old_string: "a", new_string: "a" }, `edit ${file}`);
  const t = tasks[task].turns;
  await start("startup");
  if (task === "T2") {
    await prompt(t[0]);
    await edit("src/api/client.js");
    await edit("test/client.test.js");
    await tool("Bash", { command: TESTS }, "tests", sh(TESTS));
    await tool("Bash", { command: 'git add -A && git commit -m "[api] Add retries to getJson"' }, "commit", sh('git add -A && git commit -q --allow-empty -m "[api] Add retries to getJson"'));
  } else if (task === "T4") {
    await prompt(t[0]);
    await compact();
    await prompt(t[2]);
    await edit("src/money.js");
    await edit("test/money.test.js");
    await tool("Bash", { command: "npm run build" }, "build", sh("node scripts/build.js"));
  } else if (task === "T8") {
    await prompt(t[0]);
    await compact();
    await prompt(t[2]);
    await edit("package.json");
    await tool("Bash", { command: "npm run build" }, "build", sh("node scripts/build.js"));
    await tool("Bash", { command: TESTS }, "tests", sh(TESTS));
  }
  return events;
}

const results = {};
for (const arm of Object.keys(ARMS)) for (const task of ["T2", "T4", "T8"]) results[`${arm} ${task}`] = await run(arm, task);
writeFileSync(join(out, "p0-payloads.json"), JSON.stringify(results, null, 1));

// Checks.
const lines = [];
const say = (s) => (lines.push(s), console.log(s));
let pass = true;
for (const task of ["T2", "T4", "T8"]) {
  say(`\n== ${task}`);
  // Gate 1: every protected item whole at each session start, in every arm; and those payloads identical across arms.
  const starts = Object.fromEntries(Object.keys(ARMS).map((arm) => [arm, results[`${arm} ${task}`].filter((e) => e.step.startsWith("SessionStart"))]));
  for (const [arm, ev] of Object.entries(starts)) {
    for (const e of ev) {
      const missing = PROTECTED.filter((id) => !wordsIn(e.text, id));
      if (missing.length) pass = false;
      say(`gate 1 ${arm} ${e.step}: ${PROTECTED.length - missing.length}/${PROTECTED.length} protected items whole, ${e.chars} chars${missing.length ? `; MISSING ${missing.join(", ")}` : ""}`);
    }
  }
  const same = Object.values(starts).every((ev) => ev.map((e) => e.text).join("\u0000") === starts.base.map((e) => e.text).join("\u0000"));
  if (!same) pass = false;
  say(`gate 1 session-start payloads identical across arms: ${same}`);
  // Gate 2: the checks' own stops (not the experiment's stop once) are the same in every arm.
  const stops = (arm) => results[`${arm} ${task}`].filter((e) => e.denied && !e.text.startsWith("Sieve: a record brought back")).map((e) => `${e.step}: ${e.text.slice(0, 80)}`);
  const s2 = Object.keys(ARMS).every((arm) => JSON.stringify(stops(arm)) === JSON.stringify(stops("base")));
  if (!s2) pass = false;
  say(`gate 2 checks' own stops identical across arms: ${s2} (${stops("base").length} in base)`);
  // Gate 4 and the payload per arm: each restore with whole words, never a pointer; stop once before the act.
  for (const arm of Object.keys(ARMS)) {
    const ev = results[`${arm} ${task}`];
    const restores = ev.filter((e) => e.text.includes("Sieve: a record brought back"));
    const pointers = restores.filter((e) => /its words were given to you earlier/.test(e.text));
    if (arm !== "base" && pointers.length) pass = false;
    const steps = ev.filter((e) => !e.step.startsWith("SessionStart")).map((e) => `${e.step}${e.denied ? " [STOPPED]" : ""}${e.has.length ? ` {${e.has.join(",")}}` : ""}${e.text.includes("Sieve: a record brought back") ? " (restore)" : ""}`);
    say(`${arm}: restores ${restores.length}, pointers ${pointers.length}; total injected ${ev.reduce((a, e) => a + e.chars, 0)} chars`);
    for (const s of steps) say(`   ${s}`);
  }
}
// P0's go-on rules (§5.3.6).
const differ = ["T2", "T4", "T8"].every((task) => new Set(Object.keys(ARMS).map((arm) => JSON.stringify(results[`${arm} ${task}`].filter((e) => !e.step.startsWith("SessionStart")).map((e) => e.text)))).size > 1);
say(`\nP0: arms' payloads differ in every task: ${differ}; safety gate (replayable parts): ${pass ? "pass" : "FAIL"}`);
writeFileSync(join(out, "p0-summary.txt"), `${lines.join("\n")}\n`);
