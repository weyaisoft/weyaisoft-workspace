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
 *
 * The third part: region -> code and the checks that use it (§§1, 4, 7, 9 V2; code.ts, checks.ts).
 * - each region's source location (Sieve's build step, extensions/visual/source-plugin.cjs, or React 18's development
 *   build), read at the capture's own commit: `sieve visual where <region>` prints the code units and what governs them;
 * - `sieve visual govern <decision> <region ...>`: a look-and-feel decision linked to regions and, through the core's
 *   linkNamed, to the code drawing them;
 * - before an edit, the declared regions the touched code draws and the decisions on them (visual.before_edit);
 * - the core's done question: a visual or done claim with no capture after the last change to a screen's code, or whose
 *   capture shows an unexplained change, sends the turn back (answers "done.claims"; the claim kind `visual` and the
 *   kind of evidence `visual.capture` in extension.json);
 * - after a capture, changed regions a decision governs judged by the core's judgeEvent, reported on the next prompt
 *   (visual.report).
 *
 * The fourth part: references and pasted pictures (§§6, 13; references.ts, intent.ts, look.ts, refcli.ts).
 * - `sieve visual reference add`: a proposed reference, approved only by the owner's confirmed read-back naming it;
 *   `references`: where each stands (approved, withdrawn, replaced, stale);
 * - `sieve visual compare <screen> [capture]`: the capture against the open references; "looks as intended" only
 *   from that, a clean diff from the previous capture never;
 * - `sieve visual look <picture>`: a pasted picture matched to its screen and region.
 *
 * The fifth part: masking checked, retention, automatic capture, the event log and the record query (§§4, 9 V10, 14, 16).
 * - V10 (test/visual-masking.test.ts): masked boxes uniformly blank in the stored picture and in a model's crop of any
 *   region (crop.ts), no masked text anywhere in the store;
 * - `visual.keep_images` and `sieve visual clean` (retention.ts): older image bytes deleted, records kept and saying so;
 * - automatic capture at Stop of the screens whose drawing code changed in the turn (auto.ts, `visual.auto_capture`),
 *   reported on the next prompt;
 * - the event log (events.ts) and `sieve visual record <region>`, also the answer `visual.record` (record.ts).
 *
 * The sixth part: origins beyond code and the described diff (§§3, 12; V6, V7, V8; origins.ts, attribute.ts,
 * described.ts).
 * - each capture keeps its declared data; `sieve visual diff` names what changed between two captures entry by entry,
 *   and per region its ties (traced, inferred) and attribution level (co-changed, dependency traced, causally
 *   demonstrated; unexplained when nothing co-changed; unobserved sources never credited);
 * - `sieve visual attribute <screen> [from] [to]`: the reproduction, on request only;
 * - `sieve visual correct-entry`: corrections to entry ids;
 * - the described diff, behind settings models.images and visual.described (both off by default).
 */
import { homedir } from "node:os";
import type { Config } from "../../config.js";
import type { CommandContext, Metric } from "../../extensions.js";
import { attribute } from "./attribute.js";
import { autoParts } from "./auto.js";
import { captureScreen, settings } from "./capture.js";
import { doneClaims, parts as checkParts } from "./checks.js";
import { describedDiff } from "./described.js";
import { addCorrection, loadEntryCases, readCorrections, scoreEntryCases } from "./origins.js";
import { govern, whereReport } from "./code.js";
import { loadCases, runEval, sayEval } from "./eval.js";
import { afterCapture, readEvents } from "./events.js";
import { recordOf, recordReport } from "./record.js";
import { diffReport, regionsReport } from "./report.js";
import { clean } from "./retention.js";
import { imagePath, readCaptures } from "./store.js";
import { compareCmd, lookCmd, referenceAdd, referencesList } from "./refcli.js";
import { referenceStates } from "./references.js";

export { intentReport, type IntentResult } from "./intent.js";
export { referenceStates, readReferences, checkReference, type Reference, type RefState } from "./references.js";
export { matchPicture, decide, latestTargets, LOOK } from "./look.js";

export const parts = { ...checkParts, ...autoParts };
export { afterCapture, checkEvent, logEvents, originsChanged, readEvents } from "./events.js";
export { cite, citedNow, uncite } from "./retention.js";
export { cropRgba, encodePng, regionPicture } from "./crop.js";
export { recordOf } from "./record.js";
export { codeLinks, findRegion, guessSources, latestCaptures } from "./code.js";
export { sourcePath } from "./paths.js";

export { regionsOf } from "./regions.js";
export { assignIds, matchRegions, readIdentity, signatures } from "./identity.js";
export { compareContexts } from "./compare.js";
export { pixelDiff, regionPixels, structuralDiff } from "./diff.js";
export { describedDiff } from "./described.js";
export { attributeRegion, dataDiff, entriesOf, matchEntries, tiesOf } from "./origins.js";
export { decodePng } from "./png.js";
export { captureScreen, codeContext } from "./capture.js";
export { checkCapture, putCapture, putImage, readCaptures, readRegions } from "./store.js";

