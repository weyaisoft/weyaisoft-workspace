// trace: REQ-0116 ARC-0061 ARC-0126 IMP-0117
// The schema of a version 7 file, as @evo-auth/server wrote it before passkey sign-up (review 17, ARC-0126): the version 6
// statements and the signInChallenges table, kept here as text so the version 7 to 8 test opens a real version 7 file
// without checking out old code. It is literal text, so it does not follow later changes to the schema code.

import { SCHEMA_V6_STATEMENTS } from "./schema-v6.js";

export const SCHEMA_V7_STATEMENTS: readonly string[] = Object.freeze([
  ...SCHEMA_V6_STATEMENTS,
  `CREATE TABLE "signInChallenges" ("seq" INTEGER PRIMARY KEY AUTOINCREMENT, "_id" TEXT NOT NULL UNIQUE, "_creationTime" INTEGER NOT NULL, "doc" TEXT NOT NULL, "challengeId" TEXT, "expiresAt" INTEGER, "userId" TEXT) STRICT`,
  `CREATE INDEX "signInChallenges_by_challengeId" ON "signInChallenges" ("challengeId", "_creationTime", "seq")`,
  `CREATE INDEX "signInChallenges_by_expiresAt" ON "signInChallenges" ("expiresAt", "_creationTime", "seq")`,
  `CREATE INDEX "signInChallenges_by_userId" ON "signInChallenges" ("userId", "_creationTime", "seq")`,
  `CREATE INDEX "signInChallenges_by_creationTime" ON "signInChallenges" ("_creationTime", "seq")`,
  `CREATE UNIQUE INDEX "signInChallenges_by_challengeId_unique" ON "signInChallenges" ("challengeId")`,
]);
