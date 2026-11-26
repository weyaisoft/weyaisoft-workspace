/**
 * References and pasted pictures (docs/design/visual-atlas.md §§6, 13): how a screen should look, kept apart from how
 * it looked and how it looks now; approved only by the owner's confirmed read-back naming the reference (nothing the
 * agent says alone), replaced only by a later approved one, stale (shown, never dropped) when its regions' identity
 * breaks or the screen's declared states change; the latest capture compared against open references, where a clean
 * diff from the previous capture never counts; and a pasted picture matched to its screen and region.
 *
 * Captures are written straight into the store here (synthetic pictures and regions), so no browser is needed; the
 * mockup test renders HTML in a hidden headless browser when one is present.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { extensionCommand } from "../src/extensions.js";
import { itemId } from "../src/ids.js";
import { findBrowser } from "../src/extensions/visual/browser.js";
import { decide, grey, landmarksOf, latestTargets, matchPicture } from "../src/extensions/visual/look.js";
import type { Rgba } from "../src/extensions/visual/png.js";
import type { Region } from "../src/extensions/visual/regions.js";
import { readEvents as readVisualEvents } from "../src/extensions/visual/events.js";
import { recordOf } from "../src/extensions/visual/record.js";
import { pastedPictures, readReferences } from "../src/extensions/visual/references.js";
import { imagePath, putCapture, putImage, readCaptures, readRegions, SCHEMA, type Capture } from "../src/extensions/visual/store.js";

let project: string;
let env: NodeJS.ProcessEnv;
const root = () => join(project, ".sieve", "state");

function encodePng(img: Rgba): Buffer {
  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) Buffer.from(img.data.subarray(y * stride, (y + 1) * stride)).copy(raw, y * (stride + 1) + 1);
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function canvas(w: number, h: number, bg: [number, number, number] = [250, 250, 250]): Rgba {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...bg, 255], i * 4);
  return { width: w, height: h, data };
}
function fill(img: Rgba, box: number[], rgb: [number, number, number]): void {
  for (let y = box[1]!; y < box[1]! + box[3]!; y++) for (let x = box[0]!; x < box[0]! + box[2]!; x++) img.data.set([...rgb, 255], (y * img.width + x) * 4);
}
/** Strokes standing in for the glyphs of `text`: the same text always draws the same strokes. */
function glyphs(img: Rgba, box: number[], text: string, ink: [number, number, number] = [20, 20, 20]): void {
  let seed = [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let x = box[0]! + 2; x < box[0]! + box[2]! - 2; x += 2 + Math.floor(rnd() * 3)) {
    const top = box[1]! + 2 + Math.floor(rnd() * (box[3]! / 3));
    const bottom = box[1]! + box[3]! - 2 - Math.floor(rnd() * (box[3]! / 3));
    fill(img, [x, top, 1 + Math.floor(rnd() * 2), Math.max(1, bottom - top)], ink);
  }
}
/** Bilinear resize of a picture, as a display or a paste would. */
function scaleImg(img: Rgba, f: number): Rgba {
  const w = Math.round(img.width * f);
  const h = Math.round(img.height * f);
  const out = canvas(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.width - 1, Math.max(0, (x + 0.5) / f - 0.5));
      const sy = Math.min(img.height - 1, Math.max(0, (y + 0.5) / f - 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(img.width - 1, x0 + 1);
      const y1 = Math.min(img.height - 1, y0 + 1);
      const tx = sx - x0;
      const ty = sy - y0;
      for (let c = 0; c < 4; c++) {
        const p = (xx: number, yy: number) => img.data[(yy * img.width + xx) * 4 + c]!;
        out.data[(y * w + x) * 4 + c] = Math.round((p(x0, y0) * (1 - tx) + p(x1, y0) * tx) * (1 - ty) + (p(x0, y1) * (1 - tx) + p(x1, y1) * tx) * ty);
      }
    }
  return out;
}
function cropImg(img: Rgba, box: number[]): Rgba {
  const out = canvas(box[2]!, box[3]!);
  for (let y = 0; y < box[3]!; y++) out.data.set(img.data.subarray(((box[1]! + y) * img.width + box[0]!) * 4, ((box[1]! + y) * img.width + box[0]! + box[2]!) * 4), y * box[2]! * 4);
  return out;
}

type Spec = { path: string; box: [number, number, number, number]; text?: string; color?: string; bg?: [number, number, number] };
const SHELL: Spec[] = [
  { path: "html", box: [0, 0, 400, 300] },
  { path: "html/body", box: [0, 0, 400, 300] },
  { path: "html/body/nav", box: [0, 0, 90, 300], bg: [235, 235, 240] },
  { path: "html/body/nav/a[1]", box: [8, 10, 70, 18], text: "Overview" },
  { path: "html/body/nav/a[2]", box: [8, 34, 70, 18], text: "Settings menu" },
];
const HOME: Spec[] = [
  ...SHELL,
  { path: "html/body/h1", box: [110, 16, 140, 26], text: "Orders today" },
  { path: "html/body/div", box: [110, 60, 220, 130], bg: [225, 238, 252] },
  { path: "html/body/div/p", box: [122, 72, 160, 18], text: "Total due this month" },
  { path: "html/body/div/span", box: [122, 104, 130, 16], text: "Due on the third" },
  { path: "html/body/div/button", box: [122, 150, 90, 26], text: "Pay now", bg: [40, 90, 200] },
];
const OTHER: Spec[] = [
  ...SHELL,
  { path: "html/body/h1", box: [110, 16, 140, 26], text: "Account settings" },
  { path: "html/body/div", box: [110, 60, 220, 130], bg: [240, 240, 228] },
  { path: "html/body/div/p", box: [122, 72, 160, 18], text: "Email address on file" },
];

/** A screen's picture and regions from specs; `change` alters one region's colour (a planted regression). */
function render(specs: Spec[], change?: { path: string; ink: [number, number, number]; color: string }): { image: Rgba; regions: Region[] } {
  const image = canvas(400, 300);
  const regions: Region[] = [];
  for (const s of specs) {
    if (s.bg) fill(image, s.box, s.bg);
    const hit = change?.path === s.path;
    if (s.text) glyphs(image, s.box, s.text, hit ? change!.ink : s.bg ? [250, 250, 250] : [20, 20, 20]);
    regions.push({ path: s.path, tag: s.path.split("/").pop()!.replace(/\[\d+\]$/, ""), box: s.box, styles: { color: hit ? change!.color : "rgb(20, 20, 20)", display: "block" }, ...(s.text ? { text: s.text } : {}) });
  }
  return { image, regions };
}

let n = 0;
function store(screen: string, shot: { image: Rgba; regions: Region[] }, over: { scheme?: string; at?: string } = {}): Capture {
  const bytes = encodePng(shot.image);
  const capture: Capture = {
    v: SCHEMA,
    id: `cap-${(++n).toString(16).padStart(8, "0")}`,
    at: over.at ?? new Date(Date.UTC(2026, 10, 26, 10, 0, n)).toISOString(),
    screen,
    url: `http://127.0.0.1/#${screen}`,
    image: putImage(root(), bytes),
    image_bytes: bytes.length,
    regions: shot.regions.length,
    regions_outside: 0,
    masks: { applied: 0, unmatched: [] },
    context: {
      checkout: project,
      commit: "a".repeat(40),
      uncommitted: null,
      data: [],
      state: { steps: "x", user: null },
      viewport: { width: 400, height: 300, scale: 1 },
      color_scheme: over.scheme ?? "light",
      renderer: { browser: "Chrome/1", headless: true, platform: "win32", fonts: "f" },
      steadiers: { animations: "observed", transitions: "observed", clock: "not controlled", remote: "not controlled" },
    },
  };
  putCapture(root(), capture, shot.regions);
  return capture;
}

const SCREENS = [
  { name: "home", url: "http://127.0.0.1/#home" },
  { name: "other", url: "http://127.0.0.1/#other" },
];
function settings(screens: object[] = SCREENS): void {
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { visual: { enabled: true } }, visual: { screens, viewports: [{ width: 400, height: 300 }] } }));
}
async function run(args: string[]): Promise<{ code: number; text: string }> {
  const config = loadConfig(project, env);
  const cmd = await extensionCommand(config, "visual");
  const out: string[] = [];
  const code = await cmd!.run(args, { project, root: root(), config, print: (l) => out.push(l) });
  return { code, text: out.join("\n") };
}
/** The owner's yes to a read-back, as the read-back hook records it in a session's folder. */
function confirm(session: string, readback: string, at: string, extra: object = {}): void {
  mkdirSync(join(root(), session), { recursive: true });
  const file = join(root(), session, "readback.json");
  const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { pending: null, confirmed: [] };
  state.confirmed.push({ readback, owner: "yes", at, ...extra });
  writeFileSync(file, JSON.stringify(state));
}
const refId = (text: string) => /(vref-[0-9a-f]{8}) proposed/.exec(text)![1]!;
const later = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString();
const images = () => {
  const dir = join(root(), "visual", "images");
  return existsSync(dir) ? readdirSync(dir).flatMap((d) => readdirSync(join(dir, d))).length : 0;
};

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-visual-refs-"));
  env = { SIEVE_HOME: join(project, "no-user-layer"), HOME: join(project, "home"), PATH: process.env.PATH };
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  mkdirSync(root(), { recursive: true });
  settings();
  n = 0;
});
afterEach(() => rmSync(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

describe("a reference's life: approved only by the owner's confirmed read-back", () => {
  it("is proposed until a read-back naming it is confirmed; the agent's words, a pending read-back or an older yes don't approve it", async () => {
    const c0 = store("home", render(HOME));
    const added = await run(["reference", "add", c0.id, "--regions", "all"]);
    expect(added.code, added.text).toBe(0);
    const id = refId(added.text);
    expect(added.text).toMatch(new RegExp(`counts for nothing until the owner confirms a read-back with an item naming ${id}`));
    expect((await run(["references"])).text).toMatch(new RegExp(`${id} capture of home .*: proposed .*counts for nothing`));
    // A yes confirmed before the reference existed names nothing it could mean.
    confirm("S0", `Read-back:\n1. Approve ${id} as how home should look.`, "2020-01-01T00:00:00.000Z");
    // A read-back asked for but not yet answered.
    mkdirSync(join(root(), "S1"), { recursive: true });
    writeFileSync(join(root(), "S1", "readback.json"), JSON.stringify({ pending: { owner: "approve it", at: later(1) }, confirmed: [] }));
    // The agent saying so in a transcript is no record at all.
    writeFileSync(join(project, "t.jsonl"), JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: `The owner approved ${id}.` }] } }));
    expect((await run(["references"])).text).toMatch(/: proposed /);
    const cmp = await run(["compare", "home"]);
    expect(cmp.text).toMatch(/References that don't count here:\n {2}vref-[0-9a-f]{8} .*proposed/);
    expect(cmp.text).toMatch(/No approved appearance on record for any of the \d+ regions of home/);
    expect(cmp.text).not.toMatch(/Looks as intended/);
  });

  it("is approved by the confirmed item's lasting id, and stays approved on record when the session's folder is gone", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id])).text);
    const at = later(1);
    confirm("S2", `Read-back:\n1. Keep the pay button blue.\n2. Approve ${id} as how home should look.`, at);
    const list = await run(["references", "home"]);
    expect(list.text).toContain(`approved by read-back item ${itemId("S2", at, 2)} (confirmed ${at})`);
    rmSync(join(root(), "S2"), { recursive: true });
    expect((await run(["references"])).text).toContain(`approved by read-back item ${itemId("S2", at, 2)}`);
  });

  it("is withdrawn when the owner withdraws the item that approved it", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id])).text);
    const at = later(1);
    confirm("S3", `Read-back:\n1. Approve ${id}.`, at, { withdrawn: [{ number: 1, at: later(2) }] });
    expect((await run(["references"])).text).toMatch(new RegExp(`${id} .*: withdrawn: the read-back item that approved it \\(r-[0-9a-f]{8}\\) was dropped`));
  });

  it("is replaced only by a later reference naming it once that one is approved, with replaced_by", async () => {
    const c0 = store("home", render(HOME));
    const a = refId((await run(["reference", "add", c0.id])).text);
    confirm("S4", `Read-back:\n1. Approve ${a}.`, later(1));
    const c1 = store("home", render(HOME, { path: "html/body/div/button", ink: [255, 200, 0], color: "rgb(255, 200, 0)" }));
    const b = refId((await run(["reference", "add", c1.id, "--replaces", a])).text);
    expect((await run(["references"])).text).toMatch(new RegExp(`${a} .*: approved by`));
    confirm("S4", `Read-back:\n1. Approve ${b}, the yellow pay button.`, later(2));
    const list = (await run(["references"])).text;
    expect(list).toMatch(new RegExp(`${a} .*: replaced by ${b}`));
    expect(list).toMatch(new RegExp(`${b} .*replaces ${a}: approved by`));
    expect((await run(["reference", "add", c1.id, "--replaces", "vref-00000000"])).text).toMatch(/no reference vref-00000000 on record/);
  });

  it("goes stale, shown and never dropped, when a region it covers is gone or the screen's declared states change", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id, "--regions", "html/body/div/button,html/body/h1"])).text);
    confirm("S5", `Read-back:\n1. Approve ${id}.`, later(1));
    store("home", render(HOME.filter((s) => s.path !== "html/body/div/button")));
    const list = (await run(["references"])).text;
    expect(list).toMatch(new RegExp(`${id} .*approved by .*STALE, shown and not used until the owner's word replaces it: region vr-[0-9a-f]{8} \\(html/body/div/button\\) is gone`));
    const cmp = (await run(["compare", "home"])).text;
    expect(cmp).toMatch(new RegExp(`References that don't count here:\\n {2}${id} .*STALE`));
    expect(cmp).not.toMatch(/Looks as intended/);
    settings([{ ...SCREENS[0], steps: [{ wait_ms: 500 }] }, SCREENS[1]]);
    expect((await run(["references"])).text).toMatch(/the screen's declared states \(its steps\) changed since it was proposed/);
  });

  it("keeps records to their schema: a malformed line is reported and never used; an annotation needs the owner's words", async () => {
    const c0 = store("home", render(HOME));
    expect((await run(["reference", "add", c0.id, "--kind", "annotation"])).text).toMatch(/needs the owner's words/);
    mkdirSync(join(root(), "visual"), { recursive: true });
    writeFileSync(join(root(), "visual", "references.jsonl"), `${JSON.stringify({ schema: "sieve-visual-reference/1", id: "vref-zz", kind: "capture" })}\n`);
    const list = await run(["references"]);
    expect(list.code).toBe(1);
    expect(list.text).toMatch(/Records that fail their schema \(not used\): references.jsonl line 1: id vref-zz isn't vref-<8 hex>/);
    expect(readReferences(root()).refs).toEqual([]);
  });
});

