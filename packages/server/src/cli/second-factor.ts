// SPDX-License-Identifier: MIT
// evo-auth-server second-factor reseal (REQ-0212, ARC-0145; review 20 section 4 as section 10 replaces it): while
// EVO_AUTH_SECOND_FACTOR_KEY is replaced, it seals every second factor's values that are still under the previous key
// again under the current one. It runs in-process, with the server's own environment and database file: core's
// resealSecondFactors opens and seals here, and the storage operations readSecondFactorPage and resealSecondFactor
// (a compare-and-set) read and write sealed text only, so a reseal never undoes a backup code used or an authenticator
// replaced at the same moment. Like the other commands it takes no lease and runs while the server runs.
//
// It prints three counts, then the user ids counted in K and what to do with them, then any rows whose backup codes are
// still in the old format (review 20 section 12 B7), and exits 1 while M, K or those are above 0, so it is run until it
// reports 0 and 0. It refuses without EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS, naming it. Nothing it
// prints holds a key, a secret, a code or a sealed value: counts, variable names and user ids only.

import { type AuthSecrets, fromEnv, resealSecondFactors } from "@evo-auth/core";

/** What core's resealSecondFactors answers; core exports the function only, so the type is taken from it. */
type ResealSecondFactorsResult = Awaited<ReturnType<typeof resealSecondFactors>>;
import { openExistingDatabase, operationContext, validatedConfig } from "./context.js";
import type { CliIo } from "./main.js";
import { loadServerOptions } from "./options.js";
import { Refusal } from "./refusal.js";

/** The rows one page read takes: a local file answers quickly, and a page bounds what is held in memory at once. */
export const RESEAL_PAGE_SIZE = 200;

/** A SecretsError's issues as one refusal, by variable and problem, never by value; anything else is rethrown. */
function refusalOf(error: unknown): Refusal {
  const issues = (error as { readonly issues?: unknown } | null)?.issues;
  if (!Array.isArray(issues)) throw error;
  const lines = (issues as readonly { readonly variable: string; readonly problem: string }[]).map(({ variable, problem }) => `${variable} ${problem}`);
  return new Refusal(`second-factor reseal refused: ${lines.join("; ")}.`);
}

/** Runs second-factor reseal; true when it reports 0 and 0 (exit 0), false otherwise (exit 1). */
export async function secondFactorResealCommand(io: CliIo, optionsFile: string | undefined): Promise<boolean> {
  const loaded = await loadServerOptions(io.cwd, optionsFile);
  const config = validatedConfig(loaded);
  let secrets: AuthSecrets;
  try {
    secrets = fromEnv(io.env, "auth");
  } catch (error) {
    throw refusalOf(error);
  }
  const adapter = openExistingDatabase(loaded, "second-factor reseal");
  try {
    const storage = adapter.operations(operationContext(loaded, adapter));
    let result: ResealSecondFactorsResult;
    try {
      result = await resealSecondFactors(config, secrets, {
        readPage: (after) => storage.readSecondFactorPage(after, RESEAL_PAGE_SIZE),
        reseal: (userId, kind, expected, next) => storage.resealSecondFactor(userId, kind, expected, next),
      });
    } catch (error) {
      throw refusalOf(error);
    }
    return printResealReport(io, result);
  } finally {
    await adapter.close();
  }
}

/**
 * Prints a run's three counts, the user ids counted in K, the rows whose backup codes are in the old format (which no key
 * opens and the reseal leaves under the previous key) and what to do next; true at 0 and 0 with no such row.
 */
export function printResealReport(io: Pick<CliIo, "out">, result: ResealSecondFactorsResult): boolean {
  const { resealed, stillPrevious, neither, oldFormat } = result;
  io.out(`Resealed: ${resealed}`);
  io.out(`Still under the previous key: ${stillPrevious}`);
  io.out(`Open under neither key: ${neither.length}`);
  if (neither.length > 0) {
    io.out(
      "These users' second factors were sealed under a third, older key, which neither key opens. Remove each with evo-auth-server users second-factor remove <id>; they then set it up again:",
    );
    for (const userId of neither) io.out(`  ${userId}`);
  }
  if (oldFormat.length > 0) {
    io.out(`Backup codes in the old format: ${oldFormat.length} (the person makes new codes, or the factor is removed)`);
    for (const userId of oldFormat) io.out(`  ${userId}`);
  }
  if (stillPrevious > 0) io.out("Some rows changed while they were resealed: run the command again.");
  const done = stillPrevious === 0 && neither.length === 0 && oldFormat.length === 0;
  if (done) io.out("Nothing is left under the previous key: remove EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS and restart the server.");
  return done;
}
