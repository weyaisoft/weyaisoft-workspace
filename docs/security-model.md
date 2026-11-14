<!-- trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0032 REQ-0079 REQ-0006 REQ-0074 REQ-0057 REQ-0045 ARC-0007 ARC-0016 ARC-0028 ARC-0010 ARC-0012 REQ-0082 REQ-0083 REQ-0084 REQ-0089 ARC-0038 IMP-0025 -->
# Security model

This page is for a developer or security reviewer deciding whether EVO_AUTH fits their app. It says how the sign-in works, what protects it, and what it does not protect against. The limits are listed in plain words: read them before you ship.

## The cookies

Sign-in uses three long-lived cookies, all first-party to your app, one short-lived cookie for the sign-in in progress and, with passkeys on, one for the passkey ceremony in progress. Names are shown with the default prefix `evo`. With `cookies.devMode` on (http on localhost only) the `__Host-` and `__Secure-` prefixes and the `Secure` flag are dropped.

| Cookie | Name | Holds | Script can read it | Path |
| --- | --- | --- | --- | --- |
| Session | `__Host-evo_session` | The access token: a short-lived ES256 JWT (`accessToken.lifetimeSeconds`, 300 seconds by default). | No (`HttpOnly`) | `/` |
| Refresh | `__Secure-evo_refresh` | The refresh token `{sid}.{gen}.{nonce}.{mac}`. | No (`HttpOnly`) | `{basePath}` only |
| uat | `__Host-evo_uat` | `{signedInSeconds}.{sessionId}`, or `0` when signed out. Says whether a session exists, so a page knows to try the handshake. | Yes | `/` |
| Sign-in (sealed) | `__Host-evo_oauth` | The sign-in attempt in progress (its state, PKCE verifier and OpenID Connect nonce among it), sealed with a key derived from `EVO_AUTH_SECRET`. Lives 600 seconds and is cleared when the sign-in finishes. | No | `/` |
| Passkey (sealed) | `__Host-evo_passkey` | One passkey ceremony's challenge, its purpose (add, sign in or confirm) and, to add or confirm, the session id, sealed under its own name so it never opens as the sign-in cookie. Lives 120 seconds and is cleared by the ceremony's verify request, whatever its outcome. | No | `/` |

An access token is verified with the public keys alone: the ES256 signature, then `iss`, `aud`, `v`, the type and limits of every other claim, and `nbf` and `exp`. A claim the verifier does not know is ignored and never returned to your code, and every claim it knows is checked as before, so a newer server can add a claim without older apps refusing its tokens.

The refresh cookie's path keeps it off page routes, so only the auth endpoints ever see it. The server never returns a refresh value to a page.

A page request with an expired access token and a `uat` that names a session gets a 307 to `{basePath}/handshake`. The handshake rotates the refresh token, sets the cookies and sends the browser back once. A browser that is prefetching is refused, so a prefetch never rotates a token. A loop guard ends a repeated handshake signed out.

## Rotation and the grace window

Each refresh issues a new refresh token and retires the old one. The immediately previous token may be exchanged again for `refresh.reuseGraceSeconds` (30 by default, at most 60). That window exists for concurrent reloads and for a response that never arrived.

A token older than that, used again, is treated as stolen: the session is revoked as `refresh_reuse`. **At 0, the window is off**, and every lost response, double reload or restored tab group ends the session and costs the user a sign-in.

## OpenID Connect id_tokens

A provider made with `oidc()` gets a signed id_token from the service's token endpoint. EVO_AUTH treats it as hostile until every check below has passed, in this order, and the first failure ends the sign-in with `oauth_failed`, no session, and only the sign-in cookie cleared. Nothing the token or the service said reaches a log line, an error or an event.

