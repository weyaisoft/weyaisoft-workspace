<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 11

The spec author's rulings of 2026-11-12 on the two pieces that follow phase 1: sign-in providers by configuration, and an admin web UI. This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 10, this file wins.

## Why this review exists

With phase 1 built, the owner asked on 12 November 2026: "isnt there already a github oauth thing out there?", "also how easy is it to add oauth providers?" and "also do we have a web ui like clerk does or similar?", then "ok wwud for the stuff i requested". The lead decided (DEC-0010; the lead's choices, not the owner's words): stay on Evo Auth; build the generic OAuth 2 and OpenID Connect provider that phase 2 held, and let an app supply a provider of its own; build an admin web UI as a component an app mounts on its own page. The lead then asked the author to rule on the design, with these facts from the merged code:

- A provider is a plain object with six members: `id`, `kind: "oauth2"`, `label`, `authorizationUrl`, `exchangeCode`, `fetchProfile`. PKCE S256 always. The profile is `{ providerUserId, login?, name?, avatarUrl? }`; there is no email and no id_token handling.
- `PROVIDER_CREDENTIALS` in `packages/core/src/config/definition.ts` is a frozen table that knows only `github`, so a provider with another id has no credentials.
- The server API has `getUser`, `listUsers`, `banUser`, `unbanUser`, `revokeSession`, `revokeAllSessions`, the two metadata setters and `deleteUser`. Nothing lists a user's sessions or the auth events, and nothing in the browser can call these.

The author read Clerk's docs for A1, A6 and B1 (sources at the end).

## A. Generic providers

**A1. Two kinds, as two factories that return the same provider object: `oauth2({...})` and `oidc({...})`. An app may also pass its own provider object, so the `Provider` type becomes a public export.**

- Clerk's custom social connection is OIDC-first: a name, a key, a discovery endpoint, the client id and secret, and optional PKCE. Manual endpoint setup is available, a user-info URL takes priority over the id_token, and attribute mapping covers non-standard claims.
- Reason: many providers worth having (GitHub among them) are plain OAuth 2 with a user-info endpoint, while OIDC providers give a signed identity worth checking. One factory cannot cover both without a mode flag that changes its security properties. A custom provider object is trusted app code, and state, PKCE, sealing and the session stay in core whatever it does.
- This reverses the author's earlier ruling that the interface stays internal until phase 2. Phase 2 is the thing being pulled forward.
- Confidence: 88%.

**A2. Explicit endpoints in the config, and no discovery at run time.**

- `oauth2`: `id`, `label`, `authorizationEndpoint`, `tokenEndpoint`, `userinfoEndpoint`, `scopes`, `tokenAuth: "client_secret_basic" | "client_secret_post"` (default basic), and `profile`. `profile` maps claim paths to fields: `providerUserId` is required, and `login`, `name`, `avatarUrl`, `email` and `emailVerified` are optional.
- `oidc`: `id`, `label`, `issuer`, `authorizationEndpoint`, `tokenEndpoint`, `jwksUri`, optional `userinfoEndpoint`, `scopes` (must include `openid`; default `openid profile email`), and optional `profile` overrides. `providerUserId` is always `sub`.
- `evo-auth check` fetches `{issuer}/.well-known/openid-configuration` and reports any endpoint that differs. Discovery at run time is ruled out because Convex keeps no module state, so every sign-in would fetch it, and the endpoints would change without a deploy.
- The validator refuses: an id outside the A4 grammar; a duplicate id; an endpoint that is not `https:`, except loopback `http:` with `cookies.devMode`; an endpoint with userinfo, a fragment or a query string; a scope containing whitespace; an `oidc` provider without `openid`; a claim path that is not dot-separated identifiers; `emailVerified` set to a constant `true`. Clerk allows that last one with a warning; this product does not.
- No extra authorization parameters until a preset needs one.
- Confidence: 85%.

**A3. id_token checks, in this order, any failure being `oauth_failed`:**

