// The schema of a version 2 file, as @evo-auth/server wrote it before the organisation tables (ARC-0076, ARC-0081): the
// version 1 statements and the passkeys table's, kept here as text so the version 2 to 3 test opens a real version 2
// file without checking out old code. It is literal text, so it does not follow later changes to the schema code.

import { SCHEMA_V1_STATEMENTS } from "./schema-v1.js";

export const SCHEMA_V2_STATEMENTS: readonly string[] = Object.freeze([
  ...SCHEMA_V1_STATEMENTS,
  `CREATE TABLE "passkeys" ("seq" INTEGER PRIMARY KEY AUTOINCREMENT, "_id" TEXT NOT NULL UNIQUE, "_creationTime" INTEGER NOT NULL, "doc" TEXT NOT NULL, "userId" TEXT, "credentialIdHash" TEXT) STRICT`,
  `CREATE INDEX "passkeys_by_userId" ON "passkeys" ("userId", "_creationTime", "seq")`,
  `CREATE INDEX "passkeys_by_credentialIdHash" ON "passkeys" ("credentialIdHash", "_creationTime", "seq")`,
  `CREATE INDEX "passkeys_by_creationTime" ON "passkeys" ("_creationTime", "seq")`,
  `CREATE UNIQUE INDEX "passkeys_by_credentialIdHash_unique" ON "passkeys" ("credentialIdHash")`,
]);
