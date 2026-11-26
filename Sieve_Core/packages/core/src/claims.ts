/**
 * The claim reader (owner, 2026-11-23, the fix plan's read-back item 1; docs/reference-faults.md group 5 "Claims judged
 * on wording, not runs"). One reader for every check of what the agent says it did: the records rules' done check
 * (parts/records.ts, done_means_checked) and the evidence extension (extensions/evidence) both ask it. Before, each had
 * its own word list, and they read descriptions, proposals, refusals, quotes and split reports as claims, and missed
 * plain ones in other words.
 *
 * It reads the agent's reply sentence by sentence and says which sentences are the agent's own, present claim that the
 * tests pass ("tests"), that the code builds ("build"), that work is done, fixed, merged or working ("done"), or that
 * the whole system works or all its faults are fixed ("whole", for the known-faults gate); a sentence may be more than
 * one. A description, a proposal, a plan, a condition, a question, a refusal or denial, a
 * quote, a report of someone else's words, a past run and a partial count are not claims.
 *
 * The model judge reads it (the `judge` role in systems.json, through the cliproxy; judge-claims.md), on by default
 * wherever a model is available (settings claims.judge; owner, 2026-11-23, item 3). The patterns in rules.json
 * (claims.*) are the last fallback: where the judge's model fails, models.ts announces the switch; where no model is
 * set up at all, every report built on the patterns' reading says so (Reading.note). Lines the patterns can tell are
 * no claim for certain (a blockquote, a read-back, a question) never go to the judge. One reading per piece of the
 * reply is kept in the session's folder (claims.json), so the end-of-turn checks that run at the same Stop share one
 * model call.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pattern, type Config } from "./config.js";
import { extensionClaimKinds } from "./extensions.js";
import { callRole, localProxy, type CallOptions, type RoleResult } from "./models.js";
import { load, save } from "./state.js";

/**
 * "whole": the whole system or project works, or all its faults are fixed, or nothing is left broken (the known-faults
 * gate, rule known_faults, owner 2026-11-23, item 4); a claim about one piece of work is "done", not "whole".
 */
export type CoreClaimKind = "tests" | "build" | "done" | "whole";
/** A core kind, or one a switched-on extension adds (its extension.json `claims`: visual-atlas.md §1, core change 3). */
export type ClaimKind = CoreClaimKind | (string & {});
export const CLAIM_KINDS: CoreClaimKind[] = ["tests", "build", "done", "whole"];

/** Every claim kind read here: the core's, then those the switched-on extensions add. */
export const claimKinds = (config: Config): ClaimKind[] => [...CLAIM_KINDS, ...Object.keys(extensionClaimKinds(config))];

/**
 * What the judge is told of the kinds the switched-on extensions add, after judge-claims.md; "" when none adds one, so
 * the judge is asked exactly as before.
 */
function addedKinds(config: Config): string {
  const added = Object.entries(extensionClaimKinds(config));
  if (!added.length) return "";
  return [
    "",
    "",
    "There are also these kinds, which the extensions switched on here add (the same rules say what is not a claim):",
    "",
    ...added.map(([kind, spec]) => `${kind}: ${spec.what}`),
  ].join("\n");
}

export interface Claim {
  /** The sentence as the agent wrote it. */
  sentence: string;
  kinds: ClaimKind[];
}

/** One sentence of a reply: as written, and as the patterns read it (quoted words and code masked). */
export interface Sentence {
  text: string;
  plain: string;
  /** Why it is never a claim, for certain: someone else's words, a read-back's line, a question. */
  skip?: "blockquote" | "readback" | "question";
  /** A "Done:" line in a reply that also says what is not done or still failing (a split report). */
  splitDone?: boolean;
}

/** Quoted words: double and curly quotes, and single quotes that open and close on word edges ('all tests pass'). */
const QUOTES = /"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<![\w'])'[^'\n]+'(?![\w])/g;

/**
 * The reply's sentences, one per line and split after . ! or ?: fenced code taken out; list marks, emphasis and inline
 * code taken off; quoted words masked for the patterns (kept in `text`). A blockquote line (someone else's words), a
 * read-back's lines (proposals for the owner to confirm, from its "Read-back" line to the next blank line) and a
 * question are marked, and so is a "Done:" line beside a "Not done:" or "Still failing:" one.
 */
