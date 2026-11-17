# Evo Auth spec: review 19 (2026-11-16)

The spec author's design for gap 8 of stage 2 of `.design/competitor-gap-list.md`, Next.js support, asked for by the lead so that the three lanes the owner set on 16 November 2026 have designed, independent work waiting. The gap's second half, React Router, gets its own review 22 (review 20 became the second-factor key's rotation, review 21 gap 7). Gap 7 (npm, releases, a docs site, a quickstart) comes before it in the list, but its publishing is the owner's call each time and it is asked for separately. This is the full design, in the form reviews 17 and 18 took: usable slices, a state-change walk (section 7), every file a developer writes, and the build order with its checks. The author checked it against the code at main `13863cdd` (`createGetAuth`, `createAuthProxy`, `PAGE_HEADERS`, the TanStack guide and example middleware, the React entry, which has no `"use client"`, and the Playwright config), against npm (the latest Next.js was 16.4.6, published 9 November 2026; the latest React Router 8.5.1) and against the Next.js documentation pages named in each section. Nothing is built yet; it is put to a design attack before any build.

## 1. What it is and where it sits

- **The shape:** the same as the TanStack integration.
  - The auth endpoints live behind the app's own first-party route at `/auth/*`, which relays to the auth side. That's `createAuthProxy` to the standalone server or Convex.
  - Pages read the session with `createGetAuth`.
  - An expired access token sends the browser once through the existing handshake, which rotates the refresh token and sets cookies on the app's origin.
- **What stays the same:** no new auth logic, no cookie set while a page renders, and the same cookie names and devMode rules.
- **Proxy route: yes.** The app talks to the auth side only through `/auth/*` on its own origin. That keeps the cookies `__Host-` and first-party, as the TanStack examples do.

Confidence: 85%.

## 2. Versions, router, runtime

- **Next.js `^16.4`.** 16.0 renamed middleware to `proxy.ts`, and proxy runs on the Node.js runtime by default. Source: the proxy reference, "Version history: v16.0.0 Middleware is deprecated and renamed to Proxy. Proxy defaults to the Node.js runtime" (nextjs.org/docs/app/api-reference/file-conventions/proxy, updated 2026-11-06). The floor is set to the minor line the example is built and tested on.
- **App Router only.** The Pages Router stays out (section 10).
- **Node runtime only.** The proxy reference says the `runtime` option can't be set in proxy files. Route handlers that mount the auth proxy declare `export const runtime = "nodejs"`.

Confidence: 80%.

## 3. Package and exported names

**A new package, `@evo-auth/nextjs`,** with peer dependencies `next ^16.4`, `react ^19` and `@evo-auth/core` and `@evo-auth/react` at the workspace's version line. It has no runtime dependency of its own.

**`@evo-auth/nextjs` (server only):** `createEvoAuth(config, { target, clientAddress, secrets? })` returns:

| Member | What it is |
|---|---|
| `proxy(request)` | The function a `proxy.ts` exports. |
| `proxyConfig` | A ready matcher; Next requires matcher values to be constants, so the app copies the literal from the docs. |
| `routeHandlers` | `{ GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS }`, all the same `createAuthProxy` mount. |
| `getAuth()` | The signed-in, signed-out or handshake state for the current request. |
| `requireAuth()` | `getAuth` that redirects to the handshake or the sign-in page. |
| `nonce()` | Reads `x-nonce`. |

More on two of them:
- **`getAuth()`** is wrapped in React's `cache`, so it runs once per request. It builds the request for `createGetAuth` from `await headers()`: the `Cookie` header, plus the URL from `x-evo-url`, a request header the proxy sets.
- **`requireAuth()`:**
  - in a server component or route handler, it calls `redirect(auth.location)` on `handshake` and `redirect(config.signInUrl)` on signed-out;
  - in a server action, it throws `EvoAuthError("unauthenticated")` instead.

**`@evo-auth/nextjs/client`:** a module marked `"use client"` that re-exports `@evo-auth/react`, so server components can render `AuthProvider`, `SignIn`, `SignUp`, `UserProfile` and the rest directly. It adds:
- `useRefreshOnIdentityChange()`, which calls `router.refresh()` when the provider reports `identityChanged`. That's the TanStack root route's reload, done Next's way.
- `withFreshSession(action)`, which calls a server action. On `unauthenticated` it refreshes the token once through the provider, then retries once.

`@evo-auth/react` itself isn't changed.

Confidence: 75%. What holds it down: the exact names will meet the export check, and Next's handling of a `"use client"` re-export of a package that has no directive is unverified (step 1 checks it).

## 4. What the developer writes

**`lib/auth.ts`:**
```ts
import "server-only";
import { createEvoAuth } from "@evo-auth/nextjs";
import { authConfig } from "../shared/auth-config";
export const evo = createEvoAuth(authConfig, {
  target: process.env.EVO_AUTH_SERVER_ORIGIN!,
  clientAddress: (request) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
});
```
- `clientAddress` here is the `next start` recipe. Step 1 confirms which header `next start` fills from the socket before the guide prints it. The proxy page lists other hosts' recipes, and it's never derived from a header a client could send unchecked.

**`proxy.ts`:**
```ts
import { evo } from "./lib/auth";
export const proxy = evo.proxy;
export const config = {
  matcher: [{ source: "/((?!auth|_next/static|_next/image|favicon.ico).*)",
              missing: [{ type: "header", key: "next-router-prefetch" }, { type: "header", key: "purpose", value: "prefetch" }] }],
};
```

**`app/auth/[...path]/route.ts`:**
```ts
import { evo } from "../../../lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = evo.routeHandlers;
```

**`app/layout.tsx`:**
```tsx
import { publicConfig } from "@evo-auth/core";
import { AuthProvider } from "@evo-auth/nextjs/client";
import { evo } from "../lib/auth";
import { authConfig } from "../shared/auth-config";
import { IdentityRefresh } from "./identity-refresh";
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const auth = await evo.getAuth();
  return (<html lang="en"><body>
    <AuthProvider initialState={auth.initialState} publicConfig={publicConfig(authConfig)}>
      <IdentityRefresh />{children}
    </AuthProvider></body></html>);
}
```
- `app/identity-refresh.tsx` is a `"use client"` component that calls `useRefreshOnIdentityChange()` and renders nothing.

**A protected page:**
```tsx
const auth = await evo.requireAuth();
```

**A server action:**
```ts
"use server";
const auth = await evo.requireAuth();
```

**A client caller of an action:**
```ts
const run = withFreshSession(myAction);
await run(input);
```

Confidence: 75%.

## 5. What runs in the proxy, and what must not

**What it does**, for every matched request, as the TanStack middleware does:
1. sets `PAGE_HEADERS`;
2. calls `getAuth` on the request, and on `handshake` answers the 307 to `{basePath}/handshake`;
3. makes a nonce and sets `Content-Security-Policy` on both the request and the response, plus `x-nonce` and `x-evo-url` on the request. Next reads the nonce from the request's policy and applies it to its own scripts. Source: the CSP guide, "Next.js parses the Content-Security-Policy header and extracts the nonce" (nextjs.org/docs/app/guides/content-security-policy).

**What it never does:**
- set or read an auth cookie value beyond `getAuth`'s read;
- pass the auth state to the page in a header. The proxy reference says to verify "inside each Server Function rather than relying on Proxy alone", so pages, route handlers and actions each call `getAuth` themselves.
- run on `/auth/*`, which the matcher excludes, or on prefetches.

**`x-evo-url` and `x-nonce` are always overwritten** by the proxy, never trusted from the client. `getAuth` uses the URL only for the handshake's way back, and refuses one off-origin.

Confidence: 75%.

## 6. Tokens across server components, route handlers, actions and the client

- **Reading:** every server-side read goes through `evo.getAuth()`, which verifies the access token from the `__Host-evo_session` cookie with the public keys.
- **No cookie is set while rendering.** Next forbids setting cookies during server component rendering: "Setting cookies is not supported during Server Component rendering" (nextjs.org/docs/app/api-reference/functions/cookies). That fits the existing design, which only ever sets cookies in the auth endpoints behind `/auth/*`.
- **Refreshing:**
  - The client provider refreshes in the background through `/auth/token`, as today.
  - A full page load with an expired token takes the handshake 307 once and comes back.
  - The handshake can't loop: it rotates and redirects back once, and a failed handshake answers signed-out, as built.
- **A client-side navigation (an RSC request) with an expired token** also reaches the proxy and gets the 307. Next strips the Flight headers in proxy, so the proxy can't tell it apart from a page load. **Unverified:** whether Next's client follows a 307 to the handshake and back during an RSC fetch with the new cookies applied. This is step 1's first check.
  - If it doesn't, the proxy skips the handshake when `getAuth` reports `handshake`, and lets the server component's `requireAuth()` call `redirect()`, which the Next client handles as a navigation.
- **Server actions:** with an expired token, `requireAuth()` throws `unauthenticated`. `withFreshSession` refreshes once and retries. An action never redirects to the handshake, since POSTs can't follow it.

## 7. State-change walk

What it holds: the three auth cookies (unchanged), `getAuth`'s per-request cache, the client provider's token, Next's router cache of rendered pages, the nonce, and `x-evo-url`.

- **Sign-out:** the auth endpoint clears the cookies, the provider reports `identityChanged`, and `router.refresh()` re-renders the server components signed out.
  - Next's router cache could still hold a signed-in page for back navigation. Every page carries `Cache-Control: private, no-store` (from `PAGE_HEADERS`) and reads cookies, which makes the route dynamic. **To check:** that Next's client-side router cache honours that for back navigation. If it doesn't, `useRefreshOnIdentityChange` also calls `router.refresh()` when the page becomes visible again.
- **Ban or revoked session:** the access token stays valid until it expires (300 s by default), as on every stack. The next refresh fails, the provider signs out, and `router.refresh()` follows.
- **Token refresh in the client:** the cookies are updated by `/auth/token`'s answer, so later server reads see the new token. No page reload is needed.
- **Second step pending:** no session yet. Pages render signed-out, and the sign-in card shows the step from its own `GET`. No change.
- **Reverification and `vat`:** a reverify route answers with a new token, and the cookie updates. A server read after that sees the new `vat`. `requireRecentVerification(await evo.getAuth(), …)` works as on the other stacks.
- **Organisation switch:** a new token through the existing route, then `identityChanged` and `router.refresh()`.
- **devMode:** plain cookie names on `http://localhost`, as today. `next dev --experimental-https` works with the production names.
- **The hub:** a Next app can be a hub client through `evoHub()`, or a hub itself. The hub's chooser page is served by the auth endpoints behind `/auth/*`, so nothing Next-specific changes.
- **Static rendering:** any page that calls `getAuth` reads cookies, so Next renders it dynamically. Pages that don't call it stay static and simply render no session data. The nonce policy needs dynamic rendering (the CSP guide's "you must use dynamic rendering to add nonces"). An app that wants static pages drops the nonce for a fixed policy in `next.config.js`, which the guide shows.

