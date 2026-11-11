// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 TST-0039
// TST-0039: the flow registry. Every operation has a flow function in exactly one family; a function that is still a
// stub rejects with a plain Error that names the operation and says it is not built.

import { describe, expect, it } from "vitest";
import {
  FLOW_FAMILIES,
  OPERATION_NAMES,
  flows,
  isFamilyBuilt,
  isNotBuilt,
  isNotBuiltError,
  type FlowFamily,
  type Transaction,
} from "../../src/storage/index.js";

describe("flow registry", () => {
  it("has one flow function for each operation, each operation in exactly one family", () => {
    const listed = Object.values(FLOW_FAMILIES).flat();
    expect([...listed].sort()).toEqual([...OPERATION_NAMES].sort());
    expect(new Set(listed).size).toBe(listed.length);
    for (const name of OPERATION_NAMES) expect(typeof flows[name]).toBe("function");
  });

  it("makes every stub reject with a plain Error that names its operation, with no error code", async () => {
    const tx = {} as Transaction;
    for (const name of OPERATION_NAMES) {
      const flow = flows[name] as (...args: unknown[]) => Promise<unknown>;
      if (!isNotBuilt(flow)) continue;
      const error = await flow(tx).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(Object.getPrototypeOf(error)).toBe(Error.prototype);
      expect((error as Error).message).toContain(name);
      expect((error as Error).message).toContain("not built");
      expect(Object.keys(error as object)).toEqual([]);
      expect(isNotBuiltError(error)).toBe(true);
    }
    expect(isNotBuiltError(new Error("not built"))).toBe(false);
  });

  it("calls a family built only when none of its operations is a stub", () => {
    for (const family of Object.keys(FLOW_FAMILIES) as FlowFamily[]) {
      const stubs = FLOW_FAMILIES[family].filter((name) => isNotBuilt(flows[name]));
      expect(isFamilyBuilt(family)).toBe(stubs.length === 0);
    }
  });
});
