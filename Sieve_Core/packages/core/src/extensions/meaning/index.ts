/**
 * The meaning extension (owner approved, 2026-11-23, item 4 of the meaning-search plan; docs/design/core-config.md,
 * "4. Extending it"): SemAtlas's search by meaning, on Sieve's ids, as an extension rather than a core switch.
 *
 * - meaning.describe (background, at SessionStart and at Stop): the batch model describes each unit of code that has
 *   no description of the file as it is now (describe.ts).
 * - meaning.before_edit (before an Edit, MultiEdit, Write or NotebookEdit): only for a touched unit SemAtlas's exact
 *   links give nothing for (on itself, its parents, or an ambiguous id it may be; a link on the file alone doesn't
 *   count), the bucket items (decisions, tasks, goals by default) whose words the touched
 *   unit's name and description cover are offered as "possibly related (a guess by word match, not a recorded link)",
 *   once per unit per session. An item passes when the unit's words score at least `meaning.related_ratio` of what
 *   the item's own words score on it: most of the item is about this code. Quiet when none passes.
 * - `sieve find "<question>" [--all]`: ranked guesses (search.ts), each with the words that matched; finding nothing
 *   is said to be no evidence that nothing exists.
 * - answers: `meaning.search` (the ranked results, for other parts) and the core's `reading.filed` (earlier items a new
 *   one may be the same as).
 *
 * Lessons from the reference (reference-2026-11-20, SemAtlas exp 04, C10): word search over model-written text, no
 * embeddings; ranking is weak, so a result is a pointer marked as a guess, never an answer or a link; tests rank lower;
 * an empty result is "unknown", never "nothing governs".
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../../config.js";
import { atlasOn, loadMap } from "../../atlas/index.js";
import type { CommandContext, Metric } from "../../extensions.js";
import type { HookContext, Part } from "../../hook.js";
import { isEdit, liveLinks, touchedBy, type Here } from "../../parts/atlas.js";
import { load, save } from "../../state.js";
import { describeAll, loadStore, meaningDir, tally } from "./describe.js";
import { describedText, itemDocs, logGuess, relatedItems, search, type Result } from "./search.js";
import { Bm25, settings, terms } from "./words.js";

export { search, relatedItems, type Result } from "./search.js";
export { stem, tokens } from "./words.js";
export { describeAll } from "./describe.js";

/** Background, at SessionStart and Stop: describe what needs it. Says nothing; a model's switches are announced by the hook. */
async function build(c: Config, ctx: HookContext): Promise<void> {
  if (!settings(c).describe || !atlasOn(c)) return;
  const result = await describeAll(c, ctx.project, ctx.root, { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post });
  ctx.calls.push(...result.calls);
}

const BUCKET_WORD: Record<string, string> = {
  goals_requirements: "goal",
  questions: "question",
  decisions: "decision",
  commitments_tasks: "task",
  knowledge_facts: "fact",
  problems_corrections: "problem",
};

/** Before an edit: bucket items that may be related to the code it touches, where SemAtlas has no exact link. */
function beforeEdit(c: Config, folder: string, tool: string, args: Record<string, unknown>, ctx: HookContext): string {
  const s = settings(c);
  if (!s.before_edit || !atlasOn(c) || !isEdit(tool)) return "";
  const found = touchedBy(ctx.project, ctx.root, tool, args);
  if (!found || !found.touched.length) return "";
  const links = liveLinks(ctx.root, found.project);
  // Where SemAtlas's exact links speak for a unit (its own ids, its parents', an ambiguous id it may be), no guess. A
  // link on the file alone doesn't count: it says the file changed under an item, not that this unit is governed.
  const linked = (u: Here) => {
    const ids = new Set(u.ids);
    for (let p = u.parent; p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : undefined) found.units.find((x) => x.name === p)?.ids.forEach((id) => ids.add(id));
    for (const [id, what] of found.chosen) if (what.maybe && ids.has(what.maybe.id)) ids.add(id);
    return [...ids].some((id) => links[id]?.length);
  };
  const shownFile = join(folder, "meaning-shown.json");
  const shown = new Set(load<string[]>(shownFile, []));
  const units = found.touched.filter((u) => !u.ids.some((id) => shown.has(id)) && !linked(u));
  if (!units.length) return "";
  const docs = itemDocs(c, ctx.root, s.before_edit_buckets, false); // the items' own recorded code isn't shown here
  if (!docs.length) return "";
  const index = new Bm25(s.k1, s.b);
  for (const d of docs) index.add(d.stems);
  const own = docs.map((_, i) => index.score(i, index.termsOf(i)));
  const store = loadStore(ctx.root);
  const lines: string[] = [];
  const offered: { unit: string; items: string[] }[] = [];
  for (const u of units) {
    const d = u.ids.map((id) => store.ids[id]).find(Boolean);
    const asked = terms(c, `${u.name}\n${describedText(d)}`);
    const hits = docs
      .map((doc, i) => ({ doc, score: index.score(i, asked.keys()), shared: index.shared(i, asked.keys()), own: own[i]! }))
      .filter((h) => h.score > 0 && h.score >= s.related_ratio * h.own)
      .sort((a, b) => b.score - a.score);
    if (!hits.length) continue;
    for (const h of hits) {
      const item = h.doc.item;
      const bucket = h.doc.result.bucket ?? "";
      lines.push(`- ${u.kind} ${u.name} [id ${u.ids[0]}]: ${BUCKET_WORD[bucket] ?? bucket} ${item.id} [${item.status}] "${item.text}" (shared words: ${h.shared.map((t) => asked.get(t)!).join(", ")})`);
    }
    for (const id of u.ids) shown.add(id);
    offered.push({ unit: u.ids[0]!, items: hits.map((h) => h.doc.item.id) });
  }
  if (!lines.length) return "";
  save(shownFile, [...shown]);
  for (const o of offered) logGuess(ctx.root, { session: folder.split(/[\\/]/).pop(), path: found.path, ...o });
  return [
    `Sieve (meaning): possibly related (a guess by word match, not a recorded link) to the code this edit touches in ${found.path}. SemAtlas has no recorded link for it, so read these as pointers to check, not as approved work:`,
    ...lines,
  ].join("\n");
}