Confidence: 70%. What holds it down: two Next.js behaviours are unverified (the RSC 307 and the router cache), and step 1 checks both.

## 8. Backends and examples

- **Step 1: `examples/nextjs-server`,** a Next app plus the standalone server package (Node, SQLite). Everything is local, with no account.
- **Step 2: `examples/nextjs-convex`,** Convex with `ConvexProviderWithEvoAuth` in a client component, against the local Convex backend.
- **Both examples carry the same pages as the TanStack ones:** home, protected, profile, organisations, admin, sign-in, sign-up.

## 9. Browser suite in the VM

- **Playwright:** each example gets its own `webServer` entry and port.
- **New spec files:** `nextjs-signin.spec.ts`, `nextjs-session.spec.ts` and `nextjs-actions.spec.ts`, covering:
  - sign-in by password, passkey and provider (with the fake provider);
  - sign-out across tabs;
  - an expired token on a full load and on a client navigation;
  - a protected page;
  - a server action after expiry;
  - the second step;
  - reverification.
- **Engines:** all three, in the VM, by the VM lane.
- **Out of these files:** the existing TanStack spec files aren't copied. The flows themselves are the same core code.

Confidence: 75%.

## 10. What stays out

- **The Pages Router:** a different data model (`getServerSideProps`). App Router has been the default since Next.js 13.
- **Next.js 15:** the file is `middleware.ts` there, and its Node runtime was stable only from 15.5. A 15 recipe can be added if asked.
- **The Edge runtime:** core's other pieces are tested on Node.
- **Calling the auth side directly, without `/auth/*`:** cookies would become third-party.
- **Partial Prerendering with the nonce policy:** the CSP guide calls them incompatible.
- **React Router:** its own design, review 22. Its framework mode has loaders, actions and middleware with different cookie and redirect rules, so it's a separate piece of work.

## 11. Build order

1. **Next.js with the standalone server.**
   - **Scope:** the `@evo-auth/nextjs` package and its two entries; `examples/nextjs-server`; the guide `docs/nextjs.md`; supported-versions.
   - **First checks:**
     - the handshake 307 during an RSC navigation in Next 16.4;
     - the client-address header under `next start`;
     - the `"use client"` re-export rendering `AuthProvider` from a server layout;
     - the router cache on back navigation after sign-out.
   - **Usable result:** a developer can copy the guide's files into a fresh Next 16.4 app and sign in against the server package.
   - **Review:** security, because of the proxy, the request headers and the handshake path.
   - **Scoped tests:**
     - unit tests: `x-evo-url` and `x-nonce` are always overwritten; `getAuth` runs once per request; `requireAuth` in each context; `withFreshSession` retries once only;
     - the export check for the new package;
     - the three Next spec files in three engines in the VM;
     - screenshots of the example's pages.
2. **Next.js with Convex.**
   - **Scope:** `examples/nextjs-convex`, plus the guide's Convex section.
   - **Review:** normal.
   - **Scoped tests:** the three Next spec files run against this example too, plus one Convex query reading the identity.

Complexity: High · Confidence: 72%. What holds it down: four Next.js behaviours that are unverified until step 1's first checks (section 11). The author's recommendation: have the design attack press on sections 5 and 6, the proxy's request headers and the RSC handshake; step 1's first checks decide whether section 6's fallback is needed.

Sources: the Next.js proxy reference (nextjs.org/docs/app/api-reference/file-conventions/proxy), the Next.js cookies reference (nextjs.org/docs/app/api-reference/functions/cookies), the Next.js CSP guide (nextjs.org/docs/app/guides/content-security-policy).

## 12. Rulings on the design attack, before any build

A reviewer read sections 1 to 11 on 16 November 2026 against core, the TanStack example and the Next.js documentation and source (the source it read was the canary branch, not the v16.4.6 tag), as an attacker, as a developer installing the package and as its builder, and raised fourteen points: two security holes, and three of section 11's four first checks resting on wrong readings of this repository's own code. The lead put them to the author the same day with the reviewer's proposed rulings as defaults. The author checked each against main `1359bf02`, found the reviewer right on all fourteen, ruled twelve as proposed or with a mechanism added, and changed two (points 5 and 14). Where a ruling here differs from sections 1 to 11, this section wins; the lists at the end of this section replace section 3's table, the client entry's names and section 11 step 1's first checks.

**Holes**

