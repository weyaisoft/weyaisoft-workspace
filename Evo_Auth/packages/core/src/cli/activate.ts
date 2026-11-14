// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0071 REQ-0074 ARC-0007 ARC-0012 ARC-0023 ARC-0031 IMP-0017 IMP-0042
// evo-auth keys activate <kid> (ARC-0023, ARC-0007): the second step of rotation, and the rollback. The kid must be
// the staged key's (EVO_AUTH_STAGED_SIGNING_KEY): a bare command is a usage error naming it, because after an
// activation the staged key is the previous one and a bare command would roll back by accident. It proves the staged
// and the current signing key as the secrets object's first use proves a signing key, refuses a staged key whose
// removeAfter has passed (its rollback window has closed), shows check's comparison of the public sets and asks the
// operator to confirm. Only on "yes" does it call the key module's activate(publicSet, stagedKey, retiringKid, now,
// times) and write the result: the staged key as EVO_AUTH_SIGNING_KEY, the new set through serializePublicSet (the
// retiring key with its removeAfter), and the previous signing key as EVO_AUTH_STAGED_SIGNING_KEY, so
// evo-auth keys activate <previous kid> rolls back until the retiring key's removeAfter. The file keeps the key file's
// guards and is replaced whole, so it is either the old file or the new one; it is re-read just before the write and
// left alone if it changed meanwhile.
//
// With --convex the Convex environment's EVO_AUTH_PUBLIC_KEYS must already list the staged key, as check shows it;
// otherwise activate refuses before asking. Setting the variable is the whole condition: a key added to it is picked
// up with no push. Once the file is written, --convex sets EVO_AUTH_SIGNING_KEY and EVO_AUTH_PUBLIC_KEYS on the
// deployment, each value on standard input; the staged key never goes to Convex. Either way it prints the rollback
// command and when its window closes. No key material is printed.

import {
  CONVEX_ORDER,
  EXIT_USAGE,
  Report,
  comparePublicSets,
  kidsOf,
  loadConfig,
  parseArgs,
  problemsOf,
  readEnvFile,
  readPrivateKey,
  secretValues,
  whenRemoved,
} from "./check.js";
import { convexCli, setOnConvex } from "./convex.js";
import {
  Refusal,
  STAGED_SIGNING_KEY_VARIABLE,
  guardKeyFile,
  readAssignments,
  readText,
  targetFile,
  withVariables,
  writeKeyFile,
} from "./key-file.js";
import type { CliIo } from "./main.js";
import { type Es256PrivateJwk, jwkThumbprintSync } from "../crypto/ecdsa.js";
import {
  PUBLIC_KEYS_VARIABLE,
  type PublicKeySet,
  SIGNING_KEY_VARIABLE,
  activate as activateKeys,
  isKeyLive,
  publicSetOf,
  serializePublicSet,
} from "../keys/index.js";
import { fromEnv } from "../secrets/index.js";

export const ACTIVATE_USAGE = "Usage: evo-auth keys activate <kid> [--file <file>] [--convex]";

/** The answer that confirms an activation; anything else, or no answer, changes nothing. */
export const CONFIRMATION = "yes";

/**
 * Where the operator's answer comes from. The command line reads one line from standard input; a caller that runs
 * the command in its own process may answer instead.
 */
export interface ActivateIo extends CliIo {
  readonly confirm?: (question: string) => Promise<string | null>;
}

/** One line from standard input, without its line ending, or null when input ends first. */
function readLine(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = process.stdin;
    let text = "";
    const finish = (line: string | null): void => {
      input.off("data", onData);
      input.off("end", onEnd);
      input.off("error", onEnd);
      input.pause();
      resolve(line);
    };
    const onData = (chunk: string): void => {
      text += chunk;
      const end = text.indexOf("\n");
      if (end !== -1) finish(text.slice(0, end).replace(/\r$/, ""));
    };
    const onEnd = (): void => finish(text === "" ? null : text);
    input.setEncoding("utf8");
    input.on("data", onData);
    input.on("end", onEnd);
    input.on("error", onEnd);
    input.resume();
  });
}

