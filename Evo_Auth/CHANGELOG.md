<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0062 REQ-0054 ARC-0038 REQ-0082 REQ-0084 REQ-0087 REQ-0089 ARC-0015 REQ-0005 IMP-0048 TST-0032 TST-0056 -->
# Changelog

All notable changes to this project are listed here, in the form of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project follows [semantic versioning](https://semver.org) from 0.1.0. Before 1.0.0 a minor version may contain breaking changes, and each one is listed under its version with the steps to upgrade.

## [Unreleased]

### Added

The first release has four packages, all at 0.1.0 and all under the MIT licence.

- `@evo-auth/core`: the sign-in protocol (GitHub sign-in, sessions with rotating refresh tokens, short-lived signed access tokens), the cryptography, the configuration and its validation, and the `evo-auth` command line (`init`, `keys generate`, `keys rotate`, `keys activate`, `check`). It has no runtime dependency and uses only Web-standard globals.
- `@evo-auth/convex`: a Convex component named `evoauth` that stores users, accounts, sessions, rate-limit counters and auth events, with `registerRoutes`, `createAuthApi`, `authConfigProvider` and `getEvoIdentity` for the app that installs it.
- `@evo-auth/react`: `AuthProvider`, the `useAuth`, `useUser` and `useSessions` hooks, the signed-in and signed-out controls, and the `SignIn`, `UserButton` and `UserProfile` components, with a stylesheet.
- `@evo-auth/server`: Evo Auth without Convex, on one Node process (`>=26.3 <27`) and one SQLite file. It is a storage adapter that passes core's contract suite, schema versions with `migrate` and a copy beside the file before a migration, stored jobs with a lease so that one server runs per file, `createServer` (its `handler`, `start()`, `listen()` and `close()`), and the `evo-auth-server` command (`start`, `migrate`, `backup`, `check`, `users ban|unban|delete`, `webhooks failed|redeliver`). `evo-auth init --server` writes its options file. The guide is [docs/server.md](docs/server.md).
- Signed webhooks for an app whose database is elsewhere: `user.created`, `user.updated` and `user.deleted` in the Standard Webhooks format, delivered at least once with retries and written in the same transaction as the change. `verifyWebhook` and `WebhookError` in `@evo-auth/core` check a delivery in any backend.
- A second example app, `examples/tanstack-server`: TanStack Start on the server, with its own users table fed by webhooks.
- Replacing `EVO_AUTH_SECOND_FACTOR_KEY` without anyone setting two-step sign-in up again: `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS` holds the old key while authenticator and backup codes open under either key, each step a person passes moves them to the new key, and a reseal moves everyone else: `evo-auth-server second-factor reseal` on the standalone server, and the app's own action from `createSecondFactorReseal` on Convex (`resealSecondFactors` in core). `evo-auth check` and `evo-auth-server check` warn while the previous key is set. Backup codes are now stored as seals of each code's SHA-256 under the second-factor key, so they move with it. See [Rotating secrets](docs/rotating-secrets.md#replacing-evo_auth_second_factor_key).

### Changed

- `UserProfile`'s return markers: a delete, Connect or Disconnect that needs a fresh confirmation with the provider now comes back with `evo_reverified=profile-{nonce}`, matched against the pending action stored in the tab's `sessionStorage` under `evo-auth:profile-pending`, instead of `evo_reverified=delete`, `link.{provider}` or `unlink.{provider}`. The old values open nothing and are removed from the address. The "Connected" line after a link names the account `GET /me` lists as the most recently linked, whatever `evo_connect` names.
- `createEvoAuth` in `@evo-auth/nextjs` takes `policy: { connectSrc }` (a new optional member of `EvoAuthOptions`); `pagePolicy` in `@evo-auth/core` refuses a `connectSrc` entry that is not an exact http, https, ws or wss origin. Not breaking.
- `getToken({ force: true })` in `@evo-auth/react` while signed out: it refreshes only when `uat` names a session other than the one it named when the tab became signed out, the rule a broadcast token is adopted by, such as a sign-in finished on this page without a page load (state U1 after sign-up). Otherwise it is null with no request, as before, and never after an identity discard.

### Upgrade notes

Backup codes made before the second-factor key could be replaced were stored as keyed hashes, which the new code does not read. A person with such codes can still sign in with their authenticator; a backup code of theirs answers `503 unavailable`, and `second-factor reseal` lists them on their own line, as backup codes in the old format (the Convex action, in `oldFormat`). They make new backup codes from their profile, or their factor is removed and set up again. No schema changes: the SQLite file stays at version 9 and the component's tables are unchanged.

A deployment that holds session rows written before the session sweep existed must add two fields to its session rows before it runs this version. `purgeAt` and `eventsUntil` are new on the component's `sessions` table. Until a release has been cut, nothing runs these steps for you.

1. Add `purgeAt` and `eventsUntil` to the `sessions` table as optional fields.
2. Backfill every session row, in a backfill that also starts the session sweep:
   - `eventsUntil` = the larger of `createdAt + R` and the latest `expiresAt` of the stored auth events that name the session;
   - `purgeAt` = the larger of `rule` and `eventsUntil`, where `rule` is `expiresAt + R`, or, for a revoked session, the smaller of `expiresAt + R` and `revokedAt + R`;
   - `R` is the value of the `authEvents.retentionSeconds` setting.
3. Make both fields required.

The component's schema gains optional fields only for the email fields: `email` on `users`, and `email`, `emailVerified`, `loginLower` and `emailLower` on `accounts`. No backfill is added, because no release has been cut. A row written before this version reads `emailVerified` as false and has no email until its next sign-in, which writes all four account fields, `loginLower` included, and the user's `email` when it comes through the primary account. `AuthApiUser` gains `email` (text or `null`), display data that no decision about identity or access reads; `GET /me` is unchanged.

The component's `authEvents` table gains one optional field, `actorUserId`, and the component gains four indexes for the admin routes: `users.by_bannedAt`, `authEvents.by_userId_actorUserId`, and `accounts.by_loginLower` and `accounts.by_emailLower` for the admin's search by login and by email. An account row written before the email fields has no `loginLower` or `emailLower`, so the search does not find it until its user next signs in. An optional field and new indexes need no backfill: Convex builds an index from the rows already stored, and rows written before this version have no `actorUserId`, which is what an event written by the user's own flows holds.

The component gains a new table, `authCodes`, which holds the hub's one-time authorization codes: only the SHA-256 of each code with what it is bound to (client id, redirect URI, PKCE challenge and nonce), its user and sign-in time, and an expiry 60 seconds after issue, with the indexes `by_codeHash` and `by_expiresAt`. A new table needs no backfill, and a deployment with hub mode off never writes to it. The validated config gains `hub`, with `enabled` false and `allowedClients` empty unless set.

Explicit account linking adds two event types, `account_linked` and `account_unlinked`, and two optional fields on the component's `authEvents` table, `provider` and `providerUserId`, which only those two events carry. Rows written before this version have neither field, so no backfill is needed. Code that switches over the event types should handle the two new ones. `GET /me`'s accounts gain `providerUserId`, and the routes `POST {basePath}/{provider}/link` and `POST {basePath}/account/unlink` are new; a `GET {basePath}/{provider}/start` with `intent=link` is refused with `400 invalid_request`.
