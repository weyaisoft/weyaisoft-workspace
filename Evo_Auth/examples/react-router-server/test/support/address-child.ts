// SPDX-License-Identifier: MIT
// The development half of the client-address test, run by Node with --conditions=development as `pnpm dev` runs
// server.ts: it starts server/app.ts on 127.0.0.1 with the two-route build, sends the forged requests the parent names
// and prints one JSON line: the statuses, and which copy of react-router this process loaded. The parent's fake auth
// side records the address each relayed request carried. Its only argument is the fake auth side's origin.

import type { AddressInfo } from "node:net";

import { createApp } from "../../server/app.ts";
import { addressBuild } from "./address-build.ts";

const target = process.argv[2] ?? "";
const forged = JSON.parse(process.argv[3] ?? "[]") as string[];

const app = await createApp({ dev: false, build: addressBuild(target) });
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const port = (server.address() as AddressInfo).port;

const statuses: number[] = [];
for (const value of forged) {
  const response = await fetch(`http://127.0.0.1:${port}/auth/token`, {
    method: "POST",
    headers: { "x-forwarded-for": value, origin: "http://localhost:3010", "sec-fetch-site": "same-origin" },
  });
  await response.arrayBuffer();
  statuses.push(response.status);
}
await new Promise((resolve) => server.close(() => resolve(undefined)));
console.log(JSON.stringify({ statuses, reactRouter: import.meta.resolve("react-router") }));
