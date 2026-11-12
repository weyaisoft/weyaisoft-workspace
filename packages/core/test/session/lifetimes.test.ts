// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0008 REQ-0010 REQ-0055 TST-0029
// TST-0029: the session, access-token and refresh lifetimes are absolute and bounded as configured. A session is
// created on the adapter's fake clock, refreshed through the test handler up to its last millisecond, and every access
// token the handler signs is checked against the session's expiresAt; then the validator's lifetime bounds.

import { describe, expect, it } from "vitest";
import { createTestConfig } from "../../test-support/index.js";
import { SECOND, cookieHeader, createWorld, presentRefresh, refreshBrowser, sessionRow, signIn, snapshot } from "./support.js";

const LIFETIME = 3_600;
const ACCESS = 300;

describe("TST-0029 lifetimes", () => {
  it("expires the session at createdAt plus the lifetime, never extended by use, and no access token outlives it", async () => {
    const world = await createWorld({ lifetimeSeconds: LIFETIME, accessTokenSeconds: ACCESS, sessionRefresh: { limit: 1_000, windowSeconds: 600 } });
    const browser = await signIn(world);
    const created = sessionRow(world, browser.sessionId);
    expect(created.expiresAt).toBe(created.createdAt + LIFETIME * SECOND);
    const expiresAtSeconds = Math.floor(created.expiresAt / SECOND);

    // Refresh every 7 seconds and 1 ms, so the steps fall on odd milliseconds, then at the last second and the last
    // millisecond before expiry.
    const times: number[] = [];
    for (let t = created.createdAt + 7_001; t < created.expiresAt - SECOND; t += 7_001) times.push(t);
    times.push(created.expiresAt - SECOND, created.expiresAt - 1);

    let refreshes = 0;
    for (const time of times) {
      world.adapter.clock.set(time);
      const result = await refreshBrowser(world, browser);
      if (result.outcome !== "rotated") throw new Error(`refresh at +${time - created.createdAt} ms gave ${result.outcome}`);
      refreshes += 1;
      expect(result.expiresAt).toBe(created.expiresAt);
      const claims = result.claims!;
      expect(claims.exp).toBeLessThanOrEqual(expiresAtSeconds);
      expect(claims.exp * SECOND).toBeLessThanOrEqual(created.expiresAt);
      expect(claims.exp - claims.iat).toBeLessThanOrEqual(ACCESS);
      const verified = await world.verifier.verifyAccessToken(result.accessToken);
      expect(verified.ok).toBe(true);
      const row = sessionRow(world, browser.sessionId);
      expect(row.expiresAt).toBe(created.expiresAt);
      expect(row.createdAt).toBe(created.createdAt);
    }
    expect(refreshes).toBe(times.length);
    // The last token was signed 1 ms before expiry: its exp is the session's own expiry second.
    expect(sessionRow(world, browser.sessionId).currentGeneration).toBe(times.length);

    // The latest refresh token stops working at the expiry instant and after it, and nothing is written.
    for (const time of [created.expiresAt, created.expiresAt + 1, created.expiresAt + LIFETIME * SECOND]) {
      world.adapter.clock.set(time);
      const before = snapshot(world);
      expect((await presentRefresh(world, cookieHeader(world, browser.uat, [browser.refresh]))).outcome).toBe("session_ended");
      expect(snapshot(world)).toBe(before);
    }
  });

  it("caps an access token signed near the end of the session at the session's expiry", async () => {
    const world = await createWorld({ lifetimeSeconds: LIFETIME, accessTokenSeconds: ACCESS });
    const browser = await signIn(world);
    const { expiresAt } = sessionRow(world, browser.sessionId);
    world.adapter.clock.set(expiresAt - 100 * SECOND);
    const result = await refreshBrowser(world, browser);
    if (result.outcome !== "rotated") throw new Error(`expected rotated, got ${result.outcome}`);
    expect(result.claims!.exp).toBe(Math.floor(expiresAt / SECOND));
    expect(result.claims!.exp - result.claims!.iat).toBe(100);
  });

  it("refuses lifetimes outside 1 hour to 400 days and 60 to 900 seconds in the validator, naming the setting", async () => {
    const accepted = [
      { session: { lifetimeSeconds: 3_600 } },
      { session: { lifetimeSeconds: 34_560_000 } },
      { accessToken: { lifetimeSeconds: 60 } },
      { accessToken: { lifetimeSeconds: 900 } },
    ];
    for (const config of accepted) await expect(createTestConfig({ config })).resolves.toBeDefined();

    const refused: Array<[object, string]> = [
      [{ session: { lifetimeSeconds: 3_599 } }, "session.lifetimeSeconds"],
      [{ session: { lifetimeSeconds: 34_560_001 } }, "session.lifetimeSeconds"],
      [{ session: { lifetimeSeconds: 3_600.5 } }, "session.lifetimeSeconds"],
      [{ accessToken: { lifetimeSeconds: 59 } }, "accessToken.lifetimeSeconds"],
      [{ accessToken: { lifetimeSeconds: 901 } }, "accessToken.lifetimeSeconds"],
      [{ accessToken: { lifetimeSeconds: 60.5 } }, "accessToken.lifetimeSeconds"],
    ];
    for (const [config, name] of refused) {
      await expect(createTestConfig({ config })).rejects.toThrow(name);
    }
  });
});
