/**
 * The visual extension's checks (docs/design/visual-atlas.md §§4, 7; c-38842f78):
 * - before an edit (PreToolUse, Edit/MultiEdit/Write/NotebookEdit): the declared regions the touched code draws, by
 *   the region -> code links (code.ts), and the decisions on them, once per region per session, like the core's
 *   SemAtlas part does for code;
 * - the core's done question (`done.claims`): a visual or done claim with no capture of a screen after the session's
 *   last change to code drawing it, or whose capture after it shows a region change no changed code explains, or
 *   differs from a reference the owner approved (part 4, intent.ts), is found lacking, and the core sends the turn back;
 * - after a capture (reported on the next owner message, never stopping anything): a capture whose changed regions are
 *   governed by a decision is judged against it by the core's judgeEvent.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { loadLinks } from "../../atlas/index.js";
import type { Config } from "../../config.js";
import type { DoneFinding } from "../../extensions.js";
import type { HookContext, HookInput, Part } from "../../hook.js";
import { isEdit, projectPath, touchedBy } from "../../parts/atlas.js";
import { readChanges } from "../../parts/changes.js";
import { judgeEvent } from "../../parts/standing.js";
import { load, save } from "../../state.js";
import { codeLinks, decisionsOn, globMatch, latestCaptures, readGoverned, type CodeLink } from "./code.js";
import { compareContexts } from "./compare.js";
import { settings, type Screen } from "./capture.js";
import { pixelDiff, regionPixels, structuralDiff } from "./diff.js";
import { keysOf } from "./identity.js";
import { intentReport } from "./intent.js";
import { parseSource } from "./paths.js";
import type { Region } from "./regions.js";
import { describe, idsFor, imageOf, sayChange, viewportOf } from "./report.js";
import { cite } from "./retention.js";
import { readCaptures, readRegions, visualDir, type Capture } from "./store.js";

// ------------------------------------------------------------------------------------------ before an edit

/** The innermost of the units an edit touches: those holding no other touched unit. */
function innermost<T extends { span: [number, number] }>(units: T[]): T[] {
  return units.filter((u) => !units.some((v) => v !== u && v.span[0] >= u.span[0] && v.span[1] <= u.span[1] && (v.span[0] !== u.span[0] || v.span[1] !== u.span[1])));
}

export function beforeEdit(c: Config, folder: string, input: HookInput, ctx: HookContext): { context: string } | null {
  const tool = String(input.tool_name ?? "");
  if (!isEdit(tool) || !settings(c).screens.length) return null;
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const latest = latestCaptures(c, ctx.root);
  if (!latest.length) return null;
  const found = touchedBy(ctx.project, ctx.root, tool, args);
  const target = String(args.file_path ?? args.notebook_path ?? "");
  const path = found?.path ?? (target ? projectPath(ctx.project, target) : null);
  if (!path) return null;
  // The code the edit touches: the innermost units it touches, by their lasting ids (a region drawn in that unit, or in
  // a unit inside it, is drawn by the touched code). With no SemAtlas map, the whole file.
  const touched = found ? new Set(innermost(found.touched).flatMap((u) => u.ids)) : null;
  if (touched && !touched.size) return null;
  const drawn = (l: CodeLink) => l.file === path && (touched ? l.units.some((u) => touched.has(u.id)) : true);
  const shownFile = join(folder, "visual-shown.json");
  const shown = new Set(load<string[]>(shownFile, []));
  const links = loadLinks(ctx.root);
  const lines: string[] = [];
  const keys: string[] = [];
  for (const { capture, regions, ids } of latest) {
    const code = codeLinks(ctx.project, ctx.root, capture, regions, found?.map ?? null);
    const regionKeys = keysOf(regions);
    regions.forEach((r, i) => {
      const k = regionKeys[i]!;
      const link = code[k];
      const id = ids[k];
      if (!link || !id || !drawn(link)) return;
      const decisions = decisionsOn(ctx.root, id, links, link.units.slice(0, 1).map((u) => u.id));
      const key = `${id}\0${decisions.map((d) => `${d.id}:${d.status}`).join(",")}`;
      if (shown.has(key)) return;
      keys.push(key);
      const on = decisions.map((d) => `decision ${d.id} "${d.text}" (${d.status})`).join("; ");
      lines.push(`- ${id} ${describe(r)} on ${capture.screen} ${viewportOf(capture)} (capture ${capture.id}, drawn at ${link.file}:${link.line})${on ? `; ${on}` : ""}`);
    });
  }
  if (!lines.length) return null;
  save(shownFile, [...shown, ...keys]);
  return {
    context: [
      `Sieve (visual): this edit touches code that draws ${lines.length} declared region${lines.length === 1 ? "" : "s"} (by the source locations their captures recorded)${found ? "" : " (no SemAtlas map: every region drawn in the file)"}:`,
      ...lines,
      "After the edit, capture the screen and look at what changed (`sieve visual capture <screen>`, `sieve visual diff <screen>`); `sieve visual where <region>` has all that is on record. A decision named here holds until the owner's word replaces it.",
    ].join("\n"),
  };
}

