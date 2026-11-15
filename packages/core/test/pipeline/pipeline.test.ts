// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0015 REQ-0072 TST-0043
// TST-0043 and the rest of the pipeline's contract: the order commit, then sign, then set cookies; a signing or MAC
// failure after the commit sets no cookie and leaves a recoverable state; every outcome of exchangeRefresh and of the
// sign-in commit maps to its class; and the logger only ever receives event names and reason codes. The rotation path
// runs on the real in-memory adapter with the real exchangeRefresh; the sign-in path runs on a storage double that
// supplies completeSignIn and revokeSession (support.ts), and end to end in the sign-in tests.

import { afterAll, describe, expect, it } from "vitest";
import { newSessionId, refreshToken as realRefreshToken, verifyRefresh } from "../../src/crypto/index.js";
import { isErrorCode } from "../../src/errors/index.js";
import { accountSubject } from "../../src/ratelimit/index.js";
import { isLogEventName } from "../../src/log/index.js";
import { type IssueResult, type IssuedResult, type PipelineContext, issueSession } from "../../src/pipeline/index.js";
import type { AccessTokenSigner, SignedAccessToken } from "../../src/tokens/sign.js";
import { createFailingSigner } from "../../test-support/index.js";
import {
  type Browser,
  type World,
  PROFILE,
  SECOND,
  STORED_NAME,
  cookie,
  createWorld,
  mint,
  rotation,
  sessionRow,
  signIn,
  signInOp,
  snapshot,
} from "./support.js";

// Every world made in this file, so the log check at the end covers every case.
const worlds: World[] = [];
// Every token and nonce this file saw, so the log check can look for them.
const secrets: string[] = [];

async function world(options: Parameters<typeof createWorld>[0] = {}): Promise<World> {
  const made = await createWorld(options);
  worlds.push(made);
  return made;
}

/** Markers planted in the profile: none may reach a log line or an error's text. */
const MARKED_PROFILE = {
  ...PROFILE,
  login: "MARKER-login-7f3a",
  displayName: "MARKER-name-7f3a",
  providerUserId: "MARKER-id-7f3a",
} as const;

/** The class rules every result keeps: issued has the three cookies, terminal exactly the signed-out set, others none. */
function expectClassRules(w: World, result: IssueResult): void {
  if (result.kind === "issued") {
    expect(result.setCookie).toHaveLength(3);
    const names = result.setCookie.map((line) => line.slice(0, line.indexOf("=")));
    expect(names).toEqual([w.cookies.names.session, w.cookies.names.refresh, w.cookies.names.uat]);
  } else if (result.kind === "terminal") {
    expect(result.setCookie).toEqual(w.cookies.signedOut());
  } else {
    expect(result.setCookie).toEqual([]);
  }
}

function issued(result: IssueResult): IssuedResult {
  if (result.kind !== "issued") throw new Error(`test: expected issued, got ${result.kind} ${"code" in result ? result.code : ""}`);
  const refresh = cookie(result.setCookie, result.setCookie[1]!.slice(0, result.setCookie[1]!.indexOf("=")))!.value;
  secrets.push(result.accessToken, refresh, refresh.split(".")[2]!);
  return result;
}

function refreshValue(w: World, result: IssuedResult): string {
  return cookie(result.setCookie, w.cookies.names.refresh)!.value;
}

async function rotate(w: World, browser: Browser, refresh: string, overrides: Partial<PipelineContext> = {}): Promise<IssueResult> {
  const result = await issueSession(w.ctx(overrides), await rotation(w, browser.uat, [refresh]));
  expectClassRules(w, result);
  return result;
}

async function signedInBrowser(w: World): Promise<Browser> {
  const browser = await signIn(w);
  secrets.push(browser.first.value, browser.first.nonce);
  return browser;
}

