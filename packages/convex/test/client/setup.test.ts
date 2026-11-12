// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 TST-0049 TST-0067
// TST-0049 and TST-0067, the setup registerRoutes' HTTP action builds on a request: nothing is read or built while
// http.ts loads; the setup is built on the first request and kept, keyed by the EVO_AUTH_* entries of process.env,
// until one of their names or values changes; a failed setup answers every route and method with the handler's own
// unavailable refusal, touches no storage, is logged once per distinct line by variable name and never by value, and
// is tried again on the next request; the proxy-secret rule refuses requests, not registration. Also the two hook
// validators the package exports, which are the component's own.
//
// createAuth and fromEnv are wrapped in counting spies that call core's own functions, so the cases can count builds.

import { httpRouter } from "convex/server";
import { v } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth, fromEnv } from "@evo-auth/core";
import { OPERATION_NAMES, type Storage } from "@evo-auth/core/storage";
import { evoSessionIdValidator, evoUserValidator, registerRoutes } from "../../src/client/index.js";
import { hooks as componentHooks, userDoc } from "../../src/component/validators.js";
import { components } from "./app/_generated/api.js";
import { randomText } from "./encoding.js";
import { createFakeGithub } from "./fake-github.js";
import {
  Browser,
  HOOKS,
  METADATA_IP,
  PROXY_CLIENT_IP,
  captureWarnings,
  componentRows,
  createWorld,
  expectUnavailable,
  keys,
  makeConfig,
  makeEnv,
  send,
  signIn,
  useEnv,
  type Any,
  type World,
} from "./support.js";

vi.mock("@evo-auth/core", async (importOriginal) => {
  const original = await importOriginal<typeof import("@evo-auth/core")>();
  return { ...original, createAuth: vi.fn(original.createAuth), fromEnv: vi.fn(original.fromEnv) };
});

const builds = (): number => vi.mocked(createAuth).mock.calls.length;
const reads = (): number => vi.mocked(fromEnv).mock.calls.length;

beforeEach(() => {
  vi.mocked(createAuth).mockClear();
  vi.mocked(fromEnv).mockClear();
});

const JWKS = "/auth/.well-known/jwks.json";
const line = (...names: string[]): string => `[evo-auth] register_routes.setup_failed ${names.join(" ")}`;

/** A storage whose every operation rejects, for a handler that must not reach it. */
function untouchableStorage(): Storage {
  const refuse = () => Promise.reject(new Error("storage must not be touched"));
  return Object.fromEntries(OPERATION_NAMES.map((name) => [name, refuse])) as unknown as Storage;
}

describe("while http.ts loads", () => {
  it("registerRoutes succeeds with an empty environment, reads no variable and builds nothing", async () => {
    const config = makeConfig(createFakeGithub(), "proxy");
    const seen: string[] = [];
    const empty = new Proxy(
      {},
      {
        get: (_target, key) => (seen.push(`get ${String(key)}`), undefined),
        has: (_target, key) => (seen.push(`has ${String(key)}`), false),
        ownKeys: () => (seen.push("ownKeys"), []),
        getOwnPropertyDescriptor: (_target, key) => (seen.push(`describe ${String(key)}`), undefined),
      },
    );
    const holder = process as unknown as { env: unknown };
    const original = holder.env;
    const router = httpRouter();
    holder.env = empty;
    try {
      registerRoutes(router, components.evoauth, { config, hooks: HOOKS });
    } finally {
      holder.env = original;
    }
    expect(seen).toEqual([]);
    expect(router.getRoutes()).toHaveLength(6);
    expect(reads()).toBe(0);
    expect(builds()).toBe(0);
    // The counting environment does count: fromEnv reading it is seen.
    expect(() => fromEnv(empty as Record<string, string>, "auth")).toThrow(/EVO_AUTH_SECRET/);
    expect(seen.length).toBeGreaterThan(0);
  });
});

