// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 TST-0113
// TST-0113: schema versions, migrations, the refusal of a newer file, and backup. The machinery's cases run from a test
// list: the older file is a current file without users.bannedAt and its index, labelled with an older version, and the
// list's last step adds them back with indexedFieldStep. TST-0125: a real version 1 file, made from the version 1
// statements kept in schema-v1.ts, is migrated by this release's own list. TST-0129: a real version 2 file, made from the
// statements kept in schema-v2.ts and holding users, sessions and a passkey, is migrated to the current version.
// TST-0157: a real version 3 file, made from the statements kept in schema-v3.ts and holding a user, an account, a
// session and an organisation, is migrated to the current version with the email challenges table. TST-0162: a real
// version 4 file, made from the statements kept in schema-v4.ts and holding a user, an email account and an email
// challenge, is backed up and migrated to the current version with the passwords table, its rows intact. TST-0182: a real
// version 5 file, made from the statements kept in schema-v5.ts and holding a user, an email account, a password and an
// email challenge, is backed up and migrated to the current version with the secondFactors table, its rows intact.
// TST-0187: a real version 6 file, made from the statements kept in schema-v6.ts and holding a user, an email account, a
// password and a second factor, is backed up and migrated to the current version with the signInChallenges table, its rows
// intact. TST-0200: a real version 7 file, made from the statements kept in schema-v7.ts and holding a user, an email
// account and an email challenge, is backed up and migrated to the current version with its rows kept and the new fields
// empty. TST-0211: a real version 8 file, made from the statements kept in schema-v8.ts and holding users, is backed up and
// migrated to version 9 with the username column filled from the JSON and its unique index, and a release that reads
// version 8 refuses a version 9 file.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { flows, type TableFields } from "@evo-auth/core/storage";
import { createMemoryClock } from "@evo-auth/core/testing";
import { openSqliteStorage, type OpenInternals, type SqliteAdapter } from "../../src/storage/adapter.js";
import { SqliteFailure, openConnection, type Connection } from "../../src/storage/driver.js";
import { migrate } from "../../src/storage/migrate.js";
import { MIGRATIONS, SchemaVersionRefusal, indexedFieldStep, timestamp, type SchemaPlan } from "../../src/storage/migrations.js";
import { SCHEMA_VERSION } from "../../src/storage/schema.js";
import { SCHEMA_V1_STATEMENTS } from "./schema-v1.js";
import { SCHEMA_V2_STATEMENTS } from "./schema-v2.js";
import { SCHEMA_V3_STATEMENTS } from "./schema-v3.js";
import { SCHEMA_V4_STATEMENTS } from "./schema-v4.js";
import { SCHEMA_V5_STATEMENTS } from "./schema-v5.js";
import { SCHEMA_V6_STATEMENTS } from "./schema-v6.js";
import { SCHEMA_V7_STATEMENTS } from "./schema-v7.js";
import { SCHEMA_V8_STATEMENTS } from "./schema-v8.js";
import { closeAfter, context, freshPath, secondConnection } from "./support.js";

const AT = Date.UTC(2026, 10, 13, 10, 45, 12, 345);
const STAMP = "20261113T104512Z";
const clock = { now: () => AT };

const user = (displayName: string, bannedAt?: number) => ({
  displayName,
  avatarUrl: null,
  createdAt: 1,
  updatedAt: 1,
  publicMetadata: {},
  privateMetadata: {},
  ...(bannedAt === undefined ? {} : { bannedAt }),
});

/** Runs `fn` on a connection of its own to `path`, closed before this returns. */
function withConnection<R>(path: string, fn: (connection: Connection) => R): R {
  const connection = openConnection(path);
  try {
    return fn(connection);
  } finally {
    connection.close();
  }
}

const versionOf = (path: string): number => withConnection(path, (c) => Number(c.get("PRAGMA user_version", [])?.["user_version"]));
const journalOf = (path: string): unknown => withConnection(path, (c) => c.get("PRAGMA journal_mode", [])?.["journal_mode"]);
const hashOf = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");
const copiesOf = (path: string): string[] => readdirSync(dirname(path)).filter((name) => name.startsWith(`${basename(path)}.pre-`));
const columnsOf = (connection: Connection, table: string): string[] => connection.all(`SELECT "name" FROM pragma_table_info(?)`, [table]).map((row) => row["name"] as string);

/** The file's schema as sqlite_schema holds it, whitespace normalised, in name order. */
function schemaOf(path: string): string[] {
  return withConnection(path, (c) =>
    c
      .all(`SELECT "type", "name", "tbl_name", "sql" FROM "sqlite_schema" ORDER BY "name"`, [])
      .map((row) => `${String(row["type"])} ${String(row["name"])} ${String(row["tbl_name"])} ${String(row["sql"] ?? "").replace(/\s+/g, " ")}`),
  );
}

/**
 * An older file: a version 1 file with a banned and an unbanned user, then without users.bannedAt and users.username and
 * their indexes, at `version`, in delete journal mode unless `wal` is set. Returns the users' ids. Both columns go, so the
 * step that adds them back in their order leaves the table as a new file has it.
 */
async function olderFile(path: string, version: number, wal = false): Promise<{ banned: string; plain: string }> {
  const adapter = openSqliteStorage({ path, clock: createMemoryClock() });
  const ids = await adapter.transact(context(), async (tx) => ({ banned: await tx.insert("users", user("Banned", 5)), plain: await tx.insert("users", user("Plain")) }));
  await adapter.close();
  withConnection(path, (c) => {
    c.exec(`DROP INDEX "users_by_bannedAt"`);
    c.exec(`DROP INDEX "users_by_username"`);
    c.exec(`DROP INDEX "users_by_username_unique"`);
    c.exec(`ALTER TABLE "users" DROP COLUMN "bannedAt"`);
    c.exec(`ALTER TABLE "users" DROP COLUMN "username"`);
    c.exec(`PRAGMA user_version = ${version}`);
    if (!wal) c.exec("PRAGMA journal_mode = DELETE");
  });
  return ids;
}

/** A plan to version 3 whose steps record their order; step 3 adds users.bannedAt and users.username and runs `inside` after them. */
function testPlan(calls: number[], inside: (connection: Connection) => void = () => undefined): SchemaPlan {
  return {
    version: 3,
    migrations: [
      { version: 2, step: () => void calls.push(2) },
      {
        version: 3,
        step: (connection) => {
          calls.push(3);
          indexedFieldStep("users", "bannedAt")(connection);
          indexedFieldStep("users", "username")(connection);
          inside(connection as Connection);
        },
      },
    ],
  };
}

function open(path: string, internals: OpenInternals): SqliteAdapter {
  return closeAfter(openSqliteStorage({ path, clock }, internals));
}

