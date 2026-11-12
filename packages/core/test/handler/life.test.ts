// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0015 REQ-0019 REQ-0055 REQ-0056 REQ-0057 REQ-0065 REQ-0090 TST-0036
// TST-0036, a whole life through the one entry: sign-in with the fake GitHub, GET /me, POST /token, a handshake,
// GET /sessions, revoking another session, a reverification start and callback, account deletion and sign-out, each
// request sent through auth.handler only, in one browser plus a second one for the other session.

import { describe, expect, it } from "vitest";
import { Browser, authorize, createWorld, expectSignedIn, expectSignedOut, sessionRow, signInThrough } from "./support.js";

describe("a user's whole life through auth.handler", () => {
  it("signs in, reads, refreshes, handshakes, lists, revokes, reverifies, deletes the account and signs out", async () => {
    const world = await createWorld();

    // Sign-in: start, the provider, the callback: 303 to the sealed redirect with the three cookies and the oauth cookie cleared.
    const { browser, response: signedIn } = await signInThrough(world, new Browser(world), "redirect=%2Fdashboard");
    expect(signedIn.status).toBe(303);
    expect(signedIn.headers.get("location")).toBe("/dashboard");
    expect(signedIn.headers.getSetCookie()).toHaveLength(4);
    const uat = browser.jar.get(world.cookies.names.uat) as string;
    const sessionId = uat.slice(uat.indexOf(".") + 1);

    // GET /me with the access token.
    const me = await browser.send("/me", { bearer: browser.accessToken() });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as { user: { displayName: string }; session: { id: string } };
    expect(meBody.user.displayName).toBe("Ada Lovelace");
    expect(meBody.session.id).toBe(sessionId);

    // POST /token rotates.
    const token = await browser.send("/token", { method: "POST" });
    expect(token.status).toBe(200);
    expectSignedIn(world, token);
    expect(sessionRow(world, sessionId).currentGeneration).toBe(1);
    const { accessToken } = (await token.json()) as { accessToken: string };
    expect(accessToken).toBe(browser.accessToken());

    // A handshake rotates again and comes back to the page with the marker.
    const handshake = await browser.send("/handshake?redirect=%2Fdashboard");
    expect(handshake.status).toBe(307);
    expect(handshake.headers.get("location")).toBe("/dashboard?evo_hs=1");
    expectSignedIn(world, handshake);
    expect(sessionRow(world, sessionId).currentGeneration).toBe(2);

    // A second browser signs the same user in: a second session.
    const { browser: other } = await signInThrough(world, new Browser(world, "Other Browser/2.0"));
    const otherUat = other.jar.get(world.cookies.names.uat) as string;
    const otherId = otherUat.slice(otherUat.indexOf(".") + 1);

    // GET /sessions lists both, the current one marked.
    const list = await browser.send("/sessions", { bearer: browser.accessToken() });
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { sessions: { id: string; current: boolean }[]; truncated: boolean };
    expect(listed.sessions.map((entry) => [entry.id, entry.current]).sort()).toEqual([[otherId, false], [sessionId, true]].sort());
    expect(listed.truncated).toBe(false);

    // Revoking the other session: 200, no cookie for this browser, and the other session ends.
    const revoke = await browser.send("/sessions/revoke", { method: "POST", bearer: browser.accessToken(), body: JSON.stringify({ sessionId: otherId }) });
    expect(revoke.status).toBe(200);
    expect(await revoke.json()).toEqual({ revoked: true });
    expect(revoke.headers.getSetCookie()).toEqual([]);
    expect(sessionRow(world, otherId).revokeReason).toBe("self");

    // Account deletion needs a recent reverification: start with intent=reverify, the provider, the callback.
    const reverifyStart = await browser.send("/github/start?intent=reverify&redirect=%2Fsettings");
    expect(reverifyStart.status).toBe(302);
    expect(new URL(reverifyStart.headers.get("location") as string).searchParams.get("prompt")).toBe("select_account");
    const back = await authorize(reverifyStart.headers.get("location") as string);
    const reverified = await browser.send(back);
    expect(reverified.status).toBe(303);
    expect(reverified.headers.get("location")).toBe("/settings");
    expect(reverified.headers.getSetCookie()).toEqual([world.cookies.clearOAuth()]);
    expect(sessionRow(world, sessionId).lastVerifiedAt).toBe(world.clock.now());

    // POST /account/delete: 200 with the signed-out cookies, and the user is gone.
    const userId = sessionRow(world, sessionId).userId;
    const deleted = await browser.send("/account/delete", { method: "POST", bearer: browser.accessToken() });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: true });
    expectSignedOut(world, deleted);
    expect(world.adapter.dump("users").find((user) => user._id === userId)?.deletedAt).toBeDefined();

    // POST /signout after that still answers 200 with the signed-out cookies.
    const signedOut = await browser.send("/signout", { method: "POST" });
    expect(signedOut.status).toBe(200);
    expectSignedOut(world, signedOut);

    // Every response of the life carried the cache headers (checked by support on each one).
    expect(world.responses.length).toBeGreaterThanOrEqual(12);
  });
});
