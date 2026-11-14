// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0117 TST-0114
// Shared support for the runner's tests (TST-0114): a runner over an adapter, stopped after its test before the
// adapter closes; the log lines it wrote; a signed-in user; and the jobs table read through a second connection.

import { randomBytes } from "node:crypto";
import type { Storage } from "@evo-auth/core";
import { createJobRunner, type JobRunner } from "../../src/jobs/runner.js";
import type { SqliteAdapter } from "../../src/storage/adapter.js";
import { closeAfter, context, secondConnection } from "../storage/support.js";

export interface TestRunner {
  readonly runner: JobRunner;
  /** The events the runner logged, in order. */
  readonly events: string[];
  /** How many times the runner reported a lost lease. */
  readonly lost: () => number;
}

/** A runner over `adapter` with the default settings, stopped after the test (before the adapter is closed). */
export function runnerOver(adapter: SqliteAdapter): TestRunner {
  const events: string[] = [];
  let lost = 0;
  const runner = createJobRunner({
    storage: adapter,
    context: context(),
    logger: (event, code) => {
      events.push(code === undefined ? event : `${event} ${code}`);
    },
    onLeaseLost: () => {
      lost += 1;
    },
  });
  closeAfter({ close: () => runner.stop() });
  return { runner, events, lost: () => lost };
}

/** Signs a new user in with one account and one session; returns the user's id. */
export async function signedInUser(storage: Storage): Promise<string> {
  const providerUserId = randomBytes(6).toString("hex");
  const profile = { provider: "github", providerUserId, login: `u${providerUserId}`, displayName: "Tester", avatarUrl: null };
  const outcome = await storage.completeSignIn(profile, `subject-${providerUserId}`, "agent", null, randomBytes(16).toString("base64url"), "nonce-hash");
  if (outcome.outcome !== "signed_in") throw new Error(`test: the sign-in answered ${outcome.outcome}`);
  return outcome.userId;
}

export interface JobRow {
  readonly id: string;
  readonly runAt: number;
  readonly operation: string;
  readonly attempts: number;
}

/** The jobs table as another connection reads it, earliest due first. */
export function jobRows(path: string): JobRow[] {
  return secondConnection(path)
    .all(`SELECT "id", "runAt", "job", "attempts" FROM "jobs" ORDER BY "runAt", "seq"`, [])
    .map((row) => ({
      id: row["id"] as string,
      runAt: row["runAt"] as number,
      operation: (JSON.parse(row["job"] as string) as { operation: string }).operation,
      attempts: row["attempts"] as number,
    }));
}

/** How many jobs of each operation are pending. */
export function jobCounts(path: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of jobRows(path)) counts[row.operation] = (counts[row.operation] ?? 0) + 1;
  return counts;
}

/** Counts the rows of `table` (an identifier from the tests themselves) matching `where`. */
export function countRows(path: string, table: string, where = "1", values: readonly string[] = []): number {
  return Number(secondConnection(path).get(`SELECT count(*) AS "n" FROM "${table}" WHERE ${where}`, values)?.["n"]);
}
