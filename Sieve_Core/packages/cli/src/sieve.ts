#!/usr/bin/env node
/**
 * The `sieve` command (docs/design/core-config.md, "Testing it"). `sieve test` runs every pattern's and list's
 * examples over the merged layers (core, the user's, the repository's) and fails if any example breaks.
 * `sieve install` writes Claude Code's hooks into the project's .claude/settings.json from hooks.json. `sieve check`
 * validates every file in every layer; `sieve explain` shows the final values and where each came from. `sieve app`
 * starts the local app (packages/app) that displays and configures Sieve for the project.
 */
import { pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { resolve } from "node:path";
import {
  answer,
  checkConfig,
  defaultProbe,
  detect,
  explainConfig,
  findChanges,
  installHooks,
  loadConfig,
  openQuestions,
  readChanges,
  readLinks,
  refreshRules,
  runExamples,
  skip,
  type Change,
  type CommitLink,
  type Config,
  type Probe,
} from "sieve-core";
import { startApp, type App } from "sieve-app";

const USAGE = [
  "Usage: sieve <command> [--project <folder>]",
  "  sieve test      run every pattern's and list's examples, in every layer",
  "  sieve install   write Claude Code's hooks for this project from hooks.json",
  "  sieve check     validate every file in every layer",
  "  sieve explain [path]   show what each layer changed (or every value under path) and where it came from",
  "  sieve setup [--remote <ssh name>]...   describe the machines, the cliproxy and its models in systems.json, then list the questions left",
  "  sieve setup questions                  list the questions left",
  "  sieve setup answer <path> <value>      record the owner's answer (JSON, or text)",
  "  sieve setup skip <path>                record that the owner skipped it",
  "  sieve rules     list the rules Sieve reads from CLAUDE.md and the files it loads",
  "  sieve app [--port N]   start the app that displays and configures Sieve, on 127.0.0.1 (port 7341 unless given; 0 picks a free one)",
  "  sieve changes   list the recorded changes, oldest first, with the approved item each was for, and the linked commits",
  "  sieve changes --item <number or words>   the code changes (with diffs) and commits for one approved item",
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
    const unchosen = Object.entries(config.systems.roles ?? {})
      .filter(([name, role]) => !role.model && !(config.systems.skipped ?? []).some((s) => `roles.${name}` === s || `roles.${name}`.startsWith(`${s}.`)))
      .map(([name]) => name);
    if (unchosen.length) {
      print(`! No model chosen yet for: ${unchosen.join(", ")}. Choose each model and effort with the owner: sieve setup.`);
    }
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

function questions(project: string, env: NodeJS.ProcessEnv, print: Print): number {
  const open = openQuestions(loadConfig(project, env));
  if (!open.length) {
    print("sieve setup: nothing left to ask.");
    return 0;
  }
  print(`Questions left (${open.length}). Ask the owner one at a time; each can be skipped.`);
  open.forEach((q, i) => {
    print(`${i + 1}. ${q.path}: ${q.question}`);
    if (q.suggestion !== null) print(`   Suggested: ${q.suggestion}${q.why ? ` (${q.why})` : ""}`);
    else if (q.why) print(`   ${q.why}`);
    if (q.options.length) print(`   Offered: ${q.options.join(", ")}`);
  });
  print("Record each: sieve setup answer <path> <value>   or   sieve setup skip <path>");
  return 0;
}

async function setup(project: string, env: NodeJS.ProcessEnv, words: string[], remotes: string[], print: Print, probe?: Probe): Promise<number> {
  const [sub, path, ...rest] = words;
  if (sub === "questions") return questions(project, env, print);
  if (sub === "answer" || sub === "skip") {
    if (!path || (sub === "answer" && !rest.length)) {
      print(USAGE);
      return 2;
    }
    const result = sub === "answer" ? answer(project, env, path, rest.join(" ")) : skip(project, env, path);
    if (result.problems.length) {
      for (const problem of result.problems) print(`✗ ${problem}`);
      print(`sieve setup: nothing recorded for ${path}.`);
      return 1;
    }
    print(`sieve setup: ${sub === "answer" ? "recorded" : "skipped"} ${path}.`);
    return 0;
  }
  if (sub !== undefined) {
    print(USAGE);
    return 2;
  }
  const result = await detect(project, env, probe ?? defaultProbe(homedir()), remotes.length ? { remotes } : {});
  print(`sieve setup: wrote ${result.file} (where keys are kept, never their values).`);
  for (const note of result.notes) print(`! ${note}`);
  return questions(project, env, print);
}

/** One line for a change: when, the tool, what it was asked, the files, and the approved item(s) it was for. */
function changeLine(change: Change): string {
  const files = change.files.map((f) => `${f.from ? `${f.from} -> ` : ""}${f.path} (${f.status})`).join(", ");
  const who = change.agent ? ` [sub-agent ${change.agent.id}]` : "";
  const what = change.action ? `${change.action}: ` : "";
  let item = "no approved item";
  if (change.for) {
    const at = `read-back ${change.for.readback_at}`;
    item = change.for.items.length
      ? `${change.for.items.map((i) => `item ${i.number}: ${i.text}`).join("; ")} (${at})`
      : `${change.for.how === "unnumbered" ? "an unnumbered read-back" : "approved items, none named"} (${at})`;
    if (change.for.note) item += ` [${change.for.note}]`;
  }
  return `${change.at}  ${change.tool}${change.ok ? "" : " (failed)"}${who}  ${what}${files}  -> ${item}`;
}

function linkLine(link: CommitLink): string {
  const items = link.items.map((i) => `item ${i.number}: ${i.text}`).join("; ") || "no approved item";
  return `commit ${link.commit} ${link.subject}\n    files: ${link.files.join(", ")}\n    -> ${items}`;
}

/** The recorded changes with their items, or with --item those for one approved item, with diffs and commits. */
function changes(project: string, env: NodeJS.ProcessEnv, config: Config, item: string | undefined, print: Print): number {
  const root = env.SIEVE_STATE || resolve(project, config.settings.state_dir);
  if (item !== undefined) {
    const found = findChanges(root, item);
    if (!found.changes.length && !found.links.length) {
      print(`No recorded change was for an approved item matching "${item}".`);
      return 0;
    }
    for (const change of found.changes) {
      print(changeLine(change));
      print(change.diff);
    }
    for (const link of found.links) print(linkLine(link));
    print(`sieve changes: ${found.changes.length} ${found.changes.length === 1 ? "change" : "changes"} and ${found.links.length} ${found.links.length === 1 ? "commit" : "commits"} for "${item}".`);
    return 0;
  }
  const all = readChanges(root);
  for (const change of all) print(change.note ? `${change.at}  ${change.note}` : changeLine(change));
  const links = readLinks(root);
  for (const link of links) print(linkLine(link));
  const count = all.filter((c) => !c.note).length;
  print(`sieve changes: ${count} ${count === 1 ? "change" : "changes"}, ${links.length} ${links.length === 1 ? "commit" : "commits"} linked. Diffs for one item: sieve changes --item <number or words>.`);
  return 0;
}

/** The Rules bucket, refreshed from the rule files, listed by file. */
function rules(project: string, env: NodeJS.ProcessEnv, config: Config, print: Print): number {
  const home = env.HOME || env.USERPROFILE || homedir();
  const root = env.SIEVE_STATE || resolve(project, config.settings.state_dir);
  const result = refreshRules(project, home, root, new Date().toISOString());
  let file = "";
  for (const rule of result.rules) {
    if (rule.file !== file) {
      file = rule.file;
      print(file);
    }
    print(`  ${rule.line}  ${rule.section ? `[${rule.section}] ` : ""}${rule.text}`);
  }
  const files = new Set(result.rules.map((r) => r.file)).size;
  print(`sieve rules: ${result.rules.length} ${result.rules.length === 1 ? "rule" : "rules"} in ${files} ${files === 1 ? "file" : "files"}.`);
  return 0;
}

/** The app's default port: any free one would do; a fixed one keeps the address the same between runs. */
const APP_PORT = 7341;
/** The apps this process started (the command keeps running while one is open). */
export const openApps: App[] = [];

async function app(project: string, env: NodeJS.ProcessEnv, portText: string | undefined, print: Print): Promise<number> {
  const port = portText === undefined ? APP_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    print(`sieve app: --port must be a whole number from 0 to 65535, not "${portText}".`);
    return 2;
  }
  try {
    const started = await startApp({ project, env, port });
    openApps.push(started);
    print(`sieve app: Sieve for ${project} at ${started.url} (this machine only). Stop it with Ctrl+C.`);
    return 0;
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    print(e.code === "EADDRINUSE" ? `sieve app: port ${port} is in use; choose another with --port.` : `sieve app: ${e.message}`);
    return 1;
  }
}

export function run(args: string[], env: NodeJS.ProcessEnv, print: Print, probe?: Probe): number | Promise<number> {
  const at = args.indexOf("--project");
  const project = at >= 0 && args[at + 1] ? (args[at + 1] as string) : env.SIEVE_PROJECT || env.CLAUDE_PROJECT_DIR || process.cwd();
  const remotes = args.flatMap((a, i) => (args[i - 1] === "--remote" ? [a] : []));
  const portAt = args.indexOf("--port");
  const itemAt = args.indexOf("--item");
  const item = itemAt >= 0 ? (args[itemAt + 1] ?? "") : undefined;
  const words = args.filter((a, i) => !a.startsWith("--") && !["--project", "--remote", "--port", "--item"].includes(args[i - 1] ?? ""));
  const [command, prefix = ""] = words;
  if (command === "app") return app(project, env, portAt >= 0 ? (args[portAt + 1] ?? "") : undefined, print);
  if (command === "setup") {
    return setup(project, env, words.slice(1), remotes, print, probe).catch((error: Error) => {
      print(`sieve setup: ${error.message}`);
      return 1;
    });
  }
  if (!["test", "install", "check", "explain", "rules", "changes"].includes(command ?? "")) {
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
  if (command === "rules") return rules(project, env, config, print);
  if (command === "changes") {
    if (item === "") {
      print(USAGE);
      return 2;
    }
    return changes(project, env, config, item, print);
  }
  return command === "test" ? test(config, print) : install(project, config, print);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void Promise.resolve(run(process.argv.slice(2), process.env, (line) => console.log(line))).then((code) => {
    process.exitCode = code;
  });
}
