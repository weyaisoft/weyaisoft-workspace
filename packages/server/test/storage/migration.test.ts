// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 TST-0113
// TST-0113: schema versions, migrations, the refusal of a newer file, and backup. The machinery's cases run from a test
// list: the older file is a current file without users.bannedAt and its index, labelled with an older version, and the
// list's last step adds them back with indexedFieldStep. TST-0125: a real version 1 file, made from the version 1
// statements kept in schema-v1.ts, is migrated to version 2 by this release's own list.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { createMemoryClock } from "@evo-auth/core/testing";
import { openSqliteStorage, type OpenInternals, type SqliteAdapter } from "../../src/storage/adapter.js";
import { SqliteFailure, openConnection, type Connection } from "../../src/storage/driver.js";
import { migrate } from "../../src/storage/migrate.js";
import { SchemaVersionRefusal, indexedFieldStep, timestamp, type SchemaPlan } from "../../src/storage/migrations.js";
import { SCHEMA_V1_STATEMENTS } from "./schema-v1.js";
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
 * An older file: a version 1 file with a banned and an unbanned user, then without users.bannedAt and its index, at
 * `version`, in delete journal mode unless `wal` is set. Returns the users' ids.
 */
async function olderFile(path: string, version: number, wal = false): Promise<{ banned: string; plain: string }> {
  const adapter = openSqliteStorage({ path, clock: createMemoryClock() });
  const ids = await adapter.transact(context(), async (tx) => ({ banned: await tx.insert("users", user("Banned", 5)), plain: await tx.insert("users", user("Plain")) }));
  await adapter.close();
  withConnection(path, (c) => {
    c.exec(`DROP INDEX "users_by_bannedAt"`);
    c.exec(`ALTER TABLE "users" DROP COLUMN "bannedAt"`);
    c.exec(`PRAGMA user_version = ${version}`);
    if (!wal) c.exec("PRAGMA journal_mode = DELETE");
  });
  return ids;
}

/** A plan to version 3 whose steps record their order; step 3 adds users.bannedAt and runs `inside` after it. */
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

  it("is backed up, then migrated to version 2 by this release's list, its rows intact and the passkeys table present", async () => {
    const path = freshPath();
    versionOneFile(path);
    expect(schemaOf(path).some((line) => line.includes("passkeys"))).toBe(false);
    const copy = `${path}.pre-v1-${STAMP}.bak`;
    const adapter = open(path, {});
    expect(adapter.opened).toEqual({ kind: "migrated", from: 1, to: 2, backup: copy });
    expect(versionOf(path)).toBe(2);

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
    expect(open(path, {}).opened).toEqual({ kind: "current", version: 2 });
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
});

describe("a newer file", () => {
  it("is refused naming both versions, and not a byte of it changes", async () => {
    for (const [version, plan] of [
      [3, undefined],
      [4, testPlan([])],
    ] as const) {
      const path = freshPath();
      await olderFile(path, version);
      const before = hashOf(path);
      expect(() => open(path, plan === undefined ? {} : { plan })).toThrow(
        `the database file is at schema version ${version}; this version of @evo-auth/server reads version ${plan === undefined ? 2 : 3}`,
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
    expect(await migrate({ path, clock })).toEqual({ outcome: "refused", reason: "the database file is at schema version 3; this version of @evo-auth/server reads version 2" });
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
      expect(Number(c.get("PRAGMA user_version", [])?.["user_version"])).toBe(2);
      expect(c.all(`SELECT "_id" FROM "users"`, []).map((row) => row["_id"])).toEqual([committed]);
    });
    if (process.platform !== "win32") expect(statSync(dest).mode & 0o777).toBe(0o600);

    const restored = open(dest, {});
    expect(restored.opened).toEqual({ kind: "current", version: 2 });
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
