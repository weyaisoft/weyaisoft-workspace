// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0064 REQ-0088 ARC-0039 IMP-0047 TST-0055
// Docs drift check (REQ-0064, REQ-0088, ARC-0039, TST-0055). Node built-ins only; it starts no process and reads no variable.
//
//   node scripts/check-docs-drift.mjs             (pnpm run check:docs)
//   node scripts/check-docs-drift.mjs --self-test
//
// Runs the generator into memory and compares each page with the committed file, byte for byte after line endings are
// normalised to LF. It fails, naming each file that is missing or differs and the first differing line, and exits 0
// only when both pages match. It needs the built core and refuses to run on a missing or stale build.
//
// It also reads every guide under docs/, the root README.md and each package's and example's README.md (not .design/ or
// PRD/, which quote the form on purpose) and refuses a line that runs a bare `npx evo-auth` or `npx evo-auth-server`
// (review 21 Q1): run where the package is not installed, npx looks the unscoped name up on npm and runs whoever owns it,
// with the developer's env file and Convex access. A guide writes `pnpm exec evo-auth …` or `npx @evo-auth/core …`.
//
// --self-test proves the check fails in the five ways the drift can happen, without touching the tracked sources:
// a hand edit of a generated page, a default changed in the definition, a setting added, a code added to the table
// and a code removed. Each case gives `compareDocs` an altered copy of the real definition or table (or of the
// committed text) and requires the failure and its message. It also runs the npx rule on fixture guides held in memory:
// each bare form is refused, naming its line, and the scoped and pnpm exec forms pass.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DocsError, REBUILD_COMMAND, generateDocs, loadBuiltCore, writeDocs } from "./generate-config-docs.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REGENERATE = "run `pnpm docs:generate`";

const toLf = (value) => value.replace(/\r\n?/g, "\n");

