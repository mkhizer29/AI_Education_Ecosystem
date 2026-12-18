"use client";

import { useCallback, useEffect, useState } from "react";

import { api, unwrap } from "@/lib/api/client";
import type { PaperMarking } from "@/lib/api/types";

import { toApiError } from "../lib/use-api-query";

/**
 * Marking of a submitted attempt (E06). Loads the latest marking when the attempt is submitted
 * (a 404 just means it hasn't been marked yet) and marks it on request.
 */
export function usePaperMarking(sessionId: string | null, studentId: string, submitted: boolean) {
  const [marking, setMarking] = useState<PaperMarking | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId || !submitted) return;
    let cancelled = false;
    void (async () => {
      try {
        const latest = await unwrap(
          api.GET("/api/v1/papers/sessions/{session_id}/marking", {
            params: { path: { session_id: sessionId }, query: { student_id: studentId } },
          }),
        );
        if (!cancelled) setMarking(latest);
      } catch {
        // Not marked yet.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId, studentId, submitted]);

  const mark = useCallback(async () => {
    if (!sessionId) return;
    setPending(true);
    setError(null);
    try {
      setMarking(
        await unwrap(
          api.POST("/api/v1/papers/sessions/{session_id}/marking", {
            params: { path: { session_id: sessionId } },
            body: { student_id: studentId },
          }),
        ),
      );
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setPending(false);
    }
  }, [sessionId, studentId]);

  // A different attempt starts unmarked.
  const current = marking && marking.session_id === sessionId ? marking : null;
  return { marking: current, pending, error, mark };
}

export type PaperMarkingController = ReturnType<typeof usePaperMarking>;
