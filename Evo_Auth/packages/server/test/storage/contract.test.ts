// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0058 REQ-0115 TST-0110
// TST-0110: core's storage contract suite, unchanged, on the SQLite adapter, a new database file for each case.

import { describe, expect, it } from "vitest";
import { runStorageContract } from "@evo-auth/core/testing";
import { contractAdapter } from "./support.js";

const report = runStorageContract((options) => contractAdapter(options), { describe, it });

describe("storage contract report on the SQLite adapter", () => {
  it("registers every case, the paging over a missing field among them, and leaves none pending", () => {
    expect(report.pending).toEqual([]);
    expect(report.cases.some((name) => name.startsWith("pages with a cursor over rows without the indexed field"))).toBe(true);
    expect(report.cases.length).toBeGreaterThanOrEqual(39);
  });
});
