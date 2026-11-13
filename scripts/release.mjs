// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0006 REQ-0050 REQ-0063 REQ-0073 REQ-0074 REQ-0085 ARC-0028 ARC-0032 IMP-0027 TST-0035
// Release script (ARC-0028, REQ-0063, REQ-0074, REQ-0085, TST-0035). Node built-ins only.
//
//   pnpm run release                       dry run, the default. In order: (1) the production-cookie gate, (2) a clean build and
//                                          the packed-manifest check (pnpm run check:packed), (3) the CHANGELOG rule, (4) pnpm
//                                          pack of the four packages into temp/release/<version>/, (5) release-notes.md with
//                                          one SHA-256 line per tarball. It stops there: no tag, no upload, nothing sent to npm.
//   pnpm run release --install-proof       the dry run, then an empty scratch project under temp/ installs the four tarballs
//                                          by file path, `evo-auth init` there prints the install command, `evo-auth check`
//                                          runs, and a copy of the tarballs with one byte changed is shown not to match the notes
//   pnpm run release --self-test           every fixture under scripts/fixtures/release, a run of the real check-schema.mjs on a
//                                          schema with breaks, the tamper check on generated files and the refusals of the tag
//                                          and upload step; it needs `pnpm build` done, and no network
//   pnpm run release --tag-and-upload      the publishing step alone. It refuses without --go-ahead and when no git remote is
//                                          configured; the owner gives the go-ahead for each release, so nothing here passes it
//   --cookie-record <folder>               where the recorded production-cookie run is read from
//                                          (default temp/acceptance/cookie-probe)
//
// Output goes to temp/release/<shared version>/, and temp/ is ignored by git, so no tarball or notes file is tracked.
//
// The CHANGELOG rule (REQ-0085). The entry of a release is the section headed `## [<version>]` or, while the release is
// being prepared, `## [Unreleased]`, up to the next `## ` heading. A release is refused when the entry does not list
// every breaking change with its upgrade steps. The breaking changes are two sets:
//   - the component-table changes `pnpm check:schema` finds against the previous release's snapshot: the script runs the
//     check and takes each line it fails with, in the form the check prints, `<kind>: table <table>[, field <field>] ...`
//     with kind table-removed, field-removed, validator-changed, became-required or new-required-field, so a break cannot
//     be left out by not writing it down. A line of any other form refuses the release as unmatched;
//   - every top-level list item the entry writes under its `### Breaking changes` heading.
// A listed change is a top-level list item under `### Breaking changes`; a table-field break is listed when the item names
// the table and the field. An item has its upgrade steps when its text holds `Upgrade:` followed by text, or an indented
// numbered list. An entry with no breaking change needs neither the heading nor any steps.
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

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "release");
const tempRoot = join(root, "temp");
const PACKAGES = [
  ["packages/core", "@evo-auth/core"],
  ["packages/convex", "@evo-auth/convex"],
  ["packages/react", "@evo-auth/react"],
  ["packages/server", "@evo-auth/server"],
];
const BROWSERS = ["chromium", "firefox", "webkit"];
const NOTES_FILE = "release-notes.md";
const NON_CONFORMING_LABEL = "non-conforming-test-build";
const DEFAULT_COOKIE_RECORD = join(tempRoot, "acceptance", "cookie-probe");

// A failure the script expects and explains; main() prints its message, without a stack, and exits 1.
class ReleaseError extends Error {}

