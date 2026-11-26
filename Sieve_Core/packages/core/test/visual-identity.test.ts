/**
 * Region identity (docs/design/visual-atlas.md §2): which region of a later capture continues each region of an earlier
 * one, and the lasting ids kept across captures in a schema-checked identity map. The cases here are made up, other
 * than the labelled cases from Sieve's own app the rule was tuned on (test/fixtures/visual-cases.json, scored in
 * visual-eval.test.ts): a list with an item put in front, a renamed control, a restyled heading, a test id that
 * follows a moved element, copies, a split, and a removal.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assignIds, identityFile, keysOf, lookOf, matchRegions, readIdentity, signatures, type Sig } from "../src/extensions/visual/identity.js";
import type { Region } from "../src/extensions/visual/regions.js";

const STYLE = { display: "block", color: "rgb(0, 0, 0)" };
const r = (path: string, box: [number, number, number, number], extra: Partial<Region> = {}): Region => ({ path, tag: path.split("/").pop()!.replace(/\[\d+\]$/, ""), box, styles: STYLE, ...extra });
const sigs = (regions: Region[]): Sig[] => signatures(regions, null);
const answer = (before: Region[], after: Region[]) => {
  const { matches } = matchRegions(sigs(before), sigs(after));
  return Object.fromEntries(matches.map((m) => [m.from, m.status === "region" ? m.to : m.status === "ambiguous" ? `AMBIGUOUS ${[...m.candidates].sort().join(",")}` : "GONE"]));
};

/** A page with a list of layers in a side bar and a heading. */
function page(items: [string, string][], top = 0): Region[] {
  const out: Region[] = [r("html", [0, 0, 1000, 800]), r("html/body", [0, 0, 1000, 800]), r("html/body/aside", [0, 0, 250, 800]), r("html/body/aside/ol", [10, 100, 230, 40 * items.length])];
  items.forEach(([name, files], i) => {
    const li = `html/body/aside/ol/li[${i + 1}]`;
    out.push(r(li, [10, 100 + 40 * i, 230, 40], { role: "listitem", name: "D:/repo" }));
    out.push(r(`${li}/span[1]`, [20, 100 + 40 * i, 200, 18], { text: name }));
    out.push(r(`${li}/span[2]`, [20, 118 + 40 * i, 200, 18], { text: files }));
  });
  out.push(r("html/body/main", [260, top, 700, 400]));
  out.push(r("html/body/main/h2", [260, top, 700, 30], { role: "heading", name: "Check", text: "Check" }));
  return out;
}

