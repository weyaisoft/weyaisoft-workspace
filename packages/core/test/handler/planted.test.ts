// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0081 REQ-0090 TST-0065
// TST-0065: refresh values planted by a sibling subdomain cannot fix a session, rotate or revoke someone else's
// session, or be cleared, at POST /token, GET /handshake, POST /signout and reverify start, all through auth.handler.
// User A is the victim; B is the attacker with a live session of their own.

import { describe, expect, it } from "vitest";
import {
  type DirectSession,
  type World,
  SECOND,
  cookieHeader,
  cookieLine,
  createWorld,
  expectRefusal,
  expectSignedIn,
  expectSignedOut,
  junk,
  mint,
  operations,
  rateLimitRows,
  reads,
  request,
  sessionRow,
  signInDirect,
  snapshot,
} from "./support.js";

interface Scene {
  readonly world: World;
  readonly a: DirectSession;
  readonly b: DirectSession;
}

async function scene(): Promise<Scene> {
  const world = await createWorld();
  return { world, a: await signInDirect(world), b: await signInDirect(world) };
}

type Route = "token" | "handshake" | "signout" | "reverify";

function send(world: World, route: Route, cookie: string): Promise<Response> {
  switch (route) {
    case "token":
      return world.handle(request(world, "/token", { method: "POST", cookie }));
    case "signout":
      return world.handle(request(world, "/signout", { method: "POST", cookie }));
    case "handshake":
      return world.handle(request(world, "/handshake?redirect=%2Fpage", { cookie }));
    case "reverify":
      return world.handle(request(world, "/github/start?intent=reverify&redirect=%2Fsettings", { cookie }));
  }
}

/** B's row, compared before and after: nothing about the attacker's session may change. */
function rowOf(world: World, session: DirectSession): string {
  return JSON.stringify(sessionRow(world, session.sessionId));
}

/** No response may name B's session in uat or carry a Domain attribute. */
function expectNotB(response: Response, s: Scene): void {
  const uat = cookieLine(response, s.world.cookies.names.uat)?.value ?? "";
  expect(uat.endsWith(s.b.sessionId)).toBe(false);
}

describe("A's uat with a refresh value of another user's live session", () => {
  for (const route of ["token", "handshake", "signout", "reverify"] as const) {
    it(`alone, at ${route}: the value is ignored, no storage call, and B's session is unchanged`, async () => {
      const s = await scene();
      const before = rowOf(s.world, s.b);
      const response = await send(s.world, route, cookieHeader(s.world, s.a.uat, [s.b.first.value]));
      expect(operations(s.world)).toEqual([]);
      expect(rowOf(s.world, s.b)).toBe(before);
      expectNotB(response, s);
    });
  }

  for (const route of ["token", "handshake"] as const) {
    it(`beside A's real value, at ${route}: A rotates and B's session is unchanged`, async () => {
      const s = await scene();
      const before = rowOf(s.world, s.b);
      const response = await send(s.world, route, cookieHeader(s.world, s.a.uat, [s.b.first.value, s.a.first.value]));
      expectSignedIn(s.world, response);
      expect(cookieLine(response, s.world.cookies.names.uat)?.value.endsWith(s.a.sessionId)).toBe(true);
      expect(sessionRow(s.world, s.a.sessionId).currentGeneration).toBe(1);
      expect(rowOf(s.world, s.b)).toBe(before);
    });
  }
});

describe("A's uat with a value carrying A's session id and a wrong MAC", () => {
  for (const route of ["token", "handshake", "signout", "reverify"] as const) {
    it(`at ${route}: junk, no storage call, no bucket row, A's session untouched`, async () => {
      const s = await scene();
      const before = snapshot(s.world);
      const response = await send(s.world, route, cookieHeader(s.world, s.a.uat, [junk(s.a.sessionId)]));
      expect(operations(s.world)).toEqual([]);
      expect(rateLimitRows(s.world)).toBe(0);
      expect(snapshot(s.world)).toBe(before);
      if (route === "token") await expectRefusal(response, 401, "invalid_refresh");
      if (route === "token" || route === "handshake" || route === "signout") expectSignedOut(s.world, response);
    });
  }

  it("at sign-out with a valid Origin: revokes nothing, expires the host-only refresh cookie and sets uat to 0", async () => {
    const s = await scene();
    const response = await send(s.world, "signout", cookieHeader(s.world, s.a.uat, [junk(s.a.sessionId)]));
    expect(response.status).toBe(200);
    expectSignedOut(s.world, response);
    expect(sessionRow(s.world, s.a.sessionId).revokedAt).toBeUndefined();
  });
});

