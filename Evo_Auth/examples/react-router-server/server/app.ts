// SPDX-License-Identifier: MIT
// The app server's parts, apart from server.ts so a test can start them with a build of its own (TST-0243): Express in
// front of React Router, and the context every loader, action and the middleware is given.
//
// The client address: getLoadContext puts the TCP peer's address (req.socket.remoteAddress) in the context under
// clientAddressContext, which the auth route hands to the auth endpoints. It never reads req.ip or a forwarding header,
// and trust proxy stays off: nothing is in front of this server, so a client-sent X-Forwarded-For is never believed.
// Behind a reverse proxy the peer is the proxy, so every client would share one rate-limit bucket: docs/react-router.md
// gives what to change there (trust proxy bounded to the proxy's address, and the header the edge overwrites).

import { fileURLToPath } from "node:url";

import { clientAddressContext } from "@evo-auth/react-router";
import { createRequestHandler } from "@react-router/express";
import express, { type Express, type Request } from "express";
import { RouterContextProvider, type ServerBuild } from "react-router";

/** The context every loader, action and the middleware is given: the client's socket address under clientAddressContext. */
export function getLoadContext(req: Request): RouterContextProvider {
  const context = new RouterContextProvider();
  context.set(clientAddressContext, req.socket.remoteAddress ?? "");
  return context;
}

export interface AppOptions {
  /** Vite in middleware mode, compiling the app on each request; otherwise the production build. */
  readonly dev: boolean;
  /** The production build to serve; build/server/index.js beside this folder when left out. */
  readonly build?: ServerBuild;
}

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** The Express app: Vite and the app's development build, or the production build and its static files. */
export async function createApp({ dev, build }: AppOptions): Promise<Express> {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false);

  if (dev) {
    const { createServer } = await import("vite");
    const vite = await createServer({ server: { middlewareMode: true } });
    app.use(vite.middlewares);
    app.use(async (req, res, next) => {
      try {
        const development = (await vite.ssrLoadModule("virtual:react-router/server-build")) as ServerBuild;
        return await createRequestHandler({ build: development, getLoadContext })(req, res, next);
      } catch (error) {
        if (error instanceof Error) vite.ssrFixStacktrace(error);
        return next(error);
      }
    });
    return app;
  }

  const production = build ?? ((await import(here("../build/server/index.js"))) as ServerBuild);
  app.use("/assets", express.static(here("../build/client/assets"), { immutable: true, maxAge: "1y" }));
  app.use(express.static(here("../build/client"), { maxAge: "1h" }));
  app.use(createRequestHandler({ build: production, getLoadContext }));
  return app;
}
