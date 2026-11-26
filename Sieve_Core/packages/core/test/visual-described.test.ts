/**
 * The described diff (docs/design/visual-atlas.md §§3, 16; V6): a model's words for what changed, from masked crops
 * of the changed regions only, behind settings `models.images` and `visual.described` (both off by default), always
 * labelled judged and never the only evidence.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Post } from "../src/models.js";
import { clusters, describedDiff, parseClaims } from "../src/extensions/visual/described.js";
import { cropRgba, decodePng, encodePng } from "../src/extensions/visual/png.js";
import type { Region } from "../src/extensions/visual/regions.js";
import type { DiffResult } from "../src/extensions/visual/report.js";
import { putCapture, putImage, SCHEMA, type Capture } from "../src/extensions/visual/store.js";

const W = 200;
const H = 100;
function img(fill: [number, number, number]) {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([...fill, 255], i * 4);
  return { width: W, height: H, data };
}

describe("PNG encoding and crops", () => {
  it("encodes pixels that decode back the same, and crops a box clipped to the picture", () => {
    const a = img([10, 20, 30]);
    a.data.set([200, 0, 0, 255], (5 * W + 7) * 4);
    const back = decodePng(encodePng(a));
    expect(back.width).toBe(W);
    expect(Buffer.from(back.data).equals(Buffer.from(a.data))).toBe(true);
    const c = cropRgba(a, [5, 3, 4, 4])!;
    expect([c.width, c.height]).toEqual([4, 4]);
    expect([...c.data.subarray((2 * 4 + 2) * 4, (2 * 4 + 2) * 4 + 4)]).toEqual([200, 0, 0, 255]);
    expect(cropRgba(a, [W + 5, 0, 10, 10])).toBeNull();
    expect(cropRgba(a, [W - 2, H - 2, 10, 10])).toMatchObject({ width: 2, height: 2 });
  });
});

const R = (path: string, box: [number, number, number, number], extra: Partial<Region> = {}): Region => ({ path, tag: path.split("/").pop()!, box, styles: {}, ...extra });

describe("which parts of the screen are shown to the model", () => {
  it("shows changed regions smaller than half the screen, outermost first, not the page containers", () => {
    const changed = [R("html", [0, 0, W, H]), R("html/body/div", [10, 10, 50, 20]), R("html/body/div/b", [12, 12, 10, 10]), R("html/body/p", [100, 50, 40, 20])];
    expect(clusters(changed.map((region) => ({ region })), { width: W, height: H }).map((b) => b.join(","))).toEqual(["2,2,66,36", "92,42,56,36"]);
  });

  it("shows one box around every change when there are too many to show one by one, or only page-wide ones", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ region: R(`html/body/p[${i}]`, [i * 20, 0, 10, 10]) }));
    expect(clusters(many, { width: W, height: H })).toHaveLength(1);
    expect(clusters([{ region: R("html", [0, 0, W, H]) }], { width: W, height: H })).toEqual([[0, 0, W, H]]);
  });
});

describe("parsing the model's claims", () => {
  it("takes a JSON list of strings, fenced or not, and refuses anything else", () => {
    expect(parseClaims('["The button turned red."]')).toEqual(["The button turned red."]);
    expect(parseClaims('```json\n["a", "b"]\n```')).toEqual(["a", "b"]);
    expect(parseClaims("[]")).toEqual([]);
    expect(parseClaims("The button is red")).toBeNull();
    expect(parseClaims('[1, "a"]')).toBeNull();
  });
});

describe("the described diff", () => {
  let project: string;
  let root: string;
  let result: DiffResult;
  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), "sieve-described-"));
    root = join(project, ".sieve", "state");
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    const before = img([255, 255, 255]);
    const after = img([255, 255, 255]);
    // A secret-looking region the repo masks: blanked in the shot, but paint it here to show the crop blanks it again.
    for (let y = 10; y < 30; y++) for (let x = 10; x < 60; x++) after.data.set([0, 0, 255, 255], (y * W + x) * 4);
    for (let y = 12; y < 18; y++) for (let x = 12; x < 30; x++) after.data.set([250, 250, 0, 255], (y * W + x) * 4);
    const cap = (id: string, png: Buffer, regions: Region[]): Capture => {
      const c: Capture = {
        v: SCHEMA,
        id,
        at: new Date().toISOString(),
        screen: "s",
        url: "http://x/",
        image: putImage(root, png),
        image_bytes: png.length,
        regions: regions.length,
        regions_outside: 0,
        masks: { applied: 1, unmatched: [] },
        context: {
          checkout: project,
          commit: null,
          uncommitted: null,
          data: [],
          state: { steps: "", user: null },
          viewport: { width: W, height: H, scale: 1 },
          color_scheme: "light",
          renderer: { browser: "x", headless: true, platform: "win32", fonts: "" },
          steadiers: { animations: "observed", transitions: "observed", clock: "not controlled", remote: "not controlled" },
        },
      };
      putCapture(root, c, regions);
      return c;
    };
    const regions = [R("html", [0, 0, W, H]), R("html/body/div", [10, 10, 50, 20], { name: "Save", role: "button" }), R("html/body/div/span", [12, 12, 18, 6], { masked: true, text: "<masked>" })];
    const from = cap("cap-00000001", encodePng(before), regions);
    const to = cap("cap-00000002", encodePng(after), regions);
    result = { from, to, changed: [{ id: "vr-00000002", key: "html/body/div", side: "to", region: regions[1]!, what: ["background-color rgb(255, 255, 255) to rgb(0, 0, 255)"] }] };
  });
  afterEach(() => rmSync(project, { recursive: true, force: true }));

  const settings = (s: object) => writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { visual: { enabled: true } }, ...s }));
  const config = () => loadConfig(project, { SIEVE_HOME: join(project, "no-user-layer") });
  const systems = (c: ReturnType<typeof config>) => {
    c.systems = { machines: { pc: { hostname: "testhost" } }, proxies: { p: { machine: "pc", url: "http://127.0.0.1:1" } }, roles: { default: { model: "m-1", effort: null } } } as unknown as typeof c.systems;
    return c;
  };

  it("is off by default and says why, making no call", async () => {
    settings({});
    let calls = 0;
    const post: Post = async () => (calls++, null);
    const out = await describedDiff(systems(config()), root, result, { home: project, host: "testhost", post, deadlineMs: 5000 });
    expect(calls).toBe(0);
    expect(out.lines.join("\n")).toMatch(/^Described diff \(judged\): off: settings visual\.described/);
  });

  it("stays off when visual.described is on but pictures may not go to a model here (models.images)", async () => {
    settings({ visual: { described: true } });
    let calls = 0;
    const post: Post = async () => (calls++, null);
    const out = await describedDiff(systems(config()), root, result, { home: project, host: "testhost", post, deadlineMs: 5000 });
    expect(calls).toBe(0);
    expect(out.lines.join("\n")).toMatch(/models\.images is off/);
  });

  it("sends masked crops of the changed regions, before and after, and labels the answer judged", async () => {
    settings({ visual: { described: true }, models: { images: true } });
    let sent: { content: { type: string; text?: string; image_url?: { url: string } }[] }[] = [];
    const post: Post = async (_u, _h, body) => {
      sent = (body as { messages: { content: never }[] }).messages.slice(1) as never;
      return { status: 200, body: { choices: [{ message: { content: '["The Save button\'s background turned blue."]' } }] } };
    };
    const out = await describedDiff(systems(config()), root, result, { home: project, host: "testhost", post, deadlineMs: 5000 });
    const text = out.lines.join("\n");
    expect(text).toMatch(/^Described diff \(judged by m-1; a model's words, never evidence on their own\):/);
    expect(text).toContain("- The Save button's background turned blue.");
    const parts = sent[0]!.content;
    const pictures = parts.filter((p) => p.type === "image_url");
    expect(pictures).toHaveLength(2);
    expect(parts[0]!.text).toMatch(/1 before/);
    expect(parts[0]!.text).not.toMatch(/rgb\(0, 0, 255\)/); // never the structural diff's words
    // The masked span's pixels are blank in the crop sent, whatever the picture held.
    const after = decodePng(Buffer.from(pictures[1]!.image_url!.url.split(",")[1]!, "base64"));
    const px = (x: number, y: number) => [...after.data.subarray((y * after.width + x) * 4, (y * after.width + x) * 4 + 3)];
    // crop starts at (2, 2): the span's (14, 14) is at (12, 12) in the crop.
    expect(px(12, 12)).toEqual([0, 0, 0]);
    expect(px(40 - 2, 25 - 2)).toEqual([0, 0, 255]);
  });
});
