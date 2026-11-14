// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0011 REQ-0048 REQ-0061 REQ-0071 ARC-0002 ARC-0003 ARC-0015 IMP-0028 TST-0054
// Lint boundary check (REQ-0061, REQ-0004, ARC-0002, ARC-0015 condition 2, TST-0054). Node built-ins only.
//
//   node scripts/check-lint-boundary.mjs   (pnpm run check:lint)
//
// Runs oxlint with the real .oxlintrc.json over the fixture trees in scripts/fixtures/lint and requires every file in
// bad/<case> to fail with the rule that case is meant for, and every file in good/<case> to pass with no diagnostic. It
// also scans the real package.json files, and the fixture ones, for Nitro as a dependency (REQ-0048).
//
// A fixture tree mirrors the repository paths the config's overrides match (packages/core/src/..., packages/convex/src/...),
// so the real overrides apply to it. The config's ignorePatterns exist only to keep these deliberately bad files out of
// `pnpm lint`; the check copies the config without them into a temporary directory beside a copy of the fixtures.
// Each rule puts its own tag, [evo-auth/<rule>], in its message; a bad case names the tag it needs and some text from
// the message (usually the import specifier or property), and fails if a diagnostic of another rule appears too.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "lint");
const LINTED = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const TAG = /\[evo-auth\/([a-z-]+)\]/;
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const NITRO = /^(nitro|nitropack|@nitrojs\/.+)$/;

