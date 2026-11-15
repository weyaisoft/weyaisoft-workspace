# Evo Auth spec: review 16 (2026-11-15)

The spec author's design for gap 3 of stage 1 of `.design/competitor-gap-list.md`, the second factor, asked for by the lead once gaps 2, 1 and 5 of review 15 were built and merged. Review 15 section 4 gave it three lines; this is the full design, written so the records and the briefs can be made from it. Each section carries the author's confidence.

## 1. Config

- **`secondFactor: { enabled, required }`, both false by default.**
  - `enabled`: users may turn on two-step sign-in for themselves.
  - `required`: every user must have a second factor. A user without one is taken through set-up during sign-in, before they get a session.
  - `validateConfig` refuses `required` without `enabled`, and refuses any other member.
- **Its own key, `EVO_AUTH_SECOND_FACTOR_KEY`.** `evo-auth init` and `evo-auth-server init` generate it, and `createAuth` refuses to start without it while `enabled` is on.
  - It is not derived from `EVO_AUTH_SECRET`, for the same reason as the pepper: replacing that secret would make every authenticator secret unreadable and lock everyone out of their second factor.
  - The guides say that replacing this key means every user sets up their authenticator again.
- **The password minimum does not drop automatically.** `password.minLength` already goes down to 8. The guides say NIST's 8 applies only when a second factor is required, and the app chooses.

Confidence: 80%.

## 2. Which sign-ins, and the step between the two factors

- **It applies after every first factor except a passkey:** password, email code or link, and providers. A passkey sign-in with user verification is already two factors.
  - Providers are included on purpose: a taken-over GitHub account is exactly what a second factor on this app should stop.
  - An `evoHub()` client applies its own setting. The guides say a client relying on the hub's second step should leave its own off.
- **The step in between is a pending challenge, not a half session.**
  - A `signInChallenges` row holds the user, which first factor passed (and the provider account, if any), the binding, the attempt count and the expiry.
  - It lasts 10 minutes and allows 5 wrong attempts.
  - It is bound by a sealed `__Host-evo_signin` cookie carrying the challenge id and the binding.
  - It can do nothing except complete, cancel, or, under `required`, set up a factor. No token, no session row, no access.
  - A completed second step creates the session exactly as the first factor would have, with the replaced session revoked.
- **The first factor's answer says which methods are available:** `authenticator`, `backup_code`, `passkey`. It is given only after a correct first factor, so it tells an attacker nothing they did not already have.
- **Password reset with a second factor on** no longer signs the person in at the end. It leads to the second step.

Confidence: 75%.

## 3. Authenticator codes (TOTP)

- **Parameters:** RFC 6238 with HMAC-SHA1, 6 digits, a 30-second step. That is what every common authenticator app supports; several ignore other values.
- **Window:** the current step and one either side.
- **Replay:** the last accepted step is stored, and a code for that step or an earlier one is refused. The check and the update happen in one storage operation, so two requests with the same code cannot both pass.
- **Secret:** 20 random bytes, as RFC 4226 recommends. It is sealed with AES-GCM under a key derived by HKDF from `EVO_AUTH_SECOND_FACTOR_KEY`, with its own label in core's label style. Only the sealed form is stored.
- **Enrolment:**
  1. `start` makes the secret, stores it sealed as unconfirmed, and returns the secret as base32 text, the `otpauth://` URI and a QR code.
  2. `confirm` takes a code. Only a correct one marks the factor confirmed and issues the backup codes.
  3. An unconfirmed secret is removed by the next `start`, or by a sweep after an hour.
