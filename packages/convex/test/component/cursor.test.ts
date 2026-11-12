// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0022 REQ-0051 REQ-0058 ARC-0005 ARC-0015 TST-0080
// TST-0080 on the component's own query code: paging with a cursor returns every row once when rows share a
// _creationTime. convex-test never gives two rows one _creationTime (it adds a thousandth of a millisecond when the
// clock has not moved), so these cases serve tied rows to the adapter through a stub of the Convex reader. The stub
// answers withIndex the way Convex does: rows ordered by the index's fields, then _creationTime, then _id, compared
// with Convex's compareValues; a range names the index's fields and then _creationTime, in order, and never _id. It
// counts the rows each read returns, so the cases can bound what a page reads.

import { describe, expect, it } from "vitest";
import { compareValues, type Value } from "convex/values";
import { INDEXES, flows, type IndexRange, type TableName } from "@evo-auth/core/storage";
import { queryTransaction } from "../../src/component/transaction.js";

type Row = Record<string, unknown> & { readonly _id: string; readonly _creationTime: number };
type Op = "eq" | "gt" | "gte" | "lt" | "lte";

const compare = (a: unknown, b: unknown): number => compareValues(a as Value | undefined, b as Value | undefined);

/** Convex's index order: the index's fields, then _creationTime, then _id. */
function indexKeys(table: TableName, index: string): { order: string[]; bounded: string[] } {
  if (index === "by_creation_time") return { order: ["_creationTime", "_id"], bounded: ["_creationTime"] };
  const fields = (INDEXES[table] as Record<string, readonly string[]>)[index];
  if (fields === undefined || index === "by_creationTime") throw new Error(`stub: ${table} has no Convex index ${index}`);
  return { order: [...fields, "_creationTime", "_id"], bounded: [...fields, "_creationTime"] };
}

class StubReader {
  readonly tables = new Map<string, Row[]>();
  reads = 0;
  private next = 0;

  add(table: TableName, creationTime: number, fields: Record<string, unknown>): Row {
    this.next += 1;
    // A random part first, so the _id order of tied rows is not the order they were added in.
    const random = crypto.getRandomValues(new Uint32Array(1))[0]?.toString(16).padStart(8, "0") ?? "";
    const row: Row = { ...fields, _id: `${table}|${random}${String(this.next).padStart(4, "0")}`, _creationTime: creationTime };
    const rows = this.tables.get(table) ?? [];
    rows.push(row);
    this.tables.set(table, rows);
    return row;
  }

  normalizeId(table: string, id: string): string | null {
    return typeof id === "string" && id.startsWith(`${table}|`) ? id : null;
  }

  async get(id: string): Promise<Row | null> {
    const table = id.slice(0, id.indexOf("|"));
    const row = (this.tables.get(table) ?? []).find((candidate) => candidate._id === id) ?? null;
    if (row !== null) this.reads += 1;
    return row;
  }

