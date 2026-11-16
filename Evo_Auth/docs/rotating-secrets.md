<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0032 REQ-0079 REQ-0006 REQ-0074 REQ-0057 REQ-0045 ARC-0007 ARC-0016 ARC-0028 ARC-0010 ARC-0012 REQ-0082 REQ-0083 REQ-0084 REQ-0089 ARC-0038 IMP-0025 -->
# Rotating secrets

This page is for the person who replaces `EVO_AUTH_SECRET` (the master secret), `EVO_AUTH_PROXY_SECRET` (the secret shared by the proxy and the auth endpoints), `EVO_AUTH_PASSWORD_PEPPER` (the pepper of password hashes) or `EVO_AUTH_SECOND_FACTOR_KEY` (the key of two-step sign-in). Signing keys are separate: see [rotating the signing keys](convex.md#rotating-the-signing-keys).

None of the four has a command that replaces it. You make a new value and set it where the old one is.

## Making a secret

All four have the same rule: base64url text without padding that decodes to at least 32 bytes. The proxy secret, the pepper and the second-factor key must also differ from the master secret, and the second-factor key from the pepper; start-up is refused otherwise. The proxy secret sits on the app server, and a reused value would put the master secret there.

Make 32 random bytes in base64url form:

```
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Keep the value in a variable of your shell or a password manager. Do not write it into a file the repository tracks, a log or a chat.

## Replacing `EVO_AUTH_SECRET`

**Effect: it signs everyone out.** Every key the product uses is derived from the master secret, so replacing it changes all of them at once:

- **Sign-in cookies stop opening.** A sign-in in flight fails with the generic refusal, and the user starts again.
- **Client-address hashes change.** The rate-limit rows start counting afresh.
- **The refresh MAC key changes.** Every refresh token fails its MAC and is treated as junk, with no storage read and no revocation. Everyone is signed out and signs in again.
- **Signed access tokens are not affected** until they expire, because the signing keys are separate. A user keeps working for up to `accessToken.lifetimeSeconds` (300 seconds by default), then finds the session gone.

Steps:

1. Make the new value (above).
2. Set `EVO_AUTH_SECRET` to it everywhere the auth endpoints read it. On Convex that is the deployment: `npx convex env set EVO_AUTH_SECRET`, with the value on standard input. If you keep a copy in `.env.local`, replace the value there too.
3. If your auth endpoints run on a host that builds `createAuth` once, restart it. On Convex the next request uses the new value, with no push, because the environment is read on each auth request.
4. Run `npx evo-auth check`.

Do not set it to the value of `EVO_AUTH_PROXY_SECRET`. `evo-auth check` reads the env file, not the running process, so keep the file in step with the deployments, or its report describes the old value.

## Replacing `EVO_AUTH_PROXY_SECRET`

The auth deployment and the app's proxy must hold the same value. Replacing it means setting the same new value on both, and requests that arrive between the two changes are refused with `proxy_refused`.

Steps:

1. Make the new value (above).
2. Set it on the auth deployment: `npx convex env set EVO_AUTH_PROXY_SECRET`, value on standard input.
3. Set it on the app server and restart the app server, which reads it when it starts.
4. Run `npx evo-auth check`.

Do the two changes close together. Between them, every request through the proxy is refused, sign-ins, refreshes and the handshake included. The secret is not used to derive any session or token key, so replacing it changes no stored session.

The proxy secret stays on the app server and the auth deployment. Never put it in a client bundle, a `VITE_` variable or a log.

## Replacing `EVO_AUTH_PASSWORD_PEPPER`

**Effect: every user must reset their password.** Each stored password hash was made with the old pepper, so none of them verifies with the new one. Until a person resets, their right password is refused like a wrong one, and each try counts as a failed sign-in. Sessions that exist are not affected. Replace the pepper only if it has leaked; see [Email and password](email-password.md#the-pepper).

Steps:

1. Make the new value (above).
2. Set `EVO_AUTH_PASSWORD_PEPPER` to it everywhere the auth endpoints read it. On Convex that is the deployment: `npx convex env set EVO_AUTH_PASSWORD_PEPPER`, with the value on standard input. Replace the copy in `.env.local` too.
3. Restart a host that builds `createAuth` once. On Convex the next request uses the new value.
4. Run `npx evo-auth check`.
5. Tell your users to use "Forgot password?". The reset email needs your `email.sender` to work.

## Replacing `EVO_AUTH_SECOND_FACTOR_KEY`

**Effect: everyone with two-step sign-in sets it up again, after their factor is removed.** The key cannot be rotated. The auth endpoints read one second-factor key and have no place for a previous one, so nothing stored is moved to the new key. Every authenticator secret was sealed with the old key and every backup code hash was made with it, so after the change:

- An authenticator code is answered `503 unavailable`, because the stored secret no longer opens. That holds at a sign-in's second step, when the person confirms their identity with the authenticator, and when they finish an authenticator set-up begun before the change.
- A backup code is refused as a wrong code.
- A passkey still completes the second step, for a person who has one while `passkeys.enabled` is on.
- Sessions that already exist are not affected.

So a person with only an authenticator and backup codes cannot finish a sign-in until their factor is removed. Replace the key only if it has leaked; see [Two-step sign-in](second-factor.md#the-key).

Steps:

1. Make the new value (above).
2. Set `EVO_AUTH_SECOND_FACTOR_KEY` to it everywhere the auth endpoints read it. On Convex that is the deployment: `npx convex env set EVO_AUTH_SECOND_FACTOR_KEY`, with the value on standard input. On the standalone server it is the server's environment. Replace the copy in `.env.local` too. The app server does not read it.
3. Restart a host that builds `createAuth` once. On Convex the next request uses the new value.
4. Run `npx evo-auth check`.
5. Remove the second factor of each person who has one: an admin does it from the admin page (`POST {basePath}/admin/user/second-factor/remove`), or you run `evo-auth-server users second-factor remove <id>` on the standalone server, or call the server API's `removeSecondFactor(userId)`. Each removal ends that person's sessions and queues their notice when `email.sender` is set. `GET {basePath}/admin/user` shows whether a person has a factor. See [Recovery](second-factor.md#recovery).
6. Tell those people to set up their authenticator again. Their next sign-in is one factor again, or, under `secondFactor.required`, goes through set-up.

## See also

- [Security model](security-model.md)
- [The proxy and the client address](proxy-and-client-address.md)
