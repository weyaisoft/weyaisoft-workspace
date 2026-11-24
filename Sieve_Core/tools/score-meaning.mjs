// Scores search arms on tools/meaning-questions.json (rules in that file). Arms:
//   words   - BM25 over the code alone: each unit's name split into words, its path, and the words in its body.
//   meaning - the meaning extension's search (loaded from the built core), with --meaning.
// Usage: node tools/score-meaning.mjs <Sieve_Core folder> [--meaning] [--show] [--dist <another Sieve_Core folder>]
//          [--questions <file>] [--lists <out.md>] [--state <state folder>]
//   --dist scores another checkout's build (a worktree's) on this folder's code, records and descriptions.
//   --state reads the records and descriptions from another state folder (a copy of .sieve/state): search notes each
//   question in its state folder's log, so scoring on a copy leaves the checkout's own state as it was.
//   --questions scores another question set (tools/meaning-heldout.json) with the same rules.
//   --lists writes, per question, the code `sieve find` lists first (no answers), for an agent to pick from: how often
//   it picks the right unit is the other half of the measure (the meaning arm also says how often it is in that list).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const [project, ...flags] = process.argv.slice(2);
const show = flags.includes("--show");
const flag = (name) => (flags.indexOf(name) >= 0 ? flags[flags.indexOf(name) + 1] : undefined);
const dist = join(flag("--dist") ?? project, "packages", "core", "dist");
const { unitsOf, languageOf } = await import(pathToFileURL(join(dist, "atlas", "units.js")).href);
const q = JSON.parse(readFileSync(flag("--questions") ?? join(project, "tools", "meaning-questions.json"), "utf8"));

// ------------------------------------------------------------------ the words arm: BM25 over code
const STOP = new Set("a an the of to in on for and or is are be was it its this that with by from as at into when where which what who how does do did not no".split(" "));
function words(text) {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_./\\-]+/g, " ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => w.replace(/(ing|ed|es|s)$/, "").replace(/(.{3,})e$/, "$1"));
}
function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", "dist", "test", ".git"].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sources(full, out);
    else if (languageOf(full) && !/\.d\.ts$/.test(full)) out.push(full);
  }
  return out;
}
const docs = [];
for (const pkg of ["core", "cli", "app"]) {
  const src = join(project, "packages", pkg, "src");
  if (!existsSync(src)) continue;
  for (const file of sources(src)) {
    const path = relative(project, file).replace(/\\/g, "/");
    const text = readFileSync(file, "utf8");
    for (const unit of unitsOf(path, text).units) {
      docs.push({ key: `${path}::${unit.name}`, tokens: [...words(unit.name), ...words(path), ...words(unit.body.join("\n"))] });
    }
  }
}
function bm25(docs, k1 = 1.2, b = 0.75) {
  const df = new Map();
  for (const d of docs) for (const t of new Set(d.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  const avg = docs.reduce((s, d) => s + d.tokens.length, 0) / docs.length;
  const tf = docs.map((d) => {
    const m = new Map();
    for (const t of d.tokens) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  });
  return (query) => {
    const qt = [...new Set(words(query))];
    return docs
      .map((d, i) => {
        let s = 0;
        for (const t of qt) {
          const f = tf[i].get(t);
          if (!f) continue;
          const idf = Math.log(1 + (docs.length - df.get(t) + 0.5) / (df.get(t) + 0.5));
          s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.tokens.length) / avg)));
        }
        return { key: d.key, score: s };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.key);
  };
}
const wordsArm = bm25(docs);

