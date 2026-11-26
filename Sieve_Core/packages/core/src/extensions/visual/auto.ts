/**
 * Automatic capture at Stop (docs/design/visual-atlas.md §4, row "On stop"; §16): a background Stop part. The turn's
 * recorded changes (since the owner's message that opened it) are read; each origin they touched that feeds a captured
 * region or a declared screen is logged (events.ts, always, while the extension is on). Then, only while
 * `visual.auto_capture` is on, every declared screen whose drawing code changed in the turn (its `code` globs, every
 * screen's, and the files its captures' regions are traced to: V2) is captured at each of its viewports, except screens
 * marked `real_data` (captured only on request, §16), and diffed against its last comparable capture. What changed is
 * reported on the owner's next message (visual.auto_report), to the agent and the owner, once. Nothing is stopped; the
 * agent does nothing special for any of it.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Config } from "../../config.js";
import type { HookContext, HookInput, Part } from "../../hook.js";
import { readChanges } from "../../parts/changes.js";
import { load } from "../../state.js";
import { captureScreen, settings } from "./capture.js";
import { drawsScreen } from "./checks.js";
import { afterCapture, originsChanged } from "./events.js";
import { describe } from "./report.js";
import { readCaptures, visualDir } from "./store.js";

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** One automatic capture run at a time per state root (a lock holding the pid; a dead holder's lock is taken over). */
function takeLock(root: string): (() => void) | null {
  mkdirSync(visualDir(root), { recursive: true });
  const file = join(visualDir(root), "auto.lock");
  for (let round = 0; round < 2; round++) {
    try {
      writeFileSync(file, String(process.pid), { flag: "wx" });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let holder = 0;
    try {
      holder = Number(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (holder && alive(holder)) return null;
    rmSync(file, { force: true });
  }
  return null;
}

const pendingFile = (folder: string) => join(folder, "visual-auto.json");

/** The background Stop part. */
export async function autoCapture(c: Config, folder: string, _input: HookInput, ctx: HookContext): Promise<void> {
  const s = settings(c);
  if (!s.screens.length) return;
  const session = basename(folder);
  const since = load<{ prompt?: string }>(join(folder, "turn.json"), {}).prompt ?? "";
  const changes = readChanges(ctx.root).filter((x) => x.session === session && x.at >= since && x.ok !== false && !x.pull && (x.files ?? []).length);
  if (!changes.length) return;
  originsChanged(c, ctx.project, ctx.root, changes);
  if (!s.auto_capture) return;
  const all = readCaptures(ctx.root).captures;
  const files = [...new Set(changes.flatMap((x) => x.files.map((f) => f.path.replace(/\\/g, "/"))))];
  const hit = s.screens.map((screen) => ({ screen, drawn: files.filter(drawsScreen(c, ctx.root, screen, all)) })).filter((x) => x.drawn.length);
  if (!hit.length) return;
  const release = takeLock(ctx.root);
  const lines: string[] = [];
  if (!release) lines.push("Sieve (visual): another automatic capture was running, so the screens this turn's change drew weren't captured; `sieve visual capture` takes them.");
  else {
    try {
      for (const { screen, drawn } of hit.filter((x) => !x.screen.real_data)) {
        for (const vp of screen.viewports ?? s.viewports) {
          const name = `${screen.name} ${vp.width}x${vp.height}`;
          try {
            const { capture } = await captureScreen(c, ctx.project, ctx.root, screen, vp);
            const got = afterCapture(c, ctx.project, ctx.root, capture);
            const head = `Sieve (visual): captured ${name} automatically after this turn's change to ${drawn.join(", ")} (capture ${capture.id})`;
            if (!got.from) {
              lines.push(`${head}; no earlier comparable capture to diff it against.`);
              continue;
            }
            if (!got.changed.length) {
              lines.push(`${head}; against ${got.from.id} (${got.verdict}): nothing changed, no region's structure and no pixel.`);
              continue;
            }
            const per = got.changed.map((x) => `  ${x.id} ${describe(x.region)}: ${x.what.join("; ")}${x.explained === false ? " (UNEXPLAINED: no origin feeding it changed)" : ""}`);
            lines.push(
              `${head}; against ${got.from.id} (${got.verdict}): ${got.changed.length} region${got.changed.length === 1 ? "" : "s"} changed${got.unexplained.length ? `, ${got.unexplained.length} with no explained origin` : ""}:`,
              ...per,
              `\`sieve visual diff ${screen.name}\` shows the whole diff; \`sieve visual record <region>\` a region's record.`,
            );
          } catch (error) {
            lines.push(`Sieve (visual): ${name} wasn't captured automatically: ${(error as Error).message}`);
          }
        }
      }
    } finally {
      release();
    }
  }
  const skipped = hit.filter((x) => x.screen.real_data).map((x) => x.screen.name);
  if (skipped.length) lines.push(`Not captured automatically (they show real data): ${skipped.join(", ")}; \`sieve visual capture ${skipped.join(" ")}\` takes them on request.`);
  if (!lines.length) return;
  const earlier = load<string[]>(pendingFile(folder), []);
  mkdirSync(folder, { recursive: true });
  writeFileSync(pendingFile(folder), JSON.stringify([...earlier, ...lines]));
}

/** On the owner's next message: what the automatic captures found, said once, to the agent and the owner. */
export function autoReport(_c: Config, folder: string): string | { context: string; owner: string } {
  const file = pendingFile(folder);
  if (!existsSync(file)) return "";
  const lines = load<string[]>(file, []);
  rmSync(file, { force: true });
  if (!lines.length) return "";
  const text = lines.join("\n");
  return { context: text, owner: text };
}

export const autoParts: Record<string, Part> = {
  "visual.auto": { onStop: autoCapture },
  "visual.auto_report": { onPrompt: (c, folder) => autoReport(c, folder) },
};
