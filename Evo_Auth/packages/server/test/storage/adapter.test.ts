// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0058 REQ-0115 REQ-0119 TST-0111
// TST-0111, the storage part, with the adapter's own checks of what the contract suite leaves to an adapter: a thrown
// operation leaves nothing, a hook's throw included; a duplicate gets the in-memory adapter's unique refusal; undefined
// reads back missing and booleans as booleans; an index column given a wrong type fails at the write; the tables are
// STRICT with seq and _id UNIQUE and the pragmas are WAL, FULL and 5000 ms; values are bound, never written into SQL;
// the queue, a reentrant call, calls made after an operation has ended, and close(); the schema version, and a foreign
// SQLite file refused unchanged; the operation context, the webhook slot included; and insertion order among rows tied
// on every index field and the creation time, which random ids cannot give by themselves.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INDEXES, TABLE_NAMES, type Transaction } from "@evo-auth/core/storage";
import { createMemoryAdapter, createMemoryClock } from "@evo-auth/core/testing";
import { openSqliteStorage } from "../../src/storage/adapter.js";
import { SqliteFailure, openConnection } from "../../src/storage/driver.js";
import { INDEXED_COLUMN_TYPES } from "../../src/storage/schema.js";
import { context, freshPath, openAdapter, secondConnection } from "./support.js";

const idle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function count(path: string, table: string): number {
  return Number(secondConnection(path).get(`SELECT count(*) AS "n" FROM "${table}"`, [])?.["n"]);
}

