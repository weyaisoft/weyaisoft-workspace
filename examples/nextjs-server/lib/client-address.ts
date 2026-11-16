// SPDX-License-Identifier: MIT
// The client address the auth endpoints rate-limit by, for this example's custom server (server/app-server.mjs), which
// sets x-forwarded-for to the TCP peer's address on every request before Next.js sees it. The whole header is read,
// never split: under the custom server it holds exactly one address. Copied behind a real reverse proxy it would put
// every client in one bucket, which is too strict but cannot be got round; docs/nextjs.md gives the recipe for a proxy
// or a hosting platform, a header the edge overwrites. Under bare `next start` this recipe would read whatever a client
// sent, so the example never runs that way.

export function clientAddress(request: Request): string {
  return request.headers.get("x-forwarded-for") ?? "";
}