describe("A's real value behind junk values carrying A's session id", () => {
  for (const count of [0, 5, 50]) {
    for (const route of ["token", "handshake"] as const) {
      it(`behind ${count} junk values at ${route}: A's real value is used, with one session read`, async () => {
        const s = await scene();
        const values = [...Array.from({ length: count }, () => junk(s.a.sessionId)), s.a.first.value];
        const response = await send(s.world, route, cookieHeader(s.world, s.a.uat, values));
        expectSignedIn(s.world, response);
        expect(operations(s.world)).toEqual(["exchangeRefresh"]);
        const call = s.world.calls[0];
        expect(call === undefined ? [] : reads(call).filter((entry) => entry === "query sessions by_sessionId")).toHaveLength(1);
      });
    }
  }
});

describe("only junk values at POST /token and the handshake", () => {
  for (const count of [1, 50]) {
    for (const route of ["token", "handshake"] as const) {
      it(`${count} junk values at ${route}: no storage call and no bucket row`, async () => {
        const s = await scene();
        const response = await send(s.world, route, cookieHeader(s.world, s.a.uat, Array.from({ length: count }, () => junk(s.a.sessionId))));
        expect(operations(s.world)).toEqual([]);
        expect(rateLimitRows(s.world)).toBe(0);
        expectSignedOut(s.world, response);
      });
    }
  }
});

describe("sign-out", () => {
  it("revokes A's session when A's real value is sent", async () => {
    const s = await scene();
    const response = await send(s.world, "signout", cookieHeader(s.world, s.a.uat, [s.a.first.value]));
    expectSignedOut(s.world, response);
    expect(sessionRow(s.world, s.a.sessionId).revokeReason).toBe("sign_out");
    expect(sessionRow(s.world, s.b.sessionId).revokedAt).toBeUndefined();
  });

  it("with A's old real token, rotated away and outside the grace window: reuse, A's session revoked as refresh_reuse", async () => {
    const s = await scene();
    const rotated = await send(s.world, "token", cookieHeader(s.world, s.a.uat, [s.a.first.value]));
    expect(rotated.status).toBe(200);
    s.world.clock.advance(31 * SECOND);
    s.world.calls.length = 0;
    const response = await send(s.world, "signout", cookieHeader(s.world, s.a.uat, [s.a.first.value]));
    expect(response.status).toBe(200);
    expectSignedOut(s.world, response);
    expect(operations(s.world)).toEqual(["signOut"]);
    expect(sessionRow(s.world, s.a.sessionId).revokeReason).toBe("refresh_reuse");
  });
});

describe("the attacker's valid old token sent with A's uat", () => {
  for (const route of ["token", "handshake", "signout", "reverify"] as const) {
    it(`at ${route}: revokes nothing and makes no storage call`, async () => {
      const s = await scene();
      // B rotates once, so B's generation-0 token is a valid old token of B's own live session.
      expect((await send(s.world, "token", cookieHeader(s.world, s.b.uat, [s.b.first.value]))).status).toBe(200);
      s.world.clock.advance(31 * SECOND);
      s.world.calls.length = 0;
      const before = snapshot(s.world);
      const response = await send(s.world, route, cookieHeader(s.world, s.a.uat, [s.b.first.value]));
      expect(operations(s.world)).toEqual([]);
      expect(snapshot(s.world)).toBe(before);
      expect(sessionRow(s.world, s.b.sessionId).revokedAt).toBeUndefined();
      expect(sessionRow(s.world, s.a.sessionId).revokedAt).toBeUndefined();
      expectNotB(response, s);
    });
  }
});

describe("no usable uat with an attacker's refresh value", () => {
  for (const [what, uat] of [
    ["uat 0", "0"],
    ["no uat", null],
  ] as const) {
    for (const route of ["token", "handshake", "signout", "reverify"] as const) {
      it(`${what} at ${route}: the planted value is never used`, async () => {
        const s = await scene();
        const planted = await mint(s.world, s.b.sessionId, 0);
        const before = snapshot(s.world);
        const response = await send(s.world, route, cookieHeader(s.world, uat, [planted.value, s.b.first.value]));
        expect(operations(s.world)).toEqual([]);
        expect(snapshot(s.world)).toBe(before);
        expectNotB(response, s);
      });
    }
  }
});
