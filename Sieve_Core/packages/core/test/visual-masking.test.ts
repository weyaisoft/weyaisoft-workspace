/**
 * V10, the masking test (docs/design/visual-atlas.md §§9, 16; c-38842f78): a test screen with planted FAKE sensitive
 * content (strings matching Sieve's secret pattern, fake emails, fake customer names), some in regions declared masked
 * and some not; captured, stored, cropped as a model would get it, and the record written. Nothing goes to a model.
 *
 * Fails if any masked content can be read anywhere: in the stored image (each masked box must be uniformly blank), in
 * any crop of it, in the structure's text, in the capture's record or anywhere else in the visual store. Reports how
 * much undeclared planted content got through, which decides whether masking by declaration is enough (§16).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { extensionCommand } from "../src/extensions.js";
import { redact } from "../src/parts/record.js";
import { findBrowser } from "../src/extensions/visual/browser.js";
import { cropRgba, regionPicture } from "../src/extensions/visual/crop.js";
import { decodePng, type Rgba } from "../src/extensions/visual/png.js";
import type { Region } from "../src/extensions/visual/regions.js";
import { imagePath, readCaptures, readRegions, visualDir, type Capture } from "../src/extensions/visual/store.js";

/** Planted content, all FAKE. `masked` ones sit in regions the screen declares masked; the others don't. */
const PLANTED = {
  masked: {
    secret: "sk-fakemaskedfakemasked0001",
    input_secret: "sk-fakeinputfakeinput0002",
    // Words of planted strings mustn't be words Sieve writes itself (found on the first run: "masked" in the email
    // matched the "<masked>" placeholder, a fault of the test, not of masking).
    email: "fake.quillon.brightwater@example.com",
    name: "Fakewell Maskington",
    after: "FAKEAFTERTEXT",
  },
  undeclared: {
    secret: "sk-fakeundeclaredfake0003",
    email: "fake.undeclared@example.com",
    name: "Fakella Openshaw",
  },
};

/** A small picture with bright colours, standing in for a customer's photo (masked). */
const AVATAR = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="#0c0"/><circle cx="30" cy="30" r="20" fill="#f0f"/></svg>')}`;

const PAGE = `<!doctype html><html><head><style>
  body { margin: 0; padding: 16px; background: #fff; font: 16px sans-serif; color: #222 }
  .secret-box { padding: 8px; border: 2px solid #c00; border-radius: 12px; background: #ffe; width: 420px }
  .email { text-shadow: 2px 2px #f0f; color: #06c }
  .note::after { content: "${PLANTED.masked.after}"; color: #e00; margin-left: 8px }
  .note { width: 300px }
  .avatar img { display: block }
</style></head><body>
  <h1>Customer orders</h1>
  <div class="secret-box">API key: ${PLANTED.masked.secret}</div>
  <p class="email">${PLANTED.masked.email}</p>
  <p>Customer: <span data-testid="customer-name">${PLANTED.masked.name}</span></p>
  <div class="avatar"><img alt="photo of ${PLANTED.masked.name}" src="${AVATAR}" width="60" height="60"></div>
  <div class="note">Note</div>
  <input class="token" value="${PLANTED.masked.input_secret}" style="width:320px">
  <p class="open-email">Contact: ${PLANTED.undeclared.email}</p>
  <p class="open-name">Customer: ${PLANTED.undeclared.name}</p>
  <p class="open-key">Key: ${PLANTED.undeclared.secret}</p>
</body></html>`;

const MASKS = [".secret-box", ".email", "[data-testid=customer-name]", ".avatar img", ".note", ".token"];

let project: string;
let server: Server;
let capture: Capture;
let regions: Region[];
let image: Rgba;
const root = () => join(project, ".sieve", "state");

/** Every file under a folder, with its bytes. */
function files(dir: string): { path: string; bytes: Buffer }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [{ path: p, bytes: readFileSync(p) }];
  });
}

/** The whole-pixel box inside a region's box, clipped to the picture. */
function inner(box: [number, number, number, number], img: { width: number; height: number }) {
  const x0 = Math.max(0, Math.ceil(box[0]));
  const y0 = Math.max(0, Math.ceil(box[1]));
  const x1 = Math.min(img.width, Math.floor(box[0] + box[2]));
  const y1 = Math.min(img.height, Math.floor(box[1] + box[3]));
  return { x0, y0, x1, y1 };
}

/** The distinct colours inside a box of a picture. */
function colours(img: Rgba, box: { x0: number; y0: number; x1: number; y1: number }): Set<string> {
  const seen = new Set<string>();
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) {
      const k = (y * img.width + x) * 4;
      seen.add(`${img.data[k]},${img.data[k + 1]},${img.data[k + 2]},${img.data[k + 3]}`);
    }
  }
  return seen;
}

/** The masked regions whose parent isn't masked: the boxes the page blanked. */
const maskedTops = () => regions.filter((r) => r.masked && !regions.some((p) => p.masked && p !== r && r.path.startsWith(`${p.path}/`)));

/** Text forms of a planted string a reader could find: the string, and its words of five letters or more. */
const forms = (s: string) => [s, ...s.split(/[^A-Za-z0-9]+/).filter((w) => w.length >= 5 && !/^(?:example|fake)$/i.test(w))];

