// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 TST-0049 TST-0067
// TST-0067 and the address cases of TST-0049: without EVO_AUTH_PROXY_SECRET outside the development cookie mode, and
// with an incomplete environment, registerRoutes still registers and every request gets the unavailable refusal with
// the variable named in the log; registerRoutes refusing, and registering nothing, on a fault of its own arguments or
// a route clash; in proxy mode a request without
// the right secret or with a malformed X-Evo-Client-IP refused before any other work, and the address taken only from
// that header; in the development mode the address taken from request metadata through convexClientAddress; and an
// unavailable refusal logged by event name with its code and no address.
//
// Which address a request was counted under is read from the per-address redirect_fallback bucket: a start whose
// redirect is refused counts one hit on redirect_fallback:<address hash>, so requests from one address share a row and
// requests from another get their own.

import { httpActionGeneric, httpRouter, type HttpRouter } from "convex/server";
import type { AuthConfig } from "@evo-auth/core";
import { describe, expect, it, vi } from "vitest";
import { convexClientAddress, registerRoutes } from "../../src/client/index.js";
import { CONFIG_REFUSED } from "../../src/client/validated.js";
import { components } from "./app/_generated/api.js";
import { randomText } from "./encoding.js";
import { createFakeGithub } from "./fake-github.js";
import {
  HOOKS,
  PROXY_CLIENT_IP,
  captureWarnings,
  componentRows,
  createWorld,
  deployment,
  expectRefusal,
  expectUnavailable,
  makeConfig,
  makeEnv,
  recordingRouter,
  send,
  useEnv,
  type SendOptions,
  type Sent,
  type World,
} from "./support.js";

const REFUSED_REDIRECT = "/auth/github/start?redirect=https%3A%2F%2Fevil.example%2F";
/** The per-address bucket admits ten hits here (one by default), so its count shows how many requests each address made. */
const COUNTING = { rateLimits: { redirect_fallback: { limit: 10 } } };

/** The per-address redirect_fallback buckets: the hit count of each, in a stable order. */
async function addressBuckets(world: World): Promise<number[]> {
  const rows = await componentRows(world, "rateLimits");
  return rows
    .filter((row) => String(row.key).startsWith("redirect_fallback:"))
    .map((row) => row.count as number)
    .sort();
}

async function startWithRefusedRedirect(world: World, options: SendOptions): Promise<void> {
  const response = await send(world, REFUSED_REDIRECT, options);
  expect(response.status).toBe(302);
}

/**
 * A deployment whose convex/http.ts registered the routes on a recording router, with the environment as it is now.
 * Its requests carry no proxy headers, because no setup is expected to serve them.
 */
function deployed(config: AuthConfig): { world: World; router: HttpRouter } {
  const sent: Sent[] = [];
  const router = recordingRouter(sent);
  registerRoutes(router, components.evoauth, { config, hooks: HOOKS });
  const { t, component } = deployment(router);
  const world = { t, component, router, mode: "dev", config, origin: new URL(config.publicUrl).origin, sent, responses: [], env: { values: {}, secrets: [] } };
  return { world: world as unknown as World, router };
}

describe("registerRoutes and the request-time setup", () => {
  it("registers with EVO_AUTH_PROXY_SECRET unset and cookies.devMode off, then refuses every request as unavailable and logs the variable's name", async () => {
    const fake = createFakeGithub();
    const env = await makeEnv(fake, false);
    useEnv(env.values);
    const warnings = captureWarnings();
    const { world, router } = deployed(makeConfig(fake, "proxy"));
    expect(router.getRoutes()).toHaveLength(6);
    for (const path of ["/auth/.well-known/jwks.json", "/auth/github/start", "/auth/me"]) {
      await expectUnavailable(await send(world, path));
    }
    expect(warnings).toEqual(Array(3).fill("[evo-auth] register_routes.setup_failed EVO_AUTH_PROXY_SECRET"));
    expect(world.sent).toEqual([]);
  });

  it("starts with it unset in the development cookie mode", async () => {
    const world = await createWorld({ mode: "dev" });
    expect(world.router.getRoutes().map(([path, method]) => `${method} ${path}`).sort()).toEqual(
      ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"].map((method) => `${method} /auth/*`).sort(),
    );
    expect((await send(world, "/auth/github/start")).status).toBe(302);
  });

  it("registers with an incomplete environment, then refuses every request as unavailable, naming the variable in the log and never a value", async () => {
    const fake = createFakeGithub();
    const env = await makeEnv(fake, true);
    useEnv({ ...env.values, EVO_AUTH_SIGNING_KEY: undefined });
    const warnings = captureWarnings();
    const { world, router } = deployed(makeConfig(fake, "proxy"));
    expect(router.getRoutes()).toHaveLength(6);
    await expectUnavailable(await send(world, "/auth/github/start"));
    expect(warnings).toEqual(["[evo-auth] register_routes.setup_failed EVO_AUTH_SIGNING_KEY"]);
    for (const value of Object.values(env.values)) expect(warnings.join(" ").includes(value)).toBe(false);
    expect(world.sent).toEqual([]);
  });

  it("refuses a config validateConfig did not return, and registers nothing", async () => {
    const fake = createFakeGithub();
    useEnv((await makeEnv(fake, true)).values);
    const router = httpRouter();
    const copy = { ...makeConfig(fake, "proxy") };
    expect(() => registerRoutes(router, components.evoauth, { config: copy })).toThrow(CONFIG_REFUSED);
    expect(() => registerRoutes(router, components.evoauth, { config: makeConfig(fake, "proxy"), extra: true } as never)).toThrow(
      "registerRoutes: options may hold only config, hooks and emailJob; extra is not one of them",
    );
    expect(() => registerRoutes(router, components.evoauth, { config: makeConfig(fake, "proxy"), hooks: { onSignIn: "handle" } } as never)).toThrow(
      "registerRoutes: options.hooks.onSignIn must be a reference to one of the app's mutations, such as internal.auth.onSignIn",
    );
    expect(router.getRoutes()).toEqual([]);
  });
});

