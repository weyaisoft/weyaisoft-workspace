<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH: build spec

For the agent building the `EVO_AUTH` repository. Written by the Evo_Bench lead on 2026-11-11 from Clerk's own docs (sources at the end). Read all of it before planning.

**Revision note, 2026-11-11.** The spec's author answered eleven review points in `evo-auth-spec-review-1.md` seven more, after two spikes, in `evo-auth-spec-review-2.md`, seven more, after a security review, in `evo-auth-spec-review-3.md`, the points from a second security check in `evo-auth-spec-review-4.md`, the points from its recheck in `evo-auth-spec-review-5.md`, a change to the refresh token format in `evo-auth-spec-review-6.md`, the rulings on its independent check in `evo-auth-spec-review-7.md`, and the rulings from the last security look in `evo-auth-spec-review-8.md`, all next to this file. Where they differ from this spec, the review files win, and a later review wins over an earlier one.

## 1. What this is

EVO_AUTH is a free, self-hosted, lightweight sign-in system that any of the owner's projects can drop in. It does the useful part of what Clerk does: sign-in, sessions, a user record, prebuilt React components and backend verification. There is no vendor account, no per-user pricing and no marketing email.

**The owner's goals, in priority order**
1. No third-party sign-ups. The only outside account is the identity provider the end user picks (GitHub first).
2. Few dependencies. Core has zero runtime dependencies (WebCrypto and `fetch` only). React and Convex are peer dependencies of their own packages. Ask the owner before adding any dependency.
3. Reusable across projects. Evo_Bench (Convex and TanStack Start) is the first user.
4. Secure by default. This is security code and gets the strictest treatment.

**This is a rebuild of Clerk's behaviour, not a copy of Clerk.** Clerk's server is closed source; only its client SDKs are public (MIT, `github.com/clerk/javascript`). Do not use Clerk's name, branding or UI look. If you adapt any SDK code, keep the MIT notice. Prefer writing our own.

## 2. How Clerk works (the model we copy)

From `clerk.com/docs/how-clerk-works/overview`:
- **Hybrid sessions.** Sign-in creates a session row on the server (stateful) plus two credentials. One is a long-lived client token in an HttpOnly, SameSite=Lax `__client` cookie on the auth domain. The other is a short-lived session JWT in a `__session` cookie on the app domain. "The expiration of the session token is decoupled from the session lifetime."
- **Short tokens, fast revocation.** The session JWT lives **60 seconds**. The SDK refreshes it on a **50-second** interval. A revoked session stops getting new tokens, so access ends within a minute.
- **Networkless verification.** Backends verify the JWT signature locally with the public key; there is no call per request.
- **Handshake for server rendering.** When a server-rendered request arrives with an expired token, Clerk redirects to its auth domain, which reads `__client` and issues a new token.
- **Same-site in production.** The auth server sits on a subdomain via CNAME (`clerk.example.com`), so its cookie is first-party.
- **Token claims** (v2): `azp, exp, fva, iat, iss, jti, nbf, sid, sub, v`, plus `pla, fea, sts` and an `o` organisation object (`id, slg, rol, per`). Keep custom claims under **1.2 KB**; browsers cap cookies at **4 KB**.
- **Webhooks** go through Svix for syncing users into the app database: at-least-once delivery, no ordering, deduplicate by `svix-id`. EVO_AUTH's embedded mode writes users straight into the app's own database, so it needs no webhooks.
- **Convex integration:** `auth.config.ts` names the issuer domain and `applicationID: "convex"`. The client uses `ConvexProviderWithClerk`, and functions read `ctx.auth.getUserIdentity()`. Convex leaves out `fva` so that a token refresh does not re-run queries.

**What Clerk sells that we skip** (from `clerk.com/pricing`): SMS codes, SAML/OIDC enterprise SSO, SCIM directory sync, Web3 wallets, billing, bot "Protect" checks, the hosted dashboard, satellite domains and impersonation. None is built in v1. Each is a new decision for the owner.

## 3. Shape

A portable core with adapters. There is one code path for the protocol and crypto, and storage and HTTP are plugged in.