- **otpauth URI:** `otpauth://totp/{issuer}:{label}?secret=…&issuer={issuer}&algorithm=SHA1&digits=6&period=30`. The issuer is `appName`, falling back to the hostname. The label is the user's email address if they have one, otherwise their display name.
- **QR code:** an SVG made by a small QR encoder in core (byte mode, error-correction level M), so core keeps no runtime dependency. Its tests decode the output with a decoder used in tests only.
- **Storage:** a `secondFactors` table holding `userId`, `kind` (`totp`), `secretSealed`, `lastUsedStep`, `confirmedAt?`, `backupCodeHashes` and `createdAt`. It is unique by `(userId, kind)` and kept in step across all three adapters by the contract suite, with SQLite on the next schema version.

Confidence: 80%.

## 4. Backup codes

- **Ten codes,** each 10 characters of Crockford base32 (no confusable letters), shown as `xxxxx-xxxxx`. That is 50 bits each.
- **Storage:** HMAC-SHA256 hashes keyed under their own HKDF label, kept on the factor's row. A used code's hash is removed in the same operation that accepts it.
- **When they are shown:** once at enrolment and once at regeneration, with copy and "download as .txt", and never again.
- **Regeneration** replaces all ten. It needs confirmation of identity and uses it up, because it replaces a way in.
- **The profile** shows how many remain, and warns when two or fewer are left. Using one records `backup_code_used`.

Confidence: 85%.

## 5. A passkey as second factor

- At the second step an assertion is accepted only for the challenge's user (`allowCredentials` set to their passkeys), with user verification required, as at sign-in.
- **An existing passkey counts automatically as a way to pass the second step, but having one does not turn two-step on.** Someone who added a passkey for sign-in should not suddenly be asked for one after their password.
  - With `enabled` only, two-step is on for a user when they have set up an authenticator.
  - Under `required`, an authenticator or a passkey satisfies the requirement.

Confidence: 75%.

## 6. Rate limits

- **Per challenge:** 5 attempts.
- **`second_factor_user`:** 10 failures per 15 minutes per user, across challenges.
- **`second_factor_address`:** 30 per 15 minutes per client address.
- Backup codes go through the same counters.
- **No turn-off after 100.** An attacker who already has the password could use it to push the victim into recovery. At 10 tries per 15 minutes, guessing a code with 3 valid values in a million takes years.
- Failures here do not count toward the password's 100, because the password was right.

Confidence: 80%.

## 7. Recovery

- **Email is not a way back.** If the mailbox could remove the second factor, the second factor would add nothing against a mailbox takeover. NIST also bars email as an authenticator.
- **Someone who has lost both** the authenticator and the backup codes contacts an admin.
  - The admin route `POST {basePath}/admin/user/second-factor/remove` needs the admin's own recent confirmation of identity. It ends all of the user's sessions, records `second_factor_removed` with the admin as actor, and sends the user an email notice.
  - `evo-auth-server users second-factor remove` does the same from the command line.

Confidence: 80%.

## 8. With confirming identity

- **For a user with a second factor, confirming identity needs a passkey, an authenticator code or a backup code.** Password, provider and email code alone are not offered, since they would be weaker than signing in. The dialog's order: passkey, authenticator code, backup code.
- **Enrolment and regeneration use the reverification up,** under the principle that adding or replacing a way in uses it up (review 15 section 5).
- **Removal keeps the recent window,** and ends the user's other sessions with `credential_removed`, as removing any other way in does.

Confidence: 70%. What holds it down is whether dropping password confirmation for these users surprises anyone.

## 9. `requireRecentVerification` for an app's own actions

- **A new claim, `vat`:** the session's last verification, in whole seconds.
  - It adds at most 17 bytes, taking the worst case from 1,124 to 1,141 of the 1,200-byte budget.
  - The tolerant verifier ignores it in older apps.
  - The reverify flow issues a new access token at once, so the claim is fresh straight after the dialog closes.