1. Parse it as a compact JWS.
2. `alg` must be in an allowlist of `RS256` and `ES256`. `none` and `HS*` are refused.
3. Fetch `jwksUri` on each callback. That is acceptable because sign-in is rare and the callback bucket already limits it.
4. Pick keys by `kid` when the header has one, otherwise by `kty` and `alg`, then verify the signature. The `kid` is only a selection hint; the rule that a kid field is never trusted covers the product's own keys.
5. `iss` must equal `issuer` exactly. `aud` must contain the client id, and if `aud` holds more than one value, `azp` must equal the client id.
6. `exp` must be later than now minus the clock skew, `iat` no later than now plus the skew, and `sub` 1 to 255 characters.
7. `nonce` must equal the nonce in the sealed sign-in cookie, compared in constant time. The nonce is a new field sealed beside `state` and `codeVerifier`.

`at_hash` is not required, because the token comes straight from the token endpoint over TLS. Confidence: 90%.

**A4. Credentials follow a naming rule rather than a table.**

- The id grammar is `^[a-z][a-z0-9]{1,31}$`. The variables are `EVO_AUTH_{ID_UPPERCASE}_CLIENT_ID` and `EVO_AUTH_{ID_UPPERCASE}_CLIENT_SECRET`. GitHub's existing names already fit the rule.
- `PROVIDER_CREDENTIALS` is replaced by that rule. `secrets.providerCredentials(id)` reads the derived names, and only the auth role gets them.
- The definition table documents the pattern once. `evo-auth init` writes both variables for each configured provider into `.env.example`. `evo-auth check` and `createAuth` refuse a configured provider whose two variables are missing, naming them.
- Confidence: 92%.

**A5. Email is display data only.** `ProviderProfile` and the account row gain `email?` and `emailVerified` (default `false`). The user record shows the primary account's email. Nothing reads it to link, find or deduplicate users. `github()` stays as it is: adding email there needs the `user:email` scope and a second API call, and nobody has asked for it. Confidence: 85%.

**A6. Two providers, one person: separate users by default, and never linked by email.**

- Clerk links automatically on a matching verified email. This product refuses to: with app-defined providers, a misconfigured or hostile provider that asserts someone else's verified email would take over that person's account.
- Linking is explicit only. A signed-in user chooses "Connect account" in `UserProfile`, behind reverification. That is a sealed-cookie intent `link` carrying the session id. A link is refused when the provider account already belongs to another user. Unlinking is allowed while at least one account remains.
- Reason: separate users are safe, and explicit linking is the only rule that needs no trust in the provider's email.
- Confidence: 88%.

**A7. Reverification with a provider that ignores the prompt.**

- `oidc` sends `prompt=login` and `max_age=0`. When the id_token carries `auth_time`, it must be no earlier than the reverify start minus the skew. When it is absent, GitHub's documented limit applies: the round trip proves control of the provider session, not a fresh login.
- `oauth2` sends no prompt. The docs state the same limit for it.
- `github()` keeps `select_account`.
- Confidence: 82%.

**A8. Tests.** Extend the existing `node:http` fake with a fake OIDC provider: a discovery document, a JWKS of WebCrypto-generated `RS256` and `ES256` keys, token and user-info endpoints, and switches for a wrong `iss`, `aud` or `nonce`, an expired token, `alg: none`, `HS256`, an unknown `kid` and a missing `auth_time`. One provider conformance suite that every factory passes against the fakes. No new dependency. Confidence: 92%.

## B. Admin UI

**B1. Smallest first set.**

- Clerk's dashboard has users with search; a user profile showing identifiers, connected accounts and public, private and unsafe metadata, with edit; impersonate, lock, ban and delete; devices, with revoke one and revoke all; and admin logs.
- Build: the user list (paged, with exact search), user detail (accounts, created, banned, public metadata read-only), the user's live sessions with revoke one and revoke all, ban and unban, delete, and recent events per user and site-wide.
- Leave out: impersonation (out since review 1), lock (there are no passwords), user creation, metadata editing, and private metadata.
- Confidence: 85%.

