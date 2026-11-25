import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The UI is built into dist/ui, which the server (src/server/server.ts) serves.
export default defineConfig({
  root: fileURLToPath(new URL("src/ui", import.meta.url)),
  plugins: [react()],
  build: { outDir: fileURLToPath(new URL("dist/ui", import.meta.url)), emptyOutDir: true },
});
