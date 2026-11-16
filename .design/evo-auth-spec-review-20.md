# Evo Auth spec: review 20 (2026-11-16)

The spec author's rulings and design for rotating `EVO_AUTH_SECOND_FACTOR_KEY`, asked for by the lead after the agent that made `docs/rotating-secrets.md` true of the code found that the key cannot be rotated (branch `t3/loose-ends-1`). The author checked it against that branch at `a53c4bb1`: `create-auth.ts:124-144`, `crypto/keys.ts`, `crypto/seal.ts`, `second-factor/totp.ts`, the `SecondFactorFields` record and `docs/rotating-secrets.md`. Core is at 0.1.0 with no tags, so nothing has been released and no stored rows need a migration. Nothing is built yet; it is put to a design attack before any build. React Router's design becomes review 22 (review 21 is gap 7).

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

## 10. The author's rulings on the design attack (2026-11-16)

A reviewer attacked sections 1 to 9 on paper against main `d64b85c4`, as an attacker, as an operator running the rotation and as the builder, and raised 11 findings (Q1 to Q11). The lead checked Q2, Q4, Q5 and Q10 against the code and added two questions (A and B). The author checked Q2, Q3 and B against main `d64b85c4` before ruling. Where this section and sections 1 to 9 disagree, this section wins: it is what the builder builds.

### The rulings

**Q1. Hole: the leak advice kept the old backup codes.** Replacing an authenticator keeps the backup codes (review 16 section 15 point 1; `storage/flows/second-factor.ts:331-332`), so someone with an old database copy and the old key could search them offline. Ruled as proposed: after a leak, step 3 is followed by asking each two-step user to replace their authenticator and make new backup codes. The guide says both, and why. 95%.

**Q2. Break: a reseal between a route's read and its write refused a correct code.** Storage identifies a value by its exact sealed text (`acceptTotpStep` at `flows/second-factor.ts:351`, `confirmSecondFactor` at `:325` and `:331`, `consumeBackupCode`), so a reseal landing in between made a correct code count as wrong. Built differently from the proposal: storage doesn't need to know a reseal happened.

- The route only sends storage a stored value it has just read and matched the code against. So if that exact text is no longer stored, another write changed the row in between. Storage doesn't need to know which write it was.
- `acceptTotpStep`, `consumeBackupCode` and `confirmSecondFactor` answer a new outcome, `changed`, in that case, with nothing written.
- `completeSignInChallenge` and `reverifyWithSecondFactor` pass `changed` back without counting an attempt or hitting a bucket.
- The route reads the row again, opens the values again, matches the code again and retries once. A second `changed` answers 503 `unavailable` and counts nothing.
- The retry is also correct when the other write wasn't a reseal:
  - A replacement confirmed in between: the old authenticator's code fails the new match and counts as a wrong attempt.
  - A backup code used in another tab: it isn't in the new list, so it's wrong and counted.
- There's one contract case per operation.

85%.

**Q3. Break: the Convex function could not be built as written.** `createAuth` keeps its derived keys private (`create-auth.ts:191`), `createAuthApi` has no keys and no sealed reads, the guide promises no component or scheduled function sees a secret (`docs/security-model.md:130`), and a mutation is the wrong place to seal. Ruled as proposed:

- Core exports `resealSecondFactors(config, secrets, io, { after })`. `io` is `{ readPage(after), reseal(userId, kind, expected, next) }`. It returns that run's counts and the next cursor.
- The server command passes its storage operations.
- `@evo-auth/convex` provides `createSecondFactorReseal(component, options)`. It's an internal action the app exports, as `createEmailJob` is. It calls a new component query for each page and the reseal mutation.
- Sealing only ever happens in the action, never in a mutation.

80%.

**Q4. Wrong fact: "one new storage operation".** As proposed, with one correction: two new operations, not one. The replaced section 2 below lists every change. The compare-and-set is written once in core's flow functions, which all three adapters run. 80%.

**Q5. Wrong fact: the event could not carry a user id.** The logger takes only an event name and a reason code (`log/index.ts`). Ruled as proposed: the cause goes to the log as `second_factor.key_unusable` with reason `unavailable`, and no user id. The reseal command's K line names the user ids. There's no audit event. This replaces the event in ruling 3. 90%.

