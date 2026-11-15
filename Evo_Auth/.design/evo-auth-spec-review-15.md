# Evo Auth spec: review 15 (2026-11-14)

The spec author's design for the first gaps of stage 1 of `.design/competitor-gap-list.md`, asked for by the lead after the owner's direction of 14 November 2026 that Evo Auth is to compete with the established sign-in products and earn money (`decisions.json`). Features the spec left out of version 1 are no longer out for that reason; each is designed here before it is built.

The author numbered these rulings 15.1 to 15.4. They are sections 1 to 4 here, so that "review 15 section 2" cannot be mistaken for review 14's section 15.2. Gap numbers are the gap list's. Gap 2 is built before gap 1, because sign-up verification and password reset both send email; gap 5 is independent.

Sources the author read: the OWASP Password Storage Cheat Sheet, NIST SP 800-63B-4, and the discovery documents of Microsoft, Apple, GitLab, Slack, Twitch and LinkedIn.

## 1. Gap 2: email sending, one-time codes and magic links

### The sending interface

**Ruling:** the app supplies the sender, and core never sends mail itself.

- **The config.** `email: { sender, templates? }`.
- **What the sender is.** `sender(message): Promise<void>`. Any mail account or API key lives in the sender's own closure, never in core.
- **On Convex,** `sender` is one of the app's actions, which the HTTP action runs with `ctx.runAction`. That's the same pattern as the invitation hook in section 13.
- **When it runs.** Always after the operation commits. A failure is logged as `email.send_failed`, and the route still gives its normal answer, so a failure can't be used to tell which addresses have accounts.
- **The message.** `{ type, to, subject, text, html, code?, url?, expiresAt }`. The type is one of `sign_in`, `sign_up`, `verify_address`, `reset_password`, `existing_account_notice` or `invitation`.
- **A built-in sender, when one is built.** It ships in its own package, such as `@evo-auth/email` with `smtp()` and an API sender, each returning a `sender`. A hosted service passes its own sender object. Core imports none of them.
- **Testing.** `memorySender()` in `@evo-auth/core/testing` captures messages. The example apps get a development-only mailbox page, so the three-browser suite can read codes with no mail account.

### Content rules

- Core writes each message from built-in templates. `templates[type]` may override the subject, text and HTML.
- Every message has a plain-text part.
- Display names are escaped. Links point only to the app's own `signInUrl`, or to the invitation page for invitations.
- There are no tracking pixels and no images from other sites.
- The code never goes in the subject line, so it doesn't show on a locked screen.
- A message never contains a password, and never says whether an address has an account, apart from the notice sent to that address itself.

### Codes and links

- **One message carries both:** a 6-digit code and a link.
- **Lifetime and use:** 10 minutes, single use, and 5 wrong guesses void the challenge.
- **Storage.** Both are stored only as HMAC hashes, keyed by HKDF from `EVO_AUTH_SECRET` with their own label. A plain hash of a 6-digit code could be reversed in moments from a stolen database.
- **Same browser.** The challenge is bound to a sealed `__Host-evo_email` cookie in the browser that asked. The code is typed there, and the link completes only there.
  - Opened in another browser, the link page says to open it where you asked, or type the code there. It signs nobody in.
  - Opening the link shows a button, and only the button's POST completes it. Mail scanners that pre-fetch links then can't use them up.
- **Address in the link.** The link goes to the app's page with `?evo_email_link=` and the token. The token travels only in POST bodies afterwards and is removed from the address bar, as with invitations.
- **What completing does.** A sign-in code or link creates a session exactly as a provider sign-in does: new session id, the replaced session revoked, `sign_in` recorded. A verify code marks the address verified for the flow that asked.

### Invitations

Yes, an invitation may now be sent to an address. It's delivery only. Acceptance stays a bearer link plus sign-in, never matched or bound to the address, so the email rule holds. Sending counts against the email limits.

### Limits

New buckets:
- `email_send` per client address: 10 an hour;
- `email_recipient` per normalised address: 5 an hour, which stops mail-bombing;
- per challenge: 5 code attempts.

### What stays out

SMS; a built-in sender in core; tracking; links that work in any browser; codes longer than 10 minutes.

### NIST note

NIST 800-63B-4 says "Email SHALL NOT be used for out-of-band authentication", and only exempts confirmation and recovery codes. Signing in by email code is therefore not NIST-grade. It's still offered because 17 of 23 competitors do, and anyone with the mailbox can already reset a password. The docs should say so plainly.

**The check**
- `memorySender` tests on all adapters.
- Three-browser: code sign-in, link sign-in after the button press, the other-browser message, reuse refused, expiry refused, five wrong codes void the challenge.
- No table, log line, event or job argument holds a code, link token or URL.
- The recipient bucket trips.
- An unknown and a known address get the same answer. Assert the same code path runs, never timing.

**Review size:** security. Confidence: 80%.

## 2. Gap 1: email and password

### Where it sits

Its own module beside passkeys, not a Provider: it isn't OAuth. In the UI it shows as one more way in.

The config is `emailAuth: { password, code, link, signUp }`, all booleans, plus `password: { minLength, breachCheck }`. It needs `email.sender`. publicConfig gains `emailAuth` (the booleans only); the tolerant reader from IMP-0081 covers older packages.

### One account per address

- A verified address is an `accounts` row with provider `email` and providerUserId set to the normalised address. Codes, links and the password all sign in to that same account.
- **Normalising:** trim, NFC, lower-case. No dot or plus removal.
- **The email rule stands.** A user is found only by that row (provider plus providerUserId), exactly like any provider. A GitHub account and an email account with the same address stay separate users unless a signed-in user links them explicitly with reverification. Linking by email is the hole class most competitors have shipped, and nothing about passwords changes that.
- **No account until the address is verified.** Sign-up stores a pending challenge holding the address and the password's hash. The user, account, password and session are created only when the code or link is verified. That stops anyone squatting an address they don't own.

### Password hashing

- **Scheme:** PBKDF2-HMAC-SHA256 with 600,000 iterations, OWASP's figure, a 16-byte random salt and a 32-byte output, through WebCrypto `deriveBits`.
- **Why PBKDF2:** Argon2id and scrypt aren't in WebCrypto. Using them would mean either a dependency or crypto written by hand, and PBKDF2 is the one acceptable scheme native in Convex, Node and browsers alike. OWASP lists it for exactly this case.
- **Pepper.** A post-hash HMAC-SHA256 over the PBKDF2 output, keyed by its own variable, `EVO_AUTH_PASSWORD_PEPPER`.
  - `evo-auth init` and `evo-auth-server init` generate it, and it's required when passwords are on. NIST says the secret key should be "stored separately from the hashed passwords".
  - It isn't derived from `EVO_AUTH_SECRET`, because that secret can be replaced and has no previous value. Deriving the pepper from it would force every password to be reset.
  - If the pepper leaks, replacing it means every user resets their password. The docs should say so.
- **Format.** A self-describing string, for example `$evo-pbkdf2-sha256$i=600000$p=1$<salt>$<hash>`. A sign-in that verifies against older parameters rehashes in the same operation. The verifier dispatches on the prefix, so gap 10's import can add other schemes when it is built.
- **Where hashing runs.** In the HTTP action or the server's handler, never in a Convex mutation. Only the finished hash crosses into storage.

### Password rules

