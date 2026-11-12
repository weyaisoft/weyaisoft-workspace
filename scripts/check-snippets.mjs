// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071
// Mount-snippet check (REQ-0057, TST-0069). Node built-ins and the installed TypeScript compiler only.
//
//   pnpm check:snippets    type-check every mount snippet in README.md and docs/, then run every fixture under
//                          scripts/fixtures/snippets and require its stated outcome
//
// The marker. A mount snippet is a fenced code block (``` or ~~~) whose info string is exactly
//     ts mount=<name>
// with one space between the words, no other text, and <name> one of convex, tanstack-start, next, hono, bun, deno,
// node. The first word stays `ts`, so editors still highlight the block. Any other fenced block whose info string
// contains the word "mount" in any case or spacing (`ts  mount=hono`, `ts mount = hono`, `typescript mount=hono`,
// `ts mount=Hono`, `ts mount=express`) is a near miss and fails the check, naming the file and the line, so a mistyped
// marker never skips a snippet silently. A block without that word is not a mount snippet and is not read. A fenced
// block inside a blockquote (every line starting with >) is read like any other.
//
// The type check. Each snippet is compiled on its own, in a program of its own, by the installed TypeScript compiler,
// under the repository's strict settings (tsconfig.base.json) against the built package types: @evo-auth/core,
// @evo-auth/convex and @evo-auth/react resolve through their package.json exports into packages/*/dist, so run
// `pnpm build` first. Modules that are installed in the repository (convex, TanStack Start, React) resolve to the real
// types. A framework that is not installed is declared by the stub files in scripts/fixtures/snippets/stubs/<name>/,
// copied beside the snippet when its marker names <name>; a stub holds only what its snippet uses. A snippet that
// imports a module that is neither installed nor stubbed fails, naming the module.
//
// Output. One line per file checked; the first failure exits non-zero and names the file, the snippet and the line.
// Every child process starts hidden.
//
// The temporary folder. Each run works in a folder named evo-snippets-<process id>-<six characters> directly under the
// OS temporary folder. It is removed at the end, and on SIGINT and SIGTERM (exit status 130 and 143). A hard kill cannot
// be caught, so each run starts by removing the leftovers of earlier runs: a directory directly under the OS temporary
// folder whose name has exactly that form, is not a link, and whose process id belongs to no running process. A folder
// whose process is alive is never touched, so a second run in parallel is safe. If the id was reused by an unrelated
// process, the folder is kept, which only leaves it behind. Inside a leftover, each link is unlinked as a link and
// never followed, then the folder is removed.
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { constants as osConstants, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "snippets");
const stubRoot = join(fixtureRoot, "stubs");
const TSC = join(root, "node_modules", "typescript", "lib", "tsc.js");
const WORKSPACE_PACKAGES = ["core", "convex", "react"];
const FOLDER_PREFIX = "evo-snippets-";
const FOLDER_NAME = /^evo-snippets-(\d+)-[A-Za-z0-9]{6}$/;

// The mounts, and the compiler's `types` list for each. `tanstack-start` has no fixture and no stub: the example app's
// own route becomes that page's snippet when the example is built, and the docs task adds it. Until then no snippet
// carries that marker.
const MOUNTS = new Map([
  ["convex", []],
  ["tanstack-start", []],
  ["next", ["node"]],
  ["hono", []],
  ["bun", []],
  ["deno", []],
  ["node", ["node"]],
]);
const MARKER = /^ts mount=(\S+)$/;

