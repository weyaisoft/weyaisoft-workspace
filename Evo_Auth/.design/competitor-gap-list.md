# Evo Auth: competitor gap list

Written 14 November 2026 by the lead, at the owner's request: research the competitors thoroughly and list what Evo Auth lacks to be a real competitor that earns money.

## How this was made

- Four agents filled one checklist of 73 features: three from the competitors' own documentation and pricing pages, read on 14 November 2026, and one from this repository for Evo Auth itself. The files are in `.design/research/competitors-2026-11-14/`, with every row's source link, and `matrix.tsv` lays all 24 products side by side.
- 23 competitors: Clerk, WorkOS, Stytch, Kinde, Descope, PropelAuth; Auth0, Supabase Auth, Firebase with Identity Platform, Amazon Cognito, Frontegg, Microsoft Entra External ID; Better Auth, Auth.js, Convex Auth, Keycloak, Zitadel, Ory, Logto, SuperTokens, Authentik, Hanko, FusionAuth.
- "N of 23" below counts the competitors whose table says yes or paid. The counts are the agents' readings, not re-checked by the lead.
- Limits: the agents' page reader returns a summary of each page, and between 9 and 27 rows per competitor are marked not verified. Before a price or a plan placement is relied on for a decision, re-read it on the product's own page.
- Sizes (Low, Medium, High) are the lead's estimates of the work in this codebase, not measurements.

## Where Evo Auth stands

Of the 73 rows: 14 yes, 18 partial, 41 no.

**Already level or ahead** (keep, and lead with these):
- Organisations, roles, invitations and an admin page, free. 15 of 23 have organisations, and several charge for them (Ory, Logto, SuperTokens and Hanko among them; Clerk beyond 100 organisations).
- Ready-made screens (sign-in, profile, organisation switcher, admin). None were found in Better Auth's docs.
- Self-hosted on your own Convex deployment or one small server. Among the twelve hosted services only Supabase and PropelAuth can be self-hosted.
- Account linking, a list of sessions with revoke, self-service deletion, rate limits on by default, signed webhooks, command-line checks.
- A shared sign-in server for one owner's apps, run against the OpenID Foundation's test plan.
- Against Convex Auth, the closest rival on Convex: its docs list no organisations or roles, three social providers, no rate limiting on public routes, and a deleted session that stays signed in until its token expires. Evo Auth has all four.

## The gaps, in build order

Each gap says who has it, what Evo Auth has today, where the spec rules it out, and the size.

### Stage 1. The sign-in methods people expect

Without these an outside developer will not pick it up.

| # | Gap | Who has it | Evo Auth today | Ruled out in | Size |
|---|---|---|---|---|---|
| 1 | Email and password, with email verification, password reset, a breached-password check and lockout after failed attempts | 22 of 23 (password); 18 verify email; 17 reset; 12 check breached passwords | None. No passwords anywhere | review 13 section 14; REQ-0038 | High |
| 2 | Email codes and magic links, and the email sending they need (an app-supplied sender first, a built-in one for the hosted service) | 17 of 23 (codes); 12 (links) | None | REQ-0038; DEC-0012 | Medium |
| 3 | Second factor: authenticator-app codes, backup codes, a passkey as second factor, and a way for an app to demand a fresh confirmation for its own actions | 21 of 23 (authenticator codes; 4 charge); 11 (backup codes); 12 (passkey as factor) | Confirmation only for Evo Auth's own actions; no second factor | REQ-0070 | Medium |
| 4 | Passkeys finished: sign up with a passkey, autofill in the sign-in field | 18 of 23 have passkeys; Clerk and Kinde charge for them | Sign-in and management built; no sign-up, no autofill | review 14 section 3 | Low |
| 5 | Named sign-in providers: the common ten (Apple, Microsoft, Facebook, Discord, LinkedIn, X, Slack, Spotify, GitLab, Twitch), with discovery at run time and the other ways a client can prove itself, which Apple needs | Auth.js 94, Better Auth 36, Clerk about 30, Supabase about 19, Keycloak 12, Convex Auth 3 | 2 (GitHub, Google), plus any standard provider by configuration | REQ-0038; review 11 section C | Medium |
| 6 | Username sign-in | 15 of 23 | None | not ruled | Low, after 1 |

### Stage 2. Where it can be installed

| # | Gap | Who has it | Evo Auth today | Ruled out in | Size |
|---|---|---|---|---|---|
| 7 | Published packages on npm, versioned releases, a public docs site and a five-minute quickstart | All 23 | Tarballs only; guides in the repository | DEC-0007 (tarballs); publishing is the owner's call each time | Low |
| 8 | Next.js, then React Router | Next.js is the first framework nearly every competitor lists | TanStack Start only; a plain handler for Hono, Bun, Deno and Node | not ruled | Medium |
| 9 | A Postgres storage adapter | Better Auth and most self-hosted projects run on Postgres | Convex and SQLite, with a storage contract suite ready for a new adapter | review 13 section 14 | Medium |
| 10 | User import from other services, password hashes included | 15 of 23 | None | not ruled | Medium, after 1 |
| 11 | Language packs | 10 of 23 | English, every string overridable | REQ-0070 | Low |
| 12 | A guide for checking tokens from other backend languages | 13 of 23 ship backend SDKs | JavaScript only; tokens are standard and a key set is published | not ruled | Low |

### Stage 3. What business customers pay for

This is where the competitors earn. Prices are from their pricing pages as the agents read them.