function fail(message) {
  throw new ReleaseError(message);
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// ---- the shared version and the tarball names ----

function tarballName(packageName, version) {
  return `${packageName.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;
}

function sharedVersion() {
  const versions = PACKAGES.map(([directory, name]) => {
    const manifest = JSON.parse(readFileSync(join(root, directory, "package.json"), "utf8"));
    if (manifest.name !== name) fail(`${directory}/package.json is named ${manifest.name}, expected ${name}`);
    return manifest.version;
  });
  if (new Set(versions).size !== 1) fail(`the packages do not share one version: ${PACKAGES.map(([, name], i) => `${name} ${versions[i]}`).join(", ")}`);
  if (typeof versions[0] !== "string" || !/^\d+\.\d+\.\d+$/.test(versions[0])) fail(`the shared version "${versions[0]}" is not a plain MAJOR.MINOR.PATCH version`);
  return versions[0];
}

// ---- the CHANGELOG rule ----

// The entry of `version` (or [Unreleased]) as { heading, lines }, or a fault.
function entryFor(text, version) {
  const lines = text.split(/\r?\n/);
  const headings = [];
  lines.forEach((line, index) => {
    const match = /^## \[([^\]]*)\]/.exec(line);
    if (match) headings.push({ name: match[1], index });
    else if (line.startsWith("## ")) headings.push({ name: null, index });
  });
  const named = headings.filter((heading) => heading.name === version);
  if (named.length > 1) return { fault: `CHANGELOG.md has more than one entry headed [${version}]` };
  const chosen = named[0] ?? headings.find((heading) => heading.name === "Unreleased");
  if (chosen === undefined) {
    return { fault: `CHANGELOG.md has no entry for version ${version}: it needs a "## [${version}]" heading, or "## [Unreleased]" while the release is being prepared` };
  }
  const next = headings.find((heading) => heading.index > chosen.index);
  return { heading: chosen.name, lines: lines.slice(chosen.index + 1, next === undefined ? lines.length : next.index) };
}

// The top-level list items under the entry's "### Breaking changes" heading, each as its text with its indented lines.
function breakingItems(lines) {
  const items = [];
  let inSection = false;
  for (const line of lines) {
    const heading = /^### (.*?)\s*$/.exec(line);
    if (heading) {
      inSection = heading[1].toLowerCase() === "breaking changes";
      continue;
    }
    if (!inSection) continue;
    if (/^[-*] /.test(line)) items.push(line);
    else if (items.length > 0) items[items.length - 1] += `\n${line}`;
  }
  return items;
}

const hasUpgradeSteps = (item) => /^\s+\d+\.\s+\S/m.test(item) || /\bUpgrade:\s*\S/.test(item);
const namesWord = (text, word) => new RegExp(`(?<![\\w])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`).test(text);
const shorten = (text) => (text.length > 70 ? `${text.slice(0, 67)}...` : text);

// Returns the faults of the CHANGELOG rule for `version`; `schemaBreaks` is the list of lines check:schema failed with.
function changelogFaults(text, version, schemaBreaks) {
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
  // Every other item under the heading is a declared breaking change and needs its steps too.
  for (const item of items) {
    if (!named.has(item) && !hasUpgradeSteps(item)) {
      faults.push(`${label}: breaking change "${shorten(item.split("\n")[0].replace(/^[-*] /, ""))}" has no upgrade steps (give an "Upgrade:" line or a numbered list under it)`);
    }
  }
  return faults;
}

// The kinds of problem scripts/check-schema.mjs prints, each as `<kind>: table <table>` with `, field <field>` for every
// kind but the first: `table-removed: table users is gone`, `field-removed: table users, field a is gone`,
// `validator-changed: ...`, `became-required: ...` and `new-required-field: ...`. A line of any other form is not guessed at.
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

// Runs the check-schema script at `script` (its own folder tree is the repository it reads) and returns the problems it names.
function runSchemaCheck(script) {
  const result = spawnSync(process.execPath, [script], { cwd: dirname(dirname(script)), encoding: "utf8", windowsHide: true });
  if (result.error) fail(`the schema check could not be started: ${result.error.message}`);
  const found = schemaProblemsIn(result.stdout);
  if (result.status !== 0 && found.length === 0) fail(`the schema check failed without naming a table: ${(result.stderr || result.stdout).trim().split("\n").pop()}`);
  return found;
}

const schemaBreaks = () => runSchemaCheck(join(root, "scripts", "check-schema.mjs"));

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

// ---- tarballs, notes and their hashes ----

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

function notesText({ version, hashes, entry, pathCommand, urlCommand }) {
  return [
    `# EVO_AUTH ${version} release notes`,
    "",
    "## SHA-256",
    "",
    ...hashes.map(([file, hash]) => `${hash}  ${file}`),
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

// The faults of a folder of tarballs against its notes: each expected tarball needs exactly one hash line, and its file
// must hash to it.
function notesFaults(folder, version) {
  const notesPath = join(folder, NOTES_FILE);
  if (!existsSync(notesPath)) return [`${NOTES_FILE} is missing in ${folder}`];
  const lines = [...readFileSync(notesPath, "utf8").matchAll(/^([0-9a-f]{64}) {2}(\S+\.tgz)$/gm)].map((match) => [match[2], match[1]]);
  const faults = [];
  for (const [, name] of PACKAGES) {
    const file = tarballName(name, version);
    const matching = lines.filter(([listed]) => listed === file);
    if (matching.length !== 1) {
      faults.push(`the notes hold ${matching.length} hash lines for ${file}, expected 1`);
      continue;
    }
    if (!existsSync(join(folder, file))) faults.push(`${file} is missing`);
    else if (sha256(join(folder, file)) !== matching[0][1]) faults.push(`${file} no longer matches its line in the notes: the notes say ${matching[0][1]}, the file is ${sha256(join(folder, file))}`);
  }
  for (const [listed] of lines) {
    if (!PACKAGES.some(([, name]) => tarballName(name, version) === listed)) faults.push(`the notes hold a hash line for ${listed}, which is not one of the release's tarballs`);
  }
  return faults;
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

function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true });
  if (result.error) fail(`git could not be started: ${result.error.message}`);
  return result;
}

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

