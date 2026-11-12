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
// marker never skips a snippet silently. A block without that word is not a mount snippet and is not read.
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
// Every child process starts hidden; the temporary folder is removed at the end.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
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
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "snippets");
const stubRoot = join(fixtureRoot, "stubs");
const TSC = join(root, "node_modules", "typescript", "lib", "tsc.js");
const WORKSPACE_PACKAGES = ["core", "convex", "react"];

// The mounts, and the compiler's `types` list for each: only the Node mount sees the Node globals.
const MOUNTS = new Map([
  ["convex", []],
  ["tanstack-start", []],
  ["next", []],
  ["hono", []],
  ["bun", []],
  ["deno", []],
  ["node", ["node"]],
]);
const MARKER = /^ts mount=(\S+)$/;

// Each fixture: file under scripts/fixtures/snippets, and the text a failure must contain (null: it must compile).
// A good fixture is named for the mount its one snippet marks.
const FIXTURES = [
  ["good/convex.md", null],
  ["good/tanstack-start.md", null],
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
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

// ---- finding the snippets ----

// The fenced blocks of a Markdown text: { info, line (of the opening fence, from 1), body }.
function fencedBlocks(text) {
  const blocks = [];
  let open = null;
  text.split(/\r?\n/).forEach((line, index) => {
    if (open === null) {
      const fence = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence !== null && !(fence[2].startsWith("`") && fence[3].includes("`"))) {
        open = { marker: fence[2], indent: fence[1].length, info: fence[3].trim(), line: index + 1, body: [] };
      }
      return;
    }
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

// ---- the compiler ----

// A temporary folder whose node_modules links to what the repository has installed and to the workspace packages, so a
// snippet resolves modules the way an app that installed them would.
function makeWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), "evo-snippets-"));
  // An app that mounts the handler is an ES module package, as this repository is.
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  const links = [];
  const link = (name, target) => {
    const at = join(dir, "node_modules", name);
    if (existsSync(at)) return;
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(realpathSync(target), at, "junction");
    links.push(at);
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
  return { dir, links };
}

// Removes each link itself, never what it points to, and then the folder.
function removeWorkspace({ dir, links }) {
  for (const at of links) {
    if (lstatSync(at).isSymbolicLink()) unlinkSync(at);
    else throw new Error(`${at} is not a link; refusing to remove it`);
  }
  rmSync(dir, { recursive: true, force: true });
}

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

// Compiles one snippet in its own folder under the workspace; returns the problems, one line each, empty on success.
function compile(workspace, snippet, label, index) {
  const directory = join(workspace.dir, `snippet-${index}`);
  mkdirSync(directory);
  // The source keeps its own line numbers; the empty export makes it a module even when it imports nothing.
  writeFileSync(join(directory, "snippet.ts"), `${snippet.source}export {};\n`);
  const stubs = join(stubRoot, snippet.mount);
  const stubFiles = existsSync(stubs) ? listFiles(stubs) : [];
  if (stubFiles.length > 0) cpSync(stubs, directory, { recursive: true });
  writeFileSync(
    join(directory, "tsconfig.json"),
    JSON.stringify({
      extends: join(root, "tsconfig.base.json").replaceAll("\\", "/"),
      compilerOptions: { composite: false, declaration: false, incremental: false, noEmit: true, types: MOUNTS.get(snippet.mount) },
      files: ["snippet.ts", ...stubFiles],
    }),
  );
  const run = spawnSync(process.execPath, [TSC, "-p", join(directory, "tsconfig.json"), "--pretty", "false"], {
    cwd: directory,
    encoding: "utf8",
    windowsHide: true,
  });
  if (run.error) fail(`could not start the TypeScript compiler: ${run.error.message}`);
  if (run.status === 0) return [];
  const where = `${label}:${snippet.line}: snippet ${snippet.number} (mount=${snippet.mount})`;
  const problems = [];
  for (const line of `${run.stdout}${run.stderr}`.split(/\r?\n/)) {
    const diagnostic = /^(\S+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line);
    if (diagnostic === null) continue;
    const [, file, row, code, message] = diagnostic;
    const missing = /^Cannot find module '([^']+)'/.exec(message);
    const at = file === "snippet.ts" ? `${label}:${snippet.line + Number(row)}` : `${file}:${row}`;
    const text = missing === null ? message : `${message} (the module "${missing[1]}" is neither installed nor stubbed for mount=${snippet.mount})`;
    problems.push(`${at}: snippet ${snippet.number} (mount=${snippet.mount}): ${code} ${text}`);
  }
  if (problems.length === 0) problems.push(`${where}: the compiler failed: ${(run.stdout + run.stderr).trim().split(/\r?\n/)[0]}`);
  return problems;
}

