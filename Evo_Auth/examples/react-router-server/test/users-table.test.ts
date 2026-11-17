// SPDX-License-Identifier: MIT
// The app's users table (TST-0119's table part): the row with the highest updatedAt wins, so an older delivery that
// arrives late changes nothing, and user.deleted removes the row. Each test has its own file in a fresh scratch folder.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuthApiUser, UserChangeEvent } from "@evo-auth/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openUsersTable, type UsersTable } from "../app/lib/users-table.js";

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
