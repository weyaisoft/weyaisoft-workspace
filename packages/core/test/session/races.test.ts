// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0009 REQ-0066 REQ-0081 TST-0042
// TST-0042: the races ARC-0008 analyses, with refresh.reuseGraceSeconds at 30 and at 0. Concurrent requests are
// started together with Promise.all through the test handler; the in-memory adapter runs one storage operation at a
// time through its queue, in the order the requests reach it, which is a serial order of the operations: the
// serializable behaviour ARC-0005 promises. "Inside" the window includes its last instant (exactly the window after
// the first use); "just outside" is one millisecond past it.

import { describe, expect, it } from "vitest";
import {
  type Browser,
  type HandlerResult,
  SECOND,
  type World,
  cookieHeader,
  createWorld,
  events,
  presentRefresh,
  sessionRow,
  signIn,
} from "./support.js";

type Issued = Extract<HandlerResult, { outcome: "rotated" | "grace" }>;

function issued(result: HandlerResult): Issued {
  if (result.outcome !== "rotated" && result.outcome !== "grace") throw new Error(`expected a token, got ${result.outcome}`);
  return result;
}

/** Sends the same cookie from `count` requests at once; the browser keeps the cookie of whichever response lands last. */
async function sendTogether(world: World, browser: Browser, count: number): Promise<HandlerResult[]> {
  const header = cookieHeader(world, browser.uat, [browser.refresh]);
  let lastLanded: string | null = null;
  const results = await Promise.all(
    Array.from({ length: count }, async () => {
      const result = await presentRefresh(world, header, { sign: false });
      if (result.outcome === "rotated" || result.outcome === "grace") lastLanded = result.token.value;
      return result;
    }),
  );
  if (lastLanded !== null) browser.refresh = lastLanded;
  return results;
}

async function present(world: World, browser: Browser, token: string): Promise<HandlerResult> {
  return presentRefresh(world, cookieHeader(world, browser.uat, [token]), { sign: false });
}

function revokedForReuse(world: World, browser: Browser): void {
  const row = sessionRow(world, browser.sessionId);
  expect(typeof row.revokedAt).toBe("number");
  expect(row.revokeReason).toBe("refresh_reuse");
}

