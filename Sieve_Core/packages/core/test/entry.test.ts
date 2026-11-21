// Found live in the Docker test runs (2026-11-21): on Linux `npx sieve install` exited without doing anything, because
// npm starts the command through a link (node_modules/.bin/sieve), so the path Node was started with is the link's,
// not the file's, and the "started directly" check never matched. Windows starts it through a .cmd file, so it never
// showed there. The check now compares the real paths.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startedDirectly } from "../src/entry.js";

let dir: string;
let real: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sieve-entry-"));
  mkdirSync(join(dir, "real"));
  real = join(dir, "real", "sieve.js");
  writeFileSync(real, "");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("whether a script was started directly", () => {
  it("is true when started by its own path", () => {
    expect(startedDirectly(pathToFileURL(real).href, real)).toBe(true);
  });

  it("is true when started through a link to it, as npm's .bin does", () => {
    // A directory link works on Windows without admin rights ("junction") and is an ordinary link elsewhere.
    symlinkSync(join(dir, "real"), join(dir, "bin"), "junction");
    expect(startedDirectly(pathToFileURL(real).href, join(dir, "bin", "sieve.js"))).toBe(true);
  });

  it("is false when another script was started, or none", () => {
    const other = join(dir, "real", "other.js");
    writeFileSync(other, "");
    expect(startedDirectly(pathToFileURL(real).href, other)).toBe(false);
    expect(startedDirectly(pathToFileURL(real).href, undefined)).toBe(false);
    expect(startedDirectly(pathToFileURL(real).href, join(dir, "missing.js"))).toBe(false);
  });
});
