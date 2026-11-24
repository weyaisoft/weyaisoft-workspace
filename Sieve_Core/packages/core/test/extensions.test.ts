// The extension slot (owner, 2026-11-22: optional checking goes into extensions, not the core, each switched on or off
// per repo; docs/design/core-config.md, "Extensions"). An extension is a folder with extension.json, its code, and its
// own settings and rules, which load as a layer between the core's and the user's only while it is switched on.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig, explainConfig } from "../src/check.js";
import { layers, loadConfig } from "../src/config.js";
import { askExtensions, codeFile, eventParts, extensionCommand, extensionMetrics, findExtensions, writeExtensionSwitch } from "../src/extensions.js";
import { handle } from "../src/hook.js";
import { installHooks, plannedHooks } from "../src/install.js";
import { layersOf } from "../src/examples.js";

let project: string;
let ext: string;
let env: NodeJS.ProcessEnv;

function repoFile(name: string, value: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", name), JSON.stringify(value));
}

/** A small extension in a folder of its own: a note before each owner message, a stop for one command, a SubagentStop part. */
function demo(manifest: Record<string, unknown> = {}, code?: string): void {
  mkdirSync(join(ext, "config", "instructions"), { recursive: true });
  writeFileSync(
    join(ext, "extension.json"),
    JSON.stringify({
      name: "demo",
      what: "A demo extension for the tests.",
      main: "index.mjs",
      parts: { UserPromptSubmit: ["demo.note"], PreToolUse: ["demo.guard"], SubagentStop: ["demo.sub"] },
      ...manifest,
    }),
  );
  writeFileSync(
    join(ext, "index.mjs"),
    code ??
      [
        "export const parts = {",
        "  'demo.note': { onPrompt: (c) => `demo says ${c.settings.demo.word}: ${c.instructions('demo-note').trim()}` },",
        "  'demo.guard': { onTool: (c, folder, input) => new RegExp(c.rules.patterns['demo.danger'].regex).test(String(input.tool_input?.command ?? '')) ? 'stopped by demo' : null },",
        "  'demo.sub': {},",
        "};",
      ].join("\n"),
  );
  writeFileSync(join(ext, "config", "settings.json"), JSON.stringify({ demo: { word: "hello" } }));
  writeFileSync(
    join(ext, "config", "rules.json"),
    JSON.stringify({
      rules: [{ id: "demo_rule", what: "Nothing dangerous.", source: "demo", moments: ["before_tool"], needs_user_rule: false }],
      patterns: { "demo.danger": { what: "a dangerous command", regex: "\\bdanger\\b", flags: "", must_match: ["run danger now"], must_not_match: ["safe"] } },
    }),
  );
  writeFileSync(join(ext, "config", "instructions", "demo-note.md"), "be careful\n");
}

