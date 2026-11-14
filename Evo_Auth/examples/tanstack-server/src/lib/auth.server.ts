// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The app server's two auth objects, each built once, when the server first loads this module. Server only: the
// .server suffix makes Start refuse to bundle it into the browser build, so no secret role reaches client code.
//
// Both are built here, at the top of the module, so a missing or malformed variable fails the module itself: the
// server then serves no page and proxies no request. Every request gets Start's generic 500 and the server's log names
// the variable and never its value (fromEnv's refusals hold names only).
//
// authProxy relays /auth/* to the Evo Auth server (server/settings.ts), never to an origin derived from publicUrl.
// clientAddress is the socket recipe: getRequestIP() with no options returns the TCP peer address of the request Start
// is serving. It is never called with { xForwardedFor: true }, which reads a header the client controls. The proxy logs
// event names only, never a header or a cookie.
//
// getAuth reads the session cookie of a page request and holds the public keys only.

import { createAuthProxy, createGetAuth, fromEnv } from "@evo-auth/core";
import { getRequestIP } from "@tanstack/react-start/server";

import { serverOrigin } from "../../server/settings.js";
import { authConfig } from "../../shared/auth-config.js";

export const authProxy = createAuthProxy(
  authConfig,
  { target: serverOrigin, clientAddress: () => getRequestIP() ?? "" },
  fromEnv(process.env, "proxy"),
);

export const getAuth = createGetAuth(authConfig, fromEnv(process.env, "render"));
