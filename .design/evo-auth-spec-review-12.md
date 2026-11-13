<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 12

The spec author's rulings of 2026-11-12 on a shared sign-in server (the "hub"), which is not in `evo-auth-spec.md`. The owner asked for it after phase 1 and the provider work: "wait why havnt we got a shared server?" and, asked whether to build it after the admin page, "so server plus fallback." This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from earlier reviews, this file wins for the hub. Nothing here is built yet, and the planning records do not carry it until the records pass that follows.

The lead's reading, read back to the owner: one sign-in server all his apps share, Google and GitHub registered against it once, an app points at it with no provider setup; fallback is an app still running on its own with its own provider credentials; built after the admin page.

## 1. Shape: the hub is an OpenID provider, and apps keep their own sessions

- Reason: the app side already exists (`oidc()` with every id_token check). Apps that delegated their sessions as well would rely on cross-site cookies and lose the fallback.
- Minimum endpoints:
  - `GET {basePath}/oidc/authorize`: `response_type=code` only. Requires `client_id`, `redirect_uri`, `state`, `nonce`, and PKCE with `code_challenge_method=S256`. Honours `prompt=login` and `max_age=0` by rerunning the upstream sign-in, so the app's reverification still works.
  - `POST {basePath}/oidc/token`.
  - `GET {basePath}/.well-known/openid-configuration`.
  - The existing JWKS. No user-info endpoint; the claims travel in the id_token.
- id_token claims: `iss`, `sub`, `aud` (the client id), `exp` (at most 300 s), `iat`, `nonce`, `auth_time`, `name`, `preferred_username`, `picture`, `email`, `email_verified`.
- Reused from core: the hub's own sign-in with GitHub and Google, its sessions and cookies, the key module and JWKS, sealing, buckets, sweeps and both adapters.
- New: the three routes; an `authCodes` table (hashed, single use, cleaned by the existing sweep pattern); the client rule in 3; id_token minting; a plain sign-in chooser page, shown only when the hub has more than one provider. That page needs an approved mockup first.
- id_tokens and the hub's own Convex access tokens share the signing key and are kept apart by `aud`. The access-token verifier also requires `sid`, which id_tokens do not carry.
- Author's confidence: 85%.

## 2. Where it runs: the existing app shape, a Start app plus Convex

- The hub is another Evo Auth deployment with hub mode switched on. It sits behind the proxy (review 3 refuses Convex without the proxy secret outside development mode).
- The spec's phase 2 Node and SQLite server is not needed for the hub and stays after it.
- Where it is hosted is the owner's call.
- Author's confidence: 88%.

## 3. No per-app setup

- Client id: the app's origin (scheme, host and port). Apps are public clients with no client secret; PKCE is required. `oidc()` gains `tokenAuth: "none"`, allowed only for the hub preset.
- Redirects: `redirect_uri` must be on the same origin as `client_id`; the token endpoint requires an exact match with the authorize request. Errors found before the redirect is validated are shown on the hub, never redirected.
- Relay control: the hub config has `hub.allowedClients`: exact origins, single-label wildcards such as `https://*.example.com`, and `http://localhost` or `127.0.0.1` on any port. Default empty, which refuses everything. Reason: without the list any site could use the owner's GitHub and Google apps to sign people in and receive their identity.
- App config, simplest case: `providers: [evoHub({ url: "https://auth.example.com" })]`, a preset over `oidc()` that fills in the fixed endpoint paths and sets the client id from `publicUrl`. No discovery at run time, no provider variables in the app.
- `evo-auth init --hub <url>` writes that line. `evo-auth check` compares the hub's discovery document, as for any `oidc()` provider, and prints the origin the hub must allow.
- Author's confidence: 85%.

## 4. Identity

- One subject across all apps: the hub's user id. Per-app pairwise subjects are logged as a later option for other people's hubs.
- Apps receive the name, login, picture, and email with its verified flag, under IMP-0060's display-only rules.
- An existing app's users are keyed by their old provider, so a hub sign-in creates a new user. Migration goes through explicit linking (IMP-0063): sign in the old way, connect the hub account, then the old provider can be removed. Never automatic linking by email.
- Author's confidence: 87%.

