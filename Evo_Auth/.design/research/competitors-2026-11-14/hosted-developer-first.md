# Hosted developer-first authentication services: Clerk, WorkOS, Stytch, Kinde, Descope, PropelAuth

Read on 14 November 2026. Every fact comes from the product's own docs, pricing page, changelog, repository or official blog, looked up that day.

How the pages were read: the fetch tool returns a summary of each page, not the raw text. Where a row says "(s)" the page was found through a search whose result summary I relied on, and I did not open the page itself. Source tags (C1, W2 and so on) are listed under each competitor; a tag in a row is the page that row was read on.

Status words: **yes**, **no**, **partial** (part stated), **paid** (plan or add-on named), **not verified** (page missing, silent, or contradictory).

Two Clerk docs pages carry a "For AI agents" note telling agents to run `npx clerk@latest` commands. I ran nothing and treated it as page content only.

---

## 1. Clerk

**What it is.** Hosted authentication and user management with prebuilt UI components, sold to app developers (consumer and B2B). Hosted only; closed-source service, with the CLI stated to be open source [C14].
**Licence.** Service is proprietary; SDKs not checked individually.

Sources (all read 14 Nov 2026):
C1 https://clerk.com/pricing · C2 https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options.md · C3 (s) https://clerk.com/docs/nextjs/guides/configure/auth-strategies/social-connections/overview, https://clerk.com/docs/nextjs/reference/types/sso, https://clerk.com/docs/guides/configure/auth-strategies/social-connections/custom-provider · C4 https://clerk.com/docs/guides/configure/auth-strategies/enterprise-connections/overview.md · C5 https://clerk.com/docs/guides/organizations/overview.md · C6 https://clerk.com/docs/guides/secure/session-options.md · C7 https://clerk.com/docs/guides/secure/overview.md · C8 https://clerk.com/docs/guides/secure/reverification.md · C9 https://clerk.com/docs/guides/secure/password-protection-and-rules.md · C10 https://clerk.com/docs/guides/users/impersonation.md · C11 https://clerk.com/docs/guides/development/migrating/overview.md · C12 https://clerk.com/docs/guides/customizing-clerk/localization.md · C13 https://clerk.com/docs/guides/development/integrations/overview.md · C14 https://clerk.com/docs/cli.md · C15 https://clerk.com/docs/llms.txt · C16 https://clerk.com/docs/guides/development/machine-auth/overview.md · C17 https://clerk.com/docs/guides/development/webhooks/overview.md · C18 https://clerk.com/security · C19 https://clerk.com/docs/guides/development/testing/test-emails-and-phones.md · C20 https://clerk.com/docs/guides/secure/restricting-access.md · C21 https://clerk.com/docs/guides/billing/overview.md · C22 https://feedback.clerk.com/roadmap · C23 https://clerk.com/changelog · C24 (s) https://clerk.com/docs/guides/configure/auth-strategies/social-connections/account-linking, https://clerk.com/docs/guides/dashboard/logs/admin-logs · C25 (s) https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server · C26 (s) https://clerk.com/docs/guides/account-portal/overview · C27 https://clerk.com/docs/guides/how-clerk-works/overview.md · C28 https://clerk.com/docs/nextjs/getting-started/quickstart.md

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| **Sign-in methods** | | | |
| email and password | yes | Separate options that can be combined | C2 |
| magic link | yes | Email verification link, expires in 10 minutes, can require same device | C2 |
| email one-time code | yes | | C2 |
| SMS one-time code | paid | Production needs a paid plan; US and Canada on by default; $0.01 per SMS in US/Canada | C2, C1 |
| passkeys (WebAuthn) | paid | Paid plan for production; created only after sign-up; max 10 per account | C2, C1 |
| social sign-in | partial | Count not stated in docs; SDK type lists about 30 provider values (some duplicates, e.g. x and twitter). Ten prominent: Google, Apple, GitHub, Microsoft, Facebook, Discord, LinkedIn, X/Twitter, Slack, Spotify. Hobby: up to 3 social connections; Pro unlimited | C3(s), C1 |
| any OpenID Connect provider by configuration | yes | Custom provider with discovery URL, or manual endpoints; PKCE option | C3(s) |
| any OAuth 2 provider by configuration | yes | Same custom-provider route (manual endpoint setup) | C3(s) |
| SAML single sign-on | paid | Pro includes 1 SSO connection (SAML/OIDC/EASIE), extra $75 each; production needs Pro or Business | C1, C4 |
| username sign-in | yes | 4–64 characters, Latin only | C2 |
| anonymous or guest users | no | Roadmap "Guest Logins / Anonymous Users" is in Backlog | C22 |
| Web3 wallet sign-in | yes | Base, MetaMask, Coinbase Wallet, OKX Wallet; roadmap lists Solana as completed | C2, C22 |
| **Second factor** | | | |
| authenticator app codes (TOTP) | paid | MFA is Pro and up | C2, C1 |
| SMS codes | paid | Same SMS charges | C2, C1 |
| backup codes | yes | | C2 |
| passkey or security key as second factor | partial | Cannot be enrolled as a dedicated MFA method; can satisfy the MFA requirement by a setting; passkeys as second factor on web need API version 2026-08-20 or later | C2, C8 |
| step-up or re-verification | yes | Reverification, window 1–10 minutes; works with password, email/phone code, passkey, SSO, TOTP, backup code; users with none of those cannot reverify | C8 |
| **Account management** | | | |
| email verification | yes | Code or link | C2 |
| password reset | not verified | No dedicated page read; a reset-by-code step appears in the breached-password flow | C9 |
| breached-password check | yes | "Reject compromised passwords", HaveIBeenPwned, on by default for new apps; forces reset at sign-in | C9 |
| linking several sign-in methods to one account | partial | OAuth accounts link automatically by matching email; roadmap lists "Allow Multiple OAuth Connections per Provider" as Backlog | C24(s), C22 |
| user profile screens | yes | UserProfile component | C2, C16 |
| self-service account deletion | yes | Setting in User model | C2 |
| several email addresses per user | yes | One is primary; each must be verified | C24(s) |
| **Sessions** | | | |
| list and revoke devices or sessions | partial | Dashboard "Revoke device"; backend `revokeSession()`; prebuilt components list revoking a session as a protected user action; end-user device list not read | C6, C8 |
| configurable session lifetime | paid | Hobby fixed at 7 days; custom lifetime, inactivity timeout and native lifetime need a paid plan | C1, C6 |
| several signed-in accounts at once | yes | Multi-session setting plus UserButton | C6 |
| custom claims or token templates | yes | Session token can be customised in the Dashboard; paid plans can set per-user or per-device session limits via token shortcodes | C27, C23 |
| impersonation of a user by an admin | paid | 5 per month free; unlimited with the Administration add-on ($100/mo, $85 annual); sessions 30 minutes max by default | C10, C1 |
| **Organisations and business customers** | | | |
| organisations or tenants | yes | Free: 100 retained orgs per app in production, 20 members per org | C1, C5 |
| built-in roles | yes | Admin and Member | C1, C5 |
| custom roles and permissions | paid | Custom permissions free; custom roles and rolesets need the B2B add-on ($100/mo) | C1 |
| invitations | yes | Free tier | C1, C5 |
| verified domains and automatic joining | paid | B2B add-on paid tier | C1, C5 |
| per-organisation single sign-on | paid | Enterprise connections linked to orgs need the B2B add-on plus SSO connection charges | C1, C5 |
| SCIM or directory sync | paid | 1 connection included on Pro, extra $75 each, billing starts 1 Jan 2027; roadmap lists SCIM as completed | C1, C22 |
| self-service admin portal for the customer's IT staff | partial | Roadmap lists "Self-serve SSO in OrganizationProfile" as completed; the SSO overview page does not mention a customer-IT portal | C22, C4 |
| audit logs | partial | Admin Logs (admin actions only, started 24 Aug 2026) on Business and up, 30 days; end-user events only in Application Logs (1 day Hobby, 7 Pro, 30 Business); roadmap "Audit Logs" still In Progress; log sinks to SIEM on Enterprise | C24(s), C1, C22 |
| **Developer experience** | | | |
| ready-made interface components | yes | SignIn, UserButton, OrganizationSwitcher and others; optional shadcn theme package | C28, C27 |
| hosted sign-in pages | yes | Account Portal (sign-in, sign-up, profile, org pages); cannot be customised beyond Dashboard options | C26(s) |
| theming | yes | Appearance prop | C27, C28 |
| translations | partial | 49 localisations (about 42 languages); marked experimental; hosted Account Portal stays English | C12 |
| framework SDKs | partial | Official: Next.js yes, React yes, React Router yes, TanStack Start yes, Nuxt yes, Vue yes, Astro yes, Expo yes, iOS yes, Android yes, plus JS, Chrome extension, Electron. Community only: Svelte, Flutter, Angular. Remix: not listed | C15 |
| backend SDKs | yes | Express, Fastify, Go, Java, PHP, Python, Ruby, C#; community Rust, Hono, Koa and others | C15 |
| database or backend integrations | yes | Convex, Firebase, Supabase, Neon, Hasura, Grafbase, Instant, Nhost, Prisma Postgres | C13 |
| webhooks | yes | Sent through Svix; at-least-once, no ordering guarantee | C17 |
| a management API | yes | Backend API and Platform API | C14, C27 |
| a command-line tool | yes | `clerk` CLI: init, config pull/patch, deploy, api, webhooks listen, impersonate, doctor, mcp install | C14 |
| user import and migration | yes | Open-source migration tool, JSON/CSV, password hashers; trickle migration described | C11 |
| test or development mode | yes | Test mode with `+clerk_test` emails, code 424242, no email sent | C19 |
| **Machine and API access** | | | |
| API keys for end users | yes | Users create keys in UserProfile; 1,000 creations and 100,000 verifications free per month | C16, C1 |
| machine-to-machine tokens | yes | JWT or opaque; 2,500 creations free per month | C16, C1 |
| acting as an OpenID Connect or OAuth provider | partial | OAuth access tokens, authorization code flow; client credentials flow "not yet" supported; OAuth custom scopes paused, device code flow in progress on roadmap | C16, C22 |
| AI agents or MCP servers signing in | yes | OAuth for MCP servers; Clerk's own MCP server; "Clerk for Agent Auth" private beta (30 Oct 2026) | C25(s), C23 |
| **Protection and compliance** | | | |
| bot protection or CAPTCHA | paid | Bot protection challenges automated or VPN/Tor sign-ups (the page does not call it CAPTCHA); Protect add-on 10,000 checks free then $0.002 per check | C7, C1 |
| rate limiting | partial | Described as part of user-enumeration protection | C7 |
| lockout after failed attempts | yes | User lockout page; Hobby has brute-force prevention | C7, C1 |
| suspicious-device or location checks | partial | Device Trust (second factor on new devices), geo blocking, unauthorised sign-in notifications | C7 |
| SOC 2 | yes | Type 2 since 6 May 2022; report on Business and up | C18 |
| ISO 27001 | no | Page states infrastructure providers hold it, Clerk does not | C18 |
| HIPAA | paid | Held since 6 May 2022; BAA on Enterprise | C18, C1 |
| GDPR tooling and data residency choices | partial | DPA, EU-US/UK/Swiss DPF; "does not offer regional data residency"; US hosting; EU Region is a roadmap Backlog item | C18, C22 |
| **Operations** | | | |
| an admin dashboard | yes | | C1 |
| user management screens | yes | Dashboard Users page | C10 |
| analytics | partial | Dashboard analytics mentioned for org growth; CLI page says analytics are Dashboard-only | C5, C14 |
| separate development and production environments | yes | Development and production instances; Staging Environments on roadmap Backlog | C11, C22 |
| several projects or apps per account | yes | Unlimited applications on all plans | C1 |
| a self-hosting option | not verified | No self-hosting page found; every page describes a hosted service | C1 |
| a published uptime commitment | paid | 99.99% SLA on Enterprise only; public status page | C1, C18 |
| **Extras that sell** | | | |
| billing or subscriptions tied to users or organisations | yes | Clerk Billing: user or org subscriptions; 0.7% of volume plus Stripe fees; USD only; no tax or VAT; 3-D Secure payments fail; no native mobile checkout | C21, C1 |
| waitlists | yes | Waitlist access mode | C20 |
| feature flags or entitlements | partial | Plan/feature checks with `has()` through Billing; "Feature Flags" on roadmap Backlog | C21, C22 |
| anything else the product charges for | paid | SMS, satellite domains $10/mo each, extra SSO or directory connections $75, API key and M2M usage, Protect checks, administration add-on, B2B add-on, per-seat on Business | C1 |

