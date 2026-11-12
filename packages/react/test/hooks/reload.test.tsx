// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043 TST-0050
// TST-0050, failed and reload: useUser and useSessions tell a failed load from one in progress (`failed`) and load again
// on request (`reload`), keeping what is shown until the new answer arrives and never mixing identities.

import { act } from "react";
import { describe, expect, it } from "vitest";

import { useSessions, useUser } from "../../src/hooks/index.js";
import { advance } from "../provider/fakes.js";
import { SID_1, SID_2, installEnvironment, makeContext, meBody, mountHook, ok, refusal, server, sessionsBody, settle, signedInAs, signedOutContext } from "./harness.js";

installEnvironment();

interface Shown {
  readonly isLoaded: boolean;
  readonly failed: boolean;
  readonly reload: () => void;
}

interface Subject {
  readonly name: string;
  readonly hook: () => Shown;
  /** A good answer carrying `tag` for `sub`. */
  readonly good: (tag: string, sub?: string) => { status: number; body: unknown };
  /** The tag in what the hook shows, or undefined when it shows no data. */
  readonly mark: (shown: Shown) => string | undefined;
}

const idFor = (tag: string): string => tag.padEnd(22, "-");

const subjects: readonly Subject[] = [
  {
    name: "useUser",
    hook: useUser as () => Shown,
    good: (tag, sub = "user_a") => ok(meBody(sub, tag)),
    mark: (shown) => ((shown as unknown as ReturnType<typeof useUser>).user?.publicMetadata as { plan?: string } | undefined)?.plan,
  },
  {
    name: "useSessions",
    hook: useSessions as () => Shown,
    good: (tag) => ok(sessionsBody([idFor(tag)])),
    mark: (shown) => (shown as unknown as ReturnType<typeof useSessions>).sessions[0]?.id.replace(/-+$/, ""),
  },
];

