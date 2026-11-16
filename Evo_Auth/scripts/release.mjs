// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0006 REQ-0050 REQ-0063 REQ-0073 REQ-0074 REQ-0085 ARC-0028 ARC-0032 IMP-0027 TST-0035
// Release script (ARC-0028, ARC-0163, REQ-0063, REQ-0074, REQ-0085, REQ-0235; review 21 A2 with its rulings Q7 and the
// tag ruling of 2026-11-16; TST-0035, TST-0252). Node built-ins only. It publishes, tags and uploads nothing: those are
// the owner's acts (REQ-0239). Nothing here runs git tag or git push, and nothing sends a package to a registry.
//
//   pnpm run release                       the dry run, the default. In order:
//                                          1. the production-cookie gate;
//                                          2. a clean build and the packed-manifest check (pnpm run check:packed);
//                                          3. check:schema and check:api against the previous release's snapshots, with the
//                                             CHANGELOG rule;
//                                          4. a recorded full-suite run this tree may be released from (see below), whose
//                                             versions become the supported-versions table's rows;
//                                          5. pnpm pack of every package into temp/release/<version>/, one shared version,
//                                             and no workspace: left in any packed package.json;
//                                          6. the release commit's files, written under temp/release/<version>/
//                                             release-commit/: CHANGELOG.md with [Unreleased] moved to [<version>] - <date>,
//                                             the new api and schema snapshots and docs/supported-versions.md;
//                                          7. release-notes.md: one SHA-256 line per tarball, the build commit and the
//                                             tagged commit (written last, since the tagged commit is the one that holds
//                                             step 6's files).
//                                          It stops there. (A2 numbers the notes 6 and the release commit's files 7.)
//   pnpm run release --install-proof       the dry run, then an empty scratch project under temp/ installs the tarballs by
//                                          file path, `evo-auth init` prints the install command, `evo-auth check` runs,
//                                          and a copy of the tarballs with one byte changed is shown not to match the notes
//   pnpm run release --verify-published <version> [--registry <url>]
//                                          reads each package's tarball for <version> from the registry, by name, and
//                                          compares it with the notes in temp/release/<version>/. The registry is
//                                          https://registry.npmjs.org, named here, never the npm configuration's; --registry
//                                          names another (the VM's local registry, to prove this mode). It only reads.
//   pnpm run release --tag-check           reads the tagged commit from the notes of the packages' version, runs
//                                          `git fetch origin main` and looks up the tag evo-auth/v<version> here and on
//                                          origin. It refuses a tagged commit that is not an ancestor of origin/main and a
//                                          tag that names another commit; otherwise it prints the owner's commands still to
//                                          run, or reports that origin's tag names the tagged commit. It only reads.
//   pnpm run release --self-test           every fixture under scripts/fixtures/release, a run of the real check-schema.mjs
//                                          on a schema with breaks, and the pure decisions of steps 4 and 5, the notes,
//                                          --verify-published and --tag-check; it needs `pnpm build` done, and no network
//   --cookie-record <folder>               where the recorded production-cookie run is read from
//                                          (default temp/acceptance/cookie-probe)
//
// --tag-and-upload is retired (review 21 A2): publishing is the owner's npm stage commands and the tag is his, made with
// the commands --tag-check prints. Output goes to temp/release/<shared version>/, which git ignores.
//
// The packages are read from the workspace: every member pnpm-workspace.yaml names that is not private, core first.
//
// The CHANGELOG rule (REQ-0085, Q10). The entry of a release is the section headed `## [<version>]` or, while the release
// is being prepared, `## [Unreleased]`, up to the next `## ` heading. A release is refused when the entry does not list
// every breaking change with its upgrade steps. The breaking changes are three sets:
//   - the component-table changes `check:schema` finds against the previous release's snapshot: the script runs the check
//     and takes each line it fails with, `<kind>: table <table>[, field <field>] ...` with kind table-removed,
//     field-removed, validator-changed, became-required or new-required-field. A line of any other form refuses the
//     release as unmatched;
//   - the changes check:api finds against the previous release's api snapshot (tests/acceptance/exports/surface.mjs): a
//     removed or re-kinded export and every wire change are breaks; a changed declaration is either a break or listed
//     under `### Changed` marked "not breaking";
//   - every top-level list item the entry writes under its `### Breaking changes` heading.
// A listed change is a top-level list item under `### Breaking changes`; a table-field break is listed when the item names
// the table and the field, an api or wire change when the item names its subject. An item has its upgrade steps when its
// text holds `Upgrade:` followed by text, or an indented numbered list.
//
// The previous release's snapshots (step 3) are the files scripts/fixtures/api/released.json and
// scripts/fixtures/schema/released.json as they are at the commit of the highest tag evo-auth/v<x.y.z> below this version,
// when this clone has one: a snapshot rewritten between releases then cannot hide a break. With no such tag (no release
// yet, or the tag not fetched) they are read at the commit of the full-suite run step 4 accepts: between that commit and
// the release commit only the release records may change, so it still holds the snapshots the release commit rewrites.
//
// Step 4 (Q7). docs/tested-versions.json records each passing full-suite run (scripts/run-gate.mjs records one only from a
// clean tree). A run is accepted when its commit is in this repository's history and the only files under this folder that
// differ between it and this tree (committed, uncommitted and untracked alike) are the release records: CHANGELOG.md,
// docs/tested-versions.json, docs/supported-versions.md and the two snapshots. The newest such run is taken; there is none,
// the release is refused.
//
// The two commits of the notes (A2 step 7, the tag ruling). The build commit is HEAD when the tarballs were packed, with
// "and uncommitted changes" when the tree was not clean. The tagged commit is HEAD when HEAD is the release commit: the tree
// is clean and each file step 7 writes is already the tree's own. Otherwise the notes say none is made yet, and once the
// release commit is made the dry run is run again on it. The notes hold it on one line, `- Tagged commit: <hash>`, which
// --tag-check reads.
//
// The production-cookie gate (ARC-0032, review 10 section 6). The script reads the recorded production runs of the cookie
// probe (<browser>-production.json, TST-0072) and runs no browser. Each of Chromium, Firefox and WebKit needs a record whose
// leg ran. Chromium, Firefox and WebKit on every platform but Windows are gated: the record must be gated by the strict
// rule and every case must show no planted value sent as the real uat or session cookie, none read as a product cookie
// and no strict finding; a browser that sent a planted value as a real cookie blocks the release. WebKit on Windows is
// Playwright's curl-port build: its record must be labelled non-conforming-test-build and recorded, not gated, and is not
// judged. Which of the two a record is follows from its browser and platform, never from what it says about itself.
//
// Run it through pnpm: pnpm is started from npm_execpath, without a shell.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  breakingItems,
  checkSnapshot,
  compareSurface,
  entryFor,
  hasUpgradeSteps,
  readSurface,
  surfaceChangelogFaults,
  workspacePackages,
} from "../tests/acceptance/exports/surface.mjs";
import { readTar } from "./check-packed-manifest.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "release");
const tempRoot = join(root, "temp");
const BROWSERS = ["chromium", "firefox", "webkit"];
const NOTES_FILE = "release-notes.md";
const RELEASE_COMMIT_FOLDER = "release-commit";
const NON_CONFORMING_LABEL = "non-conforming-test-build";
const DEFAULT_COOKIE_RECORD = join(tempRoot, "acceptance", "cookie-probe");
const NPM_REGISTRY = "https://registry.npmjs.org";
const API_SNAPSHOT = "scripts/fixtures/api/released.json";
const SCHEMA_SNAPSHOT = "scripts/fixtures/schema/released.json";
const SUPPORTED_VERSIONS = "docs/supported-versions.md";
const TESTED_VERSIONS = "docs/tested-versions.json";
// The release records: the only files that may differ between an accepted full-suite run and the release commit (Q7).
const RELEASE_RECORDS = Object.freeze(["CHANGELOG.md", TESTED_VERSIONS, SUPPORTED_VERSIONS, API_SNAPSHOT, SCHEMA_SNAPSHOT]);
// The record's member for each product, and the product's name in the supported-versions table (check-versions.mjs).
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
const TABLE_START = "<!-- supported-versions:start -->";
const TABLE_END = "<!-- supported-versions:end -->";
const TAG_PREFIX = "evo-auth/v";

// A failure the script expects and explains; main() prints its message, without a stack, and exits 1.
class ReleaseError extends Error {}

