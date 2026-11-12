// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0013 REQ-0019 REQ-0024 REQ-0034 REQ-0035 REQ-0052 REQ-0065 REQ-0081 ARC-0037 TST-0002 TST-0061
// Reverification through the OAuth routes, end to end (REQ-0065, ARC-0037): the callback of a sealed reverify attempt
// runs reverify on the sealed session id with the provider's user id, stamps lastVerifiedAt when the account is the
// one linked to the session's user and changes nothing otherwise; either way it creates no session, issues no token,
// clears only the oauth cookie and returns to the sealed path. A sign-in attempt never runs reverify.

import { describe, expect, it } from "vitest";
import {
  Browser,
  type World,
  SECOND,
  authorize,
  createWorld,
  onlyOAuthCleared,
  operations,
  runCallback,
  runStart,
  sessions,
  signInThrough,
} from "./support.js";

function reverifyCall(w: World) {
  return w.calls.find((call) => call.operation === "reverify");
}

/** A browser signed in as GitHub account `id`, and its session id. */
async function signedIn(w: World, id: number): Promise<{ browser: Browser; sessionId: string }> {
  w.fake.setProfile({ id, login: `user${id}` });
  const { browser } = await signInThrough(w);
  return { browser, sessionId: (browser.jar.get(w.cookies.names.uat) as string).split(".")[1] as string };
}

/** Runs a reverify start and the authorize step as GitHub account `id`; returns the callback response. */
async function reverifyAs(w: World, browser: Browser, id: number): Promise<Response> {
  const started = await runStart(w, browser, "intent=reverify&redirect=%2Faccount%2Fdelete");
  expect(started.status).toBe(302);
  w.fake.setProfile({ id, login: `user${id}` });
  const back = await authorize(started.headers.get("location") as string);
  w.calls.length = 0;
  return runCallback(w, browser, back);
}

describe("the reverification callback (REQ-0065)", () => {
  it("with the linked account stamps lastVerifiedAt on the same session and clears only the oauth cookie", async () => {
    const w = await createWorld();
    const { browser, sessionId } = await signedIn(w, 71);
    const held = new Map(browser.jar);
    w.clock.advance(5 * SECOND);
    const response = await reverifyAs(w, browser, 71);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/account/delete");
    expect(onlyOAuthCleared(w, response)).toBe(true);
    // The callback_refusal peek (reads only), then reverify.
    expect(operations(w)).toEqual(["hitRateLimit", "reverify"]);
    expect(w.calls[0]?.args[3]).toBe(true);
    expect(reverifyCall(w)?.args).toEqual([sessionId, { provider: "github", providerUserId: "71" }]);
    expect(sessions(w)).toHaveLength(1);
    expect(sessions(w)[0]).toMatchObject({ sessionId, lastVerifiedAt: w.clock.now() });
    expect(w.adapter.dump("authEvents").filter((event) => event.type === "reverified")).toHaveLength(1);
    // The session, refresh and uat cookies the browser holds are untouched.
    held.delete(w.cookies.names.oauth);
    expect(browser.jar).toEqual(held);
  });

  it("with another GitHub account changes nothing and clears only the oauth cookie", async () => {
    const w = await createWorld();
    const { browser, sessionId } = await signedIn(w, 72);
    const before = JSON.stringify(sessions(w));
    const response = await reverifyAs(w, browser, 73);
    expect(response.headers.get("location")).toBe("/account/delete");
    expect(onlyOAuthCleared(w, response)).toBe(true);
    expect(reverifyCall(w)?.args).toEqual([sessionId, { provider: "github", providerUserId: "73" }]);
    expect(JSON.stringify(sessions(w))).toBe(before);
    expect(w.adapter.dump("users")).toHaveLength(1);
    expect(w.adapter.dump("authEvents").filter((event) => event.type === "reverified")).toEqual([]);
  });

  it("uses the sealed session id, never one from the query or from uat", async () => {
    const w = await createWorld();
    const { browser, sessionId } = await signedIn(w, 74);
    const started = await runStart(w, browser, "intent=reverify");
    const back = new URL(await authorize(started.headers.get("location") as string));
    back.searchParams.set("sessionId", "A".repeat(22));
    browser.jar.set(w.cookies.names.uat, `1.${"B".repeat(22)}`);
    w.calls.length = 0;
    await runCallback(w, browser, back.href);
    expect(reverifyCall(w)?.args[0]).toBe(sessionId);
  });

  it("a sign-in attempt never runs reverify", async () => {
    const w = await createWorld();
    const { browser } = await signedIn(w, 75);
    w.calls.length = 0;
    await signInThrough(w, browser);
    expect(operations(w)).not.toContain("reverify");
    expect(operations(w)).toContain("completeSignIn");
  });
});
