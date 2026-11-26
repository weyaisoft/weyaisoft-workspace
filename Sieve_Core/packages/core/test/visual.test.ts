/**
 * The visual extension's first part (docs/design/visual-atlas.md §§2, 5, 15, 16): regions from a page's structure,
 * the store (images by hash apart from records, schema-checked), and a real capture of a local page in a hidden
 * headless Chrome or Edge, with a declared mask, a (fake) secret in the page's text, and a declared data source.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { extensionCommand, extensionMetrics } from "../src/extensions.js";
import { findBrowser } from "../src/extensions/visual/browser.js";
import { checkCapture, codeContext, putCapture, putImage, readCaptures, readRegions, regionsOf } from "../src/extensions/visual/index.js";
import { STYLES, type Snapshot } from "../src/extensions/visual/regions.js";

/** A fake key the secret pattern matches (marked fake, so the no-secrets rule allows it here). */
const FAKE_KEY = "sk-fakefakefakefakefake123";

let project: string;
let env: NodeJS.ProcessEnv;
const root = () => join(project, ".sieve", "state");

function settings(visual: object): void {
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { visual: { enabled: true } }, visual }));
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-visual-test-"));
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  mkdirSync(root(), { recursive: true });
  env = { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

/** A snapshot as DOMSnapshot gives it: html > body > h1 "Title", button#go "Go", div[masked] "hidden words", p (hidden), p with the fake key. */
function snapshot(): Snapshot {
  const strings: string[] = [];
  const s = (v: string) => {
    const i = strings.indexOf(v);
    return i >= 0 ? i : strings.push(v) - 1;
  };
  const nodes = {
    parentIndex: [-1, 0, 1, 2, 1, 4, 1, 6, 1, 8, 1, 10],
    nodeType: [1, 1, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3],
    nodeName: ["HTML", "BODY", "H1", "#text", "BUTTON", "#text", "DIV", "#text", "P", "#text", "P", "#text"].map(s),
    nodeValue: ["", "", "", "Title", "", "Go", "", "hidden   words", "", "invisible", "", `token ${FAKE_KEY} here`].map((v) => (v ? s(v) : -1)),
    backendNodeId: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    attributes: [[], [], [], [], [s("id"), s("go"), s("data-testid"), s("go-button")], [], [s("class"), s("secret"), s("data-sieve-masked"), s("1")], [], [], [], [], []],
  };
  const style = (display: string, visibility = "visible") => STYLES.map((name) => s(name === "display" ? display : name === "visibility" ? visibility : name === "color" ? "rgb(0, 0, 0)" : "x"));
  const layout = {
    nodeIndex: [0, 1, 2, 4, 6, 8, 10, 3],
    bounds: [
      [0, 0, 1280, 800],
      [8, 8, 1264, 600],
      [8, 8, 300, 40],
      [8, 60, 80, 30],
      [8, 100, 200, 20],
      [8, 130, 200, 20],
      [8, 160, 400, 20],
      [10, 10, 50, 20],
    ],
    styles: [style("block"), style("block"), style("block"), style("inline-block"), style("block"), style("block", "hidden"), style("block"), style("inline")],
  };
  return { strings, documents: [{ nodes, layout }] };
}

describe("regions from the page's structure", () => {
  const AX = [{ backendDOMNodeId: 5, role: { value: "button" }, name: { value: "Go" } }, { backendDOMNodeId: 3, role: { value: "heading" }, name: { value: "Title" } }];
  const regions = () => regionsOf(snapshot(), AX, (t) => t.split(FAKE_KEY).join("<redacted>")).regions;

  // Found on Sieve's own app, 2026-11-26: the Rules screen had 17,111 boxes, nearly all below the shot.
  it("keeps only the regions the shot shows, and counts the rest", () => {
    const { regions: shown, outside } = regionsOf(snapshot(), AX, (t) => t, { width: 1280, height: 120 });
    expect(shown.map((x) => x.path)).toEqual(["html", "html/body", "html/body/h1", "html/body/button", "html/body/div"]);
    expect(outside).toBe(1);
  });

  it("lists every element with a box, by its place in the tree, with role, name, test id and own text", () => {
    const r = regions();
    expect(r.map((x) => x.path)).toEqual(["html", "html/body", "html/body/h1", "html/body/button", "html/body/div", "html/body/p[2]"]);
    expect(r.find((x) => x.tag === "button")).toMatchObject({ role: "button", name: "Go", testid: "go-button", elid: "go", text: "Go", box: [8, 60, 80, 30] });
    expect(r.find((x) => x.tag === "h1")).toMatchObject({ role: "heading", text: "Title" });
  });

  it("leaves out hidden elements and text nodes", () => {
    expect(regions().some((x) => x.text === "invisible")).toBe(false);
    expect(regions().every((x) => x.tag !== "#text")).toBe(true);
  });

  it("never keeps a masked region's text, and passes the rest through redaction", () => {
    const r = regions();
    expect(r.find((x) => x.tag === "div")).toMatchObject({ masked: true, text: "<masked>" });
    expect(JSON.stringify(r)).not.toContain("hidden");
    expect(r.find((x) => x.path === "html/body/p[2]")!.text).toBe("token <redacted> here");
  });
});

describe("the store", () => {
  const capture = (over: object = {}) => ({
    v: 1,
    id: "cap-00000001",
    at: "2026-11-26T00:00:00.000Z",
    screen: "home",
    url: "http://127.0.0.1/",
    image: "a".repeat(64),
    image_bytes: 10,
    regions: 0,
    regions_outside: 0,
    masks: { applied: 0, unmatched: [] },
    context: {
      checkout: project,
      commit: null,
      uncommitted: null,
      data: [{ source: "data.json", seen: "observed", fingerprint: "ab" }],
      state: { steps: "x", user: null },
      viewport: { width: 1, height: 1, scale: 1 },
      color_scheme: null,
      renderer: { browser: "Chrome/1", headless: true, platform: "win32", fonts: "f" },
      steadiers: { animations: "observed", transitions: "observed", clock: "not controlled", remote: "not controlled" },
    },
    ...over,
  });

  it("keeps the same image bytes once, by their hash", () => {
    const a = putImage(root(), Buffer.from("png bytes"));
    expect(putImage(root(), Buffer.from("png bytes"))).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  // Found on the first real capture, 2026-11-26: run from a worktree, `.sieve/state/buckets` was "not observed",
  // because Sieve's state is the main checkout's.
  it("reads a data source under .sieve/state from the state root, wherever the command runs", () => {
    const worktree = join(project, "wt");
    mkdirSync(worktree, { recursive: true });
    mkdirSync(join(root(), "buckets"), { recursive: true });
    writeFileSync(join(root(), "buckets", "decisions.json"), "{}");
    writeFileSync(join(worktree, "app.json"), "{}");
    const ctx = codeContext(worktree, root(), { name: "s", url: "u", data: [".sieve/state/buckets", "app.json", ".sieve/state/nothing"] });
    expect(ctx.data.map((d) => [d.source, d.seen])).toEqual([
      [".sieve/state/buckets", "observed"],
      ["app.json", "observed"],
      [".sieve/state/nothing", "declared, not observed"],
    ]);
  });

  it("refuses a record that fails its schema, and reports bad lines on reading without using them", () => {
    expect(checkCapture(capture())).toEqual([]);
    expect(checkCapture(capture({ image: "not-a-hash" }))).toContain("image is neither a SHA-256 nor null");
    expect(() => putCapture(root(), capture({ context: { ...capture().context, data: [{ source: "x", seen: "maybe" }] } }) as never, [])).toThrow(/seen is maybe/);
    putCapture(root(), capture() as never, []);
    writeFileSync(join(root(), "visual", "captures.jsonl"), `${readFileSync(join(root(), "visual", "captures.jsonl"), "utf8")}{"v":1}\nnot json\n`);
    const { captures, bad } = readCaptures(root());
    expect(captures.map((c) => c.id)).toEqual(["cap-00000001"]);
    expect(bad).toHaveLength(2);
  });
});

const browser = findBrowser("");
describe.skipIf(!browser)("a real capture (a hidden headless browser, no new package)", () => {
  let server: Server;
  let url: string;
  const PAGE = `<!doctype html><html><head><style>button{transition:all 5s}</style></head><body>
    <h1>Orders</h1><button data-testid="save">Save</button>
    <label>Password <input type="password" class="pw" value="fakepassword"></label>
    <p class="email">jane.doe@example.com</p>
    <p>token ${FAKE_KEY}</p>
  </body></html>`;

  beforeEach(async () => {
    server = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(PAGE));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    execFileSync("git", ["init", "-q"], { cwd: project, windowsHide: true });
    writeFileSync(join(project, "orders.json"), JSON.stringify([{ id: 1 }]));
  });
  afterEach(() => new Promise<void>((r) => server.close(() => r())));

  it("captures a declared screen with its regions, masks and context, through `sieve visual capture`", async () => {
    settings({ screens: [{ name: "orders", url, data: ["orders.json", "missing.json"], masks: [".email", ".nothing-here"] }], masks: [".pw"], viewports: [{ width: 800, height: 600 }] });
    const config = loadConfig(project, env);
    const cmd = await extensionCommand(config, "visual");
    const out: string[] = [];
    const code = await cmd!.run(["capture"], { project, root: root(), config, print: (l) => out.push(l) });
    expect(code, out.join("\n")).toBe(0);
    const { captures, bad } = readCaptures(root());
    expect(bad).toEqual([]);
    const c = captures[0]!;
    expect(readFileSync(join(root(), "visual", "images", c.image!.slice(0, 2), `${c.image}.png`)).subarray(1, 4).toString()).toBe("PNG");
    expect(c.masks).toEqual({ applied: 2, unmatched: [".nothing-here"] });
    expect(c.context.viewport).toEqual({ width: 800, height: 600, scale: 1 });
    expect(c.context.data).toEqual([
      { source: "orders.json", seen: "observed", fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/) },
      { source: "missing.json", seen: "declared, not observed", why: "not found or not readable" },
    ]);
    expect(c.context.renderer.browser).toMatch(/Chrome|Edg/);
    expect(c.context.steadiers.clock).toBe("not controlled");
    const regions = readRegions(root(), c.id)!;
    expect(regions.find((r) => r.testid === "save")).toMatchObject({ role: "button", name: "Save", text: "Save" });
    const text = JSON.stringify(regions);
    expect(text).not.toContain("jane.doe");
    expect(text).not.toContain("fakepassword");
    expect(text).not.toContain(FAKE_KEY);
    expect(regions.find((r) => r.tag === "p" && r.masked)?.text).toBe("<masked>");
    expect(out.join("\n")).toContain("masks that matched nothing: .nothing-here");
    expect(out.join("\n")).toContain("data not observed: missing.json");
    const metrics = (await extensionMetrics(config, root())).visual!;
    expect(metrics.metrics[0]).toMatchObject({ name: "captures", value: 1 });
  }, 60000);

  it("captures a screen marked as showing real data only when it is named", async () => {
    settings({ screens: [{ name: "orders", url }, { name: "customers", url, real_data: true }], viewports: [{ width: 400, height: 300 }] });
    const config = loadConfig(project, env);
    const cmd = await extensionCommand(config, "visual");
    const out: string[] = [];
    await cmd!.run(["capture"], { project, root: root(), config, print: (l) => out.push(l) });
    expect(readCaptures(root()).captures.map((c) => c.screen)).toEqual(["orders"]);
    expect(out.join("\n")).toContain("Not captured unless named (they show real data): customers");
    await cmd!.run(["capture", "customers"], { project, root: root(), config, print: (l) => out.push(l) });
    expect(readCaptures(root()).captures.map((c) => c.screen)).toEqual(["orders", "customers"]);
  }, 60000);

  it("reports a page that doesn't load, and stores nothing for it", async () => {
    settings({ screens: [{ name: "gone", url: "http://127.0.0.1:1/" }], viewports: [{ width: 400, height: 300 }] });
    const config = loadConfig(project, env);
    const cmd = await extensionCommand(config, "visual");
    const out: string[] = [];
    expect(await cmd!.run(["capture"], { project, root: root(), config, print: (l) => out.push(l) })).toBe(1);
    expect(out.join("\n")).toMatch(/gone 400x300: not captured: .*didn't load/);
    expect(existsSync(join(root(), "visual", "captures.jsonl"))).toBe(false);
  }, 60000);
});
