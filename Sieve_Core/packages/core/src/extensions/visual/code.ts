/**
 * Region -> code (docs/design/visual-atlas.md §1 rows "Region -> code" and "Where React records the source", §9 V2):
 * each region's source location (written onto its element by Sieve's build step, or recorded by React 18's development
 * build), read against the file **at the capture's own commit** (not the main checkout's file now), gives the SemAtlas
 * units whose span holds its line: the code that draws it. With no source location, guesses by text and class name,
 * always labelled guesses (V2's baseline).
 *
 * Also the look-and-feel decisions linked to regions (`sieve visual govern`): kept in the extension's own record
 * (governed.jsonl) and, through the core's linkNamed, as SemAtlas links from the code drawing each region to the
 * decision, so `sieve governs` and the context before an edit show them as any other link.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadLinks, unitsHere, type AtlasMap } from "../../atlas/index.js";
import type { Config } from "../../config.js";
import { governs, mapFor } from "../../parts/atlas.js";
import { linkNamed, namedReasons, type Change } from "../../parts/changes.js";
import { loadBucket } from "../../reading.js";
import { settings, type Screen } from "./capture.js";
import { keysOf } from "./identity.js";
import { parseSource } from "./paths.js";
import type { Region } from "./regions.js";
import { describe, idsFor, viewportOf } from "./report.js";
import { readCaptures, readRegions, visualDir, type Capture } from "./store.js";

const git = (project: string, args: string[]): string | null => {
  try {
    return execFileSync("git", ["-C", project, ...args], { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 30 });
  } catch {
    return null;
  }
};

/** A file's text at a commit (relative to the project), or null when the commit doesn't have it. */
export function textAt(project: string, commit: string, file: string): string | null {
  return git(project, ["show", `${commit}:./${file}`]);
}

export interface CodeUnit {
  id: string;
  kind: string;
  name: string;
  span: [number, number];
}

/** A region's tie to its code: where it is drawn, and the units holding that line there, innermost first. */
export interface CodeLink {
  file: string;
  line: number;
  col?: number;
  by: "build" | "react";
  /** Read at the capture's commit, or in the file on disk (the capture recorded no commit, or the commit lacks it). */
  read: "commit" | "disk" | "missing";
  units: CodeUnit[];
}

const codeFile = (root: string, capture: string) => join(visualDir(root), "code", `${capture}.json`);

/**
 * Each region's code link in one capture, by region key. Kept per capture once SemAtlas's map gave units (a capture's
 * commit doesn't change), so a hook reads it rather than asking git again. With no map, links carry no units.
 */
export function codeLinks(project: string, root: string, capture: Capture, regions: Region[], map: AtlasMap | null): Record<string, CodeLink> {
  const file = codeFile(root, capture.id);
  if (existsSync(file)) {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Record<string, CodeLink>;
    } catch {
      // rebuilt below
    }
  }
  const texts = new Map<string, { text: string | null; read: CodeLink["read"] }>();
  const textOf = (path: string) => {
    if (!texts.has(path)) {
      const atCommit = capture.context.commit ? textAt(project, capture.context.commit, path) : null;
      if (atCommit !== null) texts.set(path, { text: atCommit, read: "commit" });
      else {
        const disk = resolve(project, path);
        texts.set(path, existsSync(disk) ? { text: readFileSync(disk, "utf8"), read: "disk" } : { text: null, read: "missing" });
      }
    }
    return texts.get(path)!;
  };
  const out: Record<string, CodeLink> = {};
  const keys = keysOf(regions);
  regions.forEach((r, i) => {
    if (!r.source) return;
    const s = parseSource(r.source);
    if (!s) return;
    const { text, read } = textOf(s.path);
    const units: CodeUnit[] = [];
    if (map && text !== null) {
      for (const u of unitsHere(map, s.path, text).units) if (u.span[0] <= s.line && u.span[1] >= s.line) for (const id of u.ids) units.push({ id, kind: u.kind, name: u.name, span: u.span });
      units.sort((a, b) => a.span[1] - a.span[0] - (b.span[1] - b.span[0]));
    }
    out[keys[i]!] = { file: s.path, line: s.line, ...(s.col !== undefined ? { col: s.col } : {}), by: r.source_by ?? "build", read, units };
  });
  if (map) {
    mkdirSync(join(visualDir(root), "code"), { recursive: true });
    writeFileSync(file, JSON.stringify(out));
  }
  return out;
}

