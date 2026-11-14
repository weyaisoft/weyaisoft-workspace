// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076, purgeAt: set at creation to expiresAt plus authEvents.retentionSeconds, brought forward by every kind of
// revocation to revokedAt plus the retention when that is earlier and never moved later, left alone by revoke-all, ban
// and deletion and by a revocation of a session that is no longer live, kept by a row already revoked, and taken from
// the setting in force when the row is written. A case reads the source to pin the one place that writes revokedAt, so
// a new writer cannot forget purgeAt, and the last cases show that recordEvent refuses an event naming a session
// however the session id is given, so such an event goes through writeSessionEvents.

import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newNonce, newSessionId, nonceHash } from "../../src/crypto/index.js";
import { writeRevocation } from "../../src/storage/flows/purge.js";
import { createSession } from "../../src/storage/flows/session.js";
import { recordSessionEvent } from "../../src/storage/flows/audit.js";
import { AUTH_EVENT_TYPES, OPERATION_NAMES, REVOKE_REASONS, flows, type Operations, type Transaction } from "../../src/storage/index.js";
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

    // A revocation under the raised setting records session_revoked expiring at + longer, later than the row's
    // purgeAt: eventsUntil takes that expiry, and purgeAt is never earlier than eventsUntil.
    adapter.clock.advance(MINUTE);
    const at = adapter.clock.now();
    await adapter.transact((tx) => flows.revokeSession(withSettings(tx, { authEventsRetentionSeconds: longer }), before.sessionId, "admin"));
    const revoked = requireRow(adapter, before.sessionId);
    const event = adapter.dump("authEvents").find((row) => row.type === "session_revoked" && row.sessionId === before.sessionId);
    expect(event?.expiresAt).toBe(at + longer * SECOND);
    expect([revoked.eventsUntil, revoked.purgeAt]).toEqual([at + longer * SECOND, at + longer * SECOND]);
    expect(revoked.purgeAt).toBeGreaterThan(kept.purgeAt);
  });

  it("a revocation under a lowered setting keeps purgeAt at the expiry of the earlier events that name the session", async () => {
    // Created and signed in under three times the retention, revoked under the minimum.
    const adapter = makeAdapter({ authEventsRetentionSeconds: 3 * RETENTION_SECONDS });
    const browser = await signIn(adapter);
    const created = requireRow(adapter, browser.sessionId);
    expect(created.eventsUntil).toBe(created.createdAt + 3 * RETENTION);
    adapter.clock.advance(10 * MINUTE);
    const at = adapter.clock.now();
    await adapter.transact((tx) => flows.revokeSession(withSettings(tx, { authEventsRetentionSeconds: RETENTION_SECONDS }), browser.sessionId, "self"));
    const revoked = requireRow(adapter, browser.sessionId);
    // The rule alone would give min(purgeAt, at + RETENTION) = at + RETENTION, before the sign_in event's expiry.
    expect(at + RETENTION).toBeLessThan(created.eventsUntil);
    expect([revoked.revokedAt, revoked.eventsUntil, revoked.purgeAt]).toEqual([at, created.eventsUntil, created.eventsUntil]);
    for (const event of adapter.dump("authEvents")) {
      if (event.sessionId === browser.sessionId) expect(event.expiresAt).toBeLessThanOrEqual(revoked.purgeAt);
    }
  });
});

/** The row's eventsUntil is the latest expiresAt of the events naming it, and purgeAt is not earlier. */
function expectEventsCounted(adapter: ReturnType<typeof makeAdapter>, sessionId: string): void {
  const row = requireRow(adapter, sessionId);
  const named = adapter.dump("authEvents").filter((event) => event.sessionId === sessionId);
  expect(named.length).toBeGreaterThan(0);
  expect(row.eventsUntil).toBe(Math.max(...named.map((event) => event.expiresAt)));
  expect(row.purgeAt).toBeGreaterThanOrEqual(row.eventsUntil);
}

