/**
 * Every pattern and list carries examples: what it must catch and what it must not (docs/design/core-config.md,
 * "Testing it"). This runs them all over the merged layers, so a change in any layer shows at once what it breaks,
 * including a change that breaks the core's own examples. `sieve test` prints the result.
 */
import { knownKind, type KindsList } from "./author.js";
import type { Config, Pattern, ReadOnlyList, ReadOnlyPowerShellList } from "./config.js";
import { readOnly, readOnlyPowerShell } from "./parts/readback.js";

export interface ExampleResult {
  kind: "pattern" | "list";
  name: string;
  /** The layers that set any part of it: "core", or the later layers that changed or added it ("user", "repo"). */
  layers: string[];
  failures: string[];
}

/** Each kind of list has the check that reads it. A list Sieve has no check for fails, since nothing could use it. */
const LIST_CHECKS: Record<string, (list: never, item: string, lists: Config["rules"]["lists"]) => boolean> = {
  "readback.read_only": (list: ReadOnlyList, command: string) => readOnly(command, list),
  // PowerShell runs the programs, git and gh commands of readback.read_only as well, so its check reads both lists.
  "readback.read_only_powershell": (list: ReadOnlyPowerShellList, command: string, lists) =>
    readOnlyPowerShell(command, list, lists["readback.read_only"]),
  // The transcript entry kinds the reader knows (author.ts): a kind passes when it is listed.
  "transcript.kinds": (list: KindsList, kind: string) => knownKind(list, kind),
};

export function layersOf(config: Config, prefix: string): string[] {
  const found = new Set<string>();
  for (const [path, layer] of Object.entries(config.origin)) {
    if (path === prefix || path.startsWith(`${prefix}.`)) found.add(layer);
  }
  return (config.layerNames ?? ["core", "user", "repo"]).filter((layer) => found.has(layer));
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === "string") ? (value as string[]) : null;
}

function checkPattern(pattern: Partial<Pattern>): string[] {
  const failures: string[] = [];
  let regex: RegExp;
  try {
    if (typeof pattern.regex !== "string") throw new Error("no regex");
    regex = new RegExp(pattern.regex, pattern.flags ?? "");
  } catch (error) {
    return [`not a valid regular expression: ${(error as Error).message}`];
  }
  const must = strings(pattern.must_match);
  const mustNot = strings(pattern.must_not_match);
  if (!must?.length) failures.push("no must_match examples");
  if (!mustNot?.length) failures.push("no must_not_match examples");
  for (const text of must ?? []) if (!regex.test(text)) failures.push(`must match: ${text}`);
  for (const text of mustNot ?? []) if (regex.test(text)) failures.push(`must not match: ${text}`);
  return failures;
}

function checkList(name: string, list: Record<string, unknown>, lists: Config["rules"]["lists"]): string[] {
  const check = LIST_CHECKS[name];
  if (!check) return ["Sieve has no check for this list"];
  const failures: string[] = [];
  const pass = strings(list.must_pass);
  const hold = strings(list.must_hold);
  if (!pass?.length) failures.push("no must_pass examples");
  if (!hold?.length) failures.push("no must_hold examples");
  for (const item of pass ?? []) if (!check(list as never, item, lists)) failures.push(`must pass: ${item}`);
  for (const item of hold ?? []) if (check(list as never, item, lists)) failures.push(`must hold: ${item}`);
  if (name === "readback.read_only" && Array.isArray(list.test_runs)) {
    // A test run passes the hold, though it isn't read-only for the change record; anything else in it is checked as before.
    const ro = list as unknown as ReadOnlyList;
    for (const item of strings(list.tests_pass) ?? []) if (readOnly(item, ro) || !readOnly(item, ro, true)) failures.push(`passes as a test run: ${item}`);
    for (const item of strings(list.tests_hold) ?? []) if (readOnly(item, ro, true)) failures.push(`holds though it runs tests: ${item}`);
  }
  return failures;
}

export function runExamples(config: Config): ExampleResult[] {
  const results: ExampleResult[] = [];
  for (const [name, pattern] of Object.entries(config.rules.patterns ?? {})) {
    results.push({ kind: "pattern", name, layers: layersOf(config, `rules.patterns.${name}`), failures: checkPattern(pattern) });
  }
  for (const [name, list] of Object.entries(config.rules.lists ?? {})) {
    const failures = list && typeof list === "object" ? checkList(name, list as Record<string, unknown>, config.rules.lists) : ["not a list"];
    results.push({ kind: "list", name, layers: layersOf(config, `rules.lists.${name}`), failures });
  }
  return results;
}
