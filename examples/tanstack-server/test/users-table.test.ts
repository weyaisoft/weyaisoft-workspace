// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079 TST-0119
// The app's users table (TST-0119's table part): the row with the highest updatedAt wins, so an older delivery that
// arrives late changes nothing, and user.deleted removes the row. Each test has its own file in a fresh scratch folder.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuthApiUser, UserChangeEvent } from "@evo-auth/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openUsersTable, type UsersTable } from "../src/lib/users-table.js";

const T = 1_794_000_000_000;

function user(overrides: Partial<AuthApiUser> = {}): AuthApiUser {
  return {
    id: "users:1",
    displayName: "Ada Lovelace",
    avatarUrl: null,
    createdAt: T,
    updatedAt: T,
    publicMetadata: {},
    privateMetadata: {},
    email: "ada@example.com",
    username: null,
    ...overrides,
  };
}

const updated = (fields: Partial<AuthApiUser>): UserChangeEvent => ({ type: "user.updated", timestamp: T, data: { user: user(fields) } });

describe("the users table", () => {
  let scratch: string;
  let table: UsersTable;

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "evo-auth-example-users-"));
    table = openUsersTable(join(scratch, "app.sqlite"));
  });

  afterEach(() => {
    table.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it("keeps the row with the highest updatedAt when an older delivery arrives late", () => {
    expect(table.apply("msg_2", updated({ displayName: "Ada King", bannedAt: T + 2_000, updatedAt: T + 2_000 }), T + 3_000)).toBe("changed");
    expect(table.apply("msg_1", updated({ displayName: "Ada Lovelace", updatedAt: T + 1_000 }), T + 4_000)).toBe("unchanged");

    expect(table.list()).toEqual([
      { id: "users:1", displayName: "Ada King", email: "ada@example.com", avatarUrl: null, bannedAt: T + 2_000, updatedAt: T + 2_000 },
    ]);
    expect(table.lastDelivery()).toEqual({ type: "user.updated", userId: "users:1", receivedAt: T + 4_000, changed: false });
  });

  it("removes the row on user.deleted", () => {
    table.apply("msg_1", { type: "user.created", timestamp: T, data: { user: user() } }, T);
    table.apply("msg_2", { type: "user.created", timestamp: T, data: { user: user({ id: "users:2", displayName: "Grace Hopper" }) } }, T);

    expect(table.apply("msg_3", { type: "user.deleted", timestamp: T + 1_000, data: { id: "users:1" } }, T + 1_000)).toBe("changed");
    expect(table.list().map((row) => row.id)).toEqual(["users:2"]);
    expect(table.lastDelivery()).toEqual({ type: "user.deleted", userId: "users:1", receivedAt: T + 1_000, changed: true });
  });
});
