# React Router spike: thirteen behaviours of React Router 8.5.1 that review 22 rests on

Run on 2026-11-16 by a spike agent, in its own worktree (branch `t3/react-router-spike`, base main `c7475827`), inside a Linux container (Ubuntu 24.04.5) on the Ubuntu server made with the fleet-vm skill. Everything was installed and run in that container; nothing ran on the Windows PC. The throwaway code is not committed; a copy of its source (no `node_modules`, no build output, no keys, no logs) is in the main checkout's `temp/spike-react-router/` for whoever builds the package. The keys and secrets were made by a script in the container, used only there and deleted with it. This page records what the scripts printed.

It answers the 13 checks in `.design/evo-auth-spec-review-22.md` section 7, "The spike, as it now stands". Checks 2, 3 and 6 ran first; all three held, so the other ten ran.

**Verdict: all 13 hold on 8.5.1, two of them with a difference the design did not expect.**

- **Check 4:** a `fetcher.load` to a `requireAuth` loader does reload through the handshake once, but the way back is the fetcher's own URL. With a resource route the person lands on its raw JSON at `/fl/require?evo_hs=1`, not on the page they were on.
- **Check 5:** under a basename it holds only once the `/auth/*` route also makes its `Location` absolute. As section 7 is written, React Router adds the basename to every relative redirect the auth relay passes on, and sign-in lands on `/app/app/public`, a 404.

Five more things the design did not expect are listed under "What the design did not expect". Two of them change the developer's files: the destructured export in `app/routes/auth.ts` fails the build, and the development server needs Node started with `--conditions=development`.

## Versions

| Item | Version |
|---|---|
| node | v26.3.0 |
| pnpm | 10.16.0 |
| react-router, @react-router/dev, @react-router/node, @react-router/express | 8.5.1, from npm |
| react, react-dom | 19.3.1 |
| vite | 8.3.8 |
| express | 5.3.0 |
| isbot | 5.1.40 |
| `@evo-auth/core`, `@evo-auth/react`, `@evo-auth/server` | 0.1.0, built in the container (`tsc -b` of the three packages) from main `c7475827` with Next.js step 1's package changes applied (see the setup) |
| playwright | 1.65.1: Chromium 159.0.8154.6, Firefox 159.0, WebKit 27.2, all headless |
| Browsers for check 11's hand-run | Chromium 156.0.8078.73 and Firefox 160.0, Ubuntu's own packages |
| nginx (check 9) | 1.24.0 |

## The setup

- **The packages.** Main `c7475827` has neither `SignedOutState.handshakeLocation` nor the provider's `signingOut`. Both come from Next.js step 1, which is not merged, and the design builds on them (`requireAuth`'s handshake on a data request, and `useAuthTransitions` and `RedirectToSignIn` holding off while `signingOut` is true). So inside the container the spike applied `git diff main...t3/nextjs-step-1` for `packages/core/src`, `packages/react/src` and `packages/server/src` (step 1 at `07bfd112`; 8 files, 80 lines added and 13 removed) on top of main, then built. Nothing under `packages/` in the worktree was changed. The packages reached the app as local `file:` dependencies, and an `.npmrc` pointed the `@evo-auth` scope at a closed local port, so no lookup of it could leave the container.
- **The auth side:** `evo-auth-server start` with SQLite on `127.0.0.1:3011`, and a copy of `packages/core/test-support/fake-github.ts` on `127.0.0.1:3012` as the only provider (`githubForTesting`). The auth database is made fresh for each engine: after repeated sign-ins from 127.0.0.1 the server answers `error=rate_limited`, which stopped one early WebKit run.
- **The config:** the app at `http://localhost:3010`, `basePath` `/auth`, `cookies.devMode`, `signInUrl` `/sign-in`, `afterSignOutUrl` `/bye`. Check 5 builds the same app with `basename: "/app"` and every path under `/app`; check 9 builds it for `https://localhost:8443` without `devMode`, which refuses an https `publicUrl`.
- **The package pieces**, written to section 7's wording in a local package, `spike-rr`, installed into `node_modules` like any dependency. That way `server.ts` and the server build share one copy of each context key, as an installed package would. Section 7's slice-1 pieces for core are written there too.
  - `server.js`: `createEvoAuth(config, { target, secrets?, policy? })` returning `middleware`, `authContext`, `authRoute`, `requireAuth`, `readAuth`, `requireAuthForAction`, `documentSetup` and `clientAddressContext`. Also `createNonce`, `pagePolicy(nonce, { scriptEval, inlineStyles })`, `signInLocation` and the frozen unauthenticated value. The middleware rebuilds the request on `url` (F1), throws the 307 with `PAGE_HEADERS` and the policy (F15), and sets both after `next()`. `requireAuth` throws absolute URLs on `publicUrl`'s origin (F5).
  - `client.js`: `useAuthTransitions({ refresh })`, `AuthRefresh` (with `useRevalidator().revalidate`), `isUnauthenticated` and `useFreshFetcher()` (F2).
  - Every decision is logged with a `[spike]` prefix.
