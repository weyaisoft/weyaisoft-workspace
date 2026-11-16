# Evo Auth spec: review 18 (2026-11-16)

The spec author's design for gap 6 of stage 1 of `.design/competitor-gap-list.md`, username sign-in, asked for by the lead while the second step of gap 4 (autofill, review 17) was at security review. Review 15 section 4 gave it one line: "a second identifier for the same password account". This is the full design, in the form review 17 took: the build order is in usable slices (each step delivers a back-end piece with the screen that uses it, in both examples); there is no mockup step (the screens are states in the approved look, so every state and string is given here word for word); and section 9 walks every change of state. The author checked it against the code at main `f891cc4d`. Nothing is built yet; it is put to a design attack before any build.

## 1. What it is and where it sits

- **What a username is:** a second name for an email account's password. A person can sign in with username plus password where today they use address plus password. It isn't a new secret and it isn't a new account.
- **Where it lives:** a username belongs to a user who has an email account, because that's where a password hangs (`passwords.accountId`). A user without an email account can't have one.
- **Code it touches:** core's password routes and a new self-service route; the sign-in card, the sign-up card and the profile; the admin page; the hub's id_token; the server API; the webhook payload.

Confidence: 80%.

## 2. Settings

- **`usernames.enabled`:** a boolean, default false. `validateConfig` refuses it unless `emailAuth.password` is on, because without passwords a username signs nothing in.
- **`usernames.reserved`:** an optional list of up to 200 names. Each must pass the username rule; anything else is refused. It's added to a built-in list:
  - admin, administrator, root, system, support, help, security, staff, moderator, owner;
  - api, auth, login, signin, signup, logout, settings, account, me;
  - www, mail, null, undefined.
- **Comparing against reserved names:** lower-cased, with dots, hyphens and underscores removed, so `ad.min` is reserved too.
- **publicConfig:** gains `usernames: boolean`, always present. Older React ignores it.

Confidence: 85%.

## 3. The username rule

- **Characters:** a–z, 0–9, `.`, `_` and `-`, ASCII only. Anything typed is lower-cased first, so `Ada` becomes `ada`.
- **Length:** 3 to 30 characters.
- **Shape:**
  - it starts and ends with a letter or digit;
  - no two of `._-` sit side by side;
  - it isn't all digits, so it can't be confused with an id;
  - it never contains `@`, which is what lets one field take either an address or a username.
- **Look-alikes:** ASCII only means no letters from other alphabets standing in for Latin ones. Beyond that, nothing: `0` and `o` are different names.
- **Case:** stored lower-case only, matched lower-case, and shown as stored.

Confidence: 80%.

## 4. Storage

- **`users.username`:** optional, the stored form.
- **Index:** `by_username`, unique.
  - The storage operations enforce it by reading then writing inside one transaction, because Convex has no unique constraint of its own.
  - SQLite moves to schema version 9 with an index column and a unique index.
- **`emailChallenges.pendingUsername`:** optional, holding a sign-up's chosen name until its code is verified.
- **Clearing:** deleting a user clears `username` along with the other cleared fields, and the anonymised check covers it.

Confidence: 80%.

## 5. Routes, answers and the order of checks

All are POST except the reads. Each is mounted only while `usernames.enabled` is on, apart from the changes to existing routes.

- **`/username/sign-in`, with `{ username, password }`:**
  1. Check the body: 400 `invalid_request`.
  2. Normalise the username. A name that fails the rule goes straight to step 6's dummy hash and the same refusal; the rule is public, so this tells an attacker nothing.
  3. Peek `password_sign_in_address` for the client: 429.
  4. Read `readUsernameSignIn(username)`: the user, their email account's address and their password row. This read happens for every name.
  5. Peek `password_sign_in_account`, keyed by the account's address hash when the name was found, otherwise by the username's hash: 429. Keying by the address means the username and the address share one account bucket rather than doubling the tries.
  6. Verify the password, against the dummy hash when there's no password: 400 `invalid_credentials` for an unknown name, a wrong password or a turned-off password alike. A failure goes through the existing single `recordPasswordFailure` operation, counting both buckets and `failedCount`.
  7. On success, the same answer as `/email/sign-in/password`, second step included.

  An unknown name and a wrong password look identical to an attacker: same answer, same storage calls, same hashing work.
- **`/email/sign-up`:** gains an optional `username` member. The checks become:
  1. the body;
  2. the address;
  3. the username's rule (reason `username_invalid`) and the reserved list (reason `username_reserved`). These rules are public, so they come early;
  4. then the existing order: buckets, password rules, hash, challenge.

  The challenge holds `pendingUsername`. **No answer says whether a name is taken.** At completion (`/email/verify` or the link), the name is set if it's free. If it's taken, the account is created without it, and the answer carries `usernameTaken: true`, which only someone who has just proved the mailbox can see.
- **`/account/username`, with `{ username }` or `{ username: null }`:**
  - **Who:** signed in, with the self-service origin and CSRF rules, and only for a user with an email account (otherwise 400 reason `no_email_account`).
  - **Limit:** the `username_change` bucket, 10 per user per day, counting every attempt.
  - **No reverification:** a username is a name for a password the person already has, not a new way in, and the password still guards sign-in.
  - **Storage:** one operation checks the name is free and writes it, freeing the old one at once.
  - **Answers:** 200 `{ username }`; 400 with reasons `username_invalid`, `username_reserved` or `username_taken`; 429.