// Each fixture: file under scripts/fixtures/snippets, and the text every failure must contain (null: it must compile).
// A good fixture is named for the mount its one snippet marks.
const FIXTURES = [
  ["good/convex.md", null],
  ["good/next.md", null],
  ["good/hono.md", null],
  ["good/bun.md", null],
  ["good/deno.md", null],
  ["good/node.md", null],
  ["bad/wrong-arguments.md", "TS2554 Expected 2 arguments, but got 1"],
  ["bad/missing-storage.md", "TS2741 Property 'storage' is missing"],
  ["bad/unknown-module.md", 'the module "left-pad" is neither installed nor stubbed'],
  ["bad/marker-spacing.md", "looks like a mount marker"],
  ["bad/marker-unknown-name.md", "looks like a mount marker"],
  ["bad/blockquote-broken.md", "TS2554 Expected 2 arguments, but got 1"],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

// What an interrupt has to clean up: the workspace folder and the compiler process that is running.
const live = { workspace: null, child: null };

// ---- finding the snippets ----

const QUOTE = /^(?:\s*>[ \t]?)+/;

// The fenced blocks of a Markdown text: { info, line (of the opening fence, from 1), body }. A fence opened inside a
// blockquote is read with the quote marks taken off every line, so it is checked like any other.
function fencedBlocks(text) {
  const blocks = [];
  let open = null;
  text.split(/\r?\n/).forEach((raw, index) => {
    if (open === null) {
      const quote = QUOTE.exec(raw);
      const line = quote === null ? raw : raw.slice(quote[0].length);
      const fence = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence !== null && !(fence[2].startsWith("`") && fence[3].includes("`"))) {
        open = { marker: fence[2], indent: fence[1].length, info: fence[3].trim(), line: index + 1, body: [], quoted: quote !== null };
      }
      return;
    }
    const line = open.quoted ? raw.replace(QUOTE, "") : raw;
    const closing = new RegExp(`^\\s*${open.marker[0]}{${open.marker.length},}\\s*$`);
    if (closing.test(line)) {
      blocks.push(open);
      open = null;
    } else {
      const lead = /^\s*/.exec(line)[0].length;
      open.body.push(line.slice(Math.min(open.indent, lead)));
    }
  });
  if (open !== null) blocks.push(open);
  return blocks;
}

// The mount snippets of a file as { mount, line, source, number }, and the near misses as problems.
function readSnippets(path, label) {
  const snippets = [];
  const problems = [];
  for (const block of fencedBlocks(readFileSync(path, "utf8"))) {
    const marked = MARKER.exec(block.info);
    if (marked !== null && MOUNTS.has(marked[1])) {
      snippets.push({ mount: marked[1], line: block.line, source: `${block.body.join("\n")}\n`, number: snippets.length + 1 });
    } else if (/mount/i.test(block.info)) {
      problems.push(
        `${label}:${block.line}: the info string "${block.info}" looks like a mount marker but is not exactly "ts mount=<name>" ` +
          `with <name> one of ${[...MOUNTS.keys()].join(", ")}`,
      );
    }
  }
  return { snippets, problems };
}

// ---- the temporary folder ----

// Removes a folder tree without ever following a link: each link is unlinked as a link, each directory is emptied and
// then removed. It uses lstat only, so a junction or symbolic link is never entered.
function removeTree(path) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    unlinkSync(path);
    return;
  }
  for (const entry of readdirSync(path)) removeTree(join(path, entry));
  rmdirSync(path);
}

function processIsRunning(id) {
  try {
    process.kill(id, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists and belongs to someone else.
    return error.code === "EPERM";
  }
}

// Removes the leftovers of earlier runs; returns how many folders it removed. See the header for what counts as one.
function sweepLeftovers() {
  let removed = 0;
  for (const name of readdirSync(tmpdir())) {
    const named = FOLDER_NAME.exec(name);
    if (named === null) continue;
    const id = Number(named[1]);
    if (!Number.isSafeInteger(id) || id <= 0 || (id !== process.pid && processIsRunning(id))) continue;
    const path = join(tmpdir(), name);
    if (!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink()) continue;
    try {
      removeTree(path);
      removed += 1;
    } catch (error) {
      console.error(`check-snippets: could not remove the leftover folder ${path}: ${error.message}`);
    }
  }
  return removed;
}

// A temporary folder whose node_modules links to what the repository has installed and to the workspace packages, so a
// snippet resolves modules the way an app that installed them would.
function makeWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), `${FOLDER_PREFIX}${process.pid}-`));
  live.workspace = dir;
  // An app that mounts the handler is an ES module package, as this repository is.
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  const link = (name, target) => {
    const at = join(dir, "node_modules", name);
    if (existsSync(at)) return;
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(realpathSync(target), at, "junction");
  };
  for (const modules of [join(root, "node_modules"), join(root, "examples", "tanstack-convex", "node_modules"), join(root, "packages", "react", "node_modules")]) {
    if (!existsSync(modules)) continue;
    for (const entry of readdirSync(modules)) {
      if (entry.startsWith(".")) continue;
      if (entry.startsWith("@")) for (const inner of readdirSync(join(modules, entry))) link(`${entry}/${inner}`, join(modules, entry, inner));
      else link(entry, join(modules, entry));
    }
  }
  for (const name of WORKSPACE_PACKAGES) link(`@evo-auth/${name}`, join(root, "packages", name));
  return dir;
}

