# Large platform and enterprise authentication services

Competitors: Auth0, Supabase Auth, Firebase Authentication with Google Cloud Identity Platform, Amazon Cognito, Frontegg, Microsoft Entra External ID.

All pages read on 14 November 2026, from each product's own documentation, pricing page, changelog, repository or official blog. Each section ends with a numbered source list. A bracketed number in a table row, for example [4], points to that list.

Cell values: **yes**, **no**, **partial**, **paid** (plan or add-on named), **not verified**.

- "No" means the product's own page says so, or it is absent from a feature table that is meant to be complete.
- "Not verified" means I could not find the answer on a page I could read. It does not mean the answer is no.
- Where a row rests on a search-result summary of an official page rather than on the page text, it is marked (search summary).
- Prices are in US dollars and are as shown on the cited page on 14 November 2026.

---

## 1. Auth0 (by Okta)

**What it is.** Hosted customer identity service sold to developers and to B2C and B2B software companies, with separate B2C and B2B price lists. Hosted only, with a "Private Deployment" add-on on Enterprise [1]. The SDKs are open source, for example `nextjs-auth0` under MIT [10].

### Checklist

| Item | Status | Detail | Src |
|---|---|---|---|
| **Sign-in methods** | | | |
| Email and password | yes | Identifier plus password | [2] |
| Magic link | partial | Email magic link works only in Classic Login, not Universal Login | [3] |
| Email one-time code | yes | Universal Login, Classic, embedded | [3] |
| SMS one-time code | yes | Same page as email codes | [3] |
| Passkeys (WebAuthn) | yes | Pricing lists "Passkeys and passwordless" in all plans | [1] |
| Social sign-in | partial | Docs give no count and send you to the Marketplace or Dashboard. Count and top ten: not verified | [5] |
| Any OIDC provider by configuration | not verified | I did not read an enterprise-OIDC page | |
| Any OAuth 2 provider by configuration | yes | Custom social connection through a generic OAuth2 page | [5] |
| SAML single sign-on | yes | Enterprise connections: 1 free, 3 Essentials, 5 Professional, plus $100 a month each | [1][2] |
| Username sign-in | yes | Identifier can be username, email or phone | [2] |
| Anonymous or guest users | partial | "Anonymous Sessions" is in Beta (20 Jul 2026). I found no anonymous accounts | [8][12] |
| Web3 wallet sign-in | not verified | | |
| **Second factor** | | | |
| Authenticator app (TOTP) | yes | | [4] |
| SMS codes | yes | Voice codes too | [4] |
| Backup codes | yes | "Recovery codes" | [4] |
| Passkey or security key as second factor | yes | WebAuthn security keys and device biometrics | [4] |
| Step-up or re-verification | yes | Action plus `acr_values` request, then check the `amr` claim | [18] (search summary) |
| **Account management** | | | |
| Email verification | not verified | | |
| Password reset | yes | | [2] |
| Breached-password check | paid | Basic detection from Professional. Enhanced password protection from Professional | [1][7] |
| Linking several sign-in methods | yes | Account linking merges duplicate profiles | [3] |
| User profile screens | partial | My Account API and Universal Components exist. A December 2025 blog said Limited Early Access. Current status not confirmed | [17] (search summary) |
| Self-service account deletion | not verified | No delete-account endpoint in the My Account API list | [17] (search summary) |
| Several emails per user | not verified | | |
| **Sessions** | | | |
| List and revoke sessions | yes | Management API: list, revoke one, end all. Dashboard not stated | [8] |
| Configurable session lifetime | yes | Tenant level, via Dashboard, API or Actions | [8] |
| Several signed-in accounts at once | not verified | | |
| Custom claims or token templates | yes | Actions. "Actions access token scope customization" GA 9 Oct 2026 | [9][12] |
| Impersonation | not verified | The official page I tried returned 404. Only forum threads say it is deprecated, and forums are not evidence | |
| **Organisations and business customers** | | | |
| Organisations or tenants | yes | Free 5, Essentials B2C 10, Essentials B2B and Professional B2B unlimited ("subject to system limitations") | [1][6] |
| Built-in roles | not verified | Members can be given roles. "Organization-level roles" is Early Access (29 Jul 2026) | [6][12] |
| Custom roles and permissions | yes | RBAC with roles per organisation member | [2][6] |
| Invitations | yes | Member management component handles invitations and roles | [6][16] (search summary) |
| Verified domains and automatic joining | yes | DNS TXT verification, domain discovery, `assign_membership_on_login` | [15] (search summary) |
| Per-organisation single sign-on | yes | Enterprise connection enabled per organisation. Home Realm Discovery from Essentials (B2B) | [1][6] |
| SCIM or directory sync | yes | Inbound SCIM "included in all plans". Inbound SCIM Groups GA 5 Jun 2026 | [1][12] |
| Self-service admin portal for customer IT | yes | Self-service enterprise configuration assistant, with domain verification. "Universal Portals" is Developer Preview | [12][15] (search summary) |
| Audit logs | yes | Retention 1, 5, 10 and 30 days on Free, Essentials, Professional, Enterprise. Log streams 0, 1, 2, 2 | [1] |
| **Developer experience** | | | |
| Ready-made components | yes | Universal Components (web and Android). UI component repos for iOS, Android and TypeScript | [10][16] |
| Hosted sign-in pages | yes | Universal Login | [9] |
| Theming | yes | Branding section, Forms, page templates | [9] |
| Translations | yes | About 80 languages, text editable through Dashboard or API | [14] (search summary) |
| Next.js | yes | `nextjs-auth0`, MIT | [10] |
| React | not verified | Repo list was cut off before `auth0-react` | [10] |
| Remix or React Router | yes | `@auth0/auth0-react-router`, server-side session | [13] (search summary) |
| TanStack Start | yes | `@auth0/auth0-tanstack-start-react` | [13] (search summary) |
| Vue or Nuxt | yes | `auth0-vue`. Nuxt SDK is Beta | [10][13] |
| Svelte | not verified | Not found | |
| Astro | not verified | Not found | |
| Expo or React Native | yes | `react-native-auth0`, needs a development build | [13] (search summary) |
| Native iOS | not verified | Only Guardian.swift (MFA toolkit) seen | [10] |
| Native Android | not verified | Only Guardian.Android seen | [10] |
| Flutter | yes | `auth0_flutter` | [13] (search summary) |
| Backend SDKs | partial | Seen: Node and JavaScript, Python (API, server, AI), .NET, Ruby, Hono, Passport. Java, PHP, Go not verified | [10] |
| Database or backend integrations | partial | Custom database connections from Professional. No named Convex, Supabase or Firebase integration seen | [1] |
| Webhooks | partial | Log Streams, Event Streams and Hooks listed in the Management API. Hooks are on the Node 18 runtime that is being deprecated | [9][12] |
| Management API | yes | | [9] |
| Command-line tool | yes | Auth0 CLI. "Agent Mode" added 21 Oct 2026 | [9][12] |
| User import and migration | yes | Management API Jobs listed. Details not read | [9] |
| Test or development mode | partial | Several tenants per plan (1, 3, 12, unlimited). No test mode seen | [1] |
| **Machine and API access** | | | |
| API keys for end users | not verified | | |
| Machine-to-machine tokens | paid | 1,000 included on Free and Essentials, 5,000 on Professional. $40 per extra 10,000 | [1] |
| Acting as OIDC or OAuth provider | yes | Certified FAPI OpenID Provider | [11] |
| AI agents or MCP signing in | yes | "Auth for MCP", Token Vault, CIBA. AI Agents add-on costs 50% of the base price | [1][9] |
| **Protection and compliance** | | | |
| Bot protection or CAPTCHA | paid | CAPTCHA on suspicious IPs per the docs. Pricing lists "Bot Detection" as Enterprise-only. The two pages do not say the same | [1][7] |
| Rate limiting | partial | Suspicious IP throttling in all plans. "Custom Rate Limits" Early Access | [1][12] |
| Lockout after failed attempts | yes | Brute-force protection in all plans | [1][7] |
| Suspicious device or location checks | paid | Adaptive MFA, an Enterprise add-on | [1] |
| SOC 2 | yes | Type 2 | [11] |
| ISO 27001 | yes | Also 27017 and 27018 | [11] |
| HIPAA | paid | BAA on request. Pricing lists HIPAA/BAA as an Enterprise add-on. Not on Azure deployments | [1][11] |
| GDPR tooling and data residency | partial | "GDPR ready". Residency regions not covered by the page I read. Private Deployment is Enterprise | [1][11] |
| **Operations** | | | |
| Admin dashboard | yes | | [7] |
| User management screens | yes | Dashboard user search | [12] |
| Analytics | partial | Overview lists funnels and retention. Not looked at further | [2] |
| Separate development and production | yes | Separate tenants | [1] |
| Several projects or apps per account | yes | Tenants 1 / 3 / 12 / unlimited | [1] |
| Self-hosting option | partial | "Private Deployment", Enterprise only. No self-install | [1] |
| Published uptime commitment | paid | 99.99% SLA, Enterprise only | [1] |
| **Extras that sell** | | | |
| Billing or subscriptions | not verified | | |
| Waitlists | not verified | | |
| Feature flags or entitlements | partial | "Org-to-app entitlement" Early Access. Fine-grained authorisation (FGA) is a separate product | [2][12] |
| Anything else charged for | paid | AI Agents add-on, M2M tokens, extra SSO connections, Enterprise MFA, Actions beyond plan limits | [1] |

