// Line origins through a step made outside any recorded call (atlas/lines.ts): a line moved word for word keeps the
// recorded change that wrote it (found 2026-11-24: a pulled commit that moved a function into a new file left none of
// a recorded change's lines in it, once the pull was no longer taken for the call's own work).
import { describe, expect, it } from "vitest";
import { expand, trackLines } from "../src/atlas/lines.js";
import type { AtlasMap } from "../src/atlas/schema.js";

const mapWith = (lines: AtlasMap["lines"]): AtlasMap => ({ schema: "", tree: "", commit: null, files: {}, ids: {}, lines, lines_since: "" });

// a.ts: line 1 import, 2-5 a function whose line 3 change e1 wrote (lines 2-5 here are "export function beta", e1's
// line, "return", "}").
const A = { "a.ts": [["", 1], ["", 1], ["e1", 1], ["", 1], ["", 1]] as [string, number][] };
const moveToNewFile = [
  "diff --git a/a.ts b/a.ts",
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -2,4 +1,0 @@",
  "-export function beta(s: string): string {",
  "-  const trimmed = s.trimEnd();",
  "-  return trimmed;",
  "-}",
  "diff --git a/shout.ts b/shout.ts",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/shout.ts",
  "@@ -0,0 +1,4 @@",
  "+export function shout(s: string): string {",
  "+  const trimmed = s.trimEnd();",
  "+  return trimmed + '!';",
  "+}",
  "",
].join("\n");

describe("line origins follow lines moved outside any recorded call", () => {
  it("into another file: the moved line keeps its change; lines changed on the way are no one's", () => {
    const map = mapWith(structuredClone(A));
    trackLines(map, moveToNewFile, "");
    expect(expand(map.lines["shout.ts"])).toEqual(["", "e1"]);
    expect(map.lines["a.ts"]).toBeUndefined();
  });

  it("within one file (a function moved down), with the indent changed", () => {
    const map = mapWith({ "a.ts": [["", 1], ["e1", 1], ["", 1], ["", 1]] });
    const patch = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -2,1 +1,0 @@", "-  total += row.amount;", "@@ -4,0 +4,1 @@", "+      total += row.amount;", ""].join("\n");
    trackLines(map, patch, "");
    expect(expand(map.lines["a.ts"])).toEqual(["", "", "", "e1"]);
  });

  it("a recorded change that moves code still owns every line it put there (as before)", () => {
    const map = mapWith(structuredClone(A));
    trackLines(map, moveToNewFile, "m2");
    expect(expand(map.lines["shout.ts"])).toEqual(["m2", "m2", "m2", "m2"]);
  });

  // Found 2026-11-24 on this repo's map: of a worktree's file pulled into the main checkout, 33 of 78 lines read "written
  // outside recorded sessions": every blank line, brace and comment marker, since a line with no word can't be matched by
  // its text. Such a line, come back from another checkout's work, takes the origin of the lines around it when they
  // agree (or the one there is, at the file's start or end); between lines of different origins it stays no one's.
  it("from another checkout: a line with no word takes the origin of the lines around it when they agree", () => {
    const map = mapWith({});
    const patch = [
      "diff --git a/b.ts b/b.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/b.ts",
      "@@ -0,0 +1,9 @@",
      "+/**",
      "+ * Sums rows.",
      "+ */",
      "+export function sum(rows: number[]): number {",
      "+  return rows.reduce((a, b) => a + b, 0);",
      "+}",
      "+",
      "+export const twice = (n: number) => n * 2;",
      "+}",
      "",
    ].join("\n");
    const there = new Map([
      ["* Sums rows.", ["w1"]],
      ["export function sum(rows: number[]): number {", ["w1"]],
      ["return rows.reduce((a, b) => a + b, 0);", ["w1"]],
      ["export const twice = (n: number) => n * 2;", ["w2"]],
    ]);
    trackLines(map, patch, "", (path) => (path === "b.ts" ? new Map([...there].map(([k, v]) => [k, [...v]])) : undefined));
    // "/**" at the start takes the one after it; " */" and "}" sit inside w1's lines; the blank line between w1's and
    // w2's stays no one's; the last "}" takes w2's, the one before it at the end
    expect(expand(map.lines["b.ts"])).toEqual(["w1", "w1", "w1", "w1", "w1", "w1", "", "w2", "w2"]);
  });

  it("a line with no word (a brace) or no recorded origin isn't carried, and one origin is carried once", () => {
    const map = mapWith({ "a.ts": [["e1", 2]] });
    const patch = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1,2 +1,3 @@", "-}", "-  x = 1;", "+}", "+  x = 1;", "+  x = 1;", ""].join("\n");
    trackLines(map, patch, "");
    expect(expand(map.lines["a.ts"])).toEqual(["", "e1"]);
  });
});
