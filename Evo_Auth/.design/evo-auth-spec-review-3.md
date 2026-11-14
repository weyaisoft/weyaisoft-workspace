<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 3

The spec author's rulings of 2026-11-11 on seven points raised by an independent security review and a coverage review of the requirements and architecture. This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md`, `evo-auth-spec-review-1.md` or `evo-auth-spec-review-2.md`, this file wins.

The security review found nothing that forges a token. Three of its findings (A, B, C) change earlier rulings.

## A. Cookie tossing on the refresh cookie

**Question.** `__Secure-evo_refresh` allows a `Domain` attribute, so a page on a sibling subdomain can set its own valid refresh token for the parent domain at `Path=/auth/handshake`. The handshake is a GET with no Origin check and uses whatever refresh cookie arrives, so sending the victim there signs them in to the attacker's session. A tossed junk value at `Path=/auth/token` makes the name appear twice, which reads as absent and clears the victim's real cookies after every sign-in. Proposed: `__Host-evo_uat` holds `{signedInSeconds}.{sessionId}` (0 when signed out; a sibling cannot set a `__Host-` cookie). The handshake, `POST /token`, sign-out and reverify use a refresh cookie only when its session equals the session named in uat. With duplicate names, each value is looked up and only the matching one is used. An unmatched refresh cookie is ignored and never clears cookies.

**Ruling.** Agree, with one change. Put the session id inside the refresh token as `{sessionId}.{secret}`, and store only a hash of the secret. Among duplicate cookie names the matching value can then be picked out by prefix, with no lookup per value. An attacker who tosses many junk values costs no reads and cannot bury the real cookie. Keep the rest:
- uat carries the session id.
- An unmatched refresh cookie is ignored and never clears anything.
- When uat is 0, the handshake ignores every refresh cookie. That closes the login-CSRF route.

The docs state the threat model: a hostile or compromised sibling subdomain.

## B. Per-address limits behind a load balancer

**Question.** The app proxy's default client address is the socket address, which behind a platform load balancer is the same for every user. With 20 starts per 600 s per address, 20 clicks by anyone block sign-in for everyone, and token refresh fails at roughly 135 active users. In direct mode Convex takes the leftmost `X-Forwarded-For` unchecked, so an attacker picks their address. Proposed: `createAuthProxy` requires an explicit `clientAddress(request)` with no default, with one documented recipe per host; the proxy deletes `Forwarded`, `X-Forwarded-*` and `X-Real-IP` before forwarding; on Convex, `registerRoutes` refuses to start without the proxy secret unless the development cookie mode is on (replacing direct mode on Convex, where the proxy is mandatory anyway); per-address token and handshake buckets count only refused exchanges, and successful ones are limited per session.

**Ruling.** Agree. Ship a recipe for each common host, plus an explicit `socket` recipe for a server facing the internet directly, so having no default never leaves an integrator without an answer. Once C lands, start stores nothing and needs at most a loose per-address bucket. The callback and token buckets count only refused exchanges, as proposed.

## C. The pending OAuth state cap

**Question.** One global cap of 1,000 pending state rows that live 600 s, and start never contacts GitHub, so about 1.7 requests a second from spoofed or IPv6 /64 addresses keep the cap full and every sign-in refused. Proposed: start stores nothing. `__Host-evo_oauth` holds an AES-GCM sealed `{state, codeVerifier, provider, redirect, intent, sessionId, exp}`, keyed by HKDF from the master secret; the callback opens it, compares the state in constant time and clears it. The `oauthStates` table, its cap and its cleanup go. AES-GCM in a Convex HTTP action was not in the spike and is checked first. Fallback if rows stay: a counter document, a cap of at least 100,000, applied after the per-address bucket.

**Ruling.** Agree: start stores nothing. Specifics:
- AES-256-GCM, with a random 96-bit IV for each seal and the cookie name as additional authenticated data.
- Check `exp` before anything else.
- `HttpOnly`, `SameSite=Lax`. The callback is a top-level GET from github.com, so `Strict` would drop the cookie.
- Two sign-in tabs overwrite each other's cookie. The losing tab gets the generic refusal and a fresh sign-in link, which is enough.

Check AES-GCM in an HTTP action first. If it fails, the fallback with rows is fine.

## D. Handshake on a transient failure