| # | Gap | Who has it, and what they charge | Evo Auth today | Ruled out in | Size |
|---|---|---|---|---|---|
| 13 | Single sign-on for a customer's own company login, per organisation (SAML and OpenID Connect) | 21 of 23 have SAML; 10 charge. Per connection per month: WorkOS $125, Stytch $125 beyond five, Clerk $75 beyond the first, Better Auth $50, Hanko $49, Logto $48 | None | REQ-0040; review 14 section 4 | High |
| 14 | Directory sync (SCIM): the customer's IT system adds and removes users | 11 of 23; 5 charge ($50 to $125 per connection) | None | REQ-0040 | High |
| 15 | A self-service page where the customer's IT staff set up 13 and 14 themselves | 9 of 23. The research names it as what most sets the leaders apart | None | not ruled | Medium, after 13 |
| 16 | Organisation extras: roles made at run time per organisation, verified domains with automatic joining, invitations sent to an email address | Custom roles 14 of 23 (4 charge; Clerk's business add-on is $100 a month); verified domains 4 | Roles fixed in config; link-only invitations | review 14 section 4 | Medium |
| 17 | Audit log for customers: per organisation, export, streaming, longer retention | 16 of 23; 5 charge, mostly for retention and streaming | App-wide events on the admin page, 90 days | not ruled | Medium |
| 18 | Impersonation: an admin signs in as a user to help them | 11 of 23; Clerk charges $100 a month, PropelAuth puts it on a paid plan | None | REQ-0040; review 11 section C | Medium |
| 19 | Custom claims in tokens | 18 of 23 | Fixed claims | REQ-0070 | Low |
| 20 | Attack protection: a bot check on sign-up, notices of a new device, risk rules | Bot checks 14 of 23, half of them paid; device and location checks 8, 6 of them paid | Rate limits only | REQ-0040 | Medium |
| 21 | SMS codes | 15 of 23 as sign-in; paid almost everywhere, passed on per message | None | REQ-0040 | Medium |

### Stage 4. The hosted service

What turns the library into something that can be billed monthly.

| # | Gap | Who has it | Evo Auth today | Ruled out in | Size |
|---|---|---|---|---|---|
| 22 | Several isolated apps on one deployment | 15 of 23 | One app per deployment; a tenant column is reserved | REQ-0126 (reserved, not built) | High |
| 23 | A dashboard: sign up, create a project, development and production environments, edit settings, manage users, see usage | 21 of 23 have a dashboard; 10 have separate environments | An admin page the app mounts itself; settings in a config file | DEC-0012; REQ-0070 | High |
| 24 | A management API over HTTP with its own keys, and webhooks on every backend with session events | 21 of 23 (API); 13 (webhooks) | An in-process API; webhooks on the standalone server only | not ruled | Medium |
| 25 | Hosted sign-in and account pages on the customer's own domain | 15 of 23 | A chooser page on the shared sign-in server, for the owner's own apps | DEC-0012 | Medium |
| 26 | Plans, metering and billing for the service itself | Every hosted competitor | None | DEC-0012 | Medium |
| 27 | Machine access: tokens for services, API keys for end users | Service tokens 15 of 23 (5 charge); API keys 6 | None | not ruled | Medium |
| 28 | A full sign-in provider for other apps and for AI agents: clients with secrets, a user-info address, refresh tokens, a consent screen, the standard signing method | Provider 16 of 23; AI agents and MCP 13, including all six developer-first services | Hub mode: listed apps only, no secrets, no refresh | review 14 section 17.3 lists the departures | High |
| 29 | Billing and entitlements for the customer's own users | Clerk and Kinde only | None | REQ-0040 | High |

### Stage 5. Trust

Buyers of sign-in ask for these before they pay.

| # | Gap | Who has it | Evo Auth today | Size |
|---|---|---|---|---|
| 30 | An independent security review, published | Standard for the paid products | Agent reviews, a comparison with other open-source systems, one OpenID conformance run | Outside party |
| 31 | SOC 2, then ISO 27001; a HIPAA agreement; an uptime commitment and status page | SOC 2 at 14 of the 20 where it was looked for; uptime commitments at 13, 12 of them on a paid tier | None; no hosted service yet | Needs 23 and a company |
| 32 | A choice of where the data is held | Rare: Descope and Kinde. Clerk, Stytch and WorkOS are US-only by their own pages, and Clerk lists an EU region as backlog | Self-hosted, so the operator chooses | Comes with 23 |
| 33 | A security policy, a way to report a fault, a changelog and an upgrade promise | All of the established ones | An upgrade guide and a security model | Low |

## How the competitors charge

- **Per active user**, with a free allowance: Clerk is free to 50,000 users, then $0.02 each; WorkOS is free to 1,000,000.
- **Per enterprise connection**: $48 to $125 a month for each customer's single sign-on or directory sync. WorkOS earns this way and gives the users away.
- **A flat plan plus add-ons**: Better Auth's library is free and its paid service is $20 a month plus $50 per connection; Clerk sells organisations and impersonation as $100-a-month add-ons.
- **An enterprise edition of an open-source project**: Ory, Authentik, SuperTokens and Logto hold back organisations, single sign-on, directory sync or attack protection.
- Keycloak and Authentik give single sign-on and directory sync away.

## What this means for the order

The lead's reading, for the owner to change:

1. Stages 1 and 2 are what any outside developer checks first. Gaps 1, 2, 3, 5, 7 and 8 are the short list.
2. Stage 3 is where the money is taken. Gap 13 is the single feature most often charged for, and 15 is what the leaders are bought for.
3. Stage 4 is needed to bill monthly. Gap 22 comes first, because the rest stands on it.
4. Stage 5 runs alongside. Gap 30 can start as soon as stage 1 is built.

Every gap marked as ruled out needs the spec's author to design it before it is built; the owner's direction of 14 November 2026 is that the product is to compete and earn.