describe("a successful rotation", () => {
  it("issues a refresh token that verifies for the returned session id and carries the returned generation", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const result = issued(await rotate(w, browser, browser.first.value));
    expect(result.commit).toBe("rotated");
    expect(result.sessionId).toBe(browser.sessionId);
    expect(result.generation).toBe(1);
    const value = refreshValue(w, result);
    const verified = await verifyRefresh(w.macKey, value, result.sessionId);
    expect(verified?.generation).toBe(1);
    expect(sessionRow(w, browser.sessionId).currentNonceHashes).toEqual([verified?.nonceHash]);

    // Presenting it rotates again.
    const again = issued(await rotate(w, browser, value));
    expect(again.generation).toBe(2);
  });

  it("issues an access token the real verifier accepts, with the returned claims, a jti and exp not after the session's expiry", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const result = issued(await rotate(w, browser, browser.first.value));
    const checked = await w.verifier.verifyAccessToken(result.accessToken);
    if (!checked.ok) throw new Error(`test: the access token was refused: ${checked.failure}`);
    expect(checked.claims.sub).toBe(browser.userId);
    expect(checked.claims.sid).toBe(browser.sessionId);
    expect(checked.claims.name).toBe("Pipeline Tester");
    expect(checked.claims.picture).toBe("https://avatars.example.com/pipeline-tester.png");
    expect(checked.claims.jti).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(checked.claims.iat).toBe(Math.floor(w.clock.now() / SECOND));
    // expiresAt is milliseconds, an integer, the token's exp times 1,000, never after the session's expiry.
    expect(result.expiresAt).toBe(checked.claims.exp * SECOND);
    expect(Number.isInteger(result.expiresAt)).toBe(true);
    expect(result.expiresAt).toBeLessThanOrEqual(sessionRow(w, browser.sessionId).expiresAt);

    const next = issued(await rotate(w, browser, refreshValue(w, result)));
    const nextClaims = await w.verifier.verifyAccessToken(next.accessToken);
    expect(nextClaims.ok && nextClaims.claims.jti).not.toBe(checked.claims.jti);
  });

  it("TST-0191: carries no vat for a session never verified, and the session's lastVerifiedAt as vat once it has one", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const plain = issued(await rotate(w, browser, browser.first.value));
    const before = await w.verifier.verifyAccessToken(plain.accessToken);
    if (!before.ok) throw new Error(`test: the access token was refused: ${before.failure}`);
    expect(before.claims).not.toHaveProperty("vat");

    const verifiedAt = w.clock.now() - 1_500;
    await w.adapter.transact(async (tx) => {
      const [row] = await tx.query("sessions", "by_sessionId", { eq: [browser.sessionId], limit: 1 });
      if (row === undefined) throw new Error("test setup: the session is missing");
      await tx.patch("sessions", row._id, { lastVerifiedAt: verifiedAt });
    });
    const after = issued(await rotate(w, browser, refreshValue(w, plain)));
    const checked = await w.verifier.verifyAccessToken(after.accessToken);
    if (!checked.ok) throw new Error(`test: the access token was refused: ${checked.failure}`);
    expect(checked.claims.vat).toBe(Math.floor(verifiedAt / SECOND));
  });

  it("sets the session, refresh and uat cookies together, with the attributes the writer gives", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const result = issued(await rotate(w, browser, browser.first.value));
    const lifeLeft = Math.floor((sessionRow(w, browser.sessionId).expiresAt - w.clock.now()) / SECOND);
    const tokenLeft = Math.floor((result.expiresAt - w.clock.now()) / SECOND);
    expect(result.setCookie).toEqual(
      w.cookies.signedIn({
        accessToken: result.accessToken,
        accessTokenMaxAge: tokenLeft,
        refreshToken: refreshValue(w, result),
        sessionMaxAge: lifeLeft,
        sessionId: browser.sessionId,
        signedInSeconds: Math.floor(sessionRow(w, browser.sessionId).createdAt / SECOND),
      }),
    );
    expect(result.setCookie[0]).toMatch(/; Max-Age=300; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
    expect(result.setCookie[1]).toMatch(/; Path=\/auth; Secure; HttpOnly; SameSite=Lax$/);
    expect(result.setCookie[2]).toMatch(new RegExp(`=\\d+\\.${browser.sessionId}; Max-Age=${lifeLeft}; Path=/; Secure; SameSite=Lax$`));
  });

  it("commits before the MAC and the signer, sets cookies after both, and reads the clock once", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const order: string[] = [];
    const real = createFailingSigner(w.config);
    let macGeneration: number | undefined;
    let clockReadings = 0;
    const result = await rotate(w, browser, browser.first.value, {
      storage: {
        ...w.storage,
        exchangeRefresh: async (...args) => {
          const outcome = await w.storage.exchangeRefresh(...args);
          order.push("commit");
          return outcome;
        },
      },
      refreshToken: async (key, sid, generation, nonce) => {
        order.push("mac");
        macGeneration = generation;
        return realRefreshToken(key, sid, generation, nonce);
      },
      signer: {
        signAccessToken: (key, input) => {
          order.push("sign");
          return real.signAccessToken(key, input);
        },
      },
      cookies: {
        ...w.cookies,
        signedIn: (values) => {
          order.push("cookies");
          return w.cookies.signedIn(values);
        },
      },
      clock: () => {
        clockReadings += 1;
        return w.clock.now();
      },
    });
    issued(result);
    expect(order).toEqual(["commit", "mac", "sign", "cookies"]);
    // The request's candidate is generation 0; the MAC is over the generation the operation returned.
    expect(macGeneration).toBe(1);
    expect(clockReadings).toBe(1);
  });

  it("passes the storage operation ids and hashes only: no token, nonce or key", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const result = issued(await rotate(w, browser, browser.first.value));
    expect(w.calls.map((call) => call.operation)).toEqual(["exchangeRefresh"]);
    const [sessionId, candidates, newNonceHash] = w.calls[0]!.args as [string, { generation: number; nonceHash: string }[], string];
    expect(sessionId).toBe(browser.sessionId);
    expect(candidates).toEqual([{ generation: 0, nonceHash: browser.first.nonceHash }]);
    const verified = await verifyRefresh(w.macKey, refreshValue(w, result), sessionId);
    expect(newNonceHash).toBe(verified?.nonceHash);
    expectNoSecretIn(w.calls[0]!.args, [refreshValue(w, result), result.accessToken, browser.first.value]);
  });
});

