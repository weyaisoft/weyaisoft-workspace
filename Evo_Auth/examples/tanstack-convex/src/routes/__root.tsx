// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 ARC-0019 ARC-0021 ARC-0024 IMP-0045
// The root route: the document shell every page renders into, and the hand-off of the auth state. The loader reads,
// through a server function, the state the request middleware got from getAuth and the browser's part of the config,
// built on the server by publicConfig; during the server render both are written into the page as data, so the
// browser starts from them without asking again. It runs once per page load: the provider reads them only when it
// mounts. ConvexProviderWithEvoAuth sits inside AuthProvider, whose context it reads for the token. Every page shares
// the header and the two stylesheets, both served from the app's own origin. ReloadOnIdentityChange reloads the page
// when another tab signs in as someone else, so this one never keeps showing the previous user's content.

import { publicConfig } from "@evo-auth/core";
import { AuthProvider, useAuth } from "@evo-auth/react";
import { ConvexProviderWithEvoAuth } from "@evo-auth/react/convex";
import stylesheet from "@evo-auth/react/styles.css?url";
import { HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { ConvexReactClient } from "convex/react";
import { type ReactNode, useEffect } from "react";

import { authConfig } from "../../shared/auth-config.js";
import { Header } from "../components/header.js";
import { middlewareAuthState } from "../lib/auth-state.js";
import appStylesheet from "../styles/app.css?url";

const loadAuthState = createServerFn().handler(({ context }) => ({
  initialState: middlewareAuthState(context),
  publicConfig: publicConfig(authConfig),
}));

// One client for the page. It opens no connection until it is used, so the server render creates none.
const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);

export const Route = createRootRoute({
  loader: () => loadAuthState(),
  shouldReload: false,
  head: () => ({
    meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "Example app" }],
    links: [
      { rel: "stylesheet", href: stylesheet },
      { rel: "stylesheet", href: appStylesheet },
    ],
  }),
  component: RootComponent,
});

function RootComponent(): ReactNode {
  const auth = Route.useLoaderData();
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <AuthProvider initialState={auth.initialState} publicConfig={auth.publicConfig}>
          <ConvexProviderWithEvoAuth client={convex}>
            <ReloadOnIdentityChange />
            <Header />
            <main className="content">
              <Outlet />
            </main>
          </ConvexProviderWithEvoAuth>
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  );
}

/**
 * identityChanged turns true when this tab's refresh answered for a different user, because someone signed in as
 * another account in another tab. The provider has already signed this tab out and never reloads by itself; the page
 * still shows the first user's content, so it reloads and renders for whoever is signed in now.
 */
function ReloadOnIdentityChange(): null {
  const { identityChanged } = useAuth();
  useEffect(() => {
    if (identityChanged) window.location.reload();
  }, [identityChanged]);
  return null;
}
