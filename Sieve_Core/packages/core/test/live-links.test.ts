// liveLinks: the links whose change's work is in this checkout's code. Found 2026-11-24 (the meaning agent's report,
// measured again on main): one `sieve find` took 7.3-7.6 s, 6.4 s of it in liveLinks reading files, because it checked
// the same change again for every link it holds and read that change's files again each time. Now each change is
// checked once and each file read once per call, with the same answer.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addLinks } from "../src/atlas/map.js";
import type { Change } from "../src/parts/changes.js";
import { liveLinks } from "../src/parts/atlas.js";

function setup(): { root: string; here: string } {
  const base = mkdtempSync(join(tmpdir(), "sieve-livelinks-"));
  const root = join(base, "state");
  const here = join(base, "proj");
  mkdirSync(root, { recursive: true });
  mkdirSync(join(here, "src"), { recursive: true });
  writeFileSync(join(here, "src", "a.ts"), "export const kept = 1;\n");
  writeFileSync(join(here, "src", "b.ts"), "export const other = 2;\n");
  return { root, here };
}

const change = (id: string, line: string): Change =>
  ({
    at: "2026-11-24T10:00:00.000Z",
    id,
    tool: "Edit",
    ok: true,
    checkout: "C:/elsewhere/worktree",
    files: [{ path: "src/a.ts", status: "M" }, { path: "src/b.ts", status: "M" }],
    diff: `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+${line}\n`,
  }) as Change;

describe("liveLinks", () => {
  it("checks each change once and reads each file once, however many links hold it", () => {
    const { root, here } = setup();
    const ids = Array.from({ length: 50 }, (_, i) => `u${String(i).padStart(4, "0")}`);
    addLinks(root, [{ ids, item: "r-00000001", change: "landed", at: "2026-11-24T10:00:00.000Z" }, { ids, item: "r-00000002", change: "thrown", at: "2026-11-24T10:00:00.000Z" }], Infinity);
    const reads: string[] = [];
    const read = (file: string) => {
      reads.push(file);
      return file.endsWith("a.ts") ? "export const kept = 1;\n" : "export const other = 2;\n";
    };
    const live = liveLinks(root, here, [change("landed", "export const kept = 1;"), change("thrown", "export const gone = 3;")], read);
    // The landed change's links are kept on every unit, the thrown-away one's on none.
    expect(Object.keys(live)).toHaveLength(50);
    expect(Object.values(live).every((refs) => refs.map((r) => r.change).join() === "landed")).toBe(true);
    // Two files, each read once (not once per link and change: 200 reads).
    expect(reads).toHaveLength(2);
  });

  it("still reads the files themselves when no reader is given", () => {
    const { root, here } = setup();
    addLinks(root, [{ ids: ["u0001"], item: "r-00000001", change: "landed", at: "2026-11-24T10:00:00.000Z" }], Infinity);
    const live = liveLinks(root, here, [change("landed", "export const kept = 1;")]);
    expect(Object.keys(live)).toEqual(["u0001"]);
  });
});
