// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0026 REQ-0051 TST-0014
// TST-0014: the component's shape, checked without a deployment. The schema has exactly the tables, fields and indexes
// of REQ-0020 and core's lists, and no OAuth state or refresh token table. The component has no http.ts (ARC-0015
// condition 1, ARC-0025), no action and no HTTP action; its jobs are internal and everything else is public to the
// installing app only. The committed _generated files match what the functions declare.

import { describe, expect, it } from "vitest";
import { INDEXES, TABLE_NAMES } from "@evo-auth/core/storage";
import schema from "../../src/component/schema.js";
import generatedApi from "../../src/component/_generated/api.ts?raw";
import generatedComponent from "../../src/component/_generated/component.ts?raw";

// oxlint-disable-next-line typescript/no-explicit-any
type Any = any;

/** REQ-0020's records, field by field; `?` marks an optional field. users.id is the document id, so it is not a field. */
const REQ_0020: Record<string, readonly string[]> = {
  // email? from review 11 (ARC-0044): the primary account's email, display data only.
  // lastActiveOrganizationId? from review 14 (ARC-0081): where a new session starts its active organisation.
  users: [
    "displayName",
    "avatarUrl",
    "createdAt",
    "updatedAt",
    "bannedAt?",
    "deletedAt?",
    "revokedAllAt?",
    "publicMetadata",
    "privateMetadata",
    "email?",
    "lastActiveOrganizationId?",
    // passkeyUserHandle? from review 17 (ARC-0126): a passkey sign-up's user handle.
    "passkeyUserHandle?",
    // username? from review 18 (ARC-0135): the user's username, unique through by_username.
    "username?",
  ],
  // email?, emailVerified?, loginLower? and emailLower? from review 11 (ARC-0044, section D).
  accounts: ["userId", "provider", "providerUserId", "login", "linkedAt", "email?", "emailVerified?", "loginLower?", "emailLower?"],
  sessions: [
    "sessionId",
    "userId",
    "createdAt",
    "lastActiveAt",
    "lastVerifiedAt?",
    "expiresAt",
    "purgeAt",
    "eventsUntil",
    "revokedAt?",
    "revokeReason?",
    "currentGeneration",
    "currentNonceHashes",
    "previousNonceHash?",
    "previousUsedAt?",
    "userAgent",
    // activeOrganizationId? from review 14 (ARC-0081): the session's active organisation.
    "activeOrganizationId?",
    // sparedAt? from review 14 section 16.2: the session a credential removal was made from, left live by its revoke-all.
    "sparedAt?",
  ],
  rateLimits: ["key", "windowStart", "count", "expiresAt"],
  cleanupJobs: ["key", "jobId"],
  // actorUserId? from review 11 (ARC-0045): the admin who made the change, on events an admin route wrote.
  // provider? and providerUserId? from review 11 section D (ARC-0048): the account of account_linked and account_unlinked.
  // organizationId? from review 14 (ARC-0087): the organisation of an organisation event.
  authEvents: ["type", "userId?", "sessionId?", "reason?", "actorUserId?", "provider?", "providerUserId?", "organizationId?", "at", "expiresAt"],
  // The hub's one-time codes (ARC-0052): a new table.
  authCodes: ["codeHash", "clientId", "redirectUri", "codeChallenge", "nonce", "userId", "authTime", "expiresAt"],
  // A user's passkeys (ARC-0076): a new table.
  passkeys: [
    "userId",
    "credentialId",
    "credentialIdHash",
    "publicKey",
    "algorithm",
    "signCount",
    "transports",
    "backupEligible",
    "backedUp",
    "name",
    "createdAt",
    "lastUsedAt?",
  ],
  // Organisations, memberships and invitations (ARC-0081): new tables.
  organizations: ["name", "slug", "imageUrl", "createdBy", "createdAt", "updatedAt", "publicMetadata", "privateMetadata", "memberCount"],
  memberships: ["organizationId", "userId", "role", "createdAt", "updatedAt"],
  invitations: ["organizationId", "role", "tokenHash", "invitedBy", "issuer", "createdAt", "expiresAt"],
  // One-time email codes and links (review 15, ARC-0095): a new table holding only keyed hashes, each set only once its
  // message is sent (review 15 section 5, the code route's timing). sessionId? binds a verify_address challenge to the session that asked (review 15 section 5, the twelve readings, point 8).
  // codesLeft? is a backup_code_used notice's count, fixed when the code is used (review 16 section 15 point 5).
  emailChallenges: [
    "purpose",
    "emailLower",
    "userId?",
    "sessionId?",
    "codeHash?",
    "linkHash?",
    "attempts",
    "binding",
    "pendingPasswordHash?",
    // pendingUsername? from review 18 (ARC-0135): a password sign-up's chosen name until its code or link is verified.
    "pendingUsername?",
    "expiresAt",
    "codesLeft?",
    // verifiedAt?, userHandle? and noticedAt? from review 17 (ARC-0126): passkey sign-up's row.
    "verifiedAt?",
    "userHandle?",
    "noticedAt?",
  ],
  // Passwords (ARC-0100): a new table, one row per email account, holding the self-describing hash only.
  passwords: ["userId", "accountId", "hash", "failedCount", "disabledAt?", "updatedAt"],
  // Second factors (ARC-0115, review 16 section 15 point 2): a new table holding the sealed secret, the pending
  // replacement's sealed secret and the backup codes' keyed hashes only.
  secondFactors: [
    "userId",
    "kind",
    "secretSealed",
    "lastUsedStep",
    "confirmedAt?",
    "backupCodeHashes",
    "createdAt",
    "pendingSecretSealed?",
    "pendingCreatedAt?",
  ],
  // Pending sign-in challenges (ARC-0116): a new table holding the binding's SHA-256, never the binding, and no token,
  // code, secret or session id.
  signInChallenges: [
    "challengeId",
    "userId",
    "firstFactor",
    "provider?",
    "providerUserId?",
    "bindingHash",
    "attempts",
    "redirect?",
    "setupOnly",
    "expiresAt",
    "createdAt",
  ],
};

