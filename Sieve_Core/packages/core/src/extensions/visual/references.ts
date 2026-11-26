/**
 * References: how a screen should look, kept apart from how it looked (captures) and how it looks now (the latest
 * capture) (docs/design/visual-atlas.md §13).
 *
 * Kinds:
 * - capture: a capture promoted to reference, for named regions;
 * - image: a picture the owner pasted, matched to its screen and regions (§6); its bytes are read where they are and
 *   kept in the store only once the reference is approved (§16);
 * - mockup: an HTML mockup (its structure, rendered once when proposed) or a picture mockup; compared by structure and
 *   described, never by pixels: a mockup isn't a render;
 * - annotation: regions of a capture with the owner's words ("this should be blue").
 *
 * A reference's life, never written by the agent's words alone:
 * - proposed: `sieve visual reference add` records it, schema-checked, in references.jsonl;
 * - approved: only once the owner confirms a read-back with an item naming its id, confirmed after it was proposed
 *   (the read-back record, parts/readback.ts; the approval is the item's lasting r- id, ids.ts). The approval is
 *   written to the reference's event log the first time it is seen, so it stands when the session's folder is gone;
 * - withdrawn: the item that approved it was dropped or replaced (readback.itemStatuses) and no other approves it;
 * - replaced: a later reference naming it (`--replaces`) was approved; `replaced_by` names it;
 * - stale (shown, never dropped): a region it covers is gone or ambiguous (region identity, identity.ts), the screen's
 *   declared states changed, the screen isn't declared any more, or its mockup file changed. A stale reference counts
 *   for nothing until the owner's word replaces it.
 */
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../../config.js";
import { itemStatuses, type ItemStatus } from "../../parts/readback.js";
import type { Screen } from "./capture.js";
import { logEvents, readEvents as readVisualEvents, type VisualEvent } from "./events.js";
import { readIdentity } from "./identity.js";
import type { Region } from "./regions.js";
import { citedNow, cite, uncite } from "./retention.js";
import { putImage, visualDir } from "./store.js";

export const REFERENCE_SCHEMA = "sieve-visual-reference/1";
export const REFERENCE_EVENT_SCHEMA = "sieve-visual-reference-event/1";

export type RefKind = "capture" | "image" | "mockup" | "annotation";
export const KINDS: RefKind[] = ["capture", "image", "mockup", "annotation"];

export interface RefRegion {
  /** The region's lasting id (vr-…) on the screen at the reference's viewport. */
  id: string;
  /** Its key and box in the capture the reference was made from or matched to. */
  key: string;
  box: [number, number, number, number];
  /** For a picture: the region's box in the picture (its pixels), found by matching (look.ts). */
  in_picture?: [number, number, number, number];
}

export interface Reference {
  schema: string;
  id: string;
  at: string;
  kind: RefKind;
  screen: string;
  /** width x height @ scale, as the identity maps name it. */
  viewport: string;
  /** The capture it was made from (capture, annotation) or matched to (image, mockup); null for none. */
  capture: string | null;
  regions: RefRegion[];
  /** The screen's declared steps (their hash, as a capture's context records them) when it was proposed. */
  states: string;
  note?: string;
  replaces?: string;
  /** A picture (image, or a picture mockup): where it was read, its hash and size; never its bytes until approved. */
  picture?: { path: string; sha: string; width: number; height: number; scale?: number; how?: string };
  /** An HTML mockup: its file and hash; its structure is kept in references/<id>.json. */
  mockup_html?: { path: string; sha: string; regions: number };
}

export interface RefEvent {
  schema: string;
  ref: string;
  at: string;
  event: "approved" | "kept" | "not kept";
  item?: string;
  readback_at?: string;
  session?: string;
  /** The picture's hash, once kept in the store. */
  image?: string;
  why?: string;
}

const refsFile = (root: string) => join(visualDir(root), "references.jsonl");
const eventsFile = (root: string) => join(visualDir(root), "reference-events.jsonl");
export const mockupFile = (root: string, id: string) => join(visualDir(root), "references", `${id}.json`);

export const stepsHash = (screen: Pick<Screen, "steps">) => createHash("sha256").update(JSON.stringify(screen.steps ?? [])).digest("hex").slice(0, 16);
export const newRefId = () => `vref-${randomBytes(4).toString("hex")}`;

