// trace: REQ-0116 ARC-0061 ARC-0116 IMP-0112
// The schema of a version 6 file, as @evo-auth/server wrote it before the signInChallenges table (review 16, ARC-0116):
// the version 5 statements and the secondFactors table, kept here as text so the version 6 to 7 test opens a real
// version 6 file without checking out old code. It is literal text, so it does not follow later changes to the schema
// code.

import { SCHEMA_V5_STATEMENTS } from "./schema-v5.js";

export const SCHEMA_V6_STATEMENTS: readonly string[] = Object.freeze([
  ...SCHEMA_V5_STATEMENTS,
  `CREATE TABLE "secondFactors" ("seq" INTEGER PRIMARY KEY AUTOINCREMENT, "_id" TEXT NOT NULL UNIQUE, "_creationTime" INTEGER NOT NULL, "doc" TEXT NOT NULL, "userId" TEXT, "kind" TEXT, "confirmedAt" INTEGER, "createdAt" INTEGER) STRICT`,
  `CREATE INDEX "secondFactors_by_userId_kind" ON "secondFactors" ("userId", "kind", "_creationTime", "seq")`,
  `CREATE INDEX "secondFactors_by_confirmedAt_createdAt" ON "secondFactors" ("confirmedAt", "createdAt", "_creationTime", "seq")`,
  `CREATE INDEX "secondFactors_by_creationTime" ON "secondFactors" ("_creationTime", "seq")`,
  `CREATE UNIQUE INDEX "secondFactors_by_userId_kind_unique" ON "secondFactors" ("userId", "kind")`,
]);