/** No argument is a key, and no token, nonce, MAC or token part appears in the arguments' text. */
function expectNoSecretIn(args: readonly unknown[], tokens: readonly string[]): void {
  const walk = (value: unknown): void => {
    expect(value instanceof CryptoKey).toBe(false);
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === "object") Object.values(value).forEach(walk);
  };
  args.forEach(walk);
  const text = JSON.stringify(args);
  for (const token of tokens) {
    expect(text).not.toContain(token);
    // The session id (22 characters) is an argument by design; the nonce, MAC and token parts are longer.
    for (const part of token.split(".")) if (part.length > 22) expect(text).not.toContain(part);
  }
}

describe("a successful sign-in", () => {
  it("creates the session with an id and nonce hash the pipeline made, and issues generation 0", async () => {
    const w = await world();
    const before = snapshot(w);
    const result = issued(await issueSession(w.ctx(), signInOp()));
    expectClassRules(w, result);
    expect(snapshot(w)).not.toBe(before);
    expect(result.commit).toBe("signed_in");
    expect(result.generation).toBe(0);
    expect(w.calls.map((call) => call.operation)).toEqual(["completeSignIn"]);
    const [profile, subject, userAgent, replaced, newSessionId, newNonceHash] = w.calls[0]!.args;
    expect(profile).toEqual(PROFILE);
    expect(subject).toBe(await accountSubject(PROFILE.provider, PROFILE.providerUserId));
    expect(userAgent).toBe("Test Browser/1.0");
    expect(replaced).toBeNull();
    expect(newSessionId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(result.sessionId).toBe(newSessionId);
    const verified = await verifyRefresh(w.macKey, refreshValue(w, result), result.sessionId);
    expect(verified).toEqual({ generation: 0, nonceHash: newNonceHash });
    expectNoSecretIn(w.calls[0]!.args, [refreshValue(w, result), result.accessToken]);
    const claims = await w.verifier.verifyAccessToken(result.accessToken);
    expect(claims.ok && claims.claims.sid).toBe(result.sessionId);
    expect(claims.ok && claims.claims.sub).toBe(result.userId);
  });

  it("passes the replaced session through as the verified candidates the route gave", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const replaced = await rotation(w, browser.uat, [browser.first.value]);
    issued(await issueSession(w.ctx(), { ...signInOp(), replaced: { sessionId: replaced.sessionId, candidates: replaced.candidates } }));
    expect(w.calls[0]!.args[3]).toEqual({ sessionId: browser.sessionId, candidates: replaced.candidates });
  });

  it("passes the commit accountSubject of the profile's provider pair, made before the storage call", async () => {
    const w = await world();
    const other = { ...PROFILE, providerUserId: "777" };
    issued(await issueSession(w.ctx(), signInOp(PROFILE)));
    issued(await issueSession(w.ctx(), signInOp(other)));
    expect(w.calls.map((call) => call.operation)).toEqual(["completeSignIn", "completeSignIn"]);
    // The value is already a string when the call is made: the pipeline awaited the hash in its preflight.
    expect(typeof w.calls[0]!.args[1]).toBe("string");
    expect(w.calls[0]!.args[1]).toBe(await accountSubject(PROFILE.provider, PROFILE.providerUserId));
    expect(w.calls[1]!.args[1]).toBe(await accountSubject(other.provider, other.providerUserId));
    expect(w.calls[0]!.args[1]).not.toBe(w.calls[1]!.args[1]);
    expect(JSON.stringify(w.calls.map((call) => call.args[1]))).not.toContain(PROFILE.providerUserId);
  });
});

