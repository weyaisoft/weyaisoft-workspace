# Evo Auth: the checklist, from the repository

Read on 14 November 2026, on the local branch `main` (last commit `762e099`, working tree clean at the start). Repository read only: no tests run, no servers started, no web search, no `.env` file opened.

**What it is.** A self-hosted sign-in system for web apps: sign-in with GitHub, Google or any OpenID Connect / OAuth 2 service, sessions in three first-party cookies, short-lived signed tokens, React components, an admin page, organisations, passkeys. Four packages: `@evo-auth/core` (no runtime dependency, plus the `evo-auth` command), `@evo-auth/convex` (a Convex component), `@evo-auth/react`, `@evo-auth/server` (Node and SQLite). MIT licence. Nothing is published to npm; releases are tarballs (README.md, DEC-0007). It is not sold and has no hosted service (DEC-0012: "No hosted service, customer dashboard, billing or company single sign-on is built").

**How "yes" was decided.** A row is yes only when source code for it exists under `packages/`, its record item in `PRD/implementation.json` has status `implemented`, and a guide describes it. All 253 items in `implementation.json` are `implemented` except three that are not code: IMP-0001 and TST-0001 (the planning method) and TST-0143 (the owner's check that GitHub asks which account; `accepted`, not yet marked done). `PRD/prd.json` holds 157 requirements, all `accepted`. I did not run anything, so "yes" rests on the record status, the source and test files being present, and the guides.

## The table

Answers: yes, no, partial, not verified. Evidence is a repository path or an item id. REQ ids are in `PRD/prd.json` (all `accepted`), ARC ids in `PRD/architecture.json`, IMP and TST ids in `PRD/implementation.json` (all `implemented` unless stated).

### Sign-in methods

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| email and password | no | No passwords anywhere. Out of the standalone server's scope on purpose. | `docs/server.md` section 1 ("does not have … email codes, passwords, MFA"); `.design/evo-auth-spec-review-13.md` section 14 |
| magic link | no | None built, none planned. Email sending needs a mail account, which is the owner's call and was not asked for. | `DEC-0012` consequences; `PRD/prd.json` REQ-0038 |
| email one-time code | no | Not built. REQ-0038 says email codes are added only if the owner picks them. (The hub's "one-time code" is the OAuth authorisation code, not a user-facing code.) | `PRD/prd.json` REQ-0038 |
| SMS one-time code | no | Left out of v1. | `PRD/prd.json` REQ-0040 |
| passkeys (WebAuthn) | partial | Built: sign in with only a passkey, add/rename/remove, 20 per user, off by default (`passkeys.enabled`). Not built: a passkey cannot create an account (it is added by a signed-in user after a provider sign-in), no autofill in the sign-in field, no attestation. Owner ran it with Windows Hello (TST-0136). | `docs/passkeys.md`; `packages/core/src/passkeys/`; REQ-0128 to REQ-0136; IMP-0085 to IMP-0087; TST-0124 to TST-0128, TST-0136 |
| social sign-in (count and ten most prominent) | partial | **2 built-in presets**: `github()` and `google()`. Of the ten most prominent, only those two exist as presets; the other eight have no preset. `evoHub()` is a preset for Evo Auth's own shared sign-in server, not a social service. Any other service goes through `oauth2()` or `oidc()` (next two rows). | `packages/core/src/providers/github.ts`, `google.ts`, `oidc.ts`; `docs/providers.md`; REQ-0013, REQ-0127; IMP-0011, IMP-0082 |
| any OpenID Connect provider by configuration | partial | `oidc()` takes an issuer, authorize, token and JWKS address and checks the id_token (RS256 or ES256, signature, issuer, audience, times, nonce). Limits: all addresses are written out, nothing is discovered at run time (`evo-auth check` only compares them with the discovery document); the client authenticates by `client_secret_basic` only; no `private_key_jwt`. Tested against a fake OIDC provider; `google()` runs on it and the owner checked a real Google sign-in (TST-0135). | `docs/providers.md` "oidc()"; `packages/core/src/providers/oidc.ts`, `id-token.ts`; REQ-0092, REQ-0093; IMP-0059; TST-0083, TST-0135 |
| any OAuth 2 provider by configuration | partial | `oauth2()` takes three endpoints and a claim map. Needs PKCE, a JSON token answer with `token_type` bearer, and a user-info endpoint. Client authentication is Basic or in the body. Sends no re-login prompt (plain OAuth 2 has none). | `docs/providers.md` "oauth2()"; `packages/core/src/providers/oauth2.ts`; REQ-0092; IMP-0058; TST-0082 |
| SAML single sign-on | no | Excluded on purpose. | `PRD/prd.json` REQ-0040; `.design/evo-auth-spec-review-11.md` section C; review 14 section 4 "Stays out" |
| username sign-in | no | A login is a display handle copied from the provider; nothing signs in by it. | `docs/providers.md` ("login … never used to find or link a user"); no source for it |
| anonymous or guest users | no | Not found in code, docs or records. | searched `packages/*/src`, `docs/`, `PRD/*.json` |
| Web3 wallet sign-in | no | Left out of v1. | `PRD/prd.json` REQ-0040 |

### Second factor

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| authenticator app codes (TOTP) | no | MFA stays out. | `PRD/prd.json` REQ-0070 ("MFA stays out"); no `totp` in any source or doc |
| SMS codes | no | Left out of v1. | `PRD/prd.json` REQ-0040 |
| backup codes | no | Not found. | no source or doc |
| passkey or security key as second factor | no | A passkey is either the only thing used to sign in, or a confirmation before a sensitive action. It is never an extra step on top of a provider sign-in. | `docs/passkeys.md`; `.design/evo-auth-spec-review-14.md` section 3 |
| step-up or re-verification before sensitive actions | partial | Built in for Evo Auth's own actions: deleting the account, connecting or disconnecting an account, adding or removing a passkey, an admin's ban/unban/delete, deleting an organisation. Fresh within `reverification.maxAgeSeconds` (default 600). Done by a round trip to the provider or by a passkey. How strong it is depends on the provider: `oidc()` sends `prompt=login` and `max_age=0`; `github()` and `google()` only show the account chooser; `oauth2()` sends nothing. I found no documented way for an app to require it for the app's own actions (not exported by `packages/core/src/index.ts` or `packages/react/src/index.ts`). | `docs/security-model.md` "The twelve limits" point 2; `docs/react.md`; REQ-0065, REQ-0097, REQ-0130; IMP-0036; TST-0045, TST-0084 |

### Account management

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| email verification | no | No verification flow. The provider's `email_verified` flag is stored and shown, and nothing reads it for a decision. | `docs/providers.md` ("Email is display data only"); REQ-0095; TST-0086 |
| password reset | no | No passwords. | see email and password |
| breached-password check | no | No passwords. | see email and password |
| linking several sign-in methods to one account | yes | Explicit only, from a signed-in session after a recent confirmation: Connect/Disconnect in `UserProfile`, one account per provider, passkeys count as ways in. Never by email, on purpose. The last way in cannot be removed. | `docs/providers.md` "Linking a second provider"; `docs/security-model.md` "Linking accounts"; REQ-0096; IMP-0063; TST-0093 |
| user profile screens | yes | `UserProfile` (id, linked accounts, passkeys, sessions, sign out everywhere, delete) and `UserButton`. | `docs/react.md` "Styled components"; `packages/react/src/components/userProfile.tsx`; IMP-0019, IMP-0064 |
| self-service account deletion | yes | `POST {basePath}/account/delete` after a recent confirmation; access ends at once, rows removed in batches. | `docs/configuration.md` route table; REQ-0023, REQ-0065; IMP-0037; TST-0045 |
| several email addresses per user | no | One email is stored per linked provider account, for display only. The user's email is the first linked account's. No add, remove or verify of addresses. | `docs/server-api.md` ("`email` is the email of the user's primary account"); REQ-0095 |

### Sessions

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| list and revoke devices or sessions | yes | `useSessions()`, `UserProfile`, `GET /sessions`, `POST /sessions/revoke`, `revoke-all`. Shows creation, expiry and user-agent text only (no address or location). An admin can revoke too. | `docs/react.md`; `docs/configuration.md`; REQ-0044; IMP-0015, IMP-0054; TST-0026, TST-0078 |
| configurable session lifetime | yes | `session.lifetimeSeconds` 1 hour to 400 days (default 30 days); `accessToken.lifetimeSeconds` 1 to 15 minutes (default 5). No inactivity timeout found. | `docs/reference/configuration.md` |
| several signed-in accounts at once | no | One session per browser: a new sign-in in the same browser replaces the session (revocation reason `replaced`). One `uat` cookie names one session. | `PRD/prd.json` REQ-0007, REQ-0021, REQ-0042 |
| custom claims or token templates | no | Token claims are fixed: `iss aud sub sid iat nbf exp jti v name picture`, plus `o` with organisations. JWT templates left out. Public metadata exists but is returned by `GET /me`, not put in the token. | `packages/core/src/tokens/claims.ts`; REQ-0070; `docs/server-api.md` "Metadata" |
| impersonation of a user by an admin | no | Excluded on purpose. | REQ-0040; `.design/evo-auth-spec-review-11.md` section C |

### Organisations and business customers

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| organisations or tenants | yes | Off unless `organizations.enabled`. Create, update, delete, leave, switch the active organisation (the `o` claim). Organisations belong to each app, not the hub. | `docs/organizations.md`; `docs/server-api.md`; REQ-0137 to REQ-0155; IMP-0088 to IMP-0092; TST-0129 to TST-0134, TST-0137 |
| built-in roles | yes | Defaults `admin` and `member`, five system permissions (`org:profile:manage`, `org:profile:delete`, `org:memberships:read`, `org:memberships:manage`, `org:invitations:manage`). At least one manager always remains. | `docs/reference/configuration.md` `organizations.roles`; REQ-0139, REQ-0140 |
| custom roles and permissions | partial | Roles and `feature:action` permissions are defined in the config, so a change needs a deploy. No runtime or database editing, not per organisation, no screen to make roles. | `docs/reference/configuration.md`; `.design/evo-auth-spec-review-14.md` section 4 "Stays out" ("per-organisation custom roles") |
| invitations | yes | Single-use link, 7 days default (30 maximum), checked against its creator at preview and accept, never tied to an email. The library sends no email: an app sends the link through the `onInvitationCreated` hook. | `docs/security-model.md` "Organisations"; `docs/server-api.md` "Invitations"; REQ-0143; IMP-0090, IMP-0096; TST-0131, TST-0144 |
| verified domains and automatic joining | no | Excluded on purpose (the email rule forbids joining by email domain). | `.design/evo-auth-spec-review-14.md` section 4 "Stays out" |
| per-organisation single sign-on | no | Excluded (SAML and enterprise SSO). | same; REQ-0040 |
| SCIM or directory sync | no | Left out of v1. | REQ-0040 |
| a self-service admin portal for the customer's IT staff | no | Not found. The admin page is for the app owner's listed admins. | `docs/configuration.md` "Admins" |
| audit logs | partial | Auth events are stored (sign-in, sign-out, refresh reuse, revocation, ban, delete, link/unlink, passkey and organisation events) with `actorUserId` for admin actions, kept 90 days by default (1 to 400). Readable on the admin page and `GET {basePath}/admin/events`, app-wide. No export, no streaming, no per-organisation view found. | REQ-0021, REQ-0101; `docs/server-api.md` "The admin routes"; IMP-0033, IMP-0061; TST-0015 |

### Developer experience

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| ready-made interface components | yes | `SignIn`, `UserButton`, `UserProfile`, `AdminPanel`, `OrganizationSwitcher`, `CreateOrganization`, `OrganizationProfile`, `AcceptInvitation`, `Protect`, gates and buttons. React 19 only. | `packages/react/src/index.ts`; `docs/react.md`; REQ-0028 |
| hosted sign-in pages | partial | The shared sign-in server (hub) serves a sign-in chooser page for the owner's own Evo Auth apps. No hosted pages or account portal for outside customers. | `docs/hub.md` "The hub's sign-in page"; `packages/core/src/hub/page.ts`; REQ-0113; IMP-0070; TST-0103 |
| theming | yes | CSS variables (colour, radius, spacing, type, motion), named class-name slots, light and dark. | `docs/react.md` "Look"; REQ-0067; `packages/react/src/appearance/index.ts` |
| translations | partial | Every string can be overridden by key; the only shipped language is English. | `docs/react.md` "Strings"; `packages/react/src/localization/index.ts`; REQ-0070 ("language packs (English only, overridable)") |
| framework SDKs | partial | Next.js: no. React: yes (`@evo-auth/react`, React ^19). Remix or React Router: no. TanStack Start: yes (guide, proxy, `getAuth`, working example). Vue or Nuxt: no. Svelte: no. Astro: no. Expo or React Native: no. Native iOS: no. Native Android: no. Flutter: no. The core handler is a plain Fetch handler with documented mounts for Hono, Bun, Deno and Node, but that is not a framework SDK. | `docs/tanstack-start.md`; `docs/handler-mounts.md`; `packages/react/package.json`; searched `packages docs examples README.md` for next, remix, vue, nuxt, svelte, astro, expo, flutter: no integration |
| backend SDKs | partial | TypeScript and JavaScript only: token verification, `createAuthApi`, handler. No other language. Tokens are ES256 JWTs with a JWKS at `{publicUrl}/.well-known/jwks.json`, but there is no guide for verifying them outside JavaScript (not found). | `packages/core/src/index.ts`; `docs/server-api.md`; REQ-0012 |
| database or backend integrations | partial | Convex (a component), SQLite (`@evo-auth/server`), an in-memory adapter for tests, and a documented storage interface with a contract suite for your own adapter. Supabase, Firebase, Postgres: none. | `packages/convex/`; `packages/server/src/storage/`; `packages/core/src/testing/`; `docs/handler-mounts.md` "Storage"; REQ-0026, REQ-0058, REQ-0115; IMP-0016, IMP-0073; TST-0039, TST-0110 |
| webhooks | partial | Only in `@evo-auth/server`: signed (HMAC-SHA256, Standard Webhooks format), retries for 72 hours, secret rotation, `verifyWebhook` in core. Events: `user.created/updated/deleted` and six organisation events (opt-in per endpoint). No session or sign-in events. On Convex there are in-process hooks instead (`onUserCreated`, `onUserUpdated`, `onUserDeleted`, `onSignIn`, `onInvitationCreated`). | `docs/server.md` section 6; `packages/server/src/webhooks/`; `packages/core/src/webhooks/index.ts`; REQ-0118, REQ-0150; IMP-0077, IMP-0091; TST-0115, TST-0116, TST-0132 |
| a management API | partial | In-process server API (`createAuthApi`: users, ban, sessions, metadata, organisations, invitations). Over HTTP only nine admin routes (ten with passkeys) for users listed in `admins.userIds`, with that user's own Bearer token. No API-key-authenticated REST API for outside services. | `docs/server-api.md`; REQ-0022, REQ-0099; IMP-0014, IMP-0061; TST-0016, TST-0087 |
| a command-line tool | yes | `evo-auth` (`init`, `keys generate/rotate/activate`, `check`) and `evo-auth-server` (`start`, `migrate`, `backup`, `check`, `users ban/unban/delete`, `webhooks failed/redeliver`). | `docs/command-line.md`; `packages/core/src/cli/`; `packages/server/src/cli/`; REQ-0060, REQ-0121; IMP-0017, IMP-0042, IMP-0078; TST-0033, TST-0052, TST-0118 |
| user import and migration from other services | no | No import command. Existing users move over by signing in the old way and connecting the new provider account. | `docs/hub.md` "Moving existing users over"; `docs/providers.md`; no import command in `packages/*/src/cli/` |
| test or development mode | partial | `cookies.devMode` (http on localhost); `@evo-auth/core/testing` exports an in-memory adapter, the storage contract suite and `githubForTesting`; `evo-auth init`. No separate development instance. The fake OIDC provider is test code, not exported. | `packages/core/src/testing/index.ts`; `docs/reference/configuration.md` `cookies.devMode`; REQ-0035; IMP-0022 |

### Machine and API access

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| API keys for end users | no | Not found. | searched source, docs, records |
| machine-to-machine tokens | no | Not found. | searched source, docs, records |
| acting as an OpenID Connect or OAuth provider for other apps | partial | Hub mode: an Evo Auth deployment is a small OpenID Connect provider (authorize, token, discovery, JWKS). Only apps listed in `hub.allowedClients` can use it, as public clients with PKCE S256, getting an id_token. No user-info endpoint, no refresh token, no access token that opens anything, ES256 only, nonce required. Run against the OpenID Foundation's `oidcc-test-plan` in a VM (TST-0154); the docs list each departure and say it is not certified. | `docs/hub.md`; `docs/security-model.md` "The shared sign-in server"; REQ-0105 to REQ-0114; IMP-0066 to IMP-0070, IMP-0099; TST-0098 to TST-0107, TST-0150 to TST-0154 |
| support for AI agents or MCP servers signing in | no | Not found. | searched source, docs, records for `mcp`, `agent`: no |

### Protection and compliance

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| bot protection or CAPTCHA | no | Left out of v1. | REQ-0040 |
| rate limiting | yes | Fixed-window buckets, all configurable: refused callbacks per address, sign-ins per provider account, refreshes per session, self-service per session, admin reads and writes, hub authorize and token refusals, passkey sign-in per address, organisation creation per user. Per-address limits depend on the client address being set up correctly. | `docs/reference/configuration.md` `rateLimits.*`; `packages/core/src/ratelimit/index.ts`; REQ-0019, REQ-0045; IMP-0012; TST-0007 |
| lockout after failed attempts | no | No passwords to fail. Only the rate-limit buckets above. | see email and password |
| suspicious-device or location checks | no | Not found. The only clone check is refusing a passkey whose counter goes backwards. Sessions record user-agent text only. | `docs/security-model.md` "Passkeys" ("The counter rule") |
| SOC 2 | no | Nothing in the repository claims it. | searched `docs/`, `README.md`, `PRD/*.json` for SOC 2, ISO 27001 and HIPAA: no hit |
| ISO 27001 | no | Same. | same |
| HIPAA | no | Same. | same |
| GDPR tooling and data residency choices | partial | Self-hosted, so the operator chooses where the data lives (Convex deployment, or one SQLite file with backup and restore). Deleting a user removes their rows (self-service, admin, server API). No data export or consent tooling found; audit-event retention is configurable. An early brainstorm note mentions anonymising the user row on delete "for GDPR" (`PRD/brainstorm.json` line 503); I did not check whether the built deletion does that. | `docs/server.md` sections 7 and 9; `docs/server-api.md` `deleteUser`; REQ-0023, REQ-0076, REQ-0116 |

### Operations

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| an admin dashboard | partial | `AdminPanel`, a component the app mounts on its own page for users in `admins.userIds`. Not a hosted dashboard, and the config cannot be edited in it. | `docs/react.md` "The admin page"; REQ-0091, REQ-0098; IMP-0062; TST-0091, TST-0092, TST-0095 |
| user management screens | yes | Search as you type (login, email prefix or id), banned filter, user detail, linked accounts, sessions with revoke, events, passkeys, organisations, ban, unban, delete. No create-user, no metadata editing. | `docs/react.md`; `packages/react/src/admin/`; REQ-0104; IMP-0062, IMP-0094; TST-0091, TST-0140 |
| analytics | no | Not found. | searched source, docs, records |
| separate development and production environments | no | One set of variables per deployment is enough, on purpose. Only a development cookie mode. | REQ-0070 ("Clerk-style development and production instance keys") |
| several projects or apps per account | no | There are no accounts. One app is one origin. Several isolated apps on one server is reserved but not built (two `createAuth` instances share nothing; tested). | REQ-0126; TST-0122; `.design/evo-auth-spec-review-14.md` section 1 |
| a self-hosting option | yes | The only mode: on Convex (a local backend for checks) or one Node process with one SQLite file, with a systemd unit, backups, and a proxy in front. | `docs/server.md`; `docs/convex.md`; REQ-0115 to REQ-0123; IMP-0073 to IMP-0080; TST-0119, TST-0120 |
| a published uptime commitment | no | No hosted service, so none. | DEC-0012 consequences |

### Extras that sell

| Row | Answer | Detail | Evidence |
| --- | --- | --- | --- |
| billing or subscriptions tied to users or organisations | no | Left out. | REQ-0040; `.design/evo-auth-spec-review-14.md` section 4 "Stays out" |
| waitlists | no | Not found. | searched source, docs, records |
| feature flags or entitlements | no | Not found. `hasPermission` checks organisation roles only. | searched source, docs, records |
| anything else the product charges for | no | It charges for nothing: MIT, no hosted service, no pricing. | README.md; DEC-0012; `.design/evo-auth-spec.md` section 1 |

### Count of rows by answer

73 rows: **yes 14, partial 18, no 41, not verified 0.**

## What Evo Auth has that the checklist does not ask about

- **A shared sign-in server (the hub).** One deployment holds the GitHub and Google registrations; the owner's other apps sign in through it with one line, `evoHub({ url })`. Each app keeps its own users, sessions and tokens; fallback to a provider of the app's own is configuration. `docs/hub.md`, `packages/core/src/hub/`, REQ-0105 to REQ-0114.
- **A Convex component.** The auth tables live in a component mounted with one `registerRoutes` call; hooks run in the same transaction as the sign-in. `packages/convex/src/component/`, DEC-0005, REQ-0051.
- **A standalone server on Node and SQLite.** One process, one file, schema versions with migration, online backup, a job runner with a lease, systemd unit. `packages/server/`, `docs/server.md`, REQ-0115 to REQ-0123.
- **Signed webhooks in the Standard Webhooks format**, with delivery retries, secret rotation and `verifyWebhook` in core. `docs/server.md` section 6, `packages/core/src/webhooks/index.ts`.
- **Command-line checks.** `evo-auth check` reports missing or weak settings by name without printing a value, compares keys with the published JWKS and the Convex deployment, compares each `oidc()` provider's addresses with its discovery document, prints callback URLs, hub warnings and the organisation roles fingerprint. `evo-auth-server check` reads the database and environment. `docs/command-line.md`, `packages/core/src/cli/check.ts`.
- **Refresh tokens that prove their own origin.** Rotation on every use, a MAC checked before any storage call, reuse revokes the session, a short grace window for lost responses. `docs/security-model.md` "Rotation", REQ-0008, REQ-0009, REQ-0066.
- **Flag-first revocation.** A ban, revoke or delete ends access in one write and the rows are cleaned up in batches. REQ-0076.
- **Sign-in start stores nothing.** The attempt in progress is sealed in a cookie. REQ-0075.
- **Signing key rotation** with a JWKS that keeps retiring keys, by command (`keys rotate`, `keys activate`, rollback). `docs/command-line.md`.
- **A first-party proxy and server-render helper** (`createAuthProxy`, `createGetAuth`, the handshake) so cookies stay first-party and a server-rendered page knows who is signed in with no flash. `docs/proxy-and-client-address.md`, `docs/tanstack-start.md`.
- **A strict content-security-policy recipe** with a per-response nonce; components render no inline style. `docs/security-model.md`, REQ-0077.
- **Core with no runtime dependency**, Web-standard globals only, enforced by a lint rule. `packages/core/package.json`, REQ-0061.
- **A storage contract suite** meant for any adapter, with in-memory, Convex and SQLite adapters each having a record that it runs the suite (TST-0039, TST-0109, TST-0110, marked implemented; I did not run them). `packages/core/src/testing/contract.ts`.
- **A public `Provider` type** so an app can write its own provider, with credentials named by a fixed rule. `docs/providers.md`.
- **Official GitHub and Google marks** on the buttons, any provider can take an icon. `docs/providers.md`, `TRADEMARKS.md`, REQ-0156.
- **Organisation permissions read from storage, never the token** (the token's `o` claim only names the role). `docs/security-model.md`.
- **Removing a way to sign in signs the other devices out.** REQ-0157.
- **A three-browser acceptance suite** (Chromium, Firefox, WebKit) with virtual passkey authenticators, and an OpenID conformance run of the hub. `tests/acceptance/`, TST-0154.
- **Two working example apps.** `examples/tanstack-convex`, `examples/tanstack-server`.

## Ruled out on purpose

| Feature | Where it is ruled out |
| --- | --- |
| SMS codes, SAML or OIDC enterprise SSO, SCIM, Web3 wallets, billing, bot checks, a hosted dashboard, satellite domains, impersonation ("each is a new decision for the owner") | `.design/evo-auth-spec.md` section 2 ("What Clerk sells that we skip"); `PRD/prd.json` REQ-0040 |
| JWT templates, separate development and production instance keys, language packs, MFA and passkeys (passkeys later planned) | `PRD/prd.json` REQ-0070 |
| Discovery at run time, linking by email, SAML, impersonation, locking a user, creating a user, editing metadata, showing private metadata, an app-supplied admin function; named presets wait for the owner's pick | `.design/evo-auth-spec-review-11.md` section C; REQ-0038 |
| New presets, passkeys (since planned), email codes or magic links, passwords, MFA, organisations (since planned), a hosted dashboard, Postgres or other databases, more than one process, high availability, a container image, built-in TLS, session webhooks, a webhook page in the admin panel, running as a Windows service | `.design/evo-auth-spec-review-13.md` section 14; `docs/server.md` section 1 |
| Passkey autofill, sign-up by passkey, attestation, telling the browser about deleted credentials, Ed25519 | `.design/evo-auth-spec-review-14.md` section 3 "Stays out"; `docs/passkeys.md` "Limits" |
| SAML and enterprise SSO, verified domains and joining by email domain, billing and plans, organisation metadata in the token, per-organisation custom roles, seat limits, nested teams, more than one active organisation per session, impersonation, email sending and email-bound invitations, organisations shared across apps through the hub | `.design/evo-auth-spec-review-14.md` section 4 "Stays out" |
| A hosted service, customer dashboard, billing, company single sign-on; email sign-in (needs a mail account, the owner's call) | `decisions.json` DEC-0012 consequences |
| Hub: per-app subjects, back-channel logout, propagated deletion, a consent screen, certification, RS256, optional nonce, a user-info endpoint, refresh tokens, `acr`, request objects | `docs/hub.md` "What this version does not do"; `.design/evo-auth-spec-review-14.md` section 17.3 |
| A tenant column or tenant parameter for several isolated apps (reserved, not built) | `PRD/prd.json` REQ-0126 |

## How a new sign-in provider is added

Two ways exist, from `docs/providers.md` and the code.

**By configuration, no change inside Evo Auth.** An app calls `oauth2({...})` or `oidc({...})` in its config (about ten lines), sets `EVO_AUTH_{ID}_CLIENT_ID` and `EVO_AUTH_{ID}_CLIENT_SECRET`, and registers `{publicUrl}/{id}/callback` at the service. The app can also write a plain `Provider` object by hand (six members: `id`, `kind`, `label`, `authorizationUrl`, `exchangeCode`, `fetchProfile`; optional `endpoints`, `icon`) and list it. `validateConfig` checks every provider's shape. No new files in the package.

**A named preset such as `google()`, which is a change inside `@evo-auth/core`.** What `google()` consisted of, from the code:

| Part | File and size | What it holds |
| --- | --- | --- |
| The preset | `packages/core/src/providers/google.ts` (109 lines) | `googleAt` and `google(options?)`: id `google`, label `Google`, Google's issuer, three endpoints written out, scopes `openid profile email`, login mapped to the email claim, options `hostedDomain` and `selectAccount` checked by `optionChecks`. |
| The rules a plain `oidc()` cannot take | `packages/core/src/providers/oidc.ts` (`OidcPresetRules`, `oidcPreset()`, around lines 182 to 230) | Three internal rules only a preset inside the package can pass: a second accepted issuer form (`accounts.google.com`), the re-login prompt (`select_account` instead of `prompt=login` and `max_age=0`), and the hosted-domain claim check. `oidc()` has no option that reaches them. A preset with no special rule needs none of this. |
| The icon | `packages/core/src/providers/logos.ts` (33 lines), `icon.ts`, `TRADEMARKS.md` | The official mark as a data URI, unmodified, with where it was downloaded. |
| Exports | `packages/core/src/providers/index.ts`, `packages/core/src/index.ts` (line 19), `tests/acceptance/exports/phase-1-exports.json` (line 86) | `google` is a root export; the export list is checked after a build by `tests/acceptance/exports/check-exports.mjs`. |
| Credentials | none in code | Named by the fixed rule, so `EVO_AUTH_GOOGLE_CLIENT_ID` and `EVO_AUTH_GOOGLE_CLIENT_SECRET`. `evo-auth init` writes them into `.env.example` for each provider in the config. |
| `evo-auth check` | no change for an `oidc()` preset | It compares the preset's addresses with the service's discovery document on its own. `check.ts` has one GitHub-only line (around line 665: the wildcard-redirect warning). |
| Tests | `packages/core/test/providers/google.test.ts` (290 lines, 17 cases) and the fake OIDC provider support in `packages/core/test/providers/oidc-support.ts`; `icon.test.ts` for the mark | Both issuer forms, other issuers refused, prompts for sign-in and reverification, `hostedDomain` pass and refuse, option checks, a copy of `google()` with other endpoints still sends the browser and the code only to Google. |
| Docs | `docs/providers.md` ("google()"), `docs/security-model.md` (limit 2), `docs/react.md` (icons), `examples/tanstack-convex/shared/providers.ts` (comment on how to add it) | Generated pages `docs/reference/*` do not change for a preset. |
| React | no change except the icon | `ProviderTile` draws the icon or a letter tile. |
| Records | REQ-0127, ARC-0072, IMP-0082, TST-0123, owner's real-account check TST-0135 | Auth logic, so it got the stricter review (up to 5 rounds). |

`github()` is hand-written instead of an `oidc()` preset: `packages/core/src/providers/github.ts` (179 lines), plus `githubAt` and `githubForTesting` in `packages/core/src/testing/github.ts`, tests in `packages/core/test/providers/github.test.ts`, and `docs/github-oauth-app.md`.

## What I could not verify

- **Nothing was run.** No tests, no servers, no builds, by the task's rules. "Yes" and "partial" rest on source files being present, record items marked `implemented`, and the guides. I did not read every source file behind every row.
- **Real services.** `oidc()` and `oauth2()` were tested against fakes. The records show real checks only for GitHub, Google (TST-0135), a Windows Hello passkey (TST-0136), an organisation walk-through (TST-0137) and the hub's OpenID conformance plan (TST-0154), all marked implemented; I did not open their evidence. I found no record of a run against any other real service, so whether any of the other eight prominent social services work through `oidc()` or `oauth2()` is not established.
- **TST-0143** (the owner's check that GitHub asks which account) is `accepted`, not `implemented`. The feature itself (`selectAccount`, IMP-0095, TST-0142) is implemented.
- **Absence rows** (anonymous users, backup codes, API keys, machine-to-machine tokens, AI agents or MCP, analytics, waitlists, entitlements, suspicious-device checks) are "no" because a search of `packages/*/src`, `docs/`, `examples/` and `README.md` found nothing and no record plans them. A search cannot prove a thing is absent; a feature under an unexpected name could be missed.
- **Backend languages other than JavaScript.** Whether a non-JavaScript backend can verify the tokens from the JWKS is not documented; I did not test it.
- **Inactivity timeout** for sessions: none found in the config reference; not otherwise checked.
- **Per-organisation audit view:** the admin events route takes an optional `userId`, not an organisation; I did not check whether organisation events can be filtered in `AdminPanel`.
- **GitHub on the monorepo:** `gh` could not read `weyaisoft/weyaisoft-workspace` at session start, so nothing here reflects GitHub; it is the local `main` only.
