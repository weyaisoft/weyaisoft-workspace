// SPDX-License-Identifier: MIT
// The root route: the document shell every page renders into, and the hand-off of the auth state. The middleware reads
// the session once per request (evo.middleware); the loader hands its state, the browser's part of the config and the
// Convex deployment's address, all made on the server, to AuthProvider and the Convex client, so the browser starts from
// them without asking again. The root has a loader, so every client-side navigation asks the server and runs the
// middleware. AuthRefresh keeps the server-rendered pages in step with the provider: it reloads a hidden tab or
// revalidates a visible one when the session ends elsewhere, and revalidates when the active organisation changes.
// ConvexProviderWithEvoAuth sits inside AuthProvider, whose context it reads for the access token the Convex client
// sends. Every page shares the two stylesheets, both served from the app's own origin. <Links> gets the nonce from
// documentNonce in the browser, as it gets it from <ServerRouter nonce> on the server, so the links hydrate as the server
// rendered them.
//
// The pages' header and their error page are on the layout route below (routes/layout.tsx), so a 404 or 405 page still
// has this loader's data. Without it (this loader failed), the document renders the root's error page with no provider.

import { AuthProvider } from "@evo-auth/react";
import { ConvexProviderWithEvoAuth } from "@evo-auth/react/convex";
import evoStylesheet from "@evo-auth/react/styles.css?url";
import { AuthRefresh, documentNonce } from "@evo-auth/react-router/client";
import { ConvexReactClient } from "convex/react";
import { type ReactNode, useState } from "react";
import { Links, Meta, Outlet, Scripts, ScrollRestoration, isRouteErrorResponse, useRouteError, useRouteLoaderData } from "react-router";

import type { Route } from "./+types/root";
import { browserConfig, convexUrl, evo } from "./lib/auth.server.js";
import appStylesheet from "./styles/app.css?url";

export const middleware: Route.MiddlewareFunction[] = [evo.middleware];

export function loader({ context }: Route.LoaderArgs) {
  return { auth: context.get(evo.authContext), publicConfig: browserConfig, convexUrl };
}

export const meta: Route.MetaFunction = () => [{ title: "Example app" }];

export const links: Route.LinksFunction = () => [
  { rel: "stylesheet", href: evoStylesheet },
  { rel: "stylesheet", href: appStylesheet },
];

/** One Convex client for the page, made from the address the server gave. It opens no connection until a query uses it. */
function ConvexClientProvider({ url, children }: { readonly url: string; readonly children: ReactNode }): ReactNode {
  const [client] = useState(() => new ConvexReactClient(url));
  return <ConvexProviderWithEvoAuth client={client}>{children}</ConvexProviderWithEvoAuth>;
}

export function Layout({ children }: { readonly children: ReactNode }): ReactNode {
  const data = useRouteLoaderData<typeof loader>("root");
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links nonce={documentNonce()} />
      </head>
      <body>
        {data === undefined ? (
          children
        ) : (
          <AuthProvider initialState={data.auth} publicConfig={data.publicConfig}>
            <ConvexClientProvider url={data.convexUrl}>
              <AuthRefresh />
              {children}
            </ConvexClientProvider>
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

/** The page for a failure of the root itself, rendered with no provider: the status and a link home. */
export function ErrorBoundary(): ReactNode {
  const error = useRouteError();
  return (
    <main className="content">
      <h1>{isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : "Something went wrong"}</h1>
      <p>
        <a href="/">Go to the home page</a>
      </p>
    </main>
  );
}
