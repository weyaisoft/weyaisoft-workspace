// Scores judge candidates on the labelled read-back cases plus extra real ones, against the patterns.
// Usage: node score-judge.mjs <core dist> <project> <cases.json> model:effort ...
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, casesFile, ...candidates] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const rb = await import(pathToFileURL(join(dist, "parts", "readback.js")).href);
const { judge } = await import(pathToFileURL(join(dist, "judge.js")).href);
const env = { SIEVE_HOME: join(tmpdir(), "no-sieve-user-layer") };
const cases = JSON.parse(readFileSync(casesFile, "utf8"));

const two = "Read-back:\n1. Build the model judge: waiting for your yes.\n2. Core rules apply by default: waiting for your yes.\n\nReply **yes** to confirm both.";
const three = "Read-back:\n1. Model judge on your subscriptions.\n2. Core rules apply by default.\n3. systems.json, set up by sieve setup.\n\nReply **yes** to confirm all three.";
const status = "Building systems.json and sieve setup now. I printed the cliproxy client key for this PC by mistake, in a command's output. It went into this session's tool output only. Carrying on.";
const list = [];
for (const [r, p] of cases.fires) list.push({ reply: cases.replies[r], prompt: p, want: "fires" });
for (const [r, p] of cases.quiet) list.push({ reply: cases.replies[r], prompt: p, want: "quiet" });
const extra = [
  [two, "1 yes 2 yes", "confirms"],
  [three, "yes to all", "confirms"],
  [three, "yes", "confirms"],
  [three, "no silent fallback of any model it must be announced and model selection and effort discussed at repo startup", "fires"],
  [status, "where i dont see it i think t3 code doesnt broadcast it", "quiet"],
  [status, "doesnt openai have a fast decision/judgement model?", "quiet"],
  [status, "doesnt this already handle the CRLF case", "quiet"],
  [three, "yes but leave out number 2 for now", "fires"],
  [status, "thanks", "quiet"],
];
for (const [reply, prompt, want] of extra) list.push({ reply, prompt, want, extra: true });

const outcome = (config, reply, prompt, decision) => {
  const folder = mkdtempSync(join(tmpdir(), "sieve-score-"));
  try {
    const out = rb.onPrompt(config, folder, reply, prompt, "now", decision);
    return out.includes("confirmed your read-back") ? "confirms" : out.includes("Read-back:") ? "fires" : "quiet";
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const base = loadConfig(project, env);
const patternsWrong = list.filter((c) => outcome(base, c.reply, c.prompt) !== c.want);
console.log(`patterns: ${list.length - patternsWrong.length}/${list.length} right`);
for (const c of patternsWrong) console.log(`   ✗ want ${c.want}: ${JSON.stringify(c.prompt).slice(0, 90)}`);

for (const cand of candidates) {
  const [model, effort] = cand.split(":");
  const config = loadConfig(project, env);
  config.systems.roles.judge = { ...config.systems.roles.judge, model, effort: effort || null, fallbacks: [], timeout_seconds: 30, when_all_fail: "patterns" };
  const wrong = [];
  const times = [];
  let failed = 0;
  for (const c of list) {
    const pending = c.reply.startsWith("Read-back:");
    const j = await judge(config, c.reply, c.prompt, pending, { deadlineMs: 30000, home: homedir() });
    if (j.result.attempts[0]) times.push(j.result.attempts[0].ms);
    if (!j.decision) failed++;
    const got = outcome(config, c.reply, c.prompt, j.decision ?? undefined);
    if (got !== c.want) wrong.push({ ...c, got, said: j.result.text ?? j.result.announcements.join(" ") });
  }
  times.sort((a, b) => a - b);
  const p = (q) => times[Math.min(times.length - 1, Math.floor(q * times.length))];
  console.log(`${cand}: ${list.length - wrong.length}/${list.length} right, ${failed} unusable, median ${p(0.5)}ms, p90 ${p(0.9)}ms`);
  for (const w of wrong) console.log(`   ✗ want ${w.want}, got ${w.got} (${String(w.said).slice(0, 40)}): ${JSON.stringify(w.prompt).slice(0, 90)}`);
}
