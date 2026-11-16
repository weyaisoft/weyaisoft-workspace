// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0036 REQ-0037 REQ-0071 REQ-0086 ARC-0024 ARC-0025 IMP-0024 TST-0037
// The phase 1 gate (TST-0037). Node built-ins only.
//
//   pnpm check:repo    prove the gate stops at a broken step on its fixtures, then run every phase 1 check on this commit,
//                      one after another, and stop at the first one that fails
//
// The steps, in order: build, lint, check:lint, check:packed, check:docs, check:links, check:deps, the export surface check,
// check:snippets, check:schema, check:versions, the core, convex, react, server and nextjs suites, each example's typecheck
// and test scripts (the Convex example's, the server example's, then the Next.js example's), test:local-backend, test:browser, each example's build
// (check:public reads every example's client bundle), and check:public last. The gate stops at the first failing step,
// names it and exits 1; the steps after it do not start. When every step passes it appends the versions it ran on to
// docs/tested-versions.json, the record docs/supported-versions.md is checked against and the release's step 4 reads. It
// records a run only from a clean tree: nothing uncommitted or untracked under this folder at the start or at the end,
// and the same HEAD at both (review 21 A2, Q7), so the commit it names is what ran. A run on any other tree still runs
// every step and gives the gate's own result; it is only not recorded, and the gate says why.
//
// Each step runs hidden, with this process's output. A step that is a package script runs through pnpm's own script, which
// pnpm gives its children as npm_execpath, so the gate is run through pnpm (pnpm check:repo).
//
// The fixtures under scripts/fixtures/gate each hold a steps.json (the steps to run, each a Node script of the fixture) and
// the outcome the gate must give: which steps ran, and where it stopped. The self-test also checks that every check:* script
// in package.json, check:repo aside, is a step, so a check added there cannot be left out of the gate.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "gate");
// Every example, each with the label its steps are named by; checkStepList refuses an example folder left out.
const EXAMPLES = [
  { name: "evo-auth-example-tanstack-convex", label: "Convex example" },
  { name: "evo-auth-example-tanstack-server", label: "server example" },
  { name: "evo-auth-example-nextjs-server", label: "Next.js example" },
  { name: "evo-auth-example-nextjs-convex", label: "Next.js Convex example", buildEnv: nextConvexAddresses },
];

