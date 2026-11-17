// SPDX-License-Identifier: MIT
// evo-auth init --stack <stack> (review 21 A4, Q8 and A; ARC-0165): writes a stack's starting point (stack.ts), makes
// its secrets and signing keys, and prints the edits to existing files it does not make.
//
// Everything is checked first, and any refusal leaves the folder as it was: a file of the stack that already exists
// (init --stack never overwrites one, and never edits an existing file: package.json is never touched); an env file
// that git does not confirm is ignored, which also refuses a folder outside git and a machine without git; an env file
// that already holds a secret or key init would make (EVO_AUTH_SECRET, the signing keys, a staged key or
// EVO_AUTH_PROXY_SECRET), which it never replaces; and for Convex, the convex package missing.
//
// Every secret goes to .env.local and nowhere else: never into a written file, the output or a refusal, which name
// variables and files only. A password pepper or second-factor key already in .env.local is kept, as plain init keeps
// them. For Convex the deployment's variables are then set through the project's own Convex command line, each value on
// standard input (convex.ts), so the local deployment the developer made with `npx convex dev --once` can start.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { convexCli, setOnConvex } from "./convex.js";
import { MASTER_SECRET_VARIABLE, PASSWORD_PEPPER_VARIABLE, SECOND_FACTOR_KEY_VARIABLE } from "./init.js";
import { Refusal, STAGED_SIGNING_KEY_VARIABLE, type TargetFile, exists, guardKeyFile, readAssignments, readText, targetFile, withVariables, writeKeyFile } from "./key-file.js";
import { newKeyPair, privateKeyText } from "./keys.js";
import type { CliIo } from "./main.js";
import { STACK_ENV_FILE, type Stack, type StackEdit, type StackFile, stackPlan } from "./stack.js";
import { installCommand, ownVersion } from "./templates.js";
import { base64urlEncode } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";
import { PUBLIC_KEYS_VARIABLE, SIGNING_KEY_VARIABLE, serializePublicSet } from "../keys/index.js";

/** The proxy secret: the app's /auth proxy and the auth side share it (ARC-0031's rule for EVO_AUTH_SECRET). */
export const PROXY_SECRET_VARIABLE = "EVO_AUTH_PROXY_SECRET";

const SECRET_BYTES = 32;

/** What init --stack never replaces: a secret or key already in the env file would be lost, and with it every session. */
const NEVER_REPLACED = [MASTER_SECRET_VARIABLE, SIGNING_KEY_VARIABLE, PUBLIC_KEYS_VARIABLE, STAGED_SIGNING_KEY_VARIABLE, PROXY_SECRET_VARIABLE] as const;

export interface StackOptions {
  readonly stack: Stack;
  /** --from, for the tarball and URL forms of the install line. */
  readonly from?: string;
}

const newSecret = (): string => base64urlEncode(randomBytes(SECRET_BYTES));

function listed(names: readonly string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "");
}

function printEdits(io: CliIo, edits: readonly StackEdit[]): void {
  if (edits.length === 0) return;
  io.out("init never edits a file that already exists. Make these edits yourself:");
  edits.forEach((edit, index) => {
    io.out(`  ${index + 1}. In ${edit.file}, ${edit.what}:`);
    for (const line of edit.lines) io.out(`       ${line}`);
  });
}