// Part 5 (retention, the event log, the record query) left these to whatever holds references (retention.ts, events.ts,
// record.ts); found when part 4 was merged with it, 2026-11-26.
describe("references with retention, the event log and the record query", () => {
  const yellow = { path: "html/body/div/button", ink: [255, 200, 0] as [number, number, number], color: "rgb(255, 200, 0)" };
  const red = { path: "html/body/div/button", ink: [220, 30, 30] as [number, number, number], color: "rgb(220, 30, 30)" };
  const keep = (n: number) =>
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { visual: { enabled: true } }, visual: { screens: SCREENS, viewports: [{ width: 400, height: 300 }], keep_images: n } }));
  const hasImage = (c: Capture) => existsSync(imagePath(root(), c.image!));

  it("an approved reference keeps its capture's image through `sieve visual clean`, with no other command first; replaced, it doesn't", async () => {
    keep(1);
    const c0 = store("home", render(HOME));
    const a = refId((await run(["reference", "add", c0.id])).text);
    confirm("S20", `Read-back:\n1. Approve ${a}.`, later(1));
    const c1 = store("home", render(HOME, yellow));
    const first = await run(["clean"]);
    expect(first.text).toMatch(new RegExp(`Kept, cited: ${c0.id} \\(reference ${a}`));
    expect(hasImage(c0)).toBe(true);
    const b = refId((await run(["reference", "add", c1.id, "--replaces", a])).text);
    confirm("S20", `Read-back:\n1. Approve ${b}.`, later(2));
    store("home", render(HOME, red));
    const second = await run(["clean"]);
    expect(second.text).toMatch(new RegExp(`Removed the images of 1 capture .*: ${c0.id}\\.`));
    expect(second.text).toMatch(new RegExp(`Kept, cited: ${c1.id} \\(reference ${b}`));
    const replaced = readVisualEvents(root()).events.filter((e) => e.kind === "reference_replaced");
    expect(replaced).toMatchObject([{ detail: { ref: a, replaced_by: b }, capture: c0.id }]);
    // Read again: logged once.
    await run(["references"]);
    expect(readVisualEvents(root()).events.filter((e) => e.kind === "reference_replaced")).toHaveLength(1);
  });

  it("a reference only proposed keeps nothing", async () => {
    keep(1);
    const c0 = store("home", render(HOME));
    await run(["reference", "add", c0.id]);
    store("home", render(HOME, yellow));
    expect((await run(["clean"])).text).toMatch(new RegExp(`Removed the images of 1 capture .*: ${c0.id}\\.`));
  });

  it("compare logs a difference from a reference once per capture, and the record query gives the approved appearance", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id, "--regions", "all"])).text);
    const before = recordOf(loadConfig(project, env), root(), "vr-00000000");
    expect(before.approved.status).toBe("none on record");
    confirm("S21", `Read-back:\n1. Approve ${id}.`, later(1));
    const c1 = store("home", render(HOME, yellow));
    const cmp = (await run(["compare", "home"])).text;
    const button = /(vr-[0-9a-f]{8}) html\/body\/div\/button: differs/.exec(cmp)![1]!;
    await run(["compare", "home"]);
    const differs = readVisualEvents(root()).events.filter((e) => e.kind === "reference_differs");
    expect(differs).toHaveLength(1);
    expect(differs[0]).toMatchObject({ capture: c1.id, screen: "home", detail: { ref: id } });
    expect(differs[0]!.regions).toContain(button);
    const rec = recordOf(loadConfig(project, env), root(), button);
    expect(rec.approved).toMatchObject({ status: "approved", references: [id] });
    expect((await run(["record", button])).text).toMatch(new RegExp(`Approved appearance: approved \\(${id} \\(capture\\), approved by r-[0-9a-f]{8}\\)`));
    // Stale: shown as such, and logged once.
    store("home", render(HOME.filter((s) => s.path !== "html/body/div/button")));
    await run(["references"]);
    await run(["references"]);
    expect(readVisualEvents(root()).events.filter((e) => e.kind === "reference_stale")).toMatchObject([{ detail: { ref: id } }]);
    expect(recordOf(loadConfig(project, env), root(), button).approved.status).toBe("stale");
  });
});

