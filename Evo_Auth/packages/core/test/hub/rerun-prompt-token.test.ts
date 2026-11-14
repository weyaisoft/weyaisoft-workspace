// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0111 REQ-0112 TST-0100
// TST-0100, the hub's routes: a rerun (prompt=login, max_age=0) whose upstream sign-in did not move the hub session's
// sign-in time answers login_required and makes no code; the rerun is bound to its own request through the sealed
// oauth cookie and never through a URL; prompt=none never shows a page; the token bucket is per client and address;
// and a code_verifier must have RFC 7636's form before any code is redeemed. Through auth.handler on the in-memory
// adapter, with the fake GitHub as the hub's provider.

import { afterEach, describe, expect, it, vi } from "vitest";
import { base64urlDecode, codeChallengeS256 } from "../../src/crypto/index.js";
import { Browser, ORIGIN, SECOND, type World, authorize as fakeAuthorize, expectRefusal, operations, request, signInThrough } from "../handler/support.js";
import {
  CLIENT,
  OTHER_CLIENT,
  OTHER_REDIRECT,
  REDIRECT,
  TOKEN,
  type Attempt,
  authorizePath,
  codeFor,
  exchange,
  expectInvalidGrant,
  expectSentToClient,
  expectRefusedPage,
  follow,
  goodForm,
  hubWorld,
  locationOf,
  newAttempt,
  sendHub,
  signInFrom,
} from "./support.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The account id the fake GitHub signs in as when the person upstream is someone else, linked to no hub user. */
const STRANGER = { id: 9_999_001, login: "mallory", name: "Mallory" };

async function signedIn(world?: World): Promise<{ world: World; browser: Browser }> {
  const hub = world ?? (await hubWorld());
  const { browser, response } = await signInThrough(hub);
  expect(response.status).toBe(303);
  return { world: hub, browser };
}

function authCodeRows(world: World): readonly Record<string, unknown>[] {
  return world.adapter.dump("authCodes") as unknown as readonly Record<string, unknown>[];
}

function bucketRows(world: World, bucket: string): readonly { readonly key: string }[] {
  return world.adapter.dump("rateLimits").filter((row) => row.key.split(":")[0] === bucket);
}

function decodePayload(jwt: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(jwt.split(".")[1] as string) as Uint8Array)) as Record<string, unknown>;
}

/** login_required with the state, a 303 to the validated redirect_uri and nothing else in its query. */
function expectLoginRequired(response: Response, redirectUri: string, state: string): void {
  expect(response.status).toBe(303);
  const location = locationOf(response);
  expect(location.origin + location.pathname).toBe(redirectUri);
  expect([...location.searchParams]).toEqual([
    ["error", "login_required"],
    ["state", state],
  ]);
}

/** The code a 303 to redirect_uri carries, after checking its target and state. */
function codeIn(response: Response, attempt: Attempt): string {
  expect(response.status).toBe(303);
  const location = locationOf(response);
  expect(location.origin + location.pathname).toBe(attempt.params["redirect_uri"]);
  expect(location.searchParams.get("state")).toBe(attempt.state);
  const code = location.searchParams.get("code");
  if (code === null) throw new Error("test: the answer carries no code");
  return code;
}

/** The three legs of a rerun, so a test can act between them. */
interface Rerun {
  readonly attempt: Attempt;
  readonly back: string;
  /** authorize's 302 to the hub's reverification. */
  readonly toReverify: Response;
  /** Follows it to start, which answers a 302 to the provider. */
  toProvider(): Promise<Response>;
  /** The provider's answer: the callback URL on the hub. */
  upstream(toProvider: Response): Promise<string>;
}

async function startRerun(browser: Browser, extra: Record<string, string | null>): Promise<Rerun> {
  const attempt = await newAttempt(extra);
  const toReverify = await sendHub(browser, authorizePath(attempt));
  expect(toReverify.status).toBe(302);
  const start = locationOf(toReverify);
  expect(start.searchParams.get("intent")).toBe("reverify");
  const back = start.searchParams.get("redirect") as string;
  return {
    attempt,
    back,
    toReverify,
    toProvider: async () => {
      const response = await follow(browser, toReverify);
      expect(response.status).toBe(302);
      return response;
    },
    upstream: (toProvider) => fakeAuthorize(toProvider.headers.get("location") as string),
  };
}