function fail(message) {
  throw new ReleaseError(message);
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const toSlash = (path) => path.split(sep).join("/");

// ---- the packages, the shared version and the tarball names ----

function releasedPackages(treeRoot = root) {
  try {
    return workspacePackages(treeRoot);
  } catch (error) {
    return fail(`the package list could not be read from the workspace: ${error.message}`);
  }
}

function tarballName(packageName, version) {
  return `${packageName.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;
}

// The faults of one shared version over [name, version] pairs: every package the same, and a plain MAJOR.MINOR.PATCH.
function versionFaults(versions) {
  if (versions.length === 0) return ["the workspace has no package to release"];
  if (new Set(versions.map(([, version]) => version)).size !== 1) return [`the packages do not share one version: ${versions.map(([name, version]) => `${name} ${version}`).join(", ")}`];
  const [[, version]] = versions;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) return [`the shared version "${version}" is not a plain MAJOR.MINOR.PATCH version`];
  return [];
}

function sharedVersion() {
  const versions = releasedPackages().map(([directory, name]) => [name, JSON.parse(readFileSync(join(root, directory, "package.json"), "utf8")).version]);
  const faults = versionFaults(versions);
  if (faults.length > 0) fail(faults[0]);
  return versions[0][1];
}

// ---- the CHANGELOG rule ----

const namesWord = (text, word) => new RegExp(`(?<![\\w])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`).test(text);
const shorten = (text) => (text.length > 70 ? `${text.slice(0, 67)}...` : text);

// Returns the faults of the CHANGELOG rule for `version`; `schemaBreaks` is the list of lines check:schema failed with and
// `surfaceProblems` the problems check:api found ({ kind, subject, line }).
function changelogFaults(text, version, schemaBreaks, surfaceProblems = []) {
  const entry = entryFor(text, version);
  if (entry.fault) return [entry.fault];
  const label = `CHANGELOG.md entry [${entry.heading}]`;
  const items = breakingItems(entry.lines);
  const faults = [];
  const named = new Set();
  for (const found of schemaBreaks) {
    const parsed = parseSchemaProblem(found);
    if (parsed === null) {
      faults.push(`${label}: the schema check reports "${found}", which cannot be matched to a breaking change in the entry`);
      continue;
    }
    const { table, field } = parsed;
    const listed = items.find((item) => namesWord(item, table) && (field === undefined || namesWord(item, field)));
    if (listed === undefined) faults.push(`${label}: breaking change "${found}" is not listed under "### Breaking changes"`);
    else if (!hasUpgradeSteps(listed)) {
      faults.push(`${label}: breaking change "${found}" is listed without upgrade steps`);
      named.add(listed);
    }
  }
  const surface = surfaceChangelogFaults(entry.lines, label, surfaceProblems);
  faults.push(...surface.faults);
  for (const item of surface.named) named.add(item);
  // Every other item under the heading is a declared breaking change and needs its steps too.
  for (const item of items) {
    if (!named.has(item) && !hasUpgradeSteps(item)) {
      faults.push(`${label}: breaking change "${shorten(item.split("\n")[0].replace(/^[-*] /, ""))}" has no upgrade steps (give an "Upgrade:" line or a numbered list under it)`);
    }
  }
  return faults;
}

// The kinds of problem scripts/check-schema.mjs prints, each as `<kind>: table <table>` with `, field <field>` for every
// kind but the first. A line of any other form is not guessed at.
const SCHEMA_KINDS = ["table-removed", "field-removed", "validator-changed", "became-required", "new-required-field"];

// { table, field } of a problem line as check-schema prints it (field undefined for a removed table), or null.
function parseSchemaProblem(line) {
  const match = /^([a-z-]+): table ([^\s,]+)(?:, field (\S+))?/.exec(line);
  if (match === null || !SCHEMA_KINDS.includes(match[1])) return null;
  const [, kind, table, field] = match;
  if ((kind === "table-removed") !== (field === undefined)) return null;
  return { table, field };
}

// The problem lines in the output of check-schema.mjs, as the text after "FAIL packages/convex component: ".
function schemaProblemsIn(output) {
  return [...output.matchAll(/^ {2}FAIL packages\/convex component: (.+)$/gm)].map((match) => match[1]);
}

// Runs the check-schema script at `script` (its own folder tree is the repository it reads), with `args`, and returns the
// problems it names.
function runSchemaCheck(script, args = []) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: dirname(dirname(script)), encoding: "utf8", windowsHide: true });
  if (result.error) fail(`the schema check could not be started: ${result.error.message}`);
  const found = schemaProblemsIn(result.stdout);
  if (result.status !== 0 && found.length === 0) fail(`the schema check failed without naming a table: ${(result.stderr || result.stdout).trim().split("\n").pop()}`);
  return found;
}

// ---- the production-cookie gate ----

// Returns { faults, lines }: why the release is blocked, and one line per browser saying what the record showed.
function cookieGate(folder) {
  const faults = [];
  const lines = [];
  for (const browser of BROWSERS) {
    const file = join(folder, `${browser}-production.json`);
    const where = `${browser}-production.json`;
    if (!existsSync(file)) {
      faults.push(`cookie gate: no recorded production run for ${browser}: ${where} is missing in ${relative(root, folder) || folder}; run the browser suite first`);
      continue;
    }
    let record;
    try {
      record = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      faults.push(`cookie gate: ${where} is not valid JSON`);
      continue;
    }
    const problem = (text) => faults.push(`cookie gate: ${where} is not a valid record: ${text}`);
    if (!isRecord(record) || record.test !== "TST-0072") {
      problem("it is not a TST-0072 record");
      continue;
    }
    if (record.browser !== browser) {
      problem(`it records the browser ${JSON.stringify(record.browser)}, not ${browser}`);
      continue;
    }
    if (typeof record.platform !== "string" || record.platform === "") {
      problem("it names no platform");
      continue;
    }
    if (!isRecord(record.leg) || record.leg.ran !== true) {
      faults.push(`cookie gate: the production run of ${browser} on ${record.platform} did not run its leg`);
      continue;
    }
    if (!Array.isArray(record.cases) || record.cases.length === 0) {
      problem("it holds no cases");
      continue;
    }
    const curlPort = browser === "webkit" && record.platform === "win32";
    if (curlPort) {
      if (record.gate !== "recorded" || record.buildLabel !== NON_CONFORMING_LABEL) {
        faults.push(`cookie gate: webkit on win32 is Playwright's curl-port build: its record must be recorded, not gated, and labelled ${NON_CONFORMING_LABEL}`);
        continue;
      }
      lines.push(`  ${browser} on ${record.platform}: recorded, not gated (${NON_CONFORMING_LABEL}), ${record.cases.length} cases, commit ${record.commit ?? "unknown"}`);
      continue;
    }
    if (record.gate !== "gated" || record.rule !== "strict") {
      faults.push(`cookie gate: ${browser} on ${record.platform} must be gated by the strict rule, and its record says gate ${JSON.stringify(record.gate)}, rule ${JSON.stringify(record.rule)}`);
      continue;
    }
    const before = faults.length;
    record.cases.forEach((one, index) => {
      const at = `${browser} on ${record.platform}, case ${isRecord(one) && typeof one.case === "string" ? JSON.stringify(one.case) : index}`;
      if (!isRecord(one) || one.run !== "production") return problem(`case ${index} is not a production case`);
      for (const field of ["plantedSentAsRealUat", "plantedSentAsRealSession", "readerReadPlanted", "strictFindings"]) {
        if (!Array.isArray(one[field])) return problem(`case ${index} has no ${field} list`);
      }
      if (one.plantedSentAsRealUat.length > 0 || one.plantedSentAsRealSession.length > 0) {
        faults.push(`cookie gate: ${at} sent a planted value as a real cookie (${one.plantedSentAsRealUat.length} as the uat, ${one.plantedSentAsRealSession.length} as the session cookie); a shipping browser that does this blocks the release and the case goes back to the spec's author`);
      }
      if (one.readerReadPlanted.length > 0) faults.push(`cookie gate: ${at}: the reader returned ${one.readerReadPlanted.length} planted values as product cookies`);
      if (one.strictFindings.length > 0) faults.push(`cookie gate: ${at} has ${one.strictFindings.length} findings against the strict rule`);
    });
    if (faults.length === before) lines.push(`  ${browser} on ${record.platform}: gated, strict rule passed, ${record.cases.length} cases, commit ${record.commit ?? "unknown"}`);
  }
  return { faults, lines };
}

// ---- step 4: the recorded full-suite run ----

/**
 * The full-suite run a release may come from, decided over the record's runs and what differs since each: { run, changed }
 * for the newest run whose commit is known (`changedSince` gives null for an unknown one) and from which only release
 * records differ, or { refusal }. Pure: the caller reads git.
 */
function acceptRun(runs, changedSince) {
  if (!Array.isArray(runs) || runs.length === 0) return { refusal: `step 4 refused: ${TESTED_VERSIONS} holds no recorded full-suite run; run the full suite (pnpm check:repo) on a clean tree first` };
  let newest = null;
  for (const run of [...runs].reverse()) {
    const changed = changedSince(run.commit);
    if (changed !== null) {
      const outside = changed.filter((path) => !RELEASE_RECORDS.includes(path));
      if (outside.length === 0) return { run, changed };
      newest ??= `files outside the release records differ between the newest recorded run (${run.commit.slice(0, 12)}, ${run.date}) and this tree: ${outside.slice(0, 5).join(", ")}${outside.length > 5 ? ` and ${outside.length - 5} more` : ""}`;
    } else newest ??= `the newest recorded run's commit ${run.commit.slice(0, 12)} is not in this repository's history`;
  }
  return { refusal: `step 4 refused: no recorded full-suite run may be released from: ${newest}. Run the full suite on this commit; only ${RELEASE_RECORDS.join(", ")} may change after it` };
}