describe("an older file", () => {
  it("is copied first, then migrated once by every step in order under BEGIN EXCLUSIVE after the recheck, rows intact", async () => {
    const path = freshPath();
    const ids = await olderFile(path, 1);
    const copy = `${path}.pre-v1-${STAMP}.bak`;
    const calls: number[] = [];
    const seen: Record<string, unknown> = {};
    const adapter = open(path, {
      plan: testPlan(calls, (connection) => {
        // Inside the transaction the version is still 1, and another connection cannot even read: the lock is EXCLUSIVE.
        seen["version"] = Number(connection.get("PRAGMA user_version", [])?.["user_version"]);
        const other = openConnection(path);
        try {
          other.exec("PRAGMA busy_timeout = 0");
          other.get(`SELECT count(*) AS "n" FROM "users"`, []);
          seen["read"] = "allowed";
        } catch (error) {
          seen["read"] = error instanceof SqliteFailure ? error.errcode : error;
        } finally {
          other.close();
        }
      }),
      afterBackup: () => {
        seen["copyBeforeMigration"] = existsSync(copy) && versionOf(path) === 1;
      },
    });

    expect(adapter.opened).toEqual({ kind: "migrated", from: 1, to: 3, backup: copy });
    expect(calls).toEqual([2, 3]);
    expect(seen).toEqual({ copyBeforeMigration: true, version: 1, read: 5 });
    expect(versionOf(path)).toBe(3);
    expect(adapter.pragmas()).toEqual({ journalMode: "wal", synchronous: 2, busyTimeout: 5000 });

    // The rows are intact, and the new column was filled from them: the index finds the banned user.
    const [banned, plain, byIndex] = await adapter.transact(context(), async (tx) => [
      await tx.get("users", ids.banned),
      await tx.get("users", ids.plain),
      (await tx.query("users", "by_bannedAt", { gt: 0 })).map((row) => row._id),
    ]);
    expect(banned).toMatchObject({ displayName: "Banned", bannedAt: 5 });
    expect(plain?.displayName).toBe("Plain");
    expect(byIndex).toEqual([ids.banned]);

    // The copy is the file as it was: version 1, the same rows, no bannedAt column.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(1);
      expect(c.all(`SELECT "_id" FROM "users" ORDER BY "seq"`, []).map((row) => row["_id"])).toEqual([ids.banned, ids.plain]);
      expect(columnsOf(c, "users")).not.toContain("bannedAt");
    });
    await adapter.close();

    // Opened again, it is current: no step runs and no copy is written.
    const again = open(path, { plan: testPlan(calls) });
    expect(again.opened).toEqual({ kind: "current", version: 3 });
    expect(calls).toEqual([2, 3]);
    expect(copiesOf(path)).toEqual([basename(copy)]);
  });

  it("migrated, has the same schema as a new file at that version", async () => {
    const migrated = freshPath();
    await olderFile(migrated, 1, true);
    open(migrated, { plan: testPlan([]) });
    const created = freshPath();
    const fresh = open(created, { plan: testPlan([]) });
    expect(fresh.opened).toEqual({ kind: "fresh" });
    expect(versionOf(created)).toBe(3);
    expect(schemaOf(migrated)).toEqual(schemaOf(created));
    expect(schemaOf(migrated).some((line) => line.startsWith("index users_by_bannedAt "))).toBe(true);
  });

  it("keeps a write another connection makes between the copy and the migration, and applies the steps once", async () => {
    const path = freshPath();
    await olderFile(path, 1);
    const calls: number[] = [];
    const adapter = open(path, {
      plan: testPlan(calls),
      afterBackup: () =>
        withConnection(path, (c) =>
          c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc") VALUES (?, ?, ?)`, ["late-row-id", 9, JSON.stringify({ ...user("Late"), bannedAt: 9 })]),
        ),
    });
    expect(adapter.opened).toMatchObject({ kind: "migrated", from: 1, to: 3 });
    expect(calls).toEqual([2, 3]);
    const [late, banned] = await adapter.transact(context(), async (tx) => [await tx.get("users", "late-row-id"), (await tx.query("users", "by_bannedAt", { gte: 9 })).map((row) => row._id)]);
    expect(late?.displayName).toBe("Late");
    expect(banned).toEqual(["late-row-id"]);
  });

  it("decides again when another connection sets the version between the copy and the migration, removing its copy", async () => {
    const current = freshPath();
    await olderFile(current, 1);
    const calls: number[] = [];
    const adapter = open(current, { plan: testPlan(calls), afterBackup: () => withConnection(current, (c) => c.exec("PRAGMA user_version = 3")) });
    expect(adapter.opened).toEqual({ kind: "current", version: 3 });
    expect(calls).toEqual([]);
    expect(copiesOf(current)).toEqual([]);

    const newer = freshPath();
    await olderFile(newer, 1);
    const refusal = (() => {
      try {
        open(newer, { plan: testPlan(calls), afterBackup: () => withConnection(newer, (c) => c.exec("PRAGMA user_version = 4")) });
      } catch (error) {
        return error;
      }
      return undefined;
    })();
    expect(refusal).toBeInstanceOf(SchemaVersionRefusal);
    expect((refusal as Error).message).toBe("the database file is at schema version 4; this version of @evo-auth/server reads version 3");
    expect(calls).toEqual([]);
    expect(copiesOf(newer)).toEqual([]);
    expect(versionOf(newer)).toBe(4);
  });

  it("is left unchanged when another connection holds the file past busy_timeout, and the copy is removed", { timeout: 30_000 }, async () => {
    const path = freshPath();
    await olderFile(path, 1);
    const before = hashOf(path);
    const holder = secondConnection(path);
    const calls: number[] = [];
    const started = Date.now();
    expect(() => open(path, { plan: testPlan(calls), afterBackup: () => holder.exec("BEGIN IMMEDIATE") })).toThrow(
      "the database file is in use by another connection, so it was not migrated from schema version 1; it is unchanged",
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(4_900);
    holder.exec("ROLLBACK");
    expect(calls).toEqual([]);
    expect(copiesOf(path)).toEqual([]);
    expect(hashOf(path)).toBe(before);
  });

  it("is rolled back whole when a step throws: still at its version, the copy kept, the error naming the step and no row", async () => {
    const path = freshPath();
    await olderFile(path, 1);
    withConnection(path, (c) =>
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc") VALUES (?, ?, ?)`, ["odd-row-id", 9, JSON.stringify({ ...user("Row content 7Q"), bannedAt: "row value 7Q" })]),
    );
    const before = schemaOf(path);
    const calls: number[] = [];
    const plan: SchemaPlan = {
      version: 3,
      migrations: [
        { version: 2, step: (c) => (calls.push(2), c.exec(`ALTER TABLE "users" ADD COLUMN "extra" TEXT`)) },
        { version: 3, step: (c) => (calls.push(3), indexedFieldStep("users", "bannedAt")(c)) },
      ],
    };
    const failure = (() => {
      try {
        open(path, { plan });
      } catch (error) {
        return error as Error;
      }
      return undefined;
    })();
    expect(failure?.message).toBe(`the migration to schema version 3 failed; the database file is unchanged at version 1, and the copy ${basename(path)}.pre-v1-${STAMP}.bak is kept`);
    expect(failure?.message).not.toMatch(/7Q/);
    expect(calls).toEqual([2, 3]);
    expect(versionOf(path)).toBe(1);
    expect(schemaOf(path)).toEqual(before);
    expect(copiesOf(path)).toEqual([`${basename(path)}.pre-v1-${STAMP}.bak`]);
  });

  it("never replaces an existing file with its copy: a taken name moves the copy to -2", async () => {
    const path = freshPath();
    await olderFile(path, 1);
    const taken = `${path}.pre-v1-${STAMP}.bak`;
    writeFileSync(taken, "an older copy");
    const adapter = open(path, { plan: testPlan([]) });
    expect(adapter.opened).toMatchObject({ kind: "migrated", backup: `${path}.pre-v1-${STAMP}-2.bak` });
    expect(readFileSync(taken, "utf8")).toBe("an older copy");
    expect(timestamp(AT)).toBe(STAMP);
  });

  it("is refused when the list has no step from its version", async () => {
    const path = freshPath();
    await olderFile(path, 1);
    const plan: SchemaPlan = { version: 3, migrations: [{ version: 3, step: () => undefined }] };
    expect(() => open(path, { plan })).toThrow("the database file is at schema version 1; this version of @evo-auth/server reads version 3, and has no migration from it");
    expect(copiesOf(path)).toEqual([]);
  });
});

