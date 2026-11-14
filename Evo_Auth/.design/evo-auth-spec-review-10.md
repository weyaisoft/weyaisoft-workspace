<!-- trace: BRN-0002 BRN-0003 BRN-0034 REQ-0002 -->
# EVO_AUTH spec: answers to review 10

The spec author's rulings of 2026-11-11 on two points that came out of applying review 9 to the planning records. This file records the author's reply as given; the questions are summarised from the message that asked them. Where this file differs from `evo-auth-spec.md` or from reviews 1 to 9, this file wins.

## 1. Where Convex gets the public keys (review 9, ruling 7)

**Question.** Review 9's ruling 7 says "Convex's auth config points at the JWKS route under publicUrl; a data-URI JWKS, if ever needed, is derived from EVO_AUTH_PUBLIC_KEYS, never from a second copy." The accepted records (ARC-0007, ARC-0015, REQ-0026, IMP-0040, IMP-0025) already give Convex's auth config a data-URI JWKS derived from `EVO_AUTH_PUBLIC_KEYS`. The agent applying review 9 kept the data URI, for two reasons: a Convex cloud deployment cannot fetch a localhost `publicUrl`, which is the usual development setup; and how Convex caches a URL JWKS was not verified by the Convex spike, so a key added before it signs could be refused for an unknown time. Is the data URI the one design, or the URL?

**Ruling.** Data URI only, with no setting. The author withdraws the first sentence of review 9's ruling 7: it was written without checking ARC-0007, and the records were already correct. Both reasons hold. The JWKS route under `publicUrl` stays for other verifiers.

**Addition.** One thing to verify in the remaining spike work, alongside AES-GCM and the production-cookie probe: whether changing `EVO_AUTH_PUBLIC_KEYS` on the deployment is enough for `auth.config` to pick up the new key, or whether a redeploy is also needed. The documented rotation steps and the `keys` activate step follow whatever that shows. The activate step stays refused until Convex accepts a token signed by the new key.

## 2. What createAuthProxy and getAuth take

**Question.** ARC-0004 says `getAuth` and `createAuthProxy` take the config with the render-role and proxy-role objects. ARC-0016 defines the proxy as `createAuthProxy({target, clientAddress}, secrets, { logger })` with no config, yet the proxy needs `basePath` and the cookie names (`cookies.prefix`, `cookies.devMode`). Proposal: pass the shared config first, with `target` and `clientAddress` both required and no defaults; and say how `getAuth` receives its config.

**Ruling.** The proposal is accepted, with these signatures:

```ts
createAuthProxy(
  config: AuthConfig,
  options: { target: string; clientAddress: (request: Request) => string },
  secrets: ProxySecrets,                 // fromEnv("proxy")
  extras?: { logger?: Logger },
): (request: Request) => Promise<Response>

createGetAuth(
  config: AuthConfig,
  secrets: RenderSecrets,                // fromEnv("render")
  extras?: { logger?: Logger },
): (request: Request) => Promise<AuthState>
```

- `target` and `clientAddress` are both required, with no defaults. `publicUrl` and `target` differ by design, so `target` is never derived from `publicUrl`.
- `basePath`, `cookies.prefix` and `cookies.devMode` come from the shared config, so they cannot drift.
- The `getAuth` factory is named `createGetAuth`, matching `createAuth` and `createAuthProxy`. The app writes `const getAuth = createGetAuth(config, fromEnv("render"))`, so `getAuth(request)` in the React text stays correct as written.

**Records the author names.** ARC-0004 and ARC-0016 for the signatures; the items that carry the React text and the example app; the generated API reference; and, for point 1, the key-rotation docs and the `keys` activate step (the author expects IMP-0040 and IMP-0025 and has not read them).

## 3. Addendum: how keys activate knows Convex has the new key

**Question.** Section 1's addition says the activate step stays refused until Convex accepts a token signed by the new key. The records give `evo-auth keys activate` no way to observe that: before activation nothing signs with the new key, Convex accepts or refuses a token only inside a Convex function, and the command line cannot rely on any function of the user's app. Options put to the author: (a) a probe route registered on Convex that the command line calls with a short-lived probe token signed by the staged key; (b) no new surface, with the rule reworded around `evo-auth check` and the operator.

**Ruling.** (b), with no probe route. The author withdraws the wording "until Convex accepts a token": it asked for an observation the command line cannot make without new attack surface. A probe token signed with the staged key would be a valid Convex identity for its lifetime, so any app function that only checks that `ctx.auth.getUserIdentity()` is not null would treat its holder as signed in, and a probe claim protects only code that knows to look for it. A rollback is cheap, because the previous key stays in the public set throughout, so an operator step is enough.

The rule depends on the result of the key-pickup check in the local-backend suite (TST-0047). The records carry both rules and the command-line task follows whichever result is recorded:

- **If a pushless change reaches `auth.config`:** `evo-auth keys activate` is refused until `evo-auth check` shows the staged key's thumbprint in the Convex environment's `EVO_AUTH_PUBLIC_KEYS`. Setting the variable is then the whole condition, and the command line enforces it with no flag.
- **If a redeploy is needed:** `evo-auth keys activate` is refused until `evo-auth check` shows the staged key's thumbprint in the Convex environment's `EVO_AUTH_PUBLIC_KEYS`, and the operator passes `--confirm-redeployed`. The docs put "set the variable, then deploy" before activation. Without the flag, activate refuses and prints that step. The flag exists only in this case.
- **Either way:** activate prints the rollback command, `evo-auth keys activate <previous kid>`.
- **A deployment without Convex** needs nothing new: `check` compares the public set that deployment reads with the staged key, as it does now.

**Records the author names.** ARC-0007, ARC-0023, IMP-0042 and IMP-0025 for the reworded rule; IMP-0041 and TST-0047, whose recorded result selects the rule; the key-rotation docs; and the command-line reference for `--confirm-redeployed`.

## 4. Addendum: how the Convex data URI gets each key's kid

**Question.** `authConfigProvider(config)` returns the customJwt entry for `convex/auth.config.ts`, with `jwks` as a data URI built from `EVO_AUTH_PUBLIC_KEYS` (section 1). Three accepted rules meet there and the records do not say how. `auth.config.ts` exports a plain object, so the entry has to be built synchronously; the Convex spike built it that way, and top-level await in `auth.config.ts` is unverified. Convex picks the key by the token's `kid` header, so each key in the data URI needs its `kid`. The kid is always the RFC 7638 thumbprint, recomputed wherever a key is read, and a `kid` field in a JWK is never trusted (ARC-0007, TST-0059); core computes the thumbprint with `crypto.subtle.digest`, which is async, and core has no runtime dependency. Options put to the author: (a) core gets a small synchronous SHA-256 used only for the thumbprint of a public key; (b) the `keys` commands store the computed `kid` in each public JWK and the synchronous builder passes it through; (c) `authConfigProvider` is async and users `await` it at the top level of `auth.config.ts`.

**Ruling.** (a), and one synchronous implementation covers every thumbprint. No accepted rule changes. (a) keeps "a kid field is never trusted" without an exception and depends on nothing unverified, and the hash only ever sees public key material. (b) adds an exception to a security rule to save about 50 lines. (c) waits on a Convex check that can only run after the key module exists.

Every thumbprint, sync or async, goes through the same synchronous function: with two implementations the kid could differ between readers, which is the drift TST-0059 guards against. Web Crypto keeps everything that touches secret or token material (HMAC, HKDF, signing, the nonce hash) and is the test oracle for the synchronous hash.

**Wording the author gives for ARC-0007.**

> Core's own synchronous SHA-256 is used only to compute RFC 7638 thumbprints of public keys, and every thumbprint in the product goes through it. Every hash of secret or token material uses Web Crypto. The synchronous SHA-256 is tested against `crypto.subtle.digest` over the FIPS 180-4 example vectors (the empty string, "abc", the 448-bit two-block message and one million "a"), the RFC 7638 section 3.1 example thumbprint, and a generated sweep of inputs of every length from 0 to 1024 bytes, which covers the padding boundaries at 55, 56 and 64 bytes.

