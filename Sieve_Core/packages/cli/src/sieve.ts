#!/usr/bin/env node
/**
 * The `sieve` command (docs/design/core-config.md, "Testing it"). `sieve test` runs every pattern's and list's
 * examples over the merged layers (core, the user's, the repository's) and fails if any example breaks.
 * `sieve install` writes Claude Code's hooks into the project's .claude/settings.json from hooks.json. `sieve check`
 * validates every file in every layer; `sieve explain` shows the final values and where each came from. `sieve app`
 * starts the local app (packages/app) that displays and configures Sieve for the project.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addCommitment,
  allSubscriptions,
  missingRecords,
  parseSubscription,
  subscriptionsOn,
  readbackStats,
  settleChecked,
  answer,
  baseline,
  changesScope,
  checkRecords,
  cleanStore,
  commitScope,
  damagedRecords,
  elsewhere,
  faultPaths,
  faultsLine,
  knownFaults,
  readingLine,
  homeProject,
  loadMap,
  otherCopies,
  setAsideDamage,
  stateRoot,
  storeSize,
  itemLabel,
  prCommits,
  reportLines,
  tieOld,
  repairPulls,
  relinkTied,
  pullChanges,
  untagPulls,
  restoreOrigins,
  mergedChanges,
  linkTurnWork,
  transcriptsFor,
  type Scope,
  startedDirectly,
  checkConfig,
  codeFor,
  correct,
  corrections,
  findRepo,
  governs,
  linkState,
  runEval,
  type Correction,
  loadBucket,
  READ_BUCKETS,
  defaultProbe,
  detect,
  extensionCommand,
  explainConfig,
  findChanges,
  findExtensions,
  installCoreSkills,
  installHooks,
  installSkillOverrides,
  languageOf,
  loadConfig,
  mapFor,
  openQuestions,
  projectPath,
  readChanges,
  readLinks,
  refreshRules,
  refreshSkills,
  runExamples,
  skillAllowed,
  skillSettings,
  skillStats,
  skip,
  unitsHere,
  where,
  whereElsewhere,
  codeElsewhere,
  writeExtensionSwitch,
  writeSkillSwitch,
  type AtlasMap,
  type Change,
  type CommitLink,
  type Config,
  type Probe,
} from "sieve-core";
import { startApp } from "sieve-app";
import { supervise } from "./supervise.js";

const USAGE = [
  "Usage: sieve <command> [--project <folder>]",
  "  sieve test      run every pattern's and list's examples, in every layer",
  "  sieve install   write Claude Code's hooks for this project from hooks.json, and the skills Sieve ships into .claude/skills",
  "  sieve check     validate every file in every layer, list the rules nothing enforces and events no part runs at, warn of transcript entries of kinds the reader doesn't know, count the tests still marked as known failures in the paths settings known_faults.paths names, and how often the reading pass's readings disagreed",
  "  sieve check --records [--since <time> | --pr <number>]   whether the recorded work is clean: every committed change has a reason (an approved item or open commitment) and SemAtlas's links, every commit its record, nothing left uncommitted, no records file damaged (exit 1 when not); the project's records, from any of its checkouts",
  "  sieve check --records --set-aside-damage   move a records file's unreadable lines into <file>.damaged, then check",
  "  sieve store [--clean]   what Sieve's snapshot store holds and what the records put there; --clean removes what nothing needs any more",
  "  sieve subscribe --when <edit:path|commit|tests_pass|tests_fail|build_pass|build_fail> --bring <ids> --why <text>   ask Sieve to bring records back when that happens (only while settings subscriptions.enabled is on; Sieve's hook records it for the session and agent that ran it)",
  "  sieve unsubscribe <s-id>   retire one of your subscriptions;  sieve subscriptions   list them",
  "  sieve commitment add <what>   file an open commitment (a fault found along the way, say) whose id a commit can name",
  "  sieve commitment done <id> --by <#PR or commit>   settle an open commitment as completed, once that pull request is merged or that commit is on the main branch (checked in git; refused otherwise) and the judge finds the work does what the commitment says",
  "  sieve problem fixed <p-id> --by <#PR or commit>   settle an open problem (a fault found) as fixed, checked the same way as commitment done",
  "  sieve tie-old   tie the untied changes of commits recorded before commits tied anything to what each commit's message names (an item of the read-back open then, or a commitment); first, old records' pulls and plain merges are marked, and changes a commit carried though they are pulls or were made in another checkout are taken off it; then each decision with no work on record takes its turn's changes, from its session's transcript; last, lines that came in from another checkout before origins were carried across take back that checkout's origin for them",
  "  sieve explain [path]   show what each layer changed (or every value under path) and where it came from",
  "  sieve setup [--remote <ssh name>]...   describe the machines, the cliproxy and its models in systems.json, then list the questions left",
  "  sieve setup questions                  list the questions left",
  "  sieve setup answer <path> <value>      record the owner's answer (JSON, or text)",
  "  sieve setup skip <path>                record that the owner skipped it",
  "  sieve rules     list the rules Sieve reads from CLAUDE.md and the files it loads: each one's kind, when it applies, and what enforces it",
  "  sieve skills    list every skill Claude Code can load here, whether this repo allows it, and what happened with each",
  "  sieve skills on|off <name>   allow or stop one skill in this repo (then sieve install)",
  "  sieve extensions   list the extensions Sieve knows (optional parts outside the core), and whether each is on here",
  "  sieve extensions on|off <name>   switch one on or off in this repo, then install the hooks",
  "  sieve app [--port N]   start the app that displays and configures Sieve, on 127.0.0.1 (port 7341 unless given; 0 picks a free one); it starts again on each new build, at the same address",
  "  sieve changes   list the recorded changes, oldest first, with the approved item each was for, and the linked commits",
  "  sieve changes --item <number or words>   the code changes (with diffs, and the code ids they touched) and commits for one approved item",
  "  sieve where <code id | name>   where a unit of code is now (SemAtlas), or that it is ambiguous or lost, and why",
  "  sieve units <file>             the file's units (functions, classes, methods...) with their code ids",
  "  sieve governs <unit | code id | file[:line[:col]]>   what governs code: the items linked to it whose work it carries, history, and where its lines came from (unknown: written outside recorded sessions)",
  "  sieve atlas correct is <code id> <unit id> --why <why>   a code id is the unit that now has the other id (recorded, with who and when)",
  "  sieve atlas correct lost <code id> --why <why>           a code id isn't the unit it was given to",
  "  sieve atlas correct unlink <code id> <item or change id> --why <why>   a link is wrong",
  "  sieve atlas corrections        list the corrections on record",
  "  sieve atlas eval               score SemAtlas on its labelled cases (exit 1 when any is wrong)",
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

function install(project: string, env: NodeJS.ProcessEnv, config: Config, print: Print): number {
  try {
    const result = installHooks(project, config);
    const events = result.events.join(", ") || "no events";
    print(result.changed ? `sieve install: wrote ${result.file} (Sieve runs at ${events}).` : `sieve install: ${result.file} already up to date (${events}).`);
    // The skills Sieve ships (keep-docs-current first), into .claude/skills, before the skills are listed below.
    const shipped = installCoreSkills(project, config);
    if (shipped.written.length) print(`sieve install: wrote Sieve's skills into .claude/skills: ${shipped.written.join(", ")}.`);
    // Skills this repo doesn't allow: switched off in Claude Code's own settings too (skillOverrides), where it can.
    const home = env.HOME || env.USERPROFILE || homedir();
    const overrides = installSkillOverrides(project, config, home, stateRoot(project, config.settings.state_dir, env));
    if (overrides.off.length) print(`sieve install: switched off in Claude Code's settings: ${overrides.off.join(", ")} (skillOverrides).`);
    if (overrides.plugin.length) {
      print(`! Not allowed here, but plugin skills can't be switched off in Claude Code's settings (only whole plugins, through /plugin): ${overrides.plugin.join(", ")}. Sieve's hooks stop them.`);
    }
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
  // Listed, not failed: what Sieve doesn't check (the reference's S35 and S139).
  if (result.unhandled?.length) print(`- No part of Sieve runs at: ${result.unhandled.join(", ")} (an event a hook moment names).`);
  if (result.unenforced?.length) {
    print(`- ${result.unenforced.length} ${result.unenforced.length === 1 ? "rule" : "rules"} in the rule files no part of Sieve enforces (Claude Code loads them; nothing checks them):`);
    for (const r of result.unenforced) print(`    ${r.file}:${r.line}  ${r.text}`);
  }
  // The known-faults count (owner, 2026-11-23, item 4), where the repo names paths: listed, not failed.
  if (result.faults) print(`- Known faults: ${faultsLine(result.faults)}`);
  // How often the reading pass's readings disagreed (S59): listed, not failed.
  if (result.reading) print(`- Reading pass: ${readingLine(result.reading)}`);
  // How often the owner was asked again (#559): listed, not failed.
  let rb: ReturnType<typeof readbackStats> = null;
  try {
    rb = readbackStats(stateRoot(project, loadConfig(project, env).settings.state_dir, env));
  } catch {
    // a config that doesn't load is reported above
  }
  if (rb) print(`- Read-backs (session ${rb.session.slice(0, 8)}): asked for after ${rb.asked} of ${rb.owner} owner messages; ${rb.orders} clear ${rb.orders === 1 ? "order" : "orders"} acted on with none.`);
  const layers = `layers: ${result.layers.join(", ")}`;
  if (!result.problems.length) {
    print(`sieve check: every file is valid (${layers}).`);
    return 0;
  }
  print(`sieve check: ${result.problems.length} ${result.problems.length === 1 ? "problem" : "problems"} (${layers}).`);
  return 1;
}

/**
 * The records check (owner, 2026-11-23): of the changes since the rules went live (or --since), or of a pull
 * request's commits (--pr), whether each committed change has a reason and SemAtlas's links, each commit its record,
 * and nothing is left uncommitted or committed outside a recorded call. Exit 1 when it isn't clean.
 */
