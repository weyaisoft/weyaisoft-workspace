/**
 * Search by meaning (SemAtlas's method on Sieve's ids): BM25 over one index of four kinds of documents.
 *
 * - unit: its name, its path, its description (describe.ts) and the identifiers in its code as the file is now;
 * - bucket item (every bucket the reading pass fills): its text, quote and reason, carrying the code its recorded links
 *   tie it to (SemAtlas's exact chain: its read-back items -> changes -> code ids, codeFor);
 * - recorded change: its action, its input, its files and the identifiers on its diff's added and removed lines,
 *   carrying the units it touched;
 * - linked commit: its subject and files.
 *
 * Test code ranks lower (`meaning.test_weight`): the reference's C10 named a test as where the work lives. So does the
 * search's own code (the pattern meaning.own_code, `meaning.own_weight`): it holds the words every question about code
 * shares. Every result is a pointer marked as a guess (`guess: true`), never an answer or a link: SemAtlas's own ranking put the right unit
 * first for only 3 of 11 questions (in the top five for 9), and word search can't reach every question. An empty
 * result means unknown, never "nothing governs".
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pattern, type Config } from "../../config.js";
import { codeFor, loadMap, type Entry } from "../../atlas/index.js";
import { liveLinks } from "../../parts/atlas.js";
import { readChanges, readLinks, undoes, workIsHere } from "../../parts/changes.js";
import { loadBucket, READ_BUCKETS, type BucketItem } from "../../reading.js";
import { currentUnits, loadStore, meaningDir, type Description } from "./describe.js";
import { Bm25, settings, terms, tokens } from "./words.js";

export interface Link {
  id: string;
  where: string;
  /** The code is gone after that change, or is ambiguous or lost now. */
  note?: string;
}

export interface Result {
  kind: "unit" | "config" | "item" | "change" | "commit";
  id: string;
  score: number;
  /** The question's words the document holds. */
  matched: string[];
  /** Where it points: path::name (lines) for a unit; its recorded code for an item; its files for a change or commit. */
  where: string;
  /** An item's text, a change's action, a commit's subject; a unit's description. */
  text?: string;
  /** A unit's first line, as the file is now. */
  head?: string;
  /** A unit's other names, from its description. */
  names?: string[];
  bucket?: string;
  status?: string;
  links?: Link[];
  test?: true;
  /** Always: a pointer to look at, by word match, not an answer or a recorded link. */
  guess: true;
}

interface Doc {
  stems: string[];
  /** A unit's words in fields (name, path and description; code), scored apart (`meaning.fields`). */
  fields?: string[][];
  /**
   * What the document's score is multiplied by: test_weight for test code, definition_weight for a definition,
   * own_weight for the search's own code.
   */
  weight: number;
  /** A unit's ids, old and new: how a change's or an item's links find the unit's own score. */
  ids?: string[];
  /** A unit's code as the file is now: what names a config entry (configDocs). */
  code?: string;
  result: Omit<Result, "score" | "matched" | "guess">;
}

const unitWhere = (path: string, name: string, span: [number, number]) => `${path}::${name} (lines ${span[0]}-${span[1]})`;
const entryWhere = (e: Entry) => (e.kind === "file" ? e.path : unitWhere(e.path, e.name, e.span));

/** A description's words, for the index. */
export const describedText = (d: Description | undefined) => (d ? [d.does, d.inputs, d.outputs, d.effects, ...d.names, ...d.questions].join("\n") : "");

