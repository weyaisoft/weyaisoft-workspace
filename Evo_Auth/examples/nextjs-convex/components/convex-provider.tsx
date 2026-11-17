// SPDX-License-Identifier: MIT
"use client";
// The Convex side of the root layout: one ConvexReactClient for the page, inside AuthProvider, whose context
// ConvexProviderWithEvoAuth reads for the access token. A client component, because the client and the provider are
// browser code; the layout, a server component, renders it. The client opens no connection until a query uses it, so the
// server render of a page creates none. NEXT_PUBLIC_CONVEX_URL is the deployment's API origin; Next.js writes it into the
// build, so a build needs it set. It must be named in full here for that: process.env.NEXT_PUBLIC_CONVEX_URL.

import { ConvexProviderWithEvoAuth } from "@evo-auth/react/convex";
import { ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";

import { checkedOrigin } from "../lib/env";

const convex = new ConvexReactClient(checkedOrigin("NEXT_PUBLIC_CONVEX_URL", process.env.NEXT_PUBLIC_CONVEX_URL));

export function ConvexClientProvider({ children }: { readonly children: ReactNode }): ReactNode {
  return <ConvexProviderWithEvoAuth client={convex}>{children}</ConvexProviderWithEvoAuth>;
}
