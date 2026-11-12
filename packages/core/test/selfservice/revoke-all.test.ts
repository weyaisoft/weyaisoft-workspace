// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0027 REQ-0028 REQ-0044 ARC-0022 TST-0078
// TST-0078, the route function on its own: handleRevokeAllSessions checks its context like the other self-service
// routes, reads no body, and logs only event names and reason codes. The handler-level cases are in
// test/handler/revoke-all.test.ts.

import { describe, expect, it } from "vitest";

import { handleRevokeAllSessions } from "../../src/selfservice/index.js";
import { BASE, ORIGIN, createWorld, signIn } from "./support.js";

function revokeAllRequest(token?: string, body?: BodyInit): Request {
  const headers = new Headers({ Origin: ORIGIN });
  if (token !== undefined) headers.set("Authorization", `Bearer ${token}`);
  return new Request(`${BASE}/sessions/revoke-all`, { method: "POST", headers, ...(body === undefined ? {} : { body }) });
}

describe("TST-0078: handleRevokeAllSessions", () => {
  it("a storage without revokeAllSessions, or any wrong context member, is a TypeError naming it, before any storage call", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const req = revokeAllRequest(a.accessToken);
    await expect(handleRevokeAllSessions(req, world.ctx({ storage: { ...world.storage, revokeAllSessions: undefined } as never }))).rejects.toThrow(
      /^handleRevokeAllSessions: ctx\.storage\.revokeAllSessions must be a function$/,
    );
    await expect(handleRevokeAllSessions(req, world.ctx({ cookies: {} as never }))).rejects.toThrow(/ctx\.cookies\.signedOut/);
    await expect(handleRevokeAllSessions({} as Request, world.ctx())).rejects.toThrow(/request/);
    expect(world.calls).toEqual([]);
  });

  it("reads no body: a body that would be malformed anywhere else is left unread and the call succeeds", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const req = revokeAllRequest(a.accessToken, "{not json");
    const response = await handleRevokeAllSessions(req, world.ctx());
    expect(response.status).toBe(200);
    expect(req.bodyUsed).toBe(false);
    expect(world.calls).toEqual(["checkSession", "hitRateLimit", "revokeAllSessions"]);
  });

  it("logs only event names and reason codes, and nothing on success", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    await handleRevokeAllSessions(revokeAllRequest(), world.ctx());
    await handleRevokeAllSessions(revokeAllRequest(a.accessToken), world.ctx());
    await handleRevokeAllSessions(revokeAllRequest(a.accessToken), world.ctx());
    expect(world.logged).toEqual([
      ["self_service.refused", "unauthenticated"],
      ["self_service.refused", "session_ended"],
    ]);
  });
});
