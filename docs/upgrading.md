<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071 -->
# Upgrading

This page states how EVO_AUTH versions change and what a change to the Convex component's tables may do to your data.

## Versions

EVO_AUTH follows [semantic versioning](https://semver.org), starting at 0.1.0.

Before 1.0.0 a minor version may contain breaking changes. Every breaking change is listed under its version in `CHANGELOG.md`, with the steps to upgrade. Read the entries between the version you run and the version you are moving to before you upgrade.

The access-token verifier and `@evo-auth/react` ignore fields they do not know: a claim in an access token, and a field of `publicConfig` or of one of its provider entries. So you can deploy a newer server before the apps that read its tokens and its public config, and upgrade those apps afterwards.

## Changes to the component's tables

The Convex component keeps users, accounts, sessions, rate-limit counters, cleanup jobs and auth events in its own tables. A change to those tables is one of two things:

- **Backward compatible.** New optional fields, new tables, new indexes, and a field whose union of allowed values gains members and loses none. Existing rows stay valid and need no migration.
- **Accompanied by a migration.** Anything else ships with a migration, and the upgrade notes for that version describe it.

Backward compatible does not mean reversible. Once rows hold a new optional field or a new union value, Convex refuses an older schema that does not allow them, so rolling back to an earlier version needs those rows changed first.

A field is never removed or retyped in the same release that stops writing it. The release that stops writing a field keeps the field as it was, so rows written by the earlier release stay valid.

Email sign-in and passwords add two tables to the component, `emailChallenges` (the codes and links being waited for) and `passwords` (one hash for each user who has a password). New tables are backward compatible, so Convex needs no migration for them. Setting `EVO_AUTH_PASSWORD_PEPPER` is a step of its own: see [Email and password](email-password.md#the-pepper).

Passkey sign-up adds no table. `emailChallenges` gains the purpose `sign_up_passkey` and three optional fields, `verifiedAt`, `userHandle` and `noticedAt`, and `users` gains the optional `passkeyUserHandle`. Those are backward compatible, so Convex needs no migration; once a row holds one of them, rolling back to an earlier version needs that row changed first.

Two-step sign-in adds two more, `secondFactors` (each user's authenticator secret, sealed, and the hashes of their backup codes) and `signInChallenges` (the pending sign-ins between a first factor and a second step). They are new tables too, so Convex needs no migration for them. Setting `EVO_AUTH_SECOND_FACTOR_KEY` is a step of its own, and only while `secondFactor.enabled` is on: see [Two-step sign-in](second-factor.md#the-key).

Usernames add no table. `users` gains the optional `username` and the index `by_username`, and the auth event's type gains the member `username_changed`. Those are backward compatible, so Convex needs no migration; once a row holds one of them, rolling back to an earlier version needs that row changed first. `publicConfig` gains `usernames`, which an older `@evo-auth/react` ignores, and `GET /me` gains `user.username`, which an older one ignores too.

Choosing a username at sign-up adds no table either. `emailChallenges` gains the optional `pendingUsername`, not indexed, and the component's `completeEmailSignIn` the optional argument `usernames`, absent read as false. Both are backward compatible, so Convex needs no migration, and the standalone server's schema version stays at 9: its challenge rows are stored whole, so the field needs no column. The answers of `/email/verify` and `/email/verify-link` can carry `usernameTaken`, which an older `@evo-auth/react` ignores; it then follows the redirect and the person adds a name from the profile.

Usernames for admins, apps and receivers add no table and leave the standalone server's schema version at 9. The component's `changeUsername` takes a `changer`, either the session or a user id with the acting admin, in place of its session arguments; the component and core are upgraded together, so nothing is left calling the old shape. The admin list and user answers gain `username`, which an older `AdminPanel` ignores. `AuthApiUser` and the webhook payload gain `username`: a receiver on an older `@evo-auth/core` keeps every other field, and one on this version reads a delivery without it as `null`.

## The standalone server's SQLite file

The file of [the standalone server](server.md) holds its schema version, and each release reads one. `evo-auth-server migrate`, or the first `start` of a newer release, copies an older file to `<file>.pre-v<N>-<timestamp>.bak` and runs every step after its version in one transaction (see [Upgrading the server](server.md#8-upgrading)). A file a newer release wrote is refused and left unchanged.

| Version | Adds |
| --- | --- |
| 1 | The first tables. |
| 2 | The `passkeys` table. |
| 3 | The `organizations`, `memberships` and `invitations` tables. |
| 4 | The `emailChallenges` table and its indexes: the codes and links that email sign-in is waiting for. |
| 5 | The `passwords` table and its indexes, and an index of `emailChallenges` by user. |
| 6 | The `secondFactors` table and its indexes: each user's authenticator secret, sealed, and the hashes of their backup codes. |
| 7 | The `signInChallenges` table and its indexes: the pending sign-ins between a first factor and a second step. |
| 8 | No table change: passkey sign-up's fields are kept in the rows' data. The version moves so that an earlier release, which cannot read those rows, refuses the file. |
| 9 | The `username` column of `users`, filled from the rows' data, and its unique index `by_username`. |

A migration runs every step after the file's version. A file already at version 4 gets the steps for 5 to 9, and a file from before version 4 gets all of 4 to 9. This release reads version 9. A release that reads an earlier version refuses a migrated file, so to roll the server back, restore the `.bak` copy made before the migration.

## What `pnpm check:schema` enforces

The check reads the tables from the built component and compares them with `scripts/fixtures/schema/released.json`, a snapshot of the tables of the previous release. Each table in the snapshot lists its fields, with each field's validator and whether it is optional, and its indexes.

It fails, naming the table and the field, when:

- a table is gone;
- a field is gone;
- a field's validator changed, other than a union that gained members and lost none; a union that loses a member, or has one replaced, fails;
- a field that was optional is now required;
- a new field is required.

It passes when a table gains an optional field, a new table, or a new index, when a required field becomes optional, and when a union gains members and loses none. A union is compared member by member whatever its members are, so adding a type to a union of types passes in the same way as adding a literal. It compares tables only: it does not read `CHANGELOG.md` or the upgrade notes, and it does not run a migration.

The snapshot is refreshed with `pnpm check:schema --write-snapshot` when a release is cut, so the next release is compared with this one. Until the first release the snapshot holds the tables as they stand. A change that is meant to break compatibility needs its migration and upgrade notes before that release.
