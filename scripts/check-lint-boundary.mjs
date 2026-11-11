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
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
  ["require-in-component", "convex-no-require", "require"],
  ["require-of-adapter", "convex-no-require", "require"],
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
  ["core-storage-imports-parent-bare", "component-no-signing", "'..'"],
  ["core-storage-imports-parent-star-export", "component-no-signing", "'../'"],
  ["core-storage-imports-core-root-dot-segment", "component-no-signing", "'./../index.js'"],
  ["core-storage-imports-core-root-from-subfolder", "component-no-signing", "'../../index.js'"],
  ["core-storage-imports-core-root-no-extension-from-subfolder", "component-no-signing", "'../../index'"],
  ["core-storage-imports-core-root-declaration", "component-no-signing", "'../index.d.ts'"],
  ["core-library-imports-convex-by-dot-path", "core-library", "imports nothing from convex"],
  ["core-library-imports-react-by-dot-path", "core-library", "imports nothing from react"],
  ["core-library-imports-convex-by-detour", "core-library", "imports nothing from convex"],
  ["core-library-imports-react-by-detour", "core-library", "imports nothing from react"],
  ["component-imports-client-file", "component-no-signing", "'../client.js'"],
  ["component-imports-core-folder", "component-no-signing", "'../../../core'"],
  ["cli-imported-by-core-library-file", "cli-private", "'./cli.js'"],
  ["component-reach-imports-adapter-folder", "component-reach", "'./storage-adapter/index.js'"],
  ["nitro-deep-subpath-imported-by-package", "no-nitro", "'nitropack/runtime/internal'"],
  ["core-test-imports-convex-deep-subpath", "core-tests", "'convex/dist/esm/values'"],
  ["convex-uses-module-require", "convex-no-require", "'module'"],
  ["convex-uses-bare-require", "convex-no-require", "'require'"],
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

  if (!failed) console.log("check-lint-boundary: every bad fixture failed with its own rule and every good fixture passed");
  return failed;
}

main();
