/**
 * One capture of a declared screen (docs/design/visual-atlas.md §§2, 5, 15, 16): the page loaded at a viewport, the
 * screen's declared steps done, animations and transitions held still, declared regions masked before the shot, then
 * the screenshot, the page's structure (regions) and the comparison context recorded together.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { Config } from "../../config.js";
import { redact } from "../../parts/record.js";
import { findBrowser, openPage, type Page } from "./browser.js";
import { putData, snapshotData } from "./origins.js";
import { normPath, sourcePath } from "./paths.js";
import { REACT_SOURCE_ATTR, regionsOf, SOURCE_ATTR, STYLES, type AxNode, type Region, type Snapshot } from "./regions.js";
import { putCapture, putImage, SCHEMA, type Capture, type Context } from "./store.js";

export type Step = { click: string } | { type: { selector: string; text: string } } | { wait_for: string } | { wait_ms: number } | { goto: string };

export interface Screen {
  name: string;
  url: string;
  steps?: Step[];
  viewports?: { width: number; height: number; scale?: number }[];
  /** Files or folders (relative to the project) the screen draws from: fingerprinted at each capture (§12). */
  data?: string[];
  masks?: string[];
  color_scheme?: "light" | "dark";
  /** Who the screen runs as, by a name (never credentials). */
  user?: string;
  /** The screen shows real user or customer data: captured only on request, never automatically (§16). */
  real_data?: boolean;
  /**
   * Files (globs, relative to the project) whose code draws this screen, besides those its captures' source locations
   * name (V2): a change to one needs a capture before a visual done-claim (§7).
   */
  code?: string[];
}

export interface Settings {
  screens: Screen[];
  viewports: { width: number; height: number; scale?: number }[];
  masks: string[];
  browser: string;
  load_wait_ms: number;
  settle_ms: number;
  auto_capture: boolean;
  /** An instant (ISO) the page's clock is held at, or "" for the live clock (V3b, docs/design/visual-atlas.md §15). */
  clock: string;
  /** Animations paused and transitions off before the shot (true), or left running (false). */
  hold_still: boolean;
  /** Files (globs) whose code draws every declared screen (a shared stylesheet, the app's shell), besides each screen's own `code`. */
  code: string[];
}

export function settings(c: Config): Settings {
  const own = (c.settings as unknown as { visual?: Partial<Settings> }).visual ?? {};
  return {
    screens: own.screens ?? [],
    viewports: own.viewports ?? [{ width: 1280, height: 800 }],
    masks: own.masks ?? [],
    browser: own.browser ?? "",
    load_wait_ms: own.load_wait_ms ?? 30000,
    settle_ms: own.settle_ms ?? 300,
    auto_capture: own.auto_capture ?? false,
    clock: own.clock ?? "",
    hold_still: own.hold_still ?? true,
    code: own.code ?? [],
  };
}

const git = (project: string, args: string[]): string | null => {
  try {
    return execFileSync("git", ["-C", project, ...args], { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 30 });
  } catch {
    return null;
  }
};

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** A file's or folder's fingerprint (a folder: its files' paths and contents, in order), or null when unreadable. */
function fingerprint(path: string): string | null {
  try {
    if (!existsSync(path)) return null;
    if (statSync(path).isFile()) return sha(readFileSync(path));
    const h = createHash("sha256");
    const walk = (dir: string) => {
      for (const name of readdirSync(dir).sort()) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else h.update(`${relative(path, p)}\0`).update(readFileSync(p)).update("\0");
      }
    };
    walk(path);
    return h.digest("hex");
  } catch {
    return null;
  }
}

/**
 * Where a declared data source is. Sieve's state is the main checkout's, also for a command run in a worktree (found on
 * the first real capture, 2026-11-26: `.sieve/state/buckets` read from a worktree was "not observed"): a source under
 * it is read from `root`.
 */
export function dataPath(project: string, root: string, source: string): string {
  const state = /^\.sieve[\\/]state(?:[\\/](.*))?$/.exec(source.replace(/^\.[\\/]/, ""));
  return state ? resolve(root, state[1] ?? "") : resolve(project, source);
}

/** The code and data part of the comparison context (§15), read before the page loads. */
export function codeContext(project: string, root: string, screen: Screen): Pick<Context, "checkout" | "commit" | "uncommitted" | "data" | "state"> {
  const commit = git(project, ["rev-parse", "HEAD"])?.trim() || null;
  const status = git(project, ["status", "--porcelain", "--untracked-files=all"]) ?? "";
  const uncommitted = status.trim() ? sha(`${status}\0${git(project, ["diff", "HEAD", "--binary"]) ?? ""}`).slice(0, 16) : null;
  const data = (screen.data ?? []).map((source) => {
    const f = fingerprint(dataPath(project, root, source));
    return f ? { source, seen: "observed" as const, fingerprint: f.slice(0, 16) } : { source, seen: "declared, not observed" as const, why: "not found or not readable" };
  });
  // One spelling of the checkout (found on real use, 2026-11-26: "D:/..." and "D:\..." for the same folder).
  return { checkout: normPath(resolve(project)), commit, uncommitted, data, state: { steps: sha(JSON.stringify(screen.steps ?? [])).slice(0, 16), user: screen.user ?? null } };
}

