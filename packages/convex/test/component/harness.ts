// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0026 REQ-0051 TST-0014
// The storage contract's adapter over the component (TST-0014). Each adapter is a fresh convex-test deployment with
// transaction limits on: the test app installs the component as evoauth, and every storage operation calls the
// component function of the same name with this adapter's settings and hook handles. The internal jobs are called the
// way an operator would; convex-test does not enforce visibility, which schema.test.ts checks on the functions
// themselves.
//
// What the harness adds, and why:
// - The clock is the test's fake Date, which convex-test reads for each function's time.
// - Jobs. convex-test fires a scheduled function from a setTimeout it registers while the scheduling mutation runs.
//   The harness holds those timers back, so a job runs only when a test calls jobs.runNext, as the contract expects;
//   every other setTimeout passes through. jobs.list reads the component's committed _scheduled_functions rows after
//   each call.
// - transact runs its body as a component mutation. Convex refuses setTimeout inside a mutation; the contract's body
//   waits on one to let other operations queue, so the harness gives that body the test's own setTimeout.
// - Errors cross a Convex function boundary as new Error objects carrying the same message. When a body or a hook
//   threw, and the operation's error carries that message, the caller gets the object that was thrown.

import { convexTest } from "convex-test";
import { createFunctionHandle } from "convex/server";
import { vi } from "vitest";
import type { Hooks, StorageSettings, TableName, Transaction } from "@evo-auth/core/storage";
import {
  DEFAULT_CLOCK_START,
  defaultStorageSettings,
  type StorageContractAdapter,
  type StorageContractOptions,
} from "@evo-auth/core/testing";
import componentSchema from "../../src/component/schema.js";
import { mutationTransaction, type HookHandles } from "../../src/component/transaction.js";
import { internal } from "./app/_generated/api.js";
import appSchema from "./app/schema.js";
import { hookError, useHooks } from "./bridge.js";

/** The component's modules, plus the test-only reads under a name no component file has. */
const componentModules = {
  ...import.meta.glob("../../src/component/**/*.ts"),
  "../../src/component/testOnlyReads.ts": () => import("./component-reads.js"),
};
const appModules = import.meta.glob("./app/**/*.ts");

/** A row of the component's _scheduled_functions table. */
export interface JobRow {
  readonly _id: string;
  readonly _creationTime: number;
  readonly name: string;
  readonly args: readonly Record<string, unknown>[];
  readonly scheduledTime: number;
  readonly state: { readonly kind: string };
}

/** A pending job as jobs.list shows it. */
export interface PendingJobView {
  readonly id: string;
  readonly runAt: number;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

interface HeldTimer {
  readonly fire: () => void;
  readonly dueAt: number;
  readonly order: number;
  fired: boolean;
}

// oxlint-disable-next-line typescript/no-explicit-any
type Any = any;

export interface ComponentAdapter extends StorageContractAdapter {
  readonly jobs: { list(): readonly PendingJobView[]; runNext(): Promise<PendingJobView | null> };
  /** The convex-test deployment. */
  readonly t: Any;
  /** The component's function references. */
  readonly component: Any;
  /** Every argument object the adapter passed to a component function, in order. */
  readonly sentArguments: readonly Record<string, unknown>[];
  /** The settings and hook handles every mutation receives. */
  context(): Promise<{ settings: StorageSettings; hooks: HookHandles }>;
  /** Runs `work` the way the adapter runs an operation: hooks, held timers and job list kept current. */
  call<R>(work: () => Promise<R>): Promise<R>;
  /** Runs `fn` as a component mutation with the raw Convex context. */
  inComponent<R>(fn: (ctx: Any) => Promise<R>): Promise<R>;
  /** Every row of the component's _scheduled_functions table, oldest first. */
  jobRows(): Promise<JobRow[]>;
  /** Fires the earliest held timer and returns at once, before that job's mutation has necessarily run. */
  fireNextJob(): { readonly done: Promise<void> } | null;
  /** The committed rows of a component table in insertion order. */
  dump<T extends TableName>(table: T): Promise<Record<string, unknown>[]>;
}

// ---- held timers ----

const realSetTimeout = globalThis.setTimeout;
let holder: Harness | null = null;
let timerOrder = 0;

function isSchedulerTimer(callback: unknown): boolean {
  return typeof callback === "function" && String(callback).includes("timerFired");
}

function heldSetTimeout(callback: unknown, ms?: number, ...rest: unknown[]): unknown {
  if (isSchedulerTimer(callback)) {
    if (holder === null) throw new Error("harness: a job was scheduled with no adapter active");
    holder.hold(callback as () => void, ms ?? 0);
    return 0;
  }
  return (realSetTimeout as Any)(callback, ms, ...rest);
}

function activate(harness: Harness): void {
  holder = harness;
}

let installed = false;
function installTimerHold(): void {
  if (installed) return;
  installed = true;
  (globalThis as Any).setTimeout = heldSetTimeout;
}

// ---- the adapter ----

function withoutUndefined(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== undefined));
}