## 5. Fallback is configuration only

- An app runs on its own as today, or lists `evoHub()` beside its own `github()` as two buttons.
- When the hub is down its button fails with the generic `oauth_failed`; the other button still works.
- Not built: automatic failover, health checks, switching providers at run time, caching hub users, syncing users between the hub and an app.
- Author's confidence: 92%.

## 6. Sign-out, bans and deletion

- A banned hub user is refused at `authorize`, which stops new sign-ins to every app.
- Hub sign-out ends only the hub's own session.
- Existing app sessions are untouched. Back-channel logout and propagating deletion are logged as later work.
- Author's confidence: 88%.

## 7. Security properties, written down before building

- Codes are single use, live at most 60 s, are stored hashed, and are bound to the client id, the exact redirect, the PKCE challenge and the nonce. A reused code is refused.
- Only `response_type=code` with query response mode. No implicit flow; plain PKCE is refused.
- `client_id` must be a bare origin, https except on loopback, and must match `allowedClients`.
- `nonce` is required and copied into the id_token. `auth_time` is always present.
- The hub's pages send `frame-ancestors 'none'`. The chooser page names the requesting origin.
- Buckets: `authorize` per address; `token` per client and address.
- Test setup: no new fake. The three-browser suite runs a real hub (the example in hub mode, with the fake GitHub behind it) on `127.0.0.1:3001`, so its cookies are separate, and an app on `localhost:3000` that lists only `evoHub()`. Cases for a non-allowed origin, a mismatched redirect, a reused code, a wrong PKCE verifier and a missing nonce.
- Author's confidence: 85%.

## 8. The task

- Acceptance check the owner can follow: start the hub. Start a new copy of the example whose config lists only `evoHub({ url })`, with no GitHub variables. Click Sign in, pick GitHub on the hub, and land back signed in. Start a second app the same way and sign in without being asked for GitHub again. Stop the hub, then sign in to an app that also lists its own `github()`; that button still works.
- Order: IMP-0065 (admin search), IMP-0062 (AdminPanel), IMP-0063 (explicit linking), then the hub, then phase 2's server. Linking comes before the hub because it is the migration path for existing users.
- Author's rating: Complexity High, Confidence 82%. Main risk: the hub's authorize and token endpoints are new security surface and need the stricter review.

## The owner's, with the author's suggested defaults

- Where the hub lives: a subdomain of a domain he owns, hosted like his other apps. Not needed until the hub is built and tested locally; raised then.
- Providers at first: GitHub only, Google added when a Google sign-in app exists on his account.
- Which sites may use it: every subdomain of his domain plus localhost.
- Button label: "Sign in with Evo".

Lead's defaults taken (lead's choices, not the owner's): the three with workable defaults stand as suggested until he says otherwise; the hosting question is asked when the hub is ready to deploy.


## 9. The drafting's choices, ruled (13 November 2026)

Review 12 was drafted into requirements, architecture, tasks and tests (records pass 14, all `draft`). Where it left room the drafting chose, and found one possible hole. The lead put the hole and thirteen choices to the author, who ruled as follows (author thread, run 74). Where this section differs from sections 1 to 8, this section wins.

**The hub's own origin as a client (the author's confidence 88%).** If the allowed-sites list included the hub's own origin, an id_token minted for that client would have `aud` equal to the hub's own app id, and Convex's token check on the hub's deployment might accept it as the hub's access token for up to 300 s; core's verifier refuses it for lacking `sid`, but whether Convex's check reads `sid` or a `typ` header is unverified, so neither may be what protects the hub. Ruling: the client rule always refuses the hub's own origin, whatever the list says; and hub mode refuses, at config validation, an `appId` that parses as an origin, so access tokens (`aud = appId`) and id_tokens (`aud = <client origin>`) can never share an audience. A test on the local backend mints an id_token on the hub, sends it to the hub's own Convex deployment as a Bearer token and expects it refused; it is written in the first hub task, not the last, because it is the one property that depends on how Convex behaves. Reason: refusing the hub's origin covers the one route known, and disjoint audiences cover any route not thought of.

