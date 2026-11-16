// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0051 REQ-0072 TST-0049
// TST-0049, the routes registerRoutes mounts: a whole life through t.fetch with the fake GitHub and hooks that write to
// the app's own table in the component's transaction; a throwing hook rolling back the component's and the hook's
// writes; the scan of every argument the app sent the component for every secret and token the case saw; the five
// storage settings against the config; a method outside a path's table answered by the handler's 405; the handler's
// response headers arriving unchanged; and the setup built from the environment of the request, not at load.

import { describe, expect, it } from "vitest";
import { createAuth, fromEnv } from "@evo-auth/core";
import { memorySender } from "@evo-auth/core/testing";
import { OPERATION_NAMES, type Storage } from "@evo-auth/core/storage";
import { control } from "./control.js";
import {
  Browser,
  METADATA_IP,
  PROXY_CLIENT_IP,
  appRows,
  captureWarnings,
  componentRows,
  createWorld,
  expectUnavailable,
  send,
  sessionIdOf,
  signIn,
  useEnv,
  type World,
} from "./support.js";

function expectSignedIn(response: Response): void {
  const names = response.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")));
  expect(names.filter((name) => /(session|refresh|uat)$/.test(name))).toHaveLength(3);
}

describe("a user's whole life through the routes registerRoutes mounts", () => {
  it("signs in, reads /me, refreshes, handshakes, lists, revokes another session and signs out, with hooks in the component's transaction", async () => {
    const world = await createWorld();

    // Sign-in: start, the provider, the callback: 303 to the redirect with the three cookies and the oauth cookie cleared.
    const { browser, response: signedIn } = await signIn(world);
    expect(signedIn.status).toBe(303);
    expect(signedIn.headers.get("location")).toBe("/dashboard");
    expectSignedIn(signedIn);
    const sessionId = sessionIdOf(browser);
    const [user] = await componentRows(world, "users");
    expect(user?.displayName).toBe("Ada Lovelace");
    expect((await appRows(world, "hookLog")).map((row) => [row.hook, row.userId])).toEqual([
      ["onUserCreated", user?._id],
      ["onSignIn", user?._id],
    ]);

    // GET /me with the access token.
    const me = await browser.send("/auth/me", { bearer: browser.cookie("session") as string });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as { user: { id: string; displayName: string }; session: { id: string } };
    expect(meBody.user).toMatchObject({ id: user?._id, displayName: "Ada Lovelace" });
    expect(meBody.session.id).toBe(sessionId);

    // POST /token rotates.
    const token = await browser.send("/auth/token", { method: "POST" });
    expect(token.status).toBe(200);
    expectSignedIn(token);
    const { accessToken } = (await token.json()) as { accessToken: string };
    expect(accessToken).toBe(browser.cookie("session"));
    expect((await componentRows(world, "sessions")).find((row) => row.sessionId === sessionId)?.currentGeneration).toBe(1);

    // A handshake rotates again and returns to the page with the marker.
    const handshake = await browser.send("/auth/handshake?redirect=%2Fdashboard");
    expect(handshake.status).toBe(307);
    expect(handshake.headers.get("location")).toBe("/dashboard?evo_hs=1");
    expectSignedIn(handshake);
    expect((await componentRows(world, "sessions")).find((row) => row.sessionId === sessionId)?.currentGeneration).toBe(2);

    // A second browser signs the same user in: a second session, and onSignIn again but no second onUserCreated.
    const { browser: other } = await signIn(world, new Browser(world, "Other Browser/2.0"));
    const otherId = sessionIdOf(other);
    expect((await appRows(world, "hookLog")).map((row) => row.hook)).toEqual(["onUserCreated", "onSignIn", "onSignIn"]);

    // GET /sessions lists both, the current one marked.
    const list = await browser.send("/auth/sessions", { bearer: browser.cookie("session") as string });
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { sessions: { id: string; current: boolean }[] };
    expect(listed.sessions.map((entry) => [entry.id, entry.current]).sort()).toEqual([[otherId, false], [sessionId, true]].sort());

    // Revoking the other session.
    const revoke = await browser.send("/auth/sessions/revoke", {
      method: "POST",
      bearer: browser.cookie("session") as string,
      body: JSON.stringify({ sessionId: otherId }),
    });
    expect(revoke.status).toBe(200);
    expect(await revoke.json()).toEqual({ revoked: true });
    expect((await componentRows(world, "sessions")).find((row) => row.sessionId === otherId)?.revokeReason).toBe("self");

    // Sign-out clears the cookies and revokes this session.
    const signOut = await browser.send("/auth/signout", { method: "POST" });
    expect(signOut.status).toBe(200);
    expect(browser.cookie("session")).toBeUndefined();
    expect(browser.cookie("uat")).toBe("0");
    expect((await componentRows(world, "sessions")).find((row) => row.sessionId === sessionId)?.revokeReason).toBe("sign_out");
  });
});

