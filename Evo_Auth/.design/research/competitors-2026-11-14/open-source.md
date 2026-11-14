# Open-source and self-hostable authentication projects

Read on 14 November 2026. Facts come only from each product's own docs, pricing page, repository, changelog or official blog. Status words: yes, no, partial, paid, not verified. Source keys in square brackets are listed under "Sources" in each section.

Note on method: pages were read through a fetch tool that returns a summary of each page. Where a summary said a page did not state something, the row says "not verified" or "no (not documented)" rather than "no".

---

## 1. Better Auth

**What it is:** a TypeScript authentication framework that you run inside your own app and database, sold to developers building web and mobile apps; self-hosted, MIT licence [BA25]. Optional paid hosted add-on service ("Better Auth Infrastructure") for dashboard, audit logs, abuse protection and enterprise tools [BA2][BA3].
**Owner and state:** the company Better Auth Inc. announced it is joining Vercel on 7 July 2026; the library stays MIT and keeps its name and team [BA24][BA26]. It also took over Auth.js in September 2025 (see section 2). Actively released: 1.7 on 17 Aug 2026, security release 3 Nov 2026 [BA24].

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Core feature; verification, reset, min 8 / max 128 chars default | [BA9] |
| Magic link | yes | Plugin "Magic link" | [BA1] |
| Email one-time code | yes | Plugin "Email OTP" | [BA1] |
| SMS one-time code | yes | Phone Number plugin; you supply the SMS sending function, no SMS provider bundled (Infrastructure sells SMS at $0.09 each) | [BA10][BA2] |
| Passkeys (WebAuthn) | yes | Passkey plugin with conditional UI/autofill | [BA19] |
| Social sign-in | yes | 36 named providers in docs index plus "Other Social Providers". Most prominent: Google, GitHub, Apple, Microsoft, Discord, Facebook, LinkedIn, Twitter (X), Slack, Spotify (also GitLab, TikTok, Twitch, Zoom, PayPal) | [BA1] |
| Any OpenID Connect provider by configuration | yes | Generic OAuth plugin; SSO plugin OIDC providers (discovery) | [BA1][BA5] |
| Any OAuth 2 provider by configuration | yes | Generic OAuth plugin | [BA1] |
| SAML single sign-on | yes | SSO plugin, SAML 2.0 per organisation, Single Logout; free npm package `@better-auth/sso` | [BA5] |
| Username sign-in | yes | Username plugin | [BA1][BA9] |
| Anonymous or guest users | yes | Anonymous plugin; `onLinkAccount` callback moves data to the real account | [BA18] |
| Web3 wallet sign-in | yes | Sign In With Ethereum (SIWE) plugin | [BA1] |
| Authenticator app codes (TOTP) | yes | Two-factor plugin | [BA4] |
| SMS codes (second factor) | yes | OTP "sent to the user's email or phone"; you supply delivery | [BA4] |
| Backup codes | yes | One-time use; new set replaces old | [BA4] |
| Passkey or security key as second factor | no (not documented) | 2FA page lists only OTP and TOTP; passkey is a primary sign-in that skips 2FA by default | [BA4][BA19] |
| Step-up or re-verification before sensitive actions | partial | Session "freshness" (`freshAge`, default 1 day) gates sensitive endpoints such as delete user; not a general per-action prompt | [BA20][BA21] |
| Email verification | yes | `requireEmailVerification` blocks login until verified | [BA9] |
| Password reset | yes | `sendResetPassword`; optional revoke of all sessions | [BA9] |
| Breached-password check | yes | Separate "Have I Been Pwned" plugin; also in paid Sentinel | [BA1][BA16] |
| Linking several sign-in methods to one account | yes | On by default; `linkSocial`, `unlinkAccount` | [BA21] |
| User profile screens | no (not documented) | Configured in code; no prebuilt profile UI in docs index | [BA1][BA3] |
| Self-service account deletion | yes | `deleteUser.enabled`, off by default; hard delete | [BA21] |
| Several email addresses per user | no | One email per user; change-email flow only | [BA21] |
| List and revoke devices or sessions | yes | `listSessions`, `revokeSession`, `revokeOtherSessions` | [BA20] |
| Configurable session lifetime | yes | `expiresIn` (default 7 days), `updateAge` | [BA20] |
| Several signed-in accounts at once | yes | Multi Session plugin, 5 per device by default | [BA14] |
| Custom claims or token templates | partial | JWT plugin and Custom Session plugin exist; no token templates feature verified | [BA1][BA20] |
| Impersonation of a user by an admin | yes | Admin plugin `impersonateUser`, 1-hour default | [BA22] |
| Organisations or tenants | yes | Organization plugin with optional teams | [BA23] |
| Built-in roles | yes | owner, admin, member | [BA23] |
| Custom roles and permissions | yes | Static and runtime (dynamic) roles | [BA23] |
| Invitations | yes | Expire after 48 h by default; you supply the email sender | [BA23] |
| Verified domains and automatic joining | partial | SSO domain verification by DNS record; organisation auto-join by domain not verified | [BA5] |
| Per-organisation single sign-on | yes | "Connect each organization to its own OIDC or SAML 2.0 identity provider" | [BA5] |
| SCIM or directory sync | yes | SCIM 2.0 plugin; needs a database with interactive transactions, not Cloudflare D1 | [BA6] |
| Self-service admin portal for the customer's IT staff | paid | Self-service SSO and Directory Sync onboarding is "available with Better Auth Infrastructure" (Pro: 1 connection incl., then $50/month each) | [BA5][BA2] |
| Audit logs | paid | Infrastructure: 10,000/month, 1 day retention on free Starter; Pro more | [BA2][BA16] |
| Ready-made interface components | no (not documented) | Library gives client functions; no component kit in docs index | [BA1] |
| Hosted sign-in pages | no (not documented) | Not in docs index; Better Auth runs in your app | [BA1] |
| Theming | not verified | No component kit found, so nothing to theme | [BA1] |
| Translations | partial | i18n plugin (translates messages); no UI to translate | [BA1] |
| Framework SDKs | partial | Docs integrations: Next.js, React Router v7, TanStack Start, Nuxt, SvelteKit, SolidStart, Astro, Waku, Electron, Expo, Lynx. Homepage: "20+ other frameworks". Remix: via React Router. Native iOS, native Android, Flutter: not verified (none in docs index) | [BA1][BA3] |
| Backend SDKs | partial | TypeScript/JavaScript only: Hono, Fastify, Express, Elysia, Nitro, NestJS, Effect, Encore | [BA1] |
| Database or backend integrations | yes | Postgres, MySQL, SQLite, MS SQL, MongoDB, Drizzle, Prisma, Kysely; Convex (maintained by Convex); community adapters. Supabase and Firebase: not listed (Supabase migration guide only) | [BA1][BA15] |
| Webhooks | not verified | None in docs index; hooks are in-process callbacks | [BA1] |
| Management API | yes | Admin plugin endpoints; Open API plugin; dashboard endpoints (paid) | [BA1][BA22][BA16] |
| Command-line tool | yes | `npx auth@latest`: init, generate, migrate, check, create-admin, upgrade, info, secret | [BA13] |
| User import and migration from other services | partial | Written migration guides for Auth.js, Auth0, Clerk, Supabase, WorkOS; no import tool verified | [BA1][BA16] |
| Test or development mode | yes | Test Utils plugin (factories, login helpers, OTP capture); rate limiting off in development | [BA17][BA8] |
| API keys for end users | yes | API Key plugin, user- or organisation-owned, per-key rate limit, permissions, expiry | [BA7] |
| Machine-to-machine tokens | partial | API keys with permissions; OAuth 2.1 provider tokens; client-credentials grant not verified | [BA7][BA11] |
| Acting as an OIDC or OAuth provider | yes | OAuth 2.1 provider plugin: OIDC, dynamic client registration, PKCE (S256), rotating refresh tokens | [BA11] |
| Support for AI agents or MCP servers signing in | yes | MCP plugin, Device Authorization, Agent Auth (docs say "not yet stable") | [BA1][BA12] |
| Bot protection or CAPTCHA | yes | Captcha plugin; paid Sentinel adds bot detection | [BA1][BA16] |
| Rate limiting | yes | Built-in: 100 requests per 10 s in production, per IP; stricter on sign-in | [BA8] |
| Lockout after failed attempts | no (not documented) | Rate limit by IP only; paid Sentinel has brute-force and credential-stuffing detection | [BA8][BA16] |
| Suspicious-device or location checks | paid | Sentinel: impossible travel, geo blocking, suspicious IPs (Pro or above) | [BA16] |
| SOC 2 | not verified | No certification on homepage or pricing | [BA3][BA2] |
| ISO 27001 | not verified | As above | [BA3] |
| HIPAA | not verified | As above | [BA3] |
| GDPR tooling and data residency | not verified | Self-hosted: data stays in your own database; hosted add-on residency not stated | [BA3] |
| Admin dashboard | paid | dash.better-auth.com (free Starter: 1 seat) | [BA3][BA2] |
| User management screens | paid | In the dashboard: view, search, ban, delete users | [BA16] |
| Analytics | paid | Dashboard analytics | [BA16] |
| Separate development and production environments | not verified | Your own deployments; nothing stated for the dashboard | [BA16] |
| Several projects or apps per account | not verified | Not stated | [BA2] |
| A self-hosting option | yes | It is a library you host; MIT | [BA25] |
| A published uptime commitment | not verified | None on pricing page | [BA2] |
| Billing or subscriptions tied to users or organisations | partial | Plugins for Stripe, Polar, Autumn, Dodo Payments, Creem, Chargebee, Commet (third-party billers) | [BA1] |
| Waitlists | not verified | Not in docs index | [BA1] |
| Feature flags or entitlements | partial | Via Autumn billing plugin (third party); no native feature flags | [BA1] |
| Anything else charged for | paid | Transactional email $0.001 each, SMS $0.09 each, log drain $25/month, custom dashboard domain $25/month | [BA2] |

### Pricing (Infrastructure add-on only; the library is free) [BA2]
- Starter $0/month: 1 dashboard seat, 10,000 audit logs/month kept 1 day, 1,000 security detections/month, community support.
- Pro $20/month: unlimited seats, 20,000 audit logs/month then $0.0001 each, 7-day retention, 10,000 security detections/month then $0.001 each, self-service SSO 1 connection then $50/month each, Directory Sync 1 connection then $50/month each, email templates, abuse protection, email support. Email $0.001, SMS $0.09, no free allowance.
- Enterprise: custom quotas and prices, Slack support, implementation help; log drain and custom dashboard domain included.
- Add-ons: custom dashboard domain $25/month, log drain $25/month.
- Conflict: the products page reportedly lists a Business tier and different Pro quotas (100k logs, 30-day retention) from the pricing page; I used the pricing page [BA16].
- Held back from free: the dashboard beyond 1 seat, Sentinel (needs Pro), self-service SSO and SCIM onboarding, longer log retention. The SSO and SCIM plugin code itself is free [BA5][BA6].

### What it is known for
- Homepage: "The most comprehensive authentication framework"; auth embedded in your app, plugin-driven, configured in code, any database [BA3].
- 50+ add-ons including SSO, SAML, SCIM, API keys, MCP and agent auth; 31k GitHub stars, 19.6M weekly npm downloads (homepage claim) [BA3].
- Sets it apart in this set: the largest plugin catalogue and the strongest AI-agent auth story; owns Auth.js [BA1][BA24].

### Weak points you can evidence
- Agent Auth plugin: "It's not yet stable and may change in the future" [BA12].
- CLI `init` supports only Next.js and SQLite [BA13].
- SCIM does not work on Cloudflare D1 (returns 501); deactivation does not by itself block a later sign-in [BA6].
- Default rate-limit storage is in memory, a poor fit for serverless [BA8]; no account lockout [BA8]; one email per user [BA21]; passkey not usable as second factor [BA4].
- Blog lists "The account change in Better Auth 1.7" (a database change that disrupted upgrades, fixed in 1.7.3) and a 12-fix security release on 3 Nov 2026 [BA24] (summary of the blog index, not the posts themselves).
- No prebuilt interface components found in the docs index [BA1].

### Sources (all read 14 Nov 2026)
[BA1] https://better-auth.com/docs/llms.txt · [BA2] https://www.better-auth.com/pricing · [BA3] https://www.better-auth.com/ · [BA4] https://better-auth.com/docs/plugins/2fa.md · [BA5] https://better-auth.com/docs/plugins/sso.md · [BA6] https://better-auth.com/docs/plugins/scim.md · [BA7] https://better-auth.com/docs/plugins/api-key.md · [BA8] https://better-auth.com/docs/concepts/rate-limit.md · [BA9] https://better-auth.com/docs/authentication/email-password.md · [BA10] https://better-auth.com/docs/plugins/phone-number.md · [BA11] https://better-auth.com/docs/plugins/oauth-provider.md · [BA12] https://better-auth.com/docs/plugins/agent-auth.md · [BA13] https://better-auth.com/docs/concepts/cli.md · [BA14] https://better-auth.com/docs/plugins/multi-session.md · [BA15] https://better-auth.com/docs/integrations/convex.md · [BA16] https://better-auth.com/docs/infrastructure/plugins/dashboard and https://better-auth.com/docs/infrastructure/plugins/sentinel (found by search; content read as a search summary, pages not fetched directly) · [BA17] https://better-auth.com/docs/plugins/test-utils.md · [BA18] https://better-auth.com/docs/plugins/anonymous.md · [BA19] https://better-auth.com/docs/plugins/passkey.md · [BA20] https://better-auth.com/docs/concepts/session-management · [BA21] https://better-auth.com/docs/concepts/users-accounts · [BA22] https://better-auth.com/docs/plugins/admin · [BA23] https://www.better-auth.com/docs/plugins/organization · [BA24] https://www.better-auth.com/blog · [BA25] https://github.com/better-auth/better-auth · [BA26] https://vercel.com/blog/vercel-acquires-better-auth (via search summary; page fetch returned only the licence and date lines quoted above)

---

## 2. Auth.js (NextAuth)

**What it is:** a runtime-agnostic authentication library built on Web APIs for Next.js, SvelteKit, Qwik, Express and others, sold to developers; self-hosted library only, ISC licence [AJ1][AJ4].
**Maintenance state:** the project is now part of Better Auth (announced 22 Sep 2025); the docs site footer reads "Auth.js © Better Auth Inc. - 2026". Official statement: maintenance continues "for security and urgent issues", new projects are steered to Better Auth [AJ2][AJ3]. The v5 line is still labelled beta in the docs ("next-auth@5.0.0-beta") [AJ1]; a Better Auth maintainer wrote "We don't have any immediate plans for v5" [AJ3]. A July 2026 security update fixed four advisories [BA24].

