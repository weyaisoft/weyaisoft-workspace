// SemAtlas's units (docs/design/core-config.md, "SemAtlas as an extension"): the pieces of code that get lasting ids.
// TypeScript and JavaScript are read by the TypeScript compiler; Python by a small parser of its own; any other file
// has no units and gets a file-level id only. A unit's body is its lines after the one that names it, trimmed, so a
// rename leaves the body as it was (the reference's identity contract, sa_identity.py, does the same with Python's def
// line; reference-2026-11-20, experiment/sematlas44/sa_identity.py).
import { describe, expect, it } from "vitest";
import { languageOf, unitsOf } from "../src/atlas/units.js";

const TS = [
  'import { x } from "y";',
  "",
  "/** Doubles. */",
  "export function alpha(n: number): number {",
  "  const inner = () => n;",
  "  return inner() * 2;",
  "}",
  "",
  "export class Box {",
  "  private items: string[] = [];",
  "",
  "  add(item: string): void {",
  "    this.items.push(item);",
  "  }",
  "",
  "  get size(): number {",
  "    return this.items.length;",
  "  }",
  "",
  "  set size(n: number) {",
  "    this.items.length = n;",
  "  }",
  "}",
  "",
  "export const gamma = (s: string) => {",
  "  return s.trim();",
  "};",
  "",
  "export const TABLE = {",
  "  a: 1,",
  "};",
  "",
  "export const one = 1;",
  "",
  "interface Shape {",
  "  area(): number;",
  "}",
  "",
  "function over(a: string): string;",
  "function over(a: number): number;",
  "function over(a: unknown): unknown {",
  "  return a;",
  "}",
  "",
].join("\n");

describe("units of a TypeScript or JavaScript file", () => {
  it("finds functions, classes and their members, function constants, multi-line constants and interfaces", () => {
    const parsed = unitsOf("src/a.ts", TS);
    expect(parsed.language).toBe("typescript");
    expect(parsed.broken).toBe(false);
    const names = parsed.units.map((u) => `${u.kind} ${u.name} ${u.span[0]}-${u.span[1]}`);
    expect(names).toEqual([
      "function alpha 4-7",
      "class Box 9-23",
      "method Box.add 12-14",
      "getter Box.get size 16-18",
      "setter Box.set size 20-22",
      "function gamma 25-27",
      "variable TABLE 29-31",
      "interface Shape 35-37",
      "function over 41-43",
    ]);
  });

  it("keeps a function nested inside another as part of its parent, not a unit of its own", () => {
    const parsed = unitsOf("src/a.ts", TS);
    expect(parsed.units.some((u) => u.name.includes("inner"))).toBe(false);
    expect(parsed.units.find((u) => u.name === "alpha")?.body).toEqual(["const inner = () => n;", "return inner() * 2;"]);
  });

  it("leaves the naming line and lines of brackets alone out of the body, so a rename keeps the body", () => {
    const renamed = unitsOf("src/a.ts", TS.replace("function alpha", "function first"));
    const before = unitsOf("src/a.ts", TS).units.find((u) => u.name === "alpha");
    expect(renamed.units.find((u) => u.name === "first")?.body).toEqual(before?.body);
  });

  it("gives each method its class as parent, and its short name", () => {
    const add = unitsOf("src/a.ts", TS).units.find((u) => u.name === "Box.add");
    expect(add).toMatchObject({ short: "add", parent: "Box" });
  });

  it("marks a file that doesn't parse (mid-edit) as broken", () => {
    expect(unitsOf("src/a.ts", "export function f( {\n  return 1;\n").broken).toBe(true);
  });

  it("reads .js, .jsx, .tsx, .mjs and .cjs files too", () => {
    for (const path of ["a.js", "a.jsx", "a.tsx", "a.mjs", "a.cjs", "a.mts"]) {
      expect(unitsOf(path, "function f() {\n  return 1;\n}\n").units.map((u) => u.name)).toEqual(["f"]);
    }
  });
});

const PY = [
  "import os",
  "",
  "@decorated",
  "def handler(x):",
  '    """Handles x."""',
  "    def helper(y):",
  "        return y",
  "    return helper(x)",
  "",
  "",
  "class Store:",
  "    limit = 3",
  "",
  "    def get(self, key,",
  "            default=None):",
  "        text = '''",
  "def not_a_unit():",
  "'''",
  "        return default",
  "",
  "    async def put(self, key):",
  "        pass",
  "",
  "def handler(x):",
  "    return x * 2",
  "",
].join("\n");

describe("units of a Python file (a small parser of Sieve's own)", () => {
  it("finds module functions, classes and their methods; a def inside a function or a string is not a unit", () => {
    const parsed = unitsOf("m.py", PY);
    expect(parsed.language).toBe("python");
    expect(parsed.units.map((u) => `${u.kind} ${u.name} ${u.span[0]}-${u.span[1]}`)).toEqual([
      "function handler 4-8",
      "class Store 11-22",
      "method Store.get 14-19",
      "method Store.put 21-22",
      "function handler 24-25",
    ]);
  });

  it("tells same-named units in one file apart by their place among them", () => {
    const handlers = unitsOf("m.py", PY).units.filter((u) => u.name === "handler");
    expect(handlers.map((u) => u.nth)).toEqual([
      { i: 1, n: 2, siblings: [["return x * 2"]] },
      { i: 2, n: 2, siblings: [['"""Handles x."""', "def helper(y):", "return y", "return helper(x)"]] },
    ]);
  });
});

describe("other languages", () => {
  it("have no units: Sieve says so and gives the file an id of its own", () => {
    expect(languageOf("main.go")).toBeNull();
    expect(unitsOf("main.go", "package main\nfunc main() {\n}\n")).toEqual({ language: null, units: [], broken: false });
    expect(unitsOf("README.md", "# x\n").language).toBeNull();
  });
});
