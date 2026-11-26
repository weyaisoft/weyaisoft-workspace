/**
 * The brief (part 4 of the buckets and hook moments; owner, 2026-11-20). Before execution the agent gets what is
 * still live in the buckets: where things stand, the goals, open questions, current decisions with their reasons,
 * outstanding work, and what went wrong and is still open. The whole brief when a session starts (or before its first
 * message if it had none); before each later owner message what is new since the last brief, and what it showed that
 * is no longer live. Settled items (answered, superseded, rejected, completed, dropped, and fixed or retracted
 * problems) are left out; work the owner put off (deferred) is listed apart. Rules aren't repeated: Claude Code already
 * loads the files.
 * Each section lists its items by who wrote them, each line with its session and date (see `lines` below). Items still
 * marked unsure (the readings of the pass, and the tie-break reading, didn't agree on them) are left out (see `live`).
 */
import { basename, join } from "node:path";
import { APPROVED_LABEL, AUTHOR_LABEL, authorOf, groupOf, type Author } from "./author.js";
import { loadBucket, type BucketItem } from "./reading.js";
import { load, save } from "./state.js";

const HEADER = "Sieve's brief (what is still live in this project, from its buckets):";

interface Section {
  title: string;
  bucket: string;
  live: (i: BucketItem) => boolean;
  ids: boolean;
  /**
   * Whether its items still stand as work, answers or facts to keep to: compaction repair asks the summary to keep these
   * and hands back what it drops (repair.ts). Deferred work is listed so the agent knows it was put off, not to be done.
   */
  standing: boolean;
  /** Its items' keys in the record of what a brief showed, when they aren't the bare id (an item listed in two sections over time). */
  key?: string;
  /** Added to the heading of the agent's own items (#558: its own open questions, asked already, were asked again). */
  agentNote?: string;
}

const SECTIONS: Section[] = [
  // A goal filed before goals had statuses has "" and stays live; a dropped one doesn't (2026-11-22).
  { title: "Goals", bucket: "goals_requirements", live: (i) => i.status !== "dropped", ids: false, standing: true },
  // A question the owner deferred is left out until they raise it again (#558).
  { title: "Open questions", bucket: "questions", live: (i) => i.status === "open" || i.status === "needs_revisiting", ids: true, standing: true, agentNote: "asked already: don't ask them again; the owner answers when they choose" },
  { title: "Current decisions", bucket: "decisions", live: (i) => i.status === "current", ids: true, standing: true },
  { title: "Outstanding work", bucket: "commitments_tasks", live: (i) => i.status === "outstanding", ids: true, standing: true },
  // Work the owner put off (2026-11-24: "Publish to npm" stood as outstanding beside the owner's decision to defer it).
  { title: "Deferred work, put off by the owner (not to be done until the owner takes it up again)", bucket: "commitments_tasks", live: (i) => i.status === "deferred", ids: true, standing: false, key: "deferred" },
  // Open problems, and those filed before problems had statuses (""); fixed and retracted ones are settled (2026-11-24:
  // the brief carried 162 problems, several fixed in merged pull requests, as nothing could settle one).
  { title: "What went wrong and is still open, and what was learned", bucket: "problems_corrections", live: (i) => !i.status || i.status === "open", ids: true, standing: true },
];

const shownKey = (s: Section, i: BucketItem) => (s.key ? `${s.key}:${i.id}` : i.id);

/**
 * Who wrote what each line was filed from, and when (owner, 2026-11-23; docs/reference-faults.md group 1): each section
 * lists the owner's items apart from the agent's own, from what another agent or session relayed, from what the owner
 * pasted, and from items filed before Sieve kept who wrote them ("author not recorded", never shown as the owner's).
 * Each line says the session and the date it was said; an agent's choice the owner left to it cites the owner's words.
 */
const ORDER: (Author | "unknown" | "approved")[] = ["owner", "approved", "agent", "relayed", "pasted", "unknown"];
const LABEL = (who: Author | "unknown" | "approved") => (who === "approved" ? APPROVED_LABEL : AUTHOR_LABEL[who]);

const shortSession = (s: string) => (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ? s.slice(0, 8) : s);

function line(s: Section, i: BucketItem, session: string): string {
  const said = i.source?.said_at || i.source?.at || "";
  const when = [i.source?.session === session ? "this session" : i.source?.session ? `session ${shortSession(i.source.session)}` : "", said.slice(0, 10)].filter(Boolean).join(", ");
  const handed = i.delegation && authorOf(i) === "agent" ? `the owner left this choice to the agent: "${i.delegation.quote}"` : "";
  // What the owner actually wrote, beside the agent's wording they approved.
  const quote = (i.quote ?? "").replace(/\s+/g, " ").trim();
  const own = groupOf(i) === "approved" && quote ? `the owner's own words: "${quote.length > 120 ? `${quote.slice(0, 117)}...` : quote}"` : "";
  const meta = [own, handed, when].filter(Boolean).join("; ");
  return `- ${i.text}${i.reason ? ` (because ${i.reason})` : ""}${s.ids ? ` [${i.id}]` : ""}${meta ? ` (${meta})` : ""}`;
}

