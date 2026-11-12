// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076, purgeAt: set at creation to expiresAt plus authEvents.retentionSeconds, brought forward by every kind of
// revocation to revokedAt plus the retention when that is earlier and never moved later, left alone by revoke-all, ban
// and deletion and by a revocation of a session that is no longer live, kept by a row already revoked, and taken from the setting in force when the row is written. The last
// case reads the source to pin the one place that writes revokedAt, so a new writer cannot forget purgeAt.

import { readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { newNonce, newSessionId, nonceHash } from "../../src/crypto/index.js";
import { writeRevocation } from "../../src/storage/flows/purge.js";
import { createSession } from "../../src/storage/flows/session.js";
import { REVOKE_REASONS, flows } from "../../src/storage/index.js";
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

/** The module the event flow recordEvent is defined in, and the modules that export the flows object carrying it. */
const AUDIT_MODULE = "storage/flows/audit";
const FLOWS_MODULES: ReadonlySet<string> = new Set(["storage/index", "storage/flows/index", "@evo-auth/core/storage"]);
const IMPORT_OR_REEXPORT = /\b(import|export)\s+(?:type\s+)?((?:[\w$]+\s*,\s*)?(?:\{[^}]*\}|\*\s*as\s+[\w$]+)|[\w$]+)\s+from\s*["']([^"']+)["']\s*;?/g;

/** The module an import in `file` names: a path under core's src/ without its extension, or a package specifier as written. */
function importTarget(file: string, specifier: string): string {
  if (!specifier.startsWith(".")) return specifier;
  return posix.normalize(posix.join(posix.dirname(file), specifier)).replace(/\.(js|ts)$/, "");
}

/** The [imported, local] names of an import or export clause's braces; a namespace or default clause gives none. */
function clauseNames(clause: string): [string, string][] {
  const braces = /\{([^}]*)\}/.exec(clause)?.[1] ?? "";
  return braces
    .split(",")
    .map((part) => part.trim().replace(/^type\s+/, ""))
    .filter((part) => part !== "")
    .map((part) => {
      const [imported = "", local = imported] = part.split(/\s+as\s+/);
      return [imported.trim(), local.trim()];
    });
}

/** The index of the bracket closing the one at `open`, counting (), [] and {} together. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if ("([{".includes(text[at] ?? "")) depth += 1;
    else if (")]}".includes(text[at] ?? "")) {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return text.length;
}

/** `text` split at its top-level commas, each part trimmed, with a trailing comma's empty part dropped. */
function topLevelParts(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < text.length; at += 1) {
    const ch = text[at] ?? "";
    if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(from, at).trim());
      from = at + 1;
    }
  }
  parts.push(text.slice(from).trim());
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

/**
 * Every call of the event flow recordEvent in `source`, whose path under src/ is `file`, and every way it breaks the
 * rule for files other than purge.ts and audit.ts. The flow is found under each local name the file's imports give it:
 * a named import from storage/flows/audit (renamed or not), a namespace import of that module, or the flows object from
 * the modules that export it. Each use must be a call whose second argument is an inline object literal with no spread,
 * no computed key and no sessionId key, written plain or quoted. Anything else is a violation: the flow used other than
 * by a call, another argument shape, recordEvent re-exported, or flows re-exported from a module the rule does not know.
 */