const isBox = (b: unknown) => Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === "number");

/** What is wrong with a reference record, by its schema; none when it is well formed. */
export function checkReference(v: unknown): string[] {
  const r = v as Partial<Reference> | null;
  if (!r || typeof r !== "object") return ["not an object"];
  const p: string[] = [];
  if (r.schema !== REFERENCE_SCHEMA) p.push(`schema is ${String(r.schema)}, expected ${REFERENCE_SCHEMA}`);
  if (typeof r.id !== "string" || !/^vref-[0-9a-f]{8}$/.test(r.id)) p.push(`id ${String(r.id)} isn't vref-<8 hex>`);
  for (const k of ["at", "screen", "viewport", "states"] as const) if (typeof r[k] !== "string" || !r[k]) p.push(`${k} missing`);
  if (!KINDS.includes(r.kind as RefKind)) p.push(`kind is ${String(r.kind)}`);
  if (r.capture !== null && typeof r.capture !== "string") p.push("capture is neither an id nor null");
  if (!Array.isArray(r.regions)) p.push("regions missing");
  else for (const g of r.regions) if (!g || !/^vr-[0-9a-f]{8}$/.test(String(g.id)) || typeof g.key !== "string" || !isBox(g.box) || (g.in_picture !== undefined && !isBox(g.in_picture))) p.push(`a region is malformed: ${JSON.stringify(g)}`);
  if (r.kind === "annotation" && !r.note) p.push("an annotation needs the owner's words (note)");
  if ((r.kind === "capture" || r.kind === "annotation") && !r.capture) p.push(`a ${r.kind} reference names its capture`);
  if (r.kind === "image" && !r.picture) p.push("an image reference names its picture");
  if (r.kind === "mockup" && !r.picture && !r.mockup_html) p.push("a mockup names its picture or HTML file");
  if (r.picture && (typeof r.picture.path !== "string" || !/^[0-9a-f]{64}$/.test(String(r.picture.sha)))) p.push("picture is malformed");
  if (r.mockup_html && (typeof r.mockup_html.path !== "string" || !/^[0-9a-f]{64}$/.test(String(r.mockup_html.sha)))) p.push("mockup_html is malformed");
  if (r.replaces !== undefined && !/^vref-[0-9a-f]{8}$/.test(String(r.replaces))) p.push(`replaces ${String(r.replaces)} isn't a reference id`);
  return p;
}

function checkEvent(v: unknown): string[] {
  const e = v as Partial<RefEvent> | null;
  if (!e || typeof e !== "object") return ["not an object"];
  const p: string[] = [];
  if (e.schema !== REFERENCE_EVENT_SCHEMA) p.push(`schema is ${String(e.schema)}`);
  if (typeof e.ref !== "string" || typeof e.at !== "string") p.push("ref or at missing");
  if (!["approved", "kept", "not kept"].includes(String(e.event))) p.push(`event is ${String(e.event)}`);
  if (e.event === "approved" && !/^r-[0-9a-f]{8}$/.test(String(e.item))) p.push("an approval names no read-back item");
  return p;
}

function readLines<T>(file: string, check: (v: unknown) => string[]): { items: T[]; bad: string[] } {
  if (!existsSync(file)) return { items: [], bad: [] };
  const items: T[] = [];
  const bad: string[] = [];
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .forEach((line, i) => {
      try {
        const v = JSON.parse(line) as T;
        const p = check(v);
        if (p.length) bad.push(`line ${i + 1}: ${p.join("; ")}`);
        else items.push(v);
      } catch {
        bad.push(`line ${i + 1}: not JSON`);
      }
    });
  return { items, bad };
}

/** Records a proposed reference; a malformed one is refused, not written. */
export function putReference(root: string, ref: Reference, mockupRegions?: Region[]): void {
  const p = checkReference(ref);
  if (p.length) throw new Error(`reference ${ref.id} not written: ${p.join("; ")}`);
  mkdirSync(visualDir(root), { recursive: true });
  if (mockupRegions) {
    mkdirSync(join(visualDir(root), "references"), { recursive: true });
    writeFileSync(mockupFile(root, ref.id), JSON.stringify(mockupRegions));
  }
  appendFileSync(refsFile(root), `${JSON.stringify(ref)}\n`);
}