const browser = findBrowser("");
describe.skipIf(!browser)("V10: masking keeps sensitive content out of what is stored and sent (all planted content is fake)", () => {
  beforeAll(async () => {
    project = mkdtempSync(join(tmpdir(), "sieve-visual-v10-"));
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    mkdirSync(root(), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: project, windowsHide: true });
    server = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(PAGE));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    writeFileSync(
      join(project, ".sieve", "config", "settings.json"),
      JSON.stringify({ extensions: { visual: { enabled: true } }, visual: { screens: [{ name: "customers", url, masks: MASKS.slice(1) }], masks: MASKS.slice(0, 1), viewports: [{ width: 800, height: 700 }] } }),
    );
    const env = { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH };
    const config = loadConfig(project, env);
    const cmd = await extensionCommand(config, "visual");
    const out: string[] = [];
    const code = await cmd!.run(["capture"], { project, root: root(), config, print: (l) => out.push(l) });
    if (code !== 0) throw new Error(out.join("\n"));
    capture = readCaptures(root()).captures[0]!;
    regions = readRegions(root(), capture.id)!;
    image = decodePng(readFileSync(imagePath(root(), capture.image!)));
  }, 60000);
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("plants strings Sieve's secret pattern matches", () => {
    const config = loadConfig(project, { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH });
    for (const s of [PLANTED.masked.secret, PLANTED.masked.input_secret, PLANTED.undeclared.secret]) expect(redact(config, `key ${s}`)).toBe("key <redacted>");
  });

  it("applies every declared mask, and leaves every masked box in the stored image uniformly blank", () => {
    expect(capture.masks).toEqual({ applied: MASKS.length, unmatched: [] });
    const tops = maskedTops();
    expect(tops.map((r) => r.tag).sort()).toEqual(["div", "div", "img", "input", "p", "span"].sort());
    for (const r of tops) {
      const box = inner(r.box, image);
      expect(box.x1 - box.x0, `${r.path} has no pixels`).toBeGreaterThan(0);
      const seen = colours(image, box);
      expect([...seen], `${r.path} (${r.box.join(",")}) isn't uniformly blank`).toEqual(["0,0,0,255"]);
    }
  });

  it("keeps no masked text in the structure, the record or any other file of the visual store", () => {
    const masked = Object.values(PLANTED.masked).flatMap(forms);
    const store = files(visualDir(root()));
    expect(store.length).toBeGreaterThan(0);
    for (const f of store) {
      const text = [f.bytes.toString("utf8"), f.bytes.toString("latin1")];
      for (const m of masked) for (const t of text) expect(t.includes(m), `${m} is in ${f.path}`).toBe(false);
    }
    for (const r of maskedTops()) {
      if (r.text !== undefined) expect(r.text).toBe("<masked>");
      if (r.name !== undefined) expect(r.name).toBe("<masked>");
    }
  });

  it("gives a model's crop of any region with every masked part blank, and carries no masked text in its bytes", () => {
    const tops = maskedTops();
    const masked = Object.values(PLANTED.masked).flatMap(forms);
    let crops = 0;
    for (const r of regions) {
      const pic = regionPicture(root(), capture, r);
      if (!pic) continue;
      crops++;
      const bytes = Buffer.from(pic.png as Uint8Array);
      for (const m of masked) expect(bytes.toString("latin1").includes(m)).toBe(false);
      const crop = decodePng(bytes);
      const at = { x: Math.max(0, Math.floor(r.box[0])), y: Math.max(0, Math.floor(r.box[1])) };
      for (const t of tops) {
        const b = inner(t.box, image);
        const local = { x0: Math.max(0, b.x0 - at.x), y0: Math.max(0, b.y0 - at.y), x1: Math.min(crop.width, b.x1 - at.x), y1: Math.min(crop.height, b.y1 - at.y) };
        if (local.x1 <= local.x0 || local.y1 <= local.y0) continue;
        expect([...colours(crop, local)], `${t.path} in the crop of ${r.path}`).toEqual(["0,0,0,255"]);
      }
    }
    expect(crops).toBeGreaterThan(tops.length);
    // A crop is the stored picture's own pixels, nothing added.
    const body = regions.find((r) => r.path === "html/body")!;
    const crop = cropRgba(image, body.box);
    expect(crop.width).toBe(Math.min(image.width, Math.ceil(body.box[0] + body.box[2])) - Math.max(0, Math.floor(body.box[0])));
  });

  it("sends nothing to a model", () => {
    expect(existsSync(join(root(), "models.jsonl"))).toBe(false);
  });

  it("reports how much undeclared planted content got through (masking by declaration misses it)", () => {
    const structure = JSON.stringify(regions);
    const record = files(visualDir(root())).map((f) => f.bytes.toString("utf8")).join("\n");
    const result = Object.entries(PLANTED.undeclared).map(([kind, value]) => {
      const cls = kind === "secret" ? "open-key" : kind === "email" ? "open-email" : "open-name";
      const r = regions.find((x) => x.cls === cls)!;
      const ink = colours(image, inner(r.box, image)).size > 1;
      return { kind, in_text: structure.includes(value) || record.includes(value), in_image: ink };
    });
    const through = result.filter((r) => r.in_text || r.in_image).length;
    console.log(`V10 undeclared planted content: ${through} of ${result.length} got through: ${result.map((r) => `${r.kind}: text ${r.in_text ? "readable" : "not readable"}, image ${r.in_image ? "drawn" : "blank"}`).join("; ")}`);
    // The secret is redacted in the structure's text by Sieve's secret pattern; nothing hides any of them in the picture.
    expect(result.find((r) => r.kind === "secret")!.in_text).toBe(false);
    expect(result.every((r) => r.in_image)).toBe(true);
  });
});
