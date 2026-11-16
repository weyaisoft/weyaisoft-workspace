// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0022 REQ-0024 REQ-0068 TST-0016
// Shared support for the server API tests: the events an operation added, without the writer's own fields, and a
// storage double that records each call the server API makes. Rows are seeded with the revocation tests' helpers.
// Nothing here makes or prints a token, a nonce or a hash.

import type { AuthApiStorage } from "../../src/api/index.js";
import type { UserDoc } from "../../src/storage/index.js";
import type { MemoryAdapter } from "../../src/testing/index.js";

/** The events written after the first `from` rows, as {type, userId?, sessionId?, reason?}. */
export function eventsSince(adapter: MemoryAdapter, from: number): Record<string, unknown>[] {
  return adapter
    .dump("authEvents")
    .slice(from)
    .map(({ at, expiresAt, _id, _creationTime, ...event }) => {
      if (typeof at !== "number" || typeof expiresAt !== "number" || typeof _id !== "string" || typeof _creationTime !== "number") {
        throw new Error("test: an event row lacks the writer's own fields");
      }
      return event;
    });
}

/** One call the server API made on the storage double: the operation and its arguments. */
export interface DoubleCall {
  readonly operation: keyof AuthApiStorage;
  readonly args: readonly unknown[];
}

export const DOUBLE_USER: UserDoc = Object.freeze({
  _id: "users:double",
  _creationTime: 1,
  displayName: "Double User",
  avatarUrl: null,
  createdAt: 1,
  updatedAt: 2,
  publicMetadata: Object.freeze({ plan: "pro" }),
  privateMetadata: Object.freeze({ tier: "internal" }),
});

/** A storage double with every operation the server API calls; each records its call and answers a fixed outcome. */
export function storageDouble(): { storage: AuthApiStorage; calls: DoubleCall[] } {
  const calls: DoubleCall[] = [];
  const record = (operation: keyof AuthApiStorage, args: readonly unknown[]): void => {
    calls.push({ operation, args });
  };
  const storage: AuthApiStorage = {
    getUser: async (...args) => (record("getUser", args), DOUBLE_USER),
    listUsers: async (...args) => (record("listUsers", args), { users: [DOUBLE_USER], nextCursor: "next" }),
    banUser: async (...args) => (record("banUser", args), { outcome: "banned" }),
    unbanUser: async (...args) => (record("unbanUser", args), { outcome: "unbanned" }),
    revokeSession: async (...args) => (record("revokeSession", args), { outcome: "revoked" }),
    revokeAllSessions: async (...args) => (record("revokeAllSessions", args), { outcome: "revoked" }),
    setPublicMetadata: async (...args) => (record("setPublicMetadata", args), { outcome: "updated" }),
    setPrivateMetadata: async (...args) => (record("setPrivateMetadata", args), { outcome: "updated" }),
    deleteUserStart: async (...args) => (record("deleteUserStart", args), { outcome: "started" }),
    removeSecondFactor: async (...args) => (record("removeSecondFactor", args), { outcome: "removed" }),
    changeUsername: async (...args) => (record("changeUsername", args), { outcome: "set", username: args[1] }),
    // The organisation operations answer not_found or an empty page: these tests reach the user methods.
    createOrganization: async (...args) => (record("createOrganization", args), { outcome: "user_not_found" }),
    getOrganization: async (...args) => (record("getOrganization", args), { outcome: "not_found" }),
    listOrganizations: async (...args) => (record("listOrganizations", args), { organizations: [], nextCursor: null }),
    updateOrganization: async (...args) => (record("updateOrganization", args), { outcome: "not_found" }),
    deleteOrganization: async (...args) => (record("deleteOrganization", args), { outcome: "not_found" }),
    addMember: async (...args) => (record("addMember", args), { outcome: "not_found" }),
    setMemberRole: async (...args) => (record("setMemberRole", args), { outcome: "not_found" }),
    removeMember: async (...args) => (record("removeMember", args), { outcome: "not_found" }),
    listMembers: async (...args) => (record("listMembers", args), { outcome: "not_found" }),
    setOrganizationPublicMetadata: async (...args) => (record("setOrganizationPublicMetadata", args), { outcome: "not_found" }),
    setOrganizationPrivateMetadata: async (...args) => (record("setOrganizationPrivateMetadata", args), { outcome: "not_found" }),
    createInvitation: async (...args) => (record("createInvitation", args), { outcome: "not_found" }),
    revokeInvitation: async (...args) => (record("revokeInvitation", args), { outcome: "not_found" }),
  };
  return { storage, calls };
}
