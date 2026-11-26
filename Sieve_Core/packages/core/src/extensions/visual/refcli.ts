/**
 * The commands for references and pasted pictures (docs/design/visual-atlas.md §§6, 13):
 * - `sieve visual reference add <capture | picture | mockup.html> [--kind k] [--screen s] [--regions all|id,…]
 *   [--note words] [--replaces vref-…] [--at x,y]`: records a proposed reference; it counts once the owner confirms a
 *   read-back naming it;
 * - `sieve visual references [screen]`: every reference and where it stands;
 * - `sieve visual compare <screen>`: the latest capture against the screen's open references (intent.ts);
 * - `sieve visual look <picture> [--at x,y] [--screen s]`, or `look --from <transcript.jsonl>` / `--session <id>` for
 *   the owner's latest pasted picture: which screen and region, answered with the region's record (look.ts).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { findTranscript } from "../../decision-work.js";
import type { CommandContext } from "../../extensions.js";
import { settings, type Screen } from "./capture.js";
import { readIdentity } from "./identity.js";
import { intentReport } from "./intent.js";
import { decide, latestTargets, matchPicture, readPicture, toPicture, type Candidate, type LookAnswer } from "./look.js";
import { mockupRegions } from "./mockup.js";
import type { Region } from "./regions.js";
import { newRefId, pastedPictures, putReference, readReferences, referenceStates, sayState, stepsHash, type RefKind, type RefRegion, type Reference } from "./references.js";
import { idsFor, viewportOf } from "./report.js";
import { readCaptures, readRegions, type Capture } from "./store.js";

/** `--name value` flags and the rest, in order. */
export function parseFlags(args: string[]): { rest: string[]; flags: Record<string, string> } {
  const rest: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--")) flags[a.slice(2)] = args[i + 1] ?? "";
    if (a.startsWith("--")) i++;
    else rest.push(a);
  }
  return { rest, flags };
}

const point = (v: string | undefined): [number, number] | undefined => {
  const m = v ? /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2])] : undefined;
};

const describe = (r: Region) => [r.tag, r.role && r.role !== r.tag ? r.role : "", r.name ? `"${r.name.slice(0, 50)}"` : r.text ? `"${r.text.slice(0, 50)}"` : ""].filter(Boolean).join(" ");

/** Ids of every capture of a screen at a viewport, given in order (identity.ts keeps them). */
function idsOf(root: string, c: Capture, all: Capture[]): Record<string, string> {
  return idsFor(root, c.screen, viewportOf(c), all).ids[c.id] ?? {};
}

/** The regions named by `--regions` (all, or ids or keys), as reference regions of capture `c`. */
function pickRegions(spec: string | undefined, regions: Region[], ids: Record<string, string>): RefRegion[] | string {
  const keyed = Object.entries(ids);
  const boxOf = (key: string) => {
    const i = keyed.findIndex(([k]) => k === key);
    return i >= 0 ? regions[i]!.box : null;
  };
  const wanted = !spec || spec === "all" ? keyed.map(([k]) => k) : spec.split(",").map((s) => s.trim()).filter(Boolean);
  const out: RefRegion[] = [];
  for (const w of wanted) {
    const hit = keyed.find(([k, id]) => k === w || id === w);
    if (!hit) return `no region ${w} in that capture (\`sieve visual regions <capture>\` lists them)`;
    out.push({ id: hit[1], key: hit[0], box: boxOf(hit[0])! });
  }
  return out;
}

const candidatesLine = (cs: Candidate[]) =>
  cs
    .slice(0, 4)
    .map((c) => `${c.screen} (${c.capture.id}, weight ${c.score.toFixed(2)}, ${c.hits.length} landmarks found, scale ${c.scale})`)
    .join("; ");