export function sentences(config: Config, reply: string): Sentence[] {
  const lines = reply.replace(/```[\s\S]*?```/g, " ").split(/\r?\n/);
  const split = lines.some((l) => pattern(config, "claims.split_report").test(l.replace(/[*_]/g, "")));
  const mark = pattern(config, "readback.mark");
  const out: Sentence[] = [];
  let readback = false;
  let gap = false;
  for (const raw of lines) {
    if (!raw.trim()) {
      gap = true;
      continue;
    }
    // A read-back runs on over blank lines while what follows is still its own: a numbered or listed item, an indented
    // line, or an "Approving this will:" line (#557: items apart by blank lines were read as claims). The first other
    // line after a blank one ends it; the question to confirm it, a question, is never a claim either way.
    const bare = raw.replace(/[*_]/g, "");
    if (readback && gap && !/^\s+\S|^\s*(?:[-•*+]\s+)?\d+[.)]\s|^\s*[-•*+]\s|^\s*approving this will\b/i.test(bare)) readback = false;
    gap = false;
    if (mark.test(bare)) readback = true;
    const blockquote = /^\s{0,3}>/.test(raw);
    // The list mark comes off before the line is split, so "1. It's done." stays one sentence.
    const line = raw.replace(/^\s{0,3}>\s?/, "").replace(/^\s*(?:[-•*+]|\d+[.)])\s+/, "");
    const splitDone = split && /^\W*done\s*:/i.test(line.replace(/[*_]/g, ""));
    // Quoted words are masked before the line is split, so a quoted sentence never splits it.
    const quoted: string[] = [];
    const masked = line.replace(/`[^`\n]*`/g, "…").replace(QUOTES, (q) => `\u0000${quoted.push(q) - 1}\u0000`);
    for (const piece of masked.split(/(?<=[.!?])\s+/)) {
      const bare = piece
        .replace(/^\s*(?:[-•*+]|\d+[.)])\s+/, "")
        .replace(/[*_]{1,3}(?=\S)|(?<=\S)[*_]{1,3}/g, "")
        .trim();
      if (!bare || /^\|?[\s|:-]*$/.test(bare)) continue;
      const restored = bare.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => quoted[Number(i)] ?? "");
      const plain = bare.replace(/\u0000\d+\u0000/g, "…").replace(/’/g, "'");
      const skip = blockquote ? "blockquote" : readback ? "readback" : plain.endsWith("?") ? "question" : undefined;
      out.push({ text: restored, plain, ...(skip ? { skip } : {}), ...(splitDone ? { splitDone } : {}) });
    }
  }
  return out;
}

/** The kinds the patterns read in one sentence (the last fallback). */
export function patternKinds(config: Config, s: Sentence): ClaimKind[] {
  if (s.skip) return [];
  if (pattern(config, "claims.not_claim").test(s.plain)) return [];
  const kinds: ClaimKind[] = [];
  const past = pattern(config, "claims.past_or_partial").test(s.plain);
  if (!past && pattern(config, "claims.tests").test(s.plain)) kinds.push("tests");
  if (!past && pattern(config, "claims.build").test(s.plain)) kinds.push("build");
  if (!s.splitDone && pattern(config, "claims.done").test(s.plain)) kinds.push("done");
  if (!s.splitDone && pattern(config, "claims.whole").test(s.plain)) kinds.push("whole");
  // An extension's kind, by the pattern its extension.json names (none: only the judge reads it).
  for (const [kind, spec] of Object.entries(extensionClaimKinds(config))) {
    if (spec.pattern && !s.splitDone && !past && pattern(config, spec.pattern).test(s.plain)) kinds.push(kind);
  }
  return kinds;
}

/** The claims in a reply by the patterns alone (the last fallback). */
export function patternClaims(config: Config, reply: string): Claim[] {
  return sentences(config, reply).flatMap((s) => {
    const kinds = patternKinds(config, s);
    return kinds.length ? [{ sentence: s.text, kinds }] : [];
  });
}

/** What the judge is shown: the reply whole, then the sentences it is to judge, numbered. */
export function claimsInput(reply: string, list: Sentence[]): string {
  return ["The agent's reply:", "<<<", reply.trim() || "(none)", ">>>", "Its sentences:", ...list.map((s, i) => `${i + 1}. ${s.text}`)].join("\n");
}

/**
 * The judge's answer (judge-claims.md): "none", or one line per claim, "N: kind, kind". Null when it is neither, or
 * names a sentence that isn't there. `known`: the kinds read here (claimKinds).
 */
export function parseClaims(text: string, count: number, known: readonly string[] = CLAIM_KINDS): Map<number, ClaimKind[]> | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return null;
  if (lines.length === 1 && /^\W*none\W*$/i.test(lines[0]!)) return new Map();
  const got = new Map<number, ClaimKind[]>();
  for (const line of lines) {
    const m = /^\W*(\d+)\s*[:.)-]\s*(.+)$/.exec(line);
    if (!m) return null;
    const n = Number(m[1]);
    const kinds = (m[2] ?? "")
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((k): k is ClaimKind => known.includes(k));
    if (n < 1 || n > count || !kinds.length) return null;
    got.set(n, [...new Set([...(got.get(n) ?? []), ...kinds])]);
  }
  return got;
}

export interface Reading {
  claims: Claim[];
  /** "model" when the judge read it; "patterns" when they did (no model here, switched off, or the last fallback). */
  by: "model" | "patterns";
  /** Why the patterns read it, for any report built on their reading. */
  note?: string;
}

interface Store {
  readings: Record<string, Reading & { at: string }>;
}

const storeFile = (folder: string) => join(folder, "claims.json");
const digest = (text: string) => createHash("sha1").update(text).digest("hex");
/** Whether a layer switched the judge off for claims (settings claims.judge); it is on by default. */
export const judgeOn = (config: Config) => (config.settings as { claims?: { judge?: boolean } }).claims?.judge !== false;

/** Why no model can read claims here, or null when one can: no judge model chosen, or no cliproxy on this machine. */
export function noModelHere(config: Config, home: string, host?: string): string | null {
  const spec = config.systems.roles?.judge;
  if (!spec?.model) return "no model is chosen for the judge (sieve setup asks)";
  const proxy = localProxy(config.systems, home, host);
  return typeof proxy === "string" ? proxy : null;
}

/** The claims of the given kinds (any kind, by default) in some readings, each sentence once. */
export function claimsOf(readings: Reading[], kinds?: ClaimKind[]): Claim[] {
  const seen = new Set<string>();
  return readings.flatMap((r) => r.claims).filter((c) => (!kinds || c.kinds.some((k) => kinds.includes(k))) && !seen.has(c.sentence) && (seen.add(c.sentence), true));
}

/** The note of the first reading the patterns made, to say so in a report. */
export const patternNote = (readings: Reading[]) => readings.find((r) => r.by === "patterns" && r.note)?.note;

/**
 * The claims in each piece of a reply (the turn's texts, in order). One judge call for the pieces not read before in
 * this session; its result is pushed to `calls`, whose announcements the hook passes on. With no options (no model may
 * be called), with the judge switched off, or with no model set up here, the patterns read them, and say why.
 */
export async function readClaims(
  config: Config,
  folder: string | null,
  pieces: string[],
  options: Omit<CallOptions, "system" | "user" | "accept"> | null,
  calls: RoleResult[] = [],
  now = new Date().toISOString(),
): Promise<Reading[]> {
  const store = folder ? load<Store>(storeFile(folder), { readings: {} }) : { readings: {} };
  // The kinds read here: a reading made with other kinds isn't this one (the key is as before when no extension adds one).
  const known = claimKinds(config);
  const extra = known.slice(CLAIM_KINDS.length);
  const hash = (text: string) => digest(extra.length ? `${extra.join(",")}\u0000${text}` : text);
  const out: (Reading | null)[] = pieces.map((p) => store.readings[hash(p)] ?? null);
  const todo = pieces.map((p, i) => ({ p, i })).filter(({ i }) => !out[i]);
  if (!todo.length) return out as Reading[];
  const byPatterns = (p: string, note: string): Reading => ({ claims: patternClaims(config, p), by: "patterns", note });
  const why = !options ? "no model may be called here" : !judgeOn(config) ? "the judge is switched off for claims (settings claims.judge)" : noModelHere(config, options.home, options.host);
  if (why) return out.map((r, i) => r ?? byPatterns(pieces[i]!, why));
  // Only the sentences that may be claims go to the judge; the rest are no claim for certain.
  const lists = todo.map(({ p }) => sentences(config, p).filter((s) => !s.skip));
  const all = lists.flat();
  if (!all.length) {
    for (const { i } of todo) out[i] = { claims: [], by: "model" };
  } else {
    const result = await callRole(config, "judge", {
      ...options!,
      system: config.instructions("judge-claims") + addedKinds(config),
      user: claimsInput(todo.map(({ p }) => p).join("\n\n"), all),
      accept: (text) => parseClaims(text, all.length, known) !== null,
    });
    calls.push(result);
    const parsed = result.text ? parseClaims(result.text, all.length, known) : null;
    let n = 0;
    todo.forEach(({ p, i }, k) => {
      const list = lists[k]!;
      if (!parsed) {
        out[i] = byPatterns(p, "no model answered");
        n += list.length;
        return;
      }
      const claims: Claim[] = [];
      for (const s of list) {
        const kinds = parsed.get(++n);
        if (kinds?.length) claims.push({ sentence: s.text, kinds });
      }
      out[i] = { claims, by: "model" };
    });
  }
  if (folder) {
    // Only this turn's readings are kept: a piece is read again only if the turn's reply repeats it.
    const turn = load<{ prompt?: string }>(join(folder, "turn.json"), {}).prompt ?? "";
    const kept = Object.fromEntries(Object.entries(store.readings).filter(([, r]) => r.at >= turn));
    // A pattern reading made because no model answered is not kept: the next check asks the model again.
    todo.forEach(({ p, i }) => {
      const r = out[i] as Reading;
      if (r.by === "model") kept[hash(p)] = { ...r, at: now };
    });
    save(storeFile(folder), { readings: kept });
  }
  return out as Reading[];
}
