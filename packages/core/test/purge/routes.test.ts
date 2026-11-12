// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076, a refresh token whose session row the sweep deleted: its MAC still verifies, so the route makes its storage
// call, which finds no row. At POST /token, the handshake, sign-out and reverification start, through auth.handler, it
// matches nothing, revokes nothing, writes no session or event, and gets the same answer as a valid-MAC token for a
// session id that never existed: the route's nothing-matched outcome.

import { describe, expect, it } from "vitest";
import { newSessionId } from "../../src/crypto/index.js";
import { type DirectSession, type World, cookieHeader, createWorld, mint, operations, request, sessionRow, signInDirect } from "../handler/support.js";

type Route = "token" | "handshake" | "signout" | "reverify";

/** The storage operation each route calls with a verified candidate. */
const STORAGE_CALL = new Map<Route, string>([
  ["token", "exchangeRefresh"],
  ["handshake", "exchangeRefresh"],
  ["signout", "signOut"],
  ["reverify", "reverifyStart"],
]);

/** Each route's nothing-matched answer: status, redirect path and JSON body. */
const NOTHING_MATCHED: Record<Route, readonly unknown[]> = {
  token: [401, null, { error: "invalid_refresh" }],
  handshake: [307, "/page", null],
  signout: [200, null, null],
  reverify: [303, "/sign-in", null],
};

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

/** What a route answered, without the parts that differ on every request (a new attempt's state and its sealed cookie). */
async function answer(response: Response): Promise<unknown> {
  const location = response.headers.get("location");
  return {
    status: response.status,
    location: location === null ? null : new URL(location, "https://app.example.com").pathname,
    cookies: response.headers.getSetCookie().map((line) => {
      const [pair, ...attributes] = line.split("; ");
      const name = (pair as string).slice(0, (pair as string).indexOf("="));
      return [name, attributes.join("; ")];
    }),
    body: response.headers.get("content-type")?.includes("application/json") === true ? await response.json() : null,
  };
}

/** A session signed in directly, then left until its purgeAt and swept. */
async function swept(world: World): Promise<DirectSession> {
  const session = await signInDirect(world);
  world.clock.set(sessionRow(world, session.sessionId).purgeAt);
  expect(await world.adapter.sweepSessions()).toMatchObject({ outcome: "swept", deleted: 1 });
  expect(world.adapter.dump("sessions").find((row) => row.sessionId === session.sessionId)).toBeUndefined();
  return session;
}

describe("a valid-MAC refresh token whose session row was swept", () => {
  for (const route of ["token", "handshake", "signout", "reverify"] as const) {
    it(`at ${route}: matches nothing, revokes nothing and gets the nothing-matched outcome`, async () => {
      const world = await createWorld();
      const session = await swept(world);
      const bystander = await signInDirect(world);
      const sessionsBefore = JSON.stringify(world.adapter.dump("sessions"));
      const eventsBefore = JSON.stringify(world.adapter.dump("authEvents"));
      const calls = world.calls.length;

      const response = await send(world, route, cookieHeader(world, session.uat, [session.first.value]));
      expect(operations(world).slice(calls)).toEqual([STORAGE_CALL.get(route)]);
      expect(JSON.stringify(world.adapter.dump("sessions"))).toBe(sessionsBefore);
      expect(JSON.stringify(world.adapter.dump("authEvents"))).toBe(eventsBefore);
      expect(sessionRow(world, bystander.sessionId).revokedAt).toBeUndefined();

      // The same request for a session id that never existed, with a token whose MAC verifies.
      const ghost = newSessionId();
      const token = await mint(world, ghost, 0);
      const reference = await send(world, route, cookieHeader(world, `${session.uat.split(".")[0]}.${ghost}`, [token.value]));
      const got = (await answer(response)) as { status: number; location: string | null; cookies: string[][]; body: unknown };
      expect([got.status, got.location, got.body]).toEqual(NOTHING_MATCHED[route]);
      // POST /token, the handshake and sign-out clear the auth cookies; reverification start sets none.
      expect(got.cookies.map(([name]) => name)).toEqual(route === "reverify" ? [] : [...world.cookies.signedOut()].map((line) => line.slice(0, line.indexOf("="))));
      expect(got).toEqual(await answer(reference));
    });
  }
});