- **`/admin/user/username`, with `{ userId, username | null }`:** an admin sets or clears a name under the same rule, with the admin routes' existing confirmation rules, recorded with the admin as actor.
- **Reads:**
  - `GET /me` carries `username` or null;
  - the admin user read and list carry it;
  - the admin search gains `searchBy: "username"`, a prefix range on `by_username`.
- **Server API:** `AuthApiUser` gains `username`; `setUsername(userId, username | null)` applies the same rule, with no bucket.

**Known limit, stated plainly:** a signed-in person can learn whether a username is taken, at 10 tries a day per account. Usernames are public-facing identifiers in most products. What stays protected is the pair: sign-in never says whether a name exists, and sign-up says nothing before the mailbox is proved.

Confidence: 75%. What holds it down is that last limit.

## 6. Events and webhooks

- **Auth events:** `username_changed`, recorded for set, change, removal and admin clear, with the actor when it's an admin. No names are stored in the event.
- **Webhooks:** the user payload gains `username`, which fires `user.updated` through the webhook slot. `verifyWebhook` reads the field, and older receivers drop it.
- **Hub id_token:** `preferred_username` is the username when set, otherwise the login as today. A client using `evoHub()` maps it to its account's login, so a name change shows there at the next sign-in.
- **Access token:** no new claim.

Confidence: 80%.

## 7. Screens and every string

Built into the existing components in the approved look. Where an existing string says the same thing, the existing one wins.

**Sign-in card, while `usernames` is true**
- The field's label is "Email or username". Its `autocomplete` is `"username webauthn"`.
- A value without `@` goes to the password step. "Email me a code" is hidden there.
- "Forgot password?" opens the reset with the field empty, under the line "Enter the email address for your account."
- The refusal reads "That username, email address or password isn't right."

**Sign-up card, password form**
- New field "Username (optional)", with the hint: "3 to 30 letters, numbers, dots, dashes or underscores. You can sign in with it instead of your email address."
- Refusals:
  - invalid: "Use 3 to 30 letters, numbers, dots, dashes or underscores. Start and end with a letter or number."
  - reserved: "That username isn't available. Choose another."

**After sign-up, when the name was taken: state U1**, shown before the redirect.
- Title: "Choose another username".
- Body: "Your account is ready, but {username} was taken. Choose another, or skip and add one later from your account page."
- Field "Username", button "Save", link "Skip".
- Refusals use the same strings as the profile.

**Profile, "Username" section** (shown while `usernames` is true)
- **With no email account:** "Add an email address to choose a username."
- **Empty:** "No username yet" with the button "Add a username" and the line "Sign in with your username and password instead of your email address."
- **Set:** the name in plain text, with "Change" and "Remove". With no password set, a line underneath: "Set a password to sign in with your username."
- **Edit form:** field "Username" with the sign-up hint, buttons "Save" and "Cancel".
- **Refusals:**
  - taken: "That username is taken. Choose another.";
  - invalid and reserved: as on sign-up;
  - rate-limited: the existing line.
- **Remove dialog:**
  - title "Remove your username?";
  - body "You'll sign in with your email address instead. Someone else can then take this username.";
  - buttons "Remove" and "Cancel".

**Admin**
- **List:** the username under the display name.
- **Search:** a "Username" option.
- **User page:** a "Username" row with "Clear".
- **Clear dialog:**
  - title "Clear {name}'s username?";
  - body "They can choose a new one from their account page.";
  - buttons "Clear" and "Cancel".

Confidence: 75%.

## 8. Limits