// Each bad case: its name, the rule tag it must fail with, and text that diagnostic must contain.
const BAD = [
  ["core-library-imports-convex", "core-library", "imports nothing from convex"],
  ["core-library-type-imports-convex", "core-library", "imports nothing from convex"],
  ["core-library-imports-react", "core-library", "imports nothing from react"],
  ["core-library-imports-framework", "core-library", "imports no other package"],
  ["core-library-imports-node-prefixed", "core-library", "imports nothing from any node: module"],
  ["core-library-imports-node-bare", "core-library", "imports nothing from any node: module"],
  ["core-library-dynamic-imports-node", "core-library", "imports nothing from any node: module"],
  ["core-library-reexports-node", "core-library", "imports nothing from any node: module"],
  ["core-test-imports-convex", "core-tests", "import nothing from convex"],
  ["core-test-imports-convex-test", "core-tests", "'convex-test'"],
  ["nitro-imported-by-package", "no-nitro", "'nitropack/config'"],
  ["nitro-imported-by-example", "no-nitro", "'nitro/vite'"],
  ["nitro-dependency-in-package", "no-nitro", "nitropack"],
  ["nitro-dependency-in-example", "no-nitro", "nitro"],
  ["component-imports-core-root", "component-no-signing", "'@evo-auth/core' import"],
  ["component-imports-core-testing", "component-no-signing", "'@evo-auth/core/testing'"],
  ["component-imports-core-crypto", "component-no-signing", "'@evo-auth/core/crypto'"],
  ["component-imports-keys-by-path", "component-no-signing", "keys/index.js"],
  ["component-imports-secrets-by-path", "component-no-signing", "secrets.js"],
  ["component-imports-tokens-by-path", "component-no-signing", "tokens/index.js"],
  ["component-imports-pipeline-by-path", "component-no-signing", "pipeline.js"],
  ["core-storage-imports-crypto", "component-no-signing", "'../crypto/index.js'"],
  ["core-storage-imports-keys", "component-no-signing", "'../keys.js'"],
  ["core-storage-imports-secrets", "component-no-signing", "'../secrets/read.js'"],
  ["core-storage-imports-tokens", "component-no-signing", "'../tokens.js'"],
  ["core-storage-imports-pipeline", "component-no-signing", "'../pipeline/index.js'"],
  ["core-library-uses-process", "core-globals", "'process'"],
  ["core-library-uses-buffer", "core-globals", "'Buffer'"],
  ["core-library-uses-global", "core-globals", "'global'"],
  ["core-library-uses-require", "core-globals", "'require'"],
  ["core-library-uses-module", "core-globals", "'module'"],
  ["core-library-uses-dirname", "core-globals", "'__dirname'"],
  ["core-library-uses-filename", "core-globals", "'__filename'"],
  ["core-library-uses-set-immediate", "core-globals", "'setImmediate'"],
  ["core-library-uses-window", "core-globals", "'window'"],
  ["core-library-uses-document", "core-globals", "'document'"],
  ["core-library-uses-local-storage", "core-globals", "'localStorage'"],
  ["core-library-uses-session-storage", "core-globals", "'sessionStorage'"],
  ["cli-imported-by-core-test", "cli-private", "'../src/cli/bin.js'"],
  ["cli-imported-by-core-test-cli-checks", "cli-private", "'../../src/cli/bin.js'"],
  ["cli-imported-by-core-test-clix", "cli-private", "'../../src/cli/bin.js'"],
  ["core-library-reads-global-this-property", "core-globals", "'globalThis.process'"],
  ["core-library-reads-global-this-string-key", "core-globals", "'globalThis.process'"],
  ["core-library-destructures-global-this", "core-globals", "'globalThis.process'"],
  ["core-library-reads-self-property", "core-globals", "'self.localStorage'"],
  ["core-storage-imports-core-root", "component-no-signing", "'../index.js'"],
  ["core-storage-imports-testing", "component-no-signing", "'../testing/index.js'"],
  ["component-imports-client", "component-no-signing", "'../client/http-actions.js'"],
  ["component-reach-from-test-folder-in-client", "component-reach", "'signOut'"],
  ["core-library-imports-convex-by-path", "core-library", "imports nothing from convex"],
  ["core-library-imports-react-by-path", "core-library", "imports nothing from react"],
  ["core-storage-imports-parent-bare", "relative-import-canonical", "'..'"],
  ["core-storage-imports-parent-star-export", "relative-import-canonical", "'../'"],
  ["core-storage-imports-core-root-dot-segment", "relative-import-canonical", "'./../index.js'"],
  ["core-storage-imports-core-root-from-subfolder", "component-no-signing", "'../../index.js'"],
  ["core-storage-imports-core-root-declaration", "component-no-signing", "'../index.d.ts'"],
  ["core-library-imports-convex-by-dot-path", "relative-import-canonical", "'./../../convex/src/x.js'"],
  ["core-library-imports-react-by-dot-path", "relative-import-canonical", "'./../../react/src/x.js'"],
  ["core-library-imports-convex-by-detour", "relative-import-canonical", "'./x/../../../convex/src/x.js'"],
  ["core-library-imports-react-by-detour", "relative-import-canonical", "'../.././../react/src/x.js'"],
  ["component-imports-client-file", "component-no-signing", "'../client.js'"],
  ["cli-imported-by-core-library-file", "cli-private", "'./cli.js'"],
  ["component-reach-imports-adapter-folder", "component-reach", "'./storage-adapter/index.js'"],
  ["nitro-deep-subpath-imported-by-package", "no-nitro", "'nitropack/runtime/internal'"],
  ["core-test-imports-convex-deep-subpath", "core-tests", "'convex/dist/esm/values'"],
  ["relative-import-bare-dot", "relative-import-canonical", "'.'"],
  ["relative-import-bare-parent", "relative-import-canonical", "'..'"],
  ["relative-import-trailing-slash", "relative-import-canonical", "'./a/b/'"],
  ["relative-import-trailing-slash-parent", "relative-import-canonical", "'../'"],
  ["relative-import-double-slash", "relative-import-canonical", "'./a//b.js'"],
  ["relative-import-dot-after-leading-dot", "relative-import-canonical", "'./././b.js'"],
  ["relative-import-dot-after-parent", "relative-import-canonical", "'.././b.js'"],
  ["relative-import-dot-in-middle", "relative-import-canonical", "'./a/./b.js'"],
  ["relative-import-dot-last", "relative-import-canonical", "'./a/.'"],
  ["relative-import-parent-after-dot", "relative-import-canonical", "'./../b.js'"],
  ["relative-import-parent-after-name", "relative-import-canonical", "'./a/../b.js'"],
  ["relative-import-parent-after-parent-and-name", "relative-import-canonical", "'../a/../b.js'"],
  ["relative-import-parent-last", "relative-import-canonical", "'../..'"],
  ["relative-import-no-extension", "relative-import-canonical", "'./a/b'"],
  ["relative-import-folder-by-name", "relative-import-canonical", "'../../src'"],
  ["relative-import-export-from", "relative-import-canonical", "'./a//b.js'"],
  ["relative-import-export-named-from", "relative-import-canonical", "'./a/./b.js'"],
  ["relative-import-dynamic", "relative-import-canonical", "'./a/../b.js'"],
  ["relative-import-equals", "relative-import-canonical", "'./a/../b.js'"],
  ["relative-import-non-canonical-in-example", "relative-import-canonical", "'./a/../b.js'"],
  ["relative-import-non-canonical-in-script", "relative-import-canonical", "'./a/./b.mjs'"],
  ["core-storage-climbs-through-src", "component-no-signing", "'../../src/index.js'"],
  ["core-storage-climbs-through-dist", "component-no-signing", "'../../dist/index.js'"],
  ["core-storage-climbs-through-core-folder", "component-no-signing", "'../../../core/src/index.js'"],
  ["core-storage-climbs-to-another-package", "component-no-signing", "'../../../shared/src/index.js'"],
  ["core-test-imports-convex-by-path", "core-tests", "'../../convex/src/index.js'"],
  ["core-test-imports-convex-by-repo-path", "core-tests", "'../../../packages/convex/src/index.js'"],
  ["core-test-in-cli-folder-imports-convex-by-path", "core-tests", "'../../../convex/src/index.js'"],
  ["core-library-imports-convex-by-repo-path", "core-library", "imports nothing from convex"],
  ["core-library-imports-react-by-repo-path", "core-library", "imports nothing from react"],
  ["component-imports-parent-index", "component-no-signing", "'../index.js'"],
  ["component-imports-server-by-path", "component-no-signing", "'../server.js'"],
  ["component-imports-convex-package-root", "component-no-signing", "'@evo-auth/convex'"],
  ["component-imports-convex-package-client", "component-no-signing", "'@evo-auth/convex/client'"],
  ["component-subfolder-climbs-out", "component-no-signing", "'../../client/http-actions.js'"],
  ["component-two-folders-down-climbs-out", "component-no-signing", "'../../../lib.js'"],
  ["component-three-folders-down-climbs-out", "component-no-signing", "'../../../../lib.js'"],
  ["component-imports-core-folder-file", "component-no-signing", "'../../../core/src/index.js'"],
  ["react-source-uses-module-require", "no-require", "'module'"],
  ["react-source-uses-require-call", "no-require", "'require'"],
  ["example-source-uses-bare-require", "no-require", "'require'"],
  ["example-convex-uses-module-require", "no-require", "'module'"],
  ["convex-test-folder-uses-bare-require", "no-require", "'require'"],
  ["convex-src-test-uses-module-require", "no-require", "'module'"],
  ["core-test-uses-bare-require", "no-require", "'require'"],
  ["core-src-test-uses-require-call", "no-require", "'require'"],
  ["core-cli-uses-bare-require", "no-require", "'require'"],
  ["component-reach-from-example-convex-test", "component-reach", "'signOut'"],
  ["cli-imported-by-core-library", "cli-private", "'./cli/bin.js'"],
  ["cli-imported-by-convex", "cli-private", "'@evo-auth/core/cli'"],
  ["nitro-imported-by-component", "no-nitro", "'nitropack'"],
  ["cli-imported-by-react-by-path", "cli-private", "'../../core/src/cli/bin.js'"],
  ["component-reach-exchange-refresh", "component-reach", "'exchangeRefresh'"],
  ["component-reach-sign-out", "component-reach", "'signOut'"],
  ["component-reach-reverify-start", "component-reach", "'reverifyStart'"],
  ["component-reach-complete-sign-in", "component-reach", "'completeSignIn'"],
  ["component-reach-by-destructuring", "component-reach", "'signOut'"],
  ["component-reach-by-string-key", "component-reach", "'completeSignIn'"],
  ["component-reach-from-example-convex-function", "component-reach", "'signOut'"],
  ["component-reach-imports-adapter", "component-reach", "'./storage-adapter.js'"],
  ["component-reach-reexports-adapter", "component-reach", "'./storage-adapter.js'"],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

function listFiles(directory, prefix = "") {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...listFiles(join(directory, entry.name), relative));
    else found.push(relative);
  }
  return found;
}

