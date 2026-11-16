// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0071 REQ-0074 ARC-0007 ARC-0023 ARC-0031 IMP-0017 IMP-0042
// evo-auth keys generate and keys rotate (ARC-0023, ARC-0007). generate makes a P-256 key and writes
// EVO_AUTH_SIGNING_KEY and EVO_AUTH_PUBLIC_KEYS to the key file, refusing when it already holds keys. rotate stages a
// new key: it reads the current public set through fromEnv and publicSetOf, writes serializePublicSet(rotate(set,
// newPublicKey)) and keeps the new private key as EVO_AUTH_STAGED_SIGNING_KEY, which fromEnv never reads, so
// signing stays on the current key until keys activate. Both check everything before writing, write only a key file
// git ignores, and print variable and file names only, never key material.

import { convexCli, setOnConvex } from "./convex.js";
import {
  DEFAULT_ENV_FILE,
  Refusal,
  STAGED_SIGNING_KEY_VARIABLE,
  guardKeyFile,
  readAssignments,
  readText,
  targetFile,
  withVariables,
  writeKeyFile,
} from "./key-file.js";
import { whenRemoved } from "./check.js";
import type { CliIo } from "./main.js";
import { type Es256PrivateJwk, type Es256PublicJwk, exportPrivateJwk, exportPublicJwk, jwkThumbprintSync } from "../crypto/ecdsa.js";
import {
  KeysError,
  PUBLIC_KEYS_VARIABLE,
  type PublicKeyRecord,
  type PublicKeySet,
  SIGNING_KEY_VARIABLE,
  isKeyLive,
  publicSetOf,
  rotate,
  serializePublicSet,
} from "../keys/index.js";
import { SecretsError, fromEnv } from "../secrets/index.js";

export interface KeysOptions {
  readonly envFile?: string;
  readonly convex?: boolean;
}

const KEY_VARIABLES = [SIGNING_KEY_VARIABLE, PUBLIC_KEYS_VARIABLE, STAGED_SIGNING_KEY_VARIABLE] as const;

export async function newKeyPair(): Promise<{ privateJwk: Es256PrivateJwk; publicJwk: Es256PublicJwk }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { privateJwk: await exportPrivateJwk(pair.privateKey), publicJwk: await exportPublicJwk(pair.publicKey) };
}

/** The text of a private key variable: the JWK's kty, crv, x, y and d as JSON. */
export function privateKeyText(jwk: Es256PrivateJwk): string {
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d });
}

const WINDOWS_MODE_NOTE = "mode 0600; on Windows the mode does not restrict access";

/** Sets the variables on Convex when asked; otherwise names them for the operator. Refuses when any failed. */
function publish(io: CliIo, cli: string | null, variables: ReadonlyMap<string, string>, shownFile: string): void {
  const names = [...variables.keys()];
  if (cli === null) {
    io.out(`Set ${names.join(" and ")} from ${shownFile} where your deployments read them; values are not printed.`);
    return;
  }
  const failed = setOnConvex(cli, io.cwd, variables, io.err);
  if (failed.length > 0) {
    throw new Refusal(
      `${shownFile} is written, but ${failed.join(" and ")} could not be set on the Convex deployment. Fix the Convex error above, then set ${failed.length === 1 ? "it" : "them"} with npx convex env set NAME, giving the value from ${shownFile} on standard input.`,
    );
  }
  io.out(`Set ${names.join(" and ")} on the Convex deployment.`);
}

export async function keysGenerate(io: CliIo, options: KeysOptions): Promise<void> {
  const file = guardKeyFile(io.cwd, targetFile(io.cwd, options.envFile ?? DEFAULT_ENV_FILE));
  const text = readText(file);
  const assigned = readAssignments(text, file);
  const present = KEY_VARIABLES.filter((name) => assigned.has(name));
  if (present.length > 0) {
    throw new Refusal(
      `${file.shown} already holds ${present.join(" and ")}. keys generate never replaces keys: use evo-auth keys rotate to change them.`,
    );
  }
  const cli = options.convex ? convexCli(io.cwd) : null;

  const { privateJwk, publicJwk } = await newKeyPair();
  const variables = new Map([
    [SIGNING_KEY_VARIABLE, privateKeyText(privateJwk)],
    [PUBLIC_KEYS_VARIABLE, serializePublicSet([publicJwk])],
  ]);
  writeKeyFile(file, withVariables(text, variables));
  io.out(`Wrote ${SIGNING_KEY_VARIABLE} and ${PUBLIC_KEYS_VARIABLE} to ${file.shown} (${WINDOWS_MODE_NOTE}).`);
  publish(io, cli, variables, file.shown);
}

