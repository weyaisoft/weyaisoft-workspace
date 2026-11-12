> This file is generated from the configuration definition in `@evo-auth/core` (`packages/core/src/config/definition.ts`). Do not edit it by hand: change the source, then run `pnpm docs:generate` to write it again. `pnpm check:docs` fails when this file differs from the generated output.

# Configuration reference

## Settings

Every setting appears once, in the order the definition lists it.

### `publicUrl`

- Type: `string`
- Default: none; the setting is required
- Limits: an absolute http or https URL in its normal form (lower-case scheme and host, no default port, no dot segments) with no query, fragment or user name, whose path equals basePath; http needs cookies.devMode
- Description: The absolute URL the browser uses for the auth endpoints: the origin plus basePath, for example https://app.example.com/auth. Used exactly as the token issuer (iss), the base of each provider callback ({publicUrl}/{id}/callback) and the JWKS location ({publicUrl}/.well-known/jwks.json), so it must be written exactly as a URL parser would write it back: the origin followed by the path and nothing else.

### `basePath`

- Type: `string`
- Default: `/auth`
- Limits: one or more /segments of letters, digits and . \_ \~ - (the pattern ^(/\[A-Za-z0-9.\_\~-\]+)+$), with no trailing /, no percent-encoding and no . or .. segment
- Description: The path under which the auth endpoints are served; the refresh cookie's Path. Only unreserved URL characters are allowed, so the value can be written into the cookie's Path attribute unchanged and cannot add another attribute such as Domain or SameSite.

### `appId`

- Type: `string`
- Default: the origin of publicUrl
- Limits: a non-empty string with no control characters
- Description: The audience (aud) written into and checked on every access token.

### `cookies`

#### `cookies.prefix`

- Type: `string`
- Default: `evo`
- Limits: lower-case letters and digits, at least one
- Description: The prefix of every cookie name, for example \_\_Host-evo_session.

#### `cookies.devMode`

- Type: `boolean`
- Default: `false`
- Limits: true only when publicUrl is http on a loopback host (localhost, 127.0.0.0/8 or \[::1\])
- Description: Development cookie mode: drops the \_\_Host- and \_\_Secure- prefixes and the Secure flag so cookies work on http://localhost. Never for production.

### `allowedOrigins`

- Type: `string[]`
- Default: \[the origin of publicUrl\]
- Limits: exact http or https origins (scheme, host and port only), no wildcards
- Description: Origins whose POST requests are accepted; the CSRF check. Separate from allowedRedirectOrigins.

### `allowedRedirectOrigins`

- Type: `string[]`
- Default: \[the origin of publicUrl\]
- Limits: exact http or https origins (scheme, host and port only), no wildcards or patterns
- Description: Origins an absolute redirect may point to after sign-in. Any other redirect falls back to afterSignInUrl.

### `afterSignInUrl`