export async function referenceAdd(args: string[], ctx: CommandContext): Promise<number> {
  const { rest, flags } = parseFlags(args);
  const src = rest[0];
  if (!src) {
    ctx.print("usage: sieve visual reference add <capture | picture.png | mockup.html | transcript> [--kind capture|annotation|image|mockup] [--screen s] [--regions all|vr-…,…] [--note words] [--replaces vref-…] [--at x,y]");
    return 2;
  }
  const s = settings(ctx.config);
  const { captures } = readCaptures(ctx.root);
  const { refs } = readReferences(ctx.root);
  if (flags.replaces && !refs.some((r) => r.id === flags.replaces)) {
    ctx.print(`sieve visual reference add: no reference ${flags.replaces} on record to replace.`);
    return 1;
  }
  const isCapture = /^cap-[0-9a-f]{8}$/.test(src);
  const kind = (flags.kind as RefKind | undefined) ?? (isCapture ? (flags.note ? "annotation" : "capture") : /\.html?$/i.test(src) ? "mockup" : "image");
  if (!["capture", "annotation", "image", "mockup"].includes(kind)) {
    ctx.print(`sieve visual reference add: no kind ${kind}; one of capture, annotation, image, mockup.`);
    return 2;
  }
  if (kind === "annotation" && !flags.note) {
    ctx.print("sieve visual reference add: an annotation needs the owner's words: --note \"…\".");
    return 2;
  }
  const declared = (name: string): Screen | undefined => s.screens.find((x) => x.name === name);
  const base = { schema: "sieve-visual-reference/1", id: newRefId(), at: new Date().toISOString(), kind, ...(flags.note ? { note: flags.note } : {}), ...(flags.replaces ? { replaces: flags.replaces } : {}) };
  let ref: Reference;
  let mock: Region[] | undefined;
  if (kind === "capture" || kind === "annotation") {
    const cap = captures.find((c) => c.id === src);
    if (!cap) {
      ctx.print(`sieve visual reference add: no capture ${src} on record (\`sieve visual captures\` lists them).`);
      return 1;
    }
    const screen = declared(cap.screen);
    if (!screen) {
      ctx.print(`sieve visual reference add: ${cap.screen} isn't a declared screen any more.`);
      return 1;
    }
    const regions = readRegions(ctx.root, cap.id);
    if (!regions) {
      ctx.print(`sieve visual reference add: the regions of ${cap.id} aren't kept.`);
      return 1;
    }
    const picked = pickRegions(flags.regions, regions, idsOf(ctx.root, cap, captures));
    if (typeof picked === "string") {
      ctx.print(`sieve visual reference add: ${picked}.`);
      return 1;
    }
    ref = { ...base, screen: cap.screen, viewport: viewportOf(cap), capture: cap.id, regions: picked, states: stepsHash(screen) };
  } else if (kind === "mockup" && /\.html?$/i.test(src)) {
    const screen = flags.screen ? declared(flags.screen) : undefined;
    const latest = screen ? captures.filter((c) => c.screen === screen.name).at(-1) : undefined;
    if (!screen || !latest) {
      ctx.print(`sieve visual reference add: an HTML mockup names its screen (--screen), and the screen needs a capture to name its regions${flags.screen ? `: ${flags.screen} ${screen ? "has no capture" : "isn't declared"}` : ""}.`);
      return 1;
    }
    const regions = readRegions(ctx.root, latest.id);
    if (!regions) {
      ctx.print(`sieve visual reference add: the regions of ${latest.id} aren't kept.`);
      return 1;
    }
    const picked = pickRegions(flags.regions, regions, idsOf(ctx.root, latest, captures));
    if (typeof picked === "string") {
      ctx.print(`sieve visual reference add: ${picked}.`);
      return 1;
    }
    const file = resolve(src);
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
      mock = await mockupRegions(ctx.config, file, latest.context.viewport, latest.context.color_scheme);
    } catch (error) {
      ctx.print(`sieve visual reference add: the mockup ${file} can't be read or rendered: ${(error as Error).message}`);
      return 1;
    }
    ref = { ...base, screen: screen.name, viewport: viewportOf(latest), capture: latest.id, regions: picked, states: stepsHash(screen), mockup_html: { path: file, sha: createHash("sha256").update(bytes).digest("hex"), regions: mock.length } };
  } else {
    const path = src.startsWith("transcript:") ? src : resolve(src);
    let picture;
    try {
      picture = readPicture(path);
    } catch (error) {
      ctx.print(`sieve visual reference add: the picture can't be read: ${(error as Error).message}`);
      return 1;
    }
    const targets = latestTargets(ctx.root, captures, flags.screen);
    const cands = matchPicture(picture.image, targets);
    const answer = decide(picture.image, cands, (c) => readRegions(ctx.root, c.id) ?? [], point(flags.at));
    if (!answer.best || (!answer.sure && !flags.screen)) {
      ctx.print(`sieve visual reference add: not sure which screen the picture shows (${answer.why}); name it with --screen.${cands.length ? ` Candidates: ${candidatesLine(cands)}.` : ""}`);
      return 1;
    }
    if (!answer.sure) {
      ctx.print(`sieve visual reference add: the picture couldn't be placed on ${flags.screen}: ${answer.why}.`);
      return 1;
    }
    const cap = answer.best.capture;
    const screen = declared(cap.screen);
    const regions = readRegions(ctx.root, cap.id) ?? [];
    if (!screen) {
      ctx.print(`sieve visual reference add: ${cap.screen} isn't a declared screen any more.`);
      return 1;
    }
    const ids = idsOf(ctx.root, cap, captures);
    const picked = flags.regions ? pickRegions(flags.regions, regions, ids) : answer.region ? [{ id: ids[answer.region.key]!, key: answer.region.key, box: answer.region.region.box }] : "no region was found in the picture; name them with --regions";
    if (typeof picked === "string") {
      ctx.print(`sieve visual reference add: ${picked}.`);
      return 1;
    }
    const sc = cap.context.viewport.scale;
    for (const g of picked) g.in_picture = toPicture(answer.best, [g.box[0] * sc, g.box[1] * sc, g.box[2] * sc, g.box[3] * sc]).map((v) => Math.round(v)) as [number, number, number, number];
    ref = {
      ...base,
      screen: cap.screen,
      viewport: viewportOf(cap),
      capture: cap.id,
      regions: picked,
      states: stepsHash(screen),
      picture: { path, sha: createHash("sha256").update(picture.bytes).digest("hex"), width: picture.image.width, height: picture.image.height, scale: Math.round(answer.best.scale * sc * 1000) / 1000, how: `matched to ${cap.id}: ${answer.why}` },
    };
  }
  try {
    putReference(ctx.root, ref, mock);
  } catch (error) {
    ctx.print(`sieve visual reference add: ${(error as Error).message}`);
    return 1;
  }
  ctx.print(`${ref.id} proposed: a ${ref.kind} reference for ${ref.screen} at ${ref.viewport}, ${ref.regions.length} region${ref.regions.length === 1 ? "" : "s"} (${ref.regions.slice(0, 5).map((g) => g.id).join(", ")}${ref.regions.length > 5 ? ", …" : ""})${ref.picture ? `; the picture stays where it is (${ref.picture.path}) and is kept in Sieve's store only once approved` : ""}.`);
  ctx.print(`It counts for nothing until the owner confirms a read-back with an item naming ${ref.id}, for example: "1. Approve ${ref.id} as how ${ref.screen} should look${ref.note ? ` ("${ref.note}")` : ""}."`);
  return 0;
}