const extension = (file) => file.slice(file.lastIndexOf("."));

function caseNames(kind) {
  const directory = join(fixtureRoot, kind);
  if (!existsSync(directory)) fail(`fixture directory scripts/fixtures/lint/${kind} is missing`);
  return readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

// ---- Nitro in package.json (REQ-0048) ----

function nitroFaults(manifestPath, label) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    fail(`${label} is not valid JSON (${error.message})`);
  }
  const faults = [];
  for (const field of DEPENDENCY_FIELDS) {
    for (const name of Object.keys(manifest?.[field] ?? {})) {
      if (NITRO.test(name)) faults.push({ tag: "no-nitro", text: `${label}: ${field} lists ${name}; Nitro is not a dependency of any package or example` });
    }
  }
  return faults;
}

function realManifests() {
  const found = [join(root, "package.json")];
  for (const parent of ["packages", "examples"]) {
    if (!existsSync(join(root, parent))) continue;
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      const manifest = join(root, parent, entry.name, "package.json");
      if (entry.isDirectory() && existsSync(manifest)) found.push(manifest);
    }
  }
  return found;
}

// ---- running oxlint ----

function oxlintScript() {
  let packagePath;
  try {
    packagePath = createRequire(join(root, "package.json")).resolve("oxlint/package.json");
  } catch {
    fail("oxlint is not installed; run `pnpm install --frozen-lockfile`");
  }
  const bin = JSON.parse(readFileSync(packagePath, "utf8")).bin;
  const relative = typeof bin === "string" ? bin : bin?.oxlint;
  if (!relative) fail("the installed oxlint package names no bin script");
  return join(dirname(packagePath), relative);
}

