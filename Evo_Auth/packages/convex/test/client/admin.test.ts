// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0100 REQ-0101 TST-0090
// TST-0090 on the app side: the storage adapter the HTTP actions build sends the admin's id as actorUserId on the five
// admin writes and runs the four admin reads as the component's queries, while the server API's operations, built from
// the same binding, never send an actorUserId whatever they are given.

import { describe, expect, it } from "vitest";
import { createAuthApi } from "../../src/client/index.js";
import { bindComponent, serverOperations, storageSettings } from "../../src/client/component.js";
import { createStorageAdapter } from "../../src/client/storage-adapter.js";
import { components } from "./app/_generated/api.js";
import { createFakeGithub } from "./fake-github.js";
import { makeConfig, type Any } from "./support.js";

const config = makeConfig(createFakeGithub(), "proxy");

function recording() {
  const sent: { kind: "query" | "mutation"; args: Record<string, unknown> }[] = [];
  const ctx = {
    runQuery: async (_fn: unknown, args: Record<string, unknown>) => {
      sent.push({ kind: "query", args });
      return null;
    },
    runMutation: async (_fn: unknown, args: Record<string, unknown>) => {
      sent.push({ kind: "mutation", args });
      return null;
    },
  };
  const binding = bindComponent(ctx, storageSettings(config), {}, "test");
  return {
    sent,
    adapter: createStorageAdapter(components.evoauth, binding) as Any,
    server: serverOperations(components.evoauth, binding) as Any,
    api: createAuthApi(components.evoauth, { config })(ctx) as Any,
  };
}

const own = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([key]) => key !== "settings" && key !== "hooks"));

describe("the admin operations from the app to the component", () => {
  it("sends actorUserId on each admin write through the storage adapter, and leaves it out when none is given", async () => {
    const { sent, adapter } = recording();
    await adapter.banUser("u1", "admin1");
    await adapter.unbanUser("u1", "admin1");
    await adapter.deleteUserStart("u1", "admin1");
    await adapter.revokeSession("s1", "admin", "admin1");
    await adapter.revokeAllSessions("u1", "admin1");
    await adapter.banUser("u1");
    expect(sent.map((call) => own(call.args))).toEqual([
      { userId: "u1", actorUserId: "admin1" },
      { userId: "u1", actorUserId: "admin1" },
      { userId: "u1", actorUserId: "admin1" },
      { sessionId: "s1", reason: "admin", actorUserId: "admin1" },
      { userId: "u1", actorUserId: "admin1" },
      { userId: "u1" },
    ]);
    expect(sent.every((call) => call.kind === "mutation")).toBe(true);
  });

  it("sends the admin's username clear as changeUsername with the admin as actor, and the server API's setUsername with none", async () => {
    const { sent, adapter, api } = recording();
    await adapter.changeUsername({ userId: "u1", actorUserId: "admin1", extra: 1 }, null);
    await adapter.changeUsername({ sessionId: "s1", maxAgeSeconds: 600, extra: 1 }, "ada");
    // The recording answers null, which setUsername cannot read; only what it sent matters here.
    await api.setUsername("u1", "Ada").catch(() => undefined);
    expect(sent.map((call) => [call.kind, own(call.args)])).toEqual([
      ["mutation", { changer: { userId: "u1", actorUserId: "admin1" }, username: null }],
      ["mutation", { changer: { sessionId: "s1", maxAgeSeconds: 600 }, username: "ada" }],
      ["mutation", { changer: { userId: "u1", actorUserId: null }, username: "ada" }],
    ]);
  });

  it("runs the four admin reads as queries with exactly their arguments", async () => {
    const { sent, adapter } = recording();
    await adapter.adminListUsers({ search: { by: "id", text: "x" }, banned: true, cursor: null, extra: 1 });
    await adapter.adminListUsers({ search: { by: "login", text: "Some-Login" }, banned: false, cursor: null });
    await adapter.adminListUsers({ search: { by: "email", text: "Some@Example.com" }, banned: false, cursor: null });
    await adapter.adminListUsers({ search: { by: "username", text: "Some.Name" }, banned: false, cursor: null });
    await adapter.adminGetUser("u1");
    await adapter.adminListSessions("u1");
    await adapter.adminListEvents({ userId: null, cursor: "events.abc", extra: 1 });
    expect(sent).toEqual([
      { kind: "query", args: { search: { by: "id", text: "x" }, banned: true, cursor: null } },
      // The text goes as given: the flow puts it in the lowercase form, inside the component.
      { kind: "query", args: { search: { by: "login", text: "Some-Login" }, banned: false, cursor: null } },
      { kind: "query", args: { search: { by: "email", text: "Some@Example.com" }, banned: false, cursor: null } },
      { kind: "query", args: { search: { by: "username", text: "Some.Name" }, banned: false, cursor: null } },
      { kind: "query", args: { userId: "u1" } },
      { kind: "query", args: { userId: "u1" } },
      { kind: "query", args: { userId: null, cursor: "events.abc" } },
    ]);
  });

  it("never sends an actorUserId from the server API, even when a caller passes one", async () => {
    const { sent, server, api } = recording();
    await server.banUser("u1", "admin1");
    await server.unbanUser("u1", "admin1");
    await server.deleteUserStart("u1", "admin1");
    await server.revokeSession("s1", "admin", "admin1");
    await server.revokeAllSessions("u1", "admin1");
    await api.banUser("u1", "admin1");
    await api.revokeSession("s1", "admin1");
    expect(sent).toHaveLength(7);
    for (const call of sent) expect(Object.keys(call.args)).not.toContain("actorUserId");
  });
});