/** A section's lines, its items grouped by who wrote them, each group under its own heading. */
function lines(s: Section, items: BucketItem[], session: string): string[] {
  const out: string[] = [];
  for (const who of ORDER) {
    const mine = items.filter((i) => groupOf(i) === who);
    const note = who === "agent" && s.agentNote ? `; ${s.agentNote}` : "";
    if (mine.length) out.push(`${s.title} (${LABEL(who)}${note}):`, ...mine.map((i) => line(s, i, session)));
  }
  return out;
}

/**
 * The current state's line. It is the reading pass's summary of what was said, so a "done" or "merged" in it is the
 * agent's word, not a checked result: the line says so (S74).
 */
const stateLine = (state: BucketItem) => `Where things stand: ${state.text} (the reading pass's summary of what was said, not checked against runs or records: verify before relying on it)`;

/**
 * Every live item, by section, with the current state. An item still marked unsure is left out (owner, 2026-11-24,
 * r-a655753a: "Anything still split stays out of the brief, but is kept in the app and records as unsure"): the readings
 * and the tie-break reading didn't agree on it, or on its last status change. Compaction repair keeps to the same items.
 */
export function live(root: string): { state: BucketItem | null; sections: { section: Section; items: BucketItem[] }[] } {
  const state = loadBucket(root, "current_state")[0] ?? null;
  return { state: state?.text ? state : null, sections: SECTIONS.map((section) => ({ section, items: loadBucket(root, section.bucket).filter((i) => section.live(i) && !i.unsure) })) };
}

/** The whole brief: every live item (the hook saves it to a file if it is past Claude Code's limit). */
export function fullBrief(root: string, session = ""): { text: string; shown: string[] } {
  const { state, sections } = live(root);
  const shown: string[] = state ? [`state:${state.text}`] : [];
  if (!state && sections.every((s) => !s.items.length)) return { text: "", shown };
  const text = [
    HEADER,
    ...(state ? [stateLine(state)] : []),
    ...sections.filter((s) => s.items.length).flatMap((s) => lines(s.section, s.items, session)),
  ].join("\n");
  for (const s of sections) shown.push(...s.items.map((i) => shownKey(s.section, i)));
  return { text, shown };
}

/**
 * The items a brief this session showed that are no longer live, each with what it is now (2026-11-24: the brief before
 * each owner message only added items, so a problem fixed or a task put off since stayed live in the agent's context).
 * One listed again under another heading (a task deferred) is said there instead.
 */
function noLongerLive(root: string, shown: Set<string>, now: Set<string>, relisted: Set<string>): string[] {
  const byId = new Map<string, { i: BucketItem; bucket: string }>();
  for (const bucket of new Set(SECTIONS.map((s) => s.bucket))) for (const i of loadBucket(root, bucket)) byId.set(i.id, { i, bucket });
  const out: string[] = [];
  const said = new Set<string>();
  for (const key of shown) {
    if (key.startsWith("state:") || now.has(key)) continue;
    const id = key.slice(key.indexOf(":") + 1);
    if (relisted.has(id) || said.has(id)) continue;
    said.add(id);
    const found = byId.get(id);
    const i = found?.i;
    const stillLive = !!found && SECTIONS.some((s) => s.bucket === found.bucket && s.live(found.i));
    const what = !i ? "no longer on record" : stillLive && i.unsure ? `now unsure: ${i.unsure}; kept out of the brief` : `now ${i.status || "settled"}`;
    out.push(`- ${i?.text ?? id} [${id}] (${what})`);
  }
  return out;
}

/** What is live now but wasn't in the last brief this session, and what was in it but is no longer live. */
function newSince(root: string, shown: Set<string>, session: string): { text: string; shown: string[] } {
  const { state, sections } = live(root);
  const out: string[] = [];
  const now: string[] = [];
  const relisted = new Set<string>();
  if (state) {
    now.push(`state:${state.text}`);
    if (!shown.has(`state:${state.text}`)) out.push(stateLine(state));
  }
  for (const { section, items } of sections) {
    const fresh = items.filter((i) => !shown.has(shownKey(section, i)));
    now.push(...items.map((i) => shownKey(section, i)));
    for (const i of fresh) relisted.add(i.id);
    if (fresh.length) out.push(...lines(section, fresh, session));
  }
  const gone = noLongerLive(root, shown, new Set(now), relisted);
  const text = [
    ...(out.length ? [`New since Sieve's last brief:\n${out.join("\n")}`] : []),
    ...(gone.length ? [`No longer live since Sieve's last brief (settled, put off or in doubt: don't act on them as live):\n${gone.join("\n")}`] : []),
  ].join("\n\n");
  return { text, shown: now };
}

const briefFile = (folder: string) => join(folder, "brief.json");
const sessionOf = (folder: string) => basename(folder);

/** SessionStart: the whole brief. */
export function onStart(root: string, folder: string, now: string): string {
  const brief = fullBrief(root, sessionOf(folder));
  save(briefFile(folder), { at: now, shown: brief.shown });
  return brief.text;
}

/** Before each owner message: the whole brief if none was given this session, else only what is new. */
export function onPrompt(root: string, folder: string, now: string): string {
  const last = load<{ shown: string[] } | null>(briefFile(folder), null);
  if (!last) return onStart(root, folder, now);
  const brief = newSince(root, new Set(last.shown), sessionOf(folder));
  save(briefFile(folder), { at: now, shown: brief.shown });
  return brief.text;
}
