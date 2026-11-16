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

## 8. Rulings on the design attack

The design was attacked on 16 November 2026 by an agent that read this repository's code on main, PostgreSQL's version 17 documentation and the shipped source of pg 8.23.1 and its parts (`temp/review-23/design-attack.md`: 11 findings, 13 notes, a verdict for 89 statements). The author read the report in full, checked F1 to F3 and F6 to F8 against main `8776b90e`, and accepted all 11 findings and all 13 notes; none of the report's claims proved wrong. Where this section differs from sections 1 to 7, this section holds. Five rulings change the design's shape: F1, F2, F3, F7 and F10. The slice order changes too: a small core slice now goes first, and the multi-process slice gets a defined scope in place of its "list the state" task.

### Rulings on the findings

**F1. A process that finds the lease held starts as a standby, on Postgres only.** 85%.

- **Standby:** the process serves requests and tries to take the lease on each 10 s renewal tick. A process that loses the lease drops back to standby, and its delivery loop stops until it holds the lease again. Failover is within about 40 s (the 30 s lease plus one tick).
- **SQLite:** keeps the refusal at start and the halt on a lost lease (`runner.ts:344-360`, `create-server.ts:286`).
- **Which store does what:** a `multiProcess` flag on `ServerStorage` decides it.
- **Where it's built:** slice 4. Until then, a second process on Postgres is refused at start, as it is on SQLite.

**F2. A new core slice comes first, and "core changes nothing" is withdrawn.** 90%.

- `jobs.list()` may return a promise, and the suite awaits it. Awaiting a plain array still works, so the existing test setups don't change here.
- `StorageContractAdapter` gains a required field, `concurrency: "serial" | "concurrent"`.
- The case at `contract.ts:547`:
  - always checks that a failure doesn't block the next operation;
  - for `serial` adapters, also checks that the second operation waits for the first;
  - for `concurrent` adapters, checks instead that both operations start, that the failed one rolls back only its own writes, and that the second commits.
- `transact`'s doc comment changes to "as if run one at a time".
- An in-process queue is rejected, because it would make the connection pool pointless.

**F3. Unique-index races are handled with a savepoint.** 80%.

- Every write that touches a unique column runs under a `SAVEPOINT`.
- On a `23505` error, the adapter rolls back to the savepoint and queries for the row holding the value, in the same snapshot:
  - **holder visible:** SQLite's refusal, worded as `uniqueRefusal` words it today;
  - **holder not visible:** a race, retried like a `40001` and counted against the same limit.
- The design's reading of `adapter.ts:299` is withdrawn: SQLite checks for the holder after the write fails, not before.

**F4. Connection failures are handled explicitly.** 80%.

- The pool gets an `'error'` listener that logs a named event with no message.
- Each checked-out client gets an `'error'` listener while it is checked out.
- A failed client is destroyed, not returned to the pool. This relies on `release(true)` [assumed].
- Defaults: `keepAlive` on, connect timeout 5 s, query timeout 15 s (held as an option), and `idle_in_transaction_session_timeout` 60 s.

**F5. Migration and first creation share one routine at READ COMMITTED.** 90%.

- Its first statement is `pg_advisory_xact_lock`, on a key derived from the schema name.
- The version is read after the lock is taken, so a process that waited sees the other's commit.

**F6. Job wakes cross processes through `LISTEN`/`NOTIFY`.** 85%.

- An operation that scheduled a job sends `pg_notify` before its `COMMIT`. Postgres delivers the notification on commit [doc, not re-read this session].
- The lease holder listens on one dedicated connection and wakes once whenever that connection reconnects.
- The 10 s renewal stays as a fallback.
- A short poll for email jobs only is rejected.

**F7. The `AsyncLocalStorage` refusal is kept.** 90%. The existing SQLite test (`server/test/storage/adapter.test.ts:246-259`) is mirrored in `packages/postgres/test`. It is not added as a core contract case, because the Convex test setup has no equivalent.

**F8. The seam slice's scope names every file the attacker listed.** 85%.

- **Files:**
  - `cli/context.ts`: `openExistingStorage` returns a `ServerStorage`;
  - `cli/database.ts` and `storage/migrate.ts`: split per store;
  - `cli/start.ts`;
  - `adapterOf`: replaced by a brand that either store sets;
  - `webhooks/index.ts`;
  - `writeInOperation`: becomes asynchronous;
  - the two commit listeners: move onto `ServerStorage`;
  - the SQLite-only SQL.