- Type: `string`
- Default: `/`
- Limits: a relative path starting with exactly one / (not // or /\\), with no backslash, only visible ASCII characters (U+0021 to U+007E; percent-encode any other character) and no . or .. segment before any ? or #, plain or written with %2e or %2E, or an absolute http or https URL with no user name or password, written exactly as a URL parser writes it back (lower-case scheme and host, the host in its ASCII (xn--) form, no default port, no dot segments, a / before any ? or #, and non-ASCII characters in the path, query and fragment percent-encoded; a bare origin may leave out the final /), whose origin is in allowedRedirectOrigins; no spaces, other whitespace or control characters; at most 2,048 characters
- Description: Where the browser goes after sign-in when no valid redirect was given.

### `afterSignOutUrl`

- Type: `string`
- Default: `/`
- Limits: a relative path starting with exactly one / (not // or /\\), with no backslash, only visible ASCII characters (U+0021 to U+007E; percent-encode any other character) and no . or .. segment before any ? or #, plain or written with %2e or %2E, or an absolute http or https URL with no user name or password, written exactly as a URL parser writes it back (lower-case scheme and host, the host in its ASCII (xn--) form, no default port, no dot segments, a / before any ? or #, and non-ASCII characters in the path, query and fragment percent-encoded; a bare origin may leave out the final /), whose origin is in allowedRedirectOrigins; no spaces, other whitespace or control characters; at most 2,048 characters
- Description: Where the browser goes after sign-out.

### `signInUrl`

- Type: `string`
- Default: `/sign-in`
- Limits: a relative path starting with exactly one / (not // or /\\), with no backslash, only visible ASCII characters (U+0021 to U+007E; percent-encode any other character) and no . or .. segment before any ? or #, plain or written with %2e or %2E, or an absolute http or https URL with no user name or password, written exactly as a URL parser writes it back (lower-case scheme and host, the host in its ASCII (xn--) form, no default port, no dot segments, a / before any ? or #, and non-ASCII characters in the path, query and fragment percent-encoded; a bare origin may leave out the final /), whose origin is in allowedRedirectOrigins; no spaces, other whitespace or control characters; at most 2,048 characters
- Description: The app's sign-in page. Failed navigation requests redirect here with error=\<code\>.

### `session`

#### `session.lifetimeSeconds`

- Type: `integer`
- Default: 2592000 (30 days)
- Limits: a whole number from 3600 to 34560000 (1 hour to 400 days, the browsers' cookie limit)
- Description: How long a session lasts from sign-in; the refresh cookie's lifetime.

### `accessToken`

#### `accessToken.lifetimeSeconds`

- Type: `integer`
- Default: 300 (5 minutes)
- Limits: a whole number from 60 to 900 (1 to 15 minutes)
- Description: How long an access token (JWT) is valid.

### `clockSkewSeconds`

- Type: `integer`
- Default: `5`
- Limits: a whole number from 0 to 60
- Description: Clock skew allowed when checking a token's exp and nbf.

### `refresh`

#### `refresh.reuseGraceSeconds`

- Type: `integer`
- Default: `30`
- Limits: a whole number from 0 to 60
- Description: How long the immediately previous refresh token may be exchanged again, for concurrent reloads and lost responses. 0 turns the window off: then a failed sign, a lost response, a double reload or restored tabs each end the session and cost a sign-in.

### `reverification`

#### `reverification.maxAgeSeconds`

- Type: `integer`
- Default: 600 (10 minutes)
- Limits: a whole number from 60 to 3600 (1 minute to 1 hour)
- Description: How recent the session's last provider confirmation must be for account deletion.

### `rateLimits`

#### `rateLimits.redirect_fallback_site.limit`

- Type: `integer`
- Default: `100`
- Limits: a whole number from 1 to 1000000
- Description: Requests allowed per window. Redirect-fallback warning events across the whole site (key redirect_fallback_site:all). Hit before the per-address bucket; above it the fallback still happens and only the event is skipped.

#### `rateLimits.redirect_fallback_site.windowSeconds`

- Type: `integer`
- Default: `600`
- Limits: a whole number from 1 to 86400 (1 day)
- Description: Length of the fixed window in seconds. Redirect-fallback warning events across the whole site (key redirect_fallback_site:all). Hit before the per-address bucket; above it the fallback still happens and only the event is skipped.

#### `rateLimits.redirect_fallback.limit`

- Type: `integer`
- Default: `1`
- Limits: a whole number from 1 to 1000000
- Description: Requests allowed per window. Redirect-fallback warning events per client address, counted only when the site-wide bucket admits.

#### `rateLimits.redirect_fallback.windowSeconds`

- Type: `integer`
- Default: `600`
- Limits: a whole number from 1 to 86400 (1 day)
- Description: Length of the fixed window in seconds. Redirect-fallback warning events per client address, counted only when the site-wide bucket admits.

#### `rateLimits.callback_refusal.limit`

- Type: `integer`
- Default: `20`
- Limits: a whole number from 1 to 1000000
- Description: Requests allowed per window. Refused sign-in callbacks per client address, counted only when the request is refused after the sign-in cookie opened, so successful sign-ins never count.

#### `rateLimits.callback_refusal.windowSeconds`

- Type: `integer`
- Default: `600`
- Limits: a whole number from 1 to 86400 (1 day)
- Description: Length of the fixed window in seconds. Refused sign-in callbacks per client address, counted only when the request is refused after the sign-in cookie opened, so successful sign-ins never count.

#### `rateLimits.sign_in_account.limit`

- Type: `integer`
- Default: `10`
- Limits: a whole number from 1 to 1000000
- Description: Requests allowed per window. Successful sign-ins per provider account, counted once the account is known.

#### `rateLimits.sign_in_account.windowSeconds`

- Type: `integer`
- Default: `600`
- Limits: a whole number from 1 to 86400 (1 day)
- Description: Length of the fixed window in seconds. Successful sign-ins per provider account, counted once the account is known.

#### `rateLimits.session_refresh.limit`

- Type: `integer`
- Default: `60`
- Limits: a whole number from 1 to 1000000
- Description: Requests allowed per window. Refresh-token exchanges per session at the handshake and POST {basePath}/token, counted after reuse is checked, so a tripped limit never hides a reuse.

#### `rateLimits.session_refresh.windowSeconds`

- Type: `integer`
- Default: `600`
- Limits: a whole number from 1 to 86400 (1 day)
- Description: Length of the fixed window in seconds. Refresh-token exchanges per session at the handshake and POST {basePath}/token, counted after reuse is checked, so a tripped limit never hides a reuse.

#### `rateLimits.self_read.limit`

- Type: `integer`
- Default: `300`
- Limits: a whole number from 1 to 1000000
- Description: Requests allowed per window. GET {basePath}/me and GET {basePath}/sessions carrying a Bearer token, per client address.

#### `rateLimits.self_read.windowSeconds`

- Type: `integer`
- Default: `600`
- Limits: a whole number from 1 to 86400 (1 day)
- Description: Length of the fixed window in seconds. GET {basePath}/me and GET {basePath}/sessions carrying a Bearer token, per client address.

#### `rateLimits.self_service.limit`

- Type: `integer`
- Default: `30`
- Limits: a whole number from 1 to 1000000
- Description: Requests allowed per window. Self-service POSTs (session revoke, sign out everywhere, account delete) per session.

#### `rateLimits.self_service.windowSeconds`

- Type: `integer`
- Default: `600`
- Limits: a whole number from 1 to 86400 (1 day)
- Description: Length of the fixed window in seconds. Self-service POSTs (session revoke, sign out everywhere, account delete) per session.

### `authEvents`

#### `authEvents.retentionSeconds`

- Type: `integer`
- Default: 7776000 (90 days)
- Limits: a whole number from 86400 to 34560000 (1 to 400 days)
- Description: How long an auth event row is kept: each row's expiresAt is set when it is written, to its time plus this value, and a batched sweep removes expired rows. Changing the setting does not rewrite rows already written; they keep the expiresAt set when they were written.

### `providers`

- Type: `Provider[]`
- Default: none; the setting is required
- Limits: a list of provider objects, each with a unique id of lower-case letters, digits and hyphens, kind oauth2, and the functions authorizationUrl, exchangeCode and fetchProfile
- Description: The enabled sign-in providers, for example \[github()\].

## Environment variables

Every variable appears once, in the order the definition lists it.

### `EVO_AUTH_SECRET`

- Read by: `auth` (required)
- Holds a secret: yes
- Purpose: The master secret. Its decoded bytes are the HKDF input for every internal key: the client-address HMAC key, the sign-in cookie key and the refresh MAC key.
- Strength rule: base64url text without padding that decodes to at least 32 bytes; generate 32 random bytes

### `EVO_AUTH_PROXY_SECRET`

- Read by: `proxy` (required), `auth` (not required)
- Holds a secret: yes
- Purpose: Shared by the auth deployment and the app's proxy only. When set on the auth side, every request must carry it in X-Evo-Proxy-Secret and the client address is read only from X-Evo-Client-IP. Required on Convex outside the development cookie mode.
- Strength rule: base64url text without padding that decodes to at least 32 bytes, the rule of EVO_AUTH_SECRET, and it must differ from EVO_AUTH_SECRET; fromEnv refuses it otherwise

### `EVO_AUTH_SIGNING_KEY`

- Read by: `auth` (required)
- Holds a secret: yes
- Purpose: The active private signing key for access tokens. Its kid is recomputed as the RFC 7638 thumbprint.
- Strength rule: an ES256 (P-256) private key as a JWK whose public part is in EVO_AUTH_PUBLIC_KEYS

### `EVO_AUTH_PUBLIC_KEYS`

- Read by: `render` (required), `auth` (required)
- Holds a secret: no
- Purpose: The public key set: the active key plus any retiring ones, each retiring key with a removeAfter time. Published at {publicUrl}/.well-known/jwks.json.
- Strength rule: a JSON list of ES256 (P-256) public JWKs that contains the active key

### `EVO_AUTH_GITHUB_CLIENT_ID`

- Read by: `auth` (required); read only when the `github` provider is enabled
- Holds a secret: no
- Purpose: The client id of the GitHub OAuth app. Read only when the github provider is enabled.
- Strength rule: none stated

### `EVO_AUTH_GITHUB_CLIENT_SECRET`

- Read by: `auth` (required); read only when the `github` provider is enabled
- Holds a secret: yes
- Purpose: The client secret of the GitHub OAuth app. Read only when the github provider is enabled.
- Strength rule: none stated
