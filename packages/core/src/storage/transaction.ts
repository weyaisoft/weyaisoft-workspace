// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The small transaction interface flow functions are written against (ARC-0005, ARC-0036): get, query by named
// index, insert, patch, delete, and schedule and jobPending for the sweep guards. An adapter runs one flow function
// inside one of its own transactions, so the protocol has one code path. The time comes from the transaction, never
// from Date.now(), so an adapter's clock is the one source in tests and a Convex mutation supplies its own.

import type { Doc, IndexName, MembershipDoc, OrganizationDoc, TableFields, TableName, UserDoc } from "./records.js";

/** A value an index can hold. A missing optional field sorts before every other value. */
export type IndexValue = string | number | boolean | undefined;

/**
 * Which rows an index query returns. `eq` gives the values of the first fields of the index, in order; `lt`, `lte`,
 * `gt` and `gte` bound the field after them. `after` is the `_id` of the last row of the previous page: the query
 * returns the rows that follow it in the adapter's index order, even when other rows tie with it on every index field
 * and on the creation time, so paging skips no row and repeats none (ARC-0005). `limit` bounds how many rows are
 * returned.
 */
export interface IndexRange {
  readonly eq?: readonly IndexValue[];
  readonly lt?: IndexValue;
  readonly lte?: IndexValue;
  readonly gt?: IndexValue;
  readonly gte?: IndexValue;
  readonly order?: "asc" | "desc";
  readonly limit?: number;
  readonly after?: string;
}

/** The fields of a patch. A field set to undefined is removed from the row. */
export type Patch<T extends TableName> = { [K in keyof TableFields[T]]?: TableFields[T][K] | undefined };

/**
 * The work a scheduled job runs: a call of one storage operation in a transaction of its own, or, for
 * sendEmailChallenge, the email job, which the host runs with the auth's keys and sender (auth.sendEmailChallenge),
 * never a storage operation, since it makes a code and calls the sender. Its only argument is the challenge's id.
 */
export type ScheduledJob =
  | { readonly operation: "cleanupBatch"; readonly userId: string }
  | { readonly operation: "sweepRateLimits" }
  | { readonly operation: "sweepAuthEvents" }
  | { readonly operation: "sweepSessions" }
  | { readonly operation: "sweepAuthCodes" }
  | { readonly operation: "organizationCleanupBatch"; readonly organizationId: string }
  | { readonly operation: "sweepInvitations" }
  | { readonly operation: "sweepEmailChallenges" }
  | { readonly operation: "sweepSecondFactors" }
  | { readonly operation: "sweepSignInChallenges" }
  | { readonly operation: "sendEmailChallenge"; readonly challengeId: string };

export interface Transaction extends OperationContext {
  /** The time, in milliseconds since the epoch, for the whole operation. */
  now(): number;
  /**
   * The row of `table` with that id, or null. A read by id answers a row only when the row's id is the id asked for:
   * text an adapter's own id parser would take as another spelling of the same id finds nothing, here and wherever
   * an id is read (a query's `after`, patch and delete).
   */
  get<T extends TableName>(table: T, id: string): Promise<Doc<T> | null>;
  query<T extends TableName>(table: T, index: IndexName<T>, range?: IndexRange): Promise<Doc<T>[]>;
  /**
   * Inserts a row and returns its id. Repeating the values of a unique index is refused. Every id an adapter returns
   * is at most 64 ASCII characters: a user's id is the id of its users row, and it is written into the access
   * token, so the size bound of the session cookie (REQ-0010) depends on it. The shared contract suite checks this.
   */
  insert<T extends TableName>(table: T, fields: TableFields[T]): Promise<string>;
  patch<T extends TableName>(table: T, id: string, fields: Patch<T>): Promise<void>;
  delete(table: TableName, id: string): Promise<void>;
  /** Schedules a job to run in a transaction of its own after `delayMs` and returns its id. */
  schedule(delayMs: number, job: ScheduledJob): Promise<string>;
  /** True until the job has run. A flow never asks it about its own job. */
  jobPending(jobId: string): Promise<boolean>;
}

/** A hook runs inside the operation that triggered it; an error it throws is not caught and discards the operation's writes. */
export type Hook<E> = (event: E) => void | Promise<void>;

