// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// evo-auth-server check (REQ-0121, ARC-0067): a read-only report. It reports the database file's schema version beside
// the version this release reads, the runner lease (held and until when, or free), each webhook endpoint's URL, and
// for each secret the server needs whether it is present, by variable name and never by value. It never migrates,
// writes or takes the lease, and the database file is opened only when it exists. It exits 1 when anything is missing
// or wrong and 0 otherwise. The URL is shown without any user name, password, query or fragment, which could hold a
// credential. A provider's client credentials are reported only when they are faulty: core has no way to say, from the
// outside, which providers need none.

import { existsSync } from "node:fs";
import { fromEnv, isValidatedConfig, type AuthSecrets } from "@evo-auth/core";
import { LEASE_TABLE, quoted } from "../storage/schema.js";
import { openConnection } from "../storage/driver.js";
import { SCHEMA_PLAN, readVersion } from "../storage/migrations.js";
import { readWebhookEndpoints, webhookSecretVariables } from "../webhooks/index.js";
import type { CliIo } from "./main.js";
import { messageOf, sentence } from "./context.js";
import { loadServerOptions } from "./options.js";

interface Issue {
  readonly variable: string;
  readonly problem: string;
}

/** The issues of a SecretsError, which name variables and problems and never values; anything else is rethrown. */
function issuesOf(error: unknown): readonly Issue[] {
  const issues = (error as { readonly issues?: unknown } | null)?.issues;
  if (!Array.isArray(issues)) throw error;
  return issues as readonly Issue[];
}

/** The URL as a report shows it: scheme, host and path only. */
function shownUrl(text: string): string {
  try {
    const url = new URL(text);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return "(not a valid URL)";
  }
}

function utc(ms: number): string {
  return new Date(ms).toISOString();
}

interface FileState {
  readonly version: number;
  /** When the runner lease row expires; null when the file holds no lease row. */
  readonly leaseExpiresAt: number | null;
}

/** Reads the file's version and its lease row through a connection that is only asked to read. */
function readFileState(path: string): FileState {
  const connection = openConnection(path);
  try {
    connection.exec("PRAGMA busy_timeout = 5000");
    connection.exec("PRAGMA query_only = ON");
    const version = readVersion(connection);
    if (version !== SCHEMA_PLAN.version) return { version, leaseExpiresAt: null };
    const lease = connection.get(`SELECT "expiresAt" FROM ${quoted(LEASE_TABLE)} WHERE "id" = 1`, []);
    return { version, leaseExpiresAt: lease === undefined ? null : Number(lease["expiresAt"]) };
  } finally {
    connection.close();
  }
}

/** Prints the report; true when nothing is missing or wrong. */
export async function checkCommand(io: CliIo, optionsFile: string | undefined): Promise<boolean> {
  const loaded = await loadServerOptions(io.cwd, optionsFile);
  const { options } = loaded;
  const problems: string[] = [];
  const problem = (line: string): void => {
    problems.push(line);
    io.out(`  PROBLEM: ${line}`);
  };

  io.out(`Server options: ${loaded.shown}`);
  const config = isValidatedConfig(options.config) ? options.config : undefined;
  if (config === undefined) problem("config is not the object core's validateConfig returns.");

  io.out(`Database: ${loaded.databasePath}`);
  if (!existsSync(loaded.databasePath)) {
    io.out("  The file does not exist yet; start creates it.");
  } else {
    let state: FileState | undefined;
    try {
      state = readFileState(loaded.databasePath);
    } catch (error) {
      problem(`the file could not be read (${sentence(messageOf(error))})`);
    }
    if (state !== undefined) {
      const reads = SCHEMA_PLAN.version;
      if (state.version === 0) {
        io.out(`  The file is empty: start creates its tables (schema version ${reads}).`);
      } else {
        io.out(`  Schema version ${state.version}; this release reads ${reads}.`);
        if (state.version < reads) problem(`the file is at an older schema version; run evo-auth-server migrate.`);
        if (state.version > reads) problem(`the file was written by a newer release, which this release does not read.`);
      }
      if (state.version === reads) {
        if (state.leaseExpiresAt === null) io.out("  Runner lease: free; no server is running the background work on this file.");
        else if (state.leaseExpiresAt > Date.now()) io.out(`  Runner lease: held until ${utc(state.leaseExpiresAt)}.`);
        else io.out(`  Runner lease: expired at ${utc(state.leaseExpiresAt)}, so free; no server is running the background work on this file.`);
      }
    }
  }

  io.out("Webhook endpoints:");
  const endpoints = options.webhooks ?? [];
  if (endpoints.length === 0) io.out("  None.");
  for (const endpoint of endpoints) {
    io.out(`  ${endpoint.id}: ${shownUrl(endpoint.url)}`);
    // The one function the server reads the endpoints with, on this endpoint alone: its URL rule and its secrets.
    try {
      readWebhookEndpoints([endpoint], io.env);
      const names = webhookSecretVariables(endpoint.id);
      io.out(`    ${names.secret}: present`);
      if (io.env[names.previous] !== undefined && io.env[names.previous] !== "") io.out(`    ${names.previous}: present`);
    } catch (error) {
      problem(sentence(messageOf(error)));
    }
  }
  if (endpoints.length > 1 && problems.length === 0) {
    try {
      readWebhookEndpoints(endpoints, io.env);
    } catch (error) {
      problem(sentence(messageOf(error)));
    }
  }

  io.out("Secrets (by variable name; values are never shown):");
  let secrets: AuthSecrets | undefined;
  const faulty = new Set<string>();
  try {
    secrets = fromEnv(io.env, "auth");
  } catch (error) {
    for (const { variable, problem: what } of issuesOf(error)) {
      faulty.add(variable);
      problem(`${variable} ${what}`);
    }
  }
  for (const variable of ["EVO_AUTH_SECRET", "EVO_AUTH_SIGNING_KEY", "EVO_AUTH_PUBLIC_KEYS"]) {
    if (!faulty.has(variable)) io.out(`  ${variable}: present`);
  }
  const proxy = "EVO_AUTH_PROXY_SECRET";
  if (!faulty.has(proxy)) {
    if (io.env[proxy] !== undefined && io.env[proxy] !== "") io.out(`  ${proxy}: present`);
    else if ((options.trustedProxies ?? []).length > 0 || config?.cookies.devMode === true) io.out(`  ${proxy}: not set; not needed, the client address comes from trustedProxies or the development cookie mode.`);
    else problem(`${proxy} is not set, and neither trustedProxies nor cookies.devMode is, so the server cannot know each request's client address.`);
  }
  if (secrets !== undefined && config !== undefined) {
    for (const provider of config.providers) {
      try {
        secrets.providerCredentials(provider.id);
      } catch (error) {
        for (const { variable, problem: what } of issuesOf(error)) problem(`${variable} ${what}`);
      }
    }
  }

  if (problems.length === 0) {
    io.out("Everything the server needs is in place.");
    return true;
  }
  io.out(`${problems.length} ${problems.length === 1 ? "problem" : "problems"} found.`);
  return false;
}
