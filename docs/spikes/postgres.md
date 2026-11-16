# Postgres spike: the eleven checks review 23 rests on, measured on Postgres 16, 17 and 18

Run on 2026-11-16 by a spike agent, in its own worktree (branch `t3/postgres-spike`, base main `e72d8ffe`), inside a Linux VM (Ubuntu 24.04.5, `--kind vm` with systemd, 8 vCPUs, 16 GB) on the Ubuntu server made with the fleet-vm skill. Postgres, Node and the scratch code were installed and run only in that VM; nothing ran on the Windows PC except the TypeScript build of `@evo-auth/core` and `@evo-auth/server` from the worktree, which was copied in. Postgres listened on the VM's 127.0.0.1 only. No account was created anywhere. The scratch code is not committed; a copy of its source (no `node_modules`, logs, keys or passwords) is in the main checkout's `temp/spike-postgres/` for whoever builds the adapter. The database password was made by a script in the VM, kept only in the VM's `~/.pgpass`, and deleted with the VM; no connection string carries it. This page records what the scripts printed.

It answers the eleven checks of `.design/evo-auth-spec-review-23.md` section 8's spike table, read with section 5's, which it amends. Checks 1, 2 and 3 ran first, on Postgres 18; all three held, so the rest ran in the order section 8 gives: 9 and 10, then 7, then 4, 5, 6, 8 and 11.

**Verdict: all eleven hold. Five hold with a difference the design did not expect, and one of those changes a ruling.**

- **Check 6 (throughput), and with it check 1's retry limit.** Sign-ins of *different* accounts conflict under `SERIALIZABLE`. At 64 sign-ins in flight on a new database, the most attempts one sign-in needed was 48 at pool 20, against 9 in check 1's 25-way bump. Sign-in throughput fell as the pool grew: 491, 306 and 156 a second at pools 4, 10 and 20. The cause, measured: Postgres takes its predicate locks on B-tree index *pages*. A lookup that finds no row (no account yet, no session with that id) locks the leaf page, and other sign-ins insert into the same page. With random account ids on a table of 50,000 rows, the same load needed at most 3 attempts and scaled to 769 a second at pool 20. Section 2's "a limit of attempts, set by spike check 1" does not cover this load: check 1's rule gives 18, and sign-ins here needed up to 48.
- **Check 2 (race outcomes).** Every one of the 1,200 runs of the racing cases surfaced as `40001`; none as `23505`. F3's savepoint path was reached only by a directed race that writes without reading first, and there it worked: one `23505` race, retried, then SQLite's refusal.
- **Check 3 (index use).** Order matched SQLite exactly, and every query shape *can* be served by its index with no sort. With the planner left to choose, it picked a sort for 26 of 606 shapes at 20,000 rows and 5 at 200,000. All were small result sets or whole-index reads without a limit, where a sort costs less. The strict pass condition ("an index scan with no sort") does not hold for those few, so it should be reworded.
- **Check 9 (lost connections).** Each case answered `unavailable` within the query timeout, wrote nothing and left the process up. A black-holed backend stayed on the server for about 60 s (the `idle_in_transaction_session_timeout`) holding its locks. A black-holed *idle* pooled connection costs the next request the whole 15 s and an `unavailable`; the design does not say that request is tried again on a new connection, and it is not.

- **Check 8 (versions).** Every outcome on 16 and 17 matched 18. On 16, creating the schema and truncating its tables took about 0.8 s each, against about 25 to 45 ms on 17, so the test harness spends about a second a case there.

The full list is under "What the design did not expect".

## Versions

| Item | Version |
|---|---|
| OS | Ubuntu 24.04.5 LTS, kernel 6.8.0-149-generic (cua `linux:24.04-disk`, a qemu VM) |
| Postgres 16 | 16.16 (`postgresql-16` 16.16-1.pgdg24.04+1, from apt.postgresql.org) |
| Postgres 17 | 17.12 (`postgresql-17` 17.12-1.pgdg24.04+1, from apt.postgresql.org) |
| Postgres 18 | 18.7 (`postgresql-18` 18.7-1.pgdg24.04+2, from apt.postgresql.org) |
| `postgresql-common` | 295.pgdg24.04+1 |
| Node | v26.3.0, the nodejs.org linux-x64 tarball, checked against its `SHASUMS256.txt` |
| npm | 11.16.0 |
| pg and its parts | `pg` 8.23.1, `pg-pool` 3.14.0, `pg-protocol` 1.16.1, `pg-types` 2.2.0, `pg-connection-string` 2.14.1, `pgpass` 1.0.5, `pg-int8` 1.0.1, `pg-cloudflare` 1.4.1, `split2` 4.2.0, `postgres-array` 2.0.0, `postgres-bytea` 1.0.1, `postgres-date` 1.0.7, `postgres-interval` 1.2.0, `xtend` 4.0.2 (from npm; `pg-native` not installed) |
| `@evo-auth/core`, `@evo-auth/server` | 0.1.0, `tsc -b packages/server` of main `e72d8ffe` in the worktree, copied into the VM's `node_modules` by hand |
| SQLite (reference) | `node:sqlite` in Node 26.3.0, through the server package's own `openSqliteStorage` |