function removeWorkspace() {
  const dir = live.workspace;
  live.workspace = null;
  if (dir !== null && existsSync(dir)) removeTree(dir);
}

// SIGINT and SIGTERM: stop the compiler that is running, remove the folder and leave with the conventional status.
function interrupt(signal) {
  live.child?.kill();
  try {
    removeWorkspace();
  } catch (error) {
    console.error(`check-snippets: could not remove the temporary folder: ${error.message}`);
  }
  process.exit(128 + osConstants.signals[signal]);
}

// ---- the compiler ----

function requireBuilt() {
  for (const name of WORKSPACE_PACKAGES) {
    if (!existsSync(join(root, "packages", name, "dist"))) fail(`the packages are not built: run \`pnpm build\` first (packages/${name}/dist is missing)`);
  }
  if (!existsSync(TSC)) fail("the TypeScript compiler is not installed: run `pnpm install` first");
}

function listFiles(directory, prefix = "") {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const name = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...listFiles(join(directory, entry.name), name));
    else found.push(name);
  }
  return found;
}

// Runs the compiler hidden; resolves with its exit status and its output. The working folder is the repository, never the
// temporary folder, so no compiler process holds the temporary folder open.
function runCompiler(configPath) {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, [TSC, "-p", configPath, "--pretty", "false"], { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    live.child = child;
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      live.child = null;
      done({ status, output });
    });
  });
}

// Compiles one snippet in its own folder under the workspace; returns the problems, one line each, empty on success.
async function compile(snippet, label, index) {
  const directory = join(live.workspace, `snippet-${index}`);
  mkdirSync(directory);
  // The source keeps its own line numbers; the empty export makes it a module even when it imports nothing.
  writeFileSync(join(directory, "snippet.ts"), `${snippet.source}export {};\n`);
  const stubs = join(stubRoot, snippet.mount);
  const stubFiles = existsSync(stubs) ? listFiles(stubs) : [];
  if (stubFiles.length > 0) cpSync(stubs, directory, { recursive: true });
  const configPath = join(directory, "tsconfig.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      extends: join(root, "tsconfig.base.json").replaceAll("\\", "/"),
      compilerOptions: { composite: false, declaration: false, incremental: false, noEmit: true, types: MOUNTS.get(snippet.mount) },
      files: ["snippet.ts", ...stubFiles],
    }),
  );
  const { status, output } = await runCompiler(configPath);
  if (status === 0) return [];
  const problems = [];
  for (const line of output.split(/\r?\n/)) {
    const diagnostic = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line);
    if (diagnostic === null) continue;
    const [, file, row, code, message] = diagnostic;
    const absolute = resolve(root, file);
    const missing = /^Cannot find module '([^']+)'/.exec(message);
    const at = absolute === join(directory, "snippet.ts") ? `${label}:${snippet.line + Number(row)}` : `${relative(directory, absolute).replaceAll("\\", "/")}:${row}`;
    const text = missing === null ? message : `${message} (the module "${missing[1]}" is neither installed nor stubbed for mount=${snippet.mount})`;
    problems.push(`${at}: snippet ${snippet.number} (mount=${snippet.mount}): ${code} ${text}`);
  }
  if (problems.length === 0) problems.push(`${label}:${snippet.line}: snippet ${snippet.number} (mount=${snippet.mount}): the compiler failed: ${output.trim().split(/\r?\n/)[0]}`);
  return problems;
}

