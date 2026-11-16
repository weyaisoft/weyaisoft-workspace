// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0036 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0070 REQ-0071 ARC-0002 ARC-0024 ARC-0025 ARC-0029 IMP-0024 TST-0063
// Phase 1 export surface (TST-0063) and check:api (review 21 A1 and Q10, TST-0251). Node built-ins only.
//
//   node tests/acceptance/exports/check-exports.mjs    check the built packages, then run every fixture under
//                                                       scripts/fixtures/exports and require its stated outcome; then
//                                                       check:api and its fixtures under scripts/fixtures/api
//   node tests/acceptance/exports/check-exports.mjs --write-snapshot
//                                                       write scripts/fixtures/api/released.json from the built packages
//
// check:api (surface.mjs says what it reads and what counts) compares the built packages' exports, each with its kind and
// its declaration text, and the wire surface, with the release snapshot scripts/fixtures/api/released.json. Every change
// it finds must be named in CHANGELOG.md's entry for the packages' version, or [Unreleased]: a break under
// "### Breaking changes" with upgrade steps, a changed declaration either so or under "### Changed" marked "not
// breaking". The snapshot is rewritten only for a release (the release script's step 7 writes the new one).
//
// The check reads each package's exports map and the built type declarations (dist/*.d.ts) of every entry point, lists the
// names each entry exports, and compares them with the phase 1 list in phase-1-exports.json. It fails, naming the package,
// the entry point and the name, when:
//   - the exports map has an entry point the list does not have, or lacks one it has;
//   - an entry point exports a name the list does not have (an extra export), or lacks one it has;
//   - an exported name is named for a feature phase 1 leaves out (REQ-0038 to REQ-0040 and REQ-0070): a dashboard, webhook,
//     role, permission, invitation, MFA, SMS, SAML, SCIM, wallet, billing, impersonation, satellite domain or JWT
//     template, even when it is on the list; the exceptions are the receiver names of signed webhooks, verifyWebhook,
//     WebhookError and the event types WebhookEvent, WebhookOrganization and WebhookMembership, on @evo-auth/core's main
//     entry only (ARC-0064, ARC-0089), and the organisation names listed in LEFT_OUT_EXCEPTIONS that a role, permission
//     or invitation pattern would refuse: AuthApiInvitation and hasPermission on the main entry, the invitation and
//     member-role types the adapters need on ./storage (ARC-0084, ARC-0087), hasPermission on @evo-auth/convex's main
//     entry (ARC-0088), and AcceptInvitation and its props on @evo-auth/react's (ARC-0090) and on @evo-auth/nextjs's ./client,
//     which re-exports them (ARC-0151). Passkeys and organisations
//     are built, so their other names are held by the list alone;
//   - the declarations an entry point reaches use RegExp as the type of a member or a parameter, which phase 1 takes nowhere
//     in its options (RegExp redirect origins are left out, REQ-0070).
// The list for @evo-auth/core's main entry is checked against ARC-0002's list of names by a review; this check holds the
// package to the list. Each fixture directory holds the same layout in miniature (phase-1.json, packages/<name>/package.json
// and packages/<name>/dist/*.d.ts) and is checked as if it were the repository.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareSurface, entryFor, readApi, readSnapshot, readSurface, surfaceChangelogFaults } from "./surface.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const fixtureRoot = join(root, "scripts", "fixtures", "exports");
const LIST_FILE = join(here, "phase-1-exports.json");
const API_FIXTURE_ROOT = join(root, "scripts", "fixtures", "api");
const API_SNAPSHOT = join(API_FIXTURE_ROOT, "released.json");

// Names that stand for a feature phase 1 does not build. A word, in any case, as a whole word of a camel-case name.
const LEFT_OUT = [
  ["dashboard", /dashboard/i],
  ["webhook", /webhook/i],
  ["role or permission", /(^|[a-z])(Roles?|Permissions?)($|[A-Z])/],
  ["invitation", /invit(e|ation)/i],
  ["multi-factor", /(^|[a-z])(Mfa|Totp)($|[A-Z])|multi-?factor/i],
  ["SMS", /(^|[a-z])Sms($|[A-Z])/],
  ["SAML or SCIM", /(^|[a-z])(Saml|Scim)($|[A-Z])/],
  ["wallet", /wallet|web3/i],
  ["billing", /billing|subscription/i],
  ["impersonation", /impersonat/i],
  ["satellite domain", /satellite/i],
  ["JWT template", /jwt-?template/i],
];