- **Minimum 15 characters by default, configurable down to 8.** NIST 800-63B-4 requires 15 for a password that is the only factor, and allows 8 when it's one of several. An app turning on a second factor (gap 3) may lower it.
- Maximum 128. Each Unicode code point counts as one character.
- No composition rules, and no forced expiry.
- **Breached-password check:** Have I Been Pwned's Pwned Passwords range API.
  - Only the first 5 hex characters of the SHA-1 go out, with padding requested.
  - It's on by default. `breachCheck: false` turns it off.
  - When the API is unreachable, the check is skipped and `password.breach_check_unavailable` logged. The service needs no account. A refused password says why, as NIST requires.

### Throttling and lockout

- Bucket `password_sign_in_account`: 10 failures per 15 minutes per account.
- Bucket `password_sign_in_address`: 30 per 15 minutes per client address.
- After 100 consecutive failures, the password is disabled until reset by email. NIST sets 100 as the ceiling. It's slow to reach through the account bucket, so it can't easily be used to lock someone out.
- Sign-up: 10 an hour per client address.

### Enumeration protection

- **Sign-in.** An unknown address and a wrong password give the same `invalid_credentials`. An unknown address runs PBKDF2 against a fixed dummy hash, so the work done is the same.
- **Sign-up and reset requests** always answer "we've sent an email if…". An existing address gets the `existing_account_notice` instead of a code.
- **Adding an address to a signed-in account** says the address belongs to someone else only after the code proves the person controls the mailbox.

### Storage