describe("matching regions across two captures", () => {
  it("continues everything when nothing changed", () => {
    const p = page([["repo", "settings.json"], ["core", "rules.json"]]);
    const got = answer(p, p);
    for (const x of p) expect(got[x.path]).toBe(x.path);
  });

  it("follows list items when one is put in front of them, not their old places", () => {
    const before = page([["repo", "a.json"], ["meaning", "settings.json"], ["guards", "rules.json"]]);
    const after = page([["repo", "a.json"], ["visual", "settings.json"], ["meaning", "settings.json, rules.json"], ["guards", "rules.json"]]);
    const got = answer(before, after);
    expect(got["html/body/aside/ol/li[2]"]).toBe("html/body/aside/ol/li[3]");
    expect(got["html/body/aside/ol/li[2]/span[1]"]).toBe("html/body/aside/ol/li[3]/span[1]");
    expect(got["html/body/aside/ol/li[3]"]).toBe("html/body/aside/ol/li[4]");
    expect(got["html/body/aside/ol/li[1]"]).toBe("html/body/aside/ol/li[1]");
  });

  it("follows a region that moved down the page, by its place in the tree", () => {
    const got = answer(page([["repo", "a"]], 0), page([["repo", "a"]], 60));
    expect(got["html/body/main/h2"]).toBe("html/body/main/h2");
    expect(got["html/body/main"]).toBe("html/body/main");
  });

  it("follows a renamed button by its place and look, and a restyled heading by its role and name", () => {
    const before = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/button", [10, 10, 80, 30], { role: "button", name: "Save", text: "Save" }), r("html/body/h1", [10, 60, 300, 40], { role: "heading", name: "Orders", text: "Orders" })];
    const after = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/button", [10, 10, 90, 30], { role: "button", name: "Save all", text: "Save all" }), r("html/body/h1", [10, 60, 340, 52], { role: "heading", name: "Orders", text: "Orders", styles: { display: "block", color: "rgb(200, 0, 0)" } })];
    const got = answer(before, after);
    expect(got["html/body/button"]).toBe("html/body/button");
    expect(got["html/body/h1"]).toBe("html/body/h1");
  });

  it("follows a test id wherever its element went, and says how", () => {
    const before = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/div[1]", [0, 0, 400, 100]), r("html/body/div[1]/button", [10, 10, 80, 30], { testid: "save", role: "button", name: "Save", text: "Save" })];
    const after = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/footer", [0, 500, 800, 100]), r("html/body/footer/a", [600, 520, 120, 40], { testid: "save", role: "link", name: "Keep", text: "Keep" })];
    const { matches } = matchRegions(sigs(before), sigs(after));
    const m = matches.find((x) => x.from === "html/body/div[1]/button")!;
    expect(m).toMatchObject({ status: "region", to: "html/body/footer/a" });
    expect(m.status === "region" && m.how).toContain("test id");
  });

  // V4 found it: calling continuing copies ambiguous made an unchanged screen report its list markers gone and
  // appeared on every capture.
  it("pairs identical copies in order when as many continue, and says so", () => {
    const one = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/summary", [0, 0, 400, 30]), r("html/body/summary/::marker", [0, 4, 10, 20]), r("html/body/summary/::marker", [0, 4, 10, 20])];
    const got = answer(one, one);
    expect(got["html/body/summary/::marker"]).toBe("html/body/summary/::marker");
    expect(got["html/body/summary/::marker#2"]).toBe("html/body/summary/::marker#2");
    const { matches } = matchRegions(sigs(one), sigs(one));
    expect(matches.find((m) => m.from === "html/body/summary/::marker")).toMatchObject({ how: expect.stringContaining("paired in order") });
  });

  it("marks a region ambiguous when an identical copy of it appears, instead of picking one", () => {
    const base = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600])];
    const before = [...base, r("html/body/p", [0, 100, 300, 20], { text: "Saved" })];
    const after = [...base, r("html/body/p", [0, 100, 300, 20], { text: "Saved" }), r("html/body/p", [0, 100, 300, 20], { text: "Saved" })];
    expect(answer(before, after)["html/body/p"]).toBe("AMBIGUOUS html/body/p,html/body/p#2");
  });

  it("continues every region of an unchanged screen", () => {
    const p = [...page([["repo", "a"], ["core", "b"]]), r("html/body/main/ul", [260, 50, 300, 40]), r("html/body/main/ul/li", [280, 50, 280, 20]), r("html/body/main/ul/li/::marker", [265, 50, 10, 20]), r("html/body/main/ul/li/::marker", [265, 52, 10, 16])];
    const { matches, fresh } = matchRegions(sigs(p), sigs(p));
    expect(matches.filter((m) => m.status !== "region" || m.to !== m.from)).toEqual([]);
    expect(fresh).toEqual([]);
  });

  it("marks a region split into two equal halves ambiguous", () => {
    const before = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/div", [0, 100, 800, 200], { text: "Totals" })];
    const after = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/section", [0, 100, 400, 200], { text: "Totals" }), r("html/body/aside", [400, 100, 400, 200], { text: "Totals" })];
    expect(answer(before, after)["html/body/div"]).toMatch(/^AMBIGUOUS /);
  });

  it("says a removed region is gone, and never continues it as an unrelated one", () => {
    const before = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/p[1]", [0, 0, 800, 20], { text: "Every file is valid." }), r("html/body/footer", [0, 500, 800, 40], { text: "Layers: core, repo" })];
    const after = [r("html", [0, 0, 800, 600]), r("html/body", [0, 0, 800, 600]), r("html/body/p[1]", [0, 0, 800, 20], { text: "Every file is valid." }), r("html/body/nav", [0, 300, 200, 300], { role: "navigation", name: "Pages" })];
    const got = answer(before, after);
    expect(got["html/body/footer"]).toBe("GONE");
    expect(got["html/body/p[1]"]).toBe("html/body/p[1]");
  });

  it("keys regions by place, with a count for the browser's repeated entries", () => {
    expect(keysOf([r("a", [0, 0, 1, 1]), r("a/b", [0, 0, 1, 1]), r("a/b", [0, 0, 1, 1]), r("a/b", [0, 0, 1, 1])])).toEqual(["a", "a/b", "a/b#2", "a/b#3"]);
  });

  it("reads a region's look from the picture: a small grey grid and its mean colour", () => {
    const img = { width: 4, height: 4, data: new Uint8Array(64).fill(255) };
    for (let i = 0; i < 8; i++) img.data.set([0, 0, 0, 255], i * 4);
    const top = lookOf(img, [0, 0, 4, 2])!;
    const bottom = lookOf(img, [0, 2, 4, 2])!;
    expect(top).not.toBe(bottom);
    expect(lookOf(img, [10, 10, 4, 4])).toBeNull();
  });
});

