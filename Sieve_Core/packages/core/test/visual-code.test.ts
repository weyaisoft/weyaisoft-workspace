/**
 * The visual extension's third part (docs/design/visual-atlas.md §§1, 4, 7, 9 V2; c-38842f78): a region tied to the
 * code that draws it (the source location a React development build or Sieve's build step writes onto each element,
 * read at the capture's own commit), `sieve visual where`, the regions an edit's code draws shown before the edit, a
 * look-and-feel decision linked to regions (`sieve visual govern`), a visual done-claim sent back without a capture
 * after the last change, governed regions that a capture shows changed judged and reported on the next prompt, and
 * checkout paths normalised before two captures are compared.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLinks, loadMap, type AtlasMap } from "../src/atlas/map.js";
import { checkConfig } from "../src/check.js";
import { loadConfig } from "../src/config.js";
import { runExamples } from "../src/examples.js";
import { extensionCommand } from "../src/extensions.js";
import { handle } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { governs } from "../src/parts/atlas.js";
import { codeContext } from "../src/extensions/visual/capture.js";
import { compareContexts } from "../src/extensions/visual/compare.js";
import { answers } from "../src/extensions/visual/index.js";
import { samePath, sourcePath } from "../src/extensions/visual/paths.js";
import { regionsOf, STYLES, type Region, type Snapshot } from "../src/extensions/visual/regions.js";
import { idsFor } from "../src/extensions/visual/report.js";
import { putCapture, readCaptures, type Capture, type Context } from "../src/extensions/visual/store.js";
import { run as cli } from "../../cli/src/sieve.js";

const HERE = dirname(fileURLToPath(import.meta.url));

// ------------------------------------------------------------------------------------------ pure pieces

describe("source locations on regions", () => {
  /** html > body > header[data-sieve-source] > h1[data-sieve-src-react], div.card.wide (no source). */
  function snapshot(): Snapshot {
    const strings: string[] = [];
    const s = (v: string) => {
      const i = strings.indexOf(v);
      return i >= 0 ? i : strings.push(v) - 1;
    };
    const nodes = {
      parentIndex: [-1, 0, 1, 2, 3, 1, 5],
      nodeType: [1, 1, 1, 1, 3, 1, 3],
      nodeName: ["HTML", "BODY", "HEADER", "H1", "#text", "DIV", "#text"].map(s),
      nodeValue: ["", "", "", "", "Orders", "", "card text"].map((v) => (v ? s(v) : -1)),
      backendNodeId: [1, 2, 3, 4, 5, 6, 7],
      attributes: [[], [], [s("data-sieve-source"), s("packages/app/src/ui/App.tsx:12:5")], [s("data-sieve-src-react"), s("D:/w/Sieve_Core/packages/app/src/ui/App.tsx:13:7")], [], [s("class"), s("card  wide")], []],
    };
    const style = () => STYLES.map((name) => s(name === "display" ? "block" : name === "visibility" ? "visible" : "x"));
    const layout = { nodeIndex: [0, 1, 2, 3, 5], bounds: [[0, 0, 800, 600], [0, 0, 800, 600], [0, 0, 800, 50], [0, 0, 300, 40], [0, 60, 300, 40]], styles: [style(), style(), style(), style(), style()] };
    return { strings, documents: [{ nodes, layout }] };
  }

  it("keeps the source a build step wrote and the one React's development build recorded, apart, and the class", () => {
    const { regions } = regionsOf(snapshot(), [], (t) => t);
    expect(regions.find((r) => r.tag === "header")).toMatchObject({ source: "packages/app/src/ui/App.tsx:12:5", source_by: "build" });
    expect(regions.find((r) => r.tag === "h1")).toMatchObject({ source: "D:/w/Sieve_Core/packages/app/src/ui/App.tsx:13:7", source_by: "react" });
    expect(regions.find((r) => r.tag === "div")).toMatchObject({ cls: "card wide" });
    expect(regions.find((r) => r.tag === "div")!.source).toBeUndefined();
  });

  it("puts a source in the project's own terms: absolute, or relative to the repository's top, line and column apart", () => {
    expect(sourcePath("D:\\w\\Sieve_Core", "D:/w", "D:/w/Sieve_Core/packages/app/src/ui/App.tsx:13:7")).toEqual({ file: "packages/app/src/ui/App.tsx", line: 13, col: 7 });
    expect(sourcePath("D:\\w\\Sieve_Core", "D:/w", "D:\\w\\Sieve_Core\\packages\\app\\src\\ui\\App.tsx:13:7")).toEqual({ file: "packages/app/src/ui/App.tsx", line: 13, col: 7 });
    expect(sourcePath("D:/w/Sieve_Core", "D:/w", "Sieve_Core/packages/app/src/ui/App.tsx:12")).toEqual({ file: "packages/app/src/ui/App.tsx", line: 12 });
    expect(sourcePath("/home/u/proj", "/home/u/proj", "src/a.tsx:3:1")).toEqual({ file: "src/a.tsx", line: 3, col: 1 });
    expect(sourcePath("/home/u/proj", "/home/u", "/home/u/other/a.tsx:3:1")).toBeNull();
    expect(sourcePath("/home/u/proj", "/home/u", "not a source")).toBeNull();
  });
});

