// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0005 REQ-0054 REQ-0062 REQ-0082 REQ-0084 REQ-0087 REQ-0089 ARC-0015 ARC-0038 IMP-0048 TST-0032 TST-0056
// Public-project files and portability check (REQ-0062, REQ-0054, ARC-0038, TST-0032, TST-0056). Node built-ins only.
//
//   pnpm check:public             check the repository, then run every fixture under scripts/fixtures/public and require its
//                                 stated outcome
//   pnpm check:public <fixture>   check one fixture only and print what the check says about it (exit 1 when it fails)
//
// The check reads files and runs no build. The bundle scan reads built output, so build first: `pnpm build` for the three
// packages (their dist folders) and the example's own build (`pnpm --filter <example package> build`, which writes
// examples/<example>/dist/client, or examples/<example>/.next/static for a Next.js example, one with a next.config file). A
// missing build is reported as a failure that says what to build.
//
// What it fails on, each with a message that names the file and the fault:
//   missing-file          README.md, LICENSE, SECURITY.md, docs/security-model.md, CHANGELOG.md, CONTRIBUTING.md,
//                         docs/upgrading.md, docs/supported-versions.md, docs/rotating-secrets.md or docs/github-oauth-app.md
//                         is missing
//   licence               LICENSE does not hold the MIT text
//   security-model        docs/security-model.md does not state one of the twelve points of REQ-0082 (each point is a set of
//                         terms that must all appear in the document; the message lists them)
//   security-policy       SECURITY.md names a response time, or lacks the reporting route, the fixed versions or the handling
//                         steps (REQ-0087)
//   github-guide          docs/github-oauth-app.md has a callback URL other than {publicUrl}/github/callback with a publicUrl
//                         written the way the configuration accepts it (the form `evo-auth check` prints, read from
//                         packages/core/src/cli/check.ts), or its wildcard warning does not come before the first setup step
//   header                a source file does not start with `// SPDX-License-Identifier: MIT` (after a shebang line)
//   version               a package.json holds a version below 0.1.0
//   machine-path          a source, default or example file holds a drive-letter path or a home-directory path
//   other-repository      a source, default or example file names another repository
//   clerk-name            a package name, an exports or bin entry, or an exported identifier uses the Clerk name
//   bundle                a built client bundle holds an admin or deploy key, or the name of a variable that holds one
//                         (condition 3 of ARC-0015), or the bundles are not built
//
// Which files each rule reads:
//   header, clerk identifiers   packages/*/src/** and examples/** that are code (.ts .tsx .mts .cts .js .jsx .mjs .cjs). Left
//                               out of the header rule: anything under a _generated folder and any *.gen.ts or *.gen.tsx file
//                               (a tool writes them). CSS and JSON files carry no header.
//   machine-path, other-repository   every text file in packages/*/src/**, packages/*/package.json, examples/** (build
//                               output, node_modules and local .env files are not read; generated files are) and
//                               docs/reference/*.md, the generated defaults reference. Nothing is exempt in these places:
//                               scripts/fixtures, docs/spikes and the planning records are outside them.
//   clerk package names         packages/*/package.json and examples/*/package.json: name, every exports key and target,
//                               every bin key
//   version                     package.json at the root and in each package
//   bundle                      every file under packages/*/dist and examples/*/dist/client (examples/*/.next/static for a
//                               Next.js example)
//
// A fixture is a JSON file under scripts/fixtures/public: ok.json holds a complete small repository as
// { "files": { "<path>": "<text>" } }, and cases/<name>.json holds { "files": {...}, "remove": [...] }, which is laid over
// ok.json (files replace or add, remove drops a path). Each fixture's stated outcome is in FIXTURES below.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "public");
const casesRoot = join(fixtureRoot, "cases");

