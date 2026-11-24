/**
 * The lock file agrees with each workspace package's own package.json (found 2026-11-24: #491 moved the core's
 * `sieve-hook` bin to launch.js but left the lock naming dist/hook.js, so every `npm install` rewrote the lock and left
 * each checkout with a change nobody made).
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..", "..", "..");
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const lock = read("package-lock.json");
const workspaces: string[] = read("package.json").workspaces;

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
