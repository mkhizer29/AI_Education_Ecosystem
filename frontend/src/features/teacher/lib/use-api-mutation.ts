"use client";

import { useCallback, useState } from "react";

import { type ApiProblem, toProblem } from "./api-problem";

export type MutationState<T> =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "success"; data: T }
  | { status: "error"; problem: ApiProblem };

/** Runs a write call from an event handler. Never substitutes sample data. */
export function useApiMutation<TArgs extends unknown[], T>(fn: (...args: TArgs) => Promise<T>) {
  const [state, setState] = useState<MutationState<T>>({ status: "idle" });

  const run = useCallback(
    async (...args: TArgs): Promise<MutationState<T>> => {
      setState({ status: "pending" });
      let next: MutationState<T>;
      try {
        next = { status: "success", data: await fn(...args) };
      } catch (error) {
        next = { status: "error", problem: toProblem(error) };
      }
      setState(next);
      return next;
    },
    [fn],
  );

  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, run, reset };
}
