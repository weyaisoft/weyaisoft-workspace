// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0019 ARC-0024 TST-0075
// The development allowance exists only under Vite's development server. A build made with NODE_ENV=development, with
// NODE_ENV=test, or with --mode development is served by vite preview and sends the production policy, with no
// 'unsafe-inline' anywhere; the development server still sends its extra. NODE_ENV is set on purpose for the build
// child only; the preview server gets the harness's usual environment.

import { afterAll, describe, expect, it } from "vitest";

import { type Upstream, appCopy, buildApp, serveCopy, serverValues, startApp, startUpstream, stopAll } from "./harness.js";

const BUILDS: ReadonlyArray<readonly [string, Record<string, string>, string[]]> = [
  ["NODE_ENV=development", { NODE_ENV: "development" }, []],
  ["NODE_ENV=test", { NODE_ENV: "test" }, []],
  ["--mode development", {}, ["--mode", "development"]],
];

describe("the Content-Security-Policy a build sends", () => {
  const upstreams: Upstream[] = [];

  afterAll(async () => {
    await stopAll();
    await Promise.all(upstreams.map((upstream) => upstream.close()));
  });

  it.each(BUILDS)("is the production policy for a build made with %s", async (_name, buildEnv, args) => {
    const upstream = await startUpstream();
    upstreams.push(upstream);
    const values = await serverValues(upstream.origin);
    const copy = appCopy();
    try {
      await buildApp(copy.path, { ...values, ...buildEnv }, args);
      const app = await startApp("preview", copy.path, values);
      const response = await fetch(`${app.origin}/`);
      await response.arrayBuffer();
      const policy = response.headers.get("content-security-policy") ?? "";
      expect(policy).toContain("style-src 'self';");
      expect(policy).not.toContain("unsafe-inline");
    } finally {
      await stopAll();
      copy.remove();
    }
  }, 180_000);

  it("keeps the inline-style allowance on the development server", async () => {
    const upstream = await startUpstream();
    upstreams.push(upstream);
    const app = await serveCopy("dev", await serverValues(upstream.origin));
    try {
      const response = await fetch(`${app.origin}/`);
      await response.arrayBuffer();
      expect(response.headers.get("content-security-policy")).toContain("style-src 'self' 'unsafe-inline';");
    } finally {
      await stopAll();
      app.remove();
    }
  }, 120_000);
});