export function referencesList(args: string[], ctx: CommandContext): number {
  const s = settings(ctx.config);
  const { captures } = readCaptures(ctx.root);
  const { refs } = readReferences(ctx.root);
  const screen = args[0];
  // Region ids followed to the latest captures first, so staleness is judged now.
  for (const key of new Set(refs.filter((r) => !screen || r.screen === screen).map((r) => `${r.screen}\0${r.viewport}`))) {
    const [sc, vp] = key.split("\0") as [string, string];
    idsFor(ctx.root, sc, vp, captures);
  }
  const { states, bad } = referenceStates(ctx.config, ctx.root, s.screens);
  const shown = states.filter((x) => !screen || x.ref.screen === screen);
  for (const st of shown) ctx.print(sayState(st));
  if (!shown.length) ctx.print(`No references on record${screen ? ` for ${screen}` : ""}: no approved appearance is on record for any region.`);
  if (bad.length) ctx.print(`Records that fail their schema (not used): ${bad.join("; ")}`);
  return bad.length ? 1 : 0;
}

export function compareCmd(args: string[], ctx: CommandContext): number {
  if (!args[0]) {
    ctx.print("usage: sieve visual compare <screen> [capture]");
    return 2;
  }
  const r = intentReport(ctx.config, ctx.root, args[0], args[1]);
  for (const l of r.lines) ctx.print(l);
  return r.capture ? 0 : 1;
}