### Pricing [C1]
- Unit: Monthly Retained Users (a user counts only if they return at least a day after sign-up). Free allowance 50,000 per app on every plan; after that $0.02 per user (tiered down to $0.012). One-month grace period when over the free limits.
- Plans: Hobby free (3 seats); Pro $25/mo ($20 annual, 3 seats); Business $300/mo ($250 annual, 10 seats, $20 each extra); Enterprise custom, annual only.
- Behind paid plans: MFA, passkeys, custom session length, unlimited social connections, brand removal (Pro); SOC 2 report, Admin Logs, Advanced Protect, IP restrictions on secret keys (Business); 99.99% SLA, HIPAA BAA, custom log retention, SIEM log sinks, TAM (Enterprise).
- Add-ons: B2B organisations $100/mo ($85 annual) beyond 100 free retained orgs ($1 per org above 100, tiered); Administration (impersonation) $100/mo; Protect; Billing 0.7% + Stripe 2.9% + $0.30.
- Startup discounts through partners (Stripe Atlas, Y Combinator, South Park Commons, OnDeck).

### Known for
- Prebuilt components and a free tier of 50,000 retained users per app [C1, C28].
- B2B organisation features and Clerk Billing built into the same product [C1, C21].
- Unique within this set: multi-session handling in the prebuilt UI [C6]; satellite domains as a priced item [C1].

### Weak points you can evidence
- No regional data residency; US only [C18]. EU region is Backlog [C22].
- Anonymous/guest users not built (Backlog) [C22]. Audit Logs still "In Progress" on roadmap [C22].
- Billing limits: USD only, no tax or VAT, 3DS payments fail, no Merchant of Record, no native mobile checkout [C21].
- Localisation experimental; Account Portal English only [C12].
- Passkeys cannot be dedicated MFA and need API version 2026-08-20 for second-factor use [C2, C8].
- Client credentials flow not supported [C16].
- Deprecations: CBC cipher suites dropped on Clerk-managed subdomains from 18 Jan 2027; `@clerk/expo/native` import path deprecated; single SAML `idp_certificate` field deprecated; directory-sync billing starts 1 Jan 2027 [C23, C1].
- Svelte, Flutter, Angular SDKs are community-maintained [C15]. Note: roadmap lists "@clerk/flutter SDK" as completed while the docs index calls Flutter community; contradictory [C22, C15].

---

## 2. WorkOS (AuthKit and enterprise products)