### Pricing [1]

- Unit: monthly active users (MAU). Paid plans sell only at fixed tiers. Usage between tiers is billed at the next tier up. Yearly billing is 11 times the monthly price.
- Free: $0, up to 25,000 MAU, no card. Organisations 5, one enterprise connection, one custom domain, one-day log retention.
- B2C, from 500 MAU: Essentials $35 a month, Professional $240. Examples: 10,000 MAU is $700 (Essentials) or $1,600 (Professional). 20,000 MAU is $1,400 or $3,200. Essentials stops at 50,000 MAU, Professional at 20,000, then "contact us".
- B2B, from 500 MAU: Essentials $150 a month, Professional $800. Examples: 10,000 MAU is $2,100 or $2,400. 20,000 MAU is $3,800 (Essentials), then "contact us". Professional goes to 10,000 MAU on the table.
- Enterprise: custom price, both lines.
- Add-ons and extras:
  - Extra SSO connections $100 a month each, up to 30 total.
  - Enterprise MFA on B2B Essentials $100 a month.
  - AI Agents add-on 50% of base price.
  - M2M $40 per 10,000 tokens.
- Only on Enterprise: Advanced Security Features, Private Deployment, Credential Guard, Bot Detection, Tenant ACL, Adaptive MFA, FAPI profile, HIPAA/BAA, extra Actions, 99.99% SLA.
- In every plan: SCIM, passkeys and passwordless, brute-force protection, suspicious IP throttling.
- The pricing page contradicts itself on Enterprise MFA and Security Center placement in its highlights lists.

### What it is known for

- Breadth: B2C and B2B in one product, with Actions for custom logic and a large Management API [2][9].
- B2B tooling: organisations, self-service enterprise SSO setup with domain verification, inbound SCIM in every plan [1][15].
- AI agents: Token Vault, MCP authorisation, an AI Agents add-on [1][9].
- Unusual in this set: it is certified for FAPI and offers PSD2 building blocks [11].

### Weak points evidenced

- Organisations: no per-organisation custom domains. Not compatible with Resource Owner Password, Device Authorization or WS-Fed. Only Universal Login is supported [6].
- Magic link works only in Classic Login [3].
- Node 18 runtime for Actions, Custom Database Connections, Custom Social Connections, Rules and Hooks is deprecated (10 Nov 2026). Grace period ends 10 May 2027 [12].
- Many headline features are Early Access or Beta: Organization-level roles, Nuxt SDK, Anonymous Sessions, Universal Portals, My Account API [12][13][17].
- Pricing page inconsistent about which plan holds Enterprise MFA, Bot Detection and Security Center [1][7].
- Paid plans only sell at fixed MAU tiers, with the next tier billed in between [1].

### Sources (Auth0)

1. https://auth0.com/pricing
2. https://auth0.com/docs/get-started/auth0-overview
3. https://auth0.com/docs/authenticate/passwordless
4. https://auth0.com/docs/secure/multi-factor-authentication/multi-factor-authentication-factors
5. https://auth0.com/docs/authenticate/identity-providers/social-identity-providers
6. https://auth0.com/docs/manage-users/organizations/organizations-overview
7. https://auth0.com/docs/secure/attack-protection
8. https://auth0.com/docs/manage-users/sessions
9. https://auth0.com/llms.txt (documentation index, used for what pages exist)
10. https://api.github.com/orgs/auth0/repos (first 100,000 characters of the list only)
11. https://auth0.com/docs/secure/data-privacy-and-compliance
12. https://auth0.com/changelog (first 100,000 characters only)
13. https://auth0.com/docs/quickstart/webapp/tanstack-start, https://auth0.com/docs/quickstart/webapp/react-router, https://auth0.com/docs/quickstart/webapp/nuxt, https://auth0.com/docs/quickstart/native/react-native-expo, https://auth0.com/docs/quickstart/native/flutter (search summaries)
14. https://auth0.com/docs/customize/internationalization-and-localization/universal-login-internationalization (search summary)
15. https://auth0.com/docs/authenticate/enterprise-connections/self-service-SSO (search summary)
16. https://auth0.com/docs/get-started/universal-components/web/components/build-delegated-admin (search summary)
17. https://auth0.com/docs/manage-users/my-account-api (search summary)
18. https://auth0.com/docs/secure/multi-factor-authentication/step-up-authentication/configure-step-up-authentication-for-web-apps (search summary)

---

## 2. Supabase Auth

**What it is.** Auth service bundled with the Supabase Postgres platform, sold to developers building on Supabase. Hosted and self-hostable. The Auth server is open source under MIT [18].

### Checklist

| Item | Status | Detail | Src |
|---|---|---|---|
| **Sign-in methods** | | | |
| Email and password | yes | | [2][4] |
| Magic link | yes | One link a minute, valid 1 hour | [20] |
| Email one-time code | yes | Six digits, same expiry | [20] |
| SMS one-time code | yes | Twilio, MessageBird, Vonage. Default limit 30 SMS an hour | [2][10] |
| Passkeys (WebAuthn) | partial | Beta: "Passkeys for Supabase Auth (Beta)" 28 May 2026. Docs: "API may change without notice". SSO and anonymous users cannot register one | [17][21] |
| Social sign-in | yes | 19 built-in listed: Apple, Azure (Microsoft), Bitbucket, Discord, Facebook, Figma, GitHub, GitLab, Google, Kakao, Keycloak, LinkedIn, Notion, Slack, Spotify, Twitter, Twitch, WorkOS, Zoom. Ten most prominent: Google, Apple, GitHub, Microsoft, Facebook, Discord, Slack, LinkedIn, Twitter, GitLab | [2] |
| Any OIDC provider by configuration | yes | Custom OAuth/OIDC providers | [2][21] |
| Any OAuth 2 provider by configuration | yes | Same page | [2] |
| SAML single sign-on | paid | Pro plan and above. $0.015 per SSO MAU after 50 included | [1][13] |
| Username sign-in | not verified | | |
| Anonymous or guest users | yes | `signInAnonymously()`. 30 an hour per IP by default | [6] |
| Web3 wallet sign-in | yes | Ethereum and Solana | [7] |
| **Second factor** | | | |
| Authenticator app (TOTP) | yes | Basic MFA in all plans | [1][3] |
| SMS codes | paid | "Advanced MFA Phone": $75 a month for the first project, then $10 per extra project. Not on Free | [1][3] |
| Backup codes | not verified | Docs only link to a lost-device article | [3] |
| Passkey or security key as second factor | not verified | MFA page lists only TOTP and phone | [3] |
| Step-up or re-verification | partial | Assurance levels aal1 and aal2 in the token. Password change can require the current password | [3][18] |
| **Account management** | | | |
| Email verification | yes | On by default on hosted projects, off when self-hosted | [4] |
| Password reset | yes | Does not reveal whether an account exists | [4] |
| Breached-password check | paid | HaveIBeenPwned check, Pro and above | [12] |
| Linking several sign-in methods | yes | Automatic by email. Manual linking is beta. SAML users are excluded | [11] |
| User profile screens | partial | Library of pre-built UI components. No hosted profile page seen | [2] |
| Self-service account deletion | no | Docs describe admin deletion only | [19] |
| Several emails per user | not verified | | |
| **Sessions** | | | |
| List and revoke sessions | partial | Sessions live in the `auth.sessions` table. "There is no dedicated API for listing sessions" on that page | [5] |
| Configurable session lifetime | paid | Time-box, inactivity timeout and single session per user need Pro or above. Default: sessions never expire | [5] |
| Several signed-in accounts at once | not verified | | |
| Custom claims or token templates | yes | Custom Access Token hook, in Free and Pro | [14] |
| Impersonation | not verified | | |
| **Organisations and business customers** | | | |
| Organisations or tenants | no | No organisation concept in the Auth docs I read. Multi-tenant SAML is done by provider ID and row-level security | [13] |
| Built-in roles | not verified | Authorisation is Postgres row-level security | [2] |
| Custom roles and permissions | not verified | Same | [2] |
| Invitations | partial | Invitation emails appear in the email templates | [20] |
| Verified domains and automatic joining | no | Not found. SAML providers can be tied to email domains | [13] |
| Per-organisation single sign-on | partial | Several SAML providers, each with its own ID | [13] |
| SCIM or directory sync | not verified | SAML page does not mention SCIM | [13] |
| Self-service admin portal for customer IT | no | Not found | |
| Audit logs | paid | Retention 24 hours Free, 7 days Pro, 28 days Team | [1] |
| **Developer experience** | | | |
| Ready-made components | partial | Pre-built web UI library | [2] |
| Hosted sign-in pages | not verified | Not found. OAuth server uses your own authorisation page | [8] |
| Theming | not verified | | |
| Translations | not verified | | |
| Next.js | yes | `@supabase/ssr`, template with cookie auth | [2][23] |
| React | partial | Through `supabase-js`. No dedicated React package read | [2] |
| Remix or React Router | not verified | | |
| TanStack Start | not verified | | |
| Vue or Nuxt | not verified | | |
| Svelte | yes | SvelteKit server-side guide | [2] |
| Astro | not verified | | |
| Expo or React Native | not verified | | |
| Native iOS | yes | `supabase-swift`, MIT | [6][22] |
| Native Android | yes | Kotlin client | [6] |
| Flutter | yes | | [6] |
| Backend SDKs | yes | JavaScript, Python, C#, Kotlin, Swift, Dart. Go client is "incubating, public Alpha" | [6][22] |
| Database or backend integrations | yes | Native Postgres row-level security. Accepts tokens from Clerk, Auth0, Firebase Auth, Cognito, WorkOS | [2] |
| Webhooks | yes | Hooks as Postgres functions or HTTP endpoints, Standard Webhooks signing | [14] |
| Management API | yes | Rate limits and settings through the Management API | [10] |
| Command-line tool | yes | Supabase CLI (`supabase sso add`) | [13] |
| User import and migration | not verified | Docs show export by SQL only | [19] |
| Test or development mode | partial | Local development stack. Test-OTP numbers not verified | [15] |
| **Machine and API access** | | | |
| API keys for end users | not verified | | |
| Machine-to-machine tokens | not verified | | |
| Acting as OIDC or OAuth provider | yes | OAuth 2.1 and OIDC server, public beta since 19 Aug 2025. No separate charge | [8][21] |
| AI agents or MCP signing in | yes | OAuth server supports MCP clients with dynamic client registration | [8] |
| **Protection and compliance** | | | |
| Bot protection or CAPTCHA | yes | hCaptcha and Cloudflare Turnstile. Plan not stated | [9] |
| Rate limiting | yes | Per-endpoint table, most configurable | [10] |
| Lockout after failed attempts | no | Rate limits only. "Does not describe any account lockout" | [10] |
| Suspicious-device or location checks | no | "Advanced security features" is Enterprise, contact sales | [1] |
| SOC 2 | yes | Type 2. Report for Team and Enterprise | [16] |
| ISO 27001 | yes | Certificate for Team and Enterprise | [16] |
| HIPAA | paid | BAA for Team and Enterprise | [16] |
| GDPR tooling and data residency | yes | DPA on request. Project data stays in chosen region (US, EU, Asia Pacific) | [16] |
| **Operations** | | | |
| Admin dashboard | yes | | [19] |
| User management screens | yes | Dashboard Authentication > Users | [19] |
| Analytics | not verified | Logs and a Health Check Advisor (18 Sep 2026) | [21] |
| Separate development and production | partial | Separate projects. Branching on hosted only | [15] |
| Several projects or apps per account | yes | | [1] |
| Self-hosting option | yes | Docker Compose. Community support. Missing versus hosted: branching, managed backups, Management API | [15] |
| Published uptime commitment | not verified | | |
| **Extras that sell** | | | |
| Billing or subscriptions | no | Not part of Auth | |
| Waitlists | no | Not found | |
| Feature flags or entitlements | no | Not found | |
| Anything else charged for | paid | SSO MAU, Phone MFA add-on, MAU over quota, log retention | [1] |

