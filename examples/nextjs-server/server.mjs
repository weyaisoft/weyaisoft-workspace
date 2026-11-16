// SPDX-License-Identifier: MIT
// The app's server: Next.js behind the custom server of server/app-server.mjs, on http://127.0.0.1:3010, opened as
// http://localhost:3010 (publicUrl). `pnpm dev` runs it with --dev, `pnpm start` runs it on the production build that
// `pnpm build` made. --webpack runs the development server with webpack instead of Turbopack.
//
// Before Next.js loads, its telemetry is switched off for this process, and NODE_ENV is set as `next dev` and
// `next start` set it (development with --dev, production otherwise) unless it is set already: a custom server's next()
// leaves it as it finds it, and React and the dev mailbox read it.

const dev = process.argv.includes("--dev");
const webpack = process.argv.includes("--webpack");

process.env.NEXT_TELEMETRY_DISABLED = "1";
process.env.NODE_ENV ??= dev ? "development" : "production";

const { default: next } = await import("next");
const { startAppServer } = await import("./server/app-server.mjs");

const port = Number(process.env.PORT ?? 3010);

await startAppServer({ next, dev, webpack, port });
console.log(`Example app (Next.js${dev ? ", development" : ""}) listening on http://127.0.0.1:${port}/, open http://localhost:${port}`);
