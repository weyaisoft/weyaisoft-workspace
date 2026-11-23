// SemAtlas rebuilt to the owner's standard (d-2aab4ebc, 2026-11-23; docs/design/core-config.md, "SemAtlas"): one job
// reached through one interface; versioned schemas checked on every read and write, with earlier files migrated;
// corrections recorded with who, why and when, which later answers respect; a labelled case set scored by one command.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { correct, corrections, runEval } from "../src/atlas/index.js";
import { addLinks, loadLinks, loadMap, locate, type AtlasMap } from "../src/atlas/map.js";
import { LINKS_SCHEMA, MAP_SCHEMA, SchemaError } from "../src/atlas/schema.js";
import { handle } from "../src/hook.js";
import { itemId } from "../src/ids.js";
import { findRepo } from "../src/repo.js";
import { run as cli } from "../../cli/src/sieve.js";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
}

describe("one interface", () => {
  it("nothing outside src/atlas imports a SemAtlas file but its interface (atlas/index.ts)", () => {
    const wrong: string[] = [];
    for (const file of sources(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      if (rel.startsWith("atlas/")) continue;
      for (const m of readFileSync(file, "utf8").matchAll(/from\s+["']([^"']+)["']/g)) {
        const target = m[1] as string;
        if (/(^|\/)atlas\/(?!index\.js$)[^/]+$/.test(target)) wrong.push(`${rel} imports ${target}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("the CLI and the app reach SemAtlas only through the core's package entry", () => {
    const pkgs = join(SRC, "..", "..");
    const wrong: string[] = [];
    for (const pkg of ["cli", "app"]) {
      const dir = join(pkgs, pkg, "src");
      if (!existsSync(dir)) continue;
      for (const file of sources(dir)) if (/atlas\/(map|identity|units|lines|schema|corrections|query|eval)/.test(readFileSync(file, "utf8"))) wrong.push(relative(pkgs, file));
    }
    expect(wrong).toEqual([]);
  });

  it("SemAtlas keeps no reasons: nothing in src/atlas reads the change record, the read-backs or the buckets", () => {
    const wrong: string[] = [];
    for (const file of sources(join(SRC, "atlas"))) {
      for (const m of readFileSync(file, "utf8").matchAll(/from\s+["']([^"']+)["']/g)) if (/parts\/|reading\.js|brief\.js/.test(m[1] as string)) wrong.push(`${relative(SRC, file)} imports ${m[1]}`);
    }
    expect(wrong).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------- a repository

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", windowsHide: true });
const base = () => ({ session_id: "A", cwd: project, transcript_path: transcript });
const call = async (id: string, path: string, act: () => void) => {
  const input = { file_path: join(project, path), old_string: "x", new_string: "y" };
  await handle({ hook_event_name: "PreToolUse", ...base(), tool_name: "Edit", tool_use_id: id, tool_input: input }, env);
  act();
  await handle({ hook_event_name: "PostToolUse", ...base(), tool_name: "Edit", tool_use_id: id, tool_input: input, tool_response: {} }, env);
};
const write = (path: string, text: string) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const read = (path: string) => readFileSync(join(project, path), "utf8");
const map = (): AtlasMap => loadMap(root())!;
const idOf = (path: string, name: string) => Object.entries(map().ids).find(([, e]) => e.status === "unit" && e.path === path && e.name === name)?.[0] as string;
const sieve = async (...args: string[]) => {
  const lines: string[] = [];
  const code = await cli([...args, "--project", project], env, (l) => lines.push(l));
  return { code, text: lines.join("\n") };
};

const BETA = "export function beta(s: string): string {\n  const upper = s.toUpperCase();\n  const trimmed = upper.trim();\n  return `<${trimmed}>`;\n}\n";

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-atlas-std-"));
  project = join(repo, "proj");
  mkdirSync(project);
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_WHO: "tester" };
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({ parts: { SessionStart: [], UserPromptSubmit: [], PreToolUse: ["atlas", "changes"], PostToolUse: ["changes"], Stop: [], SessionEnd: [] }, background: { SessionStart: ["atlas"] } }),
  );
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  write("src/a.ts", `export function alpha(n: number): number {\n  const doubled = n * 2;\n  return doubled + 7;\n}\n\n${BETA}`);
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("versioned schemas", () => {
  it("writes the map and the links under their schema, and every write is checked", async () => {
    expect(map().schema).toBe(MAP_SCHEMA);
    addLinks(root(), [{ ids: [idOf("src/a.ts", "alpha")], item: "r-00000001", change: "e1", at: "2026-11-23T10:00:00.000Z", wrote: { [idOf("src/a.ts", "alpha")]: 2 } }], Infinity);
    expect(JSON.parse(readFileSync(join(root(), "atlas", "links.json"), "utf8")).schema).toBe(LINKS_SCHEMA);
    // A link that doesn't fit is refused before anything is written.
    expect(() => addLinks(root(), [{ ids: ["x"], item: "", change: "e2", at: 5 as unknown as string }], Infinity)).toThrow(SchemaError);
    expect(Object.keys(loadLinks(root()))).toEqual([idOf("src/a.ts", "alpha")]);
  });

  it("reads the map and links an earlier version wrote (sieve-atlas/1), migrating them", () => {
    const m = JSON.parse(readFileSync(join(root(), "atlas", "map.json"), "utf8")) as Record<string, unknown>;
    delete m.lines;
    delete m.lines_since;
    m.schema = "sieve-atlas/1";
    writeFileSync(join(root(), "atlas", "map.json"), JSON.stringify(m));
    const alpha = Object.entries(m.ids as Record<string, { name: string }>).find(([, e]) => e.name === "alpha")![0];
    const old = {
      schema: "sieve-atlas/1",
      ids: {
        [alpha]: [
          { session: "S1", change: "e1", tool: "Edit", at: "2026-11-21T10:01:00.000Z", readback_at: "2026-11-21T10:00:00.000Z", how: "reply", items: [{ number: 2, text: "Make alpha cheaper" }] },
          { session: "S1", change: "e2", tool: "Edit", at: "2026-11-23T10:01:00.000Z", readback_at: "2026-11-23T10:00:00.000Z", how: "commit", items: [{ id: "c-0a1b2c3d", number: 0, text: "Fix it", kind: "commitment" }] },
        ],
      },
    };
    writeFileSync(join(root(), "atlas", "links.json"), JSON.stringify(old));
    expect(map().schema).toBe(MAP_SCHEMA);
    expect(locate(map(), alpha).status).toBe("unit");
    expect(loadLinks(root())[alpha]).toEqual([
      { item: itemId("S1", "2026-11-21T10:00:00.000Z", 2), change: "e1", at: "2026-11-21T10:01:00.000Z" },
      { item: "c-0a1b2c3d", change: "e2", at: "2026-11-23T10:01:00.000Z" },
    ]);
  });

  it("after migrating, code recorded changes touched before lines were kept isn't called written outside recorded sessions", async () => {
    await call("e1", "src/a.ts", () => write("src/a.ts", read("src/a.ts").replace("upper.trim()", "upper.trimEnd()")));
    const m = JSON.parse(readFileSync(join(root(), "atlas", "map.json"), "utf8")) as Record<string, unknown>;
    delete m.lines;
    delete m.lines_since;
    m.schema = "sieve-atlas/1";
    writeFileSync(join(root(), "atlas", "map.json"), JSON.stringify(m));
    await new Promise((r) => setTimeout(r, 5));
    const { text } = await sieve("governs", "beta");
    expect(text).toMatch(/Its lines: none by a recorded change; 5 not written by a recorded change since Sieve began keeping lines \([^)]+\); before that, recorded change e1 \(tied to no item\) touched it/);
    expect(text).not.toMatch(/written outside recorded sessions/);
  });

  it("refuses links that don't fit their schema, saying what is wrong, and never writes over them", () => {
    mkdirSync(join(root(), "atlas"), { recursive: true });
    const bad = JSON.stringify({ schema: LINKS_SCHEMA, ids: { abc: [{ item: 3, change: "e1", at: "t" }] } });
    writeFileSync(join(root(), "atlas", "links.json"), bad);
    expect(() => loadLinks(root())).toThrow(/ids\.abc\[0\] needs item, change and at as text/);
    expect(() => addLinks(root(), [{ ids: ["x"], item: "r-1", change: "e1", at: "t" }], Infinity)).toThrow(SchemaError);
    expect(readFileSync(join(root(), "atlas", "links.json"), "utf8")).toBe(bad);
  });

  it("rebuilds a map that doesn't fit its schema, keeps the refused file beside it, and says why", async () => {
    writeFileSync(join(root(), "atlas", "map.json"), JSON.stringify({ schema: MAP_SCHEMA, tree: 5, ids: {} }));
    expect(loadMap(root())).toBeNull();
    const { text } = await sieve("where", "alpha");
    expect(text).toMatch(/the map was refused \(.*tree isn't text/);
    expect(readdirSync(join(root(), "atlas")).some((f) => f.startsWith("map.json.invalid-"))).toBe(true);
    expect(locate(map(), idOf("src/a.ts", "alpha")).status).toBe("unit");
  });
});

describe("corrections", () => {
  it("a wrong LOST is put right by `sieve atlas correct is`, recorded with who, why and when, and later steps keep it", async () => {
    const beta = idOf("src/a.ts", "beta");
    // Renamed with most of its body rewritten: SemAtlas loses it (rightly, by its rule), and the owner knows better.
    await call("e1", "src/a.ts", () => write("src/a.ts", read("src/a.ts").replace(BETA, "export function shout(s: string): string {\n  const loud = s.toUpperCase().trim();\n  return `<${loud}>`;\n}\n")));
    expect(locate(map(), beta).status).toBe("lost");
    const shout = idOf("src/a.ts", "shout");
    const made = await sieve("atlas", "correct", "is", beta, shout, "--why", "shout is beta, shortened");
    expect(made.code).toBe(0);
    expect(locate(map(), beta)).toMatchObject({ status: "unit", place: { name: "shout" } });
    expect(locate(map(), shout)).toMatchObject({ status: "lost", why: expect.stringMatching(new RegExp(`this code is ${beta}`)) });
    const [c] = corrections(root());
    expect(c).toMatchObject({ kind: "is", code: beta, unit: shout, who: "tester", why: "shout is beta, shortened" });
    expect(c!.at).toMatch(/^\d{4}-/);
    // A later change still follows it from the corrected place.
    await call("e2", "src/a.ts", () => write("src/a.ts", read("src/a.ts").replace("function shout", "function yell")));
    expect(locate(map(), beta)).toMatchObject({ status: "unit", place: { name: "yell" } });
    expect((await sieve("atlas", "corrections")).text).toMatch(new RegExp(`${c!.id} .* by tester: ${beta} is ${shout}: shout is beta, shortened`));
  });

  it("a map rebuilt from nothing applies the corrections on record again", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    const repoInfo = findRepo(project, root())!;
    correct(project, root(), repoInfo, { who: "tester", why: "alpha was replaced by hand, not continued", kind: "lost", code: alpha });
    expect(locate(map(), alpha).status).toBe("lost");
    const fresh = idOf("src/a.ts", "alpha");
    expect(fresh).not.toBe(alpha);
    rmSync(join(root(), "atlas", "map.json"));
    await sieve("where", "alpha");
    expect(locate(map(), alpha)).toMatchObject({ status: "lost", why: expect.stringMatching(/corrected by tester/) });
  });

  it("a wrong link is taken out by `sieve atlas correct unlink`, and isn't read again", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    addLinks(root(), [{ ids: [alpha], item: "r-0000aaaa", change: "e9", at: "2026-11-23T10:00:00.000Z" }, { ids: [alpha], item: "r-0000bbbb", change: "e9", at: "2026-11-23T10:00:00.000Z" }], Infinity);
    expect((await sieve("atlas", "correct", "unlink", alpha, "r-0000aaaa", "--why", "that item was about beta")).code).toBe(0);
    expect(loadLinks(root())[alpha]?.map((l) => l.item)).toEqual(["r-0000bbbb"]);
    // Added again later (a tie run twice): still not read.
    addLinks(root(), [{ ids: [alpha], item: "r-0000aaaa", change: "e9", at: "2026-11-23T10:00:00.000Z" }], Infinity);
    expect(loadLinks(root())[alpha]?.map((l) => l.item)).toEqual(["r-0000bbbb"]);
  });

  it("refuses a correction with no reason, or one naming an id the map doesn't have", async () => {
    expect((await sieve("atlas", "correct", "lost", idOf("src/a.ts", "alpha"))).code).toBe(2);
    const bad = await sieve("atlas", "correct", "is", "000000000000", idOf("src/a.ts", "alpha"), "--why", "x");
    expect(bad.code).toBe(1);
    expect(bad.text).toMatch(/no id 000000000000/);
    expect(corrections(root())).toEqual([]);
  });
});

describe("the labelled cases", () => {
  it("`sieve atlas eval` scores every case right, the reference's faults and this repository's own history", async () => {
    const result = runEval(dirname(fileURLToPath(import.meta.url)));
    expect(result.wrong).toEqual([]);
    expect(result.right.length + result.unavailable.length).toBe(result.cases);
    expect(result.right.length).toBeGreaterThanOrEqual(20);
    // In this repository the history cases run: none is skipped.
    expect(result.unavailable).toEqual([]);
  });

  it("scores what it is given: a case labelled wrong comes out wrong, with what came out", () => {
    const cases = join(repo, "cases.json");
    writeFileSync(
      cases,
      JSON.stringify({
        schema: "sieve-atlas-cases/1",
        cases: [
          { id: "mislabelled", source: "a test", steps: [{ "a.ts": BETA }, { "a.ts": BETA.replace("function beta", "function gamma") }], ask: { path: "a.ts", name: "beta" }, expect: { status: "lost" } },
          { id: "right", source: "a test", steps: [{ "a.ts": BETA }, { "a.ts": BETA.replace("function beta", "function gamma") }], ask: { path: "a.ts", name: "beta" }, expect: { status: "unit", path: "a.ts", name: "gamma" } },
          { id: "elsewhere", source: "a test", commits: ["0123456789ab"], prefix: "", ask: { path: "a.ts", name: "beta" }, expect: { status: "lost" } },
        ],
      }),
    );
    const result = runEval(project, cases);
    expect(result.right).toEqual(["right"]);
    expect(result.wrong).toEqual([{ id: "mislabelled", source: "a test", expected: "LOST", got: "UNIT a.ts gamma" }]);
    expect(result.unavailable.map((u) => u.id)).toEqual(["elsewhere"]);
  });
});