  query(table: TableName) {
    return {
      withIndex: (index: string, range?: (q: unknown) => unknown) => {
        const { order: keys, bounded } = indexKeys(table, index);
        const steps: { op: Op; field: string; value: unknown }[] = [];
        const builder = {
          eq: (field: string, value: unknown) => (steps.push({ op: "eq", field, value }), builder),
          gt: (field: string, value: unknown) => (steps.push({ op: "gt", field, value }), builder),
          gte: (field: string, value: unknown) => (steps.push({ op: "gte", field, value }), builder),
          lt: (field: string, value: unknown) => (steps.push({ op: "lt", field, value }), builder),
          lte: (field: string, value: unknown) => (steps.push({ op: "lte", field, value }), builder),
        };
        range?.(builder);
        // Convex's range rules: equalities step through the fields in order, then at most one lower and one upper
        // bound, both on the next field.
        const eqs = steps.filter((step) => step.op === "eq");
        const bounds = steps.filter((step) => step.op !== "eq");
        eqs.forEach((step, i) => {
          if (steps[i] !== step || step.field !== bounded[i]) throw new Error(`stub: an equality on ${step.field} out of index order`);
        });
        for (const step of bounds) {
          if (step.field !== bounded[eqs.length]) throw new Error(`stub: a bound on ${step.field}, which the range cannot bound`);
        }
        if (bounds.filter((s) => s.op === "gt" || s.op === "gte").length > 1 || bounds.filter((s) => s.op === "lt" || s.op === "lte").length > 1) {
          throw new Error("stub: two bounds on one side");
        }
        const passes = (row: Row) =>
          steps.every(({ op, field, value }) => {
            const c = compare(row[field], value);
            return op === "eq" ? c === 0 : op === "gt" ? c > 0 : op === "gte" ? c >= 0 : op === "lt" ? c < 0 : c <= 0;
          });
        const sorted = (this.tables.get(table) ?? []).filter(passes).sort((a, b) => {
          for (const key of keys) {
            const c = compare(a[key], b[key]);
            if (c !== 0) return c;
          }
          return 0;
        });
        return {
          order: (direction: "asc" | "desc") => {
            const ordered = direction === "desc" ? sorted.reverse() : sorted;
            return {
              take: async (n: number) => {
                const found = ordered.slice(0, n);
                this.reads += found.length;
                return found;
              },
              collect: async () => {
                this.reads += ordered.length;
                return ordered;
              },
            };
          },
        };
      },
    };
  }
}

/** Convex's index order of these rows over these keys. */
function convexOrder(rows: readonly Row[], keys: readonly string[], direction: "asc" | "desc"): string[] {
  const sorted = [...rows].sort((a, b) => {
    for (const key of [...keys, "_creationTime", "_id"]) {
      const c = compare(a[key], b[key]);
      if (c !== 0) return c;
    }
    return 0;
  });
  if (direction === "desc") sorted.reverse();
  return sorted.map((row) => row._id);
}

const TIED = 1_700_000_001_000;

/** Two users before, five tied on one _creationTime, two after. */
function usersWithTies(): { reader: StubReader; rows: Row[] } {
  const reader = new StubReader();
  const times = [TIED - 2_000, TIED - 1_000, TIED, TIED, TIED, TIED, TIED, TIED + 1_000, TIED + 2_000];
  const rows = times.map((time, i) =>
    reader.add("users", time, { displayName: `user-${i}`, avatarUrl: null, createdAt: time, updatedAt: time, publicMetadata: {}, privateMetadata: {} }),
  );
  return { reader, rows };
}

/** Rate-limit rows: five tied on expiresAt and _creationTime among others that differ in one or the other. */
function limitsWithTies(): { reader: StubReader; rows: Row[] } {
  const reader = new StubReader();
  const shapes: [number, number][] = [
    [10, TIED],
    [20, TIED - 1_000],
    [20, TIED],
    [20, TIED],
    [20, TIED],
    [20, TIED],
    [20, TIED],
    [20, TIED + 1_000],
    [30, TIED],
  ];
  const rows = shapes.map(([expiresAt, time], i) => reader.add("rateLimits", time, { key: `k${i}`, windowStart: 0, count: 1, expiresAt }));
  return { reader, rows };
}

interface Paged {
  readonly ids: string[];
  /** Rows read by each page after the first, the cursor row's own read included. */
  readonly reads: number[];
}

/** Pages through an index query one row at a time, stopping at an empty page or one page past the row count. */
async function pageThrough(reader: StubReader, table: TableName, index: string, range: IndexRange, total: number): Promise<Paged> {
  const tx = queryTransaction({ db: reader as never });
  const ids: string[] = [];
  const reads: number[] = [];
  for (let page = 0; page <= total; page += 1) {
    const after = ids[ids.length - 1];
    reader.reads = 0;
    const found = await tx.query(table, index as never, after === undefined ? { ...range, limit: 1 } : { ...range, limit: 1, after });
    if (after !== undefined) reads.push(reader.reads);
    if (found.length === 0) break;
    ids.push(...found.map((row) => row._id));
  }
  return { ids, reads };
}

