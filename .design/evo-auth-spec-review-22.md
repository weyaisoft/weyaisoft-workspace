# Evo Auth spec: review 22 (2026-11-16)

The spec author's design for the second half of gap 8 of stage 2 of `.design/competitor-gap-list.md`: React Router support in framework mode, as a new package, `@evo-auth/react-router`. The lead asked for it once Next.js step 1 (review 19) was built. It is simpler than Next.js in two places. A loader receives the real request, so nothing has to be rebuilt from headers. And React Router has a documented redirect that forces a full document load, so an expired token on a client-side navigation goes through the same document handshake as a first page load. Three pieces the Next.js package holds move into core and `@evo-auth/react`, so both framework packages wrap them; the Next.js package changes only its imports. A spike of 14 checks comes before any build. Nothing is built yet; the design is put to a design attack first.

**What the author read:** React Router's own docs, version 8.5.1 (middleware, upgrading from v7, `redirectDocument`, revalidation, custom fetch and the adapter page); two maintainer threads on GitHub about the client address; the Next.js package on `t3/nextjs-step-1`. Nothing about this project was sent to any search.

**Each statement about React Router is marked:**

- **[doc]**: its documentation, or a maintainer's answer on its GitHub;
- **[assumed]**: a reading that one of the spike checks in section 3 settles.

Nothing in this review is measured yet.

## 1. The package

**Name:** `@evo-auth/react-router`.

**Peers:**

- `react-router ^8.5` (current docs 8.5.1);
- `react ^19.2.7`, which v8 requires [doc];
- `@evo-auth/core` and `@evo-auth/react` at the workspace's version line.

The example runs Node 26.3, because of the server package; React Router itself needs Node 22.22 or newer [doc]. Vite 7 is required by React Router v8 [doc]. The package has no runtime dependency of its own.

**Supported:** React Router 8.5 and later, framework mode with server rendering, Node adapter.

**Entry `.` (server):** `createEvoAuth(config, { target, secrets? })` returns:

| Member | What it is |
|---|---|
| `middleware` | For the root route's `middleware` export (detail in section 2) |
| `authContext` | The `createContext` key loaders read the state from: `context.get(evo.authContext)` |
| `authRoute` | `{ loader, action }` for a splat route at `{basePath}/*`, both mounting `createAuthProxy` |
| `requireAuth(args)` | Takes the loader's `{ request, url, context }` |
| `requireAuthForAction(args)` | Returns `{ ok: true, auth }` or `{ ok: false, error: "unauthenticated" }`, as in review 19 section 12 Q4 |
| `nonce(context)` | The request's nonce, for `entry.server` |
| `clientAddressContext` | The context key the app's server fills with the socket address |

What the root `middleware` does:

- skips `{basePath}/*` untouched;
- sets `PAGE_HEADERS` and the nonce CSP on the response after `next()`;
- answers a document GET in the `handshake` state with the 307;
- puts the auth state and the nonce in the request's context.

**Entry `./client`:**

- `AuthRefresh`: React Router's form of the Next.js component, using `useRevalidator().revalidate()` in place of `router.refresh()`;
- `useFreshSubmit()`: a fetcher submit that refreshes once and resubmits once when the action answers `unauthenticated`.

No `"use client"` directive is needed: framework mode isn't React Server Components [doc]. Apps import components from `@evo-auth/react` directly, so `./client` re-exports nothing.

**What's shared rather than copied.** The moves land once Next.js step 1 has merged, as slice 1:

- **The CSP policy builder** (`packages/nextjs/src/server/csp.ts`) moves into `@evo-auth/core` as `pagePolicy(nonce, { development })`, beside `PAGE_HEADERS`. It's Web-standard page plumbing, and core already owns the page headers.
- **The decision `AuthRefresh` makes** (identity change: reload; signed in to signed out while `signingOut` is false: reload if hidden, refresh if visible; organisation change: refresh) moves into `@evo-auth/react` as `useAuthTransitions({ refresh })`. Each framework passes its own `refresh`.
- **The retry-once logic in `useFreshSession`** moves into `@evo-auth/react` as `useFreshRetry(run)`.
- **The cost to `@evo-auth/nextjs`:**
  - `csp.ts` is deleted, and the package imports `pagePolicy`;
  - `AuthRefresh` and `useFreshSession` become wrappers of a few lines;
  - their behaviour and public names don't change;
  - their unit tests move with the logic, and the Next.js specs are rerun.
- **What stays Next.js-only:** the request built from `next/headers`, with its placeholder origin, and the marker strip. React Router needs neither (section 2).

Confidence: 75%. What holds it down: `useFreshSubmit`'s shape (question 3).

## 2. Where each job lands

**The `/auth/*` mount.** `routes.ts` gets `route("auth/*", "routes/auth.ts")`, a resource route whose `loader` and `action` are `evo.authRoute` [doc: resource routes are routes without a default component]. The root middleware leaves `{basePath}/*` alone, as the TanStack middleware and the Next.js proxy do. The root route matches resource routes too [assumed, spike 11].