// next build loads the Next.js Convex example's lib/auth.ts, which reads the deployment's two addresses. The gate builds
// the example only so check:public can scan its client bundle, so when neither variable is set and the example has no
// .env file to give them, its build gets the local backend's default addresses. Values from the shell or a .env file win.
function nextConvexAddresses() {
  const names = ["NEXT_PUBLIC_CONVEX_URL", "CONVEX_SITE_URL"];
  const folder = join(root, "examples", "nextjs-convex");
  const given = names.some((name) => process.env[name] !== undefined) || [".env", ".env.local", ".env.production", ".env.production.local"].some((file) => existsSync(join(folder, file)));
  return given ? undefined : { NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210", CONVEX_SITE_URL: "http://127.0.0.1:3211" };
}

// Each fixture: directory name, whether the gate passes, the steps that run, and where it stops (null when it passes).
const FIXTURES = [
  ["all-pass", { ok: true, ran: ["first", "second", "third"], stoppedAt: null }],
  ["broken-middle", { ok: false, ran: ["first", "broken"], stoppedAt: "broken" }],
  ["broken-first", { ok: false, ran: ["broken"], stoppedAt: "broken" }],
  ["placeholder-last", { ok: false, ran: ["first", "second", "check:public"], stoppedAt: "check:public" }],
  ["missing-script", { ok: false, ran: ["first", "absent"], stoppedAt: "absent" }],
];
const RECORD_CASES = "record-cases.json";

// The command that runs a package script: pnpm's own script under this Node. Null when the gate was not started by pnpm.
function pnpmScript() {
  const path = process.env["npm_execpath"];
  return path !== undefined && /pnpm\.c?js$/.test(path) && existsSync(path) ? path : null;
}

function realSteps(pnpm) {
  const script = (name) => ({ name, command: process.execPath, args: [pnpm, "run", name] });
  const filtered = (name) =>
    EXAMPLES.map((example) => ({
      name: `${name} (${example.label})`,
      command: process.execPath,
      args: [pnpm, "--filter", example.name, "run", name],
      env: name === "build" ? example.buildEnv?.() : undefined,
    }));
  return [
    script("build"),
    script("lint"),
    script("check:lint"),
    script("check:packed"),
    script("check:docs"),
    script("check:links"),
    script("check:deps"),
    { name: "check:exports", command: process.execPath, args: [join(root, "tests", "acceptance", "exports", "check-exports.mjs")] },
    script("check:snippets"),
    script("check:schema"),
    script("check:versions"),
    script("test:core"),
    script("test:convex"),
    script("test:react"),
    script("test:server"),
    script("test:nextjs"),
    ...filtered("typecheck"),
    ...filtered("test"),
    script("test:local-backend"),
    script("test:browser"),
    // check:public scans the built client bundles (the packages' dist folders from the first step, and each example's own
    // build), so the examples are built right before it. The builds run after the browser suite, whose scratch copies of
    // the examples live under the examples' dist folders.
    ...filtered("build"),
    script("check:public"),
  ];
}

// Runs the steps one after another and stops at the first that does not exit 0. Returns what ran and where it stopped.
function runSteps(steps, { cwd, log, stdio = "inherit" }) {
  const ran = [];
  for (const [index, step] of steps.entries()) {
    log(`\n[gate] step ${index + 1} of ${steps.length}: ${step.name}`);
    const started = Date.now();
    ran.push(step.name);
    const env = step.env === undefined ? process.env : { ...process.env, ...step.env };
    const result = spawnSync(step.command, step.args, { cwd, env, stdio, windowsHide: true, shell: false });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (result.error !== undefined || result.status !== 0) {
      const why = result.error !== undefined ? result.error.message : `exit code ${String(result.status)}`;
      log(`[gate] step ${index + 1} of ${steps.length}: ${step.name} FAILED (${why}) after ${seconds} s`);
      return { ok: false, ran, stoppedAt: step.name };
    }
    log(`[gate] step ${index + 1} of ${steps.length}: ${step.name} passed in ${seconds} s`);
  }
  return { ok: true, ran, stoppedAt: null };
}

// ---- the fixtures ----

// The record rule's cases (scripts/fixtures/gate/record-cases.json): each a tree state before and after a passing run, and
// the text its refusal must hold (null: recorded).
function checkRecordCases() {
  const cases = JSON.parse(readFileSync(join(fixtureRoot, RECORD_CASES), "utf8"));
  for (const { name, before, after, refusal } of cases) {
    const found = recordRefusal(before, after);
    const ok = refusal === null ? found === null : found !== null && found.includes(refusal);
    if (!ok) {
      console.log(`  FAIL record case ${name}: ${found === null ? "the run is recorded" : `refused: ${found}`}; it must be ${refusal === null ? "recorded" : `refused with "${refusal}"`}`);
      return false;
    }
    console.log(`  ok   record case ${name}: ${found === null ? "recorded" : `not recorded: ${found}`}`);
  }
  return true;
}

function checkFixtures() {
  let ok = true;
  const known = new Set([...FIXTURES.map(([name]) => name), RECORD_CASES]);
  for (const entry of readdirSync(fixtureRoot)) {
    if (!known.has(entry)) {
      console.log(`  FAIL fixture ${entry}: it is not listed in this script`);
      ok = false;
    }
  }
  if (!ok) return false;
  for (const [name, expected] of FIXTURES) {
    const directory = join(fixtureRoot, name);
    const plan = JSON.parse(readFileSync(join(directory, "steps.json"), "utf8"));
    const steps = plan.steps.map((step) => ({ name: step.name, command: process.execPath, args: [join(directory, step.script)] }));
    const lines = [];
    // The fixture's own output is not shown: only what the gate did.
    const result = runSteps(steps, { cwd: directory, log: (line) => lines.push(line), stdio: "ignore" });
    const sameRan = result.ran.join() === expected.ran.join();
    if (result.ok !== expected.ok || result.stoppedAt !== expected.stoppedAt || !sameRan) {
      console.log(`  FAIL fixture ${name}: the gate ran ${result.ran.join(", ") || "nothing"} and ${result.ok ? "passed" : `stopped at ${String(result.stoppedAt)}`}; it must run ${expected.ran.join(", ")} and ${expected.ok ? "pass" : `stop at ${String(expected.stoppedAt)}`}`);
      return false;
    }
    console.log(`  ok   fixture ${name}: ${result.ok ? `passed all ${result.ran.length} steps` : `ran ${result.ran.join(", ")} and stopped at ${String(result.stoppedAt)}, as it must`}`);
  }
  return true;
}

// Every check:* package script but check:repo itself must be a step of the gate, and every example's typecheck, test and
// build must be steps too.
function checkStepList() {
  const examples = readdirSync(join(root, "examples"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, "examples", entry.name, "package.json")))
    .map((entry) => JSON.parse(readFileSync(join(root, "examples", entry.name, "package.json"), "utf8")).name);
  const listed = new Set(EXAMPLES.map((example) => example.name));
  const unlisted = examples.filter((name) => !listed.has(name));
  if (unlisted.length > 0) {
    console.log(`  FAIL the gate's steps leave out the example ${unlisted.join(", ")}, which examples/ holds`);
    return false;
  }
  console.log("  ok   every example in examples/ is typechecked, tested and built by the gate");
  const scripts = Object.keys(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts ?? {});
  const steps = new Set(realSteps("pnpm").map((step) => step.name));
  const missing = scripts.filter((name) => name.startsWith("check:") && name !== "check:repo" && !steps.has(name));
  if (missing.length > 0) {
    console.log(`  FAIL the gate's steps leave out ${missing.join(", ")}, which package.json defines`);
    return false;
  }
  console.log("  ok   every check:* script in package.json is a step of the gate");
  return true;
}