describe("component cursor over rows that share a _creationTime", () => {
  it("serves at least five users with one _creationTime among users with distinct ones", () => {
    const { rows } = usersWithTies();
    const counts = new Map<number, number>();
    for (const row of rows) counts.set(row._creationTime, (counts.get(row._creationTime) ?? 0) + 1);
    expect(counts.get(TIED)).toBe(5);
    expect([...counts.values()].filter((count) => count === 1)).toHaveLength(4);
  });

  it("pages users ascending one at a time, each once, in Convex's order of _creationTime then _id", async () => {
    const { reader, rows } = usersWithTies();
    const paged = await pageThrough(reader, "users", "by_creationTime", { order: "asc" }, rows.length);
    expect(paged.ids).toEqual(convexOrder(rows, [], "asc"));
  });

  it("pages users descending one at a time, each once, in Convex's order of _creationTime then _id", async () => {
    const { reader, rows } = usersWithTies();
    const paged = await pageThrough(reader, "users", "by_creationTime", { order: "desc" }, rows.length);
    expect(paged.ids).toEqual(convexOrder(rows, [], "desc"));
  });

  it("pages an index with a field ascending, each row once, when rows tie on the field and on _creationTime", async () => {
    const { reader, rows } = limitsWithTies();
    const paged = await pageThrough(reader, "rateLimits", "by_expiresAt", { order: "asc" }, rows.length);
    expect(paged.ids).toEqual(convexOrder(rows, ["expiresAt"], "asc"));
  });

  it("pages an index with a field descending, each row once, when rows tie on the field and on _creationTime", async () => {
    const { reader, rows } = limitsWithTies();
    const paged = await pageThrough(reader, "rateLimits", "by_expiresAt", { order: "desc" }, rows.length);
    expect(paged.ids).toEqual(convexOrder(rows, ["expiresAt"], "desc"));
  });

  it("keeps the query's own bounds while paging through tied rows, in each order", async () => {
    const { reader, rows } = limitsWithTies();
    const inside = rows.filter((row) => (row.expiresAt as number) >= 20 && (row.expiresAt as number) < 30);
    for (const order of ["asc", "desc"] as const) {
      const paged = await pageThrough(reader, "rateLimits", "by_expiresAt", { order, gte: 20, lt: 30 }, rows.length);
      expect(paged.ids).toEqual(convexOrder(inside, ["expiresAt"], order));
    }
  });

  it("reads the cursor row, the rows tied with it and one more row per page, never the whole table", async () => {
    const { reader, rows } = usersWithTies();
    for (const order of ["asc", "desc"] as const) {
      const paged = await pageThrough(reader, "users", "by_creationTime", { order }, rows.length);
      // A page reads the cursor row by id, every row tied with it on all keys (itself included), and one row past the
      // tie when the tie yields none: 1 + 1 + 1 for an untied cursor, 1 + 5 inside the tie, 1 + 5 + 1 at its last
      // row, and 1 + 1 after the last row of the table.
      expect(paged.reads).toEqual([3, 3, 6, 6, 6, 6, 7, 3, 2]);
    }
  });

  it("lists every user once through listUsers with a page size of 1", async () => {
    const { reader, rows } = usersWithTies();
    const tx = queryTransaction({ db: reader as never });
    const listed: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page <= rows.length; page += 1) {
      const result: Awaited<ReturnType<typeof flows.listUsers>> = await flows.listUsers(tx, cursor, 1);
      listed.push(...result.users.map((user) => user._id));
      cursor = result.nextCursor;
      if (cursor === null) break;
    }
    expect(listed).toEqual(convexOrder(rows, [], "asc"));
  });
});