**Q6. Wrong fact: `evo-auth check` proves nothing about a Convex deployment.** As proposed; see the replaced step 4 below. 90%.

**Q7. Gap: which values decide a 503.** As proposed: each route answers 503 only for the value it checks against, and opens every value before any comparison or storage call. 85%.

**Q8. Gap: acceptance and the reseal need separate conditions.** As proposed: accept the step on today's condition; write the reseal only if all three fields still equal `expected`, otherwise drop it silently. 85%.

**Q9. Gap: a first set-up begun before the key change.** The first option: both branches of `confirmSecondFactor` open the value with either key and write `secretSealed` under the current key. 85%.

**Q10. Gap: rules for the previous key.** As proposed; see the replaced section 1 below. 90%.

**Q11. Gap: guides and records that become untrue.** As proposed; see section 7's additions below. The `docs/security-model.md:130` line also gains: "the app-exported reseal action holds the key, as the HTTP actions do." 90%.

**A. One task, at security review.** Built in halves, the halves would leave stored values in a form the second half then has to migrate, and nothing has been released yet. 80%.

**B. Built beside username steps 2 and 3, once step 1 has merged.** It changes no table. Point 7 of username step 2 sends the username flag through the second-step handoff, which this task also changes. That's a file overlap, not a dependency: whichever merges second reruns the second-step tests on the merged result. 85%.

### The corrected text

**Ruling 3 (replaces its event sentence).** When the value a route checks against opens under neither key, the route answers 503 `unavailable` and logs `second_factor.key_unusable` with reason `unavailable`. It writes no audit event and counts no attempt.

**Section 1. Settings (replaces it).**

- `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS` is optional and has its own `ENV_VARIABLES` entry, which is commented out in the template.
  - Same format rule as the key.
  - `fromEnv` refuses it when it equals `EVO_AUTH_SECRET` or `EVO_AUTH_PASSWORD_PEPPER`, as it refuses the key.
  - When it equals the current key, it's accepted and warned about.
- `createAuth` reads it only while `secondFactor.enabled` is on. `resealSecondFactors` reads both keys whatever the setting.
- Both `evo-auth check` (the local env file) and `evo-auth-server check` (the process environment and the database) warn while it is set. They name the variable, never a value.

**Section 2. Storage (replaces it).**

- **No table and no field type changes.**
  - `backupCodeHashes` stays an array of strings. Each entry is `seal(key, "evo-auth backup code", base64url(SHA-256(normalised code)))`: exactly 95 base64url characters, checked by one shared pattern.
  - That pattern replaces `requireHash` and `requireHashes` for backup codes in `flows/second-factor.ts:91-114`, and `HASH_43` for them in `flows/signin-challenge.ts:58`.
  - `deriveBackupCodeKey` and its label are retired.
- **Changed operations:**
  - `readSecondFactor`: the read the routes use also returns the sealed codes. Views and events still carry only `backupCodesRemaining`.
  - `acceptTotpStep(tx, userId, matchedSealed, step, reseal)`:
    - accepts on today's condition;
    - writes `reseal.next` only if `secretSealed`, `pendingSecretSealed` and `backupCodeHashes` all still equal `reseal.expected`, and otherwise drops it silently;
    - answers `accepted`, `changed` or `refused`.
  - `consumeBackupCode(tx, userId, matchedSealedCode, notify, reseal)`:
    - removes the matched entry as today;
    - writes the resealed list (without that entry) only under the same three-field condition;
    - answers `used`, `changed` or `refused`.
  - `confirmSecondFactor(tx, userId, matchedSealed, currentSealed, step, backupCodes, notify)`:
    - both branches check `matchedSealed` against the stored text and write `currentSealed` (the matched secret sealed under the current key) as `secretSealed`;
    - answers `enabled`, `replaced`, `changed` or `refused`.
  - `SecondStepProof` and `SecondFactorProof` carry the matched value and the reseal. `completeSignInChallenge` and `reverifyWithSecondFactor` pass `changed` on with nothing counted.
  - The Convex validators follow: `component/validators.ts:330-331` and `398-401`, and `mutations.ts:513-560`.
