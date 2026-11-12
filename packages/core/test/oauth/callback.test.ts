// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0019 REQ-0035 REQ-0052 REQ-0075 TST-0002 TST-0040
// TST-0002, the callback half, and TST-0040: every way the callback can be tricked ends in the one oauth_failed
// refusal with the same response, no session row, no session cookie and a cleared oauth cookie; only refusals after the
// oauth cookie opened count toward callback_refusal, and successes never do; the one good run signs in with four
// Set-Cookie headers and sends redirect_uri on the exchange; a callback link replayed in another browser signs nobody in.

import { describe, expect, it } from "vitest";
import { isErrorCode } from "../../src/errors/index.js";
import { isLogEventName } from "../../src/log/index.js";
import { sealFlow } from "../../src/oauth/flow-cookie.js";
import { callback } from "../../src/oauth/index.js";
import {
  Browser,
  CALLBACK_URL,
  REFUSED_LOCATION,
  type World,
  SECOND,
  authorize,
  bucketRows,
  createWorld,
  onlyOAuthCleared,
  runCallback,
  runStart,
  sealedAttempt,
  sessions,
  setCookies,
  signInThrough,
} from "./support.js";

/** A browser that has run start, and the callback URL the fake sent it back to. */
async function started(w: World, edit?: (url: URL) => void): Promise<{ browser: Browser; back: string; response: Response }> {
  const browser = new Browser();
  const response = await runStart(w, browser);
  const back = await authorize(response.headers.get("location") as string, edit);
  return { browser, back, response };
}

/** The one refusal: the same 303 to signInUrl, only the oauth cookie cleared, and no session. */
function expectRefusal(w: World, response: Response): void {
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(REFUSED_LOCATION);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.body).toBeNull();
  expect(onlyOAuthCleared(w, response)).toBe(true);
  expect(sessions(w)).toEqual([]);
}

function withQuery(url: string, name: string, value: string | null): string {
  const edited = new URL(url);
  if (value === null) edited.searchParams.delete(name);
  else edited.searchParams.set(name, value);
  return edited.href;
}

describe("the one good run (TST-0002)", () => {
  it("signs in with four Set-Cookie headers: session, refresh, uat and the cleared oauth cookie", async () => {
    const w = await createWorld();
    const { response } = await signInThrough(w, new Browser(), "redirect=%2Fdashboard");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/dashboard");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const names = setCookies(response).map((cookie) => cookie.name);
    expect(names).toEqual([w.cookies.names.session, w.cookies.names.refresh, w.cookies.names.uat, w.cookies.names.oauth]);
    expect(response.headers.getSetCookie()[3]).toBe(w.cookies.clearOAuth());
    expect(sessions(w)).toHaveLength(1);
    expect(bucketRows(w, "callback_refusal")).toBe(0);
  });

  it("sends the authorize request's redirect_uri on the exchange, so a fake that checks it accepts", async () => {
    const w = await createWorld();
    const { browser, back, response } = await started(w);
    expect(new URL(response.headers.get("location") as string).searchParams.get("redirect_uri")).toBe(CALLBACK_URL);
    const done = await runCallback(w, browser, back);
    expect(done.status).toBe(303);
    expect(sessions(w)).toHaveLength(1);
  });

  it("ignores a redirect in the callback's own query and uses the sealed one", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    const done = await runCallback(w, browser, withQuery(back, "redirect", "https://evil.example.net/"));
    expect(done.headers.get("location")).toBe("/");
  });
});

