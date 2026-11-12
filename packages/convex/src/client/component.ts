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
import type { Hooks, StorageSettings } from "@evo-auth/core/storage";
import type { ComponentApi } from "../component/_generated/component.js";

/** The installed component as the app sees it: `components.evoauth`. */
export type EvoAuthComponent = ComponentApi;

type AnyMutation = FunctionReference<"mutation", "public" | "internal">;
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
}

/** The third argument of registerRoutes and the second of createAuthApi. */
export interface EvoAuthOptions {
  /** The object validateConfig returned. */
  readonly config: AuthConfig;
  readonly hooks?: HookReferences;
}

/** The hooks as the component's functions take them: function handle strings. */
type HookHandles = { readonly [K in keyof Hooks]?: string };

const HOOK_NAMES = Object.freeze(["onUserCreated", "onUserUpdated", "onUserDeleted", "onSignIn"] as const satisfies readonly (keyof Hooks)[]);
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
  const read: Partial<Record<keyof Hooks, AnyMutation>> = {};
  for (const key of Reflect.ownKeys(hooks)) {
    if (!HOOK_NAME_SET.has(key)) {
      throw new TypeError(`${caller}: options.hooks may hold only ${HOOK_NAMES.join(", ")}; ${String(key)} is not one of them`);
    }
    const name = key as keyof Hooks;
    const reference: unknown = (hooks as Record<string, unknown>)[name];
    if (reference === undefined) continue;
    if (!isFunctionReference(reference)) {
      throw new TypeError(`${caller}: options.hooks.${name} must be a reference to one of the app's mutations, such as internal.auth.${name}`);
    }
    read[name] = reference as AnyMutation;
  }
  return Object.freeze(read);
}

/** Reads the options object once: an object holding config and, optionally, hooks, and nothing else. */
export function readOptions(options: unknown, caller: string): { readonly config: AuthConfig; readonly hooks: HookReferences } {
  if (options === null || typeof options !== "object") throw new TypeError(`${caller}: options must be { config, hooks }`);
  for (const key of Reflect.ownKeys(options)) {
    if (!OPTION_KEYS.has(key)) throw new TypeError(`${caller}: options may hold only config and hooks; ${String(key)} is not one of them`);
  }
  const { config, hooks } = options as { readonly config?: unknown; readonly hooks?: unknown };
  return { config: config as AuthConfig, hooks: readHooks(hooks, caller) };
}

/**
 * The five settings the component's flows read, each from the setting its StorageSettings doc names. The values are
 * read once; one that is not a whole number is refused naming the setting, because the config did not come from
 * validateConfig.
 */
export function storageSettings(config: AuthConfig, caller: string): StorageSettings {
  if (config === null || typeof config !== "object") throw new TypeError(`${caller}: options.config must be the object validateConfig returned`);
  const whole = (value: unknown, setting: string): number => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      throw new TypeError(`${caller}: config.${setting} must be a whole number; pass the object validateConfig returned`);
    }
    return value;
  };
  const signIn = config.rateLimits?.sign_in_account;
  const refresh = config.rateLimits?.session_refresh;
  return Object.freeze({
    sessionLifetimeSeconds: whole(config.session?.lifetimeSeconds, "session.lifetimeSeconds"),
    refreshReuseGraceSeconds: whole(config.refresh?.reuseGraceSeconds, "refresh.reuseGraceSeconds"),
    authEventsRetentionSeconds: whole(config.authEvents?.retentionSeconds, "authEvents.retentionSeconds"),
    signInAccountLimit: Object.freeze({
      limit: whole(signIn?.limit, "rateLimits.sign_in_account.limit"),
      windowSeconds: whole(signIn?.windowSeconds, "rateLimits.sign_in_account.windowSeconds"),
    }),
    sessionRefreshLimit: Object.freeze({
      limit: whole(refresh?.limit, "rateLimits.session_refresh.limit"),
      windowSeconds: whole(refresh?.windowSeconds, "rateLimits.session_refresh.windowSeconds"),
    }),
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
  /** Runs a component mutation with the settings and hook handles added. `operation` names it in a refusal. */
  mutate<M extends AnyMutation>(operation: string, mutation: M, args: Omit<FunctionArgs<M>, "settings" | "hooks">): Promise<FunctionReturnType<M>>;
}

async function hookHandles(hooks: HookReferences): Promise<HookHandles> {
  const made: Partial<Record<keyof Hooks, string>> = {};
  for (const name of HOOK_NAMES) {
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
    async mutate<M extends AnyMutation>(operation: string, mutation: M, args: Omit<FunctionArgs<M>, "settings" | "hooks">) {
      if (typeof ctx.runMutation !== "function") {
        throw new TypeError(`${caller}: ${operation} writes, so it needs the ctx of a mutation, an action or an HTTP action; a query's ctx cannot run it`);
      }
      handles ??= hookHandles(hooks);
      return (await ctx.runMutation(mutation, { settings, hooks: await handles, ...args })) as FunctionReturnType<M>;
    },
  });
}

/**
 * The server API's storage operations over a binding: exactly the nine AuthApiStorage names, each calling the component
 * function of the same name and returning its outcome unchanged.
 */
export function serverOperations(component: EvoAuthComponent, binding: Binding): AuthApiStorage {
  const { mutations, queries } = component;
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
  } satisfies AuthApiStorage);
}