- **The seam's form:** `ServerTables` is a handle passed into a transaction, so the runner's job stays a single transaction.
- **Key rotation:** `t3/key-rotation` is not merged. The slice starts from main after IMP-0122 merges and includes its `cli/second-factor.ts`.

**F9. Connection settings are checked as pg actually reads them.** 90%.

- The adapter refuses to open without `EVO_AUTH_DATABASE_URL`.
- The guide says pg can still fill parts missing from the URL from `PG*` variables.
- For a host that isn't loopback, `check` warns on the TLS setting pg resolves (TLS off, or certificate checking off, which covers `no-verify`), not on how `sslmode` is spelled.
- The guide explains pg's meaning of `require` and names `uselibpqcompat=true`.

**F10. Indexes and equality are written so the planner can use the indexes.** 80%; spike check 3 measures it.

- Every index column is created `ASC NULLS FIRST`.
- Indexed text columns are declared `COLLATE "C"` on the column, which makes the unread collation page irrelevant.
- Equality is written `= $n`, or `IS NULL` for a missing value.

**F11. The accepted versions are the tested ones: 16, 17 and 18.** 85%.

- Each of the three runs the full contract.
- A version above 18 opens, and `check` warns about it.
- 19 joins the list from a recorded full run. Its release date comes from the attacker's reading; the author did not re-read it.

### Rulings on the notes

1. **Webhook delivery:** the delivery pick checks the lease in its own transaction. The done-when is reworded (slice 4 below).
2. **Hooks can run twice:** the guide line saying so is new work in slice 3. The claim about Convex is dropped.
3. **Booleans:** converted to 0 or 1, as `driver.ts:54` does.
4. **NUL characters:** logged only, because no normal user route reaches this. The SQLSTATE refusal covers it.
5. **Encoding:** the adapter refuses a `server_encoding` other than UTF8.
6. **Commit-time loss:** the guide says an `unavailable` answer can follow a commit. The refresh grace window covers the client's retry.
7. **Clock checks:** the guide says to run `check` on each server host.
8. **SQLite-only SQL:** in slice 2's scope.
9. **Supported-versions record:** its shape changes before the Postgres row is added.
10. **Core's command line:** core changes in two slices, 1 (the contract) and 3 (`init --postgres`).
11. **Schema creation rights:** `check` reports a missing `CREATE` right, and `start`'s refusal names it.
12. **Test scope:** slice 2's impact is ruled wide, so it runs all of `packages/server/test`. Slice 1 runs the two contract suites.
13. **Dependency script:** its lists and fixtures are in slice 3's scope. The circular optional peer stays.

The race of two accepts of one invitation (`contract.ts:2018`) joins the list of racing cases.

### The design as it now stands

**Changed rulings:** versions (F11), more than one process (F1, F6) and migrations (F5).

**Hard parts:**

- Rows changed: 3 (F3), 5 and 8 (F10), and 12 (F4).
- New row 14: a storage call from inside an operation is refused (F7).
- New row 15: `server_encoding` must be UTF8.

**Slices, in order.** This table replaces section 3's.

| # | Slice | Review | Done when |
|---|---|---|---|
| 1 | Core contract ready for a concurrent adapter (F2) | normal | The contract runs without failures on SQLite and on the Convex test setup |
| 2 | The server's own tables behind an asynchronous seam (old slice 1 plus F8), after IMP-0122 merges | security | All of `packages/server/test` and the SQLite contract run without failures; the browser specs are rerun in the VM |
| 3 | `@evo-auth/postgres` with one process (old slice 2 plus F3, F4, F5, F7, F9, F10, notes 2-6, 9, 11 and 13) | security | `packages/postgres/test`, including the nested-call case, runs without failures in the VM on 16, 17 and 18. `test:postgres` fails, never skips, when its database URL is unset. `server/test/cli` covers the Postgres options. The browser specs are rerun on Postgres 17 |
| 4 | More than one process (F1, F6, note 1, the guide section, the clock warning) | security | `packages/postgres/test/processes` runs without failures in the VM: one lease holder; jobs run once whichever process wrote them; an email job written by the non-holder starts within 1 s; the standby takes over within 40 s of the holder being killed; no process sends a delivery unless it held the lease when it picked it, and each delivery is sent at least once |

