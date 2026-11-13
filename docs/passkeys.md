# Passkeys

This page is for a developer turning on passkeys in an app that uses `@evo-auth/react`. A passkey lets a signed-in user sign in later with their fingerprint, face or screen lock (Windows Hello, iCloud Keychain, Google Password Manager or a security key) instead of a provider, and confirm their identity with it before a sensitive action.

A passkey is never a way to sign up. A user first signs in with a provider, then adds a passkey from their profile.

## Turning them on

Set [`passkeys.enabled`](reference/configuration.md#passkeysenabled) to `true` in the server config. `publicConfig` then carries `passkeys: true`, and the components show passkeys with no change to your React code. Leave [`passkeys.rpId`](reference/configuration.md#passkeysrpid) out unless several hosts under one parent domain must share passkeys: by default it is `publicUrl`'s host name. A wrong value fails safe, because the browser refuses the ceremony.

With passkeys off, nothing on any screen changes and the passkey routes do not exist.

## What the user sees

- **`SignIn`** ends its list with "Sign in with a passkey", when the browser can use one. While the browser shows its own prompt, the button waits and the provider buttons are held. After a successful sign-in the browser goes to the `redirect` prop, or to the page the user is on, exactly as after a provider sign-in, and the provider reads the new session there.
- **`UserProfile`** has a Passkeys section. Each passkey shows its name, when it was added, when it was last used, and "Synced" or "This device only". The user can add, rename and remove passkeys.
- **Adding** asks for a recent confirmation of identity first: "Use a passkey" when the user already has one this browser can use, otherwise the provider. Then a row names the new passkey, filled with "Passkey on Windows" (or the system the browser reports), or "Passkey" when the system cannot be read, and the user can change it before the browser's prompt.
- **Every confirmed action** in the profile (deleting the account, connecting or disconnecting an account, adding or removing a passkey) and on the admin page (ban, unban, delete) offers "Use a passkey" beside the provider when the user has a passkey this browser can use. A passkey confirms in place, with no trip to the provider.
- **`AdminPanel`** lists a user's passkeys on their page, each with a remove control behind a confirmation. The removal is recorded with the admin as the actor. Only the user can add or rename their passkeys.

The last way to sign in, accounts and passkeys counted together, cannot be removed, by the user or by an admin. An admin who wants to stop a user signing in bans or deletes them instead.

## When the browser's prompt does not finish

| What happened | What the user sees |
| --- | --- |
| The user closed the prompt, or it timed out (`NotAllowedError`) | The card or dialog goes back to how it was. Nothing more is sent. |
| The device already holds a passkey for this account (`InvalidStateError` while adding) | "This device already has a passkey for your account." |
| Any other browser error, such as `SecurityError` from a wrong `rpId` | A refusal line. |
| The server refused the completed ceremony | A refusal line; a bad name, a passkey already registered and the limit of 20 each get their own sentence. |

## Your own screens

[`usePasskeys()`](react.md#usepasskeys) gives the same list and actions for a screen of your own. The package converts every byte string by hand and never calls `PublicKeyCredential.parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON` or `toJSON`, which WebKit lacks.

## Limits

- The server enforces its own rules; see [Passkeys in the security model](security-model.md#passkeys) for the checks, the counter rule and what an attacker would need.
- Passkey autofill in a sign-in field, signing up with a passkey, and attestation (knowing which make of authenticator the user has) are not offered.
- Removing a passkey here does not remove it from the user's device or password manager, which may still list it until the user deletes it there.