**The handshake on a document request.** Root middleware runs for every document request whether or not a route has a loader [doc]. It calls core's `getAuth` on the request and, on `handshake`, throws a 307 `Response` to the handshake's address. A thrown `Response` in middleware becomes the reply [doc].

**The handshake on a client-side navigation.** Data requests go to `/path.data` [doc].

- Middleware runs on them only when a matched route has a loader. A route with no loader makes no server request on a client-side navigation [doc]. So a protected route must have a loader, and the guide says so.
- A data request is a fetch (`Sec-Fetch-Dest: empty`), so core reads it signed out, with `handshakeLocation` set when the uat cookie names a session (review 19 section 12 Q3).
- `requireAuth(args)` then throws `redirectDocument(handshakeLocation)`. On a data request, React Router encodes the redirect and the client navigates by loading the document [doc: `redirectDocument` "will force a document reload"; data-request redirects are sent encoded, not as a 3xx].
- So the handshake runs as a plain document request: one rotation, then a 307 back. The provider mounts on that fresh page and strips the marker as it does today. The Next.js marker strip isn't needed [assumed, spike 2].
- **Data-request URLs:**
  - v8 passes the raw request, so a loader's `request.url` ends in `.data` and may carry `_routes`; the separate `url` argument is normalised [doc];
  - `requireAuth` hands core a request built on `url`, never the raw request, so the way back is the page's own path [assumed, spike 2];
  - the middleware's document 307 uses the document request, which is never a `.data` request.

**Nonce and content security policy.**

