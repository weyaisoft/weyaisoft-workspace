// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0034 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 REQ-0004 REQ-0005 REQ-0006 REQ-0048 REQ-0063 REQ-0073 ARC-0002 ARC-0028 IMP-0005 TST-0053
// Packed-manifest check (REQ-0073, ARC-0028, TST-0053). Node built-ins only.
//
//   pnpm run check:packed             build from clean, pack the five packages, check each tarball, print the file list of
//                                     each and the packed package.json of @evo-auth/convex, report what pnpm pack does to
//                                     workspace: in peerDependencies (BRN-0044) and prove the check fails on every fixture
//   pnpm run check:packed <fixture>   the same build, then check only one fixture directory from scripts/fixtures/packed
//   node scripts/check-packed-manifest.mjs --clean
//                                     remove each package's dist folder and build record, before check:packed's build
//
// The packages are read from the workspace (pnpm-workspace.yaml: every member that is not private), as the release
// script reads them, so a new package is packed and checked with no list here to change.
//
// Run it through pnpm: it finds pnpm from npm_execpath and starts it without a shell, and refuses to run a pack without
// it. A fixture run packs nothing, so `node scripts/check-packed-manifest.mjs <fixture>` also works.
// A fixture directory holds the package.json a tarball would contain. The shared built files in
// scripts/fixtures/packed/_dist are copied beside it, so a fixture names them or not. So are the shared README.md
// (scripts/fixtures/packed/_shared) and the repository's own LICENSE, and, for @evo-auth/core, dist/TRADEMARKS.md; a file the
// fixture holds itself wins. An optional fixture.json says { "settings": {release settings for this fixture},
// "omit": ["README.md", ...paths left out of the package] }.
//
// The release rules of review 21 step 3a (IMP-0130, ARC-0164): each tarball holds README.md, the repository's LICENSE and, for
// core, dist/TRADEMARKS.md; every README link is an absolute https address and the README's docs-links block is the one the
// release settings (scripts/release-settings.json) give; the manifest has keywords and publishConfig.access "public"; it has
// no repository field while the settings say the repository is private; and homepage is the docs address when one is set and
// absent when none is.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { workspacePackages } from "../tests/acceptance/exports/surface.mjs";

export const SETTINGS_FILE = "scripts/release-settings.json";
export const DOCS_LINKS_START = "<!-- docs-links:start -->";
export const DOCS_LINKS_END = "<!-- docs-links:end -->";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "packed");
const CORE = "@evo-auth/core";
// Every package but core peers core.
const needsCorePeer = (name) => name !== CORE;
const BANNED_SCRIPTS = ["prepare", "preinstall", "install", "postinstall"];
const REAL_RANGE = /^[~^]?\d+\.(\d+|x)(\.(\d+|x))?$/;

/** The release settings: { docsUrl: string | null, repositoryPrivate: boolean }. A malformed file stops the check. */
export function readReleaseSettings(treeRoot) {
  let settings;
  try {
    settings = JSON.parse(readFileSync(join(treeRoot, SETTINGS_FILE), "utf8"));
  } catch (error) {
    throw new CheckError(`${SETTINGS_FILE} could not be read: ${error.message}`);
  }
  return checkSettings(settings);
}

export function checkSettings(settings) {
  const { docsUrl, repositoryPrivate } = settings ?? {};
  if (typeof repositoryPrivate !== "boolean") fail(`${SETTINGS_FILE}: repositoryPrivate must be true or false`);
  if (docsUrl !== null) {
    let url;
    try {
      url = new URL(docsUrl);
    } catch {
      fail(`${SETTINGS_FILE}: docsUrl must be null or an https address`);
    }
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
      fail(`${SETTINGS_FILE}: docsUrl must be a plain https address, with no user name, password, query or fragment`);
    }
  }
  return { docsUrl: docsUrl === null ? null : docsUrl.replace(/\/+$/, ""), repositoryPrivate };
}

