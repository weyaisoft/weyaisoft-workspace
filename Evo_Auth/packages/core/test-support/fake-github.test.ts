// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0003 TST-0030
// TST-0030, the fake GitHub: a full authorize, token and user round trip; a wrong verifier, a wrong secret and a
// mismatched redirect_uri each refused; a reused code refused; and each failure switch. Every secret is generated here.
// For the provider conformance suite (TST-0082): client authentication by HTTP Basic as well as in the body, refused
// when both or neither are used; the record of each token request and of every request's path; the redirect and hang
// switches; extra claims on /user; and the response_type an authorize request carried.

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { codeChallengeS256, newCodeVerifier, newState } from "../src/crypto/random.js";
import { REDIRECT_TARGET_PATH } from "./fake-github.js";
import { type FakeGithub, type FakeGithubUrls, createFakeGithub } from "./index.js";

const REDIRECT = "http://127.0.0.1:9/auth/callback";

let github: FakeGithub;
let urls: FakeGithubUrls;

beforeEach(async () => {
  github = createFakeGithub({ profile: { id: 7, login: "grace", name: null, avatar_url: "https://avatars.example.com/u/7" } });
  urls = await github.start();
});

afterEach(async () => {
  await github.stop();
});

interface Flow {
  readonly code: string;
  readonly verifier: string;
  readonly state: string;
}

/** Runs the authorize step and returns the redirect Location, parsed. */
async function authorize(extra: Record<string, string> = {}, remove: readonly string[] = []): Promise<{ response: Response; location: URL | null; flow: Flow }> {
  const verifier = newCodeVerifier();
  const state = newState();
  const params = new URLSearchParams({
    client_id: github.clientId,
    redirect_uri: REDIRECT,
    state,
    code_challenge: await codeChallengeS256(verifier),
    code_challenge_method: "S256",
    ...extra,
  });
  for (const name of remove) params.delete(name);
  const response = await fetch(`${urls.loginBase}/login/oauth/authorize?${params}`, { redirect: "manual" });
  const header = response.headers.get("location");
  const location = header === null ? null : new URL(header);
  return { response, location, flow: { code: location?.searchParams.get("code") ?? "", verifier, state } };
}

async function exchange(flow: Flow, extra: Record<string, string> = {}, accept: string | null = "application/json"): Promise<Response> {
  const body = new URLSearchParams({
    client_id: github.clientId,
    client_secret: github.clientSecret,
    code: flow.code,
    redirect_uri: REDIRECT,
    code_verifier: flow.verifier,
    ...extra,
  });
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (accept !== null) headers.accept = accept;
  return fetch(`${urls.loginBase}/login/oauth/access_token`, { method: "POST", headers, body });
}

const profileOf = (token: string): Promise<Response> =>
  fetch(`${urls.apiBase}/user`, { headers: { authorization: `Bearer ${token}` } });

describe("the happy path", () => {
  it("serves a full authorize, token and user round trip", async () => {
    const { response, location, flow } = await authorize({ prompt: "select_account", scope: "read:user" });
    expect(response.status).toBe(302);
    expect(`${location!.origin}${location!.pathname}`).toBe(REDIRECT);
    expect(location!.searchParams.get("state")).toBe(flow.state);
    expect(flow.code).not.toBe("");

    const tokenResponse = await exchange(flow);
    expect(tokenResponse.status).toBe(200);
    expect(tokenResponse.headers.get("content-type")).toContain("application/json");
    const granted = (await tokenResponse.json()) as Record<string, string>;
    expect(granted.token_type).toBe("bearer");
    expect(granted.scope).toBe("read:user");
    expect(typeof granted.access_token).toBe("string");

    const userResponse = await profileOf(granted.access_token!);
    expect(userResponse.status).toBe(200);
    expect(await userResponse.json()).toEqual({ id: 7, login: "grace", name: null, avatar_url: "https://avatars.example.com/u/7" });
  });

  it("records what the provider sent, including prompt and scope, or their absence", async () => {
    await authorize({ prompt: "select_account", scope: "read:user" });
    await authorize();
    const [first, second] = github.authorizeRequests;
    expect(first).toMatchObject({ clientId: github.clientId, redirectUri: REDIRECT, codeChallengeMethod: "S256", prompt: "select_account", scope: "read:user" });
    expect(second).toMatchObject({ prompt: null, scope: null });
    expect(github.authorizeRequests).toHaveLength(2);
  });

  it("answers in form encoding when Accept does not ask for JSON, and sends an empty scope when none was asked", async () => {
    const { flow } = await authorize();
    const response = await exchange(flow, {}, null);
    const fields = new URLSearchParams(await response.text());
    expect(fields.get("token_type")).toBe("bearer");
    expect(fields.get("scope")).toBe("");
    expect(fields.get("access_token")).not.toBeNull();
  });

  it("returns a profile changed with setProfile", async () => {
    github.setProfile({ login: "renamed" });
    const { flow } = await authorize();
    const granted = (await (await exchange(flow)).json()) as Record<string, string>;
    expect(((await (await profileOf(granted.access_token!)).json()) as Record<string, unknown>).login).toBe("renamed");
  });

  it("refuses an unknown token on /user with 401", async () => {
    expect((await profileOf("not-a-token")).status).toBe(401);
    expect((await fetch(`${urls.apiBase}/user`)).status).toBe(401);
  });
});