// ---- running ----

function report(problems) {
  for (const problem of problems) console.log(`  FAIL ${problem}`);
  return problems.length === 0;
}

// Checks every snippet of one file; returns { problems, snippets }.
async function checkFile(path, label, counter) {
  const { snippets, problems } = readSnippets(path, label);
  for (const snippet of snippets) {
    counter.next += 1;
    problems.push(...(await compile(snippet, label, counter.next)));
  }
  return { problems, snippets };
}

function markdownFiles(directory) {
  return listFiles(directory)
    .filter((name) => name.endsWith(".md"))
    .map((name) => join(directory, name));
}

async function checkRepository(counter) {
  const files = [join(root, "README.md"), ...(existsSync(join(root, "docs")) ? markdownFiles(join(root, "docs")) : [])].filter((path) => existsSync(path));
  let found = 0;
  for (const path of files) {
    const label = relative(root, path).replaceAll("\\", "/");
    const { problems, snippets } = await checkFile(path, label, counter);
    if (!report(problems)) return false;
    found += snippets.length;
    console.log(snippets.length === 0 ? `  ok   ${label}: no mount snippet` : `  ok   ${label}: ${snippets.length} mount snippet${snippets.length === 1 ? "" : "s"} compile`);
  }
  console.log(found === 0 ? "  none: README.md and docs/ hold no mount snippet yet" : `  ${found} mount snippets in ${files.length} files`);
  return true;
}

async function checkFixtures(counter) {
  const known = new Set(FIXTURES.map(([name]) => name));
  for (const folder of ["good", "bad"]) {
    for (const entry of readdirSync(join(fixtureRoot, folder))) {
      if (!known.has(`${folder}/${entry}`)) return report([`fixture ${folder}/${entry} is not listed in this script`]);
    }
  }
  for (const [name, expected] of FIXTURES) {
    const { problems, snippets } = await checkFile(join(fixtureRoot, name), name, counter);
    if (expected === null) {
      const mount = name.replace(/^good\/|\.md$/g, "");
      if (snippets.length !== 1 || snippets[0].mount !== mount) {
        return report([`fixture ${name} must hold exactly one snippet marked mount=${mount}, and holds ${snippets.map((snippet) => snippet.mount).join(", ") || "none"}`]);
      }
      if (!report(problems)) return false;
      console.log(`  ok   fixture ${name} compiles (mount=${mount})`);
    } else {
      // Every problem must be the stated one: a fixture that also fails for another reason is not proving its own.
      if (problems.length === 0 || !problems.every((problem) => problem.includes(expected))) {
        return report([`fixture ${name} did not fail only with "${expected}"; it ${problems.length === 0 ? "passed" : `failed with ${problems.join("; ")}`}`]);
      }
      console.log(`  ok   fixture ${name} fails: ${problems[0]}`);
    }
  }
  return true;
}

async function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  try {
    if (args.length > 0) fail(`unknown argument ${args.join(" ")}; this check takes none`);
    requireBuilt();
    const swept = sweepLeftovers();
    if (swept > 0) console.log(`check-snippets: removed ${swept} leftover temporary folder${swept === 1 ? "" : "s"} from earlier runs`);
    process.once("SIGINT", () => interrupt("SIGINT"));
    process.once("SIGTERM", () => interrupt("SIGTERM"));
    makeWorkspace();
    const counter = { next: 0 };
    console.log("Mount snippets in README.md and docs/:");
    if (!(await checkRepository(counter))) return 1;
    console.log("Fixtures (each must behave as stated):");
    if (!(await checkFixtures(counter))) return 1;
    console.log("check-snippets: the documented snippets and every fixture behaved as required");
    return 0;
  } catch (error) {
    console.error(error instanceof CheckError ? `check-snippets: ${error.message}` : (error?.stack ?? String(error)));
    return 1;
  } finally {
    removeWorkspace();
  }
}

process.exitCode = await main();