## The setup

- **The VM.** A `--kind vm` Linux VM, because check 9 restarts Postgres with systemd and drops packets with iptables. Postgres 16, 17 and 18 came from the PostgreSQL project's apt repository (`apt.postgresql.org.sh`), one cluster each, on ports 5416, 5417 and 5418, with `listen_addresses = '127.0.0.1'`; `ss` showed each listening on 127.0.0.1 only.
- **The databases.** A script in the VM made a login role `spike` (not a superuser) with a random 32-character password, wrote it only to `~/.pgpass` (mode 0600), and on each cluster made two databases owned by it: `spike`, `UTF8` with the collation `en_US.UTF-8` (a real linguistic locale, so `COLLATE "C"` on the columns is what decides the order, not the database default), and `spike_latin1`, `LATIN1`, for the encoding refusal. The connection strings name no password; `pg` reads `.pgpass` itself. Nothing printed or logged a connection string.
- **Privacy.** The `@evo-auth` packages came only from the worktree's build. The VM's `.npmrc` set `@evo-auth:registry=http://127.0.0.1:9/`; `npm view @evo-auth/core version` failed against it, so no lookup of the scope could leave the VM. `pg` and its parts came from the public registry as usual.
- **The scratch adapter** (`lib/pg-adapter.mjs`), written to section 2's rulings as section 8 changes them:
  - every operation one `BEGIN ISOLATION LEVEL SERIALIZABLE` on a pooled client, retried whole on `40001`, `40P01` and a unique race (F3), with full-jitter backoff (a random wait up to 2 ms × 2^(attempt−1), at most 100 ms), `tx.now()` read again for each attempt. For measuring, the attempt limit was set to 1,000, so no figure below was cut short by it;
  - F3's savepoint around every write to a table with a unique index; on `23505`, roll back to the savepoint and look for the holder in the same snapshot: visible gives SQLite's refusal text, not visible is a race and is retried;
  - F10: every index column `ASC NULLS FIRST`, every indexed text column `TEXT COLLATE "C"`, equality written `= $n` or `IS NULL`, orders `ASC NULLS FIRST` and `DESC NULLS LAST`, the `after` cursor built null-aware as the SQLite adapter builds it;
  - BIGINT for times and numbers, read back as a number by a per-pool `int8` parser that refuses a value above 2^53 with SQLSTATE `22003`; booleans bound as 0 or 1; `doc` as `TEXT`; every name quoted and qualified with the schema; every error turned into a `PostgresFailure` holding only the SQLSTATE;
  - F4: a pool `'error'` listener and a listener on each checked-out client, both logging a named event with no message; a failed client released with `release(true)`; `keepAlive` on, connect timeout 5 s, `query_timeout` 15 s, `idle_in_transaction_session_timeout` 60 s;
  - F5: one routine (`settleSchema`) for first creation and `migrate`, at `READ COMMITTED`, first statement `pg_advisory_xact_lock(hashtextextended('evo-auth:' || schema, 0))`, version read after the lock, from a one-row `schema_version` table;
  - F7: the `AsyncLocalStorage` refusal of a storage call from inside an operation, as the SQLite adapter has it;
  - row 15: open refuses a `server_encoding` other than `UTF8` and a `server_version_num` below 160000;
  - F6: an operation that scheduled a job sends `pg_notify` before its `COMMIT`.
  The tables are generated from the server package's built `TABLES` (core's `TABLE_NAMES`, `INDEXES` and `UNIQUE_INDEXES`), plus `jobs`, `runner_lease`, `webhook_deliveries` and `schema_version`.
- **The contract's own cases.** `lib/contract-pg.mjs` calls core's `runStorageContract` with a test API that only collects each case by name, then runs the named cases unchanged against the scratch adapter. The contract's `jobs.list()` is synchronous (F2), so the harness keeps a copy of the jobs table, read again after every operation. The same cases run against the real SQLite adapter, built as `packages/server/test/storage/support.ts` builds it, as the reference.
- **Every measuring tool was checked on a known answer first**, one that must pass and one that must fail:
  - the racing cases: a `READ COMMITTED` run of the 25-way bump failed (`expected 20, got 2`), and of the username race failed 4 of 5 (`users: the unique index by_username already holds those values` thrown instead of `taken`); the same cases passed on SQLite;
  - the order comparison: with the columns left in the database's `en_US.UTF-8` collation it found 2,665 mismatches in 8,110 comparisons;
  - the EXPLAIN reader: a `LIKE '%zz%'` query ordered by `doc` read `Sort>Seq Scan`, fail; a primary-key lookup read `Index Scan`, pass;
  - the migrators: with no lock, 20 of 20 runs ended `created + error:23505`;
  - the lost-connection cases: with the F4 listeners removed, the process exited (below);
  - the nested-call refusal: with it removed, the hook's call ran (below).
  The first few runs of each long measurement were read before the rest ran.

## 1. Retry limit