- Sign-in by username shares the existing password buckets (point 5's keying).
- `username_change`: 10 per user per day.
- Sign-up keeps its existing buckets.
- No other new bucket.

Confidence: 85%.

## 9. State-change walk

What it stores: `users.username`, the unique index, `emailChallenges.pendingUsername`, and the sign-in card's choice between address and username.

- **`usernames.enabled` off after on:** the routes unmount and username sign-in stops. Names stay stored and come back into force when it's turned on again. `GET /me` and the admin still show them. `evo-auth-server check` prints a `WARNING:` line with the count.
- **`emailAuth.password` off:** the config refuses `usernames.enabled`.
- **`emailAuth.signUp` off:** no sign-up, so only the profile sets names.
- **Passkeys or second factor on:** a username sign-in is a password sign-in, so the second step applies exactly as for address plus password.
- **Password reset or change:** the name is untouched. It's a name for whatever the password now is.
- **Address change:** the password moves to the new account and the name stays on the user.
- **Email account removed** (unlink, under the last-method rule): the name stays but signs nothing in. The profile shows the no-email-account line; adding an address brings it back.
- **Passkey removed, account unlinked, second factor set up or removed:** nothing, because the username touches only the password way in.
- **Ban:** the name is kept, so nobody can take a banned user's name, and username sign-in is refused as for any banned user.
- **Delete:** the name is cleared and freed.
- **Admin ends every session:** nothing to do.
- **Two sign-ups at once for one name:** the first completion gets it, and the second gets `usernameTaken` and U1.
- **A profile change racing a sign-up:** the one-operation write decides; the loser gets `username_taken` or U1.
- **The same address twice:** the existing rules apply, and `pendingUsername` goes with whichever challenge completes.
- **An expired challenge:** its pending name never existed anywhere else.
- **A name that becomes reserved after it was set:** it's kept, because the reserved list applies only to new choices, and `check` lists it.
- **The hub:** its own sign-in page offers the username like any app, and clients see it as `preferred_username`. The chooser page has no field and is unchanged.
- **Passkey sign-up users:** they have an email account, so they can add a name, and sign in with it once they set a password.
- **Provider-only users:** they see the no-email-account line until they add an address.

## 10. What stays out

- **Usernames required for everyone:** it needs a set-up step at every sign-in for existing users, the same shape as `secondFactor.required`. An app can require one in its own UI through the server API.
- **Sign-in by username with an emailed code or link, or reset by username:** the code route can't look a name up without changing its equal-work rule, and the person can type their address.
- **A hold on freed names:** nothing is sent to a username, so a taken-over old name receives nothing.
- **Unicode usernames:** look-alike letters.
- **A directory of users or public profile pages:** the app decides what it shows.
- **An availability check before the mailbox is proved:** it would let anyone learn which names exist without proving anything.

## 11. Build order

1. **Profile and sign-in.**
   - **Scope:** the storage field and index (SQLite v9, Convex index); `/account/username` and `/username/sign-in`; `GET /me`; the sign-in card's field; the profile section; both examples with it on; the docs.
   - **Usable result:** add a username in the profile, sign out, sign in with it.
   - **Review:** security.
   - **Tests:**
     - an unknown name, a wrong password and a turned-off password give the same answer and the same storage calls;
     - the address and the username share one account bucket;
     - the uniqueness race;
     - the rule's cases, including `@` and all digits;
     - the reserved list with punctuation removed;
     - the second step after a username sign-in;
     - a three-engine browser run in the VM;
     - screenshots of the profile's states and the card, light and dark.
2. **Sign-up with a username.**
   - **Scope:** the sign-up field, `pendingUsername`, completion's taken case, the U1 state, both examples.
   - **Review:** security, because sign-up is enumeration-sensitive.
   - **Tests:**
     - a taken name gives the same start answer as a free one;
     - two completions racing for one name;
     - U1's save and skip;
     - screenshots.
3. **Admin, hub, webhooks and server API.**
   - **Scope:** the admin read, search, page row and clear; the hub's `preferred_username`; the webhook field and `verifyWebhook`; `setUsername`; the `check` warning lines.
   - **Review:** normal.
   - **Tests:**
     - search by prefix;
     - clear with an actor event;
     - the id_token carrying the name;
     - a webhook with the field verified, and an older reader dropping it;
     - screenshots of the admin states.

Complexity: Medium · Confidence: 77%. What holds it down: the accepted limit that a signed-in person can probe whether names are taken (section 5), and the alias model's reliance on an email account. The author's recommendation: point the design attack at section 5's known limit and at the shared account bucket, the two places where this design takes a position a reviewer may push back on.

## 12. Rulings on the design attack, before any build

A reviewer read sections 1 to 11 against the code at main `fd0e8ff2` on 16 November 2026, as an attacker, an operator and a builder, and raised thirteen points, three of them security holes. The lead put them to the author the same day with the reviewer's proposed rulings as defaults; the author ruled all thirteen as proposed. Two correct the author's own text: section 5's account-bucket keying (point 1) and its stated limit (point 6). Where a ruling here differs from sections 1 to 11, this section wins.

**Holes**

1. **The account bucket is keyed by the identifier that was typed, not shared.** As section 5 step 5 and section 8 had it, ten wrong passwords at `/username/sign-in` for a found name filled the bucket keyed by that account's address hash, after which the address route (which checks `password_sign_in_account` before it reads anything) answered 429 at once for the real address and `invalid_credentials` for every other: anyone could tie a username to its address, or the reverse, and lock the person out of both ways for 15 minutes. Ruled: `password_sign_in_account` is keyed by the username's hash for `/username/sign-in`, found or not, and by the address's hash for the address route, so both peeks run before the read, as the address route does today. An attacker gets 10 tries per identifier; the per-password count of 100 failures is still shared and still caps the total across both ways in. On success `issueSession` gets the email account's subject, so the success bucket is not doubled. The bucket's doc line is updated. Section 11's test "the address and the username share one account bucket" becomes "a full username bucket does not change the address route's answer", and it is the first test written. Confidence: 85%.
2. **A name that fails the rule is answered at once** with 400 `invalid_credentials`: no hash and no storage call. Section 5 step 2 sent it to the dummy hash past the client-bucket check, so anyone could make the server run a full password hash per request with no limit. The rule is public, so the quick answer gives nothing away. Confidence: 90%.
3. **Changing or removing a username needs a recent reverification;** setting the first one, U1 included, needs none. Without it, someone at an unlocked, signed-in browser with an account of their own could remove the victim's name and take it for good. It uses the recent window and does not use it up. The profile's Change and Remove try the server first and open the confirm-identity dialog only on a 403, as "Turn off" two-step sign-in does. Confidence: 80%.

**Lock-outs and losses**

4. **The 100-failure ceiling stays** as ARC-0101 chose it: anyone who sees a username can switch that person's password off until a reset by email, at 10 tries per 15 minutes. Section 5 states this beside the known limit, and the guide says it. With point 1, attacking the username no longer locks out sign-in by address for 15 minutes. Confidence: 80%.
5. **A user without an email account can release a held name.** `/account/username` accepts `{ username: null }` without an email account; in that state the profile shows the held name with Remove, plus the no-email line. Section 9's "adding an address brings it back" becomes "adding an address and setting a password brings it back", because unlinking deletes the password. Confidence: 85%.

**Gaps**

6. **The known limit, reworded:** anyone willing to make accounts can learn which names are taken. Plus addressing lets one mailbox make any number of accounts, and every sign-up completion reveals `usernameTaken` without touching `username_change`. Usernames are public; nothing in the design may rely on names being hard to find out. Confidence: 85%.
7. **Where U1 appears:** both `/email/verify` and `/email/verify-link` return `usernameTaken` in either answer shape; the code step or the link page shows U1 once the person is signed in; when a second step comes first (`secondFactor.required`), the flag goes through the step handoff and U1 shows after that step. Confidence: 80%.
8. **The sign-in card's field:** while usernames are on it is `type="text"`; the address check runs only on a value containing `@`; a value without `@` that fails the username rule is refused on the card with the refusal string and no request is sent; `autocomplete` is `"username webauthn"` while usernames are on and autofill's `"email webauthn"` otherwise. Confidence: 85%.
9. **The admin route only clears,** taking `{ userId }`, with the `admin_write` bucket and a recent reverification, as ban does. The server API's `setUsername` applies the character rule but not the reserved list, since it is the app's own code. Confidence: 80%.
10. **A deleted user's name is freed at the start of deletion:** cleared in `deleteUserStart`, in the same write as `deletedAt`, and added to `isAnonymised` and to the anonymising patch. Confidence: 85%.
11. **The sign-up body while usernames are off:** a body carrying `username` gets 400 `invalid_request`; completion sets a pending name only while `usernames.enabled` is on. Confidence: 85%.
12. **A webhook without the field** (a delivery signed before the upgrade): a missing `username` reads as null and is never refused. Confidence: 85%.
13. **The built-in reserved list drops `me`,** which has 2 characters and so can never be chosen. Confidence: 90%.

**Build order:** still three steps. Step 1 takes points 1, 2, 3, 5, 8 and 10 (point 10 is a storage change), at security review. Step 2 takes points 7 and 11. Step 3 takes points 9 and 12. Points 4, 6 and 13 change text and the list only.

**Mixed versions:** the server and React can be different versions in one deployment, so step 1 shows that a reader accepts a publicConfig carrying `usernames`: it cites IMP-0081's existing test of unknown members if that covers it, and adds one otherwise.

What the reviewer could not check: the Convex component's schema validators for a new event type and the `users` index; React's publicConfig reader; the full construction of the hub's code user in `storage/flows/hub.ts`; the real cost of the password hash on Convex or Node.

## 13. The readings of records pass 39, confirmed

Records pass 39 wrote this review into the planning records (BRN-0107, REQ-0200 to REQ-0209, ARC-0134 to ARC-0143, IMP-0119 to IMP-0121, TST-0210 to TST-0223) and took a reading in sixteen places where an implementor would otherwise have had to guess. The lead put them to the author on 16 November 2026, while step 1 was being built; the author confirmed all sixteen as read. Confidence: 85%.

1. The refusals `username_invalid`, `username_reserved`, `username_taken` and `no_email_account` are reason values on a 400 `invalid_request`, as the other password routes answer. `/username/sign-in`'s refusal is the existing `invalid_credentials` answer the address route gives.
2. The sign-in card trims what is typed before applying the rule, as it does the address; core's rule trims nothing.
3. While usernames are on, the password step's refusal reads "That username, email address or password isn't right." in place of the existing `passwordRefused` line, for an address as well as a username: one line for both kinds of input, because one field takes either.
4. The reset line "Enter the email address for your account." applies only when the password step was reached with a username; reached with an address, "Forgot password?" behaves as before.
5. The password step's other existing strings, "Use a different address" included, stay.
6. `/account/username` is mounted only while `usernames.enabled` is on, unlike `/account/name`. A person cannot release a name while the setting is off; nothing uses a name then, and nobody can claim it then either.
7. The server API's `setUsername` records `username_changed` with no actor.
8. The warning lines come from `evo-auth-server check` only, since only the server's check can read stored names: one `WARNING:` line with the count of stored names while `usernames.enabled` is off, and one listing the names the reserved list would now refuse.
9. The admin search by username follows the existing search rules (its bucket, page size and cursor), as a prefix range on `by_username`.
10. The hub's code user takes the username as its login when one is set, so `preferred_username` follows; the build checks `storage/flows/hub.ts` for how the code user is made.
11. New browser spec files are named by feature: `usernames.spec.ts`, `server-usernames.spec.ts`, `usernames-shots.spec.ts`. Each step also reruns the existing spec files that sign in through the card's field, because its label changes: `password.spec.ts`, `server-password.spec.ts`, `email-signin.spec.ts` and `server-email-signin.spec.ts`.
12. TST-0121 already covers an older reader given an extra `publicConfig` member, so step 1 cites it and adds only the new reader's cases (a config without `usernames` reads as false).
13. The `usernameTaken` flag reaches U1 after a second step through React's step handoff, so a reload during the second step loses it and U1 is not shown; the person adds a name from the profile. Accepted.
14. A removal for a user with no name, and a set to the name already held, change nothing, answer 200 and record no event; every attempt still counts toward `username_change`.
15. A change or removal needs a recent reverification when the user already holds a name; the first name needs none; a set to the name already held needs none.
16. On passkey sign-up's link landing, a rate-limited Continue shows S2's existing "Too many requests. Wait {n} minutes, then try again." line (review 17's, written into the records in the same pass).

**The lanes and the browser run.** The owner set work in three lanes on 16 November 2026, with VM work in its own lane, so a step's builder writes the browser spec files and a separate agent runs them in a VM after the hand-over. Nothing in this design depends on the builder seeing the browser run. Three conditions keep the split sound: the builder's hand-over says what each spec case proves, so a fault in a spec can be told from a fault in the product; the VM agent may fix selectors, waits and set-up in a spec file but never weakens or removes an assertion, which goes to the lane's reviewer as a possible product fault; and the VM agent takes the screenshots the design asks for, since those are the visual proof.

## 14. Rulings on the build of step 1 (2026-11-16)

Step 1 (IMP-0119) was built on branch `t3/username-step-1`, head `17bd4f86`. Its builder handed over seven places where the design, a ruling and the code said different things (D1 to D7) and thirteen choices no ruling settled (C1 to C13); the lead added one question about joining main in (M1). The author checked C2, C3 and M1 against the branch before ruling. Seventeen points stand as built; three change (D6, C3, C8). No browser case had run and nobody had seen the screens when these were ruled, so they rule behaviour and wording, not layout.

**Changed**

- **C3. A change or removal that needs the confirmation uses it up.** As built, `changeUsername` left the confirmation window as it was and documented that (`storage/flows/username.ts:81-82`). Every other change that needs a recent confirmation clears `lastVerifiedAt` in the same operation (`email.ts:282`, `link.ts:129`, `passkey.ts:282`, `password.ts:352`, `second-factor.ts:280` and `:412`), as review 15 section 5 rules. Built instead: on a replace or a removal that passed the check, the same operation sets `lastVerifiedAt: undefined`; setting a first name (no confirmation needed) and an `unchanged` answer leave it as it is; the doc comment is corrected; one contract case shows that a second change straight after the first asks for confirmation again. 90%.
- **D6. The existing browser cases assert the new refusal wording exactly.** With usernames on in both examples the address route's refusal reads "That username, email address or password isn't right." too. As built, the existing password cases accepted either wording through a shared `PASSWORD_REFUSED` matcher in `tests/acceptance/app/email-fixtures.ts`. That matcher is removed, because it would let the wrong string through; the old wording is proved by the React unit tests with usernames off. 95%.
- **C8. The sign-in card's placeholder is empty while usernames are on.** The mail icon stays. An address-only example under "Email or username" tells people a name won't work. With usernames off it stays `name@example.com`. 80%.

**As built**

- **D1.** The refusal sentence is shown alone while usernames are on, with "Forgot password?" beside the field; it has no reset link inside it. 90%.
- **D2.** A name the rule refuses is refused under the field (`aria-invalid` on it), and the line is the one refusal string, not the rule. The field takes either form: someone who mistypes an address would otherwise be told what a username may hold, and one string matches what the server answers. 85%.
- **D3.** Coming back from a provider to remove a name shows the new string `usernameRemoveReturned`: "You confirmed with {provider}. Confirm once more to remove this username." 85%.
- **D4.** The profile's rate-limited line is `orgRefusedRateLimited`, the line the Name section uses. 90%.
- **D5.** The remove dialog's button says "Remove". 85%.
- **D7.** The hub's copies inherit usernames on from the example config, so the hub's sign-in page shows "Email or username" and takes a name by the same route. Step 3 adds `preferred_username`. 85%.
- **C1.** The username bucket's subject is `accountSubject(USERNAME_SUBJECT, name)`, apart from the address's. 90%.
- **C2.** `/account/username` checks the bearer and caller, then the body, then the `username_change` bucket, then the rule and the reserved list, then storage. A malformed body is not counted; a change to the name already held, or a removal with none held, is counted and records no event, as the other per-user buckets count before storage. 85%.
- **C4.** `GET /me` always carries `user.username`, the name or null. 90%.
- **C5.** The shape check lives in `packages/core/src/storage/username-rule.ts`, re-exported from `src/usernames/rule.ts`. 90%.
- **C6.** The new string `usernameFailed`: "Couldn't save the username. Try again." 90%.
- **C7.** The Change confirm dialog reuses `passkeyReverifyTitle` and `confirmIdentityNeeded`. 90%.
- **C9.** The profile editor's field uses `autocomplete="off"` and `name="new-username"`. 85%.
- **C10.** The Username section sits after Password; its no-password line is the row's second line. 85%.
- **C11.** Focus after Save or Remove goes to the row's own control once `GET /me` shows the new state; after Cancel at once. 85%.
- **C12.** Profile actions `username-change` and `username-remove` carry the provider round trip. 85%.
- **C13.** The session subject is worked out only on a successful username sign-in, and the session is the email account's. 90%.

**M1. The join with main: confirmed, and nothing in review 17 section 15 changes.**

- While usernames are on the field is `type="text"`, `autocomplete="username webauthn"`, labelled "Email or username"; while off it is `autocomplete="email webauthn"` as main has it. `username webauthn` is the order the WebAuthn specification shows for a conditional-mediation field, with `webauthn` last.
- The autofill hook is wired in both cases and starts the same way whatever the field is labelled.
- A passkey picked from the autofill list signs in its own account, whatever was typed.
- When Continue takes a name to the password step, the pending autofill request ends exactly as it does when Continue takes an address.

85%.

### Rulings on the built screens, after the browser run (2026-11-16)

Main was joined into the branch (head `a1637b55`) and a VM agent ran the browser cases in Chromium, Firefox and WebKit and took the 72 screenshots (`temp/username-step-1/vm-run.md`). Three points from the screenshots, ruled by the author after looking at the images:

- **P1. The password step's back link.** A new string, used only on the password step, whenever usernames are on, whatever was typed: key `usernameDifferentEntry`, "Use a different email or username". `emailDifferentAddress` ("Use a different address") is also used by the email-code step and by passkey sign-up, which only ever take an address, so it stays there; with usernames off the password step keeps it. One React unit case for each of the two settings. 90%.
- **P2. The Username row with no email account** becomes a plain line like Password's: "Add an email address to choose a username.", with no icon and no shaded box. The shaded box with an icon stays for empty states that offer a button. 90%.
- **P3. The card's refusal under the field keeps its string and its place.** The stylesheet gives the field-error text `text-wrap: balance`, for every field error, so the line breaks into two even lines. `U-card-invalid` is retaken in light and dark to show it. 85%.

## 15. Rulings on the build of step 2 (2026-11-16)

The builder's hand-over (`temp/username-step-2/handover.md`, branch `t3/username-step-2` at `970bc728`) listed two places where the design and the build may differ, fourteen choices of its own and one triage case. The spec's author read the hand-over and `usernameTaken.tsx` on that commit and ruled as below. Most stands as built; A1 and A3 change, and reviewer A builds them. The look of the field and of U1 is ruled after the browser run, as section 14's screens were.

- **A1. The taken name may cross to the sign-in page in the tab's `sessionStorage`, with a time limit and a clear-on-mount.** A `SignUp` on its own page moves the browser to `signInUrl` for a second step, so the page that held the chosen name is gone; the built hand-off keeps it under `evo-auth:username-taken` and reads it once. It holds only the person's own typed name, in their own tab.
  - The value is stored with the time it was kept. `takeTakenUsername()` ignores and removes a value older than 10 minutes, the pending sign-in's lifetime: past that, the step it belongs to is gone.
  - Any `SignIn` mount without the step marker removes the key, so a person who never reaches the second step does not carry the name into a later sign-in.
  - Unit cases: read once; expired; cleared by a mount without the marker.
- **A2. U1 gets its own token from `POST /token`, on one condition:** the token is held only in U1's memory, never broadcast and never handed to the provider. If the provider adopted it, the page would turn signed in; `SignIn` renders nothing while signed in, so U1 would disappear in the middle of the step. The rotation is the ordinary one, and a later provider refresh reads the new cookie.
- **A3. When the taken name cannot be recalled, U1 shows without naming it, and is not skipped.** A person who is not told will try to sign in with a name they do not hold. The server's answer still carries `usernameTaken`, so U1 knows a name was taken even when storage is blocked or the link was opened in another browser.
  - New key `usernameTakenBodyUnnamed`: "The username you chose is already taken. Choose another, or skip. You can add one in your profile."
  - The rest of U1 is unchanged. A unit case covers blocked storage and the link page opened in another browser.
- **A4. A name that becomes reserved between the start and the completion stays triage.** A real person meets it only if an operator reserves that exact name inside the 10-minute window.
- **B. The builder's fourteen choices are confirmed** (B4 is A2, B5 is A3 as changed, B6 is A1 with its additions, and B12 gains A3's fifth string).
  - **B1.** A name set at sign-up records `username_changed`, the same event as a profile set.
  - **B2.** The name is in the new user row before `onUserCreated` runs.
  - **B7. As built, corrected the same day.** The sign-up card's address field keeps `autocomplete="username"` in every case, as it already does on main; the username field keeps `name="new-username"` and `autocomplete="off"`. A password manager reads `username` as the identifier to save, which is right for an address too: the address always signs in, while the name may be taken and dealt with in U1. The first ruling made the address field's value depend on the setting (`email` while usernames are off); the lead checked `signUp.tsx` on main, found `username` in both forms, and the author withdrew that half, since it would have changed every app with usernames off.
  - **B9.** The browser cases leave out the reserved refusal; unit tests and the network-faked screenshot cover it, and the suite's rule against logged 4xx stays as it is.
- **C.** `docs/email-password.md` now says a username change or removal uses the confirmation up, as section 14 C3 rules (main, `f8cabe03`).

Confidence: 85% (the author's).

### Rulings on the built screens of step 2, after the browser run (2026-11-16)

The VM agent joined main into the branch, ran the listed spec files in Chromium, Firefox and WebKit and took the 36 images in `temp/username-step-2/shots/` (`temp/username-step-2/vm-run.md`). It found two faults in the screens; the author looked at `U-taken-light.png`, read `withName` and the example's sign-in and sign-up pages on `35654d09`, and ruled:

- **P4. A username inside a sentence never breaks.** In U1's body the bold name split at its dash ("shots-" then "taken.chromium"). `withName` wraps the name in `<b data-evo-username="">`, and the stylesheet gives `[data-evo-username]` `white-space: nowrap`. The rule caps a name at 30 characters, which fits the 318 px column at that size. The same attribute goes on every place a username sits inside running text: U1's body and the profile's confirm dialog. The password step's chip is its own element and is untouched. Addresses do not get the rule: an address can run to 254 characters and must be allowed to wrap. `U-taken-*` is retaken in Chromium and WebKit.
- **P5. The app's header stays as built while U1 is open, and U1 hands the session to the provider if the person leaves.**
  - While U1 shows, the example's header still offers "Sign in", because the provider has not adopted the session (A2). Adopting it while U1 is open does not work: the example's `/sign-in` page wraps `SignIn` in `<SignedOut>`, and apps commonly do the same, so the card and U1 with it would unmount the moment the provider turned signed in. A2's condition stands while U1 is open.
  - The defect to fix is what follows a press on a header link: the next page shows the person signed out until a full reload. So U1 calls the provider's `getToken({ force: true })` when it unmounts, unless Save or Skip has already sent the browser on a full page load. The provider refreshes from the session cookie, adopts the token and broadcasts it as usual, and the page the person moved to shows them signed in.
  - The name is not set on that path; the person can add one in the profile.
  - A unit case: an unmount without Save or Skip makes exactly one forced refresh, and Save or Skip makes none. A browser case: from U1, a press on the header's Profile link shows the profile signed in.
- **Standing as built:** the field's refusal wraps narrower than the hint it replaces, which is section 14 P3 working as ruled. Triage, not findings against this branch: the committed `packages/convex/src/component/_generated/component.ts` differs from a fresh generation in member order and in the line wrapping of four members this branch did not touch (the two members it edited by hand are identical to the generated ones); and `postCode` and `postLink` in `tests/acceptance/app/email-fixtures.ts` leave a response body unread, the pattern that hung Chromium in `hasSession()`.

Confidence: 85% (the author's).

### P5 as built: a forced `getToken` while signed out (2026-11-16)

P5 rested on a premise the author had not checked in the provider, and reviewer A found it false: a signed-out provider answered `getToken({ force: true })` with null and made no request, so U1's call on unmount did nothing. Reviewer A changed the public `getToken` (`t3/username-step-2`, commit `d094c640`), and the author read that commit and every forced `getToken` call site at `88959a9c` and confirmed it.

- **The change stands, as a public change.** While signed out, a forced call starts a refresh only when the `uat` cookie names a session other than the one it named when the tab became signed out, and never after an identity discard. Every other signed-out call answers null with no request, as before. This is the rule the provider already uses to adopt a token another tab broadcasts, so it is not a special case for U1, and it also corrects a second real state: a signed-out tab that missed a broadcast now adopts on its next forced call. An internal method for U1 would have put the same rule in a second place. `CHANGELOG.md` lists it under "Changed".
- **The guard is enough.** An app's own forced call while signed out makes one refresh request, and only when `uat` names a new session. A refused refresh cannot loop: every sign-out path records the current `uat` again, so the same value no longer counts as new. A transient failure (network, `rate_limited`) leaves the tab signed out with the recorded value unchanged, so each later forced call by the app makes one more request; the provider makes no forced call of its own while signed out, so that is bounded by the app's calls and the refresh bucket.
- **Two more unit cases:** refused, then forced again, makes no second request; a transient failure, then two forced calls, makes exactly one request each and none without a call.
- **Nothing in review 19 or review 22 changes behaviour.** `AuthRefresh` never calls `getToken`. `useFreshSession` and review 22's `useFreshRetry` call it after an action answered `unauthenticated`; a signed-out tab whose `uat` names a new session now adopts it and the retry succeeds, which is the right outcome. Every forced call inside the React package runs while signed in.

Confidence: 87% (the author's).

## 16. Rulings on the build of step 3 (2026-11-16)

Step 3 (IMP-0121) was built on branch `t3/username-step-3` at `7d4caded`. The builder met six places the spec or the records could be read two ways and made thirteen choices nothing settled. The author ruled on each, having read the admin write path on that commit. Everything stands as built except A4.

**Read two ways**

- **A1. As built.** One operation, `changeUsername(tx, changer, username)`, with a `UsernameChanger` of `{ sessionId, maxAgeSeconds }` or `{ userId, actorUserId }`, shaped like `SecondFactorRemover`. The admin path checks no reverification in storage, because the route already checked the admin's, and records `actorUserId` on the event. A missing or deleted user answers `not_found`; no session is written. 90%.
- **A2. As built.** ARC-0141 is right, and TST-0222 runs on both stacks. The server example gains `/admin`, `admins: { userIds: [] }` and the README paragraph. 85%.
- **A3. As built.** The existing test that drops unknown members proves an older reader drops the webhook's `username`. 90%.
- **A4. Changed.** The hub's `preferred_username` carries the username only while `usernames.enabled` is on. With it off, the claim is the login, as before. Section 13 point 6 says nothing uses a name while the setting is off; publishing it to client apps would be a use. The hub's code-user construction reads the setting, with one unit case each way. 85%.
- **A5. As built.** The contract case runs on all three adapters, Convex included, so the component's `admin.test.ts` only needs its key list. 85%.
- **A6. As built.** The screens are the same `AdminPanel`, so the Convex example's screenshots cover TST-0223, as in step 2. 85%.

**Choices nothing settled**

- **B1. Confirmed.** `setUsername`'s outcomes are `set`, `changed`, `removed`, `unchanged`, `invalid`, `taken`, `no_email_account` and `not_found`. It lower-cases its input, throws a `TypeError` for a non-string, and works for banned users and whatever `usernames.enabled` says. It is the app's own server code, as point 9 ruled.
- **B2. Confirmed.** The admin's confirmation is kept after a clear, as for ban and the other admin writes.
- **B3. Confirmed.** `searchBy=username` is not gated by the setting on the server; the React admin page shows the Username search option only while usernames are on.
- **B4. Confirmed.** The admin list line puts the username before the login.
- **B5. Confirmed, with one case to add.** The Username row shows when a name is held or usernames are on; Clear shows only while usernames are on, a name is held and the user is not an admin. The server already refuses any admin write aimed at the caller or at a listed admin, before any storage write (`write()` in `packages/core/src/admin/index.ts`). The clear must go through that same path. One unit case proves a clear aimed at an admin answers `invalid_request` with nothing written and no event. Hiding the control in React is cosmetic, not the protection.
- **B6. Confirmed.** The fifteen new strings, and the dialog's "x" icon with the danger tone.
- **B7. Confirmed.** `isReservedUsername` is exported from `@evo-auth/core`; the function is pure and is in the export check.
- **B8. Confirmed.** The check command's reserved-list warning prints whatever `usernames.enabled` says, as point 8 asks.
- **B9. Confirmed.** `username_changed` shows by its raw name in the admin's event list.
- **B10. Confirmed.** The username search is a prefix range on `users.by_username` with the cursor prefix `usernames.`, the existing minimum-term rules, deleted users left out and the banned filter honoured.
- **B11. Confirmed.** The server example's users table does not store the username.
- **B12. Confirmed.** The server test stack's `listAdmins` and `requireSecondFactor` keep each other's setting.
- **B13. Confirmed.** No header link to `/admin` in the server example; its README says how to reach it.

**The rest as built, confirmed:** the clear route answers `{ done: true }` for removed or unchanged and 404 for not found, needs `admin_write` and a recent confirmation, and is mounted only while admin routes and usernames are both on. No cookie name was added and SQLite's schema version stays 9. 90%.

**What the code changes:** A4's setting check in the hub's code-user construction, with its two unit cases, and B5's unit case.

Confidence: 87% (the author's).

### Rulings on the built screens of step 3, after the browser run (2026-11-16)

A VM agent ran the three admin spec files and the screenshot spec in Chromium, Firefox and WebKit on `7d4caded` and took 38 images. The lead put five screen points to the author. S1 to S3 change: each is this task's own wording or layout. S4 and S5 stay: both are existing behaviour every admin screen shares.

- **S1. Changed: with usernames on, the two lines mention usernames.** Subtitle: "Find a user by id, login, username or email, end their sessions, or ban or delete them." Search footer: "Login, username and email match from the start · a user id matches in full". Both are new keys, named after the existing ones with `WithUsername`. The existing strings stay for usernames off, so those apps see no change. 90%.
- **S2. Changed: the username gets its own column.** While usernames are on, a "Username" column sits between User and Providers. It shows the name, or "—" when there is none, as the Email column does. The list line's second row goes back to the login alone, as before step 3. This replaces B4. 85%.
- **S3. Changed: the dialog's title names the username being cleared, not the person.** `clearUsernameTitle`: "Clear the username {username}?", with the name in `data-evo-username` so it never breaks (section 15 P4's rule). The body ("They can choose a new one from their account page.") and the person card under it stay, so the dialog still says whose name it is. 90%.
- **S4. Left as built, logged once.** Every admin confirm button resizes with its busy label ("Ban" to "Banning…", "Delete user" to "Deleting…", "Clear" to "Clearing…"), so Cancel moves in each dialog. The fix belongs once in the shared confirm button, which should hold the width of the wider of its two labels. Triage, not this task. 85%.
- **S5. Left as built.** The toast's place is the admin page's existing one, and it covers a label only for a moment. 85%.

Two faults the screenshots show in the server example need no ruling and go to the review as bugs: its `/admin` page is squeezed into a narrow column, because its stylesheet lacks the admin-width rule the Convex example has; and the admin's own row in its list shows no display name.

After S1 to S3 are built, `A-list`, `A-search`, `A-clear` and `A-clearing` are taken again in light and dark.

### After review round 1 of step 3 (2026-11-16)

Reviewer A built A4 and S1 to S3 and fixed the server example's squeezed admin page (branch `t3/username-step-3` at `40cd57e4`). The screenshots were retaken. The author ruled on three further points.

- **B5. Met by the existing case.** `packages/core/test/admin/username.test.ts` already aims a clear at the caller and at a listed admin, gets 400 `invalid_request` and finds nothing written. No new case is added.
- **T1. Changed: the dialog's note names the username.** `clearUsernameReturned` becomes "You confirmed with {provider}. Confirm once more to clear the username {username}.", with the name in `data-evo-username` so it never breaks. That matches the title; the person card above still says whose name it is. 90%.
- **T2. Left as built, with one addition.** The Username column cuts a long name with an ellipsis, as the Email column does, and the user page shows the full name. The cell carries the full username in a `title` attribute, so hovering shows it. Widening the column for a 30-character name would squeeze User and Email at 1440 px. 85%.

After T1 and T2 are built, `A-clear-returned` and `A-list` are taken again.
