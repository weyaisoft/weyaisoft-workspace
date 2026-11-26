// Scores the read-back-in-the-same-reply check (#553) live on tools/upfront-cases.json, through parts/upfront.js as the
// Stop hook runs it (the judge, judge-upfront.md, through the local cliproxy).
// Usage: node score-upfront-cases.mjs <core dist> <project> <cases.json> <runs> model:effort ...
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, casesFile, runsArg, ...candidates] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const upfront = await import(pathToFileURL(join(dist, "parts", "upfront.js")).href);
const env = { SIEVE_HOME: join(tmpdir(), "no-sieve-user-layer") };
const { cases } = JSON.parse(readFileSync(casesFile, "utf8"));
const runs = Number(runsArg) || 1;

for (const cand of candidates) {
  const [model, effort] = cand.split(":");
  const config = loadConfig(project, env);
  config.systems.roles.judge = { ...config.systems.roles.judge, model, effort: effort || null, fallbacks: [], timeout_seconds: 30, when_all_fail: "patterns" };
  const score = { tuned: [0, 0], held: [0, 0] };
  const lines = [];
  for (const c of cases) {
    let ok = 0;
    for (let run = 0; run < runs; run++) {
      const folder = mkdtempSync(join(tmpdir(), "sieve-upfront-score-"));
      try {
        const out = await upfront.onStop(config, folder, c.reply, { deadlineMs: 30000, home: homedir() }, []);
        if (!!out === c.needs) ok++;
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
    const k = c.held_out ? "held" : "tuned";
    score[k][0] += ok;
    score[k][1] += runs;
    lines.push(`${ok}/${runs}  ${c.needs ? "needs" : "none "}  ${c.held_out ? "[held out] " : ""}${c.name}`);
  }
  console.log(lines.join("\n"));
  console.log(`${cand}: tuned ${score.tuned[0]}/${score.tuned[1]}, held out ${score.held[0]}/${score.held[1]}`);
}