Rows marked "not documented" mean the Auth.js pages I read (getting-started, providers, credentials, email, WebAuthn, sessions, installation) do not describe the feature; I did not read the whole site.

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | partial | "Credentials" provider only: you write your own validation, hashing, throttling, reset and registration; docs steer away from passwords | [AJ5] |
| Magic link | yes | Email provider; needs a database adapter; link valid 24 h | [AJ6] |
| Email one-time code | no (not documented) | Email page covers link sign-in only | [AJ6] |
| SMS one-time code | no (not documented) | Not in pages read | [AJ1] |
| Passkeys (WebAuthn) | partial | "Experimental and not recommended for production use"; works only with Next.js and the Prisma adapter | [AJ7] |
| Social sign-in | yes | 94 sidebar entries, mixing OAuth, email and credentials; roughly 85 social/identity providers. Prominent: Google, GitHub, Apple, Microsoft Entra ID, Facebook, Discord, Twitter, LinkedIn, Slack, Spotify | [AJ8] |
| Any OpenID Connect provider by configuration | yes | Plain provider object with `type: "oidc"` and `issuer` | [AJ9] |
| Any OAuth 2 provider by configuration | yes | `type: "oauth"`; manual endpoint setup is not covered on the page read | [AJ9] |
| SAML single sign-on | partial | Via third-party bridges listed as providers (BoxyHQ SAML, Osso, WorkOS, Okta, etc.); no built-in SAML | [AJ8] |
| Username sign-in | partial | Only through your own Credentials code | [AJ5] |
| Anonymous or guest users | not verified | Not in pages read | [AJ1] |
| Web3 wallet sign-in | not verified | Not in pages read | [AJ1] |
| Authenticator app codes (TOTP) | not verified | Not in pages read | [AJ1] |
| SMS codes (second factor) | not verified | Not in pages read | [AJ1] |
| Backup codes | not verified | Not in pages read | [AJ1] |
| Passkey or security key as second factor | not verified | WebAuthn is a sign-in method, experimental | [AJ7] |
| Step-up or re-verification | not verified | Not in pages read | [AJ1] |
| Email verification | partial | Email provider verifies by link; no separate verification flow for credentials | [AJ6][AJ5] |
| Password reset | no | Left to you ("add password reset functionality") | [AJ5] |
| Breached-password check | no | Passwords are your code | [AJ5] |
| Linking several sign-in methods to one account | not verified | Not in pages read | [AJ1] |
| User profile screens | no (not documented) | Default sign-in, sign-out and error pages only (sidebar) | [AJ10] |
| Self-service account deletion | not verified | Not in pages read | [AJ1] |
| Several email addresses per user | not verified | Not in pages read | [AJ1] |
| List and revoke devices or sessions | partial | Database sessions allow "sign out everywhere" if you build it; no built-in screen | [AJ11] |
| Configurable session lifetime | yes | JWT or database strategy; JWT cannot be revoked early without a blocklist | [AJ11] |
| Several signed-in accounts at once | not verified | Not in pages read | [AJ1] |
| Custom claims or token templates | partial | `jwt` and `session` callbacks | [AJ12] |
| Impersonation by an admin | not verified | Not in pages read | [AJ1] |
| Organisations or tenants | no (not documented) | Not in pages read | [AJ1] |
| Built-in roles | no (not documented) | Not in pages read | [AJ1] |
| Custom roles and permissions | no (not documented) | Not in pages read | [AJ1] |
| Invitations | no (not documented) | Not in pages read | [AJ1] |
| Verified domains and automatic joining | no (not documented) | Not in pages read | [AJ1] |
| Per-organisation single sign-on | no (not documented) | Not in pages read | [AJ1] |
| SCIM or directory sync | no (not documented) | Not in pages read | [AJ1] |
| Self-service admin portal for IT staff | no (not documented) | Not in pages read | [AJ1] |
| Audit logs | no (not documented) | Not in pages read | [AJ1] |
| Ready-made interface components | no | Library, not a UI kit | [AJ1] |
| Hosted sign-in pages | partial | Default built-in sign-in page served from your own app | [AJ10] |
| Theming | not verified | Sidebar links to custom-pages guide; not read | [AJ10] |
| Translations | not verified | Not in pages read | [AJ1] |
| Framework SDKs | partial | Next.js, SvelteKit (`@auth/sveltekit`), Qwik, Express packages shown; others via an integrations page not read. Remix, TanStack Start, Vue/Nuxt, Astro, Expo/React Native, native iOS, native Android, Flutter: not verified | [AJ13] |
| Backend SDKs | partial | JavaScript/TypeScript only (Express) | [AJ13] |
| Database or backend integrations | yes | Many adapters (Prisma, Drizzle, Neon, Supabase, Firebase Firestore, TypeORM, Kysely, Upstash Redis, MongoDB, PostgreSQL, DynamoDB, D1, SurrealDB, Neo4j); Convex not verified | [AJ1] |
| Webhooks | not verified | Not in pages read | [AJ1] |
| Management API | no | Library, no admin API | [AJ1] |
| Command-line tool | not verified | Qwik install uses Qwik's CLI; no Auth.js CLI found | [AJ13] |
| User import and migration from other services | no (not documented) | Docs point away to Better Auth migration | [AJ1] |
| Test or development mode | not verified | Not in pages read | [AJ1] |
| API keys for end users | not verified | Not in pages read | [AJ1] |
| Machine-to-machine tokens | not verified | Not in pages read | [AJ1] |
| Acting as an OIDC or OAuth provider | no (not documented) | Client side only | [AJ1] |
| AI agents or MCP sign-in | no (not documented) | Not in pages read | [AJ1] |
| Bot protection or CAPTCHA | no (not documented) | Not in pages read | [AJ5] |
| Rate limiting | no | Credentials docs: you must "add rate-limiting" yourself | [AJ5] |
| Lockout after failed attempts | no | Left to you | [AJ5] |
| Suspicious-device or location checks | no (not documented) | Not in pages read | [AJ1] |
| SOC 2 / ISO 27001 / HIPAA | not applicable | Open-source library, no service | [AJ1] |
| GDPR tooling and data residency | not applicable | Data lives in your own database | [AJ1] |
| Admin dashboard, user management screens, analytics | no | None | [AJ1] |
| Separate development and production environments | no | Library | [AJ1] |
| Several projects or apps per account | no | Library | [AJ1] |
| A self-hosting option | yes | Only mode | [AJ4] |
| A published uptime commitment | no | No service | [AJ1] |
| Billing, waitlists, feature flags | no (not documented) | Not in pages read | [AJ1] |

### Pricing
Free, ISC licence. The docs show no paid edition, cloud or support plan [AJ1][AJ4]. The footer names Better Auth Inc. as copyright holder [AJ1]; Better Auth sells its own Infrastructure service (section 1), not an Auth.js service.

### What it is known for
- Provider breadth: 94 sidebar entries and a custom-provider object [AJ8][AJ9].
- Runs on standard Web APIs across frameworks; many database adapters [AJ1].
- Sets it apart in this set: the longest list of ready social/identity provider presets.

### Weak points you can evidence
- Maintenance only: "maintenance will continue for security and urgent issues"; Better Auth recommends itself for new projects [AJ3][AJ2]. Auth.js said "our pace slowed over the past year" [AJ3].
- v5 still `5.0.0-beta` in the docs; no commitment to stable v5 (maintainer: "We don't have any immediate plans for v5") [AJ1][AJ3].
- Passkeys experimental and Next.js plus Prisma only [AJ7].
- Credentials provider has no registration, reset, hashing or throttling [AJ5].
- JWT sessions cannot be revoked before expiry; refresh-token rotation has "no built-in solution"; the one feature gap Better Auth names is stateless sessions without a database [AJ11][AJ12][AJ2].
- Email sign-in cannot be enabled without a database [AJ6].
- Many docs sections for Qwik, SvelteKit and Express are marked "not yet documented" [AJ5][AJ12].

### Sources (read 14 Nov 2026)
[AJ1] https://authjs.dev/getting-started · [AJ2] https://better-auth.com/blog/authjs-joins-better-auth · [AJ3] https://github.com/nextauthjs/next-auth/discussions/13252 · [AJ4] https://github.com/nextauthjs/next-auth · [AJ5] https://authjs.dev/getting-started/authentication/credentials · [AJ6] https://authjs.dev/getting-started/authentication/email · [AJ7] https://authjs.dev/getting-started/authentication/webauthn · [AJ8] https://authjs.dev/getting-started/providers/okta (sidebar list) · [AJ9] https://authjs.dev/guides/configuring-oauth-providers · [AJ10] https://authjs.dev/getting-started (sidebar mentions pages only) · [AJ11] https://authjs.dev/concepts/session-strategies · [AJ12] https://authjs.dev/guides/refresh-token-rotation · [AJ13] https://authjs.dev/getting-started/installation

**Gap:** the adapters page and the July 2026 security post URLs I guessed returned 404; the security update is known only from the Better Auth blog index [BA24].

---

## 3. Convex Auth

**What it is:** an authentication library that runs inside a Convex app, for developers building on Convex; self-hosted inside your own Convex backend (Convex Cloud or self-hosted Convex), Apache-2.0 licence [CA1].
**Sponsor:** Convex sells the Convex backend platform (hosted database and functions; Free, Professional $25 per developer per month, Business and Enterprise) and the auth library is free to use on it [CA1][CA8].
**State:** docs describe v2 as the current stable release, built on Convex Components; v1 gets security fixes only [CA1].

Two doc sets exist and differ: the v2 docs (docs.convex.dev) list only username+password, email+password, username+passkey and OAuth (Apple, Google, GitHub) [CA1][CA2]; the v1 docs (labs.convex.dev, banner "These are the docs for Convex Auth v1") also describe magic links, OTPs and list Anonymous and Phone providers by name only [CA3]. Rows say which version.

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | v2: email+password with verification and recovery; also username+password | [CA2][CA4] |
| Magic link | partial | Documented in v1 only; not on the v2 pages read | [CA3] |
| Email one-time code | partial | Documented in v1 only | [CA3] |
| SMS one-time code | not verified | "Phone" provider named in v1 API sidebar, no explanation; verified phone numbers count for account linking | [CA3][CA5] |
| Passkeys (WebAuthn) | yes | v2: username + passkey (identifier-first) | [CA1] |
| Social sign-in | partial | 3 providers: Google, Apple, GitHub (v2 docs and README) | [CA1][CA4] |
| Any OpenID Connect provider by configuration | not verified | Not in pages read | [CA1] |
| Any OAuth 2 provider by configuration | not verified | v1 says "sign in with Github / Google / Apple etc."; custom OAuth flow hook `shouldHandleCode` exists | [CA3][CA5] |
| SAML single sign-on | no | Docs: no enterprise identity such as SAML SSO or SCIM; use another provider | [CA1] |
| Username sign-in | yes | v2: username + password, username + passkey | [CA1] |
| Anonymous or guest users | partial | "Anonymous" named in v1 provider sidebar; no explanation read | [CA3] |
| Web3 wallet sign-in | not verified | Not in pages read | [CA1] |
| Authenticator app codes (TOTP) | not verified | Not in pages read | [CA1] |
| SMS codes (second factor) | not verified | Not in pages read | [CA1] |
| Backup codes | not verified | Not in pages read | [CA1] |
| Passkey as second factor | no (not documented) | Passkey is a primary sign-in | [CA1] |
| Step-up or re-verification | partial | Advice only: check session `_creationTime` yourself and require recent sign-in | [CA5] |
| Email verification | yes | Optional for passwords (v1) and in email+password (v2) | [CA3][CA4] |
| Password reset | yes | Password recovery flow | [CA3][CA4] |
| Breached-password check | not verified | Not in pages read | [CA1] |
| Linking several sign-in methods to one account | yes | Trusted methods (magic link, OTP, OAuth) link by verified email; untrusted password accounts never link | [CA5] |
| User profile screens | no (not documented) | Not in pages read | [CA1] |
| Self-service account deletion | not verified | Not in pages read | [CA1] |
| Several email addresses per user | not verified | Not in pages read | [CA1] |
| List and revoke devices or sessions | partial | "One user can have many active sessions"; session documents exist in your database; no ready screen; deleting a session does not end access until the JWT expires | [CA6][CA5] |
| Configurable session lifetime | not verified | Page does not state a lifetime | [CA5] |
| Several signed-in accounts at once | no (not documented) | Signing in again "will invalidate their existing session and create a new one" | [CA5] |
| Custom claims or token templates | yes | `jwt.customClaims` merged into the token | [CA5] |
| Impersonation by an admin | no (not documented) | Not in pages read | [CA6] |
| Organisations or tenants | no (not documented) | "Roles and organizations" not mentioned in authz page | [CA6] |
| Built-in roles / custom roles / invitations / domains / per-org SSO / SCIM / IT admin portal | no | None documented; docs say to use another provider for enterprise identity | [CA1][CA6] |
| Audit logs | no (not documented) | Not in pages read | [CA1] |
| Ready-made interface components | partial | Provider components and hooks for React/Next.js (`ConvexAuthProvider`); no sign-in form kit verified | [CA5] |
| Hosted sign-in pages | no | Runs in your app | [CA1] |
| Theming | no (not documented) | Not in pages read | [CA1] |
| Translations | no (not documented) | Not in pages read | [CA1] |
| Framework SDKs | partial | React single-page apps and Next.js (server rendering) only. Remix, TanStack Start, Vue/Nuxt, Svelte, Astro, Expo/React Native, iOS, Android, Flutter: not supported on the pages read (React Native needs https universal links) | [CA1][CA7] |
| Backend SDKs | partial | Convex functions only (TypeScript) | [CA1] |
| Database or backend integrations | yes | Convex only; data in your Convex database | [CA1] |
| Webhooks | no (not documented) | Not in pages read | [CA1] |
| Management API | no (not documented) | Not in pages read | [CA1] |
| Command-line tool | not verified | Not in pages read | [CA1] |
| User import and migration | not verified | Not in pages read | [CA1] |
| Test or development mode | not verified | Not in pages read | [CA1] |
| API keys / M2M tokens | no (not documented) | Not in pages read | [CA1] |
| Acting as OIDC or OAuth provider | no (not documented) | Not in pages read | [CA1] |
| AI agents or MCP sign-in | no (not documented) | Not in pages read | [CA1] |
| Bot protection or CAPTCHA | no (not documented) | Not in pages read | [CA1] |
| Rate limiting | no | Known-issues file: "Probably all public routes need rate limiting of some sort" | [CA7] |
| Lockout after failed attempts | no (not documented) | Not in pages read | [CA1] |
| Suspicious-device or location checks | no (not documented) | Not in pages read | [CA1] |
| SOC 2 / ISO 27001 / HIPAA | not applicable | Library; Convex platform's own certifications not read | [CA8] |
| GDPR tooling and data residency | not verified | Data is in your own Convex deployment | [CA1] |
| Admin dashboard, user management screens, analytics | no | Only the Convex data dashboard; not an auth product | [CA1] |
| Separate dev and prod environments | partial | Convex deployments (dev/prod) are Convex's; not an auth feature | [CA1] |
| Several projects per account | not applicable | Library | [CA1] |
| A self-hosting option | yes | Library in your Convex backend; Convex self-hosting mentioned in known issues | [CA7] |
| A published uptime commitment | not verified | Convex platform: not read | [CA8] |
| Billing, waitlists, feature flags | no (not documented) | Not in pages read | [CA1] |

### Pricing
The library is free (Apache-2.0); "Standard Convex Cloud pricing applies if you host there" [CA1]. Convex platform pricing [CA8]: Free & Starter $0 (1M function calls, 0.5 GB database storage, 1 GB file storage, 1 GB egress per month); Professional $25 per developer per month; Business & Enterprise from $2,500 monthly minimum. The pricing table lists "SAML/SSO" and custom roles as Business & Enterprise only and RBAC on all plans; the page does not say whether this concerns the Convex dashboard or the auth library, so I read it as dashboard team access (unverified). Nothing is held back from the free auth library; enterprise identity is simply not built.

### What it is known for
- "Transactional, reactive authentication for your Convex applications" [CA4]; all user data stays in your own Convex database; configured in code [CA1].
- Docs call it "the officially recommended choice for new Convex projects" and tell new Convex projects to prefer it over Better Auth [CA1].
- Sets it apart in this set: tied to one backend (Convex); no secrets to set up, the deployment signs tokens with its own key [CA9].

### Weak points you can evidence
- No SAML or SCIM, no organisations or roles [CA1][CA6].
- Only three social providers documented in v2 [CA1].
- Known issues file lists: no rate limiting on public routes, abandoned OAuth flows pile up, one pending OAuth flow per browser storage, no custom URL scheme support (React Native needs https links), refresh-token reuse detection bounded to one hour [CA7].
- Deleting a session does not sign the user out until the JWT expires [CA5].
- v1 deprecated: "no longer the recommended auth solution", security updates only [CA4]; v1 docs and v2 docs list different methods [CA1][CA3].
- Repository shows 107 open issues and 78 open pull requests; no releases listed on the page [CA4].

### Sources (read 14 Nov 2026)
[CA1] https://docs.convex.dev/auth/convex-auth · [CA2] https://docs.convex.dev/auth/convex-auth/getting-started · [CA3] https://labs.convex.dev/auth/config · [CA4] https://github.com/get-convex/convex-auth · [CA5] https://labs.convex.dev/auth/advanced · [CA6] https://labs.convex.dev/auth/authz · [CA7] https://github.com/get-convex/convex-auth/blob/main/KNOWN_ISSUES.md · [CA8] https://www.convex.dev/pricing · [CA9] https://docs.convex.dev/auth/convex-auth/getting-started (step 3)

---

## 4. Keycloak

**What it is:** a full identity and access management server (single sign-on, identity brokering, user federation, admin console, account console) sold to organisations running their own identity infrastructure and to app teams; self-hosted only, Apache-2.0 licence [KC1][KC2]. No hosted service from the project.
**State:** a CNCF incubation project; current server release 26.8.2 (news item dated 5 Nov) [KC1][KC3]. Red Hat sells a supported build ("Red Hat build of Keycloak") [KC7].