- **The developer's files**, as section 7's table lists them:
  - `app/root.tsx`: `middleware = [evo.middleware]`; a loader returning `context.get(evo.authContext)`; a `Layout` that renders `AuthProvider` (signed out when there is no loader data), `AuthRefresh`, a nav of `<Link>`s, `Scripts` and `ScrollRestoration`.
  - `app/routes.ts` with `route("auth/*", "routes/auth.ts")`.
  - `app/entry.server.tsx`: React Router's default Node entry plus `documentSetup`.
  - `server.ts`: Express 5; Vite in middleware mode for development; `getLoadContext` sets `clientAddressContext` to `req.socket.remoteAddress`.
  - `react-router.config.ts` with `ssr` on.
  - The protected pages (`/`, `/protected`, `/other`, `/deep/page`, `/profile`) and two resource routes (`/fl/require`, `/fl/read`) call `requireAuth` or `readAuth` in their loaders.
  - `/protected` has an action that calls `requireAuthForAction`, a form saved through `useFreshFetcher`, two `fetcher.load` buttons and `RedirectToSignIn`.
- **The drivers:** Playwright scripts that log every request, response, `Set-Cookie` name and Max-Age, console line and main-frame navigation, plus curl scripts for the served bytes. Cookie values are logged only as an 8-character hash.
- **Expiry** is made by dropping the session cookie while the uat cookie stays (review 19 section 15 A2).
- **Production** is `react-router build`, then `node server.ts`. **Development** is `node --conditions=development server.ts --dev` (see "What the design did not expect").
- **Two measuring tools were checked on a known answer first.** The nonce checker, given one script with the nonce and one without, printed `with this response's nonce: 1; without: 1`. The CSP violation listener, given an inline script with no nonce planted in a page, reported one violation in each engine.

## 2. Client-side handshake

**Steps.** Production build, three engines. Sign in on `/public`, drop the session cookie, click a `<Link>`: to `/protected`, to `/deep/page/` and to `/`. After the page settles, `POST /auth/token` once from the page. Then the same three links on the development server in Chromium, and under `/app` in three engines (check 5).

**What was seen.** The same in every engine. Chromium, `/protected`:

```
cookies after expiry:  evo_refresh#23d9c6a8 evo_uat#2c614812
-> GET /protected.data
<- 202 GET /protected.data x-remix-reload-document csp cache-control=private, no-store
-> GET /auth/handshake?redirect=%2Fprotected [document]
<- 307 GET /auth/handshake?redirect=%2Fprotected location=/protected?evo_hs=1 set-cookie=evo_session(Max-Age=299),evo_refresh(Max-Age=2591999),evo_uat(Max-Age=2591999)
-> GET /protected?evo_hs=1 [document]
<- 200 GET /protected?evo_hs=1 csp cache-control=private, no-store
framenavigated http://localhost:3010/protected?evo_hs=1
framenavigated http://localhost:3010/protected
cookies after click:   evo_refresh#634203d2 evo_session#ea0bbf0f evo_uat#2c614812
<- 200 POST /auth/token
```