/** What sits between the README's docs-links markers for this docs address: nothing when none is set. */
export function docsLinksBlock(docsUrl) {
  return docsUrl === null ? "" : `- [Documentation](${docsUrl}/)\n- [Changelog](${docsUrl}/changelog)\n`;
}

/** The text between the docs-links markers of a README, or null when it has no such block. */
export function readDocsLinksBlock(readme) {
  const text = readme.replaceAll("\r\n", "\n");
  const start = text.indexOf(DOCS_LINKS_START);
  const end = text.indexOf(DOCS_LINKS_END);
  if (start === -1 || end === -1 || end < start) return null;
  return text.slice(start + DOCS_LINKS_START.length, end).replace(/^\n/, "");
}

/** Every link target in a README: inline and reference links, <autolinks> and href or src attributes. */
export function readmeLinkTargets(readme) {
  const targets = [];
  for (const match of readme.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]*)/g)) targets.push(match[1]);
  for (const match of readme.matchAll(/^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?\s*$/gm)) targets.push(match[1]);
  for (const match of readme.matchAll(/<((?:[a-z][a-z0-9+.-]*:|\/\/)[^>\s]*)>/gi)) targets.push(match[1]);
  for (const match of readme.matchAll(/\b(?:href|src)=["']?([^"'\s>]+)/gi)) targets.push(match[1]);
  return targets;
}

// Each fixture: directory name, and the text its failure must contain (null: it must pass).
const FIXTURES = [
  ["ok", null],
  ["workspace-dependencies", "workspace-string: dependencies."],
  ["workspace-devdependencies", "workspace-string: devDependencies."],
  ["workspace-peerdependencies", "workspace-string: peerDependencies."],
  ["missing-core-peer-convex", "missing-core-peer"],
  ["missing-core-peer-react", "missing-core-peer"],
  ["missing-core-peer-server", "missing-core-peer"],
  ["missing-core-peer-nextjs", "missing-core-peer"],
  ["missing-core-peer-react-router", "missing-core-peer"],
  ["script-prepare", "install-script: scripts.prepare"],
  ["script-preinstall", "install-script: scripts.preinstall"],
  ["script-install", "install-script: scripts.install"],
  ["script-postinstall", "install-script: scripts.postinstall"],
  ["missing-exports-target", "missing-target"],
  ["missing-types-file", "missing-types"],
  ["ok-core", null],
  ["ok-docs-configured", null],
  ["missing-readme", "missing-readme"],
  ["missing-license", "missing-license"],
  ["wrong-license", "wrong-license"],
  ["missing-trademarks-core", "missing-trademarks"],
  ["readme-relative-link", "readme-link"],
  ["readme-http-link", "readme-link"],
  ["readme-docs-links-stale", "readme-docs-links"],
  ["readme-docs-links-missing", "readme-docs-links"],
  ["repository-while-private", "repository-private"],
  ["homepage-unconfigured", "homepage-unconfigured"],
  ["homepage-mismatch", "homepage-mismatch"],
  ["missing-keywords", "missing-keywords"],
  ["missing-publish-config", "missing-publish-config"],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

// ---- tarball reading (ustar and pax, enough for pnpm pack) ----

function cString(buffer, start, length) {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

function paxPath(data) {
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    const length = Number.parseInt(data.subarray(offset, space).toString("utf8"), 10);
    if (space === -1 || !Number.isInteger(length) || length <= 0) fail("malformed pax header");
    const record = data.subarray(space + 1, offset + length - 1).toString("utf8");
    if (record.startsWith("path=")) return record.slice(5);
    offset += length;
  }
  return null;
}

export function readTar(buffer) {
  const entries = [];
  let offset = 0;
  let longName = null;
  let pax = null;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = Number.parseInt(cString(header, 124, 12).trim() || "0", 8);
    if (!Number.isInteger(size) || size < 0) fail("malformed tar header");
    const type = header[156] === 0 ? "0" : String.fromCharCode(header[156]);
    const prefix = cString(header, 345, 155);
    const name = cString(header, 0, 100);
    offset += 512;
    const data = buffer.subarray(offset, offset + size);
    if (data.length !== size) fail("truncated tar entry");
    offset += Math.ceil(size / 512) * 512;
    if (type === "x") {
      pax = paxPath(data);
    } else if (type === "g") {
      continue;
    } else if (type === "L") {
      longName = cString(data, 0, data.length);
    } else if (type === "0" || type === "5") {
      const path = pax ?? longName ?? (prefix ? `${prefix}/${name}` : name);
      pax = null;
      longName = null;
      if (type === "0") entries.push({ path, data });
    } else {
      fail(`unsupported tar entry type "${type}" for ${name}`);
    }
  }
  return entries;
}

function unpack(tarball, destination) {
  const entries = readTar(gunzipSync(readFileSync(tarball)));
  for (const { path, data } of entries) {
    const parts = path.split("/");
    if (parts[0] !== "package" || parts.length < 2 || parts.some((part) => part === ".." || part === "" || part.includes("\\") || part.includes(":"))) {
      fail(`unsafe path in tarball: ${path}`);
    }
    const target = join(destination, ...parts.slice(1));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
}

// ---- running pnpm ----

// pnpm's own script, which pnpm sets in npm_execpath when it runs a package script. Started with node and an argument
// list, never through a shell.
function pnpmScript() {
  const execPath = process.env.npm_execpath;
  if (!execPath || !/pnpm/i.test(basename(execPath)) || !/\.[cm]?js$/.test(execPath)) {
    fail("this check starts pnpm from the pnpm that ran it; run it with `pnpm run check:packed`");
  }
  return execPath;
}

function runPnpm(args, cwd) {
  const result = spawnSync(process.execPath, [pnpmScript(), ...args], { cwd, encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) {
    fail(`pnpm ${args.join(" ")} failed in ${cwd}: ${result.error?.message ?? (result.stderr || result.stdout).trim()}`);
  }
}

function packAndUnpack(packageDir, workDir) {
  const tarballs = join(workDir, "tarballs");
  const unpacked = join(workDir, "unpacked");
  mkdirSync(tarballs);
  mkdirSync(unpacked);
  runPnpm(["pack", "--pack-destination", tarballs], packageDir);
  const produced = readdirSync(tarballs).filter((file) => file.endsWith(".tgz"));
  if (produced.length !== 1) fail(`pnpm pack made ${produced.length} tarballs in ${packageDir}, expected 1`);
  unpack(join(tarballs, produced[0]), unpacked);
  return unpacked;
}

// ---- the check itself ----

function listFiles(directory, prefix = "") {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...listFiles(join(directory, entry.name), relative));
    else found.push(relative);
  }
  return found;
}

function walkStrings(value, path, visit, key = "") {
  if (typeof value === "string") visit(value, path, key);
  else if (Array.isArray(value)) value.forEach((item, index) => walkStrings(item, `${path}[${index}]`, visit, key));
  else if (value && typeof value === "object") {
    for (const [name, inner] of Object.entries(value)) {
      const step = name.startsWith(".") ? `["${name}"]` : path ? `.${name}` : name;
      walkStrings(inner, `${path}${step}`, visit, name);
    }
  }
}

// Returns { name, faults } for an unpacked package directory.
function inspect(directory, settings) {
  const manifestPath = join(directory, "package.json");
  if (!existsSync(manifestPath)) return { name: basename(directory), faults: ["no-manifest: package.json is missing"] };
  let manifest;
  const manifestText = readFileSync(manifestPath, "utf8");
  try {
    manifest = JSON.parse(manifestText);
  } catch (error) {
    return { name: basename(directory), faults: [`no-manifest: package.json is not valid JSON (${error.message})`] };
  }
  const name = typeof manifest.name === "string" ? manifest.name : basename(directory);
  const faults = [];
  const files = new Set(listFiles(directory));
  const rootLicense = readFileSync(join(root, "LICENSE"), "utf8");

  walkStrings(manifest, "", (value, path) => {
    if (value.includes("workspace:")) faults.push(`workspace-string: ${path} is "${value}"`);
  });

  if (needsCorePeer(name)) {
    const peer = manifest.peerDependencies?.[CORE];
    if (peer === undefined) faults.push(`missing-core-peer: peerDependencies has no ${CORE}`);
    else if (typeof peer !== "string" || !REAL_RANGE.test(peer)) faults.push(`missing-core-peer: peerDependencies["${CORE}"] is "${peer}", not a real version range`);
  }

  for (const script of BANNED_SCRIPTS) {
    if (manifest.scripts && Object.hasOwn(manifest.scripts, script)) faults.push(`install-script: scripts.${script} is present`);
  }

  if (manifest.exports === undefined) faults.push("missing-exports: package.json has no exports map");
  if (typeof manifest.types !== "string") faults.push("missing-types: package.json has no types field");

  const targets = [];
  for (const field of ["exports", "types", "typings", "main", "module", "bin"]) {
    if (manifest[field] !== undefined) walkStrings(manifest[field], field, (value, path, key) => targets.push({ value, path, isTypes: key === "types" || key === "typings" }));
  }
  for (const { value, path, isTypes } of targets) {
    const code = isTypes ? "missing-types" : "missing-target";
    if (!value.startsWith("./") || value.split("/").includes("..")) faults.push(`${code}: ${path} "${value}" is not a path inside the package`);
    else if (value.includes("*")) faults.push(`${code}: ${path} "${value}" is a pattern, which this check cannot verify`);
    else if (!files.has(value.slice(2))) faults.push(`${code}: ${path} "${value}" is not in the tarball`);
  }
  if (!Array.isArray(manifest.keywords) || manifest.keywords.length === 0 || manifest.keywords.some((word) => typeof word !== "string" || word === "")) {
    faults.push("missing-keywords: package.json has no keywords list of words");
  }
  if (manifest.publishConfig?.access !== "public") faults.push('missing-publish-config: publishConfig.access is not "public"');
  if (settings.repositoryPrivate && manifest.repository !== undefined) {
    faults.push("repository-private: package.json has a repository field while the repository is private (its link would answer 404)");
  }
  if (settings.docsUrl === null && manifest.homepage !== undefined) {
    faults.push(`homepage-unconfigured: homepage is "${manifest.homepage}" but no docs address is configured`);
  } else if (settings.docsUrl !== null && manifest.homepage !== settings.docsUrl) {
    faults.push(`homepage-mismatch: homepage is ${JSON.stringify(manifest.homepage)}, not the configured docs address ${settings.docsUrl}`);
  }

  if (!files.has("README.md")) faults.push("missing-readme: README.md is not in the tarball");
  else {
    const readme = readFileSync(join(directory, "README.md"), "utf8");
    for (const target of new Set(readmeLinkTargets(readme))) {
      if (!/^https:\/\/[^/\s]/.test(target)) faults.push(`readme-link: README.md links to "${target}", which is not an absolute https address`);
    }
    const block = readDocsLinksBlock(readme);
    if (block === null) faults.push("readme-docs-links: README.md has no docs-links block");
    else if (block !== docsLinksBlock(settings.docsUrl)) {
      faults.push(`readme-docs-links: README.md's docs-links block is not the one the release settings give (${settings.docsUrl === null ? "no docs address, so empty" : settings.docsUrl})`);
    }
  }
  if (!files.has("LICENSE")) faults.push("missing-license: LICENSE is not in the tarball");
  else if (readFileSync(join(directory, "LICENSE"), "utf8").replaceAll("\r\n", "\n") !== rootLicense.replaceAll("\r\n", "\n")) {
    faults.push("wrong-license: LICENSE is not the repository's LICENSE");
  }
  if (name === CORE && !files.has("dist/TRADEMARKS.md")) faults.push("missing-trademarks: dist/TRADEMARKS.md is not in the tarball");
  return { name, faults, files: [...files].sort(), manifestText };
}

function report({ name, faults }) {
  for (const fault of faults) console.log(`  FAIL ${name}: ${fault}`);
  return faults.length === 0;
}

function inspectFixture(fixtureName, workDir) {
  const source = join(fixtureRoot, fixtureName);
  if (fixtureName === "_dist" || fixtureName === "_shared" || !existsSync(join(source, "package.json"))) {
    fail(`no fixture named "${fixtureName}"; the fixtures are ${FIXTURES.map(([name]) => name).join(", ")}`);
  }
  const target = mkdtempSync(join(workDir, "fixture-"));
  const options = existsSync(join(source, "fixture.json")) ? JSON.parse(readFileSync(join(source, "fixture.json"), "utf8")) : {};
  cpSync(source, target, { recursive: true });
  rmSync(join(target, "fixture.json"), { force: true });
  cpSync(join(fixtureRoot, "_dist"), join(target, "dist"), { recursive: true });
  if (JSON.parse(readFileSync(join(target, "package.json"), "utf8")).name === CORE) {
    cpSync(join(root, "TRADEMARKS.md"), join(target, "dist", "TRADEMARKS.md"));
  }
  if (!existsSync(join(target, "README.md"))) cpSync(join(fixtureRoot, "_shared", "README.md"), join(target, "README.md"));
  if (!existsSync(join(target, "LICENSE"))) cpSync(join(root, "LICENSE"), join(target, "LICENSE"));
  for (const path of options.omit ?? []) rmSync(join(target, path), { force: true });
  const settings = checkSettings({ docsUrl: null, repositoryPrivate: true, ...options.settings });
  return inspect(target, settings);
}

// BRN-0044: does pnpm pack rewrite workspace: inside peerDependencies? Pack a throwaway two-package workspace and read the result.
function probeWorkspaceRewrite(workDir) {
  const probe = join(workDir, "probe");
  const ranges = ["workspace:*", "workspace:^", "workspace:~"];
  mkdirSync(join(probe, "user"), { recursive: true });
  const peers = Object.fromEntries(ranges.map((range, index) => [`probe-dep${index}`, range]));
  for (const index of ranges.keys()) {
    mkdirSync(join(probe, `dep${index}`));
    writeFileSync(join(probe, `dep${index}`, "package.json"), JSON.stringify({ name: `probe-dep${index}`, version: "1.2.3" }));
  }
  writeFileSync(join(probe, "pnpm-workspace.yaml"), `packages:\n  - user\n${ranges.map((_, index) => `  - dep${index}`).join("\n")}\n`);
  writeFileSync(
    join(probe, "user", "package.json"),
    JSON.stringify({ name: "probe-user", version: "1.0.0", peerDependencies: peers, devDependencies: { "probe-dep0": "workspace:*" } }),
  );
  // pnpm pack resolves workspace: from the installed links; the probe has only workspace packages, so nothing is downloaded.
  runPnpm(["install", "--no-frozen-lockfile", "--ignore-scripts", "--offline"], probe);
  const unpacked = packAndUnpack(join(probe, "user"), mkdtempSync(join(workDir, "probe-out-")));
  const packed = JSON.parse(readFileSync(join(unpacked, "package.json"), "utf8"));
  const rewritten = Object.entries(peers).map(([name, range]) => `"${range}" -> "${packed.peerDependencies?.[name]}"`);
  const left = Object.values(packed.peerDependencies ?? {}).some((value) => String(value).includes("workspace:"));
  const devRewritten = !String(packed.devDependencies?.["probe-dep0"]).includes("workspace:");
  console.log(`pnpm pack ${left ? "did NOT rewrite" : "rewrote"} workspace: inside peerDependencies (${rewritten.join(", ")}); devDependencies ${devRewritten ? "were rewritten" : "were left as workspace:"}.`);
}

function main() {
  const argument = process.argv.slice(2).find((value) => value !== "--");
  if (argument === "--clean") {
    for (const [directory] of workspacePackages(root)) {
      for (const file of ["dist", "tsconfig.tsbuildinfo"]) rmSync(join(root, directory, file), { recursive: true, force: true });
    }
    return;
  }
  const workDir = mkdtempSync(join(tmpdir(), "evo-packed-"));
  let failed = false;
  try {
    if (argument) {
      const result = inspectFixture(basename(argument), workDir);
      console.log(`${result.name}: fixture ${basename(argument)}`);
      failed = !report(result);
    } else {
      failed = checkEverything(workDir);
    }
  } catch (error) {
    console.error(error instanceof CheckError ? `check-packed-manifest: ${error.message}` : (error?.stack ?? String(error)));
    failed = true;
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch (error) {
      console.error(`check-packed-manifest: could not remove ${workDir}: ${error.message}`);
    }
  }
  process.exitCode = failed ? 1 : 0;
}

// Returns true when anything failed.
function checkEverything(workDir) {
  let failed = false;
  {
    pnpmScript();
    const settings = readReleaseSettings(root);
    console.log(`Release settings (${SETTINGS_FILE}): docs address ${settings.docsUrl ?? "none"}, repository ${settings.repositoryPrivate ? "private" : "public"}`);
    console.log("Packed packages:");
    for (const [directory, expectedName] of workspacePackages(root)) {
      const packageDir = join(root, directory);
      const unpacked = packAndUnpack(packageDir, mkdtempSync(join(workDir, "pack-")));
      const result = inspect(unpacked, settings);
      if (result.name !== expectedName) result.faults.push(`wrong-name: expected ${expectedName}`);
      if (report(result)) console.log(`  ok   ${result.name}`);
      else failed = true;
      console.log(`  tarball files: ${result.files.join(", ")}`);
      if (result.name === "@evo-auth/convex") console.log(`  packed package.json of ${result.name}, as read from its tarball:\n${result.manifestText.trimEnd()}`);
    }

    console.log("BRN-0044:");
    probeWorkspaceRewrite(mkdtempSync(join(workDir, "probe-")));

    console.log("Fixtures (each broken one must fail, naming its package and fault):");
    const known = new Set(FIXTURES.map(([name]) => name));
    for (const entry of readdirSync(fixtureRoot)) {
      if (entry !== "_dist" && entry !== "_shared" && !known.has(entry)) {
        console.log(`  FAIL fixture ${entry} is not listed in this script`);
        failed = true;
      }
    }
    for (const [fixtureName, expected] of FIXTURES) {
      const { name, faults } = inspectFixture(fixtureName, workDir);
      const lines = faults.map((fault) => `${name}: ${fault}`);
      if (expected === null) {
        if (lines.length === 0) console.log(`  ok   ${fixtureName} passes`);
        else {
          console.log(`  FAIL ${fixtureName} should pass but failed: ${lines.join("; ")}`);
          failed = true;
        }
      } else if (lines.some((line) => line.includes(expected))) {
        console.log(`  ok   ${fixtureName} fails: ${lines.find((line) => line.includes(expected))}`);
      } else {
        console.log(`  FAIL ${fixtureName} did not fail with "${expected}" (got: ${lines.join("; ") || "no fault"})`);
        failed = true;
      }
    }
  }
  if (!failed) console.log("check-packed-manifest: all packages and fixtures behaved as required");
  return failed;
}

// Run only as a script: the release script imports readTar from here.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
