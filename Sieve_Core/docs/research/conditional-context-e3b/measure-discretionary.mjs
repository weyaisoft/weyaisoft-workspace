// E3b, alternative 3's first question (#564 §5.3.3 and §5.3.6 P0; owner's confirm of 2026-11-26 19:51, c-6328c05c):
// how much of what Sieve injects is discretionary, by the design's rule: in no standing section, read by no check, and
// linked to no open commitment or current decision. Read only. Each injection (a hook's additional context) is taken by
// the part that wrote it, from its first line:
// - a before-edit note from SemAtlas: each listed link is discretionary when the item it names is done ("(done: ...)")
//   or no item governs the code; a link to an item still open is read by checks (the hold, the reason judge), so kept;
// - a search-by-meaning guess or a skill suggestion: discretionary (guesses and offers, read by no check);
// - everything else (the brief and its parts, compaction repair, "new since" and "no longer live", read-back steps,
//   restores, stop and block reasons): kept: standing sections, status changes Sieve must deliver, or instructions.
// Usage: node measure-discretionary.mjs <transcript.jsonl> <since ISO time> [p0-payloads.json]
import { readFileSync } from "node:fs";

const [transcript, since, payloads] = process.argv.slice(2);
const SEMATLAS = /^Sieve \(SemAtlas\)/;
const GUESS = /^Sieve \((?:meaning|skills?)\b|^Sieve suggests|^A skill that may fit/;

function classify(text) {
  const out = { total: text.length, discretionary: 0, semAtlasKept: 0, kind: "kept" };
  const first = text.split("\n")[0];
  if (GUESS.test(first)) return { ...out, discretionary: text.length, kind: "guess" };
  if (!SEMATLAS.test(first)) return out;
  out.kind = "sematlas";
  // A note's links are its "- ..." lines (each may wrap); its first line and footer are framing that goes with them.
  const lines = text.split("\n");
  let kept = 0;
  let free = 0;
  for (const line of lines) {
    if (!line.startsWith("- ")) continue;
    if (/\(done: |no recorded item governs it/.test(line)) free += line.length + 1;
    else kept += line.length + 1;
  }
  const framing = text.length - kept - free;
  // The framing is discretionary only when every link in the note is.
  out.discretionary = free + (kept === 0 ? framing : 0);
  out.semAtlasKept = kept + (kept === 0 ? 0 : framing);
  return out;
}

function tally(injections) {
  const t = { injections: 0, total: 0, discretionary: 0, byKind: {} };
  for (const text of injections) {
    if (!text) continue;
    const c = classify(text);
    t.injections++;
    t.total += c.total;
    t.discretionary += c.discretionary;
    const k = (t.byKind[c.kind] ??= { injections: 0, chars: 0, discretionary: 0 });
    k.injections++;
    k.chars += c.total;
    k.discretionary += c.discretionary;
  }
  return t;
}

const real = [];
for (const raw of readFileSync(transcript, "utf8").split("\n")) {
  if (!raw) continue;
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    continue;
  }
  const a = m.attachment;
  if (!a || a.type !== "hook_additional_context" || (m.timestamp ?? "") < since) continue;
  real.push(Array.isArray(a.content) ? a.content.join("\n") : String(a.content ?? ""));
}
const show = (name, t) => {
  console.log(`${name}: ${t.injections} injections, ${t.total} characters; discretionary ${t.discretionary} (${((100 * t.discretionary) / Math.max(t.total, 1)).toFixed(1)}%)`);
  for (const [k, v] of Object.entries(t.byKind)) console.log(`  ${k}: ${v.injections} injections, ${v.chars} characters, discretionary ${v.discretionary}`);
};
show(`This repository's real injections since ${since}`, tally(real));
if (payloads) {
  const p = JSON.parse(readFileSync(payloads, "utf8"));
  const base = Object.entries(p).filter(([k]) => k.startsWith("base ")).flatMap(([, ev]) => ev.filter((e) => !e.denied).map((e) => e.text));
  show("The fixture's replayed injections (P0, base arm, T2 T4 T8)", tally(base));
}
