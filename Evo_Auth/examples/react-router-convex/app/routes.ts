// SPDX-License-Identifier: MIT
// The app's routes. The pages sit under one layout route (the header, and the error page for a 404 or 405, which keeps
// the root loader's data). The splat route at the end of them answers any unknown path with a 404 from its own loader,
// so the path still matches a route and the middleware and the root loader run for it. One resource route sits beside the
// pages: the auth route at auth/*, which relays to the Convex deployment's auth endpoints.

import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  layout("routes/layout.tsx", [
    index("routes/home.tsx"),
    route("sign-in", "routes/sign-in.tsx"),
    route("sign-up", "routes/sign-up.tsx"),
    route("accept-invitation", "routes/accept-invitation.tsx"),
    route("protected", "routes/protected.tsx"),
    route("profile", "routes/profile.tsx"),
    route("organization", "routes/organization.tsx"),
    route("settings", "routes/settings.tsx"),
    route("admin", "routes/admin.tsx"),
    route("mailbox", "routes/mailbox.tsx"),
    route("*", "routes/not-found.tsx"),
  ]),
  route("auth/*", "routes/auth.ts"),
] satisfies RouteConfig;
