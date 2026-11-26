// Scores no_false_attribution's judge (judge-attribution.md) live on tools/attribution-cases.json, with the input
// attributed.ts builds (attributionInput) and its parser (parseAttribution).
// Usage: node score-attribution.mjs <core dist> <project> <cases.json> <runs> model:effort ...
import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, casesFile, runsArg, ...candidates] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const { callRole } = await import(pathToFileURL(join(dist, "models.js")).href);
const { attributionInput, parseAttribution } = await import(pathToFileURL(join(dist, "parts", "attributed.js")).href);
const env = { SIEVE_HOME: join(tmpdir(), "no-sieve-user-layer") };
const { readbacks, owner, cases } = JSON.parse(readFileSync(casesFile, "utf8"));
const runs = Number(runsArg) || 1;
const ownerMsgs = owner.map((text, i) => ({ text, at: `2026-11-25T1${i}:00:00Z` }));

for (const cand of candidates) {
  const [model, effort] = cand.split(":");
  const config = loadConfig(project, env);
  config.systems.roles.judge = { ...config.systems.roles.judge, model, effort: effort || null, fallbacks: [], timeout_seconds: 30, when_all_fail: "patterns" };
  const score = { tuned: [0, 0], held: [0, 0] };
  for (const c of cases) {
    const user = attributionInput([c.sentence], ownerMsgs, c.readbacks.map((k) => readbacks[k]));
    let ok = 0;
    const said = [];
    for (let run = 0; run < runs; run++) {
      const r = await callRole(config, "judge", { deadlineMs: 30000, home: homedir(), system: config.instructions("judge-attribution"), user, accept: (t) => t.trim().length > 0 });
      const supported = !!r.text && parseAttribution(r.text, c.sentence).length === 0;
      if (r.text && supported === c.supported) ok++;
      else said.push((r.text ?? "(none)").replace(/\s+/g, " ").slice(0, 160));
    }
    const k = c.held_out ? "held" : "tuned";
    score[k][0] += ok;
    score[k][1] += runs;
    console.log(`${ok}/${runs}  ${c.held_out ? "[held out] " : ""}${c.name}${said.length ? `  <- ${said.join(" | ")}` : ""}`);
  }
  console.log(`${cand}: tuned ${score.tuned[0]}/${score.tuned[1]}, held out ${score.held[0]}/${score.held[1]}`);
}