**Done.** The contract's "loses no update when operations start together" case, unchanged: 25 operations read one counter row, wait a tick, patch it, and every fifth throws; the counter must end at 20. Twenty runs at each pool size, on the indexes and query shapes as built (F10).

**Printed** (Postgres 18.7):

```
pool 4:  SUMMARY {"runs":20,"passed":20,"failed":0,"c40001":937,"c40P01":0,"uniqueRace":0,"unavailable":0,"maxAttempts":8,"msMedian":137,"msMax":185}
pool 10: SUMMARY {"runs":20,"passed":20,"failed":0,"c40001":1725,"c40P01":0,"uniqueRace":0,"unavailable":0,"maxAttempts":9,"msMedian":181,"msMax":279}
pool 20: SUMMARY {"runs":20,"passed":20,"failed":0,"c40001":2135,"c40P01":0,"uniqueRace":0,"unavailable":0,"maxAttempts":9,"msMedian":218,"msMax":298}
```

One run's attempts at pool 20: `hist {"1":4,"2":2,"4":1,"5":2,"6":5,"7":2,"8":5,"9":1}`.

**Verdict: holds.** Every bump was counted once in all 60 runs. The most attempts any operation needed was 9, so section 5's rule (twice the worst, never under 10) gives a limit of 18. A run's median time was 137 ms at pool 4, 181 ms at pool 10 and 218 ms at pool 20; the slowest run took 298 ms. Check 6 below found sign-ins needing up to 48 attempts under a heavier load, so the limit this check sets does not cover sign-ins on a new database; see check 6.

## 2. Race outcomes

**Done.** Each racing case 100 times at pool 10, unchanged from the contract, and passing only when every returned outcome was what the case expects and nothing threw:

