"use client";

import { useEffect, useEffectEvent, useState } from "react";

import type { TranscriptView, TranscriptViewMode } from "@/lib/api/types";
import { type ApiProblem, toProblem } from "../lib/api-problem";
import { generateTranscriptView, getTranscriptView } from "../lib/teacher-api";
import { shouldPollView, VIEW_POLL_INTERVAL_MS } from "./transcript-view-state";

type Loaded = { key: string; data: TranscriptView } | { key: string; problem: ApiProblem };
type Action = { key: string; pending: boolean; problem?: ApiProblem };

/**
 * One transcript display mode for one recording.
 *
 * - Reads `GET …/transcript/views/{mode}`: stored data only, so it is cheap and never spends AI quota.
 * - `generate()` is the only thing that can start an AI conversion (one explicit click; cached after).
 * - While the backend reports `generating`, it re-reads every few seconds without flashing a skeleton.
 */
export function useTranscriptView(recordingId: string, mode: TranscriptViewMode, enabled: boolean) {
  const key = `${recordingId}:${mode}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [nonce, setNonce] = useState(0);

  const fetchView = useEffectEvent((forKey: string, isCancelled: () => boolean) => {
    getTranscriptView(recordingId, mode).then(
      (data) => {
        if (!isCancelled()) setLoaded({ key: forKey, data });
      },
      (error: unknown) => {
        if (!isCancelled()) setLoaded({ key: forKey, problem: toProblem(error) });
      },
    );
  });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchView(key, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [enabled, key, nonce]);

  const current = loaded && loaded.key === key ? loaded : null;
  const data = current && "data" in current ? current.data : null;
  const polling = shouldPollView(data?.status);

  useEffect(() => {
    if (!polling) return;
    const timer = setTimeout(() => setNonce((n) => n + 1), VIEW_POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [polling, data]);

  const currentAction = action && action.key === key ? action : null;

  async function generate() {
    if (mode === "original") return;
    const forKey = key;
    setAction({ key: forKey, pending: true });
    try {
      const view = await generateTranscriptView(recordingId, mode);
      setLoaded({ key: forKey, data: view });
      setAction(null);
    } catch (error) {
      setAction({ key: forKey, pending: false, problem: toProblem(error) });
    }
  }

  return {
    status: !enabled ? ("idle" as const) : !current ? ("loading" as const) : data ? ("success" as const) : ("error" as const),
    data,
    problem: current && "problem" in current ? current.problem : null,
    reload: () => setNonce((n) => n + 1),
    generate,
    generating: currentAction?.pending ?? false,
    generateProblem: currentAction?.problem ?? null,
  };
}