export function readReferences(root: string): { refs: Reference[]; bad: string[] } {
  const { items, bad } = readLines<Reference>(refsFile(root), checkReference);
  return { refs: items, bad: bad.map((b) => `references.jsonl ${b}`) };
}

function readEvents(root: string): { events: RefEvent[]; bad: string[] } {
  const { items, bad } = readLines<RefEvent>(eventsFile(root), checkEvent);
  return { events: items, bad: bad.map((b) => `reference-events.jsonl ${b}`) };
}

function putEvent(root: string, e: Omit<RefEvent, "schema">): void {
  mkdirSync(visualDir(root), { recursive: true });
  appendFileSync(eventsFile(root), `${JSON.stringify({ schema: REFERENCE_EVENT_SCHEMA, ...e })}\n`);
}

/** Every confirmed read-back item in the state root, by session (each session folder's readback.json). */
export function allItems(config: Config, root: string): (ItemStatus & { session: string })[] {
  let sessions: string[] = [];
  try {
    sessions = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(root, d.name, "readback.json")))
      .map((d) => d.name);
  } catch {
    return [];
  }
  return sessions.flatMap((s) => itemStatuses(config, join(root, s)).map((i) => ({ ...i, session: s })));
}

export interface RefState {
  ref: Reference;
  status: "proposed" | "approved" | "withdrawn" | "replaced";
  /** The confirmed read-back item that approved it (its lasting id), and when that read-back was confirmed. */
  item?: string;
  approved_at?: string;
  /** Why its approval ended. */
  ended?: string;
  replaced_by?: string;
  /** Why it is stale; empty when it isn't. */
  stale: string[];
  /** The picture's hash in the store, once kept. */
  kept?: string;
  /** Why an approved picture couldn't be kept. */
  not_kept?: string;
}

/**
 * Every reference with where it stands now, from the read-back records (never from what the agent said), the
 * reference's own events, later references that replace it, and the identity maps and declared screens. Writes an
 * approval to the event log the first time it is seen, and keeps an approved picture's bytes in the store.
 */
export function referenceStates(config: Config, root: string, screens: Screen[], write = true): { states: RefState[]; bad: string[] } {
  const { refs, bad: badRefs } = readReferences(root);
  const { events, bad: badEvents } = readEvents(root);
  const items = refs.length ? allItems(config, root) : [];
  const states: RefState[] = refs.map((ref) => {
    const naming = items.filter((i) => i.text.includes(ref.id) && i.readback_at >= ref.at).sort((a, b) => a.readback_at.localeCompare(b.readback_at));
    const live = naming.find((i) => i.status === "approved");
    const logged = events.find((e) => e.ref === ref.id && e.event === "approved");
    const s: RefState = { ref, status: "proposed", stale: [] };
    if (live) {
      s.status = "approved";
      s.item = live.id;
      s.approved_at = live.readback_at;
      if (write && !events.some((e) => e.ref === ref.id && e.event === "approved" && e.item === live.id)) {
        const e = { ref: ref.id, at: new Date().toISOString(), event: "approved" as const, item: live.id, readback_at: live.readback_at, session: live.session };
        putEvent(root, e);
        events.push({ schema: REFERENCE_EVENT_SCHEMA, ...e });
      }
    } else if (naming.length) {
      const last = naming[naming.length - 1]!;
      s.status = "withdrawn";
      s.item = last.id;
      s.ended = `the read-back item that approved it (${last.id}) was ${last.status}${last.by ? ` by ${last.by}` : ""}${last.at ? ` at ${last.at}` : ""}`;
    } else if (logged) {
      // Approved earlier; its session's read-back record is no longer here, and nothing on record ended it.
      s.status = "approved";
      s.item = logged.item;
      s.approved_at = logged.readback_at;
    }
    return s;
  });
  for (const s of states) {
    if (s.status !== "approved") continue;
    const by = states.find((o) => o.status === "approved" && o.ref.replaces === s.ref.id);
    if (by) {
      s.status = "replaced";
      s.replaced_by = by.ref.id;
    }
  }
  for (const s of states) {
    s.stale = staleness(root, s.ref, screens);
    if (s.ref.picture && (s.status === "approved" || s.status === "replaced")) keepPicture(root, s, events, write);
  }
  if (write) afterStates(root, states);
  return { states, bad: [...badRefs, ...badEvents] };
}