**What it is.** Authentication (AuthKit) plus enterprise features (SSO, directory sync, audit logs, admin portal, bot detection, API keys, OAuth/MCP "Connect") for B2B software teams. Hosted only.
**Licence.** Service proprietary; the CLI has a public repository (https://github.com/workos/cli); SDK licences not checked.

Sources (read 14 Nov 2026):
W1 https://workos.com/pricing · W2 https://workos.com/docs/llms.txt · W4 https://workos.com/docs/authkit/social-login.md · W5 https://workos.com/docs/authkit/mfa.md · W6 https://workos.com/docs/authkit/sessions.md · W7 https://workos.com/docs/authkit/passkeys.md · W8 https://workos.com/docs/authkit/users-organizations.md · W9 https://workos.com/docs/authkit/roles-and-permissions.md · W10 https://workos.com/docs/authkit/domain-verification.md · W11 https://workos.com/docs/authkit/impersonation.md · W12 https://workos.com/docs/authkit/email-password.md · W13 https://workos.com/docs/authkit/radar.md · W14 https://workos.com/docs/authkit/connect.md · W15 https://workos.com/docs/authkit/mcp.md · W16 https://workos.com/docs/sso.md · W17 https://workos.com/docs/directory-sync.md · W18 https://workos.com/docs/audit-logs.md · W19 https://workos.com/docs/authkit/hosted-ui.md · W20 https://workos.com/docs/authkit/organization-policies.md · W21 https://workos.com/docs/authkit/api-keys.md · W22 https://workos.com/docs/widgets/user-sessions.md · W23 https://workos.com/security · W24 https://workos.com/docs/widgets/admin-portal-sso-connection.md · W25 https://workos.com/docs/authkit/magic-auth.md · W26 https://workos.com/docs/migrate/other-services.md · W27 https://workos.com/changelog · W28 (s) https://workos.com/docs/integrations/supabase-authkit, https://docs.convex.dev/auth/authkit/add-to-app · W29 https://workos.com/docs/sso/test-sso.md · W30 (s) https://workos.com/blog/workos-security-review · W31 https://workos.com/docs/authkit/reauthentication.md · W32 https://workos.com/docs/widgets/user-profile.md · W33 https://workos.com/docs/authkit/groups.md

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| **Sign-in methods** | | | |
| email and password | yes | Default policy, optional password history (up to 10) | W12 |
| magic link | no | "Magic Auth" sends a six-digit code, not a link | W25 |
| email one-time code | yes | Six digits, valid 10 minutes, one use | W25 |
| SMS one-time code | not verified | No SMS sign-in page found; SMS exists only in the standalone MFA API (US numbers only) | W25, W5 |
| passkeys (WebAuthn) | yes | Hosted UI only (no API); bound to domain; no self-service passkey management screen | W7 |
| social sign-in | partial | Index lists 11 provider pages: Google, Microsoft, GitHub, GitLab, LinkedIn, Apple, Slack, Vercel, Xero, Intuit, Salesforce; the social-login page itself gives no full list | W2, W4 |
| any OpenID Connect provider by configuration | partial | OIDC works for enterprise SSO connections per organisation; no bring-your-own social OIDC provider found | W16, W4 |
| any OAuth 2 provider by configuration | not verified | Social-login page covers custom scopes only, not custom providers | W4 |
| SAML single sign-on | paid | $125 per connection (1–15), tiered down to $65; any SAML or OIDC IdP | W1, W16 |
| username sign-in | not verified | Pages describe email as the identifier | W8 |
| anonymous or guest users | not verified | Not covered; every user goes through email verification by default | W8 |
| Web3 wallet sign-in | not verified | Not found | W2 |
| **Second factor** | | | |
| authenticator app codes (TOTP) | yes | Built-in MFA is TOTP; SSO users exempt | W5 |
| SMS codes | partial | Only through the separate standalone MFA API, US phone numbers only | W5 |
| backup codes | not verified | Not mentioned on the MFA page | W5 |
| passkey or security key as second factor | yes | "Treats passkeys as both a first and second factor"; a passkey sign-in skips the TOTP prompt | W7 |
| step-up or re-verification | yes | Reauthentication using `auth_time` and `max_age`; AuthKit picks password, MFA or SSO | W31 |
| **Account management** | | | |
| email verification | yes | On by default | W8 |
| password reset | yes | Policy enforced in sign-up and reset flows | W12 |
| breached-password check | yes | HaveIBeenPwned rejection in default policy | W12 |
| linking several sign-in methods to one account | yes | "Identity linking automatically" | W8 |
| user profile screens | partial | UserProfile widget: picture, display name, email change with code; password change, deletion, sessions, MFA not covered on that page | W32 |
| self-service account deletion | not verified | Not covered | W32 |
| several email addresses per user | no | Email is unique; another address means another User | W8 |
| **Sessions** | | | |
| list and revoke devices or sessions | yes | User Sessions widget lets users view and sign out of individual sessions | W22 |
| configurable session lifetime | yes | Maximum session length, access token duration, inactivity timeout | W6 |
| several signed-in accounts at once | not verified | Not covered | W6 |
| custom claims or token templates | yes | JWT template (used in the Supabase guide); built-in claims sub, sid, org_id, role, permissions | W28(s), W6 |
| impersonation of a user by an admin | yes | Off by default, Admin turns it on; 60 minutes; reason logged; no plan stated | W11 |
| **Organisations and business customers** | | | |
| organisations or tenants | yes | Any number per user | W8 |
| built-in roles | yes | Default "member" role | W9 |
| custom roles and permissions | yes | Environment roles plus organisation-level custom roles; no plan limit stated on page | W9 |
| invitations | yes | Invitations page | W2 |
| verified domains and automatic joining | yes | Domain policy; directory-provisioned users auto-join; SSO JIT; one org per domain in policy | W20, W10 |
| per-organisation single sign-on | yes | Organisation policies; first SSO connection disables other methods by default | W20 |
| SCIM or directory sync | paid | $125 per connection, same tiers as SSO; "dozens" of providers | W1, W17 |
| a self-service admin portal for the customer's IT staff | yes | Admin Portal and widgets; setup link; self-service Directory Sync | W17, W24 |
| audit logs | paid | App-defined events; 30 days default, up to 10 years; export up to 31 days; SIEM stream $125/mo per connection, retention $99/mo per 1M events | W18, W1 |
| **Developer experience** | | | |
| ready-made interface components | yes | Widgets: user profile, user sessions, organisation switcher, API keys, SSO connection and more | W2, W22 |
| hosted sign-in pages | yes | AuthKit hosted UI | W19 |
| theming | yes | Custom domain and branding; branding per application (26 Oct 2026); custom domain is a $99/mo item | W19, W27, W1 |
| translations | yes | About 90 locale codes in hosted UI and emails | W19 |
| framework SDKs | partial | Next.js yes, React yes, React Router yes, Remix yes, TanStack Start yes, Astro yes, vanilla JS, iOS yes, Android yes. Vue/Nuxt, Svelte, Expo/React Native, Flutter: not listed | W2 |
| backend SDKs | yes | Node, Python, Ruby, PHP, Laravel, Java, Go, .NET, Rust, Elixir | W2 |
| database or backend integrations | yes | Convex (with `@convex-dev/workos`), Supabase (third-party auth); Firebase, Postgres adapters not found | W28(s) |
| webhooks | yes | Events and webhooks pages | W2 |
| a management API | yes | Full API reference (organisation, admin-portal, radar and others) | W2 |
| a command-line tool | yes | `npx workos@latest` installer and CLI; `workos migrations import` | W2, W26 |
| user import and migration | yes | Hashes: bcrypt, scrypt, firebase-scrypt, ssha, ssha256, pbkdf2, argon2; guides for Auth0, Cognito, Clerk, Stytch, Descope, Firebase, Supabase, Better Auth | W26, W2 |
| test or development mode | yes | Free staging environment with a Test Organization; development vs production split not stated | W29, W1 |
| **Machine and API access** | | | |
| API keys for end users | yes | Organisation or user keys, widget, validation endpoint; no numeric quota on the page and no API key price on the pricing page | W21, W1 |
| machine-to-machine tokens | yes | Connect M2M apps with client credentials; up to 5 credentials per app | W14 |
| acting as an OpenID Connect or OAuth provider | yes | WorkOS Connect: third-party OAuth apps (authorization code) and M2M; token exchange (RFC 8693) added 10 Nov 2026 | W14, W27 |
| AI agents or MCP servers signing in | yes | AuthKit as authorisation server; CIMD (off by default), DCR, resource indicators; Claude auto-connect | W15, W27 |
| **Protection and compliance** | | | |
| bot protection or CAPTCHA | paid | Radar: bot detection by device fingerprint; no CAPTCHA (email OTP challenge); Turnstile check exists in hosted AuthKit; 1,000 checks free, $100/mo per 50K | W13, W1 |
| rate limiting | not verified | Not described | W13 |
| lockout after failed attempts | partial | Radar brute-force protection blocks bad actors; no account lockout described | W13 |
| suspicious-device or location checks | paid | Radar: impossible travel, unrecognised device, stale account, country restrictions | W13 |
| SOC 2 | yes | Type 2 | W23 |
| ISO 27001 | not verified | Not stated on its security page | W23 |
| HIPAA | paid | BAA for enterprise plans (not a certification) | W23 |
| GDPR tooling and data residency choices | partial | GDPR and CCPA compliant, DPA; hosted in AWS US (us-east-1) per blog; no region choice found | W23, W30(s) |
| **Operations** | | | |
| an admin dashboard | yes | Dashboard; Team Activity Logs added 11 Nov 2026 | W27 |
| user management screens | yes | Dashboard Users, sessions tab, impersonation | W6, W11 |
| analytics | not verified | Not found | |
| separate development and production environments | partial | Staging environment free; only production billed | W1 |
| several projects or apps per account | partial | Branding can be set per application within an environment | W27 |
| a self-hosting option | not verified | None found | |
| a published uptime commitment | paid | 99.99% uptime SLA only on Annual Credits billing plan | W1 |
| **Extras that sell** | | | |
| billing or subscriptions tied to users or organisations | not verified | Not found | |
| waitlists | not verified | Not found | |
| feature flags or entitlements | partial | "Feature Flags Custom Targeting" changelog entry (8 Sep 2026); product page not read | W27 |
| anything else the product charges for | paid | Fine-grained authorisation and Pipes exist in the product (names only; pricing page gives no price for them); support plans Scale $1,000/mo; Custom Domain $99/mo | W2, W27, W1 |

### Pricing [W1]
- AuthKit: per monthly active user. First 1,000,000 free; then $2,500/mo per extra 1M.
- SSO and Directory Sync: per connection, $125 each (1–15), $100 (16–30), $80 (31–50), $65 (51–100), custom after. No free connections listed.
- Audit Logs: $125/mo per SIEM stream; $99/mo per 1M events retained.
- Radar: first 1,000 checks free, then $100/mo per 50K. Custom Domain $99/mo.
- Support: Standard free; Scale $1,000/mo; Enterprise custom. Billing: pay as you go or Annual Credits (prepaid discounts, 99.99% SLA, guided migration).
- Not priced on the page: Admin Portal, RBAC, Vault, Fine-grained Authorization, Domain Verification.

### Known for
- 1 million free monthly users and per-connection enterprise pricing [W1].
- The enterprise stack (SSO, directory sync, audit logs, admin portal, domain policies) as separate products [W2].
- Unique in this set: Connect with RFC 8693 token exchange and enterprise-managed MCP authorisation [W27, W15].

### Weak points you can evidence
- No SMS sign-in; SMS MFA only in a separate API, US numbers only [W5].
- No self-service passkey management; passkeys hosted-UI only [W7].
- Hosted MFA exempts SSO users and has no backup codes mentioned [W5].
- Several email addresses per person become separate users [W8].
- Audit retention cannot be reduced; exports capped at 31 days [W18].
- No published rate-limit or lockout features [W13].
- Conflicting uptime claims in blog posts (99.99% vs 99.999%); contractual figure is Annual Credits only [W1, W30(s)].
- Changelog shows no deprecations in its 10 latest entries [W27].

---

## 3. Stytch

**What it is.** API-first authentication for developers, in two project types: Consumer and B2B (multi-tenant), plus fraud tools and "Connected Apps". Hosted only. Owned by Twilio since 14 Nov 2025 [S14].
**Licence.** Service proprietary; official SDKs on GitHub under MIT [S21].

Sources (read 14 Nov 2026):
S1 https://stytch.com/pricing · S2 https://stytch.com/docs/_llms/documentation.txt · S3 https://stytch.com/docs/consumer-auth/overview.md · S4 https://stytch.com/docs/consumer-auth/authentication/mfa/overview.md · S5 https://stytch.com/docs/consumer-auth/authentication/passkeys/overview.md · S6 https://stytch.com/docs/consumer-auth/authentication/passwords/strength-policy.md · S7 https://stytch.com/docs/multi-tenant-auth/overview.md · S8 https://stytch.com/docs/multi-tenant-auth/authentication/sso/overview.md · S9 https://stytch.com/docs/multi-tenant-auth/enterprise-ready/admin-portal.md · S10 https://stytch.com/docs/multi-tenant-auth/enterprise-ready/org-management/jit-provision-members.md · S11 https://stytch.com/docs/resources/policies/security-and-trust/compliance/overview.md · S12 https://stytch.com/docs/resources/policies/security-and-trust/compliance/data-compliance.md · S13 https://stytch.com/docs/resources/policies/platform/user-locks.md · S14 https://stytch.com/docs/resources/changelog.md · S15 https://stytch.com/docs/_llms/api-and-sdk-reference/b2-b-api.txt · S16 https://stytch.com/docs/multi-tenant-auth/manage-sessions/lifecycle/revoke-session.md · S17 https://stytch.com/docs/multi-tenant-auth/enterprise-ready/rbac/create-rbac-policy.md · S18 https://stytch.com/docs/multi-tenant-auth/authentication/user-impersonation.md · S19 https://stytch.com/docs/connected-apps/overview.md · S20 https://stytch.com/docs/resources/workspace-management/event-logs.md · S21 https://github.com/orgs/stytchauth/repositories · S22 https://stytch.com/docs/resources/workspace-management/webhooks.md · S23 https://stytch.com/docs/consumer-auth/authentication/otps/overview.md · S24 https://stytch.com/docs/resources/policies/platform/rate-limits.md · S25 https://stytch.com/docs/get-started/data-models.md · S26 https://stytch.com/docs/consumer-auth/build-auth/overview.md

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| **Sign-in methods** | | | |
| email and password | yes | | S3, S6 |
| magic link | yes | Email magic links, embeddable links | S3, S2 |
| email one-time code | yes | Overview says OTPs by SMS, email or WhatsApp (the OTP page names SMS and WhatsApp only) | S3, S4, S23 |
| SMS one-time code | yes | Also WhatsApp; toll-fraud warning; SMS pass-through price not stated | S3, S23 |
| passkeys (WebAuthn) | yes | Synced and device-bound | S5 |
| social sign-in | yes | Consumer docs list 20 providers (plus Google One Tap): Google, Amazon, Apple, Bitbucket, Coinbase, Discord, Facebook, Figma, GitHub, GitLab, LinkedIn, Microsoft, Salesforce, Slack, Snapchat, Spotify, TikTok, Twitch, Twitter, Yahoo. B2B lists 5: Google, Microsoft, HubSpot, Slack, GitHub | S2 |
| any OpenID Connect provider by configuration | partial | OIDC for enterprise SSO per organisation; no generic social OIDC provider page | S8, S2 |
| any OAuth 2 provider by configuration | not verified | No custom OAuth provider page in the index | S2 |
| SAML single sign-on | yes | SAML 2.0 and OIDC; 5 SSO or SCIM connections free, then $125 each | S8, S1 |
| username sign-in | not verified | Users are identified by email or phone | S25 |
| anonymous or guest users | not verified | Not found | S2 |
| Web3 wallet sign-in | yes | Crypto wallets API (consumer) | S2, S4 |
| **Second factor** | | | |
| authenticator app codes (TOTP) | yes | Secondary factor only | S4 |
| SMS codes | yes | OTP works as primary or secondary | S4 |
| backup codes | not verified | Not stated | S4 |
| passkey or security key as second factor | yes | Needs another primary factor first | S4 |
| step-up or re-verification | yes | Step-up with Stytch sessions; B2B step-up page | S4, S2 |
| **Account management** | | | |
| email verification | yes | Docs section for passwords | S2 |
| password reset | yes | Password-setting flows; forced reset for non-compliant passwords | S2, S6 |
| breached-password check | yes | HaveIBeenPwned, default on; at creation and sign-in options | S6 |
| linking several sign-in methods to one account | not verified | Not covered | S25 |
| user profile screens | not verified | B2B Admin Portal components cover member management only | S9 |
| self-service account deletion | not verified | Not found | |
| several email addresses per user | not verified | Not covered | S25 |
| **Sessions** | | | |
| list and revoke devices or sessions | partial | Revoke by session or member; no list method documented | S16 |
| configurable session lifetime | yes | "Expire or extend sessions" pages; limit not stated; HttpOnly session-lifetime cookies on request | S2, S14 |
| several signed-in accounts at once | not verified | Only several devices per member | S16 |
| custom claims or token templates | yes | Custom claims pages; claim templates allow OR operators (25 Sep 2026) | S2, S14 |
| impersonation of a user by an admin | yes | Off by default; reason required; one-hour sessions; staff only; tokens cannot be generated by API; plan not stated | S18 |
| **Organisations and business customers** | | | |
| organisations or tenants | yes | Unlimited organisations free | S7, S1 |
| built-in roles | yes | stytch_member and stytch_admin (editable, not deletable) | S17 |
| custom roles and permissions | yes | One policy per project; per-organisation roles not stated | S17 |
| invitations | yes | Invite members page | S2 |
| verified domains and automatic joining | partial | JIT provisioning by email domain with a safeguard (needs an existing verified member on that domain); no DNS verification found | S10 |
| per-organisation single sign-on | yes | | S8 |
| SCIM or directory sync | yes | Included; Okta and Entra pages; 5 SSO/SCIM connections free | S7, S1, S2 |
| a self-service admin portal for the customer's IT staff | yes | React components so members manage SSO and SCIM connections | S9 |
| audit logs | partial | Event Logs (30 days), docs never call it an audit log; streaming only to Datadog Logs and Grafana Loki | S20 |
| **Developer experience** | | | |
| ready-made interface components | yes | Stytch UI, admin portal components | S26, S9 |
| hosted sign-in pages | no | "Stytch SDKs and UI are hosted by your application" | S26 |
| theming | yes | Theme and customise pre-built UI | S26 |
| translations | partial | SMS/WhatsApp messages in more languages (10 Jun 2026); UI localisation not found | S14 |
| framework SDKs | partial | React, Next.js, Vanilla JS; mobile: React Native (plus a beta), iOS, Android. Remix, TanStack, Vue, Svelte, Astro, Flutter not listed | S15 |
| backend SDKs | yes | Node, Python, Go, Ruby, Java/Kotlin, PHP, .NET, Rust (MIT) | S21 |
| database or backend integrations | partial | Supabase, Planetscale, Feathery, Unit; Convex and Firebase not found | S2 |
| webhooks | yes | Via Svix, DIRECT/DASHBOARD/SCIM sources | S22 |
| a management API | yes | Programmatic Workspace Actions API; Terraform provider | S2, S21 |
| a command-line tool | not verified | No CLI page; an MCP server for the workspace exists | S2 |
| user import and migration | yes | Migration guides, external IDs, zero-downtime | S2 |
| test or development mode | partial | Test environments mentioned in rate limits; no dedicated page read | S24 |
| **Machine and API access** | | | |
| API keys for end users | not verified | Not found | |
| machine-to-machine tokens | yes | 1,000 tokens free | S2, S1 |
| acting as an OpenID Connect or OAuth provider | yes | Connected Apps: your app becomes an OAuth/OIDC authorisation server | S19 |
| AI agents or MCP servers signing in | yes | MCP authorisation guides; Cloudflare and Vercel guides; cross-app access | S2, S19 |
| **Protection and compliance** | | | |
| bot protection or CAPTCHA | paid | Invisible CAPTCHA and bot detection are add-ons | S1, S2 |
| rate limiting | partial | Fixed, not configurable and cannot be reset; "intelligent rate limiting" is an add-on | S24, S1 |
| lockout after failed attempts | yes | Threshold 1–100 (default 10), lock 5 minutes to 7 days (default 1 hour), optional self-unlock | S13 |
| suspicious-device or location checks | paid | Device fingerprinting (10,000 free, then $0.005), new-device notifications, block by country | S1, S2 |
| SOC 2 | yes | Report in the Twilio Trust Center | S11 |
| ISO 27001 | yes | Named alongside SOC 2 in the same hub | S11 |
| HIPAA | paid | Enterprise plan (HIPAA/BAA) | S1 |
| GDPR tooling and data residency choices | partial | DPA with SCCs, DPF; US servers only; deletion by email request | S12 |
| **Operations** | | | |
| an admin dashboard | yes | Roles and permissions for the dashboard | S2 |
| user management screens | yes | Members page | S18 |
| analytics | not verified | Not found | |
| separate development and production environments | partial | Test environments exist; no page read | S24 |
| several projects or apps per account | not verified | Not covered | S25 |
| a self-hosting option | not verified | None found | |
| a published uptime commitment | paid | 99.99% SLA on Enterprise; status page | S1 |
| **Extras that sell** | | | |
| billing or subscriptions tied to users or organisations | not verified | Not found | |
| waitlists | not verified | Not found | |
| feature flags or entitlements | not verified | Not found | |
| anything else the product charges for | paid | SSO/SCIM beyond 5 at $125; fingerprints; email customisation and brand removal $99 one-time; fraud add-ons | S1 |

### Pricing [S1]
- Pay as you go from $0. Free: 10,000 monthly active users and AI agents, unlimited organisations, 5 SSO or SCIM connections ($125 each after), 1,000 M2M tokens, 10,000 fingerprints ($0.005 each after). Per-unit prices for extra users and M2M tokens are not listed.
- Add-ons: email customisation and brand removal $99 one-time; CAPTCHA, bot detection, device fingerprinting, custom authorisation verdicts, intelligent rate limiting.
- Enterprise: custom, adds support SLA, private Slack, migration help, 99.99% SLA, HIPAA/BAA, advanced fraud protection.

### Known for
- Consumer and B2B as two separate project types with an API-first approach [S25].
- Device fingerprinting and fraud tools sold next to auth [S2, S1].
- Unique in this set: crypto wallets as a documented auth factor alongside OAuth providers [S2].

### Weak points you can evidence
- Twilio acquisition closed 14 Nov 2025; "no immediate changes" stated [S14].
- US servers only; "a hard blocker" for strict data localisation (their words) [S12].
- Rate limits not configurable; the 429 does not say which limit was hit [S24].
- TOTP secondary only; passkeys need a prior primary factor [S4].
- No API to generate impersonation tokens [S18].
- Event logs 30 days, two streaming destinations [S20].
- WhatsApp sending dropped for more countries (25 Sep 2026); Event Log Streaming start events removed from 30 Jan 2026; Email Risk API still beta [S14].
- Docs code samples inconsistent in admin portal and JIT pages (the pages themselves warn of it) [S9, S10].
- No hosted pages [S26]; short framework list [S15].

---

## 4. Kinde

**What it is.** Hosted authentication, user management, billing and feature flags for developers and growing SaaS products. Hosted only.
**Licence.** Service proprietary; SDKs live under the kinde-oss GitHub organisation (licences not checked).

Sources (read 14 Nov 2026):
K0 https://docs.kinde.com/llms.txt · K1 https://kinde.com/pricing/ · K2 https://docs.kinde.com/_llms-txt/authenticate.txt (first 100k of 490k characters read) · K3 https://docs.kinde.com/_llms-txt/build.txt · K4 https://docs.kinde.com/developer-tools/about/our-sdks/ · K5 https://docs.kinde.com/_llms-txt/manage-users.txt (first 100k of 116k) · K6 https://docs.kinde.com/_llms-txt/manage-your-account.txt · K7 https://kinde.com/security/ · K8 https://docs.kinde.com/build/self-service-portal/self-serve-portal-for-orgs/ · K9 https://docs.kinde.com/authenticate/social-sign-in/add-social-sign-in/ · K10 (s) https://docs.kinde.com/mcp-servers/, https://docs.kinde.com/manage-your-apis/about-api-keys/user-api-keys/, https://docs.kinde.com/machine-to-machine-applications/about-m2m/ · K11 https://docs.kinde.com/trust-center/privacy-and-compliance/compliance/ · K12 https://docs.kinde.com/authenticate/manage-authentication/session-management/ · K13 (s) https://docs.kinde.com/build/tokens/token-customization/, https://docs.kinde.com/integrate/webhooks/webhooks-nextjs/, https://docs.kinde.com/integrate/third-party-tools/kinde-supabase/ · K14 https://docs.kinde.com/authenticate/multi-factor-auth/enable-multi-factor-authentication/ · K15 https://docs.kinde.com/get-started/learn-about-kinde/supported-data-regions/ · K16 https://updates.kinde.com/ · K17 (s) https://docs.kinde.com/integrate/third-party-tools/cloudflare-zero-trust/, https://status.kinde.com/ · K18 https://docs.kinde.com/authenticate/enterprise-connections/scim-directory-sync/

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| **Sign-in methods** | | | |
| email and password | yes | Email or username; popular passwords blocked | K2 |
| magic link | no | "Kinde does not currently support magic links" | K2 |
| email one-time code | yes | Default for new businesses; email+password can also offer a code (31 Aug 2026) | K2, K16 |
| SMS one-time code | paid | 10 SMS free; Pro and up uncapped at $0.07 per SMS or bring your own Twilio/Sinch; WhatsApp too | K1, K2 |
| passkeys (WebAuthn) | paid | Pro and up; sign-in only; launched 30 Jun 2026 | K1, K2, K16 |
| social sign-in | yes | 15 built-in: Apple, Bitbucket, Clever, Discord, Facebook, GitHub, GitLab, Google, LinkedIn, Microsoft, Roblox, Slack, Twitch, X/Twitter, Xero | K9 |
| any OpenID Connect provider by configuration | not verified | Only a custom OAuth 2.0 connection is documented; OIDC not named separately | K2 |
| any OAuth 2 provider by configuration | yes | Custom OAuth 2.0 connection | K9, K2 |
| SAML single sign-on | paid | Free and Pro 1 connection; Plus and Scale unlimited; IdP-initiated since 26 Feb 2026 | K1, K16 |
| username sign-in | yes | Case-insensitive | K2 |
| anonymous or guest users | not verified | Not found | K2 |
| Web3 wallet sign-in | not verified | Not found | K2 |
| **Second factor** | | | |
| authenticator app codes (TOTP) | yes | | K14 |
| SMS codes | paid | 10 SMS free on Free, then per-SMS | K14, K1 |
| backup codes | yes | "Enable recovery codes" toggle, on by default | K14 |
| passkey or security key as second factor | not verified | Not listed as an MFA factor | K14 |
| step-up or re-verification | not verified | Not found | K14 |
| **Account management** | | | |
| email verification | yes | Code at sign-up, valid 2 hours | K2 |
| password reset | not verified | Not read | |
| breached-password check | no | "No breach-check feature"; popular-password blocklist and a custom validation workflow only | K2 |
| linking several sign-in methods to one account | yes | Email trust setting per connection; only one enterprise identity per user | K2 |
| user profile screens | partial | Organisation self-serve portal exists; no end-user account page found | K8, K5 |
| self-service account deletion | not verified | Admin or owner deletes; no end-user path found | K5 |
| several email addresses per user | not verified | Several identities allowed; multiple emails not stated | K5 |
| **Sessions** | | | |
| list and revoke devices or sessions | partial | Revoke all sessions for a user by API (`delete:user_sessions`); no listing documented; issued access tokens stay valid until expiry | K12 |
| configurable session lifetime | yes | Persistent or non-persistent cookie, inactivity timeout (default 86,400 s), per-organisation override; no absolute maximum documented | K12 |
| several signed-in accounts at once | not verified | Not covered | K12 |
| custom claims or token templates | yes | Token customisation and workflow `setCustomClaim` | K13(s) |
| impersonation of a user by an admin | no | "Does not currently offer a built-in user impersonation feature" | K5 |
| **Organisations and business customers** | | | |
| organisations or tenants | yes | 5 active orgs free; 50 on paid plans | K1 |
| built-in roles | partial | Kinde-managed `owner` role; defaults per org need Scale | K8, K5 |
| custom roles and permissions | paid | Business-wide roles on all plans; organisation-managed roles need Scale (100 roles, 100 permissions per org) | K5, K8 |
| invitations | yes | Self sign-up can be turned off; portal members can invite | K5, K8 |
| verified domains and automatic joining | not verified | Not covered; enterprise connections route by email domain | K5 |
| per-organisation single sign-on | yes | Enterprise connections recognised by email domain | K5 |
| SCIM or directory sync | not verified | Contradictory: pricing says Scale only (3 included, then $35 per directory); the SCIM docs say Scale and Enterprise; the 30 Oct 2026 changelog says SCIM is "now for every Kinde business". One directory per organisation | K1, K18, K16 |
| a self-service admin portal for the customer's IT staff | partial | Org self-serve portal: SSO setup (marked beta), members, roles, billing, API keys; MFA settings "coming soon"; domains and SCIM not mentioned | K8 |
| audit logs | yes | Retention 1, 7, 14, 30 days by plan; streaming not found | K1 |
| **Developer experience** | | | |
| ready-made interface components | not verified | Sign-in is hosted; no component library page read | K6 |
| hosted sign-in pages | yes | Hosted auth with custom domain on every plan | K1, K6 |
| theming | not verified | Not covered in pages read | K6 |
| translations | not verified | Not covered | K6 |
| framework SDKs | partial | JavaScript, React, Next.js (App and Pages), Remix, TanStack Start, Nuxt, SvelteKit, React Native, Expo, iOS, Android, Flutter; Angular community only. No dedicated Vue or Astro SDK | K4 |
| backend SDKs | yes | Node, TypeScript, Python, PHP, Ruby, Java, .NET, Go, Elixir, Express | K4 |
| database or backend integrations | partial | Supabase (custom OAuth provider) and Convex guides listed in search; Firebase and Postgres adapters not found | K13(s) |
| webhooks | yes | JWT events, retries; billing webhooks too | K13(s), K1 |
| a management API | yes | Management API spec | K0 |
| a command-line tool | not verified | CLI described only on a Kinde comparison page; Terraform provider listed | K13(s), K4 |
| user import and migration | yes | CSV/NDJSON up to 49MB; bcrypt, crypt, md5, sha256, wordpress, pbkdf2, firebase-scrypt, aspnet-identity-v2; guides for Auth0, Firebase, ASP.NET Identity, Supabase | K5 |
| test or development mode | yes | 1 production and 1 non-production environment on every plan | K1 |
| **Machine and API access** | | | |
| API keys for end users | paid | User-level API keys; not on Free; 1.5M validations free then $0.0001 | K1, K10(s) |
| machine-to-machine tokens | yes | 2,000 free (Free) up to 5,000 (Pro) | K1, K10(s) |
| acting as an OpenID Connect or OAuth provider | yes | Used as OIDC provider for Cloudflare Zero Trust; discovery; device flow with OIDC (May 2026) | K17(s) |
| AI agents or MCP servers signing in | yes | Kinde Secure MCP for your APIs (beta, 31 Jul 2026) and a Management MCP server | K10(s), K16 |
| **Protection and compliance** | | | |
| bot protection or CAPTCHA | no | No dedicated feature; workflows may call external checks | K2 |
| rate limiting | not verified | Mentioned only as a side effect of shared social keys | K2 |
| lockout after failed attempts | not verified | Not found | |
| suspicious-device or location checks | not verified | Not found | |
| SOC 2 | yes | Type 2 (AssuranceLab); report on paid plans under NDA | K11 |
| ISO 27001 | yes | ISO 27001:2022 (Compass Assurance) | K11 |
| HIPAA | paid | BAA; Scale only, "price varies" | K1, K11 |
| GDPR tooling and data residency choices | yes | GDPR and CCPA; five regions (Sydney, Oregon, Quebec, Dublin, London) chosen at sign-up, not changeable | K11, K15 |
| **Operations** | | | |
| an admin dashboard | yes | | K6 |
| user management screens | yes | | K5 |
| analytics | partial | Monthly active and total users; plan usage | K6 |
| separate development and production environments | yes | Non-production environments, extra at $3–$5 each | K1 |
| several projects or apps per account | yes | Several businesses; unlimited applications | K6, K1 |
| a self-hosting option | not verified | None found | |
| a published uptime commitment | not verified | Public status page; no numeric SLA found | K17(s) |
| **Extras that sell** | | | |
| billing or subscriptions tied to users or organisations | yes | Plans, portal, metered usage, one-time charges (30 Sep 2026); 0.7% / 0.6% / 0.5% fee by plan | K1, K16 |
| waitlists | not verified | Not found | |
| feature flags or entitlements | yes | 10 free, unlimited on Pro and up | K1 |
| anything else the product charges for | paid | SMS, advanced orgs, extra environments, M2M and API key usage, extra SCIM directories, org-managed roles | K1 |

### Pricing [K1]
- Unit: monthly active users (10,500 free on every plan), monthly active organisations, M2M tokens.
- Free $0; Pro $25/mo; Plus $75/mo; Scale $250/mo. Extra users $0.0175 / $0.0163 / $0.0151 each.
- Active orgs: 5 free (Free), 50 included (paid), then $0.50 / $0.47 / $0.43.
- Paid-only features: passkeys, uncapped SMS, API keys, SOC 2 report (Pro+); unlimited SAML connections, advanced orgs (Plus+); SCIM (see contradiction above), org-managed roles, MFA workflow triggers, HIPAA BAA (Scale).
- The page was truncated and says monthly prices are indicative.

### Known for
- Billing, feature flags and auth in one product at a low entry price [K1].
- Five data regions chosen at sign-up [K15].
- Unique in this set: feature flags with entitlement checks bundled with billing and organisations (shared only with Clerk's billing) [K1].

### Weak points you can evidence
- No magic links, no impersonation, no breached-password check, no bot protection feature [K2, K5].
- Org self-serve SSO setup is beta; org MFA settings are "coming soon" [K8].
- SCIM availability contradicts across pricing, docs and changelog [K1, K18, K16].
- Passkeys sign-in only [K2]. Secure MCP is beta [K16].
- Region cannot be changed after sign-up; no failover across regions [K15].
- Revoking sessions leaves issued access tokens valid until expiry [K12].
- Users with an enterprise identity cannot hold other identity types [K5].
- Angular SDK community-only [K4].

---

## 5. Descope

**What it is.** Hosted authentication built around a visual "Flows" editor, with tenants, SSO, agentic identity and MCP support, for developers and enterprises. Hosted; the hosted login app has a self-host template.
**Licence.** Service proprietary; SDK licences not checked.

Sources (read 14 Nov 2026):
D1 https://descope.com/pricing · D2 https://docs.descope.com/llms.txt · D3 https://docs.descope.com/auth-methods/oauth · D3b https://docs.descope.com/auth-methods/oauth/providers · D4 https://docs.descope.com/auth-methods/passkeys · D5 https://docs.descope.com/auth-methods/otp · D6 https://docs.descope.com/auth-methods/passwords · D7 https://docs.descope.com/auth-methods/sso · D8 https://docs.descope.com/mcp · D9 https://docs.descope.com/fedramp · D10 https://docs.descope.com/fraud-protection · D11 https://docs.descope.com/rate-limiting · D12 https://docs.descope.com/user-impersonation · D13 https://docs.descope.com/auth-methods/auth-apps · D14 https://docs.descope.com/backend-sdk · D15 https://docs.descope.com/client-sdk · D16 https://docs.descope.com/authorization/role-based-access-control · D17 https://docs.descope.com/audit-trails-and-integrations · D18 https://docs.descope.com/management/project-settings/multi-regional · D19 https://docs.descope.com/migrate · D20 https://docs.descope.com/cli · D21 https://www.descope.com/security-compliance · D22 (s) https://docs.descope.com/mobile-sdk · D23 (s) https://docs.descope.com/authorization/session-management · D24 (s) https://docs.descope.com/management/user-management/anonymous-users, https://docs.descope.com/auth-hosting-app

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| **Sign-in methods** | | | |
| email and password | yes | Max length 64; per-tenant policy | D6 |
| magic link | yes | Also "Enchanted Link" and embedded link | D2, D13 |
| email one-time code | yes | | D5 |
| SMS one-time code | yes | SMS and voice; 100 per month through Descope on every plan, then your own connector | D5, D1 |
| passkeys (WebAuthn) | yes | Platform or external keys; several per user; 90-second prompt timeout | D4 |
| social sign-in | partial | Guide page lists 12 (the page may be truncated): Apple, Ethereum Wallet, Facebook, GitHub, Google, ID.me, KakaoTalk, LINE, Login.gov, Microsoft, Spotify, TikTok. Built-in Google app capped at 100 logins/month; others need your own app | D3b, D3 |
| any OpenID Connect provider by configuration | yes | Custom OAuth Provider guide covers any OAuth or OIDC provider | D3b |
| any OAuth 2 provider by configuration | yes | Same guide | D3b |
| SAML single sign-on | paid | Per tenant; connections limited by plan: 3 Free, 5 Pro, 10 Growth | D7, D1 |
| username sign-in | yes | Via Custom Login ID component | D6 |
| anonymous or guest users | paid | Anonymous session JWTs; 1M on Growth, unlimited on Enterprise | D24, D1 |
| Web3 wallet sign-in | yes | Ethereum Wallet | D3b |
| **Second factor** | | | |
| authenticator app codes (TOTP) | yes | Delete TOTP seed in console | D13 |
| SMS codes | yes | SMS OTP as a flow step; adaptive MFA on all plans | D5, D1 |
| backup codes | not verified | "Recovery Codes" page exists in the sidebar; not read | D13 |
| passkey or security key as second factor | yes | Passkey step-up action | D4 |
| step-up or re-verification | yes | Step-up included on all plans | D4, D1 |
| **Account management** | | | |
| email verification | not verified | Not read | |
| password reset | yes | Send reset, expire password, replace password actions | D6 |
| breached-password check | not verified | Not covered on the passwords page | D6 |
| linking several sign-in methods to one account | not verified | No native linking page found | D24 |
| user profile screens | not verified | Not read | |
| self-service account deletion | partial | Backend and CLI delete; end-user self-deletion not found | D24 |
| several email addresses per user | not verified | Not read | |
| **Sessions** | | | |
| list and revoke devices or sessions | partial | `logout` and `logoutAll`; no list-sessions API found (only authentication history) | D23 |
| configurable session lifetime | yes | Refresh timeout, inactivity timeout, per-tenant and per-flow overrides; refresh token rotation on Pro and up | D23 |
| several signed-in accounts at once | not verified | Not covered | D23 |
| custom claims or token templates | yes | Custom Claims flow action and JWT templates | D23 |
| impersonation of a user by an admin | yes | `Impersonate` permission, user consent option, `act.sub` claim; plan not stated | D12 |
| **Organisations and business customers** | | | |
| organisations or tenants | yes | 10 active tenants free, 35 Pro, 100 Growth | D1, D2 |
| built-in roles | partial | Preconfigured Tenant Admin; built-in permissions SSO Admin, Super User, User Admin, Impersonate | D16 |
| custom roles and permissions | yes | Project-level and tenant-level roles; no numeric limit stated | D16, D1 |
| invitations | not verified | Not read | |
| verified domains and automatic joining | partial | Email-domain routing to a tenant's IdP; a JIT provisioning guide exists; auto-join not described | D7 |
| per-organisation single sign-on | yes | "SSO is configured per tenant" | D7 |
| SCIM or directory sync | not verified | Contradictory: plan cards put SCIM under Growth, the comparison table says all plans | D1, D7 |
| a self-service admin portal for the customer's IT staff | yes | SSO Setup Suite: send IT admin a link; covers mapping, test and SCIM. Listed under Pro | D7, D1 |
| audit logs | yes | 1 week Free, 1 month Pro and Growth; external connectors from Growth; webhook is batched and delayed | D1, D17 |
| **Developer experience** | | | |
| ready-made interface components | yes | Flows and Descope Components (web components) | D2, D15 |
| hosted sign-in pages | yes | Auth Hosting app in every project | D24(s) |
| theming | yes | Style and theme (light, dark, os) | D24(s) |
| translations | partial | Localisation page exists; Flow component takes a `locale` prop; page body not read | D24(s) |
| framework SDKs | partial | Web JS, React, Vue, Angular, Next.js; mobile Swift, Kotlin, Flutter, React Native (Expo needs a custom dev build). Svelte, Nuxt, Astro, Remix, TanStack not listed | D15, D22(s) |
| backend SDKs | yes | Node.js, Python, Go, Java, Ruby, PHP, .NET | D14 |
| database or backend integrations | partial | Firebase and Supabase through external-token connectors; Convex not found | D22(s) |
| webhooks | yes | Webhook connectors, audit webhook, backend webhooks from flows | D2 |
| a management API | yes | REST Management API | D2 |
| a command-line tool | yes | `descope` management CLI and `create-descope-app` | D20 |
| user import and migration | yes | Guides for Auth0, Okta CIS, Azure AD B2C, Cognito, Firebase, Ping, Stytch, Frontegg, Keycloak, Clerk, Shopify; many hash types; session migration Auth0 and Okta only | D19 |
| test or development mode | partial | Test users counted on the plan (5, 100, 500); CI/CD projects 3 on Pro; no dedicated page read | D1 |
| **Machine and API access** | | | |
| API keys for end users | not verified | Access keys for M2M exist; end-user keys not found | D11 |
| machine-to-machine tokens | yes | 10,000 exchanges free | D1, D11 |
| acting as an OpenID Connect or OAuth provider | yes | Inbound Apps and Federated Apps (1 OIDC on Free, SAML/OIDC on Pro) | D1, D2 |
| AI agents or MCP servers signing in | yes | Authorisation server for MCP with DCR and CIMD; Agentic Identity Hub; Express and Python MCP SDKs | D8 |
| **Protection and compliance** | | | |
| bot protection or CAPTCHA | yes | Bot Trap free; reCAPTCHA, Turnstile, hCaptcha, Arkose, Fingerprint connectors; needs Flows | D10 |
| rate limiting | yes | By IP for most calls (not per user); numbers published; not user-configurable | D11 |
| lockout after failed attempts | not verified | No account lockout described; OTP attempt cap is configurable | D11, D5 |
| suspicious-device or location checks | yes | `impossibleTravel`, `vpnDetected`, `trustedDevice` risk signals | D10 |
| SOC 2 | yes | Type 2 | D21 |
| ISO 27001 | yes | | D21 |
| HIPAA | paid | Compliant; BAA listed under Growth | D21, D1 |
| GDPR tooling and data residency choices | paid | GDPR compliant; seven regions (US, EU, UK, Canada, Singapore, Australia, Brazil) selectable on Growth and Enterprise | D21, D18 |
| **Operations** | | | |
| an admin dashboard | yes | Console | D17 |
| user management screens | yes | Console users table | D16 |
| analytics | not verified | Not found | |
| separate development and production environments | partial | Projects and CI/CD projects; no dedicated page read | D1 |
| several projects or apps per account | yes | Projects: 3 on Pro, 10 Growth, unlimited Enterprise | D1 |
| a self-hosting option | not verified | Only the hosted login app can be self-hosted from a template | D24(s) |
| a published uptime commitment | paid | 99% Free, 99.99% Pro and up | D1 |
| **Extras that sell** | | | |
| billing or subscriptions tied to users or organisations | not verified | Not found | |
| waitlists | not verified | Not found | |
| feature flags or entitlements | not verified | Not found | |
| anything else the product charges for | paid | SMS packages, FedRAMP High add-on, M2M exchanges, inbound/outbound app tokens, Google One Tap (Pro), premium support | D1 |

### Pricing [D1]
- Unit: monthly active users; also active tenants (2+ users and one login), SSO connections, federated apps, M2M exchanges, monthly active clients (inbound apps/MCP) and outbound tokens.
- Free Forever $0: 7,500 MAU, 10 tenants, 3 SSO connections. Pro from $249/mo billed annually: 10,000 MAU, 35 tenants, 5 SSO. Growth from $799/mo billed annually: 25,000 MAU, 100 tenants, 10 SSO. Enterprise custom.
- Free has no overage (must upgrade); paid plans charge overage but rates are not published on the page.
- Plan-gated: SOC 2 report (Pro), HIPAA BAA and data residency (Growth), FedRAMP High (add-on, Growth and Enterprise), external audit connectors (Growth).
- The page contradicts itself on several features (plan cards vs comparison table) and has a wrong Pro MAU figure in the overage example.
- Startups: Pro free for one year.

### Known for
- Visual Flows editor for building sign-in journeys [D2].
- Seven selectable data regions, and FedRAMP High authorisation [D18, D9].
- Unique in this set: FedRAMP High; connectors for external CAPTCHA and fraud providers inside flows [D9, D10].

### Weak points you can evidence
- Free plan has hard limits and no overage [D1].
- SMS beyond 100 per month stops unless you bring a connector [D1].
- Built-in Google social login capped at 100 logins per month [D3].
- Fraud protection works only inside Flows [D10].
- Rate limits keyed by IP, no per-user limit, no user setting; Flows doc says 200 tasks but also "100 task soft limit" [D11].
- Session migration only from Auth0 and Okta [D19].
- Expo needs a custom dev build [D22(s)]. Audit webhook is batched and delayed [D17].
- Pricing page contradictory on SCIM, custom domain and other features [D1].
- Changelog page is rendered by script and returned nothing, so deprecations were not checked [https://docs.descope.com/changelog redirect to https://ideas.descope.works/changelog].

---

## 6. PropelAuth

**What it is.** Hosted authentication for multi-tenant B2B products with organisations, SSO, SCIM, impersonation, API keys and MCP authentication. Hosted, and "BYO", a self-hosted sidecar that adds sessions, SSO, SCIM and passkeys next to existing auth [P19(s)].
**Licence.** Service proprietary; BYO runs under a licence key and separate self-hosted terms (https://www.propelauth.com/self-hosted-terms).

Sources (read 14 Nov 2026):
P1 https://www.propelauth.com/pricing · P2 https://www.propelauth.com/ · P3 https://docs.propelauth.com/ · P4 https://docs.propelauth.com/overview/authentication/login-methods · P5 https://docs.propelauth.com/sso/social-login · P6 https://docs.propelauth.com/overview/basics/organizations · P7 https://docs.propelauth.com/overview/authentication/saml · P8 https://docs.propelauth.com/overview/user-management/session-management · P9 https://docs.propelauth.com/overview/user-management/user-impersonation · P10 https://docs.propelauth.com/mcp-authentication/overview · P11 https://docs.propelauth.com/migrations · P12 https://docs.propelauth.com/changelog · P13 https://docs.propelauth.com/api-key-authentication · P14 https://docs.propelauth.com/overview/basics/hosted-pages · P15 https://docs.propelauth.com/overview/authorization/managing-roles-permissions · P16 https://docs.propelauth.com/reference · P17 (s) https://docs.propelauth.com/overview/authentication/step-up-mfa, https://docs.propelauth.com/changelog · P18 (s) https://www.propelauth.com/features/security, https://status.propelauth.com/ · P19 (s) https://docs.byo.propelauth.com/, https://docs.byo.propelauth.com/production-deployment/deploying/ · P20 (s) https://byo.propelauth.com/

### Checklist

| Item | Status | Detail | Source |
|---|---|---|---|
| **Sign-in methods** | | | |
| email and password | yes | Defaults: breached passwords blocked, minimum 8, lockout after 10 failures in 24 hours | P4 |
| magic link | yes | Link expires after 2 hours by default; email expiry up to 3 months (21 Aug 2026) | P4, P12 |
| email one-time code | partial | Hosted page can verify a "one-time password"; page barely covers it | P4 |
| SMS one-time code | not verified | Not covered for sign-in; SMS only as MFA | P4, P1 |
| passkeys (WebAuthn) | partial | None found in the hosted product; BYO has passkeys for MFA or passwordless | P4, P20(s) |
| social sign-in | yes | 13: Apple, Atlassian, GitHub, GitLab, Google, LinkedIn, Microsoft, Outreach, QuickBooks Online, Salesforce, Salesloft, Slack, Xero | P5 |
| any OpenID Connect provider by configuration | partial | Generic OIDC for enterprise SSO per organisation; not for social login | P7, P5 |
| any OAuth 2 provider by configuration | not verified | Social page mentions no custom provider | P5 |
| SAML single sign-on | paid | Not on Free; unlimited on Growth and up | P1, P7 |
| username sign-in | not verified | Not covered | P4 |
| anonymous or guest users | not verified | Not covered | P4 |
| Web3 wallet sign-in | not verified | Not covered | P4 |
| **Second factor** | | | |
| authenticator app codes (TOTP) | yes | Free | P1 |
| SMS codes | paid | Growth and up; released 16 Jun 2025 | P1, P17(s) |
| backup codes | yes | Shown after setup | P17(s) |
| passkey or security key as second factor | no | Hosted product: none found; BYO yes | P20(s) |
| step-up or re-verification | paid | Step-Up MFA on Growth and up, released 14 Apr 2025 | P17(s) |
| **Account management** | | | |
| email verification | yes | Email confirmation flow | P14 |
| password reset | yes | Hosted flow | P14 |
| breached-password check | yes | Default | P4 |
| linking several sign-in methods to one account | yes | Auto-linked by matching email; optional social account linking | P4 |
| user profile screens | yes | `/account/settings`: email, profile, password, 2FA, sessions | P14 |
| self-service account deletion | not verified | Not found | P14 |
| several email addresses per user | not verified | Users can change email; multiple not stated | P14 |
| **Sessions** | | | |
| list and revoke devices or sessions | yes | Setting to enable; users manage their own on the account page | P8 |
| configurable session lifetime | yes | Fixed or sliding duration; per-organisation cap | P8 |
| several signed-in accounts at once | not verified | Not mentioned | P8 |
| custom claims or token templates | not verified | Not discussed | P8 |
| impersonation of a user by an admin | paid | Paid plans (Growth and up); advanced controls and configurable length on Growth Plus; approvals, Slack/email alerts, org allowlists | P9, P1 |
| **Organisations and business customers** | | | |
| organisations or tenants | yes | Unlimited on every plan; one user can belong to several | P1, P6 |
| built-in roles | partial | New projects start with one role mapping; no named defaults | P15 |
| custom roles and permissions | yes | Free; internal (hidden) roles on Growth and up; role mappings 1 / 3 / unlimited | P15, P1 |
| invitations | yes | | P6 |
| verified domains and automatic joining | partial | Auto-join by email domain at lowest role; "does not mention a domain verification process" | P6 |
| per-organisation single sign-on | yes | Multiple SSO and SCIM connections per org (10 Aug 2026) | P6, P12 |
| SCIM or directory sync | paid | Growth Plus, $100 per connection; 3 free in test environments | P1, P12 |
| a self-service admin portal for the customer's IT staff | yes | Org Settings page and a setup link that needs no login | P7 |
| audit logs | yes | 30 / 60 / 90 days; export $50 per connection; org audit-log page | P1, P14 |
| **Developer experience** | | | |
| ready-made interface components | yes | Component library at ui.propelauth.com | P2, P14 |
| hosted sign-in pages | yes | Login, signup, account, org pages | P14 |
| theming | yes | Look & Feel; dark mode is a second theme you design | P14 |
| translations | not verified | Not mentioned | P14 |
| framework SDKs | partial | React, JavaScript, Next.js (App and Pages), Remix named on the site; Vue, Svelte, Astro, TanStack, Expo, native mobile not listed | P16, P2 |
| backend SDKs | yes | Node, Python, Go, Rust, .NET, Express, FastAPI, Flask, Django REST, Actix, Axum, Cloudflare Workers; site also names Spring Boot and Laravel | P16, P2 |
| database or backend integrations | not verified | A Supabase and Next.js example only | P3 |
| webhooks | yes | e.g. `org.created` event; no webhooks page in the reference index | P6, P16 |
| a management API | yes | User, organisation and API key APIs | P16 |
| a command-line tool | not verified | Not found | |
| user import and migration | yes | CSV or API; bcrypt, argon2id, pbkdf2 variants; keeps TOTP secrets; guides for Auth0, Clerk, Cognito, Firebase, Supabase; SSO migration manual | P11 |
| test or development mode | yes | Test environment on every plan; staging on Growth and up | P1 |
| **Machine and API access** | | | |
| API keys for end users | paid | Personal, organisation and generic keys; not on Free; 1.5M validations then $0.0001 | P13, P1 |
| machine-to-machine tokens | partial | Pricing labels API keys "(M2M)"; no client-credentials flow page found | P1 |
| acting as an OpenID Connect or OAuth provider | partial | OAuth 2.1 authorisation server for MCP clients; no general "Login with" provider found | P10 |
| AI agents or MCP servers signing in | yes | CIMD recommended, DCR "currently deprecated"; Enterprise MCP $50 per connection | P10, P1, P12 |
| **Protection and compliance** | | | |
| bot protection or CAPTCHA | not verified | Not found | |
| rate limiting | partial | API key rate limits need an add-on; login rate limits not found | P13 |
| lockout after failed attempts | yes | 10 failures in 24 hours by default | P4 |
| suspicious-device or location checks | not verified | Not found | |
| SOC 2 | yes | Type 2 (Sensiba LLP); report on Growth and up | P18(s), P1 |
| ISO 27001 | not verified | Not found | |
| HIPAA | not verified | Not mentioned on pricing or security results | P1, P18(s) |
| GDPR tooling and data residency choices | partial | Will sign DPAs; no data residency option found | P18(s) |
| **Operations** | | | |
| an admin dashboard | yes | Redesigned 26 Oct 2026 | P12 |
| user management screens | yes | Users and orgs pages, bulk actions | P12 |
| analytics | partial | User Insights; Data Explorer add-on (price not listed) | P15, P1 |
| separate development and production environments | yes | Test, staging (Growth+), production | P1 |
| several projects or apps per account | not verified | Not found | |
| a self-hosting option | yes | BYO sidecar, Postgres, Docker image, licence key (adds sessions, SSO, SCIM, passkeys beside existing auth) | P19(s) |
| a published uptime commitment | partial | No SLA on the pricing page; custom SLAs on Enterprise; status page showed 99.996% for Authentication | P1, P18(s) |
| **Extras that sell** | | | |
| billing or subscriptions tied to users or organisations | no | None found; docs suggest listening for `org.created` to link Stripe | P6 |
| waitlists | yes | Waitlist users unlimited on every plan | P2, P1 |
| feature flags or entitlements | not verified | Not found | |
| anything else the product charges for | paid | SCIM $100/connection, audit export $50/connection, Enterprise MCP $50/connection, API key validations, Advanced API Keys and Data Explorer add-ons, BYO licence | P1 |

### Pricing [P1]
- Unit: monthly active users (users who log in). Organisations, collaborators and waitlist users unlimited on every plan.
- Free $0: 10,000 MAU, email support. Growth $150/mo: 10,000 MAU, then $0.05 per user, prioritised email. Growth Plus $500/mo: 10,000 MAU, volume discounts, shared Slack room. Past 10,000 on Free sends an email; logins are not blocked.
- Paid-only: SSO, SMS MFA, impersonation, staging, SOC 2 report, branding removal, step-up MFA, API keys, MCP auth (Growth and up); SCIM, MFA enforcement, advanced impersonation (Growth Plus).
- Add-ons: Advanced API Keys, Data Explorer (no prices listed).
- Startups: Growth free for six months or half price for a year.

### Known for
- B2B multi-tenant focus with unlimited organisations and a self-serve SSO setup link [P2, P7].
- AI-native pitch and MCP authentication including enterprise-controlled access [P2, P10].
- Unique in this set: a self-hosted BYO option that bolts SSO, SCIM and sessions onto existing auth [P19(s)].

### Weak points you can evidence
- No SSO or SMS MFA on Free; impersonation paid [P1].
- OIDC connections cannot map roles or custom user properties [P7].
- IdP-initiated login not covered; SSO connection migration is manual [P7, P11].
- DCR for MCP is "currently deprecated" [P10].
- Only 13 social providers; no custom social provider [P5].
- No hosted passkeys or hosted-product MFA passkeys found [P20(s)].
- Narrow framework list [P16]. Newest changelog entry is 26 Oct 2026 [P12].
- Multi-role mode is permanent once enabled [P15].

---

## Across this set

(Stated only from the tables above.)

### Table stakes: all six have it
- Email and password; social sign-in; authenticator-app (TOTP) second factor.
- SAML single sign-on (limits and prices differ; PropelAuth, Clerk, Stytch, Descope, WorkOS and Kinde all gate it by connection count or plan).
- Organisations or tenants, custom roles and permissions (Clerk and Kinde gate custom roles by plan), and per-organisation SSO.
- Webhooks, a management API, user import with password hashes, and MCP or AI-agent sign-in support.
- SOC 2 (Clerk, WorkOS, Stytch, Kinde, Descope, PropelAuth), and a GDPR position (DPA at minimum).
- Almost all: email one-time code (PropelAuth partial), impersonation (not Kinde), breached-password check (not Kinde, Descope not verified), invitations (Descope not verified), M2M tokens (PropelAuth partial).

### Paid-plan features: what people pay for
- Enterprise SSO and SCIM, by connection: WorkOS $125 per connection; Clerk $75 beyond the first; Stytch $125 beyond 5; Kinde Plus/Scale; PropelAuth Growth/Growth Plus ($100 SCIM); Descope by plan connection counts.
- SMS: Clerk Pro, Kinde beyond 10 messages, PropelAuth Growth, Descope beyond 100 messages.
- Passkeys: Clerk Pro, Kinde Pro. MFA: Clerk Pro. Step-up: PropelAuth Growth.
- Impersonation: Clerk add-on, PropelAuth Growth.
- Audit log retention and streaming: Clerk Business, WorkOS per stream and per 1M events, Kinde retention by plan, PropelAuth retention and export, Descope retention and streaming from Growth.
- Custom roles and verified domains: Clerk B2B add-on; org-managed roles: Kinde Scale.
- Bot, device and fraud checks: Clerk Protect, WorkOS Radar, Stytch add-ons.
- Compliance and promises: SOC 2 report (Clerk Business, Kinde Pro, PropelAuth Growth, Descope Pro), HIPAA BAA (every competitor except PropelAuth, not verified), uptime SLA (Clerk Enterprise, WorkOS Annual Credits, Stytch Enterprise, Descope Pro, PropelAuth custom).
- Data residency choice: Descope Growth; Kinde at creation; others US-only or not found.

### What most sets the leaders apart
1. **Enterprise onboarding without your team.** Self-service admin portal with per-organisation SSO and SCIM: WorkOS, Stytch, Descope and PropelAuth have it clearly; Kinde's is partly beta; Clerk's is only on its roadmap as completed.
2. **Agent and MCP authentication.** Every competitor has something, but depth varies: WorkOS Connect with token exchange, Stytch Connected Apps, Descope's Agentic Identity Hub, Clerk's agent beta, PropelAuth enterprise MCP, Kinde Secure MCP (beta).
3. **Billing and entitlements in the auth product.** Only Clerk Billing and Kinde (billing plus feature flags) have it.
4. **Where the data lives.** Descope (seven regions, FedRAMP High) and Kinde (five regions) offer choice; Clerk, Stytch and WorkOS are US-only per their pages.
5. **Free allowance.** WorkOS 1,000,000 free monthly users, Clerk 50,000 retained users, against 7,500–10,500 elsewhere.
6. **Self-hosting.** Only PropelAuth BYO.

### Surprises
- WorkOS gives 1,000,000 free users and charges per enterprise connection instead.
- Stytch is now owned by Twilio (closed 14 Nov 2025) and its compliance documents sit in Twilio's trust hub.
- Kinde's SCIM availability is stated three different ways.
- Clerk's audit trail for admin actions only started 24 Aug 2026 and its audit-logs roadmap item is unfinished.
- WorkOS and Kinde offer no magic links; both send one-time codes instead.

---

## What I could not verify

| Competitor | Row | Why |
|---|---|---|
| Clerk | password reset | No dedicated page read; only a reset step inside the breached-password flow |
| Clerk | self-hosting | No page found either way |
| Clerk | social count | Docs give no number; SDK type list used |
| WorkOS | SMS sign-in, any OAuth 2 provider, username, anonymous, Web3, backup codes | Pages read are silent |
| WorkOS | rate limiting, ISO 27001, analytics, several apps, self-hosting, billing, waitlists | Not found on pages read |
| WorkOS | feature flags | Only a changelog headline |
| Stytch | username, anonymous, any OAuth 2 provider, backup codes, linking, profile screens, self-deletion, several emails | Not covered on pages read |
| Stytch | CLI, API keys for end users, analytics, several projects, self-hosting, billing, waitlists, feature flags | Not found |
| Stytch | test environment | Only rate-limit page mentions it |
| Kinde | OIDC by configuration, anonymous, Web3, passkey as second factor, step-up | Not found on pages read (the authentication page read was 100k of 490k characters) |
| Kinde | SCIM | Pricing, SCIM docs and changelog contradict each other |
| Kinde | password reset, deletion, several emails, verified domains, components, theming, translations, CLI | Not covered in pages read |
| Kinde | rate limiting, lockout, suspicious-device checks, self-hosting, SLA, waitlists | Not found |
| Descope | email verification, breached password, linking, profile screens, several emails, invitations, backup codes, lockout | Pages read are silent |
| Descope | SCIM | Pricing cards and comparison table disagree |
| Descope | API keys for end users, analytics, billing, waitlists, feature flags, self-hosting | Not found |
| Descope | changelog and deprecations | Page is script-rendered and came back empty |
| PropelAuth | SMS sign-in, username, anonymous, Web3, OAuth 2 provider, custom claims, several accounts, deletion, several emails | Not covered |
| PropelAuth | bot protection, suspicious-device checks, ISO 27001, HIPAA, translations, CLI, feature flags, several projects | Not found |
| PropelAuth | passkeys in hosted product | Only BYO mentions passkeys; no hosted page found |
| All | Several rows marked "(s)" | Found through search result summaries; the page itself was not opened |