### Pricing [1]

- Plans: Free from $0, Pro from $25 a month, Team from $599, Enterprise custom. Those prices cover the whole platform, not Auth alone.
- Unit: MAU. Total registered users are unlimited on every plan.
- MAU included: Free 50,000. Pro and Team 100,000, then $0.00325 per MAU. Third-party-auth MAU follows the same numbers.
- SAML MAU: not on Free. Pro and Team 50 included, then $0.015 per MAU.
- Phone MFA: $75 a month first project, $10 each extra project, not on Free.
- Audit log retention: 24 hours, 7 days, 28 days, "included" on Enterprise.
- Held back from Free: SAML, phone MFA, leaked-password check, session limits.
- Hooks for MFA verification attempts and password verification attempts are Team and Enterprise only [14].

### What it is known for

- Auth tied to Postgres row-level security: tokens carry `role` and claims that policies read [2].
- Free tier of 50,000 MAU and a flat $0.00325 overage [1].
- Open source (MIT) and self-hostable [15][18].
- Unusual in this set: Web3 wallet sign-in, and anonymous sign-in with upgrade to a full account [6][7].

### Weak points evidenced

- No organisation model, no SCIM mention, no admin portal for customer IT [13].
- SAML: no single logout, IdP-initiated flow does not work with PKCE, SSO accounts cannot be linked [13].
- Passkeys are beta and cannot be a second factor on the pages read [17][21].
- No account lockout. Only rate limits [10].
- No self-service deletion. A deleted user's token stays valid until it expires [19].
- Session limits need Pro [5]. Default sessions never expire [5].
- Free projects on the default mail service can only send to team members, and as of 3 Jun 2026 cannot edit email templates [21].
- Deprecations: Slack v1 and LinkedIn legacy OAuth providers; Node 20 support dropped in client libraries 30 Jun 2026; old Python and Dart package names [21].
- Breaking changes: OAuth token endpoint returns 200 not 201 from 1 Jun 2026; self-hosted default URL now includes `/auth/v1` [21].

### Sources (Supabase)

1. https://supabase.com/pricing
2. https://supabase.com/docs/guides/auth
3. https://supabase.com/docs/guides/auth/auth-mfa
4. https://supabase.com/docs/guides/auth/passwords
5. https://supabase.com/docs/guides/auth/sessions
6. https://supabase.com/docs/guides/auth/auth-anonymous
7. https://supabase.com/docs/guides/auth/auth-web3
8. https://supabase.com/docs/guides/auth/oauth-server
9. https://supabase.com/docs/guides/auth/auth-captcha
10. https://supabase.com/docs/guides/auth/rate-limits
11. https://supabase.com/docs/guides/auth/auth-identity-linking
12. https://supabase.com/docs/guides/auth/password-security
13. https://supabase.com/docs/guides/auth/enterprise-sso/auth-sso-saml
14. https://supabase.com/docs/guides/auth/auth-hooks
15. https://supabase.com/docs/guides/self-hosting
16. https://supabase.com/security
17. https://supabase.com/docs/guides/auth/auth-passkeys
18. https://github.com/supabase/auth
19. https://supabase.com/docs/guides/auth/managing-user-data
20. https://supabase.com/docs/guides/auth/auth-email-passwordless
21. https://supabase.com/changelog?tags=auth
22. https://api.github.com/orgs/supabase/repos (first 100,000 characters only)
23. https://supabase.com/docs/guides/auth/quickstarts/nextjs

---

## 3. Firebase Authentication with Google Cloud Identity Platform

**What it is.** Google's hosted sign-in service for mobile and web apps. Firebase Authentication is the free-tier front. "Upgrading to Identity Platform" unlocks SAML, OIDC, SMS MFA, blocking functions, multi-tenancy and audit logging [2]. Hosted only. Client SDKs are open source, but the service is closed.

The Identity Platform pricing page would not load in my fetcher. Prices below come from the Firebase pricing and docs pages, and one docs page contradicts the pricing page on a number (see Pricing).

### Checklist

