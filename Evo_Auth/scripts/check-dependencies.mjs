// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0004 REQ-0035 REQ-0036 REQ-0048 REQ-0071 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0002 ARC-0024 ARC-0025 ARC-0068 IMP-0024 IMP-0079 TST-0021
// Dependency audit (acceptance check 6, TST-0021). Node built-ins only.
//
//   pnpm check:deps    audit this repository, then run every fixture under scripts/fixtures/dependencies and require its
//                      stated outcome
//
// The audit reads the root package.json, every packages/*/package.json, every examples/*/package.json, site/package.json
// (the docs site) and pnpm-lock.yaml.
// It fails, naming the package and the dependency, when:
//   - a library package (@evo-auth/core, @evo-auth/convex, @evo-auth/react, @evo-auth/server, @evo-auth/nextjs,
//     @evo-auth/react-router) lists a runtime dependency; core lists no peer dependency either; and the root lists no
//     runtime dependency;
//   - @evo-auth/convex, @evo-auth/react, @evo-auth/server, @evo-auth/nextjs or @evo-auth/react-router does not list
//     @evo-auth/core under peerDependencies, with a range that accepts the version of core in this repository, lacks a
//     required peer or lists a peer outside the approved ones (react: convex, an optional peer, and react; convex: convex;
//     server: none; nextjs: @evo-auth/react, next and react, all required, ARC-0147; react-router: @evo-auth/react,
//     react-router and react, all required, ARC-0157);
//   - any development dependency of any package is outside the approved list of REQ-0048, or an example lists a runtime
//     dependency outside its approved ones (Vite and the React plugin are approved for the examples only; an example may
//     depend on @evo-auth/server, as the second example runs its sign-in on it, ARC-0068; next and server-only for a
//     Next.js example, ARC-0153; react-router, @react-router/node, @react-router/express, express and isbot for a React
//     Router example, with @react-router/dev and @types/express among its development dependencies, ARC-0157); next is a
//     development dependency of @evo-auth/nextjs alone among the packages, and react-router of @evo-auth/react-router;
//   - the docs site (site/) lists a runtime dependency, or a development dependency outside the approved list and vitepress,
//     which is approved for the docs site only (review 21, ruling Q15);
//   - an example does not pin its framework to an exact version (a range, a tag or a wildcard fails), or the lockfile
//     resolves it to another version: an example that lists next is a Next.js example and pins next; one that lists
//     react-router is a React Router example and pins react-router, @react-router/dev, @react-router/node,
//     @react-router/express, express, isbot and Vite; any other pins TanStack Start, TanStack Router, Vite and the React
//     plugin of Vite;
//   - Nitro is installed: any package.json or the lockfile names a package with nitro in its name;
//   - pnpm-lock.yaml is not in the shape this check reads, or its importers do not list exactly what the package.json files
//     list.
// Each fixture directory holds the same tree in miniature (package.json, packages/*, examples/*, pnpm-lock.yaml) and is
// audited as if it were the repository. Each prints one line; the first failure exits non-zero.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "dependencies");

