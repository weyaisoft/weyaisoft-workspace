import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The CLI's tests run against the core's source, so they need no build first.
  resolve: { alias: { "sieve-core": fileURLToPath(new URL("packages/core/src/index.ts", import.meta.url)) } },
  test: { include: ["packages/*/test/**/*.test.ts"], bail: 1 },
});