/** The committed text of a page, or null when the file does not exist. */
function readCommitted(path) {
  const file = join(repositoryRoot, path);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

/**
 * Compares the pages generated from `tables` with the committed ones. `read(path)` returns a page's committed text, or
 * null when it is missing. Returns one problem string for each page that is missing or differs.
 */
export function compareDocs(tables, read) {
  const problems = [];
  for (const { path, content } of generateDocs(tables)) {
    const committed = read(path);
    if (committed === null) {
      problems.push(`${path} is missing; ${REGENERATE}`);
      continue;
    }
    const have = toLf(committed).split("\n");
    const want = content.split("\n");
    if (have.length === want.length && have.every((line, index) => line === want[index])) continue;
    let line = 0;
    while (line < have.length && line < want.length && have[line] === want[line]) line += 1;
    problems.push(`${path} differs from the generated output at line ${line + 1}; ${REGENERATE}`);
  }
  return problems;
}

// ---- bare npx lines (review 21 Q1) ----

/**
 * npx, then any options, then the unscoped evo-auth or evo-auth-server as the package to run, ending at a space, the end
 * of the line or a closing quote, backtick or bracket. npx @evo-auth/core and pnpm exec evo-auth do not match.
 */
const BARE_NPX = /\bnpx(?:\s+-{1,2}[A-Za-z][\w-]*(?:=\S*)?)*\s+(evo-auth(?:-server)?)(?=$|[\s`'")\]])/;

/** One problem for each line of a guide that runs a bare npx evo-auth or npx evo-auth-server. */
export function bareNpxProblems(path, text) {
  const problems = [];
  toLf(text).split("\n").forEach((line, index) => {
    const match = BARE_NPX.exec(line);
    if (match !== null) {
      problems.push(`${path}:${index + 1} runs a bare npx ${match[1]}, which runs whoever owns that unscoped name on npm; write pnpm exec ${match[1]} … or npx @evo-auth/${match[1] === "evo-auth" ? "core" : "server"} …`);
    }
  });
  return problems;
}

/** Every Markdown file under `folder` of `root`, as paths from `root` with / between folders; none when it is missing. */
function markdownUnder(root, folder) {
  if (!existsSync(join(root, folder))) return [];
  const paths = [];
  for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) paths.push(...markdownUnder(root, path));
    else if (entry.isFile() && entry.name.endsWith(".md")) paths.push(path);
  }
  return paths;
}

/**
 * The files the npx rule reads (review 21, "devConsoleSender's local rule, by host" W9): every Markdown file under
 * docs/, the root README.md, and each packages/*\/README.md and examples/*\/README.md. .design/ and PRD/ are left out:
 * they quote the forbidden form on purpose.
 */
export function scannedPaths(root = repositoryRoot) {
  const paths = markdownUnder(root, "docs");
  if (existsSync(join(root, "README.md"))) paths.push("README.md");
  for (const folder of ["packages", "examples"]) {
    if (!existsSync(join(root, folder))) continue;
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      const readme = `${folder}/${entry.name}/README.md`;
      if (entry.isDirectory() && existsSync(join(root, readme))) paths.push(readme);
    }
  }
  return paths.sort();
}

/** The npx rule over every file scannedPaths lists. */
export function checkGuides(read = readCommitted) {
  return scannedPaths().flatMap((path) => bareNpxProblems(path, read(path) ?? ""));
}

// ---- --self-test ----

// Every refusal about the build output must name the instruction that clears it. Each state is built in a scratch
// folder laid out like the repository; the real build output is never touched.
async function buildRefusals() {
  const files = ["packages/core/dist/config/definition.js", "packages/core/dist/errors/index.js"];
  const sources = ["packages/core/src/config/definition.ts", "packages/core/src/errors/index.ts"];
  const record = "packages/core/tsconfig.tsbuildinfo";
  const states = [
    { name: "one built file missing", expect: "packages/core/dist/errors/index.js is missing", set: (put) => { put(files[0]); put(record, "{}"); put(sources[0]); put(sources[1]); } },
    { name: "the whole dist folder missing", expect: "packages/core/dist/config/definition.js is missing", set: (put) => { put(record, "{}"); put(sources[0]); } },
    { name: "the build record missing", expect: `${record} is missing`, set: (put) => { files.forEach((file) => put(file)); sources.forEach((file) => put(file)); } },
    { name: "the build record unreadable", expect: `${record} cannot be read`, set: (put) => { files.forEach((file) => put(file)); sources.forEach((file) => put(file, "", 500)); put(record, "not json", 1000); } },
    { name: "the build record older than a source file", expect: "the last build is older than packages/core/src/errors/index.ts", set: (put) => { files.forEach((file) => put(file)); put(record, "{}", 1000); put(sources[0], "", 500); put(sources[1], "", 2000); } },
    { name: "the build record listing errors", expect: "the last build ended with errors", set: (put) => { files.forEach((file) => put(file)); sources.forEach((file) => put(file, "", 500)); put(record, JSON.stringify({ semanticDiagnosticsPerFile: [1] }), 1000); } },
  ];
  // A build that is current but whose built files do not export the tables as lists.
  const notList = (put) => { sources.forEach((file) => put(file, "", 500)); put(record, "{}", 1000); put(files[0], "export const SETTINGS = 1;\nexport const ENV_VARIABLES = [];\n"); put(files[1], "export const ERROR_CODES = [];\n"); };
  states.push({ name: "a built file that does not export a table as a list", expect: "packages/core/dist/config/definition.js does not export SETTINGS as a list", set: notList });
  // The generator's own entry path: a build older than a source file is refused and no page is written.
  states.push({ name: "the generator on a build older than a source file", expect: "the last build is older than packages/core/src/errors/index.ts", set: (put) => { files.forEach((file) => put(file)); put(record, "{}", 1000); put(sources[0], "", 500); put(sources[1], "", 2000); }, write: true });
  const results = [];
  for (const { name, expect, set, write } of states) {
    const scratch = mkdtempSync(join(tmpdir(), "evo-docs-"));
    let message = null;
    let wrote = false;
    try {
      // `age` is seconds after a fixed time, so the order of the modified times does not depend on the clock.
      set((path, content = "", age = 1500) => {
        const file = join(scratch, ...path.split("/"));
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
        utimesSync(file, 1_000_000 + age, 1_000_000 + age);
      });
      if (write) await writeDocs({ root: scratch });
      else await loadBuiltCore({ root: scratch, rejectStale: true });
    } catch (error) {
      if (!(error instanceof DocsError)) throw error;
      message = error.message;
    } finally {
      wrote = existsSync(join(scratch, "docs"));
      rmSync(scratch, { recursive: true, force: true });
    }
    if (write && wrote) message = `${message ?? "no refusal"}; a page folder was written`;
    results.push({ name, expect, message });
  }
  return results;
}

async function selfTest(tables, read) {
  const copy = () => structuredClone({ settings: tables.settings, envVariables: tables.envVariables, errorCodes: tables.errorCodes });
  const cases = [];

  const handEdit = (path) => (name) => name === path ? `${read(name)}\nA line added by hand.` : read(name);
  cases.push({ name: "a hand edit of a generated page", tables: copy(), read: handEdit("docs/reference/errors.md"), expect: ["docs/reference/errors.md differs from the generated output at line"] });

  const changedDefault = copy();
  const basePath = changedDefault.settings.find((setting) => setting.name === "basePath");
  basePath.default = "/changed";
  basePath.defaultText = "/changed";
  cases.push({ name: "a default changed in the definition", tables: changedDefault, read, expect: ["docs/reference/configuration.md differs from the generated output at line"] });

  const addedSetting = copy();
  addedSetting.settings.push({ name: "selfTest.addedSetting", type: "boolean", required: false, default: false, defaultText: "false", limitsText: "true or false", doc: "A setting added by the self-test.", sources: [] });
  cases.push({ name: "a setting added", tables: addedSetting, read, expect: ["docs/reference/configuration.md differs from the generated output at line"] });

  const addedCode = copy();
  addedCode.errorCodes.push({ code: "self_test_added", status: 400, meaning: "A code added by the self-test.", action: "None." });
  cases.push({ name: "a code added to the table", tables: addedCode, read, expect: ["docs/reference/errors.md differs from the generated output at line"] });

  const removedCode = copy();
  removedCode.errorCodes.pop();
  cases.push({ name: "a code removed from the table", tables: removedCode, read, expect: ["docs/reference/errors.md differs from the generated output at line"] });

  cases.push({ name: "a page that is missing", tables: copy(), read: (name) => name === "docs/reference/errors.md" ? null : read(name), expect: ["docs/reference/errors.md is missing"] });
  cases.push({ name: "CRLF line endings in the committed page", tables: copy(), read: (name) => toLf(read(name) ?? "").replaceAll("\n", "\r\n"), expect: [] });

  let failed = false;
  console.log("Self-test (the check passes on the real tables and fails for each drift):");
  // The fixture guides of the npx rule, held in memory.
  const fixtures = [
    { name: "a guide that runs a bare npx evo-auth", text: "# Guide\n\nRun `npx evo-auth check` first.\n", expect: ["docs/fixture.md:3 runs a bare npx evo-auth,"] },
    { name: "a guide that runs a bare npx evo-auth-server", text: "```\nnpx evo-auth-server start\n```\n", expect: ["docs/fixture.md:2 runs a bare npx evo-auth-server,"] },
    { name: "a bare npx with an option before the name", text: "npx --yes evo-auth init\n", expect: ["docs/fixture.md:1 runs a bare npx evo-auth,"] },
    { name: "a bare npx at the end of a line", text: "Then run npx evo-auth\n", expect: ["docs/fixture.md:1 runs a bare npx evo-auth,"] },
    { name: "the scoped and pnpm exec forms", text: "npx @evo-auth/core init\npnpm exec evo-auth check\npnpm exec evo-auth-server start\nnpx @evo-auth/server start\n", expect: [] },
    { name: "the name inside another word", text: "npx evo-authority\nthe evo-auth command\n", expect: [] },
  ];
  for (const { name, text, expect } of fixtures) {
    const problems = bareNpxProblems("docs/fixture.md", text);
    const ok = problems.length === expect.length && expect.every((start, index) => problems[index].startsWith(start));
    if (ok) console.log(`  ok   ${name}${problems.length === 0 ? " passes" : ` is refused: ${problems.join("; ")}`}`);
    else {
      console.log(`  FAIL ${name}: expected ${expect.length === 0 ? "no problem" : JSON.stringify(expect)}, got ${JSON.stringify(problems)}`);
      failed = true;
    }
  }

  for (const { name, tables: altered, read: reader, expect } of cases) {
    const problems = compareDocs(altered, reader);
    const ok = expect.length === 0 ? problems.length === 0 : problems.length === expect.length && expect.every((text, index) => problems[index].startsWith(text));
    if (ok) console.log(`  ok   ${name}${problems.length === 0 ? " passes" : ` fails: ${problems.join("; ")}`}`);
    else {
      console.log(`  FAIL ${name}: expected ${expect.length === 0 ? "no problem" : JSON.stringify(expect)}, got ${JSON.stringify(problems)}`);
      failed = true;
    }
  }
  // The generator refuses a setting whose number and text disagree, so a changed number cannot print a wrong value.
  const refusals = [];
  const refuse = (name, setting, change, expect) => {
    const altered = copy();
    change(altered.settings.find((entry) => entry.name === setting));
    refusals.push({ name, tables: altered, expect: `setting ${setting}: ${expect}` });
  };
  refuse("a default of 30 against the text 300", "refresh.reuseGraceSeconds", (s) => { s.defaultText = "300"; }, "its default 30 does not match its default text");
  refuse("a max of 60 against the text 600", "clockSkewSeconds", (s) => { s.limitsText = "a whole number from 0 to 600"; }, "its max 60 is not in its limits text");
  refuse("a min of 60 against the text 1,060", "accessToken.lifetimeSeconds", (s) => { s.limitsText = "a whole number from 1,060 to 900"; }, "its min 60 is not in its limits text");
  refuse("a number default changed, its text not", "session.lifetimeSeconds", (s) => { s.default = 3600; }, "its default 3600 does not match its default text");
  refuse("a text default changed, its text not", "basePath", (s) => { s.default = "/changed"; }, "its default \"/changed\" does not match its default text");
  for (const { name, tables: altered, expect } of refusals) {
    let message = null;
    try {
      generateDocs(altered);
    } catch (error) {
      if (!(error instanceof DocsError)) throw error;
      message = error.message;
    }
    if (message !== null && message.startsWith(expect)) console.log(`  ok   ${name} is refused: ${message}`);
    else {
      console.log(`  FAIL ${name}: expected a refusal starting ${JSON.stringify(expect)}, got ${JSON.stringify(message)}`);
      failed = true;
    }
  }
  try {
    generateDocs(tables);
    console.log("  ok   the real definition passes the consistency rule");
  } catch (error) {
    if (!(error instanceof DocsError)) throw error;
    console.log(`  FAIL the real definition is refused: ${error.message}`);
    failed = true;
  }

  for (const { name, expect, message } of await buildRefusals()) {
    const wants = REBUILD_COMMAND;
    if (message !== null && message.startsWith(expect) && message.includes(`\`${wants}\``)) console.log(`  ok   ${name} is refused and names the instruction: ${message}`);
    else {
      console.log(`  FAIL ${name}: expected a refusal starting ${JSON.stringify(expect)} that names \`${wants}\`, got ${JSON.stringify(message)}`);
      failed = true;
    }
  }

  // The files the rule reads, over a scratch tree laid out like the repository: the guides, the root README.md and each
  // package's and example's README.md, never .design/ or PRD/.
  const tree = mkdtempSync(join(tmpdir(), "evo-docs-scan-"));
  try {
    for (const path of ["docs/guide.md", "docs/reference/page.md", "README.md", "packages/core/README.md", "packages/server/src/notes.md", "examples/tanstack-server/README.md", ".design/review.md", "PRD/README.md"]) {
      const file = join(tree, ...path.split("/"));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "");
    }
    const listed = scannedPaths(tree);
    const want = ["README.md", "docs/guide.md", "docs/reference/page.md", "examples/tanstack-server/README.md", "packages/core/README.md"];
    if (JSON.stringify(listed) === JSON.stringify(want)) console.log("  ok   the npx rule reads docs/, README.md and packages/core/README.md and the other READMEs, never .design/ or PRD/");
    else {
      console.log(`  FAIL the npx rule's files: expected ${JSON.stringify(want)}, got ${JSON.stringify(listed)}`);
      failed = true;
    }
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }

  const guides = checkGuides();
  if (guides.length === 0) console.log("  ok   no guide or README the rule reads runs a bare npx evo-auth or npx evo-auth-server");
  else {
    for (const problem of guides) console.log(`  FAIL ${problem}`);
    failed = true;
  }

  const real = compareDocs(tables, read);
  if (real.length === 0) console.log("  ok   the committed pages match the real tables");
  else {
    for (const problem of real) console.log(`  FAIL ${problem}`);
    failed = true;
  }
  return failed;
}

// ---- running it ----

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--self-test")) throw new DocsError("takes no argument except --self-test");
  const tables = await loadBuiltCore({ rejectStale: true });
  if (args[0] === "--self-test") {
    if (await selfTest(tables, readCommitted)) process.exitCode = 1;
    else console.log("check-docs-drift: the check failed for every drift and passed on the real pages");
    return;
  }
  const problems = [...compareDocs(tables, readCommitted), ...checkGuides()];
  if (problems.length === 0) {
    console.log("check-docs-drift: docs/reference/configuration.md and docs/reference/errors.md match the generated output, and no guide runs a bare npx evo-auth");
    return;
  }
  for (const problem of problems) console.error(`check-docs-drift: ${problem}`);
  process.exitCode = 1;
}

if (process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof DocsError ? `check-docs-drift: ${error.message}` : (error?.stack ?? String(error)));
    process.exitCode = 1;
  });
}
