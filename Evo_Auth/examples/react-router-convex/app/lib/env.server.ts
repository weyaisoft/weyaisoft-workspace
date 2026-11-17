// SPDX-License-Identifier: MIT
// Checks the two Convex addresses the app server reads from its environment. A refusal names the variable and never its
// value. Both are origins: https, or http on a loopback host (the local Convex backend), written as scheme, host and
// optional port with nothing after it, which is how the Convex command line writes them.

const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || LOOPBACK_V4.test(hostname);
}

/** value as an origin, or a thrown error naming the variable. */
export function checkedOrigin(name: string, value: string | undefined): string {
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a URL`);
  }
  const allowed = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
  if (!allowed || url.origin !== value) {
    throw new Error(`${name} must be an origin with nothing after it: https, or http on a loopback host`);
  }
  return value;
}
