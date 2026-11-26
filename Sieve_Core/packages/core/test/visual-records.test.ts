/**
 * The visual extension's fifth part (docs/design/visual-atlas.md §§4, 14, 16; c-38842f78): the event log and the
 * record query (`sieve visual record`, the answer `visual.record`), retention (`visual.keep_images`, `sieve visual
 * clean`: image bytes deleted, records kept and saying so), and automatic capture at Stop of the screens whose drawing
 * code changed in the turn, reported on the next prompt.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { extensionCommand } from "../src/extensions.js";
import { handle } from "../src/hook.js";
import { readChanges } from "../src/parts/changes.js";
import { findBrowser } from "../src/extensions/visual/browser.js";
import { afterCapture, logEvents, originsChanged, readEvents } from "../src/extensions/visual/events.js";
import { answers } from "../src/extensions/visual/index.js";
import type { Region } from "../src/extensions/visual/regions.js";
import { idsFor } from "../src/extensions/visual/report.js";
import { cite } from "../src/extensions/visual/retention.js";
import { imagePath, putCapture, putImage, readCaptures, type Capture } from "../src/extensions/visual/store.js";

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
async function edit(id: string, path: string, from: string, to: string, session = "A") {
  const input = { file_path: join(project, path), old_string: from, new_string: to };
  await handle({ hook_event_name: "PreToolUse", ...base(session), tool_name: "Edit", tool_use_id: id, tool_input: input }, env);
  write(path, read(path).replace(from, to));
  await handle({ hook_event_name: "PostToolUse", ...base(session), tool_name: "Edit", tool_use_id: id, tool_input: input, tool_response: {} }, env);
}
const visual = async (...args: string[]) => {
  const config = loadConfig(project, env);
  const cmd = await extensionCommand(config, "visual");
  const out: string[] = [];
  const code = await cmd!.run(args, { project, root: root(), config, print: (l) => out.push(l) });
  return { code, text: out.join("\n") };
};
function settings(visualSettings: object = {}): void {
  writeFileSync(
    join(project, ".sieve", "config", "settings.json"),
    JSON.stringify({ extensions: { visual: { enabled: true } }, visual: { screens: [{ name: "home", url: "http://127.0.0.1:1/", code: ["src/**"], data: ["data/orders.json"] }], viewports: [{ width: 600, height: 400 }], ...visualSettings } }),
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
const SIDE = 'export function Side() {\n  return <aside className="side">Side notes</aside>;\n}\n';
const EARLY = "2020-01-01T00:00:00.000Z";

const region = (path: string, box: [number, number, number, number], extra: Partial<Region> = {}): Region => ({ path, tag: path.split("/").pop()!.replace(/\[\d+\]$/, ""), box, styles: { display: "block", color: "rgb(0, 0, 0)" }, ...extra });
const regions = (o: { footer?: string; aside?: string } = {}): Region[] => [
  region("html", [0, 0, 600, 400]),
  region("html/body", [0, 0, 600, 400]),
  region("html/body/header", [0, 0, 600, 60], { source: "src/ui.tsx:3:5", source_by: "build", cls: "top" }),
  region("html/body/header/h1", [10, 10, 300, 40], { role: "heading", text: "Orders", source: "src/ui.tsx:4:7", source_by: "build" }),
  region("html/body/aside", [0, 70, 200, 200], { text: o.aside ?? "Side notes", source: "src/side.tsx:2:10", source_by: "build", cls: "side" }),
  region("html/body/footer", [0, 360, 600, 40], { text: o.footer ?? "Made here", source: "src/ui.tsx:10:10", source_by: "build", cls: "foot" }),
];
function capture(id: string, list: Region[], at = new Date().toISOString(), image: string | null = null): Capture {
  const c: Capture = {
    v: 1,
    id,
    at,
    screen: "home",
    url: "http://127.0.0.1:1/",
    image,
    image_bytes: image ? 10 : 0,
    regions: list.length,
    regions_outside: 0,
    masks: { applied: 0, unmatched: [] },
    context: {
      checkout: project.replace(/\\/g, "/"),
      commit: head(),
      uncommitted: null,
      data: [],
      state: { steps: "x", user: null },
      viewport: { width: 600, height: 400, scale: 1 },
      color_scheme: "dark",
      renderer: { browser: "Chrome/1", headless: true, platform: "win32", fonts: "f" },
      steadiers: { animations: "observed", transitions: "observed", clock: "not controlled", remote: "not controlled" },
    },
  };
  putCapture(root(), c, list);
  return c;
}
const idIn = (cap: string, key: string) => idsFor(root(), "home", "600x400@1", readCaptures(root()).captures).ids[cap]![key]!;

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-visual-records-"));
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
  write("data/orders.json", '[{"id": 1}]\n');
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
});
afterEach(() => rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

// ------------------------------------------------------------------------------------------ the event log

describe("the event log (§14): append-only, schema-checked, each event with its capture, commit and region ids", () => {
  it("records the capture, each changed region with the origins that changed and their levels, and the change no origin explains", async () => {
    capture("cap-00000001", regions(), EARLY);
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    const cap2 = capture("cap-00000002", regions({ footer: "Made by us", aside: "Other notes" }));
    const got = afterCapture(loadConfig(project, env), project, root(), cap2);
    const footer = idIn("cap-00000002", "html/body/footer");
    const aside = idIn("cap-00000002", "html/body/aside");
    expect(got.unexplained).toEqual([aside]);
    const { events, bad } = readEvents(root());
    expect(bad).toEqual([]);
    expect(events.map((e) => [e.kind, e.regions.join(",")])).toEqual([
      ["capture", ""],
      ["region_changed", aside],
      ["region_unexplained", aside],
      ["region_changed", footer],
    ]);
    const f = events.find((e) => e.kind === "region_changed" && e.regions[0] === footer)!;
    expect(f).toMatchObject({ capture: "cap-00000002", from: "cap-00000001", commit: head(), screen: "home", viewport: "600x400@1" });
    expect(f.detail.origins).toEqual([{ origin: { kind: "code", file: "src/ui.tsx" }, level: "dependency traced" }]);
    expect(f.detail.explained).toBe(true);
    const a = events.find((e) => e.kind === "region_changed" && e.regions[0] === aside)!;
    expect(a.detail.origins).toEqual([{ origin: { kind: "code", file: "src/ui.tsx" }, level: "co-changed" }]);
  });

  it("refuses a malformed event, and reports bad lines on reading without using them", () => {
    expect(() => logEvents(root(), [{ v: 1, at: "now", kind: "nonsense", screen: null, viewport: null, capture: null, commit: null, regions: ["x"], detail: {} } as never])).toThrow(/at is not a time.*kind nonsense.*regions must be/);
    logEvents(root(), [{ v: 1, at: new Date().toISOString(), kind: "capture", screen: "home", viewport: "600x400@1", capture: "cap-1", commit: null, regions: [], detail: {} }]);
    writeFileSync(join(root(), "visual", "events.jsonl"), `${readFileSync(join(root(), "visual", "events.jsonl"), "utf8")}{"v":1}\nnot json\n`);
    const { events, bad } = readEvents(root());
    expect(events).toHaveLength(1);
    expect(bad).toHaveLength(2);
  });

  it("records an origin feeding regions as changed from the change record, before any capture, once per change", async () => {
    capture("cap-00000001", regions(), EARLY);
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    await edit("e2", "data/orders.json", '"id": 1', '"id": 2');
    const config = loadConfig(project, env);
    const written = originsChanged(config, project, root(), readChanges(root()));
    const code = written.find((e) => e.detail.origin && (e.detail.origin as { file?: string }).file === "src/ui.tsx")!;
    expect(code).toMatchObject({ kind: "origin_changed", capture: "cap-00000001", change: "e1", commit: head() });
    expect(code.regions.sort()).toEqual(["html/body/header", "html/body/header/h1", "html/body/footer"].map((k) => idIn("cap-00000001", k)).sort());
    const data = written.find((e) => (e.detail.origin as { kind: string }).kind === "data")!;
    expect(data).toMatchObject({ screen: "home", change: "e2", regions: [], detail: { origin: { kind: "data", source: "data/orders.json" } } });
    expect(originsChanged(config, project, root(), readChanges(root()))).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------ the record query

describe("`sieve visual record <region>` and the answer visual.record (§14)", () => {
  it("answers with the approved appearance (none on record), the decisions governing it, its history with earlier regressions, and its origins with their levels", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "The side notes stay as they are", status: "current" }]);
    capture("cap-00000001", regions(), EARLY);
    const aside = idIn("cap-00000001", "html/body/aside");
    expect((await visual("govern", "d-0a1b2c3d", aside)).code).toBe(0);
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    afterCapture(loadConfig(project, env), project, root(), capture("cap-00000002", regions({ footer: "Made by us", aside: "Other notes" })));
    await edit("e2", "src/side.tsx", "Side notes", "Side words");
    afterCapture(loadConfig(project, env), project, root(), capture("cap-00000003", regions({ footer: "Made by us", aside: "Side words" })));
    const { code, text } = await visual("record", aside);
    expect(code, text).toBe(0);
    expect(text).toMatch(new RegExp(`^${aside}: aside "Side words" on home 600x400@1, last seen in capture cap-00000003`));
    expect(text).toMatch(/Approved appearance: none on record \(no reference covers this region\)/);
    expect(text).toMatch(/Decisions governing it:\n {2}- decision d-0a1b2c3d "The side notes stay as they are" \(current\)/);
    expect(text).toMatch(/Change history \(observed\), 2 changes, 1 earlier regression:/);
    expect(text).toMatch(/cap-00000001 to cap-00000002 .*text "Side notes" to "Other notes".*REGRESSION: no origin feeding it changed/);
    expect(text).toMatch(/cap-00000002 to cap-00000003 .*text "Other notes" to "Side words".*src\/side\.tsx \(code\): dependency traced/);
    expect(text).toMatch(/Origins:\n {2}- traced: src\/side\.tsx:2 \(written by the build step\)/);
    expect(text).toMatch(/causally demonstrated: never shown here \(that needs a controlled reproduction, which isn't run\)/);
    const ans = answers["visual.record"]!(loadConfig(project, env), root(), { region: aside, project }) as {
      region: { id: string } | null;
      approved: { status: string };
      decisions: { id: string }[];
      history: { regression: boolean }[];
      origins: { ties: { strength: string }[] };
    };
    expect(ans.region!.id).toBe(aside);
    expect(ans.approved.status).toBe("none on record");
    expect(ans.decisions.map((d) => d.id)).toEqual(["d-0a1b2c3d"]);
    expect(ans.history.map((h) => h.regression)).toEqual([true, false]);
    expect(ans.origins.ties).toEqual([expect.objectContaining({ strength: "traced", file: "src/side.tsx", line: 2 })]);
  });

  it("says so for a region no capture has", async () => {
    capture("cap-00000001", regions(), EARLY);
    const { code, text } = await visual("record", "vr-00000000");
    expect(code).toBe(1);
    expect(text).toMatch(/no capture on record has region vr-00000000/);
    expect((answers["visual.record"]!(loadConfig(project, env), root(), { region: "vr-00000000" }) as { region: unknown }).region).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------ retention

describe("retention (§16): image bytes apart from records, `visual.keep_images`, `sieve visual clean`", () => {
  const img = (n: number) => putImage(root(), Buffer.from(`fake png bytes ${n}`));

  it("keeps every image by default, and `clean` removes nothing and says why", async () => {
    capture("cap-00000001", regions(), "2026-11-20T00:00:00.000Z", img(1));
    capture("cap-00000002", regions(), "2026-11-21T00:00:00.000Z", img(2));
    const { code, text } = await visual("clean");
    expect(code, text).toBe(0);
    expect(text).toMatch(/visual\.keep_images isn't set: every image is kept \(2 images\)\. Nothing removed\./);
    for (const c of readCaptures(root()).captures) expect(existsSync(imagePath(root(), c.image!))).toBe(true);
  });

  it("deletes older image bytes past keep_images per screen and viewport, keeps cited and shared ones, and never deletes a record", async () => {
    settings({ keep_images: 1 });
    capture("cap-00000001", regions(), "2026-11-20T00:00:00.000Z", img(1));
    capture("cap-00000002", regions(), "2026-11-21T00:00:00.000Z", img(2));
    capture("cap-00000003", regions(), "2026-11-22T00:00:00.000Z", img(3));
    capture("cap-00000004", regions(), "2026-11-23T00:00:00.000Z", img(5)); // the same bytes as cap-00000005, which is kept
    capture("cap-00000005", regions(), "2026-11-24T00:00:00.000Z", img(5));
    cite(root(), "cap-00000002", "reference", "ref-fake0001 approves it");
    const records = readFileSync(join(root(), "visual", "captures.jsonl"), "utf8");
    const { code, text } = await visual("clean");
    expect(code, text).toBe(0);
    expect(text).toMatch(/Removed the images of 2 captures \(2 images, 32 bytes\): cap-00000001, cap-00000003/);
    expect(text).toMatch(/Kept, cited: cap-00000002 \(reference: ref-fake0001 approves it\)/);
    expect(text).toMatch(/Kept, the same bytes as a kept capture: cap-00000004/);
    const caps = readCaptures(root()).captures;
    expect(caps).toHaveLength(5);
    const gone = caps.filter((c) => c.image_removed).map((c) => c.id);
    expect(gone).toEqual(["cap-00000001", "cap-00000003"]);
    for (const c of caps) expect(existsSync(imagePath(root(), c.image!))).toBe(!gone.includes(c.id));
    expect(readFileSync(join(root(), "visual", "captures.jsonl"), "utf8")).toBe(records);
    expect(existsSync(join(root(), "visual", "captures", "cap-00000001.json"))).toBe(true);
    expect((await visual("captures")).text).toMatch(/cap-00000001 .* \(image removed \d{4}-\d{2}-\d{2}/);
    expect((await visual("clean")).text).toMatch(/Nothing removed/);
  });

  it("keeps the capture a passing visual done-claim rested on (the claim cites it)", async () => {
    settings({ keep_images: 1 });
    capture("cap-00000001", regions(), EARLY, img(1));
    await edit("e1", "src/ui.tsx", "Made here", "Made by us");
    capture("cap-00000002", regions({ footer: "Made by us" }), new Date().toISOString(), img(2));
    const found = answers["done.claims"]!(loadConfig(project, env), root(), { session: "A", folder: join(root(), "A"), project, transcript_path: transcript, claims: [{ sentence: "The footer looks right.", kinds: ["visual"] }] });
    expect(found).toEqual([]);
    capture("cap-00000003", regions({ footer: "Made by us" }), new Date(Date.now() + 1000).toISOString(), img(3));
    const { text } = await visual("clean");
    expect(text).toMatch(/Kept, cited: cap-00000002 \(claim: The footer looks right\.\)/);
    expect(readCaptures(root()).captures.filter((c) => c.image_removed).map((c) => c.id)).toEqual(["cap-00000001"]);
  });
});

// ------------------------------------------------------------------------------------------ automatic capture at Stop

const browser = findBrowser("");
describe.skipIf(!browser)("automatic capture at Stop (§4 'On stop'): screens whose drawing code changed in the turn", () => {
  let server: Server;
  let url: string;

  beforeEach(async () => {
    write("src/page.html", "<!doctype html><html><body><h1>Orders</h1><footer>Made here</footer></body></html>\n");
    git("add", "-A");
    git("commit", "-q", "-m", "page");
    server = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(read("src/page.html")));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  });
  afterEach(() => new Promise<void>((r) => server.close(() => r())));

  const screens = (extra: object[] = []) => [{ name: "home", url, code: ["src/**"] }, ...extra];
  const prompt = (text: string) => handle({ hook_event_name: "UserPromptSubmit", ...base(), prompt: text } as never, env);
  const stop = () => handle({ hook_event_name: "Stop", ...base(), last_assistant_message: "Reworded the footer." } as never, env, undefined, { background: true });

  it("captures the changed screen, diffs it against the last comparable capture, logs it, and reports it on the next prompt", async () => {
    settings({ auto_capture: true, screens: screens([{ name: "private", url, code: ["src/**"], real_data: true }, { name: "other", url, code: ["lib/**"] }]), viewports: [{ width: 400, height: 300 }] });
    expect((await visual("capture", "home")).code).toBe(0);
    await prompt("Reword the footer.");
    await edit("e1", "src/page.html", "Made here", "Made by us");
    const out = await stop();
    expect(String(out.systemMessage ?? "")).not.toMatch(/failed/);
    const caps = readCaptures(root()).captures;
    expect(caps.map((c) => c.screen)).toEqual(["home", "home"]);
    const { events } = readEvents(root());
    expect(events.filter((e) => e.kind === "capture").map((e) => e.capture)).toEqual(caps.map((c) => c.id));
    expect(events.some((e) => e.kind === "region_changed" && e.capture === caps[1]!.id)).toBe(true);
    const next = await prompt("Thanks.");
    const said = String((next.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
    expect(said).toMatch(new RegExp(`Sieve \\(visual\\): captured home 400x300 automatically after this turn's change to src/page\\.html \\(capture ${caps[1]!.id}\\)`));
    expect(said).toMatch(new RegExp(`against ${caps[0]!.id} \\(comparable\\): \\d+ regions? changed`));
    expect(said).toMatch(/text "Made here" to "Made by us"/);
    // Brief (found live 2026-11-26: 18 lines for one edit, html, body and every div around it): only the innermost
    // changed regions are listed; the regions holding them changed because they hold them.
    expect(said).not.toMatch(/^ +vr-\S+ (html|body):/m);
    expect(said).toMatch(/`sieve visual diff home` shows all/);
    expect(said).toMatch(/Not captured automatically \(they show real data\): private/);
    // The owner gets one line per screen, not the regions.
    expect(String(next.systemMessage ?? "")).toMatch(/captured home 400x300 automatically/);
    expect(String(next.systemMessage ?? "")).not.toMatch(/vr-/);
    // Said once.
    const again = await prompt("And?");
    expect(String((again.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "")).not.toMatch(/automatically/);
  }, 90000);

  // Found live 2026-11-26: a helper's edits in its own worktree had the main session capture every screen at Stop, and
  // report only what the running app's data changed meanwhile.
  it("doesn't capture for a sub-agent's edit (its own turn), but still logs the origin change", async () => {
    settings({ auto_capture: true, screens: screens(), viewports: [{ width: 400, height: 300 }] });
    expect((await visual("capture", "home")).code).toBe(0);
    await prompt("Have a helper reword the footer.");
    const input = { file_path: join(project, "src/page.html"), old_string: "Made here", new_string: "Made by us" };
    const who = { agent_id: "helper1", agent_type: "general-purpose" };
    await handle({ hook_event_name: "PreToolUse", ...base(), ...who, tool_name: "Edit", tool_use_id: "s1", tool_input: input } as never, env);
    write("src/page.html", read("src/page.html").replace("Made here", "Made by us"));
    await handle({ hook_event_name: "PostToolUse", ...base(), ...who, tool_name: "Edit", tool_use_id: "s1", tool_input: input, tool_response: {} } as never, env);
    expect(readChanges(root()).find((c) => c.id === "s1")?.agent?.id).toBe("helper1");
    await stop();
    expect(readCaptures(root()).captures).toHaveLength(1);
    expect(readEvents(root()).events.filter((e) => e.kind === "origin_changed").map((e) => e.change)).toEqual(["s1"]);
  }, 90000);

  it("doesn't capture for an edit made in another checkout (a git worktree), which the declared screens don't show", async () => {
    settings({ auto_capture: true, screens: screens(), viewports: [{ width: 400, height: 300 }] });
    expect((await visual("capture", "home")).code).toBe(0);
    const tree = join(project, "temp", "wt");
    git("worktree", "add", "-q", "-b", "work", tree);
    const there = join(tree, "proj", "src", "page.html");
    await prompt("Reword the footer in the worktree.");
    const input = { file_path: there, old_string: "Made here", new_string: "Made by us" };
    await handle({ hook_event_name: "PreToolUse", ...base(), tool_name: "Edit", tool_use_id: "w1", tool_input: input } as never, env);
    writeFileSync(there, readFileSync(there, "utf8").replace("Made here", "Made by us"));
    await handle({ hook_event_name: "PostToolUse", ...base(), tool_name: "Edit", tool_use_id: "w1", tool_input: input, tool_response: {} } as never, env);
    expect(readChanges(root()).find((c) => c.id === "w1")?.checkout).toBeTruthy();
    await stop();
    expect(readCaptures(root()).captures).toHaveLength(1);
    const next = await prompt("Thanks.");
    expect(String((next.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "")).not.toMatch(/automatically/);
  }, 90000);

  it("captures nothing while visual.auto_capture is off (the default), but still logs the origin change", async () => {
    settings({ screens: screens(), viewports: [{ width: 400, height: 300 }] });
    expect((await visual("capture", "home")).code).toBe(0);
    await prompt("Reword the footer.");
    await edit("e1", "src/page.html", "Made here", "Made by us");
    await stop();
    expect(readCaptures(root()).captures).toHaveLength(1);
    expect(readEvents(root()).events.filter((e) => e.kind === "origin_changed").map((e) => e.change)).toEqual(["e1"]);
  }, 90000);
});
