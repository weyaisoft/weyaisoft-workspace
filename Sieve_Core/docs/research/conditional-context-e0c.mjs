// E0c (#564, item 5, r-3fb1ab9b): would a fixed de-duplication rule remove the measured repeats without losing
// anything? Replays a session's real hook injections (from its transcript, read only) with the rule "a line already
// injected in this compaction segment is not injected again; a compaction starts a new segment", and checks that every
// record id (g-, q-, d-, c-, k-, p-, r-) each original segment delivered is still delivered in that segment.
// Research only: reads the transcript, writes nothing. Usage: node conditional-context-e0c.mjs <transcript.jsonl>
import { readFileSync } from "node:fs";

const [transcript] = process.argv.slice(2);
const ID = /\b[gqdckpr]-[0-9a-f]{8}\b/g;
const textOf = (a) => {
  if (a.type === "hook_additional_context") return Array.isArray(a.content) ? a.content.join("\n") : String(a.content ?? "");
  if (a.type === "hook_blocking_error") return String(a.blockingError?.blockingError ?? a.blockingError ?? a.content ?? "");
  return "";
};

let segment = 0;
const segs = [{ before: 0, after: 0, idsBefore: new Set(), idsAfter: new Set() }];
let seen = new Set();
const byEvent = {};
for (const raw of readFileSync(transcript, "utf8").split("\n")) {
  if (!raw) continue;
  let m;
  try { m = JSON.parse(raw); } catch { continue; }
  if (m.type === "system" && m.subtype === "compact_boundary") {
    segment++;
    segs.push({ before: 0, after: 0, idsBefore: new Set(), idsAfter: new Set() });
    seen = new Set();
    continue;
  }
  const a = m.attachment;
  if (!a) continue;
  const t = textOf(a);
  if (!t) continue;
  const s = segs[segment];
  const ev = a.hookEvent ?? "?";
  byEvent[ev] ??= { before: 0, after: 0 };
  const kept = [];
  for (const line of t.split(/\r?\n/)) {
    const key = line.trim();
    for (const id of line.match(ID) ?? []) s.idsBefore.add(id);
    // Short lines (headings, blanks) are always kept: they carry no record and cost little.
    if (key.length >= 20 && seen.has(key)) continue;
    seen.add(key);
    kept.push(line);
    for (const id of line.match(ID) ?? []) s.idsAfter.add(id);
  }
  const after = kept.join("\n").length;
  s.before += t.length;
  s.after += after;
  byEvent[ev].before += t.length;
  byEvent[ev].after += after;
}

const before = segs.reduce((n, s) => n + s.before, 0);
const after = segs.reduce((n, s) => n + s.after, 0);
let lost = 0;
for (const s of segs) for (const id of s.idsBefore) if (!s.idsAfter.has(id)) lost++;
console.log(`segments: ${segs.length}; injected ${before} chars -> ${after} with the rule (${((100 * (before - after)) / Math.max(before, 1)).toFixed(1)}% less)`);
for (const [ev, v] of Object.entries(byEvent)) console.log(`  ${ev}: ${v.before} -> ${v.after}`);
console.log(`record ids delivered in a segment before the rule but not after: ${lost}`);
