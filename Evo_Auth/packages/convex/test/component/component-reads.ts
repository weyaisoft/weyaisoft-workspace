// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0026 REQ-0051 TST-0014
// Read-only queries the harness adds to the component's modules in tests only, so it can read the component's tables
// and its _scheduled_functions rows without a mutation. A mutation's commit moves convex-test's commit clock, which
// would shift the time the next operation sees when the test's clock has not moved. Never part of the component.

import { queryGeneric as query } from "convex/server";
import { v } from "convex/values";

export const jobs = query({
  args: {},
  handler: (ctx) => ctx.db.system.query("_scheduled_functions").collect(),
});

export const rows = query({
  args: { table: v.string() },
  // oxlint-disable-next-line typescript/no-explicit-any
  handler: (ctx, { table }) => ctx.db.query(table as any).withIndex("by_creation_time").collect(),
});