// ------------------------------------------------------------------------------------------ what changed in a capture

const JS = /\.(?:[cm]?[jt]sx?)$/i;

/** The capture before `to` of its screen and viewport that is comparable with it, or null. */
function previousComparable(to: Capture, all: Capture[]): Capture | null {
  const earlier = all.filter((c) => c.screen === to.screen && viewportOf(c) === viewportOf(to) && c.at < to.at);
  for (let i = earlier.length - 1; i >= 0; i--) if (compareContexts(earlier[i]!.context, to.context).verdict !== "not comparable") return earlier[i]!;
  return null;
}

export interface RegionChanged {
  id: string;
  /** The region as it is in the later capture (the earlier one for a region gone), and its key there. */
  region: Region;
  key: string;
  side: "to" | "from";
  /** What changed, in words. */
  what: string[];
  before?: Region;
}

/** The regions that changed from the previous comparable capture to `to`: structure and pixels. */
export function changedRegions(root: string, to: Capture, all: Capture[]): { from: Capture; changes: RegionChanged[]; dataChanged: string[] } | null {
  const from = previousComparable(to, all);
  if (!from) return null;
  const vp = viewportOf(to);
  const { ids } = idsFor(root, to.screen, vp, all);
  const a = readRegions(root, from.id);
  const b = readRegions(root, to.id);
  if (!a || !b || !ids[from.id] || !ids[to.id]) return null;
  const s = structuralDiff(a, b, { from: ids[from.id]!, to: ids[to.id]! });
  const keysA = keysOf(a);
  const keysB = keysOf(b);
  const out = new Map<string, RegionChanged>();
  for (const ch of s.changed) out.set(ch.id, { id: ch.id, region: b[keysB.indexOf(ch.to)]!, key: ch.to, side: "to", what: sayChange(ch), before: a[keysA.indexOf(ch.from)] });
  for (const x of s.appeared) out.set(x.id, { id: x.id, region: x.region, key: x.key, side: "to", what: ["appeared"] });
  for (const x of s.gone) out.set(x.id, { id: x.id, region: x.region, key: x.key, side: "from", what: ["gone"] });
  const imgA = imageOf(root, from);
  const imgB = imageOf(root, to);
  if (imgA && imgB) {
    try {
      const px = regionPixels(pixelDiff(imgA, imgB), b.map((r, i) => ({ key: keysB[i]!, box: r.box })));
      b.forEach((r, i) => {
        const p = px.get(keysB[i]!);
        const id = ids[to.id]![keysB[i]!];
        if (!p || !id || p.changed === 0 || !p.innermost) return;
        const seen = out.get(id);
        if (seen) seen.what.push(`${p.changed} pixels changed`);
        else out.set(id, { id, region: r, key: keysB[i]!, side: "to", what: [`${p.changed} pixels changed`] });
      });
    } catch {
      // pictures of different sizes: the structure alone
    }
  }
  const dataChanged = compareContexts(from.context, to.context).changed.filter((x) => x.startsWith("data "));
  return { from, changes: [...out.values()], dataChanged };
}

// ------------------------------------------------------------------------------------------ the done question