**Question.** Review 2 ruled that a handshake always ends in new tokens or cleared cookies. The architecture departs for transient failures only: a rate limit, storage error or failed sign sets no cookie and returns once under the loop guard, because clearing a good session over a 429 is worse. The page then renders signed out, and the provider tries `POST /token` once when uat says signed in. A refused refresh token still clears.

**Ruling.** Confirmed. Return `Retry-After` on a 429 and keep `no-store`. If the provider's single `POST /token` retry also fails transiently, it leaves uat alone so the next navigation can try again.

## E. Reverification start

**Question.** Reverification start finds the session from the refresh cookie without rotating, which looks like the read review 1 rejected, though it issues nothing. Proposed: it accepts only an unused, current-generation row whose session matches uat; any other known row counts as reuse and revokes the session. It also passes GitHub's `prompt=select_account` so the round trip is not silent. With GitHub this proves control of the GitHub session, not a fresh password entry.

**Ruling.** Agree, with two changes:
- Accept the previous-generation token inside the grace window, as `POST /token` does, and count it as reuse only outside the window. Otherwise a refresh in another tab revokes the session the user is reverifying.
- The callback checks that the GitHub account id matches the session's user. `prompt=select_account` lets the user pick a different account; refuse a mismatch and leave the session untouched. A successful reverify sets `reverifiedAt` on the existing session and neither replaces nor revokes it.

The limit noted is real. The docs say reverification is only as strong as the user's GitHub session.

## F. GitHub redirect matching

**Question.** GitHub's docs say wildcard redirect matching accepts a subdomain host and a subdirectory path, and is on by default for single-callback apps. If GitHub does not refuse a token exchange whose `redirect_uri` differs from the authorize request (not verified), a sibling subdomain could capture a code. Proposed: `exchangeCode` always sends `redirect_uri`, the fake GitHub refuses a mismatch, and the docs and `evo-auth check` tell integrators to turn wildcard matching off.

**Ruling.** Agree, and turning wildcard matching off is the real fix:
- GitHub's docs say only that it "can use" `redirect_uri` to match at the exchange, and they do not document what happens on a PKCE mismatch.
- PKCE does not close this gap. An attacker can build the authorize request without a `code_challenge`.
- GitHub also states that apps with a single callback URL enabled before 3 August 2026 have wildcard matching on.
- `check` cannot read GitHub's settings, so it gives this warning prominently. Keep always sending `redirect_uri`, and keep the fake GitHub refusing a mismatch.

Source the author cited: GitHub, "Authorizing OAuth apps", https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps

## G. Banning from the command line

**Question.** Spec section 8 asks for "a small CLI for key rotation and banning". Review 1's CLI list has `init`, `keys` and `check`. The architecture dropped a ban command because the CLI holds no deployment credentials. Proposed: banning stays a server function, run through the host's own tooling (for Convex, `npx convex run`), with no `evo-auth ban`.

**Ruling.** Agree. Make ban an internal function, so only someone with deployment access can run it. This ruling supersedes the "banning" wording in spec section 8.

## Changes applied without a question

The message listed these as applied and asked the author to say if any was wrong:
- `getAuth` treats a non-GET request as signed in only with an allowed Origin or a same-origin `Sec-Fetch-Site`.
- The proxy pins the upstream path inside `basePath` and forwards an allowlist of headers.
- `fromEnv` is split by role (render, proxy, auth) so the signing key never has to sit on the app server.
- Storage operations are specified as serializable.
- Limiter rows expire, and sign-out, `/me` and `/sessions` get buckets.
- The signing preflight checks that the key's thumbprint is in the public set, and key rotation gains an activate step.
- Tabs adopt a broadcast token only for their own user and session.
- The callback revokes the session it replaces.
- The keys file must be git-ignored.
- Claims get a size limit (the spec's 1.2 KB), with length limits on name and picture.
- The example app pins exact framework versions.
- The docs cover upgrades, supported versions and rotating the master secret.

**Ruling.** All correct, with one exception. "The callback revokes the session it replaces" must not apply to a reverify callback, which keeps its session (E). Also, the docs on rotating the master secret say that in-flight sign-ins fail and limiter rows reset, because the sealing and client-address keys derive from that secret.

## The author's assessment

Complexity: High · Confidence: 80%. The open risks are AES-GCM inside a Convex HTTP action (C) and GitHub's undocumented checks at the exchange (F). Only turning wildcard matching off fully covers F.

Order advised: check AES-GCM in a Convex HTTP action first, then apply A and C together. C removes the `oauthStates` table and A changes the refresh token format, so both reshape the schema before any code depends on it.