describe("authorize refusals", () => {
  it("refuses an unknown client_id and each missing parameter without redirecting", async () => {
    const unknown = await authorize({ client_id: "someone-else" });
    expect(unknown.response.status).toBe(400);
    expect(unknown.location).toBeNull();
    for (const name of ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method"]) {
      const missing = await authorize({}, [name]);
      expect(missing.response.status, name).toBe(400);
      expect(missing.location, name).toBeNull();
    }
    expect((await authorize({ code_challenge_method: "plain" })).response.status).toBe(400);
    expect(github.authorizeRequests).toHaveLength(0);
  });
});

describe("token refusals", () => {
  const refusal = async (response: Response): Promise<Record<string, string>> => {
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, string>;
    expect(body.access_token).toBeUndefined();
    expect(typeof body.error_description).toBe("string");
    return body;
  };

  it("refuses a wrong verifier", async () => {
    const { flow } = await authorize();
    const body = await refusal(await exchange(flow, { code_verifier: newCodeVerifier() }));
    expect(body.error).toBe("bad_verification_code");
  });

  it("refuses a wrong secret and a wrong client id", async () => {
    const wrongSecret = await authorize();
    expect((await refusal(await exchange(wrongSecret.flow, { client_secret: "not-the-secret" }))).error).toBe("incorrect_client_credentials");
    const wrongId = await authorize();
    expect((await refusal(await exchange(wrongId.flow, { client_id: "someone-else" }))).error).toBe("incorrect_client_credentials");
  });

  it("refuses a redirect_uri that differs from the authorize request's, and a missing one", async () => {
    const differs = await authorize();
    expect((await refusal(await exchange(differs.flow, { redirect_uri: `${REDIRECT}/` }))).error).toBe("redirect_uri_mismatch");
    const missing = await authorize();
    expect((await refusal(await exchange(missing.flow, { redirect_uri: "" }))).error).toBe("redirect_uri_mismatch");
  });

  it("refuses an unknown code and a missing verifier", async () => {
    const unknown = await authorize();
    expect((await refusal(await exchange({ ...unknown.flow, code: "not-a-code" }))).error).toBe("bad_verification_code");
    const noVerifier = await authorize();
    expect((await refusal(await exchange(noVerifier.flow, { code_verifier: "" }))).error).toBe("bad_verification_code");
  });

  it("refuses a reused code, and spends a code on a wrong first use", async () => {
    const reused = await authorize();
    expect((await exchange(reused.flow)).status).toBe(200);
    expect((await refusal(await exchange(reused.flow))).error).toBe("bad_verification_code");

    const spent = await authorize();
    await refusal(await exchange(spent.flow, { code_verifier: newCodeVerifier() }));
    expect((await refusal(await exchange(spent.flow))).error).toBe("bad_verification_code");
  });

  it("puts neither the code, the secret nor the verifier in a refusal", async () => {
    const { flow } = await authorize();
    const text = await (await exchange(flow, { code_verifier: newCodeVerifier(), client_secret: "wrong-secret-value" })).text();
    for (const value of [flow.code, flow.verifier, github.clientSecret, "wrong-secret-value"]) expect(text).not.toContain(value);
  });
});

