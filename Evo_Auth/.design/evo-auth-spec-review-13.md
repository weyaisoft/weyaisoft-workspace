<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 13

The spec author's rulings of 2026-11-13 on phase 2 of `evo-auth-spec.md` (section 13): "the standalone `server` package (Node HTTP and SQLite, same core). It adds signed webhooks for apps whose database is elsewhere: HMAC-SHA256, id and timestamp headers, at-least-once delivery, dedupe by id. More providers come only as the owner picks them." The lead opened it as TASK-0009 after the shared sign-in server closed, and asked fifteen questions; this file records the author's reply as given, with the questions summarised in the headings. The author read core's `storage/transaction.ts`, the in-memory adapter, the six places flows call `tx.schedule`, and Node's SQLite documentation.

The shape: `@evo-auth/server` is a second storage adapter on SQLite, plus a thin Node HTTP host, a persisted job runner and a webhook outbox. Core stays the only path for every flow.

## 1. Package and shape

- **Name:** `@evo-auth/server`.
- **Exports:**
  - `createSqliteStorage({ path, clock? })`: the adapter.
  - `createServer({ config, secrets, storage, listen, trustedProxies?, webhooks?, hooks?, logger? })`, returning `{ handler, listen(), close() }`. `handler` is the Fetch function, for apps that mount it in their own Node server. `listen()` runs it on `node:http`.
  - The `evo-auth-server` command (section 11).
