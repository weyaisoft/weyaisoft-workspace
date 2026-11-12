// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0023 REQ-0042 REQ-0043 TST-0079
// TST-0079, through the fetch handler on the in-memory adapter: POST /token with the session's real refresh token
// beside a uat the cookie module's parser refuses makes no storage call and counts toward no bucket, while the same
// token beside the session's own uat reaches storage. Keys and tokens are made per world.

import { describe, expect, it } from "vitest";
import { cookieHeader, createWorld, expectRefusal, operations, rateLimitRows, request, signInDirect } from "./support.js";

describe("POST /token with the real refresh token", () => {
  it.each([
    ["0", (_sid: string) => "0"],
    ["0.{sid}", (sid: string) => `0.${sid}`],
    ["a leading zero", (sid: string) => `01790000000.${sid}`],
    ["a 21-character id", (sid: string) => `1790000000.${sid.slice(1)}`],
    ["an empty value", (_sid: string) => ""],
  ])("and uat %s: 401 invalid_refresh with no storage call and no bucket", async (_label, uatOf) => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const cookie = cookieHeader(world, uatOf(session.sessionId), [session.first.value]);
    const response = await world.handle(request(world, "/token", { method: "POST", cookie }));
    await expectRefusal(response, 401, "invalid_refresh");
    expect(operations(world)).toEqual([]);
    expect(rateLimitRows(world)).toBe(0);
  });

  it("and the session's own uat: one exchangeRefresh call", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const cookie = cookieHeader(world, session.uat, [session.first.value]);
    const response = await world.handle(request(world, "/token", { method: "POST", cookie }));
    expect(response.status).toBe(200);
    expect(operations(world)).toEqual(["exchangeRefresh"]);
  });
});
