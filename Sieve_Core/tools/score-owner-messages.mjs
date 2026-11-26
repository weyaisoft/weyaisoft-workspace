// Scores the read-back judge on the owner's real messages (test/owner-messages.json, #559): for each, the judge's
// reading, then what Sieve does with it (readback.onPrompt in a fresh session), against what should happen under the
// owner's rule. Two kinds of error, counted apart:
// - an extra round: Sieve asks for a read-back (and holds changes) where the label says act, answer or let be;
// - a missed read-back: Sieve asks for none where the label says read back.
// A confirm that Sieve takes as a clear order (or the other way round) costs nothing: both act at once.
// Usage: node score-owner-messages.mjs <core dist> <project> <owner-messages.json> <runs> model:effort ...
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, file, runsArg, ...candidates] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const rb = await import(pathToFileURL(join(dist, "parts", "readback.js")).href);
const { judge } = await import(pathToFileURL(join(dist, "judge.js")).href);
const env = { SIEVE_HOME: join(tmpdir(), "no-sieve-user-layer") };
const { cases } = JSON.parse(readFileSync(file, "utf8"));
const runs = Number(runsArg) || 1;

const outcome = (config, c, decision) => {
  const root = mkdtempSync(join(tmpdir(), "sieve-owner-"));
  try {
    const out = rb.onPrompt(config, join(root, "session"), c.reply, c.owner, "now", decision);
    return out.includes("confirmed your read-back") || out.includes("clear order") || out.includes("go-ahead on work") ? "acts" : out.includes("Read-back:") ? "asks" : "lets be";
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

for (const cand of candidates) {
  const [model, effort] = cand.split(":");
  const config = loadConfig(project, env);
  config.systems.roles.judge = { ...config.systems.roles.judge, model, effort: effort || null, fallbacks: [], timeout_seconds: 30, when_all_fail: "patterns" };
  const extra = [];
  const missed = [];
  let total = 0;
  for (let run = 0; run < runs; run++) {
    for (const c of cases) {
      const pending = /^Read-back\b/.test(c.reply);
      const r = await judge(config, c.reply, c.owner, pending, { deadlineMs: 30000, home: homedir() });
      const got = outcome(config, c, r.decision ?? undefined);
      total++;
      const said = r.decision ?? `no decision (${r.result.announcements.join(" ").slice(0, 40)})`;
      if (c.label === "readback" && got !== "asks") missed.push({ ...c, got, said });
      else if (c.label !== "readback" && got === "asks") extra.push({ ...c, got, said });
    }
  }
  console.log(`${cand}: ${total} judged over ${runs} run(s): ${extra.length} extra rounds, ${missed.length} missed read-backs (${total - extra.length - missed.length} right)`);
  // Per session (the id's first part): one session's messages can tune the judge while another's stay held out.
  for (const s of [...new Set(cases.map((c) => c.id.split("-")[0]))]) {
    const n = cases.filter((c) => c.id.startsWith(`${s}-`)).length * runs;
    const e = extra.filter((w) => w.id.startsWith(`${s}-`)).length;
    const m = missed.filter((w) => w.id.startsWith(`${s}-`)).length;
    console.log(`   session ${s}: ${n} judged, ${e} extra rounds, ${m} missed`);
  }
  for (const w of extra) console.log(`   extra  [${w.label} -> ${w.said}] ${w.id}: ${JSON.stringify(w.owner).slice(0, 100)}`);
  for (const w of missed) console.log(`   missed [${w.label} -> ${w.said}] ${w.id}: ${JSON.stringify(w.owner).slice(0, 100)}`);
}