**B2. An admin is a user id in `config.admins.userIds`.**

- That is checked on the server on every admin request. The default is empty, and with no admins every admin route answers `not_found` (404), as though the routes do not exist.
- Reason: it is explicit, reviewable in the app's code and safe by default. A claim in the token would make admin status as stale as the token. An app-supplied function is more flexible, but nobody needs it yet.
- Changing admins needs a deploy. Operators find their own id in `UserProfile`.
- Confidence: 87%.

**B3. New routes under `{basePath}/admin/`, never functions the app exposes.**

- Each admin request needs a Bearer access token, a live session read from storage (not the token alone), a user who is not banned and whose id is in the list, the Origin check on POSTs, and buckets `admin_read` (per session, 300 per 600 s) and `admin_write` (per session, 30 per 600 s). A non-admin gets 404.
- Reverification within `reverification.maxAgeSeconds` applies to ban, unban and delete. Revoking sessions is protective, so it is not behind reverification.
- Reason: exposing the server API through each app's own functions would make every app re-implement the authorisation check, and an admin key must never reach the browser.
- Confidence: 85%.

**B4. New reads.**

- Users: page size `LIST_USERS_PAGE_LIMIT`; exact search by user id, provider login or email through indexed equality (no prefix search); a filter for banned users.
- User detail: the API's view of the user, without `privateMetadata`, plus an `isAdmin` flag.
- A user's sessions: live only, at most 100, with `sessionId`, `createdAt`, `expiresAt` and user-agent text.
- Events, per user and site-wide, newest first, 100 per page: `type`, `at`, `sessionId?`, `reason?`, `actorUserId?`.
- Private metadata is never shown. Reason: apps keep server-only data there, and "private" has to mean it stays on the server.
- Confidence: 85%.

**B5. What admin actions record, and what they may not do.**

- Every admin write records the existing event type plus `actorUserId`. Such an event belongs to the actor and names the target only by id, so deleting the target does not erase the record of who deleted them.
- Admin routes refuse any write action on the caller themselves (they use their own self-service flows) and on any user in the admins list. Removing an admin needs a deploy first.
- Confidence: 88%.

**B6. Never sent to the browser:** `privateMetadata`; address HMACs; nonce hashes, generations and any MAC material; `purgeAt` and `eventsUntil`; provider tokens; secrets; and the admins list itself, beyond the per-user `isAdmin` flag. Confidence: 95%.

**B7. One `AdminPanel`** from a separate entry, `@evo-auth/react/admin`, so admin code stays out of ordinary bundles whatever the app's bundler does. It uses the existing CSS-variable appearance and overridable strings. It is desktop only, by the owner's UI rule. It renders a "not available" state when the routes answer 404. Exposing its parts can wait until someone needs them. Confidence: 88%.

