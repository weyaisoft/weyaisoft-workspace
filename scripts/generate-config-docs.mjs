// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0064 REQ-0088 ARC-0004 ARC-0026 ARC-0039 IMP-0047 TST-0055
// Reference generator (REQ-0064, REQ-0088, ARC-0039). Node built-ins only; it starts no process and reads no variable.
//
//   node scripts/generate-config-docs.mjs   (pnpm run docs:generate)
//
// Writes docs/reference/configuration.md from the configuration definition and docs/reference/errors.md from the
// table of reason codes, both as the built core holds them. Every fact on the pages comes from those two tables; the
// text written here is only the notices, the headings and the labels. `generateDocs` is pure: the same tables give the
// same bytes on every run and machine, so the drift check can compare them with the committed files.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const CONFIGURATION_PAGE = "docs/reference/configuration.md";
export const ERRORS_PAGE = "docs/reference/errors.md";

// The built files the pages are read from, the source file each one is built from, and the build record of the package
// that holds them. `tsc -b` rewrites the build record on every run that does work, including one that finds nothing to
// emit after a source file was only touched, so the record, not the built file, shows whether the build is current.
const BUILD_RECORD = "packages/core/tsconfig.tsbuildinfo";
const BUILT = [
  { built: "packages/core/dist/config/definition.js", source: "packages/core/src/config/definition.ts" },
  { built: "packages/core/dist/errors/index.js", source: "packages/core/src/errors/index.ts" },
];

// A failure the script expects and explains; the callers print its message, without a stack, and exit 1.
export class DocsError extends Error {}

// ---- reading the built core ----

// The one instruction every build refusal gives. `pnpm build` is not enough: `tsc -b` skips files it believes are
// current, so after a built file or the whole dist folder is deleted it exits 0 and writes nothing. --force rebuilds
// every file whatever the build record says, so this clears each refusal below, in any state of the build output.
export const REBUILD_COMMAND = "pnpm exec tsc -b --force";

/**
 * Imports the definition and the table of reason codes from the built output. Refuses, naming REBUILD_COMMAND, when
 * a built file is missing. With `rejectStale` it also refuses when the build record is missing or unreadable, is older
 * than a source file, or lists errors, so a stale build cannot pass.
 */
export async function loadBuiltCore({ root = repositoryRoot, rejectStale = false } = {}) {
  for (const { built } of BUILT) {
    if (!existsSync(join(root, built))) throw new DocsError(`${built} is missing; run \`${REBUILD_COMMAND}\``);
  }
  if (rejectStale) {
    const record = join(root, BUILD_RECORD);
    if (!existsSync(record)) throw new DocsError(`${BUILD_RECORD} is missing; run \`${REBUILD_COMMAND}\``);
    for (const { source } of BUILT) {
      if (existsSync(join(root, source)) && statSync(record).mtimeMs < statSync(join(root, source)).mtimeMs) {
        throw new DocsError(`the last build is older than ${source}; run \`${REBUILD_COMMAND}\``);
      }
    }
    let recorded;
    try {
      recorded = JSON.parse(readFileSync(record, "utf8"));
    } catch {
      throw new DocsError(`${BUILD_RECORD} cannot be read; run \`${REBUILD_COMMAND}\``);
    }
    // These two keys belong to TypeScript's internal build-record format: a build that ended with type errors still
    // rewrites the record and lists them there. If an update renames the keys this refusal stops firing; the
    // modified-time test above and the comparison with the committed pages still run.
    if (recorded?.semanticDiagnosticsPerFile !== undefined || recorded?.errors !== undefined) {
      throw new DocsError(`the last build ended with errors; fix the errors \`${REBUILD_COMMAND}\` lists, then run it again`);
    }
  }
  const definition = await import(pathToFileURL(join(root, BUILT[0].built)).href);
  const errors = await import(pathToFileURL(join(root, BUILT[1].built)).href);
  for (const [value, name, from] of [
    [definition.SETTINGS, "SETTINGS", BUILT[0].built],
    [definition.ENV_VARIABLES, "ENV_VARIABLES", BUILT[0].built],
    [errors.ERROR_CODES, "ERROR_CODES", BUILT[1].built],
  ]) {
    if (!Array.isArray(value)) throw new DocsError(`${from} does not export ${name} as a list; run \`${REBUILD_COMMAND}\``);
  }
  return { settings: definition.SETTINGS, envVariables: definition.ENV_VARIABLES, errorCodes: errors.ERROR_CODES };
}