/** The supported-versions page with every product version of `run` in its table, the rows already there kept. Pure. */
function supportedVersionsPage(text, run) {
  const start = text.indexOf(TABLE_START);
  const end = text.indexOf(TABLE_END);
  if (start === -1 || end === -1 || end < start) fail(`${SUPPORTED_VERSIONS} has no table between the markers ${TABLE_START} and ${TABLE_END}`);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.slice(start + TABLE_START.length, end).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const rows = lines.slice(2).map((line) => /^\|\s*(.+?)\s*\|\s*(.+?)\s*\|$/.exec(line)).filter(Boolean).map((match) => [match[1], match[2]]);
  for (const [member, product] of PRODUCTS) {
    const version = run.versions?.[member];
    if (typeof version !== "string" || version === "") fail(`the accepted run ${run.commit} records no ${member} version`);
    if (!rows.some(([name, listed]) => name === product && listed === version)) rows.push([product, version]);
  }
  const order = (name) => PRODUCTS.findIndex(([, product]) => product === name);
  rows.sort(([a], [b]) => order(a) - order(b));
  const table = ["| Product | Version |", "| --- | --- |", ...rows.map(([name, version]) => `| ${name} | ${version} |`)];
  return `${text.slice(0, start + TABLE_START.length)}${eol}${table.join(eol)}${eol}${text.slice(end)}`;
}

// The files under this folder that differ between `commit` and the tree (committed, uncommitted and untracked), or null
// when the commit is not in this repository's history.
function changedSinceCommit(commit) {
  if (typeof commit !== "string" || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit)) return null;
  if (git(["cat-file", "-e", `${commit}^{commit}`]).status !== 0) return null;
  const diff = git(["diff", "--name-only", "--no-renames", "--relative", commit, "--", "."]);
  if (diff.status !== 0) fail(`git diff against ${commit} failed: ${diff.stderr.trim()}`);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "--", "."]);
  return [...diff.stdout.split(/\r?\n/), ...untracked.stdout.split(/\r?\n/)].map((line) => line.trim()).filter(Boolean);
}

// ---- step 5: the packed manifests ----

// The package.json inside a tarball, as text.
function packedManifestText(tarball) {
  const entry = readTar(gunzipSync(readFileSync(tarball))).find((one) => one.path === "package/package.json");
  if (entry === undefined) fail(`${basename(tarball)} holds no package/package.json`);
  return entry.data.toString("utf8");
}