**The choices.**
1. Stands: `hub.enabled`, default off; hub mode with more than one provider is refused at config validation until the chooser page exists (95%).
2. Stands: errors found before the redirect is validated show the hub's own page with `error=invalid_request`; errors after it go back to the app in the standard OpenID error form. The hub's error page never echoes any input (93%).
3. Stands, with the characters pinned: `state` and `nonce` are 1 to 255 printable ASCII characters; the code challenge is exactly 43 base64url characters (95%).
4. Stands: for `prompt=login` and `max_age=0` the hub runs its own reverification once, then returns to authorize without those two parameters; `auth_time` is the time of that fresh upstream sign-in, and the app's own check decides freshness (88%).
5. Stands, with one addition: the token route skips the Origin check for a request with no `Origin` header, as from the app's server, refuses one that carries an `Origin` other than the client's own origin, and sends no CORS headers (90%).
6. Stands: the token response carries an `access_token` of random bytes the hub never stores or accepts, not a JWT, with `token_type` `Bearer`; a token response must carry one (92%).
7. Stands: a code is used up by its first redemption attempt, even a refused one (95%).
8. Stands: a user banned or deleted between authorize and redemption is refused at redemption (95%).
9. Changed: the buckets count refusals only, in the `callback_refusal` pattern: `authorize` and `token`, each per address, 20 per 600 s. Successful sign-ins are already limited per account, and a bucket counting successes per address would block an office behind one address (82%).
10. Stands: `evoHub({ url })` takes the hub's full public address with its base path; the provider id defaults to `evo`; the client id is the app's own origin from `publicUrl`; `evo-auth check` says no client secret is needed (92%).
11. Stands: the chooser is a plain HTML page served by core, with a strict CSP and `frame-ancestors 'none'`, and shows no name or logo supplied by the app, only the origin it validated (90%).
12. Stands: a new `docs/hub.md` (95%).
13. Stands: the build order is (a) hub mode, the allowed-sites rule and the code store, beside (b) the app side; then (c) the authorize, token and discovery routes with id_token minting; then (d) the hub in the three-browser suite and the docs; then (e) the chooser page once its mockup is approved (90%).

**What the chooser page shows.** The requesting origin and the provider buttons; a Cancel link that returns to the app with `error=access_denied` and its `state`; and the refused-site state of choice 2, in the same approved look. There is no consent screen in this version, because only the owner's own sites are allowed. A user already signed in to the hub skips the chooser.

The author's rating: Complexity Medium, Confidence 87%.

## 10. Rulings from building the first two hub tasks (13 November 2026)