/** Who cites a reference's capture (retention.ts): one citer per reference, so ending one ends no other. */
export const citer = (id: string) => `reference ${id}`;

/**
 * What part 5 leaves to whatever holds references (retention.ts, events.ts): an approved reference (stale or not) cites
 * the capture it was made from, so `sieve visual clean` keeps its image, and the citation ends when it is withdrawn or
 * replaced; a replacement and each new reason for staleness are logged in the event log, once.
 */
function afterStates(root: string, states: RefState[]): void {
  const cited = citedNow(root);
  for (const s of states) {
    const cap = s.ref.capture;
    if (!cap) continue;
    const open = (cited.get(cap) ?? []).some((c) => c.by === citer(s.ref.id));
    if (s.status === "approved" && !open) cite(root, cap, citer(s.ref.id), `${s.ref.id} approved by ${s.item ?? "?"}`, { screen: s.ref.screen, viewport: s.ref.viewport });
    else if ((s.status === "withdrawn" || s.status === "replaced") && open) uncite(root, cap, citer(s.ref.id), `${s.ref.id} ${s.status}${s.replaced_by ? ` by ${s.replaced_by}` : ""}`);
  }
  const { events } = readVisualEvents(root);
  const seen = (kind: VisualEvent["kind"], ref: string, extra: (e: VisualEvent) => boolean = () => true) => events.some((e) => e.kind === kind && e.detail.ref === ref && extra(e));
  const now = new Date().toISOString();
  const base = (s: RefState) => ({ v: 1, at: now, screen: s.ref.screen, viewport: s.ref.viewport, capture: s.ref.capture, commit: null, regions: s.ref.regions.map((g) => g.id) });
  const out: VisualEvent[] = [];
  for (const s of states) {
    if (s.status === "replaced" && !seen("reference_replaced", s.ref.id)) out.push({ ...base(s), kind: "reference_replaced", detail: { ref: s.ref.id, replaced_by: s.replaced_by, item: s.item } });
    if (s.status === "approved") for (const why of s.stale) if (!seen("reference_stale", s.ref.id, (e) => e.detail.why === why)) out.push({ ...base(s), kind: "reference_stale", detail: { ref: s.ref.id, why } });
  }
  logEvents(root, out);
}

/** Keeps an approved picture's bytes in the store (promoted: §16), once, if the file is still the one proposed. */
function keepPicture(root: string, s: RefState, events: RefEvent[], write: boolean): void {
  const done = events.find((e) => e.ref === s.ref.id && (e.event === "kept" || e.event === "not kept"));
  if (done) {
    if (done.event === "kept") s.kept = done.image;
    else s.not_kept = done.why;
    return;
  }
  if (!write) return;
  const pic = s.ref.picture!;
  let event: Omit<RefEvent, "schema">;
  try {
    const bytes = pictureBytes(pic.path);
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (sha !== pic.sha) event = { ref: s.ref.id, at: new Date().toISOString(), event: "not kept", why: `the file at ${pic.path} changed since the reference was proposed` };
    else event = { ref: s.ref.id, at: new Date().toISOString(), event: "kept", image: putImage(root, bytes) };
  } catch {
    event = { ref: s.ref.id, at: new Date().toISOString(), event: "not kept", why: `the file at ${pic.path} is gone` };
  }
  putEvent(root, event);
  events.push({ schema: REFERENCE_EVENT_SCHEMA, ...event });
  if (event.event === "kept") s.kept = event.image;
  else s.not_kept = event.why;
}

/**
 * A picture's bytes from where it is: a file, or `transcript:<file>#<n>`, the n-th picture (from 1) of the owner's
 * latest message with pictures in a Claude Code transcript (an `image` part, read in memory). Throws when it's gone.
 */
export function pictureBytes(path: string): Buffer {
  const m = /^transcript:(.+)#(\d+)$/.exec(path);
  if (!m) return readFileSync(path);
  const found = pastedPictures(m[1]!)[Number(m[2]) - 1];
  if (!found) throw new Error(`no picture ${m[2]} in the owner's latest message with pictures in ${m[1]}`);
  return found.bytes ?? readFileSync(found.path!);
}

/**
 * The pictures in the owner's latest message that has any, from a Claude Code transcript: each `image` part (decoded in
 * memory, never written), and each path T3 says it saved an attached image at.
 */