| Item | Status | Detail | Src |
|---|---|---|---|
| **Sign-in methods** | | | |
| Email and password | yes | Password policy: min length 6–30, required character types, "Require" or "Notify" mode | [2][12] |
| Magic link | yes | Email link sign-in | [11] |
| Email one-time code | no | Only the code embedded in the link. No type-in code flow described | [11] |
| SMS one-time code | paid | Phone auth is not on the free Spark plan. Blaze bills per SMS | [1] |
| Passkeys (WebAuthn) | not verified | The `web/passkey` page returned 404. No passkey entry in the Auth JS release notes read | [18] |
| Social sign-in | partial | 7: Google, Facebook, Apple, GitHub, Twitter, Microsoft, Yahoo. Also Play Games and Game Center | [3] |
| Any OIDC provider by configuration | paid | Identity Platform upgrade | [2] |
| Any OAuth 2 provider by configuration | no | Not offered. "Custom auth system" lets your server mint tokens instead | [2][3] |
| SAML single sign-on | paid | Identity Platform upgrade, web only | [2] |
| Username sign-in | not verified | | |
| Anonymous or guest users | yes | Upgradable to a full account. Optional auto-delete after 30 days | [2] |
| Web3 wallet sign-in | not verified | | |
| **Second factor** | | | |
| Authenticator app (TOTP) | paid | Identity Platform. Web only (JS SDK v9.19.1 and above) | [6] |
| SMS codes | paid | Identity Platform. Web examples; needs reCAPTCHA verifier | [2][7] |
| Backup codes | not verified | "Not mentioned" on the MFA page | [7] |
| Passkey or security key as second factor | not verified | | |
| Step-up or re-verification | partial | Re-authenticate with `reauthenticateWithCredential` | [11] |
| **Account management** | | | |
| Email verification | yes | Verification emails exist (1,000 a day on Spark) | [4] |
| Password reset | yes | | [4] |
| Breached-password check | no | Only a password policy found | [12] |
| Linking several sign-in methods | yes | One user ID across providers. Linking with a used credential fails and must be merged by hand | [13] |
| User profile screens | partial | FirebaseUI (iOS, Android, web) | [3] |
| Self-service account deletion | not verified | Deletion rate limits listed for the API | [4] |
| Several emails per user | not verified | | |
| **Sessions** | | | |
| List and revoke sessions | partial | Revoke refresh tokens per user. "No API for listing sessions" | [10] |
| Configurable session lifetime | partial | ID token valid one hour. Refresh token ends only on delete, disable or major account change. Session cookie lifetime not on that page | [10] |
| Several signed-in accounts at once | not verified | | |
| Custom claims or token templates | yes | Admin SDK claims, 1,000 byte limit. Blocking functions can set session claims | [8][9] |
| Impersonation | partial | No feature. Admin SDK can mint a custom token for any `uid` | [15] |
| **Organisations and business customers** | | | |
| Organisations or tenants | partial | Multi-tenancy: separate user pools per tenant. 2 tenants without billing, unlimited with billing | [5][14] |
| Built-in roles | no | Not found. Each tenant has its own IAM | [14] |
| Custom roles and permissions | partial | Custom claims only | [9] |
| Invitations | not verified | | |
| Verified domains and automatic joining | no | Not found | |
| Per-organisation single sign-on | paid | SAML and OIDC per tenant | [14] |
| SCIM or directory sync | no | Not found | |
| Self-service admin portal for customer IT | no | Not found | |
| Audit logs | paid | User activity and audit logging via Cloud Logging, Identity Platform | [2] |
| **Developer experience** | | | |
| Ready-made components | yes | FirebaseUI for iOS, Android and web | [3] |
| Hosted sign-in pages | no | Not found. Google hosts only the `/__auth/handler` redirect endpoint | [17] |
| Theming | partial | FirebaseUI is customisable or forkable | [3] |
| Translations | not verified | | |
| Next.js | partial | Through the web SDK. No Next.js page read | [3] |
| React | partial | Same | [3] |
| Remix or React Router | not verified | | |
| TanStack Start | not verified | | |
| Vue or Nuxt | not verified | | |
| Svelte | not verified | | |
| Astro | not verified | | |
| Expo or React Native | not verified | | |
| Native iOS | yes | | [3] |
| Native Android | yes | | [3] |
| Flutter | yes | Microsoft and Yahoo not listed for Flutter | [3] |
| Backend SDKs | yes | Admin SDK: Node.js, Java, Python, Go, C# | [9][10] |
| Database or backend integrations | partial | Works with Firebase Security Rules, Firestore, Cloud Functions. No Convex or Supabase | [3][15] |
| Webhooks | partial | Blocking functions on Cloud Functions: before create, before sign-in, before sending email or SMS. 7 second limit | [8] |
| Management API | yes | Identity Toolkit API with published quotas | [4] |
| Command-line tool | yes | Firebase CLI (emulator, deploys) | [16] |
| User import and migration | yes | Account upload quota listed (3,600 a minute). Method not read | [4] |
| Test or development mode | yes | Local Authentication Emulator. Test phone numbers | [7][16] |
| **Machine and API access** | | | |
| API keys for end users | no | Not found | |
| Machine-to-machine tokens | no | Service accounts only, for admin | [3] |
| Acting as OIDC or OAuth provider | no | Not found | |
| AI agents or MCP signing in | not verified | | |
| **Protection and compliance** | | | |
| Bot protection or CAPTCHA | partial | reCAPTCHA verifier for SMS MFA | [7] |
| Rate limiting | yes | Published limits: 100 new accounts an hour per IP, SMS limits, 150 verifications per IP an hour | [4] |
| Lockout after failed attempts | not verified | | |
| Suspicious-device or location checks | not verified | | |
| SOC 2 | partial | Google Cloud reports cover Google Cloud products. Identity Platform scope not confirmed | [19] (search summary) |
| ISO 27001 | partial | Same | [19] (search summary) |
| HIPAA | partial | Identity Platform is on Google's HIPAA page with limits: no PHI in profile fields, no anonymous accounts or client SDKs with PHI | [19] (search summary) |
| GDPR tooling and data residency | not verified | | |
| **Operations** | | | |
| Admin dashboard | yes | Firebase console | [15] |
| User management screens | yes | Console. Some tasks need the Admin SDK | [15] |
| Analytics | not verified | | |
| Separate development and production | yes | Separate projects, plus emulator | [4][16] |
| Several projects or apps per account | yes | Free quotas apply per project | [1] |
| Self-hosting option | no | Not found | |
| Published uptime commitment | partial | Identity Platform SLA page exists (link). Figure not read | [2] |
| **Extras that sell** | | | |
| Billing or subscriptions | no | Not found | |
| Waitlists | no | Not found | |
| Feature flags or entitlements | no | Not found | |
| Anything else charged for | paid | SMS per message, SAML/OIDC per user, tenants beyond 2 | [1][5] |

### Pricing

- Unit: MAU. Free quotas apply per project.
- Spark (no-cost plan): 50,000 MAU on the pricing page. SAML/OIDC 50 MAU. No phone auth. Quota page and docs also describe daily active user tiers for projects without billing: 3,000 a day for email, social, anonymous, custom; 2 a day for SAML/OIDC [1][4].
- Blaze (pay as you go): no-cost up to 50,000 MAU, then Identity Platform rates. SAML/OIDC no-cost to 50 MAU [1].
- Rates after the free tier, per the Firebase docs page: $0.0025 to $0.0055 per user for email, social, anonymous and custom sign-in. $0.015 per user for SAML and OIDC. The same page says "free tier of 49 users" for SAML/OIDC, which differs from the pricing page's 50 [2].
- Phone auth: billed per SMS sent. Rates are on the Identity Platform pricing page, which I could not read [1].
- Held back from the free tier: SAML, OIDC, SMS MFA, TOTP MFA, blocking functions, multi-tenancy, audit logging, enterprise support [2].

### What it is known for

- Cheap at scale and tied into the rest of Google's app stack (Firestore rules, Cloud Functions) [3][15].
- Broad client platform coverage: iOS, Android, web, Flutter, Unity, C++ [3].
- Anonymous accounts that upgrade to full accounts [2].
- Unusual in this set: a local emulator for sign-in testing [16].

### Weak points evidenced

- Email link sign-in on mobile depended on Dynamic Links, which shut down 25 Aug 2025. Apps need newer SDKs and extra steps [11].
- TOTP and SAML are web only. SMS MFA examples are web only [2][6][7].
- No API to list sessions [10]. Claims limited to 1,000 bytes [9].
- Without billing: 2 tenants, 10 verification SMS a day, 5 email-link sign-ins a day [4][5].
- Linking with an already-used credential fails and has to be merged by hand [13].
- A known issue with `linkWithCredentials()` in some projects is linked from the docs (issue 7675) [13].
- Auth JS release notes show no passkey entry [18].

### Sources (Firebase and Identity Platform)

1. https://firebase.google.com/pricing
2. https://firebase.google.com/docs/auth
3. https://firebase.google.com/docs/auth/where-to-start
4. https://firebase.google.com/docs/auth/limits
5. https://docs.cloud.google.com/identity-platform/quotas
6. https://firebase.google.com/docs/auth/web/totp-mfa
7. https://docs.cloud.google.com/identity-platform/docs/web/mfa
8. https://firebase.google.com/docs/auth/extend-with-blocking-functions
9. https://firebase.google.com/docs/auth/admin/custom-claims
10. https://firebase.google.com/docs/auth/admin/manage-sessions
11. https://firebase.google.com/docs/auth/web/email-link-auth
12. https://firebase.google.com/docs/auth/web/password-auth
13. https://firebase.google.com/docs/auth/web/account-linking
14. https://docs.cloud.google.com/identity-platform/docs/multi-tenancy
15. https://firebase.google.com/docs/auth/admin
16. https://firebase.google.com/docs/auth/web/start
17. https://docs.cloud.google.com/identity-platform/docs/concepts-authentication
18. https://firebase.google.com/support/release-notes/js (first 100,000 characters only)
19. https://cloud.google.com/security/compliance/hipaa/identity-platform (search summary)
- Not readable: https://cloud.google.com/identity-platform/pricing (page body did not render)

---

## 4. Amazon Cognito

**What it is.** AWS user directory and sign-in service for web and mobile apps, sold as part of AWS to developers on AWS. User pools handle sign-in and issue tokens. Identity pools swap tokens for temporary AWS credentials [2]. Hosted only (AWS managed).

### Checklist

