// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076, purgeAt: set at creation to expiresAt plus authEvents.retentionSeconds, brought forward by every kind of
// revocation to revokedAt plus the retention when that is earlier and never moved later, left alone by revoke-all, ban
// and deletion and by a revocation of a session that is no longer live, kept by a row already revoked, and taken from the setting in force when the row is written. The last
// case reads the source to pin the one place that writes revokedAt, so a new writer cannot forget purgeAt.

import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newNonce, newSessionId, nonceHash } from "../../src/crypto/index.js";
import { writeRevocation } from "../../src/storage/flows/purge.js";
import { createSession } from "../../src/storage/flows/session.js";
import { REVOKE_REASONS } from "../../src/storage/index.js";
import {
  type Browser,
  LIFETIME,
  RETENTION,
  RETENTION_SECONDS,
  SECOND,
  START,
  candidate,
  makeAdapter,
  requireRow,
  rotate,
  signIn,
  withSettings,
} from "./support.js";

const MINUTE = 60 * SECOND;

/** Expects the row revoked at `at` as `reason` with purgeAt brought forward to `at` plus the retention. */
function expectBroughtForward(row: { revokedAt?: number; revokeReason?: string; purgeAt: number; expiresAt: number }, at: number, reason: string): void {
  expect([row.revokedAt, row.revokeReason, row.purgeAt]).toEqual([at, reason, at + RETENTION]);
  expect(row.purgeAt).toBeLessThan(row.expiresAt + RETENTION);
}

describe("purgeAt at creation", () => {
  it("is expiresAt plus authEvents.retentionSeconds, in whole milliseconds", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    const created = requireRow(adapter, browser.sessionId);
    expect([created.createdAt, created.expiresAt, created.purgeAt]).toEqual([START, START + LIFETIME, START + LIFETIME + RETENTION]);
    expect(Number.isSafeInteger(created.purgeAt)).toBe(true);
  });
});

describe("purgeAt on each kind of revocation before expiresAt", () => {
  it("sign-out brings it forward to revokedAt plus the retention", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    adapter.clock.advance(10 * MINUTE);
    expect((await adapter.signOut(browser.sessionId, [await candidate(browser.sessionId, browser.current)])).outcome).toBe("signed_out");
    expectBroughtForward(requireRow(adapter, browser.sessionId), adapter.clock.now(), "sign_out");
  });

  it("refresh reuse at a refresh exchange brings it forward", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    expect(await rotate(adapter, browser)).toBe("rotated");
    adapter.clock.advance(10 * MINUTE);
    const old = await candidate(browser.sessionId, browser.previous as NonNullable<Browser["previous"]>);
    expect((await adapter.exchangeRefresh(browser.sessionId, [old], await nonceHash(newNonce()))).outcome).toBe("reuse");
    expectBroughtForward(requireRow(adapter, browser.sessionId), adapter.clock.now(), "refresh_reuse");
  });

  it("refresh reuse at sign-out brings it forward", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    await rotate(adapter, browser);
    adapter.clock.advance(10 * MINUTE);
    const old = await candidate(browser.sessionId, browser.previous as NonNullable<Browser["previous"]>);
    expect((await adapter.signOut(browser.sessionId, [old])).outcome).toBe("reuse");
    expectBroughtForward(requireRow(adapter, browser.sessionId), adapter.clock.now(), "refresh_reuse");
  });

  it("refresh reuse at reverification start brings it forward", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    await rotate(adapter, browser);
    adapter.clock.advance(10 * MINUTE);
    const old = await candidate(browser.sessionId, browser.previous as NonNullable<Browser["previous"]>);
    expect((await adapter.reverifyStart(browser.sessionId, [old])).outcome).toBe("reuse");
    expectBroughtForward(requireRow(adapter, browser.sessionId), adapter.clock.now(), "refresh_reuse");
  });

  it("a replaced session at sign-in brings it forward", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    adapter.clock.advance(10 * MINUTE);
    const next = await signIn(adapter, browser.who, browser);
    expectBroughtForward(requireRow(adapter, browser.sessionId), adapter.clock.now(), "replaced");
    expect(requireRow(adapter, next.sessionId).purgeAt).toBe(adapter.clock.now() + LIFETIME + RETENTION);
  });

  it("refresh reuse at sign-in brings it forward", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    await rotate(adapter, browser);
    adapter.clock.advance(10 * MINUTE);
    const stale: Browser = { ...browser, current: browser.previous as NonNullable<Browser["previous"]> };
    await signIn(adapter, browser.who, stale);
    expectBroughtForward(requireRow(adapter, browser.sessionId), adapter.clock.now(), "refresh_reuse");
  });

  for (const reason of REVOKE_REASONS) {
    it(`revokeSession with reason ${reason} brings it forward`, async () => {
      const adapter = makeAdapter();
      const browser = await signIn(adapter);
      adapter.clock.advance(10 * MINUTE);
      expect((await adapter.revokeSession(browser.sessionId, reason)).outcome).toBe("revoked");
      expectBroughtForward(requireRow(adapter, browser.sessionId), adapter.clock.now(), reason);
    });
  }
});

