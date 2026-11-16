// SPDX-License-Identifier: MIT
// Mounts the first-party proxy on /auth/* for every method, so the auth cookies are set on the app's own host and
// nothing under /auth ever renders a page. The auth endpoints decide what a method gets (405 with Allow).

import { evo } from "../../../lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = evo.routeHandlers;
