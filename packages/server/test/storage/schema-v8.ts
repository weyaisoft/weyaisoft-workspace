// trace: REQ-0116 ARC-0061 ARC-0135 IMP-0119
// The schema of a version 8 file, as @evo-auth/server wrote it before usernames (review 18, ARC-0135): version 8 changed
// no table (passkey sign-up's fields live in the JSON), so its statements are version 7's, kept here under their own name
// so the version 8 to 9 test opens a real version 8 file without checking out old code.

import { SCHEMA_V7_STATEMENTS } from "./schema-v7.js";

export const SCHEMA_V8_STATEMENTS: readonly string[] = SCHEMA_V7_STATEMENTS;
