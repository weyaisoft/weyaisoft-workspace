import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The CLI's and the app's tests run against the packages' source, so they need no build first.
  resolve: {
    alias: {
      "sieve-core": fileURLToPath(new URL("packages/core/src/index.ts", import.meta.url)),
      "sieve-app": fileURLToPath(new URL("packages/app/src/server/index.ts", import.meta.url)),
    },
  },
  // The app's component tests are .tsx, with React's automatic JSX.
  esbuild: { jsx: "automatic" },
  test: { include: ["packages/*/test/**/*.test.{ts,tsx}"], bail: 1 },
});
