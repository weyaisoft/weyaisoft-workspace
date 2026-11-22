// @vitest-environment jsdom
// The app's Extensions page (owner, 2026-11-22: optional parts outside the core, switched on or off per repo): every
// extension Sieve knows here, a switch for this repo (the repo's layer, checked first), and the hooks installed at once.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getExtensions, setExtensionEnabled } from "../src/server/extensions.js";
import { ExtensionsView } from "../src/ui/views/Extensions.js";

let project: string;
let ext: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-app-ext-"));
  ext = join(project, "ext-demo");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home"), USERPROFILE: join(project, "home"), PATH: process.env.PATH };
  mkdirSync(join(ext, "config"), { recursive: true });
  writeFileSync(join(ext, "extension.json"), JSON.stringify({ name: "demo", what: "A demo extension.", main: "index.mjs", parts: { SubagentStop: ["demo.sub"] } }));
  writeFileSync(join(ext, "index.mjs"), "export const parts = { 'demo.sub': {} };\n");
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { demo: { enabled: false, path: ext } } }));
});
afterEach(() => {
  cleanup();
  rmSync(project, { recursive: true, force: true });
});

describe("the Extensions API", () => {
  it("lists every extension with whether it is on here", () => {
    // The ones Sieve ships are listed too, all off in a new repo.
    const found = getExtensions(project, env).extensions;
    expect(found.find((e) => e.name === "demo")).toEqual(expect.objectContaining({ what: "A demo extension.", enabled: false, source: "path", problems: [] }));
    expect(found.filter((e) => e.source === "shipped").every((e) => !e.enabled && !e.problems.length)).toBe(true);
  });

  it("switches one on in the repo's layer and installs the hooks; refuses a name no extension has", () => {
    expect(setExtensionEnabled(project, env, "demo", true)).toMatchObject({ saved: true, problems: [] });
    expect(getExtensions(project, env).extensions[0]!.enabled).toBe(true);
    expect(JSON.parse(readFileSync(join(project, ".claude", "settings.json"), "utf8")).hooks.SubagentStop).toBeTruthy();
    const refused = setExtensionEnabled(project, env, "nosuch", true);
    expect(refused.saved).toBe(false);
    expect(refused.problems.join("\n")).toMatch(/nosuch/);
    expect(existsSync(join(project, ".sieve", "config", "settings.json"))).toBe(true);
  });
});

describe("the Extensions page", () => {
  it("shows each extension with a switch", () => {
    const onToggle = vi.fn();
    render(<ExtensionsView data={getExtensions(project, env)} onToggle={onToggle} />);
    expect(screen.getByText("A demo extension.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("demo off"));
    expect(onToggle).toHaveBeenCalledWith("demo", true);
  });
});