describe("failure switches", () => {
  it("makes authorize redirect with error=access_denied and the state, once", async () => {
    github.failNext("authorize", "access_denied");
    const denied = await authorize();
    expect(denied.response.status).toBe(302);
    expect(denied.location!.searchParams.get("error")).toBe("access_denied");
    expect(denied.location!.searchParams.get("state")).toBe(denied.flow.state);
    expect(denied.location!.searchParams.has("code")).toBe(false);
    expect((await authorize()).location!.searchParams.has("code")).toBe(true);
  });

  it("makes the token endpoint answer an error, a 500 or a body that is not JSON, once each, without spending the code", async () => {
    const { flow } = await authorize();
    github.failNext("token", "error");
    const error = (await (await exchange(flow)).json()) as Record<string, string>;
    expect(typeof error.error).toBe("string");

    github.failNext("token", "server_error");
    expect((await exchange(flow)).status).toBe(500);

    github.failNext("token", "not_json");
    const notJson = await exchange(flow);
    expect(notJson.status).toBe(200);
    await expect(notJson.json()).rejects.toThrow();

    expect((await exchange(flow)).status).toBe(200);
  });

  it("makes /user answer 401, 500 or a profile with no id, once each", async () => {
    const { flow } = await authorize();
    const { access_token: token } = (await (await exchange(flow)).json()) as Record<string, string>;

    github.failNext("user", "unauthorized");
    expect((await profileOf(token!)).status).toBe(401);
    github.failNext("user", "server_error");
    expect((await profileOf(token!)).status).toBe(500);
    github.failNext("user", "no_id");
    const noId = await profileOf(token!);
    expect(noId.status).toBe(200);
    const body = (await noId.json()) as Record<string, unknown>;
    expect(body.id).toBeUndefined();
    expect(body.login).toBe("grace");

    expect(((await (await profileOf(token!)).json()) as Record<string, unknown>).id).toBe(7);
  });

  it("queues failures: two calls to failNext fail the next two requests", async () => {
    github.failNext("user", "server_error");
    github.failNext("user", "server_error");
    expect((await profileOf("x")).status).toBe(500);
    expect((await profileOf("x")).status).toBe(500);
    expect((await profileOf("x")).status).toBe(401);
  });
});

describe("start and stop", () => {
  it("listens on loopback, refuses a second start and a read of urls before start, and closes on stop", async () => {
    expect(new URL(urls.loginBase).hostname).toBe("127.0.0.1");
    await expect(github.start()).rejects.toThrow("start was called twice");
    expect(() => createFakeGithub().urls).toThrow("start the fake");
    await github.stop();
    await github.stop();
    await expect(profileOf("x")).rejects.toThrow();
  });
});

