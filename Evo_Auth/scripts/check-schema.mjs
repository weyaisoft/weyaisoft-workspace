// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071
// Component schema check (REQ-0085, TST-0071). Node built-ins only.
//
//   pnpm check:schema                     compare the built component's tables with the released snapshot, then run every
//                                         fixture under scripts/fixtures/schema/cases and require its stated outcome
//   pnpm check:schema --write-snapshot    write scripts/fixtures/schema/released.json from the built component's tables
//                                         (or, given a file after it, that file: the release's step 7 writes its own copy)
//   pnpm check:schema --against <file>    compare the built component's tables with that snapshot only, without the
//                                         fixtures (the release's step 3, against the previous release's snapshot)
//
// The tables are read from the built component (packages/convex/dist/component/schema.js), so run `pnpm build` first.
// A snapshot is JSON: { "format": 1, "tables": { <table>: { "fields": { <field>: { "validator": <text>, "optional":
// <boolean> } }, "indexes": { <index>: [<field>, ...] } } } }. A validator is written as text: string, number, boolean,
// null, int64, bytes, any, literal("x"), id(table), array(<v>), record(<keys>, <v>), object({a: <v>, b?: <v>}) and
// union(<v> | <v>), with union members and object fields in sorted order, so a reordering is not a change.
//
// What fails: a table that is gone, a field that is gone, a field whose validator changed, a field that was optional
// and is now required, and a new field that is required. What passes: a new optional field, a new table, a new index,
// a required field made optional, and a union that gains members and loses none. A union is compared member by member,
// as the text of each member, whatever the members are (literals or types): every old member must still be there, so a
// union that loses a member, replaces one, or changes a member inside (array(string) to array(number)) fails. A field
// that was not a union and becomes one, and a union nested inside another validator that changes, also fail. Indexes
// are recorded but never compared: Convex rebuilds an index from the rows, so no row is lost when one changes.
//
// Each fixture directory holds released.json (the previous release) and current.json (the schema to compare, in the
// same format). Each prints one line; the first failure exits non-zero and names the table and the field.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "scripts", "fixtures", "schema");
const casesRoot = join(fixtureRoot, "cases");
const SNAPSHOT = join(fixtureRoot, "released.json");
const SCHEMA_MODULE = join(root, "packages", "convex", "dist", "component", "schema.js");
const FORMAT = 1;

// Each fixture: directory name under cases, and the text its failure must contain (null: it must pass).
const FIXTURES = [
  ["added-optional-field", null],
  ["added-table", null],
  ["added-index", null],
  ["required-made-optional", null],
  ["widened-union", null],
  ["widened-union-of-types", null],
  ["removed-field", "table users, field displayName is gone"],
  ["retyped-field", "table sessions, field expiresAt changed its validator"],
  ["removed-table", "table accounts is gone"],
  ["optional-made-required", "table users, field bannedAt was optional and is now required"],
  ["added-required-field", "table users, field nickname is new and required"],
  ["narrowed-union", "table authEvents, field type changed its validator"],
  ["replaced-union-member", "table authEvents, field type changed its validator"],
  ["malformed-snapshot", "is not a valid snapshot"],
];

// A failure the check expects and explains; main() prints its message, without a stack, and exits 1.
class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

// ---- reading the real schema ----

function renderValidator(json, where) {
  if (json === null || typeof json !== "object" || typeof json.type !== "string") fail(`${where}: a validator has no type`);
  switch (json.type) {
    case "string":
    case "number":
    case "boolean":
    case "null":
    case "int64":
    case "bytes":
    case "any":
      return json.type;
    case "literal":
      if (!["string", "number", "boolean"].includes(typeof json.value)) fail(`${where}: a literal of an unsupported kind`);
      return `literal(${JSON.stringify(json.value)})`;
    case "id":
      return `id(${json.tableName})`;
    case "array":
      return `array(${renderValidator(json.value, where)})`;
    case "union":
      return `union(${json.value.map((member) => renderValidator(member, where)).sort().join(" | ")})`;
    case "record":
      return `record(${renderValidator(json.keys, where)}, ${renderValidator(json.values.fieldType, where)})`;
    case "object": {
      const members = Object.keys(json.value)
        .sort()
        .map((name) => `${name}${json.value[name].optional ? "?" : ""}: ${renderValidator(json.value[name].fieldType, where)}`);
      return `object({${members.join(", ")}})`;
    }
    default:
      return fail(`${where}: the validator type "${json.type}" is not supported by this check`);
  }
}