**B8. Addendum (the same day, after the admin page's mockup exposed three gaps).**

- **Names in event rows.** Each event row also carries `userId`, the user the event is about. An events response carries `users: { [id]: { displayName, login? } }` for the ids on that page, user and actor alike; a deleted user is absent from the map, and the page shows a short id marked as deleted, formatted on the client. The map holds only those two fields: no email and no metadata. The extra reads are acceptable: the `admin_read` bucket counts requests, not reads, so a page is one hit however many ids it resolves, and at most 200 point reads is well inside Convex's limits. Confidence: 93%.
- **Search and filter combine, with AND.** The banned filter applies to the exact-search results as well. Reason: ignoring a visible control would surprise the admin, and on a handful of rows it costs nothing. Confidence: 96%.
- **Reverification from the admin page is REQ-0028's flow, the same as `UserProfile`:** the browser goes to the provider at once, and the page asks for a fresh confirm click on return. Reason: procedures and UI stay uniform, and two reverification flows in one product is the drift that rule exists to stop. The mockup's first version explained before leaving; if that is wanted it changes in both places as one change, and is logged as a suggestion, not applied. Confidence: 88%.

## C. Order, scope and what this supersedes

**Order.**

1. Export `Provider` and switch to the A4 credential naming.
2. `oauth2()` with the conformance suite.
3. `oidc()` with the fake OIDC provider.
4. The email fields.
5. The admin reads and routes in core, and the Convex component's functions.
6. `AdminPanel`.
7. Explicit account linking.

Reason: each step stands on the one before. The admin UI is more useful once users can come from several providers, and linking has the most moving parts.

**Out of scope:** named presets (the owner's pick, per REQ-0038), discovery at run time, linking by email, SAML, impersonation, lock, user creation, metadata editing, private metadata display, organisations and an app-supplied admin function.

**What this supersedes.**

- Review 1, point 11, left the dashboard and the generic OIDC provider out of phase 1. Both are now in.
- The provider interface was internal. It is now public.
- ARC-0026, "never says whether a user exists", now has a scoped exception for admins.
- Review 3 G's "banning stays a server function": that function stays, and the admin route is added beside it.
- The CLI still holds no deployment credentials.

The author's overall rating: Complexity High, Confidence 82%. The largest risks are the id_token validation path, which only the fake provider tests, not a real OIDC provider, and the admin authorisation path. Both get the stricter security review.

**The author's recommendation.** Run one real OIDC sign-in against a provider the owner already has an account with before calling `oidc()` done. The fake proves the checks, but only a real issuer shows the reading of its tokens is right. Which provider to use is the owner's choice, because it is his account.

## Sources (read by the author on 2026-11-12)

- Clerk: Add a custom OAuth provider as a social connection: https://clerk.com/docs/guides/configure/auth-strategies/social-connections/custom-provider
- Clerk: Custom OIDC provider (enterprise connection): https://clerk.com/docs/guides/configure/auth-strategies/enterprise-connections/oidc/custom-provider
- Clerk: Account linking: https://clerk.com/docs/guides/configure/auth-strategies/social-connections/account-linking
- Clerk: User profile in the Dashboard: https://clerk.com/docs/guides/dashboard/user-profile
- Clerk: User impersonation: https://clerk.com/docs/guides/users/impersonation
- Clerk: Admin Logs: https://clerk.com/docs/guides/dashboard/logs/admin-logs

## D. The records pass's choices, confirmed or corrected (the same day)

Where sections A to C left a developer to guess, records pass 10 chose the form closest to the existing routes and records, and the lead put the 25 choices to the author. Most stand; six are corrected and one gains a check.

**Stand.** The admin paths (`GET /admin/users`, `/admin/user`, `/admin/user/sessions`, `/admin/events`; `POST /admin/user/ban`, `/admin/user/unban`, `/admin/user/delete`, `/admin/sessions/revoke`, `/admin/sessions/revoke-all`); 404 for a missing or bad access token, the same as a non-admin; `400 invalid_request` for a write on yourself or another admin, with no new error code; a POST answers `200 {done: true}`; search returns at most 100 results with `truncated` and no cursor, while the plain list pages by cursor; up to 400 point reads for an events page of 100, because `login` needs the primary account; email is at most 254 characters with no control characters and `emailVerified` is true only for the boolean `true`; `GET /me` shows no email; `authorizationUrl` takes `reauthenticate` and `nonce` in place of `prompt`, `fetchProfile` gets a second context argument and `ProviderTokens` gains `idToken`; with a user-info endpoint, the user-info `sub` must equal the id_token's; the nonce is 32 random bytes; `evo-auth check` exits 1 on a discovery mismatch or a discovery document it cannot read; the fake OIDC provider lives beside the fake GitHub in `packages/core/test-support`, not in the published testing entry; linking takes two round trips, reverification then the link start; `POST /account/unlink` takes `{provider, providerUserId}` behind reverification and `GET /me`'s accounts gain `providerUserId`; the admin page keeps previous pages as a list of cursors, carries its pending action the way `UserProfile` does, and the example app ships with `admins.userIds` empty.

**Corrected.**

- **Order of checks.** The target is checked before reverification: route, method, Origin, token, the admins list, the live session, the bucket, input, target, reverification. Reason: otherwise an admin is sent to the provider for an action that is then refused on themselves or on another admin.
- **`admins.userIds` entries** are at most 64 printable ASCII characters, the rule the storage contract applies to user ids. "No control characters" alone would admit ids no adapter can produce.
- **Login and email are indexed on lowercase forms,** written beside the displayed value (`loginLower`, `emailLower`), and search lowercases the term. Reason: GitHub logins and email domains are case-insensitive, so a case-sensitive exact search misses users the admin can see. `users.by_bannedAt` and `authEvents.by_userId_actorUserId` stand.
- **The promise of review 10 sections 20 and 21 is restated,** because a kept admin event can name a session whose row was deleted with its user: "No event written by the user's own flows outlives the session row it names. Admin actor events kept after their target's deletion are excluded by design, and nothing reads a session through an event." The property test is scoped to match. The contract case for a missing field sorting first stands.
- **`validateConfig` checks every provider's generic shape:** the id grammar, the label rules, the six members and their types, and duplicate ids, with loopback http under devMode. The factories check their own options as well. Reason: an app-supplied provider object never passes through a factory, so without this it would get no checks at all.
- **Linking and unlinking record events,** `account_linked` and `account_unlinked`, because both change who can sign in as the user. They name the user, the provider and `providerUserId`, and no session id: neither writes the session row, so naming a session would break the restated promise. Unlinking the last remaining account is refused.

**Added.** `oidc()` uses `client_secret_basic` only, and `evo-auth check` also exits 1 when the discovery document lists `token_endpoint_auth_methods_supported` without it, because that provider cannot work with `oidc()`.

**Clarified.** "First call" for `providerCredentials(id)` means within one `createAuth` instance, which is built per request; nothing is cached across requests. A5's rule reads "no decision about identity or access reads email"; the admin's exact email search is a lookup whose result is shown and never acted on automatically, so it is not an exception. The docs show how an operator adds their own id to `admins.userIds`.

The author's rating for this section: Complexity Low, Confidence 91%. The author's advice: apply the index and shape-check corrections before any index or provider code is written, since an index changed after rows exist needs a backfill and a shape check added after app-supplied providers ship would be a breaking change.

**Four further choices, all confirmed (the same day).** Applying the corrections forced four more choices by the records pass, and all stand. An account written before the email-fields task gets `loginLower` and `emailLower` at its next sign-in, with no backfill: no release has been cut, so no deployment holds rows a backfill would fix, and the upgrade note says so; if a release ships before that task, the backfill pattern ARC-0036 used for `purgeAt` becomes the answer. The events table gains `provider?` and `providerUserId?`, with the bounds of the account fields (the provider id grammar; `providerUserId` 1 to 255 characters), shown in the admin's event list when present and never in anything `GET /me` returns. A link that changes nothing records no event, by the rule of review 10 section 20: no event without a change. The two link events and the two fields are built with explicit linking (step 7); the admin's event list from step 5 renders whichever fields are present and needs no change when they arrive. The author's rating: Complexity Trivial, Confidence 95%, and no further rulings are needed for review 11 as it stands.


## E. The admin list's fields and `searchBy` (the same day, after the mockup was approved)

The owner approved the admin page's mockup (design B). Its users list shows each user's login, a chip per linked provider and an Admin badge, and its search box has a chooser for user id, login or email. The merged routes carried neither, and the developer of the admin page stopped before writing code. The lead put two questions and one reading to the author, who ruled as follows. Where this section differs from B4 or addendum B8, this section wins.

**The list entry (agreed as proposed; the author's confidence 92%).** Each entry of `GET /admin/users` gains `login?`, the primary account's, by the same earliest-linked rule as the events users map; `providers`, the distinct provider ids in linking order (a user can have two accounts with one provider, and the id is listed once); and `isAdmin`, computed in the route. Reason: the owner approved the mock, so it is built as shown, and none of these fields is on B6's never-sent list; the admins list itself still never leaves. Cost: one indexed accounts read per row, at most 100 per page, counted as one `admin_read` request.

**The search chooser (agreed, with one tightening; 90%).** `searchBy` is required whenever `search` is given. Its values are `id`, `login` and `email`, and only that field is matched. A missing or other value is `400 invalid_request`. There is no path that matches all three. It combines with `banned` by AND, and a search takes no cursor, as before. Reason: the panel always sends it, no release has been cut and nothing else calls the route, so keeping the all-three path would leave untested code for nobody; removing the chooser would change a mock the owner approved.

**`GET /admin/user`'s accounts (the lead's reading, confirmed).** They gain `email` and `emailVerified` once the email fields exist. Those two, the search by login and by email and their lowercase indexes belong in the task after the email-fields task, the first point at which the data exists.

The author's rating: Complexity Trivial, Confidence 91%. As built: the list fields and `searchBy` with `id` alone merged as `b327f3d`; `login`, `email`, the two indexes and email in the admin responses merged as `54ae233` (IMP-0065).


## F. The link start is a same-origin POST (the same day, found while building step 7)

Before writing any code, the developer of explicit linking (IMP-0063) reported that nothing in A6, ARC-0048 or ARC-0042 stopped a page on another site from starting a link. The link start was `GET {basePath}/{provider}/start?intent=link`; within the 600-second window after a reverification, another origin could navigate the browser there, the SameSite=Lax refresh cookie would ride on that top-level GET, every check would pass, and the account the browser was signed in to at the provider, possibly an attacker's, would be attached to the user. The reverify start has the same exposure and is harmless, because its callback accepts only an account the user already holds. The lead put the gap and three options to the author, who ruled as follows. Where this section differs from A6, this section wins.

**1. A POST link start, separate from the GET start (the author's confidence 92%).** `POST {basePath}/{provider}/link`, body `{ "redirect": "/relative/path" }`, with the protections of the other self-service POSTs: the Bearer access token, the Origin check, a live session read, the `self_service` bucket, and `lastVerifiedAt` within `reverification.maxAgeSeconds`. The redirect must be relative, as now. It answers `200 { "url": "<provider authorization URL>" }` with `Set-Cookie` for the sealed oauth cookie carrying `intent: "link"`, the session id, state, verifier and nonce. The React Connect button calls it with `fetch` and then runs `location.assign(url)`. It is not a 303: `fetch` would follow a cross-origin redirect itself and fail on CORS. The GET start with `intent=link` answers `400 invalid_request`; sign-in and reverify keep using the GET start unchanged. Reason: it reuses the one cross-site defence the product already has and tests; another site can neither send the Bearer token nor pass the Origin check, and nothing depends on whether a browser sends Fetch Metadata.

**2. The 600-second window stays, and a completed link consumes it (85%).** A successful link clears `lastVerifiedAt`, so a second link needs a fresh reverification. Starting a link does not consume it, so an abandoned attempt costs the user nothing. Reason: once the start is same-origin only, a shorter window adds little, while single use stops one verification from covering several links.

**3. `oauth2()` providers may be linked, with no extra step (80%).** With the POST only the user can start a link. The remaining case is someone else signed in at that provider in the same browser. For it, the return lands on the sealed redirect with `evo_linked=1`, and `UserProfile` shows "Connected `<login>` on `<provider label>`" with that account's avatar, so a wrong account is visible at once and can be disconnected. Reason: refusing these providers would make them second-class for a case the user can see and undo.

**4. The callback's link branch (88%).** It refuses with `oauth_failed` unless all of these hold: the provider in the seal matches the callback's provider, and the usual state, PKCE and id_token checks pass; the sealed session is still live, belongs to a user who is not banned, and that user is still the session's owner; no other user holds that provider account; the user holds no other account at that provider (one account per provider per user; the same account again is a no-op with no event). The session is never created, switched or rotated: only the account row is written, plus `account_linked` with no session id, and `lastVerifiedAt` is cleared. Reason: the link branch accepts accounts the user does not yet hold, so it has to pin both who is linking and what is being linked; one account per provider keeps `UserProfile` and the admin page unambiguous.

**5. Wording for `docs/security-model.md` (90%).** "Linking attaches the account the browser is signed in to at the provider when the user clicks Connect. The link starts with a same-origin POST, so another site cannot begin one. A provider that cannot force a fresh sign-in (any `oauth2()` provider) may attach whichever account is signed in at that provider in this browser. After linking, the profile page shows which account was connected, and the user can disconnect it. Accounts are never linked by email."

The author's rating: Complexity Low, Confidence 88%. The author also asked for one three-browser case before the task's review: reverify, have the GET start with `intent=link` answer 400, then link through the POST and see the connected account shown.

## G. A pending admin action is bound to a click in this tab (13 November 2026, found by the security review of step 6)

The security review of the built AdminPanel (IMP-0062, branch commit b96c8c0) failed on one finding. B8 point 3 says the pending action and its target "travel the way UserProfile's pending delete does", and the build did that: the return marker was `evo_reverified=admin-<action>:<userId>` in the address and nothing else. A link an ordinary user sends an administrator therefore opened the Ban, Unban or Delete confirmation for a user the administrator never chose, with a banner saying they had just confirmed with the provider; inside the reverification window one click deleted that user. The fresh click, the refusal for yourself and other admins, and the server all held. The author's words: "My B8 point 3 caused this. 'Travel the way UserProfile's pending delete does' copied a mechanism that is only safe when the target is yourself." The author ruled as follows; this section replaces that sentence of B8 point 3.

**1. The mechanism (the author's confidence 92%).** Before starting reverification for a pending action, the panel stores `{me, action, userId, nonce, expiresAt}` in this tab's sessionStorage under one fixed key, and the return marker carries only the nonce. On return, the confirmation opens only when the marker's nonce matches an unexpired stored entry whose `me` is the signed-in user. The entry is deleted when read, the marker is removed from the address, and anything else opens nothing.

**2. The details.** The nonce is 16 bytes from `crypto.getRandomValues`, base64url. The expiry is a fixed 600 s stored in the entry, not read from `publicConfig`, whose fields are exact by ruling; it is housekeeping, and the nonce is the protection, since an attacker cannot know it. The marker is removed from the address on load whether or not it matched, so a crafted link leaves nothing behind. The "You confirmed with …" banner appears only on a match; every other case renders as a plain visit. When sessionStorage throws or is unavailable, reverification starts anyway and nothing opens on return: the administrator's second click goes through because `lastVerifiedAt` is fresh. Tests: a well-formed marker with no stored entry opens no dialog, and one where the stored entry's `me` differs from the signed-in user.

**3. Why not seal it into the oauth cookie.** The server would have to echo the pending action back, which adds a response field and server code to protect state that only this tab needs. sessionStorage belongs to one tab and survives the round trip to the provider in that tab.

**4. UserProfile gets the same mechanism, as its own change straight after IMP-0062 (90%).** One shared helper serves both screens, so the admin page and the profile keep one way of doing reverification. Reason: a crafted link plus one click inside the window deletes the visitor's own account. That is data loss, which gets the stricter treatment, so it is not left in a log. It stays out of the IMP-0062 branch only because that code is merged and outside the task's paths.

The author's rating: Complexity Low, Confidence 91%.

**5. The profile's three pending actions, and its display markers (the same day, the author's follow-up; 92%).** All three of `UserProfile`'s pending actions (`delete`, `link.{provider}` and `unlink.{provider}`, as the source names them; the lead's question said `connect.{provider}`) move to the stored entry, on the profile page and in `UserButton`'s menu, so the product has one mechanism for every pending action. `evo_profile`, `evo_connect` and `evo_linked` stay display-only, but `evo_linked`'s "Connected `<login>` on `<provider>`" banner must take its text from `GET /me`'s most recently linked account, never from anything in the address; otherwise a crafted link could show a false "Connected" message. All three markers are removed from the address once they have been read. Tests: one per action in which a crafted marker without a stored entry opens nothing, and one for a crafted `evo_linked`.
