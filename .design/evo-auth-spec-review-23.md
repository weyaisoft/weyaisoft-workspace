# Review 23: a Postgres storage adapter

The spec author's design for gap 9 of `.design/competitor-gap-list.md` (stage 2), asked for by the lead on 16 November 2026 and written here as the author gave it. Most of the work isn't the Postgres code. Core's storage seam is ready for a new adapter, but the standalone server isn't: its job runner, webhooks and command line call node:sqlite's synchronous connection directly. So slice 1 moves those behind an asynchronous seam first.

**What the author checked**, on main `4e2809a9`:

- core: `storage/transaction.ts`, `storage/operations.ts`, and `testing/contract.ts` with its racing cases;
- the server: `storage/adapter.ts`, `schema.ts` and `driver.ts`, `jobs/runner.ts`, `webhooks/delivery.ts` and `outbox.ts`, and `cli/check.ts` and `options.ts`;
- online: postgresql.org's release notes and npm's page for `pg`.

## 1. Rulings

**A package of its own, `@evo-auth/postgres`.**

- **Peers:** `@evo-auth/core` and `@evo-auth/server` on the workspace line, and `pg ^8.23` (the current release is 8.23.1). Dev dependency: `@types/pg`.
- **The server** lists `@evo-auth/postgres` as an optional peer and loads it only when its options name Postgres.
- **Why not inside `@evo-auth/server`:** `check-dependencies.mjs` allows a library package no runtime dependency, and the server's approved peers are none. Putting `pg` in the server would bend that rule for every SQLite user.
- **Dependency rules:** core keeps no runtime dependency. REQ-0048's approved list gains `pg` (peer of `@evo-auth/postgres`), `@types/pg` (dev), and `@evo-auth/postgres` as an optional peer of the server. `check:deps` checks the new package like the others.

90%.

**Postgres versions.**

- **Accepted:** 16, 17 and 18. The adapter refuses to open a server below 16 (it reads `server_version_num`).
- **Tested:** 17, the owner's stack default, and 18. Postgres 19 is at release candidate 2, and 14 reached end of life with 14.25 this month (postgresql.org).
- `supported-versions.md` gains a Postgres row only from a recorded full-suite run, as for the other products.

80%.

**Driver: `pg` (node-postgres).** It's pure JavaScript, has its own connection pool, and is the most used. Postgres.js 4 was the other candidate; it's newer, and nothing here needs what it adds. 80%.

**Schema version: one number shared with SQLite.**

- Schema version N means the shape of core's tables at N, whichever store holds them. Both stores generate their tables from core's `TABLE_NAMES`, `INDEXES` and `UNIQUE_INDEXES`.
- A Postgres database is created straight at the current version (9). It has no steps before 9, because none ever existed.
- A later change to core's tables adds a step to both stores in the same release.
- The version lives in a one-row table, `schema_version`, inside the adapter's schema.

85%.

**How the server picks a store.**

- The options file's `database` becomes either `{ path }` (SQLite, as today) or `{ postgres: { schema?: string } }`, with the default schema `evo_auth`.
- The connection string comes from `EVO_AUTH_DATABASE_URL`, never from the options file, because it holds a password.
- `createServer`'s `storage` widens from `SqliteStorage` to a `ServerStorage` that either store implements (section 3, slice 1).
- `evo-auth init --server --postgres` writes the Postgres form, and adds `EVO_AUTH_DATABASE_URL` to `.env.example` as an empty line.
- Every `evo-auth-server` command works on either store. `backup` on Postgres refuses with one line telling the operator to use `pg_dump`.

85%.

**Migrations on Postgres are explicit.**

- `evo-auth-server migrate` runs every step after the stored version in one transaction (Postgres DDL is transactional), under an advisory lock so two processes can't migrate at once.
- `start` refuses an older Postgres schema with a line naming `migrate`, unlike SQLite, which copies the file to a `.bak` and migrates on start. Postgres has no file to copy.
- A newer schema is refused, as on SQLite.
- The guide says to take `pg_dump` before `migrate`.

85%.

**More than one server process on one Postgres is allowed.** That's the main reason to use Postgres. Every request's state is already in storage. The existing `runner_lease` row lets one process run the jobs, and the others serve requests. A job scheduled in another process runs at the lease holder's next poll, since the in-process wake doesn't cross processes. 70%: see section 3, slice 3's first task, and spike check 7.