The admin guide is 690,000 characters; I read the contents list and about 300,000 characters of it. Rows I could not find in what I read say so.

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Self-registration, password policies, forgot password | [KC4] |
| Magic link | not verified | No section in the admin guide's contents; not found in the parts read | [KC4] |
| Email one-time code | not verified | Not found in the parts read | [KC4] |
| SMS one-time code | not verified | Not found in the parts read | [KC4] |
| Passkeys (WebAuthn) | yes | "Passkeys", "LoginLess WebAuthn", passwordless WebAuthn with two-factor; discoverable-credential setting in 26.7 | [KC4][KC3] |
| Social sign-in | yes | 12 built-in in the contents list: Bitbucket, Facebook, GitHub, GitLab, Google, Instagram, LinkedIn, Microsoft, OpenShift 4, PayPal, Stack Overflow, Twitter | [KC4] |
| Any OpenID Connect provider by configuration | yes | "OpenID Connect v1.0 identity providers" | [KC4] |
| Any OAuth 2 provider by configuration | yes | "OAuth v2 identity providers" | [KC4] |
| SAML single sign-on | yes | SAML 2.0 identity providers and clients | [KC4][KC1] |
| Username sign-in | yes | Default user attribute `username` | [KC4] |
| Anonymous or guest users | not verified | Not found in the parts read | [KC4] |
| Web3 wallet sign-in | not verified | Not found | [KC4] |
| Authenticator app codes (TOTP) | yes | OTP policies cover TOTP and HOTP | [KC4] |
| SMS codes (second factor) | not verified | Not found | [KC4] |
| Backup codes | yes | Recovery codes authenticator (disabled by default in the browser flow) | [KC4] |
| Passkey or security key as second factor | yes | "Passwordless WebAuthn together with Two-Factor" | [KC4] |
| Step-up or re-verification | yes | Step-up browser flow, ACR to level-of-authentication mapping, application-initiated actions | [KC4] |
| Email verification | yes | Verify Email required action | [KC4] |
| Password reset | yes | Reset credentials flow | [KC4] |
| Breached-password check | not verified | Password policies exist; breach check not found in parts read | [KC4] |
| Linking several sign-in methods to one account | yes | Identity brokering: first-login and post-login flows | [KC4] |
| User profile screens | yes | Account console for end users; declarative user profile | [KC4] |
| Self-service account deletion | yes | "Delete Account" required action plus `delete-account` role | [KC4] |
| Several email addresses per user | not verified | Not found | [KC4] |
| List and revoke devices or sessions | yes | "Managing user sessions" (revocation, offline access); device information collected | [KC4] |
| Configurable session lifetime | yes | Session timeouts and "User session limits" | [KC4] |
| Several signed-in accounts at once | not verified | Not found | [KC4] |
| Custom claims or token templates | yes | Protocol mappers (named in release notes context); not read in detail | [KC4] |
| Impersonation by an admin | yes | "Impersonating a user" | [KC4] |
| Organisations or tenants | yes | "Managing organizations": domains, members, invitations, groups, identity providers | [KC4] |
| Built-in roles | yes | Realm roles and client roles (read via LDAP mapper text) | [KC4] |
| Custom roles and permissions | yes | Roles, groups, fine-grained admin permissions, authorization services | [KC4][KC1] |
| Invitations | yes | Organizations section; 26.8 adds `invite-user` workflow step | [KC4][KC3] |
| Verified domains and automatic joining | yes | Organizations cover domains and "Authenticating members"; 26.8 moves domain routing to the domain entity | [KC4][KC3] |
| Per-organisation single sign-on | yes | Identity providers linked to organizations; one provider can link to several organizations in 26.8 | [KC3] |
| SCIM or directory sync | yes | "Managing users and groups through SCIM"; SCIM API "promoted from preview to supported" in 26.8; LDAP and Active Directory federation | [KC3][KC4] |
| Self-service admin portal for IT staff | no (not documented) | Realm admins use the admin console; customer-IT portal not found | [KC4] |
| Audit logs | yes | "Auditing user events" and "Auditing admin events" | [KC4] |
| Ready-made interface components | no | Themed login pages and account console, not embeddable components | [KC1][KC4] |
| Hosted sign-in pages | yes | Login pages served by Keycloak | [KC4] |
| Theming | yes | "Configuring themes" | [KC4] |
| Translations | yes | "Enabling internationalization" | [KC4] |
| Framework SDKs | partial | Docs recommend using ecosystem libraries; Keycloak ships JavaScript adapter (keycloak-js); iOS and Android via AppAuth. Next.js, React, Remix, TanStack Start, Vue, Svelte, Astro, Expo, Flutter: no dedicated SDK listed | [KC5] |
| Backend SDKs | partial | Java (Elytron OIDC, Spring Boot), Node.js adapter, C# (OWIN), Python (`oic`), Apache modules; its own libraries are "a last resort" | [KC5] |
| Database or backend integrations | partial | Relational database store (Postgres etc.), LDAP, Kerberos, SSSD/FreeIPA; Convex, Supabase, Firebase: not listed | [KC4] |
| Webhooks | not verified | Event listeners exist; no webhook feature found | [KC4] |
| Management API | yes | Admin REST API; Admin API v2 for clients in preview (26.8) | [KC3] |
| Command-line tool | yes | "Admin CLI" section | [KC4] |
| User import and migration | partial | LDAP import; realm export is not for backups or server-to-server transfer per docs; partial import not found | [KC4] |
| Test or development mode | not verified | Not found | [KC4] |
| API keys for end users | no (not documented) | Not found | [KC4] |
| Machine-to-machine tokens | not verified | OAuth 2 listed as a protocol; client-credentials or service-account pages not read | [KC1] |
| Acting as an OIDC or OAuth provider | yes | Core purpose | [KC1] |
| AI agents or MCP sign-in | yes | MCP authorization-server support since 26.4/26.5; token-exchange delegation for agents in preview (26.8) | [KC3] |
| Bot protection or CAPTCHA | yes | Google reCAPTCHA v2/v3 and Enterprise in the registration flow | [KC4] |
| Rate limiting | not verified | Not found | [KC4] |
| Lockout after failed attempts | yes | "Brute force attacks": permanent, temporary or combined lockout | [KC4] |
| Suspicious-device or location checks | not verified | Not found | [KC4] |
| SOC 2 / ISO 27001 / HIPAA | not applicable | Self-hosted software, no service; Red Hat supported configurations exist | [KC7] |
| GDPR tooling and data residency | partial | You choose where it runs; no GDPR tool read | [KC4] |
| Admin dashboard | yes | Admin console | [KC1] |
| User management screens | yes | Admin console and account console | [KC1] |
| Analytics | partial | A bullet on viewing login statistics; not a dashboard | [KC4] |
| Separate dev and prod environments | partial | "Realms" separate tenants; environments are your own deployments | [KC4] |
| Several projects or apps per account | yes | Many realms and clients per server | [KC1] |
| A self-hosting option | yes | Only mode | [KC2] |
| A published uptime commitment | no | No hosted service | [KC1] |
| Billing, waitlists, feature flags | no (not documented) | Not found | [KC4] |
| Other things charged for | paid | Red Hat build subscription (see below) | [KC7] |

### Pricing
Free under Apache-2.0 [KC2]. No project-run cloud. Red Hat's commercial build ("Red Hat build of Keycloak") comes only as part of Red Hat Runtimes, Red Hat Application Foundations and OpenShift Container Platform subscriptions, not as a standalone product; there is no managed-service version, Red Hat supports it but does not operate it [KC7]. Support includes unlimited incidents, knowledge base and security fixes; Red Hat tests specific combinations of platforms, JVMs and databases. Since version 22 there are "minimal differences" from upstream; Oracle and MSSQL drivers are bundled upstream but not in the Red Hat build [KC7] (from a search summary of Red Hat's pages; the migration guide read was for version 24). Nothing in the community edition's features was found held back.

### What it is known for
- Homepage tiles: Single-Sign On, Standard Protocols (OIDC, OAuth 2.0, SAML 2.0), LDAP and Active Directory, Social Login, Identity Brokering, Clustering, Themes [KC1].
- Sets it apart in this set: the widest enterprise protocol coverage (SAML, Kerberos, X.509, LDAP federation, FAPI 2, verifiable credentials preview) [KC3][KC4].

### Weak points you can evidence
- Multi-cluster v1 (`multi-site`) deprecated, Identity Brokering API v1 deprecated, old WebAuthn discoverable-credential option deprecated [KC3].
- Several 26.8 features are still preview: token-exchange delegation, OID4VCI, Admin API v2 for clients [KC3].
- Docs say its own client libraries "should be used as a last resort" and offer no SDK for most modern web frameworks [KC5].
- Email code, magic link and SMS sign-in not found in the admin guide parts read [KC4].
- Admin guide is a single 690,000-character page [KC4].

### Sources (read 14 Nov 2026)
[KC1] https://www.keycloak.org/ · [KC2] https://github.com/keycloak/keycloak · [KC3] https://www.keycloak.org/docs/latest/release_notes/ · [KC4] https://www.keycloak.org/docs/latest/server_admin/ (and /index.html, characters 0 to 400,000 read) · [KC5] https://www.keycloak.org/securing-apps/overview · [KC7] Red Hat support pages found by search (search summary only, pages not fetched): https://access.redhat.com/articles/7044244, https://access.redhat.com/support/policy/updates/red_hat_build_of_keycloak_notes

**Gap:** the repository page did not show a release date; the CNCF status comes from the Keycloak homepage, not the repo.

---

## 5. Zitadel

**What it is:** an identity infrastructure server and login system for developers and B2B software companies (multi-tenant by design); sold both as ZITADEL Cloud and as self-hosted software; AGPL-3.0 with Apache-2.0 and MIT exceptions for some folders [ZT3][ZT4].
**State:** active; docs version v4.20 marked "Latest" [ZT2]. Cloud and self-hosted "run the same codebase" [ZT3].

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Password users, forced change at first login; local self-registration with emailed one-time code verification | [ZT5][ZT6] |
| Magic link | not verified | Not found | [ZT6] |
| Email one-time code | partial | Email OTP is a second factor; as a sign-in method not verified | [ZT7] |
| SMS one-time code | partial | SMS OTP as second factor via a configured SMS provider (Twilio in default settings); as primary sign-in not verified | [ZT7][ZT8] |
| Passkeys (WebAuthn) | yes | Passwordless passkeys; registration by link or on the device | [ZT7] |
| Social sign-in | partial | External identity providers supported; the pricing page limits Free and Pro to 3 IdPs included (extra priced). Built-in provider count not verified | [ZT1][ZT9] |
| Any OpenID Connect provider by configuration | yes | Generic OIDC identity providers (listed under identity providers, sidebar) and JWT-IDP | [ZT3][ZT10] |
| Any OAuth 2 provider by configuration | yes | "social and enterprise IdPs" in README; generic OAuth not read on a page | [ZT3] |
| SAML single sign-on | yes | SAML 2.0 as provider and as external IdP (OneLogin SAML guide exists) | [ZT2][ZT11] |
| Username sign-in | yes | `userName` field, SCIM maps to it | [ZT11] |
| Anonymous or guest users | not verified | Not found | [ZT2] |
| Web3 wallet sign-in | not verified | Not found | [ZT2] |
| Authenticator app codes (TOTP) | yes | MFA: TOTP | [ZT7] |
| SMS codes (second factor) | yes | OTP SMS | [ZT7] |
| Backup codes | not verified | Not in the MFA list read | [ZT7] |
| Passkey or security key as second factor | yes | U2F (Windows Hello, FaceID, FIDO2 keys); passkeys need "U2F with PIN" enabled | [ZT7][ZT8] |
| Step-up or re-verification | partial | "Force MFA" and client-requested second factor; a general step-up is not verified | [ZT8][ZT7] |
| Email verification | yes | Verified email flag; verification code | [ZT5][ZT6] |
| Password reset | not verified | Self-service page covers password change only | [ZT6] |
| Breached-password check | not verified | Not found | [ZT2] |
| Linking several sign-in methods to one account | yes | Users link external identities, "autolink" option | [ZT6] |
| User profile screens | yes | Built-in self-service console at `/ui/console/users/me` | [ZT6] |
| Self-service account deletion | yes | With `user.self.delete` permission | [ZT6] |
| Several email addresses per user | not verified | SCIM stores only the primary email | [ZT11] |
| List and revoke devices or sessions | partial | Users can log out all their sessions; per-session list not described | [ZT6] |
| Configurable session lifetime | not verified | Not read | [ZT8] |
| Several signed-in accounts at once | not verified | Not read | [ZT2] |
| Custom claims or token templates | yes | Actions: "token enrichment" | [ZT3] |
| Impersonation by an admin | not verified | Not found | [ZT2] |
| Organisations or tenants | yes | Unlimited organisations on every plan; "first-class multi-tenancy" | [ZT1][ZT2] |
| Built-in roles | yes | IAM_OWNER, ORG_OWNER, ORG_USER_MANAGER, PROJECT_OWNER and others | [ZT6] |
| Custom roles and permissions | yes | RBAC, project roles, delegated role management | [ZT3][ZT6] |
| Invitations | not verified | Not found | [ZT2] |
| Verified domains and automatic joining | partial | Organisation domain verification by DNS or HTTP; domain discovery routes users to the organisation's IdP; automatic joining not documented | [ZT12] |
| Per-organisation single sign-on | yes | A customer's ORG_OWNER configures their own SSO / identity provider | [ZT6] |
| SCIM or directory sync | partial | SCIM 2.0 server marked "Preview"; User schema only, no groups; LDAP also listed in README | [ZT11][ZT3] |
| Self-service admin portal for the customer's IT staff | partial | Delegation: give the customer's user ORG_OWNER to manage their own SSO, branding and roles | [ZT6] |
| Audit logs | yes | "Exhaustive audit trail of all events"; retention 1 day Free, 2 weeks Pro | [ZT2][ZT9] |
| Ready-made interface components | partial | Login app (MIT) and example SDKs; a "next" alpha with `@zitadel/cli` to build login in your code | [ZT13][ZT14] |
| Hosted sign-in pages | yes | Hosted Login (customisable) | [ZT8][ZT9] |
| Theming | yes | Branding per organisation | [ZT2][ZT6] |
| Translations | not verified | Not found | [ZT2] |
| Framework SDKs | partial | Next.js, React, Vue, Angular, Nuxt, Qwik, SolidStart, Flask, Spring quickstarts; Flutter and .NET mobile guides; Swift and Android quickstarts not found. Remix, TanStack Start, Svelte, Astro, Expo/React Native: not found | [ZT13] |
| Backend SDKs | partial | Go, Dart/Flutter management client, NestJS, others listed under SDK examples | [ZT13] |
| Database or backend integrations | partial | Runs on PostgreSQL 14+; Convex, Supabase, Firebase: not listed (Firebase migration guide) | [ZT3][ZT15] |
| Webhooks | yes | Actions v2: webhook targets triggered by events, signed payloads | [ZT12] |
| Management API | yes | gRPC, connectRPC and REST | [ZT3] |
| Command-line tool | partial | `@zitadel/cli@alpha` in the "next" preview | [ZT14] |
| User import and migration | yes | Migration guides for Auth0, Keycloak, Firebase; batch, just-in-time, legacy-led, brokering; apps cannot be imported with their old client IDs | [ZT15] |
| Test or development mode | not verified | Free tier "Try out all features" | [ZT1] |
| API keys for end users | partial | Personal access tokens for service users (machine) | [ZT3] |
| Machine-to-machine tokens | yes | JWT, PAT and client credentials | [ZT3] |
| Acting as an OIDC or OAuth provider | yes | OIDC-certified provider; device authorization; token exchange | [ZT3][ZT10] |
| AI agents or MCP sign-in | not verified | "Service users/agents" appear on the pricing page with no number or description | [ZT1] |
| Bot protection or CAPTCHA | not verified | Not found | [ZT2] |
| Rate limiting | not verified | Not found (management API request quotas exist on cloud) | [ZT9] |
| Lockout after failed attempts | yes | Lockout settings cap password and OTP attempts | [ZT8] |
| Suspicious-device or location checks | not verified | Not found | [ZT2] |
| SOC 2 | yes | "AICPA SOC2 Type II" badge on pricing page | [ZT1] |
| ISO 27001 | yes | "ISO 27001 certified" badge | [ZT1] |
| HIPAA | not verified | Not found | [ZT1] |
| GDPR tooling and data residency | yes | Cloud regions EU, US, Switzerland, Australia; GDPR badge | [ZT1][ZT3] |
| Admin dashboard | yes | Console | [ZT3] |
| User management screens | yes | Console | [ZT3] |
| Analytics | not verified | Not found | [ZT2] |
| Separate dev and prod environments | partial | Free tier has 1 instance; multiple instances stated only as "1" on Free | [ZT9] |
| Several projects or apps per account | yes | Projects and applications in the structure | [ZT6] |
| A self-hosting option | yes | AGPL-3.0, or Enterprise self-hosted | [ZT4][ZT1] |
| A published uptime commitment | paid | Pro: 99.5% (add-on) per detail page, but main page also prints 99.95%, unexplained; Enterprise up to 99.99% | [ZT1][ZT9] |
| Billing, waitlists, feature flags | no (not documented) | Not found | [ZT2] |
| Anything else charged for | paid | Custom domain, extended support $999, custom compliance, custom contract | [ZT9] |