const user = (now: number) => ({ displayName: "Tester", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
const profile = (providerUserId: string) => ({ provider: "github", providerUserId, login: "a", displayName: "A", avatarUrl: null });

describe("a thrown operation leaves nothing", () => {
  it("rolls back a flow that throws after a write, and the caller gets the error it threw", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const boom = new Error("test: the flow fails after a write");
    await expect(
      adapter.transact(context(), async (tx) => {
        await tx.insert("rateLimits", { key: "k", windowStart: 0, count: 1, expiresAt: 1 });
        await tx.schedule(0, { operation: "sweepRateLimits" });
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(count(path, "rateLimits")).toBe(0);
    expect(count(path, "jobs")).toBe(0);
  });

  it("rolls back a sign-in whose hook throws, on disk", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const boom = new Error("test: the hook fails");
    const storage = adapter.operations(
      context({}, {
        onSignIn: () => {
          throw boom;
        },
      }),
    );
    await expect(storage.completeSignIn(profile("42"), "subject", "agent", null, "s".repeat(22), "h")).rejects.toBe(boom);
    for (const table of TABLE_NAMES) expect(count(path, table), table).toBe(0);
  });
});

describe("the unique refusal", () => {
  it("is the Error the in-memory adapter throws for the same duplicate", async () => {
    const account = { userId: "u", provider: "github", providerUserId: "42", login: "a", linkedAt: 1 };
    const insertTwice = async (transact: (fn: (tx: Transaction) => Promise<unknown>) => Promise<unknown>): Promise<unknown> => {
      await transact((tx) => tx.insert("accounts", account));
      return transact((tx) => tx.insert("accounts", { ...account, userId: "v" })).catch((error: unknown) => error);
    };
    const memory = createMemoryAdapter();
    const sqlite = openAdapter();
    const expected = await insertTwice((fn) => memory.transact(fn));
    const actual = await insertTwice((fn) => sqlite.transact(context(), fn));
    expect(Object.getPrototypeOf(actual)).toBe(Error.prototype);
    expect(Object.getPrototypeOf(expected)).toBe(Error.prototype);
    expect((actual as Error).message).toBe((expected as Error).message);
    expect((actual as Error).message).toBe("accounts: the unique index by_provider_providerUserId already holds those values");
  });

  it("refuses a patch that makes a duplicate the same way", async () => {
    const adapter = openAdapter();
    const row = (sessionId: string) => ({
      sessionId,
      userId: "u",
      createdAt: 1,
      lastActiveAt: 1,
      expiresAt: 2,
      purgeAt: 3,
      eventsUntil: 3,
      userAgent: "a",
      currentGeneration: 0,
      currentNonceHashes: ["h"],
    });
    const second = await adapter.transact(context(), async (tx) => {
      await tx.insert("sessions", row("a".repeat(22)));
      return tx.insert("sessions", row("b".repeat(22)));
    });
    await expect(adapter.transact(context(), (tx) => tx.patch("sessions", second, { sessionId: "a".repeat(22) }))).rejects.toThrow(
      "sessions: the unique index by_sessionId already holds those values",
    );
  });
});

describe("values", () => {
  it("reads undefined back as missing and booleans as booleans, and stores no undefined member", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const ids = await adapter.transact(context(), async (tx) => ({
      yes: await tx.insert("accounts", { userId: "u", provider: "p", providerUserId: "1", login: "a", linkedAt: 1, emailVerified: true, email: undefined }),
      no: await tx.insert("accounts", { userId: "u", provider: "p", providerUserId: "2", login: "b", linkedAt: 1, emailVerified: false }),
    }));
    const [yes, no] = await adapter.transact(context(), async (tx) => [await tx.get("accounts", ids.yes), await tx.get("accounts", ids.no)]);
    expect(yes?.emailVerified).toBe(true);
    expect(no?.emailVerified).toBe(false);
    expect(yes !== null && yes !== undefined && "email" in yes).toBe(false);
    await adapter.transact(context(), (tx) => tx.patch("accounts", ids.no, { emailVerified: undefined }));
    const patched = await adapter.transact(context(), (tx) => tx.get("accounts", ids.no));
    expect(patched !== null && "emailVerified" in patched).toBe(false);
    const docs = secondConnection(path)
      .all(`SELECT "doc" FROM "accounts"`, [])
      .map((row) => row["doc"] as string);
    expect(docs.some((doc) => doc.includes('"email"') || doc.includes("undefined"))).toBe(false);
  });

  it("fails a write that gives an index column a value of the wrong type, writing nothing", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const write = (fields: Record<string, unknown>) =>
      adapter.transact(context(), (tx) => tx.insert("rateLimits", { key: "k", windowStart: 0, count: 1, expiresAt: 1, ...fields } as never));
    await expect(write({ key: 5 })).rejects.toThrow("rateLimits.key: an indexed field holds a string");
    await expect(write({ expiresAt: "soon" })).rejects.toThrow("rateLimits.expiresAt: an indexed field holds a number or a boolean");
    // A fractional time passes the type check and is refused by the STRICT INTEGER column itself, with no SQLite text.
    const strict = await write({ expiresAt: 1.5 }).catch((error: unknown) => error);
    expect(strict).toBeInstanceOf(SqliteFailure);
    expect((strict as SqliteFailure).message).toBe(`the SQLite database failed with error code ${String((strict as SqliteFailure).errcode)}`);
    expect(count(path, "rateLimits")).toBe(0);
  });

  it("binds every value: a quote, a semicolon and a NUL byte round-trip through an indexed and a plain field", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const hostile = `x'"; DROP TABLE "users"; --\u0000tail`;
    const id = await adapter.transact(context(), (tx) => tx.insert("accounts", { userId: "u", provider: hostile, providerUserId: "1", login: hostile, linkedAt: 1 }));
    const [byId, byIndex] = await adapter.transact(context(), async (tx) => [
      await tx.get("accounts", id),
      await tx.query("accounts", "by_provider_providerUserId", { eq: [hostile, "1"] }),
    ] as const);
    expect(byId?.provider).toBe(hostile);
    expect(byId?.login).toBe(hostile);
    expect(byIndex.map((row) => row._id)).toEqual([id]);
    expect(secondConnection(path).get(`SELECT "provider" FROM "accounts"`, [])?.["provider"]).toBe(hostile);
    expect(count(path, "users")).toBe(0);
  });
});

