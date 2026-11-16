// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118 (check): evo-auth-server check reports the database file's schema version beside the one this release
// reads, the runner lease, each webhook endpoint's URL and each secret the server needs, by name, and exits 0 for a
// good setup. A missing webhook secret, a bad URL, a missing secret and a file from another release are each named and
// exit 1. It reads only: the file is unchanged, no lease is taken, and no value of the environment is printed.
// TST-0129 (check): it prints the fingerprint of organizations.roles and names a role memberships hold that left the
// config.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { apple } from "@evo-auth/core";
import { memorySender } from "@evo-auth/core/testing";
import { SCHEMA_VERSION } from "../../src/storage/schema.js";
import { secondConnection } from "../storage/support.js";
import { liveProject, runWith, start } from "./support.js";

/** A version only a newer release would write. */
const NEWER = SCHEMA_VERSION + 1;

/**
 * The fingerprint of the default roles, worked out here from their canonical JSON written by hand: keys sorted at every
 * level, lists in their order, then SHA-256 in base64url.
 */
const DEFAULT_ROLES_FINGERPRINT = createHash("sha256")
  .update(
    '{"admin":{"label":"Admin","permissions":["org:profile:manage","org:profile:delete","org:memberships:read","org:memberships:manage","org:invitations:manage"]},' +
      '"member":{"label":"Member","permissions":["org:memberships:read"]}}',
  )
  .digest("base64url");

function setVersion(path: string, version: number): void {
  const database = new DatabaseSync(path);
  try {
    database.exec(`PRAGMA user_version = ${version}`);
  } finally {
    database.close();
  }
}