const KIND_WORD = (r: Result) => (r.kind === "item" ? (BUCKET_WORD[r.bucket ?? ""] ?? "item") : r.kind);

/** One result as `sieve find` prints it: a line marked as a guess, then where it points. */
function printed(r: Result): string[] {
  const head = (what: string) => `[guess] ${what} - matched: ${r.matched.join(", ")}; score ${r.score.toFixed(2)}`;
  if (r.kind === "unit")
    return [
      head(`unit ${r.where}${r.test ? " (test code)" : ""}`),
      ...(r.head ? [`        ${r.head}`] : []),
      ...(r.text ? [`        does: ${r.text}`] : ["        (not described yet)"]),
      ...(r.names?.length ? [`        also called: ${r.names.join("; ")}`] : []),
    ];
  // Its linked code in search's order (the units the question's words reach best first, then the rest, then whole files
  // and gone code), not in the order the links were recorded.
  if (r.kind === "item")
    return [head(`${KIND_WORD(r)} ${r.id} [${r.status ?? ""}]: "${r.text ?? ""}"`), `        ${r.links?.length ? `recorded link to ${r.links.map((l) => `${l.where}${l.note ? ` (${l.note})` : ""}`).join("; ")}` : r.where}`];
  if (r.kind === "config")
    return [
      head(`${r.id} (${r.where})`),
      `        ${r.text ?? ""}`,
      `        code that names it: ${(r.links ?? []).map((l) => l.where).join(", ") || "none found by name"}`,
    ];
  if (r.kind === "change") {
    const units = (r.links ?? []).map((l) => `${l.where}${l.note ? ` (${l.note})` : ""}`);
    return [head(`change ${r.id} (${r.text ?? ""})`), `        files: ${r.where || "none"}${units.length ? `; code: ${units.join(", ")}` : ""}`];
  }
  return [head(`commit ${r.id.slice(0, 12)}: "${r.text ?? ""}"`), `        files: ${r.where || "none"}`];
}

