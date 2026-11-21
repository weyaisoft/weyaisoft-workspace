/** The UI's calls to the app's own server. */
import { useCallback, useEffect, useState } from "react";
import type { WriteResult } from "../server/types";

export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`/api/${path}`);
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `${response.status}`);
  return body;
}

export async function postJson(path: string, body: unknown): Promise<WriteResult> {
  const response = await fetch(`/api/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = (await response.json()) as WriteResult & { error?: string };
  if (result.error) return { saved: false, problems: [result.error], warnings: [], file: "", install: false };
  return result;
}

/** Data from one endpoint, with a way to read it again after a change. */
export function useApi<T>(path: string | null): { data: T | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (path === null) return;
    let live = true;
    getJson<T>(path)
      .then((value) => {
        if (!live) return;
        setData(value);
        setError(null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [path, round]);
  const reload = useCallback(() => setRound((r) => r + 1), []);
  return { data, error, reload };
}
