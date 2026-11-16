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

## 13. Rulings on the readings of records pass 34

The lead put every reading, silent point and contradiction of records pass 34 to the author in one round on 15 November 2026, before the mockups and before any back-end brief. The author's answers, in the lead's numbering. Where a ruling here differs from sections 1 to 12, this section wins.

**A. Readings**

1. **SQLite schema versions:** 6 for `secondFactors`, 7 for `signInChallenges`. Confirmed.
2. **Confirming identity with a code:** `POST {basePath}/second-factor/reverify` with `{ method, code }`, where `method` is `authenticator` or `backup_code`. Confirmed. Confidence: 85%.
3. **Notices: replaced.** One is sent on enrolment, on every removal (the person's own, an admin's, the command line's), and when a backup code is used. Each goes through the email job to the user's email address; nothing is sent when there is no email account or no sender; none carries an `expiresAt`.
   - `second_factor_enabled`. Subject: "Two-step sign-in is on for your {app} account". Body: "Two-step sign-in was turned on for your {app} account. Signing in now asks for a code from your authenticator app. If you didn't do this, reset your password and contact whoever runs {app}."
   - `second_factor_removed`. Subject: "Two-step sign-in was turned off for your {app} account". Body: "Two-step sign-in was turned off for your {app} account{ by an administrator}. Your other devices were signed out. If you didn't expect this, reset your password and turn two-step sign-in on again."
   - `backup_code_used`. Subject: "A backup code was used for your {app} account". Body: "A backup code was used to sign in to your {app} account or confirm it's you. {n} codes are left. If this wasn't you, reset your password and create new backup codes."

   Confidence: 80%.
4. **How SignIn learns a second step is pending: replaced.** The redirect carries only a step marker, `?evo_step=second_factor`, never method names. SignIn then asks `GET {basePath}/signin/second-factor`. With the pending cookie the answer is `{ methods, expiresAt }`; without it, the generic 404, and the page shows the normal sign-in. The server stays the one source of truth, and a crafted link cannot fake a step. Confidence: 85%.
5. **Set-up under `required`:** the two set-up routes accept the pending cookie in place of a session, and a correct code at `confirm` signs the person in. The session is made at `confirm` and its answer carries the backup codes; React shows them, with copy and download, before continuing to the redirect. Confidence: 80%.
6. **Replacing an authenticator: replaced.** `start` is allowed while an authenticator exists. The new one replaces the old only when it is confirmed, and the old one keeps working until then. It needs confirmation of identity and uses it up. Backup codes are kept. Confidence: 80%.
7. **The pending row holds the redirect** the first factor was heading to. Confirmed.
8. **`EVO_AUTH_SECOND_FACTOR_KEY`'s format:** as `EVO_AUTH_SECRET` (base64url, at least 32 bytes), and different from it and from the pepper. Confirmed.
9. **Backup code hashing:** keyed from the same key. Before hashing, a code is upper-cased, hyphens and spaces are removed, `O` is read as `0`, and `I` and `L` as `1` (Crockford decoding). Confidence: 85%.
10. **HKDF labels:** `evo-auth/v1/second-factor-secret`, `evo-auth/v1/backup-code`, `evo-auth/v1/signin-challenge`. Confirmed.
11. **`vat` is left out** of a token whose session was never verified. Confirmed.
12. **The second-factor routes are mounted only while `secondFactor.enabled` is on;** otherwise the generic 404. Confirmed, with one addition: `evo-auth-server check` reports when `enabled` is off but users still have factors, since turning the setting off quietly stops enforcing them.
13. **`GET /me` carries the `secondFactor` member** whether or not the setting is on. Confirmed.
14. **Admin removal for a user with no factor answers 404.** Confirmed.
15. **The second-step buckets also count wrong codes at confirm-identity.** Confirmed.

**B. The two contradictions**

16. The JSON reverify routes (passkey, password, email code, second-factor code) answer with a new access token. After the provider redirect, the page refreshes its token. ARC-0037 is corrected to say so.
17. A reverification makes subscribed Convex queries re-run once. Accepted: it is a rare event, the same as switching organisation, and `requireRecentVerification` on Convex needs `vat` in the identity, so it cannot be hidden. ARC-0037 and REQ-0010 are corrected to say a reverification now changes one claim. Confidence: 80%.

**C. Choices for the build**

18. Under `required`, a user may remove their own factor. Their next sign-in takes them through set-up again, unless they have a passkey.
19. The test-only QR decoder: a development dependency only, under a permissive licence (MIT, Apache-2.0 or ISC), pinned to an exact version, with no network access. The spike picks one inside those limits.

**D. Against gap 1**

20. Under `enabled` only, a person with a passkey but no authenticator has no factor, and keeps gap 1's four confirm-identity methods.
21. A used backup code, at the second step or at confirm-identity, sends the notice in point 3.
22. `GET /me` carries `enabledAt`.
23. Under `required`, a passkey-only user is asked for the passkey every time after a password. "Set up an authenticator app" is offered in the profile only, to keep the step focused.
24. The second step always shows a lost-access line: "Lost your authenticator and backup codes? Contact whoever runs {app} to remove two-step sign-in from your account." Confidence: 80%.
25. Linking a provider account, or adding an address or a passkey, while signed in: no second step.
26. The hub's own second step runs before it hands the person to the client, with nothing for the client to do. That is the whole rule.
27. **The states the mockups draw,** beyond section 10's list:
    - SignIn's second step: a wrong code shown inline; rate-limited; switching between code and backup code; a cancelled passkey prompt (quiet); the lost-access line; a passkey-only person under `required`.
    - Set-up: a wrong code at confirm; "Can't scan?" showing the text secret with copy.
    - Profile: replace the authenticator (point 6); the codes shown after regenerating; the "other devices will be signed out" line on turning it off; an app's own step-up opening the same dialog.
    - Admin: the no-factor state, and the line confirming removal.
    - Sizes: the QR at a fixed 200 CSS px with its quiet zone, and the text secret in groups of four, monospace, with a copy control.

    Confidence: 80%.

**Task split:** unchanged, with three items placed: the notices and the authenticator replacement go into step 3 (storage, flows and routes); the `GET /signin/second-factor` read goes into step 4 (sign-in integration). Review sizes are unchanged.

## 14. Rulings after the spike, the core build and the mockups

The spike passed (`docs/spikes/second-factor.md`), the core primitives are built and merged (IMP-0110) and the mockups are drawn (`PRD/mockups/REQ-0189.html`, `REQ-0190.html`). The lead put what the build and the mockups raised to the author in one round on 15 November 2026. The author's answers, in the lead's numbering. Where a ruling here differs from sections 1 to 13, this section wins.

**From the core build**

1. **The otpauth URI is capped by bytes, and the text secret is always offered.** The builder cuts the label and the issuer to 64 UTF-8 bytes each, on a code-point boundary, and keeps the issuer prefix, because several authenticator apps show it. Even fully percent-encoded that keeps the URI under about 700 characters, far inside version 40 at level M. Set-up always offers the text secret ("Can't scan?"), so it never depends on the QR code. Confidence: 85%.
2. `matchTotp` returns the later step when two steps in the window share a code. Confirmed.
3. `normaliseBackupCode` gives null for anything that is not printable ASCII before upper-casing, and removes only hyphens and spaces. Confirmed.

**SignIn's second step**

4. **The step says which account it is for.** The answer of `GET {basePath}/signin/second-factor` carries an `account` label: for a user with an email address a masked form (the first character, then "•••", then the `@` and the domain); otherwise their display name. It is shown only after a correct first factor. Confidence: 75%.
5. **The answer's shape:** `{ step: "verify" | "set_up", methods, expiresAt, account }`. For `verify`, `methods` lists the available ones (`authenticator`, `backup_code`, `passkey`). For `set_up`, `methods` is `["authenticator"]`. Confidence: 85%.
6. **What `POST {basePath}/signin/second-factor/verify` answers:** a wrong code, 400 `invalid_request` with reason `wrong_code`; the challenge expired, 400 with reason `challenge_expired`; the attempts used up, 400 with reason `too_many_attempts`; rate-limited, 429 `rate_limited` with `Retry-After`. The "step ended" card tells the expired and too-many-tries cases apart. Confidence: 85%.
7. **A passkey-only person under `required` sees:** "Can't use your passkey? Contact whoever runs {app}." The admin removes their passkey with the existing admin passkey route, which the last-method rule allows because the password remains; their next sign-in then takes them through set-up. Confidence: 80%.
8. **While the per-user limit is full, "Use a passkey" is refused too.** The card shows the wait from `Retry-After`, rounded up to whole minutes. Confidence: 80%.
9. A wrong code does not show how many tries are left. Confirmed.
10. Set-up under `required`: a person who reloads or closes the tab before "Continue" is signed in and does not see the codes again; they make new codes from the profile, where their authenticator lets them confirm identity. Accepted. Confidence: 75%.
11. Set-up during sign-in offers the authenticator only, not "Add a passkey instead". Confirmed.
12. After a password reset with a factor on, the new password is saved and other sessions are ended at the reset, and sign-in happens only after the second step; the step opens with "Password saved. One more step to sign in." Confirmed.

**Emails**

13. **`backup_code_used`'s count:** "{n} codes are left."; at one, "1 code is left."; at none, "No codes are left. Create new backup codes from your account page."
14. Removal by the command line says "by an administrator". Confirmed.
15. **The removal email's second sentence:** for an admin's or the command line's removal, "You were signed out on every device."; for the person's own removal, "Your other devices were signed out." Confidence: 85%.
16. **Links: changed.** `second_factor_removed` and `backup_code_used` link to the sign-in page, because the person may need to act. `second_factor_enabled` has no link. Confidence: 70%.
17. **Replacing the authenticator and making new backup codes send a notice: changed.** One new type, `second_factor_changed`. Subject: "Two-step sign-in was changed for your {app} account". Its line is either "Your authenticator app was replaced." or "New backup codes were made; the old ones no longer work." Its closing: "If this wasn't you, reset your password and contact whoever runs {app}." `enabledAt` is not reset by replacing: "On since" means two-step sign-in has been on since then. Confidence: 75%.

**Profile, dialog and admin**

18. Turning off outside the recent window: the confirm-identity dialog first, then the turn-off dialog. Confirmed.
19. Turning off under `required` for a person with a passkey: the dialog's line is "You'll be asked for your passkey after your password." Confirmed.
20. The admin's removal dialog shows "They'll get an email." only when the user has an email address and `publicConfig`'s `emailDelivery` is true. Confidence: 85%.
21. **`useReverification(fn, { title?, description? })`.** React shows the app's text as plain text; the neutral defaults stay ("Confirm it's you to continue", "{app} needs a recent confirmation that it's you before this."). Confidence: 80%.
22. The admin block shows no "Remove" on the admin's own account or another admin's. Confirmed.
23. The control is "New backup codes". REQ-0190 and ARC-0123 are corrected to match. Confidence: 75%.

**What changes:** no route name and no storage field. The `GET signin/second-factor` answer gains `step` and `account`; one email type is added, `second_factor_changed`; `useReverification` gains its options. The task split is unchanged: the new email type goes into step 3, the GET shape and `verify`'s reasons into step 4, the hook's options into step 5.

## 15. Rulings on what records pass 35 exposed

Records pass 35 wrote sections 13 and 14 into the records and found eight points the two sections left open. The lead put them to the author on 15 November 2026, before storage and routes were briefed. Where a ruling here differs from sections 1 to 14, this section wins. The author's note on section 14: its "no storage field" was wrong for replacement; the pending fields below are needed.

1. **Replacing an authenticator: a pending pair on the same row, and an audit event.** The user's `secondFactors` row gains two optional fields, `pendingSecretSealed` and `pendingCreatedAt`. `totp/start` writes them while a confirmed authenticator exists; a second `start` overwrites them. `totp/confirm` checks the code against the pending secret and, when it is right, moves it into `secretSealed`, resets `lastUsedStep`, clears the pending pair, and keeps `enabledAt` and the backup codes. `confirm` refuses a pending secret more than an hour old; there is no sweep for it. One row per user stays. The replacement writes the audit event `second_factor_replaced`. Confidence: 85%.
2. **`verify`'s answers at the edge.** The fifth wrong attempt itself answers `too_many_attempts`. A cookie that opens but whose row is gone or past its 10 minutes answers `challenge_expired`. A missing, unopenable or other-browser cookie answers the generic 404. A refused passkey response at the second step answers `wrong_code` and counts as an attempt. Confidence: 85%.
3. **The JSON first-factor answer carries the GET's whole shape: changed.** A password sign-in or an email code that leads to a second step answers with `secondFactor: { step, methods, expiresAt, account }`, built by the same function as the GET, so the two cannot drift apart and no second request is needed. The GET is still what the page asks after a redirect. Confidence: 80%.
4. **`second_factor_changed` also links to the sign-in page: changed.** It tells the person to reset their password if it was not them, so it is as actionable as the removed and backup-code-used notices. Each notice's heading is its subject line. Confidence: 75%.
5. **The backup-code notice's count is fixed when the code is used: changed.** The job carries `n` as an argument (it is not a secret), and the notice is sent even if the factor has been removed by then, because a code was still used. Confidence: 75%.
6. **`evo-auth-server check` with `enabled` off and factors left behind: a `WARNING:` line, and check exits 0.** Turning `enabled` off can be deliberate, and failing the check would block a deploy with no way to acknowledge it except deleting users' factors. The line gives the count and says those factors are not being enforced. Confidence: 70%.
7. `GET /me` leaves `enabledAt` out when there is no authenticator. Confirmed.
8. Set-up during sign-in shows the full address under the QR code: the otpauth label carries it anyway, and the person has passed the first factor. Confirmed.

**What changes:** the pending pair of point 1 is the only new field; the audit event `second_factor_replaced` is added; the JSON first-factor answer takes point 3's shape; the backup-code notice's job carries `n`; `check` prints the `WARNING:` line. No route and no task split changes: points 1, 4 and 5 go into step 3, point 3 into step 4, and point 6 into step 3's command-line part.

## 16. Rulings on the review of step 3

Step 3 (IMP-0111: settings, key, storage, set-up, removal and the notices) is built and merged. Reviewer A, at security size, found nothing to fix and listed four edge cases. The lead fixed one as a plain bug (the command line's removal printed that the person is emailed even when no notice is queued; it now states the condition) and put the other three to the author on 15 November 2026. Where a ruling here differs from sections 1 to 15, this section wins. Points 1 and 3 are built in step 4, which touches the same routes.

1. **The otpauth label never comes out empty, and a refused set-up uses nothing up.** A person with no email account and an empty display name (a generic OpenID provider that sent neither a name nor a login) could not set up an authenticator, and under `required` could never sign in. The label falls back in this order: the email address, the display name, the provider account's login, then the fixed word "account". Not the user id, which means nothing to a person reading their authenticator app. The set-up route builds the URI before the storage call, so a refusal does not use up the confirmation of identity. Check: a user with no address, name or login sets up an authenticator under `required`, and the label reads "account". Confidence: 85%.
2. **A removal notice queued while both email sign-in and two-step sign-in are off is not sent: left as it is.** The email job has no key in that state. The case is rare (factors that exist only because two-step sign-in was on earlier, removed after both settings were turned off), and on Convex no email job is registered in that state anyway. The guides say the removal notice needs email sign-in or two-step sign-in to be on. Confidence: 75%.
3. **Notice rows last 7 days.** The author's words: rows that carry no code and no link, the notices including `password_disabled`, get a 7-day expiry, and the existing sweep removes them; rows carrying a code or link keep their 10 minutes. A notice is not time-sensitive, and running a command while the server is stopped is a documented, normal thing to do. The lead's reading of "no link": no one-time link, since three of the second-factor notices carry the sign-in page's plain address and are notices all the same. Confidence: 75%.

None of these changes a route or the task split.

## 17. Rulings on the reviews of steps 4 and 5

Step 4 (IMP-0112: the second step at sign-in) had its security review: reviewer A fixed nothing and raised four design points. Step 5 (IMP-0113: confirming identity with a code, the `vat` claim and step-up) was handed over with seven choices of its builder's. The lead put eleven points to the author on 15 November 2026, each with a default; the author kept every default and widened point 1's list. Where a ruling here differs from sections 1 to 16, this section wins. Points 1 and 2 are built on step 4's branch before it merges, point 6 on step 5's; points 3 and 11 are step 6's (the screens).

1. **A credential or access change cancels the user's pending sign-ins.** Every operation that ends a user's sessions for a credential or access reason also deletes that user's `signInChallenges` rows in the same operation: a password reset and a password change; a second factor removed (by the person, an admin or the command line) or replaced; a ban; revoke-all, by the person, an admin or the command line; user deletion; and unlinking an account, removing a passkey and an address change, which end only the user's other sessions but still cancel, because a pending sign-in belongs to no session and could be an intruder's. A reset that completes under a pending second step deletes the old rows first, then keeps the challenge it has just made. A later verify on a deleted challenge answers `challenge_expired`. Why: without it, someone who typed the old password just before a reset keeps a live pending sign-in, and under `required`, for a user with no factor yet, could finish it with their own authenticator. Confidence: 85%.
2. **Set-up during sign-in counts the self-service limit.** Wrong codes at set-up confirm stay uncounted (the holder generated that secret, so there is nothing to guess). Start and confirm under a pending cookie count the existing `self_service` limit keyed on the challenge's user, so the storage writes are bounded. No new bucket. Confidence: 80%.
3. **The sign-in screen cancels a pending step before another first factor.** The server stays as built: while a pending cookie that offers a passkey is present, `/passkeys/signin/options` answers the second step's options. Step 6's sign-in screen calls cancel before it starts an ordinary passkey sign-in or any other first factor, and its "Start again" link does the same. Confidence: 75%.
4. **The user's hooks and user event fire at the first factor.** As built: the user row is created or updated at the first factor, so profile writes, `onUserCreated`/`onUserUpdated` and the user-updated webhook slot run there; only the session and sign-in events wait for the second step. The record that says the user event moves to the second step is corrected. Confidence: 80%.
5. **Apps read the confirmation time as `verifiedAt`.** As built: `verifiedAt` (milliseconds, null when never confirmed) on `getAuth`'s signed-in state and on `getEvoIdentity`'s identity; core's `requireRecentVerification` takes either; ages are compared in whole seconds. Confidence: 85%.
6. **The Convex helper with no Evo identity throws `unauthenticated`,** the code the other Convex helper gives a caller with no identity, not `reverification_required`: someone who is signed out is not shown the confirm-identity dialog. Confidence: 85%.
7. **The JSON reverify routes need the caller's refresh cookie.** As built: the passkey, password, emailed-code and second-factor reverify routes check the caller's own refresh cookie before any work, answer 401 `invalid_refresh` without it, and answer `{ done, accessToken, expiresAt }` through a token refresh, so the new token carries the new `vat`. Confidence: 80%.
8. **`POST {basePath}/second-factor/reverify` for a person with no confirmed authenticator answers 404 `not_found`,** and the route uses only the two second-step buckets, not `self_service`. As built. Confidence: 80%.
9. **A new emailed reverify code for a person with an authenticator answers the existing `no_email_account` refusal and sends nothing.** As built; no new error code, and the dialog for such a person never offers the emailed code. Confidence: 80%.
10. **The size figure is 1,142 bytes of custom claims with `vat`,** under the 1,200 budget. The records that say 1,141 are corrected: the base measured 1,125, not 1,124.
11. **`AuthProvider` provides the dialog host.** (The lead's question and the first writing of this point called it `EvoAuthProvider`; the component in `packages/react` is `AuthProvider`, and no other exists.) Step 6 has the provider supply `ReverificationHostContext` and render the existing confirm-identity dialog once, so an app that uses `useReverification` adds no component; the app's title and description are shown as plain text. Confidence: 85%.
12. **"Sign in again" at the shared sign-in server is a fresh sign-in for a two-step user.** Raised by step 5's reviewer and ruled the same day. The hub reruns sign-in through `reverifyStart`, which now refuses a user who has a confirmed authenticator, so a `prompt=login` or too-old `max_age` request for that user goes to a fresh sign-in at the hub, with the hub's own second step (section 13 point 26), and comes back with a newer `auth_time`. As built: a provider rerun alone would skip the second factor the person turned on, and a two-step user with a passkey signs in at the hub with it as a first factor. It does not loop, and a silent request still gets `login_required`. Step 5's branch gains a comment in the hub route saying so and one test: a `prompt=login` request for a two-step user ends in a sign-in that passes the second step and returns a newer `auth_time`. No change to the passkey path. Confidence: 80%.
13. **With `secondFactor.enabled` off, a leftover factor restricts nothing.** Raised by the guides' reviewer and ruled the same day. As first built, a person who still had a confirmed authenticator while the setting was off was refused the password, provider and emailed-code ways of confirming identity (those checks read the factor row and ignored the setting), while `POST {basePath}/second-factor/reverify` answered 404 because the routes are not mounted; so only a passkey could confirm them, and a person without one could not change their password, address or sign-in methods. Ruled: the three weaker ways apply the two-step restriction only while `secondFactor.enabled` is on. With the setting off a password alone signs a person in, so a password alone confirming identity is no weaker, and the product reports this state only as a warning. The factor rows stay, so a person's factor is back in force when the setting is turned on again. The routes stay unmounted, `evo-auth-server check` keeps its `WARNING:` line, and the admin removal route stays unmounted: the command line and the server API's `removeSecondFactor` cover removal, and the guide says so beside the warning line. Check: with the setting off and a confirmed authenticator present, confirming identity succeeds by password, by provider and by emailed code (one test each); with the setting turned back on, all three are refused again. Confidence: 85%.

## 18. Rulings on the review of step 7, the screens

Step 7 (IMP-0115: the screens in React, both examples, the three-browser cases) was built straight into the existing components and reviewed at normal size. Its browser run found a bug in step 4: the proxy's list of auth cookies did not name the pending sign-in's cookie, so the code step failed through either example's proxy; the three security reviews of step 4 missed it because no test went through the proxy. The lead fixed it on main with a proxy test. Reviewer A then fixed four bugs on the branch (the admin toast's layout; two organisation-delete dialogs that sent a person with an authenticator to a provider the server refuses for them; four places that read `GET /me`'s authenticator alone and, with the setting off, offered only the authenticator and backup code, the screens' side of section 17 point 13) and two guide sentences. The lead put six points to the author on 16 November 2026. Where a ruling here differs from sections 1 to 17, this section wins.

1. **When the sign-in screen cancels a pending step.** It cancels before a passkey sign-in, on "Back to sign in" and on "Start again", and not before a password, emailed-code or provider sign-in. Only the passkey options route reads the pending cookie, and a new first factor that reaches a second step replaces the pending row and cookie. Section 17 point 3's "or any other first factor" is replaced by this. Confidence: 85%.
2. **The server is tried first.** "Turn off" opens the turn-off dialog first, and the confirm-identity choices appear inside it only when the server answers 403; set-up, "Replace authenticator" and "New backup codes" likewise open the confirm dialog only on 403. A person who confirmed a moment ago is not asked again. Confidence: 85%.
3. **The builder's copy stands.** "Confirm it's you first. Then you scan a code with your authenticator app." (set-up); "Confirm it's you first. Then you scan a new code with your authenticator app." (replace); "This set-up ran out of time. Start it again."; "Couldn't set up two-step sign-in. Try again."; "Couldn't change two-step sign-in. Try again."; "Couldn't turn off two-step sign-in. Try again."; the singular forms "1 backup code left", "Only 1 backup code left. Make new ones so you can still sign in if you lose your authenticator app." and "Too many tries. Wait 1 minute, then try again."; and `useReverification`'s defaults "Confirm it's you to continue" and "{app} needs a recent confirmation that it's you before this." Confidence: 85%.
4. **The confirm dialog's code form stays locked after a 429 until the dialog is reopened: left for this version and logged.** Reopening unlocks it, and the wait is short. Confidence: 80%.
5. **Focus returns to the control that opened a dialog: fixed on step 7's branch before merge.** The set-up, replace and new-codes confirm dialogs returned focus to a ref only "Turn off" set. Each dialog sets the return ref from the control that opened it. Confidence: 85%.
6. **REQ-0190's states B7 and B7b have no screenshot yet,** because neither example has an app action that asks for a recent confirmation. The merge is not held for it: gap 4's first step (IMP-0117) adds one such action to an example's protected page and takes the two shots. Until then the records list B7 and B7b as open, not done. Confidence: 80%.

One rule for later work, from the proxy miss: any new cookie gets a proxy test in the same change.

The mockup-first steps of sections 10 and 12 no longer apply: the owner ruled on 15 November 2026 that new screens, states and entries in the approved look are built straight into the existing components and shown as screenshots of the built screen (`AGENTS.md`). The drawn mockups for REQ-0189 and REQ-0190 stay as reference.
