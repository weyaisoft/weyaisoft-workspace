// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0051 REQ-0072 TST-0049
// What the component's functions return or throw comes back unchanged. The real component never returns null or an
// outcome core does not name, so these cases bind a fake ctx whose runQuery and runMutation answer with a sentinel:
// every storage-adapter operation, every operation the server API is built from and each server API method that
// returns its operation's outcome hands back that same value, and a rejection arrives as the same error object.

import { describe, expect, it } from "vitest";
import { createAuthApi } from "../../src/client/index.js";
import { bindComponent, serverOperations, storageSettings } from "../../src/client/component.js";
import { createStorageAdapter } from "../../src/client/storage-adapter.js";
import { components } from "./app/_generated/api.js";
import { createFakeGithub } from "./fake-github.js";
import { makeConfig, type Any } from "./support.js";

const config = makeConfig(createFakeGithub(), "proxy");
const candidate = { generation: 0, nonceHash: "nonce-hash" } as Any;
const profile = { provider: "github", providerUserId: "1", login: "ada", displayName: "Ada", avatarUrl: null };

/** One call of every storage operation the adapter sends to the component. */
const STORAGE_CALLS: [string, (storage: Any) => Promise<unknown>][] = [
  ["completeSignIn", (s) => s.completeSignIn(profile, "subject", "agent", { sessionId: "s1", candidates: [candidate] }, "s2", "hash")],
  ["exchangeRefresh", (s) => s.exchangeRefresh("s1", [candidate], "hash")],
  ["signOut", (s) => s.signOut("s1", [candidate])],
  ["reverifyStart", (s) => s.reverifyStart("s1", [candidate])],
  ["reverify", (s) => s.reverify("s1", { provider: "github", providerUserId: "1" })],
  ["hitRateLimit", (s) => s.hitRateLimit("bucket:key", 5, 60)],
  ["hitRateLimit peek", (s) => s.hitRateLimit("bucket:key", 5, 60, true)],
  ["recordEvent", (s) => s.recordEvent({ type: "redirect_fallback" })],
  ["getSelf", (s) => s.getSelf("s1")],
  ["listSessions", (s) => s.listSessions("s1")],
  ["checkSession", (s) => s.checkSession("s1")],
  ["adminListUsers", (s) => s.adminListUsers({ search: null, banned: false, cursor: null })],
  ["adminGetUser", (s) => s.adminGetUser("u1")],
  ["adminListSessions", (s) => s.adminListSessions("u1")],
  ["adminListEvents", (s) => s.adminListEvents({ userId: null, cursor: null })],
  ["banUser with an actor", (s) => s.banUser("u1", "u9")],
  ["revokeSession with an actor", (s) => s.revokeSession("s1", "admin", "u9")],
];

/** One call of each of the nine operations the server API is built from. */
const SERVER_CALLS: [string, (storage: Any) => Promise<unknown>][] = [
  ["getUser", (s) => s.getUser("u1")],
  ["listUsers", (s) => s.listUsers(null, 10)],
  ["banUser", (s) => s.banUser("u1")],
  ["unbanUser", (s) => s.unbanUser("u1")],
  ["revokeSession", (s) => s.revokeSession("s1", "admin")],
  ["revokeAllSessions", (s) => s.revokeAllSessions("u1")],
  ["setPublicMetadata", (s) => s.setPublicMetadata("u1", { plan: "pro" })],
  ["setPrivateMetadata", (s) => s.setPrivateMetadata("u1", { note: "x" })],
  ["deleteUserStart", (s) => s.deleteUserStart("u1")],
];

/** The server API methods that return their operation's outcome as it came. */
const API_CALLS: [string, (api: Any) => Promise<unknown>][] = [
  ["banUser", (a) => a.banUser("u1")],
  ["unbanUser", (a) => a.unbanUser("u1")],
  ["revokeSession", (a) => a.revokeSession("s1")],
  ["revokeAllSessions", (a) => a.revokeAllSessions("u1")],
  ["setPublicMetadata", (a) => a.setPublicMetadata("u1", { plan: "pro" })],
  ["setPrivateMetadata", (a) => a.setPrivateMetadata("u1", { note: "x" })],
  ["deleteUser", (a) => a.deleteUser("u1")],
];

function answering(answer: () => Promise<unknown>) {
  return { runQuery: answer, runMutation: answer };
}

function targets(ctx: ReturnType<typeof answering>) {
  const binding = bindComponent(ctx, storageSettings(config), {}, "test");
  return {
    adapter: createStorageAdapter(components.evoauth, binding),
    server: serverOperations(components.evoauth, binding),
    api: createAuthApi(components.evoauth, { config })(ctx),
  };
}

describe("outcomes and errors from the component", () => {
  for (const [label, sentinel] of [
    ["null", null],
    ["an object with an outcome core does not name", { outcome: "not_an_outcome_core_names", extra: 1 }],
  ] as const) {
    it(`hand back ${label} unchanged from every operation`, async () => {
      const { adapter, server, api } = targets(answering(() => Promise.resolve(sentinel)));
      for (const [, call] of [...STORAGE_CALLS, ...SERVER_CALLS]) expect(await call(adapter)).toBe(sentinel);
      for (const [, call] of SERVER_CALLS) expect(await call(server)).toBe(sentinel);
      for (const [, call] of API_CALLS) expect(await call(api)).toBe(sentinel);
    });
  }

  it("pass a rejection through as the same error object from every operation", async () => {
    const error = new Error("the component refused");
    const { adapter, server, api } = targets(answering(() => Promise.reject(error)));
    for (const [, call] of [...STORAGE_CALLS, ...SERVER_CALLS]) await expect(call(adapter)).rejects.toBe(error);
    for (const [, call] of SERVER_CALLS) await expect(call(server)).rejects.toBe(error);
    for (const [, call] of [...API_CALLS, ["getUser", (a: Any) => a.getUser("u1")] as const]) await expect(call(api)).rejects.toBe(error);
  });
});