/** `sieve find "<question>" [--all]`. */
function find(args: string[], ctx: CommandContext): number {
  const all = args.includes("--all");
  const question = args.filter((a) => a !== "--all").join(" ").trim();
  if (!question) {
    ctx.print('usage: sieve find "<question>" [--all]: guesses by word match over the code\'s descriptions, the buckets, the changes and the commits');
    return 2;
  }
  const s = settings(ctx.config);
  const results = search(ctx.config, ctx.root, ctx.project, question);
  const { waiting } = tally(ctx.config, ctx.project, ctx.root);
  const undescribed = waiting
    ? [`${waiting} unit${waiting === 1 ? "" : "s"} still wait${waiting === 1 ? "s" : ""} for a description, so ${waiting === 1 ? "it" : "they"} can be found only by name and code (descriptions are written in the background at the start of a session and after each turn).`]
    : [];
  if (!results.length) {
    ctx.print(
      `Sieve (meaning): found nothing for "${question}" by word match. This is not evidence that nothing exists: it is unknown (other words may name it, or it may be unrecorded or not yet described).`,
    );
    for (const l of undescribed) ctx.print(l);
    return 0;
  }
  ctx.print(`Sieve (meaning): guesses by word match for "${question}". Each is a pointer to look at, not an answer and not a recorded link.`);
  // search() puts first a bucket item with a recorded link to code when it is the best match of all: printed first,
  // under its own heading, and not again with the background.
  const lead = results[0]?.kind === "item" && results[0].links?.length ? results[0] : null;
  if (lead) {
    ctx.print(`On record: the best match is ${KIND_WORD(lead) === "decision" ? "a decision" : `an item (${KIND_WORD(lead)})`} with a recorded link to the code that carried it out (its own words matched by word search; the link is recorded).`);
    for (const l of printed(lead)) ctx.print(l);
  }
  const code = results.filter((r) => r.kind === "unit");
  const config = results.filter((r) => r.kind === "config");
  const background = results.filter((r) => r.kind !== "unit" && r.kind !== "config" && r !== lead);
  const codeShown = all ? code : code.slice(0, s.candidates);
  const configShown = all ? config : config.slice(0, s.show);
  const backgroundShown = all ? background : background.slice(0, s.show);
  if (codeShown.length) {
    ctx.print(`Code, best word match first: read each description and pick the one that does the work the question asks about (not a caller that only hands it on, a type or a test). Word match alone ranks it first only some of the time.`);
    for (const r of codeShown) for (const l of printed(r)) ctx.print(l);
  }
  if (configShown.length) {
    ctx.print(`Config: rules, patterns and settings with the same words, each with the code that names it (the answer may be a rule the code applies).`);
    for (const r of configShown) for (const l of printed(r)) ctx.print(l);
  }
  if (backgroundShown.length) {
    ctx.print(`Background: past changes, decisions and commits with the same words.`);
    for (const r of backgroundShown) for (const l of printed(r)) ctx.print(l);
  }
  const shown = (lead ? 1 : 0) + codeShown.length + configShown.length + backgroundShown.length;
  if (shown < results.length) ctx.print(`Showing ${shown} of ${results.length}; --all shows every one.`);
  for (const l of undescribed) ctx.print(l);
  return 0;
}

/** The extension's numbers for the app. */
function counts(c: Config, root: string): Metric[] {
  const project = loadStore(root).project;
  let described = 0;
  let waiting = 0;
  if (project) ({ described, waiting } = tally(c, project, root));
  else {
    // Nothing described yet: every unit SemAtlas has an id for waits.
    const map = loadMap(root);
    waiting = map ? Object.values(map.ids).filter((e) => e.status === "unit" && e.kind !== "file").length : 0;
  }
  const lines = readLog(root);
  return [
    { name: "units described", value: described, what: "Units of code with a description written by the batch model from the file as it is now." },
    { name: "units waiting for a description", value: waiting, what: "Units with no description of their file as it is now; they are found only by name and code until one is written." },
    { name: "searches run", value: lines.filter((l) => l.type === "search").length, what: "Searches by sieve find and by other parts (meaning.search)." },
    {
      name: "guesses offered before edits",
      value: lines.filter((l) => l.type === "guess").length,
      what: "Times bucket items were offered as possibly related to code about to be edited, where SemAtlas had no recorded link.",
    },
  ];
}

function readLog(root: string): { type?: string }[] {
  let text = "";
  try {
    text = readFileSync(join(meaningDir(root), "log.jsonl"), "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as { type?: string }];
      } catch {
        return [];
      }
    });
}

export const parts: Record<string, Part> = {
  "meaning.describe": {
    onStart: async (c, _folder, _input, ctx) => {
      await build(c, ctx);
      return "";
    },
    onStop: async (c, _folder, _input, ctx) => build(c, ctx),
  },
  "meaning.before_edit": {
    onTool: (c, folder, input, ctx) => {
      const text = beforeEdit(c, folder, String(input.tool_name ?? ""), (input.tool_input ?? {}) as Record<string, unknown>, ctx);
      return text ? { context: text } : null;
    },
  },
};

export const commands: Record<string, (args: string[], ctx: CommandContext) => number> = { "meaning.find": find };

export const answers: Record<string, (c: Config, root: string, input: unknown) => unknown> = {
  "meaning.search": (c, root, input) => {
    const { question, project } = (input ?? {}) as { question?: unknown; project?: unknown };
    return search(c, root, typeof project === "string" && project ? project : (loadStore(root).project ?? ""), String(question ?? ""));
  },
  "reading.filed": (c, root, input) => {
    const items = ((input ?? {}) as { items?: unknown }).items;
    if (!Array.isArray(items)) return [];
    const fresh = items.filter((i): i is { id: string; text: string; quote?: string } => typeof i?.id === "string" && typeof i?.text === "string");
    return relatedItems(c, root, fresh);
  },
};

export const metrics: Record<string, (c: Config, root: string) => Metric[]> = { "meaning.counts": counts };