1. It is a compact JWS: three base64url parts, the header and the payload JSON objects.
2. Its `alg` is `RS256` or `ES256`, read from the header and held to that list, never taken from a key. `none`, every `HS*` and anything else are refused before a key is looked at, so a token signed with HMAC under the service's public key goes nowhere. A `crit` header is refused.
3. The JWKS at `jwksUri` is fetched at every sign-in, with no redirect followed, a 10-second timeout and a 1 MiB cap, and nothing of it is kept.
4. The candidate keys are those of the algorithm's type, with that `alg` and `use` `sig` when a key names them, so a key marked `use: "enc"` is never used. They are narrowed by `kid` when the header has one; the `kid` only picks keys. An RSA key whose modulus is shorter than 2048 bits is not used either, as RFC 7518 section 3.3 requires for `RS256`; its size is read from the key's `n` before it is imported. The signature must verify against one of the keys left.
5. `iss` equals the configured issuer exactly; for `google()`, either of the two forms Google documents, `https://accounts.google.com` and `accounts.google.com`. `aud` contains the client id, and when `aud` holds more than one value, or `azp` is present, `azp` equals the client id.
6. `exp` is later than now minus `clockSkewSeconds`, `iat` no later than now plus it, and `sub` is 1 to 255 characters.
7. `nonce` equals the nonce sealed in the sign-in cookie at the start, compared in constant time.
8. For a reverification, a present `auth_time` must be no earlier than the reverification's start minus `clockSkewSeconds`.

`at_hash` is not checked: the token comes straight from the token endpoint over TLS. With a `userinfoEndpoint`, the user-info answer's `sub` must equal the id_token's. Every answer a provider request reads, of any kind, is cut off past 1 MiB.

## The client address and the three modes

Rate limits count per client address. The auth side learns the address in one of three ways, chosen by whether `EVO_AUTH_PROXY_SECRET` is set, never by anything in the request.

| Mode | When | Where the address comes from |
| --- | --- | --- |
| `proxy` | The proxy secret is set. | Only `X-Evo-Client-IP`, and only on a request carrying the right `X-Evo-Proxy-Secret`. Anything else is `proxy_refused`. |
| `connection_address` | No proxy secret; the adapter passes `{ source: "connection", address }`. | The connection's own address. No header is read. |
| `convex_dev_metadata` | No proxy secret and `cookies.devMode` on. | Convex's request metadata. On a local deployment it is the leftmost `X-Forwarded-For`, which a client sets freely. |

On Convex outside the development cookie mode, the proxy is mandatory. In proxy mode, a caller who skips the proxy and calls the Convex site directly costs one setup per request and is refused. See [The proxy and the client address](proxy-and-client-address.md).

## Revocation

Revoking a session, banning a user, signing out everywhere and deleting an account are flag-first: the flag is set in one write, so access ends at once, and the rows are cleaned up in batches. The auth routes check the session on every request. A Convex function checks only the token, so a token issued before a revocation still works there until it expires.

Removing a way to sign in ends the user's other sessions. When a user disconnects an account or removes a passkey, every other session of theirs is revoked as `credential_removed` in the same operation that deletes the row, and the session they did it from stays signed in. Someone who got in through a compromised account is signed out when the user disconnects it, even if they later confirmed their identity some other way. When an admin removes a user's passkey, all of that user's sessions end. On Convex, an access token already issued keeps working until it expires (`accessToken.lifetimeSeconds`, 300 seconds by default), the same limit as signing out everywhere.

## The admin routes

