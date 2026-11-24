"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";

import { ApiError } from "@/lib/api/client";
import { type ApiProblem, toProblem } from "./api-problem";
import { useSamplePreview } from "./sample-preview";

export type QueryState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; data: T; isSample: boolean }
  | { status: "error"; problem: ApiProblem };

export type Query<T> = QueryState<T> & { reload: () => void };

type Outcome<T> = { ok: true; data: T } | { ok: false; error: unknown };

/**
 * Minimal data-fetching hook for the teacher workspace.
 *
 * - `key`: cache identity; `null` disables the query (e.g. waiting for a dependency).
 * - `options.sample`: shown ONLY when the endpoint answers 501 and sample preview is switched on.
 *   Results then carry `isSample: true` so the UI can label them.
 */
export function useApiQuery<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  options: { sample?: T } = {},
): Query<T> {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<{ key: string; outcome: Outcome<T> } | null>(null);
  const [preview] = useSamplePreview();
  const requestKey = key === null ? null : `${key}#${nonce}`;

  const run = useEffectEvent((forKey: string) => {
    fetcher().then(
      (data) => setResult({ key: forKey, outcome: { ok: true, data } }),
      (error: unknown) => setResult({ key: forKey, outcome: { ok: false, error } }),
    );
  });

  useEffect(() => {
    if (requestKey !== null) run(requestKey);
  }, [requestKey]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  if (requestKey === null) return { status: "idle", reload };
  if (result?.key !== requestKey) return { status: "loading", reload };

  const { outcome } = result;
  if (outcome.ok) return { status: "success", data: outcome.data, isSample: false, reload };
  if (
    preview &&
    options.sample !== undefined &&
    outcome.error instanceof ApiError &&
    outcome.error.isNotImplemented
  ) {
    return { status: "success", data: options.sample, isSample: true, reload };
  }
  return { status: "error", problem: toProblem(outcome.error), reload };
}