**The spike.** This table changes section 5's.

| # | What it decides | Check |
|---|---|---|
| 1 | Retry limit | Run with the indexes and query shapes as built; otherwise as before |
| 2 | Race outcomes | Add the first sign-in on one provider account and the invitation accept. Passes only when every returned outcome is what the contract expects and nothing throws |
| 3 | Order parity and index use | Add `EXPLAIN` on populated tables. Passes only on an index scan with no sort |
| 4 | Contract speed | Unchanged |
| 5 | Values | Add the boolean conversion and the refusal of a non-UTF8 database |
| 6 | Throughput | Unchanged |
| 7 | Two processes | Add the `NOTIFY` wake, standby takeover, and a wake after the listening connection reconnects |
| 8 | Versions | Run on 16, 17 and 18 |
| 9 | Lost connections | Add Postgres restarting while the server idles, and a black-holed connection that frees its pool slot within the query timeout |
| 10 | Migrators | Add two concurrent first starts on an empty schema |
| 11 | Nested call | New: a hook that calls storage is refused at once |

**Spike order:**

1. Checks 1, 2 and 3 run first, because each can change the adapter's shape.
2. Then checks 9 and 10.
3. Then check 7, which only gates slice 4.

**What stays out:** unchanged.

**Open questions:** questions 1 to 6 keep their defaults, with question 1 as ruled in F9. Two are new:

- **Question 7, timeouts:** the defaults in F4; spike check 9 confirms them.
- **Question 8, lock key:** `hashtextextended` of `evo-auth:` plus the schema name, assumed to exist on 16 and later; spike check 10 runs it.

**Confidence:**

| Section | Confidence |
|---|---|
| Rulings | 85% |
| Hard parts | 75% |
| Slices | 80% |
| Spike | 85% |
| Overall | 70% (was 65%) |

Three things hold it down: whether the planner uses the indexes, the retry rate under the savepoint rule, and whether pg's timeout and destroy behaviour is as assumed.

## 9. Rulings after the spike (2026-11-16)

The spike ran section 8's eleven checks on Postgres 16.16, 17.12 and 18.7 (pg 8.23.1, Node 26.3.0, in a VM on the Ubuntu server). Its report is `docs/spikes/postgres.md` (main `1fe37ac8`). All eleven hold; five hold with a difference the design did not expect. The author read the report in full and ruled. One ruling changes: the retry limit becomes a time budget instead of a count. Nothing needs measuring before slice 3 is briefed; the two new measurements go into slice 3's done-when.

- **R1. The retry limit is a time budget, and the pool default is 4.** 75%.
  - **The limit:** an operation starts no new attempt once 10 s have passed since its first attempt began. After that it answers `unavailable`. The backoff stays as the spike ran it: full jitter, up to 2 ms × 2^(n−1), capped at 100 ms.
  - **Why not a count:** the worst attempt count depends on load and pool size, from 9 in check 1 to 48 in check 6. A time budget means the same thing at every pool size, and it is what a person signing in waits for. Section 5's "twice the worst, never under 10" is withdrawn.
  - **The conflicts are accepted as inherent.** Postgres takes predicate locks on B-tree index pages, and a lookup for a key that does not exist yet is part of every new sign-in. Isolation and the schema do not change. The lever is how many transactions run at once, which is the pool size.
  - **Why pool 4:** every deployment starts as a new database, and its first sign-ups arrive in bursts. On a new database pool 4 is the best measured (491 sign-ins a second, at most 12 attempts). On a populated database it gives 81% of pool 20's sign-ins (623 against 769 a second). Refresh at pool 4 is 1,131 a second, 3.7 times SQLite's 303 on the same VM. The guide says to raise the pool once the tables have filled.
  - **The further measurement is in slice 3's done-when:** slice 3's builder runs check 6's new-database sign-in load (64 in flight, sequential provider ids) at pools 4 and 20, in the VM, on the real adapter. It holds when no operation answers `unavailable` and the slowest sign-in, whose time is recorded, finishes under 5 s, half the budget.
