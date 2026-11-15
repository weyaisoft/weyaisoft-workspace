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

## 12. Rulings on the design attack, before any build

A reviewer agent read sections 1 to 11 against the code on `main` as an attacker, an operator and a builder, before anything was built, and found 19 points: 2 holes, 6 lock-outs or losses, 11 gaps. The lead put all 19 to the author on 15 November 2026, each with the reviewer's proposed ruling; the author ruled every one as proposed, with additions on points 1, 2, 8 and 18, and said that section 3's encoding and section 9's deletion line were wrong as first written. Where a ruling here differs from sections 1 to 11, this section wins.

**Holes**

1. **Every answer from options is the same whether or not the address has an account.** As first designed, the job's claim deleted a `sign_up_passkey` row whose address already had an email account, so a wrong code answered `wrong_code` for an unknown address and `challenge_expired` or 404 for a known one. Ruled: for `sign_up_passkey` the job sends `existing_account_notice` but keeps the row, with no hashes and with a new field `noticedAt` set so a rerun does not resend; every code then counts as wrong and the fifth deletes the row, exactly as for an address with no account. A banned or deleted owner gets nothing sent, as `sign_up` does now, and the row is kept the same way. `{}` on a row that is not verified answers `wrong_code` without counting, on both paths. Step 1's first test: a known and an unknown address, five wrong codes each, with identical answers and storage calls. Confidence: 85%.
2. **Someone at an unattended browser at S3 can create the account with their own passkey: accepted, and listed with section 10.** It is no worse than leaving any sign-up unattended. A verified row lives 5 minutes, not 10: enough for S3, because point 7 fetches fresh options right before `create()`. Confidence: 80%.

**Lock-outs and losses**