const CORE = "@evo-auth/core";
const NEXTJS = "@evo-auth/nextjs";
const REACT_ROUTER = "@evo-auth/react-router";
const LIBRARIES = new Set([CORE, "@evo-auth/convex", "@evo-auth/react", "@evo-auth/server", NEXTJS, REACT_ROUTER]);
// REQ-0048: the development dependencies, for every package.
const APPROVED_DEV = new Set([
  "typescript",
  "vitest",
  "convex-test",
  "@edge-runtime/vm",
  "convex",
  "react",
  "react-dom",
  "@types/react",
  "@types/react-dom",
  "jsdom",
  "@playwright/test",
  "oxlint",
  "@types/node",
  // The QR decoder core's second-factor tests read their own codes back with (ARC-0113, the spike IMP-0109).
  "jsqr",
]);
// The development dependencies one package adds to that list: @evo-auth/nextjs builds and tests against Next.js
// (ARC-0147), @evo-auth/react-router against React Router (ARC-0157).
const APPROVED_LIBRARY_DEV = new Map([
  [NEXTJS, new Set(["next"])],
  [REACT_ROUTER, new Set(["react-router"])],
]);
// REQ-0048: "example app only". A TanStack Start example pins these four exactly; a Next.js example, one that lists next,
// pins next exactly (ARC-0147).
const FRAMEWORK = ["@tanstack/react-start", "@tanstack/react-router", "vite", "@vitejs/plugin-react"];
const NEXT_FRAMEWORK = ["next"];
// A React Router example, one that lists react-router, pins these exactly: React Router's own packages, the Express
// server it runs behind for the client address, and Vite (ARC-0157, ARC-0160).
const REACT_ROUTER_FRAMEWORK = ["react-router", "@react-router/dev", "@react-router/node", "@react-router/express", "express", "isbot", "vite"];
// @react-router/dev builds a React Router example, and @types/express type-checks its server (Express ships no types).
const APPROVED_EXAMPLE_DEV = new Set([...APPROVED_DEV, "vite", "@vitejs/plugin-react", "@react-router/dev", "@types/express"]);
// Review 21, ruling Q15: the docs site's generator, for site/ only.
const APPROVED_SITE_DEV = new Set([...APPROVED_DEV, "vitepress"]);
const APPROVED_EXAMPLE_RUNTIME = new Set([
  CORE,
  "@evo-auth/convex",
  "@evo-auth/react",
  "@evo-auth/server",
  NEXTJS,
  REACT_ROUTER,
  "@tanstack/react-start",
  "@tanstack/react-router",
  "next",
  "server-only",
  "react-router",
  "@react-router/node",
  "@react-router/express",
  "express",
  "isbot",
  "convex",
  "react",
  "react-dom",
]);
const APPROVED_PEERS = new Map([
  [CORE, new Set()],
  ["@evo-auth/convex", new Set([CORE, "convex"])],
  ["@evo-auth/react", new Set([CORE, "convex", "react"])],
  ["@evo-auth/server", new Set([CORE])],
  [NEXTJS, new Set([CORE, "@evo-auth/react", "next", "react"])],
  [REACT_ROUTER, new Set([CORE, "@evo-auth/react", "react-router", "react"])],
]);
const REQUIRED_PEERS = new Map([
  [CORE, []],
  ["@evo-auth/convex", [CORE, "convex"]],
  ["@evo-auth/react", [CORE, "react"]],
  ["@evo-auth/server", [CORE]],
  [NEXTJS, [CORE, "@evo-auth/react", "next", "react"]],
  [REACT_ROUTER, [CORE, "@evo-auth/react", "react-router", "react"]],
]);

/**
 * The framework packages an example must pin exactly: next for a Next.js example, React Router's set for a React Router
 * example, TanStack Start's four otherwise.
 */
function frameworkOf(manifest) {
  const all = { ...manifest.devDependencies, ...manifest.dependencies };
  if ("next" in all) return NEXT_FRAMEWORK;
  return "react-router" in all ? REACT_ROUTER_FRAMEWORK : FRAMEWORK;
}
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const RUNTIME_SECTIONS = ["dependencies", "optionalDependencies", "bundledDependencies", "bundleDependencies"];

