// SPDX-License-Identifier: MIT
// The example app as shipped, pushed to a local Convex backend of its own with only the variables its .env.example
// names: the push must succeed and the deployment must offer GitHub sign-in. Convex evaluates the auth config at push
// and refuses it when that evaluation reads a deployment variable that is not set, so an example whose auth config
// imports a module reading an optional variable (EVO_AUTH_GOOGLE_CLIENT_ID once did) cannot be deployed with GitHub
// alone. The browser suite never meets this, because its copy of the example replaces shared/providers.ts; this case
// pushes the example's own folder, unchanged.
//
// It starts its own backend, through the suite's helpers, because the push replaces every function of the deployment
// it lands on. It has no global setup: it is its own project in vitest.local.config.ts.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TestProject } from "vitest/node";
import { base64urlEncode, randomBytes } from "../../../core/dist/crypto/index.js";
import { REPO_ROOT, Run } from "./harness/backend.js";
import { newRunEnvironment, secretValues } from "./harness/environment.js";
import { setupRun, type LocalBackendContext } from "./harness/global-setup.js";

const EXAMPLE_DIR = join(REPO_ROOT, "examples", "tanstack-convex");

/** The variable names the example's .env.example lists, in its order. */
const documented = readFileSync(join(EXAMPLE_DIR, ".env.example"), "utf8")
  .split(/\r?\n/)
  .map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1])
  .filter((name): name is string => name !== undefined);

const run = new Run();
const project = { provide: () => undefined } as unknown as Pick<TestProject, "provide">;
let teardown: (() => Promise<void>) | undefined;
let proxySecret = "";

beforeAll(async () => {
  teardown = await setupRun(project, run, async (started) => {
    await started.startBackend();
    const environment = await newRunEnvironment();
    for (const value of secretValues(environment)) started.keepSecret(value);
    proxySecret = started.keepSecret(base64urlEncode(randomBytes(32)));
    // The example has emailAuth.password on, so createAuth refuses to start without a pepper: a throwaway one. It has
    // two-step sign-in on too, whose authenticator secrets are sealed under a key of their own: another throwaway one.
    const pepper = started.keepSecret(base64urlEncode(randomBytes(32)));
    const secondFactorKey = started.keepSecret(base64urlEncode(randomBytes(32)));
    const values: Record<string, string> = {
      ...environment.variables,
      EVO_AUTH_PROXY_SECRET: proxySecret,
      EVO_AUTH_PASSWORD_PEPPER: pepper,
      EVO_AUTH_SECOND_FACTOR_KEY: secondFactorKey,
    };
    for (const name of documented) {
      const value = values[name];
      if (value === undefined) throw new Error(`the example's .env.example names ${name}, which this case has no value for`);
      await started.setEnv(name, value);
    }
    return {} as LocalBackendContext;
  });
});

afterAll(async () => {
  await teardown?.();
});

describe("the example app as shipped on a local Convex backend", () => {
  it("deploys with only the eight variables of its .env.example set, and offers GitHub sign-in", async () => {
    expect(documented).toEqual([
      "EVO_AUTH_SECRET",
      "EVO_AUTH_PASSWORD_PEPPER",
      "EVO_AUTH_SECOND_FACTOR_KEY",
      "EVO_AUTH_SIGNING_KEY",
      "EVO_AUTH_PUBLIC_KEYS",
      "EVO_AUTH_PROXY_SECRET",
      "EVO_AUTH_GITHUB_CLIENT_ID",
      "EVO_AUTH_GITHUB_CLIENT_SECRET",
    ]);
    const listed = await run.cliOk(["env", "list"]);
    expect(
      listed.stdout
        .split(/\r?\n/)
        .map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1])
        .filter((name) => name !== undefined)
        .sort(),
    ).toEqual([...documented].sort());

    await run.deploy(EXAMPLE_DIR);

    // The example runs in proxy mode, so the request carries what its app server's proxy adds.
    const start = await fetch(`${run.siteUrl}/auth/github/start`, {
      redirect: "manual",
      headers: { "X-Evo-Proxy-Secret": proxySecret, "X-Evo-Client-IP": "127.0.0.1" },
    });
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
  });
});