// Copies the real config (without ignorePatterns) and the fixtures into workDir and returns oxlint's diagnostics by case.
function lintFixtures(workDir) {
  const config = JSON.parse(readFileSync(join(root, ".oxlintrc.json"), "utf8"));
  delete config.ignorePatterns;
  writeFileSync(join(workDir, ".oxlintrc.json"), JSON.stringify(config));
  cpSync(fixtureRoot, join(workDir, "fixtures"), { recursive: true });
  const expectedFiles = listFiles(fixtureRoot).filter((file) => LINTED.has(extension(file))).length;
  // Started with node and an argument list, never through a shell, and hidden.
  const result = spawnSync(process.execPath, [oxlintScript(), "-c", ".oxlintrc.json", "-f", "json", "fixtures"], { cwd: workDir, encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  if (result.error) fail(`could not start oxlint: ${result.error.message}`);
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    fail(`oxlint did not print a JSON report (exit ${result.status}): ${(result.stderr || result.stdout).trim()}`);
  }
  // A file oxlint skipped would pass silently, so every fixture source file must have been linted.
  if (report.number_of_files !== expectedFiles) fail(`oxlint linted ${report.number_of_files} fixture files, expected ${expectedFiles}`);
  const byCase = new Map();
  for (const diagnostic of report.diagnostics) {
    const [, kind, name] = String(diagnostic.filename).replaceAll("\\", "/").split("/");
    const text = `${diagnostic.message} ${diagnostic.help ?? ""}`.trim();
    const key = `${kind}/${name}`;
    if (!byCase.has(key)) byCase.set(key, []);
    byCase.get(key).push({ tag: TAG.exec(text)?.[1] ?? diagnostic.code ?? null, text, line: diagnostic.labels?.[0]?.span?.line });
  }
  return byCase;
}

function manifestFaultsFor(kind, name) {
  const directory = join(fixtureRoot, kind, name);
  return listFiles(directory)
    .filter((file) => file.endsWith("package.json"))
    .flatMap((file) => nitroFaults(join(directory, file), `${kind}/${name}/${file}`));
}

// ---- the class sweep: every spelling of a path to a forbidden target must be refused ----
//
// The fixtures prove named cases. This proves the class: for each boundary and each source location it applies to, it
// generates many spellings of a path to each target (climbing out and back in through src, dist and the package folder,
// leading ./, . and .. in the middle, doubled and trailing slashes, with and without extension, index and bare folders),
// lints them all with the real configuration, and requires that
//   - every spelling that is not canonical (see isCanonical) is refused,
//   - every canonical spelling that resolves into a forbidden target is refused, and
//   - every canonical spelling of an allowed target passes.
// Where a target lies is decided by walking the specifier with node:path, never by the config's own patterns. A few
// spellings are refused on purpose beyond the contract (the "conservative" cases below) and are not asserted either way.

const REPO = "/r";

// Canonical: ./a/b.js or ../../a/b.js and nothing else. In a package the last segment also has an extension.
function isCanonical(spec, inPackages) {
  const segments = spec.split("/");
  if (segments.includes("")) return false; // trailing or doubled slash
  let index = 0;
  if (segments[0] === ".") index = 1;
  else while (segments[index] === "..") index += 1;
  const rest = segments.slice(index);
  if (index === 0 || rest.length === 0 || rest.includes(".") || rest.includes("..")) return false;
  return !inPackages || rest.at(-1).includes(".");
}

// Walks a specifier from the importing directory; returns where it ends, every folder it passes and how far up it goes.
function walkSpecifier(directory, spec) {
  let current = posix.join(REPO, directory);
  const visited = [current];
  let level = 0;
  let lowest = 0;
  for (const segment of spec.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      current = posix.dirname(current);
      level -= 1;
    } else {
      current = posix.join(current, segment);
      level += 1;
    }
    lowest = Math.min(lowest, level);
    visited.push(current);
  }
  const strip = (path) => path.slice(REPO.length + 1);
  return { raw: strip(current), visited: visited.map(strip), climbs: -lowest };
}