describe("TST-0125: a version 1 file holding users and sessions", () => {
  const session = {
    sessionId: "v1-session-id",
    userId: "v1-user",
    createdAt: 1,
    lastActiveAt: 1,
    expiresAt: 2,
    purgeAt: 3,
    eventsUntil: 1,
    userAgent: "Version One Browser",
    currentGeneration: 0,
    currentNonceHashes: ["v1-hash"],
  };

  /** A version 1 file as a release before passkeys wrote it: its own statements, a user and a session, user_version 1. */
  function versionOneFile(path: string): void {
    withConnection(path, (c) => {
      for (const statement of SCHEMA_V1_STATEMENTS) c.exec(statement);
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, ["v1-user", 1, JSON.stringify(user("Version One")), null]);
      c.run(`INSERT INTO "sessions" ("_id", "_creationTime", "doc", "sessionId", "userId", "purgeAt") VALUES (?, ?, ?, ?, ?, ?)`, [
        "v1-session",
        1,
        JSON.stringify(session),
        session.sessionId,
        session.userId,
        session.purgeAt,
      ]);
      c.exec("PRAGMA user_version = 1");
    });
  }

  it("is backed up, then migrated to the current version by this release's list, its rows intact and the passkeys table present", async () => {
    const path = freshPath();
    versionOneFile(path);
    expect(schemaOf(path).some((line) => line.includes("passkeys"))).toBe(false);
    const copy = `${path}.pre-v1-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(adapter.opened).toEqual({ kind: "migrated", from: 1, to: SCHEMA_VERSION, backup: copy });
    expect(versionOf(path)).toBe(SCHEMA_VERSION);

    const [stored, sessions] = await adapter.transact(context(), async (tx) => [
      await tx.get("users", "v1-user"),
      await tx.query("sessions", "by_sessionId", { eq: [session.sessionId] }),
    ]);
    expect(stored).toMatchObject({ _id: "v1-user", displayName: "Version One" });
    expect(sessions.map((row) => [row._id, row.userId, row.userAgent])).toEqual([["v1-session", "v1-user", "Version One Browser"]]);

    // The new table takes rows, keeps its unique index and answers through both of its indexes.
    const passkey = {
      userId: "v1-user",
      credentialId: "v1-credential",
      credentialIdHash: "h".repeat(43),
      publicKey: "pQECAyYgASFYIA",
      algorithm: -7,
      signCount: 0,
      transports: ["internal"],
      backupEligible: true,
      backedUp: true,
      name: "Passkey on Windows",
      createdAt: 4,
    };
    const id = await adapter.transact(context(), (tx) => tx.insert("passkeys", passkey));
    await expect(adapter.transact(context(), (tx) => tx.insert("passkeys", { ...passkey, userId: "other" }))).rejects.toThrow();
    const [byUser, byHash] = await adapter.transact(context(), async (tx) => [
      (await tx.query("passkeys", "by_userId", { eq: ["v1-user"] })).map((row) => row._id),
      (await tx.query("passkeys", "by_credentialIdHash", { eq: ["h".repeat(43)] })).map((row) => row._id),
    ]);
    expect([byUser, byHash]).toEqual([[id], [id]]);
    await adapter.close();

    // The copy is the file as it was: version 1, its rows, no passkeys table.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(1);
      expect(c.all(`SELECT "_id" FROM "users"`, []).map((row) => row["_id"])).toEqual(["v1-user"]);
      expect(c.all(`SELECT "_id" FROM "sessions"`, []).map((row) => row["_id"])).toEqual(["v1-session"]);
      expect(c.get(`SELECT count(*) AS "n" FROM "sqlite_schema" WHERE "tbl_name" = 'passkeys'`, [])?.["n"]).toBe(0);
    });
    expect(copiesOf(path)).toEqual([basename(copy)]);

    // Opened again it is current, and its schema is a new file's.
    expect(open(path, {}).opened).toEqual({ kind: "current", version: SCHEMA_VERSION });
    const created = freshPath();
    expect(open(created, {}).opened).toEqual({ kind: "fresh" });
    expect(schemaOf(path)).toEqual(schemaOf(created));
    expect(schemaOf(path).filter((line) => line.split(" ")[2] === "passkeys").map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual([
      "table passkeys",
      "index passkeys_by_creationTime",
      "index passkeys_by_credentialIdHash",
      "index passkeys_by_credentialIdHash_unique",
      "index passkeys_by_userId",
      "index sqlite_autoindex_passkeys_1",
    ]);
  });

  it("keeps its webhook deliveries in order and then takes an organisation event type, which its old check refused (ARC-0089)", async () => {
    const path = freshPath();
    versionOneFile(path);
    const insert = `INSERT INTO "webhook_deliveries" ("id", "endpointId", "type", "body", "nextAttemptAt", "attempts", "state") VALUES (?, ?, ?, ?, ?, 0, ?)`;
    withConnection(path, (c) => {
      c.run(insert, ["msg_a", "app", "user.created", '{"type":"user.created"}', 10, "pending"]);
      c.run(insert, ["msg_b", "app", "user.deleted", '{"type":"user.deleted"}', 11, "delivered"]);
      expect(() => c.run(insert, ["msg_x", "app", "organization.created", "{}", 12, "pending"])).toThrow();
    });
    const adapter = open(path, {});
    expect(adapter.opened).toMatchObject({ kind: "migrated", from: 1, to: SCHEMA_VERSION });
    await adapter.close();
    withConnection(path, (c) => {
      c.run(insert, ["msg_c", "orgs", "organizationMembership.created", "{}", 12, "pending"]);
      expect(c.all(`SELECT "seq", "id", "type", "state" FROM "webhook_deliveries" ORDER BY "seq"`, []).map((row) => [Number(row["seq"]), row["id"], row["type"], row["state"]])).toEqual([
        [1, "msg_a", "user.created", "pending"],
        [2, "msg_b", "user.deleted", "delivered"],
        [3, "msg_c", "organizationMembership.created", "pending"],
      ]);
      expect(() => c.run(insert, ["msg_a", "app", "user.updated", "{}", 13, "pending"])).toThrow();
    });
  });
});

describe("TST-0129: a version 2 file holding users, sessions and a passkey", () => {
  const passkey = {
    userId: "v2-user",
    credentialId: "v2-credential",
    credentialIdHash: "p".repeat(43),
    publicKey: "pQECAyYgASFYIA",
    algorithm: -7,
    signCount: 3,
    transports: ["internal"],
    backupEligible: true,
    backedUp: true,
    name: "Passkey on Windows",
    createdAt: 2,
  };
  const session = {
    sessionId: "v2-session-id",
    userId: "v2-user",
    createdAt: 1,
    lastActiveAt: 1,
    expiresAt: 2,
    purgeAt: 3,
    eventsUntil: 1,
    userAgent: "Version Two Browser",
    currentGeneration: 0,
    currentNonceHashes: ["v2-hash"],
  };

  /** A version 2 file as a release before organisations wrote it: its own statements, two users, a session and a passkey. */
  function versionTwoFile(path: string): void {
    withConnection(path, (c) => {
      for (const statement of SCHEMA_V2_STATEMENTS) c.exec(statement);
      for (const [id, name] of [
        ["v2-user", "Version Two"],
        ["v2-other", "Other"],
      ]) {
        c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, [id, 1, JSON.stringify(user(name as string)), null]);
      }
      c.run(`INSERT INTO "sessions" ("_id", "_creationTime", "doc", "sessionId", "userId", "purgeAt") VALUES (?, ?, ?, ?, ?, ?)`, [
        "v2-session",
        1,
        JSON.stringify(session),
        session.sessionId,
        session.userId,
        session.purgeAt,
      ]);
      c.run(`INSERT INTO "passkeys" ("_id", "_creationTime", "doc", "userId", "credentialIdHash") VALUES (?, ?, ?, ?, ?)`, [
        "v2-passkey",
        2,
        JSON.stringify(passkey),
        passkey.userId,
        passkey.credentialIdHash,
      ]);
      c.exec("PRAGMA user_version = 2");
    });
  }

  it("is backed up, then migrated to the current version, its rows intact and the three organisation tables present with their indexes", async () => {
    const path = freshPath();
    versionTwoFile(path);
    const copy = `${path}.pre-v2-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(adapter.opened).toEqual({ kind: "migrated", from: 2, to: SCHEMA_VERSION, backup: copy });
    expect(versionOf(path)).toBe(SCHEMA_VERSION);

    const [users, sessions, passkeys] = await adapter.transact(context(), async (tx) => [
      (await tx.query("users", "by_creationTime")).map((row) => [row._id, row.displayName]),
      (await tx.query("sessions", "by_sessionId", { eq: [session.sessionId] })).map((row) => [row._id, row.userId, row.userAgent, row.activeOrganizationId]),
      (await tx.query("passkeys", "by_credentialIdHash", { eq: [passkey.credentialIdHash] })).map((row) => [row._id, row.userId, row.signCount]),
    ]);
    expect(users).toEqual([
      ["v2-user", "Version Two"],
      ["v2-other", "Other"],
    ]);
    expect(sessions).toEqual([["v2-session", "v2-user", "Version Two Browser", undefined]]);
    expect(passkeys).toEqual([["v2-passkey", "v2-user", 3]]);

    // The new tables take rows, keep their unique indexes and answer through their indexes.
    const organization = {
      name: "Acme",
      slug: "acme",
      imageUrl: null,
      createdBy: "v2-user",
      createdAt: 5,
      updatedAt: 5,
      publicMetadata: {},
      privateMetadata: {},
      memberCount: 1,
    };
    const [orgId, memberId, invitationId] = await adapter.transact(context(), async (tx) => {
      const id = await tx.insert("organizations", organization);
      return [
        id,
        await tx.insert("memberships", { organizationId: id, userId: "v2-user", role: "admin", createdAt: 5, updatedAt: 5 }),
        await tx.insert("invitations", { organizationId: id, role: "member", tokenHash: "t".repeat(43), invitedBy: "v2-user", createdAt: 5, expiresAt: 9 }),
      ];
    });
    await expect(adapter.transact(context(), (tx) => tx.insert("organizations", { ...organization, name: "Other" }))).rejects.toThrow();
    await expect(
      adapter.transact(context(), (tx) => tx.insert("memberships", { organizationId: orgId, userId: "v2-user", role: "member", createdAt: 6, updatedAt: 6 })),
    ).rejects.toThrow();
    await expect(
      adapter.transact(context(), (tx) => tx.insert("invitations", { organizationId: orgId, role: "admin", tokenHash: "t".repeat(43), invitedBy: "v2-other", createdAt: 6, expiresAt: 9 })),
    ).rejects.toThrow();
    const found = await adapter.transact(context(), async (tx) => [
      (await tx.query("organizations", "by_slug", { eq: ["acme"] })).map((row) => row._id),
      (await tx.query("memberships", "by_organizationId_userId", { eq: [orgId, "v2-user"] })).map((row) => row._id),
      (await tx.query("memberships", "by_userId", { eq: ["v2-user"] })).map((row) => row._id),
      (await tx.query("memberships", "by_organizationId", { eq: [orgId] })).map((row) => row._id),
      (await tx.query("invitations", "by_tokenHash", { eq: ["t".repeat(43)] })).map((row) => row._id),
      (await tx.query("invitations", "by_expiresAt", { lte: 9 })).map((row) => row._id),
    ]);
    expect(found).toEqual([[orgId], [memberId], [memberId], [memberId], [invitationId], [invitationId]]);
    await adapter.close();

    // The copy is the file as it was: version 2, its rows, no organisation table.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(2);
      expect(c.all(`SELECT "_id" FROM "passkeys"`, []).map((row) => row["_id"])).toEqual(["v2-passkey"]);
      expect(c.get(`SELECT count(*) AS "n" FROM "sqlite_schema" WHERE "tbl_name" IN ('organizations', 'memberships', 'invitations')`, [])?.["n"]).toBe(0);
    });

    // Opened again it is current, and its schema is a new file's.
    expect(open(path, {}).opened).toEqual({ kind: "current", version: SCHEMA_VERSION });
    const created = freshPath();
    expect(open(created, {}).opened).toEqual({ kind: "fresh" });
    expect(schemaOf(path)).toEqual(schemaOf(created));
    const objects = (table: string) => schemaOf(path).filter((line) => line.split(" ")[2] === table).map((line) => line.split(" ").slice(0, 2).join(" "));
    expect(objects("organizations")).toEqual([
      "table organizations",
      "index organizations_by_creationTime",
      "index organizations_by_slug",
      "index organizations_by_slug_unique",
      "index sqlite_autoindex_organizations_1",
    ]);
    expect(objects("memberships")).toEqual([
      "table memberships",
      "index memberships_by_creationTime",
      "index memberships_by_organizationId",
      "index memberships_by_organizationId_userId",
      "index memberships_by_organizationId_userId_unique",
      "index memberships_by_userId",
      "index sqlite_autoindex_memberships_1",
    ]);
    expect(objects("invitations")).toEqual([
      "table invitations",
      "index invitations_by_creationTime",
      "index invitations_by_expiresAt",
      "index invitations_by_organizationId",
      "index invitations_by_tokenHash",
      "index invitations_by_tokenHash_unique",
      "index sqlite_autoindex_invitations_1",
    ]);
  });
});