describe("TST-0042 refresh races with the window at 30 seconds", () => {
  const GRACE = 30;

  it("double reload: both requests get a token, the browser keeps the last cookie, and the next rotation drops the other", async () => {
    const world = await createWorld({ grace: GRACE });
    const browser = await signIn(world);
    const results = await sendTogether(world, browser, 2);
    expect(results.map((result) => result.outcome).sort()).toEqual(["grace", "rotated"]);
    const tokens = results.map((result) => issued(result).token.value);
    expect(tokens).toContain(browser.refresh);
    expect(sessionRow(world, browser.sessionId).currentNonceHashes).toHaveLength(2);

    const kept = browser.refresh;
    const other = tokens.find((token) => token !== kept) as string;
    const next = issued(await present(world, browser, kept));
    expect(next.outcome).toBe("rotated");
    browser.refresh = next.token.value;
    expect(sessionRow(world, browser.sessionId).currentNonceHashes).toEqual([next.newNonceHash]);
    // The dropped one comes back later: reuse.
    expect((await present(world, browser, other)).outcome).toBe("reuse");
    revokedForReuse(world, browser);
  });

  it("five restored tabs: one rotation and four siblings; the next rotation drops the other four", async () => {
    const world = await createWorld({ grace: GRACE });
    const browser = await signIn(world);
    const results = await sendTogether(world, browser, 5);
    expect(results.filter((result) => result.outcome === "rotated")).toHaveLength(1);
    expect(results.filter((result) => result.outcome === "grace")).toHaveLength(4);
    const row = sessionRow(world, browser.sessionId);
    expect(row.currentGeneration).toBe(1);
    expect([...row.currentNonceHashes].sort()).toEqual(results.map((result) => issued(result).newNonceHash).sort());
    // The rotation committed first, so its hash leads the list.
    expect(row.currentNonceHashes[0]).toBe(issued(results.find((result) => result.outcome === "rotated")!).newNonceHash);
    expect(row.previousNonceHash).toBe(browser.first.nonceHash);
    expect(events(world).map((event) => event.type)).toEqual(Array(4).fill("refresh_grace_reuse"));

    const tokens = results.map((result) => issued(result).token.value);
    const next = issued(await present(world, browser, browser.refresh));
    expect(next.outcome).toBe("rotated");
    expect(sessionRow(world, browser.sessionId).currentNonceHashes).toEqual([next.newNonceHash]);
    const dropped = tokens.filter((token) => token !== browser.refresh);
    expect(dropped).toHaveLength(4);
    expect((await present(world, browser, dropped[2] as string)).outcome).toBe("reuse");
    revokedForReuse(world, browser);
  });

  it("lost response: a retry with the previous token at the last instant of the window gets a sibling", async () => {
    const world = await createWorld({ grace: GRACE });
    const browser = await signIn(world);
    const previous = browser.refresh;
    issued(await present(world, browser, previous)); // the response is lost
    world.adapter.clock.advance(GRACE * SECOND);
    const retry = issued(await present(world, browser, previous));
    expect(retry.outcome).toBe("grace");
    expect(retry.generation).toBe(1);
    expect(sessionRow(world, browser.sessionId).revokedAt).toBeUndefined();
  });

  it("lost response: a retry one millisecond past the window revokes the session as refresh_reuse", async () => {
    const world = await createWorld({ grace: GRACE });
    const browser = await signIn(world);
    const previous = browser.refresh;
    issued(await present(world, browser, previous));
    world.adapter.clock.advance(GRACE * SECOND + 1);
    expect((await present(world, browser, previous)).outcome).toBe("reuse");
    revokedForReuse(world, browser);
  });

  it("the window runs from the first use: a sibling does not move previousUsedAt", async () => {
    const world = await createWorld({ grace: GRACE });
    const browser = await signIn(world);
    const previous = browser.refresh;
    issued(await present(world, browser, previous));
    const firstUse = sessionRow(world, browser.sessionId).previousUsedAt;
    world.adapter.clock.advance(20 * SECOND);
    expect((await present(world, browser, previous)).outcome).toBe("grace");
    expect(sessionRow(world, browser.sessionId).previousUsedAt).toBe(firstUse);
    world.adapter.clock.advance(10 * SECOND + 1);
    expect((await present(world, browser, previous)).outcome).toBe("reuse");
  });

  it("thief inside the window: gets a sibling, the owner rotates, and the thief's next use revokes the session", async () => {
    const world = await createWorld({ grace: GRACE });
    const owner = await signIn(world);
    const stolen = owner.refresh;
    const ownerRotation = issued(await present(world, owner, owner.refresh));
    owner.refresh = ownerRotation.token.value;
    world.adapter.clock.advance(5 * SECOND);
    const thief = issued(await present(world, owner, stolen));
    expect(thief.outcome).toBe("grace");
    // The owner rotates normally: the thief's sibling is dropped.
    const next = issued(await present(world, owner, owner.refresh));
    expect(next.outcome).toBe("rotated");
    owner.refresh = next.token.value;
    expect((await present(world, owner, thief.token.value)).outcome).toBe("reuse");
    revokedForReuse(world, owner);
    expect((await present(world, owner, owner.refresh)).outcome).toBe("session_ended");
  });

  it("thief inside the window who rotates first: the owner's next use revokes the session", async () => {
    const world = await createWorld({ grace: GRACE });
    const owner = await signIn(world);
    const stolen = owner.refresh;
    owner.refresh = issued(await present(world, owner, owner.refresh)).token.value;
    const thief = issued(await present(world, owner, stolen));
    const thiefNext = issued(await present(world, owner, thief.token.value));
    expect(thiefNext.outcome).toBe("rotated");
    expect((await present(world, owner, owner.refresh)).outcome).toBe("reuse");
    revokedForReuse(world, owner);
    expect((await present(world, owner, thiefNext.token.value)).outcome).toBe("session_ended");
  });
});

describe("TST-0042 refresh races with the window at 0: every race revokes the session", () => {
  it("double reload: one rotation, the other request revokes", async () => {
    const world = await createWorld({ grace: 0 });
    const browser = await signIn(world);
    const results = await sendTogether(world, browser, 2);
    expect(results.map((result) => result.outcome).sort()).toEqual(["reuse", "rotated"]);
    revokedForReuse(world, browser);
    expect((await present(world, browser, browser.refresh)).outcome).toBe("session_ended");
  });

  it("five restored tabs: one rotation, one revocation, and the rest find the session ended", async () => {
    const world = await createWorld({ grace: 0 });
    const browser = await signIn(world);
    const results = await sendTogether(world, browser, 5);
    expect(results.map((result) => result.outcome).sort()).toEqual(["reuse", "rotated", "session_ended", "session_ended", "session_ended"]);
    revokedForReuse(world, browser);
    expect(events(world).map((event) => event.type)).toEqual(["refresh_reuse", "session_revoked"]);
  });

  it("lost response: a retry with the previous token at once revokes", async () => {
    const world = await createWorld({ grace: 0 });
    const browser = await signIn(world);
    const previous = browser.refresh;
    issued(await present(world, browser, previous));
    expect((await present(world, browser, previous)).outcome).toBe("reuse");
    revokedForReuse(world, browser);
  });

  it("thief: replaying the previous token revokes at once", async () => {
    const world = await createWorld({ grace: 0 });
    const owner = await signIn(world);
    const stolen = owner.refresh;
    owner.refresh = issued(await present(world, owner, owner.refresh)).token.value;
    expect((await present(world, owner, stolen)).outcome).toBe("reuse");
    revokedForReuse(world, owner);
    expect((await present(world, owner, owner.refresh)).outcome).toBe("session_ended");
  });
});