export interface Located {
  capture: Capture;
  key: string;
  region: Region;
  regions: Region[];
  /** Region ids in that capture, by key. */
  ids: Record<string, string>;
}

/** Screen@viewport groups of captures, each with its ids given (oldest first). */
function groups(root: string, captures: Capture[]): { screen: string; viewport: string; caps: Capture[]; ids: Record<string, Record<string, string>> }[] {
  const by = new Map<string, Capture[]>();
  for (const c of captures) by.set(`${c.screen}\0${viewportOf(c)}`, [...(by.get(`${c.screen}\0${viewportOf(c)}`) ?? []), c]);
  return [...by.entries()].map(([k, caps]) => {
    const [screen, viewport] = k.split("\0") as [string, string];
    return { screen, viewport, caps, ids: idsFor(root, screen, viewport, captures).ids };
  });
}

/** The newest capture holding a region id. */
export function findRegion(root: string, id: string): Located | null {
  const { captures } = readCaptures(root);
  let best: Located | null = null;
  for (const g of groups(root, captures)) {
    for (const c of [...g.caps].reverse()) {
      const ids = g.ids[c.id];
      const key = ids && Object.keys(ids).find((k) => ids[k] === id);
      if (!key) continue;
      const regions = readRegions(root, c.id);
      const region = regions?.[keysOf(regions).indexOf(key)];
      if (regions && region && (!best || c.at > best.capture.at)) best = { capture: c, key, region, regions, ids };
      break;
    }
  }
  return best;
}

/** The newest capture of each declared screen at each viewport, with its regions and ids. */
export function latestCaptures(config: Config, root: string): { capture: Capture; regions: Region[]; ids: Record<string, string> }[] {
  const declared = new Set(settings(config).screens.map((s) => s.name));
  const { captures } = readCaptures(root);
  const out: { capture: Capture; regions: Region[]; ids: Record<string, string> }[] = [];
  for (const g of groups(root, captures.filter((c) => declared.has(c.screen)))) {
    const last = g.caps[g.caps.length - 1]!;
    const regions = readRegions(root, last.id);
    if (regions && g.ids[last.id]) out.push({ capture: last, regions, ids: g.ids[last.id]! });
  }
  return out;
}

// ------------------------------------------------------------------------------------------ decisions on regions

export interface Governed {
  at: string;
  decision: string;
  text: string;
  regions: { id: string; screen: string; viewport: string; capture: string; units: string[] }[];
  /** The change id SemAtlas's links were made under (none: no region's code was known). */
  change: string;
  links: number;
  by: string;
}

const governedFile = (root: string) => join(visualDir(root), "governed.jsonl");

export function readGoverned(root: string): Governed[] {
  const file = governedFile(root);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        const g = JSON.parse(l) as Governed;
        return typeof g.decision === "string" && Array.isArray(g.regions) ? [g] : [];
      } catch {
        return [];
      }
    });
}

/** The decisions linked to a region, each with its words and status now (the Decisions bucket), oldest link first. */
export function decisionsOn(root: string, regionId: string, links: Record<string, { item: string }[]> | null = null, units: string[] = []): { id: string; text: string; status: string; at?: string; via: "region" | "code" }[] {
  const bucket = loadBucket(root, "decisions");
  const out: { id: string; text: string; status: string; at?: string; via: "region" | "code" }[] = [];
  const add = (id: string, via: "region" | "code", at?: string, text?: string) => {
    if (out.some((o) => o.id === id)) return;
    const d = bucket.find((b) => b.id.toLowerCase() === id.toLowerCase());
    out.push({ id, text: d?.text ?? text ?? "(not in the Decisions bucket)", status: d?.status ?? "not on record", ...(at ? { at } : {}), via });
  };
  for (const g of readGoverned(root)) if (g.regions.some((r) => r.id === regionId)) add(g.decision, "region", g.at, g.text);
  if (links) for (const u of units) for (const l of links[u] ?? []) if (/^d-/i.test(l.item)) add(l.item, "code");
  return out;
}

const short = (s: string | null) => (s ? s.slice(0, 8) : "none");