describe("TST-0157: a version 3 file holding a user, an account, a session and an organisation", () => {
  /** A version 3 file as a release before email challenges wrote it: its own statements and a few rows, user_version 3. */
  function versionThreeFile(path: string): void {
    withConnection(path, (c) => {
      for (const statement of SCHEMA_V3_STATEMENTS) c.exec(statement);
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, ["v3-user", 1, JSON.stringify(user("Version Three")), null]);
      const account = { userId: "v3-user", provider: "github", providerUserId: "42", login: "three", linkedAt: 1 };
      c.run(`INSERT INTO "accounts" ("_id", "_creationTime", "doc", "provider", "providerUserId", "userId") VALUES (?, ?, ?, ?, ?, ?)`, [
        "v3-account",
        1,
        JSON.stringify(account),
        account.provider,
        account.providerUserId,
        account.userId,
      ]);
      const organization = { name: "Acme", slug: "acme", imageUrl: null, createdBy: "v3-user", createdAt: 1, updatedAt: 1, publicMetadata: {}, privateMetadata: {}, memberCount: 1 };
      c.run(`INSERT INTO "organizations" ("_id", "_creationTime", "doc", "slug") VALUES (?, ?, ?, ?)`, ["v3-org", 1, JSON.stringify(organization), "acme"]);
      c.exec("PRAGMA user_version = 3");
    });
  }

  it("is backed up, then migrated to the current version, its rows intact and the email challenges table present with its indexes", async () => {
    const path = freshPath();
    versionThreeFile(path);
    expect(schemaOf(path).some((line) => line.includes("emailChallenges"))).toBe(false);
    const copy = `${path}.pre-v3-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(adapter.opened).toEqual({ kind: "migrated", from: 3, to: SCHEMA_VERSION, backup: copy });
    expect(versionOf(path)).toBe(SCHEMA_VERSION);

    const [users, accounts, organizations] = await adapter.transact(context(), async (tx) => [
      (await tx.query("users", "by_creationTime")).map((row) => [row._id, row.displayName]),
      (await tx.query("accounts", "by_provider_providerUserId", { eq: ["github", "42"] })).map((row) => [row._id, row.userId, row.login]),
      (await tx.query("organizations", "by_slug", { eq: ["acme"] })).map((row) => [row._id, row.name, row.memberCount]),
    ]);
    expect(users).toEqual([["v3-user", "Version Three"]]);
    expect(accounts).toEqual([["v3-account", "v3-user", "three"]]);
    expect(organizations).toEqual([["v3-org", "Acme", 1]]);

    // The new table takes rows, keeps its unique index and answers through its three indexes.
    const challenge = {
      purpose: "sign_in" as const,
      emailLower: "ada@example.com",
      codeHash: "c".repeat(43),
      linkHash: "l".repeat(43),
      attempts: 0,
      binding: "b".repeat(22),
      expiresAt: 600_001,
    };
    const id = await adapter.transact(context(), (tx) => tx.insert("emailChallenges", challenge));
    await expect(adapter.transact(context(), (tx) => tx.insert("emailChallenges", { ...challenge, emailLower: "bob@example.com" }))).rejects.toThrow();
    const found = await adapter.transact(context(), async (tx) => [
      (await tx.query("emailChallenges", "by_linkHash", { eq: ["l".repeat(43)] })).map((row) => row._id),
      (await tx.query("emailChallenges", "by_emailLower", { eq: ["ada@example.com"] })).map((row) => row._id),
      (await tx.query("emailChallenges", "by_expiresAt", { lte: 600_001 })).map((row) => row._id),
    ]);
    expect(found).toEqual([[id], [id], [id]]);
    await adapter.close();

    // The copy is the file as it was: version 3, its rows, no email challenges table.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(3);
      expect(c.all(`SELECT "_id" FROM "organizations"`, []).map((row) => row["_id"])).toEqual(["v3-org"]);
      expect(c.get(`SELECT count(*) AS "n" FROM "sqlite_schema" WHERE "tbl_name" = 'emailChallenges'`, [])?.["n"]).toBe(0);
    });

    // Opened again it is current, and its schema is a new file's.
    expect(open(path, {}).opened).toEqual({ kind: "current", version: SCHEMA_VERSION });
    const created = freshPath();
    expect(open(created, {}).opened).toEqual({ kind: "fresh" });
    expect(schemaOf(path)).toEqual(schemaOf(created));
    expect(schemaOf(path).filter((line) => line.split(" ")[2] === "emailChallenges").map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual([
      "table emailChallenges",
      "index emailChallenges_by_creationTime",
      "index emailChallenges_by_emailLower",
      "index emailChallenges_by_expiresAt",
      "index emailChallenges_by_linkHash",
      "index emailChallenges_by_linkHash_unique",
      "index emailChallenges_by_userId",
      "index sqlite_autoindex_emailChallenges_1",
    ]);
  });
});

describe("TST-0162: a version 4 file holding a user, an email account and an email challenge", () => {
  /** A version 4 file as a release before passwords wrote it: its own statements and a few rows, user_version 4. */
  function versionFourFile(path: string): void {
    withConnection(path, (c) => {
      for (const statement of SCHEMA_V4_STATEMENTS) c.exec(statement);
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, ["v4-user", 1, JSON.stringify(user("Version Four")), null]);
      const account = { userId: "v4-user", provider: "email", providerUserId: "ada@example.test", login: "ada@example.test", linkedAt: 1, emailLower: "ada@example.test" };
      c.run(`INSERT INTO "accounts" ("_id", "_creationTime", "doc", "provider", "providerUserId", "userId", "emailLower") VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        "v4-account",
        1,
        JSON.stringify(account),
        account.provider,
        account.providerUserId,
        account.userId,
        account.emailLower,
      ]);
      const challenge = { purpose: "sign_in", emailLower: "ada@example.test", codeHash: "c".repeat(43), attempts: 0, binding: "b".repeat(22), expiresAt: 600_001 };
      c.run(`INSERT INTO "emailChallenges" ("_id", "_creationTime", "doc", "linkHash", "emailLower", "expiresAt") VALUES (?, ?, ?, ?, ?, ?)`, [
        "v4-challenge",
        1,
        JSON.stringify(challenge),
        null,
        challenge.emailLower,
        challenge.expiresAt,
      ]);
      const add = { ...challenge, purpose: "verify_address", emailLower: "new@example.test", userId: "v4-user", sessionId: "v4-session", binding: "d".repeat(22) };
      c.run(`INSERT INTO "emailChallenges" ("_id", "_creationTime", "doc", "linkHash", "emailLower", "expiresAt") VALUES (?, ?, ?, ?, ?, ?)`, [
        "v4-add",
        2,
        JSON.stringify(add),
        null,
        add.emailLower,
        add.expiresAt,
      ]);
      c.exec("PRAGMA user_version = 4");
    });
  }

  it("is backed up, then migrated to the current version, its rows intact, the passwords table present with its indexes and the challenges indexed by user", async () => {
    const path = freshPath();
    versionFourFile(path);
    expect(schemaOf(path).some((line) => line.includes("passwords"))).toBe(false);
    const copy = `${path}.pre-v4-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(adapter.opened).toEqual({ kind: "migrated", from: 4, to: SCHEMA_VERSION, backup: copy });
    expect(versionOf(path)).toBe(SCHEMA_VERSION);

    const [users, accounts, challenges] = await adapter.transact(context(), async (tx) => [
      (await tx.query("users", "by_creationTime")).map((row) => [row._id, row.displayName]),
      (await tx.query("accounts", "by_emailLower", { eq: ["ada@example.test"] })).map((row) => [row._id, row.userId, row.provider]),
      (await tx.query("emailChallenges", "by_emailLower", { eq: ["ada@example.test"] })).map((row) => [row._id, row.purpose]),
    ]);
    expect(users).toEqual([["v4-user", "Version Four"]]);
    expect(accounts).toEqual([["v4-account", "v4-user", "email"]]);
    expect(challenges).toEqual([["v4-challenge", "sign_in"]]);
    // The userId column is filled from each row's JSON, so a pending address change is found by its user.
    const byUser = await adapter.transact(context(), async (tx) => (await tx.query("emailChallenges", "by_userId", { eq: ["v4-user"] })).map((row) => row._id));
    expect(byUser).toEqual(["v4-add"]);

    // The new table takes a row, keeps one password per account and answers through its index.
    const password = { userId: "v4-user", accountId: "v4-account", hash: "$evo-pbkdf2-sha256$i=600000$p=1$salt$hash", failedCount: 0, updatedAt: 1 };
    const id = await adapter.transact(context(), (tx) => tx.insert("passwords", password));
    await expect(adapter.transact(context(), (tx) => tx.insert("passwords", { ...password, hash: "another" }))).rejects.toThrow();
    const found = await adapter.transact(context(), async (tx) => (await tx.query("passwords", "by_accountId", { eq: ["v4-account"] })).map((row) => row._id));
    expect(found).toEqual([id]);
    await adapter.close();

    // The copy is the file as it was: version 4, its rows, no passwords table.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(4);
      expect(c.all(`SELECT "_id" FROM "emailChallenges" ORDER BY "seq"`, []).map((row) => row["_id"])).toEqual(["v4-challenge", "v4-add"]);
      expect(c.get(`SELECT count(*) AS "n" FROM "sqlite_schema" WHERE "tbl_name" = 'passwords'`, [])?.["n"]).toBe(0);
    });

    // Opened again it is current, and its schema is a new file's.
    expect(open(path, {}).opened).toEqual({ kind: "current", version: SCHEMA_VERSION });
    const created = freshPath();
    expect(open(created, {}).opened).toEqual({ kind: "fresh" });
    expect(schemaOf(path)).toEqual(schemaOf(created));
    expect(schemaOf(path).filter((line) => line.split(" ")[2] === "passwords").map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual([
      "table passwords",
      "index passwords_by_accountId",
      "index passwords_by_accountId_unique",
      "index passwords_by_creationTime",
      "index sqlite_autoindex_passwords_1",
    ]);
  });
});

describe("TST-0182: a version 5 file holding a user, an email account, a password and an email challenge", () => {
  /** A version 5 file as a release before two-step sign-in wrote it: its own statements and a few rows, user_version 5. */
  function versionFiveFile(path: string): void {
    withConnection(path, (c) => {
      for (const statement of SCHEMA_V5_STATEMENTS) c.exec(statement);
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, ["v5-user", 1, JSON.stringify(user("Version Five")), null]);
      const account = { userId: "v5-user", provider: "email", providerUserId: "ada@example.test", login: "ada@example.test", linkedAt: 1, emailLower: "ada@example.test" };
      c.run(`INSERT INTO "accounts" ("_id", "_creationTime", "doc", "provider", "providerUserId", "userId", "emailLower") VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        "v5-account",
        1,
        JSON.stringify(account),
        account.provider,
        account.providerUserId,
        account.userId,
        account.emailLower,
      ]);
      const password = { userId: "v5-user", accountId: "v5-account", hash: "$evo-pbkdf2-sha256$i=600000$p=1$salt$hash", failedCount: 0, updatedAt: 1 };
      c.run(`INSERT INTO "passwords" ("_id", "_creationTime", "doc", "accountId") VALUES (?, ?, ?, ?)`, ["v5-password", 1, JSON.stringify(password), password.accountId]);
      const challenge = { purpose: "sign_in", emailLower: "ada@example.test", codeHash: "c".repeat(43), attempts: 0, binding: "b".repeat(22), expiresAt: 600_001 };
      c.run(`INSERT INTO "emailChallenges" ("_id", "_creationTime", "doc", "linkHash", "emailLower", "expiresAt", "userId") VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        "v5-challenge",
        1,
        JSON.stringify(challenge),
        null,
        challenge.emailLower,
        challenge.expiresAt,
        null,
      ]);
      c.exec("PRAGMA user_version = 5");
    });
  }

  it("is backed up, then migrated to the current version, its rows intact and the secondFactors table present with its indexes", async () => {
    const path = freshPath();
    versionFiveFile(path);
    expect(schemaOf(path).some((line) => line.includes("secondFactors"))).toBe(false);
    const copy = `${path}.pre-v5-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(adapter.opened).toEqual({ kind: "migrated", from: 5, to: SCHEMA_VERSION, backup: copy });
    expect(versionOf(path)).toBe(SCHEMA_VERSION);

    const [users, passwords, challenges] = await adapter.transact(context(), async (tx) => [
      (await tx.query("users", "by_creationTime")).map((row) => [row._id, row.displayName]),
      (await tx.query("passwords", "by_accountId", { eq: ["v5-account"] })).map((row) => [row._id, row.userId]),
      (await tx.query("emailChallenges", "by_emailLower", { eq: ["ada@example.test"] })).map((row) => [row._id, row.purpose]),
    ]);
    expect(users).toEqual([["v5-user", "Version Five"]]);
    expect(passwords).toEqual([["v5-password", "v5-user"]]);
    expect(challenges).toEqual([["v5-challenge", "sign_in"]]);

    // The new table takes a row, keeps one authenticator per user and kind, and answers through both of its indexes.
    const factor = { userId: "v5-user", kind: "totp", secretSealed: "s".repeat(74), lastUsedStep: null, backupCodeHashes: [], createdAt: 7 } as const;
    const id = await adapter.transact(context(), (tx) => tx.insert("secondFactors", factor));
    await expect(adapter.transact(context(), (tx) => tx.insert("secondFactors", { ...factor, createdAt: 8 }))).rejects.toThrow();
    const [byUser, unconfirmed] = await adapter.transact(context(), async (tx) => [
      (await tx.query("secondFactors", "by_userId_kind", { eq: ["v5-user", "totp"] })).map((row) => row._id),
      (await tx.query("secondFactors", "by_confirmedAt_createdAt", { eq: [undefined], lte: 7 })).map((row) => row._id),
    ]);
    expect([byUser, unconfirmed]).toEqual([[id], [id]]);
    await adapter.close();

    // The copy is the file as it was: version 5, its rows, no secondFactors table.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(5);
      expect(c.all(`SELECT "_id" FROM "passwords" ORDER BY "seq"`, []).map((row) => row["_id"])).toEqual(["v5-password"]);
      expect(c.get(`SELECT count(*) AS "n" FROM "sqlite_schema" WHERE "tbl_name" = 'secondFactors'`, [])?.["n"]).toBe(0);
    });

    // Opened again it is current, and its schema is a new file's.
    expect(open(path, {}).opened).toEqual({ kind: "current", version: SCHEMA_VERSION });
    const created = freshPath();
    expect(open(created, {}).opened).toEqual({ kind: "fresh" });
    expect(schemaOf(path)).toEqual(schemaOf(created));
    expect(schemaOf(path).filter((line) => line.split(" ")[2] === "secondFactors").map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual([
      "table secondFactors",
      "index secondFactors_by_confirmedAt_createdAt",
      "index secondFactors_by_creationTime",
      "index secondFactors_by_userId_kind",
      "index secondFactors_by_userId_kind_unique",
      "index sqlite_autoindex_secondFactors_1",
    ]);
  });
});