function tableOf(entry) {
  const name = entry.tableName;
  if (entry.documentType?.type !== "object") fail(`table ${name}: its document type is not an object`);
  const fields = {};
  for (const [field, definition] of Object.entries(entry.documentType.value)) {
    fields[field] = { validator: renderValidator(definition.fieldType, `table ${name}, field ${field}`), optional: definition.optional === true };
  }
  const indexes = {};
  for (const index of entry.indexes) indexes[index.indexDescriptor] = [...index.fields];
  return { fields, indexes };
}

async function readBuiltSchema() {
  if (!existsSync(SCHEMA_MODULE)) fail("the component is not built: run `pnpm build` first (packages/convex/dist/component/schema.js is missing)");
  const schema = (await import(pathToFileURL(SCHEMA_MODULE).href)).default;
  if (typeof schema?.export !== "function") fail("packages/convex/dist/component/schema.js has no default schema export");
  const exported = JSON.parse(schema.export());
  const tables = {};
  for (const entry of exported.tables) tables[entry.tableName] = tableOf(entry);
  return { format: FORMAT, tables };
}

// ---- snapshots ----

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Returns the snapshot when it has exactly the documented shape; throws a refusal that names the first thing wrong.
function readSnapshot(value, label) {
  const refuse = (problem) => fail(`${label} is not a valid snapshot: ${problem}`);
  if (!isRecord(value) || Object.keys(value).sort().join() !== "format,tables") refuse("it must hold exactly format and tables");
  if (value.format !== FORMAT) refuse(`format must be ${FORMAT}`);
  if (!isRecord(value.tables)) refuse("tables must be an object");
  for (const [table, entry] of Object.entries(value.tables)) {
    if (!isRecord(entry) || Object.keys(entry).sort().join() !== "fields,indexes") refuse(`table ${table} must hold exactly fields and indexes`);
    if (!isRecord(entry.fields) || !isRecord(entry.indexes)) refuse(`table ${table}: fields and indexes must be objects`);
    for (const [field, definition] of Object.entries(entry.fields)) {
      if (!isRecord(definition) || Object.keys(definition).sort().join() !== "optional,validator") {
        refuse(`table ${table}, field ${field} must hold exactly validator and optional`);
      }
      if (typeof definition.validator !== "string" || definition.validator === "") refuse(`table ${table}, field ${field}: validator must be text`);
      if (typeof definition.optional !== "boolean") refuse(`table ${table}, field ${field}: optional must be true or false`);
    }
    for (const [index, fields] of Object.entries(entry.indexes)) {
      if (!Array.isArray(fields) || fields.some((field) => typeof field !== "string")) refuse(`table ${table}, index ${index} must be a list of field names`);
    }
  }
  return value;
}

function readSnapshotFile(path, label) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return fail(`${label} could not be read`);
  }
  try {
    return readSnapshot(JSON.parse(text), label);
  } catch (error) {
    if (error instanceof SyntaxError) return fail(`${label} is not a valid snapshot: it is not JSON`);
    throw error;
  }
}

// ---- the comparison ----

// The members of a union validator written as text, split at the top level only, or null when the text is not a union.
function unionMembers(text) {
  if (!text.startsWith("union(") || !text.endsWith(")")) return null;
  const inner = text.slice("union(".length, -1);
  const members = [];
  let depth = 0;
  let start = 0;
  let inText = false;
  for (let at = 0; at < inner.length; at += 1) {
    const char = inner[at];
    if (inText) {
      if (char === "\\") at += 1;
      else if (char === '"') inText = false;
    } else if (char === '"') inText = true;
    else if (char === "(" || char === "{") depth += 1;
    else if (char === ")" || char === "}") depth -= 1;
    else if (depth === 0 && inner.startsWith(" | ", at)) {
      members.push(inner.slice(start, at));
      start = at + " | ".length;
      at += " | ".length - 1;
    }
  }
  members.push(inner.slice(start));
  return members;
}