Core keeps no runtime dependency. A lint or review rule that bans hand-written crypto names this function as the one allowed exception. The author recommends building the synchronous hash and its oracle tests first, before the data-URI builder, since everything else in the key module takes its kid from it.

**Records the author names.** ARC-0007 for the sentence above; IMP-0030, where the key module builds the synchronous hash and the data-URI builder; TST-0059 for the vectors and the sweep; and whichever item states core's no-runtime-dependency rule, if it says anything about hashing (the author has not checked).

## 5. Addendum: how the proxy gets the client address, and what a recipe is

**Question.** `createAuthProxy(config, { target, clientAddress }, secrets, { logger })` returns a Fetch function, and `clientAddress(request)` is required (section 2). The records also say core exports a client-address recipe for each common host (Node, Bun, Deno, Next, Hono, TanStack Start) and an explicit socket recipe. A Fetch `Request` carries no peer address: Node keeps it on the socket of its own request object, Bun behind `server.requestIP(request)`, Deno in the handler's second argument, Hono behind its connection-info helper, Next exposes only what the platform puts in headers, and TanStack Start has its own server helper. Core has no runtime dependency and may import none of them. So with `clientAddress(request)` alone a socket recipe cannot be exported from core for most hosts, and a Deno, Bun or Hono integrator cannot write one by hand without a side channel. The lead asked the author three things: the signature, what a recipe is as a deliverable, and which API the example app's socket recipe uses on TanStack Start.

**Ruling 1, the signature.** The mounted function takes a second argument and passes it through untouched:

```ts
createAuthProxy<C = unknown>(
  config: AuthConfig,
  options: { target: string; clientAddress: (request: Request, context: C) => string },
  secrets: ProxySecrets,
  extras?: { logger?: Logger },
): (request: Request, context: C) => Promise<Response>
```

Deno, Bun and Hono keep the peer address in the handler's second argument; passing it through costs nothing and needs no side channel.

**Ruling 2, recipes.** Documentation only. Core exports just the `clientAddress` type. In ARC-0016 and IMP-0044, "Core exports a recipe" becomes "the docs give a recipe", matching REQ-0083. The TanStack Start snippet is proven by the example app's tests; every other snippet is marked unverified until someone runs it. A wrong address silently merges users into one bucket or trusts a client header, so a short snippet someone has checked beats a helper nobody has run.

As a guard against a bad snippet, the proxy refuses any `clientAddress` result that is not a single IPv4 or IPv6 literal, using the existing proxy refusal. That catches a recipe that returns an X-Forwarded-For list, an empty string or a hostname.

**Ruling 3, TanStack Start.** The socket recipe is `getRequestIP()` from `@tanstack/react-start/server`, called with no options. It reads the request from Start's request context, so it does not need the handler's `context`. The socket recipe never passes `{ xForwardedFor: true }`, which reads a header the client controls. The author did not run the Start spike and names a check the repository must make first: on the pinned Start version, `getRequestIP()` with no options returns the TCP peer address (`127.0.0.1` locally), and a forged `X-Forwarded-For` header does not change the result. If it returns `undefined` or the header value, the author re-rules.

**Records the author names.** ARC-0016 and IMP-0044 for the signature, the docs-only recipes and the literal check; REQ-0083, which already says the docs give the recipes; the proxy page of the docs (IMP-0025) for the snippets and their verified or unverified marks; and the example app's proxy route (ARC-0024, IMP-0045) for `getRequestIP()` once the check has run.

## 6. Addendum: the cookie probe's result on Playwright's Windows WebKit