const git = (project: string, args: string[]): string | null => {
  try {
    return execFileSync("git", ["-C", project, ...args], { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
};

/** Whether a project file draws the screen: the screen's or every screen's declared code, or a file its captures' regions are drawn in. */
export function drawsScreen(config: Config, root: string, screen: Screen, captures: Capture[]): (file: string) => boolean {
  const globs = [...(screen.code ?? []), ...settings(config).code];
  const sources = new Set<string>();
  for (const c of captures.filter((x) => x.screen === screen.name).slice(-4)) {
    for (const r of readRegions(root, c.id) ?? []) if (r.source) sources.add(r.source.replace(/:\d+(?::\d+)?$/, ""));
  }
  return (file: string) => {
    const f = file.replace(/\\/g, "/");
    return sources.has(f) || globs.some((g) => globMatch(g, f));
  };
}

/**
 * The capture `to` against the one before it: regions that changed though no file drawing them, or any region holding
 * them, changed between the two captures. A changed file of the screen's code that isn't JavaScript or TypeScript (a
 * stylesheet) may change any region, so with one, nothing is called unexplained; nor with declared data changed (the
 * data may explain it); nor a region with no source location anywhere above it (unknown, not unexplained).
 */
function unexplained(config: Config, project: string, root: string, to: Capture, captures: Capture[], draws: (file: string) => boolean): string | null {
  const got = changedRegions(root, to, captures);
  if (!got || !got.changes.length || got.dataChanged.length) return null;
  const { from } = got;
  const files = new Set(readChanges(root).filter((c) => c.at > from.at && c.at <= to.at).flatMap((c) => (c.files ?? []).map((f) => f.path.replace(/\\/g, "/"))));
  if (from.context.commit && to.context.commit && from.context.commit !== to.context.commit) {
    for (const f of (git(project, ["diff", "--name-only", "--relative", from.context.commit, to.context.commit]) ?? "").split(/\r?\n/).filter(Boolean)) files.add(f);
  }
  if ([...files].some((f) => draws(f) && !JS.test(f))) return null;
  const regionsOf = { to: readRegions(root, to.id) ?? [], from: readRegions(root, from.id) ?? [] };
  const sourceFile = (r: Region) => r.source?.replace(/:\d+(?::\d+)?$/, "");
  const odd: string[] = [];
  for (const ch of got.changes) {
    const list = regionsOf[ch.side];
    // The region and every region holding it (its place in the tree is a prefix of the region's).
    const chain = list.filter((x) => ch.region.path === x.path || ch.region.path.startsWith(`${x.path}/`));
    const known = chain.filter((x) => sourceFile(x));
    if (!known.length) continue;
    if (known.some((x) => files.has(sourceFile(x)!))) continue;
    const own = ch.region.source ? parseSource(ch.region.source) : null;
    odd.push(`${ch.id} ${describe(ch.region)} (drawn ${own ? `at ${own.path}:${own.line}` : `inside ${sourceFile(known[known.length - 1]!)}`}): ${ch.what.join("; ")}`);
  }
  if (!odd.length) return null;
  return `the capture after it (${to.id}) shows a change no changed code explains: ${odd.join("; ")}. Say what caused it, or put it back`;
}

interface DoneInput {
  session: string;
  folder: string;
  project: string;
  claims: { sentence: string; kinds: string[] }[];
}

/** The core's question at the done check (extensions.ts "done.claims"): the claims lacking a capture, and why. */
export function doneClaims(config: Config, root: string, input: unknown): DoneFinding[] {
  const q = input as DoneInput;
  const claims = (q.claims ?? []).filter((c) => c.kinds.some((k) => k === "visual" || k === "done" || k === "whole"));
  const s = settings(config);
  if (!claims.length || !s.screens.length) return [];
  // The agent's own changes only: a sub-agent's are its own (found live, 2026-11-26: the main agent's report that a pull
  // request was ready was sent back over a sub-agent's edit, reverted, in its own worktree), as the evidence brief judges.
  const changes = readChanges(root).filter((c) => c.session === q.session && !c.agent && c.ok !== false && !c.pull && (c.files ?? []).length);
  if (!changes.length) return [];
  const { captures } = readCaptures(root);
  const why: string[] = [];
  // Screens with no capture since the same change, said together (found on real use, 2026-11-26: a shared component's
  // edit gave eight sentences, one per screen).
  const uncaptured = new Map<string, { change: string; screens: string[] }>();
  const restedOn: Capture[] = [];
  for (const screen of s.screens) {
    const draws = drawsScreen(config, root, screen, captures);
    const hits = changes.filter((c) => c.files.some((f) => draws(f.path)));
    if (!hits.length) continue;
    const last = hits[hits.length - 1]!;
    const after = captures.filter((x) => x.screen === screen.name && x.at > last.at);
    if (!after.length) {
      const files = [...new Set(last.files.map((f) => f.path.replace(/\\/g, "/")).filter(draws))];
      const key = `${files.join(", ")}, at ${last.at}`;
      uncaptured.set(key, { change: key, screens: [...(uncaptured.get(key)?.screens ?? []), screen.name] });
      continue;
    }
    const odd = unexplained(config, q.project, root, after[after.length - 1]!, captures, draws);
    if (odd) why.push(odd);
    else restedOn.push(after[after.length - 1]!);
    // How it should look (part 4, §13; found by V9): a capture after the change is evidence of how the screen looks,
    // not that it looks as intended; where the owner approved a reference, the capture must not differ from it.
    const intent = intentReport(config, root, screen.name, undefined, false);
    if (intent.verdict === "differs" && intent.capture) {
      const differs = intent.results.filter((r) => r.verdict === "differs");
      const ids = [...new Set(differs.map((r) => r.id))];
      const refs = [...new Set(differs.map((r) => r.ref))];
      const first = differs.slice(0, 3).map((r) => `${r.id}${r.key ? ` ${r.key}` : ""}: ${r.says.join("; ").replace(/ \((?:structure|pixels), (?:observed|measured)[^)]*\)/g, "")}`);
      why.push(`the latest capture of ${screen.name} (${intent.capture.id}) differs from what the owner approved (${refs.join(", ")}) in ${ids.length} region${ids.length === 1 ? "" : "s"}: ${first.join("; ")}${differs.length > 3 ? "; …" : ""}. Put it back, or show the owner \`sieve visual compare ${screen.name}\` and ask them to approve a new reference`);
    }
  }
  for (const { change, screens } of uncaptured.values()) {
    const names = screens.length === 1 ? screens[0]! : `${screens.slice(0, -1).join(", ")} and ${screens[screens.length - 1]}`;
    const one = screens.length === 1;
    why.unshift(`no capture of ${names} was taken after the last change to code that draws ${one ? "it" : "them"} (${change}); take ${one ? "one" : "them"} with \`sieve visual capture ${screens.join(" ")}\` and look at \`sieve visual diff <screen>\``);
  }
  if (!why.length) {
    // The claim stands on these captures: it cites them, so retention keeps their images (retention.ts, §16).
    for (const c of restedOn) cite(root, c.id, "claim", claims[0]!.sentence, { screen: c.screen, viewport: viewportOf(c) });
    return [];
  }
  return [{ sentence: claims[0]!.sentence, why: why.join("; and ") }];
}

// ------------------------------------------------------------------------------------------ after a capture

/**
 * At the owner's next message: each capture taken since the first decision was linked to a region, not yet judged,
 * whose changed regions are governed by a decision (linked to the region, or to the code drawing it) is judged by the
 * core's judgeEvent; one that goes against a decision is reported to the agent and the owner. Nothing is stopped.
 */
export async function afterCaptures(c: Config, folder: string, input: HookInput, ctx: HookContext): Promise<string | { context: string; owner: string }> {
  const governed = readGoverned(ctx.root);
  if (!governed.length) return "";
  const since = governed.map((g) => g.at).sort()[0]!;
  const judgedFile = join(visualDir(ctx.root), "judged.json");
  const judged = new Set(load<string[]>(judgedFile, []));
  const { captures } = readCaptures(ctx.root);
  const todo = captures.filter((x) => x.at >= since && !judged.has(x.id));
  if (!todo.length) return "";
  const links = loadLinks(ctx.root);
  const out: string[] = [];
  for (const cap of todo) {
    judged.add(cap.id);
    save(judgedFile, [...judged]);
    const got = changedRegions(ctx.root, cap, captures);
    if (!got) continue;
    const regions = readRegions(ctx.root, cap.id) ?? [];
    const code = codeLinks(ctx.project, ctx.root, cap, regions, null);
    const hit = got.changes
      .map((ch) => ({ ch, decisions: decisionsOn(ctx.root, ch.id, links, (code[ch.key]?.units ?? []).slice(0, 1).map((u) => u.id)).filter((d) => d.status === "current") }))
      .filter((x) => x.decisions.length);
    if (!hit.length) continue;
    const items = [...new Set(hit.flatMap((x) => x.decisions.map((d) => d.id)))];
    const event = {
      what: `a capture of ${cap.screen} (${cap.id}) shows governed regions changed: ${hit.map((x) => x.ch.id).join(", ")}`,
      shows: hit.map((x) => `${x.ch.id} ${describe(x.ch.region)}: ${x.ch.what.join("; ")}`).join("\n"),
      removed: hit.map((x) => `${x.ch.id} ${describe(x.ch.before ?? x.ch.region)}${x.ch.before ? `: styles ${JSON.stringify(x.ch.before.styles)}` : ""}`).join("\n"),
      items,
      source: cap.id,
    };
    const r = await judgeEvent(c, ctx.root, folder, event, new Date().toISOString(), { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.calls, String(input.transcript_path ?? ""));
    if (r.stopped && r.reason) out.push(`Sieve (visual): the capture ${cap.id} of ${cap.screen} changed regions a decision governs, judged against it (reported, not stopped):\n${r.reason}`);
  }
  if (!out.length) return "";
  const text = out.join("\n\n");
  return { context: text, owner: text };
}

export const parts: Record<string, Part> = {
  "visual.before_edit": { onTool: beforeEdit },
  "visual.report": { onPrompt: afterCaptures },
};