/** The faults of the packed manifests [{ name, text }] against the shared version: the name, the version, no workspace:. Pure. */
function packedFaults(manifests, version) {
  const faults = [];
  for (const { name, text } of manifests) {
    let manifest;
    try {
      manifest = JSON.parse(text);
    } catch {
      faults.push(`the packed package.json of ${name} is not valid JSON`);
      continue;
    }
    if (manifest.name !== name) faults.push(`the packed package.json of ${name} names ${JSON.stringify(manifest.name)}`);
    if (manifest.version !== version) faults.push(`the packed package.json of ${name} has version ${JSON.stringify(manifest.version)}, not the shared ${version}`);
    const walk = (value, path) => {
      if (typeof value === "string") {
        if (value.includes("workspace:")) faults.push(`the packed package.json of ${name} still holds workspace: at ${path || "the top"} ("${value}")`);
      } else if (Array.isArray(value)) value.forEach((item, index) => walk(item, `${path}[${index}]`));
      else if (isRecord(value)) for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${key}` : key);
    };
    walk(manifest, "");
  }
  return faults;
}

// ---- tarballs, notes and their hashes ----

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha256File = (path) => sha256(readFileSync(path));

function notesText({ version, hashes, entry, pathCommand, urlCommand, buildCommit, taggedCommit, run }) {
  return [
    `# EVO_AUTH ${version} release notes`,
    "",
    "## SHA-256",
    "",
    ...hashes.map(([file, hash]) => `${hash}  ${file}`),
    "",
    "## Commits",
    "",
    `- Build commit: ${buildCommit}`,
    `- Tagged commit: ${taggedCommit}`,
    `- Full-suite run: ${run}`,
    "",
    "The build commit is what was packed. The tagged commit is the release commit the tag evo-auth/v" + version + " names; `pnpm run release --tag-check` reads it from this file.",
    "",
    "## Install",
    "",
    "`evo-auth init` prints the command that installs these tarballs. By file path:",
    "",
    `    ${pathCommand}`,
    "",
    "By URL, after uploading the tarballs under one URL prefix (`evo-auth init --from <prefix>` prints it with the prefix filled in):",
    "",
    `    ${urlCommand}`,
    "",
    `## Changes (CHANGELOG.md, entry [${entry.heading}])`,
    "",
    ...entry.lines,
    "",
  ].join("\n");
}

/** { version, taggedCommit, hashes: Map<file, hash> } of a notes file's text; taggedCommit is null when none is named. Pure. */
function readNotes(text) {
  const heading = /^# EVO_AUTH (\d+\.\d+\.\d+) release notes$/m.exec(text);
  const tagged = /^- Tagged commit: ([0-9a-f]{40}(?:[0-9a-f]{24})?)$/m.exec(text);
  const hashes = new Map();
  for (const match of text.matchAll(/^([0-9a-f]{64}) {2}(\S+\.tgz)$/gm)) hashes.set(match[2], hashes.has(match[2]) ? null : match[1]);
  return { version: heading?.[1] ?? null, taggedCommit: tagged?.[1] ?? null, hashes };
}

// The faults of a folder of tarballs against its notes: each expected tarball needs exactly one hash line, and its file
// must hash to it.
function notesFaults(folder, version, packages) {
  const notesPath = join(folder, NOTES_FILE);
  if (!existsSync(notesPath)) return [`${NOTES_FILE} is missing in ${folder}`];
  const lines = [...readFileSync(notesPath, "utf8").matchAll(/^([0-9a-f]{64}) {2}(\S+\.tgz)$/gm)].map((match) => [match[2], match[1]]);
  const faults = [];
  for (const [, name] of packages) {
    const file = tarballName(name, version);
    const matching = lines.filter(([listed]) => listed === file);
    if (matching.length !== 1) {
      faults.push(`the notes hold ${matching.length} hash lines for ${file}, expected 1`);
      continue;
    }
    if (!existsSync(join(folder, file))) faults.push(`${file} is missing`);
    else if (sha256File(join(folder, file)) !== matching[0][1]) faults.push(`${file} no longer matches its line in the notes: the notes say ${matching[0][1]}, the file is ${sha256File(join(folder, file))}`);
  }
  for (const [listed] of lines) {
    if (!packages.some(([, name]) => tarballName(name, version) === listed)) faults.push(`the notes hold a hash line for ${listed}, which is not one of the release's tarballs`);
  }
  return faults;
}

// ---- --verify-published ----

/** The registry's tarball URL of a package version: <registry>/<name>/-/<unscoped name>-<version>.tgz, npm's own layout. */
function registryTarballUrl(registry, name, version) {
  const unscoped = name.includes("/") ? name.slice(name.indexOf("/") + 1) : name;
  return `${registry}/${name}/-/${unscoped}-${version}.tgz`;
}

/**
 * The faults of the published tarballs against the notes' hashes: each package's tarball is read with `fetchBytes(url)`
 * (bytes, or null when the registry has none) and must hash to its line. Reads only.
 */
async function publishedFaults({ registry, version, packages, notes, fetchBytes }) {
  const faults = [];
  for (const [, name] of packages) {
    const file = tarballName(name, version);
    const expected = notes.hashes.get(file);
    if (expected === undefined || expected === null) {
      faults.push(`the notes hold ${expected === null ? "more than one" : "no"} hash line for ${file}`);
      continue;
    }
    const url = registryTarballUrl(registry, name, version);
    let bytes;
    try {
      bytes = await fetchBytes(url);
    } catch (error) {
      faults.push(`${name}@${version}: ${url} could not be read: ${error.message}`);
      continue;
    }
    if (bytes === null) faults.push(`${name}@${version}: the registry has no tarball at ${url}`);
    else if (sha256(bytes) !== expected) faults.push(`${name}@${version}: the published tarball does not match the notes: the notes say ${expected}, the registry's is ${sha256(bytes)}`);
  }
  return faults;
}

function checkRegistry(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return fail(`--registry needs an absolute http or https URL, not ${JSON.stringify(value)}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") fail(`--registry needs an http or https URL, not ${url.protocol}`);
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") fail("--registry takes a plain URL, with no user name, password, query or fragment");
  return url.href.replace(/\/+$/, "");
}

async function fetchTarball(url) {
  const response = await fetch(url, { redirect: "follow", headers: { accept: "application/octet-stream" } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function verifyPublished({ version, registry }) {
  const folder = join(tempRoot, "release", version);
  const notesPath = join(folder, NOTES_FILE);
  if (!existsSync(notesPath)) fail(`--verify-published refused: ${relative(root, notesPath)} is missing; the notes of ${version} are written by the dry run`);
  const notes = readNotes(readFileSync(notesPath, "utf8"));
  if (notes.version !== version) fail(`--verify-published refused: ${relative(root, notesPath)} is the notes of ${notes.version ?? "no version"}, not ${version}`);
  const packages = releasedPackages();
  console.log(`Verify published ${version} at ${registry} (reads only)`);
  const faults = await publishedFaults({ registry, version, packages, notes, fetchBytes: fetchTarball });
  if (faults.length > 0) fail(`--verify-published refused:\n${faults.map((line) => `  ${line}`).join("\n")}`);
  for (const [, name] of packages) console.log(`  ok   ${name}@${version} matches ${notes.hashes.get(tarballName(name, version))}`);
  console.log(`every published tarball of ${version} matches the notes`);
}

// ---- --tag-check ----

const TAG_COMMANDS = (version, commit) => ({
  tag: `git tag -a ${TAG_PREFIX}${version} ${commit} -m "Evo Auth ${version}"`,
  push: `git push origin refs/tags/${TAG_PREFIX}${version}`,
});

/**
 * The tag check's decision (the tag ruling of 2026-11-16), over the notes' tagged commit, whether it is an ancestor of
 * origin/main, and the commit the tag evo-auth/v<version> names here and on origin (null when there is none). Returns
 * { refusal }, { commands } (the owner's commands still to run) or { done }. Pure.
 */
function tagDecision({ version, taggedCommit, isAncestor, localTag, remoteTag }) {
  const tag = `${TAG_PREFIX}${version}`;
  if (typeof taggedCommit !== "string" || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(taggedCommit)) {
    return { refusal: `tag check refused: the notes of ${version} name no tagged commit; make the release commit and run the dry run on it first` };
  }
  if (!isAncestor) return { refusal: `tag check refused: the tagged commit ${taggedCommit} is not an ancestor of origin/main; merge the release commit into main first` };
  if (localTag !== null && localTag !== taggedCommit) return { refusal: `tag check refused: the tag ${tag} here names ${localTag}, not the tagged commit ${taggedCommit}` };
  if (remoteTag !== null && remoteTag !== taggedCommit) return { refusal: `tag check refused: the tag ${tag} on origin names ${remoteTag}, not the tagged commit ${taggedCommit}` };
  if (remoteTag !== null) return { done: `origin's tag ${tag} resolves to the tagged commit ${taggedCommit}` };
  const commands = TAG_COMMANDS(version, taggedCommit);
  return { commands: localTag === null ? [commands.tag, commands.push] : [commands.push] };
}

// The commit a ls-remote listing of one tag names: the peeled line of an annotated tag, else the tag's own line.
function remoteTagCommit(listing, tag) {
  const lines = listing.split(/\r?\n/).map((line) => line.split("\t")).filter((parts) => parts.length === 2);
  const peeled = lines.find(([, ref]) => ref === `refs/tags/${tag}^{}`);
  const own = lines.find(([, ref]) => ref === `refs/tags/${tag}`);
  return (peeled ?? own)?.[0] ?? null;
}

function tagCheck() {
  const version = sharedVersion();
  const notesPath = join(tempRoot, "release", version, NOTES_FILE);
  if (!existsSync(notesPath)) fail(`tag check refused: ${relative(root, notesPath)} is missing; the dry run writes the notes`);
  const notes = readNotes(readFileSync(notesPath, "utf8"));
  if (notes.version !== version) fail(`tag check refused: ${relative(root, notesPath)} is the notes of ${notes.version ?? "no version"}, not ${version}`);
  const tag = `${TAG_PREFIX}${version}`;
  console.log(`Tag check for ${tag} (reads only: nothing is tagged or pushed)`);
  let decision;
  if (notes.taggedCommit === null) decision = tagDecision({ version, taggedCommit: null, isAncestor: false, localTag: null, remoteTag: null });
  else {
    const fetched = git(["fetch", "origin", "main"]);
    if (fetched.status !== 0) fail(`tag check could not read origin: git fetch origin main failed: ${fetched.stderr.trim().split("\n").pop()}`);
    const ancestry = git(["merge-base", "--is-ancestor", notes.taggedCommit, "origin/main"]);
    if (ancestry.status !== 0 && ancestry.status !== 1) fail(`tag check could not compare the tagged commit with origin/main: ${ancestry.stderr.trim()}`);
    const local = git(["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]);
    const listing = git(["ls-remote", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`]);
    if (listing.status !== 0) fail(`tag check could not read origin's tags: ${listing.stderr.trim().split("\n").pop()}`);
    decision = tagDecision({
      version,
      taggedCommit: notes.taggedCommit,
      isAncestor: ancestry.status === 0,
      localTag: local.status === 0 ? local.stdout.trim() : null,
      remoteTag: remoteTagCommit(listing.stdout, tag),
    });
  }
  if (decision.refusal) fail(decision.refusal);
  if (decision.done) {
    console.log(`  ok   ${decision.done}`);
    return;
  }
  console.log(`  ok   the tagged commit ${notes.taggedCommit} is on origin's main, and no tag names another commit`);
  console.log("The owner's commands still to run, from this folder:");
  for (const command of decision.commands) console.log(`  ${command}`);
}

// ---- running pnpm and git ----

function pnpmScript() {
  const execPath = process.env.npm_execpath;
  if (!execPath || !/pnpm/i.test(basename(execPath)) || !/\.[cm]?js$/.test(execPath)) fail("this script starts pnpm from the pnpm that ran it; run it with `pnpm run release`");
  return execPath;
}

function runPnpm(args, cwd, { quiet = false } = {}) {
  const result = spawnSync(process.execPath, [pnpmScript(), ...args], { cwd, encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) {
    const output = ((result.stdout ?? "") + (result.stderr ?? "")).trim();
    fail(`pnpm ${args.join(" ")} failed in ${relative(root, cwd) || "."}: ${result.error?.message ?? (quiet ? output.split("\n").slice(-8).join("\n") : output)}`);
  }
  return result.stdout;
}

// git, run here without a shell and without a terminal prompt. Only reading commands are given to it.
function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (result.error) fail(`git could not be started: ${result.error.message}`);
  return result;
}

function gitShow(commit, path) {
  const result = git(["show", `${commit}:./${path}`]);
  if (result.status !== 0) fail(`${path} could not be read at ${commit}: ${result.stderr.trim()}`);
  return result.stdout;
}

const versionParts = (version) => version.split(".").map(Number);
const versionBelow = (a, b) => {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
};

/**
 * The previous release among the tags, for `version`: { version, commit } of the highest evo-auth/v<x.y.z> below it, or
 * null. `lines` are git for-each-ref's "<tag name> <object> <peeled object>" (the peeled one empty for a lightweight
 * tag). Pure.
 */
function previousReleaseTag(lines, version) {
  let best = null;
  for (const line of lines) {
    const [name, object, peeled] = line.trim().split(/\s+/);
    const match = /^evo-auth\/v(\d+\.\d+\.\d+)$/.exec(name ?? "");
    if (match === null) continue;
    const commit = peeled || object;
    if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit ?? "")) continue;
    if (versionBelow(match[1], version) && (best === null || versionBelow(best.version, match[1]))) best = { version: match[1], commit };
  }
  return best;
}

const treeIsClean = () => git(["status", "--porcelain", "--untracked-files=all", "--", "."]).stdout.trim() === "";

// ---- scratch folders ----

// Makes a folder under temp/ that is this run's own.
function makeScratch(prefix) {
  mkdirSync(tempRoot, { recursive: true });
  return mkdtempSync(join(tempRoot, `${prefix}-`));
}

// Removes a scratch folder made by makeScratch, and only when nothing under it is a link that leaves it.
function removeScratch(directory) {
  const base = resolve(directory);
  if (!base.startsWith(`${tempRoot}${sep}`)) fail(`refusing to remove ${base}: it is not under temp/`);
  const outside = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      const info = lstatSync(path);
      // Node reports a Windows junction as a symbolic link.
      if (info.isSymbolicLink()) {
        let target;
        try {
          target = realpathSync(path);
        } catch {
          continue;
        }
        if (target !== base && !target.startsWith(`${base}${sep}`)) outside.push(path);
      } else if (info.isDirectory()) walk(path);
    }
  };
  walk(base);
  if (outside.length > 0) fail(`refusing to remove ${base}: ${outside[0]} links outside it`);
  rmSync(base, { recursive: true, force: true });
}

// ---- step 7: the release commit's files ----

/** CHANGELOG.md with its [Unreleased] entry headed [<version>] - <date> under a new, empty [Unreleased]. Pure. */
function releasedChangelog(text, version, date) {
  const entry = entryFor(text, version);
  if (entry.fault) fail(entry.fault);
  if (entry.heading === version) return text;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return text.replace(/^## \[Unreleased\][^\r\n]*/m, `## [Unreleased]${eol}${eol}## [${version}] - ${date}`);
}

const sameText = (a, b) => a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");

// Writes the built component's schema snapshot to `path`, with a scratch copy of check-schema.mjs.
function writeSchemaSnapshot(path) {
  const result = spawnSync(process.execPath, [join(root, "scripts", "check-schema.mjs"), "--write-snapshot", path], { cwd: root, encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) fail(`the schema snapshot could not be written: ${(result.error?.message ?? result.stderr ?? result.stdout).trim()}`);
}

// ---- the dry run ----

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

async function dryRun({ cookieRecord, installProof }) {
  const packages = releasedPackages();
  const version = sharedVersion();
  const folder = join(tempRoot, "release", version);
  const relativeFolder = toSlash(relative(root, folder));
  console.log(`Release ${version} of ${packages.map(([, name]) => name).join(", ")} (dry run: no tag, no upload, nothing sent to a registry)`);

  console.log("1/7 production-cookie gate");
  const gate = cookieGate(cookieRecord);
  if (gate.faults.length > 0) fail(`the release is blocked:\n${gate.faults.map((line) => `  ${line}`).join("\n")}`);
  for (const line of gate.lines) console.log(line);

  console.log("2/7 clean build and packed-manifest check (pnpm run check:packed)");
  runPnpm(["run", "check:packed"], root, { quiet: true });
  console.log("  ok");

  // Step 4's run is found first: its commit holds the previous release's snapshots, which step 3 compares with.
  const record = JSON.parse(readFileSync(join(root, TESTED_VERSIONS), "utf8"));
  const accepted = acceptRun(record.runs, changedSinceCommit);

  console.log("3/7 check:schema and check:api against the previous release's snapshots, and the CHANGELOG entry");
  if (accepted.refusal) fail(`the release is refused: ${accepted.refusal}`);
  // The previous release's snapshots: at its tag's commit when this clone has the tag, so a snapshot rewritten between
  // releases cannot hide a break; otherwise (no release tagged yet) at the accepted run's commit.
  const tags = git(["for-each-ref", "--format=%(refname:strip=2) %(objectname) %(*objectname)", `refs/tags/${TAG_PREFIX.slice(0, -2)}/`]);
  if (tags.status !== 0) fail(`the release tags could not be read: ${tags.stderr.trim()}`);
  const tagged = previousReleaseTag(tags.stdout.split(/\r?\n/), version);
  const previous = tagged?.commit ?? accepted.run.commit;
  console.log(`  previous release's snapshots: ${tagged === null ? `no earlier release tag here, so those at the accepted run's commit ${previous.slice(0, 12)}` : `those of ${TAG_PREFIX}${tagged.version} at ${previous.slice(0, 12)}`}`);
  const scratch = makeScratch("release-snapshots");
  let schemaBreaks;
  let surfaceProblems;
  let current;
  try {
    const schemaFile = join(scratch, "schema-released.json");
    writeFileSync(schemaFile, gitShow(previous, SCHEMA_SNAPSHOT));
    schemaBreaks = runSchemaCheck(join(root, "scripts", "check-schema.mjs"), ["--against", schemaFile]);
    let released;
    try {
      released = checkSnapshot(JSON.parse(gitShow(previous, API_SNAPSHOT)), `${API_SNAPSHOT} at ${previous}`);
    } catch (error) {
      fail(error.message);
    }
    current = await readSurface(root);
    surfaceProblems = compareSurface(released, current);
  } finally {
    removeScratch(scratch);
  }
  const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  const faults = changelogFaults(changelog, version, schemaBreaks, surfaceProblems);
  if (faults.length > 0) fail(`the release is refused:\n${faults.map((line) => `  ${line}`).join("\n")}`);
  const entry = entryFor(changelog, version);
  console.log(`  ok   against ${previous.slice(0, 12)}: entry [${entry.heading}] names ${schemaBreaks.length} schema and ${surfaceProblems.length} api and wire changes, and its ${breakingItems(entry.lines).length} breaking items have upgrade steps`);

  console.log("4/7 a recorded full-suite run this tree may be released from");
  console.log(`  ok   run ${accepted.run.commit.slice(0, 12)} on ${accepted.run.date}; since then only ${accepted.changed.length === 0 ? "nothing" : accepted.changed.join(", ")} changed`);
  const supported = supportedVersionsPage(readFileSync(join(root, SUPPORTED_VERSIONS), "utf8"), accepted.run);

  console.log(`5/7 pack into ${relativeFolder}/ (ignored by git): one shared version, no workspace: in a packed package.json`);
  const buildClean = treeIsClean();
  const head = git(["rev-parse", "HEAD"]).stdout.trim();
  mkdirSync(folder, { recursive: true });
  for (const [, name] of packages) rmIfPresent(join(folder, tarballName(name, version)));
  rmIfPresent(join(folder, NOTES_FILE));
  rmSync(join(folder, RELEASE_COMMIT_FOLDER), { recursive: true, force: true });
  for (const [directory, name] of packages) {
    runPnpm(["pack", "--pack-destination", folder], join(root, directory), { quiet: true });
    if (!existsSync(join(folder, tarballName(name, version)))) fail(`pnpm pack did not make ${tarballName(name, version)} in ${directory}`);
  }
  const packed = packedFaults(packages.map(([, name]) => ({ name, text: packedManifestText(join(folder, tarballName(name, version))) })), version);
  if (packed.length > 0) fail(`the release is refused:\n${packed.map((line) => `  ${line}`).join("\n")}`);
  const unexpected = readdirSync(folder).filter((file) => file !== NOTES_FILE && file !== RELEASE_COMMIT_FOLDER && !packages.some(([, name]) => tarballName(name, version) === file));
  if (unexpected.length > 0) console.log(`  note: the folder also holds ${unexpected.join(", ")}, which this run did not make`);
  console.log(`  ok   ${packages.length} tarballs at ${version}`);

  console.log(`6/7 the release commit's files in ${relativeFolder}/${RELEASE_COMMIT_FOLDER}/`);
  const releaseFiles = new Map([
    ["CHANGELOG.md", releasedChangelog(changelog, version, today())],
    [API_SNAPSHOT, `${JSON.stringify(current, null, 2)}\n`],
    [SUPPORTED_VERSIONS, supported],
  ]);
  const commitFolder = join(folder, RELEASE_COMMIT_FOLDER);
  for (const [path, text] of releaseFiles) {
    mkdirSync(dirname(join(commitFolder, path)), { recursive: true });
    writeFileSync(join(commitFolder, path), text);
  }
  mkdirSync(dirname(join(commitFolder, SCHEMA_SNAPSHOT)), { recursive: true });
  writeSchemaSnapshot(join(commitFolder, SCHEMA_SNAPSHOT));
  const differing = [...releaseFiles.keys(), SCHEMA_SNAPSHOT].filter((path) => !sameText(readFileSync(join(commitFolder, path), "utf8"), readFileSync(join(root, path), "utf8")));
  for (const path of differing) console.log(`  ${path}: to copy into the tree for the release commit`);
  const isReleaseCommit = buildClean && differing.length === 0;
  if (isReleaseCommit) console.log(`  ok   HEAD ${head.slice(0, 12)} already holds every one of them: it is the release commit`);

  console.log(`7/7 ${NOTES_FILE}: the hashes, the build commit and the tagged commit`);
  const hashes = packages.map(([, name]) => [tarballName(name, version), sha256File(join(folder, tarballName(name, version)))]);
  // The command init prints comes from the built init's own module, so the notes cannot drift from it.
  const { installCommand, tarballNames } = await import(pathToFileURL(join(root, "packages", "core", "dist", "cli", "templates.js")).href);
  const notes = notesText({
    version,
    hashes,
    entry,
    pathCommand: installCommand(version, relativeFolder, root),
    urlCommand: `npm install ${tarballNames(version).map((file) => `<URL prefix>${file}`).join(" ")}`,
    buildCommit: buildClean ? head : `${head} and uncommitted changes`,
    taggedCommit: isReleaseCommit ? head : `none yet: commit the files in ${RELEASE_COMMIT_FOLDER}/${buildClean ? "" : " on a clean tree"}, then run the dry run on that commit`,
    run: `${accepted.run.commit} on ${accepted.run.date}`,
  });
  writeFileSync(join(folder, NOTES_FILE), notes);
  const check = notesFaults(folder, version, packages);
  if (check.length > 0) fail(`the notes do not match the tarballs just made: ${check.join("; ")}`);
  for (const [file, hash] of hashes) console.log(`  ${hash}  ${file}`);
  console.log(`  ${relativeFolder}/${NOTES_FILE} written; each hash line matches its file; tagged commit: ${isReleaseCommit ? head : "none yet"}`);
  console.log("Stopped after the dry run: nothing was tagged, uploaded or published.");
  if (installProof) await runInstallProof({ version, folder, hashes, packages });
}

function rmIfPresent(path) {
  if (existsSync(path)) unlinkSync(path);
}

// ---- the install proof ----

async function runInstallProof({ version, folder, hashes, packages }) {
  console.log("Install proof (an empty scratch project under temp/, offline)");
  const scratch = makeScratch("release-proof");
  try {
    writeFileSync(join(scratch, "package.json"), `${JSON.stringify({ name: "evo-auth-install-proof", version: "0.0.0", private: true, type: "module" }, null, 2)}\n`);
    const tarballs = packages.map(([, name]) => join(folder, tarballName(name, version)));
    // --offline: nothing is fetched (a user with a network does not need it). --ignore-workspace: the scratch project sits inside
    // this repository's checkout, so pnpm must not treat it as a member of the repository's workspace (a user's project needs
    // neither). No --ignore-scripts: the install must work with every script allowed.
    runPnpm(["add", ...tarballs, "--offline", "--ignore-workspace"], scratch, { quiet: true });
    for (const [, name] of packages) {
      const manifestPath = join(scratch, "node_modules", ...name.split("/"), "package.json");
      if (!existsSync(manifestPath)) fail(`the install left no ${name} in the scratch project`);
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      const scripts = Object.keys(manifest.scripts ?? {}).filter((script) => ["prepare", "preinstall", "install", "postinstall"].includes(script));
      if (scripts.length > 0) fail(`${name} installed with the script ${scripts.join(", ")}`);
    }
    console.log(`  installed by file path: ${tarballs.map((file) => basename(file)).join(", ")}; no install script`);

    const bin = join(scratch, "node_modules", "@evo-auth", "core", "dist", "cli", "bin.js");
    const run = (args) => spawnSync(process.execPath, [bin, ...args], { cwd: scratch, encoding: "utf8", windowsHide: true });
    const init = run(["init", "--from", folder]);
    if (init.status !== 0) fail(`evo-auth init exited ${init.status}: ${(init.stderr || init.stdout).trim().split("\n")[0]}`);
    const command = init.stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => line.startsWith("npm install "));
    if (command === undefined) fail("evo-auth init printed no install command");
    const printed = [...command.matchAll(/([^\s"\\/]+\.tgz)/g)].map((match) => match[1]);
    // init prints the install command of a Convex app: the tarballs its own module names for this version, each of
    // which this run made.
    const { tarballNames } = await import(pathToFileURL(join(root, "packages", "core", "dist", "cli", "templates.js")).href);
    const expected = tarballNames(version);
    if (printed.join() !== expected.join() || !expected.every((file) => hashes.some(([made]) => made === file))) fail(`evo-auth init printed the tarballs ${printed.join(", ")}, not ${expected.join(", ")}`);
    console.log(`  evo-auth init printed an install command naming ${printed.join(", ")}`);

    const checked = run(["check"]);
    const firstLine = (checked.stdout || checked.stderr).trim().split("\n")[0] ?? "";
    if (checked.status === null || checked.status > 1 || firstLine === "") fail(`evo-auth check did not run: exit ${checked.status}, ${(checked.stderr || checked.stdout).trim().slice(0, 200)}`);
    console.log(`  evo-auth check ran: exit ${checked.status}, first line: ${firstLine}`);

    const tampered = join(scratch, "tampered");
    mkdirSync(tampered);
    for (const [file] of hashes) copyFileSync(join(folder, file), join(tampered, file));
    copyFileSync(join(folder, NOTES_FILE), join(tampered, NOTES_FILE));
    flipByte(join(tampered, hashes[0][0]));
    const found = notesFaults(tampered, version, packages);
    if (found.length !== 1 || !found[0].startsWith(`${hashes[0][0]} no longer matches its line in the notes`)) fail(`a tarball with one byte changed was not caught as expected: ${found.join("; ") || "no fault"}`);
    console.log(`  one byte of ${hashes[0][0]} changed: ${found[0].split(": ")[0]}`);
  } finally {
    removeScratch(scratch);
  }
}

function flipByte(path) {
  const bytes = readFileSync(path);
  bytes[Math.floor(bytes.length / 2)] ^= 0x01;
  writeFileSync(path, bytes);
}

// ---- the self-test ----

// Each fixture: directory name, and the text its failure must contain (null: it must pass). A fixture may hold
// schema-problems.txt (the lines check:schema stands for) and surface-problems.json (the problems check:api stands for).
const CHANGELOG_FIXTURES = [
  ["no-breaking-changes", null],
  ["unreleased-entry", null],
  ["breaking-with-upgrade-line", null],
  ["breaking-with-numbered-steps", null],
  ["schema-break-listed-with-steps", null],
  ["schema-new-required-field-listed", null],
  ["schema-break-not-listed", 'breaking change "field-removed: table users, field displayName is gone" is not listed under "### Breaking changes"'],
  ["schema-break-names-table-only", 'breaking change "validator-changed: table sessions, field expiresAt changed its validator from number to string" is not listed under'],
  ["schema-break-without-steps", 'breaking change "became-required: table users, field bannedAt was optional and is now required" is listed without upgrade steps'],
  ["declared-break-without-steps", 'breaking change "Removed the createGetAuth option basePath." has no upgrade steps'],
  ["schema-break-in-older-entry", 'breaking change "table-removed: table accounts is gone" is not listed under'],
  ["schema-break-unknown-form", "which cannot be matched to a breaking change in the entry"],
  ["no-entry-for-version", "has no entry for version 0.1.0"],
  ["two-entries-for-version", "more than one entry headed [0.1.0]"],
  ["api-break-listed-with-steps", null],
  ["api-break-not-listed", '"export-removed: @evo-auth/core entry . no longer exports createGetAuth" is not listed under "### Breaking changes"'],
  ["api-declaration-not-breaking", null],
  ["api-declaration-unmarked", '"declaration-changed: @evo-auth/core entry .: the declaration of AuthOptions changed" is not listed under "### Breaking changes" with upgrade steps, or under "### Changed" marked "not breaking"'],
  ["wire-break-without-steps", 'breaking change "cookie-changed: the evo_session cookie changed: Path / -> basePath" is listed without upgrade steps'],
  ["schema-and-api-breaks-listed", null],
];
const COOKIE_FIXTURES = [
  ["all-gated-linux", null],
  ["webkit-windows-recorded", null],
  ["missing-webkit-record", "no recorded production run for webkit"],
  ["leg-did-not-run", "production run of firefox on linux did not run its leg"],
  ["chromium-sent-planted-uat", 'chromium on linux, case "production: sibling plants, signed in" sent a planted value as a real cookie (1 as the uat, 0 as the session cookie)'],
  ["firefox-sent-planted-session", "firefox on linux, case \"production: sibling plants, signed in\" sent a planted value as a real cookie (0 as the uat, 1 as the session cookie)"],
  ["webkit-linux-sent-planted-uat", 'webkit on linux, case "production: sibling plants, signed in" sent a planted value as a real cookie'],
  ["reader-read-planted", "the reader returned 1 planted values as product cookies"],
  ["strict-finding", "has 2 findings against the strict rule"],
  ["chromium-recorded-not-gated", 'chromium on linux must be gated by the strict rule, and its record says gate "recorded"'],
  ["webkit-linux-recorded-not-gated", 'webkit on linux must be gated by the strict rule, and its record says gate "recorded"'],
  ["webkit-windows-unlabelled", `must be recorded, not gated, and labelled ${NON_CONFORMING_LABEL}`],
  ["webkit-windows-gated", `must be recorded, not gated, and labelled ${NON_CONFORMING_LABEL}`],
  ["not-json", "chromium-production.json is not valid JSON"],
  ["wrong-browser", 'it records the browser "firefox", not chromium'],
  ["no-cases", "firefox-production.json is not a valid record: it holds no cases"],
];
// Step 4's fixtures under scripts/fixtures/release/full-suite: tested-versions.json, changed.json (what differs since each
// commit, null for a commit not in the history) and, for one that is accepted, the supported-versions page before and the
// rows it must get. Each: directory name, the text its refusal must hold (null: accepted), and the accepted run's commit.
const FULL_SUITE_FIXTURES = [
  ["no-run", "holds no recorded full-suite run", null],
  ["outside-file-differs", "files outside the release records differ between the newest recorded run (bbbbbbbbbbbb, 2026-11-20) and this tree: packages/core/src/index.ts", null],
  ["unknown-commit", "the newest recorded run's commit cccccccccccc is not in this repository's history", null],
  ["only-release-records-differ", null, "dddddddddddddddddddddddddddddddddddddddd"],
  ["newest-run-accepted", null, "ffffffffffffffffffffffffffffffffffffffff"],
];
// Step 5's fixtures under scripts/fixtures/release/packed: one folder per case, each holding the packed package.json of
// every package as <unscoped name>.json, all at version 0.1.0.
const PACKED_FIXTURES = [
  ["ok", null],
  ["workspace-left", "the packed package.json of @evo-auth/react still holds workspace: at peerDependencies.@evo-auth/core"],
  ["version-differs", 'the packed package.json of @evo-auth/server has version "0.1.1", not the shared 0.1.0'],
];
// The package list's fixtures under scripts/fixtures/release/workspace: a pnpm-workspace.yaml and its members.
const WORKSPACE_FIXTURES = [
  ["members", ["@evo-auth/core", "@evo-auth/convex", "@evo-auth/zeta"], null],
  ["unread-pattern", null, 'lists "packages/**", a pattern this script does not read'],
];

// The released snapshot of the component with one break of each kind cut into it, so that comparing the built component with
// it makes check-schema.mjs print one problem of every kind: a table and a field the component no longer has, a field it
// retyped, a field that was optional and is required now, and a required field the snapshot did not have.
function snapshotWithBreaks() {
  const snapshot = JSON.parse(readFileSync(join(root, SCHEMA_SNAPSHOT), "utf8"));
  const { tables } = snapshot;
  tables.legacyTable = { fields: { name: { validator: "string", optional: false } }, indexes: {} };
  tables.users.fields.legacyName = { validator: "string", optional: false };
  tables.sessions.fields.createdAt.validator = "string";
  tables.users.fields.updatedAt.optional = true;
  delete tables.accounts.fields.login;
  return snapshot;
}

// Runs check-schema.mjs against the built component and snapshotWithBreaks(), as the dry run does (--against a file of
// its own), and returns the problem lines it prints.
function realSchemaProblems() {
  const built = join(root, "packages", "convex", "dist", "component", "schema.js");
  if (!existsSync(built)) fail("the real schema check needs the built component: run `pnpm build` first (packages/convex/dist/component/schema.js is missing)");
  const scratch = makeScratch("release-schema");
  try {
    const file = join(scratch, "released.json");
    writeFileSync(file, `${JSON.stringify(snapshotWithBreaks(), null, 2)}\n`);
    return runSchemaCheck(join(root, "scripts", "check-schema.mjs"), ["--against", file]);
  } finally {
    removeScratch(scratch);
  }
}

async function selfTest() {
  let failed = false;
  const report = (ok, line) => {
    console.log(`  ${ok ? "ok  " : "FAIL"} ${line}`);
    if (!ok) failed = true;
  };
  const expectOutcome = (name, faults, expected) => {
    if (expected === null) return report(faults.length === 0, faults.length === 0 ? `${name} passes` : `${name} should pass but fails: ${faults.join("; ")}`);
    // Every fault must be the stated one: a fixture that also fails for another reason is not proving its own.
    if (faults.length === 0 || !faults.every((fault) => fault.includes(expected))) return report(false, `${name} did not fail only with "${expected}" (got: ${faults.join("; ") || "no fault"})`);
    report(true, `${name} fails: ${faults[0]}`);
  };
  const listed = (directory, known) => {
    for (const entry of readdirSync(directory)) if (!known.some(([name]) => name === entry)) report(false, `fixture ${relative(root, join(directory, entry))} is not listed in this script`);
  };
  const readLines = (file) => (existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean) : []);
  const readJsonFile = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback);

  console.log("CHANGELOG fixtures (each lists the schema and api problems it stands for):");
  listed(join(fixtureRoot, "changelog"), CHANGELOG_FIXTURES);
  for (const [name, expected] of CHANGELOG_FIXTURES) {
    const directory = join(fixtureRoot, "changelog", name);
    const faults = changelogFaults(readFileSync(join(directory, "CHANGELOG.md"), "utf8"), "0.1.0", readLines(join(directory, "schema-problems.txt")), readJsonFile(join(directory, "surface-problems.json"), []));
    expectOutcome(`changelog/${name}`, faults, expected);
  }

  console.log("The real schema check on a schema with one break of each kind (check-schema.mjs --against a file; its output is the rule's input):");
  const problems = realSchemaProblems();
  const kinds = problems.map((problem) => problem.split(":")[0]);
  report(problems.length === SCHEMA_KINDS.length && SCHEMA_KINDS.every((kind) => kinds.includes(kind)), `check-schema printed ${problems.length} problems, one of each kind: ${kinds.join(", ")}`);
  for (const problem of problems) report(parseSchemaProblem(problem) !== null, `the rule reads "${problem}"`);
  const schemaRun = (name) => readFileSync(join(fixtureRoot, "schema-run", name, "CHANGELOG.md"), "utf8");
  expectOutcome("schema-run/listed (every break listed with steps)", changelogFaults(schemaRun("listed"), "0.1.0", problems), null);
  expectOutcome(
    "schema-run/unlisted (the accounts login break left out)",
    changelogFaults(schemaRun("unlisted"), "0.1.0", problems),
    'breaking change "new-required-field: table accounts, field login is new and required" is not listed under "### Breaking changes"',
  );

  console.log("The real api check on the built packages against their own snapshot with an export removed (check:api's comparison is the rule's input):");
  const current = await readSurface(root);
  const released = structuredClone(current);
  released.api["@evo-auth/core"]["."].removedForTheSelfTest = { kind: "value", text: "function removedForTheSelfTest():void;" };
  const apiProblems = compareSurface(released, current);
  report(apiProblems.length === 1 && apiProblems[0].kind === "export-removed", `check:api found ${apiProblems.map((problem) => problem.line).join("; ") || "nothing"}`);
  expectOutcome("an entry that does not list it", changelogFaults("## [0.1.0]\n\n### Added\n\n- A thing.\n", "0.1.0", [], apiProblems), '"export-removed: @evo-auth/core entry . no longer exports removedForTheSelfTest" is not listed');
  expectOutcome("an entry that lists it with steps", changelogFaults("## [0.1.0]\n\n### Breaking changes\n\n- `removedForTheSelfTest` is gone. Upgrade: stop calling it.\n", "0.1.0", [], apiProblems), null);

  console.log("Step 3's previous release, read from the tags:");
  const [a, b, c] = ["a", "b", "c"].map((letter) => letter.repeat(40));
  const tagLines = [`evo-auth/v0.1.0 ${"9".repeat(40)} ${a}`, `evo-auth/v0.2.0 ${b} `, `evo-auth/v0.10.0 ${c} `, `other/v0.1.5 ${c} `, "evo-auth/vnext x "];
  report(previousReleaseTag(tagLines, "0.3.0")?.commit === b, "for 0.3.0: evo-auth/v0.2.0, a lightweight tag, at its commit");
  report(previousReleaseTag(tagLines, "0.2.0")?.commit === a, "for 0.2.0: evo-auth/v0.1.0, an annotated tag, through to its commit");
  report(previousReleaseTag(tagLines, "0.11.0")?.version === "0.10.0", "versions compare by number: 0.10.0 is above 0.2.0");
  report(previousReleaseTag(tagLines, "0.1.0") === null && previousReleaseTag([], "0.1.0") === null, "no tag below the version: none, and the snapshots are read at the accepted run's commit");

  console.log("Production-cookie fixtures:");
  listed(join(fixtureRoot, "cookies"), COOKIE_FIXTURES);
  for (const [name, expected] of COOKIE_FIXTURES) expectOutcome(`cookies/${name}`, cookieGate(join(fixtureRoot, "cookies", name)).faults, expected);

  console.log("Step 4, the recorded full-suite run (tested-versions.json and what differs since each run's commit):");
  listed(join(fixtureRoot, "full-suite"), FULL_SUITE_FIXTURES);
  for (const [name, expected, acceptedCommit] of FULL_SUITE_FIXTURES) {
    const directory = join(fixtureRoot, "full-suite", name);
    const record = readJsonFile(join(directory, "tested-versions.json"), { runs: [] });
    const changed = readJsonFile(join(directory, "changed.json"), {});
    const decision = acceptRun(record.runs, (commit) => (commit in changed ? changed[commit] : null));
    if (expected !== null) {
      expectOutcome(`full-suite/${name}`, decision.refusal ? [decision.refusal] : [], expected);
      continue;
    }
    if (decision.refusal) {
      report(false, `full-suite/${name} should be accepted but is refused: ${decision.refusal}`);
      continue;
    }
    report(decision.run.commit === acceptedCommit, `full-suite/${name} accepts run ${decision.run.commit.slice(0, 12)} (only ${decision.changed.join(", ") || "nothing"} differs)`);
    const page = supportedVersionsPage(readFileSync(join(directory, "supported-versions.md"), "utf8"), decision.run);
    report(sameText(page, readFileSync(join(directory, "expected-supported-versions.md"), "utf8")), `full-suite/${name} writes the supported-versions rows from that run`);
  }

  console.log("Step 5, one shared version and no workspace: in a packed package.json:");
  report(versionFaults([["@evo-auth/core", "0.1.0"], ["@evo-auth/react", "0.1.0"]]).length === 0, "the same version in every package passes");
  expectOutcome("a version that differs between packages", versionFaults([["@evo-auth/core", "0.1.0"], ["@evo-auth/react", "0.2.0"]]), "the packages do not share one version: @evo-auth/core 0.1.0, @evo-auth/react 0.2.0");
  listed(join(fixtureRoot, "packed"), PACKED_FIXTURES);
  for (const [name, expected] of PACKED_FIXTURES) {
    const directory = join(fixtureRoot, "packed", name);
    const manifests = readdirSync(directory).sort().map((file) => {
      const text = readFileSync(join(directory, file), "utf8");
      return { name: JSON.parse(text).name, text };
    });
    expectOutcome(`packed/${name}`, packedFaults(manifests, "0.1.0"), expected);
  }

  console.log("The package list, read from the workspace:");
  listed(join(fixtureRoot, "workspace"), WORKSPACE_FIXTURES);
  for (const [name, expectedNames, expectedFault] of WORKSPACE_FIXTURES) {
    let names = null;
    let fault = null;
    try {
      names = workspacePackages(join(fixtureRoot, "workspace", name)).map(([, packageName]) => packageName);
    } catch (error) {
      fault = error.message;
    }
    if (expectedFault !== null) expectOutcome(`workspace/${name}`, fault === null ? [] : [fault], expectedFault);
    else report(fault === null && names.join() === expectedNames.join(), `workspace/${name} lists ${names?.join(", ") ?? fault}: core first, the private members left out`);
  }
  const realNames = releasedPackages().map(([, name]) => name);
  report(realNames[0] === "@evo-auth/core" && realNames.length >= 5, `this workspace releases ${realNames.join(", ")}`);

  console.log("Tarballs against the notes, and the notes' two commits (generated files, no real tarball):");
  const scratch = makeScratch("release-self-test");
  try {
    const version = "0.1.0";
    const packages = releasedPackages();
    const bytes = new Map();
    const hashes = packages.map(([, name]) => {
      const file = tarballName(name, version);
      const data = randomBytes(2048);
      bytes.set(file, data);
      writeFileSync(join(scratch, file), data);
      return [file, sha256(data)];
    });
    const commit = "0123456789abcdef0123456789abcdef01234567";
    const notes = notesText({ version, hashes, entry: { heading: version, lines: [] }, pathCommand: "npm install", urlCommand: "npm install", buildCommit: commit, taggedCommit: commit, run: `${commit} on 2026-11-16` });
    writeFileSync(join(scratch, NOTES_FILE), notes);
    expectOutcome("tarballs untouched", notesFaults(scratch, version, packages), null);
    const parsed = readNotes(notes);
    report(parsed.version === version && parsed.taggedCommit === commit && parsed.hashes.size === packages.length, `the notes name the tagged commit as --tag-check reads it (${parsed.taggedCommit})`);
    report(/^- Build commit: 0123456789abcdef/m.test(notes), "the notes name the build commit apart from the tagged commit");
    const notYet = readNotes(notesText({ version, hashes, entry: { heading: version, lines: [] }, pathCommand: "", urlCommand: "", buildCommit: `${commit} and uncommitted changes`, taggedCommit: "none yet: commit the files in release-commit/, then run the dry run on that commit", run: "" }));
    report(notYet.taggedCommit === null, "notes that name no tagged commit give --tag-check none");
    flipByte(join(scratch, hashes[1][0]));
    expectOutcome(`one byte of ${hashes[1][0]} changed`, notesFaults(scratch, version, packages), `${hashes[1][0]} no longer matches its line in the notes`);
    const faults = notesFaults(scratch, version, packages);
    report(faults.length === 1, `only the changed tarball is named (${faults.length} faults)`);

    console.log("--verify-published (a registry stood in for by a function; nothing is fetched):");
    report(registryTarballUrl(NPM_REGISTRY, "@evo-auth/core", version) === "https://registry.npmjs.org/@evo-auth/core/-/core-0.1.0.tgz", `the tarball of @evo-auth/core is read from ${registryTarballUrl(NPM_REGISTRY, "@evo-auth/core", version)}`);
    const served = (changed) => async (url) => {
      const [, name] = packages.find(([, one]) => registryTarballUrl("http://registry.test", one, version) === url) ?? [];
      if (name === undefined) return null;
      const data = Buffer.from(bytes.get(tarballName(name, version)));
      if (changed === name) data[7] ^= 0x01;
      if (changed === `missing ${name}`) return null;
      return data;
    };
    expectOutcome("every published tarball as packed", await publishedFaults({ registry: "http://registry.test", version, packages, notes: parsed, fetchBytes: served(null) }), null);
    expectOutcome("one byte of the published @evo-auth/react changed", await publishedFaults({ registry: "http://registry.test", version, packages, notes: parsed, fetchBytes: served("@evo-auth/react") }), "@evo-auth/react@0.1.0: the published tarball does not match the notes");
    expectOutcome("@evo-auth/server not published", await publishedFaults({ registry: "http://registry.test", version, packages, notes: parsed, fetchBytes: served("missing @evo-auth/server") }), "@evo-auth/server@0.1.0: the registry has no tarball at http://registry.test/@evo-auth/server/-/server-0.1.0.tgz");
  } finally {
    removeScratch(scratch);
  }

  console.log("--tag-check's decision (pure: the notes' commit, the ancestry result and the existing tags):");
  const tagged = "1111111111111111111111111111111111111111";
  const other = "2222222222222222222222222222222222222222";
  const commands = TAG_COMMANDS("0.1.0", tagged);
  const decide = (input) => tagDecision({ version: "0.1.0", taggedCommit: tagged, isAncestor: true, localTag: null, remoteTag: null, ...input });
  expectOutcome("notes that name no tagged commit", [decide({ taggedCommit: null }).refusal].filter(Boolean), "the notes of 0.1.0 name no tagged commit");
  expectOutcome("a tagged commit that is not an ancestor of origin/main", [decide({ isAncestor: false }).refusal].filter(Boolean), `the tagged commit ${tagged} is not an ancestor of origin/main`);
  expectOutcome("a local tag that names another commit", [decide({ localTag: other }).refusal].filter(Boolean), `the tag evo-auth/v0.1.0 here names ${other}`);
  expectOutcome("origin's tag that names another commit", [decide({ remoteTag: other }).refusal].filter(Boolean), `the tag evo-auth/v0.1.0 on origin names ${other}`);
  expectOutcome("origin's tag naming another commit while the local one is right", [decide({ localTag: tagged, remoteTag: other }).refusal].filter(Boolean), "on origin names");
  report(JSON.stringify(decide({}).commands) === JSON.stringify([commands.tag, commands.push]), `no tag yet: prints both commands: ${decide({}).commands?.join(" ; ")}`);
  report(commands.tag === `git tag -a evo-auth/v0.1.0 ${tagged} -m "Evo Auth 0.1.0"` && commands.push === "git push origin refs/tags/evo-auth/v0.1.0", "the commands are the ruling's two, word for word");
  report(JSON.stringify(decide({ localTag: tagged }).commands) === JSON.stringify([commands.push]), "the tag made here only: prints the push alone");
  report(decide({ localTag: tagged, remoteTag: tagged }).done?.includes(`resolves to the tagged commit ${tagged}`) === true, "origin's tag names the tagged commit: reports it, no command");
  report(decide({ remoteTag: tagged }).done !== undefined, "origin's tag names the tagged commit, none here: reports it");
  report(remoteTagCommit(`${other}\trefs/tags/evo-auth/v0.1.0\n${tagged}\trefs/tags/evo-auth/v0.1.0^{}\n`, "evo-auth/v0.1.0") === tagged, "an annotated tag on origin is read through to its commit");
  report(remoteTagCommit("", "evo-auth/v0.1.0") === null, "no tag on origin reads as none");

  console.log("The full-suite record is written only from a clean tree (scripts/run-gate.mjs --self-test, its record cases):");
  const gate = spawnSync(process.execPath, [join(root, "scripts", "run-gate.mjs"), "--self-test"], { cwd: root, encoding: "utf8", windowsHide: true });
  const recordLines = gate.stdout.split(/\r?\n/).filter((line) => /^\s+(ok|FAIL)\s+record case /.test(line));
  report(gate.status === 0 && recordLines.some((line) => line.includes("not recorded")), `run-gate's self-test exits ${gate.status}; ${recordLines.length} record cases, ${recordLines.filter((line) => line.includes("not recorded")).length} of them refused`);

  console.log("The publishing step is gone and nothing here tags or pushes:");
  const self = fileURLToPath(import.meta.url);
  for (const flag of ["--tag-and-upload", "--go-ahead"]) {
    const run = spawnSync(process.execPath, [self, flag], { cwd: root, encoding: "utf8", windowsHide: true });
    report(run.status === 1 && run.stderr.includes(`${flag} is retired`), `${flag} is refused (exit ${run.status}): ${run.stderr.trim().split("\n")[0]}`);
  }
  const source = readFileSync(self, "utf8");
  const spawnsTagOrPush = /git\(\s*\[\s*"(tag|push)"|spawnSync\(\s*"git"\s*,\s*\[\s*"(tag|push)"/.test(source);
  report(!spawnsTagOrPush, "release.mjs gives git no tag or push command");

  if (failed) fail("the self-test found a fixture that did not behave as required");
  console.log("release self-test: every fixture behaved as required");
}

// ---- main ----

const RETIRED = new Set(["--tag-and-upload", "--go-ahead"]);

async function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  const flags = new Set();
  let cookieRecord = DEFAULT_COOKIE_RECORD;
  let publishedVersion = null;
  let registry = null;
  try {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (RETIRED.has(arg)) {
        fail(`${arg} is retired (review 21 A2): publishing is the owner's npm stage commands, and the tag is his, made with the commands \`pnpm run release --tag-check\` prints`);
      } else if (arg === "--cookie-record") {
        const value = args[++i];
        if (value === undefined || value.startsWith("--")) fail("--cookie-record needs a folder");
        cookieRecord = resolve(value);
      } else if (arg === "--verify-published") {
        const value = args[++i];
        if (value === undefined || !/^\d+\.\d+\.\d+$/.test(value)) fail("--verify-published needs a version, MAJOR.MINOR.PATCH");
        publishedVersion = value;
        flags.add(arg);
      } else if (arg === "--registry") {
        const value = args[++i];
        if (value === undefined || value.startsWith("--")) fail("--registry needs a URL");
        registry = checkRegistry(value);
      } else if (["--install-proof", "--self-test", "--tag-check"].includes(arg)) {
        if (flags.has(arg)) fail(`${arg} is given more than once`);
        flags.add(arg);
      } else {
        fail(`unknown argument ${arg}; the options are --install-proof, --self-test, --verify-published <version> [--registry <url>], --tag-check and --cookie-record <folder>`);
      }
    }
    const modes = ["--self-test", "--verify-published", "--tag-check"].filter((flag) => flags.has(flag));
    if (modes.length > 1) fail(`${modes.join(" and ")} cannot be given together`);
    if (registry !== null && !flags.has("--verify-published")) fail("--registry goes with --verify-published only");
    if (modes.length === 1 && (flags.has("--install-proof") || cookieRecord !== DEFAULT_COOKIE_RECORD)) fail(`${modes[0]} takes no --install-proof or --cookie-record`);
    if (flags.has("--self-test")) return await selfTest();
    if (flags.has("--verify-published")) return await verifyPublished({ version: publishedVersion, registry: registry ?? NPM_REGISTRY });
    if (flags.has("--tag-check")) return tagCheck();
    await dryRun({ cookieRecord, installProof: flags.has("--install-proof") });
  } catch (error) {
    console.error(error instanceof ReleaseError ? `release: ${error.message}` : (error?.stack ?? String(error)));
    process.exitCode = 1;
  }
}

await main();
