#!/usr/bin/env node
/**
 * The `sieve` command (docs/design/core-config.md, "Testing it"). `sieve test` runs every pattern's and list's
 * examples over the merged layers (core, the user's, the repository's) and fails if any example breaks.
 * `sieve install` writes Claude Code's hooks into the project's .claude/settings.json from hooks.json. `sieve check`
 * validates every file in every layer; `sieve explain` shows the final values and where each came from.
 */
import { pathToFileURL } from "node:url";
import { checkConfig, explainConfig, installHooks, loadConfig, runExamples, type Config } from "sieve-core";

const USAGE = [
  "Usage: sieve <command> [--project <folder>]",
  "  sieve test      run every pattern's and list's examples, in every layer",
  "  sieve install   write Claude Code's hooks for this project from hooks.json",
  "  sieve check     validate every file in every layer",
  "  sieve explain [path]   show what each layer changed (or every value under path) and where it came from",
  "The project is --project, else SIEVE_PROJECT, else CLAUDE_PROJECT_DIR, else this folder.",
].join("\n");

type Print = (line: string) => void;

function test(config: Config, print: Print): number {
  const results = runExamples(config);
  const failed = results.filter((r) => r.failures.length);
  for (const result of failed) {
    const where = result.layers.filter((l) => l !== "core").join(", ") || "core";
    for (const failure of result.failures) print(`✗ ${result.kind} ${result.name} (${where}): ${failure}`);
  }
  const patterns = results.filter((r) => r.kind === "pattern").length;
  const lists = results.length - patterns;
  const counted = `${patterns} patterns and ${lists} ${lists === 1 ? "list" : "lists"}`;
  if (!failed.length) {
    print(`sieve test: ${counted}, every example passes.`);
    return 0;
  }
  print(`sieve test: ${failed.length} of ${counted} broke an example.`);
  return 1;
}

function install(project: string, config: Config, print: Print): number {
  try {
    const result = installHooks(project, config);
    const events = result.events.join(", ") || "no events";
    print(result.changed ? `sieve install: wrote ${result.file} (Sieve runs at ${events}).` : `sieve install: ${result.file} already up to date (${events}).`);
    return 0;
  } catch (error) {
    print(`sieve install: nothing written. ${(error as Error).message}`);
    return 1;
  }
}

function check(project: string, env: NodeJS.ProcessEnv, print: Print): number {
  const result = checkConfig(project, env);
  for (const warning of result.warnings) print(`! ${warning}`);
  for (const problem of result.problems) print(`✗ ${problem}`);
  const layers = `layers: ${result.layers.join(", ")}`;
  if (!result.problems.length) {
    print(`sieve check: every file is valid (${layers}).`);
    return 0;
  }
  print(`sieve check: ${result.problems.length} ${result.problems.length === 1 ? "problem" : "problems"} (${layers}).`);
  return 1;
}

function explain(config: Config, prefix: string, print: Print): number {
  const lines = explainConfig(config, prefix).filter((line) => prefix || line.layer !== "core");
  for (const line of lines) print(`${line.path} = ${line.value} (${line.layer})`);
  for (const removal of config.removed) {
    if (!prefix || removal.path.startsWith(prefix)) print(`${removal.path} (${removal.layer}): removes ${removal.items.join(", ")}`);
  }
  if (!prefix) print(lines.length || config.removed.length ? "Everything else is the core's." : "No layer changes the core.");
  return 0;
}

export function run(args: string[], env: NodeJS.ProcessEnv, print: Print): number {
  const at = args.indexOf("--project");
  const project = at >= 0 && args[at + 1] ? (args[at + 1] as string) : env.SIEVE_PROJECT || env.CLAUDE_PROJECT_DIR || process.cwd();
  const words = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--project");
  const [command, prefix = ""] = words;
  if (!["test", "install", "check", "explain"].includes(command ?? "")) {
    print(USAGE);
    return 2;
  }
  if (command === "check") return check(project, env, print);
  let config: Config;
  try {
    config = loadConfig(project, env);
  } catch (error) {
    print(`sieve: ${(error as Error).message}`);
    return 1;
  }
  if (command === "explain") return explain(config, prefix, print);
  return command === "test" ? test(config, print) : install(project, config, print);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2), process.env, (line) => console.log(line));
}
