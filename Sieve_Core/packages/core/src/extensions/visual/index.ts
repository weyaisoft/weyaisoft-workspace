/**
 * The visual extension (owner, 2026-11-25: the design docs/design/visual-atlas.md accepted, r-fb1802f6, and built
 * without further read-backs, r-c49587e2): what agents can see changed in anything a user sees.
 *
 * This first part: capture and store (§§2, 5, 15, 16).
 * - `sieve visual capture [screen ...]`: each declared screen (visual.screens) at each of its viewports, captured in a
 *   hidden headless Chrome or Edge driven over its DevTools protocol (no new package: V0), with the page's structure as
 *   regions, declared masks blanked before the shot, and the comparison context recorded.
 * - `sieve visual captures [screen]`: what is on record.
 *
 * The second part: region identity and diffs (§§2, 3, 15).
 * - lasting region ids (`vr-<8 hex>`) across captures of one screen and viewport (identity.ts), the rule scored on
 *   labelled cases from Sieve's own app (`sieve visual eval`, eval.ts);
 * - `sieve visual diff <screen> [from] [to]`: the comparability verdict (compare.ts), then per region what changed,
 *   structural and pixel kept apart (diff.ts); the described diff is a seam until model calls carry images;
 * - `sieve visual regions <capture>`: each region with its id and how it continued.
 * A screen marked `real_data` is captured only when named; automatic capture stays off until V10 passes.
 */
import type { Config } from "../../config.js";
import type { CommandContext, Metric } from "../../extensions.js";
import { captureScreen, settings } from "./capture.js";
import { loadCases, runEval, sayEval } from "./eval.js";
import { diffReport, regionsReport } from "./report.js";
import { imagePath, readCaptures } from "./store.js";
import { compareCmd, lookCmd, referenceAdd, referencesList } from "./refcli.js";
import { referenceStates } from "./references.js";

export { intentReport, type IntentResult } from "./intent.js";
export { referenceStates, readReferences, checkReference, type Reference, type RefState } from "./references.js";
export { matchPicture, decide, latestTargets, LOOK } from "./look.js";

export { regionsOf } from "./regions.js";
export { assignIds, matchRegions, readIdentity, signatures } from "./identity.js";
export { compareContexts } from "./compare.js";
export { pixelDiff, regionPixels, structuralDiff, describeDiff } from "./diff.js";
export { decodePng } from "./png.js";
export { captureScreen, codeContext } from "./capture.js";
export { checkCapture, putCapture, putImage, readCaptures, readRegions } from "./store.js";

const USAGE = "usage: sieve visual capture [screen ...] | captures [screen] | diff <screen> [from-capture] [to-capture] | regions <capture> | eval | reference add <capture|picture|mockup.html> [--regions …] [--note …] | references [screen] | compare <screen> | look <picture> [--at x,y]";