**Question.** The three-browser cookie probe (IMP-0050, TST-0072) ran on Playwright 1.65.0 on Windows. In the production run (https, an app host and a sibling host, production cookie names) Chromium 158 and Firefox 159 refused the nameless cookie whose value is `__Host-evo_uat=1.<victim sid>` and the lower-case `__host-evo_uat` with Domain, and the matcher used the real refresh value after one session read. WebKit 27.2 (Playwright's Windows build) stored the nameless cookie with `Domain` from the sibling host and sent it to the app host as `__Host-evo_uat=1.<sid>`, with no leading `=`; it also stored and sent the lower-case name. With a real uat present the header then holds two `__Host-evo_uat` pairs, the reader counts uat as absent, and there are no candidates, no storage read and no session. In the development run WebKit's `document.cookie` stored a cookie named U+2000 + `evo_uat` under the plain name, replacing the real uat; the matcher still used the real refresh value. ARC-0032 says a browser that sends a planted value as the real uat blocks release. The lead found that Playwright's Windows WebKit is the curl port, whose cookie parser (`Source/WebCore/platform/network/curl/CookieUtil.cpp`) accepts an empty name and holds no `__Host-` or `__Secure-` check, and asked the author what closes the case.

**Ruling A, what the rule gates on.** The release-blocking rule applies to shipping browsers: Chrome, Edge, Firefox and Safari. Playwright's Windows WebKit is not one and is not evidence about Safari. The evidence accepted for Safari is the Cookie Crumbles paper (Squarcina et al., USENIX Security 2023, section 4.2.1), which the author read: "Safari is not affected by this vulnerability because it deviates from the standard since it serializes nameless cookies by prefixing the value with =." That was measured on Safari 16.0; the wire form is `=__Host-evo_uat=…`, which the reader drops as an empty name. The probe rule:

> TST-0072 gates release on Chromium and Firefox in the production run: no planted value may be read as the real uat, session or refresh cookie. The Windows WebKit run is recorded, not gated, and labelled `non-conforming-test-build`. Its assertion is only that the product fails closed (uat counted as absent) whenever a real uat is also present. Safari's behaviour is taken from Cookie Crumbles section 4.2.1 until a Safari run or a Safari web-platform-tests result exists. If any shipping browser is shown to send a planted value as a real cookie, release is blocked and the case comes back to the spec author.

**Ruling B, the product.** No change; these are its limits as they stand.

- Two pairs: failing closed is the intended answer. Counting uat as absent denies the session rather than handing it over, and a denial that needs both a hostile sibling host and a non-conforming browser is acceptable.
- No real uat in the browser: a known limit for non-conforming browsers, and the security model says so. A browser that lets a sibling forge host-only cookies can be signed in to the planter's session; no cookie-only design prevents that, because the attacker can copy every value from their own session. Always setting `uat=0` does not close it: the victim's first request arrives carrying only the plant.
- `__Host-evo_session`: the same class and the same treatment. A duplicate session cookie is absent; a planted lone session token is the attacker's own, shows the attacker's identity and grants nothing beyond the case above.

The reader rule:

> For every product cookie name, a pair with an empty name is ignored, names are compared byte for byte, and a name that arrives more than once counts as absent. Refresh duplicates go to the matcher as candidates, and with uat absent there are none.

**Ruling C, development mode.** Recorded only. Development mode drops the prefixes, is locked to http on a loopback host and claims no protection against sibling hosts, so the U+2000 result is a defect of the WebKit curl port, not a product gap.

**Ruling D, the held tasks.** IMP-0010, IMP-0026 and IMP-0035 may start. Nothing in the product changes and the probe needs no re-run for them; TST-0072's expectations change to the rule in A. The author's confidence is 85%: the Safari evidence is a published 2022 measurement that has not been rerun on a current Safari, and a Safari web-platform-tests result would raise it without hardware.

**Records the ruling touches.** ARC-0032, REQ-0042, IMP-0050 and TST-0072 for the gating rule and the `non-conforming-test-build` label; the security model page of the docs for the two limits in ruling B.

## 7. Addendum: the prefetch marker and the proxy's exact request allowlist

**Question.** REQ-0090, ARC-0027 and IMP-0026 say the handshake endpoint refuses, before any cookie is read, a request carrying a `Sec-Purpose` or `Purpose` header whose value contains `prefetch`, so a prefetch never rotates a refresh token. REQ-0083, ARC-0016 and IMP-0044 say the proxy forwards request headers from an allowlist and drops every other header; `Sec-Purpose` and `Purpose` are not on it, and the proxy as built drops them. The handshake lives under `{basePath}`, so in the first-party setup the endpoint never sees the marker and its refusal cannot fire. The lead also reported that when the browser's request carries no Sec-Fetch headers, Node's fetch adds its own `sec-fetch-mode: cors` to the upstream request, and `accept`, `user-agent` and `accept-language` when those are absent.

**Ruling A, prefetch.** The proxy forwards `Sec-Purpose` and `Purpose` exactly as sent, and the endpoint's existing refusal (400, before any cookie is read) fires unchanged. The proxy does not answer the 400 itself. One rule in one place, the proxy stays a relay, and the header can only get the sender's own request refused. The prefix test for `Sec-Fetch-*` is replaced by explicit names, so the list is exactly what the endpoints read and a new browser header does not slip through unreviewed. The test: end to end, a handshake request carrying `Sec-Purpose: prefetch` goes through the proxy, gets 400, and the refresh token is not rotated.

**Ruling B, Node's own headers.** No endpoint rule depends on them and the proxy sends nothing in their place. The records gain a constraint:

> No endpoint decision reads Sec-Fetch-Mode, Accept, Accept-Language or User-Agent. User-Agent, where it is stored for the sessions list, is display text only. Behind the proxy, an absent Sec-Fetch-Dest or Sec-Fetch-Site means the browser sent none.

Behind the proxy those headers are either the browser's own values or Node's defaults, so a rule that trusted them would be wrong exactly when the browser sent nothing. REQ-0075 reads only Sec-Fetch-Dest, which Node does not add, and REQ-0031 runs in getAuth, outside the proxy.

**The exact request allowlist.** Names are compared case-insensitively; everything else, Forwarded, X-Forwarded-* and X-Real-IP included, is dropped:

```
cookie            (cut down to the product's cookie names)
authorization
origin
content-type
accept
user-agent
sec-fetch-dest
sec-fetch-mode
sec-fetch-site
sec-fetch-user
sec-purpose
purpose
```

On top of these the proxy adds only its own two headers: the proxy-secret header and the client-address header.

**Records the ruling touches.** REQ-0083, ARC-0016, IMP-0044 and TST-0066 for the exact list; ARC-0027, IMP-0026 and TST-0031 for the end-to-end prefetch test through the proxy; ARC-0010 or wherever the endpoint rules are gathered for the constraint in ruling B.

**Measured after the ruling (lead note).** Building the exact list showed that Node's fetch does not merely add `Sec-Fetch-Mode` when it is absent: it replaces the header on every request with its own request mode (`cors` by default; `navigate` cannot be set and throws). So behind a proxy running on Node the upstream never sees the browser's `Sec-Fetch-Mode`, even though the proxy hands it to fetch as sent. Ruling B's constraint already covers this (no endpoint decision reads Sec-Fetch-Mode), the header stays on the list for runtimes that pass it through, and the proxy's test expects `cors` for it on Node. Node adds `Accept`, `User-Agent` and `Accept-Language` only when absent.

## 8. Addendum: when session rows are deleted, and the bound on the sessions list

**Question.** The records never say when a session row is deleted, other than when its user is deleted (ARC-0036, IMP-0037). Rate-limit rows and auth-event rows each have an expiry sweep; sessions have a `by_expiresAt` index in the built schema but no sweep, no retention rule and no task that reads the index, so expired and revoked rows stay for the life of the user. As built, `listSessions(sessionId)` reads every session row of the user through `by_userId` with no limit and filters with `sessionIsLive` in memory, so its cost grows with every sign-in the user has ever made, and the table grows without bound. The lead asked whether that is intended, and whether the list should be bounded.

**Ruling A, dead session rows are deleted.** Keeping them for ever was not intended. A row is deleted once it has been dead for `authEvents.retentionSeconds`. An auth event expires that long after it is written and is always written while its session is alive, so deleting the session that long after its death guarantees no event outlives the session it names, with no new setting. Deleting a row leaves no hole in reuse detection: session ids are 128 random bits and never reused (review 7 detail 6), and a valid MAC whose session row is gone matches nothing and revokes nothing. The rule:

> Each session row carries `purgeAt`. At creation it is `expiresAt + authEvents.retentionSeconds`. On revocation it becomes `revokedAt + authEvents.retentionSeconds` when that is earlier. A third guarded sweep on the ARC-0036 pattern (a guard row in cleanupJobs, batches of 1,000, self-rescheduling) deletes rows with `purgeAt <= now`, through a `by_purgeAt` index. Changing the setting doesn't rewrite existing rows. `by_purgeAt` replaces `by_expiresAt` if nothing else reads that index.

Owner: a small new task that depends on IMP-0010 and the ARC-0036 sweep. One field and one index cover both the expired and the revoked case, so the sweep needs a single query.

**Ruling B, the list is bounded.** Reads are capped as well as results, because purging limits dead rows only to the last lifetime-plus-retention window, and a user looping sign-in could still build up enough rows to break an unbounded read. The rule:

> `listSessions` reads the user's rows through `by_userId` in descending creation order, reads at most 1,000 rows, and returns at most the 100 most recently created live sessions. GET /sessions returns `{ sessions, truncated }`, where `truncated` is true when either cap was reached. When it is true, the docs and the example UI say "Showing your 100 most recent sessions" and offer sign-out everywhere.

`revokeAllSessions` must not go through `listSessions`: it revokes every live session through batched work over `by_userId`. If built code relies on the capped list, that is a defect.

**Where it lands.** The bound goes into the session flows (IMP-0010) before their review; the sweep is its own task. The author's confidence is 93%; the open check is that `revokeAllSessions`, when built, batches independently of `listSessions`.

**Records the ruling touches.** REQ-0020 and ARC-0005 for `purgeAt` and `by_purgeAt`; ARC-0036 for the third sweep; a new delivery task and test for it; ARC-0008 and IMP-0010 for `purgeAt` at creation and on revocation and for the bounded list; ARC-0022, IMP-0015 and TST-0027 for `{ sessions, truncated }`; the revocation task (IMP-0037) for the `revokeAllSessions` rule; the docs and the example UI for the truncated notice.

## 9. Addendum: three shapes the signing pipeline left open

**Question.** Building the signing pipeline (IMP-0039) met three shapes the records do not pin. A refused sign-in: `completeSignIn` can answer `user_refused` (a banned or deleted user) or `session_exists`, and ARC-0034's terminal and transient lists both describe refresh failures and name neither. The number in uat: the cookie is `{signedInSeconds}.{sessionId}`, the cookie writer documents the number as when the user signed in, but the storage outcome the pipeline gets does not carry the session's creation time, so on a rotation the pipeline wrote the time of the issue. The unit of `expiresAt` in `{ accessToken, expiresAt }` from POST {basePath}/token and in getAuth's result: nothing pins it; as built it was the token's `exp` in seconds, while every other `expiresAt` in the product is milliseconds.

**Ruling 1, a refused sign-in.** `user_refused` and `session_exists` come back as `refused` with code `oauth_failed`. A refused sign-in must leave whoever is already signed in on that browser untouched, and ARC-0026 already forbids saying whether a user or account exists. The rule:

> A refused sign-in (`user_refused`, `session_exists`) answers `oauth_failed`. It sets no session, refresh or uat cookie, clears none of them, and clears only the oauth cookie. A banned or deleted user sees only the generic `oauth_failed`. An app that wants to explain a ban does so through its own pages, outside EVO_AUTH.

**Ruling 2, the number in uat.** It is the session's sign-in time, fixed for the life of the session, at sign-in and at every rotation alike. `IssuedSession` gains `createdAt`, and the pipeline writes `floor(createdAt / 1000)`. Nothing compares the number: Clerk's updated-at value serves Clerk's own handshake, which compares it with the token's issue time; this product's handshake triggers on "token expired and uat non-zero" and spots a new session by its session id. The rule:

> uat is `{signedInSeconds}.{sessionId}`, where `signedInSeconds` is `floor(session.createdAt / 1000)` and doesn't change for the life of the session, or `0` when signed out. No decision reads the number except to tell zero from non-zero.

**Ruling 3, the unit of `expiresAt`.** Milliseconds since the epoch, like every other `expiresAt` in the product: one name, one unit, and a client compares it with `Date.now()` directly. The rule:

> Every `expiresAt` outside a JWT is an integer count of milliseconds since the epoch, equal to the token's `exp × 1000` where it describes a token. JWT claims (`exp`, `iat`, `nbf`) stay in seconds. The token manager refreshes at `expiresAt − 30,000`.

**Records the rulings touch.** ARC-0034 and IMP-0039 for the `refused` result, `createdAt` and the unit; ARC-0009 and IMP-0035 for the refused sign-in; ARC-0005, ARC-0008 and the storage outcome types for `IssuedSession.createdAt`; ARC-0032, REQ-0042 and REQ-0081 for the meaning of the number in uat; REQ-0015, ARC-0010, ARC-0021, IMP-0021, ARC-0017 and IMP-0018 for the unit.

## 10. Addendum: how the handler is given storage and the connection address

**Question.** The records give `createAuth(config, secrets, { logger })` returning `{ handler, api }` and `auth.handler(request)` as the one entry. Every built route function takes storage inside its context, and on Convex a storage adapter exists only per request, bound to the HTTP action's `ctx`. The connection address that `resolveClientAddress` needs when no proxy secret is set arrives per request too. The server API `createAuthApi(storage)` needs a storage that `createAuth` does not have on Convex. Asked of the spec's author on 12 November 2026, before the fetch handler (IMP-0013) is built.

**Ruling 1, storage arrives only with the request.**

```ts
createAuth(config, secrets, extras?: { logger?: Logger; clock?: () => number }): { handler }

auth.handler(
  request: Request,
  context: { storage: StorageAdapter; connectionAddress?: ConnectionAddress },
): Promise<Response>
```

`createAuth` is called once and does only the setup that needs no storage: it refuses a config `validateConfig` did not return and an enabled provider without credentials, derives the keys, and builds the cookie jar and the token verifier. `context.storage` is required on every call and there is no fallback in `extras`; a host with one long-lived adapter passes it on each call. A caller who omits it gets a thrown `TypeError`. `connectionAddress` is read only when no proxy secret is set and ignored otherwise. On Convex, `registerRoutes` calls `auth.handler(request, { storage: <adapter over ctx and the component>, connectionAddress: convexClientAddress(metadata) })`. The pipeline's clock is `extras.clock`, `Date.now` by default; it must be the clock the storage adapter's transactions read, to within the token clock skew. The author's reason: two sources of storage mean a fallback branch, an overload and a question about which one won; one required argument removes all three, and the type makes a missing storage a compile error.

**Ruling 2, `createAuth` never returns `api`.** The server API is always made explicitly: `createAuthApi(storage)` from core, or `createAuthApi(components.evoauth)` from the Convex package. The author's reason: one way to get the API on every host; a throwing `api` or an absent overload would put a trap in the type that only some hosts fall into.

**Ruling 3, ARC-0010's order is unchanged, with two notes.** The wiring check (`context.storage` present) runs first, before the cache headers, and throws instead of answering, because it is a wiring fault and not a request. The "resolve the client address" step reads `context.connectionAddress` when no proxy secret is set and refuses as `resolveClientAddress` rules when it is missing. Storage is still never touched before the path match, the 404 and 405, and the Origin check.

**Records the rulings touch.** ARC-0010, ARC-0004, ARC-0002 and IMP-0013 for `createAuth` returning `{ handler }`, the handler's second argument and `extras.clock`; ARC-0013 for the server API being made explicitly; ARC-0015 and IMP-0040 for the call `registerRoutes` makes; the tests of IMP-0013 (TST-0010, TST-0011, TST-0012, TST-0036, TST-0065) for the wiring check; the docs task for the entry point. The author's confidence is 94%.

## 11. Addendum: a tab's own refresh answering with another identity

**Question.** ARC-0017 and REQ-0027 say when a tab adopts a token another tab broadcast. They do not say what a tab does when its own `POST {basePath}/token` answers 200 with a token for a different identity than the one the tab holds. Cookies are shared by every tab of the browser, so this happens in normal use: the user signs in again in another tab (same user, new session), or signs out and signs in as another account there (different user). As first built, the provider (IMP-0018) accepted either result and became that identity silently. Asked of the spec's author on 12 November 2026, before the provider's review.

**Ruling 1, when a tab adopts its own refresh result.** Same `sub`, new `sid`: adopt; it is the same person and the browser's session really did change. A different `sub` while the tab is signed in: discard the token, never store it or hand it to `getToken`; the tab goes signed out locally, broadcasts nothing, does not retry and leaves the cookies and uat alone. A signed-out tab adopts whatever identity comes back. The author's reason: it matches the broadcast rule's intent that a signed-in tab never changes user without a page load; following the browser's active session would run the first user's rendered page, with any unsaved input, under the second user's token. The rule:

> A tab that is signed in adopts a token from its own POST {basePath}/token only when the token's sub equals the tab's sub; the sid may differ. A token with a different sub is discarded, and the tab becomes signed out locally without broadcasting, retrying or changing cookies. A signed-out tab adopts any token it receives.

**Ruling 2, the app is told.** `useAuth()` gains `identityChanged: boolean`. It is true only after the different-sub discard and stays true until the page loads again. The provider never navigates or reloads by itself; the example app reloads on it and the docs show that pattern. The author's reason: going signed out alone leaves the first user's content on screen and the app cannot tell a sign-out from an account switch, while a forced reload could lose unsaved input, so the app chooses.

**Records the rulings touch.** ARC-0017, REQ-0027, IMP-0018 and TST-0017 for the rule and its two-tab tests; the hooks task (IMP-0043) and its test for `identityChanged` on `useAuth()`; the example app's pages and the docs task for the reload pattern. The author's confidence is 95%.

## 12. Addendum: three gaps in the root exports of @evo-auth/core

**Question.** Building the root exports with the fetch handler (IMP-0013) met three gaps in the public surface. Two different types inside core were both called `AuthUser`: the user `getAuth` returns from the access token's claims, and the stored user the server API returns; the root could export only one under that name. `createAccessTokenVerifier(config, publicSet, { clock? })` is a root export, but an app could not get a `PublicKeySet` through the root, and the Convex package's `authConfigProvider` needs `jwksDataUri(publicSetOf(secrets))` from core through a public entry. And later tasks want the page bound of `listUsers`, the list of error codes and the error class. Asked of the spec's author on 12 November 2026, before the handler's review.

**Ruling 1, `AuthApiUser`.** `AuthUser` stays the name of `getAuth`'s type. The server API's user type is `AuthApiUser`, renamed inside core as well, so each type has one name everywhere. The author's reason: `getAuth`'s type is the one most app code touches, and `AuthApiUser` sits beside `AuthApi`, `AuthApiStorage` and `AuthUserPage`.

**Ruling 2, `publicSetOf` and `jwksDataUri` on the root.** Both are root exports; there is no second entry point. One condition: `publicSetOf` reads only the public-keys member of whatever it is given, so the render role, the Convex deployment and any other process holding only `EVO_AUTH_PUBLIC_KEYS` can call it with no signing key in scope. The author's reason: both handle public keys only, and a package entry for two functions is more surface than it saves.

**Ruling 3, three more names.** The root exports `LIST_USERS_PAGE_LIMIT`, `ERROR_CODES` and `AuthError`. `ERROR_CODES` is a readonly tuple with the `ErrorCode` type derived from it; `AuthError` carries `code: ErrorCode`. `instanceof AuthError` works because core is a peer dependency, so an app has one copy; the docs say it relies on a single installed copy of core. The author's reason: they are constants and a plain error type, with no secret and no dependence on the host, and the React package and apps need all three.

**Records the rulings touch.** ARC-0002 and IMP-0013 for the root's list of names, which is what a review checks the root against; ARC-0013, IMP-0014 and TST-0016 for `AuthApiUser`; ARC-0007, IMP-0030 and IMP-0040 for the two key functions on the root and the condition on `publicSetOf`; ARC-0026 for `ERROR_CODES` and `AuthError`; the docs task for the single-copy note. The author's confidence is 97%.

## 13. Addendum: the storage operation recordEvent, and its function in the Convex component

**Question.** Core's storage interface has an operation `recordEvent(event)`, added with the audit writer (IMP-0033). One caller uses it from outside a flow: the route helper `recordRedirectFallback`, which hits the two `redirect_fallback` buckets and, when both admit, records `{ type: "redirect_fallback" }`. Every other event type is written inside a flow function, in the same operation as the change it records. ARC-0015 and IMP-0016 do not list `recordEvent` among the component's mutations, so on Convex a refused redirect could never record its event. Asked of the spec's author on 12 November 2026, before the component's review.

**Ruling 1, narrow, and narrowed at the source.** Core's storage interface changes to `recordEvent(event: { type: "redirect_fallback" })`. The component gains one public mutation, `recordEvent`, whose validator accepts exactly `{ type: "redirect_fallback" }`; it runs core's `recordEvent` flow, so `expiresAt` and the sweep guard apply as for every other event. Both adapters implement the narrow signature, so the Convex adapter needs no refusal branch of its own. The in-memory adapter drops its general form: a test that needs another event type produces it through the flow that writes it, or through an internal test helper that is not part of the storage interface. The flow function `recordEvent(tx, event)` that other flows call is unchanged. The author's reason: the component's functions are callable by the installing app's server code, and an audit trail is only worth something if `sign_in` or `user_banned` can come only from the flows that perform the change; the root of the problem was an interface offering a general write that one caller uses with one type, and narrowing the interface keeps every adapter from reopening it.

**Ruling 2, three separate calls, as built.** The route helper keeps its order: the site bucket, then the per-address bucket only if the site bucket admits, then the event. The author's reason: nothing goes wrong if they do not commit together; at worst a failure after the hits loses one `redirect_fallback` event, which names no user and changes no security decision, and moving the hits into the component would put config-derived limits into a mutation's arguments for no gain.

**Records the rulings touch.** ARC-0005 and ARC-0014 for the narrow storage operation; IMP-0008, IMP-0033, TST-0015 and the storage contract for the in-memory adapter and its tests; ARC-0015, IMP-0016 and TST-0014 for the component's mutation; IMP-0040 for the Convex storage adapter. The author's confidence is 96%.

## 14. Addendum: where an app imports the GitHub provider from

**Question.** The GitHub provider is built in `packages/core/src/providers/github.ts` as `github(options?: { loginBase?, apiBase? })`, and the config's `providers` list takes what it returns, but no package entry exports it: the root of `@evo-auth/core` exports the names of section 12, and the other entries are `./storage` and `./testing`. An app installing the published packages could not write `providers: [github()]`, and `evo-auth init` had to write a skeleton with `providers: []`, which cannot sign anyone in. The spec's section 5, ARC-0009 and IMP-0011 describe `github()` and never say where an app imports it from. Asked of the spec's author on 12 November 2026, while the command line (IMP-0017) was in review.

**Ruling 1, the root, with no options.** `@evo-auth/core` exports `github()` with no parameters, and there is no public `GithubOptions` type. The `./testing` entry exports `githubForTesting({ loginBase, apiBase })` for the fake-GitHub suites and the example app's tests. The author's reason: `loginBase` and `apiBase` exist for the fake GitHub; on the public provider they would amount to untested GitHub Enterprise support and would let a config point sign-in at any host. Nobody has asked for either in phase 1, and generic OIDC is already out of it. Once `github({ apiBase })` ships publicly, removing it is a breaking change, so the options move in the same change as the root export.

**Ruling 2, the provider interface stays internal until phase 2.** The author's reason: exporting it fixes a contract before a second provider has proved its shape.

**Ruling 3, `init` enables GitHub.** `evo-auth init` writes `providers: [github()]`, and `.env.example` lists the GitHub client id and client secret, under the exact names `fromEnv` reads, as empty assignments marked required. The author's reason: a provider-free skeleton cannot sign anyone in, and `createAuth` already refuses an enabled provider without credentials, so a fresh setup fails loudly with a clear message instead of quietly doing nothing.

**Records the rulings touch.** ARC-0002 and IMP-0013 for `github` in the root's list of names; the `./testing` entry's list for `githubForTesting`; ARC-0009 and IMP-0011 for where each is imported from; ARC-0023, IMP-0017 and TST-0033 for the skeleton and `.env.example`. The author's confidence is 95%.

## 15. Addendum: whose identity getEvoIdentity returns, and a public check for a validated config

**Question.** The review of the Convex app-side helpers (IMP-0040) found two gaps. `getEvoIdentity(ctx)` read `ctx.auth.getUserIdentity()` without looking at who issued it: in an app with a second auth provider in `auth.config.ts`, an identity from the other issuer that carries `sid` and `name` came back as an evo-auth identity, and one without `sid` threw, so such an app could not call the helper safely. The helper had no config to compare the issuer with, because the records fixed its signature as `getEvoIdentity(ctx)`. And core's root had no way to tell that a config came from `validateConfig`: `isValidatedConfig` existed inside core but was not a root export, so the Convex package's `createAuthApi` could only check that five settings were whole numbers, and `authConfigProvider` called `createGetAuth` purely to borrow its check. Asked of the spec's author on 12 November 2026, after the first review of IMP-0040.

**Ruling 1, `getEvoIdentity(ctx, config)`.** It returns `null` when there is no identity, or when `identity.issuer` is not exactly `config.publicUrl`. It throws, naming the claim, only when an identity from our own issuer lacks `sid` or `name`. `userId` comes from `identity.subject`. The author's reason: an identity from another provider is not ours, so it is not an error, and a null check fits apps that run two providers; a throw belongs only to the one case that means our own token is broken; a factory would add a second form for what is a single call with the config the app already holds.

**Ruling 2, `isValidatedConfig` on the root.** `isValidatedConfig` is a root export of `@evo-auth/core`. `registerRoutes`, `createAuthApi`, `authConfigProvider` and `getEvoIdentity` each refuse a config it rejects, all with the same message. The author's reason: the Convex package may use only core's public entries, and borrowing `createGetAuth` for its check is the workaround that proves the gap. It relies on core being a single installed copy, the same peer-dependency condition as `AuthError`.

**Records the rulings touch.** ARC-0002 and IMP-0013 for `isValidatedConfig` in the root's list of names; ARC-0015, IMP-0040 and TST-0034 for the new `getEvoIdentity` signature and the four refusals; the docs task for the two-provider note. The author's confidence is 97%.

## 16. Addendum: Convex analyses http.ts with an empty environment

**Question.** Deploying the example app (IMP-0023) to a local anonymous Convex backend (convex 1.49.0, backend `precompiled-2026-10-22-1447815`) showed that Convex analyses `convex/http.ts` at push with an empty environment. With all five `EVO_AUTH_*` variables set on the deployment the push still failed with `Failed to analyze http.js: Uncaught SecretsError ... EVO_AUTH_SECRET: is not set`, and a probe module that threw the number of keys in `process.env` at load reported 0. As built (IMP-0040), `registerRoutes` ran `fromEnv(process.env, "auth")`, the proxy-secret rule and `createAuth` while `http.ts` loaded, so no app could deploy. convex-test could not show this, because it evaluates `http.ts` with the test's own `process.env`. The same run showed that Convex demands every variable read anywhere in the import chain of `auth.config.ts` to be set, with no fallback; and that the example's hook mutations had no exported validator for the user document. Asked of the spec's author on 12 November 2026.

**Ruling 1, the environment is read on a request, not at load.** At load `registerRoutes` does only what needs no environment: it checks its options, that the config is one `validateConfig` returned and that no route clashes, and mounts the routes. On a request the HTTP action builds `fromEnv(process.env, "auth")`, the proxy-secret rule and `createAuth`, and keeps the result keyed by the exact values of the `EVO_AUTH_*` variables it read; it compares them on every request and rebuilds when they differ. A failure is not kept: the next request tries again. While the environment is incomplete, or the proxy secret is missing outside the development cookie mode, every auth route answers the handler's generic `unavailable` refusal (503, `Cache-Control: no-store`, no cookie), and the action logs by event name the names of the missing variables and no value, once per isolate for each distinct set of names. "Refuses to start" becomes "refuses every request and says why in the log"; the operator's check is `evo-auth check` and a docs line: set the variables, push, then run check. The author's reason for the keyed cache: whether Convex recycles isolates when environment variables change is unverified, and without the key a rotated `EVO_AUTH_SECRET` or public key set could leave warm isolates on the old values for an unknown time; with it the question does not matter.

**Ruling 2, the example's shared config reads no environment variable.** The example uses `github()` only. The acceptance suite deploys a scratch copy of the example with one module replaced, the provider built with `githubForTesting` and the fake's origins, and checks that this one file is the only difference, so the tested app cannot drift from the published example. The author's reason: what people copy has no test branch.

**Ruling 3, validators for the hook arguments.** `@evo-auth/convex` exports `evoUserValidator` and `evoSessionIdValidator`, built from the component's own definitions, for the arguments of an app's hook mutations. A type test shows `Infer<typeof evoUserValidator>` equals core's `AuthApiUser`, so the validator, the stored document and the server API's type stay one shape.

**Records the rulings touch.** ARC-0015 for the "refuses every request" wording; IMP-0040 and its tests for the request-time setup, the value-keyed cache, the 503 and the log rule, and the two validators; ARC-0024, IMP-0023 and IMP-0024 for the example config and the provider-swap acceptance copy; IMP-0042 and the docs for the push-then-check step; ARC-0025 and IMP-0041 for the fact that push analysis has no environment. The author's confidence is 92%, and the author advises proving the fix on the same local backend that found it: a push with the variables unset succeeds and requests get 503; with them set, sign-in works; after `EVO_AUTH_SECRET` changes, the next request rebuilds.

**Correction to ruling 3, and three shapes confirmed (asked the same day, before any code was written).** The developer found that ruling 3 cannot hold as written: a hook receives the stored document, `userDoc` in the component's validators with `_id` and `_creationTime`, which is core's `UserDoc` as `Hooks` promises it; `AuthApiUser` has `id` and neither of those fields. Convex object validators are exact, so a hook declared with a validator that infers `AuthApiUser` would refuse what the component sends. The author withdrew the claim that the validator equals `AuthApiUser`, having written it without checking what hooks receive, and ruled:

- `evoUserValidator` is the component's `userDoc`, re-exported. The type test shows `Infer<typeof evoUserValidator>` equals core's `UserDoc`, from `@evo-auth/core/storage`, in both directions. `evoSessionIdValidator` is `v.string()`. The docs say once that a hook receives the stored document (`user._id`) while `auth.api` returns the API's view of it (`user.id`). The author's reason: it is what the merged contract promises, a hook acting on the row about to be written should see that row, and reopening IMP-0016 and IMP-0014 to rename one field is not worth it.
- The cache key (a lead ruling the author does not object to): every entry of `process.env` whose name starts with `EVO_AUTH_`, names sorted, compared by name and value on each request. It needs no second list of names and covers a variable core adds later. Neither the key nor a comparison result is ever logged.
- The refusal: "no-store" in ruling 1 was shorthand. The response is byte-identical to the handler's own `unavailable` response (503, body `{"error":"unavailable"}`, `Content-Type: application/json`, `Cache-Control: private, no-store`, `Vary: Cookie`, no cookie), and a test compares the two.
- The log: `console.warn` in core's line format, `[evo-auth] register_routes.setup_failed` followed by the names at fault, because core's `Logger` carries only an event name and a reason code. A test sets each variable to a recognisable value, triggers the failure and asserts no value appears in the output.

The author's confidence is 96%.

**Second correction: the section's premise was wrong (asked the same day, after the fix was proven against the real backend).** Built as ruled, the fix still answered 503 with every variable set. The developer's measurements on the same local backend (convex 1.49.0, `precompiled-2026-10-22-1447815`) show why:

- In a Convex function `process.env` answers a direct property read and nothing else: with a variable set, `typeof process.env.EVO_AUTH_SECRET` is `"string"`, while `Object.keys(process.env)` is empty, `Object.hasOwn` and `in` are false and there is no property descriptor.
- Core's `fromEnv` looked each variable up with `Object.hasOwn`, so on Convex it saw none, at load or on a request. That produced the original `SecretsError` at push. The probe behind the question above counted the environment's keys, so "an empty environment" was a wrong reading of it.
- Push analysis does see the environment: a module that throws at load unless a variable is a string pushed with the variable set and failed to push with it removed.
- `authConfigProvider` failed the same way, whether or not `EVO_AUTH_PUBLIC_KEYS` was set.
- This backend keeps no module state between requests: a module-level counter read 1 on every request.

The author's rulings, which replace the matching parts of ruling 1 and of the first correction:

- **A, the root cause.** `fromEnv` reads each variable as `env[name]`, and anything other than a string counts as unset. Nothing in core or the Convex package enumerates the environment object or asks it `hasOwn` or `in`. A core test uses an environment that behaves like Convex's, and that environment is the default in the Convex package's tests, because a plain-object environment has hidden this fault twice. A polluted `Object.prototype` is outside the threat model, as elsewhere.
- **B, setup stays on the request.** The reason is corrected: a missing or malformed variable takes down only the auth routes, not the app's other HTTP routes, and nothing depends on what push analysis sees. After A, a push still fails early, naming it, when `EVO_AUTH_PUBLIC_KEYS` is missing, because `auth.config.ts` reads it.
- **C, no cache.** Every auth request builds `fromEnv` and `createAuth`. The value-keyed cache of ruling 1 and the `EVO_AUTH_` prefix key of the first correction are withdrawn: the backend keeps no module state, so a cache saves nothing measured, and without one there is no key, no stale secret after a rotation and no list of names to keep in step. The cost, one key import and the derivations, falls only on auth requests; the acceptance run records it as a measured number.
- **D, the log.** While the environment is incomplete, each refused request writes one line naming the missing variables and no value. "Once per isolate" is dropped. The docs say the line repeats until the environment is fixed.
- **E, the operator's order** is unchanged: set the variables, push, run `evo-auth check`.

**Records these touch, beyond those above.** The core secrets task and its tests for the property read; IMP-0040 for no cache and the Convex-like environment as the tests' default; ARC-0025 and IMP-0041 for the facts about `process.env` and module state on Convex, replacing "push analysis has no environment". The author's confidence is 93%; the open item is the measured cost of the per-request setup.

## 17. Addendum: what a published mount snippet passes as the client address, and widened unions

**Question.** The review of the repository checks (IMP-0049) found two gaps. First, three of the mount snippets the docs will copy (Hono, Next, TanStack Start) call `auth.handler(request, { storage })` with no `connectionAddress`. Without `EVO_AUTH_PROXY_SECRET` the handler takes the address only from `connectionAddress` and answers 503 when it is missing, and with the proxy secret set a request that did not come through the proxy is refused, so those snippets refuse every request. Hono offers `getConnInfo(c).remote.address`, imported per runtime; the documentation of Next and of TanStack Start shows no connection address for a route handler. Second, `check:schema` failed a literal union that gains a member, and REQ-0085 names three compatible kinds of table change without mentioning unions; `authEvents.type` and the session's `revokeReason` are literal unions. Asked of the spec's author on 12 November 2026.

**Ruling 1, every published snippet has either been run or type-checks against a real, documented API.**

- Hono passes `{ source: "connection", address: getConnInfo(c).remote.address }`. The page names the one confirmed import, `@hono/node-server/conninfo` for Node, and for any other runtime says to import `getConnInfo` from that runtime's adapter with a link to Hono's conninfo helper page, printing no other path: that page lists scoped packages and notes that other versions used subpaths, so a printed path could be wrong for a reader's version. `remote.address` is optional in Hono's type, so the snippet passes it as it is and the handler's 503 covers a missing value.
- Next is documented as a proxy mount only, with no direct handler snippet and no handler fixture.
- TanStack Start: the example app's own route is the snippet, which makes it the one page backed by a test run.
- The author's reason: an address source invented for Next would be a guess presented as instructions, and in a security path a wrong guess either trusts a header the client sets or merges all users into one bucket.

**Ruling 2, a widened literal union is a compatible change.** A union that gains members and loses none passes `check:schema`; narrowing fails. The upgrade page lists it as a fourth compatible kind with the same rollback note as a new optional field: Convex refuses an older schema while rows hold the new value. Indexes stay uncompared: only the component's own code queries them and it ships with the schema, so a changed index loses no row and breaks no app query. The author's reason: existing rows stay valid, and failing it would make every new event type look like a breaking release.

**Records the rulings touch.** REQ-0057 and the docs task for which mounts are handler mounts and which are proxy mounts; ARC-0025, IMP-0049 and TST-0069 for the fixtures; REQ-0085, ARC-0038 and TST-0071 for the fourth compatible kind. The author's confidence is 94%.

## 18. Addendum: publicConfig(config) and where a provider's label comes from

**Question.** ARC-0018 and IMP-0018 name `publicConfig(config)`, which "passes the browser only basePath, signInUrl, afterSignOutUrl, the uat cookie name and the provider ids and labels". No package built it, and the example app's Start wiring (IMP-0045) stopped on it. The React package takes and strictly checks six fields: `basePath`, `signInUrl`, `afterSignOutUrl`, `uatCookieName`, `loopGuardParam` (the `{prefix}_hs` marker name, which the provider strips from the address) and `providers: [{ id, label }]`. Core can derive five of them from a validated config. The sixth has no source: a provider in core is a plain object with exactly five members and no display label.

**Ruling 1, a root export of `@evo-auth/core`.** `publicConfig(config)` refuses a config that `isValidatedConfig` rejects, with the shared message, and returns a frozen object with exactly the six fields above. It is called on the server and passed to the browser as data. React keeps its own structural type, so the browser bundle still imports nothing from core. Three tests hold the two shapes together: a type test that core's return type is assignable to React's `PublicConfig`, a run-time test that core's output passes React's strict check, and an exact-key test so no later edit adds a field unnoticed. The author's reason: core is the only place that can derive the cookie name and the marker name from a validated config.

**Ruling 2, `label` is the provider's sixth member, and it is required.** `github()` returns `label: "GitHub"`. `validateConfig` requires non-empty text with no control character. There is no per-provider override in core: a white-labelled button goes through React's overridable strings, keyed by provider id, with core's label as the default. The author's reason: the label travels with the provider as its single source, a required member costs nothing while the interface is internal, and an override in core would give the same text two homes.

**Ruling 3, exactly six fields, and adding one needs a ruling.** No `afterSignInUrl`: the server holds it and applies it to the sealed redirect, and the browser only sends `redirect=` to the start route. Also out: `publicUrl`, `allowedOrigins`, `allowedRedirectOrigins`, the cookie prefix and development-mode flag, every cookie name except uat, rate limits, lifetimes, and anything derived from a secret. The author's reason: each extra field shows the browser something about the deployment it does not need.

**Records the rulings touch.** ARC-0018 and IMP-0018 (the sentence gains the loop-guard parameter name, and the builder's home is core); ARC-0002 (`publicConfig` joins the root list); ARC-0009 (the provider interface goes from five members to six); the React localization item for the per-provider string. The author's confidence is 95%. Built as one change ahead of the rest of IMP-0045, on the author's recommendation.

## 19. Addendum: sign-out everywhere, config length limits, the staged key's name, and one reader for uat

**Question.** Records pass 5 found four gaps. Section 8 ruling B told the UI to "offer sign-out everywhere", but no route lets a signed-in user end all of their own sessions: REQ-0044 has four routes, and `auth.api.revokeAllSessions(userId)` is server-side only. REQ-0010's 4,096-byte bound on the session cookie holds only for a short `publicUrl`, `appId` and user id, and nothing validates their length; the pass chose 256 characters for the first two and assumed user ids of at most 64. `evo-auth keys stage` writes `EVO_AUTH_STAGED_SIGNING_KEY`, which the config definition does not list although ARC-0004 says it lists every `EVO_AUTH_*` name. And two readers disagree on the uat value `0.{id}`: `parseUat` in the cookies module accepts it as naming a session, `namesSession` in the server module treats it as signed out.

**Ruling 1, a fifth self-service route.** `POST {basePath}/sessions/revoke-all`, session-authenticated with the same Origin rules as `/sessions/revoke`. It sets the user's `revokedAllAt`, which ends the caller's own session too, and the response clears the cookies exactly as sign-out does. No reverification: `/sessions/revoke` already lets the session holder end sessions one by one without it, and this is a protective action. It counts against the existing `self_service` bucket (per session, 30 per 600 s). On the client, `useSessions().revokeAll()` and a "Sign out everywhere" button in `UserProfile`, always shown, not only when the list is truncated. The truncation notice uses section 8's wording, "Showing your 100 most recent sessions", through the overridable strings. The author's reason: without the route every app builds the same server function, and the example would show a workaround for a gap in the product. The author notes the gap was in section 8.

**Ruling 2, the length limits.** `publicUrl` and `appId` are at most 256 characters each. A user id is at most 64 ASCII characters, enforced by the storage contract and checked by the shared adapter test suite, not documented as an assumption: the bound depends on it, so an adapter with longer ids fails that suite. The header test uses the worst case the claim rules allow, with name and picture at their limits in the characters that take the most bytes when encoded.

**Ruling 3, the staged key is listed.** `EVO_AUTH_STAGED_SIGNING_KEY` goes in the definition as owned by the command line, never required and never read by the library. It is left out of `.env.example`, because the command line writes it, and the generated reference page shows it with that note. `fromEnv` gives it to no role. The author's reason: an operator who finds a private key in their env file must be able to look up what it is.

**Ruling 4, `0.{id}` is malformed everywhere.** One parser in the cookies module, exported from that module and not from the package root, used by the server module too. The grammar is exactly `0`, or `{seconds}.{sid}` where `seconds` is a positive decimal with no leading zero and `sid` is 22 base64url characters. Anything else is malformed and treated as an absent uat: no candidates and no handshake. The author's reason: the product never writes `0.{id}`, so accepting it only widens what a forged value can do.

**Records the rulings touch.** REQ-0044, ARC-0022, ARC-0011 and a new delivery task with its test for the route; ARC-0018, the hooks and styled-components items and the localization strings for `revokeAll()`, the button and the notice's wording; REQ-0010, ARC-0004, ARC-0005, the contract suite's item and IMP-0053 for the limits; ARC-0004, ARC-0023 and IMP-0053 for the staged key; ARC-0032, ARC-0021 and the cookies items for the one parser. The author's confidence is 94%, and the author recommends building the route before the example's pages.

## 20. Addendum: revoking a session that is no longer live

**Question.** Section 8 ruling A rests on every auth event being written while its session is alive, so that deleting the row one retention period after its death lets no event outlive the session it names. The session sweep's build (IMP-0052) found one case where that is false. `revokeSession` sets the revoked flag "whatever else is true of the session: expired…" (ARC-0036) and records `session_revoked`, so a session past `expiresAt` whose row still exists can be revoked, by an admin acting on an old id or a user clicking a stale list. The event then expires one retention period after the revocation, while the row is purged one retention period after the session expired (`purgeAt` never moves later), so the event outlives its row by up to one retention period.

**Ruling.** `revokeSession` on a session that is not live (past `expiresAt`, or already revoked) is an idempotent success. It writes no flag, moves no `purgeAt` and records no event. The self-service route answers it with the same success as a real revocation, so a click on a stale list shows no error. The admin API reports it as already ended. ARC-0036's "whatever else is true of the session: expired…" clause is removed. The author's reason: the exception exists because an event recorded a change that did not happen. An expired session is already unusable, so flagging it changes nothing for anyone holding it. Capping the event's life, extending the row's or writing a flag with no event would each keep part of a false record; a refusal would show the user an error for a harmless click.

**The invariant, restated.** Every event that names a session id is written in the same operation as a change to that session while it is live. Events that name no session (`revokeAllSessions`, ban, delete, `redirect_fallback`) are outside it. The author checked the others: `sign_in` names the session it creates; `sign_out` and `refresh_reuse` go through `revokeLiveSession`, which acts only on live sessions; the `sign_failed` revocation acts on the session the operation just committed; reverification requires a live session. If the property test finds another event that names a session and can be written when the session is not live, it gets the same rule: no write, no event.

**Records the ruling touches.** ARC-0036, ARC-0008, ARC-0022, ARC-0013 and ARC-0014; IMP-0037, IMP-0015, IMP-0014 and IMP-0052; TST-0046, TST-0027, TST-0016 and TST-0076, whose property test loses its one exception. The author's confidence is 94%.

## 21. Addendum: a changed retention setting and the events that name a session

**Question.** Section 8 ruling A says changing `authEvents.retentionSeconds` rewrites no row, and sections 8 and 20 promise that no event outlives the session row it names. The session sweep's review found the two cannot both hold when the setting changes while sessions exist. A row's `purgeAt` is fixed from the retention in force when the row was written, and an event's expiry from the retention in force when the event is written. Raise the setting, and an event written shortly before the session expires outlives the row by up to the difference. Lower it, and a later revocation can bring `purgeAt` to before an earlier event's expiry. The lead proposed stating the guarantee as holding while the setting is unchanged.

**Ruling.** The guarantee stays exact, at no extra write. A session row carries `eventsUntil`, the largest `expiresAt` of any event that names it. Every operation that writes such an event sets `eventsUntil = max(eventsUntil, event.expiresAt)` in the same write. `purgeAt` is `max(rule, eventsUntil)`, where `rule` is the existing one: `expiresAt + R` at creation and `min(purgeAt, revokedAt + R)` at revocation, with R read from the setting in force at the time of the write. No event outlives the session row it names, whatever changes are made to the setting. The author's reason: by section 20 every event that names a session is written in the same operation as a change to that session, so the operation that writes the event is already writing the row, and recording the event's expiry there is one more field in a write that happens anyway. A documented exception would save nothing.

**Test.** The property test changes `authEvents.retentionSeconds` between operations, raising and lowering it, and asserts the invariant with no exception. If it finds an event naming a session that is written in an operation that does not write the row, the section 20 invariant is broken, and that is the defect to fix.

**What stands.** Section 8's "changing the setting doesn't rewrite existing rows": nothing rewrites old rows, and `eventsUntil` moves only when an event is written.

**Records the ruling touches.** REQ-0020, REQ-0021, ARC-0005, ARC-0008, ARC-0014, ARC-0036, IMP-0052 and TST-0076. The author's confidence is 90%, resting on the section 20 invariant holding on every path, which the extended property test checks.

## 22. Addendum: rolling back a key activation

**Question.** Section 3 says `keys activate` prints the rollback command, `evo-auth keys activate <previous kid>`, and the key module's `activate` supports it: the staged private key must be in the public set, its `removeAfter` is cleared, and the key being retired gets one. The command line, as first built, wrote the staged key as `EVO_AUTH_SIGNING_KEY` and removed the `EVO_AUTH_STAGED_SIGNING_KEY` line (a lead ruling). After that the previous private key was in no file, so the printed command could not work unless the operator had kept a copy by hand.

**Ruling.** On activation the previous `EVO_AUTH_SIGNING_KEY` value moves into `EVO_AUTH_STAGED_SIGNING_KEY`; the line is not removed. It is the only option where the printed command works, and the private key stays in the file it was already in. Four conditions:

- **The rollback window ends at the retiring key's `removeAfter`.** After that `activate` refuses that kid. The next `keys` command that writes the file drops both the staged line and that key's public entry. `check` reports a staged key whose `removeAfter` has passed, or whose kid is not in the public set, and says to remove it. Once the old key can no longer be rolled back to, its private half has no use, and it must not sit in the file with no deadline.
- **`activate` always takes a kid, and it must equal the staged key's kid.** After activation "the staged key" is the previous key, so a bare `keys activate` would roll back by accident. A rollback happens only when someone types the old key's kid and confirms.
- **The printed output** gives the rollback command and its deadline: `evo-auth keys activate <previous kid>`, available until the retiring key's `removeAfter`, as an ISO 8601 timestamp with its offset.
- **`keys rotate`** says when it replaces a kept rollback key, because that closes the rollback window early.

**With `--convex`: no change.** The staged private key is never sent to Convex, in either direction. Activation and rollback alike set only `EVO_AUTH_SIGNING_KEY` and `EVO_AUTH_PUBLIC_KEYS`, each on standard input. The deployment never signs with a staged key, so it never needs one.

**Test.** One case runs rotate, activate, then the rollback by the printed command; another shows `activate` refusing the old kid once its `removeAfter` has passed.

**Records the ruling touches.** ARC-0007, ARC-0023, IMP-0042 and TST-0052; IMP-0017 and TST-0033 where they describe what `keys rotate` prints. The author's confidence is 94%.

## 23. Addendum: the example app's port stays 3000

**Question (the lead, 12 November 2026).** The example's dev server, its `publicUrl`, the docs and the browser suite all use port 3000. The owner's machine rules briefly said dev servers stay off ports 3000 to 3100, so the lead asked which port the example should use.

**Ruling.** The port stays 3000 everywhere, and nothing changes. Three reasons:

- **The rule that prompted the question is gone.** The line was in the owner's rules when the lead read them and had been removed when the lead checked again the same day. Nothing the owner currently requires asks for a move.
- **`evo-auth init`'s template must match a default app.** Its `publicUrl` is for the user's own app, and a TanStack Start app's dev server listens on port 3000 unless the user changes it. A template on another port would point a new user's handshake and OAuth callback at a port nothing listens on.
- **The example demonstrates the quick start**, so it cannot differ from it.

A taken port already fails loudly, because the example's Vite config sets `strictPort: true`; it has not happened to the gate.

**If the port is ever moved:** one fixed value everywhere, with no environment variable and no second code path, and the author's choice is 3210. The places that bind the port or that a user copies the URL from are the example's Vite config and `publicUrl`, the `evo-auth init` template and its test, the docs that show the URL or the callback, the snippet fixtures, the browser suite's `APP_PORT`, and `scripts/housekeeping.py` if it finds servers by port. GitHub matches a `localhost` callback exactly, port included. Literal URLs in unit tests that bind nothing are left alone.

**Records the ruling touches.** None.