// ---- the record of a passing run ----

function readVersion(from, packageName) {
  try {
    const manifest = createRequire(join(from, "package.json")).resolve(`${packageName}/package.json`);
    return String(JSON.parse(readFileSync(manifest, "utf8")).version);
  } catch {
    return null;
  }
}

function browserVersion(name) {
  const playwright = createRequire(join(root, "package.json")).resolve("@playwright/test/package.json");
  const core = createRequire(playwright).resolve("playwright-core/package.json");
  const browsers = JSON.parse(readFileSync(join(dirname(core), "browsers.json"), "utf8")).browsers;
  return browsers.find((browser) => browser.name === name)?.browserVersion ?? null;
}

// HEAD and whether this folder's tree is clean (nothing uncommitted, nothing untracked that git does not ignore).
function treeState() {
  const run = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true });
  const head = run(["rev-parse", "HEAD"]);
  const status = run(["status", "--porcelain", "--untracked-files=all", "--", "."]);
  return {
    head: head.status === 0 ? head.stdout.trim() : null,
    clean: status.status === 0 && status.stdout.trim() === "",
  };
}

/**
 * Why a passing run is not recorded, or null (review 21 A2, Q7): a run is recorded only from a clean tree, the same at the
 * start and at the end, so the commit it names is exactly what ran. Pure: the caller reads git before and after.
 */
