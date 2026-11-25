// Judge vs patterns on a fixed random sample of real owner messages from past transcripts, for review by hand.
// Usage: node sample-judge.mjs <core dist> <project> <transcripts root> <per side> model:effort ...
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, root, perSide, ...candidates] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const rb = await import(pathToFileURL(join(dist, "parts", "readback.js")).href);
const { judge } = await import(pathToFileURL(join(dist, "judge.js")).href);
const env = { SIEVE_HOME: join(tmpdir(), "no-sieve-user-layer") };
const base = loadConfig(project, env);

const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b?.type === "text").map((b) => b.text).join("\n") : "");
const files = [];
const walk = (d) => { for (const e of readdirSync(d)) { const p = join(d, e); const s = statSync(p);
  if (s.isDirectory()) { if (e !== "subagents") walk(p); } else if (e.endsWith(".jsonl")) files.push(p); } };
walk(root);
const pairs = [];
for (const f of files.sort()) {
  if (statSync(f).size > 100 * 1024 * 1024) continue;
  let before = "";
  for (const line of readFileSync(f, "utf8").split("\n")) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.isSidechain) continue;
    if (e.type === "assistant") { const t = text(e.message?.content); if (t.trim()) before = t; }
    else if (e.type === "user" && !e.isMeta && !e.toolUseResult) {
      const c = e.message?.content;
      if (Array.isArray(c) && c.some((b) => b?.type === "tool_result")) continue;
      const p = text(c).trim();
      if (!p || p.startsWith("<") || p.startsWith("[Request interrupted") || p.startsWith("Caveat:") || p.length > 1500 || !before) continue;
      pairs.push({ before, prompt: p });
    }
  }
}
const outcome = (config, c, decision) => {
  const folder = mkdtempSync(join(tmpdir(), "sieve-sample-"));
  try {
    const out = rb.onPrompt(config, folder, c.before, c.prompt, "now", decision);
    return out.includes("confirmed your read-back") ? "confirms" : out.includes("Read-back:") ? "fires" : "quiet";
  } finally { rmSync(folder, { recursive: true, force: true }); }
};
// Fixed shuffle (seeded), then the first N where the patterns fire and the first N where they don't.
let seed = 20261121;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const shuffled = pairs.map((p) => [rand(), p]).sort((a, b) => a[0] - b[0]).map(([, p]) => p);
for (const p of shuffled) p.patterns = outcome(base, p);
const n = Number(perSide);
const sample = [...shuffled.filter((p) => p.patterns !== "quiet").slice(0, n), ...shuffled.filter((p) => p.patterns === "quiet").slice(0, n)];
console.log(`${pairs.length} owner messages; sample ${sample.length}`);
const report = [];
for (const cand of candidates) {
  const [model, effort] = cand.split(":");
  const config = loadConfig(project, env);
  config.systems.roles.judge = { ...config.systems.roles.judge, model, effort: effort || null, fallbacks: [], timeout_seconds: 30, when_all_fail: "patterns" };
  let differ = 0, unusable = 0;
  const times = [];
  for (const [i, c] of sample.entries()) {
    const pending = /^\s*Read-back/m.test(c.before);
    const j = await judge(config, c.before, c.prompt, pending, { deadlineMs: 30000, home: homedir() });
    if (j.result.attempts[0]) times.push(j.result.attempts[0].ms);
    if (!j.decision) unusable++;
    const got = outcome(config, c, j.decision ?? undefined);
    if (got !== c.patterns) {
      differ++;
      report.push(`[${cand}] #${i} patterns ${c.patterns}, judge ${got} (${j.decision})\n  agent ended: ${JSON.stringify(c.before.slice(-300))}\n  owner: ${JSON.stringify(c.prompt.slice(0, 400))}`);
    }
  }
  times.sort((a, b) => a - b);
  console.log(`${cand}: differs from patterns on ${differ}/${sample.length}, ${unusable} unusable, median ${times[Math.floor(times.length / 2)]}ms, p90 ${times[Math.floor(times.length * 0.9)]}ms`);
}
// Owner messages are private: the disagreements go to temp, never into the repository.
const out = process.env.SIEVE_SAMPLE_OUT || join(tmpdir(), "sieve-judge-sample-diffs.txt");
writeFileSync(out, report.join("\n\n"));
console.log(`disagreements: ${out}`);