- **New operations:**
  - `resealSecondFactor(userId, kind, expected, next)`: a compare-and-set on all three fields, answering `resealed` or `changed`.
  - A page read over `secondFactors` rows, which is a component query on Convex.
- All of this is written once in core's flow functions, and contract tests run it on memory, Convex and SQLite.

**Section 3. Routes (replaces it).**

- **Open everything first.** Every second-step and reverification route opens all of the row's values (secret, pending secret, each backup code) with the current key, then the previous one, before any comparison or storage call. So whether it answers 503 never depends on the code given.
- **When it answers 503:** only when the value it checks against opens under neither key. That's the working secret for an authenticator code, or any backup code for a backup code. Another value that won't open doesn't affect the answer: it only stops the reseal, and the command counts that row in K.
- **Reseal:** when everything opens and some values are under the previous key, the route builds a reseal (`expected` is the stored texts it read; `next` is every value sealed under the current key) and passes it with the operation.
- **`changed`:** the route re-reads and retries once, then answers 503 (Q2).
- **Set-up and replacement:** confirming either a first set-up or a replacement that was started under the previous key writes the secret under the current key (Q9).
- **Passkey second step, remove and admin remove:** unchanged.

**Section 4. The reseal (replaces it).**

- Core's `resealSecondFactors(config, secrets, io, { after })` works through pages from `after`. For each row it opens every value; when all of them open and some are under the previous key, it calls `io.reseal` and retries once on `changed`. It returns `{ resealed, stillPrevious, neither: userIds, next }`.
- **Standalone server:** `evo-auth-server second-factor reseal` loops until `next` is null. It prints:
  ```
  Resealed: N
  Still under the previous key: M
  Open under neither key: K
  ```
  plus the user ids counted in K. It exits non-zero while M or K is above 0, and refuses to run without the previous key, naming the variable.
- **Convex:** the app exports `createSecondFactorReseal(component, options)` as an internal action and runs it with `npx convex run`. It works through pages until it finishes or nears its time budget, and returns the same counts with `next`; the operator reruns it with `next` until that is null.
- Sealing happens only in the action.

**Section 5. The operator's steps (replaces step 4 and the closing paragraph).**

4. Remove `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS`:
   - on Convex, from the deployment (`npx convex env remove EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS`) and from `.env.local`;
   - on the standalone server, from its environment, then restart it.

   Then run `evo-auth check`, or `evo-auth-server check`. The proof is the reseal command reporting 0 and 0 before the removal; the checks only confirm the variable is gone from what they read.

After a suspected leak, if the database may also have been copied, step 3 is followed by asking each two-step user to replace their authenticator and to make new backup codes. Whoever holds an old copy and the old key can open the secrets and search the backup codes offline. A replacement alone keeps the old backup codes.

**Section 6. State-change walk (adds three states).**

- A reseal lands between a route's read and its write: the operation answers `changed`, nothing is counted, and the route retries once against the new text. A second `changed` answers 503.
- A first set-up started before the key change is confirmed under the current key.
- One of a row's values opens under neither key while the value being checked does open: the step passes, the reseal is skipped, and the row shows in K.

**Section 7. Tests and docs (adds).**

- **Contract tests:** `changed` for each of the three operations; a reseal that is dropped without blocking the step; sealed codes of the wrong length refused.
- **Unit tests:**
  - a 503 depends only on the value checked against;
  - the retry happens once, then 503;
  - a replacement confirmed in between still refuses the old code on the retry;
  - the previous key's refusals and its warning.
- **Command and action tests:** the counts, `next` paging, and K listing user ids.
- **Docs and records revised in the same task:**
  - `docs/rotating-secrets.md`;
  - `docs/security-model.md:130` and `:247`;
  - `docs/second-factor.md:37`, `:41`, `:101` and `:194`;
  - `docs/command-line.md:59`, plus a new row for the reseal command and the `:208` check warning;
  - ARC-0111, ARC-0114 and ARC-0115.

  Review 20 replaces review 16 section 13 point 9.

**Section 9. Build (replaces it).** One task at security review, built beside username steps 2 and 3 after step 1 merges. Its scope is sections 1 to 7 above. Done criterion, to check when built: run the section 7 browser spec in the VM in three engines with no failures, and run the reseal in the example until it reports 0 and 0.

