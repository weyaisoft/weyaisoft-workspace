// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The stub of a flow function that has not been built. A flow task replaces the family's stub file, so its
// functions are no longer made here and the contract suite switches the family's cases on by itself.

import type { Operations, OperationName } from "../operations.js";

const stubs = new WeakSet<object>();
const errors = new WeakSet<object>();

/** A stub for the named operation: it rejects with a plain Error that names the operation and says it is not built. */
export function notBuilt<K extends OperationName>(operation: K): Operations[K] {
  const stub = async (): Promise<never> => {
    const error = new Error(`${operation} is not built: its flow function has not been written yet (not_built)`);
    errors.add(error);
    throw error;
  };
  stubs.add(stub);
  return stub as unknown as Operations[K];
}

/** True for a function made by notBuilt. */
export function isNotBuilt(flow: object): boolean {
  return stubs.has(flow);
}

/** True for an error a stub threw. */
export function isNotBuiltError(error: unknown): boolean {
  return typeof error === "object" && error !== null && errors.has(error);
}
