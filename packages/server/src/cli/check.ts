// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// evo-auth-server check (REQ-0121, ARC-0067): a read-only report. It reports the database file's schema version beside
// the version this release reads, the runner lease (held and until when, or free), each webhook endpoint's URL and the
// event types it receives (its events list, or the three user events when it has none), and
// for each secret the server needs whether it is present, by variable name and never by value. It never migrates,
// writes or takes the lease, and the database file is opened only when it exists. It exits 1 when anything is missing
// or wrong and 0 otherwise. The URL is shown without any user name, password, query or fragment, which could hold a
// credential. A provider's client credentials are checked by core's createAuth, which the server starts with: each
// variable its SecretsError names is a problem, under the provider's own names (apple()'s private key included).
//
// Organisations (ARC-0082): it prints a fingerprint of organizations.roles, the SHA-256 of their canonical JSON (object
// keys sorted at every level, lists in their order) in base64url, so the configs of the auth server and of each app that
// checks permissions can be compared; and, when the file is at this release's version, it names each role memberships
// hold that is not in organizations.roles, with how many hold it, as a problem: those memberships have no permissions.
//
// The second factor (review 16 section 13 point 12, section 15 point 6): EVO_AUTH_SECOND_FACTOR_KEY is reported present
// when it is set, and createAuth names it missing while secondFactor.enabled is on. While the setting is off and users
// still have a confirmed second factor, a WARNING: line gives their count and says those factors are not being
// enforced; it is not a problem, so check still exits 0, since turning the setting off can be deliberate. While
// EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set, a WARNING: line names it, never its value, and the exit code stays as it was
// (REQ-0210): the key is being replaced, and the reseal command counts what is still under the old one.
//
// Usernames (review 18 section 9, ARC-0140): while usernames.enabled is off and users still hold a username, a WARNING:
// line gives their count and says those names sign nobody in; and whatever the setting, a WARNING: line gives the count
// and the names the reserved list (the built-in names and usernames.reserved) would now refuse, which stay held because
// the list applies to new choices only. Neither is a problem, so check still exits 0. Core's evo-auth check reads no
// users and has neither line.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createAuth, fromEnv, isReservedUsername, isValidatedConfig, type AuthSecrets } from "@evo-auth/core";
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
  /** Each role the memberships hold, with how many hold it; empty when the file is at another version. */
  readonly roles: readonly { readonly role: unknown; readonly count: number }[];
  /** How many users have a confirmed second factor; 0 when the file is at another version. */
  readonly secondFactors: number;
  /** The usernames users hold, in name order; empty when the file is at another version. */
  readonly usernames: readonly string[];
}

/** A role key as organizations.roles names one; any other text from the file is not printed. */
const ROLE_KEY = /^[a-z][a-z0-9_-]{0,31}$/;

/** JSON with every object's keys sorted, at every level; lists keep their order. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The fingerprint of the roles: the SHA-256 of their canonical JSON, in base64url (ARC-0082). */
export function rolesFingerprint(roles: unknown): string {
  return createHash("sha256").update(canonicalJson(roles)).digest("base64url");
}