describe("compare: the latest capture against approved references (the evidence rule)", () => {
  it("V9 in small: a clean diff between two regressed captures never counts; both are found to differ from the reference", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id, "--regions", "all"])).text);
    confirm("S6", `Read-back:\n1. Approve ${id} as how home should look.`, later(1));
    const regress = { path: "html/body/div/button", ink: [255, 200, 0] as [number, number, number], color: "rgb(255, 200, 0)" };
    const c1 = store("home", render(HOME, regress));
    const c2 = store("home", render(HOME, regress));
    const diff = await run(["diff", "home", c1.id, c2.id]);
    expect(diff.text).toContain("Nothing changed: no region's structure and no pixel.");
    const cmp = await run(["compare", "home"]);
    expect(cmp.text).toContain(`The previous capture ${c1.id} is identical to this one (the same picture): that says nothing changed since it, not that the screen looks as intended. Not counted.`);
    expect(cmp.text).toMatch(/vr-[0-9a-f]{8} html\/body\/div\/button: differs: color rgb\(20, 20, 20\) approved, now rgb\(255, 200, 0\) \(structure, observed\); \d+ of 2340 pixels differ from the approved capture \(pixels, measured\)/);
    expect(cmp.text).toMatch(/Differs from what was approved in \d+ regions?/);
    expect(cmp.text).not.toMatch(/Looks as intended/);
  });

  it("says looks as intended only for the regions a reference covers, and no approved appearance for the rest", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id, "--regions", "html/body/div,html/body/div/button"])).text);
    confirm("S7", `Read-back:\n1. Approve ${id}.`, later(1));
    store("home", render(HOME));
    const cmp = await run(["compare", "home"]);
    expect(cmp.text).toMatch(/html\/body\/div\/button: as approved: every pixel as approved \(pixels, measured\)/);
    expect(cmp.text).toMatch(/No approved appearance on record for 8 of the 10 regions/);
    expect(cmp.text).toMatch(/Looks as intended, for the 2 regions an approved reference covers: each matches it \(measured and observed\)\. This says it matches what was approved, not that it is good/);
  });

  // Found by V9 on Sieve's app, 2026-11-26: regions reaching below the shot (the page's main column) were "as
  // approved" on their structure alone, though pixels inside them had changed, because their crop didn't fit the shot.
  it("compares the part of a region inside the shot, so a change inside a region that reaches past it is seen", async () => {
    const tall: Spec[] = [...HOME.filter((s) => s.path !== "html/body/div" && !s.path.startsWith("html/body/div/")), { path: "html/body/main", box: [100, 50, 300, 400] }, { path: "html/body/main/p", box: [122, 72, 160, 18], text: "Total due this month" }];
    const c0 = store("home", render(tall));
    const id = refId((await run(["reference", "add", c0.id, "--regions", "html/body/main"])).text);
    confirm("S12", `Read-back:\n1. Approve ${id}.`, later(1));
    store("home", render(tall, { path: "html/body/main/p", ink: [200, 0, 0], color: "rgb(200, 0, 0)" }));
    const cmp = (await run(["compare", "home"])).text;
    expect(cmp).toMatch(/html\/body\/main: differs: \d+ of 75000 pixels differ from the approved capture \(pixels, measured; the part inside the shot\)/);
    expect(cmp).not.toMatch(/Looks as intended/);
  });

  it("compares a capture other than the latest when named, and says when the latest is the reference's own capture", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id, "--regions", "html/body/div/button"])).text);
    confirm("S13", `Read-back:\n1. Approve ${id}.`, later(1));
    expect((await run(["compare", "home"])).text).toContain(`The capture compared is the reference's own (${c0.id}): it matches by being the same capture.`);
    const regress = { path: "html/body/div/button", ink: [255, 200, 0] as [number, number, number], color: "rgb(255, 200, 0)" };
    const c1 = store("home", render(HOME, regress));
    store("home", render(HOME));
    expect((await run(["compare", "home"])).text).toMatch(/Looks as intended/);
    const named = (await run(["compare", "home", c1.id])).text;
    expect(named).toContain(`the capture ${c1.id}`);
    expect(named).toMatch(/button: differs/);
    expect((await run(["compare", "home", "cap-ffffffff"])).text).toMatch(/no capture cap-ffffffff of home on record/);
  });

  it("offers no comparison against a reference whose capture isn't comparable (another colour scheme)", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id, "--regions", "html/body/h1"])).text);
    confirm("S8", `Read-back:\n1. Approve ${id}.`, later(1));
    store("home", render(HOME), { scheme: "dark" });
    const cmp = (await run(["compare", "home"])).text;
    expect(cmp).toMatch(/html\/body\/h1: not comparable: color_scheme light vs dark/);
    expect(cmp).toMatch(/Not shown to look as intended/);
  });

  it("shows an annotation with the region as it is now, never counted as matching (judged comparison isn't built)", async () => {
    const c0 = store("home", render(HOME));
    const id = refId((await run(["reference", "add", c0.id, "--regions", "html/body/div/button", "--note", "this should be green"])).text);
    expect((await run(["references"])).text).toMatch(new RegExp(`${id} annotation of home .*note "this should be green"`));
    confirm("S9", `Read-back:\n1. Approve ${id}.`, later(1));
    const cmp = (await run(["compare", "home"])).text;
    expect(cmp).toMatch(/button: not measured: the owner's words "this should be green" can only be compared by description \(judged\), which isn't built/);
    expect(cmp).toMatch(/Not shown to look as intended/);
  });
});