describe("a failure after the commit (TST-0043)", () => {
  it("the signer made to throw on a rotation: signing_failed, no Set-Cookie, the rotation stands", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const signer = createFailingSigner(w.config);
    signer.failNext();
    const result = await rotate(w, browser, browser.first.value, { signer });
    expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
    expect(sessionRow(w, browser.sessionId).currentGeneration).toBe(1);
    expect(sessionRow(w, browser.sessionId).revokedAt).toBeUndefined();
    // Nothing more is written for a rotation, and the signer is never retried.
    expect(w.calls.map((call) => call.operation)).toEqual(["exchangeRefresh"]);
    expect(signer.calls).toBe(1);
  });

  it("the signer made to throw on a sign-in: signing_failed, no Set-Cookie, the new session revoked as sign_failed", async () => {
    const w = await world();
    const signer = createFailingSigner(w.config);
    signer.failNext();
    const result = await issueSession(w.ctx({ signer }), signInOp(MARKED_PROFILE));
    expectClassRules(w, result);
    expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
    expect(w.calls.map((call) => call.operation)).toEqual(["completeSignIn", "revokeSession"]);
    const createdId = w.calls[0]!.args[4];
    expect(w.calls[1]!.args).toEqual([createdId, "sign_failed"]);
    const row = sessionRow(w, createdId as string);
    expect(row.revokedAt).toBe(w.clock.now());
    expect(row.revokeReason).toBe("sign_failed");
    expect(signer.calls).toBe(1);
  });

  it("the refresh MAC made to throw after the commit of a rotation: signing_failed, no Set-Cookie, the rotation stands", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const result = await rotate(w, browser, browser.first.value, {
      refreshToken: async () => {
        throw new Error("refresh MAC told to fail");
      },
    });
    expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
    expect(sessionRow(w, browser.sessionId).currentGeneration).toBe(1);
    expect(w.calls.map((call) => call.operation)).toEqual(["exchangeRefresh"]);
  });

  it("the refresh MAC made to throw after the commit of a sign-in: signing_failed, the new session revoked as sign_failed", async () => {
    const w = await world();
    const result = await issueSession(
      w.ctx({
        refreshToken: async () => {
          throw new Error("refresh MAC told to fail");
        },
      }),
      signInOp(MARKED_PROFILE),
    );
    expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
    expect(w.calls.map((call) => call.operation)).toEqual(["completeSignIn", "revokeSession"]);
    expect(sessionRow(w, w.calls[0]!.args[4] as string).revokeReason).toBe("sign_failed");
  });

  it("the cookie writer refusing after the commit is signing_failed with no Set-Cookie", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const result = await rotate(w, browser, browser.first.value, {
      cookies: {
        ...w.cookies,
        signedIn: () => {
          throw new TypeError("cookies: refused");
        },
      },
    });
    expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
    expect(sessionRow(w, browser.sessionId).currentGeneration).toBe(1);
  });

  it("a failed sign-in whose revocation also throws is still signing_failed, logged by event name, and the session stays live", async () => {
    const w = await world();
    w.double.breakRevoke();
    const signer = createFailingSigner(w.config);
    signer.failAll();
    const result = await issueSession(w.ctx({ signer }), signInOp(MARKED_PROFILE));
    expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
    expect(w.logLines).toEqual([
      ["pipeline.sign_failed", "signing_failed"],
      ["pipeline.sign_failed_revoke_failed", "unavailable"],
    ]);
    // What is left: a live session whose token never left the server.
    expect(sessionRow(w, w.calls[0]!.args[4] as string).revokedAt).toBeUndefined();
  });

  it("after a failed rotation the previous token works inside the grace window and the retry gets a sibling", async () => {
    const w = await world({ grace: 30 });
    const browser = await signedInBrowser(w);
    const signer = createFailingSigner(w.config);
    signer.failNext();
    expect((await rotate(w, browser, browser.first.value, { signer })).kind).toBe("transient");

    w.clock.advance(29 * SECOND);
    const retry = issued(await rotate(w, browser, browser.first.value));
    expect(retry.commit).toBe("grace");
    expect(retry.generation).toBe(1);
    expect(sessionRow(w, browser.sessionId).currentNonceHashes).toHaveLength(2);
    expect((await verifyRefresh(w.macKey, refreshValue(w, retry), browser.sessionId))?.generation).toBe(1);
  });

  it("with the window at 0 the retry after a failed rotation revokes the session", async () => {
    const w = await world({ grace: 0 });
    const browser = await signedInBrowser(w);
    const signer = createFailingSigner(w.config);
    signer.failNext();
    expect((await rotate(w, browser, browser.first.value, { signer })).kind).toBe("transient");

    const retry = await rotate(w, browser, browser.first.value);
    expect(retry).toEqual({ kind: "terminal", code: "refresh_reuse", setCookie: w.cookies.signedOut() });
    expect(sessionRow(w, browser.sessionId).revokeReason).toBe("refresh_reuse");
  });
});