// Each fixture: directory name, and the text its failure must contain (null: it must pass).
const FIXTURES = [
  ["compliant", null],
  ["example-depends-on-server", null],
  ["nextjs-compliant", null],
  ["nextjs-no-next-peer", "packages/nextjs does not list next under peerDependencies"],
  ["example-next-caret", "examples/nextjs-server: next must be pinned to an exact version, found ^16.4.6"],
  ["react-next-dev-dependency", "packages/react lists the development dependency next, which is not on the approved list"],
  ["react-router-compliant", null],
  ["react-router-no-router-peer", "packages/react-router does not list react-router under peerDependencies"],
  ["example-react-router-caret", "examples/react-router-server: react-router must be pinned to an exact version, found ^8.5.1"],
  ["example-express-missing", "examples/react-router-server does not list express"],
  ["react-react-router-dev-dependency", "packages/react lists the development dependency react-router, which is not on the approved list"],
  ["site-vitepress", null],
  ["site-runtime-dependency", "site lists the runtime dependency vitepress: the docs site has none"],
  ["library-vitepress", "packages/core lists the development dependency vitepress, which is not on the approved list"],
  ["core-runtime-dependency", "packages/core lists the runtime dependency left-pad"],
  ["core-peer-dependency", "packages/core lists the peer dependency react"],
  ["convex-core-as-dependency", "packages/convex lists the runtime dependency @evo-auth/core"],
  ["react-core-as-dependency", "packages/react lists the runtime dependency @evo-auth/core"],
  ["react-no-core-peer", "packages/react does not list @evo-auth/core under peerDependencies"],
  ["server-no-core-peer", "packages/server does not list @evo-auth/core under peerDependencies"],
  ["convex-core-peer-range-too-old", "packages/convex: the peer range ^0.2.0 of @evo-auth/core does not accept core 0.1.0"],
  ["react-convex-peer-not-optional", "packages/react: the peer dependency convex must be optional"],
  ["react-unapproved-peer", "packages/react lists the peer dependency left-pad, which is not approved"],
  ["root-extra-dev-dependency", "package.json lists the development dependency eslint, which is not on the approved list"],
  ["library-extra-dev-dependency", "packages/convex lists the development dependency prettier, which is not on the approved list"],
  ["root-runtime-dependency", "package.json lists the runtime dependency left-pad"],
  ["root-vite", "package.json lists the development dependency vite, which is not on the approved list"],
  ["example-extra-runtime-dependency", "examples/tanstack-convex lists the runtime dependency left-pad, which is not approved"],
  ["example-extra-dev-dependency", "examples/tanstack-convex lists the development dependency eslint, which is not on the approved list"],
  ["example-start-caret", "examples/tanstack-convex: @tanstack/react-start must be pinned to an exact version, found ^1.169.5"],
  ["example-router-tilde", "examples/tanstack-convex: @tanstack/react-router must be pinned to an exact version, found ~1.170.46"],
  ["example-vite-x-range", "examples/tanstack-convex: vite must be pinned to an exact version, found 8.x"],
  ["example-plugin-wildcard", "examples/tanstack-convex: @vitejs/plugin-react must be pinned to an exact version, found *"],
  ["example-start-missing", "examples/tanstack-convex does not list @tanstack/react-start"],
  ["example-lockfile-other-version", "pnpm-lock.yaml resolves @tanstack/react-start for examples/tanstack-convex to 1.169.6, not the pinned 1.169.5"],
  ["example-nitro", "Nitro must not be installed: examples/tanstack-convex lists nitropack"],
  ["lockfile-nitro", "Nitro must not be installed: pnpm-lock.yaml names the package nitropack"],
  ["lockfile-extra-importer-dependency", "pnpm-lock.yaml importer packages/core lists the dependency left-pad, which its package.json does not"],
  ["lockfile-missing-dependency", "pnpm-lock.yaml importer . does not list the dependency typescript that its package.json lists"],
  ["lockfile-specifier-differs", "pnpm-lock.yaml importer . records the specifier 5.0.0 for vitest, but its package.json says 5.1.0"],
  ["lockfile-wrong-version", "pnpm-lock.yaml is not a lockfile this check reads: lockfileVersion must be '9.0'"],
  ["lockfile-missing", "pnpm-lock.yaml could not be read"],
  ["package-json-malformed", "package.json is not valid JSON"],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function readText(path, label) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return fail(`${label} could not be read`);
  }
}

function readPackage(path, label) {
  let value;
  try {
    value = JSON.parse(readText(path, label));
  } catch (error) {
    if (error instanceof CheckError) throw error;
    return fail(`${label} is not valid JSON`);
  }
  if (!isRecord(value)) fail(`${label} is not a package.json object`);
  return value;
}

// ---- the lockfile ----

const unquote = (text) => (text.length >= 2 && text.startsWith("'") && text.endsWith("'") ? text.slice(1, -1) : text);

// The package name in a lockfile key such as @scope/name@1.2.3(peer@4), or name@1.2.3.
function packageNameOfKey(key) {
  const at = key.indexOf("@", 1);
  return at === -1 ? key : key.slice(0, at);
}

