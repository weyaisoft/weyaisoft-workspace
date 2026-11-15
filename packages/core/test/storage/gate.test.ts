// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 TST-0039
// TST-0039: the gate of the contract suite. A case runs as soon as the operations it calls are built, not when a whole
// family is. Here the registry is half built: in each family some operations are real and one is still a stub, the
// way the repository stands when a task builds exactly the operations it names. Every flow file the registry imports
// is mocked in this file, so the test does not change when a flow task replaces a stub.

import { describe, expect, it, vi } from "vitest";
import { OPERATION_NAMES, flows, isNotBuilt, isOperationBuilt } from "../../src/storage/index.js";
import { createMemoryAdapter, runStorageContract, type ContractTestApi } from "../../src/testing/index.js";

vi.mock("../../src/storage/flows/audit.js", async () => {
  const { notBuilt } = await import("../../src/storage/flows/not-built.js");
  return { recordEvent: async () => ({ outcome: "recorded" }), sweepAuthEvents: notBuilt("sweepAuthEvents") };
});
vi.mock("../../src/storage/flows/ratelimit.js", async () => {
  const { notBuilt } = await import("../../src/storage/flows/not-built.js");
  return { hitRateLimit: async () => ({ outcome: "allowed", count: 1 }), sweepRateLimits: notBuilt("sweepRateLimits") };
});
vi.mock("../../src/storage/flows/signin.js", () => ({ completeSignIn: async () => ({ outcome: "user_refused" }) }));
vi.mock("../../src/storage/flows/session.js", async () => {
  const { notBuilt } = await import("../../src/storage/flows/not-built.js");
  return {
    exchangeRefresh: async () => ({ outcome: "invalid_refresh" }),
    signOut: async () => ({ outcome: "no_match" }),
    checkSession: async () => ({ outcome: "not_live" }),
    listSessions: notBuilt("listSessions"),
  };
});
// The four other flow files are mocked as well, so no assertion below depends on what a later task has built there.
vi.mock("../../src/storage/flows/reverify.js", async () => {
  const { notBuilt } = await import("../../src/storage/flows/not-built.js");
  return {
    reverify: async () => ({ outcome: "refused" }),
    reverifyStart: notBuilt("reverifyStart"),
    reverifyWithPasskey: async () => ({ outcome: "refused" }),
    reverifyWithPassword: async () => ({ outcome: "refused" }),
    reverifyWithCode: async () => ({ outcome: "refused" }),
    reverifyWithSecondFactor: async () => ({ outcome: "refused" }),
  };
});
vi.mock("../../src/storage/flows/revoke.js", () => ({
  revokeSession: async () => ({ outcome: "not_found" }),
  revokeAllSessions: async () => ({ outcome: "not_found" }),
  deleteUserStart: async () => ({ outcome: "not_found" }),
  cleanupBatch: async () => ({ outcome: "done", deleted: 0 }),
}));
vi.mock("../../src/storage/flows/purge.js", () => ({ sweepSessions: async () => ({ outcome: "swept", deleted: 0, more: false }) }));
vi.mock("../../src/storage/flows/admin.js", () => ({
  banUser: async () => ({ outcome: "not_found" }),
  unbanUser: async () => ({ outcome: "not_found" }),
  setPublicMetadata: async () => ({ outcome: "not_found" }),
  setPrivateMetadata: async () => ({ outcome: "not_found" }),
  getUser: async () => null,
  listUsers: async () => ({ users: [], nextCursor: null }),
  getSelf: async () => ({ outcome: "not_live" }),
  adminListUsers: async () => ({ outcome: "page", users: [], nextCursor: null }),
  adminGetUser: async () => null,
  adminListSessions: async () => null,
  adminListEvents: async () => ({ outcome: "page", events: [], users: [], nextCursor: null }),
}));

// The operations that are still stubs in this test's registry: every other operation is built.
const STUBS = ["sweepAuthEvents", "sweepRateLimits", "listSessions", "reverifyStart"] as const;

/** Registers every case without running one, and says which went to `it` and which to `it.skip`. */
function register(): { ran: string[]; skipped: string[]; pending: readonly string[] } {
  const ran: string[] = [];
  const skipped: string[] = [];
  const it = Object.assign((name: string) => void ran.push(name), { skip: (name: string) => void skipped.push(name) });
  const api: ContractTestApi = { describe: (_name, body) => body(), it };
  const { pending } = runStorageContract((options) => createMemoryAdapter(options), api);
  return { ran, skipped, pending };
}

describe("contract suite gate", () => {
  it("has the registry half built, as these tests assume", () => {
    // All eight flow files are mocked above, so this holds whatever the real files contain.
    for (const name of OPERATION_NAMES) {
      expect([name, isOperationBuilt(name)]).toEqual([name, !(STUBS as readonly string[]).includes(name)]);
    }
    expect(isNotBuilt(flows.listSessions)).toBe(true);
    expect(isNotBuilt(flows.exchangeRefresh)).toBe(false);
  });

  it("runs a case that calls only built operations and holds back one that calls a stub", () => {
    const { ran, skipped } = register();
    // One operation built and a sibling in the same family still a stub: the case for the built one runs.
    expect(ran).toContain("recordEvent: returns an outcome and is not a stub");
    expect(ran).toContain("hitRateLimit: returns an outcome and is not a stub");
    expect(skipped).toContain("sweepAuthEvents: returns an outcome and is not a stub");
    expect(skipped).toContain("sweepRateLimits: returns an outcome and is not a stub");
    expect(skipped).toContain("listSessions: returns an outcome and is not a stub");
  });

  it("switches on the concurrent-exchange and reuse cases without listSessions", () => {
    const { ran, skipped } = register();
    for (const name of [
      "two exchanges of one token started together give one rotation and one grace or reuse outcome",
      "a reuse outcome is returned, not thrown, and its revocation commits",
      "sign-in keeps one user and one account for one provider account",
    ]) {
      expect(ran).toContain(name);
      expect(skipped).not.toContain(name);
    }
  });

  it("holds back a case that calls an operation still a stub, and lists it as pending", () => {
    // reverifyStart is a stub in the mock above and reverify, in the same file, is built.
    const { ran, skipped, pending } = register();
    expect(skipped).toContain("reverifyStart: returns an outcome and is not a stub");
    expect(ran).not.toContain("reverifyStart: returns an outcome and is not a stub");
    expect(ran).toContain("reverify: returns an outcome and is not a stub");
    expect([...pending].sort()).toEqual([...skipped].sort());
  });
});
