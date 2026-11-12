// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 TST-0039
// TST-0039: the adapter running a registry function. The audit family is replaced here by two small flows so the
// test shows that the adapter hands a flow its transaction, settings and arguments, that the operation's own time is
// the adapter's clock, and that a throw discards the flow's writes, without waiting for the real audit task.

import { describe, expect, it, vi } from "vitest";
import { flows } from "../../src/storage/index.js";
import { createMemoryAdapter } from "../../src/testing/index.js";

vi.mock("../../src/storage/flows/audit.js", async () => {
  const { notBuilt } = await import("../../src/storage/flows/not-built.js");
  return {
    sweepAuthEvents: notBuilt("sweepAuthEvents"),
    recordEvent: async (
      tx: import("../../src/storage/index.js").Transaction,
      event: import("../../src/storage/index.js").AuthEventInput,
    ) => {
      const at = tx.now();
      await tx.insert("authEvents", { ...event, at, expiresAt: at + tx.settings.authEventsRetentionSeconds * 1_000 });
      if (event.reason === "sign_failed") throw new Error("the flow fails after its write");
      return { outcome: "recorded" } as const;
    },
  };
});

describe("adapter running a flow", () => {
  it("runs the registry function with the adapter's clock and settings, and commits its writes", async () => {
    const adapter = createMemoryAdapter({ settings: { authEventsRetentionSeconds: 100 } });
    adapter.clock.set(5_000);
    expect(await adapter.recordEvent({ type: "redirect_fallback" })).toEqual({ outcome: "recorded" });
    const [event] = adapter.dump("authEvents");
    expect([event?.type, event?.at, event?.expiresAt]).toEqual(["redirect_fallback", 5_000, 105_000]);
  });

  it("discards the writes of a flow that throws, and the next operation still runs", async () => {
    const adapter = createMemoryAdapter();
    // The storage operation takes only redirect_fallback, so the failing event goes through transact, as a flow runs.
    await expect(adapter.transact((tx) => flows.recordEvent(tx, { type: "session_revoked", reason: "sign_failed" }))).rejects.toThrow(/after its write/);
    expect(adapter.dump("authEvents")).toEqual([]);
    await adapter.recordEvent({ type: "redirect_fallback" });
    expect(adapter.dump("authEvents")).toHaveLength(1);
  });

  it("runs operations started together one after the other", async () => {
    const adapter = createMemoryAdapter();
    await Promise.all(Array.from({ length: 10 }, () => adapter.recordEvent({ type: "redirect_fallback" })));
    expect(adapter.dump("authEvents").map((row) => row._id)).toEqual(Array.from({ length: 10 }, (_, i) => `authEvents:${i + 1}`));
  });
});