/** ARC-0005's indexes, with ARC-0045's admin indexes, the search's among them; every table also has Convex's own creation-time index. */
const ARC_0005_INDEXES: Record<string, Record<string, readonly string[]>> = {
  users: { by_bannedAt: ["bannedAt"], by_username: ["username"] },
  accounts: {
    by_provider_providerUserId: ["provider", "providerUserId"],
    by_userId: ["userId"],
    by_loginLower: ["loginLower"],
    by_emailLower: ["emailLower"],
  },
  sessions: { by_sessionId: ["sessionId"], by_userId: ["userId"], by_purgeAt: ["purgeAt"] },
  rateLimits: { by_key: ["key"], by_expiresAt: ["expiresAt"] },
  cleanupJobs: { by_key: ["key"] },
  authEvents: { by_at: ["at"], by_userId: ["userId"], by_userId_actorUserId: ["userId", "actorUserId"], by_expiresAt: ["expiresAt"] },
  authCodes: { by_codeHash: ["codeHash"], by_expiresAt: ["expiresAt"] },
  passkeys: { by_userId: ["userId"], by_credentialIdHash: ["credentialIdHash"] },
  organizations: { by_slug: ["slug"] },
  memberships: { by_organizationId_userId: ["organizationId", "userId"], by_userId: ["userId"], by_organizationId: ["organizationId"] },
  invitations: { by_tokenHash: ["tokenHash"], by_organizationId: ["organizationId"], by_expiresAt: ["expiresAt"] },
  emailChallenges: { by_linkHash: ["linkHash"], by_emailLower: ["emailLower"], by_expiresAt: ["expiresAt"], by_userId: ["userId"] },
  passwords: { by_accountId: ["accountId"] },
  secondFactors: { by_userId_kind: ["userId", "kind"], by_confirmedAt_createdAt: ["confirmedAt", "createdAt"] },
  signInChallenges: { by_challengeId: ["challengeId"], by_expiresAt: ["expiresAt"], by_userId: ["userId"] },
};