// Returns { importers: Map<path, { [section]: Map<name, { specifier, version }> }>, names: Set<string> }. Throws a refusal.
function readLockfile(text) {
  const refuse = (problem) => fail(`pnpm-lock.yaml is not a lockfile this check reads: ${problem}`);
  const lines = text.split(/\r?\n/);
  if (!lines.some((line) => line === "lockfileVersion: '9.0'")) refuse("lockfileVersion must be '9.0'");
  const start = lines.indexOf("importers:");
  if (start === -1) refuse("it has no importers section");
  const importers = new Map();
  let importer = null;
  let section = null;
  let entry = null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index];
    if (line.trim() === "") continue;
    if (/^\S/.test(line)) {
      end = index;
      break;
    }
    const indent = /^ */.exec(line)[0].length;
    const body = line.slice(indent);
    const where = `line ${index + 1}`;
    if (indent === 2) {
      const key = /^(\S.*?):(?: \{\})?$/.exec(body);
      if (key === null) refuse(`${where} is not an importer`);
      importer = {};
      importers.set(unquote(key[1]), importer);
      section = null;
    } else if (indent === 4 && importer !== null) {
      const key = /^(dependencies|devDependencies|optionalDependencies):$/.exec(body);
      if (key === null) refuse(`${where} is not a dependency section`);
      section = key[1];
      importer[section] = new Map();
    } else if (indent === 6 && section !== null) {
      const key = /^(\S.*):$/.exec(body);
      if (key === null) refuse(`${where} is not a dependency`);
      entry = {};
      importer[section].set(unquote(key[1]), entry);
    } else if (indent === 8 && entry !== null) {
      const field = /^(specifier|version): (.+)$/.exec(body);
      if (field === null) refuse(`${where} is not a specifier or a version`);
      entry[field[1]] = unquote(field[2]);
    } else {
      refuse(`${where} is not where this check expects it`);
    }
  }
  // Every package name the lockfile lists, in its packages and snapshots sections.
  const names = new Set();
  let listing = false;
  for (let index = end; index < lines.length; index++) {
    const line = lines[index];
    if (/^\S/.test(line)) listing = line === "packages:" || line === "snapshots:";
    else if (listing) {
      const key = /^ {2}(\S.*):$/.exec(line);
      if (key !== null) names.add(packageNameOfKey(unquote(key[1])));
    }
  }
  return { importers, names };
}

// ---- the audit ----

// The package.json files of a tree: the root, packages/*, examples/*, site. Each is { path, label, kind, manifest }.
function readTree(treeRoot) {
  const found = [{ path: ".", label: "package.json", kind: "root", manifest: readPackage(join(treeRoot, "package.json"), "package.json") }];
  for (const [folder, kind] of [["packages", "library"], ["examples", "example"]]) {
    const base = join(treeRoot, folder);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base).sort()) {
      const file = join(base, name, "package.json");
      if (!existsSync(file)) continue;
      const path = `${folder}/${name}`;
      found.push({ path, label: `${path}/package.json`, kind, manifest: readPackage(file, `${path}/package.json`) });
    }
  }
  if (existsSync(join(treeRoot, "site", "package.json"))) {
    found.push({ path: "site", label: "site/package.json", kind: "site", manifest: readPackage(join(treeRoot, "site", "package.json"), "site/package.json") });
  }
  return found;
}

const sectionNames = (section) => (isRecord(section) ? Object.keys(section) : Array.isArray(section) ? section.filter((name) => typeof name === "string") : []);

// Whether the version satisfies the range, for the ranges a peer dependency on core can sensibly use.
function satisfies(version, range) {
  const wanted = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (wanted === null) return false;
  const [, major, minor] = wanted;
  let match = /^(\d+)\.x$/.exec(range);
  if (match !== null) return match[1] === major;
  match = /^(\d+)\.(\d+)\.x$/.exec(range);
  if (match !== null) return match[1] === major && match[2] === minor;
  match = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range);
  if (match !== null) {
    const [, rMajor, rMinor, rPatch] = match;
    if (rMajor === "0") return major === "0" && minor === rMinor && Number(wanted[3]) >= Number(rPatch);
    return rMajor === major && (Number(minor) > Number(rMinor) || (minor === rMinor && Number(wanted[3]) >= Number(rPatch)));
  }
  return range === version;
}

