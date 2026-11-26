// A setting whose default is null takes text unless its settings file says otherwise (found 2026-11-26, c-43d24a43:
// `sieve check` reported this repo's own visual.reproduce, an object with serve and env as the code reads it, as
// "should be text or null"; visual.keep_images, a number, would be refused the same way). A settings file now names
// the kind of each null-default setting that isn't text, beside its "what", and the check holds a layer to it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig } from "../src/check.js";

let project: string;
let env: NodeJS.ProcessEnv;
const settings = (value: object) => {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { visual: { enabled: true } }, ...value }));
};
const problems = () => checkConfig(project, env).problems.join("\n");

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-kinds-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the kind of a setting whose default is null", () => {
  it("takes the kind its settings file names: an object for visual.reproduce, a number for visual.keep_images", () => {
    settings({ visual: { reproduce: { serve: ["node", "app.js", "--port", "{port}"], env: { A: "1" } }, keep_images: 5 } });
    expect(problems()).not.toMatch(/visual\.(reproduce|keep_images)/);
  });

  it("still refuses another kind, and null is always allowed", () => {
    settings({ visual: { reproduce: "node app.js", keep_images: "five" } });
    expect(problems()).toMatch(/settings\.visual\.reproduce \(repo\): should be an object or null, not a string/);
    expect(problems()).toMatch(/settings\.visual\.keep_images \(repo\): should be a number or null, not a string/);
    settings({ visual: { reproduce: null, keep_images: null } });
    expect(problems()).not.toMatch(/visual\.(reproduce|keep_images)/);
  });
});