// True when `after` is a union that holds every member of the union `before` and possibly more.
function widensUnion(before, after) {
  const was = unionMembers(before);
  const now = unionMembers(after);
  return was !== null && now !== null && was.every((member) => now.includes(member));
}

// The ways the current schema loses or changes what the released one had, one line each; empty when it is compatible.
function compare(released, current) {
  const problems = [];
  for (const [table, before] of Object.entries(released.tables)) {
    const after = current.tables[table];
    if (after === undefined) {
      problems.push(`table-removed: table ${table} is gone`);
      continue;
    }
    for (const [field, was] of Object.entries(before.fields)) {
      const now = after.fields[field];
      if (now === undefined) problems.push(`field-removed: table ${table}, field ${field} is gone`);
      else if (now.validator !== was.validator && !widensUnion(was.validator, now.validator)) {
        problems.push(`validator-changed: table ${table}, field ${field} changed its validator from ${was.validator} to ${now.validator}`);
      } else if (was.optional && !now.optional) problems.push(`became-required: table ${table}, field ${field} was optional and is now required`);
    }
    for (const [field, now] of Object.entries(after.fields)) {
      if (before.fields[field] === undefined && !now.optional) problems.push(`new-required-field: table ${table}, field ${field} is new and required`);
    }
  }
  return problems;
}

function report(label, problems) {
  for (const problem of problems) console.log(`  FAIL ${label}: ${problem}`);
  return problems.length === 0;
}

function tableCount(snapshot) {
  return Object.keys(snapshot.tables).length;
}

// ---- running ----

async function checkRepository() {
  const released = readSnapshotFile(SNAPSHOT, "scripts/fixtures/schema/released.json");
  const current = await readBuiltSchema();
  if (!report("packages/convex component", compare(released, current))) return false;
  console.log(`  ok   packages/convex component: ${tableCount(current)} tables compatible with scripts/fixtures/schema/released.json (${tableCount(released)} tables)`);
  return true;
}

function checkFixtures() {
  let ok = true;
  const known = new Set(FIXTURES.map(([name]) => name));
  for (const entry of readdirSync(casesRoot)) {
    if (!known.has(entry)) ok = report(`fixture ${entry}`, ["it is not listed in this script"]) && ok;
  }
  if (!ok) return false;
  for (const [name, expected] of FIXTURES) {
    const directory = join(casesRoot, name);
    let problems;
    try {
      const released = readSnapshotFile(join(directory, "released.json"), `${name}/released.json`);
      const current = readSnapshotFile(join(directory, "current.json"), `${name}/current.json`);
      problems = compare(released, current);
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

async function writeSnapshot(path = SNAPSHOT) {
  const current = await readBuiltSchema();
  writeFileSync(path, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`check-schema: wrote ${path === SNAPSHOT ? "scripts/fixtures/schema/released.json" : path} (${tableCount(current)} tables)`);
}

// The release's step 3 compares the built component with the snapshot of the previous release, which the release script
// reads out of git into a file of its own: only that comparison runs, and no fixture.
async function checkAgainst(path) {
  const released = readSnapshotFile(path, path);
  const current = await readBuiltSchema();
  if (!report("packages/convex component", compare(released, current))) return false;
  console.log(`  ok   packages/convex component: ${tableCount(current)} tables compatible with ${path} (${tableCount(released)} tables)`);
  return true;
}

async function main() {
  const args = process.argv.slice(2).filter((value) => value !== "--");
  try {
    if (args[0] === "--write-snapshot" && args.length <= 2) {
      await writeSnapshot(args[1] === undefined ? SNAPSHOT : resolve(args[1]));
      return 0;
    }
    if (args[0] === "--against" && args.length === 2) return (await checkAgainst(resolve(args[1]))) ? 0 : 1;
    if (args.length > 0) fail(`unknown argument ${args.join(" ")}; the options are --write-snapshot [<file>] and --against <snapshot file>`);
    console.log("Component schema against the released snapshot:");
    if (!(await checkRepository())) return 1;
    console.log("Fixtures (each must behave as stated):");
    if (!checkFixtures()) return 1;
    console.log("check-schema: the component and every fixture behaved as required");
    return 0;
  } catch (error) {
    console.error(error instanceof CheckError ? `check-schema: ${error.message}` : (error?.stack ?? String(error)));
    return 1;
  }
}

process.exitCode = await main();
