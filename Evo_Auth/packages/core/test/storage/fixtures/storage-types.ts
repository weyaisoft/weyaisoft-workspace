// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 TST-0039
// Compiled by types.test.ts, and it must compile without error. It pins every operation's arguments and outcome
// (so an added time argument breaks the build), shows the in-memory adapter is a Storage and that vitest's
// describe and it fit the contract suite, and shows a VerifiedCandidate cannot be forged for a storage operation and
// that the storage operation recordEvent accepts no event but redirect_fallback.

import { describe, it } from "vitest";
import { verifyRefresh } from "../../../src/crypto/index.js";
import type {
  AdminListEventsInput,
  AdminListEventsOutcome,
  AdminListUsersInput,
  AdminListUsersOutcome,
  AdminSessionList,
  AdminUserView,
  AuthCodeGrant,
  BanUserOutcome,
  CheckSessionOutcome,
  CleanupBatchOutcome,
  CompleteSignInOutcome,
  DeleteUserStartOutcome,
  ExchangeRefreshOutcome,
  GetSelfOutcome,
  HitRateLimitOutcome,
  IssueAuthCodeOutcome,
  LinkAccountOutcome,
  ListSessionsOutcome,
  Metadata,
  PendingSlot,
  ProviderAccount,
  RecordEventOutcome,
  RedeemAuthCodeOutcome,
  ReplacedSession,
  ReverifyOutcome,
  ReverifyStartOutcome,
  RevokeAllSessionsOutcome,
  RevokeReason,
  RevokeSessionOutcome,
  SelfAccount,
  SelfUser,
  SetMetadataOutcome,
  SignInProfile,
  SignOutOutcome,
  Storage,
  SweepOutcome,
  UnbanUserOutcome,
  UnlinkAccountOutcome,
  UserDoc,
  UserPage,
  VerifiedCandidate,
} from "../../../src/storage/index.js";
import { createMemoryAdapter, runStorageContract, type MemoryAdapter } from "../../../src/testing/index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Candidates = readonly VerifiedCandidate[];
// Same members with the same types, whether written as one object type or an intersection.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Branch<T extends { outcome: string }, Name extends string> = Extract<T, { outcome: Name }>;

// What the signing pipeline reads after a commit, and what /me lists, with the record types' field names and types.
type Issued = {
  readonly sessionId: string;
  readonly generation: number;
  readonly userId: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly expiresAt: number;
  readonly createdAt: number;
  readonly organization: { readonly id: string; readonly slug: string; readonly role: string } | null;
};
export type Outcomes = [
  Expect<Same<Branch<CompleteSignInOutcome, "signed_in">, { readonly outcome: "signed_in" } & Omit<Issued, "generation"> & { readonly generation: 0 }>>,
  Expect<Same<Branch<ExchangeRefreshOutcome, "rotated">, { readonly outcome: "rotated" } & Issued>>,
  Expect<Same<Branch<ExchangeRefreshOutcome, "grace">, { readonly outcome: "grace" } & Issued>>,
  Expect<
    Same<
      Branch<GetSelfOutcome, "found">["accounts"],
      readonly { readonly provider: string; readonly providerUserId: string; readonly login: string; readonly linkedAt: number }[]
    >
  >,
  Expect<Same<Branch<GetSelfOutcome, "found">["user"], SelfUser>>,
  Expect<Same<SelfAccount, { readonly provider: string; readonly providerUserId: string; readonly login: string; readonly linkedAt: number }>>,
];

