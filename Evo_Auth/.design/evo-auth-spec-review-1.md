<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 1

These are the Evo_Bench lead's answers to the EVO_AUTH agent's 10 points and the owner's addition (point 11), dated 2026-11-11. Where this file and `evo-auth-spec.md` differ, this file wins. Clerk facts come from Clerk's docs, checked 2026-11-11 (sources at the end).

The biggest change: points 1, 2 and 7 are answered together by adopting Clerk's split-cookie design and its handshake. That replaces the proposed Path=/ refresh cookie and the non-rotating server read.

## 1. Cookie path

**How Clerk does it.** Clerk never sends its long-lived credential to app pages. `__client` sits on the auth domain, and the docs say this "keeps it out of your app's logs if those leak". Pages receive only `__session`, a 60-second JWT on the app domain, plus `__client_uat`, a non-secret "updated at" marker that tells the server whether the user should be signed in.

**Verdict.** The bug is real: a `Path=/auth` cookie never reaches page requests. The fix should not be `Path=/`, though. That would send the long-lived credential with every page load and through the app's logs, which Clerk deliberately avoids. Use three cookies instead.

**Replacement wording (section 4, the cookie table):**

| Cookie (default name) | Holds | Attributes | Lifetime |
|---|---|---|---|
| `__Host-evo_session` | The access token (JWT) | HttpOnly, Secure, SameSite=Lax, Path=/ | The access token lifetime |
| `__Secure-evo_refresh` | The refresh token | HttpOnly, Secure, SameSite=Lax, Path=`{basePath}` (default `/auth`) | The session lifetime |
| `__Host-evo_uat` | Last sign-in or sign-out time; `0` when signed out. Not secret. | Secure, SameSite=Lax, Path=/ | The session lifetime |

- The refresh cookie never reaches page routes; only auth endpoints see it.
- Names come from `cookies.prefix` (default `evo`).
- In development on `http://localhost`, the `__Host-` and `__Secure-` prefixes and the `Secure` flag are dropped. The config check refuses any other `http://` origin.

## 2. Rotation versus server rendering

**How Clerk does it.** The server sorts each request into one of three states:
- **signed-in:** a valid `__session`;
- **signed-out:** no token;
- **handshake:** an expired token with `__client_uat` > 0.

In the handshake state it returns a 307 to the auth server's handshake endpoint. That endpoint reads the long-lived cookie, sets fresh cookies and redirects back. The app server never handles the long-lived credential itself.