| Item | Status | Detail | Src |
|---|---|---|---|
| **Sign-in methods** | | | |
| Email and password | yes | | [3] |
| Magic link | no | Not found. Docs list one-time codes, not links | [3] |
| Email one-time code | paid | Essentials and Plus | [8] |
| SMS one-time code | paid | Essentials and Plus; SMS billed separately through Amazon SNS | [1][8] |
| Passkeys (WebAuthn) | paid | Essentials and Plus. Needs managed login domain | [3][8] |
| Social sign-in | partial | 4 built-in: Google, Facebook, Login with Amazon, Apple | [10] |
| Any OIDC provider by configuration | yes | All plans | [9] |
| Any OAuth 2 provider by configuration | not verified | Social list is fixed. Generic OAuth 2 not on the pages read | [10] |
| SAML single sign-on | yes | All plans. $0.015 per federated MAU after 50 free | [1][9] |
| Username sign-in | yes | Usernames, email, phone | [16] |
| Anonymous or guest users | partial | Identity pools can issue limited AWS credentials to unauthenticated guests, not user-pool accounts | [2] |
| Web3 wallet sign-in | not verified | | |
| **Second factor** | | | |
| Authenticator app (TOTP) | yes | All plans | [4][8] |
| SMS codes | yes | All plans, SNS charges | [4][8] |
| Backup codes | not verified | | |
| Passkey or security key as second factor | partial | Passkeys cannot be a second factor to password sign-in. With user verification a passkey can satisfy MFA as first factor | [4] |
| Step-up or re-verification | partial | Managed login accepts `acr_values` and `max_age`. "Rolling out gradually and might not yet be available" | [5] |
| **Account management** | | | |
| Email verification | yes | Verification messages and codes | [4][5] |
| Password reset | yes | Recovery by email or SMS, with rules tied to MFA choice | [4] |
| Breached-password check | paid | Plus: compromised credentials detection | [7][8] |
| Linking several sign-in methods | yes | Linking federated users to an existing profile | [9] |
| User profile screens | no | Managed login "doesn't support user self-service profile management" | [5] |
| Self-service account deletion | yes | `DeleteUser` with the user's own access token | [11] |
| Several emails per user | not verified | | |
| **Sessions** | | | |
| List and revoke sessions | paid | Essentials and Plus: "track, list, and revoke users' active sessions", with a cap per user | [8] |
| Configurable session lifetime | yes | Token duration set per app client | [5] |
| Several signed-in accounts at once | not verified | | |
| Custom claims or token templates | partial | Lambda trigger: ID token in all plans, access token Essentials and Plus | [8][14] |
| Impersonation | not verified | | |
| **Organisations and business customers** | | | |
| Organisations or tenants | no | No organisation concept in the feature lists. App clients and separate user pools only | [2] |
| Built-in roles | no | Groups only | [15] |
| Custom roles and permissions | partial | Groups with precedence and IAM roles. Not nestable | [15] |
| Invitations | partial | Admin-created users get invitation messages | [5] |
| Verified domains and automatic joining | no | Not found | |
| Per-organisation single sign-on | partial | Identity providers can be assigned per app client | [9] |
| SCIM or directory sync | no | Not found | |
| Self-service admin portal for customer IT | no | Not found | |
| Audit logs | paid | Plus: threat and activity logs, exportable to S3, CloudWatch, Firehose | [7] |
| **Developer experience** | | | |
| Ready-made components | partial | Amplify landing page lists "UI Libraries". No component page read | [16] |
| Hosted sign-in pages | yes | Managed login, or the older hosted UI | [5] |
| Theming | yes | Visual editor in Essentials and Plus, CSS in all | [5][8] |
| Translations | paid | 12 languages, Essentials and Plus | [5] |
| Next.js | yes | Amplify | [16] |
| React | yes | Amplify | [16] |
| Remix or React Router | not verified | | |
| TanStack Start | not verified | | |
| Vue or Nuxt | partial | Vue through Amplify | [16] |
| Svelte | not verified | | |
| Astro | not verified | | |
| Expo or React Native | yes | Amplify React Native | [16] |
| Native iOS | yes | Amplify Swift | [16] |
| Native Android | yes | Amplify Android | [16] |
| Flutter | yes | Amplify Flutter | [16] |
| Backend SDKs | yes | AWS SDKs: .NET, C++, Go, Java, JavaScript, Kotlin, PHP, Python, Ruby | [11] |
| Database or backend integrations | partial | IAM and AWS services, API Gateway, Lambda. No named Convex, Supabase or Firebase | [2][15] |
| Webhooks | partial | Lambda triggers, not HTTP webhooks | [8] |
| Management API | yes | User pools API | [2] |
| Command-line tool | yes | AWS CLI | [8] |
| User import and migration | yes | CSV import and just-in-time Lambda migration | [12] |
| Test or development mode | not verified | | |
| **Machine and API access** | | | |
| API keys for end users | no | Not found | |
| Machine-to-machine tokens | paid | Client credentials with resource servers. Billed per token response, no free tier | [1][6] |
| Acting as OIDC or OAuth provider | yes | All plans | [8] |
| AI agents or MCP signing in | not verified | Search found AWS guidance using Cognito with pre-registered clients. Dynamic client registration not confirmed | |
| **Protection and compliance** | | | |
| Bot protection or CAPTCHA | partial | AWS WAF web ACLs can be attached to user pools. No built-in CAPTCHA | [2][7] |
| Rate limiting | partial | Request-rate quotas per account and Region. Threat protection "doesn't apply rate limits" | [7] |
| Lockout after failed attempts | yes | Exponential-timeout lockout, for example after five wrong MFA codes | [4] |
| Suspicious-device or location checks | paid | Plus: adaptive authentication, risk levels, IP allow and deny lists | [7] |
| SOC 2 | yes | SOC 1–3 | [2] |
| ISO 27001 | yes | | [2] |
| HIPAA | yes | "HIPAA-BAA eligible" | [2] |
| GDPR tooling and data residency | partial | Data is held in the chosen Region. GDPR tooling not verified | [2] |
| **Operations** | | | |
| Admin dashboard | yes | AWS console | [5] |
| User management screens | yes | Console Users menu | [4] |
| Analytics | partial | Plus: threat metrics to CloudWatch | [7] |
| Separate development and production | yes | Separate user pools per account | [8] |
| Several projects or apps per account | yes | Many pools and app clients | [8] |
| Self-hosting option | not verified | AWS managed service | |
| Published uptime commitment | yes | 99.9% Lite and Essentials, 99.99% Plus | [1] |
| **Extras that sell** | | | |
| Billing or subscriptions | no | | |
| Waitlists | no | | |
| Feature flags or entitlements | no | | |
| Anything else charged for | paid | Multi-Region replication add-on. SMS through SNS. Email through SES | [1] |

### Pricing [1][8]

- Unit: MAU, plus separate charges for federated users and M2M tokens.
- Feature plans per user pool: Lite, Essentials (default for new pools), Plus.
- Free tier: Lite and Essentials 10,000 MAU per account for direct and social sign-in. Plus has none. SAML/OIDC 50 MAU in any tier. Older Lite pools made on or before 22 Nov 2024 keep 50,000 free.
- Per MAU: Lite $0.0055 for the first 90,000 then $0.0046. Essentials $0.015. Plus $0.020. Federated (SAML/OIDC) $0.015 in every tier.
- Lite with the older advanced security features: $0.05 for the first 50,000 MAU, $0.035 for the next 50,000, $0.02 after.
- M2M: about $0.00225 per token response in US East (N. Virginia), no free tier.
- Add-ons: multi-Region replication $0.0045 per MAU on Essentials.
- Held back from Lite: managed login visual editor, email OTP and email MFA, passkeys, passwordless OTP, session management, access-token customisation, refresh token rotation, old-password reuse blocking, localisation.
- Held back to Plus: compromised credentials, adaptive authentication, activity logs and export, 99.99% SLA.

### What it is known for

- Deep AWS tie-in: identity pools, IAM roles from groups, API Gateway authorisers [2][15].
- Three plans that separate basic sign-in from advanced security [8].
- Unusual in this set: it hands out temporary AWS credentials, including to guests [2].

### Weak points evidenced

- Managed login: no custom Lambda challenge flows, no profile management, no custom CORS [5].
- Federated users get no MFA, no threat protection and cannot use `InitiateAuth` [2][7][9].
- Passkeys cannot be a second factor; users cannot mix MFA and passwordless except through user-verified passkeys [4].
- Users cannot get MFA and password-reset codes at the same address. Users with only an email or only a phone can get stuck in recovery [4].
- Groups cannot nest, cannot be searched by name [15].
- Step-up on managed login is "rolling out gradually" [5].
- Pricing reshuffled in November 2024 into Lite/Essentials/Plus; older advanced-security pricing kept only for older pools [1][8].
- Threat protection does not cover M2M or SRP compromised-credential checks [7].

### Sources (Cognito)

1. https://aws.amazon.com/cognito/pricing/
2. https://docs.aws.amazon.com/cognito/latest/developerguide/what-is-amazon-cognito.html
3. https://docs.aws.amazon.com/cognito/latest/developerguide/authentication.html
4. https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-mfa.html
5. https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-managed-login.html
6. https://docs.aws.amazon.com/cognito/latest/developerguide/federation-endpoints-oauth-grants.html
7. https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pool-settings-advanced-security.html
8. https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-sign-in-feature-plans.html
9. https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-identity-federation.html
10. https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-social-idp.html
11. https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DeleteUser.html
12. https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-import-users.html
13. https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-device-tracking.html
14. https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-lambda-pre-token-generation.html
15. https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-user-groups.html
16. https://docs.amplify.aws/react/build-a-backend/auth/