describe("while the setup fails", () => {
  it("answers every route and every method with the exact unavailable refusal, and the storage sees no call and no row is written", async () => {
    const world = await createWorld();
    useEnv({ ...world.env.values, EVO_AUTH_SIGNING_KEY: undefined });
    captureWarnings();
    const paths = [
      JWKS,
      "/auth/github/start?redirect=%2F",
      "/auth/github/callback?code=a&state=b",
      "/auth/handshake?redirect=%2F",
      "/auth/token",
      "/auth/signout",
      "/auth/me",
      "/auth/sessions",
      "/auth/sessions/revoke",
      "/auth/delete",
      "/auth/nothing-here",
    ];
    for (const path of paths) {
      for (const method of ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "HEAD"]) {
        const response = await send(world, path, { method, cookie: "__Host-evo_session=x; __Host-evo_refresh=y", bearer: "not-a-token" });
        await expectUnavailable(response, method);
      }
    }
    expect(world.responses).toHaveLength(paths.length * 7);
    expect(world.sent).toEqual([]);
    expect(world.metadataReads.count).toBe(0);
    for (const table of ["users", "accounts", "sessions", "rateLimits", "authEvents", "cleanupJobs"]) {
      expect(await componentRows(world, table)).toEqual([]);
    }
  });

  it("answers byte for byte what the handler itself answers for unavailable", async () => {
    const fake = createFakeGithub();
    const env = await makeEnv(fake, false);
    const config = makeConfig(fake, "dev");
    captureWarnings();
    // The handler's own: the development cookie mode with no connection address is refused as unavailable.
    const own = await createAuth(config, fromEnv(env.values, "auth")).handler(new Request("https://some.convex.site/auth/me"), {
      storage: untouchableStorage(),
    });
    const world = await createWorld({ mode: "dev", fake });
    useEnv({});
    const viaRoutes = await send(world, "/auth/me", { metadata: null });
    expect(own.status).toBe(503);
    expect(viaRoutes.status).toBe(own.status);
    expect(viaRoutes.statusText).toBe(own.statusText);
    expect([...viaRoutes.headers]).toEqual([...own.headers]);
    expect(await viaRoutes.text()).toBe(await own.text());
  });

  it("logs the names of the variables at fault and no value, once for the same names over many requests and again for different names", async () => {
    const world = await createWorld();
    const warnings = captureWarnings();
    useEnv({ ...world.env.values, EVO_AUTH_SIGNING_KEY: undefined });
    for (let i = 0; i < 5; i += 1) await expectUnavailable(await send(world, JWKS));
    expect(warnings).toEqual([line("EVO_AUTH_SIGNING_KEY")]);
    useEnv({ ...world.env.values, EVO_AUTH_SIGNING_KEY: undefined, EVO_AUTH_SECRET: undefined });
    for (let i = 0; i < 3; i += 1) await expectUnavailable(await send(world, JWKS));
    expect(warnings).toEqual([line("EVO_AUTH_SIGNING_KEY"), line("EVO_AUTH_SECRET", "EVO_AUTH_SIGNING_KEY")]);
    useEnv({ ...world.env.values, EVO_AUTH_SIGNING_KEY: undefined });
    for (let i = 0; i < 3; i += 1) await expectUnavailable(await send(world, JWKS));
    expect(warnings).toHaveLength(2);
  });

  it("writes no value and no part of one to the console, whatever the failure", async () => {
    const world = await createWorld();
    const output: string[] = [];
    for (const method of ["warn", "error", "log", "info", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        output.push(args.map(String).join(" "));
      });
    }
    const values = world.env.values;
    const other = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const otherSigning = JSON.stringify(await crypto.subtle.exportKey("jwk", other.privateKey));
    const failures: [Record<string, string | undefined>, string][] = [
      [{ EVO_AUTH_SECRET: undefined }, line("EVO_AUTH_SECRET")],
      [{ EVO_AUTH_SIGNING_KEY: "" }, line("EVO_AUTH_SIGNING_KEY")],
      [{ EVO_AUTH_SECRET: "Zq!recognisable-master-secret-value!" }, line("EVO_AUTH_SECRET")],
      [{ EVO_AUTH_SECRET: randomText(16) }, line("EVO_AUTH_SECRET")],
      [{ EVO_AUTH_PUBLIC_KEYS: "Zq-recognisable-public-keys-value" }, line("EVO_AUTH_PUBLIC_KEYS")],
      [{ EVO_AUTH_SIGNING_KEY: "Zq-recognisable-signing-key-value" }, line("EVO_AUTH_SIGNING_KEY")],
      [{ EVO_AUTH_SIGNING_KEY: otherSigning }, line("EVO_AUTH_SIGNING_KEY")],
      [{ EVO_AUTH_PROXY_SECRET: values["EVO_AUTH_SECRET"] }, line("EVO_AUTH_PROXY_SECRET")],
      [{ EVO_AUTH_PROXY_SECRET: undefined }, line("EVO_AUTH_PROXY_SECRET")],
      [{ EVO_AUTH_GITHUB_CLIENT_SECRET: undefined }, line("EVO_AUTH_GITHUB_CLIENT_SECRET")],
      [{ EVO_AUTH_GITHUB_CLIENT_ID: undefined, EVO_AUTH_GITHUB_CLIENT_SECRET: undefined }, line("EVO_AUTH_GITHUB_CLIENT_ID", "EVO_AUTH_GITHUB_CLIENT_SECRET")],
    ];
    const used: string[] = [...Object.values(values), otherSigning];
    for (const [change, expected] of failures) {
      useEnv({ ...values, ...change });
      for (const value of Object.values(change)) if (value !== undefined) used.push(value);
      await expectUnavailable(await send(world, JWKS));
      expect(output).toContain(expected);
    }
    expect(new Set(output)).toEqual(new Set(failures.map(([, expected]) => expected)));
    const text = output.join("\n");
    for (const value of used) {
      if (value === "") continue;
      for (let i = 0; i + 8 <= value.length; i += 1) expect(text.includes(value.slice(i, i + 8))).toBe(false);
    }
  });
});