function exported(table: string): { fields: string[]; indexes: Record<string, string[]> } {
  const shape = (schema as Any).tables[table].export();
  const fields = Object.entries(shape.documentType.value as Record<string, { optional: boolean }>).map(
    ([name, field]) => `${name}${field.optional ? "?" : ""}`,
  );
  const indexes = Object.fromEntries((shape.indexes as { indexDescriptor: string; fields: string[] }[]).map((index) => [index.indexDescriptor, index.fields]));
  return { fields, indexes };
}

describe("component schema", () => {
  it("has exactly the tables of REQ-0020 and core, and no OAuth state or refresh token table", () => {
    const tables = Object.keys((schema as Any).tables).sort();
    expect(tables).toEqual(Object.keys(REQ_0020).sort());
    expect(tables).toEqual([...TABLE_NAMES].sort());
    for (const banned of ["oauthStates", "refreshTokens"]) expect(tables).not.toContain(banned);
  });

  it("has exactly the fields of REQ-0020 in each table, with the same optional fields", () => {
    for (const [table, fields] of Object.entries(REQ_0020)) {
      expect(exported(table).fields.sort(), table).toEqual([...fields].sort());
    }
  });

  it("has exactly the indexes of core's INDEXES and ARC-0005, besides the creation-time index", () => {
    for (const table of TABLE_NAMES) {
      const fromCore = Object.fromEntries(
        Object.entries(INDEXES[table] as Record<string, readonly string[]>)
          .filter(([name]) => name !== "by_creationTime")
          .map(([name, fields]) => [name, [...fields]]),
      );
      expect(exported(table).indexes, table).toEqual(fromCore);
      expect(exported(table).indexes, table).toEqual(ARC_0005_INDEXES[table]);
    }
  });
});

