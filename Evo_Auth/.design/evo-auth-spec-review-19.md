# Evo Auth spec: review 19 (2026-11-16)

The spec author's design for gap 8 of stage 2 of `.design/competitor-gap-list.md`, Next.js support, asked for by the lead so that the three lanes the owner set on 16 November 2026 have designed, independent work waiting. The gap's second half, React Router, gets its own review 20. Gap 7 (npm, releases, a docs site, a quickstart) comes before it in the list, but its publishing is the owner's call each time and it is asked for separately. This is the full design, in the form reviews 17 and 18 took: usable slices, a state-change walk (section 7), every file a developer writes, and the build order with its checks. The author checked it against the code at main `13863cdd` (`createGetAuth`, `createAuthProxy`, `PAGE_HEADERS`, the TanStack guide and example middleware, the React entry, which has no `"use client"`, and the Playwright config), against npm (the latest Next.js was 16.4.6, published 9 November 2026; the latest React Router 8.5.1) and against the Next.js documentation pages named in each section. Nothing is built yet; it is put to a design attack before any build.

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
- **React Router:** its own design, review 20. Its framework mode has loaders, actions and middleware with different cookie and redirect rules, so it's a separate piece of work.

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