// The names a left-out pattern does not refuse, by package and entry point: exactly these, and nowhere else. On
// @evo-auth/core's ./storage, the invitation record and answer types and the member-role answer the adapters need,
// which the Convex component's declarations name (ARC-0087), with the onInvitationCreated event (ARC-0084), and
// AcceptTotpStepOutcome, since two-step sign-in is built (review 16, ARC-0115); on its main
// entry, the server API's invitation row (ARC-0084) and hasPermission (ARC-0088); on @evo-auth/convex's main entry,
// hasPermission, re-exported from core so there is one implementation (ARC-0088); on @evo-auth/react's, the
// invitation page's component and its props (ARC-0090).
const LEFT_OUT_EXCEPTIONS = {
  "@evo-auth/core": {
    ".": new Set([
      "verifyWebhook",
      "WebhookError",
      "WebhookEvent",
      "WebhookMembership",
      "WebhookOrganization",
      "AuthApiInvitation",
      "hasPermission",
    ]),
    "./storage": new Set([
      "InvitationDoc",
      "InvitationFields",
      "InvitationIssuer",
      "SetMemberRoleOutcome",
      "AcceptInvitationOutcome",
      "CreateInvitationOutcome",
      "InvitationCreatedEvent",
      "InvitationEntry",
      "ListInvitationsOutcome",
      "PreviewInvitationOutcome",
      "RevokeInvitationOutcome",
      // Two-step sign-in is built (review 16, IMP-0111): the outcome of the operation that accepts an authenticator code's step.
      "AcceptTotpStepOutcome",
    ]),
  },
  "@evo-auth/convex": {
    ".": new Set(["hasPermission"]),
  },
  "@evo-auth/react": {
    ".": new Set([
      "AcceptInvitation",
      "AcceptInvitationProps",
    ]),
  },
  // The client entry of @evo-auth/nextjs re-exports @evo-auth/react's components, AcceptInvitation among them (ARC-0151).
  "@evo-auth/nextjs": {
    "./client": new Set([
      "AcceptInvitation",
      "AcceptInvitationProps",
    ]),
  },
};

function isLeftOutException(name, subpath, exported) {
  return LEFT_OUT_EXCEPTIONS[name]?.[subpath]?.has(exported) === true;
}

// Each fixture: directory name, and the texts its failure must hold (null: it must pass). A fixture that fails for any
// other reason than the ones stated does not prove them.
const FIXTURES = [
  ["compliant", null],
  ["extra-export", ["@evo-auth/core entry . exports createInvoice, which the phase 1 list does not have"]],
  ["missing-export", ["@evo-auth/core entry . does not export createGetAuth, which the phase 1 list has"]],
  ["left-out-features", [
    "@evo-auth/core entry . exports createDashboard, which is named for a feature phase 1 leaves out (dashboard)",
    "@evo-auth/core entry . exports webhookSigner, which is named for a feature phase 1 leaves out (webhook)",
    "@evo-auth/core entry . exports Organisation, which the phase 1 list does not have",
    "@evo-auth/core entry . exports passkeyLogin, which the phase 1 list does not have",
    "@evo-auth/core entry . reaches RegExp in types/index.d.ts",
  ]],
  ["left-out-feature-on-the-list", ["@evo-auth/core entry . exports createDashboard, which is named for a feature phase 1 leaves out (dashboard)"]],
  ["extra-entry-point", ["@evo-auth/core has the entry point ./webhooks, which the phase 1 list does not have"]],
  ["missing-entry-point", ["@evo-auth/core does not have the entry point ./testing, which the phase 1 list has"]],
  ["regexp-through-a-reexport", ["@evo-auth/core entry . reaches RegExp in types/options.d.ts"]],
  ["export-star-and-rename", null],
  ["declarations-missing", ["@evo-auth/core entry . has no declaration file at ./types/index.d.ts"]],
  ["package-json-malformed", ["packages/core/package.json is not valid JSON"]],
  ["list-malformed", ["phase-1.json is not a valid list"]],
  ["webhook-names", [
    "@evo-auth/core entry . exports VerifyWebhookOptions, which is named for a feature phase 1 leaves out (webhook)",
    "@evo-auth/core entry . exports webhookEndpoint, which is named for a feature phase 1 leaves out (webhook)",
    "@evo-auth/core entry ./testing exports verifyWebhook, which is named for a feature phase 1 leaves out (webhook)",
  ]],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function readJson(path, label, what) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return fail(`${label} could not be read`);
  }
  try {
    return JSON.parse(text);
  } catch {
    return fail(`${label} is not valid JSON${what === undefined ? "" : `: ${what}`}`);
  }
}