The server's log for the click:

```
middleware GET raw=/protected.data url=/protected dest=empty -> signed-out handshakeLocation=/auth/handshake?redirect=%2Fprotected
requireAuth /protected -> redirectDocument http://localhost:3010/auth/handshake?redirect=%2Fprotected
middleware GET raw=/protected?evo_hs=1 url=/protected?evo_hs=1 dest=document -> signed-in
```

| Page | Data request | `redirect=` | Handshakes | Marker after landing | `/auth/token` after |
|---|---|---|---|---|---|
| `/protected` | `/protected.data` | `/protected` | 1 | gone | 200 |
| `/deep/page/` | `/deep/page/_.data` | `/deep/page/` | 1 | gone | 200 |
| `/` | `/_.data` | `/` | 1 | gone | 200 |

- `redirectDocument` came back as a 202 with `x-remix-reload-document`, and the browser loaded the handshake as a document. One rotation, then a 307 back. The page rendered signed in, and the provider removed `?evo_hs=1` from the address once it mounted.
- **Every navigation makes a data request.** Links to `/bye` (no loader of its own), `/public` and `/protected` each made one: `GET /bye.data`, `GET /public.data`, `GET /protected.data`. The root's loader is why.
- The development server in Chromium printed the same table.

**Verdict: holds as designed,** in all three engines.

## 3. `useFreshFetcher`

