// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The global request middleware. For every page request it sets the page headers first, so every response that
// follows carries them, the handshake redirect and error pages included; reads the auth state; sends the handshake 307
// when getAuth asks for it; and makes this response's nonce and Content-Security-Policy. The state and the nonce go on
// in the request context: the router stamps the nonce on its inline scripts and the loaders read the state.
//
// Three paths are left alone. Requests under /auth are answered untouched by the first-party proxy, with the auth
// endpoints' own headers. The webhook receiver and the development mailbox's intake are called by the Evo Auth server,
// never by a browser: they carry no session and their answers are not pages. The checks are on the path Start routes
// by, the same one the routes match.

import { PAGE_HEADERS } from "@evo-auth/core";
import { redirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

import { authConfig } from "../../shared/auth-config.js";
import { DEV_MAILBOX_PATH } from "../../shared/dev-mailbox.js";
import { getAuth } from "../lib/auth.server.js";
import { contentSecurityPolicy, createNonce } from "../lib/csp.server.js";

const { basePath } = authConfig;
export const WEBHOOK_PATH = "/webhooks/evo-auth";

export const authMiddleware = createMiddleware().server(async ({ next, request, pathname }) => {
  if (pathname === basePath || pathname.startsWith(`${basePath}/`) || pathname === WEBHOOK_PATH || pathname === DEV_MAILBOX_PATH) return next();

  for (const [name, value] of Object.entries(PAGE_HEADERS)) setResponseHeader(name, value);

  const auth = await getAuth(request);
  if (auth.state === "handshake") throw redirect({ href: auth.location, statusCode: auth.status });

  const nonce = createNonce();
  setResponseHeader("Content-Security-Policy", contentSecurityPolicy(nonce));
  return next({ context: { auth, nonce } });
});