function recordRefusal(before, after) {
  if (before.head === null || after.head === null) return "git names no commit";
  if (!before.clean) return "the tree had uncommitted or untracked changes when the run started, so no commit is what ran; commit them and run it again";
  if (!after.clean) return "the tree changed during the run (uncommitted or untracked changes at its end)";
  if (before.head !== after.head) return `HEAD moved during the run, from ${before.head.slice(0, 12)} to ${after.head.slice(0, 12)}`;
  return null;
}

// Appends this run to docs/tested-versions.json: the commit, the date and the version of each product it ran on. `before`
// is the tree as the run started; the run is recorded only when recordRefusal finds nothing.
function recordRun(pnpm, before) {
  const refusal = recordRefusal(before, treeState());
  if (refusal !== null) {
    console.log(`[gate] every step passed, but the run is not recorded: ${refusal}`);
    return false;
  }
  const commit = before.head;
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const manifest = JSON.parse(readFileSync(join(dirname(pnpm), "..", "package.json"), "utf8"));
  const versions = {
    node: process.versions.node,
    pnpm: String(manifest.version),
    convex: readVersion(join(root, "packages", "convex"), "convex"),
    react: readVersion(join(root, "packages", "react"), "react"),
    "tanstack-start": readVersion(join(root, "examples", "tanstack-convex"), "@tanstack/react-start"),
    chromium: browserVersion("chromium"),
    firefox: browserVersion("firefox"),
    webkit: browserVersion("webkit"),
  };
  const missing = Object.entries(versions).filter(([, version]) => version === null || !/^\S{1,64}$/.test(version));
  if (!/^[0-9a-f]{40}$/.test(commit) || missing.length > 0) {
    console.log(`[gate] every step passed, but the run is not recorded: ${missing.length > 0 ? `no version for ${missing.map(([name]) => name).join(", ")}` : "no commit"}`);
    return false;
  }
  const path = join(root, "docs", "tested-versions.json");
  const record = JSON.parse(readFileSync(path, "utf8"));
  const sameRun = (run) => run.commit === commit && JSON.stringify(run.versions) === JSON.stringify(versions);
  if (!record.runs.some(sameRun)) {
    record.runs.push({ commit, date, versions });
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
  }
  console.log(`[gate] recorded the run in docs/tested-versions.json: ${commit.slice(0, 12)} on ${date}, ${Object.entries(versions).map(([name, version]) => `${name} ${version}`).join(", ")}`);
  return true;
}

function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  const selfTestOnly = args.length === 1 && args[0] === "--self-test";
  if (args.length > 0 && !selfTestOnly) {
    console.error(`run-gate: unknown argument ${args.join(" ")}; the only option is --self-test`);
    return 1;
  }
  console.log("[gate] the gate stops at a broken step (fixtures):");
  if (!checkFixtures() || !checkStepList()) return 1;
  console.log("[gate] a passing run is recorded only from a clean tree (record cases):");
  if (!checkRecordCases()) return 1;
  if (selfTestOnly) {
    console.log("[gate] the gate behaved as required on every fixture");
    return 0;
  }
  const pnpm = pnpmScript();
  if (pnpm === null) {
    console.error("run-gate: run the gate through pnpm (pnpm check:repo): its steps are package scripts, and pnpm gives the gate the path of its own script in npm_execpath");
    return 1;
  }
  const steps = realSteps(pnpm);
  const before = treeState();
  if (!before.clean) console.log("[gate] the tree has uncommitted or untracked changes: the steps run, but a passing run will not be recorded");
  const started = Date.now();
  const result = runSteps(steps, { cwd: root, log: (line) => console.log(line) });
  const minutes = ((Date.now() - started) / 60000).toFixed(1);
  if (!result.ok) {
    console.error(`\n[gate] FAILED at ${String(result.stoppedAt)} after ${result.ran.length} of ${steps.length} steps (${minutes} min); the steps after it did not run`);
    return 1;
  }
  console.log(`\n[gate] all ${steps.length} steps passed (${minutes} min)`);
  recordRun(pnpm, before);
  return 0;
}

process.exitCode = main();