- **Node and page rendering:** core exports `requireRecentVerification(state, { maxAgeSeconds })`. It returns `{ ok: true }`, or `{ ok: false, error: "reverification_required", maxAgeSeconds }`. The state comes from `getAuth`.
- **Convex:** `requireRecentVerification(ctx, config, { maxAgeSeconds })` throws a `ConvexError` with `{ code: "reverification_required", maxAgeSeconds }`.
- **Bounds:** `maxAgeSeconds` has the same bounds as `reverification.maxAgeSeconds`.
- **An app's own action does not use the reverification up.** The app sets its own window; using it up applies only to Evo Auth's own changes to ways in.
- **React:** `useReverification(fn)` returns a wrapped function. It calls `fn`, and on `reverification_required` it opens the existing confirm-identity dialog, refreshes the token, and calls `fn` once more. A second failure is returned to the caller.

Confidence: 75%.

## 10. Routes, events and screens

**Routes,** all POST with fixed paths under `{basePath}`:
- `/second-factor/totp/start` and `/second-factor/totp/confirm`
- `/second-factor/backup-codes/regenerate`
- `/second-factor/remove`
- `/signin/second-factor/verify`, which takes the method and the code, or a passkey response through the existing passkey options with that purpose
- `/signin/second-factor/cancel`
- `/admin/user/second-factor/remove`

**Audit events:** `second_factor_enabled`, `second_factor_removed` (with the actor when an admin does it), `backup_codes_regenerated`, `backup_code_used`. No webhook events, because the factor is not in the user payload.

**What the reads carry**
- `GET {basePath}/me`: `secondFactor: { authenticator: boolean, backupCodesRemaining: number }`.
- The admin user read: the same, plus `enabledAt`.

**`publicConfig`:** `secondFactor: { enabled, required }`, sent only while `enabled` is on.

**React, each drawn as a mockup first**
- SignIn's second step: a code field, "Use a backup code", "Use a passkey".
- Set-up inside SignIn, for `required`.
- The profile's "Two-step sign-in" section: set up with QR and text, the backup-codes screen, regenerate, turn off.
- The admin user block: status and remove.

Confidence: 80%.

## 11. What stays out

- **SMS:** gap 21; a cost per message, and SIM swapping.
- **Push approval:** needs an app of our own.
- **Hardware HOTP tokens:** rare; security keys are already covered as passkeys.
- **"Remember this device":** it weakens the second factor and needs a device-cookie design of its own.
- **Email as a second factor:** NIST forbids it.
- **A per-organisation requirement:** that is gap 16.
- **Notices of failed second steps:** gap 20 covers notices.

Confidence: 85%.

## 12. Build order

1. **Spike,** before the build: HMAC-SHA1 through WebCrypto in a Convex HTTP action and on Node 26, with the RFC 6238 test vectors; and the test-only QR decoder decoding a known code.
2. **Core primitives:** TOTP, backup codes, sealing, the QR encoder. Security review. Checks: the RFC 6238 vectors, the window and replay, every backup code single-use, the QR codes decoding back to the URI.
3. **Storage, flows and routes:** enrolment, regeneration, removal, admin and command-line removal, on all three adapters. Security review. Checks: the contract cases, atomic replay protection, the reverification used up on enrolment, sessions ending on removal.
4. **Sign-in integration:** the pending challenge after every first factor, the reset change, the provider and email paths, set-up under `required`. Security review. Checks: no session or token before the second step, a challenge from another browser refused, the buckets.
5. **Confirming identity and step-up:** the dialog's methods for users with a factor, the `vat` claim, `requireRecentVerification` on both stacks, `useReverification`. Security review. Checks: the claim's size, an old verifier ignoring `vat`, the retry happening once.
6. **Mockups:** started alongside step 1.
7. **React screens and the admin page.** Normal review. Checks: screenshots in a VM in three engines, light and dark, against the mockups, and the full sign-in with an authenticator through Playwright using a code the test computes.
8. **Guides.** Normal review.

Overall: complexity high, confidence 75%. What holds it down: the result of the SHA-1 spike on Convex, and section 8's narrowing of how a user with a second factor confirms identity.
