// SPDX-License-Identifier: MIT
// The root layout: the document shell every page renders into, and the hand-off of the auth state. It reads the session
// on the server with evo.getAuth() and gives the state and the browser's part of the config to AuthProvider, so the
// browser starts from them without asking again. ConvexClientProvider sits inside AuthProvider, whose context it reads for
// the token. AuthRefresh keeps the server-rendered pages in step with the provider: it reloads when another tab signs in
// as someone else or signs out, refreshes the server components after a sign-out that settles in place, and strips the
// loop-guard marker after a handshake taken during a client-side navigation. Every page shares the header and the two
// stylesheets, both served from the app's own origin.

import "@evo-auth/react/styles.css";
import "../styles/app.css";

import { publicConfig } from "@evo-auth/core";
import { AuthProvider, AuthRefresh } from "@evo-auth/nextjs/client";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { ConvexClientProvider } from "../components/convex-provider";
import { Header } from "../components/header";
import { evo } from "../lib/auth";
import { authConfig } from "../shared/auth-config";

export const metadata: Metadata = { title: "Example app" };

export default async function RootLayout({ children }: { readonly children: ReactNode }): Promise<ReactNode> {
  const auth = await evo.getAuth();
  const browserConfig = publicConfig(authConfig);
  return (
    <html lang="en">
      <body>
        <AuthProvider initialState={auth} publicConfig={browserConfig}>
          <ConvexClientProvider>
            <AuthRefresh publicConfig={browserConfig} />
            <Header />
            <main className="content">{children}</main>
          </ConvexClientProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