### Pricing (cloud) [ZT1][ZT9]
- Unit: Daily Active Users (DAU). Free $0: 100 DAU, unlimited users and organisations, 3 external IdPs, 1 instance, 5,000 management API requests, 1 administrator, audit trail 1 day, logs 30 minutes, data residency choice, no SLA or support stated.
- Pro from $100/month: 25,000 DAU included, 3 IdPs, 500,000 API requests, 3 administrators, audit trail 2 weeks, 1 custom domain, support 24/7 with 48-hour target.
- Pro overage, per unit: extra DAU $50, extra IdP $100, extra 500k API requests $100, extra administrator $20; the page does not say how many units one charge covers. Example on the page: 10,000 DAU is $100/month.
- Pro add-ons: extra custom domain $50, extended support and SLA $999 (1-hour response target, 99.5% uptime).
- Enterprise (cloud or self-hosted): custom price; unlimited DAU; support target as low as 30 minutes; up to 99.99% uptime; Technical Account Manager; commercial licence; custom contract; custom compliance add-on; admin SSO optional.
- Held back from free: longer audit history, custom domain, SLA, support, extra administrators; no feature-gated enterprise edition is listed in the repository's licensing file [ZT4][ZT16]. Which plans include SCIM, SAML and branding could not be read: the comparison table's tick marks were blank in the text I received [ZT9].
- Self-hosted open source: free under AGPL-3.0; a commercial licence is offered for those who do not want AGPL obligations; professional support for self-hosted by contacting the vendor [ZT16][ZT3].

### What it is known for
- "Identity Infrastructure for Developers": multi-factor (OTP, U2F, passkeys), SSO (OIDC, SAML, OAuth2), first-class multi-tenancy with branding, audit trail of all events, Actions [ZT2].
- Sets it apart in this set: organisations are built into every account, an event-sourced audit trail, per-organisation delegation to a customer's own admin, and SOC 2 Type II plus ISO 27001 [ZT2][ZT6][ZT1].

### Weak points you can evidence
- SCIM server is "Preview" and has no group support [ZT11].
- Passkeys are tied to the domain; Hosted Login V2 cannot set up passkeys in the console when the login runs on a different domain [ZT8].
- Free plan limited to 100 DAU and 3 external identity providers; extra IdPs cost $100 each [ZT1][ZT9].
- Apps cannot be imported with their old client IDs or secrets [ZT15].
- Uptime figure on the pricing page conflicts (99.5% vs 99.95%) [ZT1].
- The newer login/SDK path ("next") is alpha; docs show Actions v2 replacing the earlier embedded Actions model [ZT14][ZT12].
- No Swift or Android quickstart found [ZT13].

### Sources (read 14 Nov 2026)
[ZT1] https://zitadel.com/pricing · [ZT2] https://zitadel.com/docs · [ZT3] https://github.com/zitadel/zitadel · [ZT4] https://github.com/zitadel/zitadel/blob/main/LICENSING.md · [ZT5] https://zitadel.com/docs/guides/manage/user/reg-create-user · [ZT6] https://zitadel.com/docs/concepts/features/selfservice · [ZT7] https://zitadel.com/docs/guides/integrate/login-ui/mfa (search summary) · [ZT8] https://zitadel.com/docs/guides/manage/console/default-settings and https://zitadel.com/docs/guides/integrate/login/hosted-login (search summary) · [ZT9] https://zitadel.com/pricing/detail · [ZT10] https://zitadel.com/docs/guides/integrate/login/oidc/login-users · [ZT11] https://zitadel.com/docs/apis/scim2 and https://zitadel.com/docs/guides/manage/user/scim2 (search summary; pages indexed long ago) · [ZT12] https://zitadel.com/docs/guides/solution-scenarios/domain-discovery, https://zitadel.com/docs/guides/integrate/actions/webhook-site-setup (search summary) · [ZT13] https://zitadel.com/docs/sdk-examples/introduction and https://zitadel.com/docs/examples/introduction (search summary) · [ZT14] https://zitadel.com/next (search summary) · [ZT15] https://zitadel.com/docs/guides/migrate/introduction · [ZT16] LICENSING.md as [ZT4]

**Gap:** the trust-centre page (trust.zitadel.com) returned only a heading, so certifications rest on the pricing-page badges.

---

## 6. Ory (Kratos, Hydra and Ory Network)

**What it is:** a set of separate identity components sold to developers and enterprises: Kratos (users, login, registration, MFA), Hydra (OAuth 2.0 and OpenID Connect server), Keto (permissions), Oathkeeper (gateway), Polis (SAML and directory sync, formerly BoxyHQ Jackson), Elements (UI components) [OR1][OR3][OR4][OR9]. Both hosted (Ory Network) and self-hosted. Kratos and Hydra are Apache-2.0 [OR3][OR4].
**State:** active; changelog shows v26.4.2 released 15 Oct 2026 [OR10]. Ory acquired BoxyHQ and renamed its SSO product Ory Polis (announcement dated 29 May 2025) [OR10]. The repository releases page I read showed v26.2.0 as latest (20 Mar) and was truncated, so I used the changelog for currency.

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Password method with email and/or username | [OR5][OR1] |
| Magic link | partial | "link" method documented for account recovery; sign-in magic link listed in Kratos repo description ("Magic Link") | [OR5][OR3] |
| Email one-time code | yes | `code` method (first or second factor, not both at once) | [OR5][OR6] |
| SMS one-time code | yes | `code` over SMS; pricing lists passwordless SMS codes on all Network plans | [OR5][OR1] |
| Passkeys (WebAuthn) | yes | Dedicated passkey strategy, conditional UI, off by default; not compatible with older WebAuthn registrations | [OR7] |
| Social sign-in | yes | OIDC method; "unlimited social and custom social connections" on all Network plans; built-in provider count not verified | [OR5][OR1] |
| Any OpenID Connect provider by configuration | yes | `oidc` method "(OpenID Connect, OAuth2, Social Sign In)" | [OR5] |
| Any OAuth 2 provider by configuration | yes | Same | [OR5] |
| SAML single sign-on | paid | Polis; Network Enterprise; self-hosted open source Polis bridges SAML; Kratos org SAML is an enterprise-license feature | [OR8][OR1][OR3] |
| Username sign-in | yes | "email or/and username and password" | [OR5] |
| Anonymous or guest users | not verified | Not found | [OR5] |
| Web3 wallet sign-in | not verified | Not found | [OR5] |
| Authenticator app codes (TOTP) | yes | Second factor | [OR6] |
| SMS codes (second factor) | yes | Second factor | [OR6] |
| Backup codes | yes | "Lookup secrets" | [OR6] |
| Passkey or security key as second factor | yes | WebAuthn (FIDO2/YubiKey) as second factor; passkey login itself is not a second factor | [OR6] |
| Step-up or re-verification | yes | Dynamic MFA at the point of a sensitive operation; `aal2`; login flow with `refresh` | [OR6][OR11] |
| Email verification | yes | Verification flow | [OR5] |
| Password reset | yes | Account recovery flow | [OR5] |
| Breached-password check | yes | "breached-password detection" on all Network plans | [OR1] |
| Linking several sign-in methods to one account | yes | Account linking on all Network plans; link/unlink social in settings | [OR1][OR5] |
| User profile screens | yes | User Settings flow; prebuilt account pages on Network | [OR5][OR3] |
| Self-service account deletion | not verified | Not found | [OR5] |
| Several email addresses per user | not verified | Recovery addresses exist; multiple login emails not verified | [OR5] |
| List and revoke devices or sessions | partial | Session carries a `devices` array; admin sessions API exists (release notes mention `GET /admin/sessions`); self-service list screen not verified | [OR11][OR12] |
| Configurable session lifetime | yes | "custom session duration" on all Network plans | [OR1] |
| Several signed-in accounts at once | not verified | Not found | [OR11] |
| Custom claims or token templates | yes | "Session to JWT" (tokenizer) and "JWT sessions" listed; Oathkeeper alternative | [OR11][OR1] |
| Impersonation by an admin | not verified | Not found | [OR1] |
| Organisations or tenants | paid | B2B organisations on Growth (max 3) and above; self-hosted: Enterprise License; community version single-tenant only | [OR1][OR8] |
| Built-in roles | not verified | Permissions service (Zanzibar-style, Keto) priced per check; fixed roles not read | [OR1] |
| Custom roles and permissions | partial | Permissions API (Ory Permission Language) | [OR3][OR1] |
| Invitations | not verified | Not found | [OR1] |
| Verified domains and automatic joining | partial | Organisation domains: sign-ups with a matching email domain must use the organisation's SSO; auto-join not documented | [OR8] |
| Per-organisation single sign-on | paid | Multiple OIDC or SAML connections per organisation; Growth: OIDC only; SAML Enterprise | [OR8][OR1] |
| SCIM or directory sync | paid | Enterprise (Network) and Enterprise License (self-hosted); Entra ID, Google Workspace, Okta guides | [OR1][OR8][OR3] |
| Self-service admin portal for IT staff | paid | Onboarding portal links with `enable_sso`/`enable_scim` | [OR8] |
| Audit logs | not verified | Analytics history 24 h to 90 days and an "event firehose" (Enterprise) listed; audit log feature not named | [OR1] |
| Ready-made interface components | yes | Ory Elements; prebuilt login, registration and account pages on Network | [OR2][OR3] |
| Hosted sign-in pages | yes | Prebuilt pages on Network; themeable | [OR3][OR1] |
| Theming | yes | "themeable pages, bring-your-own UI" | [OR1] |
| Translations | yes | i18n on all Network plans | [OR1] |
| Framework SDKs | partial | Examples: Next.js, React, React Native, Express, Vue, Flutter; community: Svelte, Quarkus. Remix, TanStack Start, Nuxt, Astro, Expo (React Native examples exist), native iOS, native Android: not listed | [OR2] |
| Backend SDKs | partial | Examples in Go, PHP, Django, Flask, .NET, ASP.NET Core, Node; full SDK list not read | [OR2] |
| Database or backend integrations | partial | Hydra: PostgreSQL, MySQL, CockroachDB. Convex, Supabase, Firebase: not found | [OR4] |
| Webhooks | yes | "actions and webhooks" on all Network plans | [OR1] |
| Management API | yes | Admin APIs | [OR3] |
| Command-line tool | yes | Ory CLI (named in Kratos repo and passkey docs) | [OR3][OR7] |
| User import and migration | yes | "user import and bulk import" on all Network plans | [OR1] |
| Test or development mode | partial | Developer plan: 2 development environments | [OR1] |
| API keys for end users | partial | "API key deployment" listed; end-user API keys not verified | [OR1] |
| Machine-to-machine tokens | yes | OAuth2 client credentials, charged per M2M token | [OR1] |
| Acting as an OIDC or OAuth provider | yes | Hydra, OpenID Certified (Basic, Implicit, Hybrid, Config Publishing, Dynamic) | [OR4] |
| AI agents or MCP sign-in | not verified | A banner on the quickstart page advertises "Ory Agent Security"; no docs read | [OR2] |
| Bot protection or CAPTCHA | paid | Managed captcha on Enterprise; captchas in the self-hosted Enterprise License | [OR1][OR3] |
| Rate limiting | yes | IP throttling and DoS protection on all Network plans; flexible rate limits Enterprise | [OR1] |
| Lockout after failed attempts | partial | "brute-force" protection on all Network plans; specifics not read | [OR1] |
| Suspicious-device or location checks | partial | Credential-stuffing protection; location/device checks not verified | [OR1] |
| SOC 2 | yes | Pricing row "Compliance Certifications (ISO, SOC2)": yes on all four Network plans | [OR1] |
| ISO 27001 | yes | Same row | [OR1] |
| HIPAA | not verified | Not mentioned on pricing page | [OR1] |
| GDPR tooling and data residency | paid | Region selection for PII and EU storage from Production plan up | [OR1] |
| Admin dashboard | yes | Admin UI / Ory Console (all plans) | [OR1] |
| User management screens | yes | Admin UI | [OR1] |
| Analytics | yes | Live analytics; history 24 h Developer, 7 days Production, 30 days Growth, 90 days Enterprise | [OR1] |
| Separate dev and prod environments | yes | Developer 0/0/2 (prod/staging/dev), Production 1/3/5, Growth 2/5/20 | [OR1] |
| Several projects or apps per account | yes | Multiple projects/environments per workspace | [OR1] |
| A self-hosting option | yes | Open source or Enterprise License | [OR1] |
| A published uptime commitment | paid | 99.99% on Enterprise only; none on other plans | [OR1] |
| Billing, waitlists, feature flags | no (not documented) | Not found | [OR1] |
| Anything else charged for | paid | Permission checks, M2M tokens, CVE-patch licence, enterprise licence | [OR1] |

### Pricing [OR1]
- Ory Network (hosted), units: active daily users (aDAU, monthly sum of daily active users divided by days in the month), M2M tokens, permission checks. No per-organisation or per-connection pricing.
- Developer: free; 1 member; 2 development environments; community support; usage not offered.
- Production: $770/year; $21 monthly credit; $0.14 per aDAU; $0.007 per M2M token; $0.00009 per permission check; 1 production, 3 staging, 5 dev environments; 1 custom domain; region selection; analytics 7 days; community support; no SLA.
- Growth: $9,350/year; $255 monthly credit; $0.12 per aDAU; $0.006 per M2M token; $0.000085 per permission check; 2/5/20 environments; B2B organisations (max 3), B2B SSO OIDC only; analytics 30 days; standard support.
- Enterprise: custom; committed-usage discounts; 99.99% uptime SLA; analytics 90 days; one-click SAML SSO, SCIM, directory sync, unlimited organisations, multi-brand, multi-region failover, managed captcha, FedCM, event firehose, full-text search API, Console SSO, flexible rate limits, verifiable credentials.
- Self-hosted: Open Source (free; no CVE patching, no support); Continuous Security License (custom quote; CVE patching with SLAs, SBOM, CBOM and AIBOM; no 24/7 support); Enterprise License (custom quote; 24/7 SLA support, production Helm charts, GUI control plane, Kratos B2B organisations, captcha, FedCM, advanced identity search, Hydra stateless JWT tokens, token exchange, ROPC, Polis identity federation, Keto optimised checks, purpose-based data retention).
- Held back from open source: B2B organisations, SAML (in Kratos), SCIM, captchas, token exchange, stateless JWT tokens, Helm charts, CVE patches and support [OR1][OR3].

### What it is known for
- Composable, API-first components; OpenID Certified OAuth/OIDC server (Hydra); permissions as a service; usage-based pricing per active daily user [OR1][OR4].
- Sets it apart in this set: a separate, certified OAuth2 server and a Zanzibar-style permissions service, priced per M2M token and per permission check [OR1][OR4].

### Weak points you can evidence
- Organisations, SAML, SCIM and captcha sit behind Growth/Enterprise or the enterprise licence; community version is single-tenant only [OR8][OR3].
- Growth plan SSO is OIDC only; Production has no organisations [OR1].
- Passkey strategy not backward compatible with earlier WebAuthn registrations; no attestation enforcement; changing relying-party ID breaks logins [OR7].
- Release notes list repeated breaking changes (v25.4.0: several API behaviour changes plus a "known regression"; v1.3.0 deprecates the SMS `via` parameter) [OR13].
- No uptime SLA below Enterprise; support below Growth is community only [OR1].
- Docs page for MFA has the Email link pointing at the SMS URL (typo) [OR6].

### Sources (read 14 Nov 2026)
[OR1] https://www.ory.com/pricing · [OR2] https://www.ory.com/docs/getting-started/overview · [OR3] https://github.com/ory/kratos · [OR4] https://github.com/ory/hydra · [OR5] https://www.ory.com/docs/kratos/self-service · [OR6] https://www.ory.com/docs/kratos/mfa/overview · [OR7] https://www.ory.com/docs/kratos/passwordless/passkeys · [OR8] https://www.ory.com/docs/kratos/organizations (search summary; page not fetched) · [OR9] https://github.com/ory/polis (search summary) · [OR10] https://github.com/orgs/ory/discussions/135 and https://changelog.ory.com/announcements/ory-hydra-ory-kratos-ory-keto-ory-oathkeeper-ory-polis-ory-elements-v26-4-2-released (search summary) · [OR11] https://www.ory.com/docs/kratos/session-management/overview · [OR12] https://github.com/ory/kratos/releases · [OR13] https://github.com/ory/kratos/releases (first 100,000 of 126,467 characters)

