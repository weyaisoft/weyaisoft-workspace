// SPDX-License-Identifier: MIT
// The example's tests run in Node, except test/whoami.test.ts, which names the edge runtime in its header comment, as
// convex-test needs. convex-test is bundled with the tests, as its documentation asks.

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    server: { deps: { inline: ["convex-test"] } },
  },
});
