// SPDX-License-Identifier: MIT
// The app's routes. The pages sit under one layout route (the header, and the error page for a 404 or 405, which keeps
// the root loader's data). The splat route at the end of them answers any unknown path with a 404 from its own loader,
// so the path still matches a route and the middleware and the root loader run for it. Three resource routes sit beside
// the pages: the auth route at auth/*, which relays to the auth endpoints; the webhook receiver; and the development
// mailbox's intake.

import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  layout("routes/layout.tsx", [
    index("routes/home.tsx"),
    route("sign-in", "routes/sign-in.tsx"),
    route("sign-up", "routes/sign-up.tsx"),
    route("protected", "routes/protected.tsx"),
    route("users", "routes/users.tsx"),
    route("profile", "routes/profile.tsx"),
    route("admin", "routes/admin.tsx"),
    route("mailbox", "routes/mailbox.tsx"),
    route("*", "routes/not-found.tsx"),
  ]),
  route("auth/*", "routes/auth.ts"),
  route("webhooks/evo-auth", "routes/webhook.ts"),
  route("dev/mailbox", "routes/dev-mailbox.ts"),
] satisfies RouteConfig;
