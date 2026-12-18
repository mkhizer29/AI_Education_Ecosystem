"use client";

import { useCallback, useEffect, useState } from "react";

import { api, unwrap } from "@/lib/api/client";
import type { ConfirmedLine, PaperAnalysis } from "@/lib/api/types";

import { toApiError } from "../lib/use-api-query";

/**
 * Step-aware checking of a question's working (E03). Keeps the latest analysis per question,
 * loaded once with the session, and runs new ones on demand: the typed answer box, a submitted
 * ink snapshot, or the student's confirmed reading of their handwriting.
 */
export function usePaperAnalysis(sessionId: string | null, studentId: string) {
  const [latest, setLatest] = useState<Record<string, PaperAnalysis>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void (async () => {
      try {
        const list = await unwrap(
          api.GET("/api/v1/papers/sessions/{session_id}/analyses", {
            params: { path: { session_id: sessionId }, query: { student_id: studentId } },
          }),
        );
        if (cancelled) return;
        const byQuestion: Record<string, PaperAnalysis> = {};
        for (const analysis of list.analyses) byQuestion[analysis.paper_question_id] = analysis;
        setLatest(byQuestion);
      } catch {
        // Past analyses are a convenience: the student can always check again.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId, studentId]);

  const run = useCallback(
    async (
      paperQuestionId: string,
      body: { source: "typed" } | { source: "handwriting"; snapshot_id: string; confirmed_lines?: ConfirmedLine[] },
    ) => {
      if (!sessionId) return null;
      setPending(paperQuestionId);
      setErrors((prev) => ({ ...prev, [paperQuestionId]: "" }));
      try {
        const analysis = await unwrap(
          api.POST("/api/v1/papers/sessions/{session_id}/analyses", {
            params: { path: { session_id: sessionId } },
            body: { student_id: studentId, paper_question_id: paperQuestionId, ...body },
          }),
        );
        setLatest((prev) => ({ ...prev, [paperQuestionId]: analysis }));
        return analysis;
      } catch (err) {
        setErrors((prev) => ({ ...prev, [paperQuestionId]: toApiError(err).message }));
        return null;
      } finally {
        setPending(null);
      }
    },
    [sessionId, studentId],
  );

  return {
    latest,
    pending,
    errors,
    checkTyped: (paperQuestionId: string) => run(paperQuestionId, { source: "typed" }),
    checkHandwriting: (paperQuestionId: string, snapshotId: string, confirmed?: ConfirmedLine[]) =>
      run(paperQuestionId, {
        source: "handwriting",
        snapshot_id: snapshotId,
        ...(confirmed ? { confirmed_lines: confirmed } : {}),
      }),
  };
}

export type PaperAnalysisController = ReturnType<typeof usePaperAnalysis>;