---

## 7. Logto

**What it is:** an identity and access management product for apps and SaaS (sign-in, MFA, enterprise SSO, organisations, role-based access control, console), sold to developers and B2B software teams; hosted (Logto Cloud) and self-hosted (Logto OSS), MPL-2.0 licence [LG3][LG2].
**State:** active (docs show current features including an MCP server and AI-agent guides) [LG2][LG5].

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Identifier-first sign-in with password or code; password policy | [LG6][LG1] |
| Magic link | yes | "Magic link (One-time token)"; email magic links on all plans | [LG1][LG2] |
| Email one-time code | yes | Verification-code sign-in; email connector | [LG6][LG1] |
| SMS one-time code | yes | SMS connector, SMS passwordless on all plans | [LG1][LG5] |
| Passkeys (WebAuthn) | paid | Passkey sign-in from Pro up (not Free) | [LG1][LG6] |
| Social sign-in | partial | Free plan: 3 connectors; Pro unlimited. Count of built-in providers not verified; page names Google, Facebook, Apple, Microsoft Azure AD, GitHub, Discord and "and more". README also names Google One Tap | [LG1][LG7][LG3] |
| Any OpenID Connect provider by configuration | yes | Generic OIDC connector | [LG7] |
| Any OAuth 2 provider by configuration | yes | Generic OAuth 2.0 connector | [LG7] |
| SAML single sign-on | paid | Enterprise SSO (SAML and OIDC) add-on $48 per connector; also SAML apps (Logto as IdP) $96 each on Pro | [LG1] |
| Username sign-in | yes | Email, phone and username identifiers | [LG6] |
| Anonymous or guest users | not verified | Not found | [LG6] |
| Web3 wallet sign-in | not verified | No wallet connector on social connectors page | [LG7] |
| Authenticator app codes (TOTP) | paid | MFA add-on $48 (all factors) | [LG8][LG1] |
| SMS codes (second factor) | paid | MFA add-on | [LG8][LG1] |
| Backup codes | paid | MFA add-on | [LG8][LG1] |
| Passkey or security key as second factor | paid | MFA add-on | [LG8][LG1] |
| Step-up or re-verification | yes | "step-up verification" on all plans | [LG1] |
| Email verification | yes | Verification-code flow | [LG6] |
| Password reset | yes | "Reset password" docs page | [LG6] |
| Breached-password check | not verified | Password policy documented; breach check not found | [LG9] |
| Linking several sign-in methods to one account | partial | Users can view and update social accounts in Account Center; automatic linking rules not read | [LG10] |
| User profile screens | yes | Account Center: profile, email, phone, username, password, MFA, social accounts, sessions, authorised apps | [LG10] |
| Self-service account deletion | partial | Account API supports delete; prebuilt Account Center does not list it | [LG10] |
| Several email addresses per user | not verified | Not mentioned | [LG10] |
| List and revoke devices or sessions | partial | "sessions" in Account Center; whether individual revoke exists not stated | [LG10] |
| Configurable session lifetime | not verified | Not found on pages read | [LG9] |
| Several signed-in accounts at once | not verified | Not found | [LG2] |
| Custom claims or token templates | paid | Custom token claims on Pro and above | [LG1] |
| Impersonation by an admin | paid | User impersonation on Pro and above | [LG1] |
| Organisations or tenants | paid | Organizations add-on $48; unlimited organisations, org roles, invitations via API, org MFA, JIT provisioning; not on Free | [LG1] |
| Built-in roles | paid | RBAC add-on $32 (user roles and M2M roles); organisation templates | [LG1][LG2] |
| Custom roles and permissions | paid | RBAC add-on | [LG1] |
| Invitations | paid | Organizations add-on: invitations via the Management API | [LG1] |
| Verified domains and automatic joining | partial | Just-in-time provisioning by email domain or by SSO connector | [LG11] |
| Per-organisation single sign-on | paid | Enterprise SSO connectors per organisation (JIT SSO connectors API) | [LG1][LG11] |
| SCIM or directory sync | no | No SCIM or directory sync docs found; JIT only | [LG11] |
| Self-service admin portal for IT staff | not verified | Not found | [LG11] |
| Audit logs | yes | Retention 3 days Free, 14 days Pro | [LG1] |
| Ready-made interface components | partial | Prebuilt sign-in experience and Account Center; "Bring your own UI" is Pro+ | [LG1][LG10] |
| Hosted sign-in pages | yes | Prebuilt sign-in experience | [LG1] |
| Theming | yes | Custom CSS, logo, favicon, dark mode on all plans | [LG1] |
| Translations | yes | Localisation on all plans | [LG1] |
| Framework SDKs | yes | 36 quick starts. Web: Angular, React, Vue, Vanilla JS, Next.js (Pages and App Router), Auth.js, Nuxt, SvelteKit, Chrome extension, Blazor, Webflow, WordPress. Mobile: Android, iOS, Flutter, FlutterFlow, Capacitor, Expo (React Native). Remix, TanStack Start, Astro: not listed | [LG12] |
| Backend SDKs | yes | Express, Passport.js, Go, Java Spring Boot, Python, PHP, Ruby, .NET | [LG12] |
| Database or backend integrations | partial | Supabase and Hasura quick starts; Postgres is the store; Convex, Firebase: not listed | [LG12][LG3] |
| Webhooks | yes | 1 on Free, 10 on Pro | [LG1] |
| Management API | yes | Management, Experience and Account APIs | [LG2] |
| Command-line tool | partial | README mentions CLI tools as a supported scenario; a Logto CLI not verified | [LG3] |
| User import and migration | not verified | Migration support is an Enterprise service; import API not found | [LG1] |
| Test or development mode | yes | Cloud dev tenant "has all features for testing" | [LG2] |
| API keys for end users | partial | Personal access tokens on Pro and above | [LG1] |
| Machine-to-machine tokens | yes | M2M apps (1 on Free; $8 each extra on Pro); quick start | [LG1][LG12] |
| Acting as an OIDC or OAuth provider | yes | Third-party app (Logto as IdP) guides; OIDC, OAuth 2.1 and SAML supported | [LG3][LG12] |
| AI agents or MCP sign-in | yes | "Add auth to an MCP server", "Enable third-party AI agent access", Logto MCP server | [LG5] |
| Bot protection or CAPTCHA | paid | Advanced security bundle $48: CAPTCHA (reCAPTCHA, Turnstile), blocklist, lockout, disposable-email blocking | [LG1][LG9] |
| Rate limiting | partial | Send-rate limit per recipient; "CSRF and DoS protection" on all plans | [LG9][LG1] |
| Lockout after failed attempts | paid | Identifier lockout (advanced security bundle) | [LG9][LG1] |
| Suspicious-device or location checks | not verified | Not found | [LG9] |
| SOC 2 | partial | "Security and privacy standards (SOC 2 cited)" listed for all plans; SOC 2 report not on Free | [LG1] |
| ISO 27001 | not verified | Not named | [LG1] |
| HIPAA | paid | HIPAA/BAA on Enterprise only | [LG1] |
| GDPR tooling and data residency | paid | Custom data region on Enterprise | [LG1] |
| Admin dashboard | yes | Logto Console | [LG2] |
| User management screens | yes | Console | [LG2] |
| Analytics | not verified | Not found | [LG2] |
| Separate dev and prod environments | yes | Dev tenant plus production tenant; each tenant billed separately | [LG1][LG2] |
| Several projects or apps per account | partial | Apps per tenant: 3 Free, unlimited Pro; separate user pools need separate tenants from $24 each | [LG1] |
| A self-hosting option | yes | Docker Compose, Node.js with PostgreSQL | [LG3] |
| A published uptime commitment | paid | SLA on Enterprise only | [LG1] |
| Billing, waitlists, feature flags | no (not documented) | Not found | [LG1] |
| Anything else charged for | paid | Console SSO $128 per connector, extra tokens, extra M2M apps, extra members, extra API resources, third-party apps $8, custom domains | [LG1] |

### Pricing (Logto Cloud) [LG1]
- Unit: access tokens per tenant (ID and refresh tokens not counted), not monthly active users. Enterprise SSO is billed per connector; Organizations is a flat add-on with no per-organisation charge.
- Free $0: MAU capped at 50,000; 50,000 tokens; 3 apps; 1 M2M app; 3 social connectors; 1 webhook; 3 days audit logs; 1 tenant member; 1 custom domain; no add-ons.
- Pro from $24/month: unlimited MAU (fair use); 50,000 tokens then $0.08 per 100; M2M app $8 each extra; webhooks 10; audit logs 14 days; extra member $8; custom domains $48 per bundle of up to 10; API resources 3 included then $4 each. Email support, 48-hour response.
- Add-ons on Pro: RBAC $32; Organizations $48; MFA $48; Enterprise SSO $48 per connector; Advanced security $48; third-party OAuth/OIDC app $8 each; SAML app $96 each; Console SSO $128 per connector.
- Pro and up features: passkey sign-in, collect user profile, hide Logto branding, bring your own UI, custom token claims, user impersonation, personal access tokens.
- Enterprise: contact sales; custom quotas and data region, Private Cloud, SLA, premium support, migration support, HIPAA/BAA, solution engineer.
- Free on all plans: sign-in, password, passwordless email/SMS, magic links, account center, custom CSS, dark mode, localisation, suspend users, invitation-only sign-up, step-up verification, password policy, key rotation, back-channel logout.
- Self-hosted OSS: free; Cloud-only features: multiple tenants, collaborator invitations, console MFA, Protected App, built-in email service, IdP-initiated SSO, bring-your-own-UI (in OSS you fork), branding removal; SAML apps limited to 3 in OSS. A licence can unlock collaborator invitations, mandatory console MFA, bring your UI, branding removal and unlimited SAML apps on a self-hosted instance [LG13].

### What it is known for
- Docs lead with: sign-in/sign-up, passkeys, enterprise SSO, MFA, step-up, magic link, organisations, RBAC, custom tokens, Actions, impersonation, webhooks, audit logs, MCP server [LG2].
- README: "SDKs for 30+ frameworks", OIDC, OAuth 2.1 and SAML, multi-tenancy [LG3].
- Sets it apart in this set: the add-on pricing model (each capability is a separate flat fee) and the widest list of ready quick starts including WordPress, Webflow and FlutterFlow [LG1][LG12].

### Weak points you can evidence
- No SCIM or directory sync found; only JIT provisioning [LG11].
- Core security features cost extra: MFA, RBAC, organisations, lockout and CAPTCHA are paid add-ons on Cloud [LG1].
- The self-hosted edition lacks multi-tenancy, IdP-initiated SSO and the built-in email service; "Powered by Logto" cannot be removed without a licence; SAML apps limited to 3 [LG13].
- Free plan: passkeys, impersonation and custom token claims not available [LG1].
- Account Center does not list account deletion [LG10].

### Sources (read 14 Nov 2026)
[LG1] https://logto.io/pricing · [LG2] https://docs.logto.io/ · [LG3] https://github.com/logto-io/logto · [LG5] https://docs.logto.io/llms.txt · [LG6] https://docs.logto.io/end-user-flows/sign-up-and-sign-in · [LG7] https://docs.logto.io/connectors/social-connectors · [LG8] https://docs.logto.io/end-user-flows/mfa · [LG9] https://docs.logto.io/security · [LG10] https://docs.logto.io/end-user-flows/account-settings · [LG11] https://docs.logto.io/organizations/just-in-time-provisioning and https://logto.io/products/enterprise-sso (search summary; some pages old) · [LG12] https://docs.logto.io/quick-starts · [LG13] https://docs.logto.io/logto-oss

**Gap:** the pricing page's tick marks were lost, so some "Pro and up" entries come from "-" markers on the Free column; the Secret Vault row had no readable plan values.

---

## 8. SuperTokens

**What it is:** an authentication system made of a Java core service plus frontend and backend SDKs (sign-in recipes, sessions, MFA, multi-tenancy), sold to developers and B2B software teams; hosted (managed cloud) and self-hosted. Apache-2.0 for most of the core repository; the `ee/` folder is under a separate seat-based enterprise licence [ST3][ST4].
**State:** the pricing page marks the OAuth 2.0 provider (unified login), machine-to-machine and Attack Protection Suite as "New"; the Attack Protection Suite docs say "in beta" [ST1][ST9]. The repository page I read showed a licence footer "© 2020-2023" and no release information [ST3].

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Recipe with username, phone/password variants, password hashing, reset | [ST2][ST1] |
| Magic link | yes | Passwordless recipe | [ST5] |
| Email one-time code | yes | Passwordless OTP by email | [ST5] |
| SMS one-time code | yes | OTP by SMS; the page does not say which SMS provider (you configure delivery) | [ST5][ST2] |
| Passkeys (WebAuthn) | yes | "Passkey Authentication" recipe | [ST2] |
| Social sign-in | yes | Built-in providers page exists (list could not be read; page returned 404 at the address I tried); pricing page names Google, GitHub, Facebook, custom | [ST2][ST1] |
| Any OpenID Connect provider by configuration | yes | "Custom providers" in social recipe | [ST2] |
| Any OAuth 2 provider by configuration | yes | Same | [ST2] |
| SAML single sign-on | yes | "SAML" under multi-tenancy and enterprise login (a "Legacy SAML" page also exists) | [ST2] |
| Username sign-in | yes | "Implement username login" | [ST2] |
| Anonymous or guest users | yes | "Implement anonymous sessions" | [ST2] |
| Web3 wallet sign-in | not verified | Not in docs map | [ST2] |
| Authenticator app codes (TOTP) | paid | MFA add-on $0.01 per MAU, $100/month minimum | [ST2][ST1] |
| SMS codes (second factor) | paid | MFA add-on; OTP as MFA factor | [ST2][ST1] |
| Backup codes | paid | "Implement recovery codes" (MFA add-on) | [ST2][ST1] |
| Passkey or security key as second factor | paid | "Passkeys as an MFA Factor" (MFA add-on) | [ST2][ST1] |
| Step-up or re-verification | paid | "Implement step-up authentication" under MFA | [ST2][ST1] |
| Email verification | yes | Included in base plan | [ST1][ST2] |
| Password reset | yes | Forgot-password flow in base plan | [ST1] |
| Breached-password check | partial | In the Attack Protection Suite (beta, contact sales) | [ST9][ST1] |
| Linking several sign-in methods to one account | paid | Account linking add-on $0.005 per MAU, $100/month minimum | [ST1][ST2] |
| User profile screens | partial | "Profile Management" page and a profile plugin; prebuilt profile screen not verified | [ST2] |
| Self-service account deletion | not verified | Not in docs map | [ST2] |
| Several email addresses per user | partial | Account linking links login methods across emails; separate multiple-email feature not verified | [ST2] |
| List and revoke devices or sessions | partial | "Session Invalidation" and session APIs; a user-facing device list not verified | [ST2] |
| Configurable session lifetime | not verified | Session management pages exist; lifetime values not read | [ST2] |
| Several signed-in accounts at once | not verified | Not in docs map | [ST2] |
| Custom claims or token templates | yes | Session data and "Claims validation"; custom claims in OAuth tokens | [ST2] |
| Impersonation by an admin | yes | "Implement user impersonation" | [ST2] |
| Organisations or tenants | paid | Multi-tenancy / organisations add-on, price not shown ("See pricing") | [ST1][ST2] |
| Built-in roles | yes | RBAC in base plan; "User roles" docs | [ST1][ST2] |
| Custom roles and permissions | yes | Role management actions | [ST2] |
| Invitations | partial | "Implement invite link based sign up" (passwordless) | [ST2] |
| Verified domains and automatic joining | partial | "Tenant discovery" and common-domain/subdomain login; verified-domain auto-join not verified | [ST2] |
| Per-organisation single sign-on | paid | Tenants with enterprise (SAML/OIDC) login; multi-tenancy add-on | [ST2][ST1] |
| SCIM or directory sync | not verified | Not in docs map | [ST2] |
| Self-service admin portal for IT staff | not verified | Not in docs map | [ST2] |
| Audit logs | not verified | Not in docs map | [ST2] |
| Ready-made interface components | yes | Prebuilt UI for React, Angular, Vue | [ST6] |
| Hosted sign-in pages | partial | Prebuilt UI runs inside your app; OAuth2 "unified login" gives a shared login across domains (contact sales) | [ST6][ST1] |
| Theming | yes | Colours, CSS, shadow DOM | [ST2] |
| Translations | yes | Prebuilt UI translations | [ST2] |
| Framework SDKs | partial | Prebuilt UI: React, Angular, Vue. Custom UI web (`supertokens-web-js`), React Native, Android, iOS, Flutter. Next.js not on the quickstart page. Remix, TanStack Start, Svelte, Astro: not listed | [ST6] |
| Backend SDKs | partial | Node.js (Express, Hapi, Fastify, Koa, LoopBack), Python (FastAPI, Flask, Django), Go (net/http, Gin, Chi, Mux); "For other languages, create a separate authentication service" | [ST6] |
| Database or backend integrations | partial | Core runs on its own database (MySQL to PostgreSQL migration page); Convex, Supabase, Firebase not listed | [ST2] |
| Webhooks | not verified | Overrides/hooks in code only | [ST2] |
| Management API | yes | Core driver interface (CDI) with recipe endpoints | [ST2] |
| Command-line tool | partial | Core CLI under core settings; not a developer CLI | [ST2] |
| User import and migration | yes | Account, session and MFA migration guides; Rownd guide | [ST2] |
| Test or development mode | partial | "API Testing" page; production use of `ee/` features requires a licence | [ST2][ST4] |
| API keys for end users | no (not documented) | Not in docs map | [ST2] |
| Machine-to-machine tokens | paid | Client-credentials M2M; contact sales | [ST1][ST2] |
| Acting as an OIDC or OAuth provider | paid | OAuth 2.0 provider / unified login; contact sales | [ST1][ST2] |
| AI agents or MCP sign-in | yes | "MCP Authentication" docs page | [ST2] |
| Bot protection or CAPTCHA | yes | CAPTCHA page; Attack Protection Suite bot detection (beta, contact sales) | [ST2][ST9] |
| Rate limiting | partial | "Rate limit policy" for the core; brute-force in the suite | [ST2][ST9] |
| Lockout after failed attempts | partial | Brute-force protection in the suite (beta) | [ST9] |
| Suspicious-device or location checks | partial | Impossible travel, suspicious IP, new device detection, in the beta suite | [ST9] |
| SOC 2 | yes | In base plan (report linked) | [ST1] |
| ISO 27001 | not verified | Not named | [ST1] |
| HIPAA | not verified | Not named | [ST1] |
| GDPR tooling and data residency | partial | Comparison table says GDPR compliance "Yes"; residency choices not stated | [ST1] |
| Admin dashboard | yes | User management dashboard in base plan; first 3 dashboard users free, then $20 each per month | [ST1][ST2] |
| User management screens | yes | Dashboard | [ST1] |
| Analytics | not verified | Not named | [ST1] |
| Separate dev and prod environments | not verified | Not stated | [ST1] |
| Several projects or apps per account | partial | "Manage apps" under multi-tenancy | [ST2] |
| A self-hosting option | yes | Free, no MAU cap | [ST1] |
| A published uptime commitment | paid | "SLA guarantees: Yes" in comparison table; no percentage; multi-AZ and SLA via sales | [ST1] |
| Billing, waitlists, feature flags | no (not documented) | Not in docs map | [ST2] |
| Anything else charged for | paid | Professional support, implementation help, attack protection suite | [ST1] |

