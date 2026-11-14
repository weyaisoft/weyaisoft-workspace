// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// useSessions (ARC-0018): the user's live sessions from GET {basePath}/sessions, revoke(id) over
// POST {basePath}/sessions/revoke and revokeAll() over POST {basePath}/sessions/revoke-all.

import { useCallback, useEffect, useMemo, useRef } from "react";

import { useAuthContext } from "../provider/index.js";
import { authedRequest, isRecord } from "./request.js";
import { useIdentityResource } from "./resource.js";

/** One live session, as GET /sessions lists it. Times are milliseconds since the epoch. */
export interface SessionEntry {
  readonly id: string;
  readonly createdAt: number;
  readonly lastActiveAt: number;
  readonly expiresAt: number;
  /** Display text only, cut by the server to 256 characters. */
  readonly userAgent: string;
  /** True for the session this tab holds. */
  readonly current: boolean;
}

export interface UseSessionsResult {
  /** Signed out: the provider's isLoaded. Signed in: true once GET /sessions has answered. */
  readonly isLoaded: boolean;
  /** True when the latest GET /sessions for this user and session ended without data. False while a load is in flight, after a success and when signed out. */
  readonly failed: boolean;
  /** Newest first; empty until loaded and when signed out. */
  readonly sessions: readonly SessionEntry[];
  /** True when the server says the list may be incomplete. */
  readonly truncated: boolean;
  /** Loads the list again. Does nothing when signed out or while a load is in flight; the list shown stays until the new answer arrives. The same function every render. */
  readonly reload: () => void;
  /**
   * Revokes one of the user's own sessions. Resolves once the server answered 200 and, for another session, the list is
   * being loaded again. Any other answer rejects with a RevokeError and changes nothing. Revoking this tab's own session
   * also asks the provider for a token, which the server now refuses, so the provider signs this tab out.
   */
  readonly revoke: (id: string) => Promise<void>;
  /**
   * Ends every session of the user, this tab's included. Resolves once the server answered 200; the provider is then
   * asked for a token, which the server now refuses, so the provider signs this tab out and tells the other tabs. Any
   * other answer rejects with a RevokeError and changes nothing.
   */
  readonly revokeAll: () => Promise<void>;
}

/** What revoke and revokeAll reject with when the server did not answer 200: the HTTP status (0 when no answer came) and the server's error code. */
export class RevokeError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`revoke: the server answered ${status} ${code}, so the session was not revoked`);
    this.name = "RevokeError";
    this.status = status;
    this.code = code;
  }
}

interface SessionList {
  readonly sessions: readonly SessionEntry[];
  readonly truncated: boolean;
}

const NONE: readonly SessionEntry[] = Object.freeze([]);

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

// The documented body of GET /sessions, or null.
function parseSessions(body: unknown): SessionList | null {
  if (!isRecord(body) || !Array.isArray(body.sessions) || typeof body.truncated !== "boolean") return null;
  const sessions: SessionEntry[] = [];
  for (const entry of body.sessions as unknown[]) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      !isNumber(entry.createdAt) ||
      !isNumber(entry.lastActiveAt) ||
      !isNumber(entry.expiresAt) ||
      typeof entry.userAgent !== "string" ||
      typeof entry.current !== "boolean"
    ) {
      return null;
    }
    sessions.push(
      Object.freeze({
        id: entry.id,
        createdAt: entry.createdAt,
        lastActiveAt: entry.lastActiveAt,
        expiresAt: entry.expiresAt,
        userAgent: entry.userAgent,
        current: entry.current,
      }),
    );
  }
  return { sessions: Object.freeze(sessions), truncated: body.truncated };
}

// The error code of a refusal body, {"error": code}.
function errorCode(body: unknown): string {
  return isRecord(body) && typeof body.error === "string" ? body.error : "unknown";
}

export function useSessions(): UseSessionsResult {
  const { isLoaded, isSignedIn, sessionId, getToken, publicConfig } = useAuthContext();
  const { value: list, failed, reload, restart } = useIdentityResource("/sessions", parseSessions);
  const mounted = useRef(true);
  const { basePath } = publicConfig;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const revoke = useCallback(
    async (id: string): Promise<void> => {
      let answer;
      try {
        answer = await authedRequest(getToken, `${basePath}/sessions/revoke`, "POST", JSON.stringify({ sessionId: id }));
      } catch {
        throw new RevokeError(0, "unreachable");
      }
      if (answer === null) throw new RevokeError(401, "unauthenticated");
      if (answer.status !== 200) throw new RevokeError(answer.status, errorCode(answer.body));
      if (id === sessionId) {
        // The server has ended this tab's session and cleared its cookies: a refresh now gets a 401, which signs the tab out.
        await getToken({ force: true }).catch(() => null);
        return;
      }
      if (mounted.current) restart();
    },
    [getToken, basePath, sessionId, restart],
  );

  const revokeAll = useCallback(async (): Promise<void> => {
    let answer;
    try {
      answer = await authedRequest(getToken, `${basePath}/sessions/revoke-all`, "POST");
    } catch {
      throw new RevokeError(0, "unreachable");
    }
    if (answer === null) throw new RevokeError(401, "unauthenticated");
    if (answer.status !== 200) throw new RevokeError(answer.status, errorCode(answer.body));
    // Every session has ended and the cookies are cleared: this refresh gets a 401, which signs the tab out.
    await getToken({ force: true }).catch(() => null);
  }, [getToken, basePath]);

  return useMemo(
    () => ({
      isLoaded: isSignedIn ? list !== undefined : isLoaded,
      failed,
      sessions: list?.sessions ?? NONE,
      truncated: list?.truncated ?? false,
      reload,
      revoke,
      revokeAll,
    }),
    [isLoaded, isSignedIn, list, failed, reload, revoke, revokeAll],
  );
}
