// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0065 REQ-0081 TST-0045
// TST-0045, the deletion check: requireRecentVerification reads lastVerifiedAt from the session row it is given and
// refuses an unset, stale or future stamp with reverification_required; a session fresh from sign-in is refused and a
// reverified one passes.

import { describe, expect, it } from "vitest";
import { SETTINGS } from "../../src/config/index.js";
import { AuthError } from "../../src/errors/index.js";
import { type RecentVerification, requireRecentVerification } from "../../src/oauth/reverify.js";
import type { SessionDoc } from "../../src/storage/index.js";
import { SECOND, createWorld, events, refreshBrowser, sessionRow, snapshot } from "../session/support.js";
import { account, reverifyStorage, signInLinked } from "./support.js";

const MAX_AGE = 600;
const VERIFIED_AT = 1_800_000_000_000;

function row(lastVerifiedAt?: number): SessionDoc {
  return {
    _id: "sessions:1",
    _creationTime: 1,
    sessionId: "s".repeat(22),
    userId: "users:1",
    createdAt: VERIFIED_AT - 60 * SECOND,
    lastActiveAt: VERIFIED_AT - 60 * SECOND,
    ...(lastVerifiedAt === undefined ? {} : { lastVerifiedAt }),
    expiresAt: VERIFIED_AT + 86_400 * SECOND,
    purgeAt: VERIFIED_AT + 2 * 86_400 * SECOND,
    eventsUntil: VERIFIED_AT,
    userAgent: "Test Browser/1.0",
    currentGeneration: 0,
    currentNonceHashes: ["h0"],
  };
}

function expectRequired(result: RecentVerification): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error).toBeInstanceOf(AuthError);
  expect(result.error.code).toBe("reverification_required");
  expect(result.error.status).toBe(403);
}

