// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0012 ARC-0016 ARC-0021 ARC-0024 IMP-0045
// The app server's two auth objects, each built once, when the server first loads this module. Server only: the
// .server suffix makes Start refuse to bundle it into the browser build, so no secret role reaches client code.
//
// Both are built here, at the top of the module, so a missing or malformed variable fails the module itself: the
// server then serves no page and proxies no request. Every request gets Start's generic 500 and the server's log names
// the variable and never its value (fromEnv's and serverOrigin's refusals hold names only).
//
// authProxy relays /auth/* to the Convex deployment's HTTP actions (REQ-0032). Its target is the HTTP actions origin
// the Convex CLI writes into .env.local as VITE_CONVEX_SITE_URL, never derived from publicUrl. clientAddress is the
// socket recipe: getRequestIP() with no options returns the TCP peer address of the request Start is serving. It is
// never called with { xForwardedFor: true }, which reads a header the client controls. Behind a load balancer the
// peer is the balancer, so such a deployment picks its host's recipe instead. The proxy logs event names only, never
// a header or a cookie (REQ-0079).
//
// getAuth reads the session cookie of a page request and holds the public keys only (ARC-0021).

import { createAuthProxy, createGetAuth, fromEnv } from "@evo-auth/core";
import { getRequestIP } from "@tanstack/react-start/server";

import { authConfig } from "../../shared/auth-config.js";
import { serverOrigin } from "./env.server.js";

export const authProxy = createAuthProxy(
  authConfig,
  { target: serverOrigin("VITE_CONVEX_SITE_URL"), clientAddress: () => getRequestIP() ?? "" },
  fromEnv(process.env, "proxy"),
);

export const getAuth = createGetAuth(authConfig, fromEnv(process.env, "render"));
