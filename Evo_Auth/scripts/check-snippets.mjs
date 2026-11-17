// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071
// Mount-snippet check (REQ-0057, TST-0069). Node built-ins and the installed TypeScript compiler only.
//
//   pnpm check:snippets    type-check every mount snippet in README.md, docs/ and packages/*/README.md, then run every fixture under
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
// The app marker. A guide whose snippets are the files of one app (docs/nextjs.md: the auth module, the proxy, the route
// handlers, the layout) marks each file's block with
//     ts mount=next-app file=<path>        or        tsx mount=next-app file=<path>
// where <path> is the file's path in the app, relative, with no . or .. segment and no backslash, ending in .ts for ts
// and .tsx for tsx. All the next-app blocks of one Markdown file are compiled together, each at its path, as one Next.js
// App Router app: the compiler settings a Next.js app has (module esnext, moduleResolution bundler, jsx react-jsx) and
// the next-env.d.ts it has, against the installed next and the built @evo-auth packages, so a file may import another by
// its relative path. A next-app block without file=, with a path that breaks those rules, or with a path another block
// of the same file already uses, fails the check. A React Router guide (docs/react-router.md) marks its files the same
// way with mount=react-router-app: they are compiled together as one React Router framework-mode app, with the same
// compiler settings, Vite's client types (vite-env.d.ts) in place of next-env.d.ts, and the installed react-router,
// @react-router/*, express and vite.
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
// OS temporary folder. It is removed at the end, and on SIGINT and SIGTERM (exit status 130 and 143).
//
// What removes a folder. One call, rmSync(path, { recursive: true, force: true }), never a walk of our own. It removes a
// link (a junction, a directory symbolic link, a file symbolic link) as the link itself and never enters it, and it
// removes a hard link as one more name of the file, so the other name and the content stay. The self-tests below show
// this for the link kinds the system lets them make. The run's own folder holds links we made ourselves; they are
// unlinked first, by name, as a belt over that call.
//
// The sweep. A hard kill cannot be caught, so each run starts by removing the leftovers of earlier runs: a directory
// (not a link, not a file) directly under the OS temporary folder whose name has exactly the form above, or the form
// evo-snippets-selftest-<process id>-<six characters> that the self-tests use, and whose process id belongs to no
// running process. A folder whose process is alive is never touched, so a second run in parallel is safe. If the id was
// reused by an unrelated process, the folder is kept, which only leaves it behind. A folder or entry that is already
// gone when the sweep reaches it (another run removed it first) counts as removed, with no message. Any other failure
// to remove a leftover is printed once, by name, and does not fail the check: a leftover is litter, not a wrong snippet.
//
// Interrupts. A real Ctrl+C in a terminal reaches the SIGINT handler through Node, which stops the compiler that is
// running, removes the folder and exits 130; SIGTERM does the same and exits 143. The handlers cannot cover a hard kill
// (SIGKILL, TerminateProcess, the task manager, a power cut) or a closed console (SIGHUP is not handled): those leave
// the folder, and the sweep removes it on the next run.
//
// Self-tests. Before any snippet is compiled, the check runs itself as a child with `--self-test-child <mode>` (an argument for the
// self-tests only) to test the sweep and the interrupt handlers where they live. The child's temporary-folder variables
// (TEMP, TMP, TMPDIR) point at a scratch root the test made under the OS temporary folder, so nothing else there is
// listed or removed. The children never make the link-laden folder of a real run: the sweep modes only sweep, and the
// interrupt mode makes an empty folder. The only links under the scratch root are the ones the test planted, to folders
// the test made. The scratch root is removed at the end, on failure and on interrupt, by the same call.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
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
const WORKSPACE_PACKAGES = ["core", "convex", "react", "server", "nextjs", "react-router"];
const FOLDER_PREFIX = "evo-snippets-";
const SCRATCH_PREFIX = "evo-snippets-selftest-";
const FOLDER_NAME = /^evo-snippets-(?:selftest-)?(\d+)-[A-Za-z0-9]{6}$/;
const SELF_TEST_FLAG = "--self-test-child";
const SCRIPT = fileURLToPath(import.meta.url);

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
  ["next-app", ["node"]],
  ["react-router-app", ["node"]],
]);
const MARKER = /^ts mount=(\S+)$/;
const APP_MARKER = /^(ts|tsx) mount=(next-app|react-router-app) file=(\S+)$/;
// One segment of an app file's path: letters, digits and . _ - @ ( ) [ ]; never . or .. on its own.
const APP_SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9._@()[\]-]+$/;
// The app mounts, each with the declaration file a fresh app of its kind has: a Next.js app's next-env.d.ts (the types
// of next, its CSS and image module declarations among them), and a Vite app's vite-env.d.ts (import.meta.env and the
// ?url imports).
const APPS = new Map([
  ["next-app", { file: "next-env.d.ts", text: '/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n' }],
  ["react-router-app", { file: "vite-env.d.ts", text: '/// <reference types="vite/client" />\n' }],
]);
const isApp = (mount) => APPS.has(mount);