function unitDocs(c: Config, root: string, project: string): Doc[] {
  const store = loadStore(root);
  const s = settings(c);
  const defines = new Set(s.definition_kinds);
  const own = pattern(c, "meaning.own_code");
  const docs: Doc[] = [];
  for (const file of currentUnits(c, project, root).files) {
    const lines = file.text.replace(/\r\n?/g, "\n").split("\n");
    for (const u of file.units) {
      const d = u.ids.map((id) => store.ids[id]).find(Boolean);
      const code = lines.slice(u.span[0] - 1, u.span[1]).join("\n");
      const said = [...tokens(c, u.name), ...tokens(c, file.path), ...tokens(c, describedText(d))];
      const body = tokens(c, code);
      docs.push({
        stems: [...said, ...body],
        ...(s.fields ? { fields: [said, body] } : {}),
        weight: (u.test ? s.test_weight : 1) * (defines.has(u.kind) ? s.definition_weight : 1) * (own.test(file.path) ? s.own_weight : 1),
        ids: u.ids,
        code,
        result: {
          kind: "unit",
          id: u.ids[0]!,
          where: unitWhere(file.path, u.name, u.span),
          head: (lines[u.span[0] - 1] ?? "").trim(),
          ...(d ? { text: d.does, ...(d.names.length ? { names: d.names } : {}) } : {}),
          ...(u.test ? { test: true as const } : {}),
        },
      });
    }
  }
  return docs;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The config as documents (measured, 2026-11-23: a question answered by a rule in rules.json found nothing, since the
 * code applying it is generic): each rule (its id, what it says and its checks' words), pattern and list (name and
 * what), and each setting that has a `what` (an extension's), carrying the code that names it. Only compound names
 * (with a dot or an underscore: a rule id like docs_current, a pattern like skills.commit_or_pr, a check's field like
 * requires_skill, a setting like test_weight) are looked for in the code: plain words would tie half of it.
 */
function configDocs(c: Config, units: Doc[]): Doc[] {
  const docs: Doc[] = [];
  const tied = (names: string[]): Link[] => {
    const compound = [...new Set(names.filter((n) => /[._]/.test(n)))];
    if (!compound.length) return [];
    const re = new RegExp(`(?<![\\w$])(?:${compound.map(escape).join("|")})(?![\\w$])`);
    return units.filter((u) => u.code && re.test(u.code)).map((u) => ({ id: u.result.id, where: u.result.where.replace(/ \(lines \d+-\d+\)$/, "") }));
  };
  const add = (id: string, where: string, text: string, words: string, names: string[]) => {
    const links = tied(names);
    docs.push({ stems: tokens(c, `${words}\n${text}`), weight: 1, result: { kind: "config", id, where, text, ...(links.length ? { links } : {}) } });
  };
  const PLAIN = new Set(["what", "tools", "action"]);
  for (const r of c.rules.rules) {
    if (r.enabled === false) continue;
    const checks = r.checks ?? [];
    const names = [r.id, ...((r as { patterns?: string[] }).patterns ?? []), ...((r as { lists?: string[] }).lists ?? [])];
    for (const ch of checks) for (const [k, v] of Object.entries(ch)) if (!PLAIN.has(k)) names.push(k, ...(typeof v === "string" ? [v] : []));
    add(`rule ${r.id}`, "rules.json", r.what, [r.id, ...checks.map((ch) => ch.what ?? "")].join("\n"), names);
  }
  for (const [name, p] of Object.entries(c.rules.patterns)) add(`pattern ${name}`, "rules.json", p.what, name, [name]);
  for (const [name, l] of Object.entries(c.rules.lists)) {
    const what = (l as { what?: unknown }).what;
    if (typeof what === "string") add(`list ${name}`, "rules.json", what, name, [name]);
  }
  for (const [group, value] of Object.entries(c.settings as unknown as Record<string, unknown>)) {
    const what = (value as { what?: unknown } | null)?.what;
    if (!what || typeof what !== "object") continue;
    for (const [key, text] of Object.entries(what as Record<string, unknown>)) {
      if (typeof text === "string") add(`setting ${group}.${key}`, "settings.json", text, `${group} ${key}`, [key, `${group}.${key}`]);
    }
  }
  return docs;
}

/** A bucket item's words: its text, quote and reason. */
export const itemText = (i: Pick<BucketItem, "text" | "quote" | "reason">) => [i.text, i.quote ?? "", i.reason ?? ""].join("\n");

/**
 * The bucket items as documents. With `withLinks`, each carries the code its recorded links tie it to, looked up once
 * for all items (codeFor reads the whole map).
 */
export function itemDocs(c: Config, root: string, buckets: string[] = READ_BUCKETS, withLinks = true, project?: string): (Doc & { item: BucketItem })[] {
  const listed = buckets.flatMap((bucket) => loadBucket(root, bucket).map((item) => ({ bucket, item })));
  const allTies = withLinks ? [...new Set(listed.flatMap(({ item }) => (item.readback_items ?? []).map((t) => t.id)))] : [];
  // With the project, only links whose work is in its code (a worktree's thrown-away work isn't: liveLinks).
  const code = allTies.length ? codeFor(root, allTies, project ? liveLinks(root, project) : undefined) : [];
  // A decision in the agent's words reaches code through the changes of its turn (decision-work.ts): the units each
  // touched, where they are now (SemAtlas's map), when its work is in the project's code (a worktree's thrown-away work
  // isn't: workIsHere).
  const turnOf = (item: BucketItem) => [...(item.work?.changes ?? []), ...(item.work?.brought ?? []), ...(item.work?.named ?? [])];
  const turnUnits = withLinks ? turnCode(root, listed.flatMap(({ item }) => turnOf(item)), project) : new Map<string, { id: string; entry: Entry }[]>();
  const docs: (Doc & { item: BucketItem })[] = [];
  for (const { bucket, item } of listed) {
    const ties = new Set((item.readback_items ?? []).map((t) => t.id));
    const linked = ties.size ? code.filter(({ refs }) => refs.some((r) => ties.has(r.item))) : [];
    const seen = new Set(linked.map((l) => l.id));
    for (const ch of turnOf(item)) for (const u of turnUnits.get(ch) ?? []) if (!seen.has(u.id)) (seen.add(u.id), linked.push({ ...u, refs: [] }));
    const links = linked.map(({ id, entry }) => ({ id, where: entryWhere(entry), ...(entry.status !== "unit" ? { note: entry.status } : {}) }));
    docs.push({
      item,
      stems: tokens(c, itemText(item)),
      weight: 1,
      result: {
        kind: "item",
        id: item.id,
        bucket,
        status: item.status,
        text: item.text,
        where: !withLinks ? "" : links.length ? `recorded link to ${links.map((l) => l.where).join("; ")}` : "no recorded link to code (unrecorded)",
        ...(links.length ? { links } : {}),
      },
    });
  }
  return docs;
}

/** For each of these changes, the units it touched as SemAtlas's map has them now; none for a change whose work isn't in the project. */
function turnCode(root: string, ids: string[], project?: string): Map<string, { id: string; entry: Entry }[]> {
  const out = new Map<string, { id: string; entry: Entry }[]>();
  const wanted = new Set(ids);
  if (!wanted.size) return out;
  const map = loadMap(root);
  if (!map) return out;
  const all = readChanges(root);
  const undo = undoes(all);
  for (const ch of all) {
    if (!wanted.has(ch.id) || (project && !workIsHere(ch, project, undo.has(ch.id)))) continue;
    const units = (ch.units ?? []).filter((u) => !u.gone && map.ids[u.id]).map((u) => ({ id: u.id, entry: map.ids[u.id]! }));
    out.set(ch.id, units);
  }
  return out;
}

/** The added and removed lines of a diff (not its file headers). */
const diffLines = (diff: string) =>
  diff
    .split("\n")
    .filter((l) => /^[+-]/.test(l) && !/^(?:\+\+\+|---)(?: |$)/.test(l))
    .map((l) => l.slice(1))
    .join("\n");

function changeDocs(c: Config, root: string): Doc[] {
  return readChanges(root)
    .filter((ch) => !ch.note && (ch.files?.length || ch.diff))
    .map((ch) => {
      const files = (ch.files ?? []).flatMap((f) => (f.from ? [f.from, f.path] : [f.path]));
      const links = (ch.units ?? []).map((u) => ({ id: u.id, where: u.kind === "file" ? u.path : `${u.path}::${u.name}`, ...(u.gone ? { note: "gone after this change" } : {}) }));
      return {
        stems: tokens(c, [ch.action ?? "", ch.input ?? "", files.join("\n"), diffLines(ch.diff ?? "")].join("\n")),
        weight: 1,
        result: {
          kind: "change" as const,
          id: ch.id,
          text: `${ch.tool} at ${ch.at}${ch.action ? `: ${ch.action}` : ""}`,
          where: files.join(", "),
          ...(links.length ? { links } : {}),
        },
      };
    });
}

function commitDocs(c: Config, root: string): Doc[] {
  return readLinks(root).map((l) => ({
    stems: tokens(c, [l.subject, ...l.files].join("\n")),
    weight: 1,
    result: { kind: "commit" as const, id: l.commit, text: l.subject, where: l.files.join(", ") },
  }));
}

function log(root: string, line: object): void {
  try {
    mkdirSync(meaningDir(root), { recursive: true });
    appendFileSync(join(meaningDir(root), "log.jsonl"), `${JSON.stringify(line)}\n`);
  } catch {
    // the log is for the numbers; the search itself has its answer
  }
}

/** Notes a guess offered before an edit, for the numbers. */
export const logGuess = (root: string, line: object) => log(root, { at: new Date().toISOString(), type: "guess", ...line });

/**
 * Every document the question's words reach, best first, each a guess. `project` is where the units' files are read
 * (without one, units aren't searched). Test code's score is multiplied by `meaning.test_weight`.
 */
export function search(c: Config, root: string, project: string, question: string): Result[] {
  const s = settings(c);
  const asked = terms(c, question);
  const units = unitDocs(c, root, project);
  const docs = [...units, ...configDocs(c, units), ...itemDocs(c, root, READ_BUCKETS, true, project), ...changeDocs(c, root), ...commitDocs(c, root)];
  const index = new Bm25(s.k1, s.b);
  for (const d of docs) (d.fields ? index.addFields(d.fields) : index.add(d.stems));
  const scores = docs.map((d, i) => index.score(i, asked.keys()) * d.weight);
  // Each unit's own score for the question, by every id it has had: a change or an item lists the units it links to best
  // first by it, then the units the question's words don't reach, then what is no unit now (a whole file, gone code).
  const unitScore = new Map<string, number>();
  docs.forEach((d, i) => d.ids?.forEach((id) => unitScore.set(id, Math.max(unitScore.get(id) ?? 0, scores[i]!))));
  const bestFirst = (links: Link[]) =>
    links
      .map((l, n) => ({ l, n, s: unitScore.get(l.id) ?? -1 }))
      .sort((a, b) => b.s - a.s || a.n - b.n)
      .map(({ l }) => l);
  const results: Result[] = [];
  docs.forEach((d, i) => {
    if (scores[i]! <= 0) return;
    const links = d.result.links && d.result.kind !== "unit" ? { links: bestFirst(d.result.links) } : {};
    results.push({ ...d.result, ...links, score: scores[i]!, matched: index.shared(i, asked.keys()).map((t) => asked.get(t)!), guess: true });
  });
  results.sort((a, b) => b.score - a.score);
  // Code first (`meaning.candidates` units), then the changes, decisions and commits, then the rest of the code: a merge
  // recorded as one change carries a pull request's whole text and dozens of units, and outranked the unit doing the
  // work (measured, 2026-11-23).
  // The config next: a rule can be the answer, with the code that applies it.
  const code = results.filter((r) => r.kind === "unit");
  const config = results.filter((r) => r.kind === "config");
  const records = results.filter((r) => r.kind !== "unit" && r.kind !== "config");
  // What the records answer comes before the guesses (owner, 2026-11-24, r-761c15ba): when the best match of all is a
  // bucket item with a recorded link to code, it leads, with that code.
  const lead = results[0]?.kind === "item" && results[0].links?.length ? [results[0]] : [];
  const rest = lead.length ? records.filter((r) => r !== lead[0]) : records;
  const ordered = [...lead, ...code.slice(0, s.candidates), ...config, ...rest, ...code.slice(s.candidates)];
  log(root, { at: new Date().toISOString(), type: "search", question, results: ordered.length });
  return ordered;
}

/**
 * For each new item, the earlier items (any bucket the reading pass fills) whose score for the new item's words is at
 * least `meaning.related_ratio` of the new item's own score for them; never the item itself. `why` names the shared
 * words.
 */
export function relatedItems(c: Config, root: string, fresh: { id: string; text: string; quote?: string }[]): { id: string; related: { id: string; why: string }[] }[] {
  const s = settings(c);
  const ids = new Set(fresh.map((f) => f.id));
  const earlier = itemDocs(c, root, READ_BUCKETS, false).filter((d) => !ids.has(d.item.id));
  const index = new Bm25(s.k1, s.b);
  for (const d of earlier) index.add(d.stems);
  const own = fresh.map((f) => index.add(tokens(c, itemText({ text: f.text, quote: f.quote }))));
  const out: { id: string; related: { id: string; why: string }[] }[] = [];
  fresh.forEach((f, n) => {
    const asked = terms(c, itemText({ text: f.text, quote: f.quote }));
    const self = index.score(own[n]!, asked.keys());
    if (self <= 0) return;
    const related = earlier
      .map((d, i) => ({ d, score: index.score(i, asked.keys()), shared: index.shared(i, asked.keys()) }))
      .filter((r) => r.score > 0 && r.score >= s.related_ratio * self)
      .sort((a, b) => b.score - a.score)
      .map((r) => ({ id: r.d.item.id, why: `shared words: ${r.shared.map((t) => asked.get(t)!).join(", ")}` }));
    if (related.length) out.push({ id: f.id, related });
  });
  return out;
}
