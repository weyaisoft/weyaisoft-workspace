import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "nextjs",
    // The client tests render components; the server, proxy and address tests set the node environment per file.
    environment: "jsdom",
  },
});
