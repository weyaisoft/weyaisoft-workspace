# Evo Auth spec: review 20 (2026-11-16)

The spec author's rulings and design for rotating `EVO_AUTH_SECOND_FACTOR_KEY`, asked for by the lead after the agent that made `docs/rotating-secrets.md` true of the code found that the key cannot be rotated (branch `t3/loose-ends-1`). The author checked it against that branch at `a53c4bb1`: `create-auth.ts:124-144`, `crypto/keys.ts`, `crypto/seal.ts`, `second-factor/totp.ts`, the `SecondFactorFields` record and `docs/rotating-secrets.md`. Core is at 0.1.0 with no tags, so nothing has been released and no stored rows need a migration. Nothing is built yet; it is put to a design attack before any build. React Router's design becomes review 21.

## Rulings

**1. Rotation is needed before two-step sign-in is called finished.** One correction to the lead's premise: `EVO_AUTH_SECRET` and the pepper have no rotation either. The guide describes replacing them, with the consequences. The difference is how people recover:

- After a pepper change, each person fixes it themselves with "Forgot password?".
- After a second-factor key change, a person without a passkey is locked out until an admin removes their factor.

That lockout is why this one needs rotation. Confidence: 90%.

**2. The lead's shape, with one change to backup codes.**

- Authenticator secrets are AES-GCM sealed. They can be opened with the previous key and sealed again with the current one, without anyone's input.
- Backup codes are HMAC hashes under `deriveBackupCodeKey`. Those can't be recomputed under a new key without the code, so a "reseal the rest" step would never finish for them. That would need either a per-row key-id field, or a final step that wipes people's old codes.
- Instead, each backup code is stored as an AES-GCM seal of the SHA-256 of the normalised code, under the same key as the secrets. A database leak without the key still reveals nothing. A leak with the key needs the same offline guessing as today.

Confidence: 75%.

**3. Keep the 503, and log an event that names the cause.** This now covers backup codes too. When a row's stored values open under neither key, that's an operator fault: the answer is 503 for an authenticator code and for a backup code alike, and the wrong-code refusal is no longer used for it. A 503 never counts as one of the five wrong attempts. Confidence: 85%.

**4. Its own task after username step 1, at security review.** It lands before 0.1.0 is published, because it changes how backup codes are stored. Confidence: 85%.

## 1. Settings

- **New variable:** `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS`. It's optional, in the same format as the key, and only the auth role reads it. `fromEnv` reads it as `secondFactorPreviousKey()`, and `createAuth` derives one AES key from each.
- **Previous equal to current is accepted, not refused.** The operator sets the previous key first, while the current key still holds the same value. Refusing that would make every request fail on Convex between the two `env set` calls. `evo-auth check` warns when the two are equal.
- **`evo-auth check` warns while the previous key is set**, naming the variable and never a value. It reads the env file, so it can't count the rows still under the old key; the reseal command does that.

Confidence: 85%.

## 2. Storage

- **No new fields, and no field changes type.**
  - `secretSealed` and `pendingSecretSealed`: unchanged.
  - `backupCodeHashes` stays an array of strings. Each string is now `seal(key, "evo-auth backup code", base64url(SHA-256(normalised code)))`.
- **`deriveBackupCodeKey` and its label are retired.** Both kinds of value use the second-factor secret key, kept apart by their seal names.
- **One new storage operation in all three adapters:** `resealSecondFactor(userId, kind, expected, next)`. It writes `next` only when `secretSealed`, `pendingSecretSealed` and `backupCodeHashes` all still equal `expected`, and otherwise answers "changed" and writes nothing. That stops a reseal from bringing back a backup code that was used between the read and the write.
- **One paging read**, over `secondFactors` rows, for the reseal command.
- **Contract tests** cover both operations on memory, Convex and SQLite.

Confidence: 75%. What holds it down: the compare-and-set on Convex and SQLite has to match what the existing backup-code consume operation guarantees.

## 3. What each route does with an old-key value

Opening always tries the current key, then the previous one. GCM's check says which key worked.

- **Sign-in second step and reverification by authenticator code:**
  - Opens under the current key: as today.
  - Opens under the previous key: the code is checked as today. On success, the same storage write that records `lastUsedStep` also reseals every previous-key value in the row (secret, pending secret, backup codes) under the current key, as one compare-and-set. If it loses the race, the step still passes and the reseal is skipped; the next use or the reseal command does it.
  - Opens under neither: 503 `unavailable`, the event `second_factor_key_unusable` (user id only), and no attempt counted.
