# Two-step sign-in

Two-step sign-in asks for a second proof after the first one: a 6-digit code from an authenticator app, a backup code, or a passkey. This page is for a developer switching it on. It says what it does and what it refuses, and it is written so you can reason about its security without reading the code.

It is off until you turn it on. With it off, no route, cookie or table row of it is used.

## Switch it on

```ts mount=node
import { type EmailSender, validateConfig } from "@evo-auth/core";

declare const send: EmailSender;

export default validateConfig({
  publicUrl: "https://app.example.com/auth",
  email: { sender: send },
  secondFactor: { enabled: true },
});
```

1. Set `EVO_AUTH_SECOND_FACTOR_KEY` where the auth endpoints run (see [The key](#the-key)). `evo-auth init` writes one. `createAuth` refuses to start without it while `enabled` is on, and `evo-auth check` names it.
2. Set `secondFactor.enabled` to `true`.
3. Set `email.sender` if you want the person told about changes to their second factor (see [The notices](#the-notices)). Nothing needs it to work.
4. On Convex, pass `emailJob` to `registerRoutes` while `enabled` is on and `email.sender` is set: the notices are sent by it (see [Convex](convex.md#sending-email)).

| Setting | Default | What it does |
| --- | --- | --- |
| `secondFactor.enabled` | `false` | A signed-in user may turn on two-step sign-in for themselves. Adds the routes in [The routes](#the-routes). |
| `secondFactor.required` | `false` | Every user must have a second factor. Needs `enabled`: `validateConfig` refuses `required` without it. A user who has none is taken through set-up during sign-in, before they get a session. |

[The reference](reference/configuration.md#secondfactor) has the limits. `publicConfig` carries `secondFactor: { enabled, required }`, and only while `enabled` is on.

Turning `enabled` off again stops the routes (they answer the generic 404) and stops enforcing every second factor already set up: those users sign in with the first factor alone, and confirm their identity for a sensitive action as anyone without a factor does: a password, a provider and an emailed code work for them again. Their factors stay stored and are enforced again when the setting is turned back on. `evo-auth-server check` prints a `WARNING:` line with the number of such users and still exits `0`, because turning the setting off can be deliberate and a failing check would block a deploy with no way to say so (see [The command line](command-line.md#evo-auth-server)). Remove leftover factors with `evo-auth-server users second-factor remove` or the server API's `removeSecondFactor` (see [Recovery](#recovery)); the admin route is not mounted while the setting is off.

## The key

`EVO_AUTH_SECOND_FACTOR_KEY` seals every authenticator secret and every backup code before it is stored. While the key is being replaced, `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS` holds the old one, with the same rule, and what the new key does not open is opened with it. It is base64url text that decodes to at least 32 bytes, the rule of `EVO_AUTH_SECRET`, and it must differ from `EVO_AUTH_SECRET` and from `EVO_AUTH_PASSWORD_PEPPER`. Set it on the Convex deployment, or in the standalone server's environment. The app server does not read it.

It is its own variable, and it is not derived from `EVO_AUTH_SECRET`, for the same reason as the password pepper: `EVO_AUTH_SECRET` can be replaced, and a replacement would then make every authenticator secret unreadable and lock everyone out of their second factor.

**Replacing `EVO_AUTH_SECOND_FACTOR_KEY` asks nothing of your users.** You set the old value as `EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS` and a new key, and codes keep working under either key. Each person who passes a step moves to the new key, a reseal moves everyone else, and then you remove the previous key. The steps are in [Rotating secrets](rotating-secrets.md#replacing-evo_auth_second_factor_key). A stored value that opens under neither key answers `503 unavailable`.

## Which sign-ins lead to a second step

A second step follows every first factor except a passkey: a password, an emailed code or link, and a provider. A passkey sign-in already carries user verification, which is two factors. Providers are included on purpose: a taken-over GitHub account is what a second factor on your app should stop.

Whether the step applies depends on the user:

| | Has an authenticator | Has a passkey, no authenticator | Has neither |
| --- | --- | --- | --- |
| `enabled` only | second step | none | none |
| `required` | second step | second step, with the passkey | set-up first |

- **Having a passkey does not turn two-step sign-in on.** Someone who added a passkey for sign-in is not suddenly asked for one after their password. Two-step is on for a user once they have set up an authenticator.
- **An existing passkey passes the step** for a user who has an authenticator, and under `required` a passkey satisfies the requirement on its own. Passkeys need `passkeys.enabled`.
- **Linking a provider account, adding an address or adding a passkey** while signed in asks for no second step.
- **A password reset** saves the new password, ends the user's other sessions, and leads to the second step instead of signing the person in.
- **An app that signs in through a [shared sign-in server](hub.md) applies its own setting too.** The hub's second step happens at the hub. An app that relies on it should leave its own `secondFactor` off, or a person is asked twice.

The user's hooks and the user event run at the first factor, because the user row is made or updated there: `onUserCreated`, `onUserUpdated` and the user-updated webhook slot. Only the session, the `onSignIn` hook and the `sign_in` event wait for the second step.

## The step in between

After a correct first factor that leads to a second step, no session and no token exist. What exists is a pending sign-in:

- It lasts 10 minutes and allows 5 wrong attempts.
- It is held by a sealed `__Host-evo_signin` cookie (with the default cookie prefix) that carries the challenge's id and a secret binding to the browser. A different browser cannot use it, and gets the generic 404.
- It can do nothing but complete, cancel, or, under `required`, set up a factor. Besides the second-step routes, only the two set-up routes and the passkey sign-in options route read the cookie.
- A completed step creates the session exactly as the first factor would have, with the same redirect.

How a page learns that a step is pending:

- A JSON first factor (`POST {basePath}/email/sign-in/password`, `POST {basePath}/email/verify`, `POST {basePath}/email/verify-link`, `POST {basePath}/email/reset/complete`) answers `200` with `{ "secondFactor": { step, methods, expiresAt, account } }` and no token. An emailed link is one of these: it opens your `signInUrl`, and the page sends its token to `/email/verify-link`.
- A provider's callback, the first factor that ends in a redirect, goes to `signInUrl` with `?evo_step=second_factor`. The marker carries nothing else. The page then asks `GET {basePath}/signin/second-factor`, which answers the same object, or the generic 404 when this browser has no pending cookie. A crafted link cannot fake a step.

```json
{ "step": "verify", "methods": ["authenticator", "backup_code", "passkey"], "expiresAt": 1790000000000, "account": "a•••@example.com" }
```

- `step` is `verify`, or `set_up` for a user who must set up a factor under `required`. For `set_up`, `methods` is `["authenticator"]`.
- `methods` lists what this user can use now. It is given only after a correct first factor, so it tells an attacker nothing new.
- `expiresAt` is in milliseconds since the epoch.
- `account` says whom the step is for: the email address with all but its first character and its domain masked, or, for a user with no address, their display name, then their provider login, then the word `account`.

`POST {basePath}/signin/second-factor/verify` takes `{ "method": "authenticator" | "backup_code", "code": "…" }`, or `{ "method": "passkey", "credential": … }`. A right answer is what a sign-in gives: `{ accessToken, expiresAt, redirect }` and the session cookies. The refusals:

| Answer | Reason | Meaning |
| --- | --- | --- |
| `400 invalid_request` | `wrong_code` | The code or passkey was not accepted. It counts as an attempt. The answer never says how many are left. |
| `400 invalid_request` | `too_many_attempts` | The fifth wrong attempt. The pending sign-in is gone. |
| `400 invalid_request` | `challenge_expired` | The 10 minutes passed, or the pending sign-in was cancelled or ended (see [Changes that cancel a pending sign-in](#changes-that-cancel-a-pending-sign-in)). |
| `429 rate_limited` | | A limit is full. `Retry-After` says for how long. See [The limits](#the-limits). |
| `404 not_found` | | No pending cookie, or another browser's. |

`POST {basePath}/signin/second-factor/cancel` deletes the pending sign-in and clears the cookie. It answers `200 { done: true }` whether or not this browser has a pending sign-in, so a client can call it without checking first. While a pending cookie that offers a passkey is present, `POST {basePath}/passkeys/signin/options` answers the second step's options, so a client that starts a different first factor should call cancel first.

## The methods

**Authenticator code.** RFC 6238: HMAC-SHA1, 6 digits, a 30-second step, the secret 20 random bytes. That is what every common authenticator app supports. A code is accepted for the current step and one either side. The last accepted step is stored, and a code for that step or an earlier one is refused, so a code works once. The check and the update are one storage operation, so two requests with the same code cannot both pass.

**Backup codes.** Ten codes of 10 characters from Crockford's base32 (no `I`, `L`, `O` or `U`), shown as `xxxxx-xxxxx`: 50 bits each. A typed code is upper-cased, hyphens and spaces are removed, `O` is read as `0` and `I` and `L` as `1`. Each works once: its sealed value is removed in the operation that accepts it. Only seals of each code's SHA-256 are stored, under the key's AES key, never the code or a keyed hash. **The codes are shown twice only:** in the answer that turns two-step sign-in on, and in the answer that makes new ones. Nothing shows them again, so the screen has to offer to copy or download them. `GET {basePath}/me` says how many are left.

**A passkey.** Accepted only for the pending sign-in's own user (the options list that user's passkeys alone) and with user verification required, as at a passkey sign-in. A response that is refused answers `wrong_code` and counts as an attempt. Without `passkeys.enabled` there is no passkey method.

## Setting up, replacing and turning off

All routes are `POST`, and each needs a signed-in session and the `self_service` limit.

- **Turn on.** `POST {basePath}/second-factor/totp/start` needs a recent confirmation of identity and uses it up. It answers `{ secret, uri, qrSvg }`: the secret as base32 text, the `otpauth://` address and its QR code as an SVG. The text is always there, so set-up never depends on the QR code. `POST {basePath}/second-factor/totp/confirm` takes `{ "code" }`. Only a right code turns it on, and the first confirmation answers `{ enabled: true, backupCodes }`.
- **What the authenticator app shows.** The issuer is `appName`, or the host name of `publicUrl`. The label is the user's email address, else their display name, else their provider login, else the word `account`. Each is cut to 64 bytes. The label is never empty, and a refused start uses up no confirmation.
- **A secret that is never confirmed** is removed by the next `start`, or by a sweep after an hour. `confirm` refuses a secret more than an hour old.
- **Replace.** `start` is allowed while an authenticator exists. The new secret waits beside the old one, and the old one keeps working until the new one's code is confirmed. A replacement needs a confirmation of identity and uses it up. The backup codes are kept, and so is the "on since" time (`enabledAt` in `GET {basePath}/me`).
- **New backup codes.** `POST {basePath}/second-factor/backup-codes/regenerate` replaces all ten. It needs a confirmation of identity and uses it up, because it replaces a way in.
- **Turn off.** `POST {basePath}/second-factor/remove` needs a recent confirmation, which it keeps, deletes the factor and ends the user's other sessions as `credential_removed`. Under `required` a user may still remove their own factor; their next sign-in takes them through set-up again, unless they have a passkey.

**Set-up during sign-in, under `required`.** A user with no way to pass a second step gets a pending sign-in with `step: "set_up"`. `start` and `confirm` then take the pending cookie in place of a session. A right code at `confirm` turns the factor on and signs the person in, in one operation, and its answer carries the backup codes, the access token and the redirect. The codes are only in that answer; a person who closes the tab before copying them signs in and makes new codes from their profile. Each `start` and `confirm` counts one `self_service` hit for the user, so the writes are bounded. A wrong code at `confirm` counts nothing, because the person holding the pending sign-in made that secret and there is nothing to guess. Set-up during sign-in offers the authenticator only, not a passkey.

## The limits

| Limit | Default | Counts |
| --- | --- | --- |
| Per pending sign-in | 5 | Wrong attempts. The fifth ends it. |
| `second_factor_user` | 10 in 15 minutes | Wrong codes for one user, across pending sign-ins. |
| `second_factor_address` | 30 in 15 minutes | Wrong codes from one client address, across every user tried. |

The two buckets are `rateLimits` settings (see the [reference](reference/configuration.md#ratelimits)). Authenticator codes, backup codes, refused passkey responses and wrong codes when confirming identity all count in them. Only failures count. While a bucket is full a right code is refused too, and so is "Use a passkey", or the limit would protect nothing.

**There is no turn-off after repeated failures, and that is deliberate.** Email passwords turn off after 100 failed sign-ins in a row. A second factor does not. Someone who already has the password could otherwise use failed codes to make the real user's second factor turn off, and push the victim into recovery. At 10 tries every 15 minutes, guessing a code that has 3 valid values in a million takes about a year on average for one user. Failed second steps do not count toward a password's 100, because the password was right.

## Recovery

**Email is not a way back.** If a mailbox could remove the second factor, the second factor would add nothing against someone who has taken over the mailbox. NIST also bars email as an authenticator. So there is no "I lost my authenticator" email.

A person who has lost both the authenticator and the backup codes contacts whoever runs the app. An admin removes the factor, or you do it from the command line:

- `POST {basePath}/admin/user/second-factor/remove` with `{ "userId" }`. It needs the admin's own recent confirmation of identity, and the route exists only while `secondFactor.enabled` is on and `admins.userIds` lists someone. It ends all of the user's sessions as `credential_removed`, records `second_factor_removed` with the admin as the actor, and queues the user's notice (see [The notices](#the-notices)). A user with no factor is `404 not_found`. The admin read of one user, `GET {basePath}/admin/user`, carries that user's `secondFactor`.
- `evo-auth-server users second-factor remove <id>` does the same from the command line, with no actor. It works while the server runs and while it is stopped. See [The command line](command-line.md#evo-auth-server).
- `removeSecondFactor(userId)` on the server API does the same from your own server code, with no actor. On Convex, which has no `evo-auth-server`, this is the way to do it outside the admin page. There, pass `emailJob` to `createAuthApi` so the notice can be queued: without it the call is refused while `email.sender` is set.

The user's next sign-in is one factor again, or, under `required`, set-up again.

**A person who has a passkey and no authenticator under `required`** is asked for the passkey every time after their password. If they lose it, they contact the admin, who removes the passkey with the existing admin passkey route. The last-way-in rule allows that because the password remains. Their next sign-in then takes them through set-up.

## Confirming identity

While `enabled` is on, a user with a confirmed authenticator confirms their identity for a sensitive action with a passkey, an authenticator code or a backup code, and with nothing else. A password, a provider and an emailed code are refused for them: each would be weaker than signing in.

`POST {basePath}/second-factor/reverify` takes `{ "method": "authenticator" | "backup_code", "code": "…" }` from a signed-in session. It answers `{ done: true, accessToken, expiresAt }` and, like every JSON route that confirms identity, needs the caller's own refresh cookie (see [React](react.md#recent-confirmation-in-your-own-actions)). It answers `404 not_found` for a user with no confirmed authenticator, and counts only the two limits above, not `self_service`. A wrong code is `400 invalid_request` with the reason `wrong_code`. A code that already confirmed is wrong too: it works once, as at sign-in. Asking for an emailed confirmation code (`POST {basePath}/email/reverify/code`) is answered with the existing `no_email_account` refusal for such a user, and nothing is sent. With `enabled` off a leftover factor restricts nothing (see [Switch it on](#switch-it-on)).

Turning on and replacing an authenticator, and making new backup codes, use the confirmation up. Turning off keeps it. Your own actions are separate: see [Recent confirmation in your own actions](react.md#recent-confirmation-in-your-own-actions).

## The notices

An email goes to the user's address, through the email job, when:

| Notice | Sent when |
| --- | --- |
| `second_factor_enabled` | The first authenticator is confirmed, in the profile or during sign-in. It has no link. |
| `second_factor_removed` | The factor is removed: by the person ("Your other devices were signed out."), or by an admin or the command line (it says so, and "You were signed out on every device."). |
| `backup_code_used` | A backup code is accepted, at the second step or when confirming identity. It says how many are left, counted when the code was used, and is sent even if the factor has been removed since. |
| `second_factor_changed` | The authenticator is replaced, or new backup codes are made. |

The subject of each is its heading, for example "Two-step sign-in was turned off for your {app} account". All but the first link to your sign-in page, because the person may need to act. Each tells the person to reset their password if it was not them.

- **Nothing is sent without an email account or `email.sender`.** A user with no email account, or an app with no `email.sender`, gets none, and the change still happens.
- **The removal notice needs email sign-in (`emailAuth.password`, `emailAuth.code` or `emailAuth.link`) or two-step sign-in to be on** at the time it is sent. The email job has no key when both are off, so a notice queued before both were turned off is not sent.
- **A notice waits at most 7 days** in the queue for the job. The existing sweep removes it after that.
- Notices carry no code and no expiring link.

There is no notice for a failed second step. Failed attempts are counted and limited, not announced.

## Changes that cancel a pending sign-in

A pending sign-in belongs to no session, so a change that ends a user's sessions would not end it. These changes delete the user's pending sign-ins in the same operation: a password reset and a password change, a second factor removed or replaced, a ban, ending every session (by the person, an admin or the server API), deleting the user, unlinking an account, removing a passkey, and changing the address. A reset that finishes under a pending second step deletes the old ones first and keeps the one it has just made. A later `verify` on a deleted one answers `challenge_expired`.

This is what a stolen password can no longer do: someone who typed the old password just before a reset keeps no live pending sign-in, and, under `required`, for a user with no factor yet, cannot finish it with an authenticator of their own.

## The routes

All exist only while `secondFactor.enabled` is on. Otherwise they answer the generic 404. All but the two reads are `POST` with fixed paths under `basePath`.

| Route | Needs | Does |
| --- | --- | --- |
| `/second-factor/totp/start`, `/second-factor/totp/confirm` | A session, or a pending cookie asking for set-up | Turn on or replace the authenticator. |
| `/second-factor/backup-codes/regenerate` | A session, a recent confirmation | New backup codes. |
| `/second-factor/remove` | A session, a recent confirmation | Turn it off. |
| `/second-factor/reverify` | A session, the refresh cookie | Confirm identity with a code. |
| `GET /signin/second-factor` | The pending cookie | The pending step. |
| `/signin/second-factor/verify`, `/signin/second-factor/cancel` | The pending cookie | Complete or end the step. |
| `/admin/user/second-factor/remove` | An admin, a recent confirmation | Remove a user's factor. |

`GET {basePath}/me` carries `secondFactor: { authenticator, backupCodesRemaining }` for every user, whether or not the setting is on, and `enabledAt` once an authenticator exists. The admin user read carries the same.

**Audit events:** `second_factor_enabled`, `second_factor_replaced`, `second_factor_removed` (with the admin as the actor when an admin removed it), `backup_codes_regenerated` and `backup_code_used`. **There is no webhook event for the factor**, because it is not part of the user payload. Two log lines belong to the key: `second_factor.key_unusable` when a value checked opens under neither key, and `second_factor.changed_twice` when a stored value changed twice while a step was checked; each answers `503 unavailable`. No log line or event carries a code, a secret, a sealed value or a hash.

## On Convex

The authenticator code is HMAC-SHA1 through WebCrypto. The spike ran it in a Convex HTTP action, an action, a query and a mutation, and on Node 26.3: all gave the RFC 6238 test values, and one check took about 0.02 ms in Convex. The route handler, an HTTP action, opens the secret and checks the code, and the storage operation only compares steps. It ran on the local Convex backend only; hosted Convex was not tried.

## What the React screens do

The components take the text from `localization`, and read `publicConfig`'s `secondFactor`.

- **`SignIn`** shows the second step after a correct first factor that leads to one: a code field, "Use a backup code", and "Use a passkey" when the methods include it, with a way to cancel back to the first step. It says whom the step is for with the masked `account`, shows a wrong code inline without a count of tries left, and always shows "Lost your authenticator and backup codes? Contact whoever runs {app} to remove two-step sign-in from your account." A rate-limited step shows the wait in whole minutes. An ended step says whether it expired or the tries ran out. A person with a passkey and no authenticator under `required` is asked for the passkey and sees "Can't use your passkey? Contact whoever runs {app}." After a password reset the step opens with "Password saved. One more step to sign in." `SignIn` cancels a pending step before it starts a passkey sign-in, the one first factor a pending step would change, and "Back to sign in" and "Start again" cancel it too.
- **Set-up** is the same view in `SignIn` (under `required`) and in `UserProfile`: the QR code at a fixed 200 CSS pixels with its quiet zone, a "Can't scan?" control that shows the secret as text in groups of four with a copy control, and a code field. A right code shows the ten backup codes with copy and "download as .txt". In `SignIn` the full address shows under the QR code.
- **`UserProfile`** has a "Two-step sign-in" section, shown while `enabled` is on: set up, the codes left (with a warning at two or fewer), "New backup codes", "Replace authenticator" and "Turn off". Turning off outside the recent window asks to confirm identity first.
- **The confirm-identity dialog**, for a user with an authenticator, offers a passkey, an authenticator code and a backup code, in that order.
- **`AdminPanel`** shows a user's second-factor status and a "Remove" action behind a confirmation. It has no "Remove" on the admin's own account or on another admin's.

## What stays out

- **SMS codes** (gap 21): they cost a message each, and SIM swapping makes them weak.
- **Push approval:** it needs an app of our own.
- **Hardware HOTP tokens:** rare, and security keys are already covered as passkeys.
- **"Remember this device":** it weakens the second factor and needs a device-cookie design of its own.
- **Email as a second factor:** NIST forbids it, and for the same reason email is not a way back.
- **A requirement per organisation** (gap 16): the setting is for the whole app.
- **Notices of failed second steps** (gap 20 covers notices).
- **A turn-off after repeated failures,** for the reason in [The limits](#the-limits).
- **A webhook event for the factor.**
- **Any other multi-factor method.** Authenticator codes, backup codes and a passkey as a second step are the only ones.

## See also

- [Configuration notes](configuration.md)
- [Security model](security-model.md#two-step-sign-in)
- [Passkeys](passkeys.md)
- [The command line](command-line.md)
- [The shared sign-in server](hub.md#two-step-sign-in-at-the-hub)
