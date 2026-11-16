// SPDX-License-Identifier: MIT
// The custom server's two parts, apart from server.mjs so a test can start them with a fake Next.js (ARC-0152).
//
// Bare `next start` gives no trustworthy client address: Next.js 16.4.6 fills X-Forwarded-For with
// req.headers['x-forwarded-for'] ??= socket.remoteAddress (node_modules/next/dist/server/base-server.js line 604), which
// keeps whatever a client sent. This server sets the header to the TCP peer's address on every request before Next.js
// sees it, so Next.js keeps that value and the app's clientAddress (lib/client-address.ts) reads it. Behind a real
// reverse proxy that peer is the proxy, so every client would share one rate-limit bucket: use the edge-overwritten
// header recipe of docs/nextjs.md there instead.

import { createServer } from "node:http";

/** Wraps a Node request handler so it always sees x-forwarded-for set to the socket's address. */
export function withSocketAddress(handle) {
  return (req, res) => {
    req.headers["x-forwarded-for"] = req.socket.remoteAddress ?? "";
    return handle(req, res);
  };
}

/**
 * Starts Next.js behind withSocketAddress on host:port and resolves once it listens. `next` is the default export of
 * the next package. hostname is the name the app is opened at, which publicUrl names.
 */
export async function startAppServer({ next, dev, webpack = false, hostname = "localhost", host = "127.0.0.1", port = 3010 }) {
  const app = next({ dev, hostname, port, ...(webpack ? { webpack: true } : {}) });
  await app.prepare();
  const server = createServer(withSocketAddress(app.getRequestHandler()));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(undefined));
  });
  return server;
}
