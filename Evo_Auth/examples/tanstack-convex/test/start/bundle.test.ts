// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0024 TST-0075
// Nothing reaches the browser that should not. The production build is made with a recognisable value in every
// EVO_AUTH_* variable and the proxy target, so any client code that read one would carry it; then the client bundle is
// searched for the names and the values, and so is the page the built server renders.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type Upstream, appCopy, buildApp, serverValues, startApp, startUpstream, stopAll, throwawaySecret } from "./harness.js";

const NAMES = [
  "EVO_AUTH_SECRET",
  "EVO_AUTH_PROXY_SECRET",
  "EVO_AUTH_SIGNING_KEY",
  "EVO_AUTH_PUBLIC_KEYS",
  "EVO_AUTH_GITHUB_CLIENT_ID",
  "EVO_AUTH_GITHUB_CLIENT_SECRET",
  "VITE_CONVEX_SITE_URL",
];

/** Every file under dir, with its path relative to dir and its text. */
function files(dir: string, prefix = ""): Array<{ path: string; text: string }> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(dir, entry.name), `${prefix}${entry.name}/`)
      : [{ path: `${prefix}${entry.name}`, text: readFileSync(join(dir, entry.name), "latin1") }],
  );
}

describe("the production build", () => {
  let upstream: Upstream | undefined;
  let copy: ReturnType<typeof appCopy> | undefined;
  let values: Record<string, string> = {};
  let planted: string[] = [];
  let clientFiles: Array<{ path: string; text: string }> = [];
  let page = "";

  beforeAll(async () => {
    upstream = await startUpstream();
    values = {
      ...(await serverValues(upstream.origin)),
      EVO_AUTH_SECRET: throwawaySecret(),
      EVO_AUTH_SIGNING_KEY: `planted-signing-key-${throwawaySecret()}`,
      EVO_AUTH_GITHUB_CLIENT_ID: `planted-client-id-${throwawaySecret()}`,
      EVO_AUTH_GITHUB_CLIENT_SECRET: `planted-client-secret-${throwawaySecret()}`,
    };
    const publicKey = JSON.parse(values.EVO_AUTH_PUBLIC_KEYS as string)[0] as { x: string; y: string };
    planted = [...NAMES.map((name) => values[name] as string), publicKey.x, publicKey.y];
    copy = appCopy();
    await buildApp(copy.path, values);
    clientFiles = files(join(copy.path, "dist", "client"));
    const app = await startApp("preview", copy.path, values);
    page = await (await fetch(`${app.origin}/`)).text();
  }, 180_000);

  afterAll(async () => {
    await stopAll();
    await upstream?.close();
    copy?.remove();
  });

  it("has a client bundle to search", () => {
    expect(clientFiles.some((file) => file.path.endsWith(".js"))).toBe(true);
  });

  it("puts no EVO_AUTH_ name and not the proxy target's variable name in the client bundle", () => {
    for (const file of clientFiles) {
      expect(file.text, file.path).not.toContain("EVO_AUTH_");
      expect(file.text, file.path).not.toContain("VITE_CONVEX_SITE_URL");
    }
  });

  it("puts no secret, no public key and not the proxy target in the client bundle", () => {
    for (const file of clientFiles) for (const value of planted) expect(file.text.includes(value), `${file.path} holds a planted value`).toBe(false);
  });

  it("serialises no secret, no public key and not the proxy target into the page", () => {
    expect(page).toContain("signed-out");
    for (const value of planted) expect(page.includes(value), "the page holds a planted value").toBe(false);
  });
});