**Verdict.** Reject the server-only, non-rotating read. Anyone holding a stolen refresh cookie could load pages and receive access tokens (through point 7's hand-off) indefinitely, and reuse detection would never fire. Keep one rule: the refresh token is only ever exchanged by rotating it.

The ordinary races you list (a double reload, restored tabs, an abandoned response) are what Okta and Auth0 handle with a short grace window. Okta's default is 30 seconds, adjustable from 0 to 60. Auth0 calls it the "rotation overlap period", and only the immediately previous token may be reused within it. Keep your Web Locks single-flight for browser tabs as well.

**Replacement wording (section 4):**
- **Server rendering.** A request with a valid session cookie is signed in. A request with no session cookie and `evo_uat` at 0 or missing is signed out. A request with an expired or missing session cookie and `evo_uat` > 0 gets a 307 to `{basePath}/handshake?redirect=<relative path>`. The handshake rotates the refresh token, sets new session and uat cookies, and returns a 307 to the redirect. If the refresh fails, it clears the cookies, sets `evo_uat=0` and redirects, so a failure can never loop.
- **Browser refresh.** `POST {basePath}/token` rotates. One refresh at a time across tabs, using the Web Locks API.
- **Rotation and reuse.**
  - Every exchange of a refresh token rotates it; no path issues tokens without rotating.
  - Within `refresh.reuseGraceSeconds` (default 30, maximum 60, 0 turns it off), the immediately previous token may be exchanged again. That issues a sibling token for the same session.
  - When one sibling is used, the others are invalidated.
  - Any other reuse revokes the session: an older token, a token outside the window, or an invalidated sibling.
  - Every reuse and revocation is recorded in `authEvents`.

## 3. Login CSRF

**How Clerk does it.** An OAuth sign-in is an attempt that belongs to the browser's own client (its `__client` cookie), so a callback completes only in the browser that started it.

**Verdict.** Agree. Your fix gives the same binding without a client object.

**Replacement wording (section 5):**
- `start` sets `__Host-evo_oauth`: HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age 600. It holds a random 256-bit nonce, and the state row stores its hash.
- `callback` requires the cookie, compares the hash in constant time, deletes the state row and the cookie, and refuses with one generic error on any mismatch.
- SameSite=Lax is enough, because the callback is a top-level GET navigation from the provider.

## 4. Self-service endpoints

**How Clerk does it.** Per-user actions go through the frontend API, which per the docs covers "listing a user's sessions". Deleting an account and other sensitive actions need **reverification**: recent proof of identity, with a default window of 10 minutes for Clerk's own protected actions.

**Verdict.** Agree, and add reverification for account deletion.

**Replacement wording (add to the section 6 table):**

| Method and path | Does |
|---|---|
| `GET {basePath}/me` | Returns the user, linked accounts and current session (allow-listed fields). |
| `GET {basePath}/sessions` | Lists the user's live sessions. |
| `POST {basePath}/sessions/revoke` | Revokes one of the user's own sessions by id; revoking the current one signs out. |
| `POST {basePath}/account/delete` | Deletes the account. |

- All four need a Bearer access token whose session is live and whose user is not banned. The POSTs also pass the Origin check.
- Account deletion also needs the session's `lastVerifiedAt` to be within `reverification.maxAgeSeconds` (default 600). Otherwise it returns 403 `reverification_required`, the UI sends the user through the provider again, and then it retries.
- The check reads the session row, not a token claim. Clerk's `fva` claim changes every minute, and Convex had to strip it to stop queries re-running.

## 5. Per-IP rate limits behind the proxy

**How Clerk does it.** Clerk does not face this. Its auth server runs on its own subdomain through a CNAME, so it sees the client's address directly.

**Verdict.** Agree. Cut the number of secrets you add, though: derive internal keys from one master secret.

**Replacement wording (section 6):**
- When `proxy.secret` is set, the adapter accepts the client address only from the `X-Evo-Client-IP` header, together with `X-Evo-Proxy-Secret` (constant-time check). It refuses requests that lack the secret.
- Without a proxy secret, it uses the connection address and trusts no forwarded headers.
- Addresses are stored only as an HMAC-SHA256, with IPv6 cut to /64. The HMAC key comes from `EVO_AUTH_SECRET` via HKDF.
- Rate limits also count per session and per provider account where one is known.

The secrets are then: `EVO_AUTH_SECRET` (the master secret, 32+ bytes, from which every internal key is derived), `EVO_AUTH_PROXY_SECRET` (shared with the app's proxy only), the signing keys and each provider's client secret.

## 6. Issuer

**How Clerk does it.** `iss` is "your instance's Frontend API URL", the public URL of the auth server.

**Verdict.** Agree. Our equivalent of that URL is the public auth base URL.

**Replacement wording (section 4):** one required setting, `publicUrl`, holds the absolute URL the browser uses for auth endpoints (origin plus `basePath`, for example `https://app.example.com/auth`). It is used exactly, as:
- the `iss` claim;
- the base of each provider callback (`{publicUrl}/github/callback`);
- the JWKS location (`{publicUrl}/.well-known/jwks.json`);
- the issuer in Convex's `auth.config.ts`.

## 7. Server-render to browser hand-off

**How Clerk does it.** The token the server used comes from the `__session` cookie, and the client SDK starts from that state.

**Verdict.** Agree. With point 1 settled, `getAuth` passes on the access token it already verified from the session cookie, and mints nothing new.

**Replacement wording (section 10):**
- `getAuth(request)` returns `{ state, accessToken?, expiresAt?, user? }`.
- The app passes it to `<AuthProvider initialState>`, so the page hydrates signed in and Convex authenticates at once. If the token expires within 30 seconds, the provider refreshes straight away.
- Signed-in responses carry `Cache-Control: private, no-store` and `Vary: Cookie`.

## 8. RedirectToSignIn

**How Clerk does it.** Clerk checks redirect URLs by **origin**: `allowedRedirectOrigins` (strings or RegExps) defaults to the app's own origin. An unmatched URL is not an error. Clerk uses the fallback (`signInFallbackRedirectUrl`, default `/`) and logs a warning.

**Verdict.** Use Clerk's rule. It's better than an exact-URL list plus sessionStorage. Leave out RegExps; they're easy to get wrong.

**Replacement wording (sections 6 and 10):**
- `redirect` may be a relative path (starting with exactly one `/`, not `//` or `/\`) or an absolute URL whose origin is in `allowedRedirectOrigins`. That list defaults to the origin of `publicUrl` and takes exact origins only.
- Anything else falls back to `afterSignInUrl` (default `/`) and records a warning event.
- The redirect is stored in the state row and never read from the callback's query string.
- `<RedirectToSignIn>` sends the current path and query.

## 9. Convex packaging

**What Convex says.** "All writes for a top-level mutation call, including writes performed by calls into other components' mutations, are committed at the same time." Better Auth's Convex component runs its triggers in the same transaction, and a trigger that throws stops the commit. Convex Auth v2 moved to a component.

One thing is not stated outright in the official docs: that a callback through a function handle shares the caller's transaction.

**Verdict.** Flip the default: **a component is preferred**, with a library as the fallback. Isolated tables suit "any repo": no name clashes, and the app cannot write auth tables directly. That enforces the "all writes through the adapter" rule by construction.

**Replacement wording (section 9):** a spike decides the packaging. Ship a Convex component if all three hold:
- a hook called through a function handle runs in the same transaction and can abort it;
- it installs from a git tag with pnpm's `#<tag>&path:/packages/convex` (pnpm 9 or later);
- the app mounts the auth routes from its own `convex/http.ts` with one call.

If any of them fails, ship a library with prefixed tables. Record the spike result as a decision.

## 10. Tooling

**Verdict.** Confirmed, with these changes:
- **Package names:** `@evo-auth/core`, `@evo-auth/convex`, `@evo-auth/react`. Nothing gets published yet. Check the npm scope is free before the first publish, which is the owner's call.
- **Development dependencies:** keep all of yours (typescript, vitest, convex-test, @edge-runtime/vm, convex, react, react-dom, @types/react, @types/react-dom, jsdom, @playwright/test). Add **oxlint** for lint, including a rule that `core` imports nothing from `convex` or `react`. Add no formatter, testing-library or bundler.
- **Build:** `tsc -b` to ESM, with `exports` maps and types. Each package gets a `prepare` script so git-tag installs build themselves.
- **Fake GitHub:** write it with `node:http`, with no dependency.
- **Example app only:** TanStack Start, TanStack Router, Vite and the React plugin Vite needs.
- **Versions:** check them at install. Playwright's browser download is approved.

## 11. Not shaped around Evo_Bench or this PC

**Agree with all five candidates.** Clerk's own configuration surface supports them:
- a public identifier and a secret key in env;
- `signInUrl`, `signInFallbackRedirectUrl`, `afterSignOutUrl` and `allowedRedirectOrigins` on the provider;
- `appearance` and `localization` for the look and the text;
- session and token lifetimes, clock skew, enabled providers and restrictions in settings.

**Keep from Clerk:** public and secret settings kept apart; the redirect and after-sign-out URLs; allowed redirect origins; appearance through CSS variables and class-name slots; overridable UI strings; lifetimes and clock skew; providers on or off; user bans; typed public and private metadata (TypeScript generics).

**Replacement wording (new section 3a, "Configuration and portability"):**
- **One config object.** `createAuth(config)` takes one object with safe defaults for every name, path, lifetime, limit, provider and cookie attribute. A hand-written validator (no dependency) checks it at start-up and gives exact errors. Secrets never go in the object; they come from env through `fromEnv()` with documented `EVO_AUTH_*` names. Generate the reference docs from the config definition so they can't drift.
- **One Fetch handler.** Core exposes `handler(request: Request): Promise<Response>`. Every framework mounts it with one call: Convex HTTP actions, TanStack Start, Next, Hono, Bun, Deno, and Node via a small adapter. Storage sits behind an adapter interface. Phase 1 ships the Convex adapter plus an in-memory adapter for tests.
- **Providers.** A provider interface with GitHub as the first implementation; the core assumes no particular provider.
- **CLI `evo-auth`:**
  - `init` writes a config skeleton and `.env.example`;
  - `keys generate|rotate` manages signing keys;
  - `check` validates config and env, reports what is missing or weak without printing any secret value, and prints the exact callback URL to register with each provider.
- **Neutral core.** Core imports nothing from Convex, React or any framework, and a lint rule enforces it. Core's tests run on the in-memory adapter.
- **Public-project basics:** README with a quick start an agent can follow alone, LICENSE (MIT), an SPDX header in every source file, SECURITY.md (private reporting through GitHub security advisories), a short `docs/security-model.md`, CHANGELOG (Keep a Changelog), semantic versioning from 0.1.0, and CONTRIBUTING.
- **Distribution.** The packages are publish-ready from day one (`exports`, `files`, built `dist`). Moving from a git tag to npm changes only how they are installed.

**Remove from the spec:**
- Section 14's references to `D:\Projects\Evo_Bench`, the owner's development method and Claude-only agents. Those are working rules for the EVO_AUTH repository's own `AGENTS.md`, not product requirements.
- "the owner's projects" and "what Evo_Bench needs". Phase 1 becomes "GitHub sign-in on Convex and any Fetch-based framework". The TanStack Start and Convex app stays as the main example.

**Add to acceptance:** core's full test suite passes on the in-memory adapter with no Convex import, and `evo-auth check` on a fresh clone reports every missing setting by name.

**Leave out of phase 1:** a dashboard; Clerk-style development and production instance keys (one env set per deployment is enough); JWT templates; satellite and multi-domain setups; organisations; webhooks (phase 2, with the standalone server); language packs (English only, overridable); RegExp redirect origins; impersonation; MFA and passkeys; the generic OAuth/OIDC provider (phase 2).

## Sources (checked 2026-11-11)

- Clerk architecture, cookies and handshake: https://clerk.com/docs/how-clerk-works/overview and https://clerk.com/docs/guides/development/sdk-development/terminology
- Clerk `iss` claim: https://clerk.com/docs/guides/sessions/session-tokens
- Clerk `allowedRedirectOrigins` and fallback: https://clerk.com/docs/react/reference/components/clerk-provider; default list traced in https://github.com/jballo/camino/issues/87
- Clerk reverification: https://clerk.com/docs/guides/secure/reverification
- Okta grace period: https://developer.okta.com/docs/guides/refresh-tokens/main/
- Auth0 rotation overlap: https://auth0.com/docs/secure/tokens/refresh-tokens/configure-refresh-token-rotation
- Convex components and transactions: https://docs.convex.dev/components/using; Better Auth triggers: https://labs.convex.dev/better-auth/features/triggers
- pnpm git subdirectory installs: https://pnpm.io/package-sources and https://github.com/orgs/pnpm/discussions/8194
