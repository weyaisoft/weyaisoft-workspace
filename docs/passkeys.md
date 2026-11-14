# Passkeys

This page is for a developer turning on passkeys in an app that uses `@evo-auth/react`. A passkey lets a signed-in user sign in later with their fingerprint, face or screen lock (Windows Hello, iCloud Keychain, Google Password Manager or a security key) instead of a provider, and confirm their identity with it before a sensitive action.

A passkey is never a way to sign up. A user first signs in with a provider, then adds a passkey from their profile.

## Turning them on

Set [`passkeys.enabled`](reference/configuration.md#passkeysenabled) to `true` in the server config:

```ts
export const authConfig = validateConfig({
  publicUrl: "https://example.com/auth",
  providers,
  passkeys: { enabled: true },
});
```

`publicConfig` then carries `passkeys: true`, and the components show passkeys with no change to your React code. Both examples in this repository run with passkeys on.

**`rpId`.** A passkey is bound to its relying party id, a host name. Leave [`passkeys.rpId`](reference/configuration.md#passkeysrpid) out and it is `publicUrl`'s host name, which is right for almost every app. Set it only when several hosts under one parent domain must share passkeys, and then to that parent: for a `publicUrl` at `https://auth.example.com/auth`, `rpId: "example.com"` lets the same passkeys work on `app.example.com`. At start-up it must equal `publicUrl`'s host name or be a parent domain of it with at least two labels, and it cannot be set when the host is an IP address. There is no public-suffix check, so a value such as `co.uk` passes start-up; it still fails safe, because the browser refuses any ceremony whose `rpId` is not the page's host or a registrable parent of it, and the user sees a refusal line. Changing `rpId` later makes every passkey already added unusable. Browsers accept `localhost` over plain http, which is how the examples run.

With passkeys off, nothing on any screen changes and the passkey routes do not exist.

## Trying it

In either example (`examples/tanstack-convex` or `examples/tanstack-server`, each with its own README steps), sign in with GitHub, open Profile and choose "Add a passkey". The browser asks you to confirm with GitHub first if your last confirmation is not recent, then to name the passkey, then shows its own prompt (Windows Hello, Touch ID, a phone or a security key). Sign out, and "Sign in with a passkey" on the sign-in page signs you back in with the passkey alone.

## At a shared sign-in server

With passkeys on at a hub, its chooser counts the passkey as a way in and links to the hub's own sign-in page, so a person whose only way in is a passkey can sign in to an app through the hub, and confirm their identity when an app asks for a fresh sign-in. The apps themselves need nothing new. See [Passkeys at the hub](hub.md).

## What the user sees

- **`SignIn`** ends its list with "Sign in with a passkey", when the browser can use one. While the browser shows its own prompt, the button waits and the provider buttons are held. After a successful sign-in the browser goes to the `redirect` prop, or to the page the user is on, exactly as after a provider sign-in, and the provider reads the new session there.
- **`UserProfile`** has a Passkeys section. Each passkey shows its name, when it was added, when it was last used, and "Synced" or "This device only". The user can add, rename and remove passkeys.
- **Adding** asks for a recent confirmation of identity first: "Use a passkey" when the user already has one this browser can use, otherwise the provider. Then a row names the new passkey, filled with "Passkey on Windows" (or the system the browser reports), or "Passkey" when the system cannot be read, and the user can change it before the browser's prompt.
- **Every confirmed action** in the profile (deleting the account, connecting or disconnecting an account, adding or removing a passkey) and on the admin page (ban, unban, delete) offers "Use a passkey" beside the provider when the user has a passkey this browser can use. A passkey confirms in place, with no trip to the provider.
- **`AdminPanel`** lists a user's passkeys on their page, each with a remove control behind a confirmation. The removal is recorded with the admin as the actor. Only the user can add or rename their passkeys.

The last way to sign in, accounts and passkeys counted together, cannot be removed, by the user or by an admin. An admin who wants to stop a user signing in bans or deletes them instead.

Removing a passkey ends the user's other sessions: the user's own removal signs out every other device, and its confirmation says so; an admin's removal signs the user out everywhere. See [Revocation](security-model.md#revocation).

## When the browser's prompt does not finish

| What happened | What the user sees |
| --- | --- |
| The user closed the prompt, or it timed out (`NotAllowedError`) | The card or dialog goes back to how it was. Nothing more is sent. |
| The device already holds a passkey for this account (`InvalidStateError` while adding) | "This device already has a passkey for your account." |
| Any other browser error, such as `SecurityError` from a wrong `rpId` | A refusal line. |
| The server refused the completed ceremony | A refusal line; a bad name, a passkey already registered and the limit of 20 each get their own sentence. |

## Your own screens

[`usePasskeys()`](react.md#usepasskeys) gives the same list and actions for a screen of your own. The package converts every byte string by hand and never calls `PublicKeyCredential.parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON` or `toJSON`, which WebKit lacks.

## What the tests prove, and what only a real device does

The three-browser suite (`tests/acceptance/app/passkeys.spec.ts` and `hub-passkeys.spec.ts`) runs the example in headless Chromium, Firefox and WebKit with Playwright's virtual authenticator, which stands in for `navigator.credentials` in the page. It proves, in all three:

- adding a passkey from the profile, signing out, and signing in with the passkey alone;
- confirming identity with it before removing a passkey and before deleting the account; renaming; removing, after which the server refuses that passkey at sign-in;
- refusal of a passkey made for another `rpId`, of a signature counter that went backwards, and of a banned or deleted user;
- at a hub, a person whose only way in is a passkey signing in to an app through the chooser, and confirming their identity for an app with a fresh `auth_time`, or cancelling and the app receiving `login_required`.

The virtual authenticator always makes ES256 keys, always reports the user present and verified, never reports a backed-up (synced) passkey, and shows no account chooser. So these need a real device: Windows Hello, iCloud Keychain, Google Password Manager and security keys, signing in with a phone by QR code, the real user-verification prompts, an RS256 passkey (Windows Hello on many machines; the server's RS256 check is tested in core), the "Synced" label, and the refusal of a response without user verification (tested in core).

## Limits

- The server enforces its own rules; see [Passkeys in the security model](security-model.md#passkeys) for the checks, the counter rule and what an attacker would need.
- Passkey autofill in a sign-in field, signing up with a passkey, and attestation (knowing which make of authenticator the user has) are not offered.
- Removing a passkey here does not remove it from the user's device or password manager, which may still list it until the user deletes it there.