describe("a pasted picture: matched to its screen and region (look), and as a reference", () => {
  it("names the screen and the region a crop shows, at the capture's scale and at another", async () => {
    const home = render(HOME);
    store("home", home);
    store("other", render(OTHER));
    const card = cropImg(home.image, [100, 50, 240, 150]);
    for (const [f, label] of [[1, "same scale"], [1.5, "1.5x"], [0.8, "0.8x"]] as const) {
      const pic = join(project, `card-${f}.png`);
      writeFileSync(pic, encodePng(f === 1 ? card : scaleImg(card, f)));
      const { text, code } = await run(["look", pic]);
      expect(code, label).toBe(0);
      expect(text, label).toMatch(/Screen: home, as in cap-00000001/);
      expect(text, label).toMatch(/Region: vr-[0-9a-f]{8} div at html\/body\/div, box 110,60,220,130 in cap-00000001 \(the region that best fills the picture/);
      expect(text, label).toMatch(/No approved appearance on record for it/);
    }
    // A point in the picture: the innermost region there.
    const at = await run(["look", join(project, "card-1.png"), "--at", "60,115"]);
    expect(at.text).toMatch(/Region: vr-[0-9a-f]{8} button "Pay now" at html\/body\/div\/button/);
  });

  // Found by V5, 2026-11-26: Sieve's captures were dark (the machine's scheme) and a real browser's shots light, and
  // nothing at all was found without counting a match with light and dark swapped.
  it("finds a picture taken in the other colour scheme (light and dark swapped)", async () => {
    const home = render(HOME);
    store("home", home);
    store("other", render(OTHER));
    const card = cropImg(home.image, [100, 50, 240, 150]);
    for (let i = 0; i < card.data.length; i += 4) for (let c = 0; c < 3; c++) card.data[i + c] = 255 - card.data[i + c]!;
    writeFileSync(join(project, "inverted.png"), encodePng(card));
    expect((await run(["look", join(project, "inverted.png")])).text).toMatch(/Screen: home/);
  });

  it("says it isn't sure, with the candidates, when only what every screen shows is in the picture; and no match for an unrelated picture", async () => {
    const home = render(HOME);
    store("home", home);
    store("other", render(OTHER));
    const nav = join(project, "nav.png");
    writeFileSync(nav, encodePng(cropImg(home.image, [0, 0, 90, 60])));
    const unsure = await run(["look", nav]);
    expect(unsure.text).toMatch(/Not sure which screen: too little found to be sure: .*Candidates: (home|other) .*; (home|other) /);
    expect(unsure.text).not.toMatch(/Screen: /);
    const noise = canvas(200, 120);
    let s = 1;
    for (let i = 0; i < noise.data.length; i += 4) noise.data.set([(s = (s * 69069 + 1) >>> 0) & 255, (s >>> 8) & 255, (s >>> 16) & 255], i);
    writeFileSync(join(project, "noise.png"), encodePng(noise));
    expect((await run(["look", join(project, "noise.png")])).text).toMatch(/Not one of the declared screens as last captured/);
  });

  it("reads the owner's pasted picture from the transcript (an image part, or T3's saved path), never storing it", async () => {
    const home = render(HOME);
    store("home", home);
    store("other", render(OTHER));
    const before = images();
    const png = encodePng(cropImg(home.image, [100, 50, 240, 150]));
    const saved = join(project, "attached.png");
    writeFileSync(saved, png);
    const transcript = join(project, "t.jsonl");
    const lines = [
      { type: "user", timestamp: "2026-11-26T10:00:00.000Z", message: { role: "user", content: [{ type: "text", text: "look at this" }, { type: "image", source: { type: "base64", media_type: "image/png", data: png.toString("base64") } }] } },
      { type: "user", timestamp: "2026-11-26T10:00:05.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] }] } },
    ];
    writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n"));
    expect(pastedPictures(transcript).map((p) => p.bytes?.length)).toEqual([png.length]);
    const look = await run(["look", "--from", transcript]);
    expect(look.text).toMatch(new RegExp(`transcript:.*t.jsonl#1 \\(240x150, matched in \\d+ ms, kept nowhere by Sieve\\):\\n {2}Screen: home`));
    // T3 also names where it saved the picture.
    writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: `see [Attached image "image.png" is saved at: ${saved}]` } })}\n`);
    expect(pastedPictures(transcript)).toEqual([{ path: saved, at: "" }]);
    expect((await run(["look", "--from", transcript])).text).toMatch(/Screen: home/);
    expect(images()).toBe(before);
  });

  it("as a reference: kept in the store only once approved, and compared pixel by pixel at the same scale only", async () => {
    const home = render(HOME);
    const c0 = store("home", home);
    store("other", render(OTHER));
    const pic = join(project, "approved.png");
    writeFileSync(pic, encodePng(cropImg(home.image, [100, 50, 240, 150])));
    const before = images();
    const added = await run(["reference", "add", pic]);
    expect(added.code, added.text).toBe(0);
    const id = refId(added.text);
    expect(added.text).toMatch(/the picture stays where it is .* and is kept in Sieve's store only once approved/);
    expect(readReferences(root()).refs[0]).toMatchObject({ kind: "image", screen: "home", capture: c0.id, regions: [{ key: "html/body/div", in_picture: [10, 10, 220, 130] }], picture: { scale: 1 } });
    await run(["references"]);
    expect(images()).toBe(before);
    confirm("S10", `Read-back:\n1. Approve ${id}: the card as pasted.`, later(1));
    expect((await run(["references"])).text).toMatch(/approved by read-back item r-[0-9a-f]{8} .*picture kept in the store/);
    expect(images()).toBe(before + 1);
    store("home", render(HOME));
    expect((await run(["compare", "home"])).text).toMatch(/html\/body\/div: as approved: every pixel as in the approved picture \(pixels, measured\)[\s\S]*Looks as intended, for the 1 region/);
    store("home", render(HOME, { path: "html/body/div/button", ink: [255, 200, 0], color: "rgb(255, 200, 0)" }));
    expect((await run(["compare", "home"])).text).toMatch(/html\/body\/div: differs: \d+ of 28600 pixels differ from the approved picture/);
  });

  it("an unsure picture isn't made a reference without naming its screen", async () => {
    const home = render(HOME);
    store("home", home);
    store("other", render(OTHER));
    const nav = join(project, "nav.png");
    writeFileSync(nav, encodePng(cropImg(home.image, [0, 0, 90, 60])));
    const r = await run(["reference", "add", nav]);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/not sure which screen the picture shows .*name it with --screen/);
    expect(readReferences(root()).refs).toEqual([]);
  });

  // Found by V5 on Sieve's app, 2026-11-26: landmarks were whole element boxes (a 350 px table cell holding one short
  // word), mostly empty background, and correlated with almost anything: example.com "found" 12 of a screen's landmarks.
  it("cuts each landmark to the ink inside its box, so a mostly empty box doesn't match empty space elsewhere", () => {
    const wide: Spec[] = [...SHELL, { path: "html/body/table/td", box: [100, 100, 290, 30], text: "Total" }];
    const shot = render(wide);
    // The word drawn small at the left of a wide cell.
    fill(shot.image, [100, 100, 290, 30], [250, 250, 250]);
    glyphs(shot.image, [104, 106, 40, 16], "Total");
    const lms = landmarksOf(shot.regions, 1, shot.image, () => 1, grey(shot.image));
    const [x, y, w, h] = lms.find((l) => l.text === "Total")!.box;
    expect(x).toBeGreaterThanOrEqual(100);
    expect(x).toBeLessThanOrEqual(108);
    expect(y).toBeGreaterThanOrEqual(100);
    expect(w).toBeLessThan(60);
    expect(h).toBeLessThan(24);
    // A picture of an empty page with one horizontal line finds nothing.
    const blank = canvas(400, 300);
    fill(blank, [50, 150, 300, 2], [30, 30, 30]);
    store("home", shot);
    const { captures } = readCaptures(root());
    const cands = matchPicture(blank, latestTargets(root(), captures));
    expect(cands[0]?.score ?? 0).toBe(0);
  });

  // Found by V5, 2026-11-26: wrapped text (a path, a list of files) reflows at another window width and set the scale
  // wrong; only one line of text is a landmark.
  it("takes only single lines of text as landmarks, judged by the region's font size", () => {
    const img = canvas(400, 300);
    glyphs(img, [10, 10, 200, 16], "one line");
    for (let k = 0; k < 3; k++) glyphs(img, [10, 60 + k * 20, 200, 16], `wrapped ${k}`);
    const regions: Region[] = [
      { path: "html/p[1]", tag: "p", box: [10, 10, 200, 18], text: "one line", styles: { "font-size": "16px" } },
      { path: "html/p[2]", tag: "p", box: [10, 60, 200, 60], text: "wrapped text over three lines", styles: { "font-size": "16px" } },
    ];
    expect(landmarksOf(regions, 1, img, () => 1, grey(img)).map((l) => l.text)).toEqual(["one line"]);
  });

  it("matching is a function of the picture and the latest captures (no store writes)", () => {
    const home = render(HOME);
    store("home", home);
    const { captures } = readCaptures(root());
    const targets = latestTargets(root(), captures);
    const pic = cropImg(home.image, [100, 50, 240, 150]);
    const answer = decide(pic, matchPicture(pic, targets), (c) => readRegions(root(), c.id) ?? []);
    expect(answer.sure).toBe(true);
    expect(answer.best!.scale).toBe(1);
  });
});

const browser = findBrowser("");
describe.skipIf(!browser)("an HTML mockup: compared by structure only, never pixels (a hidden headless browser)", () => {
  it("finds the text and style that differ from the mockup, by structure, never by pixels", async () => {
    const regions = (title: string, color: string) => [
      { path: "html", tag: "html", box: [0, 0, 400, 300], styles: { display: "block" } },
      { path: "html/body", tag: "body", box: [0, 0, 400, 300], styles: { display: "block" } },
      { path: "html/body/h1", tag: "h1", box: [8, 8, 384, 37], role: "heading", name: title, text: title, styles: { color } },
    ];
    const shot = { image: canvas(400, 300), regions: regions("Orders", "rgb(0, 0, 0)") as Region[] };
    const c0 = store("home", shot);
    const mock = join(project, "mock.html");
    writeFileSync(mock, `<!doctype html><html><body style="margin:8px"><h1 style="color:rgb(200, 0, 0);margin:0">All orders</h1></body></html>`);
    const added = await run(["reference", "add", mock, "--screen", "home", "--regions", "html/body/h1"]);
    expect(added.code, added.text).toBe(0);
    const id = refId(added.text);
    confirm("S11", `Read-back:\n1. Approve ${id}, the mockup's heading.`, later(1));
    void c0;
    const cmp = (await run(["compare", "home"])).text;
    expect(cmp).toMatch(/html\/body\/h1: differs: .*text "All orders" approved, now "Orders" \(structure, observed; mockups are never compared by pixels\)/);
    expect(cmp).toMatch(/color rgb\(200, 0, 0\) approved, now rgb\(0, 0, 0\)/);
    expect(cmp).not.toMatch(/pixels differ/);
  }, 60000);
});
