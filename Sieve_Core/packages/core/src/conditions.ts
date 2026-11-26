/**
 * The conditions a record can name that Sieve observes itself (research #564 §3.4; owner, 2026-11-26, r-f5f9829f): a
 * file or glob edited by an edit tool, a commit, and a test or build run's outcome. The reading pass records one on a
 * commitment or decision that states it ("before committing", "once the build passes", "when src/db.ts is changed"),
 * and Sieve brings that record back when it happens (subscriptions.ts). No agent chooses: the record carries it.
 */
export const WHENS = ["edit", "commit", "tests_pass", "tests_fail", "build_pass", "build_fail"] as const;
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