## 2. The hard parts, read from the code

Core runs every flow against the small `Transaction` interface: `get`, `query` by named index with `IndexRange` paging, `insert`, `patch`, `delete`, `schedule`, `jobPending` and `now` (`storage/transaction.ts`). The adapter supplies the transaction, so core changes nothing. The hard parts are where Postgres behaves differently from the SQLite adapter, which runs one operation at a time through one connection inside `BEGIN IMMEDIATE` (`adapter.ts` `execute` and `enqueue`). That gives SQLite total serial order for free.

| # | What | Ruling |
|---|---|---|
| 1 | **Isolation** | Every operation runs in one `SERIALIZABLE` transaction on a pooled client, and is retried as a whole on `40001` (serialization failure) or `40P01` (deadlock), with jittered backoff. That's the order Convex's optimistic retries give and SQLite's queue gives. `tx.now()` is read again for each attempt. A limit of attempts, set by spike check 1, ends in the `unavailable` refusal. Weaker isolation is rejected, because the flows read, decide and then write (`exchangeRefresh`, `consumeBackupCode`, `acceptTotpStep`, `changeUsername`, the rate-limit bump, the reseal compare-and-set) |
| 2 | **Hooks run again on a retry** | `onUserCreated` and the others run inside the operation (`transaction.ts`: "an error it throws ... discards the operation's writes"). On Postgres an attempt that is retried runs them again. Writes through the operation are rolled back with it, the webhook outbox included. Anything a hook does outside storage happens again. The guide says hooks must be safe to run more than once, which Convex's retries already require |
| 3 | **Unique indexes** | The SQLite adapter checks for a holder before writing (`adapter.ts:299`) and has a unique SQL index behind it. Postgres keeps both. Under serializable isolation, a race can surface as `40001` (retried; the holder check then refuses) or as `23505`, which becomes the same refusal SQLite's check gives. This settles the username race (`contract.ts:4512`) |
| 4 | **Text order** | SQLite compares text byte by byte, while Postgres uses the database's locale by default. Every indexed text column and every `ORDER BY` on one uses `COLLATE "C"`, so prefix searches (`loginLower`, `emailLower`, `username`) and paging order match SQLite exactly |
| 5 | **Missing values sort first** | "A missing optional field sorts before every other value" (`transaction.ts`). Postgres puts nulls last in ascending order, so every order is written as `NULLS FIRST` ascending and `NULLS LAST` descending. The `after` cursor comparisons spell out the null cases, because a Postgres row comparison involving a null gives no answer |
| 6 | **Numbers** | Times are milliseconds, above 32 bits, so they're `BIGINT`. `pg` reads `int8` as text, so the adapter installs a parser that returns a number and refuses one above 2^53, as `driver.ts` refuses on SQLite. Booleans are stored 0 or 1 as on SQLite, so the column types come from the same `INDEXED_COLUMN_TYPES` |
| 7 | **The row's JSON** | `doc` is `TEXT` holding the JSON string, not `jsonb`, which reorders keys and drops duplicates. A row reads back exactly as written, the same as on SQLite |
| 8 | **Row shape** | As SQLite's (`schema.ts`): `seq BIGINT GENERATED ALWAYS AS IDENTITY` (never reused, like `AUTOINCREMENT`), `_id TEXT UNIQUE`, `_creationTime BIGINT`, `doc TEXT`, one column per indexed field, each index over (fields, `_creationTime`, `seq`). Ids are made by the same 16-byte random base64url function. Every name is quoted and qualified with the schema, never left to `search_path` |
| 9 | **The server's own tables** | `jobs`, `runner_lease` and `webhook_deliveries` get the same shapes as on SQLite. The runner, webhook delivery, the outbox and the command line reach them today through node:sqlite's synchronous `Connection` (`transactWithTables`, `transactTables`, `writeInOperation`, and `cli/check.ts` opening the file itself). Slice 1 replaces that with an asynchronous seam |
| 10 | **Sweeps and jobs** | The sweeps are ordinary flows over index ranges with limits, so they port as they are. The runner keeps its lease row. Under serializable isolation, the lease's renew and take conflict and retry rather than both winning |
| 11 | **Errors** | As `SqliteFailure` does on SQLite, every database error becomes a `PostgresFailure` holding only the SQLSTATE, never the message, a value or the connection string |
| 12 | **Connections** | One pooled client per operation attempt. The pool size is an option, with a default set by spike check 6. A lost connection mid-operation rolls back and answers `unavailable` |
| 13 | **Clock** | Each process uses its own clock, as SQLite and Convex do. With several processes, a skew moves refresh grace windows and rate-limit windows by the skew. `evo-auth-server check` warns when the server clock and Postgres's `now()` differ by more than 1 s |