describe("the file", () => {
  it("has STRICT tables with seq and a unique _id, every indexed field typed, and the connection's pragmas", () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const second = secondConnection(path);
    for (const table of [...TABLE_NAMES, "jobs"]) {
      expect(second.get(`SELECT "strict" FROM pragma_table_list WHERE "name" = ?`, [table])?.["strict"], table).toBe(1);
      const sql = second.get(`SELECT "sql" FROM "sqlite_schema" WHERE "type" = 'table' AND "name" = ?`, [table])?.["sql"] as string;
      expect(sql).toContain('"seq" INTEGER PRIMARY KEY AUTOINCREMENT');
      expect(sql).toContain(table === "jobs" ? '"id" TEXT NOT NULL UNIQUE' : '"_id" TEXT NOT NULL UNIQUE');
    }
    for (const table of TABLE_NAMES) {
      const indexed = new Set(Object.values(INDEXES[table] as Record<string, readonly string[]>).flat().filter((field) => field !== "_creationTime"));
      expect(new Set(Object.keys(INDEXED_COLUMN_TYPES[table])), table).toEqual(indexed);
    }
    expect(adapter.pragmas()).toEqual({ journalMode: "wal", synchronous: 2, busyTimeout: 5000 });
    expect(second.get("PRAGMA user_version", [])?.["user_version"]).toBe(9);
  });

  it.skipIf(process.platform === "win32")("creates the file with mode 0600", () => {
    const path = freshPath();
    openAdapter(createMemoryClock(), path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("opens a version 1 file again with its rows, and refuses a file at another version, naming both", async () => {
    const path = freshPath();
    const first = openSqliteStorage({ path, clock: createMemoryClock() });
    const id = await first.transact(context(), (tx) => tx.insert("users", user(1)));
    await first.close();
    const again = openAdapter(createMemoryClock(), path);
    expect((await again.transact(context(), (tx) => tx.get("users", id)))?.displayName).toBe("Tester");

    const other = freshPath();
    secondConnection(other).exec("PRAGMA user_version = 10");
    expect(() => openSqliteStorage({ path: other })).toThrow("the database file is at schema version 10; this version of @evo-auth/server reads version 9");
    const foreign = freshPath();
    secondConnection(foreign).exec('CREATE TABLE "notes" ("text" TEXT)');
    expect(() => openSqliteStorage({ path: foreign })).toThrow("the database file is at schema version 0; this version of @evo-auth/server reads version 9");
  });

  it("refuses options it does not know and a path that is not a file, naming the option", () => {
    expect(() => openSqliteStorage({ path: ":memory:" })).toThrow("options.path must be the path of the database file");
    expect(() => openSqliteStorage({ path: freshPath(), settings: {} } as never)).toThrow("options may hold only path and clock; settings is not one of them");
    expect(() => openSqliteStorage({ path: freshPath(), clock: {} as never })).toThrow("options.clock must be an object with a now() method");
  });
});

describe("the queue", () => {
  it("resolves an operation only once its commit is visible to a second connection", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const second = secondConnection(path);
    let seenInside = -1;
    await adapter.transact(context(), async (tx) => {
      await tx.insert("users", user(1));
      seenInside = Number(second.get(`SELECT count(*) AS "n" FROM "users"`, [])?.["n"]);
    });
    expect(seenInside).toBe(0);
    expect(count(path, "users")).toBe(1);
  });

  it("does not let an operation that has not settled be overtaken", async () => {
    const adapter = openAdapter();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    const first = adapter.transact(context(), async () => {
      order.push("first");
      await gate;
    });
    const second = adapter.transact(context(), async () => {
      order.push("second");
    });
    for (let i = 0; i < 20; i += 1) await idle();
    expect(order).toEqual(["first"]);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first", "second"]);
  });

  it("refuses at once an operation started from inside another, from a flow or a hook, and rolls the outer back", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const storage = adapter.operations(context());
    await expect(
      adapter.transact(context(), async (tx) => {
        await tx.insert("users", user(1));
        await storage.getUser("anyone");
      }),
    ).rejects.toThrow("a storage operation was started from inside another operation of the same storage, which it would wait for forever");
    expect(count(path, "users")).toBe(0);

    let inner: Promise<unknown> = Promise.resolve();
    const hooked = adapter.operations(
      context({}, {
        onUserCreated: async () => {
          inner = storage.getUser("anyone");
          await inner;
        },
      }),
    );
    await expect(hooked.completeSignIn(profile("7"), "subject", "agent", null, "c".repeat(22), "h")).rejects.toThrow("started from inside another operation");
    await expect(inner).rejects.toThrow("started from inside another operation");
    expect(count(path, "users")).toBe(0);
    expect(await storage.getUser("anyone")).toBeNull();
  });

  it("closes after the running operation, refusing new ones", async () => {
    const path = freshPath();
    const adapter = openSqliteStorage({ path, clock: createMemoryClock() });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = adapter.transact(context(), async (tx) => {
      await gate;
      return tx.insert("users", user(1));
    });
    await idle();
    let closed = false;
    const closing = adapter.close().then(() => {
      closed = true;
    });
    await expect(adapter.transact(context(), async () => 1)).rejects.toThrow("the SQLite storage is closed");
    for (let i = 0; i < 10; i += 1) await idle();
    expect(closed).toBe(false);
    release();
    expect(typeof (await running)).toBe("string");
    await closing;
    expect(closed).toBe(true);
    await adapter.close();
    expect(count(path, "users")).toBe(1);
  });
});

