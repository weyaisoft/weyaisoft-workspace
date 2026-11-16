# Next.js spike: five behaviours of Next.js 16.4.6 that review 19 rests on

Run on 2026-11-16 by a spike agent, in its own worktree at main `ed5d1bd0`, inside a Linux container (Ubuntu 24.04) on the Ubuntu server. Everything was installed and run in that container; nothing ran on the Windows PC. The throwaway code was under `temp/spike-nextjs/` and is not committed; a copy of its source (no `node_modules`, no `.next`) is in the main checkout's `temp/spike-nextjs/` for whoever builds the package. The keys and secrets were made by the scripts in the container, used only there and deleted with it. This page records what the scripts printed.

It answers the five first checks of `.design/evo-auth-spec-review-19.md` section 12, plus three side notes.

**Verdict: all five hold on 16.4.6.** Check 1 holds, but not as a full navigation: Next's client follows `redirect()` to the handshake as a fetch, which follows the handshake's 307 back. Check 4 holds for Back in every engine. One thing the design did not expect: in WebKit, `AuthRefresh` in the tab that clicked Sign out takes that tab to the sign-in page rather than `afterSignOutUrl`.

## Versions

| Item | Version |
|---|---|
| node | v26.3.0 |
| pnpm | 10.16.0 |
| next | 16.4.6, with `@next/env` 16.4.6 and `@next/swc-linux-x64-gnu` 16.4.6, from npm |
| react, react-dom | 19.3.1 |
| server-only | 0.0.1 |
| `@evo-auth/core`, `@evo-auth/react`, `@evo-auth/server` | 0.1.0, built from `ed5d1bd0` (`tsc -b` of the three packages) |
| playwright | 1.65.0: Chromium 158.0.8127.18, Firefox 159.0, WebKit 27.2, all headless |

## The setup

