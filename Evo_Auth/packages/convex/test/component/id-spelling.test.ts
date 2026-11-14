// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0026 REQ-0051 TST-0014
// TST-0014 on the component's reads by id: each answers a row only by the id the row has. Convex's normalizeId takes more
// than one string form of one id; convex-test answers only one, so these cases give the adapter a stub of the Convex
// reader whose normalizeId maps a second spelling (the id in capitals) to the row's own id, as Convex may. By that
// spelling, get, a query cursor, patch and delete each find nothing and change nothing; by the row's own id each works.

import { describe, expect, it } from "vitest";
import type { StorageSettings, TableName } from "@evo-auth/core/storage";
import { type MutationContext, mutationTransaction } from "../../src/component/transaction.js";

type Row = Record<string, unknown> & { readonly _id: string; readonly _creationTime: number };

/** The rows, a reader that resolves two spellings of each id, and a writer that records every write. */
function stubContext() {
  const rows = new Map<string, Row>();
  const writes: { op: string; id: string }[] = [];
  const tableOf = (id: string) => id.slice(0, id.indexOf("|"));
  const db = {
    normalizeId(table: string, id: string): string | null {
      for (const row of rows.values()) {
        if (tableOf(row._id) === table && (id === row._id || id === row._id.toUpperCase())) return row._id;
      }
      return null;
    },
    async get(id: string): Promise<Row | null> {
      return rows.get(id) ?? null;
    },
    query(table: TableName) {
      // The rows of the table in insertion order (the cases add them in _creationTime order), kept when they pass each
      // eq, gt, gte, lt and lte the range names: enough for a cursor to page past its row in ascending order.
      return {
        withIndex: (_index: string, range?: (q: unknown) => unknown) => {
          const tests: ((row: Row) => boolean)[] = [];
          const step = (test: (a: number, b: number) => boolean) => (field: string, value: unknown) => {
            tests.push((row) => test(row[field] as number, value as number));
            return builder;
          };
          const builder = {
            eq: step((a, b) => a === b),
            gt: step((a, b) => a > b),
            gte: step((a, b) => a >= b),
            lt: step((a, b) => a < b),
            lte: step((a, b) => a <= b),
          };
          range?.(builder);
          const found = () => [...rows.values()].filter((row) => tableOf(row._id) === table && tests.every((test) => test(row)));
          return { order: () => ({ take: async (n: number) => found().slice(0, n), collect: async () => found() }) };
        },
      };
    },
    async patch(id: string, fields: Record<string, unknown>): Promise<void> {
      writes.push({ op: "patch", id });
      const row = rows.get(id);
      if (row !== undefined) rows.set(id, { ...row, ...fields });
    },
    async delete(id: string): Promise<void> {
      writes.push({ op: "delete", id });
      rows.delete(id);
    },
    async insert(): Promise<string> {
      throw new Error("stub: no insert in these cases");
    },
  };
  const add = (id: string, creationTime: number, fields: Record<string, unknown>): Row => {
    const row: Row = { ...fields, _id: id, _creationTime: creationTime };
    rows.set(id, row);
    return row;
  };
  const ctx = {
    db,
    scheduler: {},
    runMutation: async () => undefined,
  } as unknown as MutationContext;
  return { ctx, rows, writes, add };
}

const SETTINGS = {} as StorageSettings;

describe("a read by id answers a row only by the id the row has", () => {
  it("get by a second spelling of an existing row's id returns null", async () => {
    const stub = stubContext();
    const row = stub.add("users|abc1", 1, { displayName: "First" });
    const tx = mutationTransaction(stub.ctx, SETTINGS, {});
    expect(await tx.get("users", row._id.toUpperCase())).toBeNull();
    expect(await tx.get("users", row._id)).toMatchObject({ _id: row._id, displayName: "First" });
  });

  it("a query cursor given as a second spelling is refused, while the row's own id pages past it", async () => {
    const stub = stubContext();
    const first = stub.add("users|abc1", 1, { displayName: "First" });
    stub.add("users|abc2", 2, { displayName: "Second" });
    const tx = mutationTransaction(stub.ctx, SETTINGS, {});
    await expect(tx.query("users", "by_creationTime", { after: first._id.toUpperCase() })).rejects.toThrow("the cursor row is not in the range");
    expect((await tx.query("users", "by_creationTime", { after: first._id })).map((row) => row._id)).toEqual(["users|abc2"]);
  });

  it("patch by a second spelling finds no row and writes nothing", async () => {
    const stub = stubContext();
    const row = stub.add("users|abc1", 1, { displayName: "First" });
    const tx = mutationTransaction(stub.ctx, SETTINGS, {});
    await expect(tx.patch("users", row._id.toUpperCase(), { displayName: "Changed" })).rejects.toThrow("patch: no users row has that id");
    expect(stub.writes).toEqual([]);
    expect(stub.rows.get(row._id)?.["displayName"]).toBe("First");
    await tx.patch("users", row._id, { displayName: "Changed" });
    expect(stub.writes).toEqual([{ op: "patch", id: row._id }]);
  });

  it("delete by a second spelling finds no row and removes nothing", async () => {
    const stub = stubContext();
    const row = stub.add("users|abc1", 1, { displayName: "First" });
    const tx = mutationTransaction(stub.ctx, SETTINGS, {});
    await expect(tx.delete("users", row._id.toUpperCase())).rejects.toThrow("delete: no users row has that id");
    expect(stub.writes).toEqual([]);
    expect(stub.rows.has(row._id)).toBe(true);
    await tx.delete("users", row._id);
    expect(stub.writes).toEqual([{ op: "delete", id: row._id }]);
  });
});