export function pastedPictures(transcript: string): { bytes?: Buffer; path?: string; media?: string; at: string }[] {
  if (!existsSync(transcript)) return [];
  const lines = readFileSync(transcript, "utf8").split("\n").filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    let e: { type?: string; timestamp?: string; message?: { role?: string; content?: unknown } };
    try {
      e = JSON.parse(lines[i]!);
    } catch {
      continue;
    }
    if (e.type !== "user" || e.message?.role !== "user") continue;
    const content = e.message.content;
    const parts = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? (content as { type?: string; text?: string; source?: { type?: string; media_type?: string; data?: string } }[]) : [];
    // A tool result isn't the owner's message.
    if (parts.some((p) => p.type === "tool_result")) continue;
    const out: { bytes?: Buffer; path?: string; media?: string; at: string }[] = [];
    const at = e.timestamp ?? "";
    for (const p of parts) {
      if (p.type === "image" && p.source?.type === "base64" && p.source.data) out.push({ bytes: Buffer.from(p.source.data, "base64"), media: p.source.media_type, at });
      if (p.type === "text" && p.text) for (const m of p.text.matchAll(/\[Attached image "[^"]*" is saved at: ([^\]\r\n]+?)\]/g)) out.push({ path: m[1]!.trim(), at });
    }
    if (out.length) return out;
  }
  return [];
}

/** Why a reference is stale now: its regions' identity broke, the screen's declared states changed, or its mockup did. */
export function staleness(root: string, ref: Reference, screens: Screen[]): string[] {
  const out: string[] = [];
  const screen = screens.find((x) => x.name === ref.screen);
  if (!screen) out.push(`the screen ${ref.screen} isn't declared any more`);
  else if (stepsHash(screen) !== ref.states) out.push(`the screen's declared states (its steps) changed since it was proposed`);
  let map;
  try {
    map = readIdentity(root, ref.screen, ref.viewport);
  } catch (error) {
    out.push(`its regions' identity can't be read: ${(error as Error).message}`);
    map = null;
  }
  if (map) {
    for (const g of ref.regions) {
      const e = map.ids[g.id];
      if (!e) out.push(`region ${g.id} isn't in the screen's identity map`);
      else if (e.status === "gone") out.push(`region ${g.id} (${g.key}) is gone${e.gone_at ? ` since ${e.gone_at}` : ""}`);
      else if (e.status === "ambiguous") out.push(`region ${g.id} (${g.key}) is ambiguous (split or copied${e.ambiguous_at ? ` at ${e.ambiguous_at}` : ""}): ${e.candidates?.join(", ") ?? ""}`);
    }
  }
  if (ref.mockup_html) {
    try {
      if (createHash("sha256").update(readFileSync(ref.mockup_html.path)).digest("hex") !== ref.mockup_html.sha) out.push(`the mockup file ${ref.mockup_html.path} changed since it was proposed`);
    } catch {
      // The mockup's structure is kept; the file itself being gone doesn't change what was proposed.
    }
  }
  return out;
}

/** A reference's state in one line. */
export function sayState(s: RefState): string {
  const r = s.ref;
  const what = `${r.id} ${r.kind} of ${r.screen} at ${r.viewport}, ${r.regions.length} region${r.regions.length === 1 ? "" : "s"}${r.capture ? `, from ${r.capture}` : ""}${r.picture ? `, picture ${r.picture.path}` : ""}${r.mockup_html ? `, mockup ${r.mockup_html.path}` : ""}${r.note ? `, note "${r.note}"` : ""}${r.replaces ? `, replaces ${r.replaces}` : ""}`;
  const status =
    s.status === "proposed"
      ? `proposed ${r.at}: not approved, so it counts for nothing until the owner confirms a read-back with an item naming ${r.id}`
      : s.status === "approved"
        ? `approved by read-back item ${s.item} (confirmed ${s.approved_at ?? "earlier"})`
        : s.status === "replaced"
          ? `replaced by ${s.replaced_by} (approved by ${s.item})`
          : `withdrawn: ${s.ended}`;
  const stale = s.stale.length ? `; STALE, shown and not used until the owner's word replaces it: ${s.stale.join("; ")}` : "";
  const kept = s.kept ? `; picture kept in the store (${s.kept.slice(0, 12)})` : s.not_kept ? `; picture not kept: ${s.not_kept}` : "";
  return `${what}: ${status}${stale}${kept}`;
}