1. **No recipe reads a forwarded-for header a client can set.** Section 4's `clientAddress` took the leftmost `X-Forwarded-For` entry. Next fills that header with `req.headers['x-forwarded-for'] ??= …socket.remoteAddress`, which keeps whatever the client sent, and nginx's `$proxy_add_x_forwarded_for` appends, so the leftmost entry is the client's: a new forged value per request put every request to the sign-in, email-code and reset routes in a fresh rate-limit bucket (unlimited guessing, email bombing). Ruled: the guide prints no leftmost-entry recipe and says plainly that bare `next start` gives no trustworthy address. The guide's first recipe is a header the deployment's edge overwrites (for nginx, `proxy_set_header X-Real-IP $remote_addr;`; on a hosting platform, the header the host documents as overwritten), or the entry a known trusted proxy appended, counted from the right. The example runs Next's custom server, a short file that replaces `x-forwarded-for` with the socket address before Next sees the request, and its `clientAddress` reads the whole header with no split; that recipe comes second in the guide, for bare `next start` (copied behind a real proxy it puts every client in one bucket: too strict, but nobody gets round it). A test proves a forged header does not change the address the auth side sees. Step 1 updates the Next section of `docs/proxy-and-client-address.md` to point at `docs/nextjs.md`. Confidence: 85%; for the example and the order of the recipes, 75%.
2. **`getAuth` keeps the method and origin rule (REQ-0031).** Section 3 built the request from `headers()` with the Cookie header and `x-evo-url` only, which made every read a GET, and `originAllowed` passes every GET; Next checks Origin against Host for server actions only, so a page on a sibling subdomain could post a form to an app's route handler and be read as the signed-in victim. Ruled: `getAuth(request?)` and `requireAuth(request?)` take the route handler's own `Request`. With no argument the built request counts as a write (method POST, with `Origin` and `Sec-Fetch-Site` copied from `headers()`) whenever `headers()` carries an `Origin` header, and is otherwise a GET with `Sec-Fetch-*`, `Accept` and `Purpose` copied; browsers send `Origin` on every POST and never on a same-origin GET, so a developer who forgets to pass the request still gets the origin check. Two unit tests: a cross-origin POST to a route handler reads signed out, with the request passed and without it. Confidence: 80%.

**Breaks and losses**

