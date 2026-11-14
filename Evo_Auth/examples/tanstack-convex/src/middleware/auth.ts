// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 ARC-0019 ARC-0021 ARC-0024 IMP-0045
// The global request middleware (ARC-0024). For every request outside /auth it sets the page headers first, so every
// response that follows carries them, the handshake redirect and error pages included; reads the auth state; sends
// the handshake 307 when getAuth asks for it; and makes this response's nonce and Content-Security-Policy. The state
// and the nonce go on in the request context: the router stamps the nonce on its inline scripts and the root loader
// hands the state to the browser.
//
// Requests under /auth are left alone: the first-party proxy answers them untouched, with the auth endpoints' own
// headers. The check is on the path Start routes by, the same one that matches the /auth/$ route.

import { PAGE_HEADERS } from "@evo-auth/core";
import { redirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

import { authConfig } from "../../shared/auth-config.js";
import { getAuth } from "../lib/auth.server.js";
import { contentSecurityPolicy, createNonce } from "../lib/csp.server.js";

const { basePath } = authConfig;

export const authMiddleware = createMiddleware().server(async ({ next, request, pathname }) => {
  if (pathname === basePath || pathname.startsWith(`${basePath}/`)) return next();

  for (const [name, value] of Object.entries(PAGE_HEADERS)) setResponseHeader(name, value);

  const auth = await getAuth(request);
  if (auth.state === "handshake") throw redirect({ href: auth.location, statusCode: auth.status });

  const nonce = createNonce();
  setResponseHeader("Content-Security-Policy", contentSecurityPolicy(nonce));
  return next({ context: { auth, nonce } });
});