/** Runs a rerun through the provider and the callback; returns the callback's answer, a 303 to the way back. */
async function throughCallback(browser: Browser, rerun: Rerun): Promise<Response> {
  const callback = await rerun.upstream(await rerun.toProvider());
  const returned = await browser.send(callback);
  expect(returned.status).toBe(303);
  expect(returned.headers.get("location")).toBe(rerun.back);
  return returned;
}

// Each case below starts 120 seconds after the hub sign-in, so max_age=1 finds that sign-in too old (review 14 section
// 17.1).
for (const [what, extra] of [
  ["prompt=login", { prompt: "login" }],
  ["max_age=0", { max_age: "0" }],
  ["max_age=1 and a sign-in older than a second", { max_age: "1" }],
] as const) {
  describe(`TST-0100: a rerun asked with ${what}`, () => {
    it("refused upstream (another account signed in there) yields login_required and no code", async () => {
      const { world, browser } = await signedIn();
      world.clock.advance(120 * SECOND);
      const rerun = await startRerun(browser, extra);
      world.fake.setProfile(STRANGER);
      const returned = await throughCallback(browser, rerun);
      world.calls.length = 0;
      const answer = await follow(browser, returned);
      expectLoginRequired(answer, REDIRECT, rerun.attempt.state);
      // No code was made or stored, and the refusal counted no hit: the bucket was only peeked.
      expect(operations(world)).not.toContain("issueAuthCode");
      expect(world.calls.filter((call) => call.operation === "hitRateLimit").map((call) => call.args[3])).toEqual([true]);
      expect(authCodeRows(world)).toEqual([]);
      expect(bucketRows(world, "authorize")).toEqual([]);
      // The sealed rerun is used up with the answer; it never loops back to a sign-in.
      expect(answer.headers.getSetCookie().some((line) => line.startsWith(`${world.cookies.names.oauth}=;`) || /Max-Age=0/.test(line))).toBe(true);
      expect(browser.jar.has(world.cookies.names.oauth)).toBe(false);
    });

    it("that succeeds issues a code whose id_token's auth_time is at or after the rerun's start", async () => {
      const { world, browser } = await signedIn();
      world.clock.advance(120 * SECOND);
      const startedAt = world.clock.now();
      const rerun = await startRerun(browser, extra);
      world.clock.advance(7 * SECOND);
      const answer = await follow(browser, await throughCallback(browser, rerun));
      const code = codeIn(answer, rerun.attempt);
      expect(browser.jar.has(world.cookies.names.oauth)).toBe(false);
      const token = await exchange(world, goodForm(code, rerun.attempt));
      expect(token.status).toBe(200);
      const { id_token: idToken } = (await token.json()) as { id_token: string };
      const authTime = decodePayload(idToken)["auth_time"] as number;
      expect(authTime).toBeGreaterThanOrEqual(Math.floor(startedAt / 1000));
      expect(authTime).toBe(Math.floor((startedAt + 7 * SECOND) / 1000));
    });
  });
}