### Pricing [ST1]
- Unit: monthly active user (unique users who log in in a month, including new sign-ups), $0.02 per MAU on Cloud; the free allowance is "under 5K MAU". Self-hosted: free, open source, no MAU cap. The page says the same features are available on both.
- Base plan (both): email/password, social and SSO providers, magic links, SMS/email OTP, username and phone login, email verification and forgot password, sign-in UI, RBAC, user-management dashboard, session management, overrides, SOC 2, community support.
- Add-ons: MFA $0.01/MAU with $100/month minimum; dashboard users first 3 free then $20 per user per month; account linking $0.005/MAU with $100/month minimum; multi-tenancy "see pricing"; unified login (OAuth 2.0 provider), M2M, multi-AZ uptime SLA, Attack Protection Suite, implementation help: contact sales.
- Support: community on free; professional support price not shown (response from 2 hours to 2 days).
- Volume: discounts above 10,000 MAU or more than 5 organisations as customers; custom pricing offered.
- Held back from free: MFA, account linking, multi-tenancy, dashboard seats beyond 3 are add-ons on Cloud. For self-hosting, the `ee/` folder licence requires a paid seat licence for production use ("development and testing" is free) [ST4]; the pages I read do not map which features live in `ee/`.

### What it is known for
- Docs map: recipes for email/password, passwordless, social, passkeys, MCP; multi-tenancy with SAML; MFA with step-up; roles; sessions with impersonation and anonymous sessions; account linking; dashboard; M2M; OAuth 2.0 provider [ST2].
- Sets it apart in this set: per-MAU pricing with a free self-hosted core that has no MAU cap, and sessions built in (blacklisting, impersonation, anonymous) [ST1][ST2].

### Weak points you can evidence
- Attack Protection Suite is "in beta", not on by default, and only for email/password and passwordless recipes [ST9].
- MFA, account linking and multi-tenancy are separate paid add-ons (account linking and MFA have $100/month minimums) [ST1].
- Backend SDKs only for Node.js, Python and Go; other languages need a separate auth service; no Next.js entry on the quickstart page [ST6].
- The `ee/` licence needs a paid seat licence for production, and the repository page does not list which features that covers [ST4][ST3].
- Repository page shows 144 open issues; licence footer "© 2020-2023" [ST3].
- Several prices (multi-tenancy, support, unified login, M2M, suite) are not published [ST1].

### Sources (read 14 Nov 2026)
[ST1] https://supertokens.com/pricing · [ST2] https://supertokens.com/docs/llms.txt (docs map) · [ST3] https://github.com/supertokens/supertokens-core · [ST4] https://github.com/supertokens/supertokens-core/blob/master/ee/LICENSE.md · [ST5] https://supertokens.com/docs/authentication/passwordless/introduction · [ST6] https://supertokens.com/docs/quickstart/introduction · [ST9] https://supertokens.com/docs/additional-verification/attack-protection-suite/introduction

**Gap:** `https://supertokens.com/docs/introduction` and the built-in providers page returned 404 at the addresses tried.

---

## 9. Authentik

**What it is:** a self-hosted identity provider and single sign-on platform, sold to IT and security teams (employees, partners) and to app teams with customer users; self-hosted only, no hosted service ("There is no hosted option at present"); core MIT licence, enterprise code in `authentik/enterprise/` under the "authentik EE License" (source available) [AK1][AK3].
**State:** active; docs version 2026.8 current; OpenID Certified as of 2026.8 (blog dated 30 Sep 2026) [AK2][AK7].

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Identification, password and prompt stages in configurable flows | [AK4] |
| Magic link | partial | Email stage can send a link inside a flow (recovery); a sign-in magic link flow is something you assemble | [AK4] |
| Email one-time code | yes | "Email authenticator setup stage" | [AK4] |
| SMS one-time code | yes | "SMS authenticator setup stage" (as authenticator) | [AK4] |
| Passkeys (WebAuthn) | yes | "WebAuthn / FIDO2 / Passkeys authenticator setup stage" | [AK4] |
| Social sign-in | partial | Social sources named: Apple, Discord, Twitch, Twitter/X, Facebook, GitHub "and many others"; total not stated. Google not named on the page read | [AK5] |
| Any OpenID Connect provider by configuration | yes | OAuth source (generic); OAuth/OIDC sources | [AK5][AK9] |
| Any OAuth 2 provider by configuration | yes | OAuth source | [AK5] |
| SAML single sign-on | yes | SAML as provider and as source; open source | [AK1][AK5] |
| Username sign-in | yes | Identification stage | [AK4] |
| Anonymous or guest users | not verified | Not found | [AK4] |
| Web3 wallet sign-in | not verified | Not found | [AK4] |
| Authenticator app codes (TOTP) | yes | "TOTP authenticator setup stage" | [AK4] |
| SMS codes (second factor) | yes | SMS authenticator | [AK4] |
| Backup codes | yes | "Static authenticator setup stage" (page does not call it backup codes; inferred from name) | [AK4] |
| Passkey or security key as second factor | yes | WebAuthn authenticator stage plus Duo | [AK4] |
| Step-up or re-verification | partial | Flows and "Authenticator validation stage" can be placed per application; a named step-up feature not verified | [AK4][AK2] |
| Email verification | yes | Email stage | [AK4] |
| Password reset | yes | Recovery flows with email stage | [AK4] |
| Breached-password check | yes | Password policy includes Have I Been Pwned check (sends first 5 hash characters); does not work air-gapped | [AK10] |
| Linking several sign-in methods to one account | yes | Sources attach to a user; source stage in flows | [AK4][AK5] |
| User profile screens | yes | User interface with settings | [AK11] |
| Self-service account deletion | partial | "User delete stage" for unenrolment flows; no confirmation by default | [AK11] |
| Several email addresses per user | not verified | Not found | [AK4] |
| List and revoke devices or sessions | yes | User interface Sessions tab; admin session list | [AK11] |
| Configurable session lifetime | partial | User login stage; values not read | [AK11] |
| Several signed-in accounts at once | yes | "Switching between multiple accounts" (open source) | [AK1] |
| Custom claims or token templates | partial | "Custom attributes on users, groups and other objects"; property mappings not read | [AK1] |
| Impersonation by an admin | yes | Admin can impersonate users | [AK2] |
| Organisations or tenants | partial | Brands and groups; no business-customer organisation feature verified | [AK2][AK11] |
| Built-in roles | not verified | Groups and permissions mentioned; role set not read | [AK2] |
| Custom roles and permissions | partial | Groups, policies; fine detail not read | [AK2][AK10] |
| Invitations | yes | "Invitation stage" | [AK4] |
| Verified domains and automatic joining | not verified | Not found | [AK4] |
| Per-organisation single sign-on | partial | Per-application protocol choice; per-customer tenant SSO not verified | [AK2] |
| SCIM or directory sync | yes | SCIM listed in free protocols; directory sync from Active Directory and FreeIPA; OAuth2 auth for SCIM is Enterprise | [AK1][AK5] |
| Self-service admin portal for IT staff | no (not documented) | Admin interface only | [AK2] |
| Audit logs | partial | Events in admin interface; "Enhanced audit logging" is Enterprise | [AK2][AK1] |
| Ready-made interface components | no | Flow-based hosted pages, no embeddable components | [AK2] |
| Hosted sign-in pages | yes | Flow interface | [AK2] |
| Theming | yes | Light/dark; brand customisation | [AK2] |
| Translations | not verified | Not found | [AK2] |
| Framework SDKs | no | Standards-based; no SDK list read (apps use protocols) | [AK2] |
| Backend SDKs | no | Same; an API client exists for the REST API (not read) | [AK2] |
| Database or backend integrations | partial | Runs on its own PostgreSQL; Convex, Supabase, Firebase not listed | [AK3] |
| Webhooks | not verified | Not found | [AK4] |
| Management API | yes | REST API with bearer tokens | [AK12] |
| Command-line tool | not verified | Not found | [AK3] |
| User import and migration | not verified | Not found | [AK3] |
| Test or development mode | not verified | Not found | [AK3] |
| API keys for end users | partial | API tokens; app passwords | [AK12][AK9] |
| Machine-to-machine tokens | yes | Client credentials with app-password tokens, service accounts (free) | [AK9][AK1] |
| Acting as an OIDC or OAuth provider | yes | OIDC and OAuth 2.0: authorisation code, client credentials, implicit, hybrid, device code, refresh, token exchange; Dynamic Client Registration scope; OpenID Certified | [AK9][AK7] |
| AI agents or MCP sign-in | partial | Agent accounts and on-behalf-of token exchange (RFC 8693) in Enterprise / 2026.8; no MCP page found | [AK1][AK9] |
| Bot protection or CAPTCHA | yes | "Captcha stage" | [AK4] |
| Rate limiting | partial | Reputation policy (per identifier and IP) | [AK10] |
| Lockout after failed attempts | partial | Reputation score lowers on failed logins; bind to deny or CAPTCHA; you configure it | [AK10] |
| Suspicious-device or location checks | partial | Policies and Chrome Enterprise device trust (Enterprise); impossible-travel not verified | [AK1][AK10] |
| SOC 2 | not verified | Not claimed on pages found | [AK13] |
| ISO 27001 | not verified | A 2023 post said it was working towards it; no confirmation found | [AK13] |
| HIPAA | not verified | Pricing FAQ says it helps meet HIPAA, no attestation | [AK13] |
| GDPR tooling and data residency | partial | Self-hosted, you choose location; FAQ lists GDPR support | [AK13] |
| Admin dashboard | yes | Admin interface with status and login dashboards | [AK2] |
| User management screens | yes | Admin interface | [AK2] |
| Analytics | partial | Dashboards for system status and logins; CSV report exports are Enterprise | [AK2][AK1] |
| Separate dev and prod environments | no | Your own deployments; Enterprise Plus multi-instance | [AK1] |
| Several projects or apps per account | yes | Applications and providers | [AK2] |
| A self-hosting option | yes | Only mode: Docker Compose, Kubernetes Helm, AWS CloudFormation, DigitalOcean | [AK3][AK1] |
| A published uptime commitment | no | No hosted service; SLAs only on Enterprise Plus, no figures | [AK1] |
| Billing, waitlists, feature flags | no (not documented) | Not found | [AK2] |
| Anything else charged for | paid | Enterprise features and support (below) | [AK1] |

### Pricing [AK1]
- Unit: registered accounts, not monthly active users; a licence fixes a number of workforce and customer accounts at purchase; disabled users and service/agent accounts do not count.
- Open Source: free; community Discord and GitHub only ("No support").
- Enterprise (annual): workforce accounts $5 per user per month; customer accounts $0.02 per user per month; agent and service accounts included; ticket support for subscriptions over $1k.
- Enterprise Plus: from $20,000 a year, by invoice; dedicated support and SLAs, volume discounts, multi-instance, FIPS (the FAQ attributes FIPS to Enterprise; unresolved).
- Held back from free (Enterprise): privileged access management, agent accounts, Google Workspace and Microsoft Entra ID integrations, client-certificate (mTLS) auth, Chrome Enterprise device trust, Shared Signals Framework, password-history checks, enhanced audit logging, scheduled user offboarding, embedding external OAuth/SAML sources, OAuth2 for SCIM, Windows local device login, event maps, CSV exports, RADIUS EAP-TLS; account lockdown (2026.5) is also Enterprise [AK1][AK11].
- Vendor statement: no feature will move from Open Source to Enterprise; some Enterprise features may become open source [AK1].
- Licence key is installed on the same container images, works air-gapped [AK14].

### What it is known for
- "An IdP (Identity Provider) and SSO platform"; flows and stages; OAuth2, SAML, LDAP, SCIM; three interfaces (flow, user, admin) [AK2].
- Free tier includes OIDC, SAML, LDAP, SCIM, RADIUS, Kerberos, proxy, browser RDP/SSH access, OIDC certification, token exchange [AK1].
- Sets it apart in this set: protocol coverage including LDAP, RADIUS and proxy (workforce focus) and a free tier with SCIM and certified OIDC; no hosted option [AK1].

### Weak points you can evidence
- No hosted service; self-hosting only [AK1].
- Free edition: "No support" [AK1].
- Pricing counts total registered accounts, not active users; capacity for workforce and customer accounts cannot be swapped [AK1].
- Enterprise "advanced device compliance" still in development; scheduled user offboarding in preview [AK1][AK11].
- Standalone Have I Been Pwned policy was deprecated and merged into the password policy (2022.11), removed 2023.1 [AK10].
- The shipped password policy covers only the default password-change flow, not enrolment or admin-set passwords; the check needs outbound access [AK10].
- No SDKs or embeddable components found; lockout needs hand-built policy bindings [AK10].

### Sources (read 14 Nov 2026)
[AK1] https://goauthentik.io/pricing/ · [AK2] https://docs.goauthentik.io/ · [AK3] https://github.com/goauthentik/authentik · [AK4] https://docs.goauthentik.io/add-secure-apps/flows-stages/stages/ · [AK5] https://docs.goauthentik.io/users-sources/sources/ · [AK7] https://goauthentik.io/blog/2026-09-30-authentik-is-openid-certified/ (search summary) · [AK9] https://docs.goauthentik.io/add-secure-apps/providers/oauth2/ and .../machine_to_machine/ (search summary) · [AK10] https://docs.goauthentik.io/customize/policies/ and https://docs.goauthentik.io/customize/policies/types/password/ (search summary) · [AK11] https://docs.goauthentik.io/users-sources/user/user-interface/, https://docs.goauthentik.io/releases/2026.8/ (search summary) · [AK12] https://api.goauthentik.io/authentication/ (search summary) · [AK13] search for certifications found no trust page: https://goauthentik.io/pricing/ FAQ (via fetch summary) · [AK14] https://docs.goauthentik.io/enterprise/

