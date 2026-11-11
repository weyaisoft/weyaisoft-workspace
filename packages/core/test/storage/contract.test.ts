// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 TST-0039
// TST-0039: the storage contract suite run on the in-memory adapter. A family's cases are pending until its flow
// file is built, so this file needs no edit when a flow task lands.

import { describe, expect, it } from "vitest";
import { FLOW_FAMILIES, isFamilyBuilt, type FlowFamily } from "../../src/storage/index.js";
import { createMemoryAdapter, runStorageContract } from "../../src/testing/index.js";

const report = runStorageContract((options) => createMemoryAdapter(options), { describe, it });

describe("storage contract report", () => {
  it("marks a case pending exactly when a family it needs is a stub", () => {
    expect(report.cases.length).toBeGreaterThanOrEqual(15);
    expect(new Set(report.pending).size).toBe(report.pending.length);
    for (const name of report.pending) expect(report.cases).toContain(name);
    const unbuilt = (Object.keys(FLOW_FAMILIES) as FlowFamily[]).filter((family) => !isFamilyBuilt(family));
    if (unbuilt.length === 0) expect(report.pending).toEqual([]);
    // The cases that need no flow are never pending.
    for (const name of ["keeps the unique index of a provider account", "applies an operation's writes all at once or not at all"]) {
      expect(report.pending).not.toContain(name);
    }
  });
});
