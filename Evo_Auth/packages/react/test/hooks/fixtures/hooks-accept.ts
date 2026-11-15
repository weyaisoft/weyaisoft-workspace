// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043 TST-0050
// Must compile: publicMetadata typed by the app, the exported types nameable, and the hook response types equal to a
// hand-written copy of core's (packages/core/src/selfservice/index.ts), so what GET /me and GET /sessions send is what
// the hooks type.

import type {
  GateProps,
  LocalizationKey,
  ResolvedLocalization,
  RevokeError,
  SessionEntry,
  SignInButtonProps,
  SignOutButtonProps,
  UseAuthResult,
  UseSessionsResult,
  UseUserResult,
  UserAccount,
  UserResource,
} from "../../../src/index.js";
import { defaultLocalization, useAuth, useSessions, useUser } from "../../../src/index.js";

interface Plan {
  readonly plan: "free" | "pro";
}

export function typed(): "free" | "pro" | undefined {
  const { user } = useUser<Plan>();
  return user?.publicMetadata?.plan;
}

export function untyped(): unknown {
  const { user } = useUser();
  return user?.publicMetadata?.["anything"];
}

export function named(): void {
  const auth: UseAuthResult = useAuth();
  const sessions: UseSessionsResult = useSessions();
  const user: UseUserResult<Plan> = useUser<Plan>();
  const resource: UserResource<Plan> | null = user.user;
  const account: UserAccount | undefined = resource?.accounts?.[0];
  const entry: SessionEntry | undefined = sessions.sessions[0];
  const failure: RevokeError | null = null;
  const key: LocalizationKey = "signOut";
  const text: ResolvedLocalization = defaultLocalization;
  const gate: GateProps = {};
  const signIn: SignInButtonProps = { provider: "github", redirect: "/x" };
  const signOut: SignOutButtonProps = { onError: (error: unknown) => void error };
  const failed: boolean = user.failed;
  const reload: () => void = user.reload;
  const listFailed: boolean = sessions.failed;
  const listReload: () => void = sessions.reload;
  void [failed, reload, listFailed, listReload];
  void [auth, account, entry, failure, key, text, gate, signIn, signOut];
}

// ---- core's response types, copied ----------------------------------------------------------------------------------

interface CoreMeBody {
  readonly user: {
    readonly id: string;
    readonly displayName: string;
    readonly avatarUrl: string | null;
    readonly publicMetadata: unknown;
    readonly createdAt: number;
  };
  readonly accounts: readonly {
    readonly provider: string;
    readonly providerUserId: string;
    readonly login: string;
    readonly linkedAt: number;
    readonly passwordSet?: boolean;
    readonly passwordChangedAt?: number | null;
    readonly passwordDisabled?: boolean;
  }[];
  readonly session: { readonly id: string; readonly expiresAt: number };
}

interface CoreSessionListEntry {
  readonly id: string;
  readonly createdAt: number;
  readonly lastActiveAt: number;
  readonly expiresAt: number;
  readonly userAgent: string;
  readonly current: boolean;
}

interface CoreSessionsBody {
  readonly sessions: readonly CoreSessionListEntry[];
  readonly truncated: boolean;
}

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export const accountMatchesCore: Same<UserAccount, CoreMeBody["accounts"][number]> = true;
export const createdAtMatchesCore: Same<NonNullable<UserResource["createdAt"]>, CoreMeBody["user"]["createdAt"]> = true;
export const sessionMatchesCore: Same<SessionEntry, CoreSessionListEntry> = true;
export const sessionsMatchCore: Same<UseSessionsResult["sessions"], CoreSessionsBody["sessions"]> = true;
export const truncatedMatchesCore: Same<UseSessionsResult["truncated"], CoreSessionsBody["truncated"]> = true;