describe("component boundary", () => {
  it("has no http.ts, so the component defines no HTTP routes", () => {
    const routes = import.meta.glob(["../../src/component/**/http.*", "../../src/component/**/http/**"]);
    expect(Object.keys(routes)).toEqual([]);
  });

  const modules = import.meta.glob(["../../src/component/**/*.ts", "!../../src/component/_generated/**"], { eager: true }) as Record<
    string,
    Record<string, Any>
  >;

  const EXPECTED: Record<string, Record<string, "public mutation" | "public query" | "internal mutation">> = {
    mutations: Object.fromEntries(
      [
        "completeSignIn",
        "exchangeRefresh",
        "signOut",
        "reverifyStart",
        "revokeSession",
        "revokeAllSessions",
        "reverify",
        "banUser",
        "unbanUser",
        "setPublicMetadata",
        "setPrivateMetadata",
        "deleteUserStart",
        "hitRateLimit",
        "recordEvent",
        "linkAccount",
        "unlinkAccount",
        "issueAuthCode",
        "redeemAuthCode",
        "addPasskey",
        "passkeySignIn",
        "renamePasskey",
        "removePasskey",
        "reverifyWithPasskey",
        "createOrganization",
        "updateOrganization",
        "deleteOrganization",
        "addMember",
        "setMemberRole",
        "removeMember",
        "leaveOrganization",
        "setActiveOrganization",
        "setOrganizationPublicMetadata",
        "setOrganizationPrivateMetadata",
        "createInvitation",
        "revokeInvitation",
        "acceptInvitation",
        "startEmailChallenge",
        "claimEmailChallenge",
        "completeEmailSignIn",
        "verifyPasskeySignUp",
        "completePasskeySignUp",
        "startAddEmail",
        "recordPasswordFailure",
        "checkResetCode",
        "passwordSignIn",
        "completePasswordReset",
        "changePassword",
        "completeAddEmail",
        "startReverifyCode",
        "reverifyWithPassword",
        "reverifyWithCode",
        "reverifyWithSecondFactor",
        "setDisplayName",
        "changeUsername",
        "startSecondFactor",
        "confirmSecondFactor",
        "acceptTotpStep",
        "consumeBackupCode",
        "regenerateBackupCodes",
        "removeSecondFactor",
        // The reseal's compare-and-set (review 20, ARC-0145).
        "resealSecondFactor",
        "completeSignInChallenge",
        "cancelSignInChallenge",
      ].map((name) => [name, "public mutation" as const]),
    ),
    queries: Object.fromEntries(
      [
        "getUser",
        "listUsers",
        "getSelf",
        "listSessions",
        "checkSession",
        "adminListUsers",
        "adminGetUser",
        "adminListSessions",
        "adminListEvents",
        "listPasskeys",
        "getPasskeyByCredentialHash",
        "getOrganization",
        "listOrganizations",
        "listMembers",
        "listMyOrganizations",
        "getMembership",
        "adminListOrganizations",
        "listInvitations",
        "previewInvitation",
        "readPassword",
        "readSecondFactor",
        // The reseal's page read (review 20, ARC-0145).
        "readSecondFactorPage",
        "readSignInChallenge",
        "readPasskeySignUp",
        "readUsernameSignIn",
      ].map(
        (name) => [name, "public query" as const],
      ),
    ),
    jobs: Object.fromEntries(
      ["cleanupBatch", "sweepRateLimits", "sweepAuthEvents", "sweepSessions", "sweepAuthCodes", "organizationCleanupBatch", "sweepInvitations", "sweepEmailChallenges", "sweepSecondFactors", "sweepSignInChallenges"].map((name) => [
        name,
        "internal mutation" as const,
      ]),
    ),
  };

  function kind(value: Any): string | null {
    if (typeof value !== "function" && (typeof value !== "object" || value === null)) return null;
    const type = value.isMutation ? "mutation" : value.isQuery ? "query" : value.isAction ? "action" : value.isHttp ? "http action" : null;
    if (type === null) return null;
    return `${value.isInternal ? "internal" : value.isPublic ? "public" : "unknown"} ${type}`;
  }

  const sources = import.meta.glob(["../../src/component/**/*.ts", "!../../src/component/_generated/**"], {
    eager: true,
    query: "?raw",
    import: "default",
  }) as Record<string, string>;

  it("imports only convex, core's storage entry and its own files", () => {
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(7);
    for (const [path, text] of Object.entries(sources)) {
      const specifiers = [...text.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1] as string);
      for (const specifier of specifiers) {
        expect(/^(convex\/(server|values)|@evo-auth\/core\/storage|\.\/[\w./]+\.js)$/.test(specifier), `${path} imports ${specifier}`).toBe(true);
      }
      expect(/\bimport\s*\(|\brequire\s*\(/.test(text), `${path} loads a module at run time`).toBe(false);
    }
  });

  it("reads no randomness, no environment and no second clock, fetches nothing and defines no cron", () => {
    for (const [path, text] of Object.entries(sources)) {
      const code = text.replace(/^\s*\/\/.*$/gm, "");
      for (const banned of [/Math\.random/, /\bcrypto\b/, /\bfetch\s*\(/, /process\.env/, /\bcronJobs\b/, /\baction\s*\(/, /httpAction/, /\bsetTimeout\b/]) {
        expect(banned.test(code), `${path} uses ${banned}`).toBe(false);
      }
      const clockReads = code.match(/Date\.now\(\)/g)?.length ?? 0;
      expect(clockReads, path).toBe(path.endsWith("/transaction.ts") ? 1 : 0);
    }
  });

  it("exposes each function with the visibility the design gives it, and no other function", () => {
    const found: Record<string, Record<string, string>> = {};
    for (const [path, module] of Object.entries(modules)) {
      const name = (path.split("/").pop() as string).replace(/\.ts$/, "");
      for (const [exportName, value] of Object.entries(module)) {
        const k = kind(value);
        if (k !== null) (found[name] ??= {})[exportName] = k;
      }
    }
    expect(found).toEqual(EXPECTED);
  });
});

// ---- the committed _generated files ----

/** The TypeScript type the Convex CLI writes for a validator, as its exported JSON describes it. */
function typeOf(validator: Any): string {
  switch (validator.type) {
    case "string":
    case "number":
    case "boolean":
    case "null":
    case "any":
      return validator.type;
    case "literal":
      return JSON.stringify(validator.value);
    case "union":
      return (validator.value as Any[]).map(typeOf).join("|");
    case "array":
      return `Array<${typeOf(validator.value)}>`;
    case "record":
      return `Record<${typeOf(validator.keys)},${typeOf(validator.values.fieldType)}>`;
    case "object":
      return `{${Object.entries(validator.value as Record<string, { fieldType: Any; optional: boolean }>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, field]) => `${key}${field.optional ? "?" : ""}:${typeOf(field.fieldType)}`)
        .join(";")}}`;
    case "function":
      return `import("convex/server").FunctionHandle_future<${JSON.stringify(validator.fnType)},${typeOf(validator.args)},any>`;
    default:
      throw new Error(`no type for a ${String(validator.type)} validator`);
  }
}

/** Whitespace, trailing separators and leading union bars removed, so layout differences do not count. */
function normal(text: string): string {
  return text.replace(/\s+/g, "").replace(/;}/g, "}").replace(/:\|/g, ":").replace(/<\|/g, "<").replace(/,\|/g, ",");
}

/** The text between the bracket at `open` and its match. */
function balanced(text: string, open: number): string {
  const pairs: Record<string, string> = { "{": "}", "<": ">", "(": ")", "[": "]" };
  const stack: string[] = [];
  for (let i = open; i < text.length; i += 1) {
    const char = text[i] as string;
    if (char === "=" && text[i + 1] === ">") {
      i += 1;
      continue;
    }
    if (char in pairs) stack.push(pairs[char] as string);
    else if (char === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error("unbalanced generated text");
}

/** module -> function -> [kind, normalised argument type] from the generated ComponentApi. */
function generatedFunctions(): Record<string, Record<string, [string, string]>> {
  const start = generatedComponent.indexOf("{", generatedComponent.indexOf("export type ComponentApi"));
  const body = balanced(generatedComponent, generatedComponent.indexOf("{", start));
  const result: Record<string, Record<string, [string, string]>> = {};
  const moduleRe = /(^|\n)\s{4}(\w+): \{/g;
  for (let m = moduleRe.exec(body); m !== null; m = moduleRe.exec(body)) {
    const moduleBody = balanced(body, body.indexOf("{", m.index + m[0].length - 1));
    moduleRe.lastIndex = m.index + m[0].length + moduleBody.length;
    const fnRe = /(^|\n)\s{6}(\w+): FunctionReference</g;
    for (let f = fnRe.exec(moduleBody); f !== null; f = fnRe.exec(moduleBody)) {
      const generics = balanced(moduleBody, f.index + f[0].length - 1);
      fnRe.lastIndex = f.index + f[0].length + generics.length;
      const kindMatch = /^\s*"(\w+)",\s*"(\w+)",/.exec(generics);
      const argsStart = generics.indexOf("{");
      (result[m[2] as string] ??= {})[f[2] as string] = [`${kindMatch?.[1]} ${kindMatch?.[2]}`, normal(`{${balanced(generics, argsStart)}}`)];
    }
  }
  return result;
}

describe("committed _generated files", () => {
  const modules = import.meta.glob(["../../src/component/*.ts", "!../../src/component/schema.ts", "!../../src/component/convex.config.ts"], {
    eager: true,
  }) as Record<string, Record<string, Any>>;

  it("api.ts lists every function module of the component, and nothing else", () => {
    const listed = [...generatedApi.matchAll(/import type \* as (\w+) from "\.\.\/(\w+)\.js";/g)].map((m) => m[2]).sort();
    const present = Object.keys(modules)
      .map((path) => (path.split("/").pop() as string).replace(/\.ts$/, ""))
      .sort();
    expect(listed).toEqual(present);
  });

  it("component.ts declares exactly the public functions, each with the arguments its validator accepts", () => {
    const expected: Record<string, Record<string, [string, string]>> = {};
    for (const [path, module] of Object.entries(modules)) {
      const name = (path.split("/").pop() as string).replace(/\.ts$/, "");
      for (const [exportName, value] of Object.entries(module)) {
        if (!value?.isPublic || !(value.isMutation || value.isQuery)) continue;
        (expected[name] ??= {})[exportName] = [`${value.isMutation ? "mutation" : "query"} internal`, normal(typeOf(JSON.parse(value.exportArgs())))];
      }
    }
    expect(Object.keys(expected.mutations ?? {}).length).toBe(63);
    expect(Object.keys(expected.queries ?? {}).length).toBe(25);
    expect(generatedFunctions()).toEqual(expected);
  });
});
