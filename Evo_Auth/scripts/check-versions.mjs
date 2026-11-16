// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071
// Supported-version check (REQ-0086, TST-0071). Node built-ins only.
//
//   pnpm check:versions    check docs/supported-versions.md against docs/tested-versions.json, then run every fixture under
//                          scripts/fixtures/versions and require its stated outcome
//
// docs/tested-versions.json is a record of passing runs that no script writes now:
//   { "format": 1, "runs": [ { "commit": <40 hex digits>, "date": "YYYY-MM-DD", "versions": { "node": <text>, "pnpm":
//   <text>, "convex": <text>, "react": <text>, "tanstack-start": <text>, "chromium": <text>, "firefox": <text>,
//   "webkit": <text> } } ] }
// A run holds all eight versions and no other member. A record that does not have exactly this shape is refused.
//
// docs/supported-versions.md holds the list in one table between the marker comments
//   <!-- supported-versions:start -->  and  <!-- supported-versions:end -->
// with the header row `| Product | Version |`, a separator row and one row per supported version. The product names are
// Node, pnpm, Convex, React, TanStack Start, Chromium, Firefox and WebKit. Nothing outside the markers is read. The check
// fails, naming the product and the version, when a row's version is in no recorded run for that product; an empty table
// passes. A fixture directory holds the two files under the same names as the real ones, without the docs/ folder.
// Each prints one line; the first failure exits non-zero.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "versions");
const FORMAT = 1;
const START = "<!-- supported-versions:start -->";
const END = "<!-- supported-versions:end -->";
// The record's member for each product, and the product's name in the table.
const PRODUCTS = [
  ["node", "Node"],
  ["pnpm", "pnpm"],
  ["convex", "Convex"],
  ["react", "React"],
  ["tanstack-start", "TanStack Start"],
  ["chromium", "Chromium"],
  ["firefox", "Firefox"],
  ["webkit", "WebKit"],
];
const MEMBER_OF_PRODUCT = new Map(PRODUCTS.map(([member, name]) => [name, member]));
const MEMBERS = PRODUCTS.map(([member]) => member).sort();

// Each fixture: directory name, and the text its failure must contain (null: it must pass).
const FIXTURES = [
  ["all-recorded", null],
  ["empty-table", null],
  ["rows-outside-markers", null],
  ["unrecorded-version", "Convex 1.49.1 is not in any run"],
  ["rows-outside-and-inside", "WebKit 9.9.9 is not in any run"],
  ["malformed-record", "is not a valid record"],
  ["unknown-product", "is not a valid table"],
  ["missing-markers", "is not a valid table"],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readText(path, label) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return fail(`${label} could not be read`);
  }
}

// Returns, for each record member, the set of versions some run recorded; throws a refusal naming the first fault.
function readRecord(text, label) {
  const refuse = (problem) => fail(`${label} is not a valid record: ${problem}`);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return refuse("it is not JSON");
  }
  if (!isRecord(value) || Object.keys(value).sort().join() !== "format,runs") refuse("it must hold exactly format and runs");
  if (value.format !== FORMAT) refuse(`format must be ${FORMAT}`);
  if (!Array.isArray(value.runs)) refuse("runs must be a list");
  const recorded = new Map(MEMBERS.map((member) => [member, new Set()]));
  value.runs.forEach((run, index) => {
    const at = `run ${index}`;
    if (!isRecord(run) || Object.keys(run).sort().join() !== "commit,date,versions") refuse(`${at} must hold exactly commit, date and versions`);
    if (typeof run.commit !== "string" || !/^[0-9a-f]{40}$/.test(run.commit)) refuse(`${at}: commit must be 40 lowercase hex digits`);
    if (typeof run.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(run.date) || new Date(`${run.date}T00:00:00Z`).toISOString().slice(0, 10) !== run.date) {
      refuse(`${at}: date must be a calendar date written YYYY-MM-DD`);
    }
    if (!isRecord(run.versions) || Object.keys(run.versions).sort().join() !== MEMBERS.join()) refuse(`${at}: versions must hold exactly ${MEMBERS.join(", ")}`);
    for (const member of MEMBERS) {
      const version = run.versions[member];
      if (typeof version !== "string" || !/^\S{1,64}$/.test(version)) refuse(`${at}: ${member} must be a version written as text without spaces`);
      recorded.get(member).add(version);
    }
  });
  return recorded;
}