/** Reads the file's version and its lease row through a connection that is only asked to read. */
function readFileState(path: string): FileState {
  const connection = openConnection(path);
  try {
    connection.exec("PRAGMA busy_timeout = 5000");
    connection.exec("PRAGMA query_only = ON");
    const version = readVersion(connection);
    if (version !== SCHEMA_PLAN.version) return { version, leaseExpiresAt: null, roles: [], secondFactors: 0, usernames: [] };
    const lease = connection.get(`SELECT "expiresAt" FROM ${quoted(LEASE_TABLE)} WHERE "id" = 1`, []);
    const roles = connection
      .all(`SELECT json_extract("doc", '$.role') AS "role", count(*) AS "count" FROM ${quoted("memberships")} GROUP BY 1 ORDER BY 1`, [])
      .map((row) => ({ role: row["role"], count: Number(row["count"]) }));
    const factors = connection.get(`SELECT count(*) AS "count" FROM ${quoted("secondFactors")} WHERE "confirmedAt" IS NOT NULL`, []);
    const usernames = connection
      .all(`SELECT "username" FROM ${quoted("users")} WHERE "username" IS NOT NULL ORDER BY "username"`, [])
      .map((row) => String(row["username"]));
    return { version, leaseExpiresAt: lease === undefined ? null : Number(lease["expiresAt"]), roles, secondFactors: Number(factors?.["count"] ?? 0), usernames };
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
  else io.out(`Organisation roles: fingerprint ${rolesFingerprint(config.organizations.roles)}`);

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
        if (config !== undefined) {
          const roles = config.organizations.roles;
          const missing = state.roles.filter(({ role }) => typeof role !== "string" || !Object.prototype.hasOwnProperty.call(roles, role));
          if (missing.length === 0) io.out("  Memberships: every role they hold is in organizations.roles.");
          for (const { role, count } of missing) {
            const named = typeof role === "string" && ROLE_KEY.test(role) ? `the role ${role}` : "a role that is not a role key";
            problem(`${count} ${count === 1 ? "membership holds" : "memberships hold"} ${named}, which is not in organizations.roles, so ${count === 1 ? "it has" : "they have"} no permissions.`);
          }
          const left = state.secondFactors;
          if (!config.secondFactor.enabled && left > 0) {
            io.out(
              `  WARNING: ${left} ${left === 1 ? "user has" : "users have"} a second factor, which is not being enforced while secondFactor.enabled is off.`,
            );
          }
          const held = state.usernames.length;
          if (!config.usernames.enabled && held > 0) {
            io.out(`  WARNING: ${held} ${held === 1 ? "user holds a username, which signs" : "users hold a username, which sign"} nobody in while usernames.enabled is off.`);
          }
          // A name matches the reserved list only when its letters and digits are a reserved name's, so what is printed
          // is a name made of those and dots, dashes and underscores.
          const reserved = state.usernames.filter((name) => isReservedUsername(name, config.usernames.reserved));
          if (reserved.length > 0) {
            const one = reserved.length === 1;
            io.out(
              `  WARNING: ${reserved.length} held ${one ? "username is" : "usernames are"} on the reserved list and ${one ? "stays" : "stay"} held, since the list applies to new choices only: ${reserved.join(", ")}.`,
            );
          }
        }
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
      const [read] = readWebhookEndpoints([endpoint], io.env);
      const taken = (read as { readonly events: readonly string[] }).events;
      io.out(`    events: ${taken.join(", ")}${endpoint.events === undefined ? " (no list: the user events only)" : ""}`);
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
  // The password pepper is needed only while emailAuth.password is on; createAuth below names it when it is missing.
  // With passwords off it may still be set, and is reported with a note that nothing reads it (the twelve readings, 10).
  const pepper = "EVO_AUTH_PASSWORD_PEPPER";
  if (!faulty.has(pepper) && io.env[pepper] !== undefined && io.env[pepper] !== "") {
    io.out(`  ${pepper}: present${config?.emailAuth.password === true ? "" : "; unused while emailAuth.password is off"}`);
  }
  // The second factor's key is needed only while secondFactor.enabled is on; createAuth below names it when it is missing.
  const factorKey = "EVO_AUTH_SECOND_FACTOR_KEY";
  if (!faulty.has(factorKey) && io.env[factorKey] !== undefined && io.env[factorKey] !== "") {
    io.out(`  ${factorKey}: present${config?.secondFactor.enabled === true ? "" : "; unused while secondFactor.enabled is off"}`);
  }
  // While the key is being replaced (REQ-0210, ARC-0111): a warning naming the variable and never a value, which leaves the
  // exit code as it was. Only the reseal command counts the rows still under the old key.
  const previousKey = "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS";
  const previous = io.env[previousKey];
  if (!faulty.has(previousKey) && previous !== undefined && previous !== "") {
    io.out(
      previous === io.env[factorKey]
        ? `  WARNING: ${previousKey} is set to the same value as ${factorKey}: a rotation has started. Set ${factorKey} to a new value, run evo-auth-server second-factor reseal until it reports 0 and 0, then remove ${previousKey}.`
        : `  WARNING: ${previousKey} is set: the second-factor key is being replaced. Run evo-auth-server second-factor reseal until it reports 0 and 0, then remove ${previousKey} and restart.`,
    );
  }
  const proxy = "EVO_AUTH_PROXY_SECRET";
  if (!faulty.has(proxy)) {
    if (io.env[proxy] !== undefined && io.env[proxy] !== "") io.out(`  ${proxy}: present`);
    else if ((options.trustedProxies ?? []).length > 0 || config?.cookies.devMode === true) io.out(`  ${proxy}: not set; not needed, the client address comes from trustedProxies or the development cookie mode.`);
    else problem(`${proxy} is not set, and neither trustedProxies nor cookies.devMode is, so the server cannot know each request's client address.`);
  }
  if (secrets !== undefined && config !== undefined) {
    // createAuth checks every provider's credentials as the server's start does, and touches no storage. A variable
    // already reported above is not reported again.
    try {
      createAuth(config, secrets);
    } catch (error) {
      for (const { variable, problem: what } of issuesOf(error)) {
        if (faulty.has(variable)) continue;
        faulty.add(variable);
        problem(`${variable} ${what}`);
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
