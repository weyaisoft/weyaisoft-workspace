# Evo Auth spec: review 17 (2026-11-15)

The spec author's design for gap 4 of stage 1 of `.design/competitor-gap-list.md`, passkey sign-up and autofill, asked for by the lead while the last steps of gap 3 (review 16) were being built. Review 15 section 4 gave it one line; this is the full design. It differs in form from review 16 in three ways the lead asked for, because review 16 needed thirteen rulings after code was written and gave nothing usable until its last step: the build order is in usable slices (each step delivers a back-end piece with the screen that uses it); there is no mockup step (the screens are states in the approved look, so every state and string is given here word for word); and section 9 walks every change of state before the build order. A reviewer reads this design as an attacker and as an operator before anything is built, and the author's rulings on its questions are added as later sections; a later section wins. Each section carries the author's confidence.

## 1. What it is

- **Passkey sign-up.** A new person signs up with an email address and a passkey, and never sets a password.
  - The address is proved by a code (or link) first.
  - The account is created only in the same operation that stores the passkey, so a half-finished sign-up never leaves an account behind.
- **Autofill.** On the sign-in card's email field, the browser offers the person's saved passkeys in its own autocomplete dropdown (WebAuthn's conditional mediation). Picking one signs them in. The existing "Sign in with a passkey" button stays.
- **Where it sits:** core's passkey and email modules, the sign-up and sign-in cards, both examples.

Confidence: 80%.

## 2. Settings

- **`passkeys.signUp`, a boolean defaulting to false.** `validateConfig` refuses it unless all of these hold:
  - `passkeys.enabled` is on;
  - `emailAuth.signUp` is on, so one switch still stops every kind of sign-up;
  - `email.sender` is set;
  - at least one of `emailAuth.code`, `emailAuth.link` or `emailAuth.password` is on, so every passkey-made account has a way back by email if the passkey is lost. With password only, the way back is a reset, which creates the first password.
- **On Convex,** `registerRoutes` refuses without `emailJob` while `passkeys.signUp` is on, and names it among the flags.
- **publicConfig** gains `passkeySignUp: boolean`, always present. Older React ignores it.
- Autofill has no setting. It runs whenever publicConfig's `passkeys` is true and the browser supports it.

Confidence: 80%.

## 3. Storage

- **`emailChallenges`:**
  - new purpose `sign_up_passkey`;
  - new optional fields `verifiedAt`, set when the code is right, and `userHandle`, 16 random bytes in base64url, made at that moment and kept for the ceremony and any retry.
- **`users`:** new optional `passkeyUserHandle`.
  - Every later registration uses it as WebAuthn's `user.id`, so all of a person's passkeys show as one account in a passkey manager.
  - Sign-in, reverification and the second step compare the response's `userHandle` with the owner's `passkeyUserHandle`, falling back to the owner's `_id`. Existing users don't have one, so nothing changes for them.
- **SQLite** moves to schema version 8. Convex gains the optional fields and the purpose.
- The contract suite covers all three adapters.

Confidence: 75%. The user handle is the part a reviewer should press.

## 4. Routes and answers

All POST, fixed paths, mounted only while `passkeys.signUp` is on.

- **`/passkeys/sign-up/start`, with `{ email }`.** This uses the gap 2 job pattern: the same work for every address, no account lookup.
  1. Count `email_send` (client), `email_recipient` (address) and `email_sign_up` (client).
  2. Void every earlier `sign_up_passkey` row for that address, verified or not, in any browser.
  3. Insert the row with its binding.
  4. Schedule the job with the row id, set the email cookie, and answer `{ sent: true }`.

  The job sends one of two things:
  - an address with an email account gets `existing_account_notice`;
  - otherwise, the `sign_up` message ("Your {app} sign-up code"). It always carries a code, plus a link while `emailAuth.link` is on.

  A full limit answers 429 `rate_limited` with `Retry-After`.
- **`/passkeys/sign-up/options`, with `{ code }`, `{ linkToken }` or `{}`.** It checks things in this order:
  1. the binding;
  2. that the row is live;
  3. the code or link, where wrong attempts count toward the row's 5.

  On the first correct proof, one storage operation sets `verifiedAt`, makes `userHandle`, removes both hashes, and moves `expiresAt` to 10 minutes from then.

  `{}` is accepted only on a row that's already verified, which is how a retry gets fresh options after a cancelled prompt.

  The answer is the registration options:
  - `user.id` is the handle, `user.name` the address, `user.displayName` the address's local part;
  - resident key and user verification required, attestation none, ES256 and RS256, an empty `excludeCredentials`;
  - the passkey cookie is set with purpose `sign_up`, bound to the row id.

  Refusals use 400 `invalid_request` with reasons `wrong_code`, `challenge_expired` or `too_many_attempts`, the same as the second step's answers. A missing or other-browser email cookie gets the generic 404.
- **`/passkeys/sign-up/verify`, with `{ name, credential }`.** It opens both cookies and checks the row is verified and live, then runs `verifyRegistration`: rp ID hash, origin, user verification, the credential id compared with `rawId`, at most 1023 bytes. One storage operation then:
  1. re-checks the row;
  2. creates the user (display name from the local part, `passkeyUserHandle` set), the verified email account, the passkey row and the session;
  3. deletes the row.

  The answer is the ordinary sign-in answer, and both cookies are cleared. Refusals:
  - `passkey_failed`: the ceremony didn't check out. It counts toward the row's attempts.
  - `challenge_expired`.
  - `address_taken`: the accounts unique index refused the insert because the address got an account meanwhile. Saying so is safe: the person has already proved the mailbox.
  - `passkey_name`.
- **Changes to existing routes:**
  - The add-passkey options use `user.id` = the owner's handle.
  - `/passkeys/signin/options` answers second-step options only when the pending cookie's row is live. Otherwise it clears that cookie and answers ordinary options. This keeps autofill from being caught by a stale pending cookie.

Confidence: 80%.

## 5. Events

- On completion: `sign_up`, `passkey_added` and `sign_in` in the auth events, and the `user.created` webhook through `onUserCreated`.
- Nothing is recorded at start or options.

Confidence: 85%.

## 6. Screens and every string

Built straight into the existing components, in the approved look. Where an existing string says the same thing, the existing one wins.

**Sign-up card (`signUp.tsx`), while `passkeySignUp` is true**

- **S1, the address.**
  - Title: "Create an account".
  - Lede, with password sign-up also on: "Sign up for {app} with your email address." (no app name: "Sign up with your email address.").
  - Lede, passkey only: "Sign up for {app} with your email address and a passkey." (no app name: "Sign up with your email address and a passkey.").
  - Field: "Email address". Button: "Continue with a passkey".
  - Hint: "A passkey lets you sign in with your fingerprint, face or screen lock. There's no password to remember."
  - With password sign-up on, a link "Use a password instead" opens the existing password state, and that state gains a link "Use a passkey instead". The address is kept either way.
- **S2, code sent.**
  - Title: "Check your email".
  - Body: "We sent a code to {address}. Enter it to continue creating your account. It works for 10 minutes."
  - With `emailAuth.link` on: "The email also holds a link. Opening it in this browser works too."
  - Field: "Code". Button: "Continue". Links: "Send a new code", "Use a different address".
  - Inline refusals:
    - wrong code: "That code isn't right. Check it and try again.";
    - expired: "That code has expired. Send a new one.";
    - too many attempts: "Too many wrong tries. Send a new code.";
    - rate-limited: "Too many requests. Wait {n} minutes, then try again."
- **S3, name the passkey.**
  - Title: "Create your passkey".
  - Body: "Your address is confirmed. Name your passkey, then your browser asks you to create it."
  - Field: "Name your new passkey", defaulting to "Passkey on {system}" ("Passkey" when the system can't be read). Hint: "Only you see this name."
  - Button: "Create passkey". Link: "Use a different address".
- **S4, waiting:** "Waiting for your passkey…" with "Your browser is asking for your passkey. Use your fingerprint, face or screen lock to continue."
- **A cancelled prompt** (`NotAllowedError`) returns quietly to S3, which gets fresh options with `{}`.
- **S3's refusals:**
  - generic: "Couldn't create your passkey. Try again.";
  - `address_taken`: "This address already has an account." with "Sign in instead";
  - expired: "This sign-up has expired." with "Start again", back to S1.
- **Done:** go to the redirect. There's no extra screen.

**The link landing** (existing `evo_email_link` handling), for a `sign_up_passkey` link:

- Title: "Finish creating your account".
- Body: "Continue to confirm {address} and create your passkey." The address comes from localStorage, as now; when it's missing: "Continue to confirm your address and create your passkey."
- Button: "Continue", which posts the link token to options and opens S3 in this tab.
- In another browser, the existing other-browser message.

**Sign-in card autofill:** no new strings. The email field's `autocomplete` becomes `"email webauthn"`. A failure shows the existing "Couldn't sign you in with a passkey. Try again, or use another way to sign in."

**Profile and admin:** no new strings. The new passkey is listed as usual.

**Emails:** no new type. It reuses `sign_up` and `existing_account_notice`.

Confidence: 75%.

## 7. Autofill's behaviour

- **When it starts:** when the email field mounts, if publicConfig's `passkeys` is true, `PublicKeyCredential.isConditionalMediationAvailable()` resolves true, and the card isn't showing a second step. It then calls signin options and `navigator.credentials.get({ mediation: "conditional" })`.
- **Refreshing:** the challenge cookie lasts 120 s, so the hook aborts and restarts the request every 110 s, only while the tab is visible. Options writes nothing and counts no bucket, so a refresh costs only a request.
- **One request at a time:** the "Sign in with a passkey" button, starting any other way to sign in, and unmounting the card each abort it first.
- **Picking a passkey** posts to the existing signin verify, with the same limits and refusals. After a refusal, autofill restarts.
- **Where it isn't:** the hub's chooser page (it has no script). The hub's own React sign-in page gets it.

Confidence: 75%.

## 8. Limits

- `start`: `email_send`, `email_recipient` and `email_sign_up`, the existing buckets with their existing figures.
- Code or link: 5 attempts per row. A registration that fails `verify` counts toward the same 5.
- Autofill: the existing signin verify buckets.
- No new bucket.

Confidence: 85%.

## 9. State-change walk

What it holds: the `sign_up_passkey` row (unverified, then verified with its handle), the email cookie, the passkey cookie, the queued job, the user's `passkeyUserHandle`, and the page's open autofill request with its signin cookie.

- **`passkeys.signUp` off after on:** the routes unmount. Rows in progress can't complete and the sweep removes them. Accounts already made are ordinary users. Turning it back on carries nothing over.
- **`passkeys.enabled` off:** `passkeys.signUp` can't stay on (config refuses). Passkey-made users sign in by their email way back, which the config rule guaranteed while sign-up was on. If the operator later turns every email method off too, those users are locked out. That's the same for any passkey-only person today, and the guide says so.
- **`emailAuth.signUp` off:** config refuses `passkeys.signUp`, so all sign-up stops together.
- **`emailAuth.code`/`link`/`password`:**
  - the message always carries a code, and a link only while `link` is on;
  - turning all three off with `passkeys.signUp` on is refused;
  - turning them off later with sign-up off: see `passkeys.enabled` above.
- **`secondFactor.enabled` or `required`:** sign-up by passkey creates the session directly, because a passkey sign-in needs no second step and a passkey satisfies `required`. A later sign-in by code offers the passkey at the second step.
- **The person's credentials change during a half-finished sign-up:** nothing, because no user exists yet.
  - If another user's address change or sign-up takes the address first, the unique index refuses this one with `address_taken`.
  - After completion, the usual rules apply. Removing the passkey is allowed, because the email account counts as a way in (`leavesAWayIn`), and the config rule guarantees it works.
- **Admin ban, delete or end every session:** nothing pending belongs to a user.
  - Deleting a user removes their handle and passkeys. A synced passkey left on their device then gets the generic refusal. Telling the device is out, by the earlier ruling.
  - A later sign-up with the same address gets a new handle.
- **The same address twice at once:** the second `start` voids the first, in any browser. If both reach `verify` anyway, the unique index lets one through and the other gets `address_taken`. A password sign-up racing a passkey sign-up behaves the same way.
- **The address already has an account:**
  - an email account: the notice is sent instead of a code, and `start`'s answer is identical;
  - only a provider account with the same address: a separate user is created, by the email rule, as with code sign-up today.
- **Expiry:**
  - an expired row answers `challenge_expired`, and the card offers "Send a new code";
  - an expired passkey cookie fails `verify`, and the card gets fresh options with `{}` on the still-verified row.
- **Used in another browser:** the binding refuses before any code counts, and the link landing shows the other-browser message.
- **A stale pending second-step cookie beside autofill:** options ignores it and clears it (section 4's change).
- **The hub:** passkey sign-up works at the hub's own page like any app. Client apps see nothing new, and the chooser keeps its plain link.

## 10. What stays out

- **Passkey accounts with no email address:** no way back if the passkey is lost.
- **Sign-up without proving the address:** squatting someone else's address.
- **Autofill on the sign-up card:** nothing to fill there.
- **Autofill on the hub's chooser:** the page has no script.
- **An "add a passkey" prompt after other sign-ins:** a separate feature, not in gap 4.
- **Telling devices about deleted passkeys:** ruled out earlier.
- **Attestation:** ruled out earlier.

## 11. Build order

1. **Passkey sign-up, end to end.**
   - **Scope:** config and publicConfig; the storage fields and SQLite version 8; the handle change in sign-in, reverify, the second step and add-passkey options; the three routes and the job's message choice; the Convex `registerRoutes` refusal; the sign-up card S1 to S4 and the link landing; both examples with it on; docs (configuration, the guides' sign-up page).
   - **Usable result:** sign up with an address and a passkey in either example, then sign in with that passkey.
   - **Review:** security.
   - **Checks:**
     - contract cases on all three adapters;
     - the same storage calls for a known and an unknown address at `start`;
     - two starts for one address: only the second works;
     - two verifies at once: one user;
     - a wrong code from another browser doesn't use up attempts;
     - the handle is used in later registrations and checked at sign-in;
     - an existing user's passkey still signs in with `_id` as the handle;
     - three-browser runs in the VM with Playwright's credentials API;
     - screenshots of S1 to S4 and the landing, light and dark.
2. **Autofill.**
   - **Scope:** the hook on the sign-in card's email field in both examples, the options route ignoring a stale pending cookie, and docs.
   - **Review:** normal.
   - **Checks:**
     - first, whether Playwright 1.65's credentials API answers `isConditionalMediationAvailable` and a conditional `get`. If it does, a three-browser run in the VM. If not, a unit test of the hook against a stubbed `navigator.credentials`, with an injected clock for the refresh and abort cases, plus a by-hand check for the owner in a real browser with Windows Hello.
     - one test of the stale-pending-cookie case.

No spike step: the only unknown, Playwright's conditional mediation, is step 2's first check, and its answer changes only how that step is tested.

Complexity: Medium · Confidence: 75%. What holds it down is the user-handle change touching sign-in paths already built, and whether autofill can be tested in the browser suite. The author's recommendation: the reviewer presses hardest on sections 3 and 4, the user handle and the account created only at `verify`, the two choices that differ from anything already built.