**Gap:** the security and add-secure-apps pages returned 404; multi-tenancy "brands" documentation was not read directly.

---

## 10. Hanko

**What it is:** an open-source authentication and user-management system built around passkeys, with web components and an API, sold to developers; hosted (Hanko Cloud, AWS Frankfurt only) and self-hosted; AGPL-3.0 for the backend, MIT for `hanko-elements` and `hanko-frontend-sdk`, commercial non-AGPL licence on request [HK1][HK3]. Also sells a Passkey API and a push-authentication product (Hanko Authenticator) [HK1][HK4].
**State:** active; changelog entries to 1 Oct 2026 [HK6]. README marks organisations, roles and permissions as in progress and iOS, Android, React Native and Flutter SDKs as not started [HK3].

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Passwords, email/username identifiers | [HK3][HK1] |
| Magic link | not verified | Not named; passcodes (codes) are named | [HK3][HK4] |
| Email one-time code | yes | "Passcodes"; optional alphanumeric passcodes (Jan 2026) | [HK3][HK6] |
| SMS one-time code | not verified | No SMS found in changelog or docs map | [HK6][HK4] |
| Passkeys (WebAuthn) | yes | Core feature; Passkey API as separate product | [HK1][HK4] |
| Social sign-in | partial | Guides for Apple, Discord, Facebook, GitHub, Google, LinkedIn, Microsoft (7) plus custom providers; users can connect third-party identities from their profile | [HK4][HK6] |
| Any OpenID Connect provider by configuration | yes | Custom OIDC/OAuth connections (Cloud Console, Sep 2025) | [HK3][HK6] |
| Any OAuth 2 provider by configuration | yes | Same | [HK3][HK6] |
| SAML single sign-on | paid | Self-hosted README: SAML enterprise SSO; Cloud: Pro plan add-on $49/month per connection | [HK3][HK1] |
| Username sign-in | yes | "Email/username identifiers" | [HK3] |
| Anonymous or guest users | not verified | Not found | [HK4] |
| Web3 wallet sign-in | not verified | Not found | [HK4] |
| Authenticator app codes (TOTP) | yes | README: MFA (TOTP, security keys) | [HK3] |
| SMS codes (second factor) | not verified | Not found | [HK6] |
| Backup codes | not verified | Not found | [HK4] |
| Passkey or security key as second factor | yes | "Passkey MFA" docs; security keys | [HK4][HK3] |
| Step-up or re-verification | not verified | Not found; ACR request parameter support added (Dec 2025) | [HK6] |
| Email verification | yes | Email handling and customisation pages | [HK4] |
| Password reset | partial | Passcode-based recovery presumed; page not read | [HK4] |
| Breached-password check | not verified | Not found | [HK4] |
| Linking several sign-in methods to one account | yes | Users connect and manage third-party identities from profile (Dec 2025) | [HK6] |
| User profile screens | yes | `<hanko-profile>` component ("allows users to manage their account"); contents not detailed | [HK7] |
| Self-service account deletion | not verified | Profile component page not read | [HK7] |
| Several email addresses per user | partial | Admin API "emails" endpoints exist; multiple per user not confirmed | [HK4] |
| List and revoke devices or sessions | partial | "Server-side sessions with remote revocation"; Admin API lists and deletes sessions | [HK3][HK4] |
| Configurable session lifetime | yes | Inactivity logout option (Apr 2026); `idle_expires_at` | [HK6] |
| Several signed-in accounts at once | not verified | Not found | [HK4] |
| Custom claims or token templates | yes | Custom claims, JWT templates, user metadata mapped into claims | [HK4][HK6] |
| Impersonation by an admin | not verified | Not found | [HK4] |
| Organisations or tenants | partial | Organisations and roles via the Admin API on Cloud Pro (Oct 2026); README lists them as in progress | [HK6][HK3] |
| Built-in roles | partial | Roles and role bindings in Admin API | [HK4][HK6] |
| Custom roles and permissions | partial | Roles in progress; permissions listed as in progress in README | [HK3][HK4] |
| Invitations | no (not documented) | Pro plan has team member invites (dashboard members, not end-user invitations) | [HK1] |
| Verified domains and automatic joining | not verified | Not found | [HK4] |
| Per-organisation single sign-on | not verified | Not found | [HK4] |
| SCIM or directory sync | not verified | Not found | [HK4] |
| Self-service admin portal for IT staff | no (not documented) | Not found | [HK4] |
| Audit logs | yes | Admin API audit logs; retention longer on Enterprise | [HK4][HK1] |
| Ready-made interface components | yes | `<hanko-auth>`, `<hanko-login>`, `<hanko-registration>`, `<hanko-profile>` web components | [HK7] |
| Hosted sign-in pages | not verified | Components live in your app; custom domain on Cloud | [HK1] |
| Theming | yes | "Customize appearance of Hanko Elements" | [HK4] |
| Translations | yes | i18n guide; Korean, Polish, Dutch added | [HK4][HK6] |
| Framework SDKs | partial | Quickstarts: Next.js, Nuxt, Remix, SvelteKit, Angular, JavaScript, React, Solid, Svelte, Vue; native iOS, Android, React Native, Flutter: not started (FIDO UAF clients for Android and iOS exist for the Authenticator product); TanStack Start, Astro not listed | [HK4][HK3] |
| Backend SDKs | partial | Quickstarts for Go, JavaScript, Java/Spring, Python, Rust (token validation guides) | [HK4] |
| Database or backend integrations | partial | Supabase and Permit.io guides; Hanko Keycloak plugin; Postgres/MySQL store; Convex, Firebase integration not listed (Firebase migration guide) | [HK4] |
| Webhooks | yes | "Using Hanko webhooks" (Pro on Cloud); `user.update.custom_claims` event | [HK4][HK1][HK6] |
| Management API | yes | Admin API (Pro on Cloud) | [HK4][HK1] |
| Command-line tool | not verified | Not found | [HK4] |
| User import and migration | yes | "Import and export users", Firebase migration, Firebase Scrypt and bcrypt `$2b$` hash import | [HK4][HK6] |
| Test or development mode | not verified | Not found | [HK4] |
| API keys for end users | no (not documented) | Not found | [HK4] |
| Machine-to-machine tokens | no (not documented) | Not found | [HK4] |
| Acting as an OIDC or OAuth provider | no (not documented) | OIDC consumer; OIDC ACR parameter only | [HK6] |
| AI agents or MCP sign-in | not verified | Not found | [HK4] |
| Bot protection or CAPTCHA | not verified | Not found | [HK4] |
| Rate limiting | not verified | Config reference page returned 404 | [HK4] |
| Lockout after failed attempts | not verified | Not found | [HK4] |
| Suspicious-device or location checks | partial | Security notification emails (on by default since Jan 2026); device trust | [HK6] |
| SOC 2 | no | Trust centre lists only ISO 27001 ("In progress") and GDPR ("Compliant"); SOC 2 not mentioned | [HK8] |
| ISO 27001 | no | "In progress", not achieved | [HK8] |
| HIPAA | not verified | Not found | [HK1] |
| GDPR tooling and data residency | yes | Cloud in AWS Frankfurt only; DPA states processing in Germany/EEA; GDPR "Compliant" badge | [HK1][HK8][HK9] |
| Admin dashboard | yes | Cloud admin dashboard on Starter | [HK1] |
| User management screens | yes | Cloud Console | [HK1][HK6] |
| Analytics | not verified | Not found | [HK1] |
| Separate dev and prod environments | partial | Projects: 2 Starter, 5 Pro, unlimited Enterprise | [HK1] |
| Several projects or apps per account | yes | Same | [HK1] |
| A self-hosting option | yes | AGPL-3.0 | [HK3] |
| A published uptime commitment | paid | 99.99% on Enterprise; none on Starter or Pro | [HK1] |
| Billing, waitlists, feature flags | no (not documented) | Not found | [HK4] |
| Anything else charged for | paid | Passkey API and Authenticator pricing not stated; private cloud | [HK1] |

### Pricing (Hanko Cloud) [HK1]
- Unit: monthly active user (issued a session token or token validated at `/session` in a month). No user caps enforced; over-limit for more than a month brings an upgrade request.
- Starter free: 10,000 MAU, 2 projects, passkeys/passwords/passwordless, social SSO, MFA, custom domain, admin dashboard, community support.
- Pro $29/month: 10,000 MAU then $0.01 per extra MAU; 5 projects; team member invites, webhooks, Admin API, custom SMTP; SAML SSO as add-on $49/month per connection; support by email and Slack.
- Enterprise: custom, volume discounts; 99.99% uptime SLA, admin-dashboard SSO, longer audit log retention, commercial licence option, private cloud, custom features; priority support.
- Startup plan: 1 million MAU free by application.
- Held back from free: webhooks, Admin API, custom SMTP, SAML, organisations/roles (Pro plan per changelog), SLA, audit retention [HK1][HK6]. Self-hosted core is AGPL-3.0; a commercial licence is available on request [HK3].

### What it is known for
- "Fully open-source authentication and user management system," privacy-first, phishing-resistant methods such as passkeys [HK2].
- Web components (Hanko Elements); European-hosted cloud (Frankfurt); a separate Passkey API for adding passkeys to existing user stores [HK2][HK1].
- Sets it apart in this set: a stand-alone Passkey API and a push-authentication product (FIDO UAF) alongside the main system [HK4][HK1].

### Weak points you can evidence
- Organisations, roles and permissions are "in progress" (README) and first appear in the Oct 2026 changelog as Admin-API-only on Pro; Console support "planned" [HK3][HK6].
- iOS, Android, React Native and Flutter SDKs not started; `<hanko-menu>` component not started [HK3].
- ISO 27001 only "In progress"; no SOC 2 [HK8].
- Cloud runs in one region only (Frankfurt) [HK1].
- SAML is a $49 per connection add-on on Cloud [HK1].
- A SQL-injection risk in audit log queries was fixed in Mar 2026 (security fix noted in changelog) [HK6].
- No SMS, SCIM, API keys, M2M or OAuth-provider role found in the docs map [HK4].

### Sources (read 14 Nov 2026)
[HK1] https://www.hanko.io/pricing · [HK2] https://docs.hanko.io/ · [HK3] https://github.com/teamhanko/hanko · [HK4] https://docs.hanko.io/llms.txt (docs map) · [HK6] https://www.hanko.io/changelog · [HK7] https://docs.hanko.io/guides/hanko-elements · [HK8] https://trust.hanko.io/ · [HK9] https://www.hanko.io/dpa (search summary)

**Gap:** the backend config reference and public roadmap pages returned 404; the profile component's contents were not read.

---

## 11. FusionAuth

