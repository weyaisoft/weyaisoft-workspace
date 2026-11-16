// SPDX-License-Identifier: MIT
// The app's server: Next.js behind the custom server of server/app-server.mjs, on http://127.0.0.1:3010, opened as
// http://localhost:3010 (publicUrl). `pnpm dev` runs it with --dev, `pnpm start` runs it on the production build that
// `pnpm build` made. --webpack runs the development server with webpack instead of Turbopack.
//
// Next.js's telemetry is switched off for this process before Next.js loads.

process.env.NEXT_TELEMETRY_DISABLED = "1";

const { default: next } = await import("next");
const { startAppServer } = await import("./server/app-server.mjs");

const dev = process.argv.includes("--dev");
const webpack = process.argv.includes("--webpack");
const port = Number(process.env.PORT ?? 3010);

await startAppServer({ next, dev, webpack, port });
console.log(`Example app (Next.js${dev ? ", development" : ""}) listening on http://127.0.0.1:${port}/, open http://localhost:${port}`);