describe("insertion order among rows tied on every index field and the creation time", () => {
  // Ids are random, so a tie-break on _id would put these rows in a random order; seq keeps insertion order.
  const ROWS = 9;
  const cases = [
    { name: "an index whose field every row lacks", table: "authEvents", index: "by_userId_actorUserId", eq: ["users:tied"] },
    { name: "an index whose field every row holds", table: "rateLimits", index: "by_expiresAt", eq: [] },
  ] as const;

  for (const { name, table, index, eq } of cases) {
    it(`pages ${name} in insertion order ascending and its reverse descending, limit 3, from every row as the cursor`, async () => {
      const adapter = openAdapter();
      const inserted = await adapter.transact(context(), async (tx) => {
        const ids: string[] = [];
        for (let i = 0; i < ROWS; i += 1) {
          ids.push(
            table === "authEvents"
              ? await tx.insert("authEvents", { type: "user_banned", userId: "users:tied", at: 5, expiresAt: 6 })
              : await tx.insert("rateLimits", { key: `k${i}`, windowStart: 0, count: 1, expiresAt: 20 }),
          );
        }
        return ids;
      });
      const page = (order: "asc" | "desc", after: string | undefined) =>
        adapter.transact(context(), async (tx) =>
          (await tx.query(table, index as never, { eq: [...eq], order, limit: 3, ...(after === undefined ? {} : { after }) })).map((row) => row._id),
        );
      for (const [order, expected] of [
        ["asc", inserted],
        ["desc", [...inserted].reverse()],
      ] as const) {
        for (const start of [undefined, ...expected]) {
          const walked: string[] = [];
          for (let pages = 0; pages <= ROWS; pages += 1) {
            const found = await page(order, walked[walked.length - 1] ?? start);
            expect(found.length).toBeLessThanOrEqual(3);
            if (found.length === 0) break;
            walked.push(...found);
          }
          const what = `${order} after ${start === undefined ? "no cursor" : `row ${expected.indexOf(start) + 1}`}`;
          expect(walked, what).toEqual(start === undefined ? expected : expected.slice(expected.indexOf(start) + 1));
        }
      }
    });
  }
});

