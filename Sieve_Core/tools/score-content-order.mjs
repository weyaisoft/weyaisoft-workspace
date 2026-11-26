// Scores whether the owner's clear order accepts written work's content (#554, judge-content-order.md) live on
// tools/content-order-cases.json, with the input content.ts builds.
// Usage: node score-content-order.mjs <core dist> <project> <cases.json> <runs> model:effort ...
import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, casesFile, runsArg, ...candidates] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const { callRole } = await import(pathToFileURL(join(dist, "models.js")).href);
const env = { SIEVE_HOME: join(tmpdir(), "no-sieve-user-layer") };
const { work, cases } = JSON.parse(readFileSync(casesFile, "utf8"));
const runs = Number(runsArg) || 1;

for (const cand of candidates) {
  const [model, effort] = cand.split(":");
  const config = loadConfig(project, env);
  config.systems.roles.judge = { ...config.systems.roles.judge, model, effort: effort || null, fallbacks: [], timeout_seconds: 30, when_all_fail: "patterns" };
  const score = { tuned: [0, 0], held: [0, 0] };
  for (const c of cases) {
    const user = `The work: ${work}.\n\nThe owner's order: "${c.order}", answering the agent's "${c.reply}"`;
    let ok = 0;
    const said = [];
    for (let run = 0; run < runs; run++) {
      const r = await callRole(config, "judge", { deadlineMs: 30000, home: homedir(), system: config.instructions("judge-content-order"), user, accept: (t) => /^\s*(?:ACCEPTS|OTHER)\b/i.test(t) });
      const got = !!r.text && /^\s*ACCEPTS\b/i.test(r.text);
      if (got === c.accepts) ok++;
      else said.push(r.text ?? "(none)");
    }
    const k = c.held_out ? "held" : "tuned";
    score[k][0] += ok;
    score[k][1] += runs;
    console.log(`${ok}/${runs}  ${c.held_out ? "[held out] " : ""}${c.name}${said.length ? `  <- ${said.join(" | ")}` : ""}`);
  }
  console.log(`${cand}: tuned ${score.tuned[0]}/${score.tuned[1]}, held out ${score.held[0]}/${score.held[1]}`);
}