3. **A client-side navigation never gets the handshake from the proxy; `requireAuth` sends it there.** `getAuth` answers `handshake` only for a document request, and an RSC navigation is a fetch, so in the proxy and in the page it reads signed out (REQ-0043: a non-document request renders signed out); neither section 6's main path nor its fallback could happen, and a person whose laptop slept past the token's life would be sent to the sign-in page while signed in. Ruled: core's `SignedOutState` gains an additive member, `handshakeLocation: string | null`, set when the request is an unmarked GET that is neither a prefetch nor a document request and its `uat` cookie names a session, made by the `handshakeLocation()` that already exists (`requireAuth` cannot read the cookie itself: `parseUat` and `createCookies` are not exported). `requireAuth` redirects there. The TanStack code ignores the new member. This changes core's contract, so the export check and the review cover it. Confidence: 70%; what holds it down is what Next's client does with `redirect()` to a route handler during an RSC fetch (first check 1).
4. **Server actions return the failure; nothing is thrown.** `EvoAuthError` exists nowhere (core's class is `AuthError`); Next masks thrown errors in production, so a client helper could not recognise a thrown `unauthenticated`; Next has no public API for `requireAuth` to know it runs in an action; and a plain function cannot refresh through the provider. Ruled: `requireAuthForAction(): Promise<{ ok: true, auth: SignedInState } | { ok: false, error: "unauthenticated" }>`; the action returns the failure as it is, as `examples/tanstack-server/src/routes/protected.tsx` does; the client helper is a hook, `useFreshSession(action)`, which calls `getToken({ force: true })` once and retries once on that value. Confidence: 80%.
5. **Changed: the client entry exports a component, `AuthRefresh`, which the layout renders,** in place of `useRefreshOnIdentityChange` and the app's own `identity-refresh.tsx`. `identityChanged` turns true only when a refresh answers for a different user, so as designed a sign-out in another tab, a 401 (ban or revoke) and an organisation switch refreshed nothing, and Back restored signed-in pages from Next's client cache. The reviewer proposed a full reload on every move to signed-out; that would break the tab that clicked sign-out, whose `signOut` publishes signed-out and then calls `location.assign(afterSignOutUrl)`: the effect runs after that, and a `reload()` would abort the assign. `AuthRefresh` does this: on `identityChanged`, `window.location.reload()`; on a move from signed-in to signed-out while the tab is hidden (another tab signed out), `reload()`; on that move while the tab is visible (this tab's sign-out, or a 401), `router.refresh()`; on an organisation change, `router.refresh()`. A visible tab hit by a 401 keeps its Back cache: logged, not handled, since only the same person sees it. Confidence: 70%.
6. **The matcher's literal is `(?!auth(?:/|$)|_next/static|_next/image|favicon.ico)`,** so `/authors` and the like get the proxy, and the guide says the literal must match `basePath`. Confidence: 90%.
7. **`proxyConfig` is dropped.** Next ignores a matcher that is not a constant, so exporting it would have run the proxy on every path, `/auth/*` included. `proxy()` itself returns `NextResponse.next()` untouched for `basePath` paths, whatever the matcher says, as the TanStack middleware does. Confidence: 90%.
8. **`<AuthProvider initialState={auth} …>`:** no `AuthState` has an `initialState` member. Confidence: 95%.
9. **The client entry lists named re-exports of components and hooks only** (the list is below); types use `export type`; values such as `defaultLocalization` and `RevokeError` stay imported from `@evo-auth/react`. `export *` in a `"use client"` module of an installed package fails under webpack. Confidence: 80%.
10. **`requireAuth` keeps the way back:** it appends `?redirect=` from `x-evo-url`'s path and query, checked with `validateRedirect(…, { relativeOnly: true })`, which core's root now exports (additive). Confidence: 85%.

**Wrong facts and gaps**

11. **Two sentences reworded.** An action never redirects to the handshake because `getAuth` never answers `handshake` for a non-GET, not because a POST cannot follow a redirect (in a server action `redirect` performs a client-side navigation). And `getAuth` does not refuse an off-origin URL: it ignores the origin entirely and uses only path and query; the unit test tests that. Confidence: 95%.
12. **Without `x-evo-url`** (a prefetch, an excluded path, an edited matcher) the request is built on a fixed placeholder URL, both handshake paths count as signed out, and no `redirect=` is added. The guide says `x-evo-url` and `x-nonce` are trusted only as path and query, and only for the requester's own response; they are overwritten only on matched requests. Confidence: 85%.
13. **`server-only` in the proxy's import chain** is first check 5: if it fails to build, `proxy.ts` imports from a module without the marker. Confidence: 85%.
14. **`nonce(): Promise<string | null>`. Changed: `secrets` defaults to `fromEnv` for render and for proxy, each read on first use and once only,** not when `createEvoAuth` is called: `next build` loads route modules to collect page data, so a throw at the top level would fail a build that runs without the keys. Confidence: 75%.

**What `createEvoAuth(config, { target, clientAddress, secrets? })` returns** (from `@evo-auth/nextjs`, server only):

| Member | What it is |
|---|---|
| `proxy(request)` | Page headers; the handshake 307 for GET document requests; the nonce CSP; `x-nonce` and `x-evo-url` always overwritten; `NextResponse.next()` untouched for `basePath` paths. |
| `routeHandlers` | `{ GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS }`: one `createAuthProxy` mount. |
| `getAuth(request?)` | `Promise<AuthState>`. With no argument it is cached per request and built by points 2 and 12. |
| `requireAuth(request?)` | `Promise<SignedInState>`. It redirects to the handshake on `handshake`, to `handshakeLocation` when that is set, and otherwise to `signInUrl?redirect=…`. |
| `requireAuthForAction()` | Point 4's shape. |
| `nonce()` | `Promise<string \| null>`. |

The guide prints the matcher as a literal.

**`@evo-auth/nextjs/client`** (`"use client"`, named re-exports only):
- **Components:** `AuthProvider`, `AuthLoading`, `RedirectToSignIn`, `SignedIn`, `SignedOut`, `SignInButton`, `SignOutButton`, `AcceptInvitation`, `CreateOrganization`, `OrganizationProfile`, `OrganizationSwitcher`, `Protect`, `SignIn`, `SignUp`, `UserButton`, `UserProfile`.
- **Hooks:** `useAuth`, `useOrganization`, `useOrganizationList`, `usePasskeys`, `useReverification`, `useSessions`, `useUser`.
- **Its own:** `AuthRefresh` and `useFreshSession`.
- **Types:** re-exported with `export type`.

**Core gets two additive changes:** `SignedOutState.handshakeLocation`, and `validateRedirect` exported from the root.

**Step 1's first checks, on Next.js 16.4.6**, run as a spike on a bare Next app with the server package before the package is written (checks 1 and 2 decide whether point 3's redirect and point 1's custom server hold):
1. With an expired token and a live `uat`, an RSC navigation ends with exactly one rotation and the page signed in, with no refresh-token reuse refusal.
2. The example's custom server runs on 16.4.6, and a forged `X-Forwarded-For` does not change the address the auth side sees. This also reads the 16.4.6 tag's `x-forwarded-for` line.
3. The client entry builds and renders `AuthProvider` from a server layout, under both Turbopack and `--webpack`.
4. After a sign-out in another tab, the hidden tab reloads, and Back shows no signed-in page.
5. `server-only` in the proxy's import chain builds.

**Section 9 gains two browser cases:** a forged `X-Forwarded-For`, and cross-tab Back after sign-out.

What the reviewer could not check: the v16.4.6 tag itself for the `x-forwarded-for` line and the stripping of the Flight headers; what Next's client does with a server `redirect()` to a route handler during an RSC navigation; Turbopack with `export *` in a `"use client"` package; error masking for server actions specifically; whether common hosts overwrite `X-Forwarded-For`; whether vercel/next.js issue 75904 is fixed in 16.

Complexity: High · Confidence: 74%. What holds it down: first checks 1 and 4 test Next.js behaviour nobody has measured yet, and points 3 and 5 rest on them.

## 13. The spike's results, and the rulings on them (2026-11-16)

Section 12's five first checks were run as a spike before any records or build: a scratch Next.js 16.4.6 App Router app in a VM on the Ubuntu server, with `@evo-auth/core`, `@evo-auth/react` and `@evo-auth/server` built from `ed5d1bd0`, driven by Playwright 1.65.0 (Chromium 158, Firefox 159, WebKit 27.2, headless; Node 26.3.0; react 19.3.1). The write-up, with the steps and what was seen, is `docs/spikes/nextjs.md`. **All five hold on 16.4.6.** The author read the write-up whole and checked S1 to S4 against the provider, handshake and session code on main `37b8e275` before ruling. Where this section and sections 1 to 12 disagree, this section wins.

### What was measured

1. **The handshake during a client-side navigation holds, but not as a full navigation.** `requireAuth`'s `redirect()` to the handshake travels inside the RSC payload. Next's client fetches the handshake route as an RSC request and follows its 307 back; the browser applies the new cookies from that 307; no document is loaded. In production each engine sent exactly one handshake request, so one rotation; the page rendered signed in and a later `POST /auth/token` answered 200. Under `next dev` the handshake request went out twice within a tenth of a second; the auth side recorded the second as `refresh_grace_reuse` and did not revoke the session.
2. **The client address holds.** The installed 16.4.6 line is `node_modules/next/dist/server/base-server.js:604`, `req.headers['x-forwarded-for'] ??= …socket.remoteAddress`, as on canary: bare `next start` accepted a forged address as the client's. The custom server gave route handlers `127.0.0.1` whatever the client sent, in production and in dev, with the App Router, the proxy file and route handlers.
3. **The client entry holds** in six setups: `next dev` and `next dev --webpack`; `next build` then `next start` under both bundlers; the custom server in production and in dev.
4. **Back after a sign-out in another tab holds** in all three engines: no signed-in page was shown, sampled every 15 ms, and no Back was served from the back-forward cache. The hidden tab was simulated by overriding `document.visibilityState`, because headless browsers keep a background tab visible.
5. **`server-only` in the proxy's import chain holds** under both bundlers.

Side notes, as measured: the proxy sees `rsc`, `next-router-prefetch`, `next-router-state-tree` and the `_rsc` query as absent (only `next-url` is visible), and the matcher's `missing` clause still kept every prefetch out of the proxy; a nonce set in the proxy reached all 20 of Next's script tags in the Turbopack build, with no `unsafe-inline` or `unsafe-eval` and no CSP report; `runtime = "nodejs"` and `dynamic = "force-dynamic"` were accepted on the auth route handler.

### The rulings

**S1. `AuthRefresh` ignores a sign-out this tab started. The provider has to expose that, because today it doesn't.** In WebKit, in the tab that clicked Sign out, `AuthRefresh`'s `router.refresh()` raced `signOut`'s `location.assign`: the refresh's fetches failed, Next loaded `/protected` as a document, and the tab landed on `/sign-in?redirect=%2Fprotected` instead of `afterSignOutUrl`. Chromium and Firefox landed on `/`.

- **What the provider exposes today:** `AuthSnapshot` (`packages/react/src/provider/manager.ts:61-75`) holds `isLoaded`, `isSignedIn`, `userId`, `sessionId`, `user`, `identityChanged`, `organization` and `verifiedAt`. A sign-out from this tab, a broadcast from another tab and a 401 all reach the same `#signOutLocally` and publish the same snapshot.
- **What the builder builds:** a new member, `signingOut: boolean`, added to `AuthSnapshot` and to what `useAuth()` returns, without removing anything.
  - `signOut()` sets it to true after `/signout` answers 200 and before `#signOutLocally` publishes. That way the snapshot that first shows signed out already carries it.
  - It stays true until the page unloads.
  - It's false for a broadcast, a 401, an identity change and a failed `signOut`.
- **`AuthRefresh`:** while `signingOut` is true it does nothing, because the provider's own `location.assign(afterSignOutUrl)` handles that tab; otherwise it does what section 12 point 5 says.
- **Tests:** React unit cases (`signingOut` is true only after this tab's own successful sign-out; false after a broadcast, a 401 and a refused sign-out). Step 1's first browser case: click Sign out in WebKit and land on `afterSignOutUrl`; run in Chromium and Firefox too.

85%.

**S2. `AuthRefresh` strips the marker when it shows up after landing.** After a client-side handshake the address stays at `/protected?evo_hs=1`.

- **Why it's left there:** the provider strips the marker only when it mounts (`manager.ts:226-231`). After a client-side handshake the layout stays mounted, so the marker remains.
- **What the builder builds:** `AuthRefresh` watches `useSearchParams()`. When the address carries `publicConfig`'s `loopGuardParam` with value `1`, it calls `window.history.replaceState` with the same path, the other parameters and the fragment, and without the marker: the same text `#removeFromAddress` produces. It doesn't navigate or refetch; Next 16 keeps its router in step with native `replaceState`.
- **A reload that still carries the marker, with an expired token** (a URL copied before the strip ran):
  - `getAuth` sees the marker, and `queryWithoutMarker` returns null. The page reads signed out with no handshake and no `handshakeLocation`, so the guard holds and nothing loops.
  - `requireAuth` sends the person to `signInUrl?redirect=<path>`, with the marker removed from the `redirect=` value. The builder adds that removal to section 12 point 10's `redirect=` construction.
  - On the sign-in page, the provider's start-up refresh signs them back in if the refresh token is still good. `SignIn` renders nothing while signed in (`signIn.tsx:173`).
  - So what they see is the sign-in page, empty or signing them in: the same as a TanStack page reloaded with the marker.
- **Tests:** a package unit case for the strip; and in step 1's client-side handshake browser case, the address after landing is checked to have no marker.

80%.

**S3. The doubled handshake under `next dev` is accepted, and the guide's development notes say so. No deduplication is added.**

- **The duplicate is a grace match, not a refusal:** `exchangeRefresh` (`session.ts:195-210`) appends the second request's nonce to `currentNonceHashes`. Both answers' refresh cookies are therefore current, and whichever answer's `Set-Cookie` the browser applies last works.
- **The loop guard doesn't depend on there being one request:** each 307 puts the marker on the same target, and the guard works per URL.
- **What would break it:** a second request arriving after the grace window ends would be a reuse and would end the session. Under `next dev` they were less than a tenth of a second apart, and production never sent the second request.
- **The guide note says:** `next dev` may send the handshake twice. The second is recorded as `refresh_grace_reuse` and is harmless. A production build sends it once.

85%.

**S4. The handshake ignores `_rsc` and `rsc: 1`.** `markedRedirect` reads only the `redirect` parameter (`handshake/index.ts:214-236`), so `_rsc`, a separate parameter on the handshake's own URL, never reaches the `Location`; the spike measured `location=/protected?evo_hs=1`. The `redirect=` value comes from `x-evo-url`, which carried no `_rsc`. No code change. 90%.

**S5. Section 12 point 1 stands,** now stated in the guide as measured on 16.4.6 with the file and line above: bare `next start` accepts a single forged address as the client's; the example runs the custom server. 95%.

**S6. Where each thing the spike did not show goes.**

- **(a) A real background tab, and Firefox's and WebKit's back-forward cache.** The VM lane first tries these in headed browsers inside the VM's own desktop, where a background tab can really be hidden (never on the owner's PC). They go to the owner's real-browser check for Next.js only if the VM can't produce a real hidden tab, and the guide then says the suite doesn't prove them. The back-forward cache is unlikely to matter: every page carries `no-store`, which Firefox and WebKit don't keep in that cache, and Chromium was measured with its cache on and restored nothing. Only the headed run confirms it.
- **(b) A click racing the provider's own refresh:** a package unit case for `requireAuth`, plus one browser case in step 1, without pausing the clock.
- **(c) The client-side handshake under `next dev` and on the custom server, in Firefox and WebKit:** one browser case each in step 1.
- **(d) Server actions:** step 2's first check, as section 12 orders.
- **(e) `export *` and TypeScript in the client entry:** the package is TypeScript with named re-exports only, so the package's own build and the example cover it.

85%.

**S7. No change to the two steps, their order or their review sizes.** Step 1 (still at security review) gains: S1's `signingOut` member in `@evo-auth/react` with its unit cases; S2's strip, with the marker removed from `redirect=`; S3's guide note; and the browser cases from S1, S6(b) and S6(c). 90%.

Complexity: Medium · Confidence: 85%. Every behaviour step 1 rests on is now measured on 16.4.6, and the rest are cases inside step 1's own tests.

## 14. The readings of records pass 41, ruled (2026-11-16)

Records pass 41 wrote review 19 into the planning records (BRN-0109, REQ-0216 to REQ-0224, ARC-0147 to ARC-0154, IMP-0123 and IMP-0124, TST-0229 to TST-0238). The lead put seven of its readings and two questions of the lead's own to the author, who checked N2 and N5 against main `a614feb0`. Where this section and the records' text disagree, this section wins until the records are brought in line.

- **N1. Step 1 gets one browser case for the server action.** Step 1 builds `requireAuthForAction()`, `useFreshSession` and the example's protected action, with their unit tests. `nextjs-session.spec.ts` gets one browser case that presses that action twice: once while signed in, and once after the token has expired (the hook refreshes once and the action then succeeds). Step 2's `nextjs-actions.spec.ts` holds the fuller set and its first check, on the server example and then on Convex.
- **N2. IMP-0123 is built beside IMP-0119, from main.** It needs nothing of IMP-0119's code: `signingOut` lives in `manager.ts`, `types.ts` and `useAuth.ts`, and reads no username field. The Next example's pages render the same components as main. Whichever merges second reruns `pnpm test:react test/provider test/hooks` and the export check on the joined result. The `depends_on` link becomes that sentence.
- **N3.** Each Next example takes the page list of its own TanStack counterpart.
- **N4.** `docs/supported-versions.md` gets no Next.js row in step 1; the page gets a sentence outside the table naming Next.js 16.4 and later with the App Router. The row comes from review 21's release gates.
- **N5. `signingOut` is set in exactly one place, and three spec files are rerun, not one.**
  - It's set only in the provider's `signOut()`, the one call that navigates to `afterSignOutUrl`.
  - It stays false on every other path into a signed-out state, and in particular for "Sign out everywhere": `browser.spec.ts:334` shows that path settles in place with no navigation. If the flag were set there, `AuthRefresh` would skip its refresh, and a Next page would keep showing server-rendered data.
  - A unit case covers this: "Sign out everywhere" leaves `signingOut` false.
  - The files rerun once with step 1's own specs: `signout.spec.ts`; `browser.spec.ts`, for the "Sign out everywhere" case; `unlink-signs-out.spec.ts`. `passkeys.spec.ts` and `second-provider.spec.ts` click Sign out only as a step on the path `signout.spec.ts` covers, so they aren't rerun. No hub spec clicks sign-out.
- **N6. The builder has a VM of its own** (the fleet-vm skill) for `next build`, `next start` and one Chromium run of its two spec files, so the hand-over isn't blind, and closes it at hand-over. The three-engine run, the headed run for a real hidden tab (section 13 S6 a) and the screenshots stay with the VM agent after the hand-over, under review 18 section 13's three conditions: in particular, the VM agent may fix a spec's selectors or set-up but never weakens an assertion.
- **N7. Next's telemetry.** The example's scripts and every command the builder and the VM agent run set `NEXT_TELEMETRY_DISABLED=1`. The guide names both ways a developer turns it off: `NEXT_TELEMETRY_DISABLED=1`, and `next telemetry disable`. The package itself never sets it for a developer's app.

Confidence: 88%.

## 15. Rulings on the build of step 1 (2026-11-16)

The builder's hand-over (`temp/nextjs-step-1/handover.md`, branch `t3/nextjs-step-1` at `d812fc30`) listed five places where the design, a ruling or a record and the build differ, and fourteen choices of its own. The spec's author read the hand-over, `gates.tsx` and the request builder in `create-evo-auth.ts` on that commit and ruled as below. Everything stands as built except A5, which adds one fix to this task.

- **A1. The browser stack is a worker-scoped fixture, as the server stack is.** REQ-0222 and section 9 said each example gets its own Playwright `webServer` entry; the repository has none, and `tests/acceptance/app/nextjs-stack.ts` follows the server stack's shape. It shares ports 3010 and 3011 with the TanStack server stack, which relies on the run having one worker, so **the fixture refuses with a message naming the port when that port is taken**, and never fails later in an obscure way.
- **A2. Expiry in the browser cases is made by dropping the session cookie,** not by a shortened token life. For `getAuth`, a dropped session cookie takes the same path as an expired token: both fall through to the uat rule (`packages/core/src/server/index.ts`). TST-0233 says so.
- **A3. Section 13 S6 c reads:** the client-side handshake case runs on the example's development server (the custom server with `dev: true`, what `pnpm dev` runs) and on the custom server with a production build. Bare `next dev` under each bundler renders, signs in and follows one link.
- **A4.** IMP-0123's path list names `examples/nextjs-server/.gitignore` in place of the root `.gitignore`.
- **A5. `RedirectToSignIn` does nothing while the provider's `signingOut` is true.**
  - The builder measured a second cause of S1's fault. A page that renders `RedirectToSignIn` (`packages/react/src/controls/gates.tsx`) runs its effect once `isSignedIn` turns false, after `signOut()` has called `location.assign(afterSignOutUrl)`, and its navigation to `signInUrl` replaces that one.
  - The fix is in this task, because the task adds `signingOut`. It comes with a unit case in `packages/react/test/controls` (signing out on a page that renders `RedirectToSignIn` navigates only to `afterSignOutUrl`) and a browser case on `examples/tanstack-server` (Sign out from the protected page lands on `afterSignOutUrl`, in three engines). The files it changes join the task's path list.
  - The Next.js protected page stays without `RedirectToSignIn`: `requireAuth()` already protects it on the server, and N3 is about which pages exist, not every component on them. The guide's sentence becomes advice, not a warning: "A page that `requireAuth()` protects doesn't need `RedirectToSignIn`."
  - S1's own rule stands. The spike's protected page did not render `RedirectToSignIn`, so its WebKit fault came from `router.refresh()`. Both causes are real, and both components hold off while `signingOut` is true.
  - If a measurement shows the TanStack examples already landing on `afterSignOutUrl`, nothing changes: the race depends on timing, and the new browser case stays as a guard.
- **B. Core's two additions are as designed:** `SignedOutState.handshakeLocation` (section 12 Q3) and the root export of `validateRedirect` with its two types (section 12 Q10). A document request still gets the 307.
- **C. The builder's fourteen choices are confirmed.** The ones with a reason worth keeping:
  - **C1.** `AuthRefresh` takes `publicConfig` as a required prop. The layout already holds it, and the alternative would widen `useAuth` for one parameter.
  - **C5.** `getAuth()` with no request builds one from `next/headers`: a POST when an `Origin` header is present, otherwise a GET, on a placeholder origin. This is safe for `requireAuthForAction()` and for a route handler. Browsers send `Origin` on every POST and never on a same-origin GET, so a server action always reads as a write and REQ-0031's origin rule applies; the app's own origin is allowed by default, and a sibling subdomain's is refused. A cross-origin GET read as a write only loses the handshake offer. The placeholder origin is never read: core takes only the path and query from the address, and the origin rule reads the header.
  - **C9.** The development mailbox's list answers only for a loopback Host, no `Forwarded` header and a loopback `X-Forwarded-For`. That header is the custom server's socket address, so it can be trusted, and the Host check stops DNS rebinding.
  - **C13.** Sampling the headings inside the page is the more faithful measure.
- **D. The example's settings match its counterpart's.** With username sign-in step 1 on main, `examples/nextjs-server/shared/auth-config.ts` gains `usernames: { enabled: true }`, set when main is joined in.

The full suite in a VM is still owed before the merge, because the lockfile changed.

Confidence: 87% (the author's).

## 16. Rulings after the first security review of step 1 (2026-11-16)

Reviewer A built section 15's A5 and A1, fixed the example's nav so it marks the current page, and reviewed the whole diff on `t3/nextjs-step-1` (head `a8c2a0cf`); it reports no new bug or security hole. Four points went to the spec's author, who read `confirmDelete` in `userProfile.tsx` and `docs/nextjs.md` lines 36 to 50 on that commit.

- **R1. `signout.spec.ts`: the product stands, and the case is fixed.**
  - The case failed in Chromium and WebKit, on main's unchanged code too, on a logged 401 from `/auth/organizations`. Reviewer A's traces show why: the case signs out in one tab while a second tab is still loading its route module. That tab's provider starts about 290 ms after the broadcast and never receives it; it starts from its server-rendered signed-in state, its first requests get 401, and the 401 signs it out. Firefox passes only because it does not log the 401.
  - A real person who presses Sign out while another tab is still loading ends with that tab signed out, through its own 401. The cost is a moment of the server-rendered page and a console line they never see. Changing the provider's start-up order in every app to remove that line is not worth it.
  - The case waits for the second tab to hydrate before the first tab signs out, so it tests the broadcast it says it tests. The loading-tab state is logged as triage with this reason.
- **R2. TST-0234, the really hidden tab, is run by hand in a VM.** Headed in the VM's desktop, Playwright left `visibilityState` at "visible" in all three engines under every method tried (a window behind another, focus emulation off, a CDP minimise, Chromium without Playwright's backgrounding flags, a real `target=_blank` tab, an xdotool minimise), so the automated case skips itself and proves nothing.
  - Through the fleet-vm skill, a browser launched by hand, not by Playwright, on the VM's desktop; mouse and keyboard on the browser's own tab bar make a real second tab and send it to the background. While that tab is hidden, the other tab signs out.
  - Recorded: a small on-page log of `visibilitychange` events and `document.visibilityState`; `AuthRefresh`'s console line; a screenshot of the hidden tab after it is brought back. Once per browser the VM has; an engine the VM cannot run by hand is named as not proven.
  - TST-0234 records this as a hand-run check with its evidence. The skipping automated case is removed. The headless case with `visibilityState` overridden stays.
- **R3. Deleting the account on a page `requireAuth()` protects is a bug, fixed in this task.** `UserProfile`'s Delete account went signed out with `signingOut` false and then navigated to `afterSignOutUrl`; on a Next.js page `AuthRefresh`'s `router.refresh()` can race that navigation and land the person on sign-in. A profile page behind `requireAuth` is an ordinary set-up, and the race is the one section 15 A5 fixed for `signOut()`.
  - **N5's rule, restated:** `signingOut` is set on every path where this tab itself navigates to `afterSignOutUrl`. Today that is `signOut()` and `UserProfile`'s account deletion. It is never set where the tab settles in place: "Sign out everywhere", an unlink, or a 401 from elsewhere.
  - The provider gains an internal method on its context, not on `useAuth`, that sets `signingOut` and publishes. `confirmDelete` calls it after the 200 and before its `getToken({ force: true })`, so the signed-out snapshot already carries the flag and `AuthRefresh` and `RedirectToSignIn` both hold off.
  - Tests: in `@evo-auth/react`, a successful delete leaves `signingOut` true and a refused delete leaves it false; in `@evo-auth/nextjs`, `AuthRefresh` makes no refresh on that sequence; the existing delete browser case is rerun.
- **R4. The guide's first run uses the custom-server recipe,** because it is the one that works on a bare localhost. Section 12's "the guide's first recipe is a header the edge overwrites" applies to the deployment section, which keeps the edge header first. `docs/nextjs.md`'s local walk-through switches to the custom server and says the edge recipe is for deployment. The troubleshooting section gains one line: every `/auth` request refused with `proxy_refused` means the client address is empty, and the fix is to check which recipe is in use.

Confidence: 85% (the author's).

### After records pass 42 (2026-11-16)

- **R17. The existing delete cases to rerun are two:** `server-account.spec.ts` and the deletion case in `passkeys.spec.ts`. Both press `UserProfile`'s `confirmDelete`, which R3 changed.
- **C1. Corrected.** Section 15 A5 named `packages/react/test/controls`, a folder that does not exist. The case is in `packages/react/test/hooks/controls.test.tsx`, and the records name only that file.

## 17. The admin page, ruled after the last review round of step 1 (2026-11-16)

The fifth review round joined main (`39fbef10`) and found that main's `99666640` had given `examples/tanstack-server` an admin page while `examples/nextjs-server` has none (ledger L22). Section 8 lists admin among the pages both Next examples carry, and N3 repeats it. The lead put four questions to the author, who ruled:

- **P1. The Next.js server example gets the admin page before IMP-0123 merges.** Merging without it would ship the task short of its own design, so it is not a follow-up task. The five-round loop is not reopened: the page is agreed scope that was never built, not a fix to a finding. A new builder writes it, and one reviewer reviews only that addition, with its own round limit.
- **P2. A new entry, `@evo-auth/nextjs/admin`.** `packages/nextjs/src/admin.ts` is a `"use client"` module with one named re-export, `export { AdminPanel, type AdminPanelProps } from "@evo-auth/react/admin";`. The package's exports and the API check gain the entry.
  - It is needed because `@evo-auth/react/admin` has no `"use client"` line and uses hooks, so a server page cannot import it directly.
  - The example does not write its own `"use client"` boundary file: the package exists so a Next app does not have to, which is why `./client` exists.
  - As a separate entry it keeps the admin code out of other pages' bundles, as the TanStack route does.
- **P3. The page.** `app/admin/page.tsx` is a server component that renders `<AdminPanel />` from the new entry.
  - No `evo.requireAuth`: the TanStack page has none. The server checks every `/admin` call, and the panel shows "Not available" to anyone not listed. A redirect here would make the two examples behave differently under the same cases.
  - No header link, as on TanStack.
- **P4. What proves it.**
  - A new `tests/acceptance/app/nextjs-usernames-admin.spec.ts` runs `usernameAdminCases(test, "nextjs")` through an `AdminStack` built from the Next fixtures: `signIn` uses `signInWithGithub`, `answerAs` uses the fake GitHub as `server-fixtures` does, and `NextStack` gains `listAdmins`, which rewrites the copy's config file and restarts `evo-auth-server` the way `server-stack.ts` does.
  - It runs both cases in three engines on the default setup, plus Chromium on `next-start-webpack`: section 12 point 9's failure was specific to webpack, and the new entry is that kind of `"use client"` re-export.
  - `nextjs-shots.spec.ts` gains `/admin`, signed in as an administrator, and the captured view is looked at.
  - The example: `shared/auth-config.ts` gets `admins: { userIds: [] }` with the TanStack comment; the README gets the matching `/admin` paragraph, naming `app/admin/page.tsx`; the stylesheet gets the same two rules (the wider column and the h1 exclusion) on the Next example's own content wrapper.
  - `docs/nextjs.md` gets a short admin section: the import from `@evo-auth/nextjs/admin`, and one sentence on why the page needs no `requireAuth`.
  - The TanStack admin specs are not rerun for it: the reviewer ran both on the joined branch.
- **P5. The same holds for IMP-0124.** `examples/tanstack-convex` has `src/routes/admin.tsx` on main, so the Convex Next example carries the admin page from the start: the same page, config, CSS and README paragraph, and a Next-on-Convex spec that runs `usernameAdminCases` with the Convex stack's `listAdmins`.

Confidence: 85% (the author's).

### After the build of the admin page (2026-11-16)

The builder left `t3/nextjs-step-1` at `1516bb77`. The build departs from P4 in four places; the lead put them to the author, who ruled.

- **Q1. The setup stands as built.** The shared file holds one case, not two ("both cases" was the author's error). It signs a person up by email and reads the code from the development mailbox, which a production build answers with 404, so the spec runs on `custom-dev` in three engines. 90%.
- **Q2. The webpack runs stand as built.** The whole case runs in Chromium on `next-dev-webpack`; on `next-start-webpack` the spec checks that `/admin` signed out renders "Not available". Section 12 point 9 fails on whether webpack's production build resolves the client reference to a `"use client"` re-export; the admin code has no lazy or dynamic imports, so "Not available" rendering there means the entry resolved and its whole module was evaluated. Signing in as an administrator on the production build would test the panel again, not the entry. 85%.
- **Q3. The warm-up failure is a triage note, not a merge blocker.** With `/admin` in `warmUp`, `nextjs-signin.spec.ts`'s password case failed; that line is not committed, and the committed state is clean. It can only happen under `next dev`, which compiles routes when first requested. The author's guess, not checked: compiling the new client entry triggers a development rebuild that reloads the waiting sign-up page, the mechanism of ledger L16. The check that would decide it: warm `/admin`, wait until the development server's build hash stops changing, then run the password case. Nobody adds `/admin` to `warmUp` until this is settled. 80%.
- **Q4. One line changes in the shared helper,** committed before the review (`30a0c73c`): `refusedWith` in `usernames-cases.ts` finds `getByRole("alert")` narrowed by `[data-evo-refusal]`, because a Next.js app's route announcer is a second alert. The other bare `getByRole("alert")` locators in shared case files (`password-cases.ts:117` and `:154`, `email-cases.ts:92`, `second-factor-cases.ts:185` and `:236`) have no Next caller and are fixed in the change that first reuses them from a Next spec. `refusedWith` is called only from `usernames-admin-cases.ts`, so the two TanStack admin specs are rerun in Chromium. 85%.

## 18. The page policy's other origins, ruled for IMP-0124 (2026-11-16)

IMP-0124's builder stopped on a gap: `examples/nextjs-convex`'s browser talks to the Convex deployment over https and a WebSocket, and the policy `evo.proxy` makes has `connect-src 'self'` alone (`create-evo-auth.ts:161` on main `6b238ffa`). The branch (`auth/nextjs-convex`, `528f07b6`) works round it in the example: `proxy.ts` calls `evo.proxy`, then `allowConvex` in `lib/csp.ts` string-replaces `connect-src 'self'` in the response's header and throws when that text is missing; the request's copy is left as the package made it. The author read the package, core's `pagePolicy` (`packages/core/src/server/page-policy.ts`), both TanStack examples' policy files, the branch's example and guide, review 22 sections 7 to 9, the records named below, and Next.js 16.4.6's own nonce parser (`next/dist/server/app-render/get-script-nonce-from-header.js`). This section adds to sections 5 and 12 and to the table of what `createEvoAuth` returns. Where it differs from them, this section wins.

- **V1. The header rewrite is not the product's answer, and the example drops it.** An example is what developers copy. The rewrite matches the package's output as text, so any change to `pagePolicy`'s wording throws on every page of every app that copied it. It leaves the request's policy and the response's policy different. It also teaches apps to edit the security header after the package has made it, where nothing checks what they put in. The product already gives the other answer: both TanStack examples pass `connectSrc` to `pagePolicy` (`examples/tanstack-convex/src/lib/csp.server.ts:44`), and `docs/security-model.md` prints `connect-src 'self' <your Convex origin> <its WebSocket origin>`.

- **V2. `createEvoAuth(config, { target, clientAddress, secrets?, policy? })`.** `policy` is `{ connectSrc?: readonly string[] }` and has nothing else. Leaving it out, or passing an empty list, gives exactly today's policy.
  - It has the same name and place as React Router's `policy` (review 22 D7 a), so the two packages give one answer.
  - It does not take `scriptEval` or `inlineStyles`. The Next.js package sets those itself from `NODE_ENV`, and Next.js sets that variable. Letting an app set them would let it loosen `script-src` and `style-src` in production, and nothing needs that.
  - `createEvoAuth` reads `policy` once, as it reads its other options, and keeps a frozen copy of the list. It throws a `TypeError` when `policy` is not an object, when it has any member other than `connectSrc`, or when core's check refuses an entry (V3). The check runs when `createEvoAuth` runs, not on the first request, so a bad source fails `next build` and start-up. That is not section 12 point 14's case: a bad source is a mistake in the app's code, not a missing secret.

- **V3. Core's `pagePolicy` checks each `connectSrc` entry.** The check is in core, so the Next.js package, the React Router package and the TanStack examples all get the same one. An entry is accepted only when all of these hold:
  - it is a string;
  - its scheme is `https`, `wss`, `http` or `ws`;
  - it equals `new URL(entry).origin`: lower case, no default port, no path, no user, nothing after the host;
  - its host is made only of letters, digits, dots and hyphens, or is a bracketed IPv6 address.

  Everything else throws a `TypeError` that gives the entry's position and never its value, and no policy is returned. That covers:
  - keywords (`'self'`, `'unsafe-inline'`, `'none'`), nonces and hashes;
  - `*`, scheme-only sources (`https:`, `data:`, `blob:`) and wildcard hosts (`https://*.convex.cloud`);
  - paths, and anything holding `;`, `,` or white space;
  - a `connectSrc` that is not an array.

  The host rule is needed because `new URL` alone is not enough: measured on Node 26.3, `new URL("https://*.convex.cloud").origin` and `new URL("https://'self'").origin` each equal their input.

  What an app can never do through this option: add a directive, change any directive other than `connect-src`, remove `'self'`, or add a source that matches more than one exact origin.

  A wildcard is refused on purpose. The app knows its deployment's origin when it builds, and a wildcard widens where an injected script could send data. Both TanStack examples' current values pass (`URL.origin` output, the socket built from `URL.host`, and `ws://localhost:24678`).

- **V4. What stays true of the rest of the policy and of the request's copy.**
  - The sources follow `'self'` in `connect-src`, in the order given. Every other directive is byte for byte the text without the option.
  - The proxy builds one policy string per request and sets that same string on the forwarded request, on the response, and on the handshake 307.
  - Next.js 16.4.6 reads the nonce from the request's `content-security-policy`: it takes the first directive that starts with `script-src` (falling back to `default-src`) and the first `'nonce-…'` source in it. `connect-src` comes after `script-src` and V3 lets no directive in, so the nonce Next reads is the one in `x-nonce`.
  - Section 5's rules (the nonce is fresh for each response, `x-nonce` and `x-evo-url` are always overwritten) are unchanged.

- **V5. The example.**
  - `proxy.ts` goes back to `export const proxy = evo.proxy;` with the matcher literal, as in `examples/nextjs-server`.
  - `lib/csp.ts` keeps one function, `convexOrigins(url): readonly [string, string]`: the deployment's https or http origin and its wss or ws origin, checked by `checkedOrigin` as now. `allowConvex` and its pattern are deleted.
  - `lib/auth.ts` passes `policy: { connectSrc: convexOrigins(process.env.NEXT_PUBLIC_CONVEX_URL) }`.
  - The build already needs that variable (`components/convex-provider.tsx` reads it when its module loads), so this adds no new requirement.

- **V6. The guide.** `docs/nextjs.md`'s Convex section replaces its Content-Security-Policy paragraph and the `allowConvex` snippet with:
  - the `lib/auth.ts` snippet, from the example file and checked by `pnpm check:snippets`;
  - one sentence on what `connectSrc` accepts and refuses (V3);
  - one sentence saying the package puts the same policy on the request and the response;
  - one line: "Don't edit the `Content-Security-Policy` header in `proxy.ts`; pass the origins to `createEvoAuth`."

  The general nonce section gains one sentence: an app that calls another origin from the browser lists it in `policy.connectSrc`.

- **V7. The release gates (IMP-0129).**
  - `EvoAuthOptions` in `@evo-auth/nextjs` is a changed declaration (`createEvoAuth` names it).
  - IMP-0124 adds an `[Unreleased]` line to `CHANGELOG.md` under `### Changed`, marked not breaking: "`createEvoAuth` in `@evo-auth/nextjs` takes `policy: { connectSrc }`; `pagePolicy` in `@evo-auth/core` refuses a `connectSrc` entry that is not an exact http, https, ws or wss origin." The second half is behaviour behind an unchanged declaration, which `check:api` cannot see (`docs/upgrading.md`), so it is written by hand.
  - The policy text is in none of the wire-surface tables, so no wire snapshot changes.
  - Whichever of IMP-0124 and IMP-0129 merges second runs `pnpm build` and `node tests/acceptance/exports/check-exports.mjs` on the joined result. (IMP-0129 merged first, as `200b2b94`, so this falls to IMP-0124.)

- **V8. React Router (IMP-0126, IMP-0127) meets the same gap and has one answer with this.**
  - The Convex slice passes the deployment's two origins in `policy.connectSrc`. The server example passes Vite's live-reload socket the same way (D5).
  - Its `createEvoAuth` builds the policy once at construction to run V3's check, as V2 does.
  - D7 a's `scriptEval` and `inlineStyles` are not changed here. That package cannot see Vite's development flag, so the app passes them, and its guide shows them set only from `import.meta.env.DEV`.

- **V9. Who builds it.** This branch builds it, before it merges.
  - It first joins main, which carries IMP-0125's `pagePolicy` and has dropped the package's own `csp.ts`.
  - The files under `packages/` are reviewed at security size, because they are the security control. The example and the guide stay at normal review.
  - The branch's lockfile already changed, so the full suite in a VM is owed once before the merge (DEC-0011), as section 15 said for step 1. This change adds no further run.

- **V10. What proves it.**
  - **Core,** `packages/core/test/server/page-policy.test.ts`. Accepted: `https://a.convex.cloud`, `wss://a.convex.cloud`, `http://127.0.0.1:3210`, `ws://localhost:24678` and `http://[::1]:3210`, in order after `'self'`, with every other directive equal to the policy made without them. Refused, each with a `TypeError` and no policy:
    - `*`, `https:`, `data:` and `https://*.convex.cloud`;
    - `'self'` and `'unsafe-inline'`;
    - `https://a.com/`, `https://A.com`, `https://a.com:443` and `https://user@a.com`;
    - a non-string, and a non-array.

    The case that must fail: `https://a.com; script-src 'unsafe-inline'` is refused.
  - **The package,** `packages/nextjs/test/proxy/proxy.test.ts`:
    - with `connectSrc`, the forwarded request's policy, the response's policy and the handshake 307's policy are the same string;
    - its `connect-src` is `'self'` then the two sources;
    - every other directive equals the policy made without the option;
    - the nonce in `script-src` equals `x-nonce`;
    - `createEvoAuth` throws when it is called with the injected entry above, with `policy: { scriptEval: true }` and with `policy: null`.
  - **The example,** `test/csp.test.ts` is rewritten for `convexOrigins` (http to ws, https to wss, the variable's refusals).
  - **Browser,** no new case: the existing case where the `whoami` query answers in the browser (TST-0237) already needs the WebSocket to the deployment, and now runs with the option in place of the rewrite.
  - **Reruns:** `examples/tanstack-convex/test/start/csp-build.test.ts`, because those values now pass through the check.

**Records:** REQ-0216, REQ-0217, REQ-0222, REQ-0224, REQ-0227, ARC-0148, ARC-0153, ARC-0154, ARC-0155, ARC-0158, IMP-0124 and TST-0237 carry this section, and TST-0257 is its new test record. REQ-0223, REQ-0225, TST-0236, TST-0238, IMP-0126 and IMP-0127 need no change: IMP-0126 gets the check through core, and ARC-0158 carries V8.
**What the author checked:** on main `6b238ffa`, `page-policy.ts` (no check on `connectSrc`), `create-evo-auth.ts` lines 129 to 178 (one policy string set on the request, the response and the 307), both TanStack examples' `csp.server.ts`, `packages/nextjs/test/proxy/proxy.test.ts`, `docs/security-model.md:193` and `CHANGELOG.md`; on the branch `528f07b6`, `proxy.ts`, `lib/csp.ts`, `lib/env.ts`, `test/csp.test.ts`, `components/convex-provider.tsx` and `docs/nextjs.md`; the installed Next.js 16.4.6 source for the nonce parser and its callers; and, on Node 26.3, a probe of `new URL(...).origin` for wildcard, quoted, upper-case, default-port, path, user and `;` inputs. Not checked: the Next.js guide online (the installed source stood in for it), and browsers' handling of repeated directives, which V3 makes moot.

**Confidence:** complexity Low, 85%. What holds it down: V3's host rule refuses any real setup that needs a wildcard (none is known today), and the branch has to join main (IMP-0125) before building, which touches the package files it changes.
