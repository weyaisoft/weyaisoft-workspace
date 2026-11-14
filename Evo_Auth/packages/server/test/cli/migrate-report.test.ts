// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118 (migrate's report of a migration): the schema is at version 1, so no file the real migration plan would
// migrate exists yet. Here migrate() answers "migrated", as it does for an older file once a version 2 exists, and the
// command prints the versions and the copy's file name. The migration itself is tested in test/storage/migration.test.ts.

import { describe, expect, it, vi } from "vitest";
import { project, run } from "./support.js";

vi.mock("../../src/storage/migrate.js", () => ({
  migrate: async () => ({ outcome: "migrated", from: 1, to: 3, backup: "data.sqlite.pre-v1-20261113T101500Z.bak" }),
}));

describe("evo-auth-server migrate after a migration", () => {
  it("prints the versions it migrated between and the name of the copy of the earlier file", async () => {
    const { dir } = await project();
    const result = await run(dir, "migrate");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toBe("Migrated the database from schema version 1 to 3. The file as it was is kept beside it as data.sqlite.pre-v1-20261113T101500Z.bak.");
  });
});