const context = (over: Partial<Context> = {}): Context => ({
  checkout: "D:/repo",
  commit: "a".repeat(40),
  uncommitted: null,
  data: [],
  state: { steps: "s1", user: null },
  viewport: { width: 1440, height: 900, scale: 1 },
  color_scheme: "light",
  renderer: { browser: "Chrome/158", headless: true, platform: "win32", fonts: "f" },
  steadiers: { animations: "observed", transitions: "observed", clock: "not controlled", remote: "not controlled" },
  ...over,
});

describe("checkout paths (found on real use: \"D:/...\" in one capture and \"D:\\...\" in another showed as a context difference)", () => {
  it("are the same place however they are written", () => {
    expect(compareContexts(context({ checkout: "D:/Projects/w/Sieve_Core" }), context({ checkout: "D:\\Projects\\w\\Sieve_Core" })).notes).toEqual([]);
    expect(compareContexts(context({ checkout: "/home/u/p/" }), context({ checkout: "/home/u/p" })).notes).toEqual([]);
    expect(compareContexts(context({ checkout: "D:/a" }), context({ checkout: "D:/b" })).notes.join(" ")).toMatch(/checkout/);
    expect(samePath("D:\\x\\y", "D:/x/y/")).toBe(true);
  });

  it("are recorded in one spelling", () => {
    const dir = mkdtempSync(join(tmpdir(), "sieve-visual-path-"));
    try {
      expect(codeContext(dir.replace(/\//g, "\\"), dir, { name: "s", url: "x" }).checkout).toBe(codeContext(dir.replace(/\\/g, "/"), dir, { name: "s", url: "x" }).checkout);
      expect(codeContext(dir, dir, { name: "s", url: "x" }).checkout).not.toContain("\\");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the build step that writes each element's source (the lasting route: React 19 dropped _debugSource)", () => {
  const require = createRequire(import.meta.url);
  const babel = require("@babel/core") as { transformSync: (code: string, opts: object) => { code: string } };
  const plugin = join(HERE, "..", "extensions", "visual", "source-plugin.cjs");

  it("adds data-sieve-source (path from the root it is given, line, column) to elements, not to components", () => {
    const code = 'export const A = () => (\n  <div className="a">\n    <Foo />\n    <span data-sieve-source="kept">x</span>\n  </div>\n);\n';
    const out = babel.transformSync(code, { filename: join("/r", "app", "src", "A.jsx"), babelrc: false, configFile: false, parserOpts: { plugins: ["jsx"] }, plugins: [[plugin, { root: "/r" }]] }).code;
    expect(out).toMatch(/<div className="a" data-sieve-source="app\/src\/A\.jsx:2:3">/);
    expect(out).toMatch(/<Foo \/>/);
    expect(out).toMatch(/<span data-sieve-source="kept">/);
  });
});

// ------------------------------------------------------------------------------------------ a repository

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", windowsHide: true });
const head = () => git("rev-parse", "HEAD").trim();
const base = (session = "A") => ({ session_id: session, cwd: project, transcript_path: transcript });
const write = (path: string, text: string) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const read = (path: string) => readFileSync(join(project, path), "utf8");
const map = (): AtlasMap => loadMap(root())!;
const idOf = (path: string, name: string) => Object.entries(map().ids).find(([, e]) => e.status === "unit" && e.path === path && e.name === name)?.[0] as string;
async function edit(id: string, path: string, from: string, to: string, session = "A", agent?: string) {
  const input = { file_path: join(project, path), old_string: from, new_string: to };
  const who = agent ? { agent_id: agent, agent_type: "general-purpose" } : {};
  const before = await handle({ hook_event_name: "PreToolUse", ...base(session), ...who, tool_name: "Edit", tool_use_id: id, tool_input: input }, env);
  write(path, read(path).replace(from, to));
  await handle({ hook_event_name: "PostToolUse", ...base(session), ...who, tool_name: "Edit", tool_use_id: id, tool_input: input, tool_response: {} }, env);
  return String((before.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
}
const sieve = async (...args: string[]) => {
  const lines: string[] = [];
  const code = await cli([...args, "--project", project], env, (l) => lines.push(l));
  return { code, text: lines.join("\n") };
};
const visual = async (...args: string[]) => {
  const config = loadConfig(project, env);
  const cmd = await extensionCommand(config, "visual");
  const out: string[] = [];
  const code = await cmd!.run(args, { project, root: root(), config, print: (l) => out.push(l) });
  return { code, text: out.join("\n") };
};
function settings(extra: object = {}): void {
  writeFileSync(
    join(project, ".sieve", "config", "settings.json"),
    JSON.stringify({ extensions: { visual: { enabled: true } }, visual: { screens: [{ name: "home", url: "http://127.0.0.1:1/", code: ["src/**"] }], viewports: [{ width: 600, height: 400 }] }, ...extra }),
  );
}
function decisions(items: { id: string; text: string; status: string }[]): void {
  mkdirSync(join(root(), "buckets"), { recursive: true });
  const at = "2026-11-25T10:00:00.000Z";
  writeFileSync(join(root(), "buckets", "decisions.json"), JSON.stringify({ items: items.map((i) => ({ ...i, source: { session: "A", role: "owner", at }, history: [{ at, status: i.status, session: "A" }] })) }));
}

const UI = [
  "export function Header(props: { title: string }) {", // 1
  "  return (", // 2
  '    <header className="top">', // 3
  "      <h1>{props.title}</h1>", // 4
  "    </header>", // 5
  "  );", // 6
  "}", // 7
  "", // 8
  "export function Footer() {", // 9
  '  return <footer className="foot">Made here</footer>;', // 10
  "}", // 11
  "",
].join("\n");
/** A capture taken before any of the tests' work. */
const EARLY = "2020-01-01T00:00:00.000Z";
const SIDE ='export function Side() {\n  return <aside className="side">Side notes</aside>;\n}\n';

const style = (color = "rgb(0, 0, 0)") => ({ display: "block", color });
const region = (path: string, box: [number, number, number, number], extra: Partial<Region> = {}): Region => ({ path, tag: path.split("/").pop()!.replace(/\[\d+\]$/, ""), box, styles: style(), ...extra });
/** The home screen: header and h1 drawn by Header, footer by Footer, aside by Side (sources as a capture stores them: in the project's terms). */
const regions = (o: { footer?: string; footerColor?: string; aside?: string } = {}): Region[] => [
  region("html", [0, 0, 600, 400]),
  region("html/body", [0, 0, 600, 400]),
  region("html/body/header", [0, 0, 600, 60], { source: "src/ui.tsx:3:5", source_by: "build", cls: "top" }),
  region("html/body/header/h1", [10, 10, 300, 40], { role: "heading", text: "Orders", source: "src/ui.tsx:4:7", source_by: "build" }),
  region("html/body/aside", [0, 70, 200, 200], { text: o.aside ?? "Side notes", source: "src/side.tsx:2:10", source_by: "build", cls: "side" }),
  region("html/body/footer", [0, 360, 600, 40], { text: o.footer ?? "Made here", source: "src/ui.tsx:10:10", source_by: "build", cls: "foot", styles: style(o.footerColor) }),
];
function capture(id: string, list: Region[], at = new Date().toISOString(), over: Partial<Context> = {}): void {
  const c: Capture = {
    v: 1,
    id,
    at,
    screen: "home",
    url: "http://127.0.0.1:1/",
    image: null,
    image_bytes: 0,
    regions: list.length,
    regions_outside: 0,
    masks: { applied: 0, unmatched: [] },
    context: { ...context({ checkout: project.replace(/\\/g, "/"), commit: head(), viewport: { width: 600, height: 400, scale: 1 } }), ...over },
  };
  putCapture(root(), c, list);
}
const idIn = (cap: string, key: string) => idsFor(root(), "home", "600x400@1", readCaptures(root()).captures).ids[cap]![key]!;

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-visual-code-"));
  project = join(repo, "proj");
  mkdirSync(project);
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({ parts: { SessionStart: [], UserPromptSubmit: [], PreToolUse: ["atlas", "changes"], PostToolUse: ["changes"], Stop: [], SessionEnd: [] }, background: { SessionStart: ["atlas"] } }),
  );
  settings();
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  write("src/ui.tsx", UI);
  write("src/side.tsx", SIDE);
  write("src/style.css", ".foot { color: grey }\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
});
afterEach(() => rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

describe("the extension's files", () => {
  it("are clean for sieve check (its claim kind, its kind of evidence and their patterns), and every pattern's examples pass", () => {
    expect(checkConfig(project, env).problems).toEqual([]);
    const results = runExamples(loadConfig(project, env)).filter((r) => r.name.startsWith("visual."));
    expect(results.map((r) => r.name).sort()).toEqual(["visual.capture_command", "visual.claim"]);
    expect(results.filter((r) => r.failures.length)).toEqual([]);
  });
});

describe("`sieve governs` with a source location", () => {
  it("takes file:line:col, the column stripped (as a source location gives it)", () => {
    const lines = governs(loadConfig(project, env), project, root(), map(), "src/ui.tsx:10:10");
    expect(lines.join("\n")).toMatch(/function Footer \[id /);
    expect(lines.join("\n")).not.toMatch(/No unit/);
  });

  it("reads the lines against the text it is given (a capture's own commit), not the file on disk", () => {
    write("src/ui.tsx", `// a\n// b\n// c\n// d\n// e\n${UI}`);
    expect(governs(loadConfig(project, env), project, root(), map(), "src/ui.tsx:10").join("\n")).toMatch(/function Header/);
    expect(governs(loadConfig(project, env), project, root(), map(), "src/ui.tsx:10", { text: UI }).join("\n")).toMatch(/function Footer/);
  });
});

describe("`sieve visual where <region>`", () => {
  it("prints the region, where it is drawn, the code units at the capture's commit and what governs them", async () => {
    capture("cap-00000001", regions());
    const footer = idIn("cap-00000001", "html/body/footer");
    // The file moved on since: the capture's lines are read at its commit.
    write("src/ui.tsx", `// a\n// b\n// c\n// d\n// e\n${UI}`);
    const { code, text } = await visual("where", footer);
    expect(code, text).toBe(0);
    expect(text).toMatch(new RegExp(`^${footer}: footer "Made here" on home 600x400@1, in capture cap-00000001`));
    expect(text).toMatch(/Drawn at src\/ui\.tsx:10:10 \(written by the build step\), read at the capture's commit [0-9a-f]{8}/);
    expect(text).toMatch(/function Footer \[id \w+\], lines 9-11/);
    expect(text).not.toMatch(/function Header/);
    expect(text).toMatch(/No look-and-feel decision is linked to this region/);
  });

  it("says when no source was recorded, and offers guesses by text and class name, labelled as guesses", async () => {
    capture("cap-00000001", regions().map(({ source: _s, source_by: _b, ...r }) => r));
    const { text } = await visual("where", idIn("cap-00000001", "html/body/footer"));
    expect(text).toMatch(/No source location recorded/);
    expect(text).toMatch(/Guesses by text and class name \(not links\), in the files as they are now:\n {2}- src\/ui\.tsx:10 \(text "Made here"; class "foot"\)/);
  });

  it("says so for a region id no capture has", async () => {
    capture("cap-00000001", regions());
    const { code, text } = await visual("where", "vr-00000000");
    expect(code).toBe(1);
    expect(text).toMatch(/no capture on record has region vr-00000000/);
  });
});

describe("`sieve visual govern <decision> <region ...>`", () => {
  it("links a current decision to the regions and, through SemAtlas, to the code that draws them; shown by `where` and `sieve governs`", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "The footer stays grey", status: "current" }]);
    capture("cap-00000001", regions());
    const footer = idIn("cap-00000001", "html/body/footer");
    const got = await visual("govern", "d-0a1b2c3d", footer);
    expect(got.code, got.text).toBe(0);
    expect(got.text).toMatch(new RegExp(`Linked decision d-0a1b2c3d \\("The footer stays grey"\\) to ${footer}`));
    expect(got.text).toMatch(/and to the code drawing it: function Footer/);
    expect(loadLinks(root())[idOf("src/ui.tsx", "Footer")]).toEqual([expect.objectContaining({ item: "d-0a1b2c3d" })]);
    expect(readFileSync(join(root(), "visual", "governed.jsonl"), "utf8")).toContain(footer);
    expect((await visual("where", footer)).text).toMatch(/Decisions linked to this region:\n {2}- decision d-0a1b2c3d "The footer stays grey" \(current\)/);
    expect((await sieve("governs", "Footer")).text).toMatch(/decision d-0a1b2c3d: "The footer stays grey", a decision/);
  });

  it("refuses a decision that isn't current or on record, and a region no capture has, recording nothing", async () => {
    decisions([{ id: "d-3333cccc", text: "Old look", status: "superseded" }]);
    capture("cap-00000001", regions());
    const footer = idIn("cap-00000001", "html/body/footer");
    let got = await visual("govern", "d-3333cccc", footer);
    expect(got.code).toBe(1);
    expect(got.text).toMatch(/d-3333cccc.*superseded/);
    got = await visual("govern", "d-3333cccc", "vr-00000000");
    expect(got.code).toBe(1);
    expect(existsSync(join(root(), "visual", "governed.jsonl"))).toBe(false);
  });
});

describe("before an edit: the declared regions the touched code draws, and the decisions on them", () => {
  it("lists the regions drawn by the unit the edit touches, once per region per session", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "The footer stays grey", status: "current" }]);
    capture("cap-00000001", regions());
    const footer = idIn("cap-00000001", "html/body/footer");
    const header = idIn("cap-00000001", "html/body/header");
    await visual("govern", "d-0a1b2c3d", footer);
    const said = await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    expect(said).toMatch(/Sieve \(visual\): this edit touches code that draws 1 declared region/);
    expect(said).toContain(`${footer} footer "Made here" on home 600x400@1`);
    expect(said).toMatch(/decision d-0a1b2c3d "The footer stays grey" \(current\)/);
    expect(said).not.toContain(header);
    expect(await edit("e2", "src/ui.tsx", "Made by us", "Made by all")).not.toMatch(/Sieve \(visual\)/);
    const other = await edit("e3", "src/ui.tsx", "<h1>{props.title}</h1>", "<h1>{props.title}!</h1>");
    expect(other).toContain(header);
    expect(other).toContain(idIn("cap-00000001", "html/body/header/h1"));
    expect(other).not.toContain(footer);
  });

  it("says nothing for an edit of code that draws no declared region, or with no capture", async () => {
    expect(await edit("e0", "src/ui.tsx", "Made here", "Made by us")).not.toMatch(/Sieve \(visual\)/);
    capture("cap-00000001", regions());
    write("src/other.ts", "export const x = 1;\n");
    expect(await edit("e1", "src/style.css", "grey", "silver")).not.toMatch(/Sieve \(visual\)/);
  });
});

describe("a visual done-claim needs a capture after the last change to code drawing the screen (§7)", () => {
  const ask = (claims: { sentence: string; kinds: string[] }[], session = "A") =>
    answers["done.claims"]!(loadConfig(project, env), root(), { session, folder: join(root(), session), project, transcript_path: transcript, claims }) as { sentence?: string; why: string }[];

  it("finds a visual or done claim lacking when no capture of the screen came after the change, and not once one did", async () => {
    capture("cap-00000001", regions(), EARLY);
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    const found = ask([{ sentence: "The footer looks right now.", kinds: ["visual"] }]);
    expect(found).toEqual([{ sentence: "The footer looks right now.", why: expect.stringMatching(/no capture of home was taken after the last change to code that draws it \(src\/ui\.tsx, at .*\); take one with `sieve visual capture home`/) }]);
    expect(ask([{ sentence: "It's done.", kinds: ["done"] }])).toHaveLength(1);
    expect(ask([{ sentence: "Tests pass.", kinds: ["tests"] }])).toEqual([]);
    expect(ask([{ sentence: "The footer looks right now.", kinds: ["visual"] }], "B")).toEqual([]);
    capture("cap-00000002", regions({ footer: "Made by us" }));
    expect(ask([{ sentence: "The footer looks right now.", kinds: ["visual"] }])).toEqual([]);
  });

  // Found by V9 (part 4, docs/design/visual-atlas.md §§9, 13), 2026-11-26: a claim that the screen looks right passed
  // once any capture followed the change, though the capture differed from the reference the owner had approved.
  it("finds it lacking when the capture after the change differs from a reference the owner approved, and not for one only proposed", async () => {
    capture("cap-00000001", regions(), EARLY);
    const added = await visual("reference", "add", "cap-00000001", "--regions", "all");
    const ref = /(vref-[0-9a-f]{8}) proposed/.exec(added.text)![1]!;
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    capture("cap-00000002", regions({ footer: "Made by us" }));
    const claim = [{ sentence: "The footer looks right now.", kinds: ["visual"] }];
    expect(ask(claim)).toEqual([]);
    mkdirSync(join(root(), "OWNER"), { recursive: true });
    writeFileSync(join(root(), "OWNER", "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: `Read-back:\n1. Approve ${ref}.`, owner: "yes", at: new Date(Date.now() + 1000).toISOString() }] }));
    const found = ask(claim);
    expect(found).toEqual([{ sentence: "The footer looks right now.", why: expect.stringMatching(new RegExp(`the latest capture of home \\(cap-00000002\\) differs from what the owner approved \\(${ref}\\) in 1 region: vr-[0-9a-f]{8} html/body/footer: text "Made here" approved, now "Made by us"`)) }]);
    expect(ask([{ sentence: "It's done.", kinds: ["done"] }])).toHaveLength(1);
  });

  // Found live, 2026-11-26: the main agent's "Part 5 ... is ready as #539" was sent back over App.tsx, which a sub-agent
  // had edited (and reverted) in its own worktree. A sub-agent's changes are its own; the main agent's claim rests on
  // the main agent's work, as the evidence brief already judges (only the agent's own changes).
  it("judges the main agent's claim by its own changes, not a sub-agent's", async () => {
    capture("cap-00000001", regions(), EARLY);
    await edit("e1", "src/ui.tsx", "Made here", "Made by us", "A", "sub-1");
    expect(ask([{ sentence: "Part 5 is ready as #539.", kinds: ["done"] }])).toEqual([]);
    await edit("e2", "src/ui.tsx", "Made by us", "Made by all");
    expect(ask([{ sentence: "The footer looks right now.", kinds: ["visual"] }])).toHaveLength(1);
  });

  it("names every screen a shared file draws in one sentence (found on real use: one sentence per screen)", async () => {
    settings({ visual: { screens: ["home", "list", "about"].map((name) => ({ name, url: "http://127.0.0.1:1/", code: ["src/**"] })), viewports: [{ width: 600, height: 400 }] } });
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    const found = ask([{ sentence: "The footer looks right now.", kinds: ["visual"] }]);
    expect(found).toHaveLength(1);
    expect(found[0]!.why).toMatch(/^no capture of home, list and about was taken after the last change to code that draws them \(src\/ui\.tsx, at [^)]+\); take them with `sieve visual capture home list about`/);
    expect(found[0]!.why.match(/no capture/g)).toHaveLength(1);
  });

  it("finds it lacking when the capture's diff shows a region changed that no changed code draws, unless a stylesheet changed", async () => {
    capture("cap-00000001", regions(), EARLY);
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    capture("cap-00000002", regions({ footer: "Made by us", aside: "Other notes" }));
    const found = ask([{ sentence: "Done: the footer is fixed.", kinds: ["done"] }]);
    expect(found).toHaveLength(1);
    expect(found[0]!.why).toMatch(/the capture after it \(cap-00000002\) shows a change no changed code explains: vr-[0-9a-f]{8} aside "Other notes" \(drawn at src\/side\.tsx:2\)/);
    expect(found[0]!.why).not.toMatch(/footer/);
    await edit("e2", "src/style.css", "grey", "silver");
    capture("cap-00000003", regions({ footer: "Made by us", aside: "Other notes 2" }));
    expect(ask([{ sentence: "Done: the footer is fixed.", kinds: ["done"] }])).toEqual([]);
  });

  it("sends the turn back at Stop when the agent changes the screen's code and says it looks right with no capture", async () => {
    writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify({ rules: [{ id: "done_means_checked", enabled: false }] }));
    capture("cap-00000001", regions(), EARLY);
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    const noModel: Post = async () => ({ status: 500, body: null });
    const out = await handle({ hook_event_name: "Stop", ...base(), last_assistant_message: "I reworded the footer. The page looks right now." } as never, env, noModel, { foreground: true });
    expect(out.decision).toBe("block");
    expect(String(out.reason)).toMatch(/Sieve \(visual\): your reply says "The page looks right now\.", but no capture of home was taken after the last change/);
  });
});

describe("after a capture: governed regions that changed, judged against their decisions and reported on the next prompt", () => {
  const systems = () =>
    writeFileSync(
      join(project, ".sieve", "config", "systems.json"),
      JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:1", key: null } }, providers: { anthropic: { models: { a: {} } } }, roles: { judge: { model: "a", effort: null, fallbacks: [], when_all_fail: "patterns" } } }),
    );
  let shown: string[];
  const model =
    (answer: string): Post =>
    async (_u, _h, body) => {
      const messages = (body as { messages: { content: string }[] }).messages;
      shown.push(String(messages[1]!.content));
      return { status: 200, body: { choices: [{ message: { content: answer } }] } };
    };
  const prompt = async (post: Post) => {
    const out = await handle({ hook_event_name: "UserPromptSubmit", ...base(), prompt: "next" }, env, post);
    return `${String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "")}\n${String(out.systemMessage ?? "")}`;
  };

  beforeEach(() => {
    shown = [];
    systems();
  });

  it("judges a capture whose governed region changed, reports a stop once, and never stops anything", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "The footer stays grey", status: "current" }]);
    capture("cap-00000001", regions(), EARLY);
    await visual("govern", "d-0a1b2c3d", idIn("cap-00000001", "html/body/footer"));
    capture("cap-00000002", regions({ footerColor: "rgb(255, 0, 0)" }));
    const said = await prompt(model("d-0a1b2c3d: STOP it turns the footer red"));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatch(/a capture of home \(cap-00000002\) shows governed regions changed/);
    expect(shown[0]).toMatch(/color rgb\(0, 0, 0\) to rgb\(255, 0, 0\)/);
    expect(said).toMatch(/Sieve \(visual\): .*goes against/s);
    expect(said).toContain("d-0a1b2c3d");
    expect(await prompt(model("d-0a1b2c3d: STOP again"))).not.toMatch(/Sieve \(visual\)/);
    expect(shown).toHaveLength(1);
  });

  it("makes no model call when no changed region is governed", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "The footer stays grey", status: "current" }]);
    capture("cap-00000001", regions(), EARLY);
    await visual("govern", "d-0a1b2c3d", idIn("cap-00000001", "html/body/footer"));
    capture("cap-00000002", regions({ aside: "Other notes" }));
    expect(await prompt(model("d-0a1b2c3d: STOP"))).not.toMatch(/Sieve \(visual\)/);
    expect(shown).toHaveLength(0);
  });
});