Two fetches returned text that the tool said came from its own general knowledge, not the page (account deletion how-to and session settings). I did not use them.

---

## 5. Frontegg

**What it is.** Hosted customer identity platform for B2B software companies, with built-in admin portal, tenants, entitlements and SSO/SCIM. Hosted only. "Private deployment options" on Enterprise [1]. SDKs are MIT on GitHub [17].

### Checklist

| Item | Status | Detail | Src |
|---|---|---|---|
| **Sign-in methods** | | | |
| Email and password | yes | | [18] |
| Magic link | yes | Default expiry 5 minutes | [16] (search summary) |
| Email one-time code | yes | "Magic code", six digits | [16] (search summary) |
| SMS one-time code | yes | Enabled in the builder | [16] (search summary) |
| Passkeys (WebAuthn) | yes | Primary sign-in only. One passkey per device. SSO users cannot. Plan not stated | [4] |
| Social sign-in | partial | 7 listed: Google, GitHub, Microsoft, Facebook, Slack, Apple, LinkedIn. Only four active at once | [8] |
| Any OIDC provider by configuration | partial | SSO via OIDC. A "Custom social provider login" page exists in the index but the social settings page says no custom providers | [2][8][18] |
| Any OAuth 2 provider by configuration | partial | Same "Custom social provider" page | [2] |
| SAML single sign-on | yes | SSO and SCIM connections counted together: 5 free | [1][18] |
| Username sign-in | partial | Username accepted as identifier in API and username sign-up endpoint | [16] (search summary) |
| Anonymous or guest users | not verified | | |
| Web3 wallet sign-in | not verified | | |
| **Second factor** | | | |
| Authenticator app (TOTP) | yes | | [4] |
| SMS codes | yes | Also over WhatsApp | [2][4] |
| Backup codes | not verified | | |
| Passkey or security key as second factor | partial | Security keys and built-in authenticators yes. Passkeys not as MFA | [4] |
| Step-up or re-verification | yes | Step-up guides per framework | [2] |
| **Account management** | | | |
| Email verification | not verified | | |
| Password reset | not verified | | |
| Breached-password check | yes | One of the nine security rules. Plan not stated | [5] |
| Linking several sign-in methods | not verified | | |
| User profile screens | yes | Self-service portal "Profile Settings" and "Privacy & Security" | [10] |
| Self-service account deletion | not verified | | |
| Several emails per user | not verified | | |
| **Sessions** | | | |
| List and revoke sessions | yes | Session management in the self-service portal | [2] |
| Configurable session lifetime | yes | Session settings | [2] |
| Several signed-in accounts at once | not verified | | |
| Custom claims or token templates | yes | JWT claims, token templates, targeting rules | [2] |
| Impersonation | yes | Needs Owner or Impersonator role. Reason logged. Max 60 minutes. `act` claim in the token | [7] |
| **Organisations and business customers** | | | |
| Organisations or tenants | yes | Unlimited organisations on both plans | [1] |
| Built-in roles | yes | Presets "Admin" and "Read Only" | [12] |
| Custom roles and permissions | paid | Customers can build roles in the portal. Pricing FAQ lists custom roles on Enterprise | [1][12] |
| Invitations | yes | Invitations and bulk invitations | [2][13] |
| Verified domains and automatic joining | partial | "Restricted domains" events exist. Auto-join not verified | [13] |
| Per-organisation single sign-on | yes | SSO per account | [1][18] |
| SCIM or directory sync | yes | Users and groups. Email change in IdP creates a new user | [11] |
| Self-service admin portal for customer IT | yes | Embedded or hosted portal | [10] |
| Audit logs | yes | 30-day default retention. Streaming is Enterprise | [1][14] |
| **Developer experience** | | | |
| Ready-made components | yes | Embedded login box and portal components | [3][18] |
| Hosted sign-in pages | yes | | [2] |
| Theming | yes | Builder and portal styling | [2][18] |
| Translations | partial | Localisation for the portal. Login box not verified | [2] |
| Next.js | yes | App and Pages router | [3] |
| React | yes | | [3] |
| Remix or React Router | not verified | Not in SDK list | [3] |
| TanStack Start | not verified | | [3] |
| Vue or Nuxt | partial | Vue yes. Nuxt not named | [3] |
| Svelte | not verified | | [3] |
| Astro | not verified | | [3] |
| Expo or React Native | partial | React Native yes. Expo not named | [3] |
| Native iOS | yes | Swift | [3] |
| Native Android | yes | Kotlin | [3] |
| Flutter | yes | | [3] |
| Backend SDKs | yes | Node.js, Go, Python (Flask, FastAPI), Java (entitlements only) | [3] |
| Database or backend integrations | partial | Terraform provider. No named Convex, Supabase or Firebase integration | [2][3] |
| Webhooks | yes | Many events, custom webhooks, prehooks | [13] |
| Management API | yes | | [2] |
| Command-line tool | no | Only a Terraform provider found | [2] |
| User import and migration | yes | Bulk CSV or API | [2] |
| Test or development mode | yes | Up to four environments: dev, staging, QA, prod | [9] |
| **Machine and API access** | | | |
| API keys for end users | yes | Personal tokens in the self-service portal | [10] |
| Machine-to-machine tokens | yes | M2M tokens, token exchange. Counted as a charge dimension | [1][2] |
| Acting as OIDC or OAuth provider | not verified | | |
| AI agents or MCP signing in | yes | "Agen for SaaS" MCP gateway, Frontegg AI SDK, agent authorisation | [2] |
| **Protection and compliance** | | | |
| Bot protection or CAPTCHA | yes | reCAPTCHA bot detection rule | [5] |
| Rate limiting | not verified | A "limits for workspaces" page exists. Not read | [2] |
| Lockout after failed attempts | yes | "Lock" action on brute force, bot and suspicious IP rules | [5] |
| Suspicious-device or location checks | yes | New device, impossible travel, suspicious IPs, country restrictions | [5] |
| SOC 2 | yes | Type II | [15] (search summary) |
| ISO 27001 | yes | | [15] (search summary) |
| HIPAA | paid | BAAs listed on Enterprise in the pricing FAQ. Trust Center results did not mention HIPAA | [1][15] |
| GDPR tooling and data residency | yes | Hosting regions EU (default) and US | [15] (search summary) |
| **Operations** | | | |
| Admin dashboard | yes | Builder and back office | [2] |
| User management screens | yes | | [2] |
| Analytics | partial | "Signals" monitoring | [2] |
| Separate development and production | yes | Up to four environments, only login box and portal sync by publish | [9] |
| Several projects or apps per account | paid | Multiple applications on Enterprise | [1] |
| Self-hosting option | partial | "Private deployment options", Enterprise | [1] |
| Published uptime commitment | paid | 99.99% SLA, Enterprise | [1] |
| **Extras that sell** | | | |
| Billing or subscriptions | partial | Maps Frontegg plans to Stripe features | [2] |
| Waitlists | not verified | No page in the index | [2] |
| Feature flags or entitlements | paid | Entitlements, plans, feature flags. Enterprise per pricing FAQ | [1][2] |
| Anything else charged for | paid | SSO and SCIM connections, M2M tokens, MAU, add-ons | [1] |

### Pricing [1]

- Plans: Pay as you go, $0 a month, and Enterprise, custom.
- Unit: MAU, a user who logs in at least once in a month. SSO and SCIM connections are counted separately, one each. M2M tokens are another dimension. Seats and organisations are not charged.
- Pay as you go free allowance: 7,500 MAU, 5 enterprise connections (SSO or SCIM, in any mix), unlimited organisations, 1 environment, custom domain, hosted login. No card needed.
- Prices above the free allowance are not published; the page shows sliders for MAU (0–100K), enterprise connections (0–30+) and M2M tokens but no amounts.
- Enterprise adds, per the pricing FAQ: custom roles and permissions, entitlements and feature flags, per-tenant MFA, session and IP policies, advanced identity protection, multiple applications, hierarchies, unlimited environments, audit log streaming, private deployment, 99.99% SLA, premium support, HIPAA BAAs, add-ons.
- The comparison table's check marks did not come through, so a full plan-by-feature grid could not be built.

### What it is known for

- B2B bundle in one product: tenants, per-tenant SSO and SCIM, self-service admin portal, entitlements and feature flags [1][2][10].
- Impersonation with audit trail and revocation by the target user [7].
- Security rules engine with nine rules and four actions (allow, challenge, block, lock) [5].
- Unusual in this set: AI-agent authorisation through an MCP gateway [2].

### Weak points evidenced