/** `sieve visual govern <decision> <region ...>`: links a look-and-feel decision to regions and the code drawing them. */
export function govern(config: Config, project: string, root: string, decision: string, regionIds: string[], now = new Date().toISOString()): { lines: string[]; code: number } {
  if (!decision || !regionIds.length) return { lines: ["usage: sieve visual govern <decision id> <region id ...>"], code: 2 };
  const found: Located[] = [];
  for (const id of regionIds) {
    const at = findRegion(root, id);
    if (!at) return { lines: [`sieve visual govern: no capture on record has region ${id} (\`sieve visual regions <capture>\` lists a capture's regions). Nothing recorded.`], code: 1 };
    found.push(at);
  }
  const folder = join(visualDir(root), "govern");
  const named = namedReasons(config, root, folder, decision, undefined, { decisions: true }).items.filter((i) => i.kind === "decision");
  if (named.length !== 1) {
    const note = namedReasons(config, root, folder, decision, undefined, { decisions: true }).note;
    return { lines: [`sieve visual govern: ${note ?? `"${decision}" names no current decision`}. Nothing recorded.`], code: 1 };
  }
  const d = named[0]!;
  const { map } = mapFor(project, root, now, config);
  const units = new Map<string, { id: string; kind: string; name: string; path: string }>();
  const regions = found.map((f) => {
    const link = codeLinks(project, root, f.capture, f.regions, map)[f.key];
    const inner = link?.units[0];
    if (inner && link) units.set(inner.id, { id: inner.id, kind: inner.kind, name: inner.name, path: link.file });
    return { id: f.ids[f.key]!, screen: f.capture.screen, viewport: viewportOf(f.capture), capture: f.capture.id, units: inner ? [inner.id] : [] };
  });
  const change = `vg-${randomBytes(4).toString("hex")}`;
  let links = 0;
  if (units.size) {
    const c: Change = { at: now, session: "visual", id: change, tool: "sieve visual govern", ok: true, input: `govern ${d.id} ${regionIds.join(" ")}`, before: "", after: "", files: [], diff: "", units: [...units.values()] };
    links = linkNamed(config, root, folder, c, d.id!).items.length ? units.size : 0;
  }
  const record: Governed = { at: now, decision: d.id!, text: d.text, regions, change, links, by: "sieve visual govern" };
  mkdirSync(visualDir(root), { recursive: true });
  appendFileSync(governedFile(root), `${JSON.stringify(record)}\n`);
  const code = [...units.values()].map((u) => `${u.kind} ${u.name}`);
  return {
    lines: [
      `Linked decision ${d.id} ("${d.text}") to ${regions.map((r) => r.id).join(", ")}${code.length ? `, and to the code drawing ${regions.length === 1 ? "it" : "them"}: ${code.join(", ")} (a SemAtlas link: \`sieve governs\` and the context before an edit show it)` : ""}.`,
      ...(regions.some((r) => !r.units.length) ? [`No code is known for ${regions.filter((r) => !r.units.length).map((r) => r.id).join(", ")} (no source location recorded, or no SemAtlas map), so only the region link was recorded.`] : []),
    ],
    code: 0,
  };
}

// ------------------------------------------------------------------------------------------ guesses

/** The files guesses are looked for in: the screen's declared code, else the repository's UI source files. */
function guessFiles(config: Config, project: string, screen: Screen | undefined): string[] {
  const globs = [...(screen?.code ?? []), ...settings(config).code];
  const listed = (git(project, ["ls-files", "--cached", "--others", "--exclude-standard"]) ?? "").split(/\r?\n/).filter(Boolean);
  const ui = /\.(?:tsx|jsx|vue|svelte|html?)$/i;
  return globs.length ? listed.filter((f) => globs.some((g) => globMatch(g, f))) : listed.filter((f) => ui.test(f));
}

/** A glob over project paths: `**` any folders, `*` within one, `?` one character. */
export function globMatch(glob: string, path: string): boolean {
  const re = glob
    .replace(/\\/g, "/")
    .split(/(\*\*\/?|\*|\?)/)
    .map((p) => (p.startsWith("**") ? ".*" : p === "*" ? "[^/]*" : p === "?" ? "[^/]" : p.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${re}$`).test(path.replace(/\\/g, "/"));
}

/**
 * Where a region with no source location may be drawn, by its own text and its class names (V2's baseline): the lines
 * holding them, in the files as they are now, best first. Guesses, never links.
 */
export function guessSources(config: Config, project: string, region: Region, screen?: Screen): { file: string; line: number; by: string[] }[] {
  const text = region.text && !region.masked && /[A-Za-z]/.test(region.text) && region.text.length >= 2 ? region.text : null;
  const classes = (region.cls ?? "").split(" ").filter((c) => c.length >= 2);
  if (!text && !classes.length) return [];
  const hits: { file: string; line: number; by: string[] }[] = [];
  for (const file of guessFiles(config, project, screen)) {
    let lines: string[];
    try {
      lines = readFileSync(resolve(project, file), "utf8").split(/\r?\n/);
    } catch {
      continue;
    }
    lines.forEach((l, i) => {
      const by: string[] = [];
      if (text && l.includes(text)) by.push(`text "${text}"`);
      const cls = classes.filter((c) => /\bclass(?:Name)?\s*=/.test(l) && new RegExp(`(?:^|[\\s"'\`{])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[\\s"'\`}])`).test(l));
      if (cls.length) by.push(`class "${cls.join(" ")}"`);
      if (by.length) hits.push({ file, line: i + 1, by });
    });
  }
  const best = Math.max(0, ...hits.map((h) => h.by.length));
  return hits.filter((h) => h.by.length === best);
}

// ------------------------------------------------------------------------------------------ where

/** `sieve visual where <region id>`: the region, where it is drawn, the code units at the capture's commit, what governs them. */
export function whereReport(config: Config, project: string, root: string, id: string, now = new Date().toISOString()): { lines: string[]; code: number } {
  const at = findRegion(root, id);
  if (!at) return { lines: [`sieve visual where: no capture on record has region ${id} (\`sieve visual regions <capture>\` lists a capture's regions).`], code: 1 };
  const { capture: c, region: r } = at;
  const lines = [
    `${id}: ${describe(r)} on ${c.screen} ${viewportOf(c)}, in capture ${c.id} (${c.at}, commit ${short(c.context.commit)}${c.context.uncommitted ? " + uncommitted" : ""}), box ${r.box.map(Math.round).join(",")}`,
  ];
  const screen = settings(config).screens.find((s) => s.name === c.screen);
  const { map, problem } = mapFor(project, root, now, config);
  const link = codeLinks(project, root, c, at.regions, map)[at.key];
  if (link) {
    const by = link.by === "build" ? "written by the build step" : "recorded by React's development build";
    const read = link.read === "commit" ? `read at the capture's commit ${short(c.context.commit)}${c.context.uncommitted ? " (the capture had uncommitted changes: its lines may differ from the commit's)" : ""}` : link.read === "disk" ? "read in the file on disk (the capture's commit doesn't hold it, or none was recorded)" : "a file neither the capture's commit nor the disk holds";
    lines.push(`Drawn at ${link.file}:${link.line}${link.col !== undefined ? `:${link.col}` : ""} (${by}), ${read}.`);
    if (!map) lines.push(`SemAtlas has no map here${problem ? ` (${problem})` : ""}, so the code units aren't known.`);
    else if (!link.units.length) lines.push("No SemAtlas unit holds that line (code outside any function or class): the file's own id is what governs it.");
    else lines.push(`Code units (SemAtlas, at that commit), innermost first:`, ...link.units.map((u) => `  ${u.kind} ${u.name} [id ${u.id}], lines ${u.span[0]}-${u.span[1]}`));
    if (map && link.read !== "missing") {
      const text = link.read === "commit" ? textAt(project, c.context.commit!, link.file) : readFileSync(resolve(project, link.file), "utf8");
      lines.push("What is on record for that code (as `sieve governs` gives it):", ...governs(config, project, root, map, `${link.file}:${link.line}`, { text: text ?? undefined }).map((l) => `  ${l}`));
    }
  } else {
    lines.push("No source location recorded for it: the capture's build records none (a production build without Sieve's build step, extensions/visual/source-plugin.cjs).");
    const guesses = guessSources(config, project, r, screen);
    if (guesses.length) lines.push("Guesses by text and class name (not links), in the files as they are now:", ...guesses.map((g) => `  - ${g.file}:${g.line} (${g.by.join("; ")})`));
    else lines.push("No line in the screen's code holds its text or class names, so there is no guess either.");
  }
  const decisions = decisionsOn(root, id, map ? loadLinks(root) : null, link?.units.slice(0, 1).map((u) => u.id) ?? []);
  if (decisions.length) lines.push("Decisions linked to this region:", ...decisions.map((d) => `  - decision ${d.id} "${d.text}" (${d.status})${d.via === "region" ? `, linked ${d.at} by \`sieve visual govern\`` : ", linked to the code drawing it"}`));
  else lines.push("No look-and-feel decision is linked to this region (`sieve visual govern <decision> <region>` links one).");
  return { lines, code: 0 };
}