function recordEventCalls(file: string, source: string): { calls: string[]; violations: string[] } {
  const code = withoutComments(source);
  const callees: string[] = [];
  const violations: string[] = [];
  const module = file.replace(/\.ts$/, "");
  for (const [, kind, clause = "", specifier = ""] of code.matchAll(IMPORT_OR_REEXPORT)) {
    const target = importTarget(file, specifier);
    const names = clauseNames(clause);
    const namespace = /\*\s*as\s+([\w$]+)/.exec(clause)?.[1];
    if (kind === "export") {
      if (target === AUDIT_MODULE && (namespace !== undefined || names.some(([imported]) => imported === "recordEvent"))) {
        violations.push(`${file}: re-exports recordEvent`);
      }
      if (FLOWS_MODULES.has(target) && names.some(([imported]) => imported === "flows") && !FLOWS_MODULES.has(module)) {
        violations.push(`${file}: re-exports flows`);
      }
      continue;
    }
    if (target === AUDIT_MODULE) {
      for (const [imported, local] of names) if (imported === "recordEvent") callees.push(local);
      if (namespace !== undefined) callees.push(`${namespace}.recordEvent`);
    }
    if (FLOWS_MODULES.has(target)) {
      for (const [imported, local] of names) if (imported === "flows") callees.push(`${local}.recordEvent`);
      if (namespace !== undefined) callees.push(`${namespace}.flows.recordEvent`);
    }
  }
  // Imports gone, and a string is text, not code, unless it is exactly the key itself ("sessionId": ...).
  const text = code
    .replace(IMPORT_OR_REEXPORT, "")
    .replace(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g, (whole: string, quote: string, body: string) => (body === "sessionId" ? whole : `${quote}${quote}`));
  const calls: string[] = [];
  for (const callee of callees) {
    const pattern = callee
      .split(".")
      .map((part) => part.replace(/\$/g, "\\$"))
      .join("\\s*\\??\\.\\s*");
    for (const match of text.matchAll(new RegExp(`(?<![\\w$.])${pattern}(?![\\w$])`, "g"))) {
      const at = match.index ?? 0;
      const end = at + match[0].length;
      // The flows object's own member, recordEvent: audit.recordEvent, which every flows.recordEvent call goes through.
      if (module === "storage/flows/index" && /\brecordEvent\s*:\s*$/.test(text.slice(0, at))) continue;
      const open = /^\s*\(/.exec(text.slice(end));
      if (open === null) {
        violations.push(`${file}: ${callee} is used other than by a call`);
        continue;
      }
      const start = end + open[0].length - 1;
      const args = topLevelParts(text.slice(start + 1, closing(text, start)));
      calls.push(args.join(", "));
      const event = args[1] ?? "";
      const where = `${file}: ${callee}(${args.join(", ")})`;
      if (args.length !== 2) violations.push(`${where} takes ${args.length} arguments`);
      else if (!event.startsWith("{") || closing(event, 0) !== event.length - 1) violations.push(`${where} does not pass an inline object literal`);
      else if (event.includes("...")) violations.push(`${where} spreads into the event`);
      else {
        for (const member of topLevelParts(event.slice(1, -1))) {
          if (member.startsWith("[")) violations.push(`${where} has a computed key`);
          else if (/^(?:(["'])sessionId\1|sessionId)(?![\w$])/.test(member)) violations.push(`${where} names a session`);
        }
      }
    }
  }
  return { calls, violations };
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
  const AUDIT = 'import { recordEvent } from "./audit.js";\n';
  const planted: [string, string, boolean][] = [
    ["an event built in a variable", `${AUDIT}const event = { type: "sign_in" as const, userId, sessionId };\nawait recordEvent(tx, event);`, false],
    ["Object.assign", `${AUDIT}await recordEvent(tx, Object.assign({ type: "sign_in" as const }, { userId, sessionId }));`, false],
    ["a spread", `${AUDIT}await recordEvent(tx, { ...ids, type: "sign_in" });`, false],
    ["a computed key", `${AUDIT}await recordEvent(tx, { type: "sign_in", userId, ["session" + "Id"]: id });`, false],
    ["a renamed import", 'import { recordEvent as note } from "./audit.js";\nawait note(tx, { type: "sign_in", userId, sessionId });', false],
    ["an inline literal with sessionId", `${AUDIT}await recordEvent(tx, { type: "sign_in", userId, sessionId: session.sessionId });`, false],
    ["a quoted sessionId key", `${AUDIT}await recordEvent(tx, { type: "sign_in", userId, "sessionId": id });`, false],
    ["the flow passed on as a value", `${AUDIT}const write = recordEvent;\nawait write(tx, { type: "sign_in", userId, sessionId });`, false],
    ["the flows object", 'import { flows } from "../index.js";\nawait flows.recordEvent(tx, { type: "sign_in", userId, sessionId });', false],
    ["a namespace import", 'import * as audit from "./audit.js";\nawait audit.recordEvent(tx, { type: "sign_in", userId, sessionId });', false],
    ["a re-export", 'export { recordEvent as note } from "./audit.js";', false],
    ["an inline literal without sessionId", `${AUDIT}await recordEvent(tx, { type: "user_banned", userId: user._id });`, true],
    ["a call in a comment, a message and another object's member", `${AUDIT}// recordEvent(tx, { sessionId })\nconst why = "recordEvent(tx, event)";\nawait storage.recordEvent({ type: "redirect_fallback" });`, true],
  ];
  for (const [name, snippet, passes] of planted) {
    it(`${passes ? "passes" : "fails"} ${name}`, () => {
      const { violations } = recordEventCalls("storage/flows/signin.ts", snippet);
      if (passes) expect(violations).toEqual([]);
      else expect(violations).not.toEqual([]);
    });
  }

  it("are recorded only through writeSessionEvents: every other call of recordEvent passes an inline literal without a session id", () => {
    const checked = new Set<string>();
    const violations: string[] = [];
    for (const { name, source } of [...coreSources(), ...convexSources()]) {
      if (name === "storage/flows/purge.ts" || name === "storage/flows/audit.ts") continue;
      const found = recordEventCalls(name, source);
      if (found.calls.length > 0) checked.add(name);
      violations.push(...found.violations);
    }
    expect(violations).toEqual([]);
    // The calls the rule must reach, directly and through the flows object, in both packages.
    expect([...checked]).toEqual(
      expect.arrayContaining(["storage/flows/admin.ts", "storage/flows/revoke.ts", "testing/memory-adapter.ts", "convex:component/mutations.ts"]),
    );
    const purge = coreSources().find((file) => file.name === "storage/flows/purge.ts")?.source ?? "";
    expect(recordEventCalls("storage/flows/purge.ts", purge).calls).toEqual(["tx, { ...event, userId: session.userId, sessionId: session.sessionId }"]);
  });
});