**Steps.** Production build, three engines; then the development server in Chromium. Sign in on `/protected`, type `kept-<engine>` in the note, drop the session cookie, press Save (a `useFreshFetcher` submit to the page's own action).

**What was seen.** The same in every engine. Chromium:

```
-> POST /protected.data
<- 401 POST /protected.data
console.log: [spike] useFreshFetcher unauthenticated -> getToken({ force: true }) then submit once more
-> POST /auth/token
<- 200 POST /auth/token set-cookie=evo_session(Max-Age=299),evo_refresh(Max-Age=2591999),evo_uat(Max-Age=2591999)
-> POST /protected.data
<- 200 POST /protected.data
-> GET /protected.data
<- 200 GET /protected.data
SUMMARY chromium: revalidationsBetween401AndRetry=0 tokenRefreshes=1 documentLoadsOrNavigations=0 sameDocument=true input="kept-chromium" result={"ok":true,"saved":"kept-chromium","by":"Ada Spike"}
```

- The 401 triggered no revalidation. The only `GET /protected.data` is the normal one after the successful retry.
- No document load and no navigation; the same document throughout. The input kept its text and the save was done.

**Verdict: holds as designed,** in all three engines and on the development server.

## 6. Streamed page

**Steps.** `/stream` has a loader that returns a promise resolving after 1.5 s, rendered with `<Suspense>` and `<Await>`. The served bytes were read with curl and every `<script>` tag checked against the nonce in that response's `Content-Security-Policy`. Then each engine loaded the page signed out and signed in, with a listener for `securitypolicyviolation`. Production, then development (`inlineStyles` only).

**First curl run, and why it was redone.** curl's own user agent got the whole page after 1.5 s (`time_starttransfer=1.503198`): `isbot` counts curl as a bot, so React Router waits for everything. The run was redone with a browser user agent.

**Production bytes:**

```
== GET /stream
time_starttransfer=0.002588 time_total=1.502590
status: HTTP/1.1 200 OK
cache-control: private, no-store | vary: Cookie
content-security-policy: default-src 'self'; script-src 'self' 'nonce-<nonce>'; style-src 'self'; img-src 'self' https: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
scripts in the bytes: 11; with this response's nonce: 11; without: 0
late value in the bytes: true
```

The streamed scripts that came after the delay (`window.__reactRouterContext.streamController.enqueue…`, `$RC("B:0","S:0")` and the others) all carry the nonce. `/public` and `/sign-in` printed 5 of 5 each.

**Development bytes:** first byte after 0.23 s, the last at 1.71 s; 11 of 11 scripts carry the nonce. The policy adds `'unsafe-inline'` for styles only.

**Browsers:**

| Mode | Engines | Deferred value shown | Hydrated | CSP violations |
|---|---|---|---|---|
| Production, signed out and signed in | all three | yes | yes | 0 |
| Development, signed out and signed in | all three | yes | yes | 1 each: `connect-src`, `ws://localhost:24678` (Vite's HMR socket) |

- **No `'unsafe-eval'` is needed for these pages under Vite's development server.** No `script-src` violation appeared in any engine.
- The development violation was Vite's HMR websocket on its own port, blocked by `connect-src 'self'`. Each engine said so (Chromium: `Connecting to 'ws://localhost:24678/?token=…' violates … "connect-src 'self'"`), and Vite logged `failed to connect to websocket`.
- In development, all three engines also logged a hydration mismatch on `<Links>`; that is check 13.
- Chromium's first development load also hit Vite's `504 (Outdated Optimize Dep)` while Vite optimised its dependencies; the page then reloaded. That is Vite's first start, not auth.

**Verdict: holds as designed.** Headers set after `next()` are on the streamed response, every script carries the nonce, and production has no CSP report. In development, the policy blocks Vite's HMR websocket: the design did not expect that.

## 1. Document handshake

**Steps.** Production, three engines. Sign in on `/public`, drop the session cookie, then `page.goto("/protected")`.

**What was seen.** The same in every engine:

```
page 307: 307 /protected location=http://localhost:3010/auth/handshake?redirect=%2Fprotected cache-control=private, no-store vary=Cookie csp=present
SUMMARY chromium: pageRedirects=1 handshakes=1 ["/auth/handshake?redirect=%2Fprotected"] refreshRotated=true markerInAddress=false tokenAfter=200 | url=http://localhost:3010/protected | PROTECTED as Ada Spike | layout: signed-in | client: signed in
```

Playwright's WebKit reported the 307 without its `Content-Security-Policy` header (`csp=absent`), while Chromium and Firefox reported it present. curl read the middleware's 307 straight from the server (on check 5's build, with a uat cookie in the right form) with `Cache-Control: private, no-store`, `Vary: Cookie` and the policy all present. So it is how WebKit reports a redirect's headers, not what the server sent.

**Verdict: holds as designed,** in all three engines.

## 4. A fetcher load after expiry

**Steps.** Production, three engines. Sign in on `/protected`, drop the session cookie, then press one of two buttons. Each is a `fetcher.load` of a resource route: `/fl/read` calls `readAuth` and answers `data(null, { status: 401 })`; `/fl/require` calls `requireAuth`.

**What was seen.** The same in every engine. Chromium:

```
-> GET /fl/read.data?_routes=routes%2Ffl-read
<- 401 GET /fl/read.data?_routes=routes%2Ffl-read
SUMMARY chromium readAuth: documents=0 sameDocument=true

-> GET /fl/require.data?_routes=routes%2Ffl-require
<- 202 GET /fl/require.data?_routes=routes%2Ffl-require x-remix-reload-document
-> GET /auth/handshake?redirect=%2Ffl%2Frequire [document]
<- 307 GET /auth/handshake?redirect=%2Ffl%2Frequire location=/fl/require?evo_hs=1
-> GET /fl/require?evo_hs=1 [document]
<- 200 GET /fl/require?evo_hs=1
SUMMARY chromium requireAuth: handshakes=["/auth/handshake?redirect=%2Ffl%2Frequire"] refreshRotated=true finalUrl=http://localhost:3010/fl/require?evo_hs=1 body="{\"ok\":true,\"name\":\"Ada Spike\"}"
```

- `readAuth`: 401, no reload, the same document.
- `requireAuth`: one handshake and one rotation, as designed. But `requireAuth` builds the way back from its own `url`, the fetcher's target. So the browser ended on `/fl/require?evo_hs=1` showing the resource route's JSON, with the marker still in the address because no provider mounts there. The person was on `/protected`.

**Verdict: holds, with a difference the design did not expect.** F3 says a `requireAuth` loader answers an expired token "with a full reload through the handshake, whatever asked for it". The reload happens, but it reloads the fetcher's URL, not the page. For a resource route that is a raw JSON page. Only resource routes were tried; a `fetcher.load` of another page's route was not.

## 5. Basename

**Steps.** The same app built with `basename: "/app"`; `publicUrl` `http://localhost:3010/app/auth`, `basePath` `/app/auth`, `signInUrl` `/app/sign-in`, `afterSignOutUrl` `/app/bye`. Checks 1 and 2's drivers ran under `/app` in three engines.

**First run, as section 7 is written.** Sign-in failed in all three engines before any check could start:

```
-> GET /app/auth/github/callback?code=…&state=… [document]
<- 303 GET /app/auth/github/callback?… location=/app/app/public set-cookie=evo_session(Max-Age=299),…
<- 404 GET /app/app/public
```

The auth server's answer carries `/app/public`; the browser received `/app/app/public`. React Router's `normalizeRelativeRoutingRedirectResponse` (`router.js:2709-2718`) rewrites a relative `Location` in any redirect Response that a loader or action returns, adding the basename. The `/auth/*` route's loader and action return the relay's responses, and core's `Location` values are relative paths that already include the basename. F5 makes `requireAuth`'s redirects absolute, but not the relay's. The same rewrite would hit the handshake's 307 back (`/app/protected?evo_hs=1`).

**Second run**, with the spike's `authRoute` turning a relative `Location` into an absolute one on `publicUrl`'s origin:

```
page 307: 307 /app/protected location=http://localhost:3010/app/auth/handshake?redirect=%2Fapp%2Fprotected cache-control=private, no-store vary=Cookie csp=present
SUMMARY chromium prefix /app: pageRedirects=1 handshakes=1 ["/app/auth/handshake?redirect=%2Fapp%2Fprotected"] refreshRotated=true tokenAfter=200 | url=http://localhost:3010/app/protected | client: signed in
SUMMARY chromium /protected: handshakes=1 redirect=["/app/protected"] data=["/app/protected.data"]
SUMMARY chromium /deep/page/: handshakes=1 redirect=["/app/deep/page/"] data=["/app/deep/page/_.data"]
SUMMARY chromium /: handshakes=1 redirect=["/app"] data=["/app.data"]
```

Firefox and WebKit printed the same. Each path reached `/app/auth/handshake` exactly once. The basename's root is `/app` with no trailing slash, and its data request is `/app.data`.

**Verdict: holds, with a difference the design did not expect.** `requireAuth`'s absolute redirects and the middleware's 307 work under a basename. The `/auth/*` route must also make its `Location` absolute, or sign-in and the handshake break under any basename.

## 7. 404 and 405 pages

**Steps.** Production. curl `GET /nope` and a document `POST /public` (a route with no action), then check the headers and scripts. Then each engine loaded the 404 and submitted a real form POST to `/public`, signed out and signed in.

**What was seen:**

```
== GET /nope
status: HTTP/1.1 404 Not Found
cache-control: private, no-store | vary: Cookie
content-security-policy: default-src 'self'; script-src 'self' 'nonce-<nonce>'; …
scripts in the bytes: 8; with this response's nonce: 8; without: 0
== POST /public
status: HTTP/1.1 405 Method Not Allowed
cache-control: private, no-store | vary: Cookie
scripts in the bytes: 8; with this response's nonce: 8; without: 0
```

| Engine | Page | Signed out | Signed in |
|---|---|---|---|
| all three | 404 | `layout: no loader data`, `client: signed out`, hydrated, 0 CSP violations | `layout: no loader data`, `client: signed in` |
| all three | 405 | the same | the same |

- On the 404 the middleware never ran: the server logged `documentSetup: no nonce in the context; made one and the page headers`.
- **On the 405 the middleware did run** (`middleware POST raw=/public … -> signed-out`), and `entry.server` used its nonce. F7 lists the 405 beside the 404 as having no nonce; only the 404 is like that.
- Signed in, the provider started from the signed-out initial state and its start-up refresh signed it in.
- The console errors were the browser's own `Failed to load resource` lines for the 404 and 405 statuses. Some runs also logged `Failed to fetch manifest patches` (four lines) and two page errors naming `/__manifest`, React Router's route discovery. They were not looked into.

**Verdict: holds as designed,** in all three engines. The 405 carries the middleware's nonce, not one from `documentSetup`.

## 8. Client address on Express

**Steps.** For production and then development: `POST /auth/token` and `GET /api/echo` with no `X-Forwarded-For`, one forged address, and a forged list. The relay's `clientAddress` logs what it was given.

**What was seen.** The same in both modes:

```
forged=[none] /auth/token -> 401 | clientAddress POST /auth/token -> "127.0.0.1" (x-forwarded-for=null) | /api/echo -> {"clientAddress":"127.0.0.1","xForwardedFor":null}
forged=[203.0.113.9] /auth/token -> 401 | clientAddress POST /auth/token -> "127.0.0.1" (x-forwarded-for="203.0.113.9") | /api/echo -> {"clientAddress":"127.0.0.1","xForwardedFor":"203.0.113.9"}
forged=[203.0.113.9, 198.51.100.7] /auth/token -> 401 | clientAddress POST /auth/token -> "127.0.0.1" | /api/echo -> {"clientAddress":"127.0.0.1",…}
```

`clientAddressContext`, set in `server.ts` and read in the build, was the same key in production and in development (with `--conditions=development`). Sign-in through the fake GitHub worked on both servers.

**Verdict: holds as designed.**

## 9. HTTPS proxy

**Steps.** nginx on `127.0.0.1:8443` with a self-signed certificate, in front of Express. It sets `Host` and `X-Forwarded-Host` to `$host:$server_port` and `X-Forwarded-Proto` to `https`, and overwrites `X-Forwarded-For` with `$remote_addr`. The app was built for `https://localhost:8443`. First run: `trust proxy` set to `127.0.0.1`, the client address taken from `X-Forwarded-For`. Second run: `trust proxy` off, the address from the socket. Each engine signed in, saved through the fetcher (an app action), sent `POST /auth/token` and signed out.

**What was seen.** The same in all three engines:

```
SUMMARY check9 chromium trust: {"action":["200"],"saveResult":"{\"ok\":true,\"saved\":\"through-nginx\",\"by\":\"Ada Spike\"}","token":200,"signOut":["200"],"landed":"https://localhost:8443/bye"}
SUMMARY check9 chromium off: {"action":["400"],"saveResult":"(no #save-result)","heading":"ERROR error","token":200,"signOut":["200"],"landed":"https://localhost:8443/bye"}
```

With `trust proxy` bounded, curl with a forged `X-Forwarded-For: 203.0.113.9` gave `clientAddress … -> "127.0.0.1"`, and `/api/echo` showed `"url":"https://localhost:8443/api/echo"`. With it off, `/api/echo` showed `"url":"http://localhost:8443/api/echo"`. React Router's own check (`lib/actions.js:12-29`) compares the whole origin, so `Origin: https://localhost:8443` against an `http` request URL fails.

- With `trust proxy` off, the app action's 400 replaced the page with the root error boundary.
- The `/auth/*` POSTs still answered 200, because core's origin rule reads the `Origin` header against `allowedOrigins`, not the request URL.

**Verdict: holds as designed,** in all three engines.

## 10. Back after a sign-out in another tab

**Steps.** Production, three engines, as in the Next.js spike. Tab B signs in on `/protected` and follows the Other link (a client-side navigation). Tab A opens `/protected`. Tab B is either hidden (by overriding `document.visibilityState`, since headless engines keep it visible) or left visible. A clicks Sign out. B is pressed Back three times, then A once. The heading is sampled every 15 ms for 2.5 s after each Back. Every document logs `pageshow` with `persisted`.

**What was seen:**

| Engine | Tab B | `AuthRefresh` in B | B's requests | Signed-in heading after the sign-out | `persisted=true` |
|---|---|---|---|---|---|
| all three | hidden | `signed-out while hidden -> reload` | `GET /other [document]`, then `GET /sign-in?redirect=%2Fother [document]` | none | 0 |
| all three | visible | `signed-out while visible -> revalidate()` | `GET /other.data`, then `GET /sign-in.data?redirect=%2Fother` | none | 0 |

- Tab A landed on `/bye` every time. A's Back showed `BYE` and then `SIGN-IN`; Chromium showed only `SIGN-IN`.
- In the visible case, each of B's three Backs stayed on `/sign-in?redirect=%2Fother`: every Back reached a protected loader, which sent it to sign-in again. In the hidden case, B's third Back left the site (`about:blank`) in Chromium and WebKit.

**Verdict: holds as designed.** Firefox's and WebKit's back-forward cache under Playwright was not established, as in the Next.js spike.

## 11. Hidden and visible tab

**Headless half:** check 10's runs. With the visibility overridden, B reloaded; left visible, it revalidated; the same in all three engines.

**Hand-run half**, by review 19 section 16 R2's method. A browser was launched with fleet-vm's `do launch`, not by Playwright, on the container's desktop. B was signed in through the sign-in card on `/protected?log=1`, which turns on an on-page log kept in that tab's `sessionStorage`. Ctrl+T opened a second tab, A, on `/protected`, which sent B to the background. A's Sign out button was clicked, then B was brought back by its tab. Tab B's log, as shown on screen:

Chromium 156:

```
13:03:20.151 load /protected?log=1 visibilityState=visible
13:03:36.054 visibilitychange -> hidden
13:03:52.663 [spike] AuthRefresh signed-out while hidden -> reload (visibilityState=hidden)
13:03:52.711 load /sign-in?redirect=%2Fprotected%3Flog%3D1 visibilityState=hidden
13:04:10.200 visibilitychange -> visible
```

Firefox 160:

```
13:05:18.390 load /protected?log=1 visibilityState=visible
13:05:35.373 visibilitychange -> hidden
13:05:55.198 [spike] AuthRefresh signed-out while hidden -> reload (visibilityState=hidden)
13:05:55.269 load /sign-in?redirect=%2Fprotected%3Flog%3D1 visibilityState=hidden
13:06:15.637 visibilitychange -> visible
```

Brought back, B showed the sign-in page signed out in both. Tab A's own log in Firefox showed `AuthRefresh signed-out while signingOut -> nothing`, then `/bye`. Screenshots are in `temp/spike-react-router/evidence/`. Times are UK time (GMT).

**Verdict: holds as designed** in Chromium and Firefox with a real background tab. WebKit is not proven by hand: the container has no WebKit browser to launch by hand.

## 12. Leaving

**Steps.** Production, three engines. Sign out on `/protected`, which renders `RedirectToSignIn`. Then delete the account on `/profile`, a `requireAuth` page rendering `UserProfile`.

**What was seen.** The same in every engine:

```
SUMMARY chromium sign-out: landed=/bye expected=/bye ok=true documents=["/bye"] spike=["[spike] AuthRefresh signed-out while signingOut -> nothing"]
SUMMARY chromium delete: landed=/bye expected=/bye ok=true delete=<- 200 POST /auth/account/delete documents=["/bye"] spike=["[spike] AuthRefresh signed-out while signingOut -> nothing"]
```

- The first "Delete my account" press answered 403 `reverification_required`, and `UserProfile` confirmed identity through the fake GitHub. It returned to `/profile?evo_reverified=…`, where the dialog asked once more. The measured press is that second one, answered 200.
- WebKit landed on `afterSignOutUrl` in both cases.

**Verdict: holds as designed,** in all three engines.

## 13. Hydration warning

**Steps.** `/public`, `/stream` and `/sign-in` in each engine, production and development. Every console error and warning printed in full; the `<link>` tags compared as served and as hydrated.

**What was seen:**

| Mode | Engines | Hydration warning |
|---|---|---|
| Production | all three | none |
| Development | all three | one per page |

The development warning, from Chromium:

```
A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. …
  <Links>
    <link
      data-react-router-critical-css=""
      rel="stylesheet"
      href="/@react-router/critical.css?pathname=/public"
+     nonce={undefined}
```

The server rendered the development-only critical-CSS `<link>` with the nonce, and the client rendered it with none. In production no engine printed a hydration warning; Firefox's only production line was its own `The execution of microtasks on this page was reordered` warning.

**Verdict: #15603's warning appears in development in all three engines, not in production.** It is a console line; the page hydrated and worked.

## What the design did not expect

1. **`export const { loader, action } = evo.authRoute` fails the 8.5.1 build** (section 7, "The developer's files"):

   ```
   [plugin react-router:route-exports] /home/vm/spike/app/app/routes/auth.ts
   Error: Cannot remove destructured export "loader"
   ```

   Two plain exports build: `export const loader = evo.authRoute.loader; export const action = evo.authRoute.action;`.
2. **The development server needs Node started with `--conditions=development`.** Without it, every page answered 500 with `Error: useRevalidator must be used within a data router` from `AuthRefresh`.
   - `react-router`'s exports send the `development` condition to `dist/development/index.js` and the default to `dist/production/index.js`. The reading: Vite's server render loads the app's copy with the first, while Node's own import of the installed package, which calls `useRevalidator`, gets the second, so the hook looks for a router in a different copy.
   - The probe that tested it: with `node --conditions=development server.ts --dev`, the same page rendered and the error count in the log was 0.
   - Putting the package in Vite's `ssr.noExternal` would not do instead: `server.ts` would then hold a different `clientAddressContext` from the app's. That is a reading, not measured.
   - The guide and the example's `pnpm dev` need the flag.
3. **The `/auth/*` route must make its redirects absolute** under a basename (check 5). React Router adds the basename to any relative `Location` a loader or action returns.
4. **A `requireAuth` fetcher load returns to the fetcher's URL** (check 4). With a resource route, the person lands on its JSON.
5. **The development policy blocks Vite's HMR websocket** (`connect-src 'self'` against `ws://localhost:24678`) in all three engines. Development pages work, but live reload does not connect.
6. **The 405 runs the middleware** (check 7), so its nonce and headers come from the middleware, not `documentSetup`.
7. Two gaps the spike had to fill:
   - `createEvoAuth`'s members give the app no way in for `pagePolicy`'s switches. The spike added a `policy` option, `{ inlineStyles: import.meta.env.DEV }`, in `app/lib/auth.server.ts`.
   - With no loader data, the root `Layout` still needs `publicConfig` for `AuthProvider`. The spike imported the config module, which holds no secret, into the browser bundle and called `publicConfig` there. That puts core in the root chunk (root chunk 124.77 kB).
8. **The middleware does receive the normalised `url`** (`DataFunctionArgs`, `lib/router/utils.d.ts:178-196`), as F1 needs. That type's own comment warns that `url.pathname` keeps the request's percent-encoding (`/%61dmin.data` gives `/%61dmin`). The middleware's `{basePath}/*` skip is a literal prefix test on it. An encoded path was not tried.

## What was not checked

- **WebKit by hand** for check 11: the container has no WebKit browser to launch outside Playwright.
- **Which engines and modes ran:**
  - Checks 1, 4, 5, 7, 9, 10 and 12 ran on the production build only.
  - Checks 2 and 3 also ran on the development server, in Chromium only.
  - Checks 6, 8 and 13 ran in both modes.
- **A `fetcher.load` of a page's own route** (rather than a resource route) after expiry.
- **Expiry racing the provider's refresh.** Expiry was made by dropping the session cookie, so the provider's token in memory was still good.
- **Whether Playwright's Firefox and WebKit keep a back-forward cache.**
- **Vite HMR in use:** no file was edited while the development server ran.
- **Type checking:** the app's TypeScript was not type-checked, and `react-router typegen` was not run.
- **Real deployments:** no public host, HTTP/2 or real certificate behind nginx.
- **The Convex example.**
- **An encoded path under `{basePath}`** (point 8 above).
