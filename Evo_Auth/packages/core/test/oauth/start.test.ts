// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0016 REQ-0019 REQ-0035 REQ-0052 REQ-0065 REQ-0081 TST-0002
// TST-0002, the start half: start stores nothing and counts toward no bucket; the authorize URL carries an S256
// challenge of the sealed verifier, no scope and the redirect_uri from publicUrl; a start with no redirect parameter
// seals afterSignInUrl without calling validateRedirect, records no redirect_fallback event and touches no bucket; a
// refused redirect goes through the two fallback buckets; and a reverify start acts on a refresh value whose MAC
// verifies (one read of the session and its user, no limiter row) while a forged value or none makes no storage call.

import { describe, expect, it, vi } from "vitest";
import { codeChallengeS256, newNonce, refreshToken } from "../../src/crypto/index.js";
import { start } from "../../src/oauth/index.js";
import {
  Browser,
  CALLBACK_URL,
  bucketRows,
  createWorld,
  events,
  oauthValue,
  operations,
  runStart,
  sealedAttempt,
  sessions,
  setCookies,
  signInThrough,
  snapshot,
  startUrl,
} from "./support.js";

const redirectCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../src/redirect/index.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/redirect/index.js")>();
  return {
    ...real,
    validateRedirect: (...args: Parameters<typeof real.validateRedirect>) => {
      redirectCalls.count += 1;
      return real.validateRedirect(...args);
    },
  };
});