// ------------------------------------------------------------------ grading
const same = (a, b) => {
  if (a === b) return true;
  const [pa, na] = a.split("::");
  const [pb, nb] = b.split("::");
  return pa === pb && (na.startsWith(`${nb}.`) || nb.startsWith(`${na}.`)); // a method counts as its class and back
};
function grade(name, ranked) {
  let top1 = 0;
  let wrong1 = 0;
  let top5 = 0;
  const lines = [];
  for (const x of q.questions) {
    const right = [...x.code, ...x.also_right];
    const list = ranked(x.question);
    const ok = (key) => right.some((r) => same(key, r));
    const first = list[0];
    if (first && ok(first)) top1++;
    else if (first) wrong1++;
    if (list.slice(0, 5).some(ok)) top5++;
    lines.push(`${x.id} ${first && ok(first) ? "RIGHT" : first ? "wrong" : "none "} ${list.slice(0, 5).some(ok) ? "top5" : "    "}  ${(first ?? "-").padEnd(70)} | ${x.question.slice(0, 60)}`);
  }
  console.log(`${name}: top 1 right ${top1}/${q.questions.length}, top 1 wrong ${wrong1}, top 5 hit ${top5}/${q.questions.length}`);
  if (show) for (const l of lines) console.log(`   ${l}`);
  return { top1, wrong1, top5 };
}

const results = { words: grade("words", wordsArm) };
if (flags.includes("--meaning")) {
  const mod = await import(pathToFileURL(join(dist, "extensions", "meaning", "index.js")).href);
  const { loadConfig } = await import(pathToFileURL(join(dist, "config.js")).href);
  const config = loadConfig(project, process.env);
  const root = flag("--state") ?? join(project, ".sieve", "state");
  // A result points at code: a unit by its "path::name (lines a-b)", an item or change by the code it links to. A
  // result pointing at no unit (a commit, an item with no recorded code) is passed over: it names no code to grade.
  const unitOf = (where) => /^(.+?::[^\s]+)(?: \(lines \d+-\d+\))?$/.exec(where ?? "")?.[1] ?? null;
  const keysOf = (r) => (r.kind === "unit" ? [unitOf(r.where)] : (r.links ?? []).map((l) => unitOf(l.where))).filter(Boolean);
  results.meaning = grade("meaning", (question) => mod.search(config, root, project, question).flatMap(keysOf));
  const pass = results.meaning.top1 > results.words.top1 && results.meaning.wrong1 <= results.words.wrong1;
  console.log(`pass rule (more right at top 1, no more wrong): ${pass ? "PASS" : "FAIL"}`);
  // The code `sieve find` lists first (meaning.candidates units): is the right unit in it?
  const { settings } = await import(pathToFileURL(join(dist, "extensions", "meaning", "words.js")).href);
  const { candidates: k, show } = settings(config);
  let inList = 0;
  let inPrinted = 0;
  const md = [];
  for (const x of q.questions) {
    const right = [...x.code, ...x.also_right];
    const results = mod.search(config, root, project, x.question);
    const code = results.filter((r) => r.kind === "unit").slice(0, k);
    const rules = results.filter((r) => r.kind === "config").slice(0, show);
    const hit = (key) => right.some((w) => same(key, w));
    if (code.some((r) => hit(unitOf(r.where)))) inList++;
    if (code.some((r) => hit(unitOf(r.where))) || rules.some((r) => (r.links ?? []).some((l) => hit(unitOf(l.where))))) inPrinted++;
    md.push(`## ${x.id}: ${x.question}\n`);
    code.forEach((r, n) => md.push(`${n + 1}. ${unitOf(r.where)} \`${r.head ?? ""}\`\n   ${r.text ?? "(not described yet)"}${r.names?.length ? ` Also called: ${r.names.join("; ")}.` : ""}`));
    if (rules.length) md.push(`\nConfig entries with the same words, each with the code that names it:`);
    for (const r of rules) md.push(`- ${r.id} (${r.where}): ${r.text ?? ""}\n  code that names it: ${(r.links ?? []).map((l) => unitOf(l.where)).join(", ") || "none"}`);
    md.push("");
  }
  console.log(`code listed first (${k} units): the right unit is in it for ${inList}/${q.questions.length}`);
  console.log(`printed code, with the code the first ${show} config entries name: the right unit is in it for ${inPrinted}/${q.questions.length}`);
  if (flag("--lists")) writeFileSync(flag("--lists"), md.join("\n"));
}