describe("eventsUntil", () => {
  it("is createdAt plus the retention when createSession inserts the row, the expiresAt of the sign_in event to come", async () => {
    const adapter = makeAdapter();
    const sessionId = newSessionId();
    await adapter.transact(async (tx) => {
      const userId = await tx.insert("users", { displayName: "", avatarUrl: null, createdAt: START, updatedAt: START, publicMetadata: {}, privateMetadata: {} });
      await createSession(tx, { sessionId, userId, userAgent: "", nonceHash: await nonceHash(newNonce()) });
    });
    const row = requireRow(adapter, sessionId);
    expect([row.eventsUntil, row.purgeAt]).toEqual([START + RETENTION, START + LIFETIME + RETENTION]);
  });

  it("is the sign_in event's expiresAt after completeSignIn", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    expectEventsCounted(adapter, browser.sessionId);
    expect(requireRow(adapter, browser.sessionId).eventsUntil).toBe(START + RETENTION);
  });

  it("is raised by sign-out's events", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    adapter.clock.advance(10 * MINUTE);
    await adapter.signOut(browser.sessionId, [await candidate(browser.sessionId, browser.current)]);
    expectEventsCounted(adapter, browser.sessionId);
    expect(requireRow(adapter, browser.sessionId).eventsUntil).toBe(adapter.clock.now() + RETENTION);
  });

  it("is raised by refresh reuse at an exchange, at sign-out, at reverification start and at sign-in", async () => {
    for (const route of ["exchange", "signOut", "reverifyStart", "signIn"] as const) {
      const adapter = makeAdapter();
      const browser = await signIn(adapter);
      await rotate(adapter, browser);
      adapter.clock.advance(10 * MINUTE);
      const old = browser.previous as NonNullable<Browser["previous"]>;
      const stale = await candidate(browser.sessionId, old);
      if (route === "exchange") await adapter.exchangeRefresh(browser.sessionId, [stale], await nonceHash(newNonce()));
      else if (route === "signOut") await adapter.signOut(browser.sessionId, [stale]);
      else if (route === "reverifyStart") await adapter.reverifyStart(browser.sessionId, [stale]);
      else await signIn(adapter, browser.who, { ...browser, current: old });
      expect([route, requireRow(adapter, browser.sessionId).revokeReason]).toEqual([route, "refresh_reuse"]);
      expectEventsCounted(adapter, browser.sessionId);
      expect(requireRow(adapter, browser.sessionId).eventsUntil).toBe(adapter.clock.now() + RETENTION);
    }
  });

  it("is raised by a grace exchange's refresh_grace_reuse event", async () => {
    const adapter = makeAdapter({ refreshReuseGraceSeconds: 30 });
    const browser = await signIn(adapter);
    await rotate(adapter, browser);
    adapter.clock.advance(10 * SECOND);
    const result = await adapter.exchangeRefresh(browser.sessionId, [await candidate(browser.sessionId, browser.previous!)], await nonceHash(newNonce()));
    expect(result.outcome).toBe("grace");
    expectEventsCounted(adapter, browser.sessionId);
    expect(requireRow(adapter, browser.sessionId).eventsUntil).toBe(adapter.clock.now() + RETENTION);
  });

  it("is raised by the replaced revocation at sign-in, by revokeSession and by reverification", async () => {
    const adapter = makeAdapter();
    const replaced = await signIn(adapter);
    const revoked = await signIn(adapter);
    const reverified = await signIn(adapter);
    adapter.clock.advance(10 * MINUTE);
    await signIn(adapter, replaced.who, replaced);
    await adapter.revokeSession(revoked.sessionId, "admin");
    expect(await adapter.reverify(reverified.sessionId, { provider: reverified.who.provider, providerUserId: reverified.who.providerUserId })).toEqual({
      outcome: "reverified",
    });
    for (const browser of [replaced, revoked, reverified]) {
      expectEventsCounted(adapter, browser.sessionId);
      expect(requireRow(adapter, browser.sessionId).eventsUntil).toBe(adapter.clock.now() + RETENTION);
    }
  });

  it("raises purgeAt when an event under a raised setting would outlive it", async () => {
    const adapter = makeAdapter({ refreshReuseGraceSeconds: 30 });
    const browser = await signIn(adapter);
    await rotate(adapter, browser);
    const created = requireRow(adapter, browser.sessionId);
    adapter.clock.set(created.expiresAt - SECOND);
    const longest = 34_560_000;
    await adapter.transact(async (tx) =>
      flows.exchangeRefresh(withSettings(tx, { authEventsRetentionSeconds: longest }), browser.sessionId, [await candidate(browser.sessionId, browser.previous!)], await nonceHash(newNonce())),
    );
    // The previous token is outside the grace window by now, so this is reuse: the session is revoked, and its two
    // events expire at now plus the longest retention, well after expiresAt plus the old one.
    const row = requireRow(adapter, browser.sessionId);
    expect(row.revokeReason).toBe("refresh_reuse");
    expect([row.eventsUntil, row.purgeAt]).toEqual([adapter.clock.now() + longest * SECOND, adapter.clock.now() + longest * SECOND]);
    expect(row.purgeAt).toBeGreaterThan(created.purgeAt);
    expectEventsCounted(adapter, browser.sessionId);
  });
});