describe("TST-0100: max_age above 0 (review 14 section 17.1)", () => {
  it("returns a code at once with max_age=3600 and a recent sign-in, its auth_time that sign-in's", async () => {
    const { world, browser } = await signedIn();
    const signedInAt = world.clock.now();
    world.clock.advance(60 * SECOND);
    const attempt = await newAttempt({ max_age: "3600" });
    const code = codeIn(await sendHub(browser, authorizePath(attempt)), attempt);
    expect(world.fake.authorizeRequests).toHaveLength(1);
    const token = await exchange(world, goodForm(code, attempt));
    const { id_token: idToken } = (await token.json()) as { id_token: string };
    expect(decodePayload(idToken)["auth_time"]).toBe(Math.floor(signedInAt / 1000));
  });

  it("is satisfied by the first sign-in it starts, which returns without max_age and gets a code", async () => {
    const world = await hubWorld();
    const browser = new Browser(world);
    const attempt = await newAttempt({ max_age: "1" });
    const toStart = await sendHub(browser, authorizePath(attempt));
    expect(locationOf(toStart).searchParams.has("intent")).toBe(false);
    const back = await signInFrom(browser, toStart);
    world.clock.advance(5 * SECOND);
    codeIn(await follow(browser, back), attempt);
    expect(world.fake.authorizeRequests).toHaveLength(1);
  });

  it("counts whole seconds as auth_time does: a sign-in exactly max_age seconds old gets a code, one a second older a rerun", async () => {
    const { world, browser } = await signedIn();
    // The last millisecond of the 120th whole second after the sign-in's second: more than 120 s in milliseconds
    // unless the sign-in fell on the last millisecond of its second, but 120 in whole seconds.
    const signedInAt = world.clock.now();
    world.clock.advance(120 * SECOND - (signedInAt % SECOND) + SECOND - 1);
    const atLimit = await newAttempt({ max_age: "120" });
    codeIn(await sendHub(browser, authorizePath(atLimit)), atLimit);
    world.clock.advance(1);
    const past = await newAttempt({ max_age: "120" });
    const answer = await sendHub(browser, authorizePath(past));
    expect(answer.status).toBe(302);
    expect(locationOf(answer).searchParams.get("intent")).toBe("reverify");
  });

  it("reruns when the session's sign-in time moves back between the max_age read and the code, and the code made is used up", async () => {
    // checkSession answers as if the sign-in were recent; the code store then finds the real, older one.
    const world = await hubWorld({
      replace: { checkSession: async () => ({ outcome: "live", userId: "user", session: { createdAt: Number.MAX_SAFE_INTEGER } }) },
    });
    const { browser } = await signedIn(world);
    world.clock.advance(120 * SECOND);
    world.calls.length = 0;
    const attempt = await newAttempt({ max_age: "60" });
    const answer = await sendHub(browser, authorizePath(attempt));
    expect(answer.status).toBe(302);
    expect(locationOf(answer).searchParams.get("intent")).toBe("reverify");
    expect(operations(world).filter((name) => name !== "hitRateLimit")).toEqual(["checkSession", "issueAuthCode", "redeemAuthCode", "reverifyStart", "getSelf"]);
    expect(authCodeRows(world)).toEqual([]);
  });
});

