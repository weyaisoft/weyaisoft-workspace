// The schema of a version 4 file, as @evo-auth/server wrote it before the passwords table (review 15, ARC-0100): the
// version 3 statements and the email challenges table version 4 added, kept here as text so the version 4 to 5 test opens
// a real version 4 file without checking out old code. It is literal text, so it does not follow later changes to the
// schema code.

import { SCHEMA_V3_STATEMENTS } from "./schema-v3.js";

export const SCHEMA_V4_STATEMENTS: readonly string[] = Object.freeze([
  ...SCHEMA_V3_STATEMENTS,
  `CREATE TABLE "emailChallenges" ("seq" INTEGER PRIMARY KEY AUTOINCREMENT, "_id" TEXT NOT NULL UNIQUE, "_creationTime" INTEGER NOT NULL, "doc" TEXT NOT NULL, "linkHash" TEXT, "emailLower" TEXT, "expiresAt" INTEGER) STRICT`,
  `CREATE INDEX "emailChallenges_by_linkHash" ON "emailChallenges" ("linkHash", "_creationTime", "seq")`,
  `CREATE INDEX "emailChallenges_by_emailLower" ON "emailChallenges" ("emailLower", "_creationTime", "seq")`,
  `CREATE INDEX "emailChallenges_by_expiresAt" ON "emailChallenges" ("expiresAt", "_creationTime", "seq")`,
  `CREATE INDEX "emailChallenges_by_creationTime" ON "emailChallenges" ("_creationTime", "seq")`,
  `CREATE UNIQUE INDEX "emailChallenges_by_linkHash_unique" ON "emailChallenges" ("linkHash")`,
]);
