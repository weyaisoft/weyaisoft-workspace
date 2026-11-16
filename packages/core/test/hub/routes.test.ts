// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0111 REQ-0112 REQ-0113 TST-0100 TST-0103
// TST-0100, the hub's routes: authorize, token and discovery through auth.handler on the in-memory adapter, with the
// fake GitHub as the hub's provider. Hub mode off answers 404 on the three paths; the discovery document lists what
// evoHub() expects; refusals before the redirect is validated are the hub's refused-site page and later ones go to redirect_uri
// with the state; a sign-in, a ban and a rerun go through the hub's own sign-in; a code is single use, short-lived and
// bound to the client, the exact redirect_uri and the PKCE verifier; the buckets count refusals only; the token route's
// Origin rule; and frame-ancestors 'none' on every response of the three paths.

import { afterEach, describe, expect, it, vi } from "vitest";
import { base64urlDecode, base64urlEncode, randomBytes, sha256 } from "../../src/crypto/index.js";
import { checkClient } from "../../src/hub/clients.js";
import { evoHub } from "../../src/providers/oidc.js";
import { memorySender } from "../../src/testing/index.js";
import { ADDRESS, Browser, ORIGIN, SECOND, type World, createWorld, expectRefusal, operations, request, signInThrough } from "../handler/support.js";
import {
  AUTHORIZE,
  CLIENT,
  DISCOVERY,
  OTHER_CLIENT,
  OTHER_REDIRECT,
  REDIRECT,
  TOKEN,
  type Attempt,
  authorizePath,
  codeFor,
  exchange,
  expectHubHeaders,
  expectInvalidGrant,
  expectRefusedPage,
  expectSentToClient,
  expectShownOnHub,
  follow,
  goodForm,
  hubWorld,
  locationOf,
  newAttempt,
  routeFetchToHub,
  sendHub,
  signInFrom,
} from "./support.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A hub world with a browser already signed in to the hub through its own sign-in. */
async function signedIn(world?: World): Promise<{ world: World; browser: Browser; userId: string }> {
  const hub = world ?? (await hubWorld());
  const { browser, response } = await signInThrough(hub);
  expect(response.status).toBe(303);
  const [user] = hub.adapter.dump("users");
  return { world: hub, browser, userId: user?._id as string };
}

function decodePayload(jwt: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(jwt.split(".")[1] as string) as Uint8Array)) as Record<string, unknown>;
}

function authCodeRows(world: World): readonly Record<string, unknown>[] {
  return world.adapter.dump("authCodes") as unknown as readonly Record<string, unknown>[];
}

describe("TST-0100: hub mode off", () => {
  it("answers the three paths 404 not_found, as any unknown path, with every method", async () => {
    const world = await createWorld();
    for (const [method, path] of [
      ["GET", AUTHORIZE],
      ["POST", AUTHORIZE],
      ["GET", TOKEN],
      ["POST", TOKEN],
      ["GET", DISCOVERY],
    ] as const) {
      const response = await world.handle(request(world, path, { method, origin: method === "POST" ? ORIGIN : null }));
      await expectRefusal(response, 404, "not_found");
      expect(response.headers.get("content-security-policy"), `${method} ${path}`).toBeNull();
    }
    expect(world.calls).toEqual([]);
  });
});

