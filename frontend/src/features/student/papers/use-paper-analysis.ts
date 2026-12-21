"use client";

import { useCallback, useEffect, useState } from "react";

import { api, unwrap } from "@/lib/api/client";
import type { ConfirmedLine, PaperAnalysis, PaperHint, PaperHintPreferences } from "@/lib/api/types";

import { toApiError } from "../lib/use-api-query";

/**
 * Step-aware checking of a question's working (E03) and the hints that follow it (E04). Keeps
 * the latest analysis per question and every hint shown, loaded once with the session, and runs
 * new checks on demand: the typed answer box, a submitted ink snapshot, or the student's
 * confirmed reading of their handwriting. A check that finds a wrong step may come back with a
 * gentle hint (unless hints are muted or snoozed); the student can ask for the next one.
 */
export function usePaperAnalysis(sessionId: string | null, studentId: string) {
  const [latest, setLatest] = useState<Record<string, PaperAnalysis>>({});
  const [hints, setHints] = useState<PaperHint[]>([]);
  const [prefs, setPrefs] = useState<PaperHintPreferences | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    const query = { params: { path: { session_id: sessionId }, query: { student_id: studentId } } };
    void (async () => {
      // Past checks and hints are a convenience: the student can always check again.
      const [analyses, shown, preferences] = await Promise.allSettled([
        unwrap(api.GET("/api/v1/papers/sessions/{session_id}/analyses", query)),
        unwrap(api.GET("/api/v1/papers/sessions/{session_id}/hints", query)),
        unwrap(api.GET("/api/v1/papers/sessions/{session_id}/hint-preferences", query)),
      ]);
      if (cancelled) return;
      if (analyses.status === "fulfilled") {
        const byQuestion: Record<string, PaperAnalysis> = {};
        for (const analysis of analyses.value.analyses ?? []) byQuestion[analysis.paper_question_id] = analysis;
        setLatest(byQuestion);
      }
      if (shown.status === "fulfilled" && Array.isArray(shown.value.hints)) setHints(shown.value.hints);
      if (preferences.status === "fulfilled" && typeof preferences.value.muted === "boolean") setPrefs(preferences.value);
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId, studentId]);

  const fail = (paperQuestionId: string, err: unknown) =>
    setErrors((prev) => ({ ...prev, [paperQuestionId]: toApiError(err).message }));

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
        const offered = analysis.hint;
        if (offered) setHints((prev) => [...prev, offered]);
        return analysis;
      } catch (err) {
        fail(paperQuestionId, err);
        return null;
      } finally {
        setPending(null);
      }
    },
    [sessionId, studentId],
  );

  const askHint = async (analysis: PaperAnalysis, alternative: boolean) => {
    if (!sessionId) return;
    const id = analysis.paper_question_id;
    setPending(id);
    setErrors((prev) => ({ ...prev, [id]: "" }));
    try {
      const hint = await unwrap(
        api.POST("/api/v1/papers/sessions/{session_id}/hints", {
          params: { path: { session_id: sessionId } },
          body: { student_id: studentId, analysis_id: analysis.analysis_id, alternative },
        }),
      );
      setHints((prev) => [...prev, hint]);
    } catch (err) {
      fail(id, err);
    } finally {
      setPending(null);
    }
  };

  const updatePrefs = async (change: { muted?: boolean; snooze_minutes?: number }) => {
    if (!sessionId) return;
    try {
      const next = await unwrap(
        api.PUT("/api/v1/papers/sessions/{session_id}/hint-preferences", {
          params: { path: { session_id: sessionId } },
          body: { student_id: studentId, ...change },
        }),
      );
      setPrefs(next);
    } catch {
      // The toggle simply stays as it was; checking and asking for hints still work.
    }
  };

  return {
    latest,
    pending,
    errors,
    prefs,
    /** Hints shown for one analysis, oldest first. */
    hintsFor: (analysisId: string) => hints.filter((h) => h.analysis_id === analysisId),
    checkTyped: (paperQuestionId: string) => run(paperQuestionId, { source: "typed" }),
    checkHandwriting: (paperQuestionId: string, snapshotId: string, confirmed?: ConfirmedLine[]) =>
      run(paperQuestionId, {
        source: "handwriting",
        snapshot_id: snapshotId,
        ...(confirmed ? { confirmed_lines: confirmed } : {}),
      }),
    nextHint: (analysis: PaperAnalysis) => askHint(analysis, false),
    explainDifferently: (analysis: PaperAnalysis) => askHint(analysis, true),
    setMuted: (muted: boolean) => updatePrefs({ muted }),
    snooze: (minutes: number) => updatePrefs({ snooze_minutes: minutes }),
  };
}

export type PaperAnalysisController = ReturnType<typeof usePaperAnalysis>;