describe("the number in uat and the unit of expiresAt", () => {
  it("uat carries the session's sign-in time, the same number after sign-in and after three rotations", async () => {
    const w = await world();
    // Sign in part-way through a second, so a value in milliseconds or one taken from the clock would differ.
    w.clock.advance(1234);
    const first = issued(await issueSession(w.ctx(), signInOp()));
    const createdSeconds = Math.floor(sessionRow(w, first.sessionId).createdAt / SECOND);
    const uats = [cookie(first.setCookie, w.cookies.names.uat)!.value];
    let refresh = refreshValue(w, first);
    for (const step of [7 * SECOND, 61 * SECOND, 3600 * SECOND]) {
      w.clock.advance(step);
      const next = issued(await issueSession(w.ctx(), await rotation(w, uats.at(-1)!, [refresh])));
      expect(next.commit).toBe("rotated");
      uats.push(cookie(next.setCookie, w.cookies.names.uat)!.value);
      refresh = refreshValue(w, next);
    }
    expect(uats).toEqual(Array(4).fill(`${createdSeconds}.${first.sessionId}`));
  });

  it("a sign-in's expiresAt is milliseconds: the token's exp times 1,000, an integer, never after the session's expiry", async () => {
    const w = await world();
    w.clock.advance(1234);
    const result = issued(await issueSession(w.ctx(), signInOp()));
    const checked = await w.verifier.verifyAccessToken(result.accessToken);
    if (!checked.ok) throw new Error(`test: the access token was refused: ${checked.failure}`);
    expect(result.expiresAt).toBe(checked.claims.exp * SECOND);
    expect(Number.isInteger(result.expiresAt)).toBe(true);
    expect(result.expiresAt).toBeLessThanOrEqual(sessionRow(w, result.sessionId).expiresAt);
    expect(result.expiresAt).toBeGreaterThan(w.clock.now());
  });
});

describe("session life left", () => {
  async function nearExpiry(msLeft: number, offset = 0): Promise<{ w: World; browser: Browser; result: IssueResult }> {
    const w = await world();
    w.clock.advance(offset);
    const browser = await signedInBrowser(w);
    w.clock.set(sessionRow(w, browser.sessionId).expiresAt - msLeft);
    return { w, browser, result: await rotate(w, browser, browser.first.value) };
  }

  it("Max-Age is the whole seconds left rounded down: 1,600 ms left gives Max-Age=1", async () => {
    const { w, result } = await nearExpiry(1600);
    const done = issued(result);
    for (const name of [w.cookies.names.session, w.cookies.names.refresh, w.cookies.names.uat]) {
      expect(cookie(done.setCookie, name)?.maxAge).toBe(1);
    }
  });

  it("a rotation with 1,400 ms left sets the refresh and uat cookies with Max-Age=1", async () => {
    const { w, result } = await nearExpiry(1400);
    const done = issued(result);
    expect(cookie(done.setCookie, w.cookies.names.refresh)?.maxAge).toBe(1);
    expect(cookie(done.setCookie, w.cookies.names.uat)?.maxAge).toBe(1);
    expect(cookie(done.setCookie, w.cookies.names.session)?.maxAge).toBe(1);
  });

  // The clock at 0, 300, 500 and 900 ms into the second: the session then expires 400 ms later, at 400, 700, 900 and
  // 300 ms into a second, so the session's own check is exercised wherever the access token's exp falls.
  for (const clockMs of [0, 300, 500, 900]) {
    it(`a rotation with 400 ms left, the clock ${clockMs} ms into the second, ends as session_ended with the cookies cleared, though the rotation committed`, async () => {
      const { w, browser, result } = await nearExpiry(400, (clockMs + 400) % SECOND);
      expect(w.clock.now() % SECOND).toBe(clockMs);
      expect(result).toEqual({ kind: "terminal", code: "session_ended", setCookie: w.cookies.signedOut() });
      expect(cookie(result.setCookie, w.cookies.names.session)).toEqual({ value: "", maxAge: 0 });
      expect(cookie(result.setCookie, w.cookies.names.refresh)).toEqual({ value: "", maxAge: 0 });
      expect(cookie(result.setCookie, w.cookies.names.uat)?.value).toBe("0");
      expect(sessionRow(w, browser.sessionId).currentGeneration).toBe(1);
    });
  }

  it("an access token with under one second left, when the session expires mid-second, also ends as session_ended", async () => {
    // The session expires 500 ms into a second; with 1,100 ms of session left, the token's exp (rounded down to a
    // second) is 600 ms away.
    const { w, result } = await nearExpiry(1100, 500);
    expect(result).toEqual({ kind: "terminal", code: "session_ended", setCookie: w.cookies.signedOut() });
  });
});