// The phase 1 list: { format: 1, packages: { "<package name>": { "<entry point>": [names] } } }.
function readList(path, label) {
  const value = readJson(path, label);
  const refuse = (problem) => fail(`${label} is not a valid list: ${problem}`);
  if (!isRecord(value) || Object.keys(value).sort().join() !== "format,packages") refuse("it must hold exactly format and packages");
  if (value.format !== 1) refuse("format must be 1");
  if (!isRecord(value.packages)) refuse("packages must be an object");
  for (const [name, entries] of Object.entries(value.packages)) {
    if (!isRecord(entries)) refuse(`${name} must map entry points to name lists`);
    for (const [entry, names] of Object.entries(entries)) {
      if (!Array.isArray(names) || names.some((each) => typeof each !== "string" || each === "")) refuse(`${name} entry ${entry} must be a list of names`);
      if (new Set(names).size !== names.length) refuse(`${name} entry ${entry} lists a name twice`);
    }
  }
  return value.packages;
}

// ---- reading declarations ----

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

// A declaration file named by a module specifier from another one, or null when it is not a relative file.
function resolveDeclaration(from, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = resolve(dirname(from), specifier);
  const candidates = [base.replace(/\.js$/, ".d.ts"), `${base}.d.ts`, join(base, "index.d.ts")];
  return candidates.find((path) => existsSync(path)) ?? null;
}

// The names one declaration file exports, and the files it reaches (by re-export or import) for the RegExp scan.
function readDeclaration(file, state) {
  if (state.seen.has(file)) return;
  state.seen.add(file);
  let text;
  try {
    text = stripComments(readFileSync(file, "utf8"));
  } catch {
    return;
  }
  // RegExp as the type of a member of an object type or of a parameter: the shape an option takes. A module-level constant
  // of type RegExp (a pattern the package checks its own input with) is not an option.
  if (/^[ \t]+[^\n]*\bRegExp\b/m.test(text) || /\bfunction\b[^;{]*\bRegExp\b/.test(text)) state.regexp.add(file);
  const follow = (specifier) => {
    const target = resolveDeclaration(file, specifier);
    if (target !== null) readDeclaration(target, state);
    return target;
  };
  for (const match of text.matchAll(/\bimport\s+(?:type\s+)?[^;]*?\bfrom\s*["']([^"']+)["']/g)) follow(match[1]);
  for (const match of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) follow(match[1]);
  const names = state.names.get(file) ?? new Set();
  state.names.set(file, names);
  for (const match of text.matchAll(/\bexport\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum|namespace)\s*\*?\s*([A-Za-z_$][\w$]*)/g)) {
    names.add(match[1]);
  }
  for (const match of text.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}\s*(?:from\s*["']([^"']+)["'])?/g)) {
    for (const item of match[1].split(",")) {
      const cleaned = item.trim().replace(/^type\s+/, "");
      if (cleaned === "") continue;
      const exported = cleaned.split(/\s+as\s+/).pop().trim();
      names.add(exported);
    }
    if (match[2] !== undefined) follow(match[2]);
  }
  for (const match of text.matchAll(/\bexport\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']/g)) {
    names.add(match[1]);
    follow(match[2]);
  }
  for (const match of text.matchAll(/\bexport\s*\*\s*from\s*["']([^"']+)["']/g)) {
    const target = follow(match[1]);
    if (target !== null) {
      const inner = state.names.get(target) ?? new Set();
      for (const name of inner) names.add(name);
    }
  }
  if (/\bexport\s+default\b/.test(text)) names.add("default");
}

// What an entry point exports: its names and the declaration files with RegExp it reaches.
function readEntry(file) {
  const state = { seen: new Set(), names: new Map(), regexp: new Set() };
  readDeclaration(file, state);
  return { names: state.names.get(file) ?? new Set(), regexp: [...state.regexp] };
}

