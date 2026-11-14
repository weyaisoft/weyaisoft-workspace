// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0051 REQ-0072 ARC-0005 ARC-0013 ARC-0015 ARC-0036 IMP-0016
// The component's tables (REQ-0020, ARC-0005, ARC-0015): one table per name in core's TABLE_NAMES, each with the
// indexes core's INDEXES names, built from those lists so an index added in core is added here. by_creationTime is
// not declared: Convex gives every table that index itself, as by_creation_time. by_key and the other indexes are not
// unique in Convex; the transaction adapter refuses an insert that repeats a value of one of core's UNIQUE_INDEXES,
// and one row per rate-limit key rests on mutations being serializable (ARC-0011). There is no OAuth state table and
// no refresh token table.

import { defineSchema, defineTable, type TableDefinition } from "convex/server";
import { v } from "convex/values";
import { INDEXES, TABLE_NAMES, type TableName } from "@evo-auth/core/storage";
import { tableFields } from "./validators.js";

/** Core's name for the index every table has; Convex declares it itself. */
export const CREATION_INDEX = "by_creationTime";

function table(name: TableName): TableDefinition {
  let definition = defineTable(v.object(tableFields[name])) as unknown as TableDefinition;
  for (const [index, fields] of Object.entries(INDEXES[name] as Record<string, readonly string[]>)) {
    if (index === CREATION_INDEX) continue;
    definition = (definition as unknown as { index(name: string, fields: string[]): TableDefinition }).index(index, [...fields]);
  }
  return definition;
}

export default defineSchema(Object.fromEntries(TABLE_NAMES.map((name) => [name, table(name)])) as Record<TableName, TableDefinition>);