**The racing cases the contract runs**, all generic flows that point 1 makes correct:

- the 25-way rate-limit bump (`contract.ts:582`);
- two exchanges of one refresh token (`:2316`);
- one auth code redeemed twice (`:2513`);
- one authenticator step accepted twice (`:3558`);
- one backup code used twice (`:3572`, and again through reverification at `:3897`);
- two people taking one username (`:4512`);
- once IMP-0122 merges, the reseal's compare-and-set.

## 3. Slices, in build order

1. **The server's own tables behind an asynchronous seam.**
   - **Scope:**
     - a `ServerTables` interface: lease take and renew; schedule, claim and complete a job; outbox write in the operation, pick, mark and redeliver; and the check's reads;
     - the runner, `webhooks/delivery.ts`, `webhooks/outbox.ts`, `cli/check.ts` and `cli/webhooks.ts` moved onto it;
     - SQLite implementing it over its connection;
     - `createServer`'s `storage` widened to `ServerStorage`.
   - Behaviour doesn't change.
   - **Review:** security, because it moves the outbox and the lease.
   - **Usable:** the server runs as today.
   - **Done when** `packages/server/test` (every file) and `runStorageContract` on SQLite run without failures, and the server browser specs are rerun in the VM.
2. **`@evo-auth/postgres` and the server running on it.**
   - **Scope:**
     - the adapter (points 1 to 8, 11 and 12);
     - schema generation;
     - `schema_version` and `migrate`;
     - its `ServerTables`;
     - the `database` option, `EVO_AUTH_DATABASE_URL`, `init --postgres`, `check`, and `backup`'s refusal;
     - `docs/server.md`'s Postgres section;
     - the dependency list.
   - **Review:** security.
   - **Usable:** `evo-auth-server start` on a Postgres database, and `examples/tanstack-server` signs in against it.
   - **Done when:**
     - `packages/postgres/test`, with `runStorageContract` against a real Postgres, runs without failures in the VM on 17 and on 18. The new vitest project `test:postgres` fails, never skips, when `EVO_AUTH_TEST_DATABASE_URL` is unset;
     - `packages/server/test/cli` covers the Postgres options;
     - the server browser specs (sign-in, session, second factor, usernames, admin) are rerun in the VM with the example on Postgres.
3. **More than one process.**
   - **First task:** list every in-process state the server keeps (wake listeners, caches, the delivery loop) and say how each behaves with two processes.
   - **Scope:** the guide's "running more than one process" section, and the `check` clock warning.
   - **Review:** normal.
   - **Usable:** two server processes behind one address.
   - **Done when** `packages/postgres/test/processes` (two processes on one database: one runner, jobs from either process run once, each webhook delivered once) runs without failures in the VM.

## 4. State-change walk

**What's stored:**

- core's 15 tables;
- `jobs`, `runner_lease` and `webhook_deliveries`;
- `schema_version`.

All inside one Postgres schema (`evo_auth` by default).

**Each setting off and on:**

- **Feature switches** (`emailAuth.*`, `passkeys`, `organizations`, `secondFactor`, `usernames`, `hub`): no table appears or disappears. Every table exists from the start at version 9, as on SQLite. Turning a feature off leaves its rows, which come back into force when it's turned on again.
- **`cookies.devMode`:** stores nothing.
- **`authEvents.retentionSeconds` and the other limits:** read by the sweeps on their next run.

**Moving between stores:**

- **SQLite to Postgres:** no copy tool, so it stays out (section 6). A store starts empty.
- **Changing `schema` in the options:** points the server at an empty schema, and `start` creates it at the current version.

**Upgrading and rolling back:**

- **Upgrade:** a release with a table change ships a step for both stores. On Postgres, `start` refuses until `migrate` has run.
- **Rollback:** a newer schema is refused, so the way back is the `pg_dump` taken before `migrate`.

**Process failure and outages:**

- **A process dies holding the lease:** the lease expires and another process takes it, as on SQLite after a restart.
- **The database is unreachable:** every operation answers `unavailable`, and nothing is half-written.