// ---- the tag and upload step ----

// The reason the tag and upload step refuses, or null. Pure: the caller says whether the flag was given and which remotes exist.
function publishRefusal({ goAhead, remotes }) {
  if (!goAhead) return "tag and upload refused: it needs --go-ahead, which is passed only after the owner has said go for this release; every release needs a fresh go-ahead";
  if (remotes.length === 0) return "tag and upload refused: this repository has no git remote configured; the owner provides one before a release is uploaded (REQ-0050)";
  if (!remotes.includes("origin")) return `tag and upload refused: no remote named origin (the remotes are ${remotes.join(", ")})`;
  return null;
}

// The faults that stop a tag: the CHANGELOG file is missing, the entry is still [Unreleased], or the versioned entry fails the
// CHANGELOG rule. The heading is renamed between the dry run and the tag, so the rule runs again here on the entry as it now
// is. `getSchemaBreaks` is called only when the entry is ready for the rule.
function changelogForTag(path, version, getSchemaBreaks) {
  if (!existsSync(path)) return [`CHANGELOG.md is missing (${relative(root, path) || path})`];
  const text = readFileSync(path, "utf8");
  const entry = entryFor(text, version);
  if (entry.fault) return [entry.fault];
  if (entry.heading !== version) return [`CHANGELOG.md entry is still [${entry.heading}]: rename its heading to [${version}] before the tag`];
  return changelogFaults(text, version, getSchemaBreaks());
}