async function cli(args: string[], ctx: CommandContext): Promise<number> {
  const [sub, ...rest] = args;
  const s = settings(ctx.config);
  // References and pasted pictures (part 4, refcli.ts).
  if (sub === "reference" && rest[0] === "add") return referenceAdd(rest.slice(1), ctx);
  if (sub === "references") return referencesList(rest, ctx);
  if (sub === "compare") return compareCmd(rest, ctx);
  if (sub === "look") return lookCmd(rest, ctx);
  if (sub === "capture") {
    if (!s.screens.length) {
      ctx.print("sieve visual: no screens are declared; list them in the settings, visual.screens (name, url, and optionally steps, viewports, data, masks).");
      return 1;
    }
    const unknown = rest.filter((n) => !s.screens.some((x) => x.name === n));
    if (unknown.length) {
      ctx.print(`sieve visual: no declared screen named ${unknown.join(", ")}`);
      return 1;
    }
    const chosen = rest.length ? s.screens.filter((x) => rest.includes(x.name)) : s.screens.filter((x) => !x.real_data);
    const skipped = rest.length ? [] : s.screens.filter((x) => x.real_data).map((x) => x.name);
    let failed = 0;
    for (const screen of chosen) {
      for (const vp of screen.viewports ?? s.viewports) {
        try {
          const started = Date.now();
          const { capture } = await captureScreen(ctx.config, ctx.project, ctx.root, screen, vp);
          const gaps = capture.context.data.filter((d) => d.seen !== "observed").map((d) => d.source);
          ctx.print(
            `${capture.id} ${screen.name} ${vp.width}x${vp.height}: ${capture.regions} regions in the shot (${capture.regions_outside} outside it), ${capture.image_bytes} bytes, ${Date.now() - started} ms` +
              (capture.masks.applied ? `; ${capture.masks.applied} masked` : "") +
              (capture.masks.unmatched.length ? `; masks that matched nothing: ${capture.masks.unmatched.join(", ")}` : "") +
              (gaps.length ? `; data not observed: ${gaps.join(", ")}` : "") +
              `\n  ${imagePath(ctx.root, capture.image!)}`,
          );
        } catch (error) {
          failed++;
          ctx.print(`${screen.name} ${vp.width}x${vp.height}: not captured: ${(error as Error).message}`);
        }
      }
    }
    if (skipped.length) ctx.print(`Not captured unless named (they show real data): ${skipped.join(", ")}`);
    return failed ? 1 : 0;
  }
  if (sub === "captures") {
    const { captures, bad } = readCaptures(ctx.root);
    const shown = captures.filter((x) => !rest[0] || x.screen === rest[0]);
    for (const x of shown) ctx.print(`${x.id} ${x.at} ${x.screen} ${x.context.viewport.width}x${x.context.viewport.height} ${x.regions} regions, commit ${x.context.commit?.slice(0, 8) ?? "none"}${x.context.uncommitted ? " + uncommitted" : ""}${x.image_removed ? ` (image removed ${x.image_removed})` : ""}`);
    if (!shown.length) ctx.print("No captures on record.");
    if (bad.length) ctx.print(`Records that fail their schema (not used): ${bad.join("; ")}`);
    return bad.length ? 1 : 0;
  }
  if (sub === "diff" || sub === "regions") {
    if (!rest[0]) {
      ctx.print(USAGE);
      return 2;
    }
    try {
      const { lines, code } = sub === "diff" ? diffReport(ctx.root, rest[0], rest[1], rest[2]) : regionsReport(ctx.root, rest[0]);
      for (const l of lines) ctx.print(l);
      return code;
    } catch (error) {
      ctx.print(`sieve visual ${sub}: ${(error as Error).message}`);
      return 1;
    }
  }
  if (sub === "eval") {
    const cases = loadCases();
    if (!cases.length) {
      ctx.print("sieve visual eval: no labelled cases here (they are kept with Sieve's own tests, test/fixtures/visual-cases.json, as they hold its app's text).");
      return 1;
    }
    for (const l of sayEval(runEval(cases))) ctx.print(l);
    return 0;
  }
  ctx.print(USAGE);
  return 2;
}

function counts(c: Config, root: string): Metric[] {
  const { captures, bad } = readCaptures(root);
  // Read only: an approval is written to the references' log by the commands, not by the app reading numbers.
  const { states } = referenceStates(c, root, settings(c).screens, false);
  return [
    { name: "captures", value: captures.length, what: "Screens captured, each at one viewport, with its regions and comparison context." },
    { name: "screens captured", value: new Set(captures.map((x) => x.screen)).size, what: "Declared screens with at least one capture." },
    { name: "records failing their schema", value: bad.length, what: "Capture records that don't match the schema, so they are never used." },
    { name: "references approved", value: states.filter((x) => x.status === "approved" && !x.stale.length).length, what: "References the owner approved by a confirmed read-back, open and not stale: how screens should look." },
    { name: "references proposed", value: states.filter((x) => x.status === "proposed").length, what: "References proposed and not yet approved: they count for nothing until the owner confirms a read-back naming them." },
  ];
}

export const commands: Record<string, (args: string[], ctx: CommandContext) => Promise<number>> = { "visual.cli": cli };
export const metrics: Record<string, (c: Config, root: string) => Metric[]> = { "visual.counts": counts };
