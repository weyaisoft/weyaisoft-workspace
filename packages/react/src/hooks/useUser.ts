// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// useUser (ARC-0018, REQ-0027): the signed-in user. id, name and picture are the access token's and are there from the
// first render, on a server too. The rest comes from GET {basePath}/me once it has answered.

import { useMemo } from "react";

import { useAuthContext } from "../provider/index.js";
import { isRecord } from "./request.js";
import { useIdentityResource } from "./resource.js";

/** A linked sign-in account, as GET /me lists it. */
export interface UserAccount {
  readonly provider: string;
  /** The account's id at the provider: what POST /account/unlink names it by (ARC-0048). */
  readonly providerUserId: string;
  readonly login: string;
  /** Milliseconds since the epoch. */
  readonly linkedAt: number;
  /** The email account only: whether it has a password. Undefined on a provider's account or from an older server. */
  readonly passwordSet?: boolean;
  /** The email account only: when its password was last set or changed, in milliseconds since the epoch, or null. */
  readonly passwordChangedAt?: number | null;
  /** The email account only: whether its password was turned off after too many failed sign-ins. */
  readonly passwordDisabled?: boolean;
}

/** The user's two-step sign-in, as GET /me gives it (ARC-0122). */
export interface UserSecondFactor {
  /** Whether an authenticator is set up and confirmed. */
  readonly authenticator: boolean;
  readonly backupCodesRemaining: number;
  /** When two-step sign-in was first turned on, in milliseconds since the epoch; absent with no authenticator. */
  readonly enabledAt?: number;
}

export interface UserResource<TPublicMetadata = Record<string, unknown>> {
  readonly id: string;
  readonly name: string;
  readonly picture: string | null;
  /** The app's public metadata, typed by the app. Undefined until GET /me has answered. */
  readonly publicMetadata: TPublicMetadata | undefined;
  /** Undefined until GET /me has answered. */
  readonly accounts: readonly UserAccount[] | undefined;
  /** Milliseconds since the epoch. Undefined until GET /me has answered. */
  readonly createdAt: number | undefined;
  /** Undefined until GET /me has answered, and from an older server that does not send it. */
  readonly secondFactor: UserSecondFactor | undefined;
  /**
   * The user's username, or null when they hold none (ARC-0138). Undefined until GET /me has answered, and from an older
   * server that does not send it.
   */
  readonly username: string | null | undefined;
}

export interface UseUserResult<TPublicMetadata = Record<string, unknown>> {
  /** Signed out: the provider's isLoaded. Signed in: true once GET /me has answered. */
  readonly isLoaded: boolean;
  /** True when the latest GET /me for this user and session ended without data. False while a load is in flight, after a success and when signed out. */
  readonly failed: boolean;
  /** Loads GET /me again. Does nothing when signed out or while a load is in flight; what is shown stays until the new answer arrives. The same function every render. */
  readonly reload: () => void;
  readonly user: UserResource<TPublicMetadata> | null;
}

interface Profile {
  readonly publicMetadata: Record<string, unknown>;
  readonly accounts: readonly UserAccount[];
  readonly createdAt: number;
  readonly secondFactor: UserSecondFactor | undefined;
  readonly username: string | null | undefined;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

// The documented body of GET /me for this user, or null. Only the fields the hook uses are read.
function parseProfile(body: unknown, userId: string): Profile | null {
  if (!isRecord(body) || !isRecord(body.user) || !Array.isArray(body.accounts)) return null;
  const { id, publicMetadata, createdAt, username } = body.user;
  if (id !== userId || !isRecord(publicMetadata) || !isNumber(createdAt)) return null;
  // The username (ARC-0138): absent from an older server; refused when present but neither text nor null.
  if (username !== undefined && username !== null && typeof username !== "string") return null;
  const accounts: UserAccount[] = [];
  for (const entry of body.accounts as unknown[]) {
    if (
      !isRecord(entry) ||
      typeof entry.provider !== "string" ||
      typeof entry.providerUserId !== "string" ||
      typeof entry.login !== "string" ||
      !isNumber(entry.linkedAt)
    ) {
      return null;
    }
    const { passwordSet, passwordChangedAt, passwordDisabled } = entry;
    // The email account's password fields (review 15 section 5): each optional, and refused when present but malformed.
    if (passwordSet !== undefined && typeof passwordSet !== "boolean") return null;
    if (passwordDisabled !== undefined && typeof passwordDisabled !== "boolean") return null;
    if (passwordChangedAt !== undefined && passwordChangedAt !== null && !isNumber(passwordChangedAt)) return null;
    accounts.push(
      Object.freeze({
        provider: entry.provider,
        providerUserId: entry.providerUserId,
        login: entry.login,
        linkedAt: entry.linkedAt,
        ...(passwordSet === undefined ? {} : { passwordSet }),
        ...(passwordChangedAt === undefined ? {} : { passwordChangedAt }),
        ...(passwordDisabled === undefined ? {} : { passwordDisabled }),
      }),
    );
  }
  // The second factor (review 16 section 10): absent from an older server; refused when present but malformed.
  let secondFactor: UserSecondFactor | undefined;
  if (body.secondFactor !== undefined) {
    const value = body.secondFactor;
    if (!isRecord(value) || typeof value.authenticator !== "boolean" || !Number.isSafeInteger(value.backupCodesRemaining) || (value.backupCodesRemaining as number) < 0) return null;
    if (value.enabledAt !== undefined && !isNumber(value.enabledAt)) return null;
    secondFactor = Object.freeze({
      authenticator: value.authenticator,
      backupCodesRemaining: value.backupCodesRemaining as number,
      ...(value.enabledAt === undefined ? {} : { enabledAt: value.enabledAt }),
    });
  }
  return { publicMetadata, accounts: Object.freeze(accounts), createdAt, secondFactor, username };
}

/** The signed-in user: `useUser<{ plan: string }>()` types publicMetadata. */
export function useUser<TPublicMetadata = Record<string, unknown>>(): UseUserResult<TPublicMetadata> {
  const { isLoaded, isSignedIn, user } = useAuthContext();
  const { value: profile, failed, reload } = useIdentityResource("/me", parseProfile);
  return useMemo((): UseUserResult<TPublicMetadata> => {
    if (!isSignedIn || user === null) return { isLoaded, failed: false, reload, user: null };
    return {
      isLoaded: profile !== undefined,
      failed,
      reload,
      user: {
        id: user.id,
        name: user.name,
        picture: user.picture,
        publicMetadata: profile?.publicMetadata as TPublicMetadata | undefined,
        accounts: profile?.accounts,
        createdAt: profile?.createdAt,
        secondFactor: profile?.secondFactor,
        username: profile?.username,
      },
    };
  }, [isLoaded, isSignedIn, user, profile, failed, reload]);
}
