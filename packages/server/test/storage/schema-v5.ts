// trace: REQ-0116 ARC-0061 ARC-0115 IMP-0111
// The schema of a version 5 file, as @evo-auth/server wrote it before the secondFactors table (review 16, ARC-0115):
// the version 3 statements, the email challenges table as version 5 created it (with its userId column and index) and
// the passwords table, kept here as text so the version 5 to 6 test opens a real version 5 file without checking out
// old code. It is literal text, so it does not follow later changes to the schema code.

import { SCHEMA_V3_STATEMENTS } from "./schema-v3.js";

export const SCHEMA_V5_STATEMENTS: readonly string[] = Object.freeze([
  ...SCHEMA_V3_STATEMENTS,
  `CREATE TABLE "emailChallenges" ("seq" INTEGER PRIMARY KEY AUTOINCREMENT, "_id" TEXT NOT NULL UNIQUE, "_creationTime" INTEGER NOT NULL, "doc" TEXT NOT NULL, "linkHash" TEXT, "emailLower" TEXT, "expiresAt" INTEGER, "userId" TEXT) STRICT`,
  `CREATE INDEX "emailChallenges_by_linkHash" ON "emailChallenges" ("linkHash", "_creationTime", "seq")`,
  `CREATE INDEX "emailChallenges_by_emailLower" ON "emailChallenges" ("emailLower", "_creationTime", "seq")`,
  `CREATE INDEX "emailChallenges_by_expiresAt" ON "emailChallenges" ("expiresAt", "_creationTime", "seq")`,
  `CREATE INDEX "emailChallenges_by_userId" ON "emailChallenges" ("userId", "_creationTime", "seq")`,
  `CREATE INDEX "emailChallenges_by_creationTime" ON "emailChallenges" ("_creationTime", "seq")`,
  `CREATE UNIQUE INDEX "emailChallenges_by_linkHash_unique" ON "emailChallenges" ("linkHash")`,
  `CREATE TABLE "passwords" ("seq" INTEGER PRIMARY KEY AUTOINCREMENT, "_id" TEXT NOT NULL UNIQUE, "_creationTime" INTEGER NOT NULL, "doc" TEXT NOT NULL, "accountId" TEXT) STRICT`,
  `CREATE INDEX "passwords_by_accountId" ON "passwords" ("accountId", "_creationTime", "seq")`,
  `CREATE INDEX "passwords_by_creationTime" ON "passwords" ("_creationTime", "seq")`,
  `CREATE UNIQUE INDEX "passwords_by_accountId_unique" ON "passwords" ("accountId")`,
]);