export async function initStack(io: CliIo, options: StackOptions): Promise<void> {
  const refusals: string[] = [];
  const attempt = <T>(step: () => T): T | undefined => {
    try {
      return step();
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refusals.push(error.message);
      return undefined;
    }
  };

  const plan = stackPlan(options.stack, options.stack === "nextjs-server" && exists(join(io.cwd, "src", "app")));
  for (const file of plan.files) {
    if (exists(join(io.cwd, file.path))) refusals.push(`${file.path} already exists. init never overwrites a file: move it aside to write a new one.`);
  }
  const keyFile: TargetFile | undefined = attempt(() => guardKeyFile(io.cwd, targetFile(io.cwd, STACK_ENV_FILE)));
  const text = keyFile ? attempt(() => readText(keyFile)) : undefined;
  const assigned = keyFile && text !== undefined ? attempt(() => readAssignments(text, keyFile)) : undefined;
  const present = NEVER_REPLACED.filter((name) => assigned?.has(name));
  if (present.length > 0) {
    refusals.push(`${keyFile?.shown} already assigns ${listed(present)}. init never replaces a secret or a key: remove ${present.length > 1 ? "those lines" : "that line"} to make new ones.`);
  }
  const cli = plan.convex
    ? attempt(() => {
        try {
          return convexCli(io.cwd);
        } catch (error) {
          if (!(error instanceof Refusal)) throw error;
          throw new Refusal(`--stack ${options.stack} needs the convex package installed in this project: install it, run npx convex dev --once to make the local deployment, then run init again.`);
        }
      })
    : null;
  const server = plan.packages.includes("server");
  const extra = plan.packages.filter((name) => name !== "server" && name !== "convex");
  const command = attempt(() => installCommand(ownVersion(), options.from, io.cwd, server, { extra, userAgent: io.userAgent }));
  if (refusals.length > 0 || keyFile === undefined || text === undefined || assigned === undefined || cli === undefined || command === undefined) {
    for (const refusal of refusals) io.err(refusal);
    throw new Refusal("init changed nothing.");
  }

  // An optional file is written only when it is missing; otherwise its edit is printed. Decided before anything is written.
  const optionalWritten: StackFile[] = [];
  const edits: StackEdit[] = [];
  for (const { file, edit } of plan.optional) {
    if (exists(join(io.cwd, file.path))) edits.push(edit);
    else optionalWritten.push(file);
  }
  edits.push(...plan.edits);

  const { privateJwk, publicJwk } = await newKeyPair();
  const generated = new Map<string, string>([
    [MASTER_SECRET_VARIABLE, newSecret()],
    [SIGNING_KEY_VARIABLE, privateKeyText(privateJwk)],
    [PUBLIC_KEYS_VARIABLE, serializePublicSet([publicJwk])],
    [PROXY_SECRET_VARIABLE, newSecret()],
  ]);
  // A pepper or second-factor key already there is kept: replacing it would make stored passwords or secrets unusable.
  if (!assigned.has(PASSWORD_PEPPER_VARIABLE)) generated.set(PASSWORD_PEPPER_VARIABLE, newSecret());
  if (!assigned.has(SECOND_FACTOR_KEY_VARIABLE)) generated.set(SECOND_FACTOR_KEY_VARIABLE, newSecret());
  writeKeyFile(keyFile, withVariables(text, generated));
  io.out(`Wrote ${listed([...generated.keys()])} to ${keyFile.shown} (mode 0600; on Windows the mode does not restrict access).`);

  for (const file of [...plan.files, ...optionalWritten]) {
    const path = join(io.cwd, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content, { flag: "wx" });
    io.out(`Wrote ${file.path}.`);
  }

  let failed: string[] = [];
  if (cli !== null) {
    // The auth side's variables, from what was just written and what was kept.
    const deployment = new Map(generated);
    for (const name of [PASSWORD_PEPPER_VARIABLE, SECOND_FACTOR_KEY_VARIABLE]) {
      const kept = assigned.get(name);
      if (kept !== undefined && !deployment.has(name)) deployment.set(name, kept);
    }
    failed = setOnConvex(cli, io.cwd, deployment, io.err);
    if (failed.length === 0) io.out(`Set ${listed([...deployment.keys()])} on the Convex deployment.`);
  }

  printEdits(io, edits);
  io.out("Install the packages, if they are not installed yet:");
  io.out(`  ${command}`);
  io.out("Then start each of these in its own terminal:");
  for (const line of plan.start) io.out(`  ${line}`);
  io.out("and sign up at http://localhost:3000/sign-up. The code is printed in the auth side's terminal.");
  if (failed.length > 0) {
    throw new Refusal(
      `${keyFile.shown} and the files are written, but ${listed(failed)} could not be set on the Convex deployment. Fix the Convex error above, then set ${failed.length === 1 ? "it" : "each"} with npx convex env set NAME, giving the value from ${keyFile.shown} on standard input.`,
    );
  }
}
