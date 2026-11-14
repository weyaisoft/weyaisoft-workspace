// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// How the hooks call the self-service routes (ARC-0018, REQ-0027). Each request gets its token from getToken() for
// itself and drops it when the call ends: the token is never put in state, a ref, a variable that outlives the call,
// storage or a log. Requests are same-origin and never cached, as the provider sends its own.

import type { GetTokenOptions } from "../provider/index.js";

export type GetToken = (options?: GetTokenOptions) => Promise<string | null>;

/** A response's status and its parsed JSON body (undefined when the body is not JSON). */
export interface Answer {
  readonly status: number;
  readonly body: unknown;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

async function attempt(getToken: GetToken, url: string, method: string, json: string | undefined, options?: GetTokenOptions, signal?: AbortSignal): Promise<Answer | null> {
  const token = await getToken(options);
  if (token === null) return null;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (json !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(url, { method, headers, body: json, credentials: "same-origin", cache: "no-store", ...(signal === undefined ? {} : { signal }) });
  return { status: response.status, body: await readBody(response) };
}

/**
 * One request with a Bearer token. A 401 gets one more attempt with a token from getToken({ force: true }); the answer
 * to that attempt is returned whatever it is. Null means nobody is signed in: getToken gave no token. A network
 * failure rejects, and so does a request whose `signal` is aborted.
 */
export async function authedRequest(getToken: GetToken, url: string, method: "GET" | "POST", json?: string, signal?: AbortSignal): Promise<Answer | null> {
  const first = await attempt(getToken, url, method, json, undefined, signal);
  if (first === null || first.status !== 401) return first;
  return attempt(getToken, url, method, json, { force: true }, signal);
}