- Prices above the free allowance are not published [1].
- Only four social providers can be on at once, and seven exist [8].
- Passkeys: one per device, not an MFA method, not for SSO users, need SMS or an authenticator app enabled [4].
- SDK list has no Remix, TanStack Start, Svelte, Astro or Expo entries, and no CLI [2][3].
- Audit logs kept 30 days by default [14].
- Environments: only login box and portal sync across; other settings must be copied by API [9].
- Mobile SDK doc pages are named "old" in the index, with a new overview page beside them [2].
- Webhook plan-unassigned event key has a doubled "f" in the docs [13].
- SCIM email change in the IdP creates a new user [11].

### Sources (Frontegg)

1. https://frontegg.com/pricing
2. https://developers.frontegg.com/llms.txt
3. https://developers.frontegg.com/ciam/sdks/overview.md
4. https://developers.frontegg.com/ciam/guides/authentication/credentials/passkeys.md
5. https://developers.frontegg.com/ciam/guides/security-center/security-rules/overview.md
6. https://developers.frontegg.com/ciam/guides/security-center/mfa/overview.md
7. https://developers.frontegg.com/ciam/guides/management/manage-users/impersonation.md
8. https://developers.frontegg.com/ciam/guides/login-box/settings/social-logins.md
9. https://developers.frontegg.com/ciam/guides/env-settings/overview.md
10. https://developers.frontegg.com/ciam/guides/admin-portal/intro.md
11. https://developers.frontegg.com/ciam/guides/management/manage-users/scim/overview.md
12. https://developers.frontegg.com/ciam/guides/authorization/rbac/roles.md
13. https://developers.frontegg.com/ciam/guides/integrations/webhooks.md
14. https://developers.frontegg.com/ciam/guides/monitoring/audit-logs.md
15. https://frontegg.com/trust-center and https://frontegg.com/trust-center/privacy/sub-processors (search summary)
16. https://developers.frontegg.com/ciam/guides/authentication/credentials/sms and the passwordless API pages (search summary)
17. https://api.github.com/orgs/frontegg/repos (first 100,000 characters only)
18. https://frontegg.com/product/authentication

---

## 6. Microsoft Entra External ID

**What it is.** Microsoft's customer identity service, sold to organisations building consumer and business-customer apps on the Microsoft platform. Successor to Azure AD B2C, which stopped being sold to new customers on 1 May 2025 [3][7]. Hosted only, in a separate "external tenant" billed through an Azure subscription [1][3].

### Checklist

| Item | Status | Detail | Src |
|---|---|---|---|
| **Sign-in methods** | | | |
| Email and password | yes | | [4] |
| Magic link | no | Not in the authentication methods table | [5] |
| Email one-time code | yes | Sign-up, sign-in, password reset, MFA | [5] |
| SMS one-time code | no | "SMS isn't available for first-factor authentication"; second factor and password reset only, at extra cost | [7] |
| Passkeys (WebAuthn) | yes | Sign-in and MFA. Only for email-plus-password or username-plus-password users. Needs a custom URL domain | [5][6] |
| Social sign-in | partial | 3 built-in: Google, Facebook, Apple. Plus Entra ID and Microsoft personal accounts through OIDC | [4][5] |
| Any OIDC provider by configuration | yes | Custom OIDC. Browser-delegated sign-in only | [4] |
| Any OAuth 2 provider by configuration | not verified | OIDC only | [4] |
| SAML single sign-on | yes | SAML/WS-Fed identity provider federation. Apps can also use SAML | [3][4] |
| Username sign-in | partial | Preview. Alias or username with password | [4] |
| Anonymous or guest users | no | Not listed. Guest users are invited admins only | [5] |
| Web3 wallet sign-in | no | Not listed | [5] |
| **Second factor** | | | |
| Authenticator app (TOTP) | yes | General availability planned end of November 2026 | [6] |
| SMS codes | paid | Add-on, billed per verification attempt in four country tiers | [2][6] |
| Backup codes | no | Four methods listed; none are backup codes | [6] |
| Passkey or security key as second factor | yes | Passkey (FIDO2) | [6] |
| Step-up or re-verification | yes | Conditional Access authentication context | [6] |
| **Account management** | | | |
| Email verification | yes | Email verified by one-time code at sign-up | [4] |
| Password reset | yes | By email code or SMS | [4][5] |
| Breached-password check | partial | Global banned-password list, custom banned list, smart lockout | [5] |
| Linking several sign-in methods | not verified | | |
| User profile screens | yes | "Manage their profile" listed as self-service | [3] |
| Self-service account deletion | yes | "Delete their account" listed as self-service | [3] |
| Several emails per user | not verified | | |
| **Sessions** | | | |
| List and revoke sessions | partial | Admin can revoke all refresh tokens and sessions for a user. No end-user session list seen | [5] |
| Configurable session lifetime | yes | Token lifetimes, Conditional Access sign-in frequency | [5] |
| Several signed-in accounts at once | not verified | | |
| Custom claims or token templates | yes | Claims mapping, transformation, custom claims provider | [5] |
| Impersonation | no | Not found | |
| **Organisations and business customers** | | | |
| Organisations or tenants | no | One external tenant is the whole directory. Groups are "being phased into customer tenants" | [5] |
| Built-in roles | partial | Admin roles, plus app roles | [5] |
| Custom roles and permissions | partial | App roles with RBAC | [5] |
| Invitations | partial | Invited users (preview) for admin purposes only, "can't use this feature to invite customers" | [5] |
| Verified domains and automatic joining | partial | Users whose email matches a federated IdP domain are sent to it | [4] |
| Per-organisation single sign-on | partial | Federation matched by email domain | [4] |
| SCIM or directory sync | partial | Outbound provisioning only. Not inbound | [5][11] |
| Self-service admin portal for customer IT | no | Not found | |
| Audit logs | yes | Audit and sign-in logs. Seven-day retention. Azure Monitor export is preview | [5] |
| **Developer experience** | | | |
| Ready-made components | no | Not found | |
| Hosted sign-in pages | yes | Microsoft-hosted, browser-delegated | [10] |
| Theming | yes | Branding, background, logo, footer, custom CSS | [9] |
| Translations | yes | Language customisation by browser language | [9] |
| Next.js | not verified | Not in sample list | [8] |
| React | yes | | [8] |
| Remix or React Router | not verified | | |
| TanStack Start | not verified | | |
| Vue or Nuxt | not verified | | |
| Svelte | not verified | | |
| Astro | not verified | | |
| Expo or React Native | not verified | | |
| Native iOS | yes | Swift, with native authentication | [8][10] |
| Native Android | yes | Kotlin, with native authentication | [8][10] |
| Flutter | not verified | | |
| Backend SDKs | yes | Node.js, ASP.NET Core, .NET, Python (Django, Flask), Java, Electron, MAUI | [8][10] |
| Database or backend integrations | no | Not found | |
| Webhooks | partial | Custom authentication extensions: HTTP calls on token issue, attribute collection, OTP send. 50 requests a second per tenant, 2-second timeout | [5][11] |
| Management API | yes | Microsoft Graph | [5] |
| Command-line tool | not verified | VS Code extension in public preview | [7] |
| User import and migration | not verified | Migration guide from Azure AD B2C exists | [3] |
| Test or development mode | partial | Trial tenant limited to 10,000 objects | [11] |
| **Machine and API access** | | | |
| API keys for end users | no | Not found | |
| Machine-to-machine tokens | paid | M2M Premium add-on, per transaction | [2][3] |
| Acting as OIDC or OAuth provider | yes | OIDC, OAuth 2 flows including client credentials, device code, PKCE | [5] |
| AI agents or MCP signing in | not verified | | |
| **Protection and compliance** | | | |
| Bot protection or CAPTCHA | partial | CAPTCHA on SMS MFA. Arkose Labs and HUMAN Security for sign-up fraud | [5][6] |
| Rate limiting | partial | 20 requests a second per IP, 200 per tenant. SMS throttles | [11] |
| Lockout after failed attempts | yes | Smart lockout | [5] |
| Suspicious-device or location checks | partial | Conditional Access conditions limited to device platform and location. ID Protection "not available" | [5] |
| SOC 2 | not verified | | |
| ISO 27001 | not verified | | |
| HIPAA | not verified | | |
| GDPR tooling and data residency | partial | Go-Local add-on keeps data only in Australia or Japan | [1] |
| **Operations** | | | |
| Admin dashboard | yes | Entra admin center | [3] |
| User management screens | yes | | [3] |
| Analytics | partial | Application user activity dashboards retire 31 Aug 2026. Azure Monitor is the replacement | [3][5] |
| Separate development and production | yes | Separate tenants, up to 20 per subscription | [11] |
| Several projects or apps per account | yes | App registrations | [3] |
| Self-hosting option | not verified | | |
| Published uptime commitment | not verified | | |
| **Extras that sell** | | | |
| Billing or subscriptions | no | | |
| Waitlists | no | | |
| Feature flags or entitlements | no | | |
| Anything else charged for | paid | M2M, SMS, Go-Local, ID Governance and Global Secure Access (for guests in workforce tenants) | [1] |

### Pricing [1][2]

