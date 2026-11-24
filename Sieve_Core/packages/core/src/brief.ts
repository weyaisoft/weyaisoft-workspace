/**
 * The brief (part 4 of the buckets and hook moments; owner, 2026-11-20). Before execution the agent gets what is
 * still live in the buckets: where things stand, the goals, open questions, current decisions with their reasons,
 * outstanding work, and what went wrong. The whole brief when a session starts (or before its first message if it
 * had none); before each later owner message only what is new since the last brief. Settled items (answered,
 * superseded, rejected, completed, dropped) are left out. Rules aren't repeated: Claude Code already loads the files.
 * Each section lists its items by who wrote them, each line with its session and date (see `lines` below). Items still
 * marked unsure (the readings of the pass, and the tie-break reading, didn't agree on them) are left out (see `live`).
 */
import { basename, join } from "node:path";
import { AUTHOR_LABEL, authorOf, type Author } from "./author.js";
import { loadBucket, type BucketItem } from "./reading.js";
import { load, save } from "./state.js";

const HEADER = "Sieve's brief (what is still live in this project, from its buckets):";

interface Section {
  title: string;
  bucket: string;
  live: (i: BucketItem) => boolean;
  ids: boolean;
}

const SECTIONS: Section[] = [
  // A goal filed before goals had statuses has "" and stays live; a dropped one doesn't (2026-11-22).
  { title: "Goals", bucket: "goals_requirements", live: (i) => i.status !== "dropped", ids: false },
  { title: "Open questions", bucket: "questions", live: (i) => i.status === "open" || i.status === "needs_revisiting", ids: true },
  { title: "Current decisions", bucket: "decisions", live: (i) => i.status === "current", ids: true },
  { title: "Outstanding work", bucket: "commitments_tasks", live: (i) => i.status === "outstanding", ids: true },
  { title: "What went wrong and was learned", bucket: "problems_corrections", live: () => true, ids: false },
];

/**
 * Who wrote what each line was filed from, and when (owner, 2026-11-23; docs/reference-faults.md group 1): each section
 * lists the owner's items apart from the agent's own, from what another agent or session relayed, from what the owner
 * pasted, and from items filed before Sieve kept who wrote them ("author not recorded", never shown as the owner's).
 * Each line says the session and the date it was said; an agent's choice the owner left to it cites the owner's words.
 */
const ORDER: (Author | "unknown")[] = ["owner", "agent", "relayed", "pasted", "unknown"];

const shortSession = (s: string) => (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ? s.slice(0, 8) : s);

function line(s: Section, i: BucketItem, session: string): string {
  const said = i.source?.said_at || i.source?.at || "";
  const when = [i.source?.session === session ? "this session" : i.source?.session ? `session ${shortSession(i.source.session)}` : "", said.slice(0, 10)].filter(Boolean).join(", ");
  const handed = i.delegation && authorOf(i) === "agent" ? `the owner left this choice to the agent: "${i.delegation.quote}"` : "";
  const meta = [handed, when].filter(Boolean).join("; ");
  return `- ${i.text}${i.reason ? ` (because ${i.reason})` : ""}${s.ids ? ` [${i.id}]` : ""}${meta ? ` (${meta})` : ""}`;
}

/** A section's lines, its items grouped by who wrote them, each group under its own heading. */
function lines(s: Section, items: BucketItem[], session: string): string[] {
  const out: string[] = [];
  for (const who of ORDER) {
    const mine = items.filter((i) => authorOf(i) === who);
    if (mine.length) out.push(`${s.title} (${AUTHOR_LABEL[who]}):`, ...mine.map((i) => line(s, i, session)));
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
  for (const s of sections) shown.push(...s.items.map((i) => i.id));
  return { text, shown };
}

/** What is live now but wasn't in the last brief this session. */
function newSince(root: string, shown: Set<string>, session: string): { text: string; shown: string[] } {
  const { state, sections } = live(root);
  const out: string[] = [];
  const now: string[] = [];
  if (state) {
    now.push(`state:${state.text}`);
    if (!shown.has(`state:${state.text}`)) out.push(stateLine(state));
  }
  for (const { section, items } of sections) {
    const fresh = items.filter((i) => !shown.has(i.id));
    now.push(...items.map((i) => i.id));
    if (fresh.length) out.push(...lines(section, fresh, session));
  }
  const text = out.length ? `New since Sieve's last brief:\n${out.join("\n")}` : "";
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