- **R2. F3 stands as ruled.** 90%. No contract race surfaced as `23505`; all came back as `40001`. Slice 3 gets the directed blind-insert race as a test in `packages/postgres/test`: it is the only case that reaches the savepoint path.
- **R3. Check 3's pass condition is reworded.** 90%. With `enable_sort`, `enable_seqscan` and `enable_bitmapscan` off, the plan walks the index with no sort. The planner choosing a sort for small result sets, or for whole-table reads with no limit, is a cost choice, not a fault in the index form. Slice 3's test: every query shape the builder emits, run with those settings off, uses its index. `IS NOT DISTINCT FROM` stays banned.
- **R4. F4 gains three things, and no retry on a fresh connection.** 75%.
  - **No retry:** the dead connection is noticed only when the 15 s query timeout runs out, so a retry would still cost 15 s. The case comes from an outage (a failover or a partition), where one `unavailable` is acceptable.
  - **Keep-alive:** `keepAliveInitialDelayMillis` is 10 s on every connection. It matters most for the long-lived `LISTEN` connection; the 10 s renewal stays its fallback.
  - **`idle_in_transaction_session_timeout` drops from 60 s to 10 s.** A dead backend's locks then clear inside the 15 s query timeout of a write waiting on them. The guide says hooks must finish well inside 10 s, because an operation is open while they run.
  - **Unchanged:** query timeout 15 s, connect timeout 5 s.
  - **Slice 3's VM case:** black-hole the connection of an operation holding a row lock, then start a second write to the same row. The second write commits within 15 s.
- **R5. Commit listeners run outside the nested-call mark.** 95%. On Postgres, as on SQLite, they run after `COMMIT` under `inside.exit`. A requirement on the adapter, with a slice 3 test: a job scheduled by an operation wakes the in-process runner and is not refused.
- **R6. The int8 parser and the lock key.** 95%. The `int8` parser is installed per pool, never on pg's global types, so an app's own pg use is untouched. The lock key is computed and used inside SQL and never selected back to the client.
- **R7. The password lives only in `EVO_AUTH_DATABASE_URL`, percent-encoded.** 90%. The guide says not to rely on `.pgpass` (pg 8.23.1 marks it deprecated and pg 9 removes it) or on `PGPASSWORD`, which pg would otherwise fill in silently (F9). Connections without a password, such as peer or certificate authentication, stay possible through the URL.
- **R8. Postgres 16 stays supported.** 85%. On 16 only creating the schema and truncating are slow, about 0.8 s each; operations cost the same as on 17 and 18. For an operator that is one slow first start or migration. `test:postgres` runs the full 212-case contract on 16 with truncation, as on 17 and 18, and takes longer there. The cause is logged as not established and is not chased.
- **R9. Nothing is added to F7.** 90%. The refusal prevents both harms whatever the hook does, so the untried case (a hook writing a row the operation already wrote) cannot occur while the refusal is on. Check 11's two hooks, one reading and one writing, become slice 3's tests.
- **R10. Slice 1 stands as section 8 has it.** 95%. With `jobs.list()` asynchronous, the Postgres harness reads the jobs table directly instead of keeping a copy, and it runs the serial-order case in its concurrent form instead of leaving it out.

**Slices and order:** all four stand, in section 8's order. Slice 3's done-when gains: the check 6 rerun (R1), the blind-insert race (R2), the forced-planner index test (R3), the black hole with a second writer (R4), the commit-wake test (R5), and the two nested-call hooks (R9).

**Confidence: 80%** (the author's; section 8 gave 70%). What holds it down: the new-database sign-in load under the 10 s budget and pool 4, which only slice 3's rerun proves; and slice 2's size, which the spike did not touch.

Nothing is briefed from these rulings while the owner's hold on new work is in force (16 November 2026); review 23 is not yet in the planning records.

## Sources

- PostgreSQL 18.7, 17.12, 16.16, 15.20, 14.25 and 19 RC 2 released: https://www.postgresql.org/about/news/postgresql-187-1712-1616-1520-1425-and-19-rc-2-released-3442/
- pg on npm: https://www.npmjs.com/package/pg?activeTab=versions
- postgres (Postgres.js) on npm: https://www.npmjs.com/package/postgres?activeTab=versions
