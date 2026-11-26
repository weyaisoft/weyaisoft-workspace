// Scores the judge live on the judge-only cases in test/readback-cases.json (its "judge" section): quiet, fires,
// confirms, not_confirms, aside, not_aside, and with a read-back confirmed earlier, go_ahead_confirms and
// go_ahead_not_confirms. The patterns aren't held to these.
// Usage: node score-judge-cases.mjs <core dist> <project> <cases.json> <runs> model:effort ...
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, casesFile, runsArg, ...candidates] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const rb = await import(pathToFileURL(join(dist, "parts", "readback.js")).href);
const { judge } = await import(pathToFileURL(join(dist, "judge.js")).href);
const env = { SIEVE_HOME: join(tmpdir(), "no-sieve-user-layer") };
const cases = JSON.parse(readFileSync(casesFile, "utf8"));
const j = cases.judge;
const runs = Number(runsArg) || 1;

const list = [];
const add = (pairs, want, confirmed = false) => { for (const [r, p] of pairs ?? []) list.push({ reply: cases.replies[r], prompt: p, want, confirmed, name: r }); };
add(j.quiet, "quiet");
add(j.fires, "fires");
add(j.confirms, "confirms");
add(j.not_confirms, "not confirms");
add(j.aside, "quiet");
add(j.not_aside, "not quiet");
add(j.go_ahead_confirms, "confirms", true);
add(j.go_ahead_not_confirms, "not confirms", true);
add(j.orders, "acts");
add(j.not_orders, "not acts");

const outcome = (config, c, decision) => {
  // The session folder sits in its own temp root: an order is filed in the root's buckets folder.
  const root = mkdtempSync(join(tmpdir(), "sieve-score-"));
  const folder = join(root, "session");
  try {
    const out = rb.onPrompt(config, folder, c.reply, c.prompt, "now", decision);
    return out.includes("confirmed your read-back") ? "confirms" : out.includes("clear order") ? "acts" : out.includes("Read-back:") ? "fires" : "quiet";
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};
const right = (want, got) => (want.startsWith("not ") ? got !== want.slice(4) : got === want);

for (const cand of candidates) {
  const [model, effort] = cand.split(":");
  const config = loadConfig(project, env);
  config.systems.roles.judge = { ...config.systems.roles.judge, model, effort: effort || null, fallbacks: [], timeout_seconds: 30, when_all_fail: "patterns" };
  const wrong = [];
  let total = 0;
  for (let run = 0; run < runs; run++) {
    for (const c of list) {
      if (c.confirmed) continue; // needs a session with a confirmed read-back: scored by readback.test.ts's scripted cases
      const pending = c.reply.startsWith("Read-back:");
      const r = await judge(config, c.reply, c.prompt, pending, { deadlineMs: 30000, home: homedir() });
      const got = outcome(config, c, r.decision ?? undefined);
      total++;
      if (!right(c.want, got)) wrong.push({ ...c, got, said: r.result.text ?? r.result.announcements.join(" ") });
    }
  }
  console.log(`${cand}: ${total - wrong.length}/${total} right over ${runs} run(s)`);
  for (const w of wrong) console.log(`   ✗ want ${w.want}, got ${w.got} (${String(w.said).slice(0, 30)}): [${w.name}] ${JSON.stringify(w.prompt).slice(0, 90)}`);
}
