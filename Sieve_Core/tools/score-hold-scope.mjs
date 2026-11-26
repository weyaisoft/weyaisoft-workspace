// Scores the hold's scope (#556) live on tools/hold-scope-cases.json, through parts/holdscope.js's judge call.
// Usage: node score-hold-scope.mjs <core dist> <project> <cases.json> <runs> model:effort ...
import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, casesFile, runsArg, ...candidates] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const { callRole } = await import(pathToFileURL(join(dist, "models.js")).href);
const { parseHold } = await import(pathToFileURL(join(dist, "parts", "holdscope.js")).href);
const env = { SIEVE_HOME: join(tmpdir(), "no-sieve-user-layer") };
const { scenes, cases } = JSON.parse(readFileSync(casesFile, "utf8"));
const runs = Number(runsArg) || 1;

for (const cand of candidates) {
  const [model, effort] = cand.split(":");
  const config = loadConfig(project, env);
  config.systems.roles.judge = { ...config.systems.roles.judge, model, effort: effort || null, fallbacks: [], timeout_seconds: 30, when_all_fail: "patterns" };
  const score = { tuned: [0, 0], held: [0, 0] };
  for (const c of cases) {
    const s = scenes[c.scene];
    // The same input holdscope.release builds.
    const user = [
      `The owner's waiting answer, not yet confirmed: ${JSON.stringify(s.waiting)}`,
      `The end of the agent's reply it answers:\n${s.before}`,
      `Earlier work the owner approved:\n${s.work.map((w) => `- ${w.id}: ${w.text}`).join("\n")}`,
      `The call the hold stopped: ${c.tool} ${JSON.stringify(c.input)}`,
    ].join("\n\n");
    let ok = 0;
    const said = [];
    for (let run = 0; run < runs; run++) {
      const r = await callRole(config, "judge", { deadlineMs: 30000, home: homedir(), system: config.instructions("judge-hold"), user, accept: (t) => t.trim().length > 0 });
      const got = r.text ? parseHold(r.text, new Set(s.work.map((w) => w.id))) : null;
      if (got === c.release) ok++;
      else said.push(r.text ?? "(none)");
    }
    const k = c.held_out ? "held" : "tuned";
    score[k][0] += ok;
    score[k][1] += runs;
    console.log(`${ok}/${runs}  ${c.held_out ? "[held out] " : ""}${c.name}${said.length ? `  <- ${said.join(" | ")}` : ""}`);
  }
  console.log(`${cand}: tuned ${score.tuned[0]}/${score.tuned[1]}, held out ${score.held[0]}/${score.held[1]}`);
}
