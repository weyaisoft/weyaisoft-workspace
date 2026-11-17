// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 ARC-0004 ARC-0023 ARC-0031 IMP-0017
// evo-auth init (ARC-0023): writes evo-auth.config.ts and .env.example, generates the master secret (32 random bytes
// as base64url, ARC-0031), the password pepper (the same, ARC-0098) and the second-factor key (the same, ARC-0111) into the key file, and prints the install command (REQ-0074): the registry form for the package manager it was run under, or with --from the release tarballs (review 21 A4). It
// checks everything first and refuses, changing nothing, when either file exists, the key file already assigns
// EVO_AUTH_SECRET or git does not confirm the key file is ignored. The secret is never printed. With --hub <url> the
// config enables the shared sign-in server, providers: [evoHub({ url })], and .env.example holds no provider variable
// (ARC-0054); a url evoHub() would refuse is one more refusal, found before anything is written. With --server
// (ARC-0067) it also writes the server options file, which imports the config it writes, and prints the install
// command for the server package in place of the Convex one; an options file that already exists is refused like the others.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  DEFAULT_ENV_FILE,
  Refusal,
  type TargetFile,
  exists,
  guardKeyFile,
  readAssignments,
  readText,
  targetFile,
  withVariables,
  writeKeyFile,
} from "./key-file.js";
import type { CliIo } from "./main.js";
import { CONFIG_FILE, ENV_EXAMPLE_FILE, SERVER_OPTIONS_FILE, configSkeleton, envExample, installCommand, ownVersion, serverOptions } from "./templates.js";
import { base64urlEncode } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";
import { hubUrlProblem } from "../providers/oidc.js";

export const MASTER_SECRET_VARIABLE = "EVO_AUTH_SECRET";
/** The password pepper (ARC-0098): generated beside the master secret, so turning passwords on later needs no step. */
export const PASSWORD_PEPPER_VARIABLE = "EVO_AUTH_PASSWORD_PEPPER";
/** The second-factor key (ARC-0111): generated beside them, so turning two-step sign-in on later needs no step. */
export const SECOND_FACTOR_KEY_VARIABLE = "EVO_AUTH_SECOND_FACTOR_KEY";
const MASTER_SECRET_BYTES = 32;

export interface InitOptions {
  readonly from?: string;
  readonly envFile?: string;
  /** The shared sign-in server's publicUrl, for a config that signs in through it. */
  readonly hub?: string;
  /** A server project (ARC-0067): also writes the server options file evo-auth-server reads, and installs @evo-auth/server. */
  readonly server?: boolean;
}

export function init(io: CliIo, options: InitOptions): void {
  const refusals: string[] = [];
  if (options.hub !== undefined) {
    const problem = hubUrlProblem(options.hub);
    if (problem !== undefined) refusals.push(`--hub ${problem}.`);
  }
  const attempt = <T>(step: () => T): T | undefined => {
    try {
      return step();
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refusals.push(error.message);
      return undefined;
    }
  };

  const written = options.server ? [CONFIG_FILE, ENV_EXAMPLE_FILE, SERVER_OPTIONS_FILE] : [CONFIG_FILE, ENV_EXAMPLE_FILE];
  for (const name of written) {
    if (exists(join(io.cwd, name))) refusals.push(`${name} already exists. init never overwrites it: move it aside to write a new one.`);
  }
  const keyFile: TargetFile | undefined = attempt(() => guardKeyFile(io.cwd, targetFile(io.cwd, options.envFile ?? DEFAULT_ENV_FILE)));
  const text = keyFile ? attempt(() => readText(keyFile)) : undefined;
  const assigned = keyFile && text !== undefined ? attempt(() => readAssignments(text, keyFile)) : undefined;
  if (assigned?.has(MASTER_SECRET_VARIABLE)) {
    refusals.push(`${keyFile?.shown} already assigns ${MASTER_SECRET_VARIABLE}. init never replaces it: remove that line to generate a new one.`);
  }
  const command = attempt(() => installCommand(ownVersion(), options.from, io.cwd, options.server === true, { userAgent: io.userAgent }));
  if (refusals.length > 0 || keyFile === undefined || text === undefined || command === undefined) {
    for (const refusal of refusals) io.err(refusal);
    throw new Refusal("init changed nothing.");
  }

  const masterSecret = base64urlEncode(randomBytes(MASTER_SECRET_BYTES));
  // A pepper already there is kept: replacing it would make every stored password fail.
  const generated = new Map([[MASTER_SECRET_VARIABLE, masterSecret]]);
  if (!assigned?.has(PASSWORD_PEPPER_VARIABLE)) generated.set(PASSWORD_PEPPER_VARIABLE, base64urlEncode(randomBytes(MASTER_SECRET_BYTES)));
  // A second-factor key already there is kept too: replacing it would make every stored authenticator secret unreadable.
  if (!assigned?.has(SECOND_FACTOR_KEY_VARIABLE)) generated.set(SECOND_FACTOR_KEY_VARIABLE, base64urlEncode(randomBytes(MASTER_SECRET_BYTES)));
  writeKeyFile(keyFile, withVariables(text, generated));
  const names = [...generated.keys()];
  io.out(`Wrote ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]} to ${keyFile.shown} (mode 0600; on Windows the mode does not restrict access).`);
  writeFileSync(join(io.cwd, CONFIG_FILE), configSkeleton(options.hub), { flag: "wx" });
  io.out(`Wrote ${CONFIG_FILE}.`);
  writeFileSync(join(io.cwd, ENV_EXAMPLE_FILE), envExample(options.hub !== undefined), { flag: "wx" });
  io.out(`Wrote ${ENV_EXAMPLE_FILE}.`);
  if (options.server) {
    writeFileSync(join(io.cwd, SERVER_OPTIONS_FILE), serverOptions(), { flag: "wx" });
    io.out(`Wrote ${SERVER_OPTIONS_FILE}.`);
  }
  io.out("Install the packages:");
  io.out(`  ${command}`);
  io.out("Next: evo-auth keys generate");
}