const on = (extra: Record<string, unknown> = {}) => repoFile("settings.json", { extensions: { demo: { enabled: true, path: ext, ...extra } } });

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-ext-"));
  ext = join(project, "ext-demo");
  env = { SIEVE_HOME: join(project, "home"), HOME: join(project, "home"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the extension slot", () => {
  it("leaves an extension out entirely while it is off: no layer, no settings, no rules, no parts", async () => {
    demo();
    repoFile("settings.json", { extensions: { demo: { enabled: false, path: ext } } });
    // Every moment's event has a core part since 2026-11-24 (S139): this repo takes SubagentStop's away, so the event is
    // the extension's alone.
    repoFile("hooks.json", { parts: { SubagentStop: [] } });
    const config = loadConfig(project, env);
    expect(layers(project, env).map((l) => l.name)).toEqual(["core", "user", "repo"]);
    expect((config.settings as Record<string, unknown>).demo).toBeUndefined();
    expect(config.rules.rules.some((r) => r.id === "demo_rule")).toBe(false);
    expect(eventParts(config, "UserPromptSubmit")).not.toContain("demo.note");
    expect(Object.keys(plannedHooks(config))).not.toContain("SubagentStop");
    const out = await handle({ hook_event_name: "PreToolUse", session_id: "S", cwd: project, tool_name: "Bash", tool_input: { command: "run danger now" } }, env);
    expect(JSON.stringify(out)).not.toContain("stopped by demo");
    expect(checkConfig(project, env).problems).toEqual([]);
  });

  it("loads a switched-on extension's settings, rules and instructions as a layer between the core's and the user's", () => {
    demo();
    on();
    const config = loadConfig(project, env);
    expect(layers(project, env).map((l) => l.name)).toEqual(["core", "extension:demo", "user", "repo"]);
    expect((config.settings as unknown as { demo: { word: string } }).demo.word).toBe("hello");
    expect(config.origin["settings.demo.word"]).toBe("extension:demo");
    expect(config.rules.rules.find((r) => r.id === "demo_rule")).toBeTruthy();
    expect(config.rules.rules.find((r) => r.id === "no_secrets")).toBeTruthy(); // the core's rules stay
    expect(config.instructions("demo-note").trim()).toBe("be careful");
    expect(layersOf(config, "rules.patterns.demo.danger")).toEqual(["extension:demo"]);
    expect(explainConfig(config, "settings.demo").map((l) => l.layer)).toEqual(["extension:demo"]);
    // The user's and the repo's layers still come after it, so they can change its settings.
    repoFile("settings.json", { extensions: { demo: { enabled: true, path: ext } }, demo: { word: "hi" } });
    expect((loadConfig(project, env).settings as unknown as { demo: { word: string } }).demo.word).toBe("hi");
  });

  it("runs its parts after the core's, but before the change memory, which stays last before a tool", async () => {
    demo();
    on();
    const config = loadConfig(project, env);
    const before = eventParts(config, "PreToolUse");
    expect(before.indexOf("demo.guard")).toBeGreaterThan(before.indexOf("rulecheck"));
    expect(before.at(-1)).toBe("changes");
    expect(eventParts(config, "UserPromptSubmit").at(-1)).toBe("demo.note");
    const said = await handle({ hook_event_name: "UserPromptSubmit", session_id: "S", cwd: project, prompt: "how are things", transcript_path: join(project, "none.jsonl") }, env);
    expect(JSON.stringify(said)).toContain("demo says hello: be careful");
    const stopped = await handle({ hook_event_name: "PreToolUse", session_id: "S", cwd: project, tool_name: "Bash", tool_input: { command: "run danger now" } }, env);
    expect(stopped).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "stopped by demo" } });
    const allowed = await handle({ hook_event_name: "PreToolUse", session_id: "S", cwd: project, tool_name: "Bash", tool_input: { command: "safe" } }, env);
    expect(JSON.stringify(allowed)).not.toContain("deny");
  });

  it("installs hooks for events only the extension uses, and takes them out again when it is switched off", () => {
    demo();
    on();
    repoFile("hooks.json", { parts: { SubagentStop: [] } }); // the event is the extension's alone (see above)
    expect(Object.keys(plannedHooks(loadConfig(project, env)))).toContain("SubagentStop");
    installHooks(project, loadConfig(project, env));
    const settings = () => JSON.parse(readFileSync(join(project, ".claude", "settings.json"), "utf8"));
    expect(settings().hooks.SubagentStop).toBeTruthy();
    repoFile("settings.json", { extensions: { demo: { enabled: false, path: ext } } });
    installHooks(project, loadConfig(project, env));
    expect(settings().hooks.SubagentStop).toBeUndefined();
  });

  it("reports a part its code doesn't have as a failed part, without stopping the call", async () => {
    demo({}, "export const parts = { 'demo.note': {}, 'demo.sub': {} };");
    on();
    const out = await handle({ hook_event_name: "PreToolUse", session_id: "S", cwd: project, tool_name: "Bash", tool_input: { command: "run danger now" } }, env);
    expect(String(out.systemMessage)).toMatch(/demo\.guard.*doesn't have/);
    expect(JSON.stringify(out)).not.toContain("deny");
  });

  it("is checked: a name no extension has, a missing folder, and a broken manifest are problems", () => {
    repoFile("settings.json", { extensions: { nosuch: { enabled: true } } });
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/nosuch.*no extension of that name/);
    repoFile("settings.json", { extensions: { demo: { enabled: true, path: join(project, "missing") } } });
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/demo.*no extension\.json/);
    demo({ name: "other" });
    on();
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/names itself "other"/);
    demo({ parts: { PreToolUse: ["guard"] } });
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/part "guard".*must start with "demo\."/);
    demo({ parts: { NoSuchEvent: ["demo.x"] } });
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/NoSuchEvent.*isn't an event/);
    demo({ main: "gone.mjs" });
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/gone\.mjs.*not found/);
    demo();
    on({ colour: "red" });
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/settings\.extensions\.demo\.colour.*not a setting/);
  });

  it("knows an extension's own settings in the user's and repo's layers, on or off, and checks their types", () => {
    demo();
    repoFile("settings.json", { extensions: { demo: { enabled: false, path: ext } }, demo: { word: "hi" } });
    expect(checkConfig(project, env).problems).toEqual([]);
    repoFile("settings.json", { extensions: { demo: { enabled: true, path: ext } }, demo: { word: 3, other: 1 } });
    const problems = checkConfig(project, env).problems.join("\n");
    expect(problems).toMatch(/settings\.demo\.word.*should be a string/);
    expect(problems).toMatch(/settings\.demo\.other.*not a setting/);
  });

  it("refuses an extension that changes the core's settings, or ships files other than settings, rules and instructions", () => {
    demo();
    writeFileSync(join(ext, "config", "settings.json"), JSON.stringify({ readback: { enabled: false }, demo: { word: "x" } }));
    on();
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/demo.*settings\.readback.*core's/);
    writeFileSync(join(ext, "config", "settings.json"), JSON.stringify({ demo: { word: "x" } }));
    writeFileSync(join(ext, "config", "hooks.json"), JSON.stringify({ parts: {} }));
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/demo.*hooks\.json.*extension\.json/);
  });

  // The tests run against the source with no build first (vitest.config.ts), so a shipped extension's built code (main,
  // in dist/) isn't there yet; its source is loaded instead, and `sieve check` doesn't call the code missing.
  // Found 2026-11-22: after a build, a test of an edited extension ran the old built code, so a fix looked like it failed.
  it("loads an extension's source when it is newer than its built code", async () => {
    demo({ main: "dist/index.js", source: "src/index.ts" });
    mkdirSync(join(ext, "dist"), { recursive: true });
    mkdirSync(join(ext, "src"), { recursive: true });
    const code = (from: string) => `export const parts = { 'demo.note': { onPrompt: () => '${from}' }, 'demo.guard': {}, 'demo.sub': {} };\n`;
    writeFileSync(join(ext, "dist", "index.js"), code("from the old build"));
    writeFileSync(join(ext, "src", "index.ts"), code("from the newer source"));
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(ext, "dist", "index.js"), old, old);
    on();
    const said = await handle({ hook_event_name: "UserPromptSubmit", session_id: "S", cwd: project, prompt: "hi", transcript_path: join(project, "none.jsonl") }, env);
    expect(JSON.stringify(said)).toContain("from the newer source");
  });

  // Found by the audit of 2026-11-24 (errors.log, 2026-11-23 09:47 and 16:56): the built hook, under plain Node, loaded
  // an extension's newer source, whose imports (`../../config.js`) don't exist beside it in src/, so the part failed
  // and its runs went unrecorded, between a pull and the rebuild. Only Sieve running from its own source (the tests)
  // loads an extension's source; a built Sieve runs the build, as the rest of it does.
  it("runs the build from a built Sieve even when the source is newer; only Sieve from source loads the source", () => {
    demo({ main: "dist/index.js", source: "src/index.ts" });
    mkdirSync(join(ext, "dist"), { recursive: true });
    mkdirSync(join(ext, "src"), { recursive: true });
    writeFileSync(join(ext, "dist", "index.js"), "export const parts = {};\n");
    writeFileSync(join(ext, "src", "index.ts"), "export const parts = {};\n");
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(ext, "dist", "index.js"), old, old);
    const built = join(ext, "dist", "index.js");
    const source = join(ext, "src", "index.ts");
    expect(codeFile(source, built, false)).toBe(built);
    expect(codeFile(source, built, true)).toBe(source);
    expect(codeFile(source, join(ext, "dist", "gone.js"), false)).toBe(source); // no build at all: the source is all there is
  });

  it("loads an extension's source when its built code isn't there", async () => {
    demo({ main: "dist/index.js", source: "src/index.ts" });
    mkdirSync(join(ext, "src"), { recursive: true });
    writeFileSync(
      join(ext, "src", "index.ts"),
      "const note = (): string => 'from the source';\nexport const parts: Record<string, object> = { 'demo.note': { onPrompt: note }, 'demo.guard': {}, 'demo.sub': {} };\n",
    );
    on();
    expect(checkConfig(project, env).problems).toEqual([]);
    const said = await handle({ hook_event_name: "UserPromptSubmit", session_id: "S", cwd: project, prompt: "hi", transcript_path: join(project, "none.jsonl") }, env);
    expect(JSON.stringify(said)).toContain("from the source");
    demo({ main: "dist/index.js", source: "src/gone.ts" });
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/dist\/index\.js.*not found/);
  });

  // Owner, 2026-11-22: an extension supplies its own numbers, shown in the app with no app change for each.
  it("asks a switched-on extension for the numbers it counts, from the state folder, and nothing while it is off", async () => {
    const code = [
      "export const parts = { 'demo.note': {}, 'demo.guard': {}, 'demo.sub': {} };",
      "export const metrics = { 'demo.counts': (c, root) => [{ name: 'notes shown', value: 2, what: `kept in ${root}, word ${c.settings.demo.word}` }] };",
    ].join("\n");
    demo({ metrics: "demo.counts" }, code);
    repoFile("settings.json", { extensions: { demo: { enabled: false, path: ext } } });
    expect(await extensionMetrics(loadConfig(project, env), "STATE")).toEqual({});
    on();
    expect(checkConfig(project, env).problems).toEqual([]);
    expect(await extensionMetrics(loadConfig(project, env), "STATE")).toEqual({ demo: { metrics: [{ name: "notes shown", value: 2, what: "kept in STATE, word hello" }] } });
  });

  it("reports numbers its code lacks, that throw or aren't numbers as a problem, and checks the manifest names them after itself", async () => {
    demo({ metrics: "demo.counts" }, "export const parts = { 'demo.note': {}, 'demo.guard': {}, 'demo.sub': {} };\n");
    on();
    expect((await extensionMetrics(loadConfig(project, env), "STATE")).demo?.problem).toMatch(/demo\.counts/);
    ext = join(project, "ext-demo-2"); // a folder of its own each time: a module is loaded once per path
    demo({ metrics: "demo.counts" }, "export const parts = {};\nexport const metrics = { 'demo.counts': () => { throw new Error('broken'); } };\n");
    on();
    expect((await extensionMetrics(loadConfig(project, env), "STATE")).demo?.problem).toMatch(/broken/);
    ext = join(project, "ext-demo-3");
    demo({ metrics: "demo.counts" }, "export const parts = {};\nexport const metrics = { 'demo.counts': () => [{ name: 'fine', value: 1 }, { name: 'bad', value: 'many' }] };\n");
    on();
    expect((await extensionMetrics(loadConfig(project, env), "STATE")).demo).toEqual({ metrics: [{ name: "fine", value: 1 }], problem: expect.stringMatching(/bad/) });
    demo({ metrics: "other.counts" });
    expect(findExtensions(project, env).find((e) => e.name === "demo")?.problems.join("\n")).toMatch(/other\.counts.*must start with "demo\."/);
  });

  // The slot widened (2026-11-23, item 3 of the approved plan): an extension can add CLI commands, answer questions
  // other parts ask by name, and answer the core's own questions, the first being the reading pass's "reading.filed".
  it("runs a switched-on extension's own command, and none while it is off", async () => {
    const code = [
      "export const parts = { 'demo.note': {}, 'demo.guard': {}, 'demo.sub': {} };",
      "export const commands = { 'demo.find': (args, ctx) => { ctx.print(`found ${args.join(' ')} in ${ctx.root}`); return 0; } };",
    ].join("\n");
    ext = join(project, "ext-cmd");
    demo({ commands: { find: "demo.find" } }, code);
    repoFile("settings.json", { extensions: { demo: { enabled: false, path: ext } } });
    expect(await extensionCommand(loadConfig(project, env), "find")).toBeNull();
    on();
    expect(checkConfig(project, env).problems).toEqual([]);
    const lines: string[] = [];
    const cmd = await extensionCommand(loadConfig(project, env), "find");
    expect(cmd?.extension).toBe("demo");
    expect(await cmd!.run(["the", "cache"], { project, root: "STATE", config: loadConfig(project, env), print: (l) => lines.push(l) })).toBe(0);
    expect(lines).toEqual(["found the cache in STATE"]);
  });

  it("asks every switched-on extension that answers a question, and keeps one's failure from the rest", async () => {
    const code = [
      "export const parts = { 'demo.note': {}, 'demo.guard': {}, 'demo.sub': {} };",
      "export const answers = { 'reading.filed': (c, root, input) => input.items.map((i) => ({ id: i.id, related: [{ id: 'd-old', why: 'same words' }] })) };",
    ].join("\n");
    ext = join(project, "ext-ask");
    demo({ answers: ["reading.filed"] }, code);
    on();
    expect(checkConfig(project, env).problems).toEqual([]);
    const got = await askExtensions(loadConfig(project, env), "STATE", "reading.filed", { items: [{ id: "d-new" }] });
    expect(got).toEqual([{ extension: "demo", answer: [{ id: "d-new", related: [{ id: "d-old", why: "same words" }] }] }]);
    expect(await askExtensions(loadConfig(project, env), "STATE", "nobody.asks", {})).toEqual([]);
    ext = join(project, "ext-ask-2");
    demo({ answers: ["reading.filed"] }, "export const parts = {};\nexport const answers = { 'reading.filed': () => { throw new Error('broken'); } };\n");
    on();
    expect((await askExtensions(loadConfig(project, env), "STATE", "reading.filed", {}))[0]?.problem).toMatch(/broken/);
  });

  it("checks that commands and answers are named after the extension, or are the core's questions", () => {
    demo({ commands: { find: "other.find" }, answers: ["other.search", "reading.filed", "demo.search"] });
    on();
    const problems = findExtensions(project, env).find((e) => e.name === "demo")?.problems.join("\n") ?? "";
    expect(problems).toMatch(/other\.find.*must start with "demo\."/);
    expect(problems).toMatch(/other\.search/);
    expect(problems).not.toMatch(/answer "reading\.filed"|answer "demo\.search"/);
  });

  it("lists the extensions it knows, on or off, with where each was switched", () => {
    demo();
    repoFile("settings.json", { extensions: { demo: { enabled: true, path: ext } } });
    const found = findExtensions(project, env).find((e) => e.name === "demo");
    expect(found).toMatchObject({ name: "demo", what: "A demo extension for the tests.", enabled: true, switchedBy: "repo" });
  });

  it("switches one in the repo's layer, checked first, and puts the file back when the check fails", () => {
    demo();
    repoFile("settings.json", { extensions: { demo: { enabled: false, path: ext } }, readback: { impact: false } });
    const done = writeExtensionSwitch(project, env, "demo", true, checkConfig);
    expect(done.problems).toEqual([]);
    const saved = JSON.parse(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8"));
    expect(saved).toEqual({ extensions: { demo: { enabled: true, path: ext } }, readback: { impact: false } });
    const refused = writeExtensionSwitch(project, env, "nosuch", true, checkConfig);
    expect(refused.problems.join("\n")).toMatch(/nosuch/);
    expect(JSON.parse(readFileSync(join(project, ".sieve", "config", "settings.json"), "utf8"))).toEqual(saved);
    expect(existsSync(join(project, ".sieve", "config", "settings.json.tmp"))).toBe(false);
  });
});