/**
 * The staged key when it is a kept rollback key: the previous signing key, which keys activate keeps in
 * EVO_AUTH_STAGED_SIGNING_KEY and which is in the public set with a removeAfter. keys rotate replaces such a key, and
 * drops it with its public entry once its removeAfter has passed. Null when nothing is staged. A staged key still
 * waiting to be activated, or one that is malformed or not in the set, is refused: rotating would lose it.
 */
function keptRollbackKey(
  shown: string,
  stagedText: string | undefined,
  publicSet: PublicKeySet,
): { readonly kid: string; readonly record: PublicKeyRecord } | null {
  if (stagedText === undefined) return null;
  let kid: string;
  try {
    const j = JSON.parse(stagedText) as Record<string, unknown>;
    kid = jwkThumbprintSync({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
  } catch {
    throw new Refusal(
      `${shown} already holds a staged key (${STAGED_SIGNING_KEY_VARIABLE}) that is not an ES256 private JWK. Remove that line, then run the command again.`,
    );
  }
  const record = publicSet.find((entry) => jwkThumbprintSync(entry) === kid);
  if (record?.removeAfter === undefined) {
    throw new Refusal(
      `${shown} already holds a staged key (${STAGED_SIGNING_KEY_VARIABLE}), kid ${kid}, that is not a kept rollback key. Activate it with evo-auth keys activate ${kid}, or remove that line, before staging another.`,
    );
  }
  return { kid, record };
}

export async function keysRotate(io: CliIo, options: KeysOptions): Promise<void> {
  const file = guardKeyFile(io.cwd, targetFile(io.cwd, options.envFile ?? DEFAULT_ENV_FILE));
  const text = readText(file);
  const assigned = readAssignments(text, file);
  if (!assigned.has(SIGNING_KEY_VARIABLE)) {
    throw new Refusal(`${file.shown} holds no ${SIGNING_KEY_VARIABLE}. Run evo-auth keys generate first.`);
  }
  let publicSet: PublicKeySet;
  try {
    publicSet = publicSetOf(fromEnv(Object.fromEntries(assigned), "render"));
  } catch (error) {
    if (error instanceof SecretsError || error instanceof KeysError) {
      throw new Refusal(`${file.shown} cannot be rotated: ${error.message}`);
    }
    throw error;
  }
  const kept = keptRollbackKey(file.shown, assigned.get(STAGED_SIGNING_KEY_VARIABLE), publicSet);
  const now = Math.floor(Date.now() / 1000);
  const expired = kept !== null && !isKeyLive(kept.record, now);
  const cli = options.convex ? convexCli(io.cwd) : null;

  const { privateJwk, publicJwk } = await newKeyPair();
  const base = kept !== null && expired ? publicSet.filter((record) => record !== kept.record) : publicSet;
  const publicKeys = serializePublicSet(rotate(base, publicJwk));
  writeKeyFile(
    file,
    withVariables(
      text,
      new Map([
        [PUBLIC_KEYS_VARIABLE, publicKeys],
        [STAGED_SIGNING_KEY_VARIABLE, privateKeyText(privateJwk)],
      ]),
    ),
  );
  io.out(
    `Staged a new key in ${file.shown} (${WINDOWS_MODE_NOTE}): ${PUBLIC_KEYS_VARIABLE} now lists it, its private key is ${STAGED_SIGNING_KEY_VARIABLE}, and ${SIGNING_KEY_VARIABLE} is unchanged, so signing has not moved.`,
  );
  if (kept !== null) {
    const until = whenRemoved(kept.record.removeAfter!);
    io.out(
      expired
        ? `It dropped the expired rollback key kid ${kept.kid}: its removeAfter (${until}) has passed, so its private key and its entry in ${PUBLIC_KEYS_VARIABLE} are removed.`
        : `It replaces the kept rollback key kid ${kept.kid} in ${STAGED_SIGNING_KEY_VARIABLE}, which closes the rollback window early: evo-auth keys activate ${kept.kid} no longer rolls back. Kid ${kept.kid} stays in ${PUBLIC_KEYS_VARIABLE} until ${until}.`,
    );
  }
  publish(io, cli, new Map([[PUBLIC_KEYS_VARIABLE, publicKeys]]), file.shown);
  io.out(`Next: once every verifier has the new ${PUBLIC_KEYS_VARIABLE}, run evo-auth keys activate ${jwkThumbprintSync(publicJwk)}.`);
}