describe("TST-0100: the rerun travels only in the sealed oauth cookie", () => {
  it("leaves no trace in the way back: it is the same path a request without prompt gets, and the start URL names only intent and redirect", async () => {
    const { world, browser } = await signedIn();
    const rerun = await startRerun(browser, { prompt: "login", max_age: "0" });
    expect([...locationOf(rerun.toReverify).searchParams.keys()]).toEqual(["intent", "redirect"]);
    const { prompt: _p, max_age: _m, ...checked } = rerun.attempt.params;
    expect(Object.fromEntries(new URL(rerun.back, ORIGIN).searchParams)).toEqual(checked);
    // The way back a plain request (no hub session, no prompt) is given for the same parameters is the same string.
    const plain = await sendHub(new Browser(world), `${authorizePath({ ...rerun.attempt, params: checked })}`);
    expect(locationOf(plain).searchParams.get("redirect")).toBe(rerun.back);
    // The rerun and its start are in the oauth cookie, sealed: no part of the way back is readable in it.
    const sealed = browser.jar.get(world.cookies.names.oauth) as string;
    expect(sealed).toMatch(/^[0-9]+\.[A-Za-z0-9_-]+$/);
    expect(sealed.includes(rerun.attempt.state)).toBe(false);
  });

  it("a way back that arrives without the sealed rerun is an ordinary authorize request", async () => {
    const { world, browser } = await signedIn();
    world.clock.advance(60 * SECOND);
    const rerun = await startRerun(browser, { prompt: "login" });
    world.fake.setProfile(STRANGER);
    const returned = await throughCallback(browser, rerun);
    browser.jar.delete(world.cookies.names.oauth);
    codeIn(await follow(browser, returned), rerun.attempt);
  });

  it("a way back reached without going through the provider is login_required, not a loop", async () => {
    const { world, browser } = await signedIn();
    world.clock.advance(60 * SECOND);
    const rerun = await startRerun(browser, { prompt: "login" });
    const answer = await sendHub(browser, new URL(rerun.back, ORIGIN).href);
    expectLoginRequired(answer, REDIRECT, rerun.attempt.state);
    expect(authCodeRows(world)).toEqual([]);
  });

  it("a second tab's plain authorize during a pending rerun issues its own code and leaves the first's rerun pending", async () => {
    const { world, browser } = await signedIn();
    world.clock.advance(60 * SECOND);
    const rerun = await startRerun(browser, { prompt: "login" });
    const oauth = world.cookies.names.oauth;

    // Before start: the pending rerun is in the cookie.
    const beforeStart = browser.jar.get(oauth);
    const second = await newAttempt();
    const secondAnswer = await sendHub(browser, authorizePath(second));
    codeIn(secondAnswer, second);
    expect(secondAnswer.headers.getSetCookie()).toEqual([]);
    expect(browser.jar.get(oauth)).toBe(beforeStart);

    // Between start and the callback: the reverify attempt is in the cookie.
    const toProvider = await rerun.toProvider();
    const duringAttempt = browser.jar.get(oauth);
    const third = await newAttempt();
    const thirdAnswer = await sendHub(browser, authorizePath(third));
    codeIn(thirdAnswer, third);
    expect(thirdAnswer.headers.getSetCookie()).toEqual([]);
    expect(browser.jar.get(oauth)).toBe(duringAttempt);

    // The first tab's rerun is still pending and still decides its own answer.
    world.fake.setProfile(STRANGER);
    const returned = await browser.send(await rerun.upstream(toProvider));
    expect(returned.headers.get("location")).toBe(rerun.back);
    const fourth = await newAttempt();
    codeIn(await sendHub(browser, authorizePath(fourth)), fourth);
    expectLoginRequired(await follow(browser, returned), REDIRECT, rerun.attempt.state);
  });

  it("the sealed rerun of one client cannot be used with another client or another redirect", async () => {
    // The client lists a second callback address, so a request for it passes the client rule and meets the rerun.
    const allowedClients = [REDIRECT, OTHER_REDIRECT, `${CLIENT}/elsewhere/callback`];
    const { world, browser } = await signedIn(await hubWorld({ config: { hub: { enabled: true, allowedClients } } }));
    world.clock.advance(60 * SECOND);
    const rerun = await startRerun(browser, { prompt: "login" });
    world.fake.setProfile(STRANGER);
    const returned = await throughCallback(browser, rerun);
    const pending = browser.jar.get(world.cookies.names.oauth);
    expect(pending).toBeDefined();

    // The same state, nonce and challenge, for another client and for another redirect on the same client: each is
    // its own request, answered as an ordinary one, and the pending rerun stays as it was.
    const same = { state: rerun.attempt.state, nonce: rerun.attempt.nonce, code_challenge: rerun.attempt.params["code_challenge"] as string };
    for (const other of [
      { ...same, client_id: OTHER_CLIENT, redirect_uri: OTHER_REDIRECT },
      { ...same, redirect_uri: `${CLIENT}/elsewhere/callback` },
      { ...same, scope: "openid" },
    ]) {
      const attempt = await newAttempt(other);
      const answer = await sendHub(browser, authorizePath(attempt));
      expect(locationOf(answer).searchParams.get("code")).not.toBeNull();
      expect(answer.headers.getSetCookie()).toEqual([]);
      expect(browser.jar.get(world.cookies.names.oauth)).toBe(pending);
    }
    expectLoginRequired(await follow(browser, returned), REDIRECT, rerun.attempt.state);
  });

  it("a session whose sign-in time moves back between the read and the code gets no code, and the code made is used up", async () => {
    // checkSession answers as if the rerun had moved the sign-in time; the code store then finds the real, older one.
    const world = await hubWorld({
      replace: { checkSession: async () => ({ outcome: "live", userId: "user", session: { createdAt: Number.MAX_SAFE_INTEGER } }) },
    });
    const { browser } = await signedIn(world);
    world.clock.advance(60 * SECOND);
    const rerun = await startRerun(browser, { prompt: "login" });
    world.fake.setProfile(STRANGER);
    const returned = await throughCallback(browser, rerun);
    world.calls.length = 0;
    expectLoginRequired(await follow(browser, returned), REDIRECT, rerun.attempt.state);
    expect(operations(world).filter((name) => name !== "hitRateLimit")).toEqual(["checkSession", "issueAuthCode", "redeemAuthCode"]);
    expect(authCodeRows(world)).toEqual([]);
  });

  it("a first sign-in with prompt=login is satisfied by that sign-in", async () => {
    const world = await hubWorld();
    const browser = new Browser(world);
    const attempt = await newAttempt({ prompt: "login" });
    const toStart = await sendHub(browser, authorizePath(attempt));
    expect(locationOf(toStart).searchParams.has("intent")).toBe(false);
    expect(toStart.headers.getSetCookie()).toEqual([]);
    const back = await signInFrom(browser, toStart);
    codeIn(await follow(browser, back), attempt);
    expect(world.fake.authorizeRequests).toHaveLength(1);
  });
});