// The step itself. Nothing in this task calls it with the go-ahead.
function tagAndUpload({ version, folder, cookieRecord }) {
  const remotes = git(["remote"]).stdout.split(/\r?\n/).filter(Boolean);
  const refusal = publishRefusal({ goAhead: true, remotes });
  if (refusal) fail(refusal);
  const blocked = [...cookieGate(cookieRecord).faults, ...notesFaults(folder, version), ...changelogForTag(join(root, "CHANGELOG.md"), version, schemaBreaks)];
  if (git(["status", "--porcelain"]).stdout.trim() !== "") blocked.push("the working tree has uncommitted changes");
  if (git(["tag", "-l", `v${version}`]).stdout.trim() !== "") blocked.push(`the tag v${version} already exists`);
  if (blocked.length > 0) fail(`tag and upload refused:\n${blocked.map((line) => `  ${line}`).join("\n")}`);
  const tarballs = PACKAGES.map(([, name]) => join(folder, tarballName(name, version)));
  const steps = [
    ["git", ["tag", "-a", `v${version}`, "-m", `EVO_AUTH ${version}`]],
    ["git", ["push", "origin", `v${version}`]],
    ["gh", ["release", "create", `v${version}`, ...tarballs, join(folder, NOTES_FILE), "--title", `EVO_AUTH ${version}`, "--notes-file", join(folder, NOTES_FILE)]],
  ];
  for (const [command, args] of steps) {
    const result = spawnSync(command, args, { cwd: root, encoding: "utf8", windowsHide: true });
    if (result.error || result.status !== 0) fail(`${command} ${args[0]} failed: ${result.error?.message ?? (result.stderr || result.stdout).trim()}`);
    console.log(`  done ${command} ${args[0]}`);
  }
}

// ---- the dry run ----

async function dryRun({ cookieRecord, installProof }) {
  const version = sharedVersion();
  const folder = join(tempRoot, "release", version);
  console.log(`Release ${version} (dry run: no tag, no upload, nothing sent to npm)`);

  console.log("1/5 production-cookie gate");
  const gate = cookieGate(cookieRecord);
  if (gate.faults.length > 0) fail(`the release is blocked:\n${gate.faults.map((line) => `  ${line}`).join("\n")}`);
  for (const line of gate.lines) console.log(line);

  console.log("2/5 clean build and packed-manifest check (pnpm run check:packed)");
  runPnpm(["run", "check:packed"], root, { quiet: true });
  console.log("  ok");

  console.log("3/5 CHANGELOG entry");
  const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  const breaks = schemaBreaks();
  const faults = changelogFaults(changelog, version, breaks);
  if (faults.length > 0) fail(`the release is refused:\n${faults.map((line) => `  ${line}`).join("\n")}`);
  const entry = entryFor(changelog, version);
  console.log(`  ok   entry [${entry.heading}] lists ${breaks.length} schema breaking changes and ${breakingItems(entry.lines).length} declared ones, each with upgrade steps`);

  console.log(`4/5 pack into ${relative(root, folder).split(sep).join("/")}/ (ignored by git)`);
  mkdirSync(folder, { recursive: true });
  for (const [, name] of PACKAGES) rmIfPresent(join(folder, tarballName(name, version)));
  rmIfPresent(join(folder, NOTES_FILE));
  for (const [directory, name] of PACKAGES) {
    runPnpm(["pack", "--pack-destination", folder], join(root, directory), { quiet: true });
    if (!existsSync(join(folder, tarballName(name, version)))) fail(`pnpm pack did not make ${tarballName(name, version)} in ${directory}`);
  }
  const unexpected = readdirSync(folder).filter((file) => file !== NOTES_FILE && !PACKAGES.some(([, name]) => tarballName(name, version) === file));
  if (unexpected.length > 0) console.log(`  note: the folder also holds ${unexpected.join(", ")}, which this run did not make`);

  console.log(`5/5 ${NOTES_FILE}`);
  const hashes = PACKAGES.map(([, name]) => [tarballName(name, version), sha256(join(folder, tarballName(name, version)))]);
  // The command init prints comes from the built init's own module, so the notes cannot drift from it.
  const { installCommand, tarballNames } = await import(pathToFileURL(join(root, "packages", "core", "dist", "cli", "templates.js")).href);
  const relativeFolder = relative(root, folder).split(sep).join("/");
  const notes = notesText({
    version,
    hashes,
    entry,
    pathCommand: installCommand(version, relativeFolder, root),
    urlCommand: `npm install ${tarballNames(version).map((file) => `<URL prefix>${file}`).join(" ")}`,
  });
  writeFileSync(join(folder, NOTES_FILE), notes);
  const check = notesFaults(folder, version);
  if (check.length > 0) fail(`the notes do not match the tarballs just made: ${check.join("; ")}`);
  for (const [file, hash] of hashes) console.log(`  ${hash}  ${file}`);
  console.log(`  ${relativeFolder}/${NOTES_FILE} written; each hash line matches its file`);
  console.log("Stopped after the notes: the tag and upload step was not run.");
  if (installProof) runInstallProof({ version, folder, hashes, initTarballs: tarballNames(version) });
}

