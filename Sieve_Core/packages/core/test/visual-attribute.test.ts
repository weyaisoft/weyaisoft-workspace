/**
 * The controlled reproduction (docs/design/visual-atlas.md §12, V7): on request only, the screen served from a copy of
 * its declared data on a throwaway server, rebuilt as the earlier state, the later state, and for each co-changed origin
 * the earlier state with only it applied and the later state with only it reverted. Only that reaches "causally
 * demonstrated".
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { extensionCommand } from "../src/extensions.js";
import { applyOrigin, placeholders } from "../src/extensions/visual/attribute.js";
import { findBrowser } from "../src/extensions/visual/browser.js";
import { entriesOf, matchEntries, readAttributions, type Origin } from "../src/extensions/visual/origins.js";

const originsBetween = (file: string, a: unknown, b: unknown): Origin[] => {
  const ea = entriesOf(JSON.stringify(a), file);
  const eb = entriesOf(JSON.stringify(b), file);
  if ("problem" in ea || "problem" in eb) throw new Error("unparsed");
  return matchEntries(file, ea.entries, eb.entries).changes.map((ch) => ({ kind: "entry", file, key: ch.key, label: `${file} ${ch.key} (${ch.status})`, change: ch }));
};

describe("applying or reverting one origin, leaving the rest", () => {
  const A = { items: [{ id: "a", t: 1 }, { id: "b", t: 2 }, { id: "c", t: 3 }], n: 1, l: [{ w: 1 }, { w: 2 }] };
  const B = { items: [{ id: "a", t: 9 }, { id: "x", t: 7 }, { id: "c", t: 3 }], n: 2, l: [{ w: 1 }, { w: 2 }, { w: 3 }] };
  const os = originsBetween("f.json", A, B);
  const one = (key: string) => os.find((o) => o.key === key)!;
  const apply = (key: string) => JSON.parse(applyOrigin(JSON.stringify(A), "f.json", one(key), "apply")!.toString());
  const revert = (key: string) => JSON.parse(applyOrigin(JSON.stringify(B), "f.json", one(key), "revert")!.toString());

  it("applies a changed, appeared or gone entry to the earlier version alone", () => {
    expect(apply("items[id=a]")).toEqual({ ...A, items: [{ id: "a", t: 9 }, A.items[1], A.items[2]] });
    expect(apply("items[id=x]").items.map((i: { id: string }) => i.id)).toEqual(["a", "x", "b", "c"]);
    expect(apply("items[id=b]").items.map((i: { id: string }) => i.id)).toEqual(["a", "c"]);
    expect(apply("n")).toEqual({ ...A, n: 2 });
    expect(apply("l[2]").l).toEqual([{ w: 1 }, { w: 2 }, { w: 3 }]);
  });

  it("reverts each from the later version alone", () => {
    expect(revert("items[id=a]").items[0]).toEqual({ id: "a", t: 1 });
    expect(revert("items[id=x]").items.map((i: { id: string }) => i.id)).toEqual(["a", "c"]);
    expect(revert("items[id=b]").items.map((i: { id: string }) => i.id)).toEqual(["a", "b", "x", "c"]);
    expect(revert("n").n).toBe(1);
  });

  it("swaps a whole file for a whole-file origin, in either direction", () => {
    const o: Origin = { kind: "file", file: "notes.md", label: "notes.md (whole file, changed)" };
    expect(applyOrigin("old", "notes.md", o, "apply", Buffer.from("new"))!.toString()).toBe("new");
    expect(applyOrigin("new", "notes.md", o, "revert", Buffer.from("old"))!.toString()).toBe("old");
  });

  it("fills the serve command's placeholders", () => {
    expect(placeholders(["node", "s.cjs", "--port", "{port}", "{data}/x"], { port: 5, data: "D", project: "P" })).toEqual(["node", "s.cjs", "--port", "5", "D/x"]);
  });
});

const browser = findBrowser("");
describe.skipIf(!browser)("`sieve visual attribute` (a hidden headless browser and a throwaway server)", () => {
  let project: string;
  const root = () => join(project, ".sieve", "state");
  // The app: serves a list drawn from <data>/data/items.json (read on each request), the place given on its command line.
  const SERVER = `const http = require("node:http"); const fs = require("node:fs"); const path = require("node:path");
const [port, data] = process.argv.slice(2);
http.createServer((req, res) => {
  let items = [];
  try { items = JSON.parse(fs.readFileSync(path.join(data, "data", "items.json"), "utf8")).items; } catch {}
  res.writeHead(200, { "content-type": "text/html" });
  res.end('<!doctype html><html><body style="margin:0;font:16px sans-serif"><ul>' + items.map((i) => '<li data-sieve-entry="' + i.id + '">' + i.text + '</li>').join("") + '</ul></body></html>');
}).listen(Number(port), "127.0.0.1");`;
  let server: ReturnType<typeof import("node:child_process").spawn> | null = null;
  const run = async (args: string[]) => {
    const config = loadConfig(project, { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH });
    const cmd = await extensionCommand(config, "visual");
    const out: string[] = [];
    const code = await cmd!.run(args, { project, root: root(), config, print: (l) => out.push(l) });
    return { code, text: out.join("\n") };
  };
  beforeEach(async () => {
    project = mkdtempSync(join(tmpdir(), "sieve-visual-attr-"));
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    mkdirSync(join(project, "data"), { recursive: true });
    mkdirSync(root(), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: project, windowsHide: true });
    writeFileSync(join(project, ".gitignore"), ".sieve/state/\ndata/\n");
    writeFileSync(join(project, "server.cjs"), SERVER);
    const { spawn } = await import("node:child_process");
    const { createServer } = await import("node:net");
    const port = await new Promise<number>((r) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const p = (s.address() as { port: number }).port;
        s.close(() => r(p));
      });
    });
    server = spawn(process.execPath, ["server.cjs", String(port), project], { cwd: project, windowsHide: true, stdio: "ignore" });
    for (let i = 0; i < 100; i++) {
      const ok = await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    writeFileSync(
      join(project, ".sieve", "config", "settings.json"),
      JSON.stringify({
        extensions: { visual: { enabled: true } },
        visual: {
          screens: [{ name: "list", url: `http://127.0.0.1:${port}/`, color_scheme: "light", data: ["data"] }],
          viewports: [{ width: 400, height: 300 }],
          reproduce: { serve: ["node", "server.cjs", "{port}", "{data}"] },
        },
      }),
    );
  });
  afterEach(async () => {
    // Windows won't remove the working folder of a process still running: wait for the server to go first.
    if (server && server.exitCode === null) await new Promise((r) => (server!.once("exit", r), server!.kill()));
    rmSync(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("demonstrates the entry that caused a region's change, credits nothing to the concurrent irrelevant change, and the diff then says caused", async () => {
    writeFileSync(join(project, "data", "items.json"), JSON.stringify({ items: [{ id: "i-1", text: "alpha" }, { id: "i-2", text: "beta" }], other: { n: 1 } }));
    expect((await run(["capture"])).code).toBe(0);
    writeFileSync(join(project, "data", "items.json"), JSON.stringify({ items: [{ id: "i-1", text: "alpha, longer" }, { id: "i-2", text: "beta" }], other: { n: 2 } }));
    expect((await run(["capture"])).code).toBe(0);
    const a = await run(["attribute", "list"]);
    expect(a.code, a.text).toBe(0);
    expect(a.text).toMatch(/data\/items\.json items\[id=i-1\] \(changed\): causally demonstrated for \d+ region change/);
    expect(a.text).toMatch(/data\/items\.json other\.n \(changed\): caused none of the region changes/);
    const runs = readAttributions(root());
    expect(runs).toHaveLength(1);
    expect(runs[0]!.origins.find((o) => o.label.includes("other.n"))!.regions.every((r) => r.result !== "demonstrated")).toBe(true);
    const d = await run(["diff", "list"]);
    const li = d.text.split("\n").findIndex((l) => /li listitem "alpha, longer"/.test(l));
    expect(d.text.split("\n")[li + 1]).toMatch(/origin: causally demonstrated: data\/items\.json items\[id=i-1\] \(changed\).*att-[0-9a-f]{8}.*1 other co-changed origin not shown to cause it/);
  }, 180000);

  it("says what is needed when no reproduction is declared, and never runs one by default", async () => {
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { visual: { enabled: true } }, visual: { screens: [{ name: "list", url: "http://127.0.0.1:1/", data: ["data"] }] } }));
    const a = await run(["attribute", "list"]);
    expect(a.code).toBe(1);
    expect(a.text).toMatch(/visual\.reproduce/);
    expect(readAttributions(root())).toHaveLength(0);
  }, 30000);
});
