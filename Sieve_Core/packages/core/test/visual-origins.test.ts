/**
 * Origins beyond code (docs/design/visual-atlas.md §12): entry ids for structured data files (by an entry's own id
 * field, else its key path checked against its content), corrections and labelled cases; each capture's declared data
 * kept so two captures' sources can be diffed entry by entry; ties (traced, inferred) kept apart from attribution levels
 * (co-changed, dependency traced, causally demonstrated), always labelled; no co-changed origin is "unexplained"; a
 * source not observed in both captures can't be credited.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { extensionCommand } from "../src/extensions.js";
import { findBrowser } from "../src/extensions/visual/browser.js";
import { readEvents } from "../src/extensions/visual/events.js";
import {
  attributeRegion,
  codeOrigins,
  dataDiff,
  entriesOf,
  matchEntries,
  putData,
  readCorrections,
  addCorrection,
  readData,
  snapshotData,
  tiesOf,
  loadEntryCases,
  scoreEntryCases,
  type Origin,
} from "../src/extensions/visual/origins.js";
import type { Region } from "../src/extensions/visual/regions.js";

const keys = (text: string, file = "x.json") => {
  const r = entriesOf(text, file);
  if ("problem" in r) throw new Error(r.problem);
  return r.entries.map((e) => e.key);
};

describe("entry ids in structured data files", () => {
  it("gives an entry in a list of objects its own id field, else its key path; leaves of objects their key path", () => {
    expect(keys(JSON.stringify({ items: [{ id: "g-1", text: "a" }, { id: "g-2", text: "b" }] }))).toEqual(["items[id=g-1]", "items[id=g-2]"]);
    expect(keys(JSON.stringify({ screens: [{ name: "home", url: "/" }, { name: "rules", url: "/r" }] }))).toEqual(["screens[name=home]", "screens[name=rules]"]);
    expect(keys(JSON.stringify({ viewports: [{ width: 1 }, { width: 2 }] }))).toEqual(["viewports[0]", "viewports[1]"]);
    expect(keys(JSON.stringify({ visual: { clock: "", masks: ["a", "b"], deep: { x: 1 } }, "odd.key": 2 }))).toEqual(["visual.clock", "visual.masks", "visual.deep.x", '["odd.key"]']);
  });

  it("uses an id field most entries have as a string; an entry whose id another shares, or that has none, is named by its place", () => {
    // Found on Sieve's own state, 2026-11-26: one id filed twice in a bucket of 122 items took the id away from all of them.
    expect(keys(JSON.stringify({ l: [{ id: "a" }, { id: "a" }, { id: "b" }] }))).toEqual(["l[0]", "l[1]", "l[id=b]"]);
    expect(keys(JSON.stringify({ l: [{ id: "a" }, { id: "b" }, { x: 1 }] }))).toEqual(["l[id=a]", "l[id=b]", "l[2]"]);
    expect(keys(JSON.stringify({ l: [{ id: "a" }, { name: "b" }] }))).toEqual(["l[0]", "l[1]"]);
    expect(keys(JSON.stringify({ l: [{ id: 1 }, { id: 2 }] }))).toEqual(["l[0]", "l[1]"]);
  });

  it("reads JSON lines, each line an entry, and says when a file isn't structured data it can read", () => {
    expect(keys(`{"id":"r-1","x":1}\n{"id":"r-2","x":2}\n`, "h.jsonl")).toEqual(["[id=r-1]", "[id=r-2]"]);
    expect("problem" in entriesOf("not json", "a.json")).toBe(true);
    expect("problem" in entriesOf("a: 1", "a.yaml")).toBe(true);
  });

  it("follows entries: by id wherever they move, by key path for names, by content for list places", () => {
    const a = entriesOf(JSON.stringify({ items: [{ id: "g-1", t: "a" }, { id: "g-2", t: "b" }], clock: "", vp: [{ w: 1, h: 2 }, { w: 3, h: 4 }] }), "x.json");
    const b = entriesOf(JSON.stringify({ items: [{ id: "g-2", t: "b" }, { id: "g-1", t: "a!" }, { id: "g-3", t: "c" }], clock: "2026", vp: [{ w: 9, h: 9 }, { w: 1, h: 2 }, { w: 3, h: 4 }] }), "x.json");
    if ("problem" in a || "problem" in b) throw new Error("unparsed");
    const d = matchEntries("x.json", a.entries, b.entries);
    const by = (k: string) => d.changes.find((c) => c.key === k);
    expect(by("items[id=g-1]")).toMatchObject({ status: "changed", how: expect.stringMatching(/id field/) });
    expect(by("items[id=g-2]")).toBeUndefined(); // moved in the list, unchanged: the same entry
    expect(by("items[id=g-3]")).toMatchObject({ status: "appeared" });
    expect(by("clock")).toMatchObject({ status: "changed", how: expect.stringMatching(/key path/) });
    // An entry put in front: the others are followed by their content to their new places, not called changed.
    expect(d.changes.filter((c) => c.key.startsWith("vp"))).toEqual([expect.objectContaining({ key: "vp[0]", status: "appeared" })]);
    expect(d.moved.map((m) => `${m.from}>${m.to}`)).toEqual(["vp[0]>vp[1]", "vp[1]>vp[2]"]);
  });

  it("calls a list place whose content changed little the same entry, and one whose content is all new another", () => {
    const a = entriesOf(JSON.stringify({ l: [{ a: 1, b: 2, c: 3, d: 4 }] }), "x.json");
    const near = entriesOf(JSON.stringify({ l: [{ a: 1, b: 2, c: 3, d: 5 }] }), "x.json");
    const far = entriesOf(JSON.stringify({ l: [{ p: 7, q: 8 }] }), "x.json");
    if ("problem" in a || "problem" in near || "problem" in far) throw new Error("unparsed");
    expect(matchEntries("x.json", a.entries, near.entries).changes).toEqual([expect.objectContaining({ key: "l[0]", status: "changed", how: expect.stringMatching(/content checked/) })]);
    expect(matchEntries("x.json", a.entries, far.entries).changes.map((c) => c.status).sort()).toEqual(["appeared", "gone"]);
  });

  it("applies corrections before the rule: one entry is another, or two at one place are different", () => {
    const root = mkdtempSync(join(tmpdir(), "sieve-entry-corr-"));
    try {
      const a = entriesOf(JSON.stringify({ l: [{ a: 1, b: 2, c: 3, d: 4 }], m: [{ x: 1 }] }), "x.json");
      const b = entriesOf(JSON.stringify({ l: [{ a: 1, b: 2, c: 3, d: 5 }], m: [{ y: 2 }] }), "x.json");
      if ("problem" in a || "problem" in b) throw new Error("unparsed");
      addCorrection(root, { file: "x.json", from: "l[0]", to: null, why: "a new record at the same place", who: "test" });
      addCorrection(root, { file: "x.json", from: "m[0]", to: "m[0]", why: "the same record, reworded", who: "test" });
      const corr = readCorrections(root);
      expect(corr.bad).toEqual([]);
      const d = matchEntries("x.json", a.entries, b.entries, corr.corrections);
      expect(d.changes.filter((c) => c.key === "l[0]").map((c) => c.status).sort()).toEqual(["appeared", "gone"]);
      expect(d.changes.find((c) => c.key === "m[0]")).toMatchObject({ status: "changed", how: expect.stringMatching(/correction/) });
      expect(() => addCorrection(root, { file: "", from: "l[0]", to: null, why: "", who: "test" })).toThrow(/why|file/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("scores the rule on labelled cases (kept with the tests), every label met", () => {
    const cases = loadEntryCases();
    expect(cases.length).toBeGreaterThanOrEqual(5);
    const s = scoreEntryCases(cases);
    expect(s.wrong, JSON.stringify(s.misses)).toBe(0);
    expect(s.right).toBe(s.labels);
  });
});

describe("each capture's declared data, kept for entry-level diffs", () => {
  let project: string;
  let root: string;
  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), "sieve-origins-"));
    root = join(project, ".sieve", "state");
    mkdirSync(join(project, "data"), { recursive: true });
    mkdirSync(join(root, "buckets"), { recursive: true });
  });
  afterEach(() => rmSync(project, { recursive: true, force: true }));

  const screen = { name: "s", url: "http://x/", data: ["data", ".sieve/state/buckets", "missing.json"] };

  it("keeps each readable file's bytes once by hash, and says which sources weren't observed", () => {
    writeFileSync(join(project, "data", "a.json"), JSON.stringify({ items: [{ id: "i-1", status: "open" }] }));
    writeFileSync(join(project, "data", "notes.md"), "hello");
    writeFileSync(join(root, "buckets", "goals.json"), JSON.stringify({ items: [{ id: "g-1", text: "x" }] }));
    const snap = snapshotData(project, root, screen);
    putData(root, "cap-00000001", snap);
    putData(root, "cap-00000002", snapshotData(project, root, screen));
    const rec = readData(root, "cap-00000001");
    expect(rec?.sources.map((s) => [s.source, s.seen])).toEqual([
      ["data", "observed"],
      [".sieve/state/buckets", "observed"],
      ["missing.json", "declared, not observed"],
    ]);
    expect(rec?.sources[0]!.files.map((f) => f.path)).toEqual(["data/a.json", "data/notes.md"]);
  });

  it("diffs two captures' sources entry by entry; a non-JSON file is a whole-file origin; an unobserved source can't be credited", () => {
    writeFileSync(join(project, "data", "a.json"), JSON.stringify({ items: [{ id: "i-1", status: "open" }, { id: "i-2", status: "open" }] }));
    writeFileSync(join(project, "data", "notes.md"), "hello");
    writeFileSync(join(root, "buckets", "goals.json"), JSON.stringify({ items: [{ id: "g-1", text: "x" }] }));
    putData(root, "cap-a", snapshotData(project, root, screen));
    writeFileSync(join(project, "data", "a.json"), JSON.stringify({ items: [{ id: "i-1", status: "done" }, { id: "i-2", status: "open" }] }));
    writeFileSync(join(project, "data", "notes.md"), "hello again");
    writeFileSync(join(project, "missing.json"), "{}");
    putData(root, "cap-b", snapshotData(project, root, screen));
    const d = dataDiff(root, "cap-a", "cap-b");
    expect(d.origins.map((o) => o.label)).toEqual(["data/a.json items[id=i-1] (changed)", "data/notes.md (whole file, changed)"]);
    expect(d.unobserved).toEqual([{ source: "missing.json", why: "not observed in the earlier capture" }]);
    expect(dataDiff(root, "cap-a", "cap-none").unobserved[0]).toMatchObject({ why: expect.stringMatching(/no record/) });
  });
});

describe("code that changed between two captures", () => {
  it("counts only the changes made in the capture's own checkout (found on real use: a worktree's edits were listed for the main checkout's app)", () => {
    const project = mkdtempSync(join(tmpdir(), "sieve-code-origins-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: project, windowsHide: true });
      const root = join(project, ".sieve", "state");
      mkdirSync(join(root, "s1"), { recursive: true });
      const at = (s: number) => new Date(Date.UTC(2026, 10, 26, 3, 0, s)).toISOString();
      const change = (id: string, file: string, checkout?: string) => JSON.stringify({ at: at(5), id, tool: "Edit", ok: true, files: [{ path: file }], ...(checkout ? { checkout } : {}) });
      writeFileSync(join(root, "s1", "changes.jsonl"), [change("a", "src/main.tsx"), change("b", "src/other.tsx", "D:/elsewhere/wt-1/proj")].join("\n") + "\n");
      const cap = (id: string, s: number, checkout: string) => ({ id, at: at(s), context: { checkout, commit: null, uncommitted: null } }) as unknown as Parameters<typeof codeOrigins>[2];
      const here = project.replace(/\\/g, "/");
      expect(codeOrigins(project, root, cap("c1", 1, here), cap("c2", 9, here)).map((o) => o.file)).toEqual(["src/main.tsx"]);
      expect(codeOrigins(project, root, cap("c1", 1, "D:/elsewhere/wt-1/proj"), cap("c2", 9, "D:/elsewhere/wt-1/proj")).map((o) => o.file)).toEqual(["src/other.tsx"]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});

const R = (path: string, extra: Partial<Region> = {}): Region => ({ path, tag: path.split("/").pop()!.replace(/\[\d+\]$/, ""), box: [0, 0, 10, 10], styles: {}, ...extra });

describe("ties and attribution levels, kept apart and labelled", () => {
  const entry = (key: string, value: unknown, id?: string): Origin => ({ kind: "entry", file: "b/goals.json", key, label: `b/goals.json ${key} (changed)`, id, values: [value] });
  const code: Origin = { kind: "code", file: "src/ui/Item.tsx", label: "src/ui/Item.tsx (code)" };

  it("traces a region to the entry its element (or one holding it) is marked with, and infers ties from its text", () => {
    const regions = [R("html/body/ul/li", { entry: "g-1" }), R("html/body/ul/li/span", { text: "open" }), R("html/body/p", { text: "Ship the release notes" })];
    const origins = [entry("items[id=g-1]", { id: "g-1", status: "open" }, "g-1"), entry("items[id=g-2]", { id: "g-2", text: "Ship the release notes" }, "g-2")];
    expect(tiesOf(regions[1]!, regions, origins)).toEqual([{ origin: origins[0]!, tie: "traced", how: "marked by its element or one holding it (data-sieve-entry g-1)" }]);
    expect(tiesOf(regions[2]!, regions, origins)).toEqual([{ origin: origins[1]!, tie: "inferred", how: expect.stringMatching(/its text matches/) }]);
  });

  it("traces a region to code by its source location", () => {
    const regions = [R("html/body/div", { source: "src/ui/Item.tsx:4:7" }), R("html/body/div/b")];
    expect(tiesOf(regions[1]!, regions, [code])).toEqual([{ origin: code, tie: "traced", how: expect.stringMatching(/source location/) }]);
  });

  it("gives the highest level the evidence supports and never says caused without a reproduction", () => {
    const regions = [R("html/body/ul/li", { entry: "g-1" })];
    const origins = [entry("items[id=g-1]", { id: "g-1" }, "g-1"), entry("items[id=g-9]", { id: "g-9" }, "g-9")];
    const a = attributeRegion(regions[0]!, regions, origins, [], null);
    expect(a.level).toBe("dependency traced");
    expect(a.say).toMatch(/dependency traced: b\/goals\.json items\[id=g-1\]/);
    expect(a.say).toMatch(/co-changed with 1 other origin/);
    expect(a.say).toMatch(/cause not shown/);
    expect(a.say).not.toMatch(/caused/);
    const shown = attributeRegion(regions[0]!, regions, origins, [], { origin: "b/goals.json items[id=g-1] (changed)", run: "att-1" });
    expect(shown.level).toBe("causally demonstrated");
    expect(shown.say).toMatch(/causally demonstrated: b\/goals\.json items\[id=g-1\].*att-1/);
  });

  it("says when a reproduction on record didn't reproduce the change from the declared data (found on real use: health counts fed by undeclared state)", () => {
    const regions = [R("html/body/section/button")];
    const a = attributeRegion(regions[0]!, regions, [entry("items[id=g-1]", { id: "g-1" }, "g-1")], [], null, "att-1");
    expect(a.level).toBe("co-changed");
    expect(a.say).toMatch(/the reproduction att-1 didn't reproduce it from the declared data: its cause is something undeclared or held fixed/);
    expect(a.say).not.toMatch(/cause not shown \(/);
  });

  it("calls a change with no co-changed origin unexplained, and names sources not observed, which can't be credited", () => {
    const regions = [R("html/body/p")];
    expect(attributeRegion(regions[0]!, regions, [], [], null)).toMatchObject({ level: "unexplained" });
    const gap = attributeRegion(regions[0]!, regions, [], [{ source: "app-state", why: "not observed in the later capture" }], null);
    expect(gap.level).toBe("unexplained");
    expect(gap.say).toMatch(/app-state not observed in the later capture: can't be credited/);
    const co = attributeRegion(regions[0]!, regions, [code], [], null);
    expect(co.level).toBe("co-changed");
    expect(co.say).toMatch(/co-changed only.*cause not shown/);
  });
});

const browser = findBrowser("");
describe.skipIf(!browser)("`sieve visual diff` shows origins per region (a hidden headless browser)", () => {
  let project: string;
  let server: Server;
  let url: string;
  const root = () => join(project, ".sieve", "state");
  const page = () => {
    const data = JSON.parse(readFileSync(join(project, "data", "items.json"), "utf8")) as { items: { id: string; text: string }[] };
    return `<!doctype html><html><body style="margin:0;font:16px sans-serif"><ul>${data.items.map((i) => `<li data-sieve-entry="${i.id}">${i.text}</li>`).join("")}</ul></body></html>`;
  };
  const run = async (args: string[]) => {
    const config = loadConfig(project, { SIEVE_HOME: join(project, "no-user-layer"), PATH: process.env.PATH });
    const cmd = await extensionCommand(config, "visual");
    const out: string[] = [];
    const code = await cmd!.run(args, { project, root: root(), config, print: (l) => out.push(l) });
    return { code, text: out.join("\n") };
  };
  beforeEach(async () => {
    project = mkdtempSync(join(tmpdir(), "sieve-visual-origins-"));
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    mkdirSync(join(project, "data"), { recursive: true });
    mkdirSync(root(), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: project, windowsHide: true });
    writeFileSync(join(project, ".gitignore"), ".sieve/state/\ndata/\n");
    server = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(page()));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    writeFileSync(
      join(project, ".sieve", "config", "settings.json"),
      JSON.stringify({ extensions: { visual: { enabled: true } }, visual: { screens: [{ name: "list", url, color_scheme: "light", data: ["data"] }], viewports: [{ width: 400, height: 300 }] } }),
    );
  });
  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it("names the co-changed entries, the traced tie per region, and never a cause without a reproduction", async () => {
    writeFileSync(join(project, "data", "items.json"), JSON.stringify({ items: [{ id: "i-1", text: "alpha" }, { id: "i-2", text: "beta" }], other: { n: 1 } }));
    expect((await run(["capture"])).code).toBe(0);
    writeFileSync(join(project, "data", "items.json"), JSON.stringify({ items: [{ id: "i-1", text: "alpha, longer" }, { id: "i-2", text: "beta" }], other: { n: 2 } }));
    expect((await run(["capture"])).code).toBe(0);
    const { code, text } = await run(["diff", "list"]);
    expect(code, text).toBe(0);
    expect(text).toMatch(/Origins \(§12; co-changed is not cause.*\): co-changed between the captures: data\/items\.json items\[id=i-1\] \(changed\); data\/items\.json other\.n \(changed\)/);
    const li = text.split("\n").findIndex((l) => /li listitem "alpha, longer"/.test(l));
    expect(li, text).toBeGreaterThan(0);
    expect(text.split("\n")[li + 1]).toMatch(/origin: dependency traced: data\/items\.json items\[id=i-1\].*co-changed with 1 other origin.*cause not shown/);
    expect(text).not.toMatch(/causally demonstrated/);
    // The event log says the same, entry by entry.
    const changed = readEvents(root()).events.filter((e) => e.kind === "region_changed" && JSON.stringify(e.detail).includes("alpha, longer"));
    expect(changed.length).toBeGreaterThan(0);
    expect(changed[0]!.detail.origins).toEqual(
      expect.arrayContaining([
        { origin: { kind: "data", file: "data/items.json", key: "items[id=i-1]" }, level: "dependency traced" },
        { origin: { kind: "data", file: "data/items.json", key: "other.n" }, level: "co-changed" },
      ]),
    );
  }, 90000);

  it("says unexplained when nothing recorded changed between two captures whose regions differ", async () => {
    writeFileSync(join(project, "data", "items.json"), JSON.stringify({ items: [{ id: "i-1", text: "alpha" }] }));
    expect((await run(["capture"])).code).toBe(0);
    // The page changes but its declared data doesn't: the server reads a file nobody declared.
    writeFileSync(
      join(project, ".sieve", "config", "settings.json"),
      JSON.stringify({ extensions: { visual: { enabled: true } }, visual: { screens: [{ name: "list", url, color_scheme: "light", data: ["data/items.json"] }], viewports: [{ width: 400, height: 300 }] } }),
    );
    const realPage = page();
    server.removeAllListeners("request");
    server.on("request", (_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(realPage.replace("alpha", "omega")));
    expect((await run(["capture"])).code).toBe(0);
    const { text } = await run(["diff", "list"]);
    expect(text).toMatch(/data data declared in only the earlier capture/);
    expect(text).toMatch(/origin: unexplained.*data not observed.*can't be credited/);
  }, 90000);
});