/** The text of a private key variable: the JWK's kty, crv, x, y and d as JSON. */
function privateKeyText(jwk: Readonly<Es256PrivateJwk>): string {
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d });
}

/** The recomputed kid of a private key variable's text, from its public members only, or null when it has none. */
function kidOfText(text: string | undefined): string | null {
  if (text === undefined) return null;
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    return jwkThumbprintSync({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
  } catch {
    return null;
  }
}

export async function activate(io: ActivateIo, args: readonly string[]): Promise<number> {
  const parsed = parseArgs(args, 1);
  if (typeof parsed === "string") {
    io.err(parsed);
    io.err(ACTIVATE_USAGE);
    return EXIT_USAGE;
  }
  const asked = parsed.positional[0];
  if (asked === undefined) {
    const { file, values } = readEnvFile(io.cwd, parsed.envFile);
    const kid = kidOfText(values.get(STAGED_SIGNING_KEY_VARIABLE));
    io.err(
      kid === null
        ? `keys activate needs the kid of the key to activate, and ${file.shown} holds no staged key (${STAGED_SIGNING_KEY_VARIABLE}) to activate. Run evo-auth keys rotate first.`
        : `keys activate needs the kid of the key to activate. The staged key in ${file.shown} is kid ${kid}: run evo-auth keys activate ${kid}`,
    );
    io.err(ACTIVATE_USAGE);
    return EXIT_USAGE;
  }
  const cli = parsed.convex ? convexCli(io.cwd) : null;
  const file = guardKeyFile(io.cwd, targetFile(io.cwd, parsed.envFile));
  const text = readText(file);
  const values = readAssignments(text, file);
  const shown = file.shown;
  const nothing = "Nothing was written.";

  const stagedText = values.get(STAGED_SIGNING_KEY_VARIABLE);
  if (stagedText === undefined) {
    throw new Refusal(`${shown} holds no staged key (${STAGED_SIGNING_KEY_VARIABLE}). Run evo-auth keys rotate first. ${nothing}`);
  }
  const signingText = values.get(SIGNING_KEY_VARIABLE);
  if (signingText === undefined) throw new Refusal(`${shown} holds no ${SIGNING_KEY_VARIABLE}. Run evo-auth keys generate first. ${nothing}`);
  const previous = await readPrivateKey(signingText);
  if ("problem" in previous) throw new Refusal(`${SIGNING_KEY_VARIABLE} in ${shown} ${previous.problem}. ${nothing}`);
  const retiringKid = previous.kid;
  const staged = await readPrivateKey(stagedText);
  if ("problem" in staged) throw new Refusal(`${STAGED_SIGNING_KEY_VARIABLE} in ${shown} ${staged.problem}. ${nothing}`);
  if (asked !== staged.kid) {
    throw new Refusal(
      `kid ${asked} is not the staged key in ${shown} (that is kid ${staged.kid}). keys activate makes the key in ${STAGED_SIGNING_KEY_VARIABLE} the signing key; to activate kid ${asked}, its private key must be there. ${nothing}`,
    );
  }

  const { config, problems } = await loadConfig(io.cwd);
  if (config === null) {
    for (const problem of problems) io.err(`${problem.subject}: ${problem.problem}`);
    throw new Refusal(`keys activate needs a valid evo-auth.config.ts for the retiring key's removeAfter. ${nothing}`);
  }
  let publicSet: PublicKeySet;
  try {
    publicSet = publicSetOf(fromEnv(Object.fromEntries(values), "render"));
  } catch (error) {
    throw new Refusal(`${shown} cannot be activated: ${problemsOf(error).map((p) => `${p.subject}: ${p.problem}`).join("; ")}. ${nothing}`);
  }
  const now = Math.floor(Date.now() / 1000);
  const stagedRecord = publicSet.find((record) => kidsOf([record])[0] === staged.kid);
  if (stagedRecord !== undefined && !isKeyLive(stagedRecord, now)) {
    throw new Refusal(
      `kid ${staged.kid} can no longer be activated: its rollback window closed at ${whenRemoved(stagedRecord.removeAfter!)}, its removeAfter. evo-auth keys rotate removes it and stages a new key. ${nothing}`,
    );
  }
  let result: ReturnType<typeof activateKeys>;
  try {
    result = activateKeys(publicSet, staged.jwk, retiringKid, now, config);
  } catch (error) {
    throw new Refusal(`${shown} cannot be activated: ${problemsOf(error).map((p) => `${p.subject}: ${p.problem}`).join("; ")}. ${nothing}`);
  }

  io.out(`Public key sets: activating kid ${staged.kid}, retiring kid ${retiringKid}.`);
  const report = new Report(io);
  const comparison = await comparePublicSets(report, {
    localKids: kidsOf(publicSet),
    localName: shown,
    config,
    convexCli: cli,
    cwd: io.cwd,
    hide: secretValues(values),
    stagedKid: staged.kid,
    print: io.err,
  });
  if (cli !== null) {
    const convex = comparison.convex;
    if (convex === null || "problem" in convex || !convex.kids.includes(staged.kid)) {
      throw new Refusal(
        `keys activate is refused: check does not show the staged key (kid ${staged.kid}) in the Convex deployment's ${PUBLIC_KEYS_VARIABLE}. Set ${PUBLIC_KEYS_VARIABLE} on Convex (evo-auth keys rotate --convex sets it), then run evo-auth check --convex until it lists kid ${staged.kid}. ${CONVEX_ORDER} ${nothing}`,
      );
    }
  }

  const question = `Make kid ${staged.kid} the signing key and retire kid ${retiringKid}? Type ${CONFIRMATION} to confirm:`;
  io.out(question);
  const answer = await (io.confirm ?? readLine)(question);
  if (answer?.trim() !== CONFIRMATION) throw new Refusal(`Not confirmed. ${nothing}`);

  if (readText(file) !== text) throw new Refusal(`${shown} changed while keys activate was waiting. ${nothing} Run the command again.`);
  const signingKey = privateKeyText(result.signingKey);
  const publicKeys = serializePublicSet(result.publicSet);
  writeKeyFile(
    file,
    withVariables(
      text,
      new Map([
        [SIGNING_KEY_VARIABLE, signingKey],
        [PUBLIC_KEYS_VARIABLE, publicKeys],
        [STAGED_SIGNING_KEY_VARIABLE, privateKeyText(previous.jwk)],
      ]),
    ),
  );
  const retiring = result.publicSet.find((record) => record.removeAfter !== undefined && kidsOf([record])[0] === retiringKid);
  const until = whenRemoved(retiring!.removeAfter!);
  const rollback = `To roll back: evo-auth keys activate ${retiringKid} (available until ${until})`;
  io.out(
    `Activated kid ${staged.kid} in ${shown} (mode 0600; on Windows the mode does not restrict access): it is now ${SIGNING_KEY_VARIABLE}. The previous signing key, kid ${retiringKid}, is kept as ${STAGED_SIGNING_KEY_VARIABLE} for a rollback and stays in ${PUBLIC_KEYS_VARIABLE} until ${until}.`,
  );
  if (cli === null) {
    io.out(`Set ${SIGNING_KEY_VARIABLE} and ${PUBLIC_KEYS_VARIABLE} from ${shown} where your deployments read them; values are not printed.`);
  } else {
    const failed = setOnConvex(
      cli,
      io.cwd,
      new Map([
        [PUBLIC_KEYS_VARIABLE, publicKeys],
        [SIGNING_KEY_VARIABLE, signingKey],
      ]),
      io.err,
    );
    if (failed.length > 0) {
      io.out(rollback);
      throw new Refusal(
        `${shown} is written, but ${failed.join(" and ")} could not be set on the Convex deployment. Fix the Convex error above, then set ${failed.length === 1 ? "it" : "them"} with npx convex env set NAME, giving the value from ${shown} on standard input.`,
      );
    }
    io.out(`Set ${PUBLIC_KEYS_VARIABLE} and ${SIGNING_KEY_VARIABLE} on the Convex deployment.`);
  }
  io.out(rollback);
  return 0;
}