// The module a resolved path names: extension dropped, and a trailing /index meaning its folder.
const moduleOf = (raw) => raw.replace(/\.d\.[cm]?ts$|\.[cm]?[jt]sx?$|\.json$/, "").replace(/\/index$/, "");
const inside = (path, zone) => path === zone || path.startsWith(`${zone}/`);

const BANNED_STORAGE = ["crypto", "keys", "secrets", "tokens", "pipeline", "testing"];
const CORE_ROOTS = ["packages/core", "packages/core/src", "packages/core/dist"];

// Each boundary: where it applies (source files), targets to spell, and what is forbidden or conservatively refused.
const SWEEPS = [
  {
    name: "component stays inside its folder",
    sources: ["packages/convex/src/component/a.ts", "packages/convex/src/component/sub/a.ts", "packages/convex/src/component/sub/deep/a.ts", "packages/convex/src/component/s/t/u/a.ts"],
    targets: ["packages/convex/src/component/lib", "packages/convex/src/component/sub/x", "packages/convex/src/component/_generated/server", "packages/convex/src/component/clients", "packages/convex/src/component", "packages/convex/src/index", "packages/convex/src/server", "packages/convex/src/lib", "packages/convex/src/client/index", "packages/convex/src/client/http-actions", "packages/convex/src/client/storage-adapter", "packages/convex/src", "packages/convex", "packages/core/src/index", "packages/core/src/storage/index", "packages/core/src/crypto/index", "packages/core/dist/index", "packages/core", "packages/react/src/index"],
    forbidden: ({ visited }) => visited.some((path) => !inside(path, "packages/convex/src/component")),
    // Three or more folders down, three climbs are refused even when they stay inside the component.
    conservative: ({ source, walked, canonical }) => canonical && source.split("/").length - 5 >= 3 && walked.climbs >= 3 && inside(walked.raw, "packages/convex/src/component"),
  },
  {
    name: "core's storage entry stays in src and avoids the signing modules, root and testing",
    sources: ["packages/core/src/storage/a.ts", "packages/core/src/storage/sub/a.ts"],
    targets: ["packages/core/src/index", "packages/core/src", "packages/core", "packages/core/dist/index", "packages/core/dist", "packages/core/src/testing/index", "packages/core/src/crypto/index", "packages/core/src/keys", "packages/core/src/secrets/read", "packages/core/src/tokens", "packages/core/src/pipeline/index", "packages/core/src/types", "packages/core/src/cryptography", "packages/core/src/keyboard", "packages/core/src/testing-helpers", "packages/core/src/storage/types", "packages/core/src/storage/index", "packages/core/src/storage/sub/y", "packages/react/src/index", "packages/convex/src/index"],
    forbidden: ({ walked }) => {
      const segments = walked.raw.split("/").map((segment) => segment.replace(/\.d\.[cm]?ts$|\.[^.]*$/, ""));
      return walked.climbs >= 2 || CORE_ROOTS.includes(moduleOf(walked.raw)) || segments.some((segment) => BANNED_STORAGE.includes(segment));
    },
    // A file one folder down may not import ../index.js (storage's own index) because the ban on core's root cannot tell the two apart.
    conservative: ({ walked, spec }) => spec.startsWith("../index") && moduleOf(walked.raw) === "packages/core/src/storage",
  },
  {
    name: "core library code does not enter the convex or react package",
    sources: ["packages/core/src/a.ts", "packages/core/src/sub/a.ts"],
    targets: ["packages/convex/src/index", "packages/convex/src/client/index", "packages/convex/package", "packages/convex", "packages/react/src/index", "packages/react", "packages/convex-utils/index", "packages/react-helpers/index", "packages/core/src/x", "packages/core/test/y", "packages/core/package", "packages/convex", "packages/other/src/index"],
    forbidden: ({ walked }) => ["packages/convex", "packages/react"].some((zone) => inside(walked.raw, zone)),
    // A folder named convex or react elsewhere is refused by name, not by position.
    conservative: ({ walked, canonical }) => canonical && /(^|\/)(convex|react)(\/|$)/.test(walked.raw) && !["packages/convex", "packages/react"].some((zone) => inside(walked.raw, zone)),
  },
  {
    name: "core tests do not enter the convex package",
    sources: ["packages/core/test/a.test.ts", "packages/core/test/sub/a.test.ts", "packages/core/test/cli/a.test.ts"],
    targets: ["packages/convex/src/index", "packages/convex/src/client/index", "packages/convex", "packages/convex-utils/index", "packages/core/src/x", "packages/core/test/y", "packages/react/src/index"],
    forbidden: ({ walked }) => inside(walked.raw, "packages/convex"),
    conservative: ({ walked, canonical }) => canonical && /(^|\/)convex(\/|$)/.test(walked.raw) && !inside(walked.raw, "packages/convex"),
  },
  {
    name: "only core's own command-line tests import the command line",
    sources: ["packages/react/src/a.ts", "packages/convex/src/client/a.ts", "packages/core/src/a.ts", "packages/core/test/a.test.ts"],
    targets: ["packages/core/src/cli/bin", "packages/core/src/cli", "packages/core/src/cli/sub/x", "packages/core/dist/cli/bin", "packages/core/src/clix", "packages/core/src/cli-utils", "packages/core/src/client", "packages/core/src/x"],
    forbidden: ({ walked }) => /^packages\/core\/(src|dist)\/cli(\.[^/]*)?(\/|$)/.test(walked.raw),
    conservative: () => false,
  },
  {
    name: "only two modules touch the convex storage adapter",
    sources: ["packages/convex/src/client/a.ts", "packages/convex/src/client/sub/a.ts", "packages/react/src/a.ts", "examples/tanstack-convex/src/a.ts"],
    targets: ["packages/convex/src/client/storage-adapter", "packages/convex/src/client/storage-adapters", "packages/convex/src/client/storage-adapter-utils", "packages/convex/src/client/http-actions", "packages/convex/src/client/x"],
    forbidden: ({ walked }) => /^packages\/convex\/src\/client\/storage-adapter(\.[^/]*)?(\/|$)/.test(walked.raw),
    conservative: () => false,
  },
  {
    name: "relative imports are canonical everywhere the lint runs",
    sources: ["packages/react/src/a.ts", "packages/react/src/sub/a.ts", "examples/tanstack-convex/src/a.ts", "examples/tanstack-convex/src/sub/a.ts", "scripts/a.mjs"],
    targets: ["packages/react/src/x", "packages/react/src/sub/y", "packages/react/src/index", "packages/react/src", "packages/react", "packages/react/package", "examples/tanstack-convex/src/x", "examples/tanstack-convex/src/sub/y", "examples/tanstack-convex/src", "examples/tanstack-convex/package", "scripts/b"],
    forbidden: () => false,
    conservative: () => false,
  },
];

