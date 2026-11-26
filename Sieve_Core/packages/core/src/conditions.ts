/**
 * The conditions a record can name that Sieve observes itself (research #564 §3.4; owner, 2026-11-26, r-f5f9829f): a
 * file or glob edited by an edit tool, a commit, and a test or build run's outcome. The reading pass records one on a
 * commitment or decision that states it ("before committing", "once the build passes", "when src/db.ts is changed"),
 * and Sieve brings that record back when it happens (subscriptions.ts). No agent chooses: the record carries it.
 */
import type { Config } from "./config.js";

/**
 * The E3b experiment (research #564 §5.3, alternatives 1 and 2; owner, 2026-11-26, c-6328c05c): settings
 * subscriptions.experiment, off by default and never on in real use. facts_problems: facts and problem records carry
 * conditions too (the reading pass records them, reading.ts); words: a firing gives the record's whole words, never a
 * pointer (§5.3.4); stop_once: the first call a record's condition names is stopped once with the words, so they are in
 * front of the agent before it acts (§5.3.1); prompt: the owner's message naming a file, folder or record id a condition
 * names brings the words with the message, before planning (subscriptions.ts). Each only adds: nothing Sieve must
 * deliver changes.
 */
export interface Experiment {
  facts_problems: boolean;
  words: boolean;
  stop_once: boolean;
  prompt: boolean;
}
export const OFF: Experiment = { facts_problems: false, words: false, stop_once: false, prompt: false };

export function experiment(config: Config): Experiment {
  const e = (config.settings as { subscriptions?: { experiment?: Record<string, unknown> } }).subscriptions?.experiment;
  if (!e || typeof e !== "object") return OFF;
  return { facts_problems: e.facts_problems === true, words: e.words === true, stop_once: e.stop_once === true, prompt: e.prompt === true };
}

export const WHENS =["edit", "commit", "tests_pass", "tests_fail", "build_pass", "build_fail"] as const;
export type When = (typeof WHENS)[number];

export interface Condition {
  event: When;
  /** For edit: the file or glob, relative to the project. */
  path?: string;
}

/** A condition the reader gave, if it is one Sieve can observe; null otherwise (fail closed). */
export function parseWhen(raw: unknown): Condition | null {
  if (!raw || typeof raw !== "object") return null;
  const { event, path } = raw as { event?: unknown; path?: unknown };
  if (!WHENS.includes(event as When)) return null;
  if (event === "edit") {
    const p = typeof path === "string" ? path.trim().replace(/\\/g, "/").replace(/^\.\//, "") : "";
    // A path must name something in the project: not empty, not absolute, not outside it.
    if (!p || p.startsWith("/") || /^[a-z]:/i.test(p) || p.split("/").includes("..")) return null;
    return { event, path: p };
  }
  return { event: event as When };
}

/** The condition in words, for the line that brings the record back. */
export function describeWhen(c: Condition): string {
  const words: Record<When, string> = {
    edit: `an edit of ${c.path}`,
    commit: "a commit",
    tests_pass: "a test run that passes",
    tests_fail: "a test run that fails",
    build_pass: "a build that passes",
    build_fail: "a build that fails",
  };
  return words[c.event];
}
