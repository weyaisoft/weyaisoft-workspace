// TST-0220, the server API part (review 18 section 12 point 9; ARC-0140): AuthApiUser carries username, and setUsername
// lower-cases what it is given, applies the username rule's characters but not the reserved list, uses the self-service
// route's check-and-write operation with no bucket and no reverification, and records username_changed with no actor.

import { describe, expect, it } from "vitest";
import { createAuthApi } from "../../src/api/index.js";
import type { Storage } from "../../src/storage/index.js";
import { type MemoryAdapter, createMemoryAdapter } from "../../src/testing/index.js";
import { eventsSince, storageDouble } from "./support.js";

/** A user with an email account (or a GitHub one only), made in one operation; returns the id. */
async function addUser(adapter: MemoryAdapter, label: string, email: boolean): Promise<string> {
  return adapter.transact(async (tx) => {
    const now = tx.now();
    const userId = await tx.insert("users", { displayName: label, avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
    const address = `${label}@example.test`;
    await tx.insert(
      "accounts",
      email
        ? { userId, provider: "email", providerUserId: address, login: address, linkedAt: now, email: address, emailVerified: true, emailLower: address }
        : { userId, provider: "github", providerUserId: `gh-${label}`, login: label, linkedAt: now },
    );
    return userId;
  });
}

const usernameOf = (adapter: MemoryAdapter, userId: string) => adapter.dump("users").find((row) => row._id === userId)?.username;

describe("TST-0220: the server API's setUsername", () => {
  it("lower-cases a name, sets it with no reverification even when the reserved list would refuse it, and records username_changed with no actor", async () => {
    const adapter = createMemoryAdapter();
    const api = createAuthApi(adapter as unknown as Storage);
    const ada = await addUser(adapter, "ada", true);
    const from = adapter.dump("authEvents").length;
    expect(await api.setUsername(ada, "Admin")).toEqual({ outcome: "set", username: "admin" });
    expect(usernameOf(adapter, ada)).toBe("admin");
    expect(eventsSince(adapter, from)).toEqual([{ type: "username_changed", userId: ada }]);
    expect(await api.setUsername(ada, "admin")).toEqual({ outcome: "unchanged", username: "admin" });
    expect(await api.setUsername(ada, "ada.l")).toEqual({ outcome: "changed", username: "ada.l" });
    expect((await api.getUser(ada))?.username).toBe("ada.l");
    expect(await api.setUsername(ada, null)).toEqual({ outcome: "removed", username: null });
    expect(await api.setUsername(ada, null)).toEqual({ outcome: "unchanged", username: null });
    expect((await api.getUser(ada))?.username).toBeNull();
    expect(eventsSince(adapter, from).map((event) => [event.type, event.actorUserId])).toEqual([
      ["username_changed", undefined],
      ["username_changed", undefined],
      ["username_changed", undefined],
    ]);
  });

  it("refuses a taken name, a user with no email account and a missing user, writing nothing", async () => {
    const adapter = createMemoryAdapter();
    const api = createAuthApi(adapter as unknown as Storage);
    const ada = await addUser(adapter, "ada", true);
    const bob = await addUser(adapter, "bob", true);
    const octo = await addUser(adapter, "octo", false);
    await api.setUsername(ada, "ada");
    const before = JSON.stringify([adapter.dump("users"), adapter.dump("authEvents")]);
    expect(await api.setUsername(bob, "ADA")).toEqual({ outcome: "taken" });
    expect(await api.setUsername(octo, "octo")).toEqual({ outcome: "no_email_account" });
    expect(await api.setUsername("users:missing", "nobody")).toEqual({ outcome: "not_found" });
    expect(JSON.stringify([adapter.dump("users"), adapter.dump("authEvents")])).toBe(before);
  });

  it("answers a name that fails the rule as invalid without a storage call, takes no bucket, and refuses a username of the wrong type", async () => {
    const { storage, calls } = storageDouble();
    const api = createAuthApi(storage);
    for (const bad of ["ab", "ada@example.test", "12345", "a..b", "-ada", " ada", "x".repeat(31), "Kelvin"]) expect(await api.setUsername("u1", bad)).toEqual({ outcome: "invalid" });
    expect(calls).toEqual([]);
    expect(await api.setUsername("u1", "Ada.L")).toEqual({ outcome: "set", username: "ada.l" });
    // One operation and nothing else: no bucket is hit.
    expect(calls).toEqual([{ operation: "changeUsername", args: [{ userId: "u1", actorUserId: null }, "ada.l"] }]);
    await expect(api.setUsername("u1", 7 as unknown as string)).rejects.toThrow(TypeError);
  });
});
