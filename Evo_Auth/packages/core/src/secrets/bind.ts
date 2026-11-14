// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0033 REQ-0056 ARC-0031 IMP-0029
// Binds the variable names the secrets loader reads to their entries in the config definition (ARC-0031). The
// loader calls these at module load, so a name missing from the definition, or listed there with other roles,
// stops start-up instead of drifting. Internal to the secrets module: index.ts does not re-export it.

import {
  PROVIDER_CLIENT_ID_PATTERN,
  PROVIDER_CLIENT_SECRET_PATTERN,
  type EnvRole,
  type EnvVariableDefinition,
} from "../config/definition.js";

/**
 * The definition entry of a non-provider variable, checked against the roles the loader reads it in. Throws when
 * the name is not in the definition or the definition lists other roles for it.
 */
export function bindVariable(
  definitions: readonly EnvVariableDefinition[],
  name: string,
  roles: readonly EnvRole[],
): EnvVariableDefinition {
  const entry = definitions.find((v) => v.name === name && v.provider === undefined);
  if (entry === undefined) throw new Error(`secrets: ${name} is not in the config definition`);
  if (entry.roles.length !== roles.length || !roles.every((r) => entry.roles.includes(r))) {
    throw new Error(`secrets: the config definition gives ${name} other roles than fromEnv reads it in`);
  }
  return entry;
}

/**
 * Throws unless the definition documents both provider credential patterns (ARC-0043) as read by role auth only, the
 * one role whose providerCredentials(id) reads the names providerCredentialNames(id) derives.
 */
export function bindProviderPattern(definitions: readonly EnvVariableDefinition[]): void {
  for (const name of [PROVIDER_CLIENT_ID_PATTERN, PROVIDER_CLIENT_SECRET_PATTERN]) {
    const entry = definitions.find((v) => v.name === name && v.provider === "{id}");
    if (entry === undefined || entry.roles.length !== 1 || entry.roles[0] !== "auth") {
      throw new Error(`secrets: the config definition does not list ${name} as a provider credential read by role auth`);
    }
  }
}