function auditPackages(packages) {
  const problems = [];
  const coreVersion = packages.find((entry) => entry.manifest.name === CORE)?.manifest.version;
  for (const { path, label, kind, manifest } of packages) {
    const where = kind === "root" ? "package.json" : path;
    const dev = sectionNames(manifest.devDependencies);
    const runtime = RUNTIME_SECTIONS.flatMap((section) => sectionNames(manifest[section]));
    const peers = sectionNames(manifest.peerDependencies);

    if (kind === "library") {
      if (!LIBRARIES.has(manifest.name)) problems.push(`${label}: ${String(manifest.name)} is not one of the six packages`);
      for (const name of runtime) problems.push(`${where} lists the runtime dependency ${name}${manifest.name === CORE ? ": core has none" : name === CORE ? ": core is a peer dependency of an adapter" : ": a library package has none"}`);
      const approved = APPROVED_PEERS.get(manifest.name) ?? new Set();
      for (const name of peers) {
        if (manifest.name === CORE) problems.push(`${where} lists the peer dependency ${name}: core has none`);
        else if (!approved.has(name)) problems.push(`${where} lists the peer dependency ${name}, which is not approved`);
      }
      for (const name of REQUIRED_PEERS.get(manifest.name) ?? []) {
        if (!peers.includes(name)) problems.push(`${where} does not list ${name} under peerDependencies`);
      }
      const range = manifest.peerDependencies?.[CORE];
      if (manifest.name !== CORE && typeof range === "string" && typeof coreVersion === "string" && !satisfies(coreVersion, range)) {
        problems.push(`${where}: the peer range ${range} of ${CORE} does not accept core ${coreVersion}`);
      }
      if (manifest.name === "@evo-auth/react" && peers.includes("convex") && manifest.peerDependenciesMeta?.convex?.optional !== true) {
        problems.push(`${where}: the peer dependency convex must be optional`);
      }
    }

    if (kind === "root") {
      for (const name of runtime) problems.push(`${where} lists the runtime dependency ${name}`);
    }

    if (kind === "site") {
      for (const name of runtime) problems.push(`${where} lists the runtime dependency ${name}: the docs site has none`);
    }

    // Nitro gets its own message below, not also the general one.
    if (kind === "example") {
      for (const name of runtime) {
        if (!APPROVED_EXAMPLE_RUNTIME.has(name) && !/nitro/i.test(name)) problems.push(`${where} lists the runtime dependency ${name}, which is not approved`);
      }
    }

    const approvedDev = kind === "example" ? APPROVED_EXAMPLE_DEV : kind === "site" ? APPROVED_SITE_DEV : APPROVED_DEV;
    const ownDev = kind === "library" ? (APPROVED_LIBRARY_DEV.get(manifest.name) ?? new Set()) : new Set();
    for (const name of dev) {
      if (/nitro/i.test(name)) continue;
      if (!approvedDev.has(name) && !ownDev.has(name) && !(LIBRARIES.has(name) && String(manifest.devDependencies[name]).startsWith("workspace:"))) {
        problems.push(`${where} lists the development dependency ${name}, which is not on the approved list`);
      }
    }

    // Nitro is not on the list, and the example needs no production build for it.
    for (const name of [...runtime, ...dev, ...peers]) {
      if (/nitro/i.test(name)) problems.push(`Nitro must not be installed: ${where} lists ${name}`);
    }

    if (kind === "example") {
      const all = { ...manifest.devDependencies, ...manifest.dependencies };
      for (const name of frameworkOf(manifest)) {
        const specifier = all[name];
        if (specifier === undefined) problems.push(`${where} does not list ${name}`);
        else if (typeof specifier !== "string" || !EXACT.test(specifier)) problems.push(`${where}: ${name} must be pinned to an exact version, found ${String(specifier)}`);
      }
    }
  }
  return problems;
}