describe("TST-0187: a version 6 file holding a user, an email account, a password and a second factor", () => {
  /** A version 6 file as a release before the second step at sign-in wrote it: its own statements and rows, user_version 6. */
  function versionSixFile(path: string): void {
    withConnection(path, (c) => {
      for (const statement of SCHEMA_V6_STATEMENTS) c.exec(statement);
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, ["v6-user", 1, JSON.stringify(user("Version Six")), null]);
      const account = { userId: "v6-user", provider: "email", providerUserId: "ada@example.test", login: "ada@example.test", linkedAt: 1, emailLower: "ada@example.test" };
      c.run(`INSERT INTO "accounts" ("_id", "_creationTime", "doc", "provider", "providerUserId", "userId", "emailLower") VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        "v6-account",
        1,
        JSON.stringify(account),
        account.provider,
        account.providerUserId,
        account.userId,
        account.emailLower,
      ]);
      const password = { userId: "v6-user", accountId: "v6-account", hash: "$evo-pbkdf2-sha256$i=600000$p=1$salt$hash", failedCount: 0, updatedAt: 1 };
      c.run(`INSERT INTO "passwords" ("_id", "_creationTime", "doc", "accountId") VALUES (?, ?, ?, ?)`, ["v6-password", 1, JSON.stringify(password), password.accountId]);
      const factor = { userId: "v6-user", kind: "totp", secretSealed: "s".repeat(74), lastUsedStep: 9, confirmedAt: 2, backupCodeHashes: ["h".repeat(43)], createdAt: 1 };
      c.run(`INSERT INTO "secondFactors" ("_id", "_creationTime", "doc", "userId", "kind", "confirmedAt", "createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        "v6-factor",
        1,
        JSON.stringify(factor),
        factor.userId,
        factor.kind,
        factor.confirmedAt,
        factor.createdAt,
      ]);
      c.exec("PRAGMA user_version = 6");
    });
  }

  it("is backed up, then migrated to the current version, its rows intact and the signInChallenges table present with its indexes", async () => {
    const path = freshPath();
    versionSixFile(path);
    expect(schemaOf(path).some((line) => line.includes("signInChallenges"))).toBe(false);
    const copy = `${path}.pre-v6-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(adapter.opened).toEqual({ kind: "migrated", from: 6, to: SCHEMA_VERSION, backup: copy });
    expect(versionOf(path)).toBe(SCHEMA_VERSION);

    const [users, passwords, factors] = await adapter.transact(context(), async (tx) => [
      (await tx.query("users", "by_creationTime")).map((row) => [row._id, row.displayName]),
      (await tx.query("passwords", "by_accountId", { eq: ["v6-account"] })).map((row) => [row._id, row.userId]),
      (await tx.query("secondFactors", "by_userId_kind", { eq: ["v6-user", "totp"] })).map((row) => [row._id, row.confirmedAt, row.backupCodeHashes.length]),
    ]);
    expect(users).toEqual([["v6-user", "Version Six"]]);
    expect(passwords).toEqual([["v6-password", "v6-user"]]);
    expect(factors).toEqual([["v6-factor", 2, 1]]);

    // The new table takes a row, keeps one row per challenge id, and answers through each of its indexes.
    const challenge = {
      challengeId: "c".repeat(22),
      userId: "v6-user",
      firstFactor: "password",
      bindingHash: "b".repeat(43),
      attempts: 0,
      setupOnly: false,
      expiresAt: 600_007,
      createdAt: 7,
    } as const;
    const id = await adapter.transact(context(), (tx) => tx.insert("signInChallenges", challenge));
    await expect(adapter.transact(context(), (tx) => tx.insert("signInChallenges", { ...challenge, createdAt: 8 }))).rejects.toThrow();
    const [byId, byUser, expired] = await adapter.transact(context(), async (tx) => [
      (await tx.query("signInChallenges", "by_challengeId", { eq: ["c".repeat(22)] })).map((row) => row._id),
      (await tx.query("signInChallenges", "by_userId", { eq: ["v6-user"] })).map((row) => row._id),
      (await tx.query("signInChallenges", "by_expiresAt", { lte: 600_007 })).map((row) => row._id),
    ]);
    expect([byId, byUser, expired]).toEqual([[id], [id], [id]]);
    await adapter.close();

    // The copy is the file as it was: version 6, its rows, no signInChallenges table.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(6);
      expect(c.all(`SELECT "_id" FROM "secondFactors" ORDER BY "seq"`, []).map((row) => row["_id"])).toEqual(["v6-factor"]);
      expect(c.get(`SELECT count(*) AS "n" FROM "sqlite_schema" WHERE "tbl_name" = 'signInChallenges'`, [])?.["n"]).toBe(0);
    });

    // Opened again it is current, and its schema is a new file's.
    expect(open(path, {}).opened).toEqual({ kind: "current", version: SCHEMA_VERSION });
    const created = freshPath();
    expect(open(created, {}).opened).toEqual({ kind: "fresh" });
    expect(schemaOf(path)).toEqual(schemaOf(created));
    expect(schemaOf(path).filter((line) => line.split(" ")[2] === "signInChallenges").map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual([
      "table signInChallenges",
      "index signInChallenges_by_challengeId",
      "index signInChallenges_by_challengeId_unique",
      "index signInChallenges_by_creationTime",
      "index signInChallenges_by_expiresAt",
      "index signInChallenges_by_userId",
      "index sqlite_autoindex_signInChallenges_1",
    ]);
  });
});

describe("TST-0200: a version 7 file holding a user, an email account and an email challenge", () => {
  /** A version 7 file as a release before passkey sign-up wrote it: its own statements and rows, user_version 7. */
  function versionSevenFile(path: string): void {
    withConnection(path, (c) => {
      for (const statement of SCHEMA_V7_STATEMENTS) c.exec(statement);
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, ["v7-user", 1, JSON.stringify(user("Version Seven")), null]);
      const account = { userId: "v7-user", provider: "email", providerUserId: "ada@example.test", login: "ada@example.test", linkedAt: 1, emailLower: "ada@example.test" };
      c.run(`INSERT INTO "accounts" ("_id", "_creationTime", "doc", "provider", "providerUserId", "userId", "emailLower") VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        "v7-account",
        1,
        JSON.stringify(account),
        account.provider,
        account.providerUserId,
        account.userId,
        account.emailLower,
      ]);
      const challenge = { purpose: "sign_in", emailLower: "bob@example.test", attempts: 0, binding: "b".repeat(22), expiresAt: 600_001 };
      c.run(`INSERT INTO "emailChallenges" ("_id", "_creationTime", "doc", "linkHash", "emailLower", "expiresAt", "userId") VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        "v7-challenge",
        1,
        JSON.stringify(challenge),
        null,
        challenge.emailLower,
        challenge.expiresAt,
        null,
      ]);
      c.exec("PRAGMA user_version = 7");
    });
  }

  it("is backed up, then migrated to the current version with its rows kept and the new fields empty, and the new fields round-trip", async () => {
    const path = freshPath();
    versionSevenFile(path);
    const copy = `${path}.pre-v7-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(adapter.opened).toEqual({ kind: "migrated", from: 7, to: SCHEMA_VERSION, backup: copy });
    expect(versionOf(path)).toBe(SCHEMA_VERSION);

    const [users, challenges] = await adapter.transact(context(), async (tx) => [
      (await tx.query("users", "by_creationTime")).map((row) => [row._id, row.displayName, row.passkeyUserHandle ?? null]),
      (await tx.query("emailChallenges", "by_emailLower", { eq: ["bob@example.test"] })).map((row) => [row._id, row.purpose, row.verifiedAt ?? null, row.userHandle ?? null, row.noticedAt ?? null]),
    ]);
    expect(users).toEqual([["v7-user", "Version Seven", null]]);
    expect(challenges).toEqual([["v7-challenge", "sign_in", null, null, null]]);

    // The new purpose and fields are written and read back.
    const [userId, challengeId] = await adapter.transact(context(), async (tx) => [
      await tx.insert("users", { ...user("Passkey Person"), passkeyUserHandle: "h".repeat(22) }),
      await tx.insert("emailChallenges", {
        purpose: "sign_up_passkey",
        emailLower: "cy@example.test",
        attempts: 0,
        binding: "c".repeat(22),
        verifiedAt: 5,
        userHandle: "u".repeat(22),
        noticedAt: 6,
        expiresAt: 300_005,
      }),
    ]);
    const [storedUser, storedChallenge] = await adapter.transact(context(), async (tx) => [await tx.get("users", userId), await tx.get("emailChallenges", challengeId)]);
    expect(storedUser?.passkeyUserHandle).toBe("h".repeat(22));
    expect([storedChallenge?.purpose, storedChallenge?.verifiedAt, storedChallenge?.userHandle, storedChallenge?.noticedAt]).toEqual(["sign_up_passkey", 5, "u".repeat(22), 6]);
    await adapter.close();

    // The copy is the file as it was, at version 7.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(7);
      expect(c.all(`SELECT "_id" FROM "emailChallenges" ORDER BY "seq"`, []).map((row) => row["_id"])).toEqual(["v7-challenge"]);
    });

    // Opened again it is current, and its schema is a new file's.
    expect(open(path, {}).opened).toEqual({ kind: "current", version: SCHEMA_VERSION });
    const created = freshPath();
    expect(open(created, {}).opened).toEqual({ kind: "fresh" });
    expect(schemaOf(path)).toEqual(schemaOf(created));
  });
});