The owner approved the hub and its sign-in page on 13 November 2026 and the drafts were accepted. IMP-0066 (hub mode, the client rule, the code store) and IMP-0068 (the app side) were built first. The local-backend test of section 9 passed: a token shaped as the hub's id_token (`aud` a client origin, no `sid`), signed with the deployment's own key, is refused by that deployment. Its control is worth recording: the same token with `aud` set to the hub's `appId` was accepted by Convex itself, which does not read `sid`; only `getEvoIdentity` refused it. So the audience alone keeps id_tokens out at the Convex layer, which is what section 9's two rules (the hub's own origin is never a client; `appId` is never an origin) protect. The lead put three questions to the author; the rulings follow.

**1. A wildcard is allowed only as `https://*.<the hub's own parent domain>` (the author's confidence 90%).** For a hub at `auth.example.com`, `https://*.example.com` is accepted, and every other site is listed as an exact origin. As first built, `hub.allowedClients` accepted `https://*.com`. A rule requiring two labels after the star is not enough: it still accepts `https://*.co.uk` and `https://*.convex.site`, both public suffixes, and the second would let anyone's Convex deployment use the hub. Tying the wildcard to the hub's own domain needs no suffix list and still gives the owner the default he was offered (his domain's subdomains plus localhost). The config tests refuse `https://*.com`, `https://*.co.uk` and `https://*.convex.site`.

**2. A code may outlive the hub session that issued it, by at most 60 s (88%).** `redeemAuthCode` refuses a missing, expired, deleted-user or banned-user code and does not check that the issuing session is still live; the row stores no session id. Left as is, and ARC-0052 says so: a code is single use, lives at most 60 s and is bound to PKCE, a banned user is still refused when the code is redeemed, and section 6 already says hub sign-out ends only the hub's own session.

**3. `evo-auth check` when the hub does not answer (94%).** ARC-0054 did not say; the lead's ruling is confirmed. `check` treats an `evoHub` provider whose discovery document cannot be fetched or does not validate as it treats an `oidc()` provider in that state: the same severity and exit code 1, whether or not another provider is listed beside it, and it prints both extra lines (the origin the hub must allow; no client secret is needed) either way.

**For information, accepted by the author.** `createAuth` required both credential variables for every provider, so IMP-0068's paths were widened to `packages/core/src/create-auth.ts`; the exemption is decided by the same unforgeable test that lets only the preset use `tokenAuth: "none"`, never by the provider id `evo`. The code store's `redirect_uri` must be visible ASCII only; and at the token route the stored string is compared with the presented string byte for byte, before any URL parsing.

**4. The wildcard rule's remaining case, said plainly (the same day, from the security review of the change that built point 1; the author's confidence 88%).** The parent-domain rule stays, with no public-suffix list. Its remaining case is wider than first logged: a hub whose `publicUrl` is on a shared hosting name, such as `https://my-hub.vercel.app` or `https://my-hub.pages.dev`, has the parent `vercel.app` or `pages.dev`, so its operator can validly list `https://*.vercel.app`, which lets anyone's app on that host sign in through the hub; `myhub.co.uk` with `https://*.co.uk` is the same case. The author's words: "My section 10 ruling said the rule needed no suffix list, and I missed shared hosting names, so the reviewer is right that it doesn't fully cover them." The case needs the operator both to host the hub on a shared name and to write the wildcard deliberately. So: the hub docs and the generated reference state the case plainly, and `evo-auth check` prints a warning for every wildcard, naming the domain it covers and saying to use it only for a domain you own. No structural rule separates `auth.example.com` from `my-hub.vercel.app`, and dropping wildcards altogether would remove the default the owner was offered.

**5. One spelling per origin: a trailing dot is refused in three places (94%).** A `publicUrl` whose host ends in a dot (`https://auth.example.com./auth`) passed validation, and the own-origin comparison then compared against the dotted origin, so under `https://*.example.com` the undotted `https://auth.example.com` was accepted as a client (the `appId` rule still kept audiences apart). A trailing dot is refused in `publicUrl`'s host, in every `hub.allowedClients` entry, and in an incoming `client_id`, so the own-origin check and the allowed-sites check stay exact. Built with the routes (IMP-0067). The refused-case tests gain the dotted forms of all three, beside `*.com`, `*.co.uk` and `*.convex.site`.

The author's rating: Complexity Trivial, Confidence 90%.

