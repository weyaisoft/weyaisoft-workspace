// SPDX-License-Identifier: MIT
// `pnpm build`: next build with Next.js's telemetry switched off, passing on any argument (`pnpm build --webpack` builds
// with webpack instead of Turbopack). Next.js runs in a hidden child process and its exit status is this one's.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
const result = spawnSync(process.execPath, [nextBin, "build", ...process.argv.slice(2).filter((argument) => argument !== "--")], {
  stdio: "inherit",
  windowsHide: true,
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});
process.exitCode = result.status ?? 1;