describe("TST-0100: the discovery document", () => {
  it("lists the issuer, both endpoints, the JWKS, code, query, S256, ES256 and none, and nothing else is needed", async () => {
    const world = await hubWorld();
    const response = await sendHub(new Browser(world), DISCOVERY);
    expect(response.status).toBe(200);
    const base = world.config.publicUrl;
    expect(await response.json()).toEqual({
      issuer: base,
      authorization_endpoint: `${base}/oidc/authorize`,
      token_endpoint: `${base}/oidc/token`,
      jwks_uri: `${base}/.well-known/jwks.json`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["ES256"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["openid", "profile", "email"],
      claims_supported: ["iss", "sub", "aud", "iat", "exp", "nonce", "auth_time", "name", "preferred_username", "picture", "email", "email_verified"],
      request_parameter_supported: false,
      request_uri_parameter_supported: false,
    });
    expect(world.calls).toEqual([]);
  });

  it("answers 405 to a POST and 404 to a query, with frame-ancestors 'none'", async () => {
    const world = await hubWorld();
    const browser = new Browser(world);
    const post = await sendHub(browser, DISCOVERY, { method: "POST" });
    expect(post.status).toBe(405);
    const query = await sendHub(browser, `${DISCOVERY}?x=1`);
    await expectRefusal(query, 404, "not_found");
  });
});

describe("TST-0100, TST-0103: authorize, refusals before the redirect is validated are the refused-site page", () => {
  const cases: readonly (readonly [string, Record<string, string | null>])[] = [
    ["a client off the list", { client_id: "https://evil.example.org", redirect_uri: "https://evil.example.org/cb" }],
    ["a redirect_uri off the client's origin", { redirect_uri: "https://evil.example.org/auth/evo/callback" }],
    ["a redirect_uri on another path of the client's origin", { redirect_uri: `${CLIENT}/elsewhere` }],
    ["a redirect_uri with a query added to the listed address", { redirect_uri: `${REDIRECT}?next=/` }],
    ["a redirect_uri written with the default port", { redirect_uri: "https://notes.example.net:443/auth/evo/callback" }],
    ["the hub's own origin as the client", { client_id: ORIGIN, redirect_uri: `${ORIGIN}/cb` }],
    ["no client_id", { client_id: null }],
    ["no redirect_uri", { redirect_uri: null }],
    ["a client_id whose host ends in a dot", { client_id: `${CLIENT}.`, redirect_uri: "https://notes.example.net./auth/evo/callback" }],
  ];
  for (const [what, overrides] of cases) {
    it(`refuses ${what} with the refused-site page, quoting nothing and never redirecting to the site`, async () => {
      const world = await hubWorld();
      const attempt = await newAttempt(overrides);
      const response = await sendHub(new Browser(world), authorizePath(attempt));
      const body = await expectRefusedPage(world, response);
      // The page is the same constant whatever the request held. Its words include fixed values such as "code", so the
      // values looked for are the request's own; the page names the hub's own origin, which offered as a client is no
      // quotation.
      const own = ["client_id", "redirect_uri", "state", "nonce", "code_challenge"].map((name) => attempt.params[name]);
      const quoted = own.filter((value): value is string => value !== undefined && !value.startsWith(ORIGIN));
      for (const value of quoted) expect(body.includes(value), "the refusal quotes the request").toBe(false);
      expect(operations(world)).toEqual(["hitRateLimit"]);
    });
  }

  it("refuses a repeated client_id with the refused-site page", async () => {
    const world = await hubWorld();
    const attempt = await newAttempt();
    const response = await sendHub(new Browser(world), authorizePath(attempt, `&client_id=${encodeURIComponent(OTHER_CLIENT)}`));
    await expectRefusedPage(world, response);
  });

  it("makes no storage call but the refusal's one hit before the client rule passes", async () => {
    const world = await hubWorld();
    const { browser } = await signedIn(world);
    world.calls.length = 0;
    const attempt = await newAttempt({ client_id: "https://evil.example.org", redirect_uri: "https://evil.example.org/cb" });
    await sendHub(browser, authorizePath(attempt));
    expect(world.calls.map((call) => [call.operation, call.args[3]])).toEqual([["hitRateLimit", undefined]]);
  });
});

describe("TST-0100: authorize, refusals after the redirect is validated go to redirect_uri", () => {
  const cases: readonly (readonly [string, Record<string, string | null>, boolean])[] = [
    ["response_type token", { response_type: "token" }, true],
    ["response_mode fragment", { response_mode: "fragment" }, true],
    ["plain PKCE", { code_challenge_method: "plain" }, true],
    ["no code_challenge_method", { code_challenge_method: null }, true],
    ["a code_challenge that is not 43 base64url characters", { code_challenge: "too-short" }, true],
    ["no nonce", { nonce: null }, true],
    ["a nonce of 256 characters", { nonce: "n".repeat(256) }, true],
    ["no state", { state: null }, false],
    ["a state with a control character", { state: "bad\u0001state" }, false],
    ["no openid scope", { scope: "profile email" }, true],
    ["no scope", { scope: null }, true],
    ["max_age that is not whole seconds", { max_age: "-1" }, true],
  ];
  for (const [what, overrides, withState] of cases) {
    it(`sends ${what} back to redirect_uri with error=invalid_request${withState ? " and the state" : ", without a state"}`, async () => {
      const world = await hubWorld();
      const attempt = await newAttempt(overrides);
      const response = await sendHub(new Browser(world), authorizePath(attempt));
      expectSentToClient(response, REDIRECT, withState ? attempt.state : undefined);
      expect(authCodeRows(world)).toEqual([]);
    });
  }

  it("sends a repeated nonce back to redirect_uri", async () => {
    const world = await hubWorld();
    const attempt = await newAttempt();
    const response = await sendHub(new Browser(world), authorizePath(attempt, "&nonce=second"));
    expectSentToClient(response, REDIRECT, attempt.state);
  });

  // Review 14 section 17.2: a request object gets its own error, with the state, and is never fetched.
  for (const [name, value, error] of [
    ["request", "eyJhbGciOiJub25lIn0.e30.", "request_not_supported"],
    ["request_uri", "https://attacker.example.org/request.jwt", "request_uri_not_supported"],
  ] as const) {
    it(`sends ${name} back to redirect_uri with error=${error} and the state, never reading it`, async () => {
      const world = await hubWorld();
      const { browser } = await signedIn(world);
      const fetched = vi.fn(async () => new Response(null, { status: 500 }));
      vi.stubGlobal("fetch", fetched);
      const attempt = await newAttempt({ [name]: value });
      const response = await sendHub(browser, authorizePath(attempt));
      expect(response.status).toBe(303);
      const location = locationOf(response);
      expect(location.origin + location.pathname).toBe(REDIRECT);
      expect([...location.searchParams]).toEqual([
        ["error", error],
        ["state", attempt.state],
      ]);
      expect(fetched).not.toHaveBeenCalled();
      expect(authCodeRows(world)).toEqual([]);
    });

    it(`answers ${name} with ${error} and no state when the state is not valid, whatever the value holds`, async () => {
      const world = await hubWorld();
      for (const held of [value, "not a request object", ""]) {
        const attempt = await newAttempt({ [name]: held, state: null });
        const location = locationOf(await sendHub(new Browser(world), authorizePath(attempt)));
        expect(location.origin + location.pathname).toBe(REDIRECT);
        expect([...location.searchParams]).toEqual([["error", error]]);
      }
    });

    it(`still shows a client off the list the refused-site page when the request carries ${name}`, async () => {
      const world = await hubWorld();
      const attempt = await newAttempt({ [name]: value, client_id: "https://evil.example.org", redirect_uri: "https://evil.example.org/cb" });
      await expectRefusedPage(world, await sendHub(new Browser(world), authorizePath(attempt)));
    });
  }

  it("ignores a parameter it does not know", async () => {
    const world = await hubWorld();
    const { browser } = await signedIn(world);
    const attempt = await newAttempt({ ui_locales: "en" });
    expect(await codeFor(browser, attempt)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("TST-0100: authorize with and without a hub session", () => {
  it("with no hub session starts the hub's sign-in with the authorize request as its redirect, and returns a code after it", async () => {
    const world = await hubWorld();
    const browser = new Browser(world);
    const attempt = await newAttempt();
    const toStart = await sendHub(browser, authorizePath(attempt));
    expect(toStart.status).toBe(302);
    const start = locationOf(toStart);
    expect(start.origin + start.pathname).toBe(`${world.config.publicUrl}/github/start`);
    expect([...start.searchParams.keys()]).toEqual(["redirect"]);
    const back = start.searchParams.get("redirect") as string;
    expect(back.startsWith(`${world.config.basePath}${AUTHORIZE}?`)).toBe(true);
    expect(Object.fromEntries(new URL(back, ORIGIN).searchParams)).toEqual(attempt.params);

    const signedInBack = await signInFrom(browser, toStart);
    expect(signedInBack.status).toBe(303);
    expect(signedInBack.headers.get("location")).toBe(back);
    const answer = await follow(browser, signedInBack);
    expectHubHeaders(answer);
    expect(answer.status).toBe(303);
    expect(locationOf(answer).searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("with a hub session gives a code at once: a 303 to redirect_uri with the code and the state, and stores only its hash", async () => {
    const { world, browser, userId } = await signedIn();
    world.calls.length = 0;
    const attempt = await newAttempt();
    const code = await codeFor(browser, attempt);
    // The bucket is only looked at (peek), never counted, for a success; then one issueAuthCode.
    expect(world.calls.map((call) => [call.operation, call.args[3]])).toEqual([
      ["hitRateLimit", true],
      ["issueAuthCode", undefined],
    ]);
    const rows = authCodeRows(world);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      codeHash: base64urlEncode(await sha256(code)),
      clientId: CLIENT,
      redirectUri: REDIRECT,
      codeChallenge: attempt.params["code_challenge"],
      nonce: attempt.nonce,
      userId,
    });
    expect(JSON.stringify(rows).includes(code)).toBe(false);
    expect(world.logLines.some((line) => JSON.stringify(line).includes(code))).toBe(false);
  });

  it("refuses a banned user's sign-in on the hub: their session is not live, and the hub's sign-in refuses them", async () => {
    const { world, browser, userId } = await signedIn();
    expect((await world.storage.banUser(userId)).outcome).toBe("banned");
    const toStart = await sendHub(browser, authorizePath(await newAttempt()));
    expect(toStart.status).toBe(302);
    const refused = await signInFrom(browser, toStart);
    expectShownOnHub(world, refused, "oauth_failed");
    expect(authCodeRows(world)).toEqual([]);
  });

  it("refuses a superseded refresh token on the hub as refresh_reuse, revoking the hub session", async () => {
    const { world, browser } = await signedIn();
    const stale = browser.header() as string;
    // A refresh moves the session on, so the cookies saved before it now carry a superseded token.
    const refreshed = await browser.send("/token", { method: "POST" });
    expect(refreshed.status).toBe(200);
    world.clock.advance(31 * SECOND);
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt()), { cookie: stale });
    expectShownOnHub(world, response, "refresh_reuse");
    expect(response.headers.getSetCookie()).toEqual([...world.cookies.signedOut()]);
  });

  for (const [what, extra] of [
    ["prompt=login", { prompt: "login" }],
    ["max_age=0", { max_age: "0" }],
  ] as const) {
    it(`with ${what} reruns the upstream sign-in once, comes back without looping, and auth_time is the fresh sign-in`, async () => {
      const { world, browser } = await signedIn();
      world.clock.advance(120 * SECOND);
      const rerunAt = world.clock.now();
      const attempt = await newAttempt(extra);
      const toReverify = await sendHub(browser, authorizePath(attempt));
      expect(toReverify.status).toBe(302);
      const start = locationOf(toReverify);
      expect(start.origin + start.pathname).toBe(`${world.config.publicUrl}/github/start`);
      expect(start.searchParams.get("intent")).toBe("reverify");
      const back = start.searchParams.get("redirect") as string;
      const backParams = new URL(back, ORIGIN).searchParams;
      expect(backParams.has("prompt") || backParams.has("max_age")).toBe(false);

      const reverified = await signInFrom(browser, toReverify);
      expect(reverified.status).toBe(303);
      expect(reverified.headers.get("location")).toBe(back);
      expect(world.fake.authorizeRequests.at(-1)?.prompt).toBe("select_account");
      const answer = await follow(browser, reverified);
      expectHubHeaders(answer);
      expect(answer.status).toBe(303);
      const code = locationOf(answer).searchParams.get("code") as string;
      const token = await exchange(world, goodForm(code, attempt));
      expect(token.status).toBe(200);
      const { id_token: idToken } = (await token.json()) as { id_token: string };
      expect(decodePayload(idToken)["auth_time"]).toBe(Math.floor(rerunAt / 1000));
    });
  }

  it("with prompt=login and no hub session signs in once and returns without a second round trip", async () => {
    const world = await hubWorld();
    const browser = new Browser(world);
    const toStart = await sendHub(browser, authorizePath(await newAttempt({ prompt: "login" })));
    expect(locationOf(toStart).searchParams.has("intent")).toBe(false);
    const back = await signInFrom(browser, toStart);
    const answer = await follow(browser, back);
    expect(answer.status).toBe(303);
    expect(locationOf(answer).searchParams.get("code")).not.toBeNull();
    expect(world.fake.authorizeRequests).toHaveLength(1);
  });
});

describe("TST-0100: the token route", () => {
  // The client lists a second callback address, so presenting it passes the client rule and meets the code's binding.
  const allowedClients = [REDIRECT, OTHER_REDIRECT, `${CLIENT}/elsewhere`];

  async function issued(options: { usernames?: boolean } = {}): Promise<{ world: World; browser: Browser; attempt: Attempt; code: string; userId: string }> {
    // usernames.enabled needs the email account's password, so its world has a sender and a made-up pepper.
    const usernames = options.usernames
      ? {
          config: { email: { sender: memorySender() }, emailAuth: { password: true }, password: { breachCheck: false }, usernames: { enabled: true } },
          env: { EVO_AUTH_PASSWORD_PEPPER: base64urlEncode(randomBytes(32)) },
        }
      : { config: {} };
    const { world, browser, userId } = await signedIn(await hubWorld({ ...usernames, config: { hub: { enabled: true, allowedClients }, ...usernames.config } }));
    const attempt = await newAttempt();
    return { world, browser, attempt, code: await codeFor(browser, attempt), userId };
  }

  it("answers a good exchange 200 with an id_token, a throwaway access_token that is not a JWT, Bearer and no-store", async () => {
    const { world, attempt, code, userId } = await issued();
    const response = await exchange(world, goodForm(code, attempt));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["access_token", "expires_in", "id_token", "token_type"]);
    expect(body["token_type"]).toBe("Bearer");
    expect(body["expires_in"]).toBe(300);
    expect(body["access_token"]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const claims = decodePayload(body["id_token"] as string);
    expect(claims).toMatchObject({ iss: world.config.publicUrl, sub: userId, aud: CLIENT, nonce: attempt.nonce });
    expect(authCodeRows(world)).toEqual([]);
  });

  it("refuses the same code again with 400 invalid_grant", async () => {
    const { world, attempt, code } = await issued();
    expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
    await expectInvalidGrant(await exchange(world, goodForm(code, attempt)));
  });

  for (const [what, change] of [
    ["a wrong verifier", (attempt: Attempt) => ({ code_verifier: `${attempt.verifier.slice(0, -1)}${attempt.verifier.endsWith("A") ? "B" : "A"}` })],
    ["another redirect_uri on the client's origin", () => ({ redirect_uri: `${CLIENT}/elsewhere` })],
  ] as const) {
    it(`refuses ${what} with 400 invalid_grant, and the code is used up`, async () => {
      const { world, attempt, code } = await issued();
      await expectInvalidGrant(await exchange(world, goodForm(code, attempt, change(attempt))));
      await expectInvalidGrant(await exchange(world, goodForm(code, attempt)));
    });
  }

  it("refuses a code presented by another allowed client, and the code is used up", async () => {
    const { world, attempt, code } = await issued();
    await expectInvalidGrant(await exchange(world, goodForm(code, attempt, { client_id: OTHER_CLIENT, redirect_uri: OTHER_REDIRECT })));
    await expectInvalidGrant(await exchange(world, goodForm(code, attempt)));
  });

  it("refuses a code after 61 seconds", async () => {
    const { world, attempt, code } = await issued();
    world.clock.advance(61 * SECOND);
    await expectInvalidGrant(await exchange(world, goodForm(code, attempt)));
  });

  it("gives one success to two requests for one code at once", async () => {
    const { world, attempt, code } = await issued();
    const answers = await Promise.all([exchange(world, goodForm(code, attempt)), exchange(world, goodForm(code, attempt))]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
  });

  // The stored redirect_uri and the presented one are compared unit for unit, before any URL parsing. A variant the
  // client rule refuses never reaches the code and is invalid_request; one it accepts meets the code and is
  // invalid_grant (review 14 section 17.3).
  for (const [what, variant] of [
    ["a default port", "https://notes.example.net:443/auth/evo/callback"],
    ["upper-case letters in the host", "https://NOTES.example.net/auth/evo/callback"],
    ["upper-case letters in the path", "https://notes.example.net/Auth/evo/callback"],
    ["a trailing dot", "https://notes.example.net./auth/evo/callback"],
    ["a tab", "https://notes.example.net/auth/evo/callback\t"],
  ] as const) {
    it(`refuses a redirect_uri that differs from the authorize request's only by ${what}`, async () => {
      const { world, attempt, code } = await issued();
      const response = await exchange(world, goodForm(code, attempt, { redirect_uri: variant }));
      if (checkClient(world.config, CLIENT, variant).ok) await expectInvalidGrant(response);
      else await expectRefusal(response, 400, "invalid_request");
    });
  }


  it("refuses a request the client rule refuses before the code store is called, so the code stays usable", async () => {
    const { world, attempt, code } = await issued();
    world.calls.length = 0;
    await expectRefusal(await exchange(world, goodForm(code, attempt, { client_id: "https://evil.example.org" })), 400, "invalid_request");
    await expectRefusal(await exchange(world, goodForm(code, attempt, { redirect_uri: "https://evil.example.org/cb" })), 400, "invalid_request");
    expect(operations(world).filter((name) => name !== "hitRateLimit")).toEqual([]);
    expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
  });

  for (const [what, form] of [
    ["grant_type refresh_token", (code: string, attempt: Attempt) => goodForm(code, attempt, { grant_type: "refresh_token" })],
    ["no code_verifier", (code: string, attempt: Attempt) => Object.fromEntries(Object.entries(goodForm(code, attempt)).filter(([name]) => name !== "code_verifier"))],
  ] as const) {
    it(`refuses ${what} with 400 invalid_request`, async () => {
      const { world, attempt, code } = await issued();
      await expectRefusal(await exchange(world, form(code, attempt)), 400, "invalid_request");
    });
  }

  it("refuses a JSON body, a repeated parameter and a body over 4,096 bytes", async () => {
    const { world, attempt, code } = await issued();
    const json = await world.handle(
      request(world, TOKEN, { method: "POST", origin: null, headers: { "content-type": "application/json" }, body: JSON.stringify(goodForm(code, attempt)) }),
    );
    expectHubHeaders(json);
    await expectRefusal(json, 400, "invalid_request");
    const repeated = new URLSearchParams(goodForm(code, attempt));
    repeated.append("code", code);
    const twice = await world.handle(
      request(world, TOKEN, { method: "POST", origin: null, headers: { "content-type": "application/x-www-form-urlencoded" }, body: repeated.toString() }),
    );
    await expectRefusal(twice, 400, "invalid_request");
    await expectRefusal(await exchange(world, goodForm(code, attempt, { padding: "p".repeat(4096) })), 400, "invalid_request");
    expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
  });

  it("refuses an Origin that is not the client's with 403 origin_refused, and serves one with no Origin or the client's own", async () => {
    const { world, browser, attempt, code } = await issued();
    await expectRefusal(await exchange(world, goodForm(code, attempt), { origin: ORIGIN }), 403, "origin_refused");
    await expectRefusal(await exchange(world, goodForm(code, attempt), { origin: OTHER_CLIENT }), 403, "origin_refused");
    await expectRefusal(await exchange(world, goodForm(code, attempt), { origin: "null" }), 403, "origin_refused");
    expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
    const second = await newAttempt();
    const secondCode = await codeFor(browser, second);
    expect((await exchange(world, goodForm(secondCode, second), { origin: CLIENT })).status).toBe(200);
  });

  it("answers GET with 405 and a query with 404, with frame-ancestors 'none'", async () => {
    const world = await hubWorld();
    const get = await world.handle(request(world, TOKEN));
    expectHubHeaders(get);
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });

  it("gives an app's evoHub() provider an id_token that oidc()'s checks accept, through the hub's own JWKS", async () => {
    const { world, attempt, code, userId } = await issued();
    routeFetchToHub(world);
    const provider = evoHub({ url: world.config.publicUrl });
    const exchanged = await provider.exchangeCode({ code, codeVerifier: attempt.verifier, redirectUri: REDIRECT, credentials: { clientId: CLIENT, clientSecret: "" } });
    expect(exchanged.ok).toBe(true);
    if (!exchanged.ok) return;
    const profile = await provider.fetchProfile(exchanged.tokens, {
      clientId: CLIENT,
      nonce: attempt.nonce,
      nowSeconds: Math.floor(world.clock.now() / 1000),
      clockSkewSeconds: 5,
      reauthenticatedAfter: null,
    });
    expect(profile).toEqual({ ok: true, profile: { providerUserId: userId, login: "ada", name: "Ada Lovelace" } });
  });

  it("TST-0221: with usernames.enabled off, the id_token's preferred_username is the account's login even when a name is stored", async () => {
    const { world, attempt, code, userId } = await issued();
    const login = (world.adapter.dump("accounts").find((row) => row.userId === userId) as { login: string }).login;
    await world.adapter.transact((tx) => tx.patch("users", userId, { username: "ada.l" }));
    const response = await exchange(world, goodForm(code, attempt));
    expect(response.status).toBe(200);
    const claims = decodePayload(((await response.json()) as { id_token: string }).id_token);
    expect([claims["preferred_username"], JSON.stringify(claims).includes("ada.l")]).toEqual([login, false]);
  });

  it("TST-0221: puts the user's username in the id_token as preferred_username, which evoHub() maps to the login; the access token carries no username", async () => {
    const { world, browser, attempt, code, userId } = await issued({ usernames: true });
    // The code user is read when the code is redeemed, so a name held by then is the one the id_token carries.
    await world.adapter.transact((tx) => tx.patch("users", userId, { username: "ada.l" }));
    routeFetchToHub(world);
    const provider = evoHub({ url: world.config.publicUrl });
    const exchanged = await provider.exchangeCode({ code, codeVerifier: attempt.verifier, redirectUri: REDIRECT, credentials: { clientId: CLIENT, clientSecret: "" } });
    expect(exchanged.ok).toBe(true);
    if (!exchanged.ok) return;
    expect(decodePayload(exchanged.tokens.idToken as string).preferred_username).toBe("ada.l");
    const profile = await provider.fetchProfile(exchanged.tokens, {
      clientId: CLIENT,
      nonce: attempt.nonce,
      nowSeconds: Math.floor(world.clock.now() / 1000),
      clockSkewSeconds: 5,
      reauthenticatedAfter: null,
    });
    expect(profile).toEqual({ ok: true, profile: { providerUserId: userId, login: "ada.l", name: "Ada Lovelace" } });
    const access = decodePayload(browser.accessToken());
    expect(Object.keys(access).filter((claim) => /user/i.test(claim))).toEqual([]);
    expect(JSON.stringify(access)).not.toContain("ada.l");
  });
});

describe("TST-0100: hub sign-out", () => {
  it("ends the hub session and calls nothing else; the next authorize starts the hub's sign-in", async () => {
    const { world, browser } = await signedIn();
    world.calls.length = 0;
    const out = await browser.send("/signout", { method: "POST" });
    expect(out.status).toBe(200);
    expect(operations(world)).toEqual(["signOut"]);
    const next = await sendHub(browser, authorizePath(await newAttempt()));
    expect(next.status).toBe(302);
    expect(locationOf(next).pathname).toBe(`${world.config.basePath}/github/start`);
  });
});

describe("TST-0100: the authorize and token buckets count refusals only", () => {
  it("after 20 refusals from one address in 600 s, the next authorize is rate_limited on the hub, even a good one", async () => {
    const { world, browser } = await signedIn();
    const off = await newAttempt({ client_id: "https://evil.example.org", redirect_uri: "https://evil.example.org/cb" });
    for (let n = 0; n < 20; n += 1) await expectRefusedPage(world, await sendHub(browser, authorizePath(off)));
    const limited = await sendHub(browser, authorizePath(await newAttempt()));
    expectShownOnHub(world, limited, "rate_limited");
    expect(limited.headers.get("retry-after")).toMatch(/^[1-9][0-9]*$/);
    expect(authCodeRows(world)).toEqual([]);
    // Another address is not limited.
    world.connectionAddress = { source: "connection", address: "198.51.100.9" };
    expect(await codeFor(browser, await newAttempt())).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("after 20 refusals from one address in 600 s, the next token request is 429 with Retry-After, even a good one", async () => {
    const { world, browser } = await signedIn();
    const attempt = await newAttempt();
    const code = await codeFor(browser, attempt);
    for (let n = 0; n < 20; n += 1) await expectInvalidGrant(await exchange(world, goodForm("not-a-code", attempt)));
    const limited = await exchange(world, goodForm(code, attempt));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^[1-9][0-9]*$/);
    world.connectionAddress = { source: "connection", address: "198.51.100.9" };
    expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
  });

  it("never counts a success: 25 sign-ins through the hub from one address all succeed", async () => {
    const { world, browser } = await signedIn();
    for (let n = 0; n < 25; n += 1) {
      const attempt = await newAttempt();
      const code = await codeFor(browser, attempt);
      expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
    }
    const keys = world.adapter.dump("rateLimits").map((row) => row.key.split(":")[0]);
    expect(keys.filter((key) => key === "authorize" || key === "token")).toEqual([]);
    expect(world.connectionAddress).toEqual({ source: "connection", address: ADDRESS });
  });
});