/** The source without comments; a // after a colon or a quote is part of a string such as a URL and is kept. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
}

/**
 * How many times `source` may write revokedAt: every revokedAt outside comments, except a property read (x.revokedAt or
 * x?.revokedAt that is not assigned to) and an optional type member (revokedAt?:). A shorthand, a quoted or computed
 * key, a key in an object spread later, Object.assign and an assignment all count, and so does a destructuring, which
 * errs on the side of failing.
 */
function revokedAtWrites(source: string): number {
  // A string is text, not code, unless it is exactly the key itself ("revokedAt": or ["revokedAt"]:).
  const text = withoutComments(source).replace(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g, (whole: string, quote: string, body: string) =>
    body === "revokedAt" ? whole : `${quote}${quote}`,
  );
  let count = 0;
  for (const match of text.matchAll(/\brevokedAt\b/g)) {
    const at = match.index ?? 0;
    const after = text.slice(at + "revokedAt".length);
    if (text[at - 1] === "." && !/^\s*=(?!=)/.test(after)) continue;
    if (/^\s*\?:/.test(after)) continue;
    count += 1;
  }
  return count;
}

/** Core's source files, as paths under src/ with forward slashes. */
function coreSources(): { name: string; source: string }[] {
  const root = new URL("../../src/", import.meta.url);
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".ts"))
    .map((name) => ({ name, source: readFileSync(new URL(name, root), "utf8") }));
}

/** The Convex package's source files outside _generated, as paths under its src/ with forward slashes, marked convex:. */
function convexSources(): { name: string; source: string }[] {
  const root = new URL("../../../convex/src/", import.meta.url);
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".ts") && !name.startsWith("component/_generated/"))
    .map((name) => ({ name: `convex:${name}`, source: readFileSync(new URL(name, root), "utf8") }));
}

describe("the writers of revokedAt", () => {
  const planted: [string, string, number][] = [
    ["a shorthand", 'await tx.patch("sessions", row._id, { revokedAt, revokeReason });', 1],
    ["a computed key", 'await tx.patch("sessions", row._id, { ["revokedAt"]: now });', 1],
    ["a key spread later", 'const change = { revokedAt: now };\nawait tx.patch("sessions", row._id, { ...change });', 1],
    ["a quoted key", "await tx.patch(\"sessions\", row._id, { 'revokedAt': now });", 1],
    ["a patch built in a variable", 'const fields: Patch<"sessions"> = {};\nfields.revokedAt = now;\nawait tx.patch("sessions", row._id, fields);', 1],
    ["Object.assign", 'Object.assign(fields, { revokedAt: tx.now() });', 1],
    ["a read", "if (session.revokedAt !== undefined) return false;", 0],
    ["an optional read and a comparison", "const same = row?.revokedAt === other.revokedAt;", 0],
    ["a type member", "interface Row {\n  revokedAt?: number | undefined;\n}", 0],
    ["line and block comments", '// sets revokedAt: now\n/* { revokedAt: now } */\nconst url = "https://example.com/revoked";', 0],
    ["a message that mentions it", 'same(row.revokeReason, "admin", "revokedAt and purgeAt after the revocation");', 0],
  ];
  for (const [name, snippet, expected] of planted) {
    it(`counts ${name} as ${expected === 1 ? "a write" : "no write"}`, () => {
      expect(revokedAtWrites(snippet)).toBe(expected);
    });
  }

  it("is one function in core's source, writeRevocation, which sets purgeAt with it", () => {
    const writers: Record<string, number> = {};
    for (const { name, source } of coreSources()) {
      const count = revokedAtWrites(source);
      if (count > 0) writers[name] = count;
    }
    expect(writers).toEqual({ "storage/flows/purge.ts": 1 });
    const purge = coreSources().find((file) => file.name === "storage/flows/purge.ts")?.source ?? "";
    expect(purge).toMatch(/revokedAt: now,\s+revokeReason: reason,\s+purgeAt: Math\.min\(session\.purgeAt, purgeAfter\(tx, now\)\),/);
  });
});