describe("TST-0211: a version 8 file holding users", () => {
  /**
   * A version 8 file as a release before usernames wrote it: its own statements and rows, user_version 8. One row's JSON
   * holds a username, as no release wrote, so the test shows the column is filled from the JSON and not left empty.
   */
  function versionEightFile(path: string): void {
    withConnection(path, (c) => {
      for (const statement of SCHEMA_V8_STATEMENTS) c.exec(statement);
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, ["v8-ada", 1, JSON.stringify({ ...user("Ada"), username: "ada" }), null]);
      c.run(`INSERT INTO "users" ("_id", "_creationTime", "doc", "bannedAt") VALUES (?, ?, ?, ?)`, ["v8-bob", 2, JSON.stringify(user("Bob", 7)), 7]);
      c.exec("PRAGMA user_version = 8");
    });
  }

  it("is backed up, then migrated to version 9 with its rows kept, the username column filled from the JSON and kept unique", async () => {
    const path = freshPath();
    versionEightFile(path);
    const copy = `${path}.pre-v8-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(SCHEMA_VERSION).toBe(9);
    expect(adapter.opened).toEqual({ kind: "migrated", from: 8, to: 9, backup: copy });
    expect(versionOf(path)).toBe(9);

    const [all, named, banned] = await adapter.transact(context(), async (tx) => [
      (await tx.query("users", "by_creationTime")).map((row) => [row._id, row.displayName, row.username ?? null]),
      (await tx.query("users", "by_username", { eq: ["ada"] })).map((row) => row._id),
      (await tx.query("users", "by_bannedAt", { eq: [7] })).map((row) => row._id),
    ]);
    expect(all).toEqual([
      ["v8-ada", "Ada", "ada"],
      ["v8-bob", "Bob", null],
    ]);
    expect(named).toEqual(["v8-ada"]);
    expect(banned).toEqual(["v8-bob"]);

    // The unique index holds: another user cannot take the name, and a freed name can be taken.
    await expect(adapter.transact(context(), (tx) => tx.patch("users", "v8-bob", { username: "ada" }))).rejects.toThrow();
    await adapter.transact(context(), (tx) => tx.patch("users", "v8-ada", { username: undefined }));
    await adapter.transact(context(), (tx) => tx.patch("users", "v8-bob", { username: "ada" }));
    expect(await adapter.transact(context(), async (tx) => (await tx.query("users", "by_username", { eq: ["ada"] })).map((row) => row._id))).toEqual(["v8-bob"]);
    await adapter.close();

    // The copy is the file as it was, at version 8.
    withConnection(copy, (c) => {
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(8);
      expect(columnsOf(c, "users")).not.toContain("username");
    });

    // Opened again it is current, and its schema is a new file's.
    expect(open(path, {}).opened).toEqual({ kind: "current", version: 9 });
    const created = freshPath();
    expect(open(created, {}).opened).toEqual({ kind: "fresh" });
    expect(schemaOf(path)).toEqual(schemaOf(created));
  });

  it("is refused, unchanged, by a release that reads version 8", async () => {
    const path = freshPath();
    await open(path, {}).close();
    expect(versionOf(path)).toBe(9);
    const before = hashOf(path);
    const releaseEight: SchemaPlan = { version: 8, migrations: MIGRATIONS.filter((migration) => migration.version <= 8) };
    expect(() => open(path, { plan: releaseEight })).toThrow("the database file is at schema version 9; this version of @evo-auth/server reads version 8");
    expect(hashOf(path)).toBe(before);
  });
});

describe("a version 3 file's organisation row", () => {
  it("is read with its stored memberCount, which is required: no count is worked out from the memberships (review 14 section 13 ruling 4)", async () => {
    const path = freshPath();
    const adapter = open(path, {});
    const policy = {
      roles: { admin: ["org:memberships:manage"], member: [] },
      creatorRole: "admin",
      creation: "anyone",
      adminUserIds: [],
      createLimit: { limit: 10, windowSeconds: 600 },
    } as const;
    const app = { kind: "app" } as const;
    const [orgId, joiner] = await adapter.transact(context(), async (tx) => {
      const owner = await tx.insert("users", user("Owner"));
      const other = await tx.insert("users", user("Joiner"));
      // A stored count that differs from the one membership row, so a count worked out when reading would show.
      const fields: TableFields["organizations"] = {
        name: "Acme",
        slug: "acme",
        imageUrl: null,
        createdBy: owner,
        createdAt: 5,
        updatedAt: 5,
        publicMetadata: {},
        privateMetadata: {},
        memberCount: 7,
      };
      const id = await tx.insert("organizations", fields);
      await tx.insert("memberships", { organizationId: id, userId: owner, role: "admin", createdAt: 5, updatedAt: 5 });
      return [id, other];
    });
    const read = () => adapter.transact(context(), (tx) => flows.getOrganization(tx, app, orgId, policy));
    const before = await read();
    expect(before.outcome === "found" ? before.organization.memberCount : null).toBe(7);
    expect(await adapter.transact(context(), (tx) => flows.addMember(tx, app, orgId, joiner, "member", policy))).toEqual({ outcome: "added" });
    const stored = await adapter.transact(context(), (tx) => tx.get("organizations", orgId));
    expect(stored?.memberCount).toBe(8);
  });
});

describe("a newer file", () => {
  it("is refused naming both versions, and not a byte of it changes", async () => {
    for (const [version, plan] of [
      [SCHEMA_VERSION + 1, undefined],
      [4, testPlan([])],
    ] as const) {
      const path = freshPath();
      await olderFile(path, version);
      const before = hashOf(path);
      expect(() => open(path, plan === undefined ? {} : { plan })).toThrow(
        `the database file is at schema version ${version}; this version of @evo-auth/server reads version ${plan === undefined ? SCHEMA_VERSION : 3}`,
      );
      expect(hashOf(path)).toBe(before);
      expect(journalOf(path)).toBe("delete");
      expect(copiesOf(path)).toEqual([]);
    }
  });
});

describe("migrate", () => {
  it("reports a migration with the copy's file name, then current, and refuses a newer file and a missing one as values", async () => {
    const path = freshPath();
    await olderFile(path, 1);
    expect(await migrate({ path, clock }, { plan: testPlan([]) })).toEqual({ outcome: "migrated", from: 1, to: 3, backup: `${basename(path)}.pre-v1-${STAMP}.bak` });
    expect(await migrate({ path, clock }, { plan: testPlan([]) })).toEqual({ outcome: "current", version: 3 });
    withConnection(path, (c) => c.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`));
    expect(await migrate({ path, clock })).toEqual({
      outcome: "refused",
      reason: `the database file is at schema version ${SCHEMA_VERSION + 1}; this version of @evo-auth/server reads version ${SCHEMA_VERSION}`,
    });
    const missing = freshPath();
    expect(await migrate({ path: missing })).toEqual({ outcome: "refused", reason: "there is no database file at that path" });
    expect(existsSync(missing)).toBe(false);
  });
});