- The middleware makes a fresh nonce for each document request and puts it in the context.
- After `next()` it sets the `Content-Security-Policy` header from `pagePolicy(nonce, …)` [doc: middleware may set headers after `next()`].
- `entry.server.tsx` reads `evo.nonce(loadContext)` and passes it to `<ServerRouter nonce>` and to `renderToPipeableStream({ nonce })`. That's the pattern React Router's security guide is cited for; that page wasn't read this session.
- Whether streamed single-fetch scripts carry the nonce is a reported issue that turned out to be the browser hiding nonce values in DevTools. Only the served bytes can be trusted [doc: React Router's GitHub issue tracker]. Spike 4 checks the bytes.
- A development hydration warning, because `<HydratedRouter>` has no nonce, is reported on 8.5.1 [doc: a third-party GitHub issue, not React Router's own tracker]. The spike checks it.

**The client address.** `react-router-serve` and `react-router dev` give the app no access to the socket, and `getLoadContext` works only in a custom server [doc: maintainer answers]. So:

- the example runs a custom Node server, React Router's custom-server shape, with Vite in middleware mode for development;
- its `getLoadContext(request, client)` returns a `RouterContextProvider` with `clientAddressContext` set to the socket address. `@react-router/node`'s request listener passes the client address to `getLoadContext` [doc, a v7 API page; v8 is assumed, spike 5], and in v8 `getLoadContext` must return a `RouterContextProvider` [doc];
- `authRoute` passes it as `createAuthProxy`'s `clientAddress`.

The guide's first recipe is an edge-overwritten header, as for Next.js (review 19 section 12 Q1). Express's `trust proxy` setting is named as a client-controlled source unless it's bounded.

**Reading auth in a loader.** `context.get(evo.authContext)` returns the state the middleware already verified, so there's one verification per request [doc: middleware context reaches loaders]. `requireAuth` reads it from there, and only verifies again if the context is empty.

**Protecting an action.**

- Actions get the real POST, so core's REQ-0031 origin rule applies to it directly. No placeholder request is involved.
- `requireAuthForAction(args)` returns the value, never a redirect, as review 19 section 12 Q4 ruled.
- React Router has its own origin check on POSTs, reported to break behind a TLS-terminating proxy on 7.18 [doc: a third-party report]. Spike 10 checks how it interacts with ours, and with the `/auth/*` action's POSTs.

**What replaces `AuthRefresh`'s refresh.** `useRevalidator().revalidate()` [doc]. React Router has no client-side cache of rendered pages: in framework mode with server rendering, loaders run again after every navigation, back and forward included [doc]. So Back after a sign-out runs the protected loader, which sends the person to sign-in [assumed, spike 6].

Confidence: 70%.

## 3. The spike, before any build

On a scratch React Router 8.5 app with the server package, in a VM, in three engines unless a check says otherwise:

| # | What it decides | The check |
|---|---|---|
| 1 | Document handshake | An expired session cookie and a live uat, then a document GET of a protected page: one 307 to the handshake, one rotation, the page signed in |
| 2 | Client-side handshake | The same state, then a `<Link>` click: `redirectDocument` to the handshake makes a document load, one rotation, the page signed in, and `redirect=` is the page's path with no `.data` and no `_routes` |
| 3 | Middleware redirects on data requests | Both `redirect` and `redirectDocument` thrown from root middleware on a `.data` request reach the client and are followed as documented |
| 4 | Headers and nonce on a streamed page | A page with a deferred value (Suspense): the headers set after `next()` are on the response, and every `<script>` in the served bytes (streamed ones included) carries the nonce; no CSP report. Production and development |
| 5 | Client address | The custom server in production and development: a forged `X-Forwarded-For` doesn't reach `clientAddress`; `getLoadContext(request, client)` exists in v8 |
| 6 | Back after a sign-out in another tab | Back after a sign-out in tab A: no signed-in page in tab B, sampled every 15 ms as in the Next.js spike; record whether a `pageshow` has `persisted=true` |
| 7 | Hidden and visible tab | `useAuthTransitions` reloads a hidden tab and revalidates a visible one; one headed run with a real background tab |
| 8 | Sign-out here | Sign out on a protected page lands on `afterSignOutUrl` in WebKit too, with `RedirectToSignIn` present (review 19 section 15 A5) |
| 9 | A route with no loader | A client-side navigation to it makes no server request (as documented); a protected route without a loader is therefore unprotected on client navigation, and the guide must say so |
| 10 | React Router's own origin check | A cross-origin POST to an app action and to `/auth/*`: who refuses first, with what answer; one same-origin POST behind a header-setting proxy |
| 11 | Root middleware and resource routes | Root middleware runs on `/auth/*` resource-route requests and passes them through untouched |
| 12 | Prefetch | `<Link prefetch="intent">` data prefetches carry `Sec-Purpose` or `Purpose`, so core never offers a handshake to a prefetch |
| 13 | Nonce reaching `entry.server` | The middleware's context is the `loadContext` that `entry.server` sees |
| 14 | `useFreshSubmit` | A fetcher submit to an action after expiry: one refresh, one resubmit, success |

## 4. State-change walk

**What the integration holds:**

- the three auth cookies (unchanged);
- the request context's auth state and nonce, for one request only;
- the provider's token, the browser's back-forward cache and the HTTP cache.

React Router keeps no data cache of its own [doc]. The `PAGE_HEADERS` `no-store` header keeps pages out of the HTTP cache.

| Event | What happens |
|---|---|
| Sign-out here | `signOut()` sets `signingOut`, then `location.assign(afterSignOutUrl)`. `AuthRefresh` and `RedirectToSignIn` both do nothing while it's set. The next document load reads signed out |
| Sign-out in another tab | A broadcast. A hidden tab reloads; a visible tab revalidates, and its protected loaders send it to sign-in. Back runs loaders again |
| "Sign out everywhere" | Settles in place; `signingOut` stays false; this tab revalidates, and its protected loaders send it to sign-in (review 19 section 14 N5) |
| An expired token | The provider refreshes in the background. A document request takes the 307. A data request takes `redirectDocument` from `requireAuth`. An action gets the value, and `useFreshSubmit` retries once |
| A rotated refresh value | Only `/auth/token` and the handshake rotate. A concurrent duplicate is a grace match, as review 19 section 13 S3 explains |
| Ban or revocation | A 401 on the next refresh; the provider signs out; `AuthRefresh` revalidates |
| Organisation switch | A new token, then a revalidation |
| Reverification (`vat`) | The new token's cookie; the next loader sees it |
| Second step pending | No session yet; pages render signed out; the sign-in card shows the step |
| Settings off and on | Each feature's routes live behind `/auth/*` and answer as today; the integration reads only `getAuth`'s state, so turning a feature off or on changes nothing in the package. `cookies.devMode` changes cookie names, which `getAuth` reads from the config. Hub mode needs nothing extra |

Confidence: 70%.

## 5. Slices, in build order

1. **Shared pieces.**
   - **Scope:** `pagePolicy` into core; `useAuthTransitions` and `useFreshRetry` into `@evo-auth/react`; `@evo-auth/nextjs` changed to wrap them.
   - **Ordering:** after Next.js step 1 merges.
   - **Review:** normal.
   - **Checks:** the moved unit tests, the export check, and the Next.js spec files rerun in the VM.
2. **The package, with `examples/react-router-server` and `docs/react-router.md`.**
   - **The example:** the standalone server, the custom Node server, and the pages of `examples/tanstack-server` (the approved look; no mockups).
   - **Review:** security, because it holds the middleware, the handshake path and the client address.
   - **Checks:**
     - unit tests: `requireAuth` on a document request and on a data request, URL normalisation, `requireAuthForAction`, the middleware skipping `/auth/*`, `useFreshSubmit` retrying once only;
     - `react-router-signin.spec.ts` and `react-router-session.spec.ts` in three engines in the VM;
     - the rerun of `signout.spec.ts`, `browser.spec.ts` and `unlink-signs-out.spec.ts`;
     - the screenshots.
   - The builder gets its own VM for builds and one Chromium run, as review 19 section 14 N6 set.
   - **What a person can run:** the guide's files in a fresh React Router 8.5 app, signed in against the server package.
3. **`examples/react-router-convex`, and the guide's Convex section.**
   - **Review:** normal.
   - **Checks:** the two spec files against this example, plus one Convex query reading the identity.

## 6. What stays out, and open questions

**Out:**

- React Server Components mode, which is unstable in React Router;
- SPA mode (`ssr: false`), Data mode and Declarative mode, which have no server to hold the cookies;
- `react-router-serve` as a source of the client address, since it has none [doc];
- React Router 7 and Remix 2;
- Cloudflare, Deno and other adapters (Node only, as for Next.js);
- the Edge runtime.

**Open questions, each with the author's default:**

1. **Should the handshake on a data request live in `requireAuth` or in the middleware?** Default: in `requireAuth` only. Middleware also runs for fetcher loads, and a fetcher's `redirectDocument` would reload the page under a person's feet.
2. **The resource route for `/auth/*`: one splat file, or one per method?** Default: one splat file exporting `loader` and `action`, since React Router routes every method other than GET and HEAD to the action [assumed, spike 11].
3. **`useFreshSubmit`, or a `clientAction` wrapper?** Default: the hook. A `clientAction` has no React context, so it can't reach the provider's `getToken`.
4. **Should `requireAuth` verify again when the middleware's state is missing (a route used outside the root)?** Default: yes, from the request; it costs one verification.
5. **Should the example use Express or `@react-router/node`'s plain listener?** Default: the plain listener if spike 5 shows it passes the client address in v8; otherwise Express with `req.socket.remoteAddress`, never `req.ip`.
6. **The development CSP:** default, the same rule as Next.js: `'unsafe-eval'` and inline styles only when `NODE_ENV` is `development`. The spike checks Vite's preamble script against the nonce.
7. **`basename`:** React Router's `redirect` doesn't add the basename [doc: GitHub discussion]. Default: the package's redirects add it, and the guide says the app's `basePath` sits under the basename.
8. **Where the nonce comes from on error pages that middleware never sees:** default, `entry.server` makes one if the context has none.
9. **The supported floor:** default 8.5. Revisit it if the spike shows something needs a newer minor.

**Overall confidence: 68%.** What holds it down: checks 2, 3, 4, 10 and 13 are documented but unmeasured, and how React Router's own origin check interacts with ours.

## 7. Rulings on the design attack

The design was attacked on 16 November 2026 by an agent that read React Router 8.5.1's shipped source. It raised 15 findings (F1 to F15). The author accepted all 15: the shipped source is better evidence than the docs the design was written from, and each finding names its lines. Where this section differs from sections 1 to 6, this section holds. The design changes in seven places:

- the middleware's request (F1);
- the action's failure answer and the client hook (F2);
- the pieces that move to core (F4);
- absolute redirects (F5);
- Express in place of the plain listener (F6);
- error-page headers (F7);
- the developer's files (F8).

The spike drops to 13 checks.

### The rulings

**F1. Accepted.** Before calling `getAuth`, the middleware builds a request on `url`, keeping the raw request's method and headers. The state it stores is then right for document and data requests alike. `requireAuth` keeps reading the stored state. A unit case checks that `/protected.data?_routes=…`, `/a/b/_.data` and `/_.data` each yield a `redirect=` of the page's own path.

**F2. Accepted.**

- `requireAuthForAction(args)` returns `{ ok: true, auth }` or `{ ok: false, response }`, where `response` is `data({ ok: false, error: "unauthenticated" }, { status: 401 })`. The action returns `response`.
- A 4xx answer triggers no revalidation (`optimize-revalidation.md:24-26`), so the page doesn't reload and the form keeps its input.
- `useFreshSubmit` becomes `useFreshFetcher()`, which wraps `useFetcher`. It keeps the last submission. When `fetcher.data` reads `unauthenticated`, it calls `getToken({ force: true })` once and submits once more.
- What's shared in `@evo-auth/react` shrinks to the predicate `isUnauthenticated(value)` and the forced-refresh step. `useFreshRetry(run)` is dropped as a shared piece.
- A navigation `<Form>` isn't covered: the guide says protected forms use `fetcher.Form`.

**F3. Accepted; the reason for open question 1 was wrong.** The server can't tell a fetcher load from a navigation. So the documented behaviour is: a loader that calls `requireAuth` answers an expired token with a full reload through the handshake, whatever asked for it. That's the same outcome as a document load, and it loses no form input after F2.

- New member: `readAuth(args)` returns the state without redirecting, for a panel or poll that must not reload. It answers its own 401 instead.
- The default for open question 1 stays (the handshake lives in `requireAuth`), with this reason.

**F4. Accepted.** These also move into core in slice 1:

- `createNonce()`;
- `signInLocation(config, pathAndQuery)`: the loop-guard marker removed from `redirect=`, checked with `validateRedirect(…, { relativeOnly: true })`, and an absolute `signInUrl` handled;
- the frozen `{ ok: false, error: "unauthenticated" }` value with its type.

The Next.js `marker.ts` keeps only the address-bar strip.

**F5. Accepted.**

- `requireAuth` throws absolute URLs, built on the origin of `config.publicUrl`. React Router leaves an absolute address alone (`router.js:2712`).
- `basePath` and `signInUrl` are full paths that include the basename.
- The package adds no basename. Open question 7's default is reversed.
- The spike gets one basename case.

**F6. Accepted.** Open question 5 flips: the example uses Express.

- The client address comes from `req.socket.remoteAddress`, never `req.ip`.
- `trust proxy` is off in the example, because nothing is in front of it.
- The guide's deployment section:
  - sets `trust proxy` bounded to the proxy's own address, so `request.url` carries the browser's protocol and host;
  - takes the client address from the edge-overwritten header (review 19 section 12 Q1);
  - says every origin in core's `allowedOrigins` must also be in React Router's `allowedActionOrigins`.
- Spike 10 shrinks to the one case of an HTTPS proxy in front of Express.

**F7. Accepted.**

- `entry.server.tsx` uses the context's nonce, or makes one with `createNonce()` when there isn't one (404, 405). In that case it sets `PAGE_HEADERS` and `pagePolicy` on the response itself. New member: `documentSetup(loadContext)` returns `{ nonce, headers }`.
- With no loader data, the root `Layout` passes the provider a signed-out initial state. The provider then runs its normal start-up refresh.

**F8. Accepted.** The developer's files are listed below. The root has a loader, so every client-side navigation makes a data request and runs the middleware. Spike 9 is restated as a guide rule: protection comes only from a route's own loader calling `requireAuth`. A route without one is unprotected.

**F9. Accepted.**

- `pagePolicy(nonce, { scriptEval, inlineStyles })`. Each framework passes its own development needs: Next.js passes both in development (`NODE_ENV`), and Vite apps pass `inlineStyles` in development (`import.meta.env.DEV`).
- Core gets new unit tests for each shape. None exist to move today.
- `examples/tanstack-server/src/lib/csp.server.ts` moves onto `pagePolicy` in slice 1.

**F10. Accepted.** The guide says a protected route's `shouldRevalidate` returns `defaultShouldRevalidate` except in its own specific cases, and never `false` always. Otherwise neither `AuthRefresh` nor Back protects it.

**F11. Accepted.** `clientAddressContext` has no default on purpose. The guide's troubleshooting section names `proxy_refused` for a server without `getLoadContext`, and the example never runs `react-router dev`.

**F12. Accepted.** Spike 12 is dropped. A data prefetch's response is never read, and a redirect on a data request is a 202 body that nothing follows (`single-fetch.js:146-155`).

**F13. Accepted.** Open question 2's wording becomes:

- GET, HEAD and OPTIONS go to the loader;
- POST, PUT, PATCH and DELETE go to the action;
- any other method gets 405.

A resource route exports neither a default component nor an `ErrorBoundary`. One splat file stays.

**F14. Accepted.** Labels corrected:

- Vite: 7 or newer (`@react-router/dev` peers `vite ^7 || ^8`);
- React: `>=19.2.7`;
- #15603 is on React Router's own tracker, open, reproduced on 8.4.0;
- #15083's explanation is the reporter's own retraction, with one later report still open;
- #14851 has no maintainer answer.

**F15. Accepted.** The 307 thrown by the middleware carries `PAGE_HEADERS` and the policy itself, as the Next.js proxy does (`create-evo-auth.ts:170-175`).

### The package as it now stands

**Peers:** `react-router ^8.5`, `react >=19.2.7`, Vite 7 or newer in the app, and `@evo-auth/core` and `@evo-auth/react` on the workspace line.

**Entry `.`:** `createEvoAuth(config, { target, secrets? })` returns:

| Member | What it is |
|---|---|
| `middleware` | For the root (detail below) |
| `authContext` | The context key holding the verified state |
| `authRoute` | `{ loader, action }` for `auth/*` |
| `requireAuth(args)` | A `SignedInState`. On a data request that's signed out with `handshakeLocation`, it throws `redirectDocument` to the absolute handshake address; otherwise signed out, it throws `redirect` to the absolute `signInLocation` |
| `readAuth(args)` | The state, with no redirect |
| `requireAuthForAction(args)` | `{ ok: true, auth }` or `{ ok: false, response }`, the response being the 401 |
| `documentSetup(loadContext)` | `{ nonce, headers }`, for `entry.server` |
| `clientAddressContext` | The context key the server fills with the socket address |

What the `middleware` does:

- skips `{basePath}/*`;
- rebuilds the request on `url`, then calls `getAuth`;
- for a document request in the `handshake` state, throws a 307 carrying `PAGE_HEADERS` and the policy;
- otherwise stores the state and the nonce, and after `next()` sets `PAGE_HEADERS` and `pagePolicy`.

**Entry `./client`:**

- `AuthRefresh`: `useAuthTransitions` with `useRevalidator().revalidate`;
- `useFreshFetcher()`.

**The developer's files:**

| File | What it holds |
|---|---|
| `app/lib/auth.server.ts` | `createEvoAuth` |
| `app/root.tsx` | `middleware = [evo.middleware]`; a `loader` returning `context.get(evo.authContext)`; `Layout` rendering `AuthProvider` (signed-out initial state when loader data is missing) and `AuthRefresh`; `Scripts` and `ScrollRestoration` |
| `app/routes.ts` | Adds `route("auth/*", "routes/auth.ts")` |
| `app/routes/auth.ts` | `export const { loader, action } = evo.authRoute` |
| `app/entry.server.tsx` | Calls `documentSetup(loadContext)`, passes the nonce to `<ServerRouter nonce>` and `renderToPipeableStream({ nonce })`, and merges the headers |
| `server.ts` | Express; Vite in middleware mode for development and the build in production; `getLoadContext(req)` returns a `RouterContextProvider` with `clientAddressContext` set to `req.socket.remoteAddress` |
| `react-router.config.ts` | Unchanged (`ssr` on) |
| A protected route | A `loader` calling `requireAuth` |

### Shared pieces for slice 1

- **Into core:**
  - `pagePolicy(nonce, { scriptEval, inlineStyles })`, with new unit tests for each shape;
  - `createNonce()`;
  - `signInLocation(config, pathAndQuery)`;
  - the unauthenticated value and its type.
- **Into `@evo-auth/react`:** `useAuthTransitions({ refresh })`, `isUnauthenticated`, and the forced-refresh step.
- **Changed to use them:** `@evo-auth/nextjs`.
  - `csp.ts` is deleted;
  - `marker.ts` keeps only the address-bar strip;
  - `signInLocation` comes from core;
  - `AuthRefresh` and `useFreshSession` become wrappers;
  - its client tests move with the logic, and its spec files are rerun in the VM.
- **Also changed:** `examples/tanstack-server/src/lib/csp.server.ts` moves onto `pagePolicy`.
- **Ordering:** after Next.js step 1 merges.

### The spike, as it now stands

A scratch React Router 8.5.1 app with the Express server and the server package, in a VM, in three engines unless a check says otherwise. This table replaces section 3's.

| # | What it decides | The check |
|---|---|---|
| 1 | Document handshake | An expired session cookie and a live uat, then a document GET of a protected page: one 307 carrying `PAGE_HEADERS` and the CSP, one rotation, the page signed in |
| 2 | Client-side handshake | The same state, then a `<Link>` click: `redirectDocument` leads to a document load, one rotation, the page signed in, `redirect=` the page's path (a plain page, a trailing-slash page and the root), the marker stripped once the provider mounts. Also record that every navigation makes a data request, because of the root loader |
| 3 | `useFreshFetcher` | A fetcher submit after expiry on a protected page: the action answers 401, no revalidation request, no reload, one refresh, one resubmit, the input kept, the save done |
| 4 | A fetcher load after expiry | A `fetcher.load` to a `requireAuth` loader reloads through the handshake once; one to a `readAuth` loader answers 401 with no reload |
| 5 | Basename | An app under `/app`: `requireAuth`'s absolute redirects and the middleware's 307 reach `/app/auth/handshake` exactly once |
| 6 | Streamed page | A page with a deferred value: the headers set after `next()` are present; every `<script>` in the served bytes (read with curl, streamed ones included) carries the nonce; no CSP report. Production, and development with `inlineStyles` only: record whether Vite's development needs `'unsafe-eval'` |
| 7 | 404 and 405 pages | `PAGE_HEADERS` and the CSP present from `entry.server`, the scripts carry the nonce, and the provider renders the signed-out initial state |
| 8 | Client address on Express | `req.socket.remoteAddress` reaches `clientAddress` in development (Vite middleware) and production; a forged `X-Forwarded-For` doesn't |
| 9 | HTTPS proxy | nginx terminating TLS in front of Express with `trust proxy` bounded to nginx: an app action and `/auth/*` POSTs succeed, and a forged `X-Forwarded-For` doesn't change the address; with `trust proxy` off, the app action answers React Router's 400 (the guide's warning) |
| 10 | Back after a sign-out in another tab | No signed-in page, sampled every 15 ms; record any `pageshow` with `persisted=true` |
| 11 | Hidden and visible tab | Headless with the visibility overridden (reload when hidden, revalidate when visible), plus the hand-run real background tab by review 19 section 16 R2's method |
| 12 | Leaving | Sign out on a protected page lands on `afterSignOutUrl` with `RedirectToSignIn` present, and account deletion on a `requireAuth` page lands there too (review 19 section 16 R3) |
| 13 | Hydration warning | Whether #15603's `<Links>` nonce warning appears in development and in production |

**Settled by the source, so not spiked:**

| Old check | Settled by |
|---|---|
| 5's v8 half (`getLoadContext(request, client)`) | `@react-router/node/dist/index.d.ts:9-12`, `index.js:23-27` (and Express is used anyway) |
| 9 (a route with no loader) | `optimize-revalidation.md:24-25` and `single-fetch.js:126-127`; now a guide rule |
| 10's "who refuses first" | `lib/actions.js:12-29`, `server-runtime/server.js:212-219,325-338` |
| 11 (root middleware on resource routes) | `router.js:1731-1738` |
| 12 (prefetch) | Moot, per F12 |
| 13 (context is `loadContext`) | `server-runtime/server.js:56,220-221,293` |

Run checks 2, 3 and 6 first. If any of the three fails, the package's shape changes before the other ten matter.

### Open questions that remain, with defaults

1. **`readAuth`'s failure answer:** default, the loader returns `data(null, { status: 401 })`, and the guide shows the panel handling it.
2. **Protected navigation forms:** default, `fetcher.Form` only; `useFreshFetcher` doesn't wrap `useSubmit`.
3. **`trust proxy`:** default, off in the example, and bounded to the proxy's address in the guide's deployment section, never `true`.
4. **`allowedActionOrigins`:** default, the package doesn't set it, and the guide gives the rule from F6.
5. **Development CSP under Vite:** default, `inlineStyles` only, unless spike 6 shows Vite needs `'unsafe-eval'`.
6. **The supported floor:** 8.5, revisited only if the spike needs a newer minor.

Questions 1 to 9 of section 6 are otherwise settled above: Q1 (F3), Q2 (F13), Q3 (F2), Q4 kept, Q5 (F6), Q6 (F9), Q7 (F5), Q8 (F7), Q9 kept.

**Confidence: 72%.** It rises from 68% because six of the old assumptions are now settled by the source. What holds it down: checks 2, 3 and 6 decide the package's main paths, and none of the 13 has been run.

## 8. Rulings after the spike

The spike ran on 16 November 2026 (`docs/spikes/react-router.md`): React Router 8.5.1, Vite 8.3.8, Express 5.3.0, React 19.3.1, in Chromium, Firefox and WebKit. All 13 checks of section 7 hold; checks 4 and 5 hold with a difference the design did not expect. The author read the report in full and ruled on ten points. Where this section differs from section 7, this section holds.

- **D1. The auth relay makes its redirects absolute.** The loader and action behind `/auth/*` turn any relative `Location` in the relay's answer (303, 307, 302) into an absolute address on `publicUrl`'s origin before returning it. React Router then leaves it alone (`router.js:2709-2718`). Without this, sign-in and the handshake break under any basename. The package carries the rewrite, with a unit case for a relative `Location` and one that is already absolute. Nothing for the guide. 90%.
- **D2. `requireAuth` is for page loaders only.** Guide rule: a loader reached by `fetcher.load`, and any resource route, uses `readAuth` and answers its own 401; otherwise the reload lands on the fetcher's URL, which for a resource route is raw JSON. `requireAuth`'s doc comment says this, and section 7's F3 sentence reads "the reload goes to the URL the request named". 85%.
- **D3. Two plain exports replace `authRoute`.** `createEvoAuth` returns `authLoader` and `authAction`. `app/routes/auth.ts` is `export const loader = evo.authLoader;` and `export const action = evo.authAction;`. The destructured form fails 8.5.1's build. 95%.
- **D4. The development server runs Node with `--conditions=development`.** The example's `dev` script and the guide use `node --conditions=development server.ts --dev`, with the reason in one line: without it, Node loads React Router's production copy beside Vite's development copy, and `AuthRefresh` finds no router. `ssr.noExternal` is rejected, because it would split the context key between `server.ts` and the app. 85%.
- **D5. The development policy allows Vite's live-reload socket.** In core (slice 1), `pagePolicy` gains `connectSrc?: readonly string[]`, extra `connect-src` sources added only when the caller passes them. Development passes Vite's HMR socket origin (`ws://localhost:24678` by default). The TanStack example passes the same option when it moves onto `pagePolicy` in slice 1. Development needs no `'unsafe-eval'`, as measured. 85%.
- **D6. F7 is corrected.** Only the 404 skips the middleware; a 405 runs it. 95%.
- **D7. The policy option and the 404 page.** (a) `createEvoAuth(config, { target, secrets?, policy? })`, where `policy` is `{ scriptEval?, inlineStyles?, connectSrc? }`. (b) The developer's files add a splat route, `route("*", "routes/not-found.tsx")`, whose loader throws `data(null, { status: 404 })`, so an unknown path matches a route and the middleware and root loader run. The root loader returns `{ auth, publicConfig: publicConfig(config) }`, computed on the server. The config module is never imported into the browser bundle. `documentSetup` stays as the backstop for anything that still skips the middleware. Slice 2's first check: the splat route runs the middleware and root loader on `/nope`, and the built root chunk holds no core code. 80%.
- **D8. The `{basePath}/*` skip compares the decoded path; `redirect=` keeps the path as sent.** The skip decodes `url.pathname` one segment at a time and tests the prefix on the result; a path with malformed encoding is not skipped. `redirect=` stays exactly as the request sent it, and `validateRedirect`'s relative-only rule keeps it on the site. Unit cases: `/%61uth/handshake` is skipped like `/auth/handshake`; a malformed path is not skipped; an encoded protected path comes back encoded. Not a security point: the skip guards no privilege, an encoded path it misses still reaches the auth relay under core's own rules, and `redirect=` cannot leave the site. 85%.
- **D9. Triage.** #15603's warning appears in development only, as a console line; the page hydrates and works. The guide's development notes name it. Nothing is built. 90%.
- **D10. Recorded as review 19 section 16 R2 rules.** The real background tab is proven by hand in Chromium and Firefox. WebKit is named as not proven by hand; its headless run with the visibility overridden holds. 90%.

**What is still unchecked, and where it goes.** Nothing blocks slice 1, which moves the shared pieces into core and `@evo-auth/react`, plus D5's `connectSrc`. Into slice 2's own checks: `react-router typegen` and a type-check of the example; the development server for checks 1, 4, 5, 7, 9, 10 and 12, in Chromium; a browser case for expiry racing the provider's own refresh, with the page clock moved and no cookie dropped, as Next.js S6 (b); D7's splat check; D8's unit cases. Into slice 3: the Convex example. Stays not proven: a real deployment (public host, HTTP/2, a real certificate), and Playwright's back-forward cache in Firefox and WebKit, as for Next.js.

**Build order:** unchanged. Slice 1 still waits for Next.js step 1 to merge, because both change the shared pieces.

**Confidence: 80%,** up from 72%. All 13 checks held and the two differences have measured fixes. What holds it down: D7 (b)'s splat route and D4's flag are each measured once, in one setup, and the example has not been type-checked.

## 9. Rulings on the readings of records pass 42

Records pass 42 wrote this review into the planning records on 16 November 2026 (BRN-0110, REQ-0225 to REQ-0233, ARC-0155 to ARC-0161, IMP-0125 to IMP-0127, TST-0239 to TST-0248) and took fourteen readings where the review is silent. The author checked them against the code.

- **R1 to R6. As read.** The package's folder is `packages/react-router` with the script `test:react-router`. The repository wiring follows the Next.js package's, with the example's own dependencies on the approved list, exact-pinned. `secrets?` defaults to reading the environment on first use. The server example takes the TanStack server example's settings, usernames on. The Convex example has the TanStack Convex example's pages. The browser stack is a worker-scoped fixture.
- **R7. As read, with one addition.** The spec files carry over the spike's checks, and checks 5 (basename) and 9 (HTTPS proxy) each need their own build. The HTTPS-proxy case needs nginx, so it is tagged and runs in the VM only.
- **R8. As read.** React's shared pieces go in `packages/react/src/hooks`, with their tests in `test/hooks`.
- **R9. Changed: both policy files move onto `pagePolicy`,** `examples/tanstack-server/src/lib/csp.server.ts` and `examples/tanstack-convex/src/lib/csp.server.ts`. Leaving one behind keeps a third policy alive. `examples/tanstack-convex/test/start/csp-build.test.ts` is rerun.
- **R10. Changed: slice 1 reruns `browser.spec.ts`'s nonce and policy cases on both stacks,** because the policy builder behind them changes.
- **R11, R12. As read.** Roles for the three slices: standard, complex, standard. Slices 2 and 3 each run the full suite once before merging, because their lockfile changes.
- **R13. Changed: `docs/supported-versions.md` gains one sentence** outside the table naming React Router 8.5 and later in framework mode, as review 19 N4 did for Next.js.
- **R14. As read.** Slice 3's screenshots follow the rule in `AGENTS.md`.
- **`useFreshRetry`** was dropped in section 7 F2; wherever earlier text names it, in this review or review 18 section 15, that name no longer stands.

IMP-0125 can be briefed as it stands once IMP-0123 merges, with R9 and R10. When both are ready, IMP-0129 (release gates, review 21) is built before slice 2, because it makes the package lists read from the workspace; a preference, not a dependency.

Confidence: 88% (the author's).

## Sources

- React Router middleware: https://reactrouter.com/how-to/middleware
- Updating from v7: https://reactrouter.com/upgrading/v7
- redirectDocument: https://reactrouter.com/api/utils/redirectDocument
- entry.server.tsx: https://reactrouter.com/api/framework-conventions/entry.server.tsx
- Revalidation optimisation: https://reactrouter.com/how-to/optimize-revalidation
- Custom fetch: https://reactrouter.com/how-to/custom-fetch
- Adapter API: https://reactrouter.com/api/other-api/adapter
- RequestListenerOptions: https://api.reactrouter.com/v7/interfaces/_react-router_node.RequestListenerOptions.html
- Client IP discussion 14970: https://github.com/remix-run/react-router/discussions/14970
- Redirects from outside React Router 12693: https://github.com/remix-run/react-router/discussions/12693
- Nonce issue 15083: https://github.com/remix-run/react-router/issues/15083
- Basename discussion 14851: https://github.com/remix-run/react-router/discussions/14851
- Changelog: https://reactrouter.com/changelog