describe("each storage outcome maps to its class", () => {
  it("exchangeRefresh reuse is terminal refresh_reuse", async () => {
    const w = await world({ grace: 30 });
    const browser = await signedInBrowser(w);
    issued(await rotate(w, browser, browser.first.value));
    w.clock.advance(31 * SECOND);
    expect(await rotate(w, browser, browser.first.value)).toEqual({ kind: "terminal", code: "refresh_reuse", setCookie: w.cookies.signedOut() });
  });

  it("exchangeRefresh invalid_refresh (a newer generation) is terminal invalid_refresh", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const newer = await mint(w, browser.sessionId, 5);
    expect(await rotate(w, browser, newer.value)).toEqual({ kind: "terminal", code: "invalid_refresh", setCookie: w.cookies.signedOut() });
  });

  it("exchangeRefresh session_ended is terminal session_ended", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    w.clock.set(sessionRow(w, browser.sessionId).expiresAt);
    expect(await rotate(w, browser, browser.first.value)).toEqual({ kind: "terminal", code: "session_ended", setCookie: w.cookies.signedOut() });
  });

  it("exchangeRefresh rate_limited is transient, with no Set-Cookie and the retry-after seconds", async () => {
    const w = await world({ config: { refresh: { reuseGraceSeconds: 30 }, rateLimits: { session_refresh: { limit: 1, windowSeconds: 600 } } } });
    const browser = await signedInBrowser(w);
    issued(await rotate(w, browser, browser.first.value));
    const limited = await rotate(w, browser, browser.first.value);
    expect(limited).toEqual({ kind: "transient", code: "rate_limited", retryAfterSeconds: 600, setCookie: [] });
  });

  it("the sign-in commit's user_refused and session_exists are refused with no Set-Cookie, and rate_limited is transient", async () => {
    const w = await world();
    for (const outcome of ["user_refused", "session_exists"] as const) {
      w.double.refuseWith({ outcome });
      const result = await issueSession(w.ctx(), signInOp(MARKED_PROFILE));
      expectClassRules(w, result);
      expect(result).toEqual({ kind: "refused", code: "oauth_failed", reason: outcome, setCookie: [] });
    }
    w.double.refuseWith({ outcome: "rate_limited", retryAfterSeconds: 42 });
    expect(await issueSession(w.ctx(), signInOp(MARKED_PROFILE))).toEqual({
      kind: "transient",
      code: "rate_limited",
      retryAfterSeconds: 42,
      setCookie: [],
    });
    // A refused sign-in revokes nothing.
    expect(w.calls.map((call) => call.operation)).toEqual(["completeSignIn", "completeSignIn", "completeSignIn"]);
  });

  it("a storage operation that throws is transient unavailable with no Set-Cookie", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const broken = async (): Promise<never> => {
      throw new Error("storage down");
    };
    const rotationResult = await rotate(w, browser, browser.first.value, { storage: { ...w.storage, exchangeRefresh: broken } });
    expect(rotationResult).toEqual({ kind: "transient", code: "unavailable", setCookie: [] });
    const signInResult = await issueSession(w.ctx({ storage: { ...w.storage, completeSignIn: broken } }), signInOp(MARKED_PROFILE));
    expect(signInResult).toEqual({ kind: "transient", code: "unavailable", setCookie: [] });
    expect(w.adapter.dump("sessions")).toHaveLength(1);
  });
});

