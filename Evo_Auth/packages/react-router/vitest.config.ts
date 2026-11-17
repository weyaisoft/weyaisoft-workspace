import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "react-router",
    // The client tests render components; the server tests set the node environment per file.
    environment: "jsdom",
  },
});