**What it is:** a customer identity and access management server (OAuth 2, OpenID Connect, SAML v2, users, tenants, roles, themes, lambdas), sold to developers and mid-to-large companies; self-hosted or FusionAuth Cloud [FA2]. **It is not open source:** the core `fusionauth-app` is proprietary and closed source, with a free "Community" plan; the client libraries, docs, example apps and some libraries are open source (Apache 2.0) [FA7]. It is in this set because it can be self-hosted free.
**State:** active; release 1.70.2 on 9 Nov 2026, 1.70.0 on 28 Oct 2026 added OAuth Token Exchange and Client ID Metadata Documents [FA8].

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| Email and password | yes | Core | [FA2][FA1] |
| Magic link | yes | "Magic links and one-time passwords" since 1.41.0; listed on all plans on pricing page | [FA9][FA1] |
| Email one-time code | yes | Codes by email; MFA by email is paid (Starter+) | [FA9][FA3] |
| SMS one-time code | yes | Codes by text message via Messengers/Twilio; plan for passwordless SMS not stated; SMS as MFA is paid | [FA9][FA3] |
| Passkeys (WebAuthn) | partial | Free with a registered free licence (Licensed Community); cross-platform authenticators need Enterprise | [FA10][FA1] |
| Social sign-in | partial | 12 listed: Apple, Facebook, Google, LinkedIn, Twitter, HYPR, plus Epic Games, Nintendo, Sony, Steam, Twitch, Xbox (these six need a paid plan) | [FA4] |
| Any OpenID Connect provider by configuration | yes | OpenID Connect identity provider | [FA4] |
| Any OAuth 2 provider by configuration | not verified | Only OpenID Connect, SAML v2 and External JWT listed under enterprise providers | [FA4] |
| SAML single sign-on | yes | SAML v2 as provider and as service provider; IdP-initiated login needs a paid plan | [FA4][FA2] |
| Username sign-in | yes | A user needs an email or username | [FA11] |
| Anonymous or guest users | not verified | Not found | [FA6] |
| Web3 wallet sign-in | not verified | Not found | [FA6] |
| Authenticator app codes (TOTP) | yes | Free with Community plan | [FA5] |
| SMS codes (second factor) | paid | Phone method (SMS or voice) "requires paid plan" | [FA5] |
| Backup codes | yes | Recovery codes, one time use, stored hashed since 1.68.0 | [FA5] |
| Passkey or security key as second factor | no (not documented) | MFA page does not list passkeys as a factor | [FA5] |
| Step-up or re-verification | yes | Step-up through the MFA API (`action: stepUp`); trust tokens for password change | [FA5] |
| Email verification | not verified | Not read | [FA6] |
| Password reset | yes | "Account Recovery" page | [FA6] |
| Breached-password check | paid | Starter and above | [FA1][FA12] |
| Linking several sign-in methods to one account | yes | IdP account linking on all plans | [FA1] |
| User profile screens | paid | Self-service account management: "at least a Starter plan" | [FA13] |
| Self-service account deletion | not verified | Not mentioned on the account portal page | [FA13] |
| Several email addresses per user | no | "Users can't have multiple emails" | [FA11] |
| List and revoke devices or sessions | partial | Refresh Token API; the self-service portal does not let users manage sessions | [FA13][FA6] |
| Configurable session lifetime | partial | JWT and refresh token settings (not read in detail) | [FA6] |
| Several signed-in accounts at once | not verified | Not found | [FA6] |
| Custom claims or token templates | yes | JWT Populate lambda | [FA8][FA2] |
| Impersonation by an admin | not verified | Nothing listed in the docs index; not listed on the plan features page either | [FA6][FA12] |
| Organisations or tenants | yes | Tenants on all plans (Tenants API); tenant limits not capped on Community by the limitations page | [FA1][FA14] |
| Built-in roles | yes | RBAC with unlimited roles on all plans | [FA1] |
| Custom roles and permissions | yes | Roles, groups, entities; ABAC, ReBAC and fine-grained authorisation are Enterprise | [FA1] |
| Invitations | not verified | Not found | [FA6] |
| Verified domains and automatic joining | partial | Registration locking by domain (Enterprise); managed domains for identity providers | [FA1][FA14] |
| Per-organisation single sign-on | paid | Tenant Manager lets tenant admins set up OIDC and SAML v2 providers; Enterprise | [FA4][FA1] |
| SCIM or directory sync | paid | SCIM server on Enterprise; no bulk, limited to 10,000 users with Elasticsearch | [FA1][FA14] |
| Self-service admin portal for IT staff | paid | SSO Tenant Manager app (Enterprise) | [FA1][FA6] |
| Audit logs | yes | Audit log on all plans | [FA1] |
| Ready-made interface components | partial | Angular, React, Vue SDKs for login/registration; pages are themed hosted pages | [FA15] |
| Hosted sign-in pages | yes | Themed login pages | [FA6] |
| Theming | yes | Simple, advanced and application-specific themes (application themes from Starter) | [FA6][FA1] |
| Translations | yes | Localization and theme localization (custom admin field labels can't be localized) | [FA6][FA14] |
| Framework SDKs | partial | Angular, React, Vue; Kotlin for Android; Swift for iOS; quickstarts for API, app, SPA, web. Next.js, Remix, TanStack Start, Svelte, Astro, Expo/React Native, Flutter: no dedicated SDK listed | [FA6][FA15] |
| Backend SDKs | yes | Go, Java, .NET Core, PHP, Python, Ruby, TypeScript; OpenAPI spec for others | [FA15] |
| Database or backend integrations | partial | PostgreSQL/MySQL store, Elasticsearch search, Kafka events, LDAP and legacy-database connectors (Starter+; 1 connector Starter, 5 Essentials); Convex, Supabase, Firebase: not listed | [FA1][FA14] |
| Webhooks | yes | Webhooks on all plans; expanded webhook events are Enterprise | [FA1] |
| Management API | yes | Full API, API keys, Terraform | [FA1][FA6] |
| Command-line tool | partial | Kickstart and Terraform listed; a dedicated CLI not verified | [FA1] |
| User import and migration | yes | Migration guides, password hashing plugins, export | [FA6] |
| Test or development mode | partial | Docker Compose development setup; Kickstart; not a test mode | [FA16][FA1] |
| API keys for end users | partial | API Keys API guards FusionAuth's own API endpoints | [FA6] |
| Machine-to-machine tokens | paid | Client credentials grant and entity management: Starter+ (100 entities Starter, 1,000 Essentials) | [FA1] |
| Acting as an OIDC or OAuth provider | yes | OAuth 2.0, OIDC, SAML v2 | [FA2] |
| AI agents or MCP sign-in | partial | Token Exchange (RFC 8693) and Client ID Metadata Documents (1.70.0) are Enterprise; an MCP server is listed for all plans | [FA8][FA1] |
| Bot protection or CAPTCHA | paid | CAPTCHA on Enterprise | [FA1] |
| Rate limiting | paid | Enterprise (pricing page; the plans-and-features docs page does not list it) | [FA1][FA12] |
| Lockout after failed attempts | yes | Account locking and brute-force detection on all plans | [FA1] |
| Suspicious-device or location checks | paid | Threat detection, impossible travel signal (Enterprise) | [FA1] |
| SOC 2 | yes | AICPA SOC 2 badge on pricing page | [FA1] |
| ISO 27001 | yes | Badge "certified by AssurancePoint" | [FA1] |
| HIPAA | paid | HIPAA BAA available on Enterprise | [FA1] |
| GDPR tooling and data residency | partial | GDPR and COPPA compliance features on all plans; cloud region choice not read; self-host anywhere | [FA1][FA2] |
| Admin dashboard | yes | Admin UI (MFA requirement for it free on any plan) | [FA5] |
| User management screens | yes | Admin UI | [FA2] |
| Analytics | partial | "Reports" on all plans | [FA1] |
| Separate dev and prod environments | not verified | Not found | [FA6] |
| Several projects or apps per account | yes | Applications and tenants, uncapped by system limits | [FA14] |
| A self-hosting option | yes | Free Community plan | [FA1][FA7] |
| A published uptime commitment | paid | 99.99% SLA "available" on Enterprise | [FA1] |
| Billing, waitlists, feature flags | partial | Consent management listed; no billing, waitlist or flags found | [FA1] |
| Anything else charged for | paid | Hosting, support tiers, FIPS (self-hosted), air-gapped premium features | [FA1] |

### Pricing [FA1][FA7]
- Unit: monthly active users (MAU); the page's slider was set to 1,000 MAU and shows prices at that setting only; no per-MAU rate or overage rule published.
- Community: free, self-hosted, no user cap stated; community forums and GitHub only. Passkeys need a free licence registration.
- Starter from $162/month billed annually (card) or monthly/annually (table; inconsistent on the page): basic hosting; breached-password detection, IdP-initiated SAML, self-service account portal, application themes, email/SMS/voice MFA, passkeys with no separate licence, client credentials and entities (100), 1 connector, LDAP and legacy database login; community support.
- Essentials from $2,970/month annually: business hosting; 1,000 entities, 5 connectors, custom scopes, API calls in lambdas; email support 24 to 48 hours.
- Enterprise from $2,970/month annually (same price as Essentials on the page; may be a placeholder): high-availability hosting; unlimited entities and connectors; threat detection, rate limiting, CAPTCHA, IP ACLs, registration locking by domain, FIPS, ABAC/ReBAC, SCIM, token exchange, CIMD, application MFA policies, impossible-travel signal, SSO Tenant Manager, cross-platform WebAuthn; 24/7 phone and email support; 99.99% SLA; HIPAA BAA.
- Held back from free: every row marked paid above. Redistribution or hosting FusionAuth for others needs a commercial agreement [FA7]. The pricing page's summary table and detailed table disagree on how much "Advanced Security" Essentials includes.

### What it is known for
- Docs lead with: "a Customer Identity and Access Management (CIAM) server" covering authenticate, authorise (RBAC, entities, fine-grained), customise (themes, lambdas, webhooks), security (MFA, breached passwords, rate limiting, CAPTCHA) [FA2].
- Free Community plan with unlimited users on your own servers, including tenants, RBAC, webhooks, lambdas, audit log, SAML and OIDC [FA1][FA7].
- Sets it apart in this set: lambdas (custom code in token, validation and MFA flows), SOC 2 plus ISO 27001, and an air-gapped/FIPS option [FA1][FA2].

### Weak points you can evidence
- Not open source; the licence forbids decompiling or reverse engineering and you cannot redistribute it without an agreement [FA7].
- Documented limitations: users cannot have several emails; logs and CORS are not separated per tenant; Admin UI access can't be limited to one tenant; TOTP fixed at HmacSHA1, 6 digits, 30 seconds; the Login API ignores OAuth `scope`; SCIM has no bulk operations; identity-provider callbacks have a fixed 10-second limit; only one Google GSI provider; the database config supports one host [FA14].
- Self-service account portal is paid (Starter+), and it does not manage sessions [FA13].
- Six social providers need a paid plan [FA4].
- Rate limiting, CAPTCHA and threat detection are Enterprise only; Enterprise and Essentials show the same starting price on the pricing page [FA1].
- Release 1.70.0 shipped "many security fixes" covering SAML responses, tenant isolation, MFA and passkey enrolment; and its lambdas can no longer set the `act` claim [FA8].
- Passkeys need a licence registration on the free plan [FA10][FA12].

### Sources (read 14 Nov 2026)
[FA1] https://fusionauth.io/pricing · [FA2] https://fusionauth.io/docs · [FA3] https://fusionauth.io/docs/authentication/one-time-passwords.md · [FA4] https://fusionauth.io/docs/authentication/identity-providers.md · [FA5] https://fusionauth.io/docs/authentication/multi-factor-authentication.md · [FA6] https://fusionauth.io/docs/llms.txt (docs map) · [FA7] https://fusionauth.io/docs/get-started/core-concepts/licensing and https://fusionauth.io/license-faq (search summary; pages not fetched) · [FA8] https://fusionauth.io/docs/release-notes.md (first 100,000 of 552,959 characters) · [FA9] https://fusionauth.io/docs/authentication/one-time-passwords.md · [FA10] https://fusionauth.io/blog/announcing-fusionauth-1-52 (search summary) and [FA12] · [FA11] https://fusionauth.io/docs/concepts/plans-and-limits/limitations.md · [FA12] https://fusionauth.io/docs/concepts/plans-and-limits/plans-features.md · [FA13] https://fusionauth.io/docs/users/account-management.md · [FA14] https://fusionauth.io/docs/concepts/plans-and-limits/limitations.md · [FA15] https://fusionauth.io/docs/sdks.md · [FA16] https://fusionauth.io/docs/get-started/download-and-install/

**Gap:** the licence pages themselves were not fetched; the licence facts come from a search summary of FusionAuth's own licensing pages and licence FAQ.

---

## Across this set

Stated only from the eleven tables above (read 14 November 2026). "Has" includes partial or limited forms where noted.

### Table stakes (what every competitor in the set has)
- **A self-hosting option:** all 11 (Better Auth, Auth.js, Convex Auth, Keycloak, Zitadel, Ory, Logto, SuperTokens, Authentik, Hanko, FusionAuth). Authentik is self-hosted only; Auth.js, Convex Auth and Better Auth are libraries you run inside your app. FusionAuth's self-hosted core is closed source.
- **Social sign-in:** all 11, but the numbers differ widely: Convex Auth 3 providers; Keycloak 12; FusionAuth 12 (6 of them paid); Better Auth 36 named; Auth.js 94 sidebar entries.
- **Passkeys in some form:** all 11, but gated differently: Auth.js "experimental and not recommended for production"; Logto from the Pro plan; FusionAuth after a free licence registration (cross-platform authenticators on Enterprise); free elsewhere.
- **Email and password:** 10 of 11 as a built-in feature; Auth.js only through a Credentials provider where you write registration, reset, hashing and throttling yourself.
- **Connecting any OpenID Connect provider by configuration:** 10 of 11 (Convex Auth not verified).

### Features only the paid plans have (what people pay for)
Each item names who gates it; "add-on" means a separate priced line.
- **Single sign-on for the customer's own identity provider (SAML and per-organisation SSO):** Better Auth (self-service onboarding via Infrastructure: 1 connection on Pro, then $50/month each), Logto (add-on $48 per connector), Hanko (SAML add-on $49/month per connection), Ory (SAML on Enterprise, OIDC SSO from Growth), SuperTokens (multi-tenancy add-on, price not published), FusionAuth (IdP-initiated SAML from Starter; Tenant Manager on Enterprise). Free: Keycloak and Authentik (SAML); Better Auth's SSO plugin code is free.
- **SCIM and directory sync:** Ory (Enterprise), FusionAuth (Enterprise), Better Auth (managed onboarding via Infrastructure). Free: Keycloak (supported in 26.8), Authentik (SCIM free, OAuth2 for SCIM Enterprise), Zitadel (Preview, plan inclusion not readable).
- **Organisations or multi-tenancy:** Ory (Growth and up; 3 on Growth), Logto (Organizations add-on $48), SuperTokens (add-on), Hanko (Cloud Pro, Admin API only). Free: Better Auth, Keycloak, Zitadel (unlimited on every plan), FusionAuth tenants.
- **Multi-factor authentication:** Logto (add-on $48 for all factors), SuperTokens (add-on $0.01 per MAU, $100/month minimum), FusionAuth (SMS, email and voice factors from Starter). Free: Better Auth, Keycloak, Zitadel, Ory, Authentik, Hanko, FusionAuth authenticator-app codes.
- **Abuse and attack protection:** Better Auth Sentinel (Pro and up), Logto advanced security bundle ($48), Ory (managed captcha, flexible rate limits on Enterprise), FusionAuth (rate limiting, CAPTCHA, threat detection on Enterprise), SuperTokens (suite, contact sales, beta).
- **Uptime commitments and support:** the SLA sits at the top tier: Ory Enterprise 99.99%, Hanko Enterprise 99.99%, FusionAuth Enterprise 99.99%, Zitadel Pro 99.5% (add-on) to Enterprise 99.99%, Logto Enterprise, SuperTokens (contact sales), Authentik Enterprise Plus (no figures).
- **Compliance paperwork:** HIPAA BAA on Logto Enterprise and FusionAuth Enterprise. Ory, Zitadel and FusionAuth show SOC 2 and ISO 27001; for Ory and Zitadel no plan restriction was found on the pages read.
- **Smaller paid lines:** audit-log retention (Better Auth, Zitadel, Logto, Ory), custom domains (Zitadel, Logto, Ory, Better Auth), impersonation and custom token claims (Logto Pro), account linking (SuperTokens add-on), breached-password detection (FusionAuth Starter), self-service account portal (FusionAuth Starter), machine-to-machine and OAuth provider mode (SuperTokens contact sales, FusionAuth Starter and above, Ory per token).
- **What the open-source vendors hold back (the enterprise-edition pattern):** Authentik (privileged access, device trust, mTLS, enhanced audit, Entra and Google integrations), Ory (organisations, SAML, SCIM, captcha, token exchange, CVE patches, support), Logto (in the self-hosted edition: multiple tenants, IdP-initiated SSO, built-in email service; branding removal needs a licence), SuperTokens (the `ee/` folder needs a paid seat licence in production), Zitadel (no feature gating found; paid parts are plans, support and the commercial licence), Hanko (commercial licence; Cloud plan limits), FusionAuth (closed-source core; paid tiers).

### The three or four features that most set the leaders apart
1. **Business-customer features built into the free product:** Keycloak (organisations, SAML, SCIM, LDAP) and Zitadel (organisations on every plan, per-organisation delegation to the customer's admin) give these without a per-connection fee, where Ory, Logto, Hanko and SuperTokens charge for them.
2. **Acting as an OpenID Connect or OAuth provider with agent access:** Better Auth (OAuth 2.1 provider, MCP and Agent Auth plugins), Keycloak (MCP authorisation, token-exchange delegation in preview), Logto (MCP docs and server), Authentik (OpenID Certified, agent accounts, token exchange), FusionAuth (token exchange and Client ID Metadata Documents on Enterprise) and Ory (Hydra, OpenID Certified). Auth.js, Convex Auth and Hanko show no provider role in the pages read.
3. **Plugin or flow breadth in one codebase:** Better Auth's 50-plus add-ons (SIWE wallet sign-in, anonymous users, API keys, HIBP, billing plugins) and Authentik's flows and stages are the widest assembly kits; Better Auth is the only one in this set with Web3 wallet sign-in verified.
4. **Compliance and support sold as the product:** Zitadel, Ory and FusionAuth show SOC 2 and ISO 27001; Zitadel publishes uptime and support terms per plan; Hanko is "in progress" on ISO 27001 and shows no SOC 2.

---

## What I could not verify

Rows marked "not verified" per competitor: Better Auth 10, Auth.js 19, Convex Auth 16, Keycloak 14, Zitadel 19, Ory 11, Logto 11, SuperTokens 12, Authentik 13, Hanko 23, FusionAuth 9. Rows marked "no (not documented)": 5, 18, 17, 3, 1, 1, 1, 2, 2, 6, 1. "No (not documented)" means the pages I read did not describe the feature, which is weaker than a documented "no". Each table has about 59 to 73 rows.

**Method limits that affect every section**
- Pages were read through a fetch tool that returns a summary of the page, not the raw page. Where the summary said "not covered", I did not re-read the raw page.
- Several pages came only as search-engine summaries and are marked "(search summary)" in the sources: Better Auth Infrastructure dashboard and Sentinel docs and the Vercel announcement, Zitadel MFA, hosted-login, SCIM and domain pages, Ory organisations and Polis pages, Logto JIT page, Authentik policies, OAuth2, user-interface and release pages, Hanko DPA, FusionAuth licensing pages and FAQ, and Red Hat's Keycloak support pages. Treat those rows as lower confidence.
- A few pages had text too long to read fully: Keycloak admin guide (about 400,000 of 691,293 characters read), Keycloak release notes, Ory Kratos releases, FusionAuth release notes.
- GitHub repository pages did not show release versions or dates, so currency comes from changelogs and release notes.
- Tick marks were lost in the text of the Zitadel and Logto pricing pages, so some per-plan placements are inferred from "-" markers or are marked unreadable.

**By competitor**
- **Better Auth:** webhooks, theming, UI components and hosted sign-in pages (none found in the docs index), SOC 2 / ISO / HIPAA (none stated), verified-domain auto-join for organisations, native iOS/Android/Flutter SDKs, environments and uptime for the hosted dashboard. The pricing page and the products page disagreed on Pro quotas and a Business tier.
- **Auth.js:** most account, organisation and security rows, because only about a dozen pages were read; the adapters and July 2026 security post addresses returned 404.
- **Convex Auth:** two doc sets disagree (v1 lists magic links, OTP, anonymous and phone; v2 pages list only passwords, passkeys, OAuth); whether Convex's pricing "SAML/SSO" line concerns the auth library or the dashboard.
- **Keycloak:** magic link, email code, SMS, anonymous, partial import, rate limiting, suspicious-location checks, M2M page, webhooks. The repository page did not show the release date or CNCF level; CNCF status comes from the homepage.
- **Zitadel:** social provider count, magic link, password reset, impersonation, invitations, translations, AI-agent support, which plans include SCIM, SAML and branding, the uptime figure (99.5% vs 99.95% printed on one page), trust-centre contents (the page returned only a heading).
- **Ory:** audit log feature, self-service deletion, impersonation, invitations, MCP support, HIPAA, built-in social provider count; the repository releases page showed v26.2.0 as latest while the changelog showed v26.4.2.
- **Logto:** SCIM (none found), anonymous users, Web3, session lifetime, ISO 27001, import API, Secret Vault plan placement, the total number of social providers.
- **SuperTokens:** built-in social provider list (page 404), SCIM, audit logs, webhooks, session lifetime values, Web3, and which features sit in the paid `ee/` folder.
- **Authentik:** brands and multi-tenancy docs (not read), SOC 2 / ISO 27001 (no trust page found), webhooks, CLI, user import, Google as a social source; the security and add-secure-apps docs pages returned 404.
- **Hanko:** SMS, magic link, backup codes, step-up, rate limiting, CAPTCHA (config reference page 404), self-service deletion (profile component page not read), roadmap page 404. SOC 2: a search summary said it appears on the trust page, the fetched page did not mention it, so I recorded "no".
- **FusionAuth:** email verification, impersonation (nothing listed), invitations, a generic OAuth 2 provider, Web3, anonymous, environments. The licence terms rest on a search summary of FusionAuth's licensing pages and licence FAQ, not on a fetched page. The pricing page's own tables disagree on Advanced Security for Essentials, and Starter's billing wording is inconsistent.