/** A token request authenticated by HTTP Basic, with the given body fields beside the flow's own. */
function exchangeBasic(flow: Flow, id: string, secret: string, extra: Record<string, string> = {}): Promise<Response> {
  const encode = (value: string): string => new URLSearchParams([["", value]]).toString().slice(1);
  const body = new URLSearchParams({ grant_type: "authorization_code", code: flow.code, redirect_uri: REDIRECT, code_verifier: flow.verifier, ...extra });
  return fetch(`${urls.loginBase}/login/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", authorization: `Basic ${btoa(`${encode(id)}:${encode(secret)}`)}` },
    body,
  });
}

const tokenError = async (response: Response): Promise<string | undefined> => ((await response.json()) as Record<string, string>).error;

describe("client authentication", () => {
  it("accepts the client id and secret in an HTTP Basic header, and records basic", async () => {
    const { flow } = await authorize();
    const response = await exchangeBasic(flow, github.clientId, github.clientSecret);
    expect(await tokenError(response)).toBeUndefined();
    expect(github.tokenRequests).toEqual([{ clientAuth: "basic", grantType: "authorization_code" }]);
  });

  it("records post for the pair in the body, with no grant_type when none was sent", async () => {
    const { flow } = await authorize();
    expect(await tokenError(await exchange(flow))).toBeUndefined();
    expect(github.tokenRequests).toEqual([{ clientAuth: "post", grantType: null }]);
  });

  it("refuses a wrong secret in the Basic header", async () => {
    const { flow } = await authorize();
    expect(await tokenError(await exchangeBasic(flow, github.clientId, newState()))).toBe("incorrect_client_credentials");
  });

  it("refuses a request that authenticates both ways, even with the right pair in each", async () => {
    const { flow } = await authorize();
    const response = await exchangeBasic(flow, github.clientId, github.clientSecret, { client_id: github.clientId, client_secret: github.clientSecret });
    expect(await tokenError(response)).toBe("incorrect_client_credentials");
    expect(github.tokenRequests.map((request) => request.clientAuth)).toEqual(["both"]);
  });

  it("refuses a request that does not authenticate at all", async () => {
    const { flow } = await authorize();
    const body = new URLSearchParams({ client_id: github.clientId, code: flow.code, redirect_uri: REDIRECT, code_verifier: flow.verifier });
    const response = await fetch(`${urls.loginBase}/login/oauth/access_token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body,
    });
    expect(await tokenError(response)).toBe("incorrect_client_credentials");
    expect(github.tokenRequests.map((request) => request.clientAuth)).toEqual(["none"]);
  });
});

describe("what the fake records and the switches the conformance suite uses", () => {
  it("records the method and path of every request, and the response_type of an authorize request", async () => {
    await authorize({ response_type: "code" });
    await profileOf("not-a-token");
    expect(github.requests).toEqual([
      { method: "GET", path: "/login/oauth/authorize" },
      { method: "GET", path: "/user" },
    ]);
    expect(github.authorizeRequests[0]?.responseType).toBe("code");
  });

  it("redirects the token request once to the redirect target, which answers a good token to a client that follows", async () => {
    const { flow } = await authorize();
    github.failNext("token", "redirect");
    const response = await fetch(`${urls.loginBase}/login/oauth/access_token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ client_id: github.clientId, client_secret: github.clientSecret, code: flow.code }),
      redirect: "manual",
    });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(REDIRECT_TARGET_PATH);
    const followed = await fetch(`${urls.loginBase}${REDIRECT_TARGET_PATH}`, { method: "POST" });
    const granted = (await followed.json()) as Record<string, string>;
    expect((await profileOf(granted.access_token!)).status).toBe(200);
  });

  it("redirects the user request once to the redirect target, which answers the profile", async () => {
    github.failNext("user", "redirect");
    const response = await fetch(`${urls.apiBase}/user`, { redirect: "manual" });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(REDIRECT_TARGET_PATH);
    expect(((await (await fetch(`${urls.apiBase}${REDIRECT_TARGET_PATH}`)).json()) as Record<string, unknown>).id).toBe(7);
  });

  it("leaves a token or user request unanswered with hang, until the client gives up", async () => {
    github.failNext("user", "hang");
    await expect(fetch(`${urls.apiBase}/user`, { signal: AbortSignal.timeout(100) })).rejects.toThrow();
    github.failNext("token", "hang");
    await expect(fetch(`${urls.loginBase}/login/oauth/access_token`, { method: "POST", body: "", signal: AbortSignal.timeout(100) })).rejects.toThrow();
  });

  it("lays extra claims over the profile, replacing the previous set, and clears them with an empty object", async () => {
    const { flow } = await authorize();
    const granted = (await (await exchange(flow)).json()) as Record<string, string>;
    const base = { id: 7, login: "grace", name: null, avatar_url: "https://avatars.example.com/u/7" };
    github.setExtraClaims({ id: "text-id", data: { nested: true } });
    expect(await (await profileOf(granted.access_token!)).json()).toEqual({ ...base, id: "text-id", data: { nested: true } });
    github.setExtraClaims({ other: 1 });
    expect(await (await profileOf(granted.access_token!)).json()).toEqual({ ...base, other: 1 });
    github.setExtraClaims({});
    expect(await (await profileOf(granted.access_token!)).json()).toEqual(base);
  });
});
