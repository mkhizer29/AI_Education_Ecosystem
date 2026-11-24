"use client";

/**
 * Client for Kabeer's practice engine (P13 checking, P14 hints, P15 attempts), through the
 * shared typed API client. The server's `Attempt` is the source of truth; this browser only
 * remembers which attempt ID belongs to (student, question, assignment) so a refresh resumes it.
 * No verdicts or hints are ever produced here.
 */
import { useEffect, useRef, useState } from "react";

import { api, ApiError, unwrap } from "@/lib/api/client";
import type { Annotation, Attempt, AttemptStep, Hint, StepCheckResult } from "@/lib/api/types";

import { toApiError } from "../lib/use-api-query";

export type AttemptState =
  | { status: "loading" }
  | { status: "none" } // no attempt yet: the student starts one deliberately
  | { status: "starting" }
  | { status: "ready"; attempt: Attempt }
  | { status: "failed"; error: ApiError };

export function attemptStorageKey(studentId: string, questionId: string, assignmentId: string | null) {
  return `aiee.practice-attempt:${studentId}:${questionId}:${assignmentId ?? "-"}`;
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // storage unavailable: the attempt still works until the page closes
  }
}

const isConflict = (e: ApiError) => e.status === 409 || e.code === "conflict";

export function usePracticeAttempt({
  studentId,
  questionId,
  assignmentId = null,
}: {
  studentId: string;
  questionId: string;
  assignmentId?: string | null;
}) {
  const key = attemptStorageKey(studentId, questionId, assignmentId);
  const [state, setState] = useState<AttemptState>({ status: "loading" });
  const [busy, setBusy] = useState<"step" | "hint" | "complete" | null>(null);
  const [stepError, setStepError] = useState<ApiError | null>(null);
  const [hintError, setHintError] = useState<ApiError | null>(null);
  const [completeError, setCompleteError] = useState<ApiError | null>(null);
  const inFlight = useRef(false); // synchronous guard against double clicks

  const attempt = state.status === "ready" ? state.attempt : null;

  // Resume a remembered attempt for this student + question (+ assignment).
  useEffect(() => {
    let cancelled = false;
    const attemptId = read(key);
    const load = async () => {
      if (!attemptId) {
        setState({ status: "none" });
        return;
      }
      try {
        const found = await unwrap(
          api.GET("/api/v1/practice/attempts/{attempt_id}", { params: { path: { attempt_id: attemptId } } }),
        );
        if (cancelled) return;
        if (found.student_id !== studentId || found.question_id !== questionId) {
          write(key, null); // never mix attempts between students or questions
          setState({ status: "none" });
          return;
        }
        setState({ status: "ready", attempt: found });
      } catch (err) {
        if (cancelled) return;
        const error = toApiError(err);
        if (error.code === "not_found") {
          write(key, null);
          setState({ status: "none" });
        } else {
          setState({ status: "failed", error });
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [key, studentId, questionId]);

  function setAttempt(next: Attempt) {
    setState({ status: "ready", attempt: next });
  }

  /** Re-read the attempt from the server (after a conflict or a stale view). */
  async function reload(id: string) {
    try {
      setAttempt(
        await unwrap(api.GET("/api/v1/practice/attempts/{attempt_id}", { params: { path: { attempt_id: id } } })),
      );
    } catch {
      // keep what we have; the next action will surface the problem
    }
  }

  async function start() {
    if (inFlight.current) return;
    inFlight.current = true;
    setState({ status: "starting" });
    try {
      const created = await unwrap(
        api.POST("/api/v1/practice/attempts", {
          body: { student_id: studentId, question_id: questionId, mode: "guided", assignment_id: assignmentId },
        }),
      );
      write(key, created.attempt_id);
      setAttempt(created);
    } catch (err) {
      setState({ status: "failed", error: toApiError(err) });
    } finally {
      inFlight.current = false;
    }
  }

  /** Submit one typed step. Returns the check result, or null if it wasn't checked. */
  async function submitStep(stepIndex: number, expression: string): Promise<StepCheckResult | null> {
    if (!attempt || inFlight.current) return null;
    inFlight.current = true;
    setBusy("step");
    setStepError(null);
    try {
      const result = await unwrap(
        api.POST("/api/v1/practice/attempts/{attempt_id}/steps", {
          params: { path: { attempt_id: attempt.attempt_id } },
          body: { step_index: stepIndex, expression, input_format: "plain" },
        }),
      );
      const step: AttemptStep = {
        step_id: result.step_id,
        step_index: result.step_index,
        expression,
        input_format: "plain",
        latex: null,
        result,
        submitted_at: result.checked_at,
      };
      setState((s) => (s.status === "ready" ? { status: "ready", attempt: { ...s.attempt, steps: [...s.attempt.steps, step] } } : s));
      return result;
    } catch (err) {
      const error = toApiError(err);
      setStepError(error);
      if (isConflict(error)) await reload(attempt.attempt_id);
      return null;
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  /** Ask for the next hint. `stepId` = an incorrect step (repair hint) or null (next step). */
  async function requestHint(stepId: string | null): Promise<Hint | null> {
    if (!attempt || inFlight.current) return null;
    inFlight.current = true;
    setBusy("hint");
    setHintError(null);
    try {
      const hint = await unwrap(
        api.POST("/api/v1/practice/attempts/{attempt_id}/hints", {
          params: { path: { attempt_id: attempt.attempt_id } },
          body: { step_id: stepId },
        }),
      );
      setState((s) => (s.status === "ready" ? { status: "ready", attempt: { ...s.attempt, hints: [...s.attempt.hints, hint] } } : s));
      return hint;
    } catch (err) {
      const error = toApiError(err);
      setHintError(error);
      if (isConflict(error) && error.details?.max_hint_level === undefined) await reload(attempt.attempt_id);
      return null;
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function complete(): Promise<boolean> {
    if (!attempt || inFlight.current) return false;
    inFlight.current = true;
    setBusy("complete");
    setCompleteError(null);
    try {
      setAttempt(
        await unwrap(
          api.POST("/api/v1/practice/attempts/{attempt_id}/complete", { params: { path: { attempt_id: attempt.attempt_id } } }),
        ),
      );
      return true;
    } catch (err) {
      const error = toApiError(err);
      setCompleteError(error);
      if (isConflict(error)) await reload(attempt.attempt_id);
      return false;
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  /** Replace the attempt's saved annotations (P15 PUT). Throws ApiError on failure. */
  async function saveAnnotations(attemptId: string, annotations: Annotation[]): Promise<Attempt> {
    return unwrap(
      api.PUT("/api/v1/practice/attempts/{attempt_id}/annotations", {
        params: { path: { attempt_id: attemptId } },
        body: { annotations },
      }),
    );
  }

  /** Begin a fresh attempt (the old one stays on the server as history). */
  async function startNew() {
    write(key, null);
    setStepError(null);
    setHintError(null);
    setCompleteError(null);
    await start();
  }

  return {
    state,
    attempt,
    busy,
    stepError,
    hintError,
    completeError,
    start,
    startNew,
    submitStep,
    requestHint,
    complete,
    saveAnnotations,
    clearStepError: () => setStepError(null),
  };
}

export type PracticeAttemptApi = ReturnType<typeof usePracticeAttempt>;