function rmIfPresent(path) {
  if (existsSync(path)) unlinkSync(path);
}

// ---- the install proof ----

function runInstallProof({ version, folder, hashes, initTarballs }) {
  console.log("Install proof (an empty scratch project under temp/, offline)");
  const scratch = makeScratch("release-proof");
  try {
    writeFileSync(join(scratch, "package.json"), `${JSON.stringify({ name: "evo-auth-install-proof", version: "0.0.0", private: true, type: "module" }, null, 2)}\n`);
    const tarballs = PACKAGES.map(([, name]) => join(folder, tarballName(name, version)));
    // --offline: nothing is fetched (a user with a network does not need it). --ignore-workspace: the scratch project sits inside
    // this repository's checkout, so pnpm must not treat it as a member of the repository's workspace (a user's project needs
    // neither). No --ignore-scripts: the install must work with every script allowed.
    runPnpm(["add", ...tarballs, "--offline", "--ignore-workspace"], scratch, { quiet: true });
    for (const [, name] of PACKAGES) {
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
    // init prints the install command of a Convex app: the tarballs core's templates name. The release holds those and
    // the server's, which a Convex app does not install.
    const expected = [...initTarballs];
    if (!expected.every((file) => hashes.some(([made]) => made === file))) fail(`core's templates name a tarball this release did not make: ${expected.join(", ")}`);
    if (printed.join() !== expected.join()) fail(`evo-auth init printed the tarballs ${printed.join(", ")}, not ${expected.join(", ")}`);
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
    const found = notesFaults(tampered, version);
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

// Each fixture: directory name, and the text its failure must contain (null: it must pass).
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

// The released snapshot of the component with one break of each kind cut into it, so that comparing the built component with
// it makes check-schema.mjs print one problem of every kind: a table and a field the component no longer has, a field it
// retyped, a field that was optional and is required now, and a required field the snapshot did not have.
function snapshotWithBreaks() {
  const snapshot = JSON.parse(readFileSync(join(root, "scripts", "fixtures", "schema", "released.json"), "utf8"));
  const { tables } = snapshot;
  tables.legacyTable = { fields: { name: { validator: "string", optional: false } }, indexes: {} };
  tables.users.fields.legacyName = { validator: "string", optional: false };
  tables.sessions.fields.createdAt.validator = "string";
  tables.users.fields.updatedAt.optional = true;
  delete tables.accounts.fields.login;
  return snapshot;
}

// Runs a copy of check-schema.mjs against the built component and snapshotWithBreaks(), in a scratch tree that holds
// only what the script reads, and returns the problem lines it prints.
function realSchemaProblems() {
  const built = join(root, "packages", "convex", "dist", "component", "schema.js");
  if (!existsSync(built)) fail("the real schema check needs the built component: run `pnpm build` first (packages/convex/dist/component/schema.js is missing)");
  const scratch = makeScratch("release-schema");
  try {
    mkdirSync(join(scratch, "scripts", "fixtures", "schema"), { recursive: true });
    mkdirSync(join(scratch, "packages", "convex", "dist", "component"), { recursive: true });
    copyFileSync(join(root, "scripts", "check-schema.mjs"), join(scratch, "scripts", "check-schema.mjs"));
    writeFileSync(join(scratch, "scripts", "fixtures", "schema", "released.json"), `${JSON.stringify(snapshotWithBreaks(), null, 2)}\n`);
    writeFileSync(join(scratch, "packages", "convex", "dist", "component", "schema.js"), `export { default } from ${JSON.stringify(pathToFileURL(built).href)};\n`);
    return runSchemaCheck(join(scratch, "scripts", "check-schema.mjs"));
  } finally {
    removeScratch(scratch);
  }
}

function selfTest() {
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

  console.log("CHANGELOG fixtures (each lists the schema problems it stands for in schema-problems.txt):");
  listed(join(fixtureRoot, "changelog"), CHANGELOG_FIXTURES);
  for (const [name, expected] of CHANGELOG_FIXTURES) {
    const directory = join(fixtureRoot, "changelog", name);
    const problemsFile = join(directory, "schema-problems.txt");
    const problems = existsSync(problemsFile) ? readFileSync(problemsFile, "utf8").split(/\r?\n/).filter(Boolean) : [];
    expectOutcome(`changelog/${name}`, changelogFaults(readFileSync(join(directory, "CHANGELOG.md"), "utf8"), "0.1.0", problems), expected);
  }

  console.log("The real schema check on a schema with one break of each kind (check-schema.mjs run on a scratch copy; its output is the rule's input):");
  const problems = realSchemaProblems();
  const kinds = problems.map((problem) => problem.split(":")[0]);
  report(
    problems.length === SCHEMA_KINDS.length && SCHEMA_KINDS.every((kind) => kinds.includes(kind)),
    `check-schema printed ${problems.length} problems, one of each kind: ${kinds.join(", ")}`,
  );
  for (const problem of problems) report(parseSchemaProblem(problem) !== null, `the rule reads "${problem}"`);
  const schemaRun = (name) => readFileSync(join(fixtureRoot, "schema-run", name, "CHANGELOG.md"), "utf8");
  expectOutcome("schema-run/listed (every break listed with steps)", changelogFaults(schemaRun("listed"), "0.1.0", problems), null);
  expectOutcome(
    "schema-run/unlisted (the accounts login break left out)",
    changelogFaults(schemaRun("unlisted"), "0.1.0", problems),
    'breaking change "new-required-field: table accounts, field login is new and required" is not listed under "### Breaking changes"',
  );

  console.log("Production-cookie fixtures:");
  listed(join(fixtureRoot, "cookies"), COOKIE_FIXTURES);
  for (const [name, expected] of COOKIE_FIXTURES) expectOutcome(`cookies/${name}`, cookieGate(join(fixtureRoot, "cookies", name)).faults, expected);

  console.log("Tarballs against the notes (one generated file per package, no real tarball):");
  const scratch = makeScratch("release-self-test");
  try {
    const version = "0.1.0";
    const hashes = PACKAGES.map(([, name]) => {
      const file = tarballName(name, version);
      writeFileSync(join(scratch, file), randomBytes(2048));
      return [file, sha256(join(scratch, file))];
    });
    writeFileSync(join(scratch, NOTES_FILE), notesText({ version, hashes, entry: { heading: version, lines: [] }, pathCommand: "npm install", urlCommand: "npm install" }));
    expectOutcome("tarballs untouched", notesFaults(scratch, version), null);
    flipByte(join(scratch, hashes[1][0]));
    expectOutcome("one byte of the convex tarball changed", notesFaults(scratch, version), `${hashes[1][0]} no longer matches its line in the notes`);
    const faults = notesFaults(scratch, version);
    report(faults.length === 1, `only the changed tarball is named (${faults.length} faults)`);
  } finally {
    removeScratch(scratch);
  }

  console.log("Tag and upload step (the refusals only; nothing is tagged or uploaded):");
  expectOutcome("without --go-ahead, with a remote", [publishRefusal({ goAhead: false, remotes: ["origin"] })].filter(Boolean), "needs --go-ahead");
  expectOutcome("without --go-ahead, with no remote", [publishRefusal({ goAhead: false, remotes: [] })].filter(Boolean), "needs --go-ahead");
  expectOutcome("with --go-ahead and no remote", [publishRefusal({ goAhead: true, remotes: [] })].filter(Boolean), "has no git remote configured");
  expectOutcome("with --go-ahead and a remote not named origin", [publishRefusal({ goAhead: true, remotes: ["backup"] })].filter(Boolean), "no remote named origin");
  expectOutcome("with --go-ahead and origin", [publishRefusal({ goAhead: true, remotes: ["origin"] })].filter(Boolean), null);
  // The CHANGELOG check of the tag step, on the entry as it is when the tag is made.
  const changelogOf = (name) => join(fixtureRoot, "changelog", name, "CHANGELOG.md");
  const problemsOf = (name) => readFileSync(join(fixtureRoot, "changelog", name, "schema-problems.txt"), "utf8").split(/\r?\n/).filter(Boolean);
  const neverRead = () => fail("the schema check was run for a CHANGELOG that is not ready for it");
  expectOutcome("CHANGELOG.md missing", changelogForTag(join(fixtureRoot, "changelog", "no-such-fixture", "CHANGELOG.md"), "0.1.0", neverRead), "CHANGELOG.md is missing");
  expectOutcome("entry still headed [Unreleased]", changelogForTag(changelogOf("unreleased-entry"), "0.1.0", neverRead), "entry is still [Unreleased]");
  expectOutcome("versioned entry that omits a schema break", changelogForTag(changelogOf("schema-break-not-listed"), "0.1.0", () => problemsOf("schema-break-not-listed")), 'breaking change "field-removed: table users, field displayName is gone" is not listed under');
  expectOutcome("versioned entry that lists the break with steps", changelogForTag(changelogOf("schema-break-listed-with-steps"), "0.1.0", () => problemsOf("schema-break-listed-with-steps")), null);
  if (failed) fail("the self-test found a fixture that did not behave as required");
  console.log("release self-test: every fixture behaved as required");
}

// ---- main ----

async function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  const flags = new Set();
  let cookieRecord = DEFAULT_COOKIE_RECORD;
  try {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--cookie-record") {
        const value = args[++i];
        if (value === undefined || value.startsWith("--")) fail("--cookie-record needs a folder");
        cookieRecord = resolve(value);
      } else if (["--install-proof", "--self-test", "--tag-and-upload", "--go-ahead"].includes(arg)) {
        if (flags.has(arg)) fail(`${arg} is given more than once`);
        flags.add(arg);
      } else {
        fail(`unknown argument ${arg}; the options are --install-proof, --self-test, --tag-and-upload, --go-ahead and --cookie-record <folder>`);
      }
    }
    if (flags.has("--go-ahead") && !flags.has("--tag-and-upload")) fail("--go-ahead goes with --tag-and-upload only");
    if (flags.has("--self-test") && args.length !== 1) fail("--self-test takes no other option");
    if (flags.has("--tag-and-upload")) {
      if (flags.has("--install-proof")) fail("--tag-and-upload does not take --install-proof");
      // The flag is checked before anything is read; tagAndUpload then checks the remote and every blocker.
      if (!flags.has("--go-ahead")) fail(publishRefusal({ goAhead: false, remotes: [] }));
      const version = sharedVersion();
      return tagAndUpload({ version, folder: join(tempRoot, "release", version), cookieRecord });
    }
    if (flags.has("--self-test")) return selfTest();
    await dryRun({ cookieRecord, installProof: flags.has("--install-proof") });
  } catch (error) {
    console.error(error instanceof ReleaseError ? `release: ${error.message}` : (error?.stack ?? String(error)));
    process.exitCode = 1;
  }
}

await main();