describe("the events that name a session", () => {
  const PLANTED_USER = "user-planted-7c1e";
  const PLANTED_SESSION = "session-planted-3f9a";

  /** `tx` with every write made through it listed in `writes`, then passed on. */
  function watched(tx: Transaction, writes: string[]): Transaction {
    return new Proxy(tx, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        const bound = (value as (...args: unknown[]) => unknown).bind(target);
        if (!["insert", "patch", "delete", "schedule"].includes(String(prop))) return bound;
        return (...args: unknown[]) => {
          writes.push(String(prop));
          return bound(...args);
        };
      },
    });
  }

  /** Runs `write` as one operation and expects the refusal of a sessionId: a TypeError naming it, no value, no write. */
  async function expectRefused(write: (tx: Transaction) => Promise<unknown>, field: RegExp = /sessionId may not be present/): Promise<void> {
    const adapter = makeAdapter();
    const writes: string[] = [];
    const error = await adapter.transact((tx) => write(watched(tx, writes))).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toMatch(field);
    expect((error as Error).message).not.toContain(PLANTED_USER);
    expect((error as Error).message).not.toContain(PLANTED_SESSION);
    expect(writes).toEqual([]);
    expect(adapter.dump("authEvents")).toEqual([]);
    expect(adapter.dump("cleanupJobs")).toEqual([]);
    expect(adapter.jobs.list()).toEqual([]);
  }

  it.each(AUTH_EVENT_TYPES)("recordEvent refuses %s with a sessionId before anything is written", async (type) => {
    await expectRefused((tx) => flows.recordEvent(tx, { type, userId: PLANTED_USER, sessionId: PLANTED_SESSION } as never));
  });

  it("is refused through an alias of the flows object and through a destructured recordEvent", async () => {
    const flow = flows as Operations;
    await expectRefused((tx) => flow.recordEvent(tx, { type: "sign_out", userId: PLANTED_USER, sessionId: PLANTED_SESSION } as never));
    const { recordEvent } = flows;
    await expectRefused((tx) => recordEvent(tx, { type: "sign_out", userId: PLANTED_USER, sessionId: PLANTED_SESSION } as never));
  });

  it("is refused from a spread, a getter and a prototype, and when present but undefined", async () => {
    const ids = { userId: PLANTED_USER, sessionId: PLANTED_SESSION };
    await expectRefused((tx) => flows.recordEvent(tx, { type: "sign_in", ...ids } as never));
    const getter = {
      type: "sign_in",
      get sessionId() {
        return PLANTED_SESSION;
      },
    };
    await expectRefused((tx) => flows.recordEvent(tx, getter as never));
    const inherited = Object.assign(Object.create({ sessionId: PLANTED_SESSION }) as object, { type: "sign_in", userId: PLANTED_USER });
    await expectRefused((tx) => flows.recordEvent(tx, inherited as never));
    await expectRefused((tx) => flows.recordEvent(tx, { type: "sign_in", userId: PLANTED_USER, sessionId: undefined } as never));
  });

  it("recordSessionEvent refuses an event without a session id", async () => {
    await expectRefused((tx) => recordSessionEvent(tx, { type: "sign_in", userId: PLANTED_USER } as never), /sessionId must be a non-empty string/);
    await expectRefused((tx) => recordSessionEvent(tx, { type: "sign_in", sessionId: "" }), /sessionId must be a non-empty string/);
  });

  it("the flows object holds exactly the operations, and recordSessionEvent is not one of them", () => {
    expect(Reflect.ownKeys(flows).map(String).sort()).toEqual([...OPERATION_NAMES].sort());
    expect("recordSessionEvent" in flows).toBe(false);
  });

  it("recordSessionEvent is named only in audit.ts and, in purge.ts, only inside writeSessionEvents", () => {
    // A computed access through a namespace import of the audit module (audit["record" + "SessionEvent"]) is deliberate
    // evasion that no text check stops. The guard is recordEvent's refusal; this pin keeps the second writer's callers in view.
    const named: string[] = [];
    for (const { name, source } of [...coreSources(), ...convexSources()]) {
      if (/\brecordSessionEvent\b/.test(withoutComments(source))) named.push(name);
    }
    expect(named.sort()).toEqual(["storage/flows/audit.ts", "storage/flows/purge.ts"]);

    const purge = withoutComments(coreSources().find((file) => file.name === "storage/flows/purge.ts")?.source ?? "");
    const start = purge.indexOf("export async function writeSessionEvents(");
    const open = purge.indexOf("): Promise<void> {", start) + "): Promise<void> ".length;
    expect(start).toBeGreaterThanOrEqual(0);
    let depth = 0;
    let end = open;
    for (; end < purge.length; end += 1) {
      if (purge[end] === "{") depth += 1;
      else if (purge[end] === "}" && --depth === 0) break;
    }
    const body = purge.slice(open, end + 1);
    const outside = (purge.slice(0, start) + purge.slice(end + 1)).replace('import { recordSessionEvent } from "./audit.js";', "");
    expect(outside).not.toMatch(/\brecordSessionEvent\b/);
    // The admin flows' actorUserId rides along as the writer's own argument, never inside the event.
    expect(body).toContain("recordSessionEvent(tx, { ...event, userId: session.userId, sessionId: session.sessionId }, actorUserId)");
  });
});
