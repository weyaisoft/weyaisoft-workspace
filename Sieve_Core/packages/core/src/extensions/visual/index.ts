/**
 * The visual extension (owner, 2026-11-25: the design docs/design/visual-atlas.md accepted, r-fb1802f6, and built
 * without further read-backs, r-c49587e2): what agents can see changed in anything a user sees.
 *
 * This first part: capture and store (§§2, 5, 15, 16).
 * - `sieve visual capture [screen ...]`: each declared screen (visual.screens) at each of its viewports, captured in a
 *   hidden headless Chrome or Edge driven over its DevTools protocol (no new package: V0), with the page's structure as
 *   regions, declared masks blanked before the shot, and the comparison context recorded.
 * - `sieve visual captures [screen]`: what is on record.
 * A screen marked `real_data` is captured only when named; automatic capture stays off until V10 passes.
 */
import type { Config } from "../../config.js";
import type { CommandContext, Metric } from "../../extensions.js";
import { captureScreen, settings } from "./capture.js";
import { imagePath, readCaptures } from "./store.js";

export { regionsOf } from "./regions.js";
export { captureScreen, codeContext } from "./capture.js";
export { checkCapture, putCapture, putImage, readCaptures, readRegions } from "./store.js";

const USAGE = "usage: sieve visual capture [screen ...] | sieve visual captures [screen]";

async function cli(args: string[], ctx: CommandContext): Promise<number> {
  const [sub, ...rest] = args;
  const s = settings(ctx.config);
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
  ctx.print(USAGE);
  return 2;
}

function counts(_c: Config, root: string): Metric[] {
  const { captures, bad } = readCaptures(root);
  return [
    { name: "captures", value: captures.length, what: "Screens captured, each at one viewport, with its regions and comparison context." },
    { name: "screens captured", value: new Set(captures.map((x) => x.screen)).size, what: "Declared screens with at least one capture." },
    { name: "records failing their schema", value: bad.length, what: "Capture records that don't match the schema, so they are never used." },
  ];
}

export const commands: Record<string, (args: string[], ctx: CommandContext) => Promise<number>> = { "visual.cli": cli };
export const metrics: Record<string, (c: Config, root: string) => Metric[]> = { "visual.counts": counts };
