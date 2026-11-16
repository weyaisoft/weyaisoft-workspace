// SPDX-License-Identifier: MIT
// A React Router server build with two routes, for the client-address test: the root, and the auth route at auth/*
// whose loader and action are a createEvoAuth object's authLoader and authAction, relaying to `target`. It stands in for
// the app's own build (which needs `react-router build`), so server/app.ts serves it exactly as it serves the real one:
// Express, getLoadContext and React Router's request handler. The proxy secret is made here and is obviously fake.

import { randomBytes } from "node:crypto";

import { fromEnv } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/react-router";
import type { ServerBuild } from "react-router";

import { authConfig } from "../../shared/auth-config.ts";

export function addressBuild(target: string): ServerBuild {
  const evo = createEvoAuth(authConfig, {
    target,
    secrets: { proxy: fromEnv({ EVO_AUTH_PROXY_SECRET: randomBytes(32).toString("base64url") }, "proxy") },
  });
  const build = {
    entry: { module: { default: () => new Response("no documents here", { status: 500 }) } },
    routes: {
      root: { id: "root", path: "", module: { default: () => null } },
      "routes/auth": { id: "routes/auth", parentId: "root", path: "auth/*", module: { loader: evo.authLoader, action: evo.authAction } },
    },
    assets: { routes: {}, entry: { module: "", imports: [] }, url: "", version: "test" },
    publicPath: "/",
    assetsBuildDirectory: "",
    future: {},
    ssr: true,
    isSpaMode: false,
    prerender: [],
    routeDiscovery: { mode: "lazy", manifestPath: "/__manifest" },
  };
  return build as unknown as ServerBuild;
}
