// SPDX-License-Identifier: MIT
// The example's Vite config: React Router's plugin and nothing else. server.ts runs Vite in middleware mode in
// development, so Vite's own server and its port are not used; its live-reload socket listens on its default port,
// 24678, which the development page policy allows (app/lib/auth.server.ts).

import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [reactRouter()] });