- **The auth side:** `evo-auth-server start` with SQLite on `127.0.0.1:3011`, and a copy of `packages/core/test-support/fake-github.ts` on `127.0.0.1:3012` as the only provider (`githubForTesting`).
- **The config:** the app at `http://localhost:3010` with `/auth` as the base path and `cookies.devMode`. `accessToken.lifetimeSeconds: 60` (the minimum), so the session cookie's Max-Age is 59 s.
- **The app:** a bare Next 16.4.6 App Router app, written in JavaScript rather than TypeScript, with:
  - `proxy.js`: page headers; the handshake 307 for document GETs; a nonce policy on the request and the response; `x-nonce` and `x-evo-url` (the proxy's `request.url`) on the request; the matcher literal from section 12 point 6, with the prefetch `missing` clause from section 4.
  - `app/auth/[...path]/route.js`: `createAuthProxy` for every method, with `export const runtime = "nodejs"` and `export const dynamic = "force-dynamic"`. Its `clientAddress` returns the whole `x-forwarded-for` header, unsplit (point 1's custom-server recipe), and logs it.
  - `lib/auth.js`, which imports `server-only`:
    - `getAuth()` is wrapped in `cache` and builds its request from `headers()` (points 2 and 12).
    - `requireAuth()` redirects to the handshake when `getAuth` says so. When the page reads signed out, it checks the `evo_uat` cookie itself: if the uat is live, the request is no prefetch and no document request, and it carries no `evo_hs=1`, it calls `redirect("/auth/handshake?redirect=<path>")`. That is point 3's `handshakeLocation`, done in the spike because core does not have it yet. Otherwise it redirects to `/sign-in?redirect=…`.
  - A root layout that renders `AuthProvider initialState={auth}`, `AuthRefresh`, `SignedIn`, `SignedOut` and `SignOutButton`, with three `next/link` links: Home, Protected and Other.
  - `/protected` and `/other`: each calls `requireAuth()` and prints the user and the time it was rendered.
  - `/sign-in`: renders `SignIn`.
  - `/api/echo`: a route handler that returns the forwarding headers it sees.
- **The client entry:** a local package, `spike-client`, installed into `node_modules` like any dependency. Its `client.js` starts with `"use client"` and holds:
  - named re-exports of the 16 components and 7 hooks in section 12's list, from `@evo-auth/react`;
  - `AuthRefresh`, written to point 5: on `identityChanged`, `reload()`; on a move to signed out, `reload()` when `document.visibilityState` is `hidden`, otherwise `router.refresh()`.
- **The custom server** (`custom-server.mjs`): `next({ dev, hostname, port })`, then `req.headers["x-forwarded-for"] = req.socket.remoteAddress` before `getRequestHandler()`.
- **The drivers:** Playwright scripts that log every request, response, `Set-Cookie` name and Max-Age, console line and main-frame navigation. Cookie values are logged only as an 8-character hash, so a changed value shows without being printed.

## 1. The handshake during a client-side navigation

**Steps.** Production build, `next start`.

1. Sign in through the sign-in card and the fake GitHub, ending on `/`.
2. Pause the page's clock (`page.clock.pauseAt`), so the provider's background refresh cannot run.
3. Wait 66 s of real time: past the token's 60 s life and the session cookie's Max-Age.
4. Click the Protected link.
5. After the page settles, `POST /auth/token` once from the page, to show the rotated refresh token still works.

**What was seen.** It was the same in Chromium, Firefox and WebKit. Chromium:

```
 1.0  cookies before wait: evo_refresh#1271776f evo_session#00904dc7 evo_uat#7d771216
66.9  cookies after wait:  evo_refresh#1271776f evo_uat#7d771216
66.9  -> GET /protected?_rsc=…  rsc=1
66.9  <- 200 /protected?_rsc=…                       (the redirect travels inside the RSC payload)
66.9  -> GET /auth/handshake?redirect=%2Fprotected&_rsc=…  rsc=1
66.9  <- 307 /auth/handshake?…  location=/protected?evo_hs=1
        set-cookie=evo_session(Max-Age=59),evo_refresh(Max-Age=2591933),evo_uat(Max-Age=2591933)
66.9  -> GET /protected?evo_hs=1
66.9  <- 307 /protected?evo_hs=1  location=/protected?evo_hs=1&_rsc=…
66.9  <- 200 /protected?evo_hs=1&_rsc=…
70.0  url=/protected?evo_hs=1 | PROTECTED as Ada Spike | layout: signed-in | client: signed in
70.0  cookies after click: evo_refresh#0c4edad8 evo_session#5a12df49 evo_uat#7d771216
70.0  POST /auth/token after the handshake -> 200
```

The server's log for the click:

```
proxy GET /protected … rsc=null next-url=/ sec-fetch-dest=empty
getAuth /protected rsc=null dest=empty -> signed-out
requireAuth signed-out with live uat -> redirect(/auth/handshake?redirect=%2Fprotected)
clientAddress /auth/handshake x-forwarded-for="127.0.0.1"
getAuth /protected?evo_hs=1 … -> signed-in
```

- **Not a full navigation.** Next's client turned the server's `redirect()` into an RSC fetch of the route handler, carrying `rsc: 1` and an `_rsc` query. The fetch followed the handshake's 307. The browser applied the cookies from that 307: the session cookie was back, and the refresh cookie had a new value.
  - Next answered the return to `/protected?evo_hs=1` with its own 307 to add `_rsc` (Firefox and WebKit sent `rsc: 1` on that request; Chromium did not), then the payload. No document was loaded.
  - The page rendered signed in, with the provider signed in, at `/protected?evo_hs=1`. The loop-guard marker stays in the address bar.
- **Exactly one handshake in production.** One request to `/auth/handshake` per engine, so one rotation. The refresh cookie changed once at the click and once more at the follow-up `/auth/token`, which answered 200, not a reuse refusal. `evo_uat` kept its value.
- **The same on the custom server's production build** (Chromium): one handshake, then the page signed in, and `/auth/token` answered 200.
- **Twice under `next dev`** (Chromium, Turbopack): two `GET /auth/handshake` within the same tenth of a second, both answered 307 with fresh cookies.
  - The auth side's events for that run were `sign_in`, then `refresh_grace_reuse`. The session was not revoked, the page rendered signed in, and `/auth/token` answered 200 afterwards.
  - Production never sent the second request.
- **A WebKit quirk:** `context.cookies()` still listed `evo_session` after its Max-Age had passed. The server read the request as signed out all the same (the token had expired), and the handshake ran.

**Verdict: holds as designed.** One rotation, no reuse refusal, and the person lands on the page signed in, in all three engines. It is a client-side fetch through the 307, not a full navigation. For the author:

- the marker `?evo_hs=1` stays in the address bar after a client-side handshake;
- the handshake route handler receives the `_rsc` query and an `rsc: 1` header, and ignores both;
- `next dev` sends the handshake request twice, and only core's grace window keeps that from being a reuse.

## 2. The client address

**The installed line.** `node_modules/next/dist/server/base-server.js` line 604, in Next 16.4.6:

```
req.headers['x-forwarded-for'] ??= originalRequest == null ? void 0 : (_originalRequest_socket1 = originalRequest.socket) == null ? void 0 : _originalRequest_socket1.remoteAddress;
```

The three lines above it fill `x-forwarded-host`, `x-forwarded-port` and `x-forwarded-proto` the same way, with `??=`. A value the client sent is kept, as the reviewer read on canary.

**Steps.** `curl` with a forged `X-Forwarded-For`, against `/api/echo` (a route handler) and `POST /auth/token` (the auth mount, whose `clientAddress` logs what it read). Then a browser sign-in and a link to the protected page in Chromium.

| Server | Forged header | `/api/echo` sees | `clientAddress` read | `/auth/token` |
|---|---|---|---|---|
| bare `next start` | `203.0.113.9` | `203.0.113.9` | `"203.0.113.9"` | 401 (relayed) |
| bare `next start` | `203.0.113.9, 198.51.100.7` | the same list | the same list | 403 (core's proxy refuses an address that is not one IP literal) |
| bare `next start` | none | `127.0.0.1` | `"127.0.0.1"` | 401 |
| custom server, production | either forged value, or none | `127.0.0.1` | `"127.0.0.1"` | 401 |
| custom server, `dev: true` | either forged value, or none | `127.0.0.1` | `"127.0.0.1"` | 401 |

- On the custom server, the proxy file ran on every page request. The `/auth/*` route handler and `/api/echo` both answered.
- Sign-in through the fake GitHub worked, and so did the link to the protected page, on the Turbopack build, on the webpack build and in dev mode.

**Verdict: holds as designed.** The custom server runs on 16.4.6 with the App Router, the proxy file and route handlers, and a forged `X-Forwarded-For` does not reach a route handler or the address the auth side is given. Under bare `next start`, a forged single address does reach it and is accepted as the client's address.

## 3. The client entry

**Steps.** For each way of running the app below:

1. Sign in through the `SignIn` card, rendered by a server page under the server layout's `AuthProvider` from `spike-client/client`. The driver waits until React has attached its handlers to the card's button before clicking it, so the card has hydrated.
2. Follow the Protected link.
3. Count console errors, page errors and CSP reports.

| How it ran | Build | Render, hydrate, sign in, link | Console errors |
|---|---|---|---|
| `next dev` (Turbopack) | n/a | works | none |
| `next dev --webpack` | n/a | works | none |
| `next build`, then `next start` | Turbopack, no warning | works | none |
| `next build --webpack`, then `next start` | webpack, no warning | works | none |
| custom server, production | each of the two builds | works | none |
| custom server, `dev: true` | Turbopack | works | none |

**Verdict: holds as designed.** A `"use client"` module in an installed package, re-exporting named components and hooks from `@evo-auth/react`, which has no directive, builds and renders `AuthProvider` from a server layout under Turbopack and webpack, in dev and in a production build. `export *` was not tried.

## 4. Back after a sign-out in another tab

**Steps.** Production build, `next start`, a fresh auth database.

1. Tab B signs in to `/protected` and then follows the Other link: a client-side navigation, so B's history ends `/protected`, `/other`.
2. Tab A opens `/protected` in the same context.
3. Hidden case: tab B is made hidden. Visible case: both tabs stay visible.
4. A clicks Sign out.
5. B is shown and pressed Back three times. A is then pressed Back once.
6. After each Back, the page's heading is sampled every 15 ms for 2.5 s, so a signed-in page shown for even a moment would appear in the list.
7. A script in each document logs `pageshow` with `persisted`, and gives each document an id, so a restore from the back-forward cache and a new document can be told apart.

**Hidden tab.** In headless mode none of the three engines reported tab B as hidden when tab A was brought to the front. So the spike made B hidden by overriding `document.visibilityState` in B's page and firing `visibilitychange`; a real background tab was not exercised.

- At sign-out B logged `AuthRefresh signed-out while hidden -> reload`.
- B's reload asked for `/other` as a document, got 307 to `/sign-in?redirect=%2Fother`, and showed the sign-in page.
- Shown, then Back:
  - Back #1 loaded `/protected` as a new document, which answered 307 to the sign-in page.
  - Back #2 loaded the first sign-in page.
  - The headings seen in order were only `SIGN-IN`.
- The same in all three engines.

**Visible tab.**

- At sign-out B logged `AuthRefresh signed-out while visible -> router.refresh()`.
- The refresh fetched `/other` as RSC, and the server redirected it client-side to `/sign-in?redirect=%2Fother`. It was the same document.
- Back #1: Next fetched `/protected` as RSC from the server rather than showing it from its client cache. The answer was the redirect, and B showed the sign-in page.
- The headings seen were only `SIGN-IN` in Chromium and WebKit. In Firefox they were `SIGN-IN`, then a moment with no heading, then `SIGN-IN`.

**Tab A, the one that signed out.** `signOut` called `POST /auth/signout` (200; it cleared the session and refresh cookies and rewrote the uat cookie) and then `location.assign("/")`. `AuthRefresh` in A also saw the move to signed out while visible and called `router.refresh()`.

- **Chromium and Firefox:** the assign won, and A showed `/` signed out. Back from A loaded `/protected` as a new document and was redirected to the sign-in page. Nothing signed in was shown; Firefox's samples were `HOME`, then `SIGN-IN`.
- **WebKit, in both cases:**
  - Three RSC fetches failed with page errors (`…?_rsc=… due to access control checks`), and Next then loaded `/protected` as a document. That answered 307 to the sign-in page, so A ended on `/sign-in?redirect=%2Fprotected`, not on `afterSignOutUrl`.
  - Back from A went to `about:blank`.

**Back-forward cache.**

- No `pageshow` with `persisted=true` appeared in any run.
- Playwright starts Chromium with `--disable-back-forward-cache`. The Chromium runs were repeated with that switch removed, on the full Chromium build's new headless mode: nothing was restored, and every Back that left the document asked the server again.
- For Firefox and WebKit, Playwright's own settings were left as they are. The spike did not establish whether their back-forward cache is active under Playwright.

**Verdict: holds as designed.** The hidden tab reloads, the visible tab refreshes, and in no engine did Back show a signed-in page, from Next's client cache or the browser's back-forward cache. For the author:

- In WebKit, `router.refresh()` in the tab that clicked Sign out takes it to the sign-in page instead of `afterSignOutUrl`. The `reload()` race that point 5 avoided happens here with `router.refresh()`.
- The hidden case was run with a simulated hidden state, not a real background tab.

## 5. `server-only` in the proxy's import chain

**Steps.** `proxy.js` imports `lib/auth.js`, which imports `server-only` on its first line. Build with `next build` and `next build --webpack`, and run each.

**What was seen.**

- Both builds succeeded with no warning, and listed `ƒ Proxy (Middleware)`.
- The proxy ran on every matched request in every mode: its log line appears for each page request.
- As a check that the marker was live: a temporary client page that imported `server-only` failed `next build` with `You're importing a module that depends on "server-only" into a React Client Component module`. The page was then removed.

**Verdict: holds as designed.**

## Side notes

**The proxy and the RSC and prefetch headers.** The browser sent `rsc: 1` on navigations and `next-router-prefetch: 1` on Link prefetches.

- With the design's matcher (`missing` the two prefetch headers), no prefetch reached the proxy: the browser prefetched each page's links, and the proxy logged none of those requests.
- With the `missing` clause removed, the proxy ran on prefetches and navigations alike. It saw `rsc`, `next-router-prefetch` and `next-router-state-tree` as absent, and `request.nextUrl.search` without `_rsc`. `next-url` was present, and `sec-fetch-dest` was `empty`.
- So the proxy cannot tell a prefetch from a navigation by those headers, but the matcher's `missing` condition does see the prefetch header and keeps prefetches out.
- `headers()` in a page also showed `rsc` as absent.
- `x-evo-url`, taken from the proxy's `request.url`, carried no `_rsc`, so the handshake's way back was the plain path.

**The nonce.**

- On `/protected` from the Turbopack build, all 20 `<script>` tags carried the nonce named in that response's `Content-Security-Policy`.
- In every other mode the scripts carried one nonce value and the policy named a nonce.
- In every mode the pages hydrated with no CSP report in the console. The production policy had no `'unsafe-inline'` or `'unsafe-eval'`; dev added `'unsafe-eval'` for scripts and `'unsafe-inline'` for styles.

**`runtime = "nodejs"` and `dynamic = "force-dynamic"` on the auth route handler.** Both were accepted:

- both builds succeeded, and their logs held no warning;
- the route was listed as `ƒ /auth/[...path]`;
- the handler served sign-in, the handshake, `/auth/token` and sign-out.

## What was not checked

- **A real background tab** for check 4's hidden case: headless engines kept the background tab visible, so it was simulated (above).
- **Whether Playwright's Firefox and WebKit have a back-forward cache switched on.**
- **Expiry without a paused page clock.** Check 1's expiry was real (66 s past a 60 s token), but the page's clock was paused so the provider's own refresh could not run. A click racing the provider's refresh was not tried.
- **Where check 1 ran:**
  - Firefox and WebKit ran it on `next start` only;
  - the custom server and `next dev` ran it in Chromium only.
- **`export *`** in the client entry (point 9).
- **TypeScript.** The scratch app was JavaScript, so `next build`'s TypeScript step had nothing to check.
- **A real reverse proxy and hosted platforms:** neither was tried, nor the guide's first recipe (an edge-overwritten header).
- **Outside the five:** server actions (`requireAuthForAction`, `useFreshSession`) and Next's error masking for actions; Partial Prerendering; the Edge runtime.