async function load(page: Page, url: string, wait: number): Promise<void> {
  const loaded = page.next("Page.loadEventFired", wait);
  const nav = (await page.send("Page.navigate", { url })) as { errorText?: string };
  if (nav.errorText) {
    loaded.catch(() => undefined);
    throw new Error(`${url} didn't load: ${nav.errorText}`);
  }
  await loaded;
}

const evaluate = async (page: Page, expression: string): Promise<unknown> => {
  const r = (await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })) as { result?: { value?: unknown }; exceptionDetails?: { text?: string } };
  if (r.exceptionDetails) throw new Error(`in the page: ${r.exceptionDetails.text ?? "an exception"}`);
  return r.result?.value;
};

async function step(page: Page, s: Step, wait: number): Promise<void> {
  const q = (sel: string) => JSON.stringify(sel);
  if ("goto" in s) return load(page, s.goto, wait);
  if ("wait_ms" in s) return void (await new Promise((r) => setTimeout(r, s.wait_ms)));
  if ("click" in s) {
    const ok = await evaluate(page, `(() => { const e = document.querySelector(${q(s.click)}); if (!e) return false; e.click(); return true; })()`);
    if (!ok) throw new Error(`step click: nothing matches ${s.click}`);
    return;
  }
  if ("type" in s) {
    const ok = await evaluate(page, `(() => { const e = document.querySelector(${q(s.type.selector)}); if (!e) return false; e.focus(); e.value = ${q(s.type.text)}; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
    if (!ok) throw new Error(`step type: nothing matches ${s.type.selector}`);
    return;
  }
  if ("wait_for" in s) {
    const until = Date.now() + wait;
    while (Date.now() < until) {
      if (await evaluate(page, `!!document.querySelector(${q(s.wait_for)})`)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`step wait_for: ${s.wait_for} didn't appear within ${wait} ms`);
  }
}

/**
 * A page script holding the page's clock (Date) at one instant, run before any of the page's own: `new Date()` and
 * `Date.now()` give that instant; dates built from values are untouched. Timers and performance.now() still run.
 */
export const frozenClock = (ms: number) =>
  `(() => { const T = ${ms}; const D = Date; class F extends D { constructor(...a) { if (a.length) super(...a); else super(T); } static now() { return T; } } window.Date = F; })();`;

const STILL ="*,*::before,*::after{transition:none!important;animation-play-state:paused!important;caret-color:transparent!important}";
// A masked element is one black box (V10, docs/design/visual-atlas.md §9: found by planting fake content, 2026-11-26:
// rounded corners left the page's own pixels in the box, and a picture, a ::after text with its own colour and a
// text-fill colour were still drawn): no rounding, no shadow, everything inside it hidden, and what still paints
// (a picture's pixels, a pseudo-element) turned black by the filter.
const MASKED =
  "[data-sieve-masked]{color:transparent!important;-webkit-text-fill-color:transparent!important;background:#000!important;text-shadow:none!important;border-color:#000!important;border-radius:0!important;box-shadow:none!important;outline:none!important;opacity:1!important;mix-blend-mode:normal!important;filter:brightness(0)!important}[data-sieve-masked] *,[data-sieve-masked]::before,[data-sieve-masked]::after{visibility:hidden!important}[data-sieve-masked]::placeholder{color:transparent!important}";

/** Captures one screen at one viewport and stores it. */
export async function captureScreen(c: Config, project: string, root: string, screen: Screen, viewport: { width: number; height: number; scale?: number }): Promise<{ capture: Capture; regions: Region[] }> {
  const s = settings(c);
  const browser = findBrowser(s.browser);
  if (!browser) throw new Error(s.browser ? `the browser set in visual.browser isn't there: ${s.browser}` : "no Chrome, Edge or Chromium found; set visual.browser to one");
  const code = codeContext(project, root, screen);
  // The declared data's bytes, read with its fingerprint, kept for entry-level diffs and reproductions (§12, origins.ts).
  const declared = snapshotData(project, root, screen);
  const page = await openPage(browser, s.load_wait_ms);
  try {
    const scale = viewport.scale ?? 1;
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: scale, mobile: false });
    const features = [{ name: "prefers-reduced-motion", value: "reduce" }, ...(screen.color_scheme ? [{ name: "prefers-color-scheme", value: screen.color_scheme }] : [])];
    await page.send("Emulation.setEmulatedMedia", { media: "", features });
    const clockAt = s.clock ? Date.parse(s.clock) : NaN;
    if (s.clock && Number.isNaN(clockAt)) throw new Error(`visual.clock isn't an instant: ${s.clock}`);
    if (!Number.isNaN(clockAt)) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: frozenClock(clockAt) });
    await load(page, screen.url, s.load_wait_ms);
    for (const st of screen.steps ?? []) await step(page, st, s.load_wait_ms);
    // Held still: animations paused at their current frame, transitions off; remote responses aren't.
    if (s.hold_still) {
      await page.send("Animation.enable");
      await page.send("Animation.setPlaybackRate", { playbackRate: 0 });
    }
    const masks = [...s.masks, ...(screen.masks ?? [])];
    const marked = (await evaluate(
      page,
      `(async () => {
        const style = document.createElement("style");
        style.textContent = ${JSON.stringify((s.hold_still ? STILL : "") + MASKED)};
        document.head.appendChild(style);
        const unmatched = [];
        let applied = 0;
        for (const sel of ${JSON.stringify(masks)}) {
          let found;
          try { found = document.querySelectorAll(sel); } catch { unmatched.push(sel); continue; }
          if (!found.length) unmatched.push(sel);
          for (const e of found) { e.setAttribute("data-sieve-masked", "1"); applied++; }
        }
        // React 18's development build records where each element was written (its fiber's _debugSource; React 19
        // dropped it): copied onto the element for the snapshot, unless Sieve's build step already wrote one (V2).
        let react = 0;
        for (const e of document.querySelectorAll("*")) {
          if (e.hasAttribute(${JSON.stringify(SOURCE_ATTR)})) continue;
          const k = Object.keys(e).find((x) => x.startsWith("__reactFiber$"));
          const src = k ? e[k]?._debugSource : null;
          if (!src || !src.fileName) continue;
          e.setAttribute(${JSON.stringify(REACT_SOURCE_ATTR)}, src.fileName + ":" + src.lineNumber + (src.columnNumber ? ":" + src.columnNumber : ""));
          react++;
        }
        await document.fonts.ready;
        const fonts = [...document.fonts].map((f) => [f.family, f.weight, f.style, f.status].join(" ")).sort();
        const scheme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        return { applied, unmatched, fonts, scheme, react };
      })()`,
    )) as { applied: number; unmatched: string[]; fonts: string[]; scheme: string; react: number };
    await new Promise((r) => setTimeout(r, s.settle_ms));
    const shot = (await page.send("Page.captureScreenshot", { format: "png" })) as { data: string };
    const snap = (await page.send("DOMSnapshot.captureSnapshot", { computedStyles: [...STYLES], includeDOMRects: true })) as unknown as Snapshot;
    const ax = ((await page.send("Accessibility.getFullAXTree")) as { nodes?: AxNode[] }).nodes ?? [];
    const { regions, outside } = regionsOf(snap, ax, (t) => redact(c, t), viewport);
    // Source locations in the project's terms (the file on disk, or a path from the repository's top); one outside the
    // project is dropped, never kept as a path of the machine.
    const top = git(project, ["rev-parse", "--show-toplevel"])?.trim() || null;
    const sources = { build: 0, react: 0, outside: 0 };
    for (const r of regions) {
      if (!r.source) continue;
      const s = sourcePath(project, top, r.source);
      if (!s) {
        sources.outside++;
        delete r.source;
        delete r.source_by;
        continue;
      }
      r.source = `${s.file}:${s.line}${s.col !== undefined ? `:${s.col}` : ""}`;
      sources[r.source_by ?? "build"]++;
    }
    const bytes = Buffer.from(shot.data, "base64");
    const image = putImage(root, bytes);
    const capture: Capture = {
      v: SCHEMA,
      id: `cap-${randomBytes(4).toString("hex")}`,
      at: new Date().toISOString(),
      screen: screen.name,
      url: screen.url,
      image,
      image_bytes: bytes.length,
      regions: regions.length,
      regions_outside: outside,
      masks: { applied: marked.applied, unmatched: marked.unmatched },
      sources,
      context: {
        ...code,
        viewport: { width: viewport.width, height: viewport.height, scale },
        // The scheme the page saw, not only the one declared: with none declared, the headless browser follows the
        // machine's own (found by V3b, 2026-11-26: undeclared captures on this PC were dark, and differed from light
        // ones in every pixel).
        color_scheme: marked.scheme,
        renderer: { browser: page.version.product, headless: true, platform: process.platform, fonts: sha(marked.fonts.join("\n")).slice(0, 16) },
        steadiers: {
          animations: s.hold_still ? "observed" : "not controlled",
          transitions: s.hold_still ? "observed" : "not controlled",
          clock: Number.isNaN(clockAt) ? "not controlled" : "observed",
          remote: "not controlled",
        },
        ...(Number.isNaN(clockAt) ? {} : { clock_at: new Date(clockAt).toISOString() }),
      },
    };
    putCapture(root, capture, regions);
    putData(root, capture.id, declared);
    return { capture, regions };
  } finally {
    await page.close();
  }
}