describe("evo-auth-server check", () => {
  it("reports a good setup and exits 0, showing no value and changing nothing", async () => {
    const live = await liveProject({ webhooks: [{ id: "app", url: "http://127.0.0.1:9/hook?token=query-value" }] });
    const bytes = readFileSync(live.database);
    const files = readdirSync(live.dir).sort();
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out.split("\n")).toEqual([
      "Server options: evo-auth.server.mjs",
      `Organisation roles: fingerprint ${DEFAULT_ROLES_FINGERPRINT}`,
      `Database: ${live.database}`,
      `  Schema version ${SCHEMA_VERSION}; this release reads ${SCHEMA_VERSION}.`,
      "  Runner lease: free; no server is running the background work on this file.",
      "  Memberships: every role they hold is in organizations.roles.",
      "Webhook endpoints:",
      "  app: http://127.0.0.1:9/hook",
      "    events: user.created, user.updated, user.deleted (no list: the user events only)",
      "    EVO_AUTH_WEBHOOK_APP_SECRET: present",
      "Secrets (by variable name; values are never shown):",
      "  EVO_AUTH_SECRET: present",
      "  EVO_AUTH_SIGNING_KEY: present",
      "  EVO_AUTH_PUBLIC_KEYS: present",
      "  EVO_AUTH_PROXY_SECRET: not set; not needed, the client address comes from trustedProxies or the development cookie mode.",
      "Everything the server needs is in place.",
    ]);
    for (const value of [...Object.values(live.env), "query-value"]) expect(result.out).not.toContain(value);
    expect(readFileSync(live.database).equals(bytes)).toBe(true);
    expect(readdirSync(live.dir).sort()).toEqual(files);
    expect(Number(secondConnection(live.database).get(`SELECT count(*) AS "n" FROM "runner_lease"`, [])?.["n"])).toBe(0);
  });

  it("reads a provider apple() made from its client id and private key, and names no client secret", async () => {
    const live = await liveProject({
      providers: [apple({ teamId: "TEAM123456", keyId: "KEY1234567" })],
      providerEnv: { EVO_AUTH_APPLE_CLIENT_ID: "com.example.web", EVO_AUTH_APPLE_PRIVATE_KEY: "made-up-placeholder" },
    });
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.out).not.toContain("EVO_AUTH_APPLE_CLIENT_SECRET");
    expect(result.code).toBe(0);
    for (const value of Object.values(live.env)) expect(result.out).not.toContain(value);
    const { EVO_AUTH_APPLE_PRIVATE_KEY: _key, ...withoutKey } = live.env;
    const refused = await runWith(live.dir, { env: withoutKey }, "check");
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/PROBLEM: EVO_AUTH_APPLE_PRIVATE_KEY /);
    expect(refused.out).not.toContain("EVO_AUTH_APPLE_CLIENT_SECRET");
  });

  it("names EVO_AUTH_PASSWORD_PEPPER while emailAuth.password is on and it is missing, and shows it present, never its value", async () => {
    const live = await liveProject({ config: { email: { sender: memorySender() }, emailAuth: { password: true } } });
    const missing = await runWith(live.dir, { env: live.env }, "check");
    expect(missing.code).toBe(1);
    expect(missing.out.match(/PROBLEM: EVO_AUTH_PASSWORD_PEPPER /g)).toHaveLength(1);
    const pepper = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    const present = await runWith(live.dir, { env: { ...live.env, EVO_AUTH_PASSWORD_PEPPER: pepper } }, "check");
    expect(present.code).toBe(0);
    expect(present.out.split("\n")).toContain("  EVO_AUTH_PASSWORD_PEPPER: present");
    expect(present.out).not.toContain(pepper);
    // With passwords off the variable may stay set: present, with a note that nothing reads it.
    const off = await liveProject();
    const unused = await runWith(off.dir, { env: { ...off.env, EVO_AUTH_PASSWORD_PEPPER: pepper } }, "check");
    expect(unused.code).toBe(0);
    expect(unused.out.split("\n")).toContain("  EVO_AUTH_PASSWORD_PEPPER: present; unused while emailAuth.password is off");
    expect(unused.out).not.toContain(pepper);
  });

  it("TST-0185: names EVO_AUTH_SECOND_FACTOR_KEY while secondFactor.enabled is on and it is missing, and shows it present, never its value", async () => {
    const live = await liveProject({ config: { secondFactor: { enabled: true } } });
    const missing = await runWith(live.dir, { env: live.env }, "check");
    expect(missing.code).toBe(1);
    expect(missing.out.match(/PROBLEM: EVO_AUTH_SECOND_FACTOR_KEY /g)).toHaveLength(1);
    // Obviously fake fixed bytes.
    const key = Buffer.alloc(32, 0x5f).toString("base64url");
    const present = await runWith(live.dir, { env: { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: key } }, "check");
    expect(present.code).toBe(0);
    expect(present.out.split("\n")).toContain("  EVO_AUTH_SECOND_FACTOR_KEY: present");
    expect(present.out).not.toContain(key);
    const off = await liveProject();
    const unused = await runWith(off.dir, { env: { ...off.env, EVO_AUTH_SECOND_FACTOR_KEY: key } }, "check");
    expect(unused.code).toBe(0);
    expect(unused.out.split("\n")).toContain("  EVO_AUTH_SECOND_FACTOR_KEY: present; unused while secondFactor.enabled is off");
  });

  it("TST-0226: warns while EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set, naming it and never a value, and keeps the exit code", async () => {
    const live = await liveProject({ config: { secondFactor: { enabled: true } } });
    // Obviously fake fixed bytes.
    const key = Buffer.alloc(32, 0x5f).toString("base64url");
    const previous = Buffer.alloc(32, 0x61).toString("base64url");
    const rotating = await runWith(live.dir, { env: { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: key, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: previous } }, "check");
    expect(rotating.code).toBe(0);
    expect(rotating.out).toContain("  WARNING: EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set: the second-factor key is being replaced.");
    expect(rotating.out).not.toContain(previous);
    expect(rotating.out).not.toContain(key);
    const starting = await runWith(live.dir, { env: { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: key, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: key } }, "check");
    expect(starting.code).toBe(0);
    expect(starting.out).toContain("  WARNING: EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set to the same value as EVO_AUTH_SECOND_FACTOR_KEY");
    expect(starting.out).not.toContain(key);
    const done = await runWith(live.dir, { env: { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: key } }, "check");
    expect(done.code).toBe(0);
    expect(done.out).not.toContain("EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS");
    // A malformed previous key is a problem by name, never by value, and gets no warning.
    const bad = await runWith(live.dir, { env: { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: key, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: "short" } }, "check");
    expect(bad.code).toBe(1);
    expect(bad.out.match(/PROBLEM: EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS /g)).toHaveLength(1);
    expect(bad.out).not.toContain("WARNING: EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS");
  });

  it("TST-0221: warns, and still exits 0, while usernames.enabled is off and users hold a name, and lists held names the reserved list would now refuse; says nothing when there is nothing to say", async () => {
    const live = await liveProject();
    const quiet = await runWith(live.dir, { env: live.env }, "check");
    expect(quiet.code).toBe(0);
    expect(quiet.out).not.toContain("WARNING");
    const database = new DatabaseSync(live.database);
    try {
      const insert = database.prepare(`INSERT INTO "users" ("_id", "_creationTime", "doc", "username") VALUES (?, 1, '{}', ?)`);
      insert.run("user-1", "ada.l");
      insert.run("user-2", "ad.min");
      insert.run("user-3", "fern-hill");
      insert.run("user-4", null);
    } finally {
      database.close();
    }
    const off = await runWith(live.dir, { env: live.env }, "check");
    expect(off.code).toBe(0);
    const lines = off.out.split("\n");
    expect(lines).toContain("  WARNING: 3 users hold a username, which sign nobody in while usernames.enabled is off.");
    expect(lines).toContain("  WARNING: 1 held username is on the reserved list and stays held, since the list applies to new choices only: ad.min.");
    expect(off.out).toContain("Everything the server needs is in place.");
    // With usernames on, the names sign in: only the reserved line, which now counts usernames.reserved too.
    const pepper = Buffer.alloc(32, 0x5e).toString("base64url");
    const on = await liveProject({
      database: live.database,
      config: { email: { sender: memorySender() }, emailAuth: { password: true }, usernames: { enabled: true, reserved: ["fernhill"] } },
    });
    const enabled = await runWith(on.dir, { env: { ...on.env, EVO_AUTH_PASSWORD_PEPPER: pepper } }, "check");
    expect(enabled.code).toBe(0);
    expect(enabled.out.match(/WARNING/g)).toHaveLength(1);
    expect(enabled.out.split("\n")).toContain(
      "  WARNING: 2 held usernames are on the reserved list and stay held, since the list applies to new choices only: ad.min, fern-hill.",
    );
    // One name held while usernames are off: the singular.
    const single = await liveProject();
    const one = new DatabaseSync(single.database);
    try {
      one.prepare(`INSERT INTO "users" ("_id", "_creationTime", "doc", "username") VALUES ('user-9', 1, '{}', 'grace')`).run();
    } finally {
      one.close();
    }
    expect((await runWith(single.dir, { env: single.env }, "check")).out.split("\n")).toContain(
      "  WARNING: 1 user holds a username, which signs nobody in while usernames.enabled is off.",
    );
  });

  it("TST-0185: warns, and still exits 0, when secondFactor.enabled is off and users still have a second factor; says nothing when none is left", async () => {
    const live = await liveProject();
    const quiet = await runWith(live.dir, { env: live.env }, "check");
    expect(quiet.code).toBe(0);
    expect(quiet.out).not.toContain("WARNING");
    const database = new DatabaseSync(live.database);
    try {
      const insert = database.prepare(
        `INSERT INTO "secondFactors" ("_id", "_creationTime", "doc", "userId", "kind", "confirmedAt", "createdAt") VALUES (?, 1, '{}', ?, 'totp', ?, 1)`,
      );
      insert.run("factor-1", "user-1", 1);
      insert.run("factor-2", "user-2", 1);
      // An unconfirmed set-up is no second factor yet.
      insert.run("factor-3", "user-3", null);
    } finally {
      database.close();
    }
    const warned = await runWith(live.dir, { env: live.env }, "check");
    expect(warned.code).toBe(0);
    expect(warned.out.split("\n")).toContain("  WARNING: 2 users have a second factor, which is not being enforced while secondFactor.enabled is off.");
    expect(warned.out).toContain("Everything the server needs is in place.");
    // While the setting is on, the factors are enforced: no warning.
    const on = await liveProject({ database: live.database, config: { secondFactor: { enabled: true } } });
    const key = Buffer.alloc(32, 0x5f).toString("base64url");
    const enforced = await runWith(on.dir, { env: { ...on.env, EVO_AUTH_SECOND_FACTOR_KEY: key } }, "check");
    expect(enforced.code).toBe(0);
    expect(enforced.out).not.toContain("WARNING");
  });

  it("names a GitHub client secret that is missing, once, and exits 1", async () => {
    const live = await liveProject();
    const { EVO_AUTH_GITHUB_CLIENT_SECRET: _secret, ...env } = live.env;
    const result = await runWith(live.dir, { env }, "check");
    expect(result.code).toBe(1);
    expect(result.out.match(/PROBLEM: EVO_AUTH_GITHUB_CLIENT_SECRET /g)).toHaveLength(1);
    expect(result.out.endsWith("1 problem found.")).toBe(true);
  });

  it("shows each endpoint's events list, and names a bad list as a problem", async () => {
    const live = await liveProject({
      webhooks: [{ id: "app", url: "http://127.0.0.1:9/hook", events: ["organization.created", "organizationMembership.created"] }],
    });
    const listed = await runWith(live.dir, { env: live.env }, "check");
    expect(listed.code).toBe(0);
    expect(listed.out).toContain("    events: organization.created, organizationMembership.created\n");

    const bad = await liveProject({
      webhooks: [{ id: "app", url: "http://127.0.0.1:9/hook", events: ["user.created", "invitation.created"] as never }],
    });
    const refused = await runWith(bad.dir, { env: bad.env }, "check");
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("  PROBLEM: webhook endpoint app: events[1] is not a known event type.");
    expect(refused.out).not.toContain("invitation.created");
  });

  it("names a missing webhook secret, a bad URL and a missing secret, without a value, and exits 1", async () => {
    const live = await liveProject({
      webhooks: [
        { id: "app", url: "https://app.example.com/hook" },
        { id: "other", url: "ftp://other.example.com/hook" },
      ],
      withoutSecret: ["app"],
    });
    const { EVO_AUTH_SECRET: _omitted, ...env } = live.env;
    const result = await runWith(live.dir, { env }, "check");
    expect(result.code).toBe(1);
    expect(result.out).toContain("  PROBLEM: webhooks: EVO_AUTH_WEBHOOK_APP_SECRET is not set; each webhook endpoint needs its secret.");
    expect(result.out).toContain("  PROBLEM: webhook endpoint other: the url must be https, or http on localhost, 127.0.0.1 or [::1].");
    expect(result.out).toMatch(/PROBLEM: EVO_AUTH_SECRET /);
    expect(result.out).not.toContain("  EVO_AUTH_SECRET: present");
    expect(result.out.endsWith("3 problems found.")).toBe(true);
    for (const value of Object.values(live.env)) expect(result.out).not.toContain(value);
  });

  it("reports the lease as held while a server runs", async () => {
    const live = await liveProject();
    const running = start(live);
    await running.listening;
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/^ {2}Runner lease: held until \d{4}-\d\d-\d\dT[\d:.]+Z\.$/m);
    running.stop();
    expect(await running.finished).toBe(0);
  });

  it("reports a file another release wrote, both versions named, and exits 1", async () => {
    const live = await liveProject();
    setVersion(live.database, NEWER);
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.code).toBe(1);
    expect(result.out).toContain(`  Schema version ${NEWER}; this release reads ${SCHEMA_VERSION}.`);
    expect(result.out).toContain("PROBLEM: the file was written by a newer release, which this release does not read.");
  });

  it("names a role memberships hold that is not in organizations.roles, with how many, and exits 1", async () => {
    const live = await liveProject();
    const connection = secondConnection(live.database);
    const insert = (id: string, role: string): void => {
      const doc = JSON.stringify({ organizationId: "organizations-1", userId: id, role, createdAt: 1, updatedAt: 1 });
      connection.run(`INSERT INTO "memberships" ("_id", "_creationTime", "doc", "organizationId", "userId") VALUES (?, ?, ?, ?, ?)`, [id, 1, doc, "organizations-1", id]);
    };
    insert("m1", "owner");
    insert("m2", "owner");
    insert("m3", "member");
    insert("m4", "Not A Role!");
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.code).toBe(1);
    expect(result.out).toContain(`Organisation roles: fingerprint ${DEFAULT_ROLES_FINGERPRINT}`);
    expect(result.out).toContain("  PROBLEM: 2 memberships hold the role owner, which is not in organizations.roles, so they have no permissions.");
    expect(result.out).toContain("  PROBLEM: 1 membership holds a role that is not a role key, which is not in organizations.roles, so it has no permissions.");
    expect(result.out).not.toContain("Not A Role!");
    expect(result.out).not.toContain("role member");
    expect(result.out.endsWith("2 problems found.")).toBe(true);
  });

  it("says a missing database file is made by start, and creates nothing", async () => {
    const live = await liveProject();
    rmSync(live.database);
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.code).toBe(0);
    expect(result.out).toContain("  The file does not exist yet; start creates it.");
    expect(readdirSync(live.dir)).toEqual(["evo-auth.server.mjs"]);
  });
});