The routes under `{basePath}/admin/` (nine, and with passkeys on a tenth that removes a user's passkey) are reachable from a browser, so they are checked on the server, in this order, on every request: the path (with `admins.userIds` empty the paths do not exist at all), the method, the Origin check for a POST, the Bearer access token, whether the token's user is in `admins.userIds`, whether the session is live in storage (not banned, not deleted, not revoked), the `admin_read` or `admin_write` bucket, the input, the target, and last, for ban, unban and delete, the recent confirmation with the provider.

- **A failed admin check looks like a missing path.** A missing or bad token, a user who is not listed, and a listed user whose session has ended all get the same `404 not_found` as a path that does not exist, with the same body and headers. The method and the Origin are checked first, so while `admins.userIds` lists anyone a wrong method is `405` and a POST from another origin is `403`, which shows only that the deployment lists admins. The token and list checks make no storage call; the session check makes one read whatever the reason. Admin status is never read from a token and never comes from app code: the list is in the config, and changing it needs a deploy.
- **An admin cannot act on themselves or on another admin.** Such a write is `400 invalid_request`, decided before any confirmation with the provider, so an admin is never sent to the provider for an action that will be refused.
- **One exception to "a refusal never says whether a user exists".** Once a caller has passed the admin check, a route may answer `404 not_found` for a target user or session that does not exist. This applies to listed admins only.
- **What is sent, and what is never sent.** An admin response carries a user's email and each linked account's email and `emailVerified`, for the admin to read; no decision about who a user is or what they may do reads an email, and every action names its user by the stored id. No admin response carries `privateMetadata`, an address HMAC, a nonce hash, a generation or other MAC material, `purgeAt` or `eventsUntil`, a provider token, a secret, the lowercase search forms `loginLower` and `emailLower`, or the admins list beyond the `isAdmin` flag on each user of the list and on user detail. Every response is built from a list of allowed fields and carries `Cache-Control: private, no-store`.
- **The record of who acted is kept.** Every admin write records `actorUserId`, the admin. Deleting a user removes that user's own events but keeps every event an admin wrote about them until the event retention expires, so deleting a user does not erase the record of who deleted them. Such a kept event may name a session whose row was deleted with its user; nothing reads a session through an event.

## Linking accounts

Linking attaches the account the browser is signed in to at the provider when the user clicks Connect. The link starts with a same-origin POST, so another site cannot begin one. A provider that cannot force a fresh sign-in (any `oauth2()` provider) may attach whichever account is signed in at that provider in this browser. After linking, the profile page shows which account was connected, and the user can disconnect it. Accounts are never linked by email.

- **Why never by email.** A provider is app-defined, so a misconfigured or hostile provider could assert someone else's verified email. Joining users on a matching email would let it take over that person's account. Joining only on the user's own request, from a signed-in session, needs no trust in any provider's email; no decision about identity or access reads an email.
- **What the link start checks.** `POST {basePath}/{provider}/link` needs the Origin check, the Bearer access token, a live session and a confirmation with the provider within `reverification.maxAgeSeconds`, and counts toward `self_service`. The `GET` start refuses `intent=link` with `400 invalid_request` and sets no cookie.
- **What the callback checks.** The usual state, PKCE and, for `oidc()`, id_token and nonce checks; then the session sealed in the attempt must still be live, its user neither banned nor deleted, and its confirmation still recent. An account another user holds, and a second account at a provider the user already has one at, are refused with `oauth_failed` and change nothing. A completed link writes only the account row and `account_linked`, never creates, switches or rotates a session, and clears the confirmation, so each link needs its own.
- **Unlinking** is a self-service POST behind the same confirmation. The last account cannot be removed. Unlinking ends every other session of the user (see [Revocation](#revocation)). Linking and unlinking each record an event with the user, the provider and the provider's account id, and no session id.

## Passkeys

With `passkeys.enabled` on, a signed-in user can add a passkey and then sign in or confirm their identity with it. The routes under `{basePath}/passkeys` follow the self-service rules: the Origin check on every POST, and for every route but sign-in the Bearer access token and a live session. With passkeys off the paths do not exist.

- **The challenge lives only in the browser's cookie.** Each ceremony's 32 random bytes go out in the options and are kept only in the sealed passkey cookie, bound to the ceremony and, to add or confirm, to the session. An options request writes nothing to storage. A verify request refuses a missing, expired or foreign cookie, and clears it whatever the outcome, so a challenge is used once. A replay needs the victim's `HttpOnly` cookie and the signed response together, within 120 seconds; once the passkey's signature counter is above 0, a replayed response is refused by the counter rule as well. This limit is accepted rather than closed with a stored challenge because winning that race needs the victim's `HttpOnly` passkey cookie and their signed response at once, and anyone holding both can already sign in with them and take the session cookie that comes back, so it gives an attacker nothing they did not already have.
- **Verification comes before storage.** The browser's response is checked against the origin of `publicUrl` exactly and against `passkeys.rpId`, with user verification required, before any storage write. Registration asks for attestation `none`, so it trusts the authenticator for no claim about its make; the credential id inside the signed authenticator data must equal the one the browser reports, and an id longer than 1,023 bytes is refused.
- **A passkey sign-in finds the user by the credential alone.** The credential id's SHA-256 is looked up; the user handle must be present and must be that passkey's owner, and never picks the user by itself. A banned or deleted user is refused. Every failed passkey check answers the same `400 invalid_request`, whatever the cause, and the log names the cause by a code only, never a credential id, key, counter, challenge or user id.
- **The counter rule.** Once a passkey's stored counter is above 0, a returned counter that is not greater, 0 included, is refused as a sign the authenticator may have been cloned. A synced passkey reports 0 every time and passes.
- **Adding a passkey uses up a recent confirmation**, exactly as linking an account does, and removing one needs a recent confirmation without using it up. A user holds at most 20 passkeys. The last way to sign in, accounts and passkeys counted together, cannot be removed by the user or by an admin; an admin removal is recorded with the admin as actor. A user's removal ends their other sessions, and an admin's ends all of the user's sessions (see [Revocation](#revocation)).
- **Every passkey sign-in completion counts toward `passkey_signin`**, per client address, before the passkey is looked at.
- **`passkeys.rpId`** may name a parent domain of `publicUrl`'s host. There is no public-suffix check: a wrong value fails safe, because the browser refuses the ceremony.
- **The sign-in page follows only a relative way back.** On a shared sign-in server the chooser links to the hub's sign-in page with `redirect` set to the way back to its authorize request. `SignIn` follows that value only when it is a single relative path the redirect rule accepts, never an absolute address, so the link cannot send a person off the hub; anything else is ignored. With `intent=reverify` it confirms the signed-in person with their own passkey and never starts a sign-in, so the link cannot swap the hub session for another person's.

## Organisations

With `organizations.enabled` on, the routes under `{basePath}/organizations` follow the self-service rules: the Origin check on every POST, the Bearer access token and a live session. With it off the paths do not exist.

- **Permissions come from storage, never from the token.** Each route calls one storage operation with the caller as the member, and the operation reads the membership and maps its role through `organizations.roles` in the same transaction. A member removed a moment ago is refused at once, even with a token that still has time left. The roles reach storage from the server's validated config, built by the same function the server API uses.
- **A non-member learns nothing.** Someone who is not a live member gets the same `404 not_found` as for an organisation that does not exist, on every route about it. A member whose role lacks the permission gets `forbidden`.
- **Nobody grants beyond their own role.** A member may give a role, or change or remove a member, only when that role holds no permission the member's own role lacks (`role_above_own`). App admins on the admin routes, and the server API, are exempt.
- **Every organisation keeps a manager.** A role change, removal or leaving that would leave no member holding `org:memberships:manage` is refused as `last_manager`, for members and admins alike.
- **Deleting needs a recent confirmation**, on the member's route and the admin's. Changing roles and removing members do not: both can be undone, and the last-manager rule prevents the damaging case.
- **What is sent.** Members see an organisation's name, slug, image and creation time, and members' names, pictures and roles. Admins also see `publicMetadata` and the creator's id. `privateMetadata` is never sent, and no refusal or log line carries a value.
- **The admin routes** follow the order of checks above, with the admin recorded as `actorUserId` on every event.
- **Invitation links are secrets that work once.** A link carries 32 random bytes in base64url; storage keeps only their SHA-256, as for the hub's authorization codes. The link is answered once to its creator and given to `onInvitationCreated`, which runs after the invitation is saved, outside storage: only the token's hash is ever an argument of a storage operation or a Convex component function, so the link is in no row, scheduled function, auth event, log line or error. Preview and accept take the token in the JSON body, never in the address, so it stays out of server logs and the Referer header. Accepting adds the membership and deletes the invitation in one operation, so two accepts of one link add one member. A missing, expired, revoked or used link gets one `404 not_found`. A link expires after at most 30 days, 7 by default, and a sweep removes expired rows.
- **An invitation grants no more than its creator could.** A member needs `org:invitations:manage` and may invite only for a role that holds no permission their own role lacks, so a second account cannot get round the rule above. App admins and the server API are exempt. Invitations are never matched by email.
- **A link stops working when its creator loses the right to grant it.** Each invitation records whether a member, an app admin or the server API made it, and every preview and accept checks that creator again: a member must still be a member of the organisation, neither banned nor deleted, with a role that still holds `org:invitations:manage` and every permission of the invited role; an app admin must still be in `admins.userIds`, neither banned nor deleted. So a member who is removed, demoted, banned or deleted, or no longer allowed to invite, cannot rejoin through a link they made earlier, and nobody has to remember to revoke it. A link that fails this check gets the same `404 not_found` as a revoked one, so whoever holds it learns nothing about its creator. Links made through the server API are the app's own and are not checked this way.
- **`evo-auth check` prints the roles fingerprint**, computed from the config alone as `evo-auth-server check` computes it. An app that checks permissions with its own copy of the config can compare the two.

## Organisations: the active organisation and the `o` claim

With `organizations.enabled` on, each session can have one active organisation.

- **The claim names, it does not grant.** The access token carries `o: { id, slg, rol }`: the organisation's id, its slug and the member's role key, never a permission list. Permissions are worked out from the role through the `organizations.roles` of the config doing the reading. The verifier refuses a token whose `o` is anything but those three strings within their limits. With organisations off, no token carries `o`.
- **Only a live member can set it.** `POST {basePath}/organizations/active` checks the membership in storage. Someone who is not a member gets the generic `not_found`, and nothing is written. The new token comes from a refresh-token rotation, so it needs the refresh cookie of the same session as the Bearer token.
- **Every refresh reads storage again.** A removed member's next token has no `o`, and the session forgets the organisation. A changed role or slug is in the next token. So a removal or a demotion reaches tokens within one access-token lifetime (`accessToken.lifetimeSeconds`).
- **Evo Auth's own routes never decide from the claim.** Every organisation route reads the membership from storage. In your own code, `hasPermission` reads the claim, and `requireMembership` on Convex reads storage, for a change that must not wait out a token's lifetime.
- **A new session starts where the last one left off,** at the user's last active organisation, but only while the user is still a member of it.

## Pending actions and the way back from the provider

Every action that needs a recent confirmation with the provider and is started from the React components (deleting the account, connecting or disconnecting an account in `UserProfile`, and banning, unbanning or deleting a user in `AdminPanel`) is carried across the round trip the same way. Before the browser leaves, the page stores the signed-in user's id, the action (and for the admin page the target user's id), a random 16-byte nonce and an expiry ten minutes on in this tab's `sessionStorage`, and the address back carries only the nonce. On return, the confirmation opens only when the nonce matches the stored entry exactly, the entry has not expired and it is the signed-in user's; the entry is deleted and the marker removed from the address either way, and the action itself still waits for a click.

- **A link cannot open a confirmation.** Someone who sends a signed-in user a link with a marker cannot know the nonce, so the page renders as a plain visit, with no confirmation and no "You confirmed" line. `sessionStorage` belongs to one tab, so a link opened in another tab matches nothing either.
- **The address says nothing about the action.** The address sent to the provider names neither the action nor its target. The `evo_profile`, `evo_connect` and `evo_linked` markers only choose what to show and are removed once read; the "Connected" line after a link names the account `GET /me` lists as the most recently linked, never one the address names.
- **When storage is refused**, the round trip still happens and nothing opens on return; the next click goes through because the confirmation is fresh.
- **Not a defence against injected script**, which can read the entry or send the request itself (limit 6 below).

## A content security policy

A strict policy limits what injected script can do. The recipe the example app ships:

```
default-src 'self'; script-src 'self' 'nonce-<per-response nonce>'; style-src 'self'; img-src 'self' https: data:;
connect-src 'self' <your Convex origin> <its WebSocket origin>; object-src 'none'; base-uri 'none';
form-action 'self'; frame-ancestors 'none'
```

Each directive is explained on the [TanStack Start guide](tanstack-start.md#the-content-security-policy). `data:` in `img-src` is for the providers' button logos and is needed only when a provider has an icon; an app whose providers all show letter tiles may leave it out. Send it with `Cache-Control: private, no-store` and `Vary: Cookie` on every page response.

## The twelve limits

1. **A hostile sibling subdomain can set cookies, but cannot fix a session.** A compromised or hostile subdomain of your site can set cookies your app receives. The cookie reader stops a planted value from being accepted as real: a cookie name that arrives more than once counts as absent, a pair with an empty name is ignored, names are compared byte for byte, and a refresh value is used only when its session id matches the one in `uat`.
2. **Reverification is only as strong as the user's GitHub session.** GitHub returns at once for a user who is signed in and has already authorised the app. A script on the app origin can still navigate to reverification, where the account picker needs a real click on github.com. So reverification limits script injection but does not defeat it. A provider made with `oauth2()` sends no prompt at all, because plain OAuth 2 has none: a service that remembers the user sends them straight back, so reverification through it proves only that the user still controls their session at that service, not that they signed in again. A provider made with `oidc()` sends `prompt=login` and `max_age=0`, and refuses an id_token whose `auth_time` is older than the reverification's start minus `clockSkewSeconds`; a service that leaves `auth_time` out gives the same weaker proof as `oauth2()`. A provider made with `google()` sends `prompt=select_account`, because Google offers no `prompt=login`: a Google reverification confirms which Google account the user holds and does not force a fresh login at Google, so passkey reverification is the strong one. With `hostedDomain`, `google()` admits only an id_token whose signed `hd` claim is exactly that domain, and never judges by the email's domain.
3. **Wildcard redirect matching on the GitHub OAuth app must be off.** See the [GitHub OAuth app guide](github-oauth-app.md).
4. **All code deployed to your Convex deployment can read the signing key and the master secret.** Treat every dependency and every function there as trusted.
5. **A client that retries after the grace window has passed is treated as a thief.** Its session is revoked. With the window at 0, any lost response does this.
6. **The confirm click before account deletion guards against a stray link, not against injected script.** Any script holding the access token can send the delete.
7. **Users who share one client address can use up each other's buckets.** The per-address buckets are `callback_refusal`, `self_read` (the bucket of `GET {basePath}/me`, `GET {basePath}/sessions` and `GET {basePath}/passkeys`), with passkeys on `passkey_signin`, which counts every passkey sign-in completion, and, in hub mode, `authorize`, which counts refusals only. In hub mode the `token` bucket also counts refusals only, per client and address, so on one address it is shared only among requests that name the same app.
8. **Anyone holding the master secret can forge a refresh token for a known session id and force that session's revocation.** A session id is not secret. The nonce is stored hashed, so the master secret together with a copy of the database still yields no usable token.
9. **Changing `basePath` to a path nested under the old one signs each user out once.** The browser then sends both refresh values, and a valid old one is reuse.
10. **A database restore from a backup signs users out.** A user holding a grace sibling issued after the backup is revoked as `refresh_reuse` instead, because that token carries the restored row's current generation with a nonce the row does not hold.
11. **A request carrying only junk refresh values still costs one HTTP action call.** That is host-level abuse the product does not try to solve.
12. **Someone holding a real token, even one from a revoked session, can make the server do a small fixed set of reads per request.** The reads are the session and its user, and the product puts no limit on them. Raw request volume is left to your host's rate limiting.

## The shared sign-in server (hub mode)

With `hub.enabled` on, a deployment is also a small OpenID provider for your other Evo Auth apps. Its properties:

- **A code is used once, lives 60 seconds and is stored only as a hash.** It is 32 random bytes; only its SHA-256 is stored, and the code itself leaves the hub only in the redirect to the app's checked `redirect_uri`, never in a log line or an event. It is bound to the client id, the exact `redirect_uri`, the PKCE challenge and the nonce. The first attempt to redeem it uses it up, even a refused one, so of two requests for one code at once only one succeeds.
- **The token route compares three things, every time:** the client id, the `redirect_uri` byte for byte as the app wrote it in the authorize request (before any URL parsing, so a default port, a change of letter case or a trailing dot is a different value), and the SHA-256 of the PKCE verifier against the stored challenge, in constant time. Any failure is the same `400 invalid_grant`, as is a code that is unknown, used or expired, and none says which check failed. A malformed request (a missing or repeated parameter, a `code_verifier` of the wrong form, a body over 4,096 bytes) or a client the list refuses is `400 invalid_request`, decided before the code is looked at.
- **Only the code flow, with the query response mode, and only PKCE with S256.** No implicit flow, no plain PKCE. `nonce` and `state` are required, and the nonce is copied into the id_token; `auth_time` is always present.
- **Only the sites you list, and only their exact callback addresses.** `client_id` must be a bare origin, https except on `localhost` and `127.0.0.1`, matched by an entry of `hub.allowedClients`; never the hub's own origin and never a host ending in a dot. `redirect_uri` must equal that entry's callback address byte for byte, with a wildcard's host or a loopback entry's port taken from `client_id`: another path on the same site, an added query or a trailing slash is refused, so a page on an allowed site that leaks its address cannot be sent a code. A request that fails either check is refused on the hub's own page and nothing is sent to the site. Nothing is read from storage for a request before its client passes this check, except the one count its refusal adds to the bucket.
- **id_tokens and the hub's own access tokens never share an audience.** Both are signed with the hub's signing key. An access token's `aud` is `appId`, which in hub mode can never be an origin; an id_token's `aud` is the app's origin, which can never be the hub's own. The access-token verifier also requires `sid`, which an id_token never carries.
- **The hub carries no organisation.** Organisations belong to each app. The id_token the hub gives an app never has an `o` claim, even when the hub's own session has an active organisation.
- **The token route is for the app's server.** It sends no CORS headers, reads no cookie, and refuses a request whose `Origin` is not the app's own origin; a request with no `Origin`, as a server sends, passes.
- **The hub's pages cannot be framed.** Every answer of the three routes carries `Content-Security-Policy: frame-ancestors 'none'` and `Referrer-Policy: no-referrer`.
- **`prompt=login`, `max_age=0`, and a `max_age` the hub session's last sign-in is older than rerun the sign-in at the hub's provider.** `max_age` is compared in whole seconds with the session's sign-in time, the same value the id_token carries as `auth_time`, on the hub's own clock and with no allowance for skew, so the hub's decision and the app's own check of `auth_time` agree. The sign-in is rerun (with more than one, the hub sends the rerun to the provider of the person's primary account, the one they linked first, and never offers another; a fresh sign-in at any provider linked to the same user satisfies it, as it would on a first sign-in, and a rerun completed through another linked provider is only as fresh as that provider can make it: an `oauth2()` provider cannot force a new login, as for linking above; nothing becomes weaker, since the person still needs that user's hub session in that browser and could reach the same provider on a first sign-in), once, so an app's reverification still means a fresh round trip there; the id_token's `auth_time` is that sign-in's time, and the app's own check decides whether it is fresh enough. The request for the rerun and its start time are sealed in the hub's sign-in cookie, bound to that one authorize request, and never put in a URL. Coming back, the hub issues a code only when its session's sign-in time is at or after the rerun's start; when the rerun did not move it (someone else signed in at the provider, an account not linked to the hub's user), the app gets `error=login_required` with its `state` and no code is made. Apps should still check `auth_time`: a browser that drops the cookie, or a request sent without `prompt` or `max_age`, gets an ordinary answer.
- **`prompt=none` never shows a page.** With a live hub session the app gets a code as without it; with none, or one that would need a sign-in, `max_age=0` and a `max_age` the session is too old for included, it gets `error=login_required` with its `state`. `prompt=none` together with `login` is `invalid_request`. Other `prompt` values are ignored.
- **Request objects are refused unread.** A request carrying `request` goes back to the app with `error=request_not_supported`, and one carrying `request_uri` with `error=request_uri_not_supported`, each with its `state`. Neither value is read, parsed or fetched, so a `request_uri` cannot make the hub send a request anywhere.
- **A banned hub user cannot sign in to any app through the hub.** Their hub session no longer counts, and the hub's sign-in refuses them. A user banned or deleted between the code and its redemption is refused at redemption.
- **Signing out on the hub ends only the hub's session.** Apps keep their own users and sessions; nothing tells an app, and an app's session of a banned or deleted hub user stays until it ends there.
- **Refusals are limited per client address, and at the token route per app as well.** Each refused request counts toward the `authorize` or `token` bucket, 20 in 600 seconds by default, and a success never counts. `authorize` is kept per address: someone behind one address can delay sign-ins through the hub for the other people on that address, but cannot use up a code, a session or a limit of anyone on another address. `token` is kept per app (the checked `client_id`) and address. The token route's address is the app server's, and on shared hosting a stranger's code may send from the same outgoing address as your app's server: by naming your app in 20 refused requests they can still lock your app's code exchanges out from that address for up to 600 seconds, but they cannot lock out any other app on that address, cannot redeem your app's code without its PKCE verifier, and requests whose `client_id` is not on the list count only toward that address's own bucket, which no listed app's exchange uses. The `code_verifier` must be 43 to 128 unreserved characters, as RFC 7636 writes it; any other is refused before the code is looked at, so it does not use the code up.
- **A wildcard is for a domain you own.** `https://*.<parent>` covers every site one label under the hub's parent domain. On a shared hosting name (`my-hub.vercel.app` with `https://*.vercel.app`) that is every app anyone hosts there; `evo-auth check` warns for each wildcard.

## The standalone server

`@evo-auth/server` runs core's handler on Node over one SQLite file, so every property above holds as it does on Convex. What it adds is the address rules, signed webhooks and a file on disk. The guide is [The standalone server](server.md).

- **It listens on loopback unless told otherwise, and has no TLS.** The port must be given. A host that is not loopback is refused unless `listen.public` is `true`. A proxy in front (Caddy, nginx) ends TLS.
- **The client address is the connection's, or the rightmost `X-Forwarded-For` entry from a listed proxy.** `trustedProxies` is empty unless set and holds exact IP addresses. The entries and the peer are compared as normalised IP literals, so `::ffff:127.0.0.1` and `127.0.0.1` are one address. An entry further left in the header was written by whoever sent the request to the proxy, so it is never read, and a listed proxy that sent no header leaves the request without an address, which core refuses. With `EVO_AUTH_PROXY_SECRET` set the address comes only from `createAuthProxy`'s headers and the connection is not read. Outside `cookies.devMode` the server refuses to start unless one of the two is set.
- **Each request's URL is built from `publicUrl`'s origin.** A `Host` header or an absolute request target a client sends does not move a request to another origin: a target that is not a path gets a 400 before core sees it.
- **A webhook is signed, so a receiver can tell it is yours.** The signature is HMAC-SHA256 over `{id}.{timestamp}.{body}` under a secret of 32 random bytes that belongs to one endpoint. During a rotation a delivery carries a signature for each of the two secrets. The URL must be `https`, or `http` on loopback, and no redirect is followed.
- **What a receiver must check.** Run `verifyWebhook` on the raw body bytes, before anything parses them: it checks the signature before it reads the body, refuses a timestamp more than 5 minutes from now, compares in constant time and returns the event only after all of that passes. It cannot tell a replay inside the 5 minutes, or a repeated delivery, from the first one, so drop repeats by `webhook-id`. It does not order events: keep the row with the highest `user.updatedAt`.
- **A webhook body carries the user's `privateMetadata` and email.** It is the user as the server API returns them. Deliver only to a receiver you trust with that, over `https`.
- **The file is private to its user.** On a service, the directory is mode `0700`, the file `0600` and both are owned by the user `evo-auth`. The server creates the file, and every copy of it (a backup, the copy before a migration), with mode `0600` on POSIX. The write-ahead log beside the file is protected by the directory. On Windows the mode restricts nothing and the folder's permissions decide.
- **The file holds the same data as the Convex tables, and a backup is a copy of all of it.** That includes the stored webhook bodies. Keep backups as private as the file.
- **Every commit is on disk before it counts** (`synchronous=FULL`, fixed), so a revoked session, a ban or a revoke-all cannot be lost with the last commit.
- **Nothing sensitive is logged.** A log line holds an event name and a reason code only: never an address, a user, an endpoint, a URL, a delivery or a body. A database failure is reported by its SQLite error code alone. A command prints variable names and file names and never a value.
- **The secrets are environment variables.** The options file holds none. On a service, keep them in a file only root can read, not in the unit file, which any local user can read with `systemctl cat`.

## Two known limits of the cookie design

- **A second `uat`.** When a non-conforming browser lets a sibling host plant a second `uat` beside the real one, the product counts `uat` as absent and denies the session. It fails closed. This needs both a hostile sibling host and a browser that does not follow the cookie rules.
- **No real `uat` at all.** In a non-conforming browser that lets a sibling host forge host-only cookies, a browser with no real `uat` can be signed in to the planter's session. No cookie-only design prevents this, because the attacker can copy every value from their own session. A planted lone session cookie is the attacker's own and grants nothing beyond that.

The cookie rules were tested on Chromium and Firefox, where no planted value is read as a real cookie. For Safari the evidence is a published measurement (Squarcina et al., "Cookie Crumbles", USENIX Security 2023, section 4.2.1), not a run of this product. On Playwright's Windows WebKit build, which is not a shipping browser, signed out, a planted session token is read as the session cookie and its signature check rejects it.

## Where secrets live

- `.env.local` holds the master secret, the signing key and the staged key together. Keeping those roles apart therefore depends on the deployment's own environment, not on this file.
- A key write goes through a temporary file in the same folder, then a rename. An interrupted write (Ctrl+C, or a failed delete on Windows) can leave that temporary file holding a key. If your ignore rules do not cover it, it is unignored. Delete it.
- If a file named by Node's own `--env-file` exists, Node loads it before `evo-auth` refuses that option. Use `--file` for the key file.
- No command prints a secret or key value, and no log or error message carries one.
- A Convex admin key or deploy key must never reach a browser or a client bundle: [Convex guide](convex.md#never-let-a-convex-admin-or-deploy-key-reach-the-browser).

## See also

- [Rotating secrets](rotating-secrets.md)
- [Configuration](configuration.md)
- [Troubleshooting](troubleshooting.md)
