"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";

import { ApiError } from "@/lib/api/client";

export type QueryState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; data: T }
  | { status: "error"; error: ApiError };

type Settled<T> = Extract<QueryState<T>, { status: "success" | "error" }>;

/** Normalise anything thrown by a fetch into the shared `ApiError` type. */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  return new ApiError(0, "internal_error", err instanceof Error ? err.message : String(err));
}

/**
 * Minimal read hook for the typed API client.
 *
 * `key` identifies the request; pass `null` to skip it (e.g. while a parent request is
 * still loading). When the key changes the state goes back to `loading` and the stale
 * response is ignored. `reload()` repeats the current request.
 */
export function useApiQuery<T>(
  key: string | null,
  fetcher: () => Promise<T>,
): QueryState<T> & { reload: () => void } {
  const [token, setToken] = useState(0);
  const [settled, setSettled] = useState<{ key: string; token: number; state: Settled<T> } | null>(
    null,
  );
  const runFetcher = useEffectEvent(fetcher);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    runFetcher().then(
      (data) => {
        if (!cancelled) setSettled({ key, token, state: { status: "success", data } });
      },
      (err: unknown) => {
        if (!cancelled) setSettled({ key, token, state: { status: "error", error: toApiError(err) } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, token]);

  const reload = useCallback(() => setToken((t) => t + 1), []);

  let state: QueryState<T>;
  if (key === null) state = { status: "idle" };
  else if (settled && settled.key === key && settled.token === token) state = settled.state;
  else state = { status: "loading" };

  return { ...state, reload };
}