export interface Hooks {
  readonly onUserCreated?: Hook<{ readonly user: UserDoc }>;
  readonly onUserUpdated?: Hook<{ readonly user: UserDoc }>;
  readonly onUserDeleted?: Hook<{ readonly user: UserDoc }>;
  readonly onSignIn?: Hook<{ readonly user: UserDoc; readonly sessionId: string }>;
}

/**
 * What onInvitationCreated receives (ARC-0084, review 14 section 13 ruling 1): the organisation's stored row, the role
 * key, the link itself and the id of the user it is from. Unlike the hooks above, it is not one of an operation's hooks:
 * it runs after createInvitation's operation has committed, outside storage, so the link never crosses into storage.
 * The link is a secret that grants membership: the hook must not log it.
 */
export interface InvitationCreatedEvent {
  readonly organization: OrganizationDoc;
  readonly role: string;
  readonly url: string;
  readonly invitedBy: string;
}

/** The fixed window of one rate-limit bucket. */
export interface RateLimitSetting {
  readonly limit: number;
  readonly windowSeconds: number;
}

/** The settings the flows read, passed in with the operation (names follow the configuration settings they come from). */
export interface StorageSettings {
  /** session.lifetimeSeconds */
  readonly sessionLifetimeSeconds: number;
  /** refresh.reuseGraceSeconds */
  readonly refreshReuseGraceSeconds: number;
  /** authEvents.retentionSeconds */
  readonly authEventsRetentionSeconds: number;
  /** rateLimits.sign_in_account */
  readonly signInAccountLimit: RateLimitSetting;
  /** rateLimits.session_refresh */
  readonly sessionRefreshLimit: RateLimitSetting;
  /**
   * Who is asked for a second step at sign-in (ARC-0117): secondFactor.enabled and secondFactor.required, and
   * passkeys.enabled, which makes a passkey one of the methods. Read by the one decision every first factor's sign-in
   * goes through, so a sign-in cannot skip it; an operation that signs in refuses to run without it.
   */
  readonly secondFactor: SecondFactorPolicy;
}

/** The settings the second step's decision reads (ARC-0117). */
export interface SecondFactorPolicy {
  /** secondFactor.enabled */
  readonly enabled: boolean;
  /** secondFactor.required */
  readonly required: boolean;
  /** passkeys.enabled */
  readonly passkeys: boolean;
}

/**
 * What the webhook slot receives (ARC-0064, ARC-0089): `user.updated` with the user row, the organisation events with
 * the organisation row (`organization.deleted` with the id alone, since the row is gone), and the membership events
 * with the membership row (for `organizationMembership.deleted`, as it was). Each is given after the operation's writes.
 */
export type WebhookSlotEvent =
  | { readonly type: "user.updated"; readonly user: UserDoc }
  | { readonly type: "organization.created" | "organization.updated"; readonly organization: OrganizationDoc }
  | { readonly type: "organization.deleted"; readonly organizationId: string }
  | {
      readonly type: "organizationMembership.created" | "organizationMembership.updated" | "organizationMembership.deleted";
      readonly membership: MembershipDoc;
    };

/**
 * What an operation receives besides the data: its settings, the hooks it runs and, from an adapter that sends signed
 * webhooks, the webhook slot.
 */
export interface OperationContext {
  readonly settings: StorageSettings;
  readonly hooks: Hooks;
  /**
   * Set only by an adapter that sends signed webhooks; an app never sets it and the app's hooks are unchanged by it
   * (ARC-0064). It runs exactly once in each operation that writes a user's row or that user's accounts, other than
   * the one that creates the user and the ones that delete them, which have onUserCreated and onUserDeleted: a
   * sign-in that changes the user's name, picture or email or the account's login, email or emailVerified, a
   * metadata change, ban, unban, revoke-all, link and unlink, and adding or removing a passkey (ARC-0077). It receives the event type and the user row as it is
   * after the operation's writes, and runs inside the operation like a hook: an error it throws is not caught and
   * discards the operation's writes. It is also called, in the operation that makes the change, for each organisation
   * created, updated (name, slug, image or public metadata) or deleted, and each membership added, changed in role or
   * removed (ARC-0089); deleting an organisation gives only `organization.deleted`, and deleting a user gives one
   * `organizationMembership.deleted` per membership.
   */
  readonly webhookSlot?: (event: WebhookSlotEvent) => void | Promise<void>;
}