describe("values the commit returned, not the request's", () => {
  it("a rotation's refresh token, access token, uat and ids carry the session id and generation the commit returned", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const returnedId = newSessionId();
    const result = issued(
      await rotate(w, browser, browser.first.value, {
        storage: {
          ...w.storage,
          exchangeRefresh: async (...args) => {
            const outcome = await w.storage.exchangeRefresh(...args);
            if (outcome.outcome !== "rotated") throw new Error("test: expected the real exchange to rotate");
            // The request named generation 0 of browser.sessionId; the commit answers another session and generation 7.
            return { ...outcome, sessionId: returnedId, generation: 7 };
          },
        },
      }),
    );
    expect(result.sessionId).toBe(returnedId);
    expect(result.generation).toBe(7);
    const value = refreshValue(w, result);
    expect((await verifyRefresh(w.macKey, value, returnedId))?.generation).toBe(7);
    expect(await verifyRefresh(w.macKey, value, browser.sessionId)).toBeNull();
    expect(value.split(".").slice(0, 2)).toEqual([returnedId, "7"]);
    const claims = await w.verifier.verifyAccessToken(result.accessToken);
    expect(claims.ok && claims.claims.sid).toBe(returnedId);
    const createdSeconds = Math.floor(sessionRow(w, browser.sessionId).createdAt / SECOND);
    expect(cookie(result.setCookie, w.cookies.names.uat)?.value).toBe(`${createdSeconds}.${returnedId}`);
  });

  /** completeSignIn wrapped to answer a session id other than the one the pipeline generated. */
  function signInReturning(w: World, returnedId: string): Partial<PipelineContext> {
    return {
      storage: {
        ...w.storage,
        completeSignIn: async (...args) => {
          const outcome = await w.storage.completeSignIn(...args);
          if (outcome.outcome !== "signed_in") throw new Error("test: expected the double to sign in");
          return { ...outcome, sessionId: returnedId };
        },
      },
    };
  }

  it("a sign-in's refresh token, access token, uat and ids carry the session id the commit returned, not the generated one", async () => {
    const w = await world();
    const returnedId = newSessionId();
    const result = issued(await issueSession(w.ctx(signInReturning(w, returnedId)), signInOp()));
    const generatedId = w.calls[0]!.args[4] as string;
    expect(generatedId).not.toBe(returnedId);
    expect(result.sessionId).toBe(returnedId);
    expect(result.generation).toBe(0);
    const value = refreshValue(w, result);
    expect((await verifyRefresh(w.macKey, value, returnedId))?.generation).toBe(0);
    expect(await verifyRefresh(w.macKey, value, generatedId)).toBeNull();
    const claims = await w.verifier.verifyAccessToken(result.accessToken);
    expect(claims.ok && claims.claims.sid).toBe(returnedId);
    const createdSeconds = Math.floor(sessionRow(w, generatedId).createdAt / SECOND);
    expect(cookie(result.setCookie, w.cookies.names.uat)?.value).toBe(`${createdSeconds}.${returnedId}`);
  });

  it("a failed sign-in revokes the session id the commit returned, not the generated one", async () => {
    const w = await world();
    const returnedId = newSessionId();
    const signer = createFailingSigner(w.config);
    signer.failNext();
    const result = await issueSession(w.ctx({ ...signInReturning(w, returnedId), signer }), signInOp());
    expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
    expect(w.calls.map((call) => call.operation)).toEqual(["completeSignIn", "revokeSession"]);
    expect(w.calls[0]!.args[4]).not.toBe(returnedId);
    expect(w.calls[1]!.args).toEqual([returnedId, "sign_failed"]);
  });

  it("a sign-in signs with the name and avatar the commit returned, not the profile's", async () => {
    const w = await world();
    const result = issued(await issueSession(w.ctx(), signInOp()));
    const checked = await w.verifier.verifyAccessToken(result.accessToken);
    if (!checked.ok) throw new Error(`test: the access token was refused: ${checked.failure}`);
    expect(PROFILE.displayName).not.toBe(STORED_NAME);
    expect(checked.claims.name).toBe(STORED_NAME);
    // The commit returned a null avatar, so the token carries no picture, though the profile has one.
    expect(PROFILE.avatarUrl).not.toBeNull();
    expect(checked.claims.picture).toBeUndefined();
  });
});

describe("the signer's result is checked before any cookie", () => {
  /** A signer whose real result is changed by `bend` before the pipeline sees it. */
  function bentSigner(w: World, bend: (signed: SignedAccessToken) => unknown): AccessTokenSigner {
    const real = createFailingSigner(w.config);
    return { signAccessToken: async (key, input) => bend(await real.signAccessToken(key, input)) as SignedAccessToken };
  }

  const withExp = (signed: SignedAccessToken, exp: number): unknown => ({ ...signed, claims: { ...signed.claims, exp } });

  const cases: [string, (signed: SignedAccessToken, sessionExpiresAt: number, now: number) => unknown][] = [
    ["an exp after the session's expiry", (signed, sessionExpiresAt) => withExp(signed, Math.floor(sessionExpiresAt / SECOND) + 1)],
    ["an exp in the past", (signed, _expiresAt, now) => withExp(signed, Math.floor(now / SECOND) - 10)],
    ["a non-integer exp", (signed) => withExp(signed, signed.claims.exp + 0.5)],
    ["an empty token", (signed) => ({ ...signed, accessToken: "" })],
    ["a token that is not a string", (signed) => ({ ...signed, accessToken: 12345 })],
  ];

  for (const [name, bend] of cases) {
    it(`a signer returning ${name} gives signing_failed with no Set-Cookie`, async () => {
      const w = await world();
      const browser = await signedInBrowser(w);
      const expiresAt = sessionRow(w, browser.sessionId).expiresAt;
      const signer = bentSigner(w, (signed) => bend(signed, expiresAt, w.clock.now()));
      const result = await rotate(w, browser, browser.first.value, { signer });
      expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
      expect(w.calls.map((call) => call.operation)).toEqual(["exchangeRefresh"]);
    });
  }

  it("a signer returning an exp after the session's expiry at sign-in gives signing_failed and revokes the new session", async () => {
    const w = await world();
    const signer = bentSigner(w, (signed) => withExp(signed, signed.claims.exp + 40 * 86_400));
    const result = await issueSession(w.ctx({ signer }), signInOp());
    expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
    expect(w.calls.map((call) => call.operation)).toEqual(["completeSignIn", "revokeSession"]);
    expect(sessionRow(w, w.calls[0]!.args[4] as string).revokeReason).toBe("sign_failed");
  });
});