- Unit: MAU, unique users with authentication activity in a calendar month, across all tenants linked to a subscription. Requires an Azure subscription.
- Free: first 50,000 MAU. The add-ons have no free tier.
- Price above 50,000 MAU: the current pricing page shows only a placeholder ("$-"). I could not confirm a figure. A 2023 launch blog quoted $0.03 per MAU, with a temporary lower rate until May 2025 (search summary, not confirmed on the current page).
- Add-ons: M2M (per transaction), SMS phone authentication (per verification attempt, four country tiers), Go-Local (per MAU, Australia and Japan). The pages show no dollar amounts for any of them.
- Limits tied to price: during preview, features needing a premium licence are unavailable in external tenants [5].

### What it is known for

- Conditional Access for consumer apps, including MFA step-up by app and authentication context [3][6].
- Native authentication SDKs for iOS and Android with custom screens [10].
- FedRAMP High and DoD IL2 accreditation in the public cloud [7].
- Unusual in this set: Microsoft's single identity platform for workforce and customers, with MSAL used for both [7].

### Weak points evidenced

- SMS cannot be the first factor [7].
- TOTP reaches general availability only at end of November 2026. Username sign-in is still preview [4][6].
- No organisations, no inbound SCIM, no admin portal for customers' IT staff [5].
- No magic link, anonymous users, or Web3 sign-in in the methods table [5].
- Activity logs kept 7 days. The application user activity dashboards retire 31 Aug 2026 [3][5].
- Native authentication supports email OTP and email-plus-password only, with social sign-in still using a browser window. Cross-app single sign-on is not available there [4][10].
- Passkeys need a custom URL domain, MFA first, and email-or-username plus password users [6].
- Public cloud only. No US Government cloud [7].
- Azure AD B2C closed to new customers 1 May 2025; custom policies have no direct equivalent and "a migration path" is promised [7].
- Pricing pages show placeholders for rates above the free allowance and for every add-on [2].

### Sources (Entra External ID)

1. https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing
2. https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-external-id/
3. https://learn.microsoft.com/en-us/entra/external-id/customers/overview-customers-ciam
4. https://learn.microsoft.com/en-us/entra/external-id/customers/concept-authentication-methods-customers
5. https://learn.microsoft.com/en-us/entra/external-id/customers/concept-supported-features-customers
6. https://learn.microsoft.com/en-us/entra/external-id/customers/concept-multifactor-authentication-customers
7. https://learn.microsoft.com/en-us/entra/external-id/customers/faq-customers
8. https://learn.microsoft.com/en-us/entra/external-id/customers/samples-ciam-all
9. https://learn.microsoft.com/en-us/entra/external-id/customers/concept-branding-customers
10. https://learn.microsoft.com/en-us/entra/external-id/customers/concept-choose-authentication-approach
11. https://learn.microsoft.com/en-us/entra/external-id/customers/reference-service-limits
- Also read (search summary): https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-custom-url-domain

---

## Across this set

Stated only from the tables above.

### Table stakes (in all six)

- Email and password sign-in.
- Social sign-in (from 3 providers at Entra to about 19 at Supabase).
- SAML single sign-on. Priced by federated user on Cognito ($0.015 after 50 free) and Firebase ($0.015, Identity Platform); behind Pro on Supabase; a counted connection on Auth0 and Frontegg; Entra federation counts in the normal MAU bill (no separate SAML price found).
- Authenticator app (TOTP) as a second factor. Behind Identity Platform on Firebase and web only there.
- Custom claims or token customisation.
- A management API.

Five of six also have passkeys. Firebase is not verified. Supabase's are beta.

### What only the paid plans have

- **Auth0:** breached-password detection (Professional), Enterprise MFA factors, extra SSO connections, M2M tokens, bot detection, adaptive MFA, HIPAA BAA, private deployment, 99.99% SLA (Enterprise).
- **Supabase:** SAML, leaked-password check, session time limits (Pro and up), phone MFA (add-on), longer audit logs, SOC 2 and HIPAA documents (Team and up).
- **Firebase:** SAML, OIDC, SMS MFA, TOTP MFA, blocking functions, multi-tenancy, audit logging (Identity Platform upgrade), phone sign-in (Blaze).
- **Cognito:** passkeys, email codes, managed login editor, session list and revoke, access-token customisation (Essentials). Compromised-credential checks, adaptive authentication, activity logs (Plus).
- **Frontegg:** custom roles, entitlements and feature flags, audit log streaming, several applications, HIPAA BAA, 99.99% SLA (Enterprise).
- **Entra:** SMS MFA, M2M, data residency (add-ons).

### What most sets the leaders apart

1. **B2B customer tooling**: self-service admin portal, inbound SCIM, per-organisation SSO, verified domains. Auth0 and Frontegg have all of it. Supabase, Firebase, Cognito and Entra have little or none of it in these tables.
2. **Acting as an identity provider for other apps and AI agents**: Auth0 (FAPI certified, MCP, Token Vault), Supabase (OAuth 2.1 and OIDC server, MCP), Frontegg (MCP gateway). Cognito and Entra are OIDC providers; their MCP support is not verified.
3. **Risk-based protection**: Cognito Plus (adaptive authentication, compromised credentials), Frontegg (nine rules including impossible travel and new device), Auth0 (Enterprise add-ons). Supabase has none; Entra has Conditional Access limited to device platform and location.
4. **Self-hosting and who owns the data**: only Supabase is self-hostable (MIT server). Auth0 and Frontegg offer private deployment on Enterprise only.

---

## What I could not verify

Reasons: **page missing** (404 or not found), **JS-rendered** (fetcher returned only headings), **not covered** (page read does not address it), **forum only** (the only evidence found was a community thread, which is not accepted), **page would not render**.

### Whole-page gaps

- **Google Cloud Identity Platform pricing page**: would not render in my fetcher, so SMS rates and exact per-user tiers beyond the Firebase pages are missing.
- **Auth0 quickstart index, SDK index, library index**: JS-rendered. Framework coverage comes from the GitHub repo list (cut off at 100,000 characters) and search-result summaries.
- **Frontegg pricing comparison table**: check marks did not render.
- **Entra pricing**: rate pages show "$-" placeholders.

### Auth0

- Social provider count and ten names: not covered (docs defer to Marketplace or Dashboard).
- OIDC enterprise connection, Web3, email verification, several emails, several accounts at once, built-in organisation roles, React, Svelte, Astro, native iOS, native Android SDKs, backend languages beyond those seen, API keys for end users, billing, waitlists: not covered or not found.
- Impersonation: official page 404; forum only.
- Self-service account deletion: no endpoint found in a search summary of My Account API, not read directly.
- Data residency regions: not covered on compliance page.

### Supabase

- Username sign-in, backup codes, passkey or security key as MFA, several emails, several accounts at once, impersonation, user import, Translations, Theming, Hosted pages, Remix/TanStack/Vue/Nuxt/Astro/Expo SDK pages, API keys for end users, M2M, analytics, uptime commitment, SCIM: not covered or not found.
- Bot protection plan requirement: not stated.

### Firebase and Identity Platform

- Passkeys: `web/passkey` page 404; none found in release notes or search.
- Username sign-in, Web3, backup codes, passkey as MFA, several emails, self-service deletion, several accounts at once, invitations, Remix/TanStack/Vue/Nuxt/Svelte/Astro/Expo, translations, MCP, lockout, suspicious-device checks, GDPR and residency, analytics: not covered or not found.
- SMS price, per-user tier breakdown: pricing page not readable.
- SOC 2 and ISO 27001 scope for Identity Platform specifically: only general Google Cloud pages found (search summary).
- `firebase.google.com/docs/auth/where-to-start` did not name Next.js or React pages; counted as web SDK.

### Cognito

- Magic link, generic OAuth 2 provider, Web3, backup codes, several emails, several accounts at once, impersonation, Remix/TanStack/Svelte/Astro, test mode, self-hosting, MCP and dynamic client registration, GDPR tooling: not found.
- Quota numbers: page was saved to file but not read.

### Frontegg

- Anonymous users, Web3, email verification, password reset, account linking, self-service deletion, several emails, several accounts at once, Remix/TanStack/Svelte/Astro/Nuxt/Expo, OIDC/OAuth provider role, rate limiting, ISO and HIPAA details: not covered or not found.
- Plan requirement for passkeys, impersonation, SCIM, security rules, webhooks, audit logs: not stated on any page.
- Data residency: partly contradictory (sub-processor page says EU and US; AWS Marketplace summary lists more regions).

### Entra External ID

- Account linking, several emails, several accounts at once, Next.js/Remix/TanStack/Vue/Nuxt/Svelte/Astro/Expo/Flutter SDKs, CLI, user import steps, MCP, self-hosting, uptime commitment, SOC 2, ISO 27001, HIPAA, GDPR tooling: not covered on pages read.
- Price per MAU over 50,000: placeholders only.

### Method notes

- The page fetcher summarises pages with a small model, so some answers say "not covered" when the full page may contain them. Search summaries are marked in the tables.
- Two Cognito fetches (account deletion how-to, session settings) returned text the tool said was from general knowledge, not the page. I did not use them.