describe("backup", () => {
  const backupFolder = (): string => {
    const folder = `${freshPath()}-backups`;
    mkdirSync(folder);
    return folder;
  };

  it("copies the committed rows only, while another connection holds an uncommitted write, and the copy opens in WAL", async () => {
    const path = freshPath();
    const adapter = open(path, {});
    const committed = await adapter.transact(context(), (tx) => tx.insert("users", user("Committed")));
    const writer = secondConnection(path);
    writer.exec("BEGIN IMMEDIATE");
    writer.run(`INSERT INTO "users" ("_id", "_creationTime", "doc") VALUES (?, ?, ?)`, ["uncommitted-id", 2, JSON.stringify(user("Uncommitted"))]);
    const dest = join(backupFolder(), "copy.sqlite");
    await adapter.backup(dest);
    writer.exec("ROLLBACK");

    withConnection(dest, (c) => {
      expect(c.get("PRAGMA journal_mode", [])?.["journal_mode"]).toBe("delete");
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(SCHEMA_VERSION);
      expect(c.all(`SELECT "_id" FROM "users"`, []).map((row) => row["_id"])).toEqual([committed]);
    });
    if (process.platform !== "win32") expect(statSync(dest).mode & 0o777).toBe(0o600);

    const restored = open(dest, {});
    expect(restored.opened).toEqual({ kind: "current", version: SCHEMA_VERSION });
    expect(restored.pragmas().journalMode).toBe("wal");
    expect((await restored.transact(context(), (tx) => tx.get("users", committed)))?.displayName).toBe("Committed");
  });

  it("runs in turn with the operations, after the running one has committed, and they go on after it", async () => {
    const path = freshPath();
    const adapter = open(path, {});
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = adapter.transact(context(), async (tx) => {
      const id = await tx.insert("users", user("During"));
      await gate;
      return id;
    });
    const dest = join(backupFolder(), "copy.sqlite");
    let copied = false;
    const copying = adapter.backup(dest).then(() => {
      copied = true;
    });
    const after = adapter.transact(context(), (tx) => tx.insert("users", user("After")));
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(copied).toBe(false);
    release();
    const id = await running;
    await copying;
    await after;
    withConnection(dest, (c) => expect(c.all(`SELECT "_id" FROM "users"`, []).map((row) => row["_id"])).toEqual([id]));
  });

  it("refuses a destination that exists, the database file and its -wal and -shm, and a folder that does not exist, by file name", async () => {
    const path = freshPath();
    const adapter = open(path, {});
    const folder = backupFolder();
    const dest = join(folder, "copy.sqlite");
    await adapter.backup(dest);
    const before = hashOf(dest);
    await expect(adapter.backup(dest)).rejects.toThrow("backup: the destination copy.sqlite already exists, and a backup never replaces a file");
    expect(hashOf(dest)).toBe(before);

    await expect(adapter.backup(path)).rejects.toThrow(`backup: the destination ${basename(path)} is the database file itself`);
    await expect(adapter.backup(`${path}-wal`)).rejects.toThrow(`backup: the destination ${basename(path)}-wal is the database file's write-ahead log`);
    await expect(adapter.backup(`${path}-shm`)).rejects.toThrow(`backup: the destination ${basename(path)}-shm is the database file's shared-memory index`);
    if (process.platform === "win32") await expect(adapter.backup(path.toUpperCase())).rejects.toThrow("is the database file itself");

    const nowhere = await adapter.backup(join(folder, "missing", "copy.sqlite")).catch((error: unknown) => error as Error);
    expect(nowhere?.message).toBe("backup: the folder the destination copy.sqlite would be written in does not exist");
    expect(nowhere?.message).not.toContain(folder);
    await expect(adapter.backup("")).rejects.toThrow("backup: the destination must be the path of a new file");
    expect(readdirSync(folder)).toEqual(["copy.sqlite"]);
  });
});