// ---- running ----

function report(problems) {
  for (const problem of problems) console.log(`  FAIL ${problem}`);
  return problems.length === 0;
}

// Checks every snippet of one file; returns { problems, snippets }.
function checkFile(workspace, path, label, counter) {
  const { snippets, problems } = readSnippets(path, label);
  for (const snippet of snippets) {
    counter.next += 1;
    problems.push(...compile(workspace, snippet, label, counter.next));
  }
  return { problems, snippets };
}

function markdownFiles(directory) {
  return listFiles(directory)
    .filter((name) => name.endsWith(".md"))
    .map((name) => join(directory, name));
}

function checkRepository(workspace, counter) {
  const files = [join(root, "README.md"), ...(existsSync(join(root, "docs")) ? markdownFiles(join(root, "docs")) : [])].filter((path) => existsSync(path));
  let found = 0;
  for (const path of files) {
    const label = relative(root, path).replaceAll("\\", "/");
    const { problems, snippets } = checkFile(workspace, path, label, counter);
    if (!report(problems)) return false;
    found += snippets.length;
    console.log(snippets.length === 0 ? `  ok   ${label}: no mount snippet` : `  ok   ${label}: ${snippets.length} mount snippet${snippets.length === 1 ? "" : "s"} compile`);
  }
  console.log(found === 0 ? "  none: README.md and docs/ hold no mount snippet yet" : `  ${found} mount snippets in ${files.length} files`);
  return true;
}

function checkFixtures(workspace, counter) {
  const known = new Set(FIXTURES.map(([name]) => name));
  for (const folder of ["good", "bad"]) {
    for (const entry of readdirSync(join(fixtureRoot, folder))) {
      if (!known.has(`${folder}/${entry}`)) return report([`fixture ${folder}/${entry} is not listed in this script`]);
    }
  }
  for (const [name, expected] of FIXTURES) {
    const { problems, snippets } = checkFile(workspace, join(fixtureRoot, name), name, counter);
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
        return report([`fixture ${name} did not fail only with "${expected}"; it ${problems.length === 0 ? "compiled" : `failed with ${problems.join("; ")}`}`]);
      }
      console.log(`  ok   fixture ${name} fails: ${problems[0]}`);
    }
  }
  return true;
}

function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  let workspace = null;
  try {
    if (args.length > 0) fail(`unknown argument ${args.join(" ")}; this check takes none`);
    requireBuilt();
    workspace = makeWorkspace();
    const counter = { next: 0 };
    console.log("Mount snippets in README.md and docs/:");
    if (!checkRepository(workspace, counter)) return 1;
    console.log("Fixtures (each must behave as stated):");
    if (!checkFixtures(workspace, counter)) return 1;
    console.log("check-snippets: the documented snippets and every fixture behaved as required");
    return 0;
  } catch (error) {
    console.error(error instanceof CheckError ? `check-snippets: ${error.message}` : (error?.stack ?? String(error)));
    return 1;
  } finally {
    if (workspace !== null) removeWorkspace(workspace);
  }
}

process.exitCode = main();
