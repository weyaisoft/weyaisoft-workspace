<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0032 REQ-0079 REQ-0006 REQ-0074 REQ-0057 REQ-0045 ARC-0007 ARC-0016 ARC-0028 ARC-0010 ARC-0012 REQ-0082 REQ-0083 REQ-0084 REQ-0089 ARC-0038 IMP-0025 -->
# React components, hooks and strings

This page is for a developer using `@evo-auth/react`: the provider, the hooks, the buttons and the styled components, and how to change their text and look. The React package imports nothing from `@evo-auth/core`, so it adds no server code to your browser bundle. Types are in the package's `.d.ts` files.

Exports: `@evo-auth/react` (everything below), `@evo-auth/react/convex` (`ConvexProviderWithEvoAuth`, which needs `convex`) and `@evo-auth/react/styles.css`.

## The provider

```tsx
<AuthProvider initialState={auth.initialState} publicConfig={auth.publicConfig}>
  {children}
</AuthProvider>
```

| Prop | What it is |
| --- | --- |
| `initialState` | What `getAuth` returned for this request. Leave it out for a page rendered only in the browser. A `handshake` state is treated as signed out. |
| `publicConfig` | The object `publicConfig(config)` from `@evo-auth/core` returns, built on the server and passed as data. Its fields: `basePath`, `signInUrl`, `afterSignOutUrl`, `uatCookieName`, `loopGuardParam`, `providers` (`{ id, label }` each, with `icon` for a provider that has a logo), `passkeys` (`true` while the server has passkeys on), `organizations` (`{ enabled, roles }`, each role `{ key, label }`; see [Organisations](organizations.md)), `emailAuth` (`{ password, code, link, signUp }`, which ways of signing in by email are on), `emailDelivery` (`true` while the server has `email.sender`), `appName` (the server's `appName` setting, or `null`), only while two-step sign-in is on, `secondFactor` (`{ enabled, required }`; without it the sign-in screens, the profile and the admin page show nothing of two-step sign-in) and, only while passwords are on, `password` (`{ minLength, breachCheck }`, the server's password rules; without it the screens use 15 and show no breach line). A field the package does not know is ignored, and an older server's config without `emailAuth` or `emailDelivery` reads as every one off, and without `appName` as no name. |
| `appearance` | `{ classNames?, variables? }`. See [Look](#look). |
| `localization` | Text overrides. See [Strings](#strings). |

`initialState` and `publicConfig` are read once, when the provider mounts. Later changes are not read.

On a server-rendered page, the provider's first render matches the server's. In the browser it keeps the access token fresh: it refreshes before expiry and shares one refresh across tabs.

### Another tab signs in as someone else

`useAuth().identityChanged` turns `true` when this tab's own refresh answered for a different user. The provider has already signed this tab out and discarded the token, but it never reloads by itself, and the page still shows the first user's content. The app reloads:

```tsx
function ReloadOnIdentityChange(): null {
  const { identityChanged } = useAuth();
  useEffect(() => {
    if (identityChanged) window.location.reload();
  }, [identityChanged]);
  return null;
}
```

Render it inside `AuthProvider`.

## Hooks

### `useAuth()`

| Field | Meaning |
| --- | --- |
| `isLoaded` | `false` only while a page with no `initialState` is finding out whether anyone is signed in. |
| `isSignedIn`, `userId`, `sessionId` | The current state. `null` ids when signed out. |
| `getToken({ force? })` | The current access token, or `null` when signed out. It waits for a refresh in flight when the token is within 30 seconds of expiry, and does not reject for a transient failure while a valid token is held. `force: true` starts a refresh and waits for it; signed out, it does so only when a sign-in finished on this page without a page load, and otherwise answers `null` with no request. |
| `signOut()` | `POST {basePath}/signout`, then goes to `afterSignOutUrl`. Rejects, changing nothing, if the server did not answer 200. |
| `identityChanged` | See above. |

### `useUser()`

Returns `{ isLoaded, failed, reload, user }`. `user` has `id`, `name` and `picture` from the access token, present from the first render. `publicMetadata`, `accounts` (`{ provider, providerUserId, login, linkedAt }`) and `createdAt` come from `GET {basePath}/me` and are `undefined` until it answers. `providerUserId` is the account's id at the provider, which names the account to disconnect. `username` is the user's username, or `null` when they hold none, from the same answer; it is `undefined` until then, and from a server that sends none.

### `useSessions()`

Returns `{ isLoaded, failed, sessions, truncated, reload, revoke, revokeAll }`. A session has `id`, `createdAt`, `lastActiveAt`, `expiresAt`, `userAgent` (display text only) and `current`.

- `revoke(id)` revokes one of the user's own sessions. Revoking this tab's own session signs this tab out.
- `revokeAll()` ends every session of the user, this tab's included, and the provider tells the other tabs. It calls `POST {basePath}/sessions/revoke-all`.
- Both reject with a `RevokeError` (with `status` and `code`) unless the server answered 200, and then change nothing.
- `truncated` is `true` when the server says the list may be incomplete. The components then show "Showing your 100 most recent sessions".

### `usePasskeys()`

Returns `{ isLoaded, failed, passkeys, reload, add, rename, remove, reverify }` for the signed-in user. While `publicConfig.passkeys` is `false` it loads nothing, `passkeys` is empty and every action resolves `{ ok: false, error: "refused" }` without a request. See [Passkeys](passkeys.md).

- `passkeys`, oldest first: `{ id, name, createdAt, lastUsedAt, synced }` each, from `GET {basePath}/passkeys`. `lastUsedAt` is `null` until first used; `synced` is `true` for a passkey a password manager syncs between devices and `false` for one on a single device.
- `add(name)` runs the browser's prompt and adds the passkey with that name. On success it resolves `{ ok: true, id }`.
- `rename(id, name)`, `remove(id)` and `reverify()` (confirming the user's identity with one of their passkeys) resolve `{ ok: true }`.
- Every action resolves `{ ok: false, error }` instead of rejecting. `error` is `cancelled` (the person closed the browser's prompt or it timed out, and nothing was sent), `already_registered` (this device already holds a passkey for the account), `browser_failed`, `reverification_required`, `passkey_name`, `passkey_exists`, `passkey_limit` or `refused` (any other answer, or none).
- Adding and removing need a recent confirmation of identity. Without one they resolve `reverification_required`: call `reverify()`, or send the user through the provider as `UserProfile` does, and try again. Adding uses the confirmation up; removing does not.

### `useOrganization()` and `useOrganizationList()`

The active organisation with the user's role and permissions in it, and the user's own organisations with `setActive` and `create`. See [Organisations](organizations.md#hooks).

> **Call `reload()` from a user action**, such as a click on a Retry button. Never call it from an effect that runs on every render, and never because `failed` is `true`: that would retry a failing request in a loop. `reload()` does nothing when signed out or while a load is in flight, and it is the same function on every render.

## Recent confirmation in your own actions

An action of your own, such as deleting a workspace or exporting data, can ask for a recent confirmation of identity. Your server decides how recent. The browser asks the person to confirm when it is not.

**The `vat` claim.** The access token carries `vat`, the session's last confirmation of identity in whole seconds since the epoch. It is left out for a session that was never confirmed, and an older verifier ignores it. Apps read it as `verifiedAt`: milliseconds since the epoch, or `null` when the session was never confirmed. `getAuth`'s signed-in state carries `verifiedAt`, and on Convex so does `getEvoIdentity`'s identity (see [Convex](convex.md#recent-confirmation-in-your-own-functions)). The claim is part of the token's size budget (see [the security model](security-model.md#two-step-sign-in)).

**On your server.** `requireRecentVerification(state, { maxAgeSeconds })` from `@evo-auth/core` takes the state `getAuth` returned, or any object with a `verifiedAt`. It returns `{ ok: true }`, or `{ ok: false, error: "reverification_required", maxAgeSeconds }` for a person who is signed out, was never confirmed, or confirmed longer ago than `maxAgeSeconds`. Ages are compared in whole seconds. `maxAgeSeconds` is a whole number from 60 to 3600, the bounds of `reverification.maxAgeSeconds`; anything else, such as milliseconds by mistake, throws a `TypeError` that names it.

```ts mount=node
import { type GetAuth, requireRecentVerification } from "@evo-auth/core";

export async function deleteWorkspace(getAuth: GetAuth, request: Request) {
  const auth = await getAuth(request);
  if (auth.state !== "signed-in") return { ok: false, error: "unauthenticated" } as const;
  const recent = requireRecentVerification(auth, { maxAgeSeconds: 300 });
  if (!recent.ok) return recent;
  // The person confirmed their identity within the last 5 minutes: delete the workspace here.
  return { ok: true } as const;
}
```

**An app's own action does not use the confirmation up.** The check reads the token and writes nothing, so the person is asked again only when your window has passed. Using the confirmation up applies only to Evo Auth's own changes to a way in, such as adding a passkey or turning on two-step sign-in.

**In the browser.** `useReverification(fn, { title?, description? })` returns a wrapped function. It calls `fn`. When `fn` answers `{ ok: false, error: "reverification_required" }` (the helper's answer, passed through your own server function), or throws an error whose `data.code` is `reverification_required` (what the Convex helper throws), it opens the confirm-identity dialog. Once the person has confirmed, it refreshes the token, so the new token's `vat` is current, and calls `fn` once more. That second result is returned as it is, a thrown error included, so a second refusal reaches your code. If the dialog is closed without a confirmation, the first refusal is returned. Anything else from the first call is returned or thrown unchanged.

```tsx
import { useReverification } from "@evo-auth/react";

export function DeleteWorkspaceButton({ deleteWorkspace }: { deleteWorkspace: () => Promise<{ ok: boolean }> }) {
  const guarded = useReverification(deleteWorkspace, {
    title: "Confirm it's you to delete this workspace",
    description: "Deleting a workspace cannot be undone.",
  });
  return <button onClick={() => void guarded()}>Delete workspace</button>;
}
```

`title` and `description` are shown in the dialog as plain text, never as markup. Leave either out and the neutral default stands: "Confirm it's you to continue" and "{app} needs a recent confirmation that it's you before this." The dialog is the one `UserProfile` uses. `AuthProvider` shows it once for the whole app, so an app that uses the hook adds no component. With no dialog mounted the hook cannot ask, and returns the first refusal.

**How a confirmation reaches the token.** The JSON routes that confirm identity (a passkey, a password, an emailed code, and an authenticator or backup code) check the caller's own refresh cookie before any work, answer `401 invalid_refresh` without it, and answer `{ done, accessToken, expiresAt }` through a token refresh, so the new token carries the new `vat` at once. A confirmation through a provider ends in a redirect, and the page refreshes its token when it returns.

## Buttons and gates

| Component | What it does |
| --- | --- |
| `SignedIn`, `SignedOut` | Show their children once the provider has loaded and the user is signed in, or signed out. |
| `AuthLoading` | Shows its children while the provider is still loading. |
| `RedirectToSignIn` | Once loaded and signed out, sends the browser to `signInUrl` once, with `redirect` set to the current path and query when that is a safe relative path. While this tab's own sign-out is navigating to `afterSignOutUrl` it does nothing, so that navigation stands. |
| `SignInButton` | A plain `<button>` that navigates to `{basePath}/{provider}/start?redirect=…`. `provider` may be left out only when exactly one provider is listed. `redirect` defaults to the page the user is on. |
| `SignOutButton` | A plain `<button>` that calls `signOut()`. It is disabled while the call runs. `onError` receives a failure. |

Start sign-in with `SignInButton` or a link, never with a form: a content security policy with `form-action 'self'` blocks the redirect that follows a form submission in Chrome.

## Styled components

| Component | What it does |
| --- | --- |
| `SignIn` | A card with one button per provider, "Sign in with a passkey" while passkeys are on and the browser can use one, and an email address field while `emailAuth.code`, `emailAuth.link` or `emailAuth.password` is on (see [Signing in by email](#signing-in-by-email) and [Passwords](#passwords)), which takes a username too while `usernames` is on (see [Usernames](#usernames)). The field's `autocomplete` is `"email webauthn"` (`"username webauthn"` while `usernames` is on), and while passkeys are on it offers the person's saved passkeys in the browser's own autofill list, in a browser that supports it; autofill has no setting of its own and adds nothing to the card (see [Autofill](passkeys.md#autofill)). Shows "Create an account" while `SignUp` would render, and the landing of a passkey sign-up's emailed link (`evo_passkey_sign_up`). Takes `redirect?` and `signUpUrl?`, the page "Create an account" opens (without it, sign-up opens in the card); without it, a `redirect` in the page's own address that is a safe relative path is used. Renders nothing while loading or signed in, except on a shared sign-in server asked to confirm someone (`intent=reverify`, see [the hub guide](hub.md)). |
| `SignUp` | While `emailAuth.signUp` is on with `emailAuth.password` or `passkeySignUp`, a card that makes an account. With `passkeySignUp` on it opens on an address and a passkey: the emailed code or link, then the passkey (see [Signing up with a passkey](passkeys.md#signing-up-with-a-passkey)); with passwords on too, "Use a password instead" opens the address-and-password form, then the emailed code (see [Passwords](#passwords)). While `publicConfig.usernames` is true that form also has "Username (optional)" (see [Usernames](#usernames)). Takes `redirect?`, where the new account lands, and `signInUrl?`, where "Sign in" goes (default `publicConfig.signInUrl`). Renders nothing while loading or signed in, or while sign-up is off. |
| `UserButton` | The avatar as a menu button with the profile and sign out. Takes no props. |
| `UserProfile` | The user's own id with a copy button, the Name section, the Email address section while any email sign-in is on, the Password section while `emailAuth.password` is on (see [Passwords](#passwords)), the Username section while `usernames` is on (see [Usernames](#usernames)), linked accounts with Disconnect, Connect for each other configured provider, while passkeys are on a Passkeys section with add, rename and remove, sessions with Revoke, a "Sign out everywhere" button that is always shown, and account deletion. Takes no props and renders nothing when signed out, so give the page its own signed-out content. |
| `OrganizationSwitcher`, `CreateOrganization`, `OrganizationProfile`, `AcceptInvitation`, `Protect` | While organisations are on: the active organisation as a menu, creating one, an organisation's members, invitations and settings, the page an invitation link opens, and a gate on a role or permission. `Protect` only hides what the page shows and protects nothing. See [Organisations](organizations.md#components). |

Import the stylesheet from your own origin, as a link or an import, so a strict `style-src 'self'` allows it:

```tsx
import "@evo-auth/react/styles.css";
```

Account deletion asks for a recent confirmation with the provider (`reverification.maxAgeSeconds`, ten minutes by default). If it is too old, the dialog sends the user to the provider and back, then asks once more.

### Signing in by email

While `emailAuth.code` or `emailAuth.link` is on, `SignIn`'s card ends with "or" and an email address field. Continue sends `POST {basePath}/email/sign-in/code` with `{ "email": "..." }`; the server gives the same answer for every address it takes, with or without an account, and ties the message to this browser with a cookie. The card then becomes the next step:

- With codes on, the code step: the address the code went to, six digits to type, Sign in (`POST {basePath}/email/verify` with `{ "code": "..." }`), "Send a new code" and "Use a different address". The server answers every failed code the same way, so the step says a code is wrong, and after the fifth refusal that it no longer works (the server's limit of five tries), or that it has expired once ten minutes have passed. While links are on too, a line says the email also holds a link.
- With only links on, no code to type: the step says a link was sent, that it works for ten minutes and only in this browser, with "Send a new link" and "Use a different address".

A link opens the app's `signInUrl` with `?evo_email_link=` and a token. `SignIn` takes the token out of the address bar as soon as the page loads and keeps it in memory only; while `emailAuth.link` is on it shows a page titled "Sign in to" and the app's name (`publicConfig.appName`, or the page's host name while the server has none) with a "Finish signing in" button, and nothing is sent until it is pressed (`POST {basePath}/email/verify-link` with `{ "token": "..." }`), so a mail scanner that opens the link uses nothing up. Opened in a browser that did not ask, the page says to open the link where the address was entered and signs nobody in; a used or expired link says it no longer works. After signing in by code or link the browser goes where a passkey sign-in goes: the `redirect` prop, else the page the user is on.

The address typed is kept in this browser's `localStorage`, under `evo-auth:email-address`, for the ten minutes a code or link works, so the link's page, usually opened in a new tab, can name it. It is removed when the sign-in finishes, when the link has been used or no longer works, when the person chooses another address, when it is read after its ten minutes, and on sign-out, so it does not linger on a shared computer. The code and the token are never stored.

### Passwords

While `emailAuth.password` is on, Continue on `SignIn`'s address field sends nothing and opens the password step: the address, a password field (`autocomplete="current-password"`, with a show-password control), "Forgot password?", and "Email me a code" (or "Email me a link" while only links are on). Sign in sends `POST {basePath}/email/sign-in/password` with `{ "email", "password" }`; a refusal says the address and password did not work, without saying which, and offers the reset. The reset asks for the address (`POST {basePath}/email/reset/request`), then takes the emailed code and a new password together (`POST {basePath}/email/reset/complete`), and ends signed in, saying other devices were signed out.

A new password is shown with its rules: a bar with one tick per character of `publicConfig.password.minLength` (15 when the server sends none), and, while `publicConfig.password.breachCheck` is true, a line saying it is checked for data breaches. A password shorter than the minimum or longer than 128 characters is refused before it is sent; the server's refusals (`password_too_short`, `password_too_long`, `password_breached`) are shown with their reason. `SignUp` sends `POST {basePath}/email/sign-up` with the address and password, then shows the code step, which finishes at `POST {basePath}/email/verify`.

A password lives only in the form's own state: it is never logged or stored, never put in the address bar, and is cleared when the form is left or succeeds. The address field carries `autocomplete="username"` and a new password `autocomplete="new-password"`, so password managers fill and save them.

`UserProfile`'s Name section saves with `POST {basePath}/account/name` and asks for no confirmation. The Email address section changes or adds the one address through `POST {basePath}/email/add` and `POST {basePath}/email/add/verify`, and removes it with `POST {basePath}/account/unlink`, saying other devices will be signed out. The Password section offers "Set a password" or "Change password" with the date it was last changed, and "Set a new password" when the server turned it off after too many failed sign-ins (`POST {basePath}/email/password/change`).

Each of these changes, except the name, first asks the person to confirm it is them. The dialog offers what they have, in this order: a passkey this browser can use, their password (never one that is turned off, checked at `POST {basePath}/email/reverify/password`), their provider, and a code sent to their address (`POST {basePath}/email/reverify/code`, then `POST {basePath}/email/reverify/verify`). One confirmation covers one change: when a route answers `reverification_required`, the dialog opens again rather than showing an error.

While `emailDelivery` is true, the invitation forms of `OrganizationProfile` and the admin page have an optional "Send the invitation to" address. With one, the create request carries it as `email` and the server emails the link; the link is still shown for copying either way, and acceptance is not tied to the address.

Before it leaves for the provider, for a delete, a Connect, a Disconnect, or adding or removing a passkey, the profile keeps only the user's id, the action (`delete`, `link.{provider}`, `unlink.{provider}`, `passkey-add` or `passkey-remove.{id}`), a random nonce and an expiry ten minutes on in this tab's `sessionStorage`, under the key `evo-auth:profile-pending`, and the address back carries only the nonce, as `evo_reverified=profile-{nonce}`. The confirmation and its "You confirmed with {provider}" line reopen only when that nonce matches the entry this tab stored, the entry has not expired, it is the signed-in user's, and the profile still offers that action; the entry and the nonce are removed either way. So a link cannot open the profile's confirmations, on its own page or in `UserButton`'s menu: someone else's link, an old one, or one opened in another tab is a plain visit. When the browser refuses `sessionStorage`, the round trip still happens and nothing reopens; clicking the action again goes through, since the confirmation is fresh.

### Usernames

While `publicConfig.usernames` is true, `SignIn`'s field is "Email or username", `type="text"` with `autocomplete="username webauthn"`; while it is false the field is as before. Continue trims what was typed. A value with `@` is an address and goes on as above. A value without one has its ASCII capitals lower-cased and is checked against the username rule (see [Email and password](email-password.md#usernames)): a name the rule refuses is refused under the field with "That username, email address or password isn't right." and nothing is sent, and one it takes opens the password step for that name. That step sends `POST {basePath}/username/sign-in` with `{ "username", "password" }`, shows the name at the top, has no "Email me a code", and hands password managers the name. While usernames are on, a refused sign-in says "That username, email address or password isn't right." for a name and an address alike, with "Forgot password?" still beside the field. From a name, "Forgot password?" opens the reset with the field empty, under "Enter the email address for your account."

`UserProfile`'s Username section shows the name with Change and Remove, a line when no password is set (a username signs in with the password), "No username yet" with "Add a username" when there is none, and a line saying an email address is needed when the person has none, with Remove still offered for a name they hold. Save and Remove send `POST {basePath}/account/username` at once, with `{ "username": "…" }` or `{ "username": null }`. The first name asks for nothing. When the server answers a change or a removal with `reverification_required`, the confirm-identity dialog opens (the remove dialog shows its choices), and the change is sent again once the person has confirmed. A name the rule refuses is refused before anything is sent; a name the server refuses shows its reason under the field. A round trip through the provider comes back as `username-change` or `username-remove`, as the other actions do.

`SignUp`'s password form has "Username (optional)" between the address and the password, with the rule's hint under it. A blank field sends no `username`; anything else is trimmed and lower-cased, and a name the rule refuses is refused under the field with nothing sent. A reserved name is refused there too, by the server. Nothing at sign-up says a name is taken. When the completion answers `usernameTaken` (see [Choosing one at sign-up](email-password.md#choosing-one-at-sign-up)), the code step, `SignIn`'s link page, or the second step once it is passed shows "Choose another username": "Your account is ready, but {username} was taken. Choose another, or skip and add one later from your account page.", a "Username" field, Save and Skip. Save sends `POST {basePath}/account/username` with a token from `POST {basePath}/token`, since the page reads the new session only on its next load; a refusal uses the profile's lines. Skip, and a saved name, go where the sign-up was heading. The link page names the chosen name from what this browser kept beside the address (`localStorage`, removed with it); when this browser cannot recall it (storage blocked, or nothing kept here), the card still shows and says "The username you chose is already taken. Choose another, or skip. You can add one in your profile." A `SignUp` on a page of its own carries it to `SignIn`'s second step in `sessionStorage`, read once and kept for at most 10 minutes, the pending sign-in's lifetime; a reload during the step, or a `SignIn` opened without the step, drops it and shows no "Choose another username". If the person leaves the card by a link in the app instead of Save or Skip, the provider takes up the new session, so the next page shows them signed in.

### Connecting and disconnecting accounts

A user can hold one account at each configured provider and sign in with any of them. `UserProfile` lists a Connect button for each configured provider the user has no account at, and a Disconnect button on each account while another one remains. Accounts are only ever joined this way: two sign-ins with the same email through two providers make two users.

- **Connect** opens a confirmation. Its confirm sends `POST {basePath}/{provider}/link` with `{ "redirect": "<this page>" }` and the access token. When the last confirmation with the provider is too old, the answer is `403 reverification_required` and the browser goes to the provider and back, as for deletion; the confirmation then opens again and nothing is sent until the user confirms once more. With a recent confirmation the answer is `200 { "url": "..." }`, and the browser goes to that provider page to choose the account. On the way back the page's address carries `evo_linked=1`, and the profile says "Connected {login} on {provider}" for the account `GET /me` lists with the latest `linkedAt`, never one the address names, so a wrong account can be disconnected at once. Each completed link uses up the confirmation, so a second link asks for a new one.
- **Disconnect** opens a confirmation. Its confirm sends `POST {basePath}/account/unlink` with `{ "provider": "...", "providerUserId": "..." }`, behind the same recent confirmation. The last way to sign in cannot be disconnected; while passkeys are on, a passkey counts as a way in. Disconnecting signs the user out on every other device, and the confirmation says so.

While passkeys are on, every one of these confirmations (deleting, Connect, Disconnect, adding or removing a passkey) offers "Use a passkey" beside "Continue with {provider}" when the user has a passkey this browser can use. A passkey confirms in place, with no round trip, and the action is sent again at once.

## The admin page

`AdminPanel` comes from its own entry, so nothing of it is in the bundle of a page that does not import it:

```tsx
import { AdminPanel } from "@evo-auth/react/admin";

export function AdminPage() {
  return <AdminPanel />;
}
```

Mount it inside `AuthProvider` on a page of its own. It calls the [admin routes](server-api.md#the-admin-routes) with the signed-in user's access token and shows what they answer:

- the users, newest first, 100 a page, with a search that runs as you type, by the start of a login or email or by a full user id, and a filter for banned users; while usernames are on, the search also takes the start of a username, and each user's line shows their username;
- a user's details, linked accounts, public metadata (read-only), live sessions with Revoke and "Revoke all sessions", and events;
- Ban, Unban and Delete user, each behind a confirmation;
- a Username row, shown while the user holds a name or usernames are on, with Clear behind a confirmation while usernames are on;
- while passkeys are on, the user's passkeys, each with a remove control behind a confirmation;
- the events of the whole app, with each user and admin by name;
- while organisations are on, an Organisations section and each user's organisations (see [Organisations](organizations.md#the-admin-page)).

The server decides who is an admin. For anyone not in `admins.userIds`, signed out, or with the list empty, the routes answer 404 and the panel shows only "Not available". The panel offers no Ban, Unban, Delete or Revoke for your own account or another admin's; the server refuses those anyway.

Ban, unban, delete and clearing a username ask for a recent confirmation with the provider, as account deletion does: the first time, the browser goes to the provider and back, the confirmation opens again, and nothing is sent until you confirm once more. Before it leaves, the page keeps only your user id, the action, the target user's id, a random nonce and an expiry ten minutes on in this tab's `sessionStorage`, and the address back carries only the nonce. The confirmation reopens only when that nonce matches the entry this tab stored, the entry has not expired and it is yours; the entry and the nonce are removed either way. So a link cannot open a confirmation: someone else's link, an old one, or one opened in another tab is a plain visit to the page. When the browser refuses `sessionStorage`, the round trip still happens and nothing reopens; click the action again and it goes through, since your confirmation is fresh. Revoking sessions needs no confirmation with the provider, and neither does removing a passkey. The server refuses to remove a user's last way to sign in, and the dialog says to ban or delete the user instead. While passkeys are on and you have a passkey this browser can use, the ban, unban and delete confirmations offer it beside the provider.

To give yourself access, see [Admins](configuration.md#admins): copy the id `UserProfile` shows under your name into `admins.userIds` and deploy.

`AdminPanel` takes `appearance` and `localization`, merged over the provider's. It is laid out for desktop widths, about 1,200 pixels wide. Its strings are listed under [Admin page strings](#admin-page-strings).

## Look

```tsx
<AuthProvider
  publicConfig={publicConfig}
  appearance={{
    classNames: { card: "my-card", providerButton: "my-button" },
    variables: { "--evo-color-accent": "#0b5fff" },
  }}
>
```

`classNames` maps a component's named part to a class added beside the default. The parts are `card`, `header`, `title`, `providerList`, `providerButton`, `userButton`, `trigger`, `avatar`, `avatarImage`, `avatarInitials`, `menu`, `menuItem`, `message`, `dialog`, `dialogHeader`, `dialogTitle`, `dialogClose`, `dialogBody`, `dialogFooter`, `profile`, `profileHeader`, `profileName`, `section`, `sectionTitle`, `list`, `accountRow`, `sessionRow`, `rowLabel`, `rowText`, `meta`, `currentBadge`, `notice`, `retryButton`, `revokeButton`, `dangerZone`, `deleteButton`, `cancelButton`, `confirmButton`, `reverifyButton`, `profileId` and `copyButton`. `AdminPanel` adds `adminPanel`, `adminHeader`, `adminTitle`, `adminDescription`, `segmented`, `segment`, `surface`, `toolbar`, `search`, `searchInput`, `searchClear`, `searchScope`, `scopeMenu`, `scopeMenuLabel`, `scopeMenuItem`, `resultBar`, `table`, `userRow`, `person`, `personName`, `personLogin`, `badge`, `providerChip`, `idChip`, `footer`, `button`, `breadcrumb`, `userHeader`, `userName`, `userMeta`, `userActions`, `lockLine`, `tabs`, `tab`, `banner`, `adminCard`, `cardHeader`, `cardTitle`, `details`, `metadata`, `account`, `adminSessionRow`, `adminRevokeButton`, `eventRow`, `eventDay`, `emptyState`, `skeleton`, `dialogUser`, `consequence`, `adminMessage` and `toast`. The organisation components' parts are listed under [Organisations](organizations.md#look). Its confirmation dialog is the same dialog as `UserProfile`'s, so the `dialog` parts and `cancelButton`, `confirmButton` and `reverifyButton` apply to it too.

`variables` sets CSS custom properties, applied after mount through the CSSOM, which a strict `style-src` does not block. The components render no `style` attribute. The variables, light by default and dark under `prefers-color-scheme` or `data-evo-theme="dark"`, are:

- Colours, each after `--evo-color`: the neutral scale `-neutral-0`, `-25`, `-50`, `-75`, `-100` and `-200` to `-900` in steps of 100; `-bg`, `-bg-subtle`, `-bg-hover`, `-bg-pressed` and `-canvas`; `-text`, `-text-muted` and `-text-subtle`; `-border`, `-border-subtle` and `-border-strong`; `-accent`, `-accent-hover`, `-accent-subtle`, `-accent-border`, `-accent-text` and `-on-accent`; `-focus` and `-focus-ring`; `-danger`, `-danger-solid`, `-danger-hover`, `-danger-subtle`, `-danger-border`, `-danger-outline` and `-on-danger`; `-success`, `-warning`, `-info` and `-violet`, each with `-subtle` and `-border`; `-avatar-1-bg` and `-avatar-1-fg` to `-avatar-8-bg` and `-avatar-8-fg`; `-tile-ink`, `-tile-amber`, `-tile-teal` and `-on-tile`; `-code-bg`, `-code-border`, `-code-gutter`, `-code-key`, `-code-string`, `-code-number`, `-code-literal` and `-code-punct`; `-scrim`, `-toast-bg`, `-toast-text`, `-skeleton` and `-skeleton-shine`.
- Shadows: `--evo-shadow-xs`, `-sm`, `-md`, `-lg` and `-inset`, and `--evo-focus-ring`.
- Radii: `--evo-radius-xs`, `-sm`, `-control`, `-md`, `-lg`, `-xl` and `-full`.
- Spacing: `--evo-space-1` to `--evo-space-8`.
- Type: `--evo-font-family`, `-family-display` and `-family-mono`; `--evo-font-size-xs`, `-sm`, `-md`, `-lg`, `-xl` and `-2xl`; `--evo-font-weight-normal`, `-medium` and `-bold`; and `--evo-font-line-height`.
- Motion: `--evo-duration` and `--evo-ease`.

The role colours of the light theme name a step of the neutral scale, so setting `--evo-color-neutral-0` also changes `--evo-color-bg` unless you set that too.

Avatars come from the provider over https, so `img-src` must allow `https:` or the avatar host. The providers' button logos are `data:` images, so when a provider has an icon (`github()`, `google()` or any provider given an `icon`) `img-src` must also allow `data:`, or its button shows an empty tile. An app whose providers all show letter tiles may leave `data:` out.

## Strings

Every word the components show comes from `defaultLocalization`. Override any of them by key, in the provider's `localization` prop. A partial override is fine. A key the defaults do not have is ignored, and so is a value that is not a string.

| Key | Default |
| --- | --- |
| `signInWith` | Sign in with {provider} |
| `signOut` | Sign out |
| `signInTitle` | Sign in |
| `userButtonLabel` | Account menu for {name} |
| `profileTitle` | Profile |
| `signOutFailed` | Could not sign out. Try again. |
| `close` | Close |
| `loading` | Loading… |
| `loadFailed` | Could not load this section. |
| `retry` | Retry |
| `accountsTitle` | Linked accounts |
| `accountLinked` | Linked {date} |
| `sessionsTitle` | Sessions |
| `sessionDevice` | {browser} on {system} |
| `sessionUnknown` | Unknown device |
| `sessionThisDevice` | This device |
| `sessionLastActive` | Last active {date} |
| `sessionsTruncated` | Showing your 100 most recent sessions |
| `revokeSession` | Revoke |
| `revokeSessionLabel` | Revoke the session on {device} |
| `revokeFailed` | Could not revoke the session. Try again. |
| `revoking` | Revoking… |
| `revokingSessionLabel` | Revoking the session on {device}… |
| `signOutEverywhere` | Sign out everywhere |
| `signingOutEverywhere` | Signing out everywhere… |
| `signOutEverywhereFailed` | Could not sign out everywhere. Try again. |
| `deleteDescription` | Delete your account and end every session. This cannot be undone. |
| `deleteAccount` | Delete account |
| `deleteConfirmTitle` | Delete your account? |
| `deleteConfirmBody` | Your account and its data will be deleted and you will be signed out everywhere. This cannot be undone. |
| `deleteConfirm` | Delete my account |
| `deleting` | Deleting… |
| `cancel` | Cancel |
| `deleteReturned` | You confirmed with {provider}. Confirm once more to delete your account. |
| `deleteFailed` | Could not delete the account. Try again. |
| `deleteReverifyAgain` | {provider} needs to confirm it's you again. |
| `reverifyStart` | Continue with {provider} |
| `deleteUnavailable` | Your account can't be deleted from this page. |
| `userIdLabel` | ID |
| `copyUserId` | Copy user id |
| `copiedUserId` | Copied |
| `connectTitle` | Connect another account |
| `connectAccount` | Connect |
| `connectAccountLabel` | Connect an account on {provider} |
| `connectConfirmTitle` | Connect an account on {provider}? |
| `connectConfirmBody` | You will go to {provider} to choose the account. After that you can sign in with either account. |
| `connectConfirm` | Continue to {provider} |
| `connecting` | Connecting… |
| `connectReturned` | You confirmed with {provider}. Confirm once more to connect a {target} account. |
| `connectFailed` | Could not connect the account. Try again. |
| `accountConnected` | Connected {login} on {provider} |
| `unlinkAccount` | Disconnect |
| `unlinkAccountLabel` | Disconnect {login} on {provider} |
| `unlinkConfirmTitle` | Disconnect {login} on {provider}? |
| `unlinkConfirmBody` | You will no longer be able to sign in with this account. You can connect it again later. |
| `otherDevicesSignedOut` | Your other devices will be signed out. |
| `unlinkConfirm` | Disconnect |
| `unlinking` | Disconnecting… |
| `unlinkReturned` | You confirmed with {provider}. Confirm once more to disconnect {login}. |
| `unlinkFailed` | Could not disconnect the account. Try again. |
| `accountActionUnavailable` | This can't be done from this page. |
| `noLinkedAccounts` | No linked accounts |
| `signInWithPasskey` | Sign in with a passkey |
| `passkeyWaiting` | Waiting for your passkey… |
| `passkeyWaitNote` | Your browser is asking for your passkey. Use your fingerprint, face or screen lock to continue. |
| `passkeySignInFailed` | Couldn't sign you in with a passkey. Try again, or use another way to sign in. |
| `signInFailed` | Sign-in did not finish. Try again. |
| `emailOr` | or |
| `emailLabel` | Email address |
| `emailPlaceholder` | name@example.com |
| `emailContinue` | Continue |
| `emailSendingCode` | Sending code… |
| `emailSendingLink` | Sending link… |
| `emailInvalid` | Enter a full address, like name@example.com. |
| `emailRateLimited` | Too many codes asked for. Try again later, or sign in another way. |
| `emailSendFailed` | Couldn't send the email. Try again. |
| `emailCheckTitle` | Check your email |
| `emailCodeSent` | We sent a code to {address}. It works for 10 minutes. |
| `emailNewCodeSent` | We sent a new code to {address}. It works for 10 minutes. |
| `emailCodeSentDead` | We sent a code to {address}. |
| `emailCodeLabel` | Code |
| `emailSignIn` | Sign in |
| `emailSigningIn` | Signing in… |
| `emailCodeWrong` | That code isn't right. Check it and try again. |
| `emailCodeVoid` | Too many wrong codes, so this code no longer works. Send a new one. |
| `emailCodeExpired` | This code has expired. Send a new one. |
| `emailCodeLinkHint` | The email also holds a link. Opening it in this browser signs you in too. |
| `emailDifferentAddress` | Use a different address |
| `emailResendCode` | Send a new code |
| `emailCodeResent` | New code sent |
| `emailLinkSent` | We sent a link to {address}. Open it to finish signing in. |
| `emailNewLinkSent` | We sent a new link to {address}. Open it to finish signing in. |
| `emailLinkWorksFor` | It works for 10 minutes. |
| `emailLinkThisBrowser` | It only works in this browser, so open the email on this device. |
| `emailResendLink` | Send a new link |
| `emailLinkResent` | New link sent |
| `emailLinkTitle` | Sign in to {site} |
| `emailLinkBody` | Press the button to finish signing in with this email address. |
| `emailLinkBodyNoAddress` | Press the button to finish signing in. |
| `emailLinkFinish` | Finish signing in |
| `emailLinkFine` | Didn't ask to sign in? Close this page; nothing has happened. |
| `emailLinkOtherTitle` | Open the link where you asked |
| `emailLinkOtherBody` | This link only works in the browser where the email address was entered. Open the email there, or type the code from the email on the page where you entered it. |
| `emailLinkOtherBodyNoCode` | This link only works in the browser where the email address was entered. Open the email there. |
| `emailLinkOtherBack` | Sign in on this device instead |
| `emailLinkDeadTitle` | This link no longer works |
| `emailLinkDeadBody` | It has already been used, or it has expired. |
| `emailLinkBack` | Back to sign in |
| `orgInviteLedeEmail` | You get a link to share. The first person to open it and sign in joins {name} with this role. |
| `orgInviteTo` | Send the invitation to |
| `orgInviteToOptional` | Optional |
| `orgInviteToHelp` | We email the link to this address as well as showing it to you. Whoever opens the link can join, whatever address they sign in with. |
| `orgInviteToInvalid` | Enter a full address, like name@example.com, or leave it empty. |
| `orgLinkSentTitle` | Sent to {address} |
| `orgLinkSentBody` | The email holds this link. It's also shown here once, so copy it now if you want to send it another way. |
| `orgSentTo` | Sent to |
| `passkeysTitle` | Passkeys |
| `passkeysEmptyTitle` | No passkeys yet |
| `passkeysEmptyBody` | A passkey lets you sign in with your fingerprint, face or screen lock. |
| `addPasskey` | Add a passkey |
| `passkeySynced` | Synced |
| `passkeySyncedHelp` | Works on every device signed in to the same password manager. |
| `passkeyDeviceOnly` | This device only |
| `passkeyDeviceOnlyHelp` | Works only on the device it was made on. |
| `passkeyCreated` | Added {date} |
| `passkeyLastUsed` | Last used {date} |
| `passkeyNeverUsed` | Never used |
| `passkeyJustAdded` | Just added |
| `renamePasskey` | Rename |
| `renamePasskeyLabel` | Rename {name} |
| `removePasskey` | Remove |
| `removePasskeyLabel` | Remove {name} |
| `renamePasskeyField` | Rename this passkey |
| `passkeyNameHint` | Only you see this name. |
| `passkeyNameCount` | {count} / {max} |
| `savePasskeyName` | Save |
| `savingPasskeyName` | Saving… |
| `namePasskeyField` | Name your new passkey |
| `passkeyCreateHint` | Next, your browser asks you to create the passkey. |
| `createPasskey` | Continue |
| `passkeyConfirmedWith` | Confirmed with {provider} |
| `passkeyConfirmedWithPasskey` | Confirmed with a passkey |
| `passkeyDefaultName` | Passkey on {system} |
| `passkeyDefaultNameUnknown` | Passkey |
| `passkeyAddedLine` | Passkey added. You can sign in with it now. |
| `passkeyRenamedLine` | Passkey renamed. |
| `passkeyRemovedLine` | Passkey removed. |
| `passkeyOnlyWay` | You can't remove your only way to sign in. Add another passkey or connect an account first. |
| `addPasskeyTitle` | Add a passkey |
| `addPasskeyBodyChoices` | Confirm it's you first. Then your browser asks you to create the new passkey. |
| `addPasskeyBodyProvider` | First you confirm it's you with {provider}. Then your browser asks you to create the passkey. |
| `confirmIdentityNeeded` | Confirm it's you to continue. |
| `confirmWith` | Confirm with |
| `usePasskey` | Use a passkey |
| `passkeyReverifyFailed` | Couldn't confirm it's you with a passkey. Try again. |
| `passkeyReverifyTitle` | Confirm it's you |
| `passkeyTryAgain` | Try again |
| `removePasskeyTitle` | Remove “{name}”? |
| `removePasskeyBody` | This passkey will stop working for sign-in. Your device may still list it until you delete it there. |
| `passkeySummary` | {kind}, added {date} |
| `removePasskeyConfirm` | Remove passkey |
| `removingPasskey` | Removing… |
| `removePasskeyReturned` | You confirmed with {provider}. Confirm once more to remove this passkey. |
| `passkeyAddFailed` | Couldn't add the passkey. Try again. |
| `passkeyAlreadyOnDevice` | This device already has a passkey for your account. |
| `passkeyNameRefused` | Give the passkey a name of up to 64 characters, with no line breaks. |
| `passkeyExistsRefused` | This passkey is already registered to an account. |
| `passkeyLimitRefused` | You already have 20 passkeys. Remove one before adding another. |
| `passkeyRenameFailed` | Couldn't rename the passkey. Try again. |
| `passkeyRemoveFailed` | Couldn't remove the passkey. Try again. |

A `{name}` in braces is a value the component fills in. A name with no value stays as written. The organisation components' keys are listed under [Organisations](organizations.md#strings).

### One provider's button

The key `signInWith.{id}`, such as `signInWith.github`, sets the text of one provider's sign-in button and leaves the others on `signInWith` with their own label. It is not one of the keys above. **A per-provider string is used as written: its `{provider}` placeholder is not filled.**

```tsx
localization={{ "signInWith.github": "Continue with your GitHub account" }}
```

A key that names a provider the public config does not list is never read.

### Admin page strings

`AdminPanel`'s own strings are overridden the same way, in the provider's `localization` or the panel's. It also uses `cancel`, `close`, `retry`, `loading`, `accountsTitle`, `accountLinked`, `sessionsTitle`, `sessionDevice`, `sessionUnknown`, `revokeSession`, `revokeSessionLabel`, `revoking`, `revokingSessionLabel`, `deleteReverifyAgain`, `reverifyStart`, `userIdLabel`, `copyUserId`, `copiedUserId` and, for passkeys, `passkeysTitle`, `passkeySynced`, `passkeySyncedHelp`, `passkeyDeviceOnly`, `passkeyDeviceOnlyHelp`, `passkeyCreated`, `passkeyLastUsed`, `passkeyNeverUsed`, `removePasskeyLabel`, `passkeySummary`, `removePasskeyConfirm`, `removingPasskey`, `confirmIdentityNeeded`, `confirmWith`, `usePasskey`, `passkeyWaiting` and `passkeyReverifyFailed` from the table above. Its keys and their English text are in `packages/react/src/admin/strings.ts`, for example `adminTitle` (Admin), `searchPlaceholderLogin` (Start of a login, such as ada), `notAvailableTitle` (Not available), `banTitle` (Ban {name}?), `banReturned` (You confirmed with {provider}. Confirm once more to ban {name}.), `clearUsernameTitle` (Clear the username {username}?) and `toastUsernameCleared` (Username cleared).

## With Convex

`ConvexProviderWithEvoAuth` from `@evo-auth/react/convex` goes inside `AuthProvider` and sends the access token with every Convex call. It takes `client`, such as a `ConvexReactClient`. See the [TanStack Start guide](tanstack-start.md#the-root-route) for the whole root route.