describe("the setup across requests", () => {
  it("serves a later request once the environment is complete, with no restart", async () => {
    const world = await createWorld();
    captureWarnings();
    useEnv({ ...world.env.values, EVO_AUTH_PUBLIC_KEYS: undefined });
    await expectUnavailable(await send(world, JWKS));
    useEnv(world.env.values);
    const jwks = await send(world, JWKS);
    expect(jwks.status).toBe(200);
    const { keys: published } = (await jwks.json()) as { keys: Record<string, string>[] };
    const { publicJwk } = await keys();
    expect(published.map((key) => key["x"])).toEqual([publicJwk.x]);
    const { response } = await signIn(world);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/dashboard");
  });

  it("builds createAuth on the first request and not again for an unchanged environment; a changed EVO_AUTH_SECRET rebuilds on the next request", async () => {
    const world = await createWorld();
    expect(builds()).toBe(0);
    for (let i = 0; i < 3; i += 1) expect((await send(world, JWKS)).status).toBe(200);
    expect(builds()).toBe(1);
    // A sign-in started under the first master secret: its oauth cookie is sealed with a key derived from it.
    const browser = new Browser(world);
    const started = await browser.send("/auth/github/start?redirect=%2Fdashboard");
    expect(started.status).toBe(302);
    const back = world.fake.authorize(started.headers.get("location") as string);
    expect(builds()).toBe(1);
    useEnv({ ...world.env.values, EVO_AUTH_SECRET: randomText(32) });
    // The next request is served by a setup built from the new secret, which cannot open that cookie.
    const refused = await browser.send(back);
    expect(builds()).toBe(2);
    expect(refused.status).toBe(303);
    expect(new URL(refused.headers.get("location") as string, world.origin).searchParams.get("error")).toBe("oauth_failed");
    // A sign-in made under the new secret works, with no further build.
    const { response } = await signIn(world);
    expect(response.headers.get("location")).toBe("/dashboard");
    expect(builds()).toBe(2);
  });

  it("compares the number of names, each name and each value: a removed, renamed or added variable rebuilds, and an empty one is not an unset one", async () => {
    const world = await createWorld();
    captureWarnings();
    const values = world.env.values;
    expect((await send(world, JWKS)).status).toBe(200);
    expect(builds()).toBe(1);
    // The last name in sorted order, removed: the first names and their values still match the key.
    expect(Object.keys(values).sort().at(-1)).toBe("EVO_AUTH_SIGNING_KEY");
    useEnv({ ...values, EVO_AUTH_SIGNING_KEY: undefined });
    await expectUnavailable(await send(world, JWKS));
    useEnv(values);
    expect((await send(world, JWKS)).status).toBe(200);
    expect(builds()).toBe(2);
    // A misspelt name holding the same value, in the same sorted position: only the name differs from the key.
    useEnv({ ...values, EVO_AUTH_SECRET: undefined });
    vi.stubEnv("EVO_AUTH_SECRET_", values["EVO_AUTH_SECRET"]);
    const renamed = Object.keys({ ...values, EVO_AUTH_SECRET: undefined, EVO_AUTH_SECRET_: "" })
      .filter((name) => name !== "EVO_AUTH_SECRET")
      .sort();
    expect(renamed.indexOf("EVO_AUTH_SECRET_")).toBe(Object.keys(values).sort().indexOf("EVO_AUTH_SECRET"));
    await expectUnavailable(await send(world, JWKS));
    vi.stubEnv("EVO_AUTH_SECRET_", undefined);
    useEnv(values);
    expect((await send(world, JWKS)).status).toBe(200);
    expect(builds()).toBe(3);
    // A variable the setup does not read, set empty and then unset: each is a different key, so each rebuilds.
    vi.stubEnv("EVO_AUTH_UNREAD", "");
    expect((await send(world, JWKS)).status).toBe(200);
    expect(builds()).toBe(4);
    vi.stubEnv("EVO_AUTH_UNREAD", undefined);
    expect((await send(world, JWKS)).status).toBe(200);
    expect(builds()).toBe(5);
    expect((await send(world, JWKS)).status).toBe(200);
    expect(builds()).toBe(5);
  });

  it("does not keep a failed setup: each request while the environment is incomplete tries again", async () => {
    const world = await createWorld();
    captureWarnings();
    useEnv({ ...world.env.values, EVO_AUTH_SECRET: undefined });
    for (let i = 0; i < 3; i += 1) await expectUnavailable(await send(world, JWKS));
    expect(reads()).toBe(3);
    expect(builds()).toBe(0);
    useEnv(world.env.values);
    expect((await send(world, JWKS)).status).toBe(200);
    expect(reads()).toBe(4);
    expect(builds()).toBe(1);
  });
});