describe("TST-0100: prompt=none", () => {
  it("returns login_required with the state when there is no hub session, starting no sign-in and counting nothing", async () => {
    const world = await hubWorld();
    const attempt = await newAttempt({ prompt: "none" });
    const answer = await sendHub(new Browser(world), authorizePath(attempt));
    expectLoginRequired(answer, REDIRECT, attempt.state);
    expect(answer.headers.getSetCookie()).toEqual([]);
    expect(world.calls.map((call) => [call.operation, call.args[3]])).toEqual([["hitRateLimit", true]]);
    expect(world.fake.authorizeRequests).toEqual([]);
  });

  it("returns a code with a live hub session, as with no prompt", async () => {
    const { world, browser } = await signedIn();
    const attempt = await newAttempt({ prompt: "none" });
    const code = codeIn(await sendHub(browser, authorizePath(attempt)), attempt);
    expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
  });

  it("returns login_required for a session that has ended, and for a banned user's", async () => {
    const { world, browser } = await signedIn();
    const [user] = world.adapter.dump("users");
    expect((await world.storage.banUser(user?._id as string)).outcome).toBe("banned");
    const attempt = await newAttempt({ prompt: "none" });
    expectLoginRequired(await sendHub(browser, authorizePath(attempt)), REDIRECT, attempt.state);

    const second = await signedIn();
    expect((await second.browser.send("/signout", { method: "POST" })).status).toBe(200);
    const afterSignOut = await newAttempt({ prompt: "none" });
    expectLoginRequired(await sendHub(second.browser, authorizePath(afterSignOut)), REDIRECT, afterSignOut.state);
  });

  it("returns login_required with the signed-out cookies for a superseded refresh token, which revokes the hub session", async () => {
    const { world, browser } = await signedIn();
    const stale = browser.header() as string;
    expect((await browser.send("/token", { method: "POST" })).status).toBe(200);
    world.clock.advance(31 * SECOND);
    const attempt = await newAttempt({ prompt: "none" });
    const answer = await sendHub(new Browser(world), authorizePath(attempt), { cookie: stale });
    expectLoginRequired(answer, REDIRECT, attempt.state);
    expect(answer.headers.getSetCookie()).toEqual([...world.cookies.signedOut()]);
    expect(bucketRows(world, "authorize")).toHaveLength(1);
  });

  // Review 14 section 17.1: the request is valid, and the hub cannot satisfy it without showing a page.
  for (const [what, extra] of [
    ["max_age=1 and a sign-in older than a second", { prompt: "none", max_age: "1" }],
    ["max_age=0", { prompt: "none", max_age: "0" }],
  ] as const) {
    it(`returns login_required with the state for ${what}, starting no rerun and making no code`, async () => {
      const { world, browser } = await signedIn();
      world.clock.advance(120 * SECOND);
      const attempt = await newAttempt(extra);
      const answer = await sendHub(browser, authorizePath(attempt));
      expectLoginRequired(answer, REDIRECT, attempt.state);
      expect(answer.headers.getSetCookie()).toEqual([]);
      expect(authCodeRows(world)).toEqual([]);
      expect(bucketRows(world, "authorize")).toEqual([]);
      expect(world.fake.authorizeRequests).toHaveLength(1);
    });
  }

  it("returns login_required with max_age and no hub session, as without it", async () => {
    const world = await hubWorld();
    const attempt = await newAttempt({ prompt: "none", max_age: "1" });
    expectLoginRequired(await sendHub(new Browser(world), authorizePath(attempt)), REDIRECT, attempt.state);
    expect(world.fake.authorizeRequests).toEqual([]);
  });

  for (const [what, extra] of [
    ["prompt=none login", { prompt: "none login" }],
    ["prompt=login none", { prompt: "login none" }],
  ] as const) {
    it(`sends ${what} back to redirect_uri as invalid_request with the state`, async () => {
      const { world, browser } = await signedIn();
      const attempt = await newAttempt(extra);
      expectSentToClient(await sendHub(browser, authorizePath(attempt)), REDIRECT, attempt.state);
      expect(authCodeRows(world)).toEqual([]);
    });
  }

  it("leaves every other prompt value as it was: ignored, so consent with no session starts the sign-in and select_account gives a code", async () => {
    const world = await hubWorld();
    const toStart = await sendHub(new Browser(world), authorizePath(await newAttempt({ prompt: "consent" })));
    expect(toStart.status).toBe(302);
    expect(locationOf(toStart).pathname).toBe(`${world.config.basePath}/github/start`);
    const { browser } = await signedIn(world);
    const attempt = await newAttempt({ prompt: "select_account", max_age: "60" });
    codeIn(await sendHub(browser, authorizePath(attempt)), attempt);
  });
});

