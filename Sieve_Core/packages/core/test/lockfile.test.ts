/**
 * The lock file agrees with each workspace package's own package.json (found 2026-11-24: #491 moved the core's
 * `sieve-hook` bin to launch.js but left the lock naming dist/hook.js, so every `npm install` rewrote the lock and left
 * each checkout with a change nobody made).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..", "..", "..");
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const lock = read("package-lock.json");
const workspaces: string[] = read("package.json").workspaces;

/**
 * A committed file a package names as a bin is checked out with LF on every PC (found 2026-11-24: npm install rewrites
 * a bin script's first line to LF, so with Windows' CRLF checkout launch.js came out mixed and showed as changed in
 * every checkout after each install).
 */
describe("bin scripts", () => {
  for (const ws of workspaces) {
    const bin = read(join(ws, "package.json")).bin;
    const files = typeof bin === "string" ? [bin] : Object.values((bin ?? {}) as Record<string, string>);
    for (const file of files.filter((f) => !f.startsWith("dist/"))) {
      it(`${ws}/${file} keeps LF line endings`, () => {
        const out = execFileSync("git", ["check-attr", "eol", "--", `${ws}/${file}`], { cwd: ROOT, encoding: "utf8", windowsHide: true });
        expect(out.trim()).toBe(`${ws}/${file}: eol: lf`);
      });
    }
  }
});

describe("package-lock.json", () => {
  for (const ws of workspaces) {
    it(`matches ${ws}/package.json`, () => {
      const own = read(join(ws, "package.json"));
      const locked = lock.packages[ws];
      expect(locked, `${ws} is missing from the lock`).toBeDefined();
      expect(locked.name).toBe(own.name);
      expect(locked.version).toBe(own.version);
      expect(locked.bin ?? null).toEqual(own.bin ?? null);
      expect(locked.dependencies ?? {}).toEqual(own.dependencies ?? {});
      expect(locked.devDependencies ?? {}).toEqual(own.devDependencies ?? {});
      expect(locked.engines ?? null).toEqual(own.engines ?? null);
    });
  }
});