Overall confidence: 78%. What holds it down: the signature changes run through every second-step proof and the Convex validators, and the Convex reseal action's time budget hasn't been measured.

### Not checked by the reviewer

- Whether `crypto.getRandomValues` is seeded in a Convex mutation. Q3's ruling avoids the question: sealing happens only in the action.
- Whether a Convex deployment applies the two `env set` calls cleanly per request.

## 11. The readings of records pass 40, confirmed (2026-11-16)

Records pass 40 wrote review 20 into the planning records (BRN-0108, REQ-0210 to REQ-0215, ARC-0144 to ARC-0146, IMP-0122, TST-0224 to TST-0228) and took nine readings where an implementor would otherwise have to guess. The author checked them against main `08db926b`. R1, R3, R4, R6 and R7 stand as read; R2 and R8 take the lead's default; R5 is corrected on one point; R9 is confirmed with its measurement.

- **R1. `changed` replaces `refused` only where the exact text a route sends is no longer stored.** `refused` stays for a replayed step, a missing or unconfirmed factor, a banned or deleted user and a pending secret over an hour old (`SECOND_FACTOR_PENDING_MS`, `flows/second-factor.ts:55`). The order inside each operation follows from the rule: if the text sent is no longer stored, the answer is `changed`; if it is still stored but the pending secret is past the hour, `refused`. So a second confirm of one secret answers `changed` first, then `refused` on the retry, because the re-read finds no pending secret: the same end result as today. The existing contract cases that expect `refused` for a replaced secret now expect `changed`.
- **R2. A backup code that matches none of the opened codes.** The proof carries `matchedSealedCode: null`; the flow doesn't call `consumeBackupCode`; the step counts as a wrong attempt through the same path as a wrong authenticator code, with the same attempt and the same two buckets as today. The route still opens every code first, so the work done doesn't depend on whether a code matched (Q7).
- **R3.** The `set_up` proof carries the matched stored text and the secret sealed under the current key, because Q9 has both branches of `confirmSecondFactor` write `currentSealed`.
- **R4.** Both checks' warning for the previous key is a `WARNING:` line that leaves the exit code unchanged; a previous key equal to the current key is covered by the same line, worded to say so.
- **R5. Corrected on one point.** In `resealSecondFactors`, `io` has only `readPage` and `reseal`. A retry on `changed` re-reads the page from the same cursor only to get the changed row's fresh texts: the other rows on that page aren't opened, resealed or counted a second time. One retry; a second `changed` leaves the row counted in `stillPrevious`.
- **R6.** `createSecondFactorReseal` takes the same options as `createEmailJob`; its argument is `{ after }`, taking the previous run's `next`. The refusal without the previous key lives in core, so the Convex action refuses the same way as the server's command.
- **R7.** Names the review leaves open are the builder's (the previous-key field on the route contexts, the page read, the component query and mutation, the page size). The names the review gives (`matchedSealed`, `matchedSealedCode`, `currentSealed`, `reseal.expected`, `reseal.next`) are used as written.
- **R8. The existing second-factor browser cases are rerun.** `second-factor.spec.ts` and `server-second-factor.spec.ts` are rerun once in the VM in three engines, beside the new `server-second-factor-rotation.spec.ts`, because this task changes how every authenticator and backup code is checked on both stacks. `second-factor-shots.spec.ts` isn't rerun, because no screen changes. TST-0228's "the only browser spec file of the task" becomes "the only new browser spec file", and the rerun is part of IMP-0122's checks. `examples/tanstack-convex` exports the reseal action beside its email job so the guide's snippet is checked.
- **R9. The Convex action's page size and time budget are measured, not guessed.**
  - **Setup:** 10,000 rows seeded on the local Convex backend, each with a confirmed secret and ten backup codes, all under the previous key.
  - **Measured:** the time for one row (open, seal and the mutation) and the bytes one page read returns.
  - **Page size:** the largest size whose read stays under a tenth of Convex's documented limits for a single function's reads.
  - **Time budget:** the action's documented limit less a margin of at least one page's measured time. The figures go into ARC-0145 with the measurement.
  - The local backend's timings aren't the cloud's, so the margin is stated as being from the local backend. The guide tells the operator to rerun with `next` whatever the timings turn out to be.