## 5. The spike, before any build

On the Ubuntu server, in a VM made with the fleet-vm skill:

- Postgres 16 and 18 installed from Ubuntu's or PGDG's packages;
- Node 26.3 and `pg` 8.23.1;
- a scratch adapter that implements just enough of `Transaction` to run the named cases.

Nothing runs on the Windows PC, no account is created, and no lookup names the project.

| # | What it decides | The check |
|---|---|---|
| 1 | Retry limit | The 25-way rate-limit bump under `SERIALIZABLE`, 20 runs: every bump counted once, the most attempts any operation needed, the time. The limit is set at twice the worst seen, and never under 10 |
| 2 | Race outcomes | The refresh-exchange race and the username race, 100 runs each: one winner every time; how often each surfaces as `40001` and as `23505` |
| 3 | Order parity | The same rows (upper and lower case, punctuation, non-ASCII, missing optional fields) in SQLite and Postgres: identical order for every index in both directions, and identical pages with `after` |
| 4 | Contract speed | The time for 50 contract cases with a fresh schema per case, against truncating tables between cases. The faster becomes the test harness's method |
| 5 | Values | `int8` read back as a number, a value above 2^53 refused, and a row's JSON read back byte for byte |
| 6 | Throughput | Operations per second for sign-in and refresh, one process, pool sizes 4, 10 and 20, as review 13's T1 measured for SQLite. Sets the pool default |
| 7 | Two processes | Two scratch processes on one database: one lease holder, a job scheduled in each runs once, and the wait for a job scheduled in the process without the lease |
| 8 | Versions | Checks 1 to 5 on Postgres 16 and on 18 |
| 9 | Lost connection | A connection killed mid-operation (`pg_terminate_backend`): the operation answers `unavailable`, and nothing it wrote remains |
| 10 | Two migrators | Two concurrent `migrate` runs: the advisory lock lets one run, and the other reports the schema current |

Run checks 1 and 3 first: if either fails, the adapter's shape changes before anything else matters.

## 6. What stays out, and open questions

**Out:**

- MySQL and other databases;
- a tool that copies data from SQLite to Postgres or back;
- replication, failover and high availability, which are the database operator's;
- Postgres as storage for Convex, which keeps its own;
- using the adapter without the standalone server (embedding it in another app, with no job runner);
- Postgres below 16;
- `jsonb` queries over `doc`.

**Open questions, each with the author's default:**

1. **TLS to the database:** follow the connection string's `sslmode`; `check` warns when the host isn't loopback and `sslmode` is `disable` or absent.
2. **Clock source with several processes:** each process's own clock, with `check`'s 1 s warning, rather than reading Postgres's `now()` in every operation.
3. **Pool size default:** from spike check 6, held as an option.
4. **The test database for the suite:** `EVO_AUTH_TEST_DATABASE_URL`, set only in the VM lane, with `test:postgres` failing rather than skipping without it.
5. **Schema name:** `evo_auth` by default, refused unless it's a plain identifier.
6. **The nightly full suite:** runs the Postgres leg only once the VM lane can provide a database. Until then, the gate names it as not run rather than passing over it.

## 7. Where review 13 section 14 no longer holds

Section 14 kept "Postgres or other databases" and "more than one process" out of phase 2. This review brings both in, the second only on Postgres. "High availability or replication" stays out.

The gap list's "a storage contract suite ready for a new adapter" holds for core: `runStorageContract` is generic and adapter-blind. It doesn't hold for the server. Review 13's T2 and T5 built the job runner, its lease and the webhook outbox on SQLite's synchronous connection, so the server's half needs slice 1 before any Postgres work.

**Confidence: 65%.** What holds it down:

- the retry limit under contention (spike check 1);
- order parity across collation and nulls (spike check 3);
- slice 1's size, which touches the outbox and the lease;
- the multi-process behaviour, measured by nobody yet.

## Sources

- PostgreSQL 18.7, 17.12, 16.16, 15.20, 14.25 and 19 RC 2 released: https://www.postgresql.org/about/news/postgresql-187-1712-1616-1520-1425-and-19-rc-2-released-3442/
- pg on npm: https://www.npmjs.com/package/pg?activeTab=versions
- postgres (Postgres.js) on npm: https://www.npmjs.com/package/postgres?activeTab=versions