/** A life with every kind of call: sign-in twice, /me, /token, a handshake, /sessions, a revoke and sign-out. */
async function live(world: World): Promise<{ browser: Browser; sessionId: string; accessTokens: string[] }> {
  const { browser } = await signIn(world);
  const accessTokens = [browser.cookie("session") as string];
  expect((await browser.send("/auth/me", { bearer: accessTokens[0] as string })).status).toBe(200);
  const token = await browser.send("/auth/token", { method: "POST" });
  expect(token.status).toBe(200);
  accessTokens.push(((await token.json()) as { accessToken: string }).accessToken);
  expect((await browser.send("/auth/handshake?redirect=%2F")).status).toBe(307);
  accessTokens.push(browser.cookie("session") as string);
  const { browser: other } = await signIn(world, new Browser(world, "Other Browser/2.0"));
  accessTokens.push(other.cookie("session") as string);
  expect((await browser.send("/auth/sessions", { bearer: browser.cookie("session") as string })).status).toBe(200);
  const revoke = await browser.send("/auth/sessions/revoke", {
    method: "POST",
    bearer: browser.cookie("session") as string,
    body: JSON.stringify({ sessionId: sessionIdOf(other) }),
  });
  expect(revoke.status).toBe(200);
  const sessionId = sessionIdOf(browser);
  expect((await browser.send("/auth/signout", { method: "POST" })).status).toBe(200);
  return { browser, sessionId, accessTokens };
}

/** Every cookie value the routes set except uat, whose only content is the session id the component is meant to get. */
function cookieValues(world: World): string[] {
  const values: string[] = [];
  for (const response of world.responses) {
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";")[0] as string;
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      if (value === "" || name.endsWith("uat")) continue;
      values.push(value);
      // A refresh value is sid.gen.nonce.mac: the nonce and the MAC are its secret parts.
      const parts = value.split(".");
      if (name.endsWith("refresh") && parts.length === 4) values.push(parts[2] as string, parts[3] as string);
    }
  }
  return values;
}

describe("a hook that throws, through the routes", () => {
  it("rolls back the component's writes and the hook's own write, and the sign-in sets no session", async () => {
    const world = await createWorld();
    control.throwIn = "onSignIn";
    const { browser, response } = await signIn(world);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("error=unavailable");
    expect(browser.cookie("session")).toBeUndefined();
    for (const table of ["users", "accounts", "sessions"]) expect(await componentRows(world, table)).toEqual([]);
    expect(await appRows(world, "hookLog")).toEqual([]);
  });
});