const SEGMENT_DETOURS = ["x", "src", "dist"];
// Every extension spelling is generated as a base; the segment mutations below are applied to these three only.
const MUTATED = new Set(["", ".js", "/index.js"]);
const EXTENSIONS = ["", ".js", ".ts", ".d.ts", ".tsx", ".mjs", "/index", "/index.js", "/index.d.ts"];

// Every spelling of one target from one directory, written as an import specifier.
function spellingsOf(directory, target) {
  const depth = directory.split("/").length;
  const bases = new Set();
  const mutate = new Set();
  for (const extension of EXTENSIONS) {
    const form = posix.join(REPO, `${target}${extension}`);
    for (let up = 0; up <= depth; up += 1) {
      const ancestor = posix.join(REPO, ...directory.split("/").slice(0, depth - up));
      const relative = posix.relative(ancestor, form);
      const spec = up === 0 ? (relative === "" ? "." : relative.startsWith("..") ? relative : `./${relative}`) : relative === "" ? "../".repeat(up).slice(0, -1) : `${"../".repeat(up)}${relative}`;
      bases.add(spec);
      if (MUTATED.has(extension)) mutate.add(spec);
    }
  }
  const all = new Set(bases);
  const own = directory.split("/").slice(-1);
  for (const base of bases) {
    all.add(`${base}/`).add(`${base}/.`).add(`${base}/..`).add(`${base}//`);
    if (base.startsWith("..")) all.add(`./${base}`);
  }
  for (const base of mutate) {
    const segments = base.split("/");
    for (let at = 0; at <= segments.length; at += 1) {
      const insert = (piece) => all.add([...segments.slice(0, at), piece, ...segments.slice(at)].join("/"));
      insert(".");
      insert("");
      for (const name of [...SEGMENT_DETOURS, ...own]) insert(`${name}/..`);
    }
  }
  return [...all].filter((spec) => /^\.\.?(\/|$)/.test(spec) && !/["\\\n]/.test(spec));
}

function lintSweep(workDir) {
  const config = JSON.parse(readFileSync(join(root, ".oxlintrc.json"), "utf8"));
  delete config.ignorePatterns;
  const sweepDir = join(workDir, "sweep");
  mkdirSync(sweepDir, { recursive: true });
  writeFileSync(join(sweepDir, ".oxlintrc.json"), JSON.stringify(config));
  const expectations = [];
  for (const [number, sweep] of SWEEPS.entries()) {
    for (const source of sweep.sources) {
      const directory = posix.dirname(source);
      const inPackages = source.startsWith("packages/");
      const specs = new Set(sweep.targets.flatMap((target) => spellingsOf(directory, target)));
      const lines = [...specs].map((spec) => `import "${spec}";`);
      const file = join(sweepDir, ...`s${number}/${source}`.split("/"));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${lines.join("\n")}\n`);
      expectations.push({ sweep, source, file: posix.relative(sweepDir.replaceAll("\\", "/"), file.replaceAll("\\", "/")), specs: [...specs], inPackages, directory });
    }
  }
  // Started with node and an argument list, never through a shell, and hidden. The unix format keeps a large report small.
  const result = spawnSync(process.execPath, [oxlintScript(), "-c", ".oxlintrc.json", "-f", "unix", "."], { cwd: sweepDir, encoding: "utf8", windowsHide: true, maxBuffer: 1024 * 1024 * 1024 });
  if (result.error) fail(`could not start oxlint for the sweep: ${result.error.message}`);
  const refused = new Map();
  for (const line of result.stdout.split("\n")) {
    const match = /^(.*?):(\d+):\d+: /.exec(line);
    if (!match) continue;
    const key = match[1].replaceAll("\\", "/").replace(/^\.\//, "");
    if (!refused.has(key)) refused.set(key, new Set());
    refused.get(key).add(Number(match[2]));
  }
  return { expectations, refused };
}

function checkSweep(workDir) {
  const { expectations, refused } = lintSweep(workDir);
  const counts = { generated: 0, forbiddenRefused: 0, forbiddenMissed: 0, nonCanonicalRefused: 0, nonCanonicalMissed: 0, allowedPassed: 0, allowedRefused: 0, conservative: 0 };
  const problems = [];
  console.log("Class sweep (every spelling of a path to a forbidden target is refused; every canonical spelling of an allowed one passes):");
  for (const { sweep, source, file, specs, inPackages, directory } of expectations) {
    const lines = refused.get(file) ?? new Set();
    const mine = { generated: 0, bad: 0 };
    specs.forEach((spec, index) => {
      const isRefused = lines.has(index + 1);
      const canonical = isCanonical(spec, inPackages);
      const walked = walkSpecifier(directory, spec);
      const context = { spec, source, walked, canonical, visited: walked.visited };
      counts.generated += 1;
      mine.generated += 1;
      let message = null;
      if (!canonical) {
        if (isRefused) counts.nonCanonicalRefused += 1;
        else {
          counts.nonCanonicalMissed += 1;
          message = "is not canonical but passes";
        }
      } else if (sweep.forbidden(context)) {
        if (isRefused) counts.forbiddenRefused += 1;
        else {
          counts.forbiddenMissed += 1;
          message = `reaches ${walked.raw}, a forbidden target, and passes`;
        }
      } else if (sweep.conservative(context)) {
        counts.conservative += 1;
      } else if (isRefused) {
        counts.allowedRefused += 1;
        message = `reaches ${walked.raw}, an allowed target, and is refused`;
      } else counts.allowedPassed += 1;
      if (message) {
        mine.bad += 1;
        if (problems.length < 40) problems.push(`${source}: '${spec}' ${message}`);
      }
    });
    console.log(`  ${mine.bad === 0 ? "ok  " : "FAIL"} ${sweep.name}: ${source} (${mine.generated} spellings)`);
  }
  console.log(`  generated ${counts.generated}; forbidden target refused ${counts.forbiddenRefused}, forbidden target not refused ${counts.forbiddenMissed}; non-canonical refused ${counts.nonCanonicalRefused}, not refused ${counts.nonCanonicalMissed}; allowed passed ${counts.allowedPassed}, allowed wrongly refused ${counts.allowedRefused}; conservative, not asserted ${counts.conservative}`);
  for (const problem of problems) console.log(`  FAIL ${problem}`);
  return problems.length > 0;
}

// ---- the check ----

function main() {
  const workDir = mkdtempSync(join(tmpdir(), "evo-lint-"));
  let failed = false;
  try {
    failed = checkEverything(workDir);
  } catch (error) {
    console.error(error instanceof CheckError ? `check-lint-boundary: ${error.message}` : (error?.stack ?? String(error)));
    failed = true;
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch (error) {
      console.error(`check-lint-boundary: could not remove ${workDir}: ${error.message}`);
    }
  }
  process.exitCode = failed ? 1 : 0;
}

// Returns true when anything failed.
function checkEverything(workDir) {
  let failed = false;
  const bad = caseNames("bad");
  const good = caseNames("good");
  const known = new Set(BAD.map(([name]) => name));
  for (const name of bad) {
    if (!known.has(name)) {
      console.log(`  FAIL fixture bad/${name} is not listed in this script`);
      failed = true;
    }
  }
  for (const [name] of BAD) {
    if (!bad.includes(name)) {
      console.log(`  FAIL bad fixture ${name} is listed in this script but has no directory`);
      failed = true;
    }
  }
  if (good.length === 0) {
    console.log("  FAIL there is no good fixture");
    failed = true;
  }

  const byCase = lintFixtures(workDir);
  console.log("Bad fixtures (each must fail with its own rule):");
  for (const [name, tag, text] of BAD) {
    if (!bad.includes(name)) continue;
    const diagnostics = [...(byCase.get(`bad/${name}`) ?? []), ...manifestFaultsFor("bad", name)];
    const wanted = diagnostics.find((entry) => entry.tag === tag && entry.text.includes(text));
    const stray = diagnostics.filter((entry) => entry.tag !== tag);
    if (!wanted) {
      console.log(`  FAIL ${name} did not fail with rule ${tag} containing "${text}" (got: ${diagnostics.map((entry) => entry.text).join("; ") || "no diagnostic"})`);
      failed = true;
    } else if (stray.length > 0) {
      console.log(`  FAIL ${name} also failed another rule: ${stray.map((entry) => entry.text).join("; ")}`);
      failed = true;
    } else {
      console.log(`  ok   ${name} fails: ${wanted.text}`);
    }
  }

  console.log("Good fixtures (each must pass with no diagnostic):");
  for (const name of good) {
    const diagnostics = [...(byCase.get(`good/${name}`) ?? []), ...manifestFaultsFor("good", name)];
    if (diagnostics.length === 0) console.log(`  ok   ${name} passes`);
    else {
      console.log(`  FAIL ${name} should pass but failed: ${diagnostics.map((entry) => entry.text).join("; ")}`);
      failed = true;
    }
  }

  if (checkSweep(workDir)) failed = true;

  console.log("Real package.json files (Nitro is not a dependency):");
  for (const manifest of realManifests()) {
    const label = manifest.slice(root.length + 1).replaceAll("\\", "/");
    const faults = nitroFaults(manifest, label);
    if (faults.length === 0) console.log(`  ok   ${label}`);
    else {
      for (const fault of faults) console.log(`  FAIL ${fault.text}`);
      failed = true;
    }
  }

  if (!failed) console.log("check-lint-boundary: every bad fixture failed with its own rule, every good fixture passed and the class sweep found no gap");
  return failed;
}

main();