// ---- the check ----

// The entry points of a package.json's exports map, each with the declaration file it names.
function entryPoints(manifest, label) {
  const map = manifest.exports;
  if (!isRecord(map)) return fail(`${label} has no exports map`);
  const entries = new Map();
  for (const [subpath, target] of Object.entries(map)) {
    const types = typeof target === "string" ? target.replace(/\.js$/, ".d.ts") : isRecord(target) && typeof target.types === "string" ? target.types : null;
    entries.set(subpath, types);
  }
  return entries;
}

function checkTree(treeRoot, listPath, listLabel) {
  const list = readList(listPath, listLabel);
  const problems = [];
  const packagesDir = join(treeRoot, "packages");
  const folders = existsSync(packagesDir) ? readdirSync(packagesDir).sort() : [];
  const seenPackages = new Set();
  for (const folder of folders) {
    const label = `packages/${folder}/package.json`;
    const manifestPath = join(packagesDir, folder, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = readJson(manifestPath, label);
    if (!isRecord(manifest) || typeof manifest.name !== "string") fail(`${label} has no name`);
    const name = manifest.name;
    seenPackages.add(name);
    const allowed = list[name];
    if (allowed === undefined) {
      problems.push(`${name} is not a package the phase 1 list has`);
      continue;
    }
    const entries = entryPoints(manifest, label);
    for (const subpath of entries.keys()) {
      if (!(subpath in allowed)) problems.push(`${name} has the entry point ${subpath}, which the phase 1 list does not have`);
    }
    for (const subpath of Object.keys(allowed)) {
      if (!entries.has(subpath)) problems.push(`${name} does not have the entry point ${subpath}, which the phase 1 list has`);
    }
    for (const [subpath, types] of entries) {
      if (!(subpath in allowed)) continue;
      const listed = new Set(allowed[subpath]);
      // A stylesheet or another non-code entry has no declarations and nothing to list.
      if (types === null || !/\.d\.ts$/.test(types)) {
        if (listed.size > 0) problems.push(`${name} entry ${subpath} has no declaration file, but the phase 1 list names ${[...listed].join(", ")}`);
        continue;
      }
      const file = resolve(join(packagesDir, folder), types);
      if (!existsSync(file)) {
        problems.push(`${name} entry ${subpath} has no declaration file at ${types}: run pnpm build first`);
        continue;
      }
      const { names, regexp } = readEntry(file);
      for (const exported of [...names].sort()) {
        const leftOut = isLeftOutException(name, subpath, exported) ? undefined : LEFT_OUT.find(([, pattern]) => pattern.test(exported));
        if (leftOut !== undefined) problems.push(`${name} entry ${subpath} exports ${exported}, which is named for a feature phase 1 leaves out (${leftOut[0]})`);
        else if (!listed.has(exported)) problems.push(`${name} entry ${subpath} exports ${exported}, which the phase 1 list does not have`);
      }
      for (const wanted of [...listed].sort()) {
        if (!names.has(wanted)) problems.push(`${name} entry ${subpath} does not export ${wanted}, which the phase 1 list has`);
      }
      for (const path of regexp.sort()) {
        problems.push(`${name} entry ${subpath} reaches RegExp in ${path.slice(join(packagesDir, folder).length + 1).replaceAll("\\", "/")}, and phase 1 takes no RegExp option`);
      }
    }
  }
  for (const name of Object.keys(list)) {
    if (!seenPackages.has(name)) problems.push(`${name} is on the phase 1 list but has no package folder`);
  }
  return problems;
}

function report(label, problems) {
  for (const problem of problems) console.log(`  FAIL ${label}: ${problem}`);
  return problems.length === 0;
}

function checkRepository() {
  const problems = checkTree(root, LIST_FILE, "phase-1-exports.json");
  if (!report("this repository", problems)) return false;
  const list = readList(LIST_FILE, "phase-1-exports.json");
  for (const [name, entries] of Object.entries(list)) {
    console.log(`  ok   ${name}: ${Object.entries(entries).map(([entry, names]) => `${entry} (${names.length} names)`).join(", ")}`);
  }
  console.log("  ok   no exported name stands for a left-out feature, and no declaration reaches RegExp");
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
    const directory = join(fixtureRoot, name);
    let problems;
    try {
      problems = checkTree(directory, join(directory, "phase-1.json"), "phase-1.json");
    } catch (error) {
      if (!(error instanceof CheckError)) throw error;
      problems = [error.message];
    }
    if (expected === null) {
      if (problems.length > 0) return report(`fixture ${name} should pass but`, problems);
      console.log(`  ok   fixture ${name} passes`);
      continue;
    }
    const missing = expected.filter((text) => !problems.some((problem) => problem.includes(text)));
    const unexplained = problems.filter((problem) => !expected.some((text) => problem.includes(text)));
    if (missing.length > 0 || unexplained.length > 0) {
      report(`fixture ${name} did not fail exactly as stated`, [...missing.map((text) => `missing: ${text}`), ...unexplained.map((problem) => `unexpected: ${problem}`)]);
      return false;
    }
    console.log(`  ok   fixture ${name} fails, naming ${expected.length === 1 ? "its fault" : `each of its ${expected.length} faults`}: ${problems[0]}`);
  }
  return true;
}