// Each fixture: file under scripts/fixtures/snippets, and the text every failure must contain (null: it must compile).
// A good fixture is named for the mount its one snippet marks.
const FIXTURES = [
  ["good/convex.md", null],
  ["good/next.md", null],
  ["good/hono.md", null],
  ["good/bun.md", null],
  ["good/deno.md", null],
  ["good/node.md", null],
  ["good/next-app.md", null],
  ["good/react-router-app.md", null],
  ["bad/wrong-arguments.md", "TS2554 Expected 2 arguments, but got 1"],
  ["bad/missing-storage.md", "TS2741 Property 'storage' is missing"],
  ["bad/unknown-module.md", 'the module "left-pad" is neither installed nor stubbed'],
  ["bad/marker-spacing.md", "looks like a mount marker"],
  ["bad/marker-unknown-name.md", "looks like a mount marker"],
  ["bad/blockquote-broken.md", "TS2554 Expected 2 arguments, but got 1"],
  ["bad/next-app-no-file.md", "mount=next-app needs file=<path>"],
  ["bad/next-app-wrong-import.md", "has no exported member 'evo'"],
  ["bad/react-router-app-no-file.md", "mount=react-router-app needs file=<path>"],
  ["bad/react-router-app-wrong-member.md", "Property 'authRoute' does not exist"],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

// What an interrupt has to clean up: the workspace folder with the links made in it, the self-tests' scratch root with
// the links planted in it, and the process that is running.
const live = { workspace: null, links: [], scratch: null, testLinks: [], child: null };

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

// The mount snippets of a file as { mount, line, source, number, file? }, and the near misses as problems. An app
// snippet (next-app, react-router-app) carries the path it is compiled at.
function readSnippets(path, label) {
  const snippets = [];
  const problems = [];
  const appFiles = new Map([...APPS.keys()].map((mount) => [mount, new Set()]));
  for (const block of fencedBlocks(readFileSync(path, "utf8"))) {
    const app = APP_MARKER.exec(block.info);
    const marked = MARKER.exec(block.info);
    if (app !== null) {
      const [, language, mount, file] = app;
      const files = appFiles.get(mount);
      if (!file.split("/").every((segment) => APP_SEGMENT.test(segment)) || !file.endsWith(`.${language}`)) {
        problems.push(`${label}:${block.line}: the file "${file}" of a ${language} mount=${mount} block must be a relative path with no . or .. segment, ending in .${language}`);
      } else if (files.has(file)) {
        problems.push(`${label}:${block.line}: the file "${file}" is already another mount=${mount} block's file`);
      } else {
        files.add(file);
        snippets.push({ mount, file, line: block.line, source: `${block.body.join("\n")}\n`, number: snippets.length + 1 });
      }
    } else if (marked !== null && isApp(marked[1])) {
      const mount = marked[1];
      problems.push(`${label}:${block.line}: mount=${mount} needs file=<path>: "ts mount=${mount} file=<path>" or "tsx mount=${mount} file=<path>"`);
    } else if (marked !== null && MOUNTS.has(marked[1])) {
      snippets.push({ mount: marked[1], line: block.line, source: `${block.body.join("\n")}\n`, number: snippets.length + 1 });
    } else if (/mount/i.test(block.info)) {
      const apps = [...APPS.keys()].map((mount) => `"ts mount=${mount} file=<path>" or "tsx mount=${mount} file=<path>"`).join(", ");
      problems.push(
        `${label}:${block.line}: the info string "${block.info}" looks like a mount marker but is not exactly "ts mount=<name>" ` +
          `with <name> one of ${[...MOUNTS.keys()].filter((name) => !isApp(name)).join(", ")}, nor ${apps}`,
      );
    }
  }
  return { snippets, problems };
}

// ---- the temporary folder ----

// Removes a leftover folder tree with Node's own recursive removal; see the header for what it does with links. The
// retries are Node's: it repeats a removal that met EBUSY, EMFILE, ENFILE, ENOTEMPTY or EPERM, which another run
// removing the same folder at the same moment can cause.
function removeLeftover(path) {
  rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

// Removes a folder this run made, after unlinking, by name, the links this run made in it. A link that is already gone
// is no failure. The links are ours and point at folders that must stay, so they never rest on the removal alone.
function removeOwnFolder(path, links) {
  for (const link of links.splice(0)) {
    try {
      unlinkSync(link);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  rmSync(path, { recursive: true, force: true });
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

function isGone(path) {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return error.code === "ENOENT";
  }
}

function sleep(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

// Removes a leftover. When the removal fails, the usual cause is another run removing the same folder at the same
// moment (on Windows the folder then refuses with EPERM until that run has finished), so it looks again: gone counts as
// removed, and otherwise it waits a moment and tries again. Returns null when the folder is gone, or the last error
// when it is still there after ten tries.
function removeWhileOthersFinish(path, remove) {
  let failure = null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      remove(path);
      return null;
    } catch (error) {
      failure = error;
      if (isGone(path)) return null;
      sleep(100);
    }
  }
  return failure;
}

function reportCannotRemove(path, error) {
  console.error(`check-snippets: could not remove the leftover folder ${path}: ${error.message}`);
}

// Removes the leftovers of earlier runs and returns how many folders it counted as removed. See the header for what
// counts as a leftover and for what happens when another run got to one first. `listing`, `afterListing` and `remove`
// are given only by the self-tests: the names to look at, a step run between the listing and the first stat (the other
// run, made deterministic), and the removal.
function sweepLeftovers({ listing = readdirSync(tmpdir()), afterListing = () => {}, remove = removeLeftover } = {}) {
  afterListing(listing);
  let removed = 0;
  for (const name of listing) {
    const named = FOLDER_NAME.exec(name);
    if (named === null) continue;
    const id = Number(named[1]);
    if (!Number.isSafeInteger(id) || id <= 0 || (id !== process.pid && processIsRunning(id))) continue;
    const path = join(tmpdir(), name);
    let stat;
    try {
      stat = lstatSync(path);
    } catch (error) {
      // Gone already: another run removed it first.
      if (error.code !== "ENOENT") reportCannotRemove(path, error);
      else removed += 1;
      continue;
    }
    if (!stat.isDirectory()) continue;
    const failure = removeWhileOthersFinish(path, remove);
    if (failure === null) removed += 1;
    else reportCannotRemove(path, failure);
  }
  return removed;
}

// A temporary folder whose node_modules links to what the repository has installed and to the workspace packages, so a
// snippet resolves modules the way an app that installed them would. `withLinks: false` makes the folder and nothing
// more, for the interrupt self-test.
function makeWorkspace({ withLinks = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `${FOLDER_PREFIX}${process.pid}-`));
  live.workspace = dir;
  // An app that mounts the handler is an ES module package, as this repository is.
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  if (!withLinks) return dir;
  const link = (name, target) => {
    const at = join(dir, "node_modules", name);
    if (existsSync(at)) return;
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(realpathSync(target), at, "junction");
    live.links.push(at);
  };
  for (const modules of [
    join(root, "node_modules"),
    join(root, "examples", "tanstack-convex", "node_modules"),
    join(root, "examples", "nextjs-server", "node_modules"),
    join(root, "examples", "react-router-server", "node_modules"),
    join(root, "packages", "react", "node_modules"),
  ]) {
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
  if (dir !== null) removeOwnFolder(dir, live.links);
}

function removeScratch() {
  const dir = live.scratch;
  live.scratch = null;
  if (dir !== null) removeOwnFolder(dir, live.testLinks);
}

// SIGINT and SIGTERM: stop the compiler that is running, remove the folders and leave with the conventional status.
function interrupt(signal) {
  live.child?.kill();
  for (const remove of [removeWorkspace, removeScratch]) {
    try {
      remove();
    } catch (error) {
      console.error(`check-snippets: could not remove a temporary folder: ${error.message}`);
    }
  }
  process.exit(128 + osConstants.signals[signal]);
}

function installInterruptHandlers() {
  process.once("SIGINT", () => interrupt("SIGINT"));
  process.once("SIGTERM", () => interrupt("SIGTERM"));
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

// Runs a Node child hidden (the compiler, or a self-test child); resolves with its exit status and its output. The working folder is the repository, never the
// temporary folder, so no compiler process holds the temporary folder open.
function runNode(args, env) {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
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

function runCompiler(configPath) {
  return runNode([TSC, "-p", configPath, "--pretty", "false"], process.env);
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

// Compiles the app snippets of one mount in one file together, each at its path, as one app; returns the problems.
async function compileApp(snippets, label, index) {
  const directory = join(live.workspace, `app-${index}`);
  const mount = snippets[0].mount;
  const env = APPS.get(mount);
  mkdirSync(directory);
  writeFileSync(join(directory, env.file), env.text);
  for (const snippet of snippets) {
    mkdirSync(dirname(join(directory, snippet.file)), { recursive: true });
    writeFileSync(join(directory, snippet.file), snippet.source);
  }
  const configPath = join(directory, "tsconfig.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      extends: join(root, "tsconfig.base.json").replaceAll("\\", "/"),
      compilerOptions: { composite: false, declaration: false, incremental: false, noEmit: true, types: MOUNTS.get(mount), module: "esnext", moduleResolution: "bundler", jsx: "react-jsx" },
      files: [env.file, ...snippets.map((snippet) => snippet.file)],
    }),
  );
  const { status, output } = await runCompiler(configPath);
  if (status === 0) return [];
  const problems = [];
  for (const line of output.split(/\r?\n/)) {
    const diagnostic = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line);
    if (diagnostic === null) continue;
    const [, file, row, code, message] = diagnostic;
    const inApp = relative(directory, resolve(root, file)).replaceAll("\\", "/");
    const snippet = snippets.find((each) => each.file === inApp);
    const missing = /^Cannot find module '([^']+)'/.exec(message);
    const at = snippet === undefined ? `${inApp}:${row}` : `${label}:${snippet.line + Number(row)}`;
    const what = snippet === undefined ? "the app" : `snippet ${snippet.number} (mount=${mount} file=${snippet.file})`;
    const text = missing === null ? message : `${message} (the module "${missing[1]}" is neither installed nor another ${mount} block's file)`;
    problems.push(`${at}: ${what}: ${code} ${text}`);
  }
  if (problems.length === 0) problems.push(`${label}: the mount=${mount} files: the compiler failed: ${output.trim().split(/\r?\n/)[0]}`);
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
  for (const snippet of snippets.filter((each) => !isApp(each.mount))) {
    counter.next += 1;
    problems.push(...(await compile(snippet, label, counter.next)));
  }
  for (const mount of APPS.keys()) {
    const app = snippets.filter((each) => each.mount === mount);
    if (app.length === 0) continue;
    counter.next += 1;
    problems.push(...(await compileApp(app, label, counter.next)));
  }
  return { problems, snippets };
}

function markdownFiles(directory) {
  return listFiles(directory)
    .filter((name) => name.endsWith(".md"))
    .map((name) => join(directory, name));
}

async function checkRepository(counter) {
  const packageReadmes = existsSync(join(root, "packages")) ? readdirSync(join(root, "packages")).sort().map((name) => join(root, "packages", name, "README.md")) : [];
  const files = [join(root, "README.md"), ...(existsSync(join(root, "docs")) ? markdownFiles(join(root, "docs")) : []), ...packageReadmes].filter((path) => existsSync(path));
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
      // An app fixture is the files of one app; any other good fixture holds one snippet.
      const shaped = isApp(mount) ? snippets.length >= 2 && snippets.every((snippet) => snippet.mount === mount) : snippets.length === 1 && snippets[0].mount === mount;
      if (!shaped) {
        const wanted = isApp(mount) ? "two or more snippets" : "exactly one snippet";
        return report([`fixture ${name} must hold ${wanted} marked mount=${mount}, and holds ${snippets.map((snippet) => snippet.mount).join(", ") || "none"}`]);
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

// ---- the self-tests ----

// Errors that mean the system will not make this kind of link for this user (a symbolic link needs a privilege on
// Windows). Any other error from making one is a failure.
const LINK_REFUSED = new Set(["EPERM", "EACCES", "ENOTSUP", "ENOSYS"]);

const childEnv = (temporaryRoot) => ({ ...process.env, TEMP: temporaryRoot, TMP: temporaryRoot, TMPDIR: temporaryRoot });

// The id of a process that has just ended, so no process is running under it.
async function endedProcessId() {
  const child = spawn(process.execPath, ["-e", ""], { windowsHide: true, stdio: "ignore" });
  await new Promise((done) => child.on("close", done));
  return child.pid;
}

// The paths and the content digest of every file under a folder of plain files and folders, to compare before and after.
function treeDigest(directory) {
  const lines = [];
  const walk = (path, prefix) => {
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        lines.push(`${prefix}${entry.name}/`);
        walk(join(path, entry.name), `${prefix}${entry.name}/`);
      } else lines.push(`${prefix}${entry.name} ${createHash("sha256").update(readFileSync(join(path, entry.name))).digest("hex")}`);
    }
  };
  walk(directory, "");
  return lines.join("\n");
}

// Makes a link and records it for the scratch root's removal; false when the system refuses this kind of link.
function plantLink(type, target, at) {
  try {
    symlinkSync(target, at, type);
  } catch (error) {
    if (LINK_REFUSED.has(error.code)) return false;
    throw error;
  }
  live.testLinks.push(at);
  return true;
}

function runSelfTestChild(root, ...args) {
  return runNode([SCRIPT, SELF_TEST_FLAG, ...args], childEnv(root));
}

// The sweep removes a dead run's folder and follows no link in it; it keeps a live run's folder, a file or a link whose
// name matches, and names that only resemble the form. One child run, two reported tests.
async function sweepSelfTests(scratch) {
  const swept = join(scratch, "sweep");
  const outside = join(scratch, "sweep-outside");
  mkdirSync(swept);
  for (const name of ["junction", "directory-symlink", "linked-name"]) {
    mkdirSync(join(outside, name, "inner"), { recursive: true });
    writeFileSync(join(outside, name, "sentinel.txt"), `${name} sentinel\n`);
    writeFileSync(join(outside, name, "inner", "deep.txt"), `${name} deep\n`);
  }
  writeFileSync(join(outside, "file-sentinel.txt"), "file symlink sentinel\n");
  writeFileSync(join(outside, "hard-sentinel.txt"), "hard link sentinel\n");

  const [deadA, deadB, deadC] = [await endedProcessId(), await endedProcessId(), await endedProcessId()];
  const dead = join(swept, `${FOLDER_PREFIX}${deadA}-abcdef`);
  mkdirSync(join(dead, "node_modules", "@scope"), { recursive: true });
  mkdirSync(join(dead, "inner"));
  writeFileSync(join(dead, "package.json"), "{}\n");
  writeFileSync(join(dead, "inner", "file.txt"), "a file of the leftover\n");
  const exercised = [];
  const refused = [];
  const kinds = [
    ["junction", plantLink("junction", join(outside, "junction"), join(dead, "node_modules", "@scope", "junction"))],
    ["directory symlink", plantLink("dir", join(outside, "directory-symlink"), join(dead, "directory-symlink"))],
    ["file symlink", plantLink("file", join(outside, "file-sentinel.txt"), join(dead, "file-symlink"))],
  ];
  linkSync(join(outside, "hard-sentinel.txt"), join(dead, "hard-link.txt"));
  for (const [kind, made] of kinds) (made ? exercised : refused).push(kind);
  exercised.push("hard link");

  const sleeper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { windowsHide: true, stdio: "ignore" });
  const kept = [
    join(swept, `${FOLDER_PREFIX}${sleeper.pid}-abcdef`),
    join(swept, `${FOLDER_PREFIX}12-abc`),
    join(swept, `${FOLDER_PREFIX}abc-abcdef`),
    join(swept, `my-${FOLDER_PREFIX}${deadA}-abcdef`),
    join(swept, `${FOLDER_PREFIX}${deadA}-abcdefg`),
    join(swept, `${SCRATCH_PREFIX}abc-abcdef`),
  ];
  for (const path of kept) mkdirSync(path);
  const namedLikeFile = join(swept, `${FOLDER_PREFIX}${deadB}-abcdef`);
  writeFileSync(namedLikeFile, "a file, not a folder\n");
  const namedLikeLink = join(swept, `${FOLDER_PREFIX}${deadC}-abcdef`);
  plantLink("junction", join(outside, "linked-name"), namedLikeLink);

  const before = treeDigest(outside);
  let run;
  try {
    run = await runSelfTestChild(swept, "sweep");
  } finally {
    sleeper.kill();
  }
  const removal = [];
  if (run.status !== 0) removal.push(`the child exited ${run.status}: ${run.output.trim()}`);
  if (run.output.includes("could not remove")) removal.push(`the child printed a failure: ${run.output.trim()}`);
  if (!isGone(dead)) removal.push("the folder of a dead run is still there");
  if (treeDigest(outside) !== before) removal.push("something a link or a hard link points at changed");
  const keeping = [];
  for (const path of [...kept, namedLikeFile]) if (isGone(path)) keeping.push(`${path.slice(swept.length + 1)} was removed`);
  if (isGone(namedLikeLink) || !lstatSync(namedLikeLink).isSymbolicLink()) keeping.push("the link with a matching name was removed or replaced");
  const note = `${exercised.join(", ")} planted${refused.length === 0 ? "" : `; the system refused to make a ${refused.join(" or ")}, so ${refused.length === 1 ? "it was" : "they were"} not exercised here`}`;
  return [
    [`sweep removes a dead run's folder and touches nothing it links to (${note})`, removal],
    ["sweep keeps a live run's folder, a file or link with a matching name, and look-alike names", keeping],
  ];
}