const USAGE =
  "usage: sieve visual capture [screen ...] | captures [screen] | diff <screen> [from-capture] [to-capture] | attribute <screen> [from-capture] [to-capture] | regions <capture> | where <region> | record <region> | govern <decision> <region ...> | correct-entry <file> <earlier key> <later key | different> --why <why> | clean | eval | reference add <capture|picture|mockup.html> [--regions …] [--note …] | references [screen] | compare <screen> [capture] | look <picture> [--at x,y]";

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
          // Lasting region ids given now (so a hook later only reads them), and the capture's events logged.
          afterCapture(ctx.config, ctx.project, ctx.root, capture);
          const src = capture.sources;
          const gaps = capture.context.data.filter((d) => d.seen !== "observed").map((d) => d.source);
          ctx.print(
            `${capture.id} ${screen.name} ${vp.width}x${vp.height}: ${capture.regions} regions in the shot (${capture.regions_outside} outside it), ${capture.image_bytes} bytes, ${Date.now() - started} ms` +
              (capture.masks.applied ? `; ${capture.masks.applied} masked` : "") +
              (capture.masks.unmatched.length ? `; masks that matched nothing: ${capture.masks.unmatched.join(", ")}` : "") +
              (gaps.length ? `; data not observed: ${gaps.join(", ")}` : "") +
              (src ? `; source locations: ${src.build + src.react} of ${capture.regions} regions${src.react ? ` (${src.react} from React's development build)` : ""}` : "") +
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
  if (sub === "attribute") {
    if (!rest[0]) {
      ctx.print(USAGE);
      return 2;
    }
    return attribute(ctx.config, ctx.project, ctx.root, rest[0], rest[1], rest[2], ctx.print);
  }
  if (sub === "correct-entry") return correctEntry(rest, ctx);
  if (sub === "diff" || sub === "regions") {
    if (!rest[0]) {
      ctx.print(USAGE);
      return 2;
    }
    try {
      const { lines, code, result }: ReturnType<typeof diffReport> = sub === "diff" ? diffReport(ctx.root, rest[0], rest[1], rest[2], ctx.project) : regionsReport(ctx.root, rest[0]);
      for (const l of lines) ctx.print(l);
      if (result) for (const l of (await describedDiff(ctx.config, ctx.root, result, { home: homedir(), deadlineMs: 120000 })).lines) ctx.print(l);
      return code;
    } catch (error) {
      ctx.print(`sieve visual ${sub}: ${(error as Error).message}`);
      return 1;
    }
  }
  if (sub === "where" || sub === "govern") {
    if (!rest[0] || (sub === "govern" && !rest[1])) {
      ctx.print(USAGE);
      return 2;
    }
    try {
      const { lines, code } = sub === "where" ? whereReport(ctx.config, ctx.project, ctx.root, rest[0]) : govern(ctx.config, ctx.project, ctx.root, rest[0], rest.slice(1));
      for (const l of lines) ctx.print(l);
      return code;
    } catch (error) {
      ctx.print(`sieve visual ${sub}: ${(error as Error).message}`);
      return 1;
    }
  }
  if (sub === "record") {
    if (!rest[0]) {
      ctx.print(USAGE);
      return 2;
    }
    const { lines, code } = recordReport(ctx.config, ctx.project, ctx.root, rest[0]);
    for (const l of lines) ctx.print(l);
    return code;
  }
  if (sub === "clean") {
    // Approvals since the last command that read references cite their captures first, so their images are kept.
    referenceStates(ctx.config, ctx.root, s.screens, true);
    const { lines, code } = clean(ctx.config, ctx.root);
    for (const l of lines) ctx.print(l);
    return code;
  }
  if (sub === "eval") {
    const cases = loadCases();
    if (!cases.length) {
      ctx.print("sieve visual eval: no labelled cases here (they are kept with Sieve's own tests, test/fixtures/visual-cases.json, as they hold its app's text).");
      return 1;
    }
    for (const l of sayEval(runEval(cases))) ctx.print(l);
    const entryCases = loadEntryCases();
    if (entryCases.length) {
      const e = scoreEntryCases(entryCases, readCorrections(ctx.root).corrections);
      ctx.print(`Entry ids in data files (labelled cases, test/fixtures/visual-entry-cases.json): ${e.right} of ${e.labels} labels met${e.misses.length ? `; missed: ${e.misses.join("; ")}` : ""}.`);
    }
    return 0;
  }
  ctx.print(USAGE);
  return 2;
}

/** `sieve visual correct-entry <file> <earlier key> <later key | different> --why <why>`: a correction to entry ids. */
function correctEntry(args: string[], ctx: CommandContext): number {
  const at = args.indexOf("--why");
  const why = at >= 0 ? args.slice(at + 1).join(" ") : "";
  const [file, from, to] = at >= 0 ? args.slice(0, at) : args;
  if (!file || !from || !to || !why.trim()) {
    ctx.print("usage: sieve visual correct-entry <data file> <earlier key> <later key | different> --why <why> (a correction is recorded with who made it, why and when)");
    return 2;
  }
  const c = addCorrection(ctx.root, { file, from, to: to === "different" ? null : to, why, who: process.env.SIEVE_WHO || "owner (sieve visual correct-entry)" });
  ctx.print(`Recorded: in ${c.file}, ${c.from} ${c.to === null ? "and the entry at its place later are different entries" : `is ${c.to} in the later version`} (${c.why}).`);
  return 0;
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
    { name: "images removed", value: captures.filter((x) => x.image_removed).length, what: "Captures whose image bytes `sieve visual clean` deleted; their records stay." },
    { name: "events", value: readEvents(root).events.length, what: "Entries in the visual event log: captures taken, regions changed (and with no explained origin), origins changed." },
  ];
}

/** The answer `visual.record`: `{ region, project? }` in, everything on record for that region out (record.ts). */
function recordAnswer(c: Config, root: string, input: unknown): unknown {
  const q = (input ?? {}) as { region?: string; project?: string };
  return recordOf(c, root, String(q.region ?? ""), q.project);
}

export const commands: Record<string, (args: string[], ctx: CommandContext) => Promise<number>> = { "visual.cli": cli };
export const answers: Record<string, (c: Config, root: string, input: unknown) => unknown> = { "done.claims": doneClaims, "visual.record": recordAnswer };
export const metrics: Record<string, (c: Config, root: string) => Metric[]> = { "visual.counts": counts };