describe("calls made after an operation has ended", () => {
  // Work a hook starts without awaiting it (a welcome email, then a metadata change) runs after the operation has
  // committed or rolled back; its calls are ordinary operations and must not be taken for reentrant ones.
  async function afterOperation(rollBack: boolean) {
    const adapter = openAdapter();
    const storage = adapter.operations(context());
    let release: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => {
      release = resolve;
    });
    let fromTimer: Promise<unknown> | undefined;
    let fromChain: Promise<unknown> | undefined;
    const timerFired = new Promise<void>((resolve) => {
      const hooked = adapter.operations(
        context({}, {
          onUserCreated: ({ user: created }) => {
            setTimeout(() => {
              ended.then(() => {
                fromTimer = storage.setPublicMetadata(created._id, { welcomed: true });
                resolve();
              });
            }, 0);
            fromChain = ended.then(() => storage.getUser(created._id));
            if (rollBack) throw new Error("test: the hook fails after starting its work");
          },
        }),
      );
      const signIn = hooked.completeSignIn(profile(rollBack ? "after-rollback" : "after-commit"), "subject", "agent", null, "e".repeat(22), "h");
      void signIn.then(
        () => release(),
        () => release(),
      );
    });
    await timerFired;
    return { timer: await fromTimer, chain: await fromChain };
  }

  it("lets a hook's timer and its unawaited promise chain run operations once the operation has committed", async () => {
    const { timer, chain } = await afterOperation(false);
    expect(timer).toEqual({ outcome: "updated" });
    expect((chain as { displayName?: string } | null)?.displayName).toBe("A");
  });

  it("lets them run once the operation has rolled back", async () => {
    const { timer, chain } = await afterOperation(true);
    expect(timer).toEqual({ outcome: "not_found" });
    expect(chain).toBeNull();
  });
});

describe("the operation context", () => {
  async function bannable() {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const userId = await adapter.transact(context(), (tx) => tx.insert("users", user(1)));
    return { path, adapter, userId };
  }

  it("carries the webhook slot: banUser calls it once with the user as stored", async () => {
    const { adapter, userId } = await bannable();
    const calls: unknown[] = [];
    const storage = adapter.operations({ ...context(), webhookSlot: (event) => void calls.push(event) });
    expect(await storage.banUser(userId)).toEqual({ outcome: "banned" });
    const stored = await adapter.transact(context(), (tx) => tx.get("users", userId));
    expect(typeof stored?.bannedAt).toBe("number");
    expect(calls).toEqual([{ type: "user.updated", user: stored }]);
  });

  it("rolls a ban back when the slot throws, and bans as before with no slot set", async () => {
    const { adapter, userId } = await bannable();
    const boom = new Error("test: the slot fails");
    const throwing = adapter.operations({
      ...context(),
      webhookSlot: () => {
        throw boom;
      },
    });
    await expect(throwing.banUser(userId)).rejects.toBe(boom);
    expect((await adapter.transact(context(), (tx) => tx.get("users", userId)))?.bannedAt).toBeUndefined();
    expect(await adapter.operations(context()).banUser(userId)).toEqual({ outcome: "banned" });
    expect(typeof (await adapter.transact(context(), (tx) => tx.get("users", userId)))?.bannedAt).toBe("number");
  });

  it("refuses a context member it does not know and a slot that is not a function, naming them", () => {
    const adapter = openAdapter();
    expect(() => adapter.operations({ ...context(), extra: 1 } as never)).toThrow("the context may hold only settings, hooks and webhookSlot; extra is not one of them");
    expect(() => adapter.operations({ ...context(), webhookSlot: 1 } as never)).toThrow("the context's webhookSlot must be a function");
  });
});

describe("a SQLite file that is not ours", () => {
  it("is refused and left byte for byte as it was", async () => {
    const path = freshPath();
    const writer = openConnection(path);
    writer.exec('CREATE TABLE "notes" ("text" TEXT)');
    writer.exec(`INSERT INTO "notes" ("text") VALUES ('kept')`);
    expect(writer.get("PRAGMA journal_mode", [])?.["journal_mode"]).toBe("delete");
    writer.close();
    const digest = () => createHash("sha256").update(readFileSync(path)).digest("hex");
    const before = digest();
    expect(() => openSqliteStorage({ path })).toThrow("the database file is at schema version 0; this version of @evo-auth/server reads version 9");
    expect(digest()).toBe(before);
    expect(existsSync(`${path}-wal`)).toBe(false);
  });
});