// A folder that is gone when the sweep reaches it is no failure: gone between the listing and the stat, named in the
// listing and never there, and removed by another run during the removal itself.
async function raceSelfTest(scratch) {
  const root = join(scratch, "race");
  mkdirSync(root);
  const [raced, midRemoval, ghost] = [await endedProcessId(), await endedProcessId(), await endedProcessId()];
  for (const id of [raced, midRemoval]) {
    const folder = join(root, `${FOLDER_PREFIX}${id}-abcdef`);
    mkdirSync(folder);
    for (let index = 0; index < 100; index += 1) writeFileSync(join(folder, `file-${index}.txt`), `${index}\n`);
  }
  const run = await runSelfTestChild(root, "sweep-race", String(raced), String(midRemoval), String(ghost));
  const problems = [];
  if (run.status !== 0) problems.push(`the child exited ${run.status}: ${run.output.trim()}`);
  if (run.output.includes("could not remove")) problems.push(`the child printed a failure for a folder that was gone: ${run.output.trim()}`);
  return [["sweep counts a folder that is already gone as removed, with no message", problems]];
}

// Any other failure to remove a leftover is printed once, by name, and the run still passes.
async function failureSelfTest(scratch) {
  const root = join(scratch, "failure");
  mkdirSync(root);
  const folder = join(root, `${FOLDER_PREFIX}${await endedProcessId()}-abcdef`);
  mkdirSync(folder);
  const run = await runSelfTestChild(root, "sweep-failure");
  const problems = [];
  if (run.status !== 0) problems.push(`the child exited ${run.status}: ${run.output.trim()}`);
  const lines = run.output.split(/\r?\n/).filter((line) => line.includes("could not remove the leftover folder"));
  if (lines.length !== 1 || !lines[0].includes(folder)) problems.push(`expected one line naming ${folder}, got ${lines.length}: ${lines.join(" | ")}`);
  if (isGone(folder)) problems.push("the folder was removed although its removal failed");
  return [["sweep prints a failure to remove once, by name, and still passes", problems]];
}