Kept in step across the three adapters by the contract suite. SQLite moves to the next schema version.
- **`passwords`:** `userId`, `accountId`, `hash`, `failedCount`, `disabledAt?`, `updatedAt`. Index `by_accountId` (unique). It's kept apart from `accounts`, so account views, webhooks and the admin page never carry a hash.
- **`emailChallenges`:** `purpose` (sign_in, sign_up, verify_address, reset_password), `emailLower`, `userId?`, `codeHash`, `linkHash`, `attempts`, `binding` (the cookie's challenge id), `pendingPasswordHash?`, `expiresAt`.
  - Indexes: `by_linkHash` (unique), `by_emailLower` and `by_expiresAt`.
  - A sweep removes expired rows.
- **Operations:** the flows below, all inside one transaction each, with the existing session issue and revoke code reused.

### Routes

All POST, fixed paths and ids in the body, per section 7:
- `/email/sign-up`
- `/email/sign-in/password`
- `/email/sign-in/code`, which sends the code and link
- `/email/verify`, for a code
- `/email/verify-link`
- `/email/reset/request`
- `/email/reset/complete`
- `/email/password/change`, signed in, with reverification
- `/email/add`, signed in, with reverification, and its verify
- removing the address goes through the existing unlink, with the last-method rule

On reset and on password change, every other session of the user ends, by the section 16.2 rule. The reset also signs in the browser that completed it.

### Audit events

`sign_up`, `password_set`, `password_changed`, `password_reset`, `password_disabled`, plus `account_linked` and `account_unlinked` with provider `email`. A password change fires no webhook, since the password isn't in the payload.

### React

- `SignIn` gains an email field, then a password or code step, and "Forgot password?".
- A new `SignUp` component.
- The email-link landing is handled by `SignIn` when it reads `evo_email_link`.
- `UserProfile` gets "Email addresses" (add, remove) and "Password" (set, change) sections.
- The admin user page shows the email account, and whether a password is set and disabled.
- All of these need mockups first.

### What stays out

- Linking by email.
- Composition rules and periodic expiry.
- Security questions.
- Lockout without a reset route.
- Plain-text or reversible storage.
- Bot checks, which are gap 20.

**The check**
- Spike first: PBKDF2-SHA256 at 600,000 iterations in a Convex HTTP action and on Node, timed, and a fetch to Pwned Passwords from a Convex action. If Convex is too slow or lacks PBKDF2, tell me before building.
- Then, on all adapters:
  - sign-up, then the code, then signed in;
  - an existing address gets the notice and the same answer;
  - unknown address and wrong password give the same answer, with the dummy hash run;
  - 10 failures trip the bucket, and 100 disable the password;
  - reset ends other sessions;
  - a breached password is refused through a fake range API, and an unreachable API lets it through with the log;
  - raising the iteration count rehashes on the next sign-in;
  - no hash appears in any account view, webhook, log or event.
- Three-browser: sign-up, sign-in, reset, add an address.

**Review size:** security. Confidence: 75%. What holds it down: PBKDF2's speed on Convex is unmeasured, and whether a 15-character minimum puts users off.

## 3. Gap 5: named sign-in providers

### The first ten, as you proposed

Auth details come from each provider's discovery document, which I read this session where one exists. Those marked "confirm" have no discovery document, and the task confirms them from the provider's own docs.

| Preset | Kind | What it needs |
|---|---|---|
| `microsoft()` | oidc | Issuer `https://login.microsoftonline.com/{tenantid}/v2.0` is a template. Option `tenant`: `common` by default, `organizations`, `consumers` or a tenant id. `iss` must equal the template with the token's `tid`. Its `email` claim is unverified, so it's always stored as not verified. |
| `apple()` | oidc | `client_secret_post` only. The client secret is an ES256 JWT built per exchange from a team key: `EVO_AUTH_APPLE_PRIVATE_KEY`, plus team id and key id options. Asking for name or email forces `response_mode=form_post`. Apple sends the name only on the first sign-in. |
| `gitlab()` | oidc | Issuer `https://gitlab.com`. Option `issuer` for self-hosted GitLab. |
| `slack()` | oidc | Issuer `https://slack.com`. Its discovery lists only `sub`, `auth_time` and `iss` as claims, so profile fields need confirming. |
| `twitch()` | oidc | `client_secret_post` only. Claims are requested through the `claims` authorize parameter. |
| `linkedin()` | oidc | Issuer `https://www.linkedin.com/oauth`. Its discovery names no token auth method: confirm. |
| `discord()` | oauth2 | Profile from `/users/@me`. The avatar URL is built from the id and avatar hash: confirm. |
| `facebook()` | oauth2 | Profile from Graph `/me?fields=id,name,email,picture`: confirm. Its OIDC is iOS-only. |
| `x()` | oauth2 | PKCE, profile from `/2/users/me`. Email isn't requested: confirm. |
| `spotify()` | oauth2 | Profile from `/v1/me`: confirm. |

### What the machinery lacks, built once before the presets

1. **`tokenAuth: "post"`** (`client_secret_post`) on `oidc()` and `oauth2()`. Today `oidc()` accepts only `basic` (`oidc.ts:210`).
2. **An issuer template** with a named claim substituted, for Microsoft.
3. **A provider-level `clientSecret(credentials, now)`** that computes the secret per exchange, for Apple. Core already signs ES256.
4. **form_post** for Apple:
   - a POST callback route answers with a 303 to the GET callback, with `code` and `state` in the query;
   - a top-level GET carries the Lax flow cookie, so the state check works unchanged;
   - Apple's `user` field goes into a sealed `__Host-` cookie lasting 60 seconds, set on that 303 and read once.
5. **`authorizationParams`** for fixed extra authorize parameters, such as Twitch's `claims`.
6. **An `oauth2()` profile map** that can derive fields such as Discord's avatar URL.

**No discovery at run time.** Presets fix their endpoints in code, and `evo-auth check` compares them with the live discovery document. Fetching it at run time would add a network step on every cold start, and a trust question with it, to save editing endpoints that rarely change.

**Account rule:** unchanged. Every preset finds accounts by `(provider, sub)` only.

**Logos:** by sections 15.1 and 15.5.
- Each preset's task downloads that brand's official mark from the brand's own page, checks its usage rules, and ships it unmodified as a data URI of at most 8 KB, at equal weight.
- Where a brand's rules forbid that use, or no official file fits, the preset keeps the letter tile. The task records the source and the rule.

**Proof without ten real apps.**
- One fake provider per preset in the test suite, reproducing its quirk: Microsoft's tenant issuer, Apple's form_post and its client-secret JWT checked by the fake, Twitch's post-only token endpoint, Discord's avatar URL.
- Unit tests on each machinery piece.
- `evo-auth check` run against the real discovery documents.
- Real-account checks only for the presets the owner chooses. Apple needs a paid Apple Developer membership, which is a purchase and his call.

### What stays out

Discovery at run time; the other providers, which any standard provider still covers through `oidc()` and `oauth2()`; keeping provider access tokens for an app's own API calls; Facebook Limited Login; Sign in with Apple JS.

**The check:** each preset's fake test signs in and maps the profile, plus the machinery unit tests. `evo-auth check` agrees with the live discovery documents of the six OIDC presets.

**Review size:** security for the machinery (token auth, issuer template, client secret, form_post); normal for each preset's map. Confidence: 80%.

## 4. Order of stage 1

1. **Spike:** PBKDF2 and Pwned Passwords on Convex. Gap 1 depends on it.
2. **Gap 2 (sending, codes, links):** before gap 1, which needs the sender for verification and reset.
3. **Gap 1 (email and password):** reuses gap 2's email account and challenges.
4. **Gap 5 (providers):** the machinery and presets touch provider files only, so they can run alongside 2 and 3.
5. **Gap 3 (second factor):**
   - authenticator codes and backup codes, with the secret sealed under its own HKDF label;
   - a passkey as second factor;
   - a step-up an app can demand for its own actions, by exposing `requireRecentVerification`.

   After gap 1, because a second factor mostly protects passwords. It also lets apps lower the minimum to 8.
6. **Gap 4 (passkey sign-up and autofill):** after gap 2, so sign-up by passkey can verify an address first, and autofill lives on the new email field.
7. **Gap 6 (username sign-in):** after gap 1. It's a second identifier for the same password account.

## 5. Rulings after the spike and the records pass (2026-11-14)

Asked by the lead after the spike (`docs/spikes/password-hashing.md`) and records pass 27. The spike found PBKDF2 at 600,000 iterations available and fast on Convex and Node, so the hashing ruling of section 2 stands.

**The iteration cap.** Convex's default runtime refuses an iteration count somewhere between 2 and 3 million. The iteration count stays fixed by core (600,000) and is never an app setting; only a release raises it. The verifier refuses a stored hash whose count is above 2,000,000, so an imported or tampered hash cannot make Convex throw or burn CPU. Gap 10's import uses the same bound. Confidence: 85%.

**1. Sign-up by code or link.**
- With `signUp: false`, a code or link signs in existing email accounts only. An unknown address gets the same "we've sent a code" answer and no mail is sent: a "no account" notice would let anyone mail arbitrary addresses through the app.
- With `signUp: true`, a code or link for an unknown address is the sign-up, whether `password` is on or off. Verifying the code creates the user and the email account with no password, and one can be set from the profile afterwards.

Confidence: 85%.

**2. `microsoft()` tenant check.** Yes, `tid` must equal a fixed tenant id, and it is also checked against the `iss` template. `consumers` requires the personal-account tenant id, `9188040d-6c67-4c5b-b112-36a304b66dad`, which the preset's task confirms from Microsoft's documentation; `organizations` refuses that id; `common` accepts any. Confidence: 85%.

**3. The invitation form.** Yes: an optional address field, shown only when `email.sender` is configured. It is delivery only: the link is still shown for copying, the hook still fires, and acceptance is never bound to the address. Confidence: 75%.

**Readings of the records pass.**
- a. Confirmed. Every `emailAuth` boolean defaults to false, opt-in like organisations and passkeys. `password: { minLength, breachCheck }` sits beside `emailAuth` and applies only when `emailAuth.password` is true. Confidence: 90%.
- b. Confirmed. SQLite goes to schema version 4 with `emailChallenges` and to 5 with `passwords`, which depends on gap 2 merging before gap 1. Confidence: 85%.
- c. Confirmed, with two notes. The HKDF label follows the style of the labels already in core. For Apple, the team id and key id are not secret, so they are `apple()` options; the credentials reader returns the client id and the private key under Apple's variable names. Confidence: 85%.
- d. Corrected. A password reset or change ends the user's other sessions with a new revoke reason, `credential_changed`, not `credential_removed`, which would mislead whoever reads the admin events after a reset. Confidence: 75%.

**Two gaps found while the email screens were drawn (asked later on 2026-11-14).**

- **A new code voids the earlier ones.** A new challenge for the same purpose and address voids every earlier unused one, in the same operation that creates it, whichever browser asked: otherwise a second browser could keep an older code alive and widen the five tries. There is at most one live code per address and purpose, and the cookie always names the newest. A replaced code or link gets the same generic "expired or used" answer as any other dead one. Someone could ask for codes for another person's address and void theirs; the limit of 5 an hour per recipient caps that. Confidence: 85%.
- **`expiresAt` is optional on the message.** It is absent only on `existing_account_notice`, which carries no code and no link, and present on the other five types. A made-up value on a message with nothing to expire would mislead a template that shows it. Confidence: 90%.

**Four points found by records pass 28 (asked on 2026-11-15).**

- **`emailDelivery` on `publicConfig`.** One boolean, true when `email.sender` is configured, added by gap 2. React shows the invitation address field only when it is true. It tells a signed-out visitor only that the app sends email, which is not sensitive. Older React packages ignore it through the tolerant reader. Confidence: 85%.
- **The admin page's invitation form** gets the same optional address field under the same rules: delivery only, the link still shown, the hook still fires, acceptance never bound to the address. Confidence: 85%.
- **`/email/sign-up` belongs to gap 1** and exists only when both `emailAuth.password` and `emailAuth.signUp` are on. When it is off it answers like any route of a feature that is turned off: not mounted, the generic 404, nothing sent. `publicConfig` already says sign-up is off, so a request reaching it is a misconfigured client or a probe, and a fake success would only hide a bug. With `password` off there is no separate sign-up route: a code or link for an unknown address is the sign-up (point 1 above), and that is gap 2. Confidence: 80%.
- **Who adds which config rows.** Gap 2 adds `emailAuth` with `code`, `link` and `signUp`, all defaulting to false, with their `publicConfig` fields and `emailDelivery`. Gap 1 adds `emailAuth.password` and the `password` block beside it. Confidence: 90%.

**Two points from the build of the four OAuth 2 presets (asked on 2026-11-15).**

- **`spotify()` keys the account on `account_id`.** Spotify's reference page for `/v1/me` says of `id` "Do not use this field for account linking" and gives `account_id` as the immutable identifier to use instead. Evo Auth finds accounts by provider and subject only, so a subject that can change would orphan the account. `id` stays as the login, for display only. `email` stays display data and is never marked verified; Spotify marks it deprecated and unverified. A profile without `account_id` gets the generic sign-in refusal, never a fallback to `id`: a fallback would create accounts keyed two different ways for the same person. Confidence: 85%.
- **`x()` keeps the provider id `twitter`.** A provider id is two characters or more, and widening that rule would touch config, the credential naming, the route table and `evo-auth check` for one preset. The exported function stays `x()` and the button reads X. The docs for `x()` say that its provider id is `twitter`, which is the callback path to register at X and the variable prefix. The id is permanent once account rows store it. Confidence: 85%.
- **Marks.** None of the four ships a brand mark: the brands' pages do not allow it on a sign-in button without permission, or could not be read. Letter tiles with the source and rule recorded are what review 14 sections 15.1 and 15.5 call for.

**Three points from the build of the six OpenID Connect presets (asked on 2026-11-15).**

- **A sign-in without a name keeps the stored name, for every provider.** A sign-in whose profile carries no name of its own leaves the stored name as it is; only a new user falls back to the login. Data a provider leaves out should not overwrite data it sent before: Apple sends the name only once, and any provider that sometimes omits the name would wipe a real name the same way. One cost, which is harmless: a user who never had a name, whose stored name is their old login, keeps that login as their name after renaming the account at the provider. It is built on the OpenID Connect presets' branch, since Apple's test needs it, with a test for an existing provider too (GitHub with no name). Normal review size. Confidence: 80%.
- **`evo-auth check` and a discovery document with no token auth list.** A preset inside the package whose token auth method was settled from the provider's own documentation (`linkedin()`) may meet a discovery document with no `token_endpoint_auth_methods_supported`. The check accepts that and prints a line saying it did and why. An app's own `oidc()` keeps the strict reading. Confidence: 85%.
- **`slack()` keys on `sub` alone.** Slack's users.identity page says "User IDs are now globally unique. Unless you are in an Enterprise organization, the same user on two unrelated workspaces will have different user IDs." Its user object page says to use the id together with `team_id` as a unique key, but warns that `team_id` may change at any time, and a value that can change in the key would orphan accounts. So `sub` alone, as the account rule says, and the docs quote the users.identity sentence as the reason. In an Enterprise organisation the same person keeps one id across its workspaces, which gives them one account. Confidence: 70%: Slack's two pages read differently, and this relies on the identity page as the one about sign-in.

**Three choices from the build of gap 2 (asked on 2026-11-15).**

- **A new email user's display name is the local part of the address.** It is what most products show, it is not the whole address, and an empty name would break `getEvoIdentity`, which refuses an empty `name` claim; the whole address would put it in front of other users of the app. Because there is no self-service route for changing a display name, an email user would be stuck with it, so gap 1's profile work adds a "change your name" route and a name field in `UserProfile`, beside the Email addresses and Password sections. Known and left alone: a sign-in through a linked provider that sends a name still overwrites the name the user chose; changing that would alter the sign-in rule above. Confidence: 75%.
- **A sign-in message carries only what is switched on.** With only `emailAuth.code` or only `emailAuth.link` on, the message carries that one and the route for the other is not mounted. Those booleans govern sign-in only: the verify-address and reset messages of gap 1 always carry a code. Confidence: 85%.
- **The server-side API sends no email.** The app's own `createInvitation` call returns the link and runs no hook, as ruled earlier; the caller holds the link and delivers it itself. The delivery address is on the two HTTP routes only. Confidence: 90%.

**A security finding from the review of gap 2: the code route's timing (asked on 2026-11-15).**

The first build of `POST /email/sign-in/code` created the challenge and then waited for the app's sender before answering, but only when a message was due. A known address therefore answered later than an unknown one by the time of the mail call, and timing the route told which addresses have accounts. Ruled:

- **The route decides nothing and does the same work for every address.** It never looks up the account. It checks the rate limits (the recipient bucket counts by address, not account), voids earlier challenges for that purpose and address, inserts a challenge row with its binding and no hashes, schedules one job whose only argument is the challenge id, sets the cookie and answers `{ sent: true }`. The row and the job are created for unknown addresses too: a lookup that skipped the insert or the schedule would differ by a database write, which can be measured.
- **The job decides and sends.** It looks up the account and decides whether anything is sent (a known address, or `signUp` on). If so it makes the code and the link token, writes their hashes onto the row in a mutation, then calls the sender. If not it leaves the row without hashes, so any code typed against it gets the generic refusal and the sweep removes it. A send failure logs `email.send_failed`, with no retry: the person presses "Send a new code".
- **Where it runs.** On Convex, a scheduled action holding only the challenge id; the code exists only in that action's memory and in the message it hands to the sender, so the scheduler's table never holds a secret and the rule of section 1 stands. On the server, the existing durable jobs runner, woken on commit, not a promise left unawaited, so mail is not lost on a restart.
- **Rejected:** equalising the request (cannot match a real mail API's time); sealing the message into the job's arguments (a live code, even encrypted, in a stored row); padding every answer to a floor (slow for everyone, and a slower sender still shows).
- **The two invitation routes keep sending in the request.** The caller is signed in and nothing is looked up, so the answer reveals nothing; their link token is made by the route, and a job could not rebuild the URL from a hash.
- **Gap 1's sign-up, reset-request and verify-address routes use the same job from the start.** Sign-up and reset are both enumeration-sensitive: the job chooses between the code and the existing-account notice, or sends nothing. The sign-up route still runs PBKDF2 for every address before inserting, so that work is equal too. Verify-address does not strictly need the job, but one sending path is simpler than two.
- **The check.** With a sender that waits a fixed time, the route's answer does not wait on it, for a known address, an unknown one and a banned one: assert that the route returns before the sender is called, never timings. The scheduled job's arguments hold only the challenge id, on both adapters. An unknown address gets a row, a job and the cookie, and its code is refused. A known address gets a working code. No table, log, event or job argument holds a code, token or URL.

Review size: security. Confidence: 80%.

**The server's check and a preset's credential names (asked on 2026-11-15).**

`evo-auth-server check` read each provider's credentials by the default names, so a correct Apple setup was reported as missing its client secret. Ruled: no new public export. Core's public surface already does this check: `createAuth` checks every provider's credentials on start-up and throws one `SecretsError` naming each missing variable, preset names included. So `evo-auth-server check` calls `createAuth(config, secrets)` and reports each issue from the `SecretsError` it throws, merged with the lines it already prints so a variable is not reported twice. The check then applies the rule the server applies when it starts, not a second copy that can drift. `createAuth` touches no storage, so this is safe in the check. The check: a correct Apple setup exits 0; with the private key removed it exits 1 and names `EVO_AUTH_APPLE_PRIVATE_KEY`; a GitHub setup missing its secret still names `EVO_AUTH_GITHUB_CLIENT_SECRET`; core's export check shows no new name. Normal review size. Confidence: 80%.

**Six points found by records pass 29 (asked on 2026-11-15).**

- **Only the hash of what was sent is written.** A link-only sign-in challenge gets no code and no code hash, and a code-only one gets no token and no link hash. With no hash to match, a code or link nobody was sent cannot complete the challenge on any route. Confidence: 90%.
- **Mounting the verify routes.** `/email/verify` is mounted whenever any flow that sends a code is on, and `/email/verify-link` whenever any flow that sends a link is on. Each accepts a challenge only if its purpose is one whose code or link was sent: with `emailAuth.code` off, a sign-in challenge is refused at `/email/verify`. The point above already makes such a challenge unmatchable; the purpose is checked as a second line. Confidence: 85%.
- **Gap 1's sign-up message always carries a code,** whatever `emailAuth.code` says, like the verify-address and reset messages. It carries a link only when `emailAuth.link` is on. Confidence: 85%.
- **`SignIn`'s steps.** With only the link on, there is no code input: "we sent you a link", with the resend and use-a-different-address controls. With only the code on, the line about the link is left out. The link-only state is drawn in the approved look. Confidence: 85%.
- **The name route is `POST {basePath}/account/name`,** beside `/account/delete` and `/account/unlink`. The value is trimmed, then 1 to 128 UTF-16 units, the existing maximum. Control characters and lone surrogates are refused with a plain message, not removed, the same rule as passkey names: a provider's name is cleaned because nobody typed it here, but a person's own typing is never changed silently. No confirm-identity step: it is display data. It fires `user.updated` through the webhook slot, because the name is in the payload. No auth event, the same as a passkey rename. It uses the existing self-service rate-limit bucket. Confidence: 85%.
- **A new email user's display name keeps the lower-case local part as normalised.** Recovering the typed case would mean storing a second form of the address for display only, and the person can change the name. Confidence: 90%.

**Apple's tile, from the first render of the twelve buttons (asked on 2026-11-15).**

Rendered side by side, eleven of the twelve buttons read as one set. Apple's did not: the first build shipped Apple's logo-only PNG artwork, drawn bare, so in light the button showed a small black apple with no tile and in dark a black square with sharp corners. Ruled, from Apple's Human Interface Guidelines for Sign in with Apple (developer.apple.com/design/human-interface-guidelines/sign-in-with-apple):

- **The file.** `apple()` ships Apple's logo-only SVG from Apple Design Resources, unmodified: the guidelines say to "use the PNG format only in buttons that measure 44x44 pt". If the SVG is over 8 KB or is not plain drawing markup, the point comes back to the spec's author before any fallback.
- **Colour.** The white artwork (a black apple on white) in both themes. In light, the tile's 1 px outline around it gives Apple's white outlined style, the one Apple names for light backgrounds. In dark it is Apple's white style, the one for dark backgrounds, and sits as a white tile as a letter tile can.
- **Shape.** Masked to the tile's corner radius, with the same outline the other tiles have: the guidelines say to "Use a mask to change the default square shape of the logo-only image".
- **Size: no change.** The apple's size inside the tile is set by Apple's built-in padding; the guidelines say "Never crop the Apple-provided artwork to decrease its built-in padding", and a bigger tile than the other eleven is not an option. About 7 by 8.75 px against GitHub's 8.5 by 8.25 is within the tolerance the other marks have, and the position about 1 px high is Apple's own padding.
- **The check.** A re-render in a VM, in Chromium, Firefox and WebKit, light and dark: Apple's tile shows an edge in light and rounded corners in dark, and sits in line with the others at the same size as before.

Normal review size. Confidence: 70%: the guidelines also say, for custom buttons that combine the logo with text, to "Match the height of the logo file to the height of the button", which read strictly points to Apple's with-text artwork; the tile is ruled because Apple also allows the logo to be inset "to horizontally align the Apple logo with other authentication logos".

**Three points from the rework of gap 2 to the job ruling (asked on 2026-11-15).**

- **On Convex the job is the app's own scheduled action.** A Convex component cannot read the app's secrets, and the job needs the email-challenge key to hash the code it makes; passing the key as a job argument is forbidden by the job ruling itself, and Convex only schedules functions the app has exported from its own files. So the Convex package gives `createEmailJob(components.evoauth, { config })`, which the app exports, and `registerRoutes` takes it as `emailJob`. A missing `emailJob` with codes or links on is refused when `registerRoutes` is called (`validateConfig` is adapter-neutral and cannot know about a Convex function), and the refusal names `emailJob` and the `emailAuth` flag that needs it. The docs show the two lines of set-up beside the `registerRoutes` call. Confidence: 85%.
- **Retry the storage steps, never the send.** A job that throws before the hashes are written is retried. A job that finds the hashes already written exits without sending, so a retry after a crash is safe and a message is never sent twice. A crash between the write and the send loses that one message, and "Send a new code" covers it. Confidence: 85%.
- **A send is bounded at 30 seconds.** The server's runner runs one job at a time, which is fine while each job is bounded; a send has no bound, so a mail service that hangs would stop every background job behind it. The job passes the sender an `AbortSignal` and stops waiting at 30 seconds, logs `email.send_failed` and moves on, with no retry. With that bound, one job at a time stays. It belongs to gap 2, because the fault exists there already. Confidence: 80%.

**Three points found by records pass 30 (asked on 2026-11-15).**

- **A row voided or expired before its job ran.** The job exits without making a code, writing a hash, calling the sender or logging anything, and is not kept for a retry. A voided row is the expected result of asking again, not a failure. Confidence: 90%.
- **The job's storage step is one atomic operation, and the send runs outside any transaction.** One storage operation re-checks that the row is live, reads the account, decides whether to send, writes the hashes and returns what to send. A read and a write as two steps would let a row be voided between them, and the job would write hashes onto a dead row and send a code for it. The send then runs outside any transaction, under the 30-second bound. On the server the runner moves the job row to its next attempt before running it and deletes it when the job returns. The architecture item for the jobs runner gains a sentence that a job kind may run outside a transaction when it must call outside the database, with its storage step its own operation. Confidence: 85%.
- **"Verify-address" is the message `/email/add` sends** when a signed-in user adds an address, and `/email/add` goes through the job. `/email/add/verify` and `/email/reset/complete` send nothing. Confidence: 90%.

**Two points from the build of Apple's tile (asked on 2026-11-15).**

- **Hiding the canvas outside Apple's square stands.** The shipped SVG's canvas is 56 by 56 and holds a 44 by 44 white square with the logo. Apple's padding is the space inside that square ("Logo-only logo files include horizontal and vertical padding that ensures the correct proportion of the logo relative to the button"), and the build keeps it exactly. The 6 units outside the square are the clear space around the button, which Apple sets separately ("Ensure the margin measures at least 1/10 of the button's height") and which the layout supplies. Drawing the whole canvas would shrink the apple by about a fifth and leave a square floating inside a square. Confidence: 75%.
- **A tile is drawn from the icon's `shape`, never from a provider id or an image format.** `ProviderIcon` gains an optional field `shape`: `"mark"`, the default, a small mark centred on the tile; or `"square"`, artwork that brings its own square, drawn filling the tile, masked to its radius and outlined. `apple()` and `google()` both set `"square"`: Google's was drawn full-tile only because it is a PNG, the same kind of hidden rule as matching on an id. The field is public, not preset-only: it only changes how a tile is drawn, so an app with its own square artwork may use it. In the same change React's icon reader stops refusing icon members it does not know and keeps checking `light` and `dark`, as the tolerant reader's rule says; otherwise adding `shape` would make every older React package refuse the whole `publicConfig`. The check: React and the hub page draw Apple and Google full-tile from `shape` and nothing matches on an id or a format; a reader given an icon with an unknown member still accepts `publicConfig`; a re-render in a VM in three engines, light and dark, looks the same as before the change. Normal review size. Confidence: 75%.

**Three points from the second security review of gap 2 (asked on 2026-11-15).**

- **The code's hash is keyed on the challenge id, not the cookie's binding.** The job must make the code and its hash before its one atomic storage step, and it knows the challenge id but not the binding. The hash still cannot be matched without the email key, a code is still tied to one challenge, and the binding is still compared on its own, so the browser that asked must still hold the cookie. Two conditions keep that true: a challenge is found only by the id from the sealed cookie, never by looking up a code; and a binding mismatch refuses the attempt before any code comparison counts, so a wrong code sent from a browser without the cookie does not use up the five tries of the person who asked. Confidence: 85%.
- **The 30-second bound on Convex is a documented limit of the adapter.** On the Node server the sender gets the `AbortSignal`. On Convex the job and the HTTP action stop waiting at 30 seconds, but the app's sender action cannot be cancelled; there is no shared runner there, so the fault the bound protects against does not exist. The Convex sender is passed a plain `deadline` number, the time the job stops waiting, so the app's sender action can set its own request timeout from it. The docs say which adapter gives which. Confidence: 75%.
- **At most once on Convex.** A scheduled action runs at most once there, so a storage failure inside the Convex job is not retried and that one message is lost; "Send a new code" recovers. It is accepted and documented: the same cost as a crash between the hash write and the send, and a retry loop inside the action would be a second retry mechanism for a rare failure. Confidence: 85%.

**The icon's shape has three values; Google's is "full" (asked on 2026-11-15, correcting the ruling above).**

The ruling above gave `google()` the shape `"square"`. That was wrong: Apple's and Google's files have different geometry. Apple's SVG holds its square inside a margin; Google's PNG is its own bordered square running edge to edge, and Apple's drawing would crop it, paint the tile's outline over its border and clip its corners. Ruled:

- The list is closed at three values. `"mark"`: a small mark centred on the tile (the default). `"square"`: artwork that brings its own square inside a margin of 6/56 of its width on each side, which is how Apple's logo-only files are made; drawn so the square fills the tile, masked to the tile's radius and outlined. `"full"`: the picture is the whole tile, drawn edge to edge exactly as it is, with no mask, inset or outline of the tile's.
- `google()` sets `"full"`, and the rule "a PNG fills the tile" is removed from both drawing paths. No drawing depends on an image format or a provider id.
- The name is `"full"` and not `"tile"`, because "tile" already means the product's own tile throughout the code and docs.
- The check: Google's tile matches the earlier render pixel for pixel and Apple's matches its re-render, in three engines, light and dark, rendered in a VM; a test covers an app's own provider with `shape: "full"`; `validateConfig` refuses any fourth value.

Normal review size. Confidence: 80%.

**The email job's refusal covers `emailAuth.password` (asked on 2026-11-15, from records pass 31).**

On Convex, `registerRoutes` refuses when `emailAuth.password` is on without `emailJob`, even with code and link both off: with passwords on, the reset request and adding an address always send mail through the job, and sign-up does too when `signUp` is on, so without the job those flows would accept the request and never send, with nothing to show it. The message names every flag that is on and needs the job, not only the first, so that one fix does not lead to a second refusal with the same cure. Check: a test for password on with code and link off. Confidence: 90%.

**Three marks whose official files do not fit: the official PNG, scaled down (asked on 2026-11-15, after the owner's logo rule).**

The owner's rule of 15 November 2026 (`decisions.json`): a named provider ships its brand's official logo wherever an app may use its sign-in, and wherever the brand's rules do not mention a sign-in button. GitLab, Slack, Discord and Spotify ship their official SVGs unmodified. LinkedIn (PNG only, the smallest 8,375 bytes), Facebook (PNG of 47,324 and 54,771 bytes, and Illustrator files) and X (a white-only SVG of 430 bytes and a black PNG of 103,375 bytes) have no official file that fits the 8 KB limit unmodified. Ruled, one mechanism for all three:

- A preset's built-in mark may be the brand's official PNG resampled to 64 px on its longest side, with the aspect ratio kept, no cropping, recolouring or effects, saved as lossless PNG. A mark is drawn at about 10 CSS px and a full tile at 20, so 64 px stays sharp at three times pixel density. Scaling changes neither the mark's shape nor its colour.
- The 8 KB limit stays. The result must still be a data URI of at most 8 KB; one that comes out over is reported, and the limit is not raised.
- LinkedIn: the official [in] PNG, resampled. Facebook: the official PNG from Meta's pack, resampled. X: the official white SVG, unmodified, for dark, and the official black PNG, resampled the same way, for light; no recolouring, because both colourways are X's own files. All three draw as `shape: "mark"`.
- Rejected: raising the limit (up to 103 KB in every page's public config); an SVG exported from a brand's vector file (fits only Facebook, needs a vector editor, and is not the brand's file); recolouring X's SVG.
- `logos.ts` and `TRADEMARKS.md` record for each resampled file: the brand page and the file name, the source file's SHA-256 and the date fetched, and the exact change ("resampled to 64 px longest side, aspect kept, lossless PNG, nothing else") with the tool and command, so anyone can repeat it.
- The test pins the shipped bytes' SHA-256 as now and, for a resampled file, that the PNG header's longest side is 64 and that the record carries the source hash and the transformation line.
- No change to `validateConfig` or the React reader.
- The check: a VM render in three engines, light and dark; the three new marks sit at the same weight as the others and are sharp, and the nine marks already shipped are unchanged pixel for pixel.

Normal review size. Confidence: 80%.

**Four points from the build and review of the email screens (asked on 2026-11-15).**

1. *An optional app name.* The mockup's link landing is titled "Sign in to" followed by the app's name; `publicConfig` carried none, so the build shows the site's hostname, as core's emails do. "Sign in to localhost" in an email reads like a phishing attempt, and every competitor names the app. Ruled: an optional setting `appName`, 1 to 64 characters, control characters refused; `publicConfig` carries it; the link landing, the sign-in card's title where there is one, and core's emails (through `siteNameOf`) use it; the fallback is the hostname, as built. It is built with gap 1 (IMP-0103, which touches the same config, `publicConfig` and email files); the email screens merge with the hostname. Confidence: 80%.

2. *The address kept in the browser.* The link landing names the address the link was asked for, read from an entry the sign-in card keeps in `localStorage` for 10 minutes. Ruled: it stands. `sessionStorage` would not work, because the link opens in a new tab from the mail client; the token is never stored, and the address belongs to the person on that device. With cleanup: the entry is removed when the link is used, when it is read after its 10 minutes have passed, and on sign-out, so it does not linger on a shared computer. Confidence: 80%.

3. *The proxy's cookies.* `createAuthProxy`'s cookie allow-list named neither the email cookie nor the form_post cookie, so through the proxy every code was refused and Apple's posted name on a first sign-in was lost. Neither was ever meant to be refused: each must reach the auth handler for its flow to work. Both are relayed both ways, each with a proxy test, including `apple()`'s form_post callback through the proxy. Confidence: 90%.

4. *The development mailbox exists only on the developer's own machine.* The Convex example's mailbox had a public `list` query guarded only by devMode, which a cloud dev deployment also has, so anyone who knew a developer's deployment name could read codes and sign in as anyone. Ruled: the fix stands as built: the mailbox's `send` and `list` work only when the deployment's own address is on a loopback host. A secret would only be one more thing to set up and leak. The Node example gets the same guard on its reading side: the mailbox page and its `listMessages` function answer only when the request's `Host` is a loopback name (`localhost`, `127.0.0.1` or `[::1]`) and no `Forwarded` or `X-Forwarded-For` header is present, because a tunnel makes every request arrive from 127.0.0.1; a test for each refusal. The intake route `POST /dev/mailbox` stays as built. Both examples' READMEs and the Convex guide say, on the same branch: the development mailbox works only when the app is reached on this machine (a local Convex backend, or the Node example opened at localhost); on a cloud dev deployment, or through a tunnel, it is switched off; to receive codes there, set `email.sender` to a real sender. Security review size. Confidence: 75%.

**The built-in emails follow the mockup's design (asked on 2026-11-15, from the lead's look at the email screens).**

Core's built-in HTML as first built was bare: a line of text, the code in bold, a plain link, and the site's hostname. The approved mockup (`PRD/mockups/REQ-0163.html`, states E2 to E5) draws designed messages. REQ-0159's content rules allow that design. Ruled:

1. Every message type follows the mockup's E states: sign-in (code and link, link only, code only), the invitation, and gap 1's sign-up, reset, verify-address and existing-account notice. The same header with the app's name and a rule under it, heading, sentence, the code in a boxed row, the button, and the fallback address. What the mockup leaves open:
   - Subjects, none of which ever holds a code: sign-in with a code "Your {app} sign-in code"; sign-in, link only "Sign in to {app}"; sign-up "Your {app} sign-up code"; verify address "Confirm your email address for {app}"; reset "Reset your {app} password"; existing-account notice "Your {app} account already exists"; invitation "You're invited to join {organization} on {app}". The inviter's name goes in the invitation's body, escaped.
   - Styles: inline only, with a table layout, because several mail clients drop style blocks and Outlook draws only tables reliably.
   - Theme: light only, with colours whose contrast survives a mail client's own dark inversion. No dark media queries.
   - Width: at most 560 px.
   - Button colour: the product's own primary colour from the approved look. No brand setting: an app that wants its own colours has `templates`.
   - The text part carries the same content, with the address written out in full.
2. The expiry sentence is relative: "The code and the link work once, for 10 minutes after this email was sent." The server does not know the reader's time zone, so a clock time would be wrong for many readers, and "in 10 minutes" is wrong for mail read late.
3. The app's name in the header, heading, subject and button is `appName` (optional, 1 to 64 characters, control characters refused, carried by `publicConfig`), with the hostname as the fallback.
4. One small task on core builds it before gap 1: `message.ts`, `appName` in config and `publicConfig`, their tests and docs, and the React line for the link landing's title. IMP-0103 then adds only its own types, in the same design. Normal review size, with a test that every type escapes the names it shows (app, organisation, inviter). The check: in a VM, a screenshot of every type as the examples' mailbox page shows it, compared with the mockup's E states and looked at for overflow and wrapping.
5. The Node example's mailbox page gets the mockup's Refresh control, compact, in the list's footer. The Convex page updates live and needs none.

Confidence: 80%.

**Twelve readings from the build of gap 1 (asked on 2026-11-15).**

The implementor of IMP-0103 read twelve points one way where the records did not settle them. Eight stand as built; points 1, 3, 4 and 11 change, and point 9 adds an email.

1. *One email account per user, and `/email/add` on a user who has one is a change of address, not a refusal.* Changing your email is a normal thing to do, and with a `has_email` refusal someone whose only sign-in is email could never do it: they cannot remove the old address (it is their last sign-in method) and cannot add a new one. After the code for the new address is verified, one operation moves the password to the new account and removes the old row; the user's other sessions end with `credential_changed`; the recent re-verification `/email/add` already requires covers it. Several addresses sharing one password stays out. Confidence: 80%.
2. `invalid_credentials` and the password rule refusals are `reason` values on a 400 `invalid_request`: stands. It is the one refusal shape the screens already use.
3. *Changed:* `/email/add` and `/email/add/verify` are listed whenever any email sign-in method is on (password, code or link), so a provider-only user can add an address to sign in by code. Confidence: 80%.
4. *Changed:* the event matches what happened to the password. A reset to an account with no password yet works and creates one, and records `password_set`; `password_reset` is recorded only when an existing password is replaced. Confidence: 75%.
5. `/email/password/change` records `password_set` for a first password and `password_changed` otherwise, and ends the other sessions in both cases: stands.
6. `sign_up` is recorded for every new user created by email, including by a code or link sign-in with `signUp` on: stands.
7. The buckets stand, read as "this many pass, the next is refused": 10 failed passwords per address per 15 minutes; 30 per client address; 10 sign-ups per client address per hour. Sign-up, reset request and add also count `email_send` and `email_recipient`.
8. `/email/add/verify` does not re-check the re-verification: stands, provided the challenge is bound to the session that passed it, so a challenge started in one session cannot be completed from another.
9. The 100th failed password in a row turns the password off. Only a completed reset turns it back on: no admin re-enable, which would hand an attacker a way round the limit, and the reset is the proof the person controls the mailbox. The person gets an email, through the job, when it is turned off: their password was turned off after many failed attempts, and how to reset it; it is a new message type in the designed frame. The sign-in refusal stays the generic one, so an attacker cannot tell a turned-off password from a wrong one. Confidence: 80%.
10. The missing-pepper refusal is in `createAuth`, and the server's check may report the variable as present even with passwords off, with a note that it is unused: stands.
11. *Changed:* `passwordSet` and `passwordDisabled` appear only on email accounts in the admin user view; on a provider account `false` would suggest something about passwords that does not exist there. Confidence: 75%.
12. `/email/add` says another user holds the address only after a correct code: stands. The person sees: "This address belongs to another account. Sign in to that account instead, or use a different address." Confidence: 85%.

What the screens of IMP-0104 take from this: the profile's email section is singular, with "Change address", its code step for the new address and the line saying other devices will be signed out; the password section shows "Set a password" when there is none; the "belongs to another account" message shown after the code; the sign-in refusal stays generic with "Forgot password?" close by, since that is the way back for a turned-off password; the admin user view shows "password set" and "password turned off" on the email account's row only.

**Two points from the first security review of gap 1 (asked on 2026-11-15).**

1. *Sign-in by password: every refused sign-in does the same storage work.* As built, a wrong password for an address that has a password made one extra storage write (the failure count) that an unknown address, or one with no password, did not make; on Convex that is a mutation round trip, so the response time could tell whether an address has a password. It is the same class as gap 2's code route and gets the same answer. Every refused password sign-in makes exactly one storage operation, the same one each time: it increments the per-address failure bucket, which can hold a row for any address, so an unknown address and one with no password write there too; inside that same operation it also increments the password's `failedCount` when the address has a password. No no-op mutation is needed: the bucket is the real work every path shares. The check: for an unknown address, an address with no password and a wrong password, the list of storage calls is identical, one call, the same operation; the assertion is on the calls, never on a clock. Confidence: 80%.

2. *Reset complete: check first, hash after.* As built, `/email/reset/complete` ran the password rules (the breach check, an outside request when it is on) and the 600,000-iteration hash before checking the code, with no bucket, even after the fifth wrong code had deleted the challenge. Ruled: check the cookie's binding, then that the challenge is live, then the code; run the rules and the hash only for a correct code. The cookie already names one challenge, so checking cheaply first tells an attacker nothing new. No new bucket: a password-rule refusal also uses up one of the challenge's 5 attempts, so even a correct code cannot drive unlimited breach checks or hashes, and the person still has room to try a different password. The other routes: `/email/password/change` checks the session and the re-verification first, then the rules and the hash, and counts the existing self-service bucket; `/email/add/verify` checks the code first and hashes nothing (a password that moves to the new account under the change-of-address ruling is not hashed again); `/email/sign-up` stays as it is, hashing for every address before inserting, because there is no code yet at that point and its own bucket bounds the cost. The check: a wrong code calls neither the breach service nor the hash, also after the fifth wrong attempt; a correct code with a breached password uses up an attempt; after five attempts the challenge is gone. Confidence: 85%.

Security review size for both.

**Five points found while the screens of gap 1 were drawn (asked on 2026-11-15).**

1. *Confirming identity for someone who signs in only by email.* `/email/password/change` and `/email/add` need a recent reverification, and the only ways to reverify were a passkey or signing in again with a provider, so a person whose only sign-in is an email address could never change their password or address once their sign-in stopped being recent. Ruled, two new routes:
   - `POST {basePath}/email/reverify/password` with `{ password }`: signed in only; it checks the session user's own email account. Each failure goes through the same single storage operation as sign-in (the per-address bucket, plus the password's `failedCount`), and the refusal is the generic one. A turned-off password cannot be used and gets the same generic refusal.
   - `POST {basePath}/email/reverify/code`: sends a code to the user's current address through the job, as purpose `reverify`, bound to the session; it counts `email_send` and `email_recipient` and allows 5 attempts; the code is completed at `/email/verify`. It is offered whether or not a password is set, because it is also the way back for someone who has forgotten theirs.
   - Both stamp `lastVerifiedAt` through the existing reverify flow, which stays the only code that writes it. The rule that one reverification covers one link or one address change still applies.
   - The confirm-identity dialog offers what the person has, in this order: passkey, password, providers, email code.
   - The check: an email-only user with a password confirms identity and changes their password; one without a password confirms by code and changes their address; a wrong password counts towards the 100 and makes the same storage call as sign-in; a turned-off password is refused; a code from another session is refused.
   Security review size. Confidence: 80%.

2. *The profile's read.* On the email account only, `GET {basePath}/me` carries `passwordSet`, `passwordChangedAt` (or null) and `passwordDisabled`. The profile then shows "Set a password" or "Change password" with the date it was last changed, and when it is turned off: "Your password was turned off after too many failed attempts. Reset it to use a password again," with a link to the reset. Only the person themselves sees this. Confidence: 85%.

3. *The password-turned-off email.* Subject: "Your {app} password was turned off". Body: "We turned off your {app} password after 100 failed attempts in a row to sign in with it. None of those attempts signed in. To use a password again, reset it from the sign-in page. Resetting it also signs out your other devices." It links to the plain sign-in page, carries no code and has no `expiresAt`, like `existing_account_notice`. Confidence: 85%.

4. *The admin user list.* An email account's login is the address, so a user whose only account is an email one shows that address where a provider user shows their login. "No login" stays only for a user with no account at all. Confidence: 85%.

5. *The mockup's choices stand,* with two conditions: the password rule's bar follows `password.minLength` (that many segments, "At least {minLength} characters"; 15 is only the default), and "Checked for data breaches before it's saved" shows only when `breachCheck` is on. Standing: a state for removing the address, whose dialog says other devices will be signed out; code sign-in offered from the password step as "Email me a code" in the card's footer.

**A change on a turned-off password sets a new one (asked on 2026-11-15, from the second security review of gap 1).**

"Only a completed reset turns it back on" ruled out an admin turning the password back on and any automatic re-enabling. A signed-in person who has just confirmed their identity gives proof at least as strong as a reset, so `/email/password/change` on a turned-off password sets a new password and clears the turned-off state, as built, and like any change ends their other sessions with `credential_changed`. Any confirm-identity method they have is enough (passkey, provider or email code), never the turned-off password, which is refused; requiring an email code specifically would turn away a passkey, which is stronger proof than the mailbox. The profile's turned-off line offers "Set a new password" in place, through the same confirm-identity dialog; the sign-in page's reset stays the way back for someone who is signed out. Check: a turned-off password, identity confirmed by passkey, the password changed, then a sign-in with the new password. Normal review size. Confidence: 80%.

**Four points from the third security review of gap 1 (asked on 2026-11-15).**

1. *The confirm-identity email's words.* Subject: "Confirm it's you in {app}" (the approved mockup's). Heading "Confirm it's you" and lead "Enter this code in {app} to confirm it's you." Closing: "If you didn't ask for this, someone else may be signed in to your account. Don't share this code, and sign out your other devices from your account page." Only a signed-in session can ask for this code, so an unexpected one is real evidence someone else has access, and "nothing changes without the code" would reassure someone who should not be reassured. Normal review size. Confidence: 80%.

2. *Telling the codes apart: a separate route.* `POST {basePath}/email/reverify/verify` accepts only a challenge with purpose `reverify`, and only the challenge of the session that presents the bearer token. `/email/verify` accepts only sign-in-side purposes and ignores any bearer token completely. The purpose is then decided by the route, not inferred from whether a header happens to be present: a browser that is signed in and also holds a sign-in challenge cannot have one taken for the other, and neither kind of code can do the other's job. The challenge's own purpose check stays as a second line. Check: a signed-in browser holding a sign-in challenge submits each kind of code to the other route and both are refused. Security review size. Confidence: 85%.

3. *A correct password at `/email/reverify/password` resets the failure count.* "100 in a row" means 100 failures with no success between them, and a correct password is a success. Normal review size. Confidence: 85%.

4. *One reverification covers one sensitive change.* Completing an address change clears `lastVerifiedAt` (as built by the third review, which found that one reverification allowed any number of address changes), and `/email/password/change` also uses up the reverification. Restated: only the reverify flow sets `lastVerifiedAt`; the flows that use it clear it, as linking already did. Security review size. Confidence: 85%.

**A reverification is used up when a change starts (asked on 2026-11-15, from the fourth security review of gap 1).**

As built after the third review, a person could pass one reverification, start one or more address changes, then change the password or complete one address change, and still complete another pending address change with its code: two changes on one reverification. Two password changes sent together could also both pass the route's check before either cleared it. Ruled: the reverification is used up when a change starts, not when it completes, so nothing new is stored or compared.

- *Address change.* The storage operation behind `/email/add`, the one that inserts the verify-address challenge, checks that the reverification is recent and clears it in the same operation; if it is not recent, the operation refuses with `reverification_required` and inserts nothing. `/email/add/verify` stays bound to the session and the challenge, with no re-check. A second `/email/add` needs a fresh reverification.
- *Password change.* The check-and-clear sits in the same storage operation as the password write, so of two requests sent together the second finds the reverification already cleared and is refused.
- *Linking* keeps its existing check-and-clear at completion: it is already one operation, and the OAuth start writes nothing.
- *Earlier pending address changes.* A new `/email/add` voids every earlier unused verify-address challenge of that user, whatever the address. At most one address change is pending at a time.
- The cost: someone who mistypes the new address confirms their identity again before trying another. Acceptable for a rare action.

The principle for the other flows: anything that adds or replaces a way in uses the reverification up (linking, adding or changing an address, setting or changing a password, adding a passkey). Removals reduce access, so they keep using the recent window and stay as merged: removing a passkey, unlinking an account, and the admin's ban, unban and delete (an admin moderating several users in a row would otherwise confirm their identity for every action, and the window already protects against a stolen admin session).

The check: one reverification and two `/email/add` calls, the second is refused and only one change can complete; two password changes sent at once on one reverification, exactly one succeeds; reverify, start an address change, change the password, the password change is refused; after a new `/email/add`, the earlier challenge's code is refused.

Security review size. Confidence: 85%.

**The browser learns the password rules from `publicConfig` (asked on 2026-11-15, before the screens of gap 1 were briefed).**

The ruling that the password rule's bar follows `password.minLength` and that "Checked for data breaches before it's saved" shows only when `breachCheck` is on needs the browser to know both values, and as built `publicConfig` sent neither. Ruled: `publicConfig` carries both. Neither is worth anything to an attacker: one sign-up attempt with a short password, or with a known breached one, shows each; and a person is to be told why a password is refused, so the minimum is meant to be seen.

- *The shape.* A top-level member `password: { minLength, breachCheck }` beside `emailAuth`, mirroring the config, where the password block sits beside `emailAuth`. It is present only while `emailAuth.password` is on, and absent otherwise.
- *React's read.* Checked like the other known members: `minLength` a whole number within the config's own bounds (8 to 128), `breachCheck` a boolean; a malformed value is refused, as other known members are. When the member is absent the bar uses 15, the default, and the breach line is not shown. An older React ignores the member through the tolerant reader, and an older server does not send it.
- *The check.* `publicConfig` carries the member with the configured values when passwords are on and leaves it out when they are off; React draws the bar from `minLength` and shows the breach line only when `breachCheck` is true; an older React reader given the member still accepts the config; the screens are run once with `minLength: 10` to see that the bar follows it.

Normal review size. Confidence: 85%.
