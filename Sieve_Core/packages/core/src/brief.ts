/**
 * The brief (part 4 of the buckets and hook moments; owner, 2026-11-20). Before execution the agent gets what is
 * still live in the buckets: where things stand, the goals, open questions, current decisions with their reasons,
 * outstanding work, and what went wrong. The whole brief when a session starts (or before its first message if it
 * had none); before each later owner message only what is new since the last brief. Settled items (answered,
 * superseded, rejected, completed, dropped) are left out. Rules aren't repeated: Claude Code already loads the files.
 */
import { join } from "node:path";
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

const line = (s: Section, i: BucketItem) => `- ${i.text}${i.reason ? ` (because ${i.reason})` : ""}${s.ids ? ` [${i.id}]` : ""}`;

/** Every live item, by section, with the current state. */
export function live(root: string): { state: BucketItem | null; sections: { section: Section; items: BucketItem[] }[] } {
  const state = loadBucket(root, "current_state")[0] ?? null;
  return { state: state?.text ? state : null, sections: SECTIONS.map((section) => ({ section, items: loadBucket(root, section.bucket).filter(section.live) })) };
}

/** The whole brief: every live item (the hook saves it to a file if it is past Claude Code's limit). */
export function fullBrief(root: string): { text: string; shown: string[] } {
  const { state, sections } = live(root);
  const shown: string[] = state ? [`state:${state.text}`] : [];
  if (!state && sections.every((s) => !s.items.length)) return { text: "", shown };
  const text = [
    HEADER,
    ...(state ? [`Where things stand: ${state.text}`] : []),
    ...sections.filter((s) => s.items.length).flatMap((s) => [`${s.section.title}:`, ...s.items.map((i) => line(s.section, i))]),
  ].join("\n");
  for (const s of sections) shown.push(...s.items.map((i) => i.id));
  return { text, shown };
}

/** What is live now but wasn't in the last brief this session. */
function newSince(root: string, shown: Set<string>): { text: string; shown: string[] } {
  const { state, sections } = live(root);
  const lines: string[] = [];
  const now: string[] = [];
  if (state) {
    now.push(`state:${state.text}`);
    if (!shown.has(`state:${state.text}`)) lines.push(`Where things stand: ${state.text}`);
  }
  for (const { section, items } of sections) {
    const fresh = items.filter((i) => !shown.has(i.id));
    now.push(...items.map((i) => i.id));
    if (fresh.length) lines.push(`${section.title}:`, ...fresh.map((i) => line(section, i)));
  }
  const text = lines.length ? `New since Sieve's last brief:\n${lines.join("\n")}` : "";
  return { text, shown: now };
}

const briefFile = (folder: string) => join(folder, "brief.json");

/** SessionStart: the whole brief. */
export function onStart(root: string, folder: string, now: string): string {
  const brief = fullBrief(root);
  save(briefFile(folder), { at: now, shown: brief.shown });
  return brief.text;
}

/** Before each owner message: the whole brief if none was given this session, else only what is new. */
export function onPrompt(root: string, folder: string, now: string): string {
  const last = load<{ shown: string[] } | null>(briefFile(folder), null);
  if (!last) return onStart(root, folder, now);
  const brief = newSince(root, new Set(last.shown));
  save(briefFile(folder), { at: now, shown: brief.shown });
  return brief.text;
}
