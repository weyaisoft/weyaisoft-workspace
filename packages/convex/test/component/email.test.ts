// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0085 REQ-0095 ARC-0044 TST-0086
// TST-0086, the Convex component's half: the schema gains the email fields as optional fields only, an account row
// written without them is accepted and reads emailVerified false, and a sign-in through the component writes them
// with the lowercase forms beside login and email. Each case runs on a fresh convex-test deployment.

import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../../src/component/schema.js";
import { createComponentAdapter, type ComponentAdapter } from "./harness.js";
import { hashOf, newProfile, randomNonce, randomSessionId, subjectOf } from "./helpers.js";

// oxlint-disable-next-line typescript/no-explicit-any
type Any = any;

afterEach(() => {
  vi.useRealTimers();
});

async function signIn(adapter: ComponentAdapter, profile: Parameters<ComponentAdapter["completeSignIn"]>[0]) {
  const result = await adapter.completeSignIn(profile, await subjectOf(profile), "component-agent", null, randomSessionId(), await hashOf(randomNonce()));
  if (result.outcome !== "signed_in") throw new Error(`sign-in gave ${result.outcome}`);
  return result.userId;
}

/** A table's fields as the schema exports them, with each one's validator type and whether it is optional. */
function fieldsOf(table: string): Record<string, { readonly type: string; readonly optional: boolean }> {
  const shape = (schema as Any).tables[table].export();
  return Object.fromEntries(
    Object.entries(shape.documentType.value as Record<string, { optional: boolean; fieldType: { type: string } }>).map(([name, field]) => [
      name,
      { type: field.fieldType.type, optional: field.optional },
    ]),
  );
}

/** A table's index names as the schema exports them. */
function indexesOf(table: string): string[] {
  return ((schema as Any).tables[table].export().indexes as { indexDescriptor: string }[]).map((index) => index.indexDescriptor);
}

describe("TST-0086: the email fields in the Convex component (REQ-0095, ARC-0044)", () => {
  it("has the email fields as optional fields of core's record shapes, with the search's indexes over the lowercase forms", () => {
    const users = fieldsOf("users");
    const accounts = fieldsOf("accounts");
    expect(users["email"]).toEqual({ type: "string", optional: true });
    expect(accounts["email"]).toEqual({ type: "string", optional: true });
    expect(accounts["emailVerified"]).toEqual({ type: "boolean", optional: true });
    expect(accounts["loginLower"]).toEqual({ type: "string", optional: true });
    expect(accounts["emailLower"]).toEqual({ type: "string", optional: true });
    // The fields that were there before stay required.
    expect(accounts["login"]).toEqual({ type: "string", optional: false });
    expect(users["displayName"]).toEqual({ type: "string", optional: false });
    expect(indexesOf("accounts")).toContain("by_loginLower");
    expect(indexesOf("accounts")).toContain("by_emailLower");
  });

  it("accepts an old account row without the fields, reads its emailVerified as false, and writes loginLower at its next sign-in", async () => {
    const adapter = createComponentAdapter();
    const profile = { ...newProfile("old"), login: "Old-Login" };
    const now = adapter.clock.now();
    await adapter.inComponent(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
        createdAt: now,
        updatedAt: now,
        publicMetadata: {},
        privateMetadata: {},
      });
      await ctx.db.insert("accounts", { userId, provider: profile.provider, providerUserId: profile.providerUserId, login: profile.login, linkedAt: now });
    });
    const [old] = await adapter.dump("accounts");
    expect(old).not.toHaveProperty("emailVerified");
    expect(old?.["emailVerified"] === true).toBe(false);
    expect(old).not.toHaveProperty("loginLower");

    await signIn(adapter, profile);
    const [after] = await adapter.dump("accounts");
    expect(after).toMatchObject({ _id: old?.["_id"], login: "Old-Login", loginLower: "old-login", emailVerified: false });
    expect(after).not.toHaveProperty("email");
  });

  it("writes email, emailVerified and the lowercase forms on a sign-in, and keeps two accounts with one verified email as two users", async () => {
    const adapter = createComponentAdapter();
    const first = await signIn(adapter, { ...newProfile("a"), login: "Ada-L", email: "Same@Example.com", emailVerified: true });
    const second = await signIn(adapter, { ...newProfile("b"), provider: "other", email: "Same@Example.com", emailVerified: true });
    expect(first).not.toBe(second);
    const accounts = await adapter.dump("accounts");
    expect(accounts).toHaveLength(2);
    expect(accounts[0]).toMatchObject({ login: "Ada-L", loginLower: "ada-l", email: "Same@Example.com", emailLower: "same@example.com", emailVerified: true });
    expect(accounts[1]).toMatchObject({ email: "Same@Example.com", emailLower: "same@example.com", emailVerified: true });
    expect((await adapter.dump("users")).map((user) => user["email"])).toEqual(["Same@Example.com", "Same@Example.com"]);
  });

  it("refuses a profile carrying a lowercase form, so neither is taken from outside", async () => {
    const adapter = createComponentAdapter();
    const profile = { ...newProfile("c"), loginLower: "someone-else" } as Any;
    await expect(adapter.completeSignIn(profile, await subjectOf(profile), "component-agent", null, randomSessionId(), await hashOf(randomNonce()))).rejects.toThrow();
    expect(await adapter.dump("accounts")).toEqual([]);
  });
});