- **Backup code:**
  - All the row's codes are opened, and the hash of the code given is compared against every one of them, so the work is the same whatever matches.
  - A match is consumed through the existing operation, and the remaining previous-key codes are resealed as above.
  - Any code that opens under neither key: 503 plus the same event.
- **Passkey second step:** unchanged; it uses no sealed value.
- **Setup, confirm, replace and regenerate:** always seal under the current key. Confirming a pending replacement that was sealed under the previous key opens it with the previous key and writes it to `secretSealed` under the current one.
- **Remove and admin remove:** unchanged.

Confidence: 80%.

## 4. The command line

- **Standalone server:** `evo-auth-server second-factor reseal`. It runs in-process, with the server's own environment and database.
- **Convex:** a function in the Convex setup that the app exports, run with `npx convex run`. It works page by page, so each call stays within Convex's limits, and it runs inside the deployment, where the key lives.
- **Never:** a laptop pulling sealed values down and opening them locally.
- **Each run** pages through every row and reseals previous-key values by compare-and-set, retrying a lost race once.
- **Output:**
  ```
  Resealed: N
  Still under the previous key: M
  Open under neither key: K
  ```
  - It exits non-zero while M or K is above 0.
  - When K is above 0, it says those rows were sealed under a third, older key and must be removed with `users second-factor remove`. It names user ids only.
- **Refusals:** it refuses to run without the previous key, naming the variable.

Confidence: 70%. What holds it down: the Convex function's exact wiring has to follow the component's existing admin pattern, which the author has not confirmed.

## 5. The operator's steps (`docs/rotating-secrets.md`)

1. Set `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS` to the current value.
2. Set `EVO_AUTH_SECOND_FACTOR_KEY` to a new value. Restart a host that builds `createAuth` once; restart all instances of a multi-instance server together.
3. Run the reseal until it reports 0 and 0.
4. Remove `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS`, then run `evo-auth check`.

**What the guide says plainly:** rotation protects the database from the moment of the change onward. If the database was also copied while the old key had leaked, the attacker can open those authenticator secrets, and only people setting up their authenticators again fixes that. In that case, step 3 is followed by asking two-step users to replace their authenticator.

## 6. State-change walk

- **During the window (previous key set):**
  - Sign-in, reverification and backup codes work for every user.
  - Each successful step moves that user's row to the new key.
  - New setups and regenerated codes go straight to the new key.
- **Previous key removed too early:** the remaining rows answer 503 and log the event. Nothing is lost: putting the previous key back restores them.
- **A reseal running at the same moment as a backup code being used:** the compare-and-set makes the reseal lose. The used code stays used, and the next pass reseals the row.
- **A reseal running at the same moment as a replacement being confirmed:** same outcome. The confirmed secret wins, and is already under the current key.
- **Second factor turned off:** nothing reads the keys, and the reseal command still works if both keys are set.
- **The pending sign-in challenge and its cookie:** they hold no sealed second-factor value and use `EVO_AUTH_SECRET`'s keys, so they're unaffected.
- **Sessions and passkeys:** unaffected.

Confidence: 80%.

## 7. Tests, scoped

- **Unit:**
  - the open order (current, then previous, then neither);
  - each route's three cases;
  - a 503 doesn't count as an attempt;
  - the event carries no value;
  - previous equal to current is accepted;
  - each backup code is sealed separately, and every one is compared whatever matches.
- **Contract, in all three adapters:**
  - the compare-and-set wins and loses;
  - a backup code used during a reseal stays used;
  - paging.
- **Command line:** counts and exit codes for M = 0, M > 0 and K > 0, and the refusal without a previous key.
- **Browser (VM, one spec, three engines):** rotate the key in `examples/tanstack-server`, then sign in with an authenticator code, then with a backup code, run the reseal, drop the previous key, and sign in again.
- **Docs:** the rotating-secrets section is rewritten. The existing "cannot be rotated" text is replaced.

## 8. What stays out

- **A staged third slot for rolling restarts across server instances.** Restarting them together is documented instead. Only a multi-instance standalone server hits this, and there it's a brief 503, not data loss.
- **Automatic resealing at startup.** The command makes it visible and gives a count.
- **Rotating the pepper.** Its recovery is self-service. Logged, not changed.

## 9. Build

One task, after username step 1, at security review. Done criterion: the browser spec in section 7 is run in the VM in three engines and must pass, and the reseal command must report 0 and 0 in the example.

Overall confidence: 75%. What holds it down: the compare-and-set operation on Convex, and the wiring of the Convex reseal function.
