// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 ARC-0019 ARC-0024 IMP-0045
// The router entry Start requires: getRouter() makes a router for each request on the server and once in the browser.
// On the server it takes the nonce the request middleware made for this response (ARC-0019); the router puts it on
// every inline script it renders and in a csp-nonce meta tag, which the browser's router reads back.

import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";

import { routeTree } from "./routeTree.gen.js";

export function getRouter() {
  return createRouter({ routeTree, scrollRestoration: true, ssr: { nonce: getGlobalStartContext()?.nonce } });
}