function auditLockfile(packages, lockfile) {
  const problems = [];
  for (const name of [...lockfile.names].sort()) {
    if (/nitro/i.test(name)) problems.push(`Nitro must not be installed: pnpm-lock.yaml names the package ${name}`);
  }
  for (const { path, kind, manifest } of packages) {
    const importer = lockfile.importers.get(path);
    if (importer === undefined) {
      problems.push(`pnpm-lock.yaml has no importer ${path}`);
      continue;
    }
    for (const section of ["dependencies", "devDependencies"]) {
      const listed = isRecord(manifest[section]) ? manifest[section] : {};
      const locked = importer[section] ?? new Map();
      for (const [name, specifier] of Object.entries(listed)) {
        const entry = locked.get(name);
        if (entry === undefined) problems.push(`pnpm-lock.yaml importer ${path} does not list the dependency ${name} that its package.json lists`);
        else if (entry.specifier !== specifier) problems.push(`pnpm-lock.yaml importer ${path} records the specifier ${String(entry.specifier)} for ${name}, but its package.json says ${specifier}`);
      }
      for (const name of locked.keys()) {
        if (!(name in listed)) problems.push(`pnpm-lock.yaml importer ${path} lists the dependency ${name}, which its package.json does not`);
      }
    }
    if (importer.optionalDependencies !== undefined && importer.optionalDependencies.size > 0) {
      problems.push(`pnpm-lock.yaml importer ${path} lists optional dependencies: ${[...importer.optionalDependencies.keys()].join(", ")}`);
    }
    if (kind === "example") {
      const all = { ...manifest.devDependencies, ...manifest.dependencies };
      for (const name of frameworkOf(manifest)) {
        const pinned = all[name];
        const entry = importer.dependencies?.get(name) ?? importer.devDependencies?.get(name);
        if (typeof pinned !== "string" || !EXACT.test(pinned) || entry === undefined) continue;
        const version = entry.version ?? "";
        if (version !== pinned && !version.startsWith(`${pinned}(`)) {
          problems.push(`pnpm-lock.yaml resolves ${name} for ${path} to ${version.replace(/\(.*$/, "")}, not the pinned ${pinned}`);
        }
      }
    }
  }
  return problems;
}

// Audits a tree rooted at treeRoot; returns the problems, one line each. Throws CheckError when a file cannot be read.
function audit(treeRoot) {
  const packages = readTree(treeRoot);
  const lockfile = readLockfile(readText(join(treeRoot, "pnpm-lock.yaml"), "pnpm-lock.yaml"));
  return [...auditPackages(packages), ...auditLockfile(packages, lockfile)];
}

function summary(treeRoot) {
  const packages = readTree(treeRoot);
  return packages.map(({ kind, manifest }) => {
    const runtime = RUNTIME_SECTIONS.flatMap((section) => sectionNames(manifest[section]));
    const peers = sectionNames(manifest.peerDependencies);
    const name = kind === "root" ? "workspace root" : String(manifest.name);
    return `${name}: ${runtime.length} runtime ${runtime.length === 1 ? "dependency" : "dependencies"}${kind === "library" ? `, peers ${peers.length === 0 ? "none" : peers.join(", ")}` : ""}`;
  });
}

function report(label, problems) {
  for (const problem of problems) console.log(`  FAIL ${label}: ${problem}`);
  return problems.length === 0;
}

function checkRepository() {
  const problems = audit(root);
  if (!report("this repository", problems)) return false;
  for (const line of summary(root)) console.log(`  ok   ${line}`);
  console.log("  ok   every development dependency is on the approved list; each example's framework packages are pinned to exact versions; Nitro is not installed");
  return true;
}

function checkFixtures() {
  let ok = true;
  const known = new Set(FIXTURES.map(([name]) => name));
  for (const entry of readdirSync(fixtureRoot)) {
    if (!known.has(entry)) ok = report(`fixture ${entry}`, ["it is not listed in this script"]) && ok;
  }
  for (const [name] of FIXTURES) {
    if (!existsSync(join(fixtureRoot, name))) ok = report(`fixture ${name}`, ["its directory is missing"]) && ok;
  }
  if (!ok) return false;
  for (const [name, expected] of FIXTURES) {
    let problems;
    try {
      problems = audit(join(fixtureRoot, name));
    } catch (error) {
      if (!(error instanceof CheckError)) throw error;
      problems = [error.message];
    }
    if (expected === null) {
      if (problems.length > 0) return report(`fixture ${name} should pass but`, problems);
      console.log(`  ok   fixture ${name} passes`);
    } else {
      // The stated fault must be named, and no other fault may be: a fixture that also fails for another reason is not proving its own.
      if (!problems.some((problem) => problem.includes(expected)) || problems.some((problem) => !problem.includes(expected))) {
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
    console.log("Dependencies of this repository:");
    if (!checkRepository()) return 1;
    console.log("Fixtures (each must behave as stated):");
    if (!checkFixtures()) return 1;
    console.log("check-dependencies: the repository and every fixture behaved as required");
    return 0;
  } catch (error) {
    console.error(error instanceof CheckError ? `check-dependencies: ${error.message}` : (error?.stack ?? String(error)));
    return 1;
  }
}

process.exitCode = main();