3. **The handle is text.** It is the 22-character base64url text of 16 random bytes, stored as that text, sent through the registration options as the UTF-8 bytes of the text exactly as an id is today, and compared as text. Sent as 16 raw bytes it would almost never be valid UTF-8, and `readUserHandle` would refuse every sign-in, confirmation and second step with a sign-up passkey. Confidence: 90%.
4. **The expected handle is `passkeyUserHandle ?? _id`.** `passkeyUserHandle` is written only by passkey sign-up's verify and is never added or changed afterwards, so an existing user's older passkeys keep matching. A handle equal to anything else gets the generic refusal. No handle at all is still refused at sign-in and still accepted at confirming identity and the second step, as now. Confidence: 90%.
5. **Autofill's options request carries `{ conditional: true }`.** For it `/passkeys/signin/options` always gives ordinary sign-in options and leaves the pending second-step cookie alone, so a person who reloads the sign-in page during a second step is not handed the second step's options, and a second step in another tab is not cancelled. Confidence: 85%.
6. **When autofill restarts.** When the tab becomes visible again; when the field gains focus if the request is older than about 90 seconds; quietly after a refusal. The timed refresh is skipped while the field has focus, so it does not close an open prompt. The by-hand check in a real browser covers the assumption that an abort closes an open prompt. Confidence: 70%.
7. **S3 does not run on the challenge clock.** "Create passkey" always fetches fresh options with `{}` immediately before `create()`. A missing, expired or foreign passkey cookie at verify is not counted as an attempt. The card checks the name with the existing `isPasskeyName` rule before asking for options, so a refused name never leaves an orphan passkey on the device. The row's attempts go back to 0 when the code is accepted. Confidence: 85%.
8. **The emailed link has its own way in.** A `sign_up_passkey` link uses the query parameter `evo_passkey_sign_up`. `SignIn` shows the landing and posts `{ token }` (the member's name on the existing link route, not `linkToken`) to options. Options finds the row by the link's hash; a missing or other-browser email cookie gets 400 with reason `email_other_browser` and nothing is counted, which tells the link's holder only what the link already tells them. S3 then renders through the sign-up card `SignIn` already embeds. Confidence: 80%.

**Gaps**

9. **The way into passkey-only sign-up.** `SignUp` renders, and the sign-in card's "Create an account" shows, while `(password || passkeySignUp) && signUp`; a missing `passkeySignUp` reads as false.
10. **Verify makes no second-step decision.** It creates the user, the email account and the passkey, runs `onUserCreated`, then starts the signed-in session directly, and counts no `sign_in_account`, as passkey sign-in already does. Reusing `signInWithProfile` would send a new person under `secondFactor.required` to authenticator set-up before the passkey row exists.
11. **The job's claim answers none for a row with `verifiedAt` set,** so a rerun after a host crash does not email a second code to a row whose hashes were removed.
12. **Verified-row rules.** On a verified row a code or link with a matching binding is treated as `{}` (a double submit, the link opened twice). Verify requires the passkey cookie and the email cookie to name the same row. `sign_up` is added to the passkey cookie's purposes, bound to the row id.
13. **A duplicate is an answer, not a crash.** The operation reads the email account and the credential hash before inserting, as add-passkey and email sign-in do: an existing account answers `address_taken`, an existing credential `passkey_exists` (the existing reason). Neither is counted. A unique-index refusal would throw and answer 503.
14. **`email_sign_up` is counted first,** before `email_send` and `email_recipient`, the order password sign-up uses; the bucket's description is updated to cover passkey sign-up.
15. **Deletion clears the handle.** `passkeyUserHandle` is added to what deleting a user clears and to the anonymised check; deletion keeps the users row, so section 9's sentence was wrong as written.
16. **Autofill runs only where the email field already exists** (an email sign-in method is on). No field is added for it.
17. **Step 1 starts after the two-step sign-in screens merge,** since it builds on the sign-in card's second step and the button's cancel-first behaviour.
18. **Names.** Storage operations `verifyPasskeySignUp` (the code or link proof that sets `verifiedAt`), `readPasskeySignUp` (verify's read of the row) and `completePasskeySignUp`. Pipeline kind `passkey_sign_up`. Fields `verifiedAt`, `userHandle` and `noticedAt` on `emailChallenges` and `passkeyUserHandle` on `users`, in the Convex validators and the SQLite adapter.
19. **The link landing's dead, used or expired link** shows the existing link page's dead-link wording.

**Build order:** the same two steps. Step 1 starts after the screens branch merges, at security review. Step 2 moves to security review, because point 5 changes how the options route answers beside a pending second step.

What the reviewer could not check: that browsers offer passkeys on a field with `autocomplete="email webauthn"` (the WebAuthn spec says only that the token goes on a form field); that an abort closes an open prompt in each browser (point 6's by-hand check); Playwright and conditional mediation (step 2's first check).

## 13. The readings of records pass 38, confirmed

Records pass 38 wrote this review into the planning records (BRN-0106, REQ-0193 to REQ-0199, ARC-0125 to ARC-0133, IMP-0117 and IMP-0118, TST-0199 to TST-0209) and took a reading in twelve places where an implementor would otherwise have had to guess. The lead put them to the author on 15 November 2026, before any build; the author confirmed all twelve as read, with one note on point 2. Confidence: 85%.

1. Refusals of the three new routes are reason values on a 400 `invalid_request`; `passkey_failed` and `address_taken` are the two new reasons.
2. A missing, expired or foreign passkey cookie at verify answers `passkey_failed` without counting. The author's note: after an uncounted `passkey_failed` the card fetches fresh options with `{}` once and tries again, and shows "Couldn't create your passkey. Try again." only if that also fails; an expired passkey cookie is the usual cause and should not cost the person a step.
3. A missing email cookie at verify answers the generic 404.
4. Section 4's rule for `/passkeys/signin/options` without `{ conditional: true }` (second-step options only when the pending cookie's row is live; otherwise clear the cookie and answer ordinary options) stands beside section 12 point 5's, and the route refuses any other body member.
5. The handle is made in the route and passed in to `verifyPasskeySignUp`, not made inside storage.
6. A registration that fails verification counts toward the row's 5 through the same write a wrong code makes.
7. A new user's passkey at sign-up sends no separate `user.updated`; `user.created` is the only webhook event.
8. `email_sign_up`'s description says it counts sign-ups by password and by passkey, and the bucket exists while `emailAuth.signUp` is on with `emailAuth.password` or `passkeys.signUp`.
9. S2's expired and too-many-attempts lines reuse the existing code step's strings where those say the same thing.
10. A name the card's check refuses shows the profile's existing `passkeyNameRefused` line.
11. `passkey_exists` at verify shows S3's generic refusal.
12. One owner's check (TST-0209, a real browser with Windows Hello) covers both section 11's fallback and section 12 point 6's assumption that an abort closes an open prompt, and is run in either case.