```
packages/
  core/      protocol, tokens, crypto, flows, storage interface (zero runtime deps)
  convex/    Convex adapter: tables, HTTP actions, auth.config helper, rate limits
  react/     provider, hooks, components; Convex bridge; SSR helpers
  server/    (phase 2) standalone Node server with SQLite, for non-Convex projects
examples/
  tanstack-convex/   the acceptance app (mirrors Evo_Bench)
```

- Language: TypeScript, strict. Package manager: pnpm workspace.
- Distribution: not published to npm in v1, since publishing is the owner's call. Projects consume it as a pnpm git dependency pinned to a tag.
- Licence: MIT (the owner's projects lean open source).

## 4. Session model

| Credential | Form | Where | Lifetime |
|---|---|---|---|
| Session | Row: id, userId, createdAt, lastActiveAt, expiresAt, revokedAt, userAgent | App database | 30 days absolute (configurable) |
| Refresh token | 256-bit random, stored as SHA-256 hash, rotates on every use | Cookie `evo_refresh`: HttpOnly, Secure, SameSite=Lax, Path=/auth, first-party | Same as the session |
| Access token | ES256 JWT | Memory in the browser; `Authorization: Bearer` to backends | 5 minutes (configurable 1–15) |

- **Rotation and reuse detection.** Each refresh issues a new refresh token and marks the old one used. If a used token is presented again, revoke the whole session; it was stolen.
- **First-party cookie, always.** The refresh cookie must be first-party to the app. Either the auth endpoints share the app's site, or the app's server proxies `/auth/*` to them. Never store refresh tokens in `localStorage`. This replaces Clerk's CNAME and dev-browser workarounds.
- **Server rendering needs no redirect handshake.** Because the cookie is first-party, the app server can call refresh internally when a request has a refresh cookie but no valid access token.
- **Access token claims:** `iss` (the deployment URL), `aud` (app id, always checked), `sub` (our user id), `sid`, `iat`, `nbf`, `exp`, `jti`, `v: 1`, plus `name` and `picture` for display. Keep claims stable between refreshes so Convex queries do not re-run. Add nothing that changes per refresh other than the time claims and `jti`.
- **Signing keys:** ES256. The private key lives in an environment variable, never in the database, code or logs. Each key has a `kid`. Publish JWKS at `/.well-known/jwks.json`, keeping a retired key there until every token it signed has expired. Rotation is a documented command.

## 5. Sign-in providers

**Phase 1: GitHub OAuth only.**
- Authorization code flow with `state` and PKCE `S256`. GitHub has supported PKCE for OAuth apps since 2025-07-14, and the token exchange still needs `client_secret`.
- `state` and `code_verifier` live in a short-lived row (10 minutes, single use, hashed state).
- On callback, read the GitHub numeric id, login, name and avatar URL. Upsert `accounts` by `(provider, providerUserId)`. Never match accounts by email. Email-based auto-linking lets someone take over an account through an unverified address.
- Do not request email scope in v1. Comments need no email.

**Phase 2 candidates (owner decides):** Google OAuth, passkeys (WebAuthn), email one-time codes. Email needs a mail sender, which is a new account and so the owner's call.

## 6. Endpoints (auth HTTP surface)

| Method and path | Does |
|---|---|
| `GET /auth/:provider/start?redirect=` | Creates state and PKCE, then redirects to the provider. `redirect` must match the allowlist. |
| `GET /auth/:provider/callback` | Checks state, exchanges the code, upserts user and account, creates the session, sets `evo_refresh`, then redirects. |
| `POST /auth/token` | Rotates the refresh cookie and returns `{ accessToken, expiresAt }`. |
| `POST /auth/signout` | Revokes the session and clears the cookie. |
| `GET /auth/session` | Returns the current user and session summary (allow-listed fields only). |
| `GET /.well-known/jwks.json` | Public keys. |

- POST endpoints check `Origin` against the allowlist (CSRF), on top of SameSite=Lax.
- Every error is one generic refusal with a reason code. Nothing echoes input, and nothing leaks whether a user exists.
- Rate-limit `start`, `callback` and `token` per IP hash and per session. Use a fixed-window counter in storage; no library.

## 7. Data model (storage interface; Convex tables in the adapter)

- `users`: id, displayName, avatarUrl, createdAt, updatedAt, bannedAt?, deletedAt?, publicMetadata (readable by the client), privateMetadata (server only).
- `accounts`: userId, provider, providerUserId (unique with provider), login, linkedAt.
- `sessions`: as in section 4.
- `refreshTokens`: sessionId, tokenHash (unique), usedAt?, expiresAt.
- `oauthStates`: stateHash (unique), provider, codeVerifier, redirect, expiresAt.
- `rateLimits`: key, windowStart, count.
- `authEvents`: type (sign_in, sign_out, refresh_reuse, ban, delete…), userId?, sessionId?, at. Never stores tokens, secrets or raw IPs.

Indexes are named `by_<fields>`. All writes go through the adapter's functions, and the app never writes these tables directly.

## 8. Backend API (server only)

- `verifyAccessToken(token)`: local verification (signature, `iss`, `aud`, `exp`, `nbf`, and `kid` lookup) that returns claims or a typed failure.
- `getUser`, `listUsers` (paged), `banUser`/`unbanUser` (ban revokes all sessions), `revokeSession`, `revokeAllSessions`, `deleteUser` (hard delete of accounts and sessions, user row anonymised; for GDPR), `setPublicMetadata`, `setPrivateMetadata`.
- In-process hooks: `onUserCreated`, `onUserUpdated`, `onUserDeleted`, `onSignIn`. In Convex these run in the same transaction, so the app keeps its own user data in step without webhooks.
- No dashboard in v1. Admin actions are functions the app exposes as it sees fit, plus a small CLI for key rotation and banning.

## 9. Convex adapter

- `auth.config.ts` helper returning a `customJwt` provider: `issuer`, `applicationID` (checked against `aud`), `algorithm: "ES256"`, and `jwks` as a **data URI** built from the public keys in env. The data URI is documented by Convex (`docs.convex.dev/auth/advanced/custom-jwt`) and avoids the deployment fetching itself.
- HTTP actions mount the section 6 endpoints in `convex/http.ts` with one call.
- `ctx.auth.getUserIdentity()` gives `subject` = our user id, plus `name` and `pictureUrl` from the standard claims. Check the exact field mapping against Convex's `UserIdentity` type.
- Test with `convex-test` and Vitest.

## 10. React package

- `<AuthProvider>` holds the access token in memory and refreshes it before expiry. One refresh can be in flight at a time, shared across tabs with `BroadcastChannel`.
- Hooks: `useAuth()` → `{ isLoaded, isSignedIn, userId, sessionId, getToken() }`; `useUser()` → `{ isLoaded, user }`; `useSessions()`.
- Components:
  - **Control:** `<SignedIn>`, `<SignedOut>`, `<AuthLoading>`, `<RedirectToSignIn>`.
  - **Unstyled:** `<SignInButton provider="github">`, `<SignOutButton>`.
  - **Styled:** `<SignIn>` (a card listing configured providers), `<UserButton>` (avatar menu: profile, sign out), `<UserProfile>` (linked accounts, active sessions with revoke, delete account).
- Styling: CSS variables for every colour, radius and font, and no hard-coded colours. Components are small, keyboard accessible, meet WCAG 2.2 AA contrast with default tokens, and work at phone width.
- Convex bridge: `ConvexProviderWithEvoAuth`, built on Convex's `ConvexProviderWithAuth` with `{ isLoading, isAuthenticated, fetchAccessToken }`.
- SSR helper (TanStack Start first): `getAuth(request)` verifies the access token or refreshes internally from the cookie, and returns the same shape as `useAuth()`.

## 11. Security requirements (all mandatory)

- Tokens: 256-bit random from `crypto.getRandomValues`, stored only as SHA-256 hashes, compared in constant time.
- PKCE S256 and single-use state on every OAuth flow. Exact-match redirect allowlist, so there are no open redirects.
- Cookies: HttpOnly, Secure, SameSite=Lax, first-party, narrow `Path`.
- Secrets (client secret, private keys) only in environment variables. Never logged, returned or stored in tables. Logs name events, never tokens or arguments.
- Refresh reuse revokes the session. A ban revokes all sessions. Revocation takes effect within one access-token lifetime.
- Unknown or malformed input gets one generic refusal. Do not guess.
- No inline scripts in components, so they work under a strict CSP.

## 12. Tests and acceptance

Unit and integration tests (Vitest, convex-test) must cover:
- A state mismatch, a reused state, an expired state, a missing or wrong PKCE verifier.
- Access tokens that are expired, not yet valid, from the wrong `aud` or `iss`, of unknown `kid`, or with a tampered signature.
- Refresh rotation; reuse of a rotated token revokes the session; refresh after sign-out fails.
- A banned user can neither sign in nor refresh.
- Key rotation: old tokens still verify until expiry, and new tokens use the new key.
- Rate limits trip and reset.
- Redirect allowlist rejects anything off-list.
- `deleteUser` leaves no account or session rows.

Use a fake GitHub (a local test double of the authorize and token endpoints). No live GitHub calls in tests.

Acceptance (phase 1 is done when all of these pass on `examples/tanstack-convex`):
1. Sign in with GitHub, see the avatar in `<UserButton>`, and a Convex mutation reads the identity.
2. Reload the page: a server-rendered page shows the signed-in state with no flash and no redirect.
3. Leave it running past several access-token lifetimes: requests keep working, and refresh happens in the background.
4. Sign out in one tab: the other tab is signed out within one token lifetime.
5. Revoke a session from `<UserProfile>` in another browser: that browser loses access within one token lifetime.
6. `pnpm why` shows no runtime dependency in `core` and only peer dependencies in `react` and `convex`.

## 13. Phases

1. **Phase 1 (what Evo_Bench needs):** core, Convex adapter, React package, GitHub provider, the example app, and sections 11 and 12 passing.
2. **Phase 2 (any project):** the standalone `server` package (Node HTTP and SQLite, same core). It adds signed webhooks for apps whose database is elsewhere: HMAC-SHA256, id and timestamp headers, at-least-once delivery, dedupe by id. More providers come only as the owner picks them.
3. **Phase 3 (if a project needs it):** organisations, roles and permissions in an `o` claim like Clerk's, and invitations.

## 14. Working rules for the build

- Planning before code: write the repo's PRD and architecture from this spec, and read back your interpretation to the owner before building.
- Use the same development method as Evo_Bench (`D:\Projects\Evo_Bench\AGENTS.md`, "Development method"): one branch per change, affected tests once on the finished commit, one review stage, local merge, and no paid CI. Security code gets up to 5 review rounds.
- Agents are Claude only: Opus 5.5 high for auth logic and review, Sonnet 5.5 medium–high for well-specified work, Haiku 5.5 medium–high for mechanical work.
- The edge-case rule applies, but security findings are never dismissed as edge cases.

## Sources (checked 2026-11-11)

- Clerk architecture: https://clerk.com/docs/how-clerk-works/overview
- Clerk session token claims: https://clerk.com/docs/guides/sessions/session-tokens
- Clerk components: https://clerk.com/docs/react/reference/components/overview.md
- Clerk webhooks: https://clerk.com/docs/guides/development/webhooks/overview
- Clerk features and plans: https://clerk.com/pricing
- Clerk SDK licence: https://github.com/clerk/javascript (MIT)
- Convex with Clerk: https://docs.convex.dev/auth/clerk
- Convex custom JWT: https://docs.convex.dev/auth/advanced/custom-jwt
- GitHub PKCE: https://github.blog/changelog/2025-07-14-pkce-support-for-oauth-and-github-app-authentication/
- Prior art, for reference only: Better Auth (MIT library) and Stack Auth (open-source platform) are the usual self-hosted Clerk alternatives (https://alexcloudstar.com/blog/better-auth-vs-clerk-vs-supabase-auth-2026/, https://solodevstack.com/blog/stackauth-vs-clerk-solo-developers).