/** The record of a region: its lasting id and how it continued, and the references on it. */
function regionRecord(ctx: CommandContext, answer: LookAnswer, captures: Capture[]): string[] {
  if (!answer.best || !answer.region) return [];
  const cap = answer.best.capture;
  const ids = idsOf(ctx.root, cap, captures);
  const id = ids[answer.region.key];
  const lines = [`Region: ${id ?? "no id"} ${describe(answer.region.region)} at ${answer.region.key}, box ${answer.region.region.box.map(Math.round).join(",")} in ${cap.id} (${answer.region.how}); in the picture about ${answer.region.in_picture.map(Math.round).join(",")}.`];
  if (id) {
    const e = readIdentity(ctx.root, cap.screen, viewportOf(cap)).ids[id];
    if (e) lines.push(`  First seen in ${e.first}, last in ${e.last}${e.status !== "region" ? `, ${e.status}` : ""}.`);
    const { states } = referenceStates(ctx.config, ctx.root, settings(ctx.config).screens, false);
    const on = states.filter((st) => st.ref.screen === cap.screen && st.ref.regions.some((g) => g.id === id));
    if (on.length) for (const st of on) lines.push(`  Reference: ${sayState(st)}`);
    else lines.push("  No approved appearance on record for it (no reference covers it).");
  }
  return lines;
}

export function lookCmd(args: string[], ctx: CommandContext): number {
  const { rest, flags } = parseFlags(args);
  const pictures: string[] = [];
  if (flags.from || flags.session) {
    const transcript = flags.from || findTranscript(flags.session!);
    if (!transcript) {
      ctx.print(`sieve visual look: no transcript found for session ${flags.session}.`);
      return 1;
    }
    const found = pastedPictures(transcript);
    if (!found.length) {
      ctx.print(`sieve visual look: no pasted picture in the owner's messages in ${transcript}.`);
      return 1;
    }
    found.forEach((p, i) => pictures.push(p.path ?? `transcript:${transcript}#${i + 1}`));
  } else if (rest[0]) pictures.push(rest[0].startsWith("transcript:") ? rest[0] : resolve(rest[0]));
  else {
    ctx.print("usage: sieve visual look <picture.png> [--at x,y] [--screen s] | look --from <transcript.jsonl> | look --session <id>");
    return 2;
  }
  const { captures } = readCaptures(ctx.root);
  const targets = latestTargets(ctx.root, captures, flags.screen);
  if (!targets.length) {
    ctx.print(`sieve visual look: no captures${flags.screen ? ` of ${flags.screen}` : ""} with their pictures and regions to match against; take them with \`sieve visual capture\`.`);
    return 1;
  }
  let code = 0;
  for (const path of pictures) {
    let picture;
    try {
      picture = readPicture(path);
    } catch (error) {
      ctx.print(`${path}: can't be read: ${(error as Error).message}`);
      code = 1;
      continue;
    }
    const started = Date.now();
    const cands = matchPicture(picture.image, targets);
    const answer = decide(picture.image, cands, (c) => readRegions(ctx.root, c.id) ?? [], point(flags.at));
    ctx.print(`${path} (${picture.image.width}x${picture.image.height}, matched in ${Date.now() - started} ms, kept nowhere by Sieve):`);
    if (!answer.best) {
      ctx.print(`  Not one of the declared screens as last captured: ${answer.why}.`);
      continue;
    }
    if (answer.sure) ctx.print(`  Screen: ${answer.best.screen}, as in ${answer.best.capture.id} (${viewportOf(answer.best.capture)}): ${answer.why}.`);
    else ctx.print(`  Not sure which screen: ${answer.why}. Candidates: ${candidatesLine(cands.filter((c) => c.score > 0))}.`);
    const record = regionRecord(ctx, answer, captures);
    if (answer.sure) for (const l of record) ctx.print(`  ${l}`);
    else if (record.length) ctx.print(`  If it is ${answer.best.screen} (not sure): ${record[0]}`);
  }
  return code;
}
