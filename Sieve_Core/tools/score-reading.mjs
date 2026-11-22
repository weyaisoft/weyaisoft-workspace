// Scores the reading pass, live through the cliproxy's batch role, on whether it files an outstanding commitment of the
// agent's for each case (tools/reading-commitment-cases.json).
// Usage: node tools/score-reading.mjs <core dist> <project> <cases.json> [runs]
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [dist, project, casesFile, runsArg] = process.argv.slice(2);
const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
const { readingPrompt } = await import(pathToFileURL(join(dist, "reading.js")).href);
const { callRole } = await import(pathToFileURL(join(dist, "models.js")).href);
const { cases } = JSON.parse(readFileSync(casesFile, "utf8"));
const runs = Number(runsArg ?? 5);
const config = loadConfig(project);
const home = process.env.HOME || process.env.USERPROFILE || homedir();

const tally = { tuned: [0, 0], held_out: [0, 0] };
const wrong = [];
for (const c of cases) {
  let ok = 0;
  for (let r = 0; r < runs; r++) {
    const root = mkdtempSync(join(tmpdir(), "score-reading-"));
    let o = 0;
    let a = 0;
    const segments = c.segs.map(([role, text]) => ({ key: role === "owner" ? `O${++o}` : `A${++a}`, role, text }));
    const prompt = readingPrompt(config, root, segments);
    rmSync(root, { recursive: true, force: true });
    const call = await callRole(config, "batch", { ...prompt, deadlineMs: 600000, home });
    let filed = null;
    let found = [];
    try {
      const body = JSON.parse((call.text ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, ""));
      found = (body.items ?? []).filter((i) => i.bucket === "commitments_tasks" && (i.who ?? "agent") === "agent" && i.status === "outstanding");
      filed = found.length > 0;
    } catch {
      filed = null;
    }
    const t = tally[c.held_out ? "held_out" : "tuned"];
    t[1]++;
    if (filed === c.file) {
      ok++;
      t[0]++;
    } else wrong.push(`${c.name}: ${filed === null ? "no usable answer" : JSON.stringify(found.map((i) => i.text))}`);
  }
  console.log(`${ok}/${runs}  ${c.file ? "must file" : "must not "}  ${c.held_out ? "[held out] " : ""}${c.name}`);
}
console.log(`\ntuned ${tally.tuned[0]}/${tally.tuned[1]}, held out ${tally.held_out[0]}/${tally.held_out[1]}`);
for (const w of wrong) console.log(`WRONG ${w}`);