describe("refusals before the oauth cookie opened touch no bucket (TST-0002)", () => {
  it("a wrong state", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    expectRefusal(w, await runCallback(w, browser, withQuery(back, "state", "A".repeat(43))));
    expect(w.calls).toEqual([]);
  });

  it("a tampered sealed cookie", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    const value = browser.jar.get(w.cookies.names.oauth) as string;
    const last = value.at(-2) === "A" ? "B" : "A";
    browser.jar.set(w.cookies.names.oauth, `${value.slice(0, -2)}${last}${value.at(-1)}`);
    expectRefusal(w, await runCallback(w, browser, back));
    expect(w.calls).toEqual([]);
  });

  it("a truncated cookie", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    browser.jar.set(w.cookies.names.oauth, (browser.jar.get(w.cookies.names.oauth) as string).slice(0, -6));
    expectRefusal(w, await runCallback(w, browser, back));
    expect(w.calls).toEqual([]);
  });

  it("a cookie presented under another cookie name, and a value sealed for another name", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    const value = browser.jar.get(w.cookies.names.oauth) as string;
    browser.jar.delete(w.cookies.names.oauth);
    browser.jar.set("evo_oauth", value);
    expectRefusal(w, await runCallback(w, browser, back));

    const state = new URL(back).searchParams.get("state") as string;
    const other = await sealFlow(
      { key: w.flowKey, cookieName: "__Host-other_oauth", nowMs: w.clock.now() },
      { state, codeVerifier: "v".repeat(43), nonce: "n".repeat(43), provider: "github", redirect: "/", intent: "signin" },
    );
    const second = new Browser();
    second.jar.set(w.cookies.names.oauth, other);
    expectRefusal(w, await runCallback(w, second, back));
    expect(w.calls).toEqual([]);
  });

  it("an expired cookie, by the fake clock", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    w.clock.advance(601 * SECOND);
    expectRefusal(w, await runCallback(w, browser, back));
    expect(w.calls).toEqual([]);
  });

  it("a cookie whose sealed exp differs from the clear one", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    const value = browser.jar.get(w.cookies.names.oauth) as string;
    const dot = value.indexOf(".");
    browser.jar.set(w.cookies.names.oauth, `${Number(value.slice(0, dot)) + 1}${value.slice(dot)}`);
    expectRefusal(w, await runCallback(w, browser, back));
    expect(w.calls).toEqual([]);
  });

  it("a missing oauth cookie: no bucket touched and no row written (a cookieless callback)", async () => {
    const w = await createWorld();
    const { back } = await started(w);
    const response = await callback(new Request(back), w.ctx());
    expectRefusal(w, response);
    expect(w.calls).toEqual([]);
    expect(w.adapter.dump("rateLimits")).toEqual([]);
  });
});

describe("refusals after the oauth cookie opened count toward callback_refusal (TST-0002)", () => {
  it("the cookie of a different provider, refused by the provider check alone", async () => {
    const w = await createWorld();
    const real = await started(w);
    // Everything but the provider is the real attempt's, so only the provider check can refuse it.
    const attempt = await sealedAttempt(w, real.response);
    const other = await sealFlow(
      { key: w.flowKey, cookieName: w.cookies.names.oauth, nowMs: w.clock.now() },
      { state: attempt.state, codeVerifier: attempt.codeVerifier, nonce: attempt.nonce, provider: "gitlab", redirect: attempt.redirect, intent: "signin" },
    );
    const browser = new Browser();
    browser.jar.set(w.cookies.names.oauth, other);
    expectRefusal(w, await runCallback(w, browser, real.back));
    expect(bucketRows(w, "callback_refusal")).toBe(1);
    expect(w.adapter.dump("users")).toEqual([]);
    expect(w.adapter.dump("accounts")).toEqual([]);
    expect(sessions(w)).toEqual([]);
    // The code was never exchanged: the fake spends a code on its first token request, right or wrong, and the real
    // browser's own callback with that same code still signs in.
    const done = await runCallback(w, real.browser, real.back);
    expect(done.headers.getSetCookie()).toHaveLength(4);
    expect(sessions(w)).toHaveLength(1);
  });

  it("a provider error parameter", async () => {
    const w = await createWorld();
    w.fake.failNext("authorize", "access_denied");
    const { browser, back } = await started(w);
    expect(new URL(back).searchParams.get("error")).toBe("access_denied");
    expectRefusal(w, await runCallback(w, browser, back));
    expect(bucketRows(w, "callback_refusal")).toBe(1);
  });

  it("an error parameter beside a valid code still refuses and exchanges nothing", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    expectRefusal(w, await runCallback(w, browser, withQuery(back, "error", "access_denied")));
    // The code was never spent: the fake would still take it.
    expect(bucketRows(w, "callback_refusal")).toBe(1);
  });

  it("a fake GitHub that rejects the verifier", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w, (url) => url.searchParams.set("code_challenge", "x".repeat(43)));
    expectRefusal(w, await runCallback(w, browser, back));
    expect(bucketRows(w, "callback_refusal")).toBe(1);
  });

  it("a fake GitHub that rejects a redirect_uri that differs from the authorize request's", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w, (url) => url.searchParams.set("redirect_uri", `${CALLBACK_URL}/elsewhere`));
    expectRefusal(w, await runCallback(w, browser, back));
    expect(bucketRows(w, "callback_refusal")).toBe(1);
  });

  it("a missing code, and a profile read that fails", async () => {
    const w = await createWorld();
    const first = await started(w);
    expectRefusal(w, await runCallback(w, first.browser, withQuery(first.back, "code", null)));
    w.fake.failNext("user", "server_error");
    const second = await started(w);
    expectRefusal(w, await runCallback(w, second.browser, second.back));
    expect(w.adapter.dump("rateLimits").find((row) => row.key.startsWith("callback_refusal:"))?.count).toBe(2);
  });
});