describe("onInvitationCreated through the routes (review 14 section 13 ruling 1)", () => {
  async function invite(world: World): Promise<{ browser: Browser; bearer: string; organizationId: string }> {
    const { browser } = await signIn(world);
    const bearer = browser.cookie("session") as string;
    const created = await browser.send("/auth/organizations", { method: "POST", bearer, body: JSON.stringify({ name: "Acme", slug: "acme" }) });
    expect(created.status).toBe(200);
    return { browser, bearer, organizationId: ((await created.json()) as { organization: { id: string } }).organization.id };
  }

  it("runs the app's action in the HTTP action after the mutation has committed; the link is in no argument sent to the component and no scheduled function", async () => {
    const world = await createWorld({ config: { organizations: { enabled: true, invitationUrl: "/join" } } });
    control.config = world.config;
    const { browser, bearer, organizationId } = await invite(world);
    const response = await browser.send("/auth/organizations/invitations/create", { method: "POST", bearer, body: JSON.stringify({ organizationId, role: "member" }) });
    expect(response.status).toBe(200);
    const { url, invitation } = (await response.json()) as { url: string; invitation: { invitedBy: string } };
    // The action read the invitation back through the component: it was committed before the hook ran.
    expect((await appRows(world, "hookLog")).filter((row) => (row.hook as string).startsWith("onInvitationCreated")).map((row) => [row.hook, row.userId])).toEqual([
      ["onInvitationCreated Acme found", invitation.invitedBy],
    ]);
    const token = url.slice(url.indexOf("=") + 1);
    for (const sent of world.sent) expect(JSON.stringify(sent.args)).not.toContain(token);
    const scheduled = (await world.t.run((ctx: { db: { system: { query(table: string): { collect(): Promise<unknown[]> } } } }) => ctx.db.system.query("_scheduled_functions").collect())) as unknown[];
    expect(JSON.stringify(scheduled)).not.toContain(token);
  });

  it("an action that throws leaves the invitation and the answer intact, and logs invitation.hook_failed with no token or link", async () => {
    const world = await createWorld({ config: { organizations: { enabled: true, invitationUrl: "/join" } } });
    control.config = world.config;
    const { browser, bearer, organizationId } = await invite(world);
    const warnings = captureWarnings();
    control.throwIn = "onInvitationCreated";
    const response = await browser.send("/auth/organizations/invitations/create", { method: "POST", bearer, body: JSON.stringify({ organizationId, role: "member" }) });
    expect(response.status).toBe(200);
    const { url, invitation } = (await response.json()) as { url: string; invitation: { id: string } };
    expect(url).toMatch(/^\/join\?evo_invitation=[A-Za-z0-9_-]{43}$/);
    expect((await componentRows(world, "invitations")).map((row) => row._id)).toEqual([invitation.id]);
    expect(warnings).toContain("[evo-auth] invitation.hook_failed");
    const token = url.slice(url.indexOf("=") + 1);
    for (const line of warnings) expect(line).not.toContain(token);
  });
});

describe("what the app sends the component", () => {
  it("never holds a secret, a key, a token, a cookie value or a raw address, over a whole life", async () => {
    const world = await createWorld();
    const { sessionId, accessTokens } = await live(world);
    const sentText = JSON.stringify(world.sent);
    // The recording works: the session id, which the component must get, is in it.
    expect(sentText).toContain(sessionId);
    expect(world.sent.length).toBeGreaterThan(10);
    const secrets = [...world.env.secrets, ...world.fake.secrets, ...accessTokens, ...cookieValues(world), PROXY_CLIENT_IP, METADATA_IP];
    expect(secrets.length).toBeGreaterThan(20);
    for (const hidden of secrets) {
      expect(hidden.length).toBeGreaterThanOrEqual(8);
      expect(sentText.includes(hidden)).toBe(false);
    }
  });

  it("gives every mutation the five storage settings from the config", async () => {
    const world = await createWorld({
      config: {
        session: { lifetimeSeconds: 7_200 },
        refresh: { reuseGraceSeconds: 12 },
        authEvents: { retentionSeconds: 2 * 86_400 },
        rateLimits: { sign_in_account: { limit: 7, windowSeconds: 120 }, session_refresh: { limit: 9, windowSeconds: 180 } },
      },
    });
    const { browser } = await signIn(world);
    expect((await browser.send("/auth/token", { method: "POST" })).status).toBe(200);
    const mutations = world.sent.filter((call) => call.kind === "mutation");
    expect(mutations.length).toBeGreaterThan(2);
    for (const call of mutations) {
      expect(call.args["settings"]).toEqual({
        sessionLifetimeSeconds: 7_200,
        refreshReuseGraceSeconds: 12,
        authEventsRetentionSeconds: 2 * 86_400,
        signInAccountLimit: { limit: 7, windowSeconds: 120 },
        sessionRefreshLimit: { limit: 9, windowSeconds: 180 },
        secondFactor: { enabled: false, required: false, passkeys: false },
      });
    }
  });
});