function recordsCheck(project: string, env: NodeJS.ProcessEnv, config: Config, args: string[], print: Print): number {
  // The project's records, whichever checkout the command runs in (state.ts): read against the main checkout's folder.
  const root = stateRoot(project, config.settings.state_dir, env);
  const home = homeProject(project);
  if (args.includes("--set-aside-damage")) {
    const damaged = damagedRecords(root);
    for (const d of damaged) print(`sieve check --records: set aside ${setAsideDamage(d.file)} unreadable line${d.lines.length === 1 ? "" : "s"} of ${d.file} in ${d.file}.damaged.`);
    if (!damaged.length) print("sieve check --records: no records file has unreadable lines.");
  }
  const value = (flag: string) => (args.indexOf(flag) >= 0 ? (args[args.indexOf(flag) + 1] ?? "") : undefined);
  const pr = value("--pr");
  let scope: Scope;
  if (pr !== undefined) {
    const shas = pr ? prCommits(project, pr.replace(/^#/, "")) : null;
    if (!shas) {
      print(`sieve check --records: couldn't read pull request ${pr || "(no number)"}'s commits (gh pr view, then this checkout's own).`);
      return 1;
    }
    scope = commitScope(config, root, shas, home, `pull request ${pr}`, otherCopies(home, root, env));
  } else {
    const since = value("--since") || baseline(root);
    scope = changesScope(root, home, readChanges(root).filter((c) => c.at > since), `the changes since ${since}`);
  }
  const report = checkRecords(config, root, scope);
  for (const line of reportLines(report)) print(line);
  // The known-faults count beside the records (owner, 2026-11-23, item 4): listed, not part of whether they're clean.
  if (faultPaths(config).length) print(`Known faults: ${faultsLine(knownFaults(config, project))}`);
  return report.clean ? 0 : 1;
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
      ? `${change.for.items.map((i) => `${itemLabel(i)}: ${i.text}`).join("; ")} (${change.for.readback_at ? at : change.for.how})`
      : `${change.for.how === "unnumbered" ? "an unnumbered read-back" : "approved items, none named"} (${at})`;
    if (change.for.note) item += ` [${change.for.note}]`;
  }
  const units = change.units?.length
    ? `\n    code: ${change.units.map((u) => `${u.kind === "file" ? `file ${u.name}` : `${u.name} in ${u.path}`} [${u.id}]${u.gone ? (u.ambiguous ? " (ambiguous since)" : " (gone since)") : ""}`).join(", ")}`
    : "";
  const note = change.units_note ? `\n    code ids: ${change.units_note}` : "";
  const unfinished = change.unfinished ? `\n    unfinished: ${change.unfinished}` : "";
  const outside = change.outside?.length ? `\n    outside what Sieve records: ${change.outside.map((o) => `${o.path} (${o.why})`).join(", ")}` : "";
  const left = change.left_out?.length ? `\n    left out of the store: ${change.left_out.map((l) => `${l.path} (${l.bytes} bytes, blob ${l.blob})`).join(", ")}` : "";
  return `${change.at}  ${change.tool}${change.ok || change.unfinished ? "" : " (failed)"}${who}  ${what}${files || "no files"}  -> ${item}${units}${note}${unfinished}${outside}${left}`;
}

const placeText = (p: { path: string; name: string; kind: string; span: [number, number] }) =>
  p.kind === "file" ? `the file ${p.path}` : `${p.kind} ${p.name} in ${p.path}, lines ${p.span[0]}-${p.span[1]}`;

/** The map for where and units, built now when there is none yet (said). */
function atlasMap(project: string, env: NodeJS.ProcessEnv, config: Config, print: Print): AtlasMap | null {
  const root = stateRoot(project, config.settings.state_dir, env);
  const got = mapFor(project, root, new Date().toISOString(), config);
  if (got.problem) print(`sieve: ${got.problem}.`);
  if (got.built) print(`(SemAtlas had no map yet, so it built one at HEAD: ${got.built.units} units in ${got.built.files} files, ${got.built.ms} ms.)`);
  if (got.map && !config.settings.atlas?.enabled) print("(SemAtlas is switched off here (settings atlas.enabled), so this map doesn't follow new changes.)");
  return got.map;
}

/** How another checkout is named where `sieve where` answers from its map. */
const checkoutLine = (folder: string) => `In the checkout ${folder.replace(/\\/g, "/")} (a git worktree of this repository, as its recorded changes last left it; not as in this checkout):`;

/** `sieve where`: each id matching, where it is now or that it is ambiguous or lost, with the reason. */
function whereCommand(project: string, env: NodeJS.ProcessEnv, config: Config, query: string, print: Print): number {
  const map = atlasMap(project, env, config, print);
  if (!map) return 1;
  const root = stateRoot(project, config.settings.state_dir, env);
  // A decision, task or other bucket item (d-1234abcd), or a read-back item (r-1234abcd): the code tied to it, by the
  // exact chain (item -> change -> code id), where that code is now. None on record is "unrecorded", never "nothing".
  if (/^[a-z]-[0-9a-f]{8}$/.test(query.trim())) {
    const q = query.trim();
    const item = q.startsWith("r-") ? null : READ_BUCKETS.flatMap((b) => loadBucket(root, b)).find((i) => i.id === q);
    if (!q.startsWith("r-") && !item) {
      print(`No bucket item ${q} on record.`);
      return 1;
    }
    const ids = item ? (item.readback_items ?? []).map((r) => r.id) : [q];
    let found = codeFor(root, ids, undefined, map);
    // Code so far only in another checkout of this repository (a git worktree), or placed otherwise there.
    const inCheckouts = codeElsewhere(project, root, map, ids);
    let from: { map: AtlasMap; project: string } | null = null;
    // Not on record here: the project's other copies on this machine (a clone, another checkout's records) are searched.
    const copies = found.length || inCheckouts.length ? [] : otherCopies(homeProject(project), root, env);
    for (const copy of copies) {
      const there = codeFor(copy.root, ids);
      const theirs = loadMap(copy.root);
      if (there.length && theirs) {
        found = there;
        from = { map: theirs, project: copy.project };
        break;
      }
    }
    if (item) print(`${q}: ${item.text}`);
    if (!found.length && !inCheckouts.length) {
      print(`  No code is tied to it on record (unrecorded: it carries out no confirmed read-back item with recorded changes). This doesn't mean nothing in the code follows from it; Git's history may show more.`);
      print(`  ${elsewhere(copies.length)}`);
      return 0;
    }
    if (from) print(`  (on record in another copy of the project, ${from.project}; where it is in that copy:)`);
    const show = (there: AtlasMap, list: typeof found, indent: string) => {
      for (const { id, entry, refs } of list) {
        const w = where(there, id)[0]?.where;
        // A link whose lines in a unit that is still there were all replaced is history: not where the item's code is now.
        const states = refs.map((r) => linkState(there, id, r).state);
        const history = w?.status === "unit" && states.every((s) => s === "history");
        const at = w && w.status === "unit" ? placeText(w.place) : `${entry.kind} ${entry.name} (${entry.status})`;
        print(`${indent}${id}: ${history ? `history: the lines it wrote in ${at} are all replaced since` : at}${entry.test ? " (test code)" : ""}`);
      }
    };
    show(from?.map ?? map, found, "  ");
    for (const other of inCheckouts) {
      print(`  ${checkoutLine(other.project)}`);
      show(other.map, other.found, "    ");
    }
    return 0;
  }
  const found = where(map, query);
  const inCheckouts = whereElsewhere(project, root, map, query);
  if (!found.length && !inCheckouts.length) {
    print(`No code id or unit named "${query}" in SemAtlas's map, or in the maps of this repository's other checkouts.`);
    return 1;
  }
  const show = (lines: typeof found, indent: string) => {
    for (const { where: w, entry } of lines) {
      if (w.status === "unit") {
        print(`${indent}${w.id}: ${placeText(w.place)}${entry.test ? " (test code)" : ""}${w.why ? ` (${w.why})` : ""}`);
        for (const m of w.history ?? []) print(`${indent}    was ${m.from.name} in ${m.from.path} until ${m.at}: ${m.why}`);
      } else if (w.status === "ambiguous") {
        print(`${indent}${w.id}: AMBIGUOUS. It was ${placeText(w.place)}; ${w.why}. It may be any of:`);
        for (const c of w.candidates) print(`${indent}    ${c.id}: ${placeText(c)}`);
      } else if (w.status === "lost") {
        print(`${indent}${w.id}: LOST. Last seen as ${placeText(w.place)}; ${w.why}.`);
      } else {
        print(`${indent}${w.id}: ${w.why}.`);
      }
      if (entry.from) print(`${indent}    (given its id as one of the units ${entry.from} may be)`);
    }
  };
  show(found, "");
  for (const other of inCheckouts) {
    print(checkoutLine(other.project));
    show(other.lines, "  ");
  }
  return 0;
}

/** `sieve units <file>`: the file's units now, with their ids. */
function unitsCommand(project: string, env: NodeJS.ProcessEnv, config: Config, file: string, print: Print): number {
  const path = projectPath(project, resolve(process.cwd(), file)) ?? projectPath(project, file);
  if (!path) {
    print(`sieve units: ${file} is not in the project (${project}).`);
    return 1;
  }
  const full = resolve(project, path);
  if (!existsSync(full)) {
    print(`sieve units: ${path} doesn't exist.`);
    return 1;
  }
  const map = atlasMap(project, env, config, print);
  if (!map) return 1;
  if (!languageOf(path)) print(`${path}: SemAtlas reads TypeScript, JavaScript and Python into units; this file has only a file-level id.`);
  const { units, matched } = unitsHere(map, path, readFileSync(full, "utf8"));
  if (matched === "name") print(`(${path} has changed since SemAtlas's map last saw it: its units are matched to ids by name, and a new one has none yet.)`);
  for (const u of units) print(`  ${u.ids.length ? u.ids.join(", ") : "(no id yet)"}  ${u.kind} ${u.name}  lines ${u.span[0]}-${u.span[1]}`);
  const own = Object.entries(map.ids).find(([, e]) => e.kind === "file" && e.status === "unit" && e.path === path)?.[0];
  print(`sieve units: ${units.length} ${units.length === 1 ? "unit" : "units"} in ${path}${own ? `; the file's own id is ${own}` : ""}.`);
  return 0;
}

/** `sieve governs <unit | id | file[:line]>`: what governs code, and where its lines came from. */
function governsCommand(project: string, env: NodeJS.ProcessEnv, config: Config, query: string, print: Print): number {
  const map = atlasMap(project, env, config, print);
  if (!map) return 1;
  const root = stateRoot(project, config.settings.state_dir, env);
  const lines = governs(config, project, root, map, query);
  for (const line of lines) print(line);
  return lines.length === 1 && lines[0]?.startsWith("No unit") ? 1 : 0;
}

/** `sieve atlas correct | corrections | eval`: SemAtlas's corrections, and its score on the labelled cases. */
function atlasCommand(project: string, env: NodeJS.ProcessEnv, config: Config, words: string[], args: string[], print: Print): number {
  const root = stateRoot(project, config.settings.state_dir, env);
  const [what, kind, a, b] = words;
  if (what === "eval") {
    const result = runEval(project);
    for (const w of result.wrong) print(`✗ ${w.id} (${w.source}): expected ${w.expected}, got ${w.got}`);
    for (const u of result.unavailable) print(`- ${u.id}: not available (${u.why})`);
    const run = result.cases - result.unavailable.length;
    print(`sieve atlas eval: ${result.right.length} of ${run} cases right${result.unavailable.length ? `, ${result.unavailable.length} not available here` : ""}.`);
    return result.wrong.length ? 1 : 0;
  }
  if (what === "corrections") {
    let list: Correction[];
    try {
      list = corrections(root);
    } catch (error) {
      print(`sieve atlas: ${(error as Error).message}`);
      return 1;
    }
    for (const c of list) {
      const said = c.kind === "is" ? `${c.code} is ${c.unit}` : c.kind === "lost" ? `${c.code} is lost` : `${c.code} unlinked from ${c.item ?? c.change}`;
      print(`${c.id} ${c.at} by ${c.who}: ${said}: ${c.why}`);
    }
    print(`sieve atlas: ${list.length} ${list.length === 1 ? "correction" : "corrections"} on record.`);
    return 0;
  }
  if (what !== "correct" || !kind || !a) return (print(USAGE), 2);
  const whyAt = args.indexOf("--why");
  const why = whyAt >= 0 ? (args[whyAt + 1] ?? "") : "";
  const whoAt = args.indexOf("--who");
  const who = whoAt >= 0 ? (args[whoAt + 1] ?? "") : env.SIEVE_WHO || env.USERNAME || env.USER || "unknown";
  if (!why.trim()) {
    print("sieve atlas correct: say why with --why (a correction is recorded with who made it, why and when).");
    return 2;
  }
  const repo = findRepo(project, root);
  if (!repo) {
    print(`sieve atlas: ${project} is not in a git repository.`);
    return 1;
  }
  try {
    let made: Correction;
    if (kind === "is" && b) made = correct(project, root, repo, { who, why, kind: "is", code: a, unit: b });
    else if (kind === "lost") made = correct(project, root, repo, { who, why, kind: "lost", code: a });
    else if (kind === "unlink" && b) made = correct(project, root, repo, { who, why, kind: "unlink", code: a, ...(/^[a-z]-[0-9a-f]{8}$/.test(b) ? { item: b } : { change: b }) });
    else return (print(USAGE), 2);
    print(`sieve atlas: recorded ${made.id} (${made.kind} ${made.code}, by ${made.who}). Later answers respect it.`);
    return 0;
  } catch (error) {
    print(`sieve atlas: ${(error as Error).message}`);
    return 1;
  }
}

function linkLine(link: CommitLink): string {
  const items = link.items.map((i) => `${itemLabel(i)}: ${i.text}`).join("; ") || "no approved item";
  return `commit ${link.commit} ${link.subject}\n    files: ${link.files.join(", ")}\n    -> ${items}`;
}

/** The recorded changes with their items, or with --item those for one approved item, with diffs and commits. */
function changes(project: string, env: NodeJS.ProcessEnv, config: Config, item: string | undefined, print: Print): number {
  const root = stateRoot(project, config.settings.state_dir, env);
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
  // A command that changed nothing Sieve covers is counted, not listed; one that named paths it can't see is listed.
  const unseen = all.filter((c) => c.coverage === "unseen").length;
  for (const change of all) {
    if (change.coverage === "unseen") continue;
    print(change.note ? `${change.at}  ${change.tool ? `${change.tool}  ${change.input ?? ""}: ` : ""}${change.note}` : changeLine(change));
  }
  const links = readLinks(root);
  for (const link of links) print(linkLine(link));
  const count = all.filter((c) => !c.note).length;
  print(
    `sieve changes: ${count} ${count === 1 ? "change" : "changes"}, ${links.length} ${links.length === 1 ? "commit" : "commits"} linked${unseen ? `; ${unseen} ${unseen === 1 ? "command" : "commands"} changed nothing Sieve records` : ""}. Diffs for one item: sieve changes --item <number or words>.`,
  );
  return 0;
}

/** What Sieve's snapshot store holds and what the records say they put there; --clean removes what nothing needs. */
function store(project: string, env: NodeJS.ProcessEnv, config: Config, args: string[], print: Print): number {
  const root = stateRoot(project, config.settings.state_dir, env);
  const size = storeSize(root);
  const changes = readChanges(root);
  const stored = changes.reduce((n, c) => n + (c.stored ?? []).reduce((m, s) => m + s.bytes, 0), 0);
  const left = changes.flatMap((c) => c.left_out ?? []);
  print(`Sieve's snapshot store (${resolve(root, "snapshots", "objects")}): ${size.objects} objects, ${size.bytes} bytes. The recorded changes put ${stored} bytes of new content there, and left ${left.length} binary file${left.length === 1 ? "" : "s"} out (${left.reduce((n, l) => n + l.bytes, 0)} bytes not kept).`);
  if (!args.includes("--clean")) {
    print("sieve store --clean removes what nothing needs any more (the trees of recorded changes: each change's line keeps its files and whole diff).");
    return 0;
  }
  try {
    const got = cleanStore(project, root);
    print(`sieve store: removed ${got.objects} objects (${got.bytes} bytes); kept ${got.kept} that the snapshot indexes, SemAtlas's maps and calls waiting for their result still need.`);
    return 0;
  } catch (error) {
    print(`sieve store: nothing removed. ${(error as Error).message}`);
    return 1;
  }
}

/** The Rules bucket, refreshed from the rule files, listed by file. */
function rules(project: string, env: NodeJS.ProcessEnv, config: Config, print: Print): number {
  const home = env.HOME || env.USERPROFILE || homedir();
  const root = stateRoot(project, config.settings.state_dir, env);
  const result = refreshRules(project, home, root, new Date().toISOString(), config);
  let file = "";
  for (const rule of result.rules) {
    if (rule.file !== file) {
      file = rule.file;
      print(file);
    }
    // Each line's kind, when it applies, and what enforces it (S12, S35): a rule nothing enforces says so.
    const how =
      rule.kind === "rule"
        ? ` (${rule.applies && rule.applies !== "always" ? `applies ${rule.applies}; ` : ""}${rule.enforced.length ? `enforced by ${rule.enforced.join(", ")}` : "not enforced"})`
        : ` (${rule.kind})`;
    print(`  ${rule.line}  ${rule.section ? `[${rule.section}] ` : ""}${rule.text}${how}`);
  }
  const files = new Set(result.rules.map((r) => r.file)).size;
  const rulesOnly = result.rules.filter((r) => r.kind === "rule");
  const unenforced = rulesOnly.filter((r) => !r.enforced.length).length;
  print(
    `sieve rules: ${result.rules.length} ${result.rules.length === 1 ? "line" : "lines"} in ${files} ${files === 1 ? "file" : "files"}: ${rulesOnly.length} ${rulesOnly.length === 1 ? "rule" : "rules"}, ${unenforced} not enforced by any part of Sieve; ${result.rules.length - rulesOnly.length} pointers or facts.`,
  );
  return 0;
}

/**
 * `sieve skills`: the Skills bucket, refreshed, each skill on or off here, and what happened with it. `sieve skills
 * on|off <name>` switches one for this repo (the repo's layer, checked first).
 */
function skills(project: string, env: NodeJS.ProcessEnv, config: Config, words: string[], print: Print): number {
  const [sub, name] = words;
  if (sub === "on" || sub === "off") {
    if (!name) {
      print(USAGE);
      return 2;
    }
    const result = writeSkillSwitch(project, env, name, sub === "on", checkConfig);
    if (result.problems.length) {
      for (const problem of result.problems) print(`✗ ${problem}`);
      print(`sieve skills: nothing changed in ${result.file}.`);
      return 1;
    }
    print(`sieve skills: ${name} is now ${sub} in this repo (${result.file}). Run sieve install so Claude Code's own settings follow.`);
    return 0;
  }
  if (sub !== undefined) {
    print(USAGE);
    return 2;
  }
  const home = env.HOME || env.USERPROFILE || homedir();
  const root = stateRoot(project, config.settings.state_dir, env);
  const found = refreshSkills(project, home, root, new Date().toISOString()).skills;
  const settings = skillSettings(config);
  const stats = skillStats(root);
  const count = (n: string) => {
    const c = stats.skills[n];
    return c ? `suggested ${c.suggested}, used ${c.used}, ignored ${c.ignored}, stopped ${c.stopped}` : "";
  };
  for (const s of found) {
    const on = skillAllowed(config, s.name, found);
    const counted = count(s.name);
    print(`${on ? "on " : "off"}  ${s.name}  (${s.source}${s.model_invocable ? "" : ", only when typed"})${counted ? `  ${counted}` : ""}`);
    if (s.description) print(`       ${s.description}`);
  }
  // Skills recorded that aren't in the bucket (built into Claude Code, or since removed).
  for (const n of Object.keys(stats.skills).filter((n) => !found.some((s) => s.name === n))) {
    print(`${skillAllowed(config, n, found) ? "on " : "off"}  ${n}  (not found in any skill folder)  ${count(n)}`);
  }
  const t = stats.turns;
  if (t.all) {
    print(
      `Turns: ${t.all}, ${t.with_skill} with a skill used (${t.problems_with_skill} problems or corrections), ${t.without_skill} without (${t.problems_without_skill})` +
        `${t.problems_unplaced ? `; ${t.problems_unplaced} not placed in a turn` : ""}.`,
    );
    for (const [n, c] of Object.entries(stats.skills).filter(([, c]) => c.turns_used)) {
      print(`  ${n}: used in ${c.turns_used} turns (${c.problems_when_used} problems or corrections); other turns ${c.turns_not} (${c.problems_when_not}).`);
    }
    print(stats.note);
  }
  const allowed = found.filter((s) => skillAllowed(config, s.name, found)).length;
  const mode = settings.mode === "only" ? "only those listed" : "all except those listed";
  print(`sieve skills: ${found.length} ${found.length === 1 ? "skill" : "skills"}, ${allowed} allowed here (${mode})${settings.enabled ? "" : "; skills are switched off in settings, so nothing is stopped or suggested"}.`);
  return 0;
}

/**
 * `sieve extensions`: every extension Sieve knows here, on or off. `sieve extensions on|off <name>` switches one in the
 * repo's layer (checked first) and installs the hooks at once, since an extension can add events of its own.
 */
function extensions(project: string, env: NodeJS.ProcessEnv, words: string[], print: Print): number {
  const [sub, name] = words;
  if (sub === "on" || sub === "off") {
    if (!name) {
      print(USAGE);
      return 2;
    }
    const result = writeExtensionSwitch(project, env, name, sub === "on", checkConfig);
    if (result.problems.length) {
      for (const problem of result.problems) print(`✗ ${problem}`);
      print(`sieve extensions: nothing changed in ${result.file}.`);
      return 1;
    }
    print(`sieve extensions: ${name} is now ${sub} in this repo (${result.file}).`);
    let config: Config;
    try {
      config = loadConfig(project, env);
    } catch (error) {
      print(`sieve: ${(error as Error).message}`);
      return 1;
    }
    return install(project, env, config, print);
  }
  if (sub !== undefined) {
    print(USAGE);
    return 2;
  }
  const found = findExtensions(project, env);
  for (const e of found) {
    const how = e.source === "shipped" ? "ships with Sieve" : e.source === "path" ? e.dir : "not found";
    print(`${e.enabled ? "on " : "off"}  ${e.name}  ${e.what}  (${how}${e.switchedBy ? `; switched in ${e.switchedBy}` : ""})`);
    const words = Object.keys(e.manifest?.commands ?? {});
    if (words.length) print(`       commands: ${words.join(", ")}${e.enabled ? "" : " (while on)"}`);
    for (const problem of e.problems) print(`       ✗ ${problem}`);
  }
  const on = found.filter((e) => e.enabled).length;
  print(`sieve extensions: ${found.length} ${found.length === 1 ? "extension" : "extensions"}, ${on} on here.`);
  return 0;
}

/** The app's default port: any free one would do; a fixed one keeps the address the same between runs. */
const APP_PORT = 7341;
/** The apps this process started (the command keeps running while one is open). */
export const openApps: { url: string; close: () => Promise<void> }[] = [];
/** Set in the child that serves the app; the command itself supervises it (supervise.ts). */
const SERVE = "SIEVE_APP_SERVE";
/** How often the supervisor reads the build's stamp: a stat or two of small files, so often costs nothing. */
const BUILD_POLL_MS = 2000;

/**
 * A stamp of the build the app runs: the sealed build's pointer that `npm run build` switches once all three packages
 * are compiled (from Sieve's source), else, for installed packages, when their built entry files were last written.
 */
export function buildStamp(): string {
  const require = createRequire(import.meta.url);
  const core = dirname(dirname(require.resolve("sieve-core")));
  const pointer = join(core, ".dist-current");
  if (existsSync(pointer)) return readFileSync(pointer, "utf8");
  return [require.resolve("sieve-core"), require.resolve("sieve-app"), fileURLToPath(import.meta.url)]
    .map((file) => `${file}@${statSync(file).mtimeMs}`)
    .join("|");
}

async function app(project: string, env: NodeJS.ProcessEnv, portText: string | undefined, print: Print): Promise<number> {
  const port = portText === undefined ? APP_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    print(`sieve app: --port must be a whole number from 0 to 65535, not "${portText}".`);
    return 2;
  }
  // The child says what went wrong in its own words (already "sieve app: ..."); the supervisor passes them on.
  const inUse = (e: Error) =>
    (e as NodeJS.ErrnoException).code === "EADDRINUSE"
      ? `sieve app: port ${port} is in use; choose another with --port.`
      : e.message.startsWith("sieve app:") ? e.message : `sieve app: ${e.message}`;
  if (env[SERVE] === "1") {
    // The child: serve, tell the supervisor where, and stop when it goes.
    try {
      const started = await startApp({ project, env, port });
      openApps.push(started);
      const at = Number(new URL(started.url).port);
      process.send?.({ url: started.url, port: at });
      process.once("disconnect", () => void started.close().then(() => process.exit(0)));
      return 0;
    } catch (error) {
      print(inUse(error as Error));
      return 1;
    }
  }
  try {
    // The built command, also when this runs from source (tests): src/../dist and dist/../dist are both dist.
    const script = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist", "sieve.js");
    const started = await supervise({
      script,
      args: ["app", "--project", project],
      env: { ...env, [SERVE]: "1" },
      port,
      stamp: buildStamp,
      interval: BUILD_POLL_MS,
      print,
    });
    openApps.push(started);
    print(`sieve app: Sieve for ${project} at ${started.url} (this machine only); it starts again on each new build. Stop it with Ctrl+C.`);
    return 0;
  } catch (error) {
    print(inUse(error as Error));
    return 1;
  }
}

/** A word Sieve doesn't know: a switched-on extension's own command (extension.json `commands`), else the usage. */
async function extensionWord(project: string, env: NodeJS.ProcessEnv, word: string, args: string[], print: Print): Promise<number> {
  let config: Config;
  try {
    config = loadConfig(project, env);
  } catch {
    print(USAGE);
    return 2;
  }
  try {
    const found = await extensionCommand(config, word);
    if (!found) {
      print(USAGE);
      return 2;
    }
    const root = stateRoot(project, config.settings.state_dir, env);
    return await found.run(args, { project, root, config, print });
  } catch (error) {
    print(`sieve ${word}: ${(error as Error).message}`);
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
  const words = args.filter((a, i) => !a.startsWith("--") && !["--project", "--remote", "--port", "--item", "--why", "--who", "--by"].includes(args[i - 1] ?? ""));
  const [command, prefix = ""] = words;
  if (command === "app") return app(project, env, portAt >= 0 ? (args[portAt + 1] ?? "") : undefined, print);
  if (command === "setup") {
    return setup(project, env, words.slice(1), remotes, print, probe).catch((error: Error) => {
      print(`sieve setup: ${error.message}`);
      return 1;
    });
  }
  if (command === "subscribe" || command === "unsubscribe" || command === "subscriptions") {
    // The command checks what is asked; Sieve's hook records it (PostToolUse) with the session and agent Claude Code
    // names, never from the agent's own words (subscriptions.ts, G5).
    let config: Config;
    try {
      config = loadConfig(project, env);
    } catch (error) {
      print(`sieve: ${(error as Error).message}`);
      return 1;
    }
    const root = stateRoot(project, config.settings.state_dir, env);
    if (command === "subscriptions") {
      const list = allSubscriptions(root);
      if (!list.length) print("sieve subscriptions: none.");
      for (const s of list) print(`${s.id} ${s.status}: when ${s.when}${s.path ? ` ${s.path}` : ""}, bring ${s.bring.join(", ")} (session ${s.session.slice(0, 8)}, agent ${s.agent}, ${s.at.slice(0, 16)}; fired ${s.fired?.length ?? 0}): ${s.why}`);
      return 0;
    }
    if (!subscriptionsOn(config)) return (print(`sieve ${command}: subscriptions are off here (settings subscriptions.enabled); nothing recorded.`), 1);
    const own = args.filter((a, i) => a !== "--project" && args[i - 1] !== "--project");
    const asked = parseSubscription(own.slice(own.indexOf(command)));
    if ("error" in asked) return (print(`sieve ${command}: ${asked.error}`), 2);
    if (asked.kind === "unsubscribe") return (print(`sieve unsubscribe: Sieve's hook retires ${asked.id} if it is yours.`), 0);
    const gone = missingRecords(root, asked.bring);
    if (gone.length) return (print(`sieve subscribe: ${gone.join(", ")} isn't a record Sieve can give (not in the buckets, or marked unsure).`), 1);
    print(`sieve subscribe: checked; Sieve's hook records it for this session and agent and tells you its id.`);
    return 0;
  }
  if (!["test", "install", "check", "explain", "rules", "skills", "extensions", "changes", "where", "units", "governs", "atlas", "commitment", "problem", "tie-old", "store"].includes(command ?? "")) {
    if (!command) return (print(USAGE), 2);
    // An extension's command gets everything after its word, its own flags included; only --project is Sieve's.
    const own = args.filter((a, i) => a !== "--project" && args[i - 1] !== "--project");
    return extensionWord(project, env, command, own.slice(own.indexOf(command) + 1), print);
  }
  if (command === "check" && !args.includes("--records")) return check(project, env, print);
  if (command === "extensions") return extensions(project, env, words.slice(1), print);
  let config: Config;
  try {
    config = loadConfig(project, env);
  } catch (error) {
    print(`sieve: ${(error as Error).message}`);
    return 1;
  }
  if (command === "check") return recordsCheck(project, env, config, args, print);
  if (command === "store") return store(project, env, config, args, print);
  if (command === "tie-old") {
    const root = stateRoot(project, config.settings.state_dir, env);
    // First the records written before pulls were marked: a pull is tied to nothing, and no commit carries it.
    const fixed = repairPulls(root, homeProject(project));
    const s = (n: number) => (n === 1 ? "" : "s");
    print(`sieve tie-old: ${fixed.pulls} change${s(fixed.pulls)} marked as pulls (commits made elsewhere coming in, no one's work), ${fixed.partly} change${s(fixed.partly)} partly a pull (the files that came in taken off its work), and ${fixed.dropped} change${s(fixed.dropped)} taken off commits that carried them though they are pulls or were made in another checkout; ${fixed.added} change${s(fixed.added)} added to merge commits' records that missed them; ${fixed.withdrawn} earlier repair${s(fixed.withdrawn)} withdrawn (no longer found).`);
    const got = tieOld(config, root, project);
    print(`sieve tie-old: tied ${got.changes} change${got.changes === 1 ? "" : "s"} of ${got.commits} old commit${got.commits === 1 ? "" : "s"} to what their messages name, and took ${got.untied} old silent tie${got.untied === 1 ? "" : "s"} to a read-back's only item off changes no commit carried. What no message names stays untied: sieve check --records lists it.`);
    if (config.settings.atlas?.enabled) {
      // A pull writes no one's lines: the line record of every checkout's map loses what it still credits to one.
      const pulls = pullChanges(root);
      const untagged = untagPulls(root, pulls);
      print(`sieve tie-old: ${untagged} line${untagged === 1 ? "" : "s"} of ${pulls.size} pull${pulls.size === 1 ? "" : "s"} taken off SemAtlas's line record (a pull is no one's work).`);
      const relinked = relinkTied(root);
      print(`sieve tie-old: ${relinked} tied change${relinked === 1 ? "'s" : "s'"} missing SemAtlas links restored.`);
      // Lines that came in from another checkout before origins were carried across take them back from its map.
      const repo = findRepo(project, root);
      const back = repo ? restoreOrigins(project, root, repo, mergedChanges(root, project), pulls) : 0;
      print(`sieve tie-old: ${back} line${back === 1 ? "" : "s"} given back the origin another checkout's map keeps for them (work that came in before origins were carried across).`);
    }
    // Decisions in the agent's words take the changes of the turn they were said in, read from each session's transcript.
    const turns = linkTurnWork(root, transcriptsFor(root, env), project);
    print(`sieve tie-old: ${turns.placed} decision${turns.placed === 1 ? "" : "s"} placed in the turn ${turns.placed === 1 ? "it was" : "they were"} said in, ${turns.withWork} of them with recorded changes (their diffs and code).`);
    return 0;
  }
  if (command === "commitment" || command === "problem") {
    const text = words.slice(2).join(" ").trim();
    // A fault recorded as a problem is settled the same way, as fixed (p-665beda8).
    if (command === "problem" && (words[1] !== "fixed" || !/^p-[0-9a-f]{8}$/.test(text))) return (print(USAGE), 2);
    if (words[1] === "done" || command === "problem") {
      const byAt = args.indexOf("--by");
      const by = byAt >= 0 ? (args[byAt + 1] ?? "") : "";
      if (!text || !by) return (print(USAGE), 2);
      // The judge checks the work named is this commitment's (p-608b5901), through the local cliproxy as every call.
      return settleChecked(config, stateRoot(project, config.settings.state_dir, env), homeProject(project), text, by, { deadlineMs: 60_000, home: env.HOME || env.USERPROFILE || homedir() }).then((got) => {
        if (!got.ok) {
          print(`sieve ${command}: ${text} not settled: ${got.why}.`);
          return 1;
        }
        print(`sieve ${command}: settled ${text} as ${text.startsWith("p-") ? "fixed" : "completed"}, by ${got.evidence}.`);
        return 0;
      });
    }
    if (words[1] !== "add" || !text) return (print(USAGE), 2);
    // Filed under the Claude Code session it runs in (CLAUDE_CODE_SESSION_ID, set in its shell calls: measured
    // 2026-11-26), so that session's end-of-turn check counts it as its own work; "sieve-cli" from a terminal.
    const id = addCommitment(stateRoot(project, config.settings.state_dir, env), text, undefined, env.CLAUDE_CODE_SESSION_ID || "sieve-cli");
    print(`sieve commitment: filed ${id} as an open commitment (Commitments & Tasks): ${text}`);
    return 0;
  }
  if (command === "explain") return explain(config, prefix, print);
  if (command === "rules") return rules(project, env, config, print);
  if (command === "skills") return skills(project, env, config, words.slice(1), print);
  if (command === "atlas") return atlasCommand(project, env, config, words.slice(1), args, print);
  if (command === "where" || command === "units" || command === "governs") {
    const arg = words.slice(1).join(" ");
    if (!arg) {
      print(USAGE);
      return 2;
    }
    if (command === "governs") return governsCommand(project, env, config, arg, print);
    return command === "where" ? whereCommand(project, env, config, arg, print) : unitsCommand(project, env, config, arg, print);
  }
  if (command === "changes") {
    if (item === "") {
      print(USAGE);
      return 2;
    }
    return changes(project, env, config, item, print);
  }
  return command === "test" ? test(config, print) : install(project, env, config, print);
}

if (startedDirectly(import.meta.url, process.argv[1])) {
  void Promise.resolve(run(process.argv.slice(2), process.env, (line) => console.log(line))).then((code) => {
    process.exitCode = code;
  });
}