describe("requireRecentVerification", () => {
  it("refuses a session whose lastVerifiedAt is unset", () => {
    expectRequired(requireRecentVerification(row(), VERIFIED_AT, MAX_AGE));
  });

  it("refuses a stamp older than the maximum age by one millisecond", () => {
    expectRequired(requireRecentVerification(row(VERIFIED_AT), VERIFIED_AT + MAX_AGE * SECOND + 1, MAX_AGE));
  });

  it("accepts a stamp exactly at the maximum age", () => {
    expect(requireRecentVerification(row(VERIFIED_AT), VERIFIED_AT + MAX_AGE * SECOND, MAX_AGE)).toEqual({ ok: true });
  });

  it("accepts a recent stamp, including one made at this very millisecond", () => {
    expect(requireRecentVerification(row(VERIFIED_AT), VERIFIED_AT + 5 * SECOND, MAX_AGE)).toEqual({ ok: true });
    expect(requireRecentVerification(row(VERIFIED_AT), VERIFIED_AT, MAX_AGE)).toEqual({ ok: true });
  });

  it("refuses a stamp later than now, as when the clock stepped back", () => {
    expectRequired(requireRecentVerification(row(VERIFIED_AT + 1), VERIFIED_AT, MAX_AGE));
    expectRequired(requireRecentVerification(row(VERIFIED_AT + MAX_AGE * SECOND), VERIFIED_AT, MAX_AGE));
  });

  it("uses the maximum age it is given", () => {
    expect(requireRecentVerification(row(VERIFIED_AT), VERIFIED_AT + 60 * SECOND, 60)).toEqual({ ok: true });
    expectRequired(requireRecentVerification(row(VERIFIED_AT), VERIFIED_AT + 60 * SECOND + 1, 60));
  });

  it("refuses a maximum age outside the setting's bounds, 60 to 3600, and accepts both bounds", () => {
    const setting = SETTINGS.find((candidate) => candidate.name === "reverification.maxAgeSeconds");
    expect([setting?.min, setting?.max]).toEqual([60, 3600]);
    for (const accepted of [60, 3600]) {
      expect(requireRecentVerification(row(VERIFIED_AT), VERIFIED_AT + 60 * SECOND, accepted)).toEqual({ ok: true });
    }
    // 600_000 is the default given in milliseconds by mistake: about 7 days instead of 10 minutes.
    for (const refused of [59, 3601, 1, 600_000]) {
      const call = (): unknown => requireRecentVerification(row(VERIFIED_AT), VERIFIED_AT, refused);
      expect(call).toThrow(TypeError);
      expect(call).toThrow("maxAgeSeconds");
    }
  });

  it("gives each refusal its own AuthError", () => {
    const first = requireRecentVerification(row(), VERIFIED_AT, MAX_AGE);
    const second = requireRecentVerification(row(), VERIFIED_AT, MAX_AGE);
    expectRequired(first);
    expectRequired(second);
    if (first.ok || second.ok) return;
    expect(first.error).not.toBe(second.error);
    expect(first).not.toBe(second);
  });

  it("reads the row it is given: a change to the row between two calls is seen", () => {
    const session = { ...row() } as { -readonly [K in keyof SessionDoc]: SessionDoc[K] };
    expectRequired(requireRecentVerification(session, VERIFIED_AT, MAX_AGE));
    session.lastVerifiedAt = VERIFIED_AT;
    expect(requireRecentVerification(session, VERIFIED_AT, MAX_AGE)).toEqual({ ok: true });
    session.lastVerifiedAt = VERIFIED_AT - MAX_AGE * SECOND - 1;
    expectRequired(requireRecentVerification(session, VERIFIED_AT, MAX_AGE));
  });

  it("refuses a session fresh from sign-in and passes it once reverify has run, reading the stored row each time", async () => {
    const world = await createWorld();
    const browser = await signInLinked(world, "4242");
    const maxAge = world.config.reverification.maxAgeSeconds;
    expect(maxAge).toBe(600);

    const before = snapshot(world);
    expectRequired(requireRecentVerification(sessionRow(world, browser.sessionId), world.adapter.clock.now(), maxAge));
    expect(snapshot(world)).toBe(before);

    world.adapter.clock.advance(2 * SECOND);
    expect(await reverifyStorage(world).reverify(browser.sessionId, account("4242"))).toEqual({ outcome: "reverified" });
    expect(requireRecentVerification(sessionRow(world, browser.sessionId), world.adapter.clock.now(), maxAge)).toEqual({ ok: true });

    world.adapter.clock.advance(maxAge * SECOND);
    expect(requireRecentVerification(sessionRow(world, browser.sessionId), world.adapter.clock.now(), maxAge)).toEqual({ ok: true });
    world.adapter.clock.advance(1);
    const stale = snapshot(world);
    expectRequired(requireRecentVerification(sessionRow(world, browser.sessionId), world.adapter.clock.now(), maxAge));
    expect(snapshot(world)).toBe(stale);
    expect(events(world).filter((event) => event.type === "reverified")).toHaveLength(1);
  });

  it("has no token claim to read: the access token's claims carry no verification time", async () => {
    const world = await createWorld();
    const browser = await signInLinked(world, "4242");
    await reverifyStorage(world).reverify(browser.sessionId, account("4242"));
    const result = await refreshBrowser(world, browser);
    if (result.outcome !== "rotated") throw new Error(`expected rotated, got ${result.outcome}`);
    expect(result.claims).toBeDefined();
    const names = Object.keys(result.claims ?? {});
    expect(names.some((name) => /verif|fva|auth_time/i.test(name))).toBe(false);
  });

  it("refuses wrong arguments with a TypeError naming the argument and not the value", () => {
    const cases: [unknown, unknown, unknown, string][] = [
      [null, VERIFIED_AT, MAX_AGE, "session"],
      ["s".repeat(22), VERIFIED_AT, MAX_AGE, "session"],
      [row(), Number.NaN, MAX_AGE, "now"],
      [row(), -1, MAX_AGE, "now"],
      [row(), "1800000000000", MAX_AGE, "now"],
      [row(), VERIFIED_AT, 0, "maxAgeSeconds"],
      [row(), VERIFIED_AT, 1.5, "maxAgeSeconds"],
      [row(), VERIFIED_AT, "600", "maxAgeSeconds"],
    ];
    for (const [session, now, maxAge, name] of cases) {
      const call = (): unknown => (requireRecentVerification as (a: unknown, b: unknown, c: unknown) => unknown)(session, now, maxAge);
      expect(call).toThrow(TypeError);
      try {
        call();
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toContain(name);
        expect(message).not.toContain("1800000000000");
        expect(message).not.toContain("sssssssss");
      }
    }
  });

  it("treats a stored stamp that is not a number as unset", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "1800000000000", null]) {
      expectRequired(requireRecentVerification({ ...row(), lastVerifiedAt: bad } as unknown as SessionDoc, VERIFIED_AT, MAX_AGE));
    }
  });
});