describe.each(subjects)("$name: failed and reload", ({ hook, good, mark }) => {
  it.each([
    ["a network failure", "network-error" as const],
    ["a 500 answer", refusal(500, "unavailable")],
    ["a 429 answer", { status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "3" } }],
    ["a malformed body", ok({ nothing: "useful" })],
    ["a 401 that the forced token does not recover", refusal(401, "session_ended")],
  ])("a first load that ends in %s gives failed true and isLoaded false", async (_name, reply) => {
    server.current.reply(reply, ...(reply !== "network-error" && reply.status === 401 ? [refusal(401, "session_ended")] : []));
    const tab = await mountHook(makeContext().value, hook);
    expect(tab.last()).toMatchObject({ isLoaded: false, failed: true });
    expect(mark(tab.last())).toBeUndefined();
  });

  it("failed is false while the first load is in flight", async () => {
    server.current.hold();
    const tab = await mountHook(makeContext().value, hook);
    expect(tab.last()).toMatchObject({ isLoaded: false, failed: false });
  });

  it("failed is false when the load succeeded", async () => {
    server.current.reply(good("one"));
    const tab = await mountHook(makeContext().value, hook);
    expect(tab.last()).toMatchObject({ isLoaded: true, failed: false });
  });

  it("failed is false when signed out", async () => {
    const tab = await mountHook(signedOutContext().value, hook);
    expect(tab.last()).toMatchObject({ failed: false });
    expect(server.current.calls).toHaveLength(0);
  });

  it("failed is set only after the load ends, and stays until a reload starts: no timer retry", async () => {
    server.current.reply(refusal(500, "unavailable"));
    const tab = await mountHook(makeContext().value, hook);
    await advance(3_600_000);
    expect(server.current.calls).toHaveLength(1);
    expect(tab.last().failed).toBe(true);
  });

  it("reload() after a failed first load loads, and clears failed", async () => {
    server.current.reply(refusal(500, "unavailable"), good("one"));
    const tab = await mountHook(makeContext().value, hook);
    expect(tab.last()).toMatchObject({ isLoaded: false, failed: true });
    await press(() => tab.last().reload());
    await settle();
    expect(server.current.calls).toHaveLength(2);
    expect(tab.last()).toMatchObject({ isLoaded: true, failed: false });
    expect(mark(tab.last())).toBe("one");
  });

  it("failed is false again as soon as the reload starts, before it answers", async () => {
    server.current.reply(refusal(500, "unavailable"));
    const held = server.current.hold();
    const tab = await mountHook(makeContext().value, hook);
    expect(tab.last().failed).toBe(true);
    await press(() => tab.last().reload());
    await settle();
    expect(tab.last()).toMatchObject({ isLoaded: false, failed: false });
    held.resolve(good("one"));
    await settle();
    expect(mark(tab.last())).toBe("one");
  });

  it("reload() after a success keeps the old data shown until the new arrives, then swaps it in one render", async () => {
    server.current.reply(good("one"));
    const held = server.current.hold();
    const tab = await mountHook(makeContext().value, hook);
    expect(mark(tab.last())).toBe("one");
    const before = tab.results.length;
    await press(() => tab.last().reload());
    await settle();
    expect(tab.last()).toMatchObject({ isLoaded: true, failed: false });
    expect(mark(tab.last())).toBe("one");
    held.resolve(good("two"));
    await settle();
    expect(mark(tab.last())).toBe("two");
    const marks = tab.results.slice(before).map((shown) => mark(shown));
    expect(marks.every((tag) => tag === "one" || tag === "two")).toBe(true);
    expect(tab.results.slice(before).every((shown) => shown.isLoaded && !shown.failed)).toBe(true);
    expect(marks.indexOf("two")).toBe(marks.lastIndexOf("one") + 1);
  });

  it("a failed reload keeps the old data and sets failed; a later reload clears it", async () => {
    server.current.reply(good("one"), refusal(500, "unavailable"), good("two"));
    const tab = await mountHook(makeContext().value, hook);
    await press(() => tab.last().reload());
    await settle();
    expect(tab.last()).toMatchObject({ isLoaded: true, failed: true });
    expect(mark(tab.last())).toBe("one");
    await press(() => tab.last().reload());
    await settle();
    expect(tab.last()).toMatchObject({ isLoaded: true, failed: false });
    expect(mark(tab.last())).toBe("two");
  });

  it("reload() while the first load is in flight sends no second request", async () => {
    const held = server.current.hold();
    const tab = await mountHook(makeContext().value, hook);
    await press(() => tab.last().reload(), () => tab.last().reload());
    await settle();
    expect(server.current.calls).toHaveLength(1);
    held.resolve(good("one"));
    await settle();
    expect(mark(tab.last())).toBe("one");
    expect(server.current.calls).toHaveLength(1);
  });

  it("reload() while a reload is in flight sends no second request", async () => {
    server.current.reply(good("one"));
    const held = server.current.hold();
    const tab = await mountHook(makeContext().value, hook);
    await press(() => tab.last().reload());
    await settle();
    await press(() => tab.last().reload(), () => tab.last().reload());
    await settle();
    expect(server.current.calls).toHaveLength(2);
    held.resolve(good("two"));
    await settle();
    expect(server.current.calls).toHaveLength(2);
    expect(mark(tab.last())).toBe("two");
  });

  it("reload() when signed out sends nothing", async () => {
    const tab = await mountHook(signedOutContext().value, hook);
    await press(() => tab.last().reload());
    await settle();
    expect(server.current.calls).toHaveLength(0);
    expect(tab.last()).toMatchObject({ failed: false });
  });

  it("reload() after the tab went signed out sends nothing", async () => {
    server.current.reply(good("one"));
    const tab = await mountHook(makeContext().value, hook);
    const { reload } = tab.last();
    await tab.setContext(signedOutContext().value);
    await press(reload);
    await settle();
    expect(server.current.calls).toHaveLength(1);
  });

  it("reload is the same function object across renders, loads and identity changes", async () => {
    const ctx = makeContext();
    server.current.reply(good("one"), good("two", "user_b"));
    const tab = await mountHook(ctx.value, hook);
    await tab.setContext({ ...ctx.value });
    await tab.setContext(signedInAs("user_b", SID_2, { getToken: ctx.getToken }));
    await tab.setContext(signedOutContext().value);
    const reloads = new Set(tab.results.map((shown) => shown.reload));
    expect(reloads.size).toBe(1);
    expect(tab.results.length).toBeGreaterThan(3);
  });

  it("an identity change during a reload shows nothing of the earlier identity and leaves failed false", async () => {
    const ctx = makeContext();
    server.current.reply(good("A-DATA"));
    const reloadA = server.current.hold();
    const forB = server.current.hold();
    const tab = await mountHook(ctx.value, hook);
    await press(() => tab.last().reload());
    await settle();
    const before = tab.results.length;
    await tab.setContext(signedInAs("user_b", SID_2, { getToken: ctx.getToken }));
    expect(tab.last()).toMatchObject({ isLoaded: false, failed: false });
    expect(mark(tab.last())).toBeUndefined();
    reloadA.resolve(good("A-LATE"));
    await settle();
    expect(tab.last()).toMatchObject({ isLoaded: false, failed: false });
    expect(mark(tab.last())).toBeUndefined();
    forB.resolve(good("B-DATA", "user_b"));
    await settle();
    expect(mark(tab.last())).toBe("B-DATA");
    for (const shown of tab.results.slice(before)) {
      expect(["A-DATA", "A-LATE"]).not.toContain(mark(shown));
    }
  });

  it("a reload that fails after an identity change does not set failed for the new identity", async () => {
    const ctx = makeContext();
    server.current.reply(good("A-DATA"));
    const reloadA = server.current.hold();
    const forB = server.current.hold();
    const tab = await mountHook(ctx.value, hook);
    await press(() => tab.last().reload());
    await settle();
    await tab.setContext(signedInAs("user_b", SID_2, { getToken: ctx.getToken }));
    reloadA.resolve(refusal(500, "unavailable"));
    await settle();
    expect(tab.last()).toMatchObject({ isLoaded: false, failed: false });
    forB.resolve(good("B-DATA", "user_b"));
    await settle();
    expect(tab.last()).toMatchObject({ isLoaded: true, failed: false });
  });

  it("an identity change clears failed", async () => {
    const ctx = makeContext();
    server.current.reply(refusal(500, "unavailable"));
    server.current.hold();
    const tab = await mountHook(ctx.value, hook);
    expect(tab.last().failed).toBe(true);
    await tab.setContext(signedInAs("user_a", SID_2, { getToken: ctx.getToken }));
    expect(tab.last()).toMatchObject({ isLoaded: false, failed: false });
  });

  it("a session change makes a reload start for the new session, not the old one", async () => {
    const ctx = makeContext();
    server.current.reply(good("one"), good("two"));
    const tab = await mountHook(ctx.value, hook);
    await tab.setContext(signedInAs("user_a", SID_2, { getToken: ctx.getToken }));
    expect(server.current.calls).toHaveLength(2);
    expect(mark(tab.last())).toBe("two");
    expect(SID_1).not.toBe(SID_2);
  });
});

/** Calls reload (or any handler) as a click would: inside act. Several calls in one act model a double click. */
async function press(...calls: (() => void)[]): Promise<void> {
  await act(async () => {
    for (const call of calls) call();
  });
}
