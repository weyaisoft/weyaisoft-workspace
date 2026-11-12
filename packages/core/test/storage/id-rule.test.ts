// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0010 ARC-0005 REQ-0055 REQ-0058 REQ-0064 REQ-0088 TST-0077
// TST-0077: the storage contract states that every id an adapter returns is at most 64 ASCII characters, and the
// shared suite checks it. The in-memory adapter passes the id case; an adapter whose insert returns a 65-character id,
// or an id with a non-ASCII character, fails it, and the failure names the rule.

import { describe, expect, it } from "vitest";
import { createMemoryAdapter, runStorageContract, type StorageContractAdapter } from "../../src/testing/index.js";

const CASE = "returns ids of at most 64 ASCII characters from insert, in every table";
const RULE = "every id an adapter returns is at most 64 ASCII characters";

type Body = () => Promise<void> | void;

/** Registers the suite's cases without running them, so one case can be run by name. */
function casesOf(createAdapter: Parameters<typeof runStorageContract>[0]): Map<string, Body> {
  const bodies = new Map<string, Body>();
  const it = Object.assign((name: string, body: Body) => void bodies.set(name, body), { skip: () => undefined });
  runStorageContract(createAdapter, { describe: (_name: string, body: () => void) => body(), it });
  return bodies;
}

/** An adapter whose transactions hand back `change(id)` from every insert: the stored rows keep their own ids. */
function withInsertedIds(change: (id: string) => string): Parameters<typeof runStorageContract>[0] {
  return (options) => {
    const adapter = createMemoryAdapter(options);
    const wrapped: StorageContractAdapter = Object.assign(Object.create(adapter) as StorageContractAdapter, {
      transact: <R>(fn: Parameters<StorageContractAdapter["transact"]>[0]) =>
        adapter.transact((tx) =>
          fn(Object.assign(Object.create(tx), { insert: async (table: never, fields: never) => change(await tx.insert(table, fields)) })),
        ) as Promise<R>,
    });
    return wrapped;
  };
}

describe("the id rule of the storage contract", () => {
  it("passes on the in-memory adapter", async () => {
    const body = casesOf((options) => createMemoryAdapter(options)).get(CASE);
    expect(body).toBeDefined();
    await expect(Promise.resolve(body?.())).resolves.toBeUndefined();
  });

  it("fails an adapter whose insert returns a 65-character id, naming the rule", async () => {
    const body = casesOf(withInsertedIds((id) => id.padEnd(65, "x"))).get(CASE);
    await expect(Promise.resolve(body?.())).rejects.toThrow(RULE);
  });

  it("fails an adapter whose insert returns an id with a non-ASCII character, naming the rule", async () => {
    const body = casesOf(withInsertedIds((id) => `${id}é`)).get(CASE);
    await expect(Promise.resolve(body?.())).rejects.toThrow(RULE);
  });

  it("registers the case among the cases that need no flow", () => {
    expect(casesOf((options) => createMemoryAdapter(options)).has(CASE)).toBe(true);
  });
});