describe("an outcome the storage interface does not name", () => {
  for (const [name, value] of [
    ["an unknown outcome", { outcome: "weird" }],
    ["null", null],
    ["undefined", undefined],
  ] as const) {
    it(`${name} from the storage operation is transient unavailable with no Set-Cookie`, async () => {
      const w = await world();
      const browser = await signedInBrowser(w);
      const answer = async (): Promise<never> => value as never;
      const rotated = await rotate(w, browser, browser.first.value, { storage: { ...w.storage, exchangeRefresh: answer } });
      expect(rotated).toEqual({ kind: "transient", code: "unavailable", setCookie: [] });
      const signedIn = await issueSession(w.ctx({ storage: { ...w.storage, completeSignIn: answer } }), signInOp());
      expectClassRules(w, signedIn);
      expect(signedIn).toEqual({ kind: "transient", code: "unavailable", setCookie: [] });
      expect(w.logLines).toEqual([
        ["pipeline.commit_failed", "unavailable"],
        ["pipeline.commit_failed", "unavailable"],
      ]);
    });
  }
});

describe("argument faults", () => {
  it("throw a TypeError naming the member, before the preflight and any storage call", async () => {
    const w = await world();
    const browser = await signedInBrowser(w);
    const good = await rotation(w, browser.uat, [browser.first.value]);
    const cases: [string, PipelineContext, unknown][] = [
      ["ctx.config", w.ctx({ config: { ...w.config } }), good],
      ["ctx.secrets", w.ctx({ secrets: {} as never }), good],
      ["ctx.storage.exchangeRefresh", w.ctx({ storage: { ...w.storage, exchangeRefresh: undefined as never } }), good],
      ["ctx.storage.revokeSession", w.ctx({ storage: { ...w.storage, revokeSession: undefined as never } }), signInOp()],
      ["ctx.cookies.signedIn", w.ctx({ cookies: { ...w.cookies, signedIn: undefined as never } }), good],
      ["ctx.macKey", w.ctx({ macKey: "MARKER-key" as never }), good],
      ["ctx.logger", w.ctx({ logger: undefined as never }), good],
      ["ctx.clock", w.ctx({ clock: 5 as never }), good],
      ["ctx.signer", w.ctx({ signer: {} as never }), good],
      ["op.kind", w.ctx(), { ...good, kind: "MARKER-kind" }],
      ["op.sessionId", w.ctx(), { ...good, sessionId: null }],
      ["op.candidates", w.ctx(), { ...good, candidates: [] }],
      ["op.profile.login", w.ctx(), signInOp({ ...MARKED_PROFILE, login: 7 as never })],
      ["op.replaced.candidates", w.ctx(), { ...signInOp(), replaced: { sessionId: browser.sessionId, candidates: [] } }],
    ];
    for (const [member, ctx, op] of cases) {
      const error = await issueSession(ctx, op as never).then(
        () => null,
        (thrown: unknown) => thrown,
      );
      expect(error, member).toBeInstanceOf(TypeError);
      expect((error as Error).message, member).toContain(member);
      expect((error as Error).message, member).not.toContain("MARKER");
    }
    expect(w.calls).toEqual([]);
    expect(w.logLines).toEqual([]);
  });
});

afterAll(() => {
  // Every log line across every case holds an event name and a reason code only.
  const lines = worlds.flatMap((w) => w.logLines);
  expect(lines.length).toBeGreaterThan(10);
  for (const [event, code] of lines) {
    expect(isLogEventName(event), String(event)).toBe(true);
    expect(event).toMatch(/^pipeline\.[a-z_]+$/);
    expect(isErrorCode(code), String(code)).toBe(true);
    const text = `${String(event)} ${String(code)}`;
    expect(text).not.toContain("MARKER");
    for (const value of secrets) expect(text).not.toContain(value);
  }
});