Confidence: 88%.

## 12. Rulings on the build (2026-11-16)

IMP-0122 was built on branch `t3/key-rotation` at `07177290`. The builder met six places the design could be read two ways and made choices nothing settled. The author read the hand-over on that commit and ruled. A1 to A6 stand as built; B1 and B7 each gain one thing; B3's figures stand until the local backend's measurement comes back; the guides gain the new variable and the action (C1).

**Read two ways**

- **A1. As built; the record is corrected to "two log lines".** `second_factor.changed_twice` is logged before the 503 that follows a second `changed` answer, so an operator can tell a race from a lost key. Both lines carry the reason `unavailable` and no user id. 90%.
- **A2. As built.** A second first-confirm on a row that is already confirmed stays `refused`: the row is refused by its state before any text is compared, and the retry under section 11 R1 would reach the same refusal. A double confirm of a replacement answers `changed`. 85%.
- **A3. As built.** The Convex action lives in `http-actions.ts` and is re-exported from `index.ts`, because the lint rule `evo-auth/component-reach` lets only that file import the storage adapter. The public import path stays `@evo-auth/convex`. 95%.
- **A4. As built.** Only `resealSecondFactors` is exported from the core root; the storage types are exported from `@evo-auth/core/storage`, as the other operations' types are. 90%.
- **A5. As built.** `resealSecondFactors` takes `stop()` beside `{ after }`; it is how the action works through pages until it nears its time budget (section 10). A unit case covers it: `stop()` turning true between pages returns that page's counts and `next`. 90%.
- **A6. As built.** A row that changes on the first try and opens under neither key on the retry is listed under its user id once. 90%.

**Choices nothing settled**

- **B1. As built, plus: one run counts each row once, by its id.** The page cursor is `${_creationTime}|${_id}`; if the cursor's row was deleted the read falls back to `gte` on `_creationTime`, which can read tied rows twice but never skips one. A tied row read twice is not counted or listed twice. The server command holds that across its whole loop, and the Convex action within each call. The storage page limit's cap of 10,000 stands. 85%.
- **B2. As built.** The server command reads pages of 200 rows.
- **B3. The figures stand until the local backend's measurement comes back:** 1,000 rows a page on Convex, and no new page after 8 minutes (measured on the in-process harness: 5.9 ms a row, 1,180,071 bytes for a 1,000-row page). Either of these would change them: one page taking longer on the local backend than the 2-minute margin, or a page reading more than a tenth of the 16 MiB or 32,000-document limits. Then the page size drops until both hold, and ARC-0145 records the local backend's figures in place of the harness's. 80%.
- **B4. As built.** An empty pending secret appears in the sealed texts as `pendingSecretSealed: null`.
- **B5. As built (Q7).** The routes open the whole row, at confirm too, before comparing anything.
- **B6. As built.** The wording of both checks' warnings, with a separate wording when the previous key equals the key.
- **B7. As built, plus one line in the command.** Backup codes stored as HMACs before this change are not migrated, which is right since nothing has been released. But the reseal command must recognise backup codes in the old format (43-character HMACs, a different length from a seal) and print them on their own line: "Backup codes in the old format: N (the person makes new codes, or the factor is removed)". Otherwise an operator reads them as rows under neither key and goes looking for a lost key. The `CHANGELOG.md` note stays. 85%.

**Outside the builder's paths**

- **C1. The review adds them.** `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS` as an optional row in the environment tables of `docs/convex.md` and `docs/server.md` ("only during a rotation", linking to `rotating-secrets.md`), and the reseal action's snippet beside `createEmailJob` in `docs/convex.md`, checked by `check:snippets`. 90%.
- **C2. Confirmed.** TST-0227's Convex run line names `packages/convex/test/component/second-factor-reseal.test.ts`. 95%.

**The rest as built, confirmed:** no cookie name changed, SQLite's schema version stays 9, and the component's tables are unchanged.

