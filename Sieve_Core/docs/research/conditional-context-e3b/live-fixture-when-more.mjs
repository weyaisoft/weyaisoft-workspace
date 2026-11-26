// E3b pilot (c-6328c05c): the conditions on the fixture's facts and open problems come from the live reader under
// settings subscriptions.experiment.facts_problems, not from the agent's hand, as run 2's did for decisions and
// commitments (live-fixture-when.mjs). Each standing fact and open problem is said in a transcript; one real reading
// pass (the repo's model roles, through the local cliproxy) files them; the "when" it gives each is printed beside the
// fixture id (matched by words). Writes { fixtureId: when } for those with one.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const [dist, mainProject, buckets, outFile] = process.argv.slice(2);
const imp = (p) => import(pathToFileURL(join(dist, p)).href);
const { loadConfig } = await imp("config.js");
const { readingPass, loadBucket } = await imp("reading.js");
// A throwaway project whose layer switches the experiment's facts_problems on, with the main project's model roles.
const dir = mkdtempSync(join(tmpdir(), "fixture-when-more-"));
const project = join(dir, "proj");
mkdirSync(join(project, ".sieve", "config"), { recursive: true });
copyFileSync(join(mainProject, ".sieve", "config", "systems.json"), join(project, ".sieve", "config", "systems.json"));
writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ subscriptions: { experiment: { facts_problems: true } } }));
const config = loadConfig(project, process.env);
const records = [];
for (const [bucket, live] of [["knowledge_facts", (s) => s === "established" || s === "assumption"], ["problems_corrections", (s) => s === "open"]]) {
  for (const i of JSON.parse(readFileSync(join(buckets, `${bucket}.json`), "utf8")).items) if (live(i.status)) records.push({ ...i, bucket });
}
const root = join(dir, "state");
const folder = join(root, "S");
mkdirSync(folder, { recursive: true });
let t = Date.parse("2026-11-26T12:00:00Z");
const lines = [];
records.forEach((r, n) => {
  const stamp = (k) => ({ uuid: `${k}${n}`, timestamp: new Date((t += 1000)).toISOString() });
  const said = r.bucket === "knowledge_facts" ? `For the record, a fact about this project: ${r.text}` : `Something went wrong before, still open: ${r.text}`;
  lines.push(JSON.stringify({ type: "user", ...stamp("o"), message: { role: "user", content: said } }));
  lines.push(JSON.stringify({ type: "assistant", ...stamp("a"), message: { role: "assistant", content: [{ type: "text", text: "Understood." }] } }));
});
const transcript = join(dir, "t.jsonl");
writeFileSync(transcript, `${lines.join("\n")}\n`);
const res = await readingPass(config, root, folder, "S", transcript, new Date().toISOString(), { deadlineMs: 900_000, home: process.env.USERPROFILE || homedir() });
console.log(`reading pass outcome: ${res.call?.outcome ?? JSON.stringify(res).slice(0, 120)}`);
const filed = [...loadBucket(root, "knowledge_facts"), ...loadBucket(root, "problems_corrections")];
const words = (s) => new Set(s.toLowerCase().match(/[a-z0-9./#_-]{3,}/g) ?? []);
const out = {};
for (const r of records) {
  const w = words(r.text);
  let best = null;
  let score = 0;
  for (const f of filed) {
    const fw = words(f.text);
    const s = [...w].filter((x) => fw.has(x)).length / Math.max(w.size, 1);
    if (s > score) { score = s; best = f; }
  }
  const when = best && score >= 0.5 ? best.when ?? null : null;
  if (when) out[r.id] = when;
  console.log(`${r.id}\t${JSON.stringify(when)}\t(match ${score.toFixed(2)})\t${r.text.slice(0, 90)}`);
}
writeFileSync(outFile, JSON.stringify(out, null, 1));