const REQUIRED_FILES = [
  "README.md",
  "LICENSE",
  "SECURITY.md",
  "docs/security-model.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "docs/upgrading.md",
  "docs/supported-versions.md",
  "docs/rotating-secrets.md",
  "docs/github-oauth-app.md",
];
const HEADER = "// SPDX-License-Identifier: MIT";
const CODE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const BINARY_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".woff", ".woff2", ".ttf", ".eot", ".pdf", ".zip", ".gz", ".tgz"];
// Folders a tool writes or installs; the repository reader does not enter them.
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", ".output", ".tanstack", ".vinxi", ".nitro", ".vite", ".turbo", ".next", "coverage"]);
const CHECK_SOURCE = "packages/core/src/cli/check.ts";
// The line of check.ts that prints a provider's callback URL, which the GitHub guide's URL must match in form.
const CALLBACK_PRINT = /\$\{config\.publicUrl\}\/\$\{provider\.id\}\/callback/;

// The twelve points of REQ-0082. Each lists the terms that must all appear in docs/security-model.md.
const SECURITY_MODEL_POINTS = [
  ["a hostile or compromised sibling subdomain can set cookies the app receives", [/sibling/i, /subdomain/i]],
  ["reverification is only as strong as the user's GitHub session", [/reverif/i, /GitHub session/i]],
  ["wildcard redirect matching on the GitHub OAuth app must be off", [/wildcard/i, /redirect/i]],
  ["all code deployed to the app's Convex deployment can read the signing key and the master secret", [/signing key/i, /master secret/i, /deploy/i]],
  ["a client that retries after the grace window is treated as a thief and its session is revoked", [/grace/i, /thief/i, /revok/i]],
  ["the fresh confirm click before account deletion is a safeguard against a stray link, not against injected script", [/confirm/i, /delet/i, /stray link/i]],
  ["users who share one client address can use up each other's per-address buckets", [/callback_refusal/i, /self_read/i, /client address/i]],
  ["anyone holding the master secret can forge a refresh token for a known session id", [/forge/i, /master secret/i, /session id/i]],
  ["changing basePath to a path nested under the old one signs each user out once", [/basePath/i, /nested/i, /sign(?:s|ed)?\b[^.]{0,40}\bout\b/i]],
  ["after a database restore from a backup, users are signed out and a holder of a newer grace sibling is revoked as refresh_reuse", [/restore/i, /backup/i, /refresh_reuse/i]],
  ["a request carrying only junk refresh values still costs one HTTP action call, which is host-level abuse", [/junk/i, /HTTP action/i, /host/i]],
  ["someone holding a real token, even from a revoked session, can make the server do a small fixed set of reads with no product limit", [/revoked session/i, /rate limit/i]],
];

// A time the policy would promise: a count of hours, days, weeks or months, "within a week", "the same day", an SLA.
const RESPONSE_TIME = new RegExp(
  [
    String.raw`\b(?:within|in under|under|inside|in less than|no later than|at most|up to)\s+(?:about\s+)?(?:\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|fourteen|thirty|a few|several)[\s-]*(?:business\s+|working\s+|calendar\s+)?(?:seconds?|minutes?|hours?|days?|weeks?|months?)\b`,
    String.raw`\b\d+(?:\s*(?:-|to)\s*\d+)?[\s-]*(?:business\s+|working\s+|calendar\s+)?(?:hours?|days?|weeks?|months?)\b`,
    String.raw`\b(?:the same|next)\s+(?:business\s+|working\s+)?day\b`,
    String.raw`\bSLA\b`,
    String.raw`\b\d+h\b`,
  ].join("|"),
  "i",
);

const DRIVE_PATH = /(?<![A-Za-z0-9_$.-])[A-Za-z]:[\\/]/;
const UNIX_HOME_PATH = /(?<![A-Za-z0-9_.-])\/(?:Users|home)\/[A-Za-z0-9._-]+/;
const WINDOWS_HOME_PATH = /\\{1,4}Users\\{1,4}[A-Za-z0-9._-]+/;
const OTHER_REPOSITORY = /\bFleet\b|\bInterChat\b|\binterchat\b|\bInterchat\b|roadshow-progress|prd-plugin|\bTycoon\b/;