- the four section 8 names: two exchanges of one refresh token, two users taking one username (TST-0211), two first sign-ins of one provider account (the contract has no such case; the spike's own expects both signed in to one user, with one account and two sessions, as on SQLite), and the invitation case (TST-0131) that ends in two accepts of one link;
- the other racing cases section 2 lists, and those added since: two redemptions of one code (TST-0099), one authenticator step twice and one backup code twice (TST-0182), reverification with a second factor (TST-0190), the second step's code twice (TST-0187), two completions racing for one name and a profile change racing a completion (TST-0216), and two completions of one passkey sign-up row (TST-0200).

**Printed** (Postgres 18.7), one line per case:

| Case | Passed | `40001` | `23505` race | `23505` refusal | Most attempts |
|---|---|---|---|---|---|
| Two exchanges of one token | 100/100 | 121 | 0 | 0 | 3 |
| TST-0211 username race | 100/100 | 112 | 0 | 0 | 3 |
| First sign-in of one account, twice (spike case) | 100/100 | 100 | 0 | 0 | 2 |
| TST-0131 invitation, two accepts | 100/100 | 109 | 0 | 0 | 4 |
| TST-0099 two redemptions | 100/100 | 100 | 0 | 0 | 2 |
| TST-0182 one step twice | 100/100 | 100 | 0 | 0 | 2 |
| TST-0182 one backup code twice | 100/100 | 100 | 0 | 0 | 2 |
| TST-0190 reverify with a second factor | 100/100 | 100 | 0 | 0 | 2 |
| TST-0187 the second step twice | 100/100 | 100 | 0 | 0 | 2 |
| TST-0216 two completions for one name | 100/100 | 100 | 0 | 0 | 2 |
| TST-0216 profile change racing a completion | 100/100 | 102 | 0 | 0 | 3 |
| TST-0200 two completions of one row | 100/100 | 100 | 0 | 0 | 2 |

In every one of these cases the flow reads the key before it writes it, and every race came back as `40001`. So the contract never reached F3's savepoint path. A directed race reached it: one transaction inserts a username and waits, a second inserts the same name without reading first, then the first commits. 100 runs:

```
SUMMARY blind-insert race: refused as SQLite words it 100/100; {"users: the unique index by_username already holds those values | 23505-race 1 23505-refusal 1 40001 0 attempts 3":100}
names held twice: 0
NO SAVEPOINT: the insert failed 23505; the holder query after it failed 25P02
```

Each run went: the second insert's `23505`, holder not visible in its snapshot, retried; the retry's `23505`, holder visible, SQLite's refusal text. The last line confirms the attacker's unmeasured claim: without the savepoint, the holder query in the same transaction fails `25P02`.

**Verdict: holds, with a difference the design did not expect.** One winner and the contract's outcome every time, with no throw: 1,200 runs. Races surfaced only as `40001`. The savepoint rule is still needed for a write that does not read first, and it works as ruled.

## 3. Order parity and index use

**Done, parity.** 300 rows in every one of the 15 core tables, written in identical batches to the real SQLite adapter and the scratch adapter. A memory clock gave both the same creation times, with ties inside and across operations. Indexed text was drawn from 49 values: upper and lower case, punctuation, spaces, a non-breaking space, `é` and `e` with a combining accent, `ß`, `ı`, `ﬁ`, Japanese, an emoji and the empty string. Numbers included ±(2^53 − 1). About one value in five was missing. For every index of every table, both stores answered:

- the whole index, both directions;
- `eq` on the first field for every value it holds, missing included, both directions;
- `gt`, `gte`, `lt` and `lte` on pivots, both directions and with a limit;
- core's own `prefixRange` for seven prefixes, as the prefix searches build it;
- `eq` with a bound on the second field;
- every page size of 1, 3 and 7, paged with `after` through the whole index and through an `eq` range in both directions. Each store's pages were compared with its own full read, and the two stores' pages with each other.

**Printed** (Postgres 18.7, database collation `en_US.UTF-8`):

```
PARITY comparisons 8110 mismatches 0
control (columns without COLLATE "C"): PARITY comparisons 8110 mismatches 2665
```

**Done, index use.** Each table filled with 20,000 rows, then 200,000, through multi-row inserts, with random high-cardinality text (about 3% missing, plus a common value) and spread times, then `ANALYZE`. For each index, the SQL the adapter builds for 12 query shapes went through `EXPLAIN (FORMAT JSON)`: all fields `eq`; first field `eq` asc and desc with a limit, missing (`IS NULL`), and without a limit; `lte`, and `gte` desc, with a limit; the whole index asc and desc with a limit, and without one; `after` cursors on an `eq` range and on the whole index in both directions; and two `eq` with a bound. A plan passed only on an `Index Scan` or `Index Only Scan` with no `Sort` and no `Seq Scan`. Where the planner chose otherwise, the same query ran again with `enable_sort`, `enable_seqscan` and `enable_bitmapscan` off, which asks whether the index can serve the order at all.

**Printed** (Postgres 18.7):

```
20,000 rows:  EXPLAIN shapes 606 pass 580 fail 26   (every fail: index serves it when forced; CANNOT: none)
200,000 rows: EXPLAIN shapes 606 pass 601 fail 5    (every fail: index serves it when forced; CANNOT: none)
CONTROL IS NOT DISTINCT FROM on sessions.by_userId: pass=false nodes=Limit>Gather Merge>Sort>Seq Scan
```

At 20,000 rows the 26 were: 18 whole-index reads without a limit (`Sort>Seq Scan`); 3 all-fields `eq` and 3 first-field `eq` without a limit, on values that match a few rows (`Sort>Bitmap Heap Scan`); one `gte` desc and one `after` cursor (`Limit>Sort>Bitmap Heap Scan>BitmapOr…`). At 200,000 rows only the `eq`-without-limit pairs and one cursor were left. For example:

```
PLAN FAIL passkeys.by_userId [first eq, no limit] nodes=Sort>Bitmap Heap Scan>Bitmap Index Scan indexes=passkeys_by_userId | forced: index serves it nodes=Index Scan indexes=passkeys_by_userId
```

**Verdict: holds, with a difference the design did not expect.** The order matches SQLite exactly in both directions and in every page. Every shape can walk its index with no sort, so F10's index form is right. The strict pass condition fails for a few shapes, because the planner prices a bitmap scan and a small sort below an index walk. That happens when a few rows match, or when the whole table is read with no limit. That is cost, not shape. The control confirms F10's other ruling: equality written `IS NOT DISTINCT FROM` gets a sequential scan and a sort even at 200,000 rows.

## 9. Lost connections

**Done**, on Postgres 18.7, each part in a fresh process:

- **terminate:** `pg_terminate_backend` on the operation's backend while the flow awaits between queries, and again during a query (`pg_sleep`);
- **restart:** `systemctl restart postgresql@18-main` while the pool holds four idle clients and no operation runs, then again while an operation awaits between queries;
- **black hole:** iptables drops the operation's connection both ways (`OUTPUT --sport` and `--dport` on its local port) while it awaits, then the next query is sent;
- **idle black hole:** the same on the pool's one idle connection, then an operation picks it up;
- **controls:** terminate and restart with the F4 listeners removed.

**Printed** (Postgres 18.7; timestamps dropped and several lines joined, the words and figures as printed):

```
terminate: operation answered: StorageUnavailable code=unavailable reason=connection lost after 702 ms; rows it wrote that remain: 0
terminate during pg_sleep: StorageUnavailable code=unavailable reason=connection lost after 302 ms; rows it wrote that remain: 0
next operation: ok after 9 ms; events ["evo_auth.postgres.client_error","evo_auth.postgres.client_error"]; process exit code 0

restart (idle): pool before restart: total 4 idle 4; restart returned after 6559 ms; pool after 1 s: total 0 idle 0
next operation: ok after 18 ms
restart while an operation awaits: StorageUnavailable code=unavailable reason=connection lost after 2548 ms; rows it wrote that remain: 0
next operation: ok after 11 ms; events: six evo_auth.postgres.idle_client_error; process exit code 0

black hole: operation answered: StorageUnavailable code=unavailable reason=connection lost after 15234 ms
pool now: total 0 idle 0 waiting 0; next operation (pool of 1): ok after 13 ms
the black-holed backend ended on the server 45 s after the next operation; rows it wrote that remain: 0

idle black hole: next operation (pool of 1): StorageUnavailable code=unavailable reason=connection lost after 15006 ms
pool now: total 0 idle 0; the operation after it: ok after 8 ms

control, terminate, listeners off: process exit code 1; "throw er; // Unhandled 'error' event"; severity: 'FATAL', code: '57P01'
control, restart, listeners off:   process exit code 1; "throw er; // Unhandled 'error' event"; severity: 'FATAL'
```

**Verdict: holds, with two differences the design did not expect.** Every lost connection answered `unavailable`. Nothing written remained, the pool slot was freed (`release(true)` destroys the client, as F4 assumed), the process stayed up, and the next operation succeeded. Without the listeners the process dies, as F4 said. The black hole freed its slot at 15.2 s, the query timeout. The two differences:

- The black-holed backend lived on in Postgres for about 60 s, the `idle_in_transaction_session_timeout`. It held its row locks all that time, so another write to the same row would wait past its own 15 s query timeout and answer `unavailable` too.
- An idle pooled connection that went dead silently cost the next operation 15 s and an `unavailable`. That operation is not tried again on a new connection, and `keepAlive` did not catch it within 15 s: pg passes `keepAliveInitialDelayMillis` (default 0, `pg/lib/client.js:96`) to `socket.setKeepAlive` (`connection.js:49`), and a 0 there leaves the system's delay unchanged.

## 10. Two migrators

**Done.** Two Node processes released at the same instant, 20 times for each scenario, through `settleSchema`. After taking the lock, each holds it for 200 ms, which widens the window a race needs.

**Printed** (Postgres 18.7):

```
SUMMARY two first starts, lock, READ COMMITTED: as expected 20/20; outcomes {"created + current":20}
SUMMARY two migrates 9->10, lock, READ COMMITTED: as expected 20/20; outcomes {"current + migrated":20}
SUMMARY CONTROL two first starts, no lock: as expected 0/20; outcomes {"created + error:23505":20}
SUMMARY CONTROL two migrates 9->10, lock, SERIALIZABLE: as expected 0/20; outcomes {"error:42701 + migrated":20}
hashtextextended on 18.7: 9093583129144524965
```

The test step 9 → 10 adds a column, so running it twice fails with `42701`. In a locked run, the waiting process took the lock 224 ms after starting and then read version 10.

**Verdict: holds.** The advisory lock let one process run and the other report the schema current, for first starts and for migrations. The `SERIALIZABLE` control fails every time, exactly as F5 said: the second migrator's snapshot comes from before the lock wait, so it runs the step again. `hashtextextended` exists on 18, and the same script ran on 16 and 17 (see check 8). Its value is above 2^53, so the adapter must never read it through its own `int8` parser. The first run of this script read it that way and was refused with `22003`.

## 7. Two processes

**Done.** Two scratch server processes, A and B, on one schema (`lib/runner-proc.mjs`):

- the lease row of `jobs/runner.ts`: 30 s, renewed or tried every 10 s;
- standby when the lease is held (F1);
- the lease holder `LISTEN`s on a dedicated connection and wakes once on each reconnect (F6);
- the in-process wake after a commit that scheduled a job;
- a job run that checks the lease in its own transaction.

A job is a `sendEmailChallenge` with delay 0 whose run writes a row to a `ran` table. The orchestrator wrote 50 jobs from each process, one at a time. Then it terminated A's listening backend and wrote a job from B straight away, then 10 more. Then it killed A with `SIGKILL` and wrote 5 jobs from B.

**Printed** (Postgres 18.7):

```
0.162 s A: holder {"how":"start"}            0.262 s B: standby {"how":"start"}
WAIT job written by B (no lease), run by A: n 50/50, median 3 ms, p95 6 ms, max 7 ms
WAIT job written by A (holder): n 50/50, median 3 ms, p95 6 ms, max 8 ms
11.067 s A: listener-lost      11.175 s A: listener-reconnected
WAIT job written by B while A's listener was down: 107 ms (ran by A reason reconnect)
WAIT jobs written by B after A reconnected: n 10/10, median 3 ms, p95 3 ms, max 3 ms
12.239 s killed A (SIGKILL); the lease it held expires 27.9 s later
TAKEOVER B holds the lease 28.0 s after A was killed
WAIT jobs written by B as holder: n 5/5, median 4 ms, p95 6 ms, max 6 ms
ONCE scheduled 116, ran rows 116, ran more than once 0, still in jobs 0
HOLDERS A@0.162 s(start), B@40.256 s(tick)
WAKE REASONS {"A:notify":60,"A:in-process":50,"A:reconnect":1,"B:in-process":5}
```

**Verdict: holds.** There was one lease holder at a time. Every job ran exactly once, whichever process wrote it. A job written by the process without the lease waited 3 ms median and 7 ms at most, well inside slice 4's 1 s. The reconnect woke the holder once and ran the job written while it was down, 107 ms after it was written. The standby took over 28.0 s after the holder was killed, because the lease had 27.9 s left. The design's "within about 40 s" is the worst case, when the kill comes just after a renewal. The first run of this check found a bug in the scratch adapter, not the design: it called the in-process wake while the operation's nested-call mark was still open, so the wake was refused as a nested call. The SQLite adapter avoids this by running its commit listeners under `inside.exit`; with the same fix, the run above is clean. Whoever builds the adapter needs the same.

## 4. Contract speed

**Done.** The first 50 runnable cases in the contract's own order, leaving out the serial-order case (F2), run with a fresh schema per case and then with all tables truncated between cases (`TRUNCATE … RESTART IDENTITY`), alternately, twice each. The contract had 212 runnable cases and none pending.

**Printed** (Postgres 18.7):

```
ROUND fresh f1: 50 cases in 2.59 s (52 ms a case); passed 50, failed 0; dropping the schemas afterwards 0.78 s
ROUND truncate t1: 50 cases in 1.77 s (35 ms a case); passed 50, failed 0; dropping the schemas afterwards 0.02 s
ROUND fresh f2: 50 cases in 2.59 s (52 ms a case); passed 50, failed 0; dropping the schemas afterwards 0.81 s
ROUND truncate t2: 50 cases in 1.75 s (35 ms a case); passed 50, failed 0; dropping the schemas afterwards 0.01 s
```

**Verdict: holds.** Truncating is faster: 35 ms a case against 52 ms, plus 0.8 s to drop 50 schemas afterwards. The repeats agree to 0.02 s. Truncating becomes the harness's method. A case that made two adapters would have its first one wiped by the second's truncation; none of these 50 failed, and the other 162 cases were not timed.

## 5. Values

**Done**, on Postgres 18.7 through the scratch adapter.

**Printed:**

```
int8 read back: {"_creationTime":1700000000123,"typeofCreation":"number","expiresAtTypeViaQuery":"number"}
2^53-1 stored in an indexed column: (an id)
2^53+2 written through the adapter: refused RangeError: rateLimits.expiresAt: a stored number must be at most 2^53
_creationTime 9007199254740993 written outside, read by get: refused PostgresFailure 22003
the next operation after that refusal: 1
expiresAt 9007199254740993 written outside, read as a cursor's position: refused PostgresFailure 22003
CONTROL the same row read by query without a cursor (doc only): [1700000060000]
JSON stored text equals JSON.stringify of the fields: true
JSON stored text equals SQLite's stored text: true (241 characters)
JSON read back equals the fields written (as JSON text): true
CONTROL the same text through jsonb comes back equal: false
boolean true into a BIGINT column, converted: {"bannedAt":1}
CONTROL boolean true into a BIGINT column, unconverted: refused PostgresFailure 22P02
open on the LATIN1 database: refused Error: refused: the database encoding is LATIN1, not UTF8
CONTROL open on the UTF8 database: {"encoding":"UTF8"}
```

The JSON held reordered keys, `é😀`, newlines, tabs, quotes, backslashes, U+2028 and U+2029, `1e21`, `5e-324`, `-0`, a control character, the empty string, `null`, and nested arrays and objects.

**Verdict: holds.** The refusal above 2^53 was a refused call, not a crash, and the next operation ran. Rows are read from `doc`, `_id` and `_creationTime`. An indexed BIGINT column is read only as a cursor's position, so a damaged value there shows only when a page starts after that row.

## 6. Throughput

**Done.** One process, 64 operations in flight, 4,000 operations each, at pools 4, 10 and 20:

- sign-in: `completeSignIn` of a new account each time;
- refresh: `exchangeRefresh`, each of the 64 workers rotating its own session.

The rate limits were set high so none refused. The SQLite adapter ran the same load on the same VM as the reference. Postgres ran with its defaults (`synchronous_commit on`). Each Postgres size was run twice. Then a probe found where the conflicts come from.

**Printed** (Postgres 18.7), sign-in and refresh a second, first run then repeat:

| Pool | Sign-in | `40001` retries | Most attempts | Refresh | `40001` retries | Most attempts |
|---|---|---|---|---|---|---|
| 4 | 491, 476 | 2,346, 2,292 | 11, 12 | 1,131, 1,015 | 53, 65 | 4, 4 |
| 10 | 306, 294 | 9,771, 9,812 | 28, 25 | 1,545, 1,377 | 94, 82 | 6, 6 |
| 20 | 156, 144 | 19,168, 18,775 | 44, 48 | 1,785, 1,615 | 132, 138 | 7, 8 |
| SQLite | 219 | – | – | 303 | – | – |

Sign-in latency at pool 20: p50 317 ms, p99 2,104 ms. None answered `unavailable`, because the attempt limit was 1,000.

**The probe, one theory at a time:**

- **Sequential scans on near-empty tables: ruled out.** The same run with `SET LOCAL enable_seqscan = off` in every transaction gave 9,864 retries at pool 10, unchanged. During it, `pg_locks` showed no relation-level `SIReadLock`.
- **A shared row: ruled out.** 200 sign-ins one at a time wrote `INSERT accounts, authEvents, rateLimits, sessions, users` 200 times each and `UPDATE sessions` 200 times (each its own new session). The guards wrote `INSERT cleanupJobs` and `INSERT jobs` 3 times each, once. After that every sign-in only read the three guard rows (`cleanupJobs` by key, 600 reads) and their jobs (597 reads).
- **Index-page predicate locks: confirmed.** During the runs, `pg_locks` held page-level `SIReadLock`s on `accounts_by_provider_providerUserId`, `rateLimits_by_key`, `sessions_by_sessionId`, `users__id_key` and others, up to 28 at once. The test's provider ids were sequential (`tp-<n>-…`), so new accounts sort next to each other. The same load with random provider ids at pool 10 gave 3,421 retries and 477 a second, against 9,996 and 289. Random ids on tables prepopulated with 50,000 sign-ins (`ANALYZE`d) gave:

```
pool 4:  623 a second; retries 40001 22;  max attempts 3
pool 10: 659 a second; retries 40001 52;  max attempts 3
pool 20: 769 a second; retries 40001 117; max attempts 3
```

The `40001` errors surfaced at whatever statement came next: the guard read, `users` by id, the session insert or update, or `COMMIT`. Their reason was always `Canceled on identification as a pivot`.

**Verdict: holds, with a difference the design did not expect, and it changes a ruling.** Postgres outruns the SQLite queue on this VM: refresh 1,015 to 1,785 a second against 303; sign-in 144 to 769 against 219. But sign-in speed depends on how full the tables are and how close new keys sort, more than on the pool:

- on a new database, or during a burst of new accounts with adjacent provider ids, a larger pool makes sign-in slower: 491 at pool 4, 156 at pool 20. One sign-in needed up to 48 attempts;
- on a populated table with spread keys, a larger pool is faster: 623 at pool 4, 769 at pool 20, with at most 3 attempts.

No one pool size is best for both: pool 4 gave the most sign-ins in the first case and pool 20 in the second, and refresh is fastest at 20 in both. The figures do not settle the default (open question 3) on their own. The retry limit from check 1's rule (18) is too low for the first case: sign-ins needed 22 to 48 attempts here, so a burst of new accounts would answer `unavailable`. The limit has to be set from this load, or the conflicts reduced, before the ruling holds. Which to choose is the author's call.

## 8. Versions

**Done.** Checks 1 to 5 as above, on Postgres 17.12 and 16.16, with the same scripts (`run-version.sh`). Postgres 18.7's figures are those above.

**Printed**, side by side with 18:

| Check | 16.16 | 17.12 | 18.7 |
|---|---|---|---|
| 1: runs passed, most attempts at pools 4 / 10 / 20 | 60/60; 8 / 9 / 10 | 60/60; 8 / 9 / 9 | 60/60; 8 / 9 / 9 |
| 1: `40001` at pools 4 / 10 / 20 | 941 / 1,748 / 2,101 | 950 / 1,733 / 2,032 | 937 / 1,725 / 2,135 |
| 2: racing cases, runs passed | 1,200/1,200 | 1,200/1,200 | 1,200/1,200 |
| 2: most attempts in any case; `23505` races | 4; 0 | 4; 0 | 4; 0 |
| 2: directed blind-insert race | 100/100 refused as SQLite words it | 100/100 | 100/100 |
| 2: query after `23505` without a savepoint | `25P02` | `25P02` | `25P02` |
| 3: parity mismatches (control without `COLLATE "C"`) | 0 of 8,110 (2,665) | 0 of 8,110 (2,665) | 0 of 8,110 (2,665) |
| 3: EXPLAIN fails at 20,000 / 200,000 rows; shapes the index cannot serve | 26 / 5; none | 26 / 5; none | 26 / 5; none |
| 4: ms a case, fresh schema / truncate (two rounds) | 937, 965 / 900, 956 | 48, 46 / 34, 34 | 52, 52 / 35, 35 |
| 5: every line as on 18 | yes | yes | – |
| 10 (also run): as expected, first starts / migrates; controls | 20/20, 20/20; 0/20, 0/20 | 20/20, 20/20; 0/20, 0/20 | 20/20, 20/20; 0/20, 0/20 |
| 10: `hashtextextended('evo-auth:evo_auth', 0)` | 9093583129144524965 | the same | the same |

On 16 every case and run took about a second, against tens of milliseconds on 17 and 18. A probe (`checks/timing-probe.mjs`, five times each) placed the time:

```
PostgreSQL 16.16: create schema 804 ms; TRUNCATE every table: 846, 822, 840, 782, 855 ms; insert transaction: 2, 2, 2, 2, 2 ms; query by index: 1, 0, 0, 1, 0 ms
PostgreSQL 17.12: create schema 43 ms;  TRUNCATE every table: 23, 22, 23, 25, 26 ms;     insert transaction: 3, 2, 2, 2, 2 ms; query by index: 1, 0, 0, 0, 0 ms
```

Both clusters had the same settings (`fsync on`, `synchronous_commit on`, `wal_sync_method fdatasync`, `shared_buffers 16384`).

**Verdict: holds, with a difference the design did not expect.** Every outcome on 16 and 17 is the same as on 18. On 16, creating the schema and truncating its 18 tables each take about 0.8 s, about 35 times as long as on 17, while operations cost the same. So on 16 truncating is no faster than a fresh schema, and the test harness spends about a second a case. Why DDL is slower on 16 in this VM was not established.

## 11. Nested call

**Done.** A hook that calls the same storage from inside the operation, with the refusal on and, as the control, with it off:

- `onUserCreated` calling `getUser` on the new user;
- `onSignIn` calling `setPublicMetadata` on the returning user.

**Printed** (Postgres 18.7):

```
REFUSAL ON  onUserCreated->getUser: sign-in refused: a storage operation was started from inside another operation of the same storage, which it would wait for forever in 9 ms; hook not called; users rows 0
CONTROL OFF onUserCreated->getUser: sign-in answered signed_in in 22 ms; inner getUser answered null; users rows 1
REFUSAL ON  onSignIn->setPublicMetadata: sign-in refused: (the same message) in 3 ms; hook not called; users rows 1
CONTROL OFF onSignIn->setPublicMetadata: sign-in answered signed_in in 9 ms; inner setPublicMetadata answered; users rows 1
```

"hook not called" means the hook's call did not return; the hook ran and its call was refused.

**Verdict: holds.** The call was refused at once, and the operation's writes were rolled back (no user row for the first). The control shows F7's first harm: the inner call cannot see the outer operation's rows, so `getUser` answers `null` for the user being created. F7's second harm, a hang, did not happen with these two hooks; why the `onSignIn` write did not wait was not looked into. A hook writing a row the operation has already written was not tried.

## What the design did not expect

1. **Sign-ins of different accounts conflict through index-page predicate locks** (check 6). On a new database, or with new accounts whose provider ids sort together, one sign-in needed up to 48 attempts at pool 20, and sign-in throughput fell as the pool grew. Check 1's limit rule gives 18, so under that load sign-ins would answer `unavailable`. Section 2 point 1 ("a limit of attempts, set by spike check 1") needs this load in its sizing. The pool default (open question 3) also depends on it.
2. **No race in the contract surfaces as `23505`** (check 2). Postgres turns them all into `40001`, because every flow reads before it writes. F3's savepoint path is reached only by a write that does not read first, and works there.
3. **The planner sometimes sorts rather than walking the index** (check 3): for small result sets and for whole-table reads with no limit. Every shape can use its index, so check 3's pass condition should read "the index can serve the order", not "the chosen plan has no sort".
4. **A black-holed backend keeps its locks for up to 60 s** (check 9, `idle_in_transaction_session_timeout`). A write to the same row waits past its own query timeout.
5. **A dead idle connection costs the next request the whole query timeout** (check 9). F4 does not say whether that request is retried on a fresh connection; the scratch adapter does not retry it. pg's `keepAlive` uses the kernel's default delay unless `keepAliveInitialDelayMillis` is set.
6. **Commit listeners must run outside the nested-call mark** (check 7). If they don't, F7's refusal refuses the in-process job wake. The SQLite adapter already runs them under `inside.exit`.
7. **The `int8` parser applies to every `BIGINT` the pool reads**, including values the adapter does not own. `hashtextextended` (F5's lock key) is above 2^53, so it must be passed to the lock and never read back (check 10).
8. **`pg` 8.23.1 prints a deprecation warning when it reads `.pgpass`:** "pgpass support is deprecated and will be removed in pg@9.0". The spike's connection strings relied on it. A guide that tells operators to keep the password in `.pgpass` would stop working with pg 9.
9. **On Postgres 16, creating the schema and truncating its tables take about 0.8 s each** (check 8), about 35 times as long as on 17. Operations are no slower. The `test:postgres` harness on 16 will spend about a second a case, so the 212-case contract will take minutes there.
10. **Contract scaffolding for a concurrent adapter** (F2, confirmed): the harness had to keep a copy of the jobs table, because `jobs.list()` is synchronous. The serial-order case was left out of every run, because a pool runs operations at once.

## What was not checked

- **The serial-order contract case and the full contract.** The serial-order case was left out by design (F2). Check 4 ran 50 of the 212 cases. The full contract on 16, 17 and 18 is slice 3's done-when, not this spike's.
- **Checks 6, 7, 9 and 11 on 16 and 17.** Section 8's check 8 names checks 1 to 5 only; check 10 was also run on both, because question 8 asks whether its lock key exists on 16.
- **Why DDL and `TRUNCATE` are slower on 16** (check 8).
- **A hang from a nested call** (check 11): no hook that writes a row the outer operation already wrote was tried.
- **A retry on a fresh connection after a dead idle connection** (check 9, point 5 above): not built, so not measured.
- **A mitigation for the sign-in conflicts** (check 6). The cause was measured; nothing that reduces it was built or tried.
- **Postgres below 16 and above 18**: the refusal below 16 and the warning above 18 were not run, because no 15 or 19 was installed.
- **TLS and F9's settings checks**: everything ran over loopback without TLS.
- **The server's own tables beyond the lease and jobs**: webhook deliveries were created but not exercised.
- **The SQLite figures in check 6** are this VM's, one run, for comparison only. Review 13's 466 a second was a different operation (`hitRateLimit`) one at a time on another machine.