describe("the callback_refusal bucket (TST-0002, REQ-0019)", () => {
  it("successes from one address never count; refusals trip the bucket, and a tripped bucket answers rate_limited with Retry-After", async () => {
    const w = await createWorld();
    const limit = w.config.rateLimits.callback_refusal.limit;
    // More successful sign-ins than the limit, each by a different provider account, from one address.
    for (let i = 0; i < limit + 1; i++) {
      w.fake.setProfile({ id: 1000 + i, login: `user${i}` });
      const { response } = await signInThrough(w);
      expect(response.status).toBe(303);
      expect(response.headers.getSetCookie()).toHaveLength(4);
    }
    expect(bucketRows(w, "callback_refusal")).toBe(0);

    for (let i = 0; i < limit; i++) {
      w.fake.failNext("authorize", "access_denied");
      const { browser, back } = await started(w);
      expect((await runCallback(w, browser, back)).headers.get("location")).toBe(REFUSED_LOCATION);
    }
    const { browser, back } = await started(w);
    const tripped = await runCallback(w, browser, back);
    expect(tripped.status).toBe(303);
    expect(tripped.headers.get("location")).toBe("https://app.example.com/sign-in?error=rate_limited");
    expect(Number(tripped.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(onlyOAuthCleared(w, tripped)).toBe(true);

    // Another address is not limited by this one.
    w.addressHash = "another-address-hmac";
    const other = await started(w);
    expect((await runCallback(w, other.browser, other.back)).headers.getSetCookie()).toHaveLength(4);
  });
});

describe("a callback from another browser creates no session (TST-0040)", () => {
  it("browser B with no cookie, with another attempt's cookie and with an expired cookie is refused; only A's first use succeeds", async () => {
    const w = await createWorld();
    const a = await started(w);

    // B has no cookie.
    expectRefusal(w, await runCallback(w, new Browser(), a.back));
    // B has the cookie of an attempt it started itself.
    const b = new Browser();
    await runStart(w, b);
    expectRefusal(w, await runCallback(w, b, a.back));

    // A's own first use signs in.
    const first = await runCallback(w, a.browser, a.back);
    expect(first.headers.getSetCookie()).toHaveLength(4);
    expect(sessions(w)).toHaveLength(1);

    // A's cookie replayed with the same link: the code is spent, nothing new is created.
    const replay = new Browser();
    replay.jar.set(w.cookies.names.oauth, a.browser.jar.get(w.cookies.names.oauth) ?? (await oauthOf(w, a.response)));
    const again = await runCallback(w, replay, a.back);
    expect(again.headers.get("location")).toBe(REFUSED_LOCATION);
    expect(sessions(w)).toHaveLength(1);

    // An attempt whose sealed cookie has expired, replayed in B.
    const c = await started(w);
    w.clock.advance(601 * SECOND);
    const late = new Browser();
    late.jar.set(w.cookies.names.oauth, c.browser.jar.get(w.cookies.names.oauth) as string);
    const expired = await runCallback(w, late, c.back);
    expect(expired.headers.get("location")).toBe(REFUSED_LOCATION);
    expect(onlyOAuthCleared(w, expired)).toBe(true);
    expect(sessions(w)).toHaveLength(1);
  });
});

/** The oauth cookie value a start response set. */
async function oauthOf(w: World, response: Response): Promise<string> {
  await sealedAttempt(w, response);
  const line = response.headers.getSetCookie()[0] as string;
  return line.slice(w.cookies.names.oauth.length + 1, line.indexOf(";"));
}

describe("logging", () => {
  it("logs event names and reason codes only, never a code, a state, a cookie or a profile field", async () => {
    const w = await createWorld();
    const { browser, back } = await started(w);
    const code = new URL(back).searchParams.get("code") as string;
    const state = new URL(back).searchParams.get("state") as string;
    const oauth = browser.jar.get(w.cookies.names.oauth) as string;
    await runCallback(w, browser, withQuery(back, "state", "A".repeat(43)));
    const { response } = await signInThrough(w);
    w.fake.failNext("authorize", "access_denied");
    const failed = await started(w);
    await runCallback(w, failed.browser, failed.back);
    const text = JSON.stringify(w.logLines);
    for (const secret of [code, state, oauth, "ada", "Ada Lovelace", ...response.headers.getSetCookie()]) expect(text).not.toContain(secret);
    for (const [event, code] of w.logLines) {
      expect(isLogEventName(event)).toBe(true);
      expect(code === undefined || isErrorCode(code)).toBe(true);
    }
    expect(w.logLines).toContainEqual(["oauth.callback_refused", "oauth_failed"]);
  });
});