describe("a route the app already holds", () => {
  it("makes registerRoutes register nothing, naming the path and method, when the router already has one of its routes", async () => {
    const fake = createFakeGithub();
    useEnv((await makeEnv(fake, true)).values);
    const router = httpRouter();
    const appsOwn = httpActionGeneric(() => Promise.resolve(new Response("the app's own")));
    // PATCH is the last method registerRoutes mounts, so registering as it goes would leave the five before it behind.
    router.route({ pathPrefix: "/auth/", method: "PATCH", handler: appsOwn });
    expect(() => registerRoutes(router, components.evoauth, { config: makeConfig(fake, "proxy"), hooks: HOOKS })).toThrow(
      "registerRoutes: the router already has a route on /auth/* for PATCH; registerRoutes mounts every method there, so it registered nothing",
    );
    expect(router.getRoutes().map(([path, method, handler]) => [path, method, handler === appsOwn])).toEqual([["/auth/*", "PATCH", true]]);
  });
});

describe("proxy mode: EVO_AUTH_PROXY_SECRET set", () => {
  it("refuses a request with no, a wrong or an encoded-differently proxy secret before any other work", async () => {
    const world = await createWorld();
    const right = world.env.values["EVO_AUTH_PROXY_SECRET"] as string;
    for (const header of ["", randomText(32), `${right}=`, right.toUpperCase()]) {
      const response = await send(world, "/auth/.well-known/jwks.json", { headers: { "X-Evo-Proxy-Secret": header } });
      await expectRefusal(response, 403, "proxy_refused");
    }
    expect(world.sent).toEqual([]);
  });

  it("refuses the right secret with a missing or malformed X-Evo-Client-IP, the same way, before any other work", async () => {
    const world = await createWorld();
    for (const address of ["", "not-an-ip", "203.0.113.7:443", "[2001:db8::1]", "203.0.113.7, 198.51.100.1"]) {
      const response = await send(world, REFUSED_REDIRECT, { headers: { "X-Evo-Client-IP": address } });
      await expectRefusal(response, 403, "proxy_refused");
    }
    expect(world.sent).toEqual([]);
    expect(await componentRows(world, "rateLimits")).toEqual([]);
  });

  it("takes the address only from X-Evo-Client-IP: request metadata and a forged X-Forwarded-For change nothing", async () => {
    const world = await createWorld({ config: COUNTING });
    await startWithRefusedRedirect(world, { metadata: { ip: "192.0.2.1", userAgent: "a" } });
    await startWithRefusedRedirect(world, { metadata: { ip: "192.0.2.2", userAgent: "b" }, headers: { "X-Forwarded-For": "192.0.2.3" } });
    expect(await addressBuckets(world)).toEqual([2]);
    await startWithRefusedRedirect(world, { headers: { "X-Evo-Client-IP": "203.0.113.78" } });
    expect(await addressBuckets(world)).toEqual([1, 2]);
    expect(PROXY_CLIENT_IP).not.toBe("203.0.113.78");
  });
});

describe("convexClientAddress", () => {
  it("states the metadata address as convex_dev_metadata and validates nothing, a forged X-Forwarded-For value included", () => {
    // On a local backend, metadata.ip is the leftmost X-Forwarded-For entry as the client sent it.
    for (const ip of ["198.51.100.1", "not-an-ip", null]) {
      const address = convexClientAddress({ ip });
      expect(address).toEqual({ source: "convex_dev_metadata", address: ip });
      expect(Object.isFrozen(address)).toBe(true);
    }
  });
});

describe("development cookie mode: no proxy secret, cookies.devMode on", () => {
  it("takes the address from request metadata, and a forged X-Forwarded-For or X-Evo-Client-IP header changes nothing", async () => {
    const world = await createWorld({ mode: "dev", config: COUNTING });
    await startWithRefusedRedirect(world, { metadata: { ip: "198.51.100.30", userAgent: "a" } });
    await startWithRefusedRedirect(world, {
      metadata: { ip: "198.51.100.30", userAgent: "b" },
      headers: { "X-Forwarded-For": "192.0.2.9", "X-Evo-Client-IP": "192.0.2.10" },
    });
    expect(await addressBuckets(world)).toEqual([2]);
    await startWithRefusedRedirect(world, { metadata: { ip: "198.51.100.31", userAgent: "a" } });
    expect(await addressBuckets(world)).toEqual([1, 2]);
  });

  it("logs an unavailable refusal by event name with its code and no address", async () => {
    const world = await createWorld({ mode: "dev" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expectRefusal(await send(world, "/auth/github/start", { metadata: null }), 503, "unavailable");
    await expectRefusal(await send(world, "/auth/github/start", { metadata: { ip: "not-an-ip", userAgent: "a" } }), 503, "unavailable");
    expect(warn.mock.calls).toEqual([["[evo-auth] handler.client_address_unavailable unavailable"], ["[evo-auth] handler.client_address_unavailable unavailable"]]);
    expect(world.sent).toEqual([]);
  });
});