**6. A refused rerun yields no code (the same day, from the security review of the routes, IMP-0067; the author's confidence 90%).** As first built, with `prompt=login` or `max_age=0` the hub reruns the upstream sign-in; when the person signs in upstream as an account that is not linked to the hub session's user the rerun is refused, but the way back to authorize leaves out `prompt` and `max_age` so it cannot loop, and a code was then issued for the existing hub session with its old `auth_time`. The author's words: "Seal the rerun request and its start time in the sign-in cookie. Issue a code only if `auth_time` has moved past that start. Otherwise send `error=login_required` with `state` to the validated redirect. Apps still check `auth_time` as well. Reason: a silent success with a stale `auth_time` is exactly what an app author won't think to check." The rerun and its start travel only in the hub's sealed cookie, never in the way-back URL.

**7. `prompt=none` (90%).** The author's words: "Answer `error=login_required` with `state` instead of starting an interactive sign-in. OpenID Connect forbids showing sign-in pages for `prompt=none`." With a live hub session a code is issued as for no prompt.

**8. The token bucket counts refusals per client and address (85%).** Section 9 choice 9 wrote both buckets as per address. The author's words: "My review 12 item 9 ruling wrote the token bucket as 'per address' and dropped the client… That was my slip." And: "Key token refusals by client and address, as the original design had it. It's one change to the key, and it confines a stranger's lockout on a shared host to the one app they name." The limit and window stay 20 per 600 s, and the `authorize` bucket stays per address.

**9. The `code_verifier` has RFC 7636's form (92%).** The author's words: "Check it as 43 to 128 unreserved characters, which is RFC 7636's form. Malformed input is refused, not left for the comparison to catch."

**For information, agreed by the author (95%).** ARC-0050's sentence stays, and ARC-0051 is reworded to the order as built: the client rule first, then the bucket.

Points 6 to 9 go to one developer as one change on top of the merged routes, with a test for each: a refused rerun yields `login_required`, two apps behind one address do not share a lockout, a malformed verifier is refused, and `prompt=none` returns `login_required`.

**10. A hub that is down (the same day, from building the three-browser hub tests, IMP-0069; the author's confidence 95%).** Section 5 says a hub that is down fails its button with `oauth_failed`. As built, the app's start route does not contact the hub: it seals the attempt and redirects the browser to the hub's authorize address, as it does for every provider. With the hub's server stopped the browser cannot open that address (Chromium and Firefox show their own page, WebKit stays on the app's sign-in card) and no session is made; `oauth_failed` appears only when the hub fails after it has sent the code back. The author's words: "My section 5 sentence described a failure the design can't produce. Correct it everywhere to your wording: an unreachable hub means the browser can't open its sign-in address and no session is made; a failure during the exchange ends with `oauth_failed`; and either way the other provider still works. Probing the hub first would be the health check section 5 ruled out." The code stays; REQ-0110, ARC-0054, TST-0104 and `docs/providers.md` take the wording.

**11. The owner's check waits for a real provider (90%).** TST-0106 told the owner to start the hub with the fake GitHub, which is test support and cannot be started outside the suite. The author's words: "The three-browser suite is the proof. TST-0106 is reworded so the owner's by-hand check waits for a real GitHub OAuth app for the hub. Clicking through a fake would show him nothing the suite doesn't already prove." No demo stack is added.

**12. "Not asked again" is proven across two apps (88%).** As first built, the suite signed in twice to the same app. The author's words: "Signing in twice to the same app doesn't prove what the hub exists for, which is reuse across different apps. Run the second app in the same hub worker on another loopback port, say `localhost:3002`. The loopback rule already allows it, and there's no clash on port 3000. Assert that its sign-in doesn't reach the fake GitHub again." Sent to IMP-0069's developer as a change before its merge.

**13. A rerun and the user's other linked providers (the same day, from the security review of the sign-in page, IMP-0070; the author's confidence 92%).** With more than one provider on the hub, a rerun (`prompt=login`, `max_age=0`) is sent to the provider of the user's primary account and the page never offers another. The sealed rerun is not bound to that provider: a person who opens another linked provider's reverify start by hand, with the same way back, completes the rerun there, since `storage.reverify` accepts any account at that provider linked to the session's user. The code stays. The author's words: "Leave the code, and correct the comment and ARC-0051 to say what is true. Add one clause to that wording: a rerun completed through another linked provider is only as fresh as that provider can make it. An `oauth2()` provider can't force a new login, which docs/security-model.md already says for linking. Nothing becomes weaker: the person still needs that user's hub session in that browser, and they could reach the same provider on a first sign-in anyway." And: "No planned feature depends on 'primary provider only'. If an app is ever allowed to ask for a particular strength of sign-in, that change binds the provider into the sealed rerun at the same time."
