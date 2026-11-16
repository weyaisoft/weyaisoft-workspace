// SPDX-License-Identifier: MIT
// The app server's auth object, made once when the server first loads this module. Server only: "server-only" fails the
// build if a client component reaches it. proxy.ts, the auth route, the layout, the pages and the server actions all use
// this one object.
//
// The route handlers relay /auth/* to the Evo Auth server (server/settings.ts), never to an origin derived from
// publicUrl, with the client address of lib/client-address.ts. Nothing secret is read here: getAuth reads
// EVO_AUTH_PUBLIC_KEYS and the route handlers EVO_AUTH_PROXY_SECRET on first use, so `next build` runs without them.

import "server-only";

import { createEvoAuth } from "@evo-auth/nextjs";

import { serverOrigin } from "../server/settings";
import { authConfig } from "../shared/auth-config";
import { clientAddress } from "./client-address";

export const evo = createEvoAuth(authConfig, { target: serverOrigin, clientAddress });