describe("methods and responses", () => {
  it("routes every method Convex routes to the handler, so a method outside a path's table gets its 405 with Allow", async () => {
    const world = await createWorld();
    const cases: [string, string, string][] = [
      ["PUT", "/auth/me", "GET"],
      ["DELETE", "/auth/token", "POST"],
      ["OPTIONS", "/auth/token", "POST"],
      ["PATCH", "/auth/sessions", "GET"],
      ["POST", "/auth/.well-known/jwks.json", "GET"],
      ["PUT", "/auth/github/start", "GET"],
      ["DELETE", "/auth/github/callback", "GET"],
    ];
    for (const [method, path, allow] of cases) {
      const response = await send(world, path, { method });
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe(allow);
      expect(await response.text()).toBe(JSON.stringify({ error: "method_not_allowed" }));
    }
    // convex-test hands the action the HEAD request it routed through GET; the handshake answers it 405.
    const head = await send(world, "/auth/handshake?redirect=%2F", { method: "HEAD" });
    expect(head.status).toBe(405);
    expect(head.headers.get("allow")).toBe("GET");
    expect(world.sent).toEqual([]);
  });

  it("returns the handler's response unchanged: status, every header and the body", async () => {
    const world = await createWorld();
    // The same handler built directly, over a storage these requests must not touch.
    const refuse = () => Promise.reject(new Error("storage must not be touched"));
    const storage = Object.fromEntries(OPERATION_NAMES.map((name) => [name, refuse])) as unknown as Storage;
    const direct = createAuth(world.config, fromEnv(world.env.values, "auth"));
    const proxyHeaders = { "X-Evo-Proxy-Secret": world.env.values["EVO_AUTH_PROXY_SECRET"] as string, "X-Evo-Client-IP": PROXY_CLIENT_IP };
    for (const [method, path] of [
      ["GET", "/auth/.well-known/jwks.json"],
      ["GET", "/auth/me"],
      ["PUT", "/auth/me"],
      ["GET", "/auth/nothing-here"],
    ] as const) {
      const viaRoutes = await send(world, path, { method });
      const request = new Request(`https://some.convex.site${path}`, { method, headers: proxyHeaders });
      const expected = await direct.handler(request, { storage });
      expect(viaRoutes.status).toBe(expected.status);
      expect([...viaRoutes.headers]).toEqual([...expected.headers]);
      expect(await viaRoutes.text()).toBe(await expected.text());
    }
    const jwks = await send(world, "/auth/.well-known/jwks.json");
    expect(jwks.headers.get("cache-control")).toBe("public, max-age=300");
    const me = await send(world, "/auth/me");
    expect(me.headers.get("cache-control")).toBe("private, no-store");
    expect(me.headers.get("www-authenticate")).toBe('Bearer realm="evo-auth"');
  });
});

describe("request metadata", () => {
  it("is never read in proxy mode, over a whole life", async () => {
    const world = await createWorld();
    await live(world);
    expect(world.responses.length).toBe(10);
    expect(world.metadataReads.count).toBe(0);
  });

  it("is read once for each request in the development cookie mode, over a whole life", async () => {
    const world = await createWorld({ mode: "dev" });
    await live(world);
    expect(world.responses.length).toBe(10);
    expect(world.metadataReads.count).toBe(world.responses.length);
  });
});

describe("the setup on a request", () => {
  it("is built from the environment of the request, not from the one registerRoutes saw, and serves while that environment stays", async () => {
    const world = await createWorld();
    // Every EVO_AUTH_* variable is removed after registration and before the first request: nothing was built at load.
    useEnv({});
    await expectUnavailable(await send(world, "/auth/.well-known/jwks.json"));
    // Set again, with no new registration: the first request builds the setup and the ones after it are served by it.
    useEnv(world.env.values);
    expect((await send(world, "/auth/.well-known/jwks.json")).status).toBe(200);
    const { response } = await signIn(world);
    expect(response.status).toBe(303);
    // Removed after requests were served: the next request refuses, so no earlier setup outlives its environment.
    useEnv({});
    await expectUnavailable(await send(world, "/auth/.well-known/jwks.json"));
  });
});

describe("TST-0212: POST /account/username through the routes registerRoutes mounts", () => {
  it("refuses a user with no email account, mounts nothing while usernames are off, and carries username in /me", async () => {
    const sender = memorySender();
    const on = await createWorld({ config: { email: { sender }, emailAuth: { password: true }, password: { breachCheck: false }, usernames: { enabled: true } } });
    const { browser } = await signIn(on);
    const bearer = browser.cookie("session") as string;
    const refused = await browser.send("/auth/account/username", { method: "POST", body: JSON.stringify({ username: "octo" }), bearer });
    expect([refused.status, await refused.json()]).toEqual([400, { error: "invalid_request", reason: "no_email_account" }]);
    const me = await browser.send("/auth/me", { bearer });
    expect(((await me.json()) as { user: { username: unknown } }).user.username).toBeNull();
    const [user] = await componentRows(on, "users");
    expect(user?.username).toBeUndefined();

    const off = await createWorld();
    const { browser: other } = await signIn(off);
    const missing = await other.send("/auth/account/username", { method: "POST", body: JSON.stringify({ username: "octo" }), bearer: other.cookie("session") as string });
    expect(missing.status).toBe(404);
  });
});