// ---- check:api: kinds, declaration text and the wire surface against the release snapshot ----

// The shared version of the packages, as the CHANGELOG entry is looked up by (the release script's own rule).
function sharedVersion() {
  return readJson(join(root, "packages", "core", "package.json"), "packages/core/package.json").version;
}

// The faults of the CHANGELOG rule for `problems` against the CHANGELOG text: an entry is needed only when there is one.
function changelogFaults(text, version, problems) {
  if (problems.length === 0) return [];
  const entry = entryFor(text, version);
  if (entry.fault) return [entry.fault];
  return surfaceChangelogFaults(entry.lines, `CHANGELOG.md entry [${entry.heading}]`, problems).faults;
}

async function checkApi(current) {
  const released = readSnapshot(API_SNAPSHOT, "scripts/fixtures/api/released.json");
  const problems = compareSurface(released, current);
  for (const problem of problems) console.log(`  found ${problem.line}`);
  const faults = changelogFaults(readFileSync(join(root, "CHANGELOG.md"), "utf8"), sharedVersion(), problems);
  if (!report("check:api", faults)) return false;
  const exports = Object.values(current.api).flatMap((entries) => Object.values(entries)).reduce((sum, names) => sum + Object.keys(names).length, 0);
  console.log(`  ok   ${exports} exports (kind and declaration text) and the wire surface against scripts/fixtures/api/released.json: ${problems.length === 0 ? "no change" : `${problems.length} changes, each named in CHANGELOG.md`}`);
  return true;
}

// Each fixture under scripts/fixtures/api: directory name, the problem lines the comparison must find (exactly these), and
// the texts the CHANGELOG rule's faults must hold (exactly one fault per text; [] when the entry names every problem). A
// fixture holds released/ and current/ (each the layout of the repository in miniature: packages/<name>/package.json and
// dist/*.d.ts) and CHANGELOG.md, whose entry is looked up as version 0.1.0.
const API_FIXTURES = [
  ["unchanged", [], []],
  ["comments-and-spacing", [], []],
  ["added-and-moved", [], []],
  ["export-removed", ["export-removed: @evo-auth/core entry . no longer exports LIMIT"], ['"export-removed: @evo-auth/core entry . no longer exports LIMIT" is not listed under "### Breaking changes"']],
  ["export-rekinded", ["export-rekinded: @evo-auth/core entry . exports Mode as value, not type"], ['"export-rekinded: @evo-auth/core entry . exports Mode as value, not type" is not listed']],
  ["entry-removed", ["entry-removed: @evo-auth/core entry ./extra is gone"], ['"entry-removed: @evo-auth/core entry ./extra is gone" is not listed']],
  ["declaration-changed-unlisted", ["declaration-changed: @evo-auth/core entry .: the declaration of ThingOptions changed"], ['"declaration-changed: @evo-auth/core entry .: the declaration of ThingOptions changed" is not listed under "### Breaking changes" with upgrade steps, or under "### Changed" marked "not breaking"']],
  ["declaration-changed-breaking", ["declaration-changed: @evo-auth/core entry .: the declaration of ThingOptions changed"], []],
  ["declaration-changed-not-breaking", ["declaration-changed: @evo-auth/core entry .: the declaration of ThingOptions changed"], []],
  ["declaration-changed-changed-unmarked", ["declaration-changed: @evo-auth/core entry .: the declaration of ThingOptions changed"], ['the declaration of ThingOptions changed" is not listed']],
  ["hidden-helper-changed", ["declaration-changed: @evo-auth/core entry .: the declaration of ThingOptions changed"], ['the declaration of ThingOptions changed" is not listed']],
  ["generic-default-member-changed", ["declaration-changed: @evo-auth/core entry .: the declaration of ThingOptions changed"], ['the declaration of ThingOptions changed" is not listed']],
  ["hidden-local-changed",["declaration-changed: @evo-auth/core entry .: the declaration of createThing changed"], ['the declaration of createThing changed" is not listed']],
  ["breaking-without-steps", ["export-removed: @evo-auth/core entry . no longer exports LIMIT"], ['breaking change "export-removed: @evo-auth/core entry . no longer exports LIMIT" is listed without upgrade steps']],
];