function plainCandidates(candidates: readonly { generation: number; nonceHash: string }[]): { generation: number; nonceHash: string }[] {
  return candidates.map(({ generation, nonceHash }) => ({ generation, nonceHash }));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class Harness {
  readonly t: Any;
  readonly component: Any;
  readonly sentArguments: Record<string, unknown>[] = [];
  private readonly settings: StorageSettings;
  private readonly hooks: Hooks;
  private handles: Promise<HookHandles> | null = null;
  private emailJob: Promise<string> | null = null;
  private readonly timers: HeldTimer[] = [];
  private pending: PendingJobView[] = [];

  constructor(options: StorageContractOptions) {
    installTimerHold();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DEFAULT_CLOCK_START);
    this.settings = Object.freeze({ ...defaultStorageSettings(), ...options.settings });
    this.hooks = Object.freeze({ ...options.hooks });
    this.t = convexTest({ schema: appSchema, modules: appModules, transactionLimits: true });
    this.component = this.t.registerComponent("evoauth", componentSchema, componentModules);
    activate(this);
  }

  hold(fire: () => void, ms: number): void {
    this.timers.push({ fire, dueAt: Date.now() + ms, order: timerOrder++, fired: false });
  }

  /** The hook handles, made on first use with a query, which commits nothing and so leaves the clock alone. */
  private hookHandles(): Promise<HookHandles> {
    this.handles ??= this.t.query(async () => {
      const made: Record<string, string> = {};
      for (const name of ["onUserCreated", "onUserUpdated", "onUserDeleted", "onSignIn"] as const) {
        if (this.hooks[name] !== undefined) made[name] = await createFunctionHandle(internal.hooks[name] as Any);
      }
      return made;
    }) as Promise<HookHandles>;
    return this.handles;
  }

  /** The handle of the test app's email job action, which startEmailChallenge schedules; made as the hook handles are. */
  emailJobHandle(): Promise<string> {
    this.emailJob ??= this.t.query(async () => createFunctionHandle(internal.emails.job as Any)) as Promise<string>;
    return this.emailJob;
  }

  async context(): Promise<{ settings: StorageSettings; hooks: HookHandles }> {
    return { settings: this.settings, hooks: await this.hookHandles() };
  }

  async call<R>(work: () => Promise<R>): Promise<R> {
    activate(this);
    useHooks(this.hooks);
    try {
      return await work();
    } catch (error) {
      const thrown = hookError();
      if (thrown !== null && messageOf(error).includes(messageOf(thrown.error))) throw thrown.error;
      throw error;
    } finally {
      await this.refreshJobs();
    }
  }

  private async mutate(name: string, args: Record<string, unknown>): Promise<Any> {
    return this.call(async () => {
      const full = withoutUndefined({ ...(await this.context()), ...args });
      this.sentArguments.push(full);
      const [module, fn] = name.split(".") as [string, string];
      return this.t.mutation(this.component[module][fn], full);
    });
  }

  private async read(name: string, args: Record<string, unknown>): Promise<Any> {
    return this.call(async () => {
      const full = withoutUndefined(args);
      this.sentArguments.push(full);
      return this.t.query(this.component.queries[name], full);
    });
  }

  /**
   * Runs `fn` as a component mutation. The body's own return value is handed back, not Convex's serialized copy,
   * which reorders object keys; the mutation still commits or rolls back as Convex decides.
   */
  inComponent<R>(fn: (ctx: Any) => Promise<R>): Promise<R> {
    let thrown: { error: unknown } | null = null;
    let result: R | undefined;
    return this.t
      .runInComponent("evoauth", async (ctx: Any) => {
        // Only inside this body: Convex refuses timers in a mutation, and the contract's body waits on one.
        (globalThis as Any).setTimeout = realSetTimeout;
        try {
          result = await fn(ctx);
          return null;
        } catch (error) {
          thrown = { error };
          throw error;
        }
      })
      .then(
        () => result as R,
        (error: unknown) => {
          throw thrown === null ? error : (thrown as { error: unknown }).error;
        },
      );
  }

  transact<R>(fn: (tx: Transaction) => Promise<R>): Promise<R> {
    return this.call(async () => {
      const { settings, hooks } = await this.context();
      return this.inComponent((ctx) => fn(mutationTransaction(ctx, settings, hooks)));
    });
  }

  async jobRows(): Promise<JobRow[]> {
    const rows = (await this.t.query(this.component.testOnlyReads.jobs, {})) as JobRow[];
    return [...rows].sort((a, b) => a._creationTime - b._creationTime);
  }

  private async refreshJobs(): Promise<void> {
    this.pending = (await this.jobRows())
      .filter((row) => row.state.kind === "pending")
      .sort((a, b) => a.scheduledTime - b.scheduledTime || a._creationTime - b._creationTime)
      .map((row) => ({ id: row._id, runAt: row.scheduledTime, name: row.name, args: (row.args[0] ?? {}) as Record<string, unknown> }));
  }

  list(): readonly PendingJobView[] {
    return this.pending;
  }

  private heldInOrder(): HeldTimer[] {
    return this.timers.filter((timer) => !timer.fired).sort((a, b) => a.dueAt - b.dueAt || a.order - b.order);
  }

  /**
   * Fires the earliest held timer and returns at once with the promise of that job's run, reading nothing first, so a
   * test may call it while it holds the deployment's transaction slot. For cases where no scheduling mutation has
   * rolled back, so the earliest held timer is the earliest pending job's.
   */
  fireNextJob(): { readonly done: Promise<void> } | null {
    activate(this);
    const timer = this.heldInOrder()[0];
    if (timer === undefined) return null;
    timer.fired = true;
    timer.fire();
    return { done: this.t.finishInProgressScheduledFunctions() };
  }

  /** Fires held timers, earliest due first, until the earliest pending job has run. */
  async runNext(): Promise<PendingJobView | null> {
    return this.call(async () => {
      await this.refreshJobs();
      const target = this.pending[0];
      if (target === undefined) return null;
      for (const timer of this.heldInOrder()) {
        timer.fired = true;
        timer.fire();
        // The timer of a job whose scheduling mutation rolled back finds no row and does nothing.
        await this.t.finishInProgressScheduledFunctions();
        const row = (await this.jobRows()).find((job) => job._id === target.id);
        if (row?.state.kind !== "pending") return target;
      }
      throw new Error("harness: no held timer runs the earliest pending job");
    });
  }

  async dump<T extends TableName>(table: T): Promise<Record<string, unknown>[]> {
    return (await this.t.query(this.component.testOnlyReads.rows, { table })) as Record<string, unknown>[];
  }

  adapter(): ComponentAdapter {
    const m = (name: string) => (args: Record<string, unknown>) => this.mutate(name, args);
    const q = (name: string) => (args: Record<string, unknown>) => this.read(name, args);
    const clock = {
      now: () => Date.now(),
      set: (ms: number) => vi.setSystemTime(ms),
      advance: (ms: number) => vi.setSystemTime(Date.now() + ms),
    };
    const adapter: ComponentAdapter = {
      t: this.t,
      component: this.component,
      sentArguments: this.sentArguments,
      clock,
      jobs: { list: () => this.list(), runNext: () => this.runNext() },
      transact: (fn) => this.transact(fn),
      context: () => this.context(),
      call: (work) => this.call(work),
      inComponent: (fn) => this.inComponent(fn),
      jobRows: () => this.jobRows(),
      fireNextJob: () => this.fireNextJob(),
      dump: (table) => this.dump(table),
      completeSignIn: (profile, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending) =>
        m("mutations.completeSignIn")({
          profile: { ...profile },
          accountSubject,
          userAgent,
          replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plainCandidates(replaced.candidates) },
          newSessionId,
          newNonceHash,
          pending: pending === undefined || pending === null ? null : { ...pending },
        }),
      exchangeRefresh: (sessionId, candidates, newNonceHash) =>
        m("mutations.exchangeRefresh")({ sessionId, candidates: plainCandidates(candidates), newNonceHash }),
      signOut: (sessionId, candidates) => m("mutations.signOut")({ sessionId, candidates: plainCandidates(candidates) }),
      reverifyStart: (sessionId, candidates) => m("mutations.reverifyStart")({ sessionId, candidates: plainCandidates(candidates) }),
      revokeSession: (sessionId, reason, actorUserId) => m("mutations.revokeSession")({ sessionId, reason, actorUserId }),
      revokeAllSessions: (userId, actorUserId) => m("mutations.revokeAllSessions")({ userId, actorUserId }),
      reverify: (sessionId, account) => m("mutations.reverify")({ sessionId, account: { ...account } }),
      linkAccount: (sessionId, profile, maxAgeSeconds) => m("mutations.linkAccount")({ sessionId, profile: { ...profile }, maxAgeSeconds }),
      unlinkAccount: (userId, account, sessionId) => m("mutations.unlinkAccount")({ userId, account: { ...account }, sessionId }),
      banUser: (userId, actorUserId) => m("mutations.banUser")({ userId, actorUserId }),
      unbanUser: (userId, actorUserId) => m("mutations.unbanUser")({ userId, actorUserId }),
      setPublicMetadata: (userId, metadata) => m("mutations.setPublicMetadata")({ userId, metadata }),
      setPrivateMetadata: (userId, metadata) => m("mutations.setPrivateMetadata")({ userId, metadata }),
      deleteUserStart: (userId, actorUserId) => m("mutations.deleteUserStart")({ userId, actorUserId }),
      cleanupBatch: (userId) => m("jobs.cleanupBatch")({ userId }),
      sweepRateLimits: () => m("jobs.sweepRateLimits")({}),
      sweepAuthEvents: () => m("jobs.sweepAuthEvents")({}),
      sweepSessions: () => m("jobs.sweepSessions")({}),
      sweepAuthCodes: () => m("jobs.sweepAuthCodes")({}),
      issueAuthCode: (sessionId, candidates, grant) =>
        m("mutations.issueAuthCode")({ sessionId, candidates: plainCandidates(candidates), grant: { ...grant } }),
      redeemAuthCode: (codeHash) => m("mutations.redeemAuthCode")({ codeHash }),
      hitRateLimit: (key, limit, windowSeconds, peek) => m("mutations.hitRateLimit")({ key, limit, windowSeconds, peek }),
      recordEvent: (event) => m("mutations.recordEvent")({ event: { ...event } }),
      getUser: (userId) => q("getUser")({ userId }),
      listUsers: (cursor, limit) => q("listUsers")({ cursor, limit }),
      getSelf: (sessionId) => q("getSelf")({ sessionId }),
      listSessions: (sessionId) => q("listSessions")({ sessionId }),
      checkSession: (sessionId) => q("checkSession")({ sessionId }),
      adminListUsers: ({ search, banned, cursor }) => q("adminListUsers")({ search, banned, cursor }),
      adminGetUser: (userId) => q("adminGetUser")({ userId }),
      adminListSessions: (userId) => q("adminListSessions")({ userId }),
      adminListEvents: ({ userId, cursor }) => q("adminListEvents")({ userId, cursor }),
      listPasskeys: (userId) => q("listPasskeys")({ userId }),
      getPasskeyByCredentialHash: (credentialIdHash) => q("getPasskeyByCredentialHash")({ credentialIdHash }),
      addPasskey: (sessionId, registration, maxAgeSeconds) =>
        m("mutations.addPasskey")({ sessionId, registration: { ...registration, transports: [...registration.transports] }, maxAgeSeconds }),
      verifyPasskeySignUp: (proof, userHandle) => m("mutations.verifyPasskeySignUp")({ proof: { ...proof }, userHandle }),
      readPasskeySignUp: (challengeId, binding) => q("readPasskeySignUp")({ challengeId, binding }),
      completePasskeySignUp: (challengeId, binding, emailLower, registration, userAgent, replaced, newSessionId, newNonceHash) =>
        m("mutations.completePasskeySignUp")({
          challengeId,
          binding,
          emailLower,
          registration: { ...registration, transports: [...registration.transports] },
          userAgent,
          replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plainCandidates(replaced.candidates) },
          newSessionId,
          newNonceHash,
        }),
      passkeySignIn: (assertion, userAgent, replaced, newSessionId, newNonceHash) =>
        m("mutations.passkeySignIn")({
          assertion: { ...assertion },
          userAgent,
          replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plainCandidates(replaced.candidates) },
          newSessionId,
          newNonceHash,
        }),
      renamePasskey: (userId, passkeyId, name) => m("mutations.renamePasskey")({ userId, passkeyId, name }),
      removePasskey: (remover, passkeyId) => m("mutations.removePasskey")({ remover: { ...remover }, passkeyId }),
      reverifyWithPasskey: (sessionId, assertion) => m("mutations.reverifyWithPasskey")({ sessionId, assertion: { ...assertion } }),
      createOrganization: (actor, createdBy, input, policy) =>
        m("mutations.createOrganization")({ actor: plain(actor), createdBy, input: plain(input), policy: plain(policy) }),
      getOrganization: (actor, organizationId, policy) => q("getOrganization")({ actor: plain(actor), organizationId, policy: plain(policy) }),
      listOrganizations: (cursor, limit) => q("listOrganizations")({ cursor, limit }),
      updateOrganization: (actor, organizationId, changes, policy) =>
        m("mutations.updateOrganization")({ actor: plain(actor), organizationId, changes: plain(changes), policy: plain(policy) }),
      deleteOrganization: (actor, organizationId, policy) => m("mutations.deleteOrganization")({ actor: plain(actor), organizationId, policy: plain(policy) }),
      addMember: (actor, organizationId, userId, role, policy) =>
        m("mutations.addMember")({ actor: plain(actor), organizationId, userId, role, policy: plain(policy) }),
      setMemberRole: (actor, organizationId, userId, role, policy) =>
        m("mutations.setMemberRole")({ actor: plain(actor), organizationId, userId, role, policy: plain(policy) }),
      removeMember: (actor, organizationId, userId, policy) => m("mutations.removeMember")({ actor: plain(actor), organizationId, userId, policy: plain(policy) }),
      leaveOrganization: (userId, organizationId, policy) => m("mutations.leaveOrganization")({ userId, organizationId, policy: plain(policy) }),
      listMembers: (actor, organizationId, cursor, policy) => q("listMembers")({ actor: plain(actor), organizationId, cursor, policy: plain(policy) }),
      listMyOrganizations: (userId, policy) => q("listMyOrganizations")({ userId, policy: plain(policy) }),
      getMembership: (organizationId, userId, policy) => q("getMembership")({ organizationId, userId, policy: plain(policy) }),
      setActiveOrganization: (sessionId, organizationId) => m("mutations.setActiveOrganization")({ sessionId, organizationId }),
      setOrganizationPublicMetadata: (organizationId, metadata) => m("mutations.setOrganizationPublicMetadata")({ organizationId, metadata }),
      setOrganizationPrivateMetadata: (organizationId, metadata) => m("mutations.setOrganizationPrivateMetadata")({ organizationId, metadata }),
      adminListOrganizations: (cursor) => q("adminListOrganizations")({ cursor }),
      organizationCleanupBatch: (organizationId) => m("jobs.organizationCleanupBatch")({ organizationId }),
      createInvitation: (actor, input, policy) => m("mutations.createInvitation")({ actor: plain(actor), input: plain(input), policy: plain(policy) }),
      revokeInvitation: (actor, organizationId, invitationId, policy) =>
        m("mutations.revokeInvitation")({ actor: plain(actor), organizationId, invitationId, policy: plain(policy) }),
      listInvitations: (actor, organizationId, policy) => q("listInvitations")({ actor: plain(actor), organizationId, policy: plain(policy) }),
      previewInvitation: (tokenHash, policy) => q("previewInvitation")({ tokenHash, policy: plain(policy) }),
      acceptInvitation: (userId, tokenHash, policy) => m("mutations.acceptInvitation")({ userId, tokenHash, policy: plain(policy) }),
      sweepInvitations: () => m("jobs.sweepInvitations")({}),
      startEmailChallenge: async (input) => m("mutations.startEmailChallenge")({ input: plain(input), emailJob: await this.emailJobHandle() }),
      claimEmailChallenge: (challengeId, signUp, codeHash, linkHash, requiredCodeHash) =>
        m("mutations.claimEmailChallenge")({ challengeId, signUp, codeHash, linkHash, requiredCodeHash }),
      completeEmailSignIn: (proof, signUp, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending, usernames) =>
        m("mutations.completeEmailSignIn")({
          proof: plain(proof),
          signUp,
          accountSubject,
          userAgent,
          replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plainCandidates(replaced.candidates) },
          newSessionId,
          newNonceHash,
          pending: pending === undefined || pending === null ? null : { ...pending },
          ...(usernames === undefined ? {} : { usernames }),
        }),
      sweepEmailChallenges: () => m("jobs.sweepEmailChallenges")({}),
      startAddEmail: async (sessionId, emailLower, binding, maxAgeSeconds) =>
        m("mutations.startAddEmail")({ sessionId, emailLower, binding, maxAgeSeconds, emailJob: await this.emailJobHandle() }),
      readPassword: (emailLower) => q("readPassword")({ emailLower }),
      recordPasswordFailure: async (buckets, password) =>
        m("mutations.recordPasswordFailure")({
          buckets: buckets.map(({ key, limit, windowSeconds }) => ({ key, limit, windowSeconds })),
          password: password === null ? null : { accountId: password.accountId, verifiedHash: password.verifiedHash },
          emailJob: await this.emailJobHandle(),
        }),
      checkResetCode: (proof, spend) => m("mutations.checkResetCode")({ proof: plain(proof), spend }),
      passwordSignIn: (accountId, verifiedHash, rehash, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending) =>
        m("mutations.passwordSignIn")({
          accountId,
          verifiedHash,
          rehash,
          accountSubject,
          userAgent,
          replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plainCandidates(replaced.candidates) },
          newSessionId,
          newNonceHash,
          pending: pending === undefined || pending === null ? null : { ...pending },
        }),
      completePasswordReset: (proof, hash, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending) =>
        m("mutations.completePasswordReset")({
          proof: plain(proof),
          hash,
          accountSubject,
          userAgent,
          replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plainCandidates(replaced.candidates) },
          newSessionId,
          newNonceHash,
          pending: pending === undefined || pending === null ? null : { ...pending },
        }),
      changePassword: (sessionId, hash, maxAgeSeconds) => m("mutations.changePassword")({ sessionId, hash, maxAgeSeconds }),
      completeAddEmail: (proof, sessionId) => m("mutations.completeAddEmail")({ proof: plain(proof), sessionId }),
      startReverifyCode: async (sessionId, emailLower, binding) =>
        m("mutations.startReverifyCode")({ sessionId, emailLower, binding, emailJob: await this.emailJobHandle() }),
      reverifyWithPassword: (sessionId, accountId, verifiedHash) => m("mutations.reverifyWithPassword")({ sessionId, accountId, verifiedHash }),
      reverifyWithCode: (proof, sessionId) => m("mutations.reverifyWithCode")({ proof: plain(proof), sessionId }),
      setDisplayName: (userId, displayName) => m("mutations.setDisplayName")({ userId, displayName }),
      readUsernameSignIn: (username) => q("readUsernameSignIn")({ username }),
      changeUsername: (sessionId, username, maxAgeSeconds) => m("mutations.changeUsername")({ sessionId, username, maxAgeSeconds }),
      readSecondFactor: (userId) => q("readSecondFactor")({ userId }),
      startSecondFactor: (starter, secretSealed) => m("mutations.startSecondFactor")({ starter: plain(starter), secretSealed }),
      confirmSecondFactor: async (userId, matchedSealed, currentSealed, step, backupCodes, notify) =>
        m("mutations.confirmSecondFactor")({
          userId,
          matchedSealed,
          currentSealed,
          step,
          backupCodes: backupCodes === null ? null : [...backupCodes],
          emailJob: notify ? await this.emailJobHandle() : null,
        }),
      acceptTotpStep: (userId, matchedSealed, step, reseal) => m("mutations.acceptTotpStep")({ userId, matchedSealed, step, reseal: reseal === null ? null : plain(reseal) }),
      consumeBackupCode: async (userId, matchedSealedCode, notify, reseal) =>
        m("mutations.consumeBackupCode")({
          userId,
          matchedSealedCode,
          emailJob: notify ? await this.emailJobHandle() : null,
          reseal: reseal === null ? null : plain(reseal),
        }),
      resealSecondFactor: (userId, kind, expected, next) => m("mutations.resealSecondFactor")({ userId, kind, expected: plain(expected), next: plain(next) }),
      readSecondFactorPage: (after, limit) => q("readSecondFactorPage")({ after, limit }),
      reverifyWithSecondFactor: async (sessionId, proof, notify) =>
        m("mutations.reverifyWithSecondFactor")({ sessionId, proof: plain(proof), emailJob: notify ? await this.emailJobHandle() : null }),
      regenerateBackupCodes: async (sessionId, hashes, maxAgeSeconds, notify) =>
        m("mutations.regenerateBackupCodes")({ sessionId, hashes: [...hashes], maxAgeSeconds, emailJob: notify ? await this.emailJobHandle() : null }),
      removeSecondFactor: async (remover, notify) =>
        m("mutations.removeSecondFactor")({ remover: plain(remover), emailJob: notify ? await this.emailJobHandle() : null }),
      sweepSecondFactors: () => m("jobs.sweepSecondFactors")({}),
      readSignInChallenge: (challengeId, bindingHash) => q("readSignInChallenge")({ settings: this.settings, challengeId, bindingHash }),
      completeSignInChallenge: async (challengeId, bindingHash, proof, failureBuckets, userAgent, replaced, newSessionId, newNonceHash) =>
        m("mutations.completeSignInChallenge")({
          challengeId,
          bindingHash,
          proof: JSON.parse(JSON.stringify(proof)),
          failureBuckets: failureBuckets.map(({ key, limit, windowSeconds }) => ({ key, limit, windowSeconds })),
          userAgent,
          replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plainCandidates(replaced.candidates) },
          newSessionId,
          newNonceHash,
          emailJob: (proof.method === "backup_code" || proof.method === "set_up") && proof.notify ? await this.emailJobHandle() : null,
        }),
      cancelSignInChallenge: (challengeId, bindingHash) => m("mutations.cancelSignInChallenge")({ challengeId, bindingHash }),
      sweepSignInChallenges: () => m("jobs.sweepSignInChallenges")({}),
    };
    return adapter;
  }
}

/** A JSON copy of an argument, so a frozen or readonly value reaches convex-test as plain data. */
function plain<T>(value: T): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

/** A fresh component deployment as a storage contract adapter. */
export function createComponentAdapter(options: StorageContractOptions = {}): ComponentAdapter {
  return new Harness(options).adapter();
}