// ---- Markdown helpers ----

// Prose from the tables goes through this so it renders as written on GitHub: no emphasis, no links, no HTML, no
// table breaks, and a pipe or line break inside a cell cannot split it.
function plain(value) {
  return value
    .replace(/[\\`*~<>[\]|]/g, (character) => `\\${character}`)
    // An underscore between letters or digits (EVO_AUTH_SECRET) is never emphasis; any other one is escaped.
    .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, "\\_");
}

// A span between a pair of backticks in the tables is a name, a cookie name or a URL: it is written as code. A lone
// backtick has no pair and is escaped like any other character.
function text(value) {
  return String(value)
    .replace(/\r?\n/g, " ")
    .split(/(`[^`]+`)/)
    .map((part, index) => (index % 2 === 1 ? code(part.slice(1, -1)) : plain(part)))
    .join("");
}

// A name or value as code, with a fence long enough to hold any backtick inside it.
function code(value) {
  const body = String(value).replace(/\r?\n/g, " ");
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = body.startsWith("`") || body.endsWith("`") ? " " : "";
  return `${fence}${pad}${body}${pad}${fence}`;
}

function notice(source, command) {
  return `> This file is generated from ${source}. Do not edit it by hand: change the source, then run ${code(command)} to write it again. ${code("pnpm check:docs")} fails when this file differs from the generated output.`;
}

// ---- configuration.md ----

function checkSetting(setting) {
  const fail = (what) => {
    throw new DocsError(`setting ${setting.name}: ${what}`);
  };
  if (setting.required) {
    if (setting.default !== undefined || setting.derivedDefault !== undefined) fail("is required but also has a default");
  } else if (setting.default === undefined && setting.derivedDefault === undefined) {
    fail("is optional but has no default");
  }
  if (setting.default !== undefined && !defaultMatchesText(setting.default, setting.defaultText)) {
    fail(`its default ${JSON.stringify(setting.default)} does not match its default text ${JSON.stringify(setting.defaultText)}`);
  }
  for (const bound of ["min", "max"]) {
    if (setting[bound] !== undefined && !containsWholeNumber(setting.limitsText, setting[bound])) {
      fail(`its ${bound} ${setting[bound]} is not in its limits text ${JSON.stringify(setting.limitsText)}`);
    }
  }
}

// The number as a whole number: not part of a longer one (30 is not in 300 or 1,30 or 3.30) and not the start of a
// decimal or a thousands group (30 is not in 30.5 or 30,000). The definition writes its numbers with no separator.
function containsWholeNumber(words, number) {
  return new RegExp(`(?<!\\d[.,]?)${number}(?!\\d|[.,]\\d)`).test(words);
}

// A number default leads its text as a whole number ("2592000 (30 days)"); any other default is its text exactly.
function defaultMatchesText(value, words) {
  if (typeof value === "number") return new RegExp(`^${value}(?!\\d|[.,]\\d)`).test(words);
  return words === String(value);
}

function renderDefault(setting) {
  if (setting.required) return "none; the setting is required";
  return setting.default !== undefined && setting.defaultText === String(setting.default) ? code(setting.defaultText) : text(setting.defaultText);
}

function renderSetting(setting, level) {
  checkSetting(setting);
  return [
    `${"#".repeat(level)} ${code(setting.name)}`,
    "",
    `- Type: ${code(setting.type)}`,
    `- Default: ${renderDefault(setting)}`,
    `- Limits: ${text(setting.limitsText)}`,
    `- Description: ${text(setting.doc)}`,
    "",
  ];
}

// The definition has no group field. Settings whose names share the part before the first dot form a group, in the
// definition's order; a setting without a dot stands alone.
function renderSettings(settings) {
  const lines = ["## Settings", "", "Every setting appears once, in the order the definition lists it.", ""];
  let group = null;
  for (const setting of settings) {
    const dot = setting.name.indexOf(".");
    const prefix = dot === -1 ? null : setting.name.slice(0, dot);
    if (prefix !== null && prefix !== group) lines.push(`### ${code(prefix)}`, "");
    group = prefix;
    lines.push(...renderSetting(setting, prefix === null ? 3 : 4));
  }
  return lines;
}

// The note a variable owned by the command line carries on the page. The example app's .env.example test looks for it.
const COMMAND_LINE_NOTE = `the command line writes this variable; it does not go in ${code(".env.example")}.`;

function renderRoles(variable) {
  if (variable.roles.length === 0) return "no role";
  const roles =variable.roles.map((role) => `${code(role)} (${variable.requiredIn.includes(role) ? "required" : "not required"})`).join(", ");
  return variable.provider === undefined ? roles : `${roles}; read only when the ${code(variable.provider)} provider is enabled`;
}

function renderEnvVariables(variables) {
  const lines = ["## Environment variables", "", "Every variable appears once, in the order the definition lists it.", ""];
  for (const variable of variables) {
    lines.push(
      `### ${code(variable.name)}`,
      "",
      `- Read by: ${renderRoles(variable)}`,
      `- Holds a secret: ${variable.secret ? "yes" : "no"}`,
      `- Purpose: ${text(variable.purpose)}`,
      `- Strength rule: ${variable.strength === null ? "none stated" : text(variable.strength)}`,
    );
    if (variable.ownedBy === "command-line") lines.push(`- Note: ${COMMAND_LINE_NOTE}`);
    lines.push("");
  }
  return lines;
}

function renderConfiguration(settings, envVariables) {
  return [
    notice("the configuration definition in `@evo-auth/core` (`packages/core/src/config/definition.ts`)", "pnpm docs:generate"),
    "",
    "# Configuration reference",
    "",
    ...renderSettings(settings),
    ...renderEnvVariables(envVariables),
  ];
}

// ---- errors.md ----

function renderErrors(errorCodes) {
  return [
    notice("the table of reason codes in `@evo-auth/core` (`packages/core/src/errors/index.ts`)", "pnpm docs:generate"),
    "",
    "# Error-code reference",
    "",
    "Every refusal carries one of these reason codes, in the order the table lists them.",
    "",
    "| Code | HTTP status | Meaning | What to do |",
    "| --- | --- | --- | --- |",
    ...errorCodes.map((row) => `| ${code(row.code)} | ${row.status} | ${text(row.meaning)} | ${text(row.action)} |`),
  ];
}

// ---- the pure function ----

/**
 * Returns both pages as [{ path, content }]. `tables` is { settings, envVariables, errorCodes }, as loadBuiltCore
 * returns it. Content has LF line endings and one trailing newline.
 */
export function generateDocs({ settings, envVariables, errorCodes }) {
  const pages = [
    { path: CONFIGURATION_PAGE, lines: renderConfiguration(settings, envVariables) },
    { path: ERRORS_PAGE, lines: renderErrors(errorCodes) },
  ];
  return pages.map(({ path, lines }) => {
    while (lines.at(-1) === "") lines.pop();
    return { path, content: `${lines.join("\n")}\n` };
  });
}

// ---- running it ----

/**
 * Writes both pages under `root` from the built core there. Refuses a stale or failed build before anything is written.
 */
export async function writeDocs({ root = repositoryRoot } = {}) {
  const pages = generateDocs(await loadBuiltCore({ root, rejectStale: true }));
  for (const { path, content } of pages) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content, "utf8");
    console.log(`generate-config-docs: wrote ${path}`);
  }
}

async function main() {
  if (process.argv.length > 2) throw new DocsError("takes no arguments");
  await writeDocs();
}

if (process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof DocsError ? `generate-config-docs: ${error.message}` : (error?.stack ?? String(error)));
    process.exitCode = 1;
  });
}
