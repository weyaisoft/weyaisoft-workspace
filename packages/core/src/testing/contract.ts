// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The storage contract suite (TST-0039): one suite that any adapter must pass. It takes the test functions it needs
// as arguments, so core's own tests and the Convex component's tests run it with their own runner and core gains no
// dependency. Each case lists the operations it calls. It is pending while any of them is still a stub, and switches
// on by itself as soon as the task that builds the last of them replaces the stub, so no flow task edits the suite.
// A candidate is always made by verifyRefresh with a key the suite generates; the suite never casts a value into
// VerifiedCandidate.

import {
  base64urlEncode,
  codeChallengeS256,
  deriveRefreshMacKey,
  newCodeVerifier,
  newNonce,
  newSessionId,
  nonceHash,
  randomBytes,
  refreshToken,
  sha256,
  verifyRefresh,
} from "../crypto/index.js";
import { accountSubject } from "../ratelimit/index.js";
import {
  FLOW_FAMILIES,
  OPERATION_NAMES,
  TABLE_NAMES,
  flows,
  isNotBuiltError,
  isOperationBuilt,
  type AuthCodeGrant,
  type Doc,
  type Hooks,
  type OperationName,
  type OrganizationActor,
  type OrganizationPolicy,
  type SignInProfile,
  type Storage,
  type StorageSettings,
  type SweepOutcome,
  type TableName,
  type Transaction,
  type VerifiedCandidate,
} from "../storage/index.js";
// The passkey operations' input types are not names of the storage entry: an adapter needs only the record and
// answer types (ARC-0076, ARC-0077).
import type { EmailProof, PasskeyAssertion, PasskeyRegistration, SecondStepProof } from "../storage/operations.js";
import { prefixRange } from "../storage/records.js";

/** The test functions the suite needs; vitest's describe and it fit. */
export interface ContractTestApi {
  describe(name: string, body: () => void): void;
  it: {
    (name: string, body: () => Promise<void> | void): void;
    skip(name: string, body?: () => Promise<void> | void): void;
  };
}

/** What the suite needs of an adapter besides the storage operations. */
export interface StorageContractAdapter extends Storage {
  readonly clock: { now(): number; set(ms: number): void; advance(ms: number): void };
  readonly jobs: { list(): readonly unknown[]; runNext(): Promise<unknown> };
  /** Runs `fn` as one operation, in turn with the others, all at once or not at all. */
  transact<R>(fn: (tx: Transaction) => Promise<R>): Promise<R>;
}

export interface StorageContractOptions {
  readonly hooks?: Hooks;
  readonly settings?: Partial<StorageSettings>;
}

/** Which cases ran and which are pending because an operation they call is not built. */
export interface StorageContractReport {
  readonly cases: readonly string[];
  readonly pending: readonly string[];
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  check(a === b, `${what}: expected ${b}, got ${a}`);
}

async function refused(call: Promise<unknown>, what: string): Promise<unknown> {
  try {
    await call;
  } catch (error) {
    return error;
  }
  throw new Error(`${what}: expected the call to be refused, but it succeeded`);
}

/** The id rule of the transaction interface's insert: every id an adapter returns is short, plain ASCII. */
const MAX_ID_LENGTH = 64;
const ID_RULE = `every id an adapter returns is at most ${MAX_ID_LENGTH} ASCII characters`;

function checkId(id: unknown, what: string): void {
  const ok = typeof id === "string" && id.length <= MAX_ID_LENGTH && [...id].every((character) => character.charCodeAt(0) < 0x80);
  check(ok, `${what}: ${ID_RULE}${typeof id === "string" ? ` (this id has ${id.length} characters)` : ""}`);
}

// Every row the suite reads back is also checked for the id rule, so the ids of each table a flow writes are covered.
async function rows<T extends TableName>(adapter: StorageContractAdapter, table: T): Promise<Doc<T>[]> {
  const found = await adapter.transact((tx) => tx.query(table, "by_creationTime"));
  for (const row of found) checkId(row._id, `a row of ${table}`);
  return found;
}

const idle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

let refreshKey: Promise<CryptoKey> | undefined;
/** A refresh MAC key from a secret made here, so no key or secret is written in the suite. */
function macKey(): Promise<CryptoKey> {
  refreshKey ??= deriveRefreshMacKey(randomBytes(32));
  return refreshKey;
}

/** A sign-in profile with an avatar, so the cases that compare avatarUrl can tell a dropped value from null. */
function profile(): SignInProfile {
  return {
    provider: "github",
    providerUserId: `contract-${newNonce()}`,
    login: "contract-user",
    displayName: "Contract User",
    avatarUrl: "https://avatars.example.com/contract-user.png",
  };
}

/** The sign_in_account subject of a profile, made the way the signing pipeline makes it. */
function subjectOf(who: SignInProfile): Promise<string> {
  return accountSubject(who.provider, who.providerUserId);
}

/** A candidate for the token {sid}.{generation}.{nonce}, made the only way one can be: by verifyRefresh. */
async function candidate(sessionId: string, generation: number, nonce: string): Promise<VerifiedCandidate> {
  const key = await macKey();
  const value = await verifyRefresh(key, await refreshToken(key, sessionId, generation, nonce), sessionId);
  check(value !== null, "verifyRefresh refused a token the suite just made");
  return value;
}

interface SignedIn {
  readonly sessionId: string;
  readonly nonce: string;
  readonly userId: string;
}

async function signIn(adapter: StorageContractAdapter, who: SignInProfile = profile(), sessionId: string = newSessionId()): Promise<SignedIn> {
  const nonce = newNonce();
  const result = await adapter.completeSignIn(who, await subjectOf(who), "contract-agent", null, sessionId, await nonceHash(nonce));
  check(result.outcome === "signed_in", `completeSignIn: expected signed_in, got ${result.outcome}`);
  check(result.sessionId === sessionId && result.generation === 0, "completeSignIn returned another session id or a generation other than 0");
  return { sessionId, nonce, userId: result.userId };
}

const GRACE_SECONDS = 30;

type Probe = (adapter: StorageContractAdapter) => Promise<unknown>;

// A harmless call of each operation with ids that exist nowhere. A built flow answers with an outcome; it neither
// throws nor is a stub. An error from a stub of another operation the flow leans on is not this operation's failure,
// so it is let through here and caught by the cases that need that operation. completeSignIn has no probe: it needs
// a profile and a session id, and the sign-in cases below call it.
const PROBES: Readonly<Partial<Record<OperationName, Probe>>> = {
  recordEvent: (a) => a.recordEvent({ type: "redirect_fallback" }),
  sweepAuthEvents: (a) => a.sweepAuthEvents(),
  exchangeRefresh: async (a) => a.exchangeRefresh(newSessionId(), [], await nonceHash(newNonce())),
  signOut: (a) => a.signOut(newSessionId(), []),
  checkSession: (a) => a.checkSession(newSessionId()),
  listSessions: (a) => a.listSessions(newSessionId()),
  reverifyStart: (a) => a.reverifyStart(newSessionId(), []),
  reverify: (a) => a.reverify(newSessionId(), { provider: "github", providerUserId: newNonce() }),
  revokeSession: (a) => a.revokeSession(newSessionId(), "admin"),
  revokeAllSessions: (a) => a.revokeAllSessions("users:0"),
  deleteUserStart: (a) => a.deleteUserStart("users:0"),
  cleanupBatch: (a) => a.cleanupBatch("users:0"),
  banUser: (a) => a.banUser("users:0"),
  unbanUser: (a) => a.unbanUser("users:0"),
  setPublicMetadata: (a) => a.setPublicMetadata("users:0", {}),
  setPrivateMetadata: (a) => a.setPrivateMetadata("users:0", {}),
  getUser: (a) => a.getUser("users:0"),
  listUsers: (a) => a.listUsers(null, 10),
  getSelf: (a) => a.getSelf(newSessionId()),
  hitRateLimit: (a) => a.hitRateLimit(`contract:${newNonce()}`, 5, 60),
  sweepRateLimits: (a) => a.sweepRateLimits(),
  sweepSessions: (a) => a.sweepSessions(),
  adminListUsers: (a) => a.adminListUsers({ search: null, banned: false, cursor: null }),
  adminGetUser: (a) => a.adminGetUser("users:0"),
  adminListSessions: (a) => a.adminListSessions("users:0"),
  adminListEvents: (a) => a.adminListEvents({ userId: null, cursor: null }),
  linkAccount: (a) => a.linkAccount(newSessionId(), profile(), 600),
  unlinkAccount: (a) => a.unlinkAccount("users:0", { provider: "github", providerUserId: newNonce() }, newSessionId()),
  issueAuthCode: async (a) => a.issueAuthCode(newSessionId(), [], (await newCode()).grant),
  redeemAuthCode: async (a) => a.redeemAuthCode((await newCode()).grant.codeHash),
  sweepAuthCodes: (a) => a.sweepAuthCodes(),
  listPasskeys: (a) => a.listPasskeys("users:0"),
  getPasskeyByCredentialHash: (a) => a.getPasskeyByCredentialHash("h".repeat(43)),
  addPasskey: async (a) => a.addPasskey(newSessionId(), await registrationFor(), 600),
  passkeySignIn: async (a) => a.passkeySignIn(assertionOf(await registrationFor(), "users:0", 0), "contract-agent", null, newSessionId(), await nonceHash(newNonce())),
  renamePasskey: (a) => a.renamePasskey("users:0", "passkeys:0", "Passkey"),
  removePasskey: (a) => a.removePasskey({ userId: "users:0", actorUserId: "users:1" }, "passkeys:0"),
  reverifyWithPasskey: async (a) => a.reverifyWithPasskey(newSessionId(), assertionOf(await registrationFor(), null, 0)),
};

/**
 * A registration as the register route hands it over after verifying the browser's response: a credential id of 32
 * random bytes in base64url, its SHA-256 in base64url, and random bytes standing in for the COSE key, which storage
 * keeps as text and never parses.
 */
async function registrationFor(): Promise<PasskeyRegistration> {
  const credentialId = base64urlEncode(randomBytes(32));
  return {
    credentialId,
    credentialIdHash: base64urlEncode(await sha256(credentialId)),
    publicKey: base64urlEncode(randomBytes(77)),
    algorithm: -7,
    signCount: 0,
    transports: ["internal"],
    backupEligible: false,
    backedUp: false,
    name: "Passkey on Windows",
  };
}

/** An assertion for a registered credential, as a verify route hands it over: the hash, a counter, the flags and a handle. */
function assertionOf(
  registration: PasskeyRegistration,
  userHandle: string | null,
  signCount: number,
  flags: { readonly backupEligible?: boolean; readonly backedUp?: boolean } = {},
): PasskeyAssertion {
  return {
    credentialIdHash: registration.credentialIdHash,
    signCount,
    backupEligible: flags.backupEligible ?? registration.backupEligible,
    backedUp: flags.backedUp ?? registration.backedUp,
    userHandle,
  };
}

/** A passkeys row with every field, for the cases that write rows directly. */
function passkeyRow(userId: string, credentialIdHash: string, now: number) {
  return {
    userId,
    credentialId: `id-${credentialIdHash.slice(0, 8)}`,
    credentialIdHash,
    publicKey: "pQECAyYgASFYIA",
    algorithm: -257,
    signCount: 7,
    transports: ["internal", "hybrid"],
    backupEligible: true,
    backedUp: false,
    name: "Contract Passkey",
    createdAt: now,
  };
}

/** A client the code cases bind codes to, and a redirect_uri on its origin with a path and a query. */
const CODE_CLIENT = "https://app.example.com";
const CODE_REDIRECT = "https://app.example.com/auth/evo/callback?from=contract";

/** A hub code as the authorize route makes one: 32 random bytes, the SHA-256 of which is all a row may hold. */
async function newCode(): Promise<{ readonly code: string; readonly grant: AuthCodeGrant }> {
  const code = base64urlEncode(randomBytes(32));
  return {
    code,
    grant: {
      codeHash: base64urlEncode(await sha256(code)),
      clientId: CODE_CLIENT,
      redirectUri: CODE_REDIRECT,
      codeChallenge: await codeChallengeS256(newCodeVerifier()),
      nonce: newNonce(),
    },
  };
}

/** An authCodes row with every field, for the cases that write rows directly; `expiresAt` decides the sweep. */
function codeRow(codeHash: string, expiresAt: number) {
  return {
    codeHash,
    clientId: CODE_CLIENT,
    redirectUri: CODE_REDIRECT,
    codeChallenge: "c".repeat(43),
    nonce: "n",
    userId: "users:1",
    authTime: 1,
    expiresAt,
  };
}

/** A value with every object's keys in sorted order, so outcomes compare whatever order an adapter hands back. */
function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortedKeys((value as Record<string, unknown>)[key])]),
  );
}

/** A sweep's outcome as its members in a fixed order, since an adapter may hand back an object with its keys reordered. */
function swept(result: SweepOutcome): [string, number, boolean] {
  return [result.outcome, result.deleted, result.more];
}

/** A session row with every required field, for the cases that write rows directly; `purgeAt` decides the sweep. */
function sessionRow(userId: string, purgeAt: number, now: number) {
  return {
    sessionId: newSessionId(),
    userId,
    createdAt: now,
    lastActiveAt: now,
    expiresAt: now + 1,
    purgeAt,
    eventsUntil: now,
    userAgent: "contract-agent",
    currentGeneration: 0,
    currentNonceHashes: ["h"],
  };
}

function organizationRow(slug: string, now: number) {
  return {
    name: "Contract Organisation",
    slug,
    imageUrl: null,
    createdBy: "users:1",
    createdAt: now,
    updatedAt: now,
    publicMetadata: {},
    privateMetadata: {},
    memberCount: 0,
  };
}

function membershipRow(organizationId: string, userId: string, now: number, role = "admin") {
  return { organizationId, userId, role, createdAt: now, updatedAt: now };
}

function invitationRow(organizationId: string, tokenHash: string, now: number) {
  return { organizationId, role: "member", tokenHash, invitedBy: "users:1", issuer: "api" as const, createdAt: now, expiresAt: now + 1 };
}

/** An emailChallenges row with every required field, for the cases that write rows directly. */
function challengeRow(linkHash: string, emailLower: string, expiresAt: number) {
  return { purpose: "sign_in" as const, emailLower, codeHash: "c".repeat(43), linkHash, attempts: 0, binding: "b".repeat(22), expiresAt };
}

/** A keyed hash as a route would make one: 32 random bytes in base64url. The suite never needs the real key. */
function randomHash(): string {
  return base64urlEncode(randomBytes(32));
}

/**
 * A stored password hash in core's format, made up for the suite: storage checks only its shape and never derives, so
 * no password or pepper stands behind it (ARC-0100).
 */
const CONTRACT_PASSWORD_HASH = "$evo-pbkdf2-sha256$i=600000$p=1$AAAAAAAAAAAAAAAAAAAAAA$BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA";

/** Another stored hash of the same shape, for a change, a reset or a rehash. */
function passwordHashOf(seed: string): string {
  return `$evo-pbkdf2-sha256$i=600000$p=1$${base64urlEncode(randomBytes(16))}$${seed.repeat(43).slice(0, 42)}A`;
}

/** An emailChallenges row nothing was sent for: no hashes. */
function unsentRow(emailLower: string, expiresAt: number) {
  return { purpose: "sign_in" as const, emailLower, attempts: 0, binding: "b".repeat(22), expiresAt };
}

/** A challenge's input with a fresh binding, for an address. */
function challengeInput(emailLower: string) {
  return { purpose: "sign_in" as const, emailLower, binding: base64urlEncode(randomBytes(16)) };
}

/**
 * Runs the contract against the adapters `createAdapter` makes, a fresh one for each case. Returns which cases are
 * registered and which are pending.
 */
export function runStorageContract(
  createAdapter: (options: StorageContractOptions) => StorageContractAdapter,
  api: ContractTestApi,
): StorageContractReport {
  const cases: string[] = [];
  const pending: string[] = [];

  function contractCase(name: string, needs: readonly OperationName[], body: () => Promise<void>): void {
    cases.push(name);
    if (needs.every(isOperationBuilt)) {
      api.it(name, body);
    } else {
      pending.push(name);
      api.it.skip(name, body);
    }
  }
  const always = (name: string, body: () => Promise<void>): void => contractCase(name, [], body);

  // Sign-in and a refresh exchange write audit events and count a rate-limit bucket inside their own transaction, so
  // a case that calls either also needs recordEvent and hitRateLimit. Nothing else is listed: a case does not wait
  // for an operation it never calls, such as listSessions.
  const SIGN_IN_FLOWS: readonly OperationName[] = ["completeSignIn", "recordEvent", "hitRateLimit"];
  const EXCHANGE_FLOWS: readonly OperationName[] = [...SIGN_IN_FLOWS, "exchangeRefresh"];
  const REUSE_FLOWS: readonly OperationName[] = [...EXCHANGE_FLOWS, "checkSession"];

  api.describe("storage contract", () => {
    // Cases that need no flow: they run against the transaction interface directly.
    always("has every named operation, as a flow function and on the adapter", async () => {
      const adapter = createAdapter({});
      for (const name of OPERATION_NAMES) {
        check(typeof flows[name] === "function", `the registry has no flow function for ${name}`);
        check(typeof adapter[name] === "function", `the adapter has no operation ${name}`);
      }
      const named = Object.values(FLOW_FAMILIES).flat().sort();
      same(named, [...OPERATION_NAMES].sort(), "the flow families list every operation once");
    });

    always("returns ids of at most 64 ASCII characters from insert, in every table", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const inserted = await adapter.transact(async (tx) => ({
        users: await tx.insert("users", {
          displayName: "Contract User",
          avatarUrl: null,
          createdAt: now,
          updatedAt: now,
          publicMetadata: {},
          privateMetadata: {},
        }),
        accounts: await tx.insert("accounts", { userId: "users:1", provider: "github", providerUserId: "42", login: "a", linkedAt: now }),
        sessions: await tx.insert("sessions", sessionRow("users:1", now + 2, now)),
        rateLimits: await tx.insert("rateLimits", { key: "id-rule", windowStart: 0, count: 1, expiresAt: now + 1 }),
        cleanupJobs: await tx.insert("cleanupJobs", { key: "id-rule", jobId: "job" }),
        authEvents: await tx.insert("authEvents", { type: "redirect_fallback", at: now, expiresAt: now + 1 }),
        authCodes: await tx.insert("authCodes", codeRow("i".repeat(43), now + 1)),
        passkeys: await tx.insert("passkeys", passkeyRow("users:1", "k".repeat(43), now)),
        organizations: await tx.insert("organizations", organizationRow("id-rule", now)),
        memberships: await tx.insert("memberships", membershipRow("organizations:1", "users:1", now)),
        invitations: await tx.insert("invitations", invitationRow("organizations:1", "t".repeat(43), now)),
        emailChallenges: await tx.insert("emailChallenges", challengeRow("l".repeat(43), "id-rule@example.com", now + 1)),
        passwords: await tx.insert("passwords", { userId: "users:1", accountId: "accounts:1", hash: CONTRACT_PASSWORD_HASH, failedCount: 0, updatedAt: now }),
        secondFactors: await tx.insert("secondFactors", {
          userId: "users:1",
          kind: "totp",
          secretSealed: base64urlEncode(randomBytes(55)),
          lastUsedStep: null,
          backupCodeHashes: [],
          createdAt: now,
        }),
        signInChallenges: await tx.insert("signInChallenges", {
          challengeId: "c".repeat(22),
          userId: "users:1",
          firstFactor: "password",
          bindingHash: "b".repeat(43),
          attempts: 0,
          setupOnly: false,
          expiresAt: now + 1,
          createdAt: now,
        }),
      }));
      same(Object.keys(inserted).sort(), [...TABLE_NAMES].sort(), "the tables the suite inserted into");
      for (const table of TABLE_NAMES) {
        checkId(inserted[table], `the id insert returned for ${table}`);
        same((await rows(adapter, table)).map((row) => row._id), [inserted[table]], `the id of the ${table} row as read back`);
      }
    });

    always("keeps the unique index of a provider account", async () => {
      const adapter = createAdapter({});
      const account = { userId: "users:1", provider: "github", providerUserId: "42", login: "a", linkedAt: 1 };
      await adapter.transact((tx) => tx.insert("accounts", account));
      await refused(adapter.transact((tx) => tx.insert("accounts", { ...account, userId: "users:2" })), "a second account");
      same((await rows(adapter, "accounts")).length, 1, "accounts after the refused insert");
      await adapter.transact((tx) => tx.insert("accounts", { ...account, provider: "other" }));
      await adapter.transact((tx) => tx.insert("accounts", { ...account, providerUserId: "43" }));
      same((await rows(adapter, "accounts")).length, 3, "accounts that differ in provider or provider user id");
    });

    always("keeps the unique index of a session id", async () => {
      const adapter = createAdapter({});
      const session = {
        sessionId: newSessionId(),
        userId: "users:1",
        createdAt: 1,
        lastActiveAt: 1,
        expiresAt: 2,
        purgeAt: 3,
        eventsUntil: 3,
        userAgent: "contract-agent",
        currentGeneration: 0,
        currentNonceHashes: ["h"],
      };
      await adapter.transact((tx) => tx.insert("sessions", session));
      await refused(adapter.transact((tx) => tx.insert("sessions", { ...session, userId: "users:2" })), "a session with an existing session id");
      const kept = await rows(adapter, "sessions");
      same(kept.length, 1, "sessions after the refused insert");
      same(kept[0]?.userId, "users:1", "the session the refused insert left alone");
      const other = await adapter.transact((tx) => tx.insert("sessions", { ...session, sessionId: newSessionId() }));
      check(typeof other === "string", "a session with another session id was refused");
    });

    always("applies an operation's writes all at once or not at all", async () => {
      const adapter = createAdapter({});
      const keep = await adapter.transact((tx) =>
        tx.insert("rateLimits", { key: "keep", windowStart: 0, count: 1, expiresAt: 10 }),
      );
      const drop = await adapter.transact((tx) =>
        tx.insert("rateLimits", { key: "drop", windowStart: 0, count: 1, expiresAt: 20 }),
      );
      const boom = new Error("contract: the operation fails midway");
      const error = await refused(
        adapter.transact(async (tx) => {
          await tx.insert("rateLimits", { key: "new", windowStart: 0, count: 1, expiresAt: 30 });
          await tx.patch("rateLimits", keep, { count: 99 });
          await tx.delete("rateLimits", drop);
          await tx.schedule(0, { operation: "sweepRateLimits" });
          throw boom;
        }),
        "an operation that throws midway",
      );
      check(error === boom, "the error the operation threw did not reach its caller");
      const after = await rows(adapter, "rateLimits");
      same(after.map((row) => [row.key, row.count]), [["keep", 1], ["drop", 1]], "the rows after the failed operation");
      same(adapter.jobs.list().length, 0, "the jobs after the failed operation");
      await adapter.transact(async (tx) => {
        await tx.insert("rateLimits", { key: "new", windowStart: 0, count: 1, expiresAt: 30 });
        await tx.patch("rateLimits", keep, { count: 2 });
        await tx.delete("rateLimits", drop);
      });
      same((await rows(adapter, "rateLimits")).map((row) => [row.key, row.count]), [["keep", 2], ["new", 1]], "the rows after the committed operation");
    });

    always("lets an operation read its own writes", async () => {
      const adapter = createAdapter({});
      await adapter.transact(async (tx) => {
        const id = await tx.insert("rateLimits", { key: "own", windowStart: 0, count: 1, expiresAt: 5 });
        same((await tx.get("rateLimits", id))?.key, "own", "get inside the operation");
        same((await tx.query("rateLimits", "by_key", { eq: ["own"] })).length, 1, "query inside the operation");
        await tx.patch("rateLimits", id, { count: 2 });
        same((await tx.get("rateLimits", id))?.count, 2, "get after a patch inside the operation");
      });
    });

    always("runs one operation at a time, and a failure does not block the next", async () => {
      const adapter = createAdapter({});
      const order: string[] = [];
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const first = adapter.transact(async () => {
        order.push("first:start");
        await gate;
        order.push("first:end");
        throw new Error("contract: the first operation fails");
      });
      const second = adapter.transact(async () => {
        order.push("second:start");
      });
      await idle();
      same(order, ["first:start"], "the second operation must wait for the first");
      release();
      await refused(first, "the first operation");
      await second;
      same(order, ["first:start", "first:end", "second:start"], "the order of the operations");
    });

    always("loses no update when operations start together", async () => {
      const adapter = createAdapter({});
      await adapter.transact((tx) => tx.insert("rateLimits", { key: "counter", windowStart: 0, count: 0, expiresAt: 1 }));
      const bump = (i: number): Promise<void> =>
        adapter.transact(async (tx) => {
          const [row] = await tx.query("rateLimits", "by_key", { eq: ["counter"] });
          check(row !== undefined, "the counter row is missing");
          await idle();
          await tx.patch("rateLimits", row._id, { count: row.count + 1 });
          if (i % 5 === 0) throw new Error("contract: this increment is discarded");
        });
      const results = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => bump(i)));
      same(results.filter((r) => r.status === "rejected").length, 5, "the increments that fail");
      same((await rows(adapter, "rateLimits"))[0]?.count, 20, "the counter after 25 increments, 5 of them discarded");
    });

    always("reads the time from the adapter's clock and takes no time argument", async () => {
      const adapter = createAdapter({});
      adapter.clock.set(1_700_000_000_000);
      const seen = await adapter.transact(async (tx) => {
        const id = await tx.insert("rateLimits", { key: "t", windowStart: 0, count: 1, expiresAt: 1 });
        return { now: tx.now(), created: (await tx.get("rateLimits", id))?._creationTime };
      });
      same(seen, { now: 1_700_000_000_000, created: 1_700_000_000_000 }, "the time inside the operation");
      adapter.clock.advance(5_000);
      same(await adapter.transact(async (tx) => tx.now()), 1_700_000_005_000, "the time after the clock moves");
    });

    always("gives one operation one time throughout, even when the clock moves during it", async () => {
      const adapter = createAdapter({});
      adapter.clock.set(1_700_000_000_000);
      const seen = await adapter.transact(async (tx) => {
        const first = tx.now();
        adapter.clock.advance(7_000);
        const second = tx.now();
        const id = await tx.insert("rateLimits", { key: "one-time", windowStart: 0, count: 1, expiresAt: 1 });
        return { first, second, created: (await tx.get("rateLimits", id))?._creationTime };
      });
      same(seen, { first: 1_700_000_000_000, second: 1_700_000_000_000, created: 1_700_000_000_000 }, "the times inside one operation");
      same(await adapter.transact(async (tx) => tx.now()), 1_700_000_007_000, "the time the next operation sees");
    });

    always("answers an index query by equality, range, order, limit and cursor", async () => {
      const adapter = createAdapter({});
      await adapter.transact(async (tx) => {
        for (const [i, expiresAt] of [10, 20, 30, 40, 50].entries()) {
          await tx.insert("rateLimits", { key: `k${i}`, windowStart: 0, count: 1, expiresAt });
        }
      });
      const keys = (found: readonly { key: string }[]): string[] => found.map((row) => row.key);
      const query = (range: Parameters<Transaction["query"]>[2]) =>
        adapter.transact(async (tx) => keys(await tx.query("rateLimits", "by_expiresAt", range)));
      same(await query({ lte: 30 }), ["k0", "k1", "k2"], "lte");
      same(await query({ lt: 30 }), ["k0", "k1"], "lt");
      same(await query({ gt: 10, lt: 50, order: "desc" }), ["k3", "k2", "k1"], "gt, lt and desc");
      same(await query({ gte: 40 }), ["k3", "k4"], "gte");
      same(await query({ eq: [30] }), ["k2"], "eq");
      same(await query({ limit: 2 }), ["k0", "k1"], "limit");
      const all = await adapter.transact((tx) => tx.query("rateLimits", "by_expiresAt"));
      same(await query({ limit: 2, after: all[1]?._id as string }), ["k2", "k3"], "after");
      await refused(adapter.transact((tx) => tx.query("rateLimits", "by_nothing" as never)), "an unknown index");
    });

    contractCase("pages with a cursor through rows tied on every index field and the creation time, skipping and repeating none", ["listUsers"], async () => {
      const adapter = createAdapter({});
      const user = (displayName: string) => ({ displayName, avatarUrl: null, createdAt: 0, updatedAt: 0, publicMetadata: {}, privateMetadata: {} });
      const limit = (key: string, expiresAt: number) => ({ key, windowStart: 0, count: 1, expiresAt });
      // Rows written by one operation share its creation time in an adapter that stamps the operation's time; the
      // rows written by the operations before and after them do not.
      await adapter.transact(async (tx) => {
        await tx.insert("users", user("first"));
        await tx.insert("rateLimits", limit("first", 10));
      });
      adapter.clock.advance(1_000);
      await adapter.transact(async (tx) => {
        for (let i = 0; i < 5; i += 1) {
          await tx.insert("users", user(`tied-${i}`));
          await tx.insert("rateLimits", limit(`tied-${i}`, 20));
        }
      });
      adapter.clock.advance(1_000);
      await adapter.transact(async (tx) => {
        await tx.insert("users", user("last"));
        await tx.insert("rateLimits", limit("last", 30));
      });
      const ids = (found: readonly { _id: string }[]): string[] => found.map((row) => row._id);
      const scans = [
        { table: "users", index: "by_creationTime" },
        { table: "rateLimits", index: "by_expiresAt" },
        { table: "rateLimits", index: "by_creationTime" },
      ] as const;
      for (const { table, index } of scans) {
        for (const order of ["asc", "desc"] as const) {
          const what = `${table}.${index} ${order}`;
          const all = ids(await adapter.transact((tx) => tx.query(table, index as never, { order })));
          same(new Set(all).size, 7, `the distinct rows of ${what}`);
          const paged: string[] = [];
          for (let page = 0; page <= all.length; page += 1) {
            const after = paged[paged.length - 1];
            const found = ids(await adapter.transact((tx) => tx.query(table, index as never, after === undefined ? { order, limit: 1 } : { order, limit: 1, after })));
            if (found.length === 0) break;
            paged.push(...found);
          }
          same(paged, all, `the rows paged one at a time through ${what}`);
        }
      }
      const users: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page <= 7; page += 1) {
        const result: Awaited<ReturnType<StorageContractAdapter["listUsers"]>> = await adapter.listUsers(cursor, 1);
        users.push(...ids(result.users));
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      same(users, ids(await rows(adapter, "users")), "the users listUsers lists one per page");
    });

    always("orders a missing field before any value, and finds exactly the rows without it by equality with undefined", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const event = (actorUserId: string | undefined) => ({
        type: "user_banned" as const,
        userId: "users:absent-order",
        ...(actorUserId === undefined ? {} : { actorUserId }),
        at: now,
        expiresAt: now + 1,
      });
      // Written with values first, so an index that kept insertion order would put them first.
      const inserted = await adapter.transact(async (tx) => ({
        b: await tx.insert("authEvents", event("users:b")),
        a: await tx.insert("authEvents", event("users:a")),
        none1: await tx.insert("authEvents", event(undefined)),
        none2: await tx.insert("authEvents", event(undefined)),
      }));
      const ids = (range: Parameters<Transaction["query"]>[2]) =>
        adapter.transact(async (tx) => (await tx.query("authEvents", "by_userId_actorUserId", range)).map((row) => row._id));
      same(await ids({ eq: ["users:absent-order"] }), [inserted.none1, inserted.none2, inserted.a, inserted.b], "ascending: missing first, then by value");
      same(await ids({ eq: ["users:absent-order"], order: "desc" }), [inserted.b, inserted.a, inserted.none2, inserted.none1], "descending: missing last");
      same(await ids({ eq: ["users:absent-order", undefined] }), [inserted.none1, inserted.none2], "equality with undefined");
      same(await ids({ eq: ["users:absent-order", undefined], limit: 1 }), [inserted.none1], "equality with undefined and a limit");
      same(await ids({ eq: ["users:absent-order"], gt: "" }), [inserted.a, inserted.b], "a range above the empty string leaves out the missing field");
    });

    // TST-0109 (ARC-0057): the after cursor (ARC-0005) over the order the case above states, where the cursor row or
    // the rows around it lack the indexed field. Six rows lack actorUserId and five hold it; within each group rows tie on every index field and on the
    // creation time. With 11 rows, pages of 3 and of 5 put a boundary inside each group and, ascending with 3 and
    // descending with 5, exactly between the two; pages of 1 put one everywhere.
    always("pages with a cursor over rows without the indexed field, both ways and from a cursor without it, skipping and repeating none", async () => {
      const adapter = createAdapter({});
      const userId = "users:paging-b";
      const event = (who: string, actorUserId: string | undefined) => ({
        type: "user_banned" as const,
        userId: who,
        ...(actorUserId === undefined ? {} : { actorUserId }),
        at: adapter.clock.now(),
        expiresAt: adapter.clock.now() + 1,
      });
      const add = (tx: Transaction, actorUserId: string | undefined) => tx.insert("authEvents", event(userId, actorUserId));
      // Values and missing fields interleaved, so neither insertion order nor the creation time alone gives the order.
      const first = await adapter.transact(async (tx) => {
        await tx.insert("authEvents", event("users:paging-a", undefined));
        const b1 = await add(tx, "users:b");
        const m1 = await add(tx, undefined);
        const a1 = await add(tx, "users:a");
        const m2 = await add(tx, undefined);
        const a2 = await add(tx, "users:a");
        const m3 = await add(tx, undefined);
        await tx.insert("authEvents", event("users:paging-c", undefined));
        return { b1, m1, a1, m2, a2, m3 };
      });
      adapter.clock.advance(1_000);
      const second = await adapter.transact(async (tx) => ({ a3: await add(tx, "users:a"), m4: await add(tx, undefined), m5: await add(tx, undefined) }));
      adapter.clock.advance(1_000);
      const third = await adapter.transact(async (tx) => ({ m6: await add(tx, undefined), b2: await add(tx, "users:b") }));
      const missing = [first.m1, first.m2, first.m3, second.m4, second.m5, third.m6];
      const ascending = [...missing, first.a1, first.a2, second.a3, first.b1, third.b2];
      const descending = [...ascending].reverse();
      same(new Set(ascending).size, 11, "the distinct rows the case wrote");

      const page = (order: "asc" | "desc", limit: number, after: string | undefined) =>
        adapter.transact(async (tx) =>
          (await tx.query("authEvents", "by_userId_actorUserId", after === undefined ? { eq: [userId], order, limit } : { eq: [userId], order, limit, after })).map((row) => row._id),
        );
      const walk = async (order: "asc" | "desc", limit: number, start: string | undefined, what: string): Promise<string[]> => {
        const paged: string[] = [];
        for (let pages = 0; pages <= ascending.length; pages += 1) {
          const found = await page(order, limit, paged[paged.length - 1] ?? start);
          check(found.length <= limit, `${what}: a page of ${found.length} rows with a limit of ${limit}`);
          if (found.length === 0) break;
          paged.push(...found);
        }
        same(new Set(paged).size, paged.length, `${what}: rows repeated`);
        return paged;
      };
      for (const [order, expected] of [["asc", ascending], ["desc", descending]] as const) {
        for (const limit of [1, 3, 5]) {
          same(await walk(order, limit, undefined, `${order}, limit ${limit}`), expected, `the rows paged ${order} with a limit of ${limit}, from no cursor`);
          for (const start of missing) {
            const what = `${order}, limit ${limit}, after the missing-field row ${missing.indexOf(start) + 1}`;
            same(await walk(order, limit, start, what), expected.slice(expected.indexOf(start) + 1), `the rows paged ${what}`);
          }
        }
      }
    });

    always("finds accounts by exact equality on loginLower and emailLower, ties in insertion order, and no row without the field", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const account = (n: number, lower: { loginLower?: string; emailLower?: string }) => ({
        userId: `users:search-${n}`,
        provider: "github",
        providerUserId: `search-${n}`,
        login: `Login-${n}`,
        linkedAt: now,
        ...lower,
      });
      const inserted = await adapter.transact(async (tx) => ({
        both: await tx.insert("accounts", account(1, { loginLower: "same", emailLower: "same@example.com" })),
        none: await tx.insert("accounts", account(2, {})),
        login: await tx.insert("accounts", account(3, { loginLower: "same" })),
        longer: await tx.insert("accounts", account(4, { loginLower: "same-but-longer", emailLower: "same@example.com.uk" })),
      }));
      const ids = (index: "by_loginLower" | "by_emailLower", range: Parameters<Transaction["query"]>[2]) =>
        adapter.transact(async (tx) => (await tx.query("accounts", index, range)).map((row) => row._id));
      same(await ids("by_loginLower", { eq: ["same"] }), [inserted.both, inserted.login], "loginLower equality, in insertion order");
      same(await ids("by_loginLower", { eq: ["same"], limit: 1 }), [inserted.both], "loginLower equality with a limit");
      same(await ids("by_emailLower", { eq: ["same@example.com"] }), [inserted.both], "emailLower equality, no longer value");
      same(await ids("by_loginLower", { eq: ["Same"] }), [], "equality is exact: another letter case is another value");
      same(await ids("by_emailLower", { eq: ["same@example"] }), [], "equality is exact: a prefix is no match");
    });

    always("finds accounts by the prefix range core computes on loginLower and emailLower, non-ASCII text included, and pages through it", async () => {
      // Review 14 section 15.2: the admin search reads [searchForm(term), next) through the index, and every adapter
      // orders text the same way, so the range holds exactly the forms that start with the term.
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const account = (n: number, loginLower: string, emailLower: string) => ({
        userId: `users:prefix-${n}`,
        provider: "github",
        providerUserId: `prefix-${n}`,
        login: `Login-${n}`,
        linkedAt: now,
        loginLower,
        emailLower,
      });
      const inserted = await adapter.transact(async (tx) => ({
        zoey: await tx.insert("accounts", account(1, "zoëy", "zoë@example.com")),
        plain: await tx.insert("accounts", account(2, "zoe", "zoe@example.com")),
        diaeresis: await tx.insert("accounts", account(3, "zoë", "zoë.b@example.com")),
        bound: await tx.insert("accounts", account(4, "zoì", "日本@example.com")),
        acute: await tx.insert("accounts", account(5, "zoé", "日本語@example.com")),
        past: await tx.insert("accounts", account(6, "zp", "旦@example.com")),
        none: await tx.insert("accounts", { userId: "users:prefix-7", provider: "github", providerUserId: "prefix-7", login: "zoë-old", linkedAt: now }),
      }));
      const ids = (index: "by_loginLower" | "by_emailLower", term: string, page: { limit?: number; after?: string } = {}) =>
        adapter.transact(async (tx) => (await tx.query("accounts", index, { ...prefixRange(term), ...page })).map((row) => row._id));
      same(prefixRange("ZOË"), { gte: "zoë", lt: "zoì" }, "the range of a term ending in a non-ASCII character");
      same(await ids("by_loginLower", "ZOË"), [inserted.diaeresis, inserted.zoey], "a non-ASCII prefix in any letter case, its bound left out");
      const zo = [inserted.plain, inserted.acute, inserted.diaeresis, inserted.zoey, inserted.bound];
      same(await ids("by_loginLower", "zo"), zo, "an ASCII prefix finds the non-ASCII forms after it, in code point order");
      same(await ids("by_emailLower", "zoë"), [inserted.diaeresis, inserted.zoey], "a non-ASCII email prefix");
      same(await ids("by_emailLower", "日本"), [inserted.bound, inserted.acute], "a prefix of three-byte characters");
      same(await ids("by_emailLower", "日"), [inserted.bound, inserted.acute], "a one-character prefix, the next character's form left out");
      same(await ids("by_loginLower", "zoì"), [inserted.bound], "the bound's own form is found by its own prefix");
      const paged: string[] = [];
      for (let pages = 0; pages <= zo.length; pages += 1) {
        const last = paged[paged.length - 1];
        const found = await ids("by_loginLower", "zo", last === undefined ? { limit: 2 } : { limit: 2, after: last });
        if (found.length === 0) break;
        paged.push(...found);
      }
      same(paged, zo, "the prefix range paged two at a time with after");
    });

    contractCase("cleanupBatch deletes the user's own events and keeps those an admin wrote, reading no kept row",["deleteUserStart", "cleanupBatch", "recordEvent"], async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const userId = await adapter.transact((tx) =>
        tx.insert("users", { displayName: "Kept", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} }),
      );
      await adapter.transact(async (tx) => {
        for (let i = 0; i < 3; i += 1) await tx.insert("authEvents", { type: "user_banned", userId, actorUserId: "users:admin", at: now, expiresAt: now + 1_000 });
        await tx.insert("authEvents", { type: "user_unbanned", userId, at: now, expiresAt: now + 1_000 });
      });
      same((await adapter.deleteUserStart(userId, "users:admin")).outcome, "started", "deleteUserStart by an admin");
      const result = await adapter.cleanupBatch(userId);
      same([result.outcome, result.deleted], ["done", 1], "the cleanup deletes only the event without an actor");
      const left = (await rows(adapter, "authEvents")).filter((row) => row.userId === userId);
      same(left.length, 5, "the three admin events and the two deleteUserStart wrote remain");
      check(left.every((row) => row.actorUserId === "users:admin"), "every kept event carries the admin's id");
      same([(await adapter.cleanupBatch(userId)).outcome], ["done"], "a second run finds nothing to read");
    });

    always("keeps a job list: pending until it runs, discarded with a failed operation", async () => {
      const adapter = createAdapter({});
      const id = await adapter.transact((tx) => tx.schedule(0, { operation: "sweepAuthEvents" }));
      same(await adapter.transact((tx) => tx.jobPending(id)), true, "the scheduled job is pending");
      same(adapter.jobs.list().length, 1, "the job list");
      try {
        await adapter.jobs.runNext();
      } catch (error) {
        // While the audit family is a stub the job itself fails with not_built; any other failure is a real one.
        if (!isNotBuiltError(error)) throw error;
      }
      same(await adapter.transact((tx) => tx.jobPending(id)), false, "the job after it ran");
      same(await adapter.jobs.runNext(), null, "running the next job of an empty list");
    });

    // Cases that run the flows: each is pending until every operation it calls is built.
    for (const operation of OPERATION_NAMES) {
      const probe = PROBES[operation];
      if (probe === undefined) continue;
      contractCase(`${operation}: returns an outcome and is not a stub`, [operation], async () => {
        const adapter = createAdapter({});
        let result: unknown;
        try {
          result = await probe(adapter);
        } catch (error) {
          if (isNotBuiltError(error)) return;
          throw new Error(`${operation} threw instead of returning an outcome: ${error instanceof Error ? error.message : "not an Error"}`);
        }
        const shaped =
          result === null ||
          (typeof result === "object" && ("outcome" in result || ("users" in result && "nextCursor" in result)));
        check(shaped, `${operation} returned neither an outcome nor a record`);
      });
    }

    contractCase("sign-in keeps one user and one account for one provider account", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({});
      const who = profile();
      await signIn(adapter, who);
      await signIn(adapter, who);
      same((await rows(adapter, "accounts")).length, 1, "accounts after two sign-ins by one provider account");
      same((await rows(adapter, "users")).length, 1, "users after two sign-ins by one provider account");
      same((await rows(adapter, "sessions")).length, 2, "sessions after two sign-ins");
    });

    // The email fields (ARC-0044, REQ-0095): display data written beside login, never read to find a user.
    contractCase("sign-in writes email and emailVerified with loginLower and emailLower beside login and email, and a later sign-in updates all four", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({});
      const who = { ...profile(), login: "Contract-User", email: "Contract.User@Example.COM", emailVerified: true };
      const first = await signIn(adapter, who);
      const display = async () => {
        const [account] = await rows(adapter, "accounts");
        const [user] = await rows(adapter, "users");
        return [account?.login, account?.loginLower, account?.email, account?.emailLower, account?.emailVerified, user?.email];
      };
      same(await display(), ["Contract-User", "contract-user", "Contract.User@Example.COM", "contract.user@example.com", true, "Contract.User@Example.COM"], "the fields after the first sign-in");
      const second = await signIn(adapter, { ...who, login: "CONTRACT-user", email: "Other@Example.ORG", emailVerified: false });
      same(second.userId, first.userId, "the user of the second sign-in");
      same(await display(), ["CONTRACT-user", "contract-user", "Other@Example.ORG", "other@example.org", false, "Other@Example.ORG"], "the fields after the second sign-in");
      await signIn(adapter, { ...who, login: "CONTRACT-user", email: undefined, emailVerified: undefined });
      const [account] = await rows(adapter, "accounts");
      const [user] = await rows(adapter, "users");
      same([account?.email, account?.emailLower, account?.emailVerified, user?.email], [undefined, undefined, false, undefined], "the fields after a sign-in with no email");
    });

    contractCase("two provider accounts asserting the same verified email are two users", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({});
      const email = "same.person@example.com";
      const a = await signIn(adapter, { ...profile(), email, emailVerified: true });
      const b = await signIn(adapter, { ...profile(), provider: "other", email, emailVerified: true });
      check(a.userId !== b.userId, "two provider accounts with one verified email were given one user");
      same((await rows(adapter, "users")).length, 2, "users after two provider accounts with one email");
      same((await rows(adapter, "accounts")).map((row) => row.emailLower), [email, email], "the email of each account");
    });

    contractCase("an account row written without the email fields is stored, has no emailVerified, and gets loginLower at its next sign-in", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const who = { ...profile(), login: "Old-Login" };
      await adapter.transact(async (tx) => {
        const userId = await tx.insert("users", { displayName: who.displayName, avatarUrl: who.avatarUrl, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
        await tx.insert("accounts", { userId, provider: who.provider, providerUserId: who.providerUserId, login: who.login, linkedAt: now });
      });
      const [old] = await rows(adapter, "accounts");
      same([old?.email, old?.emailVerified, old?.loginLower, old?.emailLower], [undefined, undefined, undefined, undefined], "the old row as stored");
      await signIn(adapter, who);
      const [after] = await rows(adapter, "accounts");
      same([after?._id, after?.login, after?.loginLower, after?.emailVerified], [old?._id, "Old-Login", "old-login", false], "the old row after its next sign-in");
    });

    contractCase("users.email follows the primary account, the earliest linked, and not a later one", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({});
      const primary = { ...profile(), email: "first@example.com" };
      const { userId } = await signIn(adapter, primary);
      const later = { ...profile(), provider: "other", email: "second@example.com" };
      adapter.clock.advance(1_000);
      const linkedAt = adapter.clock.now();
      await adapter.transact((tx) => tx.insert("accounts", { userId, provider: later.provider, providerUserId: later.providerUserId, login: later.login, linkedAt }));
      const throughLater = await signIn(adapter, later);
      same(throughLater.userId, userId, "the user a sign-in through the later account reaches");
      const email = async () => (await adapter.getUser(userId))?.email;
      same(await email(), "first@example.com", "users.email after a sign-in through the later account");
      await signIn(adapter, { ...primary, email: "changed@example.com" });
      same(await email(), "changed@example.com", "users.email after a sign-in through the primary account");
    });

    // Explicit linking and unlinking (ARC-0048, REQ-0096, TST-0093): never by email, one account per provider per user.
    const LINK_FLOWS: readonly OperationName[] = [...SIGN_IN_FLOWS, "reverify", "linkAccount", "checkSession"];
    const LINK_WINDOW_SECONDS = 600;

    /** Every table's rows, for the cases that check an operation wrote nothing. */
    const everything = async (adapter: StorageContractAdapter): Promise<string> =>
      JSON.stringify(await Promise.all(TABLE_NAMES.map((table) => rows(adapter, table))));

    /** Signs a user in and reverifies the session through the account it signed in with, as the reverify callback does. */
    async function verifiedUser(adapter: StorageContractAdapter, who: SignInProfile = profile()): Promise<SignedIn> {
      const signed = await signIn(adapter, who);
      const outcome = await adapter.reverify(signed.sessionId, { provider: who.provider, providerUserId: who.providerUserId });
      same(outcome.outcome, "reverified", "reverify of the session's own account");
      return signed;
    }

    const lastVerifiedAt = async (adapter: StorageContractAdapter, sessionId: string): Promise<number | undefined> => {
      const check = await adapter.checkSession(sessionId);
      return check.outcome === "live" ? check.session.lastVerifiedAt : undefined;
    };

    contractCase("linkAccount links an account to a freshly reverified session's user, records account_linked with no session id, and clears lastVerifiedAt", LINK_FLOWS, async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      const sessionsBefore = JSON.stringify(await rows(adapter, "sessions"));
      const second = { ...profile(), provider: "other", login: "Second-Login", email: "Second@Example.com", emailVerified: true };
      same(await adapter.linkAccount(a.sessionId, second, LINK_WINDOW_SECONDS), { outcome: "linked" }, "the link");
      const accounts = (await rows(adapter, "accounts")).filter((row) => row.userId === a.userId);
      same(accounts.map((row) => [row.provider, row.providerUserId]), [["github", accounts[0]?.providerUserId], ["other", second.providerUserId]], "the user's accounts");
      const linked = accounts[1];
      same([linked?.login, linked?.loginLower, linked?.email, linked?.emailLower, linked?.emailVerified], ["Second-Login", "second-login", "Second@Example.com", "second@example.com", true], "the linked account's fields");
      const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "account_linked");
      same(events.map((row) => [row.userId, row.provider, row.providerUserId, row.sessionId]), [[a.userId, "other", second.providerUserId, undefined]], "the account_linked events");
      same(await lastVerifiedAt(adapter, a.sessionId), undefined, "lastVerifiedAt after the link");
      // Only lastVerifiedAt changed on the session row: no session was created, rotated or revoked.
      const after = (await rows(adapter, "sessions")).map(({ lastVerifiedAt: _dropped, ...rest }) => rest);
      const before = (JSON.parse(sessionsBefore) as Doc<"sessions">[]).map(({ lastVerifiedAt: _dropped, ...rest }) => rest);
      same(after, before, "the session rows apart from lastVerifiedAt");
      const throughSecond = await signIn(adapter, second);
      same(throughSecond.userId, a.userId, "the user a sign-in through the linked account reaches");
      same((await rows(adapter, "users")).length, 1, "users after signing in through both accounts");
    });

    contractCase("linkAccount refuses, writing nothing, without a fresh reverification, after one link has used it, for a stale one, and for an ended session", LINK_FLOWS, async () => {
      const adapter = createAdapter({});
      const fresh = await signIn(adapter);
      let snapshot = await everything(adapter);
      same(await adapter.linkAccount(fresh.sessionId, { ...profile(), provider: "other" }, LINK_WINDOW_SECONDS), { outcome: "refused" }, "a link from a session never reverified");
      same(await everything(adapter), snapshot, "the tables after that refusal");

      const a = await verifiedUser(adapter);
      same(await adapter.linkAccount(a.sessionId, { ...profile(), provider: "other" }, LINK_WINDOW_SECONDS), { outcome: "linked" }, "the first link");
      snapshot = await everything(adapter);
      same(await adapter.linkAccount(a.sessionId, { ...profile(), provider: "third" }, LINK_WINDOW_SECONDS), { outcome: "refused" }, "a second link on the same reverification");
      same(await everything(adapter), snapshot, "the tables after the second link");

      const b = await verifiedUser(adapter);
      adapter.clock.advance(LINK_WINDOW_SECONDS * 1000 + 1);
      snapshot = await everything(adapter);
      same(await adapter.linkAccount(b.sessionId, { ...profile(), provider: "other" }, LINK_WINDOW_SECONDS), { outcome: "refused" }, "a link one millisecond after the window");
      same(await everything(adapter), snapshot, "the tables after the stale link");

      const c = await verifiedUser(adapter);
      await adapter.revokeSession(c.sessionId, "self");
      snapshot = await everything(adapter);
      same(await adapter.linkAccount(c.sessionId, { ...profile(), provider: "other" }, LINK_WINDOW_SECONDS), { outcome: "refused" }, "a link whose sealed session has ended");
      same(await everything(adapter), snapshot, "the tables after the ended session's link");
    });

    contractCase("linkAccount refuses, writing nothing, for a banned user's session", [...LINK_FLOWS, "banUser"], async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      await adapter.banUser(a.userId);
      const snapshot = await everything(adapter);
      same(await adapter.linkAccount(a.sessionId, { ...profile(), provider: "other" }, LINK_WINDOW_SECONDS), { outcome: "refused" }, "a link from a banned user's session");
      same(await everything(adapter), snapshot, "the tables after the banned user's link");
    });

    contractCase("linkAccount refuses another user's account and a second account at one provider, and an account the user holds changes nothing", LINK_FLOWS, async () => {
      const adapter = createAdapter({});
      const ownerOfB = profile();
      const b = await signIn(adapter, ownerOfB);
      const a = await verifiedUser(adapter);
      let snapshot = await everything(adapter);
      same(await adapter.linkAccount(a.sessionId, ownerOfB, LINK_WINDOW_SECONDS), { outcome: "refused" }, "a link to user B's account");
      same(await everything(adapter), snapshot, "the tables after the link to B's account");
      same((await rows(adapter, "accounts")).find((row) => row.providerUserId === ownerOfB.providerUserId)?.userId, b.userId, "the owner of B's account");

      same(await adapter.linkAccount(a.sessionId, profile(), LINK_WINDOW_SECONDS), { outcome: "refused" }, "a second github account for user A");
      same(await everything(adapter), snapshot, "the tables after the second account at one provider");

      const [own] = (await rows(adapter, "accounts")).filter((row) => row.userId === a.userId);
      same(await adapter.linkAccount(a.sessionId, { ...profile(), providerUserId: own?.providerUserId ?? "" }, LINK_WINDOW_SECONDS), { outcome: "unchanged" }, "a link to the account A holds");
      same(await everything(adapter), snapshot, "the tables after the link to A's own account");
    });

    contractCase("unlinkAccount removes one of two accounts, recomputes users.email from the earliest remaining, and refuses the last, a missing and another user's account", [...LINK_FLOWS, "unlinkAccount"], async () => {
      const adapter = createAdapter({});
      const first = { ...profile(), email: "first@example.com" };
      const a = await verifiedUser(adapter, first);
      const second = { ...profile(), provider: "other", email: "second@example.com" };
      same(await adapter.linkAccount(a.sessionId, second, LINK_WINDOW_SECONDS), { outcome: "linked" }, "the link");
      const b = await signIn(adapter);
      const bAccount = (await rows(adapter, "accounts")).find((row) => row.userId === b.userId);

      let snapshot = await everything(adapter);
      same(await adapter.unlinkAccount(a.userId, { provider: bAccount?.provider ?? "", providerUserId: bAccount?.providerUserId ?? "" }, a.sessionId), { outcome: "not_found" }, "unlinking B's account from A");
      same(await adapter.unlinkAccount(a.userId, { provider: "github", providerUserId: newNonce() }, a.sessionId), { outcome: "not_found" }, "unlinking a missing account");
      same(await everything(adapter), snapshot, "the tables after the two not_found answers");

      same(await adapter.unlinkAccount(a.userId, { provider: first.provider, providerUserId: first.providerUserId }, a.sessionId), { outcome: "unlinked" }, "unlinking the primary account");
      same((await adapter.getUser(a.userId))?.email, "second@example.com", "users.email after the primary account is unlinked");
      same((await rows(adapter, "accounts")).filter((row) => row.userId === a.userId).map((row) => row.provider), ["other"], "A's accounts after the unlink");
      const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "account_unlinked");
      same(events.map((row) => [row.userId, row.provider, row.providerUserId, row.sessionId]), [[a.userId, "github", first.providerUserId, undefined]], "the account_unlinked events");

      snapshot = await everything(adapter);
      same(await adapter.unlinkAccount(a.userId, { provider: second.provider, providerUserId: second.providerUserId }, a.sessionId), { outcome: "last_account" }, "unlinking the last account");
      same(await everything(adapter), snapshot, "the tables after the last account's refusal");
    });

    contractCase("unlinkAccount from session A ends the user's sessions B and C with reason credential_removed and keeps A, and a later revoke-all ends A too", [...LINK_FLOWS, "unlinkAccount", "revokeAllSessions"], async () => {
      const adapter = createAdapter({});
      const first = profile();
      const a = await verifiedUser(adapter, first);
      const second = { ...profile(), provider: "other" };
      same(await adapter.linkAccount(a.sessionId, second, LINK_WINDOW_SECONDS), { outcome: "linked" }, "the link");
      const b = await signIn(adapter, first);
      const c = await signIn(adapter, first);
      const stranger = await signIn(adapter);
      same([b.userId, c.userId], [a.userId, a.userId], "the users of sessions B and C");
      adapter.clock.advance(60_000);

      same(await adapter.unlinkAccount(a.userId, { provider: second.provider, providerUserId: second.providerUserId }, a.sessionId), { outcome: "unlinked" }, "unlinking from session A");
      const outcomes = async (): Promise<string[]> => Promise.all([a, b, c, stranger].map(async (signed) => (await adapter.checkSession(signed.sessionId)).outcome));
      same(await outcomes(), ["live", "not_live", "not_live", "live"], "sessions A, B, C and another user's after the unlink");
      const revoked = (await rows(adapter, "authEvents")).filter((row) => row.type === "session_revoked");
      same(revoked.map((row) => [row.userId, row.reason, row.sessionId, row.actorUserId]), [[a.userId, "credential_removed", undefined, undefined]], "the session_revoked events");

      // A session from the same moment as the unlink would count as from before it.
      adapter.clock.advance(1_000);
      const d = await signIn(adapter, first);
      same((await adapter.checkSession(d.sessionId)).outcome, "live", "a session started after the unlink");
      adapter.clock.advance(1_000);
      same(await adapter.revokeAllSessions(a.userId), { outcome: "revoked" }, "a later sign-out everywhere");
      same([(await adapter.checkSession(a.sessionId)).outcome, (await adapter.checkSession(d.sessionId)).outcome], ["not_live", "not_live"], "sessions A and D after the later revoke-all");
    });

    contractCase("the admin's event list shows account_linked and account_unlinked with provider and providerUserId", [...LINK_FLOWS, "unlinkAccount", "adminListEvents"], async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      const second = { ...profile(), provider: "other" };
      await adapter.linkAccount(a.sessionId, second, LINK_WINDOW_SECONDS);
      await adapter.unlinkAccount(a.userId, { provider: second.provider, providerUserId: second.providerUserId }, a.sessionId);
      const page = await adapter.adminListEvents({ userId: a.userId, cursor: null });
      check(page.outcome === "page", "adminListEvents gave no page");
      const shown = page.events.filter((event) => event.type === "account_linked" || event.type === "account_unlinked");
      same(
        shown.map((event) => [event.type, event.userId, event.provider, event.providerUserId, "sessionId" in event]).sort(),
        [
          ["account_linked", a.userId, "other", second.providerUserId, false],
          ["account_unlinked", a.userId, "other", second.providerUserId, false],
        ],
        "the link events on the admin's page",
      );
    });

    // Passkeys (ARC-0076, ARC-0077, TST-0125): the table on every adapter, and the flows over it.
    const PASSKEY_FLOWS: readonly OperationName[] = [...SIGN_IN_FLOWS, "reverify", "checkSession", "addPasskey", "listPasskeys"];
    const PASSKEY_WINDOW_SECONDS = 600;

    /** Adds a passkey for a freshly reverified session's user and returns its registration and row id. */
    async function addedPasskey(adapter: StorageContractAdapter, signed: SignedIn, given?: Partial<PasskeyRegistration>): Promise<{ registration: PasskeyRegistration; id: string }> {
      const registration = { ...(await registrationFor()), ...given };
      const outcome = await adapter.addPasskey(signed.sessionId, registration, PASSKEY_WINDOW_SECONDS);
      check(outcome.outcome === "added", `addPasskey: expected added, got ${outcome.outcome}`);
      return { registration, id: outcome.id };
    }

    always("keeps the unique index of a passkey's credential hash, and reads passkeys through both indexes", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const first = passkeyRow("users:1", "h".repeat(43), now);
      await adapter.transact((tx) => tx.insert("passkeys", first));
      await refused(adapter.transact((tx) => tx.insert("passkeys", { ...first, userId: "users:2", credentialId: "other" })), "a second passkey with the same credential hash");
      same((await rows(adapter, "passkeys")).map((row) => row.userId), ["users:1"], "passkeys after the refused insert");
      await adapter.transact(async (tx) => {
        await tx.insert("passkeys", passkeyRow("users:1", "i".repeat(43), now));
        await tx.insert("passkeys", passkeyRow("users:2", "j".repeat(43), now));
      });
      const [byHash, byUser, stored] = await adapter.transact(async (tx) => [
        await tx.query("passkeys", "by_credentialIdHash", { eq: ["i".repeat(43)] }),
        await tx.query("passkeys", "by_userId", { eq: ["users:1"] }),
        await tx.query("passkeys", "by_credentialIdHash", { eq: ["h".repeat(43)] }),
      ]);
      same(byHash.map((row) => [row.userId, row.credentialIdHash]), [["users:1", "i".repeat(43)]], "the read by credential hash");
      same(byUser.map((row) => row.credentialIdHash), ["h".repeat(43), "i".repeat(43)], "the read by user, in insertion order");
      same(
        sortedKeys(stored.map(({ _id: _rowId, _creationTime: _rowTime, ...fields }) => fields)),
        sortedKeys([first]),
        "every field of a passkey row as read back, transports and both flags included",
      );
    });

    contractCase("addPasskey stores the credential for a freshly reverified session's user, records passkey_added with no session id, and clears lastVerifiedAt", [...PASSKEY_FLOWS, "getPasskeyByCredentialHash"], async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      const { registration, id } = await addedPasskey(adapter, a, { signCount: 3, transports: ["internal", "hybrid"], backupEligible: true, backedUp: true });
      const [row] = await rows(adapter, "passkeys");
      const events = (await rows(adapter, "authEvents")).filter((event) => event.type === "passkey_added");
      same(events.map((event) => [event.userId, event.sessionId, event.actorUserId]), [[a.userId, undefined, undefined]], "the passkey_added events");
      // The row and its event are written in one operation, so they carry the operation's one time.
      const addedAt = events[0]?.at;
      same(
        [row?._id, row?.userId, row?.credentialId, row?.credentialIdHash, row?.publicKey, row?.algorithm, row?.signCount, row?.transports, row?.backupEligible, row?.backedUp, row?.name, row?.createdAt, row?.lastUsedAt],
        [id, a.userId, registration.credentialId, registration.credentialIdHash, registration.publicKey, -7, 3, ["internal", "hybrid"], true, true, registration.name, addedAt, undefined],
        "the stored passkey",
      );
      same(await lastVerifiedAt(adapter, a.sessionId), undefined, "lastVerifiedAt after the add");
      same(
        sortedKeys(await adapter.listPasskeys(a.userId)),
        sortedKeys([{ id, credentialId: registration.credentialId, transports: ["internal", "hybrid"], name: registration.name, createdAt: addedAt, backupEligible: true, backedUp: true }]),
        "the user's passkeys as listPasskeys gives them",
      );
      same(sortedKeys(await adapter.getPasskeyByCredentialHash(registration.credentialIdHash)), sortedKeys({ publicKey: registration.publicKey, algorithm: -7 }), "the stored key by credential hash");
      same(await adapter.getPasskeyByCredentialHash((await registrationFor()).credentialIdHash), null, "the stored key of an unknown credential");
      same(await adapter.listPasskeys("users:0"), null, "the passkeys of a missing user");
    });

    contractCase("addPasskey refuses, writing nothing, without a fresh reverification, after one add has used it, for a stale one, an ended session and a banned user", [...PASSKEY_FLOWS, "revokeSession", "banUser"], async () => {
      const adapter = createAdapter({});
      const fresh = await signIn(adapter);
      let snapshot = await everything(adapter);
      same(await adapter.addPasskey(fresh.sessionId, await registrationFor(), PASSKEY_WINDOW_SECONDS), { outcome: "refused" }, "an add from a session never reverified");
      same(await everything(adapter), snapshot, "the tables after that refusal");

      const a = await verifiedUser(adapter);
      await addedPasskey(adapter, a);
      snapshot = await everything(adapter);
      same(await adapter.addPasskey(a.sessionId, await registrationFor(), PASSKEY_WINDOW_SECONDS), { outcome: "refused" }, "a second add on the same reverification");
      same(await everything(adapter), snapshot, "the tables after the second add");

      const b = await verifiedUser(adapter);
      adapter.clock.advance(PASSKEY_WINDOW_SECONDS * 1000 + 1);
      snapshot = await everything(adapter);
      same(await adapter.addPasskey(b.sessionId, await registrationFor(), PASSKEY_WINDOW_SECONDS), { outcome: "refused" }, "an add one millisecond after the window");
      same(await everything(adapter), snapshot, "the tables after the stale add");

      const c = await verifiedUser(adapter);
      await adapter.revokeSession(c.sessionId, "self");
      snapshot = await everything(adapter);
      same(await adapter.addPasskey(c.sessionId, await registrationFor(), PASSKEY_WINDOW_SECONDS), { outcome: "refused" }, "an add from an ended session");
      same(await everything(adapter), snapshot, "the tables after the ended session's add");

      const d = await verifiedUser(adapter);
      await adapter.banUser(d.userId);
      snapshot = await everything(adapter);
      same(await adapter.addPasskey(d.sessionId, await registrationFor(), PASSKEY_WINDOW_SECONDS), { outcome: "refused" }, "an add from a banned user's session");
      same(await everything(adapter), snapshot, "the tables after the banned user's add");
    });

    contractCase("addPasskey stores a user's 20th passkey and answers too_many for a 21st, writing nothing", PASSKEY_FLOWS, async () => {
      const adapter = createAdapter({});
      const first = profile();
      const a = await verifiedUser(adapter, first);
      const now = adapter.clock.now();
      await adapter.transact(async (tx) => {
        for (let i = 0; i < 19; i += 1) await tx.insert("passkeys", passkeyRow(a.userId, String(i).padStart(43, "p"), now));
      });
      await addedPasskey(adapter, a);
      same((await adapter.listPasskeys(a.userId))?.length, 20, "the user's passkeys after the 20th");
      same(await adapter.reverify(a.sessionId, { provider: first.provider, providerUserId: first.providerUserId }), { outcome: "reverified" }, "a fresh reverification");
      const snapshot = await everything(adapter);
      same(await adapter.addPasskey(a.sessionId, await registrationFor(), PASSKEY_WINDOW_SECONDS), { outcome: "too_many" }, "a 21st passkey");
      same(await everything(adapter), snapshot, "the tables after the 21st, the reverification kept");
    });

    contractCase("addPasskey refuses a credential already stored, for another user or the same one, writing nothing", PASSKEY_FLOWS, async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      const { registration } = await addedPasskey(adapter, a);
      const b = await verifiedUser(adapter);
      let snapshot = await everything(adapter);
      same(await adapter.addPasskey(b.sessionId, { ...registration, name: "Taken" }, PASSKEY_WINDOW_SECONDS), { outcome: "refused" }, "user B adding user A's credential");
      same(await everything(adapter), snapshot, "the tables after B's add");
      same(await adapter.reverify(a.sessionId, { provider: "github", providerUserId: (await rows(adapter, "accounts")).find((row) => row.userId === a.userId)?.providerUserId ?? "" }), { outcome: "reverified" }, "A's second reverification");
      snapshot = await everything(adapter);
      same(await adapter.addPasskey(a.sessionId, registration, PASSKEY_WINDOW_SECONDS), { outcome: "refused" }, "user A adding the same credential again");
      same(await everything(adapter), snapshot, "the tables after A's repeated add");
    });

    contractCase("passkeySignIn finds the user by the credential hash, starts a session as a sign-in does, and stores the counter, the flags and lastUsedAt", [...PASSKEY_FLOWS, "passkeySignIn"], async () => {
      const calls: string[] = [];
      const adapter = createAdapter({ hooks: { onSignIn: ({ user, sessionId }) => void calls.push(`${user._id} ${sessionId}`) } });
      const a = await verifiedUser(adapter);
      const { registration, id } = await addedPasskey(adapter, a, { signCount: 0 });
      calls.length = 0;
      adapter.clock.advance(5_000);
      const sessionId = newSessionId();
      const result = await adapter.passkeySignIn(assertionOf(registration, a.userId, 0, { backedUp: true }), "contract-agent", null, sessionId, await nonceHash(newNonce()));
      const user = await adapter.getUser(a.userId);
      const session = (await rows(adapter, "sessions")).find((row) => row.sessionId === sessionId);
      same(
        sortedKeys(result),
        sortedKeys({ outcome: "signed_in", sessionId, generation: 0, userId: a.userId, displayName: user?.displayName, avatarUrl: user?.avatarUrl, expiresAt: session?.expiresAt, createdAt: session?.createdAt, organization: null }),
        "the signed_in outcome",
      );
      same([session?.userId, session?.lastVerifiedAt, session?.currentGeneration], [a.userId, undefined, 0], "the new session");
      same(calls, [`${a.userId} ${sessionId}`], "the onSignIn calls");
      const signIns = (await rows(adapter, "authEvents")).filter((event) => event.type === "sign_in" && event.sessionId === sessionId);
      same(signIns.map((event) => event.userId), [a.userId], "the sign_in event of the passkey sign-in");
      const row = (await rows(adapter, "passkeys")).find((candidate) => candidate._id === id);
      same([row?.signCount, row?.backupEligible, row?.backedUp, row?.lastUsedAt], [0, false, true, session?.createdAt], "the passkey after the sign-in, lastUsedAt the sign-in's time");
    });

    contractCase("passkeySignIn refuses, writing nothing, an unknown credential, a missing or another user's handle, a banned or deleted user and a taken session id", [...PASSKEY_FLOWS, "passkeySignIn", "banUser", "deleteUserStart"], async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      const { registration } = await addedPasskey(adapter, a);
      const b = await signIn(adapter);
      const attempt = async (assertion: PasskeyAssertion, sessionId: string = newSessionId()) =>
        adapter.passkeySignIn(assertion, "contract-agent", null, sessionId, await nonceHash(newNonce()));
      let snapshot = await everything(adapter);
      same(await attempt(assertionOf(await registrationFor(), a.userId, 0)), { outcome: "refused" }, "an unknown credential");
      same(await attempt(assertionOf(registration, null, 0)), { outcome: "refused" }, "no user handle");
      same(await attempt(assertionOf(registration, b.userId, 0)), { outcome: "refused" }, "user B's handle on user A's passkey");
      same(await attempt(assertionOf(registration, a.userId, 0), b.sessionId), { outcome: "session_exists" }, "a session id already taken");
      same(await everything(adapter), snapshot, "the tables after the refusals");

      await adapter.banUser(a.userId);
      snapshot = await everything(adapter);
      same(await attempt(assertionOf(registration, a.userId, 0)), { outcome: "refused" }, "a banned user's passkey");
      same(await everything(adapter), snapshot, "the tables after the banned user's sign-in");

      const c = await verifiedUser(adapter);
      const cKey = await addedPasskey(adapter, c);
      await adapter.deleteUserStart(c.userId);
      snapshot = await everything(adapter);
      same(await attempt(assertionOf(cKey.registration, c.userId, 0)), { outcome: "refused" }, "a deleted user's passkey");
      same(await everything(adapter), snapshot, "the tables after the deleted user's sign-in");
    });

    contractCase("the counter rule: once the stored counter is non-zero, a returned one not above it, 0 included, is counter_regressed with nothing written; a stored 0 passes any", [...PASSKEY_FLOWS, "passkeySignIn"], async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      const { registration, id } = await addedPasskey(adapter, a, { signCount: 5 });
      const attempt = async (count: number) => (await adapter.passkeySignIn(assertionOf(registration, a.userId, count), "contract-agent", null, newSessionId(), await nonceHash(newNonce()))).outcome;
      const stored = async () => (await rows(adapter, "passkeys")).find((row) => row._id === id)?.signCount;
      const snapshot = await everything(adapter);
      same([await attempt(5), await attempt(4)], ["counter_regressed", "counter_regressed"], "a repeated and a lower counter");
      same(await everything(adapter), snapshot, "the tables after the regressed counters");
      same(await attempt(6), "signed_in", "a higher counter");
      same(await stored(), 6, "the counter after the higher one");
      const beforeZero = await everything(adapter);
      same(await attempt(0), "counter_regressed", "a counter of 0 against a stored 6");
      same(await everything(adapter), beforeZero, "the tables after the returned 0");
      same(await stored(), 6, "the counter after the refused 0");
      const synced = await verifiedUser(adapter);
      const zero = await addedPasskey(adapter, synced, { signCount: 0 });
      const syncedAttempt = async (count: number) =>
        (await adapter.passkeySignIn(assertionOf(zero.registration, synced.userId, count), "contract-agent", null, newSessionId(), await nonceHash(newNonce()))).outcome;
      same([await syncedAttempt(0), await syncedAttempt(0)], ["signed_in", "signed_in"], "a synced passkey reporting 0 twice");
      same(await syncedAttempt(3), "signed_in", "a stored 0 meeting a returned 3");
      same((await rows(adapter, "passkeys")).find((row) => row._id === zero.id)?.signCount, 3, "the counter stored from the first non-zero one");
      same(await syncedAttempt(0), "counter_regressed", "a 0 once the stored counter is 3");
    });

    contractCase("reverifyWithPasskey stamps the session as reverify does, only with the session user's own passkey", [...PASSKEY_FLOWS, "reverifyWithPasskey", "banUser"], async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      const { registration, id } = await addedPasskey(adapter, a, { signCount: 2 });
      const b = await verifiedUser(adapter);
      const bKey = await addedPasskey(adapter, b);
      adapter.clock.advance(1_000);
      let snapshot = await everything(adapter);
      same(await adapter.reverifyWithPasskey(a.sessionId, assertionOf(bKey.registration, b.userId, 0)), { outcome: "refused" }, "user B's passkey on user A's session");
      same(await adapter.reverifyWithPasskey(a.sessionId, assertionOf(registration, b.userId, 3)), { outcome: "refused" }, "user A's passkey with user B's handle");
      same(await adapter.reverifyWithPasskey(a.sessionId, assertionOf(registration, a.userId, 2)), { outcome: "counter_regressed" }, "a counter that did not move");
      same(await adapter.reverifyWithPasskey(a.sessionId, assertionOf(registration, a.userId, 0)), { outcome: "counter_regressed" }, "a counter of 0 against a stored 2");
      same(await adapter.reverifyWithPasskey(newSessionId(), assertionOf(registration, a.userId, 3)), { outcome: "refused" }, "an unknown session");
      same(await everything(adapter), snapshot, "the tables after the refusals");

      same(await adapter.reverifyWithPasskey(a.sessionId, assertionOf(registration, null, 3)), { outcome: "reverified" }, "user A's own passkey, with no handle returned");
      const reverified = (await rows(adapter, "authEvents")).filter((event) => event.type === "reverified" && event.sessionId === a.sessionId);
      same(reverified.length, 2, "the reverified events of A's session: the provider's and the passkey's");
      // The stamp and its event are one write, so they carry the operation's one time.
      const now = Math.max(...reverified.map((event) => event.at));
      const check = await adapter.checkSession(a.sessionId);
      same(check.outcome === "live" ? [check.session.lastVerifiedAt, check.session.lastActiveAt] : [], [now, now], "lastVerifiedAt and lastActiveAt after the passkey reverification");
      const row = (await rows(adapter, "passkeys")).find((candidate) => candidate._id === id);
      same([row?.signCount, row?.lastUsedAt], [3, now], "the passkey after the reverification");

      await adapter.banUser(b.userId);
      snapshot = await everything(adapter);
      same(await adapter.reverifyWithPasskey(b.sessionId, assertionOf(bKey.registration, b.userId, 0)), { outcome: "refused" }, "a banned user's reverification");
      same(await everything(adapter), snapshot, "the tables after the banned user's reverification");
    });

    contractCase("renamePasskey renames the user's own passkey and answers not_found for another user's", [...PASSKEY_FLOWS, "renamePasskey"], async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      const { id } = await addedPasskey(adapter, a);
      const b = await signIn(adapter);
      same(await adapter.renamePasskey(a.userId, id, "Work laptop"), { outcome: "renamed" }, "renaming A's passkey");
      same((await adapter.listPasskeys(a.userId))?.map((entry) => entry.name), ["Work laptop"], "A's passkey names after the rename");
      const snapshot = await everything(adapter);
      same(await adapter.renamePasskey(b.userId, id, "Stolen"), { outcome: "not_found" }, "user B renaming A's passkey");
      same(await adapter.renamePasskey(a.userId, `${id}x`, "Missing"), { outcome: "not_found" }, "renaming a missing passkey");
      same(await everything(adapter), snapshot, "the tables after the not_found answers");
      await refused(adapter.renamePasskey(a.userId, id, "x".repeat(65)), "a name of 65 characters");
      await refused(adapter.renamePasskey(a.userId, id, "line\nbreak"), "a name with a control character");
      same(await everything(adapter), snapshot, "the tables after the refused names");
    });

    contractCase("removePasskey by the user needs a recent reverification, by an admin it does not and records the actor, and neither removes the last way in", [...PASSKEY_FLOWS, "linkAccount", "unlinkAccount", "removePasskey"], async () => {
      const adapter = createAdapter({});
      const first = profile();
      const a = await verifiedUser(adapter, first);
      const one = await addedPasskey(adapter, a);
      same(await adapter.reverify(a.sessionId, { provider: first.provider, providerUserId: first.providerUserId }), { outcome: "reverified" }, "the second reverification");
      const two = await addedPasskey(adapter, a);
      // A's provider account can go now: passkeys remain as ways in.
      same(await adapter.unlinkAccount(a.userId, { provider: first.provider, providerUserId: first.providerUserId }, a.sessionId), { outcome: "unlinked" }, "unlinking the only account while passkeys remain");
      same((await adapter.getUser(a.userId))?.email, undefined, "users.email with no account left");

      let snapshot = await everything(adapter);
      same(await adapter.removePasskey({ sessionId: a.sessionId, maxAgeSeconds: PASSKEY_WINDOW_SECONDS }, one.id), { outcome: "refused" }, "the user's removal with no recent reverification");
      same(await everything(adapter), snapshot, "the tables after the refused removal");

      same(await adapter.reverifyWithPasskey(a.sessionId, assertionOf(one.registration, a.userId, 0)), { outcome: "reverified" }, "reverifying with the passkey to remove");
      const b = await verifiedUser(adapter);
      snapshot = await everything(adapter);
      same(await adapter.removePasskey({ sessionId: b.sessionId, maxAgeSeconds: PASSKEY_WINDOW_SECONDS }, one.id), { outcome: "not_found" }, "user B removing A's passkey");
      same(await everything(adapter), snapshot, "the tables after B's removal");

      same(await adapter.removePasskey({ sessionId: a.sessionId, maxAgeSeconds: PASSKEY_WINDOW_SECONDS }, one.id), { outcome: "removed" }, "the user's removal after reverifying");
      same((await adapter.listPasskeys(a.userId))?.map((entry) => entry.id), [two.id], "A's passkeys after the removal");
      check((await lastVerifiedAt(adapter, a.sessionId)) !== undefined, "the removal used up the reverification");

      snapshot = await everything(adapter);
      same(await adapter.removePasskey({ sessionId: a.sessionId, maxAgeSeconds: PASSKEY_WINDOW_SECONDS }, two.id), { outcome: "last_method" }, "the user removing their last way in");
      same(await adapter.removePasskey({ userId: a.userId, actorUserId: b.userId }, two.id), { outcome: "last_method" }, "an admin removing the user's last way in");
      same(await everything(adapter), snapshot, "the tables after the last-way-in refusals");

      const c = await verifiedUser(adapter);
      const cKey = await addedPasskey(adapter, c);
      same(await adapter.removePasskey({ userId: a.userId, actorUserId: b.userId }, cKey.id), { outcome: "not_found" }, "an admin naming another user's passkey");
      same(await adapter.removePasskey({ userId: c.userId, actorUserId: b.userId }, cKey.id), { outcome: "removed" }, "an admin's removal with no reverification");
      const removed = (await rows(adapter, "authEvents")).filter((event) => event.type === "passkey_removed");
      same(removed.map((event) => [event.userId, event.actorUserId, event.sessionId]), [[a.userId, undefined, undefined], [c.userId, b.userId, undefined]], "the passkey_removed events");
    });

    contractCase("removePasskey from session A ends the user's sessions B and C with reason credential_removed and keeps A; an admin's removal ends all three", [...PASSKEY_FLOWS, "removePasskey"], async () => {
      const adapter = createAdapter({});
      const first = profile();
      const a = await verifiedUser(adapter, first);
      const one = await addedPasskey(adapter, a);
      same(await adapter.reverify(a.sessionId, { provider: first.provider, providerUserId: first.providerUserId }), { outcome: "reverified" }, "the second reverification");
      const two = await addedPasskey(adapter, a);
      same(await adapter.reverify(a.sessionId, { provider: first.provider, providerUserId: first.providerUserId }), { outcome: "reverified" }, "the reverification before the removal");
      const b = await signIn(adapter, first);
      const c = await signIn(adapter, first);
      const admin = await signIn(adapter);
      adapter.clock.advance(60_000);

      same(await adapter.removePasskey({ sessionId: a.sessionId, maxAgeSeconds: PASSKEY_WINDOW_SECONDS }, one.id), { outcome: "removed" }, "the user's removal from session A");
      const outcomes = async (sessions: readonly SignedIn[]): Promise<string[]> => Promise.all(sessions.map(async (signed) => (await adapter.checkSession(signed.sessionId)).outcome));
      same(await outcomes([a, b, c, admin]), ["live", "not_live", "not_live", "live"], "sessions A, B, C and the admin's after the user's removal");

      adapter.clock.advance(1_000);
      const b2 = await signIn(adapter, first);
      const c2 = await signIn(adapter, first);
      same(await outcomes([a, b2, c2]), ["live", "live", "live"], "the user's three sessions before the admin's removal");
      adapter.clock.advance(1_000);
      same(await adapter.removePasskey({ userId: a.userId, actorUserId: admin.userId }, two.id), { outcome: "removed" }, "the admin's removal");
      same(await outcomes([a, b2, c2, admin]), ["not_live", "not_live", "not_live", "live"], "the user's three sessions and the admin's after the admin's removal");

      const revoked = (await rows(adapter, "authEvents")).filter((row) => row.type === "session_revoked");
      same(
        revoked.map((row) => [row.userId, row.reason, row.sessionId, row.actorUserId]),
        [
          [a.userId, "credential_removed", undefined, undefined],
          [a.userId, "credential_removed", undefined, admin.userId],
        ],
        "the session_revoked events",
      );
    });

    contractCase("unlinkAccount still refuses the last account of a user with no passkey", [...PASSKEY_FLOWS, "unlinkAccount"], async () => {
      const adapter = createAdapter({});
      const only = profile();
      const a = await signIn(adapter, only);
      const snapshot = await everything(adapter);
      same(await adapter.unlinkAccount(a.userId, { provider: only.provider, providerUserId: only.providerUserId }, a.sessionId), { outcome: "last_account" }, "unlinking the last account with no passkey");
      same(await everything(adapter), snapshot, "the tables after the refusal");
    });

    contractCase("cleanupBatch deletes a deleted user's passkeys with their other rows", [...PASSKEY_FLOWS, "deleteUserStart", "cleanupBatch"], async () => {
      const adapter = createAdapter({});
      const a = await verifiedUser(adapter);
      await addedPasskey(adapter, a);
      const b = await verifiedUser(adapter);
      const kept = await addedPasskey(adapter, b);
      same((await adapter.deleteUserStart(a.userId)).outcome, "started", "the deletion");
      same((await adapter.cleanupBatch(a.userId)).outcome, "done", "the cleanup");
      same((await rows(adapter, "passkeys")).map((row) => row._id), [kept.id], "the passkeys after the cleanup");
    });

    // Organisations (ARC-0081, ARC-0082, ARC-0086, ARC-0087, TST-0129): the three tables on every adapter, and the
    // flows with their permission checks and the last-manager rule.
    const ORG_FLOWS: readonly OperationName[] = [...SIGN_IN_FLOWS, "createOrganization", "getMembership"];
    const APP: OrganizationActor = { kind: "app" };
    const memberOf = (signed: SignedIn): OrganizationActor => ({ kind: "member", userId: signed.userId });
    const adminOf = (signed: SignedIn): OrganizationActor => ({ kind: "admin", userId: signed.userId });

    /** The default roles, a viewer who may read nothing and a moderator who may manage members only. */
    function orgPolicy(overrides: Partial<OrganizationPolicy> = {}): OrganizationPolicy {
      return {
        roles: {
          admin: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"],
          member: ["org:memberships:read"],
          viewer: [],
          moderator: ["org:memberships:manage"],
        },
        creatorRole: "admin",
        creation: "anyone",
        adminUserIds: [],
        createLimit: { limit: 10, windowSeconds: 600 },
        ...overrides,
      };
    }

    let slugs = 0;
    /** Creates an organisation through the server API for `owner`, who becomes its admin, and returns its id. */
    async function organizationFor(adapter: StorageContractAdapter, owner: SignedIn, policy: OrganizationPolicy = orgPolicy()): Promise<string> {
      slugs += 1;
      const created = await adapter.createOrganization(APP, owner.userId, { name: "Acme", slug: `acme-${slugs}`, imageUrl: null }, policy);
      check(created.outcome === "created", `createOrganization: expected created, got ${created.outcome}`);
      return created.organization.id;
    }

    async function joined(adapter: StorageContractAdapter, organizationId: string, role: string): Promise<SignedIn> {
      const signed = await signIn(adapter);
      same(await adapter.addMember(APP, organizationId, signed.userId, role, orgPolicy()), { outcome: "added" }, `adding a ${role}`);
      return signed;
    }

    always("keeps the unique indexes of an organisation's slug, a membership and an invitation's token hash", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      await adapter.transact((tx) => tx.insert("organizations", organizationRow("taken", now)));
      await refused(adapter.transact((tx) => tx.insert("organizations", organizationRow("taken", now))), "a second organisation with the same slug");
      await adapter.transact((tx) => tx.insert("memberships", membershipRow("organizations:9", "users:1", now)));
      await refused(adapter.transact((tx) => tx.insert("memberships", membershipRow("organizations:9", "users:1", now, "member"))), "a second membership of one user");
      await adapter.transact((tx) => tx.insert("memberships", membershipRow("organizations:9", "users:2", now)));
      await adapter.transact((tx) => tx.insert("invitations", invitationRow("organizations:9", "t".repeat(43), now)));
      await refused(adapter.transact((tx) => tx.insert("invitations", invitationRow("organizations:8", "t".repeat(43), now))), "a second invitation with the same hash");
      same(
        [(await rows(adapter, "organizations")).length, (await rows(adapter, "memberships")).length, (await rows(adapter, "invitations")).length],
        [1, 2, 1],
        "the rows after the refused inserts",
      );
      const byUser = await adapter.transact((tx) => tx.query("memberships", "by_userId", { eq: ["users:2"] }));
      same(byUser.map((row) => row.userId), ["users:2"], "a membership read through by_userId");
      const bySlug = await adapter.transact((tx) => tx.query("organizations", "by_slug", { eq: ["taken"] }));
      same(bySlug.length, 1, "an organisation read through by_slug");
    });

    contractCase("createOrganization makes the creator a member in creatorRole, records organization_created, and answers a taken slug plainly", ORG_FLOWS, async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const created = await adapter.createOrganization(memberOf(owner), owner.userId, { name: "Acme", slug: "acme", imageUrl: "https://img.example.com/a.png" }, orgPolicy());
      check(created.outcome === "created", `createOrganization: expected created, got ${created.outcome}`);
      same([created.organization.slug, created.organization.createdBy, "privateMetadata" in created.organization], ["acme", owner.userId, false], "the organisation a member sees");
      const membership = await adapter.getMembership(created.organization.id, owner.userId, orgPolicy());
      same([membership?.role, membership?.permissions.includes("org:memberships:manage")], ["admin", true], "the creator's membership");
      const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "organization_created");
      same(events.map((row) => [row.userId, row.organizationId, row.actorUserId]), [[owner.userId, created.organization.id, undefined]], "the creation event");
      const snapshot = await everything(adapter);
      same(await adapter.createOrganization(APP, owner.userId, { name: "Other", slug: "acme", imageUrl: null }, orgPolicy()), { outcome: "slug_taken" }, "a taken slug");
      same(await everything(adapter), snapshot, "the tables after the refusal");
    });

    contractCase("createOrganization refuses a banned or deleted creator, and a member naming someone else is a fault", [...ORG_FLOWS, "banUser", "deleteUserStart"], async () => {
      const adapter = createAdapter({});
      const banned = await signIn(adapter);
      const deleted = await signIn(adapter);
      await adapter.banUser(banned.userId);
      await adapter.deleteUserStart(deleted.userId);
      for (const who of [banned, deleted]) {
        same(await adapter.createOrganization(APP, who.userId, { name: "Acme", slug: "acme", imageUrl: null }, orgPolicy()), { outcome: "user_not_found" }, "an ended creator");
      }
      const other = await signIn(adapter);
      await refused(adapter.createOrganization(memberOf(other), banned.userId, { name: "Acme", slug: "acme", imageUrl: null }, orgPolicy()), "a member creating for another user");
      same((await rows(adapter, "organizations")).length, 0, "organisations after the refusals");
    });

    contractCase("creation 'admins' lets only listed admins create through the member's path, and the server API create for anyone", ORG_FLOWS, async () => {
      const adapter = createAdapter({});
      const admin = await signIn(adapter);
      const user = await signIn(adapter);
      const policy = orgPolicy({ creation: "admins", adminUserIds: [admin.userId] });
      same(await adapter.createOrganization(memberOf(user), user.userId, { name: "A", slug: "a", imageUrl: null }, policy), { outcome: "not_allowed" }, "a member who is not an admin");
      same((await adapter.createOrganization(memberOf(admin), admin.userId, { name: "B", slug: "b", imageUrl: null }, policy)).outcome, "created", "an admin");
      same((await adapter.createOrganization(APP, user.userId, { name: "C", slug: "c", imageUrl: null }, policy)).outcome, "created", "the server API for a user");
    });

    contractCase("the organization_create bucket counts a member's creations, not the server API's", [...ORG_FLOWS, "hitRateLimit"], async () => {
      const adapter = createAdapter({});
      const user = await signIn(adapter);
      const policy = orgPolicy({ createLimit: { limit: 2, windowSeconds: 600 } });
      for (const slug of ["a", "b"]) same((await adapter.createOrganization(memberOf(user), user.userId, { name: "A", slug, imageUrl: null }, policy)).outcome, "created", `creation ${slug}`);
      same(await adapter.createOrganization(memberOf(user), user.userId, { name: "A", slug: "a", imageUrl: null }, policy), { outcome: "rate_limited", retryAfterSeconds: 600 }, "a third creation, its slug taken as well");
      same((await adapter.createOrganization(memberOf(user), user.userId, { name: "A", slug: "c", imageUrl: null }, policy)).outcome, "rate_limited", "a third creation");
      same((await adapter.createOrganization(APP, user.userId, { name: "A", slug: "d", imageUrl: null }, policy)).outcome, "created", "the server API past the limit");
      adapter.clock.advance(600_000);
      same((await adapter.createOrganization(memberOf(user), user.userId, { name: "A", slug: "e", imageUrl: null }, policy)).outcome, "created", "a creation in the next window");
    });

    contractCase("a member acts only with a role that holds the permission; someone outside the organisation learns nothing", [...ORG_FLOWS, "addMember", "getOrganization", "listMembers", "updateOrganization", "deleteOrganization", "setMemberRole", "removeMember"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const viewer = await joined(adapter, id, "viewer");
      const member = await joined(adapter, id, "member");
      const outsider = await signIn(adapter);
      const policy = orgPolicy();
      const snapshot = await everything(adapter);
      same(await adapter.addMember(memberOf(member), id, outsider.userId, "member", policy), { outcome: "forbidden" }, "adding without org:memberships:manage");
      same(await adapter.setMemberRole(memberOf(member), id, viewer.userId, "admin", policy), { outcome: "forbidden" }, "changing a role without it");
      same(await adapter.removeMember(memberOf(member), id, viewer.userId, policy), { outcome: "forbidden" }, "removing someone without it");
      same(await adapter.updateOrganization(memberOf(member), id, { name: "Mine" }, policy), { outcome: "forbidden" }, "renaming without org:profile:manage");
      same(await adapter.deleteOrganization(memberOf(member), id, policy), { outcome: "forbidden" }, "deleting without org:profile:delete");
      same(await adapter.listMembers(memberOf(viewer), id, null, policy), { outcome: "forbidden" }, "listing without org:memberships:read");
      same((await adapter.listMembers(memberOf(member), id, null, policy)).outcome, "page", "listing with it");
      same((await adapter.getOrganization(memberOf(viewer), id, policy)).outcome, "found", "any member reads the organisation");
      for (const [what, call] of [
        ["reading", adapter.getOrganization(memberOf(outsider), id, policy)],
        ["listing", adapter.listMembers(memberOf(outsider), id, null, policy)],
        ["adding", adapter.addMember(memberOf(outsider), id, outsider.userId, "admin", policy)],
        ["deleting", adapter.deleteOrganization(memberOf(outsider), id, policy)],
      ] as const) {
        same(await call, { outcome: "not_found" }, `an outsider ${what}`);
      }
      same(await everything(adapter), snapshot, "the tables after the refusals");
    });

    contractCase("a role that is not in the policy holds no permission, and a banned member can do nothing", [...ORG_FLOWS, "addMember", "listMembers", "banUser"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const member = await joined(adapter, id, "member");
      const withoutMember = orgPolicy({ roles: { admin: ["org:memberships:manage"] } });
      same(await adapter.listMembers(memberOf(member), id, null, withoutMember), { outcome: "forbidden" }, "listing with a role the policy no longer has");
      same((await adapter.getMembership(id, member.userId, withoutMember))?.permissions, [], "that membership's permissions");
      await adapter.banUser(owner.userId);
      same(await adapter.addMember(memberOf(owner), id, member.userId, "admin", orgPolicy()), { outcome: "not_found" }, "a banned manager adding");
      same(await adapter.getMembership(id, owner.userId, orgPolicy()), null, "a banned user's membership");
    });

    contractCase("addMember adds an existing user with a role and records member_added; it refuses an unknown role, a missing user and a member", [...ORG_FLOWS, "addMember"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const user = await signIn(adapter);
      same(await adapter.addMember(memberOf(owner), id, user.userId, "owner", orgPolicy()), { outcome: "unknown_role" }, "a role not in the policy");
      same(await adapter.addMember(memberOf(owner), id, "users:missing", "member", orgPolicy()), { outcome: "user_not_found" }, "a user who does not exist");
      same(await adapter.addMember(memberOf(owner), id, user.userId, "member", orgPolicy()), { outcome: "added" }, "the addition");
      same(await adapter.addMember(memberOf(owner), id, user.userId, "admin", orgPolicy()), { outcome: "already_member" }, "adding them again");
      same((await adapter.getMembership(id, user.userId, orgPolicy()))?.role, "member", "the member's role");
      const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "member_added");
      same(events.map((row) => [row.userId, row.organizationId]), [[user.userId, id]], "the event");
    });

    contractCase("the last-manager rule refuses demoting, removing and leaving by the last manager, for a member, an admin and the server API", [...ORG_FLOWS, "addMember", "setMemberRole", "removeMember", "leaveOrganization"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const appAdmin = await signIn(adapter);
      const policy = orgPolicy({ adminUserIds: [appAdmin.userId] });
      const snapshot = await everything(adapter);
      for (const actor of [memberOf(owner), adminOf(appAdmin), APP]) {
        same(await adapter.setMemberRole(actor, id, owner.userId, "member", policy), { outcome: "last_manager" }, `demoting the last manager (${actor.kind})`);
        same(await adapter.removeMember(actor, id, owner.userId, policy), { outcome: "last_manager" }, `removing the last manager (${actor.kind})`);
      }
      same(await adapter.leaveOrganization(owner.userId, id, policy), { outcome: "last_manager" }, "the last manager leaving");
      same(await everything(adapter), snapshot, "the tables after the refusals");

      const moderator = await joined(adapter, id, "moderator");
      same(await adapter.setMemberRole(memberOf(owner), id, owner.userId, "member", policy), { outcome: "updated" }, "demoting once another member can manage members");
      same(await adapter.removeMember(memberOf(moderator), id, moderator.userId, policy), { outcome: "last_manager" }, "the moderator, now the last manager, removing themselves");
      same(await adapter.setMemberRole(adminOf(appAdmin), id, owner.userId, "admin", policy), { outcome: "updated" }, "an app admin repairing the organisation");
      same(await adapter.leaveOrganization(moderator.userId, id, policy), { outcome: "left" }, "the moderator leaving");
      same(await adapter.getMembership(id, moderator.userId, policy), null, "the moderator's membership after leaving");
      const changes = (await rows(adapter, "authEvents")).filter((row) => row.type === "member_role_changed" || row.type === "member_removed");
      same(
        changes.map((row) => [row.type, row.userId, row.actorUserId]),
        [
          ["member_role_changed", owner.userId, undefined],
          ["member_role_changed", owner.userId, appAdmin.userId],
          ["member_removed", moderator.userId, undefined],
        ],
        "the events, the app admin as actor on its own",
      );
    });

    contractCase("a member grants no role beyond their own, and changes or removes no member above it; app admins and the server API are exempt", [...ORG_FLOWS, "addMember", "setMemberRole", "removeMember"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const appAdmin = await signIn(adapter);
      const policy = orgPolicy({
        adminUserIds: [appAdmin.userId],
        roles: { ...orgPolicy().roles, manager: ["org:memberships:read", "org:memberships:manage"] },
      });
      const id = await organizationFor(adapter, owner, policy);
      const add = async (role: string): Promise<SignedIn> => {
        const signed = await signIn(adapter);
        same(await adapter.addMember(APP, id, signed.userId, role, policy), { outcome: "added" }, `adding a ${role}`);
        return signed;
      };
      const manager = await add("manager");
      const member = await add("member");
      const viewer = await add("viewer");
      const outsider = await signIn(adapter);
      const by = memberOf(manager);

      const snapshot = await everything(adapter);
      same(await adapter.setMemberRole(by, id, manager.userId, "admin", policy), { outcome: "forbidden" }, "a manager promoting themselves to admin");
      same(await adapter.addMember(by, id, outsider.userId, "admin", policy), { outcome: "forbidden" }, "a manager adding someone as admin");
      same(await adapter.setMemberRole(by, id, member.userId, "admin", policy), { outcome: "forbidden" }, "a manager giving a member a role above their own");
      same(await adapter.setMemberRole(by, id, owner.userId, "member", policy), { outcome: "forbidden" }, "a manager demoting an admin");
      same(await adapter.setMemberRole(by, id, owner.userId, "admin", policy), { outcome: "forbidden" }, "a manager setting an admin's role again");
      same(await adapter.removeMember(by, id, owner.userId, policy), { outcome: "forbidden" }, "a manager removing an admin");
      same(await everything(adapter), snapshot, "the tables after the refusals");

      same(await adapter.addMember(by, id, outsider.userId, "member", policy), { outcome: "added" }, "a manager adding a member");
      same(await adapter.setMemberRole(by, id, member.userId, "manager", policy), { outcome: "updated" }, "a manager giving their own role");
      same(await adapter.setMemberRole(by, id, member.userId, "viewer", policy), { outcome: "updated" }, "a manager demoting another manager");
      same(await adapter.removeMember(by, id, viewer.userId, policy), { outcome: "removed" }, "a manager removing a viewer");
      same(await adapter.setMemberRole(by, id, owner.userId, "manager", policy), { outcome: "forbidden" }, "still no change to an admin");

      same(await adapter.setMemberRole(adminOf(appAdmin), id, manager.userId, "admin", policy), { outcome: "updated" }, "an app admin promoting the manager");
      same(await adapter.setMemberRole(APP, id, member.userId, "admin", policy), { outcome: "updated" }, "the server API promoting a member");
      same(await adapter.removeMember(memberOf(outsider), id, outsider.userId, policy), { outcome: "removed" }, "a member leaving needs no rank");
    });

    contractCase("a manager whose user was deleted does not count toward the last-manager rule", [...ORG_FLOWS, "addMember", "setMemberRole", "deleteUserStart"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const second = await joined(adapter, id, "admin");
      await adapter.deleteUserStart(second.userId);
      same(await adapter.setMemberRole(APP, id, owner.userId, "member", orgPolicy()), { outcome: "last_manager" }, "demoting beside a deleted manager");
    });

    contractCase("updateOrganization changes the profile with org:profile:manage and refuses a slug another organisation holds", [...ORG_FLOWS, "updateOrganization", "getOrganization"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const otherId = await organizationFor(adapter, owner);
      const other = await adapter.getOrganization(APP, otherId, orgPolicy());
      check(other.outcome === "found", "the other organisation");
      same(await adapter.updateOrganization(memberOf(owner), id, { slug: other.organization.slug }, orgPolicy()), { outcome: "slug_taken" }, "a taken slug");
      adapter.clock.advance(1_000);
      const updated = await adapter.updateOrganization(memberOf(owner), id, { name: "Renamed", slug: "renamed", imageUrl: "https://img.example.com/r.png" }, orgPolicy());
      check(updated.outcome === "updated", `updateOrganization: expected updated, got ${updated.outcome}`);
      same([updated.organization.name, updated.organization.slug, updated.organization.imageUrl], ["Renamed", "renamed", "https://img.example.com/r.png"], "the new profile");
      check(updated.organization.updatedAt > updated.organization.createdAt, "updatedAt moves with a change");
    });

    contractCase("the server API sets the metadata and sees privateMetadata; a member sees publicMetadata only", [...ORG_FLOWS, "getOrganization", "setOrganizationPublicMetadata", "setOrganizationPrivateMetadata"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      same(await adapter.setOrganizationPublicMetadata(id, { plan: "pro" }), { outcome: "updated" }, "setting publicMetadata");
      same(await adapter.setOrganizationPrivateMetadata(id, { stripe: "cus_1" }), { outcome: "updated" }, "setting privateMetadata");
      same(await adapter.setOrganizationPublicMetadata("organizations:missing", {}), { outcome: "not_found" }, "a missing organisation");
      const asApp = await adapter.getOrganization(APP, id, orgPolicy());
      const asMember = await adapter.getOrganization(memberOf(owner), id, orgPolicy());
      check(asApp.outcome === "found" && asMember.outcome === "found", "both reads find it");
      same([asApp.organization.publicMetadata, asApp.organization.privateMetadata], [{ plan: "pro" }, { stripe: "cus_1" }], "the server API's view");
      same([asMember.organization.publicMetadata, "privateMetadata" in asMember.organization], [{ plan: "pro" }, false], "the member's view");
    });

    contractCase("deleteOrganization needs org:profile:delete, removes the row at once and the memberships and invitations in batches of 1,000", [...ORG_FLOWS, "deleteOrganization", "organizationCleanupBatch", "getOrganization", "listMyOrganizations"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const keptId = await organizationFor(adapter, owner);
      const now = adapter.clock.now();
      await adapter.transact(async (tx) => {
        for (let i = 0; i < 1_000; i += 1) await tx.insert("memberships", membershipRow(id, `users:extra-${i}`, now, "member"));
        await tx.insert("invitations", invitationRow(id, "i".repeat(43), now));
        await tx.insert("invitations", invitationRow(keptId, "j".repeat(43), now));
      });
      same(await adapter.deleteOrganization(memberOf(owner), id, orgPolicy()), { outcome: "deleted" }, "the deletion");
      same(await adapter.getOrganization(APP, id, orgPolicy()), { outcome: "not_found" }, "the organisation after the deletion");
      const mine = await adapter.listMyOrganizations(owner.userId, orgPolicy());
      same(mine.outcome === "found" ? mine.organizations.map((entry) => entry.organization.id) : null, [keptId], "the creator's organisations before the cleanup ran");
      same(await adapter.getMembership(id, owner.userId, orgPolicy()), null, "a membership of the deleted organisation");
      const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "organization_deleted");
      same(events.map((row) => [row.userId, row.organizationId]), [[owner.userId, id]], "the deletion event");
      const batch = async () => {
        const result = await adapter.organizationCleanupBatch(id);
        return [result.outcome, result.deleted];
      };
      same(await batch(), ["more", 1_000], "the first batch");
      same(await batch(), ["done", 2], "the second batch");
      same((await rows(adapter, "memberships")).map((row) => row.organizationId), [keptId], "the memberships left");
      same((await rows(adapter, "invitations")).map((row) => row.organizationId), [keptId], "the invitations left");
      await refused(adapter.organizationCleanupBatch(keptId), "a cleanup of an organisation that still exists");
    });

    contractCase("deleting a user removes their memberships in the cleanup, whatever the last-manager rule", [...ORG_FLOWS, "deleteUserStart", "cleanupBatch"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const other = await signIn(adapter);
      const keptId = await organizationFor(adapter, other);
      same((await adapter.deleteUserStart(owner.userId)).outcome, "started", "the deletion");
      same((await adapter.cleanupBatch(owner.userId)).outcome, "done", "the cleanup");
      same((await rows(adapter, "memberships")).map((row) => [row.organizationId, row.userId]), [[keptId, other.userId]], "the memberships left");
      same((await rows(adapter, "organizations")).map((row) => row._id), [id, keptId], "the organisations, kept");
    });

    /** Each organisation's memberCount beside the number of its memberships rows, and the rows of organisations that are gone. */
    async function counts(adapter: StorageContractAdapter): Promise<{ readonly stored: [string, number][]; readonly rows: [string, number][]; readonly orphans: number }> {
      const organizations = await rows(adapter, "organizations");
      const memberships = await rows(adapter, "memberships");
      const ids = new Set(organizations.map((row) => row._id));
      return {
        stored: organizations.map((row) => [row._id, row.memberCount]),
        rows: organizations.map((row) => [row._id, memberships.filter((membership) => membership.organizationId === row._id).length]),
        orphans: memberships.filter((membership) => !ids.has(membership.organizationId)).length,
      };
    }

    async function countsAgree(adapter: StorageContractAdapter, what: string): Promise<void> {
      const found = await counts(adapter);
      same(found.stored, found.rows, `each organisation's memberCount against its memberships rows, ${what}`);
    }

    contractCase(
      "memberCount equals the memberships rows after creating, adding, removing, leaving, deleting an organisation and deleting a user",
      [...ORG_FLOWS, "addMember", "removeMember", "leaveOrganization", "getOrganization", "deleteOrganization", "organizationCleanupBatch", "deleteUserStart", "cleanupBatch", "adminListOrganizations"],
      async () => {
        const adapter = createAdapter({});
        const owner = await signIn(adapter);
        const id = await organizationFor(adapter, owner);
        const otherId = await organizationFor(adapter, owner);
        await countsAgree(adapter, "after creating two");
        same((await counts(adapter)).stored.map(([, count]) => count), [1, 1], "the counts after creating");
        const first = await joined(adapter, id, "member");
        const second = await joined(adapter, id, "member");
        const leaver = await joined(adapter, otherId, "member");
        await countsAgree(adapter, "after adding");
        same(await adapter.removeMember(memberOf(owner), id, first.userId, orgPolicy()), { outcome: "removed" }, "removing a member");
        await countsAgree(adapter, "after removing");
        same(await adapter.leaveOrganization(leaver.userId, otherId, orgPolicy()), { outcome: "left" }, "leaving");
        await countsAgree(adapter, "after leaving");
        const found = await adapter.getOrganization(memberOf(owner), id, orgPolicy());
        same(found.outcome === "found" ? found.organization.memberCount : null, 2, "the count a member reads");
        const listed = await adapter.adminListOrganizations(null);
        same(listed.outcome === "page" ? listed.organizations.map((entry) => entry.memberCount) : null, [2, 1], "the counts the admin's list reads");

        same((await adapter.deleteUserStart(second.userId)).outcome, "started", "deleting a member's user");
        same((await adapter.cleanupBatch(second.userId)).outcome, "done", "the user's cleanup");
        await countsAgree(adapter, "after the user-deletion chain");
        same((await counts(adapter)).stored.map(([, count]) => count), [1, 1], "the counts after the user-deletion chain");

        same(await adapter.deleteOrganization(APP, id, orgPolicy()), { outcome: "deleted" }, "deleting an organisation");
        same((await adapter.organizationCleanupBatch(id)).outcome, "done", "its cleanup batch");
        await countsAgree(adapter, "after deleting an organisation and its batches");
        same((await counts(adapter)).orphans, 0, "memberships left of the deleted organisation");
      },
    );

    // Invitations (ARC-0084, TST-0131): the link returned once, only the token's hash stored, the preview, single-use
    // acceptance, revocation, listing and the sweep.
    const INVITE_FLOWS: readonly OperationName[] = [...ORG_FLOWS, "createInvitation", "acceptInvitation", "previewInvitation"];

    /** A token as a route makes one, its hash and its link. */
    async function newLink(): Promise<{ readonly token: string; readonly tokenHash: string; readonly url: string }> {
      const token = base64urlEncode(randomBytes(32));
      return { token, tokenHash: base64urlEncode(await sha256(token)), url: `https://app.example.com/join?evo_invitation=${token}` };
    }

    /** Creates an invitation and returns its link and the created entry. */
    async function invited(
      adapter: StorageContractAdapter,
      actor: OrganizationActor,
      organizationId: string,
      invitedBy: string,
      role: string,
      policy: OrganizationPolicy = orgPolicy(),
      expiresInSeconds = 604_800,
    ): Promise<{ readonly token: string; readonly tokenHash: string; readonly url: string; readonly id: string; readonly expiresAt: number }> {
      const link = await newLink();
      const created = await adapter.createInvitation(actor, { organizationId, role, expiresInSeconds, invitedBy, tokenHash: link.tokenHash }, policy);
      check(created.outcome === "created", `createInvitation: expected created, got ${created.outcome}`);
      return { ...link, id: created.invitation.id, expiresAt: created.invitation.expiresAt };
    }

    contractCase(
      "TST-0131: createInvitation stores only the token's hash, records invitation_created without the link, and answers the organisation row for onInvitationCreated",
      INVITE_FLOWS,
      async () => {
        const adapter = createAdapter({});
        const owner = await signIn(adapter);
        const id = await organizationFor(adapter, owner);
        const now = adapter.clock.now();
        const link = await newLink();
        const created = await adapter.createInvitation(
          memberOf(owner),
          { organizationId: id, role: "member", expiresInSeconds: 604_800, invitedBy: owner.userId, tokenHash: link.tokenHash },
          orgPolicy(),
        );
        check(created.outcome === "created", `createInvitation: expected created, got ${created.outcome}`);
        same(Object.keys(created).sort(), ["invitation", "organization", "outcome"], "the members of the answer");
        same(Object.keys(created.invitation).sort(), ["createdAt", "expiresAt", "id", "invitedBy", "role"], "the members of the created invitation");
        same([created.organization._id, created.organization.name, created.organization.memberCount], [id, "Acme", 1], "the organisation row the hook will receive");
        same([created.invitation.role, created.invitation.invitedBy, created.invitation.expiresAt - created.invitation.createdAt], ["member", owner.userId, 604_800_000], "the default expiry");
        check(created.invitation.createdAt >= now, "createdAt is the operation's time");
        const stored = await rows(adapter, "invitations");
        same(stored.map((row) => [row.organizationId, row.role, row.tokenHash, row.invitedBy]), [[id, "member", link.tokenHash, owner.userId]], "the stored row");
        const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "invitation_created");
        same(events.map((row) => [row.userId, row.organizationId, row.actorUserId]), [[owner.userId, id, undefined]], "the creation event");
        const tables = await everything(adapter);
        check(!tables.includes(link.token), "no table holds the token");
        check(!tables.includes("evo_invitation"), "no table holds the link");

        const longest = await invited(adapter, memberOf(owner), id, owner.userId, "member", orgPolicy(), 2_592_000);
        const longestRow = (await rows(adapter, "invitations")).find((row) => row._id === longest.id);
        same(longestRow === undefined ? null : longestRow.expiresAt - longestRow.createdAt, 2_592_000_000, "the longest expiry");
        const snapshot = await everything(adapter);
        for (const expiresInSeconds of [2_592_001, 0, 1.5]) {
          const other = await newLink();
          await refused(
            adapter.createInvitation(APP, { organizationId: id, role: "member", expiresInSeconds, invitedBy: owner.userId, tokenHash: other.tokenHash }, orgPolicy()),
            `an expiry of ${expiresInSeconds} seconds`,
          );
        }
        same(await everything(adapter), snapshot, "the tables after the refused expiries");
      },
    );

    contractCase(
      "TST-0131: createInvitation's arguments hold no token and no link: an input carrying the link is refused and writes nothing (review 14 section 13 ruling 1)",
      INVITE_FLOWS,
      async () => {
        const adapter = createAdapter({});
        const owner = await signIn(adapter);
        const id = await organizationFor(adapter, owner);
        const link = await newLink();
        const input = { organizationId: id, role: "member", expiresInSeconds: 60, invitedBy: owner.userId, tokenHash: link.tokenHash };
        const snapshot = await everything(adapter);
        await refused(adapter.createInvitation(APP, { ...input, url: link.url } as typeof input, orgPolicy()), "an input carrying the link");
        await refused(adapter.createInvitation(APP, { ...input, token: link.token } as typeof input, orgPolicy()), "an input carrying the token");
        same(await everything(adapter), snapshot, "the tables after the refusals");
        same((await adapter.createInvitation(APP, input, orgPolicy())).outcome, "created", "the same input with the hash alone");
        const tables = await everything(adapter);
        check(!tables.includes(link.token), "no table holds the token");
      },
    );

    contractCase(
      "TST-0131: a member needs org:invitations:manage and invites for no role above their own; app admins and the server API are exempt",
      [...INVITE_FLOWS, "addMember", "banUser"],
      async () => {
        const adapter = createAdapter({});
        const owner = await signIn(adapter);
        const appAdmin = await signIn(adapter);
        const policy = orgPolicy({ adminUserIds: [appAdmin.userId], roles: { ...orgPolicy().roles, inviter: ["org:memberships:read", "org:invitations:manage"] } });
        const id = await organizationFor(adapter, owner, policy);
        const add = async (role: string): Promise<SignedIn> => {
          const signed = await signIn(adapter);
          same(await adapter.addMember(APP, id, signed.userId, role, policy), { outcome: "added" }, `adding a ${role}`);
          return signed;
        };
        const inviter = await add("inviter");
        const member = await add("member");
        const outsider = await signIn(adapter);
        const attempt = async (actor: OrganizationActor, invitedBy: string, role: string) => {
          const link = await newLink();
          return adapter.createInvitation(actor, { organizationId: id, role, expiresInSeconds: 60, invitedBy, tokenHash: link.tokenHash }, policy);
        };
        const snapshot = await everything(adapter);
        same(await attempt(memberOf(inviter), inviter.userId, "admin"), { outcome: "forbidden" }, "an inviter inviting for a role above their own");
        same(await attempt(memberOf(member), member.userId, "member"), { outcome: "forbidden" }, "a member without org:invitations:manage");
        same(await attempt(memberOf(outsider), outsider.userId, "member"), { outcome: "not_found" }, "someone outside the organisation");
        same(await attempt(memberOf(owner), owner.userId, "owner"), { outcome: "unknown_role" }, "a role not in the policy");
        same(await everything(adapter), snapshot, "the tables after the refusals");
        await refused(attempt(memberOf(inviter), owner.userId, "member"), "a member inviting in someone else's name");

        same((await attempt(memberOf(inviter), inviter.userId, "member")).outcome, "created", "an inviter inviting for a role within their own");
        same((await attempt(memberOf(inviter), inviter.userId, "inviter")).outcome, "created", "an inviter inviting for their own role");
        same((await attempt(adminOf(appAdmin), appAdmin.userId, "admin")).outcome, "created", "an app admin inviting for admin");
        same((await attempt(APP, member.userId, "admin")).outcome, "created", "the server API inviting for admin in a member's name");
        await adapter.banUser(member.userId);
        same(await attempt(APP, member.userId, "member"), { outcome: "user_not_found" }, "the server API naming a banned user");
        const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "invitation_created");
        same(events.map((row) => row.actorUserId), [undefined, undefined, appAdmin.userId, undefined], "the app admin as actor on its own creation");
      },
    );

    contractCase("TST-0131: previewInvitation shows only the name and the role; a missing, expired, revoked or used link is the one not_found", [...INVITE_FLOWS, "revokeInvitation"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const open = await invited(adapter, memberOf(owner), id, owner.userId, "member");
      const preview = await adapter.previewInvitation(open.tokenHash, orgPolicy());
      same([Object.keys(preview).sort(), preview.outcome === "found" ? [preview.organizationName, preview.role] : null], [["organizationName", "outcome", "role"], ["Acme", "member"]], "an open link");

      const missing = await newLink();
      const revoked = await invited(adapter, memberOf(owner), id, owner.userId, "member");
      same(await adapter.revokeInvitation(memberOf(owner), id, revoked.id, orgPolicy()), { outcome: "revoked" }, "revoking");
      const used = await invited(adapter, memberOf(owner), id, owner.userId, "member");
      const joiner = await signIn(adapter);
      same((await adapter.acceptInvitation(joiner.userId, used.tokenHash, orgPolicy())).outcome, "accepted", "using a link");
      const expiring = await invited(adapter, memberOf(owner), id, owner.userId, "member", orgPolicy(), 60);
      adapter.clock.advance(120_000);
      for (const [what, tokenHash] of [
        ["missing", missing.tokenHash],
        ["revoked", revoked.tokenHash],
        ["used", used.tokenHash],
        ["expired", expiring.tokenHash],
        ["malformed", "not-a-hash"],
      ] as const) {
        same(await adapter.previewInvitation(tokenHash, orgPolicy()), { outcome: "not_found" }, `a ${what} link`);
      }
    });

    contractCase(
      "TST-0131: acceptInvitation adds the membership with the link's role once and deletes the row; it refuses a member, a banned user, an unknown role and an expired link",
      [...INVITE_FLOWS, "banUser", "listMembers"],
      async () => {
        const adapter = createAdapter({});
        const owner = await signIn(adapter);
        const id = await organizationFor(adapter, owner);
        const link = await invited(adapter, memberOf(owner), id, owner.userId, "member");
        const joiner = await signIn(adapter);
        const second = await signIn(adapter);

        same(await adapter.acceptInvitation(owner.userId, link.tokenHash, orgPolicy()), { outcome: "already_member" }, "a member accepting");
        await adapter.banUser(second.userId);
        same(await adapter.acceptInvitation(second.userId, link.tokenHash, orgPolicy()), { outcome: "user_not_found" }, "a banned user accepting");
        same(await adapter.acceptInvitation(joiner.userId, link.tokenHash, orgPolicy({ roles: { admin: orgPolicy().roles.admin as string[] } })), { outcome: "unknown_role" }, "a role no longer in the policy");

        const [first, again] = await Promise.all([
          adapter.acceptInvitation(joiner.userId, link.tokenHash, orgPolicy()),
          adapter.acceptInvitation(joiner.userId, link.tokenHash, orgPolicy()),
        ]);
        same([first.outcome, again.outcome].sort(), ["accepted", "not_found"], "two accepts of one link at the same moment");
        const accepted = first.outcome === "accepted" ? first : again;
        check(accepted.outcome === "accepted", "one accept succeeded");
        same([accepted.organization.id, accepted.organization.memberCount, accepted.role], [id, 2, "member"], "the accepted answer");
        same((await adapter.getMembership(id, joiner.userId, orgPolicy()))?.role, "member", "the joiner's membership");
        same((await rows(adapter, "memberships")).filter((row) => row.userId === joiner.userId).length, 1, "one membership");
        same((await rows(adapter, "invitations")).length, 0, "the row after acceptance");
        await countsAgree(adapter, "after accepting");
        const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "invitation_accepted");
        same(events.map((row) => [row.userId, row.organizationId, row.actorUserId]), [[joiner.userId, id, undefined]], "the acceptance event");

        const late = await invited(adapter, memberOf(owner), id, owner.userId, "member", orgPolicy(), 60);
        const latecomer = await signIn(adapter);
        adapter.clock.advance(120_000);
        same(await adapter.acceptInvitation(latecomer.userId, late.tokenHash, orgPolicy()), { outcome: "not_found" }, "an expired link");
        same(await adapter.getMembership(id, latecomer.userId, orgPolicy()), null, "no membership from an expired link");
      },
    );

    contractCase(
      "review 14 section 16.1: the row records its issuer, and a link stops working when the member or admin who made it may no longer grant its role or a member issuer may no longer invite; preview answers as accept does, not_found like a revoked link",
      [...INVITE_FLOWS, "addMember", "removeMember", "setMemberRole", "banUser", "deleteUserStart", "revokeInvitation"],
      async () => {
        const adapter = createAdapter({});
        const owner = await signIn(adapter);
        const appAdmin = await signIn(adapter);
        // inviter may invite and covers member but not admin; steward covers member but may not invite.
        const roles = { ...orgPolicy().roles, inviter: ["org:memberships:read", "org:invitations:manage"], steward: ["org:memberships:read", "org:memberships:manage"] };
        const policy = orgPolicy({ adminUserIds: [appAdmin.userId], roles });
        const id = await organizationFor(adapter, owner, policy);
        const add = async (role: string): Promise<SignedIn> => {
          const signed = await signIn(adapter);
          same(await adapter.addMember(APP, id, signed.userId, role, policy), { outcome: "added" }, `adding a ${role}`);
          return signed;
        };

        /** Preview and accept both refuse the link as they refuse a revoked one, and the refused accept writes nothing. */
        const refusedLink = async (tokenHash: string, what: string, p: OrganizationPolicy = policy): Promise<void> => {
          const joiner = await signIn(adapter);
          const snapshot = await everything(adapter);
          same(await adapter.previewInvitation(tokenHash, p), { outcome: "not_found" }, `previewing ${what}`);
          same(await adapter.acceptInvitation(joiner.userId, tokenHash, p), { outcome: "not_found" }, `accepting ${what}`);
          same(await everything(adapter), snapshot, `the tables after accepting ${what}`);
        };
        /** Preview shows the link and accept joins with its role. */
        const workingLink = async (tokenHash: string, role: string, what: string, p: OrganizationPolicy = policy): Promise<void> => {
          const joiner = await signIn(adapter);
          const preview = await adapter.previewInvitation(tokenHash, p);
          same(preview.outcome === "found" ? [preview.organizationName, preview.role] : preview.outcome, ["Acme", role], `previewing ${what}`);
          const accepted = await adapter.acceptInvitation(joiner.userId, tokenHash, p);
          same(accepted.outcome === "accepted" ? accepted.role : accepted.outcome, role, `accepting ${what}`);
          same((await adapter.getMembership(id, joiner.userId, p))?.role, role, `the membership from ${what}`);
        };

        // The answer a revoked link gets, which every refused link below must match.
        const revoked = await invited(adapter, memberOf(owner), id, owner.userId, "member", policy);
        same(await adapter.revokeInvitation(memberOf(owner), id, revoked.id, policy), { outcome: "revoked" }, "revoking");
        await refusedLink(revoked.tokenHash, "a revoked link");

        // Each creation path records its issuer.
        const removed = await add("admin");
        const byRemoved = await invited(adapter, memberOf(removed), id, removed.userId, "member", policy);
        const demoted = await add("admin");
        const aboveDemoted = await invited(adapter, memberOf(demoted), id, demoted.userId, "admin", policy);
        const withinDemoted = await invited(adapter, memberOf(demoted), id, demoted.userId, "member", policy);
        const unseated = await add("admin");
        const byUnseated = await invited(adapter, memberOf(unseated), id, unseated.userId, "member", policy);
        const banned = await add("admin");
        const byBanned = await invited(adapter, memberOf(banned), id, banned.userId, "member", policy);
        const deleted = await add("admin");
        const byDeleted = await invited(adapter, memberOf(deleted), id, deleted.userId, "member", policy);
        const byAdmin = await invited(adapter, adminOf(appAdmin), id, appAdmin.userId, "admin", policy);
        const named = await add("admin");
        const byApi = await invited(adapter, APP, id, named.userId, "admin", policy);
        const plain = await invited(adapter, memberOf(owner), id, owner.userId, "member", policy);
        const issuers = new Map((await rows(adapter, "invitations")).map((row) => [row._id, row.issuer]));
        same(
          [byRemoved, byAdmin, byApi].map((link) => issuers.get(link.id)),
          ["member", "admin", "api"],
          "the issuer of a member's, an app admin's and the server API's invitation",
        );

        // Creator removed.
        same(await adapter.removeMember(APP, id, removed.userId, policy), { outcome: "removed" }, "removing the creator");
        await refusedLink(byRemoved.tokenHash, "a removed member's link");

        // Creator demoted below the invited role; a link for a role still within the new role keeps working.
        same(await adapter.setMemberRole(APP, id, demoted.userId, "inviter", policy), { outcome: "updated" }, "demoting the creator");
        await refusedLink(aboveDemoted.tokenHash, "a demoted member's link for a role above their new one");
        await workingLink(withinDemoted.tokenHash, "member", "a demoted member's link for a role within their new one");

        // Creator moved to a role that still covers the invited role but may no longer invite (the addendum to 16.1).
        same(await adapter.setMemberRole(APP, id, unseated.userId, "steward", policy), { outcome: "updated" }, "taking the invite permission from the creator");
        await refusedLink(byUnseated.tokenHash, "the link of a member who may no longer invite");

        // Creator banned: refused, and a banned holder hears not_found too, not that they are banned.
        await adapter.banUser(banned.userId);
        await refusedLink(byBanned.tokenHash, "a banned member's link");
        const bannedHolder = await signIn(adapter);
        await adapter.banUser(bannedHolder.userId);
        same(await adapter.acceptInvitation(bannedHolder.userId, byBanned.tokenHash, policy), { outcome: "not_found" }, "a banned holder accepting a banned member's link");

        // Creator deleted.
        same((await adapter.deleteUserStart(deleted.userId)).outcome, "started", "deleting the creator");
        await refusedLink(byDeleted.tokenHash, "a deleted member's link");

        // App admin taken off admins.userIds: the link stops working under that policy.
        await refusedLink(byAdmin.tokenHash, "a former app admin's link", orgPolicy({ roles }));
        await workingLink(byAdmin.tokenHash, "admin", "an app admin's link while they are still one");

        // A server-API link has no issuer check, even when the user it names is gone.
        await adapter.banUser(named.userId);
        await workingLink(byApi.tokenHash, "admin", "a server-API link naming a since-banned user");

        // The plain case still joins.
        await workingLink(plain.tokenHash, "member", "a link from a member who may still grant its role");
      },
    );

    contractCase(
      "TST-0131: listInvitations lists the open invitations without token or hash, and revokeInvitation deletes one; both need org:invitations:manage",
      [...INVITE_FLOWS, "addMember", "listInvitations", "revokeInvitation"],
      async () => {
        const adapter = createAdapter({});
        const owner = await signIn(adapter);
        const id = await organizationFor(adapter, owner);
        const otherId = await organizationFor(adapter, owner);
        const member = await joined(adapter, id, "member");
        const first = await invited(adapter, memberOf(owner), id, owner.userId, "member");
        const second = await invited(adapter, memberOf(owner), id, owner.userId, "admin", orgPolicy(), 60);
        const elsewhere = await invited(adapter, memberOf(owner), otherId, owner.userId, "member");
        const listed = await adapter.listInvitations(memberOf(owner), id, orgPolicy());
        check(listed.outcome === "found", `listInvitations: expected found, got ${listed.outcome}`);
        same(listed.invitations.map((entry) => [entry.id, entry.role, entry.invitedBy]), [[first.id, "member", owner.userId], [second.id, "admin", owner.userId]], "the open invitations");
        same(Object.keys(listed.invitations[0] ?? {}).sort(), ["createdAt", "expiresAt", "id", "invitedBy", "role"], "an entry's members");
        check(!JSON.stringify(listed).includes(first.tokenHash) && !JSON.stringify(listed).includes(first.token), "no token or hash in the list");
        same(listed.truncated, false, "a short list is whole");
        adapter.clock.advance(120_000);
        const later = await adapter.listInvitations(APP, id, orgPolicy());
        same(later.outcome === "found" ? later.invitations.map((entry) => entry.id) : null, [first.id], "an expired invitation is left out");

        same(await adapter.listInvitations(memberOf(member), id, orgPolicy()), { outcome: "forbidden" }, "listing without org:invitations:manage");
        same(await adapter.revokeInvitation(memberOf(member), id, first.id, orgPolicy()), { outcome: "forbidden" }, "revoking without it");
        same(await adapter.revokeInvitation(memberOf(owner), id, elsewhere.id, orgPolicy()), { outcome: "not_found" }, "revoking another organisation's invitation");
        same(await adapter.revokeInvitation(memberOf(owner), id, first.id, orgPolicy()), { outcome: "revoked" }, "revoking");
        same(await adapter.revokeInvitation(memberOf(owner), id, first.id, orgPolicy()), { outcome: "not_found" }, "revoking it again");
        same(await adapter.acceptInvitation(member.userId, first.tokenHash, orgPolicy()), { outcome: "not_found" }, "accepting a revoked link");
        const events = (await rows(adapter, "authEvents")).filter((row) => row.type === "invitation_revoked");
        same(events.map((row) => [row.userId, row.organizationId]), [[owner.userId, id]], "the revocation event");
      },
    );

    contractCase("TST-0131: createInvitation starts one invitation sweep, which deletes expired rows at most 1,000 a run and clears its guard", [...INVITE_FLOWS, "sweepInvitations"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const guard = async () => (await rows(adapter, "cleanupJobs")).filter((row) => row.key === "invitations_sweep");
      const kept = await invited(adapter, memberOf(owner), id, owner.userId, "member");
      await invited(adapter, memberOf(owner), id, owner.userId, "member", orgPolicy(), 60);
      same((await guard()).length, 1, "the sweep's guard after two creations");
      const now = adapter.clock.now();
      await adapter.transact(async (tx) => {
        for (let i = 0; i < 1_000; i += 1) await tx.insert("invitations", invitationRow(id, String(i).padStart(43, "0"), now - 2));
      });
      adapter.clock.advance(120_000);
      same(swept(await adapter.sweepInvitations()), ["swept", 1_000, true], "the run over a full batch");
      same(swept(await adapter.sweepInvitations()), ["swept", 1, false], "the next run");
      same((await rows(adapter, "invitations")).map((row) => row._id), [kept.id], "the open invitation, kept");
      same((await guard()).length, 1, "the guard while a row remains");
      await adapter.transact(async (tx) => tx.delete("invitations", kept.id));
      same(swept(await adapter.sweepInvitations()), ["swept", 0, false], "a run over an empty table");
      same((await guard()).length, 0, "the guard once the table is empty");
    });

    contractCase("listMembers pages through an organisation's members with their names, and listMyOrganizations gives each role's permissions", [...ORG_FLOWS, "addMember", "listMembers", "listMyOrganizations"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const id = await organizationFor(adapter, owner);
      const now = adapter.clock.now();
      const users = await adapter.transact(async (tx) => {
        const ids: string[] = [];
        for (let i = 0; i < 100; i += 1) {
          const userId = await tx.insert("users", { displayName: `User ${i}`, avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
          await tx.insert("memberships", membershipRow(id, userId, now, "member"));
          ids.push(userId);
        }
        return ids;
      });
      const first = await adapter.listMembers(APP, id, null, orgPolicy());
      check(first.outcome === "page", `listMembers: expected page, got ${first.outcome}`);
      same([first.members.length, first.members[0]?.userId, first.members[0]?.role, first.members[0]?.displayName], [100, owner.userId, "admin", "Contract User"], "the first page");
      check(first.nextCursor !== null, "a cursor while members remain");
      const second = await adapter.listMembers(APP, id, first.nextCursor, orgPolicy());
      same(second.outcome === "page" ? [second.members.map((entry) => entry.userId), second.nextCursor] : null, [[users[99]], null], "the second page");
      same(await adapter.listMembers(APP, id, "members.bm90LWEtcm93", orgPolicy()), { outcome: "invalid_cursor" }, "a cursor no page gave");
      const mine = await adapter.listMyOrganizations(owner.userId, orgPolicy());
      same(
        mine.outcome === "found" ? [mine.organizations.length, mine.organizations[0]?.role, mine.organizations[0]?.permissions.length, mine.truncated] : null,
        [1, "admin", 5, false],
        "the owner's organisations",
      );
      same(await adapter.listMyOrganizations("users:missing", orgPolicy()), { outcome: "not_found" }, "a missing user");
    });

    contractCase("listOrganizations and adminListOrganizations page in creation order, and a page goes on after its last organisation is deleted", [...ORG_FLOWS, "listOrganizations", "adminListOrganizations", "deleteOrganization"], async () => {
      const adapter = createAdapter({});
      const owner = await signIn(adapter);
      const ids: string[] = [];
      for (let i = 0; i < 101; i += 1) {
        adapter.clock.advance(1);
        ids.push(await organizationFor(adapter, owner));
      }
      const first = await adapter.listOrganizations(null, 100);
      same([first.organizations.length, first.organizations[0]?.id, "privateMetadata" in (first.organizations[0] ?? {})], [100, ids[0], true], "the server API's first page");
      check(first.nextCursor !== null, "a cursor while organisations remain");
      const admin = await adapter.adminListOrganizations(null);
      check(admin.outcome === "page", "the admin's first page");
      same([admin.organizations.length, Object.keys(admin.organizations[0] ?? {}).sort()], [100, ["createdAt", "id", "imageUrl", "memberCount", "name", "slug"]], "the admin's entries");
      same(await adapter.deleteOrganization(APP, ids[99] as string, orgPolicy()), { outcome: "deleted" }, "deleting the page's last organisation");
      same((await adapter.listOrganizations(first.nextCursor, 100)).organizations.map((entry) => entry.id), [ids[100]], "the page after it");
      same(await adapter.adminListOrganizations("organizations.x"), { outcome: "invalid_cursor" }, "a cursor no page gave");
      await refused(adapter.listOrganizations("organizations.x", 10), "the server API's list with a cursor no page gave");
    });

    contractCase("sign-in refuses a session id that already exists", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({});
      const first = await signIn(adapter);
      const before = (await rows(adapter, "sessions"))[0];
      const other = profile();
      const result = await adapter.completeSignIn(other, await subjectOf(other), "contract-agent", null, first.sessionId, await nonceHash(newNonce()));
      same(result.outcome, "session_exists", "the outcome for a session id that exists");
      const after = await rows(adapter, "sessions");
      same(after.length, 1, "sessions after the refusal");
      same(after[0], before, "the existing session after the refusal");
    });

    contractCase("sign-in stamps the session from the adapter's clock", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({ settings: { sessionLifetimeSeconds: 3_600 } });
      adapter.clock.set(1_700_000_000_000);
      await signIn(adapter);
      const [session] = await rows(adapter, "sessions");
      same([session?.createdAt, session?.lastActiveAt, session?.expiresAt], [1_700_000_000_000, 1_700_000_000_000, 1_700_003_600_000], "the session's times");
      same([session?.currentGeneration, session?.lastVerifiedAt], [0, undefined], "a new session's generation and lastVerifiedAt");
    });

    contractCase("sign-in returns the session, user and expiry the signing step needs", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({});
      const who = profile();
      const sessionId = newSessionId();
      const result = await adapter.completeSignIn(who, await subjectOf(who), "contract-agent", null, sessionId, await nonceHash(newNonce()));
      check(result.outcome === "signed_in", `completeSignIn: expected signed_in, got ${result.outcome}`);
      const [session] = await rows(adapter, "sessions");
      const [user] = await rows(adapter, "users");
      same(
        [result.sessionId, result.generation, result.userId, result.displayName, result.avatarUrl, result.expiresAt],
        [sessionId, 0, user?._id, who.displayName, who.avatarUrl, session?.expiresAt],
        "the signed_in outcome",
      );
    });

    contractCase("a sign-in with no name keeps the stored name, and a new user with none takes the login", SIGN_IN_FLOWS, async () => {
      const adapter = createAdapter({});
      const who = profile();
      const named = await signIn(adapter, who);
      const later = await adapter.completeSignIn({ ...who, displayName: "" }, await subjectOf(who), "contract-agent", null, newSessionId(), await nonceHash(newNonce()));
      check(later.outcome === "signed_in", `completeSignIn: expected signed_in, got ${later.outcome}`);
      same([later.userId, later.displayName], [named.userId, who.displayName], "the later sign-in's user and name");
      same((await rows(adapter, "users"))[0]?.displayName, who.displayName, "the stored name after a sign-in with none");
      const nameless = { ...profile(), login: "nameless-user", displayName: "" };
      const fresh = await signIn(adapter, nameless);
      const stored = (await rows(adapter, "users")).find((user) => user._id === fresh.userId);
      same(stored?.displayName, "nameless-user", "a new user's name when the profile has none");
    });

    contractCase("an error thrown by a hook discards the operation's writes", SIGN_IN_FLOWS, async () => {
      const boom = new Error("contract: the hook fails");
      const adapter = createAdapter({
        hooks: {
          onSignIn: () => {
            throw boom;
          },
        },
      });
      const failing = profile();
      const error = await refused(
        adapter.completeSignIn(failing, await subjectOf(failing), "contract-agent", null, newSessionId(), await nonceHash(newNonce())),
        "sign-in with a failing hook",
      );
      check(error === boom, "the hook's error did not reach the caller");
      for (const table of ["users", "accounts", "sessions", "authEvents", "rateLimits"] as const) {
        same((await rows(adapter, table)).length, 0, `${table} after the failed sign-in`);
      }
    });

    contractCase("two exchanges of one token started together give one rotation and one grace or reuse outcome", EXCHANGE_FLOWS, async () => {
      const adapter = createAdapter({ settings: { refreshReuseGraceSeconds: GRACE_SECONDS } });
      const { sessionId, nonce } = await signIn(adapter);
      const token = await candidate(sessionId, 0, nonce);
      const [a, b] = await Promise.all([
        adapter.exchangeRefresh(sessionId, [token], await nonceHash(newNonce())),
        adapter.exchangeRefresh(sessionId, [token], await nonceHash(newNonce())),
      ]);
      const outcomes = [a.outcome, b.outcome];
      same(outcomes.filter((outcome) => outcome === "rotated").length, 1, "exchanges that rotated");
      const [session] = await rows(adapter, "sessions");
      const [user] = await rows(adapter, "users");
      for (const result of [a, b]) {
        if (result.outcome !== "rotated" && result.outcome !== "grace") continue;
        same(
          [result.sessionId, result.userId, result.expiresAt, result.generation, result.displayName, result.avatarUrl],
          [sessionId, session?.userId, session?.expiresAt, session?.currentGeneration, user?.displayName, user?.avatarUrl],
          `the ${result.outcome} outcome`,
        );
      }
      check(outcomes.some((outcome) => outcome === "grace" || outcome === "reuse"), `the other exchange gave ${outcomes.join(", ")}`);
      same((await rows(adapter, "sessions"))[0]?.currentGeneration, 1, "the session's generation after two exchanges of one token");
    });

    contractCase("a reuse outcome is returned, not thrown, and its revocation commits", REUSE_FLOWS, async () => {
      const adapter = createAdapter({ settings: { refreshReuseGraceSeconds: GRACE_SECONDS } });
      const { sessionId, nonce } = await signIn(adapter);
      const old = await candidate(sessionId, 0, nonce);
      const rotated = await adapter.exchangeRefresh(sessionId, [old], await nonceHash(newNonce()));
      same(rotated.outcome, "rotated", "the first exchange");
      adapter.clock.advance((GRACE_SECONDS + 1) * 1_000);
      const reused = await adapter.exchangeRefresh(sessionId, [old], await nonceHash(newNonce()));
      same(reused.outcome, "reuse", "the exchange of a superseded token after the window");
      const [session] = await rows(adapter, "sessions");
      same([typeof session?.revokedAt, session?.revokeReason], ["number", "refresh_reuse"], "the revocation after the reuse outcome");
      same((await adapter.checkSession(sessionId)).outcome, "not_live", "checkSession after the revocation");
    });

    contractCase("sign-in sets purgeAt to expiresAt plus the retention, and a revocation brings it forward", [...SIGN_IN_FLOWS, "revokeSession"], async () => {
      const adapter = createAdapter({ settings: { sessionLifetimeSeconds: 3_600, authEventsRetentionSeconds: 86_400 } });
      adapter.clock.set(1_700_000_000_000);
      const { sessionId } = await signIn(adapter);
      const [created] = await rows(adapter, "sessions");
      same([created?.expiresAt, created?.purgeAt], [1_700_003_600_000, 1_700_090_000_000], "expiresAt and purgeAt at creation");
      adapter.clock.advance(60_000);
      same((await adapter.revokeSession(sessionId, "admin")).outcome, "revoked", "the revocation");
      const [revoked] = await rows(adapter, "sessions");
      same([revoked?.revokedAt, revoked?.purgeAt], [1_700_000_060_000, 1_700_086_460_000], "revokedAt and purgeAt after the revocation");
    });

    contractCase("sweepSessions deletes a session row at its purgeAt and not one millisecond before", ["sweepSessions"], async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      await adapter.transact(async (tx) => {
        await tx.insert("sessions", sessionRow("users:1", now + 1_000, now));
        await tx.insert("sessions", sessionRow("users:1", now + 2_000, now));
      });
      adapter.clock.set(now + 999);
      same(swept(await adapter.sweepSessions()), ["swept", 0, false], "the sweep one millisecond before the first purgeAt");
      adapter.clock.set(now + 1_000);
      same(swept(await adapter.sweepSessions()), ["swept", 1, false], "the sweep at the first purgeAt");
      same((await rows(adapter, "sessions")).map((row) => row.purgeAt), [now + 2_000], "the row left after the sweep");
    });

    contractCase("sweepSessions continues its chain after a full batch and clears its guard on an empty table", ["sweepSessions"], async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      await adapter.transact(async (tx) => {
        for (let i = 0; i < 1_001; i += 1) await tx.insert("sessions", sessionRow("users:1", now, now));
      });
      same(swept(await adapter.sweepSessions()), ["swept", 1_000, true], "the run over a full batch");
      const guard = async () => (await rows(adapter, "cleanupJobs")).filter((row) => row.key === "sessions_sweep");
      same((await guard()).length, 1, "the guard after a full batch");
      same(adapter.jobs.list().length, 1, "the jobs after a full batch");
      await adapter.jobs.runNext();
      same((await rows(adapter, "sessions")).length, 0, "the sessions after the successor ran");
      same((await guard()).length, 0, "the guard once the table is empty");
      same(adapter.jobs.list().length, 0, "the jobs once the table is empty");
    });

    // The hub's code store (ARC-0052, REQ-0112, TST-0099).
    const ISSUE_FLOWS: readonly OperationName[] = [...SIGN_IN_FLOWS, "issueAuthCode"];
    const REDEEM_FLOWS: readonly OperationName[] = [...ISSUE_FLOWS, "redeemAuthCode"];

    /** Issues a code for a signed-in session, through its current refresh token, and checks it was issued. */
    async function issued(adapter: StorageContractAdapter, signed: SignedIn) {
      const made = await newCode();
      const outcome = await adapter.issueAuthCode(signed.sessionId, [await candidate(signed.sessionId, 0, signed.nonce)], made.grant);
      same(outcome.outcome, "issued", "issueAuthCode for a live session");
      return { ...made, outcome };
    }

    const REFUSED_REDEMPTION = JSON.stringify({ outcome: "refused" });

    contractCase("TST-0099: issueAuthCode writes one row for a live session, holding the code's SHA-256 and never the code", ISSUE_FLOWS, async () => {
      const adapter = createAdapter({});
      const signed = await signIn(adapter);
      const sessionsBefore = await rows(adapter, "sessions");
      const createdAt = sessionsBefore[0]?.createdAt;
      const now = adapter.clock.now() + 1_000;
      adapter.clock.set(now);
      const { code, grant, outcome } = await issued(adapter, signed);
      same(sortedKeys(outcome), sortedKeys({ outcome: "issued", userId: signed.userId, authTime: createdAt, expiresAt: now + 60_000 }), "the issued outcome");
      const codes = await rows(adapter, "authCodes");
      same(codes.length, 1, "code rows after one issue");
      const fields = Object.fromEntries(Object.entries(codes[0] ?? {}).filter(([key]) => !key.startsWith("_")));
      same(sortedKeys(fields), sortedKeys({ ...grant, userId: signed.userId, authTime: createdAt, expiresAt: now + 60_000 }), "the code row");
      same(fields["codeHash"], base64urlEncode(await sha256(code)), "codeHash is the SHA-256 of the code in base64url");
      const stored = JSON.stringify(await Promise.all(TABLE_NAMES.map((table) => rows(adapter, table))));
      check(!stored.includes(code), "a stored row holds the code itself");
      same(JSON.stringify(await rows(adapter, "sessions")), JSON.stringify(sessionsBefore), "the session rows after issuing a code");
    });

    contractCase(
      "TST-0099: issueAuthCode refuses an ended session, a banned user's session, no candidate and an unknown session, writing no code",
      [...ISSUE_FLOWS, "signOut", "banUser"],
      async () => {
        const adapter = createAdapter({});
        const ended = await signIn(adapter);
        same((await adapter.signOut(ended.sessionId, [await candidate(ended.sessionId, 0, ended.nonce)])).outcome, "signed_out", "the sign-out");
        const endedIssue = await adapter.issueAuthCode(ended.sessionId, [await candidate(ended.sessionId, 0, ended.nonce)], (await newCode()).grant);
        same(endedIssue, { outcome: "refused" }, "a code for an ended session");
        const banned = await signIn(adapter);
        same((await adapter.banUser(banned.userId)).outcome, "banned", "the ban");
        const bannedIssue = await adapter.issueAuthCode(banned.sessionId, [await candidate(banned.sessionId, 0, banned.nonce)], (await newCode()).grant);
        same(bannedIssue, { outcome: "refused" }, "a code for a banned user's session");
        const live = await signIn(adapter);
        same(await adapter.issueAuthCode(live.sessionId, [], (await newCode()).grant), { outcome: "refused" }, "a code with no candidate");
        const unknown = await adapter.issueAuthCode(newSessionId(), [await candidate(live.sessionId, 0, live.nonce)], (await newCode()).grant);
        same(unknown, { outcome: "refused" }, "a code for an unknown session");
        same((await rows(adapter, "authCodes")).length, 0, "code rows after the refusals");
      },
    );

    contractCase("TST-0099: issueAuthCode on a superseded refresh token revokes the session and writes no code", [...EXCHANGE_FLOWS, "issueAuthCode"], async () => {
      const adapter = createAdapter({ settings: { refreshReuseGraceSeconds: GRACE_SECONDS } });
      const { sessionId, nonce } = await signIn(adapter);
      const old = await candidate(sessionId, 0, nonce);
      same((await adapter.exchangeRefresh(sessionId, [old], await nonceHash(newNonce()))).outcome, "rotated", "the exchange");
      adapter.clock.advance((GRACE_SECONDS + 1) * 1_000);
      same(await adapter.issueAuthCode(sessionId, [old], (await newCode()).grant), { outcome: "reuse" }, "a code for a superseded token");
      const [session] = await rows(adapter, "sessions");
      same([typeof session?.revokedAt, session?.revokeReason], ["number", "refresh_reuse"], "the session after the reuse");
      same((await rows(adapter, "authCodes")).length, 0, "code rows after the reuse");
    });

    contractCase("TST-0099: a code's authTime is the later of the session's createdAt and lastVerifiedAt", [...ISSUE_FLOWS, "reverify"], async () => {
      const adapter = createAdapter({});
      const who = profile();
      const signed = await signIn(adapter, who);
      adapter.clock.advance(5_000);
      same((await adapter.reverify(signed.sessionId, { provider: who.provider, providerUserId: who.providerUserId })).outcome, "reverified", "the reverification");
      const verifiedAt = adapter.clock.now();
      adapter.clock.advance(1_000);
      const { outcome } = await issued(adapter, signed);
      same(outcome.outcome === "issued" ? outcome.authTime : null, verifiedAt, "authTime after a reverification");
      same((await rows(adapter, "authCodes"))[0]?.authTime, verifiedAt, "the row's authTime");
    });

    contractCase(
      "TST-0099: redeemAuthCode returns the bound fields and the user's claims and removes the row, and a second redemption is refused",
      REDEEM_FLOWS,
      async () => {
        const adapter = createAdapter({});
        const who = { ...profile(), email: "contract@example.com", emailVerified: true };
        const signed = await signIn(adapter, who);
        const createdAt = (await rows(adapter, "sessions"))[0]?.createdAt;
        const { grant } = await issued(adapter, signed);
        const first = await adapter.redeemAuthCode(grant.codeHash);
        const expected = {
          outcome: "redeemed",
          clientId: CODE_CLIENT,
          redirectUri: CODE_REDIRECT,
          codeChallenge: grant.codeChallenge,
          nonce: grant.nonce,
          userId: signed.userId,
          authTime: createdAt,
          user: { displayName: who.displayName, avatarUrl: who.avatarUrl, login: who.login, email: who.email, emailVerified: true },
        };
        same(sortedKeys(first), sortedKeys(expected), "the first redemption");
        same((await rows(adapter, "authCodes")).length, 0, "code rows after the first redemption");
        same(JSON.stringify(await adapter.redeemAuthCode(grant.codeHash)), REFUSED_REDEMPTION, "the second redemption");
      },
    );

    contractCase("TST-0099: a redeemed code of a user with no email carries no email and no emailVerified", REDEEM_FLOWS, async () => {
      const adapter = createAdapter({});
      const who = profile();
      const { grant } = await issued(adapter, await signIn(adapter, who));
      const redeemed = await adapter.redeemAuthCode(grant.codeHash);
      const claims = redeemed.outcome === "redeemed" ? sortedKeys(redeemed.user) : null;
      same(claims, sortedKeys({ displayName: who.displayName, avatarUrl: who.avatarUrl, login: who.login }), "the claims");
    });

    contractCase("TST-0099: two redemptions of one code in flight give one redeemed and one refused", REDEEM_FLOWS, async () => {
      const adapter = createAdapter({});
      const { grant } = await issued(adapter, await signIn(adapter));
      const outcomes = await Promise.all([adapter.redeemAuthCode(grant.codeHash), adapter.redeemAuthCode(grant.codeHash)]);
      same(outcomes.map((outcome) => outcome.outcome).sort(), ["redeemed", "refused"], "the two redemptions");
    });

    contractCase("TST-0099: a code redeemed 60 seconds after issue is refused and used up, and one just before is redeemed", REDEEM_FLOWS, async () => {
      const adapter = createAdapter({});
      const signed = await signIn(adapter);
      const issuedAt = adapter.clock.now() + 1_000;
      adapter.clock.set(issuedAt);
      const late = await issued(adapter, signed);
      adapter.clock.set(issuedAt);
      const early = await issued(adapter, signed);
      adapter.clock.set(issuedAt + 59_999);
      same((await adapter.redeemAuthCode(early.grant.codeHash)).outcome, "redeemed", "a redemption 59.999 seconds after issue");
      adapter.clock.set(issuedAt + 60_000);
      same(JSON.stringify(await adapter.redeemAuthCode(late.grant.codeHash)), REFUSED_REDEMPTION, "a redemption 60 seconds after issue");
      same((await rows(adapter, "authCodes")).length, 0, "code rows after the expired redemption");
    });

    contractCase(
      "TST-0099: an unknown code and a code whose user was since deleted or banned get the one refusal",
      [...REDEEM_FLOWS, "deleteUserStart", "banUser"],
      async () => {
        const adapter = createAdapter({});
        const deleted = await signIn(adapter);
        const deletedCode = await issued(adapter, deleted);
        same((await adapter.deleteUserStart(deleted.userId)).outcome, "started", "the deletion");
        const banned = await signIn(adapter);
        const bannedCode = await issued(adapter, banned);
        same((await adapter.banUser(banned.userId)).outcome, "banned", "the ban");
        const answers = [
          await adapter.redeemAuthCode(deletedCode.grant.codeHash),
          await adapter.redeemAuthCode(bannedCode.grant.codeHash),
          await adapter.redeemAuthCode((await newCode()).grant.codeHash),
          await adapter.redeemAuthCode("not a code hash"),
        ];
        same(answers.map((answer) => JSON.stringify(answer)), Array(4).fill(REFUSED_REDEMPTION), "the refusals");
        same((await rows(adapter, "authCodes")).length, 0, "code rows after the refused redemptions");
      },
    );

    always("TST-0099: keeps the unique index of a code hash", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const hash = "h".repeat(43);
      await adapter.transact((tx) => tx.insert("authCodes", codeRow(hash, now + 1)));
      await refused(adapter.transact((tx) => tx.insert("authCodes", { ...codeRow(hash, now + 2), clientId: "https://other.example.com" })), "a second code row with the same hash");
      same((await rows(adapter, "authCodes")).map((row) => row.clientId), [CODE_CLIENT], "code rows after the refused insert");
    });

    contractCase("TST-0099: issueAuthCode starts one code sweep, and the sweep deletes expired rows and keeps the rest", [...ISSUE_FLOWS, "sweepAuthCodes"], async () => {
      const adapter = createAdapter({});
      const signed = await signIn(adapter);
      const guard = async () => (await rows(adapter, "cleanupJobs")).filter((row) => row.key === "authcodes_sweep");
      const now = adapter.clock.now() + 1_000;
      adapter.clock.set(now);
      await issued(adapter, signed);
      adapter.clock.set(now);
      await issued(adapter, signed);
      same((await guard()).length, 1, "the code sweep's guard after two issues");
      await adapter.transact(async (tx) => {
        await tx.insert("authCodes", codeRow("p".repeat(43), now - 1));
        await tx.insert("authCodes", codeRow("q".repeat(43), now + 60_001));
      });
      adapter.clock.set(now + 60_000);
      same(swept(await adapter.sweepAuthCodes()), ["swept", 3, false], "the sweep at the issued codes' expiry");
      same((await rows(adapter, "authCodes")).map((row) => row.codeHash), ["q".repeat(43)], "the row left after the sweep");
      same((await guard()).length, 1, "the guard while a row remains");
    });

    contractCase("TST-0099: sweepAuthCodes deletes at most 1,000 rows a run, continues its chain and clears its guard on an empty table", ["sweepAuthCodes"], async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      await adapter.transact(async (tx) => {
        for (let i = 0; i < 1_001; i += 1) await tx.insert("authCodes", codeRow(String(i).padStart(43, "0"), now));
      });
      same(swept(await adapter.sweepAuthCodes()), ["swept", 1_000, true], "the run over a full batch");
      const guard = async () => (await rows(adapter, "cleanupJobs")).filter((row) => row.key === "authcodes_sweep");
      same((await guard()).length, 1, "the guard after a full batch");
      same(adapter.jobs.list().length, 1, "the jobs after a full batch");
      await adapter.jobs.runNext();
      same((await rows(adapter, "authCodes")).length, 0, "the code rows after the successor ran");
      same((await guard()).length, 0, "the guard once the table is empty");
      same(adapter.jobs.list().length, 0, "the jobs once the table is empty");
    });

    // ---- email challenges (TST-0157, ARC-0096; review 15 section 5, the code route's timing) ----

    /** The purposes a route takes while sign-in mails what it takes: the only purpose built so far. */
    const SIGN_IN_ONLY = ["sign_in"] as const;
    const EMAIL_JOB_FLOWS: readonly OperationName[] = ["startEmailChallenge", "claimEmailChallenge"];
    const EMAIL_FLOWS: readonly OperationName[] = [...EMAIL_JOB_FLOWS, "completeEmailSignIn", ...SIGN_IN_FLOWS];
    const emailSignIn = async (adapter: StorageContractAdapter, proof: EmailProof, signUp = true) =>
      adapter.completeEmailSignIn(proof, signUp, randomHash(), "contract-agent", null, newSessionId(), await nonceHash(newNonce()));
    const codeProof = (challengeId: string, sent: { readonly binding: string; readonly codeHash: string }): EmailProof => ({
      kind: "code",
      challengeId,
      binding: sent.binding,
      codeHash: sent.codeHash,
      purposes: SIGN_IN_ONLY,
    });
    /** The route's write, then the email job's claim with fresh hashes, as a sent challenge has them. */
    const sendChallenge = async (adapter: StorageContractAdapter, emailLower: string, signUp = true) => {
      const input = challengeInput(emailLower);
      const started = await adapter.startEmailChallenge(input);
      const codeHash = randomHash();
      const linkHash = randomHash();
      const found = await adapter.claimEmailChallenge(started.challengeId, signUp, codeHash, linkHash);
      check(found.outcome === "send", `the job's claim for ${emailLower} says send, not ${found.outcome}`);
      return { challengeId: started.challengeId, binding: input.binding, codeHash, linkHash };
    };
    /** A user with an email account for the address, banned or deleted when asked. */
    const emailUser = async (adapter: StorageContractAdapter, emailLower: string, state: "active" | "banned" | "deleted" = "active") =>
      adapter.transact(async (tx) => {
        const now = tx.now();
        const userId = await tx.insert("users", {
          displayName: emailLower,
          avatarUrl: null,
          createdAt: now,
          updatedAt: now,
          publicMetadata: {},
          privateMetadata: {},
          ...(state === "banned" ? { bannedAt: now } : {}),
          ...(state === "deleted" ? { deletedAt: now } : {}),
        });
        await tx.insert("accounts", { userId, provider: "email", providerUserId: emailLower, login: emailLower, linkedAt: now });
        return userId;
      });

    always("TST-0157: keeps the unique index of a link hash, leaves rows without one out of it, and reads challenges through all three indexes", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      await adapter.transact(async (tx) => {
        await tx.insert("emailChallenges", challengeRow("a".repeat(43), "ada@example.com", now + 30));
        await tx.insert("emailChallenges", challengeRow("b".repeat(43), "ada@example.com", now + 10));
        await tx.insert("emailChallenges", challengeRow("d".repeat(43), "bob@example.com", now + 20));
      });
      await refused(adapter.transact((tx) => tx.insert("emailChallenges", challengeRow("a".repeat(43), "eve@example.com", now + 40))), "a second challenge with the same link hash");
      // Rows nothing was sent for have no link hash; any number of them may exist.
      await adapter.transact(async (tx) => {
        await tx.insert("emailChallenges", unsentRow("eve@example.com", now + 50));
        await tx.insert("emailChallenges", unsentRow("eve@example.com", now + 60));
      });
      const read = await adapter.transact(async (tx) => ({
        byLink: (await tx.query("emailChallenges", "by_linkHash", { eq: ["d".repeat(43)] })).map((row) => row.emailLower),
        byAddress: (await tx.query("emailChallenges", "by_emailLower", { eq: ["ada@example.com"] })).map((row) => row.linkHash?.[0]),
        byExpiry: (await tx.query("emailChallenges", "by_expiresAt", { lte: now + 20 })).map((row) => row.linkHash?.[0]),
        unsent: (await tx.query("emailChallenges", "by_emailLower", { eq: ["eve@example.com"] })).map((row) => [row.codeHash, row.linkHash]),
      }));
      same(
        read,
        { byLink: ["bob@example.com"], byAddress: ["a", "b"], byExpiry: ["b", "d"], unsent: [[undefined, undefined], [undefined, undefined]] },
        "the reads through the three indexes",
      );
    });

    contractCase("TST-0157: startEmailChallenge stores the binding and no hashes, the same whether the address has an account, and voids the address's earlier challenge", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      await emailUser(adapter, "known@example.com");
      const known = challengeInput("known@example.com");
      const unknown = challengeInput("nobody@example.com");
      const startedKnown = await adapter.startEmailChallenge(known);
      const startedUnknown = await adapter.startEmailChallenge(unknown);
      same(Object.keys(startedKnown).sort(), ["challengeId", "expiresAt", "outcome"], "the answer's members");
      same(Object.keys(startedUnknown).sort(), ["challengeId", "expiresAt", "outcome"], "the answer's members for an unknown address");
      const stored = await rows(adapter, "emailChallenges");
      const fieldsOf = (row: (typeof stored)[number] | undefined) => Object.keys(row ?? {}).filter((key) => !key.startsWith("_")).sort();
      const knownRow = stored.find((row) => row.emailLower === "known@example.com");
      const unknownRow = stored.find((row) => row.emailLower === "nobody@example.com");
      same(fieldsOf(knownRow), ["attempts", "binding", "emailLower", "expiresAt", "purpose"], "the fields of a stored challenge");
      same(fieldsOf(unknownRow), fieldsOf(knownRow), "the fields of an unknown address's challenge");
      same([knownRow?.binding, knownRow?.attempts, knownRow?.expiresAt], [known.binding, 0, adapter.clock.now() + 600_000], "the stored binding, attempts and expiry");

      // A new code for the same address and purpose voids the earlier one, whichever browser asked (review 15 section 5).
      const second = await sendChallenge(adapter, "known@example.com", false);
      same(
        (await rows(adapter, "emailChallenges")).filter((row) => row.emailLower === "known@example.com").map((row) => row._id),
        [second.challengeId],
        "the challenges of the address after a second code",
      );
      same(await adapter.claimEmailChallenge(startedKnown.challengeId, true, randomHash(), randomHash()), { outcome: "none" }, "the job of the replaced challenge");
      same((await emailSignIn(adapter, codeProof(second.challengeId, second))).outcome, "signed_in", "the newest code");
    });

    contractCase("TST-0157: the email job's claim sends for a usable account, or for a new address with sign-up on, and writes the hashes only when it sends", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      await emailUser(adapter, "ada@example.com");
      await emailUser(adapter, "banned@example.com", "banned");
      await emailUser(adapter, "gone@example.com", "deleted");
      const start = async (address: string) => {
        const input = challengeInput(address);
        return { ...input, ...(await adapter.startEmailChallenge(input)) };
      };
      const hashesOf = async (challengeId: string) => {
        const row = (await rows(adapter, "emailChallenges")).find((each) => each._id === challengeId);
        return [row?.codeHash, row?.linkHash, row?.attempts];
      };
      const ada = await start("ada@example.com");
      const codeHash = randomHash();
      const linkHash = randomHash();
      const found = await adapter.claimEmailChallenge(ada.challengeId, false, codeHash, linkHash);
      check(found.outcome === "send", "a known address with sign-up off is sent to");
      same(
        [Object.keys(found).sort(), found.purpose, found.emailLower, found.expiresAt],
        [["emailLower", "expiresAt", "outcome", "purpose"], "sign_in", "ada@example.com", ada.expiresAt],
        "the claim's answer for a known address with sign-up off",
      );
      same(await hashesOf(ada.challengeId), [codeHash, linkHash, 0], "the hashes written for the known address");
      const banned = await start("banned@example.com");
      const gone = await start("gone@example.com");
      const fresh = await start("new@example.com");
      for (const signUp of [false, true]) {
        same(await adapter.claimEmailChallenge(banned.challengeId, signUp, randomHash(), randomHash()), { outcome: "none" }, `a banned user, sign-up ${signUp}`);
        same(await adapter.claimEmailChallenge(gone.challengeId, signUp, randomHash(), randomHash()), { outcome: "none" }, `a deleted user, sign-up ${signUp}`);
      }
      same(await adapter.claimEmailChallenge(fresh.challengeId, false, randomHash(), randomHash()), { outcome: "none" }, "a new address with sign-up off");
      for (const row of [banned, gone, fresh]) same(await hashesOf(row.challengeId), [undefined, undefined, 0], "a challenge nothing is sent for keeps no hashes");
      same((await adapter.claimEmailChallenge(fresh.challengeId, true, randomHash(), null)).outcome, "send", "a new address with sign-up on");
      same(await adapter.claimEmailChallenge(`${fresh.challengeId}x`, true, randomHash(), randomHash()), { outcome: "none" }, "an id no challenge has");
      await refused(adapter.claimEmailChallenge(banned.challengeId, true, "short", randomHash()), "a code hash that is not one");
      await refused(adapter.claimEmailChallenge(banned.challengeId, true, null, null), "a claim with neither hash");
    });

    contractCase("TST-0157: the row was voided between the route and the job: nothing is written and nothing is sent", EMAIL_JOB_FLOWS, async () => {
      const adapter = createAdapter({});
      const first = await adapter.startEmailChallenge(challengeInput("ada@example.com"));
      // The person asks again before the first job runs: the newer challenge voids the first.
      const second = await adapter.startEmailChallenge(challengeInput("ada@example.com"));
      same(await adapter.claimEmailChallenge(first.challengeId, true, randomHash(), randomHash()), { outcome: "none" }, "the voided challenge's job");
      same((await rows(adapter, "emailChallenges")).map((row) => [row._id, row.codeHash, row.linkHash]), [[second.challengeId, undefined, undefined]], "the rows after it");
      // A challenge that expired before its job ran is the same.
      adapter.clock.set(second.expiresAt);
      same(await adapter.claimEmailChallenge(second.challengeId, true, randomHash(), randomHash()), { outcome: "none" }, "an expired challenge's job");
      same((await rows(adapter, "emailChallenges")).map((row) => [row.codeHash, row.linkHash]), [[undefined, undefined]], "the expired row");
    });

    contractCase("TST-0157: the hashes are already written: nothing is written again and nothing is sent", EMAIL_JOB_FLOWS, async () => {
      const adapter = createAdapter({});
      const input = challengeInput("ada@example.com");
      const started = await adapter.startEmailChallenge(input);
      const codeHash = randomHash();
      const linkHash = randomHash();
      same((await adapter.claimEmailChallenge(started.challengeId, true, codeHash, linkHash)).outcome, "send", "the first run");
      same(await adapter.claimEmailChallenge(started.challengeId, true, randomHash(), randomHash()), { outcome: "none" }, "a second run");
      const [row] = await rows(adapter, "emailChallenges");
      same([row?.codeHash, row?.linkHash, row?.binding], [codeHash, linkHash, input.binding], "the stored hashes");
    });

    contractCase("TST-0157: a challenge nothing was sent for refuses every code and link, counts the codes and is voided by the fifth", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const input = challengeInput("nobody@example.com");
      const started = await adapter.startEmailChallenge(input);
      same(await adapter.claimEmailChallenge(started.challengeId, false, randomHash(), randomHash()), { outcome: "none" }, "the job's claim with sign-up off");
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        same((await emailSignIn(adapter, codeProof(started.challengeId, { binding: input.binding, codeHash: randomHash() }))).outcome, "refused", `code ${attempt}`);
        same((await rows(adapter, "emailChallenges"))[0]?.attempts, attempt, `attempts after code ${attempt}`);
      }
      same((await emailSignIn(adapter, { kind: "link", linkHash: randomHash(), binding: input.binding, purposes: SIGN_IN_ONLY })).outcome, "refused", "a link");
      same((await emailSignIn(adapter, codeProof(started.challengeId, { binding: input.binding, codeHash: randomHash() }))).outcome, "refused", "code 5");
      same((await rows(adapter, "emailChallenges")).length, 0, "challenges after the fifth code");
      same([(await rows(adapter, "users")).length, (await rows(adapter, "accounts")).length], [0, 0], "users and accounts");
    });

    contractCase("TST-0157: only the hash of what was sent is written, so a code completes no challenge sent as a link only, nor a link one sent as a code only", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const linkOnly = challengeInput("ada@example.com");
      const linkStarted = await adapter.startEmailChallenge(linkOnly);
      const linkHash = randomHash();
      same((await adapter.claimEmailChallenge(linkStarted.challengeId, true, null, linkHash)).outcome, "send", "the link-only claim");
      const codeOnly = challengeInput("bob@example.com");
      const codeStarted = await adapter.startEmailChallenge(codeOnly);
      const codeHash = randomHash();
      same((await adapter.claimEmailChallenge(codeStarted.challengeId, true, codeHash, null)).outcome, "send", "the code-only claim");
      const stored = await rows(adapter, "emailChallenges");
      same(stored.map((row) => [row.emailLower, row.codeHash, row.linkHash]), [["ada@example.com", undefined, linkHash], ["bob@example.com", codeHash, undefined]], "the hashes stored");
      same(await adapter.claimEmailChallenge(linkStarted.challengeId, true, randomHash(), null), { outcome: "none" }, "a later code hash on the link-only challenge");
      await refused(adapter.claimEmailChallenge(codeStarted.challengeId, true, null, null), "a claim with neither hash");

      same((await emailSignIn(adapter, codeProof(linkStarted.challengeId, { binding: linkOnly.binding, codeHash: randomHash() }))).outcome, "refused", "a code for the link-only challenge");
      same((await rows(adapter, "emailChallenges")).find((row) => row._id === linkStarted.challengeId)?.attempts, 1, "the code counts as a wrong one");
      same((await emailSignIn(adapter, { kind: "link", linkHash: randomHash(), binding: codeOnly.binding, purposes: SIGN_IN_ONLY })).outcome, "refused", "a link for the code-only challenge");
      same((await rows(adapter, "users")).length, 0, "users after the refusals");
      same((await emailSignIn(adapter, { kind: "link", linkHash, binding: linkOnly.binding, purposes: SIGN_IN_ONLY })).outcome, "signed_in", "the link that was sent");
      same((await emailSignIn(adapter, codeProof(codeStarted.challengeId, { binding: codeOnly.binding, codeHash }))).outcome, "signed_in", "the code that was sent");
    });

    contractCase("TST-0157: a route takes a challenge only when its purpose is one whose message carried what the route takes", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const sent = await sendChallenge(adapter, "ada@example.com");
      same((await emailSignIn(adapter, { ...codeProof(sent.challengeId, sent), purposes: [] })).outcome, "refused", "the right code at a route that takes no sign-in code");
      same((await emailSignIn(adapter, { kind: "link", linkHash: sent.linkHash, binding: sent.binding, purposes: [] })).outcome, "refused", "the right link at a route that takes no sign-in link");
      same((await emailSignIn(adapter, { kind: "link", linkHash: sent.linkHash, binding: null, purposes: [] })).outcome, "refused", "the link without its cookie there, not other_browser");
      same((await rows(adapter, "emailChallenges"))[0]?.attempts, 0, "nothing counted");
      same((await rows(adapter, "users")).length, 0, "users after the refusals");
      same((await emailSignIn(adapter, codeProof(sent.challengeId, sent))).outcome, "signed_in", "the same code where sign-in codes are taken");
    });

    contractCase("TST-0157: a sent code signs in once through the email account, which sign-up off never makes", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const sent = await sendChallenge(adapter, "ada@example.com", true);
      same((await emailSignIn(adapter, codeProof(sent.challengeId, sent), false)).outcome, "refused", "an unknown address with sign-up off");
      same((await rows(adapter, "users")).length, 0, "users after the refusal");

      const signed = await emailSignIn(adapter, codeProof(sent.challengeId, sent), true);
      check(signed.outcome === "signed_in", `the right code signs in, not ${signed.outcome}`);
      const [account] = await rows(adapter, "accounts");
      same([account?.provider, account?.providerUserId, account?.emailVerified, account?.userId], ["email", "ada@example.com", true, signed.userId], "the email account");
      same((await rows(adapter, "emailChallenges")).length, 0, "challenges after the sign-in");
      same((await emailSignIn(adapter, codeProof(sent.challengeId, sent))).outcome, "refused", "the same code again");

      // The account now exists, so sign-up off finds it, and the user keeps its name.
      const again = await sendChallenge(adapter, "ada@example.com", false);
      const second = await emailSignIn(adapter, codeProof(again.challengeId, again), false);
      check(second.outcome === "signed_in", "the second sign-in");
      same([second.userId, second.displayName, (await rows(adapter, "users")).length], [signed.userId, "ada", 1], "the same user");
      same((await rows(adapter, "authEvents")).filter((event) => event.type === "sign_in").length, 2, "sign_in events");
    });

    contractCase("TST-0157: each wrong code counts, the fifth voids the challenge, and the right code then fails", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const sent = await sendChallenge(adapter, "ada@example.com");
      const wrong = codeProof(sent.challengeId, { binding: sent.binding, codeHash: randomHash() });
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        same((await emailSignIn(adapter, wrong)).outcome, "refused", `wrong code ${attempt}`);
        same((await rows(adapter, "emailChallenges"))[0]?.attempts, attempt, `attempts after wrong code ${attempt}`);
      }
      same((await emailSignIn(adapter, wrong)).outcome, "refused", "wrong code 5");
      same((await rows(adapter, "emailChallenges")).length, 0, "challenges after the fifth wrong code");
      same((await emailSignIn(adapter, codeProof(sent.challengeId, sent))).outcome, "refused", "the right code after the fifth wrong one");
      same((await rows(adapter, "users")).length, 0, "users");
    });

    contractCase("TST-0157: a code without the challenge's binding is refused before it counts, so it uses up none of the five tries", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const sent = await sendChallenge(adapter, "ada@example.com");
      // Someone without the email cookie names the challenge with another binding: every wrong code is refused and none counts.
      const stranger = codeProof(sent.challengeId, { binding: "x".repeat(22), codeHash: randomHash() });
      for (let attempt = 1; attempt <= 5; attempt += 1) same((await emailSignIn(adapter, stranger)).outcome, "refused", `a code without the binding, ${attempt}`);
      same((await emailSignIn(adapter, codeProof(sent.challengeId, { binding: "x".repeat(22), codeHash: sent.codeHash }))).outcome, "refused", "the right code without the binding");
      same((await rows(adapter, "emailChallenges")).map((row) => row.attempts), [0], "attempts after the codes without the binding");
      same((await emailSignIn(adapter, codeProof(sent.challengeId, sent))).outcome, "signed_in", "the person who asked, with the right code");
    });

    contractCase("TST-0157: a link completes only with its challenge's binding, and an expired challenge is refused", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const start = adapter.clock.now();
      const sent = await sendChallenge(adapter, "ada@example.com");
      same((await emailSignIn(adapter, { kind: "link", linkHash: sent.linkHash, binding: null, purposes: SIGN_IN_ONLY })).outcome, "other_browser", "the link with no cookie");
      same((await emailSignIn(adapter, { kind: "link", linkHash: sent.linkHash, binding: "x".repeat(22), purposes: SIGN_IN_ONLY })).outcome, "other_browser", "the link with another challenge's cookie");
      same((await emailSignIn(adapter, { kind: "link", linkHash: randomHash(), binding: sent.binding, purposes: SIGN_IN_ONLY })).outcome, "refused", "an unknown link");
      same((await rows(adapter, "users")).length, 0, "users after the refusals");
      // Time only moves forward on every adapter: the first link signs in a moment before its expiry, the second is
      // refused at its own.
      const later = await sendChallenge(adapter, "bob@example.com");
      adapter.clock.set(start + 599_999);
      same((await emailSignIn(adapter, { kind: "link", linkHash: sent.linkHash, binding: sent.binding, purposes: SIGN_IN_ONLY })).outcome, "signed_in", "the link a moment before its expiry");
      const laterExpiry = (await rows(adapter, "emailChallenges")).find((row) => row.linkHash === later.linkHash)?.expiresAt as number;
      adapter.clock.set(laterExpiry);
      same((await emailSignIn(adapter, { kind: "link", linkHash: later.linkHash, binding: later.binding, purposes: SIGN_IN_ONLY })).outcome, "refused", "the link at its expiry");
    });

    contractCase("TST-0157: startEmailChallenge starts one sweep, which deletes expired challenges, sent or not, and clears its guard", ["startEmailChallenge", "sweepEmailChallenges"], async () => {
      const adapter = createAdapter({});
      const guard = async () => (await rows(adapter, "cleanupJobs")).filter((row) => row.key === "email_challenges_sweep");
      await adapter.startEmailChallenge(challengeInput("ada@example.com"));
      await adapter.startEmailChallenge(challengeInput("bob@example.com"));
      same((await guard()).length, 1, "the guard after two challenges");
      same(swept(await adapter.sweepEmailChallenges()), ["swept", 0, false], "a sweep before the expiry");
      adapter.clock.advance(600_000);
      same(swept(await adapter.sweepEmailChallenges()), ["swept", 2, false], "the sweep at the expiry");
      same((await rows(adapter, "emailChallenges")).length, 0, "challenges after the sweep");
      same((await guard()).length, 0, "the guard once the table is empty");
    });

    // ---- passwords (TST-0162, TST-0164, ARC-0099 to ARC-0103; review 15 sections 2 and 5) ----

    const PASSWORD_FLOWS: readonly OperationName[] = ["readPassword", "recordPasswordFailure", "passwordSignIn", ...SIGN_IN_FLOWS];
    /** The two sign-in buckets as the route gives them, with room for a hundred failures. */
    const FAILURE_BUCKETS = [
      { key: "password_sign_in_address:contract", limit: 1000, windowSeconds: 900 },
      { key: "password_sign_in_account:contract", limit: 1000, windowSeconds: 900 },
    ] as const;
    /** One wrong password against the account's stored value, as the route counts it. */
    const failOnce = async (adapter: StorageContractAdapter, accountId: string, verifiedHash: string = CONTRACT_PASSWORD_HASH) =>
      adapter.recordPasswordFailure(FAILURE_BUCKETS, { accountId, verifiedHash });
    /** The profile of an email account, as the password flows give completeSignIn. */
    const emailWho = (address: string): SignInProfile => ({
      provider: "email",
      providerUserId: address,
      login: address,
      displayName: address.slice(0, address.indexOf("@")),
      avatarUrl: null,
      email: address,
      emailVerified: true,
    });
    /** A user signed in through an email account, with a password row holding `hash` unless it is null. */
    const passwordUser = async (adapter: StorageContractAdapter, address: string, hash: string | null = CONTRACT_PASSWORD_HASH) => {
      const signed = await signIn(adapter, emailWho(address));
      const account = (await rows(adapter, "accounts")).find((row) => row.provider === "email" && row.providerUserId === address);
      check(account !== undefined, "the email account the sign-in made");
      if (hash !== null) {
        await adapter.transact((tx) => tx.insert("passwords", { userId: signed.userId, accountId: account._id, hash, failedCount: 0, updatedAt: tx.now() }));
      }
      return { ...signed, accountId: account._id };
    };
    const passwordOf = async (adapter: StorageContractAdapter, accountId: string) => (await rows(adapter, "passwords")).find((row) => row.accountId === accountId);
    const eventsOf = async (adapter: StorageContractAdapter, userId: string) =>
      (await rows(adapter, "authEvents")).filter((event) => event.userId === userId).map((event) => (event.reason === undefined ? event.type : `${event.type}:${event.reason}`));
    const passwordSignInWith = async (adapter: StorageContractAdapter, accountId: string, verifiedHash: string, rehash: string | null = null, address = "ada@example.com") =>
      adapter.passwordSignIn(accountId, verifiedHash, rehash, await accountSubject("email", address), "contract-agent", null, newSessionId(), await nonceHash(newNonce()));
    const live = async (adapter: StorageContractAdapter, sessionId: string) => (await adapter.checkSession(sessionId)).outcome === "live";
    /** A started and sent challenge of a password purpose: the route's write, then the job's claim with the code hash. */
    const sendPasswordChallenge = async (adapter: StorageContractAdapter, started: { readonly challengeId: string }, binding: string, signUp = true) => {
      const requiredCodeHash = randomHash();
      const found = await adapter.claimEmailChallenge(started.challengeId, signUp, null, null, requiredCodeHash);
      check(found.outcome === "send", `the job's claim says send, not ${found.outcome}`);
      return { challengeId: started.challengeId, binding, codeHash: requiredCodeHash };
    };
    /** reverification.maxAgeSeconds as the routes pass it to startAddEmail and changePassword. */
    const CHANGE_WINDOW_SECONDS = 600;
    /** Stamps the session's reverification now, as the reverify family's one write does. */
    const reverified = async (adapter: StorageContractAdapter, sessionId: string) => {
      const row = (await rows(adapter, "sessions")).find((each) => each.sessionId === sessionId);
      check(row !== undefined, "the session to stamp");
      await adapter.transact((tx) => tx.patch("sessions", row._id, { lastVerifiedAt: tx.now() }));
    };
    const verifiedAt = async (adapter: StorageContractAdapter, sessionId: string) => (await rows(adapter, "sessions")).find((row) => row.sessionId === sessionId)?.lastVerifiedAt;

    always("TST-0162: keeps the unique index of a password per account and reads passwords through it", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const row = (accountId: string) => ({ userId: "users:1", accountId, hash: CONTRACT_PASSWORD_HASH, failedCount: 0, updatedAt: now });
      await adapter.transact(async (tx) => {
        await tx.insert("passwords", row("accounts:1"));
        await tx.insert("passwords", row("accounts:2"));
      });
      await refused(adapter.transact((tx) => tx.insert("passwords", { ...row("accounts:1"), userId: "users:2" })), "a second password for one account");
      same((await rows(adapter, "passwords")).length, 2, "passwords after the refused insert");
      const read = await adapter.transact(async (tx) => (await tx.query("passwords", "by_accountId", { eq: ["accounts:2"] })).map((each) => each.accountId));
      same(read, ["accounts:2"], "the read through by_accountId");
    });

    contractCase("TST-0162: a sign-up holds the password's hash and creates nothing until its code; then the user, the email account, the password and the session", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const pending = passwordHashOf("P");
      const binding = base64urlEncode(randomBytes(16));
      const started = await adapter.startEmailChallenge({ purpose: "sign_up", emailLower: "ada@example.com", binding, pendingPasswordHash: pending });
      const stored = (await rows(adapter, "emailChallenges"))[0];
      same([stored?.purpose, stored?.pendingPasswordHash, stored?.codeHash], ["sign_up", pending, undefined], "the pending challenge");
      const linkHash = randomHash();
      const requiredCodeHash = randomHash();
      const found = await adapter.claimEmailChallenge(started.challengeId, true, randomHash(), linkHash, requiredCodeHash);
      same([found.outcome, found.outcome === "send" ? found.purpose : null], ["send", "sign_up"], "the job's claim");
      const sent = (await rows(adapter, "emailChallenges"))[0];
      same([sent?.codeHash, sent?.linkHash], [requiredCodeHash, linkHash], "the sign-up's code is the required code, with the link");
      for (const table of ["users", "accounts", "passwords", "sessions"] as const) same((await rows(adapter, table)).length, 0, `${table} before the code`);

      const signed = await emailSignIn(adapter, { kind: "code", challengeId: started.challengeId, binding, codeHash: requiredCodeHash, purposes: ["sign_up"] });
      check(signed.outcome === "signed_in", `the code signs up, not ${signed.outcome}`);
      for (const table of ["users", "accounts", "passwords", "sessions"] as const) same((await rows(adapter, table)).length, 1, `${table} after the code`);
      const [account] = await rows(adapter, "accounts");
      const [password] = await rows(adapter, "passwords");
      same([account?.provider, account?.providerUserId, signed.displayName], ["email", "ada@example.com", "ada"], "the email account and the name");
      same([password?.userId, password?.accountId, password?.hash, password?.failedCount], [signed.userId, account?._id, pending, 0], "the password row");
      same((await eventsOf(adapter, signed.userId)).sort(), ["password_set", "sign_in", "sign_up"], "the events");
      same((await rows(adapter, "emailChallenges")).length, 0, "challenges after the sign-up");
    });

    contractCase("TST-0162: a sign-up for an address that has an account gets the notice and creates nothing; one whose address gained an account before its code is refused", EMAIL_FLOWS, async () => {
      const adapter = createAdapter({});
      const ada = await emailUser(adapter, "ada@example.com");
      const binding = base64urlEncode(randomBytes(16));
      const started = await adapter.startEmailChallenge({ purpose: "sign_up", emailLower: "ada@example.com", binding, pendingPasswordHash: passwordHashOf("Q") });
      same(
        sortedKeys(await adapter.claimEmailChallenge(started.challengeId, true, randomHash(), randomHash(), randomHash())),
        sortedKeys({ outcome: "notice", type: "existing_account_notice", emailLower: "ada@example.com" }),
        "the claim for a known address",
      );
      same((await rows(adapter, "emailChallenges")).length, 0, "the noticed challenge is gone");
      same(await adapter.claimEmailChallenge(started.challengeId, true, randomHash(), randomHash(), randomHash()), { outcome: "none" }, "a second run");
      same([(await rows(adapter, "passwords")).length, (await rows(adapter, "users")).length], [0, 1], "passwords and users");
      check(typeof ada === "string", "the known user");

      const late = base64urlEncode(randomBytes(16));
      const lateStart = await adapter.startEmailChallenge({ purpose: "sign_up", emailLower: "bob@example.com", binding: late, pendingPasswordHash: passwordHashOf("R") });
      const sent = await sendPasswordChallenge(adapter, lateStart, late);
      await emailUser(adapter, "bob@example.com");
      same((await emailSignIn(adapter, { kind: "code", ...sent, purposes: ["sign_up"] })).outcome, "refused", "the code after the address gained an account");
      same((await rows(adapter, "passwords")).length, 0, "passwords after the refusal");
    });

    contractCase("TST-0162: the job sends a reset code only to a usable email account, and an added address's code while its user may sign in", [...EMAIL_JOB_FLOWS, "startAddEmail"], async () => {
      const adapter = createAdapter({});
      await emailUser(adapter, "ada@example.com");
      await emailUser(adapter, "banned@example.com", "banned");
      const reset = async (address: string) => adapter.startEmailChallenge({ purpose: "reset_password", emailLower: address, binding: base64urlEncode(randomBytes(16)) });
      const ada = await reset("ada@example.com");
      const required = randomHash();
      same((await adapter.claimEmailChallenge(ada.challengeId, false, randomHash(), randomHash(), required)).outcome, "send", "a reset for a usable account");
      const adaRow = (await rows(adapter, "emailChallenges")).find((row) => row._id === ada.challengeId);
      same([adaRow?.codeHash, adaRow?.linkHash], [required, undefined], "a reset carries the code only");
      for (const address of ["nobody@example.com", "banned@example.com"]) {
        same(await adapter.claimEmailChallenge((await reset(address)).challengeId, true, randomHash(), randomHash(), randomHash()), { outcome: "none" }, `a reset for ${address}`);
      }
      const noRequired = await reset("ada@example.com");
      same(await adapter.claimEmailChallenge(noRequired.challengeId, true, randomHash(), randomHash(), null), { outcome: "none" }, "a reset while passwords are off");

      const github = await signIn(adapter);
      same((await adapter.startAddEmail(newSessionId(), "new@example.com", base64urlEncode(randomBytes(16)), CHANGE_WINDOW_SECONDS)).outcome, "user_not_found", "an unknown session");
      const holder = await signIn(adapter, emailWho("holder@example.com"));
      same((await adapter.startAddEmail(holder.sessionId, "other@example.com", base64urlEncode(randomBytes(16)), CHANGE_WINDOW_SECONDS)).outcome, "reverification_required", "a session never reverified");
      await reverified(adapter, holder.sessionId);
      same((await adapter.startAddEmail(holder.sessionId, "other@example.com", base64urlEncode(randomBytes(16)), CHANGE_WINDOW_SECONDS)).outcome, "started", "a user who has an email account: a change of address");
      await reverified(adapter, github.sessionId);
      const added = await adapter.startAddEmail(github.sessionId, "ada@example.com", base64urlEncode(randomBytes(16)), CHANGE_WINDOW_SECONDS);
      check(added.outcome === "started", "adding another user's address starts as any other");
      const addRequired = randomHash();
      same((await adapter.claimEmailChallenge(added.challengeId, false, randomHash(), randomHash(), addRequired)).outcome, "send", "the code goes to the mailbox whoever holds it");
      const addRow = (await rows(adapter, "emailChallenges")).find((row) => row._id === added.challengeId);
      same(
        [addRow?.purpose, addRow?.userId, addRow?.sessionId, addRow?.codeHash, addRow?.linkHash],
        ["verify_address", github.userId, github.sessionId, addRequired, undefined],
        "the verify_address row, bound to the session that started it",
      );
    });

    contractCase("TST-0162: a refused sign-in's one operation counts both buckets for any address, and a full bucket counts nothing", PASSWORD_FLOWS, async () => {
      const adapter = createAdapter({});
      const recorded = { outcome: "recorded", disabled: false, retryAfterSeconds: null };
      same(sortedKeys(await adapter.recordPasswordFailure(FAILURE_BUCKETS, null)), sortedKeys(recorded), "an address with no password");
      const counts = async () => (await rows(adapter, "rateLimits")).filter((row) => row.key.startsWith("password_sign_in_")).map((row) => [row.key, row.count]).sort();
      same(await counts(), [["password_sign_in_account:contract", 1], ["password_sign_in_address:contract", 1]], "both buckets after one failure");
      const tight = [{ key: "password_sign_in_account:tight", limit: 1, windowSeconds: 900 }] as const;
      same((await adapter.recordPasswordFailure(tight, null)).retryAfterSeconds, null, "the first failure in a bucket of one");
      const full = await adapter.recordPasswordFailure(tight, null);
      check(typeof full.retryAfterSeconds === "number" && full.retryAfterSeconds > 0, `a full bucket gives its wait, not ${String(full.retryAfterSeconds)}`);
      same((await rows(adapter, "rateLimits")).find((row) => row.key === "password_sign_in_account:tight")?.count, 1, "a full bucket counts nothing");
      await refused(adapter.recordPasswordFailure([], null), "no bucket");
    });

    contractCase("TST-0162: readPassword, the failure count, and the hundredth failure in a row turning the password off and starting its email", [...PASSWORD_FLOWS, ...EMAIL_JOB_FLOWS], async () => {
      const adapter = createAdapter({});
      same(await adapter.readPassword("nobody@example.com"), { outcome: "none" }, "an unknown address");
      const noPassword = await passwordUser(adapter, "code@example.com", null);
      check(noPassword.accountId.length > 0, "the code-only user");
      same(await adapter.readPassword("code@example.com"), { outcome: "none" }, "an email account with no password");
      const ada = await passwordUser(adapter, "ada@example.com");
      same(sortedKeys(await adapter.readPassword("ada@example.com")), sortedKeys({ outcome: "found", accountId: ada.accountId, hash: CONTRACT_PASSWORD_HASH, disabled: false }), "the stored password");
      same((await failOnce(adapter, ada.accountId, passwordHashOf("S"))).disabled, false, "a failure against a value changed since it was read");
      same((await passwordOf(adapter, ada.accountId))?.failedCount, 0, "which counts nothing on the password");
      for (let failure = 1; failure < 100; failure += 1) {
        same(sortedKeys(await failOnce(adapter, ada.accountId)), sortedKeys({ outcome: "recorded", disabled: false, retryAfterSeconds: null }), `failure ${failure}`);
      }
      same((await passwordOf(adapter, ada.accountId))?.failedCount, 99, "the count after 99 failures");
      same((await rows(adapter, "emailChallenges")).length, 0, "no email before the hundredth");
      const before = adapter.clock.now();
      same((await failOnce(adapter, ada.accountId)).disabled, true, "the hundredth failure");
      const off = await passwordOf(adapter, ada.accountId);
      same(off?.failedCount, 100, "the count when the password turned off");
      check(typeof off?.disabledAt === "number" && off.disabledAt >= before, `the password turned off: disabledAt ${String(off?.disabledAt)}, not at or after ${before}`);
      same((await eventsOf(adapter, ada.userId)).filter((type) => type === "password_disabled").length, 1, "password_disabled once");
      const notice = (await rows(adapter, "emailChallenges")).filter((row) => row.purpose === "password_disabled");
      same([notice.length, notice[0]?.emailLower, notice[0]?.codeHash, notice[0]?.linkHash], [1, "ada@example.com", undefined, undefined], "the notice's challenge, with no code and no link");
      same(
        sortedKeys(await adapter.claimEmailChallenge(notice[0]?._id as string, false, randomHash(), null, randomHash())),
        sortedKeys({ outcome: "notice", type: "password_disabled", emailLower: "ada@example.com" }),
        "the job's claim sends the notice",
      );
      same((await rows(adapter, "emailChallenges")).length, 0, "the notice's challenge is gone once claimed");
      const readOff = await adapter.readPassword("ada@example.com");
      same(readOff.outcome === "found" && readOff.disabled, true, "read as off");
      same((await failOnce(adapter, ada.accountId)).disabled, false, "a failure once it is off");
      same([(await passwordOf(adapter, ada.accountId))?.failedCount, (await rows(adapter, "emailChallenges")).length], [100, 0], "which counts nothing and sends nothing");
      same((await passwordSignInWith(adapter, ada.accountId, CONTRACT_PASSWORD_HASH)).outcome, "refused", "the right password once it is off");
    });

    contractCase("TST-0162: passwordSignIn signs in, sets the count back to 0 and stores a rehash; a password changed since it was read is refused", PASSWORD_FLOWS, async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com");
      for (let failure = 0; failure < 5; failure += 1) await failOnce(adapter, ada.accountId);
      const signed = await passwordSignInWith(adapter, ada.accountId, CONTRACT_PASSWORD_HASH);
      check(signed.outcome === "signed_in", `the password signs in, not ${signed.outcome}`);
      same([signed.userId, (await passwordOf(adapter, ada.accountId))?.failedCount], [ada.userId, 0], "the user and the count after the sign-in");
      const rehashed = passwordHashOf("T");
      same((await passwordSignInWith(adapter, ada.accountId, CONTRACT_PASSWORD_HASH, rehashed)).outcome, "signed_in", "a sign-in that rehashes");
      same((await passwordOf(adapter, ada.accountId))?.hash, rehashed, "the rehash stored");
      const sessionsBefore = (await rows(adapter, "sessions")).length;
      same((await passwordSignInWith(adapter, ada.accountId, CONTRACT_PASSWORD_HASH)).outcome, "refused", "the value read before the rehash");
      same((await rows(adapter, "sessions")).length, sessionsBefore, "no session for the refusal");
      await refused(passwordSignInWith(adapter, ada.accountId, CONTRACT_PASSWORD_HASH, "not a hash"), "a rehash that is not a password hash");
    });

    contractCase("TST-0162: a reset signs in the browser that completed it, sets the password, clears the disable and ends the other sessions as credential_changed", [...PASSWORD_FLOWS, ...EMAIL_JOB_FLOWS, "completePasswordReset", "checkSession"], async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com");
      const other = await signIn(adapter, emailWho("ada@example.com"));
      for (let failure = 0; failure < 100; failure += 1) await failOnce(adapter, ada.accountId);
      const resetRows = async () => (await rows(adapter, "emailChallenges")).filter((row) => row.purpose === "reset_password");
      const binding = base64urlEncode(randomBytes(16));
      const sent = await sendPasswordChallenge(adapter, await adapter.startEmailChallenge({ purpose: "reset_password", emailLower: "ada@example.com", binding }), binding);
      const fresh = passwordHashOf("U");
      const subject = await accountSubject("email", "ada@example.com");
      const complete = async (codeHash: string) =>
        adapter.completePasswordReset({ kind: "code", challengeId: sent.challengeId, binding, codeHash, purposes: ["reset_password"] }, fresh, subject, "contract-agent", null, newSessionId(), await nonceHash(newNonce()));
      same((await complete(randomHash())).outcome, "refused", "a wrong code");
      same((await resetRows())[0]?.attempts, 1, "the wrong code counts");
      adapter.clock.advance(1);
      const reset = await complete(sent.codeHash);
      check(reset.outcome === "signed_in", `the reset signs in, not ${reset.outcome}`);
      const password = await passwordOf(adapter, ada.accountId);
      same([password?.hash, password?.failedCount, password?.disabledAt], [fresh, 0, undefined], "the password after the reset");
      same([await live(adapter, ada.sessionId), await live(adapter, other.sessionId), await live(adapter, reset.sessionId)], [false, false, true], "the sessions after the reset");
      const events = await eventsOf(adapter, ada.userId);
      same(
        [events.includes("session_revoked:credential_changed"), events.includes("password_reset"), events.includes("password_set"), events.includes("session_revoked:credential_removed")],
        [true, true, false, false],
        "the events: a password replaced is password_reset",
      );
      same((await resetRows()).length, 0, "the challenge is used up");
      same((await complete(sent.codeHash)).outcome, "refused", "the same code again");
      same((await passwordSignInWith(adapter, ada.accountId, fresh)).outcome, "signed_in", "the new password signs in");
    });

    contractCase("TST-0162: a reset of an email account with no password creates one and records password_set, not password_reset", [...EMAIL_JOB_FLOWS, ...SIGN_IN_FLOWS, "completePasswordReset"], async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com", null);
      const binding = base64urlEncode(randomBytes(16));
      const sent = await sendPasswordChallenge(adapter, await adapter.startEmailChallenge({ purpose: "reset_password", emailLower: "ada@example.com", binding }), binding);
      const fresh = passwordHashOf("X");
      const subject = await accountSubject("email", "ada@example.com");
      const reset = await adapter.completePasswordReset({ kind: "code", ...sent, purposes: ["reset_password"] }, fresh, subject, "contract-agent", null, newSessionId(), await nonceHash(newNonce()));
      check(reset.outcome === "signed_in", `the reset signs in, not ${reset.outcome}`);
      same((await passwordOf(adapter, ada.accountId))?.hash, fresh, "the password the reset created");
      const events = await eventsOf(adapter, ada.userId);
      same([events.includes("password_set"), events.includes("password_reset")], [true, false], "the event says the password was set");
    });

    contractCase("TST-0162: checkResetCode checks the code before any rule or hash, counts a wrong one, and a spent right one uses up an attempt", [...EMAIL_JOB_FLOWS, "checkResetCode"], async () => {
      const adapter = createAdapter({});
      await emailUser(adapter, "ada@example.com");
      const binding = base64urlEncode(randomBytes(16));
      const sent = await sendPasswordChallenge(adapter, await adapter.startEmailChallenge({ purpose: "reset_password", emailLower: "ada@example.com", binding }), binding);
      const proof = (codeHash: string, of: string = binding) => ({ kind: "code", challengeId: sent.challengeId, binding: of, codeHash, purposes: ["reset_password"] }) as const;
      const attempts = async () => (await rows(adapter, "emailChallenges")).find((row) => row._id === sent.challengeId)?.attempts;
      same(await adapter.checkResetCode(proof(sent.codeHash), false), { outcome: "valid" }, "the right code");
      same(await attempts(), 0, "a right code counts nothing");
      same(await adapter.checkResetCode(proof(sent.codeHash, base64urlEncode(randomBytes(16))), false), { outcome: "refused" }, "another browser's binding");
      same(await attempts(), 0, "another binding counts nothing");
      same(await adapter.checkResetCode(proof(randomHash()), false), { outcome: "refused" }, "a wrong code");
      same(await attempts(), 1, "a wrong code counts");
      same(await adapter.checkResetCode(proof(sent.codeHash), true), { outcome: "valid" }, "a right code spent on a refused password");
      same(await attempts(), 2, "the spent attempt counts");
      for (let attempt = 3; attempt <= 5; attempt += 1) await adapter.checkResetCode(proof(randomHash()), false);
      same(await attempts(), undefined, "the fifth attempt deletes the challenge");
      same(await adapter.checkResetCode(proof(sent.codeHash), false), { outcome: "refused" }, "the right code once the challenge is gone");
      const signInBinding = base64urlEncode(randomBytes(16));
      const other = await adapter.startEmailChallenge({ purpose: "sign_in", emailLower: "ada@example.com", binding: signInBinding });
      const claimed = await adapter.claimEmailChallenge(other.challengeId, false, randomHash(), null, null);
      check(claimed.outcome === "send", "the sign-in code is sent");
      const signInRow = (await rows(adapter, "emailChallenges")).find((row) => row._id === other.challengeId);
      same(
        await adapter.checkResetCode({ kind: "code", challengeId: other.challengeId, binding: signInBinding, codeHash: signInRow?.codeHash as string, purposes: ["reset_password"] }, false),
        { outcome: "refused" },
        "a sign-in code is no reset code",
      );
    });

    contractCase("TST-0162: changePassword sets or changes the password, keeps the caller's session and ends the others as credential_changed", [...SIGN_IN_FLOWS, "changePassword", "checkSession", "revokeSession"], async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com", null);
      const other = await signIn(adapter, emailWho("ada@example.com"));
      adapter.clock.advance(1);
      const first = passwordHashOf("V");
      same(await adapter.changePassword(ada.sessionId, first, CHANGE_WINDOW_SECONDS), { outcome: "reverification_required" }, "a session never reverified");
      same([await passwordOf(adapter, ada.accountId), await live(adapter, other.sessionId)], [undefined, true], "nothing written");
      await reverified(adapter, ada.sessionId);
      same(await adapter.changePassword(ada.sessionId, first, CHANGE_WINDOW_SECONDS), { outcome: "set" }, "a first password");
      same((await passwordOf(adapter, ada.accountId))?.hash, first, "the password set");
      same([await live(adapter, ada.sessionId), await live(adapter, other.sessionId)], [true, false], "the caller's session stays, the other ends");
      same(await verifiedAt(adapter, ada.sessionId), undefined, "the change used up the reverification");
      adapter.clock.advance(1);
      const second = passwordHashOf("W");
      await reverified(adapter, ada.sessionId);
      same(await adapter.changePassword(ada.sessionId, second, CHANGE_WINDOW_SECONDS), { outcome: "changed" }, "a change");
      same((await passwordOf(adapter, ada.accountId))?.hash, second, "the password changed");
      same(await live(adapter, ada.sessionId), true, "the caller's session after the change");
      // A second change on the same reverification, as the second of two requests sent together reaches storage.
      same(await adapter.changePassword(ada.sessionId, passwordHashOf("X"), CHANGE_WINDOW_SECONDS), { outcome: "reverification_required" }, "a second change on one reverification");
      same((await passwordOf(adapter, ada.accountId))?.hash, second, "the first change's password stays");
      const events = await eventsOf(adapter, ada.userId);
      same(
        [events.filter((type) => type === "session_revoked:credential_changed").length, events.includes("password_set"), events.includes("password_changed")],
        [2, true, true],
        "the events",
      );
      const github = await signIn(adapter);
      await reverified(adapter, github.sessionId);
      same(await adapter.changePassword(github.sessionId, first, CHANGE_WINDOW_SECONDS), { outcome: "no_email_account" }, "a user with no email account");
      await adapter.revokeSession(github.sessionId, "self");
      same(await adapter.changePassword(github.sessionId, first, CHANGE_WINDOW_SECONDS), { outcome: "not_live" }, "an ended session");
    });

    contractCase("TST-0162: adding an address reports another user's address only after its code, adds a free one with account_linked, only in the session that asked, and changes an address", [...EMAIL_JOB_FLOWS, ...SIGN_IN_FLOWS, "startAddEmail", "completeAddEmail", "checkSession"], async () => {
      const adapter = createAdapter({});
      await emailUser(adapter, "taken@example.com");
      const who = profile();
      const caller = await signIn(adapter, who);
      const callerElsewhere = await signIn(adapter, who);
      const stranger = await signIn(adapter);
      const add = async (address: string) => {
        const binding = base64urlEncode(randomBytes(16));
        await reverified(adapter, caller.sessionId);
        const started = await adapter.startAddEmail(caller.sessionId, address, binding, CHANGE_WINDOW_SECONDS);
        check(started.outcome === "started", "the add starts");
        same(await verifiedAt(adapter, caller.sessionId), undefined, "the start used up the reverification");
        return sendPasswordChallenge(adapter, started, binding, false);
      };
      const proof = (sent: { readonly challengeId: string; readonly binding: string; readonly codeHash: string }, codeHash = sent.codeHash) =>
        ({ kind: "code", challengeId: sent.challengeId, binding: sent.binding, codeHash, purposes: ["verify_address"] }) as const;
      const taken = await add("taken@example.com");
      same(await adapter.completeAddEmail(proof(taken, randomHash()), caller.sessionId), { outcome: "refused" }, "a wrong code says nothing of the address");
      same(await adapter.completeAddEmail(proof(taken), caller.sessionId), { outcome: "taken" }, "the right code reports the holder");
      same((await rows(adapter, "accounts")).filter((row) => row.userId === caller.userId).length, 1, "the caller's accounts after taken");

      const free = await add("new@example.com");
      same(await adapter.completeAddEmail(proof(free), stranger.sessionId), { outcome: "refused" }, "another user's session");
      same((await rows(adapter, "emailChallenges")).find((row) => row._id === free.challengeId)?.attempts, 0, "another user's try counts nothing");
      same(await adapter.completeAddEmail(proof(free), callerElsewhere.sessionId), { outcome: "refused" }, "the same user's other session");
      same((await rows(adapter, "emailChallenges")).find((row) => row._id === free.challengeId)?.attempts, 0, "another session's try counts nothing");
      // A reverification given after the start belongs to the next change: completing this one leaves it.
      await reverified(adapter, caller.sessionId);
      const later = await verifiedAt(adapter, caller.sessionId);
      same(await adapter.completeAddEmail(proof(free), caller.sessionId), { outcome: "added" }, "the right code adds the address");
      same(await verifiedAt(adapter, caller.sessionId), later, "the completion leaves a later reverification");
      const account = (await rows(adapter, "accounts")).find((row) => row.provider === "email" && row.userId === caller.userId);
      same([account?.providerUserId, account?.emailVerified], ["new@example.com", true], "the email account");
      same(
        (await rows(adapter, "authEvents")).filter((event) => event.type === "account_linked" && event.userId === caller.userId).map((event) => [event.provider, event.providerUserId]),
        [["email", "new@example.com"]],
        "account_linked with provider email",
      );
      same([await live(adapter, caller.sessionId), await live(adapter, callerElsewhere.sessionId)], [true, true], "adding a first address ends no session");

      // A change of address (the twelve readings, point 1): the password moves, the old row goes, the other sessions end.
      const oldId = account?._id as string;
      await adapter.transact((tx) => tx.insert("passwords", { userId: caller.userId, accountId: oldId, hash: CONTRACT_PASSWORD_HASH, failedCount: 3, updatedAt: tx.now() }));
      adapter.clock.advance(1);
      const moved = await add("moved@example.com");
      same(await adapter.completeAddEmail(proof(moved), caller.sessionId), { outcome: "changed" }, "the right code changes the address");
      const emailAccounts = (await rows(adapter, "accounts")).filter((row) => row.provider === "email" && row.userId === caller.userId);
      same(emailAccounts.map((row) => row.providerUserId), ["moved@example.com"], "one email account, at the new address");
      const passwords = (await rows(adapter, "passwords")).filter((row) => row.userId === caller.userId);
      same([passwords.length, passwords[0]?.accountId, passwords[0]?.hash], [1, emailAccounts[0]?._id, CONTRACT_PASSWORD_HASH], "the password moved to the new account");
      same([await live(adapter, caller.sessionId), await live(adapter, callerElsewhere.sessionId)], [true, false], "the caller's session stays, the other ends");
      const events = await eventsOf(adapter, caller.userId);
      same(
        [events.includes("session_revoked:credential_changed"), (await rows(adapter, "authEvents")).some((event) => event.type === "account_unlinked" && event.providerUserId === "new@example.com")],
        [true, true],
        "credential_changed, and the old address unlinked",
      );
    });

    contractCase(
      "review 15 section 5: a reverification is used up when an address change starts, so a second add and a password change after it are refused, and a new add voids the user's earlier one",
      [...EMAIL_JOB_FLOWS, ...SIGN_IN_FLOWS, "startAddEmail", "completeAddEmail", "changePassword", "checkSession"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com");
        const start = (sessionId: string, address: string, binding: string) => adapter.startAddEmail(sessionId, address, binding, CHANGE_WINDOW_SECONDS);
        const pending = async () =>
          (await rows(adapter, "emailChallenges")).filter((row) => row.purpose === "verify_address" && row.userId === ada.userId).map((row) => row.emailLower);
        const proof = (sent: { readonly challengeId: string; readonly binding: string; readonly codeHash: string }) =>
          ({ kind: "code", challengeId: sent.challengeId, binding: sent.binding, codeHash: sent.codeHash, purposes: ["verify_address"] }) as const;
        const sendAdd = async (sessionId: string, address: string) => {
          const binding = base64urlEncode(randomBytes(16));
          const started = await start(sessionId, address, binding);
          check(started.outcome === "started", `the add of ${address} starts, not ${started.outcome}`);
          return sendPasswordChallenge(adapter, started, binding, false);
        };

        // A new add voids every earlier unused one of the user, whatever its address or session.
        const elsewhere = await signIn(adapter, emailWho("ada@example.com"));
        await reverified(adapter, elsewhere.sessionId);
        const fromElsewhere = await sendAdd(elsewhere.sessionId, "three@example.com");
        await reverified(adapter, ada.sessionId);
        const earlier = await sendAdd(ada.sessionId, "four@example.com");
        same(await pending(), ["four@example.com"], "the other session's change is voided");
        same(await adapter.completeAddEmail(proof(fromElsewhere), elsewhere.sessionId), { outcome: "refused" }, "the other session's earlier challenge's code");

        // One reverification, two adds: the second is refused and starts nothing, so only one change can complete.
        await reverified(adapter, ada.sessionId);
        const one = await sendAdd(ada.sessionId, "one@example.com");
        same(await pending(), ["one@example.com"], "only the newest change is pending");
        same(await adapter.completeAddEmail(proof(earlier), ada.sessionId), { outcome: "refused" }, "the earlier challenge's code");
        same((await start(ada.sessionId, "two@example.com", base64urlEncode(randomBytes(16)))).outcome, "reverification_required", "a second add on one reverification");
        same(await pending(), ["one@example.com"], "the refused add starts nothing");
        // Reverify, start an address change, change the password: the password change is refused.
        same(await adapter.changePassword(ada.sessionId, passwordHashOf("N"), CHANGE_WINDOW_SECONDS), { outcome: "reverification_required" }, "a password change after the add");
        same((await passwordOf(adapter, ada.accountId))?.hash, CONTRACT_PASSWORD_HASH, "the password unchanged");
        same(await adapter.completeAddEmail(proof(one), ada.sessionId), { outcome: "changed" }, "the one change completes");
        same(
          (await rows(adapter, "accounts")).filter((row) => row.provider === "email" && row.userId === ada.userId).map((row) => row.providerUserId),
          ["one@example.com"],
          "the address is the one change's",
        );
      },
    );

    contractCase("TST-0162: removing an email account deletes its password, and deleting the user deletes it too", [...SIGN_IN_FLOWS, "unlinkAccount", "deleteUserStart", "cleanupBatch"], async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com");
      const github = profile();
      await adapter.transact((tx) => tx.insert("accounts", { userId: ada.userId, provider: github.provider, providerUserId: github.providerUserId, login: "a", linkedAt: tx.now() }));
      same((await adapter.unlinkAccount(ada.userId, { provider: "email", providerUserId: "ada@example.com" }, ada.sessionId)).outcome, "unlinked", "the unlink");
      same((await rows(adapter, "passwords")).length, 0, "passwords after the unlink");

      const bob = await passwordUser(adapter, "bob@example.com");
      await adapter.deleteUserStart(bob.userId);
      same((await adapter.cleanupBatch(bob.userId)).outcome, "done", "the cleanup");
      same((await rows(adapter, "passwords")).length, 0, "passwords after the deletion");
    });

    contractCase("TST-0162: the admin read says whether a password is set and off on the email account only, and no view holds a hash", [...PASSWORD_FLOWS, ...EMAIL_JOB_FLOWS, "adminGetUser", "getSelf"], async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com");
      adapter.clock.advance(1);
      await adapter.transact((tx) => tx.insert("accounts", { userId: ada.userId, provider: "github", providerUserId: "contract-1", login: "ada", linkedAt: tx.now() }));
      const view = await adapter.adminGetUser(ada.userId);
      same(
        view?.accounts.map((account) => [account.provider, "passwordSet" in account ? account.passwordSet : "none", "passwordDisabled" in account ? account.passwordDisabled : "none"]),
        [
          ["email", true, false],
          ["github", "none", "none"],
        ],
        "the password state, on the email account only",
      );
      for (let failure = 0; failure < 100; failure += 1) await failOnce(adapter, ada.accountId);
      same((await adapter.adminGetUser(ada.userId))?.accounts.map((account) => account.passwordDisabled), [true, undefined], "off after 100 failures");
      const self = await adapter.getSelf(ada.sessionId);
      const seen = JSON.stringify([view, await adapter.adminGetUser(ada.userId), self, await rows(adapter, "authEvents")]);
      same([seen.includes("evo-pbkdf2"), seen.includes(CONTRACT_PASSWORD_HASH.slice(-20))], [false, false], "no hash in the views or events");
    });

    contractCase(
      "review 15 section 5: an emailed code or the password confirms identity for this session only, getSelf gives the password state on the email account, and the admin list shows the address as the login",
      [...PASSWORD_FLOWS, ...EMAIL_JOB_FLOWS, "startReverifyCode", "reverifyWithCode", "reverifyWithPassword", "checkSession", "getSelf", "adminListUsers"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com");
        const elsewhere = await signIn(adapter, emailWho("ada@example.com"));
        const bob = await passwordUser(adapter, "bob@example.com");
        const stamp = async (sessionId: string) => {
          const checked = await adapter.checkSession(sessionId);
          return checked.outcome === "live" ? checked.session.lastVerifiedAt : "not live";
        };
        const refusedOutcome = { outcome: "refused" };
        const reverifiedOutcome = { outcome: "reverified" };

        // The emailed code: only to the user's own address, only this session completes it, once.
        const binding = base64urlEncode(randomBytes(16));
        same((await adapter.startReverifyCode(ada.sessionId, "bob@example.com", binding)).outcome, "no_email_account", "another user's address");
        same((await adapter.startReverifyCode(newSessionId(), "ada@example.com", binding)).outcome, "not_live", "an unknown session");
        const started = await adapter.startReverifyCode(ada.sessionId, "ada@example.com", binding);
        check(started.outcome === "started", "the code starts");
        const sent = await sendPasswordChallenge(adapter, started, binding);
        const row = async () => (await rows(adapter, "emailChallenges")).find((each) => each._id === sent.challengeId);
        same([(await row())?.purpose, (await row())?.sessionId, (await row())?.userId], ["reverify", ada.sessionId, ada.userId], "the reverify row");
        const proof = (codeHash: string) => ({ kind: "code", challengeId: sent.challengeId, binding, codeHash, purposes: ["reverify"] }) as const;
        same(await adapter.reverifyWithCode(proof(sent.codeHash), elsewhere.sessionId), refusedOutcome, "the same user's other session");
        same((await row())?.attempts, 0, "another session's try counts nothing");
        same(await adapter.reverifyWithCode(proof(randomHash()), ada.sessionId), refusedOutcome, "a wrong code");
        same((await row())?.attempts, 1, "a wrong code counts");
        same(await adapter.reverifyWithCode(proof(sent.codeHash), ada.sessionId), reverifiedOutcome, "the right code");
        same([typeof (await stamp(ada.sessionId)), await stamp(elsewhere.sessionId)], ["number", undefined], "only this session is stamped");
        same(await adapter.reverifyWithCode(proof(sent.codeHash), ada.sessionId), refusedOutcome, "the code works once");

        // The password: the stored value, of the session user's own email account, not turned off.
        same(await adapter.reverifyWithPassword(elsewhere.sessionId, ada.accountId, passwordHashOf("X")), refusedOutcome, "a value that is not stored");
        same(await adapter.reverifyWithPassword(elsewhere.sessionId, bob.accountId, CONTRACT_PASSWORD_HASH), refusedOutcome, "another user's password");
        await failOnce(adapter, ada.accountId);
        same((await passwordOf(adapter, ada.accountId))?.failedCount, 1, "a failure before");
        same(await adapter.reverifyWithPassword(elsewhere.sessionId, ada.accountId, CONTRACT_PASSWORD_HASH), reverifiedOutcome, "the right password");
        same([typeof (await stamp(elsewhere.sessionId)), (await passwordOf(adapter, ada.accountId))?.failedCount], ["number", 0], "stamped, and the count back to 0");

        // getSelf's password state, on the email account only; a failure leaves the change time.
        const setAt = (await passwordOf(adapter, ada.accountId))?.updatedAt;
        await adapter.transact((tx) => tx.insert("accounts", { userId: ada.userId, provider: "github", providerUserId: "contract-7", login: "ada", linkedAt: tx.now() + 1 }));
        const state = async () => {
          const self = await adapter.getSelf(ada.sessionId);
          return self.outcome === "found" ? self.accounts.map((account) => [account.provider, account.passwordSet, account.passwordChangedAt, account.passwordDisabled]) : [];
        };
        same(await state(), [["email", true, setAt, false], ["github", undefined, undefined, undefined]], "the password state on the email account");
        adapter.clock.advance(1);
        for (let failure = 0; failure < 100; failure += 1) await failOnce(adapter, ada.accountId);
        same(await state(), [["email", true, setAt, true], ["github", undefined, undefined, undefined]], "turned off, the change time kept");
        same(await adapter.reverifyWithPassword(ada.sessionId, ada.accountId, CONTRACT_PASSWORD_HASH), refusedOutcome, "a turned-off password confirms nobody");
        const carol = await signIn(adapter, emailWho("carol@example.com"));
        const carolSelf = await adapter.getSelf(carol.sessionId);
        same(carolSelf.outcome === "found" ? [carolSelf.accounts[0]?.passwordSet, carolSelf.accounts[0]?.passwordChangedAt] : [], [false, null], "no password");

        // The admin list: an email-only user's login is the address (the five points, point 4).
        const listed = await adapter.adminListUsers({ search: null, banned: false, cursor: null });
        same(listed.outcome === "page" ? listed.users.find((user) => user.id === bob.userId)?.login : "no page", "bob@example.com", "the address as the login");
      },
    );

    // ---- the second factor (TST-0182, ARC-0115; review 16 sections 3, 4, 7 and 13 to 15) ----

    const SECOND_FACTOR_FLOWS: readonly OperationName[] = [...SIGN_IN_FLOWS, "readSecondFactor", "startSecondFactor", "confirmSecondFactor", "checkSession"];
    /** A sealed secret as sealSecret writes one: 55 bytes in base64url. Storage never opens it. */
    const sealedSecret = (): string => base64urlEncode(randomBytes(55));
    /** A sealed backup code as sealBackupCode writes one: 71 bytes, 95 base64url characters. Storage never opens it. */
    const sealedCode = (): string => base64urlEncode(randomBytes(71));
    /** Ten distinct sealed backup codes, as the route makes them for a set (review 20 section 2). */
    const backupHashes = (): string[] => Array.from({ length: 10 }, () => sealedCode());
    /** The user's secondFactors rows. */
    const factorRows = async (adapter: StorageContractAdapter, userId: string) => (await rows(adapter, "secondFactors")).filter((row) => row.userId === userId);
    /** The user's notice rows: purpose, address, whether a code or a link hash is on it, and the count it carries. */
    const noticesOf = async (adapter: StorageContractAdapter, userId: string) =>
      (await rows(adapter, "emailChallenges"))
        .filter((row) => row.userId === userId)
        .map((row) => [row.purpose, row.emailLower, row.codeHash === undefined && row.linkHash === undefined, row.codesLeft ?? null]);
    /** A signed-in person with a confirmed authenticator and backup codes: the sealed secret, the hashes and the step. */
    const enrolled = async (adapter: StorageContractAdapter, signed: SignedIn, notify = true) => {
      await reverified(adapter, signed.sessionId);
      const secretSealed = sealedSecret();
      const started = await adapter.startSecondFactor({ sessionId: signed.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, secretSealed);
      same(started, { outcome: "started", replacing: false }, "the first start");
      const hashes = backupHashes();
      same(await adapter.confirmSecondFactor(signed.userId, secretSealed, secretSealed, 1000, hashes, notify), { outcome: "enabled" }, "the first confirm");
      return { secretSealed, hashes, step: 1000 };
    };
    /** Every value a second factor must never show, for the scans of views, events and the notice rows. */
    const scanFor = (text: string, secrets: readonly string[], what: string) => {
      for (const secret of secrets) check(!text.includes(secret), `${what} holds a secret, a sealed secret or a hash`);
    };

    always("TST-0182: keeps one secondFactors row per user and kind, and reads the unconfirmed rows through the sweep's index", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const row = (userId: string, confirmedAt?: number) => ({
        userId,
        kind: "totp" as const,
        secretSealed: sealedSecret(),
        lastUsedStep: null,
        backupCodeHashes: [],
        createdAt: now,
        ...(confirmedAt === undefined ? {} : { confirmedAt }),
      });
      await adapter.transact(async (tx) => {
        await tx.insert("secondFactors", row("users:1"));
        await tx.insert("secondFactors", row("users:2", now));
      });
      await refused(adapter.transact((tx) => tx.insert("secondFactors", row("users:1", now))), "a second row for one user and kind");
      same((await rows(adapter, "secondFactors")).length, 2, "rows after the refused insert");
      const read = await adapter.transact(async (tx) => ({
        byUser: (await tx.query("secondFactors", "by_userId_kind", { eq: ["users:2", "totp"] })).map((each) => each.userId),
        unconfirmed: (await tx.query("secondFactors", "by_confirmedAt_createdAt", { eq: [undefined], lte: now })).map((each) => each.userId),
      }));
      same(read, { byUser: ["users:2"], unconfirmed: ["users:1"] }, "the reads through the two indexes");
    });

    contractCase(
      "TST-0182: a start needs a recent verification and uses it up; a second start replaces an unconfirmed secret; confirm takes only the waiting secret, once, and starts the notice",
      SECOND_FACTOR_FLOWS,
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com", null);
        const starter = { sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS };
        const first = sealedSecret();
        same(await adapter.startSecondFactor(starter, first), { outcome: "reverification_required" }, "a session never reverified");
        same((await factorRows(adapter, ada.userId)).length, 0, "nothing written");
        same(await adapter.startSecondFactor({ sessionId: newSessionId(), maxAgeSeconds: CHANGE_WINDOW_SECONDS }, first), { outcome: "not_live" }, "an unknown session");
        await reverified(adapter, ada.sessionId);
        same(await adapter.startSecondFactor(starter, first), { outcome: "started", replacing: false }, "a start with a recent verification");
        same(await verifiedAt(adapter, ada.sessionId), undefined, "the start used the verification up");
        same(await adapter.startSecondFactor(starter, sealedSecret()), { outcome: "reverification_required" }, "a second start on the same verification");
        await reverified(adapter, ada.sessionId);
        const second = sealedSecret();
        same(await adapter.startSecondFactor(starter, second), { outcome: "started", replacing: false }, "a second start");
        const stored = await factorRows(adapter, ada.userId);
        same([stored.length, stored[0]?.secretSealed === second, stored[0]?.confirmedAt, stored[0]?.lastUsedStep, stored[0]?.backupCodeHashes], [1, true, undefined, null, []], "one unconfirmed row, the second secret");
        same(sortedKeys(await adapter.readSecondFactor(ada.userId)), sortedKeys({ secretSealed: second, confirmed: false, lastUsedStep: null, backupCodesRemaining: 0, backupCodeHashes: [], createdAt: stored[0]?.createdAt }), "the row the handler reads");

        const hashes = backupHashes();
        same(await adapter.confirmSecondFactor(ada.userId, first, first, 7, hashes, true), { outcome: "changed" }, "confirm with the secret a later start replaced");
        same(await adapter.confirmSecondFactor(ada.userId, second, second, 7, null, true), { outcome: "refused" }, "a first confirm without backup codes");
        same((await eventsOf(adapter, ada.userId)).includes("second_factor_enabled"), false, "no event for a refused confirm");
        const before = adapter.clock.now();
        same(await adapter.confirmSecondFactor(ada.userId, second, second, 7, hashes, true), { outcome: "enabled" }, "confirm with the waiting secret");
        const confirmed = (await factorRows(adapter, ada.userId))[0];
        same([confirmed?.lastUsedStep, confirmed?.backupCodeHashes], [7, hashes], "the step and the hashes stored");
        check(typeof confirmed?.confirmedAt === "number" && confirmed.confirmedAt >= before, "confirmedAt is set");
        same(await adapter.confirmSecondFactor(ada.userId, second, second, 8, backupHashes(), true), { outcome: "refused" }, "a second confirm of one secret");
        same((await eventsOf(adapter, ada.userId)).filter((type) => type === "second_factor_enabled").length, 1, "second_factor_enabled once");
        same(await noticesOf(adapter, ada.userId), [["second_factor_enabled", "ada@example.com", true, null]], "the notice, with no code and no link");
        const notice = (await rows(adapter, "emailChallenges")).find((row) => row.purpose === "second_factor_enabled");
        same(
          sortedKeys(await adapter.claimEmailChallenge(notice?._id as string, false, randomHash(), null, randomHash())),
          sortedKeys({ outcome: "notice", type: "second_factor_enabled", emailLower: "ada@example.com" }),
          "the job's claim of the notice",
        );
        same((await rows(adapter, "emailChallenges")).length, 0, "the notice's row is gone once claimed");

        // A user with no email account gets no notice, and a confirm with notify false starts none: the change still happens.
        const github = await signIn(adapter);
        await enrolled(adapter, github);
        const quiet = await passwordUser(adapter, "quiet@example.com", null);
        await enrolled(adapter, quiet, false);
        same([await noticesOf(adapter, github.userId), await noticesOf(adapter, quiet.userId)], [[], []], "no notice without an email account or a sender");
        same((await factorRows(adapter, quiet.userId))[0]?.confirmedAt !== undefined, true, "the factor is on all the same");
      },
    );

    contractCase("TST-0182: an unconfirmed secret more than an hour old is refused at confirm, and the sweep removes it while keeping a confirmed one", [...SECOND_FACTOR_FLOWS, "sweepSecondFactors"], async () => {
      const adapter = createAdapter({});
      const ada = await signIn(adapter);
      const bob = await signIn(adapter);
      await enrolled(adapter, bob);
      await reverified(adapter, ada.sessionId);
      const late = sealedSecret();
      await adapter.startSecondFactor({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, late);
      const guard = async () => (await rows(adapter, "cleanupJobs")).filter((row) => row.key === "second_factors_sweep");
      same((await guard()).length, 1, "the start started one sweep");
      same(swept(await adapter.sweepSecondFactors()), ["swept", 0, false], "a sweep before the hour");
      // From the row's own time: an adapter's clock may run on past the test's between commits (convex-test's does).
      adapter.clock.set(((await factorRows(adapter, ada.userId))[0]?.createdAt as number) + 3_600_001);
      same(await adapter.confirmSecondFactor(ada.userId, late, late, 3, backupHashes(), true), { outcome: "refused" }, "confirm after an hour");
      same(swept(await adapter.sweepSecondFactors()), ["swept", 1, false], "the sweep after the hour");
      same([(await factorRows(adapter, ada.userId)).length, (await factorRows(adapter, bob.userId)).length], [0, 1], "the unconfirmed row went, the confirmed one stays");
      same((await guard()).length, 0, "the guard once no unconfirmed row is left");
    });

    contractCase("TST-0182: acceptTotpStep takes a step once and never an earlier one, and of two calls with one step exactly one is accepted", [...SECOND_FACTOR_FLOWS, "acceptTotpStep"], async () => {
      const adapter = createAdapter({});
      const ada = await signIn(adapter);
      await reverified(adapter, ada.sessionId);
      const unconfirmed = sealedSecret();
      await adapter.startSecondFactor({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, unconfirmed);
      same(await adapter.acceptTotpStep(ada.userId, unconfirmed, 5, null), { outcome: "refused" }, "an unconfirmed authenticator");
      const bob = await signIn(adapter);
      const { secretSealed, step } = await enrolled(adapter, bob);
      same(await adapter.acceptTotpStep(bob.userId, secretSealed, step, null), { outcome: "refused" }, "the step the confirm used");
      same(await adapter.acceptTotpStep(bob.userId, secretSealed, step + 1, null), { outcome: "accepted" }, "a later step");
      same(await adapter.acceptTotpStep(bob.userId, secretSealed, step + 1, null), { outcome: "refused" }, "the same step again");
      same(await adapter.acceptTotpStep(bob.userId, secretSealed, step, null), { outcome: "refused" }, "an earlier step");
      // A text that is no longer the working secret: another write came in between (review 20 section 11 R1).
      same(await adapter.acceptTotpStep(bob.userId, sealedSecret(), step + 5, null), { outcome: "changed" }, "a step matched against another secret");
      same((await factorRows(adapter, bob.userId))[0]?.lastUsedStep, step + 1, "nothing written on changed");
      const both = await Promise.all([adapter.acceptTotpStep(bob.userId, secretSealed, step + 2, null), adapter.acceptTotpStep(bob.userId, secretSealed, step + 2, null)]);
      same(both.map((each) => each.outcome).sort(), ["accepted", "refused"], "two calls with one step");
      same((await factorRows(adapter, bob.userId))[0]?.lastUsedStep, step + 2, "the last step accepted");
      same(await adapter.acceptTotpStep("users:missing", secretSealed, step + 9, null), { outcome: "refused" }, "an unknown user");
    });

    contractCase("TST-0182: a backup code works once, of two calls with one code exactly one passes, and each use records its event and a notice with the count left", [...SECOND_FACTOR_FLOWS, "consumeBackupCode"], async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com", null);
      const { hashes } = await enrolled(adapter, ada);
      const firstNotice = (await rows(adapter, "emailChallenges")).map((row) => row._id);
      same(await adapter.consumeBackupCode(ada.userId, hashes[0] as string, true, null), { outcome: "used", remaining: 9 }, "a backup code");
      // A sealed code that is no longer stored: another write came in between, so `changed` (review 20 section 11 R1).
      same(await adapter.consumeBackupCode(ada.userId, hashes[0] as string, true, null), { outcome: "changed" }, "the same code again");
      same(await adapter.consumeBackupCode(ada.userId, sealedCode(), true, null), { outcome: "changed" }, "a code that was never issued");
      const both = await Promise.all([adapter.consumeBackupCode(ada.userId, hashes[1] as string, true, null), adapter.consumeBackupCode(ada.userId, hashes[1] as string, true, null)]);
      same(both.map((each) => each.outcome).sort(), ["changed", "used"], "two calls with one code");
      same((await factorRows(adapter, ada.userId))[0]?.backupCodeHashes.length, 8, "the codes left");
      same((await eventsOf(adapter, ada.userId)).filter((type) => type === "backup_code_used").length, 2, "backup_code_used per use");
      const used = (await rows(adapter, "emailChallenges")).filter((row) => !firstNotice.includes(row._id));
      same(used.map((row) => [row.purpose, row.codesLeft]), [["backup_code_used", 9], ["backup_code_used", 8]], "a notice per use, each with its count");
      for (const hash of hashes.slice(2)) await adapter.consumeBackupCode(ada.userId, hash, false, null);
      same((await factorRows(adapter, ada.userId))[0]?.backupCodeHashes, [], "every code used");
      // The count is fixed when the code was used: the notice is claimed with it after the factor has gone.
      const ninth = used[0] as { readonly _id: string };
      await adapter.transact(async (tx) => {
        for (const row of await tx.query("secondFactors", "by_userId_kind", { eq: [ada.userId, "totp"] })) await tx.delete("secondFactors", row._id);
      });
      same(
        sortedKeys(await adapter.claimEmailChallenge(ninth._id, false, randomHash(), null, randomHash())),
        sortedKeys({ outcome: "notice", type: "backup_code_used", emailLower: "ada@example.com", codesLeft: 9 }),
        "the notice of a code used before the factor was removed",
      );
    });

    contractCase(
      "TST-0182: a start while an authenticator exists waits as a pending replacement, the old secret working until confirm swaps it in, keeping confirmedAt and the backup codes",
      [...SECOND_FACTOR_FLOWS, "acceptTotpStep", "consumeBackupCode"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com", null);
        const old = await enrolled(adapter, ada);
        const enabledAt = (await factorRows(adapter, ada.userId))[0]?.confirmedAt;
        const starter = { sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS };
        same(await adapter.startSecondFactor(starter, sealedSecret()), { outcome: "reverification_required" }, "a replacement without a recent verification");
        same(await adapter.startSecondFactor({ userId: ada.userId }, sealedSecret()), { outcome: "reverification_required" }, "a replacement from a sign-in's set-up");
        await reverified(adapter, ada.sessionId);
        const replaced = sealedSecret();
        same(await adapter.startSecondFactor(starter, replaced), { outcome: "started", replacing: true }, "a start while an authenticator exists");
        same(await verifiedAt(adapter, ada.sessionId), undefined, "the replacement used the verification up");
        await reverified(adapter, ada.sessionId);
        const pending = sealedSecret();
        same(await adapter.startSecondFactor(starter, pending), { outcome: "started", replacing: true }, "a second start overwrites the pending secret");
        let row = (await factorRows(adapter, ada.userId))[0];
        same(
          [row?.secretSealed === old.secretSealed, row?.pendingSecretSealed === pending, row?.backupCodeHashes, row?.confirmedAt],
          [true, true, old.hashes, enabledAt],
          "the working secret, the hashes and confirmedAt stay; one pending secret",
        );
        same(await adapter.acceptTotpStep(ada.userId, old.secretSealed, old.step + 1, null), { outcome: "accepted" }, "the old secret works while one is pending");
        same(await adapter.confirmSecondFactor(ada.userId, replaced, replaced, old.step + 3, null, true), { outcome: "changed" }, "confirm of a pending secret a later start replaced");
        same(await adapter.confirmSecondFactor(ada.userId, pending, pending, old.step + 3, backupHashes(), true), { outcome: "refused" }, "a replacement's confirm with backup codes");
        same(await adapter.confirmSecondFactor(ada.userId, pending, pending, old.step + 3, null, true), { outcome: "replaced" }, "confirm of the pending secret");
        row = (await factorRows(adapter, ada.userId))[0];
        same(
          [row?.secretSealed === pending, row?.pendingSecretSealed, row?.pendingCreatedAt, row?.lastUsedStep, row?.backupCodeHashes, row?.confirmedAt],
          [true, undefined, undefined, old.step + 3, old.hashes, enabledAt],
          "the new secret works, enabledAt and the backup codes kept",
        );
        same(await adapter.acceptTotpStep(ada.userId, old.secretSealed, old.step + 9, null), { outcome: "changed" }, "the replaced secret fails after the swap");
        same(await adapter.acceptTotpStep(ada.userId, pending, old.step + 4, null), { outcome: "accepted" }, "the new secret");
        // The text is no longer the one waiting, so `changed`; the route's re-read then finds nothing waiting (R1).
        same(await adapter.confirmSecondFactor(ada.userId, pending, pending, old.step + 5, null, true), { outcome: "changed" }, "a second confirm of the same secret");
        same((await adapter.consumeBackupCode(ada.userId, old.hashes[0] as string, false, null)).outcome, "used", "a backup code from before the replacement");
        const events = await eventsOf(adapter, ada.userId);
        same([events.filter((type) => type === "second_factor_enabled").length, events.filter((type) => type === "second_factor_replaced").length], [1, 1], "the events");
        same((await noticesOf(adapter, ada.userId)).map((notice) => notice[0]), ["second_factor_enabled", "authenticator_replaced"], "a replacement sends no second_factor_enabled");

        await reverified(adapter, ada.sessionId);
        const stale = sealedSecret();
        await adapter.startSecondFactor(starter, stale);
        adapter.clock.set(((await factorRows(adapter, ada.userId))[0]?.pendingCreatedAt as number) + 3_600_001);
        same(await adapter.confirmSecondFactor(ada.userId, stale, stale, old.step + 200, null, true), { outcome: "refused" }, "a pending secret more than an hour old");
        same((await factorRows(adapter, ada.userId))[0]?.secretSealed === pending, true, "the working secret stays");
      },
    );

    // ---- rotating the second-factor key (TST-0225, ARC-0115; review 20 sections 2 and 10, Q2, Q4, Q8 and Q9) ----

    /** A row's three sealed fields as a route or the reseal reads them. */
    const textsOf = async (adapter: StorageContractAdapter, userId: string) => {
      const row = (await factorRows(adapter, userId))[0];
      return { secretSealed: row?.secretSealed as string, pendingSecretSealed: row?.pendingSecretSealed ?? null, backupCodeHashes: [...(row?.backupCodeHashes ?? [])] };
    };
    /** Every value of `texts` sealed again: fresh texts of the same shape, as a reseal's next. */
    const resealedFrom = (texts: { readonly pendingSecretSealed: string | null; readonly backupCodeHashes: readonly string[] }) => ({
      secretSealed: sealedSecret(),
      pendingSecretSealed: texts.pendingSecretSealed === null ? null : sealedSecret(),
      backupCodeHashes: texts.backupCodeHashes.map(() => sealedCode()),
    });

    contractCase(
      "TST-0225: a reseal passed with acceptTotpStep or consumeBackupCode is written only while the three fields are as read, a dropped one does not block the step, and readSecondFactor gives the sealed codes",
      [...SECOND_FACTOR_FLOWS, "acceptTotpStep", "consumeBackupCode", "getSelf"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com", null);
        const { secretSealed, hashes, step } = await enrolled(adapter, ada);
        same((await adapter.readSecondFactor(ada.userId))?.backupCodeHashes, hashes, "readSecondFactor gives the sealed codes");
        const read = await textsOf(adapter, ada.userId);
        const next = resealedFrom(read);
        same(await adapter.acceptTotpStep(ada.userId, secretSealed, step + 1, { expected: read, next }), { outcome: "accepted" }, "a step with a reseal");
        let row = (await factorRows(adapter, ada.userId))[0];
        same([row?.secretSealed, row?.backupCodeHashes, row?.lastUsedStep], [next.secretSealed, next.backupCodeHashes, step + 1], "the reseal written with the step");
        same(await adapter.acceptTotpStep(ada.userId, next.secretSealed, step + 2, { expected: read, next: resealedFrom(read) }), { outcome: "accepted" }, "a reseal whose expected is stale");
        row = (await factorRows(adapter, ada.userId))[0];
        same([row?.secretSealed, row?.backupCodeHashes, row?.lastUsedStep], [next.secretSealed, next.backupCodeHashes, step + 2], "the stale reseal dropped, the step taken");

        const now = await textsOf(adapter, ada.userId);
        const again = resealedFrom(now);
        same(await adapter.consumeBackupCode(ada.userId, now.backupCodeHashes[3] as string, false, { expected: now, next: again }), { outcome: "used", remaining: 9 }, "a code with a reseal");
        const afterUse = again.backupCodeHashes.filter((_, index) => index !== 3);
        row = (await factorRows(adapter, ada.userId))[0];
        same([row?.secretSealed, row?.backupCodeHashes], [again.secretSealed, afterUse], "the resealed list, less the code used");
        same(await adapter.consumeBackupCode(ada.userId, afterUse[0] as string, false, { expected: now, next: resealedFrom(now) }), { outcome: "used", remaining: 8 }, "a code with a stale reseal");
        same((await factorRows(adapter, ada.userId))[0]?.backupCodeHashes, afterUse.slice(1), "the stale reseal dropped, the code used");

        const current = await textsOf(adapter, ada.userId);
        await refused(adapter.acceptTotpStep(ada.userId, current.secretSealed, step + 3, { expected: current, next: { ...resealedFrom(current), backupCodeHashes: backupHashes().slice(0, 7) } }), "a next with a code fewer");
        await refused(adapter.acceptTotpStep(ada.userId, current.secretSealed, step + 3, { expected: current, next: { ...resealedFrom(current), backupCodeHashes: current.backupCodeHashes.map(() => randomHash()) } }), "a next with 43-character codes");
        same((await factorRows(adapter, ada.userId))[0]?.lastUsedStep, step + 2, "nothing written by a refused reseal");
        const self = await adapter.getSelf(ada.sessionId);
        scanFor(JSON.stringify(self), [...afterUse, current.secretSealed], "getSelf");
      },
    );

    contractCase(
      "TST-0225: resealSecondFactor writes next only while all three fields equal expected, so a backup code used in between stays used and a replacement in between stays",
      [...SECOND_FACTOR_FLOWS, "resealSecondFactor", "consumeBackupCode", "acceptTotpStep"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com", null);
        const { hashes, step } = await enrolled(adapter, ada);
        await reverified(adapter, ada.sessionId);
        await adapter.startSecondFactor({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, sealedSecret());
        const read = await textsOf(adapter, ada.userId);
        check(read.pendingSecretSealed !== null, "a pending replacement to reseal as well");
        same((await adapter.consumeBackupCode(ada.userId, hashes[0] as string, false, null)).outcome, "used", "a code used between the read and the reseal");
        same(await adapter.resealSecondFactor(ada.userId, "totp", read, resealedFrom(read)), { outcome: "changed" }, "the reseal loses");
        same(await textsOf(adapter, ada.userId), { ...read, backupCodeHashes: hashes.slice(1) }, "nothing written: the used code stays used");

        const fresh = await textsOf(adapter, ada.userId);
        const next = resealedFrom(fresh);
        same(await adapter.resealSecondFactor(ada.userId, "totp", fresh, next), { outcome: "resealed" }, "the reseal against what is stored");
        same(await textsOf(adapter, ada.userId), next, "every value as next");
        const row = (await factorRows(adapter, ada.userId))[0];
        same([row?.lastUsedStep, typeof row?.confirmedAt, typeof row?.pendingCreatedAt], [step, "number", "number"], "nothing else on the row changed");
        same(await adapter.resealSecondFactor(ada.userId, "totp", fresh, resealedFrom(fresh)), { outcome: "changed" }, "the same reseal again");
        same(await adapter.resealSecondFactor("users:missing", "totp", next, resealedFrom(next)), { outcome: "changed" }, "an unknown user");

        // A replacement confirmed between a read and a reseal: the reseal loses and the confirmed secret stays.
        const before = await textsOf(adapter, ada.userId);
        same(await adapter.confirmSecondFactor(ada.userId, before.pendingSecretSealed as string, before.pendingSecretSealed as string, step + 1, null, false), { outcome: "replaced" }, "the replacement confirmed");
        same(await adapter.resealSecondFactor(ada.userId, "totp", before, resealedFrom(before)), { outcome: "changed" }, "a reseal read before the replacement");
        same((await textsOf(adapter, ada.userId)).secretSealed, before.pendingSecretSealed, "the confirmed secret stays");

        const current = await textsOf(adapter, ada.userId);
        await refused(adapter.resealSecondFactor(ada.userId, "sms", current, resealedFrom(current)), "another kind");
        await refused(adapter.resealSecondFactor(ada.userId, "totp", current, { ...resealedFrom(current), pendingSecretSealed: sealedSecret() }), "a pending secret in next only");
        await refused(adapter.resealSecondFactor(ada.userId, "totp", current, { ...resealedFrom(current), backupCodeHashes: current.backupCodeHashes.map(() => randomHash()) }), "43-character codes in next");
        same(await textsOf(adapter, ada.userId), current, "nothing written by a refused reseal");
      },
    );

    contractCase("TST-0225: the page read of secondFactors rows reads every row once with its sealed texts, and a cursor whose row went skips none", [...SECOND_FACTOR_FLOWS, "readSecondFactorPage"], async () => {
      const adapter = createAdapter({});
      const people: SignedIn[] = [];
      for (let i = 0; i < 5; i += 1) {
        const who = await signIn(adapter);
        await enrolled(adapter, who);
        people.push(who);
        adapter.clock.advance(1);
      }
      const seen: string[] = [];
      let after: string | null = null;
      for (let pages = 0; pages < 10; pages += 1) {
        const page = await adapter.readSecondFactorPage(after, 2);
        for (const row of page.rows) {
          seen.push(row.userId);
          same([row.kind, { secretSealed: row.secretSealed, pendingSecretSealed: row.pendingSecretSealed, backupCodeHashes: row.backupCodeHashes }], ["totp", await textsOf(adapter, row.userId)], "a row's sealed texts");
        }
        after = page.next;
        if (after === null) break;
      }
      same([after, [...seen].sort()], [null, people.map((who) => who.userId).sort()], "every row once, then no next");
      same(new Set(seen).size, seen.length, "no row twice");

      const first = await adapter.readSecondFactorPage(null, 2);
      const gone = first.rows[1]?.userId as string;
      await adapter.transact(async (tx) => {
        for (const row of await tx.query("secondFactors", "by_userId_kind", { eq: [gone, "totp"] })) await tx.delete("secondFactors", row._id);
      });
      const rest: string[] = [];
      let cursor = first.next;
      while (cursor !== null) {
        const page = await adapter.readSecondFactorPage(cursor, 2);
        rest.push(...page.rows.map((row) => row.userId));
        cursor = page.next;
      }
      const left = people.map((who) => who.userId).filter((id) => id !== gone && !first.rows.some((row) => row.userId === id));
      check(left.every((id) => rest.includes(id)), "a page after a cursor whose row was deleted skips no row");
      await refused(adapter.readSecondFactorPage(null, 0), "a limit of 0");
      same((await adapter.readSecondFactorPage(null, 8_000)).rows.length, 4, "a limit of 8,000, the most a page takes");
      await refused(adapter.readSecondFactorPage(null, 8_001), "a limit over 8,000");
      await refused(adapter.readSecondFactorPage("not a cursor", 2), "a cursor that is not one");
    });

    contractCase(
      "TST-0225: both branches of confirm store the secret sealed under the current key, and a backup code that is not exactly 95 base64url characters is refused at confirm and regenerate",
      [...SECOND_FACTOR_FLOWS, "regenerateBackupCodes"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com", null);
        const starter = { sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS };
        await reverified(adapter, ada.sessionId);
        const underPrevious = sealedSecret();
        await adapter.startSecondFactor(starter, underPrevious);
        const short = [...backupHashes().slice(1), randomHash()];
        const long = [...backupHashes().slice(1), base64urlEncode(randomBytes(72))];
        await refused(adapter.confirmSecondFactor(ada.userId, underPrevious, underPrevious, 7, short, true), "a 43-character code at confirm");
        await refused(adapter.confirmSecondFactor(ada.userId, underPrevious, underPrevious, 7, long, true), "a 96-character code at confirm");
        const underCurrent = sealedSecret();
        same(await adapter.confirmSecondFactor(ada.userId, underPrevious, underCurrent, 7, backupHashes(), true), { outcome: "enabled" }, "a first set-up begun before the key changed");
        same((await factorRows(adapter, ada.userId))[0]?.secretSealed, underCurrent, "the secret stored as the current key's seal");

        await reverified(adapter, ada.sessionId);
        const pendingPrevious = sealedSecret();
        await adapter.startSecondFactor(starter, pendingPrevious);
        const pendingCurrent = sealedSecret();
        same(await adapter.confirmSecondFactor(ada.userId, pendingPrevious, pendingCurrent, 8, null, true), { outcome: "replaced" }, "a replacement sealed under the previous key");
        same((await factorRows(adapter, ada.userId))[0]?.secretSealed, pendingCurrent, "the replacement stored as the current key's seal");

        await reverified(adapter, ada.sessionId);
        await refused(adapter.regenerateBackupCodes(ada.sessionId, short, CHANGE_WINDOW_SECONDS, true), "a 43-character code at regenerate");
        await refused(adapter.regenerateBackupCodes(ada.sessionId, long, CHANGE_WINDOW_SECONDS, true), "a 96-character code at regenerate");
      },
    );

    contractCase("TST-0182: new backup codes need a recent verification and use it up, and the old codes stop working", [...SECOND_FACTOR_FLOWS, "regenerateBackupCodes", "consumeBackupCode"], async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com", null);
      same(await adapter.regenerateBackupCodes(ada.sessionId, backupHashes(), CHANGE_WINDOW_SECONDS, true), { outcome: "not_found" }, "a user with no factor");
      const { hashes } = await enrolled(adapter, ada);
      const fresh = backupHashes();
      same(await adapter.regenerateBackupCodes(ada.sessionId, fresh, CHANGE_WINDOW_SECONDS, true), { outcome: "reverification_required" }, "without a recent verification");
      same((await factorRows(adapter, ada.userId))[0]?.backupCodeHashes, hashes, "nothing changed");
      await reverified(adapter, ada.sessionId);
      same(await adapter.regenerateBackupCodes(ada.sessionId, fresh, CHANGE_WINDOW_SECONDS, true), { outcome: "regenerated" }, "with one");
      same([(await factorRows(adapter, ada.userId))[0]?.backupCodeHashes, await verifiedAt(adapter, ada.sessionId)], [fresh, undefined], "the new hashes, the verification used up");
      same(await adapter.regenerateBackupCodes(ada.sessionId, backupHashes(), CHANGE_WINDOW_SECONDS, true), { outcome: "reverification_required" }, "a second regeneration on one verification");
      same(await adapter.consumeBackupCode(ada.userId, hashes[0] as string, true, null), { outcome: "changed" }, "an old code");
      same((await adapter.consumeBackupCode(ada.userId, fresh[0] as string, true, null)).outcome, "used", "a new code");
      same((await eventsOf(adapter, ada.userId)).includes("backup_codes_regenerated"), true, "backup_codes_regenerated");
      same((await noticesOf(adapter, ada.userId)).map((notice) => notice[0]), ["second_factor_enabled", "backup_codes_regenerated", "backup_code_used"], "the notices in order");
      await refused(adapter.regenerateBackupCodes(ada.sessionId, backupHashes().slice(1), CHANGE_WINDOW_SECONDS, true), "nine hashes");
      await adapter.revokeSession(ada.sessionId, "self");
      same(await adapter.regenerateBackupCodes(ada.sessionId, backupHashes(), CHANGE_WINDOW_SECONDS, true), { outcome: "not_live" }, "an ended session");
    });

    contractCase(
      "TST-0182: the person's own removal keeps the verification and spares their session; an admin's or the command line's ends every session; each records second_factor_removed and its notice",
      [...SECOND_FACTOR_FLOWS, "removeSecondFactor"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com", null);
        const adaOther = await signIn(adapter, emailWho("ada@example.com"));
        const own = { sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS };
        same(await adapter.removeSecondFactor(own, true), { outcome: "reverification_required" }, "without a recent verification");
        await reverified(adapter, ada.sessionId);
        same(await adapter.removeSecondFactor(own, true), { outcome: "not_found" }, "a user with no factor");
        await enrolled(adapter, ada);
        await reverified(adapter, ada.sessionId);
        await adapter.startSecondFactor(own, sealedSecret());
        await reverified(adapter, ada.sessionId);
        const stamp = await verifiedAt(adapter, ada.sessionId);
        adapter.clock.advance(1);
        same(await adapter.removeSecondFactor(own, true), { outcome: "removed" }, "the person's own removal");
        same([(await factorRows(adapter, ada.userId)).length, await verifiedAt(adapter, ada.sessionId)], [0, stamp], "the row and its pending secret gone; the verification kept");
        same([await live(adapter, ada.sessionId), await live(adapter, adaOther.sessionId)], [true, false], "the caller's session stays, the other ends");
        const adaEvents = await eventsOf(adapter, ada.userId);
        same([adaEvents.includes("second_factor_removed"), adaEvents.includes("session_revoked:credential_removed")], [true, true], "the events");
        same((await noticesOf(adapter, ada.userId)).at(-1), ["second_factor_removed", "ada@example.com", true, null], "the person's own wording");

        const bob = await passwordUser(adapter, "bob@example.com", null);
        const bobOther = await signIn(adapter, emailWho("bob@example.com"));
        const admin = await signIn(adapter);
        await enrolled(adapter, bob);
        same(await adapter.removeSecondFactor({ userId: bob.userId, actorUserId: admin.userId }, true), { outcome: "removed" }, "an admin's removal");
        same([await live(adapter, bob.sessionId), await live(adapter, bobOther.sessionId)], [false, false], "every session of the user ends");
        const removed = (await rows(adapter, "authEvents")).find((event) => event.type === "second_factor_removed" && event.userId === bob.userId);
        same(removed?.actorUserId, admin.userId, "the admin as actor");
        same((await noticesOf(adapter, bob.userId)).at(-1), ["second_factor_removed_by_admin", "bob@example.com", true, null], "the administrator's wording");
        same(await adapter.removeSecondFactor({ userId: bob.userId, actorUserId: admin.userId }, true), { outcome: "not_found" }, "a user whose factor is gone");
        same(await adapter.removeSecondFactor({ userId: "users:missing", actorUserId: null }, true), { outcome: "not_found" }, "an unknown user");

        const carol = await signIn(adapter);
        await enrolled(adapter, carol);
        same(await adapter.removeSecondFactor({ userId: carol.userId, actorUserId: null }, true), { outcome: "removed" }, "the command line's removal");
        const carolRemoved = (await rows(adapter, "authEvents")).find((event) => event.type === "second_factor_removed" && event.userId === carol.userId);
        same([carolRemoved?.actorUserId, await live(adapter, carol.sessionId), await noticesOf(adapter, carol.userId)], [undefined, false, []], "no actor; every session ends; no email account, no notice");
      },
    );

    contractCase(
      "TST-0182: the reads show whether a factor is on, the codes left and enabledAt, deleting the user removes the row, and no view, event or notice row holds a secret or a hash",
      [...SECOND_FACTOR_FLOWS, "getSelf", "adminGetUser", "consumeBackupCode", "deleteUserStart", "cleanupBatch"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com", null);
        const before = await adapter.getSelf(ada.sessionId);
        same(before.outcome === "found" ? before.secondFactor : null, { authenticator: false, backupCodesRemaining: 0 }, "GET /me's member with no factor");
        same((await adapter.adminGetUser(ada.userId))?.secondFactor, { authenticator: false, backupCodesRemaining: 0 }, "the admin read with no factor");
        const { secretSealed, hashes } = await enrolled(adapter, ada);
        await adapter.consumeBackupCode(ada.userId, hashes[0] as string, true, null);
        const enabledAt = (await factorRows(adapter, ada.userId))[0]?.confirmedAt;
        const after = await adapter.getSelf(ada.sessionId);
        same(after.outcome === "found" ? sortedKeys(after.secondFactor) : null, sortedKeys({ authenticator: true, backupCodesRemaining: 9, enabledAt }), "GET /me's member");
        same(sortedKeys((await adapter.adminGetUser(ada.userId))?.secondFactor), sortedKeys({ authenticator: true, backupCodesRemaining: 9, enabledAt }), "the admin read's member");
        const secrets = [secretSealed, ...hashes];
        scanFor(JSON.stringify([after, await adapter.adminGetUser(ada.userId)]), secrets, "a view");
        scanFor(JSON.stringify(await rows(adapter, "authEvents")), secrets, "an event");
        scanFor(JSON.stringify(await rows(adapter, "emailChallenges")), secrets, "a notice row");
        same((await adapter.deleteUserStart(ada.userId)).outcome, "started", "deleting the user");
        while ((await adapter.cleanupBatch(ada.userId)).outcome === "more") {
          // Run until the cleanup is done.
        }
        same(await factorRows(adapter, ada.userId), [], "the row is gone with the user");
        same(await adapter.readSecondFactor(ada.userId), null, "and the handler's read finds none");
      },
    );

    contractCase("TST-0182: a second-factor notice goes only to the email account its user still has, and is claimed once", [...SECOND_FACTOR_FLOWS, "removeSecondFactor"], async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com", null);
      await enrolled(adapter, ada);
      const [notice] = await rows(adapter, "emailChallenges");
      // The address left the user before the job ran: nothing is sent.
      await adapter.transact(async (tx) => {
        const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: ["email", "ada@example.com"], limit: 1 });
        if (account !== undefined) await tx.patch("accounts", account._id, { userId: "users:someone-else" });
      });
      same(await adapter.claimEmailChallenge(notice?._id as string, false, randomHash(), null, randomHash()), { outcome: "none" }, "an address no longer the user's");
      const bob = await passwordUser(adapter, "bob@example.com", null);
      await enrolled(adapter, bob);
      await reverified(adapter, bob.sessionId);
      await adapter.removeSecondFactor({ sessionId: bob.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, true);
      const bobNotices = (await rows(adapter, "emailChallenges")).filter((row) => row.userId === bob.userId);
      same(bobNotices.map((row) => row.purpose), ["second_factor_enabled", "second_factor_removed"], "a later notice voids no earlier one");
      const removal = bobNotices[1] as { readonly _id: string };
      same(
        sortedKeys(await adapter.claimEmailChallenge(removal._id, false, randomHash(), null, randomHash())),
        sortedKeys({ outcome: "notice", type: "second_factor_removed", emailLower: "bob@example.com", wording: "self" }),
        "the removal's notice",
      );
      same(await adapter.claimEmailChallenge(removal._id, false, randomHash(), null, randomHash()), { outcome: "none" }, "a second run of the job");
    });

    contractCase(
      "TST-0190: while secondFactor.enabled is on, a user with a second factor is refused by the password, emailed-code and provider reverify operations with nothing written; an unconfirmed set-up is no second factor",
      [...SECOND_FACTOR_FLOWS, ...PASSWORD_FLOWS, ...EMAIL_JOB_FLOWS, "startReverifyCode", "reverifyWithCode", "reverifyWithPassword", "reverify", "reverifyStart"],
      async () => {
        const adapter = createAdapter({ settings: { secondFactor: { enabled: true, required: false, passkeys: false } } });
        const refusedOutcome = { outcome: "refused" };
        const ada = await passwordUser(adapter, "ada@example.com");
        // An emailed code started and sent before the factor was turned on.
        const binding = base64urlEncode(randomBytes(16));
        const started = await adapter.startReverifyCode(ada.sessionId, "ada@example.com", binding);
        check(started.outcome === "started", "the code starts before the factor is on");
        const sent = await sendPasswordChallenge(adapter, started, binding);
        await enrolled(adapter, ada);
        const before = await everything(adapter);
        same(await adapter.reverifyWithPassword(ada.sessionId, ada.accountId, CONTRACT_PASSWORD_HASH), refusedOutcome, "the right password");
        const proof = { kind: "code", challengeId: sent.challengeId, binding, codeHash: sent.codeHash, purposes: ["reverify"] } as const;
        same(await adapter.reverifyWithCode(proof, ada.sessionId), refusedOutcome, "the right emailed code");
        same((await adapter.startReverifyCode(ada.sessionId, "ada@example.com", base64urlEncode(randomBytes(16)))).outcome, "no_email_account", "a new emailed code");
        same(await everything(adapter), before, "nothing written: no stamp, no try counted, no code started");

        const who = profile();
        const octo = await signIn(adapter, who);
        await enrolled(adapter, octo);
        const beforeProvider = await everything(adapter);
        same(await adapter.reverifyStart(octo.sessionId, [await candidate(octo.sessionId, 0, octo.nonce)]), refusedOutcome, "a provider's start");
        same(await adapter.reverify(octo.sessionId, { provider: who.provider, providerUserId: who.providerUserId }), refusedOutcome, "a provider's callback");
        same(await everything(adapter), beforeProvider, "nothing written by the provider's way");

        const bob = await passwordUser(adapter, "bob@example.com");
        await reverified(adapter, bob.sessionId);
        same((await adapter.startSecondFactor({ sessionId: bob.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, sealedSecret())).outcome, "started", "bob's unconfirmed set-up");
        same(await adapter.reverifyWithPassword(bob.sessionId, bob.accountId, CONTRACT_PASSWORD_HASH), { outcome: "reverified" }, "an unconfirmed set-up refuses nothing");
      },
    );

    // Review 16 section 17 point 13: with secondFactor.enabled off a leftover authenticator restricts nothing, and turned
    // back on it restricts again. The flows read the settings at each operation, so setting `enabled` between operations
    // is the operator turning the setting off or on over the same data.
    const switchable = () => {
      const policy = { enabled: false, required: false, passkeys: false };
      return { policy, adapter: createAdapter({ settings: { secondFactor: policy } }) };
    };
    const stamps = async (adapter: StorageContractAdapter, sessionId: string) =>
      (await rows(adapter, "authEvents")).filter((event) => event.type === "reverified" && event.sessionId === sessionId).length;

    contractCase(
      "review 16 section 17 point 13: with secondFactor.enabled off the right password confirms a user with a leftover authenticator; turned back on, it is refused with nothing written",
      [...SECOND_FACTOR_FLOWS, ...PASSWORD_FLOWS, "reverifyWithPassword"],
      async () => {
        const { policy, adapter } = switchable();
        const ada = await passwordUser(adapter, "ada@example.com");
        await enrolled(adapter, ada);
        same(await adapter.reverifyWithPassword(ada.sessionId, ada.accountId, CONTRACT_PASSWORD_HASH), { outcome: "reverified" }, "the right password, the setting off");
        same(await stamps(adapter, ada.sessionId), 1, "the session is stamped");
        same((await factorRows(adapter, ada.userId))[0]?.confirmedAt !== undefined, true, "the factor row stays");
        policy.enabled = true;
        const before = await everything(adapter);
        same(await adapter.reverifyWithPassword(ada.sessionId, ada.accountId, CONTRACT_PASSWORD_HASH), { outcome: "refused" }, "the right password, the setting back on");
        same(await everything(adapter), before, "nothing written");
      },
    );

    contractCase(
      "review 16 section 17 point 13: with secondFactor.enabled off a provider confirms a user with a leftover authenticator; turned back on, it is refused with nothing written",
      [...SECOND_FACTOR_FLOWS, "reverifyStart", "reverify"],
      async () => {
        const { policy, adapter } = switchable();
        const who = profile();
        const octo = await signIn(adapter, who);
        await enrolled(adapter, octo);
        const account = { provider: who.provider, providerUserId: who.providerUserId };
        same(await adapter.reverifyStart(octo.sessionId, [await candidate(octo.sessionId, 0, octo.nonce)]), { outcome: "accepted" }, "a provider's start, the setting off");
        same(await adapter.reverify(octo.sessionId, account), { outcome: "reverified" }, "a provider's callback, the setting off");
        same(await stamps(adapter, octo.sessionId), 1, "the session is stamped");
        policy.enabled = true;
        const before = await everything(adapter);
        same(await adapter.reverifyStart(octo.sessionId, [await candidate(octo.sessionId, 0, octo.nonce)]), { outcome: "refused" }, "a provider's start, the setting back on");
        same(await adapter.reverify(octo.sessionId, account), { outcome: "refused" }, "a provider's callback, the setting back on");
        same(await everything(adapter), before, "nothing written");
      },
    );

    contractCase(
      "review 16 section 17 point 13: with secondFactor.enabled off an emailed code confirms a user with a leftover authenticator; turned back on, no code starts and a code sent before is refused, with nothing written",
      [...SECOND_FACTOR_FLOWS, ...PASSWORD_FLOWS, ...EMAIL_JOB_FLOWS, "startReverifyCode", "reverifyWithCode"],
      async () => {
        const { policy, adapter } = switchable();
        const ada = await passwordUser(adapter, "ada@example.com");
        await enrolled(adapter, ada);
        const emailed = async () => {
          const binding = base64urlEncode(randomBytes(16));
          const started = await adapter.startReverifyCode(ada.sessionId, "ada@example.com", binding);
          check(started.outcome === "started", `the code starts with the setting off, not ${started.outcome}`);
          const sent = await sendPasswordChallenge(adapter, started, binding);
          return { kind: "code", challengeId: sent.challengeId, binding, codeHash: sent.codeHash, purposes: ["reverify"] } as const;
        };
        same(await adapter.reverifyWithCode(await emailed(), ada.sessionId), { outcome: "reverified" }, "the right emailed code, the setting off");
        same(await stamps(adapter, ada.sessionId), 1, "the session is stamped");
        const sentBefore = await emailed();
        policy.enabled = true;
        const before = await everything(adapter);
        same((await adapter.startReverifyCode(ada.sessionId, "ada@example.com", base64urlEncode(randomBytes(16)))).outcome, "no_email_account", "a new emailed code, the setting back on");
        same(await adapter.reverifyWithCode(sentBefore, ada.sessionId), { outcome: "refused" }, "the right emailed code, the setting back on");
        same(await everything(adapter), before, "nothing written: no stamp, no try counted, no code started");
      },
    );

    contractCase(
      "TST-0190: reverifyWithSecondFactor stamps the session for an authenticator step once and a backup code once, in one operation, and writes nothing when it refuses",
      [...SECOND_FACTOR_FLOWS, "reverifyWithSecondFactor", "revokeSession"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com", null);
        const { secretSealed, hashes, step } = await enrolled(adapter, ada);
        const refusedOutcome = { outcome: "refused" };
        const reverifiedOutcome = { outcome: "reverified" };
        const totp = (at: number, sealed = secretSealed) => ({ method: "authenticator", matchedSealed: sealed, step: at, reseal: null }) as const;
        const backup = (code: string) => ({ method: "backup_code", matchedSealedCode: code, reseal: null }) as const;
        const reverifiedEvents = async () => (await eventsOf(adapter, ada.userId)).filter((type) => type === "reverified").length;

        let before = await everything(adapter);
        same(await adapter.reverifyWithSecondFactor(ada.sessionId, totp(step), true), refusedOutcome, "the step the confirm used");
        same(await adapter.reverifyWithSecondFactor(ada.sessionId, totp(step + 1, sealedSecret()), true), { outcome: "changed" }, "a step of another secret");
        same(await adapter.reverifyWithSecondFactor(ada.sessionId, backup(sealedCode()), true), { outcome: "changed" }, "a backup code never issued");
        same(await adapter.reverifyWithSecondFactor(newSessionId(), totp(step + 1), true), refusedOutcome, "an unknown session");
        same(await everything(adapter), before, "nothing written by the refusals");

        same(await adapter.reverifyWithSecondFactor(ada.sessionId, totp(step + 1), true), reverifiedOutcome, "a later step");
        const stamped = await verifiedAt(adapter, ada.sessionId);
        check(typeof stamped === "number", "lastVerifiedAt is stamped");
        same([(await factorRows(adapter, ada.userId))[0]?.lastUsedStep, await reverifiedEvents()], [step + 1, 1], "the step taken and reverified recorded");
        before = await everything(adapter);
        same(await adapter.reverifyWithSecondFactor(ada.sessionId, totp(step + 1), true), refusedOutcome, "the same step again");
        same(await everything(adapter), before, "nothing written by the replay");

        const both = await Promise.all([adapter.reverifyWithSecondFactor(ada.sessionId, backup(hashes[0] as string), true), adapter.reverifyWithSecondFactor(ada.sessionId, backup(hashes[0] as string), true)]);
        same(both.map((each) => each.outcome).sort(), ["changed", "reverified"], "two calls with one backup code");
        same((await factorRows(adapter, ada.userId))[0]?.backupCodeHashes.length, 9, "the backup code used up");
        same((await eventsOf(adapter, ada.userId)).filter((type) => type === "backup_code_used").length, 1, "backup_code_used once");
        same((await noticesOf(adapter, ada.userId)).at(-1), ["backup_code_used", "ada@example.com", true, 9], "its notice with the count left");
        same(await reverifiedEvents(), 2, "reverified per stamp");

        const github = await signIn(adapter);
        before = await everything(adapter);
        same(await adapter.reverifyWithSecondFactor(github.sessionId, backup(hashes[1] as string), true), refusedOutcome, "another user's backup code");
        same(await adapter.reverifyWithSecondFactor(github.sessionId, totp(step + 5), true), refusedOutcome, "a user with no factor");
        same(await everything(adapter), before, "nothing written for another user");

        await adapter.revokeSession(ada.sessionId, "self");
        before = await everything(adapter);
        same(await adapter.reverifyWithSecondFactor(ada.sessionId, backup(hashes[1] as string), true), refusedOutcome, "an ended session");
        same(await everything(adapter), before, "the code is not used by an ended session");
        await refused(adapter.reverifyWithSecondFactor(ada.sessionId, { method: "sms", code: "123456" } as never, true), "a method other than authenticator or backup_code");
      },
    );
    // ---- the second step at sign-in (TST-0187, TST-0189, ARC-0116 to ARC-0118; review 16 sections 2, 5, 6 and 13 to 16) ----

    const CHALLENGE_FLOWS: readonly OperationName[] = [
      ...SECOND_FACTOR_FLOWS,
      "readSignInChallenge",
      "completeSignInChallenge",
      "cancelSignInChallenge",
      "sweepSignInChallenges",
      "passwordSignIn",
    ];
    /** secondFactor.enabled on, with passkeys on, and required as given. */
    const twoStep = (required = false): StorageContractOptions => ({ settings: { secondFactor: { enabled: true, required, passkeys: true } } });
    /** The slot a route gives a first factor's sign-in: a challenge id, a binding's hash and the redirect. */
    const slotOf = (redirect: string | null = "/after") => ({ challengeId: newSessionId(), bindingHash: randomHash(), redirect });
    /** The two second-factor buckets a wrong attempt counts in, for one user and one address. */
    const stepBuckets = (userId: string) => [
      { key: `second_factor_user:${userId}`, limit: 10, windowSeconds: 900 },
      { key: "second_factor_address:contract-address", limit: 30, windowSeconds: 900 },
    ];
    /** A password sign-in of the account with a slot: the first factor of most of the cases below. */
    const firstFactor = async (adapter: StorageContractAdapter, accountId: string, slot: ReturnType<typeof slotOf>, address = "ada@example.com") =>
      adapter.passwordSignIn(accountId, CONTRACT_PASSWORD_HASH, null, await accountSubject("email", address), "contract-agent", null, newSessionId(), await nonceHash(newNonce()), slot);
    /** The second step, with a fresh session id and nonce. */
    const secondStep = async (adapter: StorageContractAdapter, slot: ReturnType<typeof slotOf>, proof: SecondStepProof, userId: string, sessionId = newSessionId()) =>
      adapter.completeSignInChallenge(slot.challengeId, slot.bindingHash, proof, stepBuckets(userId), "contract-agent", null, sessionId, await nonceHash(newNonce()));
    const challengeRows = (adapter: StorageContractAdapter) => rows(adapter, "signInChallenges");
    const sessionsOf = async (adapter: StorageContractAdapter, userId: string) => (await rows(adapter, "sessions")).filter((row) => row.userId === userId);
    const signInEventsOf = async (adapter: StorageContractAdapter, userId: string) =>
      (await rows(adapter, "authEvents")).filter((event) => event.userId === userId && event.type === "sign_in").length;

    always("TST-0187: keeps one signInChallenges row per challenge id and reads it through each index", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const row = (challengeId: string, userId: string, expiresAt: number) => ({
        challengeId,
        userId,
        firstFactor: "password" as const,
        bindingHash: "b".repeat(43),
        attempts: 0,
        setupOnly: false,
        expiresAt,
        createdAt: now,
      });
      await adapter.transact(async (tx) => {
        await tx.insert("signInChallenges", row("a".repeat(22), "users:1", now + 10));
        await tx.insert("signInChallenges", row("b".repeat(22), "users:2", now + 5));
      });
      await refused(adapter.transact((tx) => tx.insert("signInChallenges", row("a".repeat(22), "users:3", now + 1))), "a second row with one challenge id");
      const read = await adapter.transact(async (tx) => [
        (await tx.query("signInChallenges", "by_challengeId", { eq: ["b".repeat(22)] })).map((each) => each.userId),
        (await tx.query("signInChallenges", "by_userId", { eq: ["users:1"] })).map((each) => each.challengeId),
        (await tx.query("signInChallenges", "by_expiresAt", { lte: now + 5 })).map((each) => each.userId),
      ]);
      same(read, [["users:2"], ["a".repeat(22)], ["users:2"]], "the reads through by_challengeId, by_userId and by_expiresAt");
    });

    contractCase("TST-0189: the one decision: off signs in as before; on asks a user with an authenticator, not one with a passkey alone; required asks everyone", CHALLENGE_FLOWS, async () => {
      // Off: a sign-in with a slot is a session, and no row is made.
      const off = createAdapter({});
      const plain = await passwordUser(off, "ada@example.com");
      await enrolled(off, plain);
      same((await firstFactor(off, plain.accountId, slotOf())).outcome, "signed_in", "secondFactor.enabled off");
      same(await challengeRows(off), [], "no challenge while it is off");

      // On: a passkey alone signs in; an authenticator is asked for, with the passkey offered beside it.
      const adapter = createAdapter(twoStep());
      const ada = await passwordUser(adapter, "ada@example.com");
      const bob = await passwordUser(adapter, "bob@example.com");
      await adapter.transact((tx) => tx.insert("passkeys", passkeyRow(bob.userId, randomHash(), tx.now())));
      same((await firstFactor(adapter, bob.accountId, slotOf(), "bob@example.com")).outcome, "signed_in", "a passkey alone does not turn two-step on");
      await enrolled(adapter, ada);
      const sessionsBefore = (await sessionsOf(adapter, ada.userId)).length;
      const eventsBefore = await signInEventsOf(adapter, ada.userId);
      const slot = slotOf();
      const asked = await firstFactor(adapter, ada.accountId, slot);
      check(asked.outcome === "second_factor", `a user with an authenticator: expected second_factor, got ${asked.outcome}`);
      same(
        [asked.pending.challengeId, asked.pending.step, asked.pending.methods, asked.pending.firstFactor, asked.pending.email],
        [slot.challengeId, "verify", ["authenticator", "backup_code"], "password", "ada@example.com"],
        "the pending challenge",
      );
      same([(await sessionsOf(adapter, ada.userId)).length, await signInEventsOf(adapter, ada.userId)], [sessionsBefore, eventsBefore], "no session and no sign_in event");
      const [stored] = await challengeRows(adapter);
      // Measured against the row's own creation time: an adapter's clock may move on between the call and this read.
      same([asked.pending.expiresAt, (stored?.expiresAt ?? 0) - (stored?.createdAt ?? 0)], [stored?.expiresAt, 600_000], "ten minutes from the first factor");
      same(
        [stored?.userId, stored?.firstFactor, stored?.attempts, stored?.redirect, stored?.setupOnly, stored?.bindingHash === slot.bindingHash],
        [ada.userId, "password", 0, "/after", false, true],
        "the stored row",
      );
      await adapter.transact((tx) => tx.insert("passkeys", passkeyRow(ada.userId, randomHash(), tx.now())));
      const both = await adapter.readSignInChallenge(slot.challengeId, slot.bindingHash);
      same(both.outcome === "found" ? both.pending.methods : both.outcome, ["authenticator", "backup_code", "passkey"], "the passkey offered beside the authenticator");
      // A sign-in that needs a step and gives no slot is a fault: nothing is written.
      const before = (await rows(adapter, "signInChallenges")).length;
      await refused(adapter.passwordSignIn(ada.accountId, CONTRACT_PASSWORD_HASH, null, await accountSubject("email", "ada@example.com"), "contract-agent", null, newSessionId(), await nonceHash(newNonce())), "no slot");
      same((await rows(adapter, "signInChallenges")).length, before, "no row without a slot");

      // Required: a passkey alone asks for the passkey; nothing at all asks for set-up.
      const strict = createAdapter(twoStep(true));
      const carol = await signIn(strict, profile()).catch(() => null);
      check(carol === null, "under required a sign-in with no slot is refused");
      const dora = await strict.completeSignIn(profile(), await subjectOf(profile()), "contract-agent", null, newSessionId(), await nonceHash(newNonce()), slotOf(null));
      check(dora.outcome === "second_factor", `a provider user with nothing: expected second_factor, got ${dora.outcome}`);
      same([dora.pending.step, dora.pending.methods, dora.pending.firstFactor, dora.pending.email, dora.pending.login], ["set_up", ["authenticator"], "provider", null, "contract-user"], "set-up for a user with nothing");
      const [doraRow] = await challengeRows(strict);
      same([doraRow?.setupOnly, doraRow?.provider, doraRow?.redirect], [true, "github", undefined], "the set-up row");
      await strict.transact((tx) => tx.insert("passkeys", passkeyRow(dora.pending.userId, randomHash(), tx.now())));
      const again = await strict.completeSignIn(profile(), await subjectOf(profile()), "contract-agent", null, newSessionId(), await nonceHash(newNonce()), slotOf());
      same(again.outcome === "second_factor" ? again.pending.step : again.outcome, "set_up", "another new user under required");
    });

    contractCase("TST-0187: the read and the second step refuse another browser without counting, and an expired challenge; the sweep removes it", CHALLENGE_FLOWS, async () => {
      const adapter = createAdapter(twoStep());
      const ada = await passwordUser(adapter, "ada@example.com");
      const { secretSealed } = await enrolled(adapter, ada);
      const slot = slotOf();
      await firstFactor(adapter, ada.accountId, slot);
      same(await adapter.readSignInChallenge(slot.challengeId, randomHash()), { outcome: "mismatch" }, "another browser's binding");
      same(await adapter.readSignInChallenge(newSessionId(), slot.bindingHash), { outcome: "expired" }, "an unknown id");
      same(await secondStep(adapter, { ...slot, bindingHash: randomHash() }, { method: "authenticator", matchedSealed: secretSealed, step: null, reseal: null }, ada.userId), { outcome: "mismatch" }, "a step from another browser");
      same((await challengeRows(adapter))[0]?.attempts, 0, "another browser counts no attempt");
      same((await rows(adapter, "rateLimits")).length, (await rows(adapter, "rateLimits")).filter((row) => !row.key.startsWith("second_factor")).length, "and hits no bucket");
      same(await adapter.cancelSignInChallenge(slot.challengeId, randomHash()), { outcome: "not_found" }, "another browser cannot cancel");
      // To the row's own expiry, ten minutes after it was written: an adapter's clock may have moved on since the call.
      const [written] = await challengeRows(adapter);
      same(written === undefined ? null : written.expiresAt - written.createdAt, 600_000, "a challenge lasts ten minutes");
      adapter.clock.advance((written?.expiresAt ?? 0) - adapter.clock.now());
      same(await adapter.readSignInChallenge(slot.challengeId, slot.bindingHash), { outcome: "expired" }, "after ten minutes");
      same(await secondStep(adapter, slot, { method: "authenticator", matchedSealed: secretSealed, step: 2000, reseal: null }, ada.userId), { outcome: "expired" }, "a right code after ten minutes");
      same((await rows(adapter, "cleanupJobs")).some((row) => row.key === "signin_challenges_sweep"), true, "the sweep started when the row was made");
      same(swept(await adapter.sweepSignInChallenges()), ["swept", 1, false], "the sweep");
      same(await challengeRows(adapter), [], "swept");
      same((await rows(adapter, "cleanupJobs")).some((row) => row.key === "signin_challenges_sweep"), false, "the guard cleared with none left");
    });

    contractCase("TST-0187: a wrong step counts on the row and in both buckets, the fifth voids it, and the password's count is untouched", CHALLENGE_FLOWS, async () => {
      const adapter = createAdapter(twoStep());
      const ada = await passwordUser(adapter, "ada@example.com");
      const { secretSealed } = await enrolled(adapter, ada);
      const slot = slotOf();
      await firstFactor(adapter, ada.accountId, slot);
      const wrongs = [
        { method: "authenticator", matchedSealed: secretSealed, step: null, reseal: null },
        // A backup code that matched none of the opened codes: null, counted as a wrong authenticator code is (R2).
        { method: "backup_code", matchedSealedCode: null, notify: true, reseal: null },
        { method: "backup_code", matchedSealedCode: null, notify: false, reseal: null },
        { method: "authenticator", matchedSealed: secretSealed, step: 999, reseal: null },
      ] as const;
      for (const [index, wrong] of wrongs.entries()) {
        same(await secondStep(adapter, slot, wrong, ada.userId), { outcome: "wrong_code", retryAfterSeconds: null }, `wrong attempt ${index + 1}`);
        same((await challengeRows(adapter))[0]?.attempts, index + 1, `the count after attempt ${index + 1}`);
      }
      const counts = async () =>
        (await rows(adapter, "rateLimits")).filter((row) => row.key.startsWith("second_factor")).map((row) => [row.key.split(":")[0], row.count]);
      same(await counts(), [["second_factor_user", 4], ["second_factor_address", 4]], "both buckets count each wrong attempt alike");
      same(await secondStep(adapter, slot, { method: "passkey", assertion: null }, ada.userId), { outcome: "too_many_attempts" }, "the fifth, a refused passkey response");
      same(await challengeRows(adapter), [], "the fifth voids the row");
      same(await secondStep(adapter, slot, { method: "authenticator", matchedSealed: secretSealed, step: 5000, reseal: null }, ada.userId), { outcome: "expired" }, "a sixth request finds none");
      same([(await passwordOf(adapter, ada.accountId))?.failedCount, (await factorRows(adapter, ada.userId)).length], [0, 1], "no turn-off and no password failure");
    });

    contractCase("TST-0187: a right code completes in one operation: the row deleted, the session made once, the redirect kept, and the code used up", CHALLENGE_FLOWS, async () => {
      const adapter = createAdapter(twoStep());
      const ada = await passwordUser(adapter, "ada@example.com");
      const { secretSealed } = await enrolled(adapter, ada);
      const slot = slotOf("/dashboard?tab=1");
      await firstFactor(adapter, ada.accountId, slot);
      const sessionId = newSessionId();
      const events = await signInEventsOf(adapter, ada.userId);
      const done = await secondStep(adapter, slot, { method: "authenticator", matchedSealed: secretSealed, step: 1001, reseal: null }, ada.userId, sessionId);
      check(done.outcome === "signed_in", `the right code: expected signed_in, got ${done.outcome}`);
      same([done.sessionId, done.userId, done.generation, done.redirect], [sessionId, ada.userId, 0, "/dashboard?tab=1"], "the session and the redirect");
      same([await challengeRows(adapter), await live(adapter, sessionId), await signInEventsOf(adapter, ada.userId)], [[], true, events + 1], "the row gone, the session live, sign_in once");
      // The same code on a new challenge is a replay.
      const next = slotOf();
      await firstFactor(adapter, ada.accountId, next);
      same(await secondStep(adapter, next, { method: "authenticator", matchedSealed: secretSealed, step: 1001, reseal: null }, ada.userId), { outcome: "wrong_code", retryAfterSeconds: null }, "a code used before");
      // Of two correct requests at once, one makes a session.
      const both = await Promise.all([
        secondStep(adapter, next, { method: "authenticator", matchedSealed: secretSealed, step: 1002, reseal: null }, ada.userId),
        secondStep(adapter, next, { method: "authenticator", matchedSealed: secretSealed, step: 1003, reseal: null }, ada.userId),
      ]);
      same(both.map((each) => each.outcome).sort(), ["expired", "signed_in"], "two correct requests make one session");
      same(await adapter.cancelSignInChallenge(next.challengeId, next.bindingHash), { outcome: "not_found" }, "nothing left to cancel");
    });

    contractCase("TST-0187: a backup code completes with its notice, a passkey completes for its own user only, a banned user is refused, and cancel deletes", CHALLENGE_FLOWS, async () => {
      const adapter = createAdapter(twoStep());
      const ada = await passwordUser(adapter, "ada@example.com");
      const bob = await passwordUser(adapter, "bob@example.com");
      const { hashes } = await enrolled(adapter, ada);
      const slot = slotOf();
      await firstFactor(adapter, ada.accountId, slot);
      same((await secondStep(adapter, slot, { method: "backup_code", matchedSealedCode: hashes[0] as string, notify: true, reseal: null }, ada.userId)).outcome, "signed_in", "a backup code");
      same((await noticesOf(adapter, ada.userId)).filter((notice) => notice[0] === "backup_code_used"), [["backup_code_used", "ada@example.com", true, 9]], "its notice with the count left");

      // A passkey: another user's, or a counter that went back, is a wrong attempt; the user's own completes.
      const own = randomHash();
      const others = randomHash();
      await adapter.transact(async (tx) => {
        await tx.insert("passkeys", passkeyRow(ada.userId, own, tx.now()));
        await tx.insert("passkeys", passkeyRow(bob.userId, others, tx.now()));
      });
      const assertion = (credentialIdHash: string, signCount: number, userHandle: string | null) => ({ credentialIdHash, signCount, backupEligible: true, backedUp: false, userHandle });
      const second = slotOf();
      await firstFactor(adapter, ada.accountId, second);
      same((await secondStep(adapter, second, { method: "passkey", assertion: assertion(others, 9, bob.userId) }, ada.userId)).outcome, "wrong_code", "another user's passkey");
      same((await secondStep(adapter, second, { method: "passkey", assertion: assertion(own, 9, bob.userId) }, ada.userId)).outcome, "wrong_code", "another user's handle");
      same((await secondStep(adapter, second, { method: "passkey", assertion: assertion(own, 3, ada.userId) }, ada.userId)).outcome, "wrong_code", "a counter that went back");
      same((await secondStep(adapter, second, { method: "passkey", assertion: assertion(own, 9, ada.userId) }, ada.userId)).outcome, "signed_in", "the user's own passkey");

      // A set-up proof for a row that asks to verify changes nothing.
      const third = slotOf();
      await firstFactor(adapter, ada.accountId, third);
      same(
        await secondStep(adapter, third, { method: "set_up", matchedSealed: sealedSecret(), currentSealed: sealedSecret(), step: 1, backupCodeHashes: backupHashes(), notify: false }, ada.userId),
        { outcome: "wrong_step" },
        "set-up on a verify row",
      );
      same((await challengeRows(adapter))[0]?.attempts, 0, "and counts nothing");
      same(await adapter.cancelSignInChallenge(third.challengeId, third.bindingHash), { outcome: "cancelled" }, "cancel");
      same(await challengeRows(adapter), [], "the row deleted");
      // A user banned after their first factor: the ban cancels the step, so the step finds nothing (section 17 point 1).
      const fourth = slotOf();
      await firstFactor(adapter, ada.accountId, fourth);
      await adapter.banUser(ada.userId);
      same((await secondStep(adapter, fourth, { method: "backup_code", matchedSealedCode: hashes[1] as string, notify: true, reseal: null }, ada.userId)).outcome, "expired", "a banned user");
    });

    contractCase("TST-0189: under required a user with nothing sets up during sign-in, and the confirming code signs in", CHALLENGE_FLOWS, async () => {
      const adapter = createAdapter(twoStep(true));
      const slot = slotOf("/welcome");
      const who = profile();
      const first = await adapter.completeSignIn(who, await subjectOf(who), "contract-agent", null, newSessionId(), await nonceHash(newNonce()), slot);
      check(first.outcome === "second_factor", `expected second_factor, got ${first.outcome}`);
      const userId = first.pending.userId;
      same(
        await secondStep(adapter, slot, { method: "authenticator", matchedSealed: sealedSecret(), step: 1, reseal: null }, userId),
        { outcome: "wrong_step" },
        "a code to verify on a set-up row",
      );
      const secretSealed = sealedSecret();
      same(await adapter.startSecondFactor({ userId }, secretSealed), { outcome: "started", replacing: false }, "set-up started for the challenge's user");
      same(
        (await secondStep(adapter, slot, { method: "set_up", matchedSealed: sealedSecret(), currentSealed: sealedSecret(), step: 7, backupCodeHashes: backupHashes(), notify: false }, userId)).outcome,
        "changed",
        "a secret that is not the one waiting",
      );
      // `changed` is passed back with nothing counted (review 20 Q2), and a set-up proof's codes must be sealed codes (TST-0225).
      same([(await challengeRows(adapter))[0]?.attempts, (await rows(adapter, "rateLimits")).filter((row) => row.key.startsWith("second_factor")).length], [0, 0], "nothing counted on changed");
      const shortCodes = [...backupHashes().slice(1), randomHash()];
      await refused(secondStep(adapter, slot, { method: "set_up", matchedSealed: secretSealed, currentSealed: secretSealed, step: 7, backupCodeHashes: shortCodes, notify: false }, userId), "a 43-character code in the set-up proof");
      const sessionId = newSessionId();
      const done = await secondStep(adapter, slot, { method: "set_up", matchedSealed: secretSealed, currentSealed: secretSealed, step: 7, backupCodeHashes: backupHashes(), notify: false }, userId, sessionId);
      same(done.outcome === "signed_in" ? [done.sessionId, done.redirect] : done.outcome, [sessionId, "/welcome"], "the confirming code signs in");
      same([(await factorRows(adapter, userId))[0]?.confirmedAt !== undefined, await challengeRows(adapter)], [true, []], "the factor confirmed, the row gone");
    });

    contractCase("TST-0187: a reset with a second step saves the password and ends every session, and signs nobody in", [...CHALLENGE_FLOWS, ...EMAIL_FLOWS, "completePasswordReset"], async () => {
      const adapter = createAdapter(twoStep());
      const ada = await passwordUser(adapter, "ada@example.com");
      await enrolled(adapter, ada);
      const binding = base64urlEncode(randomBytes(16));
      const started = await adapter.startEmailChallenge({ purpose: "reset_password", emailLower: "ada@example.com", binding });
      check(started.outcome === "started", "the reset challenge");
      const sent = await sendPasswordChallenge(adapter, started, binding, false);
      const newHash = passwordHashOf("N");
      const slot = slotOf(null);
      const sessionsBefore = (await sessionsOf(adapter, ada.userId)).length;
      const reset = await adapter.completePasswordReset(
        { kind: "code", ...sent, purposes: ["reset_password"] },
        newHash,
        await accountSubject("email", "ada@example.com"),
        "contract-agent",
        null,
        newSessionId(),
        await nonceHash(newNonce()),
        slot,
      );
      same([reset.outcome, reset.outcome === "second_factor" ? reset.pending.firstFactor : null], ["second_factor", "reset"], "the reset leads to the step");
      same([(await passwordOf(adapter, ada.accountId))?.hash === newHash, await live(adapter, ada.sessionId)], [true, false], "the password saved, the other session ended");
      same((await sessionsOf(adapter, ada.userId)).length, sessionsBefore, "no new session");
      same((await rows(adapter, "emailChallenges")).some((row) => row.purpose === "reset_password"), false, "the reset challenge used up");
    });

    contractCase(
      "TST-0187: every operation that ends a user's sessions for a credential or access reason cancels that user's pending sign-ins, and a reset under a pending step keeps the one it made",
      [
        ...CHALLENGE_FLOWS,
        ...EMAIL_FLOWS,
        "completePasswordReset",
        "changePassword",
        "removeSecondFactor",
        "banUser",
        "revokeAllSessions",
        "deleteUserStart",
        "unlinkAccount",
        "removePasskey",
        "startAddEmail",
        "completeAddEmail",
      ],
      async () => {
        const adapter = createAdapter(twoStep());
        const admin = await signIn(adapter);
        let next = 0;
        /** A new user with a password and an authenticator, and the account's address. */
        const person = async () => {
          next += 1;
          const address = `user${next}@example.com`;
          const signed = await passwordUser(adapter, address);
          const factor = await enrolled(adapter, signed);
          return { ...signed, address, ...factor };
        };
        type Person = Awaited<ReturnType<typeof person>>;
        /** A first factor that stops at the second step: the slot its cookie would carry. */
        const pendingFor = async (who: Person) => {
          const slot = slotOf();
          same((await firstFactor(adapter, who.accountId, slot, who.address)).outcome, "second_factor", `${who.address}'s first factor`);
          return slot;
        };
        /** The user has no pending row left, and a step on the old challenge finds none. */
        const cancelled = async (who: Person, slot: ReturnType<typeof slotOf>, what: string) => {
          same((await challengeRows(adapter)).filter((row) => row.userId === who.userId), [], `${what}: the user's pending rows`);
          same(await secondStep(adapter, slot, { method: "backup_code", matchedSealedCode: who.hashes[0] as string, notify: false, reseal: null }, who.userId), { outcome: "expired" }, `${what}: a step on the old challenge`);
        };
        // Another user's pending sign-in, which none of the operations below may touch.
        const bystander = await person();
        const theirs = await pendingFor(bystander);

        const changer = await person();
        const changing = await pendingFor(changer);
        await reverified(adapter, changer.sessionId);
        same(await adapter.changePassword(changer.sessionId, passwordHashOf("C"), CHANGE_WINDOW_SECONDS), { outcome: "changed" }, "a password change");
        await cancelled(changer, changing, "a password change");

        const removers = [
          ["the person's own removal of the second factor", (who: Person) => ({ sessionId: who.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS })],
          ["an admin's removal of the second factor", (who: Person) => ({ userId: who.userId, actorUserId: admin.userId })],
          ["the command line's removal of the second factor", (who: Person) => ({ userId: who.userId, actorUserId: null })],
        ] as const;
        for (const [what, removerOf] of removers) {
          const who = await person();
          const slot = await pendingFor(who);
          await reverified(adapter, who.sessionId);
          same(await adapter.removeSecondFactor(removerOf(who), false), { outcome: "removed" }, what);
          await cancelled(who, slot, what);
        }

        const replacer = await person();
        await reverified(adapter, replacer.sessionId);
        const newSecret = sealedSecret();
        same(await adapter.startSecondFactor({ sessionId: replacer.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, newSecret), { outcome: "started", replacing: true }, "a replacement started");
        const replacing = await pendingFor(replacer);
        same(await adapter.confirmSecondFactor(replacer.userId, newSecret, newSecret, 2000, null, false), { outcome: "replaced" }, "the authenticator replaced");
        await cancelled(replacer, replacing, "a replaced authenticator");

        const banned = await person();
        const banning = await pendingFor(banned);
        same(await adapter.banUser(banned.userId, admin.userId), { outcome: "banned" }, "a ban");
        await cancelled(banned, banning, "a ban");

        for (const [what, actor] of [
          ["revoke-all by the person or the command line", undefined],
          ["revoke-all by an admin", admin.userId],
        ] as const) {
          const who = await person();
          const slot = await pendingFor(who);
          same(await adapter.revokeAllSessions(who.userId, actor), { outcome: "revoked" }, what);
          await cancelled(who, slot, what);
        }

        const deleted = await person();
        const deleting = await pendingFor(deleted);
        same((await adapter.deleteUserStart(deleted.userId)).outcome, "started", "a user deletion");
        await cancelled(deleted, deleting, "a user deletion");

        const unlinker = await person();
        await adapter.transact((tx) =>
          tx.insert("accounts", { userId: unlinker.userId, provider: "github", providerUserId: "gh-unlink", linkedAt: tx.now(), login: "gh-unlink", loginLower: "gh-unlink", emailVerified: false }),
        );
        const unlinking = await pendingFor(unlinker);
        same(await adapter.unlinkAccount(unlinker.userId, { provider: "github", providerUserId: "gh-unlink" }, unlinker.sessionId), { outcome: "unlinked" }, "an unlink");
        await cancelled(unlinker, unlinking, "an unlink");

        const keyHolder = await person();
        const keyId = await adapter.transact((tx) => tx.insert("passkeys", passkeyRow(keyHolder.userId, randomHash(), tx.now())));
        const keying = await pendingFor(keyHolder);
        await reverified(adapter, keyHolder.sessionId);
        same(await adapter.removePasskey({ sessionId: keyHolder.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, keyId), { outcome: "removed" }, "a passkey removed");
        await cancelled(keyHolder, keying, "a passkey removed");

        const mover = await person();
        const moveBinding = base64urlEncode(randomBytes(16));
        await reverified(adapter, mover.sessionId);
        const moveStarted = await adapter.startAddEmail(mover.sessionId, "moved@example.com", moveBinding, CHANGE_WINDOW_SECONDS);
        check(moveStarted.outcome === "started", "the address change starts");
        const moveSent = await sendPasswordChallenge(adapter, moveStarted, moveBinding, false);
        const moving = await pendingFor(mover);
        same(
          await adapter.completeAddEmail({ kind: "code", challengeId: moveSent.challengeId, binding: moveSent.binding, codeHash: moveSent.codeHash, purposes: ["verify_address"] }, mover.sessionId),
          { outcome: "changed" },
          "an address change",
        );
        await cancelled(mover, moving, "an address change");

        // A reset that completes under a pending second step: the old pending sign-in goes, the one the reset made stays.
        const resetter = await person();
        const before = await pendingFor(resetter);
        const resetBinding = base64urlEncode(randomBytes(16));
        const resetStarted = await adapter.startEmailChallenge({ purpose: "reset_password", emailLower: resetter.address, binding: resetBinding });
        check(resetStarted.outcome === "started", "the reset challenge");
        const resetSent = await sendPasswordChallenge(adapter, resetStarted, resetBinding, false);
        const made = slotOf(null);
        const reset = await adapter.completePasswordReset(
          { kind: "code", ...resetSent, purposes: ["reset_password"] },
          passwordHashOf("R"),
          await accountSubject("email", resetter.address),
          "contract-agent",
          null,
          newSessionId(),
          await nonceHash(newNonce()),
          made,
        );
        same(reset.outcome, "second_factor", "the reset leads to the step");
        same((await challengeRows(adapter)).filter((row) => row.userId === resetter.userId).map((row) => row.challengeId), [made.challengeId], "only the reset's own challenge is left");
        same(await secondStep(adapter, before, { method: "backup_code", matchedSealedCode: resetter.hashes[0] as string, notify: false, reseal: null }, resetter.userId), { outcome: "expired" }, "a step on the old challenge");
        same(
          (await secondStep(adapter, made, { method: "backup_code", matchedSealedCode: resetter.hashes[0] as string, notify: false, reseal: null }, resetter.userId)).outcome,
          "signed_in",
          "the reset's own challenge completes",
        );

        same((await challengeRows(adapter)).map((row) => row.challengeId), [theirs.challengeId], "another user's pending sign-in untouched");
      },
    );

    contractCase("TST-0187: no view, event or notice row holds a challenge's binding hash, and notice rows last 7 days while a code row keeps 10 minutes", [...CHALLENGE_FLOWS, ...EMAIL_FLOWS], async () => {
      const adapter = createAdapter(twoStep());
      const ada = await passwordUser(adapter, "ada@example.com");
      // An expiry is checked against the clock read before and after the call that wrote it, with a second's allowance:
      // an adapter may give a function a time a little past the test's clock (convex-test's runs a millisecond ahead).
      const lasts = (expiresAt: number | undefined, lifetime: number, before: number, after: number): boolean =>
        expiresAt !== undefined && expiresAt - lifetime >= before && expiresAt - lifetime <= after + 1_000;
      const beforeEnrol = adapter.clock.now();
      const { secretSealed } = await enrolled(adapter, ada);
      const afterEnrol = adapter.clock.now();
      const [enabledNotice] = (await rows(adapter, "emailChallenges")).filter((row) => row.purpose === "second_factor_enabled");
      same(lasts(enabledNotice?.expiresAt, 7 * 24 * 3_600_000, beforeEnrol, afterEnrol), true, "a notice row lasts 7 days");
      const beforeStart = adapter.clock.now();
      const started = await adapter.startEmailChallenge({ purpose: "sign_in", emailLower: "ada@example.com", binding: base64urlEncode(randomBytes(16)) });
      same(lasts(started.outcome === "started" ? started.expiresAt : undefined, 600_000, beforeStart, adapter.clock.now()), true, "a code row lasts 10 minutes");
      const beforeFailures = adapter.clock.now();
      for (let failure = 0; failure < 100; failure += 1) await failOnce(adapter, ada.accountId);
      const afterFailures = adapter.clock.now();
      const [disabled] = (await rows(adapter, "emailChallenges")).filter((row) => row.purpose === "password_disabled");
      same(lasts(disabled?.expiresAt, 7 * 24 * 3_600_000, beforeFailures, afterFailures), true, "the password_disabled notice lasts 7 days");
      const fresh = await passwordUser(adapter, "bob@example.com");
      await enrolled(adapter, fresh);
      const slot = slotOf();
      await firstFactor(adapter, fresh.accountId, slot, "bob@example.com");
      await secondStep(adapter, slot, { method: "authenticator", matchedSealed: secretSealed, step: null, reseal: null }, fresh.userId);
      const read = await adapter.readSignInChallenge(slot.challengeId, slot.bindingHash);
      const secrets = [slot.bindingHash];
      scanFor(JSON.stringify([read, await adapter.getSelf(fresh.sessionId), await adapter.adminGetUser(fresh.userId)]), secrets, "a view");
      scanFor(JSON.stringify(await rows(adapter, "authEvents")), secrets, "an event");
      scanFor(JSON.stringify(await rows(adapter, "emailChallenges")), secrets, "a notice row");
    });

    contractCase("TST-0164: setDisplayName sets the name, records no auth event, and refuses a name a person may not set", ["setDisplayName", ...SIGN_IN_FLOWS], async () => {
      const adapter = createAdapter({});
      const ada = await signIn(adapter);
      const before = (await rows(adapter, "authEvents")).length;
      same(await adapter.setDisplayName(ada.userId, "Ada Lovelace"), { outcome: "updated" }, "the change");
      same((await adapter.getUser(ada.userId))?.displayName, "Ada Lovelace", "the stored name");
      same((await rows(adapter, "authEvents")).length, before, "no auth event");
      same(await adapter.setDisplayName("users:missing", "Ada"), { outcome: "not_found" }, "an unknown user");
      for (const bad of ["", "a\u0007b", "x".repeat(129), "lone \ud800"]) await refused(adapter.setDisplayName(ada.userId, bad), "a name a person may not set");
      same((await adapter.getUser(ada.userId))?.displayName, "Ada Lovelace", "the name after the refusals");
    });

    // ---- usernames (TST-0211, ARC-0135, ARC-0136, ARC-0138; review 18 sections 4 and 5, section 12 points 1, 3, 5 and 10) ----

    /** same, with every object's keys sorted, since adapters give an answer's members in their own order. */
    const sameUsername = (actual: unknown, expected: unknown, what: string): void => same(sortedKeys(actual), sortedKeys(expected), what);
    const USERNAME_FLOWS: readonly OperationName[] = ["changeUsername", "readUsernameSignIn", ...SIGN_IN_FLOWS];
    const usernameOf = async (adapter: StorageContractAdapter, userId: string) => (await adapter.transact((tx) => tx.get("users", userId)))?.username;
    const holdsName = async (adapter: StorageContractAdapter, userId: string, username: string) =>
      adapter.transact((tx) => tx.patch("users", userId, { username }));

    always("TST-0211: keeps by_username unique, holds no entry for a user without a name, and reads users through it", async () => {
      const adapter = createAdapter({});
      const now = adapter.clock.now();
      const user = (username?: string) => ({
        displayName: "U",
        avatarUrl: null,
        createdAt: now,
        updatedAt: now,
        publicMetadata: {},
        privateMetadata: {},
        ...(username === undefined ? {} : { username }),
      });
      const first = await adapter.transact((tx) => tx.insert("users", user("ada")));
      await adapter.transact(async (tx) => {
        await tx.insert("users", user());
        await tx.insert("users", user());
      });
      await refused(adapter.transact((tx) => tx.insert("users", user("ada"))), "a second user with a held name");
      const second = await adapter.transact((tx) => tx.insert("users", user("bob")));
      await refused(adapter.transact((tx) => tx.patch("users", second, { username: "ada" })), "a patch to a held name");
      const found = await adapter.transact((tx) => tx.query("users", "by_username", { eq: ["ada"] }));
      sameUsername(found.map((row) => row._id), [first], "the user found by name");
      await adapter.transact((tx) => tx.patch("users", first, { username: undefined }));
      await adapter.transact((tx) => tx.patch("users", second, { username: "ada" }));
      sameUsername((await adapter.transact((tx) => tx.query("users", "by_username", { eq: ["ada"] }))).map((row) => row._id), [second], "a freed name taken");
    });

    contractCase("TST-0211: readUsernameSignIn finds the password of the name's email account, and none for every other name", USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com");
      await holdsName(adapter, ada.userId, "ada");
      sameUsername(
        await adapter.readUsernameSignIn("ada"),
        { outcome: "found", accountId: ada.accountId, emailLower: "ada@example.com", hash: CONTRACT_PASSWORD_HASH, disabled: false },
        "a held name",
      );
      sameUsername(await adapter.readUsernameSignIn("nobody"), { outcome: "none" }, "an unknown name");
      const bare = await passwordUser(adapter, "bare@example.com", null);
      await holdsName(adapter, bare.userId, "bare");
      sameUsername(await adapter.readUsernameSignIn("bare"), { outcome: "none" }, "a name whose email account has no password");
      const github = await signIn(adapter);
      await holdsName(adapter, github.userId, "github.user");
      sameUsername(await adapter.readUsernameSignIn("github.user"), { outcome: "none" }, "a name of a user with no email account");
      await adapter.banUser(ada.userId);
      sameUsername(await adapter.readUsernameSignIn("ada"), { outcome: "none" }, "a banned user's name");
      sameUsername(await usernameOf(adapter, ada.userId), "ada", "a ban keeps the name");
      for (const bad of ["Ada", "a", "ada@example.com", "", "12345"]) await refused(adapter.readUsernameSignIn(bad), "a name not in its stored form");
    });

    contractCase(
      "TST-0211: changeUsername sets a first name with no reverification, refuses a taken name with nothing written, changes and removes with a recent one, frees the old name at once, and records username_changed",
      [...USERNAME_FLOWS, "checkSession"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com");
        const bob = await passwordUser(adapter, "bob@example.com");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada"), { outcome: "set", username: "ada" }, "a first name, never reverified");
        sameUsername(await usernameOf(adapter, ada.userId), "ada", "the stored name");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada"), { outcome: "unchanged", username: "ada" }, "the name already held, never reverified");
        const eventsBefore = (await eventsOf(adapter, bob.userId)).length;
        sameUsername(await adapter.changeUsername({ sessionId: bob.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada"), { outcome: "taken" }, "another user's name");
        sameUsername([await usernameOf(adapter, bob.userId), (await eventsOf(adapter, bob.userId)).length], [undefined, eventsBefore], "nothing written for the taken name");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada.l"), { outcome: "reverification_required" }, "a change, never reverified");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, null), { outcome: "reverification_required" }, "a removal, never reverified");
        sameUsername(await usernameOf(adapter, ada.userId), "ada", "the name after the refusals");
        await reverified(adapter, ada.sessionId);
        const stamp = await verifiedAt(adapter, ada.sessionId);
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada.l"), { outcome: "changed", username: "ada.l" }, "a change after a reverification");
        sameUsername([typeof stamp, await verifiedAt(adapter, ada.sessionId)], ["number", undefined], "the change uses the reverification up");
        // The old name is free the moment the change commits, and a first name leaves the reverification as it was.
        await reverified(adapter, bob.sessionId);
        const bobStamp = await verifiedAt(adapter, bob.sessionId);
        sameUsername(await adapter.changeUsername({ sessionId: bob.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada"), { outcome: "set", username: "ada" }, "the old name taken by another user at once");
        sameUsername(await verifiedAt(adapter, bob.sessionId), bobStamp, "a first name leaves the reverification as it was");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada.lovelace"), { outcome: "reverification_required" }, "a second change straight after the first");
        await reverified(adapter, ada.sessionId);
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada.lovelace"), { outcome: "changed", username: "ada.lovelace" }, "a second change after a new reverification");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, null), { outcome: "reverification_required" }, "a removal straight after a change");
        await reverified(adapter, ada.sessionId);
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, null), { outcome: "removed", username: null }, "a removal");
        sameUsername(await verifiedAt(adapter, ada.sessionId), undefined, "the removal uses the reverification up");
        sameUsername(await usernameOf(adapter, ada.userId), undefined, "no name after the removal");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, null), { outcome: "unchanged", username: null }, "a removal with no name");
        adapter.clock.advance((CHANGE_WINDOW_SECONDS + 1) * 1000);
        sameUsername(await adapter.changeUsername({ sessionId: bob.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "bob"), { outcome: "reverification_required" }, "a change once the window has passed");
        const events = await eventsOf(adapter, ada.userId);
        sameUsername(events.filter((type) => type === "username_changed").length, 4, "username_changed for the set, the two changes and the removal, none for the no-ops");
        const rowsOfEvents = (await rows(adapter, "authEvents")).filter((event) => event.type === "username_changed");
        scanFor(JSON.stringify(rowsOfEvents), ["ada.lovelace", "ada.l\"", "\"ada\""], "a username_changed event");
        await adapter.revokeSession(ada.sessionId, "self");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada"), { outcome: "not_live" }, "an ended session");
        for (const bad of ["Ada", "ab", "ada@x", "12345"]) await refused(adapter.changeUsername({ sessionId: bob.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, bad), "a name not in its stored form");
      },
    );

    contractCase("TST-0211: a user with no email account cannot set a name and can remove one they hold, after a reverification", USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const github = await signIn(adapter);
      sameUsername(await adapter.changeUsername({ sessionId: github.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "octo"), { outcome: "no_email_account" }, "a set with no email account");
      await holdsName(adapter, github.userId, "octo");
      sameUsername(await adapter.changeUsername({ sessionId: github.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, null), { outcome: "reverification_required" }, "a removal, never reverified");
      await reverified(adapter, github.sessionId);
      sameUsername(await adapter.changeUsername({ sessionId: github.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, null), { outcome: "removed", username: null }, "the held name released");
      sameUsername(await usernameOf(adapter, github.userId), undefined, "no name");
    });

    contractCase("TST-0211: two users asking for one name at once: exactly one gets it", USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com");
      const bob = await passwordUser(adapter, "bob@example.com");
      const both = await Promise.all([adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "lovelace"), adapter.changeUsername({ sessionId: bob.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "lovelace")]);
      sameUsername(both.map((outcome) => outcome.outcome).sort(), ["set", "taken"], "one set and one taken");
      const holders = await adapter.transact((tx) => tx.query("users", "by_username", { eq: ["lovelace"] }));
      sameUsername(holders.length, 1, "one holder");
      sameUsername(holders[0]?._id, both[0].outcome === "set" ? ada.userId : bob.userId, "the holder is the one that was set");
    });

    contractCase(
      "TST-0211: deleteUserStart frees the name in the same write as deletedAt, the anonymised row has none, and another user can take it at once",
      [...USERNAME_FLOWS, "deleteUserStart", "cleanupBatch"],
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com");
        const bob = await passwordUser(adapter, "bob@example.com");
        sameUsername(await adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada"), { outcome: "set", username: "ada" }, "the name set");
        sameUsername(await adapter.deleteUserStart(ada.userId), { outcome: "started" }, "deletion started");
        const marked = await adapter.transact((tx) => tx.get("users", ada.userId));
        sameUsername([typeof marked?.deletedAt, marked?.username], ["number", undefined], "deletedAt set and the name cleared in one write");
        sameUsername(await adapter.readUsernameSignIn("ada"), { outcome: "none" }, "the name signs nothing in");
        sameUsername(await adapter.changeUsername({ sessionId: bob.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "ada"), { outcome: "set", username: "ada" }, "another user takes it at once");
        for (let run = 0; run < 10 && (await adapter.cleanupBatch(ada.userId)).outcome !== "done"; run += 1);
        const anonymised = await adapter.transact((tx) => tx.get("users", ada.userId));
        sameUsername([anonymised?.displayName, anonymised?.username], ["", undefined], "the anonymised row has no name");
        sameUsername(await usernameOf(adapter, bob.userId), "ada", "the new holder keeps it after the cleanup");
      },
    );

    // ---- sign-up with a username (TST-0216, ARC-0135, ARC-0137; review 18 section 5, section 12 points 7 and 11) ----

    const SIGN_UP_USERNAME_FLOWS: readonly OperationName[] = [...EMAIL_FLOWS, "changeUsername"];
    /** A password sign-up started with a chosen name and claimed by the job: the proof its code gives. */
    const signUpNamed = async (adapter: StorageContractAdapter, emailLower: string, pendingUsername?: string): Promise<EmailProof> => {
      const binding = base64urlEncode(randomBytes(16));
      const input = { purpose: "sign_up", emailLower, binding, pendingPasswordHash: passwordHashOf("S"), ...(pendingUsername === undefined ? {} : { pendingUsername }) } as const;
      const sent = await sendPasswordChallenge(adapter, await adapter.startEmailChallenge(input), binding);
      return { kind: "code", ...sent, purposes: ["sign_up"] };
    };
    /** The completion as /email/verify runs it, with usernames.enabled as given and an optional second-step slot. */
    const completeNamed = async (adapter: StorageContractAdapter, proof: EmailProof, usernames: boolean, slot: ReturnType<typeof slotOf> | null = null) =>
      adapter.completeEmailSignIn(proof, true, randomHash(), "contract-agent", null, newSessionId(), await nonceHash(newNonce()), slot, usernames);
    const holdersOf = async (adapter: StorageContractAdapter, username: string) => adapter.transact((tx) => tx.query("users", "by_username", { eq: [username] }));

    contractCase("TST-0216: a sign-up holds its chosen name as pendingUsername, refuses one not in its stored form, and keeps none for any other purpose", SIGN_UP_USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const binding = base64urlEncode(randomBytes(16));
      await adapter.startEmailChallenge({ purpose: "sign_up", emailLower: "ada@example.com", binding, pendingPasswordHash: passwordHashOf("P"), pendingUsername: "ada.l" });
      await adapter.startEmailChallenge({ purpose: "sign_up", emailLower: "bob@example.com", binding, pendingPasswordHash: passwordHashOf("Q") });
      const stored = await rows(adapter, "emailChallenges");
      sameUsername(stored.find((row) => row.emailLower === "ada@example.com")?.pendingUsername, "ada.l", "the pending name");
      sameUsername(stored.find((row) => row.emailLower === "bob@example.com")?.pendingUsername, undefined, "no pending name without one");
      for (const bad of ["Ada", "ab", "ada@x", "12345", ""]) {
        await refused(
          adapter.startEmailChallenge({ purpose: "sign_up", emailLower: "cy@example.com", binding, pendingPasswordHash: passwordHashOf("R"), pendingUsername: bad }),
          "a pending name not in its stored form",
        );
      }
      sameUsername((await rows(adapter, "emailChallenges")).length, 2, "nothing written for the refused names");
    });

    contractCase("TST-0216: completion sets a free pending name on the new user, records username_changed, and deletes it with the challenge", SIGN_UP_USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const signed = await completeNamed(adapter, await signUpNamed(adapter, "ada@example.com", "ada"), true);
      check(signed.outcome === "signed_in", `the code signs up, not ${signed.outcome}`);
      sameUsername("usernameTaken" in signed ? signed.usernameTaken : undefined, undefined, "no usernameTaken for a free name");
      sameUsername(await usernameOf(adapter, signed.userId), "ada", "the new user holds the name");
      sameUsername((await eventsOf(adapter, signed.userId)).sort(), ["password_set", "sign_in", "sign_up", "username_changed"], "the events");
      sameUsername((await rows(adapter, "emailChallenges")).length, 0, "the challenge and its pending name are gone");
      const [password] = await rows(adapter, "passwords");
      sameUsername(
        await adapter.readUsernameSignIn("ada"),
        { outcome: "found", accountId: password?.accountId, emailLower: "ada@example.com", hash: password?.hash, disabled: false },
        "the name signs in with the sign-up's password",
      );
    });

    contractCase("TST-0216: completion with a taken name makes the account without it and answers usernameTaken; with usernames off the name is ignored", SIGN_UP_USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const holder = await completeNamed(adapter, await signUpNamed(adapter, "holder@example.com", "taken"), true);
      check(holder.outcome === "signed_in", "the holder signs up");
      const taken = await completeNamed(adapter, await signUpNamed(adapter, "ada@example.com", "taken"), true);
      check(taken.outcome === "signed_in", `a taken name still signs up, not ${taken.outcome}`);
      sameUsername("usernameTaken" in taken ? taken.usernameTaken : undefined, true, "usernameTaken for a taken name");
      sameUsername([await usernameOf(adapter, taken.userId), await usernameOf(adapter, holder.userId)], [undefined, "taken"], "the names after the taken one");
      sameUsername((await eventsOf(adapter, taken.userId)).sort(), ["password_set", "sign_in", "sign_up"], "no username_changed for the taken name");
      sameUsername([(await rows(adapter, "accounts")).length, (await rows(adapter, "passwords")).length], [2, 2], "both accounts and passwords");

      const off = await completeNamed(adapter, await signUpNamed(adapter, "bob@example.com", "bob"), false);
      check(off.outcome === "signed_in", "a sign-up while usernames are off");
      sameUsername(["usernameTaken" in off ? off.usernameTaken : undefined, await usernameOf(adapter, off.userId)], [undefined, undefined], "the pending name ignored while usernames are off");
      const offTaken = await completeNamed(adapter, await signUpNamed(adapter, "cy@example.com", "taken"), false);
      sameUsername(offTaken.outcome === "signed_in" && "usernameTaken" in offTaken ? offTaken.usernameTaken : undefined, undefined, "no usernameTaken while usernames are off");
      sameUsername((await holdersOf(adapter, "bob")).length, 0, "no holder of the ignored name");
    });

    contractCase("TST-0216: two completions racing for one name leave one holder, one usernameTaken and two accounts", SIGN_UP_USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const ada = await signUpNamed(adapter, "ada@example.com", "lovelace");
      const bob = await signUpNamed(adapter, "bob@example.com", "lovelace");
      const both = await Promise.all([completeNamed(adapter, ada, true), completeNamed(adapter, bob, true)]);
      sameUsername(both.map((outcome) => outcome.outcome), ["signed_in", "signed_in"], "both sign up");
      const flags = both.map((outcome) => ("usernameTaken" in outcome ? outcome.usernameTaken : undefined));
      sameUsername(flags.filter((flag) => flag === true).length, 1, "one usernameTaken");
      const holders = await holdersOf(adapter, "lovelace");
      sameUsername(holders.length, 1, "one holder");
      const winner = both[flags[0] === true ? 1 : 0];
      sameUsername(holders[0]?._id, winner?.outcome === "signed_in" ? winner.userId : null, "the holder is the one not told");
      sameUsername((await rows(adapter, "accounts")).length, 2, "two accounts");
    });

    contractCase("TST-0216: a profile change racing a completion: one holder, and the loser is told taken or usernameTaken", SIGN_UP_USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com");
      const bob = await signUpNamed(adapter, "bob@example.com", "wanted");
      const [changed, completed] = await Promise.all([adapter.changeUsername({ sessionId: ada.sessionId, maxAgeSeconds: CHANGE_WINDOW_SECONDS }, "wanted"), completeNamed(adapter, bob, true)]);
      check(completed.outcome === "signed_in", "the completion signs up either way");
      const told = [changed.outcome === "taken", "usernameTaken" in completed && completed.usernameTaken === true];
      sameUsername(told.filter(Boolean).length, 1, "exactly one loser");
      sameUsername(changed.outcome === "taken" ? "usernameTaken" in completed : changed.outcome, changed.outcome === "taken" ? false : "set", "the winner holds it");
      sameUsername((await holdersOf(adapter, "wanted")).length, 1, "one holder");
    });

    contractCase("TST-0216: in the answer that hands over a second step, a free name is set and a taken one answers usernameTaken", SIGN_UP_USERNAME_FLOWS, async () => {
      const adapter = createAdapter(twoStep(true));
      const free = await completeNamed(adapter, await signUpNamed(adapter, "ada@example.com", "ada"), true, slotOf(null));
      check(free.outcome === "second_factor", `a new user under required: expected second_factor, got ${free.outcome}`);
      sameUsername(["usernameTaken" in free ? free.usernameTaken : undefined, await usernameOf(adapter, free.pending.userId)], [undefined, "ada"], "a free name set before the step");
      const taken = await completeNamed(adapter, await signUpNamed(adapter, "bob@example.com", "ada"), true, slotOf(null));
      check(taken.outcome === "second_factor", `expected second_factor, got ${taken.outcome}`);
      sameUsername(["usernameTaken" in taken ? taken.usernameTaken : undefined, await usernameOf(adapter, taken.pending.userId)], [true, undefined], "a taken name told in the step answer");
      sameUsername((await rows(adapter, "emailChallenges")).length, 0, "both challenges used up");
    });

    // ---- usernames for admins, apps and the hub (TST-0220, TST-0221, ARC-0135, ARC-0139, ARC-0140; review 18 sections 5
    // and 6, section 12 point 9) ----

    const ADMIN_USERNAME_FLOWS: readonly OperationName[] = [...USERNAME_FLOWS, "banUser", "deleteUserStart", "adminGetUser", "adminListUsers"];
    /** The username_changed rows about a user, as type and actor only. */
    const nameEvents = async (adapter: StorageContractAdapter, userId: string) =>
      (await rows(adapter, "authEvents"))
        .filter((event) => event.type === "username_changed" && event.userId === userId)
        .map((event) => (event.actorUserId === undefined ? "username_changed" : `username_changed by ${event.actorUserId}`));

    contractCase(
      "TST-0220: changeUsername by user id: the app sets and changes with no reverification and no actor, an admin's clear names the admin and touches no session, and taken, no_email_account, not_found and unchanged write nothing",
      ADMIN_USERNAME_FLOWS,
      async () => {
        const adapter = createAdapter({});
        const ada = await passwordUser(adapter, "ada@example.com");
        const bob = await passwordUser(adapter, "bob@example.com");
        const admin = await signIn(adapter);
        const app = (userId: string) => ({ userId, actorUserId: null });
        sameUsername(await adapter.changeUsername(app(ada.userId), "ada"), { outcome: "set", username: "ada" }, "the app's first name");
        sameUsername(await adapter.changeUsername(app(ada.userId), "ada"), { outcome: "unchanged", username: "ada" }, "the app's set to the name held");
        sameUsername(await adapter.changeUsername(app(ada.userId), "ada.l"), { outcome: "changed", username: "ada.l" }, "the app's change, never reverified");
        sameUsername(await adapter.changeUsername(app(bob.userId), "ada.l"), { outcome: "taken" }, "the app's set to another user's name");
        sameUsername([await usernameOf(adapter, bob.userId), await nameEvents(adapter, bob.userId)], [undefined, []], "nothing written for the taken name");
        sameUsername(await adapter.changeUsername(app(admin.userId), "octo"), { outcome: "no_email_account" }, "the app's set for a user with no email account");
        sameUsername(await nameEvents(adapter, ada.userId), ["username_changed", "username_changed"], "the set and the change, with no actor");

        await reverified(adapter, ada.sessionId);
        const stamp = await verifiedAt(adapter, ada.sessionId);
        const clear = { userId: ada.userId, actorUserId: admin.userId };
        sameUsername(await adapter.changeUsername(clear, null), { outcome: "removed", username: null }, "the admin's clear");
        sameUsername([await usernameOf(adapter, ada.userId), await verifiedAt(adapter, ada.sessionId)], [undefined, stamp], "the name cleared and the user's session untouched");
        sameUsername((await nameEvents(adapter, ada.userId)).at(-1), `username_changed by ${admin.userId}`, "the clear names the admin");
        sameUsername(await adapter.changeUsername(clear, null), { outcome: "unchanged", username: null }, "a clear with no name held");
        sameUsername((await nameEvents(adapter, ada.userId)).length, 3, "no event for the clear that changed nothing");
        sameUsername(await adapter.changeUsername(app(bob.userId), "ada.l"), { outcome: "set", username: "ada.l" }, "the cleared name taken at once");

        // A banned user's name is cleared like any other; a deleted or missing user is not found.
        await adapter.banUser(bob.userId);
        sameUsername(await adapter.changeUsername({ userId: bob.userId, actorUserId: admin.userId }, null), { outcome: "removed", username: null }, "a banned user's clear");
        await adapter.deleteUserStart(bob.userId);
        sameUsername(await adapter.changeUsername(app(bob.userId), "bob"), { outcome: "not_found" }, "a deleted user");
        sameUsername(await adapter.changeUsername(app("users:missing"), "bob"), { outcome: "not_found" }, "a missing user");
        for (const bad of [{ userId: "", actorUserId: null }, { userId: ada.userId }, { userId: ada.userId, actorUserId: "" }, { sessionId: ada.sessionId, userId: ada.userId }]) {
          await refused(adapter.changeUsername(bad as never, "ada"), "a changer of neither shape");
        }
      },
    );

    contractCase("TST-0220: the admin's user read and list carry the username, or null", ADMIN_USERNAME_FLOWS, async () => {
      const adapter = createAdapter({});
      const ada = await passwordUser(adapter, "ada@example.com");
      const bob = await passwordUser(adapter, "bob@example.com");
      await holdsName(adapter, ada.userId, "ada");
      sameUsername([(await adapter.adminGetUser(ada.userId))?.user.username, (await adapter.adminGetUser(bob.userId))?.user.username], ["ada", null], "the user read");
      const listed = await adapter.adminListUsers({ search: null, banned: false, cursor: null });
      check(listed.outcome === "page", `the list: expected page, got ${listed.outcome}`);
      sameUsername(
        listed.users.map((entry) => [entry.id, entry.username]),
        [
          [ada.userId, "ada"],
          [bob.userId, null],
        ],
        "the list's entries",
      );
    });

    contractCase(
      "TST-0220: the admin search by username finds a prefix in any letter case through by_username, keeps to the banned filter, and pages with its own cursor",
      ADMIN_USERNAME_FLOWS,
      async () => {
        const adapter = createAdapter({});
        const now = adapter.clock.now();
        const named = (username?: string) => ({
          displayName: username ?? "unnamed",
          avatarUrl: null,
          createdAt: now,
          updatedAt: now,
          publicMetadata: {},
          privateMetadata: {},
          ...(username === undefined ? {} : { username }),
        });
        // 101 names under "page.", one page and one more; a user beside the range, and one with no name.
        const ids = await adapter.transact(async (tx) => {
          const made: string[] = [];
          for (let i = 0; i <= 100; i += 1) made.push(await tx.insert("users", named(`page.${String(i).padStart(3, "0")}`)));
          await tx.insert("users", named("pagez"));
          await tx.insert("users", named());
          return made;
        });
        const search = (text: string, cursor: string | null = null, banned = false) => adapter.adminListUsers({ search: { by: "username", text }, banned, cursor });
        const names = (outcome: Awaited<ReturnType<typeof search>>) => (outcome.outcome === "search" ? outcome.users.map((entry) => entry.username) : outcome.outcome);

        const first = await search("PAGE.");
        check(first.outcome === "search" && first.nextCursor !== null, "a full first page with a next cursor");
        sameUsername(names(first), ids.slice(0, 100).map((_, i) => `page.${String(i).padStart(3, "0")}`), "the first page, in name order, found with capitals");
        const second = await search("PAGE.", first.nextCursor);
        sameUsername([names(second), second.outcome === "search" ? second.nextCursor : "none"], [["page.100"], null], "the last page");
        sameUsername(names(await search("page.05")), ["page.050", "page.051", "page.052", "page.053", "page.054", "page.055", "page.056", "page.057", "page.058", "page.059"], "a longer prefix");
        sameUsername(names(await search("nobody")), [], "no match");

        await adapter.banUser(ids[7] as string);
        sameUsername(names(await search("page.", null, true)), ["page.007"], "the banned filter");

        // A cursor of another search, a made-up one and one whose user has since left the range are refused.
        sameUsername(names(await search("page.", "accounts.AAAA")), "invalid_cursor", "another search's cursor");
        sameUsername(names(await search("page.", "usernames.bm9ib2R5")), "invalid_cursor", "a cursor naming no user");
        await adapter.transact((tx) => tx.patch("users", ids[99] as string, { username: "moved.away" }));
        sameUsername(names(await search("page.", first.nextCursor)), "invalid_cursor", "a cursor whose user has a name outside the range");
      },
    );

    contractCase("TST-0221: a redeemed code carries the account's login, and the user's username beside it once one is held", REDEEM_FLOWS, async () => {
      const adapter = createAdapter({});
      const who = profile();
      const signed = await signIn(adapter, who);
      const before = await adapter.redeemAuthCode((await issued(adapter, signed)).grant.codeHash);
      sameUsername(before.outcome === "redeemed" ? [before.user.login, "username" in before.user] : before.outcome, [who.login, false], "the account's login and no username with no name held");
      await holdsName(adapter, signed.userId, "octo.cat");
      const after = await adapter.redeemAuthCode((await issued(adapter, signed)).grant.codeHash);
      sameUsername(after.outcome === "redeemed" ? [after.user.login, after.user.username] : after.outcome, [who.login, "octo.cat"], "the login and the username once one is held");
    });

    // ---- passkey sign-up (TST-0200, ARC-0126; review 17 section 3 and section 12 points 1, 2, 3, 7, 11, 12, 13 and 18) ----

    /** same, with every object's keys sorted, since adapters give an answer's members in their own order. */
    const sameKeys = (actual: unknown, expected: unknown, what: string): void => same(sortedKeys(actual), sortedKeys(expected), what);
    const SIGN_UP_PASSKEY_FLOWS: readonly OperationName[] = [...EMAIL_JOB_FLOWS, "verifyPasskeySignUp", "readPasskeySignUp", "completePasskeySignUp"];
    /** A handle as the route makes one: 16 random bytes in base64url. */
    const newHandle = (): string => base64urlEncode(randomBytes(16));
    /** The route's start, then the job's claim with fresh hashes: the row, its binding and what the message carried. */
    const startSignUp = async (adapter: StorageContractAdapter, emailLower: string) => {
      const binding = base64urlEncode(randomBytes(16));
      const started = await adapter.startEmailChallenge({ purpose: "sign_up_passkey", emailLower, binding });
      check(started.outcome === "started", "the sign-up starts");
      const codeHash = randomHash();
      const linkHash = randomHash();
      const claimed = await adapter.claimEmailChallenge(started.challengeId, true, null, linkHash, codeHash);
      return { challengeId: started.challengeId, binding, codeHash, linkHash, claimed };
    };
    const signUpRow = async (adapter: StorageContractAdapter, challengeId: string) => (await rows(adapter, "emailChallenges")).find((row) => row._id === challengeId);
    const complete = async (adapter: StorageContractAdapter, challengeId: string, binding: string, emailLower: string, registration?: PasskeyRegistration) =>
      adapter.completePasskeySignUp(challengeId, binding, emailLower, registration ?? (await registrationFor()), "contract-agent", null, newSessionId(), await nonceHash(newNonce()));
    /** A started and proved sign-up: the row and the handle it now holds. */
    const provedSignUp = async (adapter: StorageContractAdapter, emailLower: string) => {
      const sent = await startSignUp(adapter, emailLower);
      const handle = newHandle();
      const proved = await adapter.verifyPasskeySignUp({ kind: "code", challengeId: sent.challengeId, binding: sent.binding, codeHash: sent.codeHash }, handle);
      check(proved.outcome === "verified", `the code proves the address, not ${proved.outcome}`);
      return { ...sent, handle };
    };

    always("TST-0200: the sign_up_passkey purpose, verifiedAt, userHandle and noticedAt on emailChallenges and passkeyUserHandle on users round-trip", async () => {
      const adapter = createAdapter({});
      const handle = newHandle();
      const [userId, challengeId] = await adapter.transact(async (tx) => {
        const now = tx.now();
        const user = await tx.insert("users", { displayName: "ada", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {}, passkeyUserHandle: handle });
        const challenge = await tx.insert("emailChallenges", {
          purpose: "sign_up_passkey",
          emailLower: "ada@example.com",
          attempts: 0,
          binding: "b".repeat(22),
          verifiedAt: now,
          userHandle: handle,
          noticedAt: now + 1,
          expiresAt: now + 300_000,
        });
        return [user, challenge];
      });
      const [user, row] = await adapter.transact(async (tx) => [await tx.get("users", userId), await tx.get("emailChallenges", challengeId)]);
      sameKeys(user?.passkeyUserHandle, handle, "the user's handle");
      sameKeys([row?.purpose, row?.userHandle, typeof row?.verifiedAt, typeof row?.noticedAt], ["sign_up_passkey", handle, "number", "number"], "the row's fields");
      await adapter.transact((tx) => tx.patch("users", userId, { passkeyUserHandle: undefined }));
      sameKeys((await adapter.transact((tx) => tx.get("users", userId)))?.passkeyUserHandle, undefined, "the handle cleared");
    });

    contractCase("TST-0200: verifyPasskeySignUp checks the binding, then the expiry, then the proof, and its first right code writes verifiedAt, the handle, no hashes, attempts 0 and 5 minutes", SIGN_UP_PASSKEY_FLOWS, async () => {
      const adapter = createAdapter({});
      const sent = await startSignUp(adapter, "ada@example.com");
      sameKeys(sent.claimed, { outcome: "send", purpose: "sign_up_passkey", emailLower: "ada@example.com", expiresAt: sent.claimed.outcome === "send" ? sent.claimed.expiresAt : 0 }, "the job sends a code");
      const code = (codeHash: string, binding = sent.binding) => ({ kind: "code", challengeId: sent.challengeId, binding, codeHash }) as const;
      const attempts = async () => (await signUpRow(adapter, sent.challengeId))?.attempts;

      sameKeys(await adapter.verifyPasskeySignUp(code(sent.codeHash, base64urlEncode(randomBytes(16))), newHandle()), { outcome: "not_found" }, "another browser's binding");
      sameKeys(await attempts(), 0, "another binding counts nothing");
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "none", challengeId: sent.challengeId, binding: sent.binding }, newHandle()), { outcome: "wrong_code" }, "{} before the proof");
      sameKeys(await attempts(), 0, "{} counts nothing");
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "ceremony_failed", challengeId: sent.challengeId, binding: sent.binding }, newHandle()), { outcome: "not_found" }, "a failed registration before the proof");
      sameKeys(await attempts(), 0, "nothing counted for it");
      sameKeys(await adapter.verifyPasskeySignUp(code(randomHash()), newHandle()), { outcome: "wrong_code" }, "a wrong code");
      sameKeys(await attempts(), 1, "a wrong code counts");

      const handle = newHandle();
      const before = adapter.clock.now();
      const proved = await adapter.verifyPasskeySignUp(code(sent.codeHash), handle);
      const after = adapter.clock.now();
      check(proved.outcome === "verified", `the right code proves the address, not ${proved.outcome}`);
      sameKeys([proved.challengeId, proved.emailLower, proved.userHandle], [sent.challengeId, "ada@example.com", handle], "the proof's answer");
      const row = await signUpRow(adapter, sent.challengeId);
      sameKeys([row?.userHandle, row?.codeHash, row?.linkHash, row?.attempts, typeof row?.verifiedAt], [handle, undefined, undefined, 0, "number"], "the first proof's write");
      const lasts = (row?.expiresAt ?? 0) - (row?.verifiedAt ?? 0);
      sameKeys([lasts, (row?.verifiedAt ?? 0) >= before && (row?.verifiedAt ?? 0) <= after + 1_000, proved.expiresAt === row?.expiresAt], [300_000, true, true], "a proved row lives 5 minutes");

      // On a proved row a code, {} and the used link give the same handle and change nothing (point 12).
      sameKeys(await adapter.verifyPasskeySignUp(code(sent.codeHash), newHandle()), proved, "the code again");
      sameKeys(await adapter.verifyPasskeySignUp(code(randomHash()), newHandle()), proved, "any code on a proved row");
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "none", challengeId: sent.challengeId, binding: sent.binding }, newHandle()), proved, "{} on a proved row");
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "link", linkHash: sent.linkHash, challengeId: sent.challengeId, binding: sent.binding }, newHandle()), proved, "the link again, in the browser that asked");
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "link", linkHash: sent.linkHash, challengeId: null, binding: null }, newHandle()), { outcome: "not_found" }, "the used link elsewhere");
      sameKeys(await signUpRow(adapter, sent.challengeId), row, "nothing changed by them");

      // A failed registration counts on the proved row; the fifth deletes it.
      const failed = { kind: "ceremony_failed", challengeId: sent.challengeId, binding: sent.binding } as const;
      for (let n = 1; n <= 4; n += 1) {
        sameKeys(await adapter.verifyPasskeySignUp(failed, newHandle()), { outcome: "counted" }, `failed registration ${n}`);
        sameKeys(await attempts(), n, `the count after failure ${n}`);
      }
      sameKeys(await adapter.verifyPasskeySignUp(failed, newHandle()), { outcome: "too_many_attempts" }, "the fifth failure");
      sameKeys(await signUpRow(adapter, sent.challengeId), undefined, "the row is gone");

      // Expiry: a row past its expiresAt is expired before any proof is compared.
      const late = await startSignUp(adapter, "bob@example.com");
      // A second past the expiry: an adapter may give a function a time a little off the test's clock.
      adapter.clock.advance(601_000);
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "code", challengeId: late.challengeId, binding: late.binding, codeHash: late.codeHash }, newHandle()), { outcome: "expired" }, "an expired row");
      sameKeys((await signUpRow(adapter, late.challengeId))?.attempts, 0, "nothing counted on an expired row");
    });

    contractCase("TST-0200: a link proves the address only with the cookie of its row, and other_browser counts nothing", SIGN_UP_PASSKEY_FLOWS, async () => {
      const adapter = createAdapter({});
      const sent = await startSignUp(adapter, "ada@example.com");
      const other = base64urlEncode(randomBytes(16));
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "link", linkHash: sent.linkHash, challengeId: null, binding: null }, newHandle()), { outcome: "other_browser" }, "no cookie");
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "link", linkHash: sent.linkHash, challengeId: "emailChallenges:other", binding: other }, newHandle()), { outcome: "other_browser" }, "another row's cookie");
      sameKeys(await adapter.verifyPasskeySignUp({ kind: "link", linkHash: randomHash(), challengeId: sent.challengeId, binding: sent.binding }, newHandle()), { outcome: "not_found" }, "a link no row has, before the proof");
      sameKeys((await signUpRow(adapter, sent.challengeId))?.attempts, 0, "nothing counted");
      const handle = newHandle();
      const proved = await adapter.verifyPasskeySignUp({ kind: "link", linkHash: sent.linkHash, challengeId: sent.challengeId, binding: sent.binding }, handle);
      sameKeys(proved.outcome === "verified" ? proved.userHandle : proved.outcome, handle, "the link proves the address");
      sameKeys((await signUpRow(adapter, sent.challengeId))?.linkHash, undefined, "the link's hash is removed");
    });

    contractCase("TST-0200: an address with an account gets the notice, its row kept without hashes and noticedAt set, and five codes answer as for an unknown address", SIGN_UP_PASSKEY_FLOWS, async () => {
      const adapter = createAdapter({});
      await emailUser(adapter, "known@example.com");
      await emailUser(adapter, "banned@example.com", "banned");
      const known = await startSignUp(adapter, "known@example.com");
      const unknown = await startSignUp(adapter, "nobody@example.com");
      sameKeys(known.claimed, { outcome: "notice", type: "existing_account_notice", emailLower: "known@example.com" }, "the known address gets the notice");
      const kept = await signUpRow(adapter, known.challengeId);
      sameKeys([kept?.codeHash, kept?.linkHash, typeof kept?.noticedAt], [undefined, undefined, "number"], "the noticed row, kept without hashes");
      sameKeys(await adapter.claimEmailChallenge(known.challengeId, true, null, randomHash(), randomHash()), { outcome: "none" }, "a rerun sends nothing");

      const answers: Record<string, unknown[]> = { known: [], unknown: [] };
      for (const [name, sent] of [["known", known], ["unknown", unknown]] as const) {
        for (let n = 0; n < 5; n += 1) {
          answers[name]?.push(await adapter.verifyPasskeySignUp({ kind: "code", challengeId: sent.challengeId, binding: sent.binding, codeHash: randomHash() }, newHandle()));
        }
      }
      sameKeys(answers.known, answers.unknown, "the answers are the same");
      sameKeys(answers.known?.map((answer) => (answer as { outcome: string }).outcome), ["wrong_code", "wrong_code", "wrong_code", "wrong_code", "too_many_attempts"], "four wrong, the fifth deletes");
      sameKeys([await signUpRow(adapter, known.challengeId), await signUpRow(adapter, unknown.challengeId)], [undefined, undefined], "no row is left");

      // A banned owner gets nothing, and the row stays as it was; a proved row is never claimed again (point 11).
      const banned = await startSignUp(adapter, "banned@example.com");
      sameKeys(banned.claimed, { outcome: "none" }, "a banned owner gets nothing");
      const bannedRow = await signUpRow(adapter, banned.challengeId);
      sameKeys([bannedRow?.purpose, bannedRow?.noticedAt, bannedRow?.codeHash], ["sign_up_passkey", undefined, undefined], "the banned owner's row stays");
      const proved = await provedSignUp(adapter, "carol@example.com");
      sameKeys(await adapter.claimEmailChallenge(proved.challengeId, true, null, randomHash(), randomHash()), { outcome: "none" }, "a proved row is not claimed");
      // Sign-up off: nothing is sent to a new address.
      const off = await adapter.startEmailChallenge({ purpose: "sign_up_passkey", emailLower: "dan@example.com", binding: base64urlEncode(randomBytes(16)) });
      sameKeys(await adapter.claimEmailChallenge(off.challengeId, false, null, randomHash(), randomHash()), { outcome: "none" }, "nothing while sign-up is off");
    });

    contractCase("TST-0200: two starts for one address leave only the second, verified or not", SIGN_UP_PASSKEY_FLOWS, async () => {
      const adapter = createAdapter({});
      const first = await provedSignUp(adapter, "ada@example.com");
      const second = await startSignUp(adapter, "ada@example.com");
      sameKeys(await signUpRow(adapter, first.challengeId), undefined, "the first row is voided");
      sameKeys(await adapter.readPasskeySignUp(first.challengeId, first.binding), { outcome: "not_found" }, "the first can no longer complete");
      sameKeys((await signUpRow(adapter, second.challengeId))?.purpose, "sign_up_passkey", "the second row");
    });

    contractCase("TST-0200: readPasskeySignUp answers a proved, live row of that binding only", SIGN_UP_PASSKEY_FLOWS, async () => {
      const adapter = createAdapter({});
      const unproved = await startSignUp(adapter, "bob@example.com");
      sameKeys(await adapter.readPasskeySignUp(unproved.challengeId, unproved.binding), { outcome: "not_found" }, "a row not yet proved");
      const proved = await provedSignUp(adapter, "ada@example.com");
      const row = await signUpRow(adapter, proved.challengeId);
      sameKeys(await adapter.readPasskeySignUp(proved.challengeId, proved.binding), { outcome: "found", emailLower: "ada@example.com", userHandle: proved.handle, expiresAt: row?.expiresAt }, "the proved row");
      sameKeys(await adapter.readPasskeySignUp(proved.challengeId, base64urlEncode(randomBytes(16))), { outcome: "not_found" }, "another binding");
      sameKeys(await adapter.readPasskeySignUp("emailChallenges:missing", proved.binding), { outcome: "not_found" }, "a missing row");
      adapter.clock.advance(301_000);
      sameKeys(await adapter.readPasskeySignUp(proved.challengeId, proved.binding), { outcome: "expired" }, "past its 5 minutes");
    });

    contractCase(
      "TST-0200: completePasskeySignUp creates the user with the handle, the verified email account, the passkey and the session, records three events and deletes the row",
      [...SIGN_UP_PASSKEY_FLOWS, "checkSession", "listPasskeys"],
      async () => {
        const adapter = createAdapter({});
        const proved = await provedSignUp(adapter, "ada.lovelace@example.com");
        const registration = await registrationFor();
        const done = await complete(adapter, proved.challengeId, proved.binding, "ada.lovelace@example.com", registration);
        check(done.outcome === "signed_in", `the sign-up completes, not ${done.outcome}`);
        sameKeys([done.generation, done.displayName, done.avatarUrl], [0, "ada.lovelace", null], "the session's claims");
        const [user] = (await rows(adapter, "users")).filter((each) => each._id === done.userId);
        sameKeys([user?.displayName, user?.email, user?.passkeyUserHandle], ["ada.lovelace", "ada.lovelace@example.com", proved.handle], "the user with the handle");
        const accounts = (await rows(adapter, "accounts")).filter((each) => each.userId === done.userId);
        sameKeys(
          accounts.map((each) => [each.provider, each.providerUserId, each.login, each.email, each.emailLower, each.emailVerified]),
          [["email", "ada.lovelace@example.com", "ada.lovelace@example.com", "ada.lovelace@example.com", "ada.lovelace@example.com", true]],
          "the verified email account",
        );
        const passkeys = await adapter.listPasskeys(done.userId);
        sameKeys(passkeys?.map((each) => [each.credentialId, each.name]), [[registration.credentialId, registration.name]], "the passkey");
        sameKeys((await adapter.checkSession(done.sessionId)).outcome, "live", "the session");
        sameKeys(
          (await rows(adapter, "authEvents")).filter((event) => event.userId === done.userId).map((event) => event.type),
          ["sign_up", "passkey_added", "sign_in"],
          "the three events",
        );
        sameKeys(await signUpRow(adapter, proved.challengeId), undefined, "the row is deleted");
        sameKeys((await complete(adapter, proved.challengeId, proved.binding, "ada.lovelace@example.com")).outcome, "address_taken", "a second completion of the same row");
        sameKeys((await rows(adapter, "users")).length, 1, "one user");
      },
    );

    contractCase("TST-0200: address_taken, passkey_exists, refused and expired write nothing and count nothing", [...SIGN_UP_PASSKEY_FLOWS, ...SIGN_IN_FLOWS], async () => {
      const adapter = createAdapter({});
      const counts = async () => [(await rows(adapter, "users")).length, (await rows(adapter, "accounts")).length, (await rows(adapter, "passkeys")).length, (await rows(adapter, "sessions")).length];

      // The address gets an account between the proof and the completion.
      const raced = await provedSignUp(adapter, "ada@example.com");
      await emailUser(adapter, "ada@example.com");
      const before = await counts();
      sameKeys(await complete(adapter, raced.challengeId, raced.binding, "ada@example.com"), { outcome: "address_taken" }, "an account made meanwhile");
      sameKeys(await counts(), before, "nothing written for address_taken");
      sameKeys((await signUpRow(adapter, raced.challengeId))?.attempts, 0, "nothing counted for address_taken");

      // A credential already stored.
      const owner = await provedSignUp(adapter, "bob@example.com");
      const registration = await registrationFor();
      sameKeys((await complete(adapter, owner.challengeId, owner.binding, "bob@example.com", registration)).outcome, "signed_in", "bob signs up");
      const second = await provedSignUp(adapter, "carol@example.com");
      const beforeExists = await counts();
      sameKeys(await complete(adapter, second.challengeId, second.binding, "carol@example.com", registration), { outcome: "passkey_exists" }, "the same credential again");
      sameKeys(await counts(), beforeExists, "nothing written for passkey_exists");
      sameKeys((await signUpRow(adapter, second.challengeId))?.attempts, 0, "nothing counted for passkey_exists");

      // Another binding, another address, a row not yet proved, an expired row.
      sameKeys(await complete(adapter, second.challengeId, base64urlEncode(randomBytes(16)), "carol@example.com"), { outcome: "refused" }, "another binding");
      sameKeys(await complete(adapter, second.challengeId, second.binding, "dan@example.com"), { outcome: "refused" }, "another address");
      const unproved = await startSignUp(adapter, "erin@example.com");
      sameKeys(await complete(adapter, unproved.challengeId, unproved.binding, "erin@example.com"), { outcome: "expired" }, "a row not yet proved");
      adapter.clock.advance(301_000);
      sameKeys(await complete(adapter, second.challengeId, second.binding, "carol@example.com"), { outcome: "expired" }, "a row past its 5 minutes");
      sameKeys(await counts(), beforeExists, "nothing written for any of them");
    });

    contractCase("TST-0200: two completions of one row at once leave one user, and the other answers address_taken", SIGN_UP_PASSKEY_FLOWS, async () => {
      const adapter = createAdapter({});
      const proved = await provedSignUp(adapter, "ada@example.com");
      const answers = await Promise.all([
        complete(adapter, proved.challengeId, proved.binding, "ada@example.com"),
        complete(adapter, proved.challengeId, proved.binding, "ada@example.com"),
      ]);
      sameKeys(answers.map((answer) => answer.outcome).sort(), ["address_taken", "signed_in"], "one completes, the other is address_taken");
      sameKeys((await rows(adapter, "users")).length, 1, "one user");
      sameKeys((await rows(adapter, "accounts")).length, 1, "one account");
    });

    contractCase(
      "TST-0201: the expected handle is passkeyUserHandle ?? _id at sign-in, confirming identity and the second step",
      [...SIGN_UP_PASSKEY_FLOWS, ...CHALLENGE_FLOWS, "passkeySignIn", "reverifyWithPasskey"],
      async () => {
        const adapter = createAdapter(twoStep());
        const proved = await provedSignUp(adapter, "ada@example.com");
        const registration = await registrationFor();
        const done = await complete(adapter, proved.challengeId, proved.binding, "ada@example.com", registration);
        check(done.outcome === "signed_in", `the sign-up completes, not ${done.outcome}`);
        const signInWith = async (handle: string | null) =>
          (await adapter.passkeySignIn(assertionOf(registration, handle, 0), "contract-agent", null, newSessionId(), await nonceHash(newNonce()))).outcome;
        sameKeys(await signInWith(proved.handle), "signed_in", "sign-in with the sign-up's handle");
        sameKeys(await signInWith(done.userId), "refused", "sign-in with the _id of a user who has a handle");
        sameKeys(await signInWith(newHandle()), "refused", "sign-in with another handle");
        sameKeys(await signInWith(null), "refused", "sign-in with no handle");
        const reverifyWith = async (handle: string | null) => (await adapter.reverifyWithPasskey(done.sessionId, assertionOf(registration, handle, 0))).outcome;
        sameKeys(await reverifyWith(proved.handle), "reverified", "confirming identity with the handle");
        sameKeys(await reverifyWith(done.userId), "refused", "confirming identity with the _id of a user who has a handle");
        sameKeys(await reverifyWith(null), "reverified", "confirming identity with no handle");

        // The second step: a user with a handle and an authenticator, whose passkey is offered at the step.
        const bob = await passwordUser(adapter, "bob@example.com");
        await enrolled(adapter, bob);
        const handle = newHandle();
        const own = randomHash();
        await adapter.transact(async (tx) => {
          await tx.patch("users", bob.userId, { passkeyUserHandle: handle });
          await tx.insert("passkeys", passkeyRow(bob.userId, own, tx.now()));
        });
        const stepWith = async (userHandle: string | null, signCount: number) => {
          const slot = slotOf();
          await firstFactor(adapter, bob.accountId, slot, "bob@example.com");
          return (await secondStep(adapter, slot, { method: "passkey", assertion: { credentialIdHash: own, signCount, backupEligible: true, backedUp: false, userHandle } }, bob.userId)).outcome;
        };
        sameKeys(await stepWith(bob.userId, 10), "wrong_code", "the second step with the _id of a user who has a handle");
        sameKeys(await stepWith(handle, 11), "signed_in", "the second step with the handle");
        sameKeys(await stepWith(null, 12), "signed_in", "the second step with no handle");
      },
    );

    contractCase(
      "TST-0201: deleting a user clears the handle and keeps the row's id, createdAt and deletedAt; a later sign-up of the address gets a new handle",
      [...SIGN_UP_PASSKEY_FLOWS, "deleteUserStart", "cleanupBatch"],
      async () => {
        const adapter = createAdapter({});
        const proved = await provedSignUp(adapter, "ada@example.com");
        const done = await complete(adapter, proved.challengeId, proved.binding, "ada@example.com");
        check(done.outcome === "signed_in", `the sign-up completes, not ${done.outcome}`);
        await adapter.deleteUserStart(done.userId);
        for (let run = 0; run < 10 && (await adapter.cleanupBatch(done.userId)).outcome !== "done"; run += 1);
        const user = await adapter.transact((tx) => tx.get("users", done.userId));
        sameKeys(
          [user?._id, typeof user?.createdAt, typeof user?.deletedAt, user?.passkeyUserHandle, user?.displayName],
          [done.userId, "number", "number", undefined, ""],
          "the anonymised row",
        );
        const again = await provedSignUp(adapter, "ada@example.com");
        const later = await complete(adapter, again.challengeId, again.binding, "ada@example.com");
        check(later.outcome === "signed_in", `the later sign-up completes, not ${later.outcome}`);
        const laterUser = await adapter.transact((tx) => tx.get("users", later.userId));
        sameKeys([laterUser?.passkeyUserHandle === again.handle, again.handle === proved.handle], [true, false], "a new handle");
      },
    );
  });

  return { cases, pending };
}
