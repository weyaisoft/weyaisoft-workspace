// SPDX-License-Identifier: MIT
// The auth route at /auth/*: React Router sends GET, HEAD and OPTIONS to the loader and POST, PUT, PATCH and DELETE to
// the action, and both relay the request to the auth endpoints, so the auth cookies are set on the app's own host. It
// renders nothing: it exports no component and no error boundary. Two plain exports: React Router's build refuses a
// destructured export here.

import { evo } from "../lib/auth.server.js";

export const loader = evo.authLoader;
export const action = evo.authAction;