describe("a plain start (TST-0002)", () => {
  it("stores nothing, counts toward no bucket and answers 302 to the provider with the oauth cookie", async () => {
    const w = await createWorld();
    const before = snapshot(w);
    const browser = new Browser();
    const response = await runStart(w, browser, "redirect=%2Fdashboard");
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(snapshot(w)).toBe(before);
    expect(w.calls).toEqual([]);
    expect(setCookies(response)).toEqual([{ name: w.cookies.names.oauth, maxAge: 600 }]);
    const attempt = await sealedAttempt(w, response);
    expect(attempt).toMatchObject({ provider: "github", redirect: "/dashboard", intent: "signin", sessionId: null });
  });

  it("puts an S256 challenge of the sealed verifier, no scope, prompt=select_account and the redirect_uri from publicUrl on the authorize URL", async () => {
    const w = await createWorld();
    const response = await runStart(w, new Browser());
    const url = new URL(response.headers.get("location") as string);
    expect(url.origin).toBe(w.fake.urls.loginBase);
    expect(url.pathname).toBe("/login/oauth/authorize");
    const attempt = await sealedAttempt(w, response);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(await codeChallengeS256(attempt.codeVerifier));
    expect(url.searchParams.get("redirect_uri")).toBe(CALLBACK_URL);
    expect(url.searchParams.get("client_id")).toBe(w.fake.clientId);
    expect(url.searchParams.get("state")).toBe(attempt.state);
    expect(url.searchParams.has("scope")).toBe(false);
    expect(url.searchParams.getAll("prompt")).toEqual(["select_account"]);
    // The state and the verifier are 256-bit values, never the same.
    expect(attempt.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(attempt.codeVerifier).not.toBe(attempt.state);
  });

  it("with no redirect parameter seals afterSignInUrl without calling validateRedirect, with no event and no bucket", async () => {
    const w = await createWorld({ config: { afterSignInUrl: "/home" } });
    const before = snapshot(w);
    redirectCalls.count = 0;
    const response = await runStart(w, new Browser());
    expect(redirectCalls.count).toBe(0);
    expect((await sealedAttempt(w, response)).redirect).toBe("/home");
    expect(events(w, "redirect_fallback")).toEqual([]);
    expect(w.calls).toEqual([]);
    expect(snapshot(w)).toBe(before);
  });

  it("a refused redirect falls back to afterSignInUrl through the two fallback buckets and records one event", async () => {
    const w = await createWorld();
    redirectCalls.count = 0;
    const response = await runStart(w, new Browser(), `redirect=${encodeURIComponent("https://evil.example.net/")}`);
    expect(redirectCalls.count).toBe(1);
    expect((await sealedAttempt(w, response)).redirect).toBe("/");
    expect(operations(w)).toEqual(["hitRateLimit", "hitRateLimit", "recordEvent"]);
    expect(bucketRows(w, "redirect_fallback_site")).toBe(1);
    expect(bucketRows(w, "redirect_fallback")).toBe(1);
    expect(events(w, "redirect_fallback")).toHaveLength(1);
    // A second refusal from the same address still falls back; its event is skipped by the per-address bucket.
    const again = await runStart(w, new Browser(), "redirect=%2F%2Fevil.example.net");
    expect((await sealedAttempt(w, again)).redirect).toBe("/");
    expect(events(w, "redirect_fallback")).toHaveLength(1);
  });

  it("a repeated redirect parameter is refused like any unusable value", async () => {
    const w = await createWorld();
    const response = await runStart(w, new Browser(), "redirect=%2Fa&redirect=%2Fb");
    expect((await sealedAttempt(w, response)).redirect).toBe("/");
    expect(events(w, "redirect_fallback")).toHaveLength(1);
  });

  it("an unknown intent is invalid_request with no cookie and no storage call", async () => {
    const w = await createWorld();
    const response = await runStart(w, new Browser(), "intent=delete");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.example.com/sign-in?error=invalid_request");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(w.calls).toEqual([]);
  });

  it("a cookieless start with a valid redirect touches no bucket and writes no row", async () => {
    const w = await createWorld();
    const before = snapshot(w);
    const response = await start(new Request(startUrl("redirect=%2Fok")), w.ctx());
    expect(response.status).toBe(302);
    expect(w.calls).toEqual([]);
    expect(snapshot(w)).toBe(before);
  });
});

describe("a reverify start (TST-0002, REQ-0065)", () => {
  it("accepted: seals intent reverify and the session id, and the authorize URL carries prompt=select_account", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const [session] = sessions(w);
    w.calls.length = 0;
    const before = snapshot(w);
    const response = await runStart(w, browser, "intent=reverify&redirect=%2Faccount%2Fdelete");
    expect(response.status).toBe(302);
    expect(new URL(response.headers.get("location") as string).searchParams.get("prompt")).toBe("select_account");
    const attempt = await sealedAttempt(w, response);
    expect(attempt).toMatchObject({ intent: "reverify", sessionId: session?.sessionId, redirect: "/account/delete" });
    expect(operations(w)).toEqual(["reverifyStart"]);
    expect(snapshot(w)).toBe(before);
    expect(setCookies(response)).toEqual([{ name: w.cookies.names.oauth, maxAge: 600 }]);
  });

  it("refused after its read (a revoked session): one read of the session and its user, no limiter row, no cookie", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const [session] = sessions(w);
    await w.adapter.transact((tx) => tx.patch("sessions", session!._id, { revokedAt: tx.now(), revokeReason: "admin" }));
    w.calls.length = 0;
    const before = snapshot(w);
    const response = await runStart(w, browser, "intent=reverify");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.example.com/sign-in?error=oauth_failed");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(operations(w)).toEqual(["reverifyStart"]);
    expect(w.calls[0]?.tx).toEqual(["query sessions by_sessionId", "get users"]);
    expect(snapshot(w)).toBe(before);
    expect(bucketRows(w, "")).toBe(0);
  });

  it("a forged refresh value whose MAC fails, and a start with no refresh value, make no storage call and touch no bucket", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const [session] = sessions(w);
    const before = snapshot(w);
    w.calls.length = 0;

    const forged = new Browser();
    forged.jar.set(w.cookies.names.uat, browser.jar.get(w.cookies.names.uat) as string);
    // A real token shape for the session, generation 0, a random nonce and a MAC from another key.
    const { deriveRefreshMacKey, randomBytes } = await import("../../src/crypto/index.js");
    const otherKey = await deriveRefreshMacKey(randomBytes(32));
    forged.jar.set(w.cookies.names.refresh, await refreshToken(otherKey, session!.sessionId, 0, newNonce()));
    const refused = await runStart(w, forged, "intent=reverify");
    expect(refused.headers.get("location")).toBe("https://app.example.com/sign-in?error=oauth_failed");

    const empty = await runStart(w, new Browser(), "intent=reverify");
    expect(empty.headers.get("location")).toBe("https://app.example.com/sign-in?error=oauth_failed");
    expect(empty.headers.getSetCookie()).toEqual([]);
    expect(w.calls).toEqual([]);
    expect(snapshot(w)).toBe(before);
  });

  it("a refused redirect falls back to afterSignInUrl with no limiter row and no redirect_fallback event, with and without a valid candidate", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const before = snapshot(w);
    const limiterRows = w.adapter.dump("rateLimits");
    w.calls.length = 0;
    const accepted = await runStart(w, browser, `intent=reverify&redirect=${encodeURIComponent("https://evil.example")}`);
    expect(accepted.status).toBe(302);
    expect((await sealedAttempt(w, accepted)).redirect).toBe("/");
    const refused = await runStart(w, new Browser(), `intent=reverify&redirect=${encodeURIComponent("https://evil.example")}`);
    expect(refused.headers.get("location")).toBe("https://app.example.com/sign-in?error=oauth_failed");
    // The only limiter row is the earlier sign-in's own sign_in_account count; the starts added none.
    expect(w.adapter.dump("rateLimits")).toEqual(limiterRows);
    expect(bucketRows(w, "redirect_fallback_site") + bucketRows(w, "redirect_fallback")).toBe(0);
    expect(events(w, "redirect_fallback")).toEqual([]);
    expect(operations(w).filter((name) => name !== "reverifyStart")).toEqual([]);
    expect(snapshot(w)).toBe(before);
  });

  it("accepts a relative redirect only: an absolute URL falls back even on an allowed origin, which a plain start keeps", async () => {
    const allowed = "https://app.example.com/account";
    const w = await createWorld({ config: { allowedRedirectOrigins: ["https://app.example.com"] } });
    const { browser } = await signInThrough(w);
    const relative = await runStart(w, browser, "intent=reverify&redirect=%2Faccount%2Fdelete");
    expect((await sealedAttempt(w, relative)).redirect).toBe("/account/delete");
    const absolute = await runStart(w, browser, `intent=reverify&redirect=${encodeURIComponent(allowed)}`);
    expect((await sealedAttempt(w, absolute)).redirect).toBe("/");
    expect(events(w, "redirect_fallback")).toEqual([]);
    const plain = await runStart(w, new Browser(), `redirect=${encodeURIComponent(allowed)}`);
    expect((await sealedAttempt(w, plain)).redirect).toBe(allowed);
  });

  it("reuse at start revokes the session and signs the browser out, with no oauth cookie", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const [session] = sessions(w);
    // Make the browser's token a superseded one: the session has moved on to generation 1.
    await w.adapter.transact((tx) =>
      tx.patch("sessions", session!._id, { currentGeneration: 1, currentNonceHashes: ["moved-on"], previousNonceHash: "older" }),
    );
    const response = await runStart(w, browser, "intent=reverify");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.example.com/sign-in?error=refresh_reuse");
    expect(response.headers.getSetCookie()).toEqual([...w.cookies.signedOut()]);
    expect(oauthValue(w, response)).toBeUndefined();
    expect(sessions(w)[0]?.revokeReason).toBe("refresh_reuse");
    expect(browser.jar.has(w.cookies.names.refresh)).toBe(false);
  });
});