// Returns the table's rows as { product, version } in order; throws a refusal naming the first fault.
function readTable(text, label) {
  const refuse = (problem) => fail(`${label} is not a valid table: ${problem}`);
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start === -1 || end === -1 || end < start || text.indexOf(START, start + 1) !== -1 || text.indexOf(END, end + 1) !== -1) {
    refuse(`it needs one ${START} line followed by one ${END} line`);
  }
  const lines = text
    .slice(start + START.length, end)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length === 0) refuse("it has no header row");
  const cells = (line) => (line.startsWith("|") && line.endsWith("|") ? line.slice(1, -1).split("|").map((cell) => cell.trim()) : null);
  if (cells(lines[0])?.join("|") !== "Product|Version") refuse("the header row must be | Product | Version |");
  const separator = cells(lines[1] ?? "");
  if (separator === null || separator.length !== 2 || !separator.every((cell) => /^:?-{3,}:?$/.test(cell))) refuse("the second row must be the separator | --- | --- |");
  return lines.slice(2).map((line, index) => {
    const row = cells(line);
    if (row === null || row.length !== 2) return refuse(`row ${index + 1} must be | <product> | <version> |`);
    const [product, version] = row;
    if (!MEMBER_OF_PRODUCT.has(product)) return refuse(`row ${index + 1}: "${product}" is not one of ${PRODUCTS.map(([, name]) => name).join(", ")}`);
    if (!/^\S{1,64}$/.test(version)) return refuse(`row ${index + 1}: the version must be written as text without spaces`);
    return { product, version };
  });
}

// The rows whose version no recorded run has, as one line each.
function unrecorded(rows, recorded, recordLabel) {
  return rows
    .filter(({ product, version }) => !recorded.get(MEMBER_OF_PRODUCT.get(product)).has(version))
    .map(({ product, version }) => `${product} ${version} is not in any run recorded in ${recordLabel}`);
}

function checkPair(recordPath, recordLabel, tablePath, tableLabel) {
  const recorded = readRecord(readText(recordPath, recordLabel), recordLabel);
  const rows = readTable(readText(tablePath, tableLabel), tableLabel);
  return { rows, problems: unrecorded(rows, recorded, recordLabel) };
}

function report(label, problems) {
  for (const problem of problems) console.log(`  FAIL ${label}: ${problem}`);
  return problems.length === 0;
}

function checkRepository() {
  const { rows, problems } = checkPair(join(root, "docs", "tested-versions.json"), "docs/tested-versions.json", join(root, "docs", "supported-versions.md"), "docs/supported-versions.md");
  if (!report("docs/supported-versions.md", problems)) return false;
  console.log(`  ok   docs/supported-versions.md: ${rows.length} listed versions, each in a recorded run`);
  return true;
}

function checkFixtures() {
  let ok = true;
  const known = new Set(FIXTURES.map(([name]) => name));
  for (const entry of readdirSync(fixtureRoot)) {
    if (!known.has(entry)) ok = report(`fixture ${entry}`, ["it is not listed in this script"]) && ok;
  }
  if (!ok) return false;
  for (const [name, expected] of FIXTURES) {
    const directory = join(fixtureRoot, name);
    let problems;
    try {
      problems = checkPair(join(directory, "tested-versions.json"), `${name}/tested-versions.json`, join(directory, "supported-versions.md"), `${name}/supported-versions.md`).problems;
    } catch (error) {
      if (!(error instanceof CheckError)) throw error;
      problems = [error.message];
    }
    if (expected === null) {
      if (problems.length > 0) return report(`fixture ${name} should pass but`, problems);
      console.log(`  ok   fixture ${name} passes`);
    } else {
      // Every problem must be the stated one: a fixture that also fails for another reason is not proving its own.
      if (problems.length === 0 || !problems.every((problem) => problem.includes(expected))) {
        return report(`fixture ${name} did not fail only with "${expected}"; it`, problems.length > 0 ? problems : ["passed"]);
      }
      console.log(`  ok   fixture ${name} fails: ${problems[0]}`);
    }
  }
  return true;
}

function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  try {
    if (args.length > 0) fail(`unknown argument ${args.join(" ")}; this check takes none`);
    console.log("Supported versions against the recorded runs:");
    if (!checkRepository()) return 1;
    console.log("Fixtures (each must behave as stated):");
    if (!checkFixtures()) return 1;
    console.log("check-versions: the list and every fixture behaved as required");
    return 0;
  } catch (error) {
    console.error(error instanceof CheckError ? `check-versions: ${error.message}` : (error?.stack ?? String(error)));
    return 1;
  }
}

process.exitCode = main();
