// E0b (#564, item 5, r-3fb1ab9b): can the whole brief be delivered in parts of at most 10,000 characters each, with
// nothing compressed, every live item whole in exactly one part, and each part standing alone (E0a: several hook
// entries all arrive, in no fixed order)? Runs on a COPY of a project's buckets, then on a fixture three times larger.
// Research only: it reads Sieve's built brief code and writes nothing outside a temp folder.
// Usage: node conditional-context-e0b.mjs <Sieve_Core folder (built)> [limit, default 10000]
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [project, limitArg] = process.argv.slice(2);
const LIMIT = Number(limitArg) || 10000;
const dist = join(project, "packages", "core", "dist");
const { fullBrief, live } = await import(pathToFileURL(join(dist, "brief.js")).href);

/** Split the brief into blocks: a heading line, or one item (its "- " line and any continuation lines). */
function blocks(text) {
  const out = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("- ") || !out.length || /^\S.*:$/.test(line) || /^\S/.test(line) && !out.at(-1).item) out.push({ text: line, item: line.startsWith("- ") });
    else out.at(-1).text += `\n${line}`;
  }
  return out;
}

/** Pack blocks into parts of at most LIMIT characters; each part repeats its section heading and says it stands alone. */
function pack(text) {
  const parts = [];
  let cur = null, heading = "", tooLong = 0;
  const header = (k) => `Sieve's brief, part ${k} (each part stands alone; parts may arrive in any order):\n`;
  const open = () => { cur = { text: header(parts.length + 1) + (heading ? `${heading}\n` : ""), items: 0 }; parts.push(cur); };
  for (const b of blocks(text)) {
    if (!b.item) { heading = b.text; if (cur && cur.text.length + b.text.length + 1 <= LIMIT) cur.text += `${b.text}\n`; else open(); continue; }
    if (!cur || cur.text.length + b.text.length + 1 > LIMIT) open();
    if (cur.text.length + b.text.length + 1 > LIMIT) tooLong++;
    cur.text += `${b.text}\n`;
    cur.items++;
  }
  return { parts, tooLong };
}

function measure(root, label) {
  const { text } = fullBrief(root);
  const l = live(root);
  const items = l.sections.flatMap((s) => s.items);
  const { parts, tooLong } = pack(text);
  // Every live item whole in exactly one part: found by its id where the brief shows ids, else by its text.
  let missing = 0, split = 0, twice = 0;
  for (const it of items) {
    // Goals show no id; their whole text is the key (a prefix would match the fixture's copies of the same goal).
    const key = text.includes(`[${it.id}]`) ? `[${it.id}]` : `- ${it.text}`;
    const n = parts.filter((p) => p.text.includes(key)).length;
    if (n === 0) (text.includes(key) ? split++ : missing++);
    if (n > 1) twice++;
  }
  const over = parts.filter((p) => p.text.length > LIMIT).length;
  console.log(`${label}: brief ${text.length} chars, ${items.length} live items -> ${parts.length} parts (largest ${Math.max(...parts.map((p) => p.text.length))} chars); over the limit: ${over}; items longer than a part: ${tooLong}; items missing: ${missing}, split: ${split}, in two parts: ${twice}`);
  return { chars: text.length, items: items.length, parts: parts.length, over, missing, split, twice };
}

/** A copy of the buckets, each item repeated `times` with new ids, as a larger fixture. */
function copyBuckets(from, times) {
  const root = mkdtempSync(join(tmpdir(), "sieve-e0b-"));
  cpSync(join(from, "buckets"), join(root, "buckets"), { recursive: true });
  if (times > 1) {
    for (const f of readdirSync(join(root, "buckets")).filter((x) => x.endsWith(".json") && !/rules|skills/.test(x))) {
      const file = join(root, "buckets", f);
      const j = JSON.parse(readFileSync(file, "utf8"));
      if (!Array.isArray(j.items)) continue;
      const base = j.items.filter((i) => i.id !== "s-current");
      for (let t = 2; t <= times; t++) j.items.push(...base.map((i) => ({ ...i, id: `${i.id}x${t}`, text: `(copy ${t}) ${i.text}` })));
      writeFileSync(file, JSON.stringify(j));
    }
  }
  return root;
}

const state = join(project, ".sieve", "state");
for (const [times, label] of [[1, "real records (copy)"], [3, "fixture, three times larger"]]) {
  const root = copyBuckets(state, times);
  try { measure(root, label); } finally { rmSync(root, { recursive: true, force: true }); }
}