- **Must not contain:** any flow, token, cookie, matcher or route logic. Only the adapter, migrations, the job runner, the outbox and its delivery, the HTTP glue (Node request to Fetch `Request` and back, with core's body cap) and the command line.
- Reason: the Convex package already proves an adapter plus glue is enough, and it keeps one code path.
- Author's confidence: 90%.

## 2. SQLite driver

- **`node:sqlite`, Node 26 only** (`engines: ">=26.3 <27"`), tested on the 26.3.0 installed here.
- The author's reading of Node's documentation: `node:sqlite` is a Release Candidate since 25.7.0, and Node 26 is the active LTS line.
- Two facts the author says the code must respect on 26.3:
  - The class was renamed `DatabaseSync` to `Database` in 26.11, so import it with `Database ?? DatabaseSync`.
  - `undefined` binds as NULL only from 26.10 and booleans bind only from 26.8, so the adapter binds `null` and `0`/`1` explicitly.
- Keep every `node:sqlite` call in one module, so a change before Stable touches one file.
- Reason: no native dependency to build on the owner's Ubuntu machine.
- Author's confidence: 85%.
- Lead's note: the release numbers above are the author's and were not checked by the lead. The first build task checks what the installed 26.3.0 does and records it (section 15).

## 3. The storage adapter

- **Transactions:** one connection, WAL, `busy_timeout` 5000 ms. Every operation runs as `BEGIN IMMEDIATE … COMMIT` through an in-process queue, one at a time, because core's flows `await` between reads and the driver is synchronous. A throw, a hook's included, rolls back.
- **Ids:** 16 random bytes as 22 base64url characters, inside the 64-character contract. `_creationTime` is milliseconds.
- **Tables:** generated from core's `TABLE_NAMES`, `INDEXES` and `UNIQUE_INDEXES`, so there is no hand-kept list. Each table is `STRICT` with `_id TEXT PRIMARY KEY`, `_creationTime INTEGER`, `doc TEXT` (the row as JSON), plus one column per indexed field written beside the JSON. SQL indexes are created over those columns with `_creationTime, _id` as the tie-breakers for `after` paging.
- Missing fields are `NULL`, which sorts first ascending, as the contract requires. Check the descending case against the contract explicitly.
- **Contract:** it must pass `runStorageContract` unchanged. A contract change for this adapter needs a ruling.
- Author's confidence: 85%.

## 4. Schema versions and migrations

- The version lives in `PRAGMA user_version`. Migrations are an ordered list in the package.
- At start, an older file is migrated automatically: first `VACUUM INTO <file>.pre-v<N>.bak`, then all steps in one transaction. A newer file is refused, naming both versions.
- Because rows are JSON, the compatible kinds (optional field, widened union, new table) need no step, and a new index needs a column plus a backfill from the JSON.
- Author's confidence: 85%.

## 5. Scheduled work

- A `jobs` table holds id, runAt and job. `tx.schedule` inserts into it inside the calling transaction, and `jobPending` reads it.
- One runner per database runs each due job in its own transaction and deletes the row in that same transaction, so a job runs exactly once and survives a restart.
- A failing job is retried with backoff and logged by name.
- **Single runner:** a lease row (`runner_lease`: holder and expiry, renewed every 10 s, 30 s lifetime). A second server whose lease attempt fails refuses to start. Command-line commands write through SQLite normally and never run jobs.
- Author's confidence: 85%.

## 6. Signing after commit

- Nothing new. Core's pipeline already calls storage and then signs. The adapter's operation must resolve only after `COMMIT` returns, and a test asserts the row is visible from a second connection before the token exists.
- Author's confidence: 92%.

## 7. Signed webhooks

- **Format:** Standard Webhooks (https://www.standardwebhooks.com/), what Clerk's provider Svix uses, so receivers can use existing libraries.
- **Events:** `user.created`, `user.updated` (this includes ban, unban and metadata) and `user.deleted`. These are the three hooks an app with its own database needs. No session events.
- **Payload:** `{ "type", "timestamp" (ms), "data": { "user": <AuthApiUser> } }`, and for `user.deleted`, `data: { "id" }`. Receivers keep the row with the highest `user.updatedAt`.
- **Headers:** `webhook-id` (the outbox row id, the same across retries), `webhook-timestamp` (seconds), and `webhook-signature: v1,<base64 HMAC-SHA256 of "{id}.{timestamp}.{body}">`.
- **Secrets:** one per endpoint, `whsec_` plus 32 random bytes in base64, from `EVO_AUTH_WEBHOOK_{ID}_SECRET`. During a rotation, `…_SECRET_PREVIOUS` adds a second signature in the same header.
- **Endpoints:** `webhooks: [{ id, url }]` on `createServer`, not in core's config. The URL must be https, or http on loopback. Every endpoint gets every event.
- **Outbox:** webhooks are a built-in hook. Inside the operation's transaction, it writes one `webhook_deliveries` row per endpoint, so a change and its delivery commit together or not at all.
- **Delivery:** POST with a 10 s timeout, no redirects followed, any 2xx counts as delivered. Retries after 5 s, 30 s, 2 min, 10 min, 30 min, 1 h, 3 h, 6 h, then every 6 h. After 72 h from the first attempt, the row is marked failed, kept, and listed by the command line. There is no ordering promise.
- **Receiver side:** `verifyWebhook({ secrets, headers, body, now? })` on core's root, using Web Crypto, so it works in any backend. It refuses a timestamp more than 5 minutes off, compares in constant time, and accepts any listed secret. It throws `WebhookError`, also a root export. This widens the root list fixed earlier, and the author rules it in.
- **In-process hooks:** kept. `createServer({ hooks })` runs them in the transaction, with the same contract as on Convex.
- Author's confidence: 85%.

## 8. Client address, listening, TLS

- **Listen:** `127.0.0.1` by default. The port is required. A non-loopback host is refused unless `listen.public: true` is set. There is no built-in TLS: Caddy or nginx in front handles it.
- **Address:**
  - Through `createAuthProxy`, the proxy-secret header is used, as today.
  - Otherwise it is the socket address, or the rightmost `X-Forwarded-For` entry only when the socket peer is in `trustedProxies`, which defaults to empty.
  - At least one of the proxy secret or `trustedProxies` is required outside development mode, which is the Convex rule carried over.
- Author's confidence: 85%.

## 9. Hub on the server

- **In scope.** The hub is core plus `authCodes`, so it comes free once the adapter passes the contract, and it is how the owner's shared server can run on his Ubuntu machine.
- Here the server is its own public origin behind the reverse proxy, with `trustedProxies` set.
- Author's confidence: 88%.

## 10. What does not carry over unchanged

- Everything in core carries over unchanged: admin, linking, buckets, reverification, the deletion chain (as jobs).
- The one gap: Convex used `npx convex run` for bans. Here the command line's `users` commands do it, opening the database and calling `createAuthApi`.
- Author's confidence: 90%.

## 11. The command line

- `evo-auth-server start | migrate | backup <dest> | check | users ban|unban|delete <id> | webhooks failed | webhooks redeliver <id>`.
  - `backup` uses `VACUUM INTO` and is safe while the server runs.
  - `check` covers the file version, the lease, the webhook URLs and the secrets present.
- Core's `evo-auth` keeps `init` (gaining `--server`, which writes the server options), `keys` and `check`. `--convex` has no meaning here.
- Author's confidence: 88%.

## 12. React and the example

- `@evo-auth/react` is unchanged. The app mounts `createAuthProxy` towards the server.
- **A second example:** TanStack Start with its own `node:sqlite` users table fed by webhooks, plus a page listing it.
- The three-browser suite runs a subset against it in all three engines: sign-in, handshake, refresh, sign-out, reuse revocation, account deletion (seeing the `user.deleted` webhook), a hub sign-in, and a restart mid-session.
- Author's confidence: 85%.

## 13. Running it for real

- One process per database file. The file lives at `/var/lib/evo-auth/auth.db`, the directory with mode 0700 and the file 0600, owned by user `evo-auth`.
- Back up by running `evo-auth-server backup` from a systemd timer.
- The docs ship a systemd unit with `User=evo-auth`, `ProtectSystem=strict`, `ReadWritePaths=/var/lib/evo-auth`, `NoNewPrivileges=yes` and `Restart=on-failure`.
- No container image. Logs are core's line format on stdout, which journald keeps.
- SIGTERM stops accepting requests, finishes the current operation, releases the lease and exits.
- Author's confidence: 88%.

## 14. Out of scope for phase 2

New providers or presets, passkeys, email codes or magic links, passwords, MFA, organisations, a hosted dashboard, Postgres or other databases, more than one process, high availability or replication, a container image, built-in TLS, session webhooks, per-endpoint event filters, a webhook page in the admin panel, and running as a Windows service.

## 15. Order, review, acceptance, risks

1. **T1, the adapter, schema generation and queue,** passing `runStorageContract`. Stricter review, because of data integrity. T1 records a measured operations-per-second figure.
2. **T2, jobs, the runner and the lease,** with restart survival.
3. **T3, migrations and `backup`.**
4. **T4, `createServer`:** HTTP glue, listen rules and the client address. Stricter review.
5. **T5, webhooks:** outbox, delivery, signing and `verifyWebhook` in core. Stricter review.
6. **T6, the `evo-auth-server` command line.**
7. **T7, the second example and the three-browser subset,** hub on the server included.
8. **T8, docs:** the server guide, the systemd unit and the security model update.

**Acceptance, in the owner's terms:** on the Ubuntu machine, start the server with its service file and open the second example app. Sign in, and see your name appear in the app's own user list, which arrived by webhook. Restart the server and still be signed in. Ban yourself with `evo-auth-server users ban`, refresh the page and be signed out. Stop the app's receiver, change your name, start the receiver again, and see the change arrive.

**Largest risks:** `node:sqlite` changing before Stable; async flows running over a synchronous driver through the queue, where throughput is unmeasured; and delivery correctness across crashes.

Author's rating: complexity high, confidence 78%; below 80 mainly because of the driver's release-candidate status and the queue's unmeasured throughput.

## 16. The two points the author left to the owner, and the lead's defaults

The author named two questions for the owner. Both have a default that follows from a rule the owner has already given ("Anything that is a server, and every VM, runs on the Ubuntu PC, not the Windows PC"), so the lead takes them and tells him, within DEC-0001:

- **Where it runs.** The automated tests stay where the suite runs today: short-lived test processes on loopback, started and stopped by the suite, as the hub's test stack is. A server that stays up, and the owner's own check of section 15, run on the Ubuntu machine with Node 26 there. Whether Node 26 is installed on it is checked when the docs task reaches the service file.
- **The shared sign-in server.** When a real shared sign-in server is deployed, it is this server on the Ubuntu machine, not a Convex deployment. No shared server is deployed today, so nothing moves.

## 17. Additions after the driver spike (2026-11-13)

A spike ran `node:sqlite` on the installed Node 26.3.0 (bundled SQLite 3.53.1). It confirmed the design works and raised four points; the author ruled on each. Where a ruling here differs from sections 2 to 5, this section wins.

**What the spike measured, in short.** The only class exported is `DatabaseSync`; importing prints no warning. `undefined` and booleans throw when bound. A JS number binds as REAL: a `STRICT INTEGER` column converts it back, and a `STRICT TEXT` column given the number 5 stores `'5.0'`. An integer above 2^53 throws on read. NULL sorts first ascending and last descending. `order by …, _creationTime, _id` with random ids does not keep insertion order. A row-value comparison returns an empty page when the cursor row's indexed field is NULL. A unique refusal is errcode 2067; a writer that waits past `busy_timeout` gets errcode 5. `VACUUM INTO` needs a target that does not exist, runs only outside a transaction, and its copy is in delete journal mode with the same `user_version`. Through a one-at-a-time queue on an NVMe disk, a small read-and-write operation ran at about 450 a second with `synchronous=FULL` and between 7,900 and 32,000 a second with `NORMAL`. Killing the process mid-commit lost no committed row and corrupted nothing under either; power loss was not tested.

**A. Tie-break: `seq`.** Section 3's `_creationTime, _id` tie-breaker was the author's mistake: random ids cannot keep insertion order, which the storage contract requires.
- Each table gets `seq INTEGER PRIMARY KEY AUTOINCREMENT` and `_id TEXT UNIQUE`. Indexes are `(field…, _creationTime, seq)`.
- `IndexRange.after` stays an `_id`, as the contract defines it. The adapter looks up that row's `seq` and index values to continue. `seq` never leaves the adapter.
- `AUTOINCREMENT`, not a plain integer key, so a deleted highest row's number is never reused and order stays monotonic.
- Not sortable ids: they would put creation time into every id, and still need a counter within the same millisecond.
- Author's confidence: 92%.

**B. `synchronous=FULL`, fixed, not a setting.**
- A lost last commit is not harmless here. It can bring a revoked session back to life, undo a ban, or drop a revoke-all made after a compromise.
- About 450 operations a second is ample, because sign-ins and refreshes are the only writes.
- A setting would only invite turning safety off. Reconsider only with a measured need.
- Author's confidence: 90%.

**C. Paging over a missing field.** The adapter builds the NULL-aware conditions itself, with `IS ?` for equality on a missing field. A case is added to the shared storage contract that pages, in both directions, over rows whose indexed field is missing, so the Convex adapter is held to it too. This is an addition to the contract, and the author rules it in. The author's advice: write that case and run it against the Convex adapter before T1 is built; if Convex fails it, that is a defect in the merged adapter to fix, not something the new one works around. Author's confidence: 93%.

**D. The driver facts change no ruling; refinements:**
- **Engines** stays `>=26.3 <27`. Import with `sqlite.Database ?? sqlite.DatabaseSync`.
- **Index columns** are typed from each field's declared type: `INTEGER` for times and counts, `TEXT` for strings, `INTEGER` 0/1 for booleans. A bad value then fails `STRICT` at the write. `setReadBigInts` is not enabled: no field goes above 2^53, so a read that throws means corruption and should fail.
- **errcode 2067** maps to core's unique refusal.
- **Migration:** run `VACUUM INTO <file>.pre-v<N>-<timestamp>.bak` first, outside any transaction. Then `BEGIN EXCLUSIVE`, recheck `user_version` inside it, and apply the steps. That closes the window where a command-line write lands between the backup and the migration.
- **`backup`** refuses a target that already exists. The docs say a backup is restored only while the server is stopped. The server sets WAL again when it opens the restored file, so the copy being in delete journal mode does not matter.
- Author's confidence: 90%.

**Busy past `busy_timeout` (errcode 5):** core's existing `unavailable` 503, with `Retry-After: 1`, logged by event name. Author's confidence: 92%.

Lead's note: the contract case of point C is its own small task ahead of T1 (it changes the shared contract suite and both existing adapters' runs), so the build order is that task, then T1 to T8.

## 18. Rulings after the records pass read the source (2026-11-13)

Records pass 20 found four places where sections 7 and 17 and the merged code disagree. The author ruled on each. Where a ruling here differs from sections 7 or 17, this section wins.

1. **Which changes send `user.updated`: one rule.** An internal webhook slot in core fires on every operation that writes a user's row or accounts, except creation and deletion, which have their own events. So ban, unban, link and unlink each send `user.updated`. The app's own `onUserUpdated` keeps its narrower rule (ARC-0013: ban and unban do not fire it; link and unlink fire no hook), so nothing changes on Convex and the existing test of that rule still holds. Reason: a receiver keeping a copy needs every change, and one rule avoids a growing list of exceptions. Author's confidence: 90%.
2. **A busy database answers plain `unavailable`, with no core change.** Section 17's "`Retry-After: 1`" was the author's mistake: core allows `Retry-After` only on `rate_limited`. A writer that waits past `busy_timeout` (errcode 5) is answered like any other storage throw, logged as `handler.failed`. It only happens when a command-line write overlaps a request, which is rare and not worth a special case. Author's confidence: 93%.
3. **The export check** allows exactly `verifyWebhook` and `WebhookError`, and still refuses any other name matching `/webhook/i`. Author's confidence: 96%.
4. **Link and unlink** are covered by point 1's rule: they write the accounts, so they send `user.updated`, and a receiver's copy of the email does not go stale. Author's confidence: 90%.

**The records pass's choices** are all accepted: a webhook endpoint id follows the provider id pattern and is upper-cased in its variable names; an http webhook URL is allowed for `localhost`, `127.0.0.1` and `[::1]` only; webhook secrets are read from the environment by the server package; `trustedProxies` holds exact IP addresses; `handler(request, { remoteAddress }?)` lets an app that mounts the handler pass the peer address; command-line commands open the database with the same server options; `createSqliteStorage` takes no storage settings or hooks, and `createServer` supplies them per operation. Three refinements:

- `trustedProxies` entries and the peer address are compared as normalised IP literals, so `::ffff:127.0.0.1` and `127.0.0.1` cannot disagree.
- `verifyWebhook` checks the signature over the raw body bytes before parsing, and returns the parsed event only after that passes.
- Command-line writes create the delivery rows but never deliver them. The running server's runner sends them, so the lease rule stays the only way delivery happens.

The author's advice for the webhook task: one test where ban, unban, link and unlink each produce exactly one `user.updated` delivery while the app's `onUserUpdated` stays silent for ban and unban.

## 19. Starting the background work without listening (2026-11-13)

The developer of `createServer` found that only `listen()` started the job runner, so an app that mounts `handler` in its own Node server would never run clean-up jobs or deliver webhooks. The author's ruling:

- **The result gains `start()`.** It takes the lease and starts the runner and webhook delivery without binding a port. `listen()` calls it, and `close()` stops it. A handler-only app calls `start()` once at boot, and the guide says nothing runs in the background until it does. Reason: it is explicit, a held lease fails at boot instead of on some later request, and a lazy start inside `handler` would hide a lease failure inside an ordinary request. Author's confidence: 93%.
- **On a lost lease, keep serving, but do not stay silent.** The author's ruling: at each renewal interval the server tries to take the lease again and resumes the runner and delivery when it gets it back, logging `runner.lease_lost` once and `runner.lease_regained` when it returns; `evo-auth-server check` reports when no runner holds a live lease. Reason: stopping would turn a background stall into a sign-in outage, while serving silently with no runner would quietly stop clean-up and webhooks for good. Author's confidence: 88%.

Lead's note, under the owner's rule that a case is handled only if a normal user doing a normal thing will plausibly meet it: `start()` is built now. Retaking a lost lease is logged and not built in this phase. A server's own lease cannot be lost while it is the only server on its file (its renewal rewrites its own row even after the expiry has passed); it is lost only when a second server has taken it, which the guide forbids. As built, the server keeps serving and logs `runner.lease_lost`. The `check` command's report of a missing live lease is the command-line task's, as one line.

## 20. After phase 2: what is next, and section 19's second ruling withdrawn (2026-11-13)

Asked by the lead when phase 2 closed (master 5e40996). The author's answers:

- **Phase 3 waits for a project that needs it.** No project needs organisations, roles, permissions or invitations now. The author's evidence: no other repository on the owner's machine uses Evo Auth in its tracked files, and Evo_Bench needs signed-in commenters and moderation by the owner, which `admins.userIds` and the admin page already cover; nothing in its records mentions organisations, teams or invitations. Author's confidence: 90%; the doubt is plans the owner has not written down.
- **Nothing in the spec or in reviews 1 to 13 is unbuilt and due.** Every delivery task is implemented. What is left is checking, not building: the owner's four by-hand checks (TST-0094, a second provider; TST-0095, the admin page; TST-0106, the shared sign-in server; TST-0120, phase 2 on the Ubuntu machine) and the Convex cloud checks, which wait for the owner's Convex account. The cases logged from reviews stay logged. Author's confidence: 80%; checked against the records, not line by line against the code.
- **Section 19's second ruling, retaking a lost lease, is withdrawn.** It is not deferred: it is not needed. A single server does not lose its lease by pausing, because renewing and holding the lease match on the holder only, with no expiry test (`packages/server/src/jobs/runner.ts`), and only a server's `start()` takes the lease; the commands never do. After a pause or a sleep of any length, the first renewal on waking rewrites a row that still names this runner. The lease is lost only if a second server starts on the same file during a pause longer than 30 seconds, which the guide forbids and systemd does not do for one unit. The guide's answer to `runner.lease_lost`, restarting the server, is the right one. Author's confidence: 90%.

The author's recommendation: the next piece is the owner's by-hand checks, starting with TST-0120, because phase 2 is the newest code and none of the four has been run.