describe("purgeAt on revocation after expiresAt", () => {
  for (const reason of ["self", "admin", "sign_failed"] as const) {
    it(`revokeSession with reason ${reason} answers already_ended and writes no flag, no purgeAt and no event`, async () => {
      const adapter = makeAdapter();
      const browser = await signIn(adapter);
      const created = requireRow(adapter, browser.sessionId);
      adapter.clock.advance(LIFETIME + 10 * MINUTE);
      const events = adapter.dump("authEvents").length;
      expect(await adapter.revokeSession(browser.sessionId, reason)).toEqual({ outcome: "already_ended", userId: browser.userId });
      expect(requireRow(adapter, browser.sessionId)).toEqual(created);
      expect(adapter.dump("authEvents").length).toBe(events);
    });
  }

  it("at exactly expiresAt, the session is not live and a revocation writes nothing", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    const created = requireRow(adapter, browser.sessionId);
    adapter.clock.set(created.expiresAt);
    expect((await adapter.revokeSession(browser.sessionId, "admin")).outcome).toBe("already_ended");
    expect(requireRow(adapter, browser.sessionId)).toEqual(created);
  });

  it("sign-out, a refresh exchange and a sign-in replacement revoke nothing once the session has expired", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    const created = requireRow(adapter, browser.sessionId);
    adapter.clock.advance(LIFETIME);
    const current = await candidate(browser.sessionId, browser.current);
    expect((await adapter.signOut(browser.sessionId, [current])).outcome).toBe("no_match");
    expect((await adapter.exchangeRefresh(browser.sessionId, [current], await nonceHash(newNonce()))).outcome).toBe("session_ended");
    await signIn(adapter, browser.who, browser);
    expect(requireRow(adapter, browser.sessionId)).toEqual(created);
  });
});

describe("purgeAt where no session row is written", () => {
  it("revoke-all, ban and account deletion write the user row and leave every session's purgeAt as created", async () => {
    const adapter = makeAdapter();
    const browsers = [await signIn(adapter), await signIn(adapter), await signIn(adapter)];
    const created = browsers.map((browser) => requireRow(adapter, browser.sessionId));
    adapter.clock.advance(10 * MINUTE);
    expect((await adapter.revokeAllSessions(browsers[0]!.userId)).outcome).toBe("revoked");
    expect((await adapter.banUser(browsers[1]!.userId)).outcome).toBe("banned");
    expect((await adapter.deleteUserStart(browsers[2]!.userId)).outcome).toBe("started");
    expect(browsers.map((browser) => requireRow(adapter, browser.sessionId))).toEqual(created);
  });
});

describe("a session already revoked", () => {
  it("is not revoked again and keeps its revokedAt, reason and purgeAt", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    adapter.clock.advance(10 * MINUTE);
    await adapter.revokeSession(browser.sessionId, "admin");
    const first = requireRow(adapter, browser.sessionId);
    adapter.clock.advance(10 * MINUTE);
    expect((await adapter.revokeSession(browser.sessionId, "self")).outcome).toBe("already_ended");
    expect(requireRow(adapter, browser.sessionId)).toEqual(first);
  });

  it("is refused by the one writer, which writes nothing", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    await adapter.revokeSession(browser.sessionId, "admin");
    const first = requireRow(adapter, browser.sessionId);
    adapter.clock.advance(MINUTE);
    await expect(adapter.transact((tx) => writeRevocation(tx, first, "self"))).rejects.toThrow("writeRevocation: the session is already revoked");
    expect(requireRow(adapter, browser.sessionId)).toEqual(first);
  });
});

describe("the retention a row is given", () => {
  it("is the setting in force when the row is written; a changed setting applies to new rows and rewrites none", async () => {
    const adapter = makeAdapter();
    const before = await signIn(adapter);
    const kept = requireRow(adapter, before.sessionId);
    adapter.clock.advance(10 * MINUTE);
    const longer = 3 * RETENTION_SECONDS;
    const sessionId = newSessionId();
    await adapter.transact(async (tx) => {
      const created = await createSession(withSettings(tx, { authEventsRetentionSeconds: longer }), {
        sessionId,
        userId: before.userId,
        userAgent: "Purge Browser/1.0",
        nonceHash: await nonceHash(newNonce()),
      });
      expect(created.outcome).toBe("created");
    });
    expect(requireRow(adapter, before.sessionId)).toEqual(kept);
    const after = requireRow(adapter, sessionId);
    expect(after.purgeAt).toBe(after.expiresAt + longer * SECOND);

    // A revocation under the changed setting brings purgeAt forward by that setting, still never later.
    adapter.clock.advance(MINUTE);
    const at = adapter.clock.now();
    await adapter.transact((tx) => writeRevocation(withSettings(tx, { authEventsRetentionSeconds: longer }), kept, "admin"));
    expect(requireRow(adapter, before.sessionId).purgeAt).toBe(Math.min(kept.purgeAt, at + longer * SECOND));
  });
});

describe("the writers of revokedAt", () => {
  it("is one function in core's source, writeRevocation, which sets purgeAt with it", () => {
    const root = new URL("../../src/", import.meta.url);
    const writers: Record<string, number> = {};
    for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      const name = entry.replaceAll("\\", "/");
      if (!name.endsWith(".ts")) continue;
      const source = readFileSync(new URL(name, root), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      // Outside comments, a property written as revokedAt: (or "revokedAt":) is a write; the optional field's
      // declaration is revokedAt?:.
      const count = source.match(/["']?\brevokedAt["']?\s*:/g)?.length ?? 0;
      if (count > 0) writers[name] = count;
    }
    expect(writers).toEqual({ "storage/flows/purge.ts": 1 });
    const purge = readFileSync(new URL("storage/flows/purge.ts", root), "utf8");
    expect(purge).toMatch(/revokedAt: now,\s+revokeReason: reason,\s+purgeAt: Math\.min\(session\.purgeAt, purgeAfter\(tx, now\)\),/);
  });
});
