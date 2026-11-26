/**
 * The three diff kinds kept apart (docs/design/visual-atlas.md §3): pixel (per region, measured, with a tolerance from
 * measured noise), structural (by lasting region id: appeared, gone, moved, resized, text, role, name and style
 * changed) and described (model words: a seam only, until images can go into model calls). And comparability (§15):
 * the two captures' contexts compared before anything is offered as evidence.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { extensionCommand } from "../src/extensions.js";
import { findBrowser } from "../src/extensions/visual/browser.js";
import { compareContexts, REQUIRED } from "../src/extensions/visual/compare.js";
import { describeDiff, pixelDiff, regionPixels, structuralDiff, TOLERANCE } from "../src/extensions/visual/diff.js";
import type { Region } from "../src/extensions/visual/regions.js";
import type { Context } from "../src/extensions/visual/store.js";

function img(w: number, h: number, fill: [number, number, number] = [255, 255, 255]) {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...fill, 255], i * 4);
  return { width: w, height: h, data };
}
const paint = (im: ReturnType<typeof img>, x: number, y: number, rgb: [number, number, number]) => im.data.set([...rgb, 255], (y * im.width + x) * 4);

describe("pixel diff", () => {
  it("counts pixels that differ by more than the tolerance, and only those", () => {
    const a = img(10, 10);
    const b = img(10, 10);
    paint(b, 1, 1, [0, 0, 0]);
    paint(b, 2, 2, [255 - TOLERANCE, 255, 255]);
    paint(b, 3, 3, [254 - TOLERANCE, 255, 255]);
    const d = pixelDiff(a, b);
    expect(d.changed).toBe(2);
    expect(d.mask[1 * 10 + 1]).toBe(1);
    expect(d.mask[2 * 10 + 2]).toBe(0);
  });

  it("finds a one-pixel change", () => {
    const a = img(50, 40);
    const b = img(50, 40);
    paint(b, 49, 39, [250, 0, 0]);
    expect(pixelDiff(a, b).changed).toBe(1);
  });

  it("refuses pictures of different sizes rather than comparing them", () => {
    expect(() => pixelDiff(img(10, 10), img(10, 11))).toThrow(/sizes differ/);
  });

  it("gives each region its changed pixels and share, and names the innermost region that holds a change", () => {
    const a = img(100, 100);
    const b = img(100, 100);
    for (let x = 10; x < 20; x++) paint(b, x, 10, [0, 0, 0]);
    const regions = [
      { key: "html", box: [0, 0, 100, 100] as [number, number, number, number] },
      { key: "html/body", box: [0, 0, 100, 100] as [number, number, number, number] },
      { key: "html/body/p", box: [0, 0, 50, 20] as [number, number, number, number] },
      { key: "html/body/div", box: [50, 50, 50, 50] as [number, number, number, number] },
    ];
    const per = regionPixels(pixelDiff(a, b), regions);
    expect(per.get("html/body/p")).toEqual({ changed: 10, share: 0.01, innermost: true });
    expect(per.get("html")).toMatchObject({ changed: 10, innermost: false });
    expect(per.get("html/body/div")).toMatchObject({ changed: 0 });
  });
});

const region = (path: string, box: [number, number, number, number], extra: Partial<Region> = {}): Region => ({ path, tag: path.split("/").pop()!, box, styles: { color: "rgb(0, 0, 0)", display: "block" }, ...extra });

describe("structural diff, by region id", () => {
  it("says what appeared, went, moved, resized, and whose text, role, name or style changed", () => {
    const from = [region("html", [0, 0, 800, 600]), region("html/h1", [0, 0, 200, 40], { text: "Orders", role: "heading", name: "Orders" }), region("html/p", [0, 50, 300, 20], { text: "x" }), region("html/footer", [0, 500, 800, 40])];
    const to = [region("html", [0, 0, 800, 600]), region("html/h1", [0, 30, 260, 40], { text: "All orders", role: "heading", name: "All orders", styles: { color: "rgb(200, 0, 0)", display: "block" } }), region("html/p", [0, 80, 300, 20], { text: "x", role: "note" }), region("html/nav", [0, 0, 100, 600])];
    const ids = { from: { html: "vr-00000001", "html/h1": "vr-00000002", "html/p": "vr-00000003", "html/footer": "vr-00000004" }, to: { html: "vr-00000001", "html/h1": "vr-00000002", "html/p": "vr-00000003", "html/nav": "vr-00000005" } };
    const d = structuralDiff(from, to, ids);
    const h1 = d.changed.find((c) => c.id === "vr-00000002")!;
    expect(h1.moved).toEqual([0, 30]);
    expect(h1.resized).toEqual([60, 0]);
    expect(h1.text).toEqual(["Orders", "All orders"]);
    expect(h1.name).toEqual(["Orders", "All orders"]);
    expect(h1.styles).toEqual({ color: ["rgb(0, 0, 0)", "rgb(200, 0, 0)"] });
    expect(d.changed.find((c) => c.id === "vr-00000003")!.role).toEqual([undefined, "note"]);
    expect(d.changed.some((c) => c.id === "vr-00000001")).toBe(false);
    expect(d.appeared.map((x) => x.id)).toEqual(["vr-00000005"]);
    expect(d.gone.map((x) => x.id)).toEqual(["vr-00000004"]);
  });
});

describe("described diff: a seam, not built", () => {
  it("says it isn't available and why, and is never evidence", () => {
    expect(describeDiff()).toEqual({ kind: "described", available: false, why: expect.stringMatching(/images in model calls/) });
  });
});

const ctx = (over: Partial<Context> = {}): Context => ({
  checkout: "D:/repo",
  commit: "a".repeat(40),
  uncommitted: null,
  data: [{ source: "data.json", seen: "observed", fingerprint: "f1" }],
  state: { steps: "s1", user: null },
  viewport: { width: 1440, height: 900, scale: 1 },
  color_scheme: "light",
  renderer: { browser: "Chrome/142", headless: true, platform: "win32", fonts: "fonts1" },
  steadiers: { animations: "observed", transitions: "observed", clock: "not controlled", remote: "not controlled" },
  ...over,
});

describe("comparability of two captures", () => {
  it("is comparable when every required field is equal, whatever code or data changed (the change under study)", () => {
    const v = compareContexts(ctx(), ctx({ commit: "b".repeat(40), data: [{ source: "data.json", seen: "observed", fingerprint: "f2" }] }));
    expect(v.verdict).not.toBe("not comparable");
    expect(v.changed.join(" ")).toMatch(/commit/);
    expect(v.changed.join(" ")).toMatch(/data\.json/);
  });

  it("is not comparable when a required field differs, and names it", () => {
    for (const field of REQUIRED) {
      const other: Partial<Context> =
        field === "viewport" ? { viewport: { width: 1280, height: 800, scale: 1 } } : field === "color_scheme" ? { color_scheme: "dark" } : field === "renderer.browser" ? { renderer: { ...ctx().renderer, browser: "Edg/140" } } : field === "renderer.fonts" ? { renderer: { ...ctx().renderer, fonts: "fonts2" } } : field === "renderer.platform" ? { renderer: { ...ctx().renderer, platform: "linux" } } : field === "state" ? { state: { steps: "s2", user: null } } : field === "clock_at" ? { clock_at: "2026-01-01T00:00:00.000Z" } : {};
      const v = compareContexts(ctx(), ctx(other));
      expect(v.verdict, field).toBe("not comparable");
      expect(v.differs.join(" "), field).toContain(field.split(".")[0]!);
    }
  });

  it("is comparable with gaps when an input wasn't observed in either, naming it", () => {
    const v = compareContexts(ctx(), ctx({ data: [{ source: "data.json", seen: "declared, not observed", why: "not found" }] }));
    expect(v.verdict).toBe("comparable with gaps");
    expect(v.gaps.join(" ")).toContain("data.json");
  });

  it("treats a colour scheme a capture didn't record (made before it was recorded) as a gap, not as equal", () => {
    const v = compareContexts(ctx({ color_scheme: null }), ctx());
    expect(v.verdict).toBe("comparable with gaps");
    expect(v.gaps.join(" ")).toContain("color_scheme");
  });

  it("notes fields V3b found move no pixels (clock, animations, browser) without holding them against the diff", () => {
    const v = compareContexts(ctx(), ctx({ renderer: { ...ctx().renderer, browser: "Edg/158" }, clock_at: "2026-01-01T00:00:00.000Z", steadiers: { ...ctx().steadiers, clock: "observed", animations: "not controlled" } }));
    expect(v.verdict).toBe("comparable");
    expect(v.notes.join(" ")).toMatch(/browser.*clock.*animations/);
  });

  it("names a data source declared in one capture and missing from the other as a gap", () => {
    const v = compareContexts(ctx(), ctx({ data: [] }));
    expect(v.verdict).toBe("comparable with gaps");
    expect(v.gaps.join(" ")).toContain("data.json");
  });
});

const browser = findBrowser("");
describe.skipIf(!browser)("`sieve visual diff` and `regions` on real captures (a hidden headless browser)", () => {
  let project: string;
  let server: Server;
  let url: string;
  let page = "";
  const root = () => join(project, ".sieve", "state");
  const PAGE = (o: { title: string; color: string; top: number; extra?: string }) => `<!doctype html><html><head><style>body{margin:0;font:16px sans-serif} h1{color:${o.color};margin:${o.top}px 0 0 10px} .row{height:30px}</style></head><body>
    <h1>${o.title}</h1><ul><li class="row">alpha</li><li class="row">beta</li>${o.extra ?? ""}</ul><button data-testid="save">Save</button></body></html>`;

  const settings = (visual: object) => writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { visual: { enabled: true } }, visual }));
  const run = async (args: string[]) => {
    const config = loadConfig(project, { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH });
    const cmd = await extensionCommand(config, "visual");
    const out: string[] = [];
    const code = await cmd!.run(args, { project, root: root(), config, print: (l) => out.push(l) });
    return { code, text: out.join("\n") };
  };

  beforeEach(async () => {
    project = mkdtempSync(join(tmpdir(), "sieve-visual-diff-"));
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    mkdirSync(root(), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: project, windowsHide: true });
    writeFileSync(join(project, ".gitignore"), ".sieve/state/\n");
    server = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(page));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  });
  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("diffs the last two comparable captures: the verdict first, then per region by lasting id, structure and pixels apart", async () => {
    settings({ screens: [{ name: "home", url, color_scheme: "light" }], viewports: [{ width: 600, height: 400 }] });
    page = PAGE({ title: "Orders", color: "rgb(0, 0, 0)", top: 10 });
    expect((await run(["capture"])).code).toBe(0);
    page = PAGE({ title: "All orders", color: "rgb(200, 0, 0)", top: 40, extra: `<li class="row">gamma</li>` });
    expect((await run(["capture"])).code).toBe(0);
    const { code, text } = await run(["diff", "home"]);
    expect(code, text).toBe(0);
    const lines = text.split("\n");
    expect(lines[1]).toMatch(/^Comparable: /);
    expect(text).toMatch(/Changed between them \(the change under study\): .*|Nothing recorded changed/);
    expect(text).toMatch(/Pixel diff \(measured.*\): \d+ of 240000 pixels changed/);
    const h1 = lines.find((l) => l.includes(" h1 "))!;
    expect(h1).toMatch(/^ {2}vr-[0-9a-f]{8} h1 heading "All orders" at html\/body\/h1: moved 0, 30 px;.*text "Orders" to "All orders"; .*color rgb\(0, 0, 0\) to rgb\(200, 0, 0\); \d+ pixels changed/);
    expect(text).toMatch(/vr-[0-9a-f]{8} li listitem "gamma".*: appeared/);
    // The button kept its id and moved down with the rest.
    expect(text).toMatch(/vr-[0-9a-f]{8} button "Save" at html\/body\/button: moved 0, \d+ px/);
    expect(text).toContain("Described diff (judged): not available");
    const regions = await run(["regions", text.match(/to (cap-[0-9a-f]{8})/)![1]!]);
    expect(regions.code).toBe(0);
    expect(regions.text).toMatch(/vr-[0-9a-f]{8} html\/body\/h1 \| h1 heading "All orders" \| .* \| continued \(/);
    expect(regions.text).toMatch(/html\/body\/ul\/li\[3\] \| li listitem "gamma" \| .* \| new here/);
  }, 90000);

  it("offers no diff for captures that aren't comparable, naming the field, and lists them side by side", async () => {
    settings({ screens: [{ name: "home", url, color_scheme: "light" }], viewports: [{ width: 600, height: 400 }] });
    page = PAGE({ title: "Orders", color: "rgb(0, 0, 0)", top: 10 });
    await run(["capture"]);
    settings({ screens: [{ name: "home", url, color_scheme: "dark" }], viewports: [{ width: 600, height: 400 }] });
    await run(["capture"]);
    const { code, text } = await run(["diff", "home"]);
    expect(code).toBe(1);
    expect(text).toContain("no two captures of home are comparable");
    expect(text).toMatch(/Not comparable: color_scheme light vs dark/);
    expect(text).toMatch(/side by side/);
    expect(text).not.toMatch(/Pixel diff|Structural diff/);
    const named = await run(["diff", "home", ...[...text.matchAll(/(cap-[0-9a-f]{8})/g)].map((m) => m[1]!).slice(0, 2)]);
    expect(named.text).toMatch(/Not comparable: color_scheme/);
    expect(named.text).not.toMatch(/Pixel diff/);
  }, 90000);

  it("says what is missing when there is nothing to compare", async () => {
    settings({ screens: [{ name: "home", url }], viewports: [{ width: 400, height: 300 }] });
    expect((await run(["diff", "home"])).text).toMatch(/no captures of home on record/);
    expect((await run(["regions", "cap-00000000"])).text).toMatch(/no capture cap-00000000/);
  }, 30000);
});
