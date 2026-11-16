// SPDX-License-Identifier: MIT
// TST-0230, core's part (ARC-0150, review 19 section 13 S2 and S4): the handshake a framework sends a client-side
// navigation to, end to end through the real handshake route. A page fetch (not a document request) with an expired
// session and a live uat reads signed out carrying handshakeLocation; the handshake, fetched the way Next.js's client
// fetches it (an _rsc query beside redirect, and an rsc: 1 header), ignores both and answers 307 to the page with the
// loop-guard marker; the marked page then reads signed out with no handshakeLocation, so nothing loops.

import { describe, expect, it } from "vitest";

import { handshake } from "../../src/handshake/index.js";
import { fromEnv } from "../../src/secrets/index.js";
import { createGetAuth } from "../../src/server/index.js";
import { APP, cookieHeader, createWorld, expectMarked307, signIn } from "../handshake/support.js";

/** A client-side navigation's fetch of a page: not a document, not a prefetch. */
const FETCH = { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", "sec-fetch-site": "same-origin", rsc: "1" };

describe("the client-side handshake", () => {
  it("goes page fetch, handshakeLocation, handshake with _rsc and rsc: 1, marked page, and stops there", async () => {
    const world = await createWorld();
    const browser = await signIn(world);
    const getAuth = createGetAuth(world.config, fromEnv(world.env, "render"));
    const pageCookies = `${world.cookies.names.uat}=${browser.uat}`;

    const first = await getAuth(new Request(new URL("/protected?tab=2", APP), { headers: { ...FETCH, cookie: pageCookies } }));
    if (first.state !== "signed-out" || first.handshakeLocation === null) throw new Error(`expected a handshake location, got ${first.state}`);
    expect(first.handshakeLocation).toBe(`/auth/handshake?redirect=${encodeURIComponent("/protected?tab=2")}`);

    // Next's client adds its own cache-busting parameter and the rsc header to the handshake's URL.
    const handshakeUrl = new URL(`${first.handshakeLocation}&_rsc=1a2b3`, APP);
    const response = await handshake(
      new Request(handshakeUrl, { headers: { cookie: cookieHeader(world, browser.uat, [browser.first.value]), rsc: "1" } }),
      world.ctx(),
    );
    const location = expectMarked307(world, response);
    expect(location).toBe(`/protected?tab=2&${world.marker}=1`);
    expect(location).not.toContain("_rsc");

    // A reload of the marked address while the token is still expired reads signed out, with nowhere to go.
    const again = await getAuth(new Request(new URL(location, APP), { headers: { ...FETCH, cookie: pageCookies } }));
    expect(again).toMatchObject({ state: "signed-out", reason: null, handshakeLocation: null });
  });
});
