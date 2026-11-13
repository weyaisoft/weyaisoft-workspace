// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118 (the frame, migrate and backup): evo-auth-server prints its usage, refuses an unknown command with exit 2,
// answers the commands a later stage adds with "not available in this build", and runs migrate and backup <dest>
// against a database file named by the server options, printing one plain line and exiting 0 or 1. The database is a
// file made by createSqliteStorage; no process is started and no server listens.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createSqliteStorage } from "../../src/storage/adapter.js";
import { newFolder, optionsText, project, run } from "./support.js";

/** The schema version stored in a database file. */
function versionOf(path: string): number {
  const database = new DatabaseSync(path);
  try {
    return Number((database.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  } finally {
    database.close();
  }
}

function setVersion(path: string, version: number): void {
  const database = new DatabaseSync(path);
  try {
    database.exec(`PRAGMA user_version = ${version}`);
  } finally {
    database.close();
  }
}

describe("the command line's frame", () => {
  it("prints the usage for --help and exits 0, whatever the command", async () => {
    const dir = newFolder();
    for (const args of [["--help"], ["migrate", "--help"], ["users", "ban", "--help"]]) {
      const result = await run(dir, ...args);
      expect(result.code).toBe(0);
      expect(result.out.startsWith("Usage: evo-auth-server <command>")).toBe(true);
      expect(result.out).toContain("backup <dest>");
      expect(result.err).toBe("");
    }
  });

  it("exits 2 with the usage for no command, an unknown command and an unknown option", async () => {
    const dir = newFolder();
    for (const [args, message] of [
      [[], "No command given."],
      [["serve"], "serve is not a command."],
      [["users", "mute", "x"], "users mute is not a command."],
      [["migrate", "--force"], "--force is not an option of this command."],
      [["migrate", "--options"], "--options needs a value."],
      [["backup"], "<dest> is needed."],
      [["backup", "a", "b"], "b is not expected here."],
      [["users", "ban"], "<id> is needed."],
    ] as const) {
      const result = await run(dir, ...args);
      expect(result.code, args.join(" ")).toBe(2);
      expect(result.err, args.join(" ")).toContain(message);
      expect(result.err).toContain("Usage: evo-auth-server");
      expect(result.out).toBe("");
    }
  });

  it("answers the commands a later stage adds with 'not available in this build' and exit 1", async () => {
    const dir = newFolder();
    for (const [args, name] of [
      [["start"], "start"],
      [["check"], "check"],
      [["users", "ban", "someone"], "users ban"],
      [["users", "unban", "someone"], "users unban"],
      [["users", "delete", "someone"], "users delete"],
      [["webhooks", "failed"], "webhooks failed"],
      [["webhooks", "redeliver", "a-delivery"], "webhooks redeliver"],
    ] as const) {
      const result = await run(dir, ...args);
      expect(result.code, args.join(" ")).toBe(1);
      expect(result.err).toBe(`${name} is not available in this build.`);
    }
  });
});

describe("evo-auth-server migrate", () => {
  it("reports a file already at the current version and changes nothing", async () => {
    const { dir, database } = await project();
    const before = readFileSync(database);
    const result = await run(dir, "migrate");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toBe("The database is already at the current schema version (1); nothing was changed.");
    expect(readFileSync(database).equals(before)).toBe(true);
    expect(readdirSync(dir).filter((name) => name.endsWith(".bak"))).toEqual([]);
  });

  it("reads the database path from the file --options names, relative to that file's folder", async () => {
    const { dir } = await project();
    const other = newFolder();
    writeFileSync(join(other, "elsewhere.mjs"), optionsText(join(dir, "data.sqlite")));
    const result = await run(other, "migrate", "--options", "elsewhere.mjs");
    expect(result.code).toBe(0);
    expect(result.out).toContain("already at the current schema version");
  });

  it("refuses a file a newer release wrote, naming both versions, and changes nothing", async () => {
    const { dir, database } = await project();
    setVersion(database, 2);
    const before = readFileSync(database);
    const result = await run(dir, "migrate");
    expect(result.code).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toBe("migrate refused: the database file is at schema version 2; this version of @evo-auth/server reads version 1.");
    expect(readFileSync(database).equals(before)).toBe(true);
    expect(versionOf(database)).toBe(2);
  });

  it("refuses a path with no database file, and does not create one", async () => {
    const { dir, database } = await project();
    writeFileSync(join(dir, "evo-auth.server.mjs"), optionsText("./missing.sqlite"));
    const result = await run(dir, "migrate");
    expect(result.code).toBe(1);
    expect(result.err).toBe("migrate refused: there is no database file at that path.");
    expect(existsSync(join(dir, "missing.sqlite"))).toBe(false);
    expect(existsSync(database)).toBe(true);
  });

  it("prints the message of a failure that is not a refusal and exits 1", async () => {
    const { dir, database } = await project();
    writeFileSync(database, "this is not a database file, and it is long enough to be read as a header");
    const result = await run(dir, "migrate");
    expect(result.code).toBe(1);
    expect(result.out).toBe("");
    expect(result.err.startsWith("migrate failed: ")).toBe(true);
  });

  it("refuses when the server options file is missing, naming it and how to write one", async () => {
    const result = await run(newFolder(), "migrate");
    expect(result.code).toBe(1);
    expect(result.err).toContain("The server options file evo-auth.server.mjs does not exist.");
    expect(result.err).toContain("evo-auth init --server");
  });
});

describe("evo-auth-server backup <dest>", () => {
  it("writes a consistent copy while the server's own connection is open, and prints where it is", async () => {
    const { dir, database } = await project();
    const open = createSqliteStorage({ path: database });
    try {
      const result = await run(dir, "backup", "copy.sqlite");
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
      expect(result.out).toBe(`Wrote a backup of the database to ${join(dir, "copy.sqlite")}.`);
    } finally {
      await open.close();
    }
    const copy = join(dir, "copy.sqlite");
    expect(versionOf(copy)).toBe(versionOf(database));
    const tables = (path: string): string[] => {
      const handle = new DatabaseSync(path);
      try {
        return (handle.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
      } finally {
        handle.close();
      }
    };
    expect(tables(copy)).toEqual(tables(database));
    expect(tables(copy).length).toBeGreaterThan(0);
  });

  it("refuses a destination that already exists, and leaves it as it was", async () => {
    const { dir } = await project();
    writeFileSync(join(dir, "taken.sqlite"), "an earlier backup");
    const result = await run(dir, "backup", "taken.sqlite");
    expect(result.code).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toBe("backup: the destination taken.sqlite already exists, and a backup never replaces a file.");
    expect(readFileSync(join(dir, "taken.sqlite"), "utf8")).toBe("an earlier backup");
  });

  it("refuses the database file itself as the destination", async () => {
    const { dir, database } = await project();
    const before = readFileSync(database);
    const result = await run(dir, "backup", "data.sqlite");
    expect(result.code).toBe(1);
    expect(result.err).toBe("backup: the destination data.sqlite is the database file itself.");
    expect(readFileSync(database).equals(before)).toBe(true);
  });

  it("refuses a destination in a folder that does not exist", async () => {
    const { dir } = await project();
    const result = await run(dir, "backup", join("nowhere", "copy.sqlite"));
    expect(result.code).toBe(1);
    expect(result.err).toBe("backup: the folder the destination copy.sqlite would be written in does not exist.");
  });

  it("refuses a path with no database file, and does not create one", async () => {
    const { dir } = await project();
    writeFileSync(join(dir, "evo-auth.server.mjs"), optionsText("./missing.sqlite"));
    const result = await run(dir, "backup", "copy.sqlite");
    expect(result.code).toBe(1);
    expect(result.err).toBe("backup refused: there is no database file at missing.sqlite, the path the server options name.");
    expect(existsSync(join(dir, "missing.sqlite"))).toBe(false);
    expect(existsSync(join(dir, "copy.sqlite"))).toBe(false);
  });

  it("refuses a file a newer release wrote, naming both versions, and writes no copy", async () => {
    const { dir, database } = await project();
    setVersion(database, 2);
    const result = await run(dir, "backup", "copy.sqlite");
    expect(result.code).toBe(1);
    expect(result.err).toBe("backup failed: the database file is at schema version 2; this version of @evo-auth/server reads version 1.");
    expect(existsSync(join(dir, "copy.sqlite"))).toBe(false);
  });
});