const ENV_VARIABLE_OF_A_KEY = /\b[A-Z][A-Z0-9_]*(?:ADMIN|DEPLOY)_KEY\b/;
const DEPLOY_KEY = /\b(?:prod|dev|preview|project):[A-Za-z0-9][A-Za-z0-9_-]*\|[A-Za-z0-9+/=_-]{16,}/;
const ADMIN_KEY = /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)+\|[0-9a-f]{32,}\b/;

// Each fixture: file name under cases (without .json), and the text every problem it raises must contain (null: it must pass).
const FIXTURES = [
  ["ok", null],
  ["generated-files-without-header", null],
  ["header-after-shebang", null],
  ["clerk-name-in-comment-only", null],
  ["url-and-colon-are-not-paths", null],
  ["missing-readme", "README.md is missing"],
  ["missing-license", "LICENSE is missing"],
  ["missing-security-policy", "SECURITY.md is missing"],
  ["missing-security-model", "docs/security-model.md is missing"],
  ["missing-changelog", "CHANGELOG.md is missing"],
  ["missing-contributing", "CONTRIBUTING.md is missing"],
  ["missing-upgrading", "docs/upgrading.md is missing"],
  ["missing-supported-versions", "docs/supported-versions.md is missing"],
  ["missing-rotating-secrets", "docs/rotating-secrets.md is missing"],
  ["missing-github-guide", "docs/github-oauth-app.md is missing"],
  ["license-is-not-mit", "LICENSE does not hold the MIT licence text"],
  ["security-model-lacks-a-point", "docs/security-model.md does not state point 8"],
  ["security-names-response-time", "SECURITY.md names a response time"],
  ["security-names-response-time-in-words", "SECURITY.md names a response time"],
  ["security-lacks-reporting-route", "SECURITY.md does not give the reporting route"],
  ["security-lacks-fixed-versions", "SECURITY.md does not name the versions that get fixes"],
  ["security-lacks-handling-steps", "SECURITY.md does not state the handling steps"],
  ["github-callback-differs", "docs/github-oauth-app.md has the callback URL"],
  ["github-callback-has-trailing-slash", "docs/github-oauth-app.md has the callback URL"],
  ["github-has-no-callback-url", "docs/github-oauth-app.md has no callback URL"],
  ["github-wildcard-after-first-step", "docs/github-oauth-app.md puts the wildcard warning after the first setup step"],
  ["github-has-no-wildcard-warning", "docs/github-oauth-app.md has no wildcard redirect warning"],
  ["check-prints-another-callback-form", "packages/core/src/cli/check.ts no longer prints the callback URL"],
  ["source-without-header", "packages/core/src/session.ts lacks the licence header"],
  ["example-without-header", "examples/app/src/main.tsx lacks the licence header"],
  ["header-not-first-line", "packages/core/src/session.ts has the licence header, but not as its first line"],
  ["version-below-0-1-0", "packages/convex/package.json holds the version 0.0.9"],
  ["drive-path-in-source", "packages/core/src/session.ts:2 contains a machine path"],
  ["home-path-in-source", "packages/core/src/session.ts:2 contains a machine path"],
  ["other-repository-in-source", "packages/core/src/session.ts:2 names another repository"],
  ["drive-path-in-default", "docs/reference/configuration.md:3 contains a machine path"],
  ["home-path-in-default", "docs/reference/configuration.md:3 contains a machine path"],
  ["other-repository-in-default", "docs/reference/configuration.md:3 names another repository"],
  ["drive-path-in-example", "examples/app/src/main.tsx:2 contains a machine path"],
  ["home-path-in-example", "examples/app/.env.example:2 contains a machine path"],
  ["other-repository-in-example", "examples/app/src/main.tsx:2 names another repository"],
  ["clerk-name-in-package-name", "packages/react/package.json names the package"],
  ["clerk-name-in-exports-map", "packages/react/package.json has the exports entry"],
  ["clerk-name-in-export", "packages/react/src/index.ts exports the identifier"],
  ["bundle-package-holds-deploy-key", "packages/react/dist/index.js holds what looks like a deploy key"],
  ["bundle-package-holds-admin-key", "packages/core/dist/index.js holds what looks like an admin key"],
  ["bundle-example-holds-deploy-key", "examples/app/dist/client/assets/main.js holds what looks like a deploy key"],
  ["bundle-example-names-admin-key-variable", "examples/app/dist/client/assets/main.js names CONVEX_ADMIN_KEY"],
  ["bundle-package-not-built", "packages/convex/dist holds no built files"],
  ["bundle-example-not-built", "examples/app/dist/client holds no built files"],
  ["bundle-next-example-holds-deploy-key", "examples/next/.next/static/chunks/main.js holds what looks like a deploy key"],
  ["bundle-next-example-not-built", "examples/next/.next/static holds no built files"],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// ---- reading a tree ----

// A tree is a Map from a path written with forward slashes, relative to the repository root, to the file's text.
function readFileText(path) {
  const bytes = readFileSync(path);
  if (bytes.includes(0)) return null;
  return bytes.toString("utf8");
}

function hasBinaryExtension(name) {
  const lower = name.toLowerCase();
  return BINARY_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

// A local environment file holds the developer's own values and is never shipped; .env.example is.
function isLocalEnvironmentFile(name) {
  return name.startsWith(".env") && name !== ".env.example";
}

// Adds every text file under `directory` (links are not followed) to the tree, keyed by `prefix` + the path inside.
function addFolder(tree, directory, prefix, skip) {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const rel = `${prefix}${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIPPED_FOLDERS.has(entry.name) && !skip(rel)) addFolder(tree, join(directory, entry.name), `${rel}/`, skip);
    } else if (entry.isFile() && !hasBinaryExtension(entry.name) && !isLocalEnvironmentFile(entry.name)) {
      const text = readFileText(join(directory, entry.name));
      if (text !== null) tree.set(rel, text);
    }
  }
}

function addFile(tree, rel) {
  const path = join(root, ...rel.split("/"));
  if (!existsSync(path)) return;
  const text = readFileText(path);
  if (text !== null) tree.set(rel, text);
}

function folderNames(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function readRepository() {
  const tree = new Map();
  for (const rel of [...REQUIRED_FILES, "package.json"]) addFile(tree, rel);
  addFolder(tree, join(root, "docs", "reference"), "docs/reference/", () => false);
  for (const name of folderNames(join(root, "packages"))) {
    addFile(tree, `packages/${name}/package.json`);
    addFolder(tree, join(root, "packages", name, "src"), `packages/${name}/src/`, () => false);
    addFolder(tree, join(root, "packages", name, "dist"), `packages/${name}/dist/`, () => false);
  }
  for (const name of folderNames(join(root, "examples"))) {
    const base = `examples/${name}/`;
    // The example's own build output is read only where the client bundle lands.
    addFolder(tree, join(root, "examples", name), base, (rel) => rel === `${base}dist`);
    addFolder(tree, join(root, "examples", name, "dist", "client"), `${base}dist/client/`, () => false);
    // A Next.js example's browser files: .next is skipped above, its static folder is read here.
    addFolder(tree, join(root, "examples", name, ".next", "static"), `${base}.next/static/`, () => false);
  }
  return tree;
}

function readFixtureFile(path, label) {
  let value;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fail(`${label} could not be read as JSON`);
  }
  const refuse = (problem) => fail(`${label} is not a valid fixture: ${problem}`);
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "files" && key !== "remove")) refuse("it may hold only files and remove");
  if (value.files !== undefined && (!isRecord(value.files) || Object.values(value.files).some((text) => typeof text !== "string"))) {
    refuse("files must map each path to its text");
  }
  if (value.remove !== undefined && (!Array.isArray(value.remove) || value.remove.some((path) => typeof path !== "string"))) {
    refuse("remove must list paths");
  }
  return { files: value.files ?? {}, remove: value.remove ?? [] };
}

function readFixtureTree(name) {
  const base = readFixtureFile(join(fixtureRoot, "ok.json"), "ok.json");
  const tree = new Map(Object.entries(base.files));
  if (name === "ok") return tree;
  const overlay = readFixtureFile(join(casesRoot, `${name}.json`), `cases/${name}.json`);
  for (const path of overlay.remove) tree.delete(path);
  for (const [path, text] of Object.entries(overlay.files)) tree.set(path, text);
  return tree;
}

// ---- the rules ----

function* paths(tree, test) {
  for (const path of [...tree.keys()].sort()) if (test(path)) yield path;
}

function isCode(path) {
  return CODE_EXTENSIONS.some((extension) => path.endsWith(extension));
}

function inPackageSource(path) {
  return /^packages\/[^/]+\/src\//.test(path);
}

function isGenerated(path) {
  // next-env.d.ts is the file Next.js writes on every build and development start.
  return path.split("/").includes("_generated") || /\.gen\.tsx?$/.test(path) || /(?:^|\/)next-env\.d\.ts$/.test(path);
}

// Build output is read only by the bundle scan.
function isBuilt(path) {
  const parts = path.split("/");
  return parts.includes("dist") || parts.includes(".next");
}

function isExampleSource(path) {
  return path.startsWith("examples/") && !isBuilt(path);
}

function isHeaderSource(path) {
  return (inPackageSource(path) || isExampleSource(path)) && isCode(path) && !isGenerated(path);
}

function checkRequiredFiles(tree, problems) {
  for (const path of REQUIRED_FILES) {
    if (!tree.has(path)) problems.push(`${path} is missing (the public-project files, REQ-0062)`);
  }
  const licence = tree.get("LICENSE");
  if (licence !== undefined && !(/^\s*MIT License\b/.test(licence) && licence.includes("Permission is hereby granted, free of charge") && licence.includes('THE SOFTWARE IS PROVIDED "AS IS"'))) {
    problems.push("LICENSE does not hold the MIT licence text (TST-0032)");
  }
}

function checkSecurityModel(tree, problems) {
  const text = tree.get("docs/security-model.md");
  if (text === undefined) return;
  SECURITY_MODEL_POINTS.forEach(([point, terms], index) => {
    const missing = terms.filter((term) => !term.test(text));
    if (missing.length > 0) {
      problems.push(`docs/security-model.md does not state point ${index + 1} of REQ-0082 (${point}): it lacks the term ${missing.map((term) => `/${term.source}/`).join(", ")}`);
    }
  });
}

function checkSecurityPolicy(tree, problems) {
  const text = tree.get("SECURITY.md");
  if (text === undefined) return;
  const time = RESPONSE_TIME.exec(text);
  if (time !== null) problems.push(`SECURITY.md names a response time ("${time[0]}"); REQ-0087 promises none`);
  if (!(/security advisor(?:y|ies)/i.test(text) && /GitHub/.test(text) && /private/i.test(text) && /remote|published/i.test(text))) {
    problems.push("SECURITY.md does not give the reporting route: private reporting through GitHub security advisories, once the repository is published (REQ-0087)");
  }
  if (!(/latest release/i.test(text) && /1\.0\.0/.test(text))) {
    problems.push("SECURITY.md does not name the versions that get fixes: the latest release only, before 1.0.0 (REQ-0087)");
  }
  const steps = [
    ["acknowledge", /acknowledg/i],
    ["fix in a new release", /new release/i],
    ["disclose in an advisory", /disclos/i],
  ];
  const lacking = steps.filter(([, term]) => !term.test(text)).map(([step]) => step);
  if (lacking.length > 0) problems.push(`SECURITY.md does not state the handling steps (lacks: ${lacking.join(", ")}) (REQ-0087)`);
}

// True when `url` is `{publicUrl}/github/callback` with a publicUrl written as the configuration accepts it: the origin, then
// the path of one or more segments, and nothing else.
function isGithubCallback(url) {
  const suffix = "/github/callback";
  if (!url.endsWith(suffix)) return false;
  const publicUrl = url.slice(0, -suffix.length);
  let parsed;
  try {
    parsed = new URL(publicUrl);
  } catch {
    return false;
  }
  return (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.pathname !== "/" && parsed.origin + parsed.pathname === publicUrl && parsed.search === "" && parsed.hash === "";
}

function checkGithubGuide(tree, problems) {
  const checkSource = tree.get(CHECK_SOURCE);
  if (checkSource !== undefined && !CALLBACK_PRINT.test(checkSource)) {
    problems.push(`${CHECK_SOURCE} no longer prints the callback URL as {publicUrl}/{provider id}/callback; update the callback rule in scripts/check-public-files.mjs and the guide`);
  }
  const text = tree.get("docs/github-oauth-app.md");
  if (text === undefined) return;
  const callbacks = (text.match(/https?:\/\/[^\s`)>"'<]+/g) ?? []).map((url) => url.replace(/[.,;:]+$/, "")).filter((url) => /\/callback(?:[/?#]|$)/.test(url));
  if (callbacks.length === 0) problems.push("docs/github-oauth-app.md has no callback URL; it must show the one evo-auth check prints, {publicUrl}/github/callback");
  for (const url of callbacks) {
    if (!isGithubCallback(url)) problems.push(`docs/github-oauth-app.md has the callback URL ${url}, which is not the form evo-auth check prints: {publicUrl}/github/callback`);
  }
  const lines = text.split(/\r?\n/);
  const wildcard = lines.findIndex((line) => /wildcard/i.test(line));
  const firstStep = lines.findIndex((line) => /^\s{0,3}(?:#{1,6}\s*(?:step\s*)?1\b|1[.)]\s)/i.test(line));
  if (wildcard === -1) problems.push("docs/github-oauth-app.md has no wildcard redirect warning (REQ-0089)");
  else if (firstStep === -1) problems.push('docs/github-oauth-app.md has no first setup step (a "1." list item or a "Step 1" heading), so the wildcard warning\'s place cannot be checked');
  else if (wildcard > firstStep) problems.push(`docs/github-oauth-app.md puts the wildcard warning after the first setup step (line ${wildcard + 1} against line ${firstStep + 1}); REQ-0089 puts it before`);
}

function checkHeaders(tree, problems) {
  for (const path of paths(tree, isHeaderSource)) {
    const lines = tree.get(path).split("\n");
    const first = lines[0]?.startsWith("#!") ? 1 : 0;
    if ((lines[first] ?? "").replace(/\r$/, "") === HEADER) continue;
    if (lines.some((line) => line.replace(/\r$/, "") === HEADER)) {
      problems.push(`${path} has the licence header, but not as its first line (after a shebang, if any)`);
    } else {
      problems.push(`${path} lacks the licence header: its first line must be "${HEADER}"`);
    }
  }
}

function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version);
  return match === null ? null : match.slice(1, 4).map(Number);
}

function readManifest(tree, path, problems) {
  try {
    const value = JSON.parse(tree.get(path));
    if (isRecord(value)) return value;
  } catch {
    // falls through to the problem below
  }
  problems.push(`${path} is not a JSON object`);
  return null;
}

function checkVersions(tree, problems) {
  for (const path of paths(tree, (name) => name === "package.json" || /^packages\/[^/]+\/package\.json$/.test(name))) {
    const manifest = readManifest(tree, path, problems);
    if (manifest === null) continue;
    const parts = typeof manifest.version === "string" ? parseSemver(manifest.version) : null;
    if (parts === null) problems.push(`${path} holds no valid version (semantic versioning, from 0.1.0)`);
    else if (parts[0] === 0 && parts[1] === 0) problems.push(`${path} holds the version ${manifest.version}, below 0.1.0 (REQ-0062)`);
  }
}

function isPortabilityFile(path) {
  return inPackageSource(path) || isExampleSource(path) || /^packages\/[^/]+\/package\.json$/.test(path) || /^docs\/reference\/[^/]+\.md$/.test(path);
}

function checkPortability(tree, problems) {
  for (const path of paths(tree, isPortabilityFile)) {
    const lines = tree.get(path).split("\n");
    lines.forEach((line, index) => {
      const machine = DRIVE_PATH.exec(line) ?? UNIX_HOME_PATH.exec(line) ?? WINDOWS_HOME_PATH.exec(line);
      if (machine !== null) problems.push(`${path}:${index + 1} contains a machine path ("${machine[0]}"); REQ-0054 allows none`);
      const repository = OTHER_REPOSITORY.exec(line);
      if (repository !== null) problems.push(`${path}:${index + 1} names another repository ("${repository[0]}"); REQ-0054 allows none`);
    });
  }
}

function exportedIdentifiers(text) {
  const names = [];
  for (const match of text.matchAll(/\bexport\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|interface|type|enum|namespace|module)\s+([A-Za-z_$][\w$]*)/g)) names.push(match[1]);
  for (const match of text.matchAll(/\bexport\s+default\s+(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) names.push(match[1]);
  for (const match of text.matchAll(/\bexport\s+\*\s+as\s+([A-Za-z_$][\w$]*)/g)) names.push(match[1]);
  for (const match of text.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of match[1].split(",")) names.push(...part.trim().split(/\s+as\s+/).filter((name) => name !== ""));
  }
  return names;
}

function exportEntries(value, prefix = "") {
  if (typeof value === "string") return [[prefix, value]];
  if (isRecord(value)) return Object.entries(value).flatMap(([key, inner]) => exportEntries(inner, prefix === "" ? key : `${prefix} ${key}`));
  return [];
}

function checkClerkName(tree, problems) {
  const clerk = /clerk/i;
  for (const path of paths(tree, (name) => /^(?:packages|examples)\/[^/]+\/package\.json$/.test(name))) {
    const manifest = readManifest(tree, path, problems);
    if (manifest === null) continue;
    if (typeof manifest.name === "string" && clerk.test(manifest.name)) problems.push(`${path} names the package "${manifest.name}", which uses the Clerk name`);
    for (const [key, target] of exportEntries(manifest.exports)) {
      if (clerk.test(key) || clerk.test(target)) problems.push(`${path} has the exports entry "${key}" -> "${target}", which uses the Clerk name`);
    }
    if (isRecord(manifest.bin)) {
      for (const key of Object.keys(manifest.bin)) if (clerk.test(key)) problems.push(`${path} has the bin entry "${key}", which uses the Clerk name`);
    }
  }
  for (const path of paths(tree, (name) => (inPackageSource(name) || isExampleSource(name)) && isCode(name))) {
    for (const name of exportedIdentifiers(tree.get(path))) {
      if (clerk.test(name)) problems.push(`${path} exports the identifier "${name}", which uses the Clerk name`);
    }
  }
}

// What each package and example must have built before the bundle scan reads it.
function bundleFolders(tree) {
  const folders = [];
  for (const path of paths(tree, (name) => /^packages\/[^/]+\/package\.json$/.test(name))) {
    folders.push({ folder: `${path.slice(0, -"package.json".length)}dist`, build: "pnpm build" });
  }
  for (const path of paths(tree, (name) => /^examples\/[^/]+\/package\.json$/.test(name))) {
    const base = path.slice(0, -"package.json".length);
    const name = readManifestName(tree.get(path));
    const next = ["next.config.mjs", "next.config.js", "next.config.ts"].some((file) => tree.has(`${base}${file}`));
    folders.push({ folder: next ? `${base}.next/static` : `${base}dist/client`, build: `pnpm --filter ${name ?? "<the example package>"} build` });
  }
  return folders;
}

function readManifestName(text) {
  try {
    const value = JSON.parse(text);
    return isRecord(value) && typeof value.name === "string" ? value.name : null;
  } catch {
    return null;
  }
}

function checkBundles(tree, problems) {
  for (const { folder, build } of bundleFolders(tree)) {
    const files = [...paths(tree, (path) => path.startsWith(`${folder}/`))];
    if (files.length === 0) {
      problems.push(`${folder} holds no built files, so its bundle cannot be scanned: run ${build} first (condition 3 of ARC-0015)`);
      continue;
    }
    for (const path of files) {
      const text = tree.get(path);
      const variable = ENV_VARIABLE_OF_A_KEY.exec(text);
      if (variable !== null) problems.push(`${path} names ${variable[0]}, a variable that holds an admin or deploy key; client bundles must not (condition 3 of ARC-0015)`);
      if (DEPLOY_KEY.test(text)) problems.push(`${path} holds what looks like a deploy key; client bundles must not (condition 3 of ARC-0015)`);
      if (ADMIN_KEY.test(text)) problems.push(`${path} holds what looks like an admin key; client bundles must not (condition 3 of ARC-0015)`);
    }
  }
}

function checkTree(tree) {
  const problems = [];
  checkRequiredFiles(tree, problems);
  checkSecurityModel(tree, problems);
  checkSecurityPolicy(tree, problems);
  checkGithubGuide(tree, problems);
  checkHeaders(tree, problems);
  checkVersions(tree, problems);
  checkPortability(tree, problems);
  checkClerkName(tree, problems);
  checkBundles(tree, problems);
  return problems;
}

// ---- running ----

function report(label, problems) {
  for (const problem of problems) console.log(`  FAIL ${label}: ${problem}`);
  return problems.length === 0;
}

function checkRepository() {
  const tree = readRepository();
  const problems = checkTree(tree);
  if (!report("repository", problems)) return false;
  console.log(`  ok   repository: ${tree.size} files read, every rule passed`);
  return true;
}

function fixtureProblems(name) {
  try {
    return checkTree(readFixtureTree(name));
  } catch (error) {
    if (!(error instanceof CheckError)) throw error;
    return [error.message];
  }
}

function checkFixtures() {
  let ok = true;
  const known = new Set(FIXTURES.map(([name]) => name));
  for (const entry of readdirSync(casesRoot)) {
    if (!entry.endsWith(".json") || !known.has(entry.slice(0, -".json".length))) ok = report(`fixture ${entry}`, ["it is not listed in this script"]) && ok;
  }
  for (const [name] of FIXTURES) {
    if (name !== "ok" && !existsSync(join(casesRoot, `${name}.json`))) ok = report(`fixture ${name}`, ["its file is missing"]) && ok;
  }
  if (!ok) return false;
  for (const [name, expected] of FIXTURES) {
    const problems = fixtureProblems(name);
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
    if (args.length > 1) fail(`unknown arguments ${args.join(" ")}; this check takes at most one fixture name`);
    if (args.length === 1) {
      if (!FIXTURES.some(([name]) => name === args[0])) fail(`unknown fixture ${args[0]}`);
      const problems = fixtureProblems(args[0]);
      if (!report(`fixture ${args[0]}`, problems)) return 1;
      console.log(`  ok   fixture ${args[0]} passes`);
      return 0;
    }
    console.log("Fixtures (each must behave as stated):");
    const fixturesOk = checkFixtures();
    console.log("Repository:");
    const repositoryOk = checkRepository();
    if (!fixturesOk || !repositoryOk) return 1;
    console.log("check-public-files: the repository and every fixture behaved as required");
    return 0;
  } catch (error) {
    console.error(error instanceof CheckError ? `check-public-files: ${error.message}` : (error?.stack ?? String(error)));
    return 1;
  }
}

process.exitCode = main();
