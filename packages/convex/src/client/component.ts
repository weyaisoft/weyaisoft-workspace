// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0005 ARC-0013 ARC-0015 IMP-0040
// What the app-side modules share about the component (ARC-0015): its API type, the options registerRoutes and
// createAuthApi take, the five storage settings read from the config, the hooks turned into function handles, and a
// binding of one Convex ctx to the component. Every call through a binding carries hashes, ids, generations, request
// data, settings and hook handles; no secret, key, token, cookie value or raw address is ever an argument (REQ-0051).
//
// The server API's operations are built here and nowhere else, so createAuthApi and the storage adapter share them.
// The operations that take verified refresh candidates are not: they live only in storage-adapter.ts (ARC-0015
// condition 2).

import {
  createFunctionHandle,
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from "convex/server";
import type { AuthApiStorage, AuthConfig } from "@evo-auth/core";
import type { Hooks, OrganizationActor, OrganizationPolicy, StorageSettings, UsernameChanger } from "@evo-auth/core/storage";
import type { ComponentApi } from "../component/_generated/component.js";
import { requireValidatedConfig } from "./validated.js";

/** The installed component as the app sees it: `components.evoauth`. */
export type EvoAuthComponent = ComponentApi;

type AnyMutation = FunctionReference<"mutation", "public" | "internal">;
type AnyAction = FunctionReference<"action", "public" | "internal">;
type AnyQuery = FunctionReference<"query", "public" | "internal">;

/**
 * The hooks, each a reference to one of the app's own mutations (internal.auth.onSignIn, for one). The component calls
 * each through a function handle inside its own mutation, so a hook shares the transaction and a hook that throws
 * discards every write of it (ARC-0013). onUserCreated, onUserUpdated and onUserDeleted receive { user }, onSignIn
 * receives { user, sessionId }; `user` is the stored user row. A handle is made from the reference inside the running
 * function, because Convex makes handles only there.
 */
export interface HookReferences {
  readonly onUserCreated?: AnyMutation;
  readonly onUserUpdated?: AnyMutation;
  readonly onUserDeleted?: AnyMutation;
  readonly onSignIn?: AnyMutation;
  /**
   * A reference to one of the app's actions, unlike the hooks above: it receives { organization, role, url, invitedBy }
   * once an invitation's mutation has committed, run by registerRoutes' HTTP action with ctx.runAction, so it can call a
   * mail service directly; `organization` is the stored organisation row. The link never reaches the component. An
   * error it throws is logged as invitation.hook_failed and the invitation and its answer stand. The server API does
   * not run it: its createInvitation returns the link to its caller. The link grants membership: do not log it.
   */
  readonly onInvitationCreated?: AnyAction;
}

/** The third argument of registerRoutes and the second of createAuthApi. */
export interface EvoAuthOptions {
  /** The object validateConfig returned. */
  readonly config: AuthConfig;
  readonly hooks?: HookReferences;
}

/** The hooks as the component's functions take them: function handle strings. */
type HookHandles = { readonly [K in keyof Hooks]?: string };

/** The hooks the component's mutations run, as function handles. */
const OPERATION_HOOK_NAMES = Object.freeze(["onUserCreated", "onUserUpdated", "onUserDeleted", "onSignIn"] as const satisfies readonly (keyof Hooks)[]);
const HOOK_NAMES = Object.freeze([...OPERATION_HOOK_NAMES, "onInvitationCreated"] as const satisfies readonly (keyof HookReferences)[]);
const HOOK_NAME_SET: ReadonlySet<PropertyKey> = new Set(HOOK_NAMES);
const OPTION_KEYS: ReadonlySet<PropertyKey> = new Set(["config", "hooks"]);

function isFunctionReference(value: unknown): boolean {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return false;
  try {
    return typeof getFunctionName(value as AnyMutation) === "string";
  } catch {
    return false;
  }
}

function readHooks(hooks: unknown, caller: string): HookReferences {
  if (hooks === undefined) return Object.freeze({});
  if (hooks === null || typeof hooks !== "object") throw new TypeError(`${caller}: options.hooks must be an object of function references`);
  const read: { -readonly [K in keyof HookReferences]?: HookReferences[K] } = {};
  for (const key of Reflect.ownKeys(hooks)) {
    if (!HOOK_NAME_SET.has(key)) {
      throw new TypeError(`${caller}: options.hooks may hold only ${HOOK_NAMES.join(", ")}; ${String(key)} is not one of them`);
    }
    const name = key as keyof HookReferences;
    const reference: unknown = (hooks as Record<string, unknown>)[name];
    if (reference === undefined) continue;
    if (!isFunctionReference(reference)) {
      const kind = name === "onInvitationCreated" ? "actions" : "mutations";
      throw new TypeError(`${caller}: options.hooks.${name} must be a reference to one of the app's ${kind}, such as internal.auth.${name}`);
    }
    (read as Record<string, unknown>)[name] = reference;
  }
  return Object.freeze(read);
}

/**
 * Reads the options object once: an object holding config and, optionally, hooks and the caller's own `extraKeys`
 * (registerRoutes' emailJob), and nothing else. The config must be the object validateConfig returned. The caller reads
 * its own keys.
 */
export function readOptions(
  options: unknown,
  caller: string,
  extraKeys: readonly string[] = [],
): { readonly config: AuthConfig; readonly hooks: HookReferences } {
  if (options === null || typeof options !== "object") throw new TypeError(`${caller}: options must be { config, hooks }`);
  const allowed = ["config", "hooks", ...extraKeys];
  for (const key of Reflect.ownKeys(options)) {
    if (!OPTION_KEYS.has(key) && !extraKeys.includes(key as string)) {
      const names = `${allowed.slice(0, -1).join(", ")} and ${allowed[allowed.length - 1] as string}`;
      throw new TypeError(`${caller}: options may hold only ${names}; ${String(key)} is not one of them`);
    }
  }
  const { config, hooks } = options as { readonly config?: unknown; readonly hooks?: unknown };
  requireValidatedConfig(config);
  return { config, hooks: readHooks(hooks, caller) };
}

/** The settings the component's flows read from a validated config, each from the setting its StorageSettings doc names. */
export function storageSettings(config: AuthConfig): StorageSettings {
  const { sign_in_account: signIn, session_refresh: refresh } = config.rateLimits;
  return Object.freeze({
    sessionLifetimeSeconds: config.session.lifetimeSeconds,
    refreshReuseGraceSeconds: config.refresh.reuseGraceSeconds,
    authEventsRetentionSeconds: config.authEvents.retentionSeconds,
    signInAccountLimit: Object.freeze({ limit: signIn.limit, windowSeconds: signIn.windowSeconds }),
    sessionRefreshLimit: Object.freeze({ limit: refresh.limit, windowSeconds: refresh.windowSeconds }),
    secondFactor: Object.freeze({ enabled: config.secondFactor.enabled, required: config.secondFactor.required, passkeys: config.passkeys.enabled }),
  });
}

/** Refuses anything that is not an installed component reference, such as a missing `components.evoauth`. */
export function requireComponent(component: unknown, caller: string, position: string): void {
  if (component === null || (typeof component !== "object" && typeof component !== "function")) {
    throw new TypeError(`${caller}: the ${position} argument must be components.evoauth`);
  }
}

/**
 * What a binding needs from a Convex ctx. Every function's ctx has runQuery; runMutation exists in a mutation, an
 * action and an HTTP action, not in a query.
 */
export interface ComponentCtx {
  runQuery(query: AnyQuery, args: Record<string, unknown>): Promise<unknown>;
  runMutation?(mutation: AnyMutation, args: Record<string, unknown>): Promise<unknown>;
}

/** One ctx bound to the component, with the settings and hooks every mutation receives. */
export interface Binding {
  query<Q extends AnyQuery>(query: Q, args: FunctionArgs<Q>): Promise<FunctionReturnType<Q>>;
  /** The storage settings the binding sends with each mutation, for the one query that reads them (readSignInChallenge). */
  readonly settings: StorageSettings;
  /** Runs a component mutation with the settings and hook handles added. `operation` names it in a refusal. */
  mutate<M extends AnyMutation>(operation: string, mutation: M, args: Omit<FunctionArgs<M>, "settings" | "hooks">): Promise<FunctionReturnType<M>>;
}

async function hookHandles(hooks: HookReferences): Promise<HookHandles> {
  const made: Partial<Record<keyof Hooks, string>> = {};
  for (const name of OPERATION_HOOK_NAMES) {
    const reference = hooks[name];
    if (reference !== undefined) made[name] = await createFunctionHandle(reference);
  }
  return made;
}

/**
 * Binds `ctx` to the component. The hook handles are made on the first mutation through the binding and reused for the
 * rest of it. A mutation asked of a ctx with no runMutation (a query's) is refused with a TypeError naming the
 * operation, before anything is sent. Nothing a component function returns or throws is changed or caught here.
 */
export function bindComponent(ctx: ComponentCtx, settings: StorageSettings, hooks: HookReferences, caller: string): Binding {
  if (ctx === null || typeof ctx !== "object" || typeof ctx.runQuery !== "function") {
    throw new TypeError(`${caller}: ctx must be the ctx of a Convex query, mutation, action or HTTP action`);
  }
  let handles: Promise<HookHandles> | undefined;
  return Object.freeze({
    query: <Q extends AnyQuery>(query: Q, args: FunctionArgs<Q>) => ctx.runQuery(query, args) as Promise<FunctionReturnType<Q>>,
    settings,
    async mutate<M extends AnyMutation>(operation: string, mutation: M, args: Omit<FunctionArgs<M>, "settings" | "hooks">) {
      if (typeof ctx.runMutation !== "function") {
        throw new TypeError(`${caller}: ${operation} writes, so it needs the ctx of a mutation, an action or an HTTP action; a query's ctx cannot run it`);
      }
      handles ??= hookHandles(hooks);
      return (await ctx.runMutation(mutation, { settings, hooks: await handles, ...args })) as FunctionReturnType<M>;
    },
  });
}

/** An organisation actor copied member by member, so nothing else rides along. */
export function plainActor(actor: OrganizationActor): OrganizationActor {
  return actor.kind === "app" ? { kind: "app" } : { kind: actor.kind, userId: actor.userId };
}

/** The policy as a component function's validator takes it: plain, writable lists. */
type PlainPolicy = {
  roles: Record<string, string[]>;
  creatorRole: string;
  creation: "anyone" | "admins";
  adminUserIds: string[];
  createLimit: { limit: number; windowSeconds: number };
};

/** An organisation policy copied member by member: the roles' permission lists, the creation rule and the bucket. */
export function plainPolicy(policy: OrganizationPolicy): PlainPolicy {
  const roles: Record<string, string[]> = {};
  for (const key of Object.keys(policy.roles)) roles[key] = [...(policy.roles[key] ?? [])];
  return {
    roles,
    creatorRole: policy.creatorRole,
    creation: policy.creation,
    adminUserIds: [...policy.adminUserIds],
    createLimit: { limit: policy.createLimit.limit, windowSeconds: policy.createLimit.windowSeconds },
  };
}

/**
 * The server API's storage operations over a binding: exactly the AuthApiStorage names, each calling the component
 * function of the same name and returning its outcome unchanged. `emailJob` makes the handle of the app's email job
 * action, which removeSecondFactor needs when it is to queue its notice (email.sender set); without it that call is
 * refused with a TypeError before anything is written.
 */
/** A username changer as the component's validator takes it: its own members only, copied from what was given. */
export function plainChanger(changer: UsernameChanger): UsernameChanger {
  return "sessionId" in changer ? { sessionId: changer.sessionId, maxAgeSeconds: changer.maxAgeSeconds } : { userId: changer.userId, actorUserId: changer.actorUserId };
}

export function serverOperations(component: EvoAuthComponent, binding: Binding, emailJob?: () => Promise<string>): AuthApiStorage {
  const { mutations, queries } = component;
  const noticeJob = async (notify: boolean): Promise<string | null> => {
    if (notify !== true) return null;
    if (emailJob === undefined) {
      throw new TypeError(
        "createAuthApi: removeSecondFactor queues a notice while email.sender is set, so it needs the app's email job: give createAuthApi emailJob, such as internal.auth.emailJob",
      );
    }
    return emailJob();
  };
  return Object.freeze({
    getUser: (userId) => binding.query(queries.getUser, { userId }),
    listUsers: (cursor, limit) => binding.query(queries.listUsers, { cursor, limit }),
    banUser: (userId) => binding.mutate("banUser", mutations.banUser, { userId }),
    unbanUser: (userId) => binding.mutate("unbanUser", mutations.unbanUser, { userId }),
    revokeSession: (sessionId, reason) => binding.mutate("revokeSession", mutations.revokeSession, { sessionId, reason }),
    revokeAllSessions: (userId) => binding.mutate("revokeAllSessions", mutations.revokeAllSessions, { userId }),
    setPublicMetadata: (userId, metadata) => binding.mutate("setPublicMetadata", mutations.setPublicMetadata, { userId, metadata }),
    setPrivateMetadata: (userId, metadata) => binding.mutate("setPrivateMetadata", mutations.setPrivateMetadata, { userId, metadata }),
    deleteUserStart: (userId) => binding.mutate("deleteUserStart", mutations.deleteUserStart, { userId }),
    removeSecondFactor: async (remover, notify) =>
      binding.mutate("removeSecondFactor", mutations.removeSecondFactor, {
        remover: "sessionId" in remover ? { sessionId: remover.sessionId, maxAgeSeconds: remover.maxAgeSeconds } : { userId: remover.userId, actorUserId: remover.actorUserId },
        emailJob: await noticeJob(notify),
      }),
    changeUsername: (changer, username) => binding.mutate("changeUsername", mutations.changeUsername, { changer: plainChanger(changer), username }),
    createOrganization: (actor, createdBy, input, policy) =>
      binding.mutate("createOrganization", mutations.createOrganization, {
        actor: plainActor(actor),
        createdBy,
        input: { name: input.name, slug: input.slug, imageUrl: input.imageUrl },
        policy: plainPolicy(policy),
      }),
    getOrganization: (actor, organizationId, policy) =>
      binding.query(queries.getOrganization, { actor: plainActor(actor), organizationId, policy: plainPolicy(policy) }),
    listOrganizations: (cursor, limit) => binding.query(queries.listOrganizations, { cursor, limit }),
    updateOrganization: (actor, organizationId, changes, policy) =>
      binding.mutate("updateOrganization", mutations.updateOrganization, {
        actor: plainActor(actor),
        organizationId,
        changes: {
          ...(changes.name === undefined ? {} : { name: changes.name }),
          ...(changes.slug === undefined ? {} : { slug: changes.slug }),
          ...(changes.imageUrl === undefined ? {} : { imageUrl: changes.imageUrl }),
        },
        policy: plainPolicy(policy),
      }),
    deleteOrganization: (actor, organizationId, policy) =>
      binding.mutate("deleteOrganization", mutations.deleteOrganization, { actor: plainActor(actor), organizationId, policy: plainPolicy(policy) }),
    addMember: (actor, organizationId, userId, role, policy) =>
      binding.mutate("addMember", mutations.addMember, { actor: plainActor(actor), organizationId, userId, role, policy: plainPolicy(policy) }),
    setMemberRole: (actor, organizationId, userId, role, policy) =>
      binding.mutate("setMemberRole", mutations.setMemberRole, { actor: plainActor(actor), organizationId, userId, role, policy: plainPolicy(policy) }),
    removeMember: (actor, organizationId, userId, policy) =>
      binding.mutate("removeMember", mutations.removeMember, { actor: plainActor(actor), organizationId, userId, policy: plainPolicy(policy) }),
    listMembers: (actor, organizationId, cursor, policy) =>
      binding.query(queries.listMembers, { actor: plainActor(actor), organizationId, cursor, policy: plainPolicy(policy) }),
    setOrganizationPublicMetadata: (organizationId, metadata) =>
      binding.mutate("setOrganizationPublicMetadata", mutations.setOrganizationPublicMetadata, { organizationId, metadata }),
    setOrganizationPrivateMetadata: (organizationId, metadata) =>
      binding.mutate("setOrganizationPrivateMetadata", mutations.setOrganizationPrivateMetadata, { organizationId, metadata }),
    createInvitation: (actor, input, policy) =>
      binding.mutate("createInvitation", mutations.createInvitation, {
        actor: plainActor(actor),
        input: {
          organizationId: input.organizationId,
          role: input.role,
          expiresInSeconds: input.expiresInSeconds,
          invitedBy: input.invitedBy,
          tokenHash: input.tokenHash,
        },
        policy: plainPolicy(policy),
      }),
    revokeInvitation: (actor, organizationId, invitationId, policy) =>
      binding.mutate("revokeInvitation", mutations.revokeInvitation, { actor: plainActor(actor), organizationId, invitationId, policy: plainPolicy(policy) }),
  } satisfies AuthApiStorage);
}