// A child that raises the signal in itself once its folder exists must remove the folder and exit 128 plus the signal.
async function interruptSelfTests(scratch) {
  const results = [];
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ]) {
    const root = join(scratch, `interrupt-${signal}`);
    mkdirSync(root);
    const run = await runSelfTestChild(root, "interrupt", signal);
    const problems = [];
    if (run.status !== code) problems.push(`the child exited ${run.status}, wanted ${code}: ${run.output.trim()}`);
    const left = readdirSync(root);
    if (left.length > 0) problems.push(`left behind: ${left.join(", ")}`);
    results.push([`${signal} removes the run's folder and exits ${code}`, problems]);
  }
  return results;
}

// What the self-test children do; see the header. Each returns the child's exit status.
function selfTestChild(mode, extra) {
  switch (mode) {
    case "sweep":
      console.log(`swept ${sweepLeftovers()}`);
      return 0;
    case "sweep-race": {
      const [raced, midRemoval, ghost] = extra;
      const gone = (path) => rmSync(path, { recursive: true, force: true });
      const removed = sweepLeftovers({
        // Another run removes one folder after the listing, and the listing names one that was never there.
        afterListing: (names) => {
          for (const name of names) if (name.startsWith(`${FOLDER_PREFIX}${raced}-`)) gone(join(tmpdir(), name));
          names.push(`${FOLDER_PREFIX}${ghost}-ghostx`);
        },
        // Another run removes the other folder while this one is removing it, so this removal fails with ENOENT.
        remove: (path) => {
          gone(path);
          throw Object.assign(new Error("removed by another run"), { code: "ENOENT" });
        },
      });
      console.log(`swept ${removed} of ${raced}, ${midRemoval}, ${ghost}`);
      return 0;
    }
    case "sweep-failure":
      sweepLeftovers({
        remove: () => {
          throw Object.assign(new Error("simulated: in use"), { code: "EBUSY" });
        },
      });
      return 0;
    case "interrupt":
      installInterruptHandlers();
      makeWorkspace({ withLinks: false });
      process.emit(extra[0]);
      console.log("no interrupt handler ran");
      return 0;
    default:
      return fail(`unknown self-test mode ${mode}`);
  }
}