// The wire fixtures: the real wire surface of the built packages against a copy of it with one change of every kind the
// release must refuse cut in (the copy stands for the previous release). Each fixture under scripts/fixtures/api is a
// CHANGELOG.md for those changes, and the texts its faults must hold.
const WIRE_FIXTURES = [
  ["wire-listed", []],
  ["wire-unlisted", ['"webhook-event-removed: the webhook event user.legacy is gone" is not listed under "### Breaking changes"']],
];

// One change of each kind, as lines the comparison must print.
const WIRE_CUT_LINES = [
  "cookie-changed: the evo_sid cookie changed: name evo_sid -> evo_session",
  "cookie-changed: the evo_refresh cookie changed: prefix host -> secure",
  "cookie-changed: the evo_uat cookie changed: Path basePath -> /",
  "cookie-changed: the evo_oauth cookie changed: SameSite Strict -> Lax",
  "route-removed: GET /legacy/profile is gone",
  "route-removed: PUT /me is gone (the path no longer takes PUT)",
  "route-changed: GET /admin/events is listed when admins, not always",
  "error-code-removed: the error code legacy_refused is gone",
  "error-status-changed: the error code invalid_request answers 400, not 422",
  "setting-removed: the setting legacyOption is gone",
  'setting-default-changed: the setting basePath\'s default changed: {"required":false,"default":"/login"} -> {"required":false,"default":"/auth"}',
  "variable-removed: the variable EVO_AUTH_LEGACY_KEY is gone",
  "variable-now-required: the variable EVO_AUTH_SECRET is now required by auth",
  "email-template-removed: the email template key legacy_notice is gone",
  "claim-removed: the access token claim amr is gone",
  "localization-key-removed: the localization key legacyTitle is gone",
  "admin-string-removed: the admin string key legacyAdminLabel is gone",
  "webhook-event-removed: the webhook event user.legacy is gone",
  "css-property-removed: the custom property --evo-legacy-gap is gone from styles.css",
  "css-class-removed: the class evo-legacy-card is gone from styles.css",
];

// The previous release the wire fixtures stand for: the real wire surface with the changes above cut in.
function wireWithCuts(wire) {
  const cut = structuredClone(wire);
  cut.cookies.session.suffix = "_sid";
  cut.cookies.refresh.namePrefix = "host";
  cut.cookies.uat.path = "basePath";
  cut.cookies.oauth.sameSite = "Strict";
  cut.routes["GET /legacy/profile"] = { name: "legacyProfile", query: false, listedWhen: "always" };
  cut.routes["PUT /me"] = { name: "me", query: false, listedWhen: "always" };
  cut.routes["GET /admin/events"].listedWhen = "always";
  cut.errorCodes.legacy_refused = 403;
  cut.errorCodes.invalid_request = 422;
  cut.settings.legacyOption = { required: false, default: true };
  cut.settings.basePath = { required: false, default: "/login" };
  cut.variables.EVO_AUTH_LEGACY_KEY = { requiredIn: ["auth"] };
  cut.variables.EVO_AUTH_SECRET = { requiredIn: [] };
  cut.emailTemplates.push("legacy_notice");
  cut.claims.push("amr");
  cut.localizationKeys.push("legacyTitle");
  cut.adminStrings.push("legacyAdminLabel");
  cut.webhookEvents.push("user.legacy");
  cut.css.properties.push("--evo-legacy-gap");
  cut.css.classes.push("evo-legacy-card");
  return cut;
}