Confidence: 87% (the author's).

## 13. Rulings on the readings of records pass 42 (2026-11-16)

- **R15. The old-format backup codes are detected in core.** `resealSecondFactors` returns the rows whose backup codes are in the old format in its result, so the server command and the Convex action both report them from one source. This refines section 12 B7, which named the command only.
- **R16. As read.** `CHANGELOG.md` is among IMP-0122's paths.
- **C5. As done.** ARC-0145 names `http-actions.ts` for the Convex action, as section 12 A3 rules.

## 14. Rulings after the VM run and the local-backend measurement (2026-11-16)

A VM agent ran the new rotation spec and the two second-factor spec files in Chromium, Firefox and WebKit on `07177290`, and ran R9's measurement on a local Convex backend: 10,000 rows, each with a confirmed secret and ten backup codes under the previous key, resealed by the example's own action (`temp/key-rotation/vm-run.md`).

- **M1. Confirmed.** Page size 1,000 stands. ARC-0145 records the local backend's figures in place of the harness's: about 75 ms a row; about 0.8 ms for a row already under the new key; at most 77 s a page; about 1.26 MB and about 1,004 documents per page read, both under a tenth of Convex's limits. 95%.
- **M2. The budget drops to 200 s, replacing the 8 minutes.** The operator's `npx convex run` stopped waiting at 300 s (HTTP 408 at 300,001 ms) while the action carried on and returned its `next` to nobody. The action now starts no new page after 200 s; at most one more page (77 s) follows, so a call ends by about 277 s and every call returns its `next`. No Convex document states the 300 s, and cloud is not measured. The guide gains one line: "If `npx convex run` prints 'Failed to run function … Error', run it again with `{}`." Starting from `{}` is sound: rows already under the new key cost about 0.8 ms each, the compare-and-set makes a row resealed twice impossible, and the counts are per call. Tests: a unit case pins the 200 s budget and the no-new-page rule; the VM reruns the 10,000-row run, expecting no 408, every call returning counts and `next`, and a final 0 and 0. A self-scheduling action is more machinery than the job needs. 85%.
- **M3. The storage page limit's cap drops from 10,000 to 8,000,** under Convex's 8,192-row read: the shared contract should not promise what one adapter cannot return. One constant, one unit case. This replaces the cap in section 12 B1. 85%.
- **M4. Two reseal actions at once are checked once in the VM before the task is marked built:** two calls started together reach a final 0 and 0, with no row counted twice within one call. It is what an operator does after an error. Convex cloud is recorded as not proven, because no account is created; the guide says the figures are from the local backend and that the budget's margin is set against the command's cutoff. The Node runtime needs no check: the budget answers to the command's 300 s, not to a runtime's action limit. 85%.

Confidence: 85% (the author's).

## 15. Rulings after the first security review (2026-11-16)

Reviewer A reviewed `t3/key-rotation` and left it at `9bc62297` with main `8776b90e` joined in. It made two readings nothing settled, and the lead put them to the author.

- **S1. Exit 1 with old-format rows stands as built.** An old-format row is skipped whole, so its TOTP secret stays under the previous key. "Nothing is left" and exit 0 have to mean the operator can remove the previous key safely, and with old-format rows present they cannot. 90%.
- **S2. An old-format row's secret is not resealed on its own.** Nothing has been released with backup codes in the old format (section 12 B7), so such rows exist only in databases from this repository's own development. Resealing only the secret would mean the reseal's `next` accepts 43-character entries carried through unchanged, which loosens `requireSealedCodes`, the check every reseal and every code write passes through. If a released database ever turns out to hold old-format rows, that is the evidence to revisit this. 85%.
- **S3. One wording fix in the guide.** `docs/rotating-secrets.md` says "run it again until it exits 0". With old-format or neither-key rows present, a rerun alone never gets there. The sentence sends the operator to the old-format and neither-key paragraphs below it, not to a bare rerun. The old-format paragraph already says the right thing: each listed person makes new backup codes from their profile, or the operator removes the factor, and the reseal then runs again.
- **S4. `oldFormat` stays a list of user ids,** in the Convex result as in `neither`: the operator acts on each person. The server command prints the count as well. 90%.
- **S5. Two calls at once need nothing new.** Reviewer A's VM run of two reseal chains at once on 10,000 rows ended with every row under the current key and none counted twice within a call; a call took up to 254 s against 228 s alone. That three or more at once, or a slower deployment, could pass the command's 300 s is covered by the guide's line on the failed-run message.

Confidence: 90% (the author's).