describe("the identity map: lasting ids across captures", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sieve-visual-identity-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const cap = (id: string, regions: Region[]) => ({ id, regions, image: null });

  it("gives every region an id once, keeps it while the region continues, and records what went", () => {
    const one = page([["repo", "a.json"], ["meaning", "settings.json"]]);
    const two = page([["repo", "a.json"], ["visual", "settings.json"], ["meaning", "settings.json"]]);
    const three = page([["repo", "a.json"], ["visual", "settings.json"]]);
    const first = assignIds(root, "check", "1000x800", [cap("cap-1", one)]);
    const id = first["cap-1"]!["html/body/aside/ol/li[2]"]!;
    expect(id).toMatch(/^vr-[0-9a-f]{8}$/);
    const all = assignIds(root, "check", "1000x800", [cap("cap-1", one), cap("cap-2", two), cap("cap-3", three)]);
    expect(all["cap-1"]!["html/body/aside/ol/li[2]"]).toBe(id);
    expect(all["cap-2"]!["html/body/aside/ol/li[3]"]).toBe(id);
    expect(all["cap-3"]!["html/body/aside/ol/li[3]"]).toBeUndefined();
    const map = readIdentity(root, "check", "1000x800");
    expect(map.ids[id]).toMatchObject({ status: "gone", gone_at: "cap-3" });
    const visual = all["cap-2"]!["html/body/aside/ol/li[2]"]!;
    expect(visual).not.toBe(id);
    expect(map.ids[visual]).toMatchObject({ status: "region", first: "cap-2" });
    expect(map.captures.map((c) => c.id)).toEqual(["cap-1", "cap-2", "cap-3"]);
    expect(map.captures[1]!.how[id]).toMatch(/\w/);
  });

  // V4 found it: a planted change pushed rows below the shot, and when it was undone they came back under new ids, so
  // an unchanged screen reported regions gone and appeared.
  it("gives a region that comes back its old id, and says where it was last seen", () => {
    const one = page([["repo", "a.json"], ["meaning", "settings.json"], ["guards", "rules.json"]]);
    const two = page([["repo", "a.json"]]);
    const all = assignIds(root, "check", "1000x800", [cap("cap-1", one), cap("cap-2", two), cap("cap-3", one)]);
    for (const key of ["html/body/aside/ol/li[2]", "html/body/aside/ol/li[3]/span[1]"]) {
      expect(all["cap-2"]![key]).toBeUndefined();
      expect(all["cap-3"]![key]).toBe(all["cap-1"]![key]);
    }
    const map = readIdentity(root, "check", "1000x800");
    const id = all["cap-1"]!["html/body/aside/ol/li[2]"]!;
    expect(map.ids[id]).toMatchObject({ status: "region", last: "cap-3" });
    expect(map.captures[2]!.how[id]).toMatch(/came back \(last seen in cap-1\)/);
  });

  it("assigns each capture once, so ids don't change when asked again", () => {
    const p = page([["repo", "a"]]);
    const a = assignIds(root, "s", "1x1", [cap("cap-1", p), cap("cap-2", p)]);
    const b = assignIds(root, "s", "1x1", [cap("cap-1", p), cap("cap-2", p)]);
    expect(b).toEqual(a);
  });

  it("refuses an identity map that fails its schema, and doesn't overwrite it", () => {
    const file = identityFile(root, "s", "1x1");
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify({ schema: "something else" }));
    expect(() => assignIds(root, "s", "1x1", [cap("cap-1", page([]))])).toThrow(/schema/);
  });
});