describe("the proxy-secret rule", () => {
  it("refuses requests, not registration, with EVO_AUTH_PROXY_SECRET unset and cookies.devMode off; the development cookie mode works without it", async () => {
    const fake = createFakeGithub();
    const env = await makeEnv(fake, false);
    useEnv(env.values);
    const warnings = captureWarnings();
    const router = httpRouter();
    registerRoutes(router, components.evoauth, { config: makeConfig(fake, "proxy"), hooks: HOOKS });
    expect(router.getRoutes()).toHaveLength(6);
    const proxyWorld = await createWorld({ fake });
    useEnv(env.values);
    await expectUnavailable(await send(proxyWorld, JWKS, { headers: { "X-Evo-Proxy-Secret": "" } }));
    await expectUnavailable(await send(proxyWorld, "/auth/github/start", { headers: { "X-Evo-Proxy-Secret": "" } }));
    expect(warnings).toEqual([line("EVO_AUTH_PROXY_SECRET")]);
    expect(builds()).toBe(0);
    expect(proxyWorld.sent).toEqual([]);

    const devWorld = await createWorld({ mode: "dev" });
    expect((await send(devWorld, "/auth/github/start")).status).toBe(302);
    expect(warnings).toHaveLength(1);
  });
});

/** Sign-in, /me and a refresh in one browser; returns the access tokens it saw. */
async function shortLife(world: World): Promise<string[]> {
  const { browser } = await signIn(world);
  const tokens = [browser.cookie("session") as string];
  expect((await browser.send("/auth/me", { bearer: tokens[0] as string })).status).toBe(200);
  const refreshed = await browser.send("/auth/token", { method: "POST" });
  expect(refreshed.status).toBe(200);
  tokens.push(((await refreshed.json()) as { accessToken: string }).accessToken);
  expect((await browser.send("/auth/signout", { method: "POST" })).status).toBe(200);
  return tokens;
}

describe("what the app sends the component, across a changed environment", () => {
  it("never holds a secret, the values the setup is keyed by included, over lives under two master secrets", async () => {
    const world = await createWorld();
    const first = world.env.values;
    const tokens = await shortLife(world);
    const second = { ...first, EVO_AUTH_SECRET: randomText(32) };
    useEnv(second);
    tokens.push(...(await shortLife(world)));
    expect(builds()).toBe(2);
    const sentText = JSON.stringify(world.sent);
    expect(world.sent.length).toBeGreaterThan(8);
    const hidden = [
      ...world.env.secrets,
      second.EVO_AUTH_SECRET,
      first["EVO_AUTH_SECRET"] as string,
      first["EVO_AUTH_PROXY_SECRET"] as string,
      first["EVO_AUTH_SIGNING_KEY"] as string,
      first["EVO_AUTH_GITHUB_CLIENT_SECRET"] as string,
      ...world.fake.secrets,
      ...tokens,
      PROXY_CLIENT_IP,
      METADATA_IP,
    ];
    for (const value of hidden) {
      expect(value.length).toBeGreaterThanOrEqual(8);
      expect(sentText.includes(value)).toBe(false);
    }
  });
});

describe("the hook validators", () => {
  it("are the component's own: evoUserValidator is its userDoc, and every hook validator takes exactly them", () => {
    expect(evoUserValidator).toBe(userDoc);
    expect(evoSessionIdValidator.isConvexValidator).toBe(true);
    const fields = componentHooks.fields as Record<string, Any>;
    expect(Object.keys(fields).sort()).toEqual(["onSignIn", "onUserCreated", "onUserDeleted", "onUserUpdated"]);
    const onSignIn = fields["onSignIn"].args;
    expect(Object.keys(onSignIn.fields).sort()).toEqual(["sessionId", "user"]);
    expect(onSignIn.fields.user).toBe(evoUserValidator);
    expect(onSignIn.json).toEqual((v.object({ user: evoUserValidator, sessionId: evoSessionIdValidator }) as Any).json);
    for (const name of ["onUserCreated", "onUserUpdated", "onUserDeleted"]) {
      const args = fields[name].args;
      expect(Object.keys(args.fields)).toEqual(["user"]);
      expect(args.fields.user).toBe(evoUserValidator);
    }
  });
});