// Runs the self-tests in a scratch root of their own; prints one line each and returns false at the first failure.
async function checkSelfTests() {
  live.scratch = mkdtempSync(join(tmpdir(), `${SCRATCH_PREFIX}${process.pid}-`));
  for (const run of [sweepSelfTests, raceSelfTest, failureSelfTest, interruptSelfTests]) {
    for (const [name, problems] of await run(live.scratch)) {
      if (!report(problems.map((problem) => `self-test: ${name}: ${problem}`))) return false;
      console.log(`  ok   self-test: ${name}`);
    }
  }
  return true;
}

async function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  try {
    if (args[0] === SELF_TEST_FLAG) return await selfTestChild(args[1], args.slice(2));
    if (args.length > 0) fail(`unknown argument ${args.join(" ")}; this check takes none`);
    requireBuilt();
    const swept = sweepLeftovers();
    if (swept > 0) console.log(`check-snippets: removed ${swept} leftover temporary folder${swept === 1 ? "" : "s"} from earlier runs`);
    installInterruptHandlers();
    console.log("Self-tests of the temporary folder (in a scratch root, before any snippet is compiled):");
    if (!(await checkSelfTests())) return 1;
    makeWorkspace();
    const counter = { next: 0 };
    console.log("Mount snippets in README.md, docs/ and packages/*/README.md:");
    if (!(await checkRepository(counter))) return 1;
    console.log("Fixtures (each must behave as stated):");
    if (!(await checkFixtures(counter))) return 1;
    console.log("check-snippets: the documented snippets and every fixture behaved as required");
    return 0;
  } catch (error) {
    console.error(error instanceof CheckError ? `check-snippets: ${error.message}` : (error?.stack ?? String(error)));
    return 1;
  } finally {
    for (const remove of [removeWorkspace, removeScratch]) {
      try {
        remove();
      } catch (error) {
        console.error(`check-snippets: could not remove a temporary folder: ${error.message}`);
      }
    }
  }
}

process.exitCode = await main();
