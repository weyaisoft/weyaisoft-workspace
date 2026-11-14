// SPDX-License-Identifier: MIT
// usePasskeys (ARC-0079, REQ-0136): the signed-in user's passkeys from GET {basePath}/passkeys, and the actions on them:
// add(name), rename(id, name), remove(id), and reverify(), which confirms the user's identity with one of their
// passkeys. While the server has passkeys off (publicConfig.passkeys false) nothing is loaded and every action resolves
// refused without a request. An action resolves once the server has answered; after a change the list loads again.
// Adding needs a recent confirmation of identity and uses it up; removing needs one and does not; without one both
// resolve reverification_required, and the caller confirms (reverify(), or a provider) and tries again.

import { useCallback, useEffect, useMemo, useRef } from "react";

import { type PasskeyActionResult, addPasskey, removePasskey, renamePasskey, reverifyWithPasskey } from "../passkeys/api.js";
import { useAuthContext } from "../provider/index.js";
import { isRecord } from "./request.js";
import { useIdentityResource } from "./resource.js";

export type { PasskeyActionResult } from "../passkeys/api.js";

/** One of the user's passkeys, as GET /passkeys lists it. Times are milliseconds since the epoch. */
export interface UserPasskey {
  readonly id: string;
  /** The name its owner gave it. */
  readonly name: string;
  readonly createdAt: number;
  /** Null until it has been used. */
  readonly lastUsedAt: number | null;
  /** True for a passkey a password manager syncs between devices; false for one on a single device. */
  readonly synced: boolean;
}

export interface UsePasskeysResult {
  /** Signed out or passkeys off: the provider's isLoaded. Signed in with passkeys on: true once GET /passkeys has answered. */
  readonly isLoaded: boolean;
  /** True when the latest GET /passkeys for this user and session ended without data. */
  readonly failed: boolean;
  /** Oldest first; empty until loaded, when signed out and when passkeys are off. */
  readonly passkeys: readonly UserPasskey[];
  /** Loads the list again. Does nothing when signed out, with passkeys off or while a load is in flight. The same function every render. */
  readonly reload: () => void;
  /** Adds a passkey with this name through the browser's prompt. On success `id` is the new passkey's. */
  readonly add: (name: string) => Promise<PasskeyActionResult>;
  readonly rename: (id: string, name: string) => Promise<PasskeyActionResult>;
  readonly remove: (id: string) => Promise<PasskeyActionResult>;
  /** Confirms the user's identity with one of their passkeys through the browser's prompt. */
  readonly reverify: () => Promise<PasskeyActionResult>;
}

const NONE: readonly UserPasskey[] = Object.freeze([]);
const OFF: PasskeyActionResult = Object.freeze({ ok: false, error: "refused" });

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

// The documented body of GET /passkeys, or null.
function parsePasskeys(body: unknown): readonly UserPasskey[] | null {
  if (!isRecord(body) || !Array.isArray(body.passkeys)) return null;
  const list: UserPasskey[] = [];
  for (const entry of body.passkeys as unknown[]) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      typeof entry.name !== "string" ||
      !isNumber(entry.createdAt) ||
      (entry.lastUsedAt !== null && !isNumber(entry.lastUsedAt)) ||
      typeof entry.synced !== "boolean"
    ) {
      return null;
    }
    list.push(Object.freeze({ id: entry.id, name: entry.name, createdAt: entry.createdAt, lastUsedAt: entry.lastUsedAt, synced: entry.synced }));
  }
  return Object.freeze(list);
}

export function usePasskeys(): UsePasskeysResult {
  const { isLoaded, isSignedIn, getToken, publicConfig } = useAuthContext();
  const enabled = publicConfig.passkeys;
  const { value: list, failed, reload, restart } = useIdentityResource("/passkeys", parsePasskeys, enabled);
  const mounted = useRef(true);
  const { basePath } = publicConfig;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Runs one change; on success the list loads again.
  const change = useCallback(
    async (run: () => Promise<PasskeyActionResult>): Promise<PasskeyActionResult> => {
      if (!enabled) return OFF;
      const result = await run();
      if (result.ok && mounted.current) restart();
      return result;
    },
    [enabled, restart],
  );

  const add = useCallback((name: string) => change(() => addPasskey(getToken, basePath, name)), [change, getToken, basePath]);
  const rename = useCallback((id: string, name: string) => change(() => renamePasskey(getToken, basePath, id, name)), [change, getToken, basePath]);
  const remove = useCallback((id: string) => change(() => removePasskey(getToken, basePath, id)), [change, getToken, basePath]);
  const reverify = useCallback(async () => (enabled ? reverifyWithPasskey(getToken, basePath) : OFF), [enabled, getToken, basePath]);

  return useMemo(
    () => ({
      isLoaded: isSignedIn && enabled ? list !== undefined : isLoaded,
      failed,
      passkeys: list ?? NONE,
      reload,
      add,
      rename,
      remove,
      reverify,
    }),
    [isLoaded, isSignedIn, enabled, list, failed, reload, add, rename, remove, reverify],
  );
}