describe("TST-0100: the token bucket is per client and address", () => {
  it("two apps behind one address do not share a lockout: 20 refusals for one leave the other's exchange served", async () => {
    const { world, browser } = await signedIn();
    const notes = await newAttempt();
    const notesCode = await codeFor(browser, notes);
    const tasks = await newAttempt({ client_id: OTHER_CLIENT, redirect_uri: OTHER_REDIRECT });
    const tasksCode = await codeFor(browser, tasks);
    for (let n = 0; n < 20; n += 1) await expectInvalidGrant(await exchange(world, goodForm("not-a-code", notes)));
    const limited = await exchange(world, goodForm(notesCode, notes));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^[1-9][0-9]*$/);
    expect((await exchange(world, goodForm(tasksCode, tasks))).status).toBe(200);
    expect(bucketRows(world, "token")).toHaveLength(1);
    // The same app from another address is not limited either.
    world.connectionAddress = { source: "connection", address: "198.51.100.9" };
    expect((await exchange(world, goodForm(notesCode, notes))).status).toBe(200);
  });

  it("counts a request the client rule refuses against the address alone, so unchecked client ids make one bucket and lock out no app", async () => {
    const { world, browser } = await signedIn();
    const attempt = await newAttempt();
    const code = await codeFor(browser, attempt);
    const statuses: number[] = [];
    for (let n = 0; n < 25; n += 1) {
      const stranger = `https://s${n}.evil.example.org`;
      statuses.push((await exchange(world, goodForm(code, attempt, { client_id: stranger, redirect_uri: `${stranger}/cb` }))).status);
    }
    expect(statuses.slice(0, 20).every((status) => status === 400)).toBe(true);
    expect(statuses.slice(20).every((status) => status === 429)).toBe(true);
    expect(bucketRows(world, "token")).toHaveLength(1);
    expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
  });
});

describe("TST-0100: the code_verifier has RFC 7636's form", () => {
  const malformed: readonly (readonly [string, (form: URLSearchParams, verifier: string) => void])[] = [
    ["42 characters", (form) => form.set("code_verifier", "a".repeat(42))],
    ["129 characters", (form) => form.set("code_verifier", "a".repeat(129))],
    ["a character outside the unreserved set", (form, verifier) => form.set("code_verifier", `${verifier.slice(0, -1)}+`)],
    ["a percent sign", (form, verifier) => form.set("code_verifier", `${verifier.slice(0, -1)}%`)],
    ["empty", (form) => form.set("code_verifier", "")],
    ["repeated", (form, verifier) => form.append("code_verifier", verifier)],
  ];
  for (const [what, change] of malformed) {
    it(`refuses a verifier that is ${what} with 400 invalid_request, before the code is redeemed`, async () => {
      const { world, browser } = await signedIn();
      const attempt = await newAttempt();
      const code = await codeFor(browser, attempt);
      const form = new URLSearchParams(goodForm(code, attempt));
      change(form, attempt.verifier);
      world.calls.length = 0;
      const response = await world.handle(
        request(world, TOKEN, { method: "POST", origin: null, headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString() }),
      );
      await expectRefusal(response, 400, "invalid_request");
      expect(operations(world)).toEqual(["hitRateLimit"]);
      // The code was not used up.
      expect((await exchange(world, goodForm(code, attempt))).status).toBe(200);
    });
  }

  for (const length of [43, 128]) {
    it(`accepts a verifier of ${length} unreserved characters, every kind among them`, async () => {
      const { world, browser } = await signedIn();
      const verifier = "Az09-._~".repeat(16).slice(0, length);
      const attempt = await newAttempt({ code_challenge: await codeChallengeS256(verifier) });
      const code = await codeFor(browser, attempt);
      expect((await exchange(world, goodForm(code, attempt, { code_verifier: verifier }))).status).toBe(200);
    });
  }
});

describe("TST-0100: refusals before the client is checked stay on the hub", () => {
  it("still shows a refused client on the hub with prompt=none", async () => {
    const world = await hubWorld();
    const attempt = await newAttempt({ prompt: "none", client_id: "https://evil.example.org", redirect_uri: "https://evil.example.org/cb" });
    await expectRefusedPage(world, await sendHub(new Browser(world), authorizePath(attempt)));
  });
});
