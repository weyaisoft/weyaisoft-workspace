// SPDX-License-Identifier: MIT
// The splat route: any path no other route matches comes here, and its loader answers 404, which the layout route's
// error page shows. Matching a route is what makes the middleware and the root loader run for an unknown path, so the
// 404 page carries the page headers, the nonce and the auth state like any other page. The component is never rendered;
// it is here because a route with a loader and no component would be a resource route.

import { data } from "react-router";

export function loader(): never {
  throw data(null, { status: 404 });
}

export default function NotFound(): null {
  return null;
}
