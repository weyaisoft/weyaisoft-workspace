// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0111 REQ-0112 TST-0100
// TST-0100 on Convex: the routes registerRoutes mounts serve the hub's three paths in hub mode, through the component's
// code store (issueAuthCode and redeemAuthCode), and answer them 404 with hub mode off. A sign-in through the hub runs
// from authorize to an id_token for the client, the code is used once, and every answer on a hub path carries
// frame-ancestors 'none'. Requests go through t.fetch with the fake GitHub, as the app's proxy forwards them.

import { memorySender } from "@evo-auth/core/testing";
import { describe, expect, it } from "vitest";
import { base64url, randomText } from "./encoding.js";
import { Browser, componentRows, createWorld, decodeJwt, expectRefusal, send, signIn, type World } from "./support.js";

const CLIENT = "https://notes.example.net";
const REDIRECT = `${CLIENT}/auth/evo/callback`;

function hubWorld(usernames = false): Promise<World> {
  // usernames.enabled needs the email account's password, so its world has a sender.
  const names = usernames ? { email: { sender: memorySender() }, emailAuth: { password: true }, password: { breachCheck: false }, usernames: { enabled: true } } : {};
  return createWorld({ config: { appId: "evo-hub", hub: { enabled: true, allowedClients: [REDIRECT] }, ...names } });
}

async function authorizeQuery(): Promise<{ query: string; verifier: string; nonce: string; state: string }> {
  const verifier = randomText(32);
  const nonce = randomText(32);
  const state = randomText(16);
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: REDIRECT,
    scope: "openid profile email",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return { query, verifier, nonce, state };
}

function token(world: World, form: Record<string, string>): Promise<Response> {
  return send(world, `${world.config.basePath}/oidc/token`, {
    method: "POST",
    origin: null,
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
}

describe("TST-0100 on Convex: the hub's routes through registerRoutes", () => {
  it("serves discovery, authorize and token in hub mode: a code for a signed-in hub user, exchanged once for an id_token", async () => {
    const world = await hubWorld();
    const discovery = await send(world, `${world.config.basePath}/.well-known/openid-configuration`);
    expect(discovery.status).toBe(200);
    expect(discovery.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(((await discovery.json()) as { token_endpoint_auth_methods_supported: string[] }).token_endpoint_auth_methods_supported).toEqual(["none"]);

    const { browser } = await signIn(world);
    const [user] = await componentRows(world, "users");
    const attempt = await authorizeQuery();
    const authorized = await browser.send(`${world.config.basePath}/oidc/authorize?${attempt.query}`);
    expect(authorized.status).toBe(303);
    expect(authorized.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    const location = new URL(authorized.headers.get("location") as string);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect(location.searchParams.get("state")).toBe(attempt.state);
    const code = location.searchParams.get("code") as string;
    expect(await componentRows(world, "authCodes")).toHaveLength(1);

    const form = { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: CLIENT, code_verifier: attempt.verifier };
    const exchanged = await token(world, form);
    expect(exchanged.status).toBe(200);
    expect(exchanged.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(exchanged.headers.get("cache-control")).toContain("no-store");
    const body = (await exchanged.json()) as { id_token: string; token_type: string };
    expect(body.token_type).toBe("Bearer");
    const { payload } = decodeJwt(body.id_token);
    expect(payload).toMatchObject({ iss: world.config.publicUrl, sub: user?._id, aud: CLIENT, nonce: attempt.nonce, name: "Ada Lovelace" });
    expect(payload).not.toHaveProperty("sid");
    expect(await componentRows(world, "authCodes")).toEqual([]);

    // The code is used up: a second exchange is refused as caused by the code (review 14 section 17.3).
    await expectRefusal(await token(world, form), 400, "invalid_grant");
  });

  it("TST-0221: puts the user's username in the id_token as preferred_username, read through the component when the code is redeemed", async () => {
    const world = await hubWorld(true);
    const { browser } = await signIn(world);
    const [user] = await componentRows(world, "users");
    const exchangeOnce = async () => {
      const attempt = await authorizeQuery();
      const authorized = await browser.send(`${world.config.basePath}/oidc/authorize?${attempt.query}`);
      const code = new URL(authorized.headers.get("location") as string).searchParams.get("code") as string;
      const exchanged = await token(world, { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: CLIENT, code_verifier: attempt.verifier });
      expect(exchanged.status).toBe(200);
      return decodeJwt(((await exchanged.json()) as { id_token: string }).id_token).payload as Record<string, unknown>;
    };
    const before = await exchangeOnce();
    await world.t.runInComponent("evoauth", (ctx: { db: { patch: (id: string, value: object) => Promise<void> } }) => ctx.db.patch(user?._id as string, { username: "ada.l" }));
    const after = await exchangeOnce();
    expect([typeof before.preferred_username, before.preferred_username === "ada.l", after.preferred_username]).toEqual(["string", false, "ada.l"]);
  });

  it("refuses an authorize request from a client off the list on the hub", async () => {
    const world = await hubWorld();
    const attempt = await authorizeQuery();
    const query = attempt.query.replace(encodeURIComponent(CLIENT), encodeURIComponent("https://evil.example.org"));
    const refused = await new Browser(world).send(`${world.config.basePath}/oidc/authorize?${query}`);
    // The refused-site page: a 400 HTML document, never a redirect, sent with the pages' whole policy (its style hash
    // computed here from the body), no-referrer and no-store, quoting nothing of the request.
    expect(refused.status).toBe(400);
    expect(refused.headers.get("location")).toBeNull();
    expect(refused.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const page = await refused.text();
    const style = page.slice(page.indexOf("<style>") + "<style>".length, page.indexOf("</style>"));
    const digest = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(style)))));
    expect(refused.headers.get("content-security-policy")).toBe(
      `default-src 'none'; style-src 'sha256-${digest}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    );
    expect(refused.headers.get("referrer-policy")).toBe("no-referrer");
    expect(refused.headers.get("cache-control")).toContain("no-store");
    for (const name of refused.headers.keys()) expect(name.startsWith("access-control-"), name).toBe(false);
    expect(page).toContain("<title>Sign-in refused");
    expect(page).toContain("<code>invalid_request</code>");
    const params = new URLSearchParams(query);
    for (const name of ["client_id", "redirect_uri", "state", "nonce", "code_challenge"]) {
      expect(page.includes(params.get(name) as string), name).toBe(false);
    }
    // The same bytes for another refused request: a redirect_uri off the client's origin.
    const other = (await authorizeQuery()).query.replace(encodeURIComponent(REDIRECT), encodeURIComponent("https://evil.example.org/cb"));
    expect(await (await new Browser(world).send(`${world.config.basePath}/oidc/authorize?${other}`)).text()).toBe(page);
  });

  it("answers the three paths 404 not_found with hub mode off", async () => {
    const world = await createWorld();
    for (const [method, path] of [
      ["GET", "/oidc/authorize"],
      ["POST", "/oidc/token"],
      ["GET", "/.well-known/openid-configuration"],
    ] as const) {
      await expectRefusal(await send(world, `${world.config.basePath}${path}`, { method }), 404, "not_found");
    }
  });
});