// Compares what a fixture did with what it must do; prints one line and returns whether it held.
function expectFixture(name, problems, faults, expectedLines, expectedFaults) {
  const lines = problems.map((problem) => problem.line);
  const missing = expectedLines.filter((line) => !lines.includes(line));
  const extra = lines.filter((line) => !expectedLines.includes(line));
  const unmatched = expectedFaults.filter((text) => faults.filter((fault) => fault.includes(text)).length !== 1);
  const unexplained = faults.filter((fault) => !expectedFaults.some((text) => fault.includes(text)));
  if (missing.length + extra.length + unmatched.length + unexplained.length > 0) {
    return report(`fixture ${name} did not behave as stated`, [
      ...missing.map((line) => `the comparison did not find: ${line}`),
      ...extra.map((line) => `the comparison found, unexpected: ${line}`),
      ...unmatched.map((text) => `no single fault holds: ${text}`),
      ...unexplained.map((fault) => `unexpected fault: ${fault}`),
    ]);
  }
  const outcome = faults.length === 0 ? "passes" : `refuses: ${faults[0]}`;
  console.log(`  ok   fixture ${name}: ${lines.length} ${lines.length === 1 ? "change" : "changes"} found, ${outcome}`);
  return true;
}

function checkApiFixtures(current) {
  const known = new Set([...API_FIXTURES, ...WIRE_FIXTURES].map(([name]) => name));
  let ok = true;
  for (const entry of readdirSync(API_FIXTURE_ROOT)) {
    if (entry !== "released.json" && !known.has(entry)) ok = report(`fixture ${entry}`, ["it is not listed in this script"]) && ok;
  }
  if (!ok) return false;
  for (const [name, expectedLines, expectedFaults] of API_FIXTURES) {
    const directory = join(API_FIXTURE_ROOT, name);
    const released = readApi(join(directory, "released"));
    const now = readApi(join(directory, "current"));
    if (released.faults.length + now.faults.length > 0) return report(`fixture ${name}`, [...released.faults, ...now.faults]);
    const problems = compareSurface({ api: released.api, wire: {} }, { api: now.api, wire: {} });
    const faults = changelogFaults(readFileSync(join(directory, "CHANGELOG.md"), "utf8"), "0.1.0", problems);
    if (!expectFixture(name, problems, faults, expectedLines, expectedFaults)) return false;
  }
  const problems = compareSurface({ api: {}, wire: wireWithCuts(current.wire) }, { api: {}, wire: current.wire });
  for (const [name, expectedFaults] of WIRE_FIXTURES) {
    const faults = changelogFaults(readFileSync(join(API_FIXTURE_ROOT, name, "CHANGELOG.md"), "utf8"), "0.1.0", problems);
    if (!expectFixture(`${name} (the built wire surface against a copy with ${WIRE_CUT_LINES.length} changes cut in)`, problems, faults, WIRE_CUT_LINES, expectedFaults)) return false;
  }
  return true;
}

async function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  try {
    if (args.length === 1 && args[0] === "--write-snapshot") {
      const current = await readSurface(root);
      writeFileSync(API_SNAPSHOT, `${JSON.stringify(current, null, 2)}\n`);
      console.log("check-exports: wrote scripts/fixtures/api/released.json from the built packages");
      return 0;
    }
    if (args.length > 0) fail(`unknown argument ${args.join(" ")}; the only option is --write-snapshot`);
    console.log("Export surface of the built packages:");
    if (!checkRepository()) return 1;
    console.log("Fixtures (each must behave as stated):");
    if (!checkFixtures()) return 1;
    console.log("check:api, the built packages against the release snapshot:");
    let current;
    try {
      current = await readSurface(root);
    } catch (error) {
      return report("check:api", [error.message]) ? 0 : 1;
    }
    if (!(await checkApi(current))) return 1;
    console.log("check:api fixtures (each must behave as stated):");
    if (!checkApiFixtures(current)) return 1;
    console.log("check-exports: the packages and every fixture behaved as required");
    return 0;
  } catch (error) {
    console.error(error instanceof CheckError ? `check-exports: ${error.message}` : (error?.stack ?? String(error)));
    return 1;
  }
}

process.exitCode = await main();