// Every operation as built: its arguments, none of them a time, and its outcome.
export type Signatures = [
  Expect<Equal<Storage["completeSignIn"], (profile: SignInProfile, accountSubject: string, userAgent: string, replaced: ReplacedSession | null, newSessionId: string, newNonceHash: string, pending?: PendingSlot | null) => Promise<CompleteSignInOutcome>>>,
  Expect<Equal<Storage["exchangeRefresh"], (sessionId: string, candidates: Candidates, newNonceHash: string) => Promise<ExchangeRefreshOutcome>>>,
  Expect<Equal<Storage["signOut"], (sessionId: string, candidates: Candidates) => Promise<SignOutOutcome>>>,
  Expect<Equal<Storage["reverifyStart"], (sessionId: string, candidates: Candidates) => Promise<ReverifyStartOutcome>>>,
  Expect<Equal<Storage["revokeSession"], (sessionId: string, reason: RevokeReason, actorUserId?: string) => Promise<RevokeSessionOutcome>>>,
  Expect<Equal<Storage["revokeAllSessions"], (userId: string, actorUserId?: string) => Promise<RevokeAllSessionsOutcome>>>,
  Expect<Equal<Storage["reverify"], (sessionId: string, account: ProviderAccount) => Promise<ReverifyOutcome>>>,
  Expect<Equal<Storage["banUser"], (userId: string, actorUserId?: string) => Promise<BanUserOutcome>>>,
  Expect<Equal<Storage["unbanUser"], (userId: string, actorUserId?: string) => Promise<UnbanUserOutcome>>>,
  Expect<Equal<Storage["setPublicMetadata"], (userId: string, metadata: Metadata) => Promise<SetMetadataOutcome>>>,
  Expect<Equal<Storage["setPrivateMetadata"], (userId: string, metadata: Metadata) => Promise<SetMetadataOutcome>>>,
  Expect<Equal<Storage["deleteUserStart"], (userId: string, actorUserId?: string) => Promise<DeleteUserStartOutcome>>>,
  Expect<Equal<Storage["cleanupBatch"], (userId: string) => Promise<CleanupBatchOutcome>>>,
  Expect<Equal<Storage["sweepRateLimits"], () => Promise<SweepOutcome>>>,
  Expect<Equal<Storage["sweepAuthEvents"], () => Promise<SweepOutcome>>>,
  Expect<Equal<Storage["sweepSessions"], () => Promise<SweepOutcome>>>,
  Expect<Equal<Storage["hitRateLimit"], (key: string, limit: number, windowSeconds: number, peek?: boolean) => Promise<HitRateLimitOutcome>>>,
  Expect<Equal<Storage["recordEvent"], (event: { readonly type: "redirect_fallback" }) => Promise<RecordEventOutcome>>>,
  Expect<Equal<Storage["getUser"], (userId: string) => Promise<UserDoc | null>>>,
  Expect<Equal<Storage["listUsers"], (cursor: string | null, limit: number) => Promise<UserPage>>>,
  Expect<Equal<Storage["getSelf"], (sessionId: string) => Promise<GetSelfOutcome>>>,
  Expect<Equal<Storage["listSessions"], (sessionId: string) => Promise<ListSessionsOutcome>>>,
  Expect<Equal<Storage["checkSession"], (sessionId: string) => Promise<CheckSessionOutcome>>>,
  Expect<Equal<Storage["adminListUsers"], (input: AdminListUsersInput) => Promise<AdminListUsersOutcome>>>,
  Expect<Equal<Storage["adminGetUser"], (userId: string) => Promise<AdminUserView | null>>>,
  Expect<Equal<Storage["adminListSessions"], (userId: string) => Promise<AdminSessionList | null>>>,
  Expect<Equal<Storage["adminListEvents"], (input: AdminListEventsInput) => Promise<AdminListEventsOutcome>>>,
  Expect<Equal<Storage["linkAccount"], (sessionId: string, profile: SignInProfile, maxAgeSeconds: number) => Promise<LinkAccountOutcome>>>,
  Expect<Equal<Storage["unlinkAccount"], (userId: string, account: ProviderAccount, sessionId: string) => Promise<UnlinkAccountOutcome>>>,
  Expect<Equal<Storage["issueAuthCode"], (sessionId: string, candidates: Candidates, grant: AuthCodeGrant) => Promise<IssueAuthCodeOutcome>>>,
  Expect<Equal<Storage["redeemAuthCode"], (codeHash: string) => Promise<RedeemAuthCodeOutcome>>>,
  Expect<Equal<Storage["sweepAuthCodes"], () => Promise<SweepOutcome>>>,
];

// The in-memory adapter is a Storage, with every operation.
export const adapter: Storage = createMemoryAdapter();
export type AdapterIsStorage = Expect<Equal<MemoryAdapter extends Storage ? true : false, true>>;

// The contract suite runs on vitest's own describe and it.
export const report = runStorageContract((options) => createMemoryAdapter(options), { describe, it });

declare function exchange(candidates: Candidates): Promise<ExchangeRefreshOutcome>;

// @ts-expect-error an object literal with the right fields is not a VerifiedCandidate
export const literal: VerifiedCandidate = { generation: 0, nonceHash: "fake" };

// @ts-expect-error nor is one inside the candidates of an operation
void adapter.exchangeRefresh("s", [{ generation: 0, nonceHash: "fake" }], "h");

const plain = { generation: 0, nonceHash: "fake" };
// @ts-expect-error nor a plain object held in a variable
void exchange([plain]);

// @ts-expect-error a bare session id is not a refresh value
void adapter.signOut("s", "s");

// @ts-expect-error nor are plain candidates for a hub code
void adapter.issueAuthCode("s", [plain], { codeHash: "h", clientId: "c", redirectUri: "r", codeChallenge: "x", nonce: "n" });

// @ts-expect-error the storage operation records only redirect_fallback; sign_in comes only from the sign-in flow
void adapter.recordEvent({ type: "sign_in" });

// @ts-expect-error nor redirect_fallback with an id beside it
void adapter.recordEvent({ type: "redirect_fallback", userId: "x" });

// The value verifyRefresh returns is accepted once junk is ruled out.
export async function accepted(key: CryptoKey, value: string, sessionId: string): Promise<void> {
  const candidate = await verifyRefresh(key, value, sessionId);
  // @ts-expect-error junk (null) is not a candidate
  void adapter.signOut(sessionId, [candidate]);
  if (candidate !== null) await adapter.signOut(sessionId, [candidate]);
}
