// SPDX-License-Identifier: MIT
// The app's server: Express in front of React Router (server/app.ts), on http://127.0.0.1:3010, opened as
// http://localhost:3010 (publicUrl). `pnpm dev` runs it with --dev: Vite in middleware mode compiles the app on each
// request. `pnpm start` runs the production build that `pnpm build` made. react-router-serve and react-router dev give
// the app no access to the socket, so the example never runs them (docs/react-router.md).
//
// The development server needs Node started with --conditions=development (the dev script does it): without it Node
// loads React Router's production copy for this file and the package, beside the development copy Vite loads for the
// app, and AuthRefresh finds no router.
//
// Before anything else loads, NODE_ENV is set as React Router's own servers set it (development with --dev, production
// otherwise) unless it is set already: React Router's request handler reads it to decide how much of an error to show.

const dev = process.argv.includes("--dev");
process.env.NODE_ENV ??= dev ? "development" : "production";

const { createApp } = await import("./server/app.ts");

const port = Number(process.env.PORT ?? 3010);
const app = await createApp({ dev });

app.listen(port, "127.0.0.1", () => {
  console.log(`Example app (React Router${dev ? ", development" : ""}) listening on http://127.0.0.1:${port}/, open http://localhost:${port}`);
});

export {};
