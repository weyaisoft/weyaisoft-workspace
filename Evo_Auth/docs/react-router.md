# React Router guide

This page is for a developer adding Evo Auth to a React Router app in framework mode that signs people in on the standalone server, `@evo-auth/server`. The working reference is `examples/react-router-server/`: its files are the ones on this page, with more pages around them, and its browser tests are what back the claims here.

You need React Router 8.5 or later in framework mode, with server rendering on, Vite 7 or later, Node (React Router asks for 22.22 or later; the example runs 26.3), and the server package set up as in the [server guide](server.md). `@evo-auth/react-router` asks for `react-router ^8.5.0`, `react >=19.2.7`, `@evo-auth/core` and `@evo-auth/react`; it was built and measured on React Router 8.5.1 with Vite 8.3.8 and Express 5.3.0.

## The pieces

| Piece | File | What it does |
| --- | --- | --- |
| Shared config | `app/lib/auth-config.ts` | One `validateConfig` object, used by the app and by the server. It reads no environment variable. |
| Auth module | `app/lib/auth.server.ts` | `createEvoAuth`: the middleware, the auth route, the session reads. Server only. |
| Root route | `app/root.tsx` | The middleware, a loader handing the state to `AuthProvider`, and `AuthRefresh`. |
| Routes | `app/routes.ts` | The auth route at `auth/*`, the pages under a layout, and a splat route for unknown paths. |
| Auth route | `app/routes/auth.ts` | Relays `/auth/*` to the server, for every method. |
| Layout and error page | `app/routes/layout.tsx` | The pages' shared layout, and the error page for a 404 or a 405. |
| Unknown paths | `app/routes/not-found.tsx` | A 404 from a loader, so the middleware runs for an unknown path too. |
| Document entry | `app/entry.server.tsx` | The nonce on React Router's scripts. |
| The app's server | `server.ts` | Express in front of React Router, with the client's socket address. See [the client address](#the-client-address). |
| A protected page | `app/routes/protected.tsx` | `requireAuth` in its loader; an action with `requireAuthForAction` and a form through `useFreshFetcher`. |
| A panel's data | `app/routes/me.ts` | `readAuth` for a fetcher, answering its own 401. |
| The server's settings | `server/settings.ts`, `evo-auth.server.mjs` | What `evo-auth-server start` reads: the same config, where it listens. |

Install the packages in the app: `@evo-auth/core`, `@evo-auth/react`, `@evo-auth/react-router`, `@evo-auth/server`, `express` and `@react-router/express`, beside React Router's own (`react-router`, `@react-router/node`, `@react-router/dev`, `isbot`, `vite`).

## The files

### The shared config

```ts mount=react-router-app file=app/lib/auth-config.ts
import { github, validateConfig } from "@evo-auth/core";

// publicUrl is the app's own origin plus /auth: the browser only ever talks to the app. devMode gives the cookies names
// a browser accepts on http://localhost; leave it out in production. Under a basename, basePath and signInUrl are full
// paths that include it (basePath "/app/auth", signInUrl "/app/sign-in"): the package adds no basename of its own.
export const authConfig = validateConfig({
  publicUrl: "http://localhost:3000/auth",
  cookies: { devMode: true },
  providers: [github()],
});
```

### The auth module

`createEvoAuth` validates the config and the options when the module loads. It reads the secrets from the environment the first time a request needs them, so `react-router build` needs none: `EVO_AUTH_PUBLIC_KEYS` for reading sessions, `EVO_AUTH_PROXY_SECRET` for relaying. The `.server` suffix makes React Router refuse to put the module, and with it the config and core, in the browser bundle. `policy` turns on what Vite's development server needs beyond the production policy: the inline styles it injects and its live-reload socket.

```ts mount=react-router-app file=app/lib/auth.server.ts
import { publicConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/react-router";

import { authConfig } from "./auth-config";

export const evo = createEvoAuth(authConfig, {
  // The origin of the Evo Auth server, never derived from publicUrl.
  target: "http://127.0.0.1:3011",
  policy: import.meta.env.DEV ? { inlineStyles: true, connectSrc: ["ws://localhost:24678"] } : {},
});

/** The browser's part of the config, made on the server and handed to the page by the root loader. */
export const browserConfig = publicConfig(authConfig);
```

### The root route

The root's middleware reads the session once per request and stores it; loaders read it with `context.get(evo.authContext)`. On a page load whose token has expired it answers with a 307 to the handshake, carrying the page headers and the policy. It leaves everything under `basePath` alone.

The root has a loader, so every client-side navigation asks the server and runs the middleware. The loader hands the state and the browser's config to `AuthProvider`; neither is built in the browser, so the root's browser bundle holds no core code. With no loader data (the root loader itself failed), the page renders its error with no provider. `AuthRefresh` keeps the server-rendered page in step with the provider: when the session ends in another tab it reloads a hidden tab and revalidates a visible one, and it revalidates when the active organisation changes. `<Links nonce={documentNonce()} />` gives the links the nonce in the browser too (see [The nonce](#the-nonce)).

```tsx mount=react-router-app file=app/root.tsx
import { AuthProvider } from "@evo-auth/react";
import stylesheet from "@evo-auth/react/styles.css?url";
import { AuthRefresh, documentNonce } from "@evo-auth/react-router/client";
import type { ReactNode } from "react";
import { type LoaderFunctionArgs, Links, Meta, type MiddlewareFunction, Outlet, Scripts, ScrollRestoration, useRouteLoaderData } from "react-router";

import { browserConfig, evo } from "./lib/auth.server";

export const middleware: MiddlewareFunction<Response>[] = [evo.middleware];

export function loader({ context }: LoaderFunctionArgs) {
  return { auth: context.get(evo.authContext), publicConfig: browserConfig };
}

export const links = () => [{ rel: "stylesheet", href: stylesheet }];

export function Layout({ children }: { readonly children: ReactNode }): ReactNode {
  const data = useRouteLoaderData<typeof loader>("root");
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <Meta />
        <Links nonce={documentNonce()} />
      </head>
      <body>
        {data === undefined ? (
          children
        ) : (
          <AuthProvider initialState={data.auth} publicConfig={data.publicConfig}>
            <AuthRefresh />
            {children}
          </AuthProvider>
        )}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App(): ReactNode {
  return <Outlet />;
}

export function ErrorBoundary(): ReactNode {
  return <h1>Something went wrong</h1>;
}
```

### The routes

The pages sit under one layout route whose error page shows a 404 or a 405. After a request fails, React Router runs only the loaders above the nearest error boundary, so with the boundary on that layout and not on the root, the root loader still runs and the error page has the session. The splat route at the end of the pages makes an unknown path match a route, so the middleware and the root loader run for it too.

```ts mount=react-router-app file=app/routes.ts
import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  layout("routes/layout.tsx", [
    index("routes/home.tsx"),
    route("protected", "routes/protected.tsx"),
    route("sign-in", "routes/sign-in.tsx"),
    route("*", "routes/not-found.tsx"),
  ]),
  route("auth/*", "routes/auth.ts"),
  route("me", "routes/me.ts"),
] satisfies RouteConfig;
```

### The auth route

React Router sends GET, HEAD and OPTIONS to a resource route's loader and POST, PUT, PATCH and DELETE to its action; any other method gets 405. Both relay to the Evo Auth server, with the client address `server.ts` put in the context, and make any relative `Location` in the answer absolute on `publicUrl`'s origin (React Router would otherwise add the basename to it a second time). Write two plain exports: React Router 8.5's build refuses `export const { loader, action } = …`.

```ts mount=react-router-app file=app/routes/auth.ts
import { evo } from "../lib/auth.server";

export const loader = evo.authLoader;
export const action = evo.authAction;
```

### The layout and the error page

```tsx mount=react-router-app file=app/routes/layout.tsx
import { SignedIn, SignedOut, UserButton } from "@evo-auth/react";
import type { ReactNode } from "react";
import { Link, Outlet, isRouteErrorResponse, useRouteError } from "react-router";

function Header(): ReactNode {
  return (
    <header>
      <Link to="/">Home</Link> <Link to="/protected">Protected</Link>
      <SignedIn>
        <UserButton />
      </SignedIn>
      <SignedOut>
        <Link to="/sign-in">Sign in</Link>
      </SignedOut>
    </header>
  );
}

export default function PageLayout(): ReactNode {
  return (
    <>
      <Header />
      <main>
        <Outlet />
      </main>
    </>
  );
}

export function ErrorBoundary(): ReactNode {
  const error = useRouteError();
  return (
    <>
      <Header />
      <main>
        <h1>{isRouteErrorResponse(error) && error.status === 404 ? "Page not found" : "Something went wrong"}</h1>
      </main>
    </>
  );
}
```

### Unknown paths

The component is never rendered; it is there because a route with a loader and no component would be a resource route.

```tsx mount=react-router-app file=app/routes/not-found.tsx
import { data } from "react-router";

export function loader(): never {
  throw data(null, { status: 404 });
}

export default function NotFound(): null {
  return null;
}
```

### The document entry

React Router's default Node entry, with the nonce: `documentSetup` gives the nonce the middleware made for this request, and for a request the middleware did not see it makes one and gives the page headers and the policy, which the entry sets.

```tsx mount=react-router-app file=app/entry.server.tsx
import { PassThrough } from "node:stream";

import { createReadableStreamFromReadable } from "@react-router/node";
import { isbot } from "isbot";
import { renderToPipeableStream } from "react-dom/server";
import { type EntryContext, type RouterContextProvider, ServerRouter } from "react-router";

import { evo } from "./lib/auth.server";

export const streamTimeout = 5_000;

export default function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  loadContext: RouterContextProvider,
): Promise<Response> {
  const { nonce, headers } = evo.documentSetup(loadContext);
  for (const [name, value] of Object.entries(headers)) responseHeaders.set(name, value);
  return new Promise((resolve, reject) => {
    const userAgent = request.headers.get("user-agent");
    const ready = userAgent !== null && isbot(userAgent) ? "onAllReady" : "onShellReady";
    const { pipe, abort } = renderToPipeableStream(<ServerRouter context={routerContext} url={request.url} nonce={nonce} />, {
      nonce,
      [ready]() {
        const body = new PassThrough();
        responseHeaders.set("Content-Type", "text/html");
        pipe(body);
        resolve(new Response(createReadableStreamFromReadable(body), { headers: responseHeaders, status: responseStatusCode }));
      },
      onShellError: reject,
    });
    setTimeout(abort, streamTimeout + 1000);
  });
}
```

### The app's server

`react-router-serve` and `react-router dev` give the app no access to the socket, so the app runs behind a server of its own: Express, with Vite in middleware mode for development. `getLoadContext` puts the socket's address in the context under `clientAddressContext`, which has no default on purpose. `trust proxy` stays off while nothing stands in front of the app. Run it with `node server.ts` for production and `node --conditions=development server.ts --dev` for development: without the flag Node loads React Router's production copy for this file and the package, beside the development copy Vite loads for the app, and every page fails with "useRevalidator must be used within a data router".

```ts mount=react-router-app file=server.ts
import { clientAddressContext } from "@evo-auth/react-router";
import { createRequestHandler } from "@react-router/express";
import express, { type Request } from "express";
import { RouterContextProvider, type ServerBuild } from "react-router";

const dev = process.argv.includes("--dev");
process.env.NODE_ENV ??= dev ? "development" : "production";

function getLoadContext(req: Request): RouterContextProvider {
  const context = new RouterContextProvider();
  // The TCP peer's address: never req.ip, never a forwarding header.
  context.set(clientAddressContext, req.socket.remoteAddress ?? "");
  return context;
}

const app = express();
app.set("trust proxy", false);

if (dev) {
  const vite = await import("vite").then((module) => module.createServer({ server: { middlewareMode: true } }));
  app.use(vite.middlewares);
  app.use(async (req, res, next) => {
    const build = (await vite.ssrLoadModule("virtual:react-router/server-build")) as ServerBuild;
    return createRequestHandler({ build, getLoadContext })(req, res, next);
  });
} else {
  const build = (await import(new URL("./build/server/index.js", import.meta.url).href)) as ServerBuild;
  app.use(express.static("build/client"));
  app.use(createRequestHandler({ build, getLoadContext }));
}

app.listen(3000, "127.0.0.1");
```

### A protected page

Protection comes only from a route's own loader calling `requireAuth`: a route without one is not protected on a client-side navigation. Signed in, `requireAuth` returns the state. Signed out on a client-side navigation whose token has expired, it throws `redirectDocument` to the handshake, so the browser loads the handshake as a document: one rotation, then back to the page. Otherwise signed out, it throws a redirect to the sign-in page with `redirect=` this page. Every redirect it throws is absolute, on `publicUrl`'s origin.

An action reads the session with `requireAuthForAction`, which never redirects: with an expired token it gives a 401 holding `{ ok: false, error: "unauthenticated" }`, which the action returns as it is. A 4xx answer makes React Router revalidate nothing, so the page stays and the form keeps its input. `useFreshFetcher` is `useFetcher` for such a form: it keeps each submission the fetcher makes, from `fetcher.Form` or `fetcher.submit`, and on that answer it refreshes the token once and submits it once more. A protected form uses this fetcher: a navigation `<Form>` and `useSubmit` are not covered.

A protected route's `shouldRevalidate`, if it has one, returns `defaultShouldRevalidate` except in its own specific cases, and never `false` always: otherwise neither `AuthRefresh` nor Back runs its loader again after a sign-out.

```tsx mount=react-router-app file=app/routes/protected.tsx
import { useFreshFetcher } from "@evo-auth/react-router/client";
import type { ReactNode } from "react";
import { type ActionFunctionArgs, type LoaderFunctionArgs, useLoaderData } from "react-router";

import { evo } from "../lib/auth.server";

export async function loader(args: LoaderFunctionArgs) {
  const auth = await evo.requireAuth(args);
  return { name: auth.user.name };
}

export async function action(args: ActionFunctionArgs) {
  const session = await evo.requireAuthForAction(args);
  if (!session.ok) return session.response;
  const form = await args.request.formData();
  return { ok: true, saved: String(form.get("note") ?? "") } as const;
}

export default function ProtectedPage(): ReactNode {
  const { name } = useLoaderData<typeof loader>();
  const fetcher = useFreshFetcher();
  return (
    <>
      <h1>Signed in as {name}</h1>
      <fetcher.Form method="post">
        <input name="note" />
        <button type="submit">Save</button>
      </fetcher.Form>
    </>
  );
}
```

### A panel's data

`requireAuth` is for page loaders only: its reload goes to the URL the request named, which for a fetcher's load is the fetcher's URL, and for a resource route is its raw answer. A loader reached by `fetcher.load`, and any resource route, uses `readAuth` instead, which returns the state with no redirect, and answers its own 401. The panel then shows its signed-out state; the provider's own refresh and `AuthRefresh` bring the page along.

```ts mount=react-router-app file=app/routes/me.ts
import { type LoaderFunctionArgs, data } from "react-router";

import { evo } from "../lib/auth.server";

export async function loader(args: LoaderFunctionArgs) {
  const auth = await evo.readAuth(args);
  if (auth.state !== "signed-in") return data(null, { status: 401 });
  return { name: auth.user.name };
}
```

```tsx mount=react-router-app file=app/routes/me-panel.tsx
import { type ReactNode, useEffect } from "react";
import { useFetcher } from "react-router";

export function MePanel(): ReactNode {
  const fetcher = useFetcher<{ name: string } | null>();
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data === undefined) void fetcher.load("/me");
  }, [fetcher]);
  return <p>{fetcher.data ? `Signed in as ${fetcher.data.name}` : "Not signed in"}</p>;
}
```

### The server's settings

The Evo Auth server reads the same config. Its options file, `evo-auth.server.mjs`, is the example's: copy it with `server/settings.ts` and `server/resolve-ts.mjs`, which lets Node load the app's TypeScript config. The server's secrets go in its own environment; the [server guide](server.md) lists them, and `examples/react-router-server/README.md` shows the commands that make them. The app's environment needs `EVO_AUTH_PUBLIC_KEYS` and `EVO_AUTH_PROXY_SECRET`, the same values as the server's.

```ts mount=react-router-app file=server/settings.ts
import { authConfig } from "../app/lib/auth-config";

export const config = authConfig;

/** Where the Evo Auth server listens: the loopback address only. */
export const listen = { host: "127.0.0.1", port: 3011 } as const;
```

## The client address

The auth endpoints rate-limit sign-in, email codes and resets by the client's address, so the address must be one a client cannot choose. No recipe here reads a forwarded-for header a client can set.

1. **With nothing in front of the app:** the socket's address, as `server.ts` above does, with `trust proxy` off. This is what the example does, in production and in development.
2. **Behind a reverse proxy:** the socket's address is the proxy's, so every client would share one rate-limit bucket. Read the header the proxy overwrites on every request instead (for nginx, `proxy_set_header X-Real-IP $remote_addr;`), and set `trust proxy` to the proxy's own address, never `true`, so that `request.url` carries the browser's protocol and host:

```ts
// server.ts behind nginx on the same machine: the proxy's own address is trusted, nothing else.
app.set("trust proxy", "127.0.0.1");

function getLoadContext(req: Request): RouterContextProvider {
  const context = new RouterContextProvider();
  context.set(clientAddressContext, String(req.headers["x-real-ip"] ?? ""));
  return context;
}
```

Behind an HTTPS proxy, React Router checks an action's `Origin` against the request URL itself (`lib/actions.js`). With `trust proxy` off, the request URL is `http` while the browser's `Origin` is `https`, and every app action answers 400 while the `/auth` POSTs still work, because core's own origin rule reads `Origin` against `allowedOrigins`. Every origin you list in core's `allowedOrigins` must also be in React Router's `allowedActionOrigins`; the package sets neither.

Measured on 8.5.1, with Express 5.3.0 and nginx 1.24 terminating TLS: with `trust proxy` bounded to nginx, an app action and the `/auth` POSTs succeeded and a forged `X-Forwarded-For` did not change the address; with it off, the app action answered 400. Directly on Express, a forged `X-Forwarded-For` (one address, and a list) never reached the auth side, in production and in development.

## The nonce

The middleware gives every response a fresh nonce and a Content-Security-Policy that allows scripts carrying it. `app/entry.server.tsx` passes it to React Router, which puts it on every script it renders, the streamed ones included. A 404 goes through the splat route and a 405 through the middleware, so both carry the same headers; `documentSetup` covers any other request the middleware did not see.

In the browser React Router has no nonce to give `<Links>`, which puts it on every `<link>` on the server (the development server's critical-CSS link included), so React would report a hydration mismatch on every page (React Router issue 15603). `documentNonce()` from `@evo-auth/react-router/client` reads the nonce from the `nonce` property of the scripts React Router rendered, the way React compares it: in a page with a policy the browser empties the attribute and keeps the value in the property. The root route passes it as `<Links nonce={documentNonce()} />`; on the server it is `undefined` and `<Links>` takes the nonce from `<ServerRouter nonce>`. The policy is unchanged and the nonce is written nowhere new.

## Development notes

- **Start Node with `--conditions=development`** for the development server, as `server.ts` above says. `ssr.noExternal` is not a substitute: it changes which copy of the package the app loads, not which copy of React Router `server.ts` loads.
- **`clientAddressContext` is one key per process.** The app's build can hold a copy of the package beside the one `server.ts` imports (React Router's build bundles a package it resolves outside `node_modules`, as a workspace link is), and every copy uses the same key, so the address `server.ts` sets is the one the auth route reads.

## Troubleshooting

- **Every `/auth` request is refused with `proxy_refused`:** the client address is empty. The app runs on a server without `getLoadContext` filling `clientAddressContext` (`react-router-serve` or `react-router dev`), or the header the proxy recipe reads is not set.
- **Every page answers 500 with "useRevalidator must be used within a data router" in development:** Node was started without `--conditions=development`.
- **After a sign-out in another tab, a page still shows signed-in content:** its route has no loader calling `requireAuth`, or its `shouldRevalidate` returns `false`.
- **A `fetcher.load` lands the browser on raw JSON:** its loader calls `requireAuth`; use `readAuth` there.
- **App actions answer 400 behind an HTTPS proxy:** `trust proxy` is off, or the origin is missing from `allowedActionOrigins`.

## What stays out

- **React Server Components mode:** it is unstable in React Router.
- **SPA mode (`ssr: false`), Data mode and Declarative mode:** they have no server to hold the cookies.
- **`react-router-serve` as a source of the client address:** it gives the app none.
- **React Router 7 and Remix 2.**
- **Cloudflare, Deno and the other adapters:** Node only, as for Next.js.
- **The Edge runtime.**

## What the tests prove, and what they do not

The package's unit tests cover the middleware, `requireAuth`, `readAuth`, `requireAuthForAction`, the auth route and `documentSetup` (`packages/react-router/test/server`), and `AuthRefresh`, `useFreshFetcher` and `documentNonce` (`test/client`). The example's tests start its server in production and under `--conditions=development` and show a forged `X-Forwarded-For` never reaches the auth side. The browser cases (`tests/acceptance/app/react-router-signin.spec.ts` and `react-router-session.spec.ts`) are written for Chromium, Firefox and WebKit: the splat route, sign-in by password, passkey and provider, Sign out landing on `afterSignOutUrl`, an expired token on a full load and during a client-side navigation, a fetcher submit after expiry, a `readAuth` fetcher load, a streamed page's nonce, the 404 and 405 pages, a forged `X-Forwarded-For`, sign-out in another tab with Back, a click racing the provider's own refresh, and the development server.

Not measured here: a real deployment (a public host, HTTP/2, a real certificate), Playwright's back-forward cache in Firefox and WebKit, and a really hidden WebKit tab by hand (Chromium and Firefox are checked by hand, in a browser on a VM's desktop; WebKit only headless, with the visibility overridden).

## See also

- [Server guide](server.md): running `@evo-auth/server`.
- [The proxy and the client address](proxy-and-client-address.md): what the proxy sends and keeps.
- [React components](react.md): the components and hooks the pages use from `@evo-auth/react`.
- [Supported versions](supported-versions.md).
